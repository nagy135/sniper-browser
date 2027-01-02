/** Geometry helpers for hand-built industrial scenery: merged boxes, beams and tubes with UVs in metres, and detailed shipping containers. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SurfaceKind } from '../core/types';
import { HULL_LAYER } from './m04-lights';
import { paint, patchSurface, rng, type Rng } from '../world';

const UP = new THREE.Vector3(0, 1, 0);

/** Box with UVs in metres, centred on x/z, bottom at y = 0 unless `centre`. */
export function boxGeometry(w: number, h: number, d: number, centre = false): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    const [su, sv] = nx > 0.5 ? [d, h] : ny > 0.5 ? [w, d] : [w, h];
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  if (!centre) g.translate(0, h / 2, 0);
  return g;
}
export function tubeGeometry(radius: number, length: number, sides = 8, open = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, length, sides, 1, open), uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * radius * 6.28, uv.getY(i) * length);
  return g;
}

/** Collects geometry per material and emits one mesh each. */
export class Kit {
  private readonly lists = new Map<string, THREE.BufferGeometry[]>();
  constructor(private readonly materials: Record<string, THREE.Material>, private readonly surfaces: Record<string, SurfaceKind> = {}) {}

  add(material: string, g: THREE.BufferGeometry, matrix?: THREE.Matrix4): this {
    let plain = g.index ? g.toNonIndexed() : g.clone();
    for (const name of Object.keys(plain.attributes)) if (!['position', 'normal', 'uv'].includes(name)) plain.deleteAttribute(name);
    if (matrix) plain = plain.applyMatrix4(matrix);
    const l = this.lists.get(material);
    if (l) l.push(plain); else this.lists.set(material, [plain]);
    return this;
  }
  /** Box by bottom centre */
  box(material: string, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0): this {
    return this.add(material, boxGeometry(w, h, d), new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z));
  }
  /** Rectangular beam between two points */
  beam(material: string, a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, w: number, h = w): this {
    const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p), len = d.length(); d.normalize();
    const side = Math.abs(d.y) > 0.999 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3().crossVectors(UP, d).normalize();
    const m = new THREE.Matrix4().makeBasis(side, new THREE.Vector3().crossVectors(d, side), d).setPosition(p.lerp(q, 0.5));
    return this.add(material, boxGeometry(w, h, len, true), m);
  }
  tube(material: string, a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, radius: number, sides = 8): this {
    const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p), len = d.length();
    return this.add(material, tubeGeometry(radius, len, sides), new THREE.Matrix4().compose(p.lerp(q, 0.5), new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()), new THREE.Vector3(1, 1, 1)));
  }
  /** Hanging cable */
  cable(material: string, a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, sag: number, radius = 0.03, parts = 10): this {
    const at = (t: number): THREE.Vector3Tuple => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    for (let i = 0; i < parts; i++) this.tube(material, at(i / parts), at((i + 1) / parts), radius, 5);
    return this;
  }
  /** Handrail with posts, mid rail and toe board along a straight edge */
  rail(material: string, a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, height = 1.05, spacing = 1.6, toe = true): this {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.round(len / spacing));
    const up = (p: THREE.Vector3Tuple, h: number): THREE.Vector3Tuple => [p[0], p[1] + h, p[2]];
    this.tube(material, up(a, height), up(b, height), 0.022, 6).tube(material, up(a, height * 0.52), up(b, height * 0.52), 0.018, 6);
    if (toe) this.beam(material, up(a, 0.06), up(b, 0.06), 0.012, 0.12);
    for (let i = 0; i <= n; i++) { const t = i / n, p: THREE.Vector3Tuple = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; this.tube(material, p, up(p, height), 0.022, 6); }
    return this;
  }
  ladder(material: string, x: number, y0: number, y1: number, z: number, alongX = true, width = 0.45): this {
    const o = width / 2, p = (s: number, y: number): THREE.Vector3Tuple => (alongX ? [x + s, y, z] : [x, y, z + s]);
    this.tube(material, p(-o, y0), p(-o, y1), 0.025, 6).tube(material, p(o, y0), p(o, y1), 0.025, 6);
    for (let y = y0 + 0.3; y < y1; y += 0.3) this.tube(material, p(-o, y), p(o, y), 0.013, 5);
    return this;
  }
  build(name: string, shadow = true): THREE.Group {
    const group = new THREE.Group(); group.name = name;
    for (const [key, list] of this.lists) {
      const g = mergeGeometries(list, false)!; list.forEach((x) => x.dispose());
      const m = new THREE.Mesh(g, this.materials[key]); if (!this.materials[key]) throw new Error(`Kit "${name}": no material "${key}"`);
      m.castShadow = shadow; m.receiveShadow = true; m.name = `${name}:${key}`; m.userData.surface = this.surfaces[key] ?? 'metal'; group.add(m);
    }
    this.lists.clear();
    return group;
  }
}

