//! SRP's website runs the same Rust code on the UI thread and in the
//! verification worker. Each module instance owns one reusable message buffer.
mod review;
mod sarif;
mod snapshot;
mod spec;
mod threads;
mod validation;
mod verify;

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::cell::RefCell;

fn dispatch(request: &Value) -> Result<Value> {
    let value = &request["value"];
    match request["action"].as_str() {
        Some("snapshot") => {
            snapshot::identity(&validation::validate_audit(value)?).map(Value::String)
        }
        Some("advance") => snapshot::advance(value),
        Some("diff") => snapshot::diff(value),
        Some("carryThreads") => threads::carry(value),
        Some("discussion") => threads::discussion(value),
        Some("spec") => spec::evaluate(value),
        Some("audit") => validation::validate_audit(value),
        Some("receipt") => validation::validate_receipt(value),
        Some("markdown") => validation::markdown(value).map(Value::String),
        Some("status") => Ok(json!(review::status(value)?)),
        Some("revision") => review::revision(&value["previous"], &value["sources"]),
        Some("independent") => {
            review::independent(&value["audit"], &value["reviewer"], &value["date"])
        }
        Some("record") => review::record(value),
        Some("compare") => review::compare(&value["audit"], &value["record"]),
        Some("verify") => verify::run(value.as_str().context("Expected verification time")?),
        Some("sarif") => {
            let threshold = value["threshold"]
                .as_u64()
                .filter(|&n| n <= 5)
                .context("Invalid threshold")?;
            sarif::check(&value["report"], threshold as u8)
        }
        _ => bail!("Unknown workspace operation"),
    }
}

thread_local! {
    static MESSAGE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

// JS writes exactly 'size' UTF-8 bytes into the returned view, then calls run.
// No guest pointer is accepted from JS. Each call may invalidate all views.
#[unsafe(no_mangle)]
pub extern "C" fn prepare(size: u32) -> *mut u8 {
    MESSAGE.with_borrow_mut(|buffer| {
        buffer.resize(size as usize, 0);
        buffer.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn run() -> *const u8 {
    MESSAGE.with_borrow_mut(|buffer| {
        let result = serde_json::from_slice(buffer)
            .context("Invalid workspace data")
            .and_then(|request| dispatch(&request));
        buffer.clear();
        let response = match result {
            Ok(value) => json!({"value": value}),
            Err(err) => json!({"error":format!("{err:#}")}),
        };
        serde_json::to_writer(&mut *buffer, &response)
            .expect("serializing JSON values into memory");
        buffer.as_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn response_len() -> usize {
    MESSAGE.with_borrow(Vec::len)
}
