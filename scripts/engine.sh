#!/bin/sh
# Compiles upstream's solver programs to WebAssembly with upstream's own build
# scripts (engine/cxx stands in for g++). Needs em++ on PATH.
#   scripts/engine.sh <patched upstream checkout> <output directory>
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
src=$(cd "$1" && pwd)
mkdir -p "$2"
ENGINE_OUT=$(cd "$2" && pwd)
export ENGINE_OUT CXX="$here/engine/cxx" SOLVER_ARCH=-O3
sh "$src/solver/build.sh"
sh "$src/app/engine/build.sh"
python3 -B "$src/app/engine/r315.py"
for p in solve exact priced sampled r315 judge stats equity ev; do
  test -s "$ENGINE_OUT/$p.wasm" || { echo "missing engine program: $p" >&2; exit 1; }
done
