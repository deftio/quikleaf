# Changelog

All notable changes to quikleaf are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.9] - Unreleased

AI assistance: the keychain storage, the .env option, the migration, the
CI permissions fix, the tests and the key-management guide were drafted
with Claude Code under the maintainer's direction; reviewed and released
by the maintainer.

### Security

- API keys are kept in the OS keychain (macOS Keychain, Windows Credential
  Manager, the Secret Service keyring on Linux), not in the webview's
  localStorage, where they were plain text (CodeQL
  `js/clear-text-storage-of-sensitive-data`). One entry per host origin;
  the Rust backend reads the key for each request and attaches it only to
  requests to the origin it was saved for, so switching presets cannot send
  one provider's key to another or to a local server. The webview hands a
  typed key over once and never holds a stored one; requests name where
  the key is (`auth`), never the key.
- A key saved by 1.2.8 or earlier is moved to the keychain the first time
  1.2.9 starts, and removed from localStorage. Without a keychain it goes to
  the `.env` file below (owner-only) and Settings switches to it; a toast
  says which.
- CI's workflow token is read-only by default (`permissions: contents:
  read`); the tag job keeps the write access it needs (CodeQL
  `actions/missing-workflow-permissions`).

### Added

- Settings → LLM provider → Key storage: *OS keychain (recommended)* or
  *Environment or .env file*, which reads `QUIKLEAF_API_KEY` from the
  environment, else from a `.env` file (the one named in Settings, or `.env`
  in the app's config folder). Saving a key in that mode writes the file
  with mode 0600 and keeps its other lines.
- The API key field is empty when Settings opens; a line under it says
  whether a key is stored for this host and where. Remove Key deletes it.
  If storing fails the dialog stays open with the key still typed.
- `quikleaf todo.md` for a file that does not exist yet opens a new,
  empty tab bound to that path, like `code` or `vim`: nothing is written
  until Save, which writes there without a dialog. A missing folder is
  refused with a message instead of created. `--watch` on a new file
  starts at its first save. Before, a missing file gave an error and an
  Untitled tab.
- docs/key-management.md: where keys live, how a request finds its key,
  the migration, the OS commands to inspect or delete a key, the threat
  model, troubleshooting.
- Tests: Rust unit tests for origins, per-host resolution, `.env` parsing
  and writing, owner-only files and status (plus an ignored round-trip
  against the real keychain); unit tests for the key module, the Settings
  controls and the migration; an end-to-end spec that no key reaches
  localStorage or an LLM request. New-file launch: unit tests and an end-to-end spec
  (new file, missing folder, `--watch` after the first save).

### Changed

- `llm_chat`, `llm_chat_stream` and `llm_list_models` take `auth` instead
  of `apiKey`; the provider headers are built in one place
  (`auth_headers`). Listing the built-in Anthropic models no longer asks
  for a key.
- New Rust dependency: `keyring` 4.2 (open-source-cooperative/keyring-rs).
- The watcher's start/stop deadlock test no longer fails at random on slow
  Linux machines: its writer pauses 200 µs between writes (still thousands
  of events a second in flight) instead of flooding notify's event thread,
  which had made `watch`/`unwatch` wait 10–60 s in every version; 50 cycles
  and a 120 s limit. The Rust suite runs in about 4 s instead of 12–18 s.

## [1.2.8] - 2026-12-19

AI assistance: the detached launch, the quikdown upgrade, the renderer
switches, the rendering probes and this entry were drafted with Claude Code under the maintainer's
direction; reviewed and released by the maintainer.

### Added

- View → Footnotes and View → HTML: Off / Safe Tags / All, also in a new
  Settings → Rendering section. Footnotes render `[^1]` references and
  `[^1]: …` notes; Safe Tags lets a fixed list of harmless tags (`<kbd>`,
  `<details>`, `<sup>`, `<img>` …) through with event handlers and unsafe
  URLs removed; All renders any HTML and is for trusted documents only.
  Both are off by default, switch live and are remembered.
- View → Dollar Math (also in Settings → Rendering): `$…$` inline math and
  `$$` display blocks, typeset with the bundled MathJax. Off by default,
  because with it on a `$` in prose can start math.
- Maps show land and borders offline: quikdown 1.3.8 draws its bundled
  Natural Earth basemap under the OpenStreetMap tiles, so a map with no
  network is no longer a blank background. `npm run dev` and `tauri dev`
  now serve the basemap files too (they got the page instead).

### Fixed

- Saving the Settings dialog no longer forgets settings it does not show:
  a Formatting Bar hidden from the View menu came back after Save, and
  showed while the dialog was open.
- The site and docs no longer claim that nothing touches the network (map
  tiles do, when online).

### Changed

- `quikleaf notes.md` returns the shell prompt at once, like `code` and
  `subl`: the app carries on in the background. On macOS and Linux the
  binary starts a detached copy of itself (its own process group, no
  terminal, so Ctrl+C or closing the terminal leaves the window alone)
  after printing any warnings; launches from Finder or the Dock and
  `tauri dev` builds are unchanged. On Windows the npm launcher starts the
  app detached. `--wait` (`-w`) keeps the old behaviour, for
  `EDITOR="quikleaf --wait"` and scripts.
- quikdown 1.3.9 (from 1.3.2), pinned to that exact version: HTML-escape
  and CodeQL fixes, Mermaid 12, a footnotes setter, dollar math, the
  basemap under tiles, and blockquotes that render right: paragraphs split
  by a bare `>` line are separate paragraphs, and headings, rules and lists
  inside a quote are blocks, not text. Turning footnotes on or off no longer rebuilds the
  editor.
- Tauri 2.13.1 (from 2.12.5), with the dialog 2.9, fs 2.8 and shell 2.6
  plugins and the matching JS packages. On Linux this moves the GTK bindings
  to gtk 0.19 / glib 0.22, which clears the glib `VariantStrIter`
  unsoundness advisory; it also brings `cookie` 0.18.4 (nonces could repeat
  in forked processes). Both were Dependabot alerts on `src-tauri/Cargo.lock`.
- Development dependencies patched for `npm audit` findings: vite 6.4.6
  (a network-exposed dev server could run code), ws 8.23.3, semver 7.8.6.
  `jsdom`, unused since the tests moved to happy-dom, is removed, and with
  it a parse5 denial-of-service advisory. The shipped app's npm
  dependencies had none.
- The npm launcher no longer reads the value after `--view` as a flag
  (`quikleaf --view --help` was printing help), matching the app.
- `.gitignore` ignores the whole `.claude/` folder (personal Claude Code
  settings), not just part of it.
- An end-to-end test that math, Mermaid and map fences render with every
  outside request blocked (the bundled MathJax and Mermaid are used, the
  CDN fallback is never taken, and the map draws its basemap).
- An end-to-end test of quoted paragraphs, headings, lists and rules.
- An end-to-end test that non-ASCII text (symbols, CJK, RTL, emoji,
  entities) renders as written in prose, tables and fences, with no
  mojibake or replacement characters.

## [1.2.7] - 2026-11-16

AI assistance: the flag, the formatting bar, the move to quikdown's editor
API, the tests and this entry were drafted with Claude Code under the
maintainer's direction; reviewed and released by the maintainer.

### Added

- A formatting bar under the tab's control row: Bold, Italic, Strikethrough,
  Code, Link · H1 H2 H3 · bulleted, numbered and task lists, Quote, Code
  Block, Table, Rule · Outdent, Indent. Every button works on whichever pane
  the caret is in, source or rendered, and shows pressed for the formatting
  at the caret. View → Formatting Bar hides it; the choice is remembered.
- Cmd/Ctrl+B and Cmd/Ctrl+I bold and italicize in both panes on every
  platform. On macOS the rendered pane had no way to do either: WebKit leaves
  those keys to the app's menu bar, which a Tauri window does not have.
  quikdown 1.3 binds them itself. Tab and Shift+Tab indent and outdent a
  list item.
- Links clicked in the rendered pane behave: web and mail links open in the
  system browser, a link to a markdown or text file beside the document
  opens it in a tab (wiki-style), and nothing navigates the window away from
  the app any more.
- One undo history per tab. Cmd+Z in a document can no longer bring back a
  different tab's text.
- `quikleaf --view source|split|rendered`: the view every tab starts in
  (default split). It applies to the startup tab and the file named on the
  command line, overrides the layout a project remembered for this launch,
  and tabs opened later inherit it as usual. `preview` is accepted as a
  synonym for `rendered`. An unknown or missing value is ignored with a
  warning on stderr, like an unknown flag.

### Changed

- quikdown 1.3.2 (from 1.2.22), and quikleaf now uses only the editor's
  public API (deftio/quikdown#39 and #41, which 1.3 closed): selection and
  edits, formatting, scroll and line positions, history, the typed
  `quikdown/edit-standalone` export, `onRender`, `onLinkClick`,
  `onSelectionChange` and `resolveImageSrc`. Find & replace, the outline,
  image rewriting, Watch reloads, focus mode and the chat's document tools
  no longer touch the editor's panes directly, so they work the same in the
  rendered pane: find selects a match and scrolls both panes to it, an
  outline click lands on the right heading even when two have the same
  text, and the chat's `document_insert` and `document_get_selection` follow
  the caret wherever it is.
- A code fence's language is the first word of its info string (quikdown
  1.3.2), so ```` ```js title=app.js ```` or ```` ```python run #setup ````
  highlights as JavaScript or Python instead of falling back to plain text.
  The markdown keeps the whole info string.
- Relative images are resolved by quikdown at render time (`resolveImageSrc`)
  instead of being rewritten afterwards; the exported HTML keeps the
  markdown's own paths.

### Fixed

- rustls 0.23.46 (from 0.23.43), the TLS library under the LLM proxy: four
  advisories, the worst a `Debug` print of a session exposing its TLS
  secrets (medium).
- Switching a tab back to Split did nothing when the editor was in Source
  or Rendered: the adapter read a `mode` property the quikdown editor did
  not have and always saw Split. quikleaf now tracks the mode itself from
  `setMode` and `onModeChange`.

## [1.2.6] - 2026-11-07

AI assistance: the dependency update, the tests and this entry were drafted
with Claude Code under the maintainer's direction; reviewed and released by
the maintainer.

### Changed

- bitwrench 2.1.13 (from 2.1.11). The release fixed the gaps quikleaf had
  worked around: `bw.append` takes an element id, slot setters render
  `bw.raw()` and arrays, every factory reads `id` and `class`, and the BCCL
  config types describe the factories. It also narrows `bw.append` and
  `bw.replace` to `HTMLElement | null`, so quikleaf gains `appendEl()` in
  `src/ui/taco.ts`, which throws when the target is missing, for the places
  that need the element back. The local `ModalProps` type is now bitwrench's
  own `ModalConfig`, and the casts around `bw.makeModal`, `bw.makeToast`,
  `bw.patch` and `bw.syncChildren` are gone. One behaviour change needed a
  fix: `makeFormGroup` now copies the group's `id` onto an input TACO that
  has none, which put a second `#set-model` on the Model row's wrapper; the
  wrapper has its own id.
