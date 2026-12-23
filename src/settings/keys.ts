/**
 * LLM API keys, from the webview's side.
 *
 * The webview never keeps a key. Settings hands a typed key to the backend
 * once (`api_key_set` for the OS keychain, `api_key_write_env` for a `.env`
 * file) and from then on asks only whether one is there (`api_key_status`).
 * Each LLM request carries a `KeyAuth` saying where the backend should look;
 * the backend reads the key and, for the keychain, picks it by the origin of
 * the URL it is about to call, so a key never reaches another host.
 *
 * What is stored in localStorage is not secret: the storage choice, the
 * `.env` path, and `keyHosts`, the origins that have a keychain key (so a
 * request to a host with none, a local server for instance, does not touch
 * the keychain). docs/key-management.md has the whole account.
 */
import { invoke } from "@tauri-apps/api/core";

export type KeyStorage = "keychain" | "env";
export type KeySource = "none" | "keychain" | "env";

/** Where the backend looks for a request's key. Never a key. */
export interface KeyAuth {
  source: KeySource;
  envFile?: string;
}

export interface KeyStatus {
  source: KeySource;
  origin: string | null;
  found: boolean;
  location: string;
  defaultEnvFile: string;
  error: string | null;
}

/** The key-related settings (a subset of `LLMSettings`). */
export interface KeySettings {
  host: string;
  keyStorage?: KeyStorage;
  envFile?: string;
  keyHosts?: string[];
  /** Pre-1.2.9 plain-text key; only `migrateLegacyKey` reads it. */
  apiKey?: string;
}

export const ENV_VAR = "QUIKLEAF_API_KEY";

export function keyStorageOf(s: KeySettings): KeyStorage {
  return s.keyStorage === "env" ? "env" : "keychain";
}

/** `scheme://host[:port]` of a host URL, as the backend files keychain keys; null if it is not an http(s) URL. */
export function originOf(host: string): string | null {
  try {
    const u = new URL(host.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** What a request to `s.host` should send the backend. */
export function keyAuthFor(s: KeySettings): KeyAuth {
  if (keyStorageOf(s) === "env") return { source: "env", envFile: s.envFile?.trim() || undefined };
  const origin = originOf(s.host);
  return origin && (s.keyHosts ?? []).includes(origin) ? { source: "keychain" } : { source: "none" };
}

/** `keyHosts` with `origin` added or removed. */
export function withKeyHost(hosts: string[] | undefined, origin: string, present: boolean): string[] {
  const rest = (hosts ?? []).filter((h) => h !== origin);
  return present ? [...rest, origin] : rest;
}

/**
 * Store `key` where `s` says and return the settings to save: the keychain
 * entry for `s.host` (and its origin in `keyHosts`), or `QUIKLEAF_API_KEY`
 * in the `.env` file.
 */
export async function storeKey<T extends KeySettings>(s: T, key: string): Promise<T> {
  if (keyStorageOf(s) === "env") {
    await invoke("api_key_write_env", { envFile: s.envFile?.trim() || null, key });
    return s;
  }
  const origin = originOf(s.host);
  if (!origin) throw new Error("Enter an http(s) Host URL first: a keychain key belongs to one host.");
  await invoke("api_key_set", { host: s.host, key });
  return { ...s, keyHosts: withKeyHost(s.keyHosts, origin, true) };
}

/** Remove the key for `s.host` (keychain) or from the `.env` file, and return the settings to save. */
export async function removeKey<T extends KeySettings>(s: T): Promise<T> {
  if (keyStorageOf(s) === "env") {
    await invoke("api_key_clear_env", { envFile: s.envFile?.trim() || null });
    return s;
  }
  const origin = originOf(s.host);
  if (!origin) return s;
  await invoke("api_key_delete", { host: s.host });
  return { ...s, keyHosts: withKeyHost(s.keyHosts, origin, false) };
}

/** Whether a key is there for `s.host` and where. Asks the store itself, not `keyHosts`. */
export async function keyStatus(s: KeySettings): Promise<KeyStatus> {
  const storage = keyStorageOf(s);
  const auth: KeyAuth = storage === "env" ? keyAuthFor(s) : { source: "keychain" };
  return invoke<KeyStatus>("api_key_status", { host: s.host, auth });
}

export type MigrationResult =
  | { moved: "none" }
  | { moved: "keychain"; origin: string }
  | { moved: "env"; path: string; reason: string };

/**
 * Move a pre-1.2.9 plain-text key out of the settings: into the keychain for
 * the saved host, or, if the keychain is not available, into the `.env` file
 * (owner-only) with the storage switched to it. Returns the settings to save
 * (without `apiKey`) and what happened; on a double failure the key stays put
 * and the error is thrown.
 */
export async function migrateLegacyKey<T extends KeySettings>(s: T): Promise<{ settings: T; result: MigrationResult }> {
  const key = s.apiKey?.trim();
  const { apiKey: _old, ...rest } = s;
  if (!key) return { settings: rest as T, result: { moved: "none" } };
  const origin = originOf(s.host);
  if (origin && keyStorageOf(s) === "keychain") {
    try {
      const settings = await storeKey(rest as T, key);
      return { settings, result: { moved: "keychain", origin } };
    } catch (e: any) {
      const reason = e?.message ?? String(e);
      const path = await invoke<string>("api_key_write_env", { envFile: s.envFile?.trim() || null, key });
      return { settings: { ...(rest as T), keyStorage: "env" }, result: { moved: "env", path, reason } };
    }
  }
  const path = await invoke<string>("api_key_write_env", { envFile: s.envFile?.trim() || null, key });
  return { settings: { ...(rest as T), keyStorage: "env" }, result: { moved: "env", path, reason: "no keychain host" } };
}
