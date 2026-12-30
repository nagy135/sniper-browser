import * as THREE from 'three';
import { fogUniforms } from './patchShaders';
import { DEG } from './math';
import type { EnvConfig, Quality } from './types';

/** Supplied by the world kit's `loadSky` */
export interface SkySource {
  environment: THREE.Texture;
  dome: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  sunAzimuthDeg: number;
  setRotation(deg: number): void;
  setHorizon(color: THREE.Color, amount: number): void;
  setIntensity(v: number): void;
}

const SHADOW: Record<Quality, { focus: number; scene: number }> = {
  low: { focus: 1024, scene: 2048 },
  medium: { focus: 2048, scene: 2048 },
  high: { focus: 2048, scene: 4096 },
  ultra: { focus: 4096, scene: 4096 },
};

export class Environment {
  /** Follows whatever the player looks at; actors and moving objects cast into it. */
  readonly focusLight = new THREE.DirectionalLight(0xffffff, 1);
  /** Zero-intensity carrier of the whole-scene shadow map, rendered once. */
  readonly sceneLight = new THREE.DirectionalLight(0xffffff, 0);
  readonly sunDirection = new THREE.Vector3(0, 1, 0);
  readonly sunColor = new THREE.Color();
  environmentMap: THREE.Texture | null = null;
  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private sky: SkySource | null = null;
  private readonly fog = new THREE.FogExp2(0xffffff, 0.001);
  private config!: EnvConfig;
  private flashLevel = 0;
  private readonly basis = { right: new THREE.Vector3(), up: new THREE.Vector3(), centre: new THREE.Vector3() };

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {}

  apply(config: EnvConfig, sky: SkySource, quality: Quality): void {
    this.config = config;
    const { scene } = this;
    // Turn the sky so that its sun sits at the configured azimuth; hdriRotationDeg is an extra offset.
    sky.setRotation(0);
    const turn = sky.sunAzimuthDeg - config.sun.azimuthDeg + config.hdriRotationDeg;
    sky.setRotation(turn);
    sky.setIntensity(config.backgroundIntensity);
    const rotation = turn * DEG;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environmentTarget?.dispose();
    this.environmentTarget = pmrem.fromEquirectangular(sky.environment);
    pmrem.dispose();
    this.environmentMap = this.environmentTarget.texture;
    scene.environment = this.environmentMap;
    scene.environmentIntensity = config.environmentIntensity;
    scene.environmentRotation.set(0, rotation, 0);
    scene.background = null;

    const az = config.sun.azimuthDeg * DEG;
    const el = config.sun.elevationDeg * DEG;
    this.sunDirection.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.sunColor.set(config.sun.color);

    this.fog.color.set(config.fog.color);
    this.fog.density = config.fog.density;
    scene.fog = this.fog;
    fogUniforms.fogParams.value.set([config.fog.heightFalloff, config.fog.baseHeight, 7, 1]);
    fogUniforms.fogSunDir.value.set(this.sunDirection.toArray());
    fogUniforms.fogSunColor.value.set(new THREE.Color(config.fog.sunColor).toArray());

    if (this.sky) scene.remove(this.sky.dome);
    this.sky = sky;
    sky.setHorizon(this.fog.color, config.fog.skyBlend);
    // Drawn after opaque geometry so only visible sky pixels are shaded
    sky.dome.renderOrder = 1000;
    scene.add(sky.dome);

    for (const light of [this.focusLight, this.sceneLight]) {
      light.color.copy(this.sunColor);
      light.castShadow = true;
      light.shadow.radius = 1.6;
      scene.add(light, light.target);
    }
    this.focusLight.intensity = config.sun.intensity;
    this.sceneLight.intensity = 0;
    this.sceneLight.shadow.autoUpdate = false;
    this.setQuality(quality);
    this.basis.right.set(0, 1, 0).cross(this.sunDirection).normalize();
    if (this.basis.right.lengthSq() < 0.5) this.basis.right.set(1, 0, 0);
    this.basis.up.copy(this.sunDirection).cross(this.basis.right).normalize();
  }

  setQuality(q: Quality): void {
    const s = SHADOW[q];
    this.focusLight.shadow.mapSize.set(s.focus, s.focus);
    this.sceneLight.shadow.mapSize.set(s.scene, s.scene);
    this.sceneLight.shadow.needsUpdate = true;
  }

  private fit(light: THREE.DirectionalLight, centre: THREE.Vector3, radius: number, depth: number): void {
    const texel = (radius * 2) / light.shadow.mapSize.x;
    const { right, up, centre: c } = this.basis;
    const x = Math.round(centre.dot(right) / texel) * texel;
    const y = Math.round(centre.dot(up) / texel) * texel;
    const z = centre.dot(this.sunDirection);
    c.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(this.sunDirection, z);
    light.target.position.copy(c);
    light.position.copy(c).addScaledVector(this.sunDirection, depth);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
    const cam = light.shadow.camera;
    if (cam.right !== radius || cam.far !== depth * 2) {
      cam.left = cam.bottom = -radius;
      cam.right = cam.top = radius;
      cam.near = 0.5;
      cam.far = depth * 2;
      cam.updateProjectionMatrix();
    }
    // Bias grows with texel size: large maps would otherwise show acne, tight maps would detach contact shadows.
    light.shadow.normalBias = Math.min(0.35, texel * 1.4);
    light.shadow.bias = -Math.min(0.0012, (0.012 + texel * 0.25) / (depth * 2));
  }

  /** Whole-scene shadows, rendered once after loading. */
  bakeSceneShadow(bounds: THREE.Box3): void {
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.min(Math.max(sphere.radius, 30), 700);
    this.fit(this.sceneLight, sphere.center, radius, Math.max(radius * 1.6, 250));
    this.sceneLight.shadow.needsUpdate = true;
  }

  focus(centre: THREE.Vector3, radius: number): void {
    // Quantised radius keeps the texel grid stable while zooming.
    const r = Math.pow(1.25, Math.ceil(Math.log(Math.max(radius, 6)) / Math.log(1.25)));
    this.fit(this.focusLight, centre, r, 220);
  }

  /** 0–1 lightning burst */
  flash(level: number): void {
    this.flashLevel = Math.max(this.flashLevel, level);
  }

  update(dt: number): void {
    if (this.flashLevel <= 0) return;
    this.flashLevel = Math.max(0, this.flashLevel - dt * 3.4);
    const f = this.flashLevel * this.flashLevel * (0.75 + 0.25 * Math.sin(this.flashLevel * 55));
    this.sky?.setIntensity(this.config.backgroundIntensity * (1 + f * 7));
    this.scene.environmentIntensity = this.config.environmentIntensity * (1 + f * 9);
    this.focusLight.intensity = this.config.sun.intensity + f * 1.6;
  }

  dispose(): void {
    if (this.sky) this.scene.remove(this.sky.dome);
    this.sky = null;
    this.scene.remove(this.focusLight, this.focusLight.target, this.sceneLight, this.sceneLight.target);
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.scene.environment = null;
    for (const l of [this.focusLight, this.sceneLight]) {
      l.shadow.map?.dispose();
      l.shadow.map = null;
    }
  }
}
