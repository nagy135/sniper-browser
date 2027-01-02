import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Ragdoll, type Lost } from '../src/actors/ragdoll';
import { cutAt } from '../src/actors/sever';
import { rng } from '../src/core/math';
import { effect, reportShot, tornPart } from '../src/core/score';
import type { ShotRecord } from '../src/core/types';
import { standing } from './skeleton';

const at = (b: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
const flat = () => 0;

describe('a torn off limb', () => {
  beforeEach(() => void vi.spyOn(Math, 'random').mockImplementation(rng(5)));
  afterEach(() => void vi.restoreAllMocks());

  it('is cut where the round struck, and a hand or a foot goes whole', () => {
    const { bones } = standing();
    const knee = at(bones.L_Calf), ankle = at(bones.L_Foot);
    const shin = cutAt(bones, 'L_Calf', knee.clone().lerp(ankle, 0.5))!;
    expect(shin).toMatchObject({ side: 'L', part: 'Calf', gone: ['Foot'] });
    expect(shin.share).toBeCloseTo(0.5, 1);
    expect(bones.L_Calf.localToWorld(shin.at.clone()).distanceTo(knee.clone().lerp(ankle, 0.5))).toBeLessThan(0.02);
    expect(cutAt(bones, 'R_Hand', at(bones.R_Hand))).toMatchObject({ side: 'R', part: 'Forearm', gone: ['Hand'] });
    expect(cutAt(bones, 'R_Thigh', at(bones.R_Thigh))!.gone).toEqual(['Calf', 'Foot']);
    expect(cutAt(bones, 'Spine2', at(bones.Spine2))).toBeNull();
  });

  for (const [body, gone, bone] of [['foreR', ['handR'], 'R_Hand'], ['thighL', ['calfL', 'footL'], 'L_Calf']] as const)
    it(`falls on its own after a cut in ${body}`, () => {
      const { bones, root } = standing();
      const loose = new THREE.Bone();
      root.add(loose);
      loose.position.copy(root.worldToLocal(at(bones[bone])));
      root.updateMatrixWorld(true);
      let landed = 0;
      const limb = Ragdoll.limb(bones, 1, {
        body, share: 0.6, gone: [...gone], bones: [{ bone: loose, from: bone, body: gone[0] }],
        velocity: new THREE.Vector3(0, 2, -4), spin: new THREE.Vector3(6, 0, 3),
      }, flat, () => void landed++);
      const before = at(bones.Pelvis);
      let t = 0;
      for (; t < 12 && !limb.settled; t += 1 / 60) { limb.update(1 / 60); root.updateMatrixWorld(true); }
      expect(limb.settled).toBe(true);
      expect(landed).toBeGreaterThan(0);
      expect(at(loose).y).toBeGreaterThan(-0.05);
      expect(at(loose).y).toBeLessThan(0.25);
      expect(at(loose).z, 'flies along the path of the round').toBeLessThan(-0.5);
      expect(at(bones.Pelvis).distanceTo(before), 'leaves the body alone').toBe(0);
    });

  it('is missing from the falling body, which still comes to rest', () => {
    const lost: Lost[] = [{ body: 'calfL', share: 0.4, gone: ['footL'] }];
    for (let i = 0; i < 6; i++) {
      const { bones, root } = standing();
      const doll = new Ragdoll(bones, bones.Root, 1, new THREE.Vector3(), new THREE.Vector3(0, 0, -7), 'leg', at(bones.L_Calf), flat, () => {}, false, [], undefined, lost);
      let t = 0, gap = 0;
      for (; t < 14 && !doll.settled; t += 1 / 60) { doll.update(1 / 60); root.updateMatrixWorld(true); gap = Math.max(gap, doll.gap()); }
      expect(t, 'lies still').toBeLessThan(8);
      expect(gap, 'joints hold').toBeLessThan(0.05);
      expect(at(bones.Spine2).y).toBeLessThan(0.45);
    }
  });
});

describe('what a limb hit counts for', () => {
  const shot = (s: Partial<ShotRecord>) => ({ range: 200, flightTime: 0.3, outcome: 'target', ...s }) as ShotRecord;

  it('kills at once through a leg and after a while through an arm', () => {
    expect(effect({ zone: 'leg' })).toBe('dead');
    expect(effect({ zone: 'arm' })).toBe('bleeding');
    expect(effect({ zone: 'chest' })).toBe('dead');
    expect(tornPart('L_Hand')).toBe('Hand');
    expect(tornPart(undefined)).toBeUndefined();
  });

  it('reports the shot the target bled out from, not a later miss', () => {
    const hand = shot({ zone: 'arm', severed: 'Hand', fatal: true }), miss = shot({ outcome: 'miss' });
    expect(reportShot({ success: true, shots: [miss, hand, miss] })).toBe(hand);
    const graze = shot({ zone: 'arm', fatal: false }), kill = shot({ zone: 'chest', fatal: true });
    expect(reportShot({ success: true, shots: [graze, kill] })).toBe(kill);
  });
});
