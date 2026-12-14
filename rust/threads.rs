//! Portable discussions. Reconstruct state from the append-only history on
//! every import. Never trust a "confirmed" flag or carry confirmation forward.
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

const LIMIT: usize = 2 * 1024 * 1024;
const SCHEMA: &str = "srp.discussion/v1";

fn field<'a>(item: &'a Value, key: &str, limit: usize) -> Result<&'a str> {
    let text = item[key].as_str().unwrap_or_default().trim();
    ensure!(
        !text.is_empty() && text.encode_utf16().count() <= limit,
        "Enter {key} (up to {limit} characters)."
    );
    Ok(text)
}

fn hex(value: &Value, len: usize) -> Result<&str> {
    let token = value.as_str().unwrap_or_default();
    ensure!(
        token.len() == len && token.bytes().all(|c| c.is_ascii_hexdigit()),
        "Invalid discussion ID or snapshot digest."
    );
    Ok(token)
}

fn date(item: &Value) -> Result<&str> {
    let raw = field(item, "at", 40)?;
    OffsetDateTime::parse(raw, &Rfc3339).context("Invalid discussion date")?;
    Ok(raw)
}

fn anchor(item: &Value) -> Result<Value> {
    let path = item["path"].as_str().context("Missing discussion path.")?;
    ensure!(
        !path.is_empty()
            && path.len() <= 16384
            && !path.contains(['\\', ':'])
            && !path.chars().any(char::is_control)
            && path.split('/').all(|s| !matches!(s, "" | "." | "..")),
        "Invalid discussion path."
    );
    let start = item["start"].as_u64().unwrap_or(0);
    let end = item["end"].as_u64().unwrap_or(0);
    ensure!(
        start > 0 && end >= start && end <= 4_194_305 && end - start < 100,
        "Select between 1 and 100 consecutive lines."
    );
    Ok(json!({"path":path, "start":start, "end":end}))
}

// Only these fields may cross a browser boundary. A saved local excerpt is
// optional in a backup and always stripped from a shared discussion.
fn normalize(thread: &Value) -> Result<Value> {
    let origin = &thread["origin"];
    let mut pos = anchor(origin)?;
    let mut first = pos.clone();
    first["at"] = json!(date(origin)?);
    first["snapshot"] = json!(hex(&origin["snapshot"], 64)?);
    if let Some(text) = origin.get("excerpt") {
        let excerpt = text.as_str().context("Invalid original lines.")?;
        ensure!(excerpt.len() <= 8192, "Original excerpt exceeds 8 KiB.");
        first["excerpt"] = json!(excerpt);
    }
    let owner = thread["owner"].as_str().unwrap_or_default().trim();
    ensure!(
        owner.encode_utf16().count() <= 100,
        "Owner name is too long."
    );
    let reviewer = field(thread, "author", 100)?;
    let mut status = "open";
    let mut placement = "placed";
    let events = thread["history"]
        .as_array()
        .context("Missing discussion history.")?;
    ensure!(
        events.len() <= 512,
        "Too many events in a single discussion."
    );
    let mut history = vec![];
    for event in events {
        let kind = field(event, "kind", 32)?;
        let mut output = json!({"kind":kind});
        if kind == "revision" {
            placement = match event["placement"].as_str() {
                Some("unplaced") => "unplaced",
                Some("suggested") => "suggested",
                Some("placed") if placement == "placed" && anchor(event)? == pos => "placed",
                _ => bail!("Invalid line placement on revision."),
            };
            output["placement"] = json!(placement);
        } else {
            let author = field(event, "author", 100)?;
            output["at"] = json!(date(event)?);
            output["snapshot"] = json!(hex(&event["snapshot"], 64)?);
            output["author"] = json!(author);
            if matches!(kind, "confirm" | "reopen" | "place") {
                ensure!(
                    author == reviewer,
                    "Only the original reviewer ({reviewer}) can record this decision. Names are self-reported."
                );
            }
        }
        match kind {
            "revision" | "place" => {
                if kind == "place" {
                    placement = "placed";
                }
                pos = anchor(event)?;
                for k in ["path", "start", "end"] {
                    output[k] = pos[k].clone();
                }
                if status == "confirmed" {
                    status = "open";
                }
            }
            "reply" => {
                ensure!(
                    status != "confirmed",
                    "Reopen this question before replying."
                );
                output["text"] = json!(field(event, "text", 4000)?);
                status = "proposed";
            }
            "confirm" => {
                ensure!(
                    status == "proposed" && placement == "placed",
                    "Place the lines and propose an answer before confirming."
                );
                status = "confirmed";
            }
            "reopen" => {
                ensure!(status != "open", "Question is already open.");
                status = "open";
            }
            _ => bail!("Unknown discussion action."),
        }
        history.push(output);
    }
    Ok(json!({
        "id":hex(&thread["id"],32)?, "author":reviewer, "owner":owner, "question":field(thread,"question",4000)?,
        "origin":first,"status":status,"placement":placement,"history":history,
        "path":pos["path"],"start":pos["start"],"end":pos["end"]
    }))
}

