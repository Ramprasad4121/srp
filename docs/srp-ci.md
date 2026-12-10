# SRP CI

`srp-ci` checks SARIF 2.1.0 reports and enforces a severity threshold in CI. It supports reports from SRP and other tools. The `security-reasoning-protocol-ci` package requires Node.js 22.18 or later and has zero runtime dependencies.

## Install

Download the `.tgz` from the [SRP CI 0.2.0 prerelease](https://github.com/Ramprasad4121/srp/releases/tag/srp-ci-v0.2.0) and run `npm install --global ./security-reasoning-protocol-ci-0.2.0.tgz`. Successful [GitHub Actions runs](https://github.com/Ramprasad4121/srp/actions) also provide the tarball in an artifact named `srp-ci`.

To build the same package from a checkout, run these commands from the repository root.

```sh
npm ci
npm run pack:ci
npm install --global ./dist/ci-release/security-reasoning-protocol-ci-0.2.0.tgz
srp-ci --version
```

## Check a report

```sh
srp-ci check path/to/report.sarif --fail-on high
```

With no path, `srp-ci check` reads `srp.sarif` from the current directory. Pass `-` to read from standard input.

```sh
srp-ci check - < path/to/report.sarif
```

Set `--fail-on` to `low`, `medium`, `high` (default), or `critical`. `--fail-on none` checks the report with the severity gate disabled. A numeric `security-severity` score on a result takes precedence over the score on its rule. Without a score, SARIF `error`, `warning`, and `note` map to `high`, `medium`, and `low`. Results with accepted suppressions are excluded from the gate. [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) · [GitHub SARIF severity reference](https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support)

Provide a single SARIF file with inline results and rules. Export effective levels on results if the scanner uses invocation-level rule overrides. A failed scanner invocation is an input error.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | The report passed the check. |
| `1` | A result met or exceeded the failure threshold. |
| `2` | The command was invalid or could not read or validate the report. |
