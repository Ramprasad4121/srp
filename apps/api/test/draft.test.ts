import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { handoffPreview, preferences, requestHandoff } from "../../web/public/workspace/draft.js";

test("only saved notes and progress enter the handoff preview", () => {
  const preview = handoffPreview({
    name: "Project A", revision: "abcf123", receipt: { detail: "Private receipt" },
    files: [
      { path: "Account.sol", source: "contract Account {}", note: "Confirm display units.", reviewed: true },
      { path: "pool.rs", source: "struct Pool {}", note: "", reviewed: false }
    ]
  });
  assert.match(preview, /1 of 2 files marked reviewed/);
  assert.match(preview, /Confirm display units/);
  assert.doesNotMatch(preview, /Project A|abcf123|Private receipt|Account|pool|Pool/);
});

const model = "sample-model.1";
const preview = "User-edited handoff text\nwith a line break";
const draft = "Please confirm the chosen display units.";
const messages = [{ role: "user", content: preview }];
const cases = [
  {
    provider: "openai",
    url: "https://api.openai.com/v1/responses",
    header: "authorization",
    body: { model, input: preview, store: false },
    answer: { status: "completed", output: [
      { type: "reasoning" },
      { type: "message", content: [{ type: "output_text", text: draft }] }
    ] }
  },
  {
    provider: "anthropic",
    url: "https://api.anthropic.com/v1/messages",
    header: "x-api-key",
    body: { model, messages, max_tokens: 1600 },
    answer: { stop_reason: "end_turn", content: [{ type: "text", text: draft }] }
  },
  {
    provider: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/models/sample-model.1:generateContent",
    header: "x-goog-api-key",
    body: { contents: [{ role: "user", parts: [{ text: preview }] }] },
    answer: { candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "internal" }, { text: draft }] } }] }
  }
];

for (const { provider, url, header, body, answer } of cases) {
  test(`${provider} sends the exact preview to its fixed endpoint with a header-only key`, async t => {
    const key = randomUUID();
    const signal = new AbortController().signal;
    const request = t.mock.method(globalThis, "fetch", async () => Response.json(answer));
    assert.equal(await requestHandoff(provider, model, key, preview, signal), draft);
    assert.equal(request.mock.callCount(), 1);
    const [target, options] = request.mock.calls[0].arguments as [string, RequestInit];
    assert.equal(target, url);
    assert.equal(options.method, "POST");
    assert.equal(options.signal, signal);
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.deepEqual(JSON.parse(String(options.body)), body);
    assert.equal(new Headers(options.headers).get(header), provider === "openai" ? "Bearer " + key : key);
  });
}

test("missing or invalid input stops before a network request", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const key = randomUUID();
  for (const invalid of [
    ["other", model, key, preview], ["gemini", "../test", key, preview],
    ["openai", "", key, preview], ["openai", model, "", preview],
    ["anthropic", model, key, " "]
  ]) {
    await assert.rejects(requestHandoff(...invalid));
  }
  assert.equal(request.mock.callCount(), 0);
});

test("provider failures keep both headers and raw server responses out of errors", async t => {
  const key = randomUUID();
  for (const code of [400, 401, 403, 429, 500]) {
    const request = t.mock.method(globalThis, "fetch", async () => new Response(key, { status: code }));
    await assert.rejects(requestHandoff("openai", model, key, preview), (error: Error) => !error.message.includes(key));
    request.mock.restore();
  }
  t.mock.method(globalThis, "fetch", async () => { throw new Error(key); });
  await assert.rejects(requestHandoff("openai", model, key, preview), /Could not reach/);
  await assert.rejects(requestHandoff("openai", model, key, preview, AbortSignal.abort()), /stopped/);
});

test("empty or incomplete answers are never shown as drafts", async t => {
  for (const item of cases) {
    const partial = { ...item.answer, status: "incomplete", stop_reason: "max_tokens", candidates: [] };
    const request = t.mock.method(globalThis, "fetch", async () => Response.json(partial));
    await assert.rejects(requestHandoff(item.provider, model, randomUUID(), preview), /no complete draft/);
    request.mock.restore();
  }
});

