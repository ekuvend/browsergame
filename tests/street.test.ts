import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { PHYSICS } from '../src/config/game';
import { SURFACES } from '../src/config/surfaces';
import { STYLE } from '../src/map/build/mesh';
import { SnowField } from '../src/map/SnowField';
import { SurfaceSampler, type GroundShape } from '../src/map/SurfaceSampler';
import { GROUND_GROUPS } from '../src/physics/PhysicsWorld';
import { BEATER } from '../src/vehicle/specs/beater';
import { Vehicle } from '../src/vehicle/Vehicle';
import { parseChunk, XY } from '../src/map/format';
import { loadChunk, manifest, rawChunk } from './helpers';

const S = manifest.chunkSize;
/** Town centre, a hill, wooden suburb, Lasnamäe side. */
const SAMPLE = [[-1, 0], [0, 1], [-2, 0], [1, 0], [-4, -4], [3, 1], [8, -2], [2, 3]].filter(([x, z]) => manifest.chunks.some(([a, b]) => a === x && b === z));
const chunks = SAMPLE.map(([x, z]) => loadChunk(x, z));

const ground = (c: (typeof chunks)[0], x: number, z: number) => {
  const cell = manifest.terrainCell, w = S / cell + 3, h = c.heights;
  const u = Math.min(65.99, Math.max(0, x / cell + 1)), v = Math.min(65.99, Math.max(0, z / cell + 1));
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * w + i;
  return (h[o] * (1 - a) + h[o + 1] * a) * (1 - b) + (h[o + w] * (1 - a) + h[o + w + 1] * a) * b;
};

describe('walls', () => {
  it('know the real ground at both ends, on slopes too', () => {
    // Windows are placed from `foot`, so this is what keeps them above ground.
    let walls = 0, bad = 0, worst = 0;
    for (const c of chunks) {
      const { position: p, tint, wall, foot } = c.solid;
      for (let i = 0; i < wall.length / 4; i++) {
        const style = tint[i * 4 + 3], [u, v, len] = wall.subarray(i * 4, i * 4 + 3);
        if (![STYLE.homes, STYLE.office, STYLE.timber, STYLE.panel].includes(style as 1) || !len) continue;
        const [x, y, z] = p.subarray(i * 3, i * 3 + 3);
        if (x < 1 || z < 1 || x > S - 1 || z > S - 1 || foot[i * 2] < -40) continue;
        // v = 0 is the ground floor, so y - v is its height.
        const said = y - v + foot[i * 2] + (foot[i * 2 + 1] - foot[i * 2]) * (u / len), off = ground(c, x, z) - said;
        walls++;
        worst = Math.max(worst, off);
        if (off > 0.4) bad++;
      }
    }
    console.log(`${walls} wall corners, ${bad} with ground above the stated level, worst ${worst.toFixed(2)} m`);
    expect(walls).toBeGreaterThan(10000);
    expect(bad / walls).toBeLessThan(0.002);
  });
});

describe('street furniture', () => {
  it('keeps every signal, lamp and stop off the carriageway', () => {
    const counts: Record<string, number> = {};
    for (const [cx, cz] of manifest.chunks) {
      const c = loadChunk(cx, cz, 256), s = new SurfaceSampler(c.mask, c.maskSize, S);
      manifest.propKinds.forEach((kind, k) => {
        if (!/signal|lamp|bus_stop/.test(kind)) return;
        for (let i = c.propStart[k]; i < c.propStart[k + 1]; i++) {
          const d = s.roadDepth(c.props[i * 5], c.props[i * 5 + 2]);
          counts[kind] = (counts[kind] ?? 0) + 1;
          if (d > 0.3) counts[`${kind} on road`] = (counts[`${kind} on road`] ?? 0) + 1;
        }
      });
    }
    console.log(JSON.stringify(counts));
    expect(counts.signal + counts.signal_arm).toBeGreaterThan(400);
    expect(Object.keys(counts).filter((k) => k.endsWith('on road'))).toEqual([]);
  }, 60000);
});

