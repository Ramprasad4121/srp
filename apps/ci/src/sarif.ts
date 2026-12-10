export const severityRank: Record<string, number> = { informational: 0, low: 1, medium: 2, high: 3, critical: 4 };

const LEVEL_RANK: Record<string, number> = { none: 0, note: 1, warning: 2, error: 3 };
const RESULT_KINDS = new Set(["fail", "pass", "informational", "open", "review", "notApplicable"]);

type Fields = Record<string, unknown>;

function fields(value: unknown, label: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Fields;
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
}

function optionalList(object: Fields, key: string): unknown[] {
  return object[key] === undefined ? [] : list(object[key], key);
}

function securityScore(object: Fields): number | undefined {
  if (object.properties === undefined) return undefined;
  const value = fields(object.properties, "properties")["security-severity"];
  if (value === undefined) return undefined;
  const score = typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 10) {
    throw new Error("security-severity must be a score from 0 to 10");
  }
  if (score >= 9) return severityRank.critical;
  if (score >= 7) return severityRank.high;
  if (score >= 4) return severityRank.medium;
  return score > 0 ? severityRank.low : severityRank.informational;
}

function rankForResult(result: Fields, rule: Fields): number {
  const defaults = rule.defaultConfiguration === undefined ? {} : fields(rule.defaultConfiguration, "rule defaultConfiguration");
  const { level: defaultLevel = "warning" } = defaults;
  const { level = defaultLevel } = result;
  if (typeof level !== "string" || !Object.hasOwn(LEVEL_RANK, level)) throw new Error("invalid SARIF result level");
  return securityScore(result) ?? securityScore(rule) ?? LEVEL_RANK[level];
}

export function checkSarif(input: unknown, threshold: number) {
  const report = fields(input, "SARIF report");
  if (report.version !== "2.1.0") throw new Error("expected SARIF version 2.1.0");
  const runs = list(report.runs, "runs");
  if (!runs.length) throw new Error("expected at least one SARIF run");
  const totals = { active: 0, suppressed: 0, blocking: 0 };

  for (const [index, value] of runs.entries()) {
    const run = fields(value, `runs[${index}]`);
    const external = run.externalPropertyFileReferences === undefined ? {} : fields(run.externalPropertyFileReferences, "externalPropertyFileReferences");
    if (external.driver || ["results", "extensions", "invocations"].some((key) => optionalList(external, key).length > 0)) {
      throw new Error(`runs[${index}] references external gate data; provide a single SARIF file`);
    }
    const tool = fields(run.tool, "run tool");
    const driver = fields(tool.driver, "tool driver");
    if (typeof driver.name !== "string" || !driver.name.trim()) throw new Error("tool driver must have a name");
    let hasRuleOverrides = false;
    for (const invocation of optionalList(run, "invocations")) {
      const details = fields(invocation, "invocation");
      const { executionSuccessful } = details;
      if (typeof executionSuccessful !== "boolean") throw new Error("invocation executionSuccessful must be a boolean");
      if (!executionSuccessful) throw new Error(`runs[${index}] reports a failed scanner invocation`);
      if (optionalList(details, "ruleConfigurationOverrides").length) hasRuleOverrides = true;
    }
    const components = [driver, ...optionalList(tool, "extensions").map((extension) => fields(extension, "tool extension"))].map((component) => {
      const rules = optionalList(component, "rules").map((entry) => {
        const rule = fields(entry, "rule");
        if (typeof rule.id !== "string" || !rule.id) throw new Error("rule must have an ID");
        return rule;
      });
      return { component, rules, byId: new Map(rules.map((rule) => [rule.id, rule])) };
    });
    for (const entry of optionalList(run, "results")) {
      const result = fields(entry, "result");
      const kind = result.kind ?? "fail";
      if (typeof kind !== "string" || !RESULT_KINDS.has(kind)) throw new Error("invalid SARIF result kind");
      if (kind !== "fail" || result.baselineState === "absent") continue;
      if (optionalList(result, "suppressions").some((item) => fields(item, "suppression").status === "accepted")) {
        totals.suppressed++;
        continue;
      }
      if (hasRuleOverrides && result.level === undefined) throw new Error(`runs[${index}] uses invocation rule overrides; export effective levels in the SARIF results`);
      const reference = result.rule === undefined ? {} : fields(result.rule, "result rule reference");
      const component = reference.toolComponent === undefined ? {} : fields(reference.toolComponent, "rule tool component");
      const { index: componentIndex, guid, name } = component;
      let ruleSet = components[0];
      if (typeof componentIndex === "number" && componentIndex >= 0) ruleSet = components[componentIndex + 1];
      else if (typeof guid === "string") ruleSet = components.find((item) => item.component.guid === guid);
      else if (typeof name === "string") ruleSet = components.find((item) => item.component.name === name);
      if (!ruleSet) throw new Error("result references an unknown tool component");
      const ruleIndex = result.ruleIndex ?? reference.index;
      const ruleId = result.ruleId ?? reference.id;
      const rule = typeof ruleIndex === "number" && ruleIndex >= 0 ? ruleSet.rules[ruleIndex] : ruleSet.byId.get(ruleId);
      if (typeof ruleIndex === "number" && ruleIndex >= 0 && !rule) throw new Error("result rule index is out of range");
      const rank = rankForResult(result, rule ?? {});
      totals.active++;
      if (rank >= threshold) totals.blocking++;
    }
  }
  return totals;
}
