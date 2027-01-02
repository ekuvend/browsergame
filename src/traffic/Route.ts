import { WAY } from '../map/build/lanes';
import { onward, turnInto, type Link, type Node } from './LaneGraph';

/** Metres between two points of a route. */
export const STEP = 1.5;

/** Speed on a winter day by street rank, m/s. */
const PACE = [17.5, 13.6, 13.2, 12, 9.2, 7.5];
/** Side push drivers accept on snow, m/s². */
const SIDEWAYS = 1.7;

/** One way through a junction. `lane` is where it came from; `path` holds x, z along it once known. */
export interface Crossing { node: Node; enter: number; leave: number; from: Link; to: Link; light: boolean; lane: number; path: number[] | null; /** The same for a long body. */ swept?: number[] }
export interface Halt { at: number; phase: number }

interface Offset { line: Float32Array; length: number }

/** The lane as its own line, mitred at bends. Cached on the link. */
const cache = new WeakMap<Link, Map<number, Offset>>();
export function laneLine(l: Link, lane: number): Offset {
  let set = cache.get(l);
  if (!set) cache.set(l, (set = new Map()));
  const old = set.get(lane);
  if (old) return old;
  const p = l.line, n = p.length / 3, off = l.lanes[Math.min(lane, l.lanes.length - 1)], line = new Float32Array(p.length);
  const dir = (i: number) => {
    const dx = p[i * 3 + 3] - p[i * 3], dz = p[i * 3 + 5] - p[i * 3 + 2], len = Math.hypot(dx, dz) || 1;
    return [dx / len, dz / len];
  };
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = dir(Math.max(0, i - 1)), b = dir(Math.min(n - 2, i));
    let nx = -(a[1] + b[1]), nz = a[0] + b[0];
    const k = Math.max(0.5, (nx * nx + nz * nz) / 4), size = Math.hypot(nx, nz) || 1;
    nx /= size;
    nz /= size;
    const o = off / Math.sqrt(k);
    line[i * 3] = p[i * 3] + nx * o;
    line[i * 3 + 1] = p[i * 3 + 1];
    line[i * 3 + 2] = p[i * 3 + 2] + nz * o;
    if (i) length += Math.hypot(line[i * 3] - line[i * 3 - 3], line[i * 3 + 2] - line[i * 3 - 1]);
  }
  const out = { line, length };
  set.set(lane, out);
  return out;
}

/** Where a lane first comes too close to another street that runs into the same
 *  junction, metres before its end. Drivers wait there, not at the node itself. */
const mouths = new WeakMap<Link, Map<number, number>>();
export function mouth(l: Link, lane: number): number {
  let set = mouths.get(l);
  if (!set) mouths.set(l, (set = new Map()));
  const old = set.get(lane);
  if (old !== undefined) return old;
  const { line, length } = laneLine(l, lane), others = l.to.into.filter((o) => o !== l && o !== l.back).flatMap((o) => o.lanes.map((_, i) => laneLine(o, i).line));
  let far = 0, run = length;
  for (let i = 3; i < line.length && others.length; i += 3) {
    const len = Math.hypot(line[i] - line[i - 3], line[i + 2] - line[i - 1]);
    for (let s = 0; s < len && !far; s += 1) {
      if (run - s > 45) continue;
      const x = line[i - 3] + ((line[i] - line[i - 3]) * s) / len, z = line[i - 1] + ((line[i + 2] - line[i - 1]) * s) / len;
      if (others.some((o) => near(o, x, z, 2.5))) far = run - s;
    }
    if (far) break;
    run -= len;
  }
  set.set(lane, far);
  return far;
}

function near(line: Float32Array, x: number, z: number, r: number): boolean {
  for (let i = 3; i < line.length; i += 3) {
    const ax = line[i - 3], az = line[i - 1], dx = line[i] - ax, dz = line[i + 2] - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    if (Math.hypot(ax + dx * t - x, az + dz * t - z) < r) return true;
  }
  return false;
}

