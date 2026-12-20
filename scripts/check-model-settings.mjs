// Exercise the exported workspace in a clean browser profile, without provider calls.
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright-core";

const folder = process.argv[2];
assert(folder, "Supply an export directory");
const origin = "http://127.0.0.1";
const browser = await chromium.launch(process.env.CHROME
  ? { executablePath: process.env.CHROME }
  : { channel: "chrome" });
try {
  const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 320, height: 720 } });
  page.setDefaultTimeout(10_000);
  const issues = [];
  page.on("pageerror", error => issues.push(error.message));
  await page.context().route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && route.request().method() === "GET" &&
        /^\/(index\.html|workspace\/[\w-]+\.[a-z0-9]+)$/.test(url.pathname)) {
      return route.fulfill({ path: join(folder, url.pathname) });
    }
    issues.push("Unexpected request to " + url.origin);
    return route.abort();
  });
  const field = id => page.locator("#" + id);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const settings = () => page.getByRole("link", { name: "Model Settings", exact: true }).click();
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("srp.draft.preferences.v1")));
  await page.goto(origin + "/index.html");
  await settings();
  await page.getByRole("heading", { name: "Model Settings", level: 1 }).waitFor();
  assert.equal(new URL(page.url()).hash, "#/model-settings");
  assert.equal(await page.locator('input[type="password"]').count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await field("model-provider").selectOption("openrouter");
  await field("model-id").fill("publisher/model");
  await field("model-input-cap").selectOption("32");
  await field("model-output-cap").selectOption("512");
  await click("Save settings");
  const expected = { provider: "openrouter", model: "publisher/model", inputKiB: 32, outputTokens: 512 };
  assert.deepEqual(await stored(), expected);
  await field("model-id").fill("missing-publisher");
  await click("Save settings");
  assert.match(await field("model-status").textContent(), /publisher\/model/);
  assert.deepEqual(await stored(), expected, "An invalid edit must leave saved defaults intact");
  await page.reload();
  assert.equal(await field("model-id").inputValue(), expected.model);
  await page.getByRole("link", { name: "Audits", exact: true }).click();
  await click("New audit");
  await field("files").setInputFiles({ name: "Local.sol", mimeType: "text/plain", buffer: Buffer.from("// local") });
  await field("selection").filter({ hasText: "Local.sol" }).waitFor();
  await click("Create audit");
  await click("Handoff");
  await click("Draft handoff");
  assert.equal(await field("draft-provider").inputValue(), expected.provider);
  assert.equal(await field("draft-model").inputValue(), expected.model);
  assert.equal(await field("draft-input-cap").inputValue(), "32");
  assert.equal(await field("draft-output-cap").inputValue(), "512");
  assert.equal(await field("draft-key").inputValue(), "");
  await field("draft-model").fill("publisher/revised");
  await field("draft-key").fill("test-only");
  await page.locator("#draft-settings summary").click();
  await field("draft-remember").click();
  assert.deepEqual(await stored(), { ...expected, model: "publisher/revised" });
  await field("draft-close").click();
  await settings();
  assert.equal(await field("model-id").inputValue(), "publisher/revised");
  await click("Clear settings");
  assert.equal(await stored(), null);
  await page.getByRole("link", { name: "Back to audit" }).click();
  await click("Handoff");
  await click("Draft handoff");
  assert.equal(await field("draft-model").inputValue(), "");
  assert.equal(await field("draft-key").inputValue(), "");
  await field("draft-close").click();
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Blocked", "SecurityError"); }
  }));
  await page.goto(origin + "/index.html?blocked#/model-settings");
  await field("model-id").fill("local-test");
  await click("Save settings");
  assert.match(await field("model-status").textContent(), /storage unavailable/i);
  assert.deepEqual(issues, []);
  console.log("Model settings persisted across reloads, populated Draft handoff and cleared without network requests.");
} finally {
  await browser.close();
}