- quikdown stays at 1.2.22, the current release.

## [1.2.5] - 2026-11-07

AI assistance: the fixes, the quikdown update, the tests and this entry
were drafted with Claude Code under the maintainer's direction; reviewed and
released by the maintainer.

### Fixed

- Turning Watch off (or closing a watched tab) could freeze the file watcher,
  and with it the Watch command, if the file changed at that moment. The hub
  called notify's `watch`/`unwatch` while holding the lock its event callback
  needs; on Linux those calls wait for the event thread, so the two waited on
  each other. The lock is now released before the watcher is called. A test
  hammers start/stop while the file is being written. This is what left CI's
  Rust tests running for an hour on the 1.2.4 release commit.
- Wrapped bullets render as bullets. quikdown 1.2.21 read a 4-space
  continuation line under a nested item as a code block, which closed the
  lists and left the next item as a bare `<li>` with its marker on the
  pane's edge. Fixed in quikdown 1.2.22 (deftio/quikdown#36), which quikleaf
  now uses; an e2e test covers the rendering.
- `tmp/` is ignored by git, for local screenshots and notes.

## [1.2.4] - 2026-11-07

Merged to main but never tagged: CI's Rust tests hung twice on the watcher
deadlock fixed in 1.2.5, so the tag job never ran. Everything below shipped
with 1.2.5.

