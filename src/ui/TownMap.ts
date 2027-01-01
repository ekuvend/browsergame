import { SPAWNS } from '../config/game';

/** Written by tools/map/twb/overview.py. Lines are game metres, each point a step from the last. */
interface Overview {
  bounds: [number, number, number, number];
  water: number[][][];
  wood: number[][][];
  lines: Record<string, number[][]>;
  places: [name: string, x: number, z: number, size: number][];
}

export interface MapSpot { x: number; z: number; name: string }

const CELL = 1024;
const INK = { land: '#2b3644', wood: '#2a4040', water: '#131b26', small: '#56657a', rail: '#8a5f5a', middle: '#a9b6c6', big: '#f0d9a4', you: '#ff6a3d', place: '#eef2f6' };
/** Drawn in this order. Width in metres, and the least width in pixels. */
const LINES: [kind: string, metres: number, least: number][] = [['rail', 3, 0.5], ['small', 7, 0.55], ['middle', 10, 1.1], ['big', 15, 1.7]];

/** Streets cut into squares, so that only what is near gets drawn. */
class Sheet {
  readonly areas: [Path2D, string][];
  readonly cells = new Map<string, Record<string, Path2D>>();

  constructor(readonly o: Overview) {
    const area = (polys: number[][][]) => {
      const path = new Path2D();
      for (const rings of polys) for (const r of rings) {
        walk(r, (x, z, first) => (first ? path.moveTo(x, z) : path.lineTo(x, z)));
        path.closePath();
      }
      return path;
    };
    this.areas = [[area(o.wood), INK.wood], [area(o.water), INK.water]];
    for (const [kind, lines] of Object.entries(o.lines)) for (const l of lines) {
      const at = new Set<string>(), path = new Path2D();
      let px = 0, pz = 0;
      walk(l, (x, z, first) => {
        if (first) path.moveTo(x, z);
        else {
          path.lineTo(x, z);
          for (let i = Math.floor(Math.min(x, px) / CELL); i <= Math.floor(Math.max(x, px) / CELL); i++)
            for (let k = Math.floor(Math.min(z, pz) / CELL); k <= Math.floor(Math.max(z, pz) / CELL); k++) at.add(`${i},${k}`);
        }
        [px, pz] = [x, z];
      });
      for (const key of at) {
        let c = this.cells.get(key);
        if (!c) this.cells.set(key, (c = {}));
        (c[kind] ??= new Path2D()).addPath(path);
      }
    }
  }

  /** The context must already count in game metres. `reach` = half size of what shows, `px` = metres per pixel. */
  draw(g: CanvasRenderingContext2D, x: number, z: number, reachX: number, reachZ: number, px: number): void {
    for (const [path, ink] of this.areas) {
      g.fillStyle = ink;
      g.fill(path, 'evenodd');
    }
    g.lineCap = g.lineJoin = 'round';
    for (const [kind, metres, least] of LINES) {
      g.strokeStyle = INK[kind as keyof typeof INK];
      g.lineWidth = Math.max(metres, least * px);
      for (let i = Math.floor((x - reachX) / CELL); i <= Math.floor((x + reachX) / CELL); i++)
        for (let k = Math.floor((z - reachZ) / CELL); k <= Math.floor((z + reachZ) / CELL); k++) {
          const path = this.cells.get(`${i},${k}`)?.[kind];
          if (path) g.stroke(path);
        }
    }
  }

  /** Nearest street point, for a click. */
  street(x: number, z: number, reach: number): { x: number; z: number } | null {
    let best = reach * reach, out: { x: number; z: number } | null = null;
    for (const [kind] of LINES) if (kind !== 'rail') for (const l of this.o.lines[kind] ?? []) {
      let ax = 0, az = 0;
      walk(l, (bx, bz, first) => {
        if (!first) {
          const dx = bx - ax, dz = bz - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          const qx = ax + dx * t, qz = az + dz * t, d = (qx - x) ** 2 + (qz - z) ** 2;
          if (d < best) [best, out] = [d, { x: qx, z: qz }];
        }
        [ax, az] = [bx, bz];
      });
    }
    return out;
  }
}

function walk(steps: number[], at: (x: number, z: number, first: boolean) => void): void {
  let x = 0, z = 0;
  for (let i = 0; i < steps.length; i += 2) at((x += steps[i]), (z += steps[i + 1]), i === 0);
}

