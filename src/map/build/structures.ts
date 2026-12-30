import { RawChunk, XY, type Manifest } from '../format';
import { ROOF_SNOW } from './buildings';
import { ColliderBuilder, MeshBuilder, STYLE, type Rgb } from './mesh';

const BARRIER_LOOK: Record<string, [Rgb, number]> = {
  fence: [[92, 96, 98], STYLE.fence], wall: [[150, 144, 134], STYLE.plain], retaining_wall: [[140, 138, 132], STYLE.plain],
  city_wall: [[158, 152, 138], STYLE.stone], guard_rail: [[164, 168, 172], STYLE.plain], hedge: [[84, 82, 72], STYLE.plain],
};

/** Left normals of a polyline, mitred at the joints. */
function offsets(p: ArrayLike<number>, a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i < b; i++) {
    const q = Math.max(a, i - 1), r = Math.min(b - 1, i + 1);
    const d1x = p[i * 2] - p[q * 2], d1z = p[i * 2 + 1] - p[q * 2 + 1];
    const d2x = p[r * 2] - p[i * 2], d2z = p[r * 2 + 1] - p[i * 2 + 1];
    const l1 = Math.hypot(d1x, d1z) || Infinity, l2 = Math.hypot(d2x, d2z) || Infinity;
    let nx = d1z / l1 + d2z / l2, nz = -(d1x / l1 + d2x / l2);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    const c = l1 < Infinity ? (nx * d1z - nz * d1x) / l1 : 1;
    const k = 1 / Math.max(c, 0.5);
    out.push(nx * k, nz * k);
  }
  return out;
}

export function addBarriers(raw: RawChunk, m: Manifest, solid: MeshBuilder, fence: MeshBuilder, col: ColliderBuilder): void {
  const xy = raw.get('bar_xy'), zq = raw.get('bar_z'), kinds = raw.get('bar_kind');
  raw.parts('bar', (a, b, i) => {
    const [name, height, thick] = m.barrierKinds[kinds[i]];
    const [color, style] = BARRIER_LOOK[name];
    const mesh = style === STYLE.fence ? fence : solid;
    const off = offsets(xy, a, b);
    const t = thick / 2;
    let run = 0;
    for (let k = a; k < b - 1; k++) {
      const ax = xy[k * 2] * XY, az = xy[k * 2 + 1] * XY, bx = xy[k * 2 + 2] * XY, bz = xy[k * 2 + 3] * XY;
      const ya = zq[k] / m.heightScale + m.heightBase, yb = zq[k + 1] / m.heightScale + m.heightBase;
      const o = (k - a) * 2;
      const lax = off[o] * t, laz = off[o + 1] * t, lbx = off[o + 2] * t, lbz = off[o + 3] * t;
      const lift = name === 'guard_rail' ? 0.4 : -0.3;
      mesh.wall(bx + lbx, bz + lbz, ax + lax, az + laz, yb + lift, ya + lift, yb + height, ya + height, color, style, run);
      mesh.wall(ax - lax, az - laz, bx - lbx, bz - lbz, ya + lift, yb + lift, ya + height, yb + height, color, style, run);
      if (thick > 0.1) {
        const v = [
          mesh.vertex(ax + lax, ya + height, az + laz, 0, 1, 0, ROOF_SNOW, STYLE.snow),
          mesh.vertex(ax - lax, ya + height, az - laz, 0, 1, 0, ROOF_SNOW, STYLE.snow),
          mesh.vertex(bx - lbx, yb + height, bz - lbz, 0, 1, 0, ROOF_SNOW, STYLE.snow),
          mesh.vertex(bx + lbx, yb + height, bz + lbz, 0, 1, 0, ROOF_SNOW, STYLE.snow),
        ];
        mesh.tri(v[0], v[1], v[2]);
        mesh.tri(v[0], v[2], v[3]);
      }
      const y1 = Math.max(height, 0.8);
      for (const s of thick > 0.1 ? [1, -1] : [0])
        col.quad(ax + lax * s, ya - 0.5, az + laz * s, bx + lbx * s, yb - 0.5, bz + lbz * s,
          bx + lbx * s, yb + y1, bz + lbz * s, ax + lax * s, ya + y1, az + laz * s);
      run += Math.hypot(bx - ax, bz - az);
    }
  });
}

