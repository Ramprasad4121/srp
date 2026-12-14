import { cycleBar } from "./cycle.js";
import { chain, icon } from "./icons.js";
import { escape, actions, badge, progress, refs, options } from "./ui.js";
import { networks } from "./records.js";
import { extensions } from "./reviews.js";

function countLines(source) {
  let lines = 1;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") lines++;
  }
  return lines;
}

// Show exact snapshots. The first difference is a navigation aid, even if
// insertions or deletions mean later line numbers no longer correspond.
export function comparison(previous, current) {
  let start = 0;
  while (start < previous.length && previous[start] === current[start]) start++;
  const line = countLines(previous.slice(0, start));
  const panel = (title, source) => `<section><h3>${title}</h3>
    <pre tabindex="0" aria-label="${title} source"><code>${escape(source)}</code></pre></section>`;
  return `<p>First difference at line ${line}. Both versions start at the same scroll position.</p>
    <div class="comparison" data-line="${line}">${panel("Previous", previous)}${panel("Current", current)}</div>`;
}

export function review(audit, index, sample, previous, parent) {
  const file = audit.files[index];
  const remaining = audit.files.some(other => !other.reviewed && other !== file);
  const total = countLines(file.source);
  return `<section class="wrap detail">
    <a class="back" href="#/audits">${icon("back", 16)} All audits</a>
    <div class="spread audit-head">
      <div><h1>${escape(audit.name)}</h1>
        <div class="meta"><span class="network">${chain(audit.network)}${audit.network}</span>
          <code>${audit.revision ? escape(audit.revision) : "Local snapshot"}</code>${badge(audit)}
          ${audit.reviewer ? `<span>Reviewer · ${escape(audit.reviewer)}</span>` : ""}
        </div>
      </div>
      <div class="actions audit-tools">
        ${actions([["attach", audit.receipt ? "Receipt · " + audit.receipt.status : "Verification", "layers"],
                   ["update", audit.origin ? "Refresh PR" : "New revision", "plus"], ["handoff", "Handoff", "arrow"], ["export","Export","download","primary"]])}
        <button class="btn" data-action="manage" aria-label="Audit options">${icon("more")}</button>
      </div>
    </div>
    ${sample ? '<p class="hint">Example project. Edits last until you reload. Export a copy to keep your work.</p>' : ""}
    ${cycleBar(audit, parent)}
    <div class="review">
      <aside>
        <div class="files-head"><h3>Files reviewed</h3>${progress(audit)}</div>
        <div class="paths">
          ${audit.files.map((item, i) => `<button data-file="${i}" ${i === index ? 'aria-current="true"' : ""}>
            ${icon(item.reviewed ? "checked" : "file", 16)}<span>${escape(item.path)}</span>${item.inherited ? "<em>Prior</em>" : ""}
          </button>`).join("")}
        </div>
      </aside>
      <div class="editor">
        <div class="spread file-bar"><strong>${escape(file.path)}</strong>
          <div class="actions">
          ${previous && previous.source !== file.source ? actions([["compare","Compare","code"]]) : ""}
          ${remaining ? actions([["next","Next unread","arrow"]]) : ""}
          ${actions([["mark",file.reviewed ? "Reopen file" : "Mark reviewed", "check",file.reviewed ? "" : "primary"]])}
          </div>
        </div>
        <div class="source" tabindex="0" aria-label="Source code">
          ${total <= 3000 ? `<pre class="gutter" aria-hidden="true">${Array.from({length:total}, (_,i) => `<button type="button" tabindex="-1" title="Ask about line ${i+1}" data-line="${i+1}">${i+1}</button>`).join("")}</pre>` : ""}
          <pre><code>${escape(file.source)}</code></pre>
        </div>
        <div class="notes">
          <label for="note">Review notes</label>
          <textarea id="note" rows="4" maxlength="8000" placeholder="Record a decision, line reference, or question for the author."></textarea>
          <div class="spread">
            <div class="actions">
              <button class="text" data-action="cite">Add reference ${icon("plus",16)}</button>
              <span id="note-status" role="status"></span>
            </div>
            <button class="btn" data-action="note" disabled>Save note</button>
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

export function sourceForm(previous) {
  return `<label>Project name<input name="name" required maxlength="90" placeholder="My project" value="${escape(previous?.name ?? "")}"></label>
    <div class="two">
      <label>Network<select name="network">${options(networks, previous?.network)}</select></label>
      <label>Git revision (optional)<input name="revision" type="text" maxlength="64" pattern="[0-9a-fA-F]{7,64}" title="7 to 64 hexadecimal characters" placeholder="Commit SHA"></label>
    </div>
    <label>Build context (optional)<input name="build" maxlength="120" placeholder="Compiler, dependencies or build profile" value="${escape(previous?.build || "")}"></label>
    ${previous ? "<p>Select the full new snapshot. Changing the project name, network or build context starts a fresh review. Within the same context, only identical files at identical paths keep review marks.</p>" : ""}
    <div class="drop">
      <strong>Contract sources</strong>
      <p>Solidity, Rust, Vyper, Move, Cairo and Yul<br>Up to 300 files and 4 MiB combined</p>
      <div class="actions">
        ${actions([["files", "Choose files", "file"],["folder","Choose folder","folder"]])}
      </div>
      <input type="file" id="files" accept="${extensions}" multiple hidden>
      <input type="file" id="folder" webkitdirectory multiple hidden>
      <p id="selection" role="status"></p>
    </div>
    <small>Stored in this browser on this device. Export JSON for a backup.</small>`;
}

export function citationForm() {
  return `<p>Add a source to the current file’s notes.</p>
    <label>Reference<select id="reference">${options([...refs.map(([title]) => title), "Other"])}</select></label>
    <label>Source URL<input name="url" type="url" pattern="https?://.+" required value="${refs[0][1]}" placeholder="https://"></label>
    <label>Context (optional)<input name="context" maxlength="300" placeholder="What does this support?"></label>`;
}
