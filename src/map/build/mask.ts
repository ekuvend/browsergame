import { RawChunk, XY, type Manifest } from '../format';

/** Ground mask: signed distances (metres, positive inside) in 8 bits.
 *  R carriageway, G paved lots and walks, B distance to rail centre line,
 *  A > 0.5 frozen water, A < 0.5 salted main road.
 *  One border texel per side makes filtering seamless across chunks. */
export const SDF_SCALE = 20;
export const SDF_REACH = 6.3;
export const RAIL_SCALE = 40;

const MAIN_ROADS = new Set(['trunk', 'primary', 'secondary']);

export const texelSize = (size: number, chunk: number): number => chunk / (size - 2);

type Pts = ArrayLike<number>;

/** Lowers `d2` to the squared distance to segment ab, inside `reach`. */
export function splat(d2: Float32Array, n: number, s: number, ax: number, az: number, bx: number, bz: number, reach: number) {
  const x0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach) / s + 0.5));
  const x1 = Math.min(n - 1, Math.floor((Math.max(ax, bx) + reach) / s + 0.5));
  const z0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach) / s + 0.5));
  const z1 = Math.min(n - 1, Math.floor((Math.max(az, bz) + reach) / s + 0.5));
  const dx = bx - ax, dz = bz - az;
  const inv = 1 / (dx * dx + dz * dz || 1);
  for (let j = z0; j <= z1; j++) {
    const pz = (j - 0.5) * s - az;
    for (let i = x0, k = j * n + x0; i <= x1; i++, k++) {
      const px = (i - 0.5) * s - ax;
      let t = (px * dx + pz * dz) * inv;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - t * dx, ez = pz - t * dz;
      const d = ex * ex + ez * ez;
      if (d < d2[k]) d2[k] = d;
    }
  }
}

/** Signed distance to polygon set `name` (even-odd rule). */
export function polygonField(raw: RawChunk, name: string, n: number, s: number): Float32Array | null {
  const xy = raw.get(`${name}_xy`) as Pts;
  if (!xy.length) return null;
  const field = new Float32Array(n * n).fill(SDF_REACH * SDF_REACH);
  const flips = new Uint8Array(n * (n + 1));
  raw.parts(name, (a, b) => {
    for (let i = a, j = b - 1; i < b; j = i++) {
      const ax = xy[j * 2] * XY, az = xy[j * 2 + 1] * XY, bx = xy[i * 2] * XY, bz = xy[i * 2 + 1] * XY;
      splat(field, n, s, ax, az, bx, bz, SDF_REACH);
      if (az === bz) continue;
      // Scanline crossings: flip everything east of the edge.
      const lo = Math.min(az, bz), hi = Math.max(az, bz);
      const r0 = Math.max(0, Math.ceil(lo / s + 0.5));
      for (let r = r0; r < n; r++) {
        const z = (r - 0.5) * s;
        if (z >= hi) break;
        const x = ax + ((z - az) / (bz - az)) * (bx - ax);
        const c = Math.min(n, Math.max(0, Math.ceil(x / s + 0.5)));
        flips[r * (n + 1) + c] ^= 1;
      }
    }
  });
  for (let r = 0; r < n; r++) {
    let inside = 0;
    for (let c = 0; c < n; c++) {
      inside ^= flips[r * (n + 1) + c];
      const k = r * n + c;
      field[k] = Math.sqrt(field[k]) * (inside ? 1 : -1);
    }
  }
  return field;
}

export function lineField(raw: RawChunk, name: string, n: number, s: number, reach: number): Float32Array | null {
  const xy = raw.get(`${name}_xy`) as Pts;
  if (!xy.length) return null;
  const d2 = new Float32Array(n * n).fill(reach * reach);
  raw.parts(name, (a, b) => {
    for (let i = a + 1; i < b; i++)
      splat(d2, n, s, xy[i * 2 - 2] * XY, xy[i * 2 - 1] * XY, xy[i * 2] * XY, xy[i * 2 + 1] * XY, reach);
  });
  return d2;
}

/** Float fields that the relief is made from as well. */
export interface GroundFields { road: Float32Array | null; pave: Float32Array | null; rail: Float32Array | null }

export function buildMask(raw: RawChunk, m: Manifest, size: number): { mask: Uint8Array<ArrayBuffer>; fields: GroundFields } {
  const s = texelSize(size, m.chunkSize);
  const out = new Uint8Array(size * size * 4);
  const road = polygonField(raw, 'road', size, s);
  const pave = polygonField(raw, 'pave', size, s);
  const ice = polygonField(raw, 'ice', size, s);
  const rail = lineField(raw, 'rail', size, s, 255 / RAIL_SCALE);

  // Main roads: distance to the widened centre line, one width at a time.
  const attr = raw.get('way_attr') as Uint16Array;
  const wxy = raw.get('way_xy') as Pts;
  const byWidth = new Map<number, [number, number][]>();
  raw.parts('way', (a, b, i) => {
    if (!MAIN_ROADS.has(m.roadClasses[attr[i * 4 + 1]])) return;
    const w = attr[i * 4 + 2];
    if (!byWidth.has(w)) byWidth.set(w, []);
    byWidth.get(w)!.push([a, b]);
  });
  let main: Float32Array | null = null;
  for (const [w, lines] of byWidth) {
    const half = w / 200, reach = half + 1;
    const d2 = new Float32Array(size * size).fill(reach * reach);
    for (const [a, b] of lines)
      for (let i = a + 1; i < b; i++)
        splat(d2, size, s, wxy[i * 2 - 2] * XY, wxy[i * 2 - 1] * XY, wxy[i * 2] * XY, wxy[i * 2 + 1] * XY, reach);
    main ??= new Float32Array(size * size).fill(-1);
    for (let k = 0; k < d2.length; k++) main[k] = Math.max(main[k], half - Math.sqrt(d2[k]));
  }

  const byte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  const ramp = (d: number) => Math.min(1, Math.max(0, d * 0.5 + 0.5));
  for (let k = 0, o = 0; k < size * size; k++, o += 4) {
    out[o] = road ? byte(128 + road[k] * SDF_SCALE) : 0;
    out[o + 1] = pave ? byte(128 + pave[k] * SDF_SCALE) : 0;
    out[o + 2] = rail ? byte(Math.sqrt(rail[k]) * RAIL_SCALE) : 255;
    const water = ice ? ramp(ice[k]) : 0;
    const salt = main ? ramp(main[k]) : 0;
    out[o + 3] = byte(128 + 127 * water - 127 * salt * (1 - water));
  }
  return { mask: out, fields: { road, pave, rail } };
}
