import { STYLE, type MeshData } from './mesh';

/** Numbers per eave: both ends x, z; height; outward x, z; how steep the roof is (rise over run). */
export const EAVE_STRIDE = 8;
/** Snow lies thick and still slides off between these slopes; steeper roofs are bare. Only edges this long matter, m. */
const FLAT = 0.3, WALL = 1.15, SHORT = 2;

/** Lower edges of sloped roofs, from where snow comes down. Chunk-local. */
export function findEaves(mesh: MeshData): Float32Array<ArrayBuffer> {
  const { position: p, tint, index } = mesh, edges = new Map<string, number[] | null>();
  const name = (i: number) => `${Math.round(p[i * 3] * 20)},${Math.round(p[i * 3 + 1] * 20)},${Math.round(p[i * 3 + 2] * 20)}`;
  for (let t = 0; t < index.length; t += 3) {
    if ((tint[index[t] * 4 + 3] & 15) !== STYLE.roof) continue;
    for (let e = 0; e < 3; e++) {
      const a = index[t + e], b = index[t + ((e + 1) % 3)], c = index[t + ((e + 2) % 3)];
      const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2], bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2], l = Math.hypot(bx - ax, bz - az);
      if (l < SHORT || Math.abs(ay - by) > 0.1) continue;
      const A = name(a), B = name(b), key = A < B ? A + B : B + A;
      // Two planes meet here: a ridge, a valley or a seam.
      if (edges.has(key)) {
        edges.set(key, null);
        continue;
      }
      const rise = p[c * 3 + 1] - (ay + by) / 2;
      let nx = (bz - az) / l, nz = -(bx - ax) / l, run = (p[c * 3] - ax) * nx + (p[c * 3 + 2] - az) * nz;
      if (run > 0) [nx, nz, run] = [-nx, -nz, -run];
      const steep = rise / Math.max(-run, 0.01);
      edges.set(key, steep > FLAT && steep < WALL ? [ax, az, bx, bz, (ay + by) / 2, nx, nz, steep] : null);
    }
  }
  return new Float32Array([...edges.values()].flatMap((e) => e ?? []));
}
