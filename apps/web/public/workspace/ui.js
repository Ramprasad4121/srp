import { icon, chain, mark } from "./icons.js";
import { auditStatus, networks } from "./records.js";

export const $ = selector => document.querySelector(selector);
export const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
export const repository = "https://github.com/Ramprasad4121/srp";
export const refs = [
  ["Solodit", "https://solodit.xyz/"],
  ["Pashov · ai-web3-security", "https://github.com/pashov/ai-web3-security"]
];

export function actions(items) {
  return items.map(([id, label, glyph, style = ""]) =>
    `<button type="button" data-action="${id}" class="btn ${style}">${glyph ? icon(glyph) : ""}${label}</button>`
  ).join("");
}

export function options(items, selected) {
  return items.map(item => `<option ${item === selected ? "selected" : ""}>${escape(item)}</option>`).join("");
}

export function toolbar(examples) {
  return `<a class="github" href="${repository}" target="_blank" rel="noopener noreferrer" aria-label="SRP on GitHub">${icon("github", 21)}<span>GitHub</span>${icon("external", 15)}</a>
    <button data-action="switch" class="btn space">${icon("layers", 17)}${examples ? "Example workspace" : "My workspace"}${icon("down", 15)}</button>`;
}

export function heading() {
  return `<section class="hero">
    <div class="wrap">
      <div class="eyebrow">Security Reasoning Protocol</div>
      <h1>Audit workspace</h1>
      <p>Review contract code, compare revisions, and inspect proofs.</p>
      <div class="actions">${actions([["new", "New audit", "plus", "primary"], ["import", "Import audit", "upload"]])}</div>
    </div>
  </section>
  <section class="wrap audits">
    <div class="controls">
      <h2>Audits <span id="count"></span></h2>
      <div class="search">${icon("search", 17)}<input type="search" id="query" placeholder="Search audits" aria-label="Search audits"><kbd>/</kbd></div>
      <button class="btn" data-action="filters">${icon("filter", 16)} Filter<span id="filters"></span></button>
      <div class="switcher">${["list","grid"].map(mode => `<button aria-label="${mode} view" data-action="${mode}">${icon(mode, 17)}</button>`).join("")}</div>
    </div>
    <div id="rows"></div>
  </section>`;
}

const states = { "In review": "reviewing", "Completed": "checked", "Draft": "draft" };
export function badge(audit) {
  const status = auditStatus(audit);
  return `<span class="badge ${states[status]}">${icon(states[status], 15)}${status}</span>`;
}

export function progress(audit) {
  const total = audit.files.length;
  const reviewed = audit.files.filter(file => file.reviewed).length;
  return `<span class="progress" aria-label="${reviewed} of ${total} files reviewed">
    <span class="track"><span style="width:${100 * reviewed / total}%"></span></span>
    <span>${reviewed}<span class="muted"> / ${total}</span></span></span>`;
}

export function project(audit) {
  const color = audit.id.startsWith("sample-") ? Number(audit.id.at(-1))
    : Array.from(audit.name).reduce((hash, letter) => (hash * 31 + letter.charCodeAt(0)) % 4, 0);
  return `<span class="project">${mark(color)}<span class="label"><strong>${escape(audit.name)}</strong>
    <small>${icon("commit", 14)}${audit.revision.slice(0, 8) || "Local snapshot"}</small></span></span>`;
}

function updated(at) {
  const seconds = Math.floor((Date.now() - Date.parse(at)) / 1000);
  const units = [[86400, "d"], [3600,"h"], [60, "m"]];
  if (seconds >= 604800 || seconds < -60) return new Date(at).toLocaleDateString();
  for (const [size, unit] of units) {
    if (seconds >= size) return Math.floor(seconds / size) + unit + " ago";
  }
  return "Just now";
}

