import * as THREE from 'three';
import { skyUniforms } from '../render/atmosphere';
import type { NightLights } from '../render/NightLights';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** One mesh per prop kind, shared by every chunk and drawn instanced. */
export interface PropAsset {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Collision cylinder radius; 0 = drive through. */
  radius: number;
  /** Not drawn past this distance, metres. */
  range: number;
  castShadow: boolean;
  /** Scale differs per instance (trees). */
  sized?: boolean;
  /** Scale holds a signal phase instead. */
  phased?: boolean;
}

function paint(g: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color), n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

/** Bare winter tree drawn once to a canvas by recursive branching. */
function bareTreeTexture(): THREE.Texture {
  const s = 512, canvas = document.createElement('canvas');
  canvas.width = canvas.height = s;
  const g = canvas.getContext('2d')!;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const branch = (x: number, y: number, a: number, len: number, w: number): void => {
    const x1 = x + Math.cos(a) * len, y1 = y + Math.sin(a) * len;
    g.lineCap = 'round';
    g.strokeStyle = '#5a4f4a';
    g.lineWidth = Math.max(w, 1.7);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x1, y1); g.stroke();
    if (w < 9) { // snow on top of thin branches
      g.strokeStyle = 'rgba(226,234,244,0.85)';
      g.lineWidth = Math.max(w * 0.45, 0.8);
      g.beginPath(); g.moveTo(x, y - w * 0.4); g.lineTo(x1, y1 - w * 0.4); g.stroke();
    }
    if (len < 14) return;
    // Branches near the ground bend up, high ones may hang.
    if (y1 > s - 175 && a > 0) return;
    const kids = w > 8 ? 3 : 2 + (rnd() > 0.8 ? 1 : 0);
    for (let i = 0; i < kids; i++) {
      const spread = (i - (kids - 1) / 2) * 0.62 + (rnd() - 0.5) * 0.4;
      branch(x1, y1, a + spread, (w > 14 ? 82 : len) * (0.7 + rnd() * 0.16), w * 0.62);
    }
  };
  // Town trees are pruned: no branch below 3 m, so cars pass under them.
  branch(s / 2, s, -Math.PI / 2, 150, 15);
  return cutout(g, s, s, [120, 112, 110]);
}

/** Spruce with snow on its boughs, painted bough by bough from the top. */
function spruceTexture(): THREE.Texture {
  const w = 512, h = 1024, canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d')!;
  let seed = 23;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.lineCap = 'round';
  g.strokeStyle = '#3b312a'; g.lineWidth = 13;
  g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 60); g.stroke();
  // Low boughs first, so the upper ones lie on top.
  for (let y = h - 90; y > 14; y -= 5.5 + (y / h) * 4) {
    const reach = 10 + ((y - 14) / h) ** 0.9 * 236;
    for (const side of [-1, 1]) {
      const len = reach * (0.62 + 0.42 * rnd()), sag = len * (0.20 + 0.18 * rnd()), y0 = y - 6, tone = 26 + rnd() * 26;
      const at = (t: number) => [w / 2 + side * len * t, y0 + sag * t * (1.5 - 0.5 * t)];
      for (let t = 0.04; t < 1; t += 5.5 / len) {
        const [x, by] = at(t), hang = (9 + 20 * rnd()) * (1 - t * 0.55);
        g.strokeStyle = `rgb(${tone * 0.8 + rnd() * 10},${tone * 1.15 + rnd() * 14},${tone * 0.9 + rnd() * 8})`;
        g.lineWidth = 3.2;
        g.beginPath(); g.moveTo(x, by); g.lineTo(x + side * (4 + 7 * rnd()), by + hang); g.stroke();
      }
      if (rnd() < 0.8) {
        const from = 0.1 + 0.3 * rnd(), to = 0.6 + 0.4 * rnd();
        g.strokeStyle = `rgba(226,233,242,${0.75 + 0.25 * rnd()})`;
        g.lineWidth = 3 + 5 * rnd();
        g.beginPath();
        for (let t = from; t <= to; t += 0.1) { const [x, by] = at(t); if (t === from) g.moveTo(x, by - 1); else g.lineTo(x, by - 1); }
        g.stroke();
      }
    }
  }
  return cutout(g, w, h, [52, 66, 58]);
}

