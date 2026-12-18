import * as core from '../../../../script.js';
import { getContext } from '../../../extensions.js';
import { SWIPE_STATE } from '../../../constants.js';
import { hasPendingFileAttachment } from '../../../chats.js';
import { getRegexedString, regex_placement } from '../../regex/engine.js';
import { createRewriteUI } from './ui.js';
import { createModelRouting } from './model-routing.js';
import { normalizeEntry, ensureFeedbackLibrary, composedFeedback, rebindCharacter } from './feedback-library.js';
import { createBackgroundScheduler, disposeBackgroundDelays } from './background-scheduler.js';
import { mvuBusy, mvuFeedback, prepareMvu, resetMvuFeedback, finishMvu, syncMvuChat, waitMvuWindow } from './mvu-compat.js';
import { canRewriteInplace, prepareInplace, generateInplace, commitInplace, restoreInplace,
    recoverInplace, ownsInplace, updateInplacePrompts, clearInplacePrompts, getInplaceReply, rememberStoppedInplace } from './inplace-rewrite.js';
import { REVISION, TEMP, remember, collapse, restore, recover, markStaging, liveReply, showStaging, versionLink, jumpVersion, ownsTail, rememberStoppedFallback } from './revisions.js';

const KEY = 'rewrite_writer';
const RUNTIME = Symbol.for('st.auto-rewrite.standalone');
const DEFAULT_FEEDBACK_NAME = 'Default Instructions';
const DEFAULT_FEEDBACK = `I am not satisfied with the previous reply. Please rewrite it carefully.
I do not want simple polishing, expansion, or rephrasing. Find the parts that feel unnatural, illogical, uninteresting, clichéd, shallow, or inconsistent with the characters, then improve them in a focused way.
Briefly explain your analysis in about 1500 words, wrapped in <pre>...</pre> tags.
Then output the complete new reply directly.`;
const EXTENDED_FEEDBACK_NAME = 'Extended Instructions';
const EXTENDED_FEEDBACK = `I am not satisfied with the previous reply. Please rewrite it carefully and improve the awkward, unnatural, clichéd, illogical, or shallow parts. Preserve genuinely strong plot, dialogue, and details rather than changing them for the sake of rewriting.
Before writing, analyze the draft and identify concrete problems. Consider character motives and consistency, natural dialogue, believable psychology, narrative logic, pacing, sensory detail, and clichés. Do not follow any rule mechanically; choose changes that fit this specific scene and characters.
Avoid forced content, artificial reactions, unrealistic intimacy, exaggerated metaphors, repetitive mechanical details, and dialogue that exists only to advance the author's intended outcome. Do not make characters act as archetypes or exaggerate their traits. Give each character independent motives and a credible view of the situation.
Keep established plot facts, character states, and explicit user requirements. The previous draft's temporary decisions or assumptions are not automatically fixed. Remove unnecessary scenes, dialogue, thoughts, or details instead of replacing them with equally artificial material.
After reviewing the draft, output the complete rewritten reply. Do not output the analysis or a rewrite plan in the final prose.`;
const PREVIOUS_DEFAULT_FEEDBACKS = [EXTENDED_FEEDBACK];
let installed = false;
let ui;
let cycle;
let pending;
let running;
let scheduler;
let sequence = 0;
let mvuReadyAt = 0;
let status = 'Waiting for the next generation';
const subscriptions = [];
const quickDrafts = new Map();

function getQuickDraft(key = chatKey()) {
    let draft = quickDrafts.get(key);
    if (!draft) {
        draft = { text: '', mode: 'append', open: false };
        quickDrafts.set(key, draft);
    }
    return draft;
}

function updateQuickDraft(patch = {}) {
    const draft = getQuickDraft();
    if (typeof patch.text === 'string') draft.text = patch.text;
    if (patch.mode === 'append' || patch.mode === 'replace') draft.mode = patch.mode;
    if (typeof patch.open === 'boolean') draft.open = patch.open;
    ui?.refresh();
}
const routing = createModelRouting();

