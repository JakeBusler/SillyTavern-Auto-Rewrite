import { createFeedbackLibraryUI } from './feedback-library-ui.js';

function duration(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return `${seconds}s`;
}

function createFloatingMenu() {
    const menu = document.createElement('div');
    menu.className = 'auto-rewrite-menu';
    menu.setAttribute('popover', 'manual');
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    menu.innerHTML = `<div class="auto-rewrite-menu-search" hidden><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" placeholder="Type to filter…" autocomplete="off" spellcheck="false" aria-label="Filter list"></div><div class="auto-rewrite-menu-list"></div><p class="auto-rewrite-menu-empty" hidden>No matches</p>`;
    const searchWrap = menu.querySelector('.auto-rewrite-menu-search');
    const searchInput = menu.querySelector('.auto-rewrite-menu-search input');
    const list = menu.querySelector('.auto-rewrite-menu-list');
    const empty = menu.querySelector('.auto-rewrite-menu-empty');

    let state = null;
    let closeTimer = null;

    const finishClose = () => {
        if ('hidePopover' in menu && menu.matches(':popover-open')) {
            try { menu.hidePopover(); } catch {}
        }
        menu.hidden = true;
        menu.classList.remove('is-closing');
        menu.remove();
    };

    const close = immediate => {
        if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
        if (!state) { finishClose(); return; }
        const prevAnchor = state.anchor;
        state = null;
        prevAnchor.setAttribute('aria-expanded', 'false');
        if (immediate) { finishClose(); return; }
        menu.classList.add('is-closing');
        closeTimer = setTimeout(() => { closeTimer = null; if (!state) finishClose(); }, 130);
    };

    const position = box => {
        const rect = box.getBoundingClientRect();
        const pad = 12;
        const width = Math.min(Math.max(rect.width, 280), window.innerWidth - pad * 2);
        const left = Math.max(pad, Math.min(rect.left, window.innerWidth - width - pad));
        const below = window.innerHeight - rect.bottom - pad - 6;
        const above = rect.top - pad - 6;
        const placeAbove = below < 72 && above > below;
        const avail = Math.max(0, placeAbove ? above : below);
        const maxHeight = Math.min(340, Math.max(88, avail));
        menu.style.width = `${Math.round(width)}px`;
        menu.style.left = `${Math.round(left)}px`;
        list.style.maxHeight = `${Math.round(maxHeight - (searchWrap.hidden ? 10 : 48))}px`;
        if (placeAbove) {
            menu.style.top = 'auto';
            menu.style.bottom = `${Math.round(window.innerHeight - rect.top + 6)}px`;
            menu.dataset.side = 'top';
        } else {
            menu.style.bottom = 'auto';
            menu.style.top = `${Math.round(rect.bottom + 6)}px`;
            menu.dataset.side = 'bottom';
        }
    };

    const setHighlight = (btn, ensureVisible = false) => {
        for (const el of list.querySelectorAll('.auto-rewrite-menu-item.is-active')) el.classList.remove('is-active');
        if (!btn) return;
        btn.classList.add('is-active');
        if (!ensureVisible) return;
        const top = btn.offsetTop - list.offsetTop;
        const bottom = top + btn.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top - 4;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
    };

    const pickItem = value => {
        const pick = state?.onPick;
        close();
        pick?.(value);
    };

    const renderItems = (query = '') => {
        if (!state) return;
        const q = query.trim().toLowerCase();
        const filtered = q
            ? state.items.filter(item => `${item.label} ${item.tag || ''} ${item.sub || ''}`.toLowerCase().includes(q))
            : state.items;
        list.replaceChildren(...filtered.map(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'auto-rewrite-menu-item';
            btn.setAttribute('role', 'option');
            btn.dataset.value = item.value;
            const active = item.value === state.value;
            btn.setAttribute('aria-selected', String(active));
            if (item.disabled) btn.disabled = true;

            const main = document.createElement('span');
            main.className = 'auto-rewrite-menu-text';
            const title = document.createElement('span');
            title.className = 'auto-rewrite-menu-label';
            title.textContent = item.label;
            title.title = item.label;
            main.append(title);
            if (item.sub && item.sub !== item.label) {
                const sub = document.createElement('small');
                sub.className = 'auto-rewrite-menu-sub';
                sub.textContent = item.sub;
                main.append(sub);
            }
            btn.append(main);
            if (item.tag) {
                const tag = document.createElement('span');
                tag.className = 'auto-rewrite-menu-tag';
                tag.textContent = item.tag;
                btn.append(tag);
            }
            const check = document.createElement('i');
            check.className = 'fa-solid fa-check auto-rewrite-menu-check';
            check.setAttribute('aria-hidden', 'true');
            btn.append(check);
            btn.addEventListener('pointerenter', () => { if (!btn.disabled) setHighlight(btn, false); });
            btn.addEventListener('click', () => pickItem(item.value));
            return btn;
        }));
        empty.hidden = filtered.length > 0;
        const initial = list.querySelector('[aria-selected="true"]') ?? list.querySelector('.auto-rewrite-menu-item:not(:disabled)');
        setHighlight(initial);
    };

    searchInput.addEventListener('input', () => renderItems(searchInput.value));

    const open = ({ anchor, box = anchor, items, value, onPick, focusSearch = true, keepOpen = false }) => {
        if (state?.anchor === anchor) { if (!keepOpen) close(); return; }
        close(true);
        if (!items.length) return;
        state = { anchor, box, items, value, onPick };
        anchor.setAttribute('aria-expanded', 'true');
        const host = anchor.closest('dialog') ?? document.body;
        host.append(menu);
        menu.classList.remove('is-closing');
        searchWrap.hidden = items.length < 7;
        searchInput.placeholder = `Search ${items.filter(i => !i.disabled).length} options…`;
        searchInput.value = '';
        renderItems('');
        menu.hidden = false;
        if ('showPopover' in menu) {
            try { menu.showPopover(); } catch {}
        }
        position(box);
        const selected = list.querySelector('[aria-selected="true"]');
        if (selected) list.scrollTop = Math.max(0, selected.offsetTop - list.offsetTop - list.clientHeight / 2 + selected.offsetHeight / 2);
        if (focusSearch && !searchWrap.hidden && window.innerWidth > 640) searchInput.focus({ preventScroll: true });
    };

    const update = ({ anchor, items, value }) => {
        if (state?.anchor !== anchor || JSON.stringify([state.items, state.value]) === JSON.stringify([items, value])) return;
        const highlighted = list.querySelector('.is-active')?.dataset.value;
        const scroll = list.scrollTop;
        state.items = items; state.value = value;
        searchWrap.hidden = items.length < 7;
        searchInput.placeholder = `Search ${items.filter(i => !i.disabled).length} options…`;
        renderItems(searchInput.value);
        const previous = [...list.querySelectorAll('.auto-rewrite-menu-item:not(:disabled)')]
            .find(item => item.dataset.value === highlighted);
        if (previous) setHighlight(previous);
        list.scrollTop = scroll;
        position(state.box);
    };

    const handlePointerDown = event => {
        if (!state) return;
        const target = event.target;
        if (target instanceof Node && (menu.contains(target) || state.anchor.contains(target) || state.box.contains(target))) return;
        close();
    };
    const handleKeyDown = event => {
        if (!state) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            const anchor = state.anchor;
            close();
            anchor.focus({ preventScroll: true });
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const opts = [...list.querySelectorAll('.auto-rewrite-menu-item:not(:disabled)')];
            if (!opts.length) return;
            const idx = opts.findIndex(el => el.classList.contains('is-active'));
            const step = event.key === 'ArrowDown' ? 1 : -1;
            const next = idx === -1 ? (step > 0 ? 0 : opts.length - 1) : (idx + step + opts.length) % opts.length;
            setHighlight(opts[next], true);
            return;
        }
        if (event.key === 'Enter' && (event.target === searchInput || menu.contains(event.target))) {
            const active = list.querySelector('.auto-rewrite-menu-item.is-active:not(:disabled)');
            if (!active) return;
            event.preventDefault();
            event.stopPropagation();
            pickItem(active.dataset.value ?? '');
        }
    };
    const handleViewportChange = event => {
        if (!state) return;
        if (event?.type === 'scroll' && event.target instanceof Node && menu.contains(event.target)) return;
        close(true);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleViewportChange);
    document.addEventListener('scroll', handleViewportChange, true);

    return {
        open,
        update,
        close: () => close(false),
        isOpen: () => Boolean(state),
        isOpenFor: anchor => state?.anchor === anchor,
        destroy() {
            close(true);
            document.removeEventListener('pointerdown', handlePointerDown, true);
            document.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('resize', handleViewportChange);
            document.removeEventListener('scroll', handleViewportChange, true);
        },
    };
}

