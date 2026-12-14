//! Small, replayable accounting models. No uploaded program or source is executed.
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

// The version is specific to these arithmetic semantics. Unrelated UI releases
// must not make existing receipts unreplayable.
const ENGINE: &str = "SRP accounting 1";
const LIMIT: u64 = 50_000;
const BPS: u128 = 10_000;

fn digest(value: &Value) -> Result<String> {
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(value)?)))
}

// Decimal strings prevent a browser silently rounding values above 2^53.
fn integer(input: &Value, key: &str) -> Result<u64> {
    let s = input[key].as_str().unwrap_or("");
    ensure!(
        !s.is_empty()
            && s.len() <= 20
            && s.bytes().all(|b| b.is_ascii_digit())
            && (s == "0" || !s.starts_with('0')),
        "Enter {key} as a nonnegative whole number without leading zeros."
    );
    s.parse()
        .with_context(|| format!("{key} exceeds 18446744073709551615."))
}

fn rounded(n: u128, d: u128, up: bool) -> u128 {
    if up { n.div_ceil(d) } else { n / d }
}

struct Evidence {
    title: &'static str,
    property: &'static str,
    assumptions: &'static str,
    expected: u64,
    cases: u64,
    failed: u64,
    detail: String,
}

impl Evidence {
    // Retain the first example, or the first counterexample when one exists.
    // Always finish the full domain. Formatting every case would waste memory.
    fn observe(&mut self, holds: bool, explain: impl FnOnce() -> String) {
        if self.cases == 0 || (!holds && self.failed == 0) {
            self.detail = explain();
        }
        self.cases += 1;
        self.failed += u64::from(!holds);
    }
}

fn fees(input: &Value, up: bool) -> Result<Evidence> {
    let low = integer(input, "amountMin")?;
    let high = integer(input, "amountMax")?;
    let start = integer(input, "rateMin")?;
    let end = integer(input, "rateMax")?;
    let minimum = u128::from(integer(input, "minimumPayout")?);
    ensure!(
        low <= high && start <= end,
        "Each minimum must be at most its maximum."
    );
    ensure!(
        end <= 10_000,
        "Fee rates must be between 0 and 10,000 basis points."
    );
    let expected = (u128::from(high - low) + 1) * u128::from(end - start + 1);
    ensure!(
        expected <= u128::from(LIMIT),
        "Narrow the ranges to at most 50,000 combinations."
    );
    let mut result = Evidence {
        title: "Fee allocation",
        property: "fee-conservation-and-payout/v1",
        assumptions: "Inclusive whole amounts and basis points. The fee rounds as specified. The payout receives the balance. Both shares must conserve the amount and every payout must meet the minimum.",
        expected: expected as u64,
        cases: 0,
        failed: 0,
        detail: String::new(),
    };
    for amount in low..=high {
        let a = u128::from(amount);
        for rate in start..=end {
            let scaled = a * u128::from(rate);
            let fee = rounded(scaled, BPS, up);
            // Independent complementary calculation, with the opposite rounding.
            let payout = rounded(a * (BPS - u128::from(rate)), BPS, !up);
            let correct = if up {
                scaled <= fee * BPS && fee * BPS < scaled + BPS
            } else {
                fee * BPS <= scaled && scaled < (fee + 1) * BPS
            };
            result.observe(correct && fee + payout == a && payout >= minimum,
                || format!("Amount {amount} at {rate} bp gives fee {fee} and payout {payout}. Minimum payout {minimum}."));
        }
    }
    Ok(result)
}

fn vesting(input: &Value, up: bool) -> Result<Evidence> {
    let total = u128::from(integer(input, "allocation")?);
    let periods = integer(input, "periods")?;
    let cliff = integer(input, "cliff")?;
    let cap = u128::from(integer(input, "releaseCap")?);
    ensure!(
        (1..LIMIT).contains(&periods),
        "Choose between 1 and 49,999 periods."
    );
    ensure!(cliff <= periods, "The cliff cannot follow the last period.");
    let mut result = Evidence {
        title: "Linear vesting",
        property: "vesting-and-release-cap/v1",
        assumptions: "Equal periods. Nothing unlocks before the cliff. Accrued units unlock at the cliff. Cumulative release must be monotone and finish at the allocation. Each release must stay within the cap.",
        expected: periods + 1,
        cases: 0,
        failed: 0,
        detail: String::new(),
    };
    let mut previous = 0;
    let mut peak = 0;
    for t in 0..=periods {
        let vested = if t < cliff {
            0
        } else {
            rounded(total * u128::from(t), u128::from(periods), up)
        };
        let release = vested.saturating_sub(previous);
        let holds = previous <= vested
            && vested <= total
            && (t >= cliff || vested == 0)
            && (t != periods || vested == total)
            && release <= cap;
        result.observe(holds, || {
            format!("Period {t} releases {release} units, with {vested} vested. Release cap {cap}.")
        });
        peak = peak.max(release);
        previous = vested;
    }
    if result.failed == 0 {
        result.detail = format!(
            "Peak release {peak} units per period. Release cap {cap}. Final allocation {total}."
        );
    }
    Ok(result)
}

