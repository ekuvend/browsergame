import earcut from 'earcut';
import { RawChunk, XY, type Manifest } from '../format';
import { lookOf, ROOF_SNOW } from './buildings';
import { chimneys, dressWall, eaves } from './details';
import { ColliderBuilder, MeshBuilder, STYLE, type Rgb } from './mesh';

const HOLE = 0x8000;
/** Walls taller than this need no collider higher up. */
const TOUCH = 9;
/** Too steep for snow to stay. */
const STEEP = 0.45;
const SPIRE: Rgb = [92, 104, 100];

/** Buildings with measured walls and roof planes (LOD2). */
export function addMeasured(raw: RawChunk, m: Manifest, mesh: MeshBuilder, col: ColliderBuilder): void {
  const xy = raw.get('lod_xy'), zq = raw.get('lod_z'), sizes = raw.get('lod_n');
  const faces = raw.get('lod_faces'), kinds = raw.get('lod_kind');
  const ground = raw.get('lod_g'), floors = raw.get('lod_floor');
  const height = (i: number) => zq[i] / m.heightScale + m.heightBase;
  let ring = 0, pt = 0;
  for (let b = 0; b < faces.length; b++) {
    // First pass: the span of this building in points and height.
    const ring0 = ring, pt0 = pt;
    let y0 = Infinity, top = -Infinity;
    for (let f = 0; f < faces[b]; f++)
      do {
        for (const end = pt + (sizes[ring] & ~HOLE); pt < end; pt++) {
          y0 = Math.min(y0, height(pt));
          top = Math.max(top, height(pt));
        }
        ring++;
      } while (ring < sizes.length && sizes[ring] & HOLE);
    const floor = floors[b] / m.heightScale + m.heightBase;
    const { color, style } = lookOf(m.buildingKinds[kinds[b]], xy[pt0 * 2], xy[pt0 * 2 + 1], top - floor,
      raw.cx * m.chunkSize + xy[pt0 * 2] * XY, raw.cz * m.chunkSize + xy[pt0 * 2 + 1] * XY);

    ring = ring0;
    pt = pt0;
    for (let f = 0; f < faces[b]; f++) {
      const p: number[] = [], g: number[] = [], holes: number[] = [];
      const outer = sizes[ring];
      do {
        if (p.length) holes.push(p.length / 3);
        for (const end = pt + (sizes[ring] & ~HOLE); pt < end; pt++) {
          p.push(xy[pt * 2] * XY, height(pt), xy[pt * 2 + 1] * XY);
          g.push(ground[pt] / m.heightScale + m.heightBase - floor);
        }
        ring++;
      } while (ring < sizes.length && sizes[ring] & HOLE);
      addFace(p, g, outer, holes, y0, floor, color, style, mesh, col);
    }
  }
}

/** One flat face: points x, y, z; the first `outer` of them are its outline. */
function addFace(p: number[], g: number[], outer: number, holes: number[], y0: number, floor: number, color: Rgb, style: number,
                 mesh: MeshBuilder, col: ColliderBuilder): void {
  // Newell normal. The source winds faces counter-clockwise seen from outside.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0, j = outer - 1; i < outer; j = i++) {
    const [ax, ay, az, bx, by, bz] = [p[j * 3], p[j * 3 + 1], p[j * 3 + 2], p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    nx += (ay - by) * (az + bz);
    ny += (az - bz) * (ax + bx);
    nz += (ax - bx) * (ay + by);
  }
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-3) return;
  nx /= l; ny /= l; nz /= l;

  const isWall = Math.abs(ny) < 0.1;
  const h = Math.hypot(nx, nz);
  // Along the wall, to the right seen from outside.
  const ux = isWall ? nz / h : 0, uz = isWall ? -nx / h : 0;
  const n = p.length / 3, flat: number[] = [];
  let g0 = 0, g1 = 0;
  let u0 = Infinity, u1 = -Infinity, top = -Infinity, low = Infinity;
  for (let i = 0; i < n; i++) {
    const u = p[i * 3] * ux + p[i * 3 + 2] * uz;
    if (isWall) flat.push(u, p[i * 3 + 1]);
    else flat.push(p[i * 3], -p[i * 3 + 2] * Math.sign(ny));
    if (u < u0) [u0, g0] = [u, g[i]];
    if (u > u1) [u1, g1] = [u, g[i]];
    top = Math.max(top, p[i * 3 + 1]);
    low = Math.min(low, p[i * 3 + 1]);
  }
  const [c, s]: [Rgb, number] = isWall ? [color, style] : ny > STEEP ? [ROOF_SNOW, STYLE.snow] : [ny > 0 ? SPIRE : color, STYLE.plain];
  const base = mesh.count;
  for (let i = 0; i < n; i++)
    mesh.vertex(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], nx, ny, nz, c, s,
      isWall ? flat[i * 2] - u0 : 0, isWall ? p[i * 3 + 1] - floor : 0, isWall ? u1 - u0 : 0, isWall ? top - floor : 0, g0, g1);
  const t = earcut(flat, holes);
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, d] = [t[i], t[i + 1], t[i + 2]];
    const ccw = (flat[b * 2] - flat[a * 2]) * (flat[d * 2 + 1] - flat[a * 2 + 1])
      - (flat[d * 2] - flat[a * 2]) * (flat[b * 2 + 1] - flat[a * 2 + 1]) > 0;
    mesh.tri(base + a, base + (ccw ? b : d), base + (ccw ? d : b));
  }

  const homes = style === STYLE.homes || style === STYLE.timber || style === STYLE.panel;
  if (homes && !isWall && ny > STEEP && ny < 0.985 && !holes.length) {
    chimneys(mesh, p, outer, nx, nz);
    eaves(mesh, p, outer, nx, ny, nz, floor);
  }
  if (homes && isWall && low < y0 + 0.1 && !holes.length) dressWall(mesh, { x: ux * u0 + (p[0] - (p[0] * ux + p[2] * uz) * ux), z: uz * u0 + (p[2] - (p[0] * ux + p[2] * uz) * uz), ux, uz, nx: nx / h, nz: nz / h, len: u1 - u0, floor, top, high: top - floor, g0, g1 }, color, style);
  if (!isWall || low > y0 + 0.1) return;
  // Only what a car can touch: a plain board as wide as the foot of the wall.
  const y1 = Math.min(top, y0 + TOUCH);
  let a = -1, b = -1;
  for (let i = 0; i < outer; i++) {
    if (p[i * 3 + 1] > y0 + 0.1) continue;
    if (a < 0 || flat[i * 2] < flat[a * 2]) a = i;
    if (b < 0 || flat[i * 2] > flat[b * 2]) b = i;
  }
  const [ax, az, bx, bz] = [p[a * 3], p[a * 3 + 2], p[b * 3], p[b * 3 + 2]];
  col.quad(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
}
