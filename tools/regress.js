(async () => {
  // Session rules that need the real game. Returns the failures.
  const g = game, bad = [], ok = (n, c, x) => c || bad.push(n + (x === undefined ? '' : ' ' + JSON.stringify(x)));
  const run = (t, until = () => false) => { for (let i = 0; i < t * 60 && g.mode === 'play' && !until(); i++) g.step(1 / 60, false); };
  const V = g.session.player.state.eye.constructor;
  await g.debug.start('range'); let s = g.session, t = s.actors.get('p400');
  g.debug.skip(1); g.debug.autoShot(); ok('kill cam starts', !!s.killCam);
  t.object.position.x += 40; t.position.x += 0; t.setScript([{ do: 'teleport', to: [40, 0, -430] }, { do: 'play', clip: 'idle-1', seconds: 60 }], false);
  run(20, () => s.shots.length > 0 && !s.killCam); ok('missed kill cam ends', !s.killCam); ok('still in play', g.mode === 'play', g.mode);
  run(4); ok('miss raises alarm', s.alarm === 'alarmed', s.alarm);
  await g.debug.start('range'); s = g.session; g.debug.skip(1); s.lookBearing(0, 60); s.fire(); run(2.2, () => s.rifle.state.phase === 'ready' && s.rifle.state.sinceShot > 1.9);
  s.fire(); ok('second shot while first is airborne', s.rifle.state.shotsFired === 2, s.rifle.state);
  await g.debug.start('range'); s = g.session; g.changeSettings({ killCam: false }); g.debug.skip(1); g.debug.autoShot(); s.end(false, 'late', 0); run(6);
  ok('airborne round settles before failure', g.progress.completed.range?.rating >= 1 && s.ending?.success === true, s.ending);
  await g.debug.start('range'); s = g.session; g.debug.skip(1); g.debug.autoShot('chest', 'p300'); run(6); ok('shooting a guard fails', s.ending?.success === false, s.ending);
  await g.debug.start('range'); s = g.session; const d = s.difficulty; g.changeSettings({ difficulty: 'ghost' }); ok('difficulty is fixed per attempt', s.difficulty === d); g.changeSettings({ difficulty: d, killCam: true });
  const el = document.querySelector('.cb'); g.debug.skip(0.5); el.classList.add('intel-open'); g.input.set('Mouse0', true); g.step(1 / 60, false); ok('no firing while reading', s.rifle.state.shotsFired === 0); el.classList.remove('intel-open'); g.input.reset();
  const mem = []; for (let i = 0; i < 3; i++) { await g.debug.start('range'); g.debug.bench(2); mem.push(g.debug.info().textures); } ok('textures do not grow', mem[2] <= mem[0], mem);
  return bad.length ? bad : 'all session checks passed';
})()
