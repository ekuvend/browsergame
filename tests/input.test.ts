import { describe, expect, it } from 'vitest';
import { AnyDevice, Pad, stick } from '../src/input/Gamepad';

const idle = () => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, clutch: false });

describe('gamepad', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
  const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons } as unknown as Gamepad;

  it('drives, and sends each press once', () => {
    const did: string[] = [], p = new Pad((a) => did.push(a), () => [null, pad]), out = idle();
    buttons[7].value = 0.5;
    buttons[0].pressed = buttons[3].pressed = true;
    (pad.axes as number[])[0] = -1;
    p.poll();
    p.poll();
    p.read(out);
    expect(out).toEqual({ throttle: 0.5, brake: 0, steer: -1, handbrake: true, clutch: false });
    expect(did).toEqual(['camera']);
    expect(p.point).toMatchObject({ x: -1, zoom: 0.5 });
    buttons[3].pressed = false;
    p.poll();
    buttons[3].pressed = true;
    p.poll();
    expect(did).toEqual(['camera', 'camera']);
  });

  it('lets go when unplugged', () => {
    let list: (Gamepad | null)[] = [pad];
    const p = new Pad(() => undefined, () => list), out = idle();
    p.poll();
    list = [null];
    p.poll();
    p.read(out);
    expect(out).toEqual(idle());
  });

  it('has a quiet middle and full ends', () => {
    expect(stick(0.08)).toBeCloseTo(0);
    expect(stick(0.5)).toBeLessThan(0.45);
    expect(stick(-0.98)).toBe(-1);
  });

  it('mixes with the keyboard', () => {
    const out = idle();
    new AnyDevice([{ read: (c) => Object.assign(c, idle(), { steer: -1 }) }, { read: (c) => Object.assign(c, idle(), { steer: 0.3, throttle: 0.4 }) }]).read(out);
    expect(out).toMatchObject({ steer: -1, throttle: 0.4 });
  });
});
