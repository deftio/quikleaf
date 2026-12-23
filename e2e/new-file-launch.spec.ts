import { test, expect, type Page } from "@playwright/test";

/**
 * `quikleaf todo.md` for a file that does not exist yet: a blank tab bound to
 * that path, nothing written until Save, which writes there without a dialog
 * (like `code` or `vim`). A missing folder is refused. `--watch` waits for the
 * first Save.
 */

async function launch(page: Page, path: string, flags: Record<string, unknown> = {}) {
  await page.addInitScript(
    ({ path, flags }) => {
      (window as any).__E2E_PRECONFIG__ = {
        launchInfo: { type: "Simple", file_path: path },
        launchFlags: { open_log: false, ...flags },
        fsStore: {},
      };
    },
    { path, flags },
  );
  await page.goto("/");
  await page.waitForSelector("#editor-container", { state: "visible" });
}

const store = (page: Page) => page.evaluate(() => ({ ...(window as any).__E2E__.fsStore }));

test("a missing file opens as a new, clean tab; Save creates it at that path", async ({ page }) => {
  await launch(page, "/notes/todo.md");
  await expect(page.locator("#tab-list .editor-tab.active .tab-title")).toHaveText("todo.md");
  await expect(page.locator("#toast-root")).toContainText("/notes/todo.md does not exist yet; it is created when you save.");
  await expect(page.locator("#tab-list .editor-tab.active")).not.toHaveClass(/dirty|modified/);
  expect(await store(page)).toEqual({});

  await page.locator(".qde-textarea").click();
  await page.keyboard.type("- buy milk");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => store(page)).toEqual({ "/notes/todo.md": "- buy milk" });
  const dialogs = await page.evaluate(() => (window as any).__E2E__.invokeLog.filter((e: any) => e.cmd.includes("dialog")).length);
  expect(dialogs).toBe(0);
});

test("a missing folder is refused with a clear message and no tab for it", async ({ page }) => {
  await launch(page, "/no-such-dir/notes.md");
  await expect(page.locator("#toast-root")).toContainText("/no-such-dir does not exist, so /no-such-dir/notes.md cannot be created");
  await expect(page.locator("#tab-list .editor-tab").filter({ hasText: "notes.md" })).toHaveCount(0);
});

test("--watch on a new file starts watching after the first Save", async ({ page }) => {
  await launch(page, "/notes/watched-new.md", { watch: true });
  await expect(page.locator("#tab-list .editor-tab.active .tab-title")).toHaveText("watched-new.md");
  const watching = () => page.evaluate(() => (window as any).__E2E__.watching ?? []);
  expect(await watching()).toEqual([]);
  await page.locator(".qde-textarea").click();
  await page.keyboard.type("# hi");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(watching).toEqual(["/notes/watched-new.md"]);
  await expect(page.locator("#tool-watch")).toHaveAttribute("aria-pressed", "true");
});
