import { XY, type Manifest, type RawChunk } from '../format';
import type { ColliderBuilder, MeshBuilder, Rgb } from './mesh';
import { STYLE } from './mesh';

/** Walls and rock faces cut into the ground grid. Writer: tools/map/twb/cliffs.py */
export interface LedgeData {
  /** The grid as it is drawn and driven on: it stays at foot level until it is past the wall. */
  ground: Float32Array<ArrayBuffer>;
  /** Closes the top: x, y, z and normal of each corner, three corners a triangle. */
  cap: Float32Array<ArrayBuffer>;
  normal: Int8Array<ArrayBuffer>;
  /** Pieces of wall, each within one grid cell: x, z to x, z, and the height of the top at both. The high side is on the left when looking along, seen from above. */
  walls: Float32Array<ArrayBuffer>;
}

/** Numbers per piece of wall. */
export const WALL = 6;
const LIMESTONE: Rgb = [150, 145, 132];

export function buildLedges(raw: RawChunk, m: Manifest, heights: Float32Array<ArrayBuffer>, mesh: MeshBuilder, col: ColliderBuilder): LedgeData {
  const at = raw.get('low_at'), low = raw.get('low_z');
  const high = (q: number) => q / m.heightScale + m.heightBase, read = (name: string) => {
    const xy = raw.get(`${name}_xy`), z = raw.get(`${name}_z`), out = new Float32Array(z.length * 3);
    for (let i = 0; i < z.length; i++) out.set([xy[i * 2] * XY, high(z[i]), xy[i * 2 + 1] * XY], i * 3);
    return out;
  };
  const ground = at.length ? heights.slice() : heights, face = read('face'), shut = read('shut'), cap = read('cap');
  for (let i = 0; i < at.length; i++) ground[at[i]] = high(low[i]);

  const walls = new Float32Array((face.length / 12) * WALL);
  for (let i = 0, k = 0; i < face.length; i += 12, k += WALL) {
    const [ax, y0, az, bx, y1, bz, , y2, , , y3] = face.subarray(i, i + 12);
    walls.set([ax, az, bx, bz, y3, y2], k);
    // The blocks run on along the wall, whatever the pieces.
    mesh.wall(ax, az, bx, bz, y0, y1, y3, y2, LIMESTONE, STYLE.stone, Math.abs(bx - ax) > Math.abs(bz - az) ? ax : az, undefined, Math.min(y0, y1));
    col.quad(ax, y0, az, bx, y1, bz, bx, y2, bz, ax, y3, az);
  }
  for (let i = 0; i < shut.length; i += 9) {
    const t = shut.subarray(i, i + 9), nx = t[5] - t[2], nz = t[0] - t[3], l = Math.hypot(nx, nz) || 1;
    for (const s of [1, -1]) {
      const v = [0, 3, 6].map((k) => mesh.vertex(t[k], t[k + 1], t[k + 2], (s * nx) / l, 0, (s * nz) / l, LIMESTONE, STYLE.stone, t[k] + t[k + 2], t[k + 1] - t[1] + 20, 9, 30));
      // Each side is seen only from its own side.
      const gx = (t[4] - t[1]) * (t[8] - t[2]) - (t[5] - t[2]) * (t[7] - t[1]), gz = (t[3] - t[0]) * (t[7] - t[1]) - (t[4] - t[1]) * (t[6] - t[0]);
      if ((gx * nx + gz * nz) * s > 0) mesh.tri(v[0], v[1], v[2]);
      else mesh.tri(v[0], v[2], v[1]);
    }
  }
  return { ground, cap, normal: normals(cap), walls };
}

/** Lets wheels stand on the caps. Kept apart from the walls, which also keep parked cars and bushes away. */
export function addCaps({ cap }: LedgeData, col: ColliderBuilder): void {
  for (let i = 0; i < cap.length; i += 9) col.tri(cap.subarray(i, i + 9));
}

/** Smooth over triangles that share a corner. */
function normals(p: Float32Array): Int8Array<ArrayBuffer> {
  const sum = new Map<string, number[]>(), key = (i: number) => `${p[i]},${p[i + 1]},${p[i + 2]}`, out = new Int8Array((p.length / 3) * 4);
  for (let i = 0; i < p.length; i += 9) {
    const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], s = n[1] < 0 ? -1 : 1;
    for (const k of [0, 3, 6]) {
      const a = sum.get(key(i + k)) ?? [0, 0, 0];
      for (let j = 0; j < 3; j++) a[j] += n[j] * s;
      sum.set(key(i + k), a);
    }
  }
  for (let i = 0, k = 0; i < p.length; i += 3, k += 4) {
    const [x, y, z] = sum.get(key(i))!, l = 127 / (Math.hypot(x, y, z) || 1);
    out.set([x * l, y * l, z * l], k);
  }
  return out;
}

/** Height of the ground in a chunk with walls. Chunk-local. */
export class Ledge {
  private cells = new Map<number, number[]>();
  private width: number;

  constructor(private heights: Float32Array, private data: Pick<LedgeData, 'ground' | 'walls'>, private cell: number, size: number) {
    this.width = size / cell + 3;
    const w = data.walls;
    for (let i = 0; i < w.length; i += WALL) {
      const k = this.key((w[i] + w[i + 2]) / 2, (w[i + 1] + w[i + 3]) / 2), list = this.cells.get(k);
      if (list) list.push(i);
      else this.cells.set(k, [i]);
    }
  }

  /** First corner of the grid cell. The grid starts one cell before the chunk. */
  private key(x: number, z: number): number {
    return Math.floor(z / this.cell + 1) * this.width + Math.floor(x / this.cell + 1);
  }

  private grid(h: Float32Array, x: number, z: number): number {
    const u = x / this.cell + 1, v = z / this.cell + 1, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, w = this.width, o = j * w + i;
    return (h[o] * (1 - a) + h[o + 1] * a) * (1 - b) + (h[o + w] * (1 - a) + h[o + w + 1] * a) * b;
  }

  height(x: number, z: number): number {
    const key = this.key(x, z), list = this.cells.size ? this.cells.get(key) : undefined, { heights: h, width: w, data: { ground, walls } } = this;
    if (!list) return this.grid(h, x, z);
    let best = Infinity, side = 0, clear = 0, top = 0;
    for (const i of list) {
      const [ax, az, bx, bz, ya, yb] = walls.subarray(i, i + WALL), dx = bx - ax, dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      const s = (dz * (x - ax) - dx * (z - az)) / (Math.hypot(dx, dz) || 1);
      // Where the nearest point is a corner, the piece that is faced more squarely knows.
      if (d > best + 1e-3 || (d > best - 1e-3 && Math.abs(s) < clear)) continue;
      [best, side, clear, top] = [d, s, Math.abs(s), ya + (yb - ya) * t];
    }
    if (side < 0) return this.grid(ground, x, z);
    // On top: between the edge of the wall and the corners of the cell.
    let sum = 0, n = 0;
    for (const o of [key, key + 1, key + w, key + w + 1]) if (h[o] !== ground[o]) [sum, n] = [sum + h[o], n + 1];
    return n ? top + (sum / n - top) * Math.min(1, best / 2.8) : top;
  }
}
