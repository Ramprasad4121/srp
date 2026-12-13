import { checkSarif } from "../../../apps/ci/src/sarif.ts";
import { verifyGate } from "../../../verification/sarif-gate.mjs";

const cases = verifyGate(checkSarif);
console.log(`Verified ${cases.toLocaleString("en-US")} SARIF gate cases including multi-run aggregation.`);
