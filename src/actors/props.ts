import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HeadFit } from './assets';

const COLOURS: Record<string, string> = {
  red: '#8e1b1f', blue: '#2a4f86', white: '#e4e4df', yellow: '#d9a614', orange: '#d4601a', green: '#3b5a37', black: '#17181a', grey: '#6c6e72', brown: '#5a4030', navy: '#1c2740', beige: '#b8a485',
};
export const colourOf = (name: string | undefined, fallback: string): string => (name ? COLOURS[name] ?? (name.startsWith('#') ? name : fallback) : fallback);

const std = (color: string, roughness = 0.6, metalness = 0, extra: THREE.MeshPhysicalMaterialParameters = {}) => new THREE.MeshPhysicalMaterial({ color, roughness, metalness, ...extra });
const part = (g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh => { const x = new THREE.Mesh(g, m); x.castShadow = x.receiveShadow = true; return x; };
const at = <T extends THREE.BufferGeometry>(g: T, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): T => { g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };
const merge = (...g: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeGeometries(g.map((x) => { const n = x.index ? x.toNonIndexed() : x; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k); return n; }))!;
const lathe = (pts: [number, number][], seg = 40) => new THREE.LatheGeometry(new THREE.SplineCurve(pts.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(pts.length * 5), seg);
const tube = (pts: [number, number, number][], r: number, closed = false, seg = 48, rs = 10) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), seg, r, rs, closed);
function rounded(w: number, h: number, d: number, r: number, bevel = 0.003): THREE.BufferGeometry {
  const s = new THREE.Shape(), x = w / 2 - r, y = h / 2 - r;
  s.absarc(x, y, r, 0, Math.PI / 2); s.absarc(-x, y, r, Math.PI / 2, Math.PI); s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5); s.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: d - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 8 });
  g.translate(0, 0, -d / 2 + bevel); return g;
}

/** Folded cloth band: an elliptical section swept along a curve, with its wide side along `across`. */
function ribbon(pts: [number, number, number][], across: THREE.Vector3, half: number, thick: number, closed: boolean, seed: number): THREE.BufferGeometry {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), S = closed ? 90 : 40, R = 20, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3(), w = new THREE.Vector3(), n = new THREE.Vector3(), len = c.getLength();
  for (let i = 0; i <= S; i++) {
    const u = i / S; c.getPointAt(u, p); c.getTangentAt(u, t); w.copy(across).addScaledVector(t, -across.dot(t)).normalize(); n.crossVectors(t, w).normalize(); const ph = u * Math.PI * 2;
    const end = closed ? 1 : Math.min(1, (1 - u) * 30 + 0.05);
    for (let j = 0; j <= R; j++) {
      const a = (j / R) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a); const fold = 1 + 0.32 * Math.sin(x * 5 + seed + Math.sin(ph * 2 + seed) * 1.2) * Math.abs(y); const hw = half * (1 + 0.1 * Math.sin(ph * 3 + seed)), th = thick * fold * end;
      pos.push(p.x + w.x * x * hw + n.x * y * th, p.y + w.y * x * hw + n.y * y * th, p.z + w.z * x * hw + n.z * y * th); uv.push((u * len) / 0.9, (j / R) * 0.7);
      if (i < S && j < R) { const k = i * (R + 1) + j; idx.push(k, k + R + 1, k + 1, k + 1, k + R + 1, k + R + 2); }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

let knit: THREE.Texture | null = null;
function knitNormal(): THREE.Texture {
  if (knit) return knit;
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x / 16) * Math.PI * 2, i = (y * n + x) * 4; const nx = Math.cos(u) * 0.55, ny = Math.sin((y / 8) * Math.PI * 2 + Math.abs(Math.sin(u / 2)) * 3) * 0.3;
    d[i] = 128 + nx * 127; d[i + 1] = 128 + ny * 127; d[i + 2] = 215; d[i + 3] = 255;
  }
  knit = new THREE.DataTexture(d, n, n); knit.wrapS = knit.wrapT = THREE.RepeatWrapping; knit.repeat.set(14, 5); knit.generateMipmaps = true; knit.minFilter = THREE.LinearMipmapLinearFilter; knit.magFilter = THREE.LinearFilter; knit.needsUpdate = true;
  return knit;
}
const wool = (c: string) => std(c, 0.95, 0, { normalMap: knitNormal(), sheen: 0.6, sheenRoughness: 0.6, sheenColor: new THREE.Color(c).lerp(new THREE.Color('#ffffff'), 0.4), side: THREE.DoubleSide });

