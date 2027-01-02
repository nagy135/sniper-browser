import * as THREE from 'three';
import { BlendFunction, BloomEffect, DepthOfFieldEffect, Effect, EffectAttribute, EffectComposer, EffectPass, Pass, RenderPass, SMAAEffect, SMAAPreset } from 'postprocessing';
// @ts-expect-error n8ao ships no types
import { N8AOPostPass } from 'n8ao';
import type { EnvConfig, PlayerState, Quality, RifleState, ScopeOverlay, WeaponView } from './types';

const GRADE = /* glsl */ `
uniform float exposure;
uniform float contrast;
uniform float saturation;
uniform vec3 balance;
uniform vec3 shadowsTint;
uniform vec3 highlightsTint;
uniform float vignetteAmount;
uniform float grainAmount;
uniform float desaturate;
uniform float seed;

vec3 agxContrast( vec3 x ) {
  vec3 x2 = x * x; vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx( vec3 c ) {
  const mat3 toRec2020 = mat3( vec3( 0.6274, 0.0691, 0.0164 ), vec3( 0.3293, 0.9195, 0.0880 ), vec3( 0.0433, 0.0113, 0.8956 ) );
  const mat3 fromRec2020 = mat3( vec3( 1.6605, -0.1246, -0.0182 ), vec3( -0.5876, 1.1329, -0.1006 ), vec3( -0.0728, -0.0083, 1.1187 ) );
  const mat3 inset = mat3( vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ), vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ), vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 ) );
  const mat3 outset = mat3( vec3( 1.1271005818144368, -0.1413297634984383, -0.14132976349843826 ), vec3( -0.11060664309660323, 1.157823702216272, -0.11060664309660294 ), vec3( -0.016493938717834573, -0.016493938717834257, 1.2519364065950405 ) );
  c = inset * ( toRec2020 * c );
  c = clamp( ( log2( max( c, 1e-10 ) ) + 12.47393 ) / ( 4.026069 + 12.47393 ), 0.0, 1.0 );
  c = agxContrast( c );
  // Look: slightly denser shadows and richer colour than the neutral base
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = pow( max( c, 0.0 ), vec3( 1.0 + 0.28 * contrast ) );
  l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = l + ( c - l ) * ( 1.22 * saturation );
  vec3 tint = mix( shadowsTint, highlightsTint, smoothstep( 0.1, 0.8, l ) );
  c *= tint;
  c = outset * c;
  c = pow( max( c, 0.0 ), vec3( 2.2 ) );
  return clamp( fromRec2020 * c, 0.0, 1.0 );
}
float hash12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
  vec3 c = max( inputColor.rgb, 0.0 ) * exposure * balance;
  vec2 q = ( uv - 0.5 ) * vec2( mix( 1.0, aspect, 0.35 ), 1.0 );
  c *= mix( 1.0, smoothstep( 0.95, 0.22, length( q ) ), vignetteAmount );
  c = agx( c );
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( c, vec3( l ), desaturate );
  c = mix( c * 12.92, 1.055 * pow( max( c, 0.0 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
  float g = hash12( gl_FragCoord.xy + seed * 913.7 ) + hash12( gl_FragCoord.xy + seed * 431.3 + 17.0 ) - 1.0;
  c += g * grainAmount * ( 0.055 - 0.04 * l );
  outputColor = vec4( c, 1.0 );
}`;

class GradeEffect extends Effect {
  constructor() {
    const v = (x: unknown) => new THREE.Uniform(x);
    super('Grade', GRADE, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ['exposure', v(1)], ['contrast', v(1)], ['saturation', v(1)], ['balance', v(new THREE.Vector3(1, 1, 1))],
        ['shadowsTint', v(new THREE.Vector3(1, 1, 1))], ['highlightsTint', v(new THREE.Vector3(1, 1, 1))],
        ['vignetteAmount', v(0.3)], ['grainAmount', v(0.3)], ['desaturate', v(0)], ['seed', v(0)],
      ]),
    });
  }
}

