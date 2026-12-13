import { run } from "./engine.js";

export const networks = ["Ethereum", "Solana", "Base", "Arbitrum", "Polygon", "Optimism", "Other"];
export const validateAudit = audit => run("audit", audit);
export const validateReceipt = receipt => run("receipt", receipt);
export const auditMarkdown = audit => run("markdown", audit);
export const reviewRecord = audit => run("record", audit);
export const compareRecord = (audit, record) => run("compare", { audit, record });
export const independentReview = (audit, reviewer) => run("independent", { audit, reviewer, date: new Date().toISOString() });

export function auditStatus(audit) {
  // Keep the list and filter fast even when the local workspace has large sources.
  const files = audit.files.map(({ reviewed, note }) => ({ reviewed, note: note.trim() ? "1" : "" }));
  return run("status", { files });
}
