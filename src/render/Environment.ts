import * as THREE from 'three';
import type { Quality } from '../config/quality';
import type { System } from '../engine/Loop';
import { NIGHT_GLSL, type NightLights } from './NightLights';
import { CLOUD_GLSL, SKIES, SKY_GLSL, skyUniforms, type Sky } from './atmosphere';

const SHADOW_HALF = 120;
/** Seconds from one time of day to the next. */
const TURN = 5;

type Numeric = Exclude<keyof Sky, 'name'>;
const FIELDS: Numeric[] = ['sunHeight', 'sunBearing', 'sun', 'sunPower', 'horizon', 'zenith', 'town', 'clouds', 'night', 'exposure', 'haze', 'snowfall'];

/** Sun, sky, reflections of the sky, falling snow and the open sea. */
export class Environment implements System {
  /** The sky as it is now, between two presets. */
  readonly now: Sky = structuredClone(SKIES[0]);
  private from: Sky = structuredClone(SKIES[0]);
  private to = 0;
  private mix = 1;
  private sun = new THREE.DirectionalLight(0xffffff, 1);
  private hemi: THREE.HemisphereLight | null = null;
  private sky: THREE.Mesh;
  private dome: THREE.Mesh;
  private sea: THREE.Mesh;
  private flakes: THREE.Points;
  private fog: THREE.Fog | null = null;
  private focus = new THREE.Vector3();
  private pmrem: THREE.PMREMGenerator;
  private small = new THREE.Scene();
  private floor: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private mirror: THREE.WebGLRenderTarget | null = null;
  private stale = 0;
  /** On low quality only these mirror the sky; the rest makes do with plain light. */
  private polished: THREE.MeshStandardMaterial[] = [];
  /** Light that hangs in the air: what flakes and snow dust are lit by. */
  readonly air = { value: new THREE.Color() };