AI assistance: the styling pass, the chat internals document, the privacy
statement, the tests and this entry were drafted with Claude Code under the
maintainer's direction; reviewed and released by the maintainer.

### Added

- `quikleaf --help` and `quikleaf --version` (also `-h`, `-V`) print and
  exit; an unknown `--flag` prints a warning and the app starts anyway. The
  npm launcher answers both itself, before it looks for the binary, so they
  work on a fresh machine and on Windows, where the app has no console.
- About reports what the binary is: the Tauri runtime it links (the Shell
  row, with the JS API version in brackets), and under Diagnostics the
  compiled OS and CPU architecture, the cargo profile and the executable's
  path. An x86_64 build running under Rosetta, or a `tauri dev` binary, is
  now visible there.
- `docs/quikleaf-chat-internals.md`: how a chat turn runs, the full system
  prompt text for both scopes, the tool schemas and counts, the dispatcher's
  scope gates and result conventions, edit review, the provider wire formats,
  the streaming proxy's SSE handling, timing and the log, persistence, and a
  checklist for adding a tool. Linked from the README, `agents.md`,
  `llms.txt` and the site, which now has a Documentation section.
- `PRIVACY.md`: what leaves the machine and when, what is stored where, and
  what the website records. SECURITY.md links to it.

### Changed

