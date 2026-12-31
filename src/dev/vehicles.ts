/**
 * Gallery of vehicles, boats and port props.
 *   /dev-vehicles.html?kind=<kind>&night=1&wet=1&snow=1&dirt=0.4&door=1&open=1&yaw=35&dist=7&h=1.5&fov=35&ty=0.8&tx=0&tz=0&color=%23334&sky=overcast&seed=1
 */
import * as THREE from 'three';
import { configureWorld, setNight, setSnowCover, setWetness, updateWorld, type WorldPart } from '../world/core';
import { loadMaterial, loadSky, type SkyKey } from '../world/loaders';
import * as veh from '../world/vehicles';
import * as port from '../world/port';

const q = new URLSearchParams(location.search), num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d), kind = q.get('kind') ?? 'sedan', night = num('night', 0);
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = num('exp', night ? 1.6 : 0.85); document.body.append(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(num('fov', 32), innerWidth / innerHeight, 0.1, 3000);
configureWorld({ renderer, quality: 'high' }); setNight(night); if (num('wet', night)) setWetness(num('wet', 0.85), 0); if (num('snow', 0)) setSnowCover(num('snow', 1));

const big: Record<string, [number, number, number]> = { crane: [120, 14, 26], ship: [150, 14, 8], yard: [120, 24, 6], stack: [46, 9, 4], container: [15, 2.2, 1.3], stacker: [17, 3, 2.4], mast: [60, 6, 14], forklift: [5.5, 1.6, 1.1], launch: [12, 2.6, 0.8], yacht: [24, 4, 5], rowboat: [6, 1.8, 0.2], 'box-truck': [11, 1.9, 1.5], 'tipper-truck': [11, 1.9, 1.4], van: [8.5, 1.7, 1.2] };
const [dd, dh, dt] = big[kind] ?? [7.2, 1.45, 0.72];

async function main() {
  const sky = await loadSky((q.get('sky') as SkyKey) ?? (night ? 'night_clouds' : 'partly_cloudy'), { intensity: night ? 0.04 : 1 }); scene.environment = sky.environment; scene.environmentIntensity = num('env', night ? 0.08 : 0.8); scene.add(sky.dome);
  const sun = new THREE.DirectionalLight(night ? '#9db4d8' : sky.sunColor, night ? 0.09 : num('sun', 3.2)); const sd = sky.sunDirection.clone(); if (sd.y < 0.35) sd.setY(0.5).normalize(); sun.position.copy(sd).multiplyScalar(150); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); const s = Math.max(6, dd * 0.7); Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 400 }); sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.02; scene.add(sun);
  const water = ['launch', 'rowboat', 'yacht', 'ship'].includes(kind);
  const mat = water ? new THREE.MeshStandardMaterial({ color: '#16272b', roughness: 0.18 }) : await loadMaterial('concrete_floor');
  const uv = new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2); const a = uv.attributes.uv; for (let i = 0; i < 4; i++) a.setXY(i, a.getX(i) * 600, a.getY(i) * 600); const floor = new THREE.Mesh(uv, mat); floor.receiveShadow = true; if (kind !== 'yard') scene.add(floor);
  const parts: WorldPart[] = []; const add = <T extends WorldPart>(p: T, x = 0, y = 0, z = 0, r = 0): T => { p.object.position.set(x, y, z); p.object.rotation.y = r; scene.add(p.object); parts.push(p); return p; };
  const color = q.get('color') ?? undefined, seed = num('seed', 1);
  switch (kind) {
    case 'launch': case 'rowboat': case 'yacht': { const b = add(await veh.createBoat(kind, { color, lights: !!night, seed })); b.setSpeed(num('speed', 0)); break; }
    case 'container': add(await port.createContainer({ length: num('length', 20) === 40 ? 40 : 20, color: color ?? '#2d4c63', rust: num('rust', 0.4), open: num('open', 0), seed })); add(await port.createContainer({ length: 20, rust: 0.6, seed: seed + 5 }), 3.2, 0, -0.6); break;
    case 'stack': add(await port.createContainerStack({ rows: 7, bays: 4, tiers: [1, 5], seed })); break;
    case 'crane': { const c = add(await port.createGantryCrane({ lights: !!night, boomUp: num('boom', 0), cone: night ? 0.6 : 0, spot: !!night })); c.setTrolley(18); c.setHoist(16); c.setLoad('#7a2f22'); break; }
    case 'stacker': { const c = add(await port.createReachStacker({ load: q.get('load') ?? null, lights: !!night })); c.setBoom(num('raise', 0.4), num('extend', 0.3)); break; }
    case 'forklift': add(await port.createForklift({ lights: !!night })).setForks(num('forks', 0.3)); break;
    case 'mast': add(await port.createFloodMast({ on: night, spot: !!night, cone: 0.6, aim: [0, 14] })); break;
    case 'ship': add(await port.createShipHull({ lights: !!night })); break;
    case 'yard': { add(await port.createQuayEdge({ length: 240 }), 0, 0, 0); floor.scale.set(1, 1, 0.5); floor.position.z = -150.8; scene.add(floor); const w = new THREE.Mesh(new THREE.PlaneGeometry(1200, 600).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#16272b', roughness: 0.15 })); w.position.set(0, -3, 300); scene.add(w);
      const c = add(await port.createGantryCrane({ lights: !!night, spot: !!night, cone: night ? 0.5 : 0 }), 10, 0, -3.2); c.setTrolley(18); c.setHoist(24); c.setLoad('#7a2f22'); add(await port.createGantryCrane({ lights: !!night, boomUp: 1, seed: 2 }), 62, 0, -3.2); add(await port.createShipHull({ lights: !!night }), 20, -3, 17.5); add(await port.createContainerStack({ rows: 12, bays: 3, tiers: [1, 5], seed }), -10, 0, -62); add(await port.createReachStacker({ load: '#2d4c63', lights: !!night }), 14, 0, -36, 1.2); add(await port.createFloodMast({ on: night, spot: !!night, cone: 0.6, aim: [6, 14] }), -30, 0, -38); add(await port.createBollards({ points: [-40, -20, 0, 20, 40].map((x) => [x, -0.9]) })); add(await veh.createVehicle({ kind: 'sedan', seed: 3, headlights: !!night }), -14, 0, -16, 1.4); break; }
    default: { const v = add(await veh.createVehicle({ kind: kind as veh.VehicleKind, color, dirt: num('dirt', 0.25), headlights: !!night, interiorLight: !!num('interior', 0), spot: !!night, beams: night * 0.6, snow: num('ownsnow', 0), seed })); v.setDoor(num('door', 0)); v.steer(num('steer', 0)); v.drive(num('drive', 0)); if (q.has('brake')) v.setLights({ brake: 1, indicatorLeft: 1 }); }
  }
  const yaw = THREE.MathUtils.degToRad(num('yaw', 35)), d = num('dist', dd), t = new THREE.Vector3(num('tx', 0), num('ty', dt), num('tz', 0));
  const place = (yawR = yaw, dist = d, h = num('h', dh)) => { camera.position.set(t.x + Math.sin(yawR) * dist, h, t.z + Math.cos(yawR) * dist); camera.lookAt(t); };
  place(); const wind = new THREE.Vector3(1, 0, 0); let last = performance.now(), n = 0;
  const w = window as unknown as Record<string, unknown>; w.THREE = THREE; w.view = { scene, camera, renderer, parts, place, target: t };
  renderer.info.autoReset = false;
  renderer.setAnimationLoop((now) => { const dt2 = Math.min(0.05, (now - last) / 1000); last = now; updateWorld(dt2, now / 1000, camera, wind); renderer.info.reset(); renderer.render(scene, camera); if (++n === 4) { w.__ready = true; console.log('calls', renderer.info.render.calls, 'tris', renderer.info.render.triangles); } });
}
main().catch((e) => console.error(e));
