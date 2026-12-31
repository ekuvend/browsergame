import { ROOF_SNOW } from './looks';
import { MeshBuilder, STYLE, type Rgb } from './mesh';
import { dice } from './room';

const BRICK: Rgb = [128, 84, 68];
const TIN: Rgb = [112, 116, 118];
const ICE: Rgb = [196, 216, 232];
type P3 = [number, number, number];

/** Four corners in ring order, facing the side that `out` points to. */
export function quad(mesh: MeshBuilder, a: P3, b: P3, c: P3, d: P3, out: P3, color: Rgb, style: number = STYLE.plain): void {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let n: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1, flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
  n = n.map((k) => (k / l) * (flip ? -1 : 1)) as P3;
  const [i, j, k, m] = [a, b, c, d].map((p) => mesh.vertex(...p, ...n, color, style));
  if (flip) {
    mesh.tri(i, k, j);
    mesh.tri(i, m, k);
  } else {
    mesh.tri(i, j, k);
    mesh.tri(i, k, m);
  }
}

/** Upright box turned to direction u. Its top may carry snow. */
export function block(mesh: MeshBuilder, x: number, z: number, ux: number, uz: number, hu: number, hv: number, y0: number, y1: number, color: Rgb, snow = true, floor = false): void {
  const c = (a: number, b: number, y: number): P3 => [x + ux * hu * a - uz * hv * b, y, z + uz * hu * a + ux * hv * b];
  quad(mesh, c(1, -1, y0), c(1, 1, y0), c(1, 1, y1), c(1, -1, y1), [ux, 0, uz], color);
  quad(mesh, c(-1, -1, y0), c(-1, 1, y0), c(-1, 1, y1), c(-1, -1, y1), [-ux, 0, -uz], color);
  quad(mesh, c(-1, 1, y0), c(1, 1, y0), c(1, 1, y1), c(-1, 1, y1), [-uz, 0, ux], color);
  quad(mesh, c(-1, -1, y0), c(1, -1, y0), c(1, -1, y1), c(-1, -1, y1), [uz, 0, -ux], color);
  quad(mesh, c(-1, -1, y1), c(1, -1, y1), c(1, 1, y1), c(-1, 1, y1), [0, 1, 0], snow ? ROOF_SNOW : color, snow ? STYLE.snow : STYLE.plain);
  if (floor) quad(mesh, c(-1, -1, y0), c(1, -1, y0), c(1, 1, y0), c(-1, 1, y0), [0, -1, 0], color);
}

/** The two ends of the level edge at the top or foot of a roof face. */
function levelEdge(p: number[], outer: number, top: boolean): [number, number] | null {
  let y = top ? -Infinity : Infinity;
  for (let i = 0; i < outer; i++) y = top ? Math.max(y, p[i * 3 + 1]) : Math.min(y, p[i * 3 + 1]);
  for (let i = 0, j = outer - 1; i < outer; j = i++)
    if (Math.abs(p[i * 3 + 1] - y) < 0.06 && Math.abs(p[j * 3 + 1] - y) < 0.06 && Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 2] - p[j * 3 + 2]) > 3.5) return [j, i];
  return null;
}

/** Brick stacks beside the ridge. Heat comes from stoves in the old houses. */
export function chimneys(mesh: MeshBuilder, p: number[], outer: number, nx: number, nz: number): void {
  // Both sides of a roof share the ridge; only one of them builds.
  if (nx < -1e-3 || (Math.abs(nx) <= 1e-3 && nz < 0)) return;
  const e = levelEdge(p, outer, true);
  if (!e) return;
  const [a, b] = e, ax = p[a * 3], az = p[a * 3 + 2], dx = p[b * 3] - ax, dz = p[b * 3 + 2] - az, len = Math.hypot(dx, dz), y = p[a * 3 + 1], h = Math.hypot(nx, nz);
  if (h < 0.1) return;
  const count = Math.min(4, Math.max(1, Math.round(len / 13)));
  for (let i = 0; i < count; i++) {
    const t = (i + 0.3 + 0.4 * dice(ax + i, az, 21)) / count, big = 0.32 + 0.3 * dice(ax, az + i, 22);
    const x = ax + dx * t + (nx / h) * 0.55, z = az + dz * t + (nz / h) * 0.55, top = y + 0.75 + 0.5 * dice(ax, az, 23);
    block(mesh, x, z, dx / len, dz / len, big, 0.27, y - 1.4, top, BRICK, false);
    block(mesh, x, z, dx / len, dz / len, big + 0.06, 0.33, top, top + 0.10, TIN);
    if (dice(ax + i, az, 24) < 0.24) mesh.smoke.push(x, top + 0.1, z);
  }
}

