/** What the engine does now. */
export interface EngineNote {
  rpm: number;
  /** -1 overrun .. 1 full gas */
  load: number;
}

/** What makes one engine sound unlike another. */
export interface EngineVoice {
  /** Revs where it is loudest, 1/min. */
  top: number;
  /** Strength and pitch of the air rushing in. */
  intake: number;
  throat: number;
  /** Strength of the hard upper notes under load. */
  rasp: number;
  /** Three notes of the silencer, Hz. */
  box: [number, number, number];
  /** Echo times of both manifolds and the long pipe, s. */
  pipes: [number, number, number];
  /** How unlike each other the cylinders are. */
  even: number;
}

const ROAD: EngineVoice = { top: 6500, intake: 1, throat: 330, rasp: 1, box: [92, 236, 610], pipes: [0.0041, 0.0047, 0.0136], even: 0.10 };

/** A pipe: a delay line with a dull, sign-turning echo at its open end. */
class Pipe {
  private line: Float32Array;
  private at = 0;
  private low = 0;

  constructor(seconds: number, rate: number, private echo: number, private dull: number) {
    this.line = new Float32Array(Math.max(4, Math.round(seconds * rate)));
  }

  step(x: number): number {
    const out = this.line[this.at];
    this.low += (out - this.low) * this.dull;
    this.line[this.at] = x - this.low * this.echo;
    if (++this.at === this.line.length) this.at = 0;
    return out;
  }
}

/** Second-order band filter with a fixed tune. */
class Band {
  private a = 0;
  private b = 0;
  private f: number;

  constructor(hz: number, private damp: number, rate: number) {
    this.f = 2 * Math.sin((Math.PI * hz) / rate);
  }

  step(x: number): number {
    this.a += this.f * this.b;
    this.b += this.f * (x - this.a - this.damp * this.b);
    return this.b;
  }
}

/**
 * A straight six, worked out sample by sample. Nothing is recorded: each
 * cylinder fires its own pressure pulse at its own crank angle, the pulses
 * run through two manifolds, a shared pipe and a silencer. So the note is
 * right at any speed and load, and never loops.
 */
export class EngineSynth {
  /** Crank turns since the start of the cycle, 0..2. */
  private turn = 0;
  private next = 0;
  private age: Float64Array;
  private size: Float64Array;
  private strength: number[];
  private rpm = 800;
  private load = 0;
  private manifolds: Pipe[];
  private tail: Pipe;
  private box: Band[];
  private intake: Band;
  private airbox: Band;
  private rattle: Band;
  private dc = 0;
  private soft = 0;
  private wander = 0;
  private pop = 0;
  private seed = 20011;

  constructor(private rate: number, private cylinders = 6, private voice: EngineVoice = ROAD) {
    this.age = new Float64Array(cylinders).fill(1e3);
    this.size = new Float64Array(cylinders);
    // No two cylinders of an old engine are alike.
    this.strength = Array.from({ length: cylinders }, (_, i) => 1 + voice.even * Math.sin(i * 2.4 + 0.7));
    this.manifolds = [new Pipe(voice.pipes[0], rate, 0.42, 0.5), new Pipe(voice.pipes[1], rate, 0.42, 0.45)];
    this.tail = new Pipe(voice.pipes[2], rate, 0.5, 0.22);
    this.box = [new Band(voice.box[0], 0.7, rate), new Band(voice.box[1], 0.55, rate), new Band(voice.box[2], 0.8, rate)];
    this.intake = new Band(voice.throat, 0.35, rate);
    this.airbox = new Band(voice.throat * 3.5, 0.6, rate);
    this.rattle = new Band(3300, 0.5, rate);
  }

  private noise(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0;
    return this.seed / 2147483648;
  }

  render(out: Float32Array, note: EngineNote): void {
    const dt = 1 / this.rate, n = this.cylinders, { top, intake, rasp } = this.voice, gap = 2 / n;
    const ease = 1 - Math.exp(-dt * 90);
    for (let i = 0; i < out.length; i++) {
      this.rpm += (note.rpm - this.rpm) * ease;
      this.load += (note.load - this.load) * ease;
      const gas = Math.max(0, this.load), over = Math.max(0, -this.load), rev = this.rpm / top;
      this.wander += (this.noise() - this.wander) * 0.0006;
      const turnsPerSample = (this.rpm / 60) * dt * (1 + this.wander * 0.25 * (1 - rev));
      this.turn += turnsPerSample;
      if (this.turn >= this.next) {
        const c = Math.round(this.next / gap) % n;
        this.age[c] = 0;
        // Idle hunts and misses a little; a loaded engine is even.
        const rough = 1 + this.noise() * (0.22 - 0.16 * gas);
        this.size[c] = this.strength[c] * rough * (0.20 + 0.80 * gas + 0.08 * over);
        // Unburnt fuel lights in the hot pipe on the overrun.
        if (over > 0.3 && rev > 0.35 && this.noise() > 0.93) this.pop = 0.5 + 0.5 * Math.abs(this.noise());
        this.next += gap;
        if (this.next >= 2 - 1e-9) {
          this.next -= 2;
          this.turn -= 2;
        }
      }
      let front = 0, rear = 0, suck = 0;
      for (let c = 0; c < n; c++) {
        const a = (this.age[c] += turnsPerSample);
        if (a > 0.75) continue;
        // Blow-down: a steep rise, a long fall, then a slight pull.
        const p = this.size[c] * (a < 0.05 ? a / 0.05 : Math.exp(-(a - 0.05) * 9) - 0.16 * Math.sin(Math.min(1, (a - 0.05) / 0.7) * Math.PI));
        if (c * 2 < n) front += p;
        else rear += p;
        const s = a - 0.18;
        if (s > 0 && s < 0.5) suck += Math.sin((s / 0.5) * Math.PI);
      }
      const hiss = this.noise();
      this.pop *= 0.9992;
      const bang = this.pop * hiss * 0.5;
      // Gas rushing past the valve is noise shaped by the pulse.
      const rush = 1 + hiss * (0.10 + 0.25 * gas) * (0.4 + rev);
      const pipe = this.manifolds[0].step(front * rush) + this.manifolds[1].step(rear * rush) + bang;
      const end = this.tail.step(pipe * 0.6) + pipe * 0.35;
      const low = this.box[0].step(end), mid = this.box[1].step(end), high = this.box[2].step(end);
      this.soft += (end - this.soft) * 0.10;
      const exhaust = low * 1.0 + mid * (0.42 + 0.35 * gas) + high * (0.10 + 0.30 * rasp * gas * rev * rev ** (rasp - 1)) + this.soft * 0.35;
      const throat = suck * (0.25 + 0.75 * gas) * (0.3 + rev);
      const air = this.intake.step(throat + hiss * throat * 0.5) * (0.12 + 0.55 * gas) * intake + this.airbox.step(hiss * throat) * 0.10 * (0.3 + gas) * intake;
      const valves = this.rattle.step(hiss * (0.3 + 0.7 * Math.max(0, Math.sin(this.turn * Math.PI * n)))) * 0.02 * (0.5 + rev);
      const x = exhaust * (0.75 + 0.35 * rev) + air + valves;
      this.dc += (x - this.dc) * 0.0015;
      const y = (x - this.dc) * 0.9;
      out[i] = y / (1 + Math.abs(y) * 0.55);
    }
  }
}
