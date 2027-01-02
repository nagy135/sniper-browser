/**
 * Procedural version of every sound. Two uses: the build script layers these with real recordings, and the runtime renders them
 * on demand when a file is missing. Every generator returns one or two channels at 48 kHz. Loops are exactly periodic.
 */
import {
  add, buf, convolve, cyc, decay, fade, filt, glide, impulse, modal, mul, noise, normalize, peakOf, pink, resample, rng, saturate, sweep,
  type Buf, type Space, type Stereo,
} from './dsp.ts';

export type Gen = (v: number) => Buf[];
const TAU = Math.PI * 2;
const mix = (seconds: number, ...layers: [Buf, number, number][]): Buf => {
  const y = buf(seconds);
  for (const [b, at, g] of layers) add(y, b, at, g);
  return y;
};
const burst = (seconds: number, seed: number, tau: number, attack = 0.0005): Buf => mul(noise(seconds, seed), decay(tau, attack));
const unit = (x: Buf, g = 1): Buf => { const p = peakOf(x); return p > 0 ? mul(x, g / p) : x; };

/* ---------------------------------------------------------------- rifle */
/** Friedlander-like blast pulse: instant over-pressure followed by a longer rarefaction */
export function blast(seconds: number, T: number, g = 1): Buf {
  const y = buf(seconds);
  return mul(y.fill(1), (t) => g * (1 - t / T) * Math.exp(-t / T));
}
export function chest(v = 0): Buf {
  return glide(0.5, (t) => 38 + 92 * Math.exp(-t / 0.035) + v * 3, (t) => (1 - Math.exp(-t / 0.0012)) * Math.exp(-t / 0.095));
}
function shotBody(v: number): Buf[] {
  return [0, 1].map((ch) => {
    const s = 100 + v * 10 + ch, y = buf(0.9);
    add(y, filt(blast(0.05, 0.0011), 'hp', 90), 0, 1.5);
    add(y, filt(blast(0.05, 0.0016), 'lp', 5000), 0.0046 + ch * 0.0004, -0.7); // ground reflection
    add(y, filt(burst(0.12, s, 0.011), 'hp', 1500), 0.0002, 0.9);
    add(y, sweep(burst(0.5, s + 1, 0.06), 'lp', (t) => 300 + 9000 * Math.exp(-t / 0.022), 0.6), 0, 1.5);
    add(y, chest(v), 0.0005, 0.85);
    add(y, sweep(burst(0.7, s + 2, 0.14, 0.004), 'lp', (t) => 200 + 1500 * Math.exp(-t / 0.08)), 0.09, 0.42);
    add(y, unit(modal(0.2, [[2350, 0.012, 1], [3890, 0.009, 0.7], [5720, 0.006, 0.5]], s), 0.12), 0.012); // action ringing
    return fade(filt(saturate(y, 1.7), 'hp', 28), 0, 0.3);
  });
}
/** Baked environment tail from any shot body */
export function shotTail(body: Buf[], space: Space): Buf[] {
  const ir = impulse(space, true);
  return normalize([0, 1].map((c) => {
    const b = body[c] ?? body[0]!;
    return fade(filt(convolve(b, ir[c]!), 'hp', 35).slice(0, ir[c]!.length), 0.002, 0.6);
  }), 0.8);
}
function suppressed(v: number): Buf[] {
  return [0, 1].map((ch) => {
    const s = 160 + v * 10 + ch, y = buf(0.7);
    add(y, filt(burst(0.03, s, 0.0018), 'hp', 2200), 0, 0.5);
    add(y, sweep(burst(0.4, s + 1, 0.035, 0.0012), 'bp', (t) => 420 + 1500 * Math.exp(-t / 0.02), 0.7), 0, 1.4);
    add(y, sweep(burst(0.5, s + 2, 0.09, 0.006), 'hp', () => 1800), 0.008, 0.1); // gas hiss
    add(y, glide(0.3, (t) => 62 + 70 * Math.exp(-t / 0.02), decay(0.045, 0.002)), 0, 0.6);
    add(y, unit(modal(0.2, [[1860, 0.014, 1], [3120, 0.01, 0.8], [4970, 0.007, 0.6]], s), 0.22), 0.004);
    return fade(filt(y, 'hp', 40), 0, 0.2);
  });
}
/** Metal-on-metal contact */
const clack = (s: number, base: number, len = 0.16, body = 1): Buf => {
  const r = rng(s), y = buf(len);
  add(y, filt(burst(0.02, s, 0.0016), 'hp', 1800), 0, 0.7);
  add(y, modal(len, [[base * (0.98 + r() * 0.04), 0.016, 0.5], [base * 1.71, 0.012, 0.45], [base * 2.63, 0.009, 0.4], [base * 4.1, 0.006, 0.3], [base * 5.9, 0.004, 0.2]], s));
  add(y, filt(burst(0.08, s + 5, 0.012), 'bp', 380, 1.2), 0, body);
  return y;
};
const slide = (s: number, seconds: number, f0: number, f1: number): Buf => {
  const x = filt(noise(seconds, s), 'hp', 700);
  const r = rng(s), rate = 60 + r() * 30;
  return mul(sweep(x, 'bp', (t) => f0 + ((f1 - f0) * t) / seconds, 1.1), (t) => Math.sin((Math.PI * t) / seconds) ** 0.6 * (0.75 + 0.25 * Math.sin(TAU * rate * t)));
};

const tick = (s: number, f: number, g = 1): Buf => mix(0.06, [filt(burst(0.02, s, 0.0009), 'hp', 2500), 0, 0.8 * g], [modal(0.06, [[f, 0.005, 0.6], [f * 1.9, 0.0035, 0.45], [f * 3.1, 0.002, 0.3]], s), 0, g]);