/** Lathe hats are modelled with radius 1 and scaled to the measured head ellipse. Origin: head bone, +Y up, +Z face. */
function hatBase(fit: HeadFit, pad: number): { group: THREE.Group; rx: number; rz: number } {
  const group = new THREE.Group(); const rx = fit.halfWidth + pad, rz = (fit.front - fit.back) / 2 + pad;
  group.position.set(0, 0.148, (fit.front + fit.back) / 2); group.rotation.x = -0.07;
  return { group, rx, rz };
}
export function accessory(spec: string, fit: HeadFit): { bone: 'head' | 'neck' | 'chest'; object: THREE.Object3D; headgear?: boolean } | null {
  const i = spec.indexOf('-'); const kind = i < 0 ? spec : spec.slice(0, i), colour = i < 0 ? undefined : spec.slice(i + 1);
  const crown = fit.top - 0.148;
  switch (kind) {
    case 'glasses': case 'sunglasses': {
      const g = new THREE.Group(); const frame = std(colourOf(colour, '#1a1614'), 0.35), dark = kind === 'sunglasses';
      const lens = std(dark ? '#0a0b0c' : '#dfe8ea', 0.05, 0, { transparent: true, opacity: dark ? 0.93 : 0.16, specularIntensity: 1 });
      const w = 0.0275, h = dark ? 0.021 : 0.018;
      const ring = (s: number) => tube(Array.from({ length: 16 }, (_, k): [number, number, number] => { const a = (k / 16) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), p = 0.72; return [s * 0.034 + Math.sign(c) * Math.abs(c) ** p * w, Math.sign(n) * Math.abs(n) ** p * h, -Math.abs(c) * 0.002 * (c * s > 0 ? 3 : 0)]; }), 0.00125, true, 40, 6);
      const side = THREE.MathUtils.clamp(fit.halfWidth - 0.006, 0.068, 0.075);
      const arm = (s: number) => tube([[s * 0.0605, 0.008, 0], [s * 0.0665, 0.009, -0.004], [s * side, 0.009, -0.03], [s * side, 0.007, -0.075], [s * (side - 0.002), -0.012, -0.1]], 0.0015, false, 20, 6);
      g.add(part(merge(ring(1), ring(-1), arm(1), arm(-1), tube([[-0.009, 0.004, 0], [0, 0.007, 0.003], [0.009, 0.004, 0]], 0.0014, false, 8, 6)), frame));
      for (const s of [1, -1]) { const l = part(new THREE.CircleGeometry(1, 28).scale(w, h, 1), lens); l.position.x = s * 0.034; l.castShadow = false; g.add(l); }
      g.position.set(0, 0.099, 0.117); g.rotation.x = 0.06;
      return { bone: 'head', object: g };
    }
    case 'beanie': {
      const { group, rx, rz } = hatBase(fit, 0.007); const h = crown + 0.02; const m = wool(colourOf(colour, '#2a2d33'));
      group.position.y -= 0.018;
      group.add(part(lathe([[1.0, 0], [1.035, 0.012], [1.045, 0.028], [1.03, 0.043], [0.99, 0.046], [0.985, 0.06], [0.9, h * 0.72], [0.66, h * 0.93], [0.3, h * 1.02], [0.001, h * 1.04]]).scale(rx, 1, rz), m));
      return { bone: 'head', object: group, headgear: true };
    }
    case 'cap': {
      const { group, rx, rz } = hatBase(fit, 0.006); const m = std(colourOf(colour, '#23282f'), 0.85, 0, { side: THREE.DoubleSide }); const h = crown + 0.012;
      group.add(part(lathe([[1, 0], [1.01, 0.02], [0.99, 0.045], [0.9, h * 0.75], [0.6, h * 0.96], [0.001, h * 1.02]]).scale(rx, 1, rz), m));
      const s = new THREE.Shape(); s.absellipse(0, 0, rx * 0.93, 0.078, 0, Math.PI, false, 0);
      const brim = new THREE.ExtrudeGeometry(s, { depth: 0.002, bevelEnabled: true, bevelSize: 0.001, bevelThickness: 0.001, bevelSegments: 1, curveSegments: 28 }); brim.rotateX(Math.PI / 2);
      const p = brim.attributes.position; for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) - (p.getX(k) / rx) ** 2 * 0.02 - Math.max(0, p.getZ(k)) * 0.16);
      brim.computeVertexNormals(); brim.translate(0, 0.006, rz * 0.86); group.add(part(brim, m));
      return { bone: 'head', object: group, headgear: true };
    }
    case 'hat': {
      const { group, rx, rz } = hatBase(fit, 0.006); const c = colourOf(colour, '#3a3129'); const m = std(c, 0.9, 0, { side: THREE.DoubleSide, sheen: 0.2, sheenRoughness: 0.6, sheenColor: new THREE.Color('#8a8074') }); group.position.y -= 0.012;
      const crownGeo = lathe([[1.0, 0], [1.0, 0.03], [0.95, 0.075], [0.88, 0.105], [0.74, 0.116], [0.5, 0.108], [0.2, 0.1], [0.001, 0.099]]).scale(rx, 1, rz);
      const p = crownGeo.attributes.position; for (let k = 0; k < p.count; k++) if (p.getY(k) > 0.06) { const f = (p.getY(k) - 0.06) / 0.055; p.setX(k, p.getX(k) * (1 - 0.16 * f * Math.max(0, p.getZ(k) / rz))); }
      crownGeo.computeVertexNormals();
      const brim = lathe([[1.0, 0.002], [1.18, -0.002], [1.4, 0.0], [1.46, 0.004], [1.4, 0.003], [1.18, 0.001], [1.0, 0.006]], 56).scale(rx, 1, rz); const b = brim.attributes.position;
      for (let k = 0; k < b.count; k++) { const r = Math.hypot(b.getX(k) / rx, b.getZ(k) / rz) - 1; b.setY(k, b.getY(k) + r * 0.012 * (b.getX(k) / rx) ** 2 - r * 0.028 * Math.max(0, b.getZ(k) / rz) + r * 0.03 * Math.max(0, -b.getZ(k) / rz)); }
      brim.computeVertexNormals();
      group.add(part(merge(crownGeo, brim), m), part(lathe([[1.012, 0.004], [1.014, 0.016], [1.008, 0.028]]).scale(rx, 1, rz), std('#14110f', 0.7, 0, { side: THREE.DoubleSide })));
      return { bone: 'head', object: group, headgear: true };
    }
    case 'hardhat': {
      const { group, rx, rz } = hatBase(fit, 0.014); const m = std(colourOf(colour, '#e4e4df'), 0.35, 0, { clearcoat: 0.35, clearcoatRoughness: 0.3, side: THREE.DoubleSide }); const h = crown + 0.035;
      const shell = lathe([[1.0, 0], [1.03, 0.012], [1.0, 0.05], [0.88, h * 0.74], [0.6, h * 0.95], [0.001, h * 1.02]]).scale(rx, 1, rz);
      const rim = lathe([[1.0, 0.003], [1.12, -0.002], [1.13, 0.003], [1.0, 0.01]]).scale(rx, 1, rz); const p = rim.attributes.position;
      for (let k = 0; k < p.count; k++) { const z = p.getZ(k) / rz; if (z > 0.2 && Math.hypot(p.getX(k) / rx, z) > 1.05) { p.setZ(k, p.getZ(k) + (z - 0.2) * 0.045); p.setY(k, p.getY(k) - (z - 0.2) * 0.012); } }
      rim.computeVertexNormals();
      const ridge = tube([[0, h * 0.55, rz * 0.93], [0, h * 0.9, rz * 0.55], [0, h * 1.03, 0], [0, h * 0.9, -rz * 0.55], [0, h * 0.55, -rz * 0.93]], 0.009, false, 30, 8);
      group.add(part(merge(shell, rim, ridge), m)); group.position.y += 0.004;
      return { bone: 'head', object: group, headgear: true };
    }
    case 'scarf': {
      const g = new THREE.Group(); const m = wool(colourOf(colour, '#7a2a2c')); m.sheen = 0.25; m.normalScale.set(0.35, 0.35);
      const loop = (r: number, y: number, tilt: number, ph: number) => ribbon(Array.from({ length: 16 }, (_, k): [number, number, number] => { const t = (k / 16) * Math.PI * 2, w = 1 + Math.sin(t * 3 + ph) * 0.035 + Math.sin(t * 5 + ph * 2) * 0.02; return [Math.cos(t) * r * w * 1.03, y + Math.sin(t) * tilt + Math.sin(t * 2 + ph) * 0.005, Math.sin(t) * r * w]; }), new THREE.Vector3(0, 1, 0), 0.034, 0.013, true, ph);
      const tail = (x: number, len: number, z: number, ph: number) => ribbon([[x * 0.6, 0.004, 0.082 + z], [x, -0.045, 0.108 + z], [x * 1.1, -0.12, 0.118 + z], [x * 1.05, -len * 0.7, 0.112 + z], [x, -len, 0.1 + z]], new THREE.Vector3(1, 0, 0.1), 0.044, 0.007, false, ph);
      g.add(part(merge(loop(0.077, 0.026, -0.022, 0.4), loop(0.09, -0.004, -0.03, 2.1), tail(0.032, 0.33, 0, 1), tail(0.052, 0.25, 0.01, 3)), m)); g.position.set(0, 0.0, 0.012);
      return { bone: 'neck', object: g };
    }
    case 'backpack': {
      const g = new THREE.Group(); const m = std(colourOf(colour, '#2f3a33'), 0.85); const strap = std('#17181a', 0.8);
      g.add(part(merge(at(rounded(0.3, 0.44, 0.15, 0.07, 0.025), 0, -0.05, -0.215), at(rounded(0.24, 0.2, 0.07, 0.05, 0.02), 0, -0.14, -0.31)), m));
      for (const s of [1, -1]) g.add(part(tube([[s * 0.1, 0.12, -0.15], [s * 0.115, 0.185, -0.04], [s * 0.12, 0.13, 0.085], [s * 0.13, -0.03, 0.11], [s * 0.165, -0.16, 0.0], [s * 0.14, -0.2, -0.15]], 0.012, false, 30, 6), strap));
      return { bone: 'chest', object: g };
    }
    case 'earpiece': {
      const g = part(merge(at(new THREE.SphereGeometry(0.008, 12, 8), 0, 0, 0), tube([[0, 0, 0], [0.004, -0.02, -0.014], [-0.004, -0.05, -0.024], [-0.012, -0.09, -0.03]], 0.0016, false, 16, 5)), std('#d8c8b4', 0.4));
      g.position.set(fit.halfWidth + 0.001, 0.078, 0.0); return { bone: 'head', object: g };
    }
  }
  console.warn(`[actors] unknown accessory "${spec}"`);
  return null;
}

