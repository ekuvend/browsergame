import type { MeshData } from './mesh';

/** Side of a piece of street that is shown or hidden as one, metres. */
export const CELL = 64;
/** Numbers per piece: first index, index count, then the box: low x, y, z, high x, y, z. */
export const CELL_STRIDE = 8;

/** Sorts the triangles of a chunk into squares, so that each can be left out on its own. */
export function splitCells(d: MeshData, size: number): Float32Array<ArrayBuffer> {
  const n = size / CELL, tris = d.index.length / 3, home = new Uint8Array(tris), counts = new Uint32Array(n * n), p = d.position;
  const clamp = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v / (CELL * 3))));
  for (let t = 0; t < tris; t++) {
    const [a, b, c] = [d.index[t * 3] * 3, d.index[t * 3 + 1] * 3, d.index[t * 3 + 2] * 3];
    counts[(home[t] = clamp(p[a + 2] + p[b + 2] + p[c + 2]) * n + clamp(p[a] + p[b] + p[c]))]++;
  }
  const next = new Uint32Array(n * n), index = new Uint32Array(d.index.length), used: number[] = [];
  for (let i = 1; i < n * n; i++) next[i] = next[i - 1] + counts[i - 1];
  const first = next.slice(), box = new Float32Array(n * n * 6);
  for (let i = 0; i < n * n; i++) box.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], i * 6);
  for (let t = 0; t < tris; t++) {
    const h = home[t], o = next[h]++ * 3;
    for (let k = 0; k < 3; k++) {
      const v = (index[o + k] = d.index[t * 3 + k]) * 3;
      for (let q = 0; q < 3; q++) {
        box[h * 6 + q] = Math.min(box[h * 6 + q], p[v + q]);
        box[h * 6 + 3 + q] = Math.max(box[h * 6 + 3 + q], p[v + q]);
      }
    }
  }
  d.index.set(index);
  for (let i = 0; i < n * n; i++) if (counts[i]) used.push(first[i] * 3, counts[i] * 3, ...box.subarray(i * 6, i * 6 + 6));
  return new Float32Array(used);
}
