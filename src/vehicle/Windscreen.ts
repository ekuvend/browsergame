import * as THREE from 'three';
import { SKY_GLSL, skyUniforms } from '../render/atmosphere';
import { NIGHT_GLSL, type NightLights } from '../render/NightLights';
import { Drops, paneUniforms, type Pane } from './Drops';
import type { VehicleSpec } from './VehicleSpec';
import { NOISE_GLSL } from './Wear';

const W = 128, H = 64, SPAN = 1.36, RISE = 0.70;
/** Pivot and reach of both wipers on the glass, m: x, up the glass, inner and outer end of the blade. */
const WIPERS = [{ x: 0.02, s: -0.012, from: 0.07, to: 0.62 }, { x: 0.56, s: -0.012, from: 0.05, to: 0.575 }];
/** Blade angle at rest and at the turn, rad. */
const REST = 3.1, TURN = 1.5;

export const WIPE_MODES = ['Wipers by themselves', 'Wipers fast', 'Wipers off'] as const;

/** Shape of the glass in the model frame. */
export function screenZ(fit: number[], x: number, y: number): number {
  return fit[0] + fit[1] * y + fit[2] * y * y + fit[3] * x * x + fit[4] * x * x * y;
}

/**
 * Snow on the windscreen and the two blades that clear it. The glass is a
 * small grid of cells holding dry snow and slush that was thrown there; it stays
 * where it fell until it melts or a blade takes it along. Falling flakes are
 * followed one by one, see Drops.
 */
export class Windscreen {
  /** Seen from the seat. */
  readonly glass = new THREE.Group();
  /** The same from outside, on the glass of a downloaded car. Empty until `mirrorOn`. */
  readonly outer = new THREE.Group();
  readonly blades: THREE.Mesh;
  readonly drops: Drops;
  mode = 0;
  private cells = new Float32Array(W * H * 2);
  private bytes = new Uint8Array(W * H * 2);
  private map = new THREE.DataTexture(this.bytes, W, H, THREE.RGFormat, THREE.UnsignedByteType);
  /** Per cell: angle to each pivot, NaN where no blade reaches; how readily snow sticks. */
  private angle = WIPERS.map(() => new Float32Array(W * H).fill(NaN));
  private grip = new Float32Array(W * H);
  private phase = 0;
  private running = false;
  private rest = 0;
  private slope: number;
  private look: THREE.ShaderMaterial;
  private second: { mesh: THREE.Mesh; pane: Pane } | null = null;

  constructor(private spec: VehicleSpec, private night: NightLights, private blade: THREE.Material) {
    const { fit, bottom, top, wide } = spec.screen, mid = (bottom + top) / 2;
    this.slope = Math.hypot(1, fit[1] + 2 * fit[2] * mid);
    this.drops = new Drops((wide[0] + wide[1]) / 2, (top - bottom) * this.slope);
    for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k++) {
      const x = ((i + 0.5) / W - 0.5) * SPAN, s = ((j + 0.5) / H) * RISE;
      this.grip[k] = 0.55 + 0.9 * Math.random();
      WIPERS.forEach((w, n) => {
        const r = Math.hypot(x - w.x, s - w.s);
        if (r > w.from && r < w.to) this.angle[n][k] = Math.atan2(s - w.s, x - w.x);
      });
    }
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;