/** Canvas to a cut-out texture. Clear texels get `bleed`, so mipmaps do not darken. */
function cutout(g: CanvasRenderingContext2D, w: number, h: number, bleed: [number, number, number]): THREE.Texture {
  const px = g.getImageData(0, 0, w, h).data;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 8) px.set([...bleed, 0], i);
  const t = new THREE.DataTexture(px, w, h);
  t.flipY = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function crossedCards(size: number, height: number, count = 2): THREE.BufferGeometry {
  const cards = Array.from({ length: count }, (_, i) => (i * Math.PI) / count).map((r) => new THREE.PlaneGeometry(size, height).translate(0, height / 2 - 0.1, 0).rotateY(r));
  const g = mergeGeometries(cards);
  // Light the cards like a soft volume, not like two boards.
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

/** Lamps of a signal head, as a vertex number the shader can switch. */
const LAMP = { red: 1, amber: 2, green: 3, stop: 4, walk: 5 };

/** Marks a part as a lamp (or as dead metal, 0). */
function lampId(g: THREE.BufferGeometry, id: number): THREE.BufferGeometry {
  g.setAttribute('lamp', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(id), 1));
  return g;
}

const metal = (g: THREE.BufferGeometry, c: number) => lampId(paint(g, c), 0);
const pole = (r0: number, r1: number, h: number, x = 0, z = 0) =>
  metal(new THREE.CylinderGeometry(r1, r0, h, 8, 1, true).translate(x, h / 2, z), 0x73787d);

/** Signal head. Faces +z. `y` = lower edge. Lens 20 cm, as on Tallinn streets. */
function head(x: number, y: number, z: number, lamps: (keyof typeof LAMP)[], board = false): THREE.BufferGeometry[] {
  const step = 0.3, h = lamps.length * step + 0.06, out = [metal(new THREE.BoxGeometry(0.31, h, 0.16).translate(x, y + h / 2, z), 0x17191b)];
  if (board) out.push(metal(new THREE.BoxGeometry(0.62, h + 0.32, 0.02).translate(x, y + h / 2, z - 0.09), 0x0f1011));
  lamps.forEach((id, i) => {
    const cy = y + h - 0.03 - step * (i + 0.5);
    out.push(lampId(paint(new THREE.CircleGeometry(0.1, 10).translate(x, cy, z + 0.083), 0x202020), LAMP[id]));
    // Visor: the upper half of a short tube, with snow on it.
    out.push(metal(new THREE.CylinderGeometry(0.118, 0.118, 0.17, 6, 1, true, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI).translate(x, cy, z + 0.16), 0x141618));
  });
  out.push(metal(new THREE.BoxGeometry(0.33, 0.05, 0.2).translate(x, y + h + 0.02, z), 0xe6ecf4));
  return out;
}

/** Fixed-time plan of 44 s, shared by the whole town; two phases per junction.
 *  Estonian order: red, red + amber, green, blinking green, amber, red. */
const SIGNAL_GLSL = /* glsl */ `
  float signalOn(float lamp, float phase, float t) {
    float s = mod(t + phase * 22.0, 44.0), blink = step(0.5, fract(t));
    if (lamp < 1.5) return step(20.0, s);
    if (lamp < 2.5) return step(17.0, s) * step(s, 20.0) + step(42.5, s);
    if (lamp < 3.5) return step(s, 14.0) + step(14.0, s) * step(s, 17.0) * blink;
    float walk = step(s, 11.0) + step(11.0, s) * step(s, 14.0) * blink;
    return lamp < 4.5 ? step(14.0, s) : walk;
  }`;

/** Lit by the whole sky when there is power for it. */
function matt(p: THREE.MeshLambertMaterialParameters, rich: boolean): THREE.Material {
  return rich ? new THREE.MeshStandardMaterial({ ...(p as THREE.MeshStandardMaterialParameters), roughness: 0.75 }) : new THREE.MeshLambertMaterial(p);
}