fn calculate(input: &Value, snapshot: &Value) -> Result<Value> {
    ensure!(
        snapshot.is_null()
            || snapshot.as_str().is_some_and(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            }),
        "Invalid snapshot digest."
    );
    let unit = input["unit"].as_str().unwrap_or("");
    ensure!(
        (1..=24).contains(&unit.len())
            && unit
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')),
        "Use 1 to 24 letters, digits, hyphens or underscores for the base unit."
    );
    let up = match input["rounding"].as_str() {
        Some("up") => true,
        Some("down") => false,
        _ => bail!("Choose a rounding direction."),
    };
    let count = input.as_object().context("Expected a model.")?.len();
    let result = match input["template"].as_str() {
        Some("fee") if count == 8 => fees(input, up)?,
        Some("vesting") if count == 7 => vesting(input, up)?,
        _ => bail!("Unsupported accounting template or fields."),
    };
    ensure!(
        result.cases != 0 && result.cases == result.expected,
        "Incomplete enumeration."
    );
    let model = json!({"property": result.property, "input":input});
    let mut receipt = json!({
        "schemaVersion":"srp.accounting/v1",
        "title":result.title,"engine":ENGINE,"method":"finite",
        "property":result.property,"input":input,"assumptions":result.assumptions,
        "digest":digest(&model)?,"snapshot":snapshot,
        "limit":LIMIT,"expected":result.expected,"cases":result.cases,"failed":result.failed,
        "status":if result.failed == 0 {"passed"} else {"failed"},
        "detail":result.detail
    });
    receipt["recordDigest"] = json!(digest(&receipt)?);
    Ok(receipt)
}

// A digest alone does not establish correctness. Recompute every outcome and
// reject a mismatch anywhere in the portable record, including extra fields.
pub fn validate(receipt: &Value) -> Result<Value> {
    ensure!(
        receipt["schemaVersion"] == "srp.accounting/v1",
        "Choose an SRP accounting receipt."
    );
    let actual = calculate(&receipt["input"], &receipt["snapshot"])?;
    ensure!(
        actual == *receipt,
        "Receipt does not match the recomputed model. No result was accepted."
    );
    Ok(actual)
}

pub fn evaluate(value: &Value) -> Result<Value> {
    if let Some(receipt) = value.get("replay") {
        validate(receipt)
    } else {
        calculate(&value["input"], &value["snapshot"])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fee() -> Value {
        json!({"template":"fee","unit":"wei","amountMin":"10003","amountMax":"10003","rateMin":"250","rateMax":"250","minimumPayout":"9753","rounding":"down"})
    }

    #[test]
    fn replay_checks_computation_and_record_identity() {
        let a = calculate(&fee(), &json!("a".repeat(64))).unwrap();
        assert_eq!(a["status"], "passed");
        assert!(
            a["detail"]
                .as_str()
                .unwrap()
                .contains("fee 250 and payout 9753")
        );
        assert_eq!(validate(&a).unwrap(), a);
        let b = calculate(&fee(), &Value::Null).unwrap();
        assert_eq!(a["digest"], b["digest"]);
        assert_ne!(a["recordDigest"], b["recordDigest"]);
        let mut modified = a;
        modified["input"]["rounding"] = json!("up");
        assert!(validate(&modified).is_err());
        let fail = calculate(&modified["input"], &Value::Null).unwrap();
        assert_eq!(fail["status"], "failed");
        assert_eq!(fail["failed"], 1);
    }

    #[test]
    fn exact_u64_endpoints_and_nonvacuous_limits() {
        let mut f = fee();
        f["amountMax"] = json!(u64::MAX.to_string());
        assert!(calculate(&f, &Value::Null).is_err());
        f["amountMin"] = f["amountMax"].clone();
        f["rateMin"] = json!("0");
        f["rateMax"] = json!("10000");
        f["minimumPayout"] = json!("0");
        let r = calculate(&f, &Value::Null).unwrap();
        assert_eq!(r["cases"], 10001);
        assert_eq!(r["failed"], 0);
        for invalid in [
            json!("1e9"),
            json!("00"),
            json!("1.0"),
            json!(-1),
            json!("18446744073709551616"),
        ] {
            f["amountMin"] = invalid;
            assert!(calculate(&f, &Value::Null).is_err());
        }
    }

    #[test]
    fn vesting_catches_up_once_at_cliff_and_counts_every_period() {
        let mut v = json!({"template":"vesting","unit":"units","rounding":"down","allocation":"10003","cliff":"3","periods":"12","releaseCap":"2500"});
        let r = calculate(&v, &Value::Null).unwrap();
        assert_eq!(r["status"], "passed");
        assert_eq!(r["cases"], 13);
        v["rounding"] = json!("up");
        let r = calculate(&v, &Value::Null).unwrap();
        assert_eq!(r["failed"], 1);
        assert!(
            r["detail"]
                .as_str()
                .unwrap()
                .contains("Period 3 releases 2501")
        );
        v["periods"] = json!("0");
        assert!(calculate(&v, &Value::Null).is_err());
    }
}
