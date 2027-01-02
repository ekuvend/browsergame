import type { Crossing as Gate } from './Trains';
import type { Zebra } from './zebras';
import type { LaneGraph, Link, StopSpot } from './LaneGraph';
import { forBus, Route, STEP, type Crossing } from './Route';
import { lightAt } from './signals';

/** Something on or near the road that drivers must not hit. Two or three discs along its length. */
export interface Hazard { x: number; z: number; /** heading, clockwise from north */ yaw: number; speed: number; half: number; radius: number; /** A tram: it goes on by itself, nobody drives round it. */ rail?: boolean }

export type Mood = 'drive' | 'crashed';

export interface Driver {
  id: number;
  route: Route;
  /** Front axle on the route, m. */
  s: number;
  speed: number;
  mood: Mood;
  /** Body type and paint, 0..1. */
  dice: number;
  /** Half length and half width. */
  half: number;
  wide: number;
  /** Swerve to the left of the lane, m. */
  dodge: number;
  /** Small step aside for a tram, left is positive, metres. */
  lean: number;
  /** Change of lane under way: metres from the new lane at its start (left is positive), where it began, how long it takes. */
  swap: { off: number; from: number; over: number } | null;
  /** Lane it means to take, signalled for a moment first; `side` is 1 for right. */
  plan: { lane: number; side: 1 | -1 } | null;
  /** Seconds until it thinks of changing lanes again. */
  settled: number;
  /** Seconds without moving although it wants to. */
  stuck: number;
  /** Who stands right in front. */
  waits: Driver | null;
  /** Rolls backwards to let this one out, as far as it takes. */
  back: { room: number; out: Driver | null; wait: boolean; time: number } | null;
  /** The junction it stands at and would drive into, were it not for the others. */
  asks: Crossing | null;
  /** Gives way for so many seconds after that. */
  meek: number;
  braking: boolean;
  x: number; y: number; z: number; yaw: number; pitch: number;
  bridge: boolean;
  /** Seconds since the crash. */
  since: number;
  /** Honks when it is fed up. */
  honk: boolean;
  /** Slower or faster by nature. */
  haste: number;
  /** Own copies, so a decision lasts. */
  accel: number;
  think: number;
  passes: Crossing[];
  /** From axle to axle, m. */
  base: number;
  bus: boolean;
  /** Where the bus will stop next, its last stop, and how long the doors stay open. */
  halt: { s: number; stop: StopSpot } | null;
  served: StopSpot | null;
  dwell: number;
}

export interface TrafficOptions {
  count: number;
  random?: () => number;
  /** Is the point inside the player's view? */
  seen?: (x: number, z: number) => boolean;
  /** Ground under a car that is not on a bridge. */
  height?: (x: number, z: number) => number;
}

interface Ahead { gap: number; speed: number; fixed: boolean; who: Driver | null }

const NEAR = 110, FAR = 400;
/** Radius that fills the corner of a car, m. */
export const CORNER = 0.25;
/** Hard but believable braking on snow. */
const BRAKE = 2.4;
const CAR = { base: 2.65, half: 2.2, wide: 0.9 }, BUS = { base: 5.9, half: 6, wide: 1.28 };
/** After so many seconds at a junction others let you in. */
const LONG = 18;
/** One in so many on a main street is a bus. */
const BUS_SHARE = 0.12;
/** A stop sign stands this far from the lane at most, m: many stops have a bay, which the map leaves out. */
const BAY = 11;

const spot = { x: 0, y: 0, z: 0, pace: 0, bridge: false }, tail = { ...spot }, ghost = { ...spot };

/** The other drivers. Knows streets, lights, right of way and distance; draws nothing. */
export class Traffic {
  readonly drivers: Driver[] = [];
  /** Things put on the road from outside: the player, people. */
  hazards: Hazard[] = [];
  /** Where trams will be in the next seconds: x, z along each track. */
  claims: number[][] = [];
  /** Zebras with people at them, without lights. */
  zebras: Zebra[] = [];
  /** Level crossings. */
  gates: Pick<Gate, 'zone' | 'closed'>[] = [];
  private next = 1;
  private random: () => number;
  private version = -1;
  private weights: number[] = [];
  private total = 0;
  private booked: { driver: Driver; crossing: Crossing }[] = [];
  private wait = 0;
  private knots = 0;

  constructor(private graph: LaneGraph, private options: TrafficOptions) {
    this.random = options.random ?? Math.random;
  }

  clear(): void {
    this.drivers.length = 0;
    this.booked.length = 0;
  }

  set count(n: number) {
    this.options.count = n;
  }

  update(dt: number, clock: number, x: number, z: number, fresh = false): void {
    this.populate(dt, x, z, fresh);
    this.untangle(dt);
    for (const d of this.drivers) {
      if (d.mood === 'crashed') {
        d.since += dt;
        d.speed = 0;
        continue;
      }
      d.think -= dt;
      d.settled -= dt;
      if (d.swap && d.s - d.base > d.swap.from + d.swap.over) d.swap = null;
      d.meek -= dt;
      if (d.think <= 0) {
        d.think = 0.1;
        if (d.back) this.backUp(d);
        else this.decide(d, clock);
      }
      if (d.back) {
        d.speed = 0;
        d.braking = false;
        const step = d.back.wait ? 0 : Math.min(1.1 * dt, d.back.room);
        d.s -= step;
        d.back.room -= step;
        this.place(d);
        continue;
      }
      d.speed = Math.max(0, d.speed + d.accel * dt);
      if (d.speed < 0.05 && d.accel <= 0) d.speed = 0;
      d.braking = d.accel < -0.7 || d.speed < 0.2;
      d.s += d.speed * dt;
      if (d.dwell > 0 && d.speed < 0.1) d.dwell -= dt;
      d.stuck = d.speed < 0.3 && d.dwell <= 0 ? d.stuck + dt : 0;
      this.place(d);
    }
  }

