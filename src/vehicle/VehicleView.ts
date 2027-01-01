import * as THREE from 'three';
import { carMaterials, loadCar, plates, PLATES, wheelMaterials, type CarMaterials } from './CarModel';
import { loadDonor, type DonorCar } from './DonorCar';
import type { NightLights } from '../render/NightLights';
import { Gauges } from './Gauges';
import type { Vehicle } from './Vehicle';
import { Wear } from './Wear';
import { Windscreen } from './Windscreen';

const SOFT = /* glsl */ `varying vec2 u; uniform float strength;
  void main() { vec2 a = smoothstep(1.0, 0.45, abs(u)); gl_FragColor = vec4(0.03, 0.04, 0.06, strength * a.x * a.y); }`;

/** Draws the car: shell, turning wheels, lamps and the driver's place. */
export class VehicleView {
  readonly group = new THREE.Group();
  /** The driver's eye in body space. */
  readonly eye = new THREE.Vector3();
  /** 0 day .. 1 night, set by the environment. */
  night = 0;
  /** Headlights: null follows the daylight. */
  lights: boolean | null = null;
  private wheels: THREE.Group[] = [];
  private steering: THREE.Object3D | null = null;
  readonly materials: CarMaterials;
  private gauges: Gauges;
  private shell = new THREE.Group();
  private outside: THREE.Object3D[] = [];
  /** Own shell: drawn from the seat, and from outside too when there is no donor. */
  private inner = new THREE.Group();
  private donor: DonorCar | null = null;
  private donorShell = new THREE.Group();
  private spinning: { own: THREE.Object3D; donor: THREE.Object3D | null }[] = [];
  readonly wear: Wear;
  readonly screen: Windscreen;
  /** The driver's eye in the model frame. */
  readonly seat = new THREE.Vector3(-0.36, 1.155, 0.33);
  /** Only for the driver: snow on the glass, mirrors. */
  readonly cockpit = new THREE.Group();
  private inside = false;
  private turn = 0;
  private half = new THREE.Vector3();
  private middle = new THREE.Vector3();

