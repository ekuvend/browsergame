/** Reader for the TWB chunk container. Writer: tools/map/twb/chunkio.py */

export interface Manifest {
  format: number;
  version: string;
  crs: string;
  origin: [number, number];
  chunkSize: number;
  terrainCell: number;
  heightBase: number;
  heightScale: number;
  regions: { id: string; title: string; cx: [number, number]; cz: [number, number] }[];
  roadClasses: string[];
  buildingKinds: string[];
  roofShapes: string[];
  /** Names behind the first bytes of *_look. */
  wallKinds?: string[];
  roofing?: string[];
  propKinds: string[];
  /** Names behind post_kind: furniture of the platforms. */
  platformPosts?: string[];
  barrierKinds: [name: string, height: number, thickness: number][];
  markKinds: string[];
  /** Triangles per arrow: forward, right, forward, right ... metres. */
  arrowShapes: number[][];
  attribution: string[];
  names: string[];
  chunks: [number, number][];
}

type Arr = Uint8Array | Uint16Array | Int16Array | Uint32Array | Float32Array;
const TYPES = { u1: Uint8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array, f4: Float32Array };

/** Metres per unit in *_xy sections. */
export const XY = 1 / 64;

export class RawChunk {
  constructor(
    readonly cx: number,
    readonly cz: number,
    private buffer: ArrayBuffer,
    private base: number,
    private table: Record<string, [keyof typeof TYPES, number, number]>,
  ) {}

  /** Missing sections read as empty, so old data still loads. */
  get(name: string): Arr {
    const s = this.table[name];
    return s ? new TYPES[s[0]](this.buffer, this.base + s[1], s[2]) : new Uint8Array(0);
  }

  /** Calls back with each polyline or ring as a [start, end) point range. */
  parts(name: string, fn: (start: number, end: number, index: number) => void): void {
    const n = this.get(`${name}_n`);
    let at = 0;
    for (let i = 0; i < n.length; i++) {
      fn(at, at + n[i], i);
      at += n[i];
    }
  }
}

export function parseChunk(buffer: ArrayBuffer): RawChunk {
  const view = new DataView(buffer);
  if (view.getUint32(0, false) !== 0x54574231) throw new Error('Not a TWB1 chunk');
  const size = view.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size)));
  return new RawChunk(head.cx, head.cz, buffer, 8 + size, head.sections);
}

export async function gunzip(data: ArrayBuffer): Promise<ArrayBuffer> {
  // Some hosts already undo gzip on the way (Content-Encoding).
  if (new DataView(data).getUint16(0) !== 0x1f8b) return data;
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/** Kinds of props the game adds itself, after those in the map files. */
export const OWN_PROPS = ['mast', 'shelter', 'bench', 'bin', 'bush'];

export function withOwnProps(m: Manifest): Manifest {
  return { ...m, propKinds: [...m.propKinds, ...OWN_PROPS] };
}
