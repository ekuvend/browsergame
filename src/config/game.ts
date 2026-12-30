/** Tunables that are not tied to one system's internals. */
export const PHYSICS = {
  /** Fixed step. Tyre forces are stiff, so this runs faster than the screen. */
  dt: 1 / 120,
  maxStepsPerFrame: 12,
  gravity: -9.81,
};

export interface Spawn {
  name: string;
  /** Game metres: x east, z south, from Raekoja plats. */
  x: number;
  z: number;
  /** Degrees clockwise from north. */
  heading: number;
}

export const SPAWNS: Spawn[] = [
  { name: 'Vabaduse väljak', x: -66, z: 318, heading: 90 },
  { name: 'Lossi plats, Toompea', x: -379, z: 112, heading: 167 },
  { name: 'Kalasadama, Linnahall', x: 376, z: -1185, heading: 85 },
  { name: 'Narva maantee', x: 2164, z: -407, heading: 245 },
  { name: 'Laagna tee', x: 2471, z: 374, heading: 54 },
  { name: 'Ülemiste keskus', x: 2591, z: 1639, heading: 90 },
  { name: 'Ülemiste järv, on the ice', x: 2000, z: 2500, heading: 0 },
];
