import earcut from 'earcut';
import { RawChunk, XY, type Manifest } from '../format';
import { ColliderBuilder, MeshBuilder, STYLE, type Rgb } from './mesh';

type Ring = number[]; // x, z, x, z ...
/** Half plane a*x + b*z + c >= 0. */
type Plane = [number, number, number];

const PLASTER: Rgb[] = [[214, 196, 160], [201, 178, 142], [190, 120, 96], [170, 182, 160], [205, 205, 198], [222, 206, 176], [160, 170, 182], [198, 160, 120]];
const OLD_TOWN: Rgb[] = [[226, 206, 166], [214, 190, 150], [206, 154, 122], [224, 216, 200], [196, 204, 184], [230, 220, 190], [204, 178, 160]];
const PANEL: Rgb[] = [[176, 174, 168], [188, 180, 164], [160, 162, 164], [196, 186, 168], [170, 160, 150]];
const TIMBER: Rgb[] = [[122, 138, 116], [168, 142, 96], [140, 98, 78], [112, 126, 140], [186, 172, 138], [150, 134, 112]];
const METAL: Rgb[] = [[142, 150, 158], [170, 172, 172], [120, 130, 142], [158, 146, 134]];
const GLASS: Rgb[] = [[120, 134, 146], [150, 156, 160], [104, 116, 128], [176, 172, 164]];
const LIMESTONE: Rgb[] = [[168, 164, 152], [206, 200, 186]];
export const ROOF_SNOW: Rgb = [232, 238, 246];

const LOOK: Record<string, [Rgb[], number]> = {
  generic: [PLASTER, STYLE.homes], apartments: [PANEL, STYLE.homes], house: [TIMBER, STYLE.homes],
  commercial: [GLASS, STYLE.office], industrial: [METAL, STYLE.hall], garage: [METAL, STYLE.plain],
  civic: [PLASTER, STYLE.homes], sacral: [LIMESTONE, STYLE.stone], canopy: [METAL, STYLE.plain],
};

/** Wall colour and window style. The seed keeps them stable between visits.
 *  The map has no facade data, so this follows the usual look of each district:
 *  plaster in the Old Town, timber in the low wooden suburbs, panels on tall flats. */
export function lookOf(kind: string, seedX: number, seedZ: number, height: number, x = 1e4, z = 1e4): { color: Rgb; style: number } {
  let [palette, look] = LOOK[kind] ?? LOOK.generic;
  const seed = Math.abs(Math.imul(seedX | 0, 73856093) ^ Math.imul(seedZ | 0, 19349663));
  const oldTown = Math.hypot(x + 60, z + 60) < 520;
  if (look === STYLE.homes && oldTown) palette = OLD_TOWN;
  else if (look === STYLE.homes && kind !== 'civic') {
    if (height > 14.5) [palette, look] = [PANEL, STYLE.panel];
    else if (height < 11 && (kind === 'house' || seed % 5 < 3)) [palette, look] = [TIMBER, STYLE.timber];
  }
  return { color: palette[(seed >> 3) % palette.length], style: height < 2.6 ? STYLE.plain : look };
}

/** Sutherland–Hodgman against one half plane. */
function clip(ring: Ring, [a, b, c]: Plane): Ring {
  const out: Ring = [];
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j], az = ring[j + 1], bx = ring[i], bz = ring[i + 1];
    const da = a * ax + b * az + c, db = a * bx + b * bz + c;
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push(ax + (bx - ax) * t, az + (bz - az) * t);
    }
    if (db >= 0) out.push(bx, bz);
  }
  return out;
}

/** Smallest box around the ring, tried along every edge. u is the long side. */
function orientedBox(ring: Ring) {
  let best = { area: Infinity, ux: 1, uz: 0, cx: 0, cz: 0, L: 1, W: 1 };
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    let ux = ring[i] - ring[j], uz = ring[i + 1] - ring[j + 1];
    const l = Math.hypot(ux, uz);
    if (l < 0.5) continue;
    ux /= l;
    uz /= l;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < ring.length; k += 2) {
      const u = ring[k] * ux + ring[k + 1] * uz, v = -ring[k] * uz + ring[k + 1] * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area >= best.area - 1e-6) continue;
    const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
    best = { area, ux, uz, cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, L: (u1 - u0) / 2, W: (v1 - v0) / 2 };
    if (best.W > best.L) best = { ...best, ux: -uz, uz: ux, L: best.W, W: best.L };
  }
  return best;
}