export type PropKind = 'phone' | 'briefcase' | 'cup' | 'glass' | 'rifle' | 'rifle-slung' | 'clipboard' | 'umbrella' | 'cigarette' | 'radio' | 'pen';
/**
 * Hand props use the grip frame: X = along the fingers, Y = towards the thumb, Z = out of the palm, origin in the palm.
 * The rifle uses its own frame: +Z muzzle, +Y up, origin at the pistol grip.
 */
export function buildProp(kind: PropKind): THREE.Object3D {
  const g = new THREE.Group();
  switch (kind) {
    case 'phone': {
      const body = part(rounded(0.072, 0.148, 0.009, 0.011, 0.0025), std('#101114', 0.25, 0.4)); const screen = part(rounded(0.066, 0.141, 0.001, 0.009, 0.0003), std('#050608', 0.06, 0, { emissive: '#26303c', emissiveIntensity: 0.35 }));
      screen.position.z = 0.0048; g.add(body, screen); g.position.set(0.012, 0.02, 0.012); g.rotation.set(0, 0, -0.55); break;
    }
    case 'briefcase': {
      const leather = std('#2c1c14', 0.5, 0, { clearcoat: 0.15, clearcoatRoughness: 0.5 }), brass = std('#a98b4e', 0.3, 0.9);
      const c = new THREE.Group(); c.add(part(rounded(0.42, 0.31, 0.1, 0.022, 0.012), leather), part(at(new THREE.BoxGeometry(0.424, 0.005, 0.104), 0, 0.075), std('#150d09', 0.6)));
      c.add(part(tube([[-0.065, 0.155, 0], [-0.06, 0.188, 0], [0, 0.196, 0], [0.06, 0.188, 0], [0.065, 0.155, 0]], 0.0085, false, 24, 10), leather));
      for (const s of [1, -1]) c.add(part(at(rounded(0.03, 0.022, 0.006, 0.004, 0.001), s * 0.13, 0.085, 0.052), brass));
      c.position.x = 0.19; c.rotation.z = 0; const r = new THREE.Group(); r.add(c); c.rotation.set(0, 0, -Math.PI / 2); c.position.set(0.2, 0, 0); g.add(r); break;
    }
    case 'cup': g.add(part(lathe([[0.001, -0.055], [0.027, -0.055], [0.029, -0.05], [0.038, 0.05], [0.0405, 0.053], [0.037, 0.052], [0.036, 0.045], [0.001, 0.044]]), std('#ece7dd', 0.7)), part(lathe([[0.0325, -0.015], [0.0375, 0.024], [0.0385, 0.024], [0.0335, -0.015]]), std('#6b4a35', 0.85)), part(at(new THREE.CylinderGeometry(0.0395, 0.0405, 0.008, 32), 0, 0.056), std('#1b1b1b', 0.4))); g.position.z = 0.022; break;
    case 'glass': g.add(part(lathe([[0.001, 0.0], [0.004, 0.004], [0.006, 0.012], [0.022, 0.05], [0.026, 0.1], [0.023, 0.15], [0.0222, 0.15], [0.0248, 0.1], [0.021, 0.052], [0.001, 0.014]]), std('#f4f7f7', 0.04, 0, { transparent: true, opacity: 0.32, side: THREE.DoubleSide })),
      part(lathe([[0.001, 0.02], [0.02, 0.052], [0.0244, 0.1], [0.0238, 0.115], [0.001, 0.115]]), std('#d9b25a', 0.1, 0, { transparent: true, opacity: 0.75 })), part(lathe([[0.03, -0.075], [0.028, -0.073], [0.006, -0.07], [0.0032, -0.06], [0.003, -0.02], [0.004, 0.004]]), std('#f4f7f7', 0.04, 0, { transparent: true, opacity: 0.4 }))); g.position.set(0.02, 0, 0.018); break;
    case 'clipboard': { const b = part(rounded(0.225, 0.315, 0.004, 0.012, 0.001), std('#5d4128', 0.6)); const p = part(at(new THREE.BoxGeometry(0.208, 0.285, 0.002), 0, -0.008, 0.0035), std('#ecebe6', 0.9)); g.add(b, p, part(at(rounded(0.1, 0.028, 0.01, 0.006, 0.002), 0, 0.14, 0.008), std('#b9bcc0', 0.3, 0.9))); break; }
    case 'umbrella': {
      const n = 8, R = 0.52, H = 0.2; const pos: number[] = [], rings = 8, seg = 6;
      const pt = (a: number, r: number): [number, number, number] => { const k = (a / (Math.PI * 2)) * n, f = Math.abs((k % 1) - 0.5) * 2; const sag = 1 - 0.09 * (1 - f * f) * r; return [Math.cos(a) * R * r * sag, H * (1 - r * r) + 0.8 - (1 - f * f) * 0.012 * r, Math.sin(a) * R * r * sag]; };
      for (let i = 0; i < rings; i++) for (let j = 0; j < n * seg; j++) { const a = (j / (n * seg)) * Math.PI * 2, b = ((j + 1) / (n * seg)) * Math.PI * 2, r0 = i / rings, r1 = (i + 1) / rings; pos.push(...pt(a, r0), ...pt(b, r1), ...pt(a, r1), ...pt(a, r0), ...pt(b, r0), ...pt(b, r1)); }
      const can = new THREE.BufferGeometry(); can.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); can.computeVertexNormals();
      { const no = can.attributes.normal as THREE.BufferAttribute, sum = new Map<string, THREE.Vector3>(); const id = (i: number) => { const x = pos[i * 3], z = pos[i * 3 + 2]; const tri = Math.floor(i / 3) * 9; const cx = (pos[tri] + pos[tri + 3] + pos[tri + 6]) / 3, cz = (pos[tri + 2] + pos[tri + 5] + pos[tri + 8]) / 3; return `${Math.floor(((Math.atan2(cz, cx) / (Math.PI * 2) + 1) % 1) * n)}:${x.toFixed(3)}:${z.toFixed(3)}`; };
        for (let i = 0; i < no.count; i++) { const k = id(i), v = sum.get(k) ?? new THREE.Vector3(); v.x += no.getX(i); v.y += no.getY(i); v.z += no.getZ(i); sum.set(k, v); } for (let i = 0; i < no.count; i++) { const v = sum.get(id(i))!.clone().normalize(); no.setXYZ(i, v.x, v.y, v.z); } }
      g.add(part(can, std('#15171b', 0.7, 0, { side: THREE.DoubleSide })), part(at(new THREE.CylinderGeometry(0.0045, 0.0045, 1.1, 10), 0, 0.5), std('#8d9094', 0.3, 0.9)), part(tube([[0, 0.05, 0], [0, -0.07, 0], [0.012, -0.105, 0], [0.036, -0.112, 0], [0.05, -0.09, 0]], 0.0105, false, 24, 10), std('#3a2414', 0.45))); g.position.z = 0.016; break;
    }
    case 'cigarette': g.add(part(at(new THREE.CylinderGeometry(0.0038, 0.0038, 0.055, 10), 0, 0.0), std('#efece6', 0.9)), part(at(new THREE.CylinderGeometry(0.0039, 0.0039, 0.022, 10), 0, -0.036), std('#c08b4d', 0.9)), part(at(new THREE.SphereGeometry(0.0036, 8, 6), 0, 0.028), std('#2a1a14', 0.9, 0, { emissive: '#ff5a1c', emissiveIntensity: 2.5 }))); g.position.set(0.085, 0.03, 0.004); g.rotation.set(-1.2, 0, 0); break;
    case 'pen': g.add(part(at(new THREE.CylinderGeometry(0.004, 0.0035, 0.13, 10), 0, 0, 0), std('#1a2238', 0.3)), part(at(new THREE.ConeGeometry(0.0035, 0.012, 10), 0, -0.071, 0, Math.PI), std('#b9bcc0', 0.3, 0.9))); g.position.set(0.06, 0.03, 0.012); g.rotation.set(0.5, 0, -0.5); break;
    case 'radio': g.add(part(rounded(0.055, 0.115, 0.032, 0.008, 0.004), std('#15171a', 0.6)), part(at(new THREE.CylinderGeometry(0.0045, 0.0055, 0.15, 10), -0.018, 0.13), std('#0c0d0f', 0.7)), part(at(new THREE.CylinderGeometry(0.007, 0.007, 0.012, 12), 0.012, 0.063), std('#2a2c2f', 0.5))); g.position.set(0.0, 0.03, 0.022); break;
    case 'rifle': case 'rifle-slung': g.add(rifle()); break;
  }
  return g;
}

