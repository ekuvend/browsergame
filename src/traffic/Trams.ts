import type { SignalSpot } from './LaneGraph';
import { lightAt } from './signals';
import { overlap } from './overlap';
import { CORNER, type Driver, type Hazard } from './Traffic';

/** Written by tools/map/twb/trams.py: points in cm, each a step from the last; runs that follow; stops; heights on bridges, cm. */
export type TramFile = { p: number[]; n: number[]; s: [at: number, name: string][]; z?: number[] }[];

/** Track from one switch to the next, in the direction trams run on it. */
export interface Rail { x: Float64Array; z: Float64Array; /** height on a bridge, else 0 */ y: Float32Array; /** distance of each point */ at: Float64Array; length: number; next: Rail[]; stops: { at: number; name: string }[] }

/** One of the three stiff parts of a tram. */
export interface Coach { x: number; y: number; z: number; yaw: number; pitch: number }

export interface Tram {
  id: number;
  /** The track under the tram and the one it will take. `start` = distance at which path[0] begins. */
  path: Rail[];
  start: number;
  /** Front bumper. */
  s: number;
  speed: number;
  accel: number;
  think: number;
  dwell: number;
  stuck: number;
  /** The stop it waits at or has left last. */
  served: object | null;
  dice: number;
  coaches: [Coach, Coach, Coach];
  /** Where it will be in the next seconds: x, z. Cars keep off. */
  claim: number[];
  bell: number;
  /** Places, as distances, where it lets another tram go first. */
  yields: number[];
}

export interface TramOptions {
  count: number;
  random?: () => number;
  seen?: (x: number, z: number) => boolean;
  /** NaN where the ground is not loaded. */
  height?: (x: number, z: number) => number;
  lamps?: () => Iterable<SignalSpot>;
}

/** Half lengths of the end and middle parts, the bellows between them, half width: as tools/car/tram.py makes them. */
export const COACH = { end: 4.6, mid: 3.8, gap: 0.45, wide: 1.15 };
export const TRAM_LENGTH = 2 * (2 * COACH.end + COACH.gap + COACH.mid);
const NEAR = 130, FAR = 430, PACE = 12.5, BRAKE = 1.2, STEP = 2.5;
/** Distance of each bogie from the front. */
const BOGIES = [2.3, 7, TRAM_LENGTH - 7, TRAM_LENGTH - 2.3];

export function readTrams(file: TramFile): Rail[] {
  const rails = file.map(({ p, s, z }): Rail => {
    const n = p.length / 2, x = new Float64Array(n), zz = new Float64Array(n), at = new Float64Array(n);
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      x[i] = (cx += p[i * 2]) / 100;
      zz[i] = (cz += p[i * 2 + 1]) / 100;
      if (i) at[i] = at[i - 1] + Math.hypot(x[i] - x[i - 1], zz[i] - zz[i - 1]);
    }
    return { x, z: zz, y: Float32Array.from({ length: n }, (_, i) => (z ? z[i] / 100 : 0)), at, length: at[n - 1], next: [], stops: s.map(([d, name]) => ({ at: d, name })) };
  });
  file.forEach((f, i) => (rails[i].next = f.n.map((k) => rails[k])));
  return rails;
}

/** The stops as places: right of the rails, where the doors are. */
export function tramStops(rails: Rail[]): { x: number; z: number; reach: number }[] {
  return rails.flatMap((r) => r.stops.map(({ at }) => {
    let i = 1;
    while (i < r.at.length - 1 && r.at[i] < at) i++;
    const len = r.at[i] - r.at[i - 1] || 1, dx = (r.x[i] - r.x[i - 1]) / len, dz = (r.z[i] - r.z[i - 1]) / len, a = at - r.at[i - 1];
    return { x: r.x[i - 1] + dx * a - dz * 3, z: r.z[i - 1] + dz * a + dx * 3, reach: 12 };
  }));
}

interface Spot { x: number; z: number; y: number; dx: number; dz: number }
const spot: Spot = { x: 0, z: 0, y: 0, dx: 0, dz: 1 }, ahead: Spot = { ...spot }, other: Spot = { ...spot };

/** Trams on the real tracks. They keep to lights and stops, and brake for what stands on the rails. */
export class Trams {
  readonly list: Tram[] = [];
  private next = 1;
  private wait = 0;
  /** Which of two trams goes first, by their numbers. */
  private first = new Map<string, number>();
  private plan = 0;
  private random: () => number;
  /** A point every 10 m: rail, distance. */
  private spots: { rail: Rail; at: number; x: number; z: number }[] = [];

