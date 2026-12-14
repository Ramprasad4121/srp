//! Versioned content identities. Notes, decisions, timestamps and local row IDs
//! never enter the identity. Each UTF-8 field is prefixed by its byte length.
use crate::{review, validation};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

pub fn hex(value: &Value, size: usize) -> Result<&str> {
    value
        .as_str()
        .filter(|s| {
            s.len() == size
                && s.bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        })
        .context("Expected a lowercase hexadecimal digest")
}

fn bounded(value: &Value, max: usize) -> Result<&str> {
    value
        .as_str()
        .filter(|s| s.len() <= max && !s.chars().any(char::is_control))
        .context("Invalid scope field")
}

pub fn metadata(value: &Value, audit: &mut Value) -> Result<()> {
    if let Some(build) = value.get("build") {
        audit["build"] = json!(bounded(build, 512)?.trim());
    }
    if let Some(origin) = value.get("origin") {
        let repository = |key: &str| -> Result<&str> {
            let s = bounded(&origin[key], 256)?;
            ensure!(
                s.split('/').count() == 2
                    && s.split('/').all(|p| !p.is_empty()
                        && p != "."
                        && p != ".."
                        && p.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))),
                "Invalid GitHub repository"
            );
            Ok(s)
        };
        let head = hex(&origin["head"], 40)?;
        ensure!(head == audit["revision"], "Head and revision disagree");
        let root = bounded(&origin["root"], 4096)?;
        ensure!(
            root.is_empty()
                || root
                    .split('/')
                    .all(|p| !p.is_empty() && p != "." && p != ".."),
            "Invalid source root"
        );
        let pr = origin["pr"]
            .as_u64()
            .filter(|n| *n > 0)
            .context("Invalid PR number")?;
        let excluded = origin["excluded"]
            .as_u64()
            .context("Missing exclusions count")?;
        audit["origin"] = json!({
            "repository":repository("repository")?,"headRepository":repository("headRepository")?,
            "pr":pr,"root":root,"excluded":excluded,"head":head,
            "base":hex(&origin["base"],40)?,"mergeBase":hex(&origin["mergeBase"],40)?
        });
        if let Some(base) = value.get("baseFiles") {
            let mut base = validation::validate_files(base, true)?;
            for file in &mut base {
                file["reviewed"] = json!(false);
                file["note"] = json!("");
                file.as_object_mut().unwrap().remove("inherited");
            }
            audit["baseFiles"] = Value::Array(base);
        }
        if !root.is_empty() {
            let prefix = format!("{root}/");
            for key in ["baseFiles", "files"] {
                for row in audit[key].as_array().into_iter().flatten() {
                    ensure!(
                        row["path"].as_str().is_some_and(|p| p.starts_with(&prefix)),
                        "File outside selected scope"
                    );
                }
            }
        }
    }
    if let Some(prior) = value.get("prior") {
        let rows = prior["removed"]
            .as_array()
            .filter(|v| v.len() <= 300)
            .context("Invalid removal list")?;
        let mut removed = vec![];
        let mut seen = BTreeSet::new();
        for row in rows {
            let path = bounded(&row["path"], 4096)?;
            ensure!(
                !path.is_empty() && seen.insert(path),
                "Invalid removed path"
            );
            removed.push(json!({"path":path,"acknowledged":row["acknowledged"].as_bool().context("Missing removal decision")?}));
        }
        audit["prior"] = json!({"snapshot":hex(&prior["snapshot"],64)?,"removed":removed,
            "sameContext":prior["sameContext"].as_bool().context("Missing scope decision")?});
    }
    Ok(())
}

fn context(audit: &Value) -> Value {
    let o = &audit["origin"];
    let project = if o.is_null() {
        json!(["local", audit["name"]])
    } else {
        json!([
            "github",
            o["repository"],
            o["headRepository"],
            o["pr"],
            o["root"]
        ])
    };
    json!([
        project,
        audit["network"],
        audit["build"].as_str().unwrap_or_default()
    ])
}

