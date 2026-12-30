// Prepares arm/glove textures and packs the rifle atlas: node tools/weapon/textures.mjs [rifleDir]
import sharp from 'sharp';
const C = '.cache/weapon', O = 'public/assets/weapon';
const W = 2048, H = 1592;
async function crop(name, blend) {
  const src = sharp(`${C}/${name}.src.png`, { limitInputPixels: false }); const s = 2048, half = Math.round(s * 0.36), top = Math.round(s * 0.44), h = s - top;
  const buf = await src.removeAlpha().toBuffer();
  const l = await sharp(buf).extract({ left: 0, top, width: half, height: h }).toBuffer(), r = await sharp(buf).extract({ left: s - half, top, width: half, height: h }).toBuffer();
  return sharp({ create: { width: half * 2, height: h, channels: 3, background: '#000' } }).composite([{ input: l, left: 0, top: 0 }, { input: r, left: half, top: 0 }]).png().toBuffer()
    .then((b) => sharp(b).resize(W, H, { kernel: blend ?? 'lanczos3', fit: 'fill' }).removeAlpha().raw().toBuffer());
}
const [col, nor, spec] = await Promise.all([crop('color'), crop('normal'), crop('spec')]);
const color = Buffer.alloc(W * H * 3), orm = Buffer.alloc(W * H * 3), normal = Buffer.from(nor);
const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
const ramp = (stops, t) => { for (let i = 1; i < stops.length; i++) if (t <= stops[i][0] || i === stops.length - 1) { const [a, ca] = stops[i - 1], [b, cb] = stops[i]; return [0, 1, 2].map((k) => lerp(ca[k], cb[k], (t - a) / (b - a))); } };
const CAMO = [[0, [12, 13, 9]], [0.2, [42, 43, 31]], [0.36, [72, 70, 50]], [0.52, [98, 90, 66]], [0.75, [134, 122, 92]], [1, [160, 148, 118]]];
const GLOVE = [[0, [6, 6, 6]], [0.2, [14, 14, 14]], [0.42, [32, 31, 29]], [0.7, [62, 59, 54]], [1, [96, 92, 84]]];
const cuffV = (860 - 0) / 1000; // image row (0..1) where gloves start; see the split below
const split = ((1034 / 1200) - 0.44) / 0.56;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 3, v = y / H, r = col[i], g = col[i + 1], b = col[i + 2];
  const L = (0.3 * r + 0.59 * g + 0.11 * b) / 255, glove = v > split;
  const c = ramp(glove ? GLOVE : CAMO, glove ? L * 1.05 : L * 1.02);
  color[i] = c[0]; color[i + 1] = c[1]; color[i + 2] = c[2];
  const s = spec[i] / 255; orm[i] = 255 * Math.min(1, 0.45 + L * 1.6); orm[i + 1] = 255 * (glove ? lerp(0.82, 0.55, s * 1.6) : lerp(0.96, 0.84, s)); orm[i + 2] = glove ? 255 : 0; // blue = glove mask, not metalness
}
// cover the insignia patches with plain cloth from the lower sleeve, feathered
for (const [x0, y0, w, h, sx, sy] of [[350, 225, 245, 345, 185, 655], [1450, 225, 245, 345, 1595, 655]]) {
  for (const buf of [color, orm, normal]) {
    const src = Buffer.from(buf);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const f = Math.min(1, Math.min(x, y, w - 1 - x, h - 1 - y) / 22), d = ((y0 + y) * W + x0 + x) * 3, o = ((sy + y) * W + sx + x) * 3;
      for (let k = 0; k < 3; k++) buf[d + k] = src[d + k] * (1 - f) + src[o + k] * f;
    }
  }
}
const raw = { raw: { width: W, height: H, channels: 3 } };
await sharp(color, raw).webp({ quality: 88 }).toFile(`${O}/arms_color.webp`);
await sharp(orm, raw).webp({ quality: 85 }).toFile(`${O}/arms_orm.webp`);
await sharp(normal, raw).webp({ quality: 92 }).toFile(`${O}/arms_normal.webp`);
await sharp(`${C}/leather_white_nor_gl.jpg`).resize(512).webp({ quality: 88 }).toFile(`${O}/detail_leather.webp`);
await sharp(`${C}/rough_linen_nor_gl.jpg`).resize(512).webp({ quality: 88 }).toFile(`${O}/detail_cloth.webp`);
const dir = process.argv[2];
if (dir) for (const [n, q] of [['color', 90], ['orm', 88], ['normal', 93]]) await sharp(`${dir}/rifle_${n}.png`, { limitInputPixels: false }).removeAlpha().webp({ quality: q }).toFile(`${O}/rifle_${n}.webp`);
