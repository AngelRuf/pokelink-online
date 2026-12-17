#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
root="$PWD"
node_bin="$(command -v node)"
output="$root/public/engine"
wrapper_rev=de8b37e1406f6ce9b12580a582d1c070be377c62
core_rev=c034660f007c543233f1cadeb0ca13c71afd8f41
sdk_rev=9056328fa8797a96ef2234a7bf0f6443a97be4b8

# Allow an already prepared engine, provided it can actually be instantiated.
if [[ -f "$output/mgba.js" && -f "$output/mgba.wasm" && -f "$output/LICENSE.txt" && "${POKELINK_BUILD_SIO:-0}" != 1 ]]; then
  "$node_bin" scripts/verify-engine.mjs "$output"
  exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

fetch_revision() {
  local repo="$1" revision="$2" target="$3"
  mkdir -p "$target"
  git -C "$target" init -q
  git -C "$target" remote add origin "$repo"
  git -C "$target" fetch -q --depth=1 origin "$revision"
  git -C "$target" checkout -q --detach FETCH_HEAD
  [[ "$(git -C "$target" rev-parse HEAD)" == "$revision" ]]
}

echo "Preparando el núcleo mGBA WASM…"
fetch_revision https://github.com/wasm-gaming/mGBA-wasm.git "$wrapper_rev" "$work/wrapper"
fetch_revision https://github.com/mgba-emu/mgba.git "$core_rev" "$work/wrapper/.tmp/mgba-build"
if [[ "${POKELINK_BUILD_SIO:-0}" == 1 ]]; then
  "$node_bin" scripts/prepare-sio-shim.mjs "$work/wrapper/scripts/shim"
fi

if ! command -v cmake >/dev/null; then
  python3 -m venv "$work/python"
  "$work/python/bin/python" -m pip install --only-binary=:all: 'cmake==3.31.6'
  export PATH="$work/python/bin:$PATH"
fi
if ! command -v emcc >/dev/null; then
  fetch_revision https://github.com/emscripten-core/emsdk.git "$sdk_rev" "$work/emsdk"
  "$work/emsdk/emsdk" install 7.0.0
  "$work/emsdk/emsdk" activate 7.0.0
  set +u
  source "$work/emsdk/emsdk_env.sh"
  set -u
fi

# Ensure logging and validation use the project's Node, independent of the SDK.
cd "$work/wrapper"
export CMAKE_BUILD_PARALLEL_LEVEL=2
MGBA_REF="$core_rev" bash scripts/build-mgba.sh
cd "$root"
"$node_bin" scripts/verify-engine.mjs "$work/wrapper/dist/mgba"
if [[ "${POKELINK_BUILD_SIO:-0}" == 1 ]]; then
  "$node_bin" scripts/verify-sio.mjs "$work/wrapper/dist/mgba"
fi
mkdir -p "$output"
cp "$work/wrapper/dist/mgba/"{mgba.js,mgba.wasm} "$output/"
{
  printf 'mGBA core source: https://github.com/mgba-emu/mgba/tree/%s\n' "$core_rev"
  printf 'WASM shim and build source: https://github.com/wasm-gaming/mGBA-wasm/tree/%s\n\n' "$wrapper_rev"
  cat "$work/wrapper/.tmp/mgba-build/LICENSE"
} > "$output/LICENSE.txt"
