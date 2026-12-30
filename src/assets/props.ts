import * as THREE from 'three';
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
  // Transparent texels are black; give them bark colour so mipmaps do not darken.
  const img = g.getImageData(0, 0, s, s), px = img.data;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 8) px.set([120, 112, 110, 0], i);
  const t = new THREE.DataTexture(px, s, s);
  t.flipY = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function crossedCards(size: number, height: number): THREE.BufferGeometry {
  const cards = [0, Math.PI / 2].map((r) => new THREE.PlaneGeometry(size, height).translate(0, height / 2 - 0.1, 0).rotateY(r));
  const g = mergeGeometries(cards);
  // Light the cards like a soft volume, not like two boards.
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

export function createPropAssets(): Record<string, PropAsset> {
  const painted = new THREE.MeshLambertMaterial({ vertexColors: true });
  const lampMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  // Bright vertex colours (the lamp head) glow.
  lampMat.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>',
      'totalEmissiveRadiance += step(2.0, vColor.r + vColor.g) * vec3(1.6, 1.05, 0.5);');
  };
  const bare = new THREE.MeshLambertMaterial({ map: bareTreeTexture(), alphaTest: 0.28, side: THREE.DoubleSide });

  const cone = (r: number, h: number, y: number, c: number) => paint(new THREE.ConeGeometry(r, h, 7, 1, true).translate(0, y, 0), c);
  const conifer = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.14, 0.2, 1.6, 5, 1, true).translate(0, 0.8, 0), 0x3d3029),
    cone(2.1, 3.6, 2.8, 0x33483f), cone(1.75, 3.4, 4.6, 0x5a6f68), cone(1.3, 3.0, 6.5, 0x8297a0), cone(0.8, 2.6, 8.4, 0xb4c2cc),
  ]);
  const lamp = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.06, 0.1, 8, 6, 1, true).translate(0, 4, 0), 0x565b60),
    box(1.4, 0.07, 0.07, 0.65, 7.95, 0, 0x565b60),
    box(0.6, 0.1, 0.26, 1.4, 7.9, 0, 0xffffc0),
  ]);
  const signal = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.06, 0.07, 3.2, 6, 1, true).translate(0, 1.6, 0), 0x6a6f74),
    box(0.3, 0.95, 0.26, 0, 3.1, 0, 0x16181a),
    box(0.17, 0.17, 0.3, 0, 3.4, 0, 0xb02a20), box(0.17, 0.17, 0.3, 0, 3.1, 0, 0x4a3a14), box(0.17, 0.17, 0.3, 0, 2.8, 0, 0x14402a),
  ]);
  const stop = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.04, 0.04, 2.8, 6, 1, true).translate(0, 1.4, 0), 0x70757a),
    box(0.5, 0.5, 0.05, 0, 2.6, 0, 0x2b62b8),
  ]);
  return {
    tree: { geometry: crossedCards(10.5, 10.5), material: bare, radius: 0.22, range: 900, castShadow: true },
    conifer: { geometry: conifer, material: painted, radius: 0.24, range: 1200, castShadow: true },
    lamp: { geometry: lamp, material: lampMat, radius: 0.11, range: 420, castShadow: true },
    signal: { geometry: signal, material: painted, radius: 0.1, range: 260, castShadow: false },
    bus_stop: { geometry: stop, material: painted, radius: 0.06, range: 220, castShadow: false },
  };
}