/* ---------------------------------------------------------------- foley */
const cloth = (s: number, len: number): Buf => {
  const r = rng(s), y = buf(len);
  for (let i = 0; i < len * 9; i++) {
    const l = 0.06 + r() * 0.16;
    add(y, mul(noise(l, s + i * 3), (t) => Math.sin((Math.PI * t) / l) ** 2), r() * (len - l), 0.25 + r() * 0.75);
  }
  return fade(sweep(filt(y, 'hp', 350), 'lp', (t) => 2300 + 1600 * Math.sin(t * 11 + s), 0.6), 0.02, 0.1);
};
const grains = (s: number, len: number, count: number, f: number, q: number, tau: number, spread: (u: number) => number): Buf => {
  const r = rng(s), y = buf(len);
  for (let i = 0; i < count; i++) add(y, filt(burst(tau * 6, s * 7 + i, tau), 'bp', f * (0.6 + r() * 1.3), q), spread(r()) * len, 0.2 + r() * r());
  return y;
};
export type StepKind = 'dirt' | 'grass' | 'sand' | 'snow' | 'rock' | 'metal' | 'wood' | 'water';
function step(kind: StepKind, v: number): Buf[] {
  const s = 300 + v * 13, y = buf(0.42);
  const thud = (f: number, g: number): void => { add(y, glide(0.12, (t) => f * (1 + 0.6 * Math.exp(-t / 0.012)), decay(0.022, 0.003)), 0, g); add(y, filt(burst(0.1, s, 0.014, 0.002), 'lp', 420), 0, g * 0.8); };
  if (kind === 'dirt') { thud(82, 0.6); add(y, grains(s, 0.3, 40, 1900, 0.8, 0.004, (u) => u * 0.7), 0.01, 0.5); }
  if (kind === 'grass') { thud(76, 0.4); add(y, mul(filt(cloth(s, 0.34), 'hp', 1500), 1), 0.01, 0.9); }
  if (kind === 'sand') { thud(70, 0.4); add(y, mul(filt(noise(0.3, s), 'bp', 2600, 0.6), (t) => Math.sin((Math.PI * t) / 0.3) ** 1.5), 0.01, 0.5); }
  if (kind === 'snow') add(y, mul(grains(s, 0.34, 130, 1500, 1.4, 0.0035, (u) => u * 0.85), (t) => 0.4 + Math.sin(Math.min(1, t / 0.3) * Math.PI)), 0, 0.9);
  if (kind === 'rock') { thud(105, 0.5); add(y, filt(burst(0.05, s, 0.004), 'bp', 2400, 0.8), 0, 0.9); add(y, grains(s, 0.2, 12, 3600, 2, 0.003, (u) => u), 0.05, 0.35); }
  if (kind === 'metal') { add(y, modal(0.4, [[212 + v * 9, 0.06, 0.5], [547, 0.05, 0.4], [933, 0.04, 0.3], [1710, 0.025, 0.2]], s), 0, 0.7); add(y, filt(burst(0.05, s, 0.004), 'hp', 1200), 0, 0.4); }
  if (kind === 'wood') { thud(118, 0.7); add(y, modal(0.2, [[188, 0.03, 0.7], [402, 0.02, 0.4], [730, 0.012, 0.25]], s), 0, 0.6); }
  if (kind === 'water') { thud(80, 0.3); add(y, filt(cloth(s, 0.38), 'bp', 1400, 0.5), 0, 1.1); for (let i = 0; i < 6; i++) add(y, bubble(s + i), 0.08 + i * 0.035, 0.25); }
  return [fade(y, 0.001, 0.12)];
}
const bubble = (s: number): Buf => { const r = rng(s), f = 400 + r() * 1100; return glide(0.05, (t) => f * (1 + t * 14), decay(0.01, 0.002)); };

/* ---------------------------------------------------------------- breath and body */
/** Turbulent airflow through a vocal tract: noise into moving formants */
function breath(len: number, seed: number, inward: boolean, effort: number): Buf[] {
  const n = pink(len, seed), out = buf(len);
  const env = (t: number): number => { const u = t / len; return inward ? Math.sin(Math.PI * u ** 1.25) ** 1.4 : Math.min(1, u / 0.12) * (1 - u) ** 1.7; };
  const shift = (t: number): number => (inward ? 1 + 0.22 * (t / len) : 1.08 - 0.22 * (t / len));
  add(out, sweep(n, 'bp', (t) => 620 * shift(t), 2.2), 0, 0.5 * effort);
  add(out, sweep(n, 'bp', (t) => (inward ? 1750 : 1350) * shift(t), 2.6), 0, 0.9);
  add(out, sweep(n, 'bp', (t) => (inward ? 3300 : 2700) * shift(t), 2.4), 0, inward ? 0.75 : 0.5);
  add(out, filt(n, 'hp', 5200), 0, inward ? 0.09 : 0.05);
  const flutter = pink(len, seed + 9), slow = filt(flutter, 'lp', 14);
  const p = peakOf(slow) || 1;
  return [fade(filt(mul(out, (t) => env(t) * (0.82 + (0.3 * (slow[Math.floor(t * 48000)] ?? 0)) / p)), 'lp', 7500), 0.02, 0.08)];
}
function heartbeat(): Buf[] {
  const lub = glide(0.22, (t) => 44 + 26 * Math.exp(-t / 0.02), decay(0.045, 0.008)), dub = glide(0.16, (t) => 54 + 30 * Math.exp(-t / 0.014), decay(0.03, 0.006));
  const y = mix(0.62, [lub, 0, 1], [dub, 0.27, 0.62], [filt(burst(0.12, 5, 0.018, 0.006), 'lp', 170), 0, 1.4], [filt(burst(0.1, 6, 0.012, 0.004), 'lp', 220), 0.27, 1]);
  return [fade(saturate(filt(y, 'lp', 240), 1.6), 0.004, 0.12)];
}

/* ---------------------------------------------------------------- radio */
function squelch(open: boolean): Buf[] {
  const len = open ? 0.34 : 0.26, y = buf(len), n = noise(len, open ? 41 : 42), r = rng(9);
  mul(n, (t) => (open ? (t < 0.05 ? 1 : 0.16 * Math.exp(-(t - 0.05) / 0.3)) : t < 0.02 ? 0.3 : 0.85 * (t < 0.15 ? 1 : 0)) * (0.8 + 0.2 * r()));
  add(y, n);
  add(y, tick(open ? 43 : 44, 1300), 0, 0.7);
  if (!open) add(y, tick(45, 900), 0.152, 0.5);
  return [fade(filt(saturate(filt(filt(filt(y, 'hp', 420), 'hp', 380), 'lp', 3000, 0.9), 2.4), 'lp', 3400), 0.001, 0.03)];
}
/** Voice-band bed under spoken lines */
const radioBed = (): Buf[] => [mul(cyc(noise(3, 47), (x) => filt(filt(filt(x, 'hp', 480), 'lp', 2600), 'peak', 1500, 1, 5)), (t) => 0.8 + 0.2 * Math.sin((TAU * t * 5) / 3))];

