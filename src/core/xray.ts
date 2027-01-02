/**
 * The look inside the body in the replay. The moment the round touches the target, time stops: clothes and skin turn to glass
 * from the point of contact outwards, and the round crosses the organs. What it meets is pushed aside, torn and bleeds.
 */
import * as THREE from 'three';
import { across, crossing, KINDS, type Anatomy, type Kind, type Part, type Pierced } from '../actors/anatomy';
import { SEE_THROUGH } from '../actors/wounds';
import { clamp, smooth } from './math';
import type { ActorHit } from './types';

type Vec = THREE.Vector3;
const V = (x = 0, y = 0, z = 0): Vec => new THREE.Vector3(x, y, z);

/** Drawn after everything else in the world, in this order */
const ORDER = 1000;
/** Steps in the table of when the round passes a place */
const STEPS = 32;
const BITS = 620;
/** How far the glass reaches when it is open, metres */
const REACH = 2.6;

/** Seconds: the camera swings round, the round crosses the body, the wound is there to see, the body closes */
export const SCAN = { open: 0.62, crossing: [0.75, 1.75], look: 1.55, close: 0.42 } as const;

/** What matters most is named first when there is not room for all */
const RANK: [RegExp, number][] = [[/^(heart|brain|brainstem|cerebellum)/, 9], [/^(aorta|cord|vena_cava)/, 8], [/^(pulmonary|great_arteries|liver)/, 7], [/^(lung|kidney|spleen|trachea|larynx|[ctl]\d)/, 6],
  [/^(stomach|bowel|colon|bladder|pancreas|eye|femoral|brachial)/, 5], [/./, 4]];
const rank = (p: Pierced): number => RANK.find(([r]) => r.test(p.part.name))![1];

export interface Found { label: string; /** In the world, on the path */ at: Vec; /** Scan clock at which the round gets there */ when: number }

/** The parts worth naming, in the order the round meets them: up to four organs, or an organ and the bone around it. */
export function named(pierced: Pierced[]): Pierced[] {
  const unique = pierced.filter((p, i) => pierced.findIndex((o) => o.part.label === p.part.label) === i);
  const has = (kind: Kind) => unique.some((p) => p.part.kind === kind), hard = (p: Pierced) => /bone|cartilage/.test(p.part.kind) && !/^[ctl]\d/.test(p.part.name);
  const soft = unique.filter((p) => !hard(p) && !(has('lung') && p.part.name === 'bronchi') && !(has('brain') && p.part.name === 'great_arteries')).sort((a, b) => rank(b) - rank(a)).slice(0, 4);
  const bones = unique.filter(hard).slice(0, Math.max(0, 2 - soft.length));
  return [...soft, ...bones].sort((a, b) => a.from - b.from);
}

/** When the round is where: it leans on the skin, crosses at a walking pace and is gone */
export class Passage {
  readonly crossing: number;
  readonly total: number;
  private readonly speed: number;
  constructor(readonly from: number, readonly to: number) {
    this.crossing = clamp((to - from) * 5.4, SCAN.crossing[0], SCAN.crossing[1]);
    this.speed = (to - from) / this.crossing;
    this.total = SCAN.open + this.crossing + SCAN.look + SCAN.close;
  }
  at(t: number): number {
    const on = t - SCAN.open;
    if (on < 0) return this.from - 0.004 * (1 - t / SCAN.open);
    const past = on - this.crossing;
    return past < 0 ? this.from + on * this.speed : this.to + past * this.speed + 2.4 * past * past;
  }
  when(s: number): number {
    if (s <= this.to) return SCAN.open + Math.max(0, s - this.from) / this.speed;
    const b = this.speed;
    return SCAN.open + this.crossing + (-b + Math.sqrt(b * b + 9.6 * (s - this.to))) / 4.8;
  }
}

const COMMON = /* glsl */ `
  uniform vec3 uDir; uniform float uTime; uniform vec2 uBody; uniform float uRound; uniform float uPass[ ${STEPS} ]; uniform float uWave; uniform float uLight;
  float h13( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
  float n3( vec3 p ) {
    vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( mix( h13( i ), h13( i + vec3( 1, 0, 0 ) ), f.x ), mix( h13( i + vec3( 0, 1, 0 ) ), h13( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( h13( i + vec3( 0, 0, 1 ) ), h13( i + vec3( 1, 0, 1 ) ), f.x ), mix( h13( i + vec3( 0, 1, 1 ) ), h13( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
  }
  // Seconds since the round passed this place on its path
  float since( float s ) {
    float k = clamp( ( s - uBody.x ) / ( uBody.y - uBody.x ), 0.0, 1.0 ) * ${(STEPS - 1).toFixed(1)}; int i = int( min( k, ${(STEPS - 2).toFixed(1)} ) );
    return uTime - mix( uPass[ i ], uPass[ i + 1 ], k - float( i ) );
  }`;
