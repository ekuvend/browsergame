import * as THREE from 'three';
import { skyUniforms } from '../render/atmosphere';
import { NIGHT_GLSL, type NightLights } from '../render/NightLights';
import type { SunShadows } from '../render/SunShadows';
import type { Driver } from '../traffic/Traffic';
import type { Vehicle } from '../vehicle/Vehicle';
import { PUFF_GLSL, WIND } from './puff';

/** Sources that can throw snow in one frame. */
const SOURCES = 20;

const SIM = /* glsl */ `
  layout(location = 0) out vec4 outAt; layout(location = 1) out vec4 outGo;
  uniform sampler2D tAt; uniform sampler2D tGo; uniform float dt; uniform float now; uniform int side;
  /** place + scatter, speed + spread, first and last number + grain + life */
  uniform vec4 srcAt[${SOURCES}]; uniform vec4 srcGo[${SOURCES}]; uniform vec4 srcHow[${SOURCES}]; uniform int sources;
  uniform vec4 plane; uniform mat4 carInto; uniform mat4 carOut; uniform vec3 carGo; uniform vec3 carHalf; uniform vec3 carMid; uniform vec2 wind;
  vec3 h3(float n) { vec3 p = fract(vec3(n) * vec3(0.1031, 0.11369, 0.13787)); p += dot(p, p.yzx + 19.19); return fract(vec3((p.x + p.y) * p.z, (p.x + p.z) * p.y, (p.y + p.z) * p.x)); }
  vec3 swirl(vec3 p) {
    return vec3(sin(p.y * 2.3 + now * 1.7) + cos(p.z * 1.9 - now * 1.1), 0.6 * sin(p.z * 2.1 + now * 1.3) + 0.6 * cos(p.x * 2.4), sin(p.x * 2.0 - now * 1.5) + cos(p.y * 2.6 + now));
  }
  void main() {
    ivec2 cell = ivec2(gl_FragCoord.xy); float id = float(cell.y * side + cell.x);
    vec4 at = texelFetch(tAt, cell, 0), go = texelFetch(tGo, cell, 0);
    for (int i = 0; i < sources; i++) {
      if (id < srcHow[i].x || id >= srcHow[i].y) continue;
      vec3 a = h3(id + now * 91.7), b = h3(id * 1.7 + now * 37.1 + 5.0) - 0.5;
      // Born anywhere within this frame, or fast sources leave beads.
      at = vec4(srcAt[i].xyz + (a - 0.5) * vec3(1.0, 0.35, 1.0) * srcAt[i].w, 1e-4);
      go = vec4(srcGo[i].xyz * (0.55 + 0.6 * a.x) + b * vec3(1.0, 0.8, 1.0) * srcGo[i].w, 0.0);
      float grain = srcHow[i].z * (0.5 + a.y);
      // Life and grain share the last number.
      go.w = floor(srcHow[i].w * (0.6 + 0.8 * a.z) * 64.0) + clamp(grain, 0.0, 0.99);
      at.xyz += go.xyz * dt * a.y;
    }
    float life = floor(go.w) / 64.0, grain = fract(go.w);
    if (at.w <= 0.0 || at.w >= life) { outAt = vec4(0.0, -999.0, 0.0, 0.0); outGo = vec4(0.0); return; }

    // Air: wind, and behind the car a wake that drags along and rolls.
    vec3 local = (carInto * vec4(at.xyz, 1.0)).xyz - carMid; float speed = length(carGo);
    float back = local.z - carHalf.z * 0.55, wide = exp(-pow(abs(local.x) / (carHalf.x * 1.25 + max(back, 0.0) * 0.10), 4.0)) * exp(-max(local.y, 0.0) * 1.1);
    float wake = wide * smoothstep(-0.6, 0.5, back) * exp(-max(back, 0.0) * 0.17);
    vec3 air = vec3(wind.x, 0.0, wind.y) * 0.9 + carGo * wake * 0.72 + swirl(at.xyz * (1.0 + wake)) * (0.16 + 0.11 * speed * wake);
    air.y += speed * wake * 0.07;
    // Dust rides on the air; grit flies its own way.
    float drag = mix(5.5, 0.35, grain), heavy = mix(0.55, 9.81, grain);
    go.xyz = mix(go.xyz, air, 1.0 - exp(-drag * dt));
    go.y -= heavy * dt * (1.0 - exp(-max(at.w, 0.0) * 9.0));
    at.xyz += go.xyz * dt; at.w += dt;

    // The body of the car is in the way.
    local = (carInto * vec4(at.xyz, 1.0)).xyz - carMid; vec3 deep = carHalf - abs(local);
    if (min(deep.x, min(deep.y, deep.z)) > 0.0) {
      vec3 n = deep.y < deep.x && deep.y < deep.z ? vec3(0.0, sign(local.y), 0.0) : deep.x < deep.z ? vec3(sign(local.x), 0.0, 0.0) : vec3(0.0, 0.0, sign(local.z));
      at.xyz = (carOut * vec4(local + n * (min(deep.x, min(deep.y, deep.z)) + 0.01) + carMid, 1.0)).xyz;
      n = mat3(carOut) * n; vec3 rel = go.xyz - carGo; go.xyz = carGo + (rel - n * min(dot(rel, n), 0.0) * 1.15) * 0.8;
    }
    // Near the car the ground is a plane. What lands slides a little and is gone.
    float h = dot(vec4(at.xyz, 1.0), plane);
    if (h < 0.015 && distance(at.xyz, carOut[3].xyz) < 22.0) { at.xyz += plane.xyz * (0.015 - h); go.xyz *= vec3(0.86, 0.0, 0.86); at.w += dt * (1.0 + 5.0 * grain); }
    outAt = at; outGo = go;
  }`;

