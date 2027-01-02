import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEAD_WOUND } from '../actors/headWound';
import { clamp, rng } from './math';
import type { SurfaceKind } from './types';

/** What a flying drop can land on. `parent` carries the stain: the scene, or the boat or car that was hit. */
export interface Landing { point: THREE.Vector3; normal: THREE.Vector3; surface: SurfaceKind; parent: THREE.Object3D }
export type Cast = (from: THREE.Vector3, to: THREE.Vector3) => Landing | null;
export type Emit = (p: { position: THREE.Vector3; velocity: THREE.Vector3; color: THREE.Color; size: number; growth: number; life: number; drag: number; alpha: number }) => void;

interface Flight { floor: number; wall?: THREE.Plane; cast?: Cast }
/** Only the few leading drops with a nonzero mark trace their full path through the scene. */
interface Drop {
  position: THREE.Vector3; velocity: THREE.Vector3; from: THREE.Vector3; flight: Flight;
  color: THREE.Color; width: number; stretch: number; spin: number; mark: number; age: number; life: number; check: number;
}
interface Stain { mesh: THREE.Mesh; at: number }
interface Spot extends Stain { mesh: THREE.BatchedMesh; id: number }
interface Pool extends Stain { uv: Float32Array }
interface Pending { at: number; find: (out: THREE.Vector3) => THREE.Vector3; cast: Cast }
interface Spurt {
  find: (at: THREE.Vector3, direction: THREE.Vector3) => boolean;
  start: number; seconds: number; strength: number; tick: number; seed: number; random: () => number;
  flight: Flight & { cast: Cast };
}

const MAX_STAINS = 104;
const MAX_DROPS = 896;
const NOT_ON: ReadonlySet<SurfaceKind> = new Set<SurfaceKind>(['water', 'foliage']);
const REDS = ['#470506', '#620607', '#720a09', '#530405'].map((c) => new THREE.Color(c));
const CLOTH = new THREE.Color('#34302e'), TISSUE = new THREE.Color('#420609'), BONE = new THREE.Color('#c4a78b');
const UP = new THREE.Vector3(0, 1, 0);
const r = (): number => Math.random() - 0.5;
const seed = (): number => Math.floor(Math.random() * 0x100000000);

