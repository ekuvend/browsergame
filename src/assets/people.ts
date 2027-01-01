import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { NightLights } from '../render/NightLights';

/** One kind of person, 1 unit tall, looking along +z, arms hanging. */
export interface PersonModel { near: THREE.BufferGeometry; far: THREE.BufferGeometry; map: THREE.Texture; height: number }

/** Figures of the pack that suit a street in January: long sleeves, no slogans, no foreign police. */
const DRESSED = [1, 2, 3, 4, 5, 6, 8, 9, 13, 15];
const SHOULDER = { x: 0.098, y: 0.795 }, ELBOW = 0.16;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Lowers the arms of a figure that stands like a cross, and notes which points belong to an arm:
 *  rig = arm (signed by side), forearm, cap. */
function rig(p: Float32Array, n: Float32Array): Float32Array {
  const out = new Float32Array((p.length / 3) * 3);
  for (let i = 0; i < p.length; i += 3) {
    const side = Math.sign(p[i]) || 1, x = Math.abs(p[i]), y = p[i + 1];
    const arm = y > 0.62 ? smooth(SHOULDER.x - 0.028, SHOULDER.x + 0.045, x) : 0;
    if (!arm) continue;
    const a = -side * 1.5 * arm, s = Math.sin(a), c = Math.cos(a), px = side * SHOULDER.x, dx = p[i] - px, dy = y - SHOULDER.y;
    p[i] = px + dx * c - dy * s + side * 0.012 * arm;
    p[i + 1] = SHOULDER.y + dx * s + dy * c;
    const nx = n[i], ny = n[i + 1];
    n[i] = nx * c - ny * s;
    n[i + 1] = nx * s + ny * c;
    out[i] = side * arm;
    out[i + 1] = smooth(ELBOW, ELBOW + 0.07, x - SHOULDER.x);
  }
  return out;
}

/** A knitted cap that fits the head. Drawn only on some copies. */
function cap(p: Float32Array): THREE.BufferGeometry {
  const box = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.945) box.expandByPoint(v.set(p[i], p[i + 1], p[i + 2]));
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  const g = new THREE.SphereGeometry(1, 16, 7, 0, Math.PI * 2, 0, Math.PI * 0.52).toNonIndexed().scale(s.x * 0.5 + 0.007, 0.066, s.z * 0.5 + 0.007).translate(c.x, 0.951, c.z - 0.002);
  // A soft cap slouches back; a helmet does not.
  const q = g.getAttribute('position');
  for (let i = 0; i < q.count; i++) {
    const up = Math.max(0, (q.getY(i) - 0.965) / 0.052);
    q.setXYZ(i, c.x + (q.getX(i) - c.x) * (1 - 0.12 * up), q.getY(i) + 0.006 * up, q.getZ(i) - 0.014 * up);
  }
  g.computeVertexNormals();
 
  const rim = new THREE.CylinderGeometry(0.98, 1, 0.026, 16, 1, true).toNonIndexed().scale(s.x * 0.5 + 0.011, 1, s.z * 0.5 + 0.011).translate(c.x, 0.954, c.z - 0.002);
  const out = mergeGeometries([g, rim])!;
  const flag = new Float32Array(out.getAttribute('position').count * 3);
  for (let i = 2; i < flag.length; i += 3) flag[i] = 1;
  out.setAttribute('rig', new THREE.BufferAttribute(flag, 3));
  return out;
}

function part(p: Float32Array, n: Float32Array, uv: Float32Array, r: Float32Array, index: ArrayLike<number>): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('rig', new THREE.BufferAttribute(r, 3));
  g.setIndex([...Array.from(index)]);
  return g.toNonIndexed();
}

/** Same picture, small enough for a crowd. */
function shrink(t: THREE.Texture | null, size: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  if (t) c.getContext('2d')!.drawImage(t.image as CanvasImageSource, 0, 0, size, size);
  const out = new THREE.CanvasTexture(c);
  out.colorSpace = THREE.SRGBColorSpace;
  out.flipY = false;
  out.wrapS = out.wrapT = THREE.RepeatWrapping;
  out.anisotropy = 4;
  t?.dispose();
  return out;
}

const pause = () => new Promise((r) => setTimeout(r, 0));

