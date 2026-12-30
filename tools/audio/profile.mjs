/** Spectral balance and steadiness of recordings: dB per band, plus the level range of 1 s windows */
import { execFileSync } from 'node:child_process';
for (const f of process.argv.slice(2)) {
  const read = (af) => { try { const r = execFileSync('ffmpeg', ['-v', 'quiet', '-t', '60', '-i', f, '-af', af, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 }); return new Float32Array(r.buffer.slice(r.byteOffset, r.byteOffset + (r.length & ~3))); } catch (e) { return new Float32Array(e.stdout?.length ? e.stdout.buffer.slice(e.stdout.byteOffset, e.stdout.byteOffset + (e.stdout.length & ~3)) : 0); } };
  const rms = (x, a = 0, b = x.length) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return 10 * Math.log10(e / (b - a) + 1e-12); };
  const all = read('anull'), w = []; for (let i = 0; i + 48000 <= all.length; i += 48000) w.push(Math.round(rms(all, i, i + 48000)));
  const bands = [[20, 120], [120, 500], [500, 2000], [2000, 6000], [6000, 16000]].map(([a, b]) => Math.round(rms(read(`highpass=f=${a},highpass=f=${a},lowpass=f=${b},lowpass=f=${b}`))));
  console.log(f.split('/').pop().slice(0, 34).padEnd(34), `${(all.length / 48000).toFixed(1)}s`, 'bands', bands.join('/'), '| 1s', w.slice(0, 60).join(' '));
}
