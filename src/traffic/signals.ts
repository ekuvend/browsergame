/** Fixed-time plan shared by the whole town: 44 s, two phases half a round apart.
 *  The lamp shader in assets/props.ts shows the same plan. */
export const CYCLE = 44;

export type Light = 'green' | 'amber' | 'red';

/** What drivers see. `phase` is 0 or 1. */
export function lightAt(clock: number, phase: number): Light {
  const s = (clock + phase * (CYCLE / 2)) % CYCLE;
  return s < 17 ? 'green' : s < 20 ? 'amber' : 'red';
}
