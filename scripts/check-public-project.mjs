// Opt-in field test. Fetches two public GitHub PRs and their selected files.
// Run with the directory produced by export-workspace.mjs. No paid model calls.
import { chromium, firefox, webkit } from "playwright-core";
import { readFileSync as read } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const folder = process.argv[2];
assert(folder, "Supply the exported workspace directory");
// Serve workers and their module imports through HTTP too. Browser engines
// differ on whether Playwright page routes intercept requests from workers.
const types = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
  svg: "image/svg+xml",
  json: "application/json",
  woff2: "font/woff2",
};
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (req.method === "GET" && /^\/(index\.html|workspace\/[a-zA-Z0-9_-]+\.[a-z0-9]+)$/.test(path)) {
    try {
      const bytes = read(join(folder, path.slice(1)));
      res.writeHead(200, {
        "Content-Type": types[path.split(".").pop()] || "application/octet-stream",
      });
      res.end(bytes);
      return;
    } catch {
      /* Missing assets must return 404. */
    }
  }
  res.writeHead(404).end();
});
const cases = [
  {
    id: 6926,
    width: 1366,
    root: "contracts/utils/math",
    head: "d19b98c9d59e86486b8bdc14c7167211170168ea",
    mergeBase: "e7febbb68c05b6ea078d35ae8e84a9f297b9c6fb",
    diffs: 2,
    content: "e8a39a4477f8dce3838fcb2c86e2292268bbb2023e94b764dee5922f3dc7bf03",
  },
  {
    id: 6847,
    width: 390,
    root: "contracts/token/ERC20/extensions",
    head: "082ecfe42d6df0dd33d68bdc84351fb7e3a4c8bf",
    mergeBase: "7b9f08f36622baaaac155cde92f9fccaff1cb74f",
    diffs: 9,
    content: "44f53d39e94748073ad39b112711d2b06dc1925c76121ac0f3f495810effbc95",
  },
];
const engine = process.env.QA_ENGINE || "chromium";
assert(["chromium", "firefox", "webkit"].includes(engine));
const browser = await { chromium, firefox, webkit }[engine].launch(
  engine === "chromium"
    ? process.env.CHROME
      ? { executablePath: process.env.CHROME }
      : { channel: "chrome" }
    : {},
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const home = "http://127.0.0.1:" + server.address().port + "/index.html";
const relay = process.argv.includes("--node-fetch");
const cache = new Map();
const proxy = async (route) => {
  const r = route.request(),
    url = new URL(r.url());
  if (r.method() !== "GET") return route.abort();
  if (url.origin === new URL(home).origin) return route.continue();
  if (
    !["api.github.com", "raw.githubusercontent.com"].includes(url.hostname) ||
    url.protocol !== "https:"
  )
    return route.abort();
  if (!relay) return route.continue();
  // For environments where Node and Chrome use different trust stores.
  // Recheck mutable PR metadata every time. Cache only commit-addressed responses.
  try {
    let bytes = cache.get(r.url());
    if (!bytes) {
      const res = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(25000),
      });
      assert(res.ok, url.pathname + " HTTP " + res.status);
      bytes = Buffer.from(await res.arrayBuffer());
      if (!url.pathname.includes("/pulls/")) cache.set(r.url(), bytes);
    }
    await route.fulfill({
      status: 200,
      body: bytes,
      headers: {
        "access-control-allow-origin": "*",
        "content-type": url.hostname === "api.github.com" ? "application/json" : "text/plain",
      },
    });
  } catch (e) {
    console.error(e);
    await route.abort();
  }
};
const file = (name, text) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(text),
});
const issue = [];
const diagnostics = [];
let lastStep = "starting";
async function fresh(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route("**/*", proxy);
  page.on("pageerror", (e) => issue.push(e.message));
  page.on("requestfailed", (r) =>
    diagnostics.push(new URL(r.url()).hostname + " " + r.failure()?.errorText),
  );
  page.on("response", (r) => {
    if (r.status() >= 400) diagnostics.push(new URL(r.url()).hostname + " " + r.status());
  });
  page.setDefaultTimeout(20000);
  await page.goto(home);
  await page.locator("[data-action=new]").waitFor();
  return page;
}
function controls(p) {
  const l = (s) => p.locator(s).first(),
    a = (id) => l('[data-action="' + id + '"]').click(),
    submit = () => l("dialog .foot .primary").click();
  const download = async (fn) => {
    const [d] = await Promise.all([p.waitForEvent("download"), fn()]);
    return read(await d.path(), "utf8");
  };
  const backup = async () => {
    await a("export");
    return JSON.parse(await download(() => a("json")));
  };
  return { l, a, submit, download, backup };
}
async function trial({ id, width, root, head, mergeBase, diffs, content }) {
  const page = await fresh(width);
  const { l, a, submit, download, backup } = controls(page);
  const t = (cmd) => l('[data-thread="' + cmd + '"]').click();
  const label = id + " " + width;
  const step = (msg) => {
    lastStep = label + " " + msg;
    console.log(lastStep);
  };
  try {
    await a("github");
    await l("#gh-url").fill("https://github.com/OpenZeppelin/openzeppelin-contracts/pull/" + id);
    await submit();
    await l("#gh-fields:visible, .gh-import .error:not(:empty)").waitFor({ timeout: 60000 });
    assert(await l("#gh-fields").isVisible(), await l(".gh-import .error").innerText());
    assert(await l(".gh-import .primary").isDisabled());
    assert.match(await l("#gh-root option:checked").textContent(), /Over limit/);
    step("scope " + (await l(".gh-import .error").innerText()));
    await l("#gh-root").selectOption(root);
    await l("#gh-head summary").click();
    await l("#gh-head .gh-pages button:last-child").click();
    assert.match(await l("#gh-head .gh-pages small").innerText(), /51 to 100/);
    await l("#gh-head summary").click();
    await submit();
    await l(".cycle").waitFor({ timeout: 60000 });
    const originURL = page.url();
    const initial = await backup();
    assert.equal(initial.origin.head, head);
    assert.equal(initial.origin.mergeBase, mergeBase);
    assert.equal(initial.origin.root, root);
    const pairs = (files) => files.map(({ path, source }) => [path, source]);
    const bytes = JSON.stringify([pairs(initial.baseFiles), pairs(initial.files)]);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), content);
    step("base and head paths and contents match recorded SHA-256");
    await a("changes");
    await l("#show-changes").selectOption("changes");
    const count = await page.locator("[data-row]:visible").count();
    assert.equal(count, diffs);
    step("diff count " + count);
    await l("[data-diff]").click();
    await l(".diff-lines").waitFor();
    await page.keyboard.press("Escape");
    const secret = "Internal QA note for handoff isolation.";
    await l("#note").fill(secret);
    await a("note");
    await l("[data-action=note]:disabled").waitFor();
    await l('[data-line="2"]').click();
    await l("[name=author]").fill("QA One");
    await l("[name=question]").fill("Which source revision is recorded?");
    await submit();
    await t("reply");
    await l("[name=author]").fill("QA Two");
    await l("[name=text]").fill(head);
    await submit();
    await t("confirm");
    await l("[name=author]").fill("QA One");
    await submit();
    await l(".thread-state[data-state=confirmed]").waitFor();
    await t("close");
    await a("threads");
    await t("export");
    await l("input[name=ids]").check();
    const discussion = await download(submit);
    assert(!discussion.includes(secret));
    await t("close");
    await a("mark");
    await l(".cycle strong")
      .filter({ hasText: initial.files.length - 1 + " to review" })
      .waitFor();
    await a("attach");
    await a("spec");
    const inputs = { unit: "wei", amountMin: "10003", amountMax: "10102", rateMin: "250", rateMax: "250", minimumPayout: "9753" };
    for (const [name, value] of Object.entries(inputs)) {
      const field = l(".spec-form input[name=" + name + "]");
      assert.equal(await field.inputValue(), "");
      await field.fill(value);
    }
    await l("#spec-run").click();
    await l("#spec-result h3").filter({ hasText: "Passed" }).waitFor();
    await l("#spec-attach").click();
    await a("export");
    await a("report");
    await l("#report-print:enabled").waitFor();
    const html = await download(() => l("#report-html").click());
    assert(!html.includes(secret));
    assert(!html.includes("Which source revision"));
    await page.keyboard.press("Escape");
    const saved = await backup();
    assert.equal(saved.threads[0].status, "confirmed");
    assert(saved.spec);
    step("confirmed question, discussion, private note, fee receipt and redacted HTML passed");
    await a("handoff");
    await a("independent");
    await l("[name=reviewer]").fill("Second QA profile");
    await submit();
    await page.waitForURL((u) => u.href !== originURL);
    await l("#note").waitFor();
    const clean = await backup();
    assert(!JSON.stringify(clean).includes(secret));
    assert(!clean.spec);
    assert(!clean.threads?.length);
    const peer = await fresh(390);
    const q = controls(peer);
    await q.a("import");
    await q.l("#json").setInputFiles(file("independent.json", JSON.stringify(clean)));
    await q.submit();
    await q.l("#note").waitFor();
    await q.a("threads");
    await q.l("[data-thread=import]").click();
    await q.l("[name=discussion]").setInputFiles(file("discussion.json", discussion));
    await q.submit();
    await q.l("[data-thread=view]").waitFor();
    await q.l("[data-thread=close]").click();
    await q.a("mark");
    await q
      .l(".cycle strong")
      .filter({ hasText: initial.files.length - 1 + " to review" })
      .waitFor();
    await q.a("handoff");
    const result = await q.download(() => q.a("record"));
    assert(!result.includes(secret));
    assert(!result.includes('"source"'));
    await peer.close();
    await page.goto(originURL);
    await l("#note").waitFor();
    await a("handoff");
    await a("compare-record");
    await l("#returned").setInputFiles(file("return.json", result));
    await submit();
    await page.getByText("Save record", { exact: true }).click();
    await page.reload();
    await l("#note").waitFor();
    const withRecord = await backup();
    assert(withRecord.returned);
    step("cross-profile handoff, matching save and reload passed");
    async function refresh(build) {
      await a("update");
      await submit();
      await l("#gh-fields:visible, .gh-import .error:not(:empty)").waitFor({ timeout: 60000 });
      assert(await l("#gh-fields").isVisible(), await l(".gh-import .error").innerText());
      if (build) await l("#gh-build").fill(build);
      await submit();
      await l("dialog").waitFor({ state: "hidden", timeout: 60000 });
    }
    for (let i = 0; i < 2; i++) {
      await refresh();
      assert.equal(page.url(), originURL, "unchanged refresh created a duplicate");
      await l("#toast")
        .filter({ hasText: /up to date/i })
        .waitFor();
      await page.reload();
      await l("#note").waitFor();
      assert.deepEqual(await backup(), withRecord);
    }
    step("two unchanged refreshes preserved the URL and complete backup after reload");
    await refresh("A different build context");
    assert.notEqual(page.url(), originURL);
    const changed = await backup();
    assert(changed.files.every((f) => !f.reviewed));
    assert.equal(changed.prior.sameContext, false);
    assert(!changed.threads?.length);
    assert(changed.files.every((f) => !f.note));
    assert(!changed.spec && !changed.returned);
    await a("export");
    await a("history");
    const history = JSON.parse(await download(submit));
    assert.equal(history.reviews.length, 2);
    assert.deepEqual(history.reviews[0], withRecord);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(issue, []);
    step("context change started fresh, preserved the original and created exactly one revision");
  } catch (e) {
    diagnostics.push(
      ...(await page
        .locator("dialog[open] .error, #toast, dialog[open] [role=status]")
        .allTextContents()),
    );
    throw e;
  } finally {
    await page.close();
  }
}
try {
  console.log(engine, browser.version(), relay ? "Node HTTPS relay" : "direct GitHub requests");
  for (const project of cases) await trial(project);
} catch (error) {
  // Surface the failing browser step on the PR even without a log download.
  const message = [lastStep, error.message.slice(0, 600), ...issue, ...diagnostics.slice(-6)].join(
    " | ",
  );
  if (process.env.GITHUB_ACTIONS)
    console.error(
      "::error title=Project QA " +
        engine +
        "::" +
        message
          .replaceAll("%", "%25")
          .replaceAll("\r", "%0D")
          .replaceAll("\n", "%0A")
          .slice(0, 1500),
    );
  throw error;
} finally {
  server.close();
  await browser.close();
}
