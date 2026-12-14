use crate::validation::validate_audit;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

fn files(value: &Value) -> Result<&Vec<Value>> {
    value["files"].as_array().context("Missing files")
}

pub fn status(audit: &Value) -> Result<&'static str> {
    let entries = files(audit)?;
    let reviewed = |file: &Value| file["reviewed"] == true;
    if !entries.is_empty() && entries.iter().all(reviewed) {
        Ok("Completed")
    } else if entries
        .iter()
        .any(|file| reviewed(file) || file["note"].as_str().is_some_and(|s| !s.trim().is_empty()))
    {
        Ok("In review")
    } else {
        Ok("Draft")
    }
}

pub fn revision(previous: &Value, sources: &Value) -> Result<Value> {
    let mut old = BTreeMap::new();
    for file in files(previous)? {
        old.insert(file["path"].as_str().context("Missing path")?, file);
    }
    let (mut added, mut changed, mut unchanged) = (0, 0, 0);
    let mut next = vec![];
    for entry in sources.as_array().context("Missing new files")? {
        let path = entry["path"].as_str().context("Missing path")?;
        let source = entry["source"].as_str().context("Missing source")?;
        let prior = old.remove(path);
        let identical = prior.is_some_and(|file| file["source"] == source);
        if identical {
            unchanged += 1;
        } else if prior.is_some() {
            changed += 1;
        } else {
            added += 1;
        }
        next.push(json!({
            "path": path, "source": source,
            "reviewed": identical && prior.is_some_and(|file| file["reviewed"] == true),
            "note": prior.and_then(|file| file["note"].as_str()).unwrap_or_default(),
        }));
    }
    Ok(
        json!({"files":next, "added":added,"removed":old.len(),"changed":changed,"unchanged":unchanged}),
    )
}

pub fn independent(audit: &Value, reviewer: &Value, date: &Value) -> Result<Value> {
    let mut copy = validate_audit(audit)?;
    let name = reviewer.as_str().context("Enter a reviewer name")?.trim();
    ensure!(!name.is_empty(), "Enter a reviewer name");
    copy["reviewer"] = json!(name);
    copy["updatedAt"] = date.clone();
    copy["receipt"] = Value::Null;
    for key in ["threads", "prior", "returned", "spec"] {
        copy.as_object_mut().unwrap().remove(key);
    }
    for file in copy["files"].as_array_mut().context("Missing sources")? {
        file.as_object_mut().unwrap().remove("inherited");
        file["reviewed"] = json!(false);
        file["note"] = json!("");
    }
    validate_audit(&copy)
}

// The return file is deliberately assembled from a small allowlist. A note,
// source excerpt or attached receipt must never enter the checklist.
pub fn record(audit: &Value) -> Result<Value> {
    let audit = validate_audit(audit)?;
    let mut entries = vec![];
    for file in files(&audit)? {
        let digest = Sha256::digest(file["source"].as_str().context("Missing source")?);
        entries.push(json!({
            "path":file["path"], "sha256":format!("{digest:x}"), "reviewed":file["reviewed"]
        }));
    }
    Ok(json!({
        "schemaVersion":"srp.review-record/v2","snapshot":crate::snapshot::identity(&audit)?, "revision":audit["revision"],
        "network": audit["network"], "reviewer":audit["reviewer"],
        "updatedAt":audit["updatedAt"],"files":entries
    }))
}

pub fn compare(audit: &Value, incoming: &Value) -> Result<Value> {
    let expected = record(audit)?;
    let legacy = incoming["schemaVersion"] == "srp.review-record/v1";
    ensure!(
        legacy || incoming["schemaVersion"] == "srp.review-record/v2",
        "Choose an SRP review record"
    );
    let mut paths = BTreeMap::new();
    let entries = files(incoming)?;
    ensure!(
        (1..=300).contains(&entries.len()),
        "Expected 1 to 300 files"
    );
    for row in entries {
        let path = row["path"].as_str().context("Missing record path")?;
        let digest = row["sha256"].as_str().context("Missing SHA-256 digest")?;
        let reviewed = row["reviewed"].as_bool().context("Missing review mark")?;
        ensure!(
            digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit()),
            "Invalid SHA-256 digest"
        );
        ensure!(
            paths.insert(path, (digest, reviewed)).is_none(),
            "Duplicate record path"
        );
    }
    let mut changed = vec![];
    let mut missing = vec![];
    let mut unread = vec![];
    for file in files(&expected)? {
        let path = file["path"].as_str().context("Missing source path")?;
        match paths.remove(path) {
            None => missing.push(path),
            Some((digest, _)) if file["sha256"] != digest => changed.push(path),
            Some((_, false)) => unread.push(path),
            _ => {}
        }
    }
    let same_revision = incoming["revision"] == expected["revision"];
    let same_network = incoming["network"] == expected["network"];
    let same_snapshot = !legacy && incoming["snapshot"] == expected["snapshot"];
    let matches = same_snapshot
        && same_revision
        && same_network
        && changed.is_empty()
        && missing.is_empty()
        && paths.is_empty();
    Ok(json!({
        "matches":matches, "complete":matches && unread.is_empty(),
        "reviewer":incoming["reviewer"].as_str().unwrap_or("Unspecified"),
        "sameSnapshot":same_snapshot,"legacy":legacy,"sameRevision":same_revision, "sameNetwork":same_network,
        "changed":changed, "missing":missing, "extra":paths.into_keys().collect::<Vec<_>>(),
        "unread":unread
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        json!({
            "schemaVersion":"srp.review/v1", "revision":"fedcba0", "name":"Test",
            "network":"Base", "updatedAt":"2026-01-01T00:00:00.000Z", "receipt":null,
            "files":[{"path":"A.sol", "source":"example", "reviewed":true, "note":"private"}]
        })
    }

    #[test]
    fn independent_copy_resets_decisions() {
        let original = fixture();
        let copy = independent(&original, &json!("Reviewer"), &original["updatedAt"]).unwrap();
        assert_eq!(status(&copy).unwrap(), "Draft");
        assert_eq!(copy["files"][0]["note"], "");
        assert_eq!(copy["reviewer"], "Reviewer");
        assert_eq!(status(&original).unwrap(), "Completed");
    }

    #[test]
    fn comparisons_require_same_files_and_metadata() {
        let original = fixture();
        let mut checklist = record(&original).unwrap();
        assert!(!checklist.to_string().contains("private"));
        assert!(!checklist.to_string().contains("example"));
        assert_eq!(compare(&original, &checklist).unwrap()["complete"], true);
        checklist["files"][0]["reviewed"] = json!(false);
        assert_eq!(compare(&original, &checklist).unwrap()["complete"], false);
        for key in ["network", "revision"] {
            let mut other = original.clone();
            other[key] = json!(if key == "network" {
                "Solana"
            } else {
                "1234567"
            });
            assert_eq!(compare(&other, &checklist).unwrap()["matches"], false);
        }
        let mut newer = original.clone();
        newer["files"][0]["source"] = json!("different");
        assert_eq!(
            compare(&newer, &checklist).unwrap()["changed"],
            json!(["A.sol"])
        );
        let duplicate = checklist["files"][0].clone();
        checklist["files"].as_array_mut().unwrap().push(duplicate);
        assert!(compare(&original, &checklist).is_err());
    }
}
