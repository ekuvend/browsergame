import type { VehicleSpec } from './VehicleSpec';

const RAD_TO_RPM = 60 / (2 * Math.PI);

/** Engine, clutch-less automatic gearbox and final drive. */
export class Drivetrain {
  rpm: number;
  /** -1 reverse, 1.. forward */
  gear = 1;
  private shifting = 0;
  private hold = 0;

  constructor(private spec: VehicleSpec) {
    this.rpm = spec.engine.idle;
  }

  get ratio(): number {
    const s = this.spec;
    return (this.gear < 0 ? -s.reverse : s.gears[this.gear - 1]) * s.final;
  }

  /** Engine mass as felt at one driven axle, kg m². */
  get reflectedInertia(): number {
    return this.shifting > 0 ? 0 : this.spec.engine.inertia * this.ratio ** 2;
  }

  setDirection(reverse: boolean): void {
    if (reverse !== this.gear < 0) {
      this.gear = reverse ? -1 : 1;
      this.shifting = this.spec.shiftTime;
      this.hold = 0;
    }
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
  update(dt: number, throttle: number, axleSpeed: number, roadSpeed: number): number {
    const e = this.spec.engine;
    this.hold += dt;
    this.shifting = Math.max(0, this.shifting - dt);
    const wheelRpm = axleSpeed * this.ratio * RAD_TO_RPM;
    // Slipping clutch near standstill: the engine may rev above the wheels.
    const free = e.idle + throttle * 1700;
    const target = Math.max(wheelRpm, free * (this.shifting > 0 ? 0.8 : 1), e.idle);
    this.rpm += (Math.min(target, e.redline * 1.03) - this.rpm) * Math.min(1, dt * 18);

    if (this.gear > 0 && this.shifting === 0 && this.hold > 0.7) this.pickGear(throttle, wheelRpm, roadSpeed);
    if (this.shifting > 0) return 0;

    const cut = wheelRpm > e.redline ? 0 : 1;
    const drive = this.torqueAt(this.rpm) * throttle * cut * 0.88;
    const closed = 1 - throttle;
    // Engine braking fades out as the clutch opens near idle.
    const drag = -e.braking * closed * Math.min(1, Math.max(0, (wheelRpm - e.idle) / (e.redline * 0.6)));
    return (drive + drag) * this.ratio;
  }

  private pickGear(throttle: number, wheelRpm: number, roadSpeed: number): void {
    const { gears, final, engine } = this.spec;
    const up = 2600 + throttle * 3500;
    const down = 1300 + throttle * 1300;
    const roadRpm = Math.abs(roadSpeed) * gears[this.gear - 1] * final * RAD_TO_RPM;
    let next = this.gear;
    // Shift up on wheel speed only while the wheels are near road speed or
    // the limiter is close; else a drift would hunt through the gears.
    if (this.gear < gears.length && wheelRpm > up && (roadRpm > up * 0.62 || wheelRpm > engine.redline * 0.97)) next++;
    else if (this.gear > 1 && wheelRpm < down && (roadRpm * gears[this.gear - 2]) / gears[this.gear - 1] < up * 0.85) next--;
    if (next !== this.gear) {
      this.gear = next;
      this.shifting = this.spec.shiftTime;
      this.hold = 0;
    }
  }
}
