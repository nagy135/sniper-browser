/**
 * What a rifle round does to a head. It carries about 5 kJ: the pressure bursts the skull towards the far side.
 * The head meshes are cut open in the shader, along a ragged surface across the path of the bullet; `skull()` fills the
 * opening. All lengths are metres in the space of the head bone: x to the crown, y out of the face, z to the side.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HeadFit } from './assets';

type Vec = THREE.Vector3;
const V = (x = 0, y = 0, z = 0): Vec => new THREE.Vector3(x, y, z);
const { smoothstep } = THREE.MathUtils;
export const any = (from: number, to: number): number => from + Math.random() * (to - from);

/** The opening: everything beyond a plane that waves give a torn edge. Same numbers in the shader and for the skull. */
export interface Cut { at: Vec; normal: Vec; seed: number; /** Path of the bullet */ entry: Vec; path: Vec }
const WAVES: [number, number, number, number][] = [[47, 61, 53, 0.0085], [-83, 71, 97, 0.006], [151, -173, 139, 0.0035]];
const LOWEST = 0.02; // the jaw and the neck always stay

/** How far a point lies inside the opening, negative outside */
function beyond(p: Vec, c: Cut): number {
  let d = (p.x - c.at.x) * c.normal.x + (p.y - c.at.y) * c.normal.y + (p.z - c.at.z) * c.normal.z;
  WAVES.forEach(([x, y, z, size], i) => (d += size * Math.sin(p.x * x + p.y * y + p.z * z + c.seed * (i + 1))));
  return d;
}

/** Smooth noise, 0 to 1 */
export function noise(x: number, y: number, z: number): number {
  const hash = (a: number, b: number, c: number) => { const h = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return h - Math.floor(h); };
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), ease = (t: number) => t * t * (3 - 2 * t), u = ease(x - i), v = ease(y - j), w = ease(z - k);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t, row = (b: number, c: number) => mix(hash(i, b, c), hash(i + 1, b, c), u);
  return mix(mix(row(j, k), row(j + 1, k), v), mix(row(j, k + 1), row(j + 1, k + 1), v), w);
}

const middle = (fit: HeadFit): Vec => V(0.108, (fit.front + fit.back) / 2, 0);

/** `entry` and `path` in the space of the head bone */
export function cutFor(fit: HeadFit, entry: Vec, path: Vec): Cut {
  // The skull gives way where the bullet leaves, and upwards, where it is thinnest
  const normal = path.clone().multiplyScalar(0.75).add(V(0.9, 0, 0)).normalize();
  return { at: middle(fit).addScaledVector(normal, any(-0.022, -0.008)), normal, seed: any(0, 6), entry, path };
}

/* ---------------------------------------------------------------- shader */
const glsl = (n: number): string => n.toFixed(4);
const HEADER = /* glsl */ `
uniform vec4 uCutAt; uniform vec4 uCutNormal; uniform vec3 uEntry; uniform vec3 uPath;
float cutField( vec3 p ) {
  float d = dot( p - uCutAt.xyz, uCutNormal.xyz );
${WAVES.map(([x, y, z, size], i) => `  d += ${glsl(size)} * sin( dot( p, vec3( ${glsl(x)}, ${glsl(y)}, ${glsl(z)} ) ) + uCutNormal.w * ${glsl(i + 1)} );`).join('\n')}
  return d;
}`;

/** The fourth number of `uCutAt` is 0 while closed, and 1 plus the seconds since the hit once open */
interface Uniforms { uHead: { value: THREE.Matrix4 }; uCutAt: { value: THREE.Vector4 }; uCutNormal: { value: THREE.Vector4 }; uEntry: { value: Vec }; uPath: { value: Vec } }
const closed = (toHead: THREE.Matrix4): Uniforms => ({
  uHead: { value: toHead }, uCutAt: { value: new THREE.Vector4(0, 0, 0, 0) }, uCutNormal: { value: new THREE.Vector4(1, 0, 0, 0) }, uEntry: { value: V() }, uPath: { value: V(0, 1, 0) },
});
const known = new WeakMap<THREE.Material, Uniforms>();

