import type * as THREE from 'three';

/** Position, rotation and scale of one object */
const SIZE = 10;
/** Frames closer together than this add nothing */
const SPACING = 1 / 75;

interface Frame {
  time: number;
  nodes: THREE.Object3D[];
  parents: (THREE.Object3D | null)[];
  seen: Uint8Array;
  pose: Float32Array;
}

const same = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Records how a group of objects moves, bones included, and shows any moment again. Things that change hands, appear or
 * disappear in between are put back where they were.
 */
export class Tape {
  private readonly frames: Frame[] = [];
  private readonly known = new Set<THREE.Object3D>();
  private shown: Frame | null = null;
  /** For each object of the shown frame its place in the next one, -1 when it cannot be blended */
  private next: Int32Array | null = null;

  /** `deep` objects are recorded with everything inside them, `flat` ones only as a whole */
  constructor(private readonly deep: readonly THREE.Object3D[], private readonly flat: readonly THREE.Object3D[] = []) {}

  get start(): number {
    return this.frames[0]?.time ?? 0;
  }

  get end(): number {
    return this.frames[this.frames.length - 1]?.time ?? 0;
  }

  /** `always`: something just happened that must not wait for the next regular frame */
  record(time: number, always = false): void {
    const last = this.frames[this.frames.length - 1];
    if (last && (time <= last.time || (!always && time - last.time < SPACING))) return;
    let nodes: THREE.Object3D[] = [...this.flat];
    for (const root of this.deep) {
      if (root.visible) root.traverse((o) => void nodes.push(o));
      else nodes.push(root);
    }
    let parents = nodes.map((o) => o.parent);
    // Most frames hold the same objects as the one before
    if (last && same(last.nodes, nodes)) nodes = last.nodes;
    else nodes.forEach((o) => this.known.add(o));
    if (last && same(last.parents, parents)) parents = last.parents;
    const seen = new Uint8Array(nodes.length);
    const pose = new Float32Array(nodes.length * SIZE);
    nodes.forEach((o, i) => {
      seen[i] = o.visible ? 1 : 0;
      o.position.toArray(pose, i * SIZE);
      o.quaternion.toArray(pose, i * SIZE + 3);
      o.scale.toArray(pose, i * SIZE + 7);
    });
    this.frames.push({ time, nodes, parents, seen, pose });
  }

  /** Put everything where it was at `time` */
  show(time: number): void {
    const { frames } = this;
    if (!frames.length) return;
    let i = this.shown ? frames.indexOf(this.shown) : 0;
    while (i > 0 && frames[i].time > time) i--;
    while (i + 1 < frames.length && frames[i + 1].time <= time) i++;
    const a = frames[i];
    const b = frames[i + 1];
    if (a !== this.shown) this.enter(a, b);
    const k = b ? Math.min(1, Math.max(0, (time - a.time) / (b.time - a.time))) : 0;
    a.nodes.forEach((o, n) => {
      const p = a.pose;
      const at = n * SIZE;
      const j = this.next ? this.next[n] : n;
      if (!b || j < 0 || k === 0) {
        o.position.fromArray(p, at);
        o.quaternion.fromArray(p, at + 3);
        o.scale.fromArray(p, at + 7);
        return;
      }
      const q = b.pose;
      const to = j * SIZE;
      const mix = (c: number): number => p[at + c] + (q[to + c] - p[at + c]) * k;
      o.position.set(mix(0), mix(1), mix(2));
      // Frames are so close that blending the numbers is as good as a proper arc
      const sign = p[at + 3] * q[to + 3] + p[at + 4] * q[to + 4] + p[at + 5] * q[to + 5] + p[at + 6] * q[to + 6] < 0 ? -1 : 1;
      const turn = (c: number): number => p[at + c] + (q[to + c] * sign - p[at + c]) * k;
      o.quaternion.set(turn(3), turn(4), turn(5), turn(6)).normalize();
      o.scale.set(mix(7), mix(8), mix(9));
    });
  }

  private enter(a: Frame, b: Frame | undefined): void {
    this.shown = a;
    const here = new Set(a.nodes);
    for (const o of this.known) if (!here.has(o)) o.visible = false;
    a.nodes.forEach((o, i) => {
      const parent = a.parents[i];
      if (parent && o.parent !== parent) parent.add(o);
      o.visible = a.seen[i] === 1;
    });
    this.next = null;
    if (!b || (b.nodes === a.nodes && b.parents === a.parents)) return;
    const places = new Map(b.nodes.map((o, i) => [o, i]));
    this.next = Int32Array.from(a.nodes, (o, i) => {
      const j = places.get(o) ?? -1;
      return j >= 0 && b.parents[j] === a.parents[i] ? j : -1;
    });
  }
}
