#!/usr/bin/env node
/** Rocketbox FBX + TGA → compact GLB. node tools/characters/build-characters.mjs [--src .cache/rb] [--only key,key] [--size 1024] */
import fs from 'node:fs'; import path from 'node:path'; import sharp from 'sharp';
import { Document } from '@gltf-transform/core'; import { prune, dedup, reorder, quantize } from '@gltf-transform/functions'; import { EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { T, CM, selection, loadFbx, keepBone, io, MeshoptEncoder } from './lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const src = arg('src', '.cache/rb'), out = arg('out', 'public/assets/characters'), only = arg('only')?.split(','), SIZE = +arg('size', 1024);
const NIO = await io(); fs.mkdirSync(out, { recursive: true });

/** Paint over real-world insignia: clone a neighbouring area or fill with a plain patch. Rectangles are fractions of the texture. */
async function patched(img, list, w, h) {
  const base = await img.png().toBuffer(), over = [];
  for (const p of list) {
    const [x, y, W, H] = (p.clone ?? p.fill).map((v, i) => Math.round(v * (i % 2 ? h : w))); const f = Math.round(Math.min(W, H) * 0.1);
    const mask = Buffer.from(`<svg width="${W}" height="${H}"><defs><filter id="b"><feGaussianBlur stdDeviation="${f / 2}"/></filter></defs><rect x="${f}" y="${f}" width="${W - 2 * f}" height="${H - 2 * f}" fill="#fff" filter="url(#b)"/></svg>`);
    const src = p.clone ? await sharp(base).extract({ left: x + Math.round(p.clone[4] * w), top: y + Math.round(p.clone[5] * h), width: W, height: H }).ensureAlpha().png().toBuffer() : await sharp({ create: { width: W, height: H, channels: 4, background: p.color } }).png().toBuffer();
    over.push({ input: await sharp(src).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer(), left: x, top: y });
  }
  return sharp(await sharp(base).composite(over).png().toBuffer());
}
/** Spread hair colour into the transparent area, otherwise mip maps give dark fringes. */
function bleed(d, w, h) {
  let lv = [{ w, h, c: Float32Array.from({ length: w * h * 4 }, (_, i) => { const a = d[(i & ~3) + 3] / 255; return (i & 3) === 3 ? a : d[i] * a; }) }];
  while (lv.at(-1).w > 1 && lv.at(-1).h > 1) { const p = lv.at(-1), W = p.w >> 1, H = p.h >> 1, c = new Float32Array(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let k = 0; k < 4; k++) c[(y * W + x) * 4 + k] = p.c[(y * 2 * p.w + x * 2) * 4 + k] + p.c[(y * 2 * p.w + x * 2 + 1) * 4 + k] + p.c[((y * 2 + 1) * p.w + x * 2) * 4 + k] + p.c[((y * 2 + 1) * p.w + x * 2 + 1) * 4 + k]; lv.push({ w: W, h: H, c }); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i + 3] > 200) continue; for (let l = 0; l < lv.length; l++) { const L = lv[l], j = (Math.min(L.h - 1, y >> l) * L.w + Math.min(L.w - 1, x >> l)) * 4; if (L.c[j + 3] > 0.7) { for (let k = 0; k < 3; k++) d[i + k] = L.c[j + k] / L.c[j + 3]; break; } } }
  return d;
}
async function texture(file, { size, alpha, quality, patches }) {
  const b = fs.readFileSync(file); const t = new TGALoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  if (alpha) bleed(t.data, t.width, t.height);
  let s = sharp(Buffer.from(t.data.buffer, t.data.byteOffset, t.data.byteLength), { raw: { width: t.width, height: t.height, channels: 4 } });
  if (!alpha) s = s.removeAlpha();
  if (patches) s = await patched(s, patches, t.width, t.height);
  if (alpha && t.width > size) { // resize colour and alpha separately so transparent pixels do not darken the edges
    const H = Math.round(size * t.height / t.width), raw = { width: t.width, height: t.height, channels: 4 }, buf = Buffer.from(t.data.buffer, t.data.byteOffset, t.data.byteLength);
    const rgb = await sharp(buf, { raw }).removeAlpha().resize(size, H).raw().toBuffer(), a = await sharp(buf, { raw }).extractChannel(3).resize(size, H).raw().toBuffer();
    s = sharp(rgb, { raw: { width: size, height: H, channels: 3 } }).joinChannel(a, { raw: { width: size, height: H, channels: 1 } });
  } else if (t.width > size) s = s.resize(size, Math.round(size * t.height / t.width), { kernel: 'lanczos3' });
  return s.webp({ quality, alphaQuality: 90, effort: 5, smartSubsample: true, exact: alpha }).toBuffer();
}
const roughness = (m) => /head/.test(m) ? 0.55 : /helmet/.test(m) ? 0.45 : /pistol/.test(m) ? 0.4 : /glasses/.test(m) ? 0.2 : /opacity/.test(m) ? 0.6 : 0.85;

