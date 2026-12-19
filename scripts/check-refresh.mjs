// Two tabs share IndexedDB. Keep the source identical when advancing the mock PR
// so a stale refresh would inherit a review mark the other tab just revoked.
import { chromium } from "playwright-core";
import { createHash } from "node:crypto";
import { join } from "node:path";
import assert from "node:assert/strict";

const folder = process.argv[2];
assert(folder, "Supply an export directory");
const origin = "http://127.0.0.1";
const home = origin + "/index.html";
const repo = { private: false, full_name: "Lab/Test" };
const base = "a".repeat(40);
let head = "b".repeat(40);
const source = "// fixture";
const file = {
  type: "blob", mode: "100644", path: "F.sol", size: source.length,
  sha: createHash("sha1").update("blob " + source.length + "\0" + source).digest("hex"),
};

async function fixture(route) {
  const url = new URL(route.request().url());
  const path = url.pathname.slice(1);
  if (url.origin === origin && /^(index\.html|workspace\/[a-zA-Z0-9_-]+\.[a-z0-9]+)$/.test(path))
    return route.fulfill({ path: join(folder, path) });
  const api = "https://api.github.com/repos/Lab/Test/";
  const headers = { "access-control-allow-origin": "*" };
  if (url.href === "https://raw.githubusercontent.com/Lab/Test/" + head + "/F.sol")
    return route.fulfill({ headers, body: source });
  if (url.href === api + "pulls/1")
    return route.fulfill({ headers, json: { number: 1, base: { repo, sha: base }, head: { repo, sha: head } } });
  if (url.href.startsWith(api + "compare/" + base + "..." + head))
    return route.fulfill({ headers, json: { merge_base_commit: { sha: base } } });
  for (const commit of [base, head]) {
    if (url.href === api + "git/trees/" + commit + "?recursive=1")
      return route.fulfill({ headers, json: { truncated: false, tree: commit === base ? [] : [file] } });
  }
  return route.abort();
}

const browser = await chromium.launch(process.env.CHROME
  ? { executablePath: process.env.CHROME }
  : { channel: "chrome" });
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", fixture);
  const page = await context.newPage();
  const submit = () => page.locator("dialog .primary").click();
  async function importSnapshot() {
    await submit();
    await page.locator("#gh-fields").waitFor();
    await submit();
    await page.locator("dialog:not([open]), dialog[open] .error:not(:empty)").waitFor({ state: "attached" });
  }
  await page.goto(home);
  await page.locator("[data-action=github]").click();
  await page.locator("#gh-url").fill("https://github.com/Lab/Test/pull/1");
  await importSnapshot();
  await page.locator("[data-action=mark]").click();
  await page.getByText("Reopen file", { exact: true }).waitFor();
  const original = page.url();
  const peer = await context.newPage();
  await peer.goto(original);
  await peer.locator("#note").fill("Reopened in another tab");
  await peer.locator("[data-action=mark]").click();
  await peer.getByText("Mark reviewed", { exact: true }).waitFor();

  for (const revision of [head, "c".repeat(40)]) {
    head = revision;
    await page.locator("[data-action=update]").click();
    await importSnapshot();
    assert.match(await page.locator("dialog .error").textContent(), /changed in another tab/, "Stale refresh of " + head);
    assert.equal(page.url(), original);
    await page.locator("#gh-cancel").click();
  }
  // Read from disk again to catch a child saved without navigating to it.
  // A saved preference from older releases must never hide real reviews.
  await peer.evaluate(() => localStorage.setItem("srp.space", "examples"));
  await peer.goto(home + "?recheck");
  assert.equal(await peer.locator("#count").textContent(), "1");
  await peer.locator(".audit-row").click();
  assert.equal(await peer.locator("#note").inputValue(), "Reopened in another tab");
  assert.equal(await peer.locator("[data-action=mark]").innerText(), "Mark reviewed");
  const disabled = await context.newPage();
  await disabled.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await disabled.goto(home);
  await disabled.getByText("Browser storage unavailable", { exact: true }).waitFor();
  assert.equal(await disabled.locator("[data-action=new], .audit-row").count(), 0);
  await disabled.getByText("Open verification", { exact: true }).click();
  await disabled.locator("[data-action=verify]").waitFor();
  console.log("Stale refreshes rejected for unchanged and advanced PR heads.");
} finally {
  await browser.close();
}
