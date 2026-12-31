/**
 * Weapon test page. URL parameters:
 *   aim=0..1  phase=ready|recoil|bolt|reload|lowered  t=0..1 (freeze phaseT)  stance=stand|crouch|prone  mag=4..25  light=0..1 (0 = night)
 *   orbit=x,y,z,tx,ty,tz (inspect from a point in view space)
 *   el, wi (turret mils)  mirage=0..1  eye=x,y (sway in mrad)  rested=1  spotter=1  yaw, pitch (deg)  shot=seconds since shot (fires, then freezes)  hud=0
 * Keys: RMB aim · LMB fire · R reload · Z/C stance · wheel zoom · B spotter · N night · Q/E lean · arrows turrets
 */
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { PlayerState, RifleState, Stance, RiflePhase } from '../core/types';
import { createScopeOverlay, createSpotterOverlay, createWeaponView } from '../weapon';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.autoClear = false;
document.body.append(renderer.domElement);

const world = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 5000);
cam.rotation.order = 'YXZ';
const weapon = createWeaponView();
const scope = createScopeOverlay();
const spotter = createSpotterOverlay();
let night = num('light', 1) < 0.3;
const light = () => (night ? 0.08 : num('light', 1));

const pr = devicePixelRatio;
const W = () => Math.round(innerWidth * pr);
const H = () => Math.round(innerHeight * pr);
const target = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.SRGBColorSpace, samples: 4 } as THREE.RenderTargetOptions);
const zoomed = target(W(), H());
const wide = target(Math.round(W() / 4), Math.round(H() / 4));
/** renders tone-mapped, sRGB-encoded values to an 8-bit target, like the output of post-processing */
const encode = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: 'varying vec2 v; void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'varying vec2 v; uniform sampler2D t; void main(){gl_FragColor=texture2D(t,v);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}', depthTest: false });
void encode;

const player: PlayerState = {
  eye: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: (num('yaw', 0) * Math.PI) / 180, pitch: (num('pitch', 0) * Math.PI) / 180,
  stance: (q.get('stance') as Stance) ?? 'stand', stanceBlend: 0, lean: num('lean', 0), moving: num('moving', 0), aiming: false, aimBlend: num('aim', 0),
  magnification: num('mag', 10), scopedFov: 0.1, breath: 1, holdingBreath: false, winded: false, heartRate: 68, heartPhase: 0, breathPhase: 0,
  sway: { x: 0, y: 0 }, rested: q.get('rested') === '1', ranged: null, usingSpotter: q.get('spotter') === '1',
};
const stances = { stand: 0, crouch: 1, prone: 2 };
player.stanceBlend = stances[player.stance];
const rifle: RifleState = { phase: (q.get('phase') as RiflePhase) ?? 'ready', phaseT: num('t', 0), phaseDuration: 1.2, rounds: 5, magazineSize: 5, chambered: q.get('chambered') !== '0', reserve: 20, elevationMil: num('el', 0), windageMil: num('wi', 0), zeroRange: 100, shotsFired: 0, sinceShot: num('since', 99) };
const orbit = q.get('orbit')?.split(',').map(Number);
const frozen = q.has('t') || q.has('shot');
let aiming = player.aimBlend > 0.5;

/** targets at known sizes to check the reticle: 1 m wide boards at 500 m = 2 mil */
function backdrop(): void {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d8d3c4'; g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#222'; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2) g.fillRect(i * 256, j * 256, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  for (const x of [0, -6, 6]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: t, color: night ? '#1a1c20' : '#ffffff' }));
    m.position.set(x, 0, -500);
    world.add(m);
  }
}

async function init(): Promise<void> {
  const pm = new THREE.PMREMGenerator(renderer);
  const applyLight = (env: THREE.Texture, hdr: THREE.Texture) => {
    const k = night ? 0.035 : 1;
    world.background = hdr; world.backgroundIntensity = k;
    weapon.setEnvironment(env, k, new THREE.Vector3(-0.55, 0.62, 0.35), new THREE.Color(night ? '#9db8e0' : '#ffe8cc'), night ? 0.12 : 3.2);
  };
  const [hdr] = await Promise.all([new HDRLoader().loadAsync('/assets/weapon/dev/field_2k.hdr'), weapon.load()]);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const env = pm.fromEquirectangular(hdr).texture;
  applyLight(env, hdr);
  backdrop();
  addEventListener('keydown', (e) => { if (e.code === 'KeyN') { night = !night; applyLight(env, hdr); } });
}

