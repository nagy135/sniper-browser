import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Anatomy, type Kind, type Pierced } from '../src/actors/anatomy';
import { cut, Depth, Shatter, tissueOf } from '../src/core/shatter';

const DIR = new THREE.Vector3(0, 0, -1), EYE = new THREE.Vector3(1, 0, 0);

/** Balls: [name, kind, centre, radius] */
function body(...balls: [string, Kind, [number, number, number], number][]): Anatomy {
  const scene = new THREE.Group();
  scene.userData = { joints: '{}', outline: '[]' };
  for (const [name, kind, at, radius] of balls) {
    const g = new THREE.SphereGeometry(radius, 48, 32);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 4).fill(1), 4));
    const m = new THREE.Mesh(g);
    m.name = name; m.position.set(...at); m.userData = { seg: 'torso', kind, label: name };
    scene.add(m);
  }
  return new Anatomy(scene);
}

function shatter(a: Anatomy, pierced?: Pierced[]) {
  const { position, normal } = a as unknown as { position: Float32Array; normal: Float32Array };
  const s = new Shatter(a), taken: number[] = [], info = new Uint8Array(a.count * 4).fill(255);
  const hit = pierced ?? a.trace(position, DIR, [-1, 1], () => true);
  let steps = 0;
  for (const _ of s.run(hit, position, normal, info, DIR, EYE, (_, t) => taken.push(t))) steps++;
  return { s, hit, taken, steps, position };
}
/** Surface of the pieces with this mark: 0 outside, 1 cuts, 2 inner side of a wall */
function area(s: Shatter, sort: number): number {
  const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3()), end = s.ranges[2][0] + s.ranges[2][1];
  let sum = 0;
  for (let i = 0; i < end; i += 3) {
    if (s.shard[s.index[i] * 4 + 2] !== sort) continue;
    a.fromArray(s.position, s.index[i] * 3); b.fromArray(s.position, s.index[i + 1] * 3); c.fromArray(s.position, s.index[i + 2] * 3);
    sum += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return sum;
}