  // -- coming and going ----------------------------------------------------------
  private populate(dt: number, x: number, z: number, fresh: boolean): void {
    if (this.version !== this.graph.version) {
      this.version = this.graph.version;
      this.total = 0;
      // Big streets carry far more cars per metre.
      this.weights = this.graph.links.map((l) => (this.total += l.dead ? 0 : l.length * [3.2, 3.2, 2.6, 1.7, 0.7, 0.35][l.rank]));
    }
    for (let i = this.drivers.length - 1; i >= 0; i--) {
      const d = this.drivers[i], away = Math.hypot(d.x - x, d.z - z), hidden = !this.options.seen?.(d.x, d.z);
      const gone = d.route.end - d.s < 6;
      if (away > FAR + 40 || (gone && (away > 160 || hidden)) || (hidden && away > 60 && (d.stuck > 40 || d.since > 60))) this.remove(i);
    }
    this.wait -= dt;
    if (!this.total || (this.wait > 0 && !fresh)) return;
    this.wait = 0.25;
    for (let tries = fresh ? this.options.count * 12 : 6; tries > 0 && this.drivers.length < this.options.count; tries--) this.spawn(x, z, fresh);
  }

  private remove(i: number): void {
    const [d] = this.drivers.splice(i, 1);
    this.release(d);
  }

  private giveUp(d: Driver, c: Crossing): void {
    d.passes = d.passes.filter((q) => q !== c);
    this.booked = this.booked.filter((b) => b.driver !== d || b.crossing !== c);
  }

  /** Gives junctions back once the tail is out. */
  private release(d: Driver, passed = Infinity): void {
    if (!d.passes.some((c) => c.leave <= passed)) return;
    d.passes = d.passes.filter((c) => c.leave > passed);
    this.booked = this.booked.filter((b) => b.driver !== d || b.crossing.leave > passed);
  }

