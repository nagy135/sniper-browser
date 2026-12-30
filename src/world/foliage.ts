/** Shared shader options for leaves, needles and twigs. */
import type { SurfaceOptions } from './materials';

/** Wind sway, leaf flutter, soft crown normals and light shining through leaves. `height` = metres over which the sway builds up. */
export function foliageOptions(height: number, leaves = true, extra: SurfaceOptions = {}): SurfaceOptions {
  return {
    macro: 0, key: `foliage${leaves ? 1 : 0}`, uniforms: { fH: { value: height } }, vertexPars: 'uniform float fH; varying float vFTint;',
    vertexBegin: /* glsl */ `{ vec3 wl=kitWind; vec2 ip=vec2(0.0);
      #ifdef USE_INSTANCING
        mat3 im=mat3(instanceMatrix); wl=transpose(im)*kitWind/max(dot(im[0],im[0]),1e-4); ip=instanceMatrix[3].xz;
      #endif
      vFTint=fract(sin(dot(ip,vec2(12.9898,78.233)))*43758.5453);
      float sp=length(kitWind), ph=ip.x*0.13+ip.y*0.17; float b=pow(clamp(transformed.y/fH,0.0,1.5),1.7);
      float g=0.55+0.45*sin(kitTime*(0.9+vFTint*0.5)-ph*1.7)+0.18*sin(kitTime*2.3+ph*5.0);
      transformed+=wl*b*g*0.0045*fH*min(1.0,6.0/max(sp,0.1)); transformed.y-=b*g*sp*0.0006*fH;
      ${leaves ? 'float fl=sin(kitTime*(5.0+vFTint*2.0)+dot(position,vec3(2.1,3.7,2.9)))*sin(kitTime*3.1+position.y*2.0+position.x*3.0); transformed+=normal*fl*0.006*min(sp,9.0)*clamp(length(position.xz),0.1,1.5);' : ''} }`,
    fragmentPars: 'varying float vFTint;',
    fragment: leaves ? 'kN=normalize(kNor)*vec3(1.0,0.74,1.0); kN.y+=0.45*(kFbm(kPos.xz*1.7+kPos.y*1.1)-0.47); diffuseColor.rgb*=mix(vec3(0.80,0.86,0.82),vec3(1.16,1.08,0.92),vFTint)*(0.86+0.28*kFbm(kPos.xy*0.7+kPos.z*0.5));' : '',
    normalCode: leaves ? 'normal=normalize(mix(normalize(vNormal),normal*(gl_FrontFacing?1.0:-1.0),0.3));' : '',
    lightCode: leaves ? /* glsl */ `
      #if NUM_DIR_LIGHTS > 0
      { float bk=max(dot(geometryViewDir,-directLight.direction),0.0); float wrap=clamp(0.45-dot(normal,directLight.direction)*0.6,0.0,1.0);
        reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.15,1.12,0.55)*RECIPROCAL_PI*wrap*(0.28+0.9*bk*bk*bk); }
      #endif
      reflectedLight.directSpecular*=0.25; reflectedLight.indirectSpecular*=0.12;` : '',
    ...extra,
  };
}

