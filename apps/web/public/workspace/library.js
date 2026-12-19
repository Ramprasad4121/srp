import { icon } from "./icons.js";

// Ordered citations are also used by the file editor. Keep both existing entries
// first so the selector and its default URL stay familiar.
export const refs = [
  ["Solodit", "https://solodit.xyz/"],
  ["Pashov · ai-web3-security", "https://github.com/pashov/ai-web3-security"],
  ["GitHub Docs · Permanent links to code", "https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files"],
  ["Ethereum · ERC-20 token standard", "https://eips.ethereum.org/EIPS/eip-20"],
  ["IETF · RFC 3339 timestamps", "https://www.rfc-editor.org/rfc/rfc3339"]
];

export function referenceLibrary() {
  return `<section class="panel">
    <h2>Community references</h2>
    <p>Use Add reference in a file to cite the source of a decision. Include the exact section and explain how it applies. Each link opens the publisher’s site.</p>
    ${refs.map(([title, url]) => `<a class="resource" href="${url}" target="_blank" rel="noreferrer">${title}${icon("external")}</a>`).join("")}
  </section>
  <section class="panel">
    <h2>Document a decision</h2>
    <p>Link the exact commit and line range so another reviewer can reopen the same code. Record the assumption you checked and any question that remains open.</p>
    <p>For accounting rules, include the base unit, precision and rounding direction. Attach the verification receipt to the revision you tested.</p>
  </section>`;
}
