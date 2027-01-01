import type { Controls } from '../vehicle/Vehicle';

export type Action = 'reset' | 'camera' | 'debug' | 'help' | 'spawn' | 'pause' | 'up' | 'down' | 'auto' | 'lights' | 'time' | 'mute' | 'horn' | 'wipers' | 'map' | 'minimap';

/** A device that can drive. Add a gamepad or wheel by writing another one. */
export interface InputDevice {
  read(out: Controls): void;
}

const ACTIONS: Record<string, Action> = {
  KeyR: 'reset', KeyC: 'camera', F3: 'debug', KeyH: 'help', KeyT: 'spawn', KeyP: 'pause',
  KeyE: 'up', KeyQ: 'down', KeyG: 'auto', KeyL: 'lights', KeyN: 'time', KeyM: 'mute', KeyB: 'horn', KeyV: 'wipers', Tab: 'map', KeyU: 'minimap',
};

/** Reads by physical key, so the layout (EST, US, ...) does not matter. */
export class Keyboard implements InputDevice {
  private down = new Set<string>();

  constructor(target: Window, onAction: (a: Action) => void) {
    target.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const drives = /^(Arrow|Space$)/.test(e.code);
      if (drives || ACTIONS[e.code]) e.preventDefault();
      if (!e.repeat && ACTIONS[e.code]) onAction(ACTIONS[e.code]);
      this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    // Keys released while the tab is hidden never send keyup.
    target.addEventListener('blur', () => this.down.clear());
  }

  private any(...codes: string[]): number {
    return codes.some((c) => this.down.has(c)) ? 1 : 0;
  }

  read(out: Controls): void {
    out.throttle = this.any('KeyW', 'ArrowUp');
    out.brake = this.any('KeyS', 'ArrowDown');
    out.steer = this.any('KeyD', 'ArrowRight') - this.any('KeyA', 'ArrowLeft');
    out.clutch = this.any('ShiftLeft', 'ShiftRight') === 1;
    out.handbrake = this.any('Space') === 1;
  }
}