/** Roof as convex cells, each with its own linear height (0 at the eaves). */
function roofCells(shape: string, ring: Ring, rh: number): { planes: Plane[]; height: Plane }[] {
  const { ux, uz, cx, cz, L, W } = orientedBox(ring);
  // Linear form p*u + q*v + r in box coordinates, back in x, z.
  const lin = (p: number, q: number, r: number): Plane => {
    const a = p * ux - q * uz, b = p * uz + q * ux;
    return [a, b, r - a * cx - b * cz];
  };
  const k = rh / W;
  switch (shape) {
    case 'gabled':
      return [1, -1].map((s) => ({ planes: [lin(0, s, 0)], height: lin(0, -s * k, rh) }));
    case 'skillion':
      return [{ planes: [], height: lin(0, k / 2, rh / 2) }];
    case 'round': {
      const cells = [], n = 6;
      const h = (v: number) => rh * Math.sqrt(Math.max(0, 1 - (v / W) ** 2));
      for (let i = 0; i < n; i++) {
        const a = -W + (2 * W * i) / n, b = a + (2 * W) / n, g = (h(b) - h(a)) / (b - a);
        cells.push({
          planes: [...(i ? [lin(0, 1, -a)] : []), ...(i < n - 1 ? [lin(0, -1, b)] : [])],
          height: lin(0, g, h(a) - g * a),
        });
      }
      return cells;
    }
    case 'hipped':
      return [
        ...[1, -1].map((s) => ({
          planes: [lin(0, s, 0), lin(-1, s, L - W), lin(1, s, L - W)],
          height: lin(0, -s * k, rh),
        })),
        ...[1, -1].map((s) => ({
          planes: [lin(s, -1, W - L), lin(s, 1, W - L)],
          height: lin(-s * k, 0, L * k),
        })),
      ];
    case 'pyramidal':
      return [
        ...[1, -1].map((s) => ({ planes: [lin(1 / L, s / W, 0), lin(-1 / L, s / W, 0)], height: lin(0, -s * k, rh) })),
        ...[1, -1].map((s) => ({ planes: [lin(s / L, 1 / W, 0), lin(s / L, -1 / W, 0)], height: lin((-s * rh) / L, 0, rh) })),
      ];
    default:
      return [{ planes: [], height: [0, 0, 0] }];
  }
}

