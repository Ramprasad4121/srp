import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { loadPull, previewPull, scopePull } from "../../web/public/workspace/github.js";

const url = "https://github.com/Lab/Amounts/pull/12";
const base = "a".repeat(40), head = "b".repeat(40), mergeBase = "c".repeat(40);
const api = "https://api.github.com/repos/Lab/Amounts";
const fork = "https://api.github.com/repos/Dev/Amounts";
const raw = "https://raw.githubusercontent.com";
const pr = {
  number: 12,
  base: { sha: base, repo: { private: false, full_name: "Lab/Amounts" } },
  head: { sha: head, repo: { private: false, full_name: "Dev/Amounts" } }
};
const pullUrl = api + "/pulls/12";
const treeUrl = fork + "/git/trees/" + head + "?recursive=1";
const headUrl = raw + "/Dev/Amounts/" + head + "/src/Units%20%23.sol";
const source = "\uFEFF// Display units\r\n";
const legacy = "// Legacy";
function entry(path: string, contents = source) {
  const size = Buffer.byteLength(contents);
  const sha = createHash("sha1").update("blob " + size + "\0").update(contents).digest("hex");
  return { type: "blob", mode: "100644", size, sha, path };
}
const same = entry("src/Units #.sol");
const additional = entry("src/Count.rs", "// Count");
const tree = [
  { path: "src", type: "tree" },
  same, additional, entry("src/README.md"), entry("src2/Other.sol"),
  { ...entry("src/link.sol"), mode: "120000" }, { path: "src/vendor", type: "commit" }
];

type Handler = () => Response;
function github(t: TestContext) {
  const routes = new Map<string, Handler>([
    [pullUrl, () => Response.json(pr)],
    [api + "/compare/" + base + "..." + head + "?per_page=1&page=2", () => Response.json({ merge_base_commit: { sha: mergeBase } })],
    [treeUrl, () => Response.json({ truncated: false, tree })],
    [api + "/git/trees/" + mergeBase + "?recursive=1", () => Response.json({
      truncated: false, tree: [entry("src/Legacy.sol", legacy), same]
    })],
    [headUrl, () => new Response(source)],
    [raw + "/Dev/Amounts/" + head + "/src/Count.rs", () => new Response("// Count")],
    [raw + "/Lab/Amounts/" + mergeBase + "/src/Legacy.sol", () => new Response(legacy)]
  ]);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (target: string, options: RequestInit) => {
    calls.push(target);
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.headers, undefined);
    const action = routes.get(target);
    assert.ok(action, "Unexpected request to " + target);
    return action();
  });
  return { calls, routes };
}

test("preview inventories both pinned trees and only imports the selected root after confirmation", async t => {
  const { calls } = github(t);
  const preview = await previewPull(url + "/files?ignored=1#note");
  assert.equal(calls.length, 4);
  assert.ok(calls.every(target => target.startsWith("https://api.github.com/")));
  assert.deepEqual(preview.roots, ["", "src", "src2"]);
  assert.deepEqual(preview.labels, {
    "": "Entire repository · 3 files · 2 in base",
    src: "src · 2 files",
    src2: "src2 · 1 file · 0 in base"
  });
  const chosen = scopePull(preview, "src");
  assert.equal(chosen.head.files.length, 2);
  assert.deepEqual(chosen.head.omitted.map(item => item.reason).sort(),
    ["Outside scope", "Submodule", "Symbolic link", "Unsupported extension"]);
  const result = await loadPull(preview, "src");
  assert.deepEqual(result.origin, { repository: "Lab/Amounts", headRepository: "Dev/Amounts",
    pr: 12, base, head, mergeBase, root: "src", excluded: 4 });
  assert.equal(result.revision, head);
  assert.deepEqual(result.files.map(file => file.path), ["src/Count.rs", same.path]);
  assert.deepEqual(result.baseFiles.map(file => file.path), ["src/Legacy.sol", same.path]);
  assert.deepEqual(result.files[1], { path: same.path, source, reviewed: false, note: "" });
  assert.equal(result.baseFiles[1].source, source);
  assert.equal(calls.filter(path => path.startsWith(raw)).length, 3);
  assert.equal(calls.at(-1), pullUrl);
});

test("invalid PR links cannot initiate a request", async t => {
  const { calls } = github(t);
  for (const link of ["http://github.com/Lab/Amounts/pull/12", "https://example.com/Lab/Amounts/pull/12",
    url + "/commits", url + "abc", url.replace("Amounts", ".."), url.replace("Lab", "lab%2Fother"),
    url.replace("github.com", "github.com@other.example"), url.replace("12", "0")])
    await assert.rejects(previewPull(link), /URL/);
  assert.deepEqual(calls, []);
});

