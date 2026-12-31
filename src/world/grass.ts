/** Wind-animated blade grass in instanced tufts, grouped in cells for culling. */
import * as THREE from 'three';
import { fbm, kit, noise2, register, rng, type WorldPart } from './core';
import { patchSurface } from './materials';

export interface GrassOptions {
  area: { x: number; z: number; radius: number; inner?: number } | { x: number; z: number; width: number; depth: number };
  ground: (x: number, z: number) => number;
  /** Tufts per square metre (default 14). Each tuft has 7–9 blades. */
  density?: number;
  /** Blade length range in metres */
  height?: [number, number];
  /** Blade width in metres at the base, default 0.007 */
  width?: number;
  /** Base and tip colours; `dry` is mixed in by patches */
  color?: THREE.ColorRepresentation; tip?: THREE.ColorRepresentation; dry?: THREE.ColorRepresentation;
  /** Share of dry blades 0–1, default 0.3 */
  dryness?: number;
  /** Ears on top of the blades (wheat, barley, tall meadow grass) 0–1 */
  seeds?: number;
  mask?: (x: number, z: number) => number;
  /** Keep a clear patch, e.g. in front of the muzzle */
  clear?: { x: number; z: number; radius: number }[];
  /** 0 stiff … 1 soft */
  softness?: number;
  /** Fade distance as a fraction of screen height: tufts smaller than this vanish. Default 0.004 */
  minSize?: number;
  seed?: number;
}
function tuft(blades: number, segments: number, seeds: number, seed: number): THREE.BufferGeometry {
  const r = rng(seed), p: number[] = [], d: number[] = [], i: number[] = [];
  for (let b = 0; b < blades; b++) {
    const a = r() * 6.283, rad = Math.sqrt(r()) * 0.16, yaw = r() * 6.283, h = 0.55 + r() * 0.5, lean = 0.12 + r() * 0.55, wide = 0.75 + r() * 0.5, tone = r(), ear = r() < seeds ? 1 : 0, start = p.length / 3;
    const segs = segments + (ear ? 1 : 0);
    for (let s = 0; s <= segs; s++) for (const e of s === segs ? [0] : [-1, 1]) {
      const t = s / segs; // x: side, y: height share, z: lean share; expanded in the shader
      p.push(Math.cos(a) * rad, t * h, Math.sin(a) * rad); const w = ear && s === segs - 1 ? 1.7 : (1 - Math.pow(t, 1.8)) * 0.92 + 0.08; d.push(yaw, e * w * wide, lean + tone * 10 * 0 , tone + (ear ? 2 : 0));
    }
    for (let s = 0; s < segs; s++) { const k = start + s * 2; if (s === segs - 1) i.push(k, k + 1, k + 2); else i.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('blade', new THREE.Float32BufferAttribute(d, 4)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, k) => (k % 3 === 1 ? 1 : 0)), 3)); g.setIndex(i); return g;
}
export async function createGrass(o: GrassOptions): Promise<WorldPart & { object: THREE.Group; count: number }> {
  const q = kit.quality, density = (o.density ?? 14) * (q === 'low' ? 0.4 : q === 'medium' ? 0.7 : 1), [h0, h1] = o.height ?? [0.18, 0.45], r = rng(o.seed ?? 5), a = o.area;
  const half: [number, number] = 'radius' in a ? [a.radius, a.radius] : [a.width / 2, a.depth / 2], cell = Math.max(5, Math.min(20, Math.max(...half) / 4)), group = new THREE.Group(); group.name = 'grass';
  const geos = [tuft(8, 4, o.seeds ?? 0, 3), tuft(7, 2, o.seeds ?? 0, 3)], step = 1 / Math.sqrt(density);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0, side: THREE.DoubleSide }); material.name = 'grass';
  const col = (c: THREE.ColorRepresentation) => ({ value: new THREE.Color(c) });
  patchSurface(material, {
    macro: 0, key: `grass`, wet: true, snow: true,
    uniforms: { gA: col(o.color ?? '#4d5d24'), gB: col(o.tip ?? '#8f9a4c'), gD: col(o.dry ?? '#a8935a'), gW: { value: o.width ?? 0.007 }, gSoft: { value: o.softness ?? 0.6 }, gDry: { value: o.dryness ?? 0.3 }, gPix: { value: 0.001 } },
    vertexPars: 'attribute vec4 blade; attribute vec4 inst; varying vec4 vG; varying float vGT; uniform float gW,gSoft,gPix;',
    // inst: xyz position, w = height; tufts are expanded here so that blades stay at least about a pixel wide
    vertexBegin: /* glsl */ `{ float H=inst.w; float rnd=fract(sin(dot(inst.xz,vec2(12.9898,78.233)))*43758.5453); float ca=cos(rnd*6.283),sa=sin(rnd*6.283);
      vec2 o2=mat2(ca,sa,-sa,ca)*position.xz*(0.7+H*0.9); float t=position.y; vec3 root=vec3(inst.x+o2.x,inst.y,inst.z+o2.y);
      float yaw=blade.x+rnd*6.283; vec2 fd=vec2(cos(yaw),sin(yaw)); vec3 side=vec3(-fd.y,0.0,fd.x); float lean=blade.z*(0.75+0.5*rnd);
      vec3 wp=(modelMatrix*vec4(root,1.0)).xyz; float sp=length(kitWind); vec2 wd=kitWind.xz/max(sp,0.05);
      float wave=kitTime*(0.9+sp*0.16)-dot(wp.xz,wd)*0.42; float gust=0.5+0.5*sin(wave+sin(dot(wp.xz,vec2(-wd.y,wd.x))*0.3)*1.3); gust=gust*0.75+0.25*sin(wave*2.7+rnd*6.0);
      float bend=clamp(sp*(0.035+0.075*gust)*gSoft,0.0,1.15); vec2 push=fd*lean+wd*bend+vec2(sin(kitTime*4.1+rnd*30.0+yaw),cos(kitTime*3.7+rnd*20.0))*0.03*min(sp,6.0)*gSoft*0.5;
      float pl=length(push); float bt=t*t*pl; float up=t*(1.0-0.32*min(pl,1.4)*t); vec3 pt=root+vec3(push.x,0.0,push.y)*(t*t*H*0.8)+vec3(0.0,up*H,0.0);
      float dist=length(cameraPosition-wp); float w=max(gW*(0.8+H*0.5),dist*gPix*0.75)*0.5; pt+=side*blade.y*w; transformed=pt;
      vec3 nn=normalize(vec3(fd.x,0.0,fd.y)*0.55+side*blade.y*0.25+vec3(0.0,0.9,0.0)); objectNormal=nn; 
      #ifndef FLAT_SHADED
        vNormal=normalize(normalMatrix*nn);
      #endif
      vG=vec4(t,mod(blade.w,2.0),rnd,H); vGT=step(1.5,blade.w); }`,
    fragmentPars: 'varying vec4 vG; varying float vGT; uniform vec3 gA,gB,gD; uniform float gDry;',
    fragment: /* glsl */ `{ float pat=kFbm(kPos.xz*0.35); float dry=smoothstep(1.0-gDry*1.15,1.12-gDry*0.9,vG.y*0.55+pat*0.75+vG.z*0.12); vec3 c=mix(gA,gB,smoothstep(0.05,0.95,vG.x)*(0.65+0.5*vG.y)); c=mix(c,gD*(0.75+0.4*vG.x),dry); c*=0.78+0.5*kFbm(kPos.xz*1.9+7.0); c=mix(c,gD*1.05,vGT*smoothstep(0.7,0.85,vG.x));
      c*=mix(0.45,1.0,smoothstep(0.0,0.5,vG.x)); diffuseColor.rgb=c; }`,
    normalCode: 'normal=normalize(vNormal);',
    lightCode: /* glsl */ `
      #if NUM_DIR_LIGHTS > 0
      { float bk=max(dot(geometryViewDir,-directLight.direction),0.0); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.2,1.15,0.5)*RECIPROCAL_PI*(0.18+1.1*bk*bk*bk*bk)*smoothstep(0.1,0.8,vG.x); reflectedLight.directSpecular*=smoothstep(0.2,0.8,vG.x)*0.6; }
      #endif
      reflectedLight.indirectSpecular*=0.25;`,
  });
  const cells = new Map<string, number[]>(); let count = 0;
  for (let z = -half[1]; z < half[1]; z += step) for (let x = -half[0]; x < half[0]; x += step) {
    const px = a.x + x + (r() - 0.5) * step * 1.7, pz = a.z + z + (r() - 0.5) * step * 1.7, k1 = r(), k2 = r();
    if ('radius' in a) { const d = Math.hypot(px - a.x, pz - a.z); if (d > a.radius * (0.9 + 0.1 * k2) || d < (a.inner ?? 0)) continue; if (k1 < Math.max(0, (d / a.radius - 0.75) * 2)) continue; }
    if (o.mask && k2 > o.mask(px, pz)) continue;
    if (o.clear?.some((c) => Math.hypot(px - c.x, pz - c.z) < c.radius * (0.85 + 0.3 * k1))) continue;
    const patch = noise2(px * 0.4, pz * 0.4) * 0.6 + noise2(px * 1.7 + 9, pz * 1.7) * 0.4; if (patch < 0.24 * k1) continue;
    const h = h0 + (h1 - h0) * Math.min(1, Math.max(0, patch * 0.9 + (k2 - 0.5) * 0.7 + fbm(px, pz, 14, 2) * 0.25));
    const id = `${Math.floor(px / cell)},${Math.floor(pz / cell)}`; let l = cells.get(id); if (!l) cells.set(id, (l = [])); l.push(px, o.ground(px, pz) - 0.015, pz, h); count++;
  }
  const items: { mesh: THREE.Mesh; geos: THREE.BufferGeometry[]; c: THREE.Vector3; r: number; n: number }[] = [];
  for (const list of cells.values()) {
    // random order, so that drawing only the first part thins the cell evenly
    for (let i = list.length / 4 - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); for (let c = 0; c < 4; c++) { const t = list[i * 4 + c]; list[i * 4 + c] = list[j * 4 + c]; list[j * 4 + c] = t; } }
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(list), 4), box = new THREE.Box3(); for (let i = 0; i < list.length; i += 4) box.expandByPoint(new THREE.Vector3(list[i], list[i + 1], list[i + 2])); box.expandByScalar(h1 * 1.2);
    const s = box.getBoundingSphere(new THREE.Sphere());
    const gs = geos.map((g) => { const ig = new THREE.InstancedBufferGeometry(); ig.index = g.index; for (const k of Object.keys(g.attributes)) ig.setAttribute(k, g.attributes[k]); ig.setAttribute('inst', attr); ig.instanceCount = list.length / 4; ig.boundingSphere = s; ig.boundingBox = box; return ig; });
    const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(gs[0], material); mesh.receiveShadow = true; mesh.castShadow = false; Object.assign(mesh.userData, { surface: 'grass', bulletproof: false, noCollide: true }); mesh.raycast = () => {}; group.add(mesh); items.push({ mesh, geos: gs, c: s.center.clone(), r: s.radius, n: list.length / 4 });
  }
  const cp = new THREE.Vector3(), pix = (material as THREE.Material & { userData: { gPix?: THREE.IUniform } }).userData; void pix;
  const uniform = { value: 0.001 }; const prev = material.onBeforeCompile; material.onBeforeCompile = (s, rr) => { prev.call(material, s, rr); s.uniforms.gPix = uniform; };
  return register({
    object: group, count,
    update(_dt: number, _t: number, camera: THREE.Camera) {
      const cam = camera as THREE.PerspectiveCamera, tan = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2); cam.getWorldPosition(cp); uniform.value = Math.min(0.0012, (2 * tan) / 1080);
      for (const it of items) { const d = Math.max(0.5, cp.distanceTo(it.c) - it.r), size = h1 / (2 * d * tan); it.mesh.visible = size > (o.minSize ?? 0.004); if (!it.mesh.visible) continue; const lod = size > 0.12 ? 0 : 1; const g = it.geos[lod] as THREE.InstancedBufferGeometry; it.mesh.geometry = g; g.instanceCount = Math.ceil(it.n * Math.min(1, Math.max(0.3, size / 0.03))); }
    },
    dispose() { for (const it of items) for (const g of it.geos) g.dispose(); for (const g of geos) g.dispose(); material.dispose(); },
  });
}
