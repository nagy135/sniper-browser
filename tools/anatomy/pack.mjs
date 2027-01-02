// Meshopt compression: node tools/anatomy/pack.mjs <raw.glb>   Run it through tools/anatomy/build.sh
import { mkdirSync, statSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(process.argv[2]);
await doc.transform(weld(), prune({ keepAttributes: true }), reorder({ encoder: MeshoptEncoder, target: 'size' }),
  quantize({ quantizePosition: 13, quantizeNormal: 8, quantizeColor: 8, quantizationVolume: 'mesh' }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
mkdirSync('public/assets/anatomy', { recursive: true });
const out = 'public/assets/anatomy/anatomy.glb';
await io.write(out, doc);
console.log(out, `${Math.round(statSync(out).size / 1024)} KB`);
