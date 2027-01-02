#!/bin/sh
# sh tools/anatomy/build.sh <folder with BodyParts3D .obj files> <HRA united-male.glb>   Writes public/assets/anatomy/anatomy.glb
# Sources: isa_BP3D_4.0_obj_99.zip from https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html and
# https://cdn.humanatlas.io/digital-objects/ref-organ/united-male/latest/assets/3d-vh-m-united.glb
cd "$(dirname "$0")/../.." || exit 1
OUT="${TMPDIR:-/tmp}/anatomy-raw"; mkdir -p "$OUT"
"${BLENDER:-/opt/homebrew/bin/blender}" -b --factory-startup --python-exit-code 1 -P tools/anatomy/build.py -- "$1" "$2" "$OUT/anatomy.glb" > "$OUT/log.txt" 2>&1 \
  || { grep -vE '^$|INFO' "$OUT/log.txt" | tail -20; exit 1; }
grep -h '^## \(total\|MISSING\|stray\)' "$OUT/log.txt"
exec node tools/anatomy/pack.mjs "$OUT/anatomy.glb"
