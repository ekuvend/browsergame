import * as THREE from 'three';
import { SKY_GLSL, skyUniforms } from '../render/atmosphere';
import { NIGHT_GLSL, type NightLights } from '../render/NightLights';

/** Most drops and flakes on the glass at once. */
const MOST = 720;
/** Side of a bucket for finding neighbours, m. */
const NEAR = 0.011;

/** The last finished picture. Drops show it upside down, as real ones do. */
export const behind = { tBehind: { value: null as THREE.Texture | null }, uBehindOn: { value: 0 } };

/** A windscreen: z = f(x, y) in the model frame, see `screenZ`. `wide` is half the width at the bottom and top. */
export interface Pane { fit: number[]; bottom: number; top: number; wide: number[] }

/** How a pane is reached from glass metres (x across, s up the glass) of the pane the numbers live on. */
export function paneUniforms(own: Pane, pane: Pane, slope: number): Record<string, THREE.IUniform> {
  const [a, b, c, d, e] = pane.fit;
  return {
    uFit: { value: new THREE.Vector4(a, b, c, d) }, uFitE: { value: e },
    uPane: { value: new THREE.Vector4(pane.bottom, (pane.top - pane.bottom) / (own.top - own.bottom) / slope, (pane.wide[0] + pane.wide[1]) / (own.wide[0] + own.wide[1]), 0) },
  };
}

export const PANE_GLSL = /* glsl */ `
  uniform vec4 uFit; uniform float uFitE; uniform vec4 uPane;
  vec3 onPane(vec2 g, float out_) {
    float x = g.x * uPane.z, y = uPane.x + g.y * uPane.y, zy = uFit.y + 2.0 * uFit.z * y + uFitE * x * x;
    return vec3(x, y, uFit.x + uFit.y * y + uFit.z * y * y + uFit.w * x * x + uFitE * x * x * y) + normalize(vec3(2.0 * x * (uFit.w + uFitE * y), zy, -1.0)) * out_;
  }`;

/**
 * Flakes that hit the warm windscreen one by one: each lies white for a
 * moment, melts into a drop, and the drops sit, merge and run. Gravity pulls
 * them down the glass, the wind of the drive pushes them up.
 */
export class Drops {
  /** Number alive; the arrays below are dense up to here. */
  count = 0;
  /** Across and up the glass, m. */
  readonly x = new Float32Array(MOST);
  readonly s = new Float32Array(MOST);
  /** Radius as water, mm. */
  readonly r = new Float32Array(MOST);
  /** 0 a flake .. 1 water. */
  readonly melt = new Float32Array(MOST);
  private rate = new Float32Array(MOST);
  private vx = new Float32Array(MOST);
  private vs = new Float32Array(MOST);
  private seed = new Float32Array(MOST);
  private trail = new Float32Array(MOST);
  private debt = 0;
  private geometry = new THREE.InstancedBufferGeometry();
  private at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private go = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
  private buckets = new Map<number, number[]>();

  constructor(private wide: number, private high: number, private random: () => number = Math.random) {
    const g = this.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.at.setUsage(THREE.DynamicDrawUsage);
    this.go.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAt', this.at);
    g.setAttribute('aGo', this.go);
    g.instanceCount = 0;
  }

  /** Share of the glass under water and flakes. */
  get cover(): number {
    let a = 0;
    for (let i = 0; i < this.count; i++) a += this.r[i] ** 2;
    return (a * Math.PI * 1e-6) / (this.wide * 2 * this.high);
  }

  clear(): void {
    this.count = this.debt = 0;
    this.geometry.instanceCount = 0;
  }

  /** A flake (melted 0) or water (1) of radius `r` mm. */
  add(x: number, s: number, r: number, melted: number): void {
    const i = this.count < MOST ? this.count++ : Math.floor(this.random() * MOST);
    this.x[i] = x;
    this.s[i] = s;
    this.r[i] = r;
    this.melt[i] = melted;
    this.rate[i] = 1 / (0.45 + 0.35 * r * (0.6 + this.random()));
    this.vx[i] = this.vs[i] = this.trail[i] = 0;
    this.seed[i] = this.random();
  }

  private drop(i: number): void {
    const l = --this.count;
    for (const a of [this.x, this.s, this.r, this.melt, this.rate, this.vx, this.vs, this.seed, this.trail]) a[i] = a[l];
  }

  /** Takes away what a blade has passed. */
  wipe(under: (x: number, s: number) => boolean): void {
    for (let i = this.count - 1; i >= 0; i--) if (under(this.x[i], this.s[i])) this.drop(i);
  }

