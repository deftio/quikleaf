import { test, expect } from "@playwright/test";

/**
 * Blockquotes in the preview (quikdown 1.3.9): paragraphs split by a bare `>`
 * line are separate <p>s, and headings, rules and lists inside a quote render
 * as blocks instead of text.
 */

const DOC = "/docs/quotes.md";
const MD = [
  "> **Aside: Title**",
  ">",
  "> First paragraph.",
  "",
  "Between.",
  "",
  "> # Quoted heading",
  "> - one",
  "> - two",
  "> ---",
  "",
].join("\n");

test("quoted paragraphs, headings, lists and rules render as blocks", async ({ page }) => {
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
  const quotes = page.locator("#editor-container .qde-preview blockquote");
  await expect(quotes).toHaveCount(2);

  const aside = quotes.nth(0);
  await expect(aside.locator(":scope > p")).toHaveCount(2);
  await expect(aside.locator(":scope > p").nth(0)).toHaveText("Aside: Title");
  await expect(aside.locator(":scope > p").nth(1)).toHaveText("First paragraph.");

  const blocks = quotes.nth(1);
  await expect(blocks.locator("h1")).toHaveText("Quoted heading");
  await expect(blocks.locator("ul > li")).toHaveText(["one", "two"]);
  await expect(blocks.locator("hr")).toHaveCount(1);
  await expect(blocks).not.toContainText("# Quoted");
  await expect(page.locator(".qde-textarea")).toHaveValue(MD);
});