- A styling refresh, same layout and controls: the title bar, tab bar and
  control row share one surface; panel toggles are pills (pressed still
  inverts) instead of boxed segments with dividers; tabs are cards, the
  active one lifted onto the editor's surface; the selected file and outline
  rows are an accent tint rather than a solid block; panel headers are one
  height and style; chat bubbles sit flat with a fade instead of a slide;
  the composer and Send are quieter; modals, menus, fields and buttons share
  the same radii and a single focus ring; scrollbars are thinner with no
  track. Light and dark palettes adjusted slightly for the new surfaces.
- Keyboard focus is visible on every bar button, tab and menu item.
- The status bar carries the last model call in reading order: time to first
  token, tokens per second, total time, size, and how many characters the turn
  put into the document through the document tools. The timing line under
  each reply is now off by default (Settings → Chat display → Show timing
  under replies); timestamps and tool-call entries keep their own switches.
- The file tree uses small outline glyphs (folder, markdown, code, image,
  file) that follow the row's colour in both themes, instead of emoji. List
  rows and the active row are medium weight rather than bold; secondary
  buttons (Clear chat, Fetch Models, Cancel) sit on the surface with a border
  instead of a solid grey fill; the title bar buttons share the pills' radius.

### Fixed

- Watch now also polls each watched file's size and modification time every
  1.5 seconds, so a write the OS never reports (a network share, a sync
  client, the shared folder of a sandboxed agent or VM) still reloads the
  tab within about two seconds. OS events stay immediate; a change seen by
  both is reloaded once.
- A watch reload keeps the caret, the source scroll and the preview scroll
  where they were instead of jumping to the top of the document.
- The drop-to-open outline referenced a colour variable that did not exist.
- On macOS the app menu's About quikleaf opened the system's stock About
  panel (name and version only). It now opens quikleaf's own About dialog,
  the same one the title bar's About button opens.
- Help → Install Command Line Tool now refuses to run from a development
  build. A dev build loads its UI from the Vite dev server, so a shim
  pointing at it opened a window that never initialized once that server
  was gone. Install the shim from the release app.

### Internal

- `main` requires CI's `check` status and the repo allows auto-merge, so a
  release PR merges only after its tests pass (CLAUDE.md, Release Workflow).

## [1.2.3] - 2026-11-03

AI assistance: the chat drawer, the three-row layout and headless editor
controls, Appearance settings, the log tab, Watch, file drop and image paste,
the README demo, the tests and this entry were drafted with Claude Code under
the maintainer's direction; reviewed and released by the maintainer.

### Changed
- **The chat is a drawer.** It slides out of the left edge of the tab instead
  of appearing in place, and while it is closed a small "Chat" pull sits on
  that edge to open it (the Chat button and Cmd/Ctrl+Shift+C still work).
  Settings → Chat display → **Chat drawer side** moves it to the right edge;
  the info pane crosses to the other side and the resize handle follows. The
  choice previews live in Settings and is remembered. The slide respects
  `prefers-reduced-motion`.
