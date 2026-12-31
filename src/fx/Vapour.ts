import * as THREE from 'three';
import { skyUniforms } from '../render/atmosphere';
import { NIGHT_GLSL, type NightLights } from '../render/NightLights';
import type { Walker } from '../traffic/People';
import type { Driver } from '../traffic/Traffic';
import type { Vehicle } from '../vehicle/Vehicle';
import { PUFF_GLSL, puffQuads, WIND } from './puff';

const MAX = 700;
/** Other cars and people farther off are not worth a puff, m. */
const CARS = 95, MEN = 28;
/** The engine takes this long to get warm, s. */
const WARM = 240;

/**
 * Water that freezes in the cold air: exhausts and breath.
 *
 * A puff is written once, at birth. The shader works out from its age where it
 * is and how thin, so hundreds of them cost the processor nothing.
 */
export class Vapour {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private born = new Float32Array(MAX * 4);
  private move = new Float32Array(MAX * 4);
  private look = new Float32Array(MAX * 4);
  private next = 0;
  private clock = 0;
  private run = 0;
  private debt = 0;
  private p = new THREE.Vector3();
  private v = new THREE.Vector3();

  constructor(private vehicle: Vehicle, air: THREE.IUniform, night: NightLights) {
    const g = puffQuads(1), at = (a: Float32Array) => new THREE.InstancedBufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage);
    this.born.fill(-1e3);
    g.setAttribute('born', at(this.born));
    g.setAttribute('move', at(this.move));
    g.setAttribute('look', at(this.look));
    g.instanceCount = MAX;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...night.uniforms, uSunDir: skyUniforms.uSunDir, uSunCol: skyUniforms.uSunCol, uNight: skyUniforms.uNight, light: air, now: { value: 0 }, wind: { value: new THREE.Vector2(WIND.x, WIND.z) } },
      // born: place, time. move: speed, lifetime. look: first size, last size, strength, red glow of the car's own lamps.
      vertexShader: `attribute vec4 born; attribute vec4 move; attribute vec4 look;
        uniform float now; uniform vec3 light; uniform vec2 wind; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uNight;
        varying vec2 u; varying vec3 lit; varying float a; varying float seed; varying float k; ${NIGHT_GLSL}
        void main() {
          float t = now - born.w; k = t / max(move.w, 0.01);
          if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          seed = fract(born.w * 7.13 + born.x * 3.7);
          // The jet dies down, then it rises and drifts.
          float gone = (1.0 - exp(-t * 2.6)) / 2.6, drift = t - (1.0 - exp(-t * 1.2)) / 1.2;
          vec3 at = born.xyz + move.xyz * gone;
          at.xz += wind * drift * 0.55;
          at.y += drift * 0.34;
          float size = mix(look.x, look.y, 1.0 - pow(1.0 - k, 1.8));
          vec4 v = viewMatrix * vec4(at, 1.0);
          float c = cos(seed * 6.3 + k * 0.8), s = sin(seed * 6.3 + k * 0.8);
          u = position.xy;
          v.xy += mat2(c, s, -s, c) * position.xy * size;
          gl_Position = projectionMatrix * v;
          vec3 to = normalize(at - cameraPosition);
          // Ice dust lights up towards the sun.
          lit = light + uSunCol * (0.10 + 0.55 * pow(max(dot(to, uSunDir), 0.0), 6.0));
          vec3 lamp = nightLight(at, vec3(0.0, 1.0, 0.0));
          lit += lamp / (1.0 + 2.2 * max(lamp.r, lamp.g)) * 0.6 + vec3(0.55, 0.03, 0.015) * look.w * uNight * (1.0 - k);
          a = look.z * pow(1.0 - k, 1.5) * smoothstep(0.0, 0.06, k) * smoothstep(0.4, 1.8, -v.z);
        }`,
      fragmentShader: `varying vec2 u; varying vec3 lit; varying float a; varying float seed; varying float k; ${PUFF_GLSL}
        void main() {
          gl_FragColor = vec4(lit, a * puff(u, seed, k));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, from: number, to: number, strength: number, red = 0): void {
    const n = this.next * 4;
    this.next = (this.next + 1) % MAX;
    this.born.set([x, y, z, this.clock], n);
    this.move.set([vx, vy, vz, life], n);
    this.look.set([from, to, strength, red], n);
  }

  /** One exhaust. `push` 0 idle .. 1 full load, `speed` of the car along its heading. */
  private exhaust(x: number, y: number, z: number, fx: number, fz: number, speed: number, push: number, cold: number, red: number): void {
    const r = () => Math.random() - 0.5, out = 1.3 + push * 2.6;
    // Air rushing past tears the cloud apart.
    const thin = 1 / (1 + Math.abs(speed) * 0.16), drag = 0.55;
    this.puff(x, y, z, fx * (speed * drag - out) + r() * 0.5, 0.12 + r() * 0.2, fz * (speed * drag - out) + r() * 0.5,
      (1.1 + 1.6 * cold + Math.random() * 0.8) * (0.55 + 0.45 * thin), 0.055, (0.42 + 0.5 * cold + 0.35 * push) * (0.7 + 0.3 * Math.random()),
      (0.15 + 0.15 * cold + 0.12 * push) * (0.35 + 0.65 * thin), red);
  }

  update(dt: number, drivers: Iterable<Driver>, walkers: Iterable<Walker>): void {
    if (dt <= 0) return;
    this.clock += dt;
    this.mesh.material.uniforms.now.value = this.clock;
    const v = this.vehicle, d = v.drivetrain, before = this.next;
    this.run += dt;
    // The engine breathes with its revs; a puff stands for a share of that gas.
    const push = Math.max(0, d.load) * Math.min(1, d.rpm / 4500), [ex, ey, ez] = v.spec.exhaust;
    const mid = (v.spec.axleRear - v.spec.axleFront) / 2, fx = Math.sin(v.heading), fz = -Math.cos(v.heading);
    for (this.debt += (9 + d.rpm * 0.004 + push * 16) * dt; this.debt >= 1; this.debt--) {
      this.p.set(ex, ey - v.spec.comHeight, ez + mid).applyQuaternion(v.rotation).add(this.v.set(v.position.x, v.position.y, v.position.z));
      this.exhaust(this.p.x, this.p.y, this.p.z, fx, fz, v.speed, push, Math.exp(-this.run / WARM), 0.5);
    }
    const near = (x: number, z: number, r: number) => Math.abs(x - v.position.x) < r && Math.abs(z - v.position.z) < r;
    for (const c of drivers) {
      if (c.mood === 'crashed' && c.since > 6) continue;
      const pull = Math.min(1, Math.max(0, c.accel) / 1.8);
      if (!near(c.x, c.z, CARS) || Math.random() > (9 + pull * 8 + c.speed * 0.7) * dt) continue;
      const s = Math.sin(c.yaw), k = -Math.cos(c.yaw), side = c.dice > 0.5 ? 0.45 : -0.45;
      this.exhaust(c.x - s * (c.half + 0.02) - k * side, c.y + 0.27, c.z - k * (c.half + 0.02) + s * side, s, k, c.speed, pull, 0.25 + 0.75 * ((c.dice * 53) % 1), c.braking ? 1 : 0.4);
    }
    for (const w of walkers) {
      if (w.pace === 'down' || !near(w.x, w.z, MEN)) continue;
      const beat = w.pace === 'run' ? 1.1 : 3.1, t = (this.clock + w.dice * 40) % beat;
      if (t > 0.45 || Math.random() > 14 * dt) continue; // breathing out
      const s = Math.sin(w.yaw), k = -Math.cos(w.yaw);
      this.puff(w.x + s * 0.15, w.y + 1.56, w.z + k * 0.15, s * (w.speed * 0.8 + 0.9), -0.12, k * (w.speed * 0.8 + 0.9), 1.0 + Math.random() * 0.6, 0.035, 0.24, 0.26);
    }
    if (this.next === before) return;
    for (const name of ['born', 'move', 'look']) this.mesh.geometry.attributes[name].needsUpdate = true;
  }

  /** The car was put somewhere else. */
  clear(): void {
    this.born.fill(-1e3);
    this.mesh.geometry.attributes.born.needsUpdate = true;
  }
}
