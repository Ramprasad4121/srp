# Accounting models

In the R12 Labs workspace, open **Accounting models**. Run a standalone calculation or open the model from an audit to associate the result with its snapshot. No account or provider key is required. The worker receives the declared inputs and an optional snapshot digest. It does not receive source or notes.

## What a run establishes

SRP evaluates every point in the declared finite domain, including the endpoints. A pass covers that model, arithmetic and domain only. A failure identifies a mathematical input outside the declared rule. Compare each assumption with the project specification and check how the implementation represents rounding and intermediate arithmetic separately.

The unit label identifies the smallest accounting unit. SRP performs no conversion. Enter nonnegative whole numbers as decimal digits without separators, exponents or leading zeros. Values may be as large as 18,446,744,073,709,551,615. Browser inputs remain strings to preserve every digit. Rust widens products to 128 bits before division. A model cannot exceed 50,000 cases.

### Fee allocation

Choose minimum and maximum amounts, a whole basis-point rate range from 0 to 10,000, the direction for rounding fees and a required minimum payout. SRP tests every amount against every rate.

- Fee equals the selected rounding of `amount × rate / 10,000`.
- Payout equals the opposite rounding of `amount × (10,000 − rate) / 10,000`. SRP computes the shares separately and checks that they add to the amount.
- The fee must satisfy the exact integer rounding bounds. Every payout must meet the declared floor.

For amount 10,003 and rate 250 bp, rounding down gives a fee of 250 and a payout of 9,753. Rounding up gives 251 and 9,752. Try both with a minimum payout of 9,753. Across the default 100 amounts, rounding up misses that threshold once.

### Linear vesting

Choose the allocation, number of equal periods from 1 to 49,999, first unlock period, rounding direction and per-period release cap. The duration is measured in whole periods. Time 0 and the final period both count as cases.

Cumulative vested units are zero before the first unlock and then equal the rounded value of `allocation × elapsed periods / periods`. The first release includes all units accrued to that point. SRP checks that cumulative units never decrease or exceed the allocation, all units vest by the end, and each release meets the cap.

For allocation 10,003 over 12 periods with first unlock at period 3, rounding down releases 2,500 at the first unlock. Rounding up releases 2,501 there. A cap of 2,500 distinguishes the two rules.

## Save, replay and revise

1. Review the formula and inputs. Choose **Run model**. Each completed calculation shows the expected and evaluated counts, any failures and a concrete example or peak release. Stopping a run creates no receipt.
2. **Download receipt** exports the model inputs including the unit, assumptions, outcome, digests and optional snapshot association. Inspect these details before sharing. This is an unsigned JSON file. Its schema is `srp.accounting/v1`, distinct from the [reference harness](verification.md).
3. In another browser choose **Replay receipt** and select that file. SRP computes every case again. It accepts the file only if the entire recomputed record agrees. A failed calculation can reproduce exactly. Reproducing a failure leaves it failed.
4. **Attach to audit** saves one receipt on the matching snapshot. To use a calculation from another snapshot or an unassociated calculation, check its applicability and run it from the intended audit first. An edited form clears the displayed outcome. The saved receipt remains intact until explicitly replaced or removed.

## Evidence identity

The model digest is SHA-256 of the compact, recursively key-sorted UTF-8 JSON object containing `input` and `property`. An unchanged mathematical specification keeps its model digest across projects. The record digest is SHA-256 of the compact, sorted receipt before adding `recordDigest`. It covers the model digest, engine version, evaluated counts, result, snapshot association and other receipt fields.

Neither digest authenticates the reviewer or proves that a contract implements the specification. A person can generate a new, internally consistent receipt for different inputs. Compare the inputs and snapshot independently. These finite checks do not replace the separate symbolic proof of the reference accounting model in CI.