describe('an organ that breaks', () => {
  it('keeps its whole surface: the pieces cover exactly what they replace', () => {
    const a = body(['liver', 'liver', [0, 0, -0.1], 0.05]), { s, taken, position } = shatter(a);
    const [x, y, z] = [0, 1, 2].map(() => new THREE.Vector3());
    let before = 0;
    for (const t of taken) { x.fromArray(position, a.index[t] * 3); y.fromArray(position, a.index[t + 1] * 3); z.fromArray(position, a.index[t + 2] * 3); before += y.sub(x).cross(z.sub(x)).length() / 2; }
    expect(new Set(taken).size).toBe(taken.length);
    expect(area(s, 0) / before).toBeCloseTo(1, 2);
    expect(area(s, 1)).toBeGreaterThan(before * 0.5);
    expect(area(s, 2)).toBe(0);
  });

  it('crushes the middle, tears pieces off around it and leaves the edge in place', () => {
    const { s } = shatter(body(['liver', 'liver', [0, 0, -0.1], 0.08]));
    const cells = Array.from({ length: s.cellCount }, (_, i) => s.cells.subarray(i * 12, i * 12 + 12)), t = tissueOf({ name: 'liver', kind: 'liver', seg: 'torso' });
    expect(cells.some((c) => c[11] === 1)).toBe(true);
    expect(cells.some((c) => c[7] === 1 && c[11] === 0)).toBe(true);
    for (const c of cells) if (c[3] > t.loose * 1.25) expect(c[7]).toBe(0);
    for (let i = 0; i < s.count; i++) {
      const r = Math.hypot(s.position[i * 3], s.position[i * 3 + 1]);
      if (r > t.radius * 3.2) expect(s.shard[i * 4 + 3]).toBe(0);
    }
  });

  it('keeps torn pieces in the wound: none is thrown further than the damage reaches, and they do not sink as a whole', () => {
    for (const kind of ['liver', 'heart', 'brain', 'lung', 'bowel', 'bone'] as const) {
      const { s } = shatter(body([kind, kind, [0, 0, -0.1], 0.06])), t = tissueOf({ name: kind, kind, seg: 'torso' });
      const loose = Array.from({ length: s.cellCount }, (_, i) => s.cells.subarray(i * 12, i * 12 + 12)).filter((c) => c[7] === 1);
      expect(loose.length).toBeGreaterThan(5);
      const far = loose.map((c) => Math.hypot(c[4], c[5], c[6]));
      if (kind !== 'bone') expect(Math.max(...far)).toBeLessThan(t.radius * 1.1);
      expect(Math.abs(loose.reduce((sum, c) => sum + c[5], 0) / loose.length)).toBeLessThan(t.out * 0.5);
    }
  });

  it('gives a hollow organ an inner side and a solid one none', () => {
    expect(area(shatter(body(['heart', 'heart', [0, 0, -0.1], 0.045])).s, 2)).toBeGreaterThan(0.005);
    expect(area(shatter(body(['spleen', 'liver', [0, 0, -0.1], 0.045])).s, 2)).toBe(0);
  });

  it('sorts lungs and bones apart and works in small steps', () => {
    const { s, steps } = shatter(body(['rib', 'bone', [0, 0, -0.03], 0.008], ['lung_L', 'lung', [0, 0, -0.1], 0.05], ['liver', 'liver', [0, 0, -0.2], 0.04]));
    expect(s.ranges.every(([, n]) => n > 0 && n % 3 === 0)).toBe(true);
    expect(steps).toBeGreaterThan(20);
    const end = s.ranges[2][0] + s.ranges[2][1];
    for (let i = 0; i < end; i++) if (s.index[i] >= s.count) throw new Error('points past the last corner');
    for (let i = 0; i < s.count * 3; i++) if (!Number.isFinite(s.position[i]) || !Number.isFinite(s.normal[i])) throw new Error('not a number');
  });

  it('survives a round that only brushes a thin part, and starts afresh', () => {
    const a = body(['aorta', 'artery', [0.006, 0, -0.1], 0.005]), { s } = shatter(a, [{ part: a.parts[0], from: 0.1, to: 0.1 }]);
    expect(s.cellCount).toBeGreaterThan(1);
    s.reset();
    expect([s.count, s.cellCount, ...s.ranges.flat()]).toEqual(Array(8).fill(0));
  });
});

describe('the tools for it', () => {
  it('cuts a square in half and carries the rest along', () => {
    const half = cut([[0, 0, 0, 0], [1, 0, 0, 1], [1, 1, 0, 1], [0, 1, 0, 0]], 1, 0, 0, 0.5);
    expect(half).toHaveLength(4);
    for (const p of half) { expect(p[0]).toBeLessThanOrEqual(0.5); expect(p[3]).toBeCloseTo(p[0]); }
    expect(cut(half, 1, 0, 0, -1)).toEqual([]);
  });

  it('knows the depth under a surface', () => {
    const g = new THREE.SphereGeometry(0.05, 48, 32), d = new Depth([-0.07, -0.07, -0.07], [0.07, 0.07, 0.07], 0.003, 0.009);
    for (const _ of d.fill(g.attributes.position.array as Float32Array, g.index!.array)) { /* to the end */ }
    for (const [x, y, z] of [[1, 0, 0], [0, 1, 0], [0, 0, -1], [0.6, 0.48, 0.64]]) {
      for (const r of [0.045, 0.05, 0.055]) expect(d.at(x * r, y * r, z * r)).toBeCloseTo(0.05 - r, 2);
      expect(d.at(x * 0.03, y * 0.03, z * 0.03)).toBeCloseTo(d.most, 3);
      expect(d.at(x * 0.2, y * 0.2, z * 0.2)).toBe(-d.most);
    }
  });
});
