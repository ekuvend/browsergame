import type { Threat, Walker } from './People';

/** A dog on a leash. */
export interface Dog {
  owner: Walker;
  x: number; y: number; z: number;
  /** Clockwise from north. */
  yaw: number;
  speed: number;
  /** Step phase, rad. */
  phase: number;
  /** Nose on the ground, 0..1. */
  sniff: number;
  /** Tail, rad from the middle. */
  wag: number;
  /** Side of the owner it keeps to, and how far ahead it likes to be just now, m. */
  side: 1 | -1;
  ahead: number;
  timer: number;
  nosy: boolean;
  time: number;
}

/** Share of the people out with a dog, and its leash, m. */
const SHARE = 0.07, LEASH = 1.75;
const pick = (w: Walker, k: number) => (w.dice * k) % 1;
export const hasDog = (w: Walker): boolean => pick(w, 443) < SHARE;

/** Dogs trot beside their owners, stop to sniff, and get pulled along. */
export class Dogs {
  readonly list: Dog[] = [];
  private byOwner = new Map<Walker, Dog>();

  constructor(private options: { random?: () => number; ground: (x: number, z: number) => number; clear: (ax: number, az: number, bx: number, bz: number) => boolean }) {}

  update(dt: number, walkers: Walker[], threats: Threat[]): void {
    const here = new Set(walkers);
    for (let i = this.list.length - 1; i >= 0; i--) if (!here.has(this.list[i].owner)) {
      this.byOwner.delete(this.list[i].owner);
      this.list.splice(i, 1);
    }
    for (const w of walkers) if (hasDog(w) && !this.byOwner.has(w)) {
      const side = pick(w, 1723) < 0.5 ? 1 : -1, d: Dog = { owner: w, x: w.x + Math.cos(w.yaw) * side * 0.5, y: w.y, z: w.z + Math.sin(w.yaw) * side * 0.5, yaw: w.yaw, speed: w.speed, phase: 0, sniff: 0, wag: 0, side, ahead: 0.7, timer: 2, nosy: false, time: w.dice * 50 };
      this.byOwner.set(w, d);
      this.list.push(d);
    }
    if (dt > 0) for (const d of this.list) this.step(d, dt, threats);
  }

  private step(d: Dog, dt: number, threats: Threat[]): void {
    const { owner: w } = d, random = this.options.random ?? Math.random;
    d.time += dt;
    if ((d.timer -= dt) < 0) {
      d.nosy = !d.nosy && random() < 0.35;
      d.timer = d.nosy ? 1.5 + random() * 2.5 : 3 + random() * 6;
      d.ahead = 0.3 + random() * 1.0;
    }
    const fx = Math.sin(w.yaw), fz = -Math.cos(w.yaw), taut = Math.hypot(d.x - w.x, d.z - w.z) > LEASH - 0.15;
    if (taut) d.nosy = false;
    // Where it wants to go, as a speed.
    const tx = w.x + fx * d.ahead - fz * d.side * 0.55, tz = w.z + fz * d.ahead + fx * d.side * 0.55;
    let vx = fx * w.speed + (tx - d.x) * 1.7, vz = fz * w.speed + (tz - d.z) * 1.7, v = Math.hypot(vx, vz);
    if (d.nosy || (w.speed < 0.2 && v < 0.5)) v = 0;
    if (v > 0.15) {
      const turn = Math.atan2(Math.sin(Math.atan2(vx, -vz) - d.yaw), Math.cos(Math.atan2(vx, -vz) - d.yaw));
      d.yaw += turn * Math.min(1, dt * 7);
      v *= Math.max(0, Math.cos(turn));
    }
    d.speed += (Math.min(v, 5) - d.speed) * Math.min(1, dt * 7);
    let x = d.x + Math.sin(d.yaw) * d.speed * dt, z = d.z - Math.cos(d.yaw) * d.speed * dt;
    // The leash only gives so much.
    vx = x - w.x;
    vz = z - w.z;
    const far = Math.hypot(vx, vz);
    if (far > LEASH) [x, z] = [w.x + (vx / far) * LEASH, w.z + (vz / far) * LEASH];
    for (const t of threats) {
      const dx = x - t.x, dz = z - t.z;
      if (Math.abs(dx) + Math.abs(dz) > 20) continue;
      const s = Math.sin(t.yaw), c = Math.cos(t.yaw), along = dx * s - dz * c, right = dx * c + dz * s, room = t.wide + 0.3;
      if (Math.abs(along) > t.half + 0.45 || Math.abs(right) > room) continue;
      // Quick enough to jump aside.
      const out = (right > 0 ? 1 : -1) * (room - Math.abs(right));
      x += c * out;
      z += s * out;
    }
    if (far > LEASH * 1.5 || this.options.clear(d.x, d.z, x, z)) [d.x, d.z] = [x, z];
    else d.speed = 0;
    const y = this.options.ground(d.x, d.z);
    d.y += (y - d.y) * Math.min(1, dt * 14);
    d.phase = (d.phase + (d.speed * dt * Math.PI * 2) / (0.62 + 0.24 * d.speed)) % (Math.PI * 2);
    d.sniff += ((d.nosy ? 1 : 0) - d.sniff) * Math.min(1, dt * 4);
    d.wag = Math.sin(d.time * (w.speed < 0.2 ? 15 : 7)) * (w.speed < 0.2 ? 0.55 : 0.22);
  }
}
