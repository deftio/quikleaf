import bw from "bitwrench";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./ui/theme"; // generates and injects all CSS at import
import { isDarkMode } from "./ui/theme";
import { el } from "./ui/taco";
import { initLogPane, makeLogPanel } from "./diag/log-pane";
import { LOG_OPEN } from "./diag/perf";
import { initMenus, makeChatDrawerPull, makeMain, makeStatusbar, makeTitlebar, setStatusFile, setToggleState } from "./ui/shell";
import { initTabBar, makeTabBar } from "./ui/tabbar";
import { activeEditorMode, handlePanesKeydown, initPanes, isChatPaneOpen, isInfoPaneOpen, setActiveEditorMode, toggleChatPane, toggleInfoPane } from "./ui/panes";
import { initInfoPane, makeInfoPanel, setInfoProjectRoot } from "./ui/infopane";
import { MENU_ABOUT, initAbout, installCli } from "./ui/about";
import { initStats } from "./ui/stats";
import { handleOutlineKeydown, initOutline, isOutlineVisible, makeOutlinePanel, toggleOutline } from "./ui/outline";
import { handleFindKeydown, initFindBar, makeFindBar, openFind } from "./ui/findbar";
import { handleFocusKeydown, makeFocusExitPill, toggleFocusMode } from "./ui/focus";
import { exportHtml, printDocument } from "./editor/export";
import { copyToClipboard, format, initEditor, redo, undo } from "./editor/editor";
import { flashCopied, initEditorToolbar, makeEditorToolbar } from "./ui/editor-toolbar";
import { initFormatToolbar, isFormatToolbarVisible, makeFormatToolbar } from "./ui/format-toolbar";
import { initPreviewLinks } from "./editor/links";
import { listTabs,
  closeDocument,
  handleKeydown,
  initDocuments,
  newDocument,
  openFileDialog,
  onDocumentSaved,
  openLogTab,
  openOrCreatePath,
  openPath,
  openProjectChat,
  saveActiveDocument,
  setDocumentsProjectMode,
  showTab,
} from "./editor/documents";
import {
  applyLiveSettings,
  formatBarOf,
  htmlModeOf,
  initSettingsUI,
  loadSettings,
  openSettings,
  projectFileLocationOf,
  renderOptionsOf,
  saveSettings,
  type LLMSettings,
} from "./settings/settings";
import { initPreviewImages, initImagePaste } from "./editor/images";
import { initDropZone } from "./editor/dropzone";
import { initWatch, setWatched, toggleWatch } from "./editor/watch";
import { joinPath } from "./editor/paths";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { ISSUES_URL, SITE_URL } from "./ui/about";
import { logEvent } from "./diag/perf";
import { notify } from "./ui/toast";
import { initChat, makeChatPanel } from "./chat/chat-ui";
import { exportChatHistory, importChatHistory } from "./chat/session";
import {
  hideFileTree,
  highlightFile,
  isFileTreeVisible,
  loadTree,
  makeFileTreePanel,
  setOnFileClick,
  showFileTree,
} from "./project/file-tree";
import { flushProjectSaveOnUnload, initProjectPersistence, saveProjectNow } from "./project/persist";

import { activeTab, setDefaultMode, setView, type EditorMode } from "./editor/tabs";

export { fileName } from "./editor/tabs";

// --- Types ---
interface LaunchModeSimple {
  type: "Simple";
  file_path: string | null;
}
interface LaunchModeProject {
  type: "Project";
  project_root: string;
  project_file: string;
  exists: boolean;
  /** True when the command line named the project file itself, so Settings → Project does not move it. */
  explicit?: boolean;
}
type LaunchMode = LaunchModeSimple | LaunchModeProject;

/** `get_launch_flags`: `--log`, `--watch`, and `--view` already canonical (`rendered` arrives as `preview`). */
interface LaunchFlags {
  open_log?: boolean;
  watch?: boolean;
  view?: EditorMode | null;
}

// --- State ---
let openAbout: () => void = () => {};