/** A small studio around the camera, so that the inside reads the same by day and by night */
const STUDIO = /* glsl */ `
  float shine( vec3 n, vec3 v, vec3 l, float a ) {
    vec3 h = normalize( l + v ); float nh = max( dot( n, h ), 0.0 ), d = nh * nh * ( a * a - 1.0 ) + 1.0, nl = max( dot( n, l ), 0.0 );
    return a * a / ( 3.1416 * d * d ) * nl / ( 4.0 * mix( nl, 1.0, 0.3 ) * mix( max( dot( n, v ), 0.0 ), 1.0, 0.3 ) + 0.02 );
  }
  vec3 studio( vec3 albedo, vec3 n, vec3 v, float rough, float gloss, float open, float soft ) {
    vec3 key = normalize( vec3( -0.48, 0.72, 0.52 ) ), fill = normalize( vec3( 0.85, 0.05, 0.45 ) ), rim = normalize( vec3( 0.55, 0.45, -0.72 ) );
    float k = max( ( dot( n, key ) + soft ) / ( 1.0 + soft ), 0.0 ), f = max( ( dot( n, fill ) + soft ) / ( 1.0 + soft ), 0.0 ), r = max( dot( n, rim ), 0.0 );
    vec3 light = vec3( 1.0, 0.95, 0.88 ) * 1.9 * k * mix( 0.45, 1.0, open ) + vec3( 0.55, 0.7, 0.9 ) * 0.5 * f + vec3( 0.6, 0.78, 1.0 ) * 1.2 * r;
    light += mix( vec3( 0.08, 0.06, 0.06 ), vec3( 0.17, 0.19, 0.23 ), n.y * 0.5 + 0.5 );
    albedo = pow( albedo, vec3( 1.22 ) ); // the grade lifts the shadows
    vec3 c = albedo * light * mix( vec3( 1.0 ), mix( albedo * 0.9 + 0.1, vec3( 1.0 ), open ), 0.85 ) * mix( 0.5, 1.0, open );
    float a = rough * rough, edge = pow( 1.0 - max( dot( n, v ), 0.0 ), 5.0 );
    return c + gloss * open * ( vec3( 1.0, 0.96, 0.9 ) * 1.5 * shine( n, v, key, a ) + vec3( 0.7, 0.85, 1.0 ) * ( 0.8 * shine( n, v, rim, a ) + 0.3 * shine( n, v, fill, a ) + 0.25 * edge ) );
  }`;

/** How far each tissue is pushed aside (metres), how wide it stays torn, roughness and wetness */
const TISSUE: Record<Kind, [give: number, tear: number, rough: number, gloss: number]> = {
  bone: [0, 0.009, 0.5, 0.3], cartilage: [0.006, 0.008, 0.4, 0.4], brain: [0.036, 0.013, 0.42, 0.5], organ: [0.042, 0.012, 0.4, 0.55], heart: [0.044, 0.018, 0.36, 0.7],
  lung: [0.03, 0.013, 0.55, 0.22], liver: [0.046, 0.019, 0.33, 0.7], bowel: [0.042, 0.011, 0.36, 0.6], artery: [0.026, 0.005, 0.36, 0.6], vein: [0.026, 0.005, 0.38, 0.5], airway: [0.018, 0.006, 0.5, 0.35], nerve: [0.01, 0.004, 0.5, 0.3],
};

const ORGAN_VERTEX = /* glsl */ `
  attribute vec4 color; attribute vec4 aInfo;
  varying vec4 vColor; varying vec4 vInfo; varying vec3 vSeat, vAt, vN, vView;
  uniform float uGive[ 12 ]; uniform vec4 uBeat;
  ${COMMON}
  float push( float age ) { return age <= 0.0 ? 0.0 : ( 1.0 - exp( - age / 0.09 ) ) * ( 0.3 + 0.7 * exp( - age * age / 0.3 ) + 0.1 * sin( age * 15.0 ) * exp( - age * 2.6 ) ); }
  void main() {
    vSeat = position; vInfo = aInfo; vColor = color;
    int kind = int( aInfo.x * 255.0 + 0.5 );
    vec3 p = position, n = normal;
    if ( kind == 4 ) { vec3 q = p - uBeat.xyz; p = uBeat.xyz + q * ( 1.0 - 0.055 * uBeat.w * smoothstep( 0.06, 0.0, abs( q.y + 0.03 ) ) ); }
    float s = dot( p, uDir ); vec3 aside = p - uDir * s; float r = max( length( aside ), 1e-5 );
    float window = smoothstep( uBody.x - 0.01, uBody.x + 0.045, s ) * smoothstep( uBody.y + 0.01, uBody.y - 0.03, s );
    float R = uGive[ kind ] * push( since( s ) ) * window * ( 0.75 + 0.5 * n3( vec3( s * 24.0, aside / r * 1.6 ) ) ) * ( aInfo.y > 0.5 ? 1.0 : 0.8 );
    float wide = sqrt( r * r + R * R * exp( - r / 0.09 ) );
    p += aside / r * ( wide - r );
    float g = clamp( r / wide, 0.25, 1.0 ), nr = dot( n, aside / r );
    n = normalize( ( n - aside / r * nr ) * g + aside / r * nr / g );
    vAt = p; vN = normalize( mat3( viewMatrix ) * n );
    vec4 view = viewMatrix * vec4( p + modelMatrix[ 3 ].xyz, 1.0 );
    vView = view.xyz; gl_Position = projectionMatrix * view;
  }`;