function signalMaterial(clock: { value: number }, rich: boolean, night: NightLights): THREE.Material {
  const m = matt({ vertexColors: true, side: THREE.DoubleSide }, rich);
  m.customProgramCacheKey = () => 'signal';
  m.onBeforeCompile = (s) => {
    s.uniforms.uClock = clock;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float lamp; varying float vLamp; varying float vPhase;')
      // The instance colour is the phase, not a tint.
      .replace('#include <color_vertex>', `vColor = vec4(color, 1.0); vLamp = lamp;
        #ifdef USE_INSTANCING_COLOR
          vPhase = instanceColor.r;
        #else
          vPhase = 0.0;
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uClock; varying float vLamp; varying float vPhase;\n${SIGNAL_GLSL}`)
      .replace('#include <emissivemap_fragment>', `
        if (vLamp > 0.5) {
          vec3 c = vLamp < 1.5 || (vLamp > 3.5 && vLamp < 4.5) ? vec3(1.0, 0.045, 0.02) : vLamp < 2.5 ? vec3(1.0, 0.42, 0.02) : vec3(0.01, 1.0, 0.30);
          totalEmissiveRadiance += c * (0.02 + 2.6 * signalOn(floor(vLamp + 0.5), step(0.5, vPhase), uClock));
        }`);
    night.patch(s);
  };
  return m;
}

