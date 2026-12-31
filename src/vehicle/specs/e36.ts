import type { VehicleSpec } from '../VehicleSpec';

/**
 * BMW 325i saloon, E36, manual, 1993. Straight six, 2494 cc, 141 kW at 5900,
 * 245 Nm at 4200, five gears, rear drive. Published kerb weight plus a driver.
 * This one is tired: soft dampers, a tight old diff and studless winter tyres.
 */
export const E36: VehicleSpec = {
  id: 'e36',
  name: 'BMW E36 325i',
  mass: 1420,
  body: { length: 4.433, width: 1.698, height: 1.393 },
  comHeight: 0.51,
  axleFront: 1.337,
  axleRear: 1.363,
  track: 1.416,
  wheel: { radius: 0.314, width: 0.205, inertia: 0.95 },
  suspension: { frequency: 1.5, damping: 0.36, travel: 0.23, antiRollFront: 13000, antiRollRear: 7000 },
  engine: {
    torque: [[700, 130], [1500, 185], [2500, 212], [3500, 233], [4200, 245], [5000, 239], [5900, 228], [6500, 200], [7000, 150]],
    idle: 750, redline: 6500, inertia: 0.17, braking: 62, clutch: 420, efficiency: 0.92, cylinders: 6,
  },
  gears: [4.2, 2.49, 1.66, 1.24, 1.0],
  reverse: 3.89,
  final: 3.15,
  shiftTime: 0.29,
  dials: { speed: 240, rpm: 7 },
  frontDrive: 0,
  lsd: { rate: 60, max: 650 },
  brakes: { torque: 4600, frontBias: 0.66, handbrake: 2000 },
  steering: { maxAngle: 0.72, speed: 4, selfAlign: 0.7 },
  spinAssist: 5,
  yawAssist: 3.2,
  tyres: { grip: 1.05, frontGrip: 1.05 },
  drag: 0.66,
  paint: 0x123a86,
  screen: { fit: [-2.0326, 1.227, 0.2045, 0.1958, 0.1021], bottom: 0.945, top: 1.29, wide: [0.66, 0.545] },
  mirrors: [
    { at: [-0.865, 0.985, -0.419], half: [0.079, 0.048] }, { at: [0.865, 0.985, -0.419], half: [0.079, 0.048] }, { at: [0, 1.222, -0.10], half: [0.118, 0.029] },
  ],
  model: 'e36',
  exhaust: [-0.49, 0.235, 2.24],
  donor: '1999_bmw_m3_e36_coupe.glb',
};
