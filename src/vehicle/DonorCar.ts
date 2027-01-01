import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { NightLights } from '../render/NightLights';
import { grime, type CarMaterials } from './CarModel';
import type { Pane } from './Drops';
import { CarTop } from './snowCover';
import type { Wear } from './Wear';

/** Lamp parts of a downloaded model, each with its own switch. */
export interface DonorLamps { head: THREE.MeshStandardMaterial[]; headGlow: THREE.MeshBasicMaterial[]; tail: THREE.MeshStandardMaterial[]; tailGlow: THREE.MeshBasicMaterial[]; brakeGlow: THREE.MeshBasicMaterial[] }

/** A downloaded car, sorted into the parts this game moves. */
export interface DonorCar {
  body: THREE.Group;
  glass: THREE.Group;
  /** One per wheel, centred on its axle; order as in Vehicle.wheels. */
  wheels: THREE.Group[];
  /** Half track and half wheelbase as drawn, m. */
  track: number;
  base: number;
  lamps: DonorLamps;
  plates: [number, number][];
  /** The car from above, for the snow on it. */
  top: CarTop | null;
  /** Shape of its windscreen; null when it could not be told. */
  pane: Pane | null;
}

interface Batch { material: THREE.Material; position: number[]; normal: number[]; uv: number[]; color: number[]; index: number[]; kind: string }

/** What a mesh is, from the names the model came with. */
function kindOf(mesh: string, material: string): string {
  if (/^paint/.test(material)) return 'paint';
  if (/^glass_window_tint/.test(material)) return 'glass';
  if (/^glass_window_black/.test(material)) return 'black';
  if (/^glass_headlight/.test(material)) return 'lens';
  if (/^plastic/.test(material)) return 'trim';
  if (/^chrome/.test(material)) return 'chrome';
  if (/additive_headlight/.test(mesh)) return 'headGlow';
  if (/additive_brake/.test(mesh)) return 'brakeGlow';
  if (/additive_tail/.test(mesh)) return 'tailGlow';
  if (/^numberplate/.test(material)) return 'plate';
  if (/^wheel_tire/.test(material)) return 'tyre';
  if (/^wheel_rim/.test(material)) return 'rim';
  return material;
}

/** Least squares: the windscreen of a car as the curve `screenZ` uses. */
function paneOf(b: Batch | undefined): Pane | null {
  const rows: number[][] = [];
  for (let i = 0; b && i < b.position.length; i += 3) {
    const [x, y, z] = b.position.slice(i, i + 3), n = b.normal.slice(i, i + 3);
    if (Math.abs(n[2]) > 0.3 && Math.abs(n[1]) > 0.3 && z < 0 && Math.abs(x) < 0.8) rows.push([1, y, y * y, x * x, x * x * y, z, x]);
  }
  if (rows.length < 12) return null;
  const m = Array.from({ length: 5 }, (_, i) => Array.from({ length: 6 }, (_, j) => rows.reduce((s, r) => s + r[i] * r[j], 0) + (i === j ? 1e-7 : 0)));
  for (let i = 0; i < 5; i++) {
    let p = i;
    for (let r = i + 1; r < 5; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = 0; r < 5; r++) if (r !== i) {
      const f = m[r][i] / m[i][i];
      for (let c = i; c < 6; c++) m[r][c] -= f * m[i][c];
    }
  }
  const ys = rows.map((r) => r[1]), bottom = Math.min(...ys), top = Math.max(...ys), side = (lo: number, hi: number) => Math.max(...rows.filter((r) => r[1] >= lo && r[1] <= hi).map((r) => Math.abs(r[6])));
  const third = (top - bottom) / 3;
  return { fit: m.map((r, i) => r[5] / r[i]), bottom: bottom + 0.012, top: top - 0.012, wide: [side(bottom, bottom + third) - 0.015, side(top - third, top) - 0.015] };
}