/** One NaN or infinite pixel would spread over the whole frame through the bloom pyramid. Bit tests survive fast-math compilers. */
const SANITIZE = /* glsl */ `
bool broken( const in float v ) { return ( floatBitsToUint( v ) & 0x7f800000u ) == 0x7f800000u; }
void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
  bool bad = broken( inputColor.r ) || broken( inputColor.g ) || broken( inputColor.b );
  outputColor = vec4( bad ? vec3( 0.0 ) : clamp( inputColor.rgb, 0.0, 4000.0 ), 1.0 );
}`;

const MOTION = /* glsl */ `
uniform mat4 toPrevious;
uniform float strength;
uniform float clearDistance;
void mainImage( const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor ) {
  vec4 here = vec4( vec3( uv, depth ) * 2.0 - 1.0, 1.0 );
  vec4 p = toPrevious * here;
  vec2 velocity = ( uv - ( p.xy / p.w * 0.5 + 0.5 ) ) * strength;
  float len = length( velocity );
  float distance = cameraNear * cameraFar / max( cameraFar - depth * ( cameraFar - cameraNear ), 1e-4 );
  velocity *= smoothstep( clearDistance, clearDistance * 3.0 + 0.001, distance );
  len = length( velocity );
  if ( len < 0.0008 || p.w <= 0.0 ) { outputColor = inputColor; return; }
  velocity *= min( 1.0, 0.03 / len );
  vec3 sum = inputColor.rgb;
  float jitter = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
  for ( int i = 1; i < 8; i ++ ) sum += texture2D( inputBuffer, uv - velocity * ( ( float( i ) + jitter ) / 8.0 - 0.5 ) ).rgb;
  outputColor = vec4( sum / 8.0, inputColor.a );
}`;

class CameraMotionBlur extends Effect {
  private readonly previous = new THREE.Matrix4();
  private readonly current = new THREE.Matrix4();
  constructor() {
    super('CameraMotionBlur', MOTION, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION, blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([['toPrevious', new THREE.Uniform(new THREE.Matrix4())], ['strength', new THREE.Uniform(0)], ['clearDistance', new THREE.Uniform(0)]]),
    });
  }
  track(camera: THREE.PerspectiveCamera, strength: number, clearDistance: number): void {
    this.uniforms.get('clearDistance')!.value = clearDistance;
    this.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    (this.uniforms.get('toPrevious')!.value as THREE.Matrix4).copy(this.previous).multiply(this.inverse.copy(this.current).invert());
    this.uniforms.get('strength')!.value = strength;
    this.previous.copy(this.current);
  }
  private readonly inverse = new THREE.Matrix4();
}

/** Draws the rifle over the finished world image with its own depth. */
class ViewmodelPass extends Pass {
  weapon: WeaponView | null = null;
  visible = true;
  constructor() {
    super('ViewmodelPass');
    this.needsSwap = false;
  }
  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget | null): void {
    if (!this.weapon || !this.visible) return;
    const auto = renderer.autoClear;
    const shadow = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : input);
    renderer.clearDepth();
    renderer.render(this.weapon.scene, this.weapon.camera);
    renderer.autoClear = auto;
    renderer.shadowMap.autoUpdate = shadow;
  }
}

/** Final pass: scope or binocular optics, or a plain copy. */
class OpticsPass extends Pass {
  overlay: ScopeOverlay | null = null;
  args: Omit<Parameters<ScopeOverlay['render']>[1], 'sceneTexture' | 'peripheryTexture' | 'target' | 'width' | 'height'> | null = null;
  /** The last unscoped frame, shown blurred around the eyepiece */
  readonly periphery = new THREE.WebGLRenderTarget(480, 270, { depthBuffer: false });
  capture = true;
  private readonly copy = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 1.0, 1.0 ); }',
    fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = vec4( texture2D( map, vUv ).rgb, 1.0 ); }',
    uniforms: { map: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
  });
  private frame = 0;
  constructor() {
    super('OpticsPass');
    this.fullscreenMaterial = this.copy;
    this.needsSwap = false;
  }
  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget): void {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (this.overlay && this.args) {
      this.overlay.render(renderer, { ...this.args, sceneTexture: input.texture, peripheryTexture: this.periphery.texture, target: null, width: size.x, height: size.y });
      return;
    }
    this.copy.uniforms.map.value = input.texture;
    if (this.capture && this.frame++ % 6 === 0) {
      renderer.setRenderTarget(this.periphery);
      renderer.render(this.scene, this.camera);
    }
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}

