import * as THREE from 'three';
import { BUS_PAINTS, fleetMaterial, PAINTS, TRAIN_PAINTS, TRAM_PAINTS, WAGON_PAINTS, type FleetCar } from '../assets/fleet';
import { Crowd } from '../render/Crowd';
import type { Sight } from '../render/Sight';
import type { NightLights } from '../render/NightLights';
import { flashOn, signalOf } from './blinkers';
import type { Driver, Traffic } from './Traffic';
import { bodyOf, type TrafficBodies } from './TrafficBodies';
import type { Trains } from './Trains';
import type { Trams } from './Trams';

const NEAR = 16, FAR = 40, LAMPS = 64;

/** Adds light, leaves the wetness channel of the picture alone. */
const ADD = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;

/** Draws the other cars, their glare and the light they throw on the road. */
export class TrafficView {
  private sets: { near: Crowd; cast: Crowd; far: Crowd; car: FleetCar }[];
  /** Front, middle and rear of a tram among the sets. */
  private coaches: number[];
  private byName: Map<string, number>;
  private lamps = 0;
  private cars = 0;
  private time = 0;
  private glare: THREE.Points;
  private glarePos = new Float32Array(LAMPS * 8 * 3);
  private glareDir = new Float32Array(LAMPS * 8 * 3);
  private beams: THREE.InstancedMesh;
  private night = { value: 0 };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private lean = new Map<number, { yaw: number; roll: number; nod: number; speed: number }>();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private v = new THREE.Vector3();
  private shift = new THREE.Matrix4();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(private traffic: Traffic, private trams: Trams, private trains: Trains, private bodies: TrafficBodies, fleet: FleetCar[], lights: NightLights, scene: THREE.Scene) {
    const material = fleetMaterial(lights);
    const batch = (g: THREE.BufferGeometry, { x, y, z }: FleetCar['half'], size: number, casts?: 'sharp'): Crowd => {
      const own = g.clone(), dress = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
      own.setAttribute('dress', dress);
      const mesh = new THREE.InstancedMesh(own, material, size);
      mesh.setColorAt(0, PAINTS[0]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      return new Crowd(mesh, [dress], Math.hypot(x, y, z) + 0.3, y, y * 2 + 0.25, casts);
    };
    this.sets = fleet.map((car) => {
      const near = batch(car.near, car.half, NEAR, 'sharp');
      return { car, near, cast: Crowd.shadowOf(car.far, near, scene), far: batch(car.far, car.half, FAR) };
    });

    this.coaches = ['tramfront', 'trammid', 'tramrear'].map((n) => fleet.findIndex((c) => c.name === n));

    this.byName = new Map(fleet.map((c, i) => [c.name, i]));

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.glarePos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('facing', new THREE.BufferAttribute(this.glareDir, 3).setUsage(THREE.DynamicDrawUsage));
    const h = { value: 1 };
    this.glare = new THREE.Points(g, new THREE.ShaderMaterial({
      ...ADD, uniforms: { h, uNight: this.night },
      // facing = direction in the plane, and what lamp: 1 head, 2 tail, 3 brake, 4 turn signal.
      vertexShader: `attribute vec3 facing; uniform float h; uniform float uNight; varying vec3 c;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0); vec4 v = viewMatrix * w;
          vec3 to = normalize(cameraPosition - w.xyz);
          float at = max(dot(to.xz, facing.xy), 0.0), head = step(facing.z, 1.5), stop = step(2.5, facing.z), turn = step(3.5, facing.z);
          float power = head > 0.5 ? pow(at, 6.0) * 1.3 + pow(at, 60.0) * 1.8 : turn > 0.5 ? 1.0 + 1.6 * at : at * (0.16 + 0.5 * stop);
          c = (head > 0.5 ? vec3(1.0, 0.88, 0.68) : turn > 0.5 ? vec3(1.0, 0.36, 0.02) : vec3(1.0, 0.05, 0.02)) * power * mix(0.12 + 0.4 * turn, 1.0, uNight);
          gl_Position = projectionMatrix * v;
          gl_Position.z -= 0.0004 * gl_Position.w;
          float d = max(-v.z, 1.0);
          gl_PointSize = power < 0.01 ? 0.0 : clamp((head > 0.5 ? 0.95 : 0.55 + 0.2 * turn) * h * projectionMatrix[1][1] / d + 3.0, 2.0, 150.0);
        }`,
      fragmentShader: `varying vec3 c; void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard;
          float a = exp(-r * r * 26.0) * 1.6 + pow(1.0 - r, 3.0) * 0.22;
          gl_FragColor = vec4(c * a, 0.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.glare.frustumCulled = false;
    this.glare.renderOrder = 7;
    this.glare.onBeforeRender = (r) => (h.value = (r.getRenderTarget()?.height ?? r.domElement.height) / 2);
    scene.add(this.glare);

    // What dipped lamps lay on the road, as one soft shape per car.
    this.beams = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 22, 1, 5).rotateX(-Math.PI / 2).translate(0, 0.05, -13), new THREE.ShaderMaterial({
      ...ADD, uniforms: { uNight: this.night }, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12,
      vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 u; uniform float uNight; void main() {
          float y = u.y, x = (u.x - 0.5) * 2.0, wide = 0.28 + y * 0.72;
          float lane = exp(-pow((x - 0.14) / wide, 2.0) * 5.0) + exp(-pow((x + 0.14) / wide, 2.0) * 5.0);
          float a = lane * smoothstep(0.0, 0.16, y) * pow(1.0 - y, 1.6) * smoothstep(1.0, 0.8, abs(x));
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.64) * a * 0.20 * uNight * uNight, 0.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }), LAMPS);
    this.beams.frustumCulled = false;
    this.beams.count = 0;
    this.beams.renderOrder = 5;
    scene.add(this.beams);
  }

  update(dt: number, eye: THREE.Vector3, night: number): void {
    this.night.value = night;
    for (const s of this.sets) for (const b of [s.near, s.cast, s.far]) b.clear();
    this.lamps = this.cars = 0;
    this.time += dt;
    for (const d of this.traffic.drivers) {
      this.pose(d, dt);
      const lit = d.mood === 'crashed' ? (d.since < 25 ? 1 : 0) : d.braking ? 2 : 1, paints = d.bus ? BUS_PAINTS : PAINTS;
      this.lay(this.sets[bodyOf(d)] ?? this.sets[0], Math.hypot(d.x - eye.x, d.z - eye.z), paints[Math.floor(((d.dice * 997) % 1) * paints.length)], 0.4 + 0.6 * ((d.dice * 7919) % 1), lit, [1, -1], flashOn(this.time, (d.dice * 613) % 1) ? signalOf(d) : 0);
    }
    for (const t of this.trams.list) for (const [i, c] of t.coaches.entries()) {
      const set = this.sets[this.coaches[i]];
      if (!set) continue;
      this.q.setFromEuler(this.e.set(c.pitch, -c.yaw, 0, 'YXZ'));
      this.m.compose(this.p.set(c.x, c.y + 0.02, c.z), this.q, this.one);
      this.lay(set, Math.hypot(c.x - eye.x, c.z - eye.z), TRAM_PAINTS[Math.floor(t.dice * TRAM_PAINTS.length)], 0.5, t.accel < -0.5 || t.speed < 0.2 ? 2 : 1, i === 0 ? [1] : i === 2 ? [-1] : []);
    }
    for (const t of this.trains.list) for (const [i, c] of t.coaches.entries()) {
      const set = this.sets[this.byName.get(t.looks[i]) ?? -1];
      if (!set || Number.isNaN(c.y)) continue;
      this.q.setFromEuler(this.e.set(c.pitch, -c.yaw, 0, 'YXZ'));
      this.m.compose(this.p.set(c.x, c.y + 0.02, c.z), this.q, this.one);
      this.lay(set, Math.hypot(c.x - eye.x, c.z - eye.z), t.freight ? WAGON_PAINTS[t.looks[i]][(i * i * 7 + i * 3 + Math.abs(t.id)) % WAGON_PAINTS[t.looks[i]].length] : TRAIN_PAINTS[0], t.freight && i ? 1 : 0.6, 1, i === 0 ? [1] : i === t.coaches.length - 1 ? [-1] : [], 0, t.freight ? 1 : 0);
    }
    const g = this.glare.geometry;
    g.setDrawRange(0, this.lamps);
    g.attributes.position.needsUpdate = g.attributes.facing.needsUpdate = true;
    this.beams.count = this.cars;
    this.beams.visible = night > 0.05 && this.cars > 0;
    this.beams.instanceMatrix.needsUpdate = true;
    if (this.lean.size > 120) this.lean.clear();
  }

  /** One body at the pose in `m`, with its lamps. `ends`: 1 = head lamps in front, -1 = tail lamps behind; `turn` as in signalOf. */
  private lay(set: TrafficView['sets'][number], away: number, paint: THREE.Color, dirt: number, lit: number, ends: number[], turn = 0, snow = 0): void {
    const { x, y, z } = set.car.half, b = away < 42 + z * 1.5 && !set.near.full ? set.near : set.far;
    if (b.full) return;
    const copy = b.add(this.m);
    if (b === set.near) set.cast.add(this.m);
    b.set(1, copy, paint.r, paint.g, paint.b);
    b.set(2, copy, snow, dirt, lit);
    if ((!lit && !turn) || this.cars >= LAMPS) return;
    const fx = -this.m.elements[8], fz = -this.m.elements[10], low = Math.min(y, 1.2);
    if (lit) for (const end of ends) for (const sx of [-1, 1]) {
      this.v.set(sx * x * 0.72, end > 0 ? low * 0.86 : low * 1.05, -end * (z - 0.02)).applyMatrix4(this.m);
      this.glarePos.set([this.v.x, this.v.y, this.v.z], this.lamps * 3);
      this.glareDir.set([fx * end, fz * end, end > 0 ? 1 : lit > 1 ? 3 : 2], this.lamps++ * 3);
    }
    if (turn) for (const end of ends) for (const sx of turn === 2 ? [-1, 1] : [turn]) {
      this.v.set(sx * (x * 0.9 + 0.03), end > 0 ? low * 0.84 : low * 0.97, -end * (z - 0.06)).applyMatrix4(this.m);
      this.glarePos.set([this.v.x, this.v.y, this.v.z], this.lamps * 3);
      this.glareDir.set([fx * end, fz * end, 4], this.lamps++ * 3);
    }
    // The shape is made for a car's nose.
    if (lit && ends.includes(1)) this.beams.setMatrixAt(this.cars++, this.m.multiply(this.shift.makeTranslation(0, 0, 2.2 - z)));
  }

  cull(sight: Sight): void {
    for (const s of this.sets) for (const b of [s.near, s.cast, s.far]) b.cull(sight);
  }

  /** Leans out of bends and nods under the brakes, as soft old cars do. Leaves the result in `m`. */
  private pose(d: Driver, dt: number): void {
    const tilt = this.bodies.wrecks.get(d);
    if (tilt) this.q.copy(tilt);
    else {
      let l = this.lean.get(d.id);
      if (!l) this.lean.set(d.id, (l = { yaw: d.yaw, roll: 0, nod: 0, speed: d.speed }));
      const step = Math.max(dt, 1e-3), turn = Math.atan2(Math.sin(d.yaw - l.yaw), Math.cos(d.yaw - l.yaw)) / step, k = Math.min(1, dt * 5);
      l.roll += (THREE.MathUtils.clamp(turn * d.speed * 0.010, -0.04, 0.04) - l.roll) * k;
      l.nod += (THREE.MathUtils.clamp(((d.speed - l.speed) / step) * 0.005, -0.025, 0.014) - l.nod) * k;
      l.yaw = d.yaw;
      l.speed = d.speed;
      this.q.setFromEuler(this.e.set(d.pitch + l.nod, -d.yaw, l.roll, 'YXZ'));
    }
    this.m.compose(this.p.set(d.x, d.y + (tilt ? 0 : 0.015), d.z), this.q, this.one);
  }
}
