import assert from "node:assert/strict";
import test from "node:test";
import { run } from "../../web/public/workspace/engine.js";
import { historyOf, encodeHistory, decodeHistory } from "../../web/public/workspace/history.js";
import { sampleAudits } from "../../web/public/workspace/examples.js";

test("history carries review data without browser identifiers and validates each link",()=>{
  const original=sampleAudits()[0];
  const next={...run("advance",{previous:original,next:{...original,revision:"abc1111"}}),
    id:"second",parentId:original.id,version:2};
  const file=encodeHistory(historyOf(next,[next,original]));
  assert.doesNotMatch(file,/parentId|sample-0|"version"|second/);
  const portable=decodeHistory(JSON.parse(file));
  assert.equal(portable.length,2);
  assert.equal(portable[0].schemaVersion,"srp.review/v2");
  assert.equal(portable[1].prior.snapshot,run("snapshot",original));
  const altered=JSON.parse(file);
  altered.reviews[0].files[0].source="// different";
  assert.throws(()=>decodeHistory(altered),/links/);
  assert.throws(()=>historyOf(next,[{...next,id:original.id}]),/cycle/);
  assert.equal(historyOf(next,[next]).length,1);
});

test("future formats and partial chains cannot be restored as current data",()=>{
  for(const reviews of [[],[{}],[{...sampleAudits()[0],schemaVersion:"srp.review/v3"}],sampleAudits()])
    assert.throws(()=>decodeHistory({schemaVersion:"srp.history/v1",reviews}));
});