export function createPropAssets(clock: { value: number }, rich: boolean, night: NightLights): Record<string, PropAsset> {
  const painted = matt({ vertexColors: true }, rich), lampMat = matt({ vertexColors: true }, rich);
  painted.onBeforeCompile = (s) => night.patch(s);
  painted.customProgramCacheKey = () => 'painted';
  lampMat.customProgramCacheKey = () => 'lamp';
  // Bright vertex colours (the lamp head) glow.
  lampMat.onBeforeCompile = (s) => {
    s.uniforms.uNight = skyUniforms.uNight;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;').replace('#include <emissivemap_fragment>',
      'totalEmissiveRadiance += step(1.99, vColor.r + vColor.g) * step(vColor.b, 0.7) * vec3(1.0, 0.74, 0.44) * uNight * 7.0;');
    night.patch(s);
  };
  const bare = matt({ map: bareTreeTexture(), alphaTest: 0.28, side: THREE.DoubleSide }, rich);
  bare.onBeforeCompile = (s) => night.patch(s);
  bare.customProgramCacheKey = () => 'bare';
  const signals = signalMaterial(clock, rich, night);

  const spruce = matt({ map: spruceTexture(), alphaTest: 0.35, side: THREE.DoubleSide }, rich);
  spruce.onBeforeCompile = (s) => night.patch(s);
  spruce.customProgramCacheKey = () => 'bare';
  // Lamps and stops look along +x, toward the road.
  const lamp = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.06, 0.1, 8, 6, 1, true).translate(0, 4, 0), 0x565b60),
    box(1.4, 0.07, 0.07, 0.65, 7.95, 0, 0x565b60),
    box(0.6, 0.1, 0.26, 1.4, 7.9, 0, 0xffffc0),
  ]);
  const low = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.05, 0.07, 4, 6, 1, true).translate(0, 2, 0), 0x3b4044),
    box(0.34, 0.22, 0.34, 0, 4.08, 0, 0xffffc0), box(0.44, 0.06, 0.44, 0, 4.22, 0, 0xe6ecf4),
  ]);
  const stop = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.04, 0.04, 2.8, 6, 1, true).translate(0, 1.4, 0), 0x70757a),
    box(0.05, 0.5, 0.5, 0, 2.6, 0, 0x2b62b8),
  ]);
  // Tram mast; shelter and bench face +x, the road or path.
  const mast = mergeGeometries([paint(new THREE.CylinderGeometry(0.085, 0.13, 6.6, 8, 1, true).translate(0, 3.3, 0), 0x5b6166), box(0.36, 0.3, 0.36, 0, 0.1, 0, 0x8b8a86), box(0.2, 0.05, 0.2, 0, 6.62, 0, 0xe6ecf4)]);
  const frame = 0x2c3135, glassy = 0x8fa3ad;
  const shelter = mergeGeometries([
    ...[-1.6, 0, 1.6].map((z) => box(0.06, 2.3, 0.06, -0.55, 1.15, z, frame)), ...[-1.6, 1.6].map((z) => box(0.06, 2.3, 0.06, 0.5, 1.15, z, frame)),
    box(1.5, 0.08, 3.6, 0, 2.34, 0, frame), box(1.44, 0.13, 3.54, 0, 2.44, 0, 0xe6ecf4),
    ...[-0.8, 0.8].map((z) => box(0.015, 1.75, 1.46, -0.55, 1.2, z, glassy)), box(0.9, 1.75, 0.015, -0.03, 1.2, -1.6, glassy),
    box(0.8, 1.7, 0.10, 0, 1.15, 1.6, 0x35516e), box(0.36, 0.05, 2.2, -0.32, 0.48, -0.2, 0x7a5a3c), ...[-1.1, 0.7].map((z) => box(0.3, 0.46, 0.05, -0.32, 0.23, z, frame)),
  ]);
  const bench = mergeGeometries([
    ...[-0.13, 0, 0.13].map((x) => box(0.1, 0.04, 1.7, x, 0.45, 0, 0x6d4c33)), ...[0.62, 0.78].map((y) => box(0.03, 0.1, 1.7, -0.24, y, 0, 0x6d4c33)),
    ...[-0.65, 0.65].flatMap((z) => [box(0.42, 0.06, 0.05, 0, 0.4, z, frame), box(0.05, 0.42, 0.05, 0.16, 0.2, z, frame), box(0.05, 0.86, 0.05, -0.2, 0.42, z, frame)]),
    box(0.36, 0.09, 1.5, 0, 0.51, 0, 0xe6ecf4),
  ]);
  const bin = mergeGeometries([paint(new THREE.CylinderGeometry(0.2, 0.17, 0.75, 10).translate(0, 0.42, 0), 0x2f3a36), paint(new THREE.CylinderGeometry(0.17, 0.21, 0.09, 10).translate(0, 0.84, 0), 0xe6ecf4)]);
  const cars: (keyof typeof LAMP)[] = ['red', 'amber', 'green'];
  const signal = mergeGeometries([pole(0.06, 0.055, 3.4), ...head(0, 2.35, 0.17, cars)]);
  // Wide roads: a second head above the lanes, 5.3 m clear, like the real masts.
  const arm = mergeGeometries([
    pole(0.11, 0.08, 6.4), ...head(0, 2.35, 0.2, cars),
    metal(new THREE.CylinderGeometry(0.045, 0.07, 4.6, 8, 1, true).rotateZ(Math.PI / 2).translate(-2.3, 6.2, 0), 0x73787d),
    ...head(-4.2, 5.35, 0.14, cars, true),
  ]);
  const walk = mergeGeometries([
    pole(0.05, 0.05, 2.9), ...head(0, 2.15, 0.14, ['stop', 'walk']), metal(new THREE.BoxGeometry(0.1, 0.18, 0.09).translate(0, 1.05, 0.07), 0xd8a51c),
  ]);
  const sign = { material: signals, range: 300, phased: true };
  return {
    tree: { geometry: crossedCards(10.5, 10.5), material: bare, radius: 0.22, range: 900, castShadow: true, sized: true },
    conifer: { geometry: crossedCards(5, 10, 3), material: spruce, radius: 0.24, range: 1200, castShadow: true, sized: true },
    lamp: { geometry: lamp, material: lampMat, radius: 0.11, range: 420, castShadow: true },
    lamp_low: { geometry: low, material: lampMat, radius: 0.08, range: 300, castShadow: true },
    signal: { ...sign, geometry: signal, radius: 0.08, castShadow: false },
    signal_arm: { ...sign, geometry: arm, radius: 0.12, castShadow: false },
    signal_walk: { ...sign, geometry: walk, radius: 0.07, range: 180, castShadow: false },
    mast: { geometry: mast, material: painted, radius: 0.13, range: 420, castShadow: true },
    shelter: { geometry: shelter, material: painted, radius: 0.7, range: 260, castShadow: true },
    bench: { geometry: bench, material: painted, radius: 0.3, range: 140, castShadow: true },
    bin: { geometry: bin, material: painted, radius: 0.18, range: 120, castShadow: true },
    bus_stop: { geometry: stop, material: painted, radius: 0.06, range: 220, castShadow: false },
  };
}
