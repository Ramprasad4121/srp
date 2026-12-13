# Verification harness

SRP can check two separate claims offline. Z3 proves an integer accounting model for fee splits. A finite checker calls the production SARIF gate and compares its counts to an independent policy table. Each receipt records what was checked and the assumptions behind the result.

## Run locally

From a checkout, use Node 22.18 or newer with `z3` on your PATH. CI uses Node 24 and Z3 4.13.4. If needed, install the solver in a dedicated Python environment outside your checkout.

```sh
python3 -m venv ~/.venvs/srp-proof
. ~/.venvs/srp-proof/bin/activate
python -m pip install --only-binary=:all: z3-solver==4.13.4.0
z3 --version
```

```sh
npm run verify -- --out verification.json
npm run test:verification
```

Omit `--out` to print just the summary. The [CI workflow](../.github/workflows/verification.yml) publishes `verification.json` as the `srp-verification` artifact, including when a check fails. The SARIF checker also runs on its own without a solver via `node .cursor/skills/verify-sarif-gate/check.mjs`.

| Exit | Meaning | Review action |
| --- | --- | --- |
| 0 | Both checks passed. | Confirm the model covers your intended change. |
| 1 | At least one property failed. | Inspect the offending allocation or report and threshold. |
| 2 | Verification was incomplete or the invocation failed. | Resolve missing tools, solver errors or output errors and rerun. |

Use a fresh output path per CI run. A completed run replaces the requested JSON file atomically. When startup or writing fails, an older file may still exist.

## What the arithmetic proof covers

The [SMT-LIB model](../verification/fee-split.smt2) quantifies over all unsigned 256-bit amounts in smallest token units and all integer fee rates from 0 through 10,000 basis points. It splits the amount into whole lots of 10,000 and a remainder before multiplying by the rate. For 10,123 units at 250 basis points, the fee is 253 and the payout is 9,870.

The proof requires each intermediate to fit in a uint256 and the two outputs to sum to the original amount. It characterizes rounding with the independent inequality

```text
fee * 10000 <= amount * rate < (fee + 1) * 10000
```

Z3 first checks the domain has at least one input. It then searches for an input violating any of those requirements. Only `sat` followed by `unsat` passes. Two `sat` answers establish a counterexample. The runner requests an example allocation from Z3. Empty domains, unexpected answers, timeouts and solver errors leave the check incomplete.

To compare a different arithmetic design, change the definitions between the domain check and the specification, and update the bounds for every intermediate. Keep the specification independent. Run `z3 verification/fee-split.smt2` to inspect the raw answers. This proof concerns the reference expressions alone. Review the correspondence to your contract separately, including unit conversions, compiler semantics, transfers and state transitions.

## What the gate check covers

The [finite checker](../verification/sarif-gate.mjs) exercises 7 result kinds, 5 baseline states, 6 suppression lists, 10 choices each for result and rule scores, 5 choices each for result and rule levels and 6 thresholds. These include omitted fields, decimal strings, severity boundaries, rank zero and a disabled gate. Each of the 3,150,000 combinations checks active, suppressed and blocking counts. One additional report checks aggregation across runs. A changed case count requires an explicit update to the coverage assertion.

This enumeration covers the declared combinations. Parsing arbitrary reports, resolving references across components, invocation overrides and external data are outside its scope.

## Reading a receipt

See the [example receipt](../verification/example.json) from a local run. The `srp.verification/v1` format includes a timestamp, Git revision, overall outcome and per-check scope, assumptions, method, engine, outcome and detail. The case count is null for symbolic proofs or an unfinished enumeration. A check's SHA-256 digest covers the harness and its inputs, using each repository-relative path, a zero byte, decimal byte length, another zero byte and file contents in order. The runner comes first, followed by the model or the finite checker and production gate.

The revision is null if Git is unavailable or verification inputs contain local changes, as in the example. Other working tree changes are outside the receipt. Receipts are unsigned. Reproduce a result by checking out the recorded revision, matching the tool versions, running the harness and comparing digests and outcomes.
