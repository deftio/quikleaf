import { test, expect, type Page } from "@playwright/test";

/**
 * API keys (docs/key-management.md): the keychain is the default, one key per
 * host; a .env file is opt-in. A key typed in Settings goes to the backend once
 * and never reaches localStorage or an LLM request: requests name where the key
 * is (`auth`), and the backend picks it by the URL it calls.
 */

async function open(page: Page, settings: object) {
  await page.addInitScript((s) => {
    localStorage.setItem("quikleaf_llm_settings", JSON.stringify(s));
  }, settings);
  await page.goto("/");
  await page.waitForSelector("#editor-container", { state: "visible" });
}

const llmCalls = (page: Page) =>
  page.evaluate(() =>
    (window as any).__E2E__.invokeLog
      .filter((e: any) => e.cmd.startsWith("llm_chat"))
      .map((e: any) => e.args.request),
  );

async function chat(page: Page, text: string) {
  if (!(await page.locator("#chat-panel").isVisible())) await page.click("#btn-toggle-chat");
  await page.fill("#chat-input", text);
  await page.click("#chat-send");
  await expect(page.locator(".chat-msg.assistant").last()).toContainText("Mock streamed response");
}

test("a key saved in Settings goes to the keychain for that host, and chats send only where it is", async ({ page }) => {
  await open(page, { provider: "anthropic", host: "https://api.anthropic.com", model: "claude-test" });
  await page.click("#btn-settings");
  await expect(page.locator("#set-key-storage")).toHaveValue("keychain");
  await expect(page.locator("#set-key-status")).toHaveText("No key stored for https://api.anthropic.com.");
  await page.fill("#set-api-key", "sk-ant-e2e");
  await page.click("#settings-save");
  await expect(page.locator("#settings-overlay")).not.toHaveClass(/bw_bccl_modal_show/);

  const state = await page.evaluate(() => ({
    stored: localStorage.getItem("quikleaf_llm_settings") ?? "",
    keychain: (window as any).__E2E__.keychain,
  }));
  expect(state.keychain).toEqual({ "https://api.anthropic.com": "sk-ant-e2e" });
  expect(state.stored).not.toContain("sk-ant-e2e");
  expect(JSON.parse(state.stored).keyHosts).toEqual(["https://api.anthropic.com"]);

  await chat(page, "hello");
  const [req] = await llmCalls(page);
  expect(req.auth).toEqual({ source: "keychain" });
  expect(JSON.stringify(req)).not.toContain("sk-ant-e2e");

  // Reopened, the field is empty and the status says the key is there.
  await page.click("#btn-settings");
  await expect(page.locator("#set-api-key")).toHaveValue("");
  await expect(page.locator("#set-key-status")).toHaveText("Key stored in the Mock Keychain for https://api.anthropic.com.");
});

test("switching to a host without a key sends no key, and Remove Key forgets it", async ({ page }) => {
  await open(page, {
    provider: "openai-compatible",
    host: "http://localhost:11434",
    model: "llama3",
    keyHosts: ["https://api.anthropic.com"],
  });
  await page.evaluate(() => ((window as any).__E2E__.keychain = { "https://api.anthropic.com": "sk-ant-e2e" }));
  await chat(page, "local please");
  const [req] = await llmCalls(page);
  expect(req.auth).toEqual({ source: "none" });

  await page.click("#btn-settings");
  await page.selectOption("#set-preset", "anthropic");
  await expect(page.locator("#set-key-status")).toHaveText("Key stored in the Mock Keychain for https://api.anthropic.com.");
  await page.click("#settings-remove-key");
  await expect(page.locator("#set-key-status")).toHaveText("No key stored for https://api.anthropic.com.");
  const after = await page.evaluate(() => ({
    keychain: (window as any).__E2E__.keychain,
    keyHosts: JSON.parse(localStorage.getItem("quikleaf_llm_settings")!).keyHosts,
  }));
  expect(after).toEqual({ keychain: {}, keyHosts: [] });
});

test(".env storage writes QUIKLEAF_API_KEY to the named file and chats ask for it there", async ({ page }) => {
  await open(page, { provider: "openai-compatible", host: "https://openrouter.ai/api/v1", model: "m" });
  await page.click("#btn-settings");
  await page.selectOption("#set-key-storage", "env");
  await expect(page.locator("#set-env-file")).toBeVisible();
  await expect(page.locator("#set-env-file")).toHaveAttribute("placeholder", "/mock/config/com.deftio.quikleaf/.env");
  await page.fill("#set-env-file", "/work/quikleaf.env");
  await page.fill("#set-api-key", "sk-or-e2e");
  await page.click("#settings-save");
  await expect(page.locator("#settings-overlay")).not.toHaveClass(/bw_bccl_modal_show/);

  const state = await page.evaluate(() => ({
    files: (window as any).__E2E__.envFiles,
    keychain: (window as any).__E2E__.keychain,
    stored: localStorage.getItem("quikleaf_llm_settings") ?? "",
  }));
  expect(state.files).toEqual({ "/work/quikleaf.env": 'QUIKLEAF_API_KEY="sk-or-e2e"\n' });
  expect(state.keychain).toEqual({});
  expect(state.stored).not.toContain("sk-or-e2e");

  await chat(page, "hi");
  const [req] = await llmCalls(page);
  expect(req.auth).toEqual({ source: "env", envFile: "/work/quikleaf.env" });

  await page.click("#btn-settings");
  await expect(page.locator("#set-key-status")).toHaveText("QUIKLEAF_API_KEY found in /work/quikleaf.env.");
});

test("with no keychain, an old plain-text key moves to the .env file and the user is told", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__E2E_PRECONFIG__ = { keychainError: "The Secret Service keyring is not available on this system" };
  });
  await open(page, { provider: "openai-compatible", host: "https://openrouter.ai/api/v1", apiKey: "sk-legacy", model: "m" });
  await expect(page.locator("#toast-root")).toContainText("API key moved to a .env file");
  const state = await page.evaluate(() => ({
    files: (window as any).__E2E__.envFiles,
    stored: JSON.parse(localStorage.getItem("quikleaf_llm_settings")!),
  }));
  expect(state.files["/mock/config/com.deftio.quikleaf/.env"]).toBe('QUIKLEAF_API_KEY="sk-legacy"\n');
  expect(state.stored.apiKey).toBeUndefined();
  expect(state.stored.keyStorage).toBe("env");
});
