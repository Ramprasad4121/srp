#!/usr/bin/env bash
# Check a real browser reaches the interactive workspace through the exported HTML.
set -euo pipefail
tmp=$(mktemp -d)
cp -r "${1:?Supply an export directory}" "$tmp/site"
cat > "$tmp/site/smoke.html" <<'HTML'
<iframe src="index.html"></iframe>
<script>
const poll = setInterval(() => {
  const app = document.querySelector("iframe").contentDocument;
  if (app?.querySelector('[data-action="github"]') && app.querySelector("#query")) {
    clearInterval(poll);
    fetch("ready.txt");
  }
}, 100);
</script>
HTML
touch "$tmp/site/ready.txt"
python3 -m http.server 47851 --bind 127.0.0.1 --directory "$tmp/site" > "$tmp/http.log" 2>&1 &
server=$!
cleanup() {
  kill "$server" ${browser:-} 2>/dev/null || true
  wait || true
  rm -rf "$tmp"
}
trap cleanup EXIT
url=http://127.0.0.1:47851/smoke.html
curl -fsS --retry 5 --retry-connrefused --retry-delay 1 "$url" -o /dev/null
"${CHROME:-google-chrome}" --headless --user-data-dir="$tmp/profile" --no-first-run "$url" &
browser=$!
for i in {1..30}; do
  if grep -q 'GET /ready.txt HTTP/1.1" 200' "$tmp/http.log"; then exit 0; fi
  kill -0 "$browser" || break
  sleep 1
done
cat "$tmp/http.log"
echo "Browser did not load the workspace." >&2
exit 1
