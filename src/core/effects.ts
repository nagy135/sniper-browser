import * as THREE from 'three';
import { Blood } from './blood';
import { Tracer } from './tracer';
import type { SurfaceKind } from './types';

const MAX = 512;

interface Particle {
  life: number;
  age: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  size: number;
  growth: number;
  drag: number;
  gravity: number;
  spin: number;
  rotation: number;
  color: THREE.Color;
  alpha: number;
  streak: number;
}

interface PuffStyle {
  colors: string[];
  smoke: number;
  chips: number;
  sparks: number;
  scale: number;
}

const STYLE: Record<SurfaceKind, PuffStyle> = {
  dirt: { colors: ['#6b5843', '#4e4032'], smoke: 16, chips: 14, sparks: 0, scale: 1 },
  grass: { colors: ['#6a5c40', '#4b4a2c'], smoke: 12, chips: 14, sparks: 0, scale: 0.8 },
  sand: { colors: ['#c2a57a', '#a98c63'], smoke: 22, chips: 8, sparks: 0, scale: 1.3 },
  snow: { colors: ['#eef2f6', '#dfe6ee'], smoke: 22, chips: 10, sparks: 0, scale: 1.15 },
  rock: { colors: ['#8a857d', '#6d6862'], smoke: 14, chips: 12, sparks: 3, scale: 0.9 },
  concrete: { colors: ['#a7a199', '#8b867f'], smoke: 15, chips: 12, sparks: 2, scale: 0.9 },
  brick: { colors: ['#9b6a53', '#7c5442'], smoke: 14, chips: 12, sparks: 0, scale: 0.9 },
  plaster: { colors: ['#d5cfc3', '#bdb6a8'], smoke: 16, chips: 10, sparks: 0, scale: 0.95 },
  metal: { colors: ['#6f7175', '#55575a'], smoke: 5, chips: 0, sparks: 22, scale: 0.5 },
  wood: { colors: ['#8d6f4b', '#6b5236'], smoke: 8, chips: 16, sparks: 0, scale: 0.7 },
  glass: { colors: ['#dfe9ec', '#b9c8cd'], smoke: 5, chips: 34, sparks: 0, scale: 0.8 },
  water: { colors: ['#d7e2e8', '#b8c8d0'], smoke: 18, chips: 20, sparks: 0, scale: 1.3 },
  foliage: { colors: ['#56653a', '#3e4b2a'], smoke: 4, chips: 12, sparks: 0, scale: 0.6 },
  fabric: { colors: ['#6e6862', '#57504b'], smoke: 7, chips: 0, sparks: 0, scale: 0.42 },
};

