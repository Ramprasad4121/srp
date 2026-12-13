import assert from "node:assert/strict";

const kinds = [undefined, "fail", "pass", "informational", "open", "review", "notApplicable"];
const baselines = [undefined, "absent", "new", "unchanged", "updated"];
const suppressions = [
  undefined,
  [],
  [{ status: "underReview" }],
  [{ status: "rejected" }],
  [{ status: "accepted" }],
  [{ status: "rejected" }, { status: "accepted" }],
];
const scores = [
  [undefined, undefined],
  [0, 0],
  ["0.1", 1],
  [3.99, 1],
  [4, 2],
  [6.99, 2],
  [7, 3],
  ["8.99", 3],
  [9, 4],
  [10, 4],
];
const levels = [[undefined, undefined], ["none", 0], ["note", 1], ["warning", 2], ["error", 3]];
// The core accepts rank zero. The CLI uses Infinity for --fail-on none.
const thresholds = [0, 1, 2, 3, 4, Infinity];

function* combinations(dimensions) {
  if (dimensions.length === 0) {
    yield [];
    return;
  }
  const [dimension, ...remaining] = dimensions;
  for (const value of dimension) {
    for (const rest of combinations(remaining)) yield [value, ...rest];
  }
}

function makeRun(rule, results) {
  return { tool: { driver: { name: "verification model", rules: [rule] } }, results };
}

function makeReport(runs) {
  return { version: "2.1.0", runs };
}

export class GateMismatch extends Error {}

export function verifyGate(evaluate) {
  let cases = 0;

  function expectCounts(report, threshold, expected) {
    cases++;
    try {
      assert.deepEqual(evaluate(report, threshold), expected);
    } catch (error) {
      const input = { threshold: threshold === Infinity ? "disabled" : threshold, report };
      throw new GateMismatch(`Case ${cases}: ${JSON.stringify(input)}\n${error.message}`);
    }
  }

  const dimensions = [kinds, baselines, suppressions, scores, scores, levels, levels];
  for (const [kind, baselineState, suppressionList, resultScore, ruleScore, resultLevel, ruleLevel] of combinations(dimensions)) {
    const result = {
      ruleId: "example",
      kind,
      baselineState,
      suppressions: suppressionList,
      level: resultLevel[0],
      properties: { "security-severity": resultScore[0] },
    };
    const rule = {
      id: "example",
      defaultConfiguration: { level: ruleLevel[0] },
      properties: { "security-severity": ruleScore[0] },
    };
    const report = makeReport([makeRun(rule, [result])]);
    const presentFailure = (kind === undefined || kind === "fail") && baselineState !== "absent";
    const suppressed = presentFailure && (suppressionList ?? []).some(({ status }) => status === "accepted");
    const active = presentFailure && !suppressed;
    const effectiveRank = resultScore[1] ?? ruleScore[1] ?? resultLevel[1] ?? ruleLevel[1] ?? 2;

    for (const threshold of thresholds) {
      expectCounts(report, threshold, {
        active: Number(active),
        suppressed: Number(suppressed),
        blocking: Number(active && effectiveRank >= threshold),
      });
    }
  }

  const rule = { id: "example" };
  const report = makeReport([
    makeRun(rule, [{ level: "error" }, { level: "warning" }]),
    makeRun(rule, [{ suppressions: [{ status: "accepted" }] }, { baselineState: "absent" }]),
  ]);
  expectCounts(report, 3, { active: 2, suppressed: 1, blocking: 1 });

  // A truncated domain must never be reported as a complete run.
  assert.equal(cases, 3_150_001, "Unexpected SARIF coverage. Review the declared finite domain.");
  return cases;
}
