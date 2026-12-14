# Security Reasoning Protocol

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Security Reasoning Protocol (SRP) is the R12 Labs browser workspace for smart contract developers and independent reviewers. Rust compiled to WebAssembly handles review records, revision comparisons, reference checks and reports. The website runs without a local installation.

## Start a review

Open [SRP on R12 Labs](https://r12labs.xyz/srp) and choose **Open workspace**. Start with a folder or import a public GitHub pull request. Record decisions, ask questions on specific lines and compare revisions. SRP reopens changed files and keeps the original snapshot.

- **Handoff** creates an independent copy. Compare the returned decisions against your snapshot and save a matching record alongside your review. [Model drafting](docs/providers.md) is optional.
- **Verification** runs reference checks and reads existing SARIF reports locally. [Accounting models](docs/specifications.md) test fee or vesting rules over a declared range and produce replayable receipts. These checks cannot certify a contract.
- **Export** creates a printable report, a single backup or a linked history. Save a backup before changing browsers or clearing site data.

See the [workspace guide](docs/workspace.md) for privacy and recovery, [continuous review](docs/continuous.md) for the PR workflow and [CI verification](docs/verification.md) for the symbolic proof. The 1.0 release candidate is subject to [release qualification](docs/release-qualification.md) and the [pilot study](docs/research-log.md).

## Additional repository tools

The existing agent-native EVM and Solana tools support JSON, SARIF and MCP. They run separately from the R12 Labs website.

- Solidity structural analysis: per-function index (visibility, modifiers, parameters, state writes) driving reentrancy (checks-effects-interactions), missing access control, unprotected UUPS upgrade, arbitrary delegatecall, and arbitrary external call detectors.
- Anchor (Solana) analysis: account constraint checks for missing signer, missing `has_one`, unchecked owner, account data matching, type cosplay, arbitrary CPI, sysvar spoofing, duplicate mutable accounts, `init_if_needed`, manual close, and non-canonical bumps.
- EVM pattern rules with guards: stale Chainlink price, AMM spot price, `tx.origin` auth, signature replay, ERC4626 donation.
- Evidence records on every finding: file, line range, raw excerpt, analyzer, operation, observed/derived kind, and a deterministic `ev_` id.
- DynaDebate: deterministic attacker / defender / judge rounds that argue over the cited lines and structural facts (reachability, ordering, mitigations).
- Proof step: generated Foundry harnesses; a finding is `proven` only when you attach a passing local test result. Unproven high/critical findings are held at medium.
- Coverage and residual unknowns in every report, so SRP says what it could not analyze.
- REST + SSE API with token auth, RBAC, rate limits, audit log, SARIF and evidence-bundle export, proof attachment, and a capabilities (doctor) endpoint; static dashboard; Docker and Kubernetes manifests; Node-native tests.
- Runtime monitoring: threshold incidents from signals you post to the API. SRP does not watch mempools or chains itself yet.
- Zero-config CLI (`srp scan`) with text, JSON, SARIF, and markdown output and CI exit codes; MCP server with scan, coverage, proof, and evidence tools.
- Results on public fixtures, including misses: [docs/eval.md](docs/eval.md).

## Not built yet (planned)

- Automatic model triage remains outside the analysis pipeline. The website offers optional drafting from reviewer notes.
- No exploit execution inside SRP. Run the generated harness with `forge test` and attach the result.
- Cross-file analysis resolves `is Parent` chains and modifiers by name across files; cross-contract call graphs, remappings and solc AST are not built.
- The agent registry and orchestration engine exist as a library but the audit pipeline does not run through them yet.
- MCP adapters, PostgreSQL / Redis storage, and real identity are not built; demo tokens and a JSON file store are for local use only.

## Quick Start

To check fee allocation math with Z3 and exhaustively exercise the SARIF gate, follow the [verification harness guide](docs/verification.md). Run `npm run verify -- --out verification.json` to save the scope, assumptions and result of each check.

To validate a SARIF report and enforce a severity threshold in CI, see the [SRP CI installation and usage guide](docs/srp-ci.md).

Scan a project (Node >= 22.18, no install, no dependencies):

```bash
git clone https://github.com/Ramprasad4121/srp && cd srp
node apps/cli/src/cli.ts scan path/to/your/foundry-or-anchor-project
node apps/cli/src/cli.ts scan . --format sarif --out srp.sarif   # GitHub code scanning
node apps/cli/src/cli.ts mcp                                     # MCP server for AI agents
```

GitHub Action (SARIF to code scanning, fails on high): [docs/github-action.md](docs/github-action.md). Rules files that make Claude Code, Cursor and Codex scan the contracts they write: [docs/agent-rules](docs/agent-rules/README.md).

See [docs/cli.md](docs/cli.md) and [docs/mcp.md](docs/mcp.md).

Run the API and dashboard:

```bash
npm test
npm run dev
```

For the API console, open `http://localhost:8080/console.html` and paste the local demo token (demo tokens are disabled when `NODE_ENV=production`; set `SRP_TOKENS` there):

```text
srp_demo_admin_token
```

## Example API

```bash
curl -H "authorization: Bearer srp_demo_admin_token" \
  -H "content-type: application/json" \
  -d '{"name":"Vault","chain":"ethereum","documents":[{"path":"README.md","kind":"README","content":"Only GOVERNOR may upgrade the vault."}],"sources":[{"path":"Vault.sol","language":"solidity","content":"contract Vault { mapping(address => uint256) balances; function withdraw() external { (bool ok,) = msg.sender.call{value: balances[msg.sender]}(\"\"); require(ok); balances[msg.sender] = 0; } }"}]}' \
  http://localhost:8080/api/audits
```

See [docs/eval.md](docs/eval.md), [docs/detectors.md](docs/detectors.md), [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md), [docs/deployment.md](docs/deployment.md), [docs/agents.md](docs/agents.md), and [docs/operator.md](docs/operator.md).