/** Small map in the corner, and the whole town on one sheet to pick a place from. */
export class TownMap {
  open = false;
  private sheet: Sheet | null = null;
  private small = document.createElement('canvas');
  private large = document.createElement('canvas');
  private box = document.createElement('div');
  private view = { x: 0, z: 0, scale: 0.05 };
  private you = { x: 0, z: 0, heading: 0 };
  /** Shown once a gamepad moves the sheet. */
  private cross = false;
  private last = { x: Infinity, z: 0, heading: 0 };

  constructor(root: HTMLElement, url: string, private onPick: (s: MapSpot) => void, private onClose: () => void) {
    this.small.className = 'minimap';
    this.box.className = 'townmap gone';
    const hint = document.createElement('p');
    hint.textContent = 'Click a street to go there. Drag to move, wheel to zoom, Tab to close.';
    this.box.append(this.large, hint);
    root.append(this.small, this.box);
    this.listen();
    fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((o: Overview) => {
      this.sheet = new Sheet(o);
      this.last.x = Infinity;
    }).catch((e) => {
      console.warn('No town map', e);
      this.small.remove();
    });
  }

  toggle(): void {
    if (!this.sheet) return;
    this.open = !this.open;
    this.box.classList.toggle('gone', !this.open);
    if (!this.open) return this.onClose();
    Object.assign(this.view, { x: this.you.x, z: this.you.z, scale: Math.max(this.least(), 0.11) });
    this.paint();
  }

  toggleSmall(): void {
    this.small.classList.toggle('gone');
    this.last.x = Infinity;
  }

  /** Once per frame; draws only when the car has moved enough to see it. */
  update(x: number, z: number, heading: number): void {
    Object.assign(this.you, { x, z, heading });
    const l = this.last;
    if (!this.sheet || this.small.classList.contains('gone') || (Math.hypot(x - l.x, z - l.z) < 0.8 && Math.abs(Math.sin((heading - l.heading) / 2)) < 0.006)) return;
    Object.assign(l, this.you);
    const ratio = Math.min(devicePixelRatio, 2), size = 176 * ratio, scale = 0.26 * ratio, g = this.small.getContext('2d')!;
    if (this.small.width !== size) this.small.width = this.small.height = size;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = INK.land;
    g.fillRect(0, 0, size, size);
    // The way ahead points up, and more of it shows than of what lies behind.
    g.translate(size / 2, size * 0.64);
    g.rotate(-heading);
    g.scale(scale, scale);
    g.translate(-x, -z);
    const reach = (size * 0.9) / scale;
    this.sheet.draw(g, x, z, reach, reach, 1 / scale);
    g.setTransform(ratio, 0, 0, ratio, size / 2, size * 0.64);
    arrow(g, 0);
  }

  /** Gamepad: the middle of the sheet is the pointer. */
  steer(p: { x: number; y: number; zoom: number; pick: boolean }, dt: number): void {
    if (!this.open) return;
    const v = this.view;
    if (p.pick) return this.pick(v.x, v.z);
    if (!p.x && !p.y && !p.zoom) return;
    this.cross = true;
    v.x += (p.x * 650 * dt) / v.scale;
    v.z += (p.y * 650 * dt) / v.scale;
    this.zoom(Math.exp(p.zoom * 1.6 * dt), 0, 0);
  }

  /** `dx`, `dy`: pixels from the middle; the point there stays where it is. */
  private zoom(by: number, dx: number, dy: number): void {
    const v = this.view, was = v.scale;
    v.scale = Math.min(2, Math.max(this.least(), was * by));
    v.x += dx / was - dx / v.scale;
    v.z += dy / was - dy / v.scale;
    this.paint();
  }

  private pick(x: number, z: number): void {
    const at = this.sheet?.street(x, z, Math.max(60, 24 / this.view.scale));
    if (!at) return;
    const near = this.sheet!.o.places.reduce((a, b) => (Math.hypot(b[1] - at.x, b[2] - at.z) < Math.hypot(a[1] - at.x, a[2] - at.z) ? b : a));
    this.toggle();
    this.onPick({ ...at, name: near[0] });
  }

  private least(): number {
    const b = this.sheet!.o.bounds;
    return Math.min(innerWidth / (b[2] - b[0]), innerHeight / (b[3] - b[1])) * 0.95;
  }

