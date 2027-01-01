import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { platformAt } from '../src/map/build/platforms';
import { parseChunk } from '../src/map/format';
import { gunzipSync } from 'node:zlib';
import { People, type Threat } from '../src/traffic/People';
import { platformStops, TRAIN, TRAIN_DOORS, Trains, type TrainFile } from '../src/traffic/Trains';
import { loadChunk, manifest } from './helpers';
import { seeded } from './streets';

const S = manifest.chunkSize, file = JSON.parse(readFileSync('public/world/trains.json', 'utf8')) as TrainFile;
const read = (f: string) => { const b = gunzipSync(readFileSync(`public/world/chunks/${f}`)); return parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); };
const near = new Set(file.signs!.flatMap((s) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${Math.floor(s.x / S) + i}_${Math.floor(s.z / S) + j}.bin`))));
const chunks = readdirSync('public/world/chunks').filter((f) => near.has(f)).map((f) => [f, read(f)] as const).filter(([, r]) => r.get('plat_z').length).map(([f, r]) => {
  const [cx, cz] = f.slice(0, -4).split('_').map(Number), c = loadChunk(cx, cz, 16);
  return { x: cx * S, z: cz * S, raw: r, c };
});
const top = (x: number, z: number) => chunks.reduce((h, k) => (Math.abs(x - k.x - S / 2) < S / 2 + 20 && Math.abs(z - k.z - S / 2) < S / 2 + 20 ? Math.max(h, platformAt(k.c.platforms.tops, x - k.x, z - k.z)) : h), -Infinity);

it('no train touches a platform, and every door opens beside one', () => {
  const t = new Trains(() => 0, Infinity);
  t.lay(file);
  const short: string[] = [];
  let stood = 0, doors = 0, worst = '';
  const seen = new Set<string>();
  for (let clock = 0; clock < 1900; clock += 4) {
    t.update(4, clock, 0, 0);
    for (const q of t.list) for (const [i, c] of q.coaches.entries()) {
      const fx = Math.sin(c.yaw), fz = -Math.cos(c.yaw), at = (a: number, s: number) => top(c.x + fx * a - fz * s, c.z + fz * a + fx * s);
      for (const side of [1, -1]) for (const a of [-0.45, -0.2, 0, 0.2, 0.45]) if (at(a * q.cars[i], side * (TRAIN.wide - 0.05)) > -Infinity) worst = `${Math.round(c.x)}, ${Math.round(c.z)}`;
      const k = `${q.id}/${i}/${Math.round(q.s)}`;
      if (q.dwell < 2 || q.speed > 0.05 || seen.has(k)) continue;
      seen.add(k);
      stood++;
      if (TRAIN_DOORS[i].every((a) => [1, -1].some((s) => at(a, s * (TRAIN.wide + 0.45)) > -Infinity))) doors++;
      else short.push(`${q.route}:${i} ${Math.round(c.x)}, ${Math.round(c.z)}`);
    }
  }
  console.log('cars at halts', stood, 'with every door at a platform', doors, [...new Set(short)].join(' | '));
  expect(worst).toBe('');
  // One halt is shorter than a train, as on the map.
  expect(stood).toBeGreaterThan(60);
  expect(doors / stood).toBeGreaterThan(0.85);
});

it('boards, lamps and shelters stand on top', () => {
  for (const s of file.signs!) expect(Math.abs(top(s.x, s.z) - s.y), `${s.name} ${s.x} ${s.z}`).toBeLessThan(0.06);
  let n = 0;
  for (const k of chunks) for (let i = 0, xy = k.raw.get('post_xy'), z = k.raw.get('post_z'); i < z.length; i++, n++)
    expect(Math.abs(top(k.x + xy[i * 2] / 64, k.z + xy[i * 2 + 1] / 64) - z[i] / manifest.heightScale - manifest.heightBase)).toBeLessThan(0.08);
  console.log('posts', n);
  expect(n).toBeGreaterThan(150);
});

it('people wait on the platform, get in, and nobody walks onto the track', () => {
  const s = file.signs!.find((q) => q.name === 'Nõmme')!, ground = (x: number, z: number) => Math.max(0, top(x, z)), trains = new Trains(() => 0);
  trains.lay(file);
  const folk = new People({ count: 60, random: seeded(4), ground, clear: () => true });
  folk.stops = platformStops(file.signs!);
  folk.setPavements(chunks.map((k) => ({ key: `${k.x},${k.z}`, x: k.x, z: k.z, points: k.c.lanes.walkPoints, start: k.c.lanes.walkStart, strolls: k.c.lanes.strolls })));
  let boarded = 0, waiting = 0, off = 0;
  const on = new Set<number>();
  for (let k = 0; k < 9000; k++) {
    const dt = 1 / 15;
    trains.update(dt, k * dt, s.x, s.z);
    folk.doors = trains.list.filter((t) => t.dwell > 2 && t.speed < 0.05).flatMap((t) => t.coaches.flatMap((c, i) => TRAIN_DOORS[i].flatMap((a, d) => [1, -1].map((side) => {
      const fx = Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      return { id: `${t.id}.${i}.${d}.${side}`, x: c.x + fx * a - fz * side * (TRAIN.wide + 0.45), z: c.z + fz * a + fx * side * (TRAIN.wide + 0.45), left: t.dwell - 2 };
    })))).filter((d) => top(d.x, d.z) > -Infinity);
    folk.update(dt, s.x, s.z, [] as Threat[], false, k === 0);
    for (const w of folk.walkers) {
      if (w.pace === 'stand') waiting++;
      if (w.pace === 'board' && !on.has(w.id)) boarded += on.add(w.id) ? 1 : 0;
      if (w.path.platform && w.pace !== 'cross' && top(w.x, w.z) === -Infinity && (w.pace === 'stand' || w.pace === 'board')) off++;
    }
  }
  console.log('boarded', boarded, 'waiting', Math.round(waiting / 9000), 'off the platform', off);
  expect(boarded).toBeGreaterThan(2);
  expect(off).toBe(0);
});
