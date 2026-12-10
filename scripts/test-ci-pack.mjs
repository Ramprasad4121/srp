import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { toSarif } from "../packages/core/src/export.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const name = "security-reasoning-protocol-ci";
const tarball = join(root, "dist", "ci-release", `${name}-${version}.tgz`);
assert.ok(existsSync(tarball), `Run npm run pack:ci first; missing ${tarball}`);

const project = mkdtempSync(join(tmpdir(), "srp-ci-pack-"));
const bin = join(project, "node_modules", ".bin", "srp-ci");

function run(command, args, expectedCode = 0, input) {
  const result = spawnSync(command, args, { cwd: project, encoding: "utf8", timeout: 30_000, input });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedCode, `${command} ${args.join(" ")}\n${result.stdout}${result.stderr}`);
  return result;
}

function sarif(results, rules = []) {
  return JSON.stringify({
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "Example scanner", rules } },
      results: results.map((result) => ({ message: { text: "Example result" }, ...result }))
    }]
  });
}

try {
  writeFileSync(join(project, "package.json"), '{"private":true}\n');
  run("npm", ["install", "--offline", "--cache", join(project, ".npm-cache"), "--no-audit", "--no-fund", "--ignore-scripts", tarball]);
  const installed = join(project, "node_modules", name);
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.dependencies ?? {}, {});
  assert.equal(existsSync(join(installed, "packages", "core", "src", "discovery.js")), false);
  assert.equal(existsSync(join(installed, "packages", "core", "src", "poc.js")), false);
  assert.equal(run(bin, ["--version"]).stdout.trim(), version);

  const defaultPath = join(project, "srp.sarif");
  writeFileSync(defaultPath, sarif([]));
  assert.match(run(bin, ["check"]).stdout, /^[^\r\n]+\r?\n?$/);

  writeFileSync(join(project, "levels.sarif"), sarif([{ level: "note" }, { level: "warning" }]));
  run(bin, ["check", "levels.sarif"]);
  run(bin, ["check", "levels.sarif", "--fail-on", "medium"], 1);
  const multipleRuns = JSON.parse(sarif([{ level: "warning" }]));
  multipleRuns.runs.push(...JSON.parse(sarif([{ level: "error" }])).runs);
  run(bin, ["check", "-"], 1, JSON.stringify(multipleRuns));

  const ruleId = "example-rule";
  const rule = { id: ruleId, properties: { "security-severity": "7.0" } };
  writeFileSync(defaultPath, sarif([{ ruleId, level: "note" }], [rule]));
  run(bin, ["check"], 1);
  run(bin, ["check", "--fail-on", "critical"]);
  const resultScore = sarif([{ ruleId, properties: { "security-severity": "9.0" } }], [rule]);
  run(bin, ["check", "-", "--fail-on", "critical"], 1, resultScore);
  run(bin, ["check", "-", "--fail-on", "none"], 0, resultScore);

  const srpFinding = { id: "finding", title: "Example result", detector: "evm-tx-origin-auth", severity: "high", status: "candidate", confidence: 0.7, remediation: "Review authorization", evidence: [] };
  const overridden = JSON.stringify(toSarif({ findings: [{ ...srpFinding, proposedSeverity: "low" }] }));
  run(bin, ["check", "-"], 0, overridden);
  run(bin, ["check", "-", "--fail-on", "low"], 1, overridden);

  const extension = JSON.parse(sarif([{ rule: { index: 0, toolComponent: { index: 0 } } }]));
  extension.runs[0].tool.extensions = [{ name: "Rule pack", rules: [{ id: ruleId, defaultConfiguration: { level: "error" } }] }];
  run(bin, ["check", "-"], 1, JSON.stringify(extension));
  const external = JSON.parse(sarif([]));
  external.runs[0].externalPropertyFileReferences = { results: [{ location: { uri: "external-results.sarif" } }] };
  assert.match(run(bin, ["check", "-"], 2, JSON.stringify(external)).stderr, /external gate data/);

  const noteRule = { id: ruleId, defaultConfiguration: { level: "note" } };
  writeFileSync(defaultPath, sarif([{ ruleId }], [noteRule]));
  run(bin, ["check", "--fail-on", "medium"]);
  run(bin, ["check", "--fail-on", "low"], 1);
  writeFileSync(defaultPath, sarif([{}]));
  run(bin, ["check", "--fail-on", "medium"], 1);

  writeFileSync(defaultPath, sarif([
    { level: "error", suppressions: [{ kind: "external", status: "accepted" }] },
    { kind: "review", level: "none", properties: { "security-severity": "10.0" } }
  ]));
  run(bin, ["check"]);
  writeFileSync(defaultPath, sarif([{ level: "error", suppressions: [{ kind: "external", status: "underReview" }] }]));
  run(bin, ["check"], 1);

  assert.match(run(bin, ["check", "--fail-on", "invalid"], 2).stderr, /fail-on/);
  assert.match(run(bin, ["check", "missing.sarif"], 2).stderr, /missing\.sarif/);
  assert.match(run(bin, ["check", "-"], 2, "{").stderr, /JSON|SARIF/i);
  assert.match(run(bin, ["check", "-"], 2, '{"version":"1.0.0","runs":[]}').stderr, /2\.1\.0|SARIF/i);
  const failedScan = JSON.parse(sarif([]));
  failedScan.runs[0].invocations = [{ executionSuccessful: false }];
  assert.match(run(bin, ["check", "-", "--fail-on", "none"], 2, JSON.stringify(failedScan)).stderr, /failed scanner invocation/);
  console.log("SRP CI tarball installs offline and passes SARIF checks");
} finally {
  rmSync(project, { recursive: true, force: true });
}
