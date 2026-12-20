import { icon } from "./icons.js";

const providers = {
  openai: { name: "OpenAI", origin: "https://api.openai.com",
    catalog: "https://platform.openai.com/docs/models",
    guide: "Use a model ID that supports the Responses API." },
  anthropic: { name: "Anthropic", origin: "https://api.anthropic.com",
    catalog: "https://platform.claude.com/docs/en/about-claude/models/overview",
    guide: "Use a Claude model ID that supports the Messages API." },
  gemini: { name: "Gemini", origin: "https://generativelanguage.googleapis.com",
    catalog: "https://ai.google.dev/gemini-api/docs/models",
    guide: "Enter the model ID without the models/ prefix." },
  openrouter: { name: "OpenRouter", origin: "https://openrouter.ai",
    catalog: "https://openrouter.ai/models",
    guide: "Include the publisher and model name separated by a slash.", hint: "Full OpenRouter model ID" },
  ollama: { name: "Ollama", origin: "http://127.0.0.1:11434",
    catalog: "https://ollama.com/library",
    guide: "Use the installed model name and optional tag from ollama list.", hint: "Installed model name" }
};

const inputCaps = [4, 16, 32, 64, 128];
const outputCaps = [0, 256, 512, 1024, 1600, 2048, 4096];
const preferenceKey = "srp.draft.preferences.v1";
const bytes = text => new TextEncoder().encode(text).byteLength;