/** Reads the figure pack the player keeps on disk. Null when it is not there. */
export async function loadPeople(url: string): Promise<PersonModel[] | null> {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) return null;
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength < 20 || new DataView(bytes).getUint32(0, false) !== 0x676c5446) return null;
  const [{ scene }] = await Promise.all([new GLTFLoader().parseAsync(bytes, ''), MeshoptSimplifier.ready]);
  scene.updateMatrixWorld(true);
  const found: { mesh: THREE.Mesh; no: number }[] = [];
  scene.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    let no = 0;
    for (let q: THREE.Object3D | null = o; q && !no; q = q.parent) no = +(/NPC[ _]*(\d+)/i.exec(q.name)?.[1] ?? 0);
    found.push({ mesh: o as THREE.Mesh, no });
  });
  // A pack without these names is used whole.
  const known = found.filter((f) => DRESSED.includes(f.no)), out: PersonModel[] = [];
  for (const { mesh } of known.length ? known : found) {
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld), box = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()), count = g.getAttribute('position').count;
    g.translate(-mid.x, -box.min.y, 0).scale(1 / size.y, 1 / size.y, 1 / size.y);
    const flat = (name: string, k: number) => {
      const a = g.getAttribute(name), v = new Float32Array(count * k);
      for (let i = 0; i < count; i++) for (let c = 0; c < k; c++) v[i * k + c] = a ? a.getComponent(i, c) : 0;
      return v;
    };
    const p = flat('position', 3), n = flat('normal', 3), uv = flat('uv', 2);
    // Depth is centred on the trunk, not on the toes.
    let depth = 0, seen = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.5 && p[i + 1] < 0.75 && Math.abs(p[i]) < 0.09) [depth, seen] = [depth + p[i + 2], seen + 1];
    for (let i = 2; i < p.length; i += 3) p[i] -= depth / (seen || 1);
    const hat = cap(p), r = rig(p, n), index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: count }, (_, i) => i);
    const less = (triangles: number, error: number) => MeshoptSimplifier.simplifyWithAttributes(index, p, 3, uv, 2, [0.4, 0.4], null, Math.min(index.length, triangles * 3), error)[0];
    const near = mergeGeometries([part(p, n, uv, r, less(2600, 0.02)), hat])!, far = mergeGeometries([part(p, n, uv, r, less(520, 0.2)), hat])!;
    out.push({ near, far, map: shrink((mesh.material as THREE.MeshStandardMaterial).map, 512), height: size.y > 0.5 && size.y < 3 ? size.y : 1.75 });
    mesh.geometry.dispose();
    await pause();
  }
  return out.length ? out : null;
}

/** Plain figures of our own, for when there is no pack: a coat, trousers, boots, a face. */
export function plainPeople(): PersonModel[] {
  const looks: [coat: number, legs: number, long: number, wide: number, height: number][] = [
    [0x2f3b4c, 0x22252b, 0, 1, 1.8], [0x6b2f2c, 0x2a3040, 0.17, 0.9, 1.68], [0x4a5240, 0x3a3128, 0, 1.12, 1.76], [0x8b7d68, 0x1e2024, 0.2, 0.92, 1.7],
  ];
  return looks.map(([coat, legs, long, wide, height]) => {
    const px = new Uint8Array(4 * 4), colour = new THREE.Color();
    [coat, legs, 0xc79a80, 0x191a1c].forEach((c, i) => px.set([...colour.set(c).convertLinearToSRGB().toArray().map((v) => Math.round(v * 255)), 255], i * 4));
    const map = new THREE.DataTexture(px, 4, 1);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const build = (n: number) => {
      const dye = (g: THREE.BufferGeometry, c: number) => {
        const q = g.index ? g.toNonIndexed() : g, uv = q.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (c + 0.5) / 4, 0.5);
        return q;
      };
      const lathe = (pts: [number, number][], c: number, flat: number, x = 0, z = 0) => dye(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n).scale(1, 1, flat).translate(x, 0, z), c);
      const w = wide, body = [
        lathe([[0, 0.45 - long], [0.092 * w, 0.45 - long], [0.088 * w, 0.52], [0.082 * w, 0.62], [0.098 * w, 0.76], [0.07 * w, 0.825], [0.036, 0.85], [0, 0.86]], 0, 0.68),
        lathe([[0, 0.84], [0.036, 0.85], [0.046, 0.89], [0.048, 0.93], [0.038, 0.975], [0, 0.995]], 2, 1.12),
        ...[-1, 1].flatMap((s) => [
          lathe([[0, 0.05], [0.032, 0.06], [0.036, 0.27], [0.052, 0.5], [0, 0.51]], 1, 1, s * 0.05),
          lathe([[0, 0], [0.036, 0.002], [0.034, 0.05], [0, 0.075]], 3, 2, s * 0.05, 0.022),
        ]),
      ];
      const parts = body.map((g) => {
        g.setAttribute('rig', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
        return g;
      });
      for (const s of [-1, 1]) for (const [pts, c] of [[[[0, 0.47], [0.024, 0.48], [0.03, 0.62], [0.037, 0.77], [0.02, 0.81], [0, 0.815]], 0], [[[0, 0.42], [0.022, 0.44], [0.02, 0.48], [0, 0.485]], 3]] as [[number, number][], number][]) {
        const g = lathe(pts, c, 1, s * (0.108 * w + 0.012)), p = g.getAttribute('position'), r = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) r.set([s * smooth(0.83, 0.77, p.getY(i)), smooth(0.65, 0.59, p.getY(i)), 0], i * 3);
        g.setAttribute('rig', new THREE.BufferAttribute(r, 3));
        parts.push(g);
      }
      const all = mergeGeometries(parts)!;
      return mergeGeometries([all, cap(all.getAttribute('position').array as Float32Array)])!;
    };
    return { near: build(12), far: build(6), map, height };
  });
}

