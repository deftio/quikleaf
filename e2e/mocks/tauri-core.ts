/**
 * Mock for @tauri-apps/api/core
 *
 * Stateful mock exposed via window.__E2E__:
 *   - invokeLog: array of {cmd, args} for assertion
 *   - launchInfo: configurable get_launch_info response
 *   - memoryContent: in-memory scratchpad
 *   - kvStore: in-memory KV map with timestamps
 *   - fsStore: in-memory file map (shared with tauri-fs mock)
 *   - llmChatResponse: configurable mock for llm_chat
 *   - llmModels: configurable mock for llm_list_models
 *   - projectData: in-memory project state (camelCase, like the Rust ProjectData)
 *   - projectSaves: every project_save payload, in order
 *   - openFile: last set_open_file path
 *   - keychain: in-memory OS keychain, origin → key (api_key_set / _delete / _status)
 *   - envFiles: in-memory .env files, path → text (api_key_write_env / _clear_env)
 *   - keychainError: when set, every keychain call fails with it (no keychain on this system)
 */

interface E2EState {
  invokeLog: { cmd: string; args: any }[];
  launchInfo: any;
  memoryContent: string;
  kvStore: Record<string, { value: string; ts: string }>;
  fsStore: Record<string, string>;
  llmChatResponse: any;
  llmModels: any;
  projectData: any;
  projectSaves: any[];
  openFile: string | null;
  dialogResult: any;
  saveResult: any;
  shellOpened: string[];
  perfLog: any[];
  logRevealed: boolean;
  cliInstalled: boolean;
  /** Optional per-URL override for llm_list_models (auto-detect tests). */
  llmModelsByUrl?: Record<string, any>;
  /** Optional replacement for the default llm_chat_stream behaviour. */
  customStreamHandler?: (args: any) => void;
  keychain: Record<string, string>;
  envFiles: Record<string, string>;
  keychainError?: string;
}

const DEFAULT_ENV_FILE = "/mock/config/com.deftio.quikleaf/.env";

function originOf(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`Only http and https hosts can hold a key, not ${u.protocol}`);
  return u.origin;
}

function envPath(envFile: string | null | undefined): string {
  return envFile && envFile.trim() ? envFile.trim() : DEFAULT_ENV_FILE;
}

function envValue(text: string | undefined): string | null {
  const m = (text ?? "").match(/^(?:export\s+)?QUIKLEAF_API_KEY\s*=\s*"?([^"\n]*)"?\s*$/m);
  return m && m[1] ? m[1] : null;
}

function getE2E(): E2EState {
  const w = window as any;
  if (!w.__E2E__) {
    const defaults: E2EState = {
      invokeLog: [],
      launchInfo: { type: "Simple", file_path: null },
      memoryContent: "",
      kvStore: {},
      fsStore: {},
      llmChatResponse: null,
      llmModels: { data: [] },
      projectData: { openFile: null },
      projectSaves: [],
      openFile: null,
      dialogResult: null,
      saveResult: null,
      shellOpened: [],
      perfLog: [],
      logRevealed: false,
      cliInstalled: false,
      keychain: {},
      envFiles: {},
    };
    // Merge any pre-configured state set via page.addInitScript()
    const preconfig = w.__E2E_PRECONFIG__;
    if (preconfig) {
      Object.assign(defaults, preconfig);
    }
    w.__E2E__ = defaults;
  }
  return w.__E2E__;
}

// Initialize immediately
getE2E();

/** `asset://localhost/<encoded path>`, what the real API gives on macOS and Linux. */
export function convertFileSrc(filePath: string, protocol = "asset"): string {
  return `${protocol}://localhost/${encodeURIComponent(filePath)}`;
}

