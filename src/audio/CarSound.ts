import type { System } from '../engine/Loop';
import type { Vehicle } from '../vehicle/Vehicle';
import workletUrl from './engine.worklet.ts?worker&url';
import { brown, crunch, streetEcho, white } from './noises';

/** Another car, as the ear needs it. */
export interface Passer { id: number; x: number; y: number; z: number; yaw: number; speed: number; honk: boolean; kind: 'car' | 'bus' | 'tram' | 'train' | 'diesel' }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** A noise loop with a filter and a volume. */
interface Bed { gain: GainNode; filter: BiquadFilterNode; source: AudioBufferSourceNode }

/**
 * Everything you hear. All of it is made here, from numbers: no recordings,
 * so no licences. Starts on the first key or click, as browsers demand.
 */
export class CarSound implements System {
  /** In the driver's seat the car is muffled, but it booms. */
  inside = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private shell!: BiquadFilterNode;
  private boom!: BiquadFilterNode;
  private cabin!: GainNode;
  private engine: AudioWorkletNode | null = null;
  private engineGain!: GainNode;
  private beds!: Record<'roll' | 'snow' | 'skid' | 'squeal' | 'wind' | 'plough' | 'town', Bed>;
  private passing: { bed: Bed; hum: OscillatorNode; humGain: GainNode; pan: StereoPannerNode; id: number }[] = [];
  private honked = new Map<number, number>();
  private hit!: AudioBuffer;
  private muted = false;
  private shifts = 0;
  private lastHit = -1;

