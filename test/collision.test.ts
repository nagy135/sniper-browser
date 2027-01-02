import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CollisionWorld } from '../src/core/collision';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('collision bounds', () => {
  it('tests only nearby instances and reports the original mesh and transformed normal', () => {
    const world = new CollisionWorld(), root = new THREE.Group();
    root.position.set(13, 4, -10);
    root.rotation.y = Math.PI / 3;
    root.userData.surface = 'wood';
    const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 128);
    root.add(boxes);
    const matrix = new THREE.Matrix4().makeRotationZ(0.35).scale(v(1.5, 0.8, 2));
    for (let i = 0; i < boxes.count; i++) boxes.setMatrixAt(i, matrix.setPosition((i - 42) * 5, 0, 0));
    world.addStatic(root);
    const transform = boxes.matrixWorld.clone().multiply(matrix.setPosition(0, 0, 0));
    const from = v(2, 0, 0).applyMatrix4(transform), to = v(0, 0, 0).applyMatrix4(transform);
    const reads = vi.spyOn(boxes, 'getMatrixAt');
    expect(world.raycast(from, v(1, 0, 0).applyMatrix4(transform))).toBeNull();
    const hit = world.raycast(from, to)!;
    expect(reads.mock.calls.length).toBeLessThan(8);
    expect(hit.object).toBe(boxes);
    expect(hit.surface).toBe('wood');
    expect(hit.normal.distanceTo(v(1, 0, 0).transformDirection(transform))).toBeLessThan(1e-7);
    expect(hit.point.distanceTo(v(0.5, 0, 0).applyMatrix4(transform))).toBeLessThan(1e-7);
    boxes.visible = false;
    expect(world.raycast(from, to)).toBeNull();
    boxes.visible = true;
    world.remove(root);
    expect(world.raycast(from, to)).toBeNull();
  });

  it('follows broken and restored panes', () => {
    const world = new CollisionWorld(), pane = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 16);
    pane.userData.breakable = true;
    for (let i = 0; i < pane.count; i++) pane.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 2, 0, 0));
    world.addStatic(pane);
    for (const y of [0, -500, 0]) {
      pane.setMatrixAt(3, new THREE.Matrix4().makeTranslation(6, y, 0));
      pane.instanceMatrix.needsUpdate = true;
      expect(!!world.raycast(v(6, 0, 2), v(6, 0, -2))?.breakable).toBe(y === 0);
    }
  });

  it('moves a dynamic mesh through a stationary segment without rebuilding the world', () => {
    const world = new CollisionWorld(), root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5), new THREE.MeshBasicMaterial());
    root.add(mesh);
    world.addDynamic(root);
    for (const x of [-500, 0, 500]) {
      root.position.x = x;
      root.updateMatrixWorld(true);
      const hit = world.raycast(v(0.01, 0.1, 2), v(0.01, 0.1, -2));
      expect(hit?.object).toBe(x === 0 ? mesh : undefined);
    }
  });
});
