# Actors

`createActorSystem()` in `index.ts` implements `ActorSystem` from `src/core/types.ts`. Characters are Microsoft Rocketbox avatars (MIT).

## Characters (`spec.model`)

| Key | Look | Headgear on mesh |
|---|---|---|
| `suit-black` | Black suit, white shirt, red tie, dark side-parted hair. Classic executive or arms broker. |  |
| `suit-navy` | Navy suit, white shirt, dark tie, short dark hair. |  |
| `suit-charcoal` | Charcoal suit, pale green tie, receding dark hair. |  |
| `suit-violet-tie` | Slim black suit, violet shirt and tie, brown skin, cropped hair. |  |
| `waistcoat-bald` | Bald, heavier build, grey-green shirt under a dark waistcoat. Reads clearly as a boss or host. |  |
| `waiter` | White shirt and black trousers, short dark hair. Waiter, office worker or driver. |  |
| `business-woman-navy` | Dark navy trouser suit, white blouse, brown skin, dark hair tied back. |  |
| `business-woman-burgundy` | Burgundy blazer, dark trousers, blonde bob, glasses. |  |
| `business-woman-charcoal` | Charcoal trouser suit, brown hair tied back. |  |
| `party-woman-dark` | Dark patterned top, black short skirt, heeled sandals, curly dark hair. |  |
| `party-woman-brown` | Dark brown knee-length dress, belt, boots, dark hair up. |  |
| `woman-cardigan` | Grey-brown long cardigan, white top, dark trousers, brown hair tied back. |  |
| `elder-blazer` | White-haired man of about 65, grey blazer over a dark red open shirt. Distinctive. |  |
| `man-sweater` | Cream V-neck sweater, dark trousers, dark hair. Party guest, clerk, villager. |  |
| `man-jacket` | Grey zip jacket over a brown shirt, blue jeans. Everyday bystander. |  |
| `farmer-vest` | Tan work vest over a green jacket, brown trousers, moustache. Farmer or hunter, suits cold weather. |  |
| `farmhand` | Brown work clothes, yellow rubber boots, work gloves. |  |
| `lumberjack` | Red checked shirt, turned-up jeans, black boots, full beard, dark beanie. Suits cold weather, docks, farms. | yes |
| `worker-overalls` | Blue work jacket and trousers, white hard hat. | yes |
| `worker-hivis-yellow` | Yellow reflective vest over blue workwear, gloves, white hard hat. Docker or quarry worker. | yes |
| `worker-hivis-orange` | Orange reflective vest over blue workwear, orange hard hat. | yes |
| `soldier-cap` | Grey-green digital camouflage uniform and patrol cap, tan boots. | yes |
| `soldier-helmet` | Same uniform with helmet, load-bearing vest and gloves. | yes |
| `guard-tactical` | All-black tactical gear, balaclava and helmet, face covered. | yes |
| `guard-security` | Grey uniform shirt with black tie, black trousers, black cap. | yes |
| `pilot` | Dark double-breasted uniform with gold cuff rings, white shirt, peaked cap. | yes |

## Clips (`{ do: 'play', clip }`)

| Key | Motion |
|---|---|
| `idle-1` | Relaxed standing |
| `idle-2` | Standing, small weight shifts |
| `idle-3` | Standing, livelier |
| `idle-breathe` | Nearly still, breathing |
| `idle-waiting` | Waiting, shifting about |
| `idle-nervous` | Restless |
| `look-around` | Looks left and right |
| `look-around-2` | Looks around, longer |
| `touch-face` | Rubs face |
| `scratch-head` | Scratches head |
| `yawn` | Yawns |
| `stretch` | Stretches arms |
| `walk` | Neutral walk (use a walk step) |
| `walk-slow` | Stroll |
| `walk-brisk` | Brisk walk |
| `run` | Jog |
| `run-panic` | Sprint |
| `talk-1` | Talks, small gestures |
| `talk-2` | Talks, relaxed |
| `talk-3` | Talks, excited |
| `talk-angry` | Argues |
| `listen` | Listens and nods |
| `laugh` | Laughs |
| `shrug` | Shrugs |
| `present` | Presents with an open hand |
| `point` | Points ahead with the right arm |
| `thoughtful` | Hand to chin |
| `phone` | Talks on the phone (phone prop appears by itself) |
| `phone-text` | Types on the phone (phone prop appears by itself) |
| `drink` | Drinks from the right hand (cup appears by itself) |
| `drink-idle` | Holds a drink |
| `smoke` | Smokes (cigarette appears by itself) |
| `clipboard` | Holds and reads a clipboard (appears by itself) |
| `clipboard-write` | Writes on the clipboard |
| `umbrella` | Holds an umbrella up (appears by itself) |
| `sit-idle` | Sits on a chair, seat height 0.45 m |
| `sit-look` | Sits and looks around |
| `sit-talk` | Sits and gestures |
| `sit-table` | Sits with arms on a table |
| `lean` | Leans back against a wall behind the actor |
| `cheer` | Cheers |
| `clap` | Claps |
| `wave` | Waves |
| `crouch` | Crouches |
| `cower` | Cowers, hands over the head |
| `work` | Works with both hands at waist height |
| `guard-idle` | Rifle at low ready, slow scan |
| `guard-stand` | Stands guard, hands low |
| `guard-aim` | Rifle shouldered, scanning |
| `startled` | Flinches |

## Props (`spec.prop`)

`phone`, `briefcase`, `cup`, `glass`, `rifle` (two hands, low ready), `rifle-slung` (on the back), `clipboard`, `umbrella`, `cigarette`, `radio`.
Phone, drink, smoke, clipboard and umbrella clips show their prop by themselves, so `prop` is only needed for something carried all the time.

## Accessories (`spec.accessories`)

`glasses`, `sunglasses`, `hat`, `cap`, `beanie`, `hardhat`, `scarf`, `backpack`, `earpiece`.
Add a colour with a suffix: `scarf-red`, `beanie-navy`, `hardhat-white`, `cap-#334455`. Hats are ignored on models that already wear headgear.

## Tint (`spec.tint`)

A CSS colour multiplied with the clothing. White changes nothing. Dark suits can only get darker.

## Example

```ts
await ctx.actors.spawn({
  id: 'broker', model: 'suit-navy', role: 'target', position: [4, 0, -220], face: 180,
  prop: 'briefcase', accessories: ['glasses', 'scarf-red'],
  script: [
    { do: 'walk', to: [8, -218] },              // speed defaults to 1.35 m/s
    { do: 'face', bearing: 200 },
    { do: 'play', clip: 'phone', seconds: 12 },
    { do: 'play', clip: 'look-around', seconds: 5, face: 150 },
    { do: 'walk', to: [4, -220], speed: 1.7 },  // over 1.6 = brisk walk
  ],
  escape: [{ do: 'run', to: [30, -240] }, { do: 'hide' }],
});
```

- `walk` and `run` go in a straight line: add waypoints around obstacles.
- A target without `escape` runs away from the shot. Reaching the end of `escape` emits `escaped`.
- `play` with `seconds: 0` runs the clip once. A script with one very long `play` keeps the actor there.
- Sitting: put the actor's position where the feet go. The seat centre is about 0.45 m behind it and 0.45 m high.