/** Give a head or hair material the (closed) opening. `toHead` takes a vertex of the mesh into the space of the head bone. */
export function cuttable<T extends THREE.Material>(material: T, toHead: THREE.Matrix4): T {
  const u = closed(toHead);
  known.set(material, u);
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nuniform mat4 uHead; varying vec3 vHead;${HEADER}`)
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vHead = ( uHead * vec4( position, 1.0 ) ).xyz;
        // The torn edge stands open
        if ( uCutAt.w > 0.5 ) transformed += normal * 0.009 * smoothstep( -0.03, 0.0, cutField( vHead ) ) * ( 0.5 + 0.5 * sin( dot( vHead, vec3( 190.0, 140.0, -170.0 ) ) ) );`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vHead;${HEADER}
        float hash3( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }
        float noise3( vec3 p ) {
          vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( mix( hash3( i ), hash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 0 ) ), hash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
            mix( mix( hash3( i + vec3( 0, 0, 1 ) ), hash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 1 ) ), hash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
        }
        float bloody = 0.0;`)
      .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
        if ( uCutAt.w > 0.5 ) {
          float rim = - cutField( vHead );
          if ( rim < 0.0 && vHead.x > ${glsl(LOWEST)} ) discard;
          rim = max( rim, 0.0 );
          float runs = noise3( vec3( vHead.x * 9.0, vHead.yz * 85.0 ) + uCutNormal.w ); // runs down from the edge
          float soaked = 1.0 - 0.9 * exp( ( 1.0 - uCutAt.w ) * 2.5 ); // they take a moment to get there
          bloody = smoothstep( 0.011, 0.004, rim );
          bloody = max( bloody, smoothstep( 0.02, -0.03, rim - 0.17 * runs * runs * soaked ) );
          bloody = max( bloody, step( 0.8, noise3( vHead * 210.0 ) ) * smoothstep( 0.13, 0.03, rim ) );
          vec3 off = vHead - uEntry; float along = dot( off, uPath ), aside = length( off - uPath * along );
          if ( along < 0.05 ) bloody = max( bloody, smoothstep( 0.019, 0.006, aside + 0.006 * runs ) );
          vec3 blood = mix( vec3( 0.1, 0.004, 0.003 ), vec3( 0.035, 0.0015, 0.0015 ), runs );
          blood = max( blood, diffuseColor.rgb * vec3( 0.34, 0.012, 0.01 ) * ( 1.0 - 0.6 * runs ) ); // light hair and skin show through
          if ( along < 0.05 ) blood *= smoothstep( 0.003, 0.0055, aside );
          if ( ! gl_FrontFacing ) { bloody = 1.0; blood = vec3( 0.085, 0.005, 0.004 ) * ( 0.5 + noise3( vHead * 120.0 ) ); }
          diffuseColor.rgb = mix( diffuseColor.rgb, blood, bloody * 0.94 );
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.24, bloody );');
  };
  material.customProgramCacheKey = () => 'actor-head';
  return material;
}

/** A copy of the material for one actor. `show` takes the seconds since the hit; before it (negative) the wound is closed. */
export function cutOpen(source: THREE.Material, cut: Cut): { material: THREE.Material; show(since: number): void } | null {
  const from = known.get(source);
  if (!from) return null;
  // Missions patch materials too (baked light, for example): the copy takes over everything and only has its own opening
  const material = source.clone(), u = closed(from.uHead.value);
  material.onBeforeCompile = (s, renderer) => { source.onBeforeCompile(s, renderer); Object.assign(s.uniforms, u); };
  material.customProgramCacheKey = () => source.customProgramCacheKey();
  u.uCutNormal.value.set(...cut.normal.toArray(), cut.seed);
  u.uEntry.value.copy(cut.entry);
  u.uPath.value.copy(cut.path);
  const show = (since: number) => void u.uCutAt.value.set(...cut.at.toArray(), since < 0 ? 0 : 1 + since);
  show(0);
  return { material, show };
}

/* ---------------------------------------------------------------- solid parts */
export const BONE = new THREE.Color('#a8957a'), RAW = new THREE.Color('#4a0a08'), DARK = new THREE.Color('#170202'), SOFT = new THREE.Color('#6b2f2b');
const wet = (): THREE.MeshPhysicalMaterial => new THREE.MeshPhysicalMaterial({ name: 'wound', vertexColors: true, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.22, side: THREE.DoubleSide });

export function paint(g: THREE.BufferGeometry, colour: (p: Vec, i: number, out: THREE.Color) => void): THREE.BufferGeometry {
  const p = g.attributes.position, c = new Float32Array(p.count * 3), v = V(), k = new THREE.Color();
  for (let i = 0; i < p.count; i++) { colour(v.fromBufferAttribute(p, i), i, k); k.toArray(c, i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** A broken piece of bone: an uneven, slightly curved plate, its base at the origin and its tip along `up` */
export function splinter(at: Vec, up: Vec, out: Vec, size: number): THREE.BufferGeometry {
  const side = up.clone().cross(out).normalize(), corners = 7, tip = any(0.55, 1.1), lean = any(-0.3, 0.3);
  const ring = Array.from({ length: corners }, (_, i) => {
    const a = ((i + any(-0.3, 0.3)) / corners) * Math.PI * 2, x = Math.sin(a) * any(0.25, 0.55), y = Math.cos(a) * (Math.cos(a) > 0 ? tip : 0.4) * any(0.7, 1);
    return side.clone().multiplyScalar((x + lean * y) * size).addScaledVector(up, y * size).addScaledVector(out, -(x * x + y * y) * size * 0.22).add(at);
  });
  const lift = out.clone().multiplyScalar(0.0032), middle = at.clone(), faces: Vec[] = [], outer: boolean[] = [];
  for (let i = 0; i < corners; i++) {
    const a = ring[i], b = ring[(i + 1) % corners], A = a.clone().add(lift), B = b.clone().add(lift);
    faces.push(middle.clone().add(lift), A, B, middle, b, a, A, a, b, A, b, B);
    outer.push(true, true, true, ...Array<boolean>(9).fill(false));
  }
  const g = new THREE.BufferGeometry().setFromPoints(faces);
  g.computeVertexNormals();
  const seed = any(0, 50);
  return paint(g, (p, i, k) => void k.copy(BONE).lerp(RAW, outer[i] ? 0.25 + 0.75 * smoothstep(noise(p.x * 140 + seed, p.y * 140, p.z * 140), 0.3, 0.65) : any(0.7, 1)));
}

/** What the opening shows: the broken vault of the skull with its torn contents */
export function skull(fit: HeadFit, cut: Cut, material: THREE.Material): THREE.Mesh {
  const c = middle(fit), r = V(fit.top - c.x - 0.02, (fit.front - fit.back) / 2 - 0.024, fit.halfWidth - 0.018);
  const g = new THREE.SphereGeometry(1, 56, 40);
  g.deleteAttribute('uv');
  const p = g.attributes.position, v = V(), depth = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).multiply(r).add(c);
    const inside = beyond(v, cut);
    depth[i] = inside;
    if (inside > 0) {
      // Hollow behind the edge, torn and uneven further in
      const lumps = noise(v.x * 75 + cut.seed, v.y * 75, v.z * 75) - 0.5 + 0.5 * (noise(v.x * 170, v.y * 170 + cut.seed, v.z * 170) - 0.5);
      v.addScaledVector(cut.normal, -(inside + 0.004 + 0.03 * smoothstep(inside, 0.002, 0.04) + 0.03 * lumps * smoothstep(inside, 0, 0.014)));
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Away from the opening the skull is never seen, and could only show through the eyes
  const index = g.index!.array, kept: number[] = [];
  for (let i = 0; i < index.length; i += 3) if (Math.max(depth[index[i]], depth[index[i + 1]], depth[index[i + 2]]) > -0.012) kept.push(index[i], index[i + 1], index[i + 2]);
  g.setIndex(kept);
  g.computeVertexNormals();
  paint(g, (q, i, k) => {
    const patch = noise(q.x * 130 + cut.seed, q.y * 130, q.z * 130);
    k.copy(DARK).lerp(RAW, patch).lerp(SOFT, 0.8 * smoothstep(depth[i], 0.012, 0.05) * smoothstep(patch, 0.5, 0.85));
    k.lerp(BONE, 0.75 * smoothstep(depth[i], -0.007, -0.001) * (1 - smoothstep(depth[i], 0.001, 0.005)) * (0.4 + 0.6 * patch));
  });
  const parts = [g.toNonIndexed()];
  const edge: Vec[] = [];
  for (let n = 0; n < 1200 && edge.length < 13; n++) {
    const d = V().randomDirection(), q = d.clone().multiply(r).add(c);
    if (q.x < LOWEST + 0.02 || Math.abs(beyond(q, cut)) > 0.004 || edge.some((e) => e.distanceTo(q) < 0.02)) continue;
    edge.push(q);
    const out = d.divide(r).normalize();
    parts.push(splinter(q, cut.normal.clone().addScaledVector(out, any(0.1, 0.9)).normalize(), out, any(0.01, 0.024)));
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  mesh.castShadow = mesh.receiveShadow = true;
  g.dispose();
  return mesh;
}

/** Shapes of the pieces that fly off: plates of bone first, then soft scraps */
function pieces(): THREE.BufferGeometry[] {
  return Array.from({ length: 12 }, (_, i) => {
    if (i < 5) return splinter(V(), V(1, 0, 0), V(0, 1, 0), any(0.018, 0.034));
    const g = new THREE.IcosahedronGeometry(0.0095, 2), p = g.attributes.position, s = V(any(0.7, 2), any(0.35, 0.8), any(0.7, 1.3)), phase = any(0, 60);
    g.deleteAttribute('uv');
    for (let k = 0; k < p.count; k++) { const w = 0.55 + 0.9 * noise(p.getX(k) * 170 + phase, p.getY(k) * 170, p.getZ(k) * 170); p.setXYZ(k, p.getX(k) * w * s.x, p.getY(k) * w * s.y, p.getZ(k) * w * s.z); }
    g.computeVertexNormals();
    const tone = Math.random(), shade = any(0.2, 0.7);
    return paint(g, (_p, _i, k) => void k.copy(RAW).lerp(tone < 0.35 ? SOFT : DARK, shade));
  });
}

export function fragments(kit: WoundKit): THREE.Mesh[] {
  return Array.from({ length: 30 }, (_, i) => {
    const m = new THREE.Mesh(kit.pieces[i < 12 ? i % 5 : 5 + (i % 7)], kit.flesh);
    m.scale.setScalar(any(0.5, 1.4));
    m.castShadow = true;
    return m;
  });
}

/* ---------------------------------------------------------------- stains */
/** `spray`: thrown along the ground, `splash`: straight onto a wall, `pool`: what runs out */
type Stain = 'spray' | 'splash' | 'pool';
const textures: Partial<Record<Stain, THREE.Texture>> = {};
function stainTexture(kind: Stain): THREE.Texture {
  const made = textures[kind];
  if (made) return made;
  const size = 512, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const blot = (x: number, y: number, r: number, long = 1, turn = 0) => { g.beginPath(); g.ellipse(x, y, r * long, r, turn, 0, Math.PI * 2); g.fill(); };
  if (kind === 'pool') {
    // Lobes around a middle that is filled for certain
    g.fillStyle = 'rgba(58,3,3,1)';
    g.beginPath();
    for (let a = 0; a <= 360; a += 2) { const t = (a * Math.PI) / 180, r = size * (0.22 + 0.2 * noise(5 + Math.cos(t) * 1.3, 5 + Math.sin(t) * 1.3, 2) + 0.045 * noise(9 + Math.cos(t) * 5, 9 + Math.sin(t) * 5, 7)); g.lineTo(size / 2 + Math.cos(t) * r, size / 2 + Math.sin(t) * r); }
    g.fill();
    for (let i = 0; i < 26; i++) { const t = any(0, 6.28), d = size * any(0.36, 0.48); blot(size / 2 + Math.cos(t) * d, size / 2 + Math.sin(t) * d, any(1, 5)); }
  } else if (kind === 'splash') {
    // A few thick hits in the middle, drops and streaks outwards, heavier to one side, and some runs down
    const lean = any(0, 6.28);
    for (let i = 0; i < 900; i++) {
      const a = any(0, 6.28), reach = 0.62 + 0.38 * Math.cos(a - lean), far = Math.random() ** 1.9 * reach, r = size * 0.48 * far, big = Math.random() ** 4;
      g.fillStyle = `rgba(52,4,3,${any(0.5, 0.95)})`;
      blot(size / 2 + r * Math.cos(a), size / 2 + r * Math.sin(a), 0.8 + 13 * big * (1 - far), 1 + any(0, 2.4) * far, a);
    }
    g.fillStyle = 'rgba(48,3,3,0.85)';
    for (let i = 0; i < 9; i++) { const x = size * any(0.38, 0.62), y = size * any(0.45, 0.58), long = size * any(0.06, 0.3); g.fillRect(x, y, any(1.5, 4), long); blot(x + 1.5, y + long, any(2, 4)); }
  } else {
    // Drops thrown along +x from the left edge: dense and fine near it, long streaks further out
    for (let i = 0; i < 1100; i++) {
      const far = Math.random() ** 1.5, a = (Math.random() + Math.random() - 1) * 0.62, r = size * (0.03 + 0.93 * far);
      const x = r * Math.cos(a), y = size / 2 + r * Math.sin(a), big = Math.random() ** 5;
      g.fillStyle = `rgba(52,4,3,${any(0.55, 0.95)})`;
      blot(x, y, 0.9 + 11 * big * (1 - far * 0.5), 1 + any(0.2, 2.6) * far, a);
    }
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (textures[kind] = t);
}

function stainMaterial(kind: Stain): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ name: 'stain', map: stainTexture(kind), transparent: true, depthWrite: false, roughness: kind === 'pool' ? 0.26 : 0.45, specularIntensity: 0.5, envMapIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
}

/**
 * A stain that follows the ground. `at` is the world position of its origin: the near edge of a spray, the middle of a pool.
 * The vertices are relative to it, in world directions, so that a pool can grow by its scale.
 */
export function groundStain(kit: WoundKit, kind: Stain, at: Vec, along: Vec, length: number, width: number, ground: (x: number, z: number, y: number) => number): THREE.Mesh {
  const n = 10, x = along.clone().setY(0).normalize(), side = V(-x.z, 0, x.x);
  const g = new THREE.PlaneGeometry(1, 1, n, n), p = g.attributes.position, v = V();
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + (kind === 'spray' ? 0.5 : 0);
    v.copy(x).multiplyScalar(u * length).addScaledVector(side, -p.getY(i) * width);
    const y = ground(at.x + v.x, at.z + v.z, at.y + 0.3) - at.y;
    p.setXYZ(i, v.x, (Math.abs(y) < 0.25 ? y : 0) + 0.006, v.z);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, kit.stains[kind]);
  m.receiveShadow = true;
  m.userData.noCollide = true;
  return m;
}

/** A spray on an upright surface */
export function wallStain(kit: WoundKit, size: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), kit.stains.splash);
  m.receiveShadow = true;
  m.userData.noCollide = true;
  return m;
}

/** What every wound is made of. Prepared while the mission loads: the moment of the hit has no time for it. */
export interface WoundKit { flesh: THREE.Material; stains: Record<Stain, THREE.Material>; pieces: THREE.BufferGeometry[]; /** Draws each part once, too small to see, so that nothing is compiled or uploaded later */ warm: THREE.Group }
export function createWoundKit(): WoundKit {
  const kit: WoundKit = { flesh: wet(), stains: { spray: stainMaterial('spray'), splash: stainMaterial('splash'), pool: stainMaterial('pool') }, pieces: pieces(), warm: new THREE.Group() };
  const show = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.scale.setScalar(1e-5);
    mesh.frustumCulled = false;
    mesh.castShadow = m === kit.flesh;
    mesh.userData.noCollide = true;
    kit.warm.add(mesh);
  };
  show(kit.pieces[0], kit.flesh);
  for (const m of Object.values(kit.stains)) show(new THREE.PlaneGeometry(1, 1), m);
  return kit;
}
