#!/usr/bin/env node
/** Composes broadleaf spray cards (3 cells) from the scanned leaves of island_tree_02 → card_leaf_{d,n}.webp, and copies bark maps. */
import sharp from 'sharp';
import { existsSync } from 'node:fs';
const S = '.cache/world/models', OUT = 'public/assets/textures', C = 768;
let seed = 77; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const L = `${S}/island_tree_02`, a = await sharp(`${L}/alpha/leaves_alpha.png`).resize(1024, 1024).toColourspace('b-w').removeAlpha().raw().toBuffer({ resolveWithObject: true });
const mask = await sharp(a.data, { raw: { width: 1024, height: 1024, channels: a.info.channels } }).extractChannel(0).png().toBuffer();
const rgb = await sharp(`${L}/textures/island_tree_02_leaves_diff_1k.jpg`).resize(1024, 1024).removeAlpha().raw().toBuffer(), al8 = await sharp(mask).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
const rgba = Buffer.alloc(1024 * 1024 * 4); for (let i = 0; i < 1024 * 1024; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = al8.data[i * al8.info.channels]; }
const leaves = await sharp(rgba, { raw: { width: 1024, height: 1024, channels: 4 } }).png().toBuffer();
// boxes measured on the 1000 px alpha preview
const boxes = [[14, 18, 135, 385], [163, 18, 176, 375], [358, 28, 128, 335], [515, 45, 136, 320], [692, 18, 126, 396], [15, 626, 170, 350], [215, 574, 142, 410], [420, 600, 144, 385]].map((b) => b.map((x) => Math.round(x * 1.024)));
const cut = await Promise.all(boxes.map(([left, top, width, height]) => sharp(leaves).extract({ left, top, width, height }).png().toBuffer()));
const dl = [], nl = [];
for (let cell = 0; cell < 3; cell++) {
  const cx = cell * C + C / 2, items = [];
  const twig = (x, y, ang, len, w) => { const x2 = x + Math.sin(ang) * len, y2 = y - Math.cos(ang) * len; items.push({ svg: `<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" stroke="#4a3a28" stroke-width="${w}" stroke-linecap="round"/>` }); return [x2, y2]; };
  const leaf = (x, y, ang, s, tone) => items.push({ x, y, ang, s, tone });
  const lean = (r() - 0.5) * 0.25; let x = cx, y = C - 4; const tips = [];
  for (let k = 0; k < 5; k++) { const [nx, ny] = twig(x, y, lean + (r() - 0.5) * 0.3, C * 0.15, 9 - k * 1.4); for (const e of [-1, 1]) if (k > 0 || r() > 0.4) { const an = lean + e * (0.55 + r() * 0.5), ln = C * (0.3 - k * 0.035) * (0.8 + r() * 0.35); const [tx, ty] = twig(nx, ny, an, ln, 4); tips.push([nx, ny, tx, ty, an]); } x = nx; y = ny; } tips.push([cx, C * 0.5, x, y, lean]);
  const lim = (v, lo, hi) => Math.max(lo, Math.min(hi, v)); const all = [];
  for (const [ax, ay, bx, by, an] of tips) for (let q = 0; q < 21; q++) { const f = 0.1 + 0.9 * (q / 20); all.push([ax + (bx - ax) * f, ay + (by - ay) * f, an + (q % 2 ? 1 : -1) * (0.35 + r() * 0.95), 50 + r() * 34, 0.62 + 0.55 * r()]); }
  all.sort((p, q) => p[4] - q[4]); const svg = items.map((i) => i.svg).join('');
  dl.push({ input: Buffer.from(`<svg width="${C}" height="${C}"><g transform="translate(${-cell * C},0)">${svg}</g></svg>`), left: cell * C, top: 0 }); nl.push({ input: Buffer.from(`<svg width="${C}" height="${C}"><g transform="translate(${-cell * C},0)">${svg.replaceAll('#4a3a28', '#8080ff')}</g></svg>`), left: cell * C, top: 0 });
  for (const [lx, ly, an, len, tone] of all) {
    const k = Math.floor(r() * cut.length), deg = (an * 180) / Math.PI; const base = sharp(cut[k]).resize({ height: Math.round(len), width: Math.round(len * (0.42 + r() * 0.12)), fit: 'fill' }).modulate({ brightness: tone, saturation: 0.95 + r() * 0.2, hue: Math.round((r() - 0.5) * 14) });
    const img = await sharp(await base.png().toBuffer()).rotate(deg, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true }); const mx = lx + Math.sin(an) * len * 0.5, my = ly - Math.cos(an) * len * 0.5;
    const left = Math.round(lim(mx - img.info.width / 2, cell * C + 3, cell * C + C - img.info.width - 3)), top = Math.round(lim(my - img.info.height / 2, 3, C - img.info.height - 3)); dl.push({ input: img.data, left, top });
    const al = await sharp(img.data).extractChannel(3).toBuffer(); const n = [(r() - 0.5) * 0.9, (r() - 0.5) * 0.9]; const m = Math.hypot(n[0], n[1], 1); nl.push({ input: await sharp({ create: { width: img.info.width, height: img.info.height, channels: 3, background: { r: Math.round((n[0] / m) * 127 + 128), g: Math.round((n[1] / m) * 127 + 128), b: Math.round(127 / m + 128) } } }).joinChannel(al).png().toBuffer(), left, top });
  }
}
const blank = (bg) => sharp({ create: { width: C * 3, height: C, channels: 4, background: bg } });
const d = await blank({ r: 62, g: 74, b: 34, alpha: 0 }).composite(dl).raw().toBuffer({ resolveWithObject: true });
for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] < 8) { d.data[i] = 62; d.data[i + 1] = 74; d.data[i + 2] = 34; } // no dark fringes in the mips
await sharp(d.data, { raw: d.info }).webp({ quality: 84, alphaQuality: 90, exact: true }).toFile(`${OUT}/card_leaf_d.webp`);
await sharp(await blank({ r: 128, g: 128, b: 255, alpha: 1 }).composite(nl).removeAlpha().png().toBuffer()).webp({ quality: 85 }).toFile(`${OUT}/card_leaf_n.webp`);
for (const [k, id] of [['fir', 'fir_tree_01'], ['pine', 'pine_tree_01']]) for (const [s, t] of [['diff', 'd'], ['nor_gl', 'n']]) { const f = `${S}/${id}/textures/${id}_bark_${s}_1k.jpg`; if (existsSync(f)) await sharp(f).webp({ quality: 82 }).toFile(`${OUT}/bark_${k}_${t}.webp`); else console.log('missing', f); }
console.log('leaf cards done');
