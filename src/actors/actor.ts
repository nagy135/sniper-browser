import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Actor, ActorHit, ActorSpec, ActorStep, BodyZone } from '../core/types';
import { underHat, type ClipMeta, type ModelAsset } from './assets';
import { CATALOGUE } from './catalogue';
import { Flinch } from './flinch';
import { accessory, buildProp, sling, type PropKind } from './props';
import { LimbMotion, Ragdoll, type Lost } from './ragdoll';
import { BODY, cutAt, sever, type Severed } from './sever';
import { Bleeding, prepareNeck, tinted } from './wounds';
import { headLook } from './headLooks';
import { cutFor, cutOpen, fragments, groundStain, skull, wallStain, type WoundKit } from './wound';
import { basis, makeCapsules, rotateWorld, setWorldQuat, twoBone, updateCapsules, wpos, wquat, type BoneMap, type Capsule } from './rig';

/** Clips built on another clip plus a procedural upper-body pose. */
type Overlay = 'point' | 'cower' | 'startled' | 'lean' | 'rifle-low' | 'rifle-aim' | 'guard' | 'smoke' | 'board' | 'write' | 'call';
const VIRTUAL: Record<string, { base: string; overlay: Overlay }> = {
  point: { base: 'idle-breathe', overlay: 'point' }, cower: { base: 'crouch', overlay: 'cower' }, startled: { base: 'idle-breathe', overlay: 'startled' }, lean: { base: 'idle-breathe', overlay: 'lean' },
  'guard-idle': { base: 'idle-2', overlay: 'rifle-low' }, 'guard-aim': { base: 'idle-breathe', overlay: 'rifle-aim' }, 'guard-stand': { base: 'idle-2', overlay: 'guard' }, smoke: { base: 'drink', overlay: 'smoke' },
  phone: { base: 'phone', overlay: 'call' }, clipboard: { base: 'idle-breathe', overlay: 'board' }, 'clipboard-write': { base: 'idle-breathe', overlay: 'write' },
};
/** Props a clip brings along */
const CLIP_PROP: Record<string, PropKind> = { phone: 'phone', 'phone-text': 'phone', drink: 'cup', 'drink-idle': 'cup', smoke: 'cigarette', clipboard: 'clipboard', 'clipboard-write': 'clipboard', umbrella: 'umbrella' };
const TWO_HANDED = new Set<PropKind>(['rifle']);
const DROP_ON_STARTLE = new Set<PropKind>(['glass', 'cup', 'phone', 'clipboard', 'pen', 'cigarette', 'radio']);
const LEFT_HAND = new Set<PropKind>(['clipboard', 'umbrella']);
/** Finger curl per prop, radians per joint: [fingers, thumb] */
const CURL: Partial<Record<PropKind, [number, number]>> = { briefcase: [1.15, 0.5], cup: [0.62, 0.35], glass: [0.7, 0.45], umbrella: [1.0, 0.5], phone: [0.42, 0.3], radio: [0.75, 0.4], rifle: [0.95, 0.45], clipboard: [0.55, 0.1], pen: [0.7, 0.45], cigarette: [0.35, 0.2] };

const UP = new THREE.Vector3(0, 1, 0);
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const _v = V(), _w = V(), _f = V(), _r = V(), _q = Q(), _p = Q();
export const bearingToYaw = (deg: number): number => { const b = THREE.MathUtils.degToRad(deg); return Math.atan2(Math.sin(b), -Math.cos(b)); };
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const approach = (x: number, to: number, step: number): number => (Math.abs(to - x) <= step ? to : x + Math.sign(to - x) * step);
const smooth = (x: number): number => { const t = THREE.MathUtils.clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** Props and accessories are built per actor; skinned meshes belong to the shared asset cache. */
export function disposeProp(root: THREE.Object3D): void { root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) { m.geometry.dispose(); for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.dispose(); } }); }

export interface ActorHost {
  ground(x: number, z: number, y: number): number;
  emit(actor: ActorImpl, event: string): void;
  hasFlag(flag: string): boolean;
  meta: Record<string, ClipMeta>;
  wound: WoundKit;
}
interface Layer { key: string; action: THREE.AnimationAction; w: number; rate: number }
interface Loose { object: THREE.Object3D; bounds?: THREE.Box3; v: THREE.Vector3; spin: THREE.Vector3; flat: THREE.Quaternion | null; t: number; /** Small scrap: no need to find its broad side */ scrap?: boolean }
interface LostLimb extends Lost { side: 'L' | 'R'; limb: number; stump: THREE.Object3D }
/** How fast a torn off part leaves, m/s. The lighter, the faster. */
const THROW = { UpperArm: 4, Forearm: 5.2, Hand: 6, Thigh: 2.6, Calf: 3.8, Foot: 4.6 };
interface Held { kind: PropKind; object: THREE.Object3D; hand: 'R' | 'L' | 'both' | 'back'; clip: boolean }

export class ActorImpl implements Actor {
  readonly id: string; readonly object = new THREE.Group(); readonly position = V(); readonly velocity = V();
  readonly dropped = new THREE.Group();
  alive = true; alarmed = false; visible = true; carrier?: THREE.Object3D;
  readonly bones: BoneMap = {}; readonly capsules: Capsule[] = makeCapsules();
  /** Angular LOD bookkeeping, driven by the system */
  lag = 0; phase = Math.random();
  private rootBone!: THREE.Bone; private mixer: THREE.AnimationMixer; private meshes: THREE.SkinnedMesh[] = [];
  private layers: Layer[] = []; private current = ''; private overlay: Overlay | null = null; private overlayW: Partial<Record<Overlay, number>> = {}; private overlayT = 0;
  private yaw = 0; private yawGoal: number | null = null; private speed = 0; private scale: number;
  private steps: ActorStep[]; private loop: boolean; private at = 0; private stepT = 0; private entered = false; private done = false; private escaping = false;
  private held: Held[] = []; private grips!: Record<'L' | 'R', THREE.Group>; private gripLocal!: Record<'L' | 'R', THREE.Quaternion>; private curlAxis = new Map<THREE.Bone, { axis: THREE.Vector3; thumb: boolean; hand: 'L' | 'R'; q: THREE.Quaternion }>();
  private raw = new Map<THREE.Bone, THREE.Quaternion>(); private rawPos = V(); private hasRaw = false;
  private alarmT = 0; private alarmDelay = 0; private alarmStage: 'none' | 'wait' | 'startled' | 'act' = 'none'; private source = V(); private reaction: 'cower' | 'run' | 'aim' | 'escape' = 'cower';
  private injury: Flinch | null = null;
  private releasedGrip?: { at: number; duration: number; joints: { bone: THREE.Bone; rotation: THREE.Quaternion }[] };
  private duckedAt = -Infinity; /** 0 to 1: a seated bystander folded over the knees */ private cover = 0;
  private readonly motion = new LimbMotion();
  private cloth: Bleeding | null = null;
  private readonly lost: LostLimb[] = [];
  private readonly limbs: { piece: Severed; fall: Ragdoll }[] = [];
  /** Losing blood: slower, and the pain does not pass */
  private failing = false;
  private clothAtImpact = 0;
  private headYaw = 0; private headPitch = 0; private seed = Math.random() * 100; private time = 0; private ragdoll: Ragdoll | null = null; private falling: Loose[] = []; private walls: THREE.Plane[] = [];
  private worn: THREE.Object3D[] = []; private wound: ((since: number) => void)[] = []; private stains: { mesh: THREE.Mesh; at: number }[] = []; private pool: { mesh: THREE.Mesh; t: number } | null = null; private sinceHit = 0; private burst = false;
  private female: boolean; private rifleAnchor = new THREE.Group();
  private lids: { bone: THREE.Bone; rest: number }[] = [];
  readonly entry; private defaultIdle: string;

