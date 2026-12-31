/** Local building blocks shared by m03 and m08: metre-UV geometry batches, smoke, flames, windsock, ground drift. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SurfaceKind } from '../core/types';

export type V3 = [number, number, number];

/** Replaces UVs with a box projection in metres, the convention of every kit material. */
export function metreUv(source: THREE.BufferGeometry, offset = 0): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.copy(b).sub(a).cross(c.clone().sub(a));
    const x = Math.abs(n.x), y = Math.abs(n.y), z = Math.abs(n.z);
    [a, b, c].forEach((v, k) => {
      const s = y >= x && y >= z ? [v.x, v.z] : x >= z ? [v.z, v.y] : [v.x, v.y];
      uv[(i + k) * 2] = s[0] + offset;
      uv[(i + k) * 2 + 1] = s[1] + offset * 0.37;
    });
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  return g;
}

/** Box with small chamfers so that edges catch light. */
export function chamferBox(w: number, h: number, d: number, bevel = 0.02): THREE.BufferGeometry {
  const r = Math.min(bevel, w / 3, h / 3, d / 3);
  if (r < 0.004) return new THREE.BoxGeometry(w, h, d);
  const s = new THREE.Shape();
  const x = w / 2 - r, y = h / 2 - r;
  s.moveTo(-x, -y).lineTo(x, -y).lineTo(x, y).lineTo(-x, y).closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelSegments: 1, bevelSize: r, bevelThickness: r, steps: 1 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}

interface Put { at?: V3; yaw?: number; pitch?: number; roll?: number; bevel?: number }

/** Collects static parts and merges them into one mesh per material. */
export class Batch {
  private readonly lists = new Map<THREE.Material, { surface: SurfaceKind; items: THREE.BufferGeometry[] }>();
  private seed = 0;
  private readonly stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  /** Everything added inside `fn` is placed relative to `at` / `yaw` (degrees). */
  within(at: V3, yaw: number, fn: () => void): void {
    const top = this.stack[this.stack.length - 1];
    this.stack.push(top.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (yaw * Math.PI) / 180), new THREE.Vector3(1, 1, 1))));
    fn();
    this.stack.pop();
  }

  add(material: THREE.Material, surface: SurfaceKind, geometry: THREE.BufferGeometry, o: Put = {}): void {
    const g = metreUv(geometry, (this.seed += 0.83));
    const deg = Math.PI / 180;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...(o.at ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler((o.pitch ?? 0) * deg, (o.yaw ?? 0) * deg, (o.roll ?? 0) * deg, 'YXZ')), new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m.premultiply(this.stack[this.stack.length - 1]));
    const list = this.lists.get(material) ?? { surface, items: [] };
    list.items.push(g);
    this.lists.set(material, list);
  }
  /** `at` is the centre of the box */
  box(material: THREE.Material, surface: SurfaceKind, size: V3, o: Put = {}): void {
    this.add(material, surface, chamferBox(...size, o.bevel ?? 0.015), o);
  }
  cyl(material: THREE.Material, surface: SurfaceKind, r0: number, r1: number, h: number, o: Put & { sides?: number } = {}): void {
    this.add(material, surface, new THREE.CylinderGeometry(r1, r0, h, o.sides ?? 16), o);
  }
  /** Round bar between two points */
  rod(material: THREE.Material, surface: SurfaceKind, a: V3, b: V3, r: number, sides = 8): void {
    const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p);
    const g = new THREE.CylinderGeometry(r, r, d.length(), sides);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
    this.add(material, surface, g);
  }
  tube(material: THREE.Material, surface: SurfaceKind, points: V3[], r: number, sides = 6): void {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    this.add(material, surface, new THREE.TubeGeometry(curve, points.length * 8, r, sides));
  }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, { surface, items }] of this.lists) {
      const g = mergeGeometries(items)!;
      items.forEach((i) => i.dispose());
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      mesh.name = `${name}:${material.name || surface}`;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.surface = surface;
      group.add(mesh);
    }
    return group;
  }
}

/** Overrides the global snow cover for one kit material (terrain with its own snow layer, sheltered walls). */
export function fixedSnow<T extends THREE.Material>(material: T, amount: number): T {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.kitSnow = { value: amount };
  };
  return material;
}

const NOISE = /* glsl */ `
float fxHash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float fxNoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(fxHash(i),fxHash(i+vec2(1,0)),f.x),mix(fxHash(i+vec2(0,1)),fxHash(i+vec2(1,1)),f.x),f.y); }
float fxFbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<4;i++){ s+=fxNoise(p)*a; p=mat2(1.6,1.2,-1.2,1.6)*p+3.7; a*=0.5; } return s; }
`;

