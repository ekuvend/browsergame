import { describe, expect, it } from 'vitest';
import { M3 } from '../src/vehicle/specs/m3';
import { EngineSynth, type EngineVoice } from '../src/audio/EngineSynth';

const RATE = 48000;

function play(rpm: number, load: number, seconds = 1.5, voice?: EngineVoice): Float32Array {
  const s = new EngineSynth(RATE, 6, voice), block = new Float32Array(128), out = new Float32Array(Math.floor((seconds * RATE) / 128) * 128);
  for (let i = 0; i < out.length; i += 128) {
    s.render(block, { rpm, load });
    out.set(block, i);
  }
  return out.subarray(RATE / 2);
}

/** Strength of one frequency (Goertzel). */
function tone(x: Float32Array, hz: number): number {
  const k = 2 * Math.cos((2 * Math.PI * hz) / RATE);
  let a = 0, b = 0;
  for (const v of x) [a, b] = [v + k * a - b, a];
  return Math.sqrt(a * a + b * b - k * a * b) / x.length;
}

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

describe('engine sound', () => {
  it.each([[900], [2500], [4200], [6300]])('a six fires three times a turn at %i rpm', (rpm) => {
    const x = play(rpm, 0.8), fire = rpm / 20;
    // Idle wanders, so look around the exact note.
    const near = Math.max(...[-2, -1, 0, 1, 2].map((d) => tone(x, fire * (1 + d * 0.003))));
    for (const off of [0.8, 1.25]) expect(near).toBeGreaterThan(2 * tone(x, fire * off));
  });

  it('the M3 keeps the note of a six, stays clean and howls more at the top', () => {
    const { voice } = M3.engine, mine = play(7000, 1, 1.5, voice), road = play(6300, 1), fire = 350;
    const near = Math.max(...[-2, -1, 0, 1, 2].map((d) => tone(mine, fire * (1 + d * 0.003))));
    for (const off of [0.8, 1.25]) expect(near).toBeGreaterThan(2 * tone(mine, fire * off));
    for (const v of mine) expect(Math.abs(v) <= 1).toBe(true);
    // Share of the sound above 400 Hz, by first difference.
    const bright = (x: Float32Array) => rms(x.map((v, i) => v - (x[i - 1] ?? 0))) / rms(x);
    expect(bright(mine)).toBeGreaterThan(bright(road));
  });

  it('is louder on the gas, never clips and never breaks', () => {
    const idle = play(750, 0), full = play(5500, 1), over = play(5500, -0.8);
    expect(rms(full)).toBeGreaterThan(rms(over) * 1.5);
    expect(rms(full)).toBeGreaterThan(rms(idle) * 1.5);
    expect(rms(idle)).toBeGreaterThan(0.01);
    for (const x of [idle, full, over]) for (const v of x) expect(Math.abs(v) <= 1).toBe(true);
  });
});
