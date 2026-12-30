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