/** Blood in the world: spray in the air, spatter where the drops land, and the pool under a body. Stains on people: src/actors/wounds.ts. */
export class Blood {
  private readonly drops: Drop[] = [];
  private count = 0;
  private readonly spurts: Spurt[] = [];
  private readonly stains: (Stain | Spot)[] = [];
  private readonly batches = new Map<THREE.Object3D, THREE.BatchedMesh>();
  private replaying = false;
  private impact = 0;
  private sprayAgain: (() => void) | null = null;
  private readonly pools: Pool[] = [];
  private pending: Pending | null = null;
  private time = 0;
  private readonly spatter = stainMaterial(spatterAtlas(), 0.55);
  private readonly puddle = stainMaterial(poolTexture(), 0.5);
  /** Solid drops write depth so they catch the light and stay sharp in the kill cam. */
  readonly beads = new THREE.InstancedMesh(beadGeometry(), beadMaterial(), MAX_DROPS);
  readonly scraps = new THREE.InstancedMesh(scrapGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.74 }), MAX_DROPS);
  private readonly at = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly roll = new THREE.Quaternion();
  private readonly turn = new THREE.Quaternion();
  private readonly shape = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();

  constructor(private readonly emit: Emit, private readonly light = new THREE.Color()) {
    for (const mesh of [this.beads, this.scraps]) {
      mesh.frustumCulled = false;
      mesh.userData.noCollide = true;
      mesh.count = 0;
      mesh.visible = false;
      mesh.setColorAt(0, REDS[0]); // compile the instance-colour variant during warmup
    }
  }

  /** `entry` and `exit` of a round travelling along `direction` */
  spray(entry: THREE.Vector3, exit: THREE.Vector3, direction: THREE.Vector3, cast: Cast, power = 1): void {
    this.impact = this.time;
    // Keep an independent copy of the shot for the replay, even if the caller reuses its vectors.
    entry = entry.clone();
    exit = exit.clone();
    direction = direction.clone().normalize();
    const under = cast(exit, exit.clone().addScaledVector(UP, -6));
    const flight: Flight = { cast, floor: under ? under.point.y : exit.y - 6 };
    const wall = cast(exit, exit.clone().addScaledVector(direction, 3.8));
    if (wall && Math.abs(wall.normal.y) < 0.75) flight.wall = new THREE.Plane().setFromNormalAndCoplanarPoint(wall.normal, wall.point);
    const shot = seed(), force = Math.sqrt(clamp(power, 0.1, 1.6));
    this.sprayAgain = () => {
      const rand = rng(shot);
      this.jet(exit, direction, flight, force, force, rand);
      this.jet(entry, direction.clone().negate(), flight, force * 0.39, force * 0.14, rand);
      this.fragments(exit, direction, flight, 'body', force, rand);
      if (wall && flight.wall) {
        const size = clamp(0.52 + wall.point.distanceTo(exit) * 0.22, 0.52, 0.95);
        this.add(exit, this.velocity.copy(direction).multiplyScalar(15), flight, REDS[0], 0.018, 0.003, size);
      }
    };
    this.sprayAgain();
  }

  /** The head and limb effects are triggered by the strike itself, both live and on the tape. */
  burst(point: THREE.Vector3, direction: THREE.Vector3, kind: 'head' | 'limb' | 'cloth'): void {
    const flight = { floor: point.y - 2 };
    if (kind === 'head') {
      const exit = point.clone().addScaledVector(direction, 0.14), { force, amount, spread, back, drop } = HEAD_WOUND;
      this.jet(exit, direction, flight, force, amount, Math.random, spread, drop);
      this.jet(point, direction.clone().negate(), flight, 0.45, back, Math.random, 1, drop);
      this.fragments(exit, direction, flight, kind, 1, Math.random);
    } else {
      if (kind === 'limb') this.jet(point, direction, flight, 0.8, 0.43, Math.random);
      this.fragments(point, direction, flight, kind, 1, Math.random);
    }
  }

  private add(at: THREE.Vector3, velocity: THREE.Vector3, flight: Flight, color: THREE.Color, width: number, stretch: number, mark = 0, spin = 0): void {
    if (this.count === MAX_DROPS) return;
    const d = this.drops[this.count] ??= {
      position: new THREE.Vector3(), velocity: new THREE.Vector3(), from: new THREE.Vector3(),
      flight, color, width, stretch, mark, spin, age: 0, life: 0, check: 0,
    };
    d.position.copy(at);
    d.from.copy(at);
    d.velocity.copy(velocity);
    d.flight = flight;
    d.color = color;
    d.width = width;
    d.stretch = stretch;
    d.spin = spin;
    d.mark = mark;
    d.age = 0;
    d.life = mark ? 2.5 : spin ? 0.72 : 1.15;
    d.check = (this.count % 3 + 1) / 60;
    this.count++;
  }

  /** Fast, narrow core with slower sheets breaking up around it. Groups share a heading so
   * the fluid pulls into strings before the individual drops separate and fall. */
  private jet(at: THREE.Vector3, axis: THREE.Vector3, flight: Flight, force: number, amount: number, rand: () => number, wide = 1, drop = 1): void {
    const across = new THREE.Vector3().crossVectors(axis, Math.abs(axis.y) < 0.95 ? UP : new THREE.Vector3(1, 0, 0)).normalize();
    const around = new THREE.Vector3().crossVectors(axis, across);
    const v = this.velocity, stream = new THREE.Vector3();
    const aim = (speed: number, spread: number) => {
      const a = rand() * Math.PI * 2;
      return stream.copy(axis).multiplyScalar(speed).addScaledVector(across, wide * spread * Math.cos(a)).addScaledVector(around, wide * spread * Math.sin(a)).multiplyScalar(force);
    };
    // These billboards are multiplied by scene light in Effects. Limit the red channel
    // under warm sun and preserve a deep burgundy under blue night lighting.
    const { r, g, b } = this.light, lit = clamp(r * 0.21 + g * 0.72 + b * 0.07, 0.28, 1);
    const mist = new THREE.Color(0.105 / Math.max(r, 0.02), 0.005 / Math.max(g, 0.02), 0.004 / Math.max(b, 0.02)).multiplyScalar(lit);
    for (let i = 0; i < 128 * amount; i++) {
      const fast = rand(), fine = i % 3 === 0;
      this.emit({ position: at.clone(), velocity: aim(1 + 10 * fast, (0.6 + rand() * 5.9) * (1 - 0.28 * fast)).clone(), color: mist.clone().multiplyScalar(0.5 + rand()),
        size: (0.07 + rand() * 0.12) * force, growth: 0.41 + rand() * 0.69, life: fine ? 1 + rand() * 0.8 : 0.44 + rand() * 0.48,
        drag: fine ? 5.4 : 3.9, alpha: fine ? 0.34 : 0.64 });
    }
    const scale = Math.min(1, Math.sqrt(force)) * drop;
    for (let i = 0; i < 25 * amount; i++) {
      const fast = rand(), width = (0.007 + rand() * 0.01) * scale;
      aim(3 + fast * 6.3, (1.2 + rand() * 3.1) * (1 - 0.4 * fast));
      for (let j = 0; j < 11; j++) {
        const tail = 1 - j * (0.044 + 0.027 * rand());
        v.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.42).addScaledVector(stream, tail);
        const mark = !j && flight.cast ? (0.13 + rand() * 0.22) * Math.min(1, force + 0.25) : 0;
        this.add(at, v, flight, REDS[i % 4], width * tail * (0.44 + rand() * 0.88), width * tail * (0.22 + rand() * 0.44), mark);
      }
    }
    for (let i = 0; i < 135 * amount / Math.sqrt(drop); i++) {
      const heavy = rand() ** (drop < 1 ? 7 : 4);
      const mark = i < 10 * amount && flight.cast ? 0.09 + rand() * 0.14 : 0;
      this.add(at, aim(0.65 + 7 * rand() ** 2, rand() * 3.8), flight, REDS[i % 4], (0.0025 + heavy * 0.011) * scale, 0.0012, mark);
    }
  }

  /** Tumbling chips and wet scraps from across the cut, with a bias along the shot. */
  private fragments(at: THREE.Vector3, axis: THREE.Vector3, flight: Flight, kind: 'head' | 'limb' | 'cloth' | 'body', force: number, rand: () => number): void {
    const count = kind === 'cloth' ? 12 : kind === 'body' ? 19 : 34;
    for (let i = 0; i < count * force; i++) {
      const cloth = kind === 'cloth' || (kind !== 'head' && i % 3 === 0);
      const bone = !cloth && kind !== 'body' && i % 4 === 1;
      const radial = this.at.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
      radial.addScaledVector(axis, -axis.dot(radial)).normalize();
      const v = this.velocity.copy(radial).multiplyScalar(0.8 + rand() * 3.5).addScaledVector(axis, rand() * 7 - 0.6).multiplyScalar(force);
      const width = (0.004 + 0.011 * rand() ** 2) * (bone ? 0.7 : 1);
      const origin = radial.multiplyScalar(rand() * 0.066).add(at);
      this.add(origin, v, flight, cloth ? CLOTH : bone ? BONE : TISSUE, width, 1.1 + rand() * 1.3, 0, 9 + rand() * 25);
    }
  }

  /** The callback samples the live pose or the one currently shown by the tape. */
  spurt(find: Spurt['find'], seconds: number, cast: Cast, strength = 1): void {
    if (seconds <= 0 || strength <= 0) return;
    if (!this.sprayAgain && !this.spurts.length) this.impact = this.time;
    this.spurts.push({ find, start: this.time, seconds, strength, tick: 0, seed: seed(), random: Math.random, flight: { cast, floor: -Infinity } });
  }

  private pulse(s: Spurt): void {
    const now = Math.floor((this.time - s.start) * 60 + 1e-7);
    if (now < s.tick || s.tick >= s.seconds * 60) return;
    const at = this.at, axis = this.direction;
    if (!s.find(at, axis)) {
      s.tick = Infinity;
      return;
    }
    axis.normalize();
    // 33 ticks per beat at 60 Hz = 109 bpm. A short pressure wave with a long, low tail.
    while (s.tick <= now && s.tick < s.seconds * 60) {
      const tick = s.tick++, phase = tick % 33;
      if (phase > 11 && phase % 3) continue;
      if (!phase) {
        s.random = rng(s.seed + tick);
        const under = s.flight.cast(at, this.velocity.copy(at).addScaledVector(UP, -4));
        s.flight.floor = under?.point.y ?? at.y - 4;
      }
      const pressure = s.strength * (1 - tick / (s.seconds * 60));
      const jet = phase < 12 ? Math.sin((phase + 1) * Math.PI / 13) ** 1.45 : 0;
      const rand = s.random;
      const speed = 0.28 + pressure * (0.4 + jet * 4.3);
      for (let j = 0; j < (jet > 0.2 ? 3 : 1); j++) {
        const v = this.velocity.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(j ? 0.75 : 0.16);
        v.addScaledVector(axis, speed * (j ? 0.6 + rand() * 0.4 : 1));
        v.y += jet * pressure * 0.62;
        const mark = !j && (phase === 4 || phase === 9 || phase === 24) ? Math.min(0.38, 0.1 + 0.16 * pressure) : 0;
        const width = (j ? 0.003 : 0.0052) * (0.6 + Math.sqrt(pressure)) * (0.8 + rand() * 0.4);
        this.add(at, v, s.flight, REDS[tick % 4], width, j ? 0.001 : 0.011, mark);
      }
    }
  }

  /** Starts a pool once the body has come down; `find` tells where the wound is by then. */
  pool(find: Pending['find'], cast: Cast): void {
    this.pending = { at: this.time + 0.8, find, cast };
  }

  /** Reuse the marks made on the actual surfaces, including those attached to a moving deck.
   * Only the airborne mist and drops need to be drawn again. */
  replay(sinceHit: number, struck: boolean): void {
    this.time = this.impact + sinceHit;
    if (!this.replaying) {
      this.count = 0;
      this.draw(this.beads, 0);
      this.draw(this.scraps, 0);
      this.pending = null;
      this.replaying = true;
      for (const s of this.spurts) s.tick = Math.max(0, Math.ceil((this.time - s.start) * 60));
    }
    for (const stain of this.stains) {
      const visible = this.time >= stain.at;
      if ('id' in stain) stain.mesh.setVisibleAt(stain.id, visible);
      else stain.mesh.visible = visible;
    }
    if (struck) this.sprayAgain?.();
  }

  update(dt: number): void {
    if (!this.replaying) this.time += dt;
    // Leave the warmup instances in place while the loading screen is drawing.
    if (!this.count && !this.spurts.length && !this.pending && !this.pools.length) return;
    for (const s of this.spurts) this.pulse(s);
    let beads = 0, scraps = 0;
    const fluidDrag = Math.exp(-0.9 * dt), scrapDrag = Math.exp(-1.65 * dt);
    for (let i = 0; i < this.count;) {
      const d = this.drops[i], { cast, floor, wall } = d.flight;
      d.age += dt;
      d.velocity.multiplyScalar(d.spin ? scrapDrag : fluidDrag).addScaledVector(UP, -9.8 * dt);
      d.position.addScaledVector(d.velocity, dt);
      let gone = false;
      if (cast && d.mark && !this.replaying) {
        // Stagger collision checks. Each segment starts where the previous check ended.
        if (d.age >= d.check) {
          const hit = cast(d.from, d.position);
          if (hit) this.land(hit, d, cast);
          d.from.copy(d.position);
          d.check = d.age + 0.05;
          gone = !!hit;
        }
      } else gone = d.position.y < floor || (!!wall && wall.distanceToPoint(d.position) < 0);
      if (gone || d.age >= d.life) {
        this.drops[i] = this.drops[--this.count];
        this.drops[this.count] = d;
        continue;
      }
      i++;
      const speed = d.velocity.length();
      const mesh = d.spin ? this.scraps : this.beads, index = d.spin ? scraps++ : beads++;
      this.turn.setFromUnitVectors(UP, this.shape.copy(d.velocity).divideScalar(Math.max(speed, 1e-4)));
      if (d.spin) {
        this.turn.multiply(this.roll.setFromAxisAngle(this.shape.set(0.8, 0.6, 0), d.spin * d.age));
        this.shape.set(d.width, d.width * d.stretch, d.width * (d.color === CLOTH ? 0.11 : 0.6));
      } else {
        const length = d.width + speed * d.stretch / (1 + d.age * 4);
        this.shape.set(d.width, length, d.width);
      }
      mesh.setMatrixAt(index, this.matrix.compose(d.position, this.turn, this.shape));
      mesh.setColorAt(index, d.color);
    }
    this.draw(this.beads, beads);
    this.draw(this.scraps, scraps);
    if (this.pending && this.time >= this.pending.at) {
      const { cast, find } = this.pending;
      const p = find(new THREE.Vector3());
      this.pending = null;
      const hit = cast(p.clone().addScaledVector(UP, 0.12), p.clone().addScaledVector(UP, -1.6));
      if (hit && !NOT_ON.has(hit.surface)) {
        const mesh = this.stain(hit, new THREE.Vector3(r(), 0, r()), 1.6, 1.6, 8, this.puddle, cast, [0, 0, 1]);
        this.pools.push({ mesh, uv: Float32Array.from(mesh.geometry.attributes.uv.array), at: this.time });
        this.spread(this.pools[this.pools.length - 1]);
      }
    }
    for (const p of this.pools) if (p.mesh.visible && this.time - p.at < 14) this.spread(p);
  }

  private draw(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count) mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true;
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
    const width = big || Math.abs(hit.normal.y) > 0.7 ? drop.mark : drop.mark * 0.7;
    this.stain(hit, drop.velocity, width, big ? width : width * 1.22 / steep, big ? 6 : width > 0.22 ? 2 : 1, this.spatter, cast, [(cell % 2) / 2, Math.floor(cell / 2) / 2, 0.5]);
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
    const lift = 0.05 + width * 0.2, from = new THREE.Vector3(), to = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      p.copy(hit.point).addScaledVector(u, position.getX(i) * width).addScaledVector(v, position.getY(i) * length);
      const under = cast(from.copy(p).addScaledVector(n, lift), to.copy(p).addScaledVector(n, -lift));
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
    if (this.stains.length === MAX_STAINS) this.drop(this.stains.shift()!);
    if (cuts <= 2) {
      // One draw for the trail on each surface, retaining the time of every splash.
      let mesh = this.batches.get(hit.parent);
      if (!mesh) {
        mesh = this.batch();
        this.batches.set(hit.parent, mesh);
        hit.parent.add(mesh);
      }
      if (mesh.unusedVertexCount < position.count || mesh.unusedIndexCount < g.index!.count) mesh.optimize();
      const id = mesh.addInstance(mesh.addGeometry(g));
      this.stains.push({ mesh, id, at: this.time });
      return mesh;
    }
    const mesh = new THREE.Mesh(g, material);
    mesh.userData.noCollide = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = this.stains.length % 16;
    hit.parent.add(mesh);
    this.stains.push({ mesh, at: this.time });
    return mesh;
  }

  private batch(): THREE.BatchedMesh {
    // At most a 2x2 grid per spot.
    const mesh = new THREE.BatchedMesh(MAX_STAINS, MAX_STAINS * 9, MAX_STAINS * 24, this.spatter);
    mesh.userData.noCollide = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = mesh.perObjectFrustumCulled = mesh.sortObjects = false;
    return mesh;
  }

  private drop(stain: Stain | Spot): void {
    if ('id' in stain) {
      const { mesh, id } = stain;
      mesh.deleteGeometry(mesh.getGeometryIdAt(id));
      if (mesh.instanceCount === 0) {
        this.batches.delete(mesh.parent!);
        mesh.removeFromParent();
        mesh.dispose();
      }
      return;
    }
    const { mesh } = stain;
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
    const batch = this.batch();
    batch.addInstance(batch.addGeometry(meshes[0].geometry));
    batch.position.copy(meshes[0].position);
    scene.add(batch);
    for (const mesh of [this.beads, this.scraps]) {
      mesh.setMatrixAt(0, this.matrix.makeScale(0.0005, 0.0005, 0.0005).setPosition(new THREE.Vector3(0, 0, -2).applyMatrix4(camera.matrixWorld)));
      this.draw(mesh, 1);
    }
    return () => {
      this.draw(this.beads, 0);
      this.draw(this.scraps, 0);
      batch.removeFromParent();
      batch.dispose();
      for (const m of meshes) {
        m.removeFromParent();
        m.geometry.dispose();
      }
    };
  }

  clear(): void {
    this.drops.length = this.spurts.length = this.count = 0;
    this.draw(this.beads, 0);
    this.draw(this.scraps, 0);
    this.pending = null;
    this.sprayAgain = null;
    this.replaying = false;
    this.time = this.impact = 0;
    while (this.stains.length) this.drop(this.stains.pop()!);
    this.batches.clear();
  }
}