pub fn identity(audit: &Value) -> Result<String> {
    let mut hash = Sha256::new();
    let mut field = |bytes: &[u8]| {
        hash.update((bytes.len() as u64).to_be_bytes());
        hash.update(bytes);
    };
    field(b"srp.snapshot/v1");
    field(&serde_json::to_vec(&context(audit))?);
    field(
        audit["revision"]
            .as_str()
            .context("Missing revision")?
            .as_bytes(),
    );
    if let Some(origin) = audit.get("origin") {
        field(&serde_json::to_vec(origin)?);
    }
    let mut rows: Vec<_> = audit["files"]
        .as_array()
        .context("Missing files")?
        .iter()
        .map(|v| {
            Ok((
                v["path"].as_str().context("Missing path")?,
                v["source"].as_str().context("Missing source")?,
            ))
        })
        .collect::<Result<_>>()?;
    rows.sort_unstable();
    for (path, source) in rows {
        field(path.as_bytes());
        field(&Sha256::digest(source.as_bytes()));
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub fn advance(value: &Value) -> Result<Value> {
    let previous = validation::validate_audit(&value["previous"])?;
    let mut next = validation::validate_audit(&value["next"])?;
    let same = context(&previous) == context(&next);
    let snapshot = identity(&previous)?;
    let mut diff = review::revision(&previous, &next["files"])?;
    let rows = diff["files"].as_array_mut().context("Missing files")?;
    let old = previous["files"].as_array().context("Missing sources")?;
    for row in rows.iter_mut() {
        if !same {
            row["reviewed"] = json!(false);
            row["note"] = json!("");
        } else if row["reviewed"] == true {
            let source = old
                .iter()
                .find(|item| item["path"] == row["path"])
                .and_then(|v| v["inherited"].as_str())
                .unwrap_or(&snapshot);
            row["inherited"] = json!(source);
        }
    }
    let removed: Vec<_> = old
        .iter()
        .filter(|file| !rows.iter().any(|n| n["path"] == file["path"]))
        .map(|file| json!({"path":file["path"],"acknowledged":false}))
        .collect();
    next["files"] = diff["files"].take();
    next["prior"] = json!({"snapshot":snapshot,"sameContext":same,"removed":removed});
    if same && previous.get("threads").is_some() {
        next["threads"] =
            crate::threads::carry(&json!({"previous":previous,"files":next["files"]}))?;
    }
    validation::validate_audit(&next)
}

// Prefix/suffix trimming keeps mostly identical files cheap. Bound the LCS
// matrix and fall back to full, unmodified sources for large replacements.
pub fn diff(value: &Value) -> Result<Value> {
    let lines = |key: &str| -> Result<Vec<&str>> {
        Ok(value[key]
            .as_str()
            .context("Missing source")?
            .split_inclusive('\n')
            .collect())
    };
    let (a, b) = (lines("before")?, lines("after")?);
    if a.len() + b.len() > 20000 {
        return Ok(Value::Null);
    }
    let start = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let tail = a[start..]
        .iter()
        .rev()
        .zip(b[start..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let (m, n) = (a.len() - tail, b.len() - tail);
    let width = n - start + 1;
    let cells = width * (m - start + 1);
    if cells > 2_000_000 {
        return Ok(Value::Null);
    }
    let at = |i: usize, j: usize| (i - start) * width + (j - start);
    let mut table = vec![0u16; cells];
    for i in (start..m).rev() {
        for j in (start..n).rev() {
            table[at(i, j)] = if a[i] == b[j] {
                table[at(i + 1, j + 1)] + 1
            } else {
                table[at(i + 1, j)].max(table[at(i, j + 1)])
            };
        }
    }
    let mut rows: Vec<[usize; 2]> = (1..=start).map(|k| [k, k]).collect();
    let (mut i, mut j) = (start, start);
    while i < m || j < n {
        if i < m && j < n && a[i] == b[j] {
            i += 1;
            j += 1;
            rows.push([i, j]);
        } else if j == n || i < m && table[at(i + 1, j)] >= table[at(i, j + 1)] {
            i += 1;
            rows.push([i, 0]);
        } else {
            j += 1;
            rows.push([0, j]);
        }
    }
    rows.extend((1..=tail).map(|k| [m + k, n + k]));
    Ok(json!(rows))
}
