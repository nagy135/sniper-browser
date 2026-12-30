#!/usr/bin/env node
/** Live-context checks in muted headless Chrome: autoplay lock, fallback without files, voice cap, clean-up, tab-hide, loop seams of decoded files. */
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
const url = 'http://localhost:5199/dev-audio.html';
{
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('[pageerror]', e.message)); p.on('console', (m) => { if (['warning', 'error'].includes(m.type())) console.log(`[${m.type()}]`, m.text().slice(0, 200), m.location().url); });
  await p.goto(url); await p.waitForFunction('window.__ready');
  console.log('before gesture:', await p.evaluate(() => { const a = window.__audio; a.play('shot'); a.ambience({ wind: 1, rain: 0.5 }); window.h = a.loop('engine'); return a.stats(); }));
  await p.mouse.click(5, 5); await p.waitForTimeout(1500);
  console.log('after gesture: ', await p.evaluate(() => window.__audio.stats()));
  console.log('60 shots burst:', await p.evaluate(() => { for (let i = 0; i < 60; i++) for (const n of ['shot', 'casing', 'impact', 'footstep', 'ui-click']) window.__audio.play(n, { surface: 'rock' }); return window.__audio.stats(); }));
  console.log('stopAll + 7 s: ', await p.evaluate(async () => { window.__audio.stopAll(0.5); window.h.stop(); await new Promise((r) => setTimeout(r, 7000)); return window.__audio.stats(); }));
  console.log('hidden/visible:', await p.evaluate(async () => { const set = (v) => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); return new Promise((r) => setTimeout(r, 300)); }; await set(true); const a = window.__audio.stats().state; await set(false); return [a, window.__audio.stats().state]; }));
  console.log(await p.evaluate(async () => {
    const { MANIFEST, LOOP_PAD } = await import('/src/audio/manifest.ts'), dec = new OfflineAudioContext(1, 1, 48000), out = [];
    for (const [id, m] of Object.entries(MANIFEST)) for (const f of m.files) {
      const x = (await dec.decodeAudioData(await (await fetch(`/assets/audio/${f}`)).arrayBuffer())), d = x.getChannelData(0); let dc = 0, pk = 0; for (const v of d) { dc += v; pk = Math.max(pk, Math.abs(v)); } dc /= d.length;
      if (Math.abs(dc) > 0.002 || pk > 1) out.push(`${f} dc ${dc.toFixed(4)} peak ${pk.toFixed(2)}`);
      if (!m.loop) { if (Math.abs(d[d.length - 1]) > 0.01) out.push(`${f} ends at ${d[d.length - 1].toFixed(3)}`); continue; }
      const a = Math.round(LOOP_PAD * 48000), n = Math.round(m.loop * 48000), y = new Float32Array(9600); // seam in the middle
      for (let i = 0; i < 9600; i++) y[i] = i < 4800 ? d[a + n - 4800 + i] : d[a + i - 4800];
      const hf = (s) => { let e = 0; for (let i = s + 2; i < s + 240; i++) e += (y[i] - 2 * y[i - 1] + y[i - 2]) ** 2; return e; }; const all = []; for (let i = 0; i < 9600 - 240; i += 120) all.push(hf(i)); const seam = Math.max(hf(4680), hf(4740)), max = Math.max(...all.filter((_, i) => Math.abs(i * 120 - 4720) > 300));
      out.push(`seam ${id}: ${(10 * Math.log10(seam / max)).toFixed(1)} dB re loudest neighbour, decoded ${(x.duration - m.loop - 2 * LOOP_PAD).toFixed(4)} s longer than expected`);
    }
    return out.join('\n');
  }));
  await p.close();
}
{
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await p.route('**/assets/audio/**', (r) => r.abort()); const t = Date.now(); await p.goto(url); await p.waitForFunction('window.__ready', null, { timeout: 60000 }); await p.mouse.click(5, 5); await p.waitForTimeout(300);
  console.log('no files, synth ready in', Date.now() - t, 'ms:', await p.evaluate(async () => { const a = window.__audio; a.play('shot'); a.play('impact', { surface: 'metal' }); a.ambience({ rain: 1, birds: 1 }); a.loop('train'); await new Promise((r) => setTimeout(r, 1500)); return a.stats(); }));
}
await b.close();
