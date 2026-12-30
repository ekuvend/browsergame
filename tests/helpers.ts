import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildChunk, type BuiltChunk } from '../src/map/build/chunk';
import { withOwnProps, type Manifest } from '../src/map/format';

export const manifest: Manifest = withOwnProps(JSON.parse(readFileSync('public/world/manifest.json', 'utf8')));

export function rawChunk(cx: number, cz: number): ArrayBuffer {
  const b = gunzipSync(readFileSync(`public/world/chunks/${cx}_${cz}.bin`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

export function loadChunk(cx: number, cz: number, mask = 512): BuiltChunk {
  return buildChunk(rawChunk(cx, cz), manifest, mask);
}
