//! Normalize portable reviews and receipts. Browser-local keys, model settings
//! and unrecognized properties are deliberately absent from the output.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::fmt::Write;
use time::{OffsetDateTime, UtcOffset, format_description::well_known::Rfc3339};

fn text<'a>(value: &'a Value, field: &str, limit: usize, allow_empty: bool) -> Result<&'a str> {
    let s = value
        .as_str()
        .with_context(|| format!("{field} must be text."))?;
    ensure!(
        allow_empty || !s.trim().is_empty(),
        "{field} cannot be blank."
    );
    // HTML maxlength and JavaScript string lengths count UTF-16 units.
    ensure!(
        s.encode_utf16().count() <= limit,
        "{field} exceeds {limit} characters."
    );
    Ok(s)
}

fn timestamp(value: &Value, field: &str) -> Result<String> {
    let s = value.as_str().unwrap_or_default();
    let t = OffsetDateTime::parse(s, &Rfc3339)
        .ok()
        .filter(|_| {
            s.as_bytes().get(10) == Some(&b'T') && !s.ends_with('z') && s.get(17..19) != Some("60")
        })
        .and_then(|t| t.checked_to_offset(UtcOffset::UTC))
        .with_context(|| format!("{field} must be an ISO timestamp with a time zone."))?;
    Ok(format!(
        "{}T{:02}:{:02}:{:02}.{:03}Z",
        t.date(),
        t.hour(),
        t.minute(),
        t.second(),
        t.millisecond()
    ))
}

fn revision(value: &Value) -> Result<String> {
    let id = value.as_str().unwrap_or_default();
    ensure!(
        (7..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_hexdigit()),
        "A revision must contain 7 to 64 hexadecimal characters."
    );
    Ok(id.to_ascii_lowercase())
}

fn validate_check(check: &Value) -> Result<Value> {
    let id = text(&check["id"], "Check ID", 128, false)?.trim();
    ensure!(
        matches!(
            check["status"].as_str(),
            Some("passed" | "failed" | "incomplete")
        ),
        "Invalid status for {id}."
    );
    ensure!(
        matches!(check["method"].as_str(), Some("smt" | "exhaustive")),
        "Invalid method for {id}."
    );
    let assumptions = check["assumptions"]
        .as_array()
        .with_context(|| format!("Missing assumptions list for {id}."))?;
    for assumption in assumptions {
        text(assumption, "Check assumption", 8000, false)?;
    }
    let digest = check["digest"].as_str().unwrap_or_default();
    ensure!(
        digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit()),
        "Invalid SHA-256 digest for {id}."
    );
    let count = check["cases"].as_u64();
    ensure!(
        check.get("cases") == Some(&Value::Null)
            || count.is_some_and(|n| n <= 9_007_199_254_740_991),
        "Invalid case count for {id}."
    );
    if check["method"] == "exhaustive" && check["status"] == "passed" {
        ensure!(
            count.unwrap_or(0) > 0,
            "A passing exhaustive check must report at least one case for {id}."
        );
    }
    Ok(json!({
        "id":id, "title":text(&check["title"], "Check title", 256, false)?,
        "method":check["method"], "status":check["status"],
        "scope":text(&check["scope"], "Check scope", 8000, false)?,
        "assumptions":assumptions, "cases":count,
        "engine":text(&check["engine"], "Verification engine", 256, false)?,
        "digest":digest.to_ascii_lowercase(),
        "detail":text(&check["detail"], "Check details", 8000, false)?
    }))
}

pub fn validate_receipt(value: &Value) -> Result<Value> {
    ensure!(
        value["schemaVersion"] == "srp.verification/v1",
        "Choose an SRP verification receipt (srp.verification/v1)."
    );
    let rows = value["checks"]
        .as_array()
        .filter(|a| !a.is_empty())
        .context("The verification receipt needs at least one check.")?;
    ensure!(rows.len() <= 500, "A receipt supports up to 500 checks.");
    let mut ids = BTreeSet::new();
    let mut status = "passed";
    let mut checks = Vec::with_capacity(rows.len());
    for row in rows {
        let check = validate_check(row)?;
        ensure!(
            ids.insert(check["id"].as_str().context("Missing check ID")?.to_owned()),
            "Check IDs must be unique."
        );
        if check["status"] == "failed" {
            status = "failed";
        } else if status == "passed" && check["status"] == "incomplete" {
            status = "incomplete";
        }
        checks.push(check);
    }
    ensure!(
        value["status"] == status,
        "The receipt status disagrees with its checks."
    );
    let revision = match value.get("revision") {
        Some(Value::Null) => None,
        _ => Some(revision(&value["revision"])?),
    };
    let mut receipt = json!({
        "schemaVersion":"srp.verification/v1", "status":status, "revision":revision,
        "generatedAt":timestamp(&value["generatedAt"], "Receipt date")?
    });
    receipt["checks"] = Value::Array(checks);
    ensure!(
        serde_json::to_vec(&receipt)?.len() <= 2 * 1024 * 1024,
        "Receipt exceeds 2 MiB."
    );
    Ok(receipt)
}

