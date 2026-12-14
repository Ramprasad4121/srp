import { validateAudit } from "./records.js";
import { run } from "./engine.js";

export const HISTORY = "srp.history/v1";
export const MAX_IMPORT = 96 * 1024 * 1024;
const maxVersions = 100;
const auditV2 = row => validateAudit({...validateAudit(row),schemaVersion:"srp.review/v2"});

function validateChain(reviews) {
  if (!Array.isArray(reviews) || !reviews.length || reviews.length > maxVersions)
    throw new Error("Expected 1 to 100 review snapshots.");
  const result = reviews.map(auditV2);
  for (let i=1;i<result.length;i++) {
    const parent = result[i-1];
    if (result[i].prior?.snapshot !== run("snapshot",parent))
      throw new Error("History links do not match. No reviews imported.");
  }
  return result;
}

// The export has no browser row IDs. Stop at a missing or legacy parent
// instead of inventing a relationship for an unbound historical review.
export function historyOf(active, audits) {
  const seen = new Set();
  const reviews = [];
  let row=active;
  while (row) {
    if (seen.has(row.id)) throw new Error("History contains a cycle.");
    seen.add(row.id);
    reviews.unshift(row);
    row=row.prior && row.parentId ? audits.find(a=>a.id===row.parentId) : null;
  }
  return reviews;
}

export function encodeHistory(reviews) {
  const text=JSON.stringify({schemaVersion:HISTORY,reviews:validateChain(reviews)});
  if(new Blob([text]).size > MAX_IMPORT)
    throw new Error("History exceeds 96 MiB. Export individual snapshots with Full JSON.");
  return text;
}

export function decodeHistory(data) {
  if (data?.schemaVersion!==HISTORY) throw new Error("Choose an SRP history file.");
  return validateChain(data.reviews);
}

export async function restoreHistory(db,data) {
  const records=decodeHistory(data).map(review=>({
    ...review,id:crypto.getRandomValues(new Uint32Array(4)).join("-"),version:1
  }));
  for(let i=1;i<records.length;i++) records[i].parentId=records[i-1].id;
  await new Promise((resolve,reject)=>{
    const tx=db.transaction("audits","readwrite");
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error || new Error("Could not restore history."));
    const store=tx.objectStore("audits");
    try { for(const record of records) store.add(record); }
    catch(error) { tx.abort(); reject(error); }
  });
  return records.reverse();
}

// Keep unsaved notes separately in this tab. Never write over saved decisions
// automatically if another tab saved a different copy during a reload.
export function noteDraft(audit,index,note,changed) {
  const key="srp.note."+audit.id+"."+index;
  const saved=audit.files[index].note;
  try {
    const copy=sessionStorage.getItem(key);
    if(copy!==null && copy!==saved) {
      const box=document.createElement("div");
      box.className="actions";
      box.textContent="Unsaved draft in this tab.";
      for(const [label,restore] of [["Restore draft",true],["Discard draft",false]]) {
        const button=document.createElement("button");
        button.type="button";
        button.className="text";
        button.textContent=label;
        button.onclick=()=>{
          if(restore) {note.value=copy;changed();note.focus();}
          else sessionStorage.removeItem(key);
          box.remove();
        };
        box.append(button);
      }
      note.before(box);
      note.addEventListener("input",()=>box.remove(),{once:true});
    }
  } catch { /* A user may disable session storage. */ }
  return () => {
    try {
      if(note.value===saved) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key,note.value);
    } catch { /* Manual saving remains available. */ }
  };
}

export function clearDrafts(audit,index) {
  try {
    if(index!==undefined) sessionStorage.removeItem("srp.note."+audit.id+"."+index);
    else {
      for(const key of Object.keys(sessionStorage)){
        if(key.startsWith("srp.note."+audit.id+".") || key.startsWith("srp.question:"+audit.id+":") || key==="srp.cursor."+audit.id)
          sessionStorage.removeItem(key);
      }
    }
  } catch { /* No tab storage. */ }
}
