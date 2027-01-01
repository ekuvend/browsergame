import * as THREE from 'three';
import type { Vehicle } from './Vehicle';

/** Canvas size; one unit is a tenth of a millimetre or so. */
const W = 1456, H = 416, MID = 214;

interface Dial { x: number; r: number; from: number; to: number; value: () => number }

/** The dials behind the wheel: fuel, speed, revs, water. White print by day, amber at night, red needles. */
export class Gauges {
  readonly mesh: THREE.Mesh;
  private ctx: CanvasRenderingContext2D;
  private faces: HTMLCanvasElement[];
  private texture: THREE.CanvasTexture;
  private last = '';
  private list: Dial[];
  private metres = 0;

  constructor(private vehicle: Vehicle) {
    const { dials } = vehicle.spec, sweep = [Math.PI * 0.75, Math.PI * 2.25] as const;
    this.list = [
      { x: 152, r: 108, from: Math.PI * 1.22, to: Math.PI * 1.78, value: () => 0.62 },
      { x: 512, r: 190, from: sweep[0], to: sweep[1], value: () => (Math.abs(vehicle.speed) * 3.6) / dials.speed },
      { x: 944, r: 190, from: sweep[0], to: sweep[1], value: () => vehicle.drivetrain.rpm / 1000 / dials.rpm },
      { x: 1304, r: 108, from: Math.PI * 1.22, to: Math.PI * 1.78, value: () => 0.5 },
    ];
    const canvas = () => {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      return c;
    };
    this.faces = [canvas(), canvas()];
    this.print(this.faces[0].getContext('2d')!, '#e9ebe6', '#ff3b22', '#0a0b0c');
    this.print(this.faces[1].getContext('2d')!, '#ff8a35', '#ff3010', '#050404');
    const live = canvas();
    this.ctx = live.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(live);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: true }));
  }

  private print(c: CanvasRenderingContext2D, ink: string, red: string, ground: string): void {
    c.fillStyle = ground;
    c.fillRect(0, 0, W, H);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const { dials, engine } = this.vehicle.spec;
    const scale = (d: Dial, max: number, big: number, small: number, redFrom: number, label: (v: number) => string) => {
      // A shallow bowl.
      const g = c.createRadialGradient(d.x, MID, d.r * 0.7, d.x, MID, d.r * 1.06);
      g.addColorStop(0, ground);
      g.addColorStop(0.9, '#15171a');
      g.addColorStop(1, '#000');
      c.fillStyle = g;
      c.beginPath();
      c.arc(d.x, MID, d.r * 1.06, 0, 7);
      c.fill();
      for (let i = 0; i * small <= max + 1e-6; i++) {
        const v = i * small, a = d.from + (d.to - d.from) * (v / max), main = Math.abs(v / big - Math.round(v / big)) < 1e-6;
        c.strokeStyle = c.fillStyle = v >= redFrom ? red : ink;
        c.lineWidth = main ? 6 : 3;
        c.beginPath();
        c.moveTo(d.x + Math.cos(a) * d.r, MID + Math.sin(a) * d.r);
        c.lineTo(d.x + Math.cos(a) * d.r * (main ? 0.87 : 0.93), MID + Math.sin(a) * d.r * (main ? 0.87 : 0.93));
        c.stroke();
        if (!main) continue;
        c.fillStyle = ink;
        c.font = '600 30px Arial, sans-serif';
        c.fillText(label(v), d.x + Math.cos(a) * d.r * 0.71, MID + Math.sin(a) * d.r * 0.71);
      }
    };
    const [fuel, speed, revs, water] = this.list;
    scale(speed, dials.speed, 20, 10, Infinity, (v) => (v % 40 && dials.speed > 240 ? '' : String(v)));
    scale(revs, dials.rpm, 1, 0.25, engine.redline / 1000, String);
    scale(fuel, 1, 0.5, 0.25, Infinity, (v) => ['0', '½', '1'][v * 2]);
    scale(water, 1, 0.5, 0.25, 1, (v) => ['C', '', 'H'][v * 2]);
    c.fillStyle = ink;
    c.font = '24px Arial, sans-serif';
    c.fillText('km/h', speed.x, MID - 62);
    c.fillText('1/min', revs.x, MID - 62);
    c.fillText('x 1000', revs.x, MID + 84);
    for (const [x, y] of [[fuel.x, MID + 58], [water.x, MID + 58]]) {
      c.lineWidth = 4;
      c.strokeStyle = ink;
      c.strokeRect(x - 13, y - 15, 20, 30);
      c.beginPath();
      c.moveTo(x + 7, y - 6);
      c.lineTo(x + 18, y - 2);
      c.lineTo(x + 18, y + 13);
      c.stroke();
    }
  }

  update(night: number, dt = 0): void {
    const v = this.vehicle;
    this.metres += Math.abs(v.speed) * dt;
    const at = this.list.map((d) => Math.max(0, Math.min(1.03, d.value())));
    const trip = (this.metres / 1000).toFixed(1).padStart(5, '0'), dark = night > 0.45 ? 1 : 0;
    const key = `${at.map((f) => f.toFixed(3)).join(' ')} ${night.toFixed(1)} ${trip}`;
    if (key === this.last) return;
    this.last = key;
    const c = this.ctx;
    c.drawImage(this.faces[dark], 0, 0);
    // Counter under the speed.
    const speed = this.list[1];
    c.fillStyle = dark ? '#2a0f04' : '#8d948a';
    c.fillRect(speed.x - 74, MID + 92, 148, 52);
    c.fillStyle = dark ? '#ff8a35' : '#101210';
    c.font = '600 23px "Courier New", monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('231 407', speed.x, MID + 106);
    c.fillText(trip, speed.x, MID + 131);
    this.list.forEach((d, i) => {
      const a = d.from + (d.to - d.from) * at[i], x = Math.cos(a), y = Math.sin(a);
      // The needle throws a soft shadow on its bowl.
      for (const [off, style, wide] of [[5, 'rgba(0,0,0,0.5)', 9], [0, dark ? '#ff4316' : '#f0321a', 8]] as const) {
        c.fillStyle = style;
        c.beginPath();
        c.moveTo(d.x + off - x * d.r * 0.16 - y * wide, MID + off - y * d.r * 0.16 + x * wide);
        c.lineTo(d.x + off + x * d.r * 0.93 - y * 2, MID + off + y * d.r * 0.93 + x * 2);
        c.lineTo(d.x + off + x * d.r * 0.93 + y * 2, MID + off + y * d.r * 0.93 - x * 2);
        c.lineTo(d.x + off - x * d.r * 0.16 + y * wide, MID + off - y * d.r * 0.16 - x * wide);
        c.fill();
      }
      const g = c.createRadialGradient(d.x - 6, MID - 6, 2, d.x, MID, d.r * 0.15);
      g.addColorStop(0, '#3a3d40');
      g.addColorStop(1, '#0c0d0e');
      c.fillStyle = g;
      c.beginPath();
      c.arc(d.x, MID, d.r * 0.15, 0, 7);
      c.fill();
    });
    (this.mesh.material as THREE.MeshBasicMaterial).color.setScalar(0.5 + night * 0.3);
    this.texture.needsUpdate = true;
  }
}
