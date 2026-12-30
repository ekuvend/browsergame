import { PHYSICS } from '../config/game';

export interface System {
  /** Runs at the fixed physics rate, before the world step. */
  fixedUpdate?(dt: number): void;
  /** Runs once per drawn frame. `alpha` blends the last two physics states. */
  update?(dt: number, alpha: number): void;
}

/** Fixed-step simulation with free-running rendering. */
export class Loop {
  private acc = 0;
  private last = 0;
  private running = false;
  paused = false;
  /** Main-thread cost of the last frame, ms. */
  cpuMs = 0;
  physicsMs = 0;

  constructor(
    private systems: System[],
    private step: (dt: number) => void,
    private render: (dt: number) => void,
  ) {}

  start(): void {
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      requestAnimationFrame(tick);
      const dt = Math.min(Math.max((now - this.last) / 1000, 0), 0.25);
      this.last = now;
      this.frame(dt);
    };
    requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
  }

  frame(dt: number): void {
    const t0 = performance.now();
    if (!this.paused) this.acc += dt;
    let n = 0;
    while (this.acc >= PHYSICS.dt && n < PHYSICS.maxStepsPerFrame) {
      for (const s of this.systems) s.fixedUpdate?.(PHYSICS.dt);
      this.step(PHYSICS.dt);
      this.acc -= PHYSICS.dt;
      n++;
    }
    // Too slow to keep up: run in slow motion instead of spiralling.
    if (n === PHYSICS.maxStepsPerFrame) this.acc = 0;
    this.physicsMs = performance.now() - t0;
    const alpha = this.acc / PHYSICS.dt;
    for (const s of this.systems) s.update?.(dt, alpha);
    this.render(dt);
    this.cpuMs = performance.now() - t0;
  }
}
