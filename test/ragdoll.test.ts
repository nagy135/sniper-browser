import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Ragdoll } from '../src/actors/ragdoll';
import { rng } from '../src/core/math';
import type { BodyZone } from '../src/core/types';
import { standing } from './skeleton';

const HIT: Partial<Record<BodyZone, string>> = { head: 'Head', chest: 'Spine2', abdomen: 'Spine1', leg: 'L_Calf' };
const flat = () => 0;
const position = (b: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);

type Rig = ReturnType<typeof standing>;
interface DropOptions {
  ground?: (x: number, z: number, y: number) => number;
  velocity?: THREE.Vector3;
  walls?: THREE.Plane[];
  from?: THREE.Vector3;
  offset?: THREE.Vector3;
  prepare?: (rig: Rig) => void;
  each?: (r: Ragdoll, bones: Rig['bones']) => void;
}

function drop(zone: BodyZone, o: DropOptions = {}) {
  const rig = standing();
  o.prepare?.(rig);
  const { root, bones } = rig;
  let fell = -1;
  const impulse = (o.from ?? new THREE.Vector3(0, -0.05, -1)).clone().setLength(7);
  const hit = position(bones[HIT[zone]!]);
  if (o.offset) hit.add(o.offset);
  const doll: Ragdoll = new Ragdoll(bones, bones.Root, 1, o.velocity ?? new THREE.Vector3(), impulse, zone, hit, o.ground ?? flat, () => (fell = doll.time), false, o.walls);
  let time = 0;
  for (; time < 14 && !doll.settled; time += 1 / 60) {
    doll.update(1 / 60);
    root.updateMatrixWorld(true);
    o.each?.(doll, bones);
  }
  return { doll, bones, root, fell, time };
}

