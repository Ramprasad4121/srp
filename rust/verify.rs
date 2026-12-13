//! Reproducible checks for the accounting reference model and the Rust SARIF policy.

use crate::sarif::{self, Counts};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const SCALE: u32 = 10_000;
const FEE_CASES: usize = 100_010_000;
const ENGINE: &str = concat!("SRP Rust ", env!("CARGO_PKG_VERSION"));
const GATE_CASES: usize = 3_150_001;
const PASSED: &str = "passed";
const FAILED: &str = "failed";
const INCOMPLETE: &str = "incomplete";

fn digest(inputs: &[(&str, &str)]) -> String {
    let mut hash = Sha256::new();
    for (name, source) in
        std::iter::once(&("rust/verify.rs", include_str!("verify.rs"))).chain(inputs)
    {
        hash.update(format!("{name}\0{}\0", source.len()));
        hash.update(source.as_bytes());
    }
    format!("{:x}", hash.finalize())
}

// For amount = SCALE*q + r, this model covers only the residual r.
// Compute the two shares independently so conservation is a separate check.
fn split_residue(r: u32, rate: u32) -> (u32, u32) {
    let fee = r * rate / SCALE;
    let payout = (r * (SCALE - rate)).div_ceil(SCALE);
    (fee, payout)
}

fn verify_residues(split: impl Fn(u32, u32) -> (u32, u32)) -> Result<usize> {
    let mut cases = 0;
    for r in 0..SCALE {
        for rate in 0..=SCALE {
            let (fee, payout) = split(r, rate);
            let product = r * rate;
            ensure!(
                fee <= r
                    && payout <= r
                    && fee + payout == r
                    && fee * SCALE <= product
                    && product < (fee + 1) * SCALE,
                "Residual allocation failed at r={r}, rate={rate}, fee={fee}, payout={payout}."
            );
            cases += 1;
        }
    }
    Ok(cases)
}

// Policy examples and their expected ranks are independent from the gate's
// parser. An omitted score or level falls through to the next policy source.
struct Profile {
    score: Option<u8>,
    level: Option<u8>,
    result: Value,
    rule: Value,
}

fn profiles() -> Vec<Profile> {
    let scores = [
        (Value::Null, None),
        (json!(0), Some(0)),
        (json!("0.1"), Some(1)),
        (json!(3.99), Some(1)),
        (json!(4), Some(2)),
        (json!(6.99), Some(2)),
        (json!(7), Some(3)),
        (json!("8.99"), Some(3)),
        (json!(9), Some(4)),
        (json!(10), Some(4)),
    ];
    let levels = [
        (None, None),
        (Some("none"), Some(0)),
        (Some("note"), Some(1)),
        (Some("warning"), Some(2)),
        (Some("error"), Some(3)),
    ];
    let mut profiles = Vec::new();
    for (value, score) in scores {
        for (name, level) in levels {
            let mut result = json!({"ruleId":"example"});
            let mut rule = json!({"id":"example"});
            if score.is_some() {
                let properties = json!({"security-severity":value});
                result["properties"] = properties.clone();
                rule["properties"] = properties;
            }
            if let Some(name) = name {
                result["level"] = json!(name);
                rule["defaultConfiguration"] = json!({"level":name});
            }
            profiles.push(Profile {
                score,
                level,
                result,
                rule,
            });
        }
    }
    profiles
}

fn check_case(report: &Value, threshold: u8, expected: Counts, case: usize) -> Result<()> {
    let actual = sarif::count(report, threshold)
        .with_context(|| format!("Case {case}, threshold {threshold}, input {report}"))?;
    ensure!(
        expected == actual,
        "Case {case}, threshold {threshold}, input {report}. Expected {expected:?}, got {actual:?}."
    );
    Ok(())
}

fn check_ranks(
    report: &mut Value,
    active: bool,
    suppressed: bool,
    profiles: &[Profile],
    cases: &mut usize,
) -> Result<()> {
    for result in profiles {
        let entry = &mut report["runs"][0]["results"][0];
        for field in ["level", "properties"] {
            if let Some(value) = result.result.get(field) {
                entry[field] = value.clone();
            } else {
                entry.as_object_mut().unwrap().remove(field);
            }
        }
        for rule in profiles {
            report["runs"][0]["tool"]["driver"]["rules"][0] = rule.rule.clone();
            let rank = result
                .score
                .or(rule.score)
                .or(result.level)
                .or(rule.level)
                .unwrap_or(2);
            for threshold in 0..=5 {
                *cases += 1;
                check_case(
                    report,
                    threshold,
                    Counts {
                        active: active.into(),
                        suppressed: suppressed.into(),
                        blocking: (active && rank >= threshold).into(),
                    },
                    *cases,
                )?;
            }
        }
    }
    Ok(())
}

