/**
 * The look inside the body in the replay. The moment the round touches the target, time stops: clothes and skin turn to glass
 * from the point of contact outwards, and the round crosses the organs. What it meets swells, breaks into pieces (shatter.ts) and bleeds.
 */
import * as THREE from 'three';
import { across, crossing, KINDS, type Anatomy, type Kind, type Part, type Pierced } from '../actors/anatomy';
import { SEE_THROUGH } from '../actors/wounds';
import { clamp, smooth } from './math';
import { MAX_CELLS, Shatter } from './shatter';
import type { ActorHit } from './types';

type Vec = THREE.Vector3;
const V = (x = 0, y = 0, z = 0): Vec => new THREE.Vector3(x, y, z);

/** Drawn after everything else in the world, in this order */
const ORDER = 1000;
/** Steps in the table of when the round passes a place */
const STEPS = 32;
const BITS = 1500;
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

/** How far each tissue is pushed aside (metres), how far out it bruises, roughness and wetness */
const TISSUE: Record<Kind, [give: number, bruise: number, rough: number, gloss: number]> = {
  bone: [0, 0.02, 0.5, 0.3], cartilage: [0.006, 0.02, 0.4, 0.4], brain: [0.046, 0.07, 0.42, 0.5], organ: [0.052, 0.03, 0.4, 0.55], heart: [0.056, 0.03, 0.36, 0.7],
  lung: [0.036, 0.065, 0.55, 0.22], liver: [0.058, 0.045, 0.33, 0.7], bowel: [0.05, 0.048, 0.36, 0.6], artery: [0.03, 0.015, 0.36, 0.6], vein: [0.03, 0.015, 0.38, 0.5], airway: [0.02, 0.015, 0.5, 0.35], nerve: [0.014, 0.01, 0.5, 0.3],
};

const TURN = /* glsl */ `
  mat3 turn( vec3 a, float t ) { float c = cos( t ), s = sin( t ); vec3 k = a * ( 1.0 - c ); return mat3( k.x * a.x + c, k.x * a.y + s * a.z, k.x * a.z - s * a.y, k.y * a.x - s * a.z, k.y * a.y + c, k.y * a.z + s * a.x, k.z * a.x + s * a.y, k.z * a.y - s * a.x, k.z * a.z + c ); }`;

/** With SHARDS it draws the pieces of the organs that were hit, else everything that is still whole */
const ORGAN_VERTEX = /* glsl */ `
  attribute vec4 color; attribute vec4 aInfo;
  varying vec4 vColor; varying vec4 vInfo; varying vec3 vSeat, vAt, vN, vView; varying vec3 vPiece;
  uniform float uGive[ 12 ]; uniform vec4 uBeat; uniform float uSag;
  #ifdef SHARDS
    attribute vec4 aShard; uniform highp sampler2D uCells;
  #endif
  ${COMMON}${TURN}
  // The temporary cavity: swells at once, falls back and trembles
  float push( float age ) { return age <= 0.0 ? 0.0 : ( 1.0 - exp( - age / 0.08 ) ) * ( 0.24 + 0.94 * exp( - age * age / 0.2 ) + 0.13 * sin( age * 15.0 ) * exp( - age * 2.8 ) ); }
  void shove( inout vec3 p, inout vec3 n, float give ) {
    float s = dot( p, uDir ); vec3 aside = p - uDir * s; float r = max( length( aside ), 1e-5 );
    float window = smoothstep( uBody.x - 0.01, uBody.x + 0.045, s ) * smoothstep( uBody.y + 0.01, uBody.y - 0.03, s );
    float R = give * push( since( s ) ) * window * ( 0.75 + 0.5 * n3( vec3( s * 24.0, aside / r * 1.6 ) ) );
    float wide = sqrt( r * r + R * R * exp( - r / 0.09 ) );
    p += aside / r * ( wide - r );
    float g = clamp( r / wide, 0.25, 1.0 ), nr = dot( n, aside / r );
    n = normalize( ( n - aside / r * nr ) * g + aside / r * nr / g );
  }
  // A body is packed full, so nothing falls in it: what is torn off is thrown out, pushed back by what surrounds it, and stays
  // where it then lies. 'rest': how much of the way is left.
  float thrown( float age, float rest ) { return ( 1.0 - exp( - age / 0.07 ) ) * ( rest + ( 1.0 - rest ) * exp( - age * age / 0.14 ) + 0.1 * sin( age * 14.0 ) * exp( - age * 2.6 ) ); }
  void main() {
    vSeat = position; vInfo = aInfo; vColor = color; vPiece = vec3( 0.0 );
    int kind = int( aInfo.x * 255.0 + 0.5 ); float give = uGive[ kind ] * ( aInfo.y > 0.5 ? 1.0 : 0.7 );
    vec3 p = position, n = normal;
    if ( kind == 4 ) { vec3 q = p - uBeat.xyz; p = uBeat.xyz + q * ( 1.0 - 0.055 * uBeat.w * smoothstep( 0.06, 0.0, abs( q.y + 0.03 ) ) ); }
    // A lung that was opened shrinks towards its root
    if ( kind == 5 && aInfo.y > 0.5 ) p = uBeat.xyz + ( p - uBeat.xyz ) * ( 1.0 - uSag );
    #ifdef SHARDS
      int cell = int( aShard.x + 0.5 ); vec4 at = texelFetch( uCells, ivec2( 0, cell ), 0 ), way = texelFetch( uCells, ivec2( 1, cell ), 0 ), spin = texelFetch( uCells, ivec2( 2, cell ), 0 );
      float age = max( since( dot( at.xyz, uDir ) ), 0.0 ), sharp = length( spin.xyz );
      vPiece = vec3( aShard.y, aShard.z, max( way.w, aShard.w ) );
      if ( way.w > 0.5 ) {
        float run = thrown( age, kind < 2 ? 0.8 : kind == 2 ? 0.58 : 0.42 ); // the brain hardly springs back
        mat3 m = turn( spin.xyz / max( sharp, 1e-5 ), sharp * run );
        vec3 from = at.xyz, none = n, rest = m * ( p - at.xyz ) * ( 1.0 - spin.w * smoothstep( 0.0, 0.1, age ) );
        shove( from, none, give * 0.8 );
        p = mix( p, from + rest + way.xyz * run - vec3( 0.0, kind < 2 ? 0.001 : 0.004, 0.0 ) * ( 1.0 - exp( - age ) ), step( 1e-5, age ) ); n = m * n;
      } else {
        shove( p, n, give );
        p += way.xyz * aShard.w * ( 1.0 - exp( - age / 0.07 ) ) * ( 1.0 + 0.9 * exp( - age * age / 0.16 ) + 0.12 * sin( age * 13.0 ) * exp( - age * 2.4 ) );
      }
    #else
      shove( p, n, give );
    #endif
    vAt = p; vN = normalize( mat3( viewMatrix ) * n );
    vec4 view = viewMatrix * vec4( p + modelMatrix[ 3 ].xyz, 1.0 );
    vView = view.xyz; gl_Position = projectionMatrix * view;
  }`;

