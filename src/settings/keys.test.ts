import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  keyAuthFor,
  keyStatus,
  keyStorageOf,
  migrateLegacyKey,
  originOf,
  removeKey,
  storeKey,
  withKeyHost,
  type KeySettings,
} from "./keys";

const mockInvoke = vi.mocked(invoke);

beforeEach(() => {
  mockInvoke.mockReset();
  mockInvoke.mockImplementation(async () => null);
});

describe("originOf", () => {
  it("is scheme://host[:port], lower-case, without path or default port", () => {
    expect(originOf("https://API.Anthropic.com/v1/messages")).toBe("https://api.anthropic.com");
    expect(originOf("https://openrouter.ai:443/api/v1")).toBe("https://openrouter.ai");
    expect(originOf(" http://localhost:11434/v1 ")).toBe("http://localhost:11434");
  });
  it("is null for anything that is not an http(s) URL", () => {
    expect(originOf("")).toBeNull();
    expect(originOf("not a url")).toBeNull();
    expect(originOf("file:///etc/passwd")).toBeNull();
  });
});

describe("keyAuthFor", () => {
  const anthropic: KeySettings = { host: "https://api.anthropic.com" };

  it("keychain is the default, used only for a host that has a key", () => {
    expect(keyStorageOf(anthropic)).toBe("keychain");
    expect(keyAuthFor(anthropic)).toEqual({ source: "none" });
    expect(keyAuthFor({ ...anthropic, keyHosts: ["https://api.anthropic.com"] })).toEqual({ source: "keychain" });
    // A key saved for one host is not offered for another.
    expect(keyAuthFor({ host: "https://openrouter.ai/api/v1", keyHosts: ["https://api.anthropic.com"] })).toEqual({ source: "none" });
    expect(keyAuthFor({ host: "nope", keyHosts: ["nope"] })).toEqual({ source: "none" });
  });

  it("env storage names the .env file, or leaves it to the default", () => {
    expect(keyAuthFor({ ...anthropic, keyStorage: "env" })).toEqual({ source: "env", envFile: undefined });
    expect(keyAuthFor({ ...anthropic, keyStorage: "env", envFile: "  " })).toEqual({ source: "env", envFile: undefined });
    expect(keyAuthFor({ ...anthropic, keyStorage: "env", envFile: " ~/k.env " })).toEqual({ source: "env", envFile: "~/k.env" });
  });

  it("never carries a key, even a legacy one", () => {
    const auth = keyAuthFor({ ...anthropic, apiKey: "sk-legacy", keyHosts: ["https://api.anthropic.com"] });
    expect(JSON.stringify(auth)).not.toContain("sk-legacy");
  });
});

describe("withKeyHost", () => {
  it("adds once and removes", () => {
    expect(withKeyHost(undefined, "https://a", true)).toEqual(["https://a"]);
    expect(withKeyHost(["https://a"], "https://a", true)).toEqual(["https://a"]);
    expect(withKeyHost(["https://a", "https://b"], "https://a", false)).toEqual(["https://b"]);
  });
});

