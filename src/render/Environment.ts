import * as THREE from 'three';
import { seaMaterial } from './materials/sea';
import type { Quality } from '../config/quality';
import type { System } from '../engine/Loop';
import { NIGHT_GLSL, type NightLights } from './NightLights';
import { SunShadows } from './SunShadows';
import { CLOUD_GLSL, SKIES, SKY_GLSL, skyUniforms, type Sky } from './atmosphere';

/** Seconds from one time of day to the next. */
const TURN = 5;

type Numeric = Exclude<keyof Sky, 'name'>;
const FIELDS: Numeric[] = ['sunHeight', 'sunBearing', 'sun', 'sunPower', 'horizon', 'zenith', 'town', 'photo', 'tint', 'clouds', 'night', 'exposure', 'haze', 'mist', 'snowfall', 'shade', 'light', 'colour', 'contrast'];

/** Sun, sky, reflections of the sky, falling snow and the open sea. */
export class Environment implements System {
  /** The sky as it is now, between two presets. */
  readonly now: Sky = structuredClone(SKIES[0]);
  private from: Sky = structuredClone(SKIES[0]);
  private to = 0;
  private mix = 1;
  private photos = false;
  private sun: THREE.DirectionalLight;
  readonly shadows: SunShadows;
  private hemi: THREE.HemisphereLight | null = null;
  private sky: THREE.Mesh;
  private dome: THREE.Mesh;
  private sea: THREE.Mesh;
  readonly flakes: THREE.Points;
  private fog: THREE.Fog | null = null;
  private focus = new THREE.Vector3();
  private ahead = new THREE.Vector3();
  private pmrem: THREE.PMREMGenerator;
  private small = new THREE.Scene();
  private floor: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private mirror: THREE.WebGLRenderTarget | null = null;
  private stale = 0;
  /** On low quality only these mirror the sky; the rest makes do with plain light. */
  private polished: THREE.MeshStandardMaterial[] = [];
  /** Where the car is, which way it goes (x, z) and how fast. */
  readonly car = { uCar: { value: new THREE.Vector3() }, uCarDir: { value: new THREE.Vector3(0, -1, 0) } };
  /** Light that hangs in the air: what flakes and snow dust are lit by. */
  readonly air = { value: new THREE.Color() };

  constructor(private scene: THREE.Scene, private camera: THREE.Camera, private quality: Quality, renderer: THREE.WebGLRenderer, private night: NightLights, noise: THREE.Texture, baseUrl: string) {
    if (!quality.post) {
      scene.fog = this.fog = new THREE.Fog(0xffffff, 60, quality.viewRadius);
      scene.add((this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1)));
    }
    this.shadows = new SunShadows(scene, quality.shadowSize, quality.shadows);
    this.sun = this.shadows.sun;

    const material = (disc: number) => new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { ...skyUniforms, uDisc: { value: disc } },
      vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww; }',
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

    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), seaMaterial(noise, night, !!quality.post));
    this.sea.position.y = -0.35;
    scene.add(this.sea);

    this.flakes = this.createSnow(quality.snowflakes);
    scene.add(this.flakes);
    this.apply();
    this.reflect();
    void this.loadPhotos(renderer, `${baseUrl}textures/`);
  }

  /** The drawn sky stands in until the photos are here, and for good if they never come. */
  private async loadPhotos(renderer: THREE.WebGLRenderer, url: string): Promise<void> {
    const loader = new THREE.TextureLoader();
    try {
      const [day, dusk] = await Promise.all(['sky_day.webp', 'sky_dusk.webp'].map((f) => loader.loadAsync(url + f)));
      for (const t of [day, dusk]) {
        t.wrapS = THREE.RepeatWrapping;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        renderer.initTexture(t);
      }
      skyUniforms.uSkyDay.value = day;
      skyUniforms.uSkyDusk.value = dusk;
      this.photos = true;
      this.apply();
      this.reflect();
    } catch (e) {
      console.warn('No sky photos', e);
    }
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
      if (Array.isArray(x) && Array.isArray(y)) (this.now as unknown as Record<string, number[]>)[f] = x.map((v, i) => v + (y[i] - v) * t);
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
    u.uSkyTint.value.set(...n.tint);
    const morning = (this.mix < 1 && this.from.photo[1] > 0 ? this.from : SKIES[this.to]).sunBearing < 180;
    const ready = this.photos ? 1 : 0;
    u.uPhoto.value.set(n.photo[0] * ready, n.photo[1] * ready, Math.atan2(u.uSunDir.value.x, -u.uSunDir.value.z), morning ? -1 : 1);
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
      uniforms: { uSkyTime: skyUniforms.uSkyTime, h: { value: 1 }, light: this.air, ...this.car, ...this.night.uniforms },
      vertexShader: `uniform float uSkyTime; uniform float h; uniform vec3 light; uniform vec3 uCar; uniform vec3 uCarDir; varying float fade; varying vec3 lit; ${NIGHT_GLSL}
        void main() {
          float t = uSkyTime;
          vec3 box = vec3(44.0, 22.0, 44.0);
          vec3 fall = vec3(0.9 * t + sin(t * 0.7 + position.z * 40.0) * 0.5, -1.5 * t * (0.8 + position.x * 0.4), 0.5 * t + cos(t * 0.9 + position.x * 30.0) * 0.4);
          vec3 p = mod(position * box + fall - cameraPosition, box) - box * 0.5;
          // The car parts the air: flakes go over and round it and roll in its wake.
          vec3 at = p + cameraPosition, rel = at - uCar.xyz; float along = dot(rel.xz, uCarDir.xy), across = dot(rel.xz, vec2(-uCarDir.y, uCarDir.x)), fast = min(uCarDir.z / 14.0, 1.6);
          float shell = exp(-dot(vec2(across, rel.y), vec2(across, rel.y)) * 0.28) * fast;
          float bow = shell * smoothstep(5.0, 1.5, along) * smoothstep(-3.5, 0.0, along), wake = shell * smoothstep(-1.0, -3.0, along) * smoothstep(-13.0, -3.0, along);
          at.y += bow * 0.9 + wake * 0.5 * sin(along * 1.7 + t * 7.0 + position.x * 9.0);
          at.xz += vec2(-uCarDir.y, uCarDir.x) * (sign(across) * bow * 0.9 + wake * 0.6 * cos(along * 1.9 + t * 6.0 + position.z * 9.0)) + uCarDir.xy * wake * 1.5;
          vec4 v = viewMatrix * vec4(at, 1.0);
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

  setFocus(p: THREE.Vector3, heading = 0, speed = 0): void {
    this.focus.copy(p);
    this.car.uCar.value.copy(p);
    this.car.uCarDir.value.set(Math.sin(heading), -Math.cos(heading), Math.abs(speed));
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
    this.shadows.update(this.focus, this.camera.getWorldDirection(this.ahead), skyUniforms.uSunDir.value);
    this.sea.position.x = this.camera.position.x;
    this.sea.position.z = this.camera.position.z;
  }

  dispose(): void {
    this.scene.remove(this.sky, this.sea, this.flakes);
    this.shadows.dispose(this.scene);
    this.mirror?.dispose();
    this.pmrem.dispose();
  }
}