function setDropdownButton(btn, items, value) {
    const matched = items.find(i => i.value === value) ?? items[0];
    btn.querySelector('[data-btn-label]').textContent = matched?.label || '';
    const tagEl = btn.querySelector('[data-btn-tag]');
    const tag = matched?.tag || '';
    tagEl.hidden = !tag;
    tagEl.textContent = tag;
    btn.dataset.items = JSON.stringify(items);
    btn.dataset.value = value;
}

export function createRewriteUI({ getSettings, getView, onVersions, getRouting, onRoute, onRefreshModels, onMainProfile, onMainModel, onRefreshMainModels, onAuto, onQuickChange, onLibraryChange, onRewrite, onJump, onMutation }) {
    let settingsLauncher, settingsEntry, bar, dialog, observer, chatResizeObserver, frame, poll, clock, shown, wasBusy = false;
    const ensureBarVisible = (forceBottom = false) => {
        if (!bar?.isConnected || bar.hidden) return;
        const chat = document.getElementById('chat');
        if (!chat) return;
        const chatRect = chat.getBoundingClientRect();
        const barRect = bar.getBoundingClientRect();
        if (barRect.height <= 0) return;
        const clippedBottom = barRect.bottom - (chatRect.bottom - 10);
        const partiallyVisible = barRect.top < chatRect.bottom && clippedBottom > 1;
        const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight <= 180;
        if (partiallyVisible || (forceBottom && nearBottom && clippedBottom > 1)) {
            chat.scrollTop += Math.ceil(clippedBottom);
        }
    };
    const toolbarObserver = new ResizeObserver(() => {
        if (!bar?.parentElement) return;
        const row = bar.firstElementChild;
        const style = getComputedStyle(bar);
        const available = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        if (available > 0 && row.offsetWidth > 0) {
            row.style.setProperty('--rewrite-row-scale', Math.min(1, available / row.offsetWidth));
        }
        requestAnimationFrame(() => ensureBarVisible(Boolean(shown?.busy)));
    });
    let inlineNetworkLabel;
    let disposed = false;
    const forms = new Set();
    const requests = new Map();
    let formSequence = 0;
    const menu = createFloatingMenu();
    const refresh = () => {
        if (disposed || frame || document.hidden) return;
        frame = requestAnimationFrame(() => { frame = null; render(); });
    };
    const onVisibility = () => {
        if (frame) { cancelAnimationFrame(frame); frame = null; }
        if (!document.hidden) refresh();
    };
    const library = createFeedbackLibraryUI({ getSettings, createMenu: createFloatingMenu,
        onChange: () => { onLibraryChange(); refresh(); }, onOpen: () => menu.close() });
    document.addEventListener('visibilitychange', onVisibility);
    const abortForm = (root, role) => {
        const prefix = `${root.dataset.formId}:${role ? `${role}` : ''}`;
        for (const [key, req] of requests) {
            if (key.startsWith(prefix)) { req.abort(); requests.delete(key); }
        }
    };
    const triggerRefresh = async (root, role, msgKey, fetcher) => {
        const key = `${root.dataset.formId}:${role}`;
        requests.get(key)?.abort();
        const request = new AbortController();
        const timeout = setTimeout(() => request.abort(), 20000);
        requests.set(key, request);
        root.dataset[msgKey] = 'Loading model list…'; sync();
        try {
            await fetcher(request.signal);
            if (requests.get(key) === request) delete root.dataset[msgKey];
        } catch (error) {
            if (requests.get(key) === request) root.dataset[msgKey] = request.signal.aborted
                ? 'Loading was cancelled or timed out. You can enter a model identifier manually.' : error.message;
        } finally {
            clearTimeout(timeout);
            if (requests.get(key) === request) requests.delete(key);
            sync();
        }
    };
    const controls = () => {
        const root = document.createElement('div');
        root.className = 'auto-rewrite-controls';
        const seq = ++formSequence;
        root.dataset.formId = String(seq);
        root.innerHTML = `<label class="auto-rewrite-setting-toggle"><span><b>Automatically rewrite after the first response</b></span><input type="checkbox" data-auto></label>
            <section class="auto-rewrite-preset-card" aria-label="Writing presets">
                <h4>Writing presets</h4>
                <div class="auto-rewrite-preset-grid">
                    ${[['firstRoundPreset', 'First-response preset', 'fa-feather-pointed'], ['rewritePreset', 'Rewrite preset', 'fa-pen-to-square']].map(([key, label, icon]) => `
                        <div class="auto-rewrite-preset-field">
                            <span><i class="fa-solid ${icon}" aria-hidden="true"></i>${label}</span>
                            <button type="button" data-round-preset="${key}" class="auto-rewrite-select-btn" aria-label="${label}" aria-haspopup="listbox" aria-expanded="false">
                                <span class="auto-rewrite-select-text" data-btn-label></span><span data-btn-tag hidden></span><i class="fa-solid fa-chevron-down auto-rewrite-caret" aria-hidden="true"></i>
                            </button>
                        </div>`).join('')}
                </div>
            </section>
            <div data-feedback-library-placeholder></div>
            <details open class="auto-rewrite-model-card" aria-label="Model and API settings">
                <summary class="auto-rewrite-disclosure"><b>Model settings</b><span data-route-summary></span></summary>
                <div class="auto-rewrite-route-group" data-group="main">
                    <div class="auto-rewrite-route-title"><span class="auto-rewrite-role-tag">Chat model (global)</span></div>
                    <div class="auto-rewrite-route-fields">
                        <div class="auto-rewrite-label"><span>API configuration</span><button type="button" class="auto-rewrite-select-btn" data-main-profile aria-haspopup="listbox" aria-expanded="false" aria-label="Main API connection"><span class="auto-rewrite-select-text" data-btn-label></span><span class="auto-rewrite-select-tag" data-btn-tag hidden></span><i class="fa-solid fa-chevron-down auto-rewrite-caret" aria-hidden="true"></i></button></div>
                        <div class="auto-rewrite-label"><span>Model identifier</span><div class="auto-rewrite-combo"><input type="text" autocomplete="off" spellcheck="false" data-main-model aria-label="Main API model identifier"><button type="button" class="auto-rewrite-combo-btn auto-rewrite-picker-btn" data-main-picker aria-haspopup="listbox" aria-expanded="false" title="Select a main model from the list" aria-label="Open main model list"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button><button type="button" class="auto-rewrite-combo-btn" data-refresh-main title="Load main API model list" aria-label="Refresh main API model list"><i class="fa-solid fa-rotate" aria-hidden="true"></i></button></div></div>
                    </div>
                    <p class="auto-rewrite-model-hint" data-main-hint hidden></p>
                </div>
                <div class="auto-rewrite-route-group" data-group="rewrite">
                    <div class="auto-rewrite-route-title"><span class="auto-rewrite-role-tag is-accent">Rewrite only</span></div>
                    <div class="auto-rewrite-route-fields">
                        <div class="auto-rewrite-label"><span>API configuration</span><button type="button" class="auto-rewrite-select-btn" data-profile aria-haspopup="listbox" aria-expanded="false" aria-label="API configuration for rewriting"><span class="auto-rewrite-select-text" data-btn-label></span><span class="auto-rewrite-select-tag" data-btn-tag hidden></span><i class="fa-solid fa-chevron-down auto-rewrite-caret" aria-hidden="true"></i></button></div>
                        <div class="auto-rewrite-label"><span>Model identifier</span><div class="auto-rewrite-combo"><input type="text" autocomplete="off" spellcheck="false" data-model aria-label="Rewrite model identifier"><button type="button" class="auto-rewrite-combo-btn auto-rewrite-picker-btn" data-model-picker aria-haspopup="listbox" aria-expanded="false" title="Select a rewrite model from the list" aria-label="Open rewrite model list"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button><button type="button" class="auto-rewrite-combo-btn" data-refresh-models title="Load rewrite API model list" aria-label="Refresh rewrite model list"><i class="fa-solid fa-rotate" aria-hidden="true"></i></button></div></div>
                    </div>
                    <p class="auto-rewrite-model-hint" data-model-hint></p>
                </div>
                </details>
            <p class="auto-rewrite-status" data-status role="status"></p>`;
        root.querySelector('[data-auto]').addEventListener('change', event => { onAuto(event.target.checked); sync(); refresh(); });
        root.querySelector('[data-feedback-library-placeholder]').replaceWith(library.summary());

        const openBtnMenu = (btn, onPick, box = btn, opts = {}) => {
            if (btn.disabled) return;
            const items = JSON.parse(btn.dataset.items || '[]');
            menu.open({ anchor: btn, box, items, value: btn.dataset.value || '', onPick, ...opts });
        };

        for (const btn of root.querySelectorAll('[data-round-preset]')) {
            btn.addEventListener('click', () => openBtnMenu(btn, value => {
                onRoute({ [btn.dataset.roundPreset]: value }); sync();
            }));
        }

        const mainProfileBtn = root.querySelector('[data-main-profile]');
        mainProfileBtn.addEventListener('click', () => openBtnMenu(mainProfileBtn, id => {
            abortForm(root, 'main');
            delete root.dataset.mainModelsMessage;
            onMainProfile(id);
        }));

        const mainModelInput = root.querySelector('[data-main-model]');
        const mainPickerBtn = root.querySelector('[data-main-picker]');
        const mainCombo = mainModelInput.closest('.auto-rewrite-combo');
        const commitMainModel = value => {
            const next = String(value ?? '').trim();
            if (!next || next === getRouting().mainModel) return;
            onMainModel(next);
        };
        const openMainModels = (opts = {}) => {
            openBtnMenu(mainPickerBtn, val => {
                if (!val) return;
                mainModelInput.value = val;
                commitMainModel(val);
            }, mainCombo, opts);
            const route = getRouting();
            if (menu.isOpenFor(mainPickerBtn) && route.mainCanFetch && !route.mainCatalogLoaded
                && !requests.has(`${root.dataset.formId}:main`)) {
                void triggerRefresh(root, 'main', 'mainModelsMessage', onRefreshMainModels);
            }
        };
        mainModelInput.addEventListener('click', () => {
            if (!mainPickerBtn.hidden && !mainPickerBtn.disabled) openMainModels({ keepOpen: true });
        });
        mainModelInput.addEventListener('change', () => commitMainModel(mainModelInput.value));
        mainModelInput.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown' && !mainPickerBtn.hidden && !mainPickerBtn.disabled) {
                event.preventDefault();
                openMainModels();
                return;
            }
            if (event.key !== 'Enter') return;
            event.preventDefault();
            commitMainModel(mainModelInput.value);
        });
        mainPickerBtn.addEventListener('click', () => openMainModels());
        root.querySelector('[data-refresh-main]').addEventListener('click', () => triggerRefresh(root, 'main', 'mainModelsMessage', onRefreshMainModels));

        const profileBtn = root.querySelector('[data-profile]');
        profileBtn.addEventListener('click', () => openBtnMenu(profileBtn, id => {
            abortForm(root, 'rewrite');
            delete root.dataset.modelsMessage;
            onRoute({ profileId: id, model: '' }); sync(); refresh();
        }));

        const rewriteModelInput = root.querySelector('[data-model]');
        const rewritePickerBtn = root.querySelector('[data-model-picker]');
        const rewriteCombo = rewriteModelInput.closest('.auto-rewrite-combo');
        const openRewriteModels = (opts = {}) => {
            openBtnMenu(rewritePickerBtn, val => {
                rewriteModelInput.value = val;
                onRoute({ model: val }); sync();
            }, rewriteCombo, opts);
            const route = getRouting();
            if (menu.isOpenFor(rewritePickerBtn) && route.canFetch && !route.catalogLoaded
                && !requests.has(`${root.dataset.formId}:rewrite`)) {
                void triggerRefresh(root, 'rewrite', 'modelsMessage', onRefreshModels);
            }
        };
        rewriteModelInput.addEventListener('click', () => {
            if (!rewritePickerBtn.hidden && !rewritePickerBtn.disabled) openRewriteModels({ keepOpen: true });
        });
        rewriteModelInput.addEventListener('input', event => {
            onRoute({ model: event.target.value }); sync();
        });
        rewriteModelInput.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown' && !rewritePickerBtn.hidden && !rewritePickerBtn.disabled) {
                event.preventDefault();
                openRewriteModels();
            }
        });
        rewritePickerBtn.addEventListener('click', () => openRewriteModels());
        root.querySelector('[data-refresh-models]').addEventListener('click', () => triggerRefresh(root, 'rewrite', 'modelsMessage', onRefreshModels));
        forms.add(root);
        return root;
    };
    const sync = () => {
        const settings = getSettings();
        const route = getRouting();
        const busy = getView().busy;
        library.sync();
        for (const root of forms) {
            const seq = root.dataset.formId;
            root.querySelector('[data-auto]').checked = settings.auto;

            const names = Array.from(document.querySelectorAll('#settings_preset_openai option'), option => option.text);
            for (const btn of root.querySelectorAll('[data-round-preset]')) {
                const selected = settings[btn.dataset.roundPreset] || '';
                const entries = [{ value: '', label: 'Use SillyTavern’s current preset' }, ...names.map(name => ({ value: name, label: name }))];
                if (selected && !names.includes(selected)) entries.push({ value: selected, label: selected, tag: 'Deleted' });
                setDropdownButton(btn, entries, selected);
                btn.title = selected || 'Use SillyTavern’s current preset';
                btn.disabled = busy || !names.length;
            }

            // Main API group
            const mainProfileBtn = root.querySelector('[data-main-profile]');
            const mainEntries = [
                { value: '', label: 'Current manual connection (no configuration selected)', tag: '' },
                ...route.mainProfiles.map(p => ({ value: p.id, label: p.name, tag: p.api })),
            ];
            if (route.mainProfileId && !mainEntries.some(e => e.value === route.mainProfileId)) {
                mainEntries.push({ value: route.mainProfileId, label: 'Current configuration', tag: '' });
            }
            setDropdownButton(mainProfileBtn, mainEntries, route.mainProfileId);
            mainProfileBtn.disabled = busy || !route.mainCanProfile;

            const mainModel = root.querySelector('[data-main-model]');
            if (document.activeElement !== mainModel) mainModel.value = route.mainModel;
            mainModel.title = route.mainModel || 'Select or enter a main model name';
            mainModel.placeholder = route.supported ? 'Select or enter a main model name' : 'Changing the main model is only supported with the Chat Completion API';
            mainModel.disabled = busy || !route.mainCanModel;
            const mainPicker = root.querySelector('[data-main-picker]');
            const mainModelItems = route.mainModels.map(m => ({ value: m.id, label: m.id, sub: m.label !== m.id ? m.label : '' }));
            const mainLoading = requests.has(`${seq}:main`);
            if (mainLoading) mainModelItems.push({ value: '__auto_rewrite_loading__', label: 'Loading models for this API…', disabled: true });
            else if (!route.mainCatalogLoaded && root.dataset.mainModelsMessage) mainModelItems.push({ value: '__auto_rewrite_status__', label: root.dataset.mainModelsMessage, disabled: true });
            else if (!mainModelItems.length && route.mainCanFetch) mainModelItems.push({ value: '__auto_rewrite_empty__', label: 'The model list will load when opened', disabled: true });
            mainPicker.dataset.items = JSON.stringify(mainModelItems);
            mainPicker.dataset.value = route.mainModel;
            mainPicker.hidden = mainModelItems.length === 0;
            mainPicker.disabled = busy || !route.mainCanModel || mainModelItems.length === 0;
            if (menu.isOpenFor(mainProfileBtn) && mainProfileBtn.disabled) menu.close();
            if (menu.isOpenFor(mainPicker) && mainPicker.disabled) menu.close();
            menu.update({ anchor: mainPicker, items: mainModelItems, value: route.mainModel });

            const mainRefreshBtn = root.querySelector('[data-refresh-main]');
            mainRefreshBtn.disabled = busy || !route.mainCanFetch || mainLoading;
            mainRefreshBtn.classList.toggle('is-loading', mainLoading);
            mainRefreshBtn.querySelector('i').classList.toggle('fa-spin', mainLoading);
            const mainHint = root.querySelector('[data-main-hint]');
            const mainHintText = root.dataset.mainModelsMessage || (!route.mainCanProfile ? 'Connection Manager was not detected. Enter a model directly or configure it in SillyTavern’s API panel.' : '');
            mainHint.hidden = !mainHintText;
            mainHint.textContent = mainHintText;

            // Rewrite group
            const profileBtn = root.querySelector('[data-profile]');
            const rewriteEntries = [
                { value: '', label: 'Use current API', tag: '' },
                ...route.profiles.map(p => ({ value: p.id, label: p.name, tag: p.api })),
            ];
            if (settings.profileId && !rewriteEntries.some(e => e.value === settings.profileId)) {
                rewriteEntries.push({ value: settings.profileId, label: 'Configuration deleted · Select another', tag: '' });
            }
            setDropdownButton(profileBtn, rewriteEntries, settings.profileId);
            profileBtn.disabled = busy;

            const model = root.querySelector('[data-model]');
            if (document.activeElement !== model) model.value = settings.model;
            model.title = settings.model || route.model || 'Use the default model or enter a model name';
            model.placeholder = route.model ? `Default: ${route.model}` : 'Use the default model or enter a model name';
            model.disabled = busy || !route.supported;
            const rewritePicker = root.querySelector('[data-model-picker]');
            const rewriteLoading = requests.has(`${seq}:rewrite`);
            const rewriteModelItems = route.models.length || route.canFetch
                ? [{ value: '', label: 'Use default model (no override)', sub: '' }, ...route.models.map(m => ({ value: m.id, label: m.id, sub: m.label !== m.id ? m.label : '' }))]
                : [];
            if (rewriteLoading) rewriteModelItems.push({ value: '__auto_rewrite_loading__', label: 'Loading models for this API…', disabled: true });
            else if (!route.catalogLoaded && root.dataset.modelsMessage) rewriteModelItems.push({ value: '__auto_rewrite_status__', label: root.dataset.modelsMessage, disabled: true });
            rewritePicker.dataset.items = JSON.stringify(rewriteModelItems);
            rewritePicker.dataset.value = settings.model;
            rewritePicker.hidden = rewriteModelItems.length === 0;
            rewritePicker.disabled = busy || !route.supported || rewriteModelItems.length === 0;
            if (menu.isOpenFor(profileBtn) && profileBtn.disabled) menu.close();
            if (menu.isOpenFor(rewritePicker) && rewritePicker.disabled) menu.close();
            menu.update({ anchor: rewritePicker, items: rewriteModelItems, value: settings.model });

            const rewriteRefreshBtn = root.querySelector('[data-refresh-models]');
            rewriteRefreshBtn.disabled = busy || !route.supported || rewriteLoading;
            rewriteRefreshBtn.classList.toggle('is-loading', rewriteLoading);
            rewriteRefreshBtn.querySelector('i').classList.toggle('fa-spin', rewriteLoading);
            root.querySelector('[data-model-hint]').textContent = route.error || (!route.supported
                ? 'Model selection supports the Chat Completion API. If unspecified, the current connection is used.'
                : root.dataset.modelsMessage || '');
            root.querySelector('[data-route-summary]').textContent = route.error || settings.model || route.model || 'Use current model';
        }
        if (bar) bar.querySelector('[data-auto]').checked = settings.auto;
        if (settingsLauncher) {
            settingsLauncher.dataset.auto = String(settings.auto);
            settingsLauncher.title = `Reply Rewrite settings · Auto Rewrite${settings.auto ? 'On' : 'Off'}`;
        }
    };
    const openSettings = () => {
        if (dialog) { dialog.focus(); return; }
        dialog = document.createElement('dialog');
        dialog.className = 'auto-rewrite-dialog';
        dialog.id = 'auto-rewrite-settings-dialog';
        dialog.setAttribute('aria-label', 'Reply Rewrite settings');
        const heading = document.createElement('div');
        heading.className = 'auto-rewrite-dialog-heading';
        heading.innerHTML = '<div><h3>Rewrite settings</h3></div><button type="button" class="auto-rewrite-icon-button" aria-label="Close settings"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>';
        const form = controls();
        const activeDialog = dialog;
        let backdropPressed = false;
        const isBackdrop = event => {
            if (event.target !== activeDialog) return false;
            const bounds = activeDialog.getBoundingClientRect();
            return event.clientX < bounds.left || event.clientX > bounds.right
                || event.clientY < bounds.top || event.clientY > bounds.bottom;
        };
        activeDialog.addEventListener('pointerdown', event => { backdropPressed = event.button === 0 && isBackdrop(event); });
        activeDialog.addEventListener('pointercancel', () => { backdropPressed = false; });
        activeDialog.addEventListener('click', event => {
            const dismiss = backdropPressed && isBackdrop(event);
            backdropPressed = false;
            if (dismiss) activeDialog.close();
        });
        heading.querySelector('button').addEventListener('click', () => dialog?.close());
        dialog.append(heading, form);
        dialog.addEventListener('cancel', event => { if (menu.isOpen()) { event.preventDefault(); menu.close(); } });
        dialog.addEventListener('close', () => {
            menu.close(); abortForm(form); forms.delete(form); activeDialog.remove();
            if (dialog === activeDialog) {
                dialog = null;
                settingsLauncher?.setAttribute('aria-expanded', 'false');
                settingsEntry?.querySelector('button').setAttribute('aria-expanded', 'false');
            }
        });
        document.body.append(dialog);
        sync();
        refresh();
        dialog.showModal();
        settingsLauncher?.setAttribute('aria-expanded', 'true');
        settingsEntry?.querySelector('button').setAttribute('aria-expanded', 'true');
    };
    const makeBar = () => {
        const root = document.createElement('div');
        root.className = 'auto-rewrite-actions';
        root.setAttribute('role', 'group');
        root.setAttribute('aria-label', 'Reply Rewrite');
        root.innerHTML = `<div class="auto-rewrite-row"><div class="auto-rewrite-main">
            <button type="button" class="auto-rewrite-primary" data-rewrite><i class="fa-solid fa-pen-nib" aria-hidden="true"></i><span>Rewrite reply</span></button>
            <button type="button" class="auto-rewrite-quick-trigger" data-quick-toggle aria-expanded="false" title="Show or hide instructions for this rewrite"><i class="fa-solid fa-comment-dots" aria-hidden="true"></i><span>Quick instructions</span><span class="auto-rewrite-quick-dot" data-quick-dot hidden></span></button>
            <div class="auto-rewrite-meta" hidden>
                <i class="fa-solid fa-circle-notch auto-rewrite-indicator" aria-hidden="true" hidden></i>
                <span data-caption role="status"></span><span class="auto-rewrite-time" data-time></span>
            </div>
            <button type="button" data-jump><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>View original</span></button>
        </div>
        <div class="auto-rewrite-buttons">
            <label class="auto-rewrite-quick-toggle" title="Automatically rewrite once generation finishes"><input type="checkbox" role="switch" aria-label="Auto Rewrite" data-auto><span>Auto Rewrite</span></label>
            <button type="button" class="auto-rewrite-icon-button" data-settings title="Rewrite settings" aria-label="Rewrite settings" aria-haspopup="dialog"><i class="fa-solid fa-sliders" aria-hidden="true"></i></button>
        </div></div>
        <div class="auto-rewrite-quick-box" data-quick-box hidden>
            <textarea class="auto-rewrite-quick-input" rows="1" placeholder="Enter instructions for this rewrite… (Ctrl+Enter to rewrite now)" aria-label="Quick instructions" data-quick-input></textarea>
            <button type="button" class="auto-rewrite-quick-mode" data-quick-mode data-mode="append" title="Click to switch between appending to always-on instructions and using only these quick instructions">Append</button>
            <button type="button" class="auto-rewrite-primary auto-rewrite-quick-run" data-quick-run title="Rewrite now using the current quick instructions"><i class="fa-solid fa-play" aria-hidden="true"></i><span>Rewrite now</span></button>
        </div>`;
        const quickInput = root.querySelector('[data-quick-input]');
        const resizeQuickInput = () => {
            quickInput.style.height = 'auto';
            const nextHeight = Math.min(quickInput.scrollHeight + 2, 96);
            quickInput.style.height = `${nextHeight}px`;
            quickInput.style.overflowY = quickInput.scrollHeight + 2 > 96 ? 'auto' : 'hidden';
        };
        root.querySelector('[data-rewrite]').addEventListener('click', () => onRewrite(shown?.reply));
        root.querySelector('[data-quick-toggle]').addEventListener('click', () => {
            const nextOpen = !shown?.quick?.open;
            onQuickChange?.({ open: nextOpen });
            if (nextOpen) requestAnimationFrame(() => { resizeQuickInput(); quickInput.focus(); });
        });
        quickInput.addEventListener('input', () => {
            resizeQuickInput();
            onQuickChange?.({ text: quickInput.value });
        });
        quickInput.addEventListener('keydown', event => {
            event.stopPropagation();
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                const runBtn = root.querySelector('[data-quick-run]');
                if (!runBtn.disabled) onRewrite(shown?.reply);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                onQuickChange?.({ open: false });
            }
        });
        root.querySelector('[data-quick-mode]').addEventListener('click', () => {
            const nextMode = shown?.quick?.mode === 'replace' ? 'append' : 'replace';
            onQuickChange?.({ mode: nextMode });
        });
        root.querySelector('[data-quick-run]').addEventListener('click', () => onRewrite(shown?.reply));
        root.querySelector('[data-jump]').addEventListener('click', () => {
            if (shown?.busy) void onVersions();
            else onJump(shown?.reply, shown?.link?.target);
        });
        root.querySelector('[data-auto]').addEventListener('change', event => { onAuto(event.target.checked); sync(); refresh(); });
        root.querySelector('[data-settings]').addEventListener('click', openSettings);
        return root;
    };
    function render() {
        if (disposed) return;
        const view = getView();
        shown = view;
        sync();
        for (const root of forms) {
            const node = root.querySelector('[data-status]');
            if (node.textContent !== view.status) node.textContent = view.status;
        }
        const host = view.reply && document.querySelector(`#chat > .mes[mesid="${view.reply.index}"]`);
        if (bar?.parentElement && bar.parentElement !== host) {
            bar.remove();
        }
        if (!host) {
            inlineNetworkLabel?.classList.remove('auto-rewrite-inline-network');
            inlineNetworkLabel = null;
            clearInterval(clock);
            clock = null;
            return;
        }
        if (!bar) {
            bar = makeBar();
            toolbarObserver.observe(bar);
            toolbarObserver.observe(bar.firstElementChild);
        }
        const mountedNewHost = bar.parentElement !== host;
        if (mountedNewHost) {
            host.append(bar);
        }
        bar.dataset.busy = String(view.busy);
        const enteredBusy = view.busy && !wasBusy;
        wasBusy = view.busy;
        if (enteredBusy || mountedNewHost) {
            requestAnimationFrame(() => ensureBarVisible(true));
            setTimeout(() => ensureBarVisible(true), 120);
            setTimeout(() => ensureBarVisible(true), 320);
            setTimeout(() => ensureBarVisible(true), 600);
        } else if (view.busy) {
            requestAnimationFrame(() => ensureBarVisible(false));
        }

        const button = bar.querySelector('[data-rewrite]');
        button.hidden = view.busy;
        button.disabled = view.busy || view.waiting || !view.canRewrite;
        button.querySelector('span').textContent = view.link ? 'Rewrite again' : 'Rewrite reply';
        button.classList.toggle('auto-rewrite-primary', !view.link);
        button.title = view.waiting
            ? 'Waiting for the save to finish before rewriting'
            : ((view.blocker && view.blocker !== 'Saving chat') ? view.blocker : view.composerBusy ? 'Send or clear the draft and attachments in the input box first' : `Rewrite current version ${view.reply.swipeId + 1}`);

        // This status is optional on upstream SillyTavern. Its label is replaced
        // per request, so the label from the initial reply cannot enter this row.
        const transportLabel = view.receiving && view.canBrowse
            ? document.querySelector('#generation_network_status:not([hidden]) > [role="status"]') : null;
        const networkLabel = transportLabel !== view.networkLabelAtStart ? transportLabel : null;
        if (networkLabel !== inlineNetworkLabel) {
            inlineNetworkLabel?.classList.remove('auto-rewrite-inline-network');
            networkLabel?.classList.add('auto-rewrite-inline-network');
            inlineNetworkLabel = networkLabel;
        }
        const networkPhase = networkLabel?.textContent;
        const phase = networkPhase === 'Request sent; waiting for provider response' ? 'Waiting for model response' : networkPhase;
        const caption = view.busy
            ? phase ? `Rewrite · ${phase}` : view.receiving ? 'Rewriting' : view.status
            : view.waiting
                ? (view.waitingReason === 'Saving chat' ? 'Waiting for the save to finish, then starting Auto Rewrite…' : 'Waiting for the current operation to finish, then starting Auto Rewrite…')
                : view.blocker || (view.link?.original ? 'Original' : view.stopped ? 'Stopped; rewrite kept' : view.link ? 'Rewrite' : '');
        const meta = bar.querySelector('.auto-rewrite-meta');
        meta.hidden = !caption;
        meta.dataset.passive = String(!view.busy && !view.waiting && !view.blocker && !view.stopped);
        const indicator = meta.querySelector('.auto-rewrite-indicator');
        indicator.hidden = (!view.busy && !view.waiting) || view.cancelled || view.stopping;
        const captionEl = meta.querySelector('[data-caption]');
        if (captionEl.textContent !== caption) captionEl.textContent = caption;
        const jump = bar.querySelector('[data-jump]');
        jump.hidden = view.busy ? !view.canBrowse : !view.link;
        jump.disabled = !view.busy && !view.idle;
        jump.querySelector('span').textContent = view.busy ? 'Versions' : view.link?.label ?? 'View original';
        jump.querySelector('i').className = `fa-solid ${view.busy ? 'fa-book-open' : 'fa-clock-rotate-left'}`;
        jump.title = view.busy ? 'View version history while rewriting continues in the background' : 'Switch reply version';
        bar.querySelector('[data-auto]').checked = getSettings().auto;
        const quick = view.quick ?? { text: '', mode: 'append', open: false };
        const quickOpen = Boolean(quick.open) && !view.busy;
        const hasQuickText = Boolean(quick.text.trim());
        bar.dataset.quickOpen = String(quickOpen);
        const quickToggle = bar.querySelector('[data-quick-toggle]');
        quickToggle.hidden = view.busy;
        quickToggle.setAttribute('aria-expanded', String(quickOpen));
        quickToggle.classList.toggle('is-active', quickOpen || hasQuickText);
        bar.querySelector('[data-quick-dot]').hidden = !hasQuickText;
        const quickBox = bar.querySelector('[data-quick-box]');
        quickBox.hidden = !quickOpen;
        const quickInput = bar.querySelector('[data-quick-input]');
        if (quickInput.value !== quick.text) {
            quickInput.value = quick.text;
            quickInput.style.height = 'auto';
            const nextHeight = Math.min(quickInput.scrollHeight + 2, 96);
            quickInput.style.height = `${nextHeight}px`;
            quickInput.style.overflowY = quickInput.scrollHeight + 2 > 96 ? 'auto' : 'hidden';
        }
        quickInput.disabled = view.busy;
        const quickModeBtn = bar.querySelector('[data-quick-mode]');
        const isReplace = quick.mode === 'replace';
        quickInput.placeholder = isReplace
            ? 'Replace mode: enter instructions for this rewrite… (Ctrl+Enter to rewrite)'
            : 'Enter instructions for this rewrite… (Ctrl+Enter to rewrite now)';
        quickModeBtn.dataset.mode = isReplace ? 'replace' : 'append';
        quickModeBtn.textContent = isReplace ? 'Replace' : 'Append';
        quickModeBtn.title = isReplace
            ? 'Current: Replace (send only these quick instructions and skip the always-on library). Click to switch to "Append".'
            : 'Current: Append (keep always-on instructions and append these quick instructions with highest priority). Click to switch to "Replace".';
        quickModeBtn.disabled = view.busy;
        const quickRunBtn = bar.querySelector('[data-quick-run]');
        const needText = isReplace && !hasQuickText;
        quickRunBtn.disabled = view.busy || view.waiting || !view.canRewrite || needText;
        quickRunBtn.title = needText
            ? 'Enter quick instructions first when using Replace mode'
            : (view.waiting ? 'Waiting for the save to finish before rewriting' : ((view.blocker && view.blocker !== 'Saving chat') ? view.blocker : view.composerBusy ? 'Send or clear the draft and attachments in the input box first' : 'Rewrite now using the current quick instructions（Ctrl+Enter）'));
        const timing = view.timing;
        const time = bar.querySelector('[data-time]');
        const elapsed = timing ? duration((timing.finishedAt ?? Date.now()) - timing.rewriteStartedAt) : '';
        time.hidden = !view.busy || !elapsed;
        if (time.textContent !== elapsed) time.textContent = elapsed;
        const route = getRouting();
        const rewriteText = route.error || `${route.label} · ${route.model || 'default model'}`;
        const swipeCount = view.reply.message.swipes?.length || 1;
        meta.title = [
            `Version ${view.reply.swipeId + 1}/${swipeCount}`,
            networkPhase || caption,
            elapsed && `Rewrite time ${elapsed}`,
            networkLabel?.nextElementSibling?.textContent.replace(/^ · [^·]+(?: · |$)/, ''),
            `Rewrite model: ${rewriteText}`,
        ].filter(Boolean).join('\n');
        if (view.busy && !clock) clock = setInterval(refresh, 1000);
        if (!view.busy && clock) { clearInterval(clock); clock = null; }
        if (!view.idle && !view.busy && !poll) poll = setTimeout(() => { poll = null; refresh(); }, 200);
    }
    function install() {
        const settingsTarget = document.querySelector('#extensions_settings2') ?? document.querySelector('#extensions_settings');
        if (!settingsEntry && settingsTarget) {
            settingsEntry = document.createElement('div');
            settingsEntry.id = 'auto-rewrite-settings-entry';
            settingsEntry.className = 'extension_container auto-rewrite-entry';
            settingsEntry.innerHTML = '<span class="auto-rewrite-entry-icon"><i class="fa-solid fa-pen-nib" aria-hidden="true"></i></span><span class="auto-rewrite-entry-title">Reply Rewrite</span><button type="button" class="menu_button auto-rewrite-entry-button" aria-label="Open Reply Rewrite settings" aria-haspopup="dialog" aria-expanded="false" aria-controls="auto-rewrite-settings-dialog"><i class="fa-solid fa-sliders" aria-hidden="true"></i><span>Settings</span></button>';
            settingsEntry.querySelector('button').addEventListener('click', openSettings);
            settingsTarget.append(settingsEntry);
        }
        const toolsMenu = document.getElementById('extensionsMenu');
        if (!settingsLauncher && toolsMenu) {
            settingsLauncher = document.createElement('button');
            settingsLauncher.type = 'button';
            settingsLauncher.id = 'auto-rewrite-settings-menu';
            settingsLauncher.className = 'list-group-item flex-container flexGap5';
            settingsLauncher.setAttribute('aria-label', 'Open Reply Rewrite settings');
            settingsLauncher.setAttribute('aria-haspopup', 'dialog');
            settingsLauncher.setAttribute('aria-expanded', 'false');
            settingsLauncher.setAttribute('aria-controls', 'auto-rewrite-settings-dialog');
            settingsLauncher.innerHTML = '<i class="fa-solid fa-sliders extensionsMenuExtensionButton" aria-hidden="true"></i><span>Rewrite settings</span>';
            settingsLauncher.addEventListener('click', openSettings);
            toolsMenu.append(settingsLauncher);
        }
        const chat = document.getElementById('chat');
        if (!observer && chat) {
            observer = new MutationObserver(() => { onMutation(); refresh(); });
            observer.observe(chat, { childList: true });
        }
        if (!chatResizeObserver && chat) {
            chatResizeObserver = new ResizeObserver(() => ensureBarVisible(Boolean(shown?.busy)));
            chatResizeObserver.observe(chat);
        }
        sync(); refresh();
    }
    return { install, refresh, sync, openSettings, openLibrary: library.open, dispose() {
        disposed = true;
        library.dispose();
        document.removeEventListener('visibilitychange', onVisibility);
        observer?.disconnect();
        chatResizeObserver?.disconnect();
        toolbarObserver.disconnect();
        if (frame) cancelAnimationFrame(frame);
        clearTimeout(poll); clearInterval(clock);
        menu.destroy();
        for (const request of requests.values()) request.abort();
        requests.clear();
        inlineNetworkLabel?.classList.remove('auto-rewrite-inline-network');
        dialog?.close(); settingsLauncher?.remove(); settingsEntry?.remove(); bar?.remove(); forms.clear();
    } };
}
