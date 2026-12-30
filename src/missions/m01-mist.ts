/** Low drifting mist banks: wide soft cards that turn towards the camera and fade when it gets close. */
import * as THREE from 'three';
import { rng } from '../world';

export interface MistOptions { points: [number, number][]; ground: (x: number, z: number) => number; size: [number, number]; color: THREE.ColorRepresentation; opacity: number; drift?: [number, number]; seed?: number }

export function createMistBanks(o: MistOptions): { object: THREE.Mesh; update(time: number): void; dispose(): void } {
  const r = rng(o.seed ?? 5);
  const base = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.attributes.position = base.attributes.position;
  g.attributes.uv = base.attributes.uv;
  const at = new Float32Array(o.points.length * 4), look = new Float32Array(o.points.length * 2);
  o.points.forEach(([x, z], i) => {
    at.set([x, o.ground(x, z) - 0.6, z, 0.7 + r() * 0.7], i * 4);
    look.set([r() * 50, 0.6 + r() * 0.4], i * 2);
  });
  g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4));
  g.setAttribute('look', new THREE.InstancedBufferAttribute(look, 2));
  g.instanceCount = o.points.length;
  const uniforms = { time: { value: 0 }, tone: { value: new THREE.Color(o.color) }, opacity: { value: o.opacity }, size: { value: new THREE.Vector2(...o.size) }, drift: { value: new THREE.Vector2(...(o.drift ?? [0.12, 0])) } };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute vec4 at; attribute vec2 look; uniform vec2 size; uniform vec2 drift; uniform float time; varying vec2 vUv; varying vec2 vLook; varying float vNear;
      void main(){ vUv=uv; vLook=look; vec3 c=at.xyz; c.xz+=drift*(mod(time+look.x*9.0,160.0)-80.0); vec3 f=cameraPosition-c; float d=length(f); vec3 s=normalize(vec3(f.z,0.0,-f.x));
        vec3 p=c+s*position.x*size.x*at.w+vec3(0.0,position.y*size.y*at.w,0.0); vNear=smoothstep(8.0,45.0,d); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }`,
    fragmentShader: /* glsl */ `uniform vec3 tone; uniform float opacity,time; varying vec2 vUv; varying vec2 vLook; varying float vNear;
      float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ vec2 q=vUv*vec2(5.0,1.6)+vLook.x+vec2(time*0.012,0.0); float f=n(q)*0.5+n(q*2.3+4.0)*0.3+n(q*5.1+9.0)*0.2;
        float e=smoothstep(0.0,0.3,vUv.x)*smoothstep(1.0,0.7,vUv.x)*smoothstep(0.0,0.28,vUv.y)*smoothstep(1.0,0.35,vUv.y);
        gl_FragColor=vec4(tone,smoothstep(0.28,0.85,f)*e*opacity*vLook.y*vNear); }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1200;
  mesh.name = 'mist';
  Object.assign(mesh.userData, { noCollide: true, bulletproof: false });
  return { object: mesh, update: (t) => (uniforms.time.value = t), dispose: () => { g.dispose(); material.dispose(); mesh.removeFromParent(); } };
}