/** Adds one mesh to a batch, in car space. */
function pour(b: Batch, g: THREE.BufferGeometry, m: THREE.Matrix4, from: THREE.Vector3): void {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv'), c = g.getAttribute('color');
  const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m), base = b.position.length / 3, flip = m.determinant() < 0;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(m).sub(from);
    b.position.push(v.x, v.y, v.z);
    v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
    b.normal.push(v.x, v.y, v.z);
    b.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    b.color.push(...(c ? [c.getX(i), c.getY(i), c.getZ(i)] : [1, 1, 1]));
  }
  const index = g.index, count = index ? index.count : p.count, at = (i: number) => base + (index ? index.getX(i) : i);
  for (let i = 0; i < count; i += 3) b.index.push(at(i), at(flip ? i + 2 : i + 1), at(flip ? i + 1 : i + 2));
}

function meshOf(b: Batch, material: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.color, 3));
  g.setIndex(b.index);
  const mesh = new THREE.Mesh(g, material), clear = material.transparent;
  mesh.name = b.kind;
  mesh.castShadow = !clear;
  mesh.receiveShadow = !clear;
  mesh.renderOrder = clear ? 6 : 0;
  return mesh;
}

/**
 * Loads a car model the player keeps on their own disk. Null when there is no
 * such file: a dev server answers a missing file with the start page, so the
 * first bytes decide, not the status.
 */
