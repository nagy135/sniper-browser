/**
 * Night lighting without dozens of real lights.
 *  LightField: any number of lamps baked on the CPU (with box occluders) into a light volume and a ground light map.
 *  WetGround:  planar reflection, blurred along the view like real wet asphalt.
 *  Cones, glows and lamps: what the eye sees of the light source itself.
 */
import * as THREE from 'three';

export interface FieldLight {
  position: THREE.Vector3;
  color: THREE.ColorRepresentation;
  /** Candela-like: irradiance = power / distance² */
  power: number;
  range: number;
  /** Aim point, omit for a bare bulb */
  target?: THREE.Vector3;
  /** Half angle in degrees and softness 0–1 */
  angle?: number;
  penumbra?: number;
  /** Lamp size in metres, softens shadows */
  size?: number;
  /** Skip in the bake because a real light does the job */
  real?: boolean;
}
export interface FieldRegion { min: THREE.Vector3; max: THREE.Vector3; cell: number; cellY?: number }
export interface GroundRegion { x: number; z: number; width: number; depth: number; cell: number }

interface Prepared { x: number; y: number; z: number; r: number; g: number; b: number; power: number; range: number; dx: number; dy: number; dz: number; cosOuter: number; cosInner: number; size: number; boxes: Float32Array; last: number }

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

export class LightField {
  private readonly lights: Prepared[];
  private readonly restore: (() => void)[] = [];
  private readonly textures: THREE.Texture[] = [];
  readonly uniforms: Record<string, THREE.IUniform> = {};
  readonly groundUniforms: Record<string, THREE.IUniform> = {};

  constructor(lights: FieldLight[], private readonly boxes: THREE.Box3[]) {
    this.lights = lights.filter((l) => !l.real).map((l) => {
      const c = new THREE.Color(l.color);
      const d = l.target ? l.target.clone().sub(l.position).normalize() : new THREE.Vector3(0, 0, 0);
      const outer = THREE.MathUtils.degToRad(l.angle ?? 60);
      const near: number[] = [];
      for (const b of boxes) if (b.distanceToPoint(l.position) < l.range && !b.containsPoint(l.position)) near.push(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z);
      return {
        x: l.position.x, y: l.position.y, z: l.position.z, r: c.r, g: c.g, b: c.b, power: l.power, range: l.range, dx: d.x, dy: d.y, dz: d.z,
        cosOuter: l.target ? Math.cos(outer) : -2, cosInner: l.target ? Math.cos(outer * (1 - (l.penumbra ?? 0.5))) : -1.5, size: l.size ?? 0.4, boxes: new Float32Array(near), last: 0,
      };
    });
  }

  private visible(l: Prepared, px: number, py: number, pz: number, ox: number, oy: number, oz: number): boolean {
    const dx = l.x + ox - px, dy = l.y + oy - py, dz = l.z + oz - pz;
    const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
    const b = l.boxes, n = b.length;
    // Start with the box that blocked the previous sample
    for (let k = -6; k < n; k += 6) {
      const i = k < 0 ? l.last : k;
      if (i >= n) continue;
      let a0 = (b[i] - px) * ix, a1 = (b[i + 3] - px) * ix;
      let lo = a0 < a1 ? a0 : a1, hi = a0 < a1 ? a1 : a0;
      a0 = (b[i + 1] - py) * iy; a1 = (b[i + 4] - py) * iy;
      lo = Math.max(lo, a0 < a1 ? a0 : a1); hi = Math.min(hi, a0 < a1 ? a1 : a0);
      a0 = (b[i + 2] - pz) * iz; a1 = (b[i + 5] - pz) * iz;
      lo = Math.max(lo, a0 < a1 ? a0 : a1); hi = Math.min(hi, a0 < a1 ? a1 : a0);
      if (hi > Math.max(lo, 0.002) && lo < 0.998) { l.last = i; return false; }
    }
    return true;
  }

