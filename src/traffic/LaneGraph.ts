import { ARROW_STRIDE, LANE_STRIDE, type LaneData } from '../map/build/lanes';

/** A traffic light at the kerb: where it stands, which way its drivers go, its phase. */
export interface SignalSpot { x: number; z: number; goX: number; goZ: number; phase: number }

/** The sign of a bus stop. */
export interface StopSpot { x: number; z: number }

/** One direction of one stretch of street. */
export interface Link {
  /** Points x, y, z in driving order. */
  line: Float32Array;
  length: number;
  /** 0 = trunk .. 5 = residential. */
  rank: number;
  bridge: boolean;
  /** Lane centres, metres to the right of the centre line; nearside first. */
  lanes: number[];
  from: Node;
  to: Node;
  /** The same street the other way, if allowed. */
  back: Link | null;
  /** Light at this distance along, if any. */
  light: { at: number; phase: number } | null;
  /** Ways each lane may take at the next junction, as bits of WAY; 0 = nothing painted. */
  arrows: number[];
  /** No way out except turning round. */
  dead: boolean;
}

/** Signed angle from one street into the next; right is positive. */
export function turnInto(a: Link, b: Link): number {
  const p = a.line, q = b.line, n = p.length;
  const ax = p[n - 3] - p[n - 6], az = p[n - 1] - p[n - 4], bx = q[3] - q[0], bz = q[5] - q[2];
  return Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
}

/** Streets a car can take at the end of this one without turning on the spot. */
export const onward = (l: Link): Link[] => l.to.out.filter((o) => o !== l.back && Math.abs(turnInto(l, o)) < 2.5);

export interface Node { x: number; z: number; out: Link[]; into: Link[]; /** streets that meet here */ arms: number }

const LANE = 3.1;
/** Two cars must fit side by side. */
const TWO_WAY = 4.5, ONE_WAY = 2.7;

function lanesFor(lo: number, hi: number, oneway: boolean, forward: boolean): number[] {
  const [a, b] = forward ? [lo, hi] : [-hi, -lo], from = oneway ? a : (a + b) / 2, n = Math.max(1, Math.floor((b - from + 0.15) / LANE));
  return Array.from({ length: n }, (_, k) => b - ((k + 0.5) * (b - from)) / n);
}

/** The two sides of a divided road are often drawn closer together than they are wide. They share the
 *  space between them, or cars would meet head-on. */
function separate(single: Map<Link, [lo: number, hi: number]>): void {
  const CELL = 16, FAR = 14, ENDS = 14, cells = new Map<string, { link: Link; ax: number; az: number; dx: number; dz: number; len: number }[]>();
  for (const link of single.keys()) for (let i = 3, p = link.line; i < p.length; i += 3) {
    const dx = p[i] - p[i - 3], dz = p[i + 2] - p[i - 1], len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const piece = { link, ax: p[i - 3], az: p[i - 1], dx: dx / len, dz: dz / len, len }, seen = new Set<string>();
    for (let s = 0; ; s = Math.min(len, s + CELL / 2)) {
      const k = `${Math.floor((piece.ax + piece.dx * s) / CELL)},${Math.floor((piece.az + piece.dz * s) / CELL)}`;
      if (!seen.has(k)) (cells.get(k) ?? cells.set(k, []).get(k)!).push(piece);
      seen.add(k);
      if (s >= len) break;
    }
  }
  for (const [link, [lo, hi]] of single) {
    let edge = lo, run = 0;
    for (let i = 3, p = link.line; i < p.length; i += 3) {
      const dx = p[i] - p[i - 3], dz = p[i + 2] - p[i - 1], len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      for (let s = 0; s < len; s += 4) {
        // At the ends they run together into one junction.
        if (run + s < ENDS || run + s > link.length - ENDS) continue;
        const x = p[i - 3] + (dx * s) / len, z = p[i - 1] + (dz * s) / len, cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of cells.get(`${cx + a},${cz + b}`) ?? []) {
          if (q.link === link || (q.dx * dx + q.dz * dz) / len > -0.8) continue;
          const t = (x - q.ax) * q.dx + (z - q.az) * q.dz;
          if (t < 0 || t > q.len) continue;
          const ox = q.ax + q.dx * t - x, oz = q.az + q.dz * t - z, gap = Math.hypot(ox, oz), theirs = single.get(q.link)![0];
          // Only the side on our left; negative is left.
          if (gap > FAR || gap < 2 || ox * dz - oz * dx < 0 || lo >= 0 || theirs >= 0 || -lo - theirs < gap) continue;
          edge = Math.max(edge, (gap * lo) / (-lo - theirs));
        }
      }
      run += len;
    }
    if (edge > lo) link.lanes = lanesFor(Math.min(edge, hi - ONE_WAY), hi, true, true);
  }
}

