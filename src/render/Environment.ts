import * as THREE from 'three';
import type { Quality } from '../config/quality';
import type { System } from '../engine/Loop';

const HORIZON = new THREE.Color(0xc3cad6);
const ZENITH = new THREE.Color(0x6f8db4);
const SUN = new THREE.Color(0xffd2a0);
const SHADOW_HALF = 130;

/** Late winter afternoon: low sun, haze, falling snow, open sea. */
export class Environment implements System {
  private sun = new THREE.DirectionalLight(SUN, 3.1);
  private sunDir: THREE.Vector3;
  private sky: THREE.Mesh;
  private sea: THREE.Mesh;
  private flakes: THREE.Points;
  private time = { value: 0 };
  private fog: THREE.Fog;
  private focus = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private camera: THREE.Camera, private quality: Quality) {
    // Tallinn, short winter day: sun low in the south-west.
    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 17), THREE.MathUtils.degToRad(-38));
    scene.fog = this.fog = new THREE.Fog(HORIZON, 60, quality.viewRadius);
    scene.background = HORIZON;
    scene.add(new THREE.HemisphereLight(0xbfd2f0, 0x8f97a5, 1.75));

    const s = this.sun;
    s.castShadow = true;
    s.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    Object.assign(s.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 10, far: 700 });
    s.shadow.bias = -0.0012;
    s.shadow.normalBias = 0.2;
    scene.add(s, s.target);

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { a: { value: HORIZON }, b: { value: ZENITH }, sun: { value: this.sunDir }, c: { value: SUN } },
      vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); }',
      fragmentShader: `varying vec3 d; uniform vec3 a; uniform vec3 b; uniform vec3 c; uniform vec3 sun;
        void main() {
          vec3 n = normalize(d);
          vec3 col = mix(a, b, pow(clamp(n.y * 1.5, 0.0, 1.0), 0.7));
          float g = max(dot(n, sun), 0.0);
          col += c * (0.22 * pow(g, 6.0) + 0.9 * pow(g, 350.0)) * smoothstep(-0.02, 0.12, n.y);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x33434f, roughness: 0.3, metalness: 0.1 }));
    this.sea.position.y = -0.35;
    scene.add(this.sea);

    this.flakes = this.createSnow(quality.snowflakes);
    scene.add(this.flakes);
  }

  /** Points wrap in a box around the camera; all motion is on the GPU. */
  private createSnow(count: number): THREE.Points {
    const g = new THREE.BufferGeometry(), p = new Float32Array(count * 3);
    for (let i = 0; i < p.length; i++) p[i] = Math.random();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { t: this.time, h: { value: 1 } },
      vertexShader: `uniform float t; uniform float h; varying float fade;
        void main() {
          vec3 box = vec3(44.0, 22.0, 44.0);
          vec3 fall = vec3(0.9 * t + sin(t * 0.7 + position.z * 40.0) * 0.5, -1.7 * t * (0.8 + position.x * 0.4), 0.5 * t);
          vec3 p = mod(position * box + fall - cameraPosition, box) - box * 0.5;
          vec4 v = viewMatrix * vec4(p + cameraPosition, 1.0);
          gl_Position = projectionMatrix * v;
          float size = 0.026 * h * projectionMatrix[1][1] / max(-v.z, 0.3);
          gl_PointSize = clamp(size, 1.0, 9.0);
          fade = min(size, 1.0) * smoothstep(22.0, 12.0, -v.z) * smoothstep(0.6, 2.0, -v.z);
        }`,
      fragmentShader: `varying float fade;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(vec3(0.95, 0.97, 1.0), fade * 0.7 * smoothstep(0.5, 0.2, d));
        }`,
    });
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    points.onBeforeRender = (r) => (m.uniforms.h.value = r.domElement.height / 2);
    return points;
  }

  setFocus(p: THREE.Vector3): void {
    this.focus.copy(p);
  }

  setViewRadius(r: number): void {
    this.fog.far = r;
    this.fog.near = r * 0.12;
  }

  update(dt: number): void {
    this.time.value += dt;
    // Move the shadow box in whole texels, or shadow edges crawl.
    const step = (SHADOW_HALF * 2) / this.quality.shadowSize * 8;
    const snap = (v: number) => Math.round(v / step) * step;
    this.sun.target.position.set(snap(this.focus.x), snap(this.focus.y), snap(this.focus.z));
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 350);
    this.sea.position.x = this.camera.position.x;
    this.sea.position.z = this.camera.position.z;
  }

  dispose(): void {
    this.scene.remove(this.sky, this.sea, this.flakes, this.sun);
  }
}
