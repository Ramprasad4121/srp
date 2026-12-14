import { run } from "./engine.js";

// The portable report has no scripts, remote assets, embedded source or local keys.
const e = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const style = `
* {box-sizing:border-box}
body {max-width:920px;margin:auto;color:#111827;font:15px/1.58 system-ui,sans-serif;padding:4%;overflow-wrap:anywhere}
header {display:flex;justify-content:space-between;gap:1em;color:#2844cd;font-weight:700;border-bottom:2px solid #405cf5;padding-bottom:14px}
h1 {font-size:2.6em;letter-spacing:-.045em;line-height:1.15;margin-bottom:12px}
h2 {font-size:1.25em;letter-spacing:-.02em;margin:28px 0 10px;break-after:avoid}
p {margin:6px 0}small {color:#48556c}
.summary {background:#edf2ff;padding:15px;margin:20px 0;font-weight:600}
table {width:100%;border-collapse:collapse;table-layout:fixed}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #dce2ea;padding:10px 6px}
thead {display:table-header-group}tr,article{break-inside:avoid}th{font-size:.9em;color:#475563}
code {font-size:.86em}div.note{white-space:pre-wrap}
@media print {body{padding:0;font-size:10pt} @page {margin:17mm}}
`;

export function reportHtml(input,{notes=false,discussion=false}={}) {
  const audit=run("audit",input);
  const {files,threads=[],returned,origin,prior,receipt}=audit;
  const snapshot=run("snapshot",audit);
  const marked=files.filter(f=>f.reviewed).length;
  const inherited=files.filter(f=>f.inherited).length;
  const open=threads.filter(t=>t.status!=="confirmed").length;
  const removed=prior?.removed || [];
  const pending=removed.filter(row=>!row.acknowledged).length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>${e(audit.name)} | SRP review</title><style>${style}</style></head>
    <body><header><span>R12 Labs / SRP</span><span>Review record · ${e(audit.updatedAt.slice(0,10))}</span></header>
    <h1>${e(audit.name)}</h1>
    <p>${e(audit.network)} · ${origin ? e(origin.repository)+" #"+origin.pr : "Local snapshot"} · ${e(audit.revision || "No revision label")}</p>
    ${origin ? `<p>Scope ${e(origin.root || "/")} · ${origin.excluded} excluded paths · Merge base <code>${origin.mergeBase}</code></p>` : ""}
    ${audit.build ? `<p>Build context · ${e(audit.build)}</p>` : ""}
    <p>Reviewer · ${e(audit.reviewer || "Unspecified")}</p>
    <code>Snapshot SHA-256 · ${snapshot}</code>
    <div class="summary">${marked-inherited} reviewed here · ${inherited} inherited · ${files.length-marked} unread<br>
    ${open} unresolved questions · ${pending} removals awaiting acknowledgment</div>
    <h2>Independent review</h2>
    ${returned ? `<p>${e(returned.reviewer)} marked ${returned.files.filter(f=>f.reviewed).length} of ${files.length} files reviewed on this snapshot.</p><small>Returned record dated ${e(returned.updatedAt)}</small>` : "<p>No matching return record saved.</p>"}
    <h2>Files in scope</h2>
    <table><thead><tr><th>File</th><th>Local decision</th>${returned?"<th>Return record</th>":""}</tr></thead>
    <tbody>${files.map((f,i)=>`<tr><td>${e(f.path)}</td><td>${f.inherited?"Inherited · "+f.inherited.slice(0,12):f.reviewed?"Reviewed":"Unread"}</td>
      ${returned ? `<td>${returned.files[i].reviewed ? "Reviewed":"Unread"}</td>`:""}</tr>`).join("")}</tbody></table>
    ${removed.length ? `<h2>Removed files</h2>${removed.map(row=>`<p>${e(row.path)} · ${row.acknowledged?"Acknowledged":"Pending"}</p>`).join("")}`:""}
    ${notes ? `<h2>Reviewer notes</h2>${files.filter(f=>f.note).map(f=>`<article><strong>${e(f.path)}</strong><div class="note">${e(f.note)}</div></article>`).join("")}`:""}
    ${discussion ? `<h2>Questions and decisions</h2>${threads.map(t=>`<article><p><strong>${e(t.path)} · Lines ${t.start}–${t.end} · ${e(t.placement)}</strong></p><p>${e(t.author)} · ${e(t.question)} · ${e(t.status)}</p>
      ${t.history.filter(h=>h.kind!=="revision").map(h=>`<p>${e(h.author)} · ${e(h.kind)} · ${e(h.text || h.at)}</p>`).join("")}</article>`).join("")}`:""}
    <h2>Accounting model</h2>
    ${audit.spec ? `<p><strong>${e(audit.spec.title)} · ${audit.spec.status} · ${audit.spec.cases} declared cases</strong></p>
      <p>${e(audit.spec.assumptions)}</p><p>${e(audit.spec.detail)}</p>
      <code>Inputs · ${e(JSON.stringify(audit.spec.input))}<br>Model SHA-256 · ${audit.spec.digest}</code>
      <p>The selected mathematical model is linked to this snapshot. The run does not execute the reviewed code.</p>` : "<p>No accounting receipt attached.</p>"}
    <h2>Reference checks</h2>${receipt ? receipt.checks.map(c=>`<article><p><strong>${e(c.title)} · ${c.status}</strong></p><p>${e(c.scope)}</p><p>${c.assumptions.map(e).join(" ")}</p><code>${c.digest}</code></article>`).join("") : "<p>No reference receipt attached.</p>"}
    <h2>Limits</h2><p>Review decisions and names are self-reported. A matching record confirms correspondence to the selected snapshot only. Reference checks cover their stated inputs. This report cannot establish contract correctness.</p>
    <small>Saved ${e(audit.updatedAt)} · Notes ${notes?"included":"omitted"} · Discussion text ${discussion?"included":"omitted"}</small></body></html>`;
}

export function openReport(audit,modal,dialog,download) {
  modal("Review report",`<div class="report-controls">
      <p>Preview before sharing. Reports include file paths, decisions and evidence. Check any text for confidential excerpts.</p>
      <label><input type="checkbox" id="report-notes"> Include private notes</label>
      <label><input type="checkbox" id="report-discussion"> Include question and response text</label>
      <iframe id="report-preview" title="Report preview" sandbox="allow-same-origin allow-modals"></iframe>
      <div class="actions"><button type="button" class="btn" id="report-html">Download HTML</button>
      <button type="button" class="btn primary" id="report-print">Print / Save PDF</button></div></div>`);
  const find = id=>dialog.querySelector("#report-"+id);
  const frame=find("preview");
  function preview(){
    find("print").disabled=true;
    frame.onload=()=>{find("print").disabled=false;};
    frame.srcdoc=reportHtml(audit,{notes:find("notes").checked,discussion:find("discussion").checked});
  }
  find("notes").onchange=find("discussion").onchange=preview;
  find("html").onclick=()=>download(frame.srcdoc,"srp-report.html","text/html");
  find("print").onclick=()=>frame.contentWindow.print();
  preview();
}