/** Buses keep to streets of this rank or bigger. */
const BUS_RANK = 3;
const roomy = new WeakMap<Link, boolean>();
/** Big enough, and a bus fits past the others, also in the bends, where its front swings out. */
export function forBus(l: Link): boolean {
  if (l.rank > BUS_RANK) return false;
  if (!l.back) return true;
  let ok = roomy.get(l);
  if (ok !== undefined) return ok;
  const { line, length } = laneLine(l, l.lanes.length - 1), off = l.lanes[l.lanes.length - 1], on = (at: number) => {
    let i = 3, run = 0, len = 0;
    for (; i < line.length; i += 3, run += len) if (run + (len = Math.hypot(line[i] - line[i - 3], line[i + 2] - line[i - 1])) >= at || i + 3 >= line.length) break;
    const k = len ? (at - run) / len : 0;
    return [line[i - 3] + (line[i] - line[i - 3]) * k, line[i - 1] + (line[i + 2] - line[i - 1]) * k];
  };
  ok = off >= 1.43;
  for (let s = 5; ok && s + 5 <= length; s += 2) {
    const [ax, az] = on(s - 5), [bx, bz] = on(s), [cx, cz] = on(s + 5), ux = bx - ax, uz = bz - az, vx = cx - bx, vz = cz - bz;
    // To the right the front swings out to the others, to the left the middle cuts in.
    const bend = Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz) / 5;
    ok = off * 2 > 2.5 + (bend > 0 ? 13.6 : -4.4) * bend;
  }
  roomy.set(l, ok);
  return ok;
}

/** Where a car is going: evenly spaced points along lanes and round corners. */
export class Route {
  /** x, y, z, highest speed. */
  points: number[] = [];
  /** Distance along the route of points[0]. */
  start = 0;
  crossings: Crossing[] = [];
  halts: Halt[] = [];
  link: Link;
  lane: number;
  /** The stretches the route runs on: where distance 0 and the last point of each lane lie on the route. */
  legs: { link: Link; lane: number; zero: number; till: number }[] = [];
  /** What the last arrows in this lane allow, as bits; 0 = no arrows. */
  private ways = 0;
  /** How far along its lane the last point lies. */
  private at: number;
  /** Bridge deck or ground under each point. */
  bridge: boolean[] = [];

  constructor(link: Link, lane: number, at: number, private random: () => number, private bus = false) {
    this.link = link;
    this.lane = Math.min(lane, link.lanes.length - 1);
    this.at = at;
    this.halt(link, at);
    this.follow(at, at + 0.01);
    this.enter(link, this.lane, at);
  }

  private enter(link: Link, lane: number, at: number): void {
    this.legs.push({ link, lane, zero: this.end - at, till: Infinity });
    if (link.arrows.length) this.ways = link.arrows[lane] ?? 0;
  }

  get end(): number {
    return this.start + (this.points.length / 4 - 1) * STEP;
  }

  private halt(l: Link, from: number): void {
    // Distances on the lane and on the centre line differ by less than a car.
    if (l.light && l.light.at >= from) this.halts.push({ at: this.end + l.light.at - from, phase: l.light.phase });
  }

  private carry = 0;
  /** Adds points along a straight piece. */
  private piece(ax: number, ay: number, az: number, bx: number, by: number, bz: number, bridge: boolean, pace: number): void {
    const len = Math.hypot(bx - ax, bz - az);
    let t = this.points.length ? STEP - this.carry : 0;
    for (; t <= len; t += STEP) {
      const k = len ? t / len : 0;
      this.points.push(ax + (bx - ax) * k, ay + (by - ay) * k, az + (bz - az) * k, pace);
      this.bridge.push(bridge);
    }
    this.carry = len - (t - STEP);
  }

  /** Along the present lane between two distances. */
  private follow(from: number, to: number): void {
    const { line } = laneLine(this.link, this.lane), pace = PACE[this.link.rank];
    let run = 0;
    for (let i = 3; i < line.length; i += 3) {
      const len = Math.hypot(line[i] - line[i - 3], line[i + 2] - line[i - 1]), a = Math.max(from, run), b = Math.min(to, run + len);
      if (b > a && len > 0) {
        const p = (d: number) => {
          const k = (d - run) / len;
          return [line[i - 3] + (line[i] - line[i - 3]) * k, line[i - 2] + (line[i + 1] - line[i - 2]) * k, line[i - 1] + (line[i + 2] - line[i - 1]) * k] as const;
        };
        this.piece(...p(a), ...p(b), this.link.bridge, pace);
      }
      run += len;
    }
    this.at = to;
  }

