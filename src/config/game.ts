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
  { name: 'Mustakivi tee, Lasnamäe', x: 6948.6, z: -547.6, heading: 338 },
  { name: 'Laagna tee, the canal', x: 5976.0, z: -466.3, heading: 89 },
  { name: 'Pirita tee, by the sea', x: 4634.2, z: -3036.8, heading: 43 },
  { name: 'Sõpruse puiestee, Mustamäe', x: -3268.6, z: 4196.6, heading: 76 },
  { name: 'Õismäe tee, the ring', x: -5866.6, z: 2826.6, heading: 112 },
  { name: 'Kopli', x: -2855.6, z: -1938.7, heading: 282 },
  { name: 'Vabaduse puiestee, Nõmme', x: -3439.4, z: 6682.6, heading: 69 },
  { name: 'Kakumäe tee', x: -8696.5, z: -789.8, heading: 331 },
];
