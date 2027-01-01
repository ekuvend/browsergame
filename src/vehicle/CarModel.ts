import * as THREE from 'three';
import type { NightLights } from '../render/NightLights';
import { NOISE_GLSL, type Wear } from './Wear';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Numbers a painted car needs beyond its shape. */
export interface Dress {
  paint: number;
  /** 0 clean .. 1 a winter without a wash. */
  dirt: number;
  snow: boolean;
  /** Half track and half wheelbase, m. */
  track: number;
  base: number;
  hub: number;
  /** Colour of the seats and the door panels. */
  leather?: number;
  steering?: number;
}

export interface Coat {
  /** Road dirt, 0..1. */
  dirt: number;
  night?: NightLights;
  /** Moulded lamp plastic. */
  prisms?: boolean;
  wear?: Wear;
  /** Undisturbed snow lies on level panels (for models without modelled snow). */
  cover?: boolean;
  /** This part belongs to a wheel; snow sits in its tread. Index into Wear.tyres. */
  wheel?: number;
  radius?: number;
}

/** Road salt and slush: thick on the sills and behind the wheels, a veil above.
 *  On top of that the snow the car collected on the way. */
export function grime(m: THREE.MeshStandardMaterial, { dirt, night, prisms = false, wear, cover = false, wheel, radius = 0.314 }: Coat): void {
  const wheeled = wheel !== undefined && !!wear;
  m.onBeforeCompile = (s) => {
    if (!dirt && !wheeled) return night?.patch(s);
    s.uniforms.dirt = { value: dirt };
    if (cover) s.uniforms.uHeat = wear?.heat ?? { value: 0 };
    s.uniforms.uWear = wear?.body ?? { value: new THREE.Vector4() };
    if (wheeled) s.uniforms.uPacked = wear.tyres[wheel];
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCar; varying vec3 vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCar = position; vFace = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCar; varying vec3 vFace; uniform float dirt; uniform vec4 uWear; ${wheeled ? 'uniform float uPacked;' : ''}${cover ? 'uniform float uHeat;' : ''}${NOISE_GLSL}`)
      .replace('#include <roughnessmap_fragment>', wheeled ? `#include <roughnessmap_fragment>
        float r_ = length(vCar.yz) / ${radius.toFixed(3)}, ang = atan(vCar.y, vCar.z);
        vec3 roll_ = vec3(vCar.x * 26.0, vCar.yz * 26.0);
        float gA = gn(roll_), gB = gn(roll_ * 4.3), tread = smoothstep(0.93, 0.985, r_), wall = smoothstep(0.62, 0.74, r_) * (1.0 - tread);
        float well = smoothstep(0.66, 0.5, r_) * smoothstep(0.2, 0.45, r_) + smoothstep(0.02, 0.10, 0.09 - abs(vCar.x)) * 0.35;
        // Tread blocks: the grooves fill first.
        float block = step(0.32, fract(ang * 12.0 + sign(vCar.x) * vCar.x * 14.0)) * step(0.25, fract(vCar.x * 26.0 + 0.5));
        float fill = uPacked * (tread * (1.25 - 0.55 * block) + wall * 0.75 + well * 0.6);
        float packed_ = smoothstep(0.42, 0.62, fill + (gA - 0.5) * 0.5 + (gB - 0.5) * 0.3) * step(0.02, uPacked);
        float film = clamp(wall * 0.55 + tread * 0.4 + 0.3 * gA, 0.0, 1.0) * dirt;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.145, 0.135), film * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.84, 0.90) * (0.82 + 0.18 * gB), packed_);
        roughnessFactor = mix(mix(roughnessFactor, 0.9, film), 0.95, packed_);
        roughnessFactor = mix(roughnessFactor, 0.32, uWear.w * tread * (1.0 - packed_));
        #ifdef USE_METALNESSMAP
        #endif` : `#include <roughnessmap_fragment>
        float gA = gn(vCar * vec3(5.0, 4.0, 5.0)), gB = gn(vCar * vec3(60.0, 38.0, 60.0)), gC = gn(vCar * vec3(160.0));
        float low = 1.0 - smoothstep(0.18, 0.78 + gA * 0.25, vCar.y);
        float tail = smoothstep(1.7, 2.3, vCar.z) * 0.55;
        float film = clamp((low * 0.85 + tail + 0.05) * (0.55 + 0.6 * gA) + (gB - 0.5) * 0.35 * (low + tail) + (gC - 0.55) * 0.12, 0.0, 1.0) * dirt;
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.13, 0.125, 0.115), vec3(0.34, 0.34, 0.335), smoothstep(0.25, 0.75, vCar.y + (gA - 0.5) * 0.4)), film * 0.8);
        // Powder: on the tail, behind each wheel, on the nose after a snow bank.
        float behind = max(smoothstep(-1.15, -0.75, vCar.z) * smoothstep(0.3, -0.6, vCar.z), smoothstep(1.5, 1.9, vCar.z));
        float where = uWear.x * smoothstep(1.55, 2.2, vCar.z) * (1.15 - 0.55 * smoothstep(0.45, 1.05, vCar.y))
          + uWear.y * behind * (1.0 - smoothstep(0.35, 0.95, vCar.y)) + uWear.z * smoothstep(-1.75, -2.1, vCar.z) * 1.2;
        float tall_ = 0.0;
        float snowy = smoothstep(0.38, 0.75, where + (gA - 0.5) * 0.5 + (gB - 0.5) * 0.35 + (gC - 0.5) * 0.15) * step(0.02, where);
        ${cover ? `float big = gn(vCar * vec3(2.1, 1.0, 1.7) + 7.0), flat_ = smoothstep(0.78, 0.94, normalize(vFace).y) * smoothstep(0.78, 0.9, vCar.y);
        float fine = 1.0 - smoothstep(0.3, 1.2, fwidth(vCar.x) * 60.0);
        // A crust on the bonnet that melts from the front over the warm engine. Roof and boot carry a real sheet (snowCover.ts).
        float warm = smoothstep(-0.55, -1.75, vCar.z) * 0.62 * (0.55 + uHeat) + 0.3 * uHeat + smoothstep(-0.6, -0.45, vCar.z) * 0.7;
        float lies = flat_ * (0.56 - warm + 0.34 * big + 0.16 * gA + (gn(vCar * vec3(17.0, 9.0, 17.0)) - 0.5) * 0.10 + (gB - 0.5) * 0.05 * fine);
        float sheet = smoothstep(0.46, 0.58, lies), soft_ = smoothstep(0.46, 0.86, lies);
        snowy = max(snowy, sheet);
        // Thick in the middle, wind waves and small lumps on top.
        tall_ = 0.026 * soft_ + sheet * (0.016 * (gn(vCar * vec3(5.5, 1.0, 3.2) + 3.0) - 0.5) + 0.006 * (gn(vCar * vec3(14.0, 1.0, 11.0)) - 0.5) + 0.0016 * (gn(vCar * vec3(46.0)) - 0.5) * fine);` : ''}
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.84, 0.90) * (0.9 + 0.1 * smoothstep(0.0, 0.03, tall_ + 0.01)), snowy);
        film = max(film, snowy);
        roughnessFactor = mix(roughnessFactor, 0.92, film);
        ${prisms ? `// Small prisms catch the light.
        vec2 pr = abs(fract(vec2(vCar.x * 70.0 + vCar.z * 70.0, vCar.y * 90.0)) - 0.5);
        float fade_ = 1.0 - smoothstep(0.3, 1.0, fwidth(vCar.y) * 90.0);
        diffuseColor.rgb *= mix(1.0, 0.62 + 1.1 * pr.x * pr.y * 4.0 + 0.3 * pr.y, fade_);` : ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n metalnessFactor *= 1.0 - ${wheeled ? 'max(film * 0.7, packed_)' : 'film'};`)
      .replace('#include <normal_fragment_maps>', wheeled ? '#include <normal_fragment_maps>' : `#include <normal_fragment_maps>
        {
          // Snow on the panels has thickness: its rim catches the light.
          vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 up_ = sign(det) * (dFdx(tall_) * r1 + dFdy(tall_) * r2);
          normal = normalize(abs(det) * normal + clamp(up_, -abs(det) * 1.5, abs(det) * 1.5));
        }`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= 1.0 - film;
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.6, film);
        #endif`);
    night?.patch(s);
  };
  m.customProgramCacheKey = () => `car${m.type}${dirt > 0}${!!night}${prisms}${cover}${wheeled}${radius}`;
}

