#!/usr/bin/env bash
# Build from the locked dependency graph without embedding machine-specific paths.
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="--remap-path-prefix=$CARGO_HOME=/cargo --remap-path-prefix=$PWD=/srp"
cargo +1.88.0 build --locked --target wasm32-unknown-unknown --release
install -m 644 target/wasm32-unknown-unknown/release/srp_workspace.wasm apps/web/public/workspace/srp.wasm
