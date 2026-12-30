import fs from 'node:fs';
import * as T from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { MeshoptEncoder } from 'meshoptimizer';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

// FBXLoader only touches the DOM to start loading textures, which we handle ourselves.
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, set src(_v) {} }) };
globalThis.window ??= globalThis;

export const CM = 0.01;
export const selection = JSON.parse(fs.readFileSync(new URL('./selection.json', import.meta.url), 'utf8'));
export const loadFbx = (file) => {
  const b = fs.readFileSync(file); const warn = console.warn; console.warn = () => {};
  try { return new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), ''); } finally { console.warn = warn; }
};
/** Facial bones are folded into the head, apart from the eyelids and the jaw. */
export const KEEP_FACE = new Set(['Bip01_LEyeBlinkTop', 'Bip01_REyeBlinkTop', 'Bip01_MJaw']);
const BODY = /^Bip01(_Pelvis|_Spine\d?|_Neck|_Head|_[LR]_(Clavicle|UpperArm|Forearm|Hand|Finger\d+|Thigh|Calf|Foot|Toe0))?$/;
export const keepBone = (name) => BODY.test(name) || KEEP_FACE.has(name);
export const isBodyBone = (name) => BODY.test(name);
export const io = async () => { await MeshoptEncoder.ready; return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }); };
export { T, MeshoptEncoder };