describe('paint', () => {
  it('lies on the road, face up', () => {
    let on = 0, all = 0, down = 0;
    for (const c of chunks) {
      const s = new SurfaceSampler(c.mask, c.maskSize, S), { position: p, index } = c.marks;
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i], z = p[i + 2];
        if (x < 0 || z < 0 || x > S || z > S) continue;
        all++;
        if (s.roadDepth(x, z) > -0.6) on++;
      }
      for (let t = 0; t < index.length; t += 3) {
        const [a, b, d] = [0, 1, 2].map((k) => index[t + k] * 3);
        if ((p[b + 2] - p[a + 2]) * (p[d] - p[a]) - (p[b] - p[a]) * (p[d + 2] - p[a + 2]) < -1e-6) down++;
      }
    }
    console.log(`${all} paint points, ${((on / all) * 100).toFixed(1)}% on the road`);
    expect(on / all).toBeGreaterThan(0.97);
    expect(down).toBe(0);
  });
});

describe('kerbs and banks', () => {
  it('leave the carriageway flat and rise beside it', () => {
    const out: GroundShape = { hard: 0, bank: 0, loose: 0 };
    let kerbs = 0, banks = 0, highest = 0, onRoad = 0;
    for (const c of chunks) {
      const s = new SurfaceSampler(c.mask, c.maskSize, S, c.relief);
      for (let z = 1; z < S; z += 0.7)
        for (let x = 1; x < S; x += 0.7) {
          s.shape(x, z, out);
          if (s.roadDepth(x, z) > 0.05 && out.hard + out.bank + out.loose > 0) onRoad++;
          if (out.hard > 0.08) kerbs++;
          if (out.bank > 0.2) banks++;
          highest = Math.max(highest, out.bank);
        }
    }
    expect(onRoad).toBe(0);
    expect(kerbs).toBeGreaterThan(2000);
    expect(banks).toBeGreaterThan(1000);
    expect(highest).toBeLessThan(1.28);
  });

  it('never poke through a bridge deck', () => {
    const o: GroundShape = { hard: 0, bank: 0, loose: 0 };
    let points = 0, worst = 0;
    for (const [cx, cz] of manifest.chunks) {
      const raw = parseChunk(rawChunk(cx, cz)), xy = raw.get('deck_xy'), zq = raw.get('deck_z'), w = raw.get('deck_w');
      if (!w.length) continue;
      const c = loadChunk(cx, cz), s = new SurfaceSampler(c.mask, c.maskSize, S, c.relief);
      raw.parts('deck', (a, b, i) => {
        for (let k = a + 1; k < b; k++) {
          const ax = xy[k * 2 - 2] * XY, az = xy[k * 2 - 1] * XY, dx = xy[k * 2] * XY - ax, dz = xy[k * 2 + 1] * XY - az, l = Math.hypot(dx, dz) || 1;
          for (const e of [-1, -0.5, 0, 0.5, 1]) {
            const x = ax + dx / 2 - (dz / l) * e * (w[i] / 200), z = az + dz / 2 + (dx / l) * e * (w[i] / 200);
            if (x < 1 || z < 1 || x > S - 1 || z > S - 1) continue;
            points++;
            const deck = (zq[k - 1] + zq[k]) / 2 / manifest.heightScale + manifest.heightBase, g = ground(c, x, z);
            s.shape(x, z, o);
            if (g < deck + 0.05) worst = Math.max(worst, g + o.hard + o.bank - deck);
          }
        }
      });
    }
    expect(points).toBeGreaterThan(500);
    expect(worst).toBeLessThan(0.1);
  });

  it('match at chunk borders', () => {
    const a = loadChunk(0, 0), b = loadChunk(1, 0), p: GroundShape = { hard: 0, bank: 0, loose: 0 }, q = { ...p };
    const sa = new SurfaceSampler(a.mask, a.maskSize, S, a.relief), sb = new SurfaceSampler(b.mask, b.maskSize, S, b.relief);
    let worst = 0;
    for (let z = 1; z < S; z++) {
      sa.shape(S, z, p);
      sb.shape(0, z, q);
      worst = Math.max(worst, Math.abs(p.hard + p.bank - q.hard - q.bank));
    }
    expect(worst).toBeLessThan(0.12);
  });
});

describe('snow field', () => {
  it('keeps ruts near the car and forgets them far away', () => {
    const f = new SnowField(512);
    f.follow(100, -40);
    f.press(101, -41, 0.15, 0.4);
    expect(f.change(101, -41)).toBeCloseTo(-0.4, 1);
    f.heap(103, -41, 0.3, 0.1, 0.3);
    expect(f.change(103, -41)).toBeGreaterThan(0.05);
    f.follow(110, -40);
    expect(f.change(101, -41)).toBeCloseTo(-0.4, 1);
    f.follow(190, -40);
    f.follow(100, -40);
    expect(f.change(101, -41)).toBeCloseTo(0, 5);
  });
});

