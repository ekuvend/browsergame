/** Triangles of a car in its own space; snow lies only on those marked. */
export interface Skin { position: ArrayLike<number>; index: ArrayLike<number>; holds: boolean }

/** Width of a cell, m. */
export const CELL = 0.025;
/** How thick a night leaves it, over what width the rim rounds off, and how far it has crept back from the edges, m. */
const THICK = 0.038, RIM = 0.075, BACK = 0.045;
/** Empty cells around the car. */
const PAD = 2;

function noise(x: number, y: number): number {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

/** A car seen from straight above: how high it stands in every cell, and where snow can lie for long. */
export class CarTop {
  /** Model height, -Infinity beside the car. */
  readonly top: Float32Array;
  /** 1 where snow stays: level paint, no warm bonnet. */
  readonly holds: Uint8Array;
  /** Metres from a holding cell to the nearest one that does not hold. */
  readonly edge: Float32Array;

  private constructor(readonly w: number, readonly h: number, readonly x0: number, readonly z0: number) {
    this.top = new Float32Array(w * h).fill(-Infinity);
    this.holds = new Uint8Array(w * h);
    this.edge = new Float32Array(w * h);
  }

  /** Nothing holds in front of `front`. Null when the car has no level paint. */
  static of(skins: Skin[], front: number): CarTop | null {
    const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const s of skins) for (let i = 0; i < s.position.length; i += 3) {
      box.x0 = Math.min(box.x0, s.position[i]);
      box.x1 = Math.max(box.x1, s.position[i]);
      box.z0 = Math.min(box.z0, s.position[i + 2]);
      box.z1 = Math.max(box.z1, s.position[i + 2]);
    }
    const w = Math.ceil((box.x1 - box.x0) / CELL) + 1 + 2 * PAD, h = Math.ceil((box.z1 - box.z0) / CELL) + 1 + 2 * PAD;
    if (!Number.isFinite(w * h) || w * h > 90000) return null;
    const c = new CarTop(w, h, box.x0 - PAD * CELL, box.z0 - PAD * CELL);
    c.raster(skins, front);
    c.bridge();
    return c.measure() ? c : null;
  }

  x(i: number): number {
    return this.x0 + i * CELL;
  }

  z(j: number): number {
    return this.z0 + j * CELL;
  }

  /** Cell under a point of the model, -1 beside the car. */
  cell(x: number, z: number): number {
    const i = Math.round((x - this.x0) / CELL), j = Math.round((z - this.z0) / CELL);
    return i < 0 || j < 0 || i >= this.w || j >= this.h || this.top[j * this.w + i] === -Infinity ? -1 : j * this.w + i;
  }

  private raster(skins: Skin[], front: number): void {
    const { top, holds, w, h } = this;
    for (const { position: p, index, holds: can } of skins) for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
      const gx = (k: number) => (p[k] - this.x0) / CELL, gz = (k: number) => (p[k + 2] - this.z0) / CELL;
      const ax = gx(a), az = gz(a), bx = gx(b), bz = gz(b), cx = gx(c), cz = gz(c), area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (Math.abs(area) < 1e-6) continue;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, level = Math.abs(ny) / Math.hypot(nx, ny, nz) > 0.86;
      for (let j = Math.max(0, Math.ceil(Math.min(az, bz, cz))); j <= Math.min(h - 1, Math.max(az, bz, cz)); j++)
        for (let i = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); i <= Math.min(w - 1, Math.max(ax, bx, cx)); i++) {
          const q = ((i - ax) * (cz - az) - (j - az) * (cx - ax)) / area, r = ((bx - ax) * (j - az) - (bz - az) * (i - ax)) / area;
          if (q < -1e-4 || r < -1e-4 || q + r > 1.0001) continue;
          const y = p[a + 1] + q * uy + r * vy, k = j * w + i;
          if (y <= top[k]) continue;
          top[k] = y;
          holds[k] = can && level && y > 0.75 && this.z(j) > front ? 1 : 0;
        }
    }
  }

  /** Shut lines and trim are narrow: snow bridges them. */
  private bridge(): void {
    const { top, holds, w, h } = this;
    for (let pass = 0; pass < 2; pass++) {
      const old = holds.slice();
      for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
        const k = j * w + i;
        if (old[k]) continue;
        for (const d of [1, w]) if (old[k - d] && (old[k + d] || (i < w - 2 && j < h - 2 && old[k + 2 * d])) && Math.abs(top[k - d] - (old[k + d] ? top[k + d] : top[k + 2 * d])) < 0.03) {
          holds[k] = 1;
          top[k] = Math.max(top[k], top[k - d]);
        }
      }
    }
  }

  /** Distance to the edge, in two sweeps. */
  private measure(): boolean {
    const { edge, holds, w } = this;
    for (let k = 0; k < edge.length; k++) edge[k] = holds[k] ? 1e3 : 0;
    const near = (k: number, d: number, far: number) => { if (k + d >= 0 && k + d < edge.length) edge[k] = Math.min(edge[k], edge[k + d] + far); };
    for (let k = 0; k < edge.length; k++) for (const [d, f] of [[-1, 1], [-w, 1], [-w - 1, 1.414], [-w + 1, 1.414]]) near(k, d, f);
    for (let k = edge.length - 1; k >= 0; k--) for (const [d, f] of [[1, 1], [w, 1], [w + 1, 1.414], [w - 1, 1.414]]) near(k, d, f);
    for (let k = 0; k < edge.length; k++) edge[k] *= CELL;
    return holds.includes(1);
  }

  /** Snow after a night outside, m per cell. `thick` 1 is that night; more makes it deeper and rounder. */
  sheet(thick = 1): Float32Array {
    const out = new Float32Array(this.w * this.h);
    for (let j = 0, k = 0; j < this.h; j++) for (let i = 0; i < this.w; i++, k++) {
      if (!this.holds[k]) continue;
      const x = i * CELL, z = j * CELL, d = this.edge[k] - BACK * (0.15 + 1.1 * noise(x * 7, z * 7) + 0.25 * noise(x * 24 + 9, z * 24)), u = Math.min(1, d / (RIM * Math.sqrt(thick)));
      // Wind left it thinner in front, with soft waves and some lumps.
      if (d > 0) out[k] = Math.sqrt(1 - (1 - u) ** 2) * THICK * thick * (0.62 + 0.55 * noise(x * 2.6 + 3, z * 1.9) + 0.16 * (noise(x * 13, z * 11) - 0.5) * u);
    }
    return out;
  }
}
