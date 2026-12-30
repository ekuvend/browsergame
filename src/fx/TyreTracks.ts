import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';

const SEGMENTS = 700; // per wheel, ring buffer
const STEP = 0.22;

/** Tracks pressed into the snow. One mesh, fixed memory. */
export class TyreTracks {
  readonly mesh: THREE.Mesh;
  private pos: THREE.BufferAttribute;
  private alpha: THREE.BufferAttribute;
  private heads = [0, 0, 0, 0];
  private last = [0, 1, 2, 3].map(() => ({ p: new THREE.Vector3(), l: new THREE.Vector3(), r: new THREE.Vector3(), a: 0, on: false }));
  private dir = new THREE.Vector3();
  private side = new THREE.Vector3();

  constructor(private vehicle: Vehicle) {
    const quads = SEGMENTS * 4;
    this.pos = new THREE.BufferAttribute(new Float32Array(quads * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.alpha = new THREE.BufferAttribute(new Float32Array(quads * 4), 1).setUsage(THREE.DynamicDrawUsage);
    const index = new Uint32Array(quads * 6);
    for (let i = 0; i < quads; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setAttribute('strength', this.alpha);
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide,
      vertexShader: 'attribute float strength; varying float s; void main() { s = strength; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying float s; void main() { gl_FragColor = vec4(0.16, 0.18, 0.22, s); }',
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
  }

  /** Drop the pen, e.g. after a respawn. */
  lift(): void {
    this.last.forEach((l) => (l.on = false));
  }

  update(): void {
    const half = this.vehicle.spec.wheel.width / 2;
    this.vehicle.wheels.forEach((w, i) => {
      const last = this.last[i];
      if (!w.grounded) {
        last.on = false;
        return;
      }
      if (last.on && last.p.distanceToSquared(w.contact) < STEP * STEP) return;
      this.dir.copy(w.contact).sub(last.p);
      const jump = this.dir.length();
      this.side.crossVectors(this.dir, w.normal).normalize();
      // A sliding wheel wipes a wider stripe.
      const wide = half * (1 + Math.min(w.slip, 4) * 0.12);
      const base = w.surface.spray > 0.5 ? 0.2 : 0.02;
      const a = Math.min(0.55, base + Math.min(w.slipSpeed / 9, 1) * 0.35);
      const l = this.side.clone().multiplyScalar(-wide).add(w.contact).addScaledVector(w.normal, 0.012);
      const r = this.side.clone().multiplyScalar(wide).add(w.contact).addScaledVector(w.normal, 0.012);
      if (last.on && jump < 3) {
        const q = i * SEGMENTS + this.heads[i];
        this.heads[i] = (this.heads[i] + 1) % SEGMENTS;
        this.pos.array.set([...last.l.toArray(), ...last.r.toArray(), ...l.toArray(), ...r.toArray()], q * 12);
        this.alpha.array.set([last.a, last.a, a, a], q * 4);
        this.pos.addUpdateRange(q * 12, 12);
        this.alpha.addUpdateRange(q * 4, 4);
        this.pos.needsUpdate = this.alpha.needsUpdate = true;
      }
      last.p.copy(w.contact);
      last.l.copy(l);
      last.r.copy(r);
      last.a = a;
      last.on = true;
    });
  }
}