const DECK_THICK = 0.8;
const PARAPET = 0.9;
const DECK_TOP: Rgb = [116, 120, 128];
const CONCRETE: Rgb = [138, 138, 136];

export function addDecks(raw: RawChunk, m: Manifest, mesh: MeshBuilder, col: ColliderBuilder): void {
  const xy = raw.get('deck_xy'), zq = raw.get('deck_z'), w = raw.get('deck_w'), kind = raw.get('deck_kind');
  const parapet = raw.get('deck_parapet');
  raw.parts('deck', (a, b, i) => {
    const off = offsets(xy, a, b);
    const half = w[i] / 200 + 0.6;
    const at = (k: number, side: number) => {
      const o = (k - a) * 2;
      return [xy[k * 2] * XY + off[o] * half * side, xy[k * 2 + 1] * XY + off[o + 1] * half * side] as const;
    };
    const y = (k: number) => zq[k] / m.heightScale + m.heightBase + 0.03;
    const top = kind[i] ? CONCRETE : DECK_TOP;
    for (let k = a; k < b - 1; k++) {
      const [lx, lz] = at(k, 1), [rx, rz] = at(k, -1), [mx, mz] = at(k + 1, 1), [sx, sz] = at(k + 1, -1);
      const y0 = y(k), y1 = y(k + 1);
      for (const [dy, ny, c, style] of [[0, 1, top, kind[i] ? STYLE.snow : STYLE.road], [-DECK_THICK, -1, CONCRETE, STYLE.plain]] as const) {
        const v = [
          mesh.vertex(lx, y0 + dy, lz, 0, ny, 0, c, style, half, 0, half), mesh.vertex(rx, y0 + dy, rz, 0, ny, 0, c, style, -half, 0, half),
          mesh.vertex(sx, y1 + dy, sz, 0, ny, 0, c, style, -half, 0, half), mesh.vertex(mx, y1 + dy, mz, 0, ny, 0, c, style, half, 0, half),
        ];
        if (ny > 0) { mesh.tri(v[0], v[1], v[2]); mesh.tri(v[0], v[2], v[3]); }
        else { mesh.tri(v[0], v[2], v[1]); mesh.tri(v[0], v[3], v[2]); }
      }
      const lo = -DECK_THICK;
      // Bit 1 left, bit 2 right. Open where a side road joins.
      const both = kind[i] ? 0 : parapet[k] & parapet[k + 1];
      const upL = both & 1 ? PARAPET : 0, upR = both & 2 ? PARAPET : 0;
      mesh.wall(mx, mz, lx, lz, y1 + lo, y0 + lo, y1 + upL, y0 + upL, CONCRETE, STYLE.plain);
      mesh.wall(rx, rz, sx, sz, y0 + lo, y1 + lo, y0 + upR, y1 + upR, CONCRETE, STYLE.plain);
      if (upL) {
        mesh.wall(lx, lz, mx, mz, y0, y1, y0 + upL, y1 + upL, CONCRETE, STYLE.plain);
        col.quad(lx, y0 + lo, lz, mx, y1 + lo, mz, mx, y1 + upL, mz, lx, y0 + upL, lz);
      }
      if (upR) {
        mesh.wall(sx, sz, rx, rz, y1, y0, y1 + upR, y0 + upR, CONCRETE, STYLE.plain);
        col.quad(rx, y0 + lo, rz, sx, y1 + lo, sz, sx, y1 + upR, sz, rx, y0 + upR, rz);
      }
      col.quad(lx, y0, lz, rx, y0, rz, sx, y1, sz, mx, y1, mz);
    }
  });
}