const ORGAN_FRAGMENT = /* glsl */ `
  varying vec4 vColor; varying vec4 vInfo; varying vec3 vSeat, vAt, vN, vView;
  uniform float uTear[ 12 ]; uniform vec2 uWet[ 12 ]; uniform vec3 uAside; uniform float uFocus, uSolid, uClear;
  ${COMMON}${STUDIO}
  void main() {
    float d = length( vAt ) + 0.05 * ( n3( vAt * 22.0 ) - 0.5 );
    if ( d > uWave ) discard;
    // The arms hang in front of the chest: only their bones stay, as a hint
    int kind = int( vInfo.x * 255.0 + 0.5 ); bool hard = kind < 2; if ( vInfo.z < 0.5 && ( ! hard || uSolid > 0.5 ) ) discard; float hit = step( 0.5, vInfo.y );
    float s = dot( vSeat, uDir ); vec3 aside = vSeat - uDir * s; float r = length( aside ), age = since( s ), torn = 1.0;
    // Whatever stands between the camera and the path, and was not hit itself, makes way
    float window = 0.0;
    if ( hit < 0.5 || ( kind == 5 && vInfo.w < 0.2 ) ) {
      float front = dot( aside, uAside ), off = length( aside - uAside * front );
      window = uClear * uFocus * smoothstep( 0.004, 0.014, front ) * smoothstep( 0.064, 0.05, off + 0.012 * n3( vSeat * 30.0 ) ) * smoothstep( uBody.x, uBody.x + 0.03, s ) * smoothstep( uBody.y, uBody.y - 0.03, s );
      if ( ! hard && window > 0.5 + 0.4 * ( n3( vSeat * 70.0 ) - 0.5 ) ) discard;
      if ( hard && uSolid > 0.5 && window > 0.3 ) discard;
    }
    float grain = n3( vSeat * 60.0 ), fine = n3( vSeat * 210.0 );
    if ( hit > 0.5 && age > 0.0 ) {
      // A ragged hole where the round went through, and a tear along its path on the side that faces the camera
      float open = 1.0 - exp( - age / 0.09 ), edge = 0.5 + 0.75 * n3( vSeat * 95.0 ) + 0.35 * n3( vSeat * 260.0 );
      float deep = smoothstep( uBody.x, uBody.y, s );
      float hole = uTear[ kind ] * open * edge * mix( 0.8, hard ? 1.5 : 1.25, deep );
      float gap = r - hole;
      if ( ! hard ) {
        vec3 across = cross( uDir, uAside );
        float front = dot( aside, uAside ), off = abs( dot( aside, across ) + 0.012 * ( n3( vec3( s * 42.0, 3.0, 1.0 ) ) - 0.5 ) );
        float slit = uTear[ kind ] * open * 0.95 * edge * ( 0.55 + 0.9 * n3( vec3( s * 30.0, 7.0, 2.0 ) ) );
        if ( front > 0.0 ) gap = min( gap, off - slit );
      }
      if ( gap < 0.0 ) discard;
      torn = smoothstep( 0.0, hard ? 0.006 : 0.011, gap );
    }
    vec3 v = normalize( - vView ), n = normalize( vN ); bool inner = ! gl_FrontFacing; if ( inner ) n = - n;
    vec3 albedo = vColor.rgb; float open = vColor.a, rough = uWet[ kind ].x, gloss = uWet[ kind ].y;
    albedo *= 0.8 + 0.4 * grain * 0.6 + 0.16 * fine;
    if ( kind == 5 ) albedo = mix( albedo, albedo * vec3( 0.62, 0.5, 0.55 ), smoothstep( 0.55, 0.8, n3( vSeat * 130.0 ) ) * 0.6 );
    if ( kind == 2 || kind == 7 || kind == 3 ) { float vein = abs( n3( vSeat * 48.0 ) - 0.5 ); albedo = mix( albedo, vec3( 0.32, 0.035, 0.03 ), smoothstep( 0.035, 0.0, vein ) * 0.5 ); }
    float blood = hit * ( 1.0 - torn );
    if ( hit > 0.5 && age > 0.0 ) {
      if ( hard ) {
        // Cracks run out from the hole
        float ring = atan( dot( aside, uAside ), dot( aside, cross( uDir, uAside ) ) ), crack = abs( fract( ring * 1.9 + 1.7 * n3( vSeat * 55.0 ) ) - 0.5 );
        float reach = smoothstep( 0.05, 0.008, r ) * ( 1.0 - exp( - age / 0.05 ) );
        albedo *= 1.0 - 0.8 * smoothstep( 0.07, 0.015, crack ) * reach;
        blood = max( blood, 0.55 * smoothstep( 0.03, 0.006, r + 0.02 * grain ) );
      } else blood = max( blood, ( 1.0 - exp( - age / 0.35 ) ) * smoothstep( 0.045, 0.01, r + 0.035 * ( grain - 0.4 ) ) * 0.8 );
    }
    if ( inner ) { albedo = mix( vec3( 0.2, 0.012, 0.01 ), vec3( 0.36, 0.055, 0.04 ), smoothstep( 0.45, 0.75, grain ) ); open = 0.45; gloss = 1.0; rough = 0.25; if ( hard ) albedo = vec3( 0.34, 0.16, 0.1 ); }
    albedo = mix( albedo, mix( vec3( 0.25, 0.006, 0.005 ), vec3( 0.42, 0.03, 0.02 ), fine ), clamp( blood, 0.0, 1.0 ) * ( inner ? 0.3 : 1.0 ) );
    gloss = mix( gloss, 1.2, blood ); rough = mix( rough, 0.2, blood );
    // Fine relief keeps large organs from looking like plastic
    float bump = ( hard ? 0.0005 : kind == 5 || kind == 6 ? 0.00025 : 0.0006 ) * ( n3( vSeat * 150.0 ) + 0.5 * n3( vSeat * 340.0 ) + blood * n3( vSeat * 90.0 ) );
    vec3 sx = dFdx( vView ), sy = dFdy( vView ), r1 = cross( sy, n ), r2 = cross( n, sx ); float det = dot( sx, r1 );
    n = normalize( abs( det ) * n - sign( det ) * ( dFdx( bump ) * r1 + dFdy( bump ) * r2 ) );
    vec3 c = studio( albedo, n, v, rough, gloss, open, hard ? 0.1 : 0.35 );
    c = mix( c, mix( vec3( dot( c, vec3( 0.3, 0.5, 0.2 ) ) ), c, 0.6 ) * 0.36, uFocus * ( 1.0 - hit ) * ( hard ? 0.75 : 1.0 ) );
    float facing = abs( dot( normalize( vN ), v ) ), alpha = 1.0;
    if ( hard ) alpha = mix( mix( 0.85, 0.16, pow( facing, 1.3 ) ), 0.97, vInfo.w );
    else if ( kind == 5 ) alpha = mix( mix( 0.6, 0.07, pow( facing, 0.8 ) ), 0.92, vInfo.w );
    alpha = mix( alpha, 1.0, blood * ( hard ? 0.8 : 0.6 ) ) * vInfo.z;
    c += vec3( 0.5, 0.07, 0.03 ) * hit * ( age > 0.0 ? exp( - age * 2.2 ) : 0.0 ) * ( 0.25 + 0.75 * pow( 1.0 - facing, 2.0 ) ) * ( hard ? 0.3 : 1.0 );
    alpha *= 1.0 - 0.88 * window;
    c += vec3( 0.35, 0.75, 1.0 ) * smoothstep( 0.05, 0.0, uWave - d );
    gl_FragColor = vec4( c * uLight, alpha );
  }`;

