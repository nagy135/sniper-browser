#!/usr/bin/env node
/** .cache/world/cards/<kind>_{d,n}.png → public/assets/textures/card_<kind>_{d,n}.webp with the outline colour bled into transparent texels */
import sharp from 'sharp';
for (const k of ['fir', 'pine']) {
  const { data, info } = await sharp(`.cache/world/cards/${k}_d.png`).resize(1536, 1024).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const s = [0, 0, 0]; let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && data[i + 1] > data[i]) { s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2]; n++; }
  const avg = s.map((x) => Math.round(x / n)); for (let i = 0; i < data.length; i += 4) if (data[i + 3] < 24) { data[i] = avg[0]; data[i + 1] = avg[1]; data[i + 2] = avg[2]; }
  await sharp(data, { raw: info }).webp({ quality: 84, alphaQuality: 92, exact: true }).toFile(`public/assets/textures/card_${k}_d.webp`);
  await sharp(`.cache/world/cards/${k}_n.png`).resize(1536, 1024).flatten({ background: { r: 128, g: 128, b: 255 } }).webp({ quality: 84 }).toFile(`public/assets/textures/card_${k}_n.webp`);
}
