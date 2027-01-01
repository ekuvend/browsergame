import * as THREE from 'three';
import type { VehicleSpec } from '../vehicle/VehicleSpec';
import { SKY_GLSL, skyUniforms } from './atmosphere';
import { allow, REAR } from './Sight';

export interface MirrorOptions { width: number; samples: number; /** Draw it anew every so many frames. */ every: number; far: number }

/** Half the opening of the camera that looks back, rad. */
const HALF = THREE.MathUtils.degToRad(50), ASPECT = 4.4;
/** Where the driver has aimed each glass: left, right, inside (car frame, +z is back). */
const AIM = [[-0.13, -0.03, 1], [0.21, -0.045, 1], [0, -0.022, 1]];

/**
 * The three mirrors of the driver's place. One wide picture is taken to the
 * rear; every mirror then looks up its own part of it by true reflection, so
 * the view shifts as the head moves. The flank of the own car and the frame of
 * the rear window are worked out in the shader.
 */
export class RearView {
  readonly group = new THREE.Group();
  haze = 0.6;
  private camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(HALF) / ASPECT)), ASPECT, 0.3, 200);
  private target: THREE.WebGLRenderTarget;
  private frame = 0;
  private due = false;
  private u: Record<string, THREE.IUniform>;
  private turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

  constructor(private spec: VehicleSpec, private eye: THREE.Vector3, trim: THREE.Material, fogged: boolean, private options: MirrorOptions) {
    const w = options.width, h = Math.round(w / ASPECT);
    this.target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: options.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.camera.far = options.far;
    this.camera.updateProjectionMatrix();
    allow(this.camera, REAR);
    this.u = {
      ...skyUniforms, tRear: { value: this.target.texture }, tDepth: { value: this.target.depthTexture },
      uEye: { value: new THREE.Vector3() }, uCar: { value: new THREE.Matrix3() }, uRear: { value: new THREE.Matrix4() },
      uRange: { value: new THREE.Vector2(this.camera.near, this.camera.far) }, uHaze: { value: 0 }, uPaint: { value: new THREE.Color(spec.paint) }, uDust: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.u, defines: fogged ? { AIR: 1 } : {},
      vertexShader: `attribute vec3 aim; attribute vec3 kind; varying vec3 p; varying vec3 n; varying vec3 k;
        void main() { p = position; n = aim; k = kind; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec3 p; varying vec3 n; varying vec3 k;
        uniform sampler2D tRear; uniform sampler2D tDepth; uniform vec3 uEye; uniform mat3 uCar; uniform mat4 uRear; uniform vec2 uRange; uniform float uHaze; uniform vec3 uPaint; uniform float uDust;
        ${SKY_GLSL}
        void main() {
          vec3 r = reflect(normalize(p - uEye), normalize(n)), d = uCar * r;
          vec4 c = uRear * vec4(d, 0.0); vec2 at = clamp(c.xy / max(c.w, 1e-3) * 0.5 + 0.5, 0.002, 0.998);
          vec3 seen = texture2D(tRear, at).rgb;
          #ifdef AIR
            float z = texture2D(tDepth, at).r * 2.0 - 1.0, away = 2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - z * (uRange.y - uRange.x));
            float air = max(1.0 - exp(-away * uHaze * 0.0011), smoothstep(uRange.y * 0.6, uRange.y * 0.96, away));
            seen = mix(seen, airColor(normalize(vec3(d.x, max(d.y, 0.004), d.z))), air);
          #endif
          vec3 shade = (mix(uHorizon, uZenith, 0.4) + uTown) * 0.5;
          if (k.z > 0.5) {
            // Inside: only the rear window shows the street.
            vec3 q = p + r * ((1.34 - p.z) / max(r.z, 0.05));
            float open = smoothstep(0.56, 0.545, abs(q.x) + (q.y - 1.13) * 0.36) * smoothstep(1.005, 1.015, q.y) * smoothstep(1.268, 1.258, q.y);
            vec3 seat = p + r * ((0.62 - p.z) / max(r.z, 0.05));
            open *= smoothstep(0.0, 0.012, length(max(abs(vec2(abs(seat.x) - 0.36, seat.y - 1.0)) - vec2(0.09, 0.09), 0.0)) - 0.03);
            seen = mix(shade * 0.10, seen * 0.86, open);
          } else {
            // Outside: the flank of the own car closes the inner edge.
            float s = sign(p.x), t = (0.842 - abs(p.x)) / min(s * r.x, -1e-4); vec3 q = p + r * t;
            float own = step(0.0, t) * smoothstep(2.25, 2.15, q.z) * smoothstep(0.93, 0.90, q.y);
            seen = mix(seen, uPaint * shade * (1.1 + 1.2 * smoothstep(0.55, 0.9, q.y)) + shade * 0.10 * smoothstep(0.82, 0.90, q.y), own);
          }
          // Salt in the lower corners, a soft dark rim.
          float edge = max(abs(k.x), abs(k.y)), salt = smoothstep(0.55, 1.5, length(vec2(k.x, k.y - 0.35))) * uDust * (1.0 - k.z);
          seen = mix(seen * 0.92, shade * 0.9, salt * 0.55) * mix(1.0, 0.25, smoothstep(0.94, 1.0, edge));
          gl_FragColor = vec4(seen, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    spec.mirrors.forEach(({ at, half }, i) => {
      const c = new THREE.Vector3(...at), into = c.clone().sub(eye).normalize(), back = new THREE.Vector3(...AIM[i]).normalize();
      const n = back.sub(into).normalize(), inside = i === 2, g = new THREE.PlaneGeometry(half[0] * 2, half[1] * 2, 12, 6), p = g.getAttribute('position');
      const face = inside ? n : new THREE.Vector3(0, 0, 1), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), face);
      const aim = new Float32Array(p.count * 3), kind = new Float32Array(p.count * 3), v = new THREE.Vector3();
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k), y = p.getY(k), bend = inside ? 0 : 1 / 1.6;
        // Outer mirrors are slightly domed and so show more.
        aim.set([n.x + x * bend, n.y + y * bend, n.z], k * 3);
        kind.set([x / half[0], y / half[1], +inside], k * 3);
        v.set(x, y, 0).applyQuaternion(q).add(c);
        p.setXYZ(k, v.x, v.y, v.z);
      }
      g.setAttribute('aim', new THREE.BufferAttribute(aim, 3));
      g.setAttribute('kind', new THREE.BufferAttribute(kind, 3));
      this.group.add(new THREE.Mesh(g, material));
      if (!inside) return;
      const shape = new THREE.Shape(), [w2, h2] = [half[0] + 0.008, half[1] + 0.008], r = 0.016;
      shape.moveTo(-w2 + r, -h2).lineTo(w2 - r, -h2).quadraticCurveTo(w2, -h2, w2, -h2 + r).lineTo(w2, h2 - r).quadraticCurveTo(w2, h2, w2 - r, h2).lineTo(-w2 + r, h2).quadraticCurveTo(-w2, h2, -w2, h2 - r).lineTo(-w2, -h2 + r).quadraticCurveTo(-w2, -h2, -w2 + r, -h2);
      const body = new THREE.ExtrudeGeometry(shape, { depth: 0.018, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2, curveSegments: 4 });
      const stem = new THREE.BoxGeometry(0.022, 0.07, 0.02).translate(0, 0.055, 0).toNonIndexed();
      for (const part of [body.translate(0, 0, -0.026).applyQuaternion(q).translate(c.x, c.y, c.z), stem.translate(c.x, c.y, c.z - 0.03)]) {
        part.setAttribute('color', new THREE.BufferAttribute(new Float32Array(part.getAttribute('position').count * 3).fill(1), 3));
        this.group.add(new THREE.Mesh(part, trim));
      }
    });
  }

  /** Aims the camera to the rear. Returns it if a new picture is due this frame. */
  aim(car: THREE.Object3D): THREE.PerspectiveCamera | null {
    this.due = this.frame++ % this.options.every === 0;
    if (!this.due) return null;
    const c = this.camera;
    c.position.set(0, this.eye.y - this.spec.comHeight + 0.05, 0.3).applyQuaternion(car.quaternion).add(car.position);
    c.quaternion.copy(car.quaternion).multiply(this.turn);
    c.updateMatrixWorld();
    return c;
  }

  /** After `aim`. `car` = the body as drawn, which must not be in the picture; `dust` 0..1. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, view: THREE.Camera, car: THREE.Object3D, dust: number): void {
    const u = this.u;
    car.updateWorldMatrix(true, false);
    u.uCar.value.setFromMatrix4(car.matrixWorld);
    u.uHaze.value = this.haze;
    u.uDust.value = dust;
    // The head in the car's own frame.
    u.uEye.value.copy(view.position);
    this.group.updateWorldMatrix(true, false);
    this.group.worldToLocal(u.uEye.value);
    if (!this.due) return;
    const c = this.camera;
    u.uRear.value.copy(c.matrixWorldInverse).setPosition(0, 0, 0).premultiply(c.projectionMatrix);
    const auto = renderer.shadowMap.autoUpdate, seen = car.visible;
    renderer.shadowMap.autoUpdate = false;
    car.visible = false;
    renderer.setRenderTarget(this.target);
    renderer.render(scene, c);
    renderer.setRenderTarget(null);
    car.visible = seen;
    renderer.shadowMap.autoUpdate = auto;
  }
}
