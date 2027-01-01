import * as THREE from 'three';
import { BUS_PAINTS, fleetMaterial, PAINTS, type FleetCar } from '../assets/fleet';
import { Crowd } from '../render/Crowd';
import type { Sight } from '../render/Sight';
import type { NightLights } from '../render/NightLights';
import type { Driver, Traffic } from './Traffic';
import { bodyOf, type TrafficBodies } from './TrafficBodies';

const NEAR = 16, FAR = 40, LAMPS = 60;

/** Adds light, leaves the wetness channel of the picture alone. */
const ADD = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;

/** Draws the other cars, their glare and the light they throw on the road. */
export class TrafficView {
  private sets: { near: Crowd; cast: Crowd; far: Crowd; car: FleetCar }[];
  private glare: THREE.Points;
  private glarePos = new Float32Array(LAMPS * 4 * 3);
  private glareDir = new Float32Array(LAMPS * 4 * 3);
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

  constructor(private traffic: Traffic, private bodies: TrafficBodies, fleet: FleetCar[], lights: NightLights, scene: THREE.Scene) {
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

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.glarePos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('facing', new THREE.BufferAttribute(this.glareDir, 3).setUsage(THREE.DynamicDrawUsage));
    const h = { value: 1 };
    this.glare = new THREE.Points(g, new THREE.ShaderMaterial({
      ...ADD, uniforms: { h, uNight: this.night },
      // facing = direction in the plane, and what lamp: 1 head, 2 tail, 3 brake.
      vertexShader: `attribute vec3 facing; uniform float h; uniform float uNight; varying vec3 c;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0); vec4 v = viewMatrix * w;
          vec3 to = normalize(cameraPosition - w.xyz);
          float at = max(dot(to.xz, facing.xy), 0.0), head = step(facing.z, 1.5), stop = step(2.5, facing.z);
          float power = head > 0.5 ? pow(at, 6.0) * 1.3 + pow(at, 60.0) * 1.8 : at * (0.16 + 0.5 * stop);
          c = (head > 0.5 ? vec3(1.0, 0.88, 0.68) : vec3(1.0, 0.05, 0.02)) * power * (0.12 + 0.88 * uNight);
          gl_Position = projectionMatrix * v;
          gl_Position.z -= 0.0004 * gl_Position.w;
          float d = max(-v.z, 1.0);
          gl_PointSize = power < 0.01 ? 0.0 : clamp((head > 0.5 ? 0.95 : 0.55) * h * projectionMatrix[1][1] / d + 3.0, 2.0, 150.0);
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
    let lamps = 0, cars = 0;
    for (const d of this.traffic.drivers) {
      const away = Math.hypot(d.x - eye.x, d.z - eye.z), set = this.sets[bodyOf(d)] ?? this.sets[0];
      this.pose(d, dt);
      const b = away < 42 + d.half * 1.5 && !set.near.full ? set.near : set.far;
      if (b.full) continue;
      const lit = d.mood === 'crashed' ? (d.since < 25 ? 1 : 0) : d.braking ? 2 : 1;
      const copy = b.add(this.m);
      if (b === set.near) set.cast.add(this.m);
      const paints = d.bus ? BUS_PAINTS : PAINTS;
      b.set(1, copy, ...paints[Math.floor(((d.dice * 997) % 1) * paints.length)].toArray());
      b.set(2, copy, 0, 0.4 + 0.6 * ((d.dice * 7919) % 1), lit);
      if (!lit || cars >= LAMPS) continue;
      const { x, y, z } = set.car.half, fx = -this.m.elements[8], fz = -this.m.elements[10];
      for (const [sx, end] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
        this.v.set(sx * x * 0.72, end > 0 ? y * 0.86 : y * 1.05, -end * (z - 0.02)).applyMatrix4(this.m);
        this.glarePos.set([this.v.x, this.v.y, this.v.z], lamps * 3);
        this.glareDir.set([fx * end, fz * end, end > 0 ? 1 : lit > 1 ? 3 : 2], lamps++ * 3);
      }
      // The shape is made for a car's nose.
      this.beams.setMatrixAt(cars++, this.m.multiply(this.shift.makeTranslation(0, 0, 2.2 - z)));
    }
    const g = this.glare.geometry;
    g.setDrawRange(0, lamps);
    g.attributes.position.needsUpdate = g.attributes.facing.needsUpdate = true;
    this.beams.count = cars;
    this.beams.visible = night > 0.05 && cars > 0;
    this.beams.instanceMatrix.needsUpdate = true;
    if (this.lean.size > 120) this.lean.clear();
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
