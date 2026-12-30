# Building a mission

One file per mission: `src/missions/mNN.ts` exporting `mission: MissionDef` (contract: `src/core/types.ts`; discovered automatically).
World parts: `src/world/README.md`. Characters, clips, props: `src/actors/README.md`. Working minimal example: `src/missions/range.ts`.

## Design rules
- One target. Civilians and guards are there to be recognised and avoided. Killing anyone else fails the mission.
- The player lies up in a small hide (`shooter.area`, usually 3–12 m across) with cover, a believable reason to be there, and a clear line of fire.
  Give at least two useful positions or stances, for example a ledge for crouching and a gap for prone.
- 2 to 5 minutes long. Something happens in the first 20 seconds. The target's routine loops or offers several windows, so that an impatient player can
  still finish and an attentive one is rewarded. Never leave the player waiting more than about 40 s with nothing to look at.
- The briefing's `tells` must be visibly true in the world. Radio lines (speaker: Overwatch) are short, useful, professional and rare: 4 to 8 per mission.
- On alarm the target runs a sensible `escape` route that takes 12 to 25 s and offers a second chance, then emits `escaped` (automatic at the end of `escape`).
- Shots must be fair: check `game.debug.clear()` during every window that you intend to be shootable.
- Fictional people, places, companies. No real flags, brands, religions, ethnic stereotypes, or political parties. Adults only.

## Looks
- Compose the opening view like a film frame: foreground (hide, grass, ledge), middle ground (target area), background (mountains, skyline, sky).
- The target area is seen through a 5–25x scope, so put real detail there: ground texture, clutter, contact with the ground, doors, lights, signs of use.
- Fog, exposure, sun angle and grade do most of the work. Match `sun.azimuthDeg` freely: the core rotates the sky so its sun sits there.
  Match `sun.elevationDeg` to the HDRI's sun. Avoid both blown-out skies and murky blacks. Night scenes need readable light pools on the target.
- Fog density works as `1 - exp(-density * distance)` at `baseHeight`, thinning with height by `heightFalloff`. 0.0005 is clear air, 0.004 is mist.
- `ctx.addStatic` for everything that never moves (collision + static shadow map), `ctx.addDynamic` for vehicles, doors and so on.
- Budget: under 600 draw calls and 3 M triangles in any view, load under about 8 s locally.

## Testing
The dev server runs at http://localhost:5199 (do not start or stop it). `/?mission=m01` starts directly. `window.game.debug` offers:
`look(bearing, pitch)`, `aimAt(id?, 'head'|'chest')`, `scope(magnification | nothing)`, `spotter()`, `stance(s)`, `skip(seconds)`, `speed(x)`, `free([x,y,z],[tx,ty,tz],fov)`,
`free(null)`, `portrait(id, metres, bearing)`, `autoShot('chest'|'head')`, `clear(id?)`, `info()`, `bench()`, `key(code, down)`.
```sh
node tools/shot.mjs --url "/?mission=m01" --ready "window.__ready" --wait 500 --step 900 \
  --eval "1" --out shots/m01-hip.png \
  --eval "game.debug.scope(10); game.debug.aimAt()" --out shots/m01-scope.png \
  --eval "game.debug.scope(); game.debug.free([20,3,-200],[0,1,-220],45)" --out shots/m01-area.png \
  --eval "game.debug.free(null); JSON.stringify(game.debug.info())" --out shots/m01-end.png
node tools/sheet.mjs shots/m01-sheet.png shots/m01-*.png --cols 2
```
Look at every screenshot. A mission is done when the opening frame, the scoped view in every window, the escape and the kill cam all look right,
`autoShot()` succeeds from the hide during each window, a miss leads to the escape, and `game.debug.bench()` stays under 16 ms.

## Context extras
`ctx.player` (live, read only), `ctx.alarm()`, `ctx.suspicion(0–1)`, `ctx.flash(0–1)` for lightning, `ctx.setReverb('open'|'urban'|'valley'|'indoor')`,
`runtime.noiseMask(time)` returns 0–1: at 0.5 and above a shot goes unheard. When it exists, firing at a lower value costs the "unheard" bonus.
`mesh.userData.breakable = true` lets a bullet pass with a small deflection; `mesh.userData.onBreak = (point) => {}` reacts to it.
Set `ctx.audio.ambience({...})` and positional `ctx.audio.loop(...)` in `build`. Stop loops in `dispose`.