async function build(key, rel) {
  const dir = path.join(src, 'Assets/Avatars', rel), name = path.basename(rel), fbx = path.join(dir, 'Export', `${name}.fbx`);
  const texDir = path.join(dir, 'Textures'), files = fs.existsSync(texDir) ? fs.readdirSync(texDir).filter((f) => f.endsWith('.tga')) : [];
  if (!fs.existsSync(fbx)) return console.log('skip (no fbx)', key);
  const root = loadFbx(fbx); root.updateMatrixWorld(true);
  const meshes = []; root.traverse((o) => o.isSkinnedMesh && meshes.push(o));
  const doc = new Document(); doc.createBuffer(); const scene = doc.createScene(key);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  // Skeleton, in metres
  const bones = [], nodes = new Map(); let bip; root.traverse((o) => { if (o.name === 'Bip01') bip ??= o; });
  const walk = (b, parent) => {
    let host = parent;
    if (keepBone(b.name)) {
      const n = doc.createNode(b.name); const m = new T.Matrix4().copy(b.matrixWorld);
      const pm = parent ? new T.Matrix4().copy(parent.bone.matrixWorld).invert().multiply(m) : m;
      const p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); pm.decompose(p, q, s);
      n.setTranslation(p.multiplyScalar(CM).toArray()).setRotation(q.toArray());
      (parent ? parent.node : scene).addChild(n); host = { bone: b, node: n, index: bones.length }; bones.push(host);
    }
    if (host) nodes.set(b.name, host); b.children.forEach((c) => walk(c, host));
  };
  walk(bip, null);
  const skin = doc.createSkin('skin'); const ibm = new Float32Array(16 * bones.length);
  bones.forEach((h, i) => { const m = h.bone.matrixWorld.clone(); m.elements[12] *= CM; m.elements[13] *= CM; m.elements[14] *= CM; m.invert().toArray(ibm, i * 16); skin.addJoint(h.node); });
  skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm)).setSkeleton(bones[0].node);
  // Geometry: bake the rest pose, group by material
  const groups = new Map(); let minY = 1e9, maxY = -1e9;
  for (const mesh of meshes) {
    const g = mesh.geometry, mats = [].concat(mesh.material), P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
    const B = mesh.skeleton.bones.map((b, i) => new T.Matrix4().multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix));
    const map = mesh.skeleton.bones.map((b) => nodes.get(b.name)?.index ?? 0);
    const v = new T.Vector3(), n = new T.Vector3(), a = new T.Vector3(), tmp = new T.Vector3();
    for (const gr of g.groups.length ? g.groups : [{ start: 0, count: P.count, materialIndex: 0 }]) {
      const mat = mats[gr.materialIndex].name; let G = groups.get(mat); if (!G) groups.set(mat, (G = { pos: [], nor: [], uv: [], j: [], w: [], idx: [], seen: new Map() }));
      for (let i = gr.start; i < gr.start + gr.count; i++) {
        v.set(0, 0, 0); n.set(0, 0, 0); const acc = new Map();
        for (let k = 0; k < 4; k++) { const w = SW.getComponent(i, k); if (!w) continue; const bi = SI.getComponent(i, k);
          v.addScaledVector(a.fromBufferAttribute(P, i).applyMatrix4(B[bi]), w); n.addScaledVector(tmp.fromBufferAttribute(N, i).transformDirection(B[bi]), w); acc.set(map[bi], (acc.get(map[bi]) ?? 0) + w); }
        v.multiplyScalar(CM); n.normalize(); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
        const js = [...acc].sort((x, y) => y[1] - x[1]).slice(0, 4); const sum = js.reduce((s, x) => s + x[1], 0) || 1; while (js.length < 4) js.push([0, 0]);
        const row = [v.x, v.y, v.z, n.x, n.y, n.z, U.getX(i), 1 - U.getY(i)]; const id = row.map((x) => x.toFixed(4)).join() + js.join();
        let at = G.seen.get(id);
        if (at === undefined) { at = G.pos.length / 3; G.seen.set(id, at); G.pos.push(v.x, v.y, v.z); G.nor.push(n.x, n.y, n.z); G.uv.push(row[6], row[7]); G.j.push(...js.map((x) => x[0])); G.w.push(...js.map((x) => x[1] / sum)); }
        G.idx.push(at);
      }
    }
  }
  const gm = doc.createMesh(key); const missing = [];
  for (const [mat, G] of groups) {
    const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr);
    const material = doc.createMaterial(mat).setRoughnessFactor(roughness(mat)).setMetallicFactor(0);
    const alpha = /opacity|glasses/.test(mat); const size = Math.min(SIZE, /helmet|equip|pistol|tools|glasses/.test(mat) ? 512 : SIZE);
    const col = files.find((f) => f.startsWith(`${mat}_color`)) ?? files.find((f) => f.startsWith(`${mat}_opacity_color`)) ?? files.find((f) => f.startsWith(mat.replace(/_opacity$/, '')) && /color/.test(f));
    const nor = files.find((f) => f === `${mat}_normal.tga`);
    if (col) material.setBaseColorTexture(doc.createTexture(`${mat}_color`).setMimeType('image/webp').setImage(await texture(path.join(texDir, col), { size, alpha, quality: 84, patches: selection.patches[mat] }))); else missing.push(`${mat} colour`);
    if (nor && !alpha) material.setNormalTexture(doc.createTexture(`${mat}_normal`).setMimeType('image/webp').setImage(await texture(path.join(texDir, nor), { size, alpha: false, quality: 86 }))); else if (!alpha) missing.push(`${mat} normal`);
    if (alpha) material.setAlphaMode('MASK').setAlphaCutoff(0.4).setDoubleSided(true);
    gm.addPrimitive(doc.createPrimitive().setMaterial(material).setIndices(acc('SCALAR', new Uint16Array(G.idx)))
      .setAttribute('POSITION', acc('VEC3', new Float32Array(G.pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(G.nor))).setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(G.uv)))
      .setAttribute('JOINTS_0', acc('VEC4', new Uint8Array(G.j))).setAttribute('WEIGHTS_0', acc('VEC4', new Float32Array(G.w))));
  }
  scene.addChild(doc.createNode('Body').setMesh(gm).setSkin(skin));
  await doc.transform(dedup(), prune({ keepLeaves: true }), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 13, quantizeWeight: 8 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const file = path.join(out, `${key}.glb`); fs.writeFileSync(file, await NIO.writeBinary(doc));
  console.log(key.padEnd(26), `${(fs.statSync(file).size / 1024) | 0} KB`, `feet ${minY.toFixed(3)} top ${maxY.toFixed(3)}`, `bones ${bones.length}`, `tris ${[...groups.values()].reduce((s, g) => s + g.idx.length / 3, 0)}`, [...groups.keys()].join(' '), missing.length ? `MISSING ${missing.join(', ')}` : '');
}
for (const [key, rel] of Object.entries(selection.characters)) if (!only || only.includes(key)) await build(key, rel).catch((e) => console.log('FAILED', key, e.stack?.split('\n').slice(0, 3).join(' ')));