export function listing(audits, filters, grid) {
  const query = (filters.query ?? "").trim().toLowerCase();
  const matches = audits.filter(audit =>
    [audit.name, audit.revision, audit.network].some(v => v.toLowerCase().includes(query)) &&
    (!filters.status || auditStatus(audit) === filters.status) &&
    (!filters.network || audit.network === filters.network)
  );
  const sorting = filters.order === "Name" ? (a,b) => a.name.localeCompare(b.name) :
    (a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  matches.sort(sorting);
  $("#count").textContent = matches.length;
  const active = [filters.network, filters.status, filters.order === "Name"].filter(Boolean).length;
  $("#filters").textContent = active || "";
  for (const mode of ["list", "grid"]) {
    $(`[data-action="${mode}"]`).setAttribute("aria-pressed", String(grid === (mode === "grid")));
  }
  if (!matches.length) {
    return `<div class="empty">${audits.length ?
      "<h3>No matching audits</h3>" + actions([["clear","Clear filters"]]) :
      "<h3>Start your first audit</h3><p>Choose a folder of contracts or import a saved SRP audit.</p>" + actions([["new","New audit","plus","primary"]])}
    </div>`;
  }
  return `<div class="${grid ? "tiles" : "audit-list"}">
    <div class="row columns" aria-hidden="true"><span>Project</span><span>Network</span><span>Status</span><span>Files reviewed</span><span>Updated</span></div>
    ${matches.map(audit => `<a class="row audit-row" href="#/audit/${audit.id}">
      ${project(audit)}
      <span class="network">${chain(audit.network)}${audit.network}</span>
      ${badge(audit)}
      ${progress(audit)}
      <time datetime="${audit.updatedAt}" title="${escape(new Date(audit.updatedAt).toLocaleString())}">${updated(audit.updatedAt)}</time>
      ${icon("right",17)}
    </a>`).join("")}
  </div>`;
}

export function filterForm(filters) {
  return `<label>Status<select name="status">${options(["All statuses", ...Object.keys(states)], filters.status)}</select></label>
    <label>Network<select name="network">${options(["All networks", ...networks], filters.network)}</select></label>
    <label>Sort by<select name="order">${options(["Last updated", "Name"], filters.order)}</select></label>`;
}

export function receiptView(receipt) {
  return `<article class="receipt"><div class="spread"><h2>Verification receipt</h2><span class="badge ${receipt.status}">${receipt.status}</span></div>
    <p>${escape(new Date(receipt.generatedAt).toLocaleString())} · Harness revision ${receipt.revision ?? "unavailable"}</p>
    <p>This unsigned receipt describes the inputs below. It makes no claim about other contracts or revisions.</p>
    ${receipt.checks.map(check => `<details open><summary>${escape(check.title)} <span class="badge ${check.status}">${check.status}</span></summary>
      <p>${escape(check.scope)}</p>
      <ul>${check.assumptions.map(item => `<li>${escape(item)}</li>`).join("")}</ul>
      <p>${escape(check.detail)}</p>
      <small>${check.method === "smt" ? "SMT" : "Exhaustive"} · ${escape(check.engine)}
        ${check.cases === null ? "" : " · " + check.cases.toLocaleString() + " cases"}</small>
      <code>SHA-256 ${check.digest}</code>
    </details>`).join("")}
  </article>`;
}

export function verification(receipt) {
  const command = "npm run verify -- --out verification.json";
  return `<section class="wrap sub">
    <div class="eyebrow">SRP harness</div><h1>Formal verification</h1>
    <p>Inspect a local verification receipt or reproduce the checks in your checkout.</p>
    <div class="actions">${actions([["inspect", "Open receipt", "upload","primary"], ["example", "View example", "file"]])}</div>
    ${receipt ? receiptView(receipt) : ""}
    <section class="panel"><h2>Run the harness</h2>
      <p>Use Node 22.18+ and Z3 with the <a href="${repository}/pull/26" target="_blank" rel="noreferrer">verification harness</a> installed. Run this command at the repository root.</p>
      <div class="command"><code>${command}</code><button data-action="copy" aria-label="Copy command">${icon("copy")}</button></div>
      <h3>Fee split accounting</h3><p>Z3 proves conservation, floor rounding and integer bounds in a reference model across all uint256 amounts and rates from 0 to 10,000 basis points.</p>
      <h3>SARIF gate counts</h3><p>The finite checker compares the gate against an independent policy for 3,150,001 cases, including a report with multiple runs.</p>
      <p>To save a receipt with a review, open an audit and choose Verification.</p>
    </section>
  </section>`;
}

export function resources() {
  return `<section class="wrap sub">
    <div class="eyebrow">Field guide</div><h1>Resources</h1>
    <section class="panel">
      <h2>Review a revision</h2>
      <ol>
        <li>Start a new audit. Select source files or a complete folder and enter the Git revision if known. Reviews stay in this browser.</li>
        <li>Record decisions and references beside each file. Mark reviewed files to track manual coverage. Completion counts human reviews only.</li>
        <li>Use New revision with the full updated folder. SRP keeps the old snapshot and reopens changed files. Use the same folder root each time.</li>
        <li>Export Markdown to share notes, or JSON to continue elsewhere with the source included. Back up reviews before clearing browser storage.</li>
      </ol>
      <div class="actions"><a href="#/audits" class="btn">Audits ${icon("arrow")}</a><a class="btn" href="#/verification">Verification ${icon("arrow")}</a></div>
    </section>
    <section class="panel"><h2>Community references</h2>
      ${refs.map(([title,url]) => `<a class="resource" href="${url}" target="_blank" rel="noreferrer">${title}${icon("external")}</a>`).join("")}
    </section>
    <section class="panel"><h2>Project</h2>
      <a class="resource" href="console.html">SRP Console ${icon("arrow")}</a>
      <a class="resource" href="${repository}" target="_blank" rel="noreferrer">Repository and documentation ${icon("external")}</a>
    </section>
  </section>`;
}