  /** Accumulates into out: r g b fluence, then direction weighted by luminance, then weight. `flat` returns ground irradiance instead. */
  private sample(px: number, py: number, pz: number, taps: number, flat: boolean, out: Float64Array): void {
    out.fill(0);
    for (const l of this.lights) {
      const dx = l.x - px, dy = l.y - py, dz = l.z - pz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > l.range * l.range) continue;
      const d = Math.sqrt(d2) || 0.01, nx = dx / d, ny = dy / d, nz = dz / d;
      if (flat && ny <= 0) continue;
      let k = 1;
      if (l.cosOuter > -2) {
        const c = -(nx * l.dx + ny * l.dy + nz * l.dz);
        if (c <= l.cosOuter) continue;
        const t = Math.min(1, (c - l.cosOuter) / (l.cosInner - l.cosOuter));
        k = t * t * (3 - 2 * t);
      }
      const w = 1 - Math.pow(d / l.range, 4);
      let e = (l.power * k * w * w) / (d2 + 0.5);
      if (e < 0.0015) continue;
      let seen = 0;
      for (let s = 0; s < taps; s++) {
        const a = s * 2.4 + px * 7.1 + pz * 3.7, r = taps > 1 ? l.size * Math.sqrt((s + 0.5) / taps) : 0;
        if (this.visible(l, px, py, pz, Math.cos(a) * r, 0, Math.sin(a) * r)) seen++;
      }
      if (!seen) continue;
      e *= seen / taps;
      if (flat) e *= ny;
      out[0] += l.r * e; out[1] += l.g * e; out[2] += l.b * e;
      const lum = (l.r * 0.3 + l.g * 0.6 + l.b * 0.1) * e;
      out[3] += nx * lum; out[4] += ny * lum; out[5] += nz * lum; out[6] += lum;
    }
  }

  private async volume(r: FieldRegion): Promise<THREE.Data3DTexture> {
    const size = r.max.clone().sub(r.min), cy = r.cellY ?? r.cell;
    const nx = Math.ceil(size.x / r.cell), ny = Math.ceil(size.y / cy), nz = Math.ceil(size.z / r.cell);
    const data = new Uint16Array(nx * ny * nz * 2 * 4), solid = new Uint8Array(nx * ny * nz), out = new Float64Array(7);
    const raw = new Float32Array(nx * ny * nz * 6);
    const inside: THREE.Box3[] = this.boxes;
    for (const b of inside) {
      const x0 = Math.max(0, Math.ceil((b.min.x - r.min.x) / r.cell - 0.5)), x1 = Math.min(nx - 1, Math.floor((b.max.x - r.min.x) / r.cell - 0.5));
      const y0 = Math.max(0, Math.ceil((b.min.y - r.min.y) / cy - 0.5)), y1 = Math.min(ny - 1, Math.floor((b.max.y - r.min.y) / cy - 0.5));
      const z0 = Math.max(0, Math.ceil((b.min.z - r.min.z) / r.cell - 0.5)), z1 = Math.min(nz - 1, Math.floor((b.max.z - r.min.z) / r.cell - 0.5));
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) solid[(z * ny + y) * nx + x] = 1;
    }
    let clock = performance.now();
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const i = (z * ny + y) * nx + x;
        if (solid[i]) continue;
        this.sample(r.min.x + (x + 0.5) * r.cell, r.min.y + (y + 0.5) * cy, r.min.z + (z + 0.5) * r.cell, 1, false, out);
        const w = out[6] || 1;
        raw.set([out[0], out[1], out[2], out[3] / w, out[4] / w, out[5] / w], i * 6);
      }
      if (performance.now() - clock > 60) { await pause(); clock = performance.now(); }
    }
    // Cells inside a container borrow from lit neighbours, so that walls do not pick up black
    const step = [1, -1, nx, -nx, nx * ny, -nx * ny];
    for (let pass = 0; pass < 2; pass++) {
      const filled: number[] = [];
      for (let i = 0; i < solid.length; i++) {
        if (solid[i] !== 1) continue;
        let n = 0; const s = [0, 0, 0, 0, 0, 0];
        for (const o of step) { const j = i + o; if (j < 0 || j >= solid.length || solid[j] === 1) continue; n++; for (let c = 0; c < 6; c++) s[c] += raw[j * 6 + c]; }
        if (n) { for (let c = 0; c < 6; c++) raw[i * 6 + c] = s[c] / n; filled.push(i); }
      }
      for (const i of filled) solid[i] = 2;
    }
    const half = THREE.DataUtils.toHalfFloat;
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const i = (z * ny + y) * nx + x, a = i * 4, b = (i + nx * ny * nz) * 4;
      for (let c = 0; c < 3; c++) { data[a + c] = half(Math.min(raw[i * 6 + c], 6000)); data[b + c] = half(raw[i * 6 + 3 + c]); }
    }
    const t = new THREE.Data3DTexture(data, nx, ny, nz * 2);
    t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    this.textures.push(t);
    return t;
  }

  private async groundMap(r: GroundRegion, taps: number, y: number): Promise<THREE.DataTexture> {
    const nx = Math.ceil(r.width / r.cell), nz = Math.ceil(r.depth / r.cell), data = new Uint16Array(nx * nz * 4), out = new Float64Array(7), half = THREE.DataUtils.toHalfFloat;
    let clock = performance.now();
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        this.sample(r.x - r.width / 2 + (x + 0.5) * r.cell, y, r.z - r.depth / 2 + (z + 0.5) * r.cell, taps, true, out);
        const i = (z * nx + x) * 4;
        data[i] = half(out[0]); data[i + 1] = half(out[1]); data[i + 2] = half(out[2]); data[i + 3] = half(1);
      }
      if (performance.now() - clock > 60) { await pause(); clock = performance.now(); }
    }
    const t = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    this.textures.push(t);
    return t;
  }

  async bake(o: { fine: FieldRegion; coarse: FieldRegion; groundFine: GroundRegion; groundCoarse: GroundRegion; groundY?: number }): Promise<void> {
    const mark = (n: string) => performance.mark(`field:${n}`);
    mark('start');
    const box = (r: FieldRegion) => ({ value: r.max.clone().sub(r.min) });
    this.uniforms.lfA = { value: await this.volume(o.fine) };
    mark('fine');
    this.uniforms.lfB = { value: await this.volume(o.coarse) };
    mark('coarse');
    this.uniforms.lfAMin = { value: o.fine.min }; this.uniforms.lfASize = box(o.fine);
    this.uniforms.lfBMin = { value: o.coarse.min }; this.uniforms.lfBSize = box(o.coarse);
    const rect = (r: GroundRegion) => ({ value: new THREE.Vector4(r.x - r.width / 2, r.z - r.depth / 2, r.width, r.depth) });
    this.groundUniforms.gmA = { value: await this.groundMap(o.groundFine, 4, o.groundY ?? 0) };
    mark('ground-fine');
    this.groundUniforms.gmB = { value: await this.groundMap(o.groundCoarse, 1, o.groundY ?? 0) };
    mark('ground-coarse');
    this.groundUniforms.gmARect = rect(o.groundFine); this.groundUniforms.gmBRect = rect(o.groundCoarse);
  }

  /** Adds the baked light to every standard material below `root`. Undone by `dispose`, because kit materials are cached. */
  apply(root: THREE.Object3D): void {
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const material of Array.isArray(m) ? m : m ? [m] : []) this.patch(material as THREE.MeshStandardMaterial);
    });
  }

  private patch(m: THREE.MeshStandardMaterial): void {
    if (!m.isMeshStandardMaterial || m.userData.lightField) return;
    const compile = m.onBeforeCompile, cacheKey = m.customProgramCacheKey, key = cacheKey.call(m);
    m.userData.lightField = true;
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(m, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FIELD_PARS}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FIELD_LIGHT}`);
    };
    m.customProgramCacheKey = () => `${key}${(m.userData.kitExtraKey as string | undefined) ?? ''}|field`;
    m.needsUpdate = true;
    this.restore.push(() => { m.onBeforeCompile = compile; m.customProgramCacheKey = cacheKey; delete m.userData.lightField; m.needsUpdate = true; });
  }

  dispose(): void {
    this.restore.forEach((f) => f());
    this.restore.length = 0;
    this.textures.forEach((t) => t.dispose());
  }
}

const FIELD_PARS = /* glsl */ `
uniform highp sampler3D lfA,lfB; uniform vec3 lfAMin,lfASize,lfBMin,lfBSize;
void lfTap(highp sampler3D t,vec3 u,out vec3 e,out vec3 d){ float n=float(textureSize(t,0).z); float z=clamp(u.z,1.0/n,1.0-1.0/n)*0.5; e=texture(t,vec3(u.xy,z)).rgb; d=texture(t,vec3(u.xy,z+0.5)).rgb; }
float lfEdge(vec3 u,float f){ vec3 a=smoothstep(vec3(0.0),vec3(f),u)*smoothstep(vec3(0.0),vec3(f),1.0-u); return a.x*a.z*smoothstep(0.0,0.1,1.0-u.y); }
`;
const FIELD_LIGHT = /* glsl */ `
#ifdef STANDARD
{ vec3 lfW=cameraPosition-vViewPosition*mat3(viewMatrix); vec3 lfN=normalize(normal*mat3(viewMatrix)); vec3 lfV=normalize(cameraPosition-lfW);
  vec3 lfE,lfD; vec3 ub=(lfW+lfN*1.3-lfBMin)/lfBSize; lfTap(lfB,clamp(ub,0.0,1.0),lfE,lfD); float wb=lfEdge(ub,0.02); lfE*=wb;
  vec3 ua=(lfW+lfN*0.5-lfAMin)/lfASize; float wa=lfEdge(ua,0.08);
  if(wa>0.0){ vec3 e2,d2; lfTap(lfA,ua,e2,d2); lfE=mix(lfE,e2,wa); lfD=mix(lfD,d2,wa); }
  float lfK=clamp(length(lfD),0.0,1.0); vec3 lfL=lfD/max(lfK,1e-3); float lfNL=max(dot(lfN,lfL),0.0), lfNV=clamp(dot(lfN,lfV),0.02,1.0);
  reflectedLight.directDiffuse+=lfE*(lfK*lfNL+(1.0-lfK)*0.3+0.045)*BRDF_Lambert(material.diffuseColor);
  float lfR=max(material.roughness,0.12); float lfA2=lfR*lfR; vec3 lfH=normalize(lfL+lfV);
  reflectedLight.directSpecular+=lfE*lfK*lfNL*F_Schlick(material.specularColor,1.0,max(dot(lfV,lfH),0.0))*(V_GGX_SmithCorrelated(lfA2,lfNL,lfNV)*D_GGX(lfA2,max(dot(lfN,lfH),0.0)));
}
#endif
`;

/* ------------------------------------------------------------------ */
/* Wet ground                                                          */
/* ------------------------------------------------------------------ */
/** Simple cargo hulls visible only to the asphalt mirror and the shadow cameras. */
export const HULL_LAYER = 1;

export interface WetOptions {
  /** Reflection buffer height relative to the frame buffer */
  scale: number;
  /** Mean distance between the ground and what it reflects, metres */
  reach: number;
  /** 0 mirror … 1 very rough */
  spread: number;
  field?: LightField;
  strength?: number;
  hide?: THREE.Object3D[];
}

/** Turns a horizontal standard-material mesh into a rain-soaked reflector. */
export class WetGround {
  private readonly target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  private readonly mirror = new THREE.PerspectiveCamera();
  private readonly uniforms: Record<string, THREE.IUniform>;
  private busy = false;
  readonly hide: THREE.Object3D[];

  constructor(readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>, private readonly o: WetOptions) {
    this.hide = o.hide ?? [];
    this.mirror.layers.enable(HULL_LAYER);
    this.uniforms = {
      wgMap: { value: this.target.texture }, wgMatrix: { value: new THREE.Matrix4() }, wgProj: { value: new THREE.Vector2(1, 1) }, wgLod: { value: 1 }, wgReach: { value: o.reach }, wgSpread: { value: o.spread },
      wgStrength: { value: o.strength ?? 1 },
      ...(o.field?.groundUniforms ?? {}),
    };
    const m = mesh.material, compile = m.onBeforeCompile, key = m.customProgramCacheKey.call(m), baked = Boolean(o.field);
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(m, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${WET_PARS}${baked ? 'uniform sampler2D gmA,gmB; uniform vec4 gmARect,gmBRect;' : ''}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${WET_LIGHT(baked)}`);
    };
    m.customProgramCacheKey = () => `${key}|wet${baked ? 1 : 0}`;
    m.userData.lightField = true; // has its own light map
    m.needsUpdate = true;
    mesh.onBeforeRender = (renderer, scene, camera) => this.render(renderer, scene, camera as THREE.PerspectiveCamera);
  }

  private readonly size = new THREE.Vector2();
  private render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (this.busy || !camera.isPerspectiveCamera) return;
    const y = this.mesh.position.y, eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (eye.y <= y + 0.02) return;
    renderer.getDrawingBufferSize(this.size).multiplyScalar(this.o.scale).floor();
    if (this.target.width !== this.size.x || this.target.height !== this.size.y) this.target.setSize(this.size.x, this.size.y);
    const c = this.mirror;
    // Mirror the camera in the plane: position, view direction and up
    const q = new THREE.Quaternion().setFromRotationMatrix(camera.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    look.y *= -1; up.y *= -1;
    c.position.set(eye.x, 2 * y - eye.y, eye.z); c.up.copy(up).negate(); c.lookAt(look.add(c.position));
    c.near = camera.near; c.far = camera.far; c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    const m = this.uniforms.wgMatrix.value as THREE.Matrix4;
    m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    const e = c.projectionMatrix.elements;
    (this.uniforms.wgProj.value as THREE.Vector2).set(e[0], e[5]);
    // Clip everything under the surface (Lengyel's oblique near plane)
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y + 0.01).applyMatrix4(c.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const w = new THREE.Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(w));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    this.busy = true;
    const hidden = [this.mesh as THREE.Object3D, ...this.hide].filter((h) => h.visible);
    hidden.forEach((h) => (h.visible = false));
    const previous = renderer.getRenderTarget(), shadow = renderer.shadowMap.autoUpdate, auto = renderer.autoClear;
    renderer.shadowMap.autoUpdate = false; renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.state.buffers.depth.setMask(true);
    renderer.render(scene, c);
    renderer.setRenderTarget(previous);
    renderer.shadowMap.autoUpdate = shadow; renderer.autoClear = auto;
    hidden.forEach((h) => (h.visible = true));
    this.busy = false;
  }

  dispose(): void { this.target.dispose(); this.mesh.material.dispose(); }
}

