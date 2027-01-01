import * as THREE from 'three';

/** What a vertex belongs to. */
export const PART = { bark: 0, twig: 1, bough: 2 } as const;

type V = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export function dice(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Collects tubes and cards. `look` = part, sway 0..1, and for cards the share of snow. */
class Plant {
  position: number[] = [];
  normal: number[] = [];
  uv: number[] = [];
  look: number[] = [];
  index: number[] = [];

  private vertex(p: V, n: V, u: number, v: number, part: number, sway: number, snow: number): number {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.look.push(part, sway, snow);
    return this.position.length / 3 - 1;
  }

  /** Round wood along a path. uv in metres. */
  tube(path: V[], radii: number[], sides: number, sway: number[]): void {
    let side = v3(1, 0, 0), along = 0, before = -1;
    path.forEach((p, i) => {
      const t = v3().subVectors(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]).normalize();
      side = side.addScaledVector(t, -side.dot(t));
      if (side.lengthSq() < 1e-4) side = v3(0, 0, 1).addScaledVector(t, -t.z);
      side.normalize();
      const up = v3().crossVectors(t, side);
      if (i) along += p.distanceTo(path[i - 1]);
      const first = this.position.length / 3;
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2, n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
        this.vertex(p.clone().addScaledVector(n, radii[i]), n, a * Math.max(radii[0], 0.03), along, PART.bark, sway[i], 1);
      }
      if (before >= 0)
        for (let k = 0; k < sides; k++) this.index.push(before + k, before + k + 1, first + k, before + k + 1, first + k + 1, first + k);
      before = first;
    });
  }

  /** A strip of picture along a path, `wide` across it. Lit as part of a round crown. */
  strip(path: V[], across: V, wide: number, part: number, heart: V, sway: number[], snow: number, u: [number, number]): void {
    path.forEach((p, i) => {
      const t = i / (path.length - 1);
      for (const s of [-1, 1]) {
        const q = p.clone().addScaledVector(across, (s * wide) / 2);
        this.vertex(q, v3().subVectors(q, heart).normalize().add(v3(0, 0.6, 0)).normalize(), u[0] + (u[1] - u[0]) * t, (s + 1) / 2, part, sway[i], snow);
      }
      if (i) {
        const o = this.position.length / 3 - 4;
        this.index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    });
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('look', new THREE.Float32BufferAttribute(this.look, 3));
    g.setIndex(this.index);
    return g;
  }
}

/** One level of branching: how many, how long, how thick, how round. */
interface Level { kids: number; length: number; radius: number; sides: number; bends: number; spread: number; from: number; rise: number }

