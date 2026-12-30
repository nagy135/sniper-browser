/** Muzzle flash, gas, dust and ejected brass. Everything lives in the weapon scene: origin at the eye, world-aligned axes. */
import * as THREE from 'three';

const MAX = 96;

interface Puff {
  p: THREE.Vector3;
  v: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  grow: number;
  alpha: number;
  color: THREE.Color;
  lit: number;
  seed: number;
  drag: number;
  rise: number;
}

const PUFF_VERT = /* glsl */ `
attribute vec4 iPos; attribute vec4 iCol; attribute vec2 iMisc;
varying vec2 vUv; varying vec4 vCol; varying vec2 vMisc;
void main() {
  vUv = uv; vCol = iCol; vMisc = iMisc;
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  float a = iMisc.x * 6.283 + iMisc.y * 0.6, c = cos(a), s = sin(a);
  mv.xy += mat2(c, s, -s, c) * position.xy * iPos.w;
  gl_Position = projectionMatrix * mv;
}`;
const PUFF_FRAG = /* glsl */ `
varying vec2 vUv; varying vec4 vCol; varying vec2 vMisc;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p);
  vec2 q = p * 1.6 + vMisc.x * 37.0;
  float n = noise(q) * 0.5 + noise(q * 2.3 + vMisc.y) * 0.3 + noise(q * 5.1 - vMisc.y) * 0.2;
  float a = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.9) * (0.1 + 1.6 * n * n);
  a *= vCol.a; if (!(a > 0.002)) discard;
  gl_FragColor = vec4(clamp(vCol.rgb * (0.75 + 0.5 * n), 0.0, 64.0), clamp(a, 0.0, 1.0));
}`;

const FLASH_FRAG = /* glsl */ `
varying vec2 vUv; uniform float uI, uSeed;
float hash(float p) { return fract(sin(p * 91.7 + uSeed) * 4375.5); }
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p), a = r > 1e-4 ? atan(p.y, p.x) : 0.0;
  float lobes = 0.55 + 0.25 * sin(a * 3.0 + uSeed) + 0.2 * sin(a * 7.0 - uSeed * 2.0);
  float core = exp(-r * r * 60.0), body = exp(-r * r * mix(26.0, 9.0, lobes));
  vec3 c = vec3(1.0, 0.86, 0.6) * core * 26.0 + vec3(1.0, 0.42, 0.13) * body * 3.2;
  gl_FragColor = vec4(clamp(c * uI * (1.0 - smoothstep(0.7, 1.0, r)), 0.0, 64.0), 1.0);
}`;

const HAZE_FRAG = /* glsl */ `
varying vec2 vUv; uniform float uI, uTime; uniform vec3 uCol;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 q = vec2(vUv.x * 7.0, vUv.y * 2.2 - uTime * 1.5);
  float n = noise(q + noise(q * 1.7 + 3.0) * 1.2) * 0.65 + noise(q * 2.7) * 0.35;
  float band = smoothstep(0.42, 0.62, n) * smoothstep(0.85, 0.6, n);
  float m = smoothstep(0.0, 0.12, vUv.y) * pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.6) * smoothstep(0.0, 0.15, vUv.x) * smoothstep(1.0, 0.85, vUv.x);
  gl_FragColor = vec4(clamp(uCol, 0.0, 64.0), clamp(band * m * uI, 0.0, 1.0));
}`;