const WET_PARS = /* glsl */ `
uniform sampler2D wgMap; uniform mat4 wgMatrix; uniform vec2 wgProj; uniform float wgReach,wgSpread,wgStrength;
float wgNoise(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))); }
`;
const WET_LIGHT = (baked: boolean) => /* glsl */ `
{ vec3 gW=cameraPosition-vViewPosition*mat3(viewMatrix); vec3 gN=normalize(normal*mat3(viewMatrix)); vec3 gV=cameraPosition-gW; float gD=length(gV); gV/=gD;
  ${baked ? /* glsl */ `
  vec2 ga=(gW.xz-gmARect.xy)/gmARect.zw, gb=(gW.xz-gmBRect.xy)/gmBRect.zw;
  vec2 ea=smoothstep(vec2(0.0),vec2(0.06),ga)*smoothstep(vec2(0.0),vec2(0.06),1.0-ga), eb=step(vec2(0.0),gb)*step(gb,vec2(1.0));
  vec3 gE=texture2D(gmB,gb).rgb*eb.x*eb.y; gE=mix(gE,texture2D(gmA,clamp(ga,0.0,1.0)).rgb,ea.x*ea.y);
  reflectedLight.directDiffuse+=gE*(0.75+0.5*gN.y*gN.y-0.25)*BRDF_Lambert(material.diffuseColor);` : ''}
  // Mirror image, smeared along the view by the roughness
  float gR=clamp(material.roughness,0.0,1.0); float gA=(gR*gR+0.03)*wgSpread;
  float share=wgReach/(wgReach+gD);
  vec4 gc=wgMatrix*vec4(gW,1.0); vec2 gu=gc.xy/gc.w; vec3 vf=normalize(vec3(gV.x,0.0,gV.z)+1e-5); vec3 vr=vec3(vf.z,0.0,-vf.x);
  // Ripples smaller than a pixel only blur the image, they must not sparkle
  float foot=max(length(dFdx(gW.xz)),length(dFdy(gW.xz))); float calm=1.0/(1.0+foot*22.0);
  vec2 tilt=vec2(dot(gN,vr)*max(gV.y,0.04),dot(gN,vf))*calm; vec2 uvPer=wgProj*0.5*share*2.0;
  gu+=vec2(-tilt.x,-tilt.y)*uvPer*0.55;
  float jitter=wgNoise(gl_FragCoord.xy); vec3 gS=vec3(0.0); float gw=0.0; vec2 texel=1.0/vec2(textureSize(wgMap,0));
  float len=uvPer.y*(gA*0.85+0.004+0.03*(1.0-calm)), side=uvPer.x*(gA*0.85+0.004)*max(gV.y,0.05)*1.6;
  float lod=log2(max(len/4.0/texel.y,1.0));
  for(int i=0;i<14;i++){ float f=(float(i)+0.25+jitter*0.5)/14.0*2.0-1.0; float k=exp(-f*f*3.2); vec2 o=vec2(sin(float(i)*2.4+jitter*6.28)*side,f*len);
    vec2 s=gu+o; float inb=step(0.0,s.x)*step(s.x,1.0)*step(0.0,s.y)*step(s.y,1.0); s=clamp(s,texel,1.0-texel); gS+=min(textureLod(wgMap,s,lod).rgb,vec3(24.0))*k; gw+=k; }
  gS/=gw;
  float gF=0.02+0.98*pow(1.0-clamp(gV.y,0.0,1.0),5.0); gF*=mix(1.0,0.5,smoothstep(0.1,0.75,gR));
  reflectedLight.indirectSpecular*=0.0; reflectedLight.indirectSpecular+=gS*gF*wgStrength;
}
`;