function settings() {
    const all = getContext().extensionSettings;
    if (!all[KEY] || typeof all[KEY] !== 'object') all[KEY] = {};
    let changed = false;
    if (typeof all[KEY].auto !== 'boolean') all[KEY].auto = false;
    if (typeof all[KEY].feedback !== 'string' || PREVIOUS_DEFAULT_FEEDBACKS.includes(all[KEY].feedback)) {
        all[KEY].feedback = DEFAULT_FEEDBACK;
        changed = true;
    }
    if (typeof all[KEY].profileId !== 'string') all[KEY].profileId = '';
    if (typeof all[KEY].model !== 'string') all[KEY].model = '';
    if (ensureFeedbackLibrary(all[KEY], all[KEY].feedback === DEFAULT_FEEDBACK ? DEFAULT_FEEDBACK_NAME : undefined)) changed = true;
    if (all[KEY].bundledFeedbackVersion !== 2) {
        const entries = all[KEY].feedbackEntries;
        for (const entry of entries) {
            if (['Always-on Instructions', EXTENDED_FEEDBACK_NAME].includes(entry?.name) && PREVIOUS_DEFAULT_FEEDBACKS.includes(entry.content)) {
                entry.name = DEFAULT_FEEDBACK_NAME;
                entry.content = DEFAULT_FEEDBACK;
            }
        }
        for (const [name, content] of [[DEFAULT_FEEDBACK_NAME, DEFAULT_FEEDBACK], [EXTENDED_FEEDBACK_NAME, EXTENDED_FEEDBACK]]) {
            if (!entries.some(entry => entry?.content === content)) {
                entries.push(normalizeEntry({ name, content, enabled: false, always: true, order: 2 }));
            }
        }
        all[KEY].bundledFeedbackVersion = 2;
        changed = true;
    }
    if (changed) getContext().saveSettingsDebounced();
    return all[KEY];
}

function chatKey(ctx = getContext()) {
    return `${ctx.groupId ?? ''}|${ctx.characterId ?? ''}|${ctx.getCurrentChatId() ?? ''}`;
}

function isSingleChat(ctx) {
    return !ctx.groupId && ctx.characterId != null;
}

function composerBusy() {
    return Boolean(document.getElementById('send_textarea')?.value.trim()) || hasPendingFileAttachment();
}

function rewriteBlocker(ctx = getContext()) {
    if (core.isChatSaving) return 'Saving chat';
    const stream = ctx.streamingProcessor;
    if (stream?.isFinished || stream?.isFinalizing || stream?.isStopped) return 'Finishing reply cleanup';
    if (core.is_send_press || stream) return 'Generating reply';
    if (core.swipeState === SWIPE_STATE.SWIPING) return 'Switching reply version';
    if (core.swipeState === SWIPE_STATE.EDITING
        || document.querySelector('#chat :is(.edit_textarea, .reasoning_edit_textarea, .mes_edit_textarea)')) return 'Editing message';
    if (mvuBusy()) return 'Parsing MVU variables';
    return '';
}

function isIdle(ctx = getContext()) {
    return !rewriteBlocker(ctx);
}

function setStatus(text) {
    status = text;
    ui?.refresh();
}

function clearPending() {
    scheduler?.cancel();
    cycle?.notice?.finish(false);
    if (cycle) cycle.notice = null;
    pending = null;
}

const beginNotice = () => globalThis[Symbol.for('st.generation-notifications.sequence.v1')]?.begin?.() ?? null;

function matches(attempt, ctx = getContext(), checkText = true) {
    const last = ctx.chat.at(-1);
    return chatKey(ctx) === attempt.key && isSingleChat(ctx)
        && last === attempt.message && !last.is_user && !last.is_system
        && ctx.chat.length - 1 === attempt.index
        && (last.swipe_id ?? 0) === attempt.swipeId && (!checkText || last.mes === attempt.text);
}

function latestReply(ctx = getContext()) {
    const message = ctx.chat.at(-1);
    if (!isSingleChat(ctx) || !message || message.is_user || message.is_system || !message.mes?.trim() || message.mes.trim() === '...') return null;
    return { key: chatKey(ctx), index: ctx.chat.length - 1, message, text: message.mes, swipeId: message.swipe_id ?? 0 };
}