/** Materials inside the car, and how their skin feels: grains per metre, depth. */
const CABIN = ['interior', 'seat', 'hard', 'hide', 'liner', 'carpet', 'mat', 'belt', 'print', 'red', 'lamp'];
const GRAIN: Record<string, [number, number]> = { interior: [620, 0.2], seat: [480, 0.13], hide: [560, 0.14], hard: [900, 0.05], liner: [700, 0.3], carpet: [420, 0.75], mat: [520, 0.6], belt: [900, 0.3] };

/** The same colour, darker. Carpet goes with the seats. */
const shade = (c: number, k: number): number => new THREE.Color(c).multiplyScalar(k).getHex();

export type CarMaterials = Record<string, THREE.MeshStandardMaterial>;

export function carMaterials(d: Dress, night?: NightLights, wear?: Wear): CarMaterials {
  const std = (color: number, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, vertexColors: true, ...extra });
  const lamp = (color: number, glow = 0) => std(color, 0.12, 0, { emissive: color, emissiveIntensity: glow });
  const paint = new THREE.MeshPhysicalMaterial({ color: d.paint, roughness: 0.42, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06, vertexColors: true });
  const m: CarMaterials = {
    paint,
    trim: std(0x16181a, 0.72), gap: std(0x050506, 0.95), chrome: std(0xc9ced2, 0.18, 1), chrome2: std(0x3a3d40, 0.4, 0.5),
    interior: std(0x2b2d2f, 0.7), seat: std(d.leather ?? 0x2c2d30, 0.5), hard: std(0x232527, 0.42), hide: std(0x17181a, 0.46), liner: std(0x8f9092, 0.97), carpet: std(d.leather ? shade(d.leather, 0.72) : 0x35363a, 1), mat: std(0x222326, 1),
    belt: std(0x1a1b1d, 0.85), print: std(0xe8e8e2, 0.6), red: std(0xb01810, 0.4), lamp: std(0xd9dadb, 0.25), plate: std(0xe8e9e6, 0.5),
    headlight: std(0xe6eaee, 0.13, 0.75, { emissive: 0xfff1d6, emissiveIntensity: 0 }), bulb: std(0xdfe6ec, 0.1, 0.2, { emissive: 0xfff1d6, emissiveIntensity: 0 }),
    housing: std(0x5b6064, 0.35, 0.5),
    tail: lamp(0x7d0806, 0.18), amber: lamp(0xa83c04, 0.03), reverse: lamp(0xb9bec1),
    lens: new THREE.MeshStandardMaterial({ color: 0xdfe8ee, roughness: 0.05, transparent: true, opacity: 0.25, depthWrite: false }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0c1412, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }),
    snow: new THREE.MeshStandardMaterial({ color: 0xeaf0f7, roughness: 0.95 }),
    tyre: std(0x1a1b1c, 0.93), rim: std(0x9da2a6, 0.38, 0.8), steel: std(0x26282a, 0.6, 0.3), disc: std(0x6f6a66, 0.5, 0.8),
  };
  const dirty: Record<string, number> = { paint: 1, trim: 1, chrome2: 0.6, tail: 0.6, reverse: 0.6, amber: 0.6, plate: 0.6 };
  for (const k of Object.keys(m)) if (k !== 'glass' && k !== 'lens') grime(m[k], { dirt: d.dirt * (dirty[k] ?? 0), night, prisms: k === 'tail' || k === 'amber' || k === 'reverse', wear });
  // Light that enters through the windows bounces around the cabin; the sky map alone leaves it black.
  for (const k of CABIN) {
    // Dirt brings its own noise along.
    const [fine, rough] = GRAIN[k] ?? [520, 0.05];
    const base_ = d.dirt * (dirty[k] ?? 0) > 0, base = m[k].onBeforeCompile, key = m[k].customProgramCacheKey();
    m[k].onBeforeCompile = (s, r) => {
      base(s, r);
      s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.indirectDiffuse *= 4.4;')
        // Grained plastic, woven cloth. Fades before it can flicker.
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { float w_ = 1.0 - smoothstep(0.25, 0.9, length(fwidth(vSkin)) * ${fine.toFixed(1)});
            vec3 q_ = vSkin * ${fine.toFixed(1)};
            normal = normalize(normal + w_ * ${rough.toFixed(2)} * (vec3(gn(q_), gn(q_ + 31.0), gn(q_ + 67.0)) - 0.5)${k === 'seat' ? '\n              + 0.11 * (vec3(gn(vSkin * 38.0), gn(vSkin * 38.0 + 9.0), gn(vSkin * 38.0 + 23.0)) - 0.5)' : ''}); }`)
        .replace('#include <common>', `#include <common>\nvarying vec3 vSkin;${base_ ? '' : NOISE_GLSL}`);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSkin;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = position;');
    };
    m[k].customProgramCacheKey = () => `${key}in${fine}-${rough}`;
  }
  return m;
}