fn verify_gate() -> Result<usize> {
    let profiles = profiles();
    let kinds = [
        None,
        Some("fail"),
        Some("pass"),
        Some("informational"),
        Some("open"),
        Some("review"),
        Some("notApplicable"),
    ];
    let baselines = [
        None,
        Some("absent"),
        Some("new"),
        Some("unchanged"),
        Some("updated"),
    ];
    let suppressions = [
        (Value::Null, false),
        (json!([]), false),
        (json!([{"status":"underReview"}]), false),
        (json!([{"status":"rejected"}]), false),
        (json!([{"status":"accepted"}]), true),
        (json!([{"status":"rejected"},{"status":"accepted"}]), true),
    ];
    let mut cases = 0;
    for kind in kinds {
        for baseline in baselines {
            let failure = kind.unwrap_or("fail") == "fail" && baseline != Some("absent");
            for (list, accepted) in &suppressions {
                let mut result = json!({"ruleId":"example"});
                if let Some(value) = kind {
                    result["kind"] = json!(value);
                }
                if let Some(value) = baseline {
                    result["baselineState"] = json!(value);
                }
                if !list.is_null() {
                    result["suppressions"] = list.clone();
                }
                let mut report = json!({"version":"2.1.0","runs":[{
                    "tool":{"driver":{"name":"model","rules":[{}]}}, "results":[result]
                }]});
                check_ranks(
                    &mut report,
                    failure && !accepted,
                    failure && *accepted,
                    &profiles,
                    &mut cases,
                )?;
            }
        }
    }
    let multiple = json!({"version":"2.1.0","runs":[
        {"tool":{"driver":{"name":"model"}},"results":[{"level":"error"},{"level":"warning"}]},
        {"tool":{"driver":{"name":"model"}},"results":[{"suppressions":[{"status":"accepted"}]},{"baselineState":"absent"}]}
    ]});
    cases += 1;
    check_case(
        &multiple,
        3,
        Counts {
            active: 2,
            suppressed: 1,
            blocking: 1,
        },
        cases,
    )?;
    Ok(cases)
}

fn outcome(
    result: Result<usize>,
    expected: usize,
    description: &str,
) -> (&'static str, Option<usize>, String) {
    match result {
        Ok(n) if n == expected => (PASSED, Some(n), description.to_owned()),
        Ok(n) => (
            INCOMPLETE,
            Some(n),
            format!("Expected {expected} cases, evaluated {n}."),
        ),
        Err(error) => (FAILED, None, format!("{error:#}")),
    }
}

pub fn run(timestamp: &str) -> Result<Value> {
    ensure!(
        !timestamp.trim().is_empty(),
        "Expected a browser timestamp."
    );
    let (fee_status, fee_cases, fee_detail) = outcome(
        verify_residues(split_residue),
        FEE_CASES,
        "Every residual split conserved the amount, stayed in bounds and rounded the fee down.",
    );
    let (gate_status, cases, gate_detail) = outcome(
        verify_gate(),
        GATE_CASES,
        "Counts matched the policy for every combination and one multi-run report.",
    );
    let status = match (fee_status, gate_status) {
        (FAILED, _) | (_, FAILED) => FAILED,
        (PASSED, PASSED) => PASSED,
        _ => INCOMPLETE,
    };
    Ok(json!({
        "schemaVersion":"srp.verification/v1",
        "generatedAt":timestamp,
        "revision":null,
        "status":status,
        "checks":[
            {
                "id":"fee-residue", "title":"Fee split remainders", "method":"exhaustive",
                "scope":"Check residual fee rounding, conservation and bounds for each of 10,000 remainders at 10,001 rates.",
                "assumptions":[
                    "For amount = 10,000 × q + r, only r from 0 to 9,999 is checked. Rates are whole basis points from 0 to 10,000.",
                    "The quotient term, full uint256 arithmetic and any deployed code are outside this finite model."
                ],
                "cases":fee_cases, "engine":ENGINE, "status":fee_status, "detail":fee_detail,
                "digest":digest(&[])
            },
            {
                "id":"sarif-gate", "title":"SARIF gate counts", "method":"exhaustive",
                "scope":"Check active, suppressed and blocking totals against the finite policy model.",
                "assumptions":[
                    "One inline rule and result per combination, plus one aggregation report.",
                    "Only the listed scores, levels, kinds, baselines, suppressions and thresholds are covered."
                ],
                "cases":cases, "engine":ENGINE,
                "status":gate_status, "detail":gate_detail,
                "digest":digest(&[("rust/sarif.rs", include_str!("sarif.rs"))])
            }
        ]
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn residue_checks_detect_incorrect_rounding_and_conservation() {
        assert_eq!(split_residue(9_999, 10_000), (9_999, 0));
        assert_eq!(split_residue(1, 1), (0, 1));
        assert_eq!(split_residue(5, 5_000), (2, 3));
        // This variant conserves the amount but rounds the fee up.
        let wrong_fee = verify_residues(|r, rate| {
            let fee = (r * rate).div_ceil(SCALE);
            (fee, r - fee)
        })
        .unwrap_err();
        assert!(wrong_fee.to_string().contains("r=1, rate=1"));
        assert!(verify_residues(|_, _| (0, 0)).is_err());
        assert_eq!(outcome(Ok(1), FEE_CASES, "test").0, INCOMPLETE);
        assert_eq!(outcome(Err(wrong_fee), FEE_CASES, "test").0, FAILED);
    }

    #[test]
    fn case_failure_identifies_input_and_threshold() {
        let report = json!({"version":"2.1.0","runs":[{"tool":{"driver":{"name":"example"}}}]});
        let err = check_case(
            &report,
            2,
            Counts {
                active: 1,
                ..Counts::default()
            },
            42,
        )
        .unwrap_err();
        assert!(err.to_string().contains("Case 42, threshold 2"));
        assert!(err.to_string().contains("example"));
    }

    #[test]
    fn all_score_level_pairs_exercise_the_rust_gate() {
        let mut report = json!({"version":"2.1.0","runs":[{
            "tool":{"driver":{"name":"example","rules":[{}]}},"results":[{"ruleId":"example"}]
        }]});
        let mut cases = 0;
        check_ranks(&mut report, true, false, &profiles(), &mut cases).unwrap();
        assert_eq!(cases, 15_000);
    }
}
