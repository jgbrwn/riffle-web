#!/bin/sh
# Builds a version of the site from upstream's source: build/out/ holds what
# goes to R2, build/version its name. Needs git, python3, node and Emscripten
# (toolchain.lock's version) on PATH.
#   scripts/build.sh [upstream commit]      default: upstream.lock's
set -eu
cd "$(dirname "$0")/.."
. ./upstream.lock
. ./toolchain.lock
commit=${1:-$commit}
echo "$commit" | grep -qE '^[0-9a-f]{40}$' || { echo "not a commit: $commit" >&2; exit 1; }
em++ --version | head -1 | grep -qF " $emsdk_version " || { echo "need Emscripten $emsdk_version" >&2; exit 1; }

sh scripts/checkout.sh "$commit" build/src

# The engine only changes with upstream's source, the patches and engine/.
key=$(printf '%s ' "$commit" "$emsdk_version"; cat patches/*.patch engine/* scripts/engine.sh | sha256sum)
key=$(echo "$key" | sha256sum | cut -c1-16)
if [ ! -f "build/engine-$key/done" ]; then
  rm -rf "build/engine-$key" build/tree
  cp -R build/src build/tree
  sh scripts/engine.sh build/tree "build/engine-$key"
  # The build tree's markers (engine/cxx): where Python expects each program.
  (cd build/tree && grep -RlI --include=fullcfr --include='nlhe_*' --include=tree_stats --include='*_tool' '^riffle-wasm ' solver/build app/engine/build) > "build/engine-$key/places"
  (cd build/tree && for f in $(cat "../engine-$key/places"); do echo "$f $(cat "$f")"; done) > "build/engine-$key/markers"
  touch "build/engine-$key/done"
fi

(cd browser && npm ci --silent --ignore-scripts)
wheel=build/$numpy_wheel
if ! echo "$numpy_sha256  $wheel" | sha256sum -c --status 2>/dev/null; then
  v=$(node -p 'require("./browser/node_modules/pyodide/package.json").version')
  curl -fsSL --retry 3 -o "$wheel" "https://cdn.jsdelivr.net/pyodide/v$v/full/$numpy_wheel"
  echo "$numpy_sha256  $wheel" | sha256sum -c --status || { echo "numpy's wheel does not match toolchain.lock" >&2; rm -f "$wheel"; exit 1; }
fi
echo "engine-$key" > build/engine
python3 -B scripts/assemble.py "$commit" "build/engine-$key"
node scripts/compress.mjs build/out
echo "built $(cat build/version)"