export async function invoke<T = any>(cmd: string, args?: any): Promise<T> {
  const state = getE2E();
  state.invokeLog.push({ cmd, args });

  switch (cmd) {
    case "get_launch_info":
      return state.launchInfo as T;
    case "get_launch_flags":
      return ((state as any).launchFlags ?? { open_log: false }) as T;

    case "get_cli_file":
      return null as T;

    // --- Watch (the toggle, --watch): the test emits "file-changed" on the event bus itself ---
    case "watch_start":
      ((state as any).watching ??= []).push(args?.path);
      return undefined as T;
    case "watch_stop":
      (state as any).watching = ((state as any).watching ?? []).filter((p: string) => p !== args?.path);
      return undefined as T;

    // --- Dropped files and pasted images ---
    case "path_info": {
      // A file exists if it is in fsStore; a folder named no-such-dir does not.
      const p = String(args?.path ?? "");
      const exists = p in state.fsStore;
      return { exists, isDir: false, parentExists: exists || !/[\\/]no-such-dir[\\/]/.test(p) } as T;
    }
    case "allow_path":
      ((state as any).allowedPaths ??= []).push(args?.path);
      return undefined as T;
    case "image_save": {
      const images = ((state as any).images ??= []);
      const doc = String(args?.docPath ?? "");
      const dir = doc.slice(0, doc.lastIndexOf("/"));
      const stem = doc.slice(doc.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
      const relative = `images/${stem}-${String(images.length + 1).padStart(2, "0")}.${args?.ext}`;
      images.push({ docPath: doc, ext: args?.ext, bytes: String(args?.data ?? "").length });
      return { relative, absolute: `${dir}/${relative}` } as T;
    }

    // --- Memory ---
    case "memory_read":
      return state.memoryContent as T;
    case "memory_write":
      state.memoryContent = args?.content ?? "";
      return undefined as T;
    case "memory_append":
      state.memoryContent += args?.content ?? "";
      return undefined as T;
    case "memory_clear":
      state.memoryContent = "";
      return undefined as T;

    // --- KV ---
    case "kv_get": {
      const entry = state.kvStore[args?.key];
      return (entry ?? null) as T;
    }
    case "kv_set": {
      const now = new Date().toISOString();
      state.kvStore[args?.key] = { value: args?.value, ts: now };
      return { key: args?.key, value: args?.value, ts: now } as T;
    }
    case "kv_delete": {
      const existed = args?.key in state.kvStore;
      delete state.kvStore[args?.key];
      return existed as T;
    }
    case "kv_list":
      return state.kvStore as T;

    // --- LLM ---
    case "llm_chat":
      if (state.llmChatResponse) return state.llmChatResponse as T;
      return {
        status: 200,
        body: {
          choices: [
            {
              message: {
                role: "assistant",
                content: "Mock LLM response",
              },
            },
          ],
        },
      } as T;

    case "llm_chat_stream": {
      if (state.customStreamHandler) {
        state.customStreamHandler(args);
        return undefined as T;
      }
      // Fire chunk and done events via the event bus after a small delay
      const bus = (window as any).__E2E_EVENTS__;
      if (bus) {
        setTimeout(() => {
          bus.emit("llm-chunk", { token: "Mock " });
          bus.emit("llm-chunk", { token: "streamed " });
          bus.emit("llm-chunk", { token: "response" });
          bus.emit("llm-done", {
            full_text: "Mock streamed response",
            tool_calls: [],
            error: null,
          });
        }, 50);
      }
      return undefined as T;
    }

    // --- API keys (src-tauri/src/commands/keys.rs) ---
    case "api_key_set":
      if (state.keychainError) throw new Error(state.keychainError);
      state.keychain[originOf(args.host)] = args.key;
      return undefined as T;
    case "api_key_delete":
      if (state.keychainError) throw new Error(state.keychainError);
      delete state.keychain[originOf(args.host)];
      return undefined as T;
    case "api_key_write_env": {
      const path = envPath(args?.envFile);
      const kept = (state.envFiles[path] ?? "").split("\n").filter((l) => l && !/^(export\s+)?QUIKLEAF_API_KEY\s*=/.test(l));
      state.envFiles[path] = [...kept, `QUIKLEAF_API_KEY="${args.key}"`].join("\n") + "\n";
      return path as T;
    }
    case "api_key_clear_env": {
      const path = envPath(args?.envFile);
      if (path in state.envFiles) {
        state.envFiles[path] = state.envFiles[path].split("\n").filter((l) => !/^(export\s+)?QUIKLEAF_API_KEY\s*=/.test(l)).join("\n");
      }
      return undefined as T;
    }
    case "api_key_status": {
      const auth = args?.auth ?? { source: "none" };
      let origin: string | null = null;
      try {
        origin = originOf(args.host);
      } catch {}
      if (auth.source === "env") {
        const path = envPath(auth.envFile);
        const found = envValue(state.envFiles[path]) !== null;
        return { source: "env", origin, found, location: path, defaultEnvFile: DEFAULT_ENV_FILE, error: null } as T;
      }
      if (state.keychainError) {
        return { source: "keychain", origin, found: false, location: "Mock Keychain", defaultEnvFile: DEFAULT_ENV_FILE, error: state.keychainError } as T;
      }
      const found = origin !== null && origin in state.keychain;
      return { source: "keychain", origin, found, location: "Mock Keychain", defaultEnvFile: DEFAULT_ENV_FILE, error: null } as T;
    }

    case "llm_list_models":
      if (state.llmModelsByUrl && args?.url && args.url in state.llmModelsByUrl) {
        return state.llmModelsByUrl[args.url] as T;
      }
      return state.llmModels as T;

    // --- File operations (project mode) ---
    case "file_read":
      if (args?.path && args.path in state.fsStore) {
        return state.fsStore[args.path] as T;
      }
      throw new Error(`File not found: ${args?.path}`);

    case "file_write":
      if (args?.path) {
        state.fsStore[args.path] = args?.content ?? "";
      }
      return undefined as T;

    case "file_list":
      return {
        entries: Object.keys(state.fsStore).map((name) => ({
          name,
          type: "file" as const,
          size: state.fsStore[name].length,
        })),
      } as T;

    case "file_stat":
      if (args?.path && args.path in state.fsStore) {
        return {
          name: args.path,
          type: "file",
          size: state.fsStore[args.path].length,
        } as T;
      }
      throw new Error(`File not found: ${args?.path}`);

    case "project_search": {
      // Grep the in-memory file store the way commands/project.rs does on disk.
      const query: string = args?.query ?? "";
      const useRegex = !!args?.regex;
      const prefix: string = args?.path ? String(args.path).replace(/\/+$/, "") + "/" : "";
      const max: number = typeof args?.maxResults === "number" ? Math.max(1, args.maxResults) : 200;
      let matcher: (line: string) => boolean;
      if (useRegex) {
        const re = new RegExp(query, "i");
        matcher = (line) => re.test(line);
      } else {
        const q = query.toLowerCase();
        matcher = (line) => line.toLowerCase().includes(q);
      }
      const matches: { path: string; line: number; text: string }[] = [];
      let truncated = false;
      let files_scanned = 0;
      for (const [path, content] of Object.entries(state.fsStore)) {
        if (prefix && !path.startsWith(prefix)) continue;
        files_scanned++;
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          if (!matcher(lines[i])) continue;
          if (matches.length >= max) {
            truncated = true;
            break;
          }
          matches.push({ path, line: i + 1, text: lines[i].trim().slice(0, 200) });
        }
        if (truncated) break;
      }
      return { matches, truncated, files_scanned } as T;
    }

    // --- Project ---
    case "project_init":
      state.projectData = { openFile: null };
      return undefined as T;
    case "project_load":
      return state.projectData as T;
    case "project_save":
      state.projectSaves.push(args);
      state.projectData = {
        ...state.projectData,
        openFile: args?.openFile ?? null,
        openTabs: args?.openTabs ?? [],
        chatHistory: args?.chatHistory ?? {},
      };
      return undefined as T;
    case "set_open_file":
      state.openFile = args?.path ?? null;
      return undefined as T;

    // --- Diagnostics (performance log + CLI shim) ---
    case "log_get_path":
      return "/mock/Logs/com.deftio.quikleaf/quikleaf-perf.jsonl" as T;
    case "log_append":
      state.perfLog.push(args?.entry);
      return undefined as T;
    case "log_tail": {
      const n = args?.n ?? 10;
      return state.perfLog.slice(-n) as T;
    }
    case "log_clear":
      state.perfLog = [];
      return undefined as T;
    case "log_reveal":
      state.logRevealed = true;
      return undefined as T;
    case "build_info":
      return { tauri: "2.12.5", arch: "aarch64", os: "macos", profile: "release", exe: "/Applications/quikleaf.app/Contents/MacOS/quikleaf" } as T;
    case "cli_status":
      return {
        supported: true,
        installed: state.cliInstalled,
        path: state.cliInstalled ? "/usr/local/bin/quikleaf" : null,
        on_path: state.cliInstalled,
        note: state.cliInstalled ? "Installed. Run `quikleaf file.md` from a terminal." : "Not installed. Use Help → Install Command Line Tool.",
      } as T;
    case "cli_install":
      state.cliInstalled = true;
      return {
        supported: true,
        installed: true,
        path: "/usr/local/bin/quikleaf",
        on_path: true,
        note: "Installed /usr/local/bin/quikleaf. Open a new terminal and run `quikleaf file.md`.",
      } as T;

    default:
      console.warn(`[e2e-mock] Unhandled invoke: ${cmd}`, args);
      return null as T;
  }
}
