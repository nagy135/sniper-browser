#!/usr/bin/env node
/**
 * .cache/world/models → public/assets/models/<id>.glb (meshopt + WebP) with a LOD chain.
 * Solid meshes: meshoptimizer edge collapse. Leaves: whole leaf cards are dropped at random and the rest is enlarged, which keeps the silhouette and density.
 * node tools/world/models.mjs [id ...] [--force]
 */
import { Document, NodeIO, Logger } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { meshopt, prune, dedup } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { MODELS } from './lists.mjs';
const SRC = '.cache/world/models', OUT = 'public/assets/models', META = '.cache/world/meta';
mkdirSync(OUT, { recursive: true }); mkdirSync(META, { recursive: true });
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const args = process.argv.slice(2), force = args.includes('--force'), ids = args.filter((a) => !a.startsWith('--'));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const complete = (id) => { const f = `${SRC}/${id}/${id}.gltf`; if (!existsSync(f)) return false; const j = JSON.parse(readFileSync(f)); return [...(j.images ?? []), ...j.buffers].every((x) => existsSync(`${SRC}/${id}/${decodeURIComponent(x.uri)}`)); };

function weld(p) { // → plain arrays with an index
  const pos = p.getAttribute('POSITION'), nor = p.getAttribute('NORMAL'), uv = p.getAttribute('TEXCOORD_0'), idx = p.getIndices();
  const get = (a, n) => { const o = new Float32Array(a.getCount() * n), e = []; for (let i = 0; i < a.getCount(); i++) { a.getElement(i, e); for (let c = 0; c < n; c++) o[i * n + c] = e[c]; } return o; };
  const P = get(pos, 3), n = pos.getCount(); return { P, N: nor ? get(nor, 3) : new Float32Array(n * 3), U: uv ? get(uv, 2) : new Float32Array(n * 2), I: idx ? Uint32Array.from(idx.getArray()) : Uint32Array.from({ length: n }, (_, i) => i) };
}
function compact(g) {
  const map = new Int32Array(g.P.length / 3).fill(-1); let n = 0; const I = new Uint32Array(g.I.length); for (let i = 0; i < g.I.length; i++) { const v = g.I[i]; if (map[v] < 0) map[v] = n++; I[i] = map[v]; }
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2); for (let v = 0; v < map.length; v++) { const m = map[v]; if (m < 0) continue; P.set(g.P.subarray(v * 3, v * 3 + 3), m * 3); N.set(g.N.subarray(v * 3, v * 3 + 3), m * 3); U.set(g.U.subarray(v * 2, v * 2 + 2), m * 2); }
  return { P, N, U, I };
}
function simplify(g, tris) {
  if (g.I.length / 3 <= tris) return g;
  const attrs = new Float32Array((g.P.length / 3) * 5); for (let i = 0; i < g.P.length / 3; i++) { attrs.set(g.N.subarray(i * 3, i * 3 + 3), i * 5); attrs[i * 5 + 3] = g.U[i * 2]; attrs[i * 5 + 4] = g.U[i * 2 + 1]; }
  let [I] = MeshoptSimplifier.simplifyWithAttributes(g.I, g.P, 3, attrs, 5, [0.5, 0.5, 0.5, 1, 1], null, Math.floor(tris) * 3, 0.3, ['Prune']);
  if (I.length > tris * 3 * 1.6) [I] = MeshoptSimplifier.simplifySloppy(g.I, g.P, 3, null, Math.floor(tris) * 3, 0.5);
  return compact({ ...g, I });
}
/** Connected pieces (cards, leaves, twigs) by shared position */
function pieces(g) {
  const n = g.P.length / 3, key = new Map(), rep = new Uint32Array(n);
  for (let i = 0; i < n; i++) { const k = `${Math.round(g.P[i * 3] * 5e4)},${Math.round(g.P[i * 3 + 1] * 5e4)},${Math.round(g.P[i * 3 + 2] * 5e4)}`; const e = key.get(k); if (e === undefined) { key.set(k, i); rep[i] = i; } else rep[i] = e; }
  const up = new Uint32Array(n); for (let i = 0; i < n; i++) up[i] = rep[i];
  const root = (x) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  for (let i = 0; i < g.I.length; i += 3) { const a = root(g.I[i]), b = root(g.I[i + 1]), c = root(g.I[i + 2]); up[b] = a; up[root(c)] = a; }
  const out = new Map(); for (let i = 0; i < g.I.length; i += 3) { const r = root(g.I[i]); let l = out.get(r); if (!l) out.set(r, (l = [])); l.push(g.I[i], g.I[i + 1], g.I[i + 2]); }
  return [...out.values()];
}
let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
/** Order pieces once so that lower LODs are strict subsets of the higher ones (no popping of unrelated leaves). */
function thin(g, order, tris, maxScale = 2.6) {
  const total = g.I.length / 3; if (total <= tris) return g;
  let kept = 0, area = 0, all = 0; const take = []; for (const p of order) all += p.length; for (const p of order) { if (kept >= tris * 3) break; take.push(p); kept += p.length; } area = kept / all;
  const s = Math.min(maxScale, Math.pow(1 / area, 0.46)); const I = Uint32Array.from(take.flat()); const o = compact({ ...g, I });
  // enlarge each piece around the vertex nearest to its base (first vertex)
  let at = 0; const done = new Uint8Array(o.P.length / 3); for (const p of take) { const base = o.I[at]; const bx = o.P[base * 3], by = o.P[base * 3 + 1], bz = o.P[base * 3 + 2]; let cx = 0, cy = 0, cz = 0; for (let i = 0; i < p.length; i++) { const v = o.I[at + i]; cx += o.P[v * 3]; cy += o.P[v * 3 + 1]; cz += o.P[v * 3 + 2]; } cx /= p.length; cy /= p.length; cz /= p.length; void bx; void by; void bz;
    for (let i = 0; i < p.length; i++) { const v = o.I[at + i]; if (done[v]) continue; done[v] = 1; o.P[v * 3] = cx + (o.P[v * 3] - cx) * s; o.P[v * 3 + 1] = cy + (o.P[v * 3 + 1] - cy) * s; o.P[v * 3 + 2] = cz + (o.P[v * 3 + 2] - cz) * s; } at += p.length; }
  return o;
}
async function convert(m) {
  seed = 1234; const dir = `${SRC}/${m.id}`, src = await io.read(`${dir}/${m.id}.gltf`), doc = new Document(); doc.setLogger(new Logger(Logger.Verbosity.ERROR)); doc.createExtension(EXTTextureWebP).setRequired(true); const buffer = doc.createBuffer(), scene = doc.createScene();
  const alphas = existsSync(`${dir}/alpha`) ? readdirSync(`${dir}/alpha`).filter((f) => !f.endsWith('.part')) : [];
  const mats = new Map();
  for (const mat of src.getRoot().listMaterials()) {
    const name = mat.getName(), sn = name.replace(m.id, '').replace(/^_/, '').toLowerCase(), wantsAlpha = mat.getAlphaMode() !== 'OPAQUE' || (sn !== '' && alphas.some((a) => a.toLowerCase().startsWith(sn))), o = doc.createMaterial(name).setDoubleSided(mat.getDoubleSided() && wantsAlpha).setRoughnessFactor(mat.getRoughnessFactor()).setMetallicFactor(mat.getMetallicFactor()).setBaseColorFactor(mat.getBaseColorFactor());
    const glass = /glass/i.test(name) && !/wire/.test(name); let masked = false;
    const make = async (t, kind) => { if (!t) return null; let s = sharp(Buffer.from(t.getImage())).resize(m.size, m.size, { fit: 'inside', withoutEnlargement: true }).removeAlpha();
      if (kind === 'd' && wantsAlpha) { const short = name.replace(m.id, '').replace(/^_/, ''); const f = alphas.find((a) => short && a.toLowerCase().startsWith(short.toLowerCase())) ?? alphas.find((a) => /^(alpha|opacity)/i.test(a)) ?? (alphas.length === 1 ? alphas[0] : null);
        if (f) { const { data, info } = await s.raw().toBuffer({ resolveWithObject: true }); const a = await sharp(`${dir}/alpha/${f}`).resize(info.width, info.height, { fit: 'fill' }).toColourspace('b-w').removeAlpha().raw().toBuffer(); const ch = a.length / (info.width * info.height); const rgba = Buffer.alloc(info.width * info.height * 4); for (let i = 0; i < info.width * info.height; i++) { rgba[i * 4] = data[i * 3]; rgba[i * 4 + 1] = data[i * 3 + 1]; rgba[i * 4 + 2] = data[i * 3 + 2]; rgba[i * 4 + 3] = a[i * ch]; } s = sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } }); masked = true; } else console.log('  no alpha for', name, alphas.join()); }
      const img = await s.webp({ quality: kind === 'n' ? 84 : 80, alphaQuality: 90, smartSubsample: kind === 'n' }).toBuffer(); return doc.createTexture(`${name}_${kind}`).setImage(img).setMimeType('image/webp'); };
    const arm = await make(mat.getMetallicRoughnessTexture() ?? mat.getOcclusionTexture(), 'r');
    o.setBaseColorTexture(await make(mat.getBaseColorTexture(), 'd')).setNormalTexture(await make(mat.getNormalTexture(), 'n')).setMetallicRoughnessTexture(arm).setOcclusionTexture(arm);
    if (masked) o.setAlphaMode('MASK').setAlphaCutoff(0.4).setDoubleSided(true); else if (glass) o.setAlphaMode('BLEND').setBaseColorFactor([0.5, 0.55, 0.58, 0.4]).setRoughnessFactor(0.05);
    mats.set(mat, { o, leaf: masked && (m.tree || m.plant), glass });
  }
  const nodes = src.getRoot().listNodes().filter((n) => n.getMesh()); let total = 0; for (const n of nodes) for (const p of n.getMesh().listPrimitives()) total += (p.getIndices() ?? p.getAttribute('POSITION')).getCount() / 3;
  const variants = m.tree && nodes.length > 1; // the budget counts per variant for trees, per file otherwise
  const lodF = m.tree ? [1, 0.3, 0.09] : m.plant ? [1, 0.3] : m.tris > 1800 ? [1, 0.25] : [1]; const lodTris = lodF.map(() => 0); const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9], parts = [];
  for (const n of nodes) {
    const part = n.getName().replace(/_LOD0$/, ''); parts.push(part); const prims = n.getMesh().listPrimitives().map((p) => ({ g: weld(p), m: mats.get(p.getMaterial()) }));
    const nodeTris = prims.reduce((a, p) => a + p.g.I.length / 3, 0), budget = variants ? m.tris : Math.max(12, (m.tris * nodeTris) / total);
    const T = n.getTranslation(), local = n.getMatrix().slice(); local[12] = local[13] = local[14] = 0; const [sx, sy, sz] = n.getScale(), [qx, qy, qz, qw] = n.getRotation(); const plain = Math.abs(sx - 1) + Math.abs(sy - 1) + Math.abs(sz - 1) + Math.abs(qx) + Math.abs(qy) + Math.abs(qz) < 1e-6; void qw;
    const leafy = prims.filter((p) => p.m?.leaf), wood = prims.filter((p) => !p.m?.leaf); const leafShare = leafy.length && wood.length ? 0.68 : leafy.length ? 1 : 0;
    for (const p of leafy) { p.pieces = pieces(p.g); for (let i = p.pieces.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p.pieces[i], p.pieces[j]] = [p.pieces[j], p.pieces[i]]; } }
    const lt = leafy.reduce((a, p) => a + p.g.I.length / 3, 0), wt = wood.reduce((a, p) => a + p.g.I.length / 3, 0); const cur = prims.map((p) => p.g);
    lodF.forEach((f, lod) => {
      const holder = doc.createNode(`${part}__lod${lod}`).setTranslation(T), mesh = doc.createMesh(part), child = doc.createNode(part).setMesh(mesh); holder.addChild(child); scene.addChild(holder);
      prims.forEach((p, i) => {
        const isLeaf = p.m?.leaf, want = Math.max(8, isLeaf ? (budget * f * leafShare * p.g.I.length) / 3 / lt : (budget * f * (1 - leafShare) * p.g.I.length) / 3 / wt);
        let g; if (isLeaf) { const avg = p.g.I.length / 3 / p.pieces.length; g = avg > 60 && p.pieces.length < 40 ? simplify(p.g, want) : thin(p.g, p.pieces, want); } else g = cur[i] = simplify(cur[i], want);
        if (!plain) { const o = new Float32Array(g.P.length), q = new Float32Array(g.N.length); for (let v = 0; v < g.P.length / 3; v++) for (let r = 0; r < 3; r++) { o[v * 3 + r] = local[r] * g.P[v * 3] + local[4 + r] * g.P[v * 3 + 1] + local[8 + r] * g.P[v * 3 + 2]; q[v * 3 + r] = local[r] * g.N[v * 3] + local[4 + r] * g.N[v * 3 + 1] + local[8 + r] * g.N[v * 3 + 2]; } g = { ...g, P: o, N: q }; }
        lodTris[lod] += g.I.length / 3; if (lod === 0) for (let v = 0; v < g.P.length; v += 3) for (let c = 0; c < 3; c++) { const x = g.P[v + c] + (nodes.length > 1 && !variants ? T[c] : 0); if (x < min[c]) min[c] = x; if (x > max[c]) max[c] = x; }
        const acc = (a, t) => doc.createAccessor().setArray(a).setType(t).setBuffer(buffer);
        mesh.addPrimitive(doc.createPrimitive().setAttribute('POSITION', acc(g.P, 'VEC3')).setAttribute('NORMAL', acc(g.N, 'VEC3')).setAttribute('TEXCOORD_0', acc(g.U, 'VEC2')).setIndices(acc(g.I, 'SCALAR')).setMaterial(p.m?.o ?? null));
      });
    });
  }
  await doc.transform(dedup(), prune({ keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeTexcoord: 14, quantizeNormal: 10 }));
  try { await io.write(`${OUT}/${m.id}.glb`, doc); } catch (e) { // some UV layouts break the meshopt encoder: ship quantised only
    for (const x of doc.getRoot().listExtensionsUsed()) if (/meshopt/i.test(x.extensionName)) x.dispose(); const [b0, ...rest] = doc.getRoot().listBuffers(); for (const a of doc.getRoot().listAccessors()) a.setBuffer(b0); for (const b of rest) b.dispose(); await io.write(`${OUT}/${m.id}.glb`, doc); }
  const meta = { size: max.map((x, i) => +(x - min[i]).toFixed(3)), tris: Math.round(lodTris[0]), lodTris: lodTris.map(Math.round), surface: m.surface, parts, bytes: statSync(`${OUT}/${m.id}.glb`).size };
  writeFileSync(`${META}/${m.id}.json`, JSON.stringify(meta)); console.log(m.id, Math.round(total), '→', meta.lodTris.join('/'), (meta.bytes / 1e6).toFixed(2) + 'MB', meta.size.join('×'));
}
const todo = MODELS.filter((m) => (!ids.length || ids.includes(m.id)) && complete(m.id) && (force || !existsSync(`${OUT}/${m.id}.glb`) || !existsSync(`${META}/${m.id}.json`)));
const waiting = MODELS.filter((m) => !complete(m.id)).map((m) => m.id);
const deadline = Date.now() + 80000; // keep single runs short; rerun to continue
await Promise.all(Array.from({ length: 3 }, async () => { while (todo.length && Date.now() < deadline) { const m = todo.shift(); try { await convert(m); } catch (e) { console.log('ERROR', m.id, e.stack?.slice(0, 400)); } } }));
const all = {}; for (const m of MODELS) if (existsSync(`${META}/${m.id}.json`)) all[m.id] = JSON.parse(readFileSync(`${META}/${m.id}.json`));
writeFileSync('.cache/world/models.json', JSON.stringify(all)); console.log('left', todo.length, 'waiting for download', waiting.length, waiting.join(' '));
