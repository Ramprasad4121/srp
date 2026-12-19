// End-to-end test using a disposable bare remote. Never contact the project remote.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const fixtures = ["examples.js", "example.json"];

test("re-export clears retired fixtures and preserves unrelated files", t => {
  const dir = mkdtempSync(join(tmpdir(), "srp-export-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const build = () => execFileSync(process.execPath, ["scripts/export-workspace.mjs", dir]);
  const workspace = join(dir, "workspace");
  build();
  for (const file of fixtures) {
    assert.equal(existsSync(join(workspace, file)), false, file);
    writeFileSync(join(workspace, file), "retired fixture");
  }
  const custom = join(workspace, "custom.json");
  writeFileSync(custom, "{}");
  build();
  for (const file of fixtures) assert.equal(existsSync(join(workspace, file)), false, file);
  assert.equal(readFileSync(custom, "utf8"), "{}");
});

test("only a tested main tip advances the R12 Labs channel and keeps previous files", t => {
  const dir = mkdtempSync(join(tmpdir(), "srp-publish-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = join(dir, "remote.git");
  const repo = join(dir, "checkout");
  const target = "r12labs-workspace";
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe", maxBuffer: 5 * 1024 * 1024 }).trim();
  const remote = (...args) => git("--git-dir=" + origin, ...args);
  const run = (command, args, env = {}) => execFileSync(command, args,
    { cwd: repo, encoding: "utf8", env: { ...process.env, ...env }, stdio: "pipe" }).trim();

  execFileSync("git", ["init", "--quiet", "--initial-branch=main", repo]);
  git("init", "--quiet", "--initial-branch=main", "--bare", origin);
  git("remote", "add", "origin", origin);
  git("config", "user.name", "Publisher test");
  git("config", "user.email", "test@example.org");
  for (const file of ["LICENSE", "apps/web/public/workspace", "apps/web/public/index.html",
    "scripts/package-workspace.mjs", "scripts/export-workspace.mjs", "scripts/publish-workspace.sh"]) {
    cpSync(file, join(repo, file), { recursive: true });
  }
  function prepare(label) {
    git("add", ".");
    git("commit", "-m", label);
    const commit = git("rev-parse", "HEAD");
    run(process.execPath, ["scripts/export-workspace.mjs", join(dir, "public")]);
    const digest = run(process.execPath, ["scripts/package-workspace.mjs",
      join(dir, "public"), join(dir, "channel"), commit]);
    return { GITHUB_SHA: commit, GITHUB_REF: "refs/heads/main", TESTED_DIGEST: digest };
  }
  const publish = env => run("bash", ["scripts/publish-workspace.sh"], env);
  const latest = () => JSON.parse(remote("show", target + ":latest.json"));
  const first = prepare("First");
  git("push", "origin", "main");
  assert.throws(() => publish({ ...first, GITHUB_REF: "refs/heads/test" }));
  assert.throws(() => publish({ ...first, TESTED_DIGEST: "wrong" }), /differs/);
  assert.equal(remote("branch", "--list", target), "");
  publish(first);
  const original = latest();
  assert.deepEqual(original, { schema: 1, commit: first.GITHUB_SHA, digest: first.TESTED_DIGEST });
  assert.match(publish(first), /Already published/);

  appendFileSync(join(repo, "apps/web/public/workspace/main.js"), "\n// changed");
  const next = prepare("Next");
  assert.match(publish(next), /Skipping superseded/);
  assert.deepEqual(latest(), original);
  git("push", "origin", "main");
  publish(next);
  assert.equal(remote("rev-parse", "main"), next.GITHUB_SHA);
  assert.equal(latest().previous, original.digest);
  assert.equal(latest().digest, next.TESTED_DIGEST);
  const old = remote("show", target + ":releases/" + original.digest + ".json");
  assert.equal(createHash("sha256").update(old).digest("hex"), original.digest);
  const { files } = JSON.parse(old);
  for (const path of ["index.html", "LICENSE", "workspace/srp.wasm", "workspace/main.js"]) {
    assert.deepEqual(Buffer.from(files[path], "base64"), readFileSync(
      path === "workspace/main.js" ? "apps/web/public/" + path : join(dir, "public", path)));
  }
  assert.equal(git("status", "--porcelain"), "");
  for (const file of fixtures) assert.equal(Object.hasOwn(files, "workspace/" + file), false, file);
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith(".js")) assert.doesNotMatch(Buffer.from(bytes, "base64").toString(),
      /examples\.js|example\.json|sampleAudits|Meridian Vault|Review examples/, path);
  }
  const entry = join(dir, "public/index.html");
  const html = readFileSync(entry, "utf8");
  const pack = () => run(process.execPath, ["scripts/package-workspace.mjs",
    join(dir, "public"), join(dir, "channel"), next.GITHUB_SHA]);
  writeFileSync(entry, html.replace("./workspace/main.js", "./other.js"));
  assert.throws(pack, /bootstrap/);
  writeFileSync(entry, html.replace("workspace/style.css", "/workspace/style.css"));
  assert.throws(pack, /unpinned/);
  writeFileSync(entry, html);
  writeFileSync(join(dir, "public/workspace/main.js"), Buffer.alloc(4 * 1024 * 1024));
  assert.throws(pack, /exceeds/);
});