const VERT = (shaded: boolean) => /* glsl */ `
  precision highp sampler2D;
  uniform sampler2D tAt; uniform sampler2D tGo; uniform int side; uniform float h; uniform vec3 light; uniform vec3 uSunDir; uniform vec3 uSunCol;
  ${shaded ? 'uniform highp sampler2DShadow tNear; uniform mat4 uNearM; uniform float uShafts;' : ''}
  varying vec3 lit; varying float a; varying float soft; varying float seed; varying float aged; ${NIGHT_GLSL}
  void main() {
    ivec2 cell = ivec2(gl_VertexID % side, gl_VertexID / side); vec4 at = texelFetch(tAt, cell, 0), go = texelFetch(tGo, cell, 0);
    float life = floor(go.w) / 64.0, grain = fract(go.w); aged = at.w / max(life, 0.01); seed = fract(float(gl_VertexID) * 0.618);
    vec4 v = viewMatrix * vec4(at.xyz, 1.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0;
    if (at.w <= 0.0 || v.z > -0.25) return;
    gl_Position = projectionMatrix * v;
    // Dust spreads; grit stays a spark.
    float dust = 1.0 - smoothstep(0.12, 0.3, grain), size = mix(0.018 + 0.02 * seed, 0.16 + 1.15 * sqrt(aged) * (0.6 + 0.6 * seed), dust);
    float px = size * h * projectionMatrix[1][1] / -v.z;
    gl_PointSize = clamp(px, 1.5, 260.0);
    soft = dust;
    vec3 to = normalize(at.xyz - cameraPosition); float toward = max(dot(to, uSunDir), 0.0), sun = 1.0;
    ${shaded ? 'vec3 s = (uNearM * vec4(at.xyz, 1.0)).xyz; if (uShafts > 0.5 && max(abs(s.x - 0.5), abs(s.y - 0.5)) < 0.49) sun = texture(tNear, vec3(s.xy, s.z - 0.0004));' : ''}
    vec3 lamp = nightLight(at.xyz, vec3(0.0, 1.0, 0.0));
    lit = light + uSunCol * sun * (0.22 + 0.9 * pow(toward, 6.0)) + lamp / (1.0 + 0.5 * max(lamp.r, lamp.g));
    a = mix(0.85 * min(px / 1.5, 1.0) * (1.0 - aged * aged), 0.20 * (1.0 - aged) * (1.0 - aged) * min(at.w * 14.0, 1.0), dust) * smoothstep(0.3, 1.8, -v.z);
  }`;
