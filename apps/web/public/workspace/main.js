import { HISTORY, MAX_IMPORT, historyOf, encodeHistory, restoreHistory, noteDraft, clearDrafts } from "./history.js";
import { openSpec } from "./spec.js";
import { openReport } from "./report.js";
import { openGithub } from "./github.js";
import { openThreads } from "./threads.js";
import { snapshotId, advance, openChanges, showDiff } from "./cycle.js";
import { openDraft } from "./draft.js";
import { sampleAudits } from "./examples.js";
import { validateAudit, validateReceipt, auditMarkdown, reviewRecord, compareRecord, independentReview, unchangedPull } from "./records.js";
import { openWorkspace, allAudits, saveAudit, assertCurrent, readSources, prepareRevision } from "./reviews.js";
import { review, sourceForm, citationForm, comparison } from "./editor.js";
import { $, escape, actions, refs, hosted, recordResult, toolbar, heading, listing, filterForm, receiptView, verification, resources } from "./ui.js";
import { icon } from "./icons.js";

const dialog = $("dialog");
const samples = sampleAudits();
const recovery = [];
let db, audits = [], current, inspected;
let examples = true, grid = false, fileIndex = 0;
let filters = {};
let lastRoute = location.hash;
let toastTimeout;
let verificationWorker, latestRun, receiptOrigin, returnTo;
let saving = false;

function notify(message) {
  clearTimeout(toastTimeout);
  $("#toast").textContent = message;
  toastTimeout = setTimeout(() => { $("#toast").textContent = ""; }, 5000);
}

function errorMessage(error) {
  if (error.name === "QuotaExceededError") return "Browser storage is full. Export your work and free up space.";
  if (error.name === "SyntaxError") return "Unable to read JSON. Choose a valid SRP file.";
  return error.message;
}

function modal(title, body, submit, accept) {
  dialog.innerHTML = `<form>
    <div class="spread"><h2 id="dialog-title">${escape(title)}</h2>
      <button data-action="close" type="button" aria-label="Close">${icon("close", 22)}</button>
    </div>
    ${body}
    <p class="error" role="alert"></p>
    ${submit ? `<div class="foot actions">
      <button class="btn" data-action="close" type="button">Cancel</button>
      <button class="btn primary">${escape(submit)}</button></div>` : ""}
  </form>`;
  const form = dialog.querySelector("form");
  form.onsubmit = async event => {
    event.preventDefault();
    const button = event.submitter;
    if (!submit || button?.disabled) return;
    if (button) button.disabled = true;
    try {
      await accept(new FormData(form));
      if (dialog.contains(form)) dialog.close();
    } catch (error) {
      form.querySelector(".error").textContent = errorMessage(error);
    } finally {
      if (button) button.disabled = false;
    }
  };
  if (!dialog.open) dialog.showModal();
}

function setSpace(useExamples) {
  examples = useExamples;
  filters = {};
  try { localStorage.setItem("srp.space", examples ? "examples" : "local"); } catch { /* Session only. */ }
}

function list() {
  $("#rows").innerHTML = listing(examples ? samples : audits, filters, grid);
}

function dirty() {
  return current && $("#note") && $("#note").value !== current.files[fileIndex].note;
}

function allowLeave() {
  return !saving && (!dirty() || confirm("Discard the unsaved note?"));
}

