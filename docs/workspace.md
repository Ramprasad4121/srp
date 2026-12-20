# Audit workspace

Open [SRP on R12 Labs](https://r12labs.xyz/srp) and choose **Open workspace**. Choose local files, import a public GitHub pull request or restore a saved SRP backup. A modern browser with WebAssembly and IndexedDB is enough for personal reviews. Hosted model drafting requires your provider key. Manual reviews and local calculations work without a key.

## During development

For a public GitHub change, use **Import pull request** and **Refresh PR**. See [continuous review](continuous.md) for the merge base, path selection and question workflow. For private work, keep the source on your device and follow these steps.

1. Choose **New audit**. Select individual files or a source directory. Enter the network and, if known, the Git commit. The revision is a label supplied by the reviewer.
2. Review a file and save your notes. **Add reference** inserts an editable URL and context. The resource links include Solodit and Pashov’s ai-web3-security. Only opening an external link takes you to that site.
3. **Mark reviewed** saves any edits and advances to the next unread file. Reopen a file to revisit it. The coverage bar counts files marked reviewed. It says nothing about execution coverage, proof coverage or the absence of defects.
4. For each change, open the previous audit, choose **New revision** and select the complete new snapshot using the same root folder. Compare the counts before saving. Existing notes follow exact paths. Review marks carry forward only when the project context, file path and file bytes remain the same. Treat notes on changed files as prior context.
5. On a changed file, **Compare** shows a line diff or both complete versions for large changes. The original snapshot stays available. Renames count as removal and addition. Acknowledge removals in **Changes**. Keep earlier snapshots for local comparisons. Check the applicability of any evidence again on each revision.

SRP accepts up to 300 UTF-8 source files totaling 4 MiB per audit, with extensions `.sol`, `.rs`, `.vy`, `.move`, `.cairo` and `.yul`. Folder selection ignores other extensions and strips the top folder name. Choose a source directory to avoid including dependencies. Individual file selection exposes only base names. Use a folder for duplicate base names.

## Review evidence

To specify your own fee or vesting rule, open [Accounting models](specifications.md) from the audit. Run the model, attach the receipt and share it for replay.

For the built-in reference checks, open **Verification → Run checks**. The Rust engine runs in a browser worker. You can stop the checks, leave the page open while reviewing another file, or download the resulting receipt. The browser evaluates two finite reference models.

| Check | What it establishes | Scope |
| --- | --- | --- |
| Fee rounding | The rounded fee and complementary payout stay in bounds, conserve the remainder and round the fee down. | 10,000 possible remainders at each of 10,001 whole basis-point rates. This omits the quotient and full-width arithmetic. |
| SARIF counts | The Rust report reader agrees with expected active, suppressed and blocking counts. | 3,150,000 combinations of policy inputs and thresholds, plus a multi-run report. |

These checks run without reading the selected contracts. They cannot certify an uploaded contract. The [CI verification harness](verification.md) separately proves properties of the full uint256 fee allocation model using Z3. Use **Open receipt** to inspect a saved run. **Run checks** creates a new receipt in your browser.

Within an audit, use **Verification → Attach latest run** to keep the most recent browser run from this tab, or **Attach receipt** to import a saved receipt. SRP checks the format and aggregate outcome. Receipts are unsigned. Read their scope, assumptions, check details and input digests before relying on them. The harness revision identifies the proof inputs.

**Open SARIF** accepts an existing inline SARIF 2.1.0 report up to 10 MiB. Choose a threshold or **Count only**. The report stays local and its counts are separate from the reference checks.

## Independent review

1. In **Handoff**, choose **Start independent review** and enter the reviewer's name. This creates a separate copy with the same source files and empty notes, review marks and evidence.
2. Use **Full JSON** on that copy to give a reviewer the source without sharing earlier decisions. They can use **Import audit** in another browser. Share exported files through a channel appropriate for the project.
3. The reviewer can return **Handoff → Download review record**. This checklist contains the reviewer name, timestamp, network, revision label, relative paths, SHA-256 digests and review marks. It excludes source, notes and receipts. Paths and reviewer names may still be sensitive.
4. From the original snapshot, use **Check returned record**. SRP reports changed, missing, additional and unread files and any difference in network or revision. Save a matching return to include it in your report. Your own decisions stay separate. Names and marks are self-reported. A match confirms file correspondence only.

## Optional model drafting

Open **Model Settings** in the workspace header, even before creating an audit. Pick OpenAI, Anthropic, Gemini, OpenRouter or a local Ollama service. Enter a model ID, set input and output limits and choose **Save settings**. The provider, model ID and limits stay in this browser until you change them or use **Clear settings**.

Open **Handoff → Draft handoff** in an audit to use or override these defaults. Enter your API key there for a hosted provider. See [provider options and limits](providers.md). Review and edit the text to send. SRP builds the preview from progress and saved notes. It omits project details, paths and source fields. Remove any private excerpts you included in notes.

Only choosing **Send** makes a model request. Your browser sends the edited text and model selection directly to the chosen provider with any required key in a request header. SRP clears the key field on send, provider change or close and omits it from storage and exports. Provider billing, data retention and browser access rules apply. If your provider disallows browser requests, you can still use the manual handoff. Check the draft before copying or downloading it. Closing the dialog discards it.

## Reports and backups

Choose **Export** on the snapshot you want to share or keep.

- **Preview HTML / PDF** shows the review scope, decisions, unresolved counts and evidence. Private notes and question text are separate opt-ins. Review the preview before downloading HTML or printing to PDF.
- **Markdown report** includes review progress, notes, references and evidence details. It excludes the source fields. Check any excerpts you put into notes before sharing.
- **Full JSON** includes source text and all saved notes for one snapshot. Import it on another device to create a separate copy. The current format is `srp.review/v2`. You can still import v1 files.
- **Back up history** includes the linked snapshots available in this browser through the selected revision, including source, notes, discussions and evidence. Check the count before downloading. Missing or unlinked older revisions require separate backups. A history file (`srp.history/v1`) holds up to 100 snapshots. The JSON import limit is 96 MiB. For larger histories, save individual snapshots.

Use **Import audit** for either backup type. SRP validates the history links and saves the entire chain as new local copies in one transaction. Test the restored copy before removing any data. Keep backups private.

Personal reviews use IndexedDB scoped to the browser profile and origin. Changing hosts or ports creates a separate workspace. Clearing site data removes reviews. If a save conflicts with another tab, reload the stale tab and choose **Restore draft** to recover unsaved notes when tab storage is available. Compare them with the saved work before saving again. Closing that tab can lose the draft. The workspace lists only your saved reviews.

The upgrade copies older reviews once into new storage. The previous site version still sees its own data. Changes made in older tabs after migration stay separate. Close those tabs before continuing. If a record cannot be read, use **Download unreadable records** to keep a raw copy. See the [release and recovery checklist](release-qualification.md) before rolling back.

## Maintaining the website package

The Rust library in `rust/` owns portable review validation, status, revision comparison, handoff records, Markdown, report counts and reference checks. The web modules in `apps/web/public/workspace/` connect it to browser storage, file pickers, the worker and optional direct provider requests. The website package includes the WebAssembly binary. The R12 Labs website serves one verified package per page load.

Every push to SRP `main` runs the **Browser workspace** workflow. The Rust checks, byte-for-byte rebuild, browser tests, publication simulation and Chrome startup test must pass before the workflow publishes. PRs and weekly checks cannot publish. To retry the current tip, run the workflow manually on `main`.

The publish job uses the repository's built-in Actions permission to update only the `r12labs-workspace` branch. It verifies the exact tested digest and skips superseded commits. One fast-forward push adds the public files in `releases/<sha256>.json` and updates `latest.json`. The manifest records the source commit, release digest and previous distinct digest when available. Identical exports reuse a bundle. Keep earlier files available for open tabs. Restrict writes to this branch as tightly as production code and allow the workflow to publish.

The read-only **rollout** job then opens the public workspace in Chrome. It checks the release header, versioned URLs and loaded asset bytes against the tested export and runs the browser verification checks to produce a fresh receipt. It retries during cache propagation and stops if a newer commit supersedes the job. A delivery failure after publication leaves the channel intact. Compare the channel and site using the [release checklist](release-qualification.md#build-and-test-the-actual-package) before announcing the release.

With [R12 Labs #9](https://github.com/Ramprasad4121/r12labs/pull/9) deployed, the site reads this channel automatically after caches refresh. Reload the workspace to receive a new release. The website keeps its own bundled fallback. Changes to the company landing page or bundled fallback still require a website PR. If a release needs to be rolled back, restore the previous workspace source and binary via a new SRP PR and merge it. The same checks publish that version again.

To rehearse locally, use Node 24, Chrome and rustup on Linux. Run these steps from the SRP repository on your feature branch.

```sh
rustup toolchain install 1.88.0 --profile minimal --component rustfmt,clippy --target wasm32-unknown-unknown
cargo +1.88.0 test --locked --release
scripts/build-workspace.sh
node --test apps/api/test/{records,revisions,web,cycle,draft,github,continuous,report,spec,library,history}.test.ts
node scripts/measure-workspace.mjs
node --test scripts/test-publish-workspace.mjs
out=$(mktemp -d)
node scripts/export-workspace.mjs "$out/public"
node scripts/package-workspace.mjs "$out/public" "$out/channel" "$(git rev-parse HEAD)"
npm ci --ignore-scripts
node scripts/smoke-workspace.mjs "$out/public"
```

Commit the rebuilt binary with the source. CI rebuilds it and rejects any difference. Check the [served release digest](release-qualification.md#build-and-test-the-actual-package) after publication. The export includes the workspace and licenses and omits the separate API console.
