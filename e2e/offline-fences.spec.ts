import { test, expect } from "@playwright/test";

/**
 * quikleaf is an offline viewer: the quikdown standalone bundle carries MathJax
 * and Mermaid, so math and diagram fences render with no network at all. Its
 * loader only falls back to a CDN when `window.MathJax` / `window.mermaid` is
 * missing; this test fails if that fallback is ever taken. A map fence loads
 * OpenStreetMap tiles when it can, and since quikdown 1.3.8 draws its bundled
 * Natural Earth basemap underneath, so offline it still shows land and borders.
 */

const DOC = "/docs/offline.md";
const MD = [
  "# Offline",
  "",
  "```math",
  "\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}",
  "```",
  "",
  "```geojson",
  '{"type":"Point","coordinates":[2.35,48.85]}',
  "```",
  "",
  "```mermaid",
  "graph LR",
  "  A --> B",
  "```",
  "",
].join("\n");

test("math, mermaid and map fences render with every outside request blocked", async ({ page }) => {
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    outside.push(url.href);
    return route.abort();
  });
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
  await expect(preview.locator("mjx-container svg").first()).toBeVisible({ timeout: 20_000 });
  await expect(preview.locator("svg").filter({ hasText: "A" }).first()).toBeVisible({ timeout: 20_000 });
  // The offline basemap: vector land and borders in its own pane under the (blocked) tiles.
  await expect(preview.locator(".leaflet-qde-basemap-pane path").first()).toBeAttached({ timeout: 20_000 });
  // Only the map tiles go outside, and those were blocked.
  expect(outside.filter((u) => !/tile\.openstreetmap\.org/.test(u))).toEqual([]);
});