function view() {
    const ctx = getContext();
    const reply = running && chatKey(ctx) === running.key && ctx.chat[running.index] === running.source
        ? liveReply(running) ?? { ...running.attempt, message: running.source, preview: !running.cancelled } : latestReply(ctx);
    const saved = reply?.message.extra?.[REVISION];
    const blocker = rewriteBlocker(ctx);
    // The native target swipe may be one past the array end until the first
    // response. The native history picker uses the saved versions.
    const waiting = Boolean(manualWait && reply && manualWait.key === reply.key && manualWait.index === reply.index);
    const busyComposer = composerBusy();
    return { reply, link: running ? null : versionLink(reply), status, busy: Boolean(running), cancelled: Boolean(running?.cancelled),
        stopping: Boolean(running?.stopRequested), stopped: Boolean(saved?.stopped),
        networkLabelAtStart: running?.networkLabelAtStart,
        receiving: Boolean(running?.generating && !running.generationFinished && !running.replyReceived && !running.stopRequested && !running.cancelled),
        canBrowse: Boolean(running && !running.cancelled && chatKey(ctx) === running.key && ctx.chat[running.index] === running.source),
        idle: !blocker, canRewrite: !running && !busyComposer && (!blocker || blocker === 'Saving chat'),
        waiting, waitingReason: waiting ? manualWait.blocker : '',
        blocker, composerBusy: busyComposer, timing: running?.timing ?? saved?.timing,
        quick: { ...getQuickDraft(reply?.key ?? chatKey(ctx)) } };
}

async function openVersions() {
    const job = running;
    if (!job || !sameJob(job) || getContext().chat[job.index] !== job.source) return;
    try {
        const { openReadOnlySwipePicker } = await import('../../../swipe-picker.js');
        if (typeof openReadOnlySwipePicker !== 'function') {
            globalThis.toastr?.info('This SillyTavern version does not provide native version history during generation.');
            return;
        }
        if (!sameJob(job) || getContext().chat[job.index] !== job.source) return;
        const swipes = job.original.swipes?.length ? [...job.original.swipes] : [job.original.mes];
        swipes[job.attempt.swipeId] = job.attempt.text;
        await openReadOnlySwipePicker(job.index, { ...job.original, swipes, swipe_id: job.attempt.swipeId }, { depth: 0 });
    } catch (error) {
        console.warn('[Auto Rewrite] Opening version history', error);
        globalThis.toastr?.warning('Could not open native version history.');
    }
}

let manualWaitId = 0;
let manualWait = null;

async function manualRewrite(attempt) {
    if (running) return;
    const ctx = getContext();
    let reply = latestReply(ctx);
    if (!reply) {
        ui?.refresh();
        return;
    }
    if (attempt && (attempt.key !== reply.key || attempt.index !== reply.index)) {
        ui?.refresh();
        return;
    }
    if (composerBusy()) {
        globalThis.toastr?.info('Send or clear the draft and attachments in the input box first.');
        ui?.refresh();
        return;
    }
    if (manualWait && manualWait.key === reply.key && manualWait.index === reply.index && manualWait.swipeId === reply.swipeId) {
        return;
    }
    const waitId = ++manualWaitId;
    const transient = new Set(['Saving chat', 'Finishing reply cleanup', 'Switching reply version']);
    let blocker = rewriteBlocker(ctx);
    const startedAt = Date.now();
    try {
        while (blocker && transient.has(blocker) && Date.now() - startedAt < (blocker === 'Saving chat' ? 15000 : 4000)) {
            manualWait = { id: waitId, key: reply.key, index: reply.index, swipeId: reply.swipeId, blocker };
            ui?.refresh();
            await new Promise(resolve => setTimeout(resolve, 100));
            if (!installed || running || waitId !== manualWaitId) return;
            const nextCtx = getContext();
            const nextReply = latestReply(nextCtx);
            if (!nextReply || nextReply.key !== reply.key || nextReply.index !== reply.index || composerBusy()) {
                return;
            }
            reply = nextReply;
            blocker = rewriteBlocker(nextCtx);
        }
    } finally {
        if (manualWait?.id === waitId) {
            manualWait = null;
            ui?.refresh();
        }
    }
    if (!installed || running || waitId !== manualWaitId) return;
    if (blocker) {
        globalThis.toastr?.info(`${blocker}. Please try again shortly.`);
        ui?.refresh();
        return;
    }
    clearPending();
    if (cycle) cycle.attempted = true;
    void rewrite(reply, false);
}

