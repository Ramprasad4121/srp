import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { proveFeeSplit, summarize } from "./verify.mjs";
import { GateMismatch, verifyGate } from "./sarif-gate.mjs";

const source = readFileSync(new URL("./fee-split.smt2", import.meta.url), "utf8");
const runner = fileURLToPath(new URL("./verify.mjs", import.meta.url));

test("the reference split proves the property and a one-unit discrepancy fails it", () => {
  assert.ok(source.includes(((1n << 256n) - 1n).toString()));
  const proof = proveFeeSplit(source);
  assert.equal(proof.status, "passed", proof.detail);
  const wrongPayout = source.replace("(- amount fee)", "(+ 1 (- amount fee))");
  const mismatch = proveFeeSplit(wrongPayout);
  assert.equal(mismatch.status, "failed");
  assert.match(mismatch.detail, /\(amount \d+\)/);
});

test("empty domains, incomplete results and solver errors cannot pass", () => {
  const empty = source.replace("(assert (fits amount))", "(assert false)");
  assert.equal(proveFeeSplit(empty).status, "incomplete");
  assert.equal(proveFeeSplit("(check-sat)").status, "incomplete");
  assert.equal(proveFeeSplit("(invalid-command)").status, "incomplete");
});

test("the finite checker identifies a mismatch with its input", () => {
  assert.throws(
    () => verifyGate(() => ({ active: 0, suppressed: 0, blocking: 0 })),
    error => error instanceof GateMismatch && error.message.includes('Case 1: {"threshold":0,"report":')
  );
});

test("a failed check takes precedence, and a missing check cannot pass", () => {
  const passed = { status: "passed" };
  const failed = { status: "failed" };
  const incomplete = { status: "incomplete" };
  assert.equal(summarize([passed, passed]), "passed");
  assert.equal(summarize([passed]), "incomplete");
  assert.equal(summarize([passed, incomplete]), "incomplete");
  assert.equal(summarize([failed, incomplete]), "failed");
});

test("with no solver, the CLI still counts every gate case and emits an incomplete receipt", t => {
  const temp = mkdtempSync(join(tmpdir(), "srp-verification-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const output = join(temp, "receipt.json");
  const result = spawnSync(process.execPath, [runner, "--out", output], {
    cwd: temp,
    env: { ...process.env, PATH: temp },
    encoding: "utf8",
  });
  assert.equal(result.status, 2, result.stderr);
  const receipt = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(receipt.schemaVersion, "srp.verification/v1");
  assert.equal(receipt.revision, null);
  assert.equal(receipt.status, "incomplete");
  assert.deepEqual(receipt.checks.map(check => [check.id, check.status, check.cases]), [
    ["fee-split", "incomplete", null],
    ["sarif-gate", "passed", 3_150_001],
  ]);
  for (const check of receipt.checks) assert.match(check.digest, /^[a-f0-9]{64}$/);
});
