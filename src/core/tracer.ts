import * as THREE from 'three';
import { clamp, smooth } from './math';
import { STEP, type Shot } from './shot';

const LIFE = 1.05;
// One pair of vertices across each waypoint and two more pairs for the hot core.
const PAIRS = Math.ceil(LIFE / STEP) + 4;

function material(light: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), light: { value: light } },
    vertexShader: /* glsl */ `
      attribute vec4 trace;
      varying vec4 vTrace;
      #include <fog_pars_vertex>
      void main() {
        vTrace = trace;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 vTrace;
      uniform vec3 light;
      #include <fog_pars_fragment>
      void main() {
        vec2 p = vTrace.xy;
        if (vTrace.z > .5) {
          // A white-hot centre, copper skirt and a tapered afterimage in the direction of travel.
          float r = length(p);
          float core = exp(-43. * r * r);
          float streak = exp(-72. * p.x * p.x - 1.75 * abs(p.y)) * (1. - smoothstep(0., .18, p.y));
          float skirt = exp(-9. * r * r);
          vec3 color = vec3(4.5, .47, .035) + vec3(9., 7., 2.7) * core;
          gl_FragColor = vec4(color, min(1., core + .85 * skirt + streak) * vTrace.w);
        } else {
          // The two edges of the compressed air catch and shade the light differently.
          float x = p.x + .1 * sin(p.y * 1.7);
          float shade = smoothstep(-.4, .45, x);
          float density = (1. - smoothstep(.1, .95, abs(x))) * (.82 + .18 * sin(p.y));
          float lit = clamp(dot(light, vec3(.32,1.,.12)), .13, 1.3);
          gl_FragColor = vec4(mix(vec3(.025,.022,.018), vec3(.96,.91,.85), shade) * lit, density * vTrace.w);
        }
        #include <fog_fragment>
      }`,
  });
}

/** A strip through the recorded positions, expanded perpendicular to the line of sight.
 * Keep the geometry around between shots, even when changing missions. */
