import type { Driver } from './Traffic';
import { STEP, type Crossing, type Route } from './Route';

/** Flashes a second. */
const RATE = 1.45;

const a = { x: 0, y: 0, z: 0, pace: 0, bridge: false }, b = { ...a };
const heading = (r: Route, s: number): number => {
  r.sample(s, a);
  r.sample(s + STEP, b);
  return Math.atan2(b.x - a.x, a.z - b.z);
};
/** How far the way through a junction turns, right is positive. Measured on the line that is driven. */
function bend(r: Route, c: Crossing): number {
  const from = heading(r, Math.max(r.start, c.enter - 1)), to = heading(r, Math.min(r.end - STEP, c.leave - 3));
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** What a driver signals: -1 left, 1 right, 2 both, 0 nothing. */
export function signalOf(d: Driver): -1 | 0 | 1 | 2 {
  if (d.mood === 'crashed') return d.since < 240 ? 2 : 0;
  if (d.swap) return d.s - d.swap.from > d.swap.over * 0.8 ? 0 : d.swap.off > 0 ? 1 : -1;
  if (d.plan) return d.plan.side;
  // Round something that stands in the way, and back.
  if (d.dodge > 0.05) return -1;
  if (d.bus && d.halt) {
    if (d.dwell > 0 && d.speed < 0.1) return d.dwell < 3 ? -1 : 0;
    if (d.halt.s - d.s < 32) return 1;
  }
  const near = Math.max(22, d.speed * 3.5);
  for (const c of d.route.crossings) {
    if (c.leave - 3 < d.s || c.enter - d.s > near) continue;
    const turn = bend(d.route, c);
    return turn > 0.6 ? 1 : turn < -0.6 ? -1 : 0;
  }
  return 0;
}

/** Every car flashes in its own time. */
export const flashOn = (time: number, dice: number): boolean => (time * RATE * (0.94 + 0.12 * dice) + dice * 7) % 1 < 0.52;
