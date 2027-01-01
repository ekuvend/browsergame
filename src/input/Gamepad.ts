import type { Controls } from '../vehicle/Vehicle';
import type { Action, InputDevice } from './InputSystem';

/** Button numbers of the W3C "standard" layout (Xbox names). */
const A = 0, X = 2, LT = 6, RT = 7;
const BUTTONS: Record<number, Action> = {
  1: 'reset', 3: 'camera', 4: 'down', 5: 'up', 8: 'map', 9: 'pause', 10: 'horn', 11: 'auto',
  12: 'lights', 13: 'wipers', 14: 'time', 15: 'spawn',
};
const DEAD = 0.1;

/** Stick without its dead middle, finer near the centre. */
export function stick(v: number): number {
  const a = Math.min(1, Math.max(0, (Math.abs(v) - DEAD) / (0.97 - DEAD)));
  return Math.sign(v) * (0.55 * a + 0.45 * a * a * a);
}

/** Any controller the browser knows by the standard layout. Browsers give no events for it, so it has to be polled. */
export class Pad implements InputDevice {
  private now: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, clutch: false };
  private held = new Set<number>();
  private shakeUntil = 0;
  /** For the map screen: stick, zoom by the triggers, and a fresh press of A. */
  readonly point = { x: 0, y: 0, zoom: 0, pick: false };

  constructor(private onAction: (a: Action) => void, private pads = () => navigator.getGamepads?.() ?? []) {}

  private find(): Gamepad | null {
    for (const p of this.pads()) if (p?.connected && p.mapping === 'standard') return p;
    return null;
  }

  read(out: Controls): void {
    Object.assign(out, this.now);
  }

  /** Once per frame, in a pause too: that is how a pause ends. */
  poll(): void {
    const pad = this.find(), out = this.now;
    out.throttle = out.brake = out.steer = 0;
    out.clutch = out.handbrake = false;
    Object.assign(this.point, { x: 0, y: 0, zoom: 0, pick: false });
    if (!pad) return this.held.clear();
    out.throttle = pad.buttons[RT].value;
    out.brake = pad.buttons[LT].value;
    out.steer = stick(pad.axes[0]);
    out.handbrake = pad.buttons[A].pressed;
    out.clutch = pad.buttons[X].pressed;
    Object.assign(this.point, { x: out.steer, y: stick(pad.axes[1]), zoom: out.throttle - out.brake, pick: out.handbrake && !this.held.has(A) });
    pad.buttons.forEach((b, i) => {
      if (!b.pressed) this.held.delete(i);
      else if (!this.held.has(i)) {
        this.held.add(i);
        if (BUTTONS[i]) this.onAction(BUTTONS[i]);
      }
    });
  }

  /** A knock in the hands, 0..1. */
  shake(power: number): void {
    const now = performance.now(), motor = this.find()?.vibrationActuator;
    if (!motor || power < 0.05 || now < this.shakeUntil) return;
    this.shakeUntil = now + 120;
    motor.playEffect('dual-rumble', { duration: 160, strongMagnitude: Math.min(1, power), weakMagnitude: Math.min(1, power * 0.6) }).catch(() => undefined);
  }
}

/** Several devices at once: whichever pushes hardest wins. */
export class AnyDevice implements InputDevice {
  private one: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, clutch: false };

  constructor(private devices: InputDevice[]) {}

  read(out: Controls): void {
    let throttle = 0, brake = 0, steer = 0, clutch = false, handbrake = false;
    for (const d of this.devices) {
      const c = this.one;
      d.read(c);
      throttle = Math.max(throttle, c.throttle);
      brake = Math.max(brake, c.brake);
      if (Math.abs(c.steer) > Math.abs(steer)) steer = c.steer;
      clutch ||= c.clutch;
      handbrake ||= c.handbrake;
    }
    Object.assign(out, { throttle, brake, steer, clutch, handbrake });
  }
}