- **Three rows, each with one job.** The title bar holds the File and View
  menus and, on the right, Settings, Help and About. The tab bar holds only
  tabs. Under it, a control row for the active tab: `[Files Outline Chat |
  Source Split Rendered · Undo Redo … Copy MD/HTML/Rendered | Info]`. Each
  panel's toggle sits at the end its panel opens on, and the Chat toggle moves
  to the right end with its drawer. A pressed toggle now inverts (text and
  background swap) instead of filling with the accent colour, and the state
  dots are gone. The title bar is a little shorter.
- **quikdown runs headless.** The editor controls on that row (Source / Split
  / Rendered, Undo / Redo, Copy MD / HTML / Rendered) are drawn by quikleaf in
  the app's palette instead of quikdown's built-in toolbar, so they match the
  rest of the shell in both themes. Same functions, same keyboard shortcuts.
- **About is its own button**, not a Help item, and the dialog is laid out to
  be read: logo, name, version and a one-line tagline; one short paragraph;
  then a facts grid with clickable links to the source, the website, and the
  three libraries with their installed versions (quikdown, bitwrench, Tauri).
  "How it works" is now bold-lead bullets instead of blocks of text. Help
  holds Documentation, Report an Issue and Install Command Line Tool.
- **Readable chrome.** Menu and toolbar text is the primary text colour (it
  was a light grey) and one size up (14 px). Settings → **Appearance** adds
  the interface font size (12–18 px), the editor font size (13–22 px), a
  choice of four preview styles for the rendered markdown (quikdown's
  Default, Book, Plain, Mono) and a box for your own preview CSS. All preview
  live and Cancel puts them back.
- **Contrast.** The secondary and tertiary text colours were below 4.5:1 on
  most backgrounds in the light theme (tertiary was 2.3:1) and the tertiary
  colour was in the dark theme too. Both are now at or above 4.5:1 on every
  background in both themes, and the status bar and LLM pill use the
  secondary colour.
- **Light / dark toggle.** A sun/moon button at the far right of the title
  bar switches themes and remembers the choice. Settings → Appearance →
  Theme offers Light, Dark or Follow the system (the default, as before).
- **Dark mode fixes.** The editor followed the OS, not the app, so with the
  OS light and the app dark the panes kept light-theme text on a dark
  background; quikdown's theme is now set with the app's. Its dark greys are
  replaced by the app's palette so the panes sit flush, native controls
  (selects, scrollbars) follow the theme (`color-scheme`), and the info
  pane's model picker is styled.
- **About** puts the logo, name and version above the tabs, with the version
  in a pill and underline tabs, so the header stays while the tabs change.
- **The chat no longer slides in.** It appears in place like the other
  panels; the animation drew the eye every time.
- **Panels open under their buttons.** The file tree and the outline now
  open inside the body row, `[files | outline | chat | editor | info]`,
  instead of beside the whole editor column, so toggling them no longer
  shifts the control row; the mouse can stay on the button. The chat pull
  sits on the editor's edge, to the right of an open outline.

### Added
- **Watch.** A toggle at the right end of the tab's control row (off by
  default) reloads the tab whenever its file changes on disk, for files
  written by another editor, a build, or an agent. A tab with unsaved edits
  asks before its text is replaced; a removed file is reported once and the
  tab keeps its text; closing the tab stops the watch. `quikleaf --watch
  notes.md` starts with it on. Rust watches the file's folder (the `notify`
  crate), so editors that save by rename keep working, and sends
  `file-changed` events to the webview.
- **Drop files on the window.** Markdown and text files open as tabs, image
  files are linked into the active document, and an outline shows while the
  drag hovers. Rust widens the fs scope to each dropped file (`allow_path`),
  the same way the Open dialog and the command line already did.
- **Paste images.** An image on the clipboard pasted into the source pane is
  saved as `images/<document>-<timestamp>.png` beside the document and a
  relative link is inserted at the caret. An unsaved document says so instead
  (there is nowhere to put the file).
- **Relative images render.** `![a](images/a.png)` beside the document now
  shows in the preview: the app's `asset://` handler serves image files (and
  only image files) to the webview, resolved against the active document.
- **Settings → Project → Project file location.** A new project's file goes
  in a `.quikleaf` folder by default, keeping the root clean; the setting
  can put `quikleaf.prj` in the root instead. Projects that already have a
  file keep it where it is, and `--project ./x.prj` is used as named.