/* ------------------------------------------------------------------ */
/* Visible light: cones in the rain, halos                             */
/* ------------------------------------------------------------------ */
const CONE_VERTEX = /* glsl */ `
#include <fog_pars_vertex>
varying vec3 vP; varying vec3 vA; varying vec2 vU; attribute float along;
void main(){ vU=vec2(along,0.0); vec3 transformed=position; vec4 mvPosition=modelViewMatrix*vec4(transformed,1.0); vP=(modelMatrix*vec4(position,1.0)).xyz; vA=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`;
const CONE_FRAGMENT = /* glsl */ `
#include <fog_pars_fragment>
uniform vec3 color; uniform float time,rain,power; uniform vec3 apex; varying vec3 vP; varying vec3 vA; varying vec2 vU;
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
void main(){ vec3 V=normalize(cameraPosition-vP); float rim=pow(abs(dot(normalize(vA+vec3(0.0,1e-5,0.0)),V))+1e-4,2.2);
  float ax=clamp(1.0-vU.x,0.0,1.0); float fall=pow(ax+1e-4,1.6)*0.9+0.1*ax; fall*=smoothstep(0.0,0.015,vU.x);
  // Falling streaks, anchored in the world so they do not swim with the zoom
  float d=length(cameraPosition-vP); vec3 r=normalize(vec3(V.z,0.0,-V.x)); float sx=dot(vP,r); float st=0.0;
  for(int i=0;i<3;i++){ float s=float(i); float cw=0.16+0.13*s; float c=floor(sx/cw+s*17.0); float rnd=h(vec2(c,s*3.1)); float y=(vP.y+time*(8.5+rnd*2.5))/(1.7+s*0.8)+rnd*31.0; float cell=h(vec2(c,floor(y))); float fy=fract(y);
    st+=step(0.6,cell)*smoothstep(0.0,0.1,fy)*smoothstep(0.5,0.1,fy)*smoothstep(0.5,0.32,abs(fract(sx/cw+s*17.0)-0.5+0.2*(cell-0.5))+0.32*step(0.2,fwidth(sx)/cw)); }
  float a=rim*fall*(0.62+rain*st*0.75);
  vec3 c=color*power*a;
  #ifdef USE_FOG
    c*=1.0-heightFog(vFogWorld).a;
  #endif
  gl_FragColor=vec4(c,1.0); }`;

