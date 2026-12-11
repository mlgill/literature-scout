import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
const execute = promisify(execFile);
// Playwright and its Chromium are development tools; report their absence by name instead of failing.
const playwright = await import("playwright").catch((error: any) => {
  if (error?.code === "ERR_MODULE_NOT_FOUND") return null;
  throw error;
});
const browserMissing =
  playwright === null
    ? "not run: missing playwright package (run npm ci)"
    : !existsSync(playwright.chromium.executablePath())
      ? "not run: missing Playwright Chromium (run npx playwright install chromium)"
      : false;

test(
  "packaged brief skill renders offline without node_modules, with working navigation and printable evidence",
  { skip: browserMissing },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "readcube-brief-browser-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const skill = join(root, "skill");
    await cp(new URL("../skills/readcube-research-brief/", import.meta.url), skill, { recursive: true });
    const output = join(root, "output");
    await execute(
      process.execPath,
      [
        join(skill, "scripts/brief.mjs"),
        "render",
        "--request",
        join(skill, "assets/example-request.json"),
        "--evidence",
        join(skill, "assets/example-evidence.json"),
        "--out",
        output,
      ],
      { cwd: root },
    );
    const html = await readFile(join(output, "brief.html"), "utf8");
    const browser = await playwright!.chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const requests: string[] = [];
    await page.route("**/*", (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.setContent(html);
    assert.deepEqual(requests, [], "Portable brief must not require external assets");
    const anchors = await page.locator('a[href^="#"]').evaluateAll((elements) =>
      elements.map((e) => ({
        href: e.getAttribute("href"),
        targetExists: !!document.getElementById(e.getAttribute("href")!.slice(1)),
      })),
    );
    assert.ok(anchors.length > 0, "Paper and claim navigation must be present");
    assert.ok(
      anchors.every((a) => a.targetExists),
      JSON.stringify(anchors),
    );
    const paperCount = await page.locator("article.paper").count();
    assert.ok(paperCount >= 2, "Synthetic fixture exercises cross-paper evidence");
    await page.evaluate(() => {
      window.print = () => document.body.setAttribute("data-print-invoked", "yes");
    });
    await page.getByRole("button", { name: "Print / Save PDF", exact: true }).click();
    assert.equal(await page.locator("body").getAttribute("data-print-invoked"), "yes");
    await page.setViewportSize({ width: 375, height: 812 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "Mobile brief must not overflow horizontally",
    );
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.getByRole("button", { name: "Print / Save PDF", exact: true }).isVisible(), false);
    const visiblePapers = await page
      .locator("article.paper")
      .evaluateAll((elements) => elements.filter((e) => getComputedStyle(e).display !== "none").length);
    assert.equal(visiblePapers, paperCount, "All evidence must remain available in print");
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    assert.ok(pdf.subarray(0, 5).equals(Buffer.from("%PDF-")));
  },
);
