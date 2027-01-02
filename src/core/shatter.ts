/**
 * Breaks the organs on the path of the round into pieces. Each organ gets its own set of cells around the path. Its surface is cut
 * along them, the cuts get walls with the tissue inside, and hollow organs get an inner surface, so that an opening shows real
 * thickness. Close to the path the pieces are crushed, further out they come loose, and the outermost stay joined to the organ
 * and only gape. Nothing moves here: `cells` says how each piece will, and the shader in xray.ts carries it out.
 */
import * as THREE from 'three';
import { clamp, smooth } from './math';
import { KINDS, type Anatomy, type Kind, type Part, type Pierced } from '../actors/anatomy';

type Vec = THREE.Vector3;

/** How a tissue fails. Lengths in metres, `core` and `loose` as a part of the radius. */
export interface Tissue {
  /** As far as the damage goes, and the size of the pieces */
  radius: number; chunk: number;
  /** Crushed up to here, torn off up to here */
  core: number; loose: number;
  /** How wide the cracks gape, how far loose pieces are thrown across the path and along it before the tissue around them pushes back */
  gape: number; out: number; on: number;
  /** Thickness of the wall, 0 when solid */
  wall: number;
  /** Cells of the grid that knows inside from outside */
  grid: number;
}
const TISSUES: Record<Kind, Tissue> = {
  bone: { radius: 0.03, chunk: 0.0085, core: 0.14, loose: 0.8, gape: 0.002, out: 0.026, on: 0.05, wall: 0, grid: 0.0018 },
  cartilage: { radius: 0.02, chunk: 0.008, core: 0.2, loose: 0.7, gape: 0.003, out: 0.018, on: 0.036, wall: 0, grid: 0.0018 },
  brain: { radius: 0.072, chunk: 0.0165, core: 0.2, loose: 0.55, gape: 0.021, out: 0.02, on: 0.03, wall: 0, grid: 0.0036 },
  organ: { radius: 0.045, chunk: 0.014, core: 0.2, loose: 0.45, gape: 0.014, out: 0.022, on: 0.026, wall: 0, grid: 0.003 },
  heart: { radius: 0.058, chunk: 0.0165, core: 0.2, loose: 0.46, gape: 0.02, out: 0.03, on: 0.032, wall: 0.0095, grid: 0.003 },
  lung: { radius: 0.036, chunk: 0.0105, core: 0.26, loose: 0.5, gape: 0.008, out: 0.011, on: 0.016, wall: 0, grid: 0.003 },
  liver: { radius: 0.07, chunk: 0.018, core: 0.15, loose: 0.46, gape: 0.017, out: 0.026, on: 0.024, wall: 0, grid: 0.0036 },
  bowel: { radius: 0.045, chunk: 0.014, core: 0.22, loose: 0.42, gape: 0.014, out: 0.022, on: 0.026, wall: 0.0026, grid: 0.0024 },
  artery: { radius: 0.02, chunk: 0.007, core: 0.48, loose: 0.62, gape: 0.008, out: 0.016, on: 0.02, wall: 0.0017, grid: 0.0014 },
  vein: { radius: 0.02, chunk: 0.007, core: 0.48, loose: 0.62, gape: 0.008, out: 0.016, on: 0.02, wall: 0.0013, grid: 0.0014 },
  airway: { radius: 0.018, chunk: 0.007, core: 0.4, loose: 0.65, gape: 0.005, out: 0.016, on: 0.022, wall: 0.0016, grid: 0.0014 },
  nerve: { radius: 0.014, chunk: 0.006, core: 0.45, loose: 0.6, gape: 0.004, out: 0.012, on: 0.018, wall: 0, grid: 0.0014 },
};
export function tissueOf(part: Pick<Part, 'name' | 'kind' | 'seg'>): Tissue {
  const t = TISSUES[part.kind];
  if (part.name === 'skull') return { ...t, radius: 0.07, chunk: 0.018, core: 0.1, loose: 0.6, gape: 0.004, out: 0.016, on: 0.028, grid: 0.0026 };
  if (/^(stomach|bladder|gallbladder|oesophagus)/.test(part.name)) return { ...t, wall: 0.0036, grid: 0.0024 };
  if (/^(spleen|kidney)/.test(part.name)) return { ...t, radius: 0.055, chunk: 0.0145, grid: 0.0028 };
  if (/^(rib|clavicle|scapula)/.test(part.name)) return { ...t, radius: 0.024 };
  if (/^(upper|fore|thigh|calf)/.test(part.seg)) return { ...t, radius: 0.05, chunk: 0.0105, loose: 0.6, gape: 0.004 };
  if (/^(finger|hand)/.test(part.seg)) return { ...t, radius: 0.02, chunk: 0.006 };
  return t;
}

