import { escape, actions } from "./ui.js";
import { run } from "./engine.js";

export const snapshotId = audit => run("snapshot", audit);
export const advance = (previous, next) => run("advance", { previous, next });

export function coverage(audit) {
  const inherited = audit.files.filter(file => file.reviewed && file.inherited).length;
  const read = audit.files.filter(file => file.reviewed).length;
  const questions = (audit.threads || []).filter(q => q.status !== "confirmed").length;
  const pending = audit.prior?.removed.filter(item => !item.acknowledged).length || 0;
  return { inherited, direct: read - inherited, remaining: audit.files.length - read, questions, pending };
}

export function cycleBar(audit, previous) {
  const { inherited, direct, remaining, questions, pending } = coverage(audit);
  const o = audit.origin;
  const origin = o ? `${escape(o.repository)} #${o.pr} · ${escape(o.root || "Repository root")} · ${o.excluded} excluded`
    : audit.revision ? "Local files · user-supplied revision" : "Local files";
  return `<div class="cycle">
    <div class="spread">
      <div><strong>${remaining ? remaining+" to review" : "All files marked"}</strong> · ${direct} reviewed here · ${inherited} inherited
      ${questions ? ` · <b>${questions} unresolved</b>` : ""}${pending ? ` · <b>${pending} removals to check</b>` : ""}
      <small>${origin}${audit.build ? " · "+escape(audit.build) : ""}</small></div>
      <div class="actions">${actions([["changes","Changes","layers"],["threads","Questions","plus"]])}</div>
    </div>
    ${audit.prior && !audit.prior.sameContext ? "<small>Review context changed. All decisions were reopened.</small>" : ""}
    ${audit.prior && !previous ? "<small>The previous source is unavailable in this browser. Original decisions are preserved in their snapshot.</small>" : ""}
  </div>`;
}

export function changeList(audit, before) {
  const old = new Map(before.map(file => [file.path, file]));
  const rows = audit.files.map((file,index) => {
    const prior = old.get(file.path);
    old.delete(file.path);
    const kind = !prior ? "Added" : file.source === prior.source ? "Unchanged" : "Changed";
    return { file,index,kind,prior };
  });
  return { rows, removed: Array.from(old.values()) };
}

