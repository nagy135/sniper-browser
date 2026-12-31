/**
 * First-person rifle. The weapon scene has its origin at the eye and world-aligned axes; `rig` carries the view rotation,
 * so image-based light and sun match the world. Rifle space: origin on the bore axis above the trigger group, -Z muzzle, +X right.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { PlayerState, Quality, RifleState, WeaponView } from '../core/types';
import { Arm, lerpFingers, poseBasis, type FingerPose, type HandPose } from './arms';
import { Effects } from './effects';

const BASE = `${import.meta.env.BASE_URL}assets/weapon/`;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Fast start, soft landing: hand-driven metal */
const snap = (a: number, b: number, x: number) => 1 - (1 - clamp((x - a) / (b - a))) ** 3;
const push = (a: number, b: number, x: number) => clamp((x - a) / (b - a)) ** 2;

const FOV = 50;
const MUZZLE = v3(0, 0, -0.904);
const PORT = v3(0.014, 0.006, -0.03);
const KNOB = v3(0.0558, -0.0323, 0.0922);
const SCOPE_Y = 0.072;
const OCULAR_Z = 0.139;
const BOLT_TRAVEL = 0.098;
const BOLT_LIFT = 66 * (Math.PI / 180);

const F = {
  trigger: { index: [18, 30, 18, 4], middle: [62, 78, 40], ring: [66, 80, 42], little: [68, 78, 40], thumb: [10, -6, 12, 8] } as FingerPose,
  squeeze: { index: [24, 46, 26, 3], middle: [63, 79, 41], ring: [67, 81, 43], little: [69, 79, 41], thumb: [10, -6, 12, 8] } as FingerPose,
  knob: { index: [44, 48, 22, 2], middle: [48, 54, 26], ring: [52, 60, 30], little: [54, 62, 30], thumb: [30, 4, 18, 16] } as FingerPose,
  open: { index: [16, 18, 10, 4], middle: [18, 20, 12], ring: [20, 24, 14], little: [22, 26, 14, -4], thumb: [6, -6, 6, 4] } as FingerPose,
  fore: { index: [46, 44, 22, 3], middle: [48, 46, 24], ring: [50, 46, 24], little: [52, 46, 24, -3], thumb: [18, -18, 6, 4] } as FingerPose,
  mag: { index: [52, 46, 26, 2], middle: [54, 50, 28], ring: [56, 52, 28], little: [58, 52, 28], thumb: [24, 2, 10, 8] } as FingerPose,
};
const HAND: Record<'grip' | 'knob' | 'fore' | 'mag', HandPose> = {
  grip: { palm: v3(0.034, -0.066, 0.094), dir: v3(-0.22, 0.02, -1), normal: v3(-1, -0.05, 0.2), fingers: F.trigger },
  knob: { palm: v3(0.034, 0.004, 0.006), dir: v3(-0.62, 0.42, -0.66), normal: v3(-0.68, -0.52, 0.30), fingers: F.knob },
  fore: { palm: v3(0.010, -0.047, -0.285), dir: v3(0.70, 0.06, -0.71), normal: v3(0.05, 1, 0.05), fingers: F.fore },
  mag: { palm: v3(-0.012, -0.112, -0.088), dir: v3(0.52, 0.22, -0.82), normal: v3(0.82, 0.05, 0.55), fingers: F.mag },
};

interface Pose { p: THREE.Vector3; r: THREE.Euler }
const POSE: Record<'stand' | 'crouch' | 'prone' | 'aim' | 'low' | 'bolt' | 'reload', Pose> = {
  stand: { p: v3(0.108, -0.168, -0.420), r: new THREE.Euler(0.020, 0.060, 0.030) },
  crouch: { p: v3(0.100, -0.160, -0.405), r: new THREE.Euler(0.014, 0.052, 0.026) },
  prone: { p: v3(0.080, -0.146, -0.385), r: new THREE.Euler(0.0, 0.032, 0.0) },
  aim: { p: v3(0, -SCOPE_Y, -OCULAR_Z - 0.052), r: new THREE.Euler(0, 0, 0) },
  low: { p: v3(0.050, -0.190, -0.360), r: new THREE.Euler(-0.20, 0.46, 0.20) },
  bolt: { p: v3(-0.062, 0.030, -0.060), r: new THREE.Euler(0.050, 0.150, 0.360) },
  reload: { p: v3(-0.045, 0.105, -0.075), r: new THREE.Euler(0.24, -0.16, -0.58) },
};

