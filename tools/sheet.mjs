#!/usr/bin/env node
/** Contact sheet: node tools/sheet.mjs out.png in1.png in2.png … [--cols 3] [--w 800] */
import sharp from 'sharp';
const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf(`--${k}`); if (i < 0) return d; const v = +a[i + 1]; a.splice(i, 2); return v; };
const cols = opt('cols', 3), w = opt('w', 800);
const [out, ...files] = a;
const tiles = await Promise.all(files.map(async (f) => { const b = await sharp(f).resize(w).toBuffer({ resolveWithObject: true }); return { b: b.data, h: b.info.height }; }));
const h = Math.max(...tiles.map((t) => t.h));
await sharp({ create: { width: cols * w, height: Math.ceil(tiles.length / cols) * h, channels: 3, background: '#111' } })
  .composite(tiles.map((t, i) => ({ input: t.b, left: (i % cols) * w, top: Math.floor(i / cols) * h }))).png().toFile(out);
console.log(out);
