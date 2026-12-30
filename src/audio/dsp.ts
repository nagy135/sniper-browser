/** Small offline DSP toolkit shared by the runtime synth fallback and the asset build script (tools/audio/build.mjs). */
export const SR = 48000;
export type Buf = Float32Array<ArrayBuffer>;
export type Stereo = [Buf, Buf];

export const buf = (seconds: number): Buf => new Float32Array(Math.max(1, Math.round(seconds * SR)));

export function rng(seed: number): () => number {
  let s = (seed * 2654435761 + 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function noise(seconds: number, seed: number): Buf {
  const r = rng(seed), x = buf(seconds);
  for (let i = 0; i < x.length; i++) x[i] = r() * 2 - 1;
  return x;
}

/** Pink-ish noise (Kellet filter) */
export function pink(seconds: number, seed: number): Buf {
  const x = noise(seconds, seed);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const w = x[i]!;
    a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913;
    x[i] = (a + b + c + w * 0.1848) * 0.22;
  }
  return x;
}

export type FilterType = 'lp' | 'hp' | 'bp' | 'peak' | 'lowshelf' | 'highshelf';

/** RBJ biquad, returns a new buffer */
export function filt(x: Buf, type: FilterType, f: number, q = 0.707, gainDb = 0): Buf {
  const w = (2 * Math.PI * Math.min(f, SR * 0.49)) / SR, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q), A = 10 ** (gainDb / 40);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  const sq = 2 * Math.sqrt(A) * al;
  switch (type) {
    case 'lp': b1 = 1 - cs; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'hp': b1 = -(1 + cs); b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'bp': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'peak': b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
    case 'lowshelf':
      b0 = A * (A + 1 - (A - 1) * cs + sq); b1 = 2 * A * (A - 1 - (A + 1) * cs); b2 = A * (A + 1 - (A - 1) * cs - sq);
      a0 = A + 1 + (A - 1) * cs + sq; a1 = -2 * (A - 1 + (A + 1) * cs); a2 = A + 1 + (A - 1) * cs - sq; break;
    case 'highshelf':
      b0 = A * (A + 1 + (A - 1) * cs + sq); b1 = -2 * A * (A - 1 + (A + 1) * cs); b2 = A * (A + 1 + (A - 1) * cs - sq);
      a0 = A + 1 - (A - 1) * cs + sq; a1 = 2 * (A - 1 - (A + 1) * cs); a2 = A + 1 - (A - 1) * cs - sq; break;
  }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  const y: Buf = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!, o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
  }
  return y;
}

