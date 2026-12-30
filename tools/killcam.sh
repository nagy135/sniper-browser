#!/bin/sh
# tools/killcam.sh out.png m01 [m02 …]: a perfect shot in each mission, five moments of the kill cam and the fall
cd "$(dirname "$0")/.." || exit 1
out=$1; shift; files=""
for id in "$@"; do
  node tools/shot.mjs --url "/?mission=$id" --ready "window.__ready" --timeout 45000 --wait 300 --step 700 \
    --eval "game.debug.skip(${AT:-25});game.debug.autoShot();1" --out "shots/k-$id-1.png" --eval "1" --out "shots/k-$id-2.png" --eval "1" --out "shots/k-$id-3.png" \
    --eval "1" --out "shots/k-$id-4.png" --eval "1" --out "shots/k-$id-5.png" --eval "1" --out "shots/k-$id-6.png" 2>&1 | grep -v -E "saved|eval" | cut -c1-200 | head -4 | sed "s/^/[$id] /" &
  files="$files shots/k-$id-1.png shots/k-$id-2.png shots/k-$id-3.png shots/k-$id-4.png shots/k-$id-5.png shots/k-$id-6.png"
done; wait
node tools/sheet.mjs "$out" $files --cols 3 --w 640
