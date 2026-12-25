#!/bin/sh
# Packs the last commit and pushes it to the "live-package" branch, which Hostinger downloads. See GOING-LIVE.md.
set -e
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
git archive --format=zip -o "$dir/app.zip" HEAD . ':!tests' ':!.github' ':!*.bat'
tree=$(printf '100644 blob %s\tapp.zip\n' "$(git hash-object -w "$dir/app.zip")" | git mktree)
rm -r "$dir"
commit=$(git commit-tree "$tree" -m "Packed app $(git rev-parse --short HEAD) for the live site")
git push --force origin "$commit:refs/heads/live-package"