const ORGAN_FRAGMENT = /* glsl */ `
  varying vec4 vColor; varying vec4 vInfo; varying vec3 vSeat, vAt, vN, vView; varying vec3 vPiece;
  uniform float uBruise[ 12 ]; uniform vec2 uWet[ 12 ]; uniform vec3 uAside; uniform float uFocus, uSolid, uClear;
  ${COMMON}${STUDIO}
  void main() {
    float d = length( vAt ) + 0.05 * ( n3( vAt * 22.0 ) - 0.5 );
    if ( d > uWave ) discard;
    // The arms hang in front of the chest: only their bones stay, as a hint
    int kind = int( vInfo.x * 255.0 + 0.5 ); bool hard = kind < 2; if ( vInfo.z < 0.5 && ( ! hard || uSolid > 0.5 ) ) discard; float hit = step( 0.5, vInfo.y );
    float s = dot( vSeat, uDir ); vec3 aside = vSeat - uDir * s; float r = length( aside ), age = since( s );
    // Whatever stands between the camera and the path, and was not hit itself, makes way
    float window = 0.0;
    if ( hit < 0.5 || ( kind == 5 && vInfo.w < 0.2 ) ) {
      float front = dot( aside, uAside ), off = length( aside - uAside * front );
      window = uClear * uFocus * smoothstep( 0.004, 0.014, front ) * smoothstep( 0.064, 0.05, off + 0.012 * n3( vSeat * 30.0 ) ) * smoothstep( uBody.x, uBody.x + 0.03, s ) * smoothstep( uBody.y, uBody.y - 0.03, s );
      if ( ! hard && window > 0.5 + 0.4 * ( n3( vSeat * 70.0 ) - 0.5 ) ) discard;
      if ( hard && uSolid > 0.5 && window > 0.3 ) discard;
    }
    float grain = n3( vSeat * 60.0 ), fine = n3( vSeat * 210.0 );
    // A cut shows the tissue inside: within the wall of a hollow organ, or under the surface of a solid one
    if ( vPiece.y > 1.5 && vPiece.x < 0.3 ) discard; // no room for an inner side here
    bool cut = vPiece.y > 0.5 && vPiece.y < 1.5, lining = vPiece.y > 1.5, hollow = kind == 4 || kind >= 7 && kind <= 10;
    if ( cut && ( vPiece.x < 0.0 || ( hollow && vPiece.x > 1.0 + 0.3 * ( n3( vSeat * 160.0 ) - 0.5 ) ) ) ) discard;
    vec3 v = normalize( - vView ), n = normalize( vN ); bool inner = ! gl_FrontFacing; if ( inner ) n = - n;
    vec3 albedo = vColor.rgb; float open = vColor.a, rough = uWet[ kind ].x, gloss = uWet[ kind ].y;
    albedo *= 0.8 + 0.4 * grain * 0.6 + 0.16 * fine;
    if ( kind == 5 ) albedo = mix( albedo, albedo * vec3( 0.62, 0.5, 0.55 ), smoothstep( 0.55, 0.8, n3( vSeat * 130.0 ) ) * 0.6 );
    if ( kind == 2 || kind == 7 || kind == 3 ) { float vein = abs( n3( vSeat * 48.0 ) - 0.5 ); albedo = mix( albedo, vec3( 0.32, 0.035, 0.03 ), smoothstep( 0.035, 0.0, vein ) * 0.5 ); }
    float blood = 0.0, rim = 1.0 - smoothstep( 0.0, 0.25, vPiece.x );
    if ( cut || lining ) {
      float coarse = n3( vSeat * 38.0 ), streak = n3( vec3( vSeat.x * 260.0, vSeat.y * 45.0 + 2.0 * coarse, vSeat.z * 260.0 ) );
      open = 0.66; gloss = 0.7; rough = 0.34; inner = false;
      if ( kind == 0 ) { albedo = mix( mix( vec3( 0.3, 0.035, 0.02 ), vec3( 0.55, 0.2, 0.12 ), smoothstep( 0.35, 0.7, fine ) ), vec3( 0.72, 0.6, 0.42 ), smoothstep( 0.45, 0.25, vPiece.x ) ); gloss = 0.4; }
      else if ( kind == 1 ) albedo = vec3( 0.56, 0.6, 0.57 );
      else if ( kind == 2 ) { albedo = mix( vec3( 0.66, 0.45, 0.36 ), vec3( 0.44, 0.17, 0.14 ), smoothstep( 0.62, 0.3, vPiece.x + 0.5 * ( coarse - 0.5 ) ) ); albedo = mix( albedo, vec3( 0.34, 0.03, 0.025 ), 0.75 * smoothstep( 0.45, 0.85, n3( vSeat * 420.0 ) * 0.6 + 0.5 * coarse ) ); }
      else if ( kind == 4 ) albedo = lining ? mix( vec3( 0.3, 0.05, 0.04 ), vec3( 0.48, 0.16, 0.12 ), streak ) : mix( vec3( 0.2, 0.012, 0.01 ), vec3( 0.42, 0.05, 0.035 ), smoothstep( 0.25, 0.75, streak ) );
      else if ( kind == 5 ) { albedo = mix( vec3( 0.2, 0.015, 0.015 ), vec3( 0.56, 0.2, 0.18 ), smoothstep( 0.35, 0.62, fine ) ); gloss = 0.5; }
      else if ( kind == 6 ) { albedo = mix( vec3( 0.14, 0.012, 0.008 ), vec3( 0.3, 0.045, 0.025 ), smoothstep( 0.3, 0.7, 0.5 * fine + 0.5 * grain ) ); albedo = mix( albedo, vec3( 0.02, 0.0, 0.0 ), smoothstep( 0.73, 0.8, n3( vSeat * 120.0 ) ) ); }
      else if ( kind == 7 || kind == 3 ) albedo = lining ? mix( vec3( 0.42, 0.17, 0.1 ), vec3( 0.58, 0.32, 0.2 ), n3( vSeat * vec3( 60.0, 220.0, 60.0 ) ) ) : mix( vec3( 0.5, 0.2, 0.16 ), vec3( 0.36, 0.05, 0.04 ), coarse );
      else if ( kind == 11 ) albedo = vec3( 0.66, 0.56, 0.4 );
      else albedo = lining ? vec3( 0.34, 0.03, 0.025 ) : vec3( 0.66, 0.42, 0.34 );
      albedo = mix( albedo, albedo * 1.5 + 0.03, cut && kind != 0 ? rim * 0.5 : 0.0 );
      blood = smoothstep( 0.8, 0.25, n3( vSeat * 52.0 + 4.0 ) + 0.3 * ( fine - 0.5 ) ) * ( kind == 0 ? 0.6 : kind == 2 ? 0.55 : 0.75 ) * ( 1.0 - exp( - max( age, 0.0 ) / 0.25 ) );
    }
    if ( hit > 0.5 && age > 0.0 ) {
      float ooze = 1.0 - exp( - age / 0.35 ), far = uBruise[ kind ];
      if ( hard ) {
        // Cracks run on from the broken edge
        float ring = atan( dot( aside, uAside ), dot( aside, cross( uDir, uAside ) ) ), crack = abs( fract( ring * 1.1 + 1.1 * n3( vSeat * 34.0 ) ) - 0.5 ) * r;
        albedo *= 1.0 - 0.85 * smoothstep( 0.0011, 0.0004, crack ) * smoothstep( 0.1, 0.03, r ) * ( 1.0 - exp( - age / 0.05 ) );
        blood = max( blood, 0.6 * smoothstep( far, 0.006, r + 0.02 * grain ) );
      } else {
        float near = smoothstep( far, far * 0.25, r + far * 0.8 * ( grain - 0.45 ) );
        if ( kind == 5 ) albedo = mix( albedo, vec3( 0.16, 0.008, 0.014 ), ooze * near * 0.85 ); // bruised
        blood = max( blood, ooze * near * ( kind == 2 ? 0.7 : 0.8 ) );
      }
      // It runs down from the wound
      vec3 low = vec3( 0.0, - 1.0, 0.0 ) - uDir * dot( vec3( 0.0, - 1.0, 0.0 ), uDir ); float fell = dot( aside, normalize( low + 1e-5 ) ), strand = n3( vec3( vSeat.x * 110.0, vSeat.y * 9.0, vSeat.z * 110.0 ) );
      blood = max( blood, ( hard ? 0.7 : 0.9 ) * smoothstep( 0.4, 0.68, strand + 0.15 * ( fine - 0.5 ) ) * smoothstep( 0.0, 0.01, fell ) * smoothstep( 0.0, 0.012, 0.012 + 0.1 * age * strand * strand * 2.0 - fell ) * smoothstep( 0.05, 0.035, r - max( fell, 0.0 ) * 0.8 ) );
    }
    #ifdef SHARDS
      // It wells up in the wound and stands there
      if ( age > 0.0 ) {
        float full = uBruise[ kind ] * ( hard ? 1.2 : 0.8 ), level = mix( - full, - 0.12 * full, 1.0 - exp( - age / 0.8 ) ) + 0.006 * ( n3( vAt * 45.0 ) - 0.5 );
        blood = max( blood, 0.96 * smoothstep( level + 0.003, level - 0.002, vAt.y - uDir.y * dot( vAt, uDir ) ) * smoothstep( full * 1.5, full, length( vAt - uDir * dot( vAt, uDir ) ) ) * ( cut || lining ? 1.0 : 0.75 ) );
        if ( ! hard ) blood = max( blood, 0.85 * ( kind == 2 ? smoothstep( 0.05, 0.45, vPiece.z ) : smoothstep( 0.35, 0.9, vPiece.z ) ) * smoothstep( 0.62, 0.38, n3( vSeat * 75.0 + 9.0 ) ) * ( 1.0 - exp( - age / 0.3 ) ) );
      }
    #endif
    if ( inner ) { albedo = mix( vec3( 0.2, 0.012, 0.01 ), vec3( 0.36, 0.055, 0.04 ), smoothstep( 0.45, 0.75, grain ) ); open = 0.45; gloss = 1.0; rough = 0.25; if ( hard ) albedo = vec3( 0.34, 0.16, 0.1 ); }
    albedo = mix( albedo, mix( vec3( 0.15, 0.004, 0.004 ), vec3( 0.33, 0.018, 0.013 ), fine ), clamp( blood, 0.0, 1.0 ) * ( inner ? 0.3 : 1.0 ) );
    gloss = mix( gloss, 1.2, blood ); rough = mix( rough, 0.2, blood );
    #ifdef SHARDS
      // Torn tissue is pulp: a flat piece that turns must not flash like a shard of glass
      if ( ! hard ) { float torn = smoothstep( 0.15, 0.8, vPiece.z ) * step( 1e-4, age ); gloss *= 1.0 - 0.68 * torn; rough = mix( rough, 0.5, torn * 0.8 ); }
    #endif
    // Fine relief keeps large organs from looking like plastic
    float bump = ( hard ? 0.0005 : kind == 5 || kind == 6 ? 0.00025 : 0.0006 ) * ( n3( vSeat * 150.0 ) + 0.5 * n3( vSeat * 340.0 ) + blood * n3( vSeat * 90.0 ) );
    if ( cut || lining ) bump += ( kind == 0 ? 0.0006 : 0.0022 ) * n3( vSeat * 105.0 ) + ( kind == 5 || kind == 0 ? 0.0012 : 0.0007 ) * n3( vSeat * 260.0 );
    vec3 sx = dFdx( vView ), sy = dFdy( vView ), r1 = cross( sy, n ), r2 = cross( n, sx ); float det = dot( sx, r1 );
    n = normalize( abs( det ) * n - sign( det ) * ( dFdx( bump ) * r1 + dFdy( bump ) * r2 ) );
    vec3 c = studio( albedo, n, v, rough, gloss, open, hard ? 0.1 : 0.35 );
    c = mix( c, mix( vec3( dot( c, vec3( 0.3, 0.5, 0.2 ) ) ), c, 0.6 ) * 0.36, uFocus * ( 1.0 - hit ) * ( hard ? 0.75 : 1.0 ) );
    float facing = abs( dot( normalize( vN ), v ) ), alpha = 1.0;
    if ( hard ) alpha = mix( mix( 0.85, 0.16, pow( facing, 1.3 ) ), 0.97, vInfo.w );
    else if ( kind == 5 ) alpha = mix( mix( 0.6, 0.07, pow( facing, 0.8 ) ), 0.92, vInfo.w );
    if ( cut || lining ) alpha = max( alpha, kind == 5 ? 0.55 : 0.96 );
    if ( hard ) alpha = max( alpha, 0.95 * smoothstep( 0.4, 0.9, vPiece.z ) * step( 1e-4, age ) );
    alpha = mix( alpha, 1.0, blood * ( hard ? 0.8 : 0.6 ) ) * vInfo.z;
    c += vec3( 0.34, 0.045, 0.02 ) * hit * ( age > 0.0 ? exp( - age * 2.2 ) : 0.0 ) * ( 0.25 + 0.75 * pow( 1.0 - facing, 2.0 ) ) * ( hard ? 0.3 : 1.0 );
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
  attribute vec4 aBorn; attribute vec4 aFrom; attribute vec3 aMove; attribute vec3 aTint;
  varying vec3 vN, vView, vTint; varying float vHard;
  ${COMMON}${TURN}
  void main() {
    // x = place on the path, y = size, z = seed, w = 0 drop, 1 splinter, 2 bubble, 3 from a jet, 4 contents of the gut. aFrom = way off the path and delay
    bool bone = aBorn.w == 1.0, bubble = aBorn.w == 2.0, jet = aBorn.w == 3.0, mush = aBorn.w == 4.0;
    float age = since( aBorn.x ) - aFrom.w, drag = bone ? 5.0 : jet ? 3.6 : bubble ? 3.0 : 6.0, gone = max( age, 0.0 ), run = ( 1.0 - exp( - drag * gone ) ) / drag;
    vec3 speed = aMove * exp( - drag * gone ), at = uDir * aBorn.x + aFrom.xyz + aMove * run; at.y -= ( jet ? 0.018 : bubble || bone ? 0.002 : 0.006 ) * ( 1.0 - exp( - 1.6 * gone ) ); // held by the tissue, see thrown()
    vec3 p = position;
    if ( bone ) p *= ( 0.35 + 1.1 * n3( position * 1.9 + aBorn.z * 11.0 ) ) * vec3( 1.5, 0.4 + 0.6 * fract( aBorn.z * 7.3 ), 0.22 + 0.25 * fract( aBorn.z * 3.1 ) );
    else if ( ! bubble ) { float l = length( speed ); vec3 t = l > 1e-4 ? speed / l : vec3( 0, 1, 0 ); p += t * dot( p, t ) * min( l * ( jet ? 5.0 : 2.2 ), 3.2 ); p *= ( jet ? 0.75 : 0.35 ) + ( jet ? 0.5 : 1.25 ) * n3( position * 1.7 + aBorn.z * 9.0 ); p.y *= 0.55 + 0.45 * fract( aBorn.z * 5.7 ); }
    mat3 spin = bone ? turn( normalize( vec3( sin( aBorn.z * 5.0 ), cos( aBorn.z * 9.0 ), sin( aBorn.z * 13.0 ) ) ), aBorn.z * 6.0 + run * 30.0 ) : mat3( 1.0 );
    float size = age <= 0.0 ? 0.0 : aBorn.y * smoothstep( 0.0, bubble ? 0.5 : mush ? 0.25 : 0.06, age ) * ( jet || aBorn.w == 0.0 && aBorn.x > uBody.x && aBorn.x < uBody.y ? 1.0 - 0.9 * smoothstep( 0.35, 0.9, age ) : 1.0 ); // it ends in the blood that stands there
    vec4 view = viewMatrix * vec4( at + spin * p * size + modelMatrix[ 3 ].xyz, 1.0 );
    vN = mat3( viewMatrix ) * spin * normal; vView = view.xyz; vTint = aTint; vHard = aBorn.w; gl_Position = projectionMatrix * view;
  }`;
