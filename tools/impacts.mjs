// Exercise live hits and the recording on the actual character rigs. Requires npm run dev.
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';

await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 630 } });
  page.on('pageerror', (e) => { console.error(e); process.exitCode = 1; });
  page.on('console', (m) => { if (m.type() === 'error') { console.error(m.text()); process.exitCode = 1; } });
  await page.goto((process.argv[2] ?? 'http://localhost:5199/') + '?debug');
  await page.waitForFunction('window.__ready', null, { timeout: 90000 });
  await page.evaluate(() => game.debug.speed(0));
  for (const [mission, at, zone, blood] of [
    ['m01', 0.25, 'chest', true], ['m01', 4, 'head', false], ['m01', 2, 'leg', false], ['m01', 2.3, 'L_Hand', true],
    ['m01', 84, 'head', true], ['m07', 110, 'chest', true],
  ]) {
    const report = await page.evaluate(async ({ mission, at, zone, blood }) => {
      const g = window.game;
      const check = (v, name) => { if (!v) throw new Error(name); };
      g.changeSettings({ blood, killCam: true });
      check(await g.debug.start(mission) === 'play', 'could not start ' + mission);
      const s = g.session, t = s.actors.get(s.runtime.targetId), b = g.effects.blood;
      const pos = (part) => t.zonePosition(part, t.position.clone());
      const run = (check, seconds) => {
        for (let i = 0; i < seconds * 60 && !check() && g.mode === 'play'; i++) g.step(1 / 60, false);
        if (!check()) throw new Error('Timed out waiting for ' + check);
      };
      g.debug.skip(at);
      check(t.visible && t.alive, 'target unavailable');
      if (mission === 'm01' && at < 1) {
        const car = s.shadowOnlyDynamic.find((o) => o.getObjectByName('door-left'));
        const from = t.position.clone(); from.y += 0.65;
        const door = s.collision.raycast(from, car.position.clone().setY(from.y));
        check(door?.object.name === 'door-left', 'parked car missing at opening');
        check(s.wallsAround(t.position).some((w) => Math.abs(w.distanceToPoint(door.point)) < 0.05),
          'fall can pass through the car door');
      }
      const start = pos('chest');
      if (zone === 'leg') {
        // Aim midway down the shin, away from the torso.
        s.player.state.aimBlend = 1;
        s.perfectAim(t);
        const shin = t.capsules.filter((c) => c.zone === 'leg')[1];
        s.lookAt(shin.a.clone().lerp(shin.b, 0.5));
        s.fire();
      } else g.debug.autoShot(zone);
      run(() => s.shots.length, 3);
      const shot = s.shots[0];
      const limb = zone === 'L_Hand';
      check(shot.outcome === 'target' && shot.zone === (limb ? 'arm' : zone), 'wrong hit ' + JSON.stringify(shot));
      if (limb) {
        check(shot.severed === 'Hand' && t.lost.length === 1 && t.limbs.length === 1, 'the hand is still on');
        check(t.alive && t.alarmed && s.bleeding && !s.ending && !t.held.length, 'missing response to a lost hand');
        const limbs = t.limbs[0].piece.root, place = () => limbs.children[0].getWorldPosition(t.position.clone());
        const torn = place();
        run(() => !t.alive, 6);
        check(shot.fatal && s.ending.success, 'losing a hand did not stop the target');
        check(place().distanceTo(torn) > 0.4 && place().y < torn.y - 0.5, 'the hand never fell');
        run(() => s.killCam, 6);
        check(!limbs.visible || !limbs.parent?.visible, 'the loose hand shows before the hit');
        run(() => s.killCam.inside !== null, 8);
        check(s.xray.found.some((f) => /^(Hand bones|Finger)$/.test(f.label)), 'the replay does not show the hand but ' + (s.xray.found.map((f) => f.label).join(', ') || 'nothing'));
        run(() => s.killCam.time - shot.flightTime >= 0.25, 12);
        check(limbs.visible, 'no loose hand in the replay');
        run(() => g.mode === 'debrief', 10);
        check(s.ending.success, 'lost the result after the replay');
        return 'hand torn off, bled out';
      }
      if (zone === 'leg') {
        check(!t.alive && shot.fatal, 'a leg hit must put the target down');
        check(!shot.severed && !t.lost.length && !t.cloth && !b.beads.visible, 'blood disabled on limb');
        run(() => g.mode === 'debrief', 35);
        check(s.ending.success, 'a leg hit must complete the mission');
        return 'collapsed in one piece';
      }
      check(!t.alive && !s.killCam, 'fall should play live first');
      if (!blood) check(!t.burst && !t.cloth && !b.beads.visible && !t.stains.length, 'blood disabled');
      else if (zone === 'head') check(t.burst && t.wound.length, 'missing head effect');
      else check(t.cloth && b.beads.visible, 'missing clothing or airborne effect');
      const hit = pos('chest');
      run(() => s.kill.watched >= 0.3, 1);
      const live = pos('chest');
      check(hit.distanceTo(live) > 0.02, 'no impact motion');
      run(() => s.kill.watched >= 2.2, 3);
      const settled = pos('chest');
      if (mission === 'm07') {
        // The padded bench and the engine cover are above deck level. Look
        // for support under the body, even if the chest is propped up.
        // Furniture holds the body through a contact, the deck through its height.
        const rag = t.ragdoll;
        const supported = rag.bodies.some((body) => ['pelvis', 'chest', 'belly', 'thighL', 'thighR'].includes(body.name)
          && body.balls.some((ball) => {
            if (ball.contact?.y > 0.5) return true;
            const p = ball.at.clone().applyQuaternion(body.q).add(body.x);
            const gap = (p.y - rag.ground(p.x, p.z, p.y + 0.4)) * ball.normal.y - ball.r;
            return Math.abs(gap) < 0.05;
          }));
        check(supported && settled.y < start.y - 0.35, 'unsupported fall on the launch, chest drop ' + (start.y - settled.y).toFixed(2));
        check(t.carrier, 'no deck');
        const local = t.carrier.worldToLocal(settled.clone());
        check(Math.abs(local.x) < 1.15 && local.z > -4.1 && local.z < 1.8, 'body left the moving launch');
      } else check(settled.y < start.y - 0.6, 'fall never reached the ground');
      run(() => s.killCam, 3);
      check(pos('chest').y > start.y - 0.2, 'replay did not rewind the pose');
      check(!b.stains.some((mark) => ('id' in mark ? mark.mesh.getVisibleAt(mark.id) : mark.mesh.visible)), 'marks visible before impact');
      if (t.cloth) check([...t.cloth.growing.keys()].every((p) => p.w === 0), 'stain visible before impact');
      run(() => s.killCam.landed, 8);
      g.step(0, true);
      const since = () => s.killCam.time - shot.flightTime;
      // With blood the picture first stops for the look inside the body
      check(s.killCam.inside === null || blood, 'looked inside with blood off');
      if (blood) check(s.killCam.inside !== null && s.xray.found.length, 'no organ named in the replay');
      run(() => since() >= 0.29, 3 + (s.xray.passage?.total ?? 0));
      check(!s.xray.root.visible && t.object.visible, 'the body stayed glass');
      const drift = pos('chest').distanceTo(live);
      check(drift < 0.16, 'live and replay poses diverged by ' + drift.toFixed(3) + ' m');
      if (blood && zone === 'chest') check(b.beads.visible, 'missing replay spray');
      run(() => g.mode === 'debrief', 7);
      check(s.ending.success, 'lost the result after the replay');
      return 'live and replay within ' + Math.round(1000 * drift) + ' mm';
    }, { mission, at, zone, blood });
    console.log(mission, at + 's', zone, blood ? 'blood on' : 'blood off', report);
  }
} finally {
  await browser.close();
}