// Stored preferences are untrusted. Construct a fresh allowlist for both read and
// write so a future control cannot accidentally persist a key, prompt or response.
export function preferences({ provider, model, inputKiB = 16, outputTokens = 0 }) {
  if (typeof provider !== "string" || !Object.hasOwn(providers, provider)) throw new Error("Choose a provider.");
  // Avoid retaining common provider keys pasted into the model field by mistake.
  if (typeof model === "string" && /^(?:sk-|AIza)[\w-]{16}/.test(model))
    throw new Error("This looks like an API key. Enter a model ID instead.");
  const pattern = provider === "openrouter" ? /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*(?::[a-z0-9_-]+)?$/i
    : provider === "ollama" ? /^(?:[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*(?::[a-z0-9][a-z0-9_.-]*)?$/i
    : /^[a-z0-9][a-z0-9_.-]*$/i;
  if (typeof model !== "string" || model.length > 200 || !pattern.test(model)) {
    throw new Error(provider === "openrouter" ? "Enter an OpenRouter model ID in publisher/model format."
      : provider === "ollama" ? "Enter the name of an installed model, optionally followed by its tag."
      : "Enter the provider’s model ID, without a URL or path.");
  }
  if (provider === "ollama" && /(?:^|[-:/.])cloud(?:$|[-:/.])/i.test(model)) {
    throw new Error("Choose an installed Ollama model without a cloud tag.");
  }
  if (!inputCaps.includes(inputKiB) || !outputCaps.includes(outputTokens)) {
    throw new Error("Choose one of the available input and output limits.");
  }
  return { provider, model, inputKiB, outputTokens };
}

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

function providerRequest({ provider, model, outputTokens }, key, preview) {
  const { origin } = providers[provider];
  const messages = [{ role: "user", content: preview }];
  if (provider === "openai") {
    return {
      url: origin + "/v1/responses",
      headers: { Authorization: "Bearer " + key },
      body: { model, input: preview, store: false, max_output_tokens: outputTokens || undefined },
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
      body: { model, messages, max_tokens: outputTokens || 1600 },
      extract: data => data.stop_reason === "end_turn" && data.content
        .filter(item => item.type === "text")
        .map(item => item.text)
    };
  }
  if (provider === "openrouter") {
    return {
      url: origin + "/api/v1/chat/completions",
      headers: { Authorization: "Bearer " + key },
      body: { model, messages, stream: false, max_completion_tokens: outputTokens || undefined },
      extract: data => data.choices[0].finish_reason === "stop" && [data.choices[0].message.content]
    };
  }
  if (provider === "ollama") {
    return {
      url: origin + "/api/chat",
      headers: {},
      body: { model, messages, stream: false, options: { num_predict: outputTokens || 1600 } },
      extract: data => data.done === true && data.done_reason === "stop" && [data.message.content]
    };
  }
  return {
    url: `${origin}/v1beta/models/${model}:generateContent`,
    headers: { "x-goog-api-key": key },
    body: {
      contents: [{ role: "user", parts: [{ text: preview }] }],
      generationConfig: outputTokens ? { maxOutputTokens: outputTokens } : undefined
    },
    extract: data => data.candidates[0].finishReason === "STOP" && data.candidates[0].content.parts
      .filter(part => !part.thought)
      .map(part => part.text)
  };
}

function usage(provider, data) {
  const [input, output] = provider === "ollama" ? [data.prompt_eval_count, data.eval_count]
    : provider === "openrouter" ? [data.usage?.prompt_tokens, data.usage?.completion_tokens]
    : provider === "gemini" ? [data.usageMetadata?.promptTokenCount, data.usageMetadata?.candidatesTokenCount]
    : [data.usage?.input_tokens, data.usage?.output_tokens];
  return [input, output].every(n => Number.isSafeInteger(n) && n >= 0) ? { input, output } : null;
}

export async function requestHandoff(provider, model, key, preview, signal, options = {}) {
  const settings = preferences({ provider, model, inputKiB: options.inputKiB, outputTokens: options.outputTokens });
  if (provider === "ollama") {
    if (key !== "") throw new Error("Clear the key before using Ollama.");
  } else if (typeof key !== "string" || !/^[!-~]+$/.test(key)) {
    throw new Error("Enter an API key without spaces.");
  }
  if (!preview.trim()) throw new Error("Enter the text to send.");
  if (bytes(preview) > settings.inputKiB * 1024) throw new Error("Shorten the preview or increase the input limit.");
  const request = providerRequest(settings, key, preview);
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
    if (signal?.aborted) throw new Error("Request stopped. You can retry when ready.");
    if (provider === "ollama") throw new Error("Ollama is unavailable or the browser blocked local access. Choose another provider or use the manual handoff.");
    throw new Error("Could not reach this provider. Check your connection and the provider’s browser access policy.");
  }
  // Provider errors can echo private request fields. Show only local messages.
  if (provider === "ollama" && !response.ok) throw new Error("Ollama could not complete this request. Check model availability and browser access.");
  if (response.status === 401 || response.status === 403) throw new Error("Check your API key and model access.");
  if (response.status === 429) throw new Error("The provider reached a usage limit. Check your quota or try again later.");
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}. Check your model ID and preview length.`);
  try {
    const data = await response.json();
    const parts = request.extract(data);
    const text = parts.filter(part => typeof part === "string").join("\n").trim();
    if (text) {
      options.onUsage?.(usage(provider, data));
      return text;
    }
  } catch {
    // An incomplete answer or an unsupported response cannot serve as a handoff.
  }
  throw new Error("The provider returned no complete draft. Try a shorter preview or increase the output limit.");
}
function downloadDraft(text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.download = "review-handoff.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// The standalone page and the per-draft controls use the same saved defaults.
// Only the draft has a credential field or a send action.
function modelFields(prefix) {
  return `<div class="two">
    <label>Provider<select id="${prefix}-provider">
      ${Object.entries(providers).map(([id, item]) => `<option value="${id}">${item.name}</option>`).join("")}
    </select></label>
    <label>Model ID<input id="${prefix === "draft" ? "draft-model" : "model-id"}" type="text"
      maxlength="200" autocomplete="off" spellcheck="false" autocapitalize="off"></label>
  </div>`;
}

function limitFields(prefix) {
  return `<div class="two">
    <label>Input limit<select id="${prefix}-input-cap">
      ${inputCaps.map(n => `<option value="${n}">${n} KiB</option>`).join("")}
    </select></label>
    <label>Output tokens<select id="${prefix}-output-cap">
      ${outputCaps.map(n => `<option value="${n}">${n || "Default"}</option>`).join("")}
    </select></label>
  </div>`;
}

function bindPreferences(root, prefix, feedback, onProvider, onLimit) {
  const find = id => root.querySelector("#" + prefix + "-" + id);
  const provider = find("provider");
  const model = find(prefix === "draft" ? "model" : "id");
  const input = find("input-cap");
  const output = find("output-cap");
  const limits = () => ({ inputKiB: Number(input.value), outputTokens: Number(output.value) });

  function selectProvider() {
    const selected = providers[provider.value];
    model.value = "";
    model.placeholder = selected.hint || "Exact model ID";
    output.options[0].textContent = ["ollama", "anthropic"].includes(provider.value)
      ? "Default (1600)" : "Provider default";
    feedback("");
    onProvider(selected, provider.value);
  }

  function apply(saved) {
    provider.value = saved?.provider ?? "openai";
    selectProvider();
    model.value = saved?.model ?? "";
    input.value = saved?.inputKiB ?? 16;
    output.value = saved?.outputTokens ?? 0;
    onLimit?.();
  }

  function save() {
    let value;
    try {
      value = preferences({ provider: provider.value, model: model.value.trim(), ...limits() });
    } catch (error) {
      feedback(error.message, true);
      model.focus();
      return;
    }
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(value));
      model.value = value.model;
      feedback("Preferences saved in this browser.");
    } catch {
      feedback("Browser storage unavailable. Your settings were not saved.", true);
    }
  }

  function clear() {
    try {
      localStorage.removeItem(preferenceKey);
    } catch {
      feedback("Could not clear preferences. Check your browser storage settings.", true);
      return;
    }
    apply();
    feedback("Preferences cleared.");
  }

  provider.onchange = selectProvider;
  input.onchange = onLimit ?? null;
  let saved;
  let warning;
  try {
    const stored = localStorage.getItem(preferenceKey);
    if (stored !== null) saved = preferences(JSON.parse(stored));
  } catch {
    warning = "Saved preferences could not be loaded. Choose your provider and model again.";
  }
  apply(saved);
  if (warning) feedback(warning, true);
  return { provider, model, limits, save, clear };
}

export function showModelSettings(root, auditId) {
  root.innerHTML = `<section class="wrap sub model-settings">
    ${auditId ? `<a class="back" href="#/audit/${auditId}">${icon("back", 16)} Back to audit</a>` :
      '<div class="eyebrow">R12 Labs · SRP</div>'}
    <h1>Model Settings</h1>
    <p>Choose the model for <strong>Handoff → Draft handoff</strong>. Reviews and verification work without a model.</p>
    <form class="model-form">
      <fieldset>
        <legend>Drafting model</legend>
        ${modelFields("model")}
        <div class="model-guide">
          <span id="model-hint"></span>
          <a id="model-catalog" target="_blank" rel="noreferrer">View models ${icon("external", 14)}</a>
        </div>
      </fieldset>
      <fieldset>
        <legend>Request limits</legend>
        ${limitFields("model")}
        <p>SRP checks the size of your text before sending. The provider applies the output limit and any charges.</p>
      </fieldset>
      <div class="model-destination">
        <span id="model-host"></span>
        <p id="model-key-info"></p>
      </div>
      <div class="actions">
        <button type="submit" class="btn primary">Save settings</button>
        <button type="button" class="btn" id="model-clear">Clear settings</button>
        <span role="status" id="model-status"></span>
      </div>
    </form>
  </section>`;
  const form = root.querySelector(".model-form");
  const status = form.querySelector("#model-status");
  form.querySelector("#model-id").setAttribute("aria-describedby", "model-hint");
  const feedback = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle("error", error);
  };
  const controls = bindPreferences(form, "model", feedback, (selected, id) => {
    const local = id === "ollama";
    form.querySelector("#model-hint").textContent = selected.guide;
    form.querySelector("#model-catalog").href = selected.catalog;
    form.querySelector("#model-host").textContent = new URL(selected.origin).host;
    form.querySelector("#model-key-info").textContent = local
      ? "Use an installed Ollama model. No API key is needed. Check your local service’s privacy settings before sending."
      : "Enter your API key when sending a draft. Only the provider, model ID and limits are saved in this browser." +
        (id === "openrouter" ? " OpenRouter forwards your text to a model provider." : "");
  });
  form.oninput = () => feedback("");
  form.onsubmit = event => {
    event.preventDefault();
    controls.save();
  };
  form.querySelector("#model-clear").onclick = controls.clear;
}

export function openDraft(audit, dialog) {
  // Never submit the key as part of a form. Review fields and model output are text only.
  dialog.innerHTML = `<section class="handoff-draft">
    <div class="spread">
      <h2 id="dialog-title">Draft handoff</h2>
      <button type="button" aria-label="Close" id="draft-close">${icon("close", 22)}</button>
    </div>
    <div id="draft-inputs">
      ${modelFields("draft")}
      <label id="draft-key-label">API key<input id="draft-key" type="password" autocomplete="off" placeholder="Used once, then cleared" spellcheck="false" autocapitalize="off"></label>
      <label>Text to send<textarea id="draft-preview" rows="6" spellcheck="false" aria-describedby="draft-size"></textarea></label>
      <details id="draft-settings">
        <summary>Limits and preferences</summary>
        ${limitFields("draft")}
        <small>SRP checks text size before sending. Output limits are requested from the provider. Set spending limits in your provider account.</small>
        <div class="actions">
          <button type="button" class="btn" id="draft-remember">Save preferences</button>
          <button type="button" class="btn" id="draft-forget">Forget preferences</button>
        </div>
        <small>Only the provider, model ID and limits are saved in this browser.</small>
      </details>
      <small id="draft-size"></small>
      <small id="draft-destination">Remove sensitive details before sending. <span id="draft-host"></span></small>
      <div class="foot actions">
        <button type="button" class="btn" id="draft-cancel">Cancel</button>
        <button type="button" class="btn primary" id="draft-send" aria-describedby="draft-destination draft-size"></button>
      </div>
    </div>
    <div id="draft-output" hidden>
      <label>Handoff draft<textarea id="draft-result" rows="11"></textarea></label>
      <small id="draft-usage"></small>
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

  function feedback(text, error = false) {
    status.textContent = text;
    status.classList.toggle("error", error);
  }
  function size() {
    const count = bytes(preview.value);
    const limit = Number(find("input-cap").value) * 1024;
    const over = count > limit;
    find("size").textContent = `${count.toLocaleString()} / ${limit.toLocaleString()} input bytes` +
      (over ? ". Shorten the preview or increase the input limit." : "");
    find("size").classList.toggle("error", over);
    send.disabled = over;
  }
  preview.value = handoffPreview(audit);
  const { provider, model, limits, save, clear } = bindPreferences(dialog, "draft", feedback, (selected, id) => {
    key.value = "";
    const local = id === "ollama";
    const host = new URL(selected.origin).host;
    find("key-label").hidden = local;
    key.disabled = local;
    find("host").textContent = local
      ? `Sends this text and model ID to Ollama at ${host} without a key. Use an installed model and check your service’s cloud settings. Browser permission may be required.`
      : `Sends this text, model ID and key directly to ${host}. ` +
        (id === "openrouter" ? "OpenRouter forwards your prompt to a model provider. " : "") + "Provider charges may apply.";
    send.textContent = "Send to " + selected.name;
  }, size);
  find("remember").onclick = () => {
    if (key.value.trim() && model.value.includes(key.value.trim()))
      return feedback("Enter the model ID separately from the key.", true);
    save();
  };
  find("forget").onclick = clear;
  preview.oninput = size;

  send.onclick = async () => {
    if (send.disabled) return;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
    let tokens;
    const response = requestHandoff(provider.value, model.value.trim(), key.value.trim(), preview.value, signal,
      { ...limits(), onUsage: counts => { tokens = counts; } });
    key.value = "";
    const controls = inputs.querySelectorAll("input, select, textarea, button:not(#draft-cancel)");
    controls.forEach(control => { control.disabled = true; });
    feedback("Preparing handoff…");
    try {
      const text = await response;
      if (controller.signal.aborted || !dialog.open || !inputs.isConnected) return;
      result.value = text;
      inputs.hidden = true;
      find("output").hidden = false;
      find("usage").textContent = tokens
        ? `Reported usage · ${tokens.input.toLocaleString()} input tokens · ${tokens.output.toLocaleString()} output tokens`
        : "Provider did not report token counts.";
      feedback("");
      result.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      feedback(error.message, true);
    } finally {
      controls.forEach(control => { control.disabled = false; });
      key.disabled = provider.value === "ollama";
    }
  };
  find("download").onclick = () => downloadDraft(result.value);
  find("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(result.value);
      feedback("Copied.");
    } catch {
      result.select();
      feedback("Copy the selected draft using your device’s copy command.");
    }
  };
  if (!dialog.open) dialog.showModal();
  provider.focus();
}
