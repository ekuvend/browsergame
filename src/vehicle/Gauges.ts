import * as THREE from 'three';
import type { Vehicle } from './Vehicle';

const W = 512, H = 200;

/** Speed and rev dials behind the wheel, drawn on a canvas. Lit from behind in the dark. */
export class Gauges {
  readonly mesh: THREE.Mesh;
  private ctx: CanvasRenderingContext2D;
  private face: HTMLCanvasElement;
  private texture: THREE.CanvasTexture;
  private last = '';

  constructor(private vehicle: Vehicle) {
    const canvas = (this.face = document.createElement('canvas')), live = document.createElement('canvas');
    canvas.width = live.width = W;
    canvas.height = live.height = H;
    this.dials(canvas.getContext('2d')!);
    this.ctx = live.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(live);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.338, 0.112), new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: true }));
  }

  private dials(c: CanvasRenderingContext2D): void {
    c.fillStyle = '#060708';
    c.fillRect(0, 0, W, H);
    const dial = (x: number, max: number, step: number, unit: string, red = Infinity) => {
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let v = 0; v <= max; v += step / 2) {
        const a = angle(v / max), big = v % step === 0;
        c.strokeStyle = c.fillStyle = v >= red ? '#ff4a2a' : '#ffa75a';
        c.lineWidth = big ? 3 : 1.5;
        c.beginPath();
        c.moveTo(x + Math.cos(a) * 88, 102 + Math.sin(a) * 88);
        c.lineTo(x + Math.cos(a) * (big ? 76 : 81), 102 + Math.sin(a) * (big ? 76 : 81));
        c.stroke();
        c.font = 'bold 15px sans-serif';
        if (big) c.fillText(String(v), x + Math.cos(a) * 61, 102 + Math.sin(a) * 61);
      }
      c.fillStyle = '#c98046';
      c.font = '12px sans-serif';
      c.fillText(unit, x, 150);
    };
    const { dials, engine } = this.vehicle.spec;
    dial(146, dials.speed, 40, 'km/h');
    dial(366, dials.rpm, 1, '1/min x 1000', Math.floor(engine.redline / 500) / 2);
  }

  update(night: number): void {
    const v = this.vehicle, speed = Math.abs(v.speed) * 3.6, rpm = v.drivetrain.rpm / 1000;
    const key = `${speed.toFixed(0)} ${rpm.toFixed(1)} ${v.drivetrain.gear} ${night.toFixed(1)}`;
    if (key === this.last) return;
    this.last = key;
    const c = this.ctx;
    c.drawImage(this.face, 0, 0);
    for (const [x, f] of [[146, speed / v.spec.dials.speed], [366, rpm / v.spec.dials.rpm]]) {
      const a = angle(Math.min(1, f));
      c.strokeStyle = '#ff5a1f';
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(x - Math.cos(a) * 12, 102 - Math.sin(a) * 12);
      c.lineTo(x + Math.cos(a) * 80, 102 + Math.sin(a) * 80);
      c.stroke();
      c.fillStyle = '#17191b';
      c.beginPath();
      c.arc(x, 102, 11, 0, 7);
      c.fill();
    }
    c.fillStyle = '#ffa75a';
    c.font = 'bold 22px monospace';
    c.textAlign = 'center';
    c.fillText(v.drivetrain.gear < 0 ? 'R' : String(v.drivetrain.gear), 256, 150);
    (this.mesh.material as THREE.MeshBasicMaterial).color.setScalar(0.55 + night * 0.25);
    this.texture.needsUpdate = true;
  }
}

/** Dial position 0..1 to canvas angle. */
function angle(f: number): number {
  return Math.PI * (0.75 + 1.5 * f);
}