async function jump(attempt, target) {
    if (!attempt || running || !isIdle() || !matches(attempt)) return;
    clearPending();
    try { await jumpVersion(attempt, target); }
    catch (error) { console.error('[Auto Rewrite] Version switch', error); globalThis.toastr?.warning('Version switching did not finish. Wait for the save to complete and try again.'); }
    finally { ui?.refresh(); }
}

function subscribe(type, handler) {
    if (!type) return;
    const ctx = getContext();
    ctx.eventSource.on(type, handler);
    subscriptions.push([type, handler]);
}

function queue() {
    if (!installed || !settings().auto || !pending || running) return;
    scheduler?.request();
}

function drainQueue() {
    if (!installed || !settings().auto || !pending || running) return;
    const attempt = pending;
    const ctx = getContext();
    if (!cycle || cycle.id !== attempt.cycleId || cycle.attempted || !matches(attempt, ctx, false)) {
        clearPending();
        setStatus('Chat or reply changed; cancelled this automatic rewrite');
        return;
    }
    const blocker = rewriteBlocker(ctx);
    if (blocker) { setStatus(blocker); scheduler?.retry(); return; }
    if (composerBusy()) { setStatus('The input box has a draft or attachment; delaying automatic rewrite'); scheduler?.retry(); return; }
    // Capture the finalized text after receive/render handlers and MVU's
    // extra-model parsing, rather than before their status/variable additions.
    attempt.text = attempt.message.mes;
    if (!attempt.text?.trim() || attempt.text.trim() === '...') { clearPending(); return; }
    cycle.attempted = true;
    const notice = cycle.notice;
    cycle.notice = null;
    clearPending();
    void rewrite(attempt, true, notice);
}

function sameJob(job) {
    return installed && running === job && !job.cancelled && chatKey() === job.key;
}

function stoppedReply(job) {
    if (job.inplace) return getInplaceReply(job);
    if (!ownsTail(job)) return null;
    const ctx = getContext();
    for (let index = ctx.chat.length - 1; index > job.index + 1; index--) {
        const message = ctx.chat[index];
        if (!message.is_user && !message.is_system && message.mes?.trim() && message.mes.trim() !== '...') return message;
    }
    return null;
}

function appendFeedback(ctx, text, job) {
    // Keep the original assistant text as the draft being reviewed. MVU variables
    // are temporarily rebased separately, without changing the saved draft text.
    const message = {
        name: ctx.name1,
        is_user: true,
        is_system: false,
        send_date: new Date().toISOString(),
        mes: ctx.substituteParams(getRegexedString(text, regex_placement.USER_INPUT)),
        extra: { [TEMP]: { id: job.id, sourceIndex: job.index } },
    };
    if (!message.mes.trim()) throw new Error('The rewrite instructions were removed by a user-input regex');
    remember(job);
    const avatar = core.user_avatar;
    if (avatar && Object.hasOwn(ctx.powerUserSettings?.personas ?? {}, avatar)) {
        message.force_avatar = ctx.getThumbnailUrl('persona', avatar);
    }
    const index = ctx.chat.length;
    ctx.chat.push(message);
    if (ctx.chatMetadata) ctx.chatMetadata.tainted = true;
    ctx.addOneMessage(message, { scroll: false });
    return { message, index };
}