/* ------------------------------------------------------------------ */
/* Containers                                                          */
/* ------------------------------------------------------------------ */
export const BOX = { length: 12.19, width: 2.44, height: 2.59 };
/** Long axis along z when yaw = 0, doors towards +z (south) */
export interface ContainerSpot { x: number; z: number; level: number; yaw?: number; y?: number; color?: string; brand?: number; short?: boolean }
export const PAINTS = ['#6d2219', '#1c3a58', '#2c4a3a', '#75797c', '#9a4a1b', '#a9aaa4', '#4a2d22', '#1f5257', '#7c6a2a', '#33363b', '#54202a', '#28486e'];
/** Fictional lines: painted name, preferred paint, lettering colour */
const BRANDS: [string, string, string][] = [
  ['HALDEN LINE', '#1c3a58', '#d9dde0'], ['NORDVIK', '#6d2219', '#e4ded2'], ['OSTERRA', '#2c4a3a', '#dfe3d6'], ['MERIDIA', '#a9aaa4', '#243a5c'],
  ['KAUPT & SOHN', '#9a4a1b', '#efe6d8'], ['TRANSALBA', '#75797c', '#2b2e33'], ['SEVERIN', '#1f5257', '#e2e6e4'], ['', '#4a2d22', '#d8d2c8'],
];

function corrugated(length: number, height: number, depth: number, pitch: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], n = Math.round(length / pitch), p = length / n, prof = [[0, 0], [0.25, 0], [0.5, -depth], [0.75, -depth], [1, 0]];
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
    const x0 = -length / 2 + (i + prof[k][0]) * p, x1 = -length / 2 + (i + prof[k + 1][0]) * p, z0 = prof[k][1], z1 = prof[k + 1][1];
    pos.push(x0, 0, z0, x1, 0, z1, x1, height, z1, x0, 0, z0, x1, height, z1, x0, height, z0);
    uv.push(x0, 0, x1, 0, x1, height, x0, 0, x1, height, x0, height);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  return g;
}