const FRAG = /* glsl */ `
  varying vec3 lit; varying float a; varying float soft; varying float seed; varying float aged; ${PUFF_GLSL}
  void main() {
    vec2 u = gl_PointCoord * 2.0 - 1.0;
    gl_FragColor = vec4(lit, a * (soft > 0.5 ? puff(u, seed, aged) : smoothstep(1.0, 0.3, length(u))));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/**
 * Snow in the air, moved by the GPU. The CPU only says where snow comes loose
 * and how fast; thousands of grains then fly, ride the wake of the car, slide
 * over its body and settle, two textures a frame.
 */
export class Powder {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private sim: THREE.ShaderMaterial;
  private targets: THREE.WebGLRenderTarget[];
  private stage = new THREE.Scene();
  private lens = new THREE.Camera();
  private next = 0;
  private used = 0;
  private debt: number[] = [];
  private turn = 0;
  private alive = 0;
  private box = { half: new THREE.Vector3(), mid: new THREE.Vector3() };
  private one = new THREE.Vector3(1, 1, 1);
  private place = new THREE.Vector3();

  constructor(private vehicle: Vehicle, private side: number, air: THREE.IUniform, night: NightLights, private shadows: SunShadows) {
    const s = vehicle.spec, v4 = () => Array.from({ length: SOURCES }, () => new THREE.Vector4());
    this.targets = [0, 1].map(() => new THREE.WebGLRenderTarget(side, side, { count: 2, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }));
    this.box.half.set(s.body.width / 2, 0.42, s.body.length / 2);
    this.box.mid.set(0, 0.66 - s.comHeight, (s.axleRear - s.axleFront) / 2);
    this.sim = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, vertexShader: 'void main() { gl_Position = vec4(position, 1.0); }', fragmentShader: `precision highp sampler2D; ${SIM}`,
      uniforms: {
        tAt: { value: null }, tGo: { value: null }, dt: { value: 0 }, now: { value: 0 }, side: { value: side }, srcAt: { value: v4() }, srcGo: { value: v4() }, srcHow: { value: v4() }, sources: { value: 0 },
        plane: { value: new THREE.Vector4(0, 1, 0, 0) }, carInto: { value: new THREE.Matrix4() }, carOut: { value: new THREE.Matrix4() }, carGo: { value: new THREE.Vector3() },
        carHalf: { value: this.box.half }, carMid: { value: this.box.mid }, wind: { value: new THREE.Vector2(WIND.x, WIND.z) },
      },
    });
    const screen = new THREE.Mesh(new THREE.BufferGeometry(), this.sim);
    screen.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    screen.frustumCulled = false;
    this.stage.add(screen);

    const g = new THREE.BufferGeometry(), shaded = !!shadows.softly;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(side * side * 3), 3));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, vertexShader: VERT(shaded), fragmentShader: FRAG,
      uniforms: {
        tAt: { value: null }, tGo: { value: null }, side: { value: side }, h: { value: 1 }, light: air, uSunDir: skyUniforms.uSunDir, uSunCol: skyUniforms.uSunCol,
        tNear: { value: null }, uNearM: { value: new THREE.Matrix4() }, uShafts: { value: 0 }, ...night.uniforms,
      },
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
    this.points.visible = false;
  }

  /** `rate` per second from one source. `grain` 0 dust .. 1 grit. */
  private source(key: number, dt: number, rate: number, x: number, y: number, z: number, scatter: number, vx: number, vy: number, vz: number, spread: number, grain: number, life: number): void {
    const due = (this.debt[key] ?? Math.random()) + Math.min(rate * dt, 400), n = Math.floor(due), u = this.sim.uniforms, all = this.side * this.side;
    this.debt[key] = due - n;
    if (!n || this.used >= SOURCES) return;
    if (this.next + n > all) this.next = 0;
    const i = this.used++;
    u.srcAt.value[i].set(x, y, z, scatter);
    u.srcGo.value[i].set(vx, vy, vz, spread);
    u.srcHow.value[i].set(this.next, this.next + n, grain, life);
    this.next += n;
    this.alive = Math.max(this.alive, life * 1.5);
  }

  /** One cloud at once: `count` grains. */
  puff(at: THREE.Vector3, go: THREE.Vector3, count: number): void {
    this.source(30, 1, count * Math.min(1.6, this.side / 128), at.x, at.y + 0.08, at.z, 0.6, go.x * 0.5, 0.5, go.z * 0.5, 2.2, 0.05, 1.3);
  }

  /** Where snow comes loose now. `roof`: m3 per second the wind takes off the car. */
  update(dt: number, drivers: Iterable<Driver>, snowfall: number, roof = 0): void {
    if (dt <= 0) return;
    const v = this.vehicle, lv = v.body.linvel(), fx = Math.sin(v.heading), fz = -Math.cos(v.heading), scale = Math.min(1.6, this.side / 128);
    v.wheels.forEach((w, i) => {
      if (!w.grounded) return;
      const soft = w.surface.spray, slip = Math.min(Math.max(w.slipSpeed - 1.2, 0) / 8, 1), roll = w.surface.name === 'loose snow' ? Math.min(Math.abs(v.speed) / 16, 1) * 0.45 : Math.min(Math.abs(v.speed) / 30, 1) * 0.10;
      const power = soft * Math.max(slip, roll);
      if (power < 0.01) return;
      const throw_ = -Math.sign(w.spin * v.spec.wheel.radius - v.speed) * Math.min(Math.abs(w.spin * v.spec.wheel.radius - v.speed), 13) * 0.34, c = w.contact;
      this.source(i, dt, power * 700 * scale, c.x, c.y + 0.10, c.z, 0.26, lv.x * 0.45 + fx * throw_, 0.5 + 1.5 * power, lv.z * 0.45 + fz * throw_, 2.4 + 2.2 * slip, 0.04, 1.0);
      this.source(i + 4, dt, soft * slip * 620 * scale, c.x, c.y + 0.10, c.z, 0.22, lv.x * 0.6 + fx * throw_ * 1.8, 1.2 + 2.2 * slip, lv.z * 0.6 + fz * throw_ * 1.8, 3.6, 0.75, 1.3);
    });
    const push = v.snow?.shoved ?? 0;
    if (v.snow && push > 0.02) {
      // The nose ploughs: a bow wave to both sides and a plume over the bonnet.
      const a = v.snow.shovedAt, fast = Math.min(Math.abs(v.speed) / 12, 1.4);
      for (const s of [-1, 1]) {
        this.source(8 + s, dt, push * 900 * scale, a.x - fz * s * 0.5, a.y + 0.25, a.z + fx * s * 0.5, 0.9, lv.x * 0.75 - fz * s * 2.2 * fast, 1.2 + 2.6 * fast, lv.z * 0.75 + fx * s * 2.2 * fast, 2.6, 0.05, 1.5);
        this.source(11 + s, dt, push * 800 * scale, a.x - fz * s * 0.5, a.y + 0.3, a.z + fx * s * 0.5, 1.0, lv.x * 0.9 - fz * s * 3 * fast, 1.5 + 3.4 * fast, lv.z * 0.9 + fx * s * 3 * fast, 3.2, 0.7, 1.7);
      }
    }
    // Snow on the roof blows off as the car gets faster.
    if (roof > 1e-6) {
      const p = v.position, top = 1.40 - v.spec.comHeight, back = 0.7;
      this.source(13, dt, Math.min(roof * 2.2e5, 420) * scale, p.x - fx * back, p.y + top, p.z - fz * back, 1.1, lv.x * 0.7, 0.5, lv.z * 0.7, 1.2, 0.03, 0.9);
    }
    // Ground drift: a little powder creeps over the road with the wind.
    const r = () => Math.random() - 0.5, p = v.position, ahead = 7 + Math.abs(v.speed) * 0.6;
    this.source(14, dt, 26 * snowfall * scale, p.x + fx * ahead + r() * 30, p.y - v.spec.comHeight + 0.08, p.z + fz * ahead + r() * 30, 3.5, WIND.x * 2, 0.15, WIND.z * 2, 0.5, 0.02, 2.4);
    let k = 15;
    for (const d of drivers) {
      if (d.speed < 4 || Math.abs(d.x - p.x) > 65 || Math.abs(d.z - p.z) > 65) continue;
      if (k > 19) break;
      const s = Math.sin(d.yaw), c = -Math.cos(d.yaw);
      this.source(k++, dt, d.speed * 7 * scale, d.x - s * d.half, d.y + 0.14, d.z - c * d.half, 1.5, s * d.speed * 0.5, 0.5, c * d.speed * 0.5, 1.5, 0.04, 1.2);
    }
  }

  /** Moves all grains. `plane` is the ground under the car. */
  step(renderer: THREE.WebGLRenderer, dt: number, plane: THREE.Vector4): void {
    const u = this.sim.uniforms, m = this.points.material.uniforms, v = this.vehicle;
    this.points.visible = this.alive > 0 && renderer.extensions.has('EXT_color_buffer_float');
    if (dt <= 0 || !this.points.visible) {
      if (dt > 0) this.used = 0;
      return;
    }
    this.alive -= dt;
    const from = this.targets[this.turn], to = this.targets[(this.turn ^= 1)], lv = v.body.linvel(), p = v.position;
    u.tAt.value = from.textures[0];
    u.tGo.value = from.textures[1];
    u.dt.value = Math.min(dt, 0.05);
    u.now.value = (u.now.value + dt) % 600;
    u.sources.value = this.used;
    u.plane.value.copy(plane);
    u.carOut.value.compose(this.place.set(p.x, p.y, p.z), v.rotation, this.one);
    u.carInto.value.copy(u.carOut.value).invert();
    u.carGo.value.set(lv.x, lv.y, lv.z);
    renderer.setRenderTarget(to);
    renderer.render(this.stage, this.lens);
    renderer.setRenderTarget(null);
    this.used = 0;
    m.tAt.value = to.textures[0];
    m.tGo.value = to.textures[1];
    m.h.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y / 2;
    const maps = this.shadows.maps;
    m.uShafts.value = maps ? 1 : 0;
    if (maps) {
      m.tNear.value = maps.near;
      m.uNearM.value.copy(maps.nearMatrix);
    }
  }
}