    this.look = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { ...skyUniforms, ...night.uniforms, tCells: { value: this.map } },
      vertexShader: 'attribute vec2 at; varying vec2 g; varying vec3 w; void main() { g = at; vec4 p = modelMatrix * vec4(position, 1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `varying vec2 g; varying vec3 w; uniform sampler2D tCells; ${SKY_GLSL} ${NIGHT_GLSL} ${NOISE_GLSL}
        // Flakes one by one: each cell of a fine grid holds at most one.
        float flakes(vec2 p, float amount) {
          vec2 i = floor(p), f = fract(p) - 0.5; float h = gh(vec3(i, 1.0)), k = gh(vec3(i, 2.0));
          vec2 o = (vec2(k, gh(vec3(i, 3.0))) - 0.5) * 0.5;
          float r = 0.16 + 0.26 * k, a = atan(f.y - o.y, f.x - o.x);
          return step(h, amount) * smoothstep(r, r * 0.55, length(f - o) * (1.0 + 0.22 * sin(a * 5.0 + h * 40.0)));
        }
        void main() {
          vec2 c = texture2D(tCells, vec2(g.x / ${SPAN.toFixed(3)} + 0.5, g.y / ${RISE.toFixed(3)})).rg;
          float big = gn(vec3(g * 38.0, 0.0)), fine = gn(vec3(g * 170.0, 4.0));
          float loose = max(flakes(g * 95.0, c.r * 0.9), flakes(g * 170.0 + 31.0, c.r * 1.2));
          float cake = smoothstep(0.50, 0.72, c.r + (big - 0.5) * 0.6 + (fine - 0.5) * 0.35) * step(0.04, c.r);
          // Slush runs: long along the fall line, clear holes in between.
          float run = gn(vec3(g.x * 85.0, g.y * 16.0, 9.0)), slush = smoothstep(0.40, 0.85, c.g + (run - 0.5) * 0.55 + (big - 0.5) * 0.4) * step(0.03, c.g);
          float drop = flakes(g * vec2(120.0, 100.0) + 7.0, c.g * 1.3) * (1.0 - slush);
          float a = max(max(loose * 0.85, cake * 0.96), max(slush * (0.45 + 0.4 * fine), drop * 0.28));
          if (a < 0.01) discard;
          vec3 light = (mix(uHorizon, uZenith, 0.35) + uTown * 1.2) * 0.78 + uSunCol * 0.10;
          light += nightLight(w, vec3(0.0, 1.0, 0.0)) * 0.30;
          gl_FragColor = vec4(light * mix(vec3(0.62, 0.64, 0.67), vec3(0.98), max(cake, loose)) * (0.8 + 0.3 * fine), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.glass.add(this.sheet(spec.screen), this.drops.mesh(paneUniforms(spec.screen, spec.screen, this.slope), night, false));
    this.blades = this.bars();
    this.pose(REST);
  }

  /** Shows snow, drops and blades on another windscreen too. */
  mirrorOn(pane: Pane): void {
    this.second = { mesh: this.bars(), pane };
    this.outer.clear();
    this.outer.add(this.sheet(pane), this.drops.mesh(paneUniforms(this.spec.screen, pane, this.slope), this.night, true), this.second.mesh);
    this.pose(REST);
  }

  private bars(): THREE.Mesh {
    const n = WIPERS.length * (12 + 1) * 24, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    const mesh = new THREE.Mesh(g, this.blade);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** The glass as a surface for thrown snow. `at` is always in metres on our own glass. */
  private sheet({ fit, bottom, top, wide }: Pane): THREE.Mesh {
    const own = this.spec.screen, NX = 24, NY = 12, p: number[] = [], q: number[] = [], index: number[] = [];
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const t = j / NY, u = (i / NX) * 2 - 1, x = u * (wide[0] + (wide[1] - wide[0]) * t), y = bottom + (top - bottom) * t;
      p.push(x, y + 0.002, screenZ(fit, x, y) - 0.001);
      q.push(u * (own.wide[0] + (own.wide[1] - own.wide[0]) * t), (own.top - own.bottom) * t * this.slope);
      if (i < NX && j < NY) {
        const a = j * (NX + 1) + i;
        index.push(a, a + 1, a + NX + 1, a + 1, a + NX + 2, a + NX + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('at', new THREE.Float32BufferAttribute(q, 2));
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, this.look);
    mesh.renderOrder = 7;
    mesh.frustumCulled = false;
    return mesh;
  }

  clear(): void {
    this.cells.fill(0);
    this.drops.clear();
  }

  /** A lump hits the glass at model x, y. */
  splat(x: number, y: number, size: number): void {
    const s = (y - this.spec.screen.bottom) * this.slope;
    for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k++) {
      const dx = ((i + 0.5) / W - 0.5) * SPAN - x, dy = ((j + 0.5) / H) * RISE - s, d = Math.hypot(dx, dy * (dy > 0 ? 0.6 : 1)) / size;
      if (d > 1.6) continue;
      // A star: a full middle and torn edges.
      const a = Math.atan2(dy, dx), edge = 1 + 0.35 * Math.sin(a * 5 + x * 90) + 0.25 * Math.sin(a * 9 + s * 70), hit = Math.max(0, 1 - d / edge);
      this.cells[k * 2] = Math.min(1, this.cells[k * 2] + hit * 1.3);
      this.cells[k * 2 + 1] = Math.min(1, this.cells[k * 2 + 1] + hit * 0.7);
    }
  }

  /** `flakes`, `slush`: how fast thrown snow lands, share of the glass per second. `fall`: falling flakes per second,
   *  `air`: speed of the air over the glass, `aside`: how the car leans the water, m/s2. */
  update(dt: number, flakes: number, slush: number, visible: boolean, fall = 0, air = 0, aside = 0): void {
    const c = this.cells, dry = Math.exp(-dt * 0.035), wet = Math.exp(-dt * 0.05);
    let sum = 0;
    for (let k = 0; k < W * H; k++) {
      const land = this.grip[k] * dt, a = c[k * 2], b = c[k * 2 + 1];
      // Warm glass turns flakes to water from below.
      const melt = a * dt * 0.05;
      c[k * 2] = Math.min(1, a * dry - melt + flakes * land);
      c[k * 2 + 1] = Math.min(1, b * wet + melt * 0.6 + slush * land);
      sum += c[k * 2] + c[k * 2 + 1] * 0.7;
    }
    // Slush lets go of its water.
    for (let n = Math.floor(dt * 240 + Math.random()); n > 0; n--) {
      const i = Math.floor(Math.random() * W), j = Math.floor(Math.random() * H), k = j * W + i, b = c[k * 2 + 1];
      if (Math.random() > b * 1.5 || b < 0.05) continue;
      this.drops.add(((i + Math.random()) / W - 0.5) * SPAN, ((j + Math.random()) / H) * RISE, 0.6 + 1.4 * b * Math.random(), 1);
      c[k * 2 + 1] = b * 0.7;
    }
    this.drops.update(dt, fall, air, aside);
    this.rest += dt;
    const need = sum / (W * H) + this.drops.cover * 11;
    if (!this.running && dt > 0 && (this.mode === 1 || (this.mode === 0 && need > 0.10 && this.rest > (need > 0.22 ? 0 : 2.5)))) this.running = true;
    if (this.running) {
      const before = this.phase, hurry = this.mode === 1 || need > 0.3 ? 1.55 : 1;
      this.phase += dt * 4.6 * hurry;
      const a = this.at(before), b = this.at(this.phase);
      if (this.phase >= Math.PI * 2) {
        this.phase = 0;
        this.running = false;
        this.rest = 0;
      }
      const lo = Math.min(a, b) - 0.03, hi = Math.max(a, b) + 0.03;
      for (const angle of this.angle) for (let k = 0; k < W * H; k++) {
        if (!(angle[k] > lo && angle[k] < hi)) continue;
        // Old rubber leaves a thin film.
        c[k * 2] *= 0.03;
        c[k * 2 + 1] = c[k * 2 + 1] * 0.12 + 0.012 * this.grip[k];
      }
      this.drops.wipe((x, s) => WIPERS.some((w) => {
        const r = Math.hypot(x - w.x, s - w.s), t = Math.atan2(s - w.s, x - w.x);
        return r > w.from && r < w.to && t > lo && t < hi;
      }));
      this.pose(this.at(this.phase));
    }
    if (!visible) return;
    this.drops.show();
    for (let k = 0; k < c.length; k++) this.bytes[k] = c[k] * 255;
    this.map.needsUpdate = true;
  }

  private at(phase: number): number {
    return REST + ((TURN - REST) * (1 - Math.cos(phase))) / 2;
  }

  /** Lays both blades and arms on the curved glass. */
  private pose(angle: number): void {
    this.lay(this.blades, this.spec.screen, angle);
    if (this.second) this.lay(this.second.mesh, this.second.pane, angle);
  }

  private lay(mesh: THREE.Mesh, screen: Pane, angle: number): void {
    const own = this.spec.screen, wide = (screen.wide[0] + screen.wide[1]) / (own.wide[0] + own.wide[1]), high = (screen.top - screen.bottom) / (own.top - own.bottom) / this.slope;
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute, nor = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const up = new THREE.Vector3(0, Math.sqrt(1 - 1 / this.slope ** 2), -1 / this.slope), point = new THREE.Vector3();
    const c = Math.cos(angle), s = Math.sin(angle);
    let k = 0;
    const put = (w: (typeof WIPERS)[number], r: number, side: number, out: number) => {
      const x = (w.x + c * r - s * side) * wide, y = screen.bottom + (w.s + s * r + c * side) * high;
      point.set(x, y, screenZ(screen.fit, x, y)).addScaledVector(up, out);
      pos.setXYZ(k, point.x, point.y, point.z);
      nor.setXYZ(k++, up.x, up.y, up.z);
    };
    /** Bar from r0 to r1: four long faces. */
    const bar = (w: (typeof WIPERS)[number], r0: number, r1: number, half: number, low: number, high: number) => {
      const ring: [number, number][] = [[-half, low], [half, low], [half * 0.6, high], [-half * 0.6, high]];
      for (let f = 0; f < 4; f++) {
        const [a, b] = [ring[f], ring[(f + 1) % 4]];
        for (const [r, e] of [[r0, a], [r0, b], [r1, a], [r1, a], [r0, b], [r1, b]] as [number, [number, number]][]) put(w, r, e[0], e[1]);
      }
    };
    for (const w of WIPERS) {
      for (let i = 0; i < 12; i++) bar(w, w.from + ((w.to - w.from) * i) / 12, w.from + ((w.to - w.from) * (i + 1)) / 12, 0.0055, 0.001, 0.014);
      bar(w, -0.01, (w.from + w.to) / 2, 0.008, 0.014, 0.022);
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
}
