// Films the look inside the body in the replay, close up and step by step. Needs `npm run dev`.
//   node tools/inside.mjs m01 [seconds into the mission = 20] [chest|head|abdomen|pelvis|L_Hand|...] [pictures = 12]
// Writes shots/inside-m01-chest.png. With CLIP=1 it also writes an .mp4 at 24 pictures a second (needs ffmpeg).
// SHIFT=x,y moves the point of aim on the target, in metres to the right and up. Prints what was hit and how long the preparation took.
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { ANGLE, takeSlot } from './slot.mjs';

const [mission = 'm01', at = '20', zone = 'chest', count = '12'] = process.argv.slice(2), clip = !!process.env.CLIP;
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: clip ? { width: 960, height: 540 } : { width: 1280, height: 720 } });
page.on('pageerror', (e) => { console.log(`error: ${e.message}`); process.exitCode = 1; });
page.on('console', (m) => { if (m.type() === 'error') { console.log(m.text().slice(0, 1500)); process.exitCode = 1; } });
// The same shot every time: the clock stops when the mission is ready, and chance starts from a fixed number there
await page.addInitScript(() => {
  let ready = false;
  Object.defineProperty(window, '__ready', { get: () => ready, set: (on) => { ready = on; if (!on) return; window.game.debug.speed(0); let n = 7; Math.random = () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; } });
});
await page.goto(`${process.env.BASE ?? 'http://localhost:5199'}/?mission=${mission}`);
await page.waitForFunction('window.__ready', null, { timeout: 120000 });
const info = await page.evaluate(([at, zone, shift]) => {
  const g = window.game;
  g.debug.speed(0); g.changeSettings({ blood: true, killCam: true }); g.debug.skip(at); g.debug.scope(14); g.debug.skip(0.6);
  const s = g.session, run = (done) => { let n = 0; while (g.mode === 'play' && !done() && n++ < 900) g.step(1 / 60, false); return g.mode === 'play' && !!done(); };
  const t = s.actors.get(s.runtime.targetId);
  if (shift || zone === 'abdomen' || zone === 'pelvis') {
    const p = t.zonePosition(zone, t.position.clone()), e = s.d.camera.matrixWorld.elements;
    p.x += e[0] * (shift?.[0] ?? 0); p.z += e[2] * (shift?.[0] ?? 0); p.y += shift?.[1] ?? 0;
    s.player.state.aimBlend = 1; s.perfectAim(t, p); s.fire();
  } else g.debug.autoShot(zone);
  const xray = s.xray, begin = xray.begin.bind(xray), face = xray.face.bind(xray), ms = [];
  const prepare = xray.prepare.bind(xray);
  xray.prepare = (...a) => { const t = performance.now(), busy = !!xray.work; prepare(...a); if (busy) ms.push(performance.now() - t); };
  xray.begin = (...a) => { const t = performance.now(), r = begin(...a); ms.push(performance.now() - t); return r; };
  xray.face = (...a) => { const t = performance.now(), r = face(...a); ms.push(performance.now() - t); return r; };
  if (!run(() => s.killCam && s.killCam.inside !== null)) return { error: 'never got inside', shots: s.shots };
  return { zone: s.shots[0].zone, total: s.xray.passage.total, found: s.xray.found.map((f) => `${f.label} ${f.when.toFixed(2)}`), ms: ms.map((n) => +n.toFixed(1)).join(" "), pieces: xray.shatter.cellCount, corners: xray.shatter.count, triangles: xray.shatter.ranges.map((r) => r[1] / 3) };
}, [+at, zone, process.env.SHIFT?.split(',').map(Number)]);
console.log(JSON.stringify(info));
if (!info.total) { await browser.close(); process.exit(1); }
if (process.env.PERF) {
  // Time of one picture with and without the pieces, waiting for the GPU each time
  console.log(await page.evaluate(() => {
    const g = window.game, s = g.session, x = s.xray, gl = document.querySelector('canvas').getContext('webgl2'), px = new Uint8Array(4), out = [];
    while (s.killCam.inside < 1.5) g.step(1 / 60, false);
    const draw = (n) => { const t = performance.now(); for (let i = 0; i < n; i++) { g.step(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return ((performance.now() - t) / n).toFixed(1); };
    const pieces = x.root.children.filter((o) => o.material?.defines?.SHARDS);
    draw(5); out.push('all ' + draw(25));
    for (const o of pieces) o.visible = false; out.push('without pieces ' + draw(25));
    x.bits.visible = false; out.push('nor drops ' + draw(25));
    x.root.visible = false; out.push('no organs ' + draw(25));
    return out.join(', ') + ' ms';
  }));
  await browser.close(); process.exit(0);
}
const name = `shots/inside-${mission}-${zone}`, tiles = [], frames = `${name}-frames`;
mkdirSync(frames, { recursive: true });
const from = 0.3, to = info.total - 0.45, n = clip ? Math.floor(info.total * 24) : +count, every = Math.max(1, Math.round(n / +count));
for (let i = 0; i < n; i++) {
  const t = clip ? i / 24 : from + ((to - from) * i) / (n - 1);
  await page.evaluate((t) => { const g = window.game, s = g.session; let k = 0; while (s.killCam?.inside !== null && s.killCam.inside < t && k++ < 600) g.step(1 / 120, false); g.step(0, true); }, t);
  await page.waitForTimeout(clip ? 20 : 60);
  const shot = await page.screenshot(clip ? { type: 'jpeg', quality: 92 } : {});
  if (clip) writeFileSync(`${frames}/${String(i).padStart(4, '0')}.jpg`, shot);
  if (!clip || i % every === 0) tiles.push(await sharp(shot).extract(clip ? { left: 180, top: 45, width: 600, height: 450 } : { left: 240, top: 60, width: 800, height: 600 }).resize(640).toBuffer());
}
await sharp({ create: { width: 1920, height: Math.ceil(tiles.length / 3) * 480, channels: 3, background: '#111' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % 3) * 640, top: Math.floor(i / 3) * 480 }))).png().toFile(`${name}.png`);
if (clip) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '24', '-i', `${frames}/%04d.jpg`, '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', `${name}.mp4`]);
rmSync(frames, { recursive: true });
console.log(`${name}.png`);
await browser.close();
