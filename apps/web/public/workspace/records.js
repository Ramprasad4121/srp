// Portable review files contain only these fields. In particular, an import
// cannot supply the browser's storage key or replace a previous review.
export const networks = ["Ethereum", "Solana", "Base", "Arbitrum", "Polygon", "Optimism", "Other"];
const encoder = new TextEncoder();

function requireField(condition, message) {
  if (!condition) throw new Error(message);
}

function text(value, field, maxLength, allowEmpty = false) {
  requireField(typeof value === "string" && (allowEmpty || value.trim()), `${field} must be text${allowEmpty ? "" : " and cannot be blank"}.`);
  requireField(value.length <= maxLength, `${field} exceeds ${maxLength} characters.`);
  return value;
}

function timestamp(value, field) {
  const iso = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
  const match = typeof value === "string" && value.match(iso);
  requireField(match && Number.isFinite(Date.parse(value)) && new Date(match[1]).toISOString().startsWith(match[1]),
    `${field} must be an ISO timestamp with a time zone.`);
  return new Date(value).toISOString();
}

function revision(value) {
  requireField(typeof value === "string" && /^[0-9a-f]{7,64}$/i.test(value), "A revision must contain 7 to 64 hexadecimal characters.");
  return value.toLowerCase();
}

function validateCheck(check) {
  const id = text(check?.id, "Check ID", 128).trim();
  requireField(["passed", "failed", "incomplete"].includes(check.status), `Invalid status for ${id}.`);
  requireField(["smt", "exhaustive"].includes(check.method), `Invalid method for ${id}.`);
  requireField(Array.isArray(check.assumptions), `Missing assumptions list for ${id}.`);
  requireField(typeof check.digest === "string" && /^[0-9a-f]{64}$/i.test(check.digest), `Invalid SHA-256 digest for ${id}.`);
  const counted = Number.isSafeInteger(check.cases) && check.cases >= 0;
  requireField(check.cases === null || counted, `Invalid case count for ${id}.`);
  if (check.method === "exhaustive" && check.status === "passed") {
    requireField(check.cases > 0, `A passing exhaustive check must report at least one case for ${id}.`);
  }
  return {
    id,
    title: text(check.title, "Check title", 256),
    method: check.method,
    status: check.status,
    scope: text(check.scope, "Check scope", 8000),
    assumptions: check.assumptions.map(item => text(item, "Check assumption", 8000)),
    cases: check.cases,
    engine: text(check.engine, "Verification engine", 256),
    digest: check.digest.toLowerCase(),
    detail: text(check.detail, "Check details", 8000)
  };
}

export function validateReceipt(value) {
  requireField(value?.schemaVersion === "srp.verification/v1", "Choose an SRP verification receipt (srp.verification/v1).");
  requireField(Array.isArray(value.checks) && value.checks.length > 0, "The verification receipt needs at least one check.");
  requireField(value.checks.length <= 500, "A receipt supports up to 500 checks.");
  const checks = value.checks.map(validateCheck);
  requireField(new Set(checks.map(check => check.id)).size === checks.length, "Check IDs must be unique.");
  const statuses = new Set(checks.map(check => check.status));
  const status = statuses.has("failed") ? "failed" : statuses.has("incomplete") ? "incomplete" : "passed";
  requireField(value.status === status, "The receipt status disagrees with its checks.");
  const receipt = {
    schemaVersion: value.schemaVersion,
    generatedAt: timestamp(value.generatedAt, "Receipt date"),
    revision: value.revision === null ? null : revision(value.revision),
    status,
    checks
  };
  requireField(encoder.encode(JSON.stringify(receipt)).length <= 2 * 1024 * 1024, "Receipt exceeds 2 MiB.");
  return receipt;
}

export function validateAudit(value) {
  requireField(value?.schemaVersion === "srp.review/v1", "Choose an SRP review file (srp.review/v1).");
  const name = text(value.name, "Audit name", 90).trim();
  requireField(networks.includes(value.network), "Choose a supported network or Other.");
  requireField(Array.isArray(value.files) && value.files.length >= 1 && value.files.length <= 300, "An audit needs 1 to 300 source files.");
  const paths = new Set();
  let bytes = 0;
  const files = value.files.map(file => {
    const path = text(file?.path, "Source path", 4096);
    requireField(!/[:\\\x00-\x1f\x7f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".."),
      `Use relative source paths with forward slashes. Invalid path: ${path}`);
    requireField(/\.(sol|rs|vy|move|cairo|yul)$/i.test(path), `Unsupported source file: ${path}`);
    requireField(!paths.has(path), `Duplicate source path: ${path}`);
    paths.add(path);
    requireField(typeof file.source === "string", `Missing source text for ${path}.`);
    bytes += encoder.encode(file.source).byteLength;
    requireField(bytes <= 4 * 1024 * 1024, "Combined source files exceed 4 MiB.");
    requireField(typeof file.reviewed === "boolean", `Expected a reviewed flag for ${path}.`);
    return { path, source: file.source, reviewed: file.reviewed, note: text(file.note, `Note for ${path}`, 8000, true) };
  });
  return {
    schemaVersion: value.schemaVersion,
    name,
    network: value.network,
    revision: value.revision === "" ? "" : revision(value.revision),
    updatedAt: timestamp(value.updatedAt, "Review date"),
    files,
    receipt: value.receipt === null ? null : validateReceipt(value.receipt)
  };
}

export function auditStatus(audit) {
  if (audit.files.every(file => file.reviewed)) return "Completed";
  return audit.files.some(file => file.reviewed || file.note.trim()) ? "In review" : "Draft";
}

// Keep imported text as literal content, including table separators and links.
function inline(value) {
  return value.trim().replace(/\s+/g, " ")
    .replace(/[\\`*_[\]~|#!]/g, "\\$&")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function auditMarkdown(audit) {
  const { name, network, revision, updatedAt, files, receipt } = validateAudit(audit);
  const count = files.filter(file => file.reviewed).length;
  const lines = [
    `# ${inline(name)}`, "",
    `- Network: ${network}`,
    `- Revision: ${revision || "Unspecified"}`,
    `- Updated: ${updatedAt}`,
    `- Review status: ${auditStatus(audit)}`,
    `- Coverage: ${count} of ${files.length} files marked reviewed`,
    "", "## Files and reviewer notes"
  ];
  for (const file of files) {
    lines.push("", `- [${file.reviewed ? "x" : " "}] ${inline(file.path)}`);
    if (file.note.trim()) {
      for (const line of file.note.trim().split(/\r\n?|\n/)) lines.push(`  > ${inline(line)}`);
    }
  }
  lines.push("", "## Verification receipt", "");
  if (!receipt) {
    lines.push("No receipt attached.");
  } else {
    lines.push(
      `The unsigned receipt reports **${receipt.status}**. Its claims cover only the listed checks. The reviewed files may differ from the verification inputs.`,
      "", `- Generated: ${receipt.generatedAt}`, `- Harness revision: ${receipt.revision || "Unspecified"}`
    );
    for (const check of receipt.checks) {
      lines.push("", `### ${inline(check.title)} (${check.status})`, "",
        `- Method: ${check.method} with ${inline(check.engine)}`,
        `- Scope: ${inline(check.scope)}`,
        ...check.assumptions.map(item => `- Assumption: ${inline(item)}`),
        `- Result: ${inline(check.detail)}`,
        `- SHA-256: ${check.digest}`);
      if (check.cases !== null) lines.push(`- Cases: ${check.cases}`);
    }
  }
  return lines.join("\n") + "\n";
}
