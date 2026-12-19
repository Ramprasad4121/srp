// Exercise the exported files offline before publication and the actual website
// after publication. A served release must match the tested digest and bytes.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const [, , folder, mode, digest, site = "https://r12labs.xyz"] = process.argv;
assert(folder, "Supply an export directory");
const served = mode === "--served";
if (mode) {
  assert(served && /^[a-f0-9]{64}$/.test(digest), "Expected --served <SHA-256> [loopback origin]");
  assert(site === "https://r12labs.xyz" || /^http:\/\/127\.0\.0\.1:\d+$/.test(site));
}
const root = served ? site + "/srp-workspace/" : "http://127.0.0.1/";
const home = root + "index.html";
const assets = root + (served ? digest + "/" : "") + "workspace/";
const browser = await chromium.launch(process.env.CHROME
  ? { executablePath: process.env.CHROME }
  : { channel: "chrome" });
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  const problems = [];
  const loaded = new Set();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", error => problems.push(error.message));
  await context.route("**/*", async route => {
    const req = route.request();
    const url = req.url();
    const file = url.startsWith(assets) && url.slice(assets.length);
    try {
      assert.equal(req.method(), "GET");
      assert(url === home || (file && /^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(file)),
        "Unexpected or unpinned request to " + url);
      const path = file ? join(folder, "workspace", file) : join(folder, "index.html");
      if (!served) return await route.fulfill({ path });
      const response = await route.fetch({ maxRedirects: 0, timeout: 12_000 });
      assert.equal(response.status(), 200, url + " returned " + response.status());
      if (file) {
        assert((await response.body()).equals(readFileSync(path)), "Mixed release bytes for " + file);
        loaded.add(file);
      } else {
        assert.equal(response.headers()["x-srp-release"], digest);
      }
      await route.fulfill({ response });
    } catch (error) {
      problems.push(error.message);
      await route.abort();
    }
  });
  try {
    await page.goto(home);
    await page.locator('[data-action="new"]').waitFor();
    assert.equal(await page.locator(".audit-row, #query, #count, [data-action=switch]").count(), 0);
    await page.locator('[data-action="import"]').waitFor();
    await page.locator('[data-action="github"]').waitFor();
    await page.locator('a[href="#/verification"]').first().click();
    await page.locator('[data-action="verify"]').waitFor();
    assert.equal(await page.locator('[data-action="example"], .receipt').count(), 0);
    await page.locator('[data-action="verify"]').click();
    await page.getByText("Browser run", { exact: true }).waitFor({ timeout: 60_000 });
    await page.locator(".receipt .badge.passed").first().waitFor();
    assert.deepEqual(problems, []);
    if (served) {
      for (const name of ["main.js", "style.css", "srp.wasm", "checks.js"])
        assert(loaded.has(name), "Did not load " + name);
      console.log("Matched", loaded.size, "loaded assets for", digest);
    }
    console.log("Chrome loaded the workspace and ran the verification checks.");
  } catch (error) {
    console.error("Workspace startup failed", problems, await page.locator("#main").allTextContents().catch(() => []));
    throw error;
  }
} finally {
  await browser.close();
}