export const MAX_CELLS = 768;
const MAX_VERTICES = 200_000, MAX_INDEX = 900_000;
/** Cells reach further towards the camera than away from it: the wound opens on that side */
const LEAN = 0.36;
/** The pieces themselves are only a little longer that way */
const LONG = 0.68;
const SURFACE = 0, CUT = 1, LINING = 2;

/** Three smooth random numbers at once */
const LATTICE = (() => { const r = dice(7), a = new Float32Array(4096 * 3); for (let i = 0; i < a.length; i++) a[i] = r() * 2 - 1; return a; })();
function wobble(x: number, y: number, z: number, out: number[], scale: number, by: number): void {
  x *= scale; y *= scale; z *= scale;
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let f = x - i, g = y - j, h = z - k;
  f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); h = h * h * (3 - 2 * h);
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, d = c >> 2, w = by * (a ? f : 1 - f) * (b ? g : 1 - g) * (d ? h : 1 - h);
    const n = ((Math.imul(i + a, 73856093) ^ Math.imul(j + b, 19349663) ^ Math.imul(k + d, 83492791)) & 4095) * 3;
    out[0] += w * LATTICE[n]; out[1] += w * LATTICE[n + 1]; out[2] += w * LATTICE[n + 2];
  }
}
export function dice(seed: number): () => number {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** How deep a place lies under the surface of a closed mesh, near it: positive inside. Further in or out it stays at ± `most`. */
export class Depth {
  readonly most: number;
  private readonly n: [number, number, number];
  private data = new Float32Array(0);
  constructor(private readonly low: [number, number, number], high: [number, number, number], private readonly size: number, private readonly reach: number) {
    this.n = [0, 1, 2].map((a) => Math.max(2, Math.ceil((high[a] - low[a]) / size) + 1)) as [number, number, number];
    this.most = ((2 * Math.max(1, Math.round(reach / size)) + 1) * size) / 2;
  }

  /** Fills it from a mesh, a little at a time */
  *fill(points: Float32Array, triangles: ArrayLike<number>): Generator<void> {
    const { low, size, reach, n: [nx, ny, nz] } = this;
    // Where each column along the third axis enters and leaves the mesh
    const columns: number[][] = [];
    for (let t = 0; t < triangles.length; t += 3) {
      if (t % 6000 === 5997) yield;
      const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
      const ax = (points[a] - low[0]) / size, ay = (points[a + 1] - low[1]) / size, bx = (points[b] - low[0]) / size, by = (points[b + 1] - low[1]) / size, cx = (points[c] - low[0]) / size, cy = (points[c + 1] - low[1]) / size;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), x1 = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), y1 = Math.min(ny - 1, Math.floor(Math.max(ay, by, cy)));
      if (x0 > x1 || y0 > y1) continue;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-12) continue;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const u = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area, v = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area, w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        (columns[x + nx * y] ??= []).push((u * points[a + 2] + v * points[b + 2] + w * points[c + 2] - low[2]) / size, area > 0 ? 1 : -1);
      }
    }
    let data = new Float32Array(nx * ny * nz), other = new Float32Array(data.length);
    columns.forEach((list, at) => {
      const order = Array.from({ length: list.length / 2 }, (_, i) => i).sort((p, q) => list[p * 2] - list[q * 2]);
      let wind = 0;
      for (let i = 0; i < order.length - 1; i++) {
        wind += list[order[i] * 2 + 1];
        if (!wind) continue;
        const from = list[order[i] * 2] + 0.5, to = list[order[i + 1] * 2] + 0.5; // how much of each cell is filled
        for (let z = Math.max(0, Math.floor(from)); z < Math.min(nz, to); z++) data[at + nx * ny * z] += Math.min(to, z + 1) - Math.max(from, z);
      }
    });
    yield;
    // A mean over a box turns filled and empty into a slope across the surface
    const k = Math.max(1, Math.round(reach / size)), box = 2 * k + 1;
    for (const [step, count, a, na, b, nb] of [[1, nx, nx, ny, nx * ny, nz], [nx, ny, 1, nx, nx * ny, nz], [nx * ny, nz, 1, nx, nx, ny]]) {
      for (let p = 0; p < na; p++) for (let q = 0; q < nb; q++) {
        const o = p * a + q * b;
        let sum = 0;
        for (let i = -k; i < count; i++) {
          if (i + k < count) sum += data[o + (i + k) * step];
          if (i - k - 1 >= 0) sum -= data[o + (i - k - 1) * step];
          if (i >= 0) other[o + i * step] = sum / box;
        }
      }
      [data, other] = [other, data];
      yield;
    }
    this.data = data;
  }
  at(x: number, y: number, z: number): number {
    const { low, size, n: [nx, ny, nz], data } = this;
    x = (x - low[0]) / size; y = (y - low[1]) / size; z = (z - low[2]) / size;
    if (!(x >= 0 && y >= 0 && z >= 0 && x < nx - 1 && y < ny - 1 && z < nz - 1)) return -this.most;
    const i = x | 0, j = y | 0, k = z | 0, f = x - i, g = y - j, h = z - k, o = i + nx * (j + ny * k), p = o + nx * ny;
    const mix = (a: number) => (data[a] * (1 - f) + data[a + 1] * f) * (1 - g) + (data[a + nx] * (1 - f) + data[a + nx + 1] * f) * g;
    return (mix(o) * (1 - h) + mix(p) * h - 0.5) * 2 * this.most;
  }
}

