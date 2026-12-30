import { parseChunk, RawChunk, XY, type Manifest } from '../format';
import { addBuildings } from './buildings';
import { addMeasured } from './measured';
import { buildMask } from './mask';
import { ColliderBuilder, MeshBuilder, type MeshData } from './mesh';
import { addBarriers, addDecks } from './structures';

export interface BuiltChunk {
  cx: number;
  cz: number;
  /** (cells + 3)^2 heights, one ring past the edge, row = south. */
  heights: Float32Array<ArrayBuffer>;
  mask: Uint8Array<ArrayBuffer>;
  maskSize: number;
  solid: MeshData;
  fence: MeshData;
  collider: { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> };
  /** x, y, z, scale per prop; grouped by kind through propStart. */
  props: Float32Array<ArrayBuffer>;
  propStart: number[];
  /** Centre lines for street names and, later, traffic. */
  ways: { xy: Float32Array<ArrayBuffer>; start: Uint32Array<ArrayBuffer>; name: Uint16Array<ArrayBuffer>; width: Float32Array<ArrayBuffer> };
}

function buildProps(raw: RawChunk, m: Manifest) {
  const xy = raw.get('prop_xy'), z = raw.get('prop_z'), kind = raw.get('prop_kind'), scale = raw.get('prop_scale');
  const counts = m.propKinds.map(() => 0);
  for (let i = 0; i < kind.length; i++) counts[kind[i]]++;
  const propStart = [0];
  for (const c of counts) propStart.push(propStart[propStart.length - 1] + c);
  const next = propStart.slice();
  const props = new Float32Array(kind.length * 4);
  for (let i = 0; i < kind.length; i++) {
    const o = next[kind[i]]++ * 4;
    props[o] = xy[i * 2] * XY;
    props[o + 1] = z[i] / m.heightScale + m.heightBase;
    props[o + 2] = xy[i * 2 + 1] * XY;
    props[o + 3] = scale[i] / 100;
  }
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
  const solid = new MeshBuilder(), fence = new MeshBuilder(), col = new ColliderBuilder();
  addBuildings(raw, m, solid, col);
  addMeasured(raw, m, solid, col);
  addBarriers(raw, m, solid, fence, col);
  addDecks(raw, m, solid, col);
  return {
    cx: raw.cx, cz: raw.cz, heights,
    mask: buildMask(raw, m, maskSize), maskSize,
    solid: solid.build(), fence: fence.build(), collider: col.build(),
    ...buildProps(raw, m), ways: buildWays(raw),
  };
}

export function transferables(c: BuiltChunk): ArrayBuffer[] {
  const mesh = (d: MeshData) => [d.position.buffer, d.normal.buffer, d.tint.buffer, d.wall.buffer, d.index.buffer];
  return [c.heights.buffer, c.mask.buffer, ...mesh(c.solid), ...mesh(c.fence), c.collider.vertices.buffer,
    c.collider.indices.buffer, c.props.buffer, c.ways.xy.buffer, c.ways.start.buffer, c.ways.name.buffer, c.ways.width.buffer];
}