/* ---------------------------------------------------------------- impacts */
export type ImpactKind = 'soft' | 'snow' | 'stone' | 'metal' | 'wood' | 'water' | 'glass' | 'flesh';
function impact(kind: ImpactKind, v: number): Buf[] {
  const s = 500 + v * 11, y = buf(0.95), r = rng(s);
  if (kind === 'soft' || kind === 'snow') {
    add(y, glide(0.2, (t) => 60 + 110 * Math.exp(-t / 0.012), decay(0.04, 0.001)), 0, 0.9);
    add(y, sweep(burst(0.3, s, 0.03), 'lp', (t) => 400 + (kind === 'snow' ? 1500 : 4000) * Math.exp(-t / 0.015)), 0, 1.3);
    add(y, grains(s, 0.8, 70, kind === 'snow' ? 1100 : 2200, 0.9, 0.004, (u) => 0.05 + u * u * 0.8), 0, kind === 'snow' ? 0.18 : 0.35); // falling debris
  } else if (kind === 'stone') {
    add(y, filt(burst(0.05, s, 0.003), 'hp', 1500), 0, 1.3);
    add(y, sweep(burst(0.3, s + 1, 0.028), 'lp', (t) => 700 + 8000 * Math.exp(-t / 0.012)), 0, 1.1);
    add(y, glide(0.12, (t) => 90 + 120 * Math.exp(-t / 0.01), decay(0.025, 0.0008)), 0, 0.7);
    add(y, grains(s, 0.85, 46, 3400, 2.2, 0.003, (u) => 0.04 + u * 0.8), 0, 0.5);
    if (v % 2) { const f = 1900 + r() * 1500; add(y, glide(0.7, (t) => f * (1 - 0.42 * t), (t) => Math.min(1, t / 0.03) * Math.exp(-t / 0.17)), 0.02, 0.07); add(y, sweep(burst(0.7, s + 3, 0.17, 0.03), 'bp', (t) => f * (1 - 0.42 * t), 14), 0.02, 0.8); } // ricochet
  } else if (kind === 'metal') {
    const b = 640 + r() * 420;
    add(y, filt(burst(0.05, s, 0.002), 'hp', 2000), 0, 1.1);
    add(y, modal(0.95, [[b, 0.2, 0.5], [b * 1.593, 0.17, 0.42], [b * 2.136, 0.14, 0.36], [b * 2.918, 0.1, 0.32], [b * 4.23, 0.06, 0.26], [b * 6.1, 0.035, 0.2]], s), 0, 0.7);
    add(y, filt(burst(0.2, s + 1, 0.02), 'lp', 900), 0, 1.2);
  } else if (kind === 'wood') {
    add(y, filt(burst(0.05, s, 0.004), 'bp', 2100, 0.7), 0, 1.2);
    add(y, modal(0.3, [[236, 0.03, 0.8], [517, 0.022, 0.6], [989, 0.013, 0.4], [1720, 0.008, 0.3]], s), 0, 0.8);
    add(y, grains(s, 0.5, 26, 2600, 1.4, 0.003, (u) => 0.02 + u * u * 0.6), 0, 0.5);
  } else if (kind === 'water') {
    add(y, sweep(burst(0.6, s, 0.1, 0.004), 'bp', (t) => 700 + 2600 * Math.exp(-t / 0.09), 0.6), 0, 1.4);
    add(y, glide(0.25, (t) => 120 + t * 900, decay(0.05, 0.004)), 0.03, 0.5);
    for (let i = 0; i < 16; i++) add(y, bubble(s + i), 0.18 + r() * 0.6, 0.15 + r() * 0.12);
  } else if (kind === 'glass') return glassBreak(v);
  else {
    add(y, sweep(burst(0.2, s, 0.022, 0.0008), 'lp', (t) => 260 + 2100 * Math.exp(-t / 0.012)), 0, 1.4);
    add(y, glide(0.16, (t) => 66 + 80 * Math.exp(-t / 0.012), decay(0.032, 0.001)), 0, 1);
    add(y, filt(cloth(s, 0.2), 'lp', 1800), 0.01, 0.35);
  }
  return [fade(y, 0, 0.2)];
}
/** A wet slap around a low, yielding thump. Keep the crack in the midrange so it carries after distance filtering. */
function flesh(kind: 'hit' | 'torn' | 'drop', v: number): Buf[] {
  const drop = kind === 'drop', s = 8300 + v * 97 + (drop ? 400 : 0), r = rng(s), y = buf(kind === 'torn' ? 0.48 : 0.32);
  const thump = glide(0.3, (t) => 64 + 9 * v + (drop ? 75 : 136) * Math.exp(-t / 0.014), decay(drop ? 0.052 : 0.039, drop ? 0.004 : 0.001));
  add(y, thump, 0, 0.85);
  const slap = sweep(burst(0.24, s, 0.041, 0.001), 'bp', (t) => 265 + (drop ? 970 : 2600) * Math.exp(-t / 0.019));
  add(y, unit(slap), 0, drop ? 0.7 : 1.15);
  add(y, grains(s + 1, 0.17, 47, drop ? 970 : 1600, 1.1, 0.006, (u) => u * u), 0.009, 0.83);
  for (let i = 0; i < 13; i++) add(y, bubble(s + i), 0.011 + r() ** 2 * 0.13, 0.05 + r() * 0.08);
  if (drop) {
    add(y, thump, 0.092 + r() * 0.025, 0.24);
  } else {
    const snap = modal(0.09, [[420, 0.015, 0.7], [1130, 0.009, 0.6], [2360, 0.006, 0.46]], s);
    add(snap, filt(burst(0.05, s + 2, 0.005), 'hp', 1400), 0, 1.15);
    add(y, snap, 0.006 + r() * 0.005);
    if (kind === 'torn') {
      // Strands let go in clusters, ending in a second, lower break.
      add(y, grains(s + 3, 0.23, 86, 1850, 0.8, 0.005, (u) => u ** 1.5), 0.043, 0.93);
      add(y, resample(snap, 0.71), 0.156 + r() * 0.055, 0.54);
      add(y, resample(slap, 0.78), 0.186, 0.43);
    }
  }
  return [fade(saturate(filt(y, 'hp', 45), 1.6), 0, 0.06)];
}
function glassBreak(v: number): Buf[] {
  return [0, 1].map((ch) => {
    const s = 620 + v * 7 + ch, r = rng(s), y = buf(1.5);
    add(y, filt(burst(0.08, s, 0.006), 'hp', 1800), 0, 1.2);
    for (let i = 0; i < 46; i++) {
      const f = 2200 + r() * 7200, d = 0.01 + r() * 0.05;
      add(y, modal(d * 6, [[f, d, 0.5], [f * 1.47, d * 0.7, 0.3], [f * 2.09, d * 0.5, 0.2]], s + i), 0.004 + r() ** 1.8 * 1.1, 0.1 + r() * 0.45);
    }
    return fade(filt(y, 'hp', 300), 0, 0.3);
  });
}
/** Supersonic pass: N-wave snap plus the trailing hiss */
function crack(v: number): Buf[] {
  return [0, 1].map((ch) => {
    const y = buf(0.5), s = 660 + v * 3 + ch;
    add(y, blast(0.01, 0.00022), ch * 0.0002, 1); add(y, blast(0.01, 0.00022), 0.00045 + ch * 0.0002, -0.9);
    add(y, filt(burst(0.05, s, 0.0035), 'hp', 2400), 0, 0.5);
    add(y, sweep(burst(0.4, s + 1, 0.06, 0.004), 'bp', (t) => 900 + 3800 * Math.exp(-t / 0.05), 0.9), 0.002, 0.3);
    return fade(y, 0, 0.1);
  });
}
/** Kill-cam ride-along: spinning air rush that rises into the camera and drops away */
function fly(): Buf[] {
  return [0, 1].map((ch) => {
    const len = 2.6, n = noise(len, 680 + ch), close = (t: number): number => Math.exp(-(((t - 1.25) / 0.42) ** 2));
    const y = buf(len);
    add(y, sweep(n, 'bp', (t) => 480 + 1500 * close(t) - 160 * t, 1.6), 0, 0.9);
    add(y, sweep(n, 'bp', (t) => 1900 + 2600 * close(t) - 500 * t, 7), 0, 0.5);
    add(y, glide(len, (t) => 150 - 34 * t, () => 0.12));
    return fade(mul(y, (t) => (0.2 + 0.8 * close(t)) * (0.86 + 0.14 * Math.sin(TAU * (31 - 3 * t) * t + ch * 1.6))), 0.12, 0.7);
  });
}
function casing(kind: 'hard' | 'metal' | 'wood' | 'soft', v: number): Buf[] {
  const s = 700 + v * 17, r = rng(s), y = buf(1.1), b = 3050 + r() * 500;
  let at = 0, gap = 0.13 + r() * 0.05, g = 1;
  for (let i = 0; i < (kind === 'soft' ? 2 : 7); i++) {
    const d = (kind === 'hard' ? 0.034 : kind === 'metal' ? 0.03 : 0.02) * (0.6 + r() * 0.6);
    if (kind !== 'soft') {
      // Thin brass cylinder: split mode pairs beat against each other, and every bounce strikes a different spot
      const modes: [number, number, number][] = [];
      for (const [m, w] of [[1, 0.5], [1.58, 0.55], [2.24, 0.5], [2.93, 0.4], [3.71, 0.28]] as const) { const q = b * m * (0.995 + r() * 0.01), h = w * (0.25 + r()); modes.push([q, d * (0.5 + r() * 0.5) / Math.sqrt(m), h], [q * (1.006 + r() * 0.01), (d * 0.6) / Math.sqrt(m), h * 0.7]); }
      add(y, modal(0.35, modes, s + i), at, g * 0.45);
      add(y, filt(burst(0.02, s + i, 0.0012), 'hp', 3000), at, g * 0.7);
    }
    if (kind === 'metal') add(y, modal(0.3, [[420, 0.05, 0.4], [1130, 0.035, 0.3]], s + i), at, g * 0.5);
    if (kind === 'wood') add(y, modal(0.1, [[260, 0.016, 0.6], [640, 0.01, 0.4]], s + i), at, g * 0.7);
    if (kind === 'soft') { add(y, filt(burst(0.08, s + i, 0.01, 0.001), 'bp', 900, 0.7), at, g); add(y, modal(0.06, [[b, 0.008, 0.2]], s), at, g); }
    at += gap; gap *= 0.62 + r() * 0.12; g *= 0.6;
  }
  return [fade(y, 0, 0.2)];
}
function bodyFall(v: number): Buf[] {
  const s = 740 + v * 9, y = buf(1.1);
  const thump = (at: number, g: number, f: number): void => { add(y, glide(0.25, (t) => f + 50 * Math.exp(-t / 0.02), decay(0.055, 0.004)), at, g); add(y, filt(burst(0.2, s + at * 100, 0.03, 0.003), 'lp', 650), at, g * 1.3); };
  add(y, cloth(s, 0.5), 0, 0.5); thump(0.16 + v * 0.03, 0.6, 62); thump(0.4, 1, 48); thump(0.58, 0.3, 70); add(y, cloth(s + 1, 0.4), 0.42, 0.45);
  return [fade(y, 0.01, 0.3)];
}

