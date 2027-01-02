import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { across, along, Anatomy, crossing, type Kind, type Pierced } from '../src/actors/anatomy';
import { named, Passage, SCAN } from '../src/core/xray';

const part = (name: string, label: string, kind: Kind, from: number, to = from + 0.02): Pierced => ({ part: { name, label, kind, seg: 'torso', from: 0, to: 0 }, from, to });

/** A body of boxes: [name, kind, centre, size] */
function body(...boxes: [string, Kind, [number, number, number], [number, number, number]][]): Anatomy {
  const scene = new THREE.Group();
  scene.userData = { joints: '{}', outline: '[]' };
  for (const [name, kind, at, size] of boxes) {
    const g = new THREE.BoxGeometry(...size, 12, 12, 12);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 4).fill(1), 4));
    const m = new THREE.Mesh(g);
    m.name = name; m.position.set(...at); m.userData = { seg: 'torso', kind, label: name };
    scene.add(m);
  }
  return new Anatomy(scene);
}
const points = (a: Anatomy) => (a as unknown as { position: Float32Array }).position;
const all = () => true;

describe('the way of the round through the body', () => {
  const dir = new THREE.Vector3(0, 0, -1);

  it('meets the parts in order, with the depth of each', () => {
    const a = body(['liver', 'liver', [0, 0, -0.3], [0.1, 0.1, 0.1]], ['rib', 'bone', [0, 0, -0.1], [0.1, 0.02, 0.01]], ['kidney', 'organ', [0.3, 0, -0.2], [0.1, 0.1, 0.1]]);
    const found = a.trace(points(a), dir, [0, 0.6], all);
    expect(found.map((p) => p.part.name)).toEqual(['rib', 'liver']);
    expect(found[1].from).toBeCloseTo(0.25, 3);
    expect(found[1].to).toBeCloseTo(0.35, 3);
  });

  it('leaves out what lies beyond the body', () => {
    const a = body(['liver', 'liver', [0, 0, -0.8], [0.1, 0.1, 0.1]]);
    expect(a.trace(points(a), dir, [0, 0.6], all)).toEqual([]);
  });

  it('leads a round that passes an organ closely into it, and leaves a round that meets one alone', () => {
    const a = body(['lung_L', 'lung', [0.11, 0, -0.2], [0.14, 0.2, 0.14]]), step = a.toOrgan(points(a), dir)!;
    expect(step.x).toBeGreaterThan(0.04);
    expect(step.length()).toBeLessThan(0.12);
    expect(step.dot(dir)).toBeCloseTo(0);
    const inside = body(['lung_L', 'lung', [0, 0, -0.2], [0.14, 0.2, 0.14]]);
    expect(inside.toOrgan(points(inside), dir)).toBeNull();
    const far = body(['lung_L', 'lung', [0.5, 0, -0.2], [0.1, 0.1, 0.1]]);
    expect(far.toOrgan(points(far), dir)).toBeNull();
  });

  it('leads a round past a bone through its middle', () => {
    const a = body(['humerus', 'bone', [0.03, 0, -0.05], [0.02, 0.3, 0.02]]), step = a.toBone(points(a), dir, [0, 0.1], all)!;
    expect(step.x).toBeCloseTo(0.03, 2);
    expect(Math.abs(step.y)).toBeLessThan(0.01);
  });

  it('knows a triangle it crosses, one it brushes and one it misses', () => {
    const s = new Float32Array([1, 1, 1]);
    expect(crossing(new Float32Array([-1, 1, 0]), new Float32Array([-1, -1, 1]), s, 0, 1, 2, 0)).toBeCloseTo(1);
    expect(crossing(new Float32Array([0.002, 1, 1]), new Float32Array([0, -1, 1]), s, 0, 1, 2, 0.003)).toBeCloseTo(1);
    expect(crossing(new Float32Array([0.5, 1, 1]), new Float32Array([0, -1, 1]), s, 0, 1, 2, 0.003)).toBeNaN();
  });

  it('measures square to the path', () => {
    const d = new THREE.Vector3(0.3, -0.2, -0.9).normalize(), { side, up } = across(d);
    for (const v of [side.dot(d), up.dot(d), side.dot(up)]) expect(v).toBeCloseTo(0);
    expect(along([[0, 0], [1, 2], [2, 3]], 1.5)).toBeCloseTo(2.5);
    expect(along([[0, 0], [1, 2], [2, 3]], 3)).toBeCloseTo(4);
  });
});

describe('what the replay names', () => {
  it('names organs before bones, in the order of the path', () => {
    const list = named([part('rib5_L', 'Rib', 'bone', 0.01), part('lung_L', 'Left lung', 'lung', 0.03), part('heart', 'Heart', 'heart', 0.08), part('t6', 'Spine', 'bone', 0.2)]);
    expect(list.map((p) => p.part.label)).toEqual(['Left lung', 'Heart', 'Spine']);
  });
  it('names each thing once, and four at most, with the heart among them', () => {
    const list = named([part('lung_L', 'Left lung', 'lung', 0), part('lung_L2', 'Left lung', 'lung', 0.1), part('stomach', 'Stomach', 'organ', 0.11), part('spleen', 'Spleen', 'organ', 0.12), part('liver', 'Liver', 'liver', 0.13), part('heart', 'Heart', 'heart', 0.14), part('aorta', 'Aorta', 'artery', 0.15)]);
    expect(list).toHaveLength(4);
    expect(new Set(list.map((p) => p.part.label)).size).toBe(4);
    expect(list.some((p) => p.part.label === 'Heart')).toBe(true);
  });
  it('names the bones when nothing else was hit', () => {
    expect(named([part('tibia_L', 'Shin bone', 'bone', 0)]).map((p) => p.part.label)).toEqual(['Shin bone']);
    expect(named([])).toEqual([]);
  });
});

describe('the clock of the look inside', () => {
  it.each([[-0.02, 0.06], [0, 0.25], [0.2, 0.45]])('runs forward and agrees with itself from %f to %f', (from, to) => {
    const p = new Passage(from, to);
    let last = -Infinity;
    for (let t = 0; t <= p.total; t += 0.02) { const s = p.at(t); expect(s).toBeGreaterThan(last); last = s; }
    expect(p.at(SCAN.open)).toBeCloseTo(from);
    expect(p.at(SCAN.open + p.crossing)).toBeCloseTo(to);
    for (const s of [from, (from + to) / 2, to, to + 0.2]) expect(p.at(p.when(s))).toBeCloseTo(s, 5);
  });
});