  private spawn(x: number, z: number, fresh: boolean): void {
    const roll = this.random() * this.total;
    let lo = 0, hi = this.weights.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.weights[m] < roll) lo = m + 1;
      else hi = m;
    }
    const link = this.graph.links[lo];
    if (!link || link.dead || link.length < 8) return;
    const at = 2 + this.random() * (link.length - 4), bus = link.rank > 0 && forBus(link) && this.random() < BUS_SHARE, size = bus ? BUS : CAR;
    const route = new Route(link, bus ? 0 : Math.floor(this.random() * link.lanes.length), at, this.random, bus);
    const [px, , pz] = route.points, away = Math.hypot(px - x, pz - z);
    if (away > FAR || away < (fresh ? 30 : NEAR)) return;
    // Nobody appears out of thin air in plain sight.
    if (!fresh && away < 300 && this.options.seen?.(px, pz)) return;
    if (this.drivers.some((o) => Math.hypot(o.x - px, o.z - pz) < 10 + size.half + o.half) || this.hazards.some((h) => Math.hypot(h.x - px, h.z - pz) < 12 + size.half)) return;
    if (!route.extend(0, 60) || route.end < 20 + size.half) return;
    const d: Driver = {
      id: this.next++, route, s: route.start + size.base + 1, speed: 0, mood: 'drive', dice: this.random(), half: size.half, wide: size.wide, base: size.base, bus, halt: null, served: null, dwell: 0, dodge: 0, lean: 0, swap: null, plan: null, settled: 4 + this.random() * 8, stuck: 0, waits: null, back: null, asks: null, meek: 0, braking: false,
      x: px, y: 0, z: pz, yaw: 0, pitch: 0, bridge: false, since: 0, honk: false, haste: 0.88 + this.random() * 0.24, accel: 0, think: this.random() * 0.1, passes: [],
    };
    route.sample(d.s, spot);
    d.speed = route.halts.some((h) => h.at - d.s < 40) || route.crossings.some((c) => c.enter - d.s < 25) ? 0 : Math.min(spot.pace, 9);
    this.place(d);
    // Room to brake for what stands ahead, and for those who come up from behind.
    const ahead = this.blocked(d, 50, 0);
    if (ahead && ahead.gap < 5 + Math.max(0, d.speed ** 2 - Math.max(0, ahead.speed) ** 2) / 3) d.speed = 0;
    if (this.drivers.some((o) => {
      const fx = Math.sin(o.yaw), fz = -Math.cos(o.yaw), along = (d.x - o.x) * fx + (d.z - o.z) * fz, side = Math.abs((d.x - o.x) * fz - (d.z - o.z) * fx);
      return along > 0 && side < 7 && along < d.half + o.half + 6 + o.speed * 1.2 + Math.max(0, o.speed ** 2 - d.speed ** 2) / 3;
    })) return;
    this.drivers.push(d);
  }

  // -- where the car stands ------------------------------------------------------
  private place(d: Driver): void {
    d.route.sample(d.s, spot);
    d.route.sample(d.s - d.base, tail);
    const height = this.options.height;
    if (height) {
      if (!spot.bridge) spot.y = height(spot.x, spot.z);
      if (!tail.bridge) tail.y = height(tail.x, tail.z);
    }
    const dx = spot.x - tail.x, dz = spot.z - tail.z, len = Math.hypot(dx, dz) || 1, front = aside(d, d.s), rear = aside(d, d.s - d.base), off = d.dodge + d.lean + (front + rear) / 2;
    d.yaw = Math.atan2(dx, -dz) - Math.atan2(front - rear, len);
    d.pitch = Math.atan2(spot.y - tail.y, len);
    // Left of the direction of travel is (dz, -dx).
    d.x = (spot.x + tail.x) / 2 + (dz / len) * off;
    d.y = (spot.y + tail.y) / 2;
    d.z = (spot.z + tail.z) / 2 - (dx / len) * off;
    d.bridge = spot.bridge || tail.bridge;
  }

  // -- driving -------------------------------------------------------------------
  private decide(d: Driver, clock: number): void {
    const { route } = d, v = d.speed, look = (v * v) / (2 * BRAKE * 0.6) + v * 1.2 + 9;
    const open = route.extend(d.s, d.s + look + 25);
    this.release(d, d.s - d.base / 2 - d.half - 1.1);
    const nose = d.s + d.half - d.base / 2;

    // Speed that still allows every bend ahead.
    let limit = Infinity;
    for (let s = 0; s <= look; s += STEP) {
      route.sample(d.s + s, spot);
      limit = Math.min(limit, Math.sqrt((spot.pace * d.haste) ** 2 + 2 * 1.3 * Math.max(0, s - 2)));
    }
    let accel = Math.max(-3, Math.min(1.5, (limit - v) * 0.9));
    const stopAt = (gap: number) => {
      const need = gap > 0.4 ? (v * v) / (2 * Math.max(gap - 0.6, 0.3)) : 5;
      if (need > 0.7 || gap < 1.2) accel = Math.min(accel, -Math.min(need * 1.05, 5));
      else if (gap < 6) accel = Math.min(accel, (Math.sqrt(1.4 * Math.max(gap - 1, 0)) - v) * 1.2);
    };
    if (!open && route.end - nose < look) stopAt(route.end - nose - 1);

    if (d.bus) this.callAt(d, nose, look, stopAt);

    // Lights.
    // Amber: stop if that takes no hard braking. Once braking gently the answer stays the same.
    let held = Infinity;
    for (const h of route.halts) {
      const gap = h.at - nose;
      if (gap < -0.5 || gap > look + 10) continue;
      const light = lightAt(clock, h.phase);
      // Too late to stop: clear the line instead of ending up on it.
      if (light === 'red' && v * v > 2 * 4 * Math.max(gap, 0.01) && (clock + h.phase * 22) % 44 < 22) continue;
      if (light === 'red' || (light === 'amber' && v * v < 2 * 2.8 * gap)) {
        stopAt(gap);
        held = Math.min(held, h.at);
      }
    }
    // Who waits at a red light keeps no junction from others.
    if (held < Infinity && d.passes.some((c) => c.enter > held)) {
      d.passes = d.passes.filter((c) => c.enter <= held);
      this.booked = this.booked.filter((b) => b.driver !== d || b.crossing.enter <= held);
    }
    let ahead = this.blocked(d, look + 4, d.dodge);
    d.asks = null;
    let shut = false;
    // Junctions without lights.
    for (const c of route.crossings) {
      const gap = c.enter - 1.2 - nose;
      if (gap < -4 || gap > look + 4 || c.enter > held) continue;
      // Who waits for one keeps none beyond it.
      if (shut) {
        if (d.passes.includes(c)) this.giveUp(d, c);
        continue;
      }
      // Nobody drives in who could not get out on the other side.
      const full = !!ahead && ahead.speed < 1.5 && ahead.gap > gap && nose + ahead.gap < c.leave + 2 * d.half && d.stuck < 30;
      // Nor does anybody keep it who stands in the queue before it.
      const queue = !!ahead?.who && ahead.speed < 0.5 && v < 0.5 && ahead.gap < gap;
      if (d.passes.includes(c)) {
        if (!queue && (!full || gap < 0.5 || v > 1)) continue;
        // Stuck before it: let others through meanwhile.
        this.giveUp(d, c);
      }
      if (!full && !queue && this.mayEnter(d, c, gap)) {
        d.passes.push(c);
        this.booked.push({ driver: d, crossing: c });
      } else if (gap > -1) {
        // A long one that turns here needs the corner.
        route.sample(c.enter - 1.2 + d.base / 2 - d.half, spot);
        const long = gap > 2 && this.booked.some((b) => b.driver !== d && b.driver.bus && toLine(swept(b.driver, b.crossing, 2), spot.x, spot.z) < 2.6);
        stopAt(long ? gap - 3 : gap);
        shut = gap > 0;
        if (!full && !queue && gap < 4) d.asks ??= c;
      }
    }

    this.keepOffRails(d, nose, look, stopAt);
    this.letPass(d, nose, look, stopAt);
    this.crossTracks(d, nose, look, stopAt);
    const lean = this.lean(d, nose) - d.lean;
    // Wheels only move sideways while they roll.
    d.lean += Math.sign(lean) * Math.min(Math.abs(lean), 0.02 + 0.015 * Math.min(v, 6));

    // Whatever is on the road ahead.
    if (d.swap) {
      // Who is first in the new lane counts from the start of the change.
      const next = this.blocked({ ...d, swap: null }, look + 4, 0);
      if (next && next.gap > 0.5 && (!ahead || next.gap < ahead.gap)) ahead = next;
    }
    if (ahead) {
      const gap = ahead.gap, closing = v - ahead.speed;
      const want = 2.2 + v * 1.1 + Math.max(0, (v * closing) / (2 * Math.sqrt(1.4 * BRAKE)));
      accel = Math.min(accel, 1.4 * (1 - (want / Math.max(gap, 0.3)) ** 2));
      accel = Math.max(accel, -7);
      if (gap < 0.8) accel = Math.min(accel, -5);
    }
    if (d.meek > 0) accel = Math.min(accel, -2);
    if (d.settled <= 0 && !d.swap && !d.dodge && d.dwell <= 0) this.changeLane(d, ahead);
    // Standing behind something that will not move: go round when the other lane is free.
    d.honk = false;
    const parked = !!ahead && ahead.fixed && Math.abs(ahead.speed) < 0.3;
    if (parked && d.stuck > 2.5 && d.dodge === 0 && !this.blocked(d, 38, 3.1)) d.dodge = 0.01;
    if (d.dodge > 0) {
      const back = !this.blocked(d, 9, 0, 5.5) && !this.blocked(d, 9, 0.8, 5.5);
      d.dodge = back ? Math.max(0, d.dodge - 0.16) : Math.min(3.1, d.dodge + 0.16);
      if (!back && d.dodge < 3.1 && !this.blocked(d, 12, 3.1)) accel = 0.8;
      accel = Math.min(accel, (4.2 - v) * 0.9);
    }
    if (parked && d.stuck > 4 && this.random() < 0.012) d.honk = true;
    d.accel = accel;
    d.waits = ahead && ahead.gap < 3.5 && Math.abs(ahead.speed) < 0.2 ? ahead.who : null;
  }

  // -- knots ---------------------------------------------------------------------
  /** Drivers who wait for each other in a ring: the one with the shortest queue at its back rolls out of the way. */
  private untangle(dt: number): void {
    this.knots -= dt;
    if (this.knots > 0) return;
    this.knots = 1;
    const seen = new Set<Driver>();
    for (const d of this.drivers) {
      if (d.stuck < 9 || seen.has(d)) continue;
      const line: Driver[] = [];
      let o: Driver | null = d;
      while (o && !seen.has(o) && o.mood === 'drive' && o.stuck > 6 && !o.back) {
        seen.add(o);
        line.push(o);
        o = o.waits;
      }
      const at = o ? line.indexOf(o) : -1;
      if (at < 0) continue;
      const ring = line.slice(at);
      let best: Driver | null = null, least = Infinity;
      for (const q of ring) {
        const n = this.queueAt(q, ring);
        if (n < least) [best, least] = [q, n];
      }
      if (best) best.back = { room: 8, out: ring[(ring.indexOf(best) + ring.length - 1) % ring.length], wait: false, time: 0 };
    }
  }

  /** How many have to move before this one can roll back; Infinity when one of the ring is among them or somebody who will not. */
  private queueAt(d: Driver, ring: Driver[]): number {
    let n = 0;
    for (let o: Driver | null = d; n < 9; n++) {
      const next: Driver | 'wall' | null = this.atBack(o, 7);
      if (!next) return n;
      if (next === 'wall' || ring.includes(next)) return Infinity;
      o = next;
    }
    return Infinity;
  }

  /** Who is less than `room` behind the tail. */
  private atBack(d: Driver, room: number): Driver | 'wall' | null {
    let found: Driver | 'wall' | null = null, near = room;
    const fx = Math.sin(d.yaw), fz = -Math.cos(d.yaw);
    const test = (x: number, z: number, yaw: number, half: number, wide: number, who: Driver | 'wall') => {
      const dx = x - d.x, dz = z - d.z, c = Math.abs(Math.cos(yaw - d.yaw)), s = Math.abs(Math.sin(yaw - d.yaw));
      const gap = -(dx * fx + dz * fz) - d.half - half * c - wide * s, side = Math.abs(dx * fz - dz * fx) - d.wide - wide * c - half * s;
      if (side < 0.15 && gap > -1 && gap < near) [found, near] = [who, gap];
    };
    for (const o of this.drivers) if (o !== d) test(o.x, o.z, o.yaw, o.half, o.wide, o.mood === 'drive' && Math.cos(o.yaw - d.yaw) > 0.3 ? o : 'wall');
    for (const h of this.hazards) test(h.x, h.z, h.yaw, h.half, h.radius, 'wall');
    return found;
  }

  private backUp(d: Driver): void {
    const back = d.back!, nose = d.s + d.half - d.base / 2, other = this.atBack(d, 1.2);
    back.time += 0.1;
    const free = back.time > 14 || back.out && (back.out.mood !== 'drive' || this.blocked(back.out, 14, back.out.dodge)?.who !== d);
    back.wait = !!other;
    if (back.room > 0 && d.s - d.base > d.route.start + 1 && !free && other !== 'wall') {
      // The next one has to make room as well.
      if (other && !other.back && other.speed < 0.3) other.back = { room: back.room + 0.6, out: null, wait: false, time: 0 };
      return;
    }
    d.back = null;
    d.meek = 7;
    d.stuck = d.accel = 0;
    d.passes = d.passes.filter((c) => c.enter < nose);
    this.booked = this.booked.filter((b) => b.driver !== d || b.crossing.enter < nose);
  }

  /** Bus stops: pull up beside the sign, open the doors, go on. */
  private callAt(d: Driver, nose: number, look: number, stopAt: (gap: number) => void): void {
    if (!d.halt) {
      for (const p of this.graph.stops()) {
        if (p === d.served || Math.hypot(p.x - d.x, p.z - d.z) > look + 20) continue;
        for (let s = nose + 1; s < Math.min(nose + look + 6, d.route.end); s += STEP) {
          d.route.sample(s, spot);
          d.route.sample(s - 1, tail);
          const dx = spot.x - tail.x, dz = spot.z - tail.z, qx = p.x - spot.x, qz = p.z - spot.z, along = qx * dx + qz * dz, right = qz * dx - qx * dz;
          if (Math.abs(along) > STEP || right < 1 || right > BAY) continue;
          // Never on the line of a light, nor inside its junction: wait before it.
          const line = d.route.halts.find((h) => s > h.at - 1.5 && s < h.at + 14), at = line ? line.at - 1.5 : s;
          if (at > nose && (!d.halt || at < d.halt.s)) d.halt = { s: at, stop: p };
          break;
        }
      }
      if (!d.halt) return;
      // Seen too late to stop gently: nobody waited there anyway.
      const gap = d.halt.s - nose;
      if (d.speed * d.speed > 2 * 1.6 * gap) return void ([d.served, d.halt] = [d.halt.stop, null]);
      d.dwell = 9 + this.random() * 9;
    }
    if (d.dwell <= 0 || d.halt.s - nose < -3) return void ([d.served, d.halt, d.dwell] = [d.halt.stop, null, 0]);
    stopAt(Math.max(d.halt.s - nose + 0.8, 0.1));
  }

  /** Trams go first wherever a street meets their track. Who is between the rails already drives on and clears them. */
  private keepOffRails(d: Driver, nose: number, look: number, stopAt: (gap: number) => void): void {
    if (d.stuck > 25) return;
    for (const c of this.claims) {
      if (c.length < 4 || Math.hypot(c[0] - d.x, c[1] - d.z) > look + 80 || toLine(c, d.x, d.z) < 1.6) continue;
      for (let s = 0; s < look; s += STEP / 2) {
        d.route.sample(nose + s, spot);
        const away = toLine(c, spot.x, spot.z);
        if (away > 3.3) continue;
        // A lane that only runs beside the track has nothing to wait for, until it joins it.
        let least = away;
        for (let k = 1; k <= 8 && least > 1.5; k++) {
          d.route.sample(nose + s + k, spot);
          least = Math.min(least, toLine(c, spot.x, spot.z));
        }
        if (least > 1.5) continue;
        if (s > 0.5) stopAt(s - 0.5);
        else if (away > 1.5) stopAt(0);
        break;
      }
    }
  }

  /** Waits for a train, and never stops between the rails because of a queue behind them. */
  private crossTracks(d: Driver, nose: number, look: number, stopAt: (gap: number) => void): void {
    for (const { zone: c, closed } of this.gates) {
      if (Math.hypot((c.ax + c.bx) / 2 - d.x, (c.az + c.bz) / 2 - d.z) > look + 30) continue;
      // Only on the street itself: the gate of the other carriageway must not hold a car between the rails.
      const wx = c.bx - c.ax, wz = c.bz - c.az, wide = Math.hypot(wx, wz), away = (s: number) => {
        d.route.sample(nose + s, spot);
        const px = spot.x - c.ax, pz = spot.z - c.az, across = (px * wx + pz * wz) / wide;
        return across < 0 || across > wide ? Infinity : Math.abs(px * wz - pz * wx) / wide;
      };
      let from = 0;
      while (from < look && away(from) > c.half) from += STEP / 2;
      if (from >= look) continue;
      let to = from;
      while (to < from + 60 && away(to) < c.half) to += STEP;
      const own = to + 2 * d.half + 2.5;
      if (!closed && this.queueEnd(d, nose, own + 28) >= own) continue;
      // Crept over the line a little: still clear of the train, so stay.
      const crept = from < 1 && d.speed < 2.5 && away(0) > c.half - 1.6 && away(1) < away(0);
      if (crept) stopAt(0);
      else if (from >= 0.3 && d.speed ** 2 < 2 * 4 * from) stopAt(from - 0.4);
    }
  }

  /** Where we would come to rest behind those who stand on our way, with all between us and them moved up. */
  private queueEnd(d: Driver, nose: number, reach: number): number {
    const line: { at: number; o: Driver }[] = [];
    for (const o of this.drivers) {
      if (o === d || Math.hypot(o.x - d.x, o.z - d.z) > reach + 8) continue;
      for (let s = 0; s < reach; s += STEP) {
        d.route.sample(nose + s, spot);
        if (Math.hypot(spot.x - o.x, spot.z - o.z) > STEP * 0.75) continue;
        line.push({ at: s, o });
        break;
      }
    }
    let end = Infinity;
    for (const { at, o } of line.sort((a, b) => b.at - a.at)) {
      if (o.speed < 2) end = Math.min(end, at - o.half);
      else end -= 2 * o.half + 2.1;
    }
    return end;
  }

  /** People at a zebra go first, if there is still room to stop without a fright. */
  private letPass(d: Driver, nose: number, look: number, stopAt: (gap: number) => void): void {
    if (d.stuck > 30) return;
    for (const c of this.zebras) {
      const line = [c.ax, c.az, c.bx, c.bz];
      if (Math.hypot((c.ax + c.bx) / 2 - d.x, (c.az + c.bz) / 2 - d.z) > look + 20) continue;
      for (let s = 0; s < look; s += STEP / 2) {
        d.route.sample(nose + s, spot);
        if (toLine(line, spot.x, spot.z) > c.half + 0.6) continue;
        // On it already: clear it.
        if (s > 0.2 && d.speed ** 2 < 2 * 3.2 * s) stopAt(s);
        break;
      }
    }
  }

  /** Where a lane runs tight along the track, cars keep to the far side of it while a tram is there. */
  private lean(d: Driver, nose: number): number {
    let want = 0;
    for (const h of this.hazards) {
      if (!h.rail || h.half < 1 || Math.hypot(h.x - d.x, h.z - d.z) > 75) continue;
      const fx = Math.sin(h.yaw), fz = -Math.cos(h.yaw);
      // One that comes towards us is here soon.
      const far = fx * Math.sin(d.yaw) - fz * Math.cos(d.yaw) < -0.5 ? 14 + 2.2 * (d.speed + h.speed) : 14;
      for (const k of [-1, -0.5, 0, 0.5, 1]) for (let s = -2 * d.half; s < far; s += STEP) {
        d.route.sample(nose + s, spot);
        d.route.sample(nose + s - 1, tail);
        const dx = spot.x - tail.x, dz = spot.z - tail.z, len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const qx = h.x + fx * k * h.half - spot.x, qz = h.z + fz * k * h.half - spot.z, left = (qx * dz - qz * dx) / len, touch = d.wide + h.radius;
        let room = touch + 0.4;
        if (d.bus && Math.abs(left) < room + 1) {
          // In a bend the ends of a bus swing out of the lane.
          d.route.sample(nose + s - 6, tail);
          const ax = spot.x - tail.x, az = spot.z - tail.z, turn = Math.abs(ax * dz - az * dx) / (len * (Math.hypot(ax, az) || 1));
          room += Math.min(0.8, (turn / 3) * 0.5 * d.half * d.half);
        }
        if (Math.abs((qx * dx + qz * dz) / len) > STEP * 0.6 || Math.abs(left) > room) continue;
        // Nose to nose nobody gets by unless the car pulls over to the right, kerb or not.
        const meets = (fx * dx + fz * dz) / len < -0.85;
        if (!meets && Math.abs(left) < touch - 0.4) continue;
        const most = meets ? 2.6 : 1.6, need = Math.max(-most, Math.min(most, left > (meets ? -0.6 : 0) ? left - room : left + room));
        if (Math.abs(need) > Math.abs(want)) want = need;
      }
    }
    return want;
  }

  /** Right of way: whoever is in the junction, then the bigger street, then the right hand. */
  private mayEnter(d: Driver, c: Crossing, gap: number): boolean {
    // Who has stood there for long gets a gap from those who can still stop, but not from who already is in the junction.
    if (!d.passes.some((p) => p.enter < c.enter - gap) && d.speed ** 2 < 2 * 2 * Math.max(gap, 0.1) && this.drivers.some((o) => o !== d && o.asks && o.asks.node === c.node && o.stuck > LONG && o.stuck > d.stuck && conflict(d, c, o, o.asks))) return false;
    if (c.light) return this.free(d, c);
    const patience = d.stuck;
    if (!this.free(d, c) && patience < 16) return false;
    if (gap > 14) return false;
    if (patience > 9) return true;
    for (const o of this.drivers) {
      if (o === d || o.mood !== 'drive') continue;
      for (const q of o.route.crossings) {
        if (q.node !== c.node || q.enter < o.s - 1 || q.from === c.from || o.passes.includes(q)) continue;
        if (!conflict(d, c, o, q)) continue;
        const far = q.enter - o.s, soon = far / Math.max(o.speed, 2.5);
        if (soon > 4 || (o.speed < 0.5 && far > 12)) continue;
        const theirs = priority(q, c);
        if (theirs < 0 || (theirs === 0 && o.id < d.id && soon < 2.5)) return false;
      }
    }
    return true;
  }

  private free(d: Driver, c: Crossing): boolean {
    return !this.booked.some((b) => b.driver !== d && !waitsFor(b.driver, d) && conflict(d, c, b.driver, b.crossing));
  }

  /** Moves over to pass someone slow, and back to the right when there is room. */
  private changeLane(d: Driver, ahead: { gap: number; speed: number } | null): void {
    d.settled = 0.6;
    const { plan } = d;
    d.plan = null;
    const v = d.speed, leg = d.route.legs.find((l) => d.s >= l.zero && d.s < l.till), { route } = d;
    if (!leg || leg.link.lanes.length < 2 || d.passes.length || d.honk) return;
    const at = d.s - leg.zero, over = Math.max(20, v * 3.2), back = d.base + 7, left = (leg.link.light?.at ?? leg.link.length) - at;
    if (at < back + 1 || left < over + 22 || route.crossings.some((c) => c.enter < d.s + over + 12 && c.leave > d.s - 2)) return;
    route.sample(d.s, spot);
    const wish = spot.pace * d.haste, stand = { x: spot.x, z: spot.z };
    // Who waits for a light does not count as slow.
    const red = route.halts.some((h) => h.at > d.s && h.at - d.s < 90 && d.s + (ahead?.gap ?? 0) > h.at - 60);
    const slow = ahead && !red && ahead.gap < 10 + v * 2.2 && ahead.speed < wish - 2.5;
    const to = slow && !d.bus ? [leg.lane + 1, leg.lane - 1] : v > 5 && leg.lane > 0 && (plan?.lane === leg.lane - 1 || this.random() < 0.12) ? [leg.lane - 1] : [];
    for (const lane of to) {
      if (lane < 0 || lane >= leg.link.lanes.length) continue;
      const next = new Route(leg.link, lane, at - back, this.random, d.bus), off = leg.link.lanes[lane] - leg.link.lanes[leg.lane];
      if (!next.extend(back, back + over + 45)) continue;
      // The same street may turn off differently from the other lane; the change itself must stay on this stretch.
      if (next.legs[0].till < back + over + 8) continue;
      // The other lane is longer or shorter in bends: go on from the spot beside us, not from the same distance.
      let here = back, near = Infinity;
      for (let s = back - 6; s <= back + 6; s += 0.25) {
        next.sample(s, spot);
        const away = Math.hypot(spot.x - stand.x, spot.z - stand.z);
        if (away < near) [here, near] = [s, away];
      }
      const trial: Driver = { ...d, route: next, s: here, swap: { off, from: here, over } };
      const free = this.blocked({ ...trial, swap: null }, 45 + v * 2, 0), room = slow ? Math.max(14 + v, ahead.gap + 9) : 26 + v * 2.5;
      // Also behind somebody quick there must be space to brake.
      if (free && free.gap < 3 + v * 0.75) continue;
      if (free && free.gap < room && free.speed < Math.max(v, (ahead?.speed ?? 0) + 2)) continue;
      if (!this.clearBeside(d, off)) continue;
      if (plan?.lane !== lane) {
        // Signal first, look again, then go.
        d.plan = { lane, side: off > 0 ? 1 : -1 };
        d.settled = 1.3;
        return;
      }
      Object.assign(d, { route: next, s: here, swap: trial.swap, settled: 7 + this.random() * 9, halt: null });
      return;
    }
  }

  /** Nobody next to us or coming up in the lane `off` metres aside (the new lane lies at -off, left is positive). */
  private clearBeside(d: Driver, off: number): boolean {
    const fx = Math.sin(d.yaw), fz = -Math.cos(d.yaw), v = d.speed;
    const near = (x: number, z: number, half: number, speed: number) => {
      const ox = x - d.x, oz = z - d.z, along = ox * fx + oz * fz, side = ox * fz - oz * fx;
      if (Math.abs(side + off) > 2.3) return false;
      const touch = d.half + half;
      return along < touch + 3 + Math.max(0, v - speed) * 2 && along > -(touch + 5 + speed * 0.9 + Math.max(0, speed - v) * 3.5);
    };
    for (const o of this.drivers) {
      if (o === d) continue;
      if (near(o.x, o.z, o.half, o.speed)) return false;
      if (!o.swap) continue;
      o.route.sample(o.s, ghost);
      if (near(ghost.x, ghost.z, o.half, o.speed)) return false;
    }
    return !this.hazards.some((h) => near(h.x, h.z, h.half, Math.max(0, h.speed * Math.cos(h.yaw - d.yaw))));
  }

  /** First thing in the way: gap from the bumper, and its speed along our road. */
  private blocked(d: Driver, reach: number, dodge: number, back = 0): Ahead | null {
    let best: Ahead | null = null;
    const nose = d.s + d.half - d.base / 2, from = nose - back;
    const test = (x: number, z: number, yaw: number, speed: number, half: number, radius: number, fixed: boolean, who: Driver | null = null) => {
      const away = Math.hypot(x - d.x, z - d.z);
      if (away > reach + 6 + half + d.half) return;
      const fx = Math.sin(yaw), fz = -Math.cos(yaw), room = d.wide + radius + 0.12;
      const spotAt = (px: number, pz: number, r: number, room: number) => {
        for (let s = 0; s <= reach + back; s += STEP) {
          if (best && from + s - r - nose > best.gap) break;
          d.route.sample(from + s, spot);
          d.route.sample(from + s - 1, tail);
          const dx = spot.x - tail.x, dz = spot.z - tail.z, len = Math.hypot(dx, dz);
          if (len < 0.2) continue;
          const lx = dz / len, lz = -dx / len, off = dodge + d.lean + aside(d, from + s), qx = px - spot.x - lx * off, qz = pz - spot.z - lz * off;
          const along = (qx * dx + qz * dz) / len, side = Math.abs(qx * lx + qz * lz);
          if (Math.abs(along) > STEP * 0.6 || side > room) continue;
          const gap = Math.max(from + s + along - r - nose, -back);
          if (!best || gap < best.gap) best = { gap, speed: speed * ((fx * dx + fz * dz) / len), fixed, who };
          break;
        }
      };
      for (const k of half > 3 ? [-1, -0.5, 0, 0.5, 1] : half > 1 ? [-1, 0, 1] : [0]) spotAt(x + fx * k * (half - radius), z + fz * k * (half - radius), radius, room);
      // Discs leave the corners out. They matter when it stands across our way.
      if (half < 1 || away > 9 + half + d.half || Math.abs(Math.sin(yaw - d.yaw)) < 0.12) return;
      for (const end of [-1, 1]) for (const side of [-1, 1]) {
        const a = end * (half - CORNER), b = side * (radius - CORNER);
        spotAt(x + fx * a - fz * b, z + fz * a + fx * b, CORNER, d.wide + CORNER + 0.12);
      }
    };
    for (const o of this.drivers) if (o !== d) test(o.x, o.z, o.yaw, o.speed, o.half, o.wide, o.mood === 'crashed', o);
    // Two streams that join: the one who came later lets the other slip in first.
    if (!dodge && !back) for (const o of this.drivers) {
      if (o.mood !== 'drive' || o === d) continue;
      // Somebody is moving over into our lane.
      if (o.swap && Math.hypot(o.x - d.x, o.z - d.z) < 40) {
        o.route.sample(o.s, ghost);
        test(ghost.x, ghost.z, o.yaw, o.speed, 0.9, o.wide, false);
      }
      if (o.id >= d.id || o.speed < 0.8 || Math.hypot(o.x - d.x, o.z - d.z) > 16) continue;
      for (const t of [0.7, 1.5]) {
        o.route.sample(o.s + 0.8 + o.speed * t, ghost);
        test(ghost.x, ghost.z, o.yaw, o.speed, 0.9, o.wide, false);
      }
    }
    for (const h of this.hazards) {
      // A tram that comes towards us swings its ends out in the bend: stand back.
      const room = h.rail && Math.cos(h.yaw - d.yaw) < 0.5 ? 1 : 0;
      test(h.x, h.z, h.yaw, h.speed, h.half + room * 1.2, h.radius + room * 0.15, h.half > 1 && !h.rail);
    }
    return best;
  }
}

