/** Batches primitive shapes into one mesh per material. UVs are in metres. */
import * as THREE from 'three';
import type { SurfaceKind } from '../core/types';

interface Buf { p: number[]; n: number[]; u: number[]; c: number[]; i: number[]; extra: number[] }
export type Vec3 = [number, number, number];
export interface PartStyle { material: THREE.Material; surface: SurfaceKind; bulletproof?: boolean; breakable?: boolean; castShadow?: boolean; /** has the 4-component `room` attribute */ room?: boolean }

export class Geo {
  private bufs = new Map<string, Buf>();
  private stack: THREE.Matrix4[] = [];
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3(); private nm = new THREE.Matrix3();
  /** Vertex colour multiplier for the following shapes (dirt, ageing) */
  tone = 1;
  push(x = 0, y = 0, z = 0, rotY = 0, rotX = 0, rotZ = 0): this { this.stack.push(this.m.clone()); this.m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ')).setPosition(x, y, z)); this.nm.setFromMatrix4(this.m); return this; }
  pop(): this { this.m.copy(this.stack.pop()!); this.nm.setFromMatrix4(this.m); return this; }
  private buf(k: string): Buf { let b = this.bufs.get(k); if (!b) this.bufs.set(k, (b = { p: [], n: [], u: [], c: [], i: [], extra: [] })); return b; }
  vert(b: Buf, x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.v.set(x, y, z).applyMatrix4(this.m); b.p.push(this.v.x, this.v.y, this.v.z); this.v.set(nx, ny, nz).applyMatrix3(this.nm).normalize(); b.n.push(this.v.x, this.v.y, this.v.z); b.u.push(u, v); b.c.push(this.tone, this.tone, this.tone); return b.p.length / 3 - 1;
  }
  /** Quad a-b-c-d counter-clockwise seen from the front, UVs in metres starting at (u0, v0). `room` fills the interior-mapping attribute. */
  quad(k: string, a: Vec3, b: Vec3, c: Vec3, d: Vec3, u0 = 0, v0 = 0, uv?: [number, number][], room?: [number, number, number, number][]): void {
    const f = this.buf(k), ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2], gx = d[0] - a[0], gy = d[1] - a[1], gz = d[2] - a[2];
    let nx = ey * gz - ez * gy, ny = ez * gx - ex * gz, nz = ex * gy - ey * gx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; const w = Math.hypot(ex, ey, ez), h = Math.hypot(gx, gy, gz);
    const t = uv ?? [[u0, v0], [u0 + w, v0], [u0 + w, v0 + h], [u0, v0 + h]]; const s = [a, b, c, d].map((p, q) => this.vert(f, p[0], p[1], p[2], nx, ny, nz, t[q][0], t[q][1]));
    if (room) for (const r of room) f.extra.push(...r);
    f.i.push(s[0], s[1], s[2], s[0], s[2], s[3]);
  }
  tri(k: string, a: Vec3, b: Vec3, c: Vec3, uv?: [number, number][]): void {
    const f = this.buf(k), e = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), g = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]), n = e.clone().cross(g).normalize(), t = uv ?? [[a[0] + a[2], a[1]], [b[0] + b[2], b[1]], [c[0] + c[2], c[1]]];
    const s = [a, b, c].map((p, q) => this.vert(f, p[0], p[1], p[2], n.x, n.y, n.z, t[q][0], t[q][1])); f.i.push(...s);
  }
  /** Box by centre-bottom position. `bevel` rounds the vertical and horizontal edges with one chamfer. skip: any of 'x-','x+','y-','y+','z-','z+' */
  box(k: string, x: number, y: number, z: number, w: number, h: number, d: number, o: { bevel?: number; skip?: string[]; rotY?: number; rotX?: number; rotZ?: number } = {}): void {
    if (o.rotY || o.rotX || o.rotZ) { this.push(x, y, z, o.rotY ?? 0, o.rotX ?? 0, o.rotZ ?? 0); this.box(k, 0, 0, 0, w, h, d, { bevel: o.bevel, skip: o.skip }); this.pop(); return; }
    const X = w / 2, Z = d / 2, s = new Set(o.skip ?? []), e = Math.min(o.bevel ?? 0, X * 0.9, Z * 0.9, h * 0.45), x0 = x - X, x1 = x + X, y0 = y, y1 = y + h, z0 = z - Z, z1 = z + Z, ux = x0, uz = z0;
    if (!s.has('z+')) this.quad(k, [x0 + e, y0 + e, z1], [x1 - e, y0 + e, z1], [x1 - e, y1 - e, z1], [x0 + e, y1 - e, z1], ux, y0);
    if (!s.has('z-')) this.quad(k, [x1 - e, y0 + e, z0], [x0 + e, y0 + e, z0], [x0 + e, y1 - e, z0], [x1 - e, y1 - e, z0], ux, y0);
    if (!s.has('x+')) this.quad(k, [x1, y0 + e, z1 - e], [x1, y0 + e, z0 + e], [x1, y1 - e, z0 + e], [x1, y1 - e, z1 - e], uz, y0);
    if (!s.has('x-')) this.quad(k, [x0, y0 + e, z0 + e], [x0, y0 + e, z1 - e], [x0, y1 - e, z1 - e], [x0, y1 - e, z0 + e], uz, y0);
    if (!s.has('y+')) this.quad(k, [x0 + e, y1, z1 - e], [x1 - e, y1, z1 - e], [x1 - e, y1, z0 + e], [x0 + e, y1, z0 + e], ux, uz);
    if (!s.has('y-')) this.quad(k, [x0 + e, y0, z0 + e], [x1 - e, y0, z0 + e], [x1 - e, y0, z1 - e], [x0 + e, y0, z1 - e], ux, uz);
    if (e > 0) {
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { const ax = x + sx * X, az = z + sz * Z, p: Vec3 = [ax - sx * e, y0 + e, az], q: Vec3 = [ax, y0 + e, az - sz * e], P: Vec3 = [p[0], y1 - e, p[2]], R: Vec3 = [q[0], y1 - e, q[2]]; if (sx * sz > 0) this.quad(k, p, q, R, P); else this.quad(k, q, p, P, R);
        const T: Vec3 = [ax - sx * e, y1, az - sz * e], B: Vec3 = [ax - sx * e, y0, az - sz * e]; if (sx * sz > 0) { this.tri(k, P, R, T); this.tri(k, q, p, B); } else { this.tri(k, R, P, T); this.tri(k, p, q, B); } }
      this.quad(k, [x0 + e, y1 - e, z1], [x1 - e, y1 - e, z1], [x1 - e, y1, z1 - e], [x0 + e, y1, z1 - e]); this.quad(k, [x1 - e, y1 - e, z0], [x0 + e, y1 - e, z0], [x0 + e, y1, z0 + e], [x1 - e, y1, z0 + e]);
      this.quad(k, [x1, y1 - e, z1 - e], [x1, y1 - e, z0 + e], [x1 - e, y1, z0 + e], [x1 - e, y1, z1 - e]); this.quad(k, [x0, y1 - e, z0 + e], [x0, y1 - e, z1 - e], [x0 + e, y1, z1 - e], [x0 + e, y1, z0 + e]);
      this.quad(k, [x0 + e, y0, z1 - e], [x1 - e, y0, z1 - e], [x1 - e, y0 + e, z1], [x0 + e, y0 + e, z1]); this.quad(k, [x1 - e, y0, z0 + e], [x0 + e, y0, z0 + e], [x0 + e, y0 + e, z0], [x1 - e, y0 + e, z0]);
      this.quad(k, [x1 - e, y0, z1 - e], [x1 - e, y0, z0 + e], [x1, y0 + e, z0 + e], [x1, y0 + e, z1 - e]); this.quad(k, [x0 + e, y0, z0 + e], [x0 + e, y0, z1 - e], [x0, y0 + e, z1 - e], [x0, y0 + e, z0 + e]);
    }
  }
  /** Round bar between two points */
  tube(k: string, a: Vec3, b: Vec3, r: number, sides = 8, r2 = r, caps = false): void {
    const f = this.buf(k), A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), L = D.length(); if (L < 1e-5) return; D.divideScalar(L);
    const S = new THREE.Vector3().crossVectors(Math.abs(D.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), D).normalize(), W = new THREE.Vector3().crossVectors(D, S), st: number[] = [];
    for (let j = 0; j <= sides; j++) { const t = (j / sides) * Math.PI * 2, nx = S.x * Math.cos(t) + W.x * Math.sin(t), ny = S.y * Math.cos(t) + W.y * Math.sin(t), nz = S.z * Math.cos(t) + W.z * Math.sin(t); st.push(this.vert(f, a[0] + nx * r, a[1] + ny * r, a[2] + nz * r, nx, ny, nz, (j / sides) * r * 6.28, 0), this.vert(f, b[0] + nx * r2, b[1] + ny * r2, b[2] + nz * r2, nx, ny, nz, (j / sides) * r * 6.28, L)); }
    for (let j = 0; j < sides; j++) { const q = j * 2; f.i.push(st[q], st[q + 2], st[q + 1], st[q + 1], st[q + 2], st[q + 3]); }
    if (caps) for (const e of [0, 1]) { const c = e ? b : a, s = e ? 1 : -1, rr = e ? r2 : r, m = this.vert(f, c[0], c[1], c[2], D.x * s, D.y * s, D.z * s, 0, 0); const ring: number[] = []; for (let j = 0; j <= sides; j++) { const t = (j / sides) * Math.PI * 2; ring.push(this.vert(f, c[0] + (S.x * Math.cos(t) + W.x * Math.sin(t)) * rr, c[1] + (S.y * Math.cos(t) + W.y * Math.sin(t)) * rr, c[2] + (S.z * Math.cos(t) + W.z * Math.sin(t)) * rr, D.x * s, D.y * s, D.z * s, Math.cos(t) * rr, Math.sin(t) * rr)); } for (let j = 0; j < sides; j++) if (e) f.i.push(m, ring[j], ring[j + 1]); else f.i.push(m, ring[j + 1], ring[j]); }
  }
  /** Polyline tube, e.g. pipes and cables */
  pipe(k: string, pts: Vec3[], r: number, sides = 8): void { for (let i = 0; i + 1 < pts.length; i++) this.tube(k, pts[i], pts[i + 1], r, sides); }
  /** Merge an existing geometry (position, normal, uv) */
  add(k: string, g: THREE.BufferGeometry, uvScale = 1): void { const f = this.buf(k), s = f.p.length / 3, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv; for (let i = 0; i < P.count; i++) this.vert(f, P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), (U?.getX(i) ?? 0) * uvScale, (U?.getY(i) ?? 0) * uvScale); if (g.index) for (let i = 0; i < g.index.count; i++) f.i.push(s + g.index.getX(i)); else for (let i = 0; i < P.count; i++) f.i.push(s + i); }
  has(k: string): boolean { return this.bufs.has(k); }
  build(styles: Record<string, PartStyle>, name = 'kit'): THREE.Group {
    const g = new THREE.Group(); g.name = name;
    for (const [k, b] of this.bufs) {
      const s = styles[k]; if (!s) throw new Error(`Geo: no style for "${k}"`); const q = new THREE.BufferGeometry();
      q.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3)); q.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3)); q.setAttribute('uv', new THREE.Float32BufferAttribute(b.u, 2)); q.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3)); if (s.room) q.setAttribute('room', new THREE.Float32BufferAttribute(b.extra, 4)); q.setIndex(b.i);
      const m = new THREE.Mesh(q, s.material); m.name = k; m.castShadow = s.castShadow ?? true; m.receiveShadow = true; m.userData.surface = s.surface; if (s.bulletproof === false) m.userData.bulletproof = false; if (s.breakable) m.userData.breakable = true; g.add(m);
    }
    return g;
  }
}
export function disposeGroup(g: THREE.Object3D): void { g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.userData.shared) m.geometry.dispose(); }); }
