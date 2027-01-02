import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Tape } from '../src/core/tape';

describe('tape', () => {
  it('shows any moment again, also between two frames', () => {
    const root = new THREE.Group(), bone = new THREE.Object3D();
    root.add(bone);
    const tape = new Tape([root]);
    for (let i = 0; i <= 10; i++) {
      bone.position.x = i;
      bone.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.1);
      tape.record(5 + i * 0.1);
    }
    tape.show(5.25);
    expect(bone.position.x).toBeCloseTo(2.5);
    expect(2 * Math.acos(bone.quaternion.w)).toBeCloseTo(0.25, 3);
    tape.show(99);
    expect(bone.position.x).toBe(10);
    tape.show(0);
    expect(bone.position.x).toBe(0);
  });

  it('gives a dropped object back and hides what was not there yet', () => {
    const root = new THREE.Group(), hand = new THREE.Object3D(), cup = new THREE.Object3D(), late = new THREE.Object3D();
    root.add(hand);
    hand.add(cup);
    hand.position.set(1, 0, 0);
    const tape = new Tape([root]);
    tape.record(0);
    root.attach(cup);
    tape.record(1);
    cup.position.y = -1;
    root.add(late);
    tape.record(2);
    tape.show(0.5);
    expect(cup.parent).toBe(hand);
    expect(cup.position.x).toBe(0);
    expect(late.visible).toBe(false);
    tape.show(1.5);
    expect(cup.parent).toBe(root);
    expect(cup.position.toArray()).toEqual([1, -0.5, 0]);
    tape.show(2);
    expect(late.visible).toBe(true);
  });

  it('restores who was visible', () => {
    const root = new THREE.Group();
    const tape = new Tape([root]);
    tape.record(0);
    root.visible = false;
    tape.record(1);
    tape.show(0.2);
    expect(root.visible).toBe(true);
    tape.show(1);
    expect(root.visible).toBe(false);
  });
});