test("OpenRouter accepts a routed model and reports usage without forwarding extra fields", async t => {
  const key = randomUUID();
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ finish_reason: "stop", message: { content: draft } }],
    usage: { prompt_tokens: 25, completion_tokens: 7, extra: "ignored" }
  }));
  const onUsage = t.mock.fn();
  const slug = "publisher/small-1.2:free";
  assert.equal(await requestHandoff("openrouter", slug, key, preview, undefined, { outputTokens: 512, onUsage }), draft);
  const [url, options] = request.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(new Headers(options.headers).get("authorization"), "Bearer " + key);
  assert.deepEqual(JSON.parse(String(options.body)), { model: slug, messages, stream: false, max_completion_tokens: 512 });
  assert.deepEqual(onUsage.mock.calls[0].arguments, [{ input: 25, output: 7 }]);
});

test("Ollama only posts an explicit non-streaming chat to loopback, without a key", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({
    done: true, done_reason: "stop", message: { content: draft, thinking: "ignored" },
    prompt_eval_count: 25, eval_count: 7
  }));
  const onUsage = t.mock.fn();
  const slug = "local/example:2b";
  assert.equal(await requestHandoff("ollama", slug, "", preview, undefined, { outputTokens: 256, onUsage }), draft);
  const [url, options] = request.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, "http://127.0.0.1:11434/api/chat");
  assert.deepEqual(options.headers, { "Content-Type": "application/json" });
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.deepEqual(JSON.parse(String(options.body)), { model: slug, messages, stream: false, options: { num_predict: 256 } });
  assert.deepEqual(onUsage.mock.calls[0].arguments, [{ input: 25, output: 7 }]);
});

test("incomplete and blocked router or local responses stay out of the draft", async t => {
  for (const [provider, id, token, answer] of [
    ["ollama", "model", "", { done: true, done_reason: "length", message: { content: draft } }],
    ["openrouter", "org/model", randomUUID(), { choices: [{ finish_reason: "length", message: { content: draft } }] }]
  ] as const) {
    const request = t.mock.method(globalThis, "fetch", async () => Response.json(answer));
    await assert.rejects(requestHandoff(provider, id, token, preview), /no complete draft/);
    request.mock.restore();
  }
  t.mock.method(globalThis, "fetch", async () => { throw new Error("offline"); });
  await assert.rejects(requestHandoff("ollama", "installed", "", preview), /blocked local access/);
});

test("only explicit provider preferences survive normalization", () => {
  const allowed = { provider: "openrouter", model: "vendor/text", inputKiB: 4, outputTokens: 1024 };
  assert.deepEqual(preferences({ ...allowed, apiKey: randomUUID(), preview, result: draft, endpoint: "https://example.invalid" }), allowed);
  assert.throws(() => preferences({ ...allowed, provider: "unknown" }));
  assert.throws(() => preferences({ ...allowed, inputKiB: 6 }));
  assert.throws(() => preferences({ ...allowed, outputTokens: 1.5 }));
});

test("invalid slugs, local cloud tags, local keys and excess UTF-8 bytes never reach fetch", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const key = randomUUID();
  for (const invalid of [
    ["openrouter", "missing-publisher", key, preview],
    ["openrouter", "org/model/path", key, preview],
    ["ollama", "model:cloud", "", preview],
    ["ollama", "model:2b-cloud", "", preview],
    ["ollama", "model", key, preview],
    ["ollama", "https://example.com", "", preview]
  ]) await assert.rejects(requestHandoff(...invalid));
  await assert.rejects(requestHandoff("openai", model, key, "€".repeat(1366), undefined, { inputKiB: 4 }), /input limit/);
  assert.equal(request.mock.callCount(), 0);
});

test("output cap and provider usage normalization work for the original adapters", async t => {
  for (const { provider, answer } of cases) {
    const request = t.mock.method(globalThis, "fetch", async () => Response.json({
      ...answer,
      usage: { input_tokens: 8, output_tokens: 2 },
      usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 2 }
    }));
    const onUsage = t.mock.fn();
    await requestHandoff(provider, model, randomUUID(), "€".repeat(1365) + "!", undefined, { inputKiB: 4, outputTokens: 512, onUsage });
    const [, options] = request.mock.calls[0].arguments as [string, RequestInit];
    const parsed = JSON.parse(String(options.body));
    assert.equal(provider === "openai" ? parsed.max_output_tokens : provider === "anthropic"
      ? parsed.max_tokens : parsed.generationConfig.maxOutputTokens, 512);
    assert.deepEqual(onUsage.mock.calls[0].arguments, [{ input: 8, output: 2 }]);
    request.mock.restore();
  }
});

test("common credential formats are rejected when pasted into Model ID", () => {
  for (const prefix of ["sk-proj-", "sk-ant-", "sk-or-", "AIza"]) {
    assert.throws(() => preferences({ provider: "openai", model: prefix + "x".repeat(30) }), /API key/);
  }
});
