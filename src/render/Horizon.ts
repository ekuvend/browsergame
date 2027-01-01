import { TOP_CELLS } from '../map/build/tops';

/** Directions, and distances in each, at which the skyline is known. */
const BINS = 720;
const RINGS: number[] = [];
for (let d = 5; d < 1500; d += Math.max(1.6, d * 0.022)) RINGS.push(d);
/** Metres of height that end a walk. */
const ENOUGH = 50;
const K = RINGS.length, TURN = Math.PI * 2;

/**
 * What hills and houses hide. For each direction it walks outwards over a map of
 * heights and keeps the steepest line of sight so far. A thing whose top lies
 * below that line, all across its width, cannot be seen. Heights are taken low
 * and widths narrow, so it may show too much, never too little.
 */
export class Horizon {
  private line = new Float32Array(BINS * K);
  private reach = 0;
  private x = NaN;
  private y = NaN;
  private z = NaN;
  private sin = Float32Array.from({ length: BINS }, (_, i) => Math.sin(((i + 0.5) / BINS) * TURN));
  private cos = Float32Array.from({ length: BINS }, (_, i) => Math.cos(((i + 0.5) / BINS) * TURN));
  /** ms of the last walk. */
  ms = 0;

  /** `tops` gives the height map of a chunk, or undefined where there is none. */
  update(x: number, y: number, z: number, reach: number, size: number, tops: (cx: number, cz: number) => Float32Array | undefined, fresh: boolean): void {
    if (!fresh && Math.abs(x - this.x) + Math.abs(y - this.y) + Math.abs(z - this.z) < 0.02 && reach === this.reach) return;
    const t = performance.now();
    Object.assign(this, { x, y, z, reach });
    const far = Math.ceil(reach / size) + 1, side = 2 * far + 1, ox = Math.floor(x / size) - far, oz = Math.floor(z / size) - far;
    const maps: (Float32Array | undefined)[] = [];
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) maps.push(tops(ox + i, oz + j));
    const cell = size / TOP_CELLS, gx = (x - ox * size) / cell, gz = (z - oz * size) / cell, { line, sin, cos } = this;
    for (let b = 0; b < BINS; b++) {
      let best = -Infinity;
      const s = sin[b] / cell, c = cos[b] / cell;
      for (let k = 0, o = b * K; k < K; k++, o++) {
        const d = RINGS[k];
        // Little stands taller than this line farther out: good enough.
        if (best * d > ENOUGH) {
          line.fill(best, o, (b + 1) * K);
          break;
        }
        if (d < reach) {
          const i = (gx + s * d) | 0, j = (gz + c * d) | 0, map = maps[(j >> 7) * side + (i >> 7)];
          if (map) {
            const up = map[(j & 127) * TOP_CELLS + (i & 127)] - y, slope = up / (up > 0 ? d + 1.5 : d - 1.5);
            if (slope > best) best = slope;
          }
        }
        line[o] = best;
      }
    }
    this.ms = performance.now() - t;
  }

  /** True when nothing of a box up to `top` can be seen. */
  hides(x0: number, z0: number, x1: number, z1: number, top: number): boolean {
    const dx = Math.max(x0 - this.x, 0, this.x - x1), dz = Math.max(z0 - this.z, 0, this.z - z1), near = Math.hypot(dx, dz);
    if (!(near >= 14)) return false; // also before the first walk
    const up = top - this.y;
    const far = up > 0 ? near : Math.hypot(Math.max(this.x - x0, x1 - this.x), Math.max(this.z - z0, z1 - this.z));
    const slope = up / far;
    // Last ring that is surely in front of the box.
    let k = near < 73 ? Math.floor((near - 5) / 1.6) : Math.floor(42 + Math.log(near / 73) / Math.log(1.022));
    k = Math.min(K - 1, Math.max(0, k));
    while (k >= 0 && RINGS[k] + 1.5 > near) k--;
    while (k + 1 < K && RINGS[k + 1] + 1.5 <= near) k++;
    if (k < 0) return false;
    const mid = Math.atan2((x0 + x1) / 2 - this.x, (z0 + z1) / 2 - this.z);
    let lo = 0, hi = 0;
    for (let i = 0; i < 4; i++) {
      let a = Math.atan2((i & 1 ? x1 : x0) - this.x, (i & 2 ? z1 : z0) - this.z) - mid;
      a -= Math.round(a / TURN) * TURN;
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
    }
    const from = Math.floor(((mid + lo) / TURN) * BINS) - 1, to = Math.ceil(((mid + hi) / TURN) * BINS) + 1;
    for (let b = from; b <= to; b++) if (this.line[((((b % BINS) + BINS) % BINS) * K) + k] <= slope) return false;
    return true;
  }
}
