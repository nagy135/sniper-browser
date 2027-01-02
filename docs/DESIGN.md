# COLD BORE: one target, one round

Repository: `sniper-browser`. In-game title: **COLD BORE** (the first shot from a cold barrel).

A hyper-realistic browser sniper game. Each mission is one contract, one target, and usually one shot. The tension is
in observation, identification, stance, breathing, range and wind. It is not a run-and-gun shooter: the player stays in
a small hide and never clears rooms. Shooting anyone except the target fails the mission.

## Pillars
1. **Looks real.** PBR scans, HDRI light, soft shadows, height fog, real scope optics, natural colour grade. No stylised or low-poly look, no neon.
2. **One shot matters.** Bullet drop, wind drift, flight time. A miss alarms the target, who escapes unless a hurried second shot lands.
3. **Know who you shoot.** Several missions hide the target among other people. The briefing lists "tells" that the player must observe.
4. **Weight.** Hits leave marks on clothing and nearby surfaces. The Blood setting disables blood and visible wounds. Fictional places, people and organisations only.

## Taking the rifle
The first unfinished contract opens in the hide. One gesture captures the pointer and starts the mission. Every contract is
available from Missions. B opens the briefing before taking the rifle. During play, Tab pauses for the briefing and the last four radio transmissions, even with subtitles off. H shows identification details while you keep aiming.
First Light opens with Harrow beside the car, with a second stationary opportunity during his phone call.

## The round in flight
Every shot can be seen: a bright tracer head and a vapour trail that drifts with the wind (`core/tracer.ts`), in the scope and from the hip,
also on a miss. While a long shot climbs out of the glass, a glow at its edge shows where the round is. The replay follows the spinning bullet into the target and then cuts to the fall (`core/killcam.ts`).
The scope is drawn against the 32° a screen covers on a desk, not the 60° of the view without it (`GLASS` in `core/math.ts`), so a person at
200 m fills about a third of the glass at 20×. Anything new that appears with a shot has to be drawn once in `Effects.warm()`, and code that first
runs at the hit has to run once there too: the first call costs several times more than the next ones.

## After the hit
The shot takes nothing out of the player's hands. The round flies in real time, the target falls in the scope, and the player can keep aiming.
After the live fall (2.4 to 4 s), the optional replay follows the shot. Click or press Space to skip. When the OS requests reduced motion, new profiles start with replay and motion blur off. Both options remain available in Settings.
When the round touches the body, time stops and the replay looks inside (`core/xray.ts`): clothes and skin turn to glass, the round crosses
the organs in slow motion, and every organ it pierces breaks apart, bleeds and gets its name. The bottom line keeps the names during the fall. One
anatomical model (`actors/anatomy.ts`, built by `tools/anatomy`) is fitted to each character and posed once per replay. What is named is what
the line of the round really meets. The capsules of the hit test are wider than the body, so a round that only grazes it is led up to 12 cm
aside, into the nearest organ or bone. With Blood off the replay skips this look.
`core/shatter.ts` breaks each organ into cells around the path: it cuts the real surface along them, builds the walls of the cuts with the tissue
inside and gives hollow organs an inner side. Crushed cells vanish, loose ones are torn off, and the outer ones stay joined and gape, widest towards
the camera. `TISSUES` there says how each tissue fails: the heart bursts, liver, spleen and kidneys shatter, lungs keep a narrow bruised channel
with froth and sag, bowel and stomach spill, severed arteries spurt in pulses, and bone splinters fly on. The shader in `core/xray.ts` moves
the pieces. A body is packed full, so nothing falls inside it: torn pieces burst outwards, are pushed back (`thrown`) and stay in the wound,
jets and drops end there too, and blood wells up along the path to a level surface (`POOL_VERTEX`, `CHANNEL`). The work starts once the camera's side is known and runs in steps of a few milliseconds while the round is still in flight
(`XRay.prepare`), so keep a `yield` in every long loop.
The replay uses recorded movement (`core/tape.ts`). Its camera tests views against the pose at impact, during the fall and at rest.
After a limb hit it stays on the limb first, then hurries through the seconds the target keeps going and slows down for the collapse.
The rigid-body simulation (`actors/ragdoll.ts`) inherits the last two animated poses so a swinging hand or foot can carry through the hit.

