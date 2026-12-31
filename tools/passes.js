// What each post-processing step costs, measured in turns on the same page: node tools/shot.mjs … --eval "$(cat tools/passes.js)"
(async () => { if (window.PRE) window.PRE();
  const p = game.pipeline, c = p.composer, base = c.inputBuffer.samples;
  const set = {
    all: () => {}, msaa2: () => { p.multisample(2); }, msaa0: () => { p.multisample(0); }, noAO: () => { p.ao.enabled = false; }, noMotion: () => { p.motionBlur = false; },
    noSMAA: () => { p.smaa.enabled = false; }, noViewmodel: () => { p.viewmodel.enabled = false; },
    noShadows: () => { p.renderer.shadowMap.autoUpdate = false; },
  };
  const reset = () => { p.multisample(base); p.ao.enabled = true; p.motionBlur = true; p.smaa.enabled = true; p.viewmodel.enabled = true; p.renderer.shadowMap.autoUpdate = true; };
  const out = {};
  for (let round = 0; round < 3; round++) for (const [k, f] of Object.entries(set)) { reset(); f(); game.debug.bench(2); (out[k] ??= []).push(game.debug.bench(14)); await new Promise((r) => setTimeout(r, 0)); }
  reset();
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Math.min(...v)]));
})()
