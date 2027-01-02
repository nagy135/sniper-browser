# COLD BORE: agent guide

Realistic sniper game for the browser: eight missions, one target each. Vite, TypeScript and three.js, no backend.
Read [docs/DESIGN.md](docs/DESIGN.md) for the design and code contracts and [docs/MISSIONS.md](docs/MISSIONS.md) for the missions.

## Deploy at the end of every turn

Public copy: https://html.infiniter.tech/sniper-browser

- End every turn that changed the game with `npm run deploy`, without being asked. It type checks, tests, builds, uploads and
  checks the live page. Skip it only when nothing that ships has changed.
- Run it from the up-to-date default branch: `git fetch` first, so an old checkout does not replace a newer version.
- If a check or the upload fails, the turn is not finished: fix it, or report the exact error. Never deploy a broken build.
- Give the link in the reply and say whether the deploy succeeded.
- Only the user-facing agent deploys. Subagents report back instead.

Host: `infiniter@91.99.204.136`, folder `/var/www/html-sharing`. nginx serves it as static files, so there is no checkout to pull and
no service to restart there. The machine that deploys needs its SSH key authorised and the host key in `known_hosts`. Push to
`origin/main` (GitHub) first, then deploy. Use the address without a trailing slash: `/sniper-browser/` answers 404.

The page is `sniper-browser.html` and all other files are in `sniper-browser-files` on the share host, so asset URLs must go
through `import.meta.env.BASE_URL`. A path such as `/assets` or `./assets` works locally and breaks there. After changing how
anything loads, play the live copy too: `node tools/journey.mjs https://html.infiniter.tech/sniper-browser`.

## Checks

- `npm run typecheck` and `npm test` must pass.
- With `npm run dev` running: `node tools/journey.mjs` plays mission 1 with a mouse, `node tools/touchpad.mjs` with a touchpad,
  and `node tools/playtest.mjs m03` checks the shots and frame times of a mission. Stop the server afterwards.
- After changing a mission's target route, wind, zero or position, update its `aim` entry, retake the hint pictures with
  `node tools/aim.mjs m03` and prove them with `node tools/aim.mjs --check m03`.
- After changing falls or the kill cam: `node tools/killcam.mjs m03` films a kill in the scope and in the replay (`m01 2.3 L_Hand` for a limb),
  with the look inside the body, `node tools/flight.mjs m01` the round in flight, and `node tools/impacts.mjs` checks the hits, limbs and replays.
- `node tools/inside.mjs m03 20 head` films only the look inside the body, closer. `SHIFT=-0.07,0.1` with `abdomen` aims beside the middle,
  `CLIP=1` adds a video, `PERF=1` measures what the broken organs cost per picture.
- `node tools/shot.mjs --url '/?mission=range' --ready window.__ready --eval "$(cat tools/regress.js)" --out shots/regress.png`
  checks the session rules.
- Changes to touchpad controls must leave mouse handling as it is.

## Assets

CC0, MIT or similarly permissive only. Record source, author and licence in [docs/CREDITS.md](docs/CREDITS.md).