pub fn validate_files(value: &Value, allow_empty: bool) -> Result<Vec<Value>> {
    let entries = value
        .as_array()
        .filter(|a| a.len() <= 300 && (allow_empty || !a.is_empty()))
        .context("An audit needs 1 to 300 source files.")?;
    let mut paths = BTreeSet::new();
    let mut files = Vec::with_capacity(entries.len());
    let mut remaining = 4 * 1024 * 1024usize;
    for file in entries {
        let path = text(&file["path"], "Source path", 4096, false)?;
        ensure!(
            !path
                .bytes()
                .any(|b| b.is_ascii_control() || matches!(b, b':' | b'\\'))
                && !path.split('/').any(|part| matches!(part, "" | "." | "..")),
            "Use relative source paths with forward slashes. Invalid path: {path}"
        );
        let ext = path
            .rsplit_once('.')
            .map(|(_, ext)| ext.to_ascii_lowercase());
        ensure!(
            matches!(
                ext.as_deref(),
                Some("sol" | "rs" | "vy" | "move" | "cairo" | "yul")
            ),
            "Unsupported source file: {path}"
        );
        ensure!(paths.insert(path), "Duplicate source path: {path}");
        let source = file["source"]
            .as_str()
            .with_context(|| format!("Missing source text for {path}."))?;
        remaining = remaining
            .checked_sub(source.len())
            .context("Combined source files exceed 4 MiB.")?;
        ensure!(
            file["reviewed"].is_boolean(),
            "Expected a reviewed flag for {path}."
        );
        let note = text(&file["note"], &format!("Note for {path}"), 8000, true)?;
        let mut item =
            json!({"path":path, "source":source, "reviewed":file["reviewed"], "note":note});
        if let Some(inherited) = file
            .get("inherited")
            .filter(|_| !allow_empty && file["reviewed"] == true)
        {
            item["inherited"] = json!(crate::snapshot::hex(inherited, 64)?);
        }
        files.push(item);
    }
    Ok(files)
}

pub fn validate_audit(value: &Value) -> Result<Value> {
    ensure!(
        matches!(
            value["schemaVersion"].as_str(),
            Some("srp.review/v1" | "srp.review/v2")
        ),
        "Choose an SRP review file (srp.review/v1 or srp.review/v2)."
    );
    let name = text(&value["name"], "Audit name", 90, false)?.trim();
    ensure!(
        matches!(
            value["network"].as_str(),
            Some("Ethereum" | "Solana" | "Base" | "Arbitrum" | "Polygon" | "Optimism" | "Other")
        ),
        "Choose a supported network or Other."
    );
    let files = validate_files(&value["files"], false)?;
    let revision = if value["revision"] == "" {
        String::new()
    } else {
        revision(&value["revision"])?
    };
    let mut audit = json!({
        "schemaVersion":value["schemaVersion"], "name":name, "network":value["network"],
        "revision":revision, "updatedAt":timestamp(&value["updatedAt"], "Review date")?
    });
    audit["files"] = Value::Array(files);
    audit["receipt"] = match value.get("receipt") {
        Some(Value::Null) => Value::Null,
        _ => validate_receipt(&value["receipt"])?,
    };
    if let Some(reviewer) = value.get("reviewer") {
        audit["reviewer"] = Value::from(text(reviewer, "Reviewer", 100, true)?.trim());
    }
    crate::snapshot::metadata(value, &mut audit)?;
    if let Some(threads) = value.get("threads") {
        audit["threads"] = crate::threads::validate(threads)?;
        crate::threads::verify(&audit, &crate::snapshot::identity(&audit)?)?;
    }
    if !value["spec"].is_null() {
        let receipt = crate::spec::validate(&value["spec"])?;
        ensure!(
            receipt["snapshot"] == crate::snapshot::identity(&audit)?,
            "Accounting receipt belongs to another snapshot."
        );
        audit["spec"] = receipt;
    }
    if let Some(record) = value.get("returned").filter(|v| !v.is_null()) {
        // Compare only after normalizing the current review. Never store
        // unrecognized data from the incoming file.
        let result = crate::review::compare(&audit, record)?;
        ensure!(
            result["matches"] == true,
            "The returned record belongs to a different snapshot."
        );
        let reader = text(&result["reviewer"], "Reviewer", 100, true)?;
        let mut normalized = crate::review::record(&audit)?;
        normalized["reviewer"] = json!(reader);
        normalized["updatedAt"] = json!(timestamp(&record["updatedAt"], "Record date")?);
        let unread = result["unread"]
            .as_array()
            .context("Missing record decisions")?;
        for file in normalized["files"].as_array_mut().unwrap() {
            file["reviewed"] = json!(!unread.contains(&file["path"]));
        }
        audit["returned"] = normalized;
    }
    Ok(audit)
}

