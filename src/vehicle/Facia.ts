import * as THREE from 'three';

/** Pixels per millimetre of the drawn face. */
const PX = 5;

/**
 * The face of the centre stack: radio, trip computer, heating. Drawn once as
 * three pictures: colour, relief and what glows at night. The knobs are real
 * shapes of the car model and stand in front of it. No maker's names.
 */
export class Facia {
  readonly mesh: THREE.Mesh;
  private material: THREE.MeshStandardMaterial;

  /** Size in metres. */
  constructor(width: number, height: number, patch?: (s: THREE.WebGLProgramParametersWithUniforms) => void) {
    const w = Math.round(width * 1000 * PX), h = Math.round(height * 1000 * PX);
    const layer = (fill: string) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d')!;
      g.fillStyle = fill;
      g.fillRect(0, 0, w, h);
      g.scale(PX, PX);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      return g;
    };
    const color = layer('#17181a'), relief = layer('#808080'), glow = layer('#000');
    draw(color, relief, glow, width * 1000);
    const tex = (g: CanvasRenderingContext2D, srgb: boolean) => {
      const t = new THREE.CanvasTexture(g.canvas);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    this.material = new THREE.MeshStandardMaterial({
      map: tex(color, true), bumpMap: tex(relief, false), bumpScale: 2.2, emissiveMap: tex(glow, true), emissive: 0xffffff, emissiveIntensity: 0.4, roughness: 0.5,
    });
    if (patch) this.material.onBeforeCompile = patch;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.material);
    this.mesh.receiveShadow = true;
  }

  /** 0 day .. 1 night. The displays stay readable by day, the print only glows in the dark. */
  update(night: number): void {
    this.material.emissiveIntensity = 0.35 + night * 0.55;
  }
}

const AMBER = '#ff7a22', INK = '#c9cac6';

