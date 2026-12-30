import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  appType: 'mpa', // missing files answer 404 instead of index.html
  // public/ must stay watched: Vite only serves public files it has seen.
  server: { port: 5199, strictPort: true, hmr: false, watch: { ignored: ['**/shots/**', '**/.cache/**'] } },
  optimizeDeps: {
    include: [
      'three', 'postprocessing', 'n8ao', 'three-mesh-bvh', 'three/examples/jsm/loaders/GLTFLoader.js', 'three/examples/jsm/loaders/HDRLoader.js',
      'three/examples/jsm/libs/meshopt_decoder.module.js', 'three/examples/jsm/utils/SkeletonUtils.js', 'three/examples/jsm/utils/BufferGeometryUtils.js',
      'three/examples/jsm/controls/OrbitControls.js', 'three/examples/jsm/geometries/RoundedBoxGeometry.js',
    ],
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
  worker: { format: 'es' },
});