/** Beam from a lamp. `spread` is the half angle in degrees. */
export function lightCone(from: THREE.Vector3, to: THREE.Vector3, spread: number, color: THREE.ColorRepresentation, power: number, clock: { value: number }, mouth = 0.25): THREE.Mesh {
  const length = from.distanceTo(to), end = Math.tan(THREE.MathUtils.degToRad(spread)) * length + mouth;
  const g = new THREE.CylinderGeometry(mouth, end, length, 40, 12, true);
  const along = new Float32Array(g.attributes.position.count);
  for (let i = 0; i < along.length; i++) along[i] = 0.5 - g.attributes.position.getY(i) / length;
  g.setAttribute('along', new THREE.BufferAttribute(along, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), color: { value: new THREE.Color(color) }, power: { value: power }, time: clock, rain: { value: 1 }, apex: { value: from.clone() } },
    vertexShader: CONE_VERTEX, fragmentShader: CONE_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true,
  });
  shareFog(m);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.copy(from).lerp(to, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
  mesh.renderOrder = 1200; mesh.name = 'cone';
  return noHit(mesh);
}

/** Fog parameters are shared typed arrays, `UniformsUtils.clone` keeps their reference. This only guards against a changed library. */
function shareFog(m: THREE.ShaderMaterial): void {
  const lib = THREE.UniformsLib.fog as unknown as Record<string, THREE.IUniform>;
  for (const k of ['fogParams', 'fogSunDir', 'fogSunColor']) if (lib[k]) m.uniforms[k] = lib[k];
}
export function noHit<T extends THREE.Object3D>(o: T): T {
  o.traverse((c) => { Object.assign(c.userData, { noCollide: true, bulletproof: false }); c.castShadow = false; });
  return o;
}