/** Roof edge past the wall, with a gutter board and icicles. */
export function eaves(mesh: MeshBuilder, p: number[], outer: number, nx: number, ny: number, nz: number, floor: number): void {
  const e = levelEdge(p, outer, false), h = Math.hypot(nx, nz);
  if (!e || h < 0.15) return;
  const [i, j] = e, a: P3 = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], b: P3 = [p[j * 3], p[j * 3 + 1], p[j * 3 + 2]];
  if (a[1] < floor + 1.8) return;
  const ox = nx / h, oz = nz / h, reach = 0.36, drop = (reach * h) / ny, thick = 0.16;
  const out = (q: P3, down: number, far = reach): P3 => [q[0] + ox * far, q[1] - drop * (far / reach) - down, q[2] + oz * far];
  quad(mesh, a, b, out(b, 0), out(a, 0), [nx, ny, nz], ROOF_SNOW, STYLE.snow);
  quad(mesh, out(a, 0), out(b, 0), out(b, thick), out(a, thick), [ox, 0, oz], TIN);
  quad(mesh, out(a, thick), out(b, thick), [b[0], b[1] - drop - thick, b[2]], [a[0], a[1] - drop - thick, a[2]], [0, -1, 0], [70, 66, 62]);
  if (a[1] > floor + 15) return;
  const dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
  for (let s = 0.3; s < len - 0.2; s += 0.34) {
    const x = a[0] + ux * s, z = a[2] + uz * s;
    // They grow in clusters, where the roof leaks heat.
    const cluster = dice(Math.round(x / 2.5) * 2.5, Math.round(z / 2.5) * 2.5, 31);
    if (cluster > 0.42 || dice(x, z, 32) > 0.75) continue;
    const l = 0.12 + 0.65 * dice(x * 3, z * 3, 33) ** 2, r = 0.018 + l * 0.04, y = a[1] + ((b[1] - a[1]) * s) / len - drop - thick;
    const cx = x + ox * (reach - 0.03), cz = z + oz * (reach - 0.03), ring: P3[] = [[cx + ux * r, y, cz + uz * r], [cx - ux * r, y, cz - uz * r], [cx + ox * r, y, cz + oz * r]], tip: P3 = [cx, y - l, cz];
    for (const [q, w, side] of [[ring[0], ring[2], [ux + ox, 0, uz + oz]], [ring[2], ring[1], [ox - ux, 0, oz - uz]]] as [P3, P3, P3][]) {
      const u = [w[0] - q[0], w[1] - q[1], w[2] - q[2]], v = [tip[0] - q[0], tip[1] - q[1], tip[2] - q[2]];
      const flip = (u[1] * v[2] - u[2] * v[1]) * side[0] + (u[0] * v[1] - u[1] * v[0]) * side[2] < 0, k = Math.hypot(side[0], side[2]);
      const [m, n, o] = [q, w, tip].map((c) => mesh.vertex(...c, side[0] / k, 0, side[2] / k, ICE, STYLE.plain));
      mesh.tri(m, flip ? o : n, flip ? n : o);
    }
  }
}

export interface Wall {
  /** Left lower corner seen from outside, direction to the right, outward normal. */
  x: number; z: number; ux: number; uz: number; nx: number; nz: number;
  len: number; floor: number; top: number; high: number;
  /** Ground at both ends, above the ground floor. */
  g0: number; g1: number;
}

/** Rain pipes on every longer house wall, balconies on blocks of flats.
 *  The balcony grid follows the window grid of the facade shader. */