/** Body, galvanised fittings and dark rubber seals of a 40 ft box */
function containerGeometry(detail: boolean): { body: THREE.BufferGeometry; steel: THREE.BufferGeometry } {
  const { length: L, width: W, height: H } = BOX, dummy = { body: new THREE.MeshBasicMaterial(), steel: new THREE.MeshBasicMaterial() };
  const k = new Kit(dummy), r = 0.16, m4 = (yaw: number, x: number, y: number, z: number) => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  if (detail) {
    k.add('body', corrugated(L - r * 2, H - 0.28, 0.036, 0.278), m4(Math.PI / 2, W / 2 - 0.012, 0.16, 0)).add('body', corrugated(L - r * 2, H - 0.28, 0.036, 0.278), m4(-Math.PI / 2, -W / 2 + 0.012, 0.16, 0));
    k.add('body', corrugated(W - r * 2, H - 0.28, 0.045, 0.25), m4(Math.PI, 0, 0.16, -L / 2 + 0.02));
  } else k.box('body', 0, 0.16, 0, W - 0.03, H - 0.28, L - 0.04);
  k.box('body', 0, H - 0.05, 0, W - 0.08, 0.03, L - 0.1); // roof
  for (const s of [-1, 1]) {
    k.box('body', s * (W / 2 - 0.05), 0, 0, 0.1, 0.16, L - 0.3).box('body', s * (W / 2 - 0.035), H - 0.12, 0, 0.07, 0.12, L - 0.3);
    for (const e of [-1, 1]) {
      k.box('body', s * (W / 2 - 0.08), 0.1, e * (L / 2 - 0.08), 0.16, H - 0.2, 0.16);
      for (const y of [0, H - 0.12]) k.box('steel', s * (W / 2 - 0.085), y, e * (L / 2 - 0.085), 0.178, 0.122, 0.178);
    }
  }
  for (const e of [-1, 1]) k.box('body', 0, 0, e * (L / 2 - 0.06), W - 0.3, 0.16, 0.12).box('body', 0, H - 0.13, e * (L / 2 - 0.06), W - 0.3, 0.13, 0.12);
  // Door end
  const z = L / 2 - 0.075;
  for (const s of [-1, 1]) {
    k.box('body', s * 0.525, 0.17, z, 1.03, H - 0.31, 0.05);
    if (!detail) continue;
    for (const y of [0.5, 1.05, 1.6, 2.1]) k.box('body', s * 0.525, y, z + 0.032, 0.96, 0.2, 0.018);
    for (const x of [0.24, 0.79]) {
      k.tube('steel', [s * x, 0.1, z + 0.062], [s * x, H - 0.06, z + 0.062], 0.017, 6);
      for (const y of [0.14, 0.62, 1.4, 2.0, H - 0.18]) k.box('steel', s * x, y, z + 0.05, 0.11, 0.06, 0.05);
      k.box('steel', s * x - s * 0.17, 0.98 + (x > 0.5 ? 0.1 : 0), z + 0.075, 0.42, 0.035, 0.014);
    }
    for (const y of [0.3, 0.95, 1.6, 2.25]) k.box('steel', s * 1.07, y, z + 0.03, 0.09, 0.1, 0.05);
  }
  const g = k.build('container'), pick = (n: string) => (g.children.find((c) => c.name.endsWith(n)) as THREE.Mesh).geometry;
  return { body: pick('body'), steel: pick('steel') };
}

const ATLAS = 2048;
function decalAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = ATLAS; const g = c.getContext('2d')!; g.clearRect(0, 0, ATLAS, ATLAS); const r = rng(88);
  BRANDS.forEach(([name, , ink], i) => {
    const y = i * 160; g.fillStyle = ink; g.textBaseline = 'middle'; g.font = `800 ${name.length > 9 ? 116 : 134}px "Helvetica Neue", Arial, sans-serif`;
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '10px';
    if (name) { const x = i % 2 ? 190 : 40; if (i % 2) { g.beginPath(); if (i === 1) { g.moveTo(40, y + 130); g.lineTo(96, y + 28); g.lineTo(152, y + 130); g.closePath(); } else g.arc(96, y + 80, 52, 0, 6.3); g.fill(); } g.fillText(name, x, y + 86, 1280); }
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '4px';
    g.font = '700 58px "Helvetica Neue", Arial, sans-serif'; g.fillText(code(r), 1500, y + 52); g.font = '600 40px "Helvetica Neue", Arial, sans-serif'; g.fillText('45G1', 1500, y + 112);
  });
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '1px';
  for (let i = 0; i < 8; i++) {
    const x = i * 256, y = 1290; g.fillStyle = BRANDS[i][2]; g.font = '700 31px "Helvetica Neue", Arial, sans-serif'; g.fillText(code(r), x + 10, y + 30); g.fillText('45G1', x + 130, y + 72);
    g.font = '600 19px "Helvetica Neue", Arial, sans-serif';
    ['MAX GROSS  30 480 KG', '           67 200 LB', 'TARE        3 750 KG', 'NET        26 730 KG', 'CU CAP      67.7 CBM'].forEach((t, k) => g.fillText(t, x + 12, y + 150 + k * 28));
    g.fillStyle = i % 3 ? '#c9a227' : '#d8d8d4'; g.fillRect(x + 150, y + 330, 74, 74); g.fillStyle = '#1c1c1c'; g.font = '800 44px Arial'; g.fillText(i % 3 ? '!' : '✓', x + 174, y + 372);
    g.fillStyle = 'rgba(225,225,220,.85)'; g.fillRect(x + 20, y + 340, 96, 58); g.fillStyle = '#333'; for (let k = 0; k < 5; k++) g.fillRect(x + 28, y + 350 + k * 9, 50 + r() * 28, 3);
  }
  // Scratches and flaking
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) { g.globalAlpha = 0.3 + r() * 0.7; const w = r() < 0.2 ? 20 + r() * 90 : 2 + r() * 9; g.fillRect(r() * ATLAS, r() * ATLAS, w, 1 + r() * 4); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}
function code(r: Rng): string {
  const L = 'ABCDEHKLMNRSTV', p = [0, 1, 2].map(() => L[Math.floor(r() * L.length)]).join('');
  return `${p}U ${100 + Math.floor(r() * 899)} ${100 + Math.floor(r() * 899)} ${Math.floor(r() * 10)}`;
}