/* ---------------------------------------------------------------- world one-shots */
function thunder(v: number): Buf[] {
  const len = 9, near = v === 0;
  return [0, 1].map((ch) => {
    const s = 800 + v * 19, r = rng(s), n = noise(len, s + ch * 3 + 1), y = buf(len), hits: [number, number, number][] = [];
    for (let i = 0; i < 16; i++) hits.push([r() ** 1.6 * 5, 0.12 + r() * 0.7, 0.25 + r() * 0.75]);
    add(y, mul(sweep(n, 'lp', (t) => 70 + (near ? 900 : 260) * Math.exp(-t / 1.4), 0.7), (t) => { let e = 0; for (const [a, d, g] of hits) if (t > a) e += g * (1 - Math.exp(-(t - a) / 0.03)) * Math.exp(-(t - a) / d); return e * Math.exp(-t / 3.4) + 0.12 * Math.exp(-t / 2.6); }), 0, 2.2);
    if (near) for (let i = 0; i < 26; i++) add(y, filt(burst(0.12, s + i, 0.01 + r() * 0.02), 'hp', 500), r() ** 2 * 0.55, 0.5 * r());
    return fade(filt(saturate(unit(y, 1), 1.5), 'hp', 26), 0.004, 2);
  });
}
/** Two-tone tyfon horn: sawtooth reed through horn resonances, with its own harbour echo */
function horn(): Buf[] {
  const len = 4.4, dry = buf(len), r = rng(71);
  for (const [f, g] of [[87, 1], [110.4, 0.75], [174.6, 0.25]] as const) {
    let p = 0, drift = 0;
    for (let i = 0; i < dry.length; i++) {
      const t = i / 48000;
      drift += (r() - 0.5) * 0.002 - drift * 0.0004;
      const pitch = f * (1 - 0.05 * Math.exp(-t / 0.09) - (t > 3.7 ? (t - 3.7) * 0.09 : 0) + drift * 0.02);
      p = (p + pitch / 48000) % 1;
      dry[i]! += g * Math.tanh(4 * Math.sin(TAU * p) + 1.4) * 0.5;
    }
  }
  mul(dry, (t) => Math.min(1, t / 0.13) * (t > 3.8 ? Math.exp(-(t - 3.8) / 0.1) : 1) * (0.96 + 0.04 * Math.sin(t * 38)));
  add(dry, mul(filt(noise(len, 72), 'bp', 700, 0.6), (t) => 0.12 * Math.min(1, t / 0.1) * (t > 3.8 ? Math.exp(-(t - 3.8) / 0.1) : 1)));
  let d = filt(filt(filt(filt(dry, 'hp', 60), 'peak', 260, 1.2, 7), 'peak', 620, 1.5, 5), 'lp', 1700, 0.6);
  d = unit(d, 0.8);
  const ir = impulse('valley');
  return [0, 1].map((c) => { const y = buf(7.5); add(y, d, 0, 1); add(y, unit(convolve(d, ir[c]!), 0.38), 0.05); return fade(y, 0, 1.2); });
}
function bark(v: number): Buf[] {
  const r = rng(90 + v), one = (s: number): Buf => {
    const len = 0.2 + r() * 0.05, f0 = 330 + r() * 130, y = buf(len);
    let p = 0;
    for (let i = 0; i < y.length; i++) { const t = i / 48000, u = t / len; p += (f0 * (0.75 + 0.6 * Math.sin(Math.PI * Math.min(1, u * 1.3)))) / 48000; y[i] = (2 * (p % 1) - 1) * Math.sin(Math.PI * u ** 0.6) ** 1.2; }
    add(y, mul(noise(len, s), (t) => 0.5 * Math.sin((Math.PI * t) / len)));
    return add(add(filt(y, 'bp', 760, 2), filt(y, 'bp', 1500, 2.5), 0, 0.8), filt(y, 'bp', 2700, 3), 0, 0.35);
  };
  const y = buf(1.1);
  add(y, one(91 + v)); if (v !== 1) add(y, one(95 + v), 0.42, 0.85);
  return [fade(filt(y, 'hp', 250), 0.002, 0.1)];
}
/** Rotating mechanical siren, periodic */
function alarm(): Buf[] {
  const len = 6, y = buf(len), f = (t: number): number => 455 + 175 * Math.sin((TAU * t) / 3 - 1.57);
  let p = 0, total = 0;
  for (let i = 0; i < y.length; i++) total += f(i / 48000) / 48000;
  const k = Math.round(total) / total;
  for (let i = 0; i < y.length; i++) { p = (p + (f(i / 48000) * k) / 48000) % 1; y[i] = Math.tanh(3 * Math.sin(TAU * p)) + 0.4 * Math.sin(TAU * p * 2); }
  return [cyc(y, (x) => filt(filt(filt(x, 'hp', 300), 'peak', 1100, 1.2, 6), 'lp', 2600))];
}
/** One babbling voice: glottal pulses through wandering vowel formants */
function voice(seconds: number, seed: number, f0: number, excited: number, wrap = true): Buf {
  const r = rng(seed), y = buf(seconds), V = [[730, 1090, 2440], [530, 1840, 2480], [300, 2290, 3010], [570, 840, 2410], [440, 1020, 2240], [300, 870, 2240], [660, 1720, 2410]];
  let at = r() * 0.4;
  while (at < seconds) {
    const phrase = 0.7 + r() * 2.2;
    for (let e = at + phrase; at < e && at < seconds;) {
      const len = 0.09 + r() * 0.13, a = V[Math.floor(r() * 7)]!, b = V[Math.floor(r() * 7)]!, x = buf(len), base = f0 * (0.88 + r() * 0.3 + excited * r() * 0.6), slope = (r() - 0.55) * 0.3;
      let p = 0;
      for (let i = 0; i < x.length; i++) { const u = i / x.length; p += (base * (1 + slope * u)) / 48000; const g = p % 1; x[i] = (g < 0.4 ? Math.sin((Math.PI * g) / 0.4) : 0) - 0.25 + (r() - 0.5) * 0.12; }
      const o = buf(len);
      for (let k = 0; k < 3; k++) add(o, sweep(x, 'bp', (t) => a[k]! + ((b[k]! - a[k]!) * t) / len, 5 + k * 2), 0, [1, 0.6, 0.28][k]);
      add(y, mul(o, (t) => Math.sin((Math.PI * t) / len) ** 0.7), at, 0.5 + r() * 0.5, wrap);
      if (r() < 0.35) add(y, mul(filt(noise(0.07, seed + at * 100), 'hp', 3200), (t) => Math.sin((Math.PI * t) / 0.07)), at + len, 0.05, wrap);
      at += len * (0.85 + r() * 0.4);
    }
    at += (0.3 + r() * 2) * (1 - excited * 0.8);
  }
  return y;
}
function crowd(seconds: number, seed: number, voices: number, excited: number, wrap = true): Buf[] {
  const l = buf(seconds), rr = buf(seconds), r = rng(seed);
  for (let i = 0; i < voices; i++) {
    const v = filt(voice(seconds, seed + i * 7, r() > 0.45 ? 105 + r() * 40 : 185 + r() * 60, excited, wrap), 'lp', 1500 + r() * 2600), p = r(), g = 0.35 + r() * r();
    add(l, v, 0, g * Math.cos(p * 1.57)); add(rr, v, 0, g * Math.sin(p * 1.57));
  }
  return [l, rr].map((x) => filt(x, 'hp', 140));
}
function panic(): Buf[] {
  const c = crowd(5, 1200, 9, 1, false);
  const r = rng(1201);
  for (let i = 0; i < 5; i++) {
    const len = 0.6 + r() * 0.7, f = 620 + r() * 420, y = buf(len);
    let p = 0;
    for (let k = 0; k < y.length; k++) { const u = k / y.length; p += (f * (0.8 + 0.4 * Math.sin(Math.PI * u) + 0.012 * Math.sin(k / 900))) / 48000; y[k] = Math.tanh(2.5 * Math.sin(TAU * p) + (r() - 0.5) * 0.6) * Math.sin(Math.PI * u) ** 0.6; }
    const s = add(filt(y, 'bp', 1250, 1.6), filt(y, 'bp', 2900, 2), 0, 0.7), at = 0.1 + r() * 2.8;
    add(c[0]!, s, at, 0.1 + r() * 0.1); add(c[1]!, s, at + 0.004, 0.1 + r() * 0.1);
  }
  const ir = impulse('urban');
  return normalize(c.map((x, i) => fade(add(mul(x.slice(), 1), convolve(x, ir[i]!).slice(0, x.length), 0, 0.5), 0.05, 1.4)));
}

