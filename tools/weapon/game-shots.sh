#!/bin/sh
# Rifle in the real game: fire, bolt cycle, reload, scoped shot. usage: tools/weapon/game-shots.sh [mission] [hip|scope] → shots/weapon-<mission>-*.png
M=${1:-range}; P=shots/weapon-$M
S="const w=(ms)=>new Promise(r=>setTimeout(()=>r(1),ms));"
[ "$2" = scope ] || node tools/shot.mjs --w 1280 --h 720 --url "/?mission=$M" --ready window.__ready --wait 700 --step 1 \
  --eval "$S game.changeSettings({killCam:false});game.debug.stance('stand');w(900)" --out $P-0hip.png \
  --eval "$S game.session.fire();w(12)" --out $P-1fire.png \
  --eval "$S w(250)" --out $P-2bolt.png \
  --eval "$S w(120)" --out $P-3bolt.png \
  --eval "$S w(1600)" --out $P-4ready.png \
  --eval "$S game.debug.key('KeyR',true);w(90).then(()=>{game.debug.key('KeyR',false);return w(650)})" --out $P-5reload.png \
  --eval "$S w(700)" --out $P-6reload.png 2>&1 | grep -iE "pageerror|shader|timeout"
[ "$2" = hip ] || node tools/shot.mjs --w 1280 --h 720 --url "/?mission=$M" --ready window.__ready --wait 700 --step 1 \
  --eval "$S game.changeSettings({killCam:false});game.debug.scope(12);game.debug.aimAt();w(1200)" --out $P-7scope.png \
  --eval "$S game.session.fire();w(30)" --out $P-8scopefire.png \
  --eval "$S w(500)" --out $P-9scopebolt.png 2>&1 | grep -iE "pageerror|shader|timeout"
node tools/weapon/sheet.mjs shots/weapon-$M.png $P-*.png
