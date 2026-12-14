import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { run } from "../../web/public/workspace/engine.js";

const fee = {
  template: "fee", unit: "wei", rounding: "down",
  amountMin: "10003", amountMax: "10102", rateMin: "250", rateMax: "250",
  minimumPayout: "9753"
};
const vesting = {
  template: "vesting", unit: "units", rounding: "down",
  allocation: "10003", periods: "12", cliff: "3", releaseCap: "2500"
};
const snapshot = "f".repeat(64);

test("the WASM model fully evaluates the declared domain, including failing cases", () => {
  const lower = run("spec", { input: fee, snapshot });
  assert.equal(lower.status, "passed");
  assert.equal(lower.cases, 100);
  assert.equal(lower.expected, lower.cases);
  assert.match(lower.detail, /fee 250 and payout 9753/);
  const higher = run("spec", { input: { ...fee, rounding: "up" }, snapshot });
  assert.equal(higher.status, "failed");
  assert.equal(higher.failed, 1);
  assert.equal(higher.cases, lower.cases);
  assert.match(higher.detail, /fee 251 and payout 9752/);
  assert.notEqual(higher.digest, lower.digest);
  assert.deepEqual(run("spec", { replay: higher }), higher);
});

test("the model digest excludes snapshot linkage and replay checks the full record", () => {
  const result = run("spec", { input: fee, snapshot });
  const standalone = run("spec", { input: fee });
  const hash = createHash("sha256").update(JSON.stringify({
    input: result.input, property: result.property
  })).digest("hex");
  assert.equal(result.digest, hash);
  assert.equal(standalone.digest, result.digest);
  assert.equal(standalone.snapshot, null);
  assert.notEqual(result.recordDigest, standalone.recordDigest);
  assert.deepEqual(run("spec", { replay: JSON.parse(JSON.stringify(result)) }), result);
  for (const patch of [
    { snapshot: null }, { digest: "0".repeat(64) }, { status: "failed" }, { cases: 0 },
    { expected: 1 }, { detail: "altered" }, { extra: true },
    { input: { ...fee, amountMin: "10004" } }
  ]) {
    assert.throws(() => run("spec", { replay: { ...result, ...patch } }), /does not match/);
  }
  assert.throws(() => run("spec", { replay: null }), /receipt/);
});

test("ambiguous, empty and unsupported domains never produce a passing receipt", () => {
  for (const patch of [
    { amountMax: "3" }, { amountMax: "18446744073709551616" }, { amountMax: "100000" },
    { amountMin: 1 }, { amountMin: "-0" }, { rateMax: "10001" }, { rateMin: "250.0" },
    { unit: "" }, { unit: "<x>" }, { rounding: "nearest" }, { extra: true },
    { rateMin: "1e2" }, { rateMin: "001" }, { rateMin: "1000" }
  ]) {
    assert.throws(() => run("spec", { input: { ...fee, ...patch } }));
  }
  assert.throws(() => run("spec", { input: fee, snapshot: "abc" }), /snapshot/);
  const max = "18446744073709551615";
  const exact = run("spec", { input: {
    ...fee, amountMin: max, amountMax: max, rateMin: "0", rateMax: "10000", minimumPayout: "0"
  } });
  assert.equal(exact.cases, 10001);
  assert.equal(exact.status, "passed");
  assert.match(exact.detail, /payout 18446744073709551615/);
});

test("vesting evaluates the cliff catch-up and last release against the stated cap", () => {
  const result = run("spec", { input: vesting });
  assert.equal(result.status, "passed");
  assert.equal(result.cases, 13);
  assert.match(result.detail, /Peak release 2500/);
  const changed = run("spec", { input: { ...vesting, cliff: "12" } });
  assert.equal(changed.status, "failed");
  assert.equal(changed.failed, 1);
  assert.match(changed.detail, /Period 12 releases 10003/);
  for (const periods of ["0", "2", "50000"]) {
    assert.throws(() => run("spec", { input: { ...vesting, periods } }));
  }
});

test("only the same snapshot can retain an accounting receipt", () => {
  const review = {schemaVersion:"srp.review/v2", name:"Accounting", network:"Base",
    revision:"abc1234", updatedAt:"2026-01-01T00:00:00.000Z", receipt:null,
    files:[{path:"Balance.sol",source:"// Units",note:"",reviewed:false}]};
  const spec = run("spec",{input:fee,snapshot:run("snapshot",review)});
  const stored = run("audit",{...review,spec});
  assert.deepEqual(stored.spec,spec);
  assert.throws(()=>run("audit",{...stored,revision:"abc1235"}),/another snapshot/);
  assert.equal(run("independent",{audit:stored,reviewer:"Lee",date:review.updatedAt}).spec,undefined);
  assert.match(run("markdown",stored),/Bounded accounting model/);
});
