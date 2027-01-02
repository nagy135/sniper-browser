import * as THREE from 'three';
import type { SurfaceKind } from './types';

/** What a flying drop can land on. `parent` carries the stain: the scene, or the boat or car that was hit. */
export interface Landing { point: THREE.Vector3; normal: THREE.Vector3; surface: SurfaceKind; parent: THREE.Object3D }
export type Cast = (from: THREE.Vector3, to: THREE.Vector3) => Landing | null;
export type Emit = (p: { position: THREE.Vector3; velocity: THREE.Vector3; color: THREE.Color; size: number; growth: number; life: number; drag: number; alpha: number }) => void;

/** `mark`: size of the stain it leaves, 0 for the many that only fly. */
interface Drop { position: THREE.Vector3; velocity: THREE.Vector3; width: number; stretch: number; mark: number; age: number; life: number }
interface Stain { mesh: THREE.Mesh; at: number }
interface Pool extends Stain { uv: Float32Array }
interface Pending { at: number; find: (out: THREE.Vector3) => THREE.Vector3 }

const MAX_STAINS = 56;
const MAX_DROPS = 320;
const NOT_ON: ReadonlySet<SurfaceKind> = new Set<SurfaceKind>(['water', 'foliage']);
const FRESH = new THREE.Color('#8c0f0b'), DARK = new THREE.Color('#5a0605');
const UP = new THREE.Vector3(0, 1, 0);
const r = (): number => Math.random() - 0.5;

/** Blood in the world: spray in the air, spatter where the drops land, and the pool under a body. Stains on people: src/actors/wounds.ts. */
export class Blood {
  private readonly drops: Drop[] = [];
  private readonly stains: Stain[] = [];
  private replaying = false;
  private impact = 0;
  private sprayAgain: (() => void) | null = null;
  private readonly pools: Pool[] = [];
  private pending: Pending | null = null;
  private cast: Cast | null = null;
  private time = 0;
  private readonly spatter = stainMaterial(spatterAtlas(), 0.45);
  private readonly puddle = stainMaterial(poolTexture(), 0.38);
  /** Solid drops: they write depth, so the kill cam's lens keeps them sharp, and they catch the light */
  readonly beads = new THREE.InstancedMesh(beadGeometry(), new THREE.MeshStandardMaterial({ color: '#6d0907', roughness: 0.2 }), MAX_DROPS);
  private floor = -Infinity;
  private readonly wall = new THREE.Plane();
  private walled = false;
  private readonly from = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly shape = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();

  constructor(private readonly emit: Emit) {
    this.beads.frustumCulled = false;
    this.beads.userData.noCollide = true;
    this.beads.count = 0;
    this.beads.visible = false;
  }

  /** `entry` and `exit` of a round travelling along `direction` */
  spray(entry: THREE.Vector3, exit: THREE.Vector3, direction: THREE.Vector3, cast: Cast): void {
    this.cast = cast;
    this.impact = this.time;
    this.sprayAgain = () => {
      this.burst(exit, direction, 1, 1);
      this.burst(entry, direction.clone().negate(), 0.5, 0.2);
    };
    this.sprayAgain();
    const under = cast(exit, exit.clone().addScaledVector(UP, -6));
    this.floor = under ? under.point.y : exit.y - 6;
    // A wall close behind takes most of it
    const wall = cast(exit, exit.clone().addScaledVector(direction, 2.6));
    this.walled = wall !== null && Math.abs(wall.normal.y) < 0.75;
    if (!wall || !this.walled) return;
    this.wall.setFromNormalAndCoplanarPoint(wall.normal, wall.point);
    this.add(exit, direction.clone().multiplyScalar(15), 0.02, 0.01, THREE.MathUtils.clamp(0.5 + wall.point.distanceTo(exit) * 0.22, 0.5, 0.95));
  }

  private add(at: THREE.Vector3, velocity: THREE.Vector3, width: number, stretch: number, mark: number): void {
    if (this.drops.length < MAX_DROPS) this.drops.push({ position: at.clone(), velocity, width, stretch, mark, age: 0, life: mark ? 2.5 : 0.7 + Math.random() * 0.9 });
  }

