import { run } from "./engine.js";
import { escape } from "./ui.js";
import { icon } from "./icons.js";

const stateLabels = { open: "Open", proposed: "Response proposed", confirmed: "Confirmed" };
const eventLabels = { reply: "Proposed an answer", place: "Placed the question", reopen: "Reopened", confirm: "Confirmed" };
const placementLabels = { placed: "Placed", suggested: "Suggested lines", unplaced: "Needs placement" };

function location(item) {
  return `${escape(item.path)} · L${item.start}${item.end === item.start ? "" : "–" + item.end}`;
}

function status(item) {
  return `<span class="thread-state" data-state="${item.status}">${stateLabels[item.status]}</span>
    ${item.placement === "placed" ? "" : `<span class="thread-state">${placementLabels[item.placement]}</span>`}`;
}

function control(command, label, primary = false) {
  return `<button type="button" data-thread="${command}" class="btn${primary ? " primary" : ""}">${label}</button>`;
}

function download(bundle) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bundle], { type: "application/json" }));
  link.download = "srp-discussion.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function quote(source, start, end) {
  if (source == null || !Number.isInteger(start) || !Number.isInteger(end) ||
    start < 1 || end < start || end - start >= 100) return "";
  // A source may have millions of short lines. Stop at the requested range.
  let offset = 0;
  for (let line = 1; line < start; line++) {
    const next = source.indexOf("\n", offset);
    if (next < 0) return "";
    offset = next + 1;
  }
  const out = [];
  for (let line = start; line <= end; line++) {
    const next = source.indexOf("\n", offset);
    const text = source.slice(offset, next < 0 ? source.length : next);
    if (text.length > 8192) return "Choose a shorter line.";
    out.push(line + "  " + text);
    if (next < 0) break;
    offset = next + 1;
  }
  return out.join("\n");
}

function events(item) {
  return item.history.map(event => {
    if (event.kind === "revision") {
      return `<li><small>New revision · ${placementLabels[event.placement]} · ${location(event)}</small></li>`;
    }
    return `<li><strong>${escape(event.author)}</strong> · ${eventLabels[event.kind]}
      ${event.kind === "place" ? `<p>${location(event)}</p>` : ""}
      ${event.kind === "reply" ? `<p class="thread-text">${escape(event.text)}</p>` : ""}
      <small>${escape(new Date(event.at).toLocaleString())} · ${event.snapshot.slice(0, 12)}</small></li>`;
  }).join("");
}

// A tab-local draft never becomes part of an export until explicitly saved.
// Use the local audit ID as well as the digest so independent copies stay clean.
function keepDraft(form, key, fields) {
  if (!key) return () => {};
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    for (const field of fields) {
      if (typeof saved?.[field] === "string") form.elements[field].value = saved[field];
    }
  } catch { /* Browser storage may be unavailable. */ }
  form.addEventListener("input", () => {
    try {
      const draft = Object.fromEntries(fields.map(field => [field, form.elements[field].value]));
      sessionStorage.setItem(key, JSON.stringify(draft));
    } catch { /* Keep the current in-memory form. */ }
  });
  return () => {
    try { sessionStorage.removeItem(key); } catch { /* Session only. */ }
  };
}

