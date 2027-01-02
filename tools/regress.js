(async () => {
  // Session rules that need the real game. Returns the failures.
  const g = game, bad = [], ok = (n, c, x) => c || bad.push(n + (x === undefined ? '' : ' ' + JSON.stringify(x)));
  const run = (t, until = () => false) => { for (let i = 0; i < t * 60 && g.mode === 'play' && !until(); i++) g.step(1 / 60, false); };
  const V = g.session.player.state.eye.constructor;
  await g.debug.start('range'); let s = g.session, t = s.actors.get('p400');
  g.debug.skip(1); g.debug.autoShot(); ok('the shot keeps the player at the rifle', !s.killCam);
  t.setScript([{ do: 'teleport', to: [40, 0, -430] }, { do: 'play', clip: 'idle-1', seconds: 60 }], false);
  run(20, () => s.shots.length > 0); ok('target that left is missed', s.shots[0]?.outcome === 'miss', s.shots[0]); run(0.1); ok('no replay of a miss', !s.killCam && !s.tape); ok('still in play', g.mode === 'play', g.mode);
  run(4); ok('miss raises alarm', s.alarm === 'alarmed', s.alarm);
  await g.debug.start('range'); s = g.session; t = s.actors.get('p400'); g.debug.skip(1); g.debug.autoShot(); run(5, () => !t.alive); ok('target falls before the replay', !t.alive && !s.killCam);
  const yaw = s.player.state.yaw; g.input.dx = 40; g.step(1 / 60, false); g.input.endFrame(); ok('the player can still look around', s.player.state.yaw !== yaw);
  let watched = 0; let low = 9; run(6, () => { watched += 1 / 60; if (!s.killCam) low = t.zonePosition('chest', new V()).y - t.position.y; return !!s.killCam; }); ok('the fall is watched to the end', watched > 2 && watched < 4.5, watched); ok('body lies down', low < 0.45, low);
  ok('replay starts with the target on its feet', t.zonePosition('head', new V()).y - t.position.y > 1.3); run(1); g.input.set('Mouse0', true); g.step(1 / 60, false); g.input.reset(); ok('a click ends the replay', g.mode === 'debrief', g.mode); ok('and the contract counts', g.progress.completed.range?.rating >= 1);
  await g.debug.start('range'); s = g.session; g.debug.skip(1); s.lookBearing(0, 60); s.fire(); run(2.2, () => s.rifle.state.phase === 'ready' && s.rifle.state.sinceShot > 1.9);
  s.fire(); ok('second shot while first is airborne', s.rifle.state.shotsFired === 2, s.rifle.state);
  // Cycle only the bolt so two rounds can overlap even on the short range.
  for (const id of ['p300', 'p500', 'p400', 'sky']) {
    await g.debug.start('range'); s = g.session; g.debug.skip(1);
    s.player.kick = () => {}; g.debug.autoShot();
    const first = s.flights[0].shot;
    run(0.05); s.rifle.update(0.5); s.rifle.update(1.4);
    if (id === 'sky') { s.lookBearing(0, 60); s.fire(); }
    else g.debug.autoShot('chest', id);
    run(1, () => s.shots.length > 0);
    ok('no credit with a round outstanding ' + id, s.flights.length === 1 && !s.confirmed() && !s.ending?.success);
    if (id === 'sky') {
      run(3.2);
      ok('no replay until the miss lands', !s.killCam && s.flights.length === 1);
    }
    run(6, () => !!s.killCam);
    const outcomes = s.shots.map((q) => q.outcome).join();
    if (id === 'p300' || id === 'p500') {
      ok('guard and target both hit ' + id, outcomes === (id === 'p300' ? 'guard,target' : 'target,guard'), outcomes);
      ok('collateral always fails ' + id, g.mode === 'debrief' && !s.killCam && s.ending?.success === false, s.ending);
    } else {
      ok('second round recorded ' + id, outcomes === (id === 'sky' ? 'target,miss' : 'target,target'), outcomes);
      ok('clean hit still wins ' + id, s.killCam?.shot === first && s.confirmed()?.success, s.ending);
    }
  }
  await g.debug.start('range'); s = g.session; g.changeSettings({ killCam: false }); g.debug.skip(1); g.debug.autoShot(); s.end(false, 'late', 0); run(6);
  ok('airborne round settles before failure', g.progress.completed.range?.rating >= 1 && s.ending?.success === true, s.ending);
  await g.debug.start('range'); s = g.session; g.debug.skip(1); g.debug.autoShot('chest', 'p300'); run(6);
  ok('a fatal hit on a guard fails', !s.actors.get('p300').alive && s.ending?.success === false, s.ending);
  await g.debug.start('range'); s = g.session; g.debug.skip(1);
  const sentry = s.actors.get('p100');
  s.player.state.aimBlend = 1;
  s.perfectAim(sentry);
  const shin = sentry.capsules.filter((c) => c.zone === 'leg')[1];
  s.lookAt(shin.a.clone().lerp(shin.b, 0.5));
  s.fire(); run(1, () => s.shots.length > 0);
  ok('a leg hit kills the guard and fails immediately', !sentry.alive && s.shots[0]?.zone === 'leg' && s.ending?.success === false, s.shots[0]);
  await g.debug.start('range'); s = g.session; g.debug.skip(1);
  const guard = s.actors.get('p100');
  g.debug.autoShot('R_Hand', 'p100'); run(1, () => s.shots.length > 0);
  ok('a nonfatal hit on a guard fails immediately', s.shots[0]?.outcome === 'guard' && s.shots[0].zone === 'arm' && s.ending?.success === false, s.shots[0]);
  const chest = guard.zonePosition('chest', new V()).y;
  run(0.3);
  ok('wounded guard flinches and stays alive', guard.alive && guard.alarmed && guard.zonePosition('chest', new V()).y < chest - 0.05);
  run(3); ok('guard injury reaches failure debrief', guard.alive && g.mode === 'debrief' && !s.killCam, g.mode);
  await g.debug.start('range'); s = g.session; const d = s.difficulty; g.changeSettings({ difficulty: 'ghost' }); ok('difficulty is fixed per attempt', s.difficulty === d); g.changeSettings({ difficulty: d, killCam: true });
  const tab = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' }));
  g.debug.skip(0.5); const time = s.time; tab();
  ok('Tab opens the briefing', g.mode === 'paused' && document.querySelector('.cb.intel-open'));
  g.input.set('Mouse0', true); g.debug.skip(1); g.step(0, false);
  ok('no time or shots lost while reading', s.time === time && s.rifle.state.shotsFired === 0);
  tab(); g.step(1 / 60, false);
  ok('back at the rifle without a stray shot', g.mode === 'play' && s.time > time && s.rifle.state.shotsFired === 0);
  const mem = []; for (let i = 0; i < 3; i++) { await g.debug.start('range'); g.debug.bench(2); mem.push(g.debug.info().textures); } ok('textures do not grow', mem[2] <= mem[0], mem);
  await g.debug.start('training'); s = g.session; g.debug.skip(0.5);
  const shoot = (id, zone) => { const n = s.shots.length; Object.assign(s.rifle.state, { phase: 'ready', chambered: true, rounds: 5 }); g.debug.autoShot(zone, id); run(3, () => s.shots.length > n); return s.actors.get(id); };
  const calm = () => s.actors.all().every((a) => !a.alarmed) && s.alarm === 'none' && g.mode === 'play' && !s.ending && !s.killCam;
  const stands = shoot('dummy-3', 'R_Hand'); run(7); ok('training: a lost hand leaves the person standing still', stands.alive && s.shots[0]?.severed === 'Hand' && calm(), s.shots[0]);
  const falls = shoot('dummy-2', 'chest'); run(1); ok('training: a chest hit drops the person and nobody reacts', !falls.alive && calm());
  s.lookBearing(0, 60); Object.assign(s.rifle.state, { phase: 'ready', chambered: true, rounds: 1 }); s.fire(); run(9); ok('training: ammunition never runs out', s.rifle.state.rounds === 5 && calm(), s.rifle.state);
  await new Promise((r) => setTimeout(r, 100)); ok('training: somebody new takes the place', s.actors.get('dummy-2') !== falls && s.actors.get('dummy-2').alive);
  g.input.set('KeyT', true); g.step(1 / 60, false); g.input.reset(); run(0.5); await new Promise((r) => setTimeout(r, 100)); ok('training: T puts everyone back', s.actors.get('dummy-3') !== stands && s.actors.all().length === 17);
  g.quitToMenu(); ok('training: nothing is saved', !g.progress.completed.training);
  return bad.length ? bad : 'all session checks passed';
})()
