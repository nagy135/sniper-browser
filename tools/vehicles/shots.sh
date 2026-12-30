#!/bin/sh
# sh tools/vehicles/shots.sh out-name 'query' [...]   Gallery screenshots in parallel
cd "$(dirname "$0")/../.." || exit 1
while [ $# -gt 1 ]; do node tools/shot.mjs --w 1200 --h 675 --timeout 45000 --log --url "/dev-vehicles.html?$2" --ready "window.__ready" --wait 200 --out "shots/$1.png" 2>&1 | grep -E 'calls|rror|ndecl' | grep -v 404 | cut -c1-300 & shift 2; done; wait