export function dressWall(mesh: MeshBuilder, w: Wall, color: Rgb, style: number): void {
  if (w.len < 6 || w.high < 4) return;
  const at = (u: number, out: number): [number, number] => [w.x + w.ux * u + w.nx * out, w.z + w.uz * u + w.nz * out];
  for (const u of w.len > 22 ? [0.35, w.len - 0.35] : [w.len - 0.35]) {
    const [x, z] = at(u, 0.09), low = w.floor + w.g0 + (w.g1 - w.g0) * (u / w.len);
    if (low < w.floor - 20) continue;
    block(mesh, x, z, w.ux, w.uz, 0.055, 0.055, low - 0.2, w.top - 0.25, TIN, false);
  }
  if (style !== STYLE.panel || w.len < 14) return;
  const BASE = 0.55, floors = Math.max(1, Math.floor((w.high - 0.35 - BASE) / 2.75)), fh = Math.max((w.high - 0.35 - BASE) / floors, 1.9);
  const cols = Math.max(1, Math.floor(w.len / 3.2)), cw = w.len / cols, step = 3 + Math.floor(dice(w.x, w.z, 41) * 2);
  const shade: Rgb = color.map((c, i) => Math.round(c * (dice(w.x, w.z, 42) > 0.5 ? 0.82 : [1.05, 0.92, 0.8][i]))) as unknown as Rgb;
  for (let c = 1; c < cols - 1; c += step)
    for (let f = 1; f < floors; f++) {
      const y = w.floor + BASE + f * fh - 0.05, half = cw * 0.44, [x, z] = at((c + 0.5) * cw, 0.55);
      block(mesh, x, z, w.ux, w.uz, half, 0.55, y - 0.15, y, [150, 148, 142], true, true);
      const [fx, fz] = at((c + 0.5) * cw, 1.07);
      block(mesh, fx, fz, w.ux, w.uz, half, 0.03, y, y + 1.02, shade);
      for (const s of [-1, 1]) {
        const [sx, sz] = at((c + 0.5) * cw + s * (half - 0.03), 0.52);
        block(mesh, sx, sz, w.ux, w.uz, 0.03, 0.52, y, y + 1.02, shade);
      }
    }
}

/** How wide a wall is at height y. `flat` holds u, y of its outline. */
export function widthAt(flat: number[], outer: number, y: number): number {
  const cut: number[] = [];
  for (let i = 0, j = outer - 1; i < outer; j = i++) {
    const a = flat[j * 2 + 1], b = flat[i * 2 + 1];
    if (a > y !== b > y) cut.push(flat[j * 2] + ((flat[i * 2] - flat[j * 2]) * (y - a)) / (b - a));
  }
  cut.sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i + 1 < cut.length; i += 2) sum += cut[i + 1] - cut[i];
  return sum;
}

/** Attic windows in the gable, below its tip. */
export function gableWindows(mesh: MeshBuilder, flat: number[], outer: number, eave: number, top: number, p: number[], ux: number, uz: number, nx: number, nz: number): void {
  let mid = 0, n = 0;
  for (let i = 0; i < outer; i++) if (flat[i * 2 + 1] > top - 0.1) (mid += flat[i * 2]), n++;
  mid /= n;
  const ox = p[0] - ux * flat[0] + nx * 0.03, oz = p[2] - uz * flat[0] + nz * 0.03, seed = 3 + 5 * dice(p[0], p[2], 51);
  for (let y = eave + 1.25; y < top - 1.4; y += 2.8) {
    const wide = widthAt(flat, outer, y + 0.8), count = wide > 9 ? 3 : wide > 5 ? 2 : wide > 2 ? 1 : 0;
    for (let i = 0; i < count; i++) {
      const u = mid + (i - (count - 1) / 2) * 2.3, half = 0.42, high = 0.62;
      const at = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => mesh.vertex(ox + ux * (u + a * (half + 0.1)), y + b * (high + 0.1), oz + uz * (u + a * (half + 0.1)), nx, 0, nz, [seed * 20, 0, 0], STYLE.pane, a * (half + 0.1), b * (high + 0.1), half, high));
      mesh.tri(at[0], at[1], at[2]);
      mesh.tri(at[0], at[2], at[3]);
    }
  }
}