/** How far a change of lane still keeps the car from its new lane, at a point of its route. Left is positive. */
function aside(d: Driver, s: number): number {
  if (!d.swap) return 0;
  const u = Math.max(0, Math.min(1, (s - d.swap.from) / d.swap.over));
  return d.swap.off * (1 - u * u * (3 - 2 * u));
}

/** Distance from a point to a line of x, z pairs. */
function toLine(c: number[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < c.length; i += 2) {
    const ax = c[i], az = c[i + 1], bx = c[i + 2] - ax, bz = c[i + 3] - az;
    const u = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1)));
    best = Math.min(best, Math.hypot(ax + bx * u - x, az + bz * u - z));
  }
  return best;
}

/** Does `o` stand in a queue that only moves once `d` has gone? */
function waitsFor(o: Driver, d: Driver): boolean {
  let who: Driver | null = o;
  for (let i = 0; who && i < 8 && who.speed < 0.3; i++) {
    who = who.waits;
    if (who === d) return true;
  }
  return false;
}

/** Negative: `q` goes before `c`. */
function priority(q: Crossing, c: Crossing): number {
  if (q.from.rank !== c.from.rank) return q.from.rank - c.from.rank;
  // From the right goes first: their way points to our left.
  const s = heading(q.from) - heading(c.from), a = Math.atan2(Math.sin(s), Math.cos(s));
  if (a < -0.5 && a > -2.6) return -1;
  if (a > 0.5 && a < 2.6) return 1;
  // Facing each other: whoever turns left waits.
  const left = (x: Crossing) => (bend(x) < -0.5 ? 1 : 0);
  return left(q) - left(c);
}

