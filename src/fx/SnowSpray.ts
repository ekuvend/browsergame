import * as THREE from 'three';
import { NIGHT_GLSL, type NightLights } from '../render/NightLights';
import type { Vehicle } from '../vehicle/Vehicle';

const MAX = 1400;

/** Pooled snow dust thrown by sliding wheels. */
export class SnowSpray {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  /** age, lifetime */
  private life = new Float32Array(MAX * 2);
  private next = 0;
  private bank = 0;
  private debt = [0, 0, 0, 0];

  constructor(private vehicle: Vehicle, air: THREE.IUniform, night: NightLights) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('life', new THREE.BufferAttribute(this.life, 2).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { h: { value: 1 }, light: air, ...night.uniforms },
      vertexShader: `attribute vec2 life; uniform float h; uniform vec3 light; varying float a; varying vec3 lit; ${NIGHT_GLSL}
        void main() {
          float k = life.y > 0.0 ? life.x / life.y : 1.0;
          vec4 v = modelViewMatrix * vec4(position, 1.0);
          gl_Position = k < 1.0 ? projectionMatrix * v : vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = min((0.22 + 1.1 * k) * h * projectionMatrix[1][1] / max(-v.z, 0.5), 220.0);
          lit = light + nightLight(position, vec3(0.0, 1.0, 0.0)) * 0.9;
          a = (1.0 - k) * min(k * 12.0, 1.0) * smoothstep(0.5, 2.5, -v.z);
        }`,
      fragmentShader: `varying float a; varying vec3 lit; void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(lit, a * 0.36 * smoothstep(0.5, 0.0, d));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.onBeforeRender = (r) => (m.uniforms.h.value = r.domElement.height / 2);
  }

  /** Other cars drag a little powder behind them. */
  trail(dt: number, drivers: Iterable<{ x: number; y: number; z: number; yaw: number; speed: number }>): void {
    const p = this.vehicle.position;
    for (const d of drivers) {
      if (d.speed < 5 || Math.abs(d.x - p.x) > 70 || Math.abs(d.z - p.z) > 70 || Math.random() > d.speed * 1.1 * dt) continue;
      const s = Math.sin(d.yaw), c = -Math.cos(d.yaw), side = (Math.random() < 0.5 ? -1 : 1) * 0.65;
      this.emit(d.x - s * 2.1 - c * side, d.y, d.z - c * 2.1 + s * side, 0.15, s * d.speed, c * d.speed);
    }
  }

  private emit(x: number, y: number, z: number, power: number, vx: number, vz: number): void {
    const n = this.next, r = () => Math.random() - 0.5;
    this.next = (n + 1) % MAX;
    this.pos.set([x + r() * 0.25, y + 0.06, z + r() * 0.25], n * 3);
    this.vel.set([vx * 0.35 + r() * 2.2, 0.6 + Math.random() * 1.8 * power + 0.3, vz * 0.35 + r() * 2.2], n * 3);
    this.life.set([0, 0.5 + Math.random() * 0.7], n * 2);
  }

  update(dt: number): void {
    const { wheels, body } = this.vehicle;
    const v = body.linvel();
    const emit = (x: number, y: number, z: number, power: number) => this.emit(x, y, z, power, v.x, v.z);
    const { snow } = this.vehicle;
    if (snow && snow.shoved > 0.03) // the nose ploughs a bank
      for (this.bank += snow.shoved * 260 * dt; this.bank >= 1; this.bank--)
        emit(snow.shovedAt.x + (Math.random() - 0.5) * 1.2, snow.shovedAt.y + 0.2, snow.shovedAt.z + (Math.random() - 0.5) * 1.2, 1 + snow.shoved);
    wheels.forEach((w, i) => {
      const power = w.grounded ? w.surface.spray * Math.min(Math.max(w.slipSpeed - 1.5, 0) / 9, 1) : 0;
      this.debt[i] += power * 190 * dt;
      while (this.debt[i] >= 1) {
        this.debt[i]--;
        emit(w.contact.x, w.contact.y, w.contact.z, power);
      }
    });
    for (let i = 0; i < MAX; i++) {
      if (this.life[i * 2] >= this.life[i * 2 + 1]) continue;
      this.life[i * 2] += dt;
      this.vel[i * 3 + 1] -= 2.6 * dt;
      for (let k = 0; k < 3; k++) {
        this.vel[i * 3 + k] *= 1 - 1.6 * dt;
        this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.life.needsUpdate = true;
  }
}