/** Bones worked out in the shader. `gait` = step phase, swing (0 stands, 1 walks, 1.7 runs), fallen 0..1, dice. */
const WALK = /* glsl */ `
  attribute vec3 rig; attribute vec4 gait; attribute vec3 cloth;
  void swing(inout vec3 p, inout vec3 n, float y0, float z0, float a) {
    float s = sin(a), c = cos(a); p.y -= y0; p.z -= z0;
    p.yz = vec2(p.y * c + p.z * s, p.z * c - p.y * s) + vec2(y0, z0);
    n.yz = vec2(n.y * c + n.z * s, n.z * c - n.y * s);
  }
  void walk(inout vec3 p, inout vec3 n) {
    float A = gait.y, fall = gait.z, side = abs(rig.x) > 0.01 ? sign(rig.x) : clamp(p.x * 30.0, -1.0, 1.0), down = sin(fall * 3.1416);
    float arm = abs(rig.x), hand = arm > 0.01 ? 1.0 : 0.0;
    float f = gait.x + (side > 0.0 ? 0.0 : 3.14159);
    if (hand > 0.5) {
      float idle = 0.06 + 0.05 * sin(gait.w * 40.0);
      swing(p, n, 0.62, 0.0, (idle + 0.35 * A * (0.6 + 0.4 * sin(f + 3.1416)) + 0.9 * max(A - 1.0, 0.0) + 0.5 * fall) * rig.y);
      swing(p, n, 0.79, 0.0, (0.40 * A * sin(f + 3.1416) + 0.9 * fall * side) * arm);
    } else {
      float leg = smoothstep(0.53, 0.44, p.y), knee = smoothstep(0.30, 0.24, p.y), part_ = abs(side);
      float thigh = (0.42 * A * sin(f) + 0.35 * fall) * part_;
      swing(p, n, 0.27, 0.0, -(0.06 + A * 0.85 * max(cos(f + 0.35), 0.0) + 0.7 * fall * step(0.0, side)) * knee * part_);
      swing(p, n, 0.05, -0.02, 0.22 * A * sin(f) * smoothstep(0.06, 0.03, p.y) * step(p.y, 0.1));
      swing(p, n, 0.50, 0.0, thigh * leg);
      p.y -= 0.0;
    }
    p.y -= 0.036 * A * A * sin(gait.x) * sin(gait.x);
    p.x += 0.010 * A * sin(gait.x) * smoothstep(0.0, 0.6, p.y);
    swing(p, n, 0.0, 0.0, 0.02 + 0.10 * max(A - 1.0, 0.0) - 1.5 * fall);
    p.y += 0.075 * fall;
  }`;

/** Winter wear over whatever the figure came in: a padded coat, scarf, gloves and boots. Heights are shares of the body. */
const WRAP_VERT = /* glsl */ `
  varying vec3 vRest; varying vec3 vRig; varying vec4 vWho;
  void wrapUp(inout vec3 p, vec3 n) {
    float arm = abs(rig.x), body = 1.0 - smoothstep(0.02, 0.3, arm), d = gait.w;
    vRest = p; vRig = rig; vWho = vec4(fract(d * 13.7), fract(d * 31.3), fract(d * 57.1), fract(d * 91.9));
    if (rig.z > 0.5) return;
    float hem = 0.50 - 0.05 * vWho.y;
    float coat = body * smoothstep(hem - 0.012, hem + 0.004, p.y) * smoothstep(0.862, 0.845, p.y);
    float loose = 0.010 + 0.012 * smoothstep(0.66, hem, p.y);
    float scarf = body * smoothstep(0.812, 0.822, p.y) * smoothstep(0.872, 0.862, p.y) * step(abs(p.x), 0.075);
    float sleeve = (1.0 - body) * smoothstep(0.520, 0.535, p.y);
    float boot = body * smoothstep(0.125, 0.110, p.y);
    p += n * (coat * loose + scarf * 0.010 + sleeve * 0.008 + (1.0 - body) * (1.0 - sleeve / max(1.0 - body, 1e-3)) * 0.003 + boot * 0.006);
  }`;