/* ---------------------------------------------------------------- beds (periodic, stereo) */
const BED = 16;
const lfo = (t: number, len: number, parts: [number, number, number][]): number => { let v = 0; for (const [n, a, p] of parts) v += a * Math.sin((TAU * n * t) / len + p); return v; };
const stereo = (f: (ch: number) => Buf): Stereo => [f(0), f(1)];
const beds = {
  wind: () => stereo((ch) => {
    const m = (t: number): number => lfo(t % BED, BED, [[1, 0.35, ch * 0.7], [2, 0.3, 2 + ch], [3, 0.2, 4], [7, 0.1, 1 + ch * 2]]), n = pink(BED, 900 + ch);
    const low = mul(cyc(n, (x) => sweep(x, 'lp', (t) => 260 + 170 * m(t), 0.6)), (t) => 0.7 + 0.5 * m(t));
    const mid = mul(cyc(pink(BED, 910 + ch), (x) => sweep(x, 'bp', (t) => 620 + 330 * m(t), 1.2)), (t) => 0.4 + 0.5 * Math.max(0, 0.4 + m(t)) ** 1.6);
    const leaves = mul(cyc(noise(BED, 920 + ch), (x) => filt(filt(x, 'hp', 2400), 'lp', 7000)), (t) => 0.03 * Math.max(0, 0.45 + m(t)) ** 2);
    return add(add(low, mid, 0, 0.8), leaves);
  }),
  rain: () => stereo((ch) => {
    const r = rng(930 + ch), y = cyc(noise(BED, 931 + ch), (x) => add(mul(filt(filt(x, 'hp', 900), 'lp', 9000, 0.5), 0.16), filt(x, 'bp', 480, 0.5), 0, 0.05));
    for (let i = 0; i < BED * 130; i++) { const f = 900 + r() * r() * 6500; add(y, mul(modal(0.012, [[f, 0.0012 + r() * 0.0016, 1]], i), 1), r() * BED, 0.05 + 0.35 * r() ** 4, true); }
    return y;
  }),
  birds: () => stereo((ch) => {
    const r = rng(941), y = buf(BED);
    for (let k = 0; k < 15; k++) {
      const at = r() * BED, base = 2300 + r() * 2900, notes = 2 + Math.floor(r() * 6), len = 0.05 + r() * 0.12, gap = len + 0.02 + r() * 0.12, dir = r() - 0.5, tr = 14 + r() * 26, pan = r(), g = (0.08 + r() * 0.35) * (ch ? pan : 1 - pan);
      for (let n = 0; n < notes; n++) { const wob = r() * 0.1; add(y, glide(len, (t) => base * (1 + dir * 0.5 * (t / len) + wob + 0.05 * Math.sin(TAU * tr * t)), (t) => Math.sin((Math.PI * t) / len) ** 1.3), at + n * gap, g * (0.8 + r() * 0.2), true); }
    }
    return add(y, cyc(y, (x) => { const d = buf(x.length / 48000); for (const [a, q] of [[0.09, 0.25], [0.17, 0.18], [0.31, 0.12]] as const) add(d, filt(x, 'lp', 3000), a + ch * 0.013, q); return d; }));
  }),
  crickets: () => stereo((ch) => {
    const r = rng(951), y = buf(BED);
    for (let c = 0; c < 9; c++) {
      const f = 3900 + r() * 1300, n = Math.round(BED * (1.4 + r() * 1.3)), pulses = 3 + Math.floor(r() * 2), off = r(), pan = r(), g = (0.05 + r() * 0.22) * (ch ? pan : 1 - pan), rest = r() * BED;
      for (let i = 0; i < n; i++) { const at = ((i + off) / n) * BED; if (Math.abs(at - rest) < 1) continue; for (let p = 0; p < pulses; p++) add(y, glide(0.017, () => f, (t) => Math.sin((Math.PI * t) / 0.017) ** 1.4), at + p * 0.026, g, true); }
    }
    for (let i = 0; i < y.length; i++) y[i]! += 0.012 * Math.sin((TAU * Math.round(4620 * BED) * i) / y.length) * (0.7 + 0.3 * Math.sin((TAU * Math.round(41 * BED) * i) / y.length));
    return y;
  }),
  city: () => stereo((ch) => {
    const y = mul(cyc(pink(BED, 960 + ch), (x) => add(filt(x, 'lp', 210), filt(x, 'bp', 520, 0.6), 0, 0.22)), 1), r = rng(961);
    for (let i = 0; i < 6; i++) { const len = 3 + r() * 3, pan = r(), q = 480 + r() * 500, n = noise(len, 970 + i); add(y, mul(sweep(n, 'bp', (t) => q * (1.15 - (0.3 * t) / len), 0.7), (t) => Math.sin((Math.PI * t) / len) ** 3), r() * BED, 0.1 * (0.4 + (ch ? pan : 1 - pan)), true); }
    return y;
  }),
  crowd: () => crowd(BED, 1000, 18, 0),
  water: () => stereo((ch) => {
    const m = (t: number): number => lfo(t % BED, BED, [[3, 0.35, ch], [5, 0.3, 2 + ch * 0.6], [8, 0.2, 1]]), r = rng(981 + ch);
    const y = mul(cyc(pink(BED, 980 + ch), (x) => sweep(x, 'lp', (t) => 900 + 650 * m(t), 0.6)), (t) => 0.55 + 0.45 * m(t));
    for (let i = 0; i < 90; i++) add(y, bubble(990 + i + ch * 100), r() * BED, 0.03 + r() * 0.05, true);
    return y;
  }),
  industrial: () => stereo((ch) => {
    const y = mul(cyc(pink(BED, 1010 + ch), (x) => add(add(filt(x, 'lp', 160), filt(x, 'bp', 340, 3), 0, 0.35), filt(x, 'bp', 1150, 2), 0, 0.12)), 0.8), r = rng(1011);
    for (const [f, g] of [[50, 0.05], [100, 0.09], [150, 0.02], [200, 0.03], [300, 0.018], [48.5, 0.04]] as const) for (let i = 0; i < y.length; i++) y[i]! += g * Math.sin((TAU * f * BED * i) / y.length + ch * 0.5);
    for (let i = 0; i < 5; i++) { const b = 260 + r() * 500; add(y, filt(modal(1.4, [[b, 0.22, 0.4], [b * 1.58, 0.16, 0.3], [b * 2.4, 0.1, 0.2]], i), 'lp', 1400), r() * BED, 0.07 * (ch ? r() : 1 - r() * 0.5), true); }
    return y;
  }),
  /** Tension drone: detuned low fifths, slow filter breathing, a distant metallic air. Whole cycles only, so the loop is exact. */
  music: () => stereo((ch) => {
    const L = 24, y = buf(L), hz = (f: number): number => Math.round(f * L) / L;
    for (const [f, g, k] of [[36.7, 0.5, 1], [36.83, 0.45, 2], [55, 0.3, 1], [55.13, 0.26, 3], [73.4, 0.16, 2], [110.2, 0.06, 3], [87.3, 0.07, 1]] as const)
      for (let i = 0; i < y.length; i++) { const t = i / 48000; let v = 0; for (let h = 1; h < 6; h++) v += Math.sin(TAU * hz(f) * h * t + ch * 0.6 * h) / (h * h); y[i]! += g * v * (0.7 + 0.3 * Math.sin((TAU * k * t) / L + f)); }
    add(y, mul(cyc(pink(L, 1020 + ch), (x) => sweep(x, 'bp', (t) => 420 + 190 * Math.sin((TAU * (t % L)) / L + ch), 9)), (t) => 0.2 * (0.5 + 0.5 * Math.sin((TAU * 2 * t) / L + 1))));
    return cyc(y, (x) => filt(x, 'lp', 620));
  }),
};

