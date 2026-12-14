# Continuous review on R12 Labs

Select **Import pull request** and enter a public GitHub PR URL. The browser reads PR metadata, the merge base and repository trees from GitHub. Select a subdirectory and review the omitted files before importing. Each side accepts at most 300 supported UTF-8 sources totalling 4 MiB. The importer checks blob bytes, uses full commits and checks the head again before saving. It stops on a truncated inventory, a moved PR, an unreadable source or an unavailable GitHub request. No access token is required. GitHub can see the requests, and rate limits apply. For private work, use **New audit** with a local folder.

**Refresh PR** creates a new snapshot. The **Changes** panel lets you compare against the previous review or the PR merge base. Select **View** for a removed file or **Compare** for the line diff. Very large changes fall back to both complete sources. Use **Acknowledge** to record a removal against the previous snapshot. To compare folders use **New revision**, selecting the same root each time.

Changing the network, build context, local project name, repository, PR or selected root resets earlier marks. With a consistent context, only an identical path and unchanged file bytes inherit decisions. Notes on edited files provide prior context. Reopen other files if their meaning changed. The displayed snapshot digest binds the content, scope and revision. Local labels and imported records are self-reported.

## Questions

Select **Questions → Ask a question** or a line number. Choose the range, add your name and optionally an owner. A proposed answer needs confirmation by the original reviewer. Names are self-reported. On revision, inspect the original text and confirm suggested lines or place a question manually. Prior confirmations reopen. Private notes stay in the file editor. Pending questions and file reading are independent.

Use **Share questions** to export an explicit selection. The discussion file includes attribution, question and response text and placement history. Check your own text for sensitive details. It omits private notes and automatic source excerpts. The recipient uses **Import discussion** on the same snapshot. Diverging histories require manual reconciliation. Compare decisions separately with **Handoff → Check returned record**. Older records can show file differences but have no snapshot identity and cannot complete a new review.

## Storage transition

The browser copies previous reviews into a separate IndexedDB database once. The previous database remains intact. Close older tabs before editing. Older clients cannot edit the new format. Export **Full JSON** for each snapshot you want to keep and test importing your backup before clearing site data. A backup includes source and the GitHub comparison baseline when applicable. Use **Export → Back up history** to include available linked revisions. See [reports and backups](workspace.md#reports-and-backups) for limits and restore instructions. Imports always create copies.
