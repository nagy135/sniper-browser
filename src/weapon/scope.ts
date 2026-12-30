/**
 * Scope and spotter overlays: one fullscreen pass over the tone-mapped image.
 * Values are passed through as sampled (display-referred in, display-referred out, no tone mapping or colour conversion).
 * The scope is opaque from aimBlend 0.85 on; its eyepiece and exit pupil grow from where the viewmodel left them.
 */
import * as THREE from 'three';
import type { ScopeOverlay } from '../core/types';

type RenderInput = Parameters<ScopeOverlay['render']>[1];

const MIL = Math.tan(0.001);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const COMMON = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene, tPeriphery, tDigits, tEngrave;
uniform vec2 uRes, uEye, uWind, uSun;
uniform float uTime, uTanHalf, uMirage, uLight, uAlpha, uOpen, uScale, uHasPeriphery, uMag, uShake;

float sq(float x) { return x * x; }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/** p: centred coordinates, y in -1..1 */
vec2 toUv(vec2 p) { return p / vec2(uRes.x / uRes.y, 1.0) * 0.5 + 0.5; }
vec3 periphery(vec2 p, float radius) {
  if (uHasPeriphery < 0.5) return vec3(0.02 + 0.03 * uLight);
  vec3 c = vec3(0.0); float w = 0.0;
  // the texture is the last unscoped frame: stretch the ground near the horizon downwards, so the rifle in it is never sampled
  if (p.y < -0.06) p.y = -0.06 + (p.y + 0.06) * 0.07;
  float rot = hash(gl_FragCoord.xy) * 6.283;
  for (int i = 0; i < 20; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / 20.0) * radius, a = fi * 2.39996 + rot;
    vec3 s = texture2D(tPeriphery, clamp(toUv(p + r * vec2(cos(a), sin(a))), 0.002, 0.998)).rgb;
    c += s; w += 1.0;
  }
  return c / w;
}
/** Heat shimmer: rising cells carried by the crosswind, amplitude in mils so it grows with magnification */
vec2 shimmer(vec2 p, float milP) {
  vec2 m = p / milP;
  vec2 drift = vec2(-uWind.x * 1.6, -1.5 - 0.25 * abs(uWind.x)) * uTime;
  vec2 q = m * vec2(0.85, 0.42) + drift * vec2(0.85, 0.8);
  vec2 q2 = m * vec2(2.3, 1.0) + drift * vec2(2.0, 1.7) + 17.3;
  vec2 n = vec2(noise(q) + 0.5 * noise(q2), noise(q + 41.7) + 0.5 * noise(q2 + 9.1)) - 0.75;
  float low = 0.65 + 0.35 * smoothstep(0.5, -0.6, p.y);
  return n * vec2(0.17, 0.26) * milP * uMirage * low;
}
vec3 image(vec2 p, vec2 dir, float ca, float blur) {
  vec2 o = dir * ca;
  if (blur < 0.0004) return vec3(texture2D(tScene, toUv(p + o)).r, texture2D(tScene, toUv(p)).g, texture2D(tScene, toUv(p - o)).b);
  vec3 c = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i) + 0.5, a = fi * 2.39996;
    vec2 k = p + sqrt(fi / 8.0) * blur * vec2(cos(a), sin(a));
    c += vec3(texture2D(tScene, toUv(k + o)).r, texture2D(tScene, toUv(k)).g, texture2D(tScene, toUv(k - o)).b);
  }
  return c / 8.0;
}
/** Binocular fade-in: crossfade from the unscoped view; without that texture the pass blends over the target instead */
vec4 finish(vec3 col) {
  if (uAlpha >= 1.0) return vec4(col, 1.0);
  if (uHasPeriphery < 0.5) return vec4(col * uAlpha, uAlpha);
  return vec4(mix(texture2D(tPeriphery, vUv).rgb, col, uAlpha), 1.0);
}
float dust(vec2 p) {
  float d = 0.0;
  for (int i = 0; i < 13; i++) {
    float f = float(i);
    vec2 c = (vec2(hash(vec2(f, 1.7)), hash(vec2(f, 9.2))) * 2.0 - 1.0) * 0.8;
    float r = mix(0.004, 0.013, hash(vec2(f, 4.4)));
    d += smoothstep(r * 1.7, r * 0.5, length((p - c) * vec2(1.0, 0.8 + 0.5 * hash(vec2(f, 6.0))))) * mix(0.35, 1.0, hash(vec2(f, 2.2)));
  }
  vec2 h = p - vec2(-0.34, 0.41);
  float hair = abs(h.y - 0.35 * h.x * h.x * 6.0 - 0.1 * h.x);
  d += 0.5 * smoothstep(0.0035, 0.0008, hair) * smoothstep(0.07, 0.05, abs(h.x));
  return d;
}
`;

const SCOPE_FRAG = COMMON + /* glsl */ `
/** anti-aliased coverage: d and halfWidth in mils, k = pixels per mil. Keeps very thin lines visible. */
float cov(float d, float hw, float k) {
  float w = max(hw * k, 0.55);
  return clamp(w - d * k + 0.5, 0.0, 1.0) * min(1.0, 0.35 + 0.65 * hw * k / w);
}
float seg(vec2 m, vec2 c, vec2 h, float k) { vec2 d = abs(m - c); return min(cov(d.x, h.x, k), 1.0) * min(cov(d.y, h.y, k), 1.0); }
float numeral(vec2 m, vec2 c, float n, float size) {
  vec2 q = (m - c) / size + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;
  return texture2D(tDigits, vec2((n * 0.5 - 1.0 + q.x) / 10.0, q.y)).r;
}
float reticle(vec2 m, float k) {
  const float T = 0.016;
  vec2 a = abs(m);
  float r = 0.0;
  // main cross, open around the dot
  r = max(r, cov(a.y, T, k) * step(0.16, a.x) * step(a.x, 10.0));
  r = max(r, cov(a.x, T, k) * step(0.16, a.y) * step(a.y, 10.0));
  // outer posts
  r = max(r, cov(a.y, 0.17, k) * smoothstep(10.0 - 0.5 / k, 10.0 + 0.5 / k, a.x));
  r = max(r, cov(a.x, 0.17, k) * smoothstep(10.0 - 0.5 / k, 10.0 + 0.5 / k, a.y));
  float half_ = smoothstep(7.0, 16.0, k), fifth = smoothstep(34.0, 60.0, k);
  // hashes on both axes
  for (int i = 0; i < 2; i++) {
    vec2 q = i == 0 ? m : m.yx;
    float along = abs(q.x), off = abs(q.y);
    if (along < 10.2) {
      float n1 = floor(along + 0.5), d1 = abs(along - n1);
      if (n1 > 0.5) r = max(r, cov(d1, T, k) * cov(off, 0.22, k));
      float n5 = floor(along) + 0.5;
      r = max(r, half_ * cov(abs(along - n5), T, k) * cov(off, 0.12, k));
      if (along < 5.05 && along > 0.15) {
        float n2 = floor(along * 5.0 + 0.5) / 5.0;
        r = max(r, 0.85 * fifth * cov(abs(along - n2), T * 0.8, k) * cov(off, 0.055, k));
      }
    }
  }
  // Christmas tree
  float y = -m.y, row = floor(y + 0.5);
  if (row > 1.5 && row < 10.5) {
    float ext = floor(row * 0.5 + 1.01), dy = abs(y - row);
    float col = floor(a.x + 0.5);
    if (col > 0.5 && col <= ext) r = max(r, max(cov(abs(a.x - col), T, k) * cov(dy, 0.085, k), cov(dy, T, k) * cov(abs(a.x - col), 0.085, k)));
    float hc = floor(a.x) + 0.5;
    if (hc < ext && hc > 0.4) r = max(r, half_ * cov(length(vec2(a.x - hc, dy)), 0.032, k));
    if (mod(row, 2.0) < 0.5) {
      float s = smoothstep(7.0, 13.0, k);
      r = max(r, s * numeral(m, vec2(ext + 0.55, -row), row, 0.62));
      r = max(r, s * numeral(m, vec2(-ext - 0.55, -row), row, 0.62));
    }
  }
  // axis numbers every two mils
  float ev = floor(a.x * 0.5 + 0.5) * 2.0, s = smoothstep(7.0, 13.0, k);
  if (ev > 1.0 && ev < 9.0) r = max(r, s * numeral(m, vec2(sign(m.x) * ev, 0.56), ev, 0.62));
  float up = floor(m.y * 0.5 + 0.5) * 2.0;
  if (up > 1.0 && up < 9.0) r = max(r, s * numeral(m, vec2(0.56, up), up, 0.62));
  return r;
}