/* ---------------------------------------------------------------- machine loops (periodic, mono) */
/** Firing pulses at a whole number per loop with cylinder-to-cylinder variation */
function firing(len: number, rate: number, cylinders: number, tau: number, seed: number, jitter = 0.012): Buf {
  const n = Math.round(len * rate / cylinders) * cylinders, y = buf(len), r = rng(seed), g = Array.from({ length: cylinders }, () => 0.75 + r() * 0.25);
  for (let i = 0; i < n; i++) add(y, mul(noise(tau * 5, seed + (i % 24)), (t) => 0.35 * Math.exp(-t / tau)), ((i + (r() - 0.5) * jitter) / n) * len, g[i % cylinders]!, true), add(y, blast(tau * 6, tau * 0.8), (i / n) * len, g[i % cylinders]!, true);
  return y;
}
const body = (x: Buf, peaks: [number, number, number][], lp: number, hp = 38): Buf => cyc(x, (y) => { let o = filt(filt(y, 'hp', hp), 'lp', lp, 0.6); for (const [f, q, g] of peaks) o = filt(o, 'peak', f, q, g); return o; });
const loops = {
  engine: () => { const L = 6, y = body(firing(L, 38, 6, 0.006, 1100), [[78, 1.4, 8], [210, 2, 5], [640, 1.5, 4]], 2100); add(y, cyc(noise(L, 1101), (x) => filt(x, 'bp', 1700, 0.8)), 0, 0.05); return [saturate(unit(y, 1), 1.4)]; },
  generator: () => { const L = 6, y = body(firing(L, 25, 2, 0.007, 1110), [[100, 3, 9], [330, 2, 5], [900, 1.5, 4]], 2600); for (let i = 0; i < y.length; i++) y[i]! += 0.05 * Math.sin((TAU * 100 * L * i) / y.length) + 0.02 * Math.sin((TAU * 300 * L * i) / y.length); add(y, cyc(noise(L, 1111), (x) => filt(x, 'bp', 820, 0.8)), 0, 0.09); return [unit(y)]; },
  train: () => {
    const L = 9, y = unit(cyc(pink(L, 1120), (x) => add(filt(x, 'lp', 190), filt(x, 'bp', 760, 0.8), 0, 0.5)), 0.7), r = rng(1121);
    for (let i = 0; i < 6; i++) for (const o of [0, 0.19, 0.74, 0.93]) { const k = unit(add(filt(burst(0.18, 1122 + i, 0.022, 0.001), 'lp', 1300), modal(0.18, [[92, 0.05, 1], [410, 0.02, 0.4], [1270, 0.012, 0.25]], i)), 0.6 + r() * 0.2); add(y, k, i * 1.5 + o, 1, true); }
    for (const f of [2130, 2875]) add(y, mul(cyc(noise(L, f), (x) => filt(x, 'bp', f, 30)), (t) => 0.8 * Math.max(0, Math.sin((TAU * 2 * t) / L + f)) ** 3));
    return [y];
  },
  crane: () => { const L = 6, y = buf(L); for (const [f, g] of [[118, 0.4], [236, 0.25], [471, 0.2], [944, 0.12], [1416, 0.05]] as const) for (let i = 0; i < y.length; i++) { const t = i / 48000; y[i]! += g * Math.sin(TAU * Math.round(f * L) * (i / y.length) + 0.8 * Math.sin((TAU * 7 * L * t) / L)); } add(y, cyc(noise(L, 1130), (x) => filt(x, 'bp', 950, 1)), 0, 0.12); for (let i = 0; i < 18; i++) add(y, clack(1131 + (i % 5), 520, 0.14), (i / 18) * L, 0.1, true); return [body(unit(y), [[240, 2, 4]], 2600, 70)]; },
  boat: () => { const L = 6, y = unit(body(firing(L, 62, 4, 0.004, 1140), [[125, 2, 7], [420, 1.6, 6], [1150, 1.4, 4]], 3000), 0.8); add(y, mul(cyc(pink(L, 1141), (x) => filt(filt(x, 'hp', 350), 'lp', 4200)), (t) => 0.55 + 0.2 * Math.sin((TAU * 5 * t) / L) + 0.15 * Math.sin((TAU * 8 * t) / L)), 0, 0.5); return [y]; },
  helicopter: () => {
    const L = 6, n = 66, y = buf(L);
    for (let i = 0; i < n; i++) { add(y, unit(add(filt(blast(0.09, 0.006), 'lp', 420), filt(burst(0.09, 1150 + (i % 7), 0.014, 0.002), 'lp', 900), 0, 0.5)), (i / n) * L, i % 2 ? 0.9 : 1, true); }
    add(y, mul(cyc(pink(L, 1151), (x) => filt(x, 'bp', 520, 0.5)), (t) => 0.5 + 0.5 * Math.sin((TAU * n * t) / L)), 0, 0.5);
    for (const [f, g] of [[1180, 0.02], [2360, 0.014], [412, 0.03]] as const) for (let i = 0; i < y.length; i++) y[i]! += g * Math.sin((TAU * f * L * i) / y.length);
    return [cyc(y, (x) => filt(x, 'hp', 30))];
  },
  machinery: () => {
    const L = 6, y = mul(cyc(pink(L, 1160), (x) => add(filt(x, 'lp', 240), filt(x, 'bp', 880, 1.4), 0, 0.4)), 0.7);
    for (let i = 0; i < y.length; i++) y[i]! += 0.07 * Math.sin((TAU * 74 * L * i) / y.length) + 0.04 * Math.sin((TAU * 148 * L * i) / y.length);
    for (let i = 0; i < 4; i++) { add(y, unit(add(clack(1161 + i, 330, 0.3, 2), glide(0.25, (t) => 55 + 40 * Math.exp(-t / 0.02), decay(0.06, 0.002)))), i * 1.5, 0.55, true); add(y, mul(filt(noise(0.4, 1165), 'hp', 1800), (t) => Math.sin((Math.PI * t) / 0.4) ** 2), i * 1.5 + 0.7, 0.05, true); }
    return [y];
  },
};
/**
 * Rooftop party heard from another building: an original 8-bar house loop at 120 bpm in A minor.
 * Mostly the sub and kick survive the distance; chords and hats are smeared by the room.
 */
