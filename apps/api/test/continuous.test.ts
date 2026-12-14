import {test} from "node:test";
import assert from "node:assert/strict";
import { run } from "../../web/public/workspace/engine.js";
import { compareRecord, reviewRecord, independentReview, unchangedPull, validateAudit } from "../../web/public/workspace/records.js";

const audit = {
  schemaVersion:"srp.review/v2", name:"Units", network:"Base", revision:"123abcd", build:"stable",
  updatedAt:"2026-12-13T00:00:00.000Z",receipt:null,
  files:Array.from({length:8},(_,i)=>({path:i+".sol",source:"// file "+i+"\n// units\n// end\n",reviewed:true,note:"private"}))
};
const next = {...audit,revision:"123abce",files:audit.files.slice(0,7).map((file,i)=>({...file,source:(i<2?"// edit\n":"")+file.source})).concat([{path:"new.sol",source:"// new",reviewed:false,note:""}])};
const digest=(value)=>run("snapshot",value);

test("snapshot identity and decisions across three revisions",()=>{
  assert.equal(digest(audit),digest({...audit,files:audit.files.slice().reverse(),reviewer:"Reader"}));
  const b=run("advance",{previous:audit,next});
  assert.equal(b.files.filter(f=>f.inherited===digest(audit)).length,5);
  assert.equal(b.files.filter(f=>!f.reviewed).length,3);
  assert.deepEqual(b.prior.removed,[{path:"7.sol",acknowledged:false}]);
  const c=run("advance",{previous:b,next:{...next,revision:"123abcf"}});
  assert.equal(compareRecord(c,reviewRecord(b)).matches,false);
  assert.equal(c.files[3].inherited,digest(audit));
  for (const changes of [{build:"preview"},{network:"Ethereum"},{name:"Another"}]){
    const other=run("advance",{previous:audit,next:{...next,...changes}});
    assert.ok(other.files.every(f=>!f.reviewed&&!f.inherited&&!f.note));
    assert.equal(compareRecord(other,reviewRecord(b)).matches,false);
  }
  const older={...reviewRecord(b),schemaVersion:"srp.review-record/v1"};
  assert.equal(compareRecord(b,older).matches,false);
});

test("line comparisons explain changes and have a bounded fallback",()=>{
  assert.deepEqual(run("diff",{before:"first\nold\nlast",after:"first\nnew\nlast"}),[[1,1],[2,0],[0,2],[3,3]]);
  assert.deepEqual(run("diff",{before:"a",after:"a\n"}),[[1,0],[0,1]]);
  assert.equal(run("diff",{before:"a\n".repeat(1500),after:"b\n".repeat(1500)}),null);
});
test("GitHub scope is pinned, normalized and distinct from user-supplied labels",()=>{
  const revision="a".repeat(40);
  const origin={repository:"a/b",headRepository:"a/b",pr:123,root:"",excluded:4,head:revision,base:"b".repeat(40),mergeBase:"c".repeat(40)};
  const gh={...audit,origin,revision,baseFiles:[]};
  assert.notEqual(digest(gh),digest({...audit,revision}));
  assert.throws(()=>digest({...gh,revision:"d".repeat(40)}),/disagree/);
  assert.throws(()=>digest({...gh,origin:{...origin,root:"src"}}),/scope/);
  assert.deepEqual(validateAudit(gh).origin,origin);
});

function pullReview() {
  const revision = "a".repeat(40);
  const origin = {repository:"a/b", headRepository:"a/b", pr:42, root:"", excluded:1,
    head:revision, base:"b".repeat(40), mergeBase:"c".repeat(40)};
  const files = audit.files.map(file => ({...file, path:"src/"+file.path}));
  const baseFiles = ["", "// café\r\n"].map((source,i) => ({...files[i], source, reviewed:false, note:""}));
  return {...audit, files, revision, origin, baseFiles};
}

test("an unchanged GitHub refresh ignores decisions, timestamps and file order", () => {
  const stored = pullReview();
  const original = structuredClone(stored);
  const fresh = {...stored, updatedAt:"2026-12-14T00:00:00.000Z",
    files:stored.files.map(file => ({...file, reviewed:false, note:""})).reverse(),
    baseFiles:stored.baseFiles.slice().reverse()};
  assert.equal(unchangedPull(stored, fresh), true);
  assert.equal(unchangedPull({...stored, baseFiles:[]}, {...fresh, baseFiles:[]}), true);
  assert.deepEqual(stored, original);
  assert.equal(unchangedPull(undefined, fresh), false);
  assert.equal(unchangedPull(audit, audit), false);
});

test("GitHub refresh preserves changes to identity, label and comparison sources", () => {
  const stored = pullReview();
  const {origin, baseFiles, files} = stored;
  const [empty, text] = baseFiles;
  for (const change of [
    {name:"Renamed"}, {network:"Ethereum"}, {build:"other"},
    {files:[{...files[0], source:"// changed"}, ...files.slice(1)]},
    {baseFiles:undefined}, {baseFiles:[empty]}, {baseFiles:[{...empty, path:"src/other.sol"}, text]},
    {baseFiles:[empty, {...text, source:"// café\n"}]},
    {origin:{...origin, pr:43}}, {origin:{...origin, root:"src"}},
    {origin:{...origin, excluded:2}}, {origin:{...origin, base:"d".repeat(40)}},
    {origin:{...origin, mergeBase:"e".repeat(40)}},
    {origin:{...origin, head:"f".repeat(40)}, revision:"f".repeat(40)}
  ]) assert.equal(unchangedPull(stored, {...stored, ...change}), false);
  assert.equal(unchangedPull({...stored, baseFiles:undefined}, {...stored, baseFiles:[]}), false);
  assert.throws(() => unchangedPull(stored, {...stored, baseFiles:[empty, empty]}), /Duplicate/);
  assert.throws(() => unchangedPull(stored, {...stored, revision:"e".repeat(40)}), /disagree/);
});

test("portable questions require reviewer confirmation and reopen on change",()=>{
  const id="f".repeat(32);
  let a=structuredClone(audit);
  const act=(action,fields={})=>run("discussion",{audit:a,action,id,author:"Sam",snapshot:digest(a),at:a.updatedAt,...fields});
  a.threads=act("ask",{question:"Units?",owner:"Jo",path:"0.sol",start:2,end:2}).threads;
  const bundle=act("export",{ids:[id]});
  assert.doesNotMatch(JSON.stringify(bundle),/private|excerpt|file 0/);
  const clean=independentReview(a,"Jo");
  assert.ok(!clean.threads);
  assert.equal(run("discussion",{audit:clean,snapshot:digest(clean),action:"import",bundle}).changed,1);
  a.threads=act("reply",{author:"Jo",text:"Six decimals."}).threads;
  assert.throws(()=>act("confirm",{author:"Jo"}));
  a.threads=act("confirm").threads;
  assert.equal(a.threads[0].status,"confirmed");
  const b=run("advance",{previous:a,next});
  assert.notEqual(b.threads[0].status,"confirmed");
  assert.equal(b.threads[0].placement,"suggested");
  assert.throws(()=>run("discussion",{audit:b,snapshot:digest(b),action:"import",bundle}),/mismatch/);
  const removed=run("advance",{previous:a,next:{...next,files:next.files.slice(1)}});
  assert.equal(removed.threads[0].placement,"unplaced");
});