function route() {
  dialog.close();
  const [, section, id] = location.hash.split("/");
  if (section === "verification" && current) returnTo = current;
  if (section !== "verification") returnTo = undefined;
  current = section === "audit" && [...audits, ...samples].find(item => item.id === id);
  const page = ["resources", "verification"].includes(section) ? section : "audits";
  if (current) examples = samples.includes(current);
  $("#tools").innerHTML = toolbar(examples);
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === "#/" + page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (current) {
    fileIndex = Math.max(0, current.files.findIndex(file => !file.reviewed));
    try {
      const saved = sessionStorage.getItem("srp.cursor."+current.id);
      if (saved && current.files[Number(saved)]) fileIndex = Number(saved);
    } catch { /* Session storage is optional. */ }
    renderFile();
  } else if (page === "audits") {
    $("#main").innerHTML = heading();
    if (recovery.length) $("#main").insertAdjacentHTML("afterbegin",`<div class="wrap panel"><p>${recovery.length} local reviews could not be opened. Save the raw data before clearing storage. It may contain source and notes.</p>${actions([["recover","Download unreadable records","download"]])}</div>`);
    $("#query").value = filters.query ?? "";
    $("#query").oninput = event => { filters.query = event.target.value; list(); };
    list();
  } else {
    $("#main").innerHTML = page === "verification" ? verification(inspected, verificationWorker, receiptOrigin, returnTo) : resources();
  }
  document.title = ($("#main h1")?.textContent || "Audits") + " · SRP · R12 Labs";
  lastRoute = location.hash;
  window.scrollTo(0, 0);
}

function go(path) {
  if (location.hash === path) route();
  else location.hash = path;
}

function parentReview() {
  return audits.find(item => item.id === current.parentId);
}

function previousFile() {
  const previous = parentReview() || (current.baseFiles && {files:current.baseFiles});
  return previous?.files.find(file => file.path === current.files[fileIndex].path);
}

function renderFile() {
  try { sessionStorage.setItem("srp.cursor."+current.id, String(fileIndex)); } catch { /* Optional. */ }
  $("#main").innerHTML = review(current, fileIndex, examples, previousFile(), parentReview());
  const gutter = $(".gutter");
  if (gutter) gutter.onclick = e => {
    const line = Number(e.target.dataset.line);
    if (!line) return;
    if (dirty()) return notify("Save your note before continuing.");
    questions({start:line,end:line});
  };
  $("#note").value = current.files[fileIndex].note;
  const persist = examples ? () => {} : noteDraft(current,fileIndex,$("#note"),()=>$("#note").oninput());
  $("#note").oninput = () => {
    persist();
    $("#note-status").textContent = dirty() ? "Unsaved" : "";
    $('[data-action="note"]').disabled = !dirty();
  };
  const selected = $('.paths [aria-current]');
  $(".paths").scrollTop = selected.offsetTop - $(".paths").offsetTop;
}

async function create(audit, parent) {
  if (!db) throw new Error("Browser storage unavailable. Enable IndexedDB to save reviews.");
  const record = await saveAudit(db, validateAudit(audit), { parent });
  audits.unshift(record);
  setSpace(false);
  go("#/audit/" + record.id);
}

async function update(changes, move = false) {
  if (saving) throw new Error("Wait for the current save to finish.");
  saving = true;
  const audit = current;
  const note = $("#note");
  note.readOnly = true;
  try {
    const next = { ...audit, ...changes, updatedAt: new Date().toISOString() };
    const result = examples ? next : await saveAudit(db, next);
    if (!result.spec) delete audit.spec;
    Object.assign(audit, result);
    if (move) fileIndex = nextUnread();
    renderFile();
  } finally {
    note.readOnly = false;
    saving = false;
  }
}

function nextUnread() {
  for (let i = 1; i < current.files.length; i++) {
    const candidate = (fileIndex + i) % current.files.length;
    if (!current.files[candidate].reviewed) return candidate;
  }
  return fileIndex;
}

async function saveFile(toggle) {
  const files = current.files.slice();
  const file = files[fileIndex];
  const markReviewed = toggle && !file.reviewed;
  files[fileIndex] = { ...file, note: $("#note").value, reviewed: toggle ? !file.reviewed : file.reviewed };
  const edited=fileIndex;
  await update({ files }, markReviewed);
  clearDrafts(current,edited);
  notify(toggle ? (markReviewed ? "File marked reviewed" : "File reopened") : "Note saved");
}

async function createRevision(previous, input) {
  const audit={...input, schemaVersion:"srp.review/v2", updatedAt:new Date().toISOString(), receipt:null};
  if (previous?.reviewer) audit.reviewer=previous.reviewer;
  if (unchangedPull(previous, audit)) {
    if (!examples) await assertCurrent(db, previous);
    notify("Pull request is up to date. No new revision created.");
    return;
  }
  await create(previous ? advance(previous,audit) : audit,examples ? undefined : previous);
}