/** The same rubber and metal once per wheel, as each collects its own snow. */
export function wheelMaterials(m: CarMaterials, i: number, dirt: number, wear: Wear, night?: NightLights): CarMaterials {
  const out = { ...m };
  for (const k of ['tyre', 'rim', 'steel']) grime((out[k] = m[k].clone()), { dirt, night, wear, wheel: i });
  return out;
}

/** Estonian plate: blue band, three digits, three letters. */
function plateTexture(text: string): THREE.Texture {
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = 512; c.height = 112;
  g.fillStyle = '#eceded'; g.fillRect(0, 0, 512, 112);
  g.fillStyle = '#14389c'; g.fillRect(0, 0, 46, 112);
  g.fillStyle = '#f0f2f5'; g.font = 'bold 22px Arial'; g.textAlign = 'center'; g.fillText('EST', 23, 98);
  g.fillStyle = '#e8c52a';
  for (let i = 0; i < 12; i++) { g.beginPath(); g.arc(23 + Math.cos(i * Math.PI / 6) * 14, 34 + Math.sin(i * Math.PI / 6) * 14, 2.2, 0, 7); g.fill(); }
  g.fillStyle = '#111'; g.font = 'bold 92px "Arial Narrow", Arial'; g.fillText(text, 280, 89, 420);
  g.strokeStyle = '#111'; g.lineWidth = 5; g.strokeRect(3, 3, 506, 106);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Two printed plates. `at` = height and z, front then rear. */
export function plates(text: string, at: [number, number][], night?: NightLights): THREE.Group {
  const m = new THREE.MeshStandardMaterial({ map: plateTexture(text), roughness: 0.45 }), g = new THREE.Group();
  if (night) m.onBeforeCompile = (s) => night.patch(s);
  at.forEach(([y, z], i) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.512, 0.106), m);
    p.position.set(0, y, z);
    if (!i) p.rotation.y = Math.PI;
    g.add(p);
  });
  return g;
}