  private burst(at: THREE.Vector3, direction: THREE.Vector3, force: number, amount: number): void {
    const aim = (spread: number, speed: number) => new THREE.Vector3(r(), r(), r()).multiplyScalar(spread).add(direction).normalize().multiplyScalar(speed * force);
    const color = () => FRESH.clone().lerp(DARK, Math.random());
    for (let i = 0; i < 34 * amount; i++) { // mist: what shows from far away through the scope
      const near = i % 2;
      this.emit({ position: at.clone(), velocity: aim(1.1, near ? 0.6 + Math.random() * 2 : 1.5 + Math.random() * 6), color: color(), size: 0.06 + Math.random() * 0.1, growth: 0.5 + Math.random() * 0.8, life: near ? 0.7 + Math.random() * 0.8 : 0.35 + Math.random() * 0.6, drag: 5, alpha: near ? 0.42 : 0.6 });
    }
    for (let i = 0; i < 210 * amount; i++) { // the splash: many fine drops, a few heavy ones and strings
      const fast = Math.random() ** 1.6, heavy = Math.random() ** 5;
      this.add(at, aim(1.5 - fast * 1.0, 0.9 + fast * 9), 0.0018 + heavy * 0.0085, (0.004 + Math.random() * 0.012) * (1 - heavy * 0.6), 0);
    }
    for (let i = 0; i < 26 * amount; i++) this.add(at, aim(1.3, 1 + Math.random() * 6), 0.003 + Math.random() * 0.0045, 0.007, 0.05 + Math.random() ** 2 * 0.17);
  }

  /** Starts a pool once the body has come down; `find` tells where the wound is by then. */
  pool(find: Pending['find'], cast: Cast): void {
    this.cast = cast;
    this.pending = { at: this.time + 0.8, find };
  }

  /** Reuse the marks made on the actual surfaces, including those attached to a moving deck.
   * Only the airborne mist and drops need to be drawn again. */
  replay(sinceHit: number, struck: boolean): void {
    if (!this.replaying) {
      this.drops.length = 0;
      this.pending = null;
      this.replaying = true;
    }
    this.time = this.impact + sinceHit;
    for (const stain of this.stains) stain.mesh.visible = this.time >= stain.at;
    if (struck) this.sprayAgain?.();
  }