  /** Soft contact shadow. The sun shadow is missing in shade; this is not. */
  private contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    uniforms: { strength: { value: 0.72 } },
    vertexShader: 'varying vec2 u; void main() { u = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: SOFT,
  }));

  constructor(private vehicle: Vehicle, private world: NightLights) {
    const s = vehicle.spec, mid = (s.axleRear - s.axleFront) / 2;
    this.materials = carMaterials({ paint: s.paint, dirt: 0.45, snow: true, track: s.track / 2, base: 0, hub: s.wheel.radius }, world, (this.wear = new Wear(vehicle)));
    // The model stands on the road, centred between the axles.
    this.shell.position.set(0, -s.comHeight, mid);
    this.screen = new Windscreen(s, world, this.materials.trim);
    this.inner.add(this.screen.blades);
    this.cockpit.add(this.screen.glass);
    this.shell.add(this.inner, this.donorShell, this.cockpit);
    this.group.add(this.shell, this.contact);
    this.contact.scale.set(s.body.width * 1.25, 1, s.body.length * 1.12);
    this.contact.position.z = mid;
    this.gauges = new Gauges(vehicle);
    this.gauges.mesh.position.set(-0.36, 0.928, -0.262);
    this.gauges.mesh.rotation.x = -0.18;
    this.shell.add(this.gauges.mesh);
    this.eye.copy(this.seat).add(this.shell.position);

    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      this.wheels.push(g);
      this.group.add(g);
    }
  }

  async load(baseUrl: string): Promise<void> {
    const { spec } = this.vehicle, m = this.materials;
    const [model, donor] = await Promise.all([
      loadCar(`${baseUrl}cars/${spec.model}.glb`),
      spec.donor ? loadDonor(`${baseUrl}cars/source/${spec.donor}`, m, spec.wheel.radius, this.world, this.wear) : null,
    ]);
    for (const n of ['body', 'cabin', 'glass', 'snow']) {
      const part = model.part(n, m);
      this.inner.add(part);
      if (n === 'glass') this.outside.push(part);
    }
    this.inner.add(plates('036 WTR', PLATES, this.world));
    this.steering = model.part('steering', m);
    this.shell.add(this.steering);
    this.donor = donor;
    if (donor) this.donorShell.add(donor.body, donor.glass, plates('036 WTR', donor.plates, this.world));
    this.wheels.forEach((g, i) => {
      const { side } = this.vehicle.wheels[i], w = model.part('wheel', wheelMaterials(m, i, 0.6, this.wear, this.world)), d = donor?.wheels[i] ?? null;
      if (side < 0) w.rotation.y = Math.PI;
      g.add(w);
      if (d) {
        d.position.x = side * (donor!.track - spec.track / 2);
        g.add(d);
      }
      this.spinning.push({ own: w, donor: d });
    });
    this.setInside(false);
  }

  /** From the driver's seat the tint would double and the soft shadow show through the floor.
   *  The own cabin has the finished dials and trim, so the seat view always uses it. */
  setInside(inside: boolean): void {
    const own = inside || !this.donor;
    this.inside = this.cockpit.visible = inside;
    this.outside.forEach((o) => (o.visible = !inside));
    this.inner.visible = own;
    this.donorShell.visible = !own;
    for (const w of this.spinning) {
      w.own.visible = own;
      if (w.donor) w.donor.visible = !own;
    }
  }

  update(dt: number, alpha: number): void {
    const v = this.vehicle, m = this.materials;
    v.pose(alpha, this.group.position, this.group.quaternion);
    v.wheels.forEach((w, i) => {
      const g = this.wheels[i];
      g.position.copy(w.mount);
      g.position.y -= v.spec.suspension.travel - w.compression;
      // A hint of negative camber as the spring goes in.
      g.rotation.set(-w.angle, -w.steer, w.side * (0.012 + (w.compression - 0.08) * 0.12), 'YZX');
    });
    if (this.steering) {
      this.turn += (-(v.wheels[0].steer + v.wheels[1].steer) * 0.5 * 15 - this.turn) * Math.min(1, dt * 14);
      this.steering.rotation.set(-0.42, 0, this.turn, 'XYZ');
    }
    const lift = v.wheels.reduce((s, w) => s + w.compression, 0) / 4;
    this.contact.position.y = v.wheels[0].mount.y - v.spec.suspension.travel + lift - v.spec.wheel.radius + 0.02;
    this.contact.visible = v.grounded > 1;

    const back = v.drivetrain.gear < 0;
    const braking = back ? v.controls.throttle > 0.1 : v.controls.brake > 0.1;
    // Estonian law: lamps on all year round.
    const on = this.lights ?? true;
    m.headlight.emissiveIntensity = on ? 0.5 + this.night * 3.5 : 0;
    m.bulb.emissiveIntensity = on ? 6 + this.night * 14 : 0;
    m.tail.emissiveIntensity = braking ? 5 : on ? 0.5 + this.night * 1.1 : 0.02;
    m.reverse.emissiveIntensity = back ? 2.5 : 0;
    m.amber.emissiveIntensity = on ? 0.12 + this.night * 0.25 : 0.02;
    if (this.donor) {
      const l = this.donor.lamps;
      l.head.forEach((x) => (x.emissiveIntensity = on ? 1.2 + this.night * 3.5 : 0));
      l.headGlow.forEach((x) => (x.opacity = on ? 0.5 + this.night * 0.5 : 0));
      l.tail.forEach((x) => (x.emissiveIntensity = braking ? 2.4 : on ? 0.35 + this.night * 0.6 : 0));
      l.tailGlow.forEach((x) => (x.opacity = on ? 0.25 + this.night * 0.45 : 0));
      l.brakeGlow.forEach((x) => (x.opacity = braking ? 1 : 0));
    }
    const beam = this.world.uniforms;
    beam.uBeamOn.value = on ? this.night * this.night * 2.4 : 0;
    // Tail lamps on the snow behind: faint, strong when braking.
    const red = this.night * (braking ? 0.85 : on ? 0.13 : 0);
    beam.uTail.value.set(red, red * 0.035, red * 0.02);
    beam.uBeamPos.value.set(0, 0.62 - v.spec.comHeight, -v.spec.body.length / 2).applyQuaternion(this.group.quaternion).add(this.group.position);
    beam.uBeamDir.value.set(0, 0, -1).applyQuaternion(this.group.quaternion);
    beam.uBeamUp.value.set(0, 1, 0).applyQuaternion(this.group.quaternion);
    this.gauges.update(on ? this.night : 0);
  }

  /** Boxes around the body and each wheel, for the motion blur. */
  movers(add: (key: object, pose: THREE.Matrix4, half: THREE.Vector3, middle: THREE.Vector3) => void): void {
    const { body: b, comHeight, wheel } = this.vehicle.spec;
    this.group.updateWorldMatrix(true, true);
    add(this.group, this.group.matrixWorld, this.half.set(b.width / 2 + 0.16, 0.72, b.length / 2 + 0.06), this.middle.set(0, 0.82 - comHeight, this.shell.position.z));
    for (const g of this.wheels) add(g, g.matrixWorld, this.half.set(0.15, wheel.radius + 0.01, wheel.radius + 0.01), this.middle.set(0, 0, 0));
  }

  /** Snow the car collects. dt = 0 while the game is paused. */
  weather(dt: number, snowfall: number): void {
    this.wear.update(dt, snowfall);
    this.screen.update(dt, this.wear.landing.x, this.wear.landing.y, this.inside);
  }

  clean(): void {
    this.wear.clear();
    this.screen.clear();
  }
}
