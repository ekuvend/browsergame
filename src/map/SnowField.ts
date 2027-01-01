import * as THREE from 'three';
import { PACKED_SHARE } from './relief';

export const CELL = 0.125;
const AREA = CELL * CELL;
/** Cells per side of a tile that slumps as one. */
const TILE = 16;
/** Tiles that may slump in one step; the rest wait for their turn. */
const BUSY = 56;

/** Untouched ground at a point. */
export interface SnowBase {
  /** Height of the 4 m grid, m. */
  ground: number;
  /** What lies under the snow, metres above that grid (below it on grass). */
  floor: number;
  /** Depth of the snow nobody touched, m. */
  depth: number;
}

/** False where no map is loaded yet. */
export type SnowSource = (x: number, z: number, out: SnowBase) => boolean;

/** A box that pushes through the snow. Axes are unit vectors in world space. */
export interface Blade {
  x: number; y: number; z: number;
  right: THREE.Vector3; forward: THREE.Vector3;
  halfWidth: number; halfLength: number;
  /** Speed of the middle, m/s, and turn rate about the vertical, rad/s. */
  vx: number; vz: number; turn: number;
}

/** What one push did. Volumes in m3 of snow as it lay. */
export interface Push {
  /** Snow shoved aside for the first time, and snow that was already loose. */
  fresh: number; churned: number;
  /** Mass moved, as m3 of untouched snow. */
  mass: number;
  /** Middle of the moved snow. */
  x: number; y: number; z: number;
  /** Snow squeezed under the floor: area that carries, and its middle. */
  belly: number; bx: number; bz: number;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Steady dice per cell, so heaps are lumpy and not cones. */
const dice = (i: number, j: number) => {
  const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

/**
 * Snow around the car as a soft body.
 *
 * Every cell holds a column of snow: how high it stands and how much snow is in
 * it. Pressing a column makes it lower and denser, pushing moves it to another
 * cell, and a side that is too steep slides down. Nothing of this makes or
 * loses snow. The cells form a square window that wraps around as the car
 * moves, so nothing is copied. What lies far behind the car heals.
 */
export class SnowField {
  readonly texture: THREE.DataTexture;
  readonly size: number;
  /** R height change, G how packed, B how churned, A unused. */
  private px: Uint16Array;
  private known: Uint8Array;
  private ground: Float32Array;
  private floor: Float32Array;
  private full: Float32Array;
  private depth: Float32Array;
  /** Height the same snow would have if it were fresh. */
  private stuff: Float32Array;
  private churn: Float32Array;
  private ox = NaN;
  private oz = NaN;
  private lo: Int32Array;
  private hi: Int32Array;
  private stale = false;
  /** Tiles that still slide, as world tile numbers. */
  private busy: [number, number][] = [];
  private listed: Uint8Array;
  private turn = 0;
  private base: SnowBase = { ground: 0, floor: 0, depth: 0 };
  private seed = 1;
  readonly pushed: Push = { fresh: 0, churned: 0, mass: 0, x: 0, y: 0, z: 0, belly: 0, bx: 0, bz: 0 };

  constructor(size: number, private source: SnowSource) {
    const n = (this.size = size), all = n * n;
    this.px = new Uint16Array(all * 4);
    this.known = new Uint8Array(all);
    [this.ground, this.floor, this.full, this.depth, this.stuff, this.churn] = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(all)) as Float32Array[] as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
    this.lo = new Int32Array(n).fill(n);
    this.hi = new Int32Array(n).fill(-1);
    this.listed = new Uint8Array((n / TILE) ** 2);
    const t = new THREE.DataTexture(this.px, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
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
      for (let i = 0; i < w; i++) {
        const c = (x + i) & (n - 1), k = row * n + c;
        if (!this.known[k]) continue;
        this.known[k] = 0;
        if (this.px[k * 4] || this.px[k * 4 + 1] || this.px[k * 4 + 2]) {
          this.px[k * 4] = this.px[k * 4 + 1] = this.px[k * 4 + 2] = 0;
          this.mark(row, c);
        }
      }
    }
  }

  private mark(row: number, c: number): void {
    if (c < this.lo[row]) this.lo[row] = c;
    if (c > this.hi[row]) this.hi[row] = c;
    this.stale = true;
  }

  /** Hands the changes of this frame to the graphics card. */
  flush(): void {
    if (!this.stale) return;
    this.stale = false;
    const n = this.size;
    for (let r = 0; r < n; r++) {
      if (this.hi[r] < 0) continue;
      this.texture.addUpdateRange((r * n + this.lo[r]) * 4, (this.hi[r] - this.lo[r] + 1) * 4);
      this.lo[r] = n;
      this.hi[r] = -1;
    }
    this.texture.needsUpdate = true;
  }

  private inside(i: number, j: number): boolean {
    return i >= this.ox && j >= this.oz && i < this.ox + this.size && j < this.oz + this.size;
  }

  /** Index of a cell, filled from the map when first asked for; -1 = no such cell. */
  private cell(i: number, j: number): number {
    if (!this.inside(i, j)) return -1;
    const n = this.size - 1, k = (j & n) * this.size + (i & n);
    if (!this.known[k]) {
      const b = this.base;
      if (!this.source((i + 0.5) * CELL, (j + 0.5) * CELL, b)) return -1;
      this.known[k] = 1;
      this.ground[k] = b.ground;
      this.floor[k] = b.floor;
      this.full[k] = this.depth[k] = this.stuff[k] = b.depth;
      this.churn[k] = 0;
    }
    return k;
  }

  /** Writes a cell to the picture and lets its surroundings slide. */
  private changed(i: number, j: number, k: number): void {
    const o = k * 4, d = this.depth[k], half = THREE.DataUtils.toHalfFloat;
    this.px[o] = half(d - this.full[k]);
    this.px[o + 1] = half(this.packing(k) * clamp01(d * 200));
    this.px[o + 2] = half(this.churn[k] * clamp01(d * 60));
    this.mark(j & (this.size - 1), i & (this.size - 1));
  }

  private wake(i: number, j: number): void {
    const a = Math.floor(i / TILE), b = Math.floor(j / TILE), m = this.size / TILE - 1, k = (b & m) * (m + 1) + (a & m);
    if (this.listed[k]) return;
    this.listed[k] = 1;
    this.busy.push([a, b]);
  }

  /** 0 fresh .. 1 as hard as a tyre makes it. */
  private packing(k: number): number {
    const d = this.depth[k];
    return d < 1e-4 ? 0 : clamp01((this.stuff[k] / d - 1) / (1 / PACKED_SHARE - 1));
  }

  private take(k: number, height: number): number {
    const d = this.depth[k], f = d > 1e-6 ? Math.min(1, height / d) : 0, s = this.stuff[k] * f;
    this.depth[k] = d - d * f;
    this.stuff[k] -= s;
    return s;
  }

  /** Puts snow down at a point, spread over the four cells around it. */
  private drop(x: number, z: number, stuff: number, dense: number, churn = 1): void {
    const u = x / CELL - 0.5, v = z / CELL - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    for (let q = 0; q < 4; q++) {
      const ci = i + (q & 1), cj = j + (q >> 1), share = (q & 1 ? a : 1 - a) * (q >> 1 ? b : 1 - b) * stuff;
      const k = this.cell(ci, cj);
      if (k < 0 || share <= 0) continue;
      const high = share / dense;
      this.churn[k] = (this.churn[k] * this.depth[k] + churn * high) / (this.depth[k] + high);
      this.depth[k] += high;
      this.stuff[k] += share;
      this.changed(ci, cj, k);
      this.wake(ci, cj);
    }
  }

  /** Loose snow that falls on a spot of some width, m3. */
  land(x: number, z: number, volume: number, wide: number): void {
    const n = Math.max(1, Math.ceil(wide / CELL)) ** 2 * 2;
    for (let i = 0; i < n; i++) {
      const a = this.random() * 6.283, r = Math.sqrt(this.random()) * wide;
      this.drop(x + Math.cos(a) * r, z + Math.sin(a) * r, volume / AREA / n, 1.15);
    }
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** Snow added (or taken away, negative) at a point, metres. */
  change(x: number, z: number): number {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), n = this.size - 1;
    if (!this.inside(i, j)) return 0;
    const k = (j & n) * this.size + (i & n);
    return this.known[k] ? this.depth[k] - this.full[k] : 0;
  }

  /** Floor, snow depth and the height it packs down to under a tyre. Smooth between cells. */
  read(x: number, z: number, out: { floor: number; depth: number; packed: number }): void {
    const u = x / CELL - 0.5, v = z / CELL - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    out.floor = out.depth = out.packed = 0;
    for (let q = 0; q < 4; q++) {
      const k = this.cell(i + (q & 1), j + (q >> 1)), w = (q & 1 ? a : 1 - a) * (q >> 1 ? b : 1 - b);
      if (k < 0) continue;
      out.floor += this.floor[k] * w;
      out.depth += this.depth[k] * w;
      out.packed += Math.min(this.depth[k], this.stuff[k] * PACKED_SHARE) * w;
    }
  }

  /** All snow in the window, as m3 of fresh snow. For tests. */
  total(): number {
    let sum = 0;
    for (let k = 0; k < this.known.length; k++) if (this.known[k]) sum += (this.stuff[k] - this.full[k]) * AREA;
    return sum;
  }

  /**
   * A tyre rolls over. It presses the snow hard, squeezes some out to both
   * sides, and throws some back when it spins. Returns the volume it made
   * room for, m3. `dx, dz` = where the wheel points, `dig` = m of snow thrown.
   */
  roll(x: number, z: number, dx: number, dz: number, wide: number, dig = 0): number {
    const r = wide / 2 + 0.03, reach = r + CELL / 2;
    let gone = 0;
    for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++)
      for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
        const px = (i + 0.5) * CELL - x, pz = (j + 0.5) * CELL - z;
        const on = clamp01((reach - Math.hypot(px, pz)) / CELL);
        if (on <= 0) continue;
        const k = this.cell(i, j);
        if (k < 0 || this.depth[k] < 0.002) continue;
        const before = this.depth[k], low = Math.min(before, this.stuff[k] * PACKED_SHARE);
        const soft = (before - low) * on;
        if (soft < 0.0005 && dig <= 0) continue;
        // A third is squeezed out to the sides, the rest goes hard below.
        const side = px * -dz + pz * dx < 0 ? -1 : 1, out = this.take(k, soft * 0.22);
        if (out > 1e-5) this.drop(x - dz * side * (r + 0.07), z + dx * side * (r + 0.07), out, 1.3);
        this.depth[k] = Math.max(Math.min(this.depth[k], this.stuff[k] * PACKED_SHARE), this.depth[k] - soft * 0.78);
        if (dig > 0 && this.depth[k] > 0.004) {
          const flying = this.take(k, Math.min(dig, this.depth[k]) * on), far = 0.5 + 1.6 * this.random(), wing = (this.random() - 0.5) * 0.7;
          this.drop(x - dx * far - dz * wing, z - dz * far + dx * wing, flying, 1.2);
        }
        this.churn[k] *= 1 - 0.8 * on;
        gone += (before - this.depth[k]) * AREA;
        this.changed(i, j, k);
        this.wake(i, j);
      }
    return gone;
  }

  /** A foot or anything small: presses, moves nothing. */
  press(x: number, z: number, radius: number, hard = 1): void {
    const reach = radius + CELL / 2;
    for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++)
      for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
        const on = clamp01((reach - Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z)) / CELL) * hard;
        const k = on > 0 ? this.cell(i, j) : -1;
        if (k < 0 || this.depth[k] < 0.01) continue;
        const low = this.stuff[k] * PACKED_SHARE;
        if (low >= this.depth[k]) continue;
        this.depth[k] += (low - this.depth[k]) * on;
        this.changed(i, j, k);
      }
  }

  /**
   * A body moves through. Snow above its underside goes ahead and to the sides,
   * where it heaps up; fast bodies throw it further. What ends up below the
   * floor is squeezed until it carries. Result in `pushed`.
   */
  plough(b: Blade, dt: number): Push {
    const out = this.pushed;
    out.fresh = out.churned = out.mass = out.x = out.y = out.z = out.belly = out.bx = out.bz = 0;
    const { right: r, forward: f, halfWidth: hw, halfLength: hl } = b;
    // Level axes of the footprint; the tilt only raises or lowers the underside.
    const rl = Math.hypot(r.x, r.z) || 1, fl = Math.hypot(f.x, f.z) || 1;
    const rx = r.x / rl, rz = r.z / rl, fx = f.x / fl, fz = f.z / fl, rs = r.y / rl, fs = f.y / fl;
    const ex = Math.abs(rx) * hw + Math.abs(fx) * hl + CELL, ez = Math.abs(rz) * hw + Math.abs(fz) * hl + CELL;
    let moved = 0;
    for (let j = Math.floor((b.z - ez) / CELL); j <= Math.floor((b.z + ez) / CELL); j++)
      for (let i = Math.floor((b.x - ex) / CELL); i <= Math.floor((b.x + ex) / CELL); i++) {
        const px = (i + 0.5) * CELL - b.x, pz = (j + 0.5) * CELL - b.z;
        const lx = px * rx + pz * rz, lz = px * fx + pz * fz;
        const on = Math.min(1, (hw - Math.abs(lx)) / CELL + 0.5, (hl - Math.abs(lz)) / CELL + 0.5);
        if (on <= 0) continue;
        const k = this.cell(i, j);
        if (k < 0 || this.depth[k] < 0.01) continue;
        const d = this.depth[k], top = this.ground[k] + this.floor[k] + d;
        // The skirt leans back a little, so a cell is not emptied at one blow.
        const under = b.y + lx * rs + lz * fs + (1 - on) * 0.45;
        const cut = Math.min(top - under, d);
        if (cut < 0.004) continue;
        const vx = b.vx - b.turn * pz, vz = b.vz + b.turn * px, v = Math.hypot(vx, vz);
        const dx = v > 0.05 ? (vx * rx + vz * rz) / v : 0, dz = v > 0.05 ? (vx * fx + vz * fz) / v : 0;
        const away = v > 0.05 ? Math.min(dx > 1e-4 ? (hw - lx) / dx : dx < -1e-4 ? (-hw - lx) / dx : 9, dz > 1e-4 ? (hl - lz) / dz : dz < -1e-4 ? (-hl - lz) / dz : 9) : 9;
        const cx = b.x + px, cz = b.z + pz;
        if (away < 0.75) {
          const churn = this.churn[k], vol = cut * AREA, dense = Math.max(1.25, this.stuff[k] / d), stuff = this.take(k, cut);
          out.fresh += vol * (1 - churn);
          out.churned += vol * churn;
          out.mass += stuff * AREA;
          out.x += cx * vol;
          out.y += (top - cut / 2) * vol;
          out.z += cz * vol;
          moved += vol;
          // Ahead of the edge it meets, and out to the nearer side.
          const across = -dz * lx + dx * lz, wide = Math.abs(dz) * hw + Math.abs(dx) * hl, side = across < 0 ? -1 : 1, edge = Math.abs(across) / wide;
          const fling = clamp01((v - 4) / 12), dice_ = this.random();
          let ahead = Math.max(away, 0) + CELL * (0.5 + this.random());
          let aside = side * ahead * (0.10 + 0.5 * edge * edge + 0.15 * dice_);
          if (dice_ < fling * (0.25 + 0.5 * edge)) {
            ahead += this.random() * v * 0.05;
            aside = side * (wide * (1 - edge) + 0.15 + this.random() * (0.5 + v * 0.11));
          }
          const tx = lx + dx * ahead - dz * aside, tz = lz + dz * ahead + dx * aside;
          this.drop(b.x + tx * rx + tz * fx, b.z + tx * rz + tz * fz, stuff, dense);
        } else {
          // Below the floor: it gives way until it is hard, then it carries.
          const low = Math.max(d - cut, this.stuff[k] * PACKED_SHARE * 1.15), next = Math.min(d, Math.max(low, d - 1.5 * dt - cut * 0.25));
          const left = next + top - d - under;
          this.depth[k] = next;
          if (left > 0) {
            const hold = AREA * clamp01(left / 0.05) * (0.15 + 0.85 * this.packing(k));
            out.belly += hold;
            out.bx += cx * hold;
            out.bz += cz * hold;
          }
        }
        this.changed(i, j, k);
        this.wake(i, j);
      }
    if (moved > 0) {
      out.x /= moved;
      out.y /= moved;
      out.z /= moved;
    }
    if (out.belly > 0) {
      out.bx /= out.belly;
      out.bz /= out.belly;
    }
    return out;
  }

  /** One step of sliding. Sides steeper than snow can stand come down. */
  relax(): void {
    const m = this.size / TILE - 1, flip = (this.turn = (this.turn + 1) & 3);
    for (let n = Math.min(this.busy.length, BUSY); n > 0; n--) {
      const [a, b] = this.busy.shift()!;
      this.listed[(b & m) * (m + 1) + (a & m)] = 0;
      const i0 = a * TILE, j0 = b * TILE;
      if (!this.inside(i0 - 1, j0 - 1) || !this.inside(i0 + TILE, j0 + TILE)) continue;
      let most = 0;
      for (let q = 0; q < TILE; q++)
        for (let p = 0; p < TILE; p++) {
          const i = i0 + (flip & 1 ? TILE - 1 - p : p), j = j0 + (flip & 2 ? TILE - 1 - q : q), k = this.cell(i, j);
          if (k < 0) continue;
          most = Math.max(most, this.slide(i, j, k, 1, 0, CELL), this.slide(i, j, k, 0, 1, CELL), this.slide(i, j, k, 1, 1, CELL * 1.414), this.slide(i, j, k, -1, 1, CELL * 1.414));
        }
      if (most > 0.0006) this.wake(i0, j0);
    }
  }

  private slide(i: number, j: number, k: number, di: number, dj: number, far: number): number {
    const l = this.cell(i + di, j + dj);
    if (l < 0) return 0;
    const diff = this.ground[k] + this.floor[k] + this.depth[k] - this.ground[l] - this.floor[l] - this.depth[l];
    const size = Math.abs(diff);
    if (size < 0.6 * far) return 0;
    const from = diff > 0 ? k : l, to = diff > 0 ? l : k;
    if (this.depth[from] < 0.003) return 0;
    const pack = this.packing(from), loose = this.churn[from];
    // Loose lumps rest at about 38 degrees, settled snow stands steeper, packed snow as a wall.
    const steep = (0.78 + 0.25 * (1 - loose) + 2.6 * pack * pack) * (0.85 + 0.3 * dice(i, j));
    // As the plough left it, it holds.
    const was = this.ground[from] + this.floor[from] + this.full[from] - this.ground[to] - this.floor[to] - this.full[to];
    const over = size - Math.max(steep * far, was);
    if (over < 0.002) return 0;
    const q = Math.min(over * 0.23, this.depth[from]), s = this.take(from, q);
    this.churn[to] = (this.churn[to] * this.depth[to] + q) / (this.depth[to] + q);
    this.depth[to] += q;
    this.stuff[to] += s;
    this.changed(i, j, k);
    this.changed(i + di, j + dj, l);
    this.wake(i + di, j + dj);
    return q;
  }
}

/** GLSL twin: x = height change in metres, y = how packed, z = how churned.
 *  `uSnow` = the texture, `uSnowAt` = car x, z, 1 / span. */
export const SNOW_FIELD_GLSL = /* glsl */ `
  uniform highp sampler2D uSnow; uniform vec3 uSnowAt;
  vec3 snowChange(vec2 p) {
    vec2 a = abs(p - uSnowAt.xy) * uSnowAt.z;
    float m = max(a.x, a.y);
    if (m > 0.46) return vec3(0.0);
    return textureLod(uSnow, p * uSnowAt.z, 0.0).rgb * smoothstep(0.46, 0.42, m);
  }`;
