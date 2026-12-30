#!/usr/bin/env node
/**
 * .cache/world/skies → public/assets/hdri/<key>.hdr (2K equirect, sun disc clamped, for IBL) and <key>_sky.jpg (full range, 4:4:4: WebP bands visibly) (sharp background, upper part only).
 * Background encoding: rgb = (linear / peak)^(1/2.2) with a soft shoulder at the peak; `peak` and `bottom` (lowest elevation in degrees) go to skies.json.
 */
import sharp from 'sharp';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { SKIES } from './lists.mjs';
const OUT = 'public/assets/hdri', SRC = '.cache/world/skies', BOTTOM = -8, force = process.argv.includes('--force'), pick = process.argv.find((a) => a.startsWith('--key='))?.slice(6);
mkdirSync(OUT, { recursive: true });
/** Decode RGBE rows, handing each one to `row(y, Uint8Array w*4 planar rgbe)`. */
function readHdr(file, row) {
  const b = readFileSync(file); let p = 0, line = '', w = 0, h = 0;
  while (!w) { const e = b.indexOf(10, p); line = b.toString('latin1', p, e); p = e + 1; const m = /-Y (\d+) \+X (\d+)/.exec(line); if (m) { h = +m[1]; w = +m[2]; } }
  const s = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (b[p] !== 2 || b[p + 1] !== 2) throw new Error('flat rgbe not supported ' + file); p += 4;
    for (let c = 0; c < 4; c++) { let x = c * w; const end = x + w; while (x < end) { let n = b[p++]; if (n > 128) { n -= 128; const v = b[p++]; s.fill(v, x, x + n); x += n; } else { s.set(b.subarray(p, p + n), x); p += n; x += n; } } }
    row(y, s, w, h);
  }
  return { w, h };
}
const EXP = Float64Array.from({ length: 256 }, (_, e) => (e ? Math.pow(2, e - 136) : 0));
async function one(s) {
  const small = `${SRC}/${s.key}_2k.hdr`, big = existsSync(`${SRC}/${s.key}_big.hdr`) ? `${SRC}/${s.key}_big.hdr` : small; if (!existsSync(small)) return console.log('missing', s.key), null;
  // sun search + statistics on the 2K file
  let W = 0, H = 0; const px = []; readHdr(small, (y, r, w, h) => { W = w; H = h; const o = new Float32Array(w * 3); for (let x = 0; x < w; x++) { const e = EXP[r[x + w * 3]]; o[x * 3] = r[x] * e; o[x * 3 + 1] = r[x + w] * e; o[x * 3 + 2] = r[x + w * 2] * e; } px.push(o); });
  const lum = (o, x) => o[x * 3] * 0.2126 + o[x * 3 + 1] * 0.7152 + o[x * 3 + 2] * 0.0722;
  let best = -1, bx = 0, by = 0; for (let y = 0; y < H * 0.56; y++) for (let x = 0; x < W; x++) { const l = lum(px[y], x); if (l > best) { best = l; bx = x; by = y; } }
  const vals = []; const avg = [0, 0, 0], hor = [0, 0, 0], zen = [0, 0, 0]; let aw = 0, hn = 0, zn = 0;
  for (let y = 0; y < H / 2; y += 2) { const cw = Math.sin(((y + 0.5) / H) * Math.PI); for (let x = 0; x < W; x += 2) { const l = lum(px[y], x); vals.push(l); const k = l > 20 ? 20 / l : 1; for (let c = 0; c < 3; c++) { const v = px[y][x * 3 + c] * k; avg[c] += v * cw; if (y > H * 0.46) hor[c] += v; if (y < H * 0.2) zen[c] += v; } aw += cw; if (y > H * 0.46) hn++; if (y < H * 0.2) zn++; } }
  vals.sort((a, b) => a - b); const p = (q) => vals[Math.floor(vals.length * q)];
  const peak = Math.max(p(0.985) * 1.25, p(0.5) * 2.5);
  // sun colour from the disc's surroundings
  const sun = [0, 0, 0]; let sn = 0; for (let y = Math.max(0, by - 3); y <= by + 3; y++) for (let x = bx - 3; x <= bx + 3; x++) { const xx = (x + W) % W; if (lum(px[y], xx) > best * 0.25) { for (let c = 0; c < 3; c++) sun[c] += px[y][xx * 3 + c]; sn++; } }
  const m = Math.max(...sun);
  const meta = { peak: +peak.toFixed(4), bottom: BOTTOM, sun: { u: +((bx + 0.5) / W).toFixed(4), elevation: +(90 - ((by + 0.5) / H) * 180).toFixed(2), color: sun.map((x) => +(x / m).toFixed(3)), luminance: +best.toFixed(1), disc: best > p(0.98) * 8 },
    average: avg.map((x) => +(x / aw).toFixed(4)), horizon: hor.map((x) => +(x / hn).toFixed(4)), zenith: zen.map((x) => +(x / zn).toFixed(4)), source: s.id, width: s.width };
  if (!force && existsSync(`${OUT}/${s.key}_sky.jpg`)) return meta;
  // IBL: keep the file, clamp the sun disc because the directional light supplies it
  const clampAt = peak * 4, out = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`)];
  for (let y = 0; y < H; y++) {
    const pl = new Uint8Array(W * 4); for (let x = 0; x < W; x++) { let [r, g, b] = [px[y][x * 3], px[y][x * 3 + 1], px[y][x * 3 + 2]]; const l = Math.max(r, g, b); if (l > clampAt) { const k = clampAt / l; r *= k; g *= k; b *= k; } const v = Math.max(r, g, b); if (v < 1e-32) continue; const e = Math.ceil(Math.log2(v) + 1e-9), f = 256 / Math.pow(2, e); pl[x] = Math.min(255, r * f); pl[x + W] = Math.min(255, g * f); pl[x + W * 2] = Math.min(255, b * f); pl[x + W * 3] = e + 128; }
    const row = [2, 2, W >> 8, W & 255];
    for (let c = 0; c < 4; c++) { let x = c * W; const end = x + W; while (x < end) { let run = 1; while (x + run < end && run < 127 && pl[x + run] === pl[x]) run++; if (run > 3) { row.push(128 + run, pl[x]); x += run; } else { const st = x; let n = 0; while (x < end && n < 128) { if (x + 3 < end && pl[x] === pl[x + 1] && pl[x] === pl[x + 2] && pl[x] === pl[x + 3]) break; x++; n++; } row.push(n); for (let i = 0; i < n; i++) row.push(pl[st + i]); } } }
    out.push(Buffer.from(row));
  }
  writeFileSync(`${OUT}/${s.key}.hdr`, Buffer.concat(out));
  let rows = 0, buf = null, BW = 0;
  readHdr(big, (y, r, w, h) => {
    if (!buf) { BW = w; rows = Math.round(((90 - BOTTOM) / 180) * h); buf = Buffer.alloc(w * rows * 3); }
    if (y >= rows) return;
    for (let x = 0; x < w; x++) { const e = EXP[r[x + w * 3]] / peak; const n = (Math.random() + Math.random() - 1) * 0.6; for (let c = 0; c < 3; c++) { let v = r[x + w * c] * e; if (v > 0.8) v = 0.8 + 0.2 * (1 - Math.exp(-(v - 0.8) / 0.2)); buf[(y * w + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(Math.pow(v, 1 / 2.2) * 255 + n))); } }
  });
  await sharp(buf, { raw: { width: BW, height: rows, channels: 3 }, limitInputPixels: false }).resize(big === small ? 4096 : s.width).jpeg({ quality: 93, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(`${OUT}/${s.key}_sky.jpg`);
  console.log('sky', s.key, JSON.stringify(meta.sun)); return meta;
}
let all = {}; try { all = JSON.parse(readFileSync('.cache/world/skies.json')); } catch {}
for (const s of SKIES) if (!pick || s.key === pick) { const m = await one(s); if (m) all[s.key] = m; }
if (!pick) writeFileSync('.cache/world/skies.json', JSON.stringify(all, null, 1)); else writeFileSync(`.cache/world/sky_${pick}.json`, JSON.stringify(all[pick]));