  /** Picks a street, drives round the corner. False at the end of the loaded map. */
  private corner(): boolean {
    const l = this.link, options = onward(l).filter((o) => !o.dead);
    if (!options.length) return false;
    // Most people stay on the bigger street.
    const wrong = (a: number) => (a > 0.5 && this.lane > 0) || (a < -0.5 && this.lane < l.lanes.length - 1) ? 0.01 : 1;
    // Painted arrows bind where there is a choice.
    const painted = l.to.arms > 2 && options.length > 1 ? this.ways : 0, way = (a: number) => (a > 0.5 ? WAY.right : a < -0.5 ? WAY.left : WAY.ahead);
    const barred = (a: number) => (painted ? (painted & way(a) ? 1 : 0.0005) : wrong(a));
    const weight = options.map((o) => (Math.abs(turnInto(l, o)) < 0.5 ? 3 : 1) * barred(turnInto(l, o)) * 0.62 ** (o.rank - Math.min(...options.map((q) => q.rank))) * (this.bus && !forBus(o) ? 0.001 : 1));
    let roll = this.random() * weight.reduce((a, b) => a + b, 0), next = options[0];
    for (let i = 0; i < options.length; i++) if ((roll -= weight[i]) <= 0) { next = options[i]; break; }

    const angle = turnInto(l, next), here = laneLine(l, this.lane);
    // Turn right from the right lane into the right lane, left from and into the left.
    const lane = angle > 0.5 ? 0 : angle < -0.5 ? next.lanes.length - 1 : Math.min(this.lane, next.lanes.length - 1);
    const there = laneLine(next, lane), bend = Math.tan(Math.min(Math.abs(angle), 2.2) / 2);
    const wide = Math.abs(angle) < 0.15 && l.lanes[this.lane] === next.lanes[lane] ? 0.5 : (3 + 6 * bend) * (this.bus ? 1.5 : 1);
    const cut = Math.max(this.at, here.length - Math.min(wide + (angle > 0 ? 1.5 : 0), here.length * 0.45));
    let into = Math.min(wide + (angle > 0 ? 1.5 : 0), there.length * 0.45);
    this.follow(this.at, cut);
    this.legs[this.legs.length - 1].till = this.end;
    if (l.to.arms > 2) this.ways = 0;
    const enter = Math.min(this.end, this.end + here.length - cut - mouth(l, this.lane)), p = this.tip(here, cut);
    let q = this.tip(there, into);
    // Our line may reach the new lane only past that point, when lanes lie far off the middle. Then join it farther on, or the car would turn back.
    const past = () => {
      const cross = p.dx * q.dz - p.dz * q.dx;
      return Math.abs(cross) > 0.12 && ((q.x - p.x) * q.dz - (q.z - p.z) * q.dx) / cross > 0 && ((q.z - p.z) * p.dx - (q.x - p.x) * p.dz) / cross < 1;
    };
    while (past() && into + 1.5 < there.length * 0.8) q = this.tip(there, (into += 1.5));
    // Curve through the point where both lanes would meet.
    const cross = p.dx * q.dz - p.dz * q.dx, dx = q.x - p.x, dz = q.z - p.z, gap = Math.hypot(dx, dz);
    let mx = p.x + dx / 2, mz = p.z + dz / 2;
    if (Math.abs(cross) > 0.12) {
      const u = (dx * q.dz - dz * q.dx) / cross;
      if (u > 0 && u < gap * 2) [mx, mz] = [p.x + p.dx * u, p.z + p.dz * u];
    }
    const n = Math.max(1, Math.ceil(gap / 1.2)), pace = Math.min(PACE[l.rank], PACE[next.rank]), bridge = l.bridge || next.bridge;
    let ox = p.x, oy = p.y, oz = p.z;
    for (let i = 1; i <= n; i++) {
      const t = i / n, s = 1 - t, x = s * s * p.x + 2 * s * t * mx + t * t * q.x, z = s * s * p.z + 2 * s * t * mz + t * t * q.z, y = p.y + (q.y - p.y) * t;
      this.piece(ox, oy, oz, x, y, z, bridge, pace);
      [ox, oy, oz] = [x, y, z];
    }
    if (l.to.arms > 2) this.crossings.push({ node: l.to, enter, leave: this.end + 3, from: l, to: next, light: !!l.light, lane: this.lane, path: null });
    this.link = next;
    this.lane = lane;
    this.at = into;
    this.halt(next, into);
    this.enter(next, lane, into);
    return true;
  }