const BITS_FRAGMENT = /* glsl */ `
  varying vec3 vN, vView, vTint; varying float vHard;
  ${COMMON}${STUDIO}
  void main() {
    bool bone = vHard == 1.0, bubble = vHard == 2.0;
    vec3 v = normalize( - vView ), n = normalize( bone ? cross( dFdx( vView ), dFdy( vView ) ) : vN );
    vec3 c = studio( vTint, n, v, bone ? 0.55 : bubble ? 0.15 : 0.36, bone ? 0.2 : bubble ? 0.9 : 0.3, 1.0, 0.3 );
    float thin = bubble ? 0.25 + 0.6 * pow( 1.0 - abs( dot( n, v ) ), 1.5 ) : 1.0;
    gl_FragColor = vec4( c * uLight, thin * smoothstep( uWave, uWave - 0.1, 0.35 ) );
  }`;
/** The blood that stands in the wound: a tube along the path that fills from below and stays level on top */
const POOL_VERTEX = /* glsl */ `
  uniform float uFill[ ${STEPS} ]; uniform vec3 uAside; varying vec3 vAt, vView; varying float vThick;
  ${COMMON}
  void main() {
    float k = position.x * ${(STEPS - 1).toFixed(1)}; int i = int( min( k, ${(STEPS - 2).toFixed(1)} ) );
    float s = mix( uBody.x, uBody.y, position.x ), R = mix( uFill[ i ], uFill[ i + 1 ], k - float( i ) ), age = max( since( s ), 0.0 ), full = 1.0 - exp( - age / 0.55 );
    vec3 up = vec3( 0.0, 1.0, 0.0 ) - uDir * uDir.y; up = dot( up, up ) > 0.05 ? normalize( up ) : uAside; vec3 side = cross( uDir, up );
    R *= smoothstep( 0.003, 0.011, R ); // blunt ends
    vec2 q = position.yz * R * ( 0.3 + 1.3 * n3( vec3( s * 62.0, position.yz * 1.7 + 3.0 ) ) ) * sqrt( full );
    q.y = min( q.y, R * mix( -0.9, 0.1, full ) + 0.006 * ( n3( vec3( s * 120.0, q.x * 160.0, 1.0 ) ) - 0.5 ) );
    vec3 p = uDir * s + side * q.x + up * q.y; p += uAside * dot( p, uAside ) * 0.35;
    vThick = R * full; vAt = p; vec4 view = viewMatrix * vec4( p + modelMatrix[ 3 ].xyz, 1.0 ); vView = view.xyz; gl_Position = projectionMatrix * view;
  }`;