This is a full-power rifle round, and it shows. A hit on a hand, a forearm or a leg takes it off where the round struck (`actors/sever.ts`):
the body's shader stops drawing the vertices beyond the cut (`actors/wounds.ts`), a stump closes the opening and the limb falls as a small
ragdoll of its own, along the path of the bullet. The torso gets a small entry hole and a large exit hole. Losing a leg kills at once. Losing
an arm leaves 3.6 to 5 seconds: the target drops everything, doubles over, clutches the stump (`actors/flinch.ts`), tries to run and then
falls. That counts as a kill, also if the target gets to the end of the escape route first. With Blood off nothing is torn off; the rules stay the same.

On a fatal hit, the body inherits the actor’s motion relative to any moving deck. The recording includes
dropped props and restores the timing of clothing and ground stains. Disabling Blood leaves the motion intact.

Head shots (`actors/wound.ts`): the head materials are cut open in the shader along the real path of the bullet, `skull()` fills the opening, and
fragments, hats and glasses fly off. Spray, wall and ground stains and the pool belong to the actor, so the recording shows them too; only the
opening itself is switched with `showWound()` when the replay starts. All its materials are drawn once while loading, so nothing compiles at the hit.
The opening is a sphere with a torn, uneven edge around the point where the bullet leaves. Scalp flaps fold back from it, and the skull around it
swells and sinks. Its measures are in `actors/headWound.ts`.

## Controls
Mouse aim · RMB scope · LMB fire · Wheel zoom · Shift hold breath · C crouch · Z prone (X = prone too) · WASD move inside the hide ·
Q/E lean · R reload/cycle · B binocular rangefinder · F range the point under the crosshair · ↑↓ elevation turret · ←→ windage turret · Backspace zero turrets · Tab briefing · H target card · T put everyone back (training) · Esc pause and resume

## Missions
| # | Codename | Setting | Range | Twist |
|---|---|---|---|---|
| 1 | First Light | Quarry works, dawn mist | 220 m | Tutorial: stance, breath, zoom. Arms broker meets a truck. |
| 2 | Last Toast | Rooftop party above an old city, dusk | 310 m | Identify the host among guests by his tells |
| 3 | Whiteout | Snowbound mountain checkpoint, snowfall | 480 m | Gusting crosswind, visibility comes and goes |
| 4 | Dead Freight | Container port, night rain | 360 m | Fire under thunder or the ship's horn to stay unheard |
| 5 | Long Grass | Farm at golden hour | 420 m | A patrol walks near your hide; stay prone and still |
| 6 | Glasshouse | Office tower, overcast blue hour | 540 m | Shot through glass between offices; short windows |
| 7 | Slack Water | Lake pier, launch passing at speed | 380 m | Moving target: lead it |
| 8 | The Long One | Desert fort, noon mirage | 1,150 m | Two-second flight time, dial the turrets |

## Code layout and ownership
- `src/core`: renderer, post-processing, loop, input, player, ballistics, mission runner, kill cam and its recording, contract in `types.ts`
- `src/actors`: characters, animation, scripts, hit capsules, falls. Assets in `public/assets/characters`
- `src/weapon`: rifle viewmodel, arms, muzzle effects, scope overlay. Assets in `public/assets/weapon`
- `src/world`: asset loaders, terrain, grass, trees, snow, rain, water, buildings, props. Assets in `public/assets/{models,textures,hdri}`
- `src/audio`: WebAudio synthesis and samples
- `src/ui`: DOM/CSS menus, briefing, HUD, debrief
- `src/missions`: `m01.ts` … `m08.ts`
- `src/dev`: small isolated test scenes, reachable as `/dev-<name>.html`

## Rules
- TypeScript strict. No `any` unless unavoidable. Match the contract in `src/core/types.ts`; ask the lead before changing it.
- Shader materials must include the standard fog chunks and leave tone mapping to post-processing (output linear HDR).
- Frame budget: 60 fps at 1440p on an Apple M-series laptop at `high`. Under 600 draw calls and 3 M triangles per view. Instance everything repeated.
- Assets must be CC0, MIT or similarly permissive. Record each source, author and licence in `docs/CREDITS.md` (append only to your own section).
- Prefer WebP textures: 2K for hero surfaces, 1K or less elsewhere. GLB with meshopt compression. Total download per mission below about 60 MB; repo below about 350 MB.
- No AI attribution anywhere.