export async function loadDonor(url: string, own: CarMaterials, radius: number, night: NightLights, wear: Wear): Promise<DonorCar | null> {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) return null;
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength < 20 || new DataView(bytes).getUint32(0, false) !== 0x676c5446) return null;
  const { scene } = await new GLTFLoader().parseAsync(bytes, '');
  scene.rotation.y = Math.PI; // the model looks along +z
  scene.updateMatrixWorld(true);

  const meshes: { mesh: THREE.Mesh; name: string; corner: number }[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = `${mesh.parent?.name ?? ''} ${mesh.name}`, w = /wheel_([FR])([LR])_/.exec(name);
    meshes.push({ mesh, name, corner: w ? (w[1] === 'F' ? 0 : 2) + (w[2] === 'L' ? 0 : 1) : -1 });
  });
  // The tyres tell where the axles and the ground are.
  const box = new THREE.Box3(), hubs = [0, 1, 2, 3].map((i) => {
    box.makeEmpty();
    for (const m of meshes) if (m.corner === i && kindOf(m.name, (m.mesh.material as THREE.Material).name) === 'tyre') box.expandByObject(m.mesh, true);
    return box.isEmpty() ? null : box.getCenter(new THREE.Vector3());
  });
  if (hubs.some((h) => !h)) return null;
  const hub = hubs as THREE.Vector3[];
  // Left and right by where they are, not by what they are called.
  const order = [0, 1, 2, 3].map((slot) => hub.reduce((best, h, i) => {
    const want = (h.x > 0 ? 1 : 0) + (h.z > 0 ? 2 : 0);
    return want === slot ? i : best;
  }, 0));
  const mid = hub.reduce((s, h) => s.add(h), new THREE.Vector3()).multiplyScalar(0.25), origin = new THREE.Vector3(mid.x, mid.y - radius, mid.z);
  const track = hub.reduce((s, h) => s + Math.abs(h.x - mid.x), 0) / 4, base = hub.reduce((s, h) => s + Math.abs(h.z - mid.z), 0) / 4;

  const body = new Map<string, Batch>(), wheels = [0, 1, 2, 3].map(() => new Map<string, Batch>());
  let plateAt = new THREE.Vector3(0, 0.6, 2.1);
  const front = new THREE.Box3();
  for (const { mesh, name, corner } of meshes) {
    const source = mesh.material as THREE.Material;
    let kind = kindOf(name, source.name), at = corner;
    if (kind === 'plate') {
      plateAt = box.setFromObject(mesh, true).getCenter(new THREE.Vector3()).sub(origin);
      plateAt.z = box.max.z - origin.z;
      continue;
    }
    if (/rotor/.test(name)) {
      box.setFromObject(mesh, true).getCenter(mid);
      at = hub.reduce((best, h, i) => (h.distanceToSquared(mid) < hub[best].distanceToSquared(mid) ? i : best), 0);
      kind = 'rotor';
    }
    if (/bumper_front/.test(name) && kind === 'paint') front.setFromObject(mesh, true);
    const into = at < 0 ? body : wheels[order.indexOf(at)];
    let b = into.get(kind);
    if (!b) into.set(kind, (b = { material: source, position: [], normal: [], uv: [], color: [], index: [], kind }));
    pour(b, mesh.geometry, mesh.matrixWorld, at < 0 ? origin : hub[at]);
  }

  const lamps: DonorLamps = { head: [], headGlow: [], tail: [], tailGlow: [], brakeGlow: [] };
  const glow = (src: THREE.Material) => {
    const s = src as THREE.MeshStandardMaterial;
    return new THREE.MeshBasicMaterial({ map: s.emissiveMap ?? s.map, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: true });
  };
  /** Plain textured parts, re-lit the way everything here is lit. */
  const textured = (src: THREE.Material, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const s = src as THREE.MeshStandardMaterial;
    return new THREE.MeshStandardMaterial({
      color: s.color, map: s.map, normalMap: s.normalMap, normalScale: s.normalScale, roughness: Math.max(s.roughness, 0.12), metalness: s.metalness, roughnessMap: s.roughnessMap, metalnessMap: s.metalnessMap,
      vertexColors: true, transparent: s.transparent, alphaTest: s.alphaTest, depthWrite: !s.transparent, side: s.side, ...extra,
    });
  };
  const paint = own.paint.clone() as THREE.MeshPhysicalMaterial, trim = own.trim.clone();
  grime(paint, { dirt: 0.72, night, wear, cover: true });
  grime(trim, { dirt: 0.72, night, wear });
  const made = new Map<string, THREE.Material>();
  const materialFor = (b: Batch): THREE.Material => {
    const old = made.get(b.kind);
    if (old) return old;
    let m: THREE.Material;
    if (b.kind === 'paint') m = paint;
    else if (b.kind === 'trim') m = trim;
    else if (b.kind === 'chrome' || b.kind === 'glass') m = own[b.kind];
    else if (b.kind === 'lens') m = own.lens;
    else if (b.kind === 'black') m = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.08, vertexColors: true });
    else if (b.kind === 'headGlow' || b.kind === 'tailGlow' || b.kind === 'brakeGlow') lamps[b.kind].push((m = glow(b.material)) as THREE.MeshBasicMaterial);
    else {
      const t = textured(b.material);
      if (/^headlight/.test(b.kind)) {
        Object.assign(t, { emissiveMap: t.map, emissive: new THREE.Color(0xfff1d6), emissiveIntensity: 0 });
        lamps.head.push(t);
      } else if (/^taillight/.test(b.kind)) {
        Object.assign(t, { emissiveMap: t.map, emissive: new THREE.Color(0xff5a48), emissiveIntensity: 0 });
        lamps.tail.push(t);
      }
      grime(t, { dirt: /interior|headlight|badging/.test(b.kind) ? 0 : 0.4, night, wear });
      m = t;
    }
    made.set(b.kind, m);
    return m;
  };

  const out: DonorCar = {
    body: new THREE.Group(), glass: new THREE.Group(), wheels: [], track, base, lamps, pane: paneOf(body.get('glass')),
    top: CarTop.of([...body.values()].filter((b) => !/Glow/.test(b.kind)).map((b) => ({ position: b.position, index: b.index, holds: b.kind === 'paint' })), -0.5),
    plates: [[front.isEmpty() ? 0.42 : front.min.y - origin.y + 0.235, front.min.z - origin.z - 0.012], [plateAt.y, plateAt.z + 0.006]],
  };
  for (const b of body.values()) (b.kind === 'glass' ? out.glass : out.body).add(meshOf(b, materialFor(b)));
  wheels.forEach((set, i) => {
    const g = new THREE.Group();
    for (const b of set.values()) {
      const m = textured(b.material, b.kind === 'rim' ? { roughness: 0.4, metalness: 0.6, color: 0xa9aeb2, vertexColors: false } : b.kind === 'tyre' ? { roughness: 0.9, metalness: 0 } : {});
      if (b.kind === 'rim') m.map = null;
      grime(m, { dirt: 0.6, night, wear, wheel: i, radius });
      g.add(meshOf(b, m));
    }
    out.wheels.push(g);
  });
  return out;
}
