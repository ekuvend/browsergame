import type { VehicleSpec } from './VehicleSpec';

const RAD_TO_RPM = 60 / (2 * Math.PI);

/**
 * Engine, friction clutch, gearbox and final drive.
 *
 * The engine is a spinning mass of its own. While the clutch slips it only
 * hands over friction torque; once both sides turn alike it locks and the
 * engine's mass rides on the wheels. A robot foot works the clutch at walking
 * pace and in shifts; the handbrake and the clutch key open it as well.
 */
export class Drivetrain {
  /** -1 reverse, 1.. forward */
  gear = 1;
  /** The driver picks the gears. */
  manual = false;
  /** Engine load as the ear hears it, -1 overrun .. 1 full. */
  load = 0;
  /** Counts gear changes, for the sound. */
  shifts = 0;
  /** Fuel is cut at the limiter. */
  limited = false;
  private omega: number;
  private locked = false;
  private shifting = 0;
  private hold = 0;
  private wanted = 1;

  constructor(private spec: VehicleSpec) {
    this.omega = spec.engine.idle / RAD_TO_RPM;
  }

  get rpm(): number {
    return this.omega * RAD_TO_RPM;
  }

  get ratio(): number {
    const s = this.spec;
    return (this.gear < 0 ? -s.reverse : s.gears[this.gear - 1]) * s.final;
  }

  /** Engine mass as felt at one driven axle, kg m². */
  get reflectedInertia(): number {
    return this.locked ? this.spec.engine.inertia * this.ratio ** 2 : 0;
  }

  setDirection(reverse: boolean): void {
    if (reverse !== this.wanted < 0) this.select(reverse ? -1 : 1);
  }

  /** One gear up or down, by hand. */
  shift(step: 1 | -1): void {
    this.manual = true;
    if (this.wanted < 0) return;
    this.select(Math.min(this.spec.gears.length, Math.max(1, this.wanted + step)));
  }

  private select(gear: number): void {
    if (gear === this.wanted) return;
    this.wanted = gear;
    this.shifting = this.spec.shiftTime;
    this.hold = 0;
    this.shifts++;
  }

  private torqueAt(rpm: number): number {
    const t = this.spec.engine.torque;
    if (rpm <= t[0][0]) return t[0][1];
    for (let i = 1; i < t.length; i++)
      if (rpm < t[i][0]) {
        const f = (rpm - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
        return t[i - 1][1] + f * (t[i][1] - t[i - 1][1]);
      }
    return t[t.length - 1][1];
  }

  /** Total axle torque, Nm. `axleSpeed` in rad/s, `roadSpeed` the wheel speed the car's motion alone would give. */
  update(dt: number, throttle: number, axleSpeed: number, roadSpeed: number, open = false): number {
    const e = this.spec.engine, idle = e.idle / RAD_TO_RPM, red = e.redline / RAD_TO_RPM;
    this.hold += dt;
    if (this.shifting > 0) {
      this.shifting = Math.max(0, this.shifting - dt);
      // The lever crosses neutral half way.
      if (this.shifting < this.spec.shiftTime * 0.5) this.gear = this.wanted;
    }
    const wheel = axleSpeed * this.ratio;
    if (!this.manual && this.gear > 0 && this.shifting === 0 && this.hold > 0.7) this.pickGear(throttle, wheel * RAD_TO_RPM, roadSpeed);

    // The limiter cuts fuel until the revs fall a little, so it stutters.
    if (this.omega > red) this.limited = true;
    else if (this.omega < red * 0.975) this.limited = false;
    // Off the gas between gears; a short blip when going down.
    const blip = this.shifting > 0 && wheel > this.omega && !open ? 0.7 : 0;
    const top = this.spec.topSpeed ?? Infinity, held = Math.max(0, Math.min(1, (top - Math.abs(roadSpeed) * this.spec.wheel.radius) / 1.5));
    const gas = this.limited ? 0 : this.shifting > 0 ? blip : throttle * held;
    const idler = Math.max(0, Math.min(1, (idle * 1.06 - this.omega) / (idle * 0.12)));
    const push = this.torqueAt(this.rpm) * Math.max(gas, idler * 0.35);
    const drag = e.braking * (0.25 + (0.75 * this.omega) / red) * (1 - gas);
    const engine = push - (this.omega > idle ? drag : 0);
    this.load += ((gas > 0.02 ? gas : this.omega > idle * 1.4 ? -this.omega / red : 0) - this.load) * Math.min(1, dt * 25);

    const free = open || this.shifting > 0;
    if (free || wheel < idle * 1.02) this.locked = false;
    if (this.locked) {
      this.omega = Math.max(idle * 0.7, wheel);
      return engine * this.ratio * e.efficiency;
    }

    let clutch = 0;
    if (!free) {
      // Bites harder as the revs rise, as a foot does when pulling away.
      const bite = Math.max(0, Math.min(1, (this.omega - idle * (0.95 + gas * 1.7)) / (idle * 1.3)));
      const cap = e.clutch * (this.wanted > 1 || wheel > idle ? 1 : bite);
      const slip = this.omega - wheel;
      // No more torque than makes both sides equal within this step.
      const equal = Math.abs(slip) * (e.inertia / dt) * 0.5 + Math.abs(engine);
      clutch = Math.sign(slip) * Math.min(cap, equal);
      if (gas < 0.02 && this.omega < idle * 1.1) clutch = 0;
    }
    const before = this.omega - wheel;
    this.omega = Math.max(idle * 0.7, this.omega + ((engine - clutch) / e.inertia) * dt);
    if (!free && wheel > idle * 1.05 && (Math.abs(this.omega - wheel) < 12 || before * (this.omega - wheel) < 0)) this.locked = true;
    return clutch * this.ratio * e.efficiency;
  }

  private pickGear(throttle: number, wheelRpm: number, roadSpeed: number): void {
    const { gears, final, engine } = this.spec;
    const up = 2500 + throttle * (engine.redline - 2650);
    const down = 1250 + throttle * 1500;
    const roadRpm = Math.abs(roadSpeed) * gears[this.gear - 1] * final * RAD_TO_RPM;
    // Shift up on wheel speed only while the wheels are near road speed or
    // the limiter is close; else a drift would hunt through the gears.
    if (this.gear < gears.length && wheelRpm > up && (roadRpm > up * 0.62 || wheelRpm > engine.redline * 0.985)) this.select(this.gear + 1);
    else if (this.gear > 1 && wheelRpm < down && (roadRpm * gears[this.gear - 2]) / gears[this.gear - 1] < up * 0.85) this.select(this.gear - 1);
  }
}
