import { test, expect, type Page } from "@playwright/test";

/**
 * View → Footnotes, View → Dollar Math and View → HTML: Off / Safe Tags / All switch quikdown's
 * renderer options live, keep the document (text and dirty state), and are
 * remembered across a reload (they are Settings → Rendering too).
 */

const DOC = "/docs/render.md";
const MD = "Press <kbd>Cmd</kbd>+<kbd>S</kbd> to save.[^1] It costs $5, and $x^2$ is math.\n\n$$\n\\frac{a}{b}\n$$\n\n[^1]: The footnote text.\n";

async function gotoDoc(page: Page) {
  await page.addInitScript(
    ({ path, content }) => {
      (window as any).__E2E_PRECONFIG__ = {
        launchInfo: { type: "Simple", file_path: path },
        fsStore: { [path]: content },
      };
    },
    { path: DOC, content: MD },
  );
  await page.goto("/");
  await expect(page.locator("#editor-container .qde-preview")).toContainText("to save.");
}

test("all are off by default: tags and the footnote marker show as text", async ({ page }) => {
  await gotoDoc(page);
  const preview = page.locator("#editor-container .qde-preview");
  await expect(preview).toContainText("<kbd>Cmd</kbd>");
  await expect(preview).toContainText("[^1]");
  await expect(preview.locator("kbd")).toHaveCount(0);
  await expect(preview).toContainText("$x^2$");
  await expect(preview.locator("mjx-container")).toHaveCount(0);
  await page.click("#btn-view-menu");
  await expect(page.locator("#btn-footnotes-menu")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#btn-dollar-math-menu")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#btn-html-off")).toHaveAttribute("aria-checked", "true");
});

test("View → HTML: Safe Tags renders <kbd>, Off escapes it again, and the choice survives a reload", async ({ page }) => {
  await gotoDoc(page);
  const preview = page.locator("#editor-container .qde-preview");
  await page.click("#btn-view-menu");
  await page.click("#btn-html-limited");
  await expect(preview.locator("kbd")).toHaveCount(2);
  await expect(preview.locator("kbd").first()).toHaveText("Cmd");
  await page.reload();
  await expect(preview.locator("kbd")).toHaveCount(2);
  await page.click("#btn-view-menu");
  await expect(page.locator("#btn-html-limited")).toHaveAttribute("aria-checked", "true");
  await page.click("#btn-html-off");
  await expect(preview.locator("kbd")).toHaveCount(0);
  await expect(preview).toContainText("<kbd>Cmd</kbd>");
});

test("View → Footnotes renders the reference and the note, and keeps the text and its saved state", async ({ page }) => {
  await gotoDoc(page);
  const preview = page.locator("#editor-container .qde-preview");
  await page.click("#btn-view-menu");
  await page.click("#btn-footnotes-menu");
  await expect(preview).not.toContainText("[^1]");
  await expect(preview).toContainText("The footnote text.");
  await expect(preview.locator("sup").first()).toBeVisible();
  await expect(page.locator(".qde-textarea")).toHaveValue(MD);
  // Not an edit: the tab stays clean.
  await expect(page.locator("#tab-list .editor-tab.active")).not.toHaveClass(/dirty|modified/);
  // Still a working editor: typing reaches the document.
  await page.locator(".qde-textarea").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("More.");
  await expect(page.locator(".qde-textarea")).toHaveValue(MD + "More.");
  await page.click("#btn-view-menu");
  await page.click("#btn-footnotes-menu");
  await expect(preview).toContainText("[^1]");
});

test("View → Dollar Math typesets $…$ and $$ blocks, leaves the text alone, and survives a reload", async ({ page }) => {
  await gotoDoc(page);
  const preview = page.locator("#editor-container .qde-preview");
  await page.click("#btn-view-menu");
  await page.click("#btn-dollar-math-menu");
  // $x^2$ inline and the $$ block; "$5, and $" is not math (a space follows the opening $).
  await expect(preview.locator("mjx-container")).toHaveCount(2, { timeout: 20_000 });
  await expect(preview).not.toContainText("$x^2$");
  await expect(page.locator(".qde-textarea")).toHaveValue(MD);
  await expect(page.locator("#tab-list .editor-tab.active")).not.toHaveClass(/dirty|modified/);
  await page.reload();
  await expect(preview.locator("mjx-container")).toHaveCount(2, { timeout: 20_000 });
  await page.click("#btn-view-menu");
  await expect(page.locator("#btn-dollar-math-menu")).toHaveAttribute("aria-checked", "true");
  await page.click("#btn-dollar-math-menu");
  await expect(preview.locator("mjx-container")).toHaveCount(0);
  await expect(preview).toContainText("$x^2$");
});
