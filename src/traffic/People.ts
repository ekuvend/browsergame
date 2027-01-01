/** A pavement: x, y, z per point. */
export interface Pavement { points: Float32Array; key: string }

export type Pace = 'walk' | 'wait' | 'cross' | 'run' | 'down';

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
  then: { path: Pavement; dir: 1 | -1; next: number } | null;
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
  onHit?: (w: Walker, speed: number) => void;
}

const NEAR = 32, FAR = 150;
/** How far people walk over to another pavement, m. */
const HOP = 4, CROSSING = 19;

/** People on foot. They keep to the pavement, look before they cross and get out of the way. */
export class People {
  readonly walkers: Walker[] = [];
  private paths: Pavement[] = [];
  private keys = '';
  private weights: number[] = [];
  private total = 0;
  private next = 1;
  private wait = 0;
  private random: () => number;

  constructor(private options: PeopleOptions) {
    this.random = options.random ?? Math.random;
  }

  clear(): void {
    this.walkers.length = 0;
  }

  /** Takes the pavements of the loaded chunks; only looks closer when that set changed. */
  setPavements(chunks: Iterable<{ key: string; x: number; z: number; points: Float32Array; start: Uint32Array }>): void {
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
        this.paths.push({ points, key });
      }
    this.total = 0;
    this.weights = this.paths.map((p) => (this.total += p.points.length));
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
      for (const { points: p } of this.paths) for (let i = 0; i < p.length; i += 30) if (Math.abs(p[i] - x) < FAR && Math.abs(p[i + 2] - z) < FAR) points += Math.min(10, (p.length - i) / 3);
      const most = Math.min(this.options.count, points / 7);
      for (let k = fresh ? this.options.count * 25 : 14; k > 0 && this.walkers.length < most; k--) this.spawn(x, z, fresh);
    }
    for (const w of this.walkers) this.step(w, dt, threats, horn);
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
      path, dir, next: Math.min(n - 1, Math.max(0, at + dir)), shift: (g - 0.5 * (group - 1)) * 0.62 + (group > 1 ? 0 : (this.random() - 0.5) * 0.4), goal: null, then: null, timer: 0, vx: 0, vz: 0, brisk,
    });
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
      Object.assign(w, w.then);
      w.then = w.goal = null;
      w.pace = 'walk';
      return;
    }
    if (w.goal) {
      w.goal = null;
      return;
    }
    const n = w.path.points.length / 3, next = w.next + w.dir;
    if (next >= 0 && next < n) {
      w.next = next;
      return;
    }
    // End of this pavement: go on along another one, across the street, or back.
    const options: { path: Pavement; dir: 1 | -1; next: number; d: number; x: number; z: number }[] = [];
    for (const path of this.paths) {
      if (path === w.path) continue;
      const p = path.points, m = p.length / 3;
      if (Math.abs(p[0] - w.x) > 90 && Math.abs(p[m * 3 - 3] - w.x) > 90) continue;
      for (const [at, dir] of [[0, 1], [m - 1, -1]] as [number, 1 | -1][]) {
        const d = Math.hypot(p[at * 3] - w.x, p[at * 3 + 2] - w.z);
        if (d < CROSSING) options.push({ path, dir, next: Math.min(m - 1, Math.max(0, at + dir)), d, x: p[at * 3], z: p[at * 3 + 2] });
      }
    }
    options.sort((a, b) => a.d - b.d);
    const good = options.filter((o) => this.options.clear(w.x, w.z, o.x, o.z)).slice(0, 4), pick = good[Math.floor(this.random() * Math.min(good.length, 3))];
    if (!pick) {
      w.dir = -w.dir as 1 | -1;
      w.next = Math.min(n - 1, Math.max(0, w.next + w.dir));
      return;
    }
    w.goal = { x: pick.x, z: pick.z };
    w.then = { path: pick.path, dir: pick.dir, next: pick.next };
    if (pick.d > HOP) {
      w.pace = 'wait';
      w.timer = 0.5 + this.random() * 1.5;
    }
  }

  private roadClear(w: Walker, tx: number, tz: number, threats: Threat[]): boolean {
    const mx = (w.x + tx) / 2, mz = (w.z + tz) / 2, need = Math.hypot(tx - w.x, tz - w.z) / 1.6 + 1.2;
    return !threats.some((t) => {
      const v = Math.hypot(t.vx, t.vz), dx = mx - t.x, dz = mz - t.z, d = Math.hypot(dx, dz);
      if (v < 0.8) return false;
      const along = (dx * t.vx + dz * t.vz) / v, side = Math.abs(dx * t.vz - dz * t.vx) / v;
      return along > -3 && along < v * need && side < 9 && d < 70;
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
          w.goal = w.then = null;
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
        w.then = null;
        w.timer = 1.1;
        break;
      }
    }
  }
}
