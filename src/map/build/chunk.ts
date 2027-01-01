import { parseChunk, RawChunk, XY, type Manifest } from '../format';
import { addBuildings } from './buildings';
import { addShrubs } from './shrubs';
import { findEaves } from './eaves';
import { addMeasured } from './measured';
import { buildMarks, type MarkData } from './marks';
import { addCaps, buildLedges, type LedgeData } from './ledges';
import { buildMask } from './mask';
import { ColliderBuilder, MeshBuilder, type MeshData } from './mesh';
import { addFurniture } from './furniture';
import { buildLanes, type LaneData } from './lanes';
import { addTramWires } from './overhead';
import { parkCars } from './parked';
import { addPlatforms, addTops, blockPlatforms, platformPosts, type PlatformData } from './platforms';
import { Room } from './room';
import { buildRelief } from './relief';
import { addBarriers, addDecks, addPiers } from './structures';
import { splitCells } from './cells';
import { Cover } from './tops';

export interface BuiltChunk {
  cx: number;
  cz: number;
  /** (cells + 3)^2 heights, one ring past the edge, row = south. */
  heights: Float32Array<ArrayBuffer>;
  /** Walls that stand in the ground, see ledges.ts. */
  ledges: LedgeData;
  mask: Uint8Array<ArrayBuffer>;
  /** Kerbs, snow banks, lanes. See map/relief.ts. */
  relief: Uint8Array<ArrayBuffer>;
  detailTiles: Uint8Array<ArrayBuffer>;
  maskSize: number;
  marks: MarkData;
  solid: MeshData;
  fence: MeshData;
  /** Pieces of `solid` and `fence` that can be hidden one by one, see cells.ts. */
  cells: { solid: Float32Array<ArrayBuffer>; fence: Float32Array<ArrayBuffer> };
  /** What blocks the view, see tops.ts. */
  tops: Float32Array<ArrayBuffer>;
  collider: { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> };
  /** x, y, z, scale, yaw per prop; grouped by kind through propStart. */
  props: Float32Array<ArrayBuffer>;
  propStart: number[];
  /** Chimneys that smoke: x, y, z. */
  smoke: Float32Array<ArrayBuffer>;
  /** Lower edges of steep roofs, see eaves.ts. */
  eaves: Float32Array<ArrayBuffer>;
  /** Parked cars, see parked.ts. */
  cars: Float32Array<ArrayBuffer>;
  /** Raised ground beside the railway, see platforms.ts. */
  platforms: PlatformData;
  /** Where cars drive and people walk, see lanes.ts. */
  lanes: LaneData;
  /** Centre lines for street names. */
  ways: { xy: Float32Array<ArrayBuffer>; start: Uint32Array<ArrayBuffer>; name: Uint16Array<ArrayBuffer>; width: Float32Array<ArrayBuffer> };
}

/** One thing standing on the map: kind, x, y, z, scale, yaw. */
export type Placed = [kind: number, x: number, y: number, z: number, scale: number, yaw: number];

function buildProps(raw: RawChunk, m: Manifest, extra: Placed[]) {
  const xy = raw.get('prop_xy'), z = raw.get('prop_z'), kind = raw.get('prop_kind'), scale = raw.get('prop_scale'), yaw = raw.get('prop_yaw');
  const all: Placed[] = [...extra];
  for (let i = 0; i < kind.length; i++)
    all.push([kind[i], xy[i * 2] * XY, z[i] / m.heightScale + m.heightBase, xy[i * 2 + 1] * XY, scale[i] / 100, (yaw[i] / 256) * Math.PI * 2]);
  const counts = m.propKinds.map(() => 0);
  for (const p of all) counts[p[0]]++;
  const propStart = [0];
  for (const c of counts) propStart.push(propStart[propStart.length - 1] + c);
  const next = propStart.slice(), props = new Float32Array(all.length * 5);
  for (const [k, ...rest] of all) props.set(rest, next[k]++ * 5);
  return { props, propStart };
}