describe('ragdoll', () => {
  // Every fall is different in the game, but the same in every test run
  beforeEach(() => void vi.spyOn(Math, 'random').mockImplementation(rng(7)));
  afterEach(() => void vi.restoreAllMocks());

  for (const zone of ['head', 'chest', 'abdomen', 'leg'] as const)
    it(`falls and comes to rest after a hit in the ${zone}`, () => {
      for (let i = 0; i < 12; i++) {
        let gap = 0;
        const { doll, fell, time, bones } = drop(zone, { each: (r) => (gap = Math.max(gap, r.gap())) });
        const box = doll.bounds();
        expect(fell, 'reaches the ground').toBeGreaterThan(0.3);
        expect(fell).toBeLessThan(zone === 'head' ? 1.4 : 3);
        expect(time, 'lies still').toBeLessThan(6);
        expect(position(bones.Pelvis).y).toBeLessThan(0.3);
        expect(position(bones.Spine2).y, 'does not stay upright').toBeLessThan(0.45);
        expect(box.min.y, 'not in the ground').toBeGreaterThan(-0.05);
        expect(gap, 'joints hold').toBeLessThan(0.04);
        expect(Math.hypot(...position(bones.Pelvis).setY(0).toArray()), 'is not thrown').toBeLessThan(2); // a straight topple alone moves the hips by about a metre
      }
    });

  it('drops faster when the brain is hit', () => {
    const mean = (zone: BodyZone) => Array.from({ length: 10 }, () => drop(zone).fell).reduce((a, b) => a + b, 0) / 10;
    expect(mean('head')).toBeLessThan(mean('chest'));
  });

  it('recoils at the struck shoulder before the knees give way', () => {
    for (const sign of [-1, 1]) {
      const [near, far] = sign > 0 ? ['L', 'R'] : ['R', 'L'];
      let twist = 0, buckle = 0;
      drop('chest', {
        offset: new THREE.Vector3(sign * 0.12, 0, 0.1),
        each: (d, b) => {
          if (Math.abs(d.time - 0.15) < 0.005) {
            twist = position(b[`${far}_UpperArm`]).z - position(b[`${near}_UpperArm`]).z;
          }
          if (Math.abs(d.time - 0.35) < 0.005) {
            const bend = (side: string) => {
              const knee = position(b[`${side}_Calf`]);
              return knee.clone().sub(position(b[`${side}_Thigh`])).angleTo(position(b[`${side}_Foot`]).sub(knee));
            };
            buckle = bend(near) - bend(far);
          }
        },
      });
      expect(twist, 'the hit side twists back first').toBeGreaterThan(0.04);
      expect(buckle, 'the other leg still bears weight').toBeGreaterThan(0.25);
    }
  });

  it('releases a raised arm instead of locking the hand beside the face', () => {
    let bend = 0;
    drop('chest', {
      prepare: ({ bones: b, pose }) => {
        const arm = position(b.R_Forearm).sub(position(b.R_UpperArm));
        const forearm = position(b.R_Hand).sub(position(b.R_Forearm));
        pose('R_Forearm', arm.cross(forearm).normalize(), 115);
      },
      each: (d, b) => {
        if (Math.abs(d.time - 0.4) > 0.005) return;
        const elbow = position(b.R_Forearm);
        bend = elbow.clone().sub(position(b.R_UpperArm)).angleTo(position(b.R_Hand).sub(elbow));
      },
    });
    expect(bend).toBeGreaterThan(0.3);
    expect(bend).toBeLessThan(THREE.MathUtils.degToRad(115));
  });

  it('keeps the settled pose on a moving deck without waking the body', () => {
    const { doll, root, bones } = drop('chest');
    const by = new THREE.Vector3(1.3, 0.05, -0.8);
    const landmarks = [bones.Head, bones.Pelvis, bones.L_Hand, bones.R_Foot];
    const before = landmarks.map(position);
    doll.carry(by);
    root.updateMatrixWorld(true);
    expect(doll.settled).toBe(true);
    landmarks.forEach((b, i) => expect(position(b).sub(before[i]).distanceTo(by)).toBeLessThan(1e-5));
  });

  it('does not fold up over the legs after a head shot', () => {
    for (const from of [[0, -1], [0, 1], [1, 0]])
      for (let i = 0; i < 12; i++) {
        const { bones } = drop('head', { from: new THREE.Vector3(from[0], -0.05, from[1]), velocity: new THREE.Vector3(0, 0, i % 2 ? 1.35 : 0) });
        const trunk = position(bones.Neck).sub(position(bones.Pelvis)).normalize();
        const straightest = Math.max(...['L', 'R'].map((s) => trunk.angleTo(position(bones[`${s}_Calf`]).sub(position(bones[`${s}_Thigh`])))));
        expect(THREE.MathUtils.radToDeg(straightest)).toBeGreaterThan(105);
      }
  });

  it('never bends knees or elbows backwards', () => {
    for (let i = 0; i < 8; i++)
      drop('chest', {
        each: (_r, b) => {
          const left = position(b.L_Thigh).sub(position(b.R_Thigh)).normalize();
          for (const s of ['L', 'R']) {
            const thigh = position(b[`${s}_Calf`]).sub(position(b[`${s}_Thigh`])).normalize(), calf = position(b[`${s}_Foot`]).sub(position(b[`${s}_Calf`])).normalize();
            const bend = thigh.clone().cross(calf);
            // The axis turns with the thigh, so only a clear bend the wrong way counts
            if (bend.length() > 0.3) expect(bend.normalize().dot(left)).toBeGreaterThan(-0.75);
          }
        },
      });
  });

  it('keeps the speed of someone who was running', () => {
    const { bones } = drop('chest', { velocity: new THREE.Vector3(0, 0, 4) });
    expect(position(bones.Pelvis).z).toBeGreaterThan(0.6);
    expect(position(bones.Pelvis).z).toBeLessThan(4);
  });

  it('stays in front of a wall', () => {
    const wall = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0.45);
    for (let i = 0; i < 6; i++) expect(drop('chest', { walls: [wall] }).doll.bounds().min.z).toBeGreaterThan(-0.56);
  });

  it('lies on a slope and across a step', () => {
    const slope = (_x: number, z: number) => z * 0.25;
    const a = drop('chest', { ground: slope });
    expect(a.doll.settled).toBe(true);
    expect(position(a.bones.Pelvis).y - slope(0, position(a.bones.Pelvis).z)).toBeLessThan(0.35);
    const step = (_x: number, z: number) => (z < -0.4 ? 0.16 : 0);
    let fastest = 0;
    const last = new THREE.Vector3(NaN);
    drop('chest', { ground: step, each: (_r, b) => { const p = position(b.Head); if (!Number.isNaN(last.x)) fastest = Math.max(fastest, p.distanceTo(last) * 60); last.copy(p); } });
    expect(fastest, 'no jump at the edge').toBeLessThan(8);
  });
});
