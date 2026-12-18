# SillyTavern Auto Rewrite (Standalone)

An extension that automatically or manually rewrites a reply after generation. It works with the official SillyTavern release and does not require changes to SillyTavern itself.

## Why use this extension?

An initial model response can feel awkward, overly polished, or inconsistent. Asking the model to rewrite it manually adds an extra message to the chat and wastes context.

This extension automates that second pass. In Chat Completion mode, it generates a new swipe on the original message and keeps the first draft as an earlier version.

## How it works

Click **Rewrite Reply** above the input box, or enable **Auto Rewrite**. The extension waits for the current response to be saved, then runs a rewrite in the background through the normal conversation flow:

1. In Chat Completion mode, SillyTavern's native swipe generation streams the rewrite as a new version of the original message. The first draft and rewrite instructions are injected into the native chat as `assistant draft → user instructions`; they are not appended after preset control messages and do not create an extra instruction message in chat history.
2. The extension keeps the same message object and message index, stores the original and rewritten text as separate swipes, and notifies the original message that it was updated. If stopped manually, any rewrite text already received is kept; if no text was received, an error occurs, or the chat changes, the original is restored. The same-message path also saves a snapshot on stop so the rewrite can be recovered after a refresh.
3. If native tool continuation creates extra intermediate messages, they are folded back into the original message and archived in the rewrite metadata. Non-Chat-Completion modes and older SillyTavern versions without the required native APIs use a compatibility path that temporarily creates a normal message and merges it afterward.

The chat does not gain extra messages, and the extension does not trigger a third generation.

## Features

- **Input toolbar:** Provides **Rewrite Reply**, **View Original / Return to Rewrite**, **Auto Rewrite**, and settings above the input box. Switching between the original and rewrite does not call the model again.
- **View other versions while rewriting:** In supported SillyTavern versions, open the native version history while a rewrite is running. Expanded versions use the chat's display style and formatting regexes. Generation continues in the background, and closing the history returns to the current rewrite.
- **Rewrite progress:** The toolbar shows the current phase and elapsed time, and can open version history. SillyTavern versions with network status also show when a rewrite request is being received. The settings dialog has a fixed outer height and scrollable content.
- **Auto Rewrite:** Off by default. When enabled, each newly generated reply—including a new swipe made with the right arrow—is rewritten once. Browsing existing versions does not trigger a rewrite.
- **Settings access:** Open the same settings dialog from **Settings** beside **Reply Rewrite** on the extension settings page, **Rewrite Settings** at the bottom of the lower-left tools menu, or the settings icon in the input toolbar. Click outside the dialog to close it.
- **Custom instructions:** Edit the rewrite instructions sent to the model. Updating them replaces the old default while preserving other instructions you have written.
- **Instruction library:** Save multiple independent entries and combine them in ascending order. Entries can always be active or bound to presets and characters; matching can require either binding or both. Entries can be reordered, copied, disabled, deleted and restored, and imported/exported as JSON. Existing single instructions are migrated to **Always-on Instructions**.
- **Native stop and draft recovery:** Use SillyTavern's stop button to keep the rewrite text received so far and the previous draft. If no rewrite text has arrived, the original is restored. Partial output is not marked as a completed generation. If MVU has not finished parsing, the text is kept and this turn's initial variables are temporarily retained without starting another parse request.

## Installation

In SillyTavern, open **Extensions → Install Extension** and enter the repository URL:

```text
https://github.com/wujimol/SillyTavern-Auto-Rewrite
```

Alternatively, download the source and place `index.js`, `revisions.js`, `inplace-rewrite.js`, `background-scheduler.js`, `mvu-compat.js`, `ui.js`, `feedback-library.js`, `feedback-library-ui.js`, `model-routing.js`, `manifest.json`, and `style.css` in SillyTavern's third-party extensions directory, then refresh the page.

> If you previously installed an older customized version, disable or replace it first to avoid both extensions running at once.

## Rewrite model and API configuration

Rewrite instructions are composed from the currently active library entries. Entries with lower order numbers come first; entries with the same number retain their library order. Only entry content is concatenated—no headings are added and the writing preset's message structure is not changed. The composition is fixed when a rewrite starts, so edits made during generation apply to the next rewrite.

For example, set a preset format to order 1, always-on instructions to order 2, and character-specific instructions to order 3. When the preset or character changes, only the matching format, always-on, and specialized entries are combined. The preset picker shows presets for the current API; after switching APIs, you can bind that API's presets, while existing bindings are retained. Presets are bound by API type and name, so a renamed preset must be rebound. Characters are bound by card-file identifier and follow renames made in SillyTavern. Imports append entries without replacing existing ones.

