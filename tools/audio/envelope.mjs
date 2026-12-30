#!/usr/bin/env node
/** Level decay (dB re peak, RMS in 5 ms) and octave balance of the first 60 ms and of 0.2–1 s after the loudest onset: node tools/audio/envelope.mjs file[@seconds] … */
import { spawnSync } from 'node:child_process';
const dec = (f, at, af) => { const r = spawnSync('ffmpeg', ['-v', 'fatal', '-i', f, '-ss', at, '-t', '6', '-af', af, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 }).stdout; return new Float32Array(r.buffer.slice(r.byteOffset, r.byteOffset + (r.length & ~3))); };
for (const a of process.argv.slice(2)) {
  const [f, at = '0'] = a.split('@'), x = dec(f, at, 'anull'); let p = 0; for (const v of x) p = Math.max(p, Math.abs(v));
  let i0 = 0; while (Math.abs(x[i0]) < p * 0.25) i0++;
  const rms = (y, t, w) => { const s = i0 + Math.round(t * 48000), n = Math.round(w * 48000); let e = 0; for (let i = s; i < s + n; i++) e += (y[i] ?? 0) ** 2; return 10 * Math.log10(e / n + 1e-12); }, ref = 20 * Math.log10(p);
  console.log(f.split('/').pop().padEnd(18), 'decay', [0, 0.005, 0.01, 0.02, 0.04, 0.08, 0.12, 0.2, 0.4, 0.8, 1.5, 2.5, 3.5].map((t) => `${t * 1000}:${(rms(x, t, t < 0.1 ? 0.005 : 0.03) - ref).toFixed(0)}`).join(' '));
  const b = [[30, 80], [80, 200], [200, 500], [500, 1500], [1500, 4000], [4000, 9000], [9000, 18000]].map(([l, h]) => { const y = dec(f, at, `highpass=f=${l},highpass=f=${l},lowpass=f=${h},lowpass=f=${h}`); return [rms(y, 0, 0.06) - ref, rms(y, 0.2, 0.8) - ref]; });
  console.log(' '.repeat(18), 'bands 30/80/200/500/1.5k/4k/9k  early', b.map((v) => v[0].toFixed(0)).join(' '), ' late', b.map((v) => v[1].toFixed(0)).join(' '));
}
