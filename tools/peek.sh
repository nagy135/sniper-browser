#!/bin/sh
# tools/peek.sh out.png m01 [m02 …]: opening view and scoped view of each mission, two browsers at a time
cd "$(dirname "$0")/.." || exit 1
out=$1; shift; files=""; n=0
for id in "$@"; do
  node tools/shot.mjs --url "/?mission=$id" --ready "window.__ready" --timeout 40000 --wait 400 --step 700 \
    --eval "1" --out "shots/p-$id-a.png" --eval "game.debug.scope(${MAG:-9});game.debug.aimAt()" --out "shots/p-$id-b.png" 2>&1 | grep -v -E "saved|eval" | cut -c1-220 | head -4 | sed "s/^/[$id] /" &
  files="$files shots/p-$id-a.png shots/p-$id-b.png"; n=$((n+1)); [ $((n%2)) -eq 0 ] && wait
done; wait
have=""; for f in $files; do [ -f "$f" ] && have="$have $f"; done
node tools/sheet.mjs "$out" $have --cols 2 --w 1000