- A README that leads with what is different (the sealed chat per document,
  the rich fences rendered offline), and an animated demo in place of the
  static screenshot. `CONTRIBUTING.md` and `SECURITY.md`; `agents.md`,
  `llms.txt` and the site brought up to date.
- **A log tab.** About → Diagnostics → View Log, Settings → Diagnostics →
  View Log, or `quikleaf --log` opens the performance log in a tab: one line
  per entry (as `/log` prints them), a filter by kind (llm, tool, turn,
  app), Follow to keep the newest in view, Clear, Open Folder. It follows the
  running app live, in-process, so new entries appear the instant they are
  logged, even while the log file is switched off; the file's tail is read
  the first time the tab is shown. The info pane counts the entries in view.
- GitHub Pages site: left-justified, more compact layout with the install
  strip above the fold; the hero shows a real screenshot of the app (document
  chat proposing a reviewed diff, source, rendered preview) instead of the
  mock SVG; the platform tiles are now actual download links for the current
  release (retargeted to the latest tag at runtime); social-card image is the
  screenshot; `docs/publishing.md` documents the release and npm trust path.

### Fixed
- `quikleaf notes.md` opened an empty window. The file named on the command
  line was read through the Tauri fs plugin, whose default scope allows only
  the app's own directories, so the read was refused ("forbidden path") and
  the failure was logged to the console only. The path is now added to the
  fs scope at startup (the same thing the Open dialog does for files picked
  there), so it opens and saves. A file that still cannot be opened shows a
  toast, and every failed open is written to the diagnostics log
  (About → Diagnostics, `/log`) with the reason.

## [1.2.2] - 2026-11-02

AI assistance: the publishing fix and this entry were drafted with Claude
Code under the maintainer's direction; reviewed, tested and released by the
maintainer.

