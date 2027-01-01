import * as THREE from 'three';
import type { Vehicle } from './Vehicle';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * What the winter leaves on the car while it drives: snow packed on the tyres,
 * powder sucked onto the tail, flakes and slush on the windscreen.
 * The numbers live in uniforms, so any car material can show them.
 */
export class Wear {
  /** Snow on each tyre, 0 bare .. 1 packed. Order as in Vehicle.wheels. */
  readonly tyres = [0, 1, 2, 3].map(() => ({ value: 0 }));
  /** Powder on the tail, powder on the flanks, slush on the nose, shine of wet rubber. */
  readonly body = { value: new THREE.Vector4() };
  /** Snow thrown onto the windscreen: dry and slush, share of the glass per second. */
  readonly landing = new THREE.Vector2();
  /** Falling flakes that hit the windscreen, per second. */
  flakes = 0;
  /** Water on the other windows, 0..1. */
  wet = 0;
  /** 0 a cold engine .. 1 warm: the bonnet melts free. */
  readonly heat = { value: 0 };

  constructor(private vehicle: Vehicle) {}

  clear(): void {
    this.tyres.forEach((t) => (t.value = 0));
    this.body.value.set(0, 0, 0, 0);
    this.flakes = this.wet = this.heat.value = 0;
  }

  update(dt: number, snowfall: number): void {
    const v = this.vehicle, speed = Math.abs(v.speed), b = this.body.value;
    let thrown = 0, wet = 0;
    v.wheels.forEach((w, i) => {
      const t = this.tyres[i], roll = Math.abs(w.spin) * v.spec.wheel.radius, name = w.surface.name;
      if (!w.grounded) return;
      const soft = name === 'loose snow' ? 1 : name === 'packed snow' ? 0.62 : name === 'ice' ? 0.25 : 0;
      // Snow presses into the tread as it rolls, and flies off with speed and spin.
      const fling = clamp01((roll - 9) / 30) * 0.5 + clamp01((w.slipSpeed - 3) / 12) * 0.35;
      const goal = clamp01(soft * (1.05 - fling) + clamp01(w.rut / 900) * 0.4);
      const rate = goal > t.value ? 0.10 * Math.min(roll, 12) : soft > 0 ? 0.35 + fling : 0.10 * Math.min(roll, 14);
      t.value += (goal - t.value) * (1 - Math.exp(-rate * dt));
      thrown += soft * clamp01(w.slipSpeed / 9) / 4;
      wet += (name === 'wet asphalt' ? clamp01(roll / 20) : 0) / 4;
    });
    // The air behind the car drops the powder on the tail; more of it in a slide.
    const run = clamp01(speed / 22), side = clamp01(Math.abs(v.slipAngle) / 0.5) * thrown;
    b.x = clamp01(b.x + dt * (0.012 * run * (1 - wet) + 0.09 * thrown - 0.0035));
    b.y = clamp01(b.y + dt * (0.10 * side + 0.004 * run * (1 - wet) - 0.004));
    b.z = clamp01(b.z + dt * (0.35 * clamp01(v.snow?.shoved ?? 0) + 0.02 * wet * run - 0.006 - 0.03 * run * b.z));
    b.w += (wet - b.w) * Math.min(1, dt * 0.8);

    // Powder from the slide and slush from the nose reach the glass.
    const drift = side * clamp01(speed / 6), plough = clamp01(v.snow?.shoved ?? 0);
    // At speed the glass meets far more flakes than fall on it.
    this.flakes = snowfall * (34 + 110 * run);
    this.wet = clamp01(this.wet + dt * (snowfall * 0.11 + drift * 0.3 - 0.008 - 0.03 * this.wet));
    this.heat.value = clamp01(this.heat.value + dt / 260);
    this.landing.set(drift * 0.6 + plough * 0.8, wet * run * 0.05 + plough * 0.45 + drift * 0.1);
  }
}

export const NOISE_GLSL = /* glsl */ `
  float gh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float gn(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z);
  }`;