function github(previous) {
  openGithub({dialog,previous,accept:input=>createRevision(previous,input)});
}

function questions(range) {
  openThreads({dialog, audit:current, index:fileIndex, range, snapshot:snapshotId(current), save:threads=>update({threads})});
}

function diff(path,before,after,back) {
  showDiff({modal,dialog,path,before,after,back,fallback:comparison});
}

function startAudit(previous) {
  let sources;
  modal(previous ? "New revision" : "New audit", sourceForm(previous),
    previous ? "Create revision" : "Create audit", async data => {
      if (!sources) throw new Error("Choose contract files or a folder first.");
      await createRevision(previous, {...Object.fromEntries(data),files:sources});
    });
  const display = $("#selection");
  const name = dialog.querySelector('[name="name"]');
  let generation = 0;
  for (const input of dialog.querySelectorAll('input[type="file"]')) {
    input.onchange = async () => {
      const token = ++generation;
      sources = null;
      display.textContent = "Reading files...";
      $(".error").textContent = "";
      try {
        const files = await readSources(input.files);
        if (token !== generation) return;
        const first = input.files[0];
        if (!name.value) name.value = (first.webkitRelativePath?.split("/")[0] || first.name.replace(/\.[^.]+$/, "")).slice(0, 90);
        if (previous) {
          const diff = prepareRevision(previous, files);
          sources = files;
          display.textContent = `${diff.changed} changed · ${diff.added} added · ${diff.removed} removed · ${diff.unchanged} unchanged`;
        } else {
          sources = files;
          display.textContent = files.length === 1 ? files[0].path : files.length + " files selected";
        }
      } catch (error) {
        if (token === generation) display.textContent = errorMessage(error);
      }
      input.value = "";
    };
  }
}

function openJson(kind) {
  const target = current;
  const importing = kind === "import";
  const attaching = kind === "attach";
  const title = importing ? "Import audit" : attaching ? "Attach receipt" : "Open receipt";
  modal(title, `<p>${importing ? "Choose Full JSON or a history backup. Each imported snapshot becomes a separate local copy."
    : "Choose a verification.json file from the SRP harness. Its scope and assumptions travel with it."}</p>
    <label>JSON file<input type="file" id="json" required accept=".json,application/json"></label>`, title, async () => {
    const file = $("#json").files[0];
    if (file.size > (importing ? MAX_IMPORT : 2 * 1024 * 1024)) throw new Error("File exceeds the JSON size limit.");
    const input = $("#json");
    const data = JSON.parse(await file.text());
    if (target !== current || !dialog.open || !input.isConnected) return;
    if (importing && data?.schemaVersion===HISTORY) {
      if (!db) throw new Error("Enable browser storage before importing.");
      const records=await restoreHistory(db,data);
      audits.unshift(...records);
      setSpace(false);
      go("#/audit/"+records[0].id);
      return;
    }
    if (importing) return create(data);
    const receipt = validateReceipt(data);
    if (attaching) {
      await update({ receipt });
      showReceipt();
    } else {
      inspected = receipt;
      receiptOrigin = "Imported receipt";
      route();
    }
  });
}

function showReceipt() {
  const receipt = current.receipt;
  modal("Verification", `${receipt ? receiptView(receipt)
    : '<p>Run the reference checks in this browser or attach a saved receipt. These checks are separate from your file review.</p>'}
    <div>${actions([["spec","Accounting models","layers","primary"]])}
    ${current.spec ? `<p>${escape(current.spec.title)} · ${current.spec.status} · ${current.spec.cases} model cases</p>` : "<p>Specify fee or vesting rules and attach the result to this snapshot.</p>"}</div>
    <a class="text" href="#/verification">Open verification</a>
    <div class="actions">
    ${latestRun && receipt?.generatedAt !== latestRun.generatedAt ?
      actions([["latest",receipt ? "Replace with latest run" : "Attach latest run","check"]]) : ""}
    ${actions([["load", receipt ? "Replace receipt" : "Attach receipt","upload","primary"],
      ...(receipt ? [["detach", "Remove receipt"]] : [])])}</div>`);
}