/** Pieces of a polygon on the near side of the plane n·x = d. Points are [x, y, z, ...whatever is carried along]. */
export function cut(poly: number[][], nx: number, ny: number, nz: number, d: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], da = nx * a[0] + ny * a[1] + nz * a[2] - d, db = nx * b[0] + ny * b[1] + nz * b[2] - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db); out.push(a.map((v, c) => v + (b[c] - v) * t)); }
  }
  return out;
}

/** What the pieces are drawn from. `group` 0 is solid tissue, 1 lungs, 2 bone and cartilage. */
export class Shatter {
  readonly position = new Float32Array(MAX_VERTICES * 3);
  readonly normal = new Float32Array(MAX_VERTICES * 3);
  readonly color = new Uint8Array(MAX_VERTICES * 4);
  readonly info = new Uint8Array(MAX_VERTICES * 4);
  /** Cell, depth under the surface (0 to 1: through the wall, or the first centimetre), surface | cut | lining, how far the cell moves here */
  readonly shard = new Float32Array(MAX_VERTICES * 4);
  readonly index = new Uint32Array(MAX_INDEX);
  /** Per cell: middle; the furthest it is moved and how loose (0 joined, 1 off); how far it turns and whether it is crushed */
  readonly cells = new Float32Array(MAX_CELLS * 12);
  readonly ranges: [from: number, count: number][] = [[0, 0], [0, 0], [0, 0]];
  count = 0;
  cellCount = 0;
  private readonly lists: number[][] = [[], [], []];
  private readonly seen: Int32Array;
  private readonly seenCell: Int16Array;

  constructor(private readonly anatomy: Anatomy) {
    this.seen = new Int32Array(anatomy.count);
    this.seenCell = new Int16Array(anatomy.count);
  }

  reset(): void {
    this.count = this.cellCount = 0;
    for (const l of this.lists) l.length = 0;
    for (const r of this.ranges) r[0] = r[1] = 0;
  }

