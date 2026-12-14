# SRP research log

## 13 December 2026 · Browser storage and portability

**Question.** Can a reviewer reopen earlier work across browser upgrades, a partial write and a site rollback?

**Baseline.** [R12 Labs 23504f2](https://github.com/Ramprasad4121/r12labs/tree/23504f281a57257bfa32111ae2a72b2c1a593440/public/srp-workspace) with [SRP 4c41589](https://github.com/Ramprasad4121/srp/tree/4c41589a2e7bc933505259f0804e2531add0e5f9). The tests below used Chromium 156.0.8078.79 through Playwright with the pinned website package served from memory on loopback origins. They describe the previous release. Run the [qualification checklist](release-qualification.md) against each new candidate.

| Observation | Evidence | Implication |
| --- | --- | --- |
| Stale tab detected | After two tabs edited the same review, the second save failed, its typed note remained visible and reload showed the first save. | Preserve the same-row version check inside the write transaction. |
| Failed write rolled back | An injected transaction abort immediately after a successful put request left the draft visible. Reload showed the previous saved note. | Show a successful save only after transaction completion. |
| Single snapshot restored | Full JSON with a UTF-8 byte order mark, CRLF and saved note imported on a different port. Re-export produced the same parsed object. | Cross-origin transfer works for this sample. Earlier snapshots require their own backups. |
| Unknown field dropped | An extra field on a v1 backup disappeared after import and re-export by the baseline client. | A legacy editor cannot preserve arbitrary future data. Separate incompatible formats or isolate their writes. |
| Mixed database hid valid entries | A valid row plus a synthetic newer-format row in the baseline store caused the workspace to report unavailable storage after reload. | Validate records separately and offer recovery without erasing the collection. |
| Open tab blocked a version change | A request to open database version 2 while version 1 was open received the blocked event. | Explain how to close other tabs and retry, or isolate migrations in a separate store. |
| Storage exhaustion inconclusive | Chromium reported an active 128 KiB test quota override but permitted a larger revision. | The controlled transaction abort verifies the rollback path only. Real quota pressure remains unverified. |

### Repeat the observations

Use synthetic files in disposable browser profiles. Never modify a user's database. Serve the pinned website assets on two loopback ports. Create a personal audit with a file named `Balance.sol` containing the UTF-8 byte order mark, `contract Balance {}` and a trailing CRLF. Save one note and open its URL in a second tab.

1. Save a change in the first tab. Try a different change in the second. Compare the saved text after reload with both drafts.
2. In a disposable automation fixture, have the next successful IndexedDB put request call its transaction's abort method. Attempt another save. Capture the error and draft, then reload and compare the committed value.
3. Export Full JSON and import it on the second port. Compare parsed backup objects and original bytes. On a copy of the original backup, add an unknown top-level marker field. Compare the second round trip separately.
4. For the mixed-row case, insert a copy of the fixture row with a different ID and schema version `srp.review/future` into the baseline `srp.workspace` database's `audits` store. Reload and verify whether the good record remains visible.
5. In a separate disposable profile keep one old tab open. Request database version 2 and observe whether the upgrade blocks. Verify actual candidate behavior separately using the release checklist.

### Browser behavior behind these tests

| Browser contract | Engineering consequence |
| --- | --- |
| [IndexedDB upgrade](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB), [blocked](https://developer.mozilla.org/en-US/docs/Web/API/IDBOpenDBRequest/blocked_event) and [versionchange](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/versionchange_event) | A connection in another tab can delay upgrades. Handle both ends. Old code requesting a lower database version can fail after an in-place upgrade. |
| [Transaction completion](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event) | Validate first and only present committed changes after the whole transaction succeeds. |
| [Storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [estimate](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/estimate) and [persist](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist) | Storage is shared by origin. Estimates cannot guarantee a write. Persistent storage is a browser decision. Keep a portable backup even when permission is granted. |
| [Mobile page lifecycle](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event) | A close prompt can be skipped on mobile. Test explicit save and draft recovery after backgrounding the tab. |

Documentation reviewed via the [MDN source snapshot](https://github.com/mdn/content/tree/4c2dd661f375a02207fb78c49b876193224b400b/files/en-us/web/api). The live reference links above may change over time.

## Pilot instrument

**Status.** Proposed study. No participant outcomes have been collected in this log.

Recruit five developer–reviewer pairs from at least three projects with permission. Use two similarly sized change sets. Alternate whether the pair starts with the baseline or candidate, and alternate the change sets independently. Run on comparable devices. Keep project materials in the participants' browsers. Record only consented, anonymized observations. Exclude code, repository names, file paths, keys and private discussions.

### Script and scoring key

Give participants the task without showing the scoring key. Ask them to review a second version, explain the remaining work, resolve an open question, return their record, then evaluate a late change. Ask what a passing mathematical receipt actually establishes.

For one fixture, start with eight reviewed files in A. In B edit two, add one, remove one and keep five unchanged. One question stays open. The correct inventory is **three files to read, five inherited decisions, one removal and one unresolved question**. Change one file again in C. A record for B cannot complete C. For the other fixture change the names and affected paths while preserving workload.

Measure import separately. Start the task timer when both snapshots are ready. Stop at the first correct inventory. Record incomplete attempts and any coaching. For each pair with two valid times compute `1 − candidate seconds / baseline seconds`. Use the median of the paired reductions, show the number of valid pairs and retain failed attempts in the completion count. Require at least four paired times before interpreting the median.

| Pair code | First workflow | Input mode | Import times | Baseline / candidate seconds | Finished unaided | Explained evidence | Incident | Reused by day 14 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Blank template | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending |

The proposed decision thresholds are four of five unaided completions, 30% median time saved, five of five correct evidence explanations, zero lost decisions, stale approvals or disclosures, and three of five returning with a real revision within 14 days. Leave repeat use pending until observed. This small pilot informs the next design choice. It cannot substantiate a general performance or safety claim.

## Research cadence

| Trigger | Owner | Evidence to record |
| --- | --- | --- |
| Before a proposed feature | Product lead | One repeated task, the current baseline, a falsifiable prediction and the smallest trial that could disprove it. |
| Weekly during development | Engineer and independent reviewer | Repeat one high-risk fixture from the release checklist. Compare observed behavior with the prior build and record the exact commits and gaps. |
| Each release candidate | Release engineer | Two complete upgrade and rollback rehearsals, browser support matrix, previous regressions and the maintainer's decision. |
| After 14 days of pilot access | Product lead | Reuse counts, incomplete attempts and the single most frequent source of friction. Choose one follow-up experiment. |

For the next entry, record the date, owner, question, comparable builds, observation, limitations, decision and follow-up. File a focused regression test with fixes. Keep evidence local until explicitly approved for sharing.
