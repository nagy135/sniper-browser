// Compresses the GLBs (meshopt, positions stay float so pivots survive): node tools/weapon/pack.mjs <rifle_raw.glb> <arms_raw.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
for (const [src, out] of [[process.argv[2], 'rifle.glb'], [process.argv[3], 'arms.glb']]) {
  const doc = await io.read(src);
  await doc.transform(dedup(), weld(), prune({ keepAttributes: true, keepLeaves: true }), reorder({ encoder: MeshoptEncoder, target: 'size' }), quantize({ pattern: /^(NORMAL|TANGENT|TEXCOORD_0|WEIGHTS_0)$/, quantizeTexcoord: 14, quantizeNormal: 12 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(`public/assets/weapon/${out}`, doc);
}
