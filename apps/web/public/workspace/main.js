import { sampleAudits } from "./examples.js";
import { validateAudit, validateReceipt, auditMarkdown } from "./records.js";
import { openWorkspace, allAudits, saveAudit, readSources, prepareRevision } from "./reviews.js";
import { review, sourceForm, citationForm, comparison } from "./editor.js";
import { $, escape, actions, refs, toolbar, heading, listing, filterForm, receiptView, verification, resources } from "./ui.js";
import { icon } from "./icons.js";

const dialog = $("dialog");
const samples = sampleAudits();
let db, audits = [], current, inspected;
let examples = true, grid = false, fileIndex = 0;
let filters = {};
let lastRoute = location.hash;
let toastTimeout;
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
    renderFile();
  } else if (page === "audits") {
    $("#main").innerHTML = heading();
    $("#query").value = filters.query ?? "";
    $("#query").oninput = event => { filters.query = event.target.value; list(); };
    list();
  } else {
    $("#main").innerHTML = page === "verification" ? verification(inspected) : resources();
  }
  document.title = ($("#main h1")?.textContent || "Audits") + " · SRP";
  lastRoute = location.hash;
  window.scrollTo(0, 0);
}

function go(path) {
  if (location.hash === path) route();
  else location.hash = path;
}

function previousFile() {
  const previous = audits.find(item => item.id === current.parentId);
  return previous?.files.find(file => file.path === current.files[fileIndex].path);
}

function renderFile() {
  $("#main").innerHTML = review(current, fileIndex, examples, previousFile());
  $("#note").value = current.files[fileIndex].note;
  $("#note").oninput = () => {
    $("#note-status").textContent = dirty() ? "Unsaved" : "";
    $('[data-action="note"]').disabled = !dirty();
  };
  const selected = $('.paths [aria-current]');
  $(".paths").scrollTop = selected.offsetTop - $(".paths").offsetTop;
}

async function create(audit, parentId) {
  if (!db) throw new Error("Browser storage unavailable. Enable IndexedDB to save reviews.");
  const record = await saveAudit(db, { ...validateAudit(audit), parentId });
  audits.unshift(record);
  setSpace(false);
  go("#/audit/" + record.id);
}

async function update(changes, move = false) {
  if (saving) return;
  saving = true;
  const audit = current;
  const note = $("#note");
  note.readOnly = true;
  try {
    const next = { ...audit, ...changes, updatedAt: new Date().toISOString() };
    const result = examples ? next : await saveAudit(db, next);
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
  await update({ files }, markReviewed);
  notify(toggle ? (markReviewed ? "File marked reviewed" : "File reopened") : "Note saved");
}

function startAudit(previous) {
  let sources;
  modal(previous ? "New revision" : "New audit", sourceForm(previous),
    previous ? "Create revision" : "Create audit", async data => {
      if (!sources) throw new Error("Choose contract files or a folder first.");
      const audit = { ...Object.fromEntries(data), schemaVersion: "srp.review/v1",
        updatedAt: new Date().toISOString(), files: sources, receipt: null };
      await create(audit, examples ? undefined : previous?.id);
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
          sources = diff.files;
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
  modal(title, `<p>${importing ? "Choose a review JSON exported by SRP. Importing creates a separate local copy."
    : "Choose a verification.json file from the SRP harness. Its scope and assumptions travel with it."}</p>
    <label>JSON file<input type="file" id="json" required accept=".json,application/json"></label>`, title, async () => {
    const file = $("#json").files[0];
    if (file.size > (importing ? 48 : 2) * 1024 * 1024) throw new Error("File exceeds the JSON size limit.");
    const input = $("#json");
    const data = JSON.parse(await file.text());
    if (target !== current || !dialog.open || !input.isConnected) return;
    if (importing) return create(data);
    const receipt = validateReceipt(data);
    if (attaching) {
      await update({ receipt });
      showReceipt();
    } else {
      inspected = receipt;
      route();
    }
  });
}

function showReceipt() {
  const receipt = current.receipt;
  modal("Verification", `${receipt ? receiptView(receipt)
    : '<p>Attach a receipt from your local run or CI. A receipt records specific checks independently of file review progress.</p><a class="text" href="#/verification">How to run the harness</a>'}
    <div class="actions">${actions([["load", receipt ? "Replace receipt" : "Attach receipt","upload","primary"],
      ...(receipt ? [["detach", "Remove receipt"]] : [])])}</div>`);
}

function download(extension) {
  const audit = validateAudit(current);
  const markdown = extension === "md";
  const data = markdown ? auditMarkdown(audit) : JSON.stringify(audit, null, 2);
  const blob = new Blob([data], { type: markdown ? "text/markdown" : "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = (audit.name.replace(/[^\p{L}0-9_-]+/gu, "-") || "review") +
    "-" + (audit.revision || "local") + "." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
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

const commands = {
  close: () => dialog.close(),
  new: () => startAudit(),
  update: () => startAudit(current),
  import: () => openJson("import"),
  inspect: () => openJson("inspect"),
  switch: () => modal("Workspace", `<p>My workspace stores audits on this device. Example projects reset on reload.</p>
    <div class="actions">${actions([["personal","My workspace","folder"],["samples","Example workspace","layers"]])}</div>
    <a class="resource" href="console.html">SRP Console ${icon("arrow")}</a>`),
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
      if (examples) Object.assign(current, sampleAudits().find(item => item.id === current.id));
      else {
        await saveAudit(db, current, true);
        audits = audits.filter(item => item.id !== current.id);
      }
      go("#/audits");
    }),
  export: () => modal("Export audit", `<p>Markdown includes notes, review status and evidence. JSON also includes all source files for continuing a review.</p>
    <div class="actions">${actions([["markdown","Markdown report","download"],["json","Full JSON","download"]])}</div>`),
  markdown: () => download("md"),
  json: () => download("json"),
  compare: () => {
    const file = current.files[fileIndex];
    modal(file.path, comparison(previousFile().source, file.source));
    for (const pane of dialog.querySelectorAll("pre")) {
      const lineHeight = parseFloat(getComputedStyle(pane).lineHeight);
      pane.scrollTop = Math.max(0, Number($(".comparison").dataset.line) - 4) * lineHeight;
    }
  },
  attach: showReceipt,
  load: () => openJson("attach"),
  detach: () => modal("Remove receipt?", "<p>This removes the verification record from this audit.</p>", "Remove", () => update({ receipt: null })),
  example: async () => {
    const result = await fetch("workspace/example.json");
    if (!result.ok) throw new Error("Could not load the example receipt.");
    inspected = validateReceipt(await result.json());
    if (location.hash === "#/verification") route();
  },
  copy: async () => {
    await navigator.clipboard.writeText($(".command code").textContent);
    notify("Command copied");
  }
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
  if (dirty() && ["switch", "update", "manage", "export", "attach", "next"].includes(action)) {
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
    if (dialog.open) $(".error").textContent = errorMessage(error);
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
  audits = await allAudits(db);
  const space = localStorage.getItem("srp.space");
  examples = space ? space === "examples" : !audits.length;
} catch {
  notify("Browser storage unavailable. You can still use the examples.");
}
route();