function party(): Buf[] {
  const beat = 0.5, L = 32 * beat, dry = buf(L), bass = buf(L), wet = buf(L), r = rng(1300), hz = (m: number): number => 440 * 2 ** ((m - 69) / 12);
  const kick = saturate(glide(0.34, (t) => 46 + 120 * Math.exp(-t / 0.022), decay(0.1, 0.001)), 1.6);
  const saw = (f: number, len: number, env: (t: number) => number): Buf => { const y = buf(len); for (const d of [0.996, 1, 1.0045]) { let p = 0.31 * d; for (let i = 0; i < y.length; i++) { p = (p + (f * d) / 48000) % 1; y[i]! += (p * 2 - 1) * 0.33 * env(i / 48000); } } return y; };
  const roots = [45, 45, 41, 41, 48, 48, 43, 43], thirds = [3, 3, 4, 4, 4, 4, 4, 4];
  for (let b = 0; b < 32; b++) {
    const bar = b >> 2, root = roots[bar]!;
    if (!(bar === 7 && b % 4 === 3)) add(dry, kick, b * beat, 0.95, true);
    add(wet, filt(burst(0.09, 1301 + (b % 3), 0.022), 'hp', 6000), (b + 0.5) * beat, 0.35, true);
    if (b % 2) { const c = burst(0.2, 1305 + (b % 4), 0.045); add(wet, filt(c, 'bp', 1500, 0.8), b * beat, 0.7, true); }
    for (const [o, n] of [[0.5, 0], [0.75, b % 4 === 3 ? 12 : 0], ...(b % 4 === 2 ? [[0.25, 7]] : [])] as [number, number][]) add(bass, sweep(saw(hz(root - 12 + n), 0.22, (t) => Math.min(1, t / 0.004) * Math.exp(-t / 0.13)), 'lp', (t) => 140 + 620 * Math.exp(-t / 0.05), 1.1), (b + o) * beat, 0.8, true);
    if (b % 4 === 0 || b % 4 === 2) for (const n of [12, 12 + thirds[bar]!, 19, 22]) add(wet, sweep(saw(hz(root + n), 0.42, (t) => Math.min(1, t / 0.006) * Math.exp(-t / 0.16)), 'lp', (t) => 500 + 1900 * Math.exp(-t / 0.09), 0.9), (b + (b % 4 === 2 ? 0.75 : 0)) * beat, 0.2, true);
    if (bar % 2 && b % 4 !== 0) { const n = [24, 31, 27, 29][Math.floor(r() * 4)]!; add(wet, glide(0.3, () => hz(root + (n === 27 ? 24 + thirds[bar]! : n)), decay(0.1, 0.004)), (b + (r() > 0.5 ? 0.5 : 0)) * beat, 0.12, true); }
  }
  const out = add(add(dry, bass, 0, 0.7), wet, 0, 0.8), ir = impulse('urban');
  const room = buf(L);
  add(room, convolve(out, ir[0]!), 0, 1, true);
  return [cyc(add(mul(out, 1), unit(room, 0.5)), (x) => filt(filt(x, 'lp', 1500, 0.6), 'lowshelf', 110, 0.7, 4))];
}

/* ---------------------------------------------------------------- interface */
const pad = (freqs: number[], len: number, attack: number, tau: number): Stereo => stereo((ch) => {
  const y = buf(len);
  freqs.forEach((f, i) => { for (const [h, g] of [[1, 1], [2, 0.22], [3, 0.07]] as const) add(y, glide(len, () => f * h * (1 + (ch ? 0.0012 : -0.0012)), (t) => (1 - Math.exp(-t / attack)) * Math.exp(-t / tau)), i * 0.05, (g * 0.3) / Math.sqrt(i + 1)); });
  return y;
});
const roomy = (c: Buf[], g: number): Buf[] => { const ir = impulse('valley'); return c.map((x, i) => { const y = buf(x.length / 48000 + 1.6); add(y, x); add(y, unit(convolve(x, ir[i % 2]!), g * peakOf(x))); return fade(filt(y, 'hp', 40), 0.002, 1); }); };