/** Shapes of one car, shared by all copies of it. */
export class CarModel {
  constructor(readonly parts: Map<string, THREE.Object3D>) {}

  /** Standing car with fixed wheels, for galleries and tests. */
  readonly preview: Dress = { paint: 0x123a86, dirt: 0.45, snow: true, track: 0.708, base: 1.35, hub: 0.314 };

  part(name: string, materials: CarMaterials): THREE.Group {
    const src = this.parts.get(name), g = new THREE.Group();
    src?.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const kind = (mesh.material as THREE.Material).name, use = kind;
      const copy = new THREE.Mesh(mesh.geometry, materials[use] ?? materials.trim);
      const clear = kind === 'glass' || kind === 'lens';
      copy.castShadow = !clear && name !== 'cabin';
      copy.receiveShadow = !clear;
      copy.renderOrder = clear ? 6 : 0;
      copy.name = kind;
      g.add(copy);
    });
    if (src) g.position.copy(src.position);
    return g;
  }

  assemble(d: Dress): THREE.Group {
    const m = carMaterials(d), g = new THREE.Group();
    for (const n of ['body', 'cabin', 'glass', 'steering', ...(d.snow ? ['snow'] : [])]) g.add(this.part(n, m));
    g.add(plates('036 WTR', PLATES));
    for (const z of [-1, 1]) for (const x of [-1, 1]) {
      const w = this.part('wheel', m);
      w.position.set(x * d.track, d.hub, z * d.base);
      if (x < 0) w.rotation.y = Math.PI;
      g.add(w);
    }
    return g;
  }
}

/** Where the plates of the saloon hang. */
export const PLATES: [number, number][] = [[0.415, -2.1365], [0.762, 2.2685]];

/** The headliner is cut from the shell and comes out lumpy. Shade it as the gentle arch it is. */
function smoothHeadliner(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), c = g.getAttribute('color'), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) < 1.24 || n.getY(i) > -0.8) continue;
    v.set(-p.getX(i) * 0.3, -1, -(p.getZ(i) - 0.35) * 0.2).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
    if (c) c.setXYZ(i, 0.45, 0.45, 0.45);
  }
  return g;
}

const cache = new Map<string, Promise<CarModel>>();

export function loadCar(url: string): Promise<CarModel> {
  if (!cache.has(url)) cache.set(url, new GLTFLoader().loadAsync(url).then((f) => {
    // Dash, doors and wheel are moulded with their own normals; only the shell needs new ones.
    const moulded = (o: THREE.Object3D | null): boolean => !!o && (/^(cabin|steering)/.test(o.name) || moulded(o.parent));
    f.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.Material).name === 'liner') mesh.geometry = moulded(mesh) ? mesh.geometry : smoothHeadliner(toCreasedNormals(mesh.geometry, 0.7));
    });
    return new CarModel(new Map(f.scene.children.map((c) => [c.name, c])));
  }));
  return cache.get(url)!;
}