  /**
   * Organ by organ: takes a few milliseconds between two steps. `eye` is the direction to the camera, square to the path.
   * `taken` is told which triangles of the whole organ these pieces replace.
   */
  *run(pierced: Pierced[], position: Float32Array, normal: Float32Array, info: Uint8Array, dir: Vec, eye: Vec, taken: (part: Part, triangle: number) => void, seed = 1): Generator<void> {
    const random = dice(seed), jobs: { parts: Part[]; from: number; to: number; tissue: Tissue }[] = [];
    for (const p of pierced) {
      // The lobes of the brain tear as one
      const brain = p.part.kind === 'brain' && jobs.find((j) => j.parts[0].kind === 'brain');
      if (brain) { brain.from = Math.min(brain.from, p.from); brain.to = Math.max(brain.to, p.to); continue; }
      jobs.push({ parts: p.part.kind === 'brain' ? this.anatomy.parts.filter((o) => o.kind === 'brain') : [p.part], from: p.from, to: p.to, tissue: tissueOf(p.part) });
    }
    for (const j of jobs) yield* this.organ(j.parts, j.from, j.to, j.tissue, position, normal, info, dir, eye, taken, random);
    let n = 0;
    this.lists.forEach((list, g) => { const room = Math.min(list.length, MAX_INDEX - n); for (let i = 0; i < room; i++) this.index[n + i] = list[i]; this.ranges[g] = [n, room]; n += room; });
  }

