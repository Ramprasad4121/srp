# Audit workspace

From the repository root, use Node 22.18 or newer and run `npm run dev`. Open `http://localhost:8080/`. The workspace runs in the browser without an API token. The existing API dashboard is at `/console.html`.

## During development

1. Choose **New audit**. Select individual files or a source directory. Enter the network and, if known, the Git commit. The revision is a label supplied by the reviewer.
2. Review a file and save your notes. **Add reference** inserts an editable URL and context. The resource links include Solodit and Pashov’s ai-web3-security. Only opening an external link takes you to that site.
3. **Mark reviewed** saves any edits and advances to the next unread file. Reopen a file to revisit it. The coverage bar counts files marked reviewed. It says nothing about execution coverage, proof coverage or the absence of defects.
4. For each change, open the previous audit, choose **New revision** and select the complete new snapshot using the same root folder. Compare the counts before saving. Existing notes follow exact paths. Review marks carry forward only for identical contents at identical paths. Treat notes on changed files as prior context.
5. On a changed file, **Compare** opens both versions near the first difference. The original snapshot stays available. Renames count as removal and addition. Removed files and receipts stay with the old audit. A comparison needs the previous audit in the same browser.

SRP accepts up to 300 UTF-8 source files totaling 4 MiB per audit, with extensions `.sol`, `.rs`, `.vy`, `.move`, `.cairo` and `.yul`. Folder selection ignores other extensions and strips the top folder name. Choose a source directory to avoid including dependencies. Individual file selection exposes only base names. Use a folder for duplicate base names.

## Review evidence

The **Verification** page opens a receipt from the [SRP verification harness](https://github.com/Ramprasad4121/srp/pull/26) or a bundled example from a real run. Within an audit, use **Verification → Attach receipt** to keep the record with that snapshot. Inspect the method, scope, assumptions, check result and input digest. The UI checks the JSON format and aggregate outcome. A receipt is unsigned and the harness revision refers to the proof inputs. Review the correspondence to the actual contract separately.

## Handoff

- **Markdown report** includes review progress, notes, references and evidence details. It excludes the source fields. Check any excerpts you put into notes before sharing.
- **Full JSON** includes source text and all saved notes for one snapshot. Import it on another device to create a separate copy. Earlier snapshots and browser storage keys stay local.

Personal reviews use IndexedDB scoped to the browser profile and origin. Changing hosts or ports creates a separate workspace. Clearing site data removes reviews. Back up important work with Full JSON. The example workspace contains fictional projects and resets on reload.