// --- Shell ---
// The whole UI is TACO. Mounting replaces #app's children with the three
// rows; dialogs are appended to #app afterwards by their own modules.
bw.mount("#app", [
  makeTitlebar({
    onNew: () => newDocument(),
    onOpen: () => openFileDialog(),
    onSave: () => saveActiveDocument(),
    onCloseTab: () => closeDocument(),
    onToggleChat: () => toggleChatPane(),
    onToggleInfo: () => toggleInfoPane(),
    onToggleFiles: () => toggleFiles(),
    onToggleOutline: () => toggleOutline(),
    onProjectChat: () => openProjectChat(),
    onEditorMode: (mode) => setActiveEditorMode(mode),
    onFocusMode: () => toggleFocusMode(),
    onToggleFormatBar: () => toggleFormatBar(),
    onToggleFootnotes: () => updateSettings({ footnotes: !loadSettings().footnotes }),
    onToggleDollarMath: () => updateSettings({ dollarMath: !loadSettings().dollarMath }),
    onHtmlMode: (mode) => updateSettings({ htmlMode: mode }),
    onFind: () => openFind(),
    onExportHtml: () => exportHtml(),
    onPrint: () => printDocument(),
    onSettings: () => openSettings(),
    onAbout: () => openAbout(),
    onInstallCli: () => installCli(),
    onOpenDocs: () => shellOpen(SITE_URL).catch(console.error),
    onReportIssue: () => shellOpen(ISSUES_URL).catch(console.error),
    onToggleTheme: () => toggleTheme(),
    state: {
      chat: isChatPaneOpen,
      info: isInfoPaneOpen,
      files: isFileTreeVisible,
      outline: isOutlineVisible,
      formatBar: isFormatToolbarVisible,
      footnotes: () => loadSettings().footnotes === true,
      dollarMath: () => loadSettings().dollarMath === true,
      htmlMode: () => htmlModeOf(loadSettings()),
      editorMode: activeEditorMode,
    },
  }),
  // Rows: [menus … Settings Help About] / [tabs +] / [Files Outline Chat |
  // editor controls … | Info] / the body: [files | outline | chat | editor |
  // info]. Every panel opens in the body row, under its toggle, so the rows
  // above never move. The chat is a drawer: Settings → Chat drawer side moves
  // it to the right edge (CSS order), and a pull on the editor's edge opens
  // it while it is closed.
  makeMain(
    [makeFileTreePanel(), makeOutlinePanel()],
    [
      makeTabBar({
        onSelect: (id) => showTab(id),
        onClose: (id) => closeDocument(id),
        onNew: () => newDocument(),
      }),
      // The tab's control row: panel toggles at the ends, editor controls between.
      makeEditorToolbar({
        onMode: (mode) => setActiveEditorMode(mode),
        onUndo: () => undo(),
        onRedo: () => redo(),
        onCopy: (kind) => void copyToClipboard(kind).then((ok) => ok && flashCopied(kind)),
        onToggleFiles: () => toggleFiles(),
        onToggleOutline: () => toggleOutline(),
        onToggleChat: () => toggleChatPane(),
        onToggleInfo: () => toggleInfoPane(),
        onToggleWatch: () => void toggleWatch(),
      }),
      // The formatting row: every button is one of quikdown's format() commands.
      makeFormatToolbar({ onFormat: (cmd) => format(cmd) }, formatBarOf(loadSettings())),
      makeFindBar(),
    ],
    // The log viewer sits where the editor is and shows instead of it on the log tab.
    { left: [makeChatPanel()], right: [makeLogPanel(), makeInfoPanel()] },
    // The drawer pull hugs the editor's edge (not the outline's) while the chat is closed.
    [makeChatDrawerPull(() => toggleChatPane())],
  ),
  makeStatusbar(),
  makeFocusExitPill(),
]);

initMenus();
initEditor(el("editor-container")!, renderOptionsOf(loadSettings()));
initEditorToolbar();
initFormatToolbar();
initTabBar();
initStats();
initOutline();
initFindBar();
initSettingsUI();
initChat();
initInfoPane();
initPanes();
initLogPane();
initPreviewImages();
initPreviewLinks();
initImagePaste();
void initDropZone();
void initWatch();
applyLiveSettings(loadSettings());
openAbout = initAbout();
// The native app menu's "About quikleaf" opens the same dialog as the title bar's About button.
void listen(MENU_ABOUT, () => openAbout());
bw.sub(LOG_OPEN, () => void openLogTab());
setOnFileClick((path) => loadFileIntoEditor(path));
logEvent({ kind: "app", event: "start", version: __APP_VERSION__ });

function toggleFiles() {
  const show = !isFileTreeVisible();
  if (show) showFileTree();
  else hideFileTree();
  setToggleState("btn-toggle-files", show);
}

// --- View menu switches that are also settings: store, then apply ---
function updateSettings(patch: Partial<LLMSettings>) {
  const s = { ...loadSettings(), ...patch };
  saveSettings(s);
  applyLiveSettings(s);
}

// --- View → Formatting Bar: flip the row and remember it in Settings ---
function toggleFormatBar() {
  const s = { ...loadSettings(), formatBar: !isFormatToolbarVisible() };
  saveSettings(s);
  applyLiveSettings(s);
}

// --- Theme: the title bar toggle picks the opposite of what is showing and remembers it ---
function toggleTheme() {
  const s = { ...loadSettings(), theme: isDarkMode() ? ("light" as const) : ("dark" as const) };
  saveSettings(s);
  applyLiveSettings(s);
}

// --- Keyboard shortcuts ---
// Documents first (new/open/save/close/cycle tabs), then find (Cmd+F/H, Esc),
// outline (Cmd+Shift+O), panes (Cmd+Shift+C chat, Cmd+Shift+I info), focus
// mode (Cmd+Shift+D, Esc) and print (Cmd+P).
document.addEventListener("keydown", (e) => {
  if (handleKeydown(e) || handleFindKeydown(e) || handleOutlineKeydown(e) || handlePanesKeydown(e) || handleFocusKeydown(e)) return;
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
    e.preventDefault();
    printDocument();
  }
});

