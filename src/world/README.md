# World kit

Import everything from `src/world` (`import { ... } from '../world'`). Units are metres, +Y up, north is -Z. All loaders are cached.
Signatures below are stable; asset keys live in `src/world/manifest.ts` (`ModelKey`, `TextureKey`, `SkyKey` give you autocomplete).

## Lifecycle
```ts
configureWorld({ renderer, quality });            // once, before creating anything
onWorldProgress((done, total, label) => ...);     // download progress
updateWorld(dt, time, camera, windVector);        // every frame: wind, LOD, weather, water. Uses the camera's current fov, so call it after zooming
setWetness(0.8, 1); setSnowCover(0.7); setNight(1); // global look of all kit materials (0–1). Second wetness value = rain rings in puddles
disposeWorld();                                   // when the mission ends
```
Every `create*` returns a part `{ object, update?, dispose }` that registers itself with `updateWorld` / `disposeWorld`.
Pass `part.object` to `ctx.addStatic(...)` or `ctx.addDynamic(...)`. Collision flags are already set in `userData`
(`surface`, `bulletproof`, `breakable`, `noCollide`).

## Sky
```ts
const sky = await loadSky('dawn_clear', { rotationDeg: 40, intensity: 1 });
scene.environment = sky.environment; scene.environmentRotation.y = THREE.MathUtils.degToRad(40);
scene.add(sky.dome);                              // sharp background
sun.position.copy(sky.sunDirection).multiplyScalar(500); sky.setHorizon(fogColor, 0.8);
```

`sky.setTint(color)` recolours the dome, `setIntensity` dims it. Choosing a sky: `night_clouds` is a clear starry sky with a teal glow, so for a clouded night use `overcast` with a low intensity and a dark blue tint. `overcast_blue` has a visible sunset; `overcast` with a blue tint is the neutral blue hour.

Keys: `dawn_clear dusk_city overcast_snow night_clouds golden_hour overcast_blue lake_morning desert_noon partly_cloudy moonrise sunset_warm overcast`

## Materials and models
```ts
await loadMaterial('plaster_white', { albedo: '#b9a98a' });   // recolour: average colour becomes this
const set  = await loadTextureSet('concrete');               // { map, normalMap, armMap (R AO, G roughness, B height), metres, surface }
const wall = await loadMaterial('plaster_worn', { tint: '#d8c9b0', streaks: 0.5, grime: { base: 0, height: 1.2, strength: 0.6 } });
const crate = (await loadModel('wooden_crate_01')).instantiate();        // Group, origin at bottom centre
const tower = (await loadModel('modular_fire_escape')).instantiate({ part: '...' }); // asset.parts lists the modules
```
Kit geometry has UVs in metres, so `loadMaterial` tiles correctly without a `repeat`.

## Terrain
```ts
const height = (x, z) => pad(fbm(x, z, 180) * 9 + ridged(x, z - 900, 700) * 160, x, z, { x: 0, z: -220, w: 60, d: 40, level: 2 });
const terrain = await createTerrain({
  size: 3000, height, segments: 512,               // segments = finest grid resolution limit
  focus: [{ x: 0, z: 0, radius: 40 }, { x: 0, z: -220, radius: 60 }], // dense mesh here (down to 0.5 m)
  layers: [                                        // max 4, later layers paint over earlier ones
    { texture: 'grass' },
    { texture: 'dirt', mask: (x, z) => 1 - smooth(2, 4, pathDistance(road, x, z)) },
    { texture: 'gravel', noise: { scale: 14, amount: 0.4 } },
    { texture: 'rock', slope: [32, 45] },          // degrees: fades in from 32 to 45
  ],
});
ctx.setGround(terrain.heightAt);
```
Helpers: `fbm ridged noise2 smooth lerp clamp01 pathDistance pad rng`.

## Scatter, trees, grass
```ts
await scatter({ model: 'boulder_01', area: { x: 0, z: -200, radius: 150 }, count: 60, ground: terrain.heightAt, scale: [0.6, 2], slope: [0, 35],
  mask: (x, z) => fbm(x, z, 40) > 0 ? 1 : 0, align: 0.6, sink: 0.15, seed: 3 });
await scatter({ model: ['fir_a', 'fir_b'], ... });                       // kit trees: see TreeKey
await scatter({ model: 'pine_a', points: [{ x: 4, z: -30, yaw: 1, scale: 1.1 }] , ground });
await createGrass({ area: { x: 0, z: 0, radius: 30 }, ground: terrain.heightAt, density: 14, height: [0.2, 0.5], color: '#6f7f3a', tip: '#a79a5a', mask });
```
LOD follows projected size on screen (scope zoom included). Trunks and rocks stop bullets, leaves do not.

