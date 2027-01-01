import * as THREE from 'three';

/** Triangles of a car in its own space; snow lies only on those marked. */
export interface Skin { position: ArrayLike<number>; index: ArrayLike<number>; holds: boolean }

const CELL = 0.025;
/** How thick it gets, over what width the rim rounds off, and how far it has crept back from the edges, m. */
const THICK = 0.038, RIM = 0.075, BACK = 0.045;

function noise(x: number, y: number): number {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

/** The sheet of snow on roof and boot, as a body with a rounded rim. Nothing lies in front of `front` (the warm bonnet). */
export function snowCover(skins: Skin[], front: number): THREE.BufferGeometry | null {
  const box = { x0: Infinity, x1: -Infinity, z0: front, z1: -Infinity };
  for (const s of skins) if (s.holds) for (let i = 0; i < s.position.length; i += 3) {
    box.x0 = Math.min(box.x0, s.position[i]);
    box.x1 = Math.max(box.x1, s.position[i]);
    box.z1 = Math.max(box.z1, s.position[i + 2]);
  }
  const w = Math.ceil((box.x1 - box.x0) / CELL) + 5, h = Math.ceil((box.z1 - box.z0) / CELL) + 5;
  if (!Number.isFinite(w * h) || w * h > 60000) return null;
  // Looking straight down: what is on top, and does snow hold there?
  const top = new Float32Array(w * h).fill(-Infinity), holds = new Uint8Array(w * h);
  for (const { position: p, index, holds: can } of skins) for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const gx = (k: number) => (p[k] - box.x0) / CELL + 2, gz = (k: number) => (p[k + 2] - box.z0) / CELL + 2;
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
        holds[k] = can && level && y > 0.75 ? 1 : 0;
      }
  }
  // Shut lines and trim are narrow: snow bridges them.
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
  // Distance to the edge, in two sweeps.
  const edge = new Float32Array(w * h);
  for (let k = 0; k < edge.length; k++) edge[k] = holds[k] ? 1e3 : 0;
  const near = (k: number, d: number, far: number) => { if (k + d >= 0 && k + d < edge.length) edge[k] = Math.min(edge[k], edge[k + d] + far); };
  for (let k = 0; k < edge.length; k++) for (const [d, f] of [[-1, 1], [-w, 1], [-w - 1, 1.414], [-w + 1, 1.414]]) near(k, d, f);
  for (let k = edge.length - 1; k >= 0; k--) for (const [d, f] of [[1, 1], [w, 1], [w + 1, 1.414], [w - 1, 1.414]]) near(k, d, f);

  const high = (i: number, j: number) => {
    const x = i * CELL, z = j * CELL, d = edge[j * w + i] * CELL - BACK * (0.15 + 1.1 * noise(x * 7, z * 7) + 0.25 * noise(x * 24 + 9, z * 24)), u = Math.min(1, d / RIM);
    // Wind left it thinner in front, with soft waves and some lumps.
    return d <= 0 ? 0 : Math.sqrt(1 - (1 - u) ** 2) * THICK * (0.62 + 0.55 * noise(x * 2.6 + 3, z * 1.9) + 0.16 * (noise(x * 13, z * 11) - 0.5) * u);
  };
  const t = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) t[j * w + i] = high(i, j);
  const id = new Int32Array(w * h).fill(-1), position: number[] = [], out: number[] = [];
  const vertex = (k: number) => {
    if (id[k] < 0) {
      id[k] = position.length / 3;
      const i = k % w, j = (k - i) / w;
      // The rim dips just under the paint, so no gap shows.
      position.push(box.x0 + (i - 2) * CELL, top[k] + (t[k] || -0.006), box.z0 + (j - 2) * CELL);
    }
    return id[k];
  };
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const k = j * w + i, four = [k, k + 1, k + w, k + w + 1];
    if (!four.some((q) => t[q] > 0) || four.some((q) => !holds[q])) continue;
    const [a, b, c, d] = four.map(vertex);
    out.push(a, c, b, b, c, d);
  }
  if (!out.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(out);
  g.computeVertexNormals();
  return g;
}
