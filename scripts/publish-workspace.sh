#!/usr/bin/env bash
# Publish only the tested public files. The source checkout stays untouched.
set -euo pipefail
cd "$(dirname "$0")/.."
ref=refs/heads/r12labs-workspace
commit=$(git rev-parse HEAD)
[[ "$commit" == "${GITHUB_SHA:?}" && "$GITHUB_REF" == refs/heads/main ]]
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node scripts/export-workspace.mjs "$tmp/export"

# Keep older releases available to tabs opened before an update. A temporary
# index lets us build on the channel tree without checking out previous bundles.
export GIT_INDEX_FILE="$tmp/index"
parent=()
channel=$(git ls-remote --heads origin "$ref")
if [[ -n "$channel" ]]; then
  git fetch --no-tags --filter=blob:none --depth=1 origin "$ref"
  parent=(-p "$(git rev-parse FETCH_HEAD)")
  git read-tree FETCH_HEAD
  git show FETCH_HEAD:latest.json > "$tmp/latest.json"
else
  git read-tree --empty
fi

digest=$(node scripts/package-workspace.mjs "$tmp/export" "$tmp" "$commit")
if [[ "$digest" != "${TESTED_DIGEST:?}" ]]; then
  echo "Rebuilt package differs from the tested one." >&2
  exit 1
fi
for path in latest.json "releases/$digest.json"; do
  blob=$(git hash-object -w "$tmp/$path")
  git update-index --add --cacheinfo "100644,$blob,$path"
done
tree=$(git write-tree)
if [[ -n "$channel" && "$tree" == "$(git rev-parse FETCH_HEAD^{tree})" ]]; then
  echo "Already published $commit."
  exit 0
fi
release=$(git -c user.name=github-actions\[bot\] \
  -c user.email=41898282+github-actions\[bot\]@users.noreply.github.com \
  commit-tree "$tree" "${parent[@]}" -m "Publish SRP $commit for R12 Labs")
main=$(git ls-remote --exit-code origin refs/heads/main)
if [[ "${main%%[[:space:]]*}" != "$commit" ]]; then
  echo "Skipping superseded main commit $commit."
  exit 0
fi
# A normal fast-forward push prevents a competing publication from being lost.
git push origin "$release:$ref"