## Water and weather
```ts
const water = createWater({ size: [900, 700], center: [0, -300], level: 0, waveHeight: 0.06, depthAt: (x, z) => -height(x, z) }); // sync
water.setWake(boat.x, boat.z, heading, speed); boat.y = water.heightAt(boat.x, boat.z, time);
const snow = createSnowfall({ density: 1, size: 1, brightness: 1.25 }); // brightness 0.1–0.3 at night
 snow.setIntensity(0.4);     // 0–1 per frame for gusts
const rain = createRain({ density: 1, ground, dry: [[x, z, radius]] }); setWetness(0.9, 1);
createMist({ area: { x: 0, z: -150, width: 200, depth: 160 }, ground, count: 28, height: 5, color: '#c3cad0', opacity: 0.35, sunDirection, sunColor });
createDust({ area, ground, color: '#cdb48a', opacity: 0.35 });                     // blowing sand or spindrift, needs wind over about 3 m/s
```
waveHeight: 0.02 pond, 0.06 lake, 0.15–0.25 harbour. Water mirrors the scene at quality high/ultra (one extra pass); pass `hide: [grass]` to save time.

## Buildings
```ts
const b = await createBuilding({ style: 'office', width: 30, depth: 24, floors: 14, litFraction: 0.5, seed: 3,
  rooms: [{ side: 'front', floor: 6, from: 5, to: 12, depth: 8 }] });               // real room with breakable panes behind bays 5–12
b.object.position.set(0, 0, -540); scene.add(b.object);
actor.position = b.roomPoint(0, 0.5, 2);                                            // room 0, middle, 2 m behind the glass
```
Styles: `plaster brick concrete industrial office mudbrick farmhouse barn`. All other windows show fake furnished rooms and light up with `setNight(1)`
(or `lit: 'always'`). Options: `roof` (flat, gable, hip, none), `wall`, `tint` (average wall colour), `window {width,height,spacing,sill}`, `balconies`, `aircon`,
`shutters`, `gutters`, `rooftop`, `blind` sides, `door`. About 6–9 draw calls each. `b.roofY` is the roof level. `b.panes` are the breakable meshes.
`interiorGlass()` is the window material, for your own façades (needs a `room` attribute, see `Geo.quad`).

## Props
```ts
createFence({ path: [[-20, -200], [20, -200]], ground, type: 'chain', barbed: true, gaps: [[20, 5]] }); // chain wood wire palisade railing
createPowerLine({ points: [[-60, -90], [-20, -110], [30, -140]], ground });         // type: 'lattice' for pylons
const lamp = createLamp({ type: 'street', intensity: 300 });                       // street double flood wall lantern mast; intensity only for the 4–6 that matter, others get a fake light pool (`pool`, flat ground only)
createStringLights({ points: [[0, 5, 0], [8, 5, 0]] });
await createRoad({ path: [[0, 10], [0, -100]], width: 6, ground, markings: 'centre', kerb: false });
const p = await createProp('guard-hut', { color: '#7d8578' });
await placeModels('wooden_crate_01', [{ x: 1, z: -3, yaw: 0.4 }]);
```
`createProp` kinds: boom-barrier guard-hut hay-bale-round hay-bale-square sandbag-wall market-canopy tent water-tank antenna satellite-dish roof-vent jetty
party-table parasol flagpole windsock bollard cable-reel pallet planks-stack scaffold silo windpump stairs jersey-row road-sign.
Options: `color`, `length`, `height`, `seed`, `open` (barrier).

Vehicles, boats and port equipment: see `VEHICLES.md`.

## Build your own
`Geo` batches boxes, tubes and quads into one mesh per material: `new Geo().box('wall', x, y, z, w, h, d, { bevel: 0.02 })`, then `.build({ wall: { material, surface: 'concrete' } })`.
`paint(color, { roughness, metalness })` gives a weathered plain material; `patchSurface(material)` adds wetness and snow to any MeshStandardMaterial.

## Cost
- Terrain is the largest surface on screen: up to 2 layers per spot is cheap, 3–4 overlapping soft masks cost most. Prefer masks that are 0 or 1 in most places.
- `createTerrain({ adaptive: true })` saves up to half of the terrain triangles; check shallow puddles afterwards, their edges can turn angular.
- Every `scatter` species costs 1–2 draws per visible LOD plus its shadow draws. Use one call with several models instead of many small calls, and pass `castShadow: false` for pebbles and small plants.
- Every lamp with `intensity` is evaluated on every lit pixel of the scene: 4–6 at most.
- `createWater` with a mirror draws the scene a second time.