const POOL_FRAGMENT = /* glsl */ `
  varying vec3 vAt, vView; varying float vThick;
  ${COMMON}${STUDIO}
  void main() {
    if ( vThick < 0.003 || length( vAt ) > uWave ) discard;
    vec3 sx = dFdx( vView ), sy = dFdy( vView ), n = normalize( cross( sx, sy ) ), v = normalize( - vView ), r1 = cross( sy, n ), r2 = cross( n, sx );
    float bump = 0.0035 * n3( vAt * 75.0 + uTime * 0.25 ) + 0.0012 * n3( vAt * 190.0 ), det = dot( sx, r1 ), clot = smoothstep( 0.45, 0.75, n3( vAt * 95.0 + 7.0 ) );
    n = normalize( abs( det ) * n - sign( det ) * ( dFdx( bump ) * r1 + dFdy( bump ) * r2 ) );
    gl_FragColor = vec4( studio( mix( vec3( 0.25, 0.008, 0.007 ), vec3( 0.1, 0.004, 0.005 ), clot ), n, v, 0.24, mix( 1.0, 0.5, clot ), 0.85, 0.3 ) * uLight, 1.0 );
  }`;
/** How wide the channel is that fills with blood, metres */
const CHANNEL: Record<Kind, number> = { bone: 0, cartilage: 0, brain: 0.019, organ: 0.019, heart: 0.024, lung: 0.014, liver: 0.025, bowel: 0.016, artery: 0.014, vein: 0.014, airway: 0.004, nerve: 0 };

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
    uGive: { value: KINDS.map((k) => TISSUE[k][0]) }, uBruise: { value: KINDS.map((k) => TISSUE[k][1]) }, uWet: { value: KINDS.map((k) => new THREE.Vector2(TISSUE[k][2], TISSUE[k][3])) },
    uAside: { value: V(0, 1, 0) }, uFocus: { value: 0 }, uClear: { value: 1 }, uBeat: { value: new THREE.Vector4() }, uSag: { value: 0 }, uCells: { value: null as THREE.DataTexture | null }, uFill: { value: new Float32Array(STEPS) }, uOrigin: { value: this.origin },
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
  private readonly shatter: Shatter;
  /** The pieces: their own surface, and which part of it each of the three groups draws */
  private readonly shards: THREE.BufferGeometry[] = [];
  /** Where the triangles of a part lie in the index of its group */
  private readonly slots = new Map<Part, { index: THREE.BufferAttribute; at: number }>();
  private readonly broken = new Set<Part>();
  private work: Generator<void> | null = null;
  private pierced: Pierced[] = [];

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
      const g = new THREE.BufferGeometry(), index: number[] = [], slots: [Part, number][] = [];
      for (const p of anatomy.parts) if (test(p.kind)) { slots.push([p, index.length]); for (let i = p.from; i < p.to; i++) index.push(anatomy.index[i]); }
      g.setAttribute('position', this.position); g.setAttribute('normal', this.normal); g.setAttribute('aInfo', this.info); g.setAttribute('color', anatomy.color);
      const list = new THREE.BufferAttribute(Uint32Array.from(index), 1);
      list.setUsage(THREE.DynamicDrawUsage); g.setIndex(list);
      for (const [p, at] of slots) this.slots.set(p, { index: list, at });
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
    const shatter = this.shatter = new Shatter(anatomy), parts = { position: dynamic(shatter.position, 3), normal: dynamic(shatter.normal, 3), color: dynamic(shatter.color, 4, true), aInfo: dynamic(shatter.info, 4, true), aShard: dynamic(shatter.shard, 4) }, index = dynamic(shatter.index as unknown as Uint8Array, 1);
    for (let i = 0; i < 3; i++) {
      const g = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(parts)) g.setAttribute(name, a);
      g.setIndex(index); g.setDrawRange(0, 0);
      this.shards.push(g);
    }
    const cells = this.uniforms.uCells.value = new THREE.DataTexture(shatter.cells, 3, MAX_CELLS, THREE.RGBAFormat, THREE.FloatType);
    cells.needsUpdate = true;
    const defines = { SHARDS: 1 };
    add(this.geometry[0], organ(), 1); add(this.shards[0], organ({ defines }), 1);
    for (const [i, order] of [[1, 2], [2, 4]] as const) for (const o of [{}, { defines }]) {
      const g = 'defines' in o ? this.shards[i] : this.geometry[i];
      add(g, organ({ colorWrite: false, ...o }), order);
      add(g, organ({ depthFunc: THREE.LessEqualDepth, depthWrite: false, ...o }), order + 1);
    }
    this.bits = add(this.scatter(), new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: BITS_VERTEX, fragmentShader: BITS_FRAGMENT, transparent: true }), 1);
    const tube = new THREE.CylinderGeometry(1, 1, 1, 28, 72, true), ring = tube.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ring.count; i++) ring.setXYZ(i, ring.getY(i) + 0.5, ring.getX(i), ring.getZ(i)); // along the path first
    add(tube, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: POOL_VERTEX, fragmentShader: POOL_FRAGMENT, transparent: true, side: THREE.DoubleSide, forceSinglePass: true }), 1);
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
    g.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(BITS * 4), 4));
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
      const solid = !struck.has(p) ? 0 : p.kind === 'lung' ? (deeper ? 20 : 225) : p.seg === 'head' && p.kind === 'bone' ? 0 : 235;
      for (let i = p.from; i < p.to; i++) { const v = anatomy.index[i] * 4; info[v] = k; info[v + 1] = hitMark; info[v + 2] = Math.round(ghost * 255); info[v + 3] = solid; }
    });
    this.position.needsUpdate = this.normal.needsUpdate = this.info.needsUpdate = true;
    this.found = named(pierced).map((p) => ({ label: p.part.label, ...this.mark(p, from, to) }));

    const heart = anatomy.parts.find((p) => p.name === 'heart')!, middle = V();
    for (let i = heart.from; i < heart.to; i++) middle.add(new THREE.Vector3().fromArray(position, anatomy.index[i] * 3));
    middle.divideScalar(heart.to - heart.from);
    this.uniforms.uBeat.value.set(middle.x, middle.y, middle.z, 0);
    this.pierced = pierced;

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
    const g = this.bits.geometry as THREE.InstancedBufferGeometry, { aBorn: born, aFrom: off, aMove: move, aTint: tint } = g.attributes;
    const { side, up } = across(this.dir), eye = this.uniforms.uAside.value, colour = new THREE.Color(), v = V(), none = V();
    const fills = this.uniforms.uFill.value, wide = Array.from(fills, (_, i) => { const s = from + ((to - from) * i) / (STEPS - 1); return Math.max(0, ...pierced.map((p) => CHANNEL[p.part.kind] * (1 - smooth(0, 0.006, Math.max(p.from - s, s - p.to))))); });
    fills.forEach((_, i) => { fills[i] = i && i < STEPS - 1 ? (wide[i - 1] + 2 * wide[i] + wide[i + 1]) / 4 : 0; });
    let n = 0;
    const r = (a: number, b: number) => a + Math.random() * (b - a), one = (...list: number[]) => list[Math.floor(Math.random() * list.length)];
    const DROP = 0, SPLINTER = 1, BUBBLE = 2, JET = 3, MUSH = 4;
    const put = (s: number, size: number, speed: Vec, hex: number, sort: number, at = none, delay = 0) => {
      if (n >= BITS) return;
      born.setXYZW(n, s, size, Math.random() * 10, sort); off.setXYZW(n, at.x, at.y, at.z, delay); move.setXYZ(n, speed.x, speed.y, speed.z);
      colour.setHex(hex); tint.setXYZ(n, colour.r, colour.g, colour.b); n++;
    };
    const bit = (s: number, size: number, out: number, on: number, hex: number, sort: number, delay = 0) => {
      const t = Math.random() * Math.PI * 2, k = Math.sqrt(Math.random());
      put(s, size, v.set(0, 0, 0).addScaledVector(side, Math.cos(t) * out * k).addScaledVector(up, Math.sin(t) * out * k).addScaledVector(this.dir, on), hex, sort, none, delay);
    };
    // In and out through the skin
    for (let k = 0; k < 40; k++) bit(from, r(0.0004, 0.0012), r(0.05, 0.25), r(-0.5, -0.05), 0x6a0504, DROP);
    for (let k = 0; k < 120; k++) bit(to, r(0.0005, 0.002), r(0.05, 0.4), r(0.3, 1.5), one(0x6a0504, 0x3f0302), DROP);
    // Severed vessels and the heart bleed in pulses
    const jets = pierced.filter((p) => p.part.kind === 'artery' || p.part.kind === 'heart' || /^(pulmonary|vena_cava)/.test(p.part.name)).slice(0, 3);
    for (const p of jets) {
      const axis = this.axis(p.part, (p.from + p.to) / 2), big = /^(aorta|heart|pulmonary)/.test(p.part.name), vein = p.part.kind === 'vein', many = big ? 190 : 110, at = V();
      for (let k = 0; k < many; k++) {
        const end = k % 3 ? 1 : -1, beat = Math.floor(r(0, 4)), delay = vein ? r(0.05, 1.7) : beat * 0.42 + 0.07 + 0.2 * Math.random() ** 2, strong = (vein ? 0.35 : 1 - beat * 0.17) * (big ? 1 : 0.75);
        at.copy(axis).multiplyScalar(end * 0.012).add(v.set(r(-1, 1), r(-1, 1), r(-1, 1)).multiplyScalar(0.0025));
        v.copy(axis).multiplyScalar(-end * 0.16).addScaledVector(eye, 0.17).addScaledVector(side, 0.05 * end).add(none).multiplyScalar(strong * r(0.75, 1.15));
        v.x += r(-0.025, 0.025); v.y += r(-0.02, 0.06); v.z += r(-0.025, 0.025);
        put((p.from + p.to) / 2, r(0.0011, 0.0028), v, one(0x7a0605, 0x5c0403, 0x8c0a07), JET, at, delay);
      }
    }
    const weigh = (k: Kind) => (k === 'bone' ? 90 : k === 'cartilage' ? 30 : k === 'lung' ? 110 : 120), sum = pierced.reduce((a, p) => a + weigh(p.part.kind), 0) || 1, room = BITS - n;
    for (const p of pierced) {
      const { kind, name } = p.part, many = Math.round(weigh(kind) * Math.min(1, room / sum)), bone = kind === 'bone' || kind === 'cartilage', gut = kind === 'bowel' || name === 'stomach';
      const walls = p.to - p.from > 0.03 && bone ? [p.from, p.to] : null, at = V();
      for (let k = 0; k < many; k++) {
        const s = clamp(walls ? walls[k % 2] + r(0, 0.008) : r(p.from, p.to + 0.002), from, to), blood = one(0x6a0504, 0x3f0302, 0x570403);
        if (bone && k % 3) bit(s, r(0.0008, 0.0028) * (Math.random() < 0.15 ? 1.8 : 1), r(0.05, 0.3), r(0.03, 0.55), one(0x8a4a34, 0xd9c7a2, 0xcdb68c), SPLINTER);
        else if (kind === 'lung' && k % 3) {
          // Froth gathers in the channel
          at.set(0, 0, 0).addScaledVector(side, r(-1, 1) * 0.012).addScaledVector(up, r(-1, 1) * 0.012).addScaledVector(eye, r(0, 0.03));
          put(s, r(0.0005, 0.0018), v.set(r(-1, 1), r(-0.6, 1), r(-1, 1)).multiplyScalar(0.012), one(0xb8403c, 0xd0706a, 0x93201e), BUBBLE, at, r(0.15, 1.1));
        } else if (gut && k % 2) {
          // What was in it runs out
          at.set(0, 0, 0).addScaledVector(side, r(-1, 1) * 0.01).addScaledVector(eye, r(0, 0.02));
          put(s, r(0.0014, 0.0042), v.set(r(-1, 1), r(-1, 0.6), r(-1, 1)).multiplyScalar(0.05).addScaledVector(eye, r(0.02, 0.1)), name === 'stomach' ? one(0x6e6128, 0x857338, 0x54451c) : one(0x5b4215, 0x6f5520, 0x46330f), MUSH, at, r(0, 1.2));
        } else bit(s, r(0.0006, 0.0024) * (Math.random() < 0.14 ? 2 : 1), r(0.04, 0.28), r(-0.05, 0.4), kind === 'brain' && Math.random() < 0.35 ? 0xb98378 : blood, DROP, k % 4 ? 0 : r(0, 0.9));
      }
    }
    g.instanceCount = n;
    for (const a of [born, off, move, tint]) a.needsUpdate = true;
  }

  /** Which way a vessel runs where the round cuts it */
  private axis(part: Part, s: number): Vec {
    const p = V(), at = V().copy(this.dir).multiplyScalar(s), far = V(), position = this.position.array as Float32Array;
    let most = 0;
    for (let t = part.from; t < part.to; t += 3) {
      const l = p.fromArray(position, this.anatomy.index[t] * 3).sub(at).length();
      if (l > most && l < 0.045) { most = l; far.copy(p); }
    }
    return most ? far.divideScalar(most) : far.set(0, 1, 0);
  }

  /** From the side the camera will look from: the wounds open towards it. The organs are then broken up by `prepare`. */
  face(eye: Vec): void {
    const a = this.uniforms.uAside.value.copy(eye).sub(this.origin), { passage, pierced } = this;
    a.addScaledVector(this.dir, -a.dot(this.dir));
    if (a.lengthSq() < 1e-6) a.set(0, 1, 0);
    a.normalize();
    if (!passage) return;
    this.restore();
    this.shatter.reset();
    const position = this.position.array as Float32Array;
    this.work = this.shatter.run(pierced, position, this.normal.array as Float32Array, this.info.array as Uint8Array, this.dir, a, (part, t) => {
      const { index, at } = this.slots.get(part)!, o = at + t - part.from, list = index.array as Uint32Array;
      list[o] = list[o + 1] = list[o + 2] = 0;
      this.broken.add(part);
    });
    this.fill(pierced, passage.from, passage.to);
  }

  /** Breaks up the organs, a few milliseconds at a time while the round is still on its way. `most`: milliseconds, or all that is left. */
  prepare(most = Infinity): void {
    const until = performance.now() + most;
    while (this.work) {
      if (this.work.next().done) { this.work = null; this.upload(); }
      if (performance.now() >= until) return;
    }
  }

  private upload(): void {
    const { shatter, shards, uniforms } = this, { count } = shatter;
    for (const a of Object.values(shards[0].attributes) as THREE.BufferAttribute[]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, count) * a.itemSize); a.needsUpdate = true; }
    const index = shards[0].index!, [from, n] = shatter.ranges[2];
    index.clearUpdateRanges(); index.addUpdateRange(0, Math.max(1, from + n)); index.needsUpdate = true;
    shards.forEach((g, i) => g.setDrawRange(...shatter.ranges[i]));
    uniforms.uCells.value!.needsUpdate = true;
    for (const p of this.broken) this.touch(p);
  }

  /** Sends the triangles of one part again */
  private touch(part: Part): void {
    const { index, at } = this.slots.get(part)!;
    index.addUpdateRange(at, part.to - part.from); index.needsUpdate = true;
  }

  /** Makes the organs whole again */
  private restore(): void {
    this.work = null;
    for (const p of this.broken) { const { index, at } = this.slots.get(p)!; (index.array as Uint32Array).set(this.anatomy.index.subarray(p.from, p.to), at); this.touch(p); }
    this.broken.clear();
    for (const g of this.shards) g.setDrawRange(0, 0);
  }

  /** `t`: seconds since the round touched the body */
  show(t: number, camera: THREE.Camera, spin: number): void {
    const { passage, uniforms } = this;
    if (!passage) return;
    this.prepare();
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
    const lung = this.pierced.find((p) => p.part.kind === 'lung');
    uniforms.uSag.value = lung ? 0.15 * smooth(0, 1.6, t - passage.when(lung.from)) : 0;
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
    this.restore();
    this.pierced = [];
    this.hidden = []; this.bystanders = [];
    SEE_THROUGH.value.set(0, 0, 0, 0);
    this.root.visible = false;
    this.passage = null;
    for (const m of [...this.shells.children] as THREE.Mesh[]) { m.removeFromParent(); (m.material as THREE.Material).dispose(); }
  }

  /** What the clean-up of the scene does not find: textures that only a uniform holds */
  dispose(): void {
    this.end();
    this.uniforms.uCells.value?.dispose();
    this.blank.dispose();
  }
}