function downloadText(data, filename, type = "application/json") {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function download(extension) {
  const audit = validateAudit({...current,schemaVersion:"srp.review/v2"});
  const markdown = extension === "md";
  const data = markdown ? auditMarkdown(audit) : JSON.stringify(audit);
  if (!markdown && new Blob([data]).size > MAX_IMPORT) throw new Error("Export exceeds the 96 MiB import limit.");
  const name = (audit.name.replace(/[^\p{L}0-9_-]+/gu, "-") || "review") + "-" + (audit.revision || "local");
  downloadText(data, name + "." + extension, markdown ? "text/markdown" : "application/json");
  dialog.close();
}

function cite() {
  modal("Add reference", citationForm(), "Insert into notes", data => {
    const note = $("#note");
    const url = new URL(data.get("url"));
    const text = [data.get("context").trim(), url.href].filter(Boolean).join(" · ");
    const updated = [note.value, text].filter(Boolean).join("\n");
    if (updated.length > note.maxLength) throw new Error("This reference would exceed the note limit.");
    note.value = updated;
    note.oninput();
  });
  $("#reference").onchange = event => {
    dialog.querySelector('[name="url"]').value = refs[event.target.selectedIndex]?.[1] || "";
  };
}

function handoff() {
  modal("Review handoff", `
    <p>Full JSON includes source, notes, questions and any PR baseline. For a fresh copy without prior decisions or notes, start an independent review before exporting.</p>
    <div class="handoff-actions">${actions([
      ["independent","Start independent review","plus","primary"],
      ["draft","Draft handoff","file"],
      ["json","Full JSON with source","download"]
    ])}</div>
    ${current.returned ? `<small>Saved return from ${escape(current.returned.reviewer)} · ${current.returned.files.filter(f=>f.reviewed).length} of ${current.files.length} reviewed. Names are self-reported.</small>` : ""}
    <p>The return record contains paths, content digests, network, revision, reviewer and file decisions. It excludes source and notes.</p>
    <div class="handoff-actions">${actions([
      ["record","Download review record","download"],
      ["compare-record","Check returned record","upload"]
    ])}</div>`);
}

function startIndependent() {
  modal("Independent review", `
    <p>Start with the same files and empty notes, review marks and evidence. The original stays available.</p>
    <label>Reviewer name<input name="reviewer" maxlength="100" required placeholder="Name or handle"></label>
    <small>This self-reported name appears in exported records.</small>`, "Start review", data =>
    create(independentReview(current, data.get("reviewer"))));
}

function checkReturned() {
  const original = current;
  modal("Check returned record", `
    <p>Compare the returned file list and SHA-256 digests with ${escape(current.name)}. This leaves your decisions intact.</p>
    <label>Review record<input type="file" id="returned" accept=".json,application/json" required></label>`,
    "Compare", async () => {
      const input = $("#returned");
      const file = input.files[0];
      if (file.size > 8 * 1024 * 1024) throw new Error("Record exceeds 8 MiB.");
      const returned = JSON.parse(await file.text());
      const result = compareRecord(original, returned);
      if (!dialog.open || !input.isConnected || current !== original) return;
      modal("Review comparison", recordResult(result) +
        (result.matches ? "<p>Save this record separately from your marks for the review report.</p>" : ""),
        result.matches ? (original.returned ? "Replace saved record" : "Save record") : null,
        () => update({returned}));
    });
}

function runChecks() {
  if (verificationWorker) return;
  const worker = new Worker(new URL("./checks.js", import.meta.url), { type: "module" });
  verificationWorker = worker;
  route();
  const finish = (error, result) => {
    if (worker !== verificationWorker) return;
    worker.terminate();
    verificationWorker = null;
    try {
      if (error) throw new Error(error);
      latestRun = inspected = validateReceipt(result);
      receiptOrigin = "Browser run";
      notify("Reference checks finished. Receipt available in Verification.");
    } catch (problem) {
      notify(errorMessage(problem));
    }
    if (location.hash === "#/verification") $("#main").innerHTML = verification(inspected, false, receiptOrigin, returnTo);
  };
  worker.onerror = () => finish("Verification could not finish. Reload and try again.");
  worker.onmessage = event => finish(event.data.error, event.data.result);
  worker.postMessage({ action: "verify" });
}

function checkSarif() {
  modal("Check SARIF", `
    <label>SARIF 2.1.0 file<input type="file" accept=".sarif,.json" id="sarif-file" required></label>
    <label>Block at or above<select name="threshold">
      <option value="1">Low</option><option value="2">Medium</option>
      <option value="3" selected>High</option><option value="4">Critical</option>
      <option value="5">Count only</option>
    </select></label>`, "Count results", async data => {
    const input = $("#sarif-file");
    const file = input.files[0];
    if (file.size > 10 * 1024 * 1024) throw new Error("SARIF file exceeds 10 MiB.");
    const report = JSON.parse(await file.text());
    if (!dialog.open || !input.isConnected) return;
    const threshold = Number(data.get("threshold"));
    const worker = new Worker(new URL("./checks.js", import.meta.url), { type: "module" });
    try {
      const result = await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.result);
        worker.onerror = () => reject(new Error("Could not read this report."));
        worker.postMessage({ action: "sarif", value: { report, threshold } });
      });
      if (dialog.open && input.isConnected) modal("SARIF counts", `<p>${result.active} active · ${result.suppressed} suppressed</p>
        <h3>${threshold === 5 ? "Count only" : result.blocking + " blocking"}</h3>`);
    } finally {
      worker.terminate();
    }
  });
}