  constructor(private vehicle: Vehicle, private paused: () => boolean) {
    const go = () => {
      window.removeEventListener('keydown', go);
      window.removeEventListener('pointerdown', go);
      this.start().catch((e) => console.warn('No sound', e));
    };
    window.addEventListener('keydown', go);
    window.addEventListener('pointerdown', go);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.ctx?.suspend();
      else void this.ctx?.resume();
    });
  }

  private async start(): Promise<void> {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(workletUrl);
    const gain = (v: number, to: AudioNode) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    limiter.connect(ctx.destination);
    this.master = gain(0, limiter);
    // Outside sounds go through the doors: a low-pass that opens outdoors.
    this.shell = ctx.createBiquadFilter();
    this.shell.type = 'lowpass';
    this.shell.frequency.value = 16000;
    this.boom = ctx.createBiquadFilter();
    this.boom.type = 'peaking';
    this.boom.frequency.value = 78;
    this.boom.Q.value = 1.1;
    this.shell.connect(this.boom).connect(this.master);
    const echo = ctx.createConvolver();
    echo.buffer = streetEcho(ctx);
    this.cabin = gain(0.16, this.master);
    echo.connect(this.cabin);

    this.engine = new AudioWorkletNode(ctx, 'engine', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { cylinders: this.vehicle.spec.engine.cylinders, voice: this.vehicle.spec.engine.voice } });
    this.engineGain = gain(0.5, this.shell);
    this.engine.connect(this.engineGain);
    this.engineGain.connect(echo);

    const noise = { white: white(ctx), brown: brown(ctx), crunch: crunch(ctx) };
    const bed = (b: AudioBuffer, type: BiquadFilterType, hz: number, q: number, to: AudioNode = this.shell): Bed => {
      const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), g = gain(0, to);
      source.buffer = b;
      source.loop = true;
      filter.type = type;
      filter.frequency.value = hz;
      filter.Q.value = q;
      source.connect(filter).connect(g);
      source.start(0, Math.random() * b.duration);
      return { gain: g, filter, source };
    };
    this.beds = {
      roll: bed(noise.brown, 'lowpass', 400, 0.5), snow: bed(noise.crunch, 'bandpass', 1500, 0.4), skid: bed(noise.white, 'bandpass', 900, 0.7),
      squeal: bed(noise.white, 'bandpass', 780, 14), wind: bed(noise.brown, 'bandpass', 500, 0.6, this.master), plough: bed(noise.crunch, 'lowpass', 1300, 0.5),
      town: bed(noise.brown, 'lowpass', 260, 0.4),
    };
    for (let i = 0; i < 4; i++) {
      const pan = ctx.createStereoPanner();
      pan.connect(this.shell);
      const hum = ctx.createOscillator(), humGain = gain(0, pan);
      hum.type = 'triangle';
      hum.connect(humGain);
      hum.start();
      this.passing.push({ bed: bed(noise.white, 'bandpass', 700, 0.5, pan), hum, humGain, pan, id: -1 });
    }
    this.hit = noise.white;
    this.shifts = this.vehicle.drivetrain.shifts;
    this.ctx = ctx;
    if (ctx.state !== 'running') await ctx.resume();
  }

  /** Returns true when sound is now on. */
  toggle(): boolean {
    this.muted = !this.muted;
    return !this.muted;
  }

  /** A burst of filtered noise with a falling tone below it. */
  private thump(volume: number, tone: number, bright: number, length: number): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime, out = c.createGain();
    out.gain.setValueAtTime(volume, t);
    out.gain.exponentialRampToValueAtTime(0.0005, t + length);
    out.connect(this.shell);
    const o = c.createOscillator();
    o.frequency.setValueAtTime(tone, t);
    o.frequency.exponentialRampToValueAtTime(tone * 0.45, t + length);
    o.connect(out);
    o.start(t);
    o.stop(t + length);
    const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    n.buffer = this.hit;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(bright, t);
    f.frequency.exponentialRampToValueAtTime(200, t + length);
    g.gain.value = 0.7;
    n.connect(f).connect(g).connect(out);
    n.start(t, Math.random() * 2);
    n.stop(t + length);
  }

  /** `speed` lost in the hit, m/s. */
  impact(speed: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastHit < 0.12) return;
    this.lastHit = now;
    const k = clamp01((speed - 0.6) / 9);
    this.thump(0.25 + k * 1.1, 105 - 45 * k, 1500 + 6000 * k, 0.16 + 0.45 * k);
    // Panels ring after a real blow.
    if (k > 0.2) for (const hz of [310, 487, 742]) this.thump(0.10 * k, hz * (0.95 + Math.random() * 0.1), 400, 0.3 + Math.random() * 0.4);
  }

  /** A lump of snow against the glass. */
  tick(size: number): void {
    this.thump(Math.min(0.35, size * 4), 190, 2600, 0.06);
  }

  /** A plate of snow lands. */
  thud(size: number): void {
    this.thump(Math.min(0.5, 0.12 + size * 0.3), 120, 900, 0.14);
  }

  /** The nearest other cars: tyres and engine go by, with the pitch falling as they pass. */
  near(cars: Iterable<Passer>, ear: { matrixWorld: { elements: ArrayLike<number> } }): void {
    const c = this.ctx;
    if (!c) return;
    const e = ear.matrixWorld.elements, own = this.vehicle.body.linvel(), found: { c: Passer; d: number; pan: number; tone: number }[] = [];
    for (const car of cars) {
      const dx = car.x - e[12], dy = car.y - e[13], dz = car.z - e[14], d = Math.hypot(dx, dy, dz) || 1;
      if (d > 75) continue;
      const pan = ((dx * e[0] + dy * e[1] + dz * e[2]) / d) * 0.8;
      const closing = ((Math.sin(car.yaw) * car.speed - own.x) * dx + (-Math.cos(car.yaw) * car.speed - own.z) * dz) / d;
      found.push({ c: car, d, pan, tone: 343 / (343 + Math.max(-60, Math.min(60, closing))) });
      if (car.honk && c.currentTime - (this.honked.get(car.id) ?? -9) > 2.5) {
        this.honked.set(car.id, c.currentTime);
        if (car.kind === 'tram') this.bell(0.5 * Math.min(1, 14 / d), pan);
        else if (car.kind === 'train' || car.kind === 'diesel') this.horn(0.9 * Math.min(1, 40 / d), pan, 0.78, 1.5);
        else this.horn(0.5 * Math.min(1, 9 / d), pan, 0.86 + ((car.id * 37) % 10) * 0.035);
      }
    }
    found.sort((a, b) => a.d - b.d);
    const heard = found.slice(0, this.passing.length), free = this.passing.filter((p) => !heard.some((h) => h.c.id === p.id));
    for (const h of heard) {
      const s = this.passing.find((p) => p.id === h.c.id) ?? free.pop()!, now = c.currentTime, v = clamp01(h.c.speed / 18), diesel = h.c.kind === 'diesel', train = diesel || h.c.kind === 'train', tram = train || h.c.kind === 'tram', bus = h.c.kind === 'bus', loud = (train ? 1.5 : 1) * Math.min(1, ((h.c.kind === 'car' ? 5 : train ? 14 : 8) / h.d) ** 1.3);
      const to = (p: AudioParam, value: number) => p.setTargetAtTime(value, now, 0.05);
      s.id = h.c.id;
      to(s.pan.pan, h.pan);
      to(s.bed.gain.gain, 0.30 * loud * v ** 1.2);
      // Steel on steel rumbles lower than tyres.
      to(s.bed.filter.frequency, (train ? 130 + 300 * v : tram ? 190 + 420 * v : 420 + 700 * v) * h.tone);
      // A bus engine turns slower and is heard standing too.
      to(s.humGain.gain, (diesel ? 0.34 : tram ? 0.07 * v : bus ? 0.2 : 0.1) * loud * (0.4 + 0.6 * v));
      // The motors of a tram whine up with the speed, without gears.
      to(s.hum.frequency, (diesel ? 31 + 16 * v : train ? 55 + 15 * h.c.speed : tram ? 70 + 26 * h.c.speed : bus ? 27 + ((h.c.speed * 4) % 18) + 8 * v : 34 + ((h.c.speed * 6.5) % 38) + 12 * v) * h.tone);
    }
    for (const s of this.passing) if (!heard.some((h) => h.c.id === s.id)) for (const g of [s.bed.gain, s.humGain]) g.gain.setTargetAtTime(0, c.currentTime, 0.1);
  }

  /** Two strokes on a tram's bell. */
  private bell(volume: number, side: number): void {
    const c = this.ctx!, pan = c.createStereoPanner();
    pan.pan.value = side;
    pan.connect(this.shell);
    for (const stroke of [0, 0.28]) for (const [hz, loud, fade] of [[1180, 1, 0.9], [2790, 0.45, 0.45], [4630, 0.2, 0.2]]) {
      const t = c.currentTime + stroke, o = c.createOscillator(), g = c.createGain();
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(volume * loud, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0005, t + fade);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + fade);
    }
  }

  /** One stroke of the bell at a level crossing. */
  ping(volume: number, side: number): void {
    const c = this.ctx;
    if (!c || volume < 0.004) return;
    const pan = c.createStereoPanner(), t = c.currentTime;
    pan.pan.value = side;
    pan.connect(this.shell);
    for (const [hz, loud, fade] of [[1560, 1, 0.5], [3920, 0.3, 0.22]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(volume * loud, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0005, t + fade);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + fade);
    }
  }

  horn(volume = 0.5, side = 0, pitch = 1, long = 0.5): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime, g = c.createGain(), f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1300;
    f.Q.value = 0.5;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume, t + 0.02);
    g.gain.setValueAtTime(volume, t + long);
    g.gain.linearRampToValueAtTime(0, t + long + 0.06);
    const pan = c.createStereoPanner();
    pan.pan.value = side;
    f.connect(g).connect(pan).connect(this.shell);
    for (const hz of [415 * pitch, 503 * pitch]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(f);
      o.start(t);
      o.stop(t + long + 0.1);
    }
  }

  update(): void {
    const c = this.ctx;
    if (!c || !this.engine) return;
    const v = this.vehicle, d = v.drivetrain, now = c.currentTime;
    const to = (p: AudioParam, value: number, time = 0.04) => p.setTargetAtTime(value, now, time);
    to(this.master.gain, this.muted || this.paused() ? 0 : 1.5, 0.05);
    to(this.shell.frequency, this.inside ? 1150 : 16000, 0.08);
    to(this.boom.gain, this.inside ? 7 : 0, 0.08);
    to(this.cabin.gain, this.inside ? 0.04 : 0.16, 0.08);

    const p = this.engine.parameters, rev = d.rpm / v.spec.engine.redline;
    to(p.get('rpm')!, d.rpm, 0.012);
    to(p.get('load')!, d.load, 0.02);
    to(this.engineGain.gain, 0.34 + 0.24 * rev + 0.20 * Math.max(0, d.load));

    let hard = 0, snowy = 0, slideHard = 0, slideSoft = 0;
    for (const w of v.wheels) {
      if (!w.grounded) continue;
      const tar = w.surface.name === 'wet asphalt' ? 1 : 0, ice = w.surface.name === 'ice' ? 1 : 0;
      hard += (tar + ice * 0.35) / 4;
      snowy += (1 - tar - ice * 0.7) / 4;
      const s = clamp01((w.slipSpeed - 0.8) / 9) * clamp01(w.load / 3500);
      slideHard += (tar * s) / 4;
      slideSoft += ((1 - tar) * s * (ice ? 0.6 : 1)) / 4;
    }
    const speed = Math.abs(v.speed), run = clamp01(speed / 28), b = this.beds;
    to(b.roll.gain.gain, (0.10 * snowy + 0.42 * hard) * run ** 0.8);
    to(b.roll.filter.frequency, 160 + 1500 * run * (0.25 + 0.75 * hard));
    to(b.snow.gain.gain, snowy * clamp01(speed / 7) * (0.34 - 0.12 * run));
    to(b.snow.source.playbackRate, 0.35 + run * 1.1);
    to(b.skid.gain.gain, 0.42 * slideSoft + 0.16 * slideHard);
    to(b.skid.filter.frequency, 520 + 900 * clamp01(slideSoft * 1.5) + 500 * slideHard);
    // Salt water on the road: tyres hiss and only cry when pushed hard.
    to(b.squeal.gain.gain, 1.5 * clamp01(slideHard * 1.6 - 0.25));
    to(b.squeal.filter.frequency, 700 + 260 * slideHard + 30 * Math.sin(now * 23));
    to(b.wind.gain.gain, (this.inside ? 0.16 : 0.30) * clamp01(speed / 45) ** 1.6);
    to(b.wind.filter.frequency, 280 + speed * 16);
    to(b.plough.gain.gain, 0.9 * clamp01(v.snow?.shoved ?? 0), 0.06);
    to(b.town.gain.gain, (this.inside ? 0.02 : 0.05) * (1 - run * 0.7), 0.4);

    if (d.shifts !== this.shifts) {
      this.shifts = d.shifts;
      this.thump(this.inside ? 0.30 : 0.10, 160, 1800, 0.07);
    }
  }
}
