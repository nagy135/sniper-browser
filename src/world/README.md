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
Keys: `dawn_clear dusk_city overcast_snow night_clouds golden_hour overcast_blue lake_morning desert_noon partly_cloudy moonrise sunset_warm overcast`

## Materials and models
```ts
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
await createGrass({ area: { x: 0, z: 0, radius: 30 }, ground: terrain.heightAt, density: 9, height: [0.2, 0.5], color: '#6f7f3a', tip: '#a79a5a', mask });
```
LOD follows projected size on screen (scope zoom included). Trunks and rocks stop bullets, leaves do not.

## Water and weather
```ts
createWater({ size: 1200, level: 0, color: '#1c2f33', roughness: 0.12, waveHeight: 0.12, depthAt: (x, z) => -height(x, z) });
createSnowfall({ density: 1 }); createRain({ density: 1, ground }); createMist({ area, count, height, color, opacity }); createDust({ ... });
```

## Buildings, props, vehicles
```ts
await createBuilding({ style: 'plaster', width: 14, depth: 10, floors: 4, roof: 'gable', litFraction: 0.4, balconies: true, seed: 5 });
```
See the option types in `building.ts`, `props.ts`, `vehicles.ts`. Everything has its origin at ground level in the centre and faces +Z.