  constructor(rails: Rail[], private options: TramOptions) {
    this.random = options.random ?? Math.random;
    this.lay(rails, options.count);
  }

  /** Puts trams on a network. */
  lay(rails: Rail[], count: number): void {
    this.options.count = count;
    this.spots.length = this.list.length = 0;
    for (const rail of rails) for (let d = 1, i = 0; d < rail.length; d += 10) {
      while (rail.at[i + 1] < d) i++;
      this.spots.push({ rail, at: d, x: rail.x[i], z: rail.z[i] });
    }
  }

  clear(): void {
    this.list.length = 0;
  }

  update(dt: number, clock: number, x: number, z: number, drivers: Driver[], hazards: Hazard[], fresh = false): void {
    this.populate(dt, x, z, drivers, hazards, fresh);
    this.plan -= dt;
    if (this.plan <= 0) {
      this.plan = 0.1;
      this.settle();
    }
    for (const t of this.list) {
      t.bell = Math.max(0, t.bell - dt);
      t.think -= dt;
      if (t.think <= 0) {
        t.think = 0.1;
        this.decide(t, clock, drivers, hazards);
      }
      t.speed = Math.max(0, t.speed + t.accel * dt);
      if (t.speed < 0.05 && t.accel <= 0) t.speed = 0;
      t.s += t.speed * dt;
      if (t.dwell > 0 && t.speed < 0.1) t.dwell -= dt;
      t.stuck = t.speed < 0.2 && t.dwell <= 0 ? t.stuck + dt : 0;
      this.place(t);
    }
  }

