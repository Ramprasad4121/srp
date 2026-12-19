# Continuous review on R12 Labs

Select **Import pull request** and enter a public GitHub PR URL. The browser reads PR metadata, the merge base and repository trees from GitHub. The folder list shows file counts and flags scopes over the limit on either side. Select a subdirectory and review the omitted files before importing. Each side accepts at most 300 supported UTF-8 sources totalling 4 MiB. The importer checks blob bytes, uses full commits and checks the head again before saving. It stops on a truncated inventory, a moved PR, an unreadable source or an unavailable GitHub request. No access token is required. GitHub can see the requests, and rate limits apply. For private work, use **New audit** with a local folder.

**Refresh PR** checks the selected source and commits again. When the snapshot, project name and comparison files match, SRP keeps the current review, including confirmed questions, saved returns and receipts. It creates a new revision for changes or to restore a missing comparison baseline. If another tab saved or deleted the review, SRP stops the refresh. Copy any unsaved notes, reload and check the latest review before retrying. **Import pull request** still starts a separate review even for the same PR.

The **Changes** panel lets you compare against the previous review or the PR merge base. Select **View** for a removed file or **Compare** for the line diff. Very large changes fall back to both complete sources. Use **Acknowledge** to record a removal against the previous snapshot. To compare folders use **New revision**, selecting the same root each time.

Changing the network, build context, local project name, repository, PR or selected root resets earlier marks. With a consistent context, only an identical path and unchanged file bytes inherit decisions. Notes on edited files provide prior context. Reopen other files if their meaning changed. The displayed snapshot digest binds the content, scope and revision. Local labels and imported records are self-reported.

## Questions

Select **Questions → Ask a question** or a line number. Choose the range, add your name and optionally an owner. A proposed answer needs confirmation by the original reviewer. Names are self-reported. On revision, inspect the original text and confirm suggested lines or place a question manually. Prior confirmations reopen. Private notes stay in the file editor. Pending questions and file reading are independent.

Use **Share questions** to export an explicit selection. The discussion file includes attribution, question and response text and placement history. Check your own text for sensitive details. It omits private notes and automatic source excerpts. The recipient uses **Import discussion** on the same snapshot. Diverging histories require manual reconciliation. Compare decisions separately with **Handoff → Check returned record**. Older records can show file differences but have no snapshot identity and cannot complete a new review.

## Storage transition

The browser copies previous reviews into a separate IndexedDB database once. The previous database remains intact. Close older tabs before editing. Older clients cannot edit the new format. Export **Full JSON** for each snapshot you want to keep and test importing your backup before clearing site data. A backup includes source and the GitHub comparison baseline when applicable. Use **Export → Back up history** to include available linked revisions. See [reports and backups](workspace.md#reports-and-backups) for limits and restore instructions. Imports always create copies.

## Reproduce the public project trial

The [public project workflow](../.github/workflows/project-qc.yml) runs on changes to workspace assets, the Rust engine, the export or the trial, weekly and on demand. It uses two closed OpenZeppelin Contracts pull requests and two independent browser profiles per case. It reads public files as data. The exercise evaluates SRP only. No third-party project code is executed and test marks carry no audit meaning.

| GitHub project | Scope | Expected change from merge base |
| --- | --- | --- |
| [OpenZeppelin Contracts #6926](https://github.com/OpenZeppelin/openzeppelin-contracts/pull/6926) | `contracts/utils/math` | Two edits and one identical file |
| [OpenZeppelin Contracts #6847](https://github.com/OpenZeppelin/openzeppelin-contracts/pull/6847) | `contracts/token/ERC20/extensions` | Nine additions and 17 identical files |

Use Node 24 and Chrome. Set `CHROME` to a Chromium executable if needed.

```sh
npm ci --ignore-scripts
out=$(mktemp -d)
node scripts/export-workspace.mjs "$out"
node scripts/check-refresh.mjs "$out"
node scripts/check-public-project.mjs "$out"
```

The first check uses an offline PR fixture to verify that a stale tab cannot inherit an outdated decision. It runs before publication. The second check requires public GitHub access. Select a Playwright browser with `QA_ENGINE=firefox` or `QA_ENGINE=webkit` after installing the corresponding engine. If Chrome cannot use the environment's trust store, the script's optional `--node-fetch` mode retrieves public HTTPS responses through Node and reuses immutable responses within the run. This mode does not test browser access to GitHub directly. GitHub rate limits and upstream availability apply. No token is required.

The test checks the head and merge-base commits and hashes the selected paths and contents from both snapshots. Investigate changed upstream inputs before updating expected values. It then checks the diff queue, discussion exchange, independent return, private note exclusion, receipt attachment and unchanged refresh twice. Changing the build context must create exactly one revision and keep the original evidence in its history.
