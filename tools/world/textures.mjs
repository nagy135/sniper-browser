#!/usr/bin/env node
/** .cache/world/textures → public/assets/textures/<key>_{d,n,r}.webp. r = R:AO G:roughness B:height (metalness is a scalar in the kit). Skips finished files; --force redoes them. */
import sharp from 'sharp';
import { existsSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { TEXTURES } from './lists.mjs';
const OUT = 'public/assets/textures', SRC = '.cache/world/textures', force = process.argv.includes('--force');
mkdirSync(OUT, { recursive: true });
const find = (dir, k) => { const f = existsSync(dir) && readdirSync(dir).find((x) => x.startsWith(k + '.') && !x.endsWith('.part')); return f ? `${dir}/${f}` : null; };
const grey = async (file, size, channel) => { let s = sharp(file, { limitInputPixels: false }).resize(size, size).toColourspace('srgb').removeAlpha(); const { data, info } = await s.raw().toBuffer({ resolveWithObject: true }); const o = Buffer.alloc(size * size); for (let i = 0; i < o.length; i++) o[i] = data[i * info.channels + Math.min(channel, info.channels - 1)]; return o; };
const meta = {}; const missing = [];
async function one(t) {
  const dir = `${SRC}/${t.id}`, diff = find(dir, 'diff'), nor = find(dir, 'nor'), arm = find(dir, 'arm'), rough = find(dir, 'rough'), ao = find(dir, 'ao'), disp = find(dir, 'disp');
  if (!diff || !nor || !(arm || rough) || !disp) { missing.push(t.key); return; }
  const graded = (i) => (t.grade ? i.modulate({ brightness: t.grade[0], saturation: t.grade[1], hue: t.grade[2] }) : i);
  const st = await sharp(await graded(sharp(diff).resize(256, 256)).png().toBuffer()).stats();
  const lin = st.channels.slice(0, 3).map((c) => Math.pow(c.mean / 255, 2.2));
  meta[t.key] = { size: t.size, metres: t.metres, surface: t.surface, average: lin.map((x) => +x.toFixed(4)), source: t.id };
  if (!force && existsSync(`${OUT}/${t.key}_r.webp`)) return;
  await graded(sharp(diff).resize(t.size, t.size)).webp({ quality: 82 }).toFile(`${OUT}/${t.key}_d.webp`);
  await sharp(nor).resize(t.size, t.size).removeAlpha().webp({ quality: 86, smartSubsample: true }).toFile(`${OUT}/${t.key}_n.webp`);
  const s = Math.min(t.size, 1024), [a, r, h] = await Promise.all([arm ? grey(arm, s, 0) : ao ? grey(ao, s, 0) : Buffer.alloc(s * s, 255), arm ? grey(arm, s, 1) : grey(rough, s, 0), grey(disp, s, 0)]);
  // stretch the height map so that height blending works the same for every set
  const hist = new Uint32Array(256); for (const x of h) hist[x]++; let lo = 0, hi = 255, acc = 0; const cut = h.length * 0.01;
  for (acc = 0; lo < 255 && (acc += hist[lo]) < cut; lo++); for (acc = 0; hi > 0 && (acc += hist[hi]) < cut; hi--);
  const o = Buffer.alloc(s * s * 3); for (let i = 0; i < s * s; i++) { o[i * 3] = a[i]; o[i * 3 + 1] = r[i]; o[i * 3 + 2] = Math.max(0, Math.min(255, ((h[i] - lo) / Math.max(1, hi - lo)) * 255)); }
  await sharp(o, { raw: { width: s, height: s, channels: 3 } }).webp({ quality: 82, smartSubsample: true }).toFile(`${OUT}/${t.key}_r.webp`);
}
const list = [...TEXTURES]; await Promise.all(Array.from({ length: 6 }, async () => { while (list.length) await one(list.shift()); }));
writeFileSync('.cache/world/textures.json', JSON.stringify(Object.fromEntries(Object.entries(meta).sort()), null, 1));
console.log('textures', Object.keys(meta).length, 'missing', missing.join(' '));