pub fn validate(value: &Value) -> Result<Value> {
    let rows = value
        .as_array()
        .context("Expected an array of questions.")?;
    ensure!(
        rows.len() <= 300 && serde_json::to_vec(value)?.len() <= LIMIT,
        "Discussions support 300 questions and 2 MiB of history."
    );
    let mut used = BTreeSet::new();
    let mut normalized = vec![];
    for row in rows {
        let id = hex(&row["id"], 32)?;
        ensure!(used.insert(id), "Duplicate question ID.");
        normalized.push(normalize(row)?);
    }
    let result = Value::Array(normalized);
    ensure!(
        serde_json::to_vec(&result)?.len() <= LIMIT,
        "Discussion exceeds 2 MiB."
    );
    Ok(result)
}

fn sources(files: &Value) -> Result<BTreeMap<&str, &str>> {
    let mut result = BTreeMap::new();
    for file in files.as_array().context("Missing source files.")? {
        result.insert(
            file["path"].as_str().context("Missing path.")?,
            file["source"].as_str().context("Missing file contents.")?,
        );
    }
    Ok(result)
}

fn indices(item: &Value) -> (usize, usize) {
    // All callers use validated anchors.
    (
        item["start"].as_u64().unwrap() as usize - 1,
        item["end"].as_u64().unwrap() as usize,
    )
}

fn lines(source: &str, item: &Value) -> Result<String> {
    let (begin, end) = indices(item);
    let mut lines = source.split('\n').skip(begin);
    let mut result = String::new();
    for i in begin..end {
        if i > begin {
            result.push('\n');
        }
        result.push_str(
            lines
                .next()
                .context("Line selection falls outside the file.")?,
        );
        ensure!(
            result.len() <= 8192,
            "Selected text exceeds 8 KiB. Use a shorter range."
        );
    }
    Ok(result)
}

// Called only after normalization. Imported histories cannot apply a closing
// decision to a different snapshot or silently point beyond the current file.
pub fn verify(audit: &Value, snapshot: &str) -> Result<()> {
    let Some(rows) = audit.get("threads").and_then(Value::as_array) else {
        return Ok(());
    };
    if rows.is_empty() {
        return Ok(());
    }
    let files = sources(&audit["files"])?;
    for t in rows {
        if t["placement"] != "unplaced" {
            let src = files
                .get(t["path"].as_str().unwrap())
                .context("Missing file for placed question.")?;
            lines(src, t)?;
        }
        if t["status"] == "confirmed" {
            let last = t["history"]
                .as_array()
                .and_then(|h| h.last())
                .context("Missing decision.")?;
            ensure!(
                last["snapshot"] == snapshot,
                "Confirmation belongs to another snapshot."
            );
        }
    }
    Ok(())
}

// Find one exact whole-line match including the adjacent lines. Repeated
// selections stay unplaced even if their neighbours happen to be unique.
fn suggest(old: &str, new: &str, t: &Value) -> Option<(usize, usize)> {
    let (start, end) = indices(t);
    let quote = lines(old, t).ok()?;
    if quote.trim().is_empty() {
        return None;
    }
    let padded = format!("\n{new}\n");
    let pattern = format!("\n{quote}\n");
    let offset = padded.find(&pattern)?;
    if padded[offset + 1..].contains(&pattern) {
        return None;
    }
    let candidate = padded[..offset].bytes().filter(|&b| b == b'\n').count();
    let len = end - start;
    if start > 0
        && (candidate == 0 || old.split('\n').nth(start - 1) != new.split('\n').nth(candidate - 1))
    {
        return None;
    }
    if let Some(after) = old.split('\n').nth(end)
        && new.split('\n').nth(candidate + len) != Some(after)
    {
        return None;
    }
    Some((candidate + 1, candidate + len))
}

