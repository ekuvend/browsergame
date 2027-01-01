import { gatesOf, joinZebras, offRoad, type Crosswalk, type Gate, type Zebra } from './zebras';

/** A pavement: x, y, z per point. */
export interface Pavement { points: Float32Array; key: string; /** Nobody leaves it but at its ends. */ platform?: boolean }

export type Pace = 'walk' | 'wait' | 'cross' | 'run' | 'down' | 'stand' | 'board';

/** An open door of a bus or tram at a stop. `id` stays the same while it is open; `left`: seconds until it shuts. */
export interface Door { id: string; x: number; z: number; left: number }

export interface Walker {
  id: number;
  dice: number;
  x: number; y: number; z: number;
  /** Clockwise from north, as cars have it. */
  yaw: number;
  speed: number;
  pace: Pace;
  /** Step phase, rad. */
  phase: number;
  fallen: number;
  path: Pavement;
  dir: 1 | -1;
  /** Next point of the path. */
  next: number;
  /** Own line on the pavement, m to the side. */
  shift: number;
  /** Where a crossing or an escape leads. */
  goal: { x: number; z: number } | null;
  then: { path: Pavement; dir: 1 | -1; next: number; /** Places to go first; `cross`: over the road. */ via?: { x: number; z: number; cross?: boolean }[] } | null;
  /** Zebra this walker heads for along the pavement. */
  toward: Gate | null;
  /** Zebra it waits at or walks on. */
  zebra: Crosswalk | null;
  timer: number;
  vx: number; vz: number;
  brisk: number;
}

/** A car as people see it. */
export interface Threat { x: number; z: number; yaw: number; speed: number; vx: number; vz: number; half: number; wide: number; player: boolean; /** A tram cannot steer, so people get off its track. */ rail?: boolean }

export interface PeopleOptions {
  count: number;
  random?: () => number;
  seen?: (x: number, z: number) => boolean;
  ground: (x: number, z: number) => number;
  /** True when nothing solid stands between two points. */
  clear: (ax: number, az: number, bx: number, bz: number) => boolean;
  /** Do the lights let people over here? */
  lights?: (ax: number, az: number, bx: number, bz: number) => boolean;
  /** Is this where cars drive? */
  road?: (x: number, z: number) => boolean;
  onHit?: (w: Walker, speed: number) => void;
}

const NEAR = 32, FAR = 150;
/** How far people walk over to another pavement, m. */
const HOP = 4, CROSSING = 19;
/** People walk so far along the pavement to a zebra rather than cross anywhere, in points of 2.5 m. */
const DETOUR = 28;
/** And so far over open ground, m. */
const STRAIGHT = 26;
/** Share of those who pass a zebra and cross there. */
const TEMPTED = 0.3;
/** A stop belongs to a pavement this near, unless it says otherwise; people walk so far to a door, m. */
const BESIDE = 7, DOOR = 15;
/** Stops on an island belong to a pavement this far off, those on a square even farther. */
const ISLAND = 32, SQUARE = 80;

/** On platforms people wait; few walk up and down. */
const QUIET = 0.2;

/** People on foot. They keep to the pavement, look before they cross and get out of the way. */
export class People {
  readonly walkers: Walker[] = [];
  private paths: Pavement[] = [];
  private gates = new Map<Pavement, Gate[]>();
  private keys = '';
  private weights: number[] = [];
  private total = 0;
  private next = 1;
  private wait = 0;
  private random: () => number;
  /** Stops where people wait, and those that have had theirs. */
  stops: { x: number; z: number; reach?: number }[] = [];
  private stocked = new Set<object>();
  /** Doors open now. */
  doors: Door[] = [];
  private opened = new Set<string>();

  constructor(private options: PeopleOptions) {
    this.random = options.random ?? Math.random;
  }

  clear(): void {
    this.walkers.length = 0;
    this.stocked.clear();
  }

