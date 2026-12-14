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
  <section class="panel review-examples">
    <h2>Review examples</h2>
    <p>Original examples by R12 Labs. Replace the sample values with your own before adding them to a review.</p>
    <details>
      <summary>Hand off a question at an exact revision</summary>
      <p>Use a permanent link to a line range in a commit. A moving branch link can take the next reviewer to different text. See GitHub Docs above.</p>
      <label>Example note<textarea readonly rows="5">At revision 17af324, Units.sol lines 41–44 describe the display precision. The author proposed six decimal places. The reviewer still needs to confirm this choice on the next revision. See [commit link with line range].</textarea></label>
    </details>
    <details>
      <summary>Specify units and rounding for an allocation</summary>
      <p>The ERC-20 specification makes decimals optional. Record the unit assumption explicitly. A single example illustrates the arithmetic for that input only.</p>
      <label>Example note<textarea readonly rows="5">The amount uses integer base units. Round the fee down after multiplying by 250 and dividing by 10,000. For 10,003 units this gives a 250-unit fee and 9,753-unit payout. Confirm the display precision separately.</textarea></label>
    </details>
  </section>`;
}
