/** Far LOD for trees: 8 baked views (albedo + normal) on a camera-facing card. Baked once per species on the GPU. */
import * as THREE from 'three';
import { patchSurface } from './materials';
import type { ScatterSource } from './scatter';

export interface Impostor { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }
const VIEWS = 8;
export function bakeImpostor(renderer: THREE.WebGLRenderer, src: ScatterSource): Impostor {
  const box = new THREE.Box3(); for (const p of src.lods[0]) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox!); }
  const w = Math.max(Math.abs(box.min.x), box.max.x, Math.abs(box.min.z), box.max.z) * 2.04, y0 = Math.min(0, box.min.y), h = (box.max.y - y0) * 1.02;
  const th = 512, tw = Math.max(64, Math.min(512, Math.round((th * w) / h / 16) * 16));
  const rt = () => { const t = new THREE.WebGLRenderTarget(tw * VIEWS, th, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true }); t.texture.anisotropy = 4; return t; };
  const targets = [rt(), rt()];
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-w / 2, w / 2, y0 + h, y0, 0.01, w * 4 + 10);
  const mats: THREE.Material[] = [], meshes: { mesh: THREE.Mesh; pair: THREE.ShaderMaterial[] }[] = [];
  for (const p of src.lods[0]) {
    const m = p.material as THREE.MeshStandardMaterial, white = new THREE.Vector3(1, 1, 1);
    const pair = [0, 1].map((mode) => { const s = new THREE.ShaderMaterial({ side: THREE.DoubleSide, defines: { ...(p.geometry.attributes.color ? { VCOL: 1 } : {}), ...(m.map ? { MAP: 1 } : {}) }, uniforms: { map: { value: m.map }, col: { value: m.color ? new THREE.Vector3(m.color.r, m.color.g, m.color.b) : white }, cut: { value: m.alphaTest * 0.8 }, uvm: { value: m.map?.matrix ?? new THREE.Matrix3() } },
      vertexShader: `varying vec2 vU; varying vec3 vN; varying vec3 vC; uniform mat3 uvm;
        #ifdef VCOL
        attribute vec3 color;
        #endif
        void main(){ vU=(uvm*vec3(uv,1.0)).xy; vN=normal; vC=vec3(1.0);
        #ifdef VCOL
        vC=color;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying vec2 vU; varying vec3 vN; varying vec3 vC; uniform sampler2D map; uniform vec3 col; uniform float cut; void main(){ vec4 t=vec4(1.0);
        #ifdef MAP
        t=texture2D(map,vU);
        #endif
        if(t.a<cut) discard; ${mode === 0 ? 'gl_FragColor=vec4(sqrt(t.rgb*col*vC),1.0);' : 'gl_FragColor=vec4(normalize(vN)*0.5+0.5,1.0);'} }` }); mats.push(s); return s; });
    m.map?.updateMatrix(); const mesh = new THREE.Mesh(p.geometry, pair[0]); mesh.frustumCulled = false; scene.add(mesh); meshes.push({ mesh, pair });
  }
  // average colour so that mip levels do not darken towards the outline
  const oldTarget = renderer.getRenderTarget(), oldTone = renderer.toneMapping, oldClear = renderer.getClearColor(new THREE.Color()).clone(), oldAlpha = renderer.getClearAlpha(), auto = renderer.autoClear, shadow = renderer.shadowMap.autoUpdate;
  renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; renderer.shadowMap.autoUpdate = false;
  for (let mode = 0; mode < 2; mode++) {
    for (const x of meshes) x.mesh.material = x.pair[mode];
    renderer.setRenderTarget(targets[mode]); renderer.setClearColor(mode === 0 ? new THREE.Color(0.3, 0.33, 0.2) : new THREE.Color(0.5, 0.75, 0.5), 0); renderer.clear();
    for (let v = 0; v < VIEWS; v++) {
      const a = (v / VIEWS) * Math.PI * 2; cam.position.set(Math.sin(a) * (w * 2 + 2), 0, Math.cos(a) * (w * 2 + 2)); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
      targets[mode].viewport.set(v * tw, 0, tw, th); targets[mode].scissor.set(v * tw, 0, tw, th); targets[mode].scissorTest = true; renderer.setRenderTarget(targets[mode]); renderer.render(scene, cam);
    }
  }
  renderer.setRenderTarget(oldTarget); renderer.toneMapping = oldTone; renderer.setClearColor(oldClear, oldAlpha); renderer.autoClear = auto; renderer.shadowMap.autoUpdate = shadow;
  for (const m of mats) m.dispose();
  const geometry = new THREE.PlaneGeometry(1, 1); geometry.translate(0, 0.5, 0);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide }); material.name = `impostor:${src.key}`;
  patchSurface(material, {
    macro: 0, key: 'impostor', uniforms: { iA: { value: targets[0].texture }, iN: { value: targets[1].texture }, iBox: { value: new THREE.Vector3(w, h, y0) } },
    vertexPars: 'uniform vec3 iBox; varying vec2 vIU; varying vec2 vIY;',
    vertexBegin: /* glsl */ `
      #ifdef USE_INSTANCING
      { mat3 im=mat3(instanceMatrix); float s=length(im[0]); mat3 R=im/s; vec3 c=(modelMatrix*vec4(instanceMatrix[3].xyz,1.0)).xyz; vec3 tc=cameraPosition-c; tc.y=0.0; tc=normalize(tc+vec3(1e-4,0.0,0.0));
        vec3 rt=vec3(tc.z,0.0,-tc.x); vec3 off=rt*position.x*iBox.x+vec3(0.0,position.y*iBox.y+iBox.z,0.0); transformed=transpose(R)*off;
        vec3 l=transpose(R)*tc; float a=atan(l.x,l.z)/6.2831853; float f=mod(floor(a*${VIEWS}.0+0.5)+${VIEWS}.0,${VIEWS}.0); vIU=vec2((f+0.5+position.x*0.98)/${VIEWS}.0,position.y);
        vIY=normalize(vec2(R[0].x,R[0].z)); objectNormal=transpose(R)*vec3(0.0,1.0,0.0); }
      #endif`,
    fragmentPars: 'uniform sampler2D iA,iN; varying vec2 vIU; varying vec2 vIY; vec3 kIN;',
    fragment: /* glsl */ `{ vec4 t=texture2D(iA,vIU); if(t.a<0.36) discard; t.rgb/=t.a; diffuseColor.rgb=t.rgb*t.rgb; vec4 nt=texture2D(iN,vIU); vec3 n=normalize(nt.xyz/max(nt.a,0.2)*2.0-1.0); kIN=vec3(n.x*vIY.x-n.z*vIY.y,n.y,n.x*vIY.y+n.z*vIY.x); kN=kIN*vec3(1.0,0.74,1.0); kN.y+=0.45*(kFbm(kPos.xz*0.9+vIU*vec2(90.0,24.0))-0.47); }`,
    normalCode: 'normal=normalize((viewMatrix*vec4(kIN,0.0)).xyz);',
    lightCode: `
#if NUM_DIR_LIGHTS > 0
{ float bk=max(dot(geometryViewDir,-directLight.direction),0.0); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.15,1.12,0.55)*RECIPROCAL_PI*clamp(0.45-dot(normal,directLight.direction)*0.6,0.0,1.0)*(0.28+0.9*bk*bk*bk); }
#endif
reflectedLight.directSpecular*=0.2; reflectedLight.indirectSpecular*=0.1;`,
  });
  return { geometry, material };
}
