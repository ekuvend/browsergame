import { SPAWNS, type Spawn } from '../config/game';
import type { GpuTimer } from '../render/GpuTimer';

const SETTLE = 2.5, MEASURE = 5;

interface Row { place: string; fps: number; p99: number; gpu: number; cpu: number }

export interface BenchHost {
  go(s: Spawn): void;
  time(i: number): void;
  ready(): boolean;
  cpuMs(): number;
  card(): string;
}

/**
 * `?bench` in the address: visits every start place by day and at night, holds
 * the picture still at full quality, and lists how fast this computer draws it.
 */
export class Bench {
  private node = document.createElement('pre');
  private jobs: { at: Spawn; night: boolean }[] = SPAWNS.flatMap((at) => [false, true].map((night) => ({ at, night })));
  private rows: Row[] = [];
  private frames: number[] = [];
  private cpu = 0;
  private clock = 0;
  private job = -1;
  done = false;

  constructor(root: HTMLElement, private host: BenchHost, private gpu: GpuTimer, private title: string) {
    this.node.className = 'bench';
    root.append(this.node);
    gpu.on = true;
    this.next();
  }

  private next(): void {
    const j = this.jobs[++this.job];
    this.clock = this.cpu = 0;
    this.frames = [];
    if (!j) return this.finish();
    this.host.time(j.night ? 2 : 0);
    this.host.go(j.at);
    this.node.textContent = `Speed test ${this.job + 1} of ${this.jobs.length}: ${j.at.name}. Do not touch the window.`;
  }

  /** Real frame time, s. */
  frame(dt: number): void {
    if (this.done || !this.host.ready()) return;
    this.clock += dt;
    if (this.clock < SETTLE) return;
    this.frames.push(dt * 1000);
    this.cpu += this.host.cpuMs();
    if (this.clock < SETTLE + MEASURE) return;
    const s = this.frames.sort((a, b) => a - b), { at, night } = this.jobs[this.job];
    this.rows.push({ place: `${at.name}${night ? ', night' : ''}`, fps: 1000 / (s.reduce((a, b) => a + b, 0) / s.length), p99: s[Math.floor(s.length * 0.99)], gpu: this.gpu.ms, cpu: this.cpu / s.length });
    this.next();
  }

  private finish(): void {
    this.done = true;
    const n = (v: number, w: number) => (Number.isNaN(v) ? '-' : v.toFixed(1)).padStart(w);
    this.node.textContent = [`Speed test done. Copy this text.`, this.title, this.host.card(), '', `${'place'.padEnd(36)}   fps  p99ms  gpuMs  cpuMs`,
      ...this.rows.map((r) => `${r.place.padEnd(36)}${n(r.fps, 6)}${n(r.p99, 7)}${n(r.gpu, 7)}${n(r.cpu, 7)}`)].join('\n');
  }
}
