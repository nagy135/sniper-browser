// Browser snippet for /dev-weapon.html: counts NaN, infinite and negative values the weapon scene writes to a half-float MSAA target after firing.
(() => {
  const { weapon, player, rifle, advance, THREE } = __weapon, W = 1280, H = 720;
  const r = new THREE.WebGLRenderer({ antialias: false }); r.setSize(W, H, false);
  r.shadowMap.enabled = true;
  const t = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }), px = new Uint16Array(W * H * 4);
  weapon.scene.environment = null; // belongs to the page's renderer
  const old = [];
  const run = (label, seconds) => {
    let nan = 0, inf = 0, neg = 0, max = 0;
    weapon.fire(); rifle.sinceShot = 0;
    for (let s = 0; s < seconds; s += 0.05) {
      advance(s === 0 ? 0.008 : 0.05); r.setRenderTarget(t); r.setClearColor(0, 1); r.clear(); r.render(weapon.scene, weapon.camera); r.readRenderTargetPixels(t, 0, 0, W, H, px);
      for (let i = 0; i < px.length; i++) { const v = px[i], e = (v >> 10) & 31; if (e === 31) { if (v & 1023) nan++; else inf++; } else if ((v & 0x8000) && (v & 0x7fff)) neg++; else if (e > max) max = e; }
    }
    old.push({ label, nan, inf, neg, maxValueBelow: 2 ** (max - 14) });
  };
  player.stanceBlend = 2; run('current, prone', 1.5); player.stanceBlend = 0; run('current, standing', 1.5);
  let haze; weapon.scene.traverse((o) => { if (o.material?.uniforms?.uTime && o.material.uniforms.uCol) haze = o.material; });
  haze.fragmentShader = haze.fragmentShader.replace('pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.6)', 'pow(1.0 - vUv.y, 1.6)').replace('clamp(band * m * uI, 0.0, 1.0)', 'band * m * uI'); haze.needsUpdate = true;
  run('control: first haze shader', 1.0);
  return old;
})()