function buildWays(raw: RawChunk) {
  const src = raw.get('way_xy'), attr = raw.get('way_attr'), n = raw.get('way_n').length;
  const xy = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) xy[i] = src[i] * XY;
  const start = new Uint32Array(n + 1), name = new Uint16Array(n), width = new Float32Array(n);
  raw.parts('way', (a, b, i) => {
    start[i] = a;
    start[i + 1] = b;
    name[i] = attr[i * 4];
    width[i] = attr[i * 4 + 2] / 100;
  });
  return { xy, start, name, width };
}

/** All the heavy work for one chunk. Pure: runs in a worker or in a test. */
export function buildChunk(data: ArrayBuffer, m: Manifest, maskSize: number): BuiltChunk {
  const raw = parseChunk(data);
  const q = raw.get('height');
  const heights = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) heights[i] = q[i] / m.heightScale + m.heightBase;
  const solid = new MeshBuilder(), fence = new MeshBuilder(), col = new ColliderBuilder(), cover = new Cover(m.chunkSize);
  addBuildings(raw, m, solid, col, cover);
  addMeasured(raw, m, solid, col, cover);
  addBarriers(raw, m, solid, fence, col);
  addDecks(raw, m, solid, fence, col);
  const ledges = buildLedges(raw, m, heights, solid, col);
  addPiers(raw, m, ledges.ground, solid, col);
  const platforms = addPlatforms(raw, m, solid, col);
  const { mask, fields } = buildMask(raw, m, maskSize);
  const relief = buildRelief(raw, m, maskSize, fields);
  const walls = col.build().vertices, room = new Room(m, { mask, relief: relief.data, size: maskSize, heights, walls, props: buildProps(raw, m, []).props });
  addCaps(ledges, col);
  addTops(platforms, col);
  const posts = platformPosts(raw, m);
  for (const p of posts) room.block(p[1], p[3]);
  blockPlatforms(platforms, room);
  const placed = [...posts, ...addTramWires(raw, m, room, solid), ...addFurniture(raw, m, room)];
  const cars = parkCars(raw, m, room);
  const plants = buildProps(raw, m, [...placed, ...addShrubs(raw, m, room, raw.cx, raw.cz)]);
  const houses = solid.build(), fences = fence.build();
  return {
    cells: { solid: splitCells(houses, m.chunkSize), fence: splitCells(fences, m.chunkSize) }, tops: cover.build(ledges.ground, m.terrainCell),
    cx: raw.cx, cz: raw.cz, heights, cars,
    mask, maskSize, relief: relief.data, detailTiles: relief.tiles, marks: buildMarks(raw, m, heights),
    smoke: new Float32Array(solid.smoke), eaves: findEaves(houses), solid: houses, fence: fences, collider: col.build(), ledges,
    ...plants, platforms, ways: buildWays(raw), lanes: buildLanes(raw, m, room, cars, platforms.strolls),
  };
}

export function transferables(c: BuiltChunk): ArrayBuffer[] {
  const mesh = (d: MeshData) => [d.position.buffer, d.normal.buffer, d.tint.buffer, d.wall.buffer, d.foot.buffer, d.index.buffer];
  // Without walls the two grids are one and the same.
  const ground = c.ledges.ground === c.heights ? [] : [c.ledges.ground.buffer];
  return [...ground, c.ledges.cap.buffer, c.ledges.normal.buffer, c.ledges.walls.buffer, c.platforms.tops.buffer, c.cells.solid.buffer, c.cells.fence.buffer, c.tops.buffer, c.heights.buffer, c.mask.buffer, c.relief.buffer, c.detailTiles.buffer,
    c.marks.position.buffer, c.marks.stripe.buffer, c.marks.look.buffer, c.marks.index.buffer, ...mesh(c.solid), ...mesh(c.fence), c.collider.vertices.buffer,
    c.collider.indices.buffer, c.props.buffer, c.smoke.buffer, c.eaves.buffer, c.cars.buffer, c.ways.xy.buffer, c.ways.start.buffer, c.ways.name.buffer, c.ways.width.buffer,
    c.lanes.points.buffer, c.lanes.start.buffer, c.lanes.info.buffer, c.lanes.walkPoints.buffer, c.lanes.walkStart.buffer, c.lanes.arrows.buffer, c.lanes.zebras.buffer];
}