let rifleCache: THREE.Group | null = null;
/** Generic modern carbine, 0.86 m. +Z muzzle, +Y up, origin at the top of the pistol grip. */
function rifle(): THREE.Group {
  if (!rifleCache) {
    const metal = std('#1d1f22', 0.42, 0.75), poly = std('#191a1b', 0.72), g = new THREE.Group();
    const profile = (pts: [number, number][], w: number, bevel = 0.003) => { const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))); const e = new THREE.ExtrudeGeometry(s, { depth: w - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2 }); e.translate(0, 0, -w / 2 + bevel); e.rotateY(-Math.PI / 2); return e; };
    const cyl = (r: number, z0: number, z1: number, y: number, r2 = r) => at(new THREE.CylinderGeometry(r2, r, z1 - z0, 16), 0, y, (z0 + z1) / 2, Math.PI / 2);
    g.add(part(merge(
      profile([[-0.05, 0.012], [-0.05, 0.062], [0.2, 0.062], [0.2, 0.012], [0.12, 0.005], [0.03, 0.0]], 0.032), cyl(0.008, 0.2, 0.53, 0.042), cyl(0.0115, 0.5, 0.56, 0.042), cyl(0.013, -0.2, -0.05, 0.044),
      profile([[-0.03, 0.062], [-0.03, 0.07], [0.42, 0.07], [0.42, 0.062]], 0.02, 0.001), profile([[0.395, 0.07], [0.4, 0.1], [0.41, 0.1], [0.418, 0.07]], 0.008, 0.001),
    ), metal), part(merge(
      profile([[-0.012, 0.01], [0.026, 0.008], [0.004, -0.095], [-0.036, -0.088]], 0.028, 0.007),
      profile([[0.07, 0.012], [0.128, 0.012], [0.142, -0.07], [0.165, -0.15], [0.112, -0.162], [0.088, -0.078]], 0.024, 0.004),
      profile([[-0.3, 0.066], [-0.2, 0.066], [-0.14, 0.056], [-0.14, 0.03], [-0.2, 0.026], [-0.27, -0.055], [-0.3, -0.055]], 0.034, 0.007),
      profile([[0.2, 0.018], [0.2, 0.064], [0.42, 0.06], [0.42, 0.024]], 0.044, 0.009),
      tube([[0, 0.006, 0.03], [0, -0.026, 0.036], [0, -0.03, 0.06], [0, 0.004, 0.072]], 0.0032, false, 16, 6),
    ), poly), part(merge(cyl(0.017, 0.03, 0.13, 0.103), at(new THREE.BoxGeometry(0.014, 0.022, 0.05), 0, 0.08, 0.08)), poly), part(at(new THREE.CircleGeometry(0.0145, 20), 0, 0.103, 0.1305), std('#2a1f38', 0.05, 0.6)));
    rifleCache = g;
  }
  return rifleCache.clone();
}