pub fn carry(value: &Value) -> Result<Value> {
    let previous = &value["previous"];
    let Some(threads) = previous.get("threads") else {
        return Ok(json!([]));
    };
    let mut normalized = validate(threads)?;
    let old = sources(&previous["files"])?;
    let new = sources(&value["files"])?;
    for t in normalized.as_array_mut().unwrap() {
        let path = t["path"].as_str().unwrap();
        let before = old.get(path);
        let after = new.get(path);
        if before == after && t["status"] != "confirmed" {
            continue;
        }
        let mut event = anchor(t)?;
        event["kind"] = json!("revision");
        event["placement"] = json!("unplaced");
        if t["placement"] == "placed" {
            if let (Some(a), Some(b)) = (before, after) {
                if a == b {
                    event["placement"] = json!("placed");
                } else if let Some((start, end)) = suggest(a, b, t) {
                    event["placement"] = json!("suggested");
                    event["start"] = json!(start);
                    event["end"] = json!(end);
                }
            }
        }
        t["history"].as_array_mut().unwrap().push(event);
    }
    validate(&normalized)
}

fn strip_excerpt(t: &mut Value) {
    if let Some(obj) = t["origin"].as_object_mut() {
        obj.remove("excerpt");
    }
}

// An exchange can add a new question or extend a local history. Conflicting
// replies need reconciliation by humans. Never choose a winner by timestamp.
fn merge(rows: &mut Vec<Value>, incoming: &Value) -> Result<usize> {
    let mut changed = 0;
    let clean = validate(incoming)?;
    for mut t in clean.as_array().unwrap().iter().cloned() {
        strip_excerpt(&mut t);
        if let Some(existing) = rows.iter_mut().find(|local| local["id"] == t["id"]) {
            let mut local = existing.clone();
            strip_excerpt(&mut local);
            for key in ["question", "owner", "author", "origin"] {
                ensure!(
                    local[key] == t[key],
                    "Question identity conflict. No changes saved."
                );
            }
            let ours = local["history"].as_array().unwrap();
            let theirs = t["history"].as_array().unwrap();
            if ours.starts_with(theirs) {
                continue;
            }
            ensure!(
                theirs.starts_with(ours),
                "Conflicting replies. Compare both copies and reconcile manually. No changes saved."
            );
            existing["history"] = t["history"].take();
        } else {
            rows.push(t);
        }
        changed += 1;
    }
    Ok(changed)
}

pub fn discussion(value: &Value) -> Result<Value> {
    let snapshot = hex(&value["snapshot"], 64)?;
    let action = field(value, "action", 32)?;
    let audit = &value["audit"];
    let mut next = match audit.get("threads") {
        Some(t) => validate(t)?,
        None => json!([]),
    };
    let rows = next.as_array_mut().unwrap();
    let mut changed = 1;
    match action {
        "ask" => {
            let mut origin = anchor(value)?;
            let files = sources(&audit["files"])?;
            let src = files
                .get(origin["path"].as_str().unwrap())
                .context("Unknown file.")?;
            origin["excerpt"] = json!(lines(src, &origin)?);
            origin["snapshot"] = json!(snapshot);
            origin["at"] = value["at"].clone();
            rows.push(
                json!({"id":value["id"],"question":value["question"],"owner":value["owner"],
                "author":value["author"],"origin":origin,"history":[]}),
            );
        }
        "reply" | "place" | "confirm" | "reopen" => {
            let thread = rows
                .iter_mut()
                .find(|t| t["id"] == value["id"])
                .context("Unknown discussion.")?;
            let mut entry = json!({"kind":action,"at":value["at"],"author":value["author"],"snapshot":snapshot});
            if action == "reply" {
                entry["text"] = value["text"].clone();
            }
            if action == "place" {
                for key in ["path", "start", "end"] {
                    entry[key] = value[key].clone();
                }
            }
            thread["history"].as_array_mut().unwrap().push(entry);
        }
        "export" => {
            let selected = value["ids"]
                .as_array()
                .context("Choose questions to share.")?;
            rows.retain(|row| selected.contains(&row["id"]));
            ensure!(!rows.is_empty(), "Select at least one question.");
            for t in rows {
                strip_excerpt(t)
            }
            return Ok(json!({"schemaVersion":SCHEMA,"snapshot":snapshot,"threads":next}));
        }
        "import" => {
            let bundle = &value["bundle"];
            ensure!(
                bundle["schemaVersion"] == SCHEMA,
                "Choose an SRP discussion file."
            );
            ensure!(
                bundle["snapshot"] == snapshot,
                "Discussion snapshot mismatch. Open the same revision and scope."
            );
            changed = merge(rows, &bundle["threads"])?;
        }
        _ => bail!("Unknown discussion action."),
    }
    let result = json!({"threads":validate(&next)?,"files":audit["files"]});
    verify(&result, snapshot)?;
    Ok(json!({"threads":result["threads"],"changed":changed}))
}
