//! Count results in an inline SARIF 2.1.0 report using the same policy as srp-ci.

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::collections::HashMap;

fn object<'a>(value: &'a Value, label: &str) -> Result<&'a Value> {
    ensure!(value.is_object(), "{label} must be an object");
    Ok(value)
}

// Missing optional objects have no fields. Explicit nulls are malformed.
fn optional<'a>(parent: &'a Value, key: &str) -> Result<&'a Value> {
    match parent.get(key) {
        Some(value) => object(value, key),
        None => Ok(&Value::Null),
    }
}

fn list<'a>(parent: &'a Value, key: &str) -> Result<&'a [Value]> {
    match parent.get(key) {
        Some(value) => Ok(value
            .as_array()
            .with_context(|| format!("{key} must be an array"))?),
        None => Ok(&[]),
    }
}

fn score(item: &Value) -> Result<Option<u8>> {
    let Some(value) = optional(item, "properties")?.get("security-severity") else {
        return Ok(None);
    };
    let number = match value.as_str() {
        Some(raw) => {
            let text = raw.trim();
            let digits = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit());
            let decimal = text
                .split_once('.')
                .is_some_and(|(a, b)| digits(a) && digits(b));
            ensure!(
                digits(text) || decimal,
                "expected decimal security-severity"
            );
            text.parse::<f64>().ok()
        }
        None => value.as_f64(),
    }
    .context("expected numeric security-severity")?;
    ensure!(
        (0.0..=10.0).contains(&number),
        "security-severity must be a score from 0 to 10"
    );
    Ok(Some(if number >= 9.0 {
        4
    } else if number >= 7.0 {
        3
    } else if number >= 4.0 {
        2
    } else if number > 0.0 {
        1
    } else {
        0
    }))
}

fn rank(result: &Value, rule: &Value) -> Result<u8> {
    let defaults = optional(rule, "defaultConfiguration")?;
    let level = result.get("level").or_else(|| defaults.get("level"));
    let fallback = match level {
        None => 2,
        Some(value) => match value.as_str() {
            Some("none") => 0,
            Some("note") => 1,
            Some("warning") => 2,
            Some("error") => 3,
            _ => bail!("invalid SARIF result level"),
        },
    };
    if let Some(value) = score(result)? {
        return Ok(value);
    }
    Ok(score(rule)?.unwrap_or(fallback))
}

struct Component<'a> {
    descriptor: &'a Value,
    rules: &'a [Value],
    by_id: HashMap<&'a str, &'a Value>,
}

impl<'a> Component<'a> {
    fn read(descriptor: &'a Value) -> Result<Self> {
        object(descriptor, "tool component")?;
        let rules = list(descriptor, "rules")?;
        let mut by_id = HashMap::with_capacity(rules.len());
        for rule in rules {
            let id = rule["id"]
                .as_str()
                .filter(|id| !id.is_empty())
                .context("rule must have an ID")?;
            by_id.insert(id, rule);
        }
        Ok(Self {
            descriptor,
            rules,
            by_id,
        })
    }
}

// SARIF allows a negative index to signal that the object is identified by name.
fn index(value: &Value) -> Result<Option<usize>> {
    let Some(number) = value.as_f64().filter(|n| *n >= 0.0) else {
        return Ok(None);
    };
    ensure!(number.fract() == 0.0, "expected an integer SARIF index");
    Ok(Some(number as usize))
}

fn rule_for<'a>(components: &[Component<'a>], result: &Value) -> Result<&'a Value> {
    let reference = optional(result, "rule")?;
    let tool = optional(reference, "toolComponent")?;
    let selected = if let Some(i) = index(&tool["index"])? {
        // Extension indices start at zero. The driver is stored first.
        components[1..].get(i)
    } else if tool["guid"].is_string() {
        components
            .iter()
            .find(|c| c.descriptor["guid"] == tool["guid"])
    } else if tool["name"].is_string() {
        components
            .iter()
            .find(|c| c.descriptor["name"] == tool["name"])
    } else {
        components.first()
    }
    .context("result references an unknown tool component")?;

    let field = |key: &str, fallback: &str| {
        result
            .get(key)
            .filter(|value| !value.is_null())
            .unwrap_or(&reference[fallback])
    };
    if let Some(i) = index(field("ruleIndex", "index"))? {
        return selected
            .rules
            .get(i)
            .context("result rule index is out of range");
    }
    Ok(field("ruleId", "id")
        .as_str()
        .and_then(|id| selected.by_id.get(id).copied())
        .unwrap_or(&Value::Null))
}

#[derive(Default, Debug, Eq, PartialEq)]
pub(crate) struct Counts {
    pub active: usize,
    pub suppressed: usize,
    pub blocking: usize,
}

