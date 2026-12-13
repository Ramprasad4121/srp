import assert from "node:assert/strict";
import test from "node:test";
import { prepareRevision, readSources } from "../../web/public/workspace/reviews.js";
import { validateAudit, validateReceipt } from "../../web/public/workspace/records.js";
import { sampleAudits } from "../../web/public/workspace/examples.js";
import { readFileSync } from "node:fs";

test("portable workspace examples and a real verification run match the import formats", () => {
  const examples = sampleAudits();
  assert.ok(examples.length > 0);
  for (const example of examples) assert.equal(validateAudit(example).name, example.name);
  const file = new URL("../../web/public/workspace/example.json", import.meta.url);
  const receipt = validateReceipt(JSON.parse(readFileSync(file, "utf8")));
  assert.deepEqual(receipt.checks.map(check => check.method), ["smt", "exhaustive"]);
});

test("only identical files at the same path retain their review marks", () => {
  const old = ["A.sol", "B.sol", "C.sol"].map(path => ({ path, source: "v1", reviewed: true, note: path }));
  const next = prepareRevision({ files: old }, [
    { path: "B.sol", source: "v2" }, { path: "A.sol", source: "v1" }, { path: "D.sol", source: "v1" }
  ]);
  assert.deepEqual(next, {
    added: 1, removed: 1, changed: 1, unchanged: 1,
    files: [
      { path: "B.sol", source: "v2", reviewed: false, note: "B.sol" },
      old[0],
      { path: "D.sol", source: "v1", reviewed: false, note: "" }
    ]
  });
  next.files[1].note = "new";
  assert.equal(old[0].note, "A.sol");
  assert.equal(old[1].reviewed, true);
});

test("folder selection strips only the root and keeps source bytes including a BOM", async () => {
  const source = new File(["\uFEFFcontract A {}\r\n"], "A.sol");
  Object.defineProperty(source, "webkitRelativePath", { value: "checkout/src/A.sol" });
  const result = await readSources([new File(["text"], "README.md"), source]);
  assert.deepEqual(result, [{ path: "src/A.sol", source: "\uFEFFcontract A {}\r\n", reviewed: false, note: "" }]);
  await assert.rejects(readSources([new File([new Uint8Array([255])], "A.sol")]), /UTF-8/);
  await assert.rejects(readSources([]), /1 and 300/);
});
