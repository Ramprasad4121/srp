import { run } from "./engine.js";

export const networks = ["Ethereum", "Solana", "Base", "Arbitrum", "Polygon", "Optimism", "Other"];
export const validateAudit = audit => run("audit", audit);
export const validateReceipt = receipt => run("receipt", receipt);
export const auditMarkdown = audit => run("markdown", audit);
export const reviewRecord = audit => run("record", audit);
export const compareRecord = (audit, record) => run("compare", { audit, record });
export const independentReview = (audit, reviewer) => run("independent", { audit, reviewer, date: new Date().toISOString() });

// The validated snapshot covers the PR, review context and head files. GitHub
// project labels and the stored comparison sources are outside that digest.
export function unchangedPull(previous, next) {
  if (!previous?.origin || !next.origin || previous.name !== next.name) return false;
  const before = previous.baseFiles, after = next.baseFiles;
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return false;
  if (run("snapshot", previous) !== run("snapshot", next)) return false;
  const baseline = new Map(before.map(file => [file.path, file.source]));
  return after.every(file => baseline.get(file.path) === file.source);
}

export function auditStatus(audit) {
  // Keep the list and filter fast even when the local workspace has large sources.
  const files = audit.files.map(({ reviewed, note }) => ({ reviewed, note: note.trim() ? "1" : "" }));
  return run("status", { files });
}
