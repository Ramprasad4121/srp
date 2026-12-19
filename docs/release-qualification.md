# SRP website release qualification

Use this checklist to decide whether a **specific pair of commits** is ready for a stable release. It describes the required evidence. The [research log](research-log.md) separates observations on the previous release from pending tests. A merged PR or a passing unit test alone cannot establish browser compatibility or data recovery.

## Candidate support policy

The 1.0 candidate targets current desktop Chromium with JavaScript, WebAssembly, Web Workers and IndexedDB enabled. Narrow layouts are tested in Chromium. Firefox, WebKit, Safari and physical mobile devices are pending qualification. Hosted model access depends on provider and browser settings. The local review, report and model workflows require no account.

This candidate reads v1 and v2 review files and v1 history files. Keep the original backup when transferring from an earlier release. Future schema versions require an updated reader. Roll back by merging an SRP PR that restores the previous workspace source and binary together. The older database contains the original reviews, while candidate edits stay in separate storage. Keep a candidate backup before rollback and reopen it in a compatible build.

Report reproducible problems through [SRP issues](https://github.com/Ramprasad4121/srp/issues) with a synthetic example, the version, browser, expected result and actual result. Never attach keys, project source, private review exports or client names. Maintainers should prioritize data loss, incorrect carryover and unintended sharing before feature work.

## What users can rely on

- Reviews belong to a browser profile and site origin. Another device, a different port or a preview deployment can show an empty workspace. Multiple paths on the same origin share a storage boundary.
- Browser storage can fill up or be cleared. Private sessions usually discard their data on exit. Save important work explicitly, download **Full JSON** and verify it by importing a copy into another profile. Use **Back up history** to preserve links between available snapshots. Check the count and keep separate backups for any missing revisions.
- Full JSON can contain contract code, private notes and discussion. Treat it as sensitive. A return record only carries review metadata and decisions. Even paths and reviewer names may identify a project. A report or receipt cannot replace a backup.
- A reviewer name is self-reported. File identity, reading progress, question status and mathematical evidence are separate claims. No combination of these proves an entire contract correct.

## Build and test the actual package

Use the [workspace build instructions](workspace.md#maintaining-the-website-package). Run native Rust and browser-binary tests on the same revision. After publication and cache refresh, verify that a clean checkout of the published commit produces the digest served by R12 Labs.

```sh
set -eu
out=$(mktemp -d)
node scripts/export-workspace.mjs "$out/public"
digest=$(node scripts/package-workspace.mjs "$out/public" "$out/channel" "$(git rev-parse HEAD)")
sha256sum "$out/public/workspace/srp.wasm"
npm ci --ignore-scripts
node scripts/smoke-workspace.mjs "$out/public" --served "$digest"
curl -fsS -D "$out/headers" -o /dev/null https://r12labs.xyz/srp-workspace/index.html
tr -d '\r' < "$out/headers" | grep -i "^x-srp-release: $digest$"
```

The Chrome check compares every requested workspace asset with the export. To rehearse with a local production build of the website, append its loopback origin (for example `http://127.0.0.1:4490`) to the `--served` command. The export and the site's selected release must match. Verify the bytes of assets outside the startup path with the R12 Labs delivery check.

An `X-SRP-Release` value of `bundled` indicates the website fallback. If the digest differs, compare the published commit and digest in [latest.json](https://raw.githubusercontent.com/Ramprasad4121/srp/r12labs-workspace/latest.json) with the intended revision, then check the Browser workspace run and website deployment before signing off.

Run the website's `scripts/srp-qa.mjs` against its local production preview. Record the URL's origin, browser engine and version, viewport, build IDs and results. Use mock provider responses and public or synthetic projects. Never put client data into test artifacts.

## Rehearse the migration and rollback

Use disposable profiles. Pin the previously deployed package and the candidate. Serve **one package at a time on the same origin** for steps 1–5. Keep browser site data between steps. Separately test a clean install. A side-by-side deployment on different origins tests portability only.

1. **Seed the old version.** Create a two-file review with a UTF-8 byte order mark, CRLF endings, Unicode note, reviewed file, unread file and receipt. Create a revision with one edit. Export both snapshots. Record the original source hashes and decisions.
2. **Keep one old tab open.** Switch the served files to the candidate, then open a new tab. If an upgrade is blocked, require actionable guidance. Close the old tab and retry. A separate database can avoid blocking but must still preserve the old rows and handle repeated imports.
3. **Check migration twice.** Reload the candidate twice. Compare original bytes, paths, decisions, notes, revision labels and receipt scope. Verify counts stay constant. Unsupported rows must remain recoverable without hiding other projects. A local label must never acquire a GitHub origin through migration.
4. **Save new work.** Add a question, generate a return record and attach a model receipt when supported. Export a fresh backup. Restore it into a clean profile and compare all supported fields. Verify whether earlier source versions are available before relying on a historical comparison.
5. **Roll back the complete website package.** Reopen the original version. Verify prior work remains usable or a tested recovery route is available. The old writer must never silently discard newer fields. Restore the candidate and check its new work is present exactly once. Test an old-tab edit separately and account for any divergent copy.
6. **Cross the origin boundary.** On another origin and browser engine, start empty, import the backup and compare again. Reimport as a new copy. A newer unsupported schema should give a recoverable message. Preserve the input file and existing rows.

## Failure and interoperability matrix

| Rehearsal | Acceptance condition |
| --- | --- |
| Save conflicting edits from two tabs | The second save identifies the conflict and preserves the draft. Reloading shows the first committed change. |
| Abort a write after its request succeeds | No success message. The old row survives, the unsaved draft can be copied and retry works. Test an actual storage limit separately. |
| Start without IndexedDB or with a rejected storage request | Clearly state what cannot be saved. Verification remains available. |
| Restore a mixed collection | A single unknown row cannot suppress other valid records. No destructive reset or implicit overwrite. |
| Exercise limits and invalid input | Test 300 and 301 files, exactly 4 MiB and one byte over, invalid UTF-8, duplicate paths, long notes and escaped text. Include any base files. Every permitted saved backup must fit the import limit after JSON encoding. |
| Exchange between independent browsers | A matching record identifies the reviewed snapshot. A changed file, root, network or build context cannot silently inherit an unrelated decision. Older records lacking snapshot identity must be marked as limited. |
| Interrupt a public import or replay | A moved head, incomplete listing, failed read, stop or timeout leaves the last good review intact. The UI must never upgrade incomplete work to a passing result. |
| Review network and downloads | Local-only work requires no provider request. Previewing text and choosing a model send nothing. Confirm the exact opt-in payload with a mock endpoint. Inspect default records for private notes, source or keys. |
| Review on a phone and with a keyboard | Exercise the company navigation, change queue, questions, export and restore at 320 px and desktop width. Check focus, zoom, reduced motion and long paths. |

For browser coverage, record Chromium, Firefox and WebKit results individually. Include real Safari and a mobile device before claiming those environments are supported. An unavailable browser stays **untested**. Emulating a small screen in Chromium measures layout only.

## Release decision

Run two consecutive rehearsals from fresh test profiles. Each must cover upgrade, restore, compatibility and rollback. Stop rollout on a lost decision, stale approval or unintended disclosure. Retain the prior package and the affected backup, fix the issue, add a regression test and restart the two-run sequence. Keep untested cases visible in the release notes. A maintainer records the decision.

| Rehearsal | Engine and site commits | WASM digest | Browser versions | Upgrade / restore / rollback | Gaps and evidence | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Pending | Pending | Pending | Pending | Pending | Pending |
| 2 | Pending | Pending | Pending | Pending | Pending | Pending |

For a release report, copy the table into the PR. Attach only shareable evidence. Keep product adoption results in the [pilot log](research-log.md#pilot-instrument) alongside the technical decision.