export interface Glow { position: THREE.Vector3; color: THREE.ColorRepresentation; /** metres */ size: number; power: number; /** Minimum angular size so far lamps stay visible, radians */ min?: number; facing?: THREE.Vector3 }
/** Soft halos around lamps, one draw call. */
export function createGlows(list: Glow[]): THREE.InstancedMesh & { setPower(i: number, power: number): void; setPosition(i: number, p: THREE.Vector3): void } {
  const g = new THREE.PlaneGeometry(1, 1);
  const col = new Float32Array(list.length * 4), par = new Float32Array(list.length * 4), dir = new Float32Array(list.length * 3);
  list.forEach((l, i) => { const c = new THREE.Color(l.color); col.set([c.r, c.g, c.b, l.power], i * 4); par.set([l.position.x, l.position.y, l.position.z, l.size], i * 4); dir.set(l.facing ? l.facing.clone().normalize().toArray() : [0, 0, 0], i * 3); });
  const ca = new THREE.InstancedBufferAttribute(col, 4), pa = new THREE.InstancedBufferAttribute(par, 4);
  g.setAttribute('gCol', ca); g.setAttribute('gPar', pa); g.setAttribute('gDir', new THREE.InstancedBufferAttribute(dir, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
    vertexShader: /* glsl */ `
#include <fog_pars_vertex>
attribute vec4 gCol,gPar; attribute vec3 gDir; varying vec2 vQ; varying vec3 vC;
void main(){ vQ=position.xy*2.0; vec3 toCam=cameraPosition-gPar.xyz; float d=length(toCam); vC=gCol.rgb*gCol.a; if(dot(gDir,gDir)>0.1) vC*=smoothstep(-0.25,0.7,dot(gDir,toCam/d));
  vec4 mvPosition=viewMatrix*vec4(gPar.xyz+toCam/d*min(0.5,d*0.2),1.0); mvPosition.xy+=position.xy*gPar.w; gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
#include <fog_pars_fragment>
varying vec2 vQ; varying vec3 vC;
void main(){ float r=length(vQ); if(r>1.0) discard; float a=exp(-r*r*14.0)*0.22+0.0055/(0.006+r*r); float ed=1.0-r; a*=ed*ed; vec3 c=vC*a;
  #ifdef USE_FOG
    c*=1.0-heightFog(vFogWorld).a*0.8;
  #endif
  gl_FragColor=vec4(c,1.0); }`,
  });
  shareFog(m);
  const mesh = new THREE.InstancedMesh(g, m, list.length) as unknown as THREE.InstancedMesh & { setPower(i: number, power: number): void; setPosition(i: number, p: THREE.Vector3): void };
  mesh.frustumCulled = false; mesh.renderOrder = 1210; mesh.name = 'glows';
  mesh.setPower = (i, power) => { col[i * 4 + 3] = power; ca.needsUpdate = true; };
  mesh.setPosition = (i, p) => { par[i * 4] = p.x; par[i * 4 + 1] = p.y; par[i * 4 + 2] = p.z; pa.needsUpdate = true; };
  return noHit(mesh);
}

