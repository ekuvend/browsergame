import * as THREE from 'three';

const CELL = 0.125;
const CARVE = 200; // units per metre
const PILE = 200;

/** Ruts and ploughed-up snow around the car.
 *
 *  A square window of cells that wraps around as the car moves, so nothing is
 *  copied when it does. R = snow pressed or pushed away, G = snow piled up.
 *  Snow far behind the car heals, which keeps memory and cost fixed. */
export class SnowField {
  readonly texture: THREE.DataTexture;
  readonly size: number;
  private data: Uint8Array;
  private ox = NaN;
  private oz = NaN;

  constructor(size: number) {
    this.size = size;
    this.data = new Uint8Array(size * size * 4);
    const t = new THREE.DataTexture(this.data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.texture = t;
  }

  /** Metres covered by the window. */
  get span(): number {
    return this.size * CELL;
  }

  /** Keeps the window around a point. Cells that enter it are wiped. */
  follow(x: number, z: number): void {
    const n = this.size, step = 32;
    const ox = Math.round(x / CELL / step) * step - n / 2, oz = Math.round(z / CELL / step) * step - n / 2;
    if (ox === this.ox && oz === this.oz) return;
    if (Number.isNaN(this.ox) || Math.abs(ox - this.ox) >= n || Math.abs(oz - this.oz) >= n) this.wipe(0, 0, n, n);
    else {
      const dx = ox - this.ox, dz = oz - this.oz;
      if (dx) this.wipe(dx > 0 ? this.ox : ox + n, 0, Math.abs(dx), n);
      if (dz) this.wipe(0, dz > 0 ? this.oz : oz + n, n, Math.abs(dz));
    }
    this.ox = ox;
    this.oz = oz;
  }

  private wipe(x: number, z: number, w: number, h: number): void {
    const n = this.size;
    for (let j = 0; j < h; j++) {
      const row = (z + j) & (n - 1);
      let lo = n, hi = -1;
      for (let i = 0; i < w; i++) {
        const c = (x + i) & (n - 1), o = (row * n + c) * 4;
        if (!this.data[o] && !this.data[o + 1]) continue;
        this.data[o] = this.data[o + 1] = 0;
        lo = Math.min(lo, c);
        hi = Math.max(hi, c);
      }
      if (hi >= 0) this.touch(row, lo, hi);
    }
  }

  private touch(row: number, c0: number, c1: number): void {
    this.texture.addUpdateRange((row * this.size + c0) * 4, (c1 - c0 + 1) * 4);
    this.texture.needsUpdate = true;
  }

  private inside(i: number, j: number): boolean {
    return i >= this.ox && j >= this.oz && i < this.ox + this.size && j < this.oz + this.size;
  }

  /** Snow added (or taken away, negative) at a point, metres. */
  change(x: number, z: number): number {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), n = this.size - 1;
    if (!this.inside(i, j)) return 0;
    const o = ((j & n) * this.size + (i & n)) * 4;
    return this.data[o + 1] / PILE - this.data[o] / CARVE;
  }

  /** Presses a round dent of the given depth, with a soft rim. */
  press(x: number, z: number, radius: number, depth: number): void {
    this.stamp(x, z, radius, 0, Math.min(255, depth * CARVE), true);
  }

  /** Heaps snow up, never higher than `top`. */
  heap(x: number, z: number, radius: number, amount: number, top: number): void {
    this.stamp(x, z, radius, 1, amount * PILE, false, top * PILE);
  }

  private stamp(x: number, z: number, radius: number, channel: number, value: number, max: boolean, limit = 255): void {
    if (value < 1) return;
    const n = this.size - 1, r = radius + CELL;
    const i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL);
    for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
      if (!this.inside(i0, j) || !this.inside(i1, j)) continue;
      let lo = 1e9, hi = -1;
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z);
        const k = Math.min(1, Math.max(0, (radius + CELL * 0.5 - d) / CELL));
        if (k <= 0) continue;
        const c = i & n, o = ((j & n) * this.size + c) * 4 + channel, old = this.data[o];
        // Pressing a pile flattens it first.
        if (channel === 0) this.data[o + 1] = Math.min(this.data[o + 1], 255 * (1 - k));
        const next = max ? Math.max(old, value * k) : Math.max(old, Math.min(limit, old + value * k));
        if (next === old) continue;
        this.data[o] = next;
        lo = Math.min(lo, c);
        hi = Math.max(hi, c);
      }
      if (hi < 0) continue;
      if (hi - lo > radius * 4 / CELL + 4) { // the stamp wraps around the seam
        this.touch(j & n, 0, this.size - 1);
      } else this.touch(j & n, lo, hi);
    }
  }
}

/** GLSL twin of change(). `uSnow` = the texture, `uSnowAt` = car x, z, 1 / span. */
export const SNOW_FIELD_GLSL = /* glsl */ `
  uniform sampler2D uSnow; uniform vec3 uSnowAt;
  vec2 snowChange(vec2 p) {
    vec2 a = abs(p - uSnowAt.xy) * uSnowAt.z;
    if (max(a.x, a.y) > 0.46) return vec2(0.0);
    return textureLod(uSnow, p * uSnowAt.z, 0.0).rg * vec2(${(255 / CARVE).toFixed(4)}, ${(255 / PILE).toFixed(4)});
  }`;
