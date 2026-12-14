import {test} from "node:test";
import assert from "node:assert/strict";
import {sampleAudits} from "../../web/public/workspace/examples.js";
import {reportHtml} from "../../web/public/workspace/report.js";
import {independentReview,reviewRecord,validateAudit,auditMarkdown} from "../../web/public/workspace/records.js";
test("returned marks stay separate and match exact snapshots only",()=>{
  const a=sampleAudits()[0];
  const copy=independentReview(a,"Independent");
  const returned={...reviewRecord(copy),extra:"private"};
  returned.files.reverse();
  const review=validateAudit({...a,returned});
  assert.deepEqual(review.returned,reviewRecord(copy));
  assert.equal(review.files[0].reviewed,true);
  assert.doesNotMatch(JSON.stringify(independentReview(review,"Next")),/Independent/);
  assert.throws(()=>validateAudit({...a,revision:"7654321",returned}),/different snapshot/);
  assert.match(auditMarkdown(review),/Independent marked 0/);
  assert.match(reportHtml(review),/Independent marked 0/);
});
test("report is static and private fields require opting in",()=>{
  const a=sampleAudits()[0];
  a.files[0].note="<script>private note</script>";
  a.files[0].source="internal source";
  assert.doesNotMatch(reportHtml(a),/internal source|private note/);
  const html=reportHtml(a,{notes:true});
  assert.match(html,/&lt;script&gt;private note/);
  assert.doesNotMatch(html,/<script|internal source/);
});