describe("storeKey / removeKey / keyStatus", () => {
  it("stores in the keychain for the host and records its origin", async () => {
    const s = await storeKey<KeySettings>({ host: "https://api.anthropic.com/v1" }, "sk-ant-1");
    expect(mockInvoke).toHaveBeenCalledWith("api_key_set", { host: "https://api.anthropic.com/v1", key: "sk-ant-1" });
    expect(s.keyHosts).toEqual(["https://api.anthropic.com"]);
    expect(JSON.stringify(s)).not.toContain("sk-ant-1");
  });

  it("refuses a keychain key without an http(s) host and calls nothing", async () => {
    await expect(storeKey({ host: "" }, "k")).rejects.toThrow(/Host URL/);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("writes QUIKLEAF_API_KEY to the .env file in env storage", async () => {
    const s = await storeKey<KeySettings>({ host: "x", keyStorage: "env", envFile: " /k/.env " }, "k1");
    expect(mockInvoke).toHaveBeenCalledWith("api_key_write_env", { envFile: "/k/.env", key: "k1" });
    expect(s.keyHosts).toBeUndefined();
    await storeKey({ host: "x", keyStorage: "env" }, "k2");
    expect(mockInvoke).toHaveBeenLastCalledWith("api_key_write_env", { envFile: null, key: "k2" });
  });

  it("removes from the keychain and forgets the origin, or clears the .env line", async () => {
    const s = await removeKey({ host: "https://api.anthropic.com", keyHosts: ["https://api.anthropic.com", "https://b.example"] });
    expect(mockInvoke).toHaveBeenCalledWith("api_key_delete", { host: "https://api.anthropic.com" });
    expect(s.keyHosts).toEqual(["https://b.example"]);
    await removeKey({ host: "x", keyStorage: "env" });
    expect(mockInvoke).toHaveBeenLastCalledWith("api_key_clear_env", { envFile: null });
    mockInvoke.mockClear();
    expect(await removeKey({ host: "" })).toEqual({ host: "" });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("asks the store itself for the status (not keyHosts)", async () => {
    await keyStatus({ host: "https://api.anthropic.com" });
    expect(mockInvoke).toHaveBeenCalledWith("api_key_status", { host: "https://api.anthropic.com", auth: { source: "keychain" } });
    await keyStatus({ host: "h", keyStorage: "env", envFile: "/e" });
    expect(mockInvoke).toHaveBeenLastCalledWith("api_key_status", { host: "h", auth: { source: "env", envFile: "/e" } });
  });
});

describe("migrateLegacyKey", () => {
  it("does nothing but drop an empty field when there is no old key", async () => {
    const { settings, result } = await migrateLegacyKey({ host: "https://api.anthropic.com", apiKey: "  " });
    expect(result).toEqual({ moved: "none" });
    expect("apiKey" in settings).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("moves an old key into the keychain for the saved host", async () => {
    const { settings, result } = await migrateLegacyKey({ host: "https://api.anthropic.com", apiKey: " sk-old " });
    expect(mockInvoke).toHaveBeenCalledWith("api_key_set", { host: "https://api.anthropic.com", key: "sk-old" });
    expect(result).toEqual({ moved: "keychain", origin: "https://api.anthropic.com" });
    expect(settings).toEqual({ host: "https://api.anthropic.com", keyHosts: ["https://api.anthropic.com"] });
  });

  it("falls back to the .env file, and switches to it, when the keychain fails", async () => {
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "api_key_set") throw new Error("Secret Service not available");
      if (cmd === "api_key_write_env") return "/cfg/.env";
      return null;
    });
    const { settings, result } = await migrateLegacyKey({ host: "https://openrouter.ai/api/v1", apiKey: "sk-or" });
    expect(result).toEqual({ moved: "env", path: "/cfg/.env", reason: "Secret Service not available" });
    expect(settings).toEqual({ host: "https://openrouter.ai/api/v1", keyStorage: "env" });
    expect(mockInvoke).toHaveBeenCalledWith("api_key_write_env", { envFile: null, key: "sk-or" });
  });

  it("uses the .env file directly when there is no http(s) host or env storage is chosen", async () => {
    mockInvoke.mockImplementation(async (cmd) => (cmd === "api_key_write_env" ? "/cfg/.env" : null));
    const a = await migrateLegacyKey({ host: "", apiKey: "k" });
    expect(a.result).toEqual({ moved: "env", path: "/cfg/.env", reason: "no keychain host" });
    const b = await migrateLegacyKey({ host: "https://x.example", keyStorage: "env", envFile: "/mine", apiKey: "k" });
    expect(b.settings.keyStorage).toBe("env");
    expect(mockInvoke).toHaveBeenLastCalledWith("api_key_write_env", { envFile: "/mine", key: "k" });
  });

  it("throws, keeping nothing moved, when both stores fail", async () => {
    mockInvoke.mockImplementation(async () => {
      throw new Error("disk full");
    });
    await expect(migrateLegacyKey({ host: "https://x.example", apiKey: "k" })).rejects.toThrow("disk full");
  });
});