/** A leafless town tree, 10.5 m high. The lowest limb leaves the trunk at 3 m, so that cars pass. */
export function bareTree(seed: number, shape: { crown: number; spread: number; rise: number }): THREE.BufferGeometry {
  const rnd = dice(seed), plant = new Plant(), heart = v3(0, 6.3, 0), TOP = 10.5;
  const levels: Level[] = [
    { kids: 9, length: 7.2, radius: 0.17, sides: 9, bends: 7, spread: 0, from: 0.40, rise: 0 },
    { kids: 5, length: 3.3 * shape.crown, radius: 0.068, sides: 6, bends: 5, spread: shape.spread, from: 0.28, rise: shape.rise },
    { kids: 4, length: 1.75 * shape.crown, radius: 0.027, sides: 4, bends: 3, spread: 0.75, from: 0.25, rise: 0.10 },
    { kids: 0, length: 0.95, radius: 0.012, sides: 3, bends: 2, spread: 0.7, from: 0.2, rise: 0.05 },
  ];
  const grow = (at: V, dir: V, depth: number, scale: number): void => {
    const l = levels[depth], n = l.bends, step = (l.length * scale) / n, path = [at.clone()], d = dir.clone();
    for (let i = 0; i < n; i++) {
      d.add(v3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(depth ? 0.34 : 0.16)).add(v3(0, l.rise, 0)).normalize();
      path.push(path[i].clone().addScaledVector(d, step));
    }
    const r0 = l.radius * (0.65 + 0.35 * scale), radii = path.map((_, i) => Math.max(r0 * (1 - 0.72 * (i / n)), 0.006));
    if (!depth) radii[0] *= 1.45;
    const sway = path.map((p) => Math.min(1, Math.max(0, (p.y - 2) / 9)) * (0.25 + 0.25 * depth));
    plant.tube(path, radii, l.sides, sway);
    const along = (t: number) => {
      const i = Math.min(n - 1, Math.floor(t * n));
      return { p: path[i].clone().lerp(path[i + 1], t * n - i), d: path[i + 1].clone().sub(path[i]).normalize() };
    };
    for (let k = 0; k < l.kids; k++) {
      const t = l.from + (1 - l.from) * ((k + 0.3 + 0.6 * rnd()) / l.kids), { p, d: on } = along(Math.min(t, 0.995)), next = levels[depth + 1];
      const turn = k * 2.4 + rnd() * 0.9, side = v3(Math.cos(turn), 0.1, Math.sin(turn)).addScaledVector(on, -on.dot(v3(Math.cos(turn), 0.1, Math.sin(turn)))).normalize();
      const open = next.spread * (1 - 0.45 * (depth ? 0 : (t - l.from) / (1 - l.from)));
      const out = on.clone().multiplyScalar(Math.cos(open)).addScaledVector(side, Math.sin(open)).normalize();
      if (p.y < 3.4 && out.y < 0.1) out.y = 0.1;
      const room = depth ? 1 : 1.05 - 0.55 * ((t - l.from) / (1 - l.from));
      grow(p, out.normalize(), depth + 1, scale * room * (0.8 + 0.35 * rnd()));
    }
    // Fine twigs are a picture: a spray at the end and one on the way.
    if (depth >= 2)
      for (const t of depth === 3 ? [0.35, 0.8] : [0.97]) {
        const { p, d: on } = along(t), long = 0.95 + 0.5 * rnd();
        const way = on.clone().add(v3(rnd() - 0.5, rnd() * 0.3, rnd() - 0.5)).normalize(), end = p.clone().addScaledVector(way, long);
        const a = v3().crossVectors(way, v3(rnd() - 0.5, 1, rnd() - 0.5)).normalize();
        const s = Math.min(1, Math.max(0, p.y / 9));
        plant.strip([p, end], a, long * 0.95, PART.twig, heart, [s * 0.8, s], 1, [0, 0.5]);
      }
  };
  grow(v3(0, -0.15, 0), v3(0, 1, 0), 0, 1);
  const g = plant.build(), p = g.attributes.position;
  g.computeBoundingBox();
  // Bring every kind to the same height; the trunk keeps its foot.
  const k = TOP / g.boundingBox!.max.y;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  return g;
}

/** Spruce, 10 m, boughs to the ground. */
export function spruceTree(seed: number, width: number): THREE.BufferGeometry {
  const rnd = dice(seed), plant = new Plant(), H = 10;
  const trunk = [0, 2, 4, 6, 8, H - 0.15].map((y) => v3(0, y - 0.1, 0));
  plant.tube(trunk, trunk.map((p) => 0.14 * (1 - p.y / H) + 0.012), 7, trunk.map((p) => (p.y / H) * 0.3));
  for (let y = 0.75, ring = 0; y < H - 0.25; y += 0.30 + 0.16 * (1 - y / H), ring++) {
    const share = 1 - y / H, reach = (0.16 + width * share ** 0.82) * (0.88 + 0.24 * rnd()), n = Math.round(4 + 4 * share);
    for (let k = 0; k < n; k++) {
      const a = ring * 1.1 + ((k + 0.5 * rnd()) / n) * Math.PI * 2, out = v3(Math.cos(a), 0, Math.sin(a)), across = v3(-out.z, 0, out.x);
      const long = reach * (0.78 + 0.34 * rnd()), droop = 0.30 + 0.22 * rnd() - 0.55 * (1 - share) ** 3, y0 = y + 0.1 * rnd();
      const path = [0.02, 0.4, 0.75, 1].map((t) => out.clone().multiplyScalar(long * t).setY(y0 - droop * long * t * (1.25 - 0.5 * t)));
      const sway = [0, 0.15, 0.35, 0.6].map((s) => s * (0.5 + 0.5 * (y / H)));
      const heart = v3(0, y0 - 0.9, 0);
      plant.strip(path, across, long * 0.74, PART.bough, heart, sway, 1, [0.5, 1]);
      // Needles that hang below the bough.
      const low = path.map((p, i) => p.clone().add(v3(0, -0.10 - 0.05 * i, 0)));
      plant.strip(low, v3(0, 1, 0).addScaledVector(out, 0.35).normalize(), Math.min(0.62, long * 0.42), PART.bough, heart, sway, 0.15, [0.5, 1]);
    }
  }
  plant.strip([v3(0, H - 0.7, 0), v3(0, H, 0)], v3(1, 0, 0), 0.28, PART.bough, v3(0, H - 1, 0), [0.5, 0.6], 0.5, [0.5, 1]);
  return plant.build();
}