  update(dt: number): void {
    if (!this.replaying) this.time += dt;
    const cast = this.cast;
    if (!cast) return;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      this.from.copy(d.position);
      d.velocity.multiplyScalar(Math.exp(-0.9 * dt)).addScaledVector(UP, -9.8 * dt);
      d.position.addScaledVector(d.velocity, dt);
      const hit = d.mark && !this.replaying ? cast(this.from, d.position) : null;
      const gone = d.mark && !this.replaying ? hit !== null : d.position.y < this.floor || (this.walled && this.wall.distanceToPoint(d.position) < 0);
      if (!gone && d.age < d.life) continue;
      this.drops.splice(i, 1);
      if (hit) this.land(hit, d, cast);
    }
    this.drops.forEach((d, i) => {
      const speed = d.velocity.length();
      this.turn.setFromUnitVectors(UP, this.shape.copy(d.velocity).divideScalar(Math.max(speed, 1e-4)));
      this.beads.setMatrixAt(i, this.matrix.compose(d.position, this.turn, this.shape.set(d.width, d.width + speed * d.stretch, d.width)));
    });
    this.beads.count = this.drops.length;
    this.beads.visible = this.drops.length > 0;
    this.beads.instanceMatrix.needsUpdate = true;
    if (this.pending && this.time >= this.pending.at) {
      const p = this.pending.find(new THREE.Vector3());
      this.pending = null;
      const hit = cast(p.clone().addScaledVector(UP, 0.12), p.clone().addScaledVector(UP, -1.6));
      if (hit && !NOT_ON.has(hit.surface)) {
        const mesh = this.stain(hit, new THREE.Vector3(r(), 0, r()), 1.6, 1.6, 12, this.puddle, cast, [0, 0, 1]);
        this.pools.push({ mesh, uv: Float32Array.from(mesh.geometry.attributes.uv.array), at: this.time });
        this.spread(this.pools[this.pools.length - 1]);
      }
    }
    for (const p of this.pools) if (p.mesh.visible && this.time - p.at < 14) this.spread(p);
  }

  private spread(p: Pool): void {
    const size = 0.2 + 0.8 * (1 - Math.exp((p.at - this.time) / 1.9));
    const uv = p.mesh.geometry.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.uv.length; i++) (uv.array as Float32Array)[i] = 0.5 + (p.uv[i] - 0.5) / size;
    uv.needsUpdate = true;
  }

  private land(hit: Landing, drop: Drop, cast: Cast): void {
    if (NOT_ON.has(hit.surface)) return;
    const speed = drop.velocity.length();
    const steep = Math.max(0.3, Math.abs(drop.velocity.dot(hit.normal)) / Math.max(speed, 1e-3));
    const big = drop.mark > 0.4;
    const cell = big ? 0 : 1 + Math.floor(Math.random() * 3);
    this.stain(hit, drop.velocity, drop.mark, big ? drop.mark : drop.mark / steep, big ? 8 : drop.mark > 0.12 ? 2 : 1, this.spatter, cast, [(cell % 2) / 2, Math.floor(cell / 2) / 2, 0.5]);
  }

  /** A patch laid over whatever is there, vertex by vertex, so it follows bumps and stops at edges. */
  private stain(hit: Landing, along: THREE.Vector3, width: number, length: number, cuts: number, material: THREE.Material, cast: Cast, cell: [number, number, number]): THREE.Mesh {
    const n = hit.normal;
    const v = along.clone().addScaledVector(n, -along.dot(n));
    if (v.lengthSq() < 1e-5) v.set(r(), r(), r()).addScaledVector(n, -v.dot(n));
    v.normalize();
    const u = new THREE.Vector3().crossVectors(v, n).normalize();
    const g = new THREE.PlaneGeometry(1, 1, cuts, cuts);
    const position = g.attributes.position as THREE.BufferAttribute, normal = g.attributes.normal as THREE.BufferAttribute, uv = g.attributes.uv as THREE.BufferAttribute;
    const color = new Float32Array(position.count * 4).fill(1);
    const p = new THREE.Vector3(), inside = new THREE.Matrix4().copy(hit.parent.matrixWorld).invert(), turn = new THREE.Matrix3().getNormalMatrix(inside);
    const lift = 0.05 + width * 0.2;
    for (let i = 0; i < position.count; i++) {
      p.copy(hit.point).addScaledVector(u, position.getX(i) * width).addScaledVector(v, position.getY(i) * length);
      const under = cast(p.clone().addScaledVector(n, lift), p.clone().addScaledVector(n, -lift));
      const holds = under !== null && under.normal.dot(n) > 0.45 && !NOT_ON.has(under.surface);
      if (holds) p.copy(under.point);
      else color[i * 4 + 3] = 0;
      const m = holds ? under.normal : n;
      p.addScaledVector(m, 0.004).applyMatrix4(inside);
      position.setXYZ(i, p.x, p.y, p.z);
      p.copy(m).applyMatrix3(turn).normalize();
      normal.setXYZ(i, p.x, p.y, p.z);
      uv.setXY(i, cell[0] + uv.getX(i) * cell[2], cell[1] + uv.getY(i) * cell[2]);
    }
    g.setAttribute('color', new THREE.BufferAttribute(color, 4));
    const mesh = new THREE.Mesh(g, material);
    mesh.userData.noCollide = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = this.stains.length % 16;
    hit.parent.add(mesh);
    this.stains.push({ mesh, at: this.time });
    if (this.stains.length > MAX_STAINS) this.drop(this.stains.shift()!.mesh);
    return mesh;
  }

  private drop(mesh: THREE.Mesh): void {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    const i = this.pools.findIndex((p) => p.mesh === mesh);
    if (i >= 0) this.pools.splice(i, 1);
  }

  /** Both materials in front of the camera while the loading screen is up, so the first hit compiles nothing. */
  warm(camera: THREE.Camera, scene: THREE.Object3D): () => void {
    const meshes = [this.spatter, this.puddle].map((material) => {
      const g = new THREE.PlaneGeometry(0.001, 0.001);
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(16).fill(1), 4));
      const m = new THREE.Mesh(g, material);
      m.position.set(0, 0, -2).applyMatrix4(camera.matrixWorld);
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.userData.noCollide = true;
      scene.add(m);
      return m;
    });
    this.beads.setMatrixAt(0, this.matrix.makeScale(0.0005, 0.0005, 0.0005).setPosition(new THREE.Vector3(0, 0, -2).applyMatrix4(camera.matrixWorld)));
    this.beads.count = 1;
    this.beads.visible = true;
    return () => (this.beads.visible = false, meshes.forEach((m) => {
      m.removeFromParent();
      m.geometry.dispose();
    }));
  }

  clear(): void {
    this.drops.length = 0;
    this.beads.visible = false;
    this.pending = null;
    this.cast = null;
    this.sprayAgain = null;
    this.replaying = false;
    this.time = 0;
    while (this.stains.length) this.drop(this.stains.pop()!.mesh);
  }
}

