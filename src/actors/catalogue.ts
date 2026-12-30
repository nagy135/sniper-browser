/** Character catalogue. Keys are used in `ActorSpec.model`; see README.md for script examples. */

export interface CatalogueEntry {
  key: string;
  label: string;
  sex: 'm' | 'f';
  description: string;
  /** Headgear already modelled on the mesh: extra hats are ignored on these. */
  builtInHeadgear?: boolean;
  /** `ActorSpec.tint` shifts the hue of the clothing, so light clothes take colour best. */
  tint: 'good' | 'dark-only';
  /** Default idle when a script gives no clip */
  idle?: string;
  /** Default prop when the spec has none */
  prop?: string;
}

const e = (key: string, label: string, sex: 'm' | 'f', tint: CatalogueEntry['tint'], description: string, extra: Partial<CatalogueEntry> = {}): CatalogueEntry =>
  ({ key, label, sex, tint, description, ...extra });

export const CATALOGUE: Record<string, CatalogueEntry> = Object.fromEntries([
  e('suit-black', 'Man, black suit', 'm', 'dark-only', 'Black suit, white shirt, red tie, dark side-parted hair. Classic executive or arms broker.'),
  e('suit-navy', 'Man, navy suit', 'm', 'dark-only', 'Navy suit, white shirt, dark tie, short dark hair.'),
  e('suit-charcoal', 'Man, charcoal suit', 'm', 'dark-only', 'Charcoal suit, pale green tie, receding dark hair.'),
  e('suit-violet-tie', 'Man, black suit, violet tie', 'm', 'dark-only', 'Slim black suit, violet shirt and tie, brown skin, cropped hair.'),
  e('waistcoat-bald', 'Bald man, waistcoat', 'm', 'dark-only', 'Bald, heavier build, grey-green shirt under a dark waistcoat. Reads clearly as a boss or host.'),
  e('waiter', 'Waiter', 'm', 'good', 'White shirt and black trousers, short dark hair. Waiter, office worker or driver.'),
  e('business-woman-navy', 'Woman, navy suit', 'f', 'dark-only', 'Dark navy trouser suit, white blouse, brown skin, dark hair tied back.'),
  e('business-woman-burgundy', 'Woman, burgundy jacket', 'f', 'dark-only', 'Burgundy blazer, dark trousers, blonde bob, glasses.'),
  e('business-woman-charcoal', 'Woman, charcoal suit', 'f', 'dark-only', 'Charcoal trouser suit, brown hair tied back.'),
  e('party-woman-dark', 'Party guest, dark outfit', 'f', 'dark-only', 'Dark patterned top, black short skirt, heeled sandals, curly dark hair.'),
  e('party-woman-brown', 'Party guest, brown dress', 'f', 'dark-only', 'Dark brown knee-length dress, belt, boots, dark hair up.'),
  e('woman-cardigan', 'Woman, long cardigan', 'f', 'good', 'Grey-brown long cardigan, white top, dark trousers, brown hair tied back.'),
  e('elder-blazer', 'Older man, blazer', 'm', 'good', 'White-haired man of about 65, grey blazer over a dark red open shirt. Distinctive.'),
  e('man-sweater', 'Man, cream sweater', 'm', 'good', 'Cream V-neck sweater, dark trousers, dark hair. Party guest, clerk, villager.'),
  e('man-jacket', 'Man, casual jacket', 'm', 'good', 'Grey zip jacket over a brown shirt, blue jeans. Everyday bystander.'),
  e('farmer-vest', 'Farmer, padded vest', 'm', 'good', 'Tan work vest over a green jacket, brown trousers, moustache. Farmer or hunter, suits cold weather.'),
  e('farmhand', 'Farmhand', 'm', 'good', 'Brown work clothes, yellow rubber boots, work gloves.'),
  e('lumberjack', 'Man, red check shirt', 'm', 'good', 'Red checked shirt, turned-up jeans, black boots, full beard, dark beanie. Suits cold weather, docks, farms.', { builtInHeadgear: true }),
  e('worker-overalls', 'Worker, blue overalls', 'm', 'good', 'Blue work jacket and trousers, white hard hat.', { builtInHeadgear: true }),
  e('worker-hivis-yellow', 'Worker, yellow hi-vis', 'm', 'good', 'Yellow reflective vest over blue workwear, gloves, white hard hat. Docker or quarry worker.', { builtInHeadgear: true }),
  e('worker-hivis-orange', 'Worker, orange hi-vis', 'm', 'good', 'Orange reflective vest over blue workwear, orange hard hat.', { builtInHeadgear: true }),
  e('soldier-cap', 'Soldier, field cap', 'm', 'good', 'Grey-green digital camouflage uniform and patrol cap, tan boots.', { builtInHeadgear: true, idle: 'guard-idle', prop: 'rifle' }),
  e('soldier-helmet', 'Soldier, helmet', 'm', 'good', 'Same uniform with helmet, load-bearing vest and gloves.', { builtInHeadgear: true, idle: 'guard-idle', prop: 'rifle' }),
  e('guard-tactical', 'Guard, black tactical', 'm', 'dark-only', 'All-black tactical gear, balaclava and helmet, face covered.', { builtInHeadgear: true, idle: 'guard-idle', prop: 'rifle' }),
  e('guard-security', 'Security guard', 'm', 'dark-only', 'Grey uniform shirt with black tie, black trousers, black cap.', { builtInHeadgear: true, idle: 'guard-stand' }),
  e('pilot', 'Pilot or ship officer', 'm', 'dark-only', 'Dark double-breasted uniform with gold cuff rings, white shirt, peaked cap.', { builtInHeadgear: true }),
].map((x) => [x.key, x]));

