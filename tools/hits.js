(async () => {
  // Fires a computed solution at each plate and reports where the round went.
  const out = [];
  game.changeSettings({ killCam: false });
  for (const d of [100, 400, 700, 1000]) {
    await game.debug.start('range');
    const s = game.session;
    s.runtime.targetId = 'p' + d;
    game.debug.skip(1);
    const sol = game.debug.autoShot('chest', 'p' + d);
    for (let i = 0; i < 200 && !s.shots.length; i++) game.step(1 / 60, false);
    const r = s.shots[0];
    out.push({ d, el: +sol.elevationMil.toFixed(2), wi: +sol.windageMil.toFixed(2), t: r && +r.flightTime.toFixed(2), zone: r?.zone, outcome: r?.outcome, drop: r && +r.drop.toFixed(2), drift: r && +r.windDrift.toFixed(2) });
  }
  game.changeSettings({ killCam: true });
  return out;
})()