  /** `hits` flakes per second, speed of the air over the glass, m/s, and how the car leans the water sideways, m/s2. */
  update(dt: number, hits: number, air: number, aside: number): void {
    if (dt <= 0) return;
    const rnd = this.random;
    for (this.debt += hits * dt; this.debt >= 1; this.debt--) this.add((rnd() * 2 - 1) * this.wide, rnd() * this.high, 1.6 + 2.3 * rnd() ** 1.4, 0);

    const key = (x: number, s: number) => Math.floor(x / NEAR + 200) * 512 + Math.floor(s / NEAR + 8);
    this.buckets.clear();
    for (let i = 0; i < this.count; i++) {
      const k = key(this.x[i], this.s[i]), b = this.buckets.get(k);
      if (b) b.push(i);
      else this.buckets.set(k, [i]);
    }
    const gone: number[] = [], n = this.count, wind = 0.0013 * air * Math.abs(air);
    for (let i = 0; i < n; i++) {
      if (this.r[i] <= 0) continue;
      this.melt[i] = Math.min(1, this.melt[i] + this.rate[i] * dt);
      if (this.melt[i] < 1) continue;
      const r = (this.r[i] -= dt * (this.r[i] < 0.9 ? 0.05 : 0.014));
      if (r < 0.3) {
        gone.push(i);
        continue;
      }
      // Weight grows with r^3, wind with r^2, what holds the drop with r.
      const fs = -0.075 * r * r + wind * r, fx = wind * r * this.x[i] * 1.1 + 0.014 * aside * r * r, f = Math.hypot(fs, fx), moving = this.vs[i] !== 0 || this.vx[i] !== 0;
      if (f < (moving ? 0.62 : 1)) {
        this.vx[i] = this.vs[i] = 0;
      } else {
        // It runs in jerks: the glass is not equally clean everywhere.
        const jerk = 0.35 + 1.1 * Math.abs(Math.sin(this.s[i] * 190 + this.seed[i] * 40)), v = Math.min(0.5, (f - 0.5) * 0.05) * jerk, k = Math.min(1, dt * 9);
        this.vx[i] += ((fx / f) * v + Math.sin(this.s[i] * 260 + this.seed[i] * 90) * v * 0.25 - this.vx[i]) * k;
        this.vs[i] += ((fs / f) * v - this.vs[i]) * k;
        this.x[i] += this.vx[i] * dt;
        this.s[i] += this.vs[i] * dt;
        this.trail[i] += Math.hypot(this.vx[i], this.vs[i]) * dt;
        if (this.trail[i] > 0.007 + 0.006 * this.seed[i] && this.count < MOST - 40) {
          // What stays behind: a string of small beads.
          this.trail[i] = 0;
          const bead = 0.35 + 0.4 * rnd();
          this.add(this.x[i] - Math.sign(this.vx[i]) * 0.001, this.s[i] - Math.sign(this.vs[i]) * r * 0.0013, bead, 1);
          this.r[i] = Math.cbrt(Math.max(0.03, r ** 3 - bead ** 3));
        }
      }
      if (Math.abs(this.x[i]) > this.wide + 0.01 || this.s[i] < -0.01 || this.s[i] > this.high + 0.01) {
        gone.push(i);
        continue;
      }
      // Drops that touch become one.
      const cx = Math.floor(this.x[i] / NEAR + 200), cs = Math.floor(this.s[i] / NEAR + 8);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of this.buckets.get((cx + a) * 512 + cs + b) ?? []) {
        if (j === i || this.r[j] <= 0 || this.r[i] <= 0 || this.r[j] > this.r[i]) continue;
        if (Math.hypot(this.x[i] - this.x[j], this.s[i] - this.s[j]) > (this.r[i] + this.r[j]) * 0.00085) continue;
        const A = this.r[i] ** 3, B = this.r[j] ** 3;
        this.x[i] = (this.x[i] * A + this.x[j] * B) / (A + B);
        this.s[i] = (this.s[i] * A + this.s[j] * B) / (A + B);
        this.r[i] = Math.min(6, Math.cbrt(A + B));
        this.r[j] = 0;
        gone.push(j);
      }
    }
    for (const i of gone.sort((a, b) => b - a)) this.drop(i);
  }

  /** Hands the drops to the graphics card. */
  show(): void {
    for (let i = 0; i < this.count; i++) {
      // A flake is wider than the water in it.
      this.at.setXYZW(i, this.x[i], this.s[i], this.r[i] * 0.001 * (1 + 1.3 * (1 - this.melt[i])), this.melt[i]);
      const v = Math.hypot(this.vx[i], this.vs[i]);
      this.go.setXYZ(i, v > 1e-4 ? this.vx[i] / v : 0, v > 1e-4 ? this.vs[i] / v : 1, this.seed[i]);
    }
    for (const a of [this.at, this.go]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.geometry.instanceCount = this.count;
  }

  /** The drops as seen on one pane. From outside they mirror the sky over a dark cabin. */
  mesh(pane: Record<string, THREE.IUniform>, night: NightLights, outside: boolean): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, defines: outside ? { OUTSIDE: 1 } : {}, uniforms: { ...skyUniforms, ...night.uniforms, ...behind, ...pane },
      vertexShader: /* glsl */ `attribute vec4 aAt; attribute vec3 aGo; varying vec2 q; varying vec3 w; flat varying vec3 mid; flat varying vec3 how; flat varying vec2 pr; ${PANE_GLSL}
        void main() {
          vec2 up = aGo.xy, side = vec2(up.y, -up.x); q = position.xy;
          // Water hangs: a little longer than wide.
          vec2 g = aAt.xy + (side * q.x + up * q.y * (1.0 + 0.22 * aAt.w)) * aAt.z * 1.25;
          vec4 p = modelMatrix * vec4(onPane(g, 0.0035), 1.0), c = projectionMatrix * viewMatrix * modelMatrix * vec4(onPane(aAt.xy, 0.0035), 1.0);
          w = p.xyz; how = vec3(aAt.w, aGo.z, 0.0);
          gl_Position = projectionMatrix * viewMatrix * p;
          mid = vec3(c.xy / c.w * 0.5 + 0.5, c.w);
          pr = aAt.z * 1.25 * 0.5 * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) / max(c.w, 0.05);
        }`,
      fragmentShader: /* glsl */ `varying vec2 q; varying vec3 w; flat varying vec3 mid; flat varying vec3 how; flat varying vec2 pr;
        uniform sampler2D tBehind; uniform float uBehindOn; ${SKY_GLSL} ${NIGHT_GLSL}
        void main() {
          float melt = how.x, a = atan(q.y, q.x), d = length(q) * 1.25;
          // Six worn arms that round off as they melt.
          float arms = 0.66 + 0.24 * cos(a * 6.0 + how.y * 40.0) + 0.10 * sin(a * 11.0 + how.y * 90.0);
          float rim = mix(arms, 1.0 + 0.07 * sin(a * 2.0 + how.y * 30.0) + 0.05 * sin(a * 3.0 + how.y * 70.0), smoothstep(0.25, 0.9, melt));
          float e = d / rim, px = max(fwidth(e), 0.02), cover = 1.0 - smoothstep(1.0 - px, 1.0 + px * 0.3, e);
          if (cover < 0.01) discard;
          vec3 air = (mix(uHorizon, uZenith, 0.35) + uTown * 1.2), lamp = nightLight(w, vec3(0.0, 1.0, 0.0));
          // A lens: the street stands on its head in it.
          vec2 in_ = (gl_FragCoord.xy / vec2(textureSize(tBehind, 0)) - mid.xy) / max(pr, vec2(1e-4));
          float bend = min(e, 1.0); bend = bend * bend * 0.6 + 0.4;
          vec3 seen;
          if (uBehindOn > 0.5) seen = textureLod(tBehind, clamp(mid.xy + vec2(0.0, 0.05) - in_ * bend * vec2(0.17, 0.26), 0.01, 0.99), 0.0).rgb;
          else seen = mix(air * 1.1, air * 0.55, smoothstep(-0.3, 0.3, q.y));
          #ifdef OUTSIDE
          seen = mix(seen, air * 0.75, 0.25 + 0.45 * smoothstep(-0.1, 0.8, q.y));
          #endif
          float dark = smoothstep(0.55, 1.0, e);
          // Too small to show a picture or a glint.
          float small = smoothstep(0.0012, 0.0045, pr.y);
          vec3 water = seen * (1.0 - 0.62 * dark);
          // The sky stands at the foot of the drop, a small glint at its head.
          water += air * 0.55 * smoothstep(0.5, 0.9, e) * smoothstep(0.1, -0.9, q.y) + min(uSunCol * 0.5 + lamp * 0.3 + air * 0.6, vec3(1.6)) * smoothstep(0.30, 0.10, length(q - vec2(-0.22, 0.36))) * small;
          vec3 white = (air * 0.80 + uSunCol * 0.10 + lamp * 0.30);
          float ice = 1.0 - smoothstep(0.35, 0.95, melt + 0.25 * (1.0 - e));
          gl_FragColor = vec4(mix(water, white, ice), cover * mix(0.92, 0.90, ice) * mix(0.5, 1.0, small));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    mesh.renderOrder = 8;
    mesh.frustumCulled = false;
    return mesh;
  }
}