class Spring {
  x = 0;
  v = 0;
  constructor(private readonly k: number, private readonly c: number) {}
  update(target: number, dt: number): number {
    const n = Math.max(1, Math.ceil(dt / 0.006));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

function texture(name: string, srgb: boolean): Promise<THREE.Texture> {
  return new THREE.TextureLoader().loadAsync(BASE + name).then((t) => {
    t.flipY = false;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  });
}

/** Turret scale: numerals and ticks printed around a drum */
function drumTexture(count: number, sub: number, numbers: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.font = '600 62px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  const w = c.width / count;
  for (let i = 0; i < count; i++) {
    for (let s = 0; s < sub; s++) {
      const h = s === 0 ? 46 : s === sub / 2 ? 34 : 22;
      g.fillRect((i + s / sub) * w - (s ? 2 : 3), 128 - h, s ? 4 : 6, h);
    }
    if (numbers) for (const o of i === 0 ? [0, c.width] : [i * w]) g.fillText(String(i), o, 66);
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

const LENS_FRAG = /* glsl */ `
varying vec3 vN, vV; varying vec2 vP; uniform float uOpen; uniform vec3 uSky, uGround;
void main() {
  vec3 n = normalize(vN), v = normalize(vV);
  // exit pupil: a small bright disc that swims with the view angle and fills the ocular when the eye is behind it
  vec2 off = (v.xy / max(v.z, 0.05)) * mix(3.2, 0.6, uOpen);
  float r = length(vP - off * 0.9), rad = mix(0.20, 1.25, uOpen);
  float pupil = smoothstep(rad, rad * mix(0.72, 0.80, uOpen), r);
  vec3 img = mix(uGround, uSky, smoothstep(-0.25, 0.25, (vP.y - off.y) / rad));
  float inner = smoothstep(1.0, 0.86, length(vP));
  vec3 c = img * pupil * inner * 0.8;
  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
  float refl = smoothstep(0.35, 0.0, abs(length(vP - vec2(-0.25, 0.42)) - 0.42)) * (1.0 - uOpen);
  refl *= smoothstep(-0.1, 0.55, vP.y - vP.x * 0.6);
  c += uSky * (0.010 + 0.45 * fres) * vec3(0.55, 0.9, 0.75) + uSky * refl * vec3(0.030, 0.036, 0.046);
  gl_FragColor = vec4(clamp(c, 0.0, 64.0), 1.0);
}`;
const LENS_VERT = /* glsl */ `
varying vec3 vN, vV; varying vec2 vP;
void main() { vP = position.xy / 0.0191; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;

class Weapon implements WeaponView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.008, 12);
  private readonly rig = new THREE.Group();
  private readonly rifle = new THREE.Group();
  private readonly armsRoot = new THREE.Group();
  private readonly fx = new Effects();
  private readonly sun = new THREE.DirectionalLight('#ffffff', 3);
  private readonly fill = new THREE.HemisphereLight('#f1eee6', '#a89a80', 0.5);
  /** 1 = bright day, small at dusk and night so that black stays black */
  private readonly lift = { value: 1 };
  private readonly sunDir = v3(-0.4, 0.8, 0.3).normalize();
  private readonly parts = new Map<string, THREE.Object3D>();
  private readonly partHome = new Map<string, THREE.Vector3>();
  private armL: Arm | null = null;
  private armR: Arm | null = null;
  private lens: THREE.ShaderMaterial | null = null;
  private cartridge: THREE.Object3D | null = null;
  private loading: Promise<void> | null = null;
  private time = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private lastStance = 0;
  private first = true;
  private readonly lagX = new Spring(120, 15);
  private readonly lagY = new Spring(120, 15);
  private readonly kickZ = new Spring(260, 19);
  private readonly kickPitch = new Spring(210, 17);
  private readonly kickRoll = new Spring(180, 14);
  private readonly dip = new Spring(70, 13);
  private readonly lower = new Spring(60, 14);
  private readonly bipod = new Spring(55, 11);
  private readonly walk = new Spring(40, 12);
  private walkPhase = 0;
  private ejected = false;
  private prone = 0;
  private boltDuringReload = false;
  private lastPhase = 'ready';
  private readonly dust = new THREE.Color(0.66, 0.58, 0.46);
  private quality: Quality = 'high';

  constructor() {
    this.scene.add(this.rig, this.fx.group, this.sun, this.sun.target, this.fill);
    this.rig.add(this.rifle, this.armsRoot);
    this.armsRoot.userData.armRoot = true;
    this.fx.haze.scale.set(0.42, 0.13, 1);
    this.fx.haze.position.set(0, 0.075, -0.70);
    this.fx.haze.rotation.y = Math.PI / 2;
    this.rifle.add(this.fx.haze);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.camera.left = s.camera.bottom = -0.55;
    s.camera.right = s.camera.top = 0.55;
    s.camera.near = 0.2;
    s.camera.far = 3.4;
    s.bias = -0.0004;
    s.normalBias = 0.0012;
    s.radius = 2.5;
    s.mapSize.set(2048, 2048);
    this.camera.rotation.order = this.rig.rotation.order = 'YXZ';
  }

  load(): Promise<void> {
    this.loading ??= this.doLoad();
    return this.loading;
  }

  private async doLoad(): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [rifle, arms, rc, ro, rn, ac, ao, an, dl, dc] = await Promise.all([
      loader.loadAsync(`${BASE}rifle.glb`), loader.loadAsync(`${BASE}arms.glb`),
      texture('rifle_color.webp', true), texture('rifle_orm.webp', false), texture('rifle_normal.webp', false),
      texture('arms_color.webp', true), texture('arms_orm.webp', false), texture('arms_normal.webp', false),
      texture('detail_leather.webp', false), texture('detail_cloth.webp', false),
    ]);
    const metal = new THREE.MeshStandardMaterial({ map: rc, roughnessMap: ro, metalnessMap: ro, aoMap: ro, normalMap: rn, roughness: 1, metalness: 1 });
    // worn coatings are never as black as the baked base colour
    metal.onBeforeCompile = (sh) => {
      sh.uniforms.uLift = this.lift;
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = diffuseColor.rgb * 1.12 + vec3(0.020, 0.0205, 0.0215) * uLift;')
        .replace('#include <common>', '#include <common>\nuniform float uLift;');
    };
    for (const node of [...rifle.scene.children]) {
      node.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.material = metal;
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
      });
      if (node.name === 'casing') {
        const mesh = (node as THREE.Mesh).isMesh ? (node as THREE.Mesh) : (node.children[0] as THREE.Mesh);
        this.fx.setBrass(mesh);
        continue;
      }
      if (node.name === 'cartridge') {
        this.cartridge = node;
        node.visible = false;
      }
      this.parts.set(node.name, node);
      this.partHome.set(node.name, node.position.clone());
      this.rifle.add(node);
    }
    this.addScopeDetails();
    this.addArms(arms.scene, ac, ao, an, dl, dc);
  }

  private addScopeDetails(): void {
    const ink = (t: THREE.Texture) => new THREE.MeshStandardMaterial({ map: t, color: '#c9ccc6', transparent: true, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
    const drum = (part: string, r: number, h: number, count: number, sub: number, place: (m: THREE.Mesh) => void) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 96, 1, true), ink(drumTexture(count, sub, true)));
      m.receiveShadow = true;
      place(m);
      this.parts.get(part)?.add(m);
    };
    drum('turret_elev', 0.01592, 0.0062, 10, 10, (m) => m.position.set(0, 0.02975, 0));
    drum('turret_wind', 0.01362, 0.0046, 10, 10, (m) => { m.rotation.z = -Math.PI / 2; m.position.set(0.0288, 0, 0); });
    drum('turret_focus', 0.01562, 0.0042, 10, 2, (m) => { m.rotation.z = Math.PI / 2; m.position.set(-0.0288, 0, 0); });
    this.lens = new THREE.ShaderMaterial({ vertexShader: LENS_VERT, fragmentShader: LENS_FRAG, toneMapped: false, uniforms: { uOpen: { value: 0 }, uSky: { value: new THREE.Color(0.5, 0.55, 0.6) }, uGround: { value: new THREE.Color(0.2, 0.2, 0.15) } } });
    const rear = new THREE.Mesh(new THREE.CircleGeometry(0.0191, 64), this.lens);
    rear.position.set(0, SCOPE_Y, 0.1335);
    const front = new THREE.Mesh(new THREE.CircleGeometry(0.0284, 64), new THREE.MeshPhysicalMaterial({ color: '#05060a', roughness: 0.03, metalness: 0, clearcoat: 1, iridescence: 1, iridescenceIOR: 1.7 }));
    front.position.set(0, SCOPE_Y, -0.236);
    front.rotation.y = Math.PI;
    this.rifle.add(rear, front);
  }

  private addArms(root: THREE.Object3D, map: THREE.Texture, orm: THREE.Texture, normal: THREE.Texture, leather: THREE.Texture, cloth: THREE.Texture): void {
    const mat = new THREE.MeshStandardMaterial({ map, normalMap: normal, roughnessMap: orm, aoMap: orm, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.25, 1.25) });
    mat.onBeforeCompile = (s) => {
      s.uniforms.tLeather = { value: leather };
      s.uniforms.tCloth = { value: cloth };
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tLeather, tCloth;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = diffuseColor.rgb * 1.12 + 0.018 * texture2D(roughnessMap, vRoughnessMapUv).b;')
        .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', `
          float gloveMask = texture2D(roughnessMap, vRoughnessMapUv).b;
          vec2 dUv = vNormalMapUv * vec2(1.0, 0.78);
          vec2 dn = mix(texture2D(tCloth, dUv * 210.0).xy * 1.25, texture2D(tLeather, dUv * 16.0).xy * 1.5, gloveMask) - mix(0.625, 0.75, gloveMask);
          mapN.xy *= normalScale; mapN.xy += dn * mix(0.30, 0.9, gloveMask);`));
    };
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.material = mat;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
    });
    this.armsRoot.add(root);
    // rest transforms must be read relative to armsRoot
    this.armsRoot.removeFromParent();
    this.armR = new Arm(root, 'R');
    this.armL = new Arm(root, 'L');
    this.rig.add(this.armsRoot);
    this.armR.shoulder.set(0.215, -0.275, 0.10);
    this.armR.pole.set(0.75, -0.75, 0.25);
    this.armL.shoulder.set(-0.200, -0.300, 0.02);
    this.armL.pole.set(-0.55, -0.9, 0.1);
  }

  setEnvironment(env: THREE.Texture | null, intensity: number, sunDir: THREE.Vector3, sunColor: THREE.Color, sunIntensity: number): void {
    this.scene.environment = env;
    // the rifle is held in the open: a little more sky than the world gets, so dark metal keeps its edges,
    // and at night the hands never vanish completely.
    // By day bright ground bounces light into the shaded side that faces the player.
    const day = clamp(sunIntensity / 3) * step(0.15, 0.5, this.sunDir.y);
    this.lift.value = lerp(0.15, 1, day);
    this.scene.environmentIntensity = Math.max(0.095, intensity * lerp(1.65, 1.3, clamp(intensity)) * (1 + 0.5 * day));
    this.fill.intensity = intensity * 0.12 + Math.min(sunIntensity, 3.2) * lerp(0.07, 0.5, day);
    this.sunDir.copy(sunDir).normalize();
    this.sun.color.copy(sunColor);
    this.sun.intensity = sunIntensity;
    const up = clamp(this.sunDir.y * 1.5 + 0.2);
    const amb = this.fx.ambient;
    amb.setRGB(0.42, 0.46, 0.52).multiplyScalar(intensity);
    amb.r += sunColor.r * sunIntensity * 0.13 * up;
    amb.g += sunColor.g * sunIntensity * 0.13 * up;
    amb.b += sunColor.b * sunIntensity * 0.13 * up;
    this.syncLens();
  }

  private syncLens(): void {
    if (!this.lens) return;
    (this.lens.uniforms.uSky!.value as THREE.Color).copy(this.fx.ambient).multiply(new THREE.Color(0.80, 0.95, 1.12));
    (this.lens.uniforms.uGround!.value as THREE.Color).copy(this.fx.ambient).multiply(new THREE.Color(0.34, 0.33, 0.24));
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const size = q === 'low' ? 512 : q === 'medium' ? 1024 : 2048;
    this.sun.castShadow = q !== 'low';
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.fx.density = q === 'low' ? 0.4 : q === 'medium' ? 0.7 : 1;
  }

  fire(): void {
    const calm = this.prone * 0.45;
    this.kickZ.v += 2.5 * (1 - calm * 0.5);
    this.kickPitch.v += 1.75 * (1 - calm);
    this.kickRoll.v += (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 0.5) * (1 - calm);
    this.rig.updateMatrixWorld(true);
    const m = this.rifle.localToWorld(MUZZLE.clone());
    const f = v3(0, 0, -1).transformDirection(this.rifle.matrixWorld);
    this.fx.shot(m, f, this.prone > 0.6, this.dust);
  }

  muzzleWorld(viewCamera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    out.copy(MUZZLE).applyMatrix4(this.rifle.matrix);
    const c = viewCamera as THREE.PerspectiveCamera;
    if (c.isPerspectiveCamera && c.fov > 20) {
      // the viewmodel has its own lens; keep the point under the drawn muzzle
      const k = Math.tan((c.fov * Math.PI) / 360) / Math.tan((this.camera.fov * Math.PI) / 360);
      out.x *= k;
      out.y *= k;
    }
    return viewCamera.localToWorld(out);
  }

  /** Bolt stroke for normalised time: returns lift, travel and the hand's blend from grip to knob */
  private stroke(t: number): { lift: number; travel: number; hand: number } {
    const lift = snap(0.17, 0.29, t) - push(0.70, 0.80, t);
    const travel = snap(0.29, 0.45, t) - step(0.50, 0.70, t);
    const hand = step(0.0, 0.16, t) - step(0.81, 1.0, t);
    return { lift: clamp(lift), travel: clamp(travel), hand: clamp(hand) };
  }

  update(dtRaw: number, player: PlayerState, state: RifleState): void {
    const dt = Math.min(dtRaw, 0.1);
    this.time += dt;
    if (typeof window !== 'undefined') {
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      if (Math.abs(aspect - this.camera.aspect) > 1e-4) {
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();
      }
    }
    if (this.first) {
      this.first = false;
      this.lastYaw = player.yaw;
      this.lastPitch = player.pitch;
      this.lastStance = player.stanceBlend;
    }
    const aim = clamp(player.aimBlend);
    const hip = 1 - aim;
    const t = clamp(state.phaseT);
    this.prone = clamp(player.stanceBlend - 1);
    if (state.phase !== this.lastPhase) {
      this.ejected = false;
      this.boltDuringReload = state.phase === 'reload' && !state.chambered;
      this.lastPhase = state.phase;
    }

    // --- body motion
    let dYaw = player.yaw - this.lastYaw;
    dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
    const inv = dt > 1e-4 ? 1 / dt : 0;
    const lagX = this.lagX.update(clamp(dYaw * inv * 0.022, -0.075, 0.075), dt);
    const lagY = this.lagY.update(clamp((player.pitch - this.lastPitch) * inv * 0.022, -0.06, 0.06), dt);
    const dip = this.dip.update(clamp((player.stanceBlend - this.lastStance) * inv * 0.05, -0.09, 0.09), dt);
    this.lastYaw = player.yaw;
    this.lastPitch = player.pitch;
    this.lastStance = player.stanceBlend;
    const lowTarget = state.phase === 'lowered' ? 1 : player.usingSpotter ? 1.5 : player.moving * (player.stanceBlend > 1.5 ? 0.35 : 0.55) * hip;
    const low = this.lower.update(lowTarget, dt);
    const move = this.walk.update(player.moving, dt);
    this.walkPhase += dt * (player.stanceBlend > 1.5 ? 5 : player.stanceBlend > 0.5 ? 7 : 8.6) * clamp(move * 2);
    const kz = this.kickZ.update(0, dt);
    const kp = this.kickPitch.update(0, dt);
    const kr = this.kickRoll.update(0, dt);
    const breath = Math.sin(player.breathPhase * Math.PI * 2) * (player.holdingBreath ? 0.12 : player.winded ? 1.9 : 1);
    const beat = Math.exp(-player.heartPhase * 7) * Math.sin(Math.min(1, player.heartPhase * 9) * Math.PI) * clamp((player.heartRate - 45) / 70, 0.2, 1.4);
    const still = 1 - 0.6 * (player.rested ? 1 : this.prone);

    // --- rifle pose
    const s = player.stanceBlend;
    const p = POSE.stand.p.clone().lerp(POSE.crouch.p, clamp(s)).lerp(POSE.prone.p, this.prone);
    const r = v3(lerp(lerp(POSE.stand.r.x, POSE.crouch.r.x, clamp(s)), POSE.prone.r.x, this.prone), lerp(lerp(POSE.stand.r.y, POSE.crouch.r.y, clamp(s)), POSE.prone.r.y, this.prone), lerp(lerp(POSE.stand.r.z, POSE.crouch.r.z, clamp(s)), POSE.prone.r.z, this.prone));
    const add = (q: Pose, w: number) => {
      p.addScaledVector(q.p, w);
      r.x += q.r.x * w;
      r.y += q.r.y * w;
      r.z += q.r.z * w;
    };
    p.lerp(POSE.low.p, clamp(low, 0, 1.6));
    r.lerp(v3(POSE.low.r.x, POSE.low.r.y, POSE.low.r.z), clamp(low, 0, 1.6));
    // the scope swings up on an arc instead of sliding straight in
    const e = step(0, 0.86, aim); // fully behind the glass when the overlay takes over
    p.lerp(POSE.aim.p, e);
    r.multiplyScalar(1 - e);
    p.y -= Math.sin(e * Math.PI) * 0.010;
    p.z += Math.sin(e * Math.PI) * 0.014;
    r.z += Math.sin(e * Math.PI) * 0.045;

    let lift = 0;
    let travel = 0;
    let toKnob = 0;
    let toMag = 0;
    let magDrop = 0;
    let magOut = false;
    if (state.phase === 'bolt') {
      ({ lift, travel, hand: toKnob } = this.stroke(t));
      const w = step(0, 0.2, t) - step(0.78, 1, t);
      add(POSE.bolt, w * lerp(1, 0.25, e));
      r.z += (lift * 0.03 - (1 - lift) * 0) * w;
      p.z += travel * 0.010;
      r.x += travel * 0.012;
      if (!this.ejected && t > 0.42) {
        this.ejected = true;
        this.ejectCasing();
      }
    } else if (state.phase === 'reload') {
      const magPart = this.boltDuringReload ? 0.72 : 1;
      const u = clamp(t / magPart);
      const w = step(0, 0.16, u) - step(0.82, 1, u);
      add(POSE.reload, w);
      toMag = step(0.02, 0.17, u) - step(0.84, 1, u);
      magDrop = push(0.20, 0.38, u) - snap(0.50, 0.72, u);
      magOut = u > 0.36 && u < 0.52;
      const seat = Math.exp(-(((u - 0.735) / 0.022) ** 2));
      p.y += seat * 0.007;
      r.x += seat * 0.012;
      const tug = Math.exp(-(((u - 0.215) / 0.02) ** 2));
      p.y -= tug * 0.005;
      if (this.boltDuringReload && t > magPart) ({ lift, travel, hand: toKnob } = this.stroke((t - magPart) / (1 - magPart)));
    }
    const magSwap = magOut ? 1 : 0;

    // --- layers on top
    const bob = move * hip;
    p.x += Math.cos(this.walkPhase * 0.5) * 0.010 * bob;
    p.y += -Math.abs(Math.sin(this.walkPhase * 0.5)) * 0.012 * bob + 0.004 * bob;
    r.z += Math.cos(this.walkPhase * 0.5) * 0.020 * bob;
    const micro = lerp(1, 0.22, e) * still;
    p.y += breath * 0.0021 * micro + beat * 0.0005 * micro;
    r.x += (breath * 0.0032 + beat * 0.0016) * micro;
    r.y += Math.sin(this.time * 0.71) * 0.0016 * micro;
    p.x += Math.sin(this.time * 0.53 + 1.3) * 0.0008 * micro;
    const lagW = lerp(1, 0.28, e);
    r.y -= lagX * lagW;
    r.x -= lagY * lagW;
    r.z += lagX * 0.7 * lagW;
    p.x += lagX * 0.16 * lagW;
    p.y -= lagY * 0.14 * lagW;
    p.y -= dip * 0.5;
    r.x -= dip * 0.6;
    r.z -= player.lean * 0.05 * hip;
    p.x += player.lean * 0.008 * hip;
    const kickW = lerp(1, 0.55, e);
    p.z += kz * kickW * 0.72;
    p.y += kp * 0.10 * kickW;
    r.x += kp * kickW;
    r.z += kr * kickW * 0.6;
    r.y += kr * kickW * 0.12;
    this.rifle.position.copy(p);
    this.rifle.rotation.set(r.x, r.y, r.z, 'YXZ');
    this.rifle.updateMatrix();

    this.rig.rotation.set(player.pitch, player.yaw, 0);
    this.camera.rotation.set(player.pitch, player.yaw, 0);
    this.rig.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    this.sun.target.position.set(0, -0.08, -0.34).applyQuaternion(this.rig.quaternion);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 1.8);

    // --- moving parts
    const bolt = this.parts.get('bolt');
    if (bolt) {
      bolt.rotation.z = lift * BOLT_LIFT;
      bolt.position.z = travel * BOLT_TRAVEL;
    }
    const mag = this.parts.get('mag');
    if (mag) {
      const home = this.partHome.get('mag')!;
      mag.position.set(home.x - magDrop * 0.07, home.y - magDrop * 0.34, home.z + magDrop * 0.13);
      mag.rotation.set(-magDrop * 0.55, 0, -magDrop * 0.35);
      mag.visible = !magSwap;
    }
    const recoil = state.phase === 'recoil' ? 1 - step(0.25, 0.8, t) : 0;
    const squeeze = Math.max(recoil, state.sinceShot < 0.18 ? 1 : 0);
    const trigger = this.parts.get('trigger');
    if (trigger) trigger.rotation.x = -squeeze * 0.16;
    const spin = (name: string, axis: 'x' | 'y' | 'z', a: number) => {
      const o = this.parts.get(name);
      if (o) o.rotation[axis] += (a - o.rotation[axis]) * Math.min(1, dt * 26);
    };
    spin('turret_elev', 'y', -state.elevationMil * (Math.PI / 5));
    spin('turret_wind', 'x', state.windageMil * (Math.PI / 5));
    spin('mag_ring', 'z', -(Math.log2(Math.max(1, player.magnification)) - 2) * 0.62);
    const deploy = this.bipod.update(player.rested || this.prone > 0.4 ? 1 : 0, dt);
    for (const [n, side] of [['leg_l', -1], ['leg_r', 1]] as const) {
      const leg = this.parts.get(n);
      // folded forward under the barrel, swung down and splayed when deployed
      leg?.rotation.set((1 - deploy) * (Math.PI / 2 - 0.02), 0, side * deploy * 0.34, 'ZXY');
    }
    if (this.cartridge) this.cartridge.visible = false;

    // --- hands
    if (this.armL && this.armR) {
      const boltM = new THREE.Matrix4().compose(v3(0, 0, travel * BOLT_TRAVEL), new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), lift * BOLT_LIFT * 0.92), v3(1, 1, 1));
      const knobPos = KNOB.clone().applyMatrix4(new THREE.Matrix4().compose(v3(0, 0, travel * BOLT_TRAVEL), new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), lift * BOLT_LIFT), v3(1, 1, 1))).add(HAND.knob.palm.clone().applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(boltM)));
      const knobQ = new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), lift * BOLT_LIFT * 0.55).multiply(poseBasis(HAND.knob));
      const rPos = HAND.grip.palm.clone().lerp(knobPos, toKnob);
      // clear the stock on the way over
      rPos.x += Math.sin(toKnob * Math.PI) * 0.022;
      const rQ = poseBasis(HAND.grip).slerp(knobQ, toKnob);
      const grab = Math.sin(clamp(toKnob) * Math.PI);
      let rf = lerpFingers(lerpFingers(F.trigger, F.squeeze, squeeze), F.knob, toKnob);
      rf = lerpFingers(rf, F.open, grab * 0.75);
      this.armR.pole.set(lerp(0.75, 1, toKnob), lerp(-0.75, -0.42, toKnob), 0.25);
      this.place(this.armR, rPos, rQ, rf);

      const magPos = HAND.mag.palm.clone();
      const magQ = poseBasis(HAND.mag);
      if (mag) {
        const home = this.partHome.get('mag')!;
        magPos.sub(home).applyEuler(mag.rotation).add(mag.position);
        magQ.premultiply(new THREE.Quaternion().setFromEuler(mag.rotation));
      }
      const lPos = HAND.fore.palm.clone().lerp(magPos, toMag);
      lPos.y -= Math.sin(clamp(toMag) * Math.PI) * 0.045;
      const lQ = poseBasis(HAND.fore).slerp(magQ, toMag);
      let lf = lerpFingers(F.fore, F.mag, toMag);
      lf = lerpFingers(lf, F.open, Math.sin(clamp(toMag) * Math.PI) * 0.85);
      this.place(this.armL, lPos, lQ, lf);
    }

    if (this.lens) {
      this.lens.uniforms.uOpen!.value = step(0.45, 0.95, aim);
      this.syncLens();
    }
    this.rig.updateMatrixWorld(true);
    this.fx.update(dt, this.rifle.localToWorld(MUZZLE.clone()), this.camera, this.time);
    this.rig.visible = aim < 0.985;
  }

  private place(arm: Arm, palm: THREE.Vector3, q: THREE.Quaternion, fingers: FingerPose): void {
    arm.setFingers(fingers);
    arm.solve(palm.clone().applyMatrix4(this.rifle.matrix), this.rifle.quaternion.clone().multiply(q));
  }

  private ejectCasing(): void {
    this.rig.updateMatrixWorld(true);
    const at = this.rifle.localToWorld(PORT.clone());
    const q = this.rifle.getWorldQuaternion(new THREE.Quaternion());
    this.fx.eject(at, q, v3(1, 0, 0).applyQuaternion(q), v3(0, 0, 1).applyQuaternion(q));
    this.fx.chamberGas(at);
  }
}

export function createWeaponView(): WeaponView {
  return new Weapon();
}
