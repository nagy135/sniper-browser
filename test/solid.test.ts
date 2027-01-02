import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Ragdoll } from '../src/actors/ragdoll';
import { rng } from '../src/core/math';
import { Solid } from '../src/core/solid';
import { standing } from './skeleton';

describe('furniture contacts', () => {
  afterEach(() => void vi.restoreAllMocks());

  function drop(solids: Solid[]) {
    const { root, bones } = standing();
    root.position.y += 0.8;
    root.updateMatrixWorld(true);
    vi.spyOn(Math, 'random').mockImplementation(rng(7));
    const at = (name: string) => bones[name].getWorldPosition(new THREE.Vector3());
    const landed = vi.fn();
    const doll = new Ragdoll(bones, bones.Root, 1, new THREE.Vector3(), new THREE.Vector3(0, 0, -7),
      'chest', at('Spine2'), () => 0, landed, false, [], undefined, [], solids);
    for (let i = 0; i < 360 && !doll.settled; i++) doll.update(1 / 60);
    expect(doll.settled).toBe(true);
    expect(landed).toHaveBeenCalledOnce();
    return { hips: at('Pelvis'), chest: at('Spine2'), lowest: doll.bounds().min.y };
  }

  it('comes to rest on a raised box and falls to the floor beside it', () => {
    const box = new Solid([0, 0.25, 0], [5, 0.5, 5]);
    const on = drop([box]);
    expect(on.lowest).toBeGreaterThan(0.45);
    expect(on.hips.y).toBeGreaterThan(0.5);
    expect(on.chest.y).toBeLessThan(0.9);
    box.place(new THREE.Matrix4().makeTranslation(4, 0, 0));
    expect(drop([box])).toEqual(drop([]));
  });

  it('eases an overlapping foot out of a seat without throwing it', () => {
    const { bones } = standing();
    const top = 0.06;
    const seat = new Solid([0, top - 0.1, 0], [1, 0.2, 1]);
    const foot = Ragdoll.limb(bones, 1, {
      body: 'calfL', share: 1, gone: ['footL'], bones: [], velocity: new THREE.Vector3(), spin: new THREE.Vector3(),
    }, () => -1, () => {}, [], [seat]);
    const start = foot.bounds().min.y;
    foot.update(1 / 60);
    expect(foot.bounds().min.y - start).toBeLessThan(0.02);
    for (let i = 0; i < 120; i++) foot.update(1 / 60);
    expect(foot.settled).toBe(true);
    expect(foot.bounds().min.y).toBeGreaterThan(top - 0.025);
    expect(foot.bounds().min.y).toBeLessThan(top + 0.06);
  });

  it('follows a turning deck and resolves an embedded centre towards the nearest face', () => {
    const box = new Solid([0, 0.7, -3.8], [1.8, 0.5, 0.54]);
    const deck = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(10, 0, -370);
    const normal = new THREE.Vector3();
    box.place(deck);
    const inside = new THREE.Vector3(0, 0.7, -3.55).applyMatrix4(deck);
    expect(box.top(inside.x, inside.z)).toBeCloseTo(0.95);
    expect(box.top(0, -3.55)).toBe(-Infinity);
    expect(box.contact(inside, 0.08, normal)).toBeCloseTo(0.1);
    expect(normal.x).toBeCloseTo(1);
    expect(box.contact(new THREE.Vector3(0, 0.7, -3.55), 0.08, normal)).toBe(0);
  });

  it('slides round the edge rather than colliding with an extended face', () => {
    const box = new Solid([0, 0, 0], [1, 1, 1]), normal = new THREE.Vector3();
    expect(box.contact(new THREE.Vector3(0, 0.58, 0.58), 0.1, normal)).toBe(0);
    expect(box.contact(new THREE.Vector3(0, 0.53, 0.54), 0.1, normal)).toBeCloseTo(0.05);
    expect(normal.y).toBeCloseTo(0.6);
    expect(normal.z).toBeCloseTo(0.8);
  });
});
