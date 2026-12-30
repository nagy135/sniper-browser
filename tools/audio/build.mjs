#!/usr/bin/env node
/**
 * Builds public/assets/audio and src/audio/manifest.ts from CC0 recordings (in .cache/audio/src, see docs/CREDITS.md) layered with
 * the procedural sounds in src/audio/synth.ts. Usage: node tools/audio/build.mjs [id-prefix …]
 * A recipe whose recording is missing falls back to the synth layer.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { add, buf, convolve, cyc, fade, filt, impulse, loopify, mul, normalize, peakOf, resample, saturate, SR, sweep } from '../../src/audio/dsp.ts';
import { chest, SYNTH, synth } from '../../src/audio/synth.ts';

const root = new URL('../../', import.meta.url).pathname, SRC = `${root}.cache/audio/src/`, WAV = `${root}.cache/audio/wav/`, OUT = `${root}public/assets/audio/`;
const LOOP_PAD = 0.15;
mkdirSync(WAV, { recursive: true }); mkdirSync(OUT, { recursive: true });

/* ------------------------------------------------------------ helpers */
/** Decode part of a recording to two 48 kHz channels */
function rec(path, { at = 0, len, rate = 1, hp, lp, af } = {}) {
  const f = SRC + path;
  if (!existsSync(f)) throw new Error(`missing ${path}`);
  const args = ['-v', 'fatal', '-i', f, '-ss', String(at), ...(len ? ['-t', String(len * rate)] : []), ...(af ? ['-af', af] : []), '-ac', '2', '-ar', '48000', '-f', 'f32le', '-'];
  const r = spawnSync('ffmpeg', args, { maxBuffer: 1 << 30 }).stdout, n = r.length >> 3, dv = new DataView(r.buffer, r.byteOffset);
  if (!n) throw new Error(`no audio in ${path}`);
  let c = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { c[0][i] = dv.getFloat32(i * 8, true); c[1][i] = dv.getFloat32(i * 8 + 4, true); }
  return c.map((x) => { let y = rate === 1 ? x : resample(x, rate); if (hp) y = filt(y, 'hp', hp); if (lp) y = filt(y, 'lp', lp); return y; });
}
/** Trim to the first transient */
function onset(c, pre = 0.002, th = 0.12) {
  const p = peakOf(...c) * th; let i = 0;
  while (i < c[0].length && Math.abs(c[0][i]) < p && Math.abs(c[1]?.[i] ?? 0) < p) i++;
  return c.map((x) => x.slice(Math.max(0, i - Math.round(pre * SR))));
}
const hit = (path, o = {}) => { let c = onset(normalize(rec(path, o)), o.pre, o.th); if (o.cut) c = c.map((x) => fade(x.slice(0, o.cut * SR), 0, o.fade ?? Math.min(0.12, o.cut * 0.4))); return o.mono === false ? c : [mono(c)]; };
const mono = (c) => { const y = c[0].slice(); if (c[1]) for (let i = 0; i < y.length; i++) y[i] = (y[i] + c[1][i]) / 2; return y; };
const syn = (id, v = 0) => synth(id, v).channels;
/** Layer [channels, at, gain]… */
const layer = (seconds, ...ls) => { const ch = Math.max(...ls.map(([c]) => c.length)); return Array.from({ length: ch }, (_, k) => { const y = buf(seconds); for (const [c, at = 0, g = 1] of ls) add(y, c[k] ?? c[0], at, g); return fade(y, 0, Math.min(0.1, seconds * 0.2)); }); };
const map = (c, f) => c.map((x, i) => f(x, i));
const loop = (c, x) => map(c, (y) => loopify(y, x));
/** Mix periodic `b` under periodic `a`; if the lengths differ, `b` gets its own crossfade so the result stays periodic */
const wrapMix = (a, b, g) => map(a, (x, i) => {
  let s = b[i] ?? b[0];
  if (s.length !== x.length) { const f = SR, long = new Float32Array(x.length + f); for (let k = 0; k < long.length; k++) long[k] = s[k % s.length]; s = loopify(long, 1); }
  const y = x.slice(); for (let k = 0; k < y.length; k++) y[k] += s[k] * g; return y;
});
const level = (c, rmsDb) => { let e = 0; for (const x of c) for (const s of x) e += s * s; const r = Math.sqrt(e / c.length / c[0].length); return map(c, (x) => mul(x, 10 ** (rmsDb / 20) / r)); };
/** Even out slow level changes of a field recording before looping */
const steady = (c, tau = 1.2, amount = 0.6) => { const m = mono(c), n = Math.round(0.05 * SR), env = []; for (let i = 0; i < m.length; i += n) { let e = 0; for (let j = i; j < Math.min(m.length, i + n); j++) e += m[j] ** 2; env.push(Math.sqrt(e / n) + 1e-6); } const w = Math.round(tau / 0.05), sm = env.map((_, i) => { const s = env.slice(Math.max(0, i - w), i + w + 1); return s.reduce((a, b) => a + b) / s.length; }), avg = sm.reduce((a, b) => a + b) / sm.length; return map(c, (x) => { const y = x.slice(); for (let i = 0; i < y.length; i++) { const p = i / n, j = Math.min(sm.length - 1, Math.floor(p)), k = Math.min(sm.length - 1, j + 1), s = sm[j] + (sm[k] - sm[j]) * (p - j); y[i] *= (avg / s) ** amount; } return y; }); };

