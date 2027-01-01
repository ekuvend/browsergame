import type { VehicleSpec } from '../VehicleSpec';
import { E36 } from './e36';

/**
 * BMW M3 coupe 3.0, E36, European engine, 1994. 2990 cc, 210 kW at 7000,
 * 320 Nm at 3600, 1460 kg empty by the EU rule, held at 250 km/h by the factory.
 * The body sits lower on stiffer springs. It still wears tired studless winter
 * tyres, so most of that power is for show. Sources: RESEARCH.md.
 */
export const M3: VehicleSpec = {
  ...E36,
  id: 'm3',
  name: 'BMW E36 M3',
  leather: 0x9b7550,
  mass: 1490,
  body: { length: 4.433, width: 1.71, height: 1.335 },
  comHeight: 0.49,
  axleFront: 1.345,
  axleRear: 1.355,
  suspension: { frequency: 1.75, damping: 0.4, travel: 0.21, antiRollFront: 17000, antiRollRear: 10000 },
  engine: {
    torque: [[700, 150], [1500, 235], [2500, 292], [3600, 320], [4800, 314], [5900, 304], [7000, 287], [7300, 268], [7700, 200]],
    idle: 850, redline: 7250, inertia: 0.15, braking: 74, clutch: 560, efficiency: 0.92, cylinders: 6,
    // One throttle per cylinder: the intake howls, and the twin pipes rasp near the top.
    voice: { top: 7250, intake: 1.9, throat: 455, rasp: 1.6, box: [104, 282, 760], pipes: [0.0034, 0.0038, 0.0121], even: 0.05 },
  },
  topSpeed: 250 / 3.6,
  dials: { speed: 280, rpm: 8 },
  shiftTime: 0.26,
  lsd: { rate: 80, max: 850 },
  spinAssist: 4.2,
  brakes: { torque: 5200, frontBias: 0.66, handbrake: 2100 },
};