  /** Takes the pavements of the loaded chunks; only looks closer when that set changed. */
  setPavements(chunks: Iterable<{ key: string; x: number; z: number; points: Float32Array; start: Uint32Array; strolls?: number; zebras?: Float32Array }>): void {
    const all = [...chunks], keys = all.map((c) => c.key).sort().join('|');
    if (keys === this.keys) return;
    this.keys = keys;
    const old = new Map<string, Pavement>(this.paths.map((p) => [p.key, p]));
    this.paths = [];
    for (const c of all)
      for (let i = 0; i < c.start.length - 1; i++) {
        const key = `${c.key}/${i}`, have = old.get(key);
        if (have) {
          this.paths.push(have);
          continue;
        }
        const points = c.points.slice(c.start[i] * 3, c.start[i + 1] * 3);
        for (let k = 0; k < points.length; k += 3) {
          points[k] += c.x;
          points[k + 2] += c.z;
        }
        this.paths.push({ points, key, platform: i >= (c.strolls ?? Infinity) });
      }
    this.total = 0;
    this.weights = this.paths.map((p) => (this.total += p.points.length * (p.platform ? QUIET : 1)));
    this.gates = gatesOf(joinZebras(all), this.options.road ?? (() => false), (x, z, reach, fits) => this.nearest(x, z, reach, fits));
    for (const w of this.walkers) w.toward = null;
    const alive = new Set(this.paths);
    for (let i = this.walkers.length - 1; i >= 0; i--) if (!alive.has(this.walkers[i].path)) this.walkers.splice(i, 1);
  }

  update(dt: number, x: number, z: number, threats: Threat[], horn: boolean, fresh = false): void {
    for (let i = this.walkers.length - 1; i >= 0; i--) {
      const w = this.walkers[i];
      if (Math.hypot(w.x - x, w.z - z) > FAR + 25) this.walkers.splice(i, 1);
    }
    this.wait -= dt;
    if (this.total && (fresh || this.wait <= 0)) {
      this.wait = 0.2;
      // As many as the pavements around can carry, a point every 2.5 m.
      let points = 0;
      for (const { points: p, platform } of this.paths) for (let i = 0; i < p.length; i += 30) if (Math.abs(p[i] - x) < FAR && Math.abs(p[i + 2] - z) < FAR) points += Math.min(10, (p.length - i) / 3) * (platform ? QUIET : 1);
      const most = Math.min(this.options.count, points / 7);
      for (let k = fresh ? this.options.count * 25 : 14; k > 0 && this.walkers.length < most; k--) this.spawn(x, z, fresh);
    }
    if (this.total) this.serveStops(x, z, fresh);
    for (const w of this.walkers) this.step(w, dt, threats, horn);
    this.keepApart(dt);
    for (let i = this.walkers.length - 1; i >= 0; i--) if (this.walkers[i].pace === 'board' && !this.walkers[i].goal) this.walkers.splice(i, 1);
  }

