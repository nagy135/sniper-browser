// Film the live trace and the last metres of the replay, using the mission's first aiming window by default.
//   BASE=http://localhost:5301 node tools/flight.mjs m01 [seconds] [zoom|hip] [chest|head|miss]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { ANGLE, takeSlot } from './slot.mjs';

const [mission = 'm01', at, view = '14', zone = 'chest'] = process.argv.slice(2);
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => { console.error(e); process.exitCode = 1; });
  page.on('console', (m) => { if (m.type() === 'error') { console.error(m.text()); process.exitCode = 1; } });
  await page.goto(`${process.env.BASE ?? 'http://localhost:5199'}/?mission=${mission}`);
  await page.waitForFunction('window.__ready', null, { timeout: 120000 });
  const duration = await page.evaluate(({ at, view, zone }) => {
    const g = window.game, s = g.session;
    g.debug.speed(0);
    g.debug.skip(at === undefined ? s.mission.aim[0].at : Number(at));
    if (view !== 'hip') g.debug.scope(Number(view));
    g.debug.skip(0.6);
    const target = s.actors.get(s.runtime.targetId);
    const solution = s.perfectAim(target, zone === 'miss' ? 'chest' : zone);
    if (zone === 'miss') s.player.state.yaw += .005;
    s.fire();
    return solution.time;
  }, { at, view, zone });
  console.log(mission, 'estimated flight', duration.toFixed(3));
  const tiles = [];
  const film = async (label, condition) => {
    const result = await page.evaluate((condition) => {
      const g = window.game, s = g.session, ready = new Function('s', `return ${condition}`);
      let frames = 0;
      while (g.mode === 'play' && !ready(s) && frames++ < 600) g.step(1 / 60, false);
      if (g.mode !== 'play' || !ready(s)) return null;
      g.step(0, true);
      const cam = s.killCam;
      if (cam) return [cam.real, cam.shot.hit.actor.point.distanceTo(cam.position)];
      const p = s.flights[0]?.shot.bullet.position.clone().project(g.camera);
      return p ? [p.x * g.camera.aspect, p.y] : [];
    }, condition);
    if (!result) throw new Error(`Did not reach ${label}`);
    console.log(label, ...result.map((v) => v.toFixed(3)));
    tiles.push(await sharp(await page.screenshot()).resize(640).toBuffer());
  };
  const sheet = async (name) => {
    mkdirSync('shots', { recursive: true });
    const suffix = (view === '14' ? '' : '-' + view) + (zone === 'chest' ? '' : '-' + zone);
    const path = `shots/${name}-${mission}${suffix}.png`;
    await sharp({ create: { width: 1920, height: Math.ceil(tiles.length / 3) * 360, channels: 3, background: '#111' } })
      .composite(tiles.map((input, i) => ({ input, left: (i % 3) * 640, top: Math.floor(i / 3) * 360 }))).png().toFile(path);
    console.log(path);
    tiles.length = 0;
  };
  for (const fraction of [.06, .16, .32, .55, .8, .93]) {
    await film(`${Math.round(fraction * 100)}%`, `s.rifle.state.sinceShot >= ${duration * fraction}`);
  }
  for (const delay of [0, .13, .45]) await film(`+${delay}`, `s.shots.length && s.rifle.state.sinceShot >= s.shots[0].flightTime + ${delay}`);
  await sheet('flight');
  if (view !== 'hip' && zone !== 'miss') {
    for (const p of [0, .25, .5, .76]) await film(`replay ${p}`, `s.killCam && s.killCam.progress >= ${p}`);
    for (const metres of [5, 1, .3, .09, .025]) await film(`${metres} m`, `s.killCam.shot.hit.actor.point.distanceTo(s.killCam.position) <= ${metres}`);
    for (const delay of [0, .08, .45]) await film(`impact +${delay}`, `s.killCam.landed && s.killCam.after >= ${delay}`);
    await sheet('approach');
  }
} finally {
  await browser.close();
}
