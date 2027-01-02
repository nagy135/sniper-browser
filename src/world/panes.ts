import * as THREE from 'three';

/** One window or lamp lens of a model */
export interface Pane { geometry: THREE.BufferGeometry; box: THREE.Box3; /** Index into `groups` */ group: number; /** Windscreens are laminated and stay in the frame */ laminated: boolean }
/** `of`: the pane of every vertex */
export interface Panes { list: Pane[]; of: Uint16Array }

/**
 * Finds the separate windows in merged glass. `groups` are the ends of parts in the index (body, doors), whose windows never join
 * even where they touch. Runs once per model while loading.
 */
export function findPanes(source: THREE.BufferGeometry, groups: number[]): Panes {
  const p = source.attributes.position, index = source.index!, parent: number[] = [], weld = new Uint32Array(p.count), v = new THREE.Vector3();
  const root = (a: number): number => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  let from = 0;
  for (const end of groups) {
    const ids = new Map<string, number>();
    for (let i = from; i < end; i++) {
      const j = index.getX(i), key = `${Math.round(p.getX(j) * 500)},${Math.round(p.getY(j) * 500)},${Math.round(p.getZ(j) * 500)}`;
      let id = ids.get(key); if (id === undefined) { ids.set(key, (id = parent.length)); parent.push(id); }
      weld[j] = id;
    }
    for (let i = from; i < end; i += 3) { const a = weld[index.getX(i)]; for (const k of [1, 2]) parent[root(a)] = root(weld[index.getX(i + k)]); }
    from = end;
  }
  const names = new Map<number, number>(), of = new Uint16Array(p.count), triangles: number[][] = [], boxes: THREE.Box3[] = [], group: number[] = [];
  for (let i = 0; i < index.count; i++) {
    const j = index.getX(i), r = root(weld[j]); let n = names.get(r);
    if (n === undefined) { names.set(r, (n = triangles.length)); triangles.push([]); boxes.push(new THREE.Box3()); group.push(groups.findIndex((end) => i < end)); }
    of[j] = n; triangles[n].push(j); boxes[n].expandByPoint(v.fromBufferAttribute(p, j));
  }
  const list = triangles.map((t, n) => {
    const geometry = new THREE.BufferGeometry(), box = boxes[n];
    for (const [k, a] of Object.entries(source.attributes)) geometry.setAttribute(k, a);
    geometry.setIndex(t); geometry.boundingBox = box.clone(); geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    return { geometry, box, group: group[n], laminated: box.min.x < -0.35 && box.max.x > 0.35 && box.min.z > 0 };
  });
  return { list, of };
}

/** The same glass without the broken panes. `reuse` is filled again: disposing it would take the shared vertices along. */
export function withoutPanes(source: THREE.BufferGeometry, of: Uint16Array, gone: ReadonlySet<number>, reuse?: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = reuse ?? new THREE.BufferGeometry(), from = source.index!;
  if (!reuse) {
    for (const [k, a] of Object.entries(source.attributes)) g.setAttribute(k, a);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(from.count), 1)); g.boundingBox = source.boundingBox; g.boundingSphere = source.boundingSphere;
  }
  const left = g.index!; let n = 0; for (let i = 0; i < from.count; i++) { const j = from.getX(i); if (!gone.has(of[j])) left.setX(n++, j); }
  left.needsUpdate = true; g.setDrawRange(0, n); return g;
}

export function nearest(list: Pane[], at: THREE.Vector3): number {
  let best = 0; for (let i = 1; i < list.length; i++) if (list[i].box.distanceToPoint(at) < list[best].box.distanceToPoint(at)) best = i; return best;
}
/** Direction away from the car at the closest corner of the glass */
export function outward({ geometry, box }: Pane, at: THREE.Vector3): THREE.Vector3 {
  const p = geometry.attributes.position, n = geometry.attributes.normal, index = geometry.index!, v = new THREE.Vector3(); let best = Infinity; const out = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < index.count; i++) { const d = v.fromBufferAttribute(p, index.getX(i)).distanceToSquared(at); if (d < best) { best = d; out.fromBufferAttribute(n, index.getX(i)); } }
  return out.dot(v.copy(at).sub(box.getCenter(new THREE.Vector3()).setZ(box.min.z))) < 0 ? out.negate() : out;
}