const commands = {
  handoff,
  independent: startIndependent,
  draft: () => openDraft(current, dialog),
  "compare-record": checkReturned,
  record: () => {
    downloadText(JSON.stringify(reviewRecord(current), null, 2), "srp-review-record.json");
    dialog.close();
  },
  verify: runChecks,
  stop: () => {
    verificationWorker?.terminate();
    verificationWorker = null;
    route();
  },
  sarif: checkSarif,
  receipt: () => downloadText(JSON.stringify(inspected, null, 2), "verification.json"),
  latest: async () => {
    if (!latestRun) return;
    if (current.receipt && !confirm("Replace this receipt with the latest browser run?")) return;
    await update({ receipt: latestRun });
    showReceipt();
  },
  close: () => dialog.close(),
  new: () => startAudit(),
  recover: () => downloadText(JSON.stringify(recovery),"srp-recovery.json"),
  github: () => github(),
  update: () => current.origin ? github(current) : startAudit(current),
  threads: () => questions(),
  changes: () => openChanges({audit:current, previous:parentReview(), modal,dialog,
    select:index=>{fileIndex=index;renderFile();},save:update,diff}),
  import: () => openJson("import"),
  inspect: () => openJson("inspect"),
  switch: () => modal("Workspace", `<p>My workspace stores audits on this device. Example projects reset on reload.</p>
    <div class="actions">${actions([["personal","My workspace","folder"],["samples","Example workspace","layers"]])}</div>
    ${hosted ? "" : `<a class="resource" href="console.html">SRP Console ${icon("arrow")}</a>`}`),
  personal: () => { setSpace(false); go("#/audits"); },
  samples: () => { setSpace(true); go("#/audits"); },
  files: () => $("#files").click(),
  folder: () => $("#folder").click(),
  filters: () => modal("Filter audits", filterForm(filters), "Apply filters", data => {
    filters.network = data.get("network") === "All networks" ? "" : data.get("network");
    filters.status = data.get("status") === "All statuses" ? "" : data.get("status");
    filters.order = data.get("order");
    list();
  }),
  clear: () => { filters = {}; route(); },
  list: () => { grid = false; list(); },
  grid: () => { grid = true; list(); },
  next: () => { fileIndex = nextUnread(); renderFile(); },
  mark: () => saveFile(true),
  note: () => saveFile(false),
  cite,
  manage: () => modal("Audit options", `<p>${escape(current.name)} · ${current.files.length} files</p>
    ${actions([["delete",examples ? "Reset example" : "Delete audit",null,"danger"]])}`),
  delete: () => modal(examples ? "Reset example?" : "Delete audit?",
    `<p>This removes your local changes to ${escape(current.name)}.</p>`, examples ? "Reset" : "Delete", async () => {
      if (examples) samples[samples.indexOf(current)] = sampleAudits().find(item => item.id === current.id);
      else {
        await saveAudit(db, current, { remove: true });
        audits = audits.filter(item => item.id !== current.id);
      }
      clearDrafts(current);
      go("#/audits");
    }),
  history: () => {
    const rows=historyOf(current,audits);
    modal("Back up history",`<p>Include ${rows.length} linked local snapshots through this revision. The file contains source, decisions, discussions, notes and evidence. Only linked revisions available in this browser are included.</p>
    ${rows[0].prior ? "<p>Earlier history is missing. This backup starts at the earliest available revision.</p>" : ""}
    <ol>${rows.map(row=>`<li>${escape(row.revision || row.name)} · ${row.files.length} files</li>`).join("")}</ol>`,
    "Download history",()=>downloadText(encodeHistory(rows),"srp-history.json"));
  },
  export: () => modal("Export audit", `<p>Markdown includes notes, review status and evidence. JSON also includes source files, questions and any PR baseline for continuing a review.</p>
    <div class="actions">${actions([["report","Preview HTML / PDF","file","primary"],["markdown","Markdown report","download"],["json","Full JSON","download"],["history","Back up history","download"]])}</div>`),
  report: () => openReport(current,modal,dialog,downloadText),
  markdown: () => download("md"),
  json: () => download("json"),
  compare: () => {
    const file = current.files[fileIndex];
    diff(file.path,previousFile().source,file.source);
  },
  spec: () => openSpec(current ? {dialog, audit:current, snapshot:snapshotId(current), save:spec=>update({spec})} : {dialog}),
  attach: showReceipt,
  load: () => openJson("attach"),
  detach: () => modal("Remove receipt?", "<p>This removes the verification record from this audit.</p>", "Remove", () => update({ receipt: null })),
  example: async () => {
    const result = await fetch(new URL("./example.json", import.meta.url));
    if (!result.ok) throw new Error("Could not load the example receipt.");
    const receipt = validateReceipt(await result.json());
    if (location.hash !== "#/verification" || verificationWorker || dialog.open) return;
    inspected = receipt;
    receiptOrigin = "Example receipt";
    route();
  },

};

