import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ActorImpl } from '../src/actors/actor';
import { Flinch } from '../src/actors/flinch';
import { makeCapsules, updateCapsules, wpos } from '../src/actors/rig';
import { rng } from '../src/core/math';
import { Tape } from '../src/core/tape';
import type { ActorHit } from '../src/core/types';
import { standing } from './skeleton';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const at = (b: THREE.Object3D) => wpos(b, V());
const impulse = V(0, -0.5, -14);

describe('nonfatal hits', () => {
  beforeEach(() => void vi.spyOn(Math, 'random').mockImplementation(rng(12)));
  afterEach(() => void vi.restoreAllMocks());

  for (const side of ['L', 'R'] as const) {
    const other = side === 'R' ? 'L' : 'R';
    it(`tracks the ${side} arm through the hit and draws the hand in to protect it`, () => {
      const { bones } = standing();
      const caps = makeCapsules();
      updateCapsules(caps, bones, 1);
      const hand = bones[`${side}_Hand`], shoulder = bones[`${side}_UpperArm`];
      const cap = caps.find((c) => c.zone === 'arm' && c.a.distanceTo(at(hand)) < 0.001);
      expect(cap?.side).toBe(side);
      const before = at(hand), upper = at(shoulder);
      const flinch = new Flinch('arm', side, impulse, 2);
      flinch.pose(bones, 2.055, V(0, 0, 1), V(-1), 1, 0, false);
      expect(at(shoulder).z).toBeLessThan(upper.z - 0.025);
      const fresh = standing().bones;
      flinch.pose(fresh, 2.5, V(0, 0, 1), V(-1), 1, 0, false);
      const guarded = at(fresh[`${side}_Hand`]);
      expect(guarded.y).toBeGreaterThan(before.y + 0.12);
      expect(guarded.z).toBeGreaterThan(at(fresh.Spine2).z + 0.16);
      expect(at(fresh[`${other}_Hand`]).distanceTo(at(fresh[`${side}_Forearm`]))).toBeLessThan(0.18);
    });

    it(`takes the weight off the ${side} leg without sliding the planted foot`, () => {
      const { root, bones } = standing('business-woman-burgundy');
      root.rotation.y = Math.PI / 2;
      root.scale.setScalar(1.1);
      root.updateMatrixWorld(true);
      const hit = bones[`${side}_Foot`], sound = bones[`${other}_Foot`];
      const a = at(hit), b = at(sound), hip = at(bones.Pelvis);
      new Flinch('leg', side, impulse, 0).pose(bones, 0.33, V(1), V(0, 0, 1), 1.1, 0, false);
      expect(at(sound).distanceTo(b)).toBeLessThan(0.005);
      expect(at(hit).y - a.y).toBeGreaterThan(0.07);
      expect(hip.y - at(bones.Pelvis).y).toBeGreaterThan(0.12);
      expect(at(bones.Pelvis).sub(hip).z * (side === 'R' ? -1 : 1)).toBeGreaterThan(0.08);
    });
  }

  it('limps in sync with the injured foot reaching the ground', () => {
    const sag = (raised: 'L' | 'R') => {
      const { bones, pose } = standing();
      pose(`${raised}_Thigh`, V(1), 45);
      const hip = at(bones.Pelvis);
      new Flinch('leg', 'L', impulse, 0).pose(bones, 1.2, V(0, 0, 1), V(-1), 1, 4, false);
      return hip.y - at(bones.Pelvis).y;
    };
    expect(sag('R')).toBeGreaterThan(0.03);
    expect(sag('L')).toBeLessThan(0.005);
  });

  it('leaves a seated actor in the seat and gives the pose back to the clip after recovery', () => {
    for (const time of [0, 0.35, 4.1]) {
      const { bones } = standing(), foot = at(bones.R_Foot), chest = at(bones.Spine2);
      new Flinch('leg', 'R', impulse, 0).pose(bones, time, V(0, 0, 1), V(-1), 1, 0, true);
      expect(at(bones.R_Foot).distanceTo(foot)).toBe(0);
      if (time === 0.35) expect(at(bones.Spine2).distanceTo(chest)).toBeGreaterThan(0.025);
      else expect(at(bones.Spine2).distanceTo(chest)).toBe(0);
    }
  });

  it('drops the briefcase from the struck hand, then keeps it on the ground through escape and replay', () => {
    const model = 'suit-navy', material = new THREE.MeshBasicMaterial();
    const clips = new Map(['idle-breathe', 'run-panic'].map((name) => [name, new THREE.AnimationClip(name, 1, [])]));
    const actor = new ActorImpl({
      id: 'target', role: 'target', model, position: [1, 0, 2], face: 180, prop: 'briefcase',
      script: [{ do: 'play', clip: 'idle-breathe', seconds: 10 }], escape: [{ do: 'run', to: [1, 20] }],
    }, {
      key: model, scene: standing(model).root, mesh: [], hip: 0.9, clips,
      headFit: { halfWidth: 0.1, front: 0.1, back: -0.1, top: 0.2, chest: [] },
    }, {
      ground: () => 0, emit: () => {}, hasFlag: () => false, meta: {},
      wound: { flesh: material, pieces: [], warm: new THREE.Group(), stains: { spray: material, splash: material, pool: material } },
    });
    const scene = new THREE.Scene();
    scene.add(actor.object, actor.dropped);
    const tape = new Tape([actor.object, actor.dropped]);
    tape.record(0);
    const hit: ActorHit = { role: 'target', actorId: actor.id, zone: 'arm', side: 'R', point: at(actor.bones.R_Hand), normal: V(0, 0, 1), distance: 100 };
    actor.flinch(hit, impulse);
    actor.alarm(V(1, 0, 10));
    const bag = actor.dropped.children[0].children[0];
    const centre = () => new THREE.Box3().setFromObject(bag).getCenter(V());
    const held = centre();
    const advance = (frame: number) => {
      actor.think(1 / 60); actor.pose(1 / 60); tape.record(frame / 60);
    };
    for (let frame = 1; frame <= 60; frame++) advance(frame);
    const grounded = centre();
    expect(grounded.y).toBeCloseTo(0.05, 2);
    for (let frame = 61; frame <= 120; frame++) advance(frame);
    expect(actor.position.z).toBeGreaterThan(5);
    expect(centre().distanceTo(grounded)).toBeLessThan(0.015);
    actor.kill({ ...hit, zone: 'chest', point: at(actor.bones.Spine2) }, impulse, [], false);
    for (let frame = 121; frame <= 145; frame++) advance(frame);
    tape.show(0); scene.updateMatrixWorld(true);
    expect(centre().distanceTo(held)).toBeLessThan(0.001);
    tape.show(2.4); scene.updateMatrixWorld(true);
    expect(centre().distanceTo(grounded)).toBeLessThan(0.015);
    actor.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