### Fixed
- npm publishing. 1.2.1's `npm publish` was refused with "OIDC permission
  denied for this action" because the new trusted-publisher configuration on
  npmjs.com had been created stage-only (npm's current default). The
  configuration now allows direct `npm publish`, and `publish.yml` documents
  that requirement, checks the launcher version against the tag and the four
  release archives before publishing, and accepts a `tag` input so any
  existing release can be (re)published from `main`.
- npm launcher under npm 12. npm 12 blocks install-time lifecycle scripts for
  `npm install -g` and `npx` by default, which would have left the launcher
  with no binary. The launcher no longer has a postinstall script: `bin/quikleaf`
  downloads the platform archive from the matching GitHub release on first run
  into a per-user cache (`~/Library/Caches/quikleaf`, `~/.cache/quikleaf`,
  `%LOCALAPPDATA%\quikleaf\cache`, or `QUIKLEAF_CACHE_DIR`) and runs it from
  there. `node install.js` still pre-fetches it explicitly.

## [1.2.1] - 2026-11-02

AI assistance: the publishing change and this entry were drafted with Claude
Code under the maintainer's direction; reviewed, tested and released by the
maintainer.

### Changed
- npm publishing moved to trusted publishing (OIDC) in a dedicated
  `.github/workflows/publish.yml`, dispatched by the release workflow after the
  installers and portable archives are on the GitHub release, or by hand for an
  existing release. No npm token anywhere; every published version carries
  provenance.
- Only the `quikleaf` launcher is published to npm. The four
  `@deftio/quikleaf-<platform>` packages were never published and are gone;
  the launcher downloads the portable archive for its platform from the GitHub
  release of the same version at install time (as 1.0.3 already did), so
  everything stays downloadable from the release and the site. v1.1.0 and
  v1.2.0 never reached npm because the old job expected an `NPM_TOKEN` secret
  that was not set.

## [1.2.0] - 2026-11-01

AI assistance: the per-tab chat and pane model, the project-persistence fix,
the bitwrench site rebuild, the documentation audit and corrections, the
markdown-rt design documents and this entry were drafted with Claude Code under
the maintainer's direction; reviewed, tested and released by the maintainer.

### Changed — the tab is the unit
- **A chat per tab, sealed to its document.** Each document tab now has its own
  QD chat. The model is shown that document and the conversation and nothing
  else: no other tab's name or content, no file reads, no project search. Its
  tools can change only that document, and keep doing so if you switch tabs
  mid-reply. The chat header names the document (`Document chat · notes.md`),
  the welcome and `/help` say so, and tool results carry the document name.
  This is a trust boundary enforced in the dispatcher, not a prompt hint: files
  from unrelated projects open side by side can no longer leak into each
  other's model calls.
- **Project chat.** Cross-file work moved to one explicit scope: View → Project
  Chat opens a "Project" tab whose chat has the file tools (`file_read`,
  `file_write`, `file_list`, `file_stat`, `project_search`), `tabs_list`
  (project files only) and `tab_open`, and no `document_*` tools. Every edit it
  makes names its path. It survives its tab being closed.
- **Memory and KV are project state.** The scratchpad and key-value tools are
  offered to the project chat and to chats of files under the project root
  only; an untitled document, a file from outside the root, or any document in
  simple mode does not get them.
- **Three panes per tab: `[chat | quikdown view | info]`.** The chat and the
  new info pane live under the tab bar, inside the tab column, and each tab
  remembers which panes it shows and whether the editor is in Source, Split or
  Preview (View menu, quikdown's toolbar, Cmd/Ctrl+Shift+C / I). A new tab
  inherits the layout of the tab it was opened from.
- **Info pane.** Document facts (name, location, saved state, words,
  characters, lines, reading time, headings) and chat facts (scope, turns, tool
  calls, memory availability, provider and host, a per-chat Model picker,
  Clear chat). On the project tab it describes the project.
- **A model per chat.** `/model <name>` or the info pane picker switches the
  model for that chat only, on the Settings host and provider; `/model
  default` goes back. The chat header shows the model in use.
- **Chats are saved with the project.** `quikleaf.prj`'s `chatHistory` now
  holds each open project file's transcript, model override and pane layout
  (by path) plus the project chat, and restores them when the files are
  reopened. Tool traffic is not persisted; untitled and outside-project tabs
  are never written.
- **View menu** reorganised: Chat, Info, Files, Outline and Project Chat as
  checkable items, Source / Split / Preview, then Focus Mode and Find. Toggle
  buttons: Chat, Info, Files, Outline.
- Removed `tab_switch` (a document chat has no business switching tabs; the
  project chat's `tab_open` focuses an open file). Tool counts are now per
  scope: document chat 10 (18 for a project file), project chat 17.

### Fixed
- Project mode never wrote `quikleaf.prj`: `project_save` existed in Rust but was
  never called, so the scratchpad, key-value store and open file were lost on
  quit. A debounced writer (`src/project/persist.ts`) now saves after every
  change, creates the file on first launch and flushes on window close. Open
  project tabs are saved too (`openTabs`) and reopened on the next launch.
- Restoring the remembered open file read `open_file` while the file is written
  camelCase (`openFile`), so it never restored. Fixed, with e2e coverage.
- `/tools` omitted the tab tools.

### Added
- GitHub Pages site rebuilt as a bitwrench.js page (`docs/scripts/site.js`):
  palette from `bw.loadStyles()`, light/dark/auto via `bw.setThemeMode()`,
  GoatCounter analytics, version badge that follows the latest GitHub release.
  The hand-written CSS file is gone. `npm run feature` now bumps the site
  version too.
- `dev/markdown-rt-spec.md`: draft 0.1 of markdown-rt, a profile of Markdown
  whose fences carry pragmas (`#id`, `run`, `in`, `out`, `hidden`, …) and can
  execute in a sandboxed browser realm; includes the race-free incremental
  rendering design for quikdown. Design only, no code.
- `dev/markdown-rt-comparison.md`: markdown-rt against executable-Markdown
  grammars and notebook systems (Jupyter, Wolfram, Observable, Pluto, Marimo,
  Livebook, …), with the lessons taken and avoided.

### Changed
- Documentation audit against the code: removed the "60-second timeout per
  call" claim (there is none; the loop is capped at 10 rounds with Stop), fixed
  `document_replace` / `file_list` / `kv_list` signatures in `agents.md`, the
  real camelCase `quikleaf.prj` schema, tool counts (26, 20 outside project
  mode), test counts, `.rpm` and portable archives in the install tables, the
  `--project path/to/quikleaf.prj` form, Docker Model Runner in auto-detect
  lists, and `llm_chat_stream` as the chat command.
- `CLAUDE.md`: new "Authorship and AI disclosure" and "GitHub Pages site"
  sections; release steps no longer tell you to tag by hand (CI tags and
  dispatches the release).
- `CHANGELOG.md` 1.1.0 entry gained its AI-assistance disclosure.

## [1.1.0] - 2026-10-31

AI assistance: the bitwrench UI rebuild, the release-pipeline fix, the
timing/performance log, tabs, the agentic tools (review cards, plan, search),
the writing tools, the unit/e2e test suites and the documentation refresh were
drafted with Claude Code under the maintainer's direction, then reviewed,
tested and released by the maintainer, who is accountable for the result.

### Added
- Editor tabs: several documents open at once, dirty indicators, unsaved-changes
  prompt, File > New / Close Tab, Cmd/Ctrl+N / W, Ctrl+Tab cycling; the file tree
  follows the active tab.
- Reviewable agent edits: `document_write`, `document_replace` and `file_write`
  render diff cards; Settings > Agent > Edit approval (always / files = default /
  never) decides which wait for Accept / Reject. Stop rejects pending reviews.
- Plan card: `plan_set` / `plan_update` tools render and update a step list in
  the chat.
- New tools: `document_outline`, `project_search` (Rust, substring or regex,
  skips VCS/build dirs), `tabs_list`, `tab_switch`, `tab_open`.
- Writing tools: outline panel (Cmd/Ctrl+Shift+O, click to jump), find & replace
  with match case and regex (Cmd/Ctrl+F / H), word count and reading time in the
  status bar, focus mode (Cmd/Ctrl+Shift+D), File > Export HTML and Print / PDF.
- Timestamps under every chat message and a timing line under replies (time to
  first token, total, ≈tokens, tok/s); tool calls show their duration. Both are
  toggles in Settings → Chat display and apply to existing messages instantly.
- Performance log: JSON lines per LLM request, tool call and chat turn in the OS
  log folder (macOS `~/Library/Logs/com.deftio.quikleaf/quikleaf-perf.jsonl`).
  Settings → Diagnostics turns it off, opens the folder, or clears it; `/log`
  shows the tail.
- About dialog now has "How it works" and "Diagnostics" tabs (version, log path,
  CLI status, recent timings).
- Help → Install Command Line Tool writes a `quikleaf` shim so the drag-installed
  macOS app works from a terminal.
- Provider presets in Settings, including Docker Model Runner
  (`http://localhost:12434/engines/v1`); Docker Model Runner is also auto-detected.
- Chat and Files are proper toggle buttons (`aria-pressed`).
- Unit test coverage raised from 51% to 97% of lines (601 tests; 99 e2e) with a coverage
  gate in `vitest.config.ts`; `npm run release:dry` runs every release gate
  without pushing.

### Changed
- UI rebuilt on [bitwrench.js](https://github.com/deftio/bitwrench).
- Dependency updates: Tauri 2.12 (plus dialog/fs/shell plugins), vite 6.4.5, vitest 4.1.12, happy-dom 21.
- Docs refreshed.

### Fixed
- Release pipeline: CI pushed tags with `GITHUB_TOKEN`, which never triggers the
  tag-push release workflow, so no installers or npm platform binaries were ever
  built. CI now dispatches the release workflow explicitly and releases are
  published (not drafts) so `npm install -g quikleaf` can download binaries.
- Project mode: Cmd+S on a file opened from the file tree now saves through the
  project-scoped `file_write` command instead of a relative path on disk.
- About dialog version is read from package.json at build time (was hard-coded
  to 1.0.3).

## [1.0.4] - 2026-08-28

### Changed
- Split the streaming `max_tokens` ceiling from the non-streaming one.
- Dependency updates.

## [1.0.3] - 2026-06-25

### Added
- First public release.

### Known issues
- Installers and npm platform binaries for this version were never published
  because of the CI tag-trigger bug fixed in 1.1.0; `quikleaf@1.0.3` on npm is
  a wrapper with no working binary.

[1.1.0]: https://github.com/deftio/quikleaf/compare/v1.0.4...v1.1.0
[1.0.4]: https://github.com/deftio/quikleaf/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/deftio/quikleaf/releases/tag/v1.0.3
