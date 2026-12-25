#!/bin/sh
# Installs toolchain.lock's Emscripten in build/emsdk (used by CI). The
# installer is pinned by commit; it fetches that version's binaries.
set -eu
cd "$(dirname "$0")/.."
. ./toolchain.lock
rm -rf build/emsdk
git init -q build/emsdk
git -C build/emsdk fetch -q --depth 1 https://github.com/emscripten-core/emsdk "$emsdk_commit"
git -C build/emsdk checkout -q FETCH_HEAD
build/emsdk/emsdk install "$emsdk_version" >/dev/null
build/emsdk/emsdk activate "$emsdk_version" >/dev/null
