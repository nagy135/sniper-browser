/// <reference types="node" />
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { BoneMap } from '../src/actors/rig';

interface GltfNode { name?: string; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }

/** The bones of a character from its GLB file, arms lowered, standing at the origin. Needs no decoder: only the node list is read. */
export function standing(model = 'suit-navy'): { root: THREE.Group; bones: BoneMap; pose(name: string, axis: THREE.Vector3, degrees: number): void } {
  const file = readFileSync(new URL(`../public/assets/characters/${model}.glb`, import.meta.url));
  const { nodes } = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12))) as { nodes: GltfNode[] };
  const made = nodes.map((n) => {
    const b = new THREE.Bone();
    b.name = n.name ?? '';
    if (n.translation) b.position.fromArray(n.translation);
    if (n.rotation) b.quaternion.fromArray(n.rotation);
    if (n.scale) b.scale.fromArray(n.scale);
    return b;
  });
  const root = new THREE.Group();
  nodes.forEach((n, i) => n.children?.forEach((c) => made[i].add(made[c])));
  made.filter((b) => !b.parent).forEach((b) => root.add(b));
  const bones: BoneMap = {};
  for (const b of made) if (b.name.startsWith('Bip01')) bones[b.name === 'Bip01' ? 'Root' : b.name.replace('Bip01_', '')] = b;
  root.updateMatrixWorld(true);
  const at = (n: string) => new THREE.Vector3().setFromMatrixPosition(bones[n].matrixWorld);
  const pose = (name: string, axis: THREE.Vector3, degrees: number) => {
    const b = bones[name];
    const parent = b.parent!.getWorldQuaternion(new THREE.Quaternion());
    const world = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(new THREE.Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180));
    b.quaternion.copy(parent.invert().multiply(world));
    root.updateMatrixWorld(true);
  };
  for (const s of ['L', 'R']) {
    const arm = at(`${s}_Forearm`).sub(at(`${s}_UpperArm`)).normalize();
    const goal = new THREE.Vector3(Math.sign(arm.x) * 0.16, -1, 0.04).normalize();
    pose(`${s}_UpperArm`, arm.clone().cross(goal).normalize(), THREE.MathUtils.radToDeg(arm.angleTo(goal)));
  }
  root.position.y = -Math.min(at('L_Toe0').y, at('R_Toe0').y) + 0.02;
  root.updateMatrixWorld(true);
  return { root, bones, pose };
}