export function addBuildings(raw: RawChunk, m: Manifest, mesh: MeshBuilder, col: ColliderBuilder): void {
  const xy = raw.get('bld_xy');
  const sizes = raw.get('bld_n');
  const per = raw.get('bld_rings');
  const attr = raw.get('bld_attr');
  const levels = raw.get('bld_g'), floors = raw.get('bld_floor');
  let ringAt = 0, pt = 0;
  for (let b = 0; b < per.length; b++) {
    const rings: Ring[] = [];
    const first = pt;
    for (let r = 0; r < per[b]; r++) {
      const ring: Ring = [];
      const n = sizes[ringAt++];
      for (let i = 0; i < n; i++, pt++) ring.push(xy[pt * 2] * XY, xy[pt * 2 + 1] * XY);
      rings.push(ring);
    }
    const h = (v: number) => v / m.heightScale + m.heightBase;
    const y0 = h(attr[b * 4]), top = h(attr[b * 4 + 1]), rh = attr[b * 4 + 2] / m.heightScale;
    const raised = y0 > h(floors[b]) + 1; // a part that starts higher up
    const floor = raised ? y0 : h(floors[b]);
    const near = groundNear(rings, (i) => (raised ? -50 : h(levels[first + i]) - floor));
    const shape = m.roofShapes[attr[b * 4 + 3] & 255];
    const kind = m.buildingKinds[attr[b * 4 + 3] >> 8];
    const { color, style } = lookOf(kind, rings[0][0] * 64, rings[0][1] * 64, top - floor,
      raw.cx * m.chunkSize + rings[0][0], raw.cz * m.chunkSize + rings[0][1]);
    const pitched = shape !== 'flat' && rings.length === 1;
    const eave = pitched ? top - rh : top;

    const cells = pitched ? roofCells(shape, rings[0], rh) : [{ planes: [], height: [0, 0, 0] as Plane }];
    for (const { planes, height } of cells) {
      const ring = planes.reduce(clip, rings[0]);
      if (ring.length < 6) continue;
      const y = (x: number, z: number) => eave + Math.max(0, height[0] * x + height[1] * z + height[2]);
      const flat = ring.concat(...(pitched ? [] : rings.slice(1)));
      const holes: number[] = [];
      if (!pitched) for (let r = 1, at = rings[0].length / 2; r < rings.length; at += rings[r++].length / 2) holes.push(at);
      const l = Math.hypot(height[0], 1, height[1]);
      const base = mesh.count;
      for (let i = 0; i < flat.length; i += 2)
        mesh.vertex(flat[i], y(flat[i], flat[i + 1]), flat[i + 1], -height[0] / l, 1 / l, -height[1] / l, ROOF_SNOW, STYLE.snow);
      const t = earcut(flat, holes);
      for (let i = 0; i < t.length; i += 3) {
        const [p, q, r] = [t[i] * 2, t[i + 1] * 2, t[i + 2] * 2];
        const up = (flat[q + 1] - flat[p + 1]) * (flat[r] - flat[p]) - (flat[q] - flat[p]) * (flat[r + 1] - flat[p + 1]) > 0;
        mesh.tri(base + t[i], base + t[up ? i + 1 : i + 2], base + t[up ? i + 2 : i + 1]);
      }

      for (const [ri, wallRing] of (pitched ? [ring] : rings).entries()) {
        const facing = area(wallRing) > 0 === (ri === 0);
        for (let i = 0, j = wallRing.length - 2; i < wallRing.length; j = i, i += 2) {
          let ax = wallRing[j], az = wallRing[j + 1], bx = wallRing[i], bz = wallRing[i + 1];
          // Edges made by the roof split are inside the house: no wall there.
          if (planes.some(([a, b2, c]) => Math.abs(a * ax + b2 * az + c) < 1e-4 && Math.abs(a * bx + b2 * bz + c) < 1e-4)) continue;
          if (!facing) [ax, az, bx, bz] = [bx, bz, ax, az];
          mesh.wall(ax, az, bx, bz, y0, y0, y(ax, az), y(bx, bz), color, style, 0, undefined, floor, eave - floor,
            near(ax, az), near(bx, bz));
        }
      }
    }
    // Only what a car can touch.
    const ground = y0 < h(attr[b * 4]) + 0.01 && kind !== 'canopy';
    if (!ground) continue;
    const y1 = Math.min(top, y0 + 9);
    for (const ring of rings)
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
        col.quad(ring[j], y0, ring[j + 1], ring[i], y0, ring[i + 1], ring[i], y1, ring[i + 1], ring[j], y1, ring[j + 1]);
  }
}

/** Signed area; positive when a walk along the ring keeps the inside on the left seen with z down. */
function area(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) s += r[i] * r[j + 1] - r[j] * r[i + 1];
  return s;
}

/** Ground level at a wall corner, from the nearest corner of the footprint.
 *  Roof cells add corners of their own, on the line between two real ones. */
function groundNear(rings: Ring[], level: (point: number) => number): (x: number, z: number) => number {
  return (x, z) => {
    let best = Infinity, out = 0, base = 0;
    for (const r of rings) {
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const dx = r[i * 2] - r[j * 2], dz = r[i * 2 + 1] - r[j * 2 + 1];
        const t = Math.min(1, Math.max(0, ((x - r[j * 2]) * dx + (z - r[j * 2 + 1]) * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(x - r[j * 2] - t * dx, z - r[j * 2 + 1] - t * dz);
        if (d < best) {
          best = d;
          out = level(base + j) * (1 - t) + level(base + i) * t;
        }
      }
      base += n;
    }
    return out;
  };
}