void main() {
  vec2 p = (vUv * 2.0 - 1.0) * vec2(uRes.x / uRes.y, 1.0);
  vec2 bodyP = p + uEye * 0.035;             // housing shifts a little against the reticle (parallax)
  const float R = 0.92;
  float r = length(bodyP) / (R * uScale);    // 1 = field stop
  float ang = atan(bodyP.y, bodyP.x);
  float milP = ${MIL} / uTanHalf;
  float px = 2.0 / uRes.y;
  vec2 dir = p / max(length(p), 1e-4);

  vec3 col = vec3(0.0);
  if (r < 1.02) {
    // --- glass ---
    float e = clamp(length(p) / R, 0.0, 1.1);
    float edge = smoothstep(0.62, 1.0, e);
    vec2 q = p * (1.0 - 0.035 * edge * edge);  // barrel distortion, zero around the aiming area
    q += shimmer(p, milP);
    float ca = 0.0045 * edge * edge + 0.0004 * smoothstep(0.2, 0.6, e);
    float soft = 0.0075 * smoothstep(0.74, 1.0, e) + 0.006 * (1.0 - uOpen) + 0.004 * uShake;
    vec3 g = image(q, dir, ca, soft);

    float k = uRes.y * 0.5 * milP;
    vec2 m = p / milP;
    float ink = reticle(m, k);
    float lum = dot(g, vec3(0.3, 0.59, 0.11));
    vec3 etched = mix(vec3(0.012), g * 0.12, 0.5) + 0.05 * (1.0 - uLight) * vec3(0.5, 0.1, 0.07) * step(length(m), 3.0);
    g = mix(g, etched, ink * 0.94);

    // illuminated centre dot
    float dr = length(m), night = 1.0 - uLight;
    float dotR = max(0.036, 1.25 / k);
    float dotC = clamp((dotR - dr) * k + 0.5, 0.0, 1.0);
    vec3 red = mix(vec3(0.78, 0.07, 0.04), vec3(1.0, 0.13, 0.07), night);
    g = mix(g, red, dotC * mix(0.86, 1.0, night));
    g += red * exp(-dr * dr / (dotR * dotR * 7.0)) * mix(0.05, 0.30, night) * (1.0 - dotC);

    // glass character
    float sp = dust(p + uEye * 0.02);
    g *= 1.0 - 0.13 * sp;
    g += 0.012 * sp * uLight;
    vec2 cp = p - uSun * 0.45 - uEye * 0.12;
    float arc = exp(-sq((length(cp) - 0.62) / 0.13)) * smoothstep(-0.2, 0.9, dot(normalize(cp + 1e-4), normalize(uSun + 1e-4)));
    vec3 coat = mix(vec3(0.16, 0.42, 0.36), vec3(0.42, 0.22, 0.52), smoothstep(0.52, 0.74, length(cp)));
    float ghost = smoothstep(0.17, 0.10, length(p + uSun * 0.42 + uEye * 0.2));
    g += (coat * arc * 0.05 + vec3(0.2, 0.34, 0.42) * ghost * 0.018) * uLight;
    g = mix(g, g * vec3(0.985, 1.005, 0.985) + 0.004 * uLight, 0.8);
    g *= 1.0 - 0.34 * pow(e, 6.0) - 0.05 * e * e;

    // eye relief: the exit pupil slides across the ocular
    vec2 ep = bodyP / R - uEye;
    float pupil = mix(0.02, 1.14, uOpen);
    float sh = 1.0 - smoothstep(pupil - mix(0.45, 0.17, uOpen), pupil, length(ep));
    float sh2 = 1.0 - smoothstep(pupil - 0.05, pupil + 0.10, length(ep + uEye * 0.45));
    g *= sh * mix(0.55, 1.0, sh2);
    // field stop
    float stop_ = smoothstep(0.0 , 1.0, (1.0 - r) / 0.012);
    g *= vec3(smoothstep(0.0, 1.0, (1.0 - r) / 0.0095), stop_, smoothstep(0.0, 1.0, (1.0 - r) / 0.0145));
    col = g;
  }

  // --- eyepiece ---
  float w = r - 1.0;
  if (w > -0.03) {
    vec3 amb = periphery(p * 1.0, 0.16);
    vec2 n = bodyP / max(length(bodyP), 1e-4);
    float key = 0.5 + 0.5 * dot(n, normalize(vec2(uSun.x, abs(uSun.y) + 0.35)));
    float skyLit = 0.25 + 0.75 * smoothstep(-0.6, 0.9, n.y);
    vec3 envc = mix(vec3(dot(amb, vec3(0.33))), amb, 0.55) + 0.02 * uLight;
    // bevelled inner lip, knurled rubber ring, outer roll-off
    float lip = smoothstep(0.004, 0.012, w) * smoothstep(0.036, 0.020, w);
    float glint = exp(-sq((w - 0.0155) / 0.0035));
    float ring2 = exp(-sq((w - 0.086) / 0.004));
    float grain = noise(bodyP * 340.0) * 0.5 + noise(bodyP * 120.0) * 0.5;
    vec3 body = vec3(0.010, 0.0105, 0.011) + envc * 0.030 * skyLit * (0.7 + 0.6 * grain);
    body += envc * lip * 0.10 * key;
    body += envc * glint * (0.05 + 0.5 * pow(key, 5.0));
    body += envc * ring2 * 0.10 * pow(key, 3.0);
    float roll = smoothstep(0.075, 0.17, w);
    body *= 1.0 - 0.55 * roll;
    body += envc * 0.045 * sq(key) * exp(-sq((w - 0.09) / 0.022));
    // engraving
    vec2 euv = vec2(1.0 - (ang + 2.6179939) / 2.0943951, 1.0 - (w - 0.040) / 0.040);   // -150°..-30°, reads left to right along the lower rim, tops towards the glass
    if (ang < -0.5236 && ang > -2.6179 && euv.y > 0.0 && euv.y < 1.0) {
      float t = texture2D(tEngrave, vec2(1.0 - euv.x, euv.y)).r;
      body = mix(body, vec3(0.30, 0.31, 0.30) * (0.16 + 0.84 * smoothstep(0.0, 0.45, dot(envc, vec3(0.33)) * 1.6)), t * 0.75);
    }
    // silhouette, out of focus: tube edge plus windage turret and side focus drum
    float d = w - 0.155;
    vec2 sd = bodyP / uScale;
    vec2 t1 = abs(sd - vec2(1.17, 0.015)) - vec2(0.17, 0.17), t2 = abs(sd - vec2(-1.17, 0.015)) - vec2(0.19, 0.205);
    float d1 = length(max(t1, 0.0)) + min(max(t1.x, t1.y), 0.0) - 0.035, d2 = length(max(t2, 0.0)) + min(max(t2.x, t2.y), 0.0) - 0.02;
    float drum = min(d1, d2);
    float cover = 1.0 - smoothstep(-0.05, 0.035, d);
    float cover2 = 1.0 - smoothstep(-0.075, 0.06, drum);
    vec3 far_ = periphery(p, 0.075) * mix(0.62, 0.40, smoothstep(0.9, 1.9, length(p)));
    vec3 drumC = vec3(0.012) + envc * 0.05 * smoothstep(-0.2, 0.22, sd.y) * (0.85 + 0.15 * sin(sd.y * 190.0) * smoothstep(0.02, -0.06, drum));
    // soft contact shade around the housing
    far_ *= 1.0 - 0.45 * exp(-max(min(d, drum), 0.0) * 14.0);
    vec3 outer = mix(mix(far_, drumC, cover2), body, cover);
    col = mix(col, outer, smoothstep(-0.002, 0.003, w));
  }
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 255.0;
  gl_FragColor = finish(max(col, 0.0));
}
`;

const SPOTTER_FRAG = COMMON + /* glsl */ `
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float line(float d, float w, float px) { return clamp((w - abs(d)) / px + 0.5, 0.0, 1.0); }
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * vec2(uRes.x / uRes.y, 1.0);
  float px = 2.0 / uRes.y, milP = ${MIL} / uTanHalf;
  vec2 b = p + uEye * 0.04;
  // two merged barrels
  const float R = 0.93;
  float s = 0.40, rr = R * uScale;
  float d1 = length(b - vec2(s, 0.0)) - rr, d2 = length(b + vec2(s, 0.0)) - rr;
  float h = clamp(0.5 + 0.5 * (d2 - d1) / 0.05, 0.0, 1.0);
  float d = mix(d2, d1, h) - 0.05 * h * (1.0 - h);
  float e = smoothstep(-0.45, 0.0, d);
  vec2 dir = p / max(length(p), 1e-4);
  vec2 q = p * (1.0 - 0.02 * e * e) + shimmer(p, milP) * 0.8;
  vec3 g = image(q, dir, 0.0035 * e * e + 0.0004, 0.007 * smoothstep(0.35, 1.0, e) + 0.008 * (1.0 - uOpen));
  g *= 1.0 - 0.12 * dust(p * 0.8);
  // LCD layer: slightly dark segments, lit red at night
  float lcd = 0.0;
  float bx = box(p, vec2(0.045, 0.045));
  float gap = step(0.021, abs(p.x)) * step(0.021, abs(p.y));
  lcd = max(lcd, line(bx, 0.0014, px) * gap);
  lcd = max(lcd, clamp((0.0022 - length(p)) / px + 0.5, 0.0, 1.0));
  vec2 a = abs(p);
  lcd = max(lcd, line(p.y, 0.0009, px) * step(0.075, a.x) * step(a.x, 0.30));
  lcd = max(lcd, line(p.x, 0.0009, px) * step(0.075, a.y) * step(a.y, 0.22));
  float md = 5.0 * milP; // 5 mil ticks
  float tx = abs(mod(a.x + md * 0.5, md) - md * 0.5), ty = abs(mod(a.y + md * 0.5, md) - md * 0.5);
  lcd = max(lcd, line(tx, 0.0009, px) * step(a.y, 0.010) * step(0.075, a.x) * step(a.x, 0.30));
  lcd = max(lcd, line(ty, 0.0009, px) * step(a.x, 0.010) * step(0.075, a.y) * step(a.y, 0.22));
  float day = smoothstep(0.12, 0.4, uLight * 0.6 + dot(g, vec3(0.33)) * 0.8);
  vec3 ink = mix(vec3(1.0, 0.16, 0.09), vec3(0.02, 0.025, 0.02), day);
  g = mix(g, ink, lcd * mix(0.95, 0.82, day));
  g += vec3(0.20, 0.30, 0.42) * 0.025 * uLight * exp(-sq((length(p - uSun * 0.5) - 0.8) / 0.12));
  g *= 1.0 - 0.38 * e * e * e;
  float sh = 1.0 - smoothstep(-0.16 + 0.1 * uOpen, 0.05, d + dot(uEye, dir) * 0.5 - (uOpen - 1.0) * 1.1);
  g *= sh;
  float w = 0.0075;
  g *= vec3(smoothstep(0.0, w * 0.8, -d), smoothstep(0.0, w, -d), smoothstep(0.0, w * 1.25, -d));
  vec3 amb = periphery(p, 0.12);
  vec3 body = vec3(0.007) + amb * 0.022 * exp(-d * 9.0);
  body += amb * 0.10 * exp(-sq((d - 0.016) / 0.006)) * smoothstep(-0.5, 1.0, dot(normalize(b), normalize(uSun + vec2(0.0, 0.6))));
  vec3 col = mix(g, body, smoothstep(-0.001, 0.004, d));
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 255.0;
  gl_FragColor = finish(max(col, 0.0));
}
`;

function digitsTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S * 10;
  c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, S);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `500 ${S * 0.72}px "Helvetica Neue", Arial, sans-serif`;
  for (let i = 0; i < 10; i++) g.fillText(String((i + 1) * 2), S * (i + 0.5), S * 0.54, S * 0.94);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

class Overlay implements ScopeOverlay {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly engrave = document.createElement('canvas');
  private readonly engraveTexture: THREE.CanvasTexture;
  private engraveKey = '';
  private lastTime = -10;
  private lastYaw = 0;
  private lastPitch = 0;
  private settle = 0;
  private readonly eye = new THREE.Vector2();
  private readonly eyeVel = new THREE.Vector2();
  private readonly drift = new THREE.Vector2();

  constructor(private readonly kind: 'scope' | 'spotter') {
    this.engrave.width = 2048;
    this.engrave.height = 64;
    this.engraveTexture = new THREE.CanvasTexture(this.engrave);
    this.engraveTexture.anisotropy = 8;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: kind === 'scope' ? SCOPE_FRAG : SPOTTER_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        tScene: { value: null }, tPeriphery: { value: null }, tDigits: { value: digitsTexture() }, tEngrave: { value: this.engraveTexture },
        uRes: { value: new THREE.Vector2(1, 1) }, uEye: { value: this.eye }, uWind: { value: this.drift }, uSun: { value: new THREE.Vector2(-0.45, 0.75) },
        uTime: { value: 0 }, uTanHalf: { value: 0.02 }, uMirage: { value: 0 }, uLight: { value: 1 }, uAlpha: { value: 1 }, uOpen: { value: 1 },
        uScale: { value: 1 }, uHasPeriphery: { value: 0 }, uMag: { value: 10 }, uShake: { value: 0 },
      },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  setSize(width: number, height: number): void {
    (this.material.uniforms.uRes!.value as THREE.Vector2).set(width, height);
  }

  private drawEngraving(el: number, wi: number, mag: number): void {
    const key = `${el.toFixed(1)}|${wi.toFixed(1)}|${mag.toFixed(1)}`;
    if (key === this.engraveKey) return;
    this.engraveKey = key;
    const c = this.engrave;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.font = '500 40px "Helvetica Neue", Arial, sans-serif';
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '3px';
    g.textAlign = 'left';
    g.fillText(`ELEV  ${el < 0 ? 'D' : 'U'} ${Math.abs(el).toFixed(1)}`, 150, 34);
    g.textAlign = 'center';
    g.fillText(`${mag.toFixed(mag < 10 ? 1 : 0)}×`, 1024, 34);
    g.textAlign = 'right';
    g.fillText(`WIND  ${Math.abs(wi) < 0.05 ? '' : wi < 0 ? 'L ' : 'R '}${Math.abs(wi).toFixed(1)}`, 1898, 34);
    this.engraveTexture.needsUpdate = true;
  }

  render(renderer: THREE.WebGLRenderer, i: RenderInput): void {
    const u = this.material.uniforms;
    const { player, rifle } = i;
    const spotter = this.kind === 'spotter';
    let dt = i.time - this.lastTime;
    const fresh = dt < 0 || dt > 0.25;
    if (fresh) {
      dt = 0;
      this.settle = 0;
      this.lastYaw = player.yaw;
      this.lastPitch = player.pitch;
      this.eye.set(0, 0);
      this.eyeVel.set(0, 0);
    }
    this.lastTime = i.time;
    this.settle = Math.min(1, this.settle + dt / 0.28);

    // Exit pupil: spring pulled by turn rate, sway and recoil
    if (dt > 0) {
      const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      const vx = wrap(player.yaw - this.lastYaw) / dt;
      const vy = (player.pitch - this.lastPitch) / dt;
      const fovScale = 0.35 / Math.max(0.02, player.scopedFov);
      const cl = (v: number) => Math.max(-0.34, Math.min(0.34, v));
      const tx = cl(vx * 0.055 * fovScale) + cl(player.sway.x * 26);
      let ty = cl(-vy * 0.055 * fovScale) - cl(player.sway.y * 26) + Math.sin(player.breathPhase * Math.PI * 2) * (player.holdingBreath ? 0.004 : 0.016);
      const s = rifle.sinceShot;
      if (!spotter && s < 0.7) ty += 0.62 * Math.exp(-s * 6.5) * Math.sin(Math.min(1, s * 14) * Math.PI * 0.5);
      if (!spotter && rifle.phase === 'bolt') ty += 0.07 * Math.sin(rifle.phaseT * Math.PI * 4) * Math.sin(rifle.phaseT * Math.PI);
      const steps = Math.max(1, Math.ceil(dt / 0.008));
      const h = dt / steps;
      for (let n = 0; n < steps; n++) {
        this.eyeVel.x += ((tx - this.eye.x) * 190 - this.eyeVel.x * 21) * h;
        this.eyeVel.y += ((ty - this.eye.y) * 190 - this.eyeVel.y * 21) * h;
        this.eye.addScaledVector(this.eyeVel, h);
      }
      this.eye.clampLength(0, 0.75);
      const rx = Math.cos(player.yaw);
      const rz = -Math.sin(player.yaw);
      this.drift.set(i.wind.x * rx + i.wind.z * rz, i.wind.x * -Math.sin(player.yaw) + i.wind.z * -Math.cos(player.yaw));
    }
    this.lastYaw = player.yaw;
    this.lastPitch = player.pitch;

    const blend = spotter ? this.settle : player.aimBlend;
    const alpha = spotter ? smooth(0, 0.35, blend) : blend > 0.84 ? 1 : 0;
    if (alpha <= 0 && !i.peripheryTexture) return;
    // The rifle view ends with the ocular centred and its exit pupil about 60 % open: continue from exactly there
    const arrive = smooth(0.85, 1, blend);
    const open = spotter ? smooth(0.25, 1, blend) : 0.62 + 0.38 * arrive;
    u.tScene!.value = i.sceneTexture;
    u.tPeriphery!.value = i.peripheryTexture;
    u.uHasPeriphery!.value = i.peripheryTexture ? 1 : 0;
    (u.uRes!.value as THREE.Vector2).set(i.width, i.height);
    u.uTime!.value = i.time % 1000;
    u.uTanHalf!.value = Math.tan(Math.max(0.001, player.scopedFov) / 2);
    u.uMirage!.value = i.mirage;
    u.uLight!.value = clamp01(i.light);
    u.uAlpha!.value = alpha;
    u.uOpen!.value = open;
    u.uScale!.value = spotter ? 1 + 0.1 * (1 - open) : 0.86 + 0.14 * arrive;
    u.uMag!.value = player.magnification;
    u.uShake!.value = !spotter && rifle.sinceShot < 0.5 ? Math.exp(-rifle.sinceShot * 11) : 0;
    if (!spotter) this.drawEngraving(rifle.elevationMil, rifle.windageMil, player.magnification);

    const previousTarget = renderer.getRenderTarget();
    const previousAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(i.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previousTarget);
    renderer.autoClear = previousAuto;
  }
}

/** Rifle scope: etched first-focal-plane mil tree reticle, exact against player.scopedFov */
export function createScopeOverlay(): ScopeOverlay {
  return new Overlay('scope');
}

/** Binocular rangefinder: merged barrels with an LCD aiming box. Always fully shown while it is rendered; fades in by itself. */
export function createSpotterOverlay(): ScopeOverlay {
  return new Overlay('spotter');
}
