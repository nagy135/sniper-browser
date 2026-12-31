/** Snowfall, rain, mist banks and blowing dust. All camera-relative, stable while the scope zooms, bent by the wind. */
import * as THREE from 'three';
import { kit, noise2, register, rng, worldUniforms, type WorldPart } from './core';
import { NOISE_GLSL } from './materials';

const FOG_V = '\n#include <fog_pars_vertex>\n', FOG_F = '\n#include <fog_pars_fragment>\n';
const fogUniforms = () => THREE.UniformsUtils.merge([THREE.UniformsLib.fog]) as Record<string, THREE.IUniform>;
const ghost = <T extends THREE.Object3D>(o: T): T => { o.frustumCulled = false; o.castShadow = o.receiveShadow = false; Object.assign(o.userData, { noCollide: true, bulletproof: false }); o.raycast = () => {}; return o; };
const quality = () => (kit.quality === 'low' ? 0.35 : kit.quality === 'medium' ? 0.65 : 1);

export interface SnowfallOptions { density?: number; /** Colour multiplier: about 1.25 by day, 0.1–0.3 at night */ brightness?: number; /** Flake size factor */ size?: number; color?: THREE.ColorRepresentation; /** Fall speed m/s, default 1.3 */ speed?: number; /** 0–1 extra drift streaks along the ground */ drift?: number; opacity?: number }
export interface Precipitation extends WorldPart { object: THREE.Group; /** 0–1, may change every frame (gusts, squalls) */ setIntensity(v: number): void }

/** Three nested boxes of flakes around the camera, plus boxes along the line of sight so that the scope view has falling snow at every distance. */
function layers(count: number, boxes: number[], make: (box: number, n: number, along: number) => THREE.Mesh): THREE.Group {
  const g = new THREE.Group(); boxes.forEach((b, i) => g.add(make(b, Math.round(count * [1, 0.9, 0.8, 0.8][i]), i))); return g;
}
const points = (n: number, seed: number) => { const r = rng(seed), a = new Float32Array(n * 4); for (let i = 0; i < a.length; i++) a[i] = r(); return new THREE.InstancedBufferAttribute(a, 4); };
function quadGeo(n: number, seed: number): THREE.InstancedBufferGeometry { const g = new THREE.InstancedBufferGeometry(), p = new THREE.PlaneGeometry(1, 1); g.index = p.index; g.setAttribute('position', p.attributes.position); g.setAttribute('uv', p.attributes.uv); g.setAttribute('seed', points(n, seed)); g.instanceCount = n; return g; }
/** GLSL: wraps a drifting particle into a box around `c`. Zoomed views push the box forward along the view axis. */
const WRAP = /* glsl */ `
uniform float kitTime,uBox,uSpeed,uIntensity,uFocus; uniform vec3 uDrift; attribute vec4 seed;
vec3 wrapBox(out vec3 vel){ vec3 fw=-vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]); vec3 c=cameraPosition+fw*uFocus; vec3 b=vec3(uBox); vec3 p=seed.xyz*b; vel=vec3(0.0,-uSpeed*(0.75+0.5*seed.w),0.0); p+=uDrift*(0.8+0.4*seed.w); p.y+=vel.y*kitTime; p=mod(p-c+b*0.5,b)-b*0.5; return c+p; }`;

