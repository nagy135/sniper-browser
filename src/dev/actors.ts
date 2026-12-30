/**
 * Actor test bench: /dev-actors.html
 * ?only=key,key  characters · ?clips=walk,phone  one actor per clip · ?clip=walk  clip for all · ?acc=hat,glasses · ?prop=phone · ?tint=%23aa8866 · ?cam=x,y,z,tx,ty,tz,fov · ?still  freeze time · ?caps  capsules
 * window.dev: { system, play(clip), kill(id?, zone?), alarm(), cam(x,y,z,tx,ty,tz,fov), caps(on), run(seconds) }
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CHARACTER_KEYS, CLIPS, createActorSystem } from '../actors';
import type { ActorImpl } from '../actors/actor';
import type { ActorHit, ActorRole, ActorStep, BodyZone } from '../core/types';

const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(devicePixelRatio); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.25; document.body.prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color('#8f9aa3');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture; scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight('#fff0dc', 3.2); sun.position.set(6, 9, 8); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 8, bottom: -8, near: 1, far: 40 }); sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.015; scene.add(sun);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#77746d', roughness: 0.95 })); floor.receiveShadow = true; scene.add(floor, new THREE.GridHelper(40, 40, '#555', '#666'));
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 2000); const controls = new OrbitControls(camera, renderer.domElement);
const cam = (x: number, y: number, z: number, tx: number, ty: number, tz: number, fov = 32) => { camera.position.set(x, y, z); controls.target.set(tx, ty, tz); camera.fov = fov; camera.updateProjectionMatrix(); controls.update(); };

const system = createActorSystem(); scene.add(system.root);
const clipList = q.get('clips')?.split(','); const keys = (clipList ? clipList.map((_, i) => { const o = (q.get('only') ?? 'suit-navy').split(','); return o[i % o.length]; }) : q.get('only')?.split(',') ?? CHARACTER_KEYS).filter(Boolean); const list = (k: string) => q.get(k)?.split(',').filter(Boolean); const per = +(q.get('per') ?? 13);
const loaded = await Promise.allSettled(keys.map((model, i) => {
  const x = ((i % per) - (Math.min(per, keys.length) - 1) / 2) * 1.0, z = -Math.floor(i / per) * 2.2; const clip = clipList?.[i] ?? q.get('clip') ?? ''; const loco = /^(walk|run)/.test(clip); const speed = { 'walk-slow': 0.9, 'walk-brisk': 1.8, run: 3.3, 'run-panic': 4.6 }[clip] ?? 1.35;
  const script: ActorStep[] = loco ? [{ do: 'walk', to: [x, z + 40], speed }] : clip ? [{ do: 'play', clip, seconds: 1e6 }] : [];
  return system.spawn({ id: `${model}#${i}`, model, role: (q.get('role') ?? 'civilian') as ActorRole, position: [x, 0, loco ? z - 1.35 : z], face: 180, script, accessories: list('acc'), prop: q.get('prop') ?? undefined, tint: q.get('tint') ?? undefined });
}));
loaded.forEach((r, i) => r.status === 'rejected' && console.warn('not loaded', keys[i], String(r.reason)));

const debug = new THREE.Group(); debug.visible = q.has('caps'); scene.add(debug);
const zoneColour: Record<BodyZone, string> = { head: '#f33', neck: '#f93', chest: '#fd3', abdomen: '#7d4', pelvis: '#3cc', arm: '#48f', leg: '#a5f' };
const drawCaps = () => { debug.clear(); for (const a of system.all() as ActorImpl[]) { a.fresh(); for (const c of a.capsules) { const m = new THREE.Mesh(new THREE.CapsuleGeometry(c.r, c.a.distanceTo(c.b), 6, 12), new THREE.MeshBasicMaterial({ color: zoneColour[c.zone], wireframe: true, transparent: true, opacity: 0.5 })); m.position.addVectors(c.a, c.b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.b.clone().sub(c.a).normalize()); debug.add(m); } } };
const step = (dt: number) => system.update(dt, camera);
const dev = {
  system, camera, scene, cam, renderer, createActorSystem,
  play(clip: string) { for (const a of system.all()) a.setScript([{ do: 'play', clip, seconds: 1e6 }]); },
  /** Shoot from the camera side at a zone */
  kill(index = 0, zone: BodyZone = 'chest', dir: [number, number, number] = [0, -0.1, -1], power = 2.2) {
    const a = system.all()[index]; const p = a.zonePosition(zone, new THREE.Vector3()), d = new THREE.Vector3(...dir).normalize(); const from = p.clone().addScaledVector(d, -900); const hit = system.raycast(from, p.clone().addScaledVector(d, 2)) as ActorHit; a.kill(hit ?? { actorId: a.id, role: a.spec.role, zone, point: p, normal: d, distance: 0 }, d.multiplyScalar(power)); return hit && { zone: hit.zone, distance: hit.distance };
  },
  alarm(x = 0, z = 60) { system.all().forEach((a) => a.alarm(new THREE.Vector3(x, 2, z))); },
  caps(on = true) { debug.visible = on; },
  run(seconds: number, fps = 60) { for (let t = 0; t < seconds; t += 1 / fps) step(1 / fps); return system.all().map((a) => [a.id, ...a.position.toArray().map((v) => +v.toFixed(2))].join(' ')).slice(0, 4); },
};
Object.assign(window, { dev });
const c = q.get('cam')?.split(',').map(Number); if (c) cam(c[0], c[1], c[2], c[3], c[4], c[5], c[6]); else cam(0, 1.5, Math.min(per, keys.length) * 1.0 + 3.5, 0, 0.95, -1, 32);

const ui = document.getElementById('ui')!; const pick = (label: string, opts: string[], fn: (v: string) => void) => { const s = document.createElement('select'); s.innerHTML = [`<option value="">${label}</option>`, ...opts.map((o) => `<option>${o}</option>`)].join(''); s.onchange = () => s.value && fn(s.value); ui.append(s); };
const button = (label: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; ui.append(b); };
if (!q.has('noui')) { pick('clip', Object.keys(CLIPS), dev.play); pick('character', CHARACTER_KEYS, (k) => { q.set('only', k); location.search = q.toString(); }); pick('kill', ['head', 'chest', 'abdomen', 'arm', 'leg'], (z) => system.all().forEach((a, i) => a.alive && dev.kill(i, z as BodyZone))); button('alarm', () => dev.alarm()); button('capsules', () => dev.caps(!debug.visible)); }
dev.run(+(q.get('t') ?? 1));
const clock = new THREE.Timer(); const still = q.has('still');
renderer.setAnimationLoop(() => { clock.update(); if (!still) step(Math.min(0.05, clock.getDelta())); if (debug.visible) drawCaps(); renderer.render(scene, camera); });
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
(window as unknown as { __ready: boolean }).__ready = true;