class Trace {
  readonly mesh: THREE.Mesh;
  shot: Shot | null = null;
  private sinceHit = 0;
  private readonly positions = new THREE.BufferAttribute(new Float32Array(PAIRS * 6), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly trace = new THREE.BufferAttribute(new Float32Array(PAIRS * 8), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly point = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();

  constructor(shader: THREE.ShaderMaterial) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('trace', this.trace);
    const indices = [0, 1, 2, 1, 3, 2];
    for (let i = 4; i < (PAIRS - 1) * 2; i += 2) indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    geometry.setIndex(indices);
    this.mesh = new THREE.Mesh(geometry, shader);
    this.mesh.frustumCulled = false;
    this.mesh.userData.noCollide = true;
    this.mesh.renderOrder = 1090;
    this.mesh.visible = false;
  }

  clear(): void {
    this.shot = null;
    this.sinceHit = 0;
    this.mesh.visible = false;
  }

  private pair(i: number, width: number, y: number, head: number, alpha: number): void {
    const { point: p, across: n } = this;
    this.positions.setXYZ(i, p.x - n.x * width, p.y - n.y * width, p.z - n.z * width);
    this.positions.setXYZ(i + 1, p.x + n.x * width, p.y + n.y * width, p.z + n.z * width);
    this.trace.setXYZW(i, -1, y, head, alpha);
    this.trace.setXYZW(i + 1, 1, y, head, alpha);
  }

  /**
   * A long shot climbs out of a strong scope for a good part of its flight. Keep a glow at the edge of the glass where it went.
   * `rim` is the radius of the glass in half screen heights. Returns how far outside the round is, 0 for inside.
   */
  private hold(point: THREE.Vector3, camera: THREE.PerspectiveCamera, rim: number): number {
    const p = this.axis.copy(point).applyMatrix4(camera.matrixWorldInverse), scale = camera.projectionMatrix.elements[5] / -p.z, r = Math.hypot(p.x, p.y) * scale;
    if (p.z > -1 || r <= rim) return 0;
    p.x *= rim / r; p.y *= rim / r;
    point.copy(p.applyMatrix4(camera.matrixWorld));
    return r / rim - 1;
  }

  update(dt: number, wind: THREE.Vector3, camera: THREE.PerspectiveCamera, pixelAngle: number, height: number, rim: number): void {
    if (!this.shot) return;
    const eye = camera.position;
    const { track, hit, bullet } = this.shot;
    if (hit) this.sinceHit += dt;
    if (this.sinceHit >= LIFE) return this.clear();
    const now = bullet.time + this.sinceHit;
    const { point, ray, across, axis } = this;
    let n = 4;
    for (let i = Math.max(1, Math.floor((now - LIFE) / STEP)); i < track.length; i++) {
      const w = track[i], age = now - w.time;
      const phase = i * 0.41;
      point.copy(w.position).addScaledVector(wind, 0.14 * age * age);
      point.y += age * (0.09 + 0.016 * Math.sin(phase));
      ray.subVectors(point, eye);
      const pixel = pixelAngle * ray.length();
      // Differentiate the drifting centreline, including where its image doubles back.
      across.crossVectors(ray, axis.copy(w.velocity).addScaledVector(wind, -0.28 * age)).normalize();
      const width = clamp(0.006 + age * 0.05, pixel * (3 + age * 8), pixel * (7 + age * 28));
      const alpha = 0.55 * (1 - smooth(0.15, LIFE, age)) * smooth(0, 0.006 + age * 0.022, w.time);
      this.pair(n, width, phase, 0, alpha);
      n += 2;
    }
    let hot = 1 - smooth(0, 0.075, this.sinceHit);
    if (hot > 0) {
      point.copy(bullet.position);
      hot *= 1 - 0.2 * smooth(0, 0.35, this.hold(point, camera, rim));
      ray.subVectors(point, eye);
      const distance = ray.length(), pixel = pixelAngle * distance;
      const radius = Math.max(14, height * 0.02) * pixel * (1 + 0.55 * (1 - smooth(0, 145, distance)));
      // Use the recent path instead of an arbitrary screen-space bearing.
      axis.subVectors(point, track[Math.max(0, track.length - 24)].position);
      across.crossVectors(ray, axis);
      if (across.lengthSq() < 1e-12) across.set(1, 0, 0);
      across.normalize();
      axis.crossVectors(across, ray).normalize();
      point.addScaledVector(axis, -1.6 * radius);
      this.pair(0, radius, -1.6, 1, hot);
      point.addScaledVector(axis, 2.6 * radius);
      this.pair(2, radius, 1, 1, hot);
    }
    const start = hot > 0 ? 0 : 6;
    this.mesh.geometry.setDrawRange(start, Math.max(0, (n / 2 - 2) * 6 - start));
    this.positions.needsUpdate = this.trace.needsUpdate = true;
    this.mesh.visible = this.mesh.geometry.drawRange.count > 0;
  }
}

/** Live rounds only. A trail can outlast the flight, or overlap a second shot. */
export class Tracer {
  private readonly shader: THREE.ShaderMaterial;
  private readonly traces: Trace[] = [];

  constructor(private readonly root: THREE.Group, light: THREE.Color) {
    this.shader = material(light);
    this.add();
  }

  private add(): Trace {
    const t = new Trace(this.shader);
    this.traces.push(t);
    this.root.add(t.mesh);
    return t;
  }

  warm(): void {
    const { mesh } = this.traces[0];
    mesh.geometry.setDrawRange(0, 6);
    mesh.visible = true;
  }

  follow(shot: Shot): void {
    if (this.traces.some((t) => t.shot === shot)) return;
    const t = this.traces.find((t) => !t.shot) ?? this.add();
    t.shot = shot;
  }

  update(dt: number, wind: THREE.Vector3, camera: THREE.PerspectiveCamera, height: number, rim = Infinity): void {
    const pixelAngle = 2 / (height * camera.projectionMatrix.elements[5]);
    for (const t of this.traces) t.update(dt, wind, camera, pixelAngle, height, rim);
  }

  clear(): void {
    for (const t of this.traces) t.clear();
  }
}