/* ------------------------------------------------------------ recipes */
const T = 'ffsl/w/';
/** One round of the .30-06 Tikka, with a synthetic chest layer the microphones' distance could not capture */
function rifle(v) {
  const near = onset(rec(`${T}W_29P.wav`, { at: v ? 5.6 : 0.5, len: 1.6, hp: 30 }), 0.0012, 0.1), rear = onset(rec(`${T}W_26.wav`, { at: 0.7, len: 0.4, hp: 90 }), 0.0012, 0.1), mid = onset(rec(`${T}W_24P.wav`, { at: v ? 5.3 : 0.7, len: 1.6, hp: 60 }), 0.0012, 0.1);
  const n = [normalize(near, 1), normalize(rear, 1), normalize(mid, 1)];
  return normalize(map([0, 1], (_, c) => {
    const y = buf(1.05);
    add(y, n[0][c], 0, 1); add(y, n[1][c], 0, 0.55); add(y, mul(n[2][c].slice(0, 0.5 * SR), (t) => Math.exp(-t / 0.1)), 0.0003, 0.6);
    add(y, mul(chest(v), (t) => Math.exp(-t / 0.11)), 0.0014, 0.44);
    add(y, filt(syn('shot-body', v)[c], 'hp', 160), 0, 0.3);
    // the range's own reflections fade out, the mission's environment tail takes over
    mul(y, (t) => (t < 0.05 ? 1 : 0.3 + 0.7 * Math.exp(-(t - 0.05) / 0.03)) * Math.exp(-t / 0.36));
    return fade(filt(filt(filt(saturate(y, 1.7), 'highshelf', 2600, 0.7, 4.5), 'peak', 900, 0.7, 2), 'hp', 34, 0.8), 0, 0.35);
  }), 0.92);
}
function tail(space) {
  const src = map(rifle(0), (x) => fade(filt(x, 'hp', 60).slice(0, 0.07 * SR), 0, 0.045)), ir = impulse(space, true), field = onset(rec(`${T}W_24P.wav`, { at: 0.7, len: 4, hp: 45 }), 0.001, 0.1);
  const wet = normalize(map(src, (x, c) => filt(filt(convolve(x, ir[c]).slice(0, ir[c].length), 'lowshelf', 180, 0.7, -5), 'hp', 45)), 1);
  if (space !== 'indoor') { // recorded woodland decay behind the synthetic echoes
    const amount = { open: 1.3, valley: 0.9, urban: 0.55 }[space];
    map(normalize(field, 1), (x, c) => { mul(x, (t) => (t < 0.05 ? 0 : Math.min(1, (t - 0.05) / 0.05)) * Math.exp(-t / 1.6)); add(wet[c], fade(sweep(x, 'lp', (t) => 900 + 9000 * Math.exp(-t / 0.35)), 0, 1), 0, amount); });
  } else map(wet, (x) => { add(x, filt(chest(), 'lp', 160), 0.02, 0.5); });
  return normalize(map(wet, (x) => fade(x, 0.003, 0.9)), 0.85);
}
const TIK = { hp: 90 };
const R = {
  'shot-body': [() => rifle(0), () => rifle(1)],
  'tail-open': [() => tail('open')], 'tail-urban': [() => tail('urban')], 'tail-valley': [() => tail('valley')], 'tail-indoor': [() => tail('indoor')],
  'bolt-open': [2.09, 0.36].map((at, v) => () => layer(0.62, [hit(`${T}W_6.wav`, { len: 1, at: 0.2, ...TIK, cut: 0.16 }), 0, 0.42], [hit(`${T}W_9.wav`, { at: at - 0.05, len: 0.5, ...TIK, cut: 0.42 }), 0.13, 1], [syn('bolt-open', v), 0.02, 0.03])),
  'bolt-close': [0.53, 2.46].map((at, v) => () => layer(0.55, [hit(`${T}W_12.wav`, { at: at - 0.05, len: 0.6, ...TIK, cut: 0.52 }), 0, 1], [syn('bolt-close', v), 0, 0.03])),
  'bolt-cycle': [['W_16', 0.3], ['W_15', 0.36]].map(([f, at]) => () => layer(1.25, [hit(`${T}${f}.wav`, { at, len: 1.3, ...TIK, cut: 1.22 }), 0, 1])),
  'mag-in': [() => layer(0.7, [hit(`${T}W_4.wav`, { at: 0.9, len: 0.8, ...TIK, cut: 0.65 }), 0, 1])],
  'mag-out': [() => layer(0.7, [hit(`${T}W_5.wav`, { at: 1, len: 0.8, ...TIK, cut: 0.6 }), 0, 1], [hit(`${T}W_3.wav`, { at: 0.85, len: 0.8, ...TIK, cut: 0.6 }), 0.09, 0.6])],
  'dry-fire': [() => layer(0.3, [hit(`${T}W_13.wav`, { at: 0.35, len: 0.4, ...TIK, cut: 0.28 }), 0, 1])],
  'turret-click': [1.55, 1.7, 1.62].map((rate, v) => () => layer(0.09, [hit(`${T}W_18.wav`, { at: 0.38, len: 0.12, rate, hp: 500, cut: 0.08 }), 0, 0.8], [syn('turret-click', v), 0.001, 0.45])),
  'shot-suppressed': [0, 1].map((v) => () => { const r = hit(`${T}T_15.wav`, { at: 0, len: 2.5, hp: 45, mono: false, th: 0.3 }); return layer(0.75, [map(normalize(r, 1), (x) => mul(x.slice(0, 0.7 * SR), (t) => Math.exp(-t / (0.14 + v * 0.02)))), 0, 0.8], [syn('shot-suppressed', v), 0, 0.75]); }),
  heartbeat: [() => layer(0.62, [map(hit('heart/heartbeat_slow_0.wav', { len: 0.62, lp: 420 }), (x) => normalize([x], 1)[0]), 0, 0.7], [syn('heartbeat'), 0, 0.5])],
  'breath-gasp': [() => { const b = normalize(rec('tired/breathing_tired.wav', { hp: 380, lp: 9000, af: 'highpass=f=320,highpass=f=320,afftdn=nr=20:nf=-36' }), 1); return layer(2.9, [[fade(mono(b).slice(0.08 * SR), 0.03, 0.5)], 0, 1], [syn('breath-gasp'), 0.05, 0.4]); }],
  'glass-break': [1, 3, 4].map((n, v) => () => layer(1.5, [hit(`breakfall/x/bfh1_glass_breaking_0${n}.ogg`, { mono: false }), 0, 0.9], [syn('glass-break', v % 2), 0.01, 0.3], [hit(`breakfall/x/bfh1_glass_falling_0${(v % 4) + 1}.ogg`, { mono: false }), 0.32, 0.35])),
  'body-fall': [6, 1].map((n, v) => () => layer(1.15, [syn('body-fall', v), 0, 0.8], [hit(`breakfall/x/bfh1_hit_0${n}.ogg`, { lp: 1100 }), 0.4, 0.45])),
  thunder: [
    () => layer(10, [map(rec('rainthunder/r.ogg', { at: 36.7, len: 7.7, hp: 28, lp: 6000 }), (x) => fade(mul(normalize([x], 1)[0], (t) => 0.25 + 0.75 * Math.exp(-t / 2.2)), 0.01, 3.5)), 0, 0.9], [syn('thunder', 1), 0.1, 0.45]),
    () => layer(9.5, [map(rec('rainthunder/r.ogg', { at: 37.5, len: 8, rate: 0.82, hp: 26, lp: 700 }), (x) => fade(normalize([x], 1)[0], 0.25, 3.5)), 0.2, 0.7], [syn('thunder', 2), 0, 0.7]),
    () => layer(9, [map(rec('sfx100v2/x/sfx100v2_thunder_01.ogg', { at: 0.6, hp: 28 }), (x) => fade(normalize([x], 1)[0], 0.01, 1.5)), 0, 0.7], [syn('thunder', 0), 0, 0.6]),
  ],
  'dog-bark': [() => hit('dogmono/dog_barking_mono.wav', { len: 0.95, hp: 180, cut: 0.92 }), () => hit('dogs/x/Dog/Dog Bark.wav', { hp: 180 }), () => hit('dogmono/dog_barking_mono.wav', { at: 1.08, len: 0.9, hp: 180, rate: 0.96, cut: 0.9 })],
  'crowd-panic': [() => layer(5.2, [syn('crowd-panic'), 0, 0.5], [map(rec('crowdshout/crowd_shouting_0.ogg', { at: 4, len: 5, rate: 1.1, hp: 200 }), (x) => fade(normalize([x], 1)[0], 0.12, 2)), 0, 0.45], [map(convolvedScream(), (x) => x), 0.12, 0.5])],
  'step-rock': ['L1', 'R1', 'L2', 'R3'].map((n, v) => () => layer(0.4, [hit(`fantozzi/x/Fantozzi-footsteps/flac/Fantozzi-Stone${n}.flac`, { hp: 60 }), 0, 1], [syn('step-rock', v), 0, 0.25])),
  'step-sand': ['L1', 'R1', 'L3', 'R2'].map((n) => () => layer(0.4, [hit(`fantozzi/x/Fantozzi-footsteps/flac/Fantozzi-Sand${n}.flac`, { hp: 60 }), 0, 1])),
  'step-dirt': ['R3', 'L2', 'R2', 'L1'].map((n, v) => () => layer(0.4, [hit(`fantozzi/x/Fantozzi-footsteps/flac/Fantozzi-Sand${n}.flac`, { hp: 60, lp: 2600, rate: 0.9 }), 0, 0.8], [syn('step-dirt', v), 0, 0.5])),
  'step-snow': ['03', '07', '11', '15'].map((n) => () => layer(0.5, [hit(`snowgravel/x/Corsica_S-Walking_in_Snow/Corsica_S-Walking_on_snow_covered_gravel_${n}.flac`, { hp: 90, cut: 0.48, th: 0.2 }), 0, 1])),
  'step-wood': ['01', '03', '04', '02'].map((n, v) => () => layer(0.4, [hit(`sfx100v2/x/sfx100v2_footstep_wood_${n}.ogg`, { hp: 50 }), 0, 1], [syn('step-wood', v), 0, 0.3])),
  'step-water': ['01', '02', '03', '02'].map((n, v) => () => layer(0.45, [hit(`sfx100v2/x/sfx100v2_footstep_wet_${n}.ogg`, { hp: 80, rate: v === 3 ? 0.92 : 1 }), 0, 1], [syn('step-water', v), 0, 0.3])),
  'step-metal': ['04', '09', '13', '18'].map((n, v) => () => layer(0.45, [hit(`metalsteps/x/metal_steps_${n}.wav`, { hp: 70 }), 0, 0.6], [syn('step-metal', v), 0, 0.5])),
  'impact-stone': [['rock_hit_01', 'rock_falling_01'], ['rock_breaking_01', 'rock_falling_02'], ['rock_breaking_03', 'rock_falling_05'], ['rock_breaking_02', 'rock_falling_09']].map(([a, b], v) => () => layer(1.1, [syn('impact-stone', v), 0, 0.75], [hit(`breakfall/x/bfh1_${a}.ogg`), 0, 0.6], [hit(`breakfall/x/bfh1_${b}.ogg`), 0.16, 0.3])),
  'impact-wood': [1, 3].map((n, v) => () => layer(0.8, [syn('impact-wood', v), 0, 0.7], [hit(`breakfall/x/bfh1_wood_breaking_0${n}.ogg`), 0.002, 0.7])),
  'impact-metal': [2, 5, 3].map((n, v) => () => layer(1, [syn('impact-metal', v % 2), 0, 0.6], [hit(`breakfall/x/bfh1_metal_hit_0${n}.ogg`), 0, 0.7])),
  'impact-soft': [4, 8].map((n, v) => () => layer(1, [syn('impact-soft', v), 0, 0.85], [hit(`breakfall/x/bfh1_rock_falling_0${n}.ogg`, { lp: 2400 }), 0.06, 0.3])),
  'accent-bird': [[0.77, 2.2], [5.79, 1.9], [7.85, 1.9], [11.46, 2.5], [14.84, 2.5]].map(([at, len]) => () => [fade(mono(normalize(rec('birds658/birds-isaiah658_0.ogg', { at: at - 0.05, len, hp: 900 }))), 0.03, 0.25)]),
  'accent-car': [[29, 13, 1], [12, 11, 0.93]].map(([at, len, rate]) => () => map(level(rec('road/gatve_Varniu_2.ogg', { at, len, rate, hp: 50, lp: 2600 }), -20), (x) => mul(x, (t) => Math.sin(Math.PI * Math.min(1, t / len)) ** 1.5)).slice(0, 1)),
  'accent-clink': [1, 3, 2].map((n) => () => hit(`sfx100/x/${n === 2 ? 'dishes' : 'glass'}_0${n}.ogg`, { hp: 400, lp: 6000 })),
  'accent-clang': ['04', '05', '07'].map((n) => () => { const m = hit(`sfx100/x/metal_${n}.ogg`, { rate: 0.7, lp: 2600 }); return layer(2.4, [m, 0, 0.7], [map(impulse('urban'), (h) => normalize([convolve(m[0], h)], 1)[0]), 0.02, 0.5]); }),
  'accent-splash': [1, 2].map((n) => () => hit(`sfx100/x/splash_0${n}.ogg`, { lp: 3500 })),
  /* beds */
  'bed-wind': [() => { const a = level(steady(rec('arwen/a.flac', { at: 4, len: 24, hp: 70 }), 2, 0.4), -20), b = level(rec('parkwind/w.wav', { at: 2, len: 24, hp: 60 }), -26); return wrapMix(loop(map(a, (x, i) => add(x, b[i])), 3), syn('bed-wind'), 0.35); }],
  'bed-rain': [() => wrapMix(loop(level(steady(rec('rainthunder/r.ogg', { at: 1, len: 19, hp: 160 })), -20), 2.5), level(map(syn('bed-rain'), (x) => filt(x, 'highshelf', 4500, 0.7, -5)), -20), 0.6)],
  'bed-birds': [() => loop(level(rec('parkbirds/b.wav', { at: 8, len: 28, hp: 420 }), -22), 3)],
  'bed-crickets': [() => wrapMix(loop(level(rec('crickets/crickets_1.mp3', { at: 0.1, len: 11.2, hp: 1500 }), -22), 0.6), level(syn('bed-crickets'), -28), 1)],
  'bed-city': [() => wrapMix(loop(level(steady(rec('road/gatve_Varniu_2.ogg', { at: 35, len: 22, hp: 45, lp: 2200 }), 1.5, 0.8), -20), 3), level(syn('bed-city'), -26), 1)],
  'bed-crowd': [() => wrapMix(loop(level(rec('crowdshout/crowd_shouting_0.ogg', { at: 1, len: 25, hp: 130, lp: 2300 }), -20), 2.5), level(syn('bed-crowd'), -25), 1)],
  'bed-water': [() => loop(level(steady(rec('vistula/VistulaShort_0.mp3', { at: 0.5, len: 18, hp: 90 }), 1.5, 0.5), -20), 3)],
  'bed-industrial': [() => wrapMix(loop(level(rec('sfx100v2/x/sfx100v2_loop_machine_02.ogg', { len: 10.6 }), -23), 1.2), level(syn('bed-industrial'), -21), 1)],
  /* machines */
  'loop-generator': [() => wrapMix(loop(level(rec('generator/loop_generator_1.mp3', { at: 0.1, len: 5.2, hp: 35 }), -16), 0.4), level(map(syn('loop-generator'), (x) => filt(x, 'highshelf', 350, 0.7, 7)), -16), 1).slice(0, 1)],
  'loop-helicopter': [() => wrapMix(loop([mono(level(steady(rec('heliwux/heli_0.ogg', { at: 14.2, len: 7.4, hp: 32 }), 0.8, 0.9), -17))], 1), level(syn('loop-helicopter'), -26), 1)],
  'loop-machinery': [() => wrapMix(loop([mono(level(rec('steamboat/steamboat_engine.wav', { at: 0.1, len: 6.9, hp: 40, lp: 6000 }), -20))], 0.8), level(syn('loop-machinery'), -21), 1)],
  'loop-boat': [() => wrapMix(syn('loop-boat'), loop(level(rec('vistula/VistulaShort_0.mp3', { at: 1, len: 7, hp: 200 }), -26), 1).map((x) => x.slice(0, 6 * SR)), 0)],
};
function convolvedScream() { const s = normalize(rec('scream1/female_scream_1.ogg', { hp: 250 }), 1), ir = impulse('urban'); return map(s, (x, c) => { const y = buf(3.6); add(y, x, 0.1, 0.5); add(y, normalize([convolve(x, ir[c])], 1)[0], 0.12, 0.6); add(y, resample(x, 0.86), 1.5, 0.28); return fade(y, 0, 1.2); }); }

