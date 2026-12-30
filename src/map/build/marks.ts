import { RawChunk, XY, type Manifest } from '../format';

/** Road paint as flat strips that follow the ground. */
export interface MarkData {
  position: Float32Array<ArrayBuffer>;
  /** metres along, metres across, dash, gap (0, 0 = solid) */
  stripe: Float32Array<ArrayBuffer>;
  /** share of the paint that shows through the snow */
  look: Float32Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
}

/** Strips are cut this often, so they bend with the 4 m ground grid. */
const STEP = 1.5;

/** Height of the drawn ground triangle at a chunk-local point. */
export function gridHeight(h: Float32Array, m: Manifest, x: number, z: number): number {
  const cells = m.chunkSize / m.terrainCell, w = cells + 3;
  const u = x / m.terrainCell + 1, v = z / m.terrainCell + 1;
  const i = Math.min(cells + 1, Math.max(0, Math.floor(u))), j = Math.min(cells + 1, Math.max(0, Math.floor(v)));
  const a = u - i, b = v - j, o = j * w + i;
  return a + b < 1
    ? h[o] + a * (h[o + 1] - h[o]) + b * (h[o + w] - h[o])
    : h[o + w + 1] + (1 - a) * (h[o + w] - h[o + w + 1]) + (1 - b) * (h[o + 1] - h[o + w + 1]);
}

export function buildMarks(raw: RawChunk, m: Manifest, heights: Float32Array): MarkData {
  const p: number[] = [], s: number[] = [], l: number[] = [], index: number[] = [];
  const xy = raw.get('mark_xy'), zq = raw.get('mark_z'), attr = raw.get('mark_attr');
  const high = (q: number) => q / m.heightScale + m.heightBase;
  const lift = 0.012;
  raw.parts('mark', (a, b, i) => {
    const [, width, dash, gap, look, deck] = attr.subarray(i * 6, i * 6 + 6);
    const half = width / 200;
    let run = 0;
    for (let k = a; k < b - 1; k++) {
      const ax = xy[k * 2] * XY, az = xy[k * 2 + 1] * XY, dx = xy[k * 2 + 2] * XY - ax, dz = xy[k * 2 + 3] * XY - az;
      const len = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(len / STEP));
      // Wide marks (zebras) are cut across as well.
      const cols = Math.max(1, Math.ceil((half * 2) / STEP));
      const nx = -dz / (len || 1), nz = dx / (len || 1), base = p.length / 3;
      for (let r = 0; r <= n; r++) {
        const t = r / n, y0 = high(zq[k]) * (1 - t) + high(zq[k + 1]) * t;
        for (let c = 0; c <= cols; c++) {
          const e = (c / cols - 0.5) * 2 * half, x = ax + dx * t + nx * e, z = az + dz * t + nz * e;
          p.push(x, (deck ? y0 : gridHeight(heights, m, x, z)) + lift, z);
          s.push(run + len * t, e, dash / 100, gap / 100);
          l.push(look / 100);
          if (!r || !c) continue;
          const q = base + r * (cols + 1) + c, u = q - cols - 1;
          index.push(u - 1, u, q - 1, u, q, q - 1);
        }
      }
      run += len;
    }
  });

  const at = raw.get('arrow_xy'), az = raw.get('arrow_z'), info = raw.get('arrow_attr');
  for (let i = 0; i < az.length; i++) {
    const [shape, size, turn, deck] = info.subarray(i * 4, i * 4 + 4);
    const a = (turn / 65536) * Math.PI * 2, fx = Math.cos(a), fz = -Math.sin(a);
    const tri = m.arrowShapes[shape], base = p.length / 3, ox = at[i * 2] * XY, oz = at[i * 2 + 1] * XY;
    for (let k = 0; k < tri.length; k += 2) {
      const f = tri[k] * size, r = tri[k + 1] * size, x = ox + fx * f - fz * r, z = oz + fz * f + fx * r;
      p.push(x, (deck ? high(az[i]) : gridHeight(heights, m, x, z)) + lift, z);
      s.push(f, 0, 0, 0);
      l.push(0.9);
    }
    for (let k = 0; k < tri.length / 2; k += 3) {
      const [q, r, t] = [base + k, base + k + 1, base + k + 2];
      const up = (p[r * 3 + 2] - p[q * 3 + 2]) * (p[t * 3] - p[q * 3]) - (p[r * 3] - p[q * 3]) * (p[t * 3 + 2] - p[q * 3 + 2]) > 0;
      index.push(q, up ? r : t, up ? t : r);
    }
  }
  return { position: new Float32Array(p), stripe: new Float32Array(s), look: new Float32Array(l), index: new Uint32Array(index) };
}