impl Counts {
    fn add_run(&mut self, run: &Value, threshold: u8) -> Result<()> {
        object(run, "run")?;
        let external = optional(run, "externalPropertyFileReferences")?;
        ensure!(
            external.get("driver").is_none(),
            "report references external gate data"
        );
        for key in ["results", "extensions", "invocations"] {
            ensure!(
                list(external, key)?.is_empty(),
                "report references external gate data"
            );
        }
        let tool = object(&run["tool"], "run tool")?;
        let driver = object(&tool["driver"], "tool driver")?;
        ensure!(
            driver["name"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty()),
            "tool driver must have a name"
        );
        let mut overrides = false;
        for invocation in list(run, "invocations")? {
            let succeeded = invocation["executionSuccessful"]
                .as_bool()
                .context("invocation executionSuccessful must be a boolean")?;
            ensure!(succeeded, "failed scanner invocation");
            overrides |= !list(invocation, "ruleConfigurationOverrides")?.is_empty();
        }
        let components = std::iter::once(driver)
            .chain(list(tool, "extensions")?)
            .map(Component::read)
            .collect::<Result<Vec<_>>>()?;
        'results: for result in list(run, "results")? {
            object(result, "result")?;
            match result.get("kind").filter(|value| !value.is_null()) {
                None => (),
                Some(value) => match value.as_str() {
                    Some("fail") => (),
                    Some("pass" | "informational" | "open" | "review" | "notApplicable") => {
                        continue;
                    }
                    _ => bail!("invalid SARIF result kind"),
                },
            }
            if result["baselineState"] == "absent" {
                continue;
            }
            for item in list(result, "suppressions")? {
                if object(item, "suppression")?["status"] == "accepted" {
                    self.suppressed += 1;
                    continue 'results;
                }
            }
            ensure!(
                !overrides || result.get("level").is_some(),
                "export effective levels when using invocation rule overrides"
            );
            let severity = rank(result, rule_for(&components, result)?)?;
            self.active += 1;
            self.blocking += usize::from(severity >= threshold);
        }
        Ok(())
    }
}

pub(crate) fn count(input: &Value, threshold: u8) -> Result<Counts> {
    ensure!(threshold <= 5, "expected a threshold in 0..=5");
    ensure!(input["version"] == "2.1.0", "expected SARIF version 2.1.0");
    let runs = list(input, "runs")?;
    ensure!(!runs.is_empty(), "expected at least one SARIF run");
    let mut totals = Counts::default();
    for (i, run) in runs.iter().enumerate() {
        totals
            .add_run(run, threshold)
            .with_context(|| format!("runs[{i}]"))?;
    }
    Ok(totals)
}

/// Thresholds 0 through 4 mean informational through critical. 5 disables blocking.
pub fn check(input: &Value, threshold: u8) -> Result<Value> {
    let totals = count(input, threshold)?;
    Ok(
        json!({"active": totals.active, "suppressed": totals.suppressed, "blocking": totals.blocking}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        json!({"version":"2.1.0","runs":[{
            "tool":{"driver":{"name":"example","rules":[{"id":"unit","properties":{"security-severity":"7.0"}}]},
                    "extensions":[{"name":"extra","guid":"xxx","rules":[{"id":"row","defaultConfiguration":{"level":"error"}}]}]},
            "results":[{"ruleId":"unit","level":"note"}]
        }]})
    }

    #[test]
    fn result_score_then_rule_score_then_level() {
        let mut report = fixture();
        assert_eq!(check(&report, 3).unwrap()["blocking"], 1);
        report["runs"][0]["results"][0]["properties"] = json!({"security-severity":0});
        assert_eq!(check(&report, 1).unwrap()["blocking"], 0);
        report["runs"][0]["results"] = json!([{"level":"warning"},{}]);
        assert_eq!(check(&report, 2).unwrap()["blocking"], 2);
        assert_eq!(check(&report, 5).unwrap()["active"], 2);
        assert_eq!(check(&report, 5).unwrap()["blocking"], 0);
    }

    #[test]
    fn resolves_extension_rules_by_index_name_and_guid() {
        let mut report = fixture();
        report["runs"][0]["results"] = json!([
            {"rule":{"index":0,"toolComponent":{"index":0}}},
            {"rule":{"id":"row","toolComponent":{"name":"extra"}}},
            {"ruleIndex":0,"rule":{"toolComponent":{"guid":"xxx"}}}
        ]);
        assert_eq!(check(&report, 3).unwrap()["blocking"], 3);
        report["runs"][0]["results"][0]["rule"]["index"] = json!(1);
        assert!(check(&report, 5).is_err());
    }

    #[test]
    fn malformed_scores_and_incomplete_runs_return_errors() {
        for score in [
            json!(-1),
            json!(11),
            json!("2e0"),
            json!("+4"),
            json!("3."),
            Value::Null,
        ] {
            let mut report = fixture();
            report["runs"][0]["results"][0]["properties"] = json!({"security-severity":score});
            assert!(check(&report, 5).is_err());
        }
        let mut report = fixture();
        let run = &mut report["runs"][0];
        run["invocations"] = json!([{"executionSuccessful":false}]);
        assert!(check(&report, 5).is_err());
        report["runs"][0]["invocations"] =
            json!([{"executionSuccessful":true,"ruleConfigurationOverrides":[{}]}]);
        report["runs"][0]["results"] = json!([{}]);
        assert!(check(&report, 5).is_err());
        report["runs"][0]["results"][0]["level"] = json!("warning");
        assert!(check(&report, 5).is_ok());
        report["runs"][0]["externalPropertyFileReferences"] = json!({"results":[{}]});
        assert!(check(&report, 5).is_err());
    }
}