const WRAP_FRAG = /* glsl */ `
  varying vec3 vRest; varying vec3 vRig; varying vec4 vWho;
  float wrapFold;
  vec3 coatDye(float k) {
    return k < 0.24 ? vec3(0.018, 0.019, 0.022) : k < 0.42 ? vec3(0.018, 0.030, 0.062) : k < 0.54 ? vec3(0.045, 0.052, 0.030) : k < 0.64 ? vec3(0.110, 0.018, 0.020)
      : k < 0.76 ? vec3(0.085, 0.088, 0.092) : k < 0.86 ? vec3(0.210, 0.140, 0.080) : k < 0.94 ? vec3(0.030, 0.085, 0.100) : vec3(0.32, 0.30, 0.27);
  }
  vec3 wrapColour(vec3 c, float skin) {
    vec3 p = vRest; float arm = abs(vRig.x), hem = 0.50 - 0.05 * vWho.y, quilt = step(0.45, vWho.z); wrapFold = 0.0;
    bool sleeve = arm > 0.15;
    vec3 dye = coatDye(vWho.x), other = mix(coatDye(fract(vWho.x + 0.37)), vec3(0.2), 0.15);
    if (vRig.z > 0.5) {
      // Knitted: ribs round the head, a turned-up edge.
      float rib = 0.5 + 0.5 * sin(atan(p.x, p.z) * 46.0);
      wrapFold = (rib - 0.5) * 0.5;
      return coatDye(vWho.w) * (0.75 + 0.5 * rib) * (p.y < 0.966 ? 0.85 : 1.1);
    }
    if (sleeve ? p.y > 0.527 : (p.y > hem && p.y < 0.838)) {
      float seam = abs(fract(p.y / 0.046 + 0.25) - 0.5), line = smoothstep(0.43, 0.5, seam);
      float crease = sin(p.y * 95.0 + sin(p.x * 60.0) * 1.7 + p.z * 31.0);
      wrapFold = mix(crease * 0.22, (fract(p.y / 0.046 + 0.25) - 0.5) * 1.3, quilt);
      dye *= 1.0 - 0.45 * line * quilt;
      if (!sleeve && p.z > 0.0) dye *= 1.0 - 0.6 * smoothstep(0.0035, 0.0015, abs(p.x));
      if (sleeve && p.y < 0.545) dye *= 0.6;
      return dye * (0.92 + 0.16 * vWho.w);
    }
    if (sleeve) return vec3(0.022, 0.021, 0.022); // gloves
    if (p.y >= 0.838 && p.y < 0.864 && abs(p.x) < 0.075) { wrapFold = sin(p.y * 420.0 + p.x * 40.0) * 0.5; return other * 1.3; }
    if (p.y < 0.118) return mix(vec3(0.020, 0.017, 0.015), vec3(0.055, 0.032, 0.018), step(0.6, vWho.w)); // boots
    if (p.y < 0.6) return mix(c, vec3(0.025, 0.028, 0.036), max(skin, smoothstep(0.25, 0.5, c.g))); // no bare legs
    return c;
  }`;

/** Skin, cloth and cap of a crowd; every copy gets its own colours. */
export function personMaterials(map: THREE.Texture, night: NightLights): { material: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.88 });
  material.customProgramCacheKey = () => 'person';
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n varying vec3 vCloth; ${WALK} ${WRAP_VERT}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal, posed = position; wrapUp(posed, objectNormal); walk(posed, objectNormal); vCloth = cloth;')
      .replace('#include <begin_vertex>', 'vec3 transformed = posed; if (rig.z > 0.5 && fract(gait.w * 7.3) > 0.85) transformed = vec3(0.0);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\n varying vec3 vCloth;\n' + WRAP_FRAG)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 c_ = diffuseColor.rgb; float light_ = max(c_.r, 1e-3);
        // Faces and hands keep their colour; only cloth is dyed.
        float skin = smoothstep(0.18, 0.34, (c_.r - c_.b) / light_) * smoothstep(0.03, 0.10, c_.r) * smoothstep(0.2, 0.0, abs((c_.g - c_.b) / light_ - 0.17) - 0.12);
        diffuseColor.rgb = wrapColour(mix(c_ * vCloth, c_, skin * 0.85), skin);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // Padding, creases and knit tip the surface up and down.
        normal = normalize(normal + (viewMatrix * vec4(0.0, wrapFold, 0.0, 0.0)).xyz * 0.7);`);
    night.patch(s);
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${WALK}`)
      .replace('#include <begin_vertex>', 'vec3 n_ = vec3(0.0, 1.0, 0.0), transformed = position; walk(transformed, n_);');
  };
  return { material, depth };
}