  constructor(private scene: THREE.Scene, private camera: THREE.Camera, private quality: Quality, renderer: THREE.WebGLRenderer, private night: NightLights) {
    if (!quality.post) {
      scene.fog = this.fog = new THREE.Fog(0xffffff, 60, quality.viewRadius);
      scene.add((this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1)));
    }
    const s = this.sun;
    s.castShadow = true;
    s.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    Object.assign(s.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 10, far: 700 });
    s.shadow.bias = -0.0008;
    s.shadow.normalBias = 0.12;
    scene.add(s, s.target);

    const material = (disc: number) => new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { ...skyUniforms, uDisc: { value: disc } },
      vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); }',
      fragmentShader: `varying vec3 d; uniform float uDisc; ${SKY_GLSL} ${CLOUD_GLSL}
        void main() {
          gl_FragColor = vec4(fullSky(normalize(d), uDisc), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const ball = new THREE.SphereGeometry(1, 32, 24);
    this.sky = new THREE.Mesh(ball, material(1));
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // A small copy of the outdoors: what polished things mirror and shade is lit by.
    this.dome = new THREE.Mesh(ball, material(0));
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2).translate(0, -1.2, 0), new THREE.MeshBasicMaterial({ toneMapped: false }));
    this.small.add(this.dome, this.floor);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x17242c, roughness: 0.16, metalness: 0 }));
    this.sea.position.y = -0.35;
    scene.add(this.sea);

    this.flakes = this.createSnow(quality.snowflakes);
    scene.add(this.flakes);
    this.apply();
    this.reflect();
  }

  get name(): string {
    return SKIES[this.to].name;
  }

  /** Next time of day. Returns its name. */
  next(): string {
    this.setTime((this.to + 1) % SKIES.length);
    return this.name;
  }

  /** Low quality: materials that need the sky map. */
  polish(materials: THREE.MeshStandardMaterial[]): void {
    if (this.quality.post) return;
    this.polished = materials;
    for (const m of materials) m.envMap = this.mirror!.texture;
  }

  setTime(i: number, atOnce = false): void {
    this.from = structuredClone(this.now);
    this.to = i;
    this.mix = atOnce ? 1 : 0;
    if (!atOnce) return;
    this.blend(1);
    this.apply();
    this.reflect();
  }

  private blend(k: number): void {
    const a = this.from, b = SKIES[this.to], t = k * k * (3 - 2 * k);
    for (const f of FIELDS) {
      const x = a[f], y = b[f];
      if (Array.isArray(x) && Array.isArray(y)) (this.now[f] as number[]) = x.map((v, i) => v + (y[i] - v) * t);
      else (this.now[f] as number) = (x as number) + ((y as number) - (x as number)) * t;
    }
  }

  private apply(): void {
    const n = this.now, u = skyUniforms;
    u.uSunDir.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - n.sunHeight), THREE.MathUtils.degToRad(180 - n.sunBearing));
    u.uSunCol.value.set(...n.sun).multiplyScalar(n.sunPower * 0.5);
    u.uHorizon.value.set(...n.horizon);
    u.uZenith.value.set(...n.zenith);
    u.uTown.value.set(...n.town);
    u.uClouds.value = n.clouds;
    u.uNight.value = n.night;
    this.sun.color.setRGB(...n.sun);
    this.sun.intensity = n.sunPower;
    this.air.value.setRGB(...n.horizon).multiplyScalar(1.35).addScalar(0.05 * n.night);
    const m = this.flakes.geometry;
    m.setDrawRange(0, Math.round(this.quality.snowflakes * n.snowfall));
    const mean = n.horizon.map((h, i) => h * 0.6 + n.zenith[i] * 0.4 + n.town[i] * 0.5);
    // Snow throws the light of the sky and the low sun back up.
    this.floor.material.color.setRGB(...(mean.map((v, i) => v * 0.62 + n.sun[i] * n.sunPower * 0.045) as [number, number, number]));
    if (this.hemi) {
      this.hemi.color.setRGB(...(mean as [number, number, number])).multiplyScalar(2.5);
      this.hemi.groundColor.setRGB(...(mean as [number, number, number])).multiplyScalar(1.7);
    }
    this.fog?.color.setRGB(...(n.horizon.map((h, i) => h + n.town[i]) as [number, number, number]));
  }

  /** Bakes the sky into the map that lights and mirrors. */
  private reflect(): void {
    const old = this.mirror;
    this.mirror = this.pmrem.fromScene(this.small, 0.01, 0.1, 100);
    if (this.quality.post) this.scene.environment = this.mirror.texture;
    else for (const m of this.polished) m.envMap = this.mirror.texture;
    old?.dispose();
    this.stale = 0;
  }

  /** Points wrap in a box around the camera; all motion is on the GPU. */
  private createSnow(count: number): THREE.Points {
    const g = new THREE.BufferGeometry(), p = new Float32Array(count * 3);
    for (let i = 0; i < p.length; i++) p[i] = Math.random();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uSkyTime: skyUniforms.uSkyTime, h: { value: 1 }, light: this.air, ...this.night.uniforms },
      vertexShader: `uniform float uSkyTime; uniform float h; uniform vec3 light; varying float fade; varying vec3 lit; ${NIGHT_GLSL}
        void main() {
          float t = uSkyTime;
          vec3 box = vec3(44.0, 22.0, 44.0);
          vec3 fall = vec3(0.9 * t + sin(t * 0.7 + position.z * 40.0) * 0.5, -1.5 * t * (0.8 + position.x * 0.4), 0.5 * t + cos(t * 0.9 + position.x * 30.0) * 0.4);
          vec3 p = mod(position * box + fall - cameraPosition, box) - box * 0.5;
          vec4 v = viewMatrix * vec4(p + cameraPosition, 1.0);
          gl_Position = projectionMatrix * v;
          float size = (0.012 + 0.016 * fract(position.x * 91.0)) * h * projectionMatrix[1][1] / max(-v.z, 0.3);
          gl_PointSize = clamp(size, 1.0, 9.0);
          lit = light + nightLight(p + cameraPosition, vec3(0.0, 1.0, 0.0)) * 0.9;
          fade = min(size, 1.0) * smoothstep(22.0, 12.0, -v.z) * smoothstep(0.6, 2.0, -v.z);
        }`,
      fragmentShader: `varying float fade; varying vec3 lit;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(lit, fade * 0.7 * smoothstep(0.5, 0.2, d));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    points.renderOrder = 8;
    points.onBeforeRender = (r) => (m.uniforms.h.value = r.domElement.height / 2);
    return points;
  }

  setFocus(p: THREE.Vector3): void {
    this.focus.copy(p);
  }

  setViewRadius(r: number): void {
    if (!this.fog) return;
    this.fog.far = r;
    this.fog.near = r * 0.12;
  }

  update(dt: number): void {
    skyUniforms.uSkyTime.value += dt;
    if (this.mix < 1) {
      this.mix = Math.min(1, this.mix + dt / TURN);
      this.blend(this.mix);
      this.apply();
      this.stale += dt;
      if (this.stale > 0.4 || this.mix === 1) this.reflect();
    }
    // Move the shadow box in whole texels, or shadow edges crawl.
    const step = (SHADOW_HALF * 2) / this.quality.shadowSize * 8;
    const snap = (v: number) => Math.round(v / step) * step;
    this.sun.target.position.set(snap(this.focus.x), snap(this.focus.y), snap(this.focus.z));
    this.sun.position.copy(this.sun.target.position).addScaledVector(skyUniforms.uSunDir.value, 350);
    this.sea.position.x = this.camera.position.x;
    this.sea.position.z = this.camera.position.z;
  }

  dispose(): void {
    this.scene.remove(this.sky, this.sea, this.flakes, this.sun);
    this.mirror?.dispose();
    this.pmrem.dispose();
  }
}