export interface ContainerYard { object: THREE.Group; hulls: THREE.Group; proxy: THREE.Mesh; boxes: THREE.Box3[]; dispose(): void }
/** Instanced containers, split into bins along z so that the scope only draws what it sees. `far` spots skip fine geometry. */
export function createContainers(spots: ContainerSpot[], o: { seed?: number; bin?: number; near: (s: ContainerSpot) => boolean }): ContainerYard {
  const r = rng(o.seed ?? 4), group = new THREE.Group(); group.name = 'containers';
  const fine = containerGeometry(true), coarse = containerGeometry(false);
  // Hard edges and paint carry through the rough reflection. Fine ridges,
  // lettering and door fittings only need drawing in the player's view.
  const hulls = new THREE.Group(), hull = boxGeometry(BOX.width - 0.05, BOX.height, BOX.length - 0.06);
  hulls.name = 'cargo hulls';
  const body = patchSurface(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0.0 }), {
    macro: 0.3, streaks: 0.55, key: 'container',
    fragmentPars: 'varying vec3 cL;', vertexPars: 'varying vec3 cL;', vertexBegin: 'cL=position;',
    // Rust at the edges, seams and roof; faded paint
    fragment: /* glsl */ `{ float ed=smoothstep(0.42,0.0,cL.y)*0.55+smoothstep(2.3,2.59,cL.y)*0.45+smoothstep(5.75,6.1,abs(cL.z))*0.35; vec2 rq=vec2(cL.z+cL.x*1.7+floor(kPos.x)*3.1,cL.y*1.0+floor(kPos.z*0.08)*7.0);
      float rn=kFbm(rq*2.1)*0.75+kFbm(rq*vec2(9.0,2.5)+4.0)*0.35; float fine=kFbm(rq*vec2(26.0,19.0)); float ru=smoothstep(0.70,0.82,rn+ed*0.34+(fine-0.47)*0.22); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.052,0.021,0.011)*(0.5+fine*1.3),ru*0.9);
      diffuseColor.rgb*=0.82+0.3*kFbm(rq*0.7+11.0); }`,
  });
  const steel = paint('#6d6e6c', { roughness: 0.5, metalness: 0.45, macro: 0.3, streaks: 0.5 });
  const atlas = decalAtlas();
  const decal = patchSurface(new THREE.MeshStandardMaterial({ map: atlas, transparent: true, depthWrite: false, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), {
    key: 'container-decal', macro: 0.3, streaks: 0.4, vertexPars: 'attribute vec4 rect;', vertexBegin: 'vMapUv=vec2(rect.x+uv.x*rect.z,1.0-rect.y-(1.0-uv.y)*rect.w);',
  });
  const quad = new THREE.PlaneGeometry(1, 1);
  const bins = new Map<string, { spot: ContainerSpot; matrix: THREE.Matrix4; color: THREE.Color; brand: number }[]>(), boxes: THREE.Box3[] = [], proxy: THREE.BufferGeometry[] = [];
  for (const s of spots) {
    const brand = s.brand ?? (r() < 0.7 ? Math.floor(r() * 7) : 7), color = new THREE.Color(s.color ?? (r() < 0.55 && brand < 7 ? BRANDS[brand][1] : PAINTS[Math.floor(r() * PAINTS.length)]));
    color.offsetHSL((r() - 0.5) * 0.02, (r() - 0.5) * 0.12 - 0.04, (r() - 0.5) * 0.06);
    const k = s.short ? 0.497 : 1;
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(s.x + (r() - 0.5) * 0.05, (s.y ?? 0) + s.level * (BOX.height + 0.012), s.z + (r() - 0.5) * 0.09), new THREE.Quaternion().setFromAxisAngle(UP, (s.yaw ?? 0) + (r() - 0.5) * 0.004), new THREE.Vector3(1, 1, k));
    const g = new THREE.BoxGeometry(BOX.width - 0.05, BOX.height, BOX.length - 0.06).translate(0, BOX.height / 2, 0).applyMatrix4(matrix); proxy.push(g);
    g.computeBoundingBox(); boxes.push(g.boundingBox!.clone());
    const id = `${Math.floor(s.z / (o.bin ?? 60))}|${o.near(s) ? 1 : 0}`; const list = bins.get(id) ?? []; list.push({ spot: s, matrix, color, brand }); bins.set(id, list);
  }
  const owned: { dispose(): void }[] = [fine.body, fine.steel, coarse.body, coarse.steel, body, steel, decal, atlas, quad, hull];
  for (const [id, list] of bins) {
    const near = id.endsWith('1'), src = near ? fine : coarse;
    for (const [g, m] of [[src.body, body], [src.steel, steel]] as const) {
      const mesh = new THREE.InstancedMesh(g, m, list.length); list.forEach((e, i) => { mesh.setMatrixAt(i, e.matrix); if (m === body) mesh.setColorAt(i, e.color); });
      mesh.receiveShadow = true; mesh.computeBoundingSphere(); mesh.name = 'container'; Object.assign(mesh.userData, { surface: 'metal', noCollide: true, bulletproof: false }); group.add(mesh); owned.push(mesh);
    }
    const silhouette = new THREE.InstancedMesh(hull, body, list.length);
    list.forEach((e, i) => { silhouette.setMatrixAt(i, e.matrix); silhouette.setColorAt(i, e.color); });
    silhouette.layers.set(HULL_LAYER);
    silhouette.castShadow = silhouette.receiveShadow = true;
    silhouette.computeBoundingSphere();
    hulls.add(silhouette); owned.push(silhouette);
    // Lettering: both long sides and the door
    const q = quad.clone(), n = list.length * 3, rect = new Float32Array(n * 4), mesh = new THREE.InstancedMesh(q, decal, n), m = new THREE.Matrix4();
    list.forEach((e, i) => {
      for (const [k, side] of [1, -1].entries()) {
        m.makeRotationY((side * Math.PI) / 2).multiply(new THREE.Matrix4().makeScale(11.2, 0.875, 1)).setPosition(side * (BOX.width / 2 - 0.006), 1.78, 0);
        mesh.setMatrixAt(i * 3 + k, m.premultiply(e.matrix)); rect.set([0, (e.brand * 160) / ATLAS, 1, 160 / ATLAS], (i * 3 + k) * 4);
      }
      m.makeScale(0.94, 1.65, 1).setPosition(0.53, 1.52, BOX.length / 2 - 0.075 + 0.045); mesh.setMatrixAt(i * 3 + 2, m.premultiply(e.matrix)); rect.set([((e.spot.level * 3 + i) % 8) / 8, 1290 / ATLAS, 1 / 8, 450 / ATLAS], (i * 3 + 2) * 4);
    });
    q.setAttribute('rect', new THREE.InstancedBufferAttribute(rect, 4)); mesh.computeBoundingSphere(); mesh.receiveShadow = true; mesh.renderOrder = 2; Object.assign(mesh.userData, { noCollide: true, bulletproof: false }); group.add(mesh); owned.push(mesh, q);
  }
  const pg = mergeGeometries(proxy.map((g) => g.toNonIndexed()), false)!; const pm = new THREE.MeshBasicMaterial({ visible: false });
  const p = new THREE.Mesh(pg, pm); p.userData.surface = 'metal'; p.name = 'container-stack'; owned.push(pg, pm);
  return { object: group, hulls, proxy: p, boxes, dispose: () => owned.forEach((d) => d.dispose()) };
}