/** At scope distances a whole group of drops fits in a pixel. Widen them together
 * so a stream survives downsampling, keeping their actual size in the replay. */
function beadMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.34, envMapIntensity: 0.45 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float farDrop = smoothstep(25.0, 480.0, length(cameraPosition - instanceMatrix[3].xyz));
      transformed *= vec3(1.0) + vec3(2.5, 1.1, 2.5) * farDrop;
    `);
  };
  return m;
}

/** Round at the leading end, narrowing to a bent tail. */
function beadGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 14, 10), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), taper = 0.86 + 0.53 * y;
    p.setX(i, p.getX(i) * taper + 0.17 * (1 - y) ** 2);
    p.setZ(i, p.getZ(i) * taper);
  }
  g.computeVertexNormals();
  return g;
}

function scrapGeometry(): THREE.BufferGeometry {
  // Welded, so that the replay shows torn tissue from close up and not the faces of a crystal
  const round = new THREE.IcosahedronGeometry(1, 3);
  round.deleteAttribute('normal');
  round.deleteAttribute('uv');
  const g = mergeVertices(round, 1e-3), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const rough = 1 + 0.2 * Math.sin(5.1 * x + 3.7 * y) * Math.sin(4.3 * z - 2.9 * x + 1) + 0.1 * Math.sin(11 * y + 7 * x) * Math.sin(9 * z + 2);
    p.setXYZ(i, rough * (x * (1 - 0.42 * y) + 0.24 * z), rough * (y + 0.3 * x * z), rough * (z + 0.44 * Math.abs(x)));
  }
  g.computeVertexNormals();
  return g;
}

/** Dried at the edges: a full mirror at a flat angle would turn it into a pale puddle of sky */
function stainMaterial(map: THREE.Texture, roughness: number): THREE.MeshStandardMaterial {
  return new THREE.MeshPhysicalMaterial({ specularIntensity: 0.3, map, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness, metalness: 0 });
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
    else {
      // +v follows the incoming velocity. Leave a dense heel and a taper of satellites ahead.
      blot(g, m, m + 47, 62 + Math.random() * 35, 0.43);
      for (let i = 0; i < 17; i++) {
        const t = Math.random();
        blot(g, m + r() * 160, m - t * 201, 4 + (1 - t) * 18, 0.25, 1.7, -Math.PI / 2 + r() * 0.4);
      }
    }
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