fn inline(value: &str) -> String {
    let mut out = String::new();
    for c in value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
    {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\\' | '`' | '*' | '_' | '[' | ']' | '~' | '|' | '#' | '!' => {
                out.push('\\');
                out.push(c);
            }
            _ => out.push(c),
        }
    }
    out
}

fn label(value: &Value) -> &str {
    value
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("Unspecified")
}

pub fn markdown(value: &Value) -> Result<String> {
    let audit = validate_audit(value)?;
    let files = audit["files"].as_array().context("Missing files")?;
    let count = files.iter().filter(|f| f["reviewed"] == true).count();
    let status = crate::review::status(&audit)?;
    let mut out = String::new();
    writeln!(out, "# {}\n", inline(label(&audit["name"])))?;
    writeln!(out, "- Network: {}", label(&audit["network"]))?;
    writeln!(out, "- Revision: {}", label(&audit["revision"]))?;
    writeln!(out, "- Updated: {}", label(&audit["updatedAt"]))?;
    if let Some(name) = audit["reviewer"].as_str().filter(|s| !s.is_empty()) {
        writeln!(out, "- Reviewer (self-reported): {}", inline(name))?;
    }
    writeln!(out, "- Review status: {status}")?;
    writeln!(
        out,
        "- Coverage: {count} of {} files marked reviewed",
        files.len()
    )?;
    writeln!(
        out,
        "- Snapshot SHA-256: {}",
        crate::snapshot::identity(&audit)?
    )?;
    let inherited = files
        .iter()
        .filter(|f| f.get("inherited").is_some())
        .count();
    writeln!(
        out,
        "- Reviewed here: {}. Inherited: {inherited}.",
        count - inherited
    )?;
    let removed = audit["prior"]["removed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["acknowledged"] == false)
        .count();
    let questions = audit["threads"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|t| t["status"] != "confirmed")
        .count();
    writeln!(
        out,
        "- Unresolved questions: {questions}. Unacknowledged removals: {removed}."
    )?;
    if let Some(record) = audit.get("returned") {
        let total = record["files"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| v["reviewed"] == true)
            .count();
        writeln!(
            out,
            "- Returned record (self-reported): {} marked {total} files reviewed.",
            inline(label(&record["reviewer"]))
        )?;
    }
    if let Some(origin) = audit.get("origin") {
        writeln!(
            out,
            "- Repository: {} PR #{}. Root: {}. Excluded paths: {}.",
            inline(label(&origin["repository"])),
            origin["pr"],
            inline(
                origin["root"]
                    .as_str()
                    .filter(|x| !x.is_empty())
                    .unwrap_or("/")
            ),
            origin["excluded"]
        )?;
    }
    writeln!(out, "\n## Files and reviewer notes")?;
    for file in files {
        let mark = if file["reviewed"] == true { "x" } else { " " };
        writeln!(out, "\n- [{mark}] {}", inline(label(&file["path"])))?;
        let note = file["note"].as_str().context("Missing note")?.trim();
        if !note.is_empty() {
            for line in note.replace("\r\n", "\n").split(['\r', '\n']) {
                writeln!(out, "  > {}", inline(line))?;
            }
        }
    }
    if let Some(spec) = audit.get("spec") {
        writeln!(out, "\n## Bounded accounting model\n")?;
        writeln!(
            out,
            "{} · {} over {} cases. Results cover only the declared model.",
            label(&spec["title"]),
            label(&spec["status"]),
            spec["cases"]
        )?;
        writeln!(
            out,
            "\n{}\n\n{}\n\nModel digest: {}",
            inline(label(&spec["assumptions"])),
            inline(label(&spec["detail"])),
            label(&spec["digest"])
        )?;
        writeln!(out, "\nInputs: `{}`", spec["input"])?;
    }
    writeln!(out, "\n## Verification receipt\n")?;
    let receipt = &audit["receipt"];
    if receipt.is_null() {
        writeln!(out, "No receipt attached.")?;
        return Ok(out);
    }
    writeln!(
        out,
        "The unsigned receipt reports **{}**. Its claims cover only the listed checks. The reviewed files may differ from the verification inputs.\n",
        label(&receipt["status"])
    )?;
    writeln!(out, "- Generated: {}", label(&receipt["generatedAt"]))?;
    writeln!(out, "- Harness revision: {}", label(&receipt["revision"]))?;
    for check in receipt["checks"].as_array().context("Missing checks")? {
        writeln!(
            out,
            "\n### {} ({})\n",
            inline(label(&check["title"])),
            label(&check["status"])
        )?;
        writeln!(
            out,
            "- Method: {} with {}",
            label(&check["method"]),
            inline(label(&check["engine"]))
        )?;
        writeln!(out, "- Scope: {}", inline(label(&check["scope"])))?;
        for assumption in check["assumptions"]
            .as_array()
            .context("Missing assumptions")?
        {
            writeln!(out, "- Assumption: {}", inline(label(assumption)))?;
        }
        writeln!(out, "- Result: {}", inline(label(&check["detail"])))?;
        writeln!(out, "- SHA-256: {}", label(&check["digest"]))?;
        if let Some(n) = check["cases"].as_u64() {
            writeln!(out, "- Cases: {n}")?;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_export_preserves_attribution_and_escapes_notes() -> Result<()> {
        let mut audit = json!({
            "schemaVersion":"srp.review/v1", "name":" Example ", "network":"Other",
            "revision":"ABCDEF1", "updatedAt":"2026-01-01T01:00:00+01:00",
            "files":[{"path":"src/A.sol", "source":"contract A {}", "reviewed":true, "note":"<line>\r\n[link](file)"}],
            "receipt":null, "localId":"example"
        });
        let clean = validate_audit(&audit)?;
        assert_eq!(clean["updatedAt"], "2026-01-01T00:00:00.000Z");
        assert_eq!(clean["revision"], "abcdef1");
        assert!(clean.get("localId").is_none());
        assert!(clean.get("reviewer").is_none());
        audit["reviewer"] = json!("Sam");
        let report = markdown(&audit)?;
        assert!(report.contains("Reviewer (self-reported): Sam"));
        assert!(report.contains("&lt;line&gt;\n  > \\[link\\](file)"));
        assert!(!report.contains("contract A"));
        audit["reviewer"] = json!("x".repeat(101));
        assert!(validate_audit(&audit).is_err());
        Ok(())
    }

    #[test]
    fn passing_receipts_require_consistent_positive_counts() -> Result<()> {
        let mut receipt = json!({
            "schemaVersion":"srp.verification/v1", "generatedAt":"2026-03-01T00:00:00Z",
            "revision":null, "status":"passed",
            "checks":[{"id":"one","title":"Rounding","method":"exhaustive","status":"passed",
                "scope":"within bounds","assumptions":[],"engine":"sample","cases":4,
                "digest":"a".repeat(64),"detail":"Cases checked"}]
        });
        assert_eq!(validate_receipt(&receipt)?["checks"][0]["cases"], 4);
        receipt["checks"][0]["cases"] = json!(0);
        assert!(validate_receipt(&receipt).is_err());
        receipt["checks"][0]["status"] = json!("incomplete");
        assert!(validate_receipt(&receipt).is_err());
        Ok(())
    }
}