/** State-variable filter with a time-varying cutoff f(t seconds) */
export function sweep(x: Buf, type: 'lp' | 'bp' | 'hp', f: (t: number) => number, q = 0.7): Buf {
  const y: Buf = new Float32Array(x.length);
  let ic1 = 0, ic2 = 0, a1 = 0, a2 = 0, a3 = 0;
  const k = 1 / q;
  for (let i = 0; i < x.length; i++) {
    if ((i & 15) === 0) {
      const g = Math.tan((Math.PI * Math.min(Math.max(f(i / SR), 10), SR * 0.45)) / SR);
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v0 = x[i]!, v3 = v0 - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    y[i] = type === 'lp' ? v2 : type === 'bp' ? v1 * k : v0 - k * v1 - v2;
  }
  return y;
}

/** Make a filter chain periodic: run it over two copies and keep the settled second one. */
export function cyc(x: Buf, f: (x: Buf) => Buf): Buf {
  const d: Buf = new Float32Array(x.length * 2);
  d.set(x); d.set(x, x.length);
  return f(d).slice(x.length);
}

export function mul(x: Buf, g: number | ((t: number) => number)): Buf {
  if (typeof g === 'number') for (let i = 0; i < x.length; i++) x[i]! *= g;
  else for (let i = 0; i < x.length; i++) x[i]! *= g(i / SR);
  return x;
}

export function add(dst: Buf, src: Buf, at = 0, gain = 1, wrap = false): Buf {
  const o = Math.round(at * SR), n = dst.length;
  for (let i = 0; i < src.length; i++) {
    let j = o + i;
    if (wrap) j = ((j % n) + n) % n;
    else if (j < 0 || j >= n) continue;
    dst[j]! += src[i]! * gain;
  }
  return dst;
}

/** Add with fractional resampling (Doppler-free pitch change) */
export function resample(x: Buf, rate: number): Buf {
  const y: Buf = new Float32Array(Math.max(1, Math.floor(x.length / rate)));
  for (let i = 0; i < y.length; i++) {
    const p = i * rate, j = Math.floor(p), f = p - j;
    y[i] = (x[j] ?? 0) * (1 - f) + (x[j + 1] ?? 0) * f;
  }
  return y;
}

export const decay = (tau: number, attack = 0.0005) => (t: number): number => (t < attack ? t / attack : 1) * Math.exp(-t / tau);

/** Struck resonant body: damped sines [freq, decay seconds, amplitude] */
export function modal(seconds: number, modes: [number, number, number][], seed = 1): Buf {
  const y = buf(seconds), r = rng(seed);
  for (const [f, d, a] of modes) {
    const ph = r() * 6.283, w = (2 * Math.PI * f) / SR, n = Math.min(y.length, Math.ceil(d * 7 * SR));
    for (let i = 0; i < n; i++) y[i]! += Math.sin(w * i + ph) * a * Math.exp(-i / (d * SR)) * Math.min(1, i / 12);
  }
  return y;
}

/** Sine with pitch glide */
export function glide(seconds: number, f: (t: number) => number, amp: (t: number) => number): Buf {
  const y = buf(seconds);
  let p = 0;
  for (let i = 0; i < y.length; i++) {
    const t = i / SR;
    p += (2 * Math.PI * f(t)) / SR;
    y[i] = Math.sin(p) * amp(t);
  }
  return y;
}

export function saturate(x: Buf, drive: number): Buf {
  const k = 1 / Math.tanh(drive);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * drive) * k;
  return x;
}

export const peakOf = (...c: Buf[]): number => {
  let p = 0;
  for (const x of c) for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]!));
  return p;
};

export function normalize<T extends Buf[]>(c: T, peak = 0.89): T {
  const p = peakOf(...c);
  if (p > 0) for (const x of c) mul(x, peak / p);
  return c;
}

export function fade(x: Buf, fadeIn: number, fadeOut: number): Buf {
  const a = Math.round(fadeIn * SR), b = Math.min(x.length, Math.round(fadeOut * SR));
  for (let i = 0; i < a && i < x.length; i++) x[i]! *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i]! *= (i / b) ** 1.5;
  return x;
}

/** Turn an arbitrary recording into a seamless loop: the tail is equal-power crossfaded into the head. */
export function loopify(x: Buf, xfade: number): Buf {
  const f = Math.min(Math.round(xfade * SR), Math.floor(x.length / 2)), y = x.slice(0, x.length - f);
  for (let i = 0; i < f; i++) {
    const a = (i / f) * Math.PI * 0.5;
    y[i] = x[i]! * Math.sin(a) + x[x.length - f + i]! * Math.cos(a);
  }
  return y;
}

function fft(re: Float64Array, im: Float64Array, inv: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = re[i]!; re[i] = re[j]!; re[j] = a; const b = im[i]!; im[i] = im[j]!; im[j] = b; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, ang = ((inv ? 2 : -2) * Math.PI) / len;
    for (let k = 0; k < h; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const j = i + h, xr = re[j]! * wr - im[j]! * wi, xi = re[j]! * wi + im[j]! * wr;
        re[j] = re[i]! - xr; im[j] = im[i]! - xi; re[i]! += xr; im[i]! += xi;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i]! /= n; im[i]! /= n; }
}

