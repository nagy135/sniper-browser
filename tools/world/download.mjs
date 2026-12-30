#!/usr/bin/env node
/** Downloads the CC0 sources listed in lists.mjs into .cache/world (resumable). node tools/world/download.mjs [path filter] */
import { mkdirSync, existsSync, statSync, createWriteStream, renameSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MODELS, TEXTURES, SKIES, CARD_SOURCES } from './lists.mjs';
const ROOT = '.cache/world', UA = { 'User-Agent': 'world-kit-fetch/1.0' };
const only = process.argv[2];
const jobs = [];
const api = async (id) => {
  const f = `${ROOT}/api/${id}.json`; if (existsSync(f)) return JSON.parse(readFileSync(f));
  for (let i = 0; ; i++) try { const j = await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json(); mkdirSync(`${ROOT}/api`, { recursive: true }); writeFileSync(f, JSON.stringify(j)); return j; } catch (e) { if (i > 8) throw e; await new Promise((s) => setTimeout(s, 1000)); }
};
async function get(url, file, size) {
  if (existsSync(file) && (!size || statSync(file).size === size)) return;
  mkdirSync(dirname(file), { recursive: true });
  for (let i = 0; i < 7; i++) try {
    const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(file + '.part')); renameSync(file + '.part', file); return;
  } catch (e) { if (i === 6) console.log('FAILED', url, String(e)); await new Promise((s) => setTimeout(s, 800 * (i + 1))); }
}
async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const x = list[i++]; await fn(x); } })); }
// Priority order matters on slow links: lower number first. Hero 2K maps and 4K skies come after everything else works.
const FIRST = new Set(`grass grass_dry forest_floor dirt gravel rocky_terrain rock quarry cliff snow sand sand_gravel dry_ground asphalt concrete concrete_floor concrete_panels brick_red plaster_white plaster_beige plaster_grey plaster_worn
  mud_brick sandstone fort_wall corrugated metal_painted metal_rust roof_tiles roof_gravel wood_planks wood_barn wood_deck burlap hay farm_soil gravel_road`.split(/\s+/));
const HEAVY = new Set(['fir_tree_01', 'pine_tree_01']); // textures only, the meshes are gigabytes
const push = (prio, url, file, size) => jobs.push([url, file, size, prio]);
await Promise.all([
  pool(TEXTURES, 8, async (t) => {
    const f = await api(t.id), base = FIRST.has(t.key) ? 1 : 3;
    const diff = f.Diffuse ?? f.diffuse ?? Object.entries(f).find(([k]) => /^(diff|col)/i.test(k))?.[1];
    const parts = { diff, nor: f.nor_gl, arm: f.arm, rough: f.arm ? null : f.Rough, ao: f.arm ? null : f.AO, disp: f.Displacement };
    for (const [k, v] of Object.entries(parts)) if (v?.['1k']) { const x = v['1k'].jpg ?? v['1k'].png, e = v['1k'].jpg ? 'jpg' : 'png'; push(base, x.url, `${ROOT}/textures/${t.id}/${k}.${e}`, x.size);
      if (t.size >= 2048 && FIRST.has(t.key) && (k === 'diff' || k === 'nor') && v['2k']?.jpg) push(5, v['2k'].jpg.url, `${ROOT}/textures/${t.id}/${k}2k.jpg`, v['2k'].jpg.size); }
  }),
  pool([...CARD_SOURCES.map((id) => ({ id, tree: true })), ...MODELS], 8, async (m) => {
    const f = await api(m.id), g = f.gltf['1k'].gltf, heavy = HEAVY.has(m.id);
    const total = Object.values(g.include).reduce((a, x) => a + x.size, 0), prio = /^(fir_sapling|pine_sapling_small|island_tree_02|shrub_02|boulder_01|rock_face_01)$/.test(m.id) ? 0 : heavy ? 2 : m.id === 'island_tree_01' ? 5 : m.tree || total < 5e6 ? 2 : total < 12e6 ? 3 : 4;
    push(1, g.url, `${ROOT}/models/${m.id}/${m.id}.gltf`, g.size);
    // The JPG glTF loses the opacity channel, so fetch it separately
    for (const [k, v] of Object.entries(f)) if (/alpha|opacity/i.test(k) && v?.['1k']) { const x = v['1k'].png ?? v['1k'].jpg; push(1, x.url, `${ROOT}/models/${m.id}/alpha/${k}.${v['1k'].png ? 'png' : 'jpg'}`, x.size); }
    for (const [p, x] of Object.entries(g.include)) if (!(heavy && p.endsWith('.bin'))) push(prio, x.url, `${ROOT}/models/${m.id}/${p}`, x.size);
  }),
  pool(SKIES, 6, async (s) => {
    const f = await api(s.id), a = f.hdri['2k'].hdr, b = f.hdri['4k'].hdr;
    push(0, a.url, `${ROOT}/skies/${s.key}_2k.hdr`, a.size); push(s.width >= 8192 ? 5 : 6, b.url, `${ROOT}/skies/${s.key}_big.hdr`, b.size);
  }),
]);
if (only !== undefined) jobs.splice(0, jobs.length, ...jobs.filter((j) => j[1].includes(only)));
const sum = (l) => (l.reduce((a, j) => a + (j[2] ?? 0), 0) / 1e6).toFixed(0) + ' MB';
for (let i = 0; i < 7; i++) console.log('prio', i, jobs.filter((j) => j[3] === i).length, sum(jobs.filter((j) => j[3] === i)));
jobs.sort((a, b) => a[3] - b[3] || (a[2] ?? 0) - (b[2] ?? 0));
const t0 = Date.now(); let done = 0;
await pool(jobs, 12, async (j) => { await get(...j); if (++done % 50 === 0) console.log(done, ((Date.now() - t0) / 1000).toFixed(0) + 's'); });
console.log('done', ((Date.now() - t0) / 1000).toFixed(0) + 's');
