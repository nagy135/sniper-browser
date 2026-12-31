# Weapon module

```ts
import { createWeaponView, createScopeOverlay, createSpotterOverlay } from './weapon';
```

- `createWeaponView()`: `await load()` when convenient; `update()`, `fire()` and rendering also work before that (nothing is drawn).
  Order per frame: `update(dt, player, rifle)` → render world → clear depth → `renderer.render(view.scene, view.camera)` → post-processing.
  The scene has its origin at the eye and world-aligned axes, so pass the world's environment map, sun direction and `environmentRotation` unchanged.
  Output is linear HDR. Shadows need `renderer.shadowMap.enabled`. The aspect ratio follows the window by itself; the lens stays at 50°.
- `fire()` adds the kick, flash, gas and (prone) dust. The casing leaves by itself at 42 % of phase `bolt`.
  Bolt: hand on the knob at 16 %, open 45 %, forward 50–70 %, locked 80 %. Reload with `chambered = false` ends with a bolt stroke in the last 28 %.
- `createScopeOverlay()`: render while `aimBlend > 0.85`. The rifle view reaches the matching pose exactly there, and the overlay is opaque from then on.
  Texture values pass through unchanged (display-referred in and out).
  Reticle: `mils = tan(angle) / tan(0.001)`, taken from `player.scopedFov`; distortion is zero inside 62 % of the picture radius.
  The eye shadow reacts to turn rate, `player.sway` and `rifle.sinceShot`.
- `createSpotterOverlay()`: render while `usingSpotter`; fades in by itself. Ticks every 5 mils.

Test page: `/dev-weapon.html` (parameters and keys are listed in `src/dev/weapon.ts`).

## Rebuilding the assets
```sh
B=/opt/homebrew/bin/blender; C=$PWD/.cache/weapon
$B -b -P tools/weapon/build_rifle.py -- $C/rifle 4096          # model + bake (3–15 min depending on GPU load)
$B -b -P tools/weapon/build_arms.py -- $C/Military_Male_01.fbx $C/arms_raw.glb
node tools/weapon/textures.mjs $C/rifle                        # WebP atlases
node tools/weapon/pack.mjs $C/rifle/rifle_raw.glb $C/arms_raw.glb
```
The shipped rifle was baked before `build_rifle.py` gained per-part texture density and finer eyepiece knurling, so a rebuild sharpens the eyepiece.
Replace `rifle.glb` and all three `rifle_*.webp` together: the UV layout changes. The new layout has only been test-baked at 256 px.

Sources for `.cache/weapon`: see "Weapon" in `docs/CREDITS.md`. The three Rocketbox TGA files are first converted to `color.src.png`, `normal.src.png` and `spec.src.png`.

## Checks
- `tools/weapon/game-shots.sh <mission> [hip|scope]`: fire, bolt, reload and scoped shot in the real game.
- `tools/weapon/invalid.js`: pass it to `tools/shot.mjs --eval` on `/dev-weapon.html`; counts NaN, infinite and negative HDR values after firing, with the first (faulty) haze shader as a control.
