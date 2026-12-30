/** Gallery for the world kit: /dev-world.html?scene=terrain|trees|buildings|props|water|snow|rain|night|desert&cam=x,y,z,tx,ty,tz&fov=40 */
import '../core/patchShaders';
import * as THREE from 'three';
import * as W from '../world';
const Q = new URLSearchParams(location.search), name = Q.get('scene') ?? 'terrain';
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); renderer.setSize(innerWidth, innerHeight); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.AgXToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(+(Q.get('fov') ?? 45), innerWidth / innerHeight, 0.1, 9000);
W.configureWorld({ renderer, quality: (Q.get('q') as 'high') ?? 'high' });
const look = (...v: number[]) => { const c = Q.get('cam')?.split(',').map(Number) ?? v; camera.position.set(c[0], c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); };
interface Light { sky: W.SkyKey; rot?: number; sun: number; color?: string; elevation?: number; env: number; exposure: number; fog?: [string, number]; bg?: number; span?: number }
async function light(o: Light) {
  const sky = await W.loadSky((Q.get('sky') as W.SkyKey) ?? o.sky, { rotationDeg: +(Q.get('rot') ?? o.rot ?? 0), intensity: o.bg ?? 1 }); scene.environment = sky.environment; scene.environmentRotation.y = THREE.MathUtils.degToRad(o.rot ?? 0); scene.environmentIntensity = o.env; scene.add(sky.dome);
  const sun = new THREE.DirectionalLight(o.color ?? sky.sunColor, o.sun), d = sky.sunDirection.clone(); if (o.elevation !== undefined) { d.y = 0; d.normalize().multiplyScalar(Math.cos(THREE.MathUtils.degToRad(o.elevation))); d.y = Math.sin(THREE.MathUtils.degToRad(o.elevation)); }
  const s = o.span ?? 60, focus = new THREE.Vector3(0, 0, -s * 0.4); sun.position.copy(focus).addScaledVector(d, 300); sun.target.position.copy(focus); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 700 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; scene.add(sun, sun.target);
  renderer.toneMappingExposure = o.exposure; if (o.fog) { const c = new THREE.Color(o.fog[0]); scene.fog = new THREE.FogExp2(c, o.fog[1]); sky.setHorizon(c, 0.7, 0.1); }
}
const add = async (p: Promise<{ object: THREE.Object3D }>) => { try { scene.add((await p).object); } catch (e) { console.error(String(e)); } };
const wind = new THREE.Vector3(3, 0, 1);
const scenes: Record<string, () => Promise<void>> = {
  async terrain() {
    look(0, 3.2, 14, 0, 4, -60); await light({ sky: 'golden_hour', rot: 60, sun: 5, env: 0.9, exposure: 1.0, fog: ['#b9bfc4', 0.0009] });
    const road = [[-3, 30], [2, -20], [-8, -80], [20, -200]] as [number, number][];
    const h = (x: number, z: number) => W.fbm(x, z, 90, 5) * 5 * W.smooth(8, 60, Math.hypot(x, z)) + W.ridged(x + 300, z, 600) * 190 * W.smooth(180, 700, Math.hypot(x, z)) - W.smooth(5, 2, W.pathDistance(road, x, z)) * 0.15;
    const t = await W.createTerrain({ size: 3000, height: h, segments: 1024, focus: [{ x: 0, z: 0, radius: 45, resolution: 0.5 }], layers: [{ texture: 'grass' }, { texture: 'dirt', noise: { scale: 9, amount: 0.35 } }, { texture: 'gravel', mask: (x, z) => W.smooth(3.4, 2.2, W.pathDistance(road, x, z) + W.fbm(x, z, 3, 2) * 0.6) }, { texture: 'rock', slope: [30, 42] }] }); scene.add(t.object);
    const off = (x: number, z: number) => W.smooth(2.6, 4.2, W.pathDistance(road, x, z));
    await add(W.createGrass({ area: { x: 0, z: -14, radius: 34 }, ground: t.heightAt, density: 11, height: [0.12, 0.42], mask: off }));
    await add(W.scatter({ model: ['boulder_01', 'rock_moss_set_01'], area: { x: 0, z: -60, radius: 90 }, count: 50, spacing: 5, scale: [0.4, 1.1], ground: t.heightAt, mask: off, align: 0.5, sink: 0.12 }));
    await add(W.scatter({ model: ['fir_a', 'fir_b', 'pine_a'], area: { x: 0, z: -330, radius: 280 }, count: 900, spacing: 5, ground: t.heightAt, slope: [0, 34], mask: (x, z) => off(x, z) * (Math.hypot(x, z) > 60 ? 1 : 0) * W.smooth(-0.1, 0.2, W.fbm(x, z, 120, 2)) }));
  },
  async trees() {
    look(0, 3, 30, 0, 9, -10); await light({ sky: 'golden_hour', rot: 60, sun: 5, env: 1, exposure: 1.0, fog: ['#b9bfc4', 0.0012] });
    const g = (x: number, z: number) => W.fbm(x, z, 60, 3) * 0.6; const t = await W.createTerrain({ size: 600, height: g, segments: 512, layers: [{ texture: 'forest_floor' }, { texture: 'grass', noise: { scale: 12, amount: 0.5 } }] }); scene.add(t.object);
    const only = Q.get('model')?.split(',') as W.ScatterModel[] | undefined; const keys = only ?? [...W.TREE_KEYS];
    for (let i = 0; i < keys.length; i++) await add(W.scatter({ model: keys[i], points: [{ x: (i - (keys.length - 1) / 2) * 8, z: i % 2 ? -8 : 0, yaw: i, scale: 1 }], ground: t.heightAt }));
    if (!only) await add(W.scatter({ model: ['fir_a', 'fir_b', 'pine_a', 'pine_b'], area: { x: 0, z: -110, width: 260, depth: 120 }, count: 500, spacing: 5, ground: t.heightAt }));
  },
  async snow() {
    look(0, 2.2, 16, 0, 5, -60); await light({ sky: 'overcast_snow', rot: 60, sun: 0.7, color: '#dfe6f2', elevation: 35, env: 1.0, exposure: 0.8, fog: ['#aeb6c0', 0.004] }); W.setSnowCover(0.8);
    const h = (x: number, z: number) => W.fbm(x, z, 70, 5) * 4 * W.smooth(10, 60, Math.hypot(x, z)) + W.ridged(x, z - 200, 500) * 190 * W.smooth(140, 700, Math.hypot(x, z));
    const t = await W.createTerrain({ size: 2600, height: h, layers: [{ texture: 'snow' }, { texture: 'gravel', noise: { scale: 7, amount: 0.08 } }, { texture: 'rock', slope: [36, 47] }] }); scene.add(t.object);
    await add(W.scatter({ model: ['fir_a', 'fir_b', 'fir_young'], area: { x: 0, z: -150, radius: 260, inner: 30 }, count: 900, spacing: 4.5, ground: t.heightAt, slope: [0, 38], mask: (x, z) => (Math.abs(x) > 14 + Math.abs(z) * 0.1 ? 1 : 0) }));
    await add(W.scatter({ model: ['rock_moss_set_01', 'namaqualand_boulder_03'] as W.ScatterModel[], area: { x: 0, z: -40, radius: 50 }, count: 20, spacing: 5, scale: [0.4, 1], ground: t.heightAt }));
    const b = await W.createBuilding({ style: 'concrete', width: 10, depth: 7, floors: 2, seed: 4, lit: 'always', litFraction: 0.7 }); b.object.position.set(9, h(9, -34), -34); scene.add(b.object);
    if (!Q.has('dry')) scene.add(W.createSnowfall({ size: +(Q.get('fs') ?? 1), color: Q.get('fc') ? '#ff0000' : undefined }).object); scene.add(W.createDust({ color: '#c4ccd6', ground: t.heightAt, opacity: 0.4 }).object); wind.set(5, 0, 1.5);
  },
  async props() {
    look(0, 3.2, 17, 0, 1.6, 0); await light({ sky: 'partly_cloudy', rot: 60, sun: 4, env: 0.9, exposure: 0.8, fog: ['#b9c4d0', 0.001] });
    const t = await W.createTerrain({ size: 300, height: () => 0, layers: [{ texture: 'concrete_floor' }, { texture: 'gravel_road', noise: { scale: 10, amount: 0.3 } }] }); scene.add(t.object);
    const kinds: W.PropKind[] = ['boom-barrier', 'guard-hut', 'hay-bale-round', 'hay-bale-square', 'sandbag-wall', 'market-canopy', 'tent', 'water-tank', 'antenna', 'satellite-dish', 'roof-vent', 'party-table', 'parasol', 'windsock', 'cable-reel', 'pallet', 'scaffold', 'silo', 'windpump', 'stairs', 'jersey-row', 'road-sign', 'planks-stack', 'bollard'];
    const rows = [7, 1, -5, -13]; let i = 0; for (const k of kinds) { const p = await W.createProp(k); const row = Math.floor(i / 6); p.object.position.set(((i % 6) - 2.5) * (4.2 + row * 0.8), 0, rows[row]); scene.add(p.object); i++; }
    scene.add(W.createFence({ path: [[-30, -20], [30, -20]], barbed: true }).object, W.createPowerLine({ points: [[-60, -26], [-20, -27], [20, -26], [60, -30]] }).object); for (const [k, x] of [['street', -14], ['flood', -9], ['lantern', 13], ['double', 17]] as const) { const l = W.createLamp({ type: k, lit: 'always' }); l.object.position.set(x, 0, -3); scene.add(l.object); }
  },
  async models() {
    const keys = (Q.get('keys')?.split(',') ?? []) as W.ModelKey[]; look(0, 4, 14, 0, 1, 0); await light({ sky: 'partly_cloudy', rot: 60, sun: 4, env: 0.9, exposure: 0.8 }); const t = await W.createTerrain({ size: 200, height: () => 0, layers: [{ texture: 'concrete_floor' }] }); scene.add(t.object);
    let x = -9; for (const k of keys) { const a = await W.loadModel(k), m = a.instantiate(), w = Math.max(a.size.x, 0.6); m.position.x = x + w / 2; x += w + 0.4; scene.add(m); }
  },
  async rain() {
    look(0, 1.8, 14, 0, 3, -30); await light({ sky: 'night_clouds', rot: 60, sun: 0.25, color: '#9db4d6', elevation: 40, env: 0.5, bg: 0.5, exposure: 1.5, fog: ['#0d1218', 0.006] }); W.setNight(1); W.setWetness(0.9, 1);
    const t = await W.createTerrain({ size: 500, height: () => 0, layers: [{ texture: 'asphalt' }, { texture: 'concrete_floor', noise: { scale: 15, amount: 0.3 } }] }); scene.add(t.object);
    const b = await W.createBuilding({ style: 'brick', width: 18, depth: 10, floors: 3, seed: 4, litFraction: 0.5 }); b.object.position.set(4, 0, -24); scene.add(b.object);
    for (const [x, c] of [[-7, '#ffb870'], [9, '#ffd9a8']] as const) { const p = new THREE.PointLight(c, 260, 40, 2); p.position.set(x, 6, -12); scene.add(p); }
    scene.add(W.createRain({ ground: () => 0 }).object); wind.set(4, 0, 1);
  },
  async water() {
    look(0, 3, 20, 0, 3, -60); await light({ sky: (Q.get('sky') as W.SkyKey) ?? 'lake_morning', rot: 60, sun: 2.2, color: '#ffe3c0', elevation: 14, env: 0.9, exposure: 0.95, fog: ['#b8c2c8', 0.0022] });
    const h = (x: number, z: number) => { const d = Math.hypot(x * 0.55, z + 130) + W.fbm(x, z, 60, 4) * 22; return W.lerp(-5, 1.6, W.smooth(100, 150, d)) + W.smooth(150, 420, d) * 26 + W.fbm(x, z, 25, 3) * 0.4 + W.ridged(x, z, 700) * 120 * W.smooth(330, 900, d); };
    const t = await W.createTerrain({ size: 2600, height: h, focus: [{ x: 0, z: 10, radius: 40 }], layers: [{ texture: 'grass' }, { texture: 'forest_floor', noise: { scale: 18, amount: 0.5 } }, { texture: 'gravel', height: [0.7, 0.25] }, { texture: 'rock', slope: [32, 44] }] }); scene.add(t.object);
    const w = W.createWater({ size: 700, center: [0, -130], level: 0, waveHeight: +(Q.get('wave') ?? 0.06), depthAt: (x, z) => -h(x, z) }); scene.add(w.object); w.setWake(20, -60, 1.2, 9);
    await add(W.scatter({ model: ['fir_a', 'pine_a', 'fir_b', 'birch_a'], area: { x: 0, z: -130, radius: 420, inner: 100 }, count: 1500, spacing: 4.5, ground: t.heightAt, height: [1.2, 60], slope: [0, 35] }));
    await add(W.createGrass({ area: { x: 0, z: 14, radius: 24 }, ground: t.heightAt, height: [0.2, 0.6], mask: (x, z) => W.smooth(0.3, 0.9, h(x, z)) }));
  },
  async buildings() {
    look(0, 5, 46, 0, 6, 0); const night = Q.has('night'); await light(night ? { sky: 'dusk_city', rot: 60, sun: 0.15, env: 0.35, bg: 0.3, exposure: 1.3 } : { sky: 'partly_cloudy', rot: 60, sun: 4, env: 0.8, exposure: 0.9, fog: ['#b9c4d0', 0.001] }); if (night) W.setNight(1);
    const t = await W.createTerrain({ size: 400, height: () => 0, segments: 256, layers: [{ texture: 'asphalt' }, { texture: 'gravel', noise: { scale: 10, amount: 0.25 } }] }); scene.add(t.object);
    const list: [W.BuildingOptions, number, number, number][] = [
      [{ style: 'plaster', width: 14, depth: 10, floors: 4, balconies: true, aircon: 0.3, shutters: true, seed: 4 }, -34, -6, 0.15], [{ style: 'brick', width: 13, depth: 10, floors: 3, aircon: 0.25, seed: 8 }, -17, -4, 0],
      [{ style: 'concrete', width: 16, depth: 11, floors: 5, balconies: 0.6, aircon: 0.4, seed: 3 }, 1, -8, 0], [{ style: 'farmhouse', width: 10, depth: 7.5, floors: 2, shutters: true, seed: 6 }, 17, 0, -0.3], [{ style: 'mudbrick', width: 9, depth: 7, seed: 9 }, 29, 2, -0.35],
      [{ style: 'barn', width: 16, depth: 10, seed: 2 }, 38, -16, -0.3], [{ style: 'industrial', width: 26, depth: 16, seed: 5 }, -46, -34, 0.3], [{ style: 'office', width: 30, depth: 24, floors: 16, litFraction: 0.5, seed: 11, rooms: [{ side: 'front', floor: 4, from: 6, to: 11 }] }, 4, -60, 0.1]];
    for (const [o, x, z, ry] of list) { const b = await W.createBuilding(o); b.object.position.set(x, 0, z); b.object.rotation.y = ry; scene.add(b.object); }
  },
  async night() {
    look(0, 2.2, 18, 0, 2.5, -20); await light({ sky: 'dusk_city', rot: 60, sun: 0.12, color: '#9db4d6', elevation: 40, env: 0.22, bg: 0.12, exposure: 1.4, fog: ['#10151c', 0.004] }); W.setNight(1);
    const t = await W.createTerrain({ size: 500, height: () => 0, layers: [{ texture: 'grass' }, { texture: 'dirt', noise: { scale: 9, amount: 0.4 } }] }); scene.add(t.object);
    await add(W.createRoad({ path: [[-60, -4], [-20, -2], [10, -6], [60, -4]], width: 7, markings: 'lanes', kerb: true }));
    for (const [k, x, z] of [['street', -14, 1], ['street', 6, -1], ['flood', 18, -14], ['lantern', -5, 6], ['mast', -26, -20]] as const) { const l = W.createLamp({ type: k, lit: 'always', intensity: k === 'street' && x > 0 ? 260 : k === 'flood' ? 500 : 0 }); l.object.position.set(x, 0, z); scene.add(l.object); }
    const b = await W.createBuilding({ style: 'office', width: 24, depth: 14, floors: 4, seed: 4, lit: 'always', litFraction: 0.5, rooms: [{ side: 'front', floor: 1, from: 2, to: 5 }] }); b.object.position.set(2, 0, -30); scene.add(b.object); (window as unknown as Record<string, unknown>).__room = b.roomPoint?.(0, 0.5, 0.5);
    scene.add(W.createStringLights({ points: [[-12, 3.4, 8], [-4, 3.4, 9], [4, 3.4, 8], [12, 3.4, 9]], lit: 'always' }).object);
    scene.add(W.createMist({ area: { x: 0, z: -14, width: 90, depth: 60 }, color: '#3a4654', opacity: 0.35 } as W.MistOptions).object);
  },
  async desert() {
    look(0, 3.5, 26, 0, 2.5, -40); await light({ sky: 'desert_noon', rot: 60, sun: 5, elevation: 48, env: 0.8, exposure: 0.75, fog: ['#d8c6a4', 0.0016] });
    const h = (x: number, z: number) => W.fbm(x, z, 80, 4) * 3 * W.smooth(30, 90, Math.hypot(x, z + 20)) + W.ridged(x, z, 600) * 150 * W.smooth(250, 800, Math.hypot(x, z));
    const t = await W.createTerrain({ size: 2600, height: h, layers: [{ texture: 'sand' }, { texture: 'gravel', noise: { scale: 12, amount: 0.35 } }, { texture: 'rock', slope: [28, 40] }] }); scene.add(t.object);
    for (const [x, z, w, f, r] of [[-20, -30, 10, 1, 0.1], [-4, -38, 13, 2, -0.1], [14, -32, 9, 1, 0.3], [30, -44, 12, 2, 0]] as const) { const b = await W.createBuilding({ style: 'mudbrick', width: w, depth: 8, floors: f, seed: w }); b.object.position.set(x, h(x, z), z); b.object.rotation.y = r; scene.add(b.object); }
    for (const [k, x, z] of [['market-canopy', -8, -14], ['market-canopy', -3, -15], ['water-tank', 8, -16], ['windsock', 14, -10], ['flagpole', 18, -12], ['windpump', -28, -18]] as const) { const p = await W.createProp(k); p.object.position.set(x, h(x, z), z); scene.add(p.object); }
    let i = 0; for (const type of ['wood', 'wire', 'palisade', 'railing', 'chain'] as const) scene.add(W.createFence({ path: [[-22 + i * 9, 4], [-14.5 + i++ * 9, 4]], type, ground: h }).object);
    scene.add(W.createPowerLine({ points: [[-160, -150], [-40, -130], [80, -140], [200, -170]], type: 'lattice', height: 32, ground: h }).object); scene.add(W.createDust({ color: '#d9c49a', ground: t.heightAt, opacity: 0.5 }).object); wind.set(6, 0, 1);
  },
  async vehicles() {
    look(0, 4, 20, 0, 1.4, 0); await light({ sky: 'partly_cloudy', rot: 60, sun: 4, env: 0.9, exposure: 0.8 }); const t = await W.createTerrain({ size: 400, height: () => 0, layers: [{ texture: 'asphalt' }, { texture: 'concrete_floor', noise: { scale: 15, amount: 0.3 } }] }); scene.add(t.object);
    const kinds: W.VehicleKind[] = ['pickup', 'box-truck', 'tipper-truck', 'sedan', 'suv', 'van']; let i = 0; for (const kind of kinds) { const v = await W.createVehicle({ kind } as W.VehicleOptions); v.object.position.set((i++ - 2.5) * 4.6, 0, 0); v.object.rotation.y = 0.5; scene.add(v.object); }
    const c = await W.createContainer({ open: 0.6 }); c.object.position.set(-8, 0, -14); scene.add(c.object); const k = await W.createGantryCrane(); k.object.position.set(20, 0, -70); scene.add(k.object);
  },
};
const main = async () => {
  await (scenes[name] ?? scenes.terrain)();
  const clock = new THREE.Clock(); let frames = 0, acc = 0; const info = document.getElementById('i')!; if (!Q.has('ui')) info.innerHTML = '';
  if (Q.has('fovlook')) camera.updateProjectionMatrix();
  const tick = () => { const dt = Math.min(0.05, clock.getDelta()); W.updateWorld(dt, clock.elapsedTime, camera, wind); renderer.info.autoReset = false; renderer.info.reset(); renderer.render(scene, camera); frames++; acc += dt;
    if (frames === 20) { (window as unknown as Record<string, unknown>).__ready = true; } if (frames % 60 === 0) { const i = renderer.info.render; (window as unknown as Record<string, unknown>).__stats = { calls: i.calls, tris: i.triangles, ms: +((acc / 60) * 1000).toFixed(1) }; acc = 0; } requestAnimationFrame(tick); };
  tick();
};
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
void main().catch((e) => { console.error(String(e?.stack ?? e)); (window as unknown as Record<string, unknown>).__ready = true; });