  private tip(o: Offset, at: number) {
    const { line } = o;
    let run = 0;
    for (let i = 3; ; i += 3) {
      const len = Math.hypot(line[i] - line[i - 3], line[i + 2] - line[i - 1]);
      if (at <= run + len || i + 3 >= line.length) {
        const k = len ? Math.min(1, (at - run) / len) : 0;
        return { x: line[i - 3] + (line[i] - line[i - 3]) * k, y: line[i - 2] + (line[i + 1] - line[i - 2]) * k, z: line[i - 1] + (line[i + 2] - line[i - 1]) * k, dx: (line[i] - line[i - 3]) / (len || 1), dz: (line[i + 2] - line[i - 1]) / (len || 1) };
      }
      run += len;
    }
  }

  /** Makes the route reach `to` metres and forgets what lies more than a car behind `from`. False = no road left. */
  extend(from: number, to: number): boolean {
    const before = this.points.length / 4;
    let open = true;
    while (this.end < to && open) open = this.corner();
    if (this.points.length / 4 !== before) this.brakeForBends(Math.max(0, before - 6));
    const drop = Math.floor((from - this.start) / STEP) - 8;
    if (drop > 20) {
      this.points.splice(0, drop * 4);
      this.bridge.splice(0, drop);
      this.start += drop * STEP;
      this.crossings = this.crossings.filter((c) => c.leave > from - 12);
      this.legs = this.legs.filter((l) => l.till > from - 12);
      this.halts = this.halts.filter((h) => h.at > from - 6);
    }
    return open;
  }

  private brakeForBends(first: number): void {
    const p = this.points, n = p.length / 4;
    for (let i = Math.max(first, 3); i < n - 3; i++) {
      const a = (i - 3) * 4, b = i * 4, c = (i + 3) * 4;
      const ux = p[b] - p[a], uz = p[b + 2] - p[a + 2], vx = p[c] - p[b], vz = p[c + 2] - p[b + 2];
      const bend = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) / (3 * STEP);
      p[b + 3] = Math.min(p[b + 3], Math.max(2.8, Math.sqrt(SIDEWAYS / Math.max(bend, 1e-4))));
    }
  }

  /** The line a crossing takes, for finding out who gets in whose way. */
  trace(c: Crossing, on = 2): number[] {
    if (c.path && on === 2) return c.path;
    const out: number[] = [];
    for (let s = c.enter; s <= Math.min(c.leave + on, this.end); s += STEP) {
      const i = Math.max(0, Math.round((s - this.start) / STEP)) * 4;
      out.push(this.points[i], this.points[i + 2]);
    }
    if (on === 2 && this.end >= c.leave + 2) c.path = out;
    return out;
  }

  /** Point at a distance along the route. */
  sample(s: number, out: { x: number; y: number; z: number; pace: number; bridge: boolean }): void {
    const u = Math.min(Math.max((s - this.start) / STEP, 0), this.points.length / 4 - 1), i = Math.min(Math.floor(u), this.points.length / 4 - 2), k = u - i, p = this.points;
    if (i < 0) return void Object.assign(out, { x: p[0], y: p[1], z: p[2], pace: p[3], bridge: this.bridge[0] });
    const a = i * 4;
    out.x = p[a] + (p[a + 4] - p[a]) * k;
    out.y = p[a + 1] + (p[a + 5] - p[a + 1]) * k;
    out.z = p[a + 2] + (p[a + 6] - p[a + 2]) * k;
    out.pace = Math.min(p[a + 3], p[a + 7]);
    out.bridge = this.bridge[i];
  }
}