/* ------------------------------------------------------------------ */
/* Rain that shows where the light is                                  */
/* ------------------------------------------------------------------ */
export interface LitRain { object: THREE.Group; update(camera: THREE.PerspectiveCamera): void; dispose(): void }
/** Streaks in a fixed box (`box`), or wrapped around the camera when `follow` is set; brightness comes from the light volume. */
export function litRain(field: LightField, clock: { value: number }, o: { box: THREE.Box3; count: number; follow?: boolean; wind: THREE.Vector3; ambient?: number; length?: number; splashes?: number; gain?: number }): LitRain {
  const size = o.box.getSize(new THREE.Vector3()), group = new THREE.Group(), g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(o.count * 4); let s = 1; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < seeds.length; i++) seeds[i] = r();
  g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4)); g.instanceCount = o.count;
  const u = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...field.uniforms, time: clock, bMin: { value: o.box.min.clone() }, bSize: { value: size }, wind: { value: o.wind.clone() }, pixel: { value: 0.001 },
    ambient: { value: o.ambient ?? 0.004 }, len: { value: o.length ?? 0.42 }, gain: { value: o.gain ?? 0.05 },
  };
  const fieldTap = /* glsl */ `
uniform highp sampler3D lfA,lfB; uniform vec3 lfAMin,lfASize,lfBMin,lfBSize;
vec3 lit(vec3 p){ vec3 a=(p-lfAMin)/lfASize, b=(p-lfBMin)/lfBSize; vec3 e=vec3(0.0); if(all(greaterThan(b,vec3(0.0)))&&all(lessThan(b,vec3(1.0)))) e=textureLod(lfB,vec3(b.xy,b.z*0.5),0.0).rgb; if(all(greaterThan(a,vec3(0.0)))&&all(lessThan(a,vec3(1.0)))) e=textureLod(lfA,vec3(a.xy,a.z*0.5),0.0).rgb; return e; }`;
  const fragment = /* glsl */ `
#include <fog_pars_fragment>
varying vec3 vC; varying vec2 vQ; void main(){ float a=1.0-vQ.x*vQ.x; a*=smoothstep(0.0,0.3,vQ.y)*smoothstep(1.0,0.7,vQ.y); vec3 c=vC*a;
  #ifdef USE_FOG
    c*=1.0-heightFog(vFogWorld).a;
  #endif
  gl_FragColor=vec4(c,1.0); }`;
  const m = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true, fragmentShader: fragment,
    vertexShader: /* glsl */ `
#include <fog_pars_vertex>
attribute vec4 seed; uniform float time,pixel,ambient,len,gain; uniform vec3 bMin,bSize,wind; varying vec3 vC; varying vec2 vQ; ${fieldTap}
void main(){ vQ=position.xy; float v=8.5+seed.w*2.5; vec3 vel=vec3(wind.x,-v,wind.z); vec3 p=seed.xyz*bSize+vel*time;
  ${o.follow ? 'vec3 c=cameraPosition-bSize*0.5; p=c+mod(p-c,bSize);' : 'p=bMin+mod(p,bSize);'}
  vec3 dir=normalize(vel), toC=cameraPosition-p; float d=length(toC); vec3 side=normalize(cross(dir,toC/d)); float w=max(0.0022,pixel*d*0.6);
  vec3 q=p+dir*(position.y*len)+side*position.x*w; vC=(lit(p)*gain+ambient)*(0.0022/w)*(0.5+seed.w); ${o.follow ? 'vC*=smoothstep(0.7,2.5,d)*3.0;' : ''}
  vec4 mvPosition=viewMatrix*vec4(q,1.0); gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
  });
  shareFog(m);
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 1220; group.add(noHit(mesh));
  const owned: { dispose(): void }[] = [g, m];
  if (o.splashes) {
    const sg = g.clone() as THREE.InstancedBufferGeometry; sg.instanceCount = Math.min(o.splashes, o.count);
    const sm = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true, fragmentShader: fragment.replace('a*=smoothstep(0.0,0.3,vQ.y)*smoothstep(1.0,0.7,vQ.y);', 'a=smoothstep(1.0,0.2,abs(abs(vQ.x)-vQ.y*0.8)*3.0)*(1.0-vQ.y);'),
      vertexShader: /* glsl */ `
