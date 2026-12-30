// contact sheet: node tools/weapon/sheet.mjs out.png a.png b.png ... (2 columns)
import sharp from 'sharp';
const [out, ...f] = process.argv.slice(2); const w = 1000, h = 562;
await sharp({ create: { width: w * 2, height: h * Math.ceil(f.length / 2), channels: 3, background: '#000' } })
  .composite(await Promise.all(f.map(async (p, i) => ({ input: await sharp(p).resize(w, h).toBuffer(), left: (i % 2) * w, top: Math.floor(i / 2) * h })))).png().toFile(out);