type Kind = 'star' | 'web';
const materials = new Map<Kind, THREE.MeshStandardMaterial>();
/**
 * A windscreen gets a star: a hole with rays and broken rings around it. Tempered side glass turns into a white web from edge to edge.
 * Same kind of material as the bullet holes, so nothing compiles at the hit.
 */
function cracks(kind: Kind): THREE.MeshStandardMaterial {
  const known = materials.get(kind); if (known) return known;
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!, mid = 256, web = kind === 'web', R = Math.random;
  const white = (a: number) => `rgba(226,236,238,${a})`, halo = g.createRadialGradient(mid, mid, 0, mid, mid, 120);
  if (web) { g.fillStyle = white(0.5); g.fillRect(0, 0, 512, 512); }
  halo.addColorStop(0, white(0.95)); halo.addColorStop(0.3, white(0.55)); halo.addColorStop(1, white(0)); g.fillStyle = halo; g.fillRect(0, 0, 512, 512);
  const many = web ? 46 : 23, rays = Array.from({ length: many }, (_, i) => ({ a: ((i + R() * 0.8) / many) * Math.PI * 2, r: web ? 370 : 110 + R() * 140 }));
  const at = (a: number, r: number): [number, number] => [mid + Math.cos(a) * r, mid + Math.sin(a) * r];
  for (const { a, r } of rays) {
    let t = a; g.beginPath(); g.moveTo(...at(t, 8)); for (let d = 30; d < r; d += 26) g.lineTo(...at((t += (R() - 0.5) * 0.09), d));
    g.strokeStyle = white(0.85); g.lineWidth = 1.4 + R() * 1.8; g.stroke();
  }
  for (const ring of web ? Array.from({ length: 20 }, (_, i) => 22 + i * 18) : [34, 62, 98, 142, 190]) for (let i = 0; i < many; i++) {
    const q = rays[i], n = rays[(i + 1) % many], off = () => ring * (0.94 + R() * 0.12); if (R() < (web ? 0.15 : ring / 260) || Math.min(q.r, n.r) < ring) continue;
    g.beginPath(); g.moveTo(...at(q.a, off())); g.lineTo(...at(n.a, off())); g.strokeStyle = white(0.7); g.lineWidth = 1.3; g.stroke();
  }
  g.fillStyle = '#060708'; g.beginPath(); g.arc(mid, mid, web ? 7 : 10, 0, 7); g.fill();
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness: 0.95 });
  materials.set(kind, m); return m;
}
/** The pane once more with cracks around `at`, to be laid over the glass */
export function crack({ geometry, laminated }: Pane, at: THREE.Vector3, out: THREE.Vector3): THREE.Mesh {
  const size = laminated ? 0.85 : 1.5, g = new THREE.BufferGeometry(), p = geometry.attributes.position, uv = new Float32Array(p.count * 2), index = geometry.index!, v = new THREE.Vector3();
  const right = new THREE.Vector3(0, 1, 0).cross(out).normalize(), up = new THREE.Vector3().crossVectors(out, right);
  for (let i = 0; i < index.count; i++) { const j = index.getX(i); v.fromBufferAttribute(p, j).sub(at); uv[j * 2] = 0.5 + v.dot(right) / size; uv[j * 2 + 1] = 0.5 + v.dot(up) / size; }
  for (const k of ['position', 'normal']) g.setAttribute(k, geometry.attributes[k]);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(index); g.boundingBox = geometry.boundingBox; g.boundingSphere = geometry.boundingSphere;
  const m = new THREE.Mesh(g, cracks(laminated ? 'star' : 'web')); m.name = 'cracks'; m.userData.noCollide = true; m.receiveShadow = true; m.renderOrder = 3; return m;
}
/** Draws the textures while loading */
export function prepareCracks(): void { cracks('star'); cracks('web'); }