function ghost<T extends THREE.Mesh>(mesh: T): T {
  mesh.userData.noCollide = true;
  mesh.userData.bulletproof = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

export interface Emitter {
  object: THREE.Object3D;
  /** Puffs per second */
  rate: number;
  position: THREE.Vector3;
  update(dt: number, wind: THREE.Vector3): void;
  dispose(): void;
}

/** Soft wind-blown puffs for smoke, exhaust, steam and dust. */
export function createSmoke(o: { at: V3; rate: number; life: number; size: [number, number]; rise: number; color: string; opacity: number; spread?: number; count?: number; drag?: number }): Emitter {
  const count = o.count ?? Math.ceil(o.rate * o.life * 1.3) + 2;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('uv', quad.attributes.uv);
  const offset = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const data = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aOffset', offset);
  geometry.setAttribute('aData', data);
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { color: { value: new THREE.Color(o.color) } }]),
    vertexShader: /* glsl */ `attribute vec3 aOffset; attribute vec4 aData; varying vec2 vUv; varying vec2 vS;
      #include <fog_pars_vertex>
      void main(){ vUv=uv; vS=aData.yw; float c=cos(aData.z),s=sin(aData.z); vec2 q=mat2(c,s,-s,c)*position.xy*aData.x;
        vec4 mvPosition=viewMatrix*vec4(aOffset,1.0); mvPosition.xy+=q; gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `uniform vec3 color; varying vec2 vUv; varying vec2 vS;
      #include <fog_pars_fragment>
      ${NOISE}
      void main(){ vec2 p=vUv*2.0-1.0; float r=length(p); float n=fxFbm(vUv*3.2+vS.y*17.0);
        float a=smoothstep(1.0,0.15,r+(n-0.47)*0.9)*vS.x; if(a<0.003) discard;
        gl_FragColor=vec4(color*(0.72+0.55*n+0.16*p.y),a);
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, fog: true,
  });
  const mesh = ghost(new THREE.Mesh(geometry, material));
  mesh.renderOrder = 1010;
  const puffs = Array.from({ length: count }, () => ({ age: 1e9, life: 1, seed: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), rot: 0, spin: 0 }));
  let pending = 0;
  const position = new THREE.Vector3(...o.at);
  const self: Emitter = {
    object: mesh, rate: o.rate, position,
    update(dt, wind) {
      pending += dt * self.rate;
      let live = 0;
      for (const q of puffs) {
        if (q.age >= q.life && pending >= 1) {
          pending -= 1;
          q.age = 0;
          q.life = o.life * (0.75 + Math.random() * 0.5);
          q.seed = Math.random();
          const s = o.spread ?? 0.1;
          q.p.copy(position).add(new THREE.Vector3((Math.random() - 0.5) * s, 0, (Math.random() - 0.5) * s));
          q.v.set((Math.random() - 0.5) * 0.3, o.rise, (Math.random() - 0.5) * 0.3);
          q.rot = Math.random() * 6.28;
          q.spin = (Math.random() - 0.5) * 0.7;
        }
        if (q.age >= q.life) continue;
        q.age += dt;
        const k = 1 - Math.exp(-dt * (o.drag ?? 1.4));
        q.v.x += (wind.x * 0.85 - q.v.x) * k;
        q.v.z += (wind.z * 0.85 - q.v.z) * k;
        q.v.y += (o.rise * 0.45 - q.v.y) * k * 0.6;
        q.p.addScaledVector(q.v, dt);
        q.rot += q.spin * dt;
        const t = Math.min(1, q.age / q.life);
        offset.setXYZ(live, q.p.x, q.p.y, q.p.z);
        data.setXYZW(live, o.size[0] + (o.size[1] - o.size[0]) * Math.pow(t, 0.7), o.opacity * Math.min(1, t * 9) * (1 - t) * (1 - t), q.rot, q.seed);
        live++;
      }
      pending = Math.min(pending, 2);
      geometry.instanceCount = live;
      mesh.visible = live > 0;
      offset.needsUpdate = data.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
  return self;
}

/** Flames for a barrel or brazier: crossed shader cards that lean with the wind. */
export function createFlames(at: V3, width: number, height: number): { object: THREE.Mesh; update(time: number, wind: THREE.Vector3): void; dispose(): void } {
  const quads = [0, 60, 120].map((a) => new THREE.PlaneGeometry(width, height, 1, 6).translate(0, height / 2, 0).rotateY((a * Math.PI) / 180));
  const geometry = mergeGeometries(quads)!;
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 }, lean: { value: new THREE.Vector2() } }]),
    vertexShader: /* glsl */ `uniform vec2 lean; varying vec2 vUv;
      #include <fog_pars_vertex>
      void main(){ vUv=uv; vec3 p=position; p.xz+=lean*uv.y*uv.y; vec4 mvPosition=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `uniform float time; varying vec2 vUv;
      #include <fog_pars_fragment>
      ${NOISE}
      void main(){ vec2 p=vec2(vUv.x*2.0-1.0,vUv.y); float n=fxFbm(vec2(p.x*1.8+3.0,p.y*2.2-time*2.6))+0.5*fxFbm(vec2(p.x*4.0,p.y*4.0-time*4.2));
        float body=1.0-smoothstep(0.0,1.0,abs(p.x)/(0.85*(1.05-p.y)+0.02)); float f=body*smoothstep(0.02,0.12,p.y)*(n*1.5-p.y*1.05); f=smoothstep(0.12,0.62,f);
        if(f<0.01) discard; vec3 c=mix(vec3(1.0,0.16,0.02),vec3(1.0,0.62,0.18),f); gl_FragColor=vec4(c*f*6.0,f);
        #ifdef USE_FOG
          vec4 hf=heightFog(vFogWorld); gl_FragColor.rgb*=1.0-hf.a; gl_FragColor.a*=1.0-hf.a;
        #endif
      }`,
    transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const object = ghost(new THREE.Mesh(geometry, material));
  object.position.set(...at);
  object.renderOrder = 1011;
  return {
    object,
    update(time, wind) {
      material.uniforms.time.value = time;
      (material.uniforms.lean.value as THREE.Vector2).set(wind.x, wind.z).multiplyScalar(0.05 * height).clampLength(0, height * 0.6);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Striped windsock on a mast. Hangs in calm air, stands straight out near 8 m/s, always points downwind. */
export function createWindsock(length: number, radius: number, colors: [string, string]): { object: THREE.Mesh; update(dt: number, time: number, wind: THREE.Vector3): void; dispose(): void } {
  const rings = 25, sides = 14;
  const geometry = new THREE.CylinderGeometry(1, 1, 1, sides, rings - 1, true);
  const p = geometry.attributes.position as THREE.BufferAttribute;
  const color = new Float32Array(p.count * 3);
  const [a, b] = colors.map((c) => new THREE.Color(c));
  for (let i = 0; i < p.count; i++) {
    const c = Math.floor((Math.floor(i / (sides + 1)) / rings) * 5) % 2 ? b : a;
    c.toArray(color, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const object = ghost(new THREE.Mesh(geometry, material));
  object.castShadow = true;
  const flow = new THREE.Vector3(3, 0, 0), dir = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), c = new THREE.Vector3();
  return {
    object,
    update(dt, time, wind) {
      flow.lerp(wind, 1 - Math.exp(-dt * 1.6));
      const speed = Math.hypot(flow.x, flow.z);
      const heading = Math.atan2(flow.z, flow.x);
      const lift = Math.min(1, speed / 8);
      c.set(0, 0, 0);
      for (let k = 0; k < rings; k++) {
        const t = k / (rings - 1);
        const droop = (1 - lift) * (0.35 + 0.95 * Math.min(1, t * 2.2)) + Math.sin(time * 5.2 - t * 5) * 0.07 * t * lift;
        const h = heading + Math.sin(time * 3.7 - t * 4) * 0.1 * t;
        dir.set(Math.cos(h) * Math.cos(droop), -Math.sin(droop), Math.sin(h) * Math.cos(droop));
        side.set(-Math.sin(h), 0, Math.cos(h));
        up.crossVectors(side, dir);
        if (k) c.addScaledVector(dir, length / (rings - 1));
        const r = radius * (1 - 0.5 * t) * (0.65 + 0.35 * Math.min(1, lift * 1.6 + (1 - t) * 0.6));
        for (let s = 0; s <= sides; s++) {
          const w = (s / sides) * Math.PI * 2;
          p.setXYZ(k * (sides + 1) + s, c.x + (side.x * Math.cos(w) + up.x * Math.sin(w)) * r, c.y + (side.y * Math.cos(w) + up.y * Math.sin(w)) * r, c.z + (side.z * Math.cos(w) + up.z * Math.sin(w)) * r);
        }
      }
      p.needsUpdate = true;
      geometry.computeVertexNormals();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Streaks of snow or sand racing low over the ground. The clearest wind cue near the target. */
export function createGroundDrift(o: { x: number; z: number; width: number; depth: number; ground: (x: number, z: number) => number; color: string; heights: number[]; scale?: number }): { object: THREE.Group; strength: number; update(dt: number, wind: THREE.Vector3): void; dispose(): void } {
  const object = new THREE.Group();
  const uniforms: Record<string, THREE.IUniform>[] = [];
  const owned: { dispose(): void }[] = [];
  for (const [i, h] of o.heights.entries()) {
    const g = new THREE.PlaneGeometry(o.width, o.depth, Math.ceil(o.width / 3), Math.ceil(o.depth / 1.5)).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k) + o.x, z = p.getZ(k) + o.z;
      p.setXYZ(k, x, o.ground(x, z) + h, z);
    }
    const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { color: { value: new THREE.Color(o.color) }, flow: { value: new THREE.Vector2() }, dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 1 }, seed: { value: i * 13.7 }, rect: { value: new THREE.Vector4(o.x, o.z, o.width / 2, o.depth / 2) }, scale: { value: o.scale ?? 1 } }]);
    uniforms.push(u);
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: /* glsl */ `varying vec3 vP;
        #include <fog_pars_vertex>
        void main(){ vP=position; vec4 mvPosition=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `varying vec3 vP; uniform vec3 color; uniform vec2 flow,dir; uniform float strength,seed,scale; uniform vec4 rect;
        #include <fog_pars_fragment>
        ${NOISE}
        void main(){ vec2 q=vP.xz-flow; vec2 s=vec2(dot(q,dir),dot(q,vec2(-dir.y,dir.x)))*scale; float w=fxFbm(q*0.13*scale+seed);
          float n=fxFbm(vec2(s.x*0.16,s.y*1.5+w*2.2)+seed)*0.62+fxFbm(vec2(s.x*0.5,s.y*5.0)+seed*2.0)*0.38; float a=smoothstep(0.44,0.80,n+w*0.22)*strength;
          vec2 e=abs(vP.xz-rect.xy)/rect.zw; a*=smoothstep(1.0,0.75,max(e.x,e.y)); if(a<0.004) discard; gl_FragColor=vec4(color,min(a,0.85));
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
    });
    const mesh = ghost(new THREE.Mesh(g, m));
    mesh.renderOrder = 1005 + i;
    object.add(mesh);
    owned.push(g, m);
  }
  const self = {
    object, strength: 1,
    update(dt: number, wind: THREE.Vector3) {
      const speed = Math.hypot(wind.x, wind.z);
      for (const [i, u] of uniforms.entries()) {
        (u.flow.value as THREE.Vector2).add(new THREE.Vector2(wind.x, wind.z).multiplyScalar(dt * (0.7 + i * 0.25)));
        // The streak axis is fixed at start: turning it later would swing the whole pattern.
        if (u.seed.value >= 0 && !object.userData.axis && speed > 0.5) (u.dir.value as THREE.Vector2).set(wind.x / speed, wind.z / speed);
        u.strength.value = self.strength * Math.min(1, Math.max(0, (speed - 1.5) / 6));
      }
      if (speed > 0.5) object.userData.axis = true;
    },
    dispose() {
      owned.forEach((d) => d.dispose());
    },
  };
  return self;
}

/** Evaluates a polyline at constant speed; used for vehicles that follow a road. */
export class Route {
  readonly length: number;
  private readonly at: number[] = [0];
  constructor(readonly points: [number, number][]) {
    for (let i = 1; i < points.length; i++) this.at.push(this.at[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    this.length = this.at[this.at.length - 1];
  }
  sample(s: number): { x: number; z: number } {
    const d = Math.min(this.length, Math.max(0, s));
    let i = 1;
    while (i < this.at.length - 1 && this.at[i] < d) i++;
    const t = (d - this.at[i - 1]) / (this.at[i] - this.at[i - 1] || 1);
    const [a, b] = [this.points[i - 1], this.points[i]];
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t };
  }
}

/** Tint that brings a texture set to a wanted average colour (linear RGB), whatever its scan looked like. */
export function toned(average: readonly number[], wanted: [number, number, number], amount = 1): THREE.Color {
  const f = (i: number) => Math.min(6, 1 + (wanted[i] / Math.max(0.01, average[i]) - 1) * amount);
  return new THREE.Color(f(0), f(1), f(2));
}

const canopySnow = { impostor: { value: 0 }, leaf: { value: 0 } };
/**
 * Conifer crowns have mostly upward normals, so the global snow cover turns them into white blobs. This gives trees their own amount.
 * The tree materials are cached between missions: call `releaseCanopySnow` when the mission ends.
 */
export function setCanopySnow(root: THREE.Object3D, near: number, far: number): void {
  canopySnow.leaf.value = near;
  canopySnow.impostor.value = far;
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!m || m.userData.canopySnow || !m.userData.kitPatched) return;
    m.userData.canopySnow = true;
    const amount = m.name.startsWith('impostor') ? canopySnow.impostor : canopySnow.leaf;
    const previous = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      previous.call(m, shader, renderer);
      shader.uniforms.kitSnow = amount;
    };
    m.needsUpdate = true;
  });
}
export function releaseCanopySnow(): void {
  canopySnow.leaf.value = canopySnow.impostor.value = 0;
}

/** Only the large parts of a distant vehicle draw into the shadow map; trim and handles cost a draw call each and show nothing */
export function lightShadows(root: THREE.Object3D, smallest = 0.9): void {
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || !o.castShadow) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if ((g.boundingSphere?.radius ?? 1) < smallest) o.castShadow = false;
  });
}
