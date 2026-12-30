#!/usr/bin/env node
/** Rocketbox animation FBX → shared skeleton-only clip GLBs (clips-m.glb, clips-f.glb) plus clips.json with durations and ground speeds. */
import fs from 'node:fs'; import path from 'node:path';
import { Document } from '@gltf-transform/core'; import { EXTMeshoptCompression } from '@gltf-transform/extensions'; import { resample } from '@gltf-transform/functions';
import { T, CM, selection, loadFbx, isBodyBone, KEEP_FACE, io } from './lib.mjs';
const src = process.argv[2] ?? '.cache/rb/anim', out = 'public/assets/characters', NIO = await io();
const LOCO = /^(walk|run)/, ONCE = /^(crouch-in|crouch-out)$/, MAX = 14, BLEND = 0.7;
const meta = {};
for (const sex of ['m', 'f']) {
  const doc = new Document(); doc.createBuffer(); const scene = doc.createScene('clips'); const nodes = new Map(); const accT = new Map();
  for (const key of Object.keys(selection.clips)) {
    const file = path.join(src, `${sex}_${key}.fbx`); if (!fs.existsSync(file)) { if (sex === 'm' || selection.femaleClips.includes(key)) console.log('missing', sex, key); continue; }
    let fbx; try { fbx = loadFbx(file); } catch (e) { console.log('unreadable', file); continue; }
    const clip = fbx.animations[0], tracks = new Map(clip.tracks.map((t) => [t.name, t]));
    const loco = LOCO.test(key), once = ONCE.test(key), full = clip.duration, fps = loco ? 30 : 15;
    const D = loco || once ? full : Math.min(MAX, full - BLEND), frames = Math.max(2, Math.round(D * fps) + 1), step = D / (frames - 1);
    const interp = new Map(); const at = (name, t) => { let i = interp.get(name); if (!i) { const tr = tracks.get(name); if (!tr) return null; interp.set(name, (i = tr.createInterpolant())); } return i.evaluate(Math.min(full, Math.max(0, t))); };
    const pos0 = [...at('Bip01.position', 0)], pos1 = [...at('Bip01.position', full)];
    const drift = loco ? [(pos1[0] - pos0[0]) / full, 0, (pos1[2] - pos0[2]) / full] : [0, 0, 0];
    meta[`${sex}:${key}`] = { duration: +D.toFixed(3), ...(loco ? { speed: +(Math.hypot(drift[0], drift[2]) * CM).toFixed(3) } : {}), ...(once ? { once: true } : {}) };
    const times = new Float32Array(frames).map((_, i) => i * step); const tk = `${frames}:${step}`; if (!accT.has(tk)) accT.set(tk, doc.createAccessor().setType('SCALAR').setArray(times));
    const anim = doc.createAnimation(key);
    const add = (name, prop, arr, type) => { let n = nodes.get(name); if (!n) { n = doc.createNode(name); scene.addChild(n); nodes.set(name, n); }
      const s = doc.createAnimationSampler().setInput(accT.get(tk)).setOutput(doc.createAccessor().setType(type).setArray(arr)).setInterpolation('LINEAR'); anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(n).setTargetPath(prop).setSampler(s)); };
    const off = loco || once ? 0 : BLEND;
    const q = new T.Quaternion(), q2 = new T.Quaternion(), prev = new T.Quaternion();
    for (const tr of clip.tracks) {
      const [bone, prop] = tr.name.split('.'); if (!isBodyBone(bone)) continue;
      const quat = prop === 'quaternion', posn = prop === 'position' && (bone === 'Bip01' || bone === 'Bip01_Spine'); if (!quat && !posn) continue;
      const arr = new Float32Array(frames * (quat ? 4 : 3));
      for (let i = 0; i < frames; i++) {
        const t = i * step, w = off ? Math.max(0, (t - (D - BLEND)) / BLEND) : 0, s = w * w * (3 - 2 * w);
        const a = [...at(tr.name, off + t)], b = s > 0 ? [...at(tr.name, t - (D - BLEND))] : null;
        if (quat) { q.fromArray(a); if (b) q.slerp(q2.fromArray(b), s); if (i && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w); prev.copy(q.normalize()); q.toArray(arr, i * 4); }
        else for (let k = 0; k < 3; k++) { let v = a[k]; if (b) v += (b[k] - v) * s; if (bone === 'Bip01') v -= drift[k] * t + (loco && k !== 1 ? pos0[k] : 0); arr[i * 3 + k] = v * CM; }
      }
      add(bone, quat ? 'rotation' : 'translation', arr, quat ? 'VEC4' : 'VEC3');
    }
  }
  await doc.transform(resample({ tolerance: 3e-4 }));
  // 16-bit rotations
  const seen = new Set();
  for (const a of doc.getRoot().listAnimations()) for (const c of a.listChannels()) { if (c.getTargetPath() !== 'rotation') continue; const o = c.getSampler().getOutput(); if (seen.has(o)) continue; seen.add(o); o.setArray(Int16Array.from(o.getArray(), (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767))).setNormalized(true); }
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const file = path.join(out, `clips-${sex}.glb`); fs.writeFileSync(file, await NIO.writeBinary(doc)); console.log(file, (fs.statSync(file).size / 1024) | 0, 'KB', doc.getRoot().listAnimations().length, 'clips');
}
fs.writeFileSync(path.join(out, 'clips.json'), JSON.stringify(meta, null, 1));
