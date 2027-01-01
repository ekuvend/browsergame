import type { Manifest } from '../format';
import { bankProfile, BANK_SCALE, WALK_SCALE } from '../relief';
import { SDF_SCALE, texelSize } from './mask';

/** Finished ground of a chunk, as the placing code needs it. */
export interface Ground { mask: Uint8Array; relief: Uint8Array; size: number; heights: Float32Array; walls: Float32Array; props: Float32Array }

/** Answers "is there room here?" for things put on the map afterwards. */
export class Room {
  private taken: Uint8Array;
  private n: number;
  private scale: number;

  constructor(readonly m: Manifest, readonly ground: Ground) {
    const S = m.chunkSize, w = ground.walls;
    this.n = S + 1;
    this.scale = 1 / texelSize(ground.size, S);
    this.taken = new Uint8Array(this.n * this.n);
    // Walls and fences come as quads; their lower edge is points 0 and 1.
    for (let i = 0; i + 11 < w.length; i += 12) {
      const dx = w[i + 3] - w[i], dz = w[i + 5] - w[i + 2], k = Math.ceil(Math.hypot(dx, dz) * 2);
      if (k > 1200) continue;
      for (let q = 0; q <= k; q++) this.block(w[i] + (dx * q) / (k || 1), w[i + 2] + (dz * q) / (k || 1));
    }
    for (let i = 0; i < ground.props.length; i += 5) this.block(ground.props[i], ground.props[i + 2]);
  }

  block(x: number, z: number): void {
    if (x >= 0 && z >= 0 && x < this.n && z < this.n) this.taken[Math.floor(z) * this.n + Math.floor(x)] = 1;
  }

  /** Nothing solid within about a metre. */
  free(x: number, z: number): boolean {
    const i = Math.floor(x), j = Math.floor(z), top = this.n - 1;
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) if (this.taken[Math.min(top, Math.max(0, j + b)) * this.n + Math.min(top, Math.max(0, i + a))]) return false;
    return true;
  }

  private read(px: Uint8Array, x: number, z: number, c: number): number {
    const last = this.ground.size - 1;
    const i = Math.min(last, Math.max(0, Math.round(x * this.scale + 0.5))), j = Math.min(last, Math.max(0, Math.round(z * this.scale + 0.5)));
    return px[(j * this.ground.size + i) * 4 + c];
  }

  /** Metres inside the carriageway, paving, raised pavement. Negative = outside. */
  road(x: number, z: number): number { return (this.read(this.ground.mask, x, z, 0) - 128) / SDF_SCALE; }
  pave(x: number, z: number): number { return (this.read(this.ground.mask, x, z, 1) - 128) / SDF_SCALE; }
  /** Open water under ice. */
  lake(x: number, z: number): boolean { return this.read(this.ground.mask, x, z, 3) > 150; }
  walk(x: number, z: number): number { return (this.read(this.ground.relief, x, z, 3) - 128) / WALK_SCALE; }
  /** Height of ploughed snow. */
  bank(x: number, z: number): number { return bankProfile(this.read(this.ground.relief, x, z, 0) / BANK_SCALE, -this.road(x, z)); }
}

/** Same number for the same place, 0..1. */
export function dice(x: number, z: number, salt: number): number {
  let h = Math.imul(Math.round(x * 2), 374761393) ^ Math.imul(Math.round(z * 2), 668265263) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
}