function draw(c: CanvasRenderingContext2D, r: CanvasRenderingContext2D, e: CanvasRenderingContext2D, w: number): void {
  const box = (g: CanvasRenderingContext2D, x: number, y: number, bw: number, bh: number, rad: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, y, bw, bh, rad);
    g.fill();
  };
  /** A unit that sits in the stack with a thin gap around it. */
  const unit = (y: number, h: number) => {
    box(c, 2, y, w - 4, h, 2, '#050506');
    box(r, 2, y, w - 4, h, 2, '#202020');
    box(c, 2.7, y + 0.7, w - 5.4, h - 1.4, 1.6, '#1b1c1e');
    box(r, 2.7, y + 0.7, w - 5.4, h - 1.4, 1.6, '#8c8c8c');
  };
  const text = (s: string, x: number, y: number, size: number, lit = true, bold = true) => {
    for (const [g, fill] of [[c, INK], [e, lit ? AMBER : '#000']] as const) {
      g.font = `${bold ? '600 ' : ''}${size}px Arial, sans-serif`;
      g.fillStyle = fill;
      g.fillText(s, x, y + size * 0.06);
    }
  };
  const key = (x: number, y: number, kw: number, kh: number, label = '', size = 2.7) => {
    box(c, x - 0.35, y - 0.35, kw + 0.7, kh + 0.7, 1.1, '#060607');
    box(r, x - 0.35, y - 0.35, kw + 0.7, kh + 0.7, 1.1, '#3a3a3a');
    box(c, x, y, kw, kh, 0.9, '#222426');
    // Keys bulge a little towards the finger.
    const g = r.createLinearGradient(0, y, 0, y + kh);
    g.addColorStop(0, '#a8a8a8');
    g.addColorStop(0.5, '#cccccc');
    g.addColorStop(1, '#a0a0a0');
    r.fillStyle = g;
    r.beginPath();
    r.roundRect(x, y, kw, kh, 0.9);
    r.fill();
    if (label) text(label, x + kw / 2, y + kh / 2, size);
  };
  const display = (x: number, y: number, dw: number, dh: number) => {
    box(c, x, y, dw, dh, 1, '#0b0605');
    box(r, x, y, dw, dh, 1, '#4a4a4a');
    box(e, x, y, dw, dh, 1, '#1a0702');
  };
  /** Dot letters behind the smoked window. */
  const dots = (s: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left') => {
    for (const g of [c, e]) {
      g.textAlign = align;
      g.font = `600 ${size}px "Courier New", monospace`;
      g.fillStyle = '#ff6a1c';
      g.fillText(s, x, y);
      g.textAlign = 'center';
    }
  };
  const disc = (x: number, y: number, rad: number, fill: string, g = c) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, rad, 0, 7);
    g.fill();
  };
  const mid = w / 2;

  // Radio with a tape slot.
  unit(2, 60);
  display(34, 7, w - 68, 15);
  dots('FM1  98.1', 39, 14.8, 9.5);
  dots('ST', w - 39, 11.5, 4.5, 'right');
  box(c, 36, 25.5, w - 72, 11, 1.2, '#08090a');
  box(r, 36, 25.5, w - 72, 11, 1.2, '#2c2c2c');
  box(c, 38, 29.5, w - 76, 5.5, 0.6, '#151618');
  box(r, 38, 29.5, w - 76, 5.5, 0.6, '#707070');
  for (const k of [-1, 1]) {
    const x = mid + k * 83;
    disc(x, 34, 12.6, '#0a0a0b');
    disc(x, 34, 12.6, '#555', r);
    key(x - 9, 50.5, 18, 7, k < 0 ? 'ON' : 'TONE', 2.5);
    key(x - 9, 8, 18, 7, k < 0 ? 'AM' : 'FM', 2.7);
  }
  for (let i = 0; i < 6; i++) key(34.5 + i * 21.4, 40, 19.6, 7.5, String(i + 1), 3.4);
  for (const [i, s] of ['◀◀', 'MODE', 'SC', 'RDS', 'TP', '▶▶'].entries()) key(34.5 + i * 21.4, 50.5, 19.6, 7, s, 2.5);

  // Trip computer.
  unit(65, 40);
  display(8, 70, w - 16, 12);
  dots('-8.0°C', 13, 76.5, 8.5);
  dots('CHECK OK', w - 13, 76.5, 8.5, 'right');
  for (const [i, s] of ['CONSUM', 'RANGE', 'TEMP', 'SPEED', 'TIMER', 'DIST', 'LIMIT', 'CLOCK'].entries()) key(8 + i * 22.6, 85, 21, 7, s, 2.5);
  for (const [i, s] of ['1000', '100', '10', '1', 'CODE', 'MEMO', 'SET', 'RES'].entries()) key(8 + i * 22.6, 94, 21, 7, s, 2.6);

  // Heating: three dials over their scales, keys above.
  unit(108, 98);
  for (const [i, s] of ['A/C', 'REAR', 'MAX', 'AIR', 'AUTO'].entries()) {
    const x = 10 + i * 35.8;
    key(x, 114, 33, 11, '', 3);
    text(s, x + 18, 119.6, 3.1);
    disc(x + 5.5, 119.6, 0.9, '#3a1208');
    if (i === 1) for (const g of [c, e]) disc(x + 5.5, 119.6, 0.9, '#ff9a30', g);
  }
  for (const [i, x] of [mid - 62, mid, mid + 62].entries()) {
    const y = 176;
    disc(x, y, 21, '#101113');
    disc(x, y, 21, '#606060', r);
    for (let k = 0; k <= 10; k++) {
      const a = Math.PI * (0.8 + 1.4 * (k / 10)), lit = i === 1 ? (k < 5 ? '#3f7fd8' : '#e0421e') : INK;
      for (const [g, fill] of [[c, lit], [e, i === 1 ? lit : AMBER]] as const) {
        g.strokeStyle = fill;
        g.lineWidth = i === 1 ? 1.5 : 0.7;
        g.beginPath();
        g.moveTo(x + Math.cos(a) * 23, y + Math.sin(a) * 23);
        g.lineTo(x + Math.cos(a) * 25.5, y + Math.sin(a) * 25.5);
        g.stroke();
      }
    }
    if (i === 0) for (let k = 0; k <= 4; k++) {
      const a = Math.PI * (0.8 + 1.4 * (k / 4));
      text(String(k), x + Math.cos(a) * 28.8, y + Math.sin(a) * 28.8, 4);
    }
    if (i !== 0) {
      text(i === 1 ? '16' : 'FOOT', x - 25, y + 21, 3.2);
      text(i === 1 ? '32' : 'GLASS', x + 25, y + 21, 3.2);
    }
  }
  // Ash tray lid.
  unit(209, 21);
  box(c, mid - 16, 224.5, 32, 2, 1, '#0a0a0b');
  box(r, mid - 16, 224.5, 32, 2, 1, '#303030');
}
