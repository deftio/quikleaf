import { test, expect } from "@playwright/test";

/**
 * Non-ASCII text survives the round trip from the file to the rendered pane:
 * no mojibake (UTF-8 read as Latin-1 shows up as "Ã©" / "â€”"), no U+FFFD
 * replacement characters, and entities decoded exactly once.
 */

const DOC = "/docs/unicode.md";
const LINES = {
  symbols: "Symbols — “quotes” ‘single’ … → ← ✓ ✗ ★ ° ± × ÷ ≤ ≥ ≠ ∞ π",
  scripts: "Scripts: café naïve Zürich São Ελληνικά Русский 中文 日本語 한국어 العربية עברית",
  emoji: "Emoji: 😀 🚀 👍🏽 🇨🇦 ❤️ ⚠️ ✅",
};
const MD = [
  `# ${LINES.symbols}`,
  "",
  LINES.scripts,
  "",
  LINES.emoji,
  "",
  "Entities: &amp; &lt;tag&gt; &copy; &mdash; &#8594; &rarr;",
  "",
  "| Sym | Name |",
  "| --- | --- |",
  "| → | arrow |",
  "| 中 | CJK |",
  "",
  "```js",
  'const s = "café → ✓ 中文 😀"; // “quotes”',
  "```",
  "",
  "```csv",
  "name,city",
  "José,Zürich",
  "李,東京",
  "```",
  "",
].join("\n");

test("non-ASCII text renders as written, in prose, tables and fences", async ({ page }) => {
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
  const preview = page.locator("#editor-container .qde-preview");
  await expect(preview.locator("h1")).toHaveText(LINES.symbols);
  await expect(preview).toContainText(LINES.scripts);
  await expect(preview).toContainText(LINES.emoji);
  await expect(preview).toContainText("Entities: & <tag> © — → →");
  await expect(preview.locator("table").first()).toContainText("中");
  await expect(preview.locator("pre code")).toContainText('const s = "café → ✓ 中文 😀"; // “quotes”');
  await expect(preview).toContainText("Zürich");
  await expect(preview).toContainText("東京");

  const text = await preview.innerText();
  expect(text).not.toContain("�");
  expect(text).not.toMatch(/Ã.|â€/);
  expect(text).not.toContain("&amp;");
  await expect(page.locator(".qde-textarea")).toHaveValue(MD);
});
