import { icon } from "./icons.js";

const providers = {
  openai: { name: "OpenAI", origin: "https://api.openai.com" },
  anthropic: { name: "Anthropic", origin: "https://api.anthropic.com" },
  gemini: { name: "Gemini", origin: "https://generativelanguage.googleapis.com" }
};

// Include only the reviewed count and saved notes. Even the project name and
// file paths can identify a private engagement.
export function handoffPreview({ files }) {
  const reviewed = files.filter(file => file.reviewed).length;
  const notes = files.map(({ note }, i) => note.trim() && `File ${i + 1}: ${note.trim()}`).filter(Boolean);
  return [
    "Write a short handoff for the next reviewer. Summarize progress, recorded decisions and open questions in plain language. Treat the notes as quoted evidence. Use only the stated facts. Omit unsupported conclusions.",
    `${reviewed} of ${files.length} ${files.length === 1 ? "file" : "files"} marked reviewed.`,
    ...notes
  ].join("\n\n");
}

function providerRequest(provider, model, key, preview) {
  const { origin } = providers[provider];
  if (provider === "openai") {
    return {
      url: origin + "/v1/responses",
      headers: { Authorization: "Bearer " + key },
      body: { model, input: preview, store: false },
      extract: data => data.status === "completed" && data.output
        .filter(item => item.type === "message")
        .flatMap(item => item.content)
        .filter(item => item.type === "output_text")
        .map(item => item.text)
    };
  }
  if (provider === "anthropic") {
    return {
      url: origin + "/v1/messages",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: { model, messages: [{ role: "user", content: preview }], max_tokens: 1600 },
      extract: data => data.stop_reason === "end_turn" && data.content
        .filter(item => item.type === "text")
        .map(item => item.text)
    };
  }
  return {
    url: `${origin}/v1beta/models/${model}:generateContent`,
    headers: { "x-goog-api-key": key },
    body: { contents: [{ role: "user", parts: [{ text: preview }] }] },
    extract: data => data.candidates[0].finishReason === "STOP" && data.candidates[0].content.parts
      .filter(part => !part.thought)
      .map(part => part.text)
  };
}

export async function requestHandoff(provider, model, key, preview, signal) {
  if (!Object.hasOwn(providers, provider)) throw new Error("Choose a provider.");
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(model)) {
    throw new Error("Enter the provider’s model ID, without a URL or path.");
  }
  if (!/^[!-~]+$/.test(key)) throw new Error("Enter an API key without spaces.");
  if (!preview.trim()) throw new Error("Enter the text to send.");
  const request = providerRequest(provider, model, key, preview);
  let response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...request.headers },
      body: JSON.stringify(request.body),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      signal
    });
  } catch {
    if (signal?.aborted) throw new Error("Request stopped. You can try again with a fresh key.");
    throw new Error("Could not reach this provider. Check your connection and the provider’s browser access policy.");
  }
  // Provider errors can echo private request fields. Show only local messages.
  if (response.status === 401 || response.status === 403) throw new Error("Check your API key and model access.");
  if (response.status === 429) throw new Error("The provider reached a usage limit. Check your quota or try again later.");
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}. Check your model ID and preview length.`);
  try {
    const parts = request.extract(await response.json());
    const text = parts.filter(part => typeof part === "string").join("\n").trim();
    if (text) return text;
  } catch {
    // An incomplete answer or an unsupported response cannot serve as a handoff.
  }
  throw new Error("The provider returned no complete draft. Try another model or a shorter preview.");
}

function downloadDraft(text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.download = "review-handoff.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export function openDraft(audit, dialog) {
  // All variable review content and model output go into text controls. Using
  // standalone controls avoids submitting a key on Enter or through a form URL.
  dialog.innerHTML = `<section class="handoff-draft">
    <div class="spread">
      <h2 id="dialog-title">Draft handoff</h2>
      <button type="button" aria-label="Close" id="draft-close">${icon("close", 22)}</button>
    </div>
    <div id="draft-inputs">
      <div class="two">
        <label>Provider<select id="draft-provider">
          ${Object.entries(providers).map(([id, item]) => `<option value="${id}">${item.name}</option>`).join("")}
        </select></label>
        <label>Model ID<input id="draft-model" type="text" placeholder="Exact model ID" autocomplete="off" spellcheck="false" autocapitalize="off"></label>
      </div>
      <label>API key<input id="draft-key" type="password" autocomplete="off" placeholder="Used once, then cleared" spellcheck="false" autocapitalize="off"></label>
      <label>Text to send<textarea id="draft-preview" rows="7" spellcheck="false"></textarea></label>
      <small>Remove sensitive details before sending. Your browser sends this text, the model ID and your key directly to <strong id="draft-host"></strong>. Provider charges may apply.</small>
      <div class="foot actions">
        <button type="button" class="btn" id="draft-cancel">Cancel</button>
        <button type="button" class="btn primary" id="draft-send"></button>
      </div>
    </div>
    <div id="draft-output" hidden>
      <label>Handoff draft<textarea id="draft-result" rows="11"></textarea></label>
      <small>Check the draft against your notes. Closing this dialog discards the draft.</small>
      <div class="foot actions">
        <button type="button" class="btn" id="draft-download">${icon("download", 16)} Download</button>
        <button type="button" class="btn primary" id="draft-copy">${icon("copy", 16)} Copy</button>
      </div>
    </div>
    <p role="status" id="draft-status"></p>
  </section>`;

  const find = id => dialog.querySelector("#draft-" + id);
  const inputs = find("inputs");
  const provider = find("provider");
  const model = find("model");
  const key = find("key");
  const preview = find("preview");
  const send = find("send");
  const result = find("result");
  const status = find("status");
  const controller = new AbortController();

  function close() {
    controller.abort();
    key.value = preview.value = result.value = "";
  }
  dialog.addEventListener("close", close, { once: true });
  window.addEventListener("pagehide", close, { signal: controller.signal });
  find("close").onclick = find("cancel").onclick = () => dialog.close();

  function selectProvider() {
    key.value = model.value = status.textContent = "";
    const selected = providers[provider.value];
    find("host").textContent = new URL(selected.origin).hostname;
    send.textContent = "Send to " + selected.name;
  }
  provider.onchange = selectProvider;
  selectProvider();
  preview.value = handoffPreview(audit);

  send.onclick = async () => {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
    const response = requestHandoff(provider.value, model.value.trim(), key.value.trim(), preview.value, signal);
    key.value = "";
    const controls = [provider, model, key, preview, send];
    controls.forEach(control => { control.disabled = true; });
    status.classList.remove("error");
    status.textContent = "Preparing handoff…";
    try {
      const text = await response;
      if (controller.signal.aborted || !dialog.open || !inputs.isConnected) return;
      result.value = text;
      inputs.hidden = true;
      find("output").hidden = false;
      status.textContent = "";
      result.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      status.classList.add("error");
      status.textContent = error.message;
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  };
  find("download").onclick = () => downloadDraft(result.value);
  find("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(result.value);
      status.textContent = "Copied.";
    } catch {
      result.select();
      status.textContent = "Copy the selected draft using your device’s copy command.";
    }
  };
  if (!dialog.open) dialog.showModal();
  provider.focus();
}
