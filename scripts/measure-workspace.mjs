// Synthetic, reproducible regression probe. No project data or external calls.
import {run} from "../apps/web/public/workspace/engine.js";
import {appendFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

const limit=4*1024*1024;
const files=Array.from({length:300},(_,i)=>({
  path:"accounting/"+i+".sol",source:"a".repeat(Math.floor(limit/300)+(i<limit%300?1:0)),note:"",reviewed:true
}));
const previous={schemaVersion:"srp.review/v2",name:"Probe",network:"Base",files,
  receipt:null,revision:"1234567",updatedAt:"2026-01-01T00:00:00.000Z"};
const next=structuredClone(previous);
next.files[0].source=next.files[0].source.replace("a","b");
next.revision="1234568";
const sample=()=>{
  const t=performance.now();
  const review=run("advance",{previous,next});
  const elapsed=performance.now()-t;
  assert.equal(review.files.filter(f=>f.inherited).length,299);
  assert.equal(review.files.filter(f=>!f.reviewed).length,1);
  return elapsed;
};
sample();
const times=Array.from({length:20},sample).sort((a,b)=>a-b);
const digest=createHash("sha256").update(readFileSync(new URL("../apps/web/public/workspace/srp.wasm",import.meta.url))).digest("hex");
const markdown=[
  "### Browser engine regression probe",
  "Synthetic 300-file, 4 MiB snapshot with one edited file. 299 marks carried in all 20 warm runs.",
  "WASM via Node "+process.version+" on "+process.platform+" "+process.arch+". This excludes DOM and disk access.",
  "Median "+Math.round((times[9]+times[10])/2)+" ms. Slowest "+Math.ceil(times.at(-1))+" ms.",
  "Binary SHA-256 `"+digest+"`."
].join("\n\n")+"\n";
console.log(markdown);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,markdown);
