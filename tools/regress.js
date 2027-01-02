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
  await g.debug.start('range'); s = g.session; g.changeSettings({ killCam: false }); g.debug.skip(1); g.debug.autoShot(); s.end(false, 'late', 0); run(6);
  ok('airborne round settles before failure', g.progress.completed.range?.rating >= 1 && s.ending?.success === true, s.ending);
  await g.debug.start('range'); s = g.session; g.debug.skip(1); g.debug.autoShot('chest', 'p300'); run(6); ok('shooting a guard fails', s.ending?.success === false, s.ending);
  await g.debug.start('range'); s = g.session; const d = s.difficulty; g.changeSettings({ difficulty: 'ghost' }); ok('difficulty is fixed per attempt', s.difficulty === d); g.changeSettings({ difficulty: d, killCam: true });
  const tab = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' }));
  g.debug.skip(0.5); const time = s.time; tab();
  ok('Tab opens the briefing', g.mode === 'paused' && document.querySelector('.cb.intel-open'));
  g.input.set('Mouse0', true); g.debug.skip(1); g.step(0, false);
  ok('no time or shots lost while reading', s.time === time && s.rifle.state.shotsFired === 0);
  tab(); g.step(1 / 60, false);
  ok('back at the rifle without a stray shot', g.mode === 'play' && s.time > time && s.rifle.state.shotsFired === 0);
  const mem = []; for (let i = 0; i < 3; i++) { await g.debug.start('range'); g.debug.bench(2); mem.push(g.debug.info().textures); } ok('textures do not grow', mem[2] <= mem[0], mem);
  return bad.length ? bad : 'all session checks passed';
})()
