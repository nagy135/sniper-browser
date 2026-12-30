#!/bin/sh
# usage: tools/weapon/shots.sh name "query" [name "query" ...]   → shots/weapon-<name>.png
while [ $# -gt 1 ]; do
  node tools/shot.mjs --url "/dev-weapon.html?hud=0&$2" --ready "window.__ready" --wait 300 --w ${W:-1600} --h ${H:-900} --out "shots/weapon-$1.png" &
  shift 2
done
wait
