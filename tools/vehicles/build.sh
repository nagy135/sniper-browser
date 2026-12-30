#!/bin/sh
# sh tools/vehicles/build.sh [kind ...]   Builds the models in parallel and packs them into public/assets/vehicles
cd "$(dirname "$0")/../.." || exit 1
OUT="${TMPDIR:-/tmp}/vehicles-raw"; mkdir -p "$OUT"
[ $# -eq 0 ] && set -- sedan suv pickup van box-truck tipper-truck launch rowboat yacht
for k in "$@"; do rm -f "$OUT/$k.glb"; "${BLENDER:-/opt/homebrew/bin/blender}" -b -t 4 --python-exit-code 1 -P tools/vehicles/build.py -- "$k" "$OUT/$k.glb" > "$OUT/$k.log" 2>&1 || { echo "FAILED $k"; grep -vE '^$|INFO' "$OUT/$k.log" | tail -12; } & done; wait
for k in "$@"; do grep -h '^##' "$OUT/$k.log"; done
OK=""; for k in "$@"; do [ -f "$OUT/$k.glb" ] && OK="$OK $k"; done
# shellcheck disable=SC2086
exec node tools/vehicles/pack.mjs "$OUT" $OK