/** A shrub about 1.5 m high: many stems from one foot, snow on top. */
export function shrub(seed: number): THREE.BufferGeometry {
  const rnd = dice(seed), plant = new Plant(), heart = v3(0, 0.45, 0);
  for (let s = 0; s < 11; s++) {
    const a = s * 2.4 + rnd(), lean = 0.18 + 0.75 * rnd(), d = v3(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize(), long = 0.75 + 0.55 * rnd();
    const path = [0, 0.5, 1].map((t) => v3(Math.cos(a) * 0.1, -0.15, Math.sin(a) * 0.1).addScaledVector(d, long * t).add(v3(0, -0.08 * t * t, 0)));
    plant.tube(path, [0.016, 0.011, 0.006], 3, [0, 0.2, 0.4]);
    for (const t of [0.35, 0.65, 0.95]) {
      const p = path[0].clone().lerp(path[2], t), way = d.clone().add(v3(rnd() - 0.5, rnd() * 0.3, rnd() - 0.5).multiplyScalar(1.3)).normalize(), l = 0.6 + 0.35 * rnd();
      plant.strip([p, p.clone().addScaledVector(way, l)], v3().crossVectors(way, v3(rnd() - 0.5, 0.6, rnd() - 0.5)).normalize(), l * 0.9, PART.twig, heart, [0.3, 0.7], 1, [0, 0.5]);
    }
  }
  return plant.build();
}

/** Left half: a spray of twigs, root at the left. Right half: a spruce bough. Snow lies in the blue channel. */
export function foliagePicture(): THREE.Texture {
  const s = 512, canvas = new OffscreenCanvas(s * 2, s), g = canvas.getContext('2d', { willReadFrequently: true })!;
  const rnd = dice(7);
  g.lineCap = 'round';
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, c: string) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  };
  // Red = brightness, green = part of the height, blue = snow.
  const twig = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    for (let k = 0; k < 4; k++) {
      const x1 = x + (Math.cos(a) * len) / 4, y1 = y + (Math.sin(a) * len) / 4;
      if (x1 > s - 6 || y1 < 6 || y1 > s - 6 || x1 < 2) return;
      line(x, y, x1, y1, Math.max(w, 2.2), `rgb(${100 + 60 * rnd()},0,0)`);
      if (rnd() < 0.62) line(x, y - w * 0.3, x1, y1 - w * 0.3, Math.max(w * 0.7, 1.8), 'rgb(200,0,255)');
      if (depth < 3) twig(x1, y1, a + (k % 2 ? 1 : -1) * (0.45 + 0.35 * rnd()), len * (0.42 + 0.2 * rnd()), w * 0.62, depth + 1);
      x = x1;
      y = y1;
      a += (rnd() - 0.5) * 0.28;
      w *= 0.9;
    }
  };
  for (const a of [0, 0.34, -0.36, 0.1]) twig(4, s / 2, a, s * (0.97 - Math.abs(a) * 0.35), 8, 0);

  const X = s, needle = (x: number, y: number, a: number, len: number) => line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 2.4, `rgb(${70 + 110 * rnd()},255,0)`);
  for (let t = 0.02; t < 0.97; t += 0.022)
    for (const side of [-1, 1]) {
      const x0 = X + t * s, y0 = s / 2, a = side * (0.62 + 0.25 * rnd()), len = s * 0.5 * (1 - t) ** 0.6 * Math.min(1, 0.45 + t * 2.4) * (0.78 + 0.3 * rnd());
      for (let d = 0; d < len; d += 4.2) {
        const x = x0 + Math.cos(a) * d, y = y0 + Math.sin(a) * d;
        if (x > X + s - 14 || y < 12 || y > s - 12) break;
        needle(x, y, a + 0.55 + 0.3 * rnd(), 13 + 6 * rnd());
        needle(x, y, a - 0.55 - 0.3 * rnd(), 13 + 6 * rnd());
      }
    }
  const px = g.getImageData(0, 0, s * 2, s).data;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 8) px.set([110, (i / 4) % (s * 2) < s ? 0 : 255, 40, 0], i);
  const t = new THREE.DataTexture(px, s * 2, s);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