const BOXES = [14, 34, 80, 80];
function boxes(density: number, make: (box: number, n: number, i: number) => THREE.Mesh): { group: THREE.Group; place(camera: THREE.PerspectiveCamera): void } {
  const group = layers(density, BOXES, make);
  return { group, place(camera) {
    // The visible height at distance d is 2·d·tan(fov/2). Focus the far boxes where they fill the view.
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2); group.children.forEach((c, i) => { const m = (c as THREE.Mesh).material as THREE.ShaderMaterial; if (!m.uniforms.uBox) return; const b = BOXES[i]; const focus = i === 0 ? 0 : i === 1 ? Math.min(60, (b * 0.22) / tan) : i === 2 ? Math.min(150, (b * 0.3) / tan) : Math.min(330, (b * 0.55) / tan);
      // Zoomed in, the box shrinks around the visible cone, so the same particles stay dense enough
      m.uniforms.uFocus.value = focus; m.uniforms.uBox.value = i === 0 ? b : Math.min(b, Math.max(14, focus * tan * 8)); });
  } };
}
export function createSnowfall(o: SnowfallOptions = {}): Precipitation {
  const density = Math.round(17000 * (o.density ?? 1) * quality()), drift = new THREE.Vector3(), mats: THREE.ShaderMaterial[] = [];
  const { group, place } = boxes(density, (box, n, i) => {
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, uniforms: { ...fogUniforms(), kitTime: worldUniforms.kitTime, uBox: { value: box }, uSpeed: { value: o.speed ?? 1.3 }, uDrift: { value: drift }, uFocus: { value: 0 }, uIntensity: { value: 1 }, uSize: { value: (o.size ?? 1) * 0.011 }, uColor: { value: new THREE.Color(o.color ?? '#e3e8ef').multiplyScalar(o.brightness ?? 1.25) }, uOpacity: { value: o.opacity ?? 0.85 }, uPix: { value: 0.001 }, uVel: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */ `${WRAP}${FOG_V}
        uniform float uSize,uPix; uniform vec3 uVel; varying vec2 vU; varying float vA;
        void main(){ vec3 vel; vec3 p=wrapBox(vel); float ph=seed.w*40.0+seed.x*17.0; p+=vec3(sin(kitTime*1.3+ph),0.3*sin(kitTime*1.9+ph*1.7),cos(kitTime*1.1+ph*1.3))*0.10*(0.5+seed.y); vec4 mvPosition=viewMatrix*vec4(p,1.0); float d=-mvPosition.z; float real=uSize*(0.5+1.2*seed.w*seed.w); float s=max(real,d*uPix*1.15); vA=clamp(real/s,0.12,1.0)*step(fract(seed.w*91.7),uIntensity)*smoothstep(0.35,1.2,d)*(1.0-smoothstep(9.0,18.0,real/(d*uPix)))*(1.0-smoothstep(uBox*0.42,uBox*0.5,length(p-cameraPosition-(-vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]))*uFocus)));
          vec3 sv=(viewMatrix*vec4(uVel+vel,0.0)).xyz; vec2 dir=normalize(sv.xy+vec2(1e-4)); float st=1.0+clamp(length(sv.xy)*0.10,0.0,2.4); vec2 q=position.x*vec2(-dir.y,dir.x)+position.y*dir*st; mvPosition.xy+=q*s*2.0; vU=position.xy*2.0; gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `${FOG_F}\nuniform vec3 uColor; uniform float uOpacity; varying vec2 vU; varying float vA; void main(){ float a=smoothstep(1.0,0.25,length(vU))*vA*uOpacity; if(a<0.01) discard; gl_FragColor=vec4(uColor,a);\n#include <fog_fragment>\n}` });
    mats.push(m); const mesh = ghost(new THREE.Mesh(quadGeo(n, 11 + i), m)); mesh.renderOrder = 20; return mesh;
  });
  let level = 1;
  const part: Precipitation = { object: group, setIntensity(v) { level = v; }, update(dt, _t, camera, wind) { drift.addScaledVector(wind, dt); const c = camera as THREE.PerspectiveCamera; place(c); const tan = Math.tan(THREE.MathUtils.degToRad(c.fov) / 2); for (const m of mats) { m.uniforms.uIntensity.value = level; m.uniforms.uPix.value = (2 * tan) / 1080; m.uniforms.uVel.value.copy(wind); } }, dispose() { group.traverse((x) => (x as THREE.Mesh).geometry?.dispose()); for (const m of mats) m.dispose(); } };
  return register(part);
}

export interface RainOptions { density?: number; /** Colour multiplier: about 0.8 by day, 0.15–0.4 at night */ brightness?: number; color?: THREE.ColorRepresentation; opacity?: number; speed?: number; /** Ground height for splashes; omit to disable them */ ground?: (x: number, z: number) => number; /** Areas without rain splashes and streaks, e.g. below a roof: [x, z, radius] */ dry?: [number, number, number][] }
export function createRain(o: RainOptions = {}): Precipitation {
  const density = Math.round(13000 * (o.density ?? 1) * quality()), drift = new THREE.Vector3(), mats: THREE.ShaderMaterial[] = [], speed = o.speed ?? 8.5;
  const { group, place } = boxes(density, (box, n, i) => {
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, uniforms: { ...fogUniforms(), kitTime: worldUniforms.kitTime, uBox: { value: box }, uSpeed: { value: speed }, uDrift: { value: drift }, uFocus: { value: 0 }, uIntensity: { value: 1 }, uColor: { value: new THREE.Color(o.color ?? '#aeb9c4').multiplyScalar(o.brightness ?? 0.7) }, uOpacity: { value: o.opacity ?? 0.42 }, uPix: { value: 0.001 }, uVel: { value: new THREE.Vector3() }, uDry: { value: [0, 1, 2].map((k) => new THREE.Vector3(...(o.dry?.[k] ?? [0, 0, 0]))) } },
      vertexShader: /* glsl */ `${WRAP}${FOG_V}
        uniform float uPix; uniform vec3 uVel,uDry[3]; varying vec2 vU; varying float vA;
        void main(){ vec3 vel; vec3 p=wrapBox(vel); vec3 v=vel+uVel; vec3 dir=normalize(v); float len=length(v)*0.032; vec4 a=viewMatrix*vec4(p,1.0); vec3 vd=normalize((viewMatrix*vec4(dir,0.0)).xyz); vec3 side=normalize(cross(vd,normalize(a.xyz))); float d=-a.z; float real=0.0011; float w=max(real,d*uPix*0.6);
          vA=clamp(real/w,0.10,1.0)*step(fract(seed.w*91.7),uIntensity)*smoothstep(0.5,2.0,d); for(int k=0;k<3;k++) if(uDry[k].z>0.0) vA*=smoothstep(uDry[k].z*0.9,uDry[k].z*1.05,length(p.xz-uDry[k].xy)); vec4 mvPosition=a; mvPosition.xyz+=side*position.x*w*2.0+vd*position.y*len; vU=uv; gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `${FOG_F}\nuniform vec3 uColor; uniform float uOpacity; varying vec2 vU; varying float vA; void main(){ float a=(1.0-abs(vU.x*2.0-1.0))*smoothstep(0.0,0.35,vU.y)*smoothstep(1.0,0.8,vU.y)*vA*uOpacity; if(a<0.002) discard; gl_FragColor=vec4(uColor,a);\n#include <fog_fragment>\n}` });
    mats.push(m); const mesh = ghost(new THREE.Mesh(quadGeo(n, 31 + i), m)); mesh.renderOrder = 20; return mesh;
  });
  // splash crowns on the ground near the camera
  let splash: THREE.Mesh | null = null, inst: THREE.InstancedBufferAttribute | null = null; const N = Math.round(420 * quality()), r = rng(3), cp = new THREE.Vector3();
  if (o.ground) {
    const g = new THREE.InstancedBufferGeometry(), p = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); g.index = p.index; g.setAttribute('position', p.attributes.position); g.setAttribute('uv', p.attributes.uv); inst = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); inst.setUsage(THREE.DynamicDrawUsage); g.setAttribute('inst', inst); g.instanceCount = N;
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, uniforms: { ...fogUniforms(), kitTime: worldUniforms.kitTime, uColor: { value: new THREE.Color(o.color ?? '#aeb9c4').multiplyScalar(o.brightness ?? 0.7) }, uIntensity: { value: 1 } },
      vertexShader: `${FOG_V}\nattribute vec4 inst; uniform float kitTime; varying vec2 vU; varying float vT; void main(){ float t=(kitTime-inst.w)/0.22; vT=t; vec4 mvPosition=viewMatrix*vec4(inst.xyz,1.0); float s=0.035+0.05*fract(inst.w*37.0); mvPosition.xy+=position.xy*vec2(s*(0.6+t),s*0.8*(0.4+t)); vU=uv; gl_Position=t>1.0||t<0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
      fragmentShader: `${FOG_F}\nuniform vec3 uColor; varying vec2 vU; varying float vT; void main(){ vec2 q=vec2(vU.x*2.0-1.0,vU.y); float crown=smoothstep(0.16,0.0,abs(q.y-(0.15+0.75*abs(q.x))*(1.1-vT*0.5)))*(0.5+0.5*sin(q.x*17.0)); float a=crown*(1.0-vT)*0.5*step(abs(q.x),0.95); if(a<0.01) discard; gl_FragColor=vec4(uColor*1.2,a);\n#include <fog_fragment>\n}` });
    mats.push(m); splash = ghost(new THREE.Mesh(g, m)); splash.renderOrder = 19; group.add(splash);
  }
  let level = 1, next = 0;
  return register<Precipitation>({ object: group, setIntensity(v) { level = v; },
    update(dt, time, camera, wind) {
      drift.addScaledVector(wind, dt); const c = camera as THREE.PerspectiveCamera; place({ fov: c.fov } as THREE.PerspectiveCamera); const tan = Math.tan(THREE.MathUtils.degToRad(c.fov) / 2);
      for (const m of mats) { m.uniforms.uIntensity.value = level; if (m.uniforms.uPix) { m.uniforms.uPix.value = (2 * tan) / 1080; m.uniforms.uVel.value.copy(wind); } }
      if (inst && o.ground) { c.getWorldPosition(cp); const born = Math.min(N, Math.ceil((dt / 0.24) * N * level)); const a = inst.array as Float32Array; for (let i = 0; i < born; i++) { const k = (next = (next + 1) % N) * 4, ang = r() * 6.283, d = 1 + Math.sqrt(r()) * 13; const x = cp.x + Math.cos(ang) * d, z = cp.z + Math.sin(ang) * d; if (o.dry?.some((q) => Math.hypot(x - q[0], z - q[1]) < q[2])) { a[k + 3] = -9; continue; } a[k] = x; a[k + 1] = o.ground(x, z); a[k + 2] = z; a[k + 3] = time - r() * dt; } inst.needsUpdate = true; }
    },
    dispose() { group.traverse((x) => (x as THREE.Mesh).geometry?.dispose()); for (const m of mats) m.dispose(); } });
}

export interface MistOptions {
  area: { x: number; z: number; width: number; depth: number };
  ground?: (x: number, z: number) => number;
  /** Number of soft cards, default 28 */ count?: number;
  /** Thickness above the ground, metres */ height?: number;
  color?: THREE.ColorRepresentation; opacity?: number;
  /** Sun direction and colour for forward scattering */ sunDirection?: THREE.Vector3; sunColor?: THREE.Color;
  /** Card width in metres, default 45 */ size?: number; seed?: number; /** Drift with the wind 0–1 */ drift?: number;
}
/** Low fog banks: large soft cards with moving noise, faded near the camera, at the ground line and at their edges. */
export function createMist(o: MistOptions): WorldPart & { object: THREE.Mesh; setOpacity(v: number): void } {
  const n = o.count ?? 28, h = o.height ?? 5, r = rng(o.seed ?? 9), g = new THREE.InstancedBufferGeometry(), p = new THREE.PlaneGeometry(1, 1, 1, 1).translate(0, 0.5, 0), a = new Float32Array(n * 4), b = new Float32Array(n * 2);
  const order = Array.from({ length: n }, (_, i) => o.area.z - o.area.depth / 2 + ((i + r()) / n) * o.area.depth); // back to front for a shooter who looks north
  order.forEach((z, i) => { const x = o.area.x + (r() - 0.5) * o.area.width; a.set([x, (o.ground?.(x, z) ?? 0) - 0.6, z, r()], i * 4); b.set([(o.size ?? 45) * (0.7 + r() * 0.8), h * (0.65 + r() * 0.8)], i * 2); });
  g.index = p.index; g.setAttribute('position', p.attributes.position); g.setAttribute('uv', p.attributes.uv); g.setAttribute('inst', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('dim', new THREE.InstancedBufferAttribute(b, 2)); g.instanceCount = n;
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, uniforms: { ...fogUniforms(), kitTime: worldUniforms.kitTime, kitWind: worldUniforms.kitWind, uColor: { value: new THREE.Color(o.color ?? '#c3cad0') }, uOpacity: { value: o.opacity ?? 0.4 }, uSun: { value: (o.sunDirection ?? new THREE.Vector3(0, 1, 0)).clone().normalize() }, uSunC: { value: o.sunColor ?? new THREE.Color(0, 0, 0) }, uDrift: { value: o.drift ?? 0.4 }, uW: { value: o.area.width } },
    vertexShader: `${FOG_V}\nattribute vec4 inst; attribute vec2 dim; uniform float kitTime,uDrift; uniform vec3 kitWind; varying vec2 vU; varying float vS,vD; varying vec3 vP; void main(){ vec3 c=inst.xyz; c.xz+=kitWind.xz*uDrift*14.0*sin(kitTime*0.012+inst.w*6.28); vec3 t=cameraPosition-c; t.y=0.0; t=normalize(t+vec3(1e-3)); vec3 rt=vec3(t.z,0.0,-t.x); vec3 w=c+rt*position.x*dim.x+vec3(0.0,position.y*dim.y,0.0); vP=w; vU=uv; vS=inst.w; vec4 mvPosition=viewMatrix*vec4(w,1.0); vD=length(cameraPosition-w); gl_Position=projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
    fragmentShader: `${FOG_F}\n${NOISE_GLSL}\nuniform vec3 uColor,uSun,uSunC,kitWind; uniform float uOpacity,kitTime; varying vec2 vU; varying float vS,vD; varying vec3 vP; void main(){ vec2 q=vec2(vU.x*3.0,vU.y*1.3)+vS*40.0; q.x+=kitTime*0.02; float f=kFbm(q+kFbm(q*1.7-kitTime*0.015)*0.8); float top=1.0-smoothstep(0.25,1.0,vU.y+(f-0.47)*0.9); float a=top*smoothstep(0.0,0.22,vU.y)*smoothstep(0.0,0.3,vU.x)*smoothstep(1.0,0.7,vU.x)*smoothstep(0.22,0.62,f)*smoothstep(4.0,28.0,vD)*uOpacity; if(a<0.003) discard; vec3 V=normalize(vP-cameraPosition); vec3 c=uColor+uSunC*pow(max(dot(V,uSun),0.0),6.0)*0.6; gl_FragColor=vec4(c,a);\n#include <fog_fragment>\n}` });
  const mesh = ghost(new THREE.Mesh(g, m)); mesh.renderOrder = 15; mesh.name = 'mist';
  return register({ object: mesh, setOpacity(v: number) { m.uniforms.uOpacity.value = v; }, dispose() { g.dispose(); m.dispose(); } });
}
export interface DustOptions { density?: number; color?: THREE.ColorRepresentation; opacity?: number; /** Height of the layer */ height?: number; ground?: (x: number, z: number) => number; area?: { x: number; z: number; width: number; depth: number } }
/** Wind-blown sand or powder snow: long low veils that run over the ground. Use `area` for the target zone. */
export function createDust(o: DustOptions = {}): WorldPart & { object: THREE.Mesh; setOpacity(v: number): void } {
  const a = o.area ?? { x: 0, z: -60, width: 160, depth: 160 }; const seg = 48, g = new THREE.PlaneGeometry(a.width, a.depth, seg, seg); g.rotateX(-Math.PI / 2); g.translate(a.x, 0, a.z); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, (o.ground?.(p.getX(i), p.getZ(i)) ?? 0) + 0.12 + noise2(i * 0.7, 3) * 0.1);
  const N = 4, ig = new THREE.InstancedBufferGeometry(); ig.index = g.index; ig.setAttribute('position', p); ig.setAttribute('uv', g.attributes.uv); ig.setAttribute('layer', new THREE.InstancedBufferAttribute(new Float32Array([0, 1, 2, 3]), 1)); ig.instanceCount = N;
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, uniforms: { ...fogUniforms(), kitTime: worldUniforms.kitTime, kitWind: worldUniforms.kitWind, uColor: { value: new THREE.Color(o.color ?? '#cdb48a') }, uOpacity: { value: (o.opacity ?? 0.35) * (o.density ?? 1) }, uH: { value: o.height ?? 0.9 } },
    vertexShader: `${FOG_V}\nattribute float layer; uniform float uH; varying vec3 vP; varying vec2 vU; varying float vL; void main(){ vec3 q=position; q.y+=layer/3.0*uH; vP=q; vU=uv; vL=layer; vec4 mvPosition=viewMatrix*vec4(q,1.0); gl_Position=projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
    fragmentShader: `${FOG_F}\n${NOISE_GLSL}\nuniform vec3 uColor,kitWind; uniform float uOpacity,kitTime; varying vec3 vP; varying vec2 vU; varying float vL; void main(){ float sp=length(kitWind.xz); vec2 d=kitWind.xz/max(sp,0.01); vec2 q=vec2(dot(vP.xz,d)-kitTime*max(sp,0.5)*(0.8+vL*0.12),dot(vP.xz,vec2(-d.y,d.x))); float s=kFbm(q*vec2(0.10,0.9)+vL*3.0)*kFbm(q*vec2(0.03,0.12)+7.0+vL); vec2 e=smoothstep(0.0,0.2,vU)*smoothstep(1.0,0.8,vU); float a=smoothstep(0.20,0.42,s)*e.x*e.y*uOpacity*(1.0-vL*0.18)*clamp(sp/5.0,0.0,1.3)*smoothstep(3.0,14.0,length(vP-cameraPosition)); if(a<0.004) discard; gl_FragColor=vec4(uColor,a);\n#include <fog_fragment>\n}` });
  const mesh = ghost(new THREE.Mesh(ig, m)); mesh.renderOrder = 14; mesh.name = 'dust';
  return register({ object: mesh, setOpacity(v: number) { m.uniforms.uOpacity.value = v; }, dispose() { g.dispose(); ig.dispose(); m.dispose(); } });
}
