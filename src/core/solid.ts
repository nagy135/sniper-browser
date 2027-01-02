import * as THREE from 'three';

const point = new THREE.Vector3();

/** A finite support for a falling body, placed in the world or on a moving deck. */
export class Solid {
  private readonly local: THREE.Matrix4;
  private readonly world: THREE.Matrix4;
  private readonly inverse: THREE.Matrix4;
  private readonly half: THREE.Vector3;

  constructor(centre: THREE.Vector3Tuple, size: THREE.Vector3Tuple, pitch = 0) {
    this.half = new THREE.Vector3(...size).multiplyScalar(0.5);
    this.local = new THREE.Matrix4().makeRotationX(pitch).setPosition(...centre);
    this.world = this.local.clone();
    this.inverse = this.local.clone().invert();
  }

  place(frame: THREE.Matrix4): this {
    this.world.multiplyMatrices(frame, this.local);
    this.inverse.copy(this.world).invert();
    return this;
  }

  /** Height of the top face on a vertical line, for the deck's ground query. */
  top(x: number, z: number): number {
    const m = this.inverse.elements, h = this.half;
    const y = (h.y - m[1] * x - m[9] * z - m[13]) / m[5];
    const p = point.set(x, y, z).applyMatrix4(this.inverse);
    return Math.abs(p.x) <= h.x && Math.abs(p.z) <= h.z ? y : -Infinity;
  }

  /** Sphere against the closest point on the box, or the nearest face if already inside. */
  contact(at: THREE.Vector3, radius: number, normal: THREE.Vector3): number {
    const p = point.copy(at).applyMatrix4(this.inverse), h = this.half;
    const x = Math.abs(p.x) - h.x, y = Math.abs(p.y) - h.y, z = Math.abs(p.z) - h.z;
    const gap = Math.max(x, y, z);
    if (gap >= radius) return 0;
    let distance = gap;
    if (gap > 0) {
      normal.set(Math.sign(p.x) * Math.max(x, 0), Math.sign(p.y) * Math.max(y, 0), Math.sign(p.z) * Math.max(z, 0));
      distance = normal.length();
      if (distance >= radius) return 0;
    } else if (gap === x) normal.set(p.x < 0 ? -1 : 1, 0, 0);
    else if (gap === y) normal.set(0, p.y < 0 ? -1 : 1, 0);
    else normal.set(0, 0, p.z < 0 ? -1 : 1);
    normal.transformDirection(this.world);
    return radius - distance;
  }
}
