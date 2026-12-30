import type { VehicleSpec } from '../VehicleSpec';

/** Generic late-80s rear-drive compact saloon. Welded-ish diff, tired paint. */
export const BEATER: VehicleSpec = {
  id: 'beater',
  name: 'Winter Beater',
  mass: 1180,
  body: { length: 4.32, width: 1.66, height: 1.38 },
  comHeight: 0.5,
  axleFront: 1.26,
  axleRear: 1.31,
  track: 1.42,
  wheel: { radius: 0.31, width: 0.195, inertia: 0.9 },
  suspension: { frequency: 1.7, damping: 0.42, travel: 0.24, antiRollFront: 9000, antiRollRear: 5000 },
  engine: {
    torque: [[600, 90], [1500, 135], [2500, 155], [4000, 168], [5000, 160], [6000, 140], [6800, 100]],
    idle: 850, redline: 6500, inertia: 0.16, braking: 55,
  },
  gears: [3.72, 2.02, 1.32, 1.0, 0.81],
  reverse: 3.45,
  final: 3.91,
  shiftTime: 0.28,
  frontDrive: 0,
  lsd: { rate: 60, max: 700 },
  brakes: { torque: 3600, frontBias: 0.64, handbrake: 1700 },
  steering: { maxAngle: 0.75, speed: 4, selfAlign: 0.7 },
  spinAssist: 5,
  yawAssist: 3.2,
  tyres: { grip: 1.05, frontGrip: 1.04 },
  drag: 0.72,
  paint: 0x7d2f2a,
};
