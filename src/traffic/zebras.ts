import { ZEBRA_STRIDE } from '../map/build/lanes';
import type { Pavement } from './People';

/** A zebra from kerb to kerb. */
export interface Zebra { ax: number; az: number; bx: number; bz: number; half: number }

/** The whole way over a street. A street with an island or two carriageways has a zebra on each part. */
export interface Crosswalk extends Zebra { parts: Zebra[] }

/** One end of it: where to stand, and the pavement point people come from. */
export interface Gate { x: number; z: number; path: Pavement; at: number; over: Crosswalk; far: Gate }

/** How far a pavement may lie from the end, m. */
const REACH = 15;
/** People stop this far from the paint, m. */
const BACK = 0.7;
/** Longest way on past the paint, over islands and the other carriageway, m. */
const ON = 24;
/** Longest way from kerb to kerb in one go, m. The lights leave time for no more. */
const LONG = 34;

/** Zebras of all chunks, x and z in the world. Those cut by a chunk edge are put together again. */
export function joinZebras(chunks: Iterable<{ x: number; z: number; zebras?: Float32Array }>): Zebra[] {
  const out: Zebra[] = [];
  for (const c of chunks) for (let i = 0, z = c.zebras; z && i < z.length; i += ZEBRA_STRIDE) {
    let [ax, az, bx, bz] = [z[i] + c.x, z[i + 1] + c.z, z[i + 2] + c.x, z[i + 3] + c.z];
    for (let k = out.length - 1; k >= 0; k--) {
      const o = out[k], same = (px: number, pz: number, qx: number, qz: number) => Math.abs(px - qx) + Math.abs(pz - qz) < 0.3;
      if (same(o.bx, o.bz, ax, az)) [ax, az] = [o.ax, o.az];
      else if (same(o.ax, o.az, bx, bz)) [bx, bz] = [o.bx, o.bz];
      else if (same(o.ax, o.az, ax, az)) [ax, az] = [o.bx, o.bz];
      else if (same(o.bx, o.bz, bx, bz)) [bx, bz] = [o.ax, o.az];
      else continue;
      out.splice(k, 1);
    }
    out.push({ ax, az, bx, bz, half: z[i + 4] });
  }
  return out.filter((z) => Math.hypot(z.bx - z.ax, z.bz - z.az) > 2.5);
}

/** No road between two points. */
export function offRoad(road: (x: number, z: number) => boolean, ax: number, az: number, bx: number, bz: number): boolean {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az));
  for (let k = 1; k <= n; k++) if (road(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n)) return false;
  return true;
}

/** Ties both ends of each way over to the pavement beside them. `road` tells where cars drive. */
export function gatesOf(zebras: Zebra[], road: (x: number, z: number) => boolean,
  nearest: (x: number, z: number, reach: number, fits: (x: number, z: number) => boolean) => { path: Pavement; at: number } | null): Map<Pavement, Gate[]> {
  const out = new Map<Pavement, Gate[]>(), ways: Crosswalk[] = [];
  /** From an end outward to the first spot off the road that has a pavement with no other street between. */
  const gate = (x: number, z: number, dx: number, dz: number): Gate | null => {
    for (let s = BACK, off = 0; s < ON && off < 6; s += 0.5) {
      const gx = x + dx * s, gz = z + dz * s;
      if (road(gx, gz) || road(gx + dx * 0.5, gz + dz * 0.5)) {
        off = 0;
        continue;
      }
      off += 0.5;
      const spot = nearest(gx, gz, REACH, (px, pz) => offRoad(road, gx, gz, px, pz));
      if (spot) return { x: gx, z: gz, ...spot } as Gate;
    }
    return null;
  };
  for (const zebra of zebras) {
    const { ax, az, bx, bz, half } = zebra, l = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / l, dz = (bz - az) / l;
    const from = gate(ax, az, -dx, -dz), to = from && gate(bx, bz, dx, dz);
    if (!from || !to || Math.hypot(to.x - from.x, to.z - from.z) > LONG || (from.path === to.path && Math.abs(from.at - to.at) < 3)) continue;
    const near = (p: Gate, x: number, z: number) => Math.hypot(p.x - x, p.z - z) < 4;
    // The other half of a street already in the list.
    if (ways.some((w) => (near(from, w.ax, w.az) && near(to, w.bx, w.bz)) || (near(from, w.bx, w.bz) && near(to, w.ax, w.az)))) continue;
    const parts = zebras.filter((o) => {
      const mx = (o.ax + o.bx) / 2 - from.x, mz = (o.az + o.bz) / 2 - from.z, along = mx * dx + mz * dz, turn = Math.abs((o.bx - o.ax) * dx + (o.bz - o.az) * dz) / Math.hypot(o.bx - o.ax, o.bz - o.az);
      return o === zebra || (along > 0 && along < Math.hypot(to.x - from.x, to.z - from.z) && Math.abs(mx * dz - mz * dx) < 4 && turn > 0.8);
    });
    const over: Crosswalk = { ax: from.x, az: from.z, bx: to.x, bz: to.z, half, parts };
    ways.push(over);
    Object.assign(from, { over, far: to });
    Object.assign(to, { over, far: from });
    for (const g of [from, to]) (out.get(g.path) ?? out.set(g.path, []).get(g.path)!).push(g);
  }
  return out;
}
