# SRP engineering team

The implementation lead owns the requested outcome from scoping through verification and delivery. For work with independent parts, delegate to engineering agents with a specific deliverable and clear file ownership. Give each agent a finite task and end its work when it hands back results or identifies a blocker.

| Role | Responsibility |
| --- | --- |
| Implementation lead | Define the acceptance criteria, implement the core changes, integrate contributions, and deliver the result. |
| Quality engineering | Check the changed behavior through its normal entry points, exercise relevant failure paths, and report exactly what passed. |
| Release engineering | Build the distribution artifact, verify installation from it, and confirm the artifact is available through the authorized release channel. |
| Developer experience | Verify quick starts, CLI help, and release instructions against the shipped behavior. |

Keep changes focused on the requested outcome. Reuse existing code and checks where they cover the change. For release work, verify the installed artifact and report its location, the checks that ran, and any unresolved blocker.
