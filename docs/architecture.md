# Architecture

quikleaf is a Tauri v2 desktop application with a Rust backend and a TypeScript frontend whose UI is built from [bitwrench](https://github.com/deftio/bitwrench) TACO objects.

## Overview

```
┌─────────────────────────────────────────────────────┐
│                    Tauri Webview                     │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────┐  │
│  │   Editor      │  │   Chat UI    │  │ Settings  │  │
│  │  (quikdown)   │  │   (QD)       │  │           │  │
│  └──────┬───────┘  └──────┬───────┘  └─────┬─────┘  │
│         │                 │                │        │
│         └────────┬────────┴────────┬───────┘        │
│                  │   invoke()      │                │
├──────────────────┼─────────────────┼────────────────┤
│                  │  Tauri IPC      │                │
│  ┌───────────────┴─────────────────┴──────────────┐ │
│  │              Rust Backend                       │ │
│  │  ┌─────────┐  ┌─────────┐  ┌────────────────┐  │ │
│  │  │  fs.rs  │  │ llm.rs  │  │  project.rs    │  │ │
│  │  │ File IO │  │ LLM API │  │ Memory/KV/File │  │ │
│  │  └─────────┘  └────┬────┘  └────────────────┘  │ │
│  └─────────────────────┼──────────────────────────┘ │
└────────────────────────┼────────────────────────────┘
                         │ HTTP (reqwest)
                    ┌────┴────┐
                    │ LLM API │
                    │ Server  │
                    └─────────┘
```

## Backend (Rust)

Located in `src-tauri/src/`. Commands are in `src-tauri/src/commands/`.

| Module | Purpose |
|--------|---------|
| `main.rs` | CLI argument parsing, app builder, state management, asset protocol, the native menu (its About item emits `menu-about`, which opens the app's own About dialog) |
| `lib.rs` | Library entry point, mirrors main.rs for Tauri mobile/test targets |
| `commands/cli.rs` | `--help` / `--version` (printed before the builder runs) and the unknown-flag warning; the help text is mirrored in `npm/quikleaf/help.js` |
| `commands/fs.rs` | File read/write via Tauri commands, `allow_path` (fs-scope widening for dropped files), `image_save` |
| `commands/llm.rs` | LLM API proxy — streams responses from OpenAI/Anthropic endpoints via reqwest; each request's `auth` says where its key is, and `auth_headers` builds the provider's headers |
| `commands/keys.rs` | API keys: the OS keychain (`keyring`, one entry per host origin) or `QUIKLEAF_API_KEY` from the environment / a `.env` file; `resolve_key` per request, `api_key_set` / `_delete` / `_status` / `_write_env` / `_clear_env`. See [key-management.md](key-management.md) |
| `commands/project.rs` | Project state management, memory/KV store, file tools scoped to project root |
| `commands/project.rs` (`project_search`) | Case-insensitive substring/regex search over project text files, skipping VCS and build directories |
| `commands/watch.rs` | `WatchHub`: notify-based watching of each tab's file plus a 1.5 s size/mtime poller, emitting `file-changed` |
| `commands/diag.rs` | Performance log (JSON lines in the OS log dir: append/tail/clear/reveal), the `quikleaf` CLI shim installer (refuses in a debug build) and `build_info` for About |
| `commands/mod.rs` | Module declarations |

### State Management

- `LaunchInfo` — wraps the CLI-parsed `LaunchMode`, shared to the webview via managed state
- `LaunchMode` — enum: `Simple { file_path }` or `Project { project_root, project_file, exists }`
- `ProjectState` — Mutex-wrapped project data (root, open file, memory, KV store)

### LLM Proxy

The `llm_chat_stream` command accepts the full request body, proxies it to the configured LLM endpoint, reads the SSE response and emits one Tauri event per chunk back to the webview (`llm_chat` is the non-streaming form, used for model listing). This avoids CORS issues and keeps API keys server-side: the backend reads the key from the keychain or `.env` file for each request.

## Frontend (TypeScript)

Located in `src/`. Built with Vite, runs in Tauri's webview. `index.html` is an empty `<div id="app">`; `main.ts` mounts the whole shell with `bw.mount()`.

| Module | Purpose |
|--------|---------|
| `main.ts` | Mounts the shell, file operations, project mode detection, keyboard shortcuts |
| `ui/theme.ts` | Two bitwrench themes (`bw.loadStyles()` light, and dark scoped under `.dark`) plus app CSS written with `bw.css()` over CSS custom properties |
| `ui/shell.ts` | Title bar (File/View menus, LLM status, Settings, Help, About, theme toggle), toggle buttons, `makeMain` (`#tab-body` with `#editor-frame`), the chat drawer pull, status bar as TACO |
| `ui/editor-toolbar.ts` | The tab's control row: Files/Outline/Chat toggles, the headless quikdown editor's controls (Source/Split/Rendered, Undo/Redo, Copy MD/HTML/Rendered), Info toggle |
| `ui/format-toolbar.ts` | The formatting row: one button per quikdown `format()` command (bold … indent), pressed state from the editor's `onSelectionChange`; View → Formatting Bar hides it |
| `ui/appearance.ts` | Theme (light/dark/system), font sizes, preview style class and the user's preview CSS |
| `diag/log-pane.ts` | The log tab's viewer: live entries via `onLogEvent`, the file's tail on first show, filter, Follow, Clear |
| `ui/about.ts` | About dialog (`bw.makeModal`) with system-browser links |
| `ui/taco.ts` | Helpers: `withAttrs()` to add ids to factory output, typed `makeModal()`, element lookups |
| `ui/toast.ts` | Notifications via `bw.makeToast` in a lazily created container |
| `ui/tabbar.ts` | Editor tab bar (`bw.syncChildren` keyed by tab id) |
| `ui/outline.ts`, `ui/findbar.ts`, `ui/focus.ts`, `ui/stats.ts` | Outline panel, find & replace bar, focus mode, status-bar word count |
| `ui/panes.ts` | Per-tab pane layout `[chat \| quikdown view \| info]`: applies the active tab's `view` to the DOM, toggles write back to the tab, keeps quikdown's mode in step |
| `ui/infopane.ts` | Info pane: document facts (location, words, chars, lines, reading time, headings) and chat facts (scope, turns, tool calls, provider, per-chat model picker, Clear) |
| `editor/tabs.ts` | Pure tab model (document tabs and the single project tab, each with a `view`); publishes `tabs:changed` |
| `editor/documents.ts` | Session controller: binds tabs to the single quikdown instance, open/save/close, unsaved prompts, shortcuts |
| `editor/find.ts`, `editor/outline.ts`, `editor/stats.ts`, `editor/export.ts` | Pure logic for find/replace, heading parsing, document stats, standalone HTML export and print |
| `editor/paths.ts`, `editor/images.ts`, `editor/links.ts`, `editor/dropzone.ts` | Path helpers; relative images resolved to the `asset://` scheme at render time (quikdown's `resolveImageSrc`), image paste (`image_save`) and image links; preview link clicks (`onLinkClick`: browser, a tab for text files, never the webview); native file drops (`onDragDropEvent`) |
| `editor/watch.ts` | The Watch toggle: `watch_start`/`watch_stop` per tab, `file-changed` events debounced into `reloadDocument()`, prompts for dirty tabs, `--watch` at launch |
| `chat/diff.ts`, `chat/review.ts`, `chat/plan.ts`, `chat/outline.ts` | Line diff, Accept/Reject review cards, plan card, heading tool |
| `diag/perf.ts` | Stopwatch, time-to-first-token / tok/s math, formatting, `logEvent()` client for the performance log |
| `editor/editor.ts` | The quikdown editor behind the API quikleaf uses (`quikdown/edit-standalone`, headless): mode, selection and edits, formatting, scroll and lines, history, copy, and the change / mode / selection / render / link / image-resolver callbacks. Nothing else touches the editor's panes. Renderer switches over quikdown's setters, none of them an edit: `setHtmlMode` (`setAllowUnsafeHTML`), `setFootnotes` (`setFootnotes`), `setDollarMath` (`setInlineMath` + `setDisplayMath`) |
| `chat/session.ts` | One chat session per tab: scope (document / project), provider-format history, visible transcript, plan, model override, stats, and the chat's own log element; `exportChatHistory` / `importChatHistory` for `quikleaf.prj` |
| `chat/chat-ui.ts` | Chat pane TACO: mounts the active tab's session log, header naming the target, streaming bubbles via `bw.append`/`bw.patch`, scoped tool dispatch loop, slash commands |
| `chat/chat-utils.ts` | System prompt, tool schemas, provider-neutral message shaping |
| `chat/providers.ts` | Provider adapters — translates between internal format and OpenAI/Anthropic APIs |
| `settings/settings.ts` | Settings dialog (bitwrench modal + form controls: LLM, Appearance, Rendering, chat display, agent, project, diagnostics), localStorage, auto-detect; `renderOptionsOf` maps HTML mode, footnotes and dollar math to the editor; Key storage, the API key field (handed to the backend on Save, never kept) and `migrateStoredKey` (moves a pre-1.2.9 plain-text key to the keychain) |
| `settings/keys.ts` | The webview's side of key storage: `keyAuthFor` (what a request names: none, keychain, env), `storeKey`, `removeKey`, `keyStatus`, `migrateLegacyKey`. Never holds a stored key |
| `project/file-tree.ts` | File tree sidebar for project mode |
| `project/persist.ts` | Debounced `project_save` so the project file (`.quikleaf/quikleaf.prj` by default, or `quikleaf.prj` in the root per Settings → Project) follows the open file, open tabs, chat history, scratchpad and KV store |

### UI rules

- Every element is a TACO `{t, a, c, o}`; event handlers live in `a:`.
- Updates use bitwrench verbs (`bw.patch`, `bw.toggleClass`, `bw.clear`, `bw.remove`), never `innerHTML`.
- Dark mode is a one-class toggle (`.dark` on `#app`); both themes derive from the same seed accent.
- Chat display toggles are classes on `#chat-panel` (`show-timestamps`, `show-timing`, `show-tools`): bubbles always render their meta line, timing and tool entries, so flipping a setting restyles history instantly. The status bar's `#status-timing` is written by `chat-ui.ts` after every model call (`statusTiming()` in `diag/perf.ts`: first token, tok/s, total, size, characters the turn wrote to the document).
- The chat and info panes live inside `#editor-column > #tab-body`, under the tab bar, not beside the window: the tab is the unit a chat belongs to. The chat is a drawer: the DOM order is always `[chat | editor | info]`, and `setChatSide("right")` (Settings → Chat drawer side) puts `chat-right` on `#tab-body`, which reorders the panes with flex `order`, flips the resize handle and moves the pull (`#chat-drawer-pull`, shown while `#tab-body.chat-closed`) to the other edge. It appears in place, like the other panels (no slide animation). Each session owns a `.chat-log` element; `chat-ui.ts` re-parents the active one into `#chat-messages` on tab switches (bitwrench's `append` takes TACO, not elements), so a background chat keeps its streaming bubble, review cards and plan card.

### Chat scope

A chat's scope is a trust boundary, enforced in `dispatchTool`, not just described in the prompt. A document chat's tools read and write the session's own tab (the editor when it is on screen, the parked text otherwise) and nothing else; file, search and tab tools return an error naming the document. The project chat has no document tools and sees only files under the project root, with tabs from outside the root filtered out of `tabs_list`. Memory and KV are project state and are offered only to project files and the project chat.

### Performance log

Each LLM request logs `ttft_ms`, `total_ms`, `chars`, `est_tokens` (chars/4), `tok_per_s`, model/host; each tool call logs its duration; each chat turn logs totals. Entries are JSON lines in the platform log directory (macOS `~/Library/Logs/com.deftio.quikleaf/quikleaf-perf.jsonl`). Settings → Diagnostics turns it off; `/log` and About → Diagnostics show the tail.

### Tool-Calling Loop

1. User sends message
2. Build messages array with system prompt + history
3. Send to LLM via `invoke("llm_chat_stream", ...)` and listen for chunk events
4. If response contains `tool_calls`:
   - Dispatch each tool call locally
   - Append tool results to messages
   - Send back to LLM (loop)
5. If response is plain text: display to user
6. Max 10 iterations; the Stop button aborts the stream and rejects pending edit reviews; no per-call timeout

[quikleaf-chat-internals.md](quikleaf-chat-internals.md) goes through this in detail: the prompt text, the dispatcher's gates, the provider message shapes and the proxy's SSE parsing.

## Key Dependencies

| Dependency | Role |
|-----------|------|
| quikdown (npm) | Markdown parser and editor with all fence renderers |
| bitwrench (npm) | UI library: TACO → DOM, `make*()` components, generated theming |
| Tauri v2 | Desktop app framework (Rust + webview) |
| tauri-plugin-dialog | Native file open/save dialogs |
| tauri-plugin-fs | Filesystem access from frontend |
| tauri-plugin-shell | Open external URLs in system browser |
| reqwest (Rust) | HTTP client for LLM API proxying |
| serde (Rust) | JSON serialization for commands and state |

## Build Pipeline

```
npm install          → Install frontend deps (includes quikdown; its editor chunk is ~8.4 MB, 2.4 MB gzipped)
vite build           → Bundle TypeScript → dist/
cargo build          → Compile Rust backend
tauri build          → Package: app + webview + bundled assets → installer
```

The editor comes from quikdown's package export `quikdown/edit-standalone`, the standalone ESM bundle with every fence library (highlight.js, mermaid, mathjax, leaflet, three.js, etc.); Vite puts it in its own `quikdown` chunk.