  private *organ(parts: Part[], from: number, to: number, tissue: Tissue, position: Float32Array, normal: Float32Array, info: Uint8Array, dir: Vec, eye: Vec, taken: (part: Part, triangle: number) => void, random: () => number): Generator<void> {
    const { radius, chunk, wall, grid } = tissue, { index, color } = this.anatomy, side = new THREE.Vector3().crossVectors(dir, eye).normalize();
    const list = this.lists[parts[0].kind === 'lung' ? 1 : parts[0].kind === 'bone' || parts[0].kind === 'cartilage' ? 2 : 0], colors = color.array as Uint8Array;
    // u across, v towards the camera, s along the path; q is the same space bent, so that flat cells become ragged pieces
    const bend = (u: number, v: number, s: number, out: number[]) => {
      out[0] = u; out[1] = v > 0 ? v * LONG : v; out[2] = s;
      wobble(u, v, s, out, 0.75 / chunk, chunk * 0.4); wobble(u, v, s, out, 2.6 / chunk, chunk * 0.15);
    };
    const reach = (q: ArrayLike<number>) => Math.hypot(q[0], q[1] > 0 ? q[1] * (LEAN / LONG) : q[1], Math.max(from - q[2], q[2] - to, 0)) / radius;
    const fall = (m: number) => 1 - smooth(0.25, 1, m);

    /* ---- The organ in this space, as far as it is near */
    const ids = new Map<number, number>(), local: number[] = [], triangles: number[] = [], where: [Part, number][] = [];
    const wide = radius * 1.25, front = Math.min(wide / LEAN, 0.16);
    for (const part of parts) for (let t = part.from; t < part.to; t += 3) {
      const a: number[] = [];
      let out = 0;
      for (let k = 0; k < 3; k++) {
        const i = index[t + k];
        let id = ids.get(i);
        if (id === undefined) {
          const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
          ids.set(i, id = local.length / 3);
          local.push(x * side.x + y * side.y + z * side.z, x * eye.x + y * eye.y + z * eye.z, x * dir.x + y * dir.y + z * dir.z);
        }
        const u = local[id * 3], v = local[id * 3 + 1];
        a.push(id);
        if (k === 0) out = (u < -wide ? 1 : 0) | (u > wide ? 2 : 0) | (v < -wide ? 4 : 0) | (v > front ? 8 : 0);
        else out &= (u < -wide ? 1 : 0) | (u > wide ? 2 : 0) | (v < -wide ? 4 : 0) | (v > front ? 8 : 0);
      }
      if ((t - part.from) % 9000 === 8997) yield;
      if (!out) { triangles.push(a[0], a[1], a[2]); where.push([part, t]); }
    }
    if (!triangles.length) return;
    const points = Float32Array.from(local), pad = radius * 0.7;
    const source = new Int32Array(points.length / 3);
    for (const [i, id] of ids) source[id] = i;
    const low: [number, number, number] = [-wide, -wide, from - pad], high: [number, number, number] = [wide, front, to + pad], soft = wall ? wall * 1.3 : Math.min(0.006, grid * 2);
    yield;
    // No larger than the organ
    for (let c = 0; c < 3; c++) {
      let least = Infinity, most = -Infinity;
      for (const id of triangles) { const v = points[id * 3 + c]; if (v < least) least = v; if (v > most) most = v; }
      low[c] = Math.max(low[c], least - soft * 1.5 - grid); high[c] = Math.min(high[c], most + soft * 1.5 + grid);
    }
    const depth = new Depth(low, high, grid, soft);
    yield* depth.fill(points, triangles);
    yield;

    /* ---- Cells: small at the path, larger further out */
    const seeds: number[][] = [], first = this.cellCount, p = [0, 0, 0];
    for (let tries = 0, n = Math.round(260 + ((to - from) / chunk) * 90); tries < n && seeds.length < 120 && first + seeds.length < MAX_CELLS; tries++) {
      const m = random() ** 0.6 * 1.2, a = random() * Math.PI * 2, s = from - chunk * 0.6 + random() * (to - from + chunk * 1.2);
      const u = Math.cos(a) * m * radius, w = Math.sin(a) * m * radius, v = w > 0 ? w / LEAN : w, x = v > 0 ? v * LONG : v, d = depth.at(u, v, s);
      if (d < -chunk * 0.15 || (wall && d > wall * 1.15 && m > 0.2)) continue;
      const gap = chunk * (0.72 + 0.85 * m);
      if (seeds.some((o) => (o[0] - u) ** 2 + (o[1] - x) ** 2 + (o[2] - s) ** 2 < gap * gap)) continue;
      seeds.push([u, x, s, m]);
    }
    if (seeds.length < 2) {
      // A thin part, hardly touched: cut it where the round passes
      seeds.length = 0;
      const middle = (from + to) / 2;
      for (const [u, w] of [[0, 0], [radius * 0.5, 0], [-radius * 0.5, 0], [0, radius * 0.5], [0, -radius * 0.5]]) if (first + seeds.length < MAX_CELLS) seeds.push([u, w, middle, Math.hypot(u, w) / radius]);
    }
    if (!seeds.length) return;
    this.cellCount += seeds.length;
    const way = new THREE.Vector3(), turn = new THREE.Vector3();
    const bone = list === this.lists[2];
    seeds.forEach(([u, x, s, m], i) => {
      const v = x > 0 ? x / LONG : x, w = v > 0 ? v * LEAN : v, o = (first + i) * 12, r = Math.hypot(u, w) || 1, jitter = () => 0.55 + random() * 0.9;
      const crushed = m < tissue.core, loose = crushed || (m < tissue.loose * (0.75 + 0.5 * random()));
      // In front of the path pieces part to both sides, which opens the view
      let across = u / r, ahead = w / r;
      if (ahead > 0) { across = Math.sign(u || random() - 0.5) * (Math.abs(across) + ahead * 1.1); ahead *= 0.25; }
      way.set(0, 0, 0).addScaledVector(side, across).addScaledVector(eye, ahead).normalize();
      if (loose) {
        const late = (s - from) / Math.max(to - from, 1e-3);
        way.multiplyScalar(tissue.out * jitter()).addScaledVector(dir, tissue.on * jitter() * (0.35 + 0.65 * late)).add(turn.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(tissue.out * 0.7));
      } else way.multiplyScalar(tissue.gape * jitter() * (w > 0 ? 1.45 : 1)).addScaledVector(dir, tissue.gape * 0.5 * (random() - 0.3));
      turn.set(random() - 0.5, random() - 0.5, random() - 0.5).normalize().multiplyScalar(loose ? (bone ? 2.6 : 1) * jitter() : 0);
      const c = new THREE.Vector3().addScaledVector(side, u).addScaledVector(eye, v).addScaledVector(dir, s);
      this.cells.set([c.x, c.y, c.z, m, way.x, way.y, way.z, loose ? 1 : 0, turn.x, turn.y, turn.z, crushed ? 1 : 0], o);
    });

    /* ---- The surface, cut along the cells */
    const n = points.length / 3, Q = new Float32Array(n * 3), M = new Float32Array(n), owner = new Int16Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      if (i % 1200 === 1199) yield;
      const u = points[i * 3], v = points[i * 3 + 1], s = points[i * 3 + 2], slack = radius * 1.2;
      if (Math.abs(u) > slack || v < -slack || v * LEAN > slack || s < from - slack || s > to + slack) { p[0] = u; p[1] = v > 0 ? v * LONG : v; p[2] = s; } // too far out to matter
      else bend(u, v, s, p);
      Q[i * 3] = p[0]; Q[i * 3 + 1] = p[1]; Q[i * 3 + 2] = p[2]; M[i] = reach(p);
      let best = Infinity;
      for (let c = 0; c < seeds.length; c++) { const o = seeds[c], d = (o[0] - p[0]) ** 2 + (o[1] - p[1]) ** 2 + (o[2] - p[2]) ** 2; if (d < best) { best = d; owner[i] = c; } }
    }
    const k = KINDS.indexOf(parts[0].kind), marks = info, V = 14;
    const corner = (id: number): number[] => {
      const i = source[id], o = i * 3;
      return [Q[id * 3], Q[id * 3 + 1], Q[id * 3 + 2], position[o], position[o + 1], position[o + 2], normal[o], normal[o + 1], normal[o + 2], colors[i * 4], colors[i * 4 + 1], colors[i * 4 + 2], colors[i * 4 + 3], M[id]];
    };
    const put = (c: number[], cell: number, sort: number, deep: number, ghost: number, solid: number): number => {
      const i = this.count;
      if (i >= MAX_VERTICES) return -1;
      this.count++;
      const o = i * 3, q = i * 4, { position: P, normal: N, color: C, info: I, shard: S } = this;
      P[o] = c[3]; P[o + 1] = c[4]; P[o + 2] = c[5]; N[o] = c[6]; N[o + 1] = c[7]; N[o + 2] = c[8];
      C[q] = c[9]; C[q + 1] = c[10]; C[q + 2] = c[11]; C[q + 3] = c[12]; I[q] = k; I[q + 1] = 255; I[q + 2] = ghost; I[q + 3] = solid;
      S[q] = first + cell; S[q + 1] = deep; S[q + 2] = sort; S[q + 3] = fall(c[V - 1]);
      return i;
    };
    const lined = (c: number[], cell: number, ghost: number, solid: number) => { const d = inwards(c); return put(d, cell, LINING, d[V], ghost, solid); };
    const face = (a: number, b: number, c: number) => { if (a >= 0 && b >= 0 && c >= 0) list.push(a, b, c); };
    /** The inner side of a wall, as far in as there is room */
    const inwards = (c: number[]): number[] => {
      const x = c[3], y = c[4], z = c[5], l = Math.hypot(c[6], c[7], c[8]) || 1, nx = c[6] / l, ny = c[7] / l, nz = c[8] / l;
      let w = wall;
      for (let i = 0; i < 2; i++) {
        const X = x - nx * w, Y = y - ny * w, Z = z - nz * w;
        if (depth.at(X * side.x + Y * side.y + Z * side.z, X * eye.x + Y * eye.y + Z * eye.z, X * dir.x + Y * dir.y + Z * dir.z) > w * 0.6) break;
        w *= 0.55;
      }
      const d = c.slice();
      d.push(depth.at((x - nx * w) * side.x + (y - ny * w) * side.y + (z - nz * w) * side.z, (x - nx * w) * eye.x + (y - ny * w) * eye.y + (z - nz * w) * eye.z, (x - nx * w) * dir.x + (y - ny * w) * dir.y + (z - nz * w) * dir.z) / wall);
      d[3] = x - nx * w; d[4] = y - ny * w; d[5] = z - nz * w; d[6] = -nx; d[7] = -ny; d[8] = -nz;
      return d;
    };
    const whole = (id: number, cell: number, ghost: number, solid: number): number => {
      const i = source[id];
      if (this.seenCell[i] === cell && this.seen[i] >= start) return this.seen[i];
      this.seenCell[i] = cell;
      const at = put(corner(id), cell, SURFACE, 0, ghost, solid);
      if (wall) lined(corner(id), cell, ghost, solid); // always the next one
      return (this.seen[i] = at);
    };
    const start = this.count;
    for (const part of parts) for (let t = part.from; t < part.to; t++) this.seen[index[t]] = -1;
    for (let t = 0; t < triangles.length; t += 3) {
      if (t % 1500 === 1497) yield;
      const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2];
      if (Math.min(M[a], M[b], M[c]) > 1.02) continue;
      const src = source[a] * 4, ghost = marks[src + 2], solid = marks[src + 3];
      taken(...where[t / 3]);
      if (this.count > MAX_VERTICES - 24) continue;
      const near = [...new Set([owner[a], owner[b], owner[c]])];
      if (near.length === 1) {
        const x = whole(a, near[0], ghost, solid), y = whole(b, near[0], ghost, solid), z = whole(c, near[0], ghost, solid);
        face(x, y, z);
        if (wall) face(x + 1, z + 1, y + 1);
        continue;
      }
      const corners = [corner(a), corner(b), corner(c)];
      for (const cell of near) {
        let poly = corners;
        for (const o of near) if (o !== cell) poly = this.nearer(poly, seeds[cell], seeds[o]);
        if (poly.length < 3) continue;
        const ring = poly.map((v) => put(v, cell, SURFACE, 0, ghost, solid));
        for (let i = 2; i < ring.length; i++) face(ring[0], ring[i - 1], ring[i]);
        if (!wall) continue;
        const inner = poly.map((v) => lined(v, cell, ghost, solid));
        for (let i = 2; i < inner.length; i++) face(inner[0], inner[i], inner[i - 1]);
      }
    }
    yield;

    /* ---- The walls of the cuts: each belongs to the two cells beside it */
    const edge = radius * 1.05, fine = clamp(chunk * 0.36, 0.0028, 0.0062);
    const src = index[parts[0].from] * 4, ghost = marks[src + 2], solid = marks[src + 3];
    const scale = wall || Math.min(0.01, depth.most * 0.98);
    for (let i = 0; i < seeds.length; i++) {
      for (let j = i + 1; j < seeds.length; j++) {
        const A = seeds[i], B = seeds[j], N = new THREE.Vector3(B[0] - A[0], B[1] - A[1], B[2] - A[2]), apart = N.length();
        if (apart > radius * 1.6) continue;
        N.divideScalar(apart);
        const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2], e = new THREE.Vector3(Math.abs(N.x) < 0.6 ? 1 : 0, Math.abs(N.x) < 0.6 ? 0 : 1, 0).cross(N).normalize(), f = N.clone().cross(e);
        let poly: number[][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => [0, 1, 2].map((c) => mid[c] + (e.getComponent(c) * x + f.getComponent(c) * y) * radius * 4));
        for (const [x, y, d] of [[1, 0, edge], [-1, 0, edge], [0, 1, Math.min(edge / LEAN, front) * LONG], [0, -1, edge]]) poly = cut(poly, x, y, 0, d);
        poly = cut(cut(poly, 0, 0, 1, to + pad), 0, 0, -1, pad - from);
        for (let o = 0; o < seeds.length && poly.length > 2; o++) if (o !== i && o !== j) poly = this.nearer(poly, A, seeds[o]);
        if (poly.length > 2) this.wall(poly, fine, (q, out) => {
          // Back from the bent space
          const at = [q[0], q[1] > 0 ? q[1] / LONG : q[1], q[2]], b = [0, 0, 0];
          for (let r = 0; r < 3; r++) { bend(at[0], at[1], at[2], b); const dv = q[1] - b[1]; at[0] += q[0] - b[0]; at[1] += at[1] > 0 ? dv / LONG : dv; at[2] += q[2] - b[2]; }
          const deep = depth.at(at[0], at[1], at[2]);
          out.push(at[0] * side.x + at[1] * eye.x + at[2] * dir.x, at[0] * side.y + at[1] * eye.y + at[2] * dir.y, at[0] * side.z + at[1] * eye.z + at[2] * dir.z, deep / scale, reach(q));
        }, wall ? 1 : 1e9, (corners, ids) => {
          if (this.count + corners.length * 2 > MAX_VERTICES) return;
          const normals = corners.map(() => new THREE.Vector3()), a = new THREE.Vector3(), b = new THREE.Vector3();
          for (let t = 0; t < ids.length; t += 3) {
            const [x, y, z] = [corners[ids[t]], corners[ids[t + 1]], corners[ids[t + 2]]];
            a.set(y[3] - x[3], y[4] - x[4], y[5] - x[5]).cross(b.set(z[3] - x[3], z[4] - x[4], z[5] - x[5]));
            for (let c = 0; c < 3; c++) normals[ids[t + c]].add(a);
          }
          for (const [cell, sign] of [[i, 1], [j, -1]]) {
            const base = this.count;
            corners.forEach((c, x) => { const m = normals[x].clone().normalize().multiplyScalar(sign); put([0, 0, 0, c[3], c[4], c[5], m.x, m.y, m.z, 255, 255, 255, 190, c[7]], cell, CUT, wall ? c[6] : Math.min(c[6], 1), ghost, solid); });
            for (let t = 0; t < ids.length; t += 3) { if (sign > 0) list.push(base + ids[t], base + ids[t + 1], base + ids[t + 2]); else list.push(base + ids[t], base + ids[t + 2], base + ids[t + 1]); }
          }
        });
      }
      if (i % 5 === 4) yield;
    }
    yield;
  }

  /** The part of a polygon that lies nearer to `a` than to `b` */
  private nearer(poly: number[][], a: number[], b: number[]): number[][] {
    const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
    return cut(poly, x, y, z, (x * (a[0] + b[0]) + y * (a[1] + b[1]) + z * (a[2] + b[2])) / 2);
  }

  /** A flat polygon as small triangles, moved by `place`. Leaves out what lies outside the organ or within its hollow. */
  private wall(poly: number[][], fine: number, place: (q: number[], out: number[]) => void, most: number, done: (corners: number[][], ids: number[]) => void): void {
    const corners: number[][] = [], ids: number[] = [], middles = new Map<number, number>();
    const add = (q: number[]) => { const c = [q[0], q[1], q[2]]; place(q, c); corners.push(c); return corners.length - 1; };
    const ring = poly.map((q) => add(q)), length = (a: number, b: number) => Math.hypot(corners[a][0] - corners[b][0], corners[a][1] - corners[b][1], corners[a][2] - corners[b][2]);
    const split = (a: number, b: number, c: number): void => {
      const ab = length(a, b), bc = length(b, c), ca = length(c, a), l = Math.max(ab, bc, ca);
      if (l > fine * 1.5) {
        if (l === bc && l > ab) return split(b, c, a);
        if (l === ca && l > ab && l > bc) return split(c, a, b);
        const key = a < b ? a * 65536 + b : b * 65536 + a;
        let m = middles.get(key);
        if (m === undefined) middles.set(key, m = add([0, 1, 2].map((i) => (corners[a][i] + corners[b][i]) / 2)));
        split(a, m, c); split(m, b, c);
        return;
      }
      const deep = [corners[a][6], corners[b][6], corners[c][6]];
      if (Math.max(...deep) < 0 || Math.min(...deep) > most || Math.min(corners[a][7], corners[b][7], corners[c][7]) > 1) return;
      ids.push(a, b, c);
    };
    for (let i = 2; i < ring.length; i++) split(ring[0], ring[i - 1], ring[i]);
    if (!ids.length) return;
    const used = new Map<number, number>(), kept: number[][] = [];
    done(kept, ids.map((i) => { let n = used.get(i); if (n === undefined) { used.set(i, n = kept.length); kept.push(corners[i]); } return n; }));
  }
}
