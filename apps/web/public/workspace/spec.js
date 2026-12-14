import { icon } from "./icons.js";

const fields = {
  fee: [
    ["amountMin", "Minimum amount", "10003"],
    ["amountMax", "Maximum amount", "10102"],
    ["rateMin", "Minimum rate (bp)", "250"],
    ["rateMax", "Maximum rate (bp)", "250"],
    ["minimumPayout", "Required minimum payout", "9753"]
  ],
  vesting: [
    ["allocation", "Total allocation", "10003"],
    ["periods", "Number of periods", "12"],
    ["cliff", "First unlock period", "3"],
    ["releaseCap", "Maximum release per period", "2500"]
  ]
};

function formula(input) {
  const round = input.rounding === "up" ? "ceil" : "floor";
  if (input.template === "fee") {
    return `Fee = ${round}(amount × rate / 10,000). Payout = amount − fee. Check conservation, rounding and the minimum payout for each whole amount and rate. Both endpoints are included. One basis point (bp) is 0.01%.`;
  }
  return `Vested = 0 before the first unlock, then ${round}(allocation × elapsed periods / periods). Check every period from 0 through the final period. The initial release includes accrued units. Check the release cap, monotonicity and final allocation.`;
}

function download(receipt) {
  const link = document.createElement("a");
  const file = new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" });
  link.href = URL.createObjectURL(file);
  link.download = "srp-" + receipt.input.template + "-" + receipt.digest.slice(0, 12) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// The worker receives the declared model and an optional snapshot digest.
// It never receives an audit object, source, notes, or model-provider settings.
export function openSpec({ dialog, audit, snapshot = null, save }) {
  const attached = audit?.spec;
  const canSave = Boolean(audit && snapshot && save);
  dialog.innerHTML = `<form class="spec-form">
    <div class="spread"><h2 id="dialog-title">Accounting models</h2>
      <button type="button" id="spec-close" aria-label="Close">${icon("close", 20)}</button></div>
    <p>Check a mathematical specification in your browser. Results apply to the declared inputs only. SRP does not execute the contract.</p>
    <fieldset>
      <legend>Specification</legend>
      <div class="spec-grid">
        <label>Template<select name="template"><option value="fee">Fee allocation</option><option value="vesting">Linear vesting</option></select></label>
        <label>Rounding<select name="rounding"><option value="down">Down (floor)</option><option value="up">Up (ceiling)</option></select></label>
        <label>Base unit<input name="unit" value="wei" maxlength="24" required spellcheck="false"></label>
        <div class="spec-fields"></div>
      </div>
      <p id="spec-formula"></p>
      <small>Use whole base units from 0 to 18,446,744,073,709,551,615. Up to 50,000 cases per run. The unit label does not convert values.</small>
    </fieldset>
    <div class="actions">
      <button class="btn primary" id="spec-run">Run model</button>
      <button type="button" class="btn" id="spec-stop" hidden>Stop</button>
      <button type="button" class="btn" id="spec-open">Replay receipt</button>
      <input type="file" id="spec-file" accept=".json,application/json" aria-label="Accounting receipt" hidden>
    </div>
    <p role="status" id="spec-status"></p>
    <div id="spec-result" hidden>
      <h3></h3><p class="spec-outcome"></p>
      <p class="spec-context"></p>
      <details><summary>Receipt details</summary><small></small><code></code></details>
      <div class="actions">
        <button type="button" class="btn primary" id="spec-attach" hidden></button>
        <button type="button" class="btn" id="spec-download">Download receipt</button>
      </div>
    </div>
    ${canSave && attached ? '<button class="text" type="button" id="spec-remove">Remove saved model receipt</button>' : ""}
  </form>`;
  const form = dialog.querySelector(".spec-form");
  const el = id => form.querySelector("#spec-" + id);
  const result = el("result");
  const status = el("status");
  const controls = form.elements;
  let worker;
  let receipt;
  let busy = false;
  let saving = false;

  function populate(input) {
    if (input) {
      for (const key of ["template", "rounding", "unit"]) controls[key].value = input[key];
    }
    form.querySelector(".spec-fields").innerHTML = fields[controls.template.value].map(([key, label, initial]) =>
      `<label>${label}<input name="${key}" value="${initial}" inputmode="numeric" maxlength="20" required></label>`
    ).join("");
    if (input) {
      for (const [key] of fields[input.template]) controls[key].value = input[key];
    }
    describe();
  }

  function describe() {
    el("formula").textContent = formula({ template: controls.template.value, rounding: controls.rounding.value });
  }

  function clear(message = "") {
    receipt = undefined;
    result.hidden = true;
    status.textContent = message;
    status.classList.remove("error");
  }

  function display(record, message) {
    receipt = record;
    const same = canSave && receipt.snapshot === snapshot;
    const counts = receipt.cases.toLocaleString() + " / " + receipt.expected.toLocaleString();
    const state = receipt.status === "passed" ? "Passed" : "Failed";
    result.querySelector("h3").textContent = state + " · " + counts + " cases evaluated";
    result.querySelector(".spec-outcome").textContent =
      (receipt.failed ? receipt.failed.toLocaleString() + " outside the rule. First case. " : "") + receipt.detail;
    const context = same ? "Associated with this snapshot." : canSave
      ? "No matching snapshot. Confirm the specification and run it here before attaching."
      : receipt.snapshot ? "Snapshot listed in receipt. No audit selected." : "Standalone calculation.";
    result.querySelector(".spec-context").textContent = context + " Confirm applicability separately.";
    result.querySelector("small").textContent = receipt.engine + " · Finite enumeration · " + receipt.input.unit +
      " · Unsigned receipt. " + receipt.assumptions;
    result.querySelector("code").textContent = [
      "Property " + receipt.property, "Model SHA-256 " + receipt.digest,
      "Snapshot " + (receipt.snapshot || "None"), "Record SHA-256 " + receipt.recordDigest
    ].join("\n");
    el("attach").textContent = attached ? "Replace saved receipt" : "Attach to audit";
    el("attach").hidden = !same || receipt.recordDigest === attached?.recordDigest;
    result.hidden = false;
    status.textContent = message;
  }

  function lock(working) {
    busy = working;
    form.querySelector("fieldset").disabled = working;
    el("open").disabled = working;
    el("run").hidden = working && !saving;
    el("run").disabled = working;
    el("stop").hidden = !working || saving;
    el("close").disabled = saving;
    el("attach").disabled = working;
    if (el("remove")) el("remove").disabled = working;
  }

  function stop() {
    worker?.terminate();
    worker = undefined;
    lock(false);
  }

  function fail(message) {
    stop();
    clear(message);
    status.classList.add("error");
  }

  function calculate(value) {
    clear(value.replay ? "Recomputing the receipt…" : "Checking the model…");
    lock(true);
    try {
      const task = new Worker(new URL("./checks.js", import.meta.url), { type: "module" });
      worker = task;
      task.onmessage = ({ data }) => {
        if (task !== worker || !dialog.open || !form.isConnected) return;
        if (data.error) return fail(data.error);
        stop();
        if (value.replay) populate(data.result.input);
        display(data.result, value.replay ? "Reproduced the saved calculation." : "Calculation finished.");
        result.scrollIntoView({ block: "nearest" });
      };
      task.onerror = () => {
        if (task === worker) fail("The calculation could not finish. Please retry.");
      };
      task.postMessage({ action: "spec", value });
    } catch {
      fail("This browser could not start the accounting worker.");
    }
  }

  async function store(record) {
    if (busy || !canSave || (record && record.snapshot !== snapshot)) return;
    if (attached && !confirm(record ? "Replace the saved accounting receipt?" : "Remove the saved accounting receipt?")) return;
    saving = true;
    lock(true);
    try {
      await save(record);
      if (form.isConnected) dialog.close();
    } catch (error) {
      status.textContent = error.message;
      status.classList.add("error");
    } finally {
      saving = false;
      lock(false);
    }
  }

  form.oninput = event => {
    if (event.target === el("file")) return;
    if (event.target === controls.template) populate();
    else describe();
    clear(attached ? "Edited inputs. The saved calculation remains unchanged." : "");
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!busy) calculate({ input: Object.fromEntries(new FormData(form)), snapshot });
  };
  el("open").onclick = () => el("file").click();
  el("file").onchange = async event => {
    const file = event.target.files[0];
    if (!file || busy) return;
    event.target.value = "";
    if (file.size > 32768) return fail("Accounting receipts are limited to 32 KiB.");
    clear("Reading the receipt…");
    lock(true);
    el("stop").hidden = true;
    try {
      const replay = JSON.parse(await file.text());
      if (dialog.open && form.isConnected) calculate({ replay });
    } catch {
      fail("Choose a JSON accounting receipt.");
    }
  };
  el("stop").onclick = () => {
    stop();
    clear("Stopped. No new result was saved.");
  };
  el("download").onclick = () => download(receipt);
  el("attach").onclick = () => store(receipt);
  if (el("remove")) el("remove").onclick = () => store(null);
  el("close").onclick = () => dialog.close();
  const preventCancel = event => { if (saving) event.preventDefault(); };
  dialog.addEventListener("cancel", preventCancel);
  dialog.addEventListener("close", () => {
    dialog.removeEventListener("cancel", preventCancel);
    stop();
  }, { once: true });

  populate(attached?.input);
  if (attached) display(attached, "Saved calculation.");
  if (!dialog.open) dialog.showModal();
  controls.template.focus();
}