// Render from the selected stored comparison only. Switching views must never
// modify file review marks or the prior-revision removal checklist.
export function openChanges({ audit, previous, modal, dialog, select, save, diff }) {
  let whole = !previous && !!audit.baseFiles;
  const render = () => {
    const base = whole ? audit.baseFiles : previous?.files;
    const {rows,removed} = changeList(audit,base || []);
    const id = snapshotId(audit);
    const o = audit.origin;
    const head = audit.revision || id.slice(0,12);
    const left = whole ? o.mergeBase : previous?.revision || audit.prior?.snapshot.slice(0,12);
    const unanswered = new Set((audit.threads || []).filter(q => q.status!=="confirmed").map(q=>q.path));
    const list = rows.sort((a,b) => Number(a.file.reviewed)-Number(b.file.reviewed) || a.file.path.localeCompare(b.file.path));
    const deletions = whole ? removed : audit.prior?.removed || removed;
    modal("Review changes", `<div class="changes">
      ${previous && audit.baseFiles ? `<label>Compare with<select id="baseline"><option value="prior">Previous review</option><option value="pr" ${whole ? "selected" : ""}>PR merge base</option></select></label>` : ""}
      <small>${left ? escape(left)+" → " : ""}${escape(head)}</small>
      <details><summary>Snapshot details</summary><p>SHA-256 · ${id}</p>
      ${o ? `<p>GitHub · ${escape(o.repository)} #${o.pr}<br>Base ${o.base}<br>Head ${o.head}<br>Merge base ${o.mergeBase}<br>${o.excluded} paths excluded from head</p>` : "<p>Local snapshot. Revision labels are supplied by the reviewer.</p>"}
      ${previous ? `<a class="text" href="#/audit/${previous.id}">Open previous review</a>` : ""}</details>
      <label>Show<select id="show-changes"><option value="all">All files</option><option value="pending">Needs review</option><option value="questions">Unresolved questions</option>${base ? '<option value="changes">Changed or added</option>' : ""}</select></label>
      <div id="changed-files">${list.map(({file,index,kind})=>`<div class="change-row" data-row="${index}">
        <button type="button" data-jump="${index}">${escape(file.path)}<small>${base ? kind+" · " : ""}${file.inherited ? "Inherited from "+file.inherited.slice(0,10) : file.reviewed ? "Reviewed here" : "Needs review"}${unanswered.has(file.path) ? " · Open question" : ""}</small></button>
        ${base && kind!=="Unchanged" ? `<button type="button" class="text" data-diff="${index}">Compare</button>` : ""}
      </div>`).join("")}</div>
      <p id="no-changes" hidden>No files match this view.</p>
      ${deletions.length ? `<h3>Removed (${deletions.length})</h3>` : ""}
      ${deletions.map((row,i)=>`<div class="change-row"><span>${escape(row.path)}</span>
        ${removed.some(old=>old.path===row.path) ? `<button type="button" class="text" data-removed="${i}">View</button>` : ""}
        ${!whole && audit.prior ? `<button type="button" class="btn" data-ack="${i}">${row.acknowledged ? "Reopen" : "Acknowledge"}</button>` : ""}</div>`).join("")}
    </div>`);
    const form = dialog.querySelector(".changes");
    form.querySelector("#baseline")?.addEventListener("change",event=>{whole=event.target.value==="pr";render();});
    form.querySelector("#show-changes").onchange = event => {
      const filter=event.target.value;
      let count=0;
      for(const [i,node] of form.querySelectorAll("[data-row]").entries()){
        const {file,kind}=list[i];
        node.hidden = filter==="pending" ? file.reviewed : filter==="questions" ? !unanswered.has(file.path) : filter==="changes" && kind==="Unchanged";
        if(!node.hidden) count++;
      }
      form.querySelector("#no-changes").hidden=!!count;
    };
    form.onclick = async event => {
      const button=event.target.closest("button");
      if(!button) return;
      const el=button.dataset;
      if(el.jump!==undefined){dialog.close();select(Number(el.jump));}
      if(el.diff!==undefined){
        const row=rows.find(item=>item.index===Number(el.diff));
        diff(row.file.path,row.prior?.source || "",row.file.source,render);
      }
      if(el.removed!==undefined){
        const file=removed.find(r=>r.path===deletions[el.removed].path);
        diff(file.path,file.source,"",render);
      }
      if(el.ack!==undefined){
        button.disabled=true;
        const prior=structuredClone(audit.prior);
        const entry=prior.removed[el.ack];
        entry.acknowledged=!entry.acknowledged;
        try { await save({prior}); if(form.isConnected && dialog.open) render(); }
        catch(error){dialog.querySelector(".error").textContent=error.message;}
        finally {button.disabled=false;}
      }
    };
  };
  render();
}

export function showDiff({modal, dialog, path, before, after, back, fallback}) {
  modal(path,`<div class="line-diff"><p role="status">Comparing lines…</p></div>`);
  const container=dialog.querySelector(".line-diff");
  const worker=new Worker(new URL("./checks.js",import.meta.url),{type:"module"});
  const stop=()=>worker.terminate();
  dialog.addEventListener("close",stop,{once:true});
  const finish=rows=>{
    stop();
    dialog.removeEventListener("close",stop);
    if(!container.isConnected || !dialog.open) return;
    const left=before.split("\n"), right=after.split("\n");
    const first=rows?.findIndex(([a,b])=>!a||!b);
    const line=(text,n)=>escape(text[n-1] ?? "");
    const cell=(text,n,style)=>`<div class="${style}"><i>${n||""}</i><code>${line(text,n)}</code></div>`;
    let split=matchMedia("(min-width: 760px)").matches;
    const render=()=>{
      container.innerHTML=`<div class="spread">${back ? '<button class="text" type="button" id="diff-back">Back to changes</button>' : ""}
      ${rows ? `<small>${rows.filter(([a])=>!a).length} additions · ${rows.filter(([,b])=>!b).length} deletions</small><button class="btn" type="button" id="toggle-view">${split?"Unified":"Split"} view</button>` : ""}</div>`;
      if(back) container.querySelector("#diff-back").onclick=back;
      if(!rows){
        container.insertAdjacentHTML("beforeend","<p>Large change. Showing both complete sources.</p>"+fallback(before,after));
        return;
      }
      const contents=rows.map(([a,b])=>{
        if(split) return cell(left,a,b?"":"minus")+cell(right,b,a?"":"plus");
        return `<div class="${a&&b?"":a?"minus":"plus"}"><i>${a||""}</i><i>${b||""}</i><code>${a&&b?"  ":a?"- ":"+ "}${a?line(left,a):line(right,b)}</code></div>`;
      }).join("");
      container.insertAdjacentHTML("beforeend",`<div class="diff-lines ${split?"split":""}" tabindex="0" aria-label="Previous and current lines">${contents}</div>`);
      const pane=container.querySelector(".diff-lines");
      if(first>3) pane.scrollTop=pane.children[(first-3)*(split?2:1)].offsetTop - pane.offsetTop;
      container.querySelector("#toggle-view").onclick=()=>{split=!split;render();};
    };
    render();
  };
  worker.onmessage=({data})=>finish(data.result);
  worker.onerror=()=>finish(null);
  worker.postMessage({action:"diff",value:{before,after}});
}
