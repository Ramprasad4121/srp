// Exercise the actual export in the same Chrome runner as the R12 Labs site.
// Only serve files from the export, without a fixed local port or background server.
import { chromium } from "playwright-core";
import { join } from "node:path";
import assert from "node:assert/strict";

const folder = process.argv[2];
assert(folder, "Supply an export directory");
const origin = "http://127.0.0.1";
const browser = await chromium.launch(process.env.CHROME
  ? { executablePath: process.env.CHROME }
  : { channel: "chrome" });
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const problems = [];
  page.setDefaultTimeout(15_000);
  page.on("pageerror", error => problems.push(error.message));
  await page.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(1);
    if (req.method() === "GET" && url.origin === origin &&
        /^(index\.html|workspace\/[a-zA-Z0-9_-]+\.[a-z0-9]+)$/.test(path)) {
      try {
        return await route.fulfill({ path: join(folder, path) });
      } catch (error) {
        problems.push(error.message);
      }
    } else {
      problems.push("Unexpected request to " + url.origin);
    }
    await route.abort();
  });
  try {
    await page.goto(origin + "/index.html");
    await page.locator("#query").waitFor();
    await page.locator('[data-action="github"]').waitFor();
    await page.locator('a[href="#/verification"]').first().click();
    await page.locator('[data-action="example"]').click();
    await page.locator(".receipt").first().waitFor();
    assert.deepEqual(problems, []);
    console.log("Chrome loaded the workspace and example receipt.");
  } catch (error) {
    console.error("Workspace startup failed", problems, await page.locator("#main").innerText());
    throw error;
  }
} finally {
  await browser.close();
}