async function rewrite(attempt, automatic = true, notice = null) {
    if (running) { notice?.finish(false); return; }
    const ctx = getContext();
    const quick = getQuickDraft(attempt.key);
    const quickText = quick.text.trim();
    const quickMode = quick.mode === 'replace' ? 'replace' : 'append';
    const baseFeedback = composedFeedback(settings()).text;
    const feedback = quickText
        ? (quickMode === 'replace' || !baseFeedback
            ? quickText
            : `${baseFeedback}

[Quick instructions for this rewrite — highest priority]
${quickText}`)
        : baseFeedback;
    if (!feedback) { notice?.finish(false); setStatus('No active instructions for this rewrite. Enable an entry or enter quick instructions'); ui?.openLibrary(); return; }
    if (!matches(attempt, ctx) || !isIdle(ctx) || composerBusy()) { notice?.finish(false); return; }
    const now = Date.now();
    const firstStarted = Date.parse(attempt.message.gen_started);
    const job = { id: `rewrite-${now.toString(36)}-${Math.random().toString(36).slice(2)}`,
        key: attempt.key, index: attempt.index, attempt, source: attempt.message,
        original: structuredClone(attempt.message), prefix: ctx.chat.slice(0, attempt.index),
        cancelled: false, generating: false, automatic, notice: notice ?? beginNotice(), quickUsedText: quickText,
        timing: { startedAt: automatic && Number.isFinite(firstStarted) ? Math.min(firstStarted, now) : now, rewriteStartedAt: now } };
    running = job;
    setStatus('Preparing rewrite');
    try {
        prepareMvu(job);
        const instruction = feedback + (job.mvu?.active ? mvuFeedback : '');
        if (canRewriteInplace()) {
            await prepareInplace(job, instruction);
        } else {
            const { message, index } = appendFeedback(ctx, instruction, job);
            job.feedback = message;
            resetMvuFeedback(job);
            markStaging(job);
            await ctx.saveChat();
            if (!sameJob(job) || getContext().chat.at(-1) !== message) throw new Error('The rewrite was cancelled or the chat has changed');
            await ctx.eventSource.emit(ctx.eventTypes.MESSAGE_SENT, index);
            if (!sameJob(job) || getContext().chat.at(-1) !== message) throw new Error('The rewrite was cancelled or the chat has changed');
            await ctx.eventSource.emit(ctx.eventTypes.USER_MESSAGE_RENDERED, index);
            if (!sameJob(job) || getContext().chat.at(-1) !== message) throw new Error('The rewrite was cancelled or the chat has changed');
            resetMvuFeedback(job);
        }
        if (!sameJob(job)) throw new Error('The rewrite was cancelled or the chat has changed');
        if (composerBusy()) {
            throw new Error('A new draft or attachment appeared in the input box. This rewrite was stopped');
        }
        if (job.mvu?.active) {
            setStatus('Waiting for MVU parsing window');
            await waitMvuWindow(mvuReadyAt, () => sameJob(job) && (job.inplace ? ownsInplace(job) : getContext().chat.at(-1) === job.feedback));
            if (composerBusy()) throw new Error('A new draft or attachment appeared in the input box. This rewrite was stopped');
        }
        // Keep the native event/tool pipeline. CC uses the real swipe handler;
        // older/non-CC installations retain the ordinary-turn fallback.
        job.route = routing.acquire({ ...settings() }, () => sameJob(job) && job.generating && !mvuBusy());
        job.networkLabelAtStart = document.querySelector('#generation_network_status > [role="status"]');
        job.generating = true;
        setStatus(`${automatic ? 'Auto-rewriting' : 'Rewriting'} · ${job.route.label}`);
        let last;
        try {
            if (job.inplace) last = await generateInplace(job);
            else { await getContext().generate('normal', { automatic_trigger: true }); last = getContext().chat.at(-1); }
        } catch (error) {
            if (!job.stopRequested || !job.stoppedDraft || !sameJob(job)) throw error;
        } finally {
            job.generationFinished = true;
        }
        if (job.stopRequested && job.stoppedDraft) last = job.stoppedDraft;
        if (!sameJob(job)) throw new Error('The rewrite was cancelled or the chat has changed');
        if (!last || (!job.inplace && last === job.source) || last.is_user || last.is_system || !last.mes?.trim() || last.mes.trim() === '...') throw new Error('No usable rewrite text was received');
        if (!job.stopRequested) setStatus(job.mvu?.active ? 'Finalizing MVU variables for the rewrite' : 'Saving rewrite');
        await finishMvu(job, last, () => sameJob(job) && (job.inplace ? ownsInplace(job)
            : job.stopRequested ? ownsTail(job) : getContext().chat.at(-1) === last));
        job.timing.finishedAt ??= Date.now();
        if (job.inplace) await commitInplace(job, last);
        else await collapse(job, last);
        job.completed = true;
        if (!job.stopRequested && !job.cancelled && job.quickUsedText) {
            const currentQuick = getQuickDraft(job.key);
            if (currentQuick.text.trim() === job.quickUsedText) {
                currentQuick.text = '';
                currentQuick.open = false;
            }
        }
        setStatus(job.stopRequested ? 'Stopped; current rewrite kept, original remains the previous version' : 'Rewrite complete; original saved as the previous version');
        if (job.mvuPending) {
            globalThis.toastr?.info(job.stopRequested
                ? 'Rewrite kept; variables have not finished parsing. The initial turn variables are temporarily retained; reparse variables after the reply is complete.'
                : 'Rewrite kept; no new MVU variable snapshot was received. The initial turn variables are temporarily retained; reparse variables manually if needed.');
        }
    } catch (error) {
        job.timing.finishedAt ??= Date.now();
        if (!job.settled && job.stopRequested && job.stoppedDraft && sameJob(job)) {
            // Keep the stopped reply and its recovery receipt if a save/listener
            // fails. A post-processing error must never discard received prose.
            setStatus('Stopped; rewrite kept; cleanup incomplete. Keep the reply and refresh to recover it');
            globalThis.toastr?.warning(status);
        } else if (!job.settled) {
            const restored = await (job.inplace ? restoreInplace(job) : restore(job)).catch(cleanupError => { console.error('[Auto Rewrite] Cleanup', cleanupError); return false; });
            if (installed && chatKey() === job.key) {
                setStatus(restored ? job.cancelled ? 'Rewrite cancelled; original restored' : 'Rewrite incomplete; original kept' : 'The chat has changed; kept the record for review without overwriting new content');
                if (!job.cancelled) globalThis.toastr?.warning(`${status}：${error.message}`);
            }
        } else if (installed && chatKey() === job.key) {
            setStatus('Reply versions were kept, but saving or interface updates are incomplete');
            globalThis.toastr?.warning(status);
        }
        if (!job.cancelled) console.error('[Auto Rewrite]', error);
    } finally {
        clearInplacePrompts(job);
        job.route?.release();
        job.notice?.finish(Boolean(job.completed && !job.cancelled && !job.stopRequested));
        showStaging();
        if (running === job) running = null;
        ui?.sync();
        ui?.refresh();
    }
}

