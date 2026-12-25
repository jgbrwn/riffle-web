#!/bin/sh
# Upstream's source at a commit with patches/ applied.
#   scripts/checkout.sh <commit> <directory>
set -eu
cd "$(dirname "$0")/.."
. ./upstream.lock
dir=$2
rm -rf "$dir"
git init -q "$dir"
git -C "$dir" fetch -q --depth 1 "$repo" "$1"
git -C "$dir" checkout -q FETCH_HEAD
[ "$(git -C "$dir" rev-parse HEAD)" = "$1" ] || { echo "upstream gave another commit" >&2; exit 1; }
for p in "$PWD"/patches/*.patch; do
  git -C "$dir" -c user.name=build -c user.email=build@example.invalid am -q --keep-non-patch "$p" || { echo "does not apply: $p" >&2; exit 1; }
done
