import { deepStrictEqual } from "node:assert";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { version, engines, license } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const entry = "apps/ci/src/cli.js";
const runtimeFiles = [
  entry,
  "apps/ci/src/sarif.js",
  "packages/core/src/metadata.js",
];

const destination = join(root, "dist", "ci-release");
const stage = mkdtempSync(join(tmpdir(), "srp-ci-pack-"));
try {
  execFileSync(process.execPath, [
    join(root, "node_modules", "typescript", "bin", "tsc"),
    "-p", join(root, "tsconfig.ci.json"),
    "--outDir", stage,
  ], { cwd: root, stdio: "inherit" });

  const emittedFiles = readdirSync(stage, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => relative(stage, join(item.parentPath, item.name)).split(sep).join("/"));
  deepStrictEqual(emittedFiles.sort(), [...runtimeFiles].sort(), "Unexpected files emitted for the SRP CI package");

  const manifest = {
    name: "security-reasoning-protocol-ci",
    version,
    description: "Validate SARIF reports and gate CI by finding severity.",
    type: "module",
    bin: { "srp-ci": entry },
    files: runtimeFiles,
    engines,
    license,
  };
  writeFileSync(join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  copyFileSync(join(root, "LICENSE"), join(stage, "LICENSE"));
  copyFileSync(join(root, "docs", "srp-ci.md"), join(stage, "README.md"));

  mkdirSync(destination, { recursive: true });
  execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--ignore-scripts", "--pack-destination", destination], {
    cwd: stage,
    stdio: "inherit",
  });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