/** The project-relative path of the active tab, for quikleaf.prj. */
function projectOpenFile(): string | null {
  const t = activeTab();
  return t?.projectRelative && t.path ? t.path : null;
}

/** Every open project tab's path, in tab order (untitled and outside-project tabs are not persisted). */
function projectOpenTabs(): string[] {
  return listTabs()
    .filter((t) => t.projectRelative && t.path)
    .map((t) => t.path as string);
}

const persistenceProviders = { openFile: projectOpenFile, openTabs: projectOpenTabs, chatHistory: exportChatHistory };

// --- Startup ---
async function init() {
  // `quikleaf --view source|split|rendered`: the view every tab starts in. Read
  // before the first tab exists so the startup tab and the file named on the
  // command line open that way; `--watch` and `--log` apply once tabs exist.
  const flags = await invoke<LaunchFlags>("get_launch_flags").catch(() => null);
  if (flags?.view) setDefaultMode(flags.view);
  await initDocuments();

  try {
    const launchMode = await invoke<LaunchMode>("get_launch_info");

    let launchTab: { id: string } | null = null;
    /** The command-line file does not exist yet: `--watch` waits for its first Save. */
    let launchIsNew = false;
    if (launchMode.type === "Simple") {
      if (launchMode.file_path) {
        const path = launchMode.file_path;
        const result = await openOrCreatePath(path);
        if (result.status === "opened" || result.status === "new") launchTab = result.tab;
        if (result.status === "new") {
          launchIsNew = true;
          notify("New file", `${path} does not exist yet; it is created when you save.`, "info", 8000);
        } else if (result.status === "no-folder") {
          notify("Folder not found", `${result.folder} does not exist, so ${path} cannot be created. Check the path.`, "danger", 12000);
        } else if (result.status === "failed") {
          // openPath logged the reason; the user gets told instead of an empty window.
          notify("Could not open file", path, "danger", 10000);
        }
      }
    } else if (launchMode.type === "Project") {
      setDocumentsProjectMode(true, launchMode.project_root);
      setInfoProjectRoot(launchMode.project_root);

      if (launchMode.exists) {
        // ProjectData is serialised camelCase by the Rust side.
        const data = await invoke<{ openFile?: string | null; openTabs?: string[]; chatHistory?: unknown }>("project_load", {
          path: launchMode.project_file,
        });
        initProjectPersistence(persistenceProviders);
        // Reopen every remembered tab, then focus the one that was active.
        // A deleted file is logged by openPath and skipped.
        for (const p of data?.openTabs ?? []) await openPath(p, true);
        if (data?.openFile) await openPath(data.openFile, true);
        // The startup Untitled tab is noise once remembered files are open.
        const restored = listTabs();
        const blank = restored.find((t) => !t.path && !t.dirty);
        if (blank && restored.length > 1) await closeDocument(blank.id);
        // Each reopened file gets its chat (and pane layout) back; the project chat too.
        importChatHistory(data?.chatHistory);
      } else {
        // No project file yet: Rust proposes `.quikleaf/quikleaf.prj`; Settings →
        // Project can put it in the root instead. A file named on the command
        // line stays where the user said.
        const file =
          !launchMode.explicit && projectFileLocationOf(loadSettings()) === "root"
            ? joinPath(launchMode.project_root, "quikleaf.prj")
            : launchMode.project_file;
        await invoke("project_init", { root: launchMode.project_root, file });
        initProjectPersistence(persistenceProviders);
        await saveProjectNow(); // create the project file right away
      }
      flushProjectSaveOnUnload();

      showFileTree();
      await loadTree();
      bw.removeClass("btn-toggle-files", "hidden");
      bw.removeClass("btn-toggle-files-menu", "hidden");
      bw.removeClass("btn-project-chat", "hidden");
      setToggleState("btn-toggle-files", true);
      // The tree did not exist when the remembered file was opened; sync its highlight now.
      const active = activeTab();
      if (active?.projectRelative) highlightFile(active.path);
    }
    // `quikleaf --watch file.md`: watch the file named on the command line.
    // `quikleaf --log` (with or without a file or project): start on the log tab.
    // A project remembers each tab's layout; `--view` overrides it for this launch.
    if (flags?.view) for (const t of listTabs()) if (t.kind === "document") setView(t.id, { mode: flags.view });
    if (flags?.watch && launchTab && !launchIsNew) await setWatched(launchTab.id, true);
    if (flags?.watch && launchTab && launchIsNew) {
      const id = launchTab.id;
      const off = onDocumentSaved((t) => {
        if (t.id !== id) return;
        off();
        void setWatched(id, true);
      });
    }
    if (flags?.open_log) await openLogTab();
  } catch (e) {
    console.error("Startup failed:", e);
    setStatusFile("No file open");
    // Fall back to the older get_cli_file command
    try {
      const cliFile = await invoke<string | null>("get_cli_file");
      if (cliFile) await openPath(cliFile);
    } catch {}
  }
}

/** Open a project file in a tab (used by file tree clicks). */
export async function loadFileIntoEditor(relativePath: string) {
  await openPath(relativePath, true);
}

init();
