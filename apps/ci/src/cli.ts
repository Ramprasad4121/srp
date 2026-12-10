#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { SRP_VERSION } from "../../../packages/core/src/metadata.ts";
import { checkSarif, severityRank } from "./sarif.ts";

const HELP = `srp-ci ${SRP_VERSION}

Usage:
  srp-ci check [path] [--fail-on <severity>]
  srp-ci --version

Read a SARIF 2.1.0 report from srp.sarif by default. Use - for stdin.
Thresholds: none, low, medium, high (default), critical.
Exit codes: 0 passed, 1 threshold reached, 2 invalid input.`;

function main(args: string[]): number {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "fail-on": { type: "string", default: "high" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.version) {
    console.log(SRP_VERSION);
    return 0;
  }
  if (values.help || !args.length) {
    console.log(HELP);
    return 0;
  }
  const [command, path = "srp.sarif", ...extras] = positionals;
  if (command !== "check" || extras.length) throw new Error("Use srp-ci check [path] or srp-ci --help");
  const threshold = values["fail-on"];
  if (threshold !== "none" && (!Object.hasOwn(severityRank, threshold) || threshold === "informational")) {
    throw new Error("--fail-on must be one of none, low, medium, high, critical");
  }
  const report = JSON.parse(readFileSync(path === "-" ? 0 : path, "utf8"));
  const gateEnabled = threshold !== "none";
  const result = checkSarif(report, gateEnabled ? severityRank[threshold] : Infinity);
  const gate = gateEnabled ? `${result.blocking} at or above ${threshold}` : "severity gate disabled";
  console.log(`SRP CI: ${result.active} active, ${result.suppressed} suppressed, ${gate}.`);
  return result.blocking > 0 ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`srp-ci: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
