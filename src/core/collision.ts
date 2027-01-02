import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree, ObjectBVH } from 'three-mesh-bvh';
import type { SurfaceKind, WorldHit } from './types';

THREE.Mesh.prototype.raycast = acceleratedRaycast;
(THREE.BufferGeometry.prototype as unknown as Record<string, unknown>).computeBoundsTree = computeBoundsTree;
(THREE.BufferGeometry.prototype as unknown as Record<string, unknown>).disposeBoundsTree = disposeBoundsTree;

interface Entry {
  mesh: THREE.Mesh;
  box: THREE.Box3 | null; // world box for static meshes
  instances: ObjectBVH | null;
}

const size = new THREE.Vector3();
const byId = (a: number, b: number) => a - b;

/** Bullet and rangefinder collision against everything a mission registers. */
export class CollisionWorld {
  private readonly statics: Entry[] = [];
  private readonly dynamics: THREE.Object3D[] = [];
  private readonly ray = new THREE.Raycaster();
  private readonly direction = new THREE.Vector3();
  private readonly boxHit = new THREE.Vector3();
  private readonly hits: THREE.Intersection[] = [];
  private readonly normalMatrix = new THREE.Matrix3();
  private readonly instance = new THREE.Matrix4();
  private readonly segment = new THREE.Box3();
  private readonly sphere = new THREE.Sphere();
  private readonly proxy = new THREE.Mesh();
  private readonly candidates: number[] = [];
  private readonly query = {
    intersectsBounds: (box: THREE.Box3) => this.segment.intersectsBox(box) && this.ray.ray.intersectsBox(box),
    intersectsObject: (_: THREE.Object3D, id: number) => { this.candidates.push(id); },
  };