describe('car in deep snow', () => {
  beforeAll(() => RAPIER.init());

  /** Flat ground with whatever shape stands on it. Car starts at 0 and drives to -z. */
  function drive(shape: (x: number, z: number, o: GroundShape) => void, kmh: number, seconds: number, throttle = 0, reverse = 0) {
    const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    world.timestep = PHYSICS.dt;
    world.createCollider(RAPIER.ColliderDesc.cuboid(500, 1, 500).setTranslation(0, -1, 0).setCollisionGroups(GROUND_GROUPS));
    const snow = new SnowField(1024);
    snow.follow(0, 0);
    const car = new Vehicle(world, BEATER, () => SURFACES.packed, {
      snow, shapeAt: (x, _y, z, o) => { o.hard = o.bank = o.loose = 0; shape(x, z, o); return o; },
    });
    world.step();
    car.place(0, 0, 0, 0);
    car.body.setLinvel({ x: 0, y: 0, z: -kmh / 3.6 }, true);
    car.wheels.forEach((w) => (w.spin = kmh / 3.6 / BEATER.wheel.radius));
    let hardest = 0, highest = 0;
    for (let t = 0; t < seconds + reverse; t += PHYSICS.dt) {
      const before = car.speed;
      Object.assign(car.controls, { throttle: t < seconds ? throttle : 0, brake: t < seconds ? 0 : 1, steer: 0, handbrake: false });
      car.beforeStep(PHYSICS.dt);
      world.step();
      car.afterStep();
      if (t > 0.05) hardest = Math.max(hardest, (before - car.speed) / PHYSICS.dt);
      highest = Math.max(highest, car.position.y);
    }
    return { car, snow, hardest, highest };
  }
  const bank = (h: number) => (_x: number, z: number, o: GroundShape) => {
    const d = Math.abs(z + 9);
    o.bank = d < 1.3 ? h * (1 - (d / 1.3) ** 2) : 0;
  };

  it('slows more in deeper snow, and is not stopped like by a wall', () => {
    const free = drive(() => {}, 40, 1.6).car.speed * 3.6;
    const v = [0.2, 0.5, 0.9].map((h) => drive(bank(h), 40, 1.6));
    const kmh = v.map((r) => r.car.speed * 3.6);
    console.log(`40 km/h, no bank ${free.toFixed(0)}; bank 0.2 / 0.5 / 0.9 m -> ${kmh.map((k) => k.toFixed(0)).join(' / ')} km/h, hardest ${v.map((r) => r.hardest.toFixed(0)).join(' / ')} m/s2`);
    expect(kmh[0]).toBeLessThan(free - 0.5);
    expect(kmh[1]).toBeLessThan(kmh[0] - 2);
    expect(kmh[2]).toBeLessThan(kmh[1] - 2);
    expect(kmh[2]).toBeGreaterThan(-1);
    for (const r of v) expect(r.hardest).toBeLessThan(40);
    // The bank is broken where the car went through, and whole beside it.
    expect(v[1].snow.change(0, -9)).toBeLessThan(-0.15);
    expect(v[1].snow.change(3, -9)).toBe(0);
  });

  it('gets stuck in a high bank when slow, and can back out', () => {
    const { car } = drive(bank(0.9), 9, 3);
    expect(Math.abs(car.speed)).toBeLessThan(1.5);
    expect(car.position.z).toBeGreaterThan(-10);
    const back = drive(bank(0.9), 9, 3, 0, 5).car;
    expect(back.position.z).toBeGreaterThan(car.position.z + 3);
  });

  it('climbs a kerb without a crash', () => {
    const { car, highest } = drive((_x, z, o) => { o.hard = 0.13 * Math.min(1, Math.max(0, (-z - 6) / 0.2)); }, 25, 2, 0.4);
    expect(car.position.z).toBeLessThan(-8);
    expect(car.speed * 3.6).toBeGreaterThan(12);
    expect(car.position.y - BEATER.comHeight).toBeGreaterThan(0.08);
    expect(highest - BEATER.comHeight).toBeLessThan(0.45);
    expect(car.grounded).toBe(4);
  });
});
