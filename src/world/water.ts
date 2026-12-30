/** Lakes, harbours, puddles of any size: layered waves, sky reflections, sun glitter, shore fade, optional planar reflection. */
import * as THREE from 'three';
import { kit, register, type WorldPart } from './core';
import { patchSurface } from './materials';

export interface WaterOptions {
  /** Edge length or [x, z] size */
  size: number | [number, number]; center?: [number, number]; level?: number;
  /** Deep water colour */
  color?: THREE.ColorRepresentation; /** Colour over shallow ground */ shallow?: THREE.ColorRepresentation;
  roughness?: number;
  /** Wave amplitude in metres: 0.02 calm pond, 0.08 lake, 0.25 open harbour */
  waveHeight?: number;
  /** Water depth in metres at a point (for the shore fade and foam) */
  depthAt?: (x: number, z: number) => number;
  foam?: number;
  /** Mirror the scene (one extra low-resolution pass). Default: quality high or better */
  reflect?: boolean;
  /** Objects hidden in the mirror pass, e.g. grass and rain */
  hide?: THREE.Object3D[];
}
export interface Water extends WorldPart {
  object: THREE.Mesh;
  /** Wave height at a point, for floating boats */
  heightAt(x: number, z: number, time: number): number;
  /** Add a boat wake: position, heading (radians, 0 = -Z) and speed; call every frame */
  setWake(x: number, z: number, heading: number, speed: number): void;
}
const WAVES: [number, number, number, number][] = [[0.9, 0.42, 9, 1], [0.35, 0.94, 5.7, 0.62], [-0.62, 0.78, 3.4, 0.36], [0.97, -0.24, 2.1, 0.2]];
export function createWater(o: WaterOptions): Water {
  const [sx, sz] = typeof o.size === 'number' ? [o.size, o.size] : o.size, [cx, cz] = o.center ?? [0, 0], level = o.level ?? 0, amp = o.waveHeight ?? 0.08;
  const segs = (s: number) => Math.min(kit.quality === 'low' ? 96 : 220, Math.max(8, Math.round(s / 3))), g = new THREE.PlaneGeometry(sx, sz, segs(sx), segs(sz)); g.rotateX(-Math.PI / 2); g.translate(cx, level, cz);
  const p = g.attributes.position, depth = new Float32Array(p.count); for (let i = 0; i < p.count; i++) depth[i] = o.depthAt ? o.depthAt(p.getX(i), p.getZ(i)) : 20; g.setAttribute('depth', new THREE.BufferAttribute(depth, 1));
  // depth map: finer than the mesh, gives a crisp shoreline
  const N = o.depthAt ? 512 : 1, dt = new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) dt[j * N + i] = o.depthAt ? o.depthAt(cx - sx / 2 + ((i + 0.5) / N) * sx, cz - sz / 2 + ((j + 0.5) / N) * sz) : 20;
  const depthMap = new THREE.DataTexture(dt, N, N, THREE.RedFormat, THREE.FloatType); depthMap.minFilter = depthMap.magFilter = THREE.LinearFilter; depthMap.needsUpdate = true;
  const planar = (o.reflect ?? (kit.quality === 'high' || kit.quality === 'ultra')) && !!kit.renderer;
  const rt = planar ? new THREE.WebGLRenderTarget(1024, 576, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }) : null;
  const u = { wDeep: { value: new THREE.Color(o.color ?? '#12262a') }, wShallow: { value: new THREE.Color(o.shallow ?? '#4f5a45') }, wAmp: { value: amp }, wFoam: { value: o.foam ?? 0.5 }, wDepth: { value: depthMap }, wRect: { value: new THREE.Vector4(cx - sx / 2, cz - sz / 2, sx, sz) }, wRefl: { value: rt?.texture ?? null }, wMat: { value: new THREE.Matrix4() }, wHas: { value: 0 }, wWake: { value: new THREE.Vector4(0, 0, 0, 0) }, wWakeS: { value: 0 } };
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: o.roughness ?? 0.08, metalness: 0, transparent: !!o.depthAt }); m.name = 'water';
  patchSurface(m, {
    macro: 0, wet: false, snow: false, key: `water${planar ? 1 : 0}${o.depthAt ? 1 : 0}`, uniforms: u, vertexPars: 'uniform float wAmp;',
    vertexBegin: `{ vec3 q=(modelMatrix*vec4(transformed,1.0)).xyz; float h=0.0; ${WAVES.map(([x, z, l, a]) => `h+=${a.toFixed(3)}*sin(dot(q.xz,vec2(${x.toFixed(3)},${z.toFixed(3)}))*${(6.2832 / l).toFixed(4)}-kitTime*${Math.sqrt((9.81 * 6.2832) / l).toFixed(4)});`).join('')} float cd=length(cameraPosition-q); transformed.y+=h*wAmp*0.5*(1.0-smoothstep(120.0,400.0,cd)); }`,
    fragmentPars: /* glsl */ `uniform vec3 wDeep,wShallow; uniform float wAmp,wFoam,wHas,wWakeS; uniform sampler2D wDepth,wRefl; uniform vec4 wRect,wWake; uniform mat4 wMat; uniform vec3 kitWind; vec3 kWN; float kWFoam=0.0;
      vec3 wNoise(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*f*(f*(f*6.0-15.0)+10.0),du=30.0*f*f*(f*(f-2.0)+1.0); float a=kHash(i),b=kHash(i+vec2(1,0)),c=kHash(i+vec2(0,1)),d=kHash(i+vec2(1,1)); return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y,du*(vec2(b-a,c-a)+(a-b-c+d)*u.yx)); }
      vec2 wSlope(vec2 p,float fp){ vec2 s=vec2(0.0); float wind=clamp(length(kitWind.xz)/6.0,0.15,1.6); vec2 wd=normalize(kitWind.xz+vec2(0.01,0.02)); float f=0.35,a=1.0; mat2 r=mat2(0.8,0.6,-0.6,0.8); vec2 q=p; vec2 w=wd;
        for(int i=0;i<7;i++){ float keep=1.0-smoothstep(0.25,0.9,fp*f); if(keep>0.0){ vec3 n=wNoise(q*f*vec2(1.0,1.0)-w*kitTime*(0.55+0.35*float(i))*sqrt(f)*1.3); vec2 g=n.yz; for(int k=0;k<0;k++) g=g; mat2 inv=mat2(1.0); float c=cos(-0.6435*float(i)),sn=sin(-0.6435*float(i)); inv=mat2(c,sn,-sn,c); s+=inv*g*a*keep; } q=r*q; w=r*w; f*=1.92; a*=0.80; }
        return s*0.10*wind*clamp(wAmp*9.0,0.18,1.6); }`,
    fragment: /* glsl */ `{ vec2 P=kPos.xz; float fp=max(length(dFdx(P)),length(dFdy(P))); vec2 s=wSlope(P,fp); float calm=smoothstep(0.35,0.65,kFbm(P*0.012+kitTime*0.004)); s*=mix(0.45,1.15,calm);
        if(wWakeS>0.1){ vec2 d=P-wWake.xy; vec2 fw=vec2(-sin(wWake.z),-cos(wWake.z)); float back=-dot(d,fw), side=abs(dot(d,vec2(-fw.y,fw.x))); float len=wWakeS*7.0; if(back>-1.0&&back<len){ float arm=back*0.34+0.7; float e=exp(-abs(side-arm)*1.1)*(1.0-back/len); s+=normalize(vec2(-fw.y,fw.x)*sign(dot(d,vec2(-fw.y,fw.x)))+fw*0.5)*cos((side-arm)*3.2)*e*0.32; kWFoam+=smoothstep(0.9+back*0.045,0.1,side)*(1.0-smoothstep(0.0,len*0.75,back))*smoothstep(0.32,0.62,kFbm(P*2.6-fw*kitTime)+0.18*(1.0-back/len)); kWFoam+=e*smoothstep(0.5,0.7,kFbm(P*3.0))*0.5*(1.0-smoothstep(0.0,len*0.4,back)); } }
        kWN=normalize(vec3(-s.x,1.0,-s.y)); vec2 duv=(P-wRect.xy)/wRect.zw; float dep=${o.depthAt ? 'texture2D(wDepth,duv).r' : '20.0'}; dep+=sin(kitTime*0.7+kFbm(P*0.25)*9.0)*0.05*clamp(wAmp*8.0,0.1,1.0);
        vec3 V=normalize(cameraPosition-kPos); float path=max(dep,0.0)/max(V.y,0.25); vec3 body=mix(wShallow,wDeep,1.0-exp(-path*0.55)); 
        float shore=smoothstep(0.32,0.02,dep)*step(-0.05,dep); float band=smoothstep(0.52,0.72,kFbm(P*1.6+vec2(kitTime*0.08,0.0))+shore*0.32); kWFoam=clamp(kWFoam+band*shore*wFoam,0.0,1.0);
        diffuseColor.rgb=mix(body*0.55,vec3(0.72,0.75,0.76),kWFoam); ${o.depthAt ? 'diffuseColor.a=max(smoothstep(0.0,0.07,dep)*(1.0-0.75*exp(-path*2.2)),kWFoam*step(0.0,dep));' : ''} kN=kWN; }`,
    roughnessCode: 'float wfp=max(length(dFdx(kPos.xz)),length(dFdy(kPos.xz))); roughnessFactor=mix(clamp(roughnessFactor+smoothstep(0.02,1.2,wfp)*0.22,0.02,1.0),0.8,kWFoam);',
    normalCode: 'normal=normalize((viewMatrix*vec4(kWN,0.0)).xyz);',
    lightCode: planar ? /* glsl */ `if(wHas>0.5){ vec4 rp=wMat*vec4(kPos,1.0); vec2 ruv=rp.xy/rp.w+kWN.xz*vec2(0.35,0.35); vec4 rc=texture2D(wRefl,clamp(ruv,0.002,0.998),1.5); vec3 V2=normalize(cameraPosition-kPos); float fr=0.02+0.98*pow(1.0-clamp(dot(V2,normalize(mix(vec3(0,1,0),kWN,0.6))),0.0,1.0),5.0); reflectedLight.indirectSpecular=mix(reflectedLight.indirectSpecular,rc.rgb*fr,rc.a*(1.0-kWFoam)); }` : '',
  });
  const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.name = 'water'; mesh.userData.surface = 'water'; mesh.renderOrder = 5;
  const mirror = new THREE.PerspectiveCamera(), plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4(), e = new THREE.Vector3(), t = new THREE.Vector3(), rot = new THREE.Matrix4(); let busy = false, lastFrame = -1;
  if (rt) mesh.onBeforeRender = (renderer, scene, camera) => {
    if (busy || !(camera as THREE.PerspectiveCamera).isPerspectiveCamera || renderer.getRenderTarget() === rt || renderer.info.render.frame === lastFrame) return;
    camera.getWorldPosition(e); if (e.y <= level) return; busy = true; lastFrame = renderer.info.render.frame;
    rot.extractRotation(camera.matrixWorld); t.set(0, 0, -1).applyMatrix4(rot).add(e); mirror.position.set(e.x, 2 * level - e.y, e.z); mirror.up.set(0, 1, 0).applyMatrix4(rot); mirror.up.y *= -1; mirror.up.negate(); mirror.up.set(0, 1, 0); mirror.lookAt(t.x, 2 * level - t.y, t.z); mirror.far = (camera as THREE.PerspectiveCamera).far; mirror.updateMatrixWorld(); mirror.projectionMatrix.copy(camera.projectionMatrix);
    u.wMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    plane.set(new THREE.Vector3(0, 1, 0), -level + 0.02).applyMatrix4(mirror.matrixWorldInverse); clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); const pm = mirror.projectionMatrix.elements; q.set((Math.sign(clip.x) + pm[8]) / pm[0], (Math.sign(clip.y) + pm[9]) / pm[5], -1, (1 + pm[10]) / pm[14]); clip.multiplyScalar(2 / clip.dot(q)); pm[2] = clip.x; pm[6] = clip.y; pm[10] = clip.z + 1; pm[14] = clip.w;
    const old = renderer.getRenderTarget(), tone = renderer.toneMapping, auto = renderer.shadowMap.autoUpdate, needs = renderer.shadowMap.needsUpdate, col = renderer.getClearColor(new THREE.Color()).clone(), al = renderer.getClearAlpha(), hidden = [mesh as THREE.Object3D, ...(o.hide ?? [])].map((x) => [x, x.visible] as const); const sky: THREE.Object3D[] = []; for (const c of scene.children) if (c.name.startsWith('sky:') && c.visible) { c.visible = false; sky.push(c); }
    for (const [x] of hidden) x.visible = false; const bg = scene.background; scene.background = null; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false; renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, mirror); renderer.setRenderTarget(old); renderer.toneMapping = tone; renderer.shadowMap.autoUpdate = auto; renderer.shadowMap.needsUpdate = needs; renderer.setClearColor(col, al); scene.background = bg; for (const [x, v] of hidden) x.visible = v; for (const c of sky) c.visible = true; u.wHas.value = 1; busy = false;
  };
  return register({
    object: mesh,
    heightAt(x: number, z: number, time: number) { let h = 0; for (const [a, b, l, w] of WAVES) h += w * Math.sin((x * a + z * b) * (6.2832 / l) - time * Math.sqrt((9.81 * 6.2832) / l)); return level + h * amp * 0.5; },
    setWake(x: number, z: number, heading: number, speed: number) { u.wWake.value.set(x, z, heading, 0); u.wWakeS.value = speed; },
    dispose() { g.dispose(); m.dispose(); depthMap.dispose(); rt?.dispose(); },
  });
}