export function convolve(x: Buf, h: Buf): Buf {
  const len = x.length + h.length - 1;
  let n = 1;
  while (n < len) n <<= 1;
  // Both inputs are real, so pack them as one complex signal
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x); im.set(h);
  fft(re, im, false);
  const pr = new Float64Array(n), pi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const j = (n - k) & (n - 1), a = re[k]!, b = im[k]!, c = re[j]!, d = im[j]!;
    const xr = (a + c) / 2, xi = (b - d) / 2, hr = (b + d) / 2, hi = (c - a) / 2;
    pr[k] = xr * hr - xi * hi; pi[k] = xr * hi + xi * hr;
  }
  fft(pr, pi, true);
  const y: Buf = new Float32Array(len);
  for (let i = 0; i < len; i++) y[i] = pr[i]!;
  return y;
}

export type Space = 'open' | 'urban' | 'valley' | 'indoor';

/**
 * Impulse responses: early reflections, discrete echo slaps and a diffuse tail that loses treble with time (air absorption).
 * `shot` gives the long version used for the baked rifle tails.
 */
export function impulse(space: Space, shot = false, seed = 7): Stereo {
  const P = {
    open: { len: 3.2, rt: 0.62, diff: 0.7, lp0: 2600, lp1: 260, pre: 0.06, slaps: [[0.41, 0.28, 0.05], [0.78, 0.2, 0.09], [1.32, 0.12, 0.14]], early: [] as number[] },
    urban: { len: 3, rt: 0.42, diff: 0.8, lp0: 5200, lp1: 520, pre: 0.012, slaps: [[0.072, 0.5, 0.006], [0.118, 0.44, 0.008], [0.205, 0.4, 0.012], [0.33, 0.3, 0.02], [0.52, 0.24, 0.03], [0.86, 0.14, 0.05]], early: [0.011, 0.019, 0.031, 0.044] },
    valley: { len: 5.6, rt: 1.15, diff: 0.75, lp0: 2200, lp1: 190, pre: 0.09, slaps: [[0.52, 0.42, 0.05], [0.94, 0.36, 0.08], [1.48, 0.27, 0.12], [2.25, 0.2, 0.18], [3.2, 0.11, 0.26]], early: [] as number[] },
    indoor: { len: 1.6, rt: 0.2, diff: 1.3, lp0: 7500, lp1: 900, pre: 0.002, slaps: [] as number[][], early: [0.003, 0.0052, 0.0081, 0.0117, 0.0163, 0.0212, 0.029] },
  }[space];
  const len = shot ? P.len : Math.min(P.len, space === 'valley' ? 3.4 : 2.2);
  return [0, 1].map((ch) => {
    const y = buf(len), r = rng(seed + ch * 31);
    const d = noise(len, seed * 3 + ch);
    mul(d, (t) => (t < P.pre ? (t / P.pre) ** 2 : 1) * (0.75 * Math.exp(-(t - P.pre) / P.rt) + 0.25 * Math.exp(-(t - P.pre) / (P.rt * 2.1))));
    let ed = 0;
    for (const v of d) ed += v * v;
    add(y, d, 0, P.diff / Math.sqrt(ed)); // energies, so slaps and tail balance independently of their lengths
    for (const e of P.early) y[Math.round((e * (1 + (r() - 0.5) * 0.25)) * SR)]! += (0.55 - e * 9) * (r() > 0.5 ? 1 : -1);
    for (const s of P.slaps) {
      const [at, g, smear] = s as [number, number, number];
      const n = noise(smear * 5, seed * 17 + Math.round(at * 1000) + ch), pan = ch ? r() * 0.6 + 0.6 : r() * 0.6 + 0.6;
      mul(n, (t) => (1 - Math.exp(-t / (smear * 0.18))) * Math.exp(-t / smear));
      let e = 0;
      for (const v of n) e += v * v;
      add(y, n, at * (1 + (r() - 0.5) * 0.03), ((g * pan) / Math.sqrt(e)) * (shot ? 1.6 : 1));
    }
    const o = sweep(y, 'lp', (t) => P.lp1 + (P.lp0 - P.lp1) * Math.exp(-t / (len * 0.2)), 0.6);
    return fade(filt(o, 'hp', 45), 0, len * 0.3);
  }) as Stereo;
}
