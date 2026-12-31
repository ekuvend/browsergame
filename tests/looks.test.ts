import { expect, it } from 'vitest';
import { lookOf, type House } from '../src/map/build/looks';
import { STYLE } from '../src/map/build/mesh';
import { parseChunk } from '../src/map/format';
import { loadChunk, manifest, rawChunk } from './helpers';

const house = (o: Partial<House> = {}): House => ({ kind: 'apartments', seedX: 1000, seedZ: 2000, high: 12, eave: 9.3, x: 2000, z: 900, ...o });
const wall = (name: string) => manifest.wallKinds!.indexOf(name);

it('builds with what the map knows about a house', () => {
  const brick = lookOf(manifest, [wall('brick'), 3, 0, 0, 0, 0, 0, 0, 0], 0, house());
  expect(brick.style).toBe(STYLE.brick);
  expect(brick.floors).toBe(3);
  const red = lookOf(manifest, [wall('plaster') | 16, 0, 0, 200, 60, 40, 0, 0, 0], 0, house());
  expect(red.color[0]).toBeGreaterThan(red.color[2] + 80);
});

it('does not believe floor counts that cannot be', () => {
  expect(lookOf(manifest, [wall('plaster'), 9, 0, 0, 0, 0, 0, 0, 0], 0, house()).floors).toBe(0);
});

it('gives old works of stone no rows of windows, and churches their own', () => {
  expect(lookOf(manifest, [wall('monument'), 0, 0, 0, 0, 0, 0, 0, 0], 0, house()).style).toBe(STYLE.stone);
  expect(lookOf(manifest, [0, 0, 0, 0, 0, 0, 0, 0, 0], 0, house({ kind: 'sacral' })).style).toBe(STYLE.church);
});

it('lays clay on roofs the photo shows red', () => {
  const r = lookOf(manifest, [32, 0, 0, 0, 0, 0, 190, 150, 130], 0, house()).roof;
  expect(r.tiles).toBe(true);
  expect(r.color[0]).toBeGreaterThan(r.color[2] + 40);
});

it('has nine bytes for every building, and smoke only from real chimneys', () => {
  let smoke = 0;
  for (const [cx, cz] of [[-1, 0], [-4, 2], [3, 3]]) {
    const raw = parseChunk(rawChunk(cx, cz));
    expect(raw.get('lod_look').length).toBe(raw.get('lod_kind').length * 9);
    expect(raw.get('bld_look').length).toBe(raw.get('bld_rings').length * 9);
    const c = loadChunk(cx, cz, 64);
    expect(c.smoke.length % 3).toBe(0);
    expect(c.smoke.every(Number.isFinite)).toBe(true);
    smoke += c.smoke.length / 3;
  }
  expect(smoke).toBeGreaterThan(3);
});