/** The streets of the loaded chunks, joined into one network. */
export class LaneGraph {
  links: Link[] = [];
  /** Changes whenever the network does. */
  version = 0;
  private chunks = new Map<string, { x: number; z: number; lanes: LaneData; signals: SignalSpot[]; stops: StopSpot[] }>();
  private dirty = false;

  /** All traffic lights of the loaded chunks. */
  *lamps(): Iterable<SignalSpot> {
    for (const c of this.chunks.values()) yield* c.signals;
  }

  /** All bus stops of the loaded chunks. */
  *stops(): Iterable<StopSpot> {
    for (const c of this.chunks.values()) yield* c.stops;
  }

  add(key: string, x: number, z: number, lanes: LaneData, signals: SignalSpot[], stops: StopSpot[] = []): void {
    this.chunks.set(key, { x, z, lanes, signals, stops });
    this.dirty = true;
  }

  remove(key: string): void {
    this.dirty = this.chunks.delete(key) || this.dirty;
  }

  /** Middle of the nearside lane closest to a point, with the way it goes. */
  nearest(x: number, z: number, reach = 60): { x: number; y: number; z: number; heading: number } | null {
    let best = reach * reach, out: { x: number; y: number; z: number; heading: number } | null = null;
    for (const l of this.links) for (let i = 3; i < l.line.length; i += 3) {
      const ax = l.line[i - 3], az = l.line[i - 1], dx = l.line[i] - ax, dz = l.line[i + 2] - az, len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (len * len))), side = l.lanes[0];
      const qx = ax + dx * t - (dz / len) * side, qz = az + dz * t + (dx / len) * side, d = (qx - x) ** 2 + (qz - z) ** 2;
      if (d < best) [best, out] = [d, { x: qx, y: l.line[i - 2] + (l.line[i + 1] - l.line[i - 2]) * t, z: qz, heading: Math.atan2(dx, -dz) }];
    }
    return out;
  }

  /** Joins the pieces again when chunks came or went. `open` tells whether the map goes on past a point. */
  refresh(open: (x: number, z: number) => boolean): boolean {
    if (!this.dirty) return false;
    this.dirty = false;
    this.version++;
    const nodes = new Map<string, Node>(), links: Link[] = [], single = new Map<Link, [number, number]>();
    const node = (x: number, z: number) => {
      const k = `${Math.round(x * 16)},${Math.round(z * 16)}`;
      let n = nodes.get(k);
      if (!n) nodes.set(k, (n = { x, z, out: [], into: [], arms: 0 }));
      return n;
    };
    for (const { x: ox, z: oz, lanes: d } of this.chunks.values())
      for (let e = 0; e < d.start.length - 1; e++) {
        const [rank, oneway, bridge, lo, hi] = d.info.subarray(e * LANE_STRIDE, (e + 1) * LANE_STRIDE), n = d.start[e + 1] - d.start[e];
        if (n < 2) continue;
        const line = d.points.slice(d.start[e] * 3, d.start[e + 1] * 3);
        let length = 0;
        for (let i = 0; i < n; i++) {
          line[i * 3] += ox;
          line[i * 3 + 2] += oz;
          if (i) length += Math.hypot(line[i * 3] - line[i * 3 - 3], line[i * 3 + 2] - line[i * 3 - 1]);
        }
        const a = node(line[0], line[2]), b = node(line[n * 3 - 3], line[n * 3 - 1]);
        a.arms++;
        b.arms++;
        if (hi - lo < (oneway ? ONE_WAY : TWO_WAY) || length < 0.05 || a === b) continue;
        const make = (l: Float32Array, from: Node, to: Node, forward: boolean): Link => {
          const link: Link = { line: l, length, rank, bridge: bridge > 0, lanes: lanesFor(lo, hi, oneway > 0, forward), from, to, back: null, light: null, arrows: [], dead: false };
          from.out.push(link);
          to.into.push(link);
          links.push(link);
          return link;
        };
        const go = make(line, a, b, true);
        if (oneway) {
          single.set(go, [lo, hi]);
          continue;
        }
        const rev = new Float32Array(line.length);
        for (let i = 0; i < n; i++) rev.set(line.subarray((n - 1 - i) * 3, (n - i) * 3), i * 3);
        go.back = make(rev, b, a, false);
        go.back.back = go;
      }
    separate(single);
    for (const { signals } of this.chunks.values()) for (const s of signals) this.place(s, links);
    for (const { x, z, lanes: { arrows: a } } of this.chunks.values()) for (let i = 0; i < a.length; i += ARROW_STRIDE) this.paint(a[i] + x, a[i + 1] + z, a[i + 2], a[i + 3], a[i + 4], links);

    // Streets that lead nowhere are left to those who live there. Where the
    // loaded map ends the street goes on, so that is no dead end.
    for (let again = true; again; ) {
      again = false;
      for (const l of links) {
        if (l.dead || onward(l).some((o) => !o.dead) || (l.to.out.every((o) => o === l.back) && l.to.arms < 2 && open(l.to.x, l.to.z))) continue;
        l.dead = again = true;
      }
    }
    this.links = links;
    return true;
  }

  /** Gives a lane the turn arrow painted on it. */
  private paint(x: number, z: number, gx: number, gz: number, ways: number, links: Link[]): void {
    let best: Link | null = null, lane = 0, cost = 1.7;
    for (const l of links) {
      const p = l.line, n = p.length;
      if (Math.min(Math.abs(p[0] - x), Math.abs(p[n - 3] - x)) > l.length + 12) continue;
      for (let i = 3; i < n; i += 3) {
        const ax = p[i - 3], az = p[i - 1], dx = p[i] - ax, dz = p[i + 2] - az, len = Math.hypot(dx, dz);
        if (len < 0.05 || (dx * gx + dz * gz) / len < 0.85) continue;
        const along = ((x - ax) * dx + (z - az) * dz) / len, side = ((z - az) * dx - (x - ax) * dz) / len;
        if (along < -0.5 || along > len + 0.5) continue;
        for (const [k, o] of l.lanes.entries()) if (Math.abs(side - o) < cost) [best, lane, cost] = [l, k, Math.abs(side - o)];
      }
    }
    if (!best) return;
    // A row repeats the same arrow. Where they differ the last one before the junction counts, and it may be worn.
    best.arrows[lane] = (best.arrows[lane] ?? 0) | ways;
  }

  /** Hangs a light on the stretch it is meant for. */
  private place(s: SignalSpot, links: Link[]): void {
    let best: Link | null = null, cost = 15, at = 0;
    for (const l of links) {
      const p = l.line, n = p.length;
      if (Math.min(Math.abs(p[0] - s.x), Math.abs(p[n - 3] - s.x)) > l.length + 16) continue;
      let run = 0;
      for (let i = 3; i < n; i += 3) {
        const ax = p[i - 3], az = p[i - 1], dx = p[i] - ax, dz = p[i + 2] - az, len = Math.hypot(dx, dz);
        if (len > 0.01 && (dx * s.goX + dz * s.goZ) / len > 0.75) {
          const t = Math.min(1, Math.max(0, ((s.x - ax) * dx + (s.z - az) * dz) / (len * len)));
          const d = Math.hypot(ax + dx * t - s.x, az + dz * t - s.z);
          if (d < cost) [best, cost, at] = [l, d, run + t * len];
        }
        run += len;
      }
    }
    // The line is painted a little before the pole.
    if (best && (!best.light || best.light.at > at)) best.light = { at: Math.max(0, at - 2), phase: s.phase };
  }
}
