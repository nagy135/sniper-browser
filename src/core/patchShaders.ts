/**
 * Global shader patches. Must be imported before any material is created.
 *  1. Exponential height fog with sun in-scatter replaces the stock fog.
 *  2. The two sun shadow maps (tight "focus" map + whole-scene static map) are merged into one sun light.
 */
import * as THREE from 'three';

/** Shared by reference with every material (typed arrays are not cloned by UniformsUtils). */
export const fogUniforms = {
  /** falloff, base height, sun lobe power, enabled */
  fogParams: { value: new Float32Array([0.02, 0, 8, 0]) },
  /** direction towards the sun */
  fogSunDir: { value: new Float32Array([0, 1, 0]) },
  fogSunColor: { value: new Float32Array([1, 1, 1]) },
};

let patched = false;

export function patchShaders(): void {
  if (patched) return;
  patched = true;
  const chunk = THREE.ShaderChunk as unknown as Record<string, string>;

  chunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorld;
#endif
`;
  chunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorld = mvPosition.xyz * mat3( viewMatrix );
#endif
`;
  chunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  uniform vec4 fogParams;
  uniform vec3 fogSunDir;
  uniform vec3 fogSunColor;
  vec4 heightFog( vec3 toPoint ) {
    float dist = length( toPoint );
    vec3 dir = toPoint / max( dist, 1e-4 );
    #ifdef FOG_EXP2
      float k = max( fogParams.x, 1e-5 );
      float h0 = max( cameraPosition.y - fogParams.y, -20.0 );
      float s = k * dir.y;
      float path = abs( s * dist ) < 1e-3 ? dist : ( 1.0 - exp( - s * dist ) ) / s;
      float od = fogDensity * exp( - k * h0 ) * path;
      float amount = 1.0 - exp( - max( od, 0.0 ) );
    #else
      float amount = smoothstep( fogNear, fogFar, dist );
    #endif
    float lobe = pow( max( dot( dir, fogSunDir ), 0.0 ), max( fogParams.z, 1.0 ) ) * fogParams.w;
    return vec4( mix( fogColor, fogSunColor, clamp( lobe, 0.0, 1.0 ) ), amount );
  }
#endif
`;
  chunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  vec4 heightFogResult = heightFog( vFogWorld );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, heightFogResult.rgb, heightFogResult.a );
#endif
`;

  const extend = (uniforms: Record<string, THREE.IUniform>) => Object.assign(uniforms, fogUniforms);
  extend(THREE.UniformsLib.fog as unknown as Record<string, THREE.IUniform>);
  for (const lib of Object.values(THREE.ShaderLib) as { uniforms: Record<string, THREE.IUniform> }[]) {
    if (lib.uniforms.fogColor) extend(lib.uniforms);
  }

  // Sun: directional light 0 owns the focus shadow map, light 1 (zero intensity) carries the static scene map.
  const start = chunk.lights_fragment_begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  if (start < 0) throw new Error('three.js directional light chunk changed');
  const stock = chunk.lights_fragment_begin.slice(start);
  const end = stock.indexOf('#pragma unroll_loop_end');
  const close = stock.indexOf('#endif', end) + '#endif'.length;
  const section = stock.slice(0, close);
  const merged = /* glsl */ `
#if ( NUM_DIR_LIGHTS == 2 ) && ( NUM_DIR_LIGHT_SHADOWS == 2 ) && defined( RE_Direct ) && defined( USE_SHADOWMAP )
  {
    getDirectionalLightInfo( directionalLights[ 0 ], directLight );
    if ( directLight.visible && receiveShadow ) {
      vec3 fc = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
      vec2 fe = abs( fc.xy * 2.0 - 1.0 );
      float edge = max( fe.x, fe.y );
      float focusWeight = ( fc.z > 0.0 && fc.z < 1.0 ) ? 1.0 - smoothstep( 0.82, 0.97, edge ) : 0.0;
      float sunShadow = 1.0;
      if ( focusWeight < 1.0 ) {
        sunShadow = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
      }
      if ( focusWeight > 0.0 ) {
        float near = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
        sunShadow = mix( sunShadow, near, focusWeight );
      }
      directLight.color *= sunShadow;
    }
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
#else
${section}
#endif
`;
  chunk.lights_fragment_begin = chunk.lights_fragment_begin.slice(0, start) + merged + stock.slice(close);
}

patchShaders();