export const CHARACTER_KEYS = Object.keys(CATALOGUE);

/** Clip keys accepted by `{ do: 'play', clip }` and `{ do: 'waitFlag', clip }`. */
export const CLIPS: Record<string, string> = {
  'idle-1': 'Relaxed standing', 'idle-2': 'Standing, small weight shifts', 'idle-3': 'Standing, livelier', 'idle-breathe': 'Nearly still, breathing',
  'idle-waiting': 'Waiting, shifting about', 'idle-nervous': 'Restless', 'look-around': 'Looks left and right', 'look-around-2': 'Looks around, longer',
  'touch-face': 'Rubs face', 'scratch-head': 'Scratches head', yawn: 'Yawns', stretch: 'Stretches arms',
  walk: 'Neutral walk (use a walk step)', 'walk-slow': 'Stroll', 'walk-brisk': 'Brisk walk', run: 'Jog', 'run-panic': 'Sprint',
  'talk-1': 'Talks, small gestures', 'talk-2': 'Talks, relaxed', 'talk-3': 'Talks, excited', 'talk-angry': 'Argues', listen: 'Listens and nods', laugh: 'Laughs', shrug: 'Shrugs',
  present: 'Presents with an open hand', point: 'Points ahead with the right arm', thoughtful: 'Hand to chin',
  phone: 'Talks on the phone (phone prop appears by itself)', 'phone-text': 'Types on the phone (phone prop appears by itself)',
  drink: 'Drinks from the right hand (cup appears by itself)', 'drink-idle': 'Holds a drink', smoke: 'Smokes (cigarette appears by itself)',
  clipboard: 'Holds and reads a clipboard (appears by itself)', 'clipboard-write': 'Writes on the clipboard', umbrella: 'Holds an umbrella up (appears by itself)',
  'sit-idle': 'Sits on a chair, seat height 0.45 m', 'sit-look': 'Sits and looks around', 'sit-talk': 'Sits and gestures', 'sit-table': 'Sits with arms on a table',
  lean: 'Leans back against a wall behind the actor', cheer: 'Cheers', clap: 'Claps', wave: 'Waves', crouch: 'Crouches', cower: 'Cowers, hands over the head', work: 'Works with raised hands at a panel, valve or engine',
  'guard-idle': 'Rifle at low ready, slow scan', 'guard-stand': 'Stands guard, hands low', 'guard-aim': 'Rifle shouldered, scanning', startled: 'Flinches',
};

export const PROPS = ['phone', 'briefcase', 'cup', 'glass', 'rifle', 'rifle-slung', 'clipboard', 'umbrella', 'cigarette', 'radio'] as const;
/** Coloured variants take `-<colour>`: red, blue, white, yellow, orange, green, black, grey, brown, navy, or a hex such as `scarf-#aa3322`. */
export const ACCESSORIES = ['glasses', 'sunglasses', 'hat', 'cap', 'beanie', 'hardhat', 'scarf', 'backpack', 'earpiece'] as const;