/** id → [variants, generator, stays-a-loop] */
export const SYNTH: Record<string, [number, Gen, boolean?]> = {
  'shot-body': [2, shotBody],
  'shot-suppressed': [2, suppressed],
  'bolt-open': [2, (v) => [fade(mix(0.42, [clack(200 + v, 920), 0, 0.7], [slide(210 + v, 0.15, 1500, 2700), 0.09, 0.5], [clack(220 + v, 640), 0.235, 1]), 0, 0.1)]],
  'bolt-close': [2, (v) => [fade(mix(0.42, [slide(230 + v, 0.13, 2600, 1500), 0, 0.5], [clack(240 + v, 710), 0.125, 0.9], [clack(250 + v, 1040, 0.16, 1.4), 0.225, 0.9]), 0, 0.1)]],
  'bolt-cycle': [1, () => [fade(mix(1.1, [clack(200, 920), 0, 0.7], [slide(210, 0.15, 1500, 2700), 0.12, 0.5], [clack(220, 640), 0.28, 1], [slide(230, 0.13, 2600, 1500), 0.5, 0.5], [clack(240, 710), 0.64, 0.9], [clack(250, 1040, 0.16, 1.4), 0.8, 0.9]), 0, 0.1)]],
  'mag-out': [1, () => [fade(mix(0.5, [tick(260, 1500), 0, 0.8], [slide(261, 0.2, 900, 1500), 0.05, 0.4], [clack(262, 480), 0.24, 0.5]), 0, 0.1)]],
  'mag-in': [1, () => [fade(mix(0.5, [slide(263, 0.18, 1500, 900), 0, 0.4], [clack(264, 560, 0.2, 2), 0.18, 1], [tick(265, 1900), 0.215, 0.8]), 0, 0.1)]],
  'dry-fire': [1, () => [mix(0.16, [clack(270, 1450, 0.14, 0.5), 0.002, 1])]],
  'turret-click': [3, (v) => [tick(280 + v, 2300 + v * 60)]],
  zoom: [2, (v) => [fade(mix(0.22, [filt(slide(290 + v, 0.18, 700, 1100), 'lp', 2500), 0, 0.7], [tick(292, 1100), 0.17, 0.12]), 0.01, 0.05)]],
  cloth: [3, (v) => [cloth(310 + v, 0.45)]],
  crawl: [2, (v) => [add(cloth(320 + v, 0.8), grains(325 + v, 0.75, 60, 1500, 0.8, 0.006, (u) => u * 0.9), 0.02, 0.35)]],
  'casing-hard': [3, (v) => casing('hard', v)], 'casing-metal': [2, (v) => casing('metal', v)], 'casing-wood': [2, (v) => casing('wood', v)], 'casing-soft': [2, (v) => casing('soft', v)],
  'breath-in': [2, (v) => breath(1.15 + v * 0.12, 330 + v, true, 0.7)],
  'breath-out': [2, (v) => breath(1.35 + v * 0.15, 335 + v, false, 0.8)],
  'breath-gasp': [1, () => { const y = buf(2.1); add(y, unit(breath(0.62, 340, true, 1.3)[0]!, 1)); add(y, unit(breath(0.75, 341, false, 1.3)[0]!, 0.75), 0.66); add(y, unit(breath(0.55, 342, true, 1)[0]!, 0.45), 1.45); return [y]; }],
  heartbeat: [1, heartbeat],
  'radio-open': [1, () => squelch(true)], 'radio-close': [1, () => squelch(false)], 'radio-bed': [1, radioBed, true],
  'range-beep': [1, () => { const y = buf(0.2); for (const at of [0, 0.085]) add(y, glide(0.05, () => 3150, (t) => Math.min(1, t / 0.002) * Math.min(1, (0.05 - t) / 0.004)), at, 0.4); return [y]; }],
  'glass-break': [2, glassBreak],
  'bullet-crack': [2, crack], 'bullet-fly': [1, fly], 'body-fall': [2, bodyFall],
  'flesh-hit': [3, (v) => flesh('hit', v)], 'limb-torn': [3, (v) => flesh('torn', v)], 'gore-drop': [3, (v) => flesh('drop', v)],
  thunder: [3, thunder], 'ship-horn': [1, horn], 'dog-bark': [3, bark], alarm: [1, alarm, true], 'crowd-panic': [1, panic],
  'ui-hover': [1, () => [mul(tick(400, 1700), 0.5)]],
  'ui-click': [1, () => [mix(0.09, [tick(401, 950), 0, 1], [glide(0.05, () => 190, decay(0.01, 0.001)), 0, 0.6])]],
  'ui-confirm': [1, () => roomy([mix(0.4, [clack(403, 610, 0.16, 1.6), 0, 0.5], [clack(404, 880, 0.14), 0.075, 0.4], [glide(0.35, () => 73.4, decay(0.12, 0.003)), 0.07, 0.6])], 0.12)],
  'ui-back': [1, () => [mix(0.12, [tick(405, 700), 0, 0.9], [glide(0.07, () => 130, decay(0.014, 0.001)), 0.004, 0.6]) ]],
  success: [1, () => roomy(pad([73.42, 110, 146.83, 220, 293.66], 3.4, 0.09, 1.1), 0.5)],
  fail: [1, () => roomy(stereo((ch) => add(pad([51.9, 77.8, 82.4], 3, 0.03, 0.9)[ch]!, glide(1.2, (t) => 38 + 40 * Math.exp(-t / 0.05), decay(0.35, 0.002)), 0, 0.6)), 0.4)],
};
for (const k of ['dirt', 'grass', 'sand', 'snow', 'rock', 'metal', 'wood', 'water'] as const) SYNTH[`step-${k}`] = [4, (v) => step(k, v)];
for (const k of ['soft', 'snow', 'stone', 'metal', 'wood', 'water', 'flesh'] as const) SYNTH[`impact-${k}`] = [k === 'stone' ? 4 : 2, (v) => impact(k, v)];
for (const k of ['open', 'urban', 'valley', 'indoor'] as const) SYNTH[`tail-${k}`] = [1, () => shotTail(shotBody(0), k)];
for (const [k, g] of Object.entries(beds)) SYNTH[`bed-${k}`] = [1, g, true];
for (const [k, g] of Object.entries(loops)) SYNTH[`loop-${k}`] = [1, g, true];
SYNTH['loop-music-party'] = [1, party, true];

/** Render `id` (without variant suffix); normalised, DC-free */
export function synth(id: string, variant = 0): { channels: Buf[]; loop: boolean } | null {
  const e = SYNTH[id];
  if (!e) return null;
  const channels = e[1](variant % e[0]);
  if (!e[2]) for (const c of channels) fade(c, 0, 0.01);
  return { channels: normalize(channels, e[2] ? 0.7 : 0.89), loop: !!e[2] };
}
export { resample };