#include <fog_pars_vertex>
attribute vec4 seed; uniform float time,ambient,gain; uniform vec3 bMin,bSize; varying vec3 vC; varying vec2 vQ; ${fieldTap}
float h(float n){ return fract(sin(n)*43758.5453); }
void main(){ vQ=position.xy; float t=time*(3.0+seed.w)+seed.x*17.0, k=floor(t), f=t-k; vec3 p=vec3(bMin.x+h(k*1.31+seed.x*91.0)*bSize.x,0.004,bMin.z+h(k*2.17+seed.y*77.0)*bSize.z);
  vec3 toC=normalize(cameraPosition-p); vec3 side=normalize(vec3(toC.z,0.0,-toC.x)); float sc=0.014+0.024*seed.z; vec3 q=p+side*position.x*sc*(0.4+f)+vec3(0.0,position.y*sc*1.5*sin(f*3.14),0.0);
  vC=(lit(p+vec3(0.0,0.4,0.0))*gain*1.1+ambient)*(1.0-f);
  vec4 mvPosition=viewMatrix*vec4(q,1.0); gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
    });
    shareFog(sm);
    const sp = new THREE.Mesh(sg, sm); sp.frustumCulled = false; sp.renderOrder = 1190; group.add(noHit(sp)); owned.push(sg, sm);
  }
  group.name = 'rain';
  return { object: group, update(camera) { u.pixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(innerHeight, 1); if (o.follow) mesh.visible = camera.fov > 14; }, dispose() { owned.forEach((d) => d.dispose()); } };
}