const PIXEL_RATIO: Record<Quality, number> = { low: 0.75, medium: 1, high: 1.35, ultra: 2 };
const GL_OPTIONS = { antialias: false, powerPreference: 'high-performance', stencil: false, depth: false } as const;

/** Request the actual game context once. Three reuses it when it constructs the renderer. */
export function canRender(canvas: HTMLCanvasElement): boolean {
  try { return canvas.getContext('webgl2', GL_OPTIONS) !== null; }
  catch { return false; }
}

export class Pipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly grade = new GradeEffect();
  private readonly bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1, luminanceSmoothing: 0.4, intensity: 0.6, radius: 0.72 });
  private readonly motion = new CameraMotionBlur();
  private readonly viewmodel = new ViewmodelPass();
  readonly optics = new OpticsPass();
  private readonly ao: { configuration: Record<string, unknown>; enabled: boolean; setQualityMode(m: string): void };
  private readonly smaa: EffectPass;
  private readonly motionPass: EffectPass;
  private readonly dof: DepthOfFieldEffect;
  private readonly dofPass: EffectPass;
  private quality: Quality = 'high';
  private dynamicScale = 1;
  private frameTimes: number[] = [];
  /** Smooth measurements in a row, and how many it takes to try a higher resolution. Doubles each time the last one proved too much. */
  private smooth = 0;
  private patience = 1;
  motionBlur = true;
  filmGrain = true;
  private grainBase = 0.3;

  constructor(canvas: HTMLCanvasElement, private readonly scene: THREE.Scene, readonly camera: THREE.PerspectiveCamera) {
    this.renderer = new THREE.WebGLRenderer({ canvas, ...GL_OPTIONS });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the grade pass encodes
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(scene, camera));
    const ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
    Object.assign(ao.configuration, { aoRadius: 1.6, distanceFalloff: 1, intensity: 2.2, gammaCorrection: false, halfRes: true, depthAwareUpsampling: true });
    ao.setQualityMode('Medium');
    // It draws the transparent objects again, twice; the shadow maps are current by then.
    const render = ao.render.bind(ao);
    ao.render = (renderer: THREE.WebGLRenderer, ...rest: unknown[]) => {
      const shadow = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      try { render(renderer, ...rest); } finally { renderer.shadowMap.autoUpdate = shadow; }
    };
    this.ao = ao;
    this.composer.addPass(ao);
    this.motionPass = new EffectPass(camera, this.motion);
    this.composer.addPass(this.motionPass);
    this.dof = new DepthOfFieldEffect(camera, { focusDistance: 1, focusRange: 1, bokehScale: 3, resolutionScale: 0.5 });
    this.dofPass = new EffectPass(camera, this.dof);
    this.dofPass.enabled = false;
    this.composer.addPass(this.dofPass);
    this.composer.addPass(this.viewmodel);
    const sanitize = new EffectPass(camera, new Effect('Sanitize', SANITIZE, { blendFunction: BlendFunction.SRC }));
    this.composer.addPass(sanitize);
    const main = new EffectPass(camera, this.bloom, this.grade);
    this.composer.addPass(main);
    this.smaa = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }));
    this.composer.addPass(this.smaa);
    this.composer.addPass(this.optics);
    for (const p of [this.motionPass, this.dofPass, sanitize, main, this.smaa]) (p as unknown as { encodeOutput: boolean }).encodeOutput = false;
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  set weapon(w: WeaponView | null) {
    this.viewmodel.weapon = w;
  }

  /**
   * Only one of the two buffers is multisampled: the scene and the rifle are drawn into it, while every other
   * full-screen pass that lands in the plain one skips a costly resolve. `render` keeps the rifle on the right one.
   */
  private multisample(samples: number): void {
    const { inputBuffer } = this.composer;
    if (inputBuffer.samples === samples) return;
    inputBuffer.samples = samples;
    inputBuffer.dispose();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.ao.enabled = q !== 'low';
    this.ao.setQualityMode(q === 'ultra' ? 'High' : q === 'high' ? 'Medium' : 'Performance');
    this.multisample(q === 'low' ? 0 : q === 'medium' ? 2 : 4);
    this.dynamicScale = 1;
    this.smooth = 0;
    this.patience = 1;
    this.resize();
  }

  applyEnv(e: EnvConfig): void {
    const u = this.grade.uniforms;
    const g = e.grade;
    const tint = (hex: string) => {
      const c = new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);
      return new THREE.Vector3(c.r, c.g, c.b).multiplyScalar(2 * 0.996);
    };
    u.get('exposure')!.value = e.exposure;
    u.get('contrast')!.value = g.contrast;
    u.get('saturation')!.value = g.saturation;
    (u.get('balance')!.value as THREE.Vector3).set(1 + g.temperature * 0.14, 1 + g.temperature * 0.015, 1 - g.temperature * 0.16);
    (u.get('shadowsTint')!.value as THREE.Vector3).copy(tint(g.shadowsTint));
    (u.get('highlightsTint')!.value as THREE.Vector3).copy(tint(g.highlightsTint));
    u.get('vignetteAmount')!.value = g.vignette;
    this.grainBase = g.grain;
    this.bloom.intensity = e.bloom.strength;
    this.bloom.luminanceMaterial.threshold = e.bloom.threshold;
    (this.bloom as unknown as { mipmapBlurPass: { radius: number } }).mipmapBlurPass.radius = e.bloom.radius;
  }

  set desaturate(v: number) {
    this.grade.uniforms.get('desaturate')!.value = v;
  }

  resize(): void {
    const ratio = Math.min(devicePixelRatio, 2) >= 1.5 ? PIXEL_RATIO[this.quality] : Math.min(1, PIXEL_RATIO[this.quality]);
    this.renderer.setPixelRatio(ratio * this.dynamicScale);
    this.composer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Lowers the internal resolution when the frame rate stays under target, raises it again when there is headroom. */
  adapt(dt: number): void {
    if (document.hidden || dt > 0.25) return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length < (this.dynamicScale < 1 ? 90 : 40)) return;
    this.frameTimes.sort((a, b) => a - b);
    const median = this.frameTimes[this.frameTimes.length >> 1];
    this.frameTimes.length = 0;
    const previous = this.dynamicScale;
    if (median > 1 / 48) {
      this.dynamicScale = Math.max(0.6, this.dynamicScale - (median > 1 / 32 ? 0.2 : 0.1));
      this.smooth = 0;
      this.patience = Math.min(16, this.patience * 2);
    } else if (median < 1 / 58 && this.dynamicScale < 1 && ++this.smooth >= this.patience) {
      this.dynamicScale = Math.min(1, this.dynamicScale + 0.05);
      this.smooth = 0;
    }
    if (previous !== this.dynamicScale) this.resize();
  }

  render(dt: number, input: { showWeapon: boolean; overlay: ScopeOverlay | null; time: number; player: PlayerState; rifle: RifleState; mirage: number; wind: THREE.Vector3; light: number; blur: number; blurClear: number; lens: { distance: number; range: number; bokeh: number } | null }): void {
    this.renderer.info.reset();
    this.viewmodel.visible = input.showWeapon;
    this.optics.overlay = input.overlay;
    this.optics.args = input.overlay ? input : null;
    const blur = this.motionBlur ? input.blur : 0;
    this.motionPass.enabled = (blur > 0 || input.showWeapon) && this.quality !== 'low'; // its swap puts the rifle on the multisampled buffer
    this.dofPass.enabled = input.lens !== null && this.quality !== 'low';
    if (input.lens) {
      // The replay lens moves the near plane right up to the bullet. Reconstruct
      // distances with that camera, not the one the composer was built with.
      this.dof.mainCamera = this.camera;
      this.dof.cocMaterial.focusDistance = input.lens.distance;
      this.dof.cocMaterial.focusRange = input.lens.range;
      this.dof.bokehScale = input.lens.bokeh;
    }
    this.camera.updateMatrixWorld();
    this.motion.track(this.camera, blur * Math.min(1, 1 / 60 / Math.max(dt, 1 / 240)), input.blurClear);
    this.grade.uniforms.get('seed')!.value = (input.time * 7.13) % 1;
    this.grade.uniforms.get('grainAmount')!.value = this.filmGrain ? this.grainBase : 0;
    this.composer.render(dt);
  }
}
