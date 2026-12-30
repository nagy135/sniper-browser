(() => {
  // Which objects write NaN/Inf into the HDR frame?
  const g = game, r = g.pipeline.renderer, T = g.scene.environment.constructor;
  const RT = g.pipeline.optics.periphery.constructor, rt = new RT(400, 225, { type: 1016, depthBuffer: true });
  const buf = new Uint16Array(400 * 225 * 4);
  const count = () => { r.setRenderTarget(rt); r.clear(); r.render(g.scene, g.camera); r.readRenderTargetPixels(rt, 0, 0, 400, 225, buf); let n = 0; for (let i = 0; i < buf.length; i++) if ((i & 3) < 3 && (buf[i] & 0x7c00) === 0x7c00) n++; return n; };
  const total = count(), out = [];
  if (total) {
    const list = []; g.scene.traverseVisible((o) => (o.isMesh || o.isPoints || o.isSprite) && list.push(o));
    let i = 0; const test = (part) => { part.forEach((o) => (o.visible = false)); const n = count(); part.forEach((o) => (o.visible = true)); return n; };
    const seek = (part, base) => { if (i++ > 60 || out.length > 6) return; if (test(part) >= base) return; if (part.length === 1) { out.push((part[0].name || part[0].type) + ' / ' + (part[0].material.name || part[0].material.type) + ' in ' + (part[0].parent?.name ?? '')); return; } const h = part.length >> 1; seek(part.slice(0, h), base); seek(part.slice(h), base); };
    seek(list, total);
  }
  r.setRenderTarget(null); rt.dispose();
  return { total, out };
})()
