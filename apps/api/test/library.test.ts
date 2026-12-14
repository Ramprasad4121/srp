import assert from "node:assert/strict";
import test from "node:test";
import { refs, referenceLibrary } from "../../web/public/workspace/library.js";

test("the citation picker and community library share the same attributed links", () => {
  const html = referenceLibrary();
  assert.equal(refs[0][1], "https://solodit.xyz/");
  assert.equal(refs[1][1], "https://github.com/pashov/ai-web3-security");
  for (const [title, url] of refs) {
    assert.equal(new URL(url).protocol, "https:");
    assert.ok(html.includes(`href="${url}" target="_blank" rel="noreferrer">${title}`));
  }
  assert.equal(new Set(refs.map(([, url]) => url)).size, refs.length);
  assert.equal(html.match(/<textarea readonly/g)?.length, 2);
  assert.match(html, /Original examples by R12 Labs/);
});
