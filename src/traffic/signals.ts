import type { SignalSpot } from './LaneGraph';

/** Fixed-time plan shared by the whole town: 44 s, two phases half a round apart.
 *  The lamp shader in assets/props.ts shows the same plan. */
export const CYCLE = 44;

export type Light = 'green' | 'amber' | 'red';

/** What drivers see. `phase` is 0 or 1. */
export function lightAt(clock: number, phase: number): Light {
  const s = (clock + phase * (CYCLE / 2)) % CYCLE;
  return s < 17 ? 'green' : s < 20 ? 'amber' : 'red';
}

/** Lights that hold the street someone crosses from a to b. */
function* lampsAt(lamps: Iterable<SignalSpot>, ax: number, az: number, bx: number, bz: number): Generator<SignalSpot> {
  const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz) || 1, mx = (ax + bx) / 2, mz = (az + bz) / 2;
  for (const l of lamps) {
    if (Math.abs(l.x - mx) > 20 || Math.abs(l.z - mz) > 20) continue;
    if (Math.abs(l.goX * dx + l.goZ * dz) / d > 0.6) continue; // drives along with them
    // Only lights in front of or right behind this crossing.
    const ahead = (mx - l.x) * l.goX + (mz - l.z) * l.goZ;
    if (ahead >= -12 && ahead <= 14) yield l;
  }
}

/** Is this crossing ruled by lights? */
export function hasLights(lamps: Iterable<SignalSpot>, ax: number, az: number, bx: number, bz: number): boolean {
  return !lampsAt(lamps, ax, az, bx, bz).next().done;
}

/** May someone walk from a to b? The drivers on the street they cross must be
 *  held now and for the seconds it takes. Streets without lights are free. */
export function mayWalk(clock: number, lamps: Iterable<SignalSpot>, ax: number, az: number, bx: number, bz: number): boolean {
  const need = Math.hypot(bx - ax, bz - az) / 1.5;
  for (const l of lampsAt(lamps, ax, az, bx, bz)) if (lightAt(clock, l.phase) !== 'red' || lightAt(clock + need, l.phase) !== 'red') return false;
  return true;
}
