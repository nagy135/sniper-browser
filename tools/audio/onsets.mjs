#!/usr/bin/env node
/** Print loud events (start, length, peak dB) of recordings: node tools/audio/onsets.mjs file… */
import { execFileSync } from 'node:child_process';
for (const f of process.argv.slice(2)) {
  let raw; try { raw = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 }); } catch { console.log(f, 'unreadable'); continue; }
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2), H = 480, e = [];
  for (let i = 0; i + H <= x.length; i += H) { let p = 0; for (let j = 0; j < H; j++) p = Math.max(p, Math.abs(x[i + j])); e.push(p); }
  const max = Math.max(...e), floor = [...e].sort((a, b) => a - b)[e.length >> 2], th = Math.max(floor * 4, max * 0.06), ev = [];
  let s = -1, last = 0;
  e.forEach((v, i) => { if (v > th) { if (s < 0) s = i; last = i; } else if (s >= 0 && i - last > 25) { ev.push([s, last]); s = -1; } });
  if (s >= 0) ev.push([s, last]);
  const db = (v) => (20 * Math.log10(v + 1e-9)).toFixed(0);
  console.log(`${f.split('/').pop()} ${(x.length / 48000).toFixed(1)}s floor ${db(floor)} |`, ev.slice(0, 16).map(([a, b]) => `${(a / 100).toFixed(2)}+${((b - a + 1) / 100).toFixed(2)}@${db(Math.max(...e.slice(a, b + 1)))}`).join(' '));
}
