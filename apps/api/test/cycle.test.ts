import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { run } from "../../web/public/workspace/engine.js";
import { sampleAudits } from "../../web/public/workspace/examples.js";
import {
  auditStatus, independentReview, compareRecord, reviewRecord, validateAudit, validateReceipt
} from "../../web/public/workspace/records.js";

test("an independent review starts clean and sends back only the decision record", () => {
  const audit = sampleAudits()[0];
  audit.receipt = JSON.parse(readFileSync(new URL("../../web/public/workspace/example.json", import.meta.url), "utf8"));
  const clean = independentReview(audit, " Kim ");
  assert.equal(clean.reviewer, "Kim");
  assert.equal(clean.receipt, null);
  assert.equal(auditStatus(clean), "Draft");
  assert.equal(auditStatus(audit), "In review");
  assert.throws(() => independentReview(audit, " "), /reviewer name/);
  assert.equal(clean.files[0].source, audit.files[0].source);
  assert.equal(clean.files[0].note, "");
  const record = reviewRecord(clean);
  assert.deepEqual(Object.keys(record).sort(), ["files", "network", "reviewer", "revision", "schemaVersion", "snapshot", "updatedAt"]);
  assert.deepEqual(record.files[0], {
    path: audit.files[0].path,
    sha256: createHash("sha256").update(audit.files[0].source).digest("hex"),
    reviewed: false
  });
  assert.equal(compareRecord(audit, record).unread.length, audit.files.length);
  for (const file of record.files) file.reviewed = true;
  record.files.reverse();
  assert.equal(compareRecord(audit, record).complete, true);
  assert.equal(compareRecord(audit, { ...record, network: "Base" }).matches, false);
  assert.equal(compareRecord(audit, { ...record, revision: "1234567" }).matches, false);
  record.files[0].sha256 = "0".repeat(64);
  assert.deepEqual(compareRecord(audit, record).changed, [record.files[0].path]);
  const oldPath = record.files[0].path;
  record.files[0].path = "other.sol";
  const result = compareRecord(audit, record);
  assert.deepEqual(result.extra, ["other.sol"]);
  assert.deepEqual(result.missing, [oldPath]);
  assert.equal(result.complete, false);
  assert.throws(() => compareRecord(audit, clean), /review record/);
});

test("imported review fields cannot inject provider settings into an export", () => {
  const audit = sampleAudits()[0];
  const settings = { model: "private-model", apiKey: "fake-only-for-test" };
  Object.assign(audit, settings);
  Object.assign(audit.files[0], settings);
  assert.doesNotMatch(JSON.stringify(validateAudit(audit)), /private-model|fake-only-for-test/);
});

test("the browser binary executes both reference checks and yields a portable receipt", () => {
  const time = "2026-01-01T00:00:00.000Z";
  const receipt = validateReceipt(run("verify", time));
  assert.equal(receipt.generatedAt, time);
  assert.equal(receipt.revision, null);
  assert.equal(receipt.status, "passed");
  assert.deepEqual(receipt.checks.map(({ id, cases }) => [id, cases]), [
    ["fee-residue", 100_010_000], ["sarif-gate", 3_150_001]
  ]);
  assert.notEqual(receipt.checks[0].digest, receipt.checks[1].digest);
  assert.deepEqual(validateAudit({ ...sampleAudits()[0], receipt }).receipt, receipt);
});

test("browser counts a local SARIF file at the chosen threshold", () => {
  const report = { version: "2.1.0", runs: [{
    tool: { driver: { name: "Review" } },
    results: [{ level: "warning" }, { suppressions: [{ status: "accepted" }] }]
  }] };
  for (const [threshold, blocking] of [[2, 1], [3, 0], [5, 0]]) {
    const counts = run("sarif", { report, threshold });
    assert.equal(counts.active, 1);
    assert.equal(counts.suppressed, 1);
    assert.equal(counts.blocking, blocking);
  }
  assert.throws(() => run("sarif", { report, threshold: -1 }), /threshold/);
});