  private spawn(x: number, z: number, fresh: boolean): void {
    const roll = this.random() * this.total;
    let lo = 0, hi = this.weights.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.weights[m] < roll) lo = m + 1;
      else hi = m;
    }
    const path = this.paths[lo], n = path.points.length / 3, at = Math.floor(this.random() * n), px = path.points[at * 3], pz = path.points[at * 3 + 2], away = Math.hypot(px - x, pz - z);
    if (away > FAR || away < (fresh ? 7 : NEAR) || (!fresh && away < 90 && this.options.seen?.(px, pz))) return;
    if (this.walkers.filter((w) => Math.abs(w.x - px) + Math.abs(w.z - pz) < 14).length > 2) return;
    const dir = this.random() < 0.5 ? 1 : -1;
    // Some walk together.
    const group = this.random() < 0.28 ? 2 : 1, brisk = 1.05 + this.random() * 0.55;
    for (let g = 0; g < group; g++) this.walkers.push({
      id: this.next++, dice: this.random(), x: px, y: this.options.ground(px, pz), z: pz, yaw: 0, speed: brisk, pace: 'walk', phase: this.random() * 6, fallen: 0,
      path, dir, next: Math.min(n - 1, Math.max(0, at + dir)), shift: (g - 0.5 * (group - 1)) * 0.62 + (group > 1 ? 0 : (this.random() - 0.5) * 0.4), goal: null, then: null, toward: null, zebra: null, timer: 0, vx: 0, vz: 0, brisk,
    });
  }

  /** Nobody walks through another. */
  private keepApart(dt: number): void {
    const all = this.walkers, room = 0.58;
    for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) {
      const a = all[i], b = all[k], dx = b.x - a.x, dz = b.z - a.z;
      if (Math.abs(dx) > room || Math.abs(dz) > room || a.pace === 'down' || b.pace === 'down') continue;
      const d = Math.hypot(dx, dz);
      if (d > room) continue;
      // To the side as well, so two who meet head-on get past each other.
      const push = Math.min(0.02, (room - d) * dt * 4), nx = d > 1e-3 ? dx / d : 1, nz = d > 1e-3 ? dz / d : 0;
      for (const [w, s] of [[a, -1], [b, 1]] as const) {
        // Who stands stays put, others go round.
        const k = w.pace === 'stand' ? 0.3 : 1, x = w.x + (nx * 0.8 + nz * 0.6) * s * push * k, z = w.z + (nz * 0.8 - nx * 0.6) * s * push * k;
        if (this.options.clear(w.x, w.z, x + nx * s * 0.25, z + nz * s * 0.25)) [w.x, w.z] = [x, z];
      }
    }
  }

  private make(path: Pavement, next: number, dir: 1 | -1, x: number, z: number, more: Partial<Walker>): Walker {
    const brisk = 1.05 + this.random() * 0.55;
    return { id: this.next++, dice: this.random(), x, y: this.options.ground(x, z), z, yaw: 0, speed: 0, pace: 'walk', phase: this.random() * 6, fallen: 0, path, dir, next, shift: (this.random() - 0.5) * 0.4, goal: null, then: null, toward: null, zebra: null, timer: 0, vx: 0, vz: 0, brisk, ...more };
  }

  /** Pavement point nearest to a place. */
  private nearest(x: number, z: number, reach: number, fits?: (x: number, z: number) => boolean): { path: Pavement; at: number } | null {
    let best = reach * reach, out: { path: Pavement; at: number } | null = null;
    for (const path of this.paths) {
      const p = path.points;
      if (Math.abs(p[0] - x) > 260 + reach || Math.abs(p[2] - z) > 260 + reach) continue;
      for (let i = 0; i < p.length; i += 3) {
        const d = (p[i] - x) ** 2 + (p[i + 2] - z) ** 2;
        if (d < best && (!fits || fits(p[i], p[i + 2]))) [best, out] = [d, { path, at: i / 3 }];
      }
    }
    return out;
  }

  /** People wait at stops, get in where a door opens, and others get out. */
  private serveStops(x: number, z: number, fresh: boolean): void {
    for (const s of this.stops) {
      const away = Math.hypot(s.x - x, s.z - z);
      if (away > FAR + 20) this.stocked.delete(s);
      if (away > FAR - 5 || this.stocked.has(s) || this.walkers.length >= this.options.count * 1.25) continue;
      if (!fresh && away < 90 && this.options.seen?.(s.x, s.z)) continue;
      this.stocked.add(s);
      const spot = this.nearest(s.x, s.z, SQUARE);
      if (!spot) continue;
      const p = spot.path.points, n = p.length / 3, island = Math.hypot(p[spot.at * 3] - s.x, p[spot.at * 3 + 2] - s.z) > (s.reach ?? BESIDE);
      for (let k = Math.floor(this.random() * 4.6); k > 0; k--) {
        const at = Math.min(n - 1, Math.max(0, spot.at + Math.round((this.random() - 0.5) * 4))), cx = island ? s.x : p[at * 3], cz = island ? s.z : p[at * 3 + 2], wide = island ? 1.8 : 0.9;
        const px = cx + (this.random() - 0.5) * wide, pz = cz + (this.random() - 0.5) * wide;
        if (this.walkers.some((w) => Math.hypot(w.x - px, w.z - pz) < 0.6) || !this.options.clear(cx, cz, px, pz)) continue;
        this.walkers.push(this.make(spot.path, at, 1, px, pz, { pace: 'stand', timer: 40 + this.random() * 120, yaw: Math.atan2(s.x - px, pz - s.z) + (this.random() - 0.5) * 1.4 }));
      }
    }
    const now = new Set(this.doors.map((d) => d.id));
    for (const id of this.opened) if (!now.has(id)) this.opened.delete(id);
    for (const d of this.doors) {
      if (this.opened.has(d.id) || Math.hypot(d.x - x, d.z - z) > FAR) continue;
      this.opened.add(d.id);
      const spot = this.nearest(d.x, d.z, ISLAND);
      if (!spot || this.walkers.length >= this.options.count * 1.25) continue;
      const p = spot.path.points, to = { x: p[spot.at * 3], z: p[spot.at * 3 + 2] };
      if (!this.options.clear(d.x, d.z, to.x, to.z)) continue;
      for (let k = Math.floor(this.random() * 2.6); k > 0; k--) {
        const dir = this.random() < 0.5 ? 1 : -1;
        // One after the other.
        this.walkers.push(this.make(spot.path, spot.at, dir, d.x + (to.x - d.x) * 0.25 * k, d.z + (to.z - d.z) * 0.25 * k, { pace: 'cross', goal: to, then: { path: spot.path, dir, next: spot.at }, yaw: Math.atan2(to.x - d.x, d.z - to.z), speed: 0.8 }));
      }
    }
  }

  /** Waiting at a stop: gets in when a door opens near by, walks on when nothing came. */
  private stand(w: Walker, dt: number, threats: Threat[]): void {
    w.speed = Math.max(0, w.speed - 3 * dt);
    w.y = this.options.ground(w.x, w.z);
    let best = DOOR;
    for (const d of this.doors) {
      const away = Math.hypot(d.x - w.x, d.z - w.z);
      if (away < best && away < d.left * 1.3 && this.roadClear(w, d.x, d.z, threats) && this.options.clear(w.x, w.z, d.x, d.z)) [best, w.goal] = [away, { x: d.x, z: d.z }];
    }
    if (w.goal) w.pace = 'board';
    else if (w.timer < 0) {
      const p = w.path.points, goal = { x: p[w.next * 3], z: p[w.next * 3 + 2] };
      if (!this.options.clear(w.x, w.z, goal.x, goal.z)) return void (w.timer = 60);
      w.pace = 'walk';
      if (Math.hypot(goal.x - w.x, goal.z - w.z) < HOP) return;
      // Over the street first.
      Object.assign(w, { goal, then: { path: w.path, dir: w.dir, next: w.next }, pace: 'wait', timer: 0.5 });
    }
  }

  private step(w: Walker, dt: number, threats: Threat[], horn: boolean): void {
    w.timer -= dt;
    if (w.pace !== 'down') this.watchOut(w, threats, horn);
    if (w.pace === 'down') {
      const v = Math.hypot(w.vx, w.vz), k = Math.max(0, v - 4.5 * dt) / (v || 1);
      w.vx *= k;
      w.vz *= k;
      const nx = w.x + w.vx * dt, nz = w.z + w.vz * dt;
      if (this.options.clear(w.x, w.z, nx, nz)) [w.x, w.z] = [nx, nz];
      const rise = w.timer < 0;
      w.fallen = Math.min(1, Math.max(0, w.fallen + (rise ? -dt / 1.3 : dt / 0.28)));
      w.speed = 0;
      if (rise && !w.fallen) {
        w.pace = 'walk';
        w.goal = null;
      }
      w.y = this.options.ground(w.x, w.z);
      return;
    }
    if (w.pace === 'stand') return this.stand(w, dt, threats);
    if (w.pace === 'board' && w.goal && !this.doors.some((d) => Math.hypot(d.x - w.goal!.x, d.z - w.goal!.z) < 0.5)) {
      // Too late, it leaves. Back to the pavement.
      const p = w.path.points;
      w.pace = 'cross';
      w.goal = { x: p[w.next * 3], z: p[w.next * 3 + 2] };
      w.then = { path: w.path, dir: w.dir, next: w.next };
    }
    let tx: number, tz: number, want = w.brisk;
    if (w.goal) [tx, tz] = [w.goal.x, w.goal.z];
    else [tx, tz] = this.aim(w);
    if (w.pace === 'wait') {
      want = 0;
      if (w.timer < 0) {
        w.timer = 0.4;
        if ((this.options.lights?.(w.x, w.z, tx, tz) ?? true) && this.roadClear(w, tx, tz, threats)) w.pace = 'cross';
      }
    } else if (w.pace === 'cross') want = Math.max(1.5, w.brisk * 1.1);
    else if (w.pace === 'run') {
      want = 4.4;
      if (w.timer < 0) {
        w.pace = 'walk';
        w.goal = w.then = null;
      }
    }
    // Nobody walks into the side of a moving car.
    if (w.pace !== 'run' && want && this.touches(w, threats)) want = 0;
    const dx = tx - w.x, dz = tz - w.z, d = Math.hypot(dx, dz);
    const reach = w.goal ? 0.35 : 0.9;
    if (d < reach) this.arrive(w);
    else {
      const yaw = Math.atan2(dx, -dz), turn = Math.atan2(Math.sin(yaw - w.yaw), Math.cos(yaw - w.yaw));
      w.yaw += turn * Math.min(1, dt * (w.pace === 'run' ? 14 : 6));
      if (Math.abs(turn) > 1.3 && w.pace !== 'run') want *= 0.3;
    }
    w.speed += (want - w.speed) * Math.min(1, dt * (w.pace === 'run' ? 12 : 4));
    w.x += Math.sin(w.yaw) * w.speed * dt;
    w.z -= Math.cos(w.yaw) * w.speed * dt;
    w.phase = (w.phase + (w.speed * dt * Math.PI * 2) / (w.speed > 2.6 ? 2.3 : 1.42)) % (Math.PI * 2);
    const y = this.options.ground(w.x, w.z);
    w.y += (y - w.y) * Math.min(1, dt * 14);
  }

  /** The next point of the path, moved to this walker's own line. */
  private aim(w: Walker): [number, number] {
    const p = w.path.points, i = w.next, a = Math.max(0, i - 1), b = Math.min(p.length / 3 - 1, i + 1);
    const dx = p[b * 3] - p[a * 3], dz = p[b * 3 + 2] - p[a * 3 + 2], len = Math.hypot(dx, dz) || 1;
    return [p[i * 3] - (dz / len) * w.shift, p[i * 3 + 2] + (dx / len) * w.shift];
  }

  private arrive(w: Walker): void {
    if (w.then) {
      const step = w.then.via?.shift();
      if (step) {
        w.goal = step;
        w.pace = step.cross ? 'wait' : 'walk';
        w.timer = 0.3 + this.random() * 0.5;
        if (!step.cross) w.zebra = null;
        return;
      }
      const { path, dir, next } = w.then;
      Object.assign(w, { path, dir, next });
      w.then = w.goal = w.zebra = null;
      w.pace = 'walk';
      return;
    }
    if (w.goal) {
      w.goal = null;
      return;
    }
    const n = w.path.points.length / 3, next = w.next + w.dir, gates = this.gates.get(w.path) ?? [];
    const here = w.toward?.at === w.next ? w.toward : !w.toward && this.random() < TEMPTED ? gates.find((g) => g.at === w.next) : undefined;
    if (here && this.cross(w, here)) return;
    if (next >= 0 && next < n) {
      w.next = next;
      return;
    }
    // End of this pavement: go on along another one, across the street, or back.
    const options: { path: Pavement; dir: 1 | -1; next: number; d: number; x: number; z: number }[] = [];
    for (const path of this.paths) {
      if (path === w.path) continue;
      // Off a platform only where a pavement begins right beside it, never over the tracks.
      const far = path.platform || w.path.platform ? HOP : CROSSING, p = path.points, m = p.length / 3;
      if (Math.abs(p[0] - w.x) > 90 && Math.abs(p[m * 3 - 3] - w.x) > 90) continue;
      for (const [at, dir] of [[0, 1], [m - 1, -1]] as [number, 1 | -1][]) {
        const d = Math.hypot(p[at * 3] - w.x, p[at * 3 + 2] - w.z);
        if (d < far) options.push({ path, dir, next: Math.min(m - 1, Math.max(0, at + dir)), d, x: p[at * 3], z: p[at * 3 + 2] });
      }
    }
    options.sort((a, b) => a.d - b.d);
    // Nobody crosses just anywhere with a zebra near by.
    const road = this.options.road ?? (() => true), same = options.filter((o) => o.d <= HOP || offRoad(road, w.x, w.z, o.x, o.z));
    if (!same.length && !w.path.platform) {
      const gate = gates.filter((g) => Math.abs(g.at - w.next) < DETOUR).sort((a, b) => Math.abs(a.at - w.next) - Math.abs(b.at - w.next))[0];
      if (gate && w.toward !== gate) {
        w.toward = gate;
        w.dir = gate.at < w.next ? -1 : 1;
        if (gate.at !== w.next) w.next += w.dir;
        return;
      }
      const free = [...this.gates.values()].flat().map((g) => ({ g, d: Math.hypot(g.x - w.x, g.z - w.z) })).filter((q) => q.d < STRAIGHT).sort((a, b) => a.d - b.d);
      for (const { g } of free) if (offRoad(road, w.x, w.z, g.x, g.z) && this.cross(w, g)) return;
    }
    w.toward = null;
    const good = (same.length ? same : options).filter((o) => this.options.clear(w.x, w.z, o.x, o.z)).slice(0, 4), pick = good[Math.floor(this.random() * Math.min(good.length, 3))];
    if (!pick) {
      w.dir = -w.dir as 1 | -1;
      w.next = Math.min(n - 1, Math.max(0, w.next + w.dir));
      return;
    }
    w.goal = { x: pick.x, z: pick.z };
    w.then = { path: pick.path, dir: pick.dir, next: pick.next };
    if (!same.length) {
      w.pace = 'wait';
      w.timer = 0.5 + this.random() * 1.5;
    }
  }

  /** Over a zebra: to its end, wait, over, and on along the other pavement. */
  private cross(w: Walker, gate: Gate): boolean {
    const { far } = gate, p = far.path.points, x = p[far.at * 3], z = p[far.at * 3 + 2];
    w.toward = null;
    if (!this.options.clear(w.x, w.z, gate.x, gate.z) || !this.options.clear(gate.x, gate.z, far.x, far.z) || !this.options.clear(far.x, far.z, x, z)) return false;
    const dir = this.random() < 0.5 ? 1 : -1, side = (this.random() - 0.5) * gate.over.half, l = Math.hypot(far.x - gate.x, far.z - gate.z), ox = (-(far.z - gate.z) / l) * side, oz = ((far.x - gate.x) / l) * side;
    w.goal = { x: gate.x + ox, z: gate.z + oz };
    w.then = { path: far.path, dir, next: far.at, via: [{ x: far.x + ox, z: far.z + oz, cross: true }, { x, z }] };
    w.zebra = gate.over;
    return true;
  }

  /** Zebras where somebody waits or walks. Cars let them go first. */
  *busy(): Generator<Zebra> {
    for (const w of this.walkers) if (w.zebra && (w.pace === 'wait' || w.pace === 'cross')) yield* w.zebra.parts;
  }

  private touches(w: Walker, threats: Threat[]): boolean {
    const x = w.x + Math.sin(w.yaw) * 0.8, z = w.z - Math.cos(w.yaw) * 0.8;
    return threats.some((t) => {
      const dx = x - t.x, dz = z - t.z;
      if (Math.abs(dx) > 9 || Math.abs(dz) > 9 || Math.hypot(t.vx, t.vz) < 0.3) return false;
      const s = Math.sin(t.yaw), c = Math.cos(t.yaw), out = Math.abs(dx * c + dz * s), now = Math.abs((w.x - t.x) * c + (w.z - t.z) * s);
      return Math.abs(dx * s - dz * c) < t.half + 0.5 && out < t.wide + 0.5 && out < now;
    });
  }

  private roadClear(w: Walker, tx: number, tz: number, threats: Threat[]): boolean {
    const mx = (w.x + tx) / 2, mz = (w.z + tz) / 2, need = Math.hypot(tx - w.x, tz - w.z) / 1.6 + 1.2;
    return !threats.some((t) => {
      const v = Math.hypot(t.vx, t.vz), dx = mx - t.x, dz = mz - t.z, d = Math.hypot(dx, dz);
      if (v < 0.8) return false;
      const along = (dx * t.vx + dz * t.vz) / v, side = Math.abs(dx * t.vz - dz * t.vx) / v;
      // One so near may turn in here.
      return along > -3 && ((along < v * need && side < 9 && d < 70) || d < 13);
    });
  }

  private watchOut(w: Walker, threats: Threat[], horn: boolean): void {
    for (const t of threats) {
      const dx = w.x - t.x, dz = w.z - t.z;
      if (Math.abs(dx) > 45 || Math.abs(dz) > 45) continue;
      const s = Math.sin(t.yaw), c = Math.cos(t.yaw), ahead = dx * s - dz * c, right = dx * c + dz * s, v = Math.hypot(t.vx, t.vz);
      // Touched by the car.
      if (Math.abs(ahead) < t.half + 0.22 && Math.abs(right) < t.wide + 0.2) {
        if (v > 1.8) {
          w.pace = 'down';
          w.timer = 3.5 + this.random() * 3;
          const k = Math.min(0.75, 9 / v);
          [w.vx, w.vz] = [t.vx * k + (dx - 0) * 0.3, t.vz * k + dz * 0.3];
          w.goal = w.then = w.zebra = null;
          this.options.onHit?.(w, v);
          return;
        }
        const out = right > 0 ? 1 : -1, push = t.wide + 0.24 - Math.abs(right);
        w.x += c * out * push;
        w.z += s * out * push;
      }
      if (w.pace === 'run' || v < 2.2 || (!t.player && !t.rail && w.pace !== 'cross')) continue;
      // On course to be hit within the next moments?
      const along = (dx * t.vx + dz * t.vz) / v, side = (dx * -t.vz + dz * t.vx) / v, time = along / v, margin = t.wide + (Math.abs(right) < 3 ? 0.75 : 0.45);
      const alarm = horn && t.player && along > 0 && along < 16 && Math.abs(side) < 3.2;
      if (!alarm && (along < 0 || time > 1.5 || Math.abs(side) > margin)) continue;
      const out = side >= 0 ? 1 : -1, far = 2.6 + this.random() * 1.4;
      for (const way of [out, -out]) {
        const gx = w.x - (t.vz / v) * way * far, gz = w.z + (t.vx / v) * way * far;
        if (!this.options.clear(w.x, w.z, gx, gz)) continue;
        w.pace = 'run';
        w.goal = { x: gx, z: gz };
        w.then = w.zebra = null;
        w.timer = 1.1;
        break;
      }
    }
  }
}