function heading(l: Link): number {
  const p = l.line, n = p.length;
  return Math.atan2(p[n - 3] - p[n - 6], -(p[n - 1] - p[n - 4]));
}
function bend(c: Crossing): number {
  const p = c.to.line, a = Math.atan2(p[3] - p[0], -(p[5] - p[2])) - heading(c.from);
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Spots a body passes over on its way through. A car is short: its line will do. A bus cuts corners with its middle and swings out its ends. */
function swept(d: Driver, c: Crossing, on: number): number[] {
  if (!d.bus) return d.route.trace(c, on);
  if (c.swept && on === 2) return c.swept;
  const out: number[] = [], { route } = d, till = Math.min(c.leave + on + d.base, route.end);
  for (let s = c.enter; s <= till; s += STEP) {
    route.sample(s, spot);
    route.sample(s - d.base, tail);
    for (const u of [-0.42, 0.06, 0.5, 0.94, 1.42]) out.push(tail.x + (spot.x - tail.x) * u, tail.z + (spot.z - tail.z) * u);
  }
  if (on === 2 && route.end >= c.leave + on + d.base) c.swept = out;
  return out;
}

/** Do two ways through a junction (or two close ones) touch? */
export function conflict(d: Driver, a: Crossing, o: Driver, b: Crossing): boolean {
  if (Math.abs(a.node.x - b.node.x) + Math.abs(a.node.z - b.node.z) > 40) return false;
  if (a.from === b.from && a.lane === b.lane) return false; // one behind the other
  // Into the same street: they may come together only some way down it.
  const on = a.to === b.to ? 12 : 2, p = swept(d, a, on), q = swept(o, b, on), near = d.bus && o.bus ? 8.4 : d.bus || o.bus ? 6.2 : 5.8;
  for (let i = 0; i < p.length; i += 2) for (let k = 0; k < q.length; k += 2) if ((p[i] - q[k]) ** 2 + (p[i + 1] - q[k + 1]) ** 2 < near) return true;
  return false;
}