document.addEventListener("click", async event => {
  if (event.target.closest(".skip")) {
    event.preventDefault();
    $("#main").focus();
    return;
  }
  const button = event.target.closest("button[data-action], button[data-file]");
  if (!button || saving) return;
  const { action, file } = button.dataset;
  if (dirty() && ["switch", "update", "manage", "export", "attach", "next", "handoff", "threads", "changes"].includes(action)) {
    notify("Save your note before continuing.");
    return;
  }
  try {
    if (file !== undefined) {
      if (!allowLeave()) return;
      fileIndex = Number(file);
      renderFile();
    } else await commands[action]();
  } catch (error) {
    if (dialog.open && $(".error")) $(".error").textContent = errorMessage(error);
    else notify(errorMessage(error));
  }
});

window.addEventListener("hashchange", () => {
  if (allowLeave()) route();
  else history.replaceState(null, "", lastRoute || location.pathname);
});
window.addEventListener("beforeunload", event => {
  if (dirty() || saving) { event.preventDefault(); event.returnValue = true; }
});
document.addEventListener("keydown", event => {
  if (dialog.open || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "/" && $("#query") && event.target !== $("#query")) {
    event.preventDefault();
    $("#query").focus();
  }
});

try {
  db = await openWorkspace();
  audits = await allAudits(db,recovery);
  const space = localStorage.getItem("srp.space");
  examples = space ? space === "examples" : !audits.length;
} catch {
  notify("Browser storage unavailable. You can still use the examples.");
}
route();
