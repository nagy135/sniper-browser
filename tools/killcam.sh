#!/bin/zsh
# tools/killcam.sh prefix mission at : kill cam stepped deterministically; stills at body times after the hit
pre=$1 m=$2 at=${3:-25}
P="const S=(b)=>{const s=()=>game.session,a=s().actors.get(s().runtime.targetId);let n=0;while(n++<1500&&game.mode==='play'&&(a.alive||(window.B??0)<b)){game.step(1/60,false);if(!a.alive)window.B=(window.B??0)+(1/60)*(s()?.timeScale??1);}return [game.mode,n,+(window.B??0).toFixed(2)].join()};"
node tools/shot.mjs --url "/?mission=$m" --ready "window.__ready" --timeout 60000 --wait 200 --step 260 --w 1280 --h 720 \
 --eval "$P game.debug.skip($at);game.debug.speed(0);game.debug.autoShot();window.S=S;S(0.02)" --out shots/$pre-1.png --eval "S(.3)" --out shots/$pre-2.png --eval "S(.55)" --out shots/$pre-3.png --eval "S(.85)" --out shots/$pre-4.png --eval "S(1.3)" --out shots/$pre-5.png --eval "S(2)" --out shots/$pre-6.png --eval "S(2.7)" --out shots/$pre-7.png --eval "S(3.4)" --out shots/$pre-8.png 2>&1 | grep -v -E "saved|404" | cut -c1-200
node tools/sheet.mjs shots/$pre.png shots/$pre-{1,2,3,4,5,6,7,8}.png --cols 3 --w 660
