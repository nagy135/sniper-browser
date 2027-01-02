# sniper-browser

**COLD BORE** is a realistic sniper game that runs in the browser. Eight missions, one target each. You watch, identify,
read the wind, hold your breath and take the shot. Hitting anyone else fails the mission.

| First Light | Last Toast |
|---|---|
| [![First Light, the quarry mission at dawn, seen over the rifle](docs/screenshot.jpg)](https://html.infiniter.tech/sniper-browser) | [![Last Toast, a city at dusk, seen from the rooftop hide](docs/screenshot-last-toast.jpg)](https://html.infiniter.tech/sniper-browser) |

## Play

In the browser: https://html.infiniter.tech/sniper-browser

On your own machine:

```sh
npm install
npm run dev        # http://localhost:5199
```

For the optimised version run `npm run build`, then `npm run preview` (http://localhost:5198).

You need a desktop browser with WebGL2, a keyboard and a mouse or touchpad. Headphones help. It is developed and tested in Chrome on
an Apple Silicon Mac.

## Controls

The game opens at the rifle in your first unfinished mission. Click the scene to aim. The first click captures the pointer and starts the clock. You can also pick any of the eight missions. After a win, Next mission skips completed contracts and wraps around to any you missed.

Open **Briefing** with **B** before you start or **Tab** during play to see the target portrait, identifying details and aiming pictures. During play the briefing also keeps the last four radio messages. The mission waits while you read. Press **H** for a quick identification card while you keep aiming.

On a first visit with reduced motion enabled in your system, the game leaves motion blur and automatic replays off. You can change either in Settings.

Choose **Mouse** or **Touchpad** on the opening screen or in Settings. Mouse is the default.

| Mouse | Touchpad | Action |
|---|---|---|
| Mouse | One finger | Aim |
| Right button | V or two-finger click, once to open and once to close | Scope |
| Left button | Space (in the scope) or a firm press; a light tap does nothing | Fire |
| Wheel | Pinch, or slide two fingers | Zoom |
| Q, E (hold) | Q, E (press again to return) | Lean |
| Space | C or Z | Stand up one step |

| Key | Action |
|---|---|
| Shift | Hold breath |
| C, Z | Crouch, lie prone |
| W A S D | Move inside the hide |
| R | Reload |
| B | Binoculars |
| F | Measure the range |
| G | Dial in the firing solution |
| Arrow keys | Elevation and windage turrets, Backspace returns them to zero |
| Tab | Briefing |
| H | Who to look for, while you keep aiming |
| T | In training: put everyone back |
| 1 to 5 | In training: choose how a head shot looks |
| Esc | Pause |

## Missions

| # | Name | Place | What makes it different |
|---|---|---|---|
| 1 | First Light | Quarry at dawn | Learn stance, breath and zoom |
| 2 | Last Toast | Rooftop party at dusk | Work out which guest is the target |
| 3 | Whiteout | Snowbound mountain checkpoint | Gusts and snow that hides the target |
| 4 | Dead Freight | Container port, night rain | Fire while thunder or a horn covers the sound |
| 5 | Long Grass | Farm at golden hour | A patrol walks past your hide |
| 6 | Glasshouse | Office towers, blue hour | Shoot through glass in a short window |
| 7 | Slack Water | Lake pier | Lead a target on a moving boat |
| 8 | The Long One | Desert fort at noon | More than a kilometre, about two seconds of flight |

**Training** in the menu is a shooting range. People stand 25 to 300 metres away, face you and react to nothing. Hits do full
damage, ammunition never runs out, and somebody new takes the place of a person who fell. Nothing is scored.

## Development

```sh
npm test           # ballistics and shot resolution
npm run typecheck
node tools/playtest.mjs m01      # loads a mission in Chrome, checks shots and frame cost
node tools/journey.mjs           # plays mission 1 with a mouse
node tools/touchpad.mjs          # plays mission 1 with a touchpad
node tools/keyboard.mjs          # checks briefing navigation and WebGL fallback
node tools/campaign.mjs          # runs all eight contracts, saves progress and checks returning players
node tools/timing.mjs            # compares controls, impacts and sound cues at 60, 30 and 15 fps
node tools/impacts.mjs           # checks live hits, escape, recorded poses and the moving deck
node tools/killcam.mjs m03       # filmstrip of the shot, fall and slow-motion replay
node tools/stills.mjs            # renders the mission pictures from the game
node tools/portraits.mjs m03     # renders the target portrait for the briefing
node tools/aim.mjs m03           # renders the “Where to aim” pictures of a mission
node tools/aim.mjs --check m03   # fires with the chest on the mark of the hint
```

Open a mission directly with `/?mission=m01`. `/?mission=training` opens the training range. `/?mission=range` is a bare firing range for automated tests.

- [docs/DESIGN.md](docs/DESIGN.md): design pillars and code layout
- [docs/MISSIONS.md](docs/MISSIONS.md): how to build a mission
- [docs/CREDITS.md](docs/CREDITS.md): sources and licences of the assets

All people, places and organisations in the game are fictional.