/** Soft billboards for impacts, muzzle blast and dust, in one instanced draw call. */
export class Effects {
  readonly root = new THREE.Group();
  private readonly particles: Particle[] = [];
  private readonly mesh: THREE.InstancedMesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly aPosition = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly aColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly aStretch = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly decals: THREE.Mesh[] = [];
  private readonly decalMaterial: THREE.MeshStandardMaterial;
  readonly bullet: THREE.Group;
  private readonly trail: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  light = new THREE.Color(1, 1, 1);
  readonly tracer = new Tracer(this.root, this.light);
  readonly blood = new Blood((p) => this.emit(p));

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.attributes.position = quad.attributes.position;
    g.attributes.uv = quad.attributes.uv;
    g.setAttribute('aPosition', this.aPosition);
    g.setAttribute('aColor', this.aColor);
    g.setAttribute('aStretch', this.aStretch);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), light: { value: this.light } },
      vertexShader: /* glsl */ `
        attribute vec4 aPosition; attribute vec4 aColor; attribute vec4 aStretch;
        varying vec4 vColor; varying vec2 vUv; varying float vStreak;
        #include <fog_pars_vertex>
        void main() {
          vUv = uv - 0.5; vColor = aColor; vStreak = step( 0.001, length( aStretch.xyz ) );
          vec4 mvPosition = viewMatrix * vec4( aPosition.xyz, 1.0 );
          float c = cos( aStretch.w ), s = sin( aStretch.w );
          vec2 p = position.xy;
          if ( vStreak > 0.5 ) {
            vec3 v = ( viewMatrix * vec4( aStretch.xyz, 0.0 ) ).xyz;
            vec2 dir = normalize( v.xy + vec2( 1e-5, 0.0 ) );
            float len = max( length( v.xy ), aPosition.w );
            mvPosition.xy += dir * p.y * len + vec2( - dir.y, dir.x ) * p.x * aPosition.w;
          } else mvPosition.xy += mat2( c, s, - s, c ) * p * aPosition.w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 light; varying vec4 vColor; varying vec2 vUv; varying float vStreak;
        #include <common>
        #include <fog_pars_fragment>
        float n( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
        float vn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( n( i ), n( i + vec2( 1, 0 ) ), f.x ), mix( n( i + vec2( 0, 1 ) ), n( i + vec2( 1, 1 ) ), f.x ), f.y ); }
        void main() {
          float r = length( vUv ) * 2.0;
          float a;
          if ( vStreak > 0.5 ) a = smoothstep( 1.0, 0.0, abs( vUv.x ) * 2.0 ) * smoothstep( 1.0, 0.3, abs( vUv.y ) * 2.0 );
          else { float w = vn( vUv * 5.0 + vColor.rg * 31.0 ) * 0.6 + vn( vUv * 11.0 + vColor.gb * 17.0 ) * 0.4; a = smoothstep( 1.0, 0.1, r + ( w - 0.5 ) * 0.9 ); }
          a *= vColor.a;
          if ( a < 0.004 ) discard;
          vec3 c = vColor.rgb * ( vStreak > 0.5 && vColor.r > 1.0 ? vec3( 1.0 ) : light );
          gl_FragColor = vec4( c, a );
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, material, 0);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1100;
    this.mesh.userData.noCollide = true;
    g.instanceCount = 0;
    this.root.add(this.mesh, this.blood.beads);

    this.decalMaterial = new THREE.MeshStandardMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness: 0.95 });

    this.bullet = createBullet();
    this.bullet.visible = false;
    this.root.add(this.bullet);
    this.trail = createTrail();
    this.bullet.add(this.trail);
    // Always under the lens during replay. Also compile every material in the loading view.
    this.bullet.traverse((part) => { part.frustumCulled = false; });
  }

  private emit(p: Partial<Particle> & { position: THREE.Vector3; velocity: THREE.Vector3; color: THREE.Color }): void {
    if (this.particles.length >= MAX) this.particles.shift();
    this.particles.push({ life: 1, age: 0, size: 0.1, growth: 0.5, drag: 2, gravity: 0, spin: (Math.random() - 0.5) * 2, rotation: Math.random() * 6.28, alpha: 0.6, streak: 0, ...p });
  }

  impact(point: THREE.Vector3, normal: THREE.Vector3, surface: SurfaceKind, scale = 1): void {
    const s = STYLE[surface];
    const k = s.scale * scale;
    const r = () => Math.random() - 0.5;
    const spread = (amount: number, speed: number) => new THREE.Vector3(r(), r(), r()).multiplyScalar(amount).add(normal).normalize().multiplyScalar(speed);
    const up = surface === 'water' ? 2.4 : 1;
    for (let i = 0; i < s.smoke; i++) {
      const v = spread(1.5, (0.5 + Math.random() * 3.4) * k);
      v.y += Math.random() * 0.9 * k * up;
      this.emit({ position: point.clone().addScaledVector(normal, 0.03), velocity: v, color: new THREE.Color(s.colors[i % 2]), size: (0.08 + Math.random() * 0.14) * k, growth: (0.6 + Math.random() * 1.1) * k, life: 0.6 + Math.random() * 1.9, drag: 3.2, alpha: 0.42 });
    }
    for (let i = 0; i < s.chips; i++) {
      const v = spread(1.4, (2 + Math.random() * 6) * Math.sqrt(k));
      v.y += Math.random() * 2 * up;
      this.emit({ position: point.clone(), velocity: v, color: new THREE.Color(s.colors[1]).multiplyScalar(surface === 'glass' || surface === 'water' ? 1.2 : 0.75), size: (0.012 + Math.random() * 0.03) * k, growth: 0, life: 0.5 + Math.random() * 0.8, drag: 0.6, gravity: 9.8, alpha: 0.95 });
    }
    for (let i = 0; i < s.sparks; i++) {
      this.emit({ position: point.clone(), velocity: spread(1.3, 4 + Math.random() * 14), color: new THREE.Color(9, 5.2, 1.9), size: 0.008, growth: 0, life: 0.12 + Math.random() * 0.35, drag: 1.2, gravity: 9.8, alpha: 1, streak: 0.028 });
    }
  }

  /** A head shot: a cloud of fine mist, drops and scraps in the direction of the bullet, a little back towards the shooter */
  burst(point: THREE.Vector3, direction: THREE.Vector3): void {
    const any = (a: number, b: number) => a + Math.random() * (b - a);
    const spray = (spread: number, speed: number) => new THREE.Vector3().randomDirection().multiplyScalar(spread * Math.random()).add(direction).normalize().multiplyScalar(speed);
    // Blood stays red under blue night light, and does not glow at noon
    const { r, g, b } = this.light, lit = Math.min(1.1, Math.max(0.28, r * 0.21 + g * 0.72 + b * 0.07));
    const red = (bright: number) => new THREE.Color((0.1 * bright * lit) / Math.max(r, 0.02), (0.004 * bright * lit) / Math.max(g, 0.02), (0.0035 * bright * lit) / Math.max(b, 0.02));
    const exit = point.clone().addScaledVector(direction, 0.14);
    for (let i = 0; i < 64; i++) {
      const fast = Math.random();
      this.emit({ position: exit.clone().addScaledVector(new THREE.Vector3().randomDirection(), 0.05), velocity: spray(1.15, 0.5 + 11 * fast * fast), color: red(any(0.9, 1.7)), size: any(0.025, 0.08), growth: any(0.25, 1), life: any(0.35, 1.2), drag: 5.5, alpha: any(0.3, 0.7) });
    }
    // Torn sheets of fluid, which make the burst itself
    for (let i = 0; i < 46; i++)
      this.emit({ position: exit.clone().addScaledVector(new THREE.Vector3().randomDirection(), 0.03), velocity: spray(1.1, any(3, 11)).add(new THREE.Vector3(0, any(0, 2), 0)), color: red(any(0.6, 1.2)), size: any(0.012, 0.03), growth: 0.02, life: any(0.16, 0.5), drag: 2.2, gravity: 9.8, alpha: any(0.6, 0.95), streak: any(0.016, 0.034) });
    for (let i = 0; i < 190; i++)
      this.emit({ position: exit.clone(), velocity: spray(1, any(1.5, 13)).add(new THREE.Vector3(0, Math.random() * 1.6, 0)), color: red(any(0.5, 1.1)), size: any(0.005, 0.013), growth: 0, life: any(0.45, 0.95), drag: 1.1, gravity: 9.8, alpha: 0.95, streak: any(0.006, 0.016) });
    for (let i = 0; i < 44; i++)
      this.emit({ position: exit.clone(), velocity: spray(1.2, any(1.5, 7)).add(new THREE.Vector3(0, Math.random() * 2, 0)), color: red(any(0.4, 0.9)), size: any(0.012, 0.04), growth: 0, life: any(0.5, 0.9), drag: 0.7, gravity: 9.8, alpha: 0.97 });
    for (let i = 0; i < 16; i++)
      this.emit({ position: point.clone(), velocity: spray(0.9, any(-4, -0.8)), color: red(0.9), size: any(0.004, 0.009), growth: 0, life: any(0.3, 0.6), drag: 2, gravity: 9.8, alpha: 0.9, streak: 0.01 });
  }

  puff(point: THREE.Vector3, velocity: THREE.Vector3, color: string, size: number, life: number, alpha: number): void {
    this.emit({ position: point.clone(), velocity: velocity.clone(), color: new THREE.Color(color), size, growth: size * 2.2, life, alpha, drag: 2.4 });
  }

  decal(point: THREE.Vector3, normal: THREE.Vector3, surface: SurfaceKind, parent: THREE.Object3D): void {
    if (surface === 'water' || surface === 'foliage' || surface === 'glass' || surface === 'grass' || surface === 'snow') return;
    const size = surface === 'metal' ? 0.07 : 0.14;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.decalMaterial);
    m.position.copy(point).addScaledVector(normal, 0.004);
    m.lookAt(point.clone().add(normal));
    m.rotateZ(Math.random() * 6.28);
    m.userData.noCollide = true;
    parent.add(m);
    this.decals.push(m);
    if (this.decals.length > 24) {
      const old = this.decals.shift()!;
      old.removeFromParent();
      old.geometry.dispose();
    }
  }

  showBullet(position: THREE.Vector3, velocity: THREE.Vector3, time: number, wake = 1): void {
    this.bullet.visible = true;
    this.bullet.position.copy(position);
    this.bullet.lookAt(position.clone().add(velocity));
    this.bullet.children[0].rotation.z = time * 13;
    this.trail.material.uniforms.time.value = time;
    this.trail.material.uniforms.wake.value = wake;
  }

  hideBullet(): void {
    this.bullet.visible = false;
  }

  update(dt: number, wind: THREE.Vector3): void {
    this.blood.update(dt);
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      const d = Math.exp(-p.drag * dt);
      const airborne = p.gravity === 0 ? 0.35 : 0;
      p.velocity.multiplyScalar(d).addScaledVector(wind, (1 - d) * airborne);
      p.velocity.y -= p.gravity * dt;
      p.position.addScaledVector(p.velocity, dt);
      p.size += p.growth * dt * Math.exp(-p.age * 1.4);
      p.rotation += p.spin * dt;
    }
    for (const p of this.particles) {
      const t = p.age / p.life;
      const fade = p.gravity > 0 ? 1 - Math.max(0, (t - 0.7) / 0.3) : Math.min(1, t * 14) * Math.pow(1 - t, 1.6);
      this.aPosition.setXYZW(n, p.position.x, p.position.y, p.position.z, p.size);
      this.aColor.setXYZW(n, p.color.r, p.color.g, p.color.b, p.alpha * fade);
      const k = p.streak;
      this.aStretch.setXYZW(n, p.velocity.x * k, p.velocity.y * k, p.velocity.z * k, p.rotation);
      n++;
    }
    this.mesh.geometry.instanceCount = n;
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.aPosition.needsUpdate = this.aColor.needsUpdate = this.aStretch.needsUpdate = true;
  }

  clear(): void {
    this.tracer.clear();
    this.particles.length = 0;
    this.blood.clear();
    for (const d of this.decals) {
      d.removeFromParent();
      d.geometry.dispose();
    }
    this.decals.length = 0;
    this.hideBullet();
  }
}

function holeTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const soot = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  soot.addColorStop(0, 'rgba(12,10,9,1)');
  soot.addColorStop(0.16, 'rgba(18,16,14,0.98)');
  soot.addColorStop(0.24, 'rgba(120,112,102,0.75)');
  soot.addColorStop(0.5, 'rgba(90,84,76,0.35)');
  soot.addColorStop(1, 'rgba(70,66,60,0)');
  g.fillStyle = soot;
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(25,22,20,0.7)';
  for (let i = 0; i < 9; i++) {
    const a = Math.random() * 6.28;
    g.lineWidth = 0.6 + Math.random();
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 12, 64 + Math.sin(a) * 12);
    g.lineTo(64 + Math.cos(a + 0.2) * (24 + Math.random() * 26), 64 + Math.sin(a + 0.2) * (24 + Math.random() * 26));
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createBullet(): THREE.Group {
  const profile: [number, number][] = [
    [0, 0.043], [0.0006, 0.0425], [0.0014, 0.037], [0.0025, 0.029], [0.0034, 0.021], [0.004, 0.0135], [0.00426, 0.0075],
    // Crimp groove and bevel at the heel.
    [0.00428, 0.007], [0.00409, 0.00685], [0.00409, 0.00615], [0.0043, 0.006], [0.0043, 0.0058],
    [0.0043, -0.004], [0.0036, -0.01035], [0.00342, -0.0105], [0, -0.0105],
  ];
  const points: THREE.Vector2[] = profile.map(([r, y]) => new THREE.Vector2(r, y)).reverse(); // bottom to top keeps the normals outward
  const geometry = new THREE.LatheGeometry(points, 64);
  geometry.rotateX(Math.PI / 2);
  // Fine tooling marks on the jacket. The changing highlights make its rotation legible.
  const metal = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const grain = 205 + 19 * Math.sin(x * 47 + y * 0.2) + 13 * Math.cos(y * 4.7) + 17 * Math.sin(x * 0.2 + y * 0.17);
    metal.fill(grain, (y * 256 + x) * 4, (y * 256 + x + 1) * 4);
  }
  const finish = new THREE.DataTexture(metal, 256, 256);
  finish.generateMipmaps = true;
  finish.minFilter = THREE.LinearMipmapLinearFilter;
  finish.magFilter = THREE.LinearFilter;
  finish.wrapS = THREE.RepeatWrapping;
  finish.needsUpdate = true;
  const copper = new THREE.MeshPhysicalMaterial({ map: finish, roughnessMap: finish, color: '#c87c44', emissive: '#351b0a', metalness: 0.94, roughness: 0.4, clearcoat: 0.12, envMapIntensity: 1.2 });
  const group = new THREE.Group();
  const body = new THREE.Group();
  // Model origin is the tip. It reaches the recorded point on the impact frame.
  body.position.z = -0.043;
  body.add(new THREE.Mesh(geometry, copper));
  const tracer = new THREE.Mesh(new THREE.CircleGeometry(0.0025, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.62, 0.06) }));
  tracer.rotation.y = Math.PI;
  tracer.position.z = -0.01055;
  body.add(tracer);
  // Rifling engraving on the bearing surface
  const groove = new THREE.MeshStandardMaterial({ color: '#5e3a22', metalness: 0.9, roughness: 0.5 });
  const cut = new THREE.BoxGeometry(0.00078, 0.0002, 0.0095);
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(cut, groove);
    const a = (i / 6) * Math.PI * 2;
    m.position.set(Math.cos(a) * 0.00432, Math.sin(a) * 0.00432, 0.001);
    m.rotation.set(0, 0.095, a + Math.PI / 2, 'ZYX');
    body.add(m);
  }
  group.add(body);
  return group;
}

/** Bow shock and the turbulent wake behind the jacket, in the round's local frame. */
function createTrail(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), time: { value: 0 }, wake: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float time;
      varying vec3 vP, vN, vV;
      #include <fog_pars_vertex>
      void main() {
        vP = position;
        vN = normalMatrix * normal;
        vec3 p = position;
        float back = -p.z;
        if (length(p.xy) < back * .25) {
          float roll = atan(p.y,p.x) * 3. + back * 350. - time * 38.;
          p.xy *= 1. + (.11 * sin(roll) + .07 * cos(roll * 2.)) * smoothstep(.054,.09,back);
        }
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.);
        vV = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float time, wake;
      varying vec3 vP, vN, vV;
      #include <fog_pars_fragment>
      void main() {
        float back = -vP.z;
        float angle = atan(vP.y, vP.x);
        float edge = max(0., 1. - abs(dot(normalize(vN), normalize(vV))));
        vec3 color = vec3(.83,.88,.92);
        float alpha;
        if (length(vP.xy) > back * .25) {
          float wave = smoothstep(.001, .012, back) * (1. - smoothstep(.035, .14, back));
          alpha = pow(edge, 6.) * wave * (.23 + .035 * sin(angle * 17. + back * 160. - time * 9.));
        } else {
          float phase = back * 310. - time * 29.;
          float swirl = sin(3. * angle + phase + .6 * sin(phase * 1.7)) * .5 + .5;
          float heat = exp(-max(0., back - .0535) * 145.);
          color = mix(color, vec3(3.,.5,.04), heat);
          alpha = (.035 + .26 * pow(edge, 1.8)) * (.27 + .73 * swirl) * (1. - smoothstep(.055, .31, back));
        }
        gl_FragColor = vec4(color, alpha * wake);
        #include <fog_fragment>
      }`,
  });
  const shell = (start: number, end: number, r0: number, r1: number) => {
    const g = new THREE.CylinderGeometry(r0, r1, end - start, 48, start === 0 ? 1 : 84, true);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -(start + end) / 2);
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 1090; // after water and window glass
    return mesh;
  };
  const cone = shell(0, 0.14, 0.0002, 0.067);
  cone.add(shell(0.0535, 0.38, 0.003, 0.023));
  return cone;
}
