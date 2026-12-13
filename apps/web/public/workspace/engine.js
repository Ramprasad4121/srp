// The browser, the verification worker and the compatibility tests use the same binary.
const url = new URL("./srp.wasm", import.meta.url);
async function load() {
  if (url.protocol === "file:" && typeof process !== "undefined") {
    const { readFile } = await import("node:fs/promises");
    return readFile(url);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load the SRP review engine.");
  return response.arrayBuffer();
}

const { instance } = await WebAssembly.instantiate(await load());
const engine = instance.exports;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function run(action, value) {
  const bytes = encoder.encode(JSON.stringify({ action, value }));
  const offset = engine.prepare(bytes.length);
  new Uint8Array(engine.memory.buffer, offset, bytes.length).set(bytes);
  const result = engine.run();
  const response = JSON.parse(decoder.decode(new Uint8Array(engine.memory.buffer, result, engine.response_len())));
  if (response.error) throw new Error(response.error);
  return response.value;
}