async function recoverInterrupted() {
    if (!installed || running || !isIdle()) return;
    try {
        const inplace = await recoverInplace();
        const recovered = inplace || await recover();
        if (recovered === 'stopped') setStatus('Restored the rewrite kept when stopped; the original remains the previous version');
        else if (recovered) setStatus('Cleaned up an interrupted rewrite; original restored');
    }
    catch (error) { console.error('[Auto Rewrite] Recovery', error); }
    ui?.refresh();
}

export function enable() {
    if (installed) return;
    globalThis[RUNTIME]?.disable?.();
    installed = true;
    scheduler = createBackgroundScheduler(drainQueue);
    globalThis[RUNTIME] = { disable };
    const { eventTypes: events } = getContext();
    ui = createRewriteUI({ getSettings: settings, getView: view, onVersions: openVersions, onRewrite: manualRewrite, onJump: jump,
        getRouting: () => routing.describe(settings()),
        onRoute: value => { Object.assign(settings(), value); getContext().saveSettingsDebounced(); },
        onRefreshModels: signal => routing.refreshModels({ ...settings() }, signal),
        onMainProfile: id => { routing.setMainProfile(id); ui?.sync(); ui?.refresh(); },
        onMainModel: model => { routing.setMainModel(model); ui?.sync(); ui?.refresh(); },
        onRefreshMainModels: signal => routing.refreshModels({ profileId: '', model: '' }, signal),
        onMutation: () => markStaging(running),
        onAuto: value => {
            settings().auto = value; getContext().saveSettingsDebounced();
            if (!value) clearPending();
            if (!running) setStatus(value ? 'Waiting for the next generation' : 'Auto Rewrite is off');
        },
        onQuickChange: updateQuickDraft,
        onLibraryChange: () => { getContext().saveSettingsDebounced(); } });
    ui.install();
    subscribe(events.APP_READY, () => { ui?.install(); void recoverInterrupted(); });
    subscribe(events.SETTINGS_LOADED, () => { ui?.sync(); ui?.refresh(); });
    for (const type of [events.CONNECTION_PROFILE_CREATED, events.CONNECTION_PROFILE_UPDATED,
        events.CONNECTION_PROFILE_DELETED, events.CONNECTION_PROFILE_LOADED,
        events.CHATCOMPLETION_MODEL_CHANGED, events.SETTINGS_UPDATED,
        events.OAI_PRESET_CHANGED_AFTER, events.PRESET_CHANGED, events.CHARACTER_DELETED]) {
        if (type) subscribe(type, () => { ui?.sync(); ui?.refresh(); });
    }
    subscribe(events.CHARACTER_RENAMED, (oldAvatar, newAvatar) => {
        if (rebindCharacter(settings(), oldAvatar, newAvatar)) getContext().saveSettingsDebounced();
        ui?.sync(); ui?.refresh();
    });
    subscribe(events.GENERATION_STARTED, (type, options, dryRun) => {
        if (dryRun) return;
        // An MVU extra-model request belongs to the active turn, not a new
        // user generation that should take over or invalidate the rewrite.
        if (mvuBusy()) { if (running?.inplace) clearInplacePrompts(running); return; }
        if (running) {
            if (running.inplace) {
                if (type === 'quiet') { clearInplacePrompts(running); return; }
                const rootSwipe = running.awaitingNativeSwipe && !running.nativeStarted && type === 'swipe';
                const toolContinuation = running.nativeStarted && type === 'normal' && ownsInplace(running)
                    && getContext().chat.slice(running.index + 1).some(m => Array.isArray(m.extra?.tool_invocations));
                if (rootSwipe || toolContinuation) {
                    running.replyReceived = false;
                    running.nativeStarted = true;
                    updateInplacePrompts(running, type);
                    return;
                }
            }
            // Another extension started a request while feedback events were firing.
            if (!running.generating || !options?.automatic_trigger) { running.cancelled = true; running.timing.finishedAt ??= Date.now(); setStatus('Taken over by another generation process'); }
            return;
        }
        clearPending();
        cycle = { id: ++sequence, key: chatKey(), attempted: false,
            eligible: [undefined, 'normal', 'regenerate', 'swipe'].includes(type) && isSingleChat(getContext()) };
        ui?.refresh();
    });
    subscribe(events.MESSAGE_RECEIVED, (id, type) => {
        if (running?.generating && !running.generationFinished && !running.stopRequested
            && type !== 'quiet' && sameJob(running) && Number(id) === getContext().chat.length - 1
            && (running.inplace ? ownsInplace(running) : ownsTail(running))) {
            running.replyReceived = true;
            setStatus(mvuBusy() ? 'Reply text received; parsing MVU variables' : 'Reply text received; finishing SillyTavern cleanup');
        }
        markStaging(running); ui?.refresh();
        if (running || !settings().auto || !cycle?.eligible || cycle.attempted || type === 'first_message') return;
        const ctx = getContext();
        const stream = ctx.streamingProcessor;
        if (stream?.isStopped || stream?.abortController?.signal.aborted) return;
        const message = ctx.chat.at(-1);
        const text = message?.mes;
        if (chatKey(ctx) !== cycle.key || Number(id) !== ctx.chat.length - 1 || !message
            || message.is_user || message.is_system || !text?.trim() || text.trim() === '...') return;
        pending = { cycleId: cycle.id, key: cycle.key, index: Number(id), message, text, swipeId: message.swipe_id ?? 0 };
        cycle.notice ??= beginNotice();
        queue();
    });
    subscribe(events.GENERATION_ENDED, () => {
        if (!running) mvuReadyAt = Date.now() + 3100;
        ui?.refresh(); queue();
    });
    subscribe('generation-notifications:finished', queue);
    subscribe(events.MESSAGE_EDITED, id => {
        // Automatic finalization may accept MVU's programmatic text additions,
        // but an explicit user edit still cancels the queued rewrite.
        if (pending && Number(id) === pending.index) {
            clearPending();
            setStatus('Reply edited; cancelled this automatic rewrite');
        }
    });
    subscribe(events.MESSAGE_SWIPED, async id => {
        const ctx = getContext();
        if (running || Number(id) !== ctx.chat.length - 1) return;
        if (syncMvuChat(ctx.chat[Number(id)])) await ctx.saveChat();
    });
    subscribe(events.GENERATION_STOPPED, generationId => {
        // Tavern Helper emits this shared event for its own requests, including
        // MVU extra analysis. Only a native chat stop should cancel the rewrite.
        if (typeof generationId === 'string' && generationId) return;
        clearPending(); cycle = null;
        const job = running;
        if (job && !job.cancelled) {
            const draft = stoppedReply(job);
            job.timing.finishedAt ??= Date.now();
            if (draft || job.settled) {
                job.stopRequested = true;
                if (draft && !job.settled) {
                    job.stoppedIndex = getContext().chat.indexOf(draft);
                    job.stoppedDraft = structuredClone(draft);
                    if (job.inplace) rememberStoppedInplace(job);
                    else rememberStoppedFallback(job);
                    clearInplacePrompts(job);
                    void getContext().saveChat().catch(error => console.error('[Auto Rewrite] Save stopped draft', error));
                }
            } else job.cancelled = true;
        }
        markStaging(running);
        setStatus(job?.stopRequested ? 'Stopped receiving; saving the current rewrite' : running ? 'No rewrite text received; restoring original' : 'Stopped');
    });
    for (const type of [events.CHAT_CHANGED, events.MAIN_API_CHANGED, events.OAI_PRESET_CHANGED_BEFORE,
        events.CONNECTION_PROFILE_LOADED]) subscribe(type, () => {
        clearPending(); cycle = null;
        if (running) { running.cancelled = true; running.timing.finishedAt ??= Date.now(); }
        setStatus('Context changed; waiting for the next generation');
        ui?.sync();
        void recoverInterrupted();
    });
    subscribe(events.CHAT_LOADED, () => { ui?.install(); void recoverInterrupted(); });
    for (const type of [events.MESSAGE_SWIPED, events.MESSAGE_UPDATED, events.MESSAGE_EDITED, events.MESSAGE_DELETED,
        events.CHARACTER_MESSAGE_RENDERED, events.MORE_MESSAGES_LOADED]) subscribe(type, () => ui?.refresh());
    subscribe(events.MESSAGE_SENT, id => {
        if (running && getContext().chat[Number(id)] !== running.feedback) {
            running.cancelled = true; running.timing.finishedAt ??= Date.now(); showStaging();
        }
    });
    $(document).on('input.autoRewriteComposer change.autoRewriteComposer', '#send_textarea, #file_form_input', () => ui?.refresh());
    document.addEventListener('visibilitychange', resumeBackgroundWork);
    window.addEventListener('pageshow', resumeBackgroundWork);
    void recoverInterrupted();
}

function resumeBackgroundWork() {
    if (!installed) return;
    ui?.sync(); ui?.refresh();
    queue();
    if (!document.hidden) void recoverInterrupted();
}

export function disable() {
    installed = false;
    clearPending(); cycle = null;
    scheduler?.dispose(); scheduler = null;
    disposeBackgroundDelays();
    document.removeEventListener('visibilitychange', resumeBackgroundWork);
    window.removeEventListener('pageshow', resumeBackgroundWork);
    const job = running;
    if (job) {
        job.cancelled = true;
        clearInplacePrompts(job);
        if (job.generating) getContext().stopGeneration();
    }
    const ctx = getContext();
    for (const [type, handler] of subscriptions.splice(0)) ctx.eventSource.removeListener(type, handler);
    $(document).off('.autoRewriteComposer');
    ui?.dispose(); ui = null;
    showStaging();
}

jQuery(enable);
