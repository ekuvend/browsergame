/** All that makes one car differ from another. New car = new spec file. */
import type { EngineVoice } from '../audio/EngineSynth';

export interface VehicleSpec {
  id: string;
  name: string;
  /** kg */
  mass: number;
  body: { length: number; width: number; height: number };
  /** Centre of mass height over ground at rest, m. */
  comHeight: number;
  /** Front axle ahead of / rear axle behind the centre of mass, m. */
  axleFront: number;
  axleRear: number;
  track: number;
  wheel: { radius: number; width: number; inertia: number };
  suspension: {
    /** Body bounce frequency, Hz, and damping ratio. */
    frequency: number;
    damping: number;
    travel: number;
    /** N per metre of left/right difference. */
    antiRollFront: number;
    antiRollRear: number;
  };
  engine: {
    /** [rpm, Nm] points. */
    torque: [number, number][];
    idle: number;
    redline: number;
    inertia: number;
    /** Drag torque at redline with closed throttle, Nm. */
    braking: number;
    /** Most the clutch can carry, Nm. */
    clutch: number;
    /** Share of torque that survives gearbox and final drive. */
    efficiency: number;
    cylinders: number;
    /** Character of the sound. Left out: a tired road car with one throttle. */
    voice?: EngineVoice;
  };
  /** Forward ratios, first to last. */
  gears: number[];
  reverse: number;
  final: number;
  shiftTime: number;
  /** Speed at which the factory cuts the power, m/s. */
  topSpeed?: number;
  /** Last number on each dial, km/h and 1000 rpm. */
  dials: { speed: number; rpm: number };
  /** Share of drive torque sent to the front axle: 0 RWD, 1 FWD. */
  frontDrive: number;
  /** Limited slip: Nm of locking per rad/s of wheel difference, and its cap. */
  lsd: { rate: number; max: number };
  brakes: { torque: number; frontBias: number; handbrake: number };
  steering: {
    maxAngle: number;
    /** rad/s toward the target */
    speed: number;
    /** 0..1 self-steer into a slide, like caster on a real rack. */
    selfAlign: number;
  };
  /** A trained right foot for on/off keys: eases the gas once driven wheels
   *  spin this much faster than the ground, m/s. 0 = off. */
  spinAssist: number;
  /** Calms the car's rotation once it slides past ~15°, 1/s. 0 = off. */
  yawAssist: number;
  tyres: { grip: number; frontGrip: number };
  drag: number;
  paint: number;
  /** Colour of seats and door panels; black when left out. */
  leather?: number;
  /** File in public/cars, without .glb. */
  model: string;
  /** Model the player may put in public/cars/source. Drawn instead when it is there. */
  donor?: string;
  /** Mouth of the exhaust pipe: right, up from the ground, back; as the model is drawn. */
  exhaust: [number, number, number];
  /** The windscreen from inside: z = a + b y + c y^2 + d x^2 + e x^2 y in the model frame. */
  screen: { fit: [number, number, number, number, number]; bottom: number; top: number; wide: [bottom: number, top: number] };
  /** Mirror glass: centre and half size, model frame. Left, right, inside. */
  mirrors: { at: [number, number, number]; half: [number, number] }[];
}
