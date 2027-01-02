import { expect, it } from 'vitest';
import * as THREE from 'three';
import { makeCapsules, rayCapsule, updateCapsules } from '../src/actors/rig';
import type { BodyZone } from '../src/core/types';
import { standing } from './skeleton';

for (const [model, nod] of [['suit-navy', 0], ['waistcoat-bald', 9]] as const) {
  it(`leaves a continuous neck between shirt and jaw on ${model} with a ${nod}° nod`, () => {
    const { bones, pose } = standing(model);
    pose('Neck', new THREE.Vector3(1, 0, 0), nod / 4);
    pose('Head', new THREE.Vector3(1, 0, 0), nod * 3 / 4);
    const caps = makeCapsules();
    updateCapsules(caps, bones, 1);
    const base = bones.Neck.getWorldPosition(new THREE.Vector3());
    const neck = caps.find((c) => c.zone === 'neck')!;
    const middle = neck.a.clone().lerp(neck.b, 0.5);

    for (const side of [0, -1, 1]) {
      const dir = new THREE.Vector3(side, 0, side ? 0 : -1);
      const zone = (point: THREE.Vector3) => {
        const from = point.clone().addScaledVector(dir, -0.5);
        let nearest = Infinity, result: BodyZone | undefined;
        for (const cap of caps) {
          const d = rayCapsule(from, dir, cap);
          if (d < nearest) { nearest = d; result = cap.zone; }
        }
        return result;
      };
      expect(zone(middle)).toBe('neck');
      // The collar is higher in profile. Sample across the exposed strip in 1 mm steps.
      for (const offset of [-1, 0, 1]) {
        const at = (mm: number) => zone(base.clone().add(new THREE.Vector3(side ? 0 : 0.015 * offset, mm / 1000, side ? 0.005 * offset : 0)));
        expect(at(side ? 30 : -30)).toBe('chest');
        for (let y = side ? 54 : 0; y <= (side ? 68 : 25); y++) expect(at(y)).toBe('neck');
        expect(at(side ? 100 : 60)).toBe('head');
      }
    }
  });
}
