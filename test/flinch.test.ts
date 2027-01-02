import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ActorImpl } from '../src/actors/actor';
import { Flinch } from '../src/actors/flinch';
import { LimbMotion } from '../src/actors/ragdoll';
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

  for (const [model, sex, side] of [['suit-navy', 'm', 'L'], ['business-woman-burgundy', 'f', 'R']] as const) {
    it(`keeps the palm and curled fingers on the ${side} sleeve from the catch through the escape (${model})`, async () => {
      const file = readFileSync(new URL(`../public/assets/characters/clips-${sex}.glb`, import.meta.url));
      const { animations } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(Uint8Array.from(file).buffer, '');
      const { root, bones } = standing(model), mixer = new THREE.AnimationMixer(root);
      const other = side === 'R' ? 'L' : 'R', scale = sex === 'm' ? 1 : 0.94;
      root.scale.setScalar(scale);
      root.rotation.y = Math.PI / 2;
      for (const [part, share] of [['Forearm', 0.9], ['Forearm', 0.45], ['Forearm', 0.14], ['UpperArm', 0.38], ['UpperArm', 0.8]] as const) {
        const joint = bones[`${side}_${part}`], end = bones[`${side}_${part === 'Forearm' ? 'Hand' : 'Forearm'}`];
        const radius = part === 'Forearm' ? 0.044 : 0.055;
        const stump = (out: THREE.Vector3) => out.lerpVectors(at(joint), at(end), share);
        const flinch = new Flinch('arm', side, impulse, 0, true, stump);
        let maxGap = 0, maxFingerGap = 0, maxSlide = 0, minFacing = 1, maxSetback = 0, minClearance = Infinity;
        for (let frame = 10; frame <= 100; frame++) {
          const t = frame / 20, clip = t < 1.4 ? 'idle-breathe' : t < 2.4 ? 'crouch' : 'run';
          const action = mixer.clipAction(animations.find((a) => a.name === clip)!).play();
          mixer.setTime(t);
          root.updateMatrixWorld(true);
          const feet = [at(bones.L_Foot), at(bones.R_Foot)];
          flinch.pose(bones, t, V(1), V(0, 0, 1), scale, clip === 'run' ? 2.5 : 0, false);
          const hand = bones[`${other}_Hand`], palm = at(hand).lerp(at(bones[`${other}_Finger2`]), 0.65);
          const sleeve = new THREE.Line3(at(joint), stump(V()));
          const contact = sleeve.closestPointToPoint(palm, true, V());
          maxSetback = Math.max(maxSetback, sleeve.end.distanceTo(contact) / scale);
          const inward = contact.sub(palm);
          maxGap = Math.max(maxGap, Math.abs(inward.length() / scale - radius));
          minFacing = Math.min(minFacing, inward.normalize().dot(V().setFromMatrixColumn(hand.matrixWorld, 1).normalize()));
          const finger = at(bones[`${other}_Finger22`]);
          maxFingerGap = Math.max(maxFingerGap, Math.abs(sleeve.closestPointToPoint(finger, true, V()).distanceTo(finger) / scale - radius));
          const forearm = new THREE.Line3(at(bones[`${other}_Forearm`]), at(hand));
          const chin = at(bones.Head).addScaledVector(V().setFromMatrixColumn(bones.Head.matrixWorld, 1).normalize(), 0.052 * scale);
          minClearance = Math.min(minClearance, forearm.closestPointToPoint(chin, true, V()).distanceTo(chin) / scale);
          maxSlide = Math.max(maxSlide, feet[0].distanceTo(at(bones.L_Foot)), feet[1].distanceTo(at(bones.R_Foot)));
          action.stop();
        }
        expect(maxGap).toBeLessThan(0.03);
        expect(maxSetback).toBeLessThan(0.06);
        expect(minClearance).toBeGreaterThan(0.08);
        expect(minFacing).toBeGreaterThan(0.8);
        expect(maxFingerGap).toBeLessThan(0.04);
        expect(maxSlide).toBeLessThan(0.005);
      }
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

  function carrying(clip = 'idle-breathe', prop = 'briefcase') {
    const model = 'suit-navy', material = new THREE.MeshBasicMaterial();
    const clips = new Map(['idle-breathe', 'walk', 'run-panic', 'phone', 'drink', 'crouch'].map((name) => [name, new THREE.AnimationClip(name, 1, [])]));
    const actor = new ActorImpl({
      id: 'target', role: 'target', model, position: [1, 0, 2], face: 180, prop,
      script: [{ do: 'play', clip, seconds: 10 }], escape: [{ do: 'run', to: [1, 20] }],
    }, {
      key: model, scene: standing(model).root, mesh: [], hip: 0.9, clips,
      headFit: { halfWidth: 0.1, front: 0.1, back: -0.1, top: 0.2, chest: [] },
    }, {
      ground: () => 0, emit: () => {}, hasFlag: () => false, meta: {},
      wound: { flesh: material, inside: material, pieces: [], warm: new THREE.Group(), stains: { spray: material, splash: material, pool: material } },
    });
    const scene = new THREE.Scene();
    scene.add(actor.object, actor.dropped);
    const hit: ActorHit = { role: 'target', actorId: actor.id, zone: 'arm', side: 'R', point: at(actor.bones.R_Hand), normal: V(0, 0, 1), distance: 100 };
    return { actor, scene, hit };
  }

  it('lets go of visible light props before raising the hands, also on the recording', () => {
    for (const [clip, prop] of [['idle-breathe', 'glass'], ['drink', 'none'], ['phone', 'none'], ['clipboard', 'none'], ['crouch', 'radio']] as const) {
      const { actor, scene } = carrying(clip, prop);
      const tape = new Tape([actor.object, actor.dropped]);
      tape.record(0);
      actor.alarm(V(1, 0, 10));
      for (let frame = 1; frame <= 105; frame++) {
        actor.think(1 / 60); actor.pose(1 / 60); tape.record(frame / 60);
      }
      expect(actor.dropped.children).toHaveLength(1);
      const item = actor.dropped.children[0].children[0];
      const centre = () => new THREE.Box3().setFromObject(item).getCenter(V());
      const grounded = centre();
      expect(grounded.y).toBeLessThan(0.09);
      tape.show(0); scene.updateMatrixWorld(true);
      expect(centre().y).toBeGreaterThan(0.5);
      tape.show(1.75); scene.updateMatrixWorld(true);
      expect(centre().distanceTo(grounded)).toBeLessThan(0.01);
      actor.dispose();
    }
  });

  it('keeps a rifle, umbrella or briefcase through an alarm', () => {
    for (const prop of ['rifle', 'umbrella', 'briefcase']) {
      const { actor } = carrying('idle-breathe', prop);
      actor.play('startled');
      actor.play('cower');
      expect(actor.dropped.children).toHaveLength(0);
      actor.dispose();
    }
  });

  it('releases the phone and lets the injured hand leave the ear without snapping', () => {
    const { actor, hit } = carrying('phone');
    const advance = () => { actor.think(1 / 60); actor.pose(1 / 60); };
    advance();
    const { R_Hand: hand, Head: head } = actor.bones;
    const before = at(hand);
    expect(before.distanceTo(at(head))).toBeLessThan(0.25);
    actor.flinch(hit, impulse);
    expect(actor.dropped.children).toHaveLength(1);
    advance();
    expect(at(hand).distanceTo(before)).toBeLessThan(0.08);
    for (let i = 0; i < 30; i++) advance();
    expect(at(hand).distanceTo(at(head))).toBeGreaterThan(0.35);
    for (let i = 0; i < 240; i++) advance();
    expect(at(hand).distanceTo(at(head))).toBeGreaterThan(0.5);
    actor.dispose();
  });

  it('transfers wrist rotation and swing to the item once, independently of deck travel', () => {
    const sample = (angle: number, travel: number) => {
      const { root, bones, pose } = standing(), motion = new LimbMotion();
      motion.sample(root, bones, 1 / 60);
      pose('R_Hand', V(1), angle);
      root.position.x += travel;
      root.updateMatrixWorld(true);
      motion.sample(root, bones, 1 / 60);
      return motion.release(bones, 'R', at(bones.R_Hand).add(V(0, -0.22, 0)), 1);
    };
    const still = sample(0, 0.1);
    expect(still.v.length()).toBeLessThan(1e-6);
    expect(still.spin.length()).toBeLessThan(1e-6);
    for (const sign of [-1, 1]) {
      const { v, spin } = sample(sign * 3, 0.1);
      expect(spin.x).toBeCloseTo(sign * Math.PI, 2);
      expect(v.z).toBeCloseTo(-sign * 0.22 * Math.PI, 2);
      expect(v.x).toBeCloseTo(0);
    }
    const fast = sample(20, 0);
    expect(fast.v.length()).toBeCloseTo(3);
    expect(fast.spin.length()).toBeCloseTo(7);
    expect(sample(90, 0).v.length()).toBe(0);
  });

  it('lets a briefcase tip around its centre while retaining the carrier’s speed exactly once', () => {
    for (const walking of [false, true]) {
      const { actor, hit } = carrying();
      if (walking) actor.setScript([{ do: 'walk', to: [1, 20] }]);
      for (let i = 0; i < 50; i++) { actor.think(1 / 60); actor.pose(1 / 60); }
      const speed = actor.velocity.z;
      expect(speed).toBeCloseTo(walking ? 1.35 : 0);
      actor.flinch(hit, impulse);
      const item = actor.dropped.children[0], z = item.position.z, rotation = item.quaternion.clone();
      actor.think(1 / 60);
      // The procedural grip contributes a small residual even on a stationary clip.
      expect(Math.abs((item.position.z - z) * 60 - speed)).toBeLessThan(0.01);
      expect(item.quaternion.angleTo(rotation)).toBeGreaterThan(0.01);
      actor.dispose();
    }
  });

  it('drops the briefcase from the struck hand, then keeps it on the ground through escape and replay', () => {
    const { actor, scene, hit } = carrying();
    const tape = new Tape([actor.object, actor.dropped]);
    tape.record(0);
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
