// Publish only the site assets. No API service, demo credentials or local data.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const destination = process.argv[2];
if (!destination) throw new Error("Expected a destination directory.");
const source = fileURLToPath(new URL("../apps/web/public/", import.meta.url));
const publicFiles = [
  "brand.svg", "manrope.woff2", "Manrope-LICENSE.txt", "plex-mono.woff2", "PlexMono-LICENSE.txt",
  "spec.js", "spec.css", "history.js", "report.js", "cycle.js", "cycle.css", "github.js", "github.css", "threads.js", "threads.css", "style.css",
  "draft.css", "draft.js", "library.js", "main.js", "ui.js",
  "records.js", "reviews.js", "editor.js", "icons.js", "engine.js", "checks.js", "srp.wasm"
];

mkdirSync(destination, { recursive: true });
if (readdirSync(destination).length && !readFileSync(join(destination, "index.html"), "utf8").includes('name="srp-site"')) {
  throw new Error("Choose an empty directory or an existing SRP website export.");
}
mkdirSync(join(destination, "workspace"), { recursive: true });
for (const file of publicFiles) {
  copyFileSync(join(source, "workspace", file), join(destination, "workspace", file));
}
const html = readFileSync(join(source, "index.html"), "utf8")
  .replace("<head>", '<head>\n  <meta name="srp-site" content="R12 Labs">\n  <meta name="referrer" content="no-referrer">');
writeFileSync(join(destination, "index.html"), html);
copyFileSync(join(source, "../../../LICENSE"), join(destination, "LICENSE"));
// Older exports included these test fixtures. Preserve unrelated destination files.
for (const file of ["examples.js", "example.json"]) {
  rmSync(join(destination, "workspace", file), { force: true });
}