export function openThreads({ dialog, audit, index, snapshot, save, range }) {
  const file = audit.files[index];
  let threads = audit.threads || [];
  let saving = false;
  const sourceFor = path => audit.files.find(row => row.path === path)?.source;
  const apply = (action, input) => run("discussion", {
    action, snapshot, at: new Date().toISOString(),
    audit: { files: audit.files.map(({ path, source }) => ({ path, source })), threads },
    ...input
  });

  function screen(title, html, actions = {}, submit = null) {
    dialog.innerHTML = `<form class="thread-panel" autocomplete="off">
      <div class="spread"><h2 id="dialog-title">${title}</h2>
        <button type="button" aria-label="Close" data-thread="close">${icon("close", 22)}</button></div>
      ${html}
      <p class="error" role="alert"></p>
      ${submit ? `<div class="actions foot">${control("back", "Cancel")}
        <button type="submit" class="btn primary">${submit.label}</button></div>` : ""}
    </form>`;
    const form = dialog.querySelector("form");
    function report(error) {
      const area = form.querySelector(".error");
      area.textContent = error.message;
      area.scrollIntoView({ block: "nearest" });
    }
    const handlers = { close: () => dialog.close(), back: list, ...actions };
    form.onclick = event => {
      const button = event.target.closest("[data-thread]");
      if (button && !saving) handlers[button.dataset.thread](button);
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!submit || saving) return;
      saving = true;
      const button = form.querySelector("[type=submit]");
      button.disabled = true;
      try {
        await submit.handle(new FormData(form));
      } catch (error) {
        report(error);
      } finally {
        button.disabled = false;
        saving = false;
      }
    };
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    form.querySelector("h2").tabIndex = -1;
    form.querySelector("h2").focus();
    return form;
  }

  function list() {
    const pending = threads.filter(t => t.status !== "confirmed").length;
    const rows = [...threads].sort((a, b) =>
      Number(a.status === "confirmed") - Number(b.status === "confirmed") ||
      Number(b.path === file.path) - Number(a.path === file.path));
    screen("Questions", `
      <p>${pending} pending · ${threads.length - pending} confirmed. Questions travel in full backups and discussion files. Keep private notes in the file editor.</p>
      <div class="actions">
        ${control("ask", "Ask a question", true)}
        ${control("import", "Import discussion")}
        ${threads.length ? control("export", "Share questions") : ""}
      </div>
      <small>Active file · ${escape(file.path)}</small>
      ${rows.length ? `<div class="thread-list">${rows.map(t => `
        <button type="button" data-thread="view" data-id="${t.id}">
          <span class="actions">${status(t)}</span>
          <strong>${escape(t.question)}</strong>
          <small>${location(t)} · ${escape(t.owner || "Unassigned")}</small>
        </button>`).join("")}</div>` : "<p>Select lines to record a question for the author. Responses stay open for reviewer confirmation.</p>"}`,
    { ask: () => edit("ask"), import: receive, export: share, view: button => detail(threads.find(t => t.id === button.dataset.id)) });
  }

  function detail(item) {
    const original = item.origin;
    const originalText = original.excerpt ?? (original.snapshot === snapshot ?
      quote(sourceFor(original.path), original.start, original.end) : null);
    screen("Question", `
      <div class="actions">${control("back", "All questions")}${status(item)}</div>
      <div><small>Asked by ${escape(item.author)} · Assigned to ${escape(item.owner || "nobody")}</small>
        <p class="thread-text"><strong>${escape(item.question)}</strong></p></div>
      <details><summary>Original lines · ${location(original)}</summary>
        <small>${escape(new Date(original.at).toLocaleString())} · ${original.snapshot.slice(0,12)}</small>
        ${originalText == null ? "<p>Open the original snapshot to read these lines.</p>" : `<pre>${escape(originalText)}</pre>`}</details>
      ${item.placement === "unplaced" ? "<p>The original lines moved or disappeared. Select a new location to continue.</p>" :
        `<div><small>${item.placement === "suggested" ? "Suggestion awaiting confirmation" : "Current lines"} · ${location(item)}</small>
        <pre>${escape(quote(sourceFor(item.path), item.start, item.end))}</pre></div>`}
      ${item.history.length ? `<ol class="thread-history">${events(item)}</ol>` : ""}
      <div class="actions">
        ${item.status !== "confirmed" ? control("reply", "Propose answer", item.status === "open") : ""}
        ${item.placement !== "placed" ? control("place", "Place lines", true) : ""}
        ${item.status === "proposed" && item.placement === "placed" ? control("confirm", "Confirm response", true) : ""}
        ${item.status !== "open" ? control("reopen", "Reopen") : ""}
      </div>
      <small>Reviewer decisions apply to this snapshot. Names are self-reported.</small>`,
    Object.fromEntries(["reply", "confirm", "reopen", "place"].map(action => [action, () => edit(action, item)])));
  }

  function edit(action, item) {
    const labels = { ask: "Ask a question", reply: "Propose answer", confirm: "Confirm response", reopen: "Reopen question", place: "Place lines" };
    const choose = action === "ask" || action === "place";
    const start = item?.placement === "suggested" ? item.start : range?.start || 1;
    const end = item?.placement === "suggested" ? item.end : range?.end || start;
    const path = item?.placement === "suggested" ? item.path : file.path;
    const id = item?.id || Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
    const cancel = () => item ? detail(item) : list();
    const fields = action === "ask" ? ["author", "owner", "question", "start", "end"] : ["author", "text"];
    let clearDraft = () => {};
    const form = screen(labels[action], `
      ${item ? `<p><strong>${escape(item.question)}</strong></p>` : ""}
      ${choose ? `
        ${item ? `<label>File<select name="path">${audit.files.map(row => `<option ${row.path === path ? "selected" : ""}>${escape(row.path)}</option>`).join("")}</select></label>` :
          `<small>${escape(path)}</small><input type="hidden" name="path" value="${escape(path)}">`}
        <div class="two">
          <label>First line<input name="start" type="number" min="1" required value="${start}"></label>
          <label>Last line<input name="end" type="number" min="1" required value="${end}"></label>
        </div>
        <pre class="thread-preview"></pre>` : ""}
      <label>Your name<input name="author" required maxlength="100" value="${escape(audit.reviewer || "")}"></label>
      ${action === "ask" ? `<label>Assigned to (optional)<input name="owner" maxlength="100"></label>
        <label>Question<textarea name="question" maxlength="4000" rows="3" required></textarea></label>` : ""}
      ${action === "reply" ? `<label>Response<textarea name="text" maxlength="4000" rows="4" required></textarea></label>` : ""}
      <small>${action === "ask" || action === "reply" ?
        "Use shareable text. Remove confidential excerpts. Drafts stay in this tab when storage is available." :
        `Decision by the original reviewer, ${escape(item.author)}, for ${snapshot.slice(0,12)}. Names are self-reported.`}</small>`,
    { back: cancel }, { label: labels[action], handle: async data => {
      const values = Object.fromEntries(data);
      if (choose) {
        values.start = Number(values.start);
        values.end = Number(values.end);
      }
      const next = apply(action, { id, ...values });
      await save(next.threads);
      clearDraft();
      threads = next.threads;
      if (dialog.open && form.isConnected) detail(threads.find(t => t.id === id));
    }});
    if (["ask", "reply"].includes(action)) {
      const key = audit.id && `srp.question:${audit.id}:${snapshot}:${action}:${item?.id || index}`;
      clearDraft = keepDraft(form, key, fields);
    }
    if (choose) {
      const update = () => {
        const { path, start, end } = form.elements;
        form.querySelector(".thread-preview").textContent =
          quote(sourceFor(path.value), Number(start.value), Number(end.value)) || "Choose lines in this file.";
      };
      update();
      form.addEventListener("input", update);
    }
  }

  function share() {
    let bundle;
    const form = screen("Share questions", `
      <p>Choose which questions to share. The recipient receives text, paths, line numbers, names and decision history. This file omits source fields, private notes and evidence. Review the exact contents below.</p>
      <div class="thread-list">${threads.map(t => `
        <label class="thread-check"><input type="checkbox" name="ids" value="${t.id}">
          <span>${escape(t.question)}<br><small>${location(t)}</small></span></label>`).join("")}</div>
      <label>File preview<textarea name="preview" rows="6" readonly></textarea></label>`,
    {}, { label: "Download discussion", handle: () => {
      if (!bundle) throw new Error("Select a question to share.");
      download(bundle);
      list();
    }});
    const update = () => {
      const ids = new FormData(form).getAll("ids");
      bundle = ids.length ? JSON.stringify(apply("export", { ids })) : "";
      form.elements.preview.value = bundle;
      form.querySelector("[type=submit]").disabled = !bundle;
    };
    update();
    form.addEventListener("change", update);
  }

  function receive() {
    let next, version = 0;
    const form = screen("Import discussion", `
      <p>Use a discussion for this exact snapshot. SRP only adds questions or extends matching histories. Conflicting replies stop the import.</p>
      <label>Discussion JSON<input name="discussion" type="file" accept=".json,application/json" required></label>
      <div class="thread-import" role="status"></div>`,
    {}, { label: "Apply discussion", handle: async () => {
      if (!next?.changed) throw new Error("No new decisions to apply.");
      await save(next.threads);
      threads = next.threads;
      if (dialog.open && form.isConnected) list();
    }});
    const submit = form.querySelector("[type=submit]");
    const area = form.querySelector(".thread-import");
    submit.disabled = true;
    form.elements.discussion.onchange = async event => {
      const token = ++version;
      const selected = event.target.files[0];
      next = null;
      submit.disabled = true;
      area.textContent = "";
      if (!selected) return;
      try {
        if (selected.size > 3 * 1024 * 1024) throw new Error("Discussion file exceeds 3 MiB.");
        const bundle = JSON.parse(await selected.text());
        if (token !== version || !form.isConnected) return;
        next = apply("import", { bundle });
        if (!next.changed) {
          area.textContent = "No changes. These questions are already up to date.";
          return;
        }
        const updates = next.threads.filter(t => {
          const old = threads.find(row => row.id === t.id);
          return !old || old.history.length < t.history.length;
        });
        area.innerHTML = `<p>${updates.length} updated · Names and decisions are self-reported. Inspect before saving.</p>
          ${updates.map(t => `<details><summary>${escape(t.question)} ${status(t)}</summary>
          <small>${location(t)} · Asked by ${escape(t.author)} · ${escape(t.owner || "Unassigned")}</small>
          <ol class="thread-history">${events(t)}</ol></details>`).join("")}`;
        submit.disabled = false;
      } catch (error) {
        if (token === version) area.textContent = error instanceof SyntaxError ? "Choose a valid JSON file." : error.message;
      }
    };
  }

  if (range) edit("ask");
  else list();
}
