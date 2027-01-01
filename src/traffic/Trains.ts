import type { Coach } from './Trams';
import type { Zebra } from './zebras';

/** Written by tools/map/twb/trains.py: steps in cm; distance of the nose at every second, steps in dm; heights on bridges, cm. */
export interface TrainFile {
  length: number;
  routes: { line: string; out: boolean; start: number; every: number; p: number[]; d: number[]; s: [at: number, name: string][]; z?: number[] }[];
  crossings: { x: number; z: number; ux: number; uz: number; half: number; width: number; oneway: boolean; street: boolean; at: [route: number, at: number][] }[];
}

interface Route { start: number; every: number; x: Float64Array; z: Float64Array; y: Float32Array; at: Float64Array; d: Float64Array }

/** A train on its way. `coaches` from the nose back; y is NaN where no ground is loaded. */
export interface Train { id: number; route: number; s: number; speed: number; coaches: Coach[]; horn: number }

/** Where a street meets the tracks. */
export interface Crossing {
  x: number; z: number;
  /** Way of the street; half the way over the tracks; its width. */
  ux: number; uz: number; half: number; width: number; oneway: boolean; street: boolean;
  /** As drivers see it, kerb to kerb over the rails. */
  zone: Zebra;
  closed: boolean;
  /** Seconds since the lights came on, or since they went out. */
  since: number;
  /** 0 = arms up, 1 = down. */
  arm: number;
}

/** Cars of a train from the front, m: as tools/car/train.py makes them. They share the bogies between them. */
export const TRAIN = { cars: [20.5, 16.5, 16.5, 20.5], wide: 1.6, high: 4.2, length: 74 };
/** From the nose to the first bogie, m. */
const NOSE = 3.6;
/** Nobody sees or hears a train past this, m. */
const FAR = 1000;
/** The lights come on this long before the nose arrives; the arms start later and take a while, s. */
const WARN = 26, LATER = 6, MOVE = 7;

/** Passenger trains on the real tracks. They run by the clock alone, so crossings know them long before. */
export class Trains {
  list: Train[] = [];
  readonly crossings: Crossing[] = [];
  private routes: Route[] = [];
  private hits: [number, number][][] = [];

  constructor(private height: (x: number, z: number) => number, private far = FAR) {}

  lay(file: TrainFile): void {
    this.routes = file.routes.map((r) => {
      const n = r.p.length / 2, x = new Float64Array(n), z = new Float64Array(n), at = new Float64Array(n), d = new Float64Array(r.d.length);
      for (let i = 0, cx = 0, cz = 0; i < n; i++) {
        x[i] = (cx += r.p[i * 2]) / 100;
        z[i] = (cz += r.p[i * 2 + 1]) / 100;
        if (i) at[i] = at[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
      }
      for (let i = 0, s = 0; i < d.length; i++) d[i] = (s += r.d[i]) / 10;
      return { start: r.start, every: r.every, x, z, at, d, y: Float32Array.from({ length: n }, (_, i) => (r.z ? r.z[i] / 100 : 0)) };
    });
    this.crossings.length = this.hits.length = 0;
    for (const c of file.crossings) {
      const w = c.width / 2 + 1;
      this.hits.push(c.at);
      this.crossings.push({ ...c, closed: false, since: 99, arm: 0, zone: { ax: c.x - c.uz * w, az: c.z + c.ux * w, bx: c.x + c.uz * w, bz: c.z - c.ux * w, half: c.half + 3 } });
    }
  }

  /** Distance of the nose at a time of a run, smooth between the seconds. Outside the run it stands. */
  private nose(r: Route, t: number): number {
    const d = r.d, last = d.length - 1;
    if (t <= 0) return d[0];
    if (t >= last) return d[last];
    const i = Math.floor(t), u = t - i, a = d[i], b = d[i + 1], ma = (b - (d[i - 1] ?? 2 * a - b)) / 2, mb = ((d[i + 2] ?? 2 * b - a) - a) / 2;
    return a + u * (ma + u * (3 * (b - a) - 2 * ma - mb + u * (ma + mb - 2 * (b - a))));
  }

  /** Trains of a route that are on their way: number and seconds since the start. */
  private *running(r: Route, clock: number): Generator<[number, number]> {
    for (let k = Math.floor((clock - r.start) / r.every); clock - r.start - k * r.every < r.d.length - 1; k--) yield [k, clock - r.start - k * r.every];
  }

  private sample(r: Route, s: number): { x: number; y: number; z: number } {
    let lo = 0, hi = r.at.length - 2;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (r.at[m] <= s) lo = m;
      else hi = m - 1;
    }
    const u = (s - r.at[lo]) / (r.at[lo + 1] - r.at[lo] || 1), x = r.x[lo] + (r.x[lo + 1] - r.x[lo]) * u, z = r.z[lo] + (r.z[lo + 1] - r.z[lo]) * u;
    return { x, z, y: r.y[lo] && r.y[lo + 1] ? r.y[lo] + (r.y[lo + 1] - r.y[lo]) * u : this.height(x, z) };
  }