  constructor(readonly spec: ActorSpec, private asset: ModelAsset, private host: ActorHost) {
    this.id = spec.id; this.entry = CATALOGUE[asset.key]; this.female = this.entry?.sex === 'f'; this.scale = spec.scale ?? 1;
    const body = cloneSkinned(asset.scene); this.object.add(body); this.object.scale.setScalar(this.scale); this.object.name = `actor:${spec.id}`;
    this.object.add(this.rifleAnchor);
    body.traverse((o) => {
      if ((o as THREE.Bone).isBone || o.name.startsWith('Bip01')) { const n = o.name === 'Bip01' ? 'Root' : o.name.replace('Bip01_', ''); this.bones[n] = o as THREE.Bone; }
      const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) { this.meshes.push(m); m.frustumCulled = true; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.7); m.userData.actorId = spec.id; }
    });
    this.rootBone = this.bones.Root;
    if (spec.tint) for (const m of this.meshes) if (!/head|opacity/.test((m.material as THREE.Material).name)) m.material = tinted(m.material as THREE.MeshPhysicalMaterial, spec.tint);
    this.setupHands(body);
    this.setupAccessories();
    this.meshes.forEach(prepareNeck);
    this.mixer = new THREE.AnimationMixer(body);
    const carry = (spec.prop ?? this.entry?.prop) as PropKind | undefined; if (carry && carry !== ('none' as PropKind)) this.hold(carry, false);
    this.defaultIdle = this.hasRifle ? 'guard-idle' : this.entry?.idle ?? ['idle-1', 'idle-2', 'idle-breathe', 'idle-waiting'][Math.floor(Math.random() * 4)];
    if (this.defaultIdle === 'guard-idle' && !this.hasRifle) this.defaultIdle = 'guard-stand';
    this.steps = spec.script; this.loop = spec.loop ?? true;
    this.position.set(...spec.position); this.yaw = bearingToYaw(spec.face);
    // Never show the bind pose: start in the first scripted clip.
    const first = spec.script.find((s) => s.do !== 'emit' && s.do !== 'face' && s.do !== 'teleport'); this.play(first?.do === 'play' ? first.clip : this.defaultIdle, 0);
    this.sync(); this.pose(0.001);
  }

  private get hasRifle(): boolean { return this.held.some((h) => h.kind === 'rifle'); }

  /* ------------------------------------------------------------ setup */
  private setupHands(body: THREE.Object3D): void {
    body.updateMatrixWorld(true); this.grips = {} as never; this.gripLocal = {} as never;
    for (const s of ['L', 'R'] as const) {
      const hand = this.bones[`${s}_Hand`], h = wpos(hand, V()), dir = wpos(this.bones[`${s}_Finger2`], V()).sub(h).normalize();
      const across = wpos(this.bones[`${s}_Finger1`], V()).sub(wpos(this.bones[`${s}_Finger4`], V())).normalize();
      const palm = V().crossVectors(across, dir).normalize().multiplyScalar(s === 'R' ? 1 : -1);
      // Grip frame: Y to the thumb, Z out of the palm, X completes it (along the fingers on the left hand, mirrored on the right).
      const y = V().crossVectors(palm, dir).normalize(); if (y.dot(across) < 0) y.negate(); const x = V().crossVectors(y, palm).normalize();
      const world = Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, palm)); const inv = wquat(hand, Q()).invert(); const local = inv.clone().multiply(world);
      const g = new THREE.Group(); g.quaternion.copy(local); g.position.copy(hand.worldToLocal(h.clone().addScaledVector(dir, 0.088).addScaledVector(palm, 0.018))); hand.add(g); this.grips[s] = g; this.gripLocal[s] = local;
      const axis = V().crossVectors(dir, palm).normalize();
      for (const [name, b] of Object.entries(this.bones)) if (name.startsWith(`${s}_Finger`)) { const thumb = name.startsWith(`${s}_Finger0`); this.curlAxis.set(b, { axis: axis.clone().applyQuaternion(wquat(b, Q()).invert()), thumb, hand: s, q: b.quaternion.clone() }); }
    }
  }
  private setupAccessories(): void {
    const anchors: Record<string, THREE.Group> = {}; const bone = { head: 'Head', neck: 'Neck', chest: 'Spine2' } as const; let hatOn = !!this.entry?.builtInHeadgear;
    for (const spec of this.spec.accessories ?? []) {
      const a = accessory(spec, this.asset.headFit); if (!a) continue; if (a.headgear) { if (hatOn) continue; hatOn = true; this.asset.mesh.forEach((m) => { if (/head|opacity/.test((m.material as THREE.Material).name)) this.meshes.find((x) => x.geometry === m.geometry)!.geometry = underHat(m, this.asset.headFit); }); }
      let g = anchors[a.bone]; if (!g) { const b = this.bones[bone[a.bone]]; g = anchors[a.bone] = new THREE.Group(); g.quaternion.copy(wquat(b, Q()).invert()); b.add(g); }
      g.add(a.object); if (a.bone === 'head') this.worn.push(a.object);
    }
  }
  private hold(kind: PropKind, clip: boolean): void {
    const object = buildProp(kind); const hand: Held['hand'] = kind === 'rifle-slung' ? 'back' : TWO_HANDED.has(kind) ? 'both' : LEFT_HAND.has(kind) ? 'L' : 'R';
    object.traverse((o) => { o.userData.actorId = this.id; });
    if (hand === 'both') this.rifleAnchor.add(object);
    else if (hand === 'back') { const b = this.bones.Spine2, g = new THREE.Group(); g.quaternion.copy(wquat(b, Q()).invert()); object.position.set(-0.03, -0.06, -0.165); object.rotation.set(-Math.PI / 2, 0, 0); object.rotateY(0.5); g.add(object, sling(this.asset.headFit)); b.add(g); }
    else this.grips[hand].add(object);
    this.held.push({ kind, object, hand, clip });
  }
  private setClipProp(kind: PropKind | undefined): void {
    // An already carried cup, glass or cigarette serves the drinking clips.
    if (kind === 'cup' && this.held.some((h) => !h.clip && (h.kind === 'glass' || h.kind === 'cup'))) kind = undefined;
    if (kind && this.held.some((h) => h.kind === kind && !h.clip)) kind = undefined;
    if (kind && this.lost.some((l) => l.limb < 2 && (TWO_HANDED.has(kind!) || l.side === (LEFT_HAND.has(kind!) ? 'L' : 'R')))) kind = undefined;
    const old = this.held.find((h) => h.clip); if (old?.kind === kind) return;
    if (old) { old.object.removeFromParent(); disposeProp(old.object); this.held.splice(this.held.indexOf(old), 1); }
    if (kind) this.hold(kind, true);
    for (const h of this.held) if (!h.clip && h.hand === 'R') h.object.visible = !(kind && !LEFT_HAND.has(kind));
  }

  /* ------------------------------------------------------------ clips */
  /** Crossfade to a clip. Unknown keys fall back to an idle. */
  play(key: string, fade = 0.35): void {
    if (key === this.current) return; this.current = key;
    const virtual = VIRTUAL[key]; let base = virtual?.base ?? key;
    if (!this.asset.clips.has(base)) { console.warn(`[actors] unknown clip "${key}"`); base = 'idle-1'; }
    const loco = /^(walk|run)/.test(base);
    this.overlay = virtual?.overlay ?? (this.hasRifle ? 'rifle-low' : null); if (this.overlay === 'startled') this.overlayT = 0;
    // Release clip props before the crossfade would remove them from the scene.
    if (key === 'startled' || key === 'cower') this.dropLightProps();
    this.setClipProp(CLIP_PROP[key]);
    const rate = fade > 0 ? 1 / fade : Infinity; let layer = this.layers.find((l) => l.key === base);
    if (!layer) {
      const action = this.mixer.clipAction(this.asset.clips.get(base)!); action.reset(); const meta = this.metaOf(base);
      if (meta?.once) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; } else { action.setLoop(THREE.LoopRepeat, Infinity); action.time = /^(idle|walk|run|guard|sit|crouch|listen|drink-idle)/.test(base) ? Math.random() * action.getClip().duration : 0; }
      action.timeScale = loco ? 1 : 0.94 + Math.random() * 0.12; action.play(); action.setEffectiveWeight(0); layer = { key: base, action, w: this.layers.length ? 0 : 1, rate }; this.layers.push(layer);
    }
    for (const l of this.layers) l.rate = rate;
    this.active = layer;
  }
  private active!: Layer;
  private metaOf(key: string): ClipMeta | undefined { return (this.female ? this.host.meta[`f:${key}`] : undefined) ?? this.host.meta[`m:${key}`]; }
  private clipLength(key: string): number { return this.metaOf(VIRTUAL[key]?.base ?? key)?.duration ?? 2; }

  /* ------------------------------------------------------------ public API */
  zonePosition(zone: BodyZone, out: THREE.Vector3): THREE.Vector3 {
    this.fresh(); const c = this.capsules.find((x) => x.zone === zone)!; return out.addVectors(c.a, c.b).multiplyScalar(0.5);
  }
  setScript(steps: ActorStep[], loop = true): void { this.steps = steps; this.loop = loop; this.at = 0; this.entered = false; this.done = false; this.stepT = 0; }
  alarm(source: THREE.Vector3): void {
    if (!this.alive || this.alarmed) return; this.alarmed = true; this.source.copy(source); this.alarmStage = 'wait'; this.alarmT = 0;
    const { role } = this.spec; this.alarmDelay = role === 'target' ? 0.12 + Math.random() * 0.1 : role === 'guard' ? 0.25 + Math.random() * 0.6 : 0.2 + Math.random() * 1.0;
  }
  flinch(hit: ActorHit, impulse: THREE.Vector3, lasting = false): void {
    if (!this.alive || !hit.side || (hit.zone !== 'arm' && hit.zone !== 'leg')) return;
    this.clothAtImpact = this.time; this.failing ||= lasting;
    const torn = this.lost.find((l) => l.side === hit.side && l.limb < 2);
    this.injury = new Flinch(hit.zone, hit.side, impulse, this.time, lasting, torn && ((out) => void wpos(torn.stump, out)));
    if (hit.zone === 'arm') {
      for (const h of [...this.held]) {
        // Nobody holds on to a briefcase after losing a hand: the other one goes to the stump
        if (!h.object.visible || (lasting ? h.hand === 'back' : h.hand !== hit.side && h.hand !== 'both')) continue;
        // Ease out of the solved grip, otherwise a swinging arm can jump straight back to the walking clip.
        const sides = h.hand === 'both' ? ['L', 'R'] : [h.hand];
        const joints = sides.flatMap(side => ['UpperArm', 'Forearm', 'Hand'].map(part => {
          const bone = this.bones[`${side}_${part}`];
          return { bone, rotation: bone.quaternion.clone() };
        }));
        this.releasedGrip = { at: this.time, duration: h.kind === 'phone' ? 0.25 : 0.14, joints };
        this.release(h, this.dropped);
        this.held.splice(this.held.indexOf(h), 1);
        if (h.kind === 'phone') {
          // Neither the clip nor its wrist constraint should keep the injured hand at the ear.
          this.overlayW.call = 0;
          if (this.current === 'phone' || this.current === 'phone-text') this.play('idle-breathe', 0.22);
        }
      }
    }
  }
  private get wounds(): Bleeding { return (this.cloth ??= new Bleeding(this.meshes.filter((m) => !/opacity/.test((m.material as THREE.Material).name)))); }
  bleed(entry: THREE.Vector3, exit: THREE.Vector3, zone: BodyZone): void {
    this.fresh();
    const limb = zone === 'arm' || zone === 'leg', k = zone === 'neck' ? 0.7 : limb ? 0.6 : 1;
    this.wounds.hit(this.time, [{ at: entry, from: 0.028 * k, to: 0.085 * k, hole: 0.011 }, { at: exit, from: 0.06 * k, to: 0.17 * k, hole: limb ? 0 : 0.062 * k }]);
  }
  sever(hit: ActorHit, impulse: THREE.Vector3, walls: THREE.Plane[] = []): boolean {
    this.fresh();
    const cut = cutAt(this.bones, hit.bone, hit.point); if (!cut || this.lost.some((l) => l.limb === cut.limb)) return false;
    const { cloth } = this, piece = sever(this.meshes.filter((m) => !/head|opacity/.test((m.material as THREE.Material).name)), this.bones, cut, this.host.wound.flesh);
    if (!piece.losses.length) { piece.dispose(); return false; }
    if (!cloth) void this.wounds; this.cloth!.cut(this.time, piece.losses); this.clothAtImpact = this.time; this.walls = walls;
    const bone = this.bones[`${cut.side}_${cut.part}`], body = (part: keyof typeof BODY) => `${BODY[part]}${cut.side}`, at = wpos(bone, V()).add(V().copy(cut.at).applyQuaternion(wquat(bone, Q())));
    bone.add(piece.stump); this.lost.push({ side: cut.side, limb: cut.limb, stump: piece.stump, body: body(cut.part), share: cut.share, gone: cut.gone.map(body) });
    for (const c of this.capsules) if (c.side === cut.side && (cut.gone.some((p) => c.bone === `${cut.side}_${p}`) || (cut.share < 0.5 && c.bone === `${cut.side}_${cut.part}`))) c.gone = true;
    // On a moving deck everything stays in the frame of the body, elsewhere it lies where it falls
    const parent = this.carrier ? this.object : this.dropped, path = impulse.clone().normalize(), moving = this.carrier ? V() : this.velocity.clone(), part = cut.share > 0.8 ? cut.gone[0] : cut.part;
    parent.add(piece.root); parent.updateMatrixWorld(true);
    const fall = Ragdoll.limb(this.bones, this.scale, {
      body: body(cut.part), share: cut.share, gone: cut.gone.map(body), bones: Object.entries(piece.bones).map(([p, b]) => ({ bone: b, from: `${cut.side}_${p}`, body: body(p as keyof typeof BODY) })),
      velocity: path.clone().multiplyScalar(THROW[part] * (0.85 + Math.random() * 0.35)).addScaledVector(UP, 1.3 + Math.random() * 1.4).addScaledVector(V().randomDirection().setY(0), 0.7).add(moving), spin: V().randomDirection().multiplyScalar(7 + Math.random() * 8),
    }, this.host.ground, () => this.host.emit(this, 'limb-fell'), walls, this.spec.solids);
    this.limbs.push({ piece, fall });
    for (const o of fragments(this.host.wound).filter((_, i) => i % 2 === 0)) {
      o.position.copy(parent.worldToLocal(at.clone().addScaledVector(V().randomDirection(), 0.03))); o.quaternion.random(); parent.add(o);
      this.falling.push({ object: o, v: V().randomDirection().multiplyScalar(0.7).add(path).normalize().multiplyScalar(1.5 + 7 * Math.random() ** 1.5).addScaledVector(UP, Math.random() * 2.4).add(moving), spin: V().randomDirection().multiplyScalar(18), flat: null, t: 0, scrap: true });
    }
    return true;
  }
  stump(at: THREE.Vector3, direction: THREE.Vector3): boolean {
    const l = this.lost[this.lost.length - 1]; if (!l) return false;
    l.stump.updateWorldMatrix(true, false); wpos(l.stump, at); direction.setFromMatrixColumn(l.stump.matrixWorld, 0).normalize(); return true;
  }
  kill(hit: ActorHit, impulse: THREE.Vector3, walls: THREE.Plane[] = [], blood = true): void {
    if (!this.alive) return; this.walls = walls; if (impulse.lengthSq() > 0) this.clothAtImpact = this.time; this.fresh(); this.alive = false; this.overlay = null; const v = this.velocity.clone();
    for (const m of this.meshes) m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 4.5);
    this.ragdoll = new Ragdoll(this.bones, this.rootBone, this.scale, v, impulse, hit.zone, hit.point, this.host.ground, () => this.host.emit(this, 'fell'), this.spec.model.startsWith('party-woman'), walls, this.motion, this.lost, this.spec.solids);
    for (const h of this.held) if (h.object.visible) this.release(h, this.object);
    if (blood && hit.zone === 'head') this.burstHead(hit.point, impulse, v);
    this.held = []; this.velocity.set(0, 0, 0); this.host.emit(this, 'killed');
  }
  /** The round leaves through the far side of the skull and takes part of it along. */
  private burstHead(at: THREE.Vector3, impulse: THREE.Vector3, moving: THREE.Vector3): void {
    this.burst = true; const head = this.bones.Head, path = impulse.clone().normalize(), fit = this.asset.headFit;
    const cut = cutFor(fit, head.worldToLocal(at.clone()), path.clone().applyQuaternion(wquat(head, Q()).invert()));
    const open: THREE.Mesh[] = []; for (const m of this.meshes) { const made = cutOpen(m.material as THREE.Material, cut); if (made) { m.material = made.material; this.cutMaterials.push(made.material); this.wound.push(made.show); open.push(m); } else if (/glasses/.test((m.material as THREE.Material).name)) m.visible = false; }
    // The missing part throws no shadow; the skull inside does
    this.wound.push((since) => { for (const m of open) m.castShadow = since < 0; }); head.add(skull(fit, cut, cut.look.radius ? this.host.wound.inside : this.host.wound.flesh)); this.showWound(0);
    const out = wpos(head, V()).addScaledVector(V().setFromMatrixColumn(head.matrixWorld, 0).normalize(), 0.11 * this.scale).addScaledVector(path, 0.05);
    const throwOff = (o: THREE.Object3D, speed: number, spread: number, scrap: boolean) => this.falling.push({ object: o, v: V().randomDirection().multiplyScalar(spread).add(path).normalize().multiplyScalar(speed).addScaledVector(UP, Math.random() * 1.8).add(moving), spin: V().randomDirection().multiplyScalar(scrap ? 18 : 5), flat: null, t: 0, scrap });
    for (const o of this.worn) { this.object.attach(o); throwOff(o, 1.6 + Math.random() * 1.6, 0.35, false); } this.worn = [];
    const { pieces, piece } = headLook();
    for (const o of fragments(this.host.wound, pieces, piece)) { o.position.copy(this.object.worldToLocal(out.clone().addScaledVector(V().randomDirection(), 0.05))); o.quaternion.random(); this.object.add(o); throwOff(o, 1.2 + 5.5 * Math.random() ** 1.6, 0.85, true); }
    // Drops reach the ground a moment later
    const feet = this.position.clone(); const spray = groundStain(this.host.wound, 'spray', feet.clone().addScaledVector(V().copy(path).setY(0).normalize(), 0.12), path, 2.3, 1.7, this.host.ground); this.addStain(spray, feet.addScaledVector(V().copy(path).setY(0).normalize(), 0.12), 0.38);
  }
  private addStain(mesh: THREE.Mesh, at: THREE.Vector3, delay: number): void {
    this.object.add(mesh); mesh.position.copy(this.object.worldToLocal(at.clone())); mesh.quaternion.copy(wquat(this.object, Q()).invert()); mesh.scale.setScalar(1 / this.scale); mesh.visible = false; this.stains.push({ mesh, at: this.sinceHit + delay });
  }
  /** Blood on a wall behind the head */
  splash(point: THREE.Vector3, normal: THREE.Vector3, size: number, delay: number): void {
    const mesh = wallStain(this.host.wound, size); this.addStain(mesh, point.clone().addScaledVector(normal, 0.006), delay); mesh.quaternion.multiply(Q().setFromRotationMatrix(new THREE.Matrix4().lookAt(normal, V().set(0, 0, 0), UP)));
  }
  /** Seconds since the hit, negative before it. The replay sets this too: everything else about the wound is in the recording. */
  showWound(since: number): void {
    this.cloth?.show(this.clothAtImpact + since);
    for (const f of this.wound) f(since);
  }
  private cutMaterials: THREE.Material[] = [];
  /** A pool still spreads under the head */
  get bleeding(): boolean { return this.burst && this.sinceHit < 9; }
  private updateWound(dt: number): void {
    this.sinceHit += dt; for (const s of this.stains) if (this.sinceHit >= s.at) s.mesh.visible = true;
    if (!this.burst) return;
    this.showWound(this.sinceHit);
    if (!this.pool) {
      const head = this.bones.Head, p = wpos(head, V()).addScaledVector(V().setFromMatrixColumn(head.matrixWorld, 0).normalize(), 0.12 * this.scale), y = this.host.ground(p.x, p.z, p.y + 0.3);
      if (!this.ragdoll?.settled && (this.sinceHit < 0.9 || p.y - y > 0.2 || this.lastHead.distanceTo(p) > 0.25 * dt)) { this.lastHead.copy(p); return; }
      if (p.y - y > 0.5) { this.burst = false; return; } // the head hangs over something
      p.y = y; const mesh = groundStain(this.host.wound, 'pool', p, V().setFromMatrixColumn(head.matrixWorld, 0).setY(1e-4), 0.85, 0.66, this.host.ground); this.addStain(mesh, p, 0); this.pool = { mesh, t: 0 };
    }
    this.pool.t += dt; this.pool.mesh.scale.setScalar((0.2 + 0.8 * Math.sqrt(Math.min(1, this.pool.t / 6))) / this.scale);
  }
  private lastHead = V();
  /** Carry the whole actor, including detached props and stains, in the deck's frame. */
  carry(by: THREE.Vector3, walls?: THREE.Plane[], turn?: THREE.Quaternion): void {
    for (const l of this.limbs) if (l.piece.root.parent === this.object) l.fall.carry(by, walls, turn);
    if (!this.ragdoll) return;
    if (turn) {
      this.object.position.applyQuaternion(turn);
      this.object.quaternion.premultiply(turn);
      for (const f of this.falling) if (f.object.parent === this.object) f.v.applyQuaternion(turn);
    }
    this.object.position.add(by);
    this.position.copy(this.object.position);
    this.ragdoll.carry(by, walls, turn);
  }
  private landed: THREE.Object3D[] = [];
  get settled(): boolean { return !!this.ragdoll?.settled && !this.falling.length && this.limbs.every((l) => l.fall.settled); }

  /* ------------------------------------------------------------ update */
  /** Script, movement and behaviour. Runs every frame for every actor. */
  think(dt: number): void {
    this.cloth?.show(this.time + dt);
    this.time += dt; this.lag += dt; for (const l of this.limbs) l.fall.update(dt); if (!this.alive) return;
    if (this.falling.length) this.moveLoose(dt);
    let guard = 0; if (this.alarmStage === 'none') while (!this.done && guard++ < 8 && this.runStep(dt)); else this.react(dt);
    // Turning
    if (this.yawGoal !== null) { const d = wrap(this.yawGoal - this.yaw); const rate = this.alarmed ? 5.5 : 2.6; const k = Math.min(1, Math.abs(d) / 0.5) * rate; this.yaw = wrap(this.yaw + Math.sign(d) * Math.min(Math.abs(d), Math.max(0.25, k) * dt)); if (Math.abs(d) < 0.01) this.yawGoal = null; }
    if (!this.moving) { this.speed = approach(this.speed, 0, 4 * dt); this.velocity.set(0, 0, 0); }
    this.moving = false; this.sync();
  }
  private moving = false;
  private sync(): void {
    this.position.y = this.host.ground(this.position.x, this.position.z, this.position.y);
    this.object.position.copy(this.position); this.object.rotation.y = this.yaw; this.object.visible = this.visible;
  }

  /** Returns true when the step finished without using up the frame. */
  private runStep(dt: number): boolean {
    const s = this.steps[this.at]; if (!s) { if (this.escaping) { this.escaping = false; this.done = true; this.host.emit(this, 'escaped'); this.play(this.defaultIdle); return false; } if (this.loop && this.steps.length) { this.at = 0; return true; } this.done = true; this.play(this.defaultIdle); return false; }
    const next = (used = false) => { this.at++; this.entered = false; this.stepT = 0; return !used; }; const enter = !this.entered; this.entered = true; this.stepT += dt;
    switch (s.do) {
      case 'walk': case 'run': {
        const x = s.to[0], z = s.to[s.to.length - 1]; const follow = this.steps[(this.at + 1) % this.steps.length]; const through = (follow?.do === 'walk' || follow?.do === 'run') && (this.loop || this.at + 1 < this.steps.length);
        return this.travel(x, z, s.speed ?? (s.do === 'run' ? (this.alarmed ? 4.6 : 3.3) : 1.35), through, dt) ? next(true) : false;
      }
      case 'play': if (enter) { this.play(s.clip); if (s.face !== undefined) this.yawGoal = bearingToYaw(s.face); } return this.stepT >= (s.seconds > 0 ? s.seconds : this.clipLength(s.clip)) ? next() : false;
      case 'face': if (enter) this.yawGoal = bearingToYaw(s.bearing); { const d = this.yawGoal === null ? 0 : Math.abs(wrap(this.yawGoal - this.yaw)); this.play(d > 0.5 ? (this.hasRifle ? 'walk-slow' : 'walk-slow') : this.defaultIdle, 0.25); this.turnStep = d > 0.5; return d < 0.03 ? next() : false; }
      case 'teleport': this.position.set(...s.to); if (s.face !== undefined) { this.yaw = bearingToYaw(s.face); this.yawGoal = null; } return next();
      case 'hide': this.visible = false; return next();
      case 'show': this.visible = true; return next();
      case 'emit': this.host.emit(this, s.event); return next();
      case 'waitFlag': if (enter) this.play(s.clip ?? this.defaultIdle); return this.host.hasFlag(s.flag) ? next() : false;
    }
  }
  private turnStep = false;

  private travel(x: number, z: number, target: number, through: boolean, dt: number): boolean {
    const dx = x - this.position.x, dz = z - this.position.z, dist = Math.hypot(dx, dz); if (dist < (through ? 0.35 : 0.06)) return true;
    this.yawGoal = null; const want = Math.atan2(dx, dz), d = wrap(want - this.yaw); const turn = (this.alarmed ? 6.5 : 3.6) * Math.min(1, Math.abs(d) / 0.35 + 0.05);
    this.yaw = wrap(this.yaw + Math.sign(d) * Math.min(Math.abs(d), turn * dt));
    if (this.failing) target *= 0.55;
    let v = target * Math.max(0.12, Math.cos(Math.min(Math.abs(d), 1.5))); if (!through) v = Math.min(v, Math.max(0.35, Math.sqrt(2 * 1.6 * dist)));
    this.speed = approach(this.speed, v, (target > 2.5 ? 6 : 2.4) * dt);
    // Move towards the point once roughly aligned, along the heading before that, so arrivals are exact.
    const k = smooth(1 - Math.abs(d) / 0.8); _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)).lerp(_w.set(dx / dist, 0, dz / dist), k).normalize(); const move = Math.min(dist, this.speed * dt);
    this.position.addScaledVector(_v, move); this.velocity.copy(_v).multiplyScalar(this.speed); this.moving = true;
    this.play(this.gait(target), 0.3); return false;
  }
  private gait(v: number): string { return v < 1.12 ? 'walk-slow' : v < 1.6 ? 'walk' : v < 2.4 ? 'walk-brisk' : v < 4 ? 'run' : 'run-panic'; }

  private react(dt: number): void {
    this.alarmT += dt; const role = this.spec.role;
    if (this.alarmStage === 'wait') {
      if (this.alarmT >= this.alarmDelay) {
        this.alarmStage = 'startled'; this.alarmT = 0;
        // Keep the seat or crouch clip running. The standing reaction would lift the pelvis off its support.
        if (/^(sit|crouch|cower)/.test(this.current)) { this.dropLightProps(); this.duckedAt = this.time; }
        else this.play(role === 'guard' && this.hasRifle ? 'guard-idle' : 'startled', 0.14);
      } else if (!this.moving) {
        this.alarmStage = 'none'; const t = this.alarmT; this.runStep(dt); this.alarmStage = 'wait'; this.alarmT = t;
      }
      return;
    }
    if (this.alarmStage === 'startled') {
      if (role === 'guard') this.yawGoal = Math.atan2(this.source.x - this.position.x, this.source.z - this.position.z);
      if (this.alarmT < (role === 'target' ? 0.6 : role === 'guard' ? 0.3 : 0.7)) return;
      this.alarmStage = 'act'; this.alarmT = 0;
      if (role === 'guard') { this.reaction = 'aim'; this.play(this.hasRifle ? 'guard-aim' : 'crouch', 0.3); return; }
      const flight = this.spec.escape ?? this.flight(role === 'target');
      if (flight && (role === 'target' || this.spec.escape || Math.random() < 0.5)) { this.reaction = role === 'target' ? 'escape' : 'run'; this.escaping = role === 'target' || !!this.spec.escape; this.setScript(flight, false); } else { this.reaction = 'cower'; this.play(this.current.startsWith('sit') ? 'sit-look' : 'cower', 0.35); }
      return;
    }
    if (this.reaction === 'aim') { if (this.hasRifle) { const base = Math.atan2(this.source.x - this.position.x, this.source.z - this.position.z); this.yawGoal = base + Math.sin(this.time * 0.45 + this.seed) * 0.35; } return; }
    if (this.reaction === 'cower') return;
    if (this.done) { if (this.reaction === 'run' && this.visible) this.play('cower', 0.4); return; }
    let guard = 0; while (!this.done && guard++ < 8 && this.runStep(dt));
  }
  /** Flight without an escape script: the scripted waypoint farthest from the shot, or open level ground for the target. */
  private flight(isTarget: boolean): ActorStep[] | null {
    let best: ActorStep | null = null, bd = 3;
    for (const s of this.spec.script) if (s.do === 'walk' || s.do === 'run') { const d = Math.hypot(s.to[0] - this.position.x, s.to[s.to.length - 1] - this.position.z); if (d > bd) { bd = d; best = { do: 'run', to: s.to }; } }
    if (best) return [best]; if (!isTarget) return null;
    const away = Math.atan2(this.position.x - this.source.x, this.position.z - this.source.z);
    for (const off of [0.5, -0.5, 1, -1, 1.5, -1.5]) { let y = this.position.y, n = 0; for (n = 1; n <= 25; n++) { const g = this.host.ground(this.position.x + Math.sin(away + off) * n, this.position.z + Math.cos(away + off) * n, y); if (Math.abs(g - y) > 0.45) break; y = g; } if (n > 12) return [{ do: 'run', to: [this.position.x + Math.sin(away + off) * (n - 2), this.position.z + Math.cos(away + off) * (n - 2)] }]; }
    return null;
  }

  /** Make bones and capsules current even when animation is throttled. */
  fresh(): void { if (this.alive && this.lag > 1e-4) this.pose(this.lag); this.object.updateMatrixWorld(true); updateCapsules(this.capsules, this.bones, this.scale); }

  /** Evaluate the skeleton. */
  pose(dt: number): void {
    this.lag = 0; if (!this.alive) { this.fall(dt); return; }
    // Undo procedural edits first: the mixer skips bones whose clip value did not change.
    if (this.hasRaw) { for (const [b, q] of this.raw) b.quaternion.copy(q); this.rootBone.position.copy(this.rawPos); }
    let sum = 0; for (const l of this.layers) { const goal = l === this.active ? 1 : 0; l.w = l.rate === Infinity ? goal : approach(l.w, goal, l.rate * dt); sum += l.w; }
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const l = this.layers[i]; if (l.w <= 0 && l !== this.active) { l.action.stop(); this.layers.splice(i, 1); continue; }
      l.action.setEffectiveWeight(sum > 0 ? l.w / sum : l === this.active ? 1 : 0);
      if (/^(walk|run)/.test(l.key)) { const m = this.metaOf(l.key); const k = (this.asset.hip / 0.9) * this.scale; l.action.timeScale = this.turnStep && this.speed < 0.2 ? 0.75 : THREE.MathUtils.clamp(this.speed / ((m?.speed ?? 1.4) * k), 0.15, 1.8); }
    }
    this.turnStep = this.turnStep && this.yawGoal !== null;
    this.mixer.update(dt); this.object.updateMatrixWorld(true);
    this.rawPos.copy(this.rootBone.position); for (const b of Object.values(this.bones)) { let q = this.raw.get(b); if (!q) this.raw.set(b, (q = Q())); q.copy(b.quaternion); } this.hasRaw = true;
    this.overlays(dt); this.object.updateMatrixWorld(true);
    this.motion.sample(this.object, this.bones, dt);
  }

  private overlays(dt: number): void {
    const B = this.bones; this.overlayT += dt; _f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); _r.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw)); // forward, right
    for (const o of ['point', 'cower', 'startled', 'lean', 'rifle-low', 'rifle-aim', 'guard', 'smoke', 'board', 'write', 'call'] as Overlay[]) this.overlayW[o] = approach(this.overlayW[o] ?? (o === this.overlay && this.time < 0.05 ? 1 : 0), o === this.overlay ? 1 : 0, dt / (o === 'startled' ? 0.14 : 0.3));
    const W = (o: Overlay) => smooth(this.overlayW[o] ?? 0); const f = _f.clone(), r = _r.clone(), S = this.scale;
    const bend = (name: string, axis: THREE.Vector3, angle: number) => rotateWorld(B[name], Q().setFromAxisAngle(axis, angle));
    // Glance: slow drift, or towards the source of alarm
    let gy = Math.sin(this.time * 0.31 + this.seed) * 0.12 + Math.sin(this.time * 0.83 + this.seed * 2) * 0.05, gp = Math.sin(this.time * 0.47 + this.seed * 3) * 0.04;
    if (this.overlay === 'rifle-low' && !this.moving) gy += Math.sin(this.time * 0.22 + this.seed) * 0.4;
    if (this.alarmed && (this.alarmStage === 'startled' || this.reaction === 'aim')) gy = THREE.MathUtils.clamp(wrap(Math.atan2(this.source.x - this.position.x, this.source.z - this.position.z) - this.yaw), -1, 1);
    const e = 1 - Math.exp(-dt * 4); this.headYaw += (gy - this.headYaw) * e; this.headPitch += (gp - this.headPitch) * e;
    bend('Neck', UP, this.headYaw * 0.45); bend('Head', UP, this.headYaw * 0.55); bend('Head', r, this.headPitch);
    const lean = W('lean'); if (lean > 0) { rotateWorld(B.Root, Q().setFromAxisAngle(r, 0.13 * lean)); this.rootBone.position.y -= 0.018 * lean; this.object.updateMatrixWorld(true); this.plantFeet(f, r, 0.2 * lean, lean); }
    // A hit replaces the generic alarm gesture, including when someone was already reacting to the shot.
    if (this.injury?.over(this.time)) this.injury = null;
    const unhurt = this.injury ? 1 - smooth((this.time - this.injury.at) / 0.12) : 1;
    const st = W('startled') * unhurt; if (st > 0) {
      const k = st * (0.75 + 0.25 * Math.exp(-this.overlayT * 2)); this.rootBone.position.y -= 0.07 * k * S; this.object.updateMatrixWorld(true); this.plantFeet(f, r, 0, 1); bend('Spine1', r, -0.16 * k); bend('Spine2', r, -0.12 * k); bend('Head', r, 0.16 * k);
      for (const [s, sg] of [['L', -1], ['R', 1]] as const) { const sh = wpos(B[`${s}_UpperArm`], V()); twoBone(B[`${s}_UpperArm`], B[`${s}_Forearm`], B[`${s}_Hand`], sh.addScaledVector(f, 0.3).addScaledVector(r, sg * 0.03).addScaledVector(UP, s === 'R' ? -0.02 : -0.1), V().copy(UP).multiplyScalar(-1).addScaledVector(r, sg * 0.6), k); }
    }
    // Shoulders rise before the hands come up. Let the body unfold into the next clip without moving the hips.
    const since = this.time - this.duckedAt;
    // Seated bystanders stay down and only look up now and then.
    const hides = this.spec.role === 'civilian' && since > 0.43 && since < Infinity && this.reaction !== 'run' && /^sit/.test(this.current);
    const look = smooth((since - 4) / 1.5) * smooth((Math.sin(this.time * 0.6 + this.seed) - 0.8) / 0.15);
    this.cover = approach(this.cover, hides ? 1 - 0.7 * look : 0, dt * 1.5);
    const folded = smooth(this.cover) * unhurt;
    if (folded > 0) { const k = folded * (1 + 0.03 * Math.sin(this.time * 23 + this.seed)); bend('Spine', r, -0.2 * k); bend('Spine1', r, -0.2 * k); bend('Spine2', r, -0.16 * k); this.object.updateMatrixWorld(true); }
    const duck = Math.max(since < 1.15 ? (1 - smooth((since - 0.43) / 0.72)) * unhurt : 0, folded);
    if (duck > 0) {
      const tuck = duck * smooth(since / 0.11) * (1 - 0.65 * smooth((since - 0.12) / 0.28));
      bend('Spine2', r, -0.15 * tuck);
      bend('L_Clavicle', f, 0.19 * tuck); bend('R_Clavicle', f, -0.19 * tuck);
    }
    const co = Math.max(W('cower'), 0.94 * duck * smooth((since - 0.05) / 0.23));
    if (co > 0) {
      // Arms coming up from the lap have to pass in front of the chest.
      const arc = 0.52 * S * (1 - co) * duck;
      bend('Spine1', r, -0.22 * co); bend('Neck', r, -0.3 * co); bend('Head', r, -0.25 * co); const head = wpos(B.Head, V()).addScaledVector(V().setFromMatrixColumn(B.Head.matrixWorld, 0).normalize(), 0.13);
      for (const [s, sg] of [['L', -1], ['R', 1]] as const) twoBone(B[`${s}_UpperArm`], B[`${s}_Forearm`], B[`${s}_Hand`], head.clone().addScaledVector(r, sg * 0.125).addScaledVector(f, arc), V().copy(f).addScaledVector(r, sg * 0.7).addScaledVector(UP, -0.4), co);
      for (const [s, sg] of [['L', -1], ['R', 1]] as const) this.orientHand(s, V().copy(UP).multiplyScalar(0.55).addScaledVector(r, -sg * 0.75).addScaledVector(f, -0.35).normalize(), V().copy(f).negate().addScaledVector(UP, 0.2).normalize(), co);
    }
    this.footing(f);
    if (this.releasedGrip) {
      const { at, duration, joints } = this.releasedGrip;
      const weight = smooth(1 - (this.time - at) / duration);
      if (weight > 0) {
        for (const { bone, rotation } of joints) {
          bone.quaternion.slerp(rotation, weight);
          bone.updateWorldMatrix(false, false);
        }
      } else this.releasedGrip = undefined;
    }
    this.injury?.pose(B, this.time, f, r, S, this.speed, /^sit/.test(this.current));
    const po = W('point') * unhurt; if (po > 0) { const sh = wpos(B.R_UpperArm, V()); const d = V().copy(f).addScaledVector(r, 0.12).addScaledVector(UP, 0.02); twoBone(B.R_UpperArm, B.R_Forearm, B.R_Hand, sh.addScaledVector(d, 0.53 * S), V().copy(UP).negate().add(r), po); this.orientHand('R', d.clone().normalize(), UP, po); this.curl('R', 1.2, 0.6, po, true); }
    const gd = W('guard') * unhurt; if (gd > 0) { const p = wpos(B.Pelvis, V()).addScaledVector(f, 0.2).addScaledVector(UP, -0.02); for (const [s, sg] of [['L', -1], ['R', 1]] as const) twoBone(B[`${s}_UpperArm`], B[`${s}_Forearm`], B[`${s}_Hand`], p.clone().addScaledVector(r, sg * 0.06).addScaledVector(f, s === 'R' ? 0.035 : 0), V().copy(r).multiplyScalar(sg).addScaledVector(f, -0.4), gd); }
    for (const h of this.held) { const c = CURL[h.kind]; if (c && h.object.visible && h.hand !== 'back') for (const s of h.hand === 'both' ? (['L', 'R'] as const) : [h.hand]) this.curl(s, c[0], c[1], 1, h.kind === 'rifle' && s === 'R'); }
    const board = this.held.find((h) => h.kind === 'clipboard'); if (board) this.poseBoard(board.object, f, r, Math.max(W('board'), W('write')), W('write'));
    const brolly = this.held.find((h) => h.kind === 'umbrella'); if (brolly?.object.visible) { const g = this.grips.L; g.updateWorldMatrix(true, false); brolly.object.quaternion.copy(wquat(g, Q()).invert().multiply(Q().setFromAxisAngle(r, 0.1).multiply(Q().setFromAxisAngle(UP, this.yaw)))); }
    const call = W('call'), cell = this.held.find((h) => h.kind === 'phone' && h.object.visible); if (call > 0) {
      // Phone on the right ear, lower end towards the mouth
      const hx = V().setFromMatrixColumn(B.Head.matrixWorld, 0).normalize(), hf = V().setFromMatrixColumn(B.Head.matrixWorld, 1).normalize(), hr = V().crossVectors(hf, hx).normalize(); const ear = wpos(B.Head, V()).addScaledVector(hx, 0.088 * S).addScaledVector(hf, 0.012 * S).addScaledVector(hr, 0.088 * S);
      const y = V().copy(hx).multiplyScalar(0.8).addScaledVector(hf, -0.6).normalize(), z = V().copy(hr).negate().addScaledVector(hf, -0.12); z.addScaledVector(y, -z.dot(y)).normalize(); const x = V().crossVectors(y, z), mid = ear.clone().addScaledVector(y, -0.05 * S);
      const dirF = V().copy(hx).multiplyScalar(0.94).addScaledVector(hf, -0.22).addScaledVector(hr, -0.16).normalize(); const wrist = mid.clone().addScaledVector(y, -0.012 * S).addScaledVector(dirF, -0.096 * S).addScaledVector(hr, 0.03 * S);
      twoBone(B.R_UpperArm, B.R_Forearm, B.R_Hand, wrist, V().copy(f).multiplyScalar(0.35).addScaledVector(r, 0.75).addScaledVector(UP, -1.2), call); this.orientHand('R', dirF, V().copy(hf).negate().addScaledVector(hx, 0.1), call); this.curl('R', 0.5, 0.35, call);
      if (cell) { const g = this.grips.R; g.updateWorldMatrix(true, false); cell.object.quaternion.copy(wquat(g, Q()).invert().multiply(Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)))); cell.object.position.copy(g.worldToLocal(mid.addScaledVector(hr, 0.004))); }
    }
    const bag = this.held.find((h) => h.kind === 'briefcase' && h.object.visible); if (bag) {
      const w = 0.9 * smooth(1 - W('cower') - st); const sh = wpos(B.R_UpperArm, V()), now = wpos(B.R_Hand, V()).sub(sh).dot(f); const p = sh.addScaledVector(UP, -0.515 * S).addScaledVector(r, 0.075 * S).addScaledVector(f, THREE.MathUtils.clamp(now, -0.2, 0.2) * 0.3);
      if (!/^sit/.test(this.current)) { twoBone(B.R_UpperArm, B.R_Forearm, B.R_Hand, p, V().copy(f).multiplyScalar(-1).addScaledVector(r, 0.25), w); this.orientHand('R', V().copy(UP).negate(), f, w); }
      const g = this.grips.R; g.updateWorldMatrix(true, false); bag.object.quaternion.copy(wquat(g, Q()).invert().multiply(Q().setFromAxisAngle(UP, this.yaw - Math.PI / 2)));
    }
    if (this.hasRifle) this.poseRifle(f, r, W('rifle-aim'));
  }

  /** Clipboard on the left forearm, page towards the face; carried at the side when no clipboard clip is active. */
  private poseBoard(o: THREE.Object3D, f: THREE.Vector3, r: THREE.Vector3, up: number, write: number): void {
    const B = this.bones, S = this.scale; const chest = wpos(B.Spine2, V());
    if (up > 0.01) {
      const hand = chest.clone().addScaledVector(f, 0.27 * S).addScaledVector(UP, -0.19 * S).addScaledVector(r, -0.07 * S); twoBone(B.L_UpperArm, B.L_Forearm, B.L_Hand, hand, V().copy(r).multiplyScalar(-0.8).addScaledVector(UP, -1), up); this.orientHand('L', V().copy(r).multiplyScalar(0.75).addScaledVector(f, 0.55).normalize(), V().copy(f).addScaledVector(UP, 0.4).addScaledVector(r, -0.75).normalize(), up);
      rotateWorld(B.Neck, Q().setFromAxisAngle(r, -0.2 * up)); rotateWorld(B.Head, Q().setFromAxisAngle(r, -0.24 * up));
    }
    const g = this.grips.L; g.updateWorldMatrix(true, false); const y = V().copy(f).addScaledVector(UP, 0.55).normalize(), x = V().copy(r).multiplyScalar(1), z = V().crossVectors(x, y).normalize(); const q = Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const held = wquat(g, Q()).invert().multiply(q); const c = g.worldToLocal(wpos(g, V()).addScaledVector(y, 0.06).addScaledVector(x, 0.055).addScaledVector(z, 0.028)); const side = Q().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)); o.quaternion.copy(side.slerp(held, up)); o.position.set(0.02, 0.0, 0.016).lerp(c, up);
    if (write > 0.01) { const t = this.time, busy = smooth(Math.sin(t * 0.5 + this.seed) * 3 + 1.6); const p = wpos(g, V()).addScaledVector(x, (0.16 + Math.sin(t * 1.1) * 0.03 * busy) * S).addScaledVector(y, 0.02 + Math.sin(t * 9) * 0.004 * busy).addScaledVector(z, 0.085 + (1 - busy) * 0.05); twoBone(B.R_UpperArm, B.R_Forearm, B.R_Hand, p, V().copy(r).multiplyScalar(0.8).addScaledVector(UP, -1), write); this.orientHand('R', V().copy(r).multiplyScalar(-0.75).addScaledVector(f, 0.55).addScaledVector(UP, -0.15).normalize(), V().copy(UP).addScaledVector(f, 0.4).normalize(), write); }
  }

  /** Two-handed hold: the rifle hangs in front of the chest and both hands are solved onto it. */
  private poseRifle(f: THREE.Vector3, r: THREE.Vector3, aim: number): void {
    const B = this.bones, S = this.scale; const chest = wpos(B.Spine2, V()); const cf = V().setFromMatrixColumn(B.Spine2.matrixWorld, 1).normalize(); if (cf.dot(f) < 0) cf.negate(); cf.lerp(f, 0.5).setY(0).normalize(); const cr = V().crossVectors(cf, UP).normalize();
    const low = V().copy(cf).multiplyScalar(0.42).addScaledVector(cr, -0.72).addScaledVector(UP, -0.62).normalize(), up = V().copy(f).addScaledVector(UP, Math.sin(this.time * 0.7) * 0.02).normalize(); const muzzle = low.lerp(up, aim).normalize();
    const pos = chest.clone().addScaledVector(cf, 0.2 * S + 0.1 * aim).addScaledVector(cr, (0.13 - 0.02 * aim) * S).addScaledVector(UP, (-0.12 + 0.245 * aim) * S);
    const top = V().copy(UP).addScaledVector(cf, 0.35 * (1 - aim)).normalize(); const z = muzzle, x = V().crossVectors(top, z).normalize(), y = V().crossVectors(z, x);
    const q = Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); const a = this.rifleAnchor; a.position.copy(this.object.worldToLocal(pos.clone())); a.quaternion.copy(wquat(this.object, Q()).invert().multiply(q));
    if (aim > 0) { rotateWorld(B.Head, Q().setFromAxisAngle(f, 0.16 * aim)); rotateWorld(B.Neck, Q().setFromAxisAngle(r, -0.12 * aim)); }
    // wrist targets sit behind the palm
    const R = pos.clone().addScaledVector(y, -0.045).addScaledVector(z, -0.075).addScaledVector(x, -0.022), L = pos.clone().addScaledVector(z, 0.24).addScaledVector(y, -0.03).addScaledVector(x, 0.045);
    twoBone(B.R_UpperArm, B.R_Forearm, B.R_Hand, R, V().copy(cr).multiplyScalar(0.8).addScaledVector(UP, -0.9).addScaledVector(cf, -0.4)); twoBone(B.L_UpperArm, B.L_Forearm, B.L_Hand, L, V().copy(cr).multiplyScalar(-0.7).addScaledVector(UP, -1));
    this.orientHand('R', V().copy(z).addScaledVector(y, -0.35).normalize(), y, 1); this.orientHand('L', V().copy(z).multiplyScalar(0.35).addScaledVector(x, -0.8).addScaledVector(y, 0.25).normalize(), z, 1);
  }
  /** Point the fingers along `dir` with the thumb side towards `thumb`. */
  private orientHand(s: 'L' | 'R', dir: THREE.Vector3, thumb: THREE.Vector3, w: number): void {
    const y = V().copy(thumb).addScaledVector(dir, -thumb.dot(dir)).normalize(); const palm = V().crossVectors(y, dir).multiplyScalar(s === 'R' ? 1 : -1).normalize(); const x = V().crossVectors(y, palm);
    const goal = Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, palm)).multiply(_q.copy(this.gripLocal[s]).invert()); const hand = this.bones[`${s}_Hand`]; setWorldQuat(hand, wquat(hand, Q()).slerp(goal, w));
  }
  private curl(s: 'L' | 'R', fingers: number, thumb: number, w: number, index = false): void {
    for (const [b, c] of this.curlAxis) { if (c.hand !== s) continue; const first = b.name.includes('Finger1'); const a = c.thumb ? thumb * 0.6 : index && first ? fingers * (this.overlay === 'point' ? 0 : 0.35) : fingers; b.quaternion.slerp(_p.copy(c.q).multiply(_q.setFromAxisAngle(c.axis, a)), w); }
  }
  /** Move the feet onto sloping ground and drop the hips to the lower foot. */
  private footing(f: THREE.Vector3): void {
    if (/^sit/.test(this.current)) return; const B = this.bones, base = this.position.y; const lift: Record<string, number> = {}; let low = 0;
    for (const s of ['L', 'R']) { const p = wpos(B[`${s}_Toe0`], _v); const q = wpos(B[`${s}_Foot`], _w); const y = this.host.ground((p.x + q.x) / 2, (p.z + q.z) / 2, base + 0.3) - base; lift[s] = Math.abs(y) < 0.32 ? y : 0; low = Math.min(low, lift[s]); }
    if (Math.abs(lift.L) < 0.008 && Math.abs(lift.R) < 0.008) return;
    this.rootBone.position.y += low / this.scale; this.object.updateMatrixWorld(true);
    for (const s of ['L', 'R']) { const d = lift[s] - low; if (d < 0.004) continue; const foot = B[`${s}_Foot`], q = wquat(foot, Q()); const p = wpos(foot, V()); p.y += d; twoBone(B[`${s}_Thigh`], B[`${s}_Calf`], foot, p, V().copy(f)); setWorldQuat(foot, q); }
  }
  /** Keep the feet where the clip put them after the hips moved. */
  private plantFeet(f: THREE.Vector3, _r: THREE.Vector3, ahead: number, w: number): void {
    for (const s of ['L', 'R'] as const) { const foot = this.bones[`${s}_Foot`]; const q = wquat(foot, Q()); const p = wpos(foot, V()); const y = this.position.y + 0.085 * this.scale; p.addScaledVector(f, ahead); p.y = THREE.MathUtils.lerp(p.y, y, w); twoBone(this.bones[`${s}_Thigh`], this.bones[`${s}_Calf`], foot, p, V().copy(f)); setWorldQuat(foot, q); }
  }

  private dropLightProps(): void {
    for (const h of [...this.held]) {
      if (!h.object.visible || !DROP_ON_STARTLE.has(h.kind)) continue;
      this.release(h, this.dropped);
      this.held.splice(this.held.indexOf(h), 1);
    }
  }

  /** Rotate around the centre of a dropped object rather than the grip (e.g. the handle of a briefcase). */
  private release({ object, hand }: Held, parent: THREE.Group): void {
    if (hand === 'back') return;
    const pivot = new THREE.Group(), bounds = new THREE.Box3().setFromObject(object);
    const centre = bounds.getCenter(V());
    const { v, spin } = this.motion.release(this.bones, hand, centre, this.scale);
    // The opening hand nudges the item away from the body. A handle above the centre makes it tip.
    const outward = this.yaw + (hand === 'L' ? Math.PI / 2 : hand === 'R' ? -Math.PI / 2 : 0);
    const nudge = V().set(Math.sin(outward), 0, Math.cos(outward)).multiplyScalar(0.35);
    if (hand !== 'both') {
      const lever = wpos(this.grips[hand], V()).sub(centre);
      spin.addScaledVector(_v.crossVectors(lever, nudge), 1 / (0.015 + lever.lengthSq()));
    }
    // add travel once in world space, integrate spin in the pivot's local axes
    v.add(nudge).clampLength(0, 3 * this.scale).add(this.velocity);
    spin.clampLength(0, 7).applyQuaternion(wquat(object, Q()).invert());
    pivot.position.copy(parent.worldToLocal(centre));
    pivot.quaternion.copy(wquat(parent, Q()).invert().multiply(wquat(object, Q())));
    parent.add(pivot);
    pivot.attach(object);
    this.falling.push({ object: pivot, bounds, v, spin, flat: null, t: 0 });
  }

  private fall(dt: number): void {
    this.ragdoll?.update(dt); this.object.updateMatrixWorld(true); this.updateWound(dt);
    this.moveLoose(dt);
  }

  private moveLoose(dt: number): void {
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const p = this.falling[i]; p.t += dt; p.v.y -= 9.81 * dt; const o = p.object, parent = o.parent!;
      o.getWorldPosition(_v).addScaledVector(p.v, dt);
      const clearance = p.bounds ? p.bounds.setFromObject(o).getSize(_w).y * 0.5 : p.scrap ? 0.006 : 0.03;
      const g = this.host.ground(_v.x, _v.z, _v.y + 0.3) + clearance;
      for (const w of this.walls) { const d = w.distanceToPoint(_v) - 0.02, into = p.v.dot(w.normal); if (d < 0 && d > -0.6 && into < 0) { _v.addScaledVector(w.normal, -d); p.v.addScaledVector(w.normal, -1.15 * into).multiplyScalar(0.5); } }
      if (_v.y < g) { _v.y = g; p.v.multiplyScalar(0.6); p.v.y = 0; p.spin.multiplyScalar(0.5); if (!p.flat) p.flat = p.scrap ? wquat(o, Q()) : onItsSide(o); }
      parent.worldToLocal(_v); o.position.copy(_v);
      if (p.flat) {
        const world = wquat(o, Q()).slerp(p.flat, 1 - Math.exp(-dt * 12));
        o.quaternion.copy(wquat(parent, Q()).invert().multiply(world));
        if (p.t > (p.scrap ? 1.4 : 2)) { this.falling.splice(i, 1); if (parent === this.object) this.landed.push(o); }
      } else {
        if (p.bounds) o.rotateOnAxis(_w.copy(p.spin).normalize(), p.spin.length() * dt);
        else { o.rotateX(p.spin.x * dt); o.rotateY(p.spin.y * dt); }
        if (p.t > 2.5) { o.visible = false; this.falling.splice(i, 1); } // over an edge and gone
      }
    }
  }
  dispose(): void { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.mixer.getRoot()); this.object.removeFromParent();
    this.dropped.removeFromParent(); disposeProp(this.dropped);
    disposeProp(this.object); for (const m of this.cutMaterials) m.dispose();
    this.cloth?.dispose(); for (const l of this.limbs) l.piece.dispose();
    for (const m of this.meshes) { m.skeleton.dispose(); if (this.spec.tint) (m.material as THREE.Material).dispose(); }
  }
}

/** World rotation in which a dropped object rests on its broadest side, turned as little as possible */
function onItsSide(object: THREE.Object3D): THREE.Quaternion {
  const box = new THREE.Box3(), part = new THREE.Box3(), inverse = object.matrixWorld.clone().invert(), local = new THREE.Matrix4();
  object.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (!g) return; if (!g.boundingBox) g.computeBoundingBox(); box.union(part.copy(g.boundingBox!).applyMatrix4(local.multiplyMatrices(inverse, o.matrixWorld))); });
  const size = box.getSize(V()), world = wquat(object, Q()), thin = size.x <= size.y && size.x <= size.z ? V().set(1, 0, 0) : size.y <= size.z ? V().set(0, 1, 0) : V().set(0, 0, 1);
  thin.applyQuaternion(world); if (thin.y < 0) thin.negate();
  return Q().setFromUnitVectors(thin, UP).multiply(world);
}