test("rate limits, missing public access and incomplete trees do not create partial reviews", async t => {
  const { routes } = github(t);
  for (const status of [403, 404, 429, 500]) {
    routes.set(treeUrl, () => new Response(null, { status }));
    await assert.rejects(previewPull(url), /GitHub/);
  }
  routes.set(treeUrl, () => Response.json({ truncated: true, tree }));
  await assert.rejects(previewPull(url), /incomplete/);
  routes.set(treeUrl, () => Response.json({ truncated: false, tree: [same, same] }));
  await assert.rejects(previewPull(url), /duplicate/);
  routes.set(pullUrl, () => Response.json({ ...pr, head: { repo: null } }));
  await assert.rejects(previewPull(url), /public/);
  routes.set(pullUrl, () => Response.json({ ...pr, base: { ...pr.base, repo: { ...pr.base.repo, private: true } } }));
  await assert.rejects(previewPull(url), /public/);
});

test("scope limits apply before fetching source and permit an empty merge base", async t => {
  const { routes, calls } = github(t);
  const preview = await previewPull(url);
  assert.equal(scopePull(preview, "src2").base.files.length, 0);
  await assert.rejects(loadPull(preview, "src/absent"), /no supported/);
  routes.set(treeUrl, () => Response.json({ truncated: false, tree: [{ ...same, size: 4194305 }] }));
  await assert.rejects(loadPull(await previewPull(url), ""), /4 MiB/);
  const crowded = Array.from({ length: 301 }, (_, i) => entry("src/Item" + i + ".rs"));
  await assert.rejects(loadPull({ ...preview, baseFiles: crowded }, "src"), /300/);
  assert.ok(!calls.some(path => path.startsWith(raw)));
});

test("folder choices reflect both trees, exact limits and nested paths without extra fetches", async t => {
  const { routes, calls } = github(t);
  const max = 4 * 1024 * 1024;
  const numbered = (path: string, count: number) =>
    Array.from({ length: count }, (_, i) => entry(path + "/" + i + ".sol"));
  const atLimit = { ...entry("lib/math/One.sol"), size: max };
  const tooLarge = { ...entry("lib/math2/Two.sol"), size: max + 1 };
  const files = [
    entry("Top.sol"), atLimit, tooLarge, entry("src/One.sol"),
    ...numbered("good", 300), ...numbered("large", 301),
    entry("docs/Guide.txt"), { ...entry("lib/math/Link.sol"), mode: "120000" }
  ];
  const previous = [
    entry("deleted/Old.sol"), { ...atLimit, size: max + 1 },
    ...numbered("src", 301), ...numbered("good", 300)
  ];
  routes.set(treeUrl, () => Response.json({ truncated: false, tree: files }));
  routes.set(api + "/git/trees/" + mergeBase + "?recursive=1",
    () => Response.json({ truncated: false, tree: previous }));
  const preview = await previewPull(url);
  assert.equal(calls.length, 4);
  assert.deepEqual(preview.roots, ["", "good", "large", "lib", "lib/math", "lib/math2", "src"]);
  assert.equal(preview.labels[""], "Entire repository · 605 files · 603 in base · Over limit");
  assert.equal(preview.labels.src, "src · 1 file · 301 in base · Over limit");
  assert.equal(preview.labels["lib"], "lib · 2 files · 1 in base · Over limit");
  assert.equal(preview.labels["lib/math"], "lib/math · 1 file · Over limit");
  assert.equal(preview.labels["lib/math2"], "lib/math2 · 1 file · 0 in base · Over limit");
  assert.equal(preview.labels.good, "good · 300 files");
  for (const path of preview.roots) {
    assert.equal(preview.labels[path].includes("Over limit"), !!scopePull(preview, path).error, path);
  }
  routes.set(treeUrl, () => Response.json({ truncated: false, tree: [atLimit] }));
  routes.set(api + "/git/trees/" + mergeBase + "?recursive=1",
    () => Response.json({ truncated: false, tree: [atLimit] }));
  assert.equal((await previewPull(url)).labels["lib/math"], "lib/math · 1 file");
});

test("a late change to either commit prevents a stale save", async t => {
  const { routes } = github(t);
  const preview = await previewPull(url);
  for (const side of ["base", "head"] as const) {
    routes.set(pullUrl, () => Response.json({ ...pr, [side]: { ...pr[side], sha: "e".repeat(40) } }));
    await assert.rejects(loadPull(preview, "src"), /changed during import/);
  }
});

test("a blob mismatch, bad UTF-8 or cancellation rejects the entire import", async t => {
  const { routes } = github(t);
  const preview = await previewPull(url);
  routes.set(headUrl, () => new Response(source.replace("Display", "Changed")));
  await assert.rejects(loadPull(preview, "src"), /different blob/);
  routes.set(headUrl, () => new Response("short"));
  await assert.rejects(loadPull(preview, "src"), /byte count/);
  const bad = Uint8Array.of(255);
  const sha = createHash("sha1").update("blob 1\0").update(bad).digest("hex");
  routes.set(headUrl, () => new Response(bad));
  await assert.rejects(loadPull({ ...preview, baseFiles: [], headFiles: [{ ...same, size: 1, sha }] }, "src"), /UTF-8/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(loadPull(preview, "src", controller.signal), { name: "AbortError" });
});