  private prepare(mesh: THREE.Mesh): void {
    const g = mesh.geometry as THREE.BufferGeometry & { boundsTree?: unknown; computeBoundsTree(o?: unknown): void };
    if (!g.boundsTree && g.attributes.position && (g.index?.count ?? g.attributes.position.count) > 90) {
      if ((g.attributes.position as THREE.BufferAttribute & { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute !== true) {
        g.computeBoundsTree({ indirect: true });
      }
    }
  }

  private static solid(o: THREE.Object3D): o is THREE.Mesh {
    const m = o as THREE.Mesh;
    return m.isMesh === true && m.userData.bulletproof !== false && m.userData.noCollide !== true && !(m as THREE.SkinnedMesh).isSkinnedMesh;
  }

  addStatic(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!CollisionWorld.solid(o)) return;
      this.prepare(o);
      const box = new THREE.Box3().setFromObject(o);
      // An array gives ObjectBVH world-space bounds. Only index leaves, since
      // ObjectBVH traverses children too. Breakable panes move during replays.
      const m = o as THREE.InstancedMesh;
      const instances = m.isInstancedMesh && m.count > 4 && !m.children.length && !m.userData.breakable ? new ObjectBVH([m]) : null;
      if (instances && !m.boundingSphere) m.computeBoundingSphere();
      this.statics.push({ mesh: o, box: box.isEmpty() ? null : box.expandByScalar(0.05), instances });
    });
  }

  addDynamic(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!CollisionWorld.solid(o)) return;
      this.prepare(o);
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    });
    this.dynamics.push(root);
  }

  private readonly castDynamic = (o: THREE.Object3D): void => {
    if (!CollisionWorld.solid(o)) return;
    // BVH raycasts invert the world matrix even for a short segment a kilometre
    // from a vehicle. Reject those segments using the current pose first.
    const local = o.geometry.boundingSphere;
    if (local && !(o as THREE.InstancedMesh).isInstancedMesh && !(o as THREE.BatchedMesh).isBatchedMesh) {
      this.sphere.copy(local).applyMatrix4(o.matrixWorld);
      this.sphere.radius *= Math.sqrt(3); // conservative even for a sheared parent transform
      if (!this.segment.intersectsSphere(this.sphere)) return;
    }
    o.raycast(this.ray, this.hits);
  };

  remove(root: THREE.Object3D): void {
    for (let i = this.statics.length - 1; i >= 0; i--) {
      let p: THREE.Object3D | null = this.statics[i].mesh;
      while (p && p !== root) p = p.parent;
      if (p) this.statics.splice(i, 1);
    }
    const d = this.dynamics.indexOf(root);
    if (d >= 0) this.dynamics.splice(d, 1);
  }

  clear(): void {
    this.statics.length = 0;
    this.dynamics.length = 0;
  }

  /** Same narrow phase and tie order as InstancedMesh.raycast, for just the instances along the segment. */
  private castInstances(mesh: THREE.InstancedMesh, index: ObjectBVH): void {
    const { candidates, proxy, hits } = this;
    if (mesh.boundingSphere && !this.ray.ray.intersectsSphere(this.sphere.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld))) return;
    candidates.length = 0;
    index.shapecast(this.query);
    if (!candidates.length) return;
    if (candidates.length > 1) candidates.sort(byId);
    proxy.geometry = mesh.geometry;
    proxy.material = mesh.material;
    for (const id of candidates) {
      mesh.getMatrixAt(id, proxy.matrixWorld);
      proxy.matrixWorld.premultiply(mesh.matrixWorld);
      const start = hits.length;
      proxy.raycast(this.ray, hits);
      for (let i = start; i < hits.length; i++) {
        hits[i].instanceId = id;
        hits[i].object = mesh;
      }
    }
  }

  raycast(from: THREE.Vector3, to: THREE.Vector3): WorldHit | null {
    this.direction.copy(to).sub(from);
    const length = this.direction.length();
    if (length < 1e-6) return null;
    this.direction.divideScalar(length);
    this.ray.set(from, this.direction);
    this.ray.near = 0;
    this.ray.far = length;
    (this.ray as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    this.hits.length = 0;
    this.segment.makeEmpty().expandByPoint(from).expandByPoint(to);
    for (const { mesh, box, instances } of this.statics) {
      if (!mesh.visible || (box && !this.segment.intersectsBox(box))) continue;
      if (box && !box.containsPoint(from)) {
        const p = this.ray.ray.intersectBox(box, this.boxHit);
        if (!p || p.distanceToSquared(from) > length * length) continue;
      }
      if (instances) this.castInstances(mesh as THREE.InstancedMesh, instances);
      else mesh.raycast(this.ray, this.hits);
    }
    for (const root of this.dynamics) root.traverseVisible(this.castDynamic);
    let best: THREE.Intersection | null = null;
    for (const h of this.hits) if (h.distance <= length && (!best || h.distance < best.distance)) best = h;
    if (!best) return null;
    const normal = new THREE.Vector3(0, 1, 0);
    if (best.face) {
      const m = best.object as THREE.InstancedMesh;
      if (m.isInstancedMesh && best.instanceId !== undefined) {
        m.getMatrixAt(best.instanceId, this.instance);
        this.instance.premultiply(m.matrixWorld);
        this.normalMatrix.getNormalMatrix(this.instance);
      } else this.normalMatrix.getNormalMatrix(best.object.matrixWorld);
      normal.copy(best.face.normal).applyMatrix3(this.normalMatrix).normalize();
      if (normal.dot(this.direction) > 0) normal.negate();
    }
    return {
      point: best.point.clone(),
      normal,
      distance: best.distance,
      object: best.object,
      surface: surfaceOf(best.object),
      breakable: best.object.userData.breakable === true,
    };
  }

  /** World bounds of all static geometry, used to fit the static shadow map. */
  bounds(maxSize: number): THREE.Box3 {
    const all = new THREE.Box3();
    for (const { box } of this.statics) {
      if (!box) continue;
      box.getSize(size);
      if (size.x < maxSize && size.z < maxSize) all.union(box);
    }
    return all;
  }
}

function surfaceOf(o: THREE.Object3D): SurfaceKind {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (p.userData.surface) return p.userData.surface as SurfaceKind;
    p = p.parent;
  }
  return 'concrete';
}