New installations enable **Default Instructions**, which asks the model to analyze the draft (about 1,500 words) before producing the complete rewritten reply. **Extended Instructions** is included but disabled initially. To use it, disable the default entry and enable the extended one in the instruction library.

In the **Rewrite Model** settings card, choose **Use Current API** or a saved Chat Completion API configuration from SillyTavern's connection manager, then select or enter a model identifier. If the identifier is blank, the selected configuration's saved model is used. If neither is specified, the initial generation's connection is reused. You can use one model for the first response and another model or provider for the rewrite.

The model picker supports SillyTavern's existing models, models previously saved for the same connection, and manually entered identifiers. Opening the picker fetches the selected provider's model list and updates the open menu; lists already fetched for a connection are reused for the current page. Use the refresh button to fetch again. Providers that do not supply a list can be configured by entering an exact model identifier. Lists are kept separate by connection; a list from another custom endpoint is not treated as available for the selected endpoint.

The extension temporarily switches only connection parameters, the model, and the secret ID used for the request. It does not switch the target configuration's writing preset, prompt post-processing, or regexes. It uses SillyTavern's native generation entry point and restores the initial parameters after completion, error, or cancellation. It does not rotate the server's default secret. Manual settings changes made during a run are preserved. Avoid starting background generations in other extensions that depend on the global connection while a rewrite is running.

Chat Completion APIs are supported, including custom OpenAI-compatible endpoints, Vertex, Google, and Claude. Switching between Text Completion and Chat Completion API types is not supported. Special request headers or custom request bodies should be saved in the API preset referenced by the connection configuration. When switching to a different custom endpoint without corresponding saved data, the previous endpoint's headers and request-body overrides are not carried over.

The model-selection feature has not been tested with automated tests, a build, browser regression, or a live API request.

## Notes and compatibility

- **Background tabs:** The rewrite queue uses message-task scheduling, with a Worker for background retries when available and ordinary timers as a fallback. Visibility changes and page restoration trigger a queue check and refresh the interface. The extension cannot guarantee continued operation if the browser freezes, discards, or closes the tab.
- **Completion notifications:** The optional `st.generation-notifications.sequence.v1` bridge lets SillyTavern treat the first response and automatic rewrite as one timed generation, and show a completion notification only after the final response finishes successfully. The extension works without this bridge. If SillyTavern itself waits for an animation frame in the background without releasing the generation state, its background-wait logic still needs to be fixed.
- **Extension events:** Same-message rewriting preserves native receive/tool events and emits `MESSAGE_UPDATED` and `MESSAGE_SWIPED` for the original message once the final reply is committed; it does not fabricate a second normal reply. It does not suppress the first response's completion event, undo arbitrary data written by other extensions, or guarantee that extensions which only record the initial text will update themselves. Those extensions need to handle update/swipe events.
- **Request structure:** The extension uses SillyTavern's existing in-chat injection mechanism. It does not rearrange the final API message array, switch writing presets, or suppress tool flows. The injected instructions may merge with same-role or same-depth preset injections, or be affected by custom context-reordering scripts; behavior cannot be guaranteed to match every preset.
- **Version 3.3 verification:** Tests, builds, browser regression, and live model requests were not run for that release. The same-message path should be verified with the presets and extensions used in practice.
- **MVU variables:** The extension waits for the first generation and MVU's additional parsing to finish, then gets the turn's initial variables from the latest valid snapshot before the original reply. The rewrite starts from that state and updates variables without accumulating changes from the first draft. The original and rewrite each keep their own swipe variables, and cancellation or refresh interruption restores the original's variables. If MVU chat-variable mirroring is enabled, it is restored or switched as well. If MVU is not enabled on the current page (even if old variables remain in chat history), or the rewrite does not produce a new MVU snapshot, the rewrite is retained with this turn's initial variables and no further parse request is started.
- **Other database extensions:** Standard conversation-flow presets continue to use SillyTavern's native flow. Rollback through MVU does not cover summaries, databases, or deleted history text written by other extensions.
- **Usage:** Each rewrite sends one additional model request. With Auto Rewrite enabled, one reply uses two requests.
- **Supported chats:** Single-character chats only. Group chats, greetings, and blank replies do not trigger a rewrite.

The MVU integration is based on source-code inspection and has not been tested with tests, a build, type-checking, lint, browser regression, or a live API request. To avoid MVU's three-second throttle on message-received events, a rewrite started immediately after the first response may briefly show **Waiting for MVU parsing window**.

## License

AGPL-3.0; see [LICENSE](LICENSE).
