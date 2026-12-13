import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkSarif } from "../apps/ci/src/sarif.ts";
import { verifyGate, GateMismatch } from "./sarif-gate.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const runner = "verification/verify.mjs";
const model = "verification/fee-split.smt2";
const gate = ["verification/sarif-gate.mjs", "apps/ci/src/sarif.ts"];

function digest(paths) {
  const hash = createHash("sha256");
  for (const path of [runner, ...paths]) {
    const contents = readFileSync(root + path);
    hash.update(`${path}\0${contents.length}\0`).update(contents);
  }
  return hash.digest("hex");
}

function revision() {
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  const changes = git("status", "--porcelain", "--untracked-files=all", "--", runner, model, ...gate);
  if (changes.status !== 0 || changes.stdout) return null;
  const head = git("rev-parse", "--verify", "HEAD");
  return head.status === 0 ? head.stdout.trim() : null;
}

export function proveFeeSplit(source) {
  const options = { encoding: "utf8", timeout: 15_000 };
  const version = spawnSync("z3", ["--version"], options);
  if (version.status !== 0) {
    return { engine: "Z3", status: "incomplete", detail: "Z3 unavailable. Install z3-solver and add z3 to PATH." };
  }
  const engine = version.stdout.trim();
  const proof = spawnSync("z3", ["-in", "-smt2"], { ...options, input: source });
  if (proof.status !== 0 || proof.stderr) {
    const reason = proof.error?.message || proof.stderr || proof.stdout || proof.signal;
    return { engine, status: "incomplete", detail: `Z3 could not finish: ${reason}`.slice(0, 600) };
  }
  const answers = proof.stdout.trim().split(/\s+/).join(" ");
  if (answers === "sat unsat") {
    return { engine, status: "passed", detail: "The domain is nonempty. The negated allocation property is unsatisfiable." };
  }
  if (answers === "sat sat") {
    const witness = spawnSync("z3", ["-in", "-smt2"], {
      ...options,
      input: source + "\n(get-value (amount rate fee payout))\n",
    });
    const values = witness.status === 0 ? witness.stdout.trim().split("\n").slice(2).join(" ") : "";
    const detail = `Z3 found an allocation outside the stated property. ${values}`.trim();
    return { engine, status: "failed", detail };
  }
  return { engine, status: "incomplete", detail: `Expected sat then unsat. Solver returned ${answers || "no answer"}.` };
}

function checkCounts() {
  try {
    const cases = verifyGate(checkSarif);
    return { cases, status: "passed", detail: "Counts matched the policy for every combination and one multi-run report." };
  } catch (error) {
    return { cases: null, status: error instanceof GateMismatch ? "failed" : "incomplete", detail: error.message };
  }
}

export function summarize(checks) {
  if (checks.some(check => check.status === "failed")) return "failed";
  if (checks.length !== 2 || checks.some(check => check.status !== "passed")) return "incomplete";
  return "passed";
}

function verify() {
  const commit = revision();
  const checks = [
    {
      id: "fee-split",
      title: "Fee split accounting",
      method: "smt",
      scope: "Prove conservation, floor rounding and uint256 bounds for the reference fee split.",
      assumptions: [
        "The amount is an unsigned 256-bit integer and the rate is 0 to 10,000 basis points.",
        "Division rounds down. The model covers arithmetic only, excluding token transfers and deployed code."
      ],
      cases: null,
      digest: digest([model]),
      ...proveFeeSplit(readFileSync(root + model, "utf8"))
    },
    {
      id: "sarif-gate",
      title: "SARIF gate counts",
      method: "exhaustive",
      scope: "Check active, suppressed and blocking totals against the finite policy model.",
      assumptions: [
        "One inline rule and result per combination, plus one aggregation report.",
        "Only the listed scores, levels, kinds, baselines, suppressions and thresholds are covered."
      ],
      engine: `Node ${process.version}`,
      digest: digest(gate),
      ...checkCounts()
    }
  ];
  return {
    schemaVersion: "srp.verification/v1",
    generatedAt: new Date().toISOString(),
    revision: commit,
    status: summarize(checks),
    checks
  };
}

function main() {
  const { values } = parseArgs({ options: { out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log("Usage: npm run verify -- [--out verification.json]");
    return;
  }
  if (values.out !== undefined && !values.out.endsWith(".json")) throw new Error("--out expects a .json path");
  const receipt = verify();
  for (const check of receipt.checks) {
    const count = check.cases === null ? "" : ` (${check.cases} cases)`;
    console.log(`[${check.status}] ${check.title}${count}: ${check.detail}`);
  }
  if (values.out) {
    const temp = `${values.out}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
      renameSync(temp, values.out);
    } finally {
      rmSync(temp, { force: true });
    }
    console.log(`Receipt: ${values.out}`);
  }
  process.exitCode = { passed: 0, failed: 1, incomplete: 2 }[receipt.status];
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