const PLAIN_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export class Effects {
  readonly group = new THREE.Group();
  private readonly puffs: Puff[] = [];
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly aMisc = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
  private readonly flash: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly light = new THREE.PointLight('#ff9a4a', 0, 3, 2);
  readonly haze: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private flashAge = 1;
  private heat = 0;
  readonly ambient = new THREE.Color(0.6, 0.65, 0.7);
  private brass: THREE.Mesh | null = null;
  private readonly brassVel = new THREE.Vector3();
  private readonly brassSpin = new THREE.Vector3();
  private brassAge = 10;
  density = 1;

  constructor() {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('uv', quad.getAttribute('uv'));
    for (const a of [this.aPos, this.aCol, this.aMisc]) a.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iCol', this.aCol);
    this.geo.setAttribute('iMisc', this.aMisc);
    this.geo.instanceCount = 0;
    const cloud = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG, transparent: true, depthWrite: false, toneMapped: false }));
    cloud.frustumCulled = false;
    cloud.renderOrder = 10;
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ vertexShader: PLAIN_VERT, fragmentShader: FLASH_FRAG, uniforms: { uI: { value: 0 }, uSeed: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.flash.visible = false;
    this.flash.renderOrder = 11;
    this.haze = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ vertexShader: PLAIN_VERT, fragmentShader: HAZE_FRAG, uniforms: { uI: { value: 0 }, uTime: { value: 0 }, uCol: { value: this.ambient } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.haze.visible = false;
    this.group.add(cloud, this.flash, this.light);
  }

  setBrass(mesh: THREE.Mesh): void {
    this.brass = mesh;
    mesh.visible = false;
    this.group.add(mesh);
  }

  private add(p: Omit<Puff, 'age' | 'seed'>): void {
    if (this.puffs.length >= MAX) this.puffs.shift();
    this.puffs.push({ ...p, age: 0, seed: Math.random() });
  }

  shot(muzzle: THREE.Vector3, forward: THREE.Vector3, prone: boolean, dustColor: THREE.Color): void {
    this.flashAge = 0;
    this.heat = Math.min(1, this.heat + 0.34);
    this.flash.material.uniforms.uSeed!.value = Math.random() * 10;
    const r = () => Math.random() - 0.5;
    const n = Math.round(9 * this.density);
    for (let i = 0; i < n; i++) {
      this.add({ p: muzzle.clone().addScaledVector(forward, 0.02 + i * 0.05).add(new THREE.Vector3(r() * 0.03, r() * 0.03, r() * 0.03)), v: forward.clone().multiplyScalar(2.6 - i * 0.12 + r()).add(new THREE.Vector3(r() * 0.35, r() * 0.3 + 0.05, r() * 0.35)), life: 0.5 + Math.random() * 0.7, size: 0.012 + Math.random() * 0.035, grow: 0.22 + Math.random() * 0.2, alpha: 0.085, color: new THREE.Color(0.85, 0.86, 0.88), lit: 1, drag: 5, rise: 0.12 });
    }
    // lazy wisp from the bore
    for (let i = 0; i < 6 * this.density; i++) {
      this.add({ p: muzzle.clone(), v: forward.clone().multiplyScalar(0.10 + Math.random() * 0.12).add(new THREE.Vector3(r() * 0.05, 0.05, r() * 0.05)), life: 1.4 + Math.random() * 1.4, size: 0.007, grow: 0.045, alpha: 0.10, color: new THREE.Color(0.8, 0.82, 0.86), lit: 1, drag: 1.2, rise: 0.10 });
    }
    if (prone) {
      for (let i = 0; i < 26 * this.density; i++) {
        const side = r() * 2;
        this.add({ p: muzzle.clone().add(new THREE.Vector3(r() * 0.2, -0.17 + Math.random() * 0.03, r() * 0.3)).addScaledVector(forward, 0.1 + Math.random() * 0.5), v: forward.clone().multiplyScalar(0.7 + Math.random() * 1.6).add(new THREE.Vector3(side * 1.2, 0.35 + Math.random() * 0.7, side * 0.4)), life: 0.8 + Math.random() * 1.3, size: 0.05 + Math.random() * 0.05, grow: 0.36, alpha: 0.17, color: dustColor, lit: 1, drag: 3.2, rise: 0.02 });
      }
    }
  }

  chamberGas(p: THREE.Vector3): void {
    for (let i = 0; i < 5 * this.density; i++) {
      this.add({ p: p.clone(), v: new THREE.Vector3((Math.random() - 0.3) * 0.12, 0.10 + Math.random() * 0.08, (Math.random() - 0.5) * 0.08), life: 0.7 + Math.random() * 0.7, size: 0.006, grow: 0.05, alpha: 0.09, color: new THREE.Color(0.8, 0.82, 0.86), lit: 1, drag: 1.4, rise: 0.09 });
    }
  }

  eject(p: THREE.Vector3, q: THREE.Quaternion, right: THREE.Vector3, back: THREE.Vector3): void {
    const b = this.brass;
    if (!b) return;
    b.position.copy(p);
    b.quaternion.copy(q);
    b.visible = true;
    this.brassAge = 0;
    this.brassVel.copy(right).multiplyScalar(1.25 + Math.random() * 0.35).addScaledVector(back, 0.35 + Math.random() * 0.2);
    this.brassVel.y += 1.15 + Math.random() * 0.3;
    this.brassSpin.set(6 + Math.random() * 8, 14 + Math.random() * 8, 5 - Math.random() * 10);
  }

  update(dt: number, muzzle: THREE.Vector3, camera: THREE.Camera, time: number): void {
    // flash: about two frames, mostly hidden by the suppressor
    this.flashAge += dt;
    const f = this.flashAge < 0.045 ? 1 - this.flashAge / 0.045 : 0;
    this.flash.visible = f > 0;
    this.light.intensity = f * 0.55;
    if (f > 0) {
      this.flash.position.copy(muzzle);
      this.flash.quaternion.copy(camera.quaternion);
      this.flash.scale.setScalar(0.17 + 0.05 * (1 - f));
      this.flash.material.uniforms.uI!.value = f;
      this.light.position.copy(muzzle);
    }
    this.heat = Math.max(0, this.heat - dt * 0.035);
    this.haze.visible = this.heat > 0.02;
    this.haze.material.uniforms.uI!.value = this.heat * 0.085;
    this.haze.material.uniforms.uTime!.value = time;

    let n = 0;
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        this.puffs.splice(i, 1);
        continue;
      }
      p.v.multiplyScalar(Math.exp(-p.drag * dt));
      p.v.y += p.rise * dt * 2;
      p.p.addScaledVector(p.v, dt);
    }
    for (const p of this.puffs) {
      const t = p.age / p.life;
      this.aPos.setXYZW(n, p.p.x, p.p.y, p.p.z, p.size + p.grow * Math.sqrt(t) * Math.min(1, p.life));
      this.aCol.setXYZW(n, p.color.r * this.ambient.r, p.color.g * this.ambient.g, p.color.b * this.ambient.b, p.alpha * Math.min(1, p.age * 40) * (1 - t) ** 1.5);
      this.aMisc.setXY(n, p.seed, t * 1.4);
      n++;
    }
    this.geo.instanceCount = n;
    if (n > 0) this.aPos.needsUpdate = this.aCol.needsUpdate = this.aMisc.needsUpdate = true;

    const b = this.brass;
    if (b?.visible) {
      this.brassAge += dt;
      this.brassVel.y -= 9.81 * dt;
      b.position.addScaledVector(this.brassVel, dt);
      b.rotateX(this.brassSpin.x * dt).rotateY(this.brassSpin.y * dt * 0.3).rotateZ(this.brassSpin.z * dt);
      if (this.brassAge > 1.6) b.visible = false;
    }
  }
}
