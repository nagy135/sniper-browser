import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HEAD_LOOKS } from '../src/actors/headLooks';
import { cutFor, cutOpen, cuttable, skull } from '../src/actors/wound';

const fit = { halfWidth: 0.075, front: 0.1, back: -0.095, top: 0.205, chest: [] };
const shot = (look = HEAD_LOOKS[4]) => cutFor(fit, new THREE.Vector3(0.1, 0.1, 0), new THREE.Vector3(0, -1, 0), look);
/** What the shader gets */
const uniforms = (m: THREE.Material) => {
  const s = { uniforms: {} as Record<string, { value: THREE.Vector4 }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>' };
  m.onBeforeCompile(s as never, null as never);
  return s;
};

describe('head wound', () => {
  it('is closed on everyone who was not shot', () => {
    const shared = cuttable(new THREE.MeshPhysicalMaterial(), new THREE.Matrix4());
    expect(uniforms(shared).uniforms.uCutAt.value.w).toBe(0);
    const one = cutOpen(shared, shot())!;
    expect(uniforms(one.material).uniforms.uCutAt.value.w).toBe(1);
    expect(uniforms(shared).uniforms.uCutAt.value.w, 'others with the same head').toBe(0);
    one.show(0.5);
    expect(uniforms(one.material).uniforms.uCutAt.value.w, 'blood runs on').toBe(1.5);
    one.show(-1);
    expect(uniforms(one.material).uniforms.uCutAt.value.w).toBe(0);
  });

  it('compiles into the program that is already in use', () => {
    const shared = cuttable(new THREE.MeshPhysicalMaterial(), new THREE.Matrix4()), made = cutOpen(shared, shot())!.material;
    expect(made.customProgramCacheKey()).toBe(shared.customProgramCacheKey());
    expect(uniforms(made).fragmentShader).toBe(uniforms(shared).fragmentShader);
  });

  it('takes over what a mission added to the material', () => {
    const shared = cuttable(new THREE.MeshPhysicalMaterial(), new THREE.Matrix4()), before = shared.onBeforeCompile;
    shared.onBeforeCompile = (s, r) => { before.call(shared, s, r); s.fragmentShader += '// baked light'; };
    shared.customProgramCacheKey = () => 'actor-head|field';
    const made = cutOpen(shared, shot())!.material;
    expect(uniforms(made).fragmentShader).toContain('// baked light');
    expect(uniforms(made).uniforms.uCutAt.value.w).toBe(1);
    expect(made.customProgramCacheKey()).toBe('actor-head|field');
  });

  it('leaves other materials alone', () => expect(cutOpen(new THREE.MeshPhysicalMaterial(), shot())).toBeNull());

  it.each(HEAD_LOOKS)('opens the side the bullet leaves by, and stays inside the head: $name', (look) => {
    for (let i = 0; i < 20; i++) {
      const cut = shot(look), mesh = skull(fit, cut, new THREE.MeshBasicMaterial()), box = new THREE.Box3().setFromObject(mesh);
      expect(cut.normal.y, 'away from the face').toBeLessThan(0);
      for (const x of [...box.min.toArray(), ...box.max.toArray()]) expect(Number.isFinite(x)).toBe(true);
      expect(Math.max(...box.min.toArray().map(Math.abs), ...box.max.toArray())).toBeLessThan(0.25);
    }
  });
});
