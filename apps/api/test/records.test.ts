import assert from "node:assert/strict";
import test from "node:test";
import { auditMarkdown, auditStatus, validateAudit, validateReceipt } from "../../web/public/workspace/records.js";

const date = "2026-01-01T00:00:00.000Z";
const check = {
  id: "rounding", title: "Rounding", method: "smt", scope: "Integer division",
  status: "passed", assumptions: ["Nonzero denominator"], cases: null, engine: "Z3",
  digest: "a".repeat(64), detail: "Property holds."
};
const receipt = {
  schemaVersion: "srp.verification/v1", generatedAt: date, revision: null, status: "passed", checks: [check]
};
const source = { path: "contracts/Price.sol", source: "contract Price {}", note: "", reviewed: false };
const audit = {
  schemaVersion: "srp.review/v1", name: "Price review", network: "Base", revision: "beef123", updatedAt: date,
  files: [source], receipt
};

test("portable files round trip without local keys or unrecognized fields", () => {
  const record = {
    ...audit, id: "local-only", name: " Price review  ", revision: "BEEF123",
    updatedAt: "2026-01-01T01:00:00+01:00", files: [{ ...source, extra: 1 }],
    receipt: { ...receipt, checks: [{ ...check, extra: 2 }] }
  };
  const normalized = validateAudit(record);
  assert.deepEqual(normalized, audit);
  assert.deepEqual(validateAudit(JSON.parse(JSON.stringify(normalized))), audit);
  assert.equal(record.id, "local-only");
  assert.equal(record.files[0].extra, 1);
});

test("review status tracks human decisions independently of proofs", () => {
  const noted = { ...source, note: "Discuss denomination." };
  const reviewed = { ...source, reviewed: true };
  assert.equal(auditStatus(audit), "Draft");
  assert.equal(auditStatus({ files: [{ ...source, note: "  " }] }), "Draft");
  assert.equal(auditStatus({ files: [noted] }), "In review");
  assert.equal(auditStatus({ files: [reviewed, source] }), "In review");
  assert.equal(auditStatus({ files: [reviewed] }), "Completed");
});

test("source limits count UTF-8 bytes across files", () => {
  const file = { ...source, source: "é".repeat(2 * 1024 * 1024) };
  assert.equal(validateAudit({ ...audit, files: [file] }).files.length, 1);
  assert.throws(() => validateAudit({ ...audit, files: [file, { ...source, path: "other.rs" }] }), /4 MiB/);
  const files = Array.from({ length: 300 }, (_, i) => ({ ...source, path: `dir/${i}.sol` }));
  assert.equal(validateAudit({ ...audit, files }).files.length, 300);
  assert.throws(() => validateAudit({ ...audit, files: [...files, source] }), /300/);
});

test("review imports require supported relative paths, valid metadata and human review fields", () => {
  for (const path of ["/file.sol", "../file.sol", "a/../b.sol", "a//b.sol", "C:/a.sol", "a\\b.sol", "file.txt", "file\n.sol"]) {
    assert.throws(() => validateAudit({ ...audit, files: [{ ...source, path }] }), /path|Unsupported/);
  }
  assert.throws(() => validateAudit({ ...audit, files: [source, source] }), /Duplicate/);
  for (const change of [
    { name: " " }, { name: "x".repeat(91) }, { revision: "head" }, { network: "unknown" },
    { schemaVersion: "srp.review/v3" }, { updatedAt: "2025-02-29T10:02:22Z" }, { files: [] },
    { files: [{ ...source, source: 3 }] }, { files: [{ ...source, reviewed: "false" }] },
    { files: [{ ...source, note: "x".repeat(8001) }] }, { receipt: {} }
  ]) assert.throws(() => validateAudit({ ...audit, ...change }));
});

test("incomplete and failed receipts retain their outcomes and take priority over passed checks", () => {
  const incomplete = { ...check, id: "gate", method: "exhaustive", status: "incomplete" };
  const failed = { ...check, id: "cost", status: "failed" };
  const checks = [check, incomplete];
  assert.throws(() => validateReceipt({ ...receipt, checks }), /disagrees/);
  assert.equal(validateReceipt({ ...receipt, checks, status: "incomplete" }).status, "incomplete");
  assert.equal(validateReceipt({ ...receipt, checks: [...checks, failed], status: "failed" }).status, "failed");
});

test("receipt imports reject malformed and vacuous checks", () => {
  const exhaustive = { ...check, method: "exhaustive", cases: 42 };
  assert.equal(validateReceipt({ ...receipt, checks: [exhaustive] }).checks[0].cases, 42);
  for (const checks of [
    [], [check, check], [null], [{ ...check, digest: "012abc" }], [{ ...check, method: "demo" }],
    [{ ...check, assumptions: "none" }], [{ ...check, status: "missing" }], [{ ...check, cases: -1 }],
    [{ ...exhaustive, cases: 0 }], [{ ...exhaustive, cases: null }]
  ]) assert.throws(() => validateReceipt({ ...receipt, checks }));
});

test("Markdown includes reviewer notes, receipt scope and provenance without source text or active markup", () => {
  const notes = 'See [doc](ref)\n# heading\n<img src="example">\n```';
  const report = auditMarkdown({ ...audit, name: "Price\n# extra", files: [{ ...source, note: notes, reviewed: true }] });
  assert.match(report, /1 of 1 files marked reviewed/);
  assert.match(report, /unsigned receipt reports \*\*passed\*\*/);
  assert.match(report, /Scope: Integer division/);
  assert.match(report, /Assumption: Nonzero denominator/);
  assert.ok(report.includes(check.digest));
  assert.ok(report.includes("See \\[doc\\](ref)"));
  assert.ok(report.includes("&lt;img"));
  assert.doesNotMatch(report, /contract Price|\n# extra|\n# heading|<img|```/);
  assert.match(auditMarkdown({ ...audit, receipt: null }), /No receipt attached/);
});

test("bounded receipts can be displayed and reimported", () => {
  const checks = Array.from({ length: 501 }, (_, i) => ({ ...check, id: String(i) }));
  assert.throws(() => validateReceipt({ ...receipt, checks }), /500 checks/);
  const assumptions = Array(300).fill("x".repeat(7500));
  assert.throws(() => validateReceipt({ ...receipt, checks: [{ ...check, assumptions }] }), /2 MiB/);
});
