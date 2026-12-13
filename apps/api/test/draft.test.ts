import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { handoffPreview, requestHandoff } from "../../web/public/workspace/draft.js";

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