/** A drop, not quite round */
function beadGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 8, 6), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - p.getY(i) * 0.35)), p.setZ(i, p.getZ(i) * (1 - p.getY(i) * 0.35));
  g.computeVertexNormals();
  return g;
}

function stainMaterial(map: THREE.Texture, roughness: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness, metalness: 0 });
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function texture(c: HTMLCanvasElement): THREE.Texture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** An uneven blot: a circle whose radius wanders */
function blot(g: CanvasRenderingContext2D, x: number, y: number, radius: number, rough: number, stretch = 1, angle = 0): void {
  const waves = [2, 3, 5, 8, 13].map((k) => [k, (Math.random() * rough) / Math.sqrt(k), Math.random() * 6.28]);
  g.beginPath();
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const k = radius * (1 + waves.reduce((s, [f, w, o]) => s + w * Math.sin(a * f + o), 0));
    const px = Math.cos(a) * k * stretch, py = Math.sin(a) * k;
    g.lineTo(x + px * Math.cos(angle) - py * Math.sin(angle), y + px * Math.sin(angle) + py * Math.cos(angle));
  }
  g.fill();
}

const RED = ['rgba(96,8,7,0.96)', 'rgba(78,5,5,0.97)', 'rgba(112,12,9,0.92)'];

/** Four cells: the large burst on a wall, then three single splashes */
function spatterAtlas(): THREE.Texture {
  const S = 1024, H = S / 2;
  const [c, g] = canvas(S);
  for (let cell = 0; cell < 4; cell++) {
    const big = cell === 0;
    g.save();
    g.beginPath();
    // Texture rows start at the bottom
    g.translate((cell % 2) * H, (1 - Math.floor(cell / 2)) * H);
    g.rect(4, 4, H - 8, H - 8);
    g.clip();
    const m = H / 2;
    g.fillStyle = RED[1];
    if (big) for (let i = 0; i < 9; i++) blot(g, m + r() * 90, m + r() * 90, 22 + Math.random() * 34, 0.5);
    else blot(g, m, m, 78 + Math.random() * 26, 0.42);
    const rays = big ? 210 : 34;
    for (let i = 0; i < rays; i++) {
      const a = Math.random() * 6.28, far = Math.random() ** (big ? 0.9 : 1.3);
      const d = (big ? 40 : 80) + far * (m - (big ? 60 : 110));
      const size = (big ? 9 : 11) * (1 - far * 0.75) * (0.3 + Math.random());
      g.fillStyle = RED[i % 3];
      blot(g, m + Math.cos(a) * d, m + Math.sin(a) * d, Math.max(1.2, size), 0.25, 1 + Math.random() * (big ? 2.6 : 1.5), a);
    }
    if (big) for (let i = 0; i < 6; i++) { // runs that follow the wall down
      const x = m + r() * 120, y = m + Math.random() * 30, w = 2.5 + Math.random() * 3.5, l = 40 + Math.random() * 110;
      g.fillStyle = RED[1];
      g.fillRect(x - w / 2, y, w, l);
      blot(g, x, y + l, w * 0.95, 0.15);
    }
    g.restore();
  }
  return texture(c);
}

function poolTexture(): THREE.Texture {
  const [c, g] = canvas(512);
  g.fillStyle = 'rgba(80,5,4,0.98)';
  blot(g, 256, 256, 168, 0.3);
  g.fillStyle = 'rgba(48,3,3,0.75)';
  g.filter = 'blur(14px)';
  blot(g, 256, 256, 138, 0.28);
  g.filter = 'none';
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * 6.28, d = 190 + Math.random() * 40;
    g.fillStyle = RED[i % 3];
    blot(g, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d, 2 + Math.random() * 7, 0.3);
  }
  return texture(c);
}