/* ------------------------------------------------------------ output */
function writeWav(path, c) {
  const n = c[0].length, ch = c.length, b = Buffer.alloc(44 + n * ch * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * ch * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * ch * 2, 28); b.writeUInt16LE(ch * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * ch * 2, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < ch; k++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, c[k][i])) * 32000 + (Math.random() - Math.random()) * 0.5), 44 + (i * ch + k) * 2);
  writeFileSync(path, b);
}
const only = process.argv.slice(2), ids = [...new Set([...Object.keys(R), ...Object.keys(SYNTH)])].sort(), manifest = {}, notes = [];
if (!only.length) for (const f of readdirSync(OUT)) if (/\.(m4a|wav)$/.test(f)) rmSync(OUT + f);
const prev = only.length ? (await import('../../src/audio/manifest.ts')).MANIFEST : {};
for (const id of ids) {
  if (only.length && !only.some((p) => id.startsWith(p))) { if (prev[id]) manifest[id] = prev[id]; continue; }
  const isLoop = id.startsWith('bed-') || id.startsWith('loop-') || SYNTH[id]?.[2], makers = R[id] ?? Array.from({ length: SYNTH[id][0] }, (_, v) => () => syn(id, v)), files = [];
  let loopLen;
  makers.forEach((make, v) => {
    let c;
    try { c = make(); } catch (e) { notes.push(`${id}/${v}: ${e.message}`); if (!SYNTH[id]) return; c = syn(id, v); }
    c = map(c, (x) => (isLoop ? cyc(x, (y) => filt(y, 'hp', 22)) : filt(x, 'hp', 22))); // no DC, and loops stay periodic
    if (!isLoop) c = map(c, (x) => fade(x, 0, 0.015));
    normalize(c, isLoop ? 0.8 : id === 'shot-body' ? 0.95 : 0.89);
    const secs = c[0].length / SR, wav = id === 'shot-body' || (secs < 0.8 && !isLoop), name = `${id}${makers.length > 1 ? `-${v + 1}` : ''}`;
    if (isLoop) { // wrap-around padding hides codec delay and the loop seam
      if (R[id]) c = level(c, -20);
      const p = peakOf(...c); if (p > 0.9) c.forEach((x) => mul(x, 0.9 / p));
      loopLen = secs; const pad = Math.round(LOOP_PAD * SR);
      c = map(c, (x) => { const y = new Float32Array(x.length + pad * 2); for (let i = 0; i < y.length; i++) y[i] = x[(((i - pad) % x.length) + x.length) % x.length]; return y; });
    }
    writeWav(WAV + name + '.wav', c);
    if (wav) writeWav(OUT + name + '.wav', c);
    else execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', WAV + name + '.wav', '-map_metadata', '-1', '-c:a', 'aac_at', '-b:a', c.length > 1 ? '112k' : '72k', '-movflags', '+faststart', OUT + name + '.m4a']);
    files.push(name + (wav ? '.wav' : '.m4a'));
  });
  if (files.length) manifest[id] = { files, ...(loopLen ? { loop: +loopLen.toFixed(6) } : {}) };
}
writeFileSync(`${root}src/audio/manifest.ts`, `/** Generated by tools/audio/build.mjs. Loops carry ${LOOP_PAD} s of wrap-around padding on both sides. */\nexport const LOOP_PAD = ${LOOP_PAD};\nexport const MANIFEST: Record<string, { files: string[]; loop?: number }> = {\n${Object.entries(manifest).map(([k, v]) => `  '${k}': { files: [${v.files.map((f) => `'${f}'`).join(', ')}]${v.loop ? `, loop: ${v.loop}` : ''} },`).join('\n')}\n};\n`);
const size = readdirSync(OUT).reduce((a, f) => a + statSync(OUT + f).size, 0);
console.log(`${Object.keys(manifest).length} sounds, ${(size / 1e6).toFixed(2)} MB`); if (notes.length) console.log('fell back to synth:\n ' + notes.join('\n '));