addEventListener('contextmenu', (e) => e.preventDefault());
const start = (p: RiflePhase, d: number) => { rifle.phase = p; rifle.phaseT = 0; rifle.phaseDuration = d; };
const fire = () => { if (rifle.phase === 'ready') { weapon.fire(); rifle.sinceShot = 0; start('recoil', 0.45); } };
addEventListener('mousedown', (e) => { if (e.button === 2) aiming = !aiming; else fire(); });
addEventListener('mousemove', (e) => { const k = player.aimBlend > 0.5 ? 0.0002 : 0.002; player.yaw -= e.movementX * k; player.pitch -= e.movementY * k; });
addEventListener('wheel', (e) => { player.magnification = Math.min(25, Math.max(4, player.magnification * (e.deltaY < 0 ? 1.12 : 0.89))); });
addEventListener('keydown', (e) => {
  if (e.code === 'KeyR') start('reload', 3.2);
  if (e.code === 'KeyZ') player.stance = player.stance === 'prone' ? 'stand' : 'prone';
  if (e.code === 'KeyC') player.stance = player.stance === 'crouch' ? 'stand' : 'crouch';
  if (e.code === 'KeyB') player.usingSpotter = !player.usingSpotter;
  if (e.code === 'KeyQ') player.lean = player.lean ? 0 : -1;
  if (e.code === 'KeyE') player.lean = player.lean ? 0 : 1;
  if (e.code === 'ArrowUp') rifle.elevationMil += 0.1;
  if (e.code === 'ArrowDown') rifle.elevationMil -= 0.1;
  if (e.code === 'ArrowLeft') rifle.windageMil -= 0.1;
  if (e.code === 'ArrowRight') rifle.windageMil += 0.1;
});

let last = performance.now();
let time = 0;
function advance(dt: number): void {
  time += dt;
  player.breathPhase = (player.breathPhase + dt / 4.2) % 1;
  player.heartPhase = (player.heartPhase + (dt * player.heartRate) / 60) % 1;
  if (!frozen) {
    player.aimBlend += Math.sign((aiming ? 1 : 0) - player.aimBlend) * Math.min(Math.abs((aiming ? 1 : 0) - player.aimBlend), dt / 0.38) * (q.has('aim') ? 0 : 1);
    const st = stances[player.stance];
    player.stanceBlend += Math.sign(st - player.stanceBlend) * Math.min(Math.abs(st - player.stanceBlend), dt / 0.6);
    rifle.sinceShot += dt;
    if (rifle.phase !== 'ready' && rifle.phase !== 'lowered') {
      rifle.phaseT += dt / rifle.phaseDuration;
      if (rifle.phaseT >= 1) { if (rifle.phase === 'recoil') start('bolt', 1.25); else start('ready', 1); }
    }
  }
  const [ex, ey] = (q.get('eye') ?? '0,0').split(',').map(Number);
  player.sway.x = (ex ?? 0) / 1000;
  player.sway.y = (ey ?? 0) / 1000;
  player.scopedFov = player.usingSpotter ? (7.5 * Math.PI) / 180 : 2 * Math.atan(Math.tan((25 * Math.PI) / 180) / player.magnification);
  weapon.update(dt, player, rifle);
}

const wind = new THREE.Vector3(num('wind', 3), 0, 0);
function draw(): void {
  cam.rotation.set(player.pitch, player.yaw, 0);
  const scoped = player.usingSpotter || player.aimBlend > 0.85;
  if (scoped) {
    cam.fov = (player.scopedFov * 180) / Math.PI; cam.updateProjectionMatrix();
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(world, cam);
    grab.copy(zoomed);
    cam.fov = 60; cam.updateProjectionMatrix();
    renderer.clear(); renderer.render(world, cam);
    grab.copy(wide);
  }
  cam.fov = 60; cam.updateProjectionMatrix();
  renderer.setRenderTarget(null); renderer.clear(); renderer.render(world, cam); renderer.clearDepth();
  if (orbit) { const m = weapon.camera; m.position.set(orbit[0]!, orbit[1]!, orbit[2]!); m.lookAt(orbit[3]!, orbit[4]!, orbit[5]!); m.updateMatrixWorld(); }
  if (!player.usingSpotter) renderer.render(weapon.scene, weapon.camera);
  if (scoped) (player.usingSpotter ? spotter : scope).render(renderer, { sceneTexture: grab.tex(zoomed), peripheryTexture: grab.tex(wide), target: null, width: W(), height: H(), time, player, rifle, mirage: num('mirage', 0.25), wind, light: light() });
}
/** copies the tone-mapped canvas into textures */
const grab = (() => {
  const texs = new Map<THREE.WebGLRenderTarget, THREE.FramebufferTexture>();
  const get = (t: THREE.WebGLRenderTarget) => {
    let x = texs.get(t);
    if (!x) { x = new THREE.FramebufferTexture(W(), H()); x.minFilter = x.magFilter = THREE.LinearFilter; texs.set(t, x); }
    return x;
  };
  return { copy: (t: THREE.WebGLRenderTarget) => renderer.copyFramebufferToTexture(get(t)), tex: get };
})();

if (q.get('hud') !== '0') document.getElementById('h')!.textContent = 'RMB aim · LMB fire · wheel zoom · R reload · Z prone · C crouch · Q/E lean · B spotter · N night · arrows turrets';
const w = window as unknown as Record<string, unknown>;
w.__weapon = { weapon, player, rifle, advance, draw, THREE };
await init();
for (let i = 0; i < 120; i++) advance(1 / 60);
if (q.has('shot')) {
  weapon.fire(); rifle.sinceShot = 0;
  const end = num('shot', 0.02);
  for (let s = 0; s < end; s += 0.004) { rifle.sinceShot += 0.004; advance(0.004); }
}
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!q.has('shot')) advance(dt);
  draw();
});
setTimeout(() => (w.__ready = true), 400);
