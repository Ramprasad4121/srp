---
name: verify-sarif-gate
description: Exhaustively checks SRP's SARIF gate counting and severity precedence over a finite input model. Use when changing the gate or reviewing its behavior.
---

# Verify the SARIF gate

From the repository root, run:

```sh
node .cursor/skills/verify-sarif-gate/check.mjs
```

Use Node 22.18 or newer. The checker imports the production `checkSarif` function and requires no additional packages. A mismatch exits nonzero and prints the input case, threshold, and expected and observed counts.

## Property

For each modeled result and threshold, a failure contributes to the active count only when it is present and has no accepted suppression. It contributes to the blocking count when its effective severity meets or exceeds the threshold. An accepted suppression on a present failure contributes only to the suppressed count. Result scores take precedence over rule scores, and levels supply the fallback.

The checker enumerates the Cartesian product of result kinds, baseline states, suppression cases, result and rule scores, result and rule levels, and thresholds. The score values cover all severity bands and include boundary and decimal string examples. A separate multi-run check exercises aggregation.

Report the number of cases and any counterexample. When extending the model, encode the expected behavior from the policy before running the checker. Keep expectations independent of the production rank and counting helpers. Distinguish the finite model from general claims about SARIF parsing. Malformed inputs, external files, invocation overrides, and rule reference resolution are outside this model.

The declared domain has 3,150,001 cases including aggregation. See [the verification guide](../../../docs/verification.md) for the dimensions and the full receipt command.
