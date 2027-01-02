import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Blood, type Cast } from '../src/core/blood';

beforeEach(() => {
  // The simulation only needs a canvas for its stain textures.
  const noop = () => {};
  const ctx = { beginPath: noop, lineTo: noop, fill: noop, save: noop, translate: noop, rect: noop, clip: noop, fillRect: noop, restore: noop };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
});
afterEach(() => { vi.unstubAllGlobals(); });

function setup() {
  const parent = new THREE.Group(), normal = new THREE.Vector3(0, 1, 0);
  const cast: Cast = (from, to) => {
    if (from.y <= 0 || to.y > 0) return null;
    const point = from.clone().lerp(to, from.y / (from.y - to.y));
    return { point, normal, surface: 'dirt', parent };
  };
  return { parent, cast, blood: new Blood(() => {}) };
}

describe('blood', () => {
  it('throws the bulk of the spray out of the exit and reproduces the same trajectories', () => {
    const { blood, cast, parent } = setup();
    const entry = new THREE.Vector3(0, 1.4, 0), exit = new THREE.Vector3(0.25, 1.4, 0), axis = new THREE.Vector3(1, 0, 0);
    blood.spray(entry, exit, axis, cast);
    blood.update(1 / 60);
    const start = blood.beads.instanceMatrix.array.slice(0, blood.beads.count * 16);
    expect(blood.scraps.count).toBeGreaterThan(0);
    for (let i = 0; i < 120; i++) blood.update(1 / 60);
    const fan = parent.children[0] as THREE.BatchedMesh;
    const centres = Array.from({ length: fan.instanceCount }, (_, i) =>
      fan.getBoundingBoxAt(fan.getGeometryIdAt(i), new THREE.Box3())!.getCenter(new THREE.Vector3()));
    expect(centres.filter(p => p.x > exit.x).length).toBeGreaterThan(centres.length * 0.75);
    expect(centres.some(p => p.x < entry.x)).toBe(true);
    axis.negate();
    blood.replay(0, true);
    blood.update(1 / 60);
    expect(blood.beads.instanceMatrix.array.slice(0, blood.beads.count * 16)).toEqual(start);
  });

  it('records a moving trail, then replays from the current pose without adding stains', () => {
    const { parent, cast, blood } = setup();
    let x = 0;
    blood.spurt((at, direction) => {
      at.set(x, 1.25, 0);
      direction.set(0, 0, 1);
      return true;
    }, 2, cast);
    for (let frame = 0; frame < 180; frame++) {
      x = frame / 20;
      blood.update(1 / 60);
    }
    const trail = parent.children[0] as THREE.BatchedMesh;
    const marks = Array.from({ length: trail.instanceCount }, (_, i) => i);
    expect(marks.length).toBeGreaterThanOrEqual(4);
    const centres = marks.map(i => trail.getBoundingBoxAt(trail.getGeometryIdAt(i), new THREE.Box3())!.getCenter(new THREE.Vector3()));
    expect(Math.max(...centres.map(p => p.x)) - Math.min(...centres.map(p => p.x))).toBeGreaterThan(3);
    expect(blood.beads.count).toBe(0);
    blood.replay(-0.2, false);
    blood.update(0);
    expect(marks.every(i => !trail.getVisibleAt(i))).toBe(true);
    expect(blood.beads.count).toBe(0);
    x = 11;
    blood.replay(0, true);
    blood.update(0);
    expect(blood.beads.count).toBeGreaterThan(0);
    const matrix = new THREE.Matrix4();
    blood.beads.getMatrixAt(0, matrix);
    expect(matrix.elements[12]).toBeCloseTo(x);
    for (let frame = 1; frame <= 180; frame++) {
      blood.replay(frame / 60, false);
      blood.update(1 / 60);
    }
    expect(parent.children).toHaveLength(1);
    expect(trail.instanceCount).toBe(marks.length);
    expect(marks.every(i => trail.getVisibleAt(i))).toBe(true);
    expect(blood.beads.count).toBe(0);
  });

  it('stops wounds independently and clears pending emissions', () => {
    const { blood, cast, parent } = setup();
    const stopped = vi.fn(() => false);
    const running = vi.fn((at: THREE.Vector3, direction: THREE.Vector3) => {
      at.set(0, 1, 0);
      direction.set(1, 0, 0);
      return true;
    });
    blood.spurt(stopped, 6, cast);
    blood.spurt(running, 6, cast);
    for (let i = 0; i < 90; i++) blood.update(1 / 60);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(blood.beads.count).toBeGreaterThan(0);
    expect(parent.children.length).toBeGreaterThan(0);
    running.mockClear();
    blood.clear();
    blood.update(1 / 60);
    expect(running).not.toHaveBeenCalled();
    expect(blood.beads.visible).toBe(false);
    expect(parent.children.length).toBe(0);
  });

  it('keeps cloth debris separate from blood', () => {
    const { blood, parent } = setup();
    blood.burst(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), 'cloth');
    blood.update(1 / 60);
    expect(blood.scraps.count).toBeGreaterThan(0);
    expect(blood.beads.count).toBe(0);
    expect(parent.children).toHaveLength(0);
  });

  it('recycles the oldest stains when multiple wounds leave a long trail', () => {
    const { blood, cast, parent } = setup();
    for (const x of [-1, 1]) blood.spurt((at, direction) => {
      at.set(x, 1.2, 0);
      direction.set(x, 0, 0);
      return true;
    }, 20, cast);
    for (let i = 0; i < 1320; i++) blood.update(1 / 60);
    expect(parent.children).toHaveLength(1);
    const trail = parent.children[0] as THREE.BatchedMesh;
    expect(trail.instanceCount).toBe(trail.maxInstanceCount);
    blood.clear();
    expect(parent.children).toHaveLength(0);
  });
});
