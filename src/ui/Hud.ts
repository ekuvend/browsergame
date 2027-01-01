import './hud.css';
import type { Vehicle } from '../vehicle/Vehicle';

const KEYS: [string, string][] = [
  ['W A S D / arrows', 'drive'], ['Space', 'handbrake'], ['R', 'back on road'], ['Tab', 'town map, go anywhere'], ['U', 'small map'], ['T', 'next place'],
  ['C', 'camera, also from inside'], ['Q E', 'gears by hand'], ['G', 'automatic gears'], ['Shift', 'clutch'], ['L', 'lights'], ['N', 'time of day'], ['B', 'horn'], ['V', 'wipers'], ['M', 'sound'], ['P', 'pause'], ['F3', 'numbers'], ['H', 'hide this'],
];

const PAD: [string, string][] = [
  ['RT LT', 'gas, brake'], ['Left stick', 'steer'], ['A', 'handbrake'], ['B', 'back on road'], ['Y', 'camera, also from inside'], ['LB RB', 'gears by hand'],
  ['X', 'clutch'], ['Left stick in', 'horn'], ['Right stick in', 'automatic gears'], ['Cross up', 'lights'], ['Cross down', 'wipers'], ['Cross left', 'time of day'],
  ['Cross right', 'next place'], ['Start', 'pause'], ['Back', 'town map: stick, triggers, A'],
];

function el(cls: string, parent: HTMLElement, tag = 'div'): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  parent.append(e);
  return e;
}

/** Plain DOM on top of the canvas. Writes only when a value changes. */
export class Hud {
  private speed: HTMLElement;
  private gear: HTMLElement;
  private rev: HTMLElement;
  private street: HTMLElement;
  private notice: HTMLElement;
  private help: HTMLElement;
  private cover: HTMLElement;
  private cache = new Map<HTMLElement, string>();
  private timer = 0;

  constructor(root: HTMLElement, attribution: string[]) {
    const dash = el('dash', root);
    this.speed = el('speed', dash);
    el('unit', dash).textContent = 'km/h';
    const row = el('row', dash);
    this.gear = el('gear', row);
    this.rev = el('fill', el('rev', row));
    this.street = el('street', root);
    this.notice = el('notice', root);
    this.notice.setAttribute('role', 'status');
    this.help = el('help', root, 'dl');
    this.keys(KEYS);
    el('credits', root).textContent = attribution.join(' · ');
    this.cover = el('cover', root);
    this.cover.innerHTML = '<h1>Tallinn Winter Beater</h1><p></p>';
  }

  private keys(list: [string, string][]): void {
    this.help.replaceChildren();
    for (const [k, what] of list) {
      el('', this.help, 'dt').textContent = k;
      el('', this.help, 'dd').textContent = what;
    }
  }

  /** A controller was plugged in. */
  pad(known: boolean): void {
    if (known) {
      this.keys(PAD);
      setTimeout(() => this.help.classList.add('gone'), 20000);
    }
    this.say(known ? 'Gamepad ready' : 'This gamepad is not known to the browser');
  }

  private set(e: HTMLElement, text: string): void {
    if (this.cache.get(e) === text) return;
    this.cache.set(e, text);
    e.textContent = text;
  }

  loading(text: string): void {
    this.cover.querySelector('p')!.textContent = text;
  }

  start(): void {
    this.cover.classList.add('gone');
  }

  toggleHelp(): void {
    this.help.classList.toggle('gone');
  }

  setStreet(name: string): void {
    this.set(this.street, name);
  }

  say(text: string, seconds = 2.5): void {
    this.set(this.notice, text);
    this.notice.classList.add('on');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.notice.classList.remove('on'), seconds * 1000);
  }

  update(v: Vehicle): void {
    this.set(this.speed, String(Math.round(Math.abs(v.speed) * 3.6)));
    const g = v.drivetrain.gear;
    this.set(this.gear, g < 0 ? 'R' : `${g}${v.drivetrain.manual ? 'M' : ''}`);
    const r = Math.min(1, v.drivetrain.rpm / v.spec.engine.redline);
    this.rev.style.transform = `scaleX(${r.toFixed(3)})`;
    this.rev.classList.toggle('hot', r > 0.92);
  }
}
