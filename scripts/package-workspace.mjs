// Convert a clean R12 Labs export into a deterministic, content-addressed release.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [source, channel, commit] = process.argv.slice(2);
if (!source || !channel || !/^[a-f0-9]{40}$/.test(commit)) {
  throw new Error("Usage: node scripts/package-workspace.mjs <export> <channel> <commit SHA>");
}

const files = {};
function include(path) {
  files[path] = readFileSync(join(source, path)).toString("base64");
}
include("index.html");
include("LICENSE");
for (const name of readdirSync(join(source, "workspace")).sort()) {
  if (!/^[a-zA-Z0-9_-]+\.(js|css|json|woff2|svg|wasm|txt)$/.test(name)) {
    throw new Error("Unexpected workspace asset: " + name);
  }
  include("workspace/" + name);
}
for (const name of ["main.js", "style.css", "engine.js", "checks.js", "srp.wasm"]) {
  if (!files["workspace/" + name]) throw new Error("Missing workspace asset: " + name);
}
// Match the entry points that the website pins to one release directory.
const html = readFileSync(join(source, "index.html"), "utf8");
if (!html.includes('import("./workspace/main.js")') || /<base\b/i.test(html)) {
  throw new Error("Unexpected workspace bootstrap.");
}
for (const [, value] of html.matchAll(/\b(?:href|src)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)) {
  if (/^"#[^"]*"$/.test(value)) continue;
  if (!/^"workspace\/[a-zA-Z0-9_.-]+"$/.test(value) || !files[value.slice(1, -1)]) {
    throw new Error("Unknown or unpinned workspace URL: " + value);
  }
}
const bytes = Buffer.from(JSON.stringify({ schema: 1, files }));
if (bytes.length > 4 * 1024 * 1024) throw new Error("The workspace bundle exceeds 4 MiB.");
const digest = createHash("sha256").update(bytes).digest("hex");
const manifest = join(channel, "latest.json");
const next = { schema: 1, commit, digest };
if (existsSync(manifest)) {
  const prior = JSON.parse(readFileSync(manifest, "utf8"));
  const previous = prior.digest === digest ? prior.previous : prior.digest;
  if (previous !== undefined && /^[a-f0-9]{64}$/.test(previous)) next.previous = previous;
}

mkdirSync(join(channel, "releases"), { recursive: true });
const release = join(channel, "releases", digest + ".json");
if (!existsSync(release)) writeFileSync(release, bytes, { flag: "wx" });
else if (!bytes.equals(readFileSync(release))) throw new Error("Immutable release differs.");
writeFileSync(manifest, JSON.stringify(next) + "\n");
console.log(digest);