  update(dt: number, clock: number, x: number, z: number): void {
    const before = this.list;
    this.list = [];
    for (const [n, r] of this.routes.entries()) for (const [k, t] of this.running(r, clock)) {
      const s = this.nose(r, t), mid = this.sample(r, s - TRAIN.length / 2);
      if (Math.hypot(mid.x - x, mid.z - z) > this.far) continue;
      const id = (k + 5000) * this.routes.length + n, train = before.find((q) => q.id === id) ?? { id, route: n, s, speed: 0, horn: 0, coaches: TRAIN.cars.map(() => ({ x: 0, y: NaN, z: 0, yaw: 0, pitch: 0 })) };
      train.s = s;
      train.speed = Math.max(0, (this.nose(r, t + 0.1) - this.nose(r, t - 0.1)) / 0.2);
      train.horn = Math.max(0, train.horn - dt);
      this.place(train, r);
      if (train.speed > 4 && !train.horn && this.inTheWay(r, s, train.speed, x, z)) train.horn = 4;
      this.list.push(train);
    }
    for (const [i, c] of this.crossings.entries()) {
      const closed = this.hits[i].some(([n, at]) => {
        const r = this.routes[n];
        for (const [, t] of this.running(r, clock + WARN)) if (at < this.nose(r, t) + 4 && at > this.nose(r, t - WARN) - TRAIN.length - 5) return true;
        return false;
      });
      c.since = closed === c.closed ? c.since + dt : 0;
      c.closed = closed;
      c.arm = Math.min(1, Math.max(0, c.arm + (closed ? (c.since > LATER ? dt : 0) : -dt) / MOVE));
    }
  }

  private place(t: Train, r: Route): void {
    let s = t.s;
    for (const [i, c] of t.coaches.entries()) {
      const long = TRAIN.cars[i], fore = i ? 0 : NOSE, aft = i === t.coaches.length - 1 ? NOSE : 0;
      const f = this.sample(r, s - fore), b = this.sample(r, s - long + aft), dx = f.x - b.x, dy = f.y - b.y, dz = f.z - b.z, l = Math.hypot(dx, dz) || 1, k = (long / 2 - aft) / l;
      c.x = b.x + dx * k;
      c.y = b.y + dy * k;
      c.z = b.z + dz * k;
      c.yaw = Math.atan2(dx, -dz);
      c.pitch = Math.atan2(dy, l);
      s -= long;
    }
  }

  /** Someone is on the track in front. */
  private inTheWay(r: Route, s: number, v: number, x: number, z: number): boolean {
    for (let a = 2; a < v * 9; a += 4) {
      const p = this.sample(r, Math.min(s + a, r.at[r.at.length - 1]));
      if (Math.hypot(p.x - x, p.z - z) < 3.4) return true;
    }
    return false;
  }
}
