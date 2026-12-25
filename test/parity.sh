#!/bin/sh
# Compares the WebAssembly engine of a build with native Riffle built from the
# same patched source (test/parity.py), then, unless spots are named, runs
# upstream's own tests on the WebAssembly engine. Needs g++ with OpenMP, python3 with numpy, node.
#   test/parity.sh [spot ...]
set -eu
cd "$(dirname "$0")/.."
name=$(cat build/engine)  # the one the last build used
engine=$PWD/build/$name
work=build/parity
mkdir -p "$work"
if [ "$(cat "$work/native/done" 2>/dev/null)" != "$name" ]; then
  rm -rf "$work/native"
  cp -R build/src "$work/native"
  sh "$work/native/solver/build.sh"
  sh "$work/native/app/engine/build.sh"
  python3 -B "$work/native/app/engine/r315.py"
  echo "$name" > "$work/native/done"
fi
rm -rf "$work/wasm"
cp -R build/src "$work/wasm"
while read -r place _ program _; do
  mkdir -p "$work/wasm/$(dirname "$place")"
  if [ "$program" = none ]; then continue; fi
  printf '#!/bin/sh\nexec node --no-warnings "%s" "%s" %s "$@"\n' "$PWD/test/engine-cli.mjs" "$engine" "$program" > "$work/wasm/$place"
  chmod +x "$work/wasm/$place"
done < "$engine/markers"
python3 test/parity.py "$work/native" "$work/wasm" "$work/data" "$@"
[ $# -gt 0 ] || (cd "$work/wasm/app" && SOLVER_DATA_DIR="$PWD/../tests-data" python3 -m unittest tests.test_app)