  private paint(): void {
    const { sheet, view: v } = this;
    if (!sheet || !this.open) return;
    // The town never leaves the screen.
    const [x0, z0, x1, z1] = sheet.o.bounds;
    v.x = Math.min(x1, Math.max(x0, v.x));
    v.z = Math.min(z1, Math.max(z0, v.z));
    const ratio = Math.min(devicePixelRatio, 2), w = innerWidth, h = innerHeight, g = this.large.getContext('2d')!;
    if (this.large.width !== Math.round(w * ratio) || this.large.height !== Math.round(h * ratio)) {
      this.large.width = Math.round(w * ratio);
      this.large.height = Math.round(h * ratio);
    }
    const s = v.scale * ratio;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = INK.land;
    g.fillRect(0, 0, this.large.width, this.large.height);
    g.setTransform(s, 0, 0, s, (w / 2) * ratio - v.x * s, (h / 2) * ratio - v.z * s);
    sheet.draw(g, v.x, v.z, w / 2 / v.scale, h / 2 / v.scale, 1 / v.scale);

    // Names and marks in screen pixels. Bigger places first; a name that has no room is left out.
    const taken: [number, number, number, number][] = [], font = getComputedStyle(this.box).fontFamily;
    const sx = (x: number) => w / 2 + (x - v.x) * v.scale, sy = (z: number) => h / 2 + (z - v.z) * v.scale;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeStyle = 'rgb(19 27 38 / 0.8)';
    g.lineWidth = 3.5;
    const label = (text: string, x: number, y: number, size: number, ink: string) => {
      g.font = `600 ${size}px ${font}`;
      const half = g.measureText(text).width / 2 + 5, b: [number, number, number, number] = [x - half, y - size * 0.7, x + half, y + size * 0.7];
      if (b[2] < 0 || b[0] > w || b[3] < 0 || b[1] > h || taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) return;
      taken.push(b);
      g.strokeText(text, x, y);
      g.fillStyle = ink;
      g.fillText(text, x, y);
    };
    for (const p of SPAWNS) {
      const x = sx(p.x), y = sy(p.z);
      g.fillStyle = INK.big;
      g.beginPath();
      g.arc(x, y, 4.5, 0, 7);
      g.fill();
      g.stroke();
      taken.push([x - 7, y - 7, x + 7, y + 7]);
      if (v.scale > 0.13) label(p.name, x, y + 15, 12, INK.big);
    }
    for (const [name, x, z, size] of sheet.o.places) label(name, sx(x), sy(z), size > 180 ? 15 : 13, INK.place);
    g.setTransform(ratio, 0, 0, ratio, sx(this.you.x) * ratio, sy(this.you.z) * ratio);
    arrow(g, this.you.heading);
    if (!this.cross) return;
    g.setTransform(ratio, 0, 0, ratio, (w / 2) * ratio, (h / 2) * ratio);
    g.strokeStyle = INK.place;
    g.beginPath();
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.moveTo(x * 5, y * 5);
      g.lineTo(x * 15, y * 15);
    }
    g.stroke();
  }

  private listen(): void {
    const c = this.large, v = this.view;
    let drag: { x: number; y: number; far: number } | null = null;
    c.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, far: 0 };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY, far: drag.far + Math.hypot(dx, dy) };
      if (drag.far < 4) return;
      v.x -= dx / v.scale;
      v.z -= dy / v.scale;
      this.paint();
    });
    c.addEventListener('pointerup', (e) => {
      const click = drag && drag.far < 4;
      drag = null;
      if (click) this.pick(v.x + (e.clientX - innerWidth / 2) / v.scale, v.z + (e.clientY - innerHeight / 2) / v.scale);
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.sheet) this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - innerWidth / 2, e.clientY - innerHeight / 2);
    }, { passive: false });
    window.addEventListener('resize', () => this.paint());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.open) this.toggle();
    });
  }
}

function arrow(g: CanvasRenderingContext2D, heading: number): void {
  g.rotate(heading);
  g.beginPath();
  g.moveTo(0, -10);
  g.lineTo(7, 8);
  g.lineTo(0, 4);
  g.lineTo(-7, 8);
  g.closePath();
  g.fillStyle = INK.you;
  g.strokeStyle = '#131b26';
  g.lineWidth = 2;
  g.stroke();
  g.fill();
}