const SHELL_VERTEX = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  varying vec3 vAt, vN, vView; varying vec2 vUvs; uniform vec3 uOrigin;
  void main() {
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 world = modelMatrix * vec4( transformed, 1.0 ), view = viewMatrix * world;
    vUvs = uv; vAt = world.xyz - uOrigin; vView = view.xyz; vN = normalize( mat3( viewMatrix ) * mat3( modelMatrix ) * objectNormal );
    gl_Position = projectionMatrix * view;
  }`;
const SHELL_FRAGMENT = /* glsl */ `
  varying vec3 vAt, vN, vView; varying vec2 vUvs; uniform sampler2D uMap;
  ${COMMON}
  void main() {
    float d = length( vAt ) + 0.05 * ( n3( vAt * 22.0 ) - 0.5 );
    if ( d > uWave ) discard;
    vec3 n = normalize( vN ), v = normalize( - vView ); vec4 cloth = texture2D( uMap, vUvs );
    if ( cloth.a < 0.4 ) discard;
    float edge = pow( 1.0 - clamp( dot( n, v ), 0.0, 1.0 ), 2.3 ), glint = pow( max( dot( n, normalize( vec3( -0.48, 0.72, 0.9 ) ) ), 0.0 ), 24.0 );
    vec3 c = mix( vec3( 0.45, 0.66, 0.8 ), cloth.rgb * 1.5, 0.3 ) * ( 0.35 + 0.9 * edge ) + vec3( 0.8, 0.92, 1.0 ) * glint * 0.3;
    float alpha = 0.012 + 0.34 * edge + 0.1 * glint;
    // Cloth and skin shiver where the round goes in and out
    float s = dot( vAt, uDir ), r = length( vAt - uDir * s ), age = since( s );
    float ring = age > 0.0 ? exp( - age * 2.6 ) * exp( - r * 9.0 ) * max( sin( r * 95.0 - age * 15.0 ), 0.0 ) * smoothstep( age * 0.35 + 0.02, age * 0.35 - 0.03, r ) : 0.0;
    c += vec3( 0.6, 0.85, 1.0 ) * ring; alpha += 0.5 * ring;
    float hole = age > 0.0 ? smoothstep( 0.017, 0.009, r + 0.008 * n3( vAt * 160.0 ) ) : 0.0;
    c = mix( c, vec3( 0.34, 0.015, 0.01 ), hole ); alpha = max( alpha, hole * 0.85 );
    float front = smoothstep( 0.045, 0.0, uWave - d ) * mix( 0.3, 1.0, smoothstep( 0.1, 0.7, uWave ) ); c += vec3( 0.45, 0.85, 1.0 ) * front * 1.4; alpha = max( alpha, front * 0.9 );
    gl_FragColor = vec4( c * uLight, clamp( alpha, 0.0, 1.0 ) );
  }`;

const BITS_VERTEX = /* glsl */ `
  attribute vec4 aBorn; attribute vec3 aMove; attribute vec3 aTint;
  varying vec3 vN, vView, vTint; varying float vHard;
  ${COMMON}
  mat3 turn( vec3 a, float t ) { float c = cos( t ), s = sin( t ); vec3 k = a * ( 1.0 - c ); return mat3( k.x * a.x + c, k.x * a.y + s * a.z, k.x * a.z - s * a.y, k.y * a.x - s * a.z, k.y * a.y + c, k.y * a.z + s * a.x, k.z * a.x + s * a.y, k.z * a.y - s * a.x, k.z * a.z + c ); }
  void main() {
    // x = place on the path, y = size, z = seed, w = 1 for bone
    float age = since( aBorn.x ), drag = mix( 5.5, 4.0, aBorn.w ), gone = max( age, 0.0 ), run = ( 1.0 - exp( - drag * gone ) ) / drag;
    vec3 speed = aMove * exp( - drag * gone ), at = uDir * aBorn.x + aMove * run; at.y -= 0.035 * gone * gone;
    vec3 p = position;
    if ( aBorn.w > 0.5 ) p *= ( 0.35 + 1.1 * n3( position * 1.9 + aBorn.z * 11.0 ) ) * vec3( 1.5, 0.4 + 0.6 * fract( aBorn.z * 7.3 ), 0.22 + 0.25 * fract( aBorn.z * 3.1 ) );
    else { float l = length( speed ); vec3 t = l > 1e-4 ? speed / l : vec3( 0, 1, 0 ); p += t * dot( p, t ) * min( l * 2.2, 2.4 ); p *= 0.75 + 0.5 * n3( position * 2.0 + aBorn.z * 9.0 ); }
    mat3 spin = aBorn.w > 0.5 ? turn( normalize( vec3( sin( aBorn.z * 5.0 ), cos( aBorn.z * 9.0 ), sin( aBorn.z * 13.0 ) ) ), aBorn.z * 6.0 + run * 30.0 ) : mat3( 1.0 );
    float size = age <= 0.0 ? 0.0 : aBorn.y * smoothstep( 0.0, 0.06, age );
    vec4 view = viewMatrix * vec4( at + spin * p * size + modelMatrix[ 3 ].xyz, 1.0 );
    vN = mat3( viewMatrix ) * spin * normal; vView = view.xyz; vTint = aTint; vHard = aBorn.w; gl_Position = projectionMatrix * view;
  }`;
const BITS_FRAGMENT = /* glsl */ `
  varying vec3 vN, vView, vTint; varying float vHard;
  ${COMMON}${STUDIO}
  void main() {
    vec3 v = normalize( - vView ), n = normalize( vHard > 0.5 ? cross( dFdx( vView ), dFdy( vView ) ) : vN );
    gl_FragColor = vec4( studio( vTint, n, v, vHard > 0.5 ? 0.55 : 0.42, vHard > 0.5 ? 0.2 : 0.14, 1.0, 0.3 ) * uLight, smoothstep( uWave, uWave - 0.1, 0.35 ) );
  }`;
const TRAIL_VERTEX = /* glsl */ `varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * viewMatrix * vec4( position + modelMatrix[ 3 ].xyz, 1.0 ); }`;
const TRAIL_FRAGMENT = /* glsl */ `
  varying vec3 vAt; ${COMMON}
  void main() {
    float s = dot( vAt, uDir ), age = since( s ); if ( s > uRound - 0.04 || s < uBody.x - 0.001 ) discard;
    float a = 0.1 + 0.9 * exp( - age * 3.5 );
    gl_FragColor = vec4( mix( vec3( 0.5, 0.05, 0.03 ), vec3( 1.0, 0.72, 0.42 ), exp( - age * 7.0 ) ) * uLight, a * 0.75 );
  }`;

/** One for the whole game. `begin` is given a body at the moment of contact and the line of the round; everything else is pictures. */
export class XRay {
  readonly root = new THREE.Group();
  passage: Passage | null = null;
  found: Found[] = [];
  readonly origin = V();
  readonly dir = V(0, 0, -1);
  /** From where the round really touched to the path that is shown */
  private readonly aside = V();
  private readonly geometry: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  private readonly position: THREE.BufferAttribute;
  private readonly normal: THREE.BufferAttribute;
  private readonly info: THREE.BufferAttribute;
  private readonly uniforms = {
    uDir: { value: this.dir }, uTime: { value: 0 }, uBody: { value: new THREE.Vector2(0, 0.3) }, uRound: { value: 0 }, uPass: { value: new Float32Array(STEPS) }, uWave: { value: 0 }, uLight: { value: 1 },
    uGive: { value: KINDS.map((k) => TISSUE[k][0]) }, uTear: { value: KINDS.map((k) => TISSUE[k][1]) }, uWet: { value: KINDS.map((k) => new THREE.Vector2(TISSUE[k][2], TISSUE[k][3])) },
    uAside: { value: V(0, 1, 0) }, uFocus: { value: 0 }, uClear: { value: 1 }, uBeat: { value: new THREE.Vector4() }, uOrigin: { value: this.origin },
  };
  private readonly dark: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly shells = new THREE.Group();
  private readonly bits: THREE.InstancedMesh | THREE.Mesh;
  private readonly trail: THREE.Mesh;
  private readonly round: THREE.Object3D;
  private readonly blank = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  private hidden: THREE.Object3D[] = [];
  private bystanders: THREE.Object3D[] = [];
  private hiding = false;

  constructor(private readonly anatomy: Anatomy, bullet: THREE.Object3D) {
    this.blank.needsUpdate = true;
    this.root.visible = false;
    this.root.name = 'xray';
    const dynamic = (array: Float32Array | Uint8Array, size: number, normalized = false) => { const a = new THREE.BufferAttribute(array, size, normalized); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.position = dynamic(new Float32Array(anatomy.count * 3), 3);
    this.normal = dynamic(new Float32Array(anatomy.count * 3), 3);
    this.info = dynamic(new Uint8Array(anatomy.count * 4), 4, true);
    // Organs are solid; lungs and bones are drawn over them, each as one clear layer
    const group = (test: (k: Kind) => boolean) => {
      const g = new THREE.BufferGeometry(), index: number[] = [];
      for (const p of anatomy.parts) if (test(p.kind)) for (let i = p.from; i < p.to; i++) index.push(anatomy.index[i]);
      g.setAttribute('position', this.position); g.setAttribute('normal', this.normal); g.setAttribute('aInfo', this.info); g.setAttribute('color', anatomy.color);
      g.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
      return g;
    };
    const hard = (k: Kind) => k === 'bone' || k === 'cartilage';
    this.geometry = [group((k) => !hard(k) && k !== 'lung'), group((k) => k === 'lung'), group(hard)];
    const organ = (o: THREE.ShaderMaterialParameters = {}) => new THREE.ShaderMaterial({ uniforms: { ...this.uniforms, uSolid: { value: o.colorWrite === false ? 1 : 0 } }, vertexShader: ORGAN_VERTEX, fragmentShader: ORGAN_FRAGMENT, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, ...o });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, order: number) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.renderOrder = ORDER + order; mesh.frustumCulled = false; mesh.userData.noCollide = true;
      this.root.add(mesh);
      return mesh;
    };
    this.dark = add(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { uDark: { value: 0 } }, vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: 'varying vec2 vAt; uniform float uDark; void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, uDark * mix( 0.972, 0.994, smoothstep( 0.2, 1.2, length( vAt ) ) ) ); }',
      transparent: true, depthTest: false, depthWrite: false,
    }), 0) as typeof this.dark;
    add(this.geometry[0], organ(), 1);
    for (const [g, order] of [[this.geometry[1], 2], [this.geometry[2], 4]] as const) {
      add(g, organ({ colorWrite: false }), order);
      add(g, organ({ depthFunc: THREE.LessEqualDepth, depthWrite: false }), order + 1);
    }
    this.bits = add(this.scatter(), new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: BITS_VERTEX, fragmentShader: BITS_FRAGMENT, transparent: true }), 1);
    this.trail = add(new THREE.CylinderGeometry(0.0011, 0.0011, 1, 6, 1, true), new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: TRAIL_VERTEX, fragmentShader: TRAIL_FRAGMENT, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }), 7);
    this.shells.userData.noCollide = true;
    this.root.add(this.shells);
    // The round again, drawn over the dark. Inside an organ it still shines through.
    this.round = bullet.clone(true);
    this.round.visible = true;
    const solid: THREE.Mesh[] = [];
    this.round.traverse((o) => { if ((o as THREE.Mesh).isMesh) solid.push(o as THREE.Mesh); });
    for (const m of solid) {
      const source = m.material as THREE.Material;
      if (source.transparent) { m.removeFromParent(); continue; }
      const front = source.clone(), ghost = source.clone();
      front.transparent = ghost.transparent = true; ghost.depthTest = ghost.depthWrite = false; ghost.opacity = 0.4;
      m.material = front; m.renderOrder = ORDER + 8; m.frustumCulled = false;
      const through = m.clone(false); through.material = ghost; through.renderOrder = ORDER + 7; m.parent!.add(through);
    }
    this.root.add(this.round);
  }

  /** Chips and drops, thrown out as the round passes the place they come from */
  private scatter(): THREE.InstancedBufferGeometry {
    const ball = new THREE.IcosahedronGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', ball.attributes.position); g.setAttribute('normal', ball.attributes.normal);
    g.setAttribute('aBorn', new THREE.InstancedBufferAttribute(new Float32Array(BITS * 4), 4));
    g.setAttribute('aMove', new THREE.InstancedBufferAttribute(new Float32Array(BITS * 3), 3));
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(BITS * 3), 3));
    g.instanceCount = 0;
    return g;
  }

  /**
   * World matrices must show the body at the moment of contact. `hit` lies on the path, `dir` is where the round goes.
   * Takes a few dozen milliseconds: call it behind a cut.
   */
  begin(target: THREE.Object3D, hit: Pick<ActorHit, 'zone' | 'side'>, at: Vec, dir: Vec, bystanders: THREE.Object3D[], light: number): Passage {
    this.end();
    const meshes: THREE.SkinnedMesh[] = [], worn: THREE.Object3D[] = [];
    target.traverseVisible((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh); else if ((o as THREE.Mesh).isMesh) worn.push(o); });
    meshes.sort((a, b) => Number(/body/.test((b.material as THREE.Material).name)) - Number(/body/.test((a.material as THREE.Material).name)));
    // A skinned mesh keeps its own inverse, which is otherwise renewed only when it is drawn
    for (const m of meshes) m.bindMatrixInverse.copy(m.matrixWorld).invert();
    this.origin.copy(at); this.dir.copy(dir).normalize();
    this.hidden = worn; this.bystanders = bystanders;
    this.uniforms.uLight.value = light;
    const limb = hit.zone === 'arm' || hit.zone === 'leg' ? { arm: /^(upper|fore|hand|finger)/, leg: /^(thigh|calf|foot|toes)/ }[hit.zone] : null, side = `_${hit.side ?? 'L'}`;
    const piece = limb ? (hit.zone === 'arm' ? 0 : 2) + (hit.side === 'R' ? 1 : 0) : -1;
    let { from, to } = this.thickness(meshes, piece);
    const { anatomy } = this, position = this.position.array as Float32Array;
    anatomy.pose(meshes, at, position, this.normal.array as Float32Array);
    // The capsules of the hit test are wider than the body. Lead a round that tears a limb off through its bone, and a round that
    // counts as a hit in the trunk through an organ.
    const ours = (p: Part) => !limb || (limb.test(p.seg) && p.seg.endsWith(side));
    const trunk = hit.zone === 'chest' || hit.zone === 'abdomen' || hit.zone === 'pelvis';
    const shift = trunk ? anatomy.toOrgan(position, this.dir) : limb || !anatomy.trace(position, this.dir, [from - 0.01, to + 0.01], ours).length ? anatomy.toBone(position, this.dir, [from, to], ours) : null;
    this.aside.copy(shift ?? V());
    if (shift) {
      this.origin.add(shift);
      for (let i = 0; i < position.length; i += 3) { position[i] -= shift.x; position[i + 1] -= shift.y; position[i + 2] -= shift.z; }
      ({ from, to } = this.thickness(meshes, piece));
    }
    const passage = this.passage = new Passage(from, to);
    for (let i = 0; i < STEPS; i++) this.uniforms.uPass.value[i] = passage.when(from + ((to - from) * i) / (STEPS - 1));
    this.uniforms.uBody.value.set(from, to);
    this.uniforms.uClear.value = limb ? 0 : 1;
    const pierced = anatomy.trace(position, this.dir, [from - 0.01, to + 0.01], ours);
    const deeper = pierced.some((p) => /heart|aorta|pulmonary|vena_cava|oesophagus|^t\d|cord/.test(p.part.name));
    const struck = new Set(pierced.map((p) => p.part)), info = this.info.array as Uint8Array;
    anatomy.parts.forEach((p) => {
      const outer = /^(upper|fore|hand|finger|thigh|calf|foot|toes)/.test(p.seg), girdle = /^(scapula|clavicle|subclavian)/.test(p.name);
      // Arms and shoulder blades hang in front of the chest
      const ghost = limb || (struck.has(p) && p.seg !== 'head') ? 1 : outer && hit.zone !== 'pelvis' ? 0.22 : girdle ? 0.4 : p.seg === 'head' && p.kind === 'bone' ? 0.55 : 1;
      const k = KINDS.indexOf(p.kind), hitMark = struck.has(p) ? 255 : 0;
      // Lungs and skull stay clear when something in or behind them was hit
      const solid = !struck.has(p) ? 0 : p.kind === 'lung' ? (deeper ? 20 : 150) : p.seg === 'head' && p.kind === 'bone' ? 0 : 235;
      for (let i = p.from; i < p.to; i++) { const v = anatomy.index[i] * 4; info[v] = k; info[v + 1] = hitMark; info[v + 2] = Math.round(ghost * 255); info[v + 3] = solid; }
    });
    this.position.needsUpdate = this.normal.needsUpdate = this.info.needsUpdate = true;
    this.found = named(pierced).map((p) => ({ label: p.part.label, ...this.mark(p, from, to) }));

    const heart = anatomy.parts.find((p) => p.name === 'heart')!, middle = V();
    for (let i = heart.from; i < heart.to; i++) middle.add(new THREE.Vector3().fromArray(position, anatomy.index[i] * 3));
    middle.divideScalar(heart.to - heart.from);
    this.uniforms.uBeat.value.set(middle.x, middle.y, middle.z, 0);
    this.fill(pierced, from, to);

    for (const o of this.root.children) if (o !== this.shells && o !== this.round && o !== this.dark) o.position.copy(this.origin);
    this.trail.scale.set(1, 1, 1);
    const line = this.trail.geometry.attributes.position as THREE.BufferAttribute, { side: a, up: b } = across(this.dir), ring = line.count / 2;
    for (let i = 0; i < line.count; i++) {
      const t = ((i % ring) / (ring - 1)) * Math.PI * 2, s = i < ring ? from : to + 0.25;
      line.setXYZ(i, ...V().addScaledVector(this.dir, s).addScaledVector(a, Math.cos(t) * 0.0011).addScaledVector(b, Math.sin(t) * 0.0011).toArray());
    }
    line.needsUpdate = true;
    for (const m of meshes) if (!/opacity|glasses/.test((m.material as THREE.Material).name)) this.shells.add(this.shell(m));
    return passage;
  }

  /** Where a name points: at the wall of a bone that the round breaks first, else at the middle of the way through */
  private mark(p: Pierced, from: number, to: number): { at: Vec; when: number } {
    const s = clamp(p.part.kind === 'bone' ? p.from + 0.004 : (p.from + p.to) / 2, from, to);
    return { at: this.origin.clone().addScaledVector(this.dir, s), when: this.passage!.when(s) };
  }

  private shell(source: THREE.SkinnedMesh): THREE.Mesh {
    const map = (source.material as THREE.MeshStandardMaterial).map ?? this.blank;
    const m = new THREE.SkinnedMesh(source.geometry, new THREE.ShaderMaterial({ uniforms: { ...this.uniforms, uMap: { value: map } }, vertexShader: SHELL_VERTEX, fragmentShader: SHELL_FRAGMENT, transparent: true, depthWrite: false }));
    m.bind(source.skeleton, source.bindMatrix);
    m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false;
    source.updateWorldMatrix(true, false); m.matrixWorld.copy(source.matrixWorld); m.bindMatrixInverse.copy(m.matrixWorld).invert();
    m.renderOrder = ORDER + 6; m.frustumCulled = false; m.userData.noCollide = true;
    return m;
  }

  /** Where the round enters the clothes and where it leaves them, in metres along the path */
  private thickness(meshes: THREE.SkinnedMesh[], limb: number, reach = 0): { from: number; to: number } {
    const { side, up } = across(this.dir), v = V(), found: number[] = [];
    for (const m of meshes) {
      const { position, aLimb } = m.geometry.attributes, n = position.count, x = new Float32Array(n), y = new Float32Array(n), s = new Float32Array(n), index = m.geometry.index!.array;
      for (let i = 0; i < n; i++) {
        m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).sub(this.origin);
        x[i] = v.dot(side); y[i] = v.dot(up); s[i] = v.dot(this.dir);
      }
      for (let i = 0; i < index.length; i += 3) {
        if (limb >= 0 && !(aLimb && aLimb.getComponent(index[i], limb) > 0.4)) continue;
        const at = crossing(x, y, s, index[i], index[i + 1], index[i + 2], reach);
        if (at > -0.3 && at < (limb >= 0 ? 0.25 : 0.65)) found.push(at);
      }
    }
    // The hit test uses capsules, which stand off a hand or a shoulder here and there
    if (!found.length) return reach ? { from: 0, to: 0.12 } : this.thickness(meshes, limb, 0.02);
    const from = Math.min(...found), to = Math.max(...found);
    return { from, to: Math.max(to, from + 0.05) };
  }

  private fill(pierced: Pierced[], from: number, to: number): void {
    const g = this.bits.geometry as THREE.InstancedBufferGeometry, born = g.attributes.aBorn, move = g.attributes.aMove, tint = g.attributes.aTint;
    const { side, up } = across(this.dir), colour = new THREE.Color(), v = V();
    let n = 0;
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    const bit = (s: number, size: number, out: number, on: number, hex: number, bone: boolean) => {
      if (n >= BITS) return;
      const t = Math.random() * Math.PI * 2, k = Math.sqrt(Math.random());
      v.set(0, 0, 0).addScaledVector(side, Math.cos(t) * out * k).addScaledVector(up, Math.sin(t) * out * k).addScaledVector(this.dir, on);
      born.setXYZW(n, s, size, Math.random() * 10, bone ? 1 : 0); move.setXYZ(n, v.x, v.y, v.z);
      colour.setHex(hex); tint.setXYZ(n, colour.r, colour.g, colour.b); n++;
    };
    const room = BITS - 110;
    const weights = pierced.map((p) => (p.part.kind === 'bone' ? 70 : p.part.kind === 'cartilage' ? 30 : p.part.kind === 'lung' ? 60 : 90)), sum = weights.reduce((a, b) => a + b, 0) || 1;
    pierced.forEach((p, i) => {
      const many = Math.round(weights[i] * Math.min(1, room / sum)), bone = p.part.kind === 'bone' || p.part.kind === 'cartilage';
      const walls = p.to - p.from > 0.03 && bone ? [p.from, p.to] : null;
      for (let k = 0; k < many; k++) {
        const s = clamp(walls ? walls[k % 2] + r(0, 0.008) : r(p.from, p.to + 0.002), from, to);
        if (bone && k % 3) bit(s, r(0.0008, 0.0026) * (Math.random() < 0.1 ? 1.6 : 1), r(0.05, 0.3), r(0.03, 0.55), Math.random() < 0.3 ? 0x8a4a34 : 0xd9c7a2, true);
        else bit(s, r(0.0006, 0.0023) * (Math.random() < 0.1 ? 1.8 : 1), r(0.04, 0.26), r(-0.05, 0.4), Math.random() < 0.25 && p.part.kind === 'brain' ? 0xb98378 : Math.random() < 0.5 ? 0x6a0504 : 0x3f0302, false);
      }
    });
    // In and out through the skin
    for (let k = 0; k < 30; k++) bit(from, r(0.0004, 0.0011), r(0.05, 0.25), r(-0.5, -0.05), 0x6a0504, false);
    for (let k = 0; k < 80; k++) bit(to, r(0.0005, 0.0018), r(0.05, 0.4), r(0.3, 1.5), Math.random() < 0.5 ? 0x6a0504 : 0x3f0302, false);
    g.instanceCount = n;
    born.needsUpdate = move.needsUpdate = tint.needsUpdate = true;
  }

  /** From the side the camera will look from: the tear faces it */
  face(eye: Vec): void {
    const a = this.uniforms.uAside.value.copy(eye).sub(this.origin);
    a.addScaledVector(this.dir, -a.dot(this.dir));
    if (a.lengthSq() < 1e-6) a.set(0, 1, 0);
    a.normalize();
  }

  /** `t`: seconds since the round touched the body */
  show(t: number, camera: THREE.Camera, spin: number): void {
    const { passage, uniforms } = this;
    if (!passage) return;
    camera.updateMatrixWorld();
    const closing = passage.total - SCAN.close, open = smooth(0.08, SCAN.open + 0.1, t) * (1 - smooth(closing, passage.total - 0.04, t));
    this.root.visible = open > 0;
    uniforms.uTime.value = t;
    const wave = uniforms.uWave.value = REACH * open ** 1.7;
    this.dark.material.uniforms.uDark.value = smooth(0, 0.35, open);
    uniforms.uFocus.value = smooth(SCAN.open, SCAN.open + 0.5, t);
    // Two beats, and none once the round has been
    const reached = this.found.find((f) => f.label === 'Heart'), phase = (t * 1.25) % 1;
    uniforms.uBeat.value.w = reached && t > reached.when - 0.12 ? 0 : Math.exp(-(((phase - 0.2) / 0.09) ** 2)) + 0.55 * Math.exp(-(((phase - 0.48) / 0.08) ** 2));
    const s = passage.at(t);
    uniforms.uRound.value = s;
    this.round.visible = s < passage.to + 0.9;
    this.round.position.copy(this.origin).addScaledVector(this.dir, s).addScaledVector(this.aside, smooth(0.05, SCAN.open, t) - 1);
    this.round.lookAt(V().copy(this.round.position).add(this.dir));
    this.round.children[0].rotation.z = spin * 13;
    SEE_THROUGH.value.set(this.origin.x, this.origin.y, this.origin.z, 1).applyMatrix4(camera.matrixWorldInverse).setW(wave);
    this.hide(wave > 0.35);
  }

  private hide(on: boolean): void {
    if (on === this.hiding) return;
    this.hiding = on;
    if (on) { this.hidden = [...this.hidden, ...this.bystanders].filter((o) => o.visible); for (const o of this.hidden) o.visible = false; }
    else for (const o of this.hidden) o.visible = true;
  }

  end(): void {
    this.hide(false);
    this.hidden = []; this.bystanders = [];
    SEE_THROUGH.value.set(0, 0, 0, 0);
    this.root.visible = false;
    this.passage = null;
    for (const m of [...this.shells.children] as THREE.Mesh[]) { m.removeFromParent(); (m.material as THREE.Material).dispose(); }
  }

}
