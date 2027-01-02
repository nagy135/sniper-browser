import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { findPanes, nearest, outward, withoutPanes } from '../src/world/panes';

/** Upright panes one metre high, each given by its near left corner and its width, facing +z */
function glass(panes: [number, number, number][]): THREE.BufferGeometry {
  const at: number[] = [], index: number[] = [];
  for (const [x, z, w] of panes) { const n = at.length / 3; at.push(x, 0, z, x + w, 0, z, x + w, 1, z, x, 1, z); index.push(n, n + 1, n + 2, n, n + 2, n + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(index); g.computeVertexNormals(); return g;
}

describe('car windows', () => {
  it('finds separate windows and keeps those of a door apart from the body they touch', () => {
    const { list, of } = findPanes(glass([[-0.7, 2, 1.4], [1, 0, 0.5], [1.5, 0, 0.5]]), [12, 18]);
    expect(list.map((p) => p.group)).toEqual([0, 0, 1]);
    expect(list.map((p) => p.laminated)).toEqual([true, false, false]);
    expect([...of]).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it('joins triangles that share corners within one part', () => {
    expect(findPanes(glass([[0, 0, 0.5], [0.5, 0, 0.5]]), [12]).list).toHaveLength(1);
  });

  it('finds the window at a hit and removes only that one', () => {
    const source = glass([[-0.7, 2, 1.4], [1, 0, 0.5]]), { list, of } = findPanes(source, [12]), at = new THREE.Vector3(1.2, 0.5, 0.01);
    expect(nearest(list, at)).toBe(1);
    expect(outward(list[1], at).z).toBeCloseTo(1);
    const left = withoutPanes(source, of, new Set([1]));
    const shown = () => [...left.index!.array].slice(0, left.drawRange.count);
    expect(shown()).toEqual([0, 1, 2, 0, 2, 3]);
    expect(withoutPanes(source, of, new Set([0]), left)).toBe(left);
    expect(shown()).toEqual([4, 5, 6, 4, 6, 7]);
    expect(source.index!.count).toBe(12);
  });
});