  // -- coming and going ----------------------------------------------------------
  private populate(dt: number, x: number, z: number, drivers: Driver[], hazards: Hazard[], fresh: boolean): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i].coaches[1], away = Math.hypot(m.x - x, m.z - z);
      if (away > FAR + 60 || (this.list[i].stuck > 90 && away > 80 && !this.options.seen?.(m.x, m.z))) this.list.splice(i, 1);
    }
    this.wait -= dt;
    if ((this.wait > 0 && !fresh) || this.list.length >= this.options.count) return;
    this.wait = 1.5;
    const near = this.spots.filter((p) => {
      const d = Math.hypot(p.x - x, p.z - z);
      return d < FAR && d > (fresh ? 45 : NEAR) && (fresh || !this.options.seen?.(p.x, p.z));
    });
    for (let tries = fresh ? 12 : 3; tries > 0 && near.length && this.list.length < this.options.count; tries--) {
      const { rail, at } = near[Math.floor(this.random() * near.length)];
      const t: Tram = {
        id: this.next++, path: [rail], start: 0, s: at + TRAM_LENGTH, speed: 0, accel: 0, think: this.random() * 0.1, dwell: 0, stuck: 0, served: null, dice: this.random(), claim: [], bell: 0, yields: [],
        coaches: [0, 1, 2].map(() => ({ x: 0, y: NaN, z: 0, yaw: 0, pitch: 0 })) as Tram['coaches'],
      };
      this.extend(t, t.s + 60);
      this.place(t);
      const taken = (px: number, pz: number, room: number) => t.coaches.some((c) => Math.hypot(c.x - px, c.z - pz) < room);
      if (t.coaches.some((c) => Number.isNaN(c.y)) || this.list.some((o) => o.coaches.some((c) => taken(c.x, c.z, 60)))) continue;
      if (drivers.some((d) => taken(d.x, d.z, 7 + d.half)) || hazards.some((h) => taken(h.x, h.z, 9 + h.half)) || (!fresh && t.coaches.some((c) => this.options.seen?.(c.x, c.z)))) continue;
      this.list.push(t);
    }
  }

  // -- the track -----------------------------------------------------------------
  private extend(t: Tram, to: number): void {
    let end = t.start + t.path.reduce((a, r) => a + r.length, 0);
    while (end < to) {
      const { next } = t.path[t.path.length - 1], r = next[Math.floor(this.random() * next.length)];
      t.path.push(r);
      end += r.length;
    }
    while (t.start + t.path[0].length < t.s - TRAM_LENGTH - 8) t.start += t.path.shift()!.length;
  }

  /** Point and direction at a distance along the tram's way. */
  private sample(t: Tram, s: number, out: Spot): Spot {
    let d = s - t.start, k = 0;
    while (k < t.path.length - 1 && d > t.path[k].length) d -= t.path[k++].length;
    const r = t.path[k];
    let lo = 0, hi = r.at.length - 2;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (r.at[m] <= d) lo = m;
      else hi = m - 1;
    }
    const len = r.at[lo + 1] - r.at[lo] || 1, u = (d - r.at[lo]) / len;
    out.dx = (r.x[lo + 1] - r.x[lo]) / len;
    out.dz = (r.z[lo + 1] - r.z[lo]) / len;
    out.x = r.x[lo] + out.dx * u * len;
    out.z = r.z[lo] + out.dz * u * len;
    out.y = r.y[lo] && r.y[lo + 1] ? r.y[lo] + (r.y[lo + 1] - r.y[lo]) * u : 0;
    return out;
  }

  /** The ends ride on two bogies each; the middle hangs between them. */
  private place(t: Tram): void {
    const [a, m, b] = t.coaches, p = BOGIES.map((d, i) => {
      const q = this.sample(t, t.s - d, spot), y = q.y || (this.options.height?.(q.x, q.z) ?? 0);
      // Past the loaded ground it stays as high as it was.
      return { x: q.x, z: q.z, y: Number.isNaN(y) ? (i < 2 ? a : b).y : y };
    });
    const seat = (c: Coach, f: { x: number; y: number; z: number }, r: typeof f, from: number) => {
      const dx = f.x - r.x, dy = f.y - r.y, dz = f.z - r.z, l = Math.hypot(dx, dz) || 1, k = from / l;
      c.x = f.x - dx * k;
      c.y = f.y - dy * k;
      c.z = f.z - dz * k;
      c.yaw = Math.atan2(dx, -dz);
      c.pitch = Math.atan2(dy, l);
    };
    seat(a, p[0], p[1], COACH.end - BOGIES[0]);
    seat(b, p[2], p[3], TRAM_LENGTH - COACH.end - BOGIES[2]);
    const joint = (c: Coach, far: number) => ({ x: c.x + Math.sin(c.yaw) * far, y: c.y + Math.tan(c.pitch) * far, z: c.z - Math.cos(c.yaw) * far });
    const f = joint(a, -COACH.end), r = joint(b, COACH.end);
    seat(m, f, r, Math.hypot(f.x - r.x, f.z - r.z) / 2);
  }

  // -- driving -------------------------------------------------------------------
  private decide(t: Tram, clock: number, drivers: Driver[], hazards: Hazard[]): void {
    const v = t.speed, look = (v * v) / (2 * BRAKE * 0.7) + v * 1.5 + 14;
    this.extend(t, t.s + look + 40);
    let limit = Infinity;
    for (let s = -TRAM_LENGTH; s <= look; s += STEP) {
      const a = this.sample(t, t.s + s - 4, spot), b = this.sample(t, t.s + s + 4, ahead), bend = Math.abs(Math.atan2(a.dx * b.dz - a.dz * b.dx, a.dx * b.dx + a.dz * b.dz)) / 8;
      const pace = Math.min(PACE, Math.max(3.6, Math.sqrt(0.75 / Math.max(bend, 1e-4))));
      limit = Math.min(limit, Math.sqrt(pace * pace + 2 * 0.9 * Math.max(0, s - 2)));
    }
    let accel = Math.max(-1.6, Math.min(0.95, (limit - v) * 0.8));
    const stopAt = (gap: number, hard = 2.6) => {
      const need = gap > 0.4 ? (v * v) / (2 * Math.max(gap - 0.4, 0.3)) : 5;
      if (need > 0.6 || gap < 1) accel = Math.min(accel, -Math.min(need * 1.05, hard));
      else if (gap < 6) accel = Math.min(accel, (Math.sqrt(1.2 * Math.max(gap - 0.8, 0)) - v) * 1.2);
    };

    const line = this.lights(t, clock, look, stopAt);
    this.callAt(t, look, line, stopAt);
    for (const at of t.yields) stopAt(at - t.s - 2);
    const way = this.blocked(t, look, drivers, hazards);
    if (way) {
      const want = 2.5 + v * 1.3 + Math.max(0, (v * (v - way.speed)) / (2 * Math.sqrt(0.95 * BRAKE)));
      accel = Math.max(-3.2, Math.min(accel, 0.95 * (1 - (want / Math.max(way.gap, 0.3)) ** 2)));
      if (way.gap < 1.2) accel = Math.min(accel, -3);
      if ((v > 2.5 && way.gap < v * 2.2) || (t.stuck > 5 && this.random() < 0.02)) t.bell ||= 1.4;
    }
    t.accel = accel;

    t.claim.length = 0;
    if (t.dwell > 2.5 || (v < 0.3 && accel <= 0)) return;
    for (let s = 1; s < v * 4.5 + 7; s += 2) {
      const p = this.sample(t, t.s + s, spot);
      t.claim.push(p.x, p.z);
    }
  }

  /** Street lights that face the track hold the tram like the cars beside it. Returns where the first line is. */
  private lights(t: Tram, clock: number, look: number, stopAt: (gap: number) => void): number {
    let first = Infinity;
    const p = this.sample(t, t.s, other), px = p.x, pz = p.z;
    for (const l of this.options.lamps?.() ?? []) {
      if (Math.hypot(l.x - px, l.z - pz) > look + 30) continue;
      for (let s = 0; s < look + 12; s += STEP) {
        const q = this.sample(t, t.s + s, spot);
        if (q.dx * l.goX + q.dz * l.goZ < 0.85) continue;
        const ax = l.x - q.x, az = l.z - q.z, along = ax * q.dx + az * q.dz, right = az * q.dx - ax * q.dz;
        if (Math.abs(along) > STEP / 2 || right < -12 || right > 16) continue;
        const gap = s + along - 3, light = lightAt(clock, l.phase);
        if (gap < -2.5) break;
        first = Math.min(first, t.s + gap);
        // The plan is fixed, so the driver knows whether a red will be over in time.
        if (light === 'red' ? t.speed ** 2 < 2 * 2.6 * Math.max(gap, 0.01) || t.speed < 1 : light === 'amber' && t.speed ** 2 < 2 * 1.5 * gap) stopAt(gap);
        break;
      }
    }
    return first;
  }

  private callAt(t: Tram, look: number, line: number, stopAt: (gap: number) => void): void {
    let run = t.start;
    for (const r of t.path) {
      for (const p of r.stops) {
        // The mark is the middle of the platform. Never stand across the line of a light.
        let at = run + p.at + TRAM_LENGTH / 2 - 3;
        if (at > line - 1 && at < line + 25) at = line - 1;
        const gap = at - t.s;
        if (p === t.served) {
          if (t.dwell <= 0) continue;
          return stopAt(Math.max(gap, 0.1));
        }
        if (gap < -1 || gap > look || t.speed ** 2 > 2 * 1.5 * Math.max(gap, 0.1) + 1) continue;
        t.served = p;
        t.dwell = 13 + this.random() * 10;
        return stopAt(gap);
      }
      run += r.length;
    }
  }

  /** How far the long stiff parts swing out at a place, from the bend there. */
  private swing(t: Tram, s: number): number {
    const a = this.sample(t, t.s + s - 6, ahead), ax = a.dx, az = a.dz, b = this.sample(t, t.s + s, ahead), bx = b.dx, bz = b.dz, c = this.sample(t, t.s + s + 6, ahead);
    return 1.5 * Math.max(Math.abs(ax * bz - az * bx), Math.abs(bx * c.dz - bz * c.dx));
  }

  /**
   * Places where two trams do not fit at once: tracks that join, cross, or bend side by side. Each pair
   * settles once who goes first and keeps to it, so they never both wait or both go.
   */
  private settle(): void {
    const seen = new Set<string>();
    for (const t of this.list) t.yields.length = 0;
    for (const [i, a] of this.list.entries()) for (const b of this.list.slice(i + 1)) {
      const reach = (q: Tram) => (q.speed * q.speed) / (2 * BRAKE * 0.7) + q.speed * 1.5 + 30, ra = reach(a), rb = reach(b);
      if (Math.hypot(a.coaches[0].x - b.coaches[0].x, a.coaches[0].z - b.coaches[0].z) > ra + rb + TRAM_LENGTH) continue;
      const wayA = this.trace(a, ra), wayB = this.trace(b, rb);
      let inA = Infinity, inB = Infinity;
      for (const p of wayA) for (const q of wayB) {
        if ((p.x - q.x) ** 2 + (p.z - q.z) ** 2 > (2 * COACH.wide + 0.2 + p.swing + q.swing) ** 2) continue;
        inA = Math.min(inA, p.s);
        inB = Math.min(inB, q.s);
      }
      if (inA === Infinity) continue;
      const key = `${a.id},${b.id}`, late = (q: Tram, at: number) => q.speed ** 2 > 2 * 2 * Math.max(at - 2, 0.01) || at <= 0;
      seen.add(key);
      let first = this.first.get(key);
      const la = late(a, inA), lb = late(b, inB);
      if (la !== lb) first = la ? a.id : b.id;
      else if (!first) first = inA <= inB ? a.id : b.id;
      else if (!la) {
        // The first one stands at a stop or cannot go on: the other may pass meanwhile.
        const w = first === a.id ? a : b;
        if (w.speed < 0.1 && (w.dwell > 5 || w.stuck > 10)) first = first === a.id ? b.id : a.id;
      }
      this.first.set(key, first);
      const loser = first === a.id ? b : a, at = loser === a ? inA : inB;
      if (at > 0) loser.yields.push(loser.s + at);
    }
    for (const k of this.first.keys()) if (!seen.has(k)) this.first.delete(k);
  }

  private trace(t: Tram, reach: number): { s: number; x: number; z: number; swing: number }[] {
    this.extend(t, t.s + reach + 20);
    const out = [];
    for (let s = -TRAM_LENGTH; s < reach; s += STEP) {
      const { x, z } = this.sample(t, t.s + s, spot);
      out.push({ s, x, z, swing: this.swing(t, s) });
    }
    return out;
  }

  private blocked(t: Tram, look: number, drivers: Driver[], hazards: Hazard[]): { gap: number; speed: number } | null {
    let best: { gap: number; speed: number } | null = null;
    const p = this.sample(t, t.s, other), px = p.x, pz = p.z;
    const test = (x: number, z: number, yaw: number, speed: number, half: number, radius: number) => {
      if (Math.hypot(x - px, z - pz) > look + half + 6) return;
      const fx = Math.sin(yaw), fz = -Math.cos(yaw);
      // Something touches the side: stand still rather than drag it along.
      for (const c of t.coaches) {
        const long = c === t.coaches[1] ? COACH.mid : COACH.end;
        if (!overlap({ x, z, yaw, half, wide: radius }, { x: c.x, z: c.z, yaw: c.yaw, half: long, wide: COACH.wide })) continue;
        best = { gap: 0, speed: 0 };
        return;
      }
      const points = (half > 3 ? [-1, -0.5, 0, 0.5, 1] : half > 1 ? [-1, 0, 1] : [0]).map((k) => [fx * k * (half - radius), fz * k * (half - radius), radius]);
      // Discs leave the corners out.
      if (half > 1) for (const end of [-1, 1]) for (const side of [-1, 1]) {
        const a = end * (half - CORNER), b = side * (radius - CORNER);
        points.push([fx * a - fz * b, fz * a + fx * b, CORNER]);
      }
      for (const [dx, dz, r] of points) {
        const ox = x + dx, oz = z + dz;
        for (let s = 0; s <= look && !(best && s - r > best.gap); s += STEP) {
          const q = this.sample(t, t.s + s, spot), ax = ox - q.x, az = oz - q.z, along = ax * q.dx + az * q.dz;
          const side = Math.abs(ax * q.dz - az * q.dx), room = COACH.wide + r + 0.25;
          if (Math.abs(along) > STEP / 2 || side > room + 1.5 || (side > room && side > room + this.swing(t, s))) continue;
          const gap = Math.max(0, s + along - r);
          if (!best || gap < best.gap) best = { gap, speed: Math.max(0, speed * (fx * q.dx + fz * q.dz)) };
          break;
        }
      }
    };
    for (const d of drivers) test(d.x, d.z, d.yaw, d.speed, d.half, d.wide);
    for (const h of hazards) if (!h.rail) test(h.x, h.z, h.yaw, h.speed, h.half, h.radius);
    return best;
  }

  /** The trams as things on the road, for drivers. */
  *hazards(): Iterable<Hazard> {
    for (const t of this.list) for (const [i, c] of t.coaches.entries()) {
      yield { x: c.x, z: c.z, yaw: c.yaw, speed: t.speed, half: (i === 1 ? COACH.mid : COACH.end) + COACH.gap / 2, radius: COACH.wide, rail: true };
      if (i === 1) continue;
      // Drivers see round ends; these fill the corners of the nose and the tail.
      const r = 0.3, along = (i === 0 ? 1 : -1) * (COACH.end - r), fx = Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      for (const side of [-1, 1]) {
        const off = side * (COACH.wide - r);
        yield { x: c.x + fx * along - fz * off, z: c.z + fz * along + fx * off, yaw: c.yaw, speed: t.speed, half: r, radius: r, rail: true };
      }
    }
  }
}
