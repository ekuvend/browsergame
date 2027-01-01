import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A full shopping bag, hung by its handles at the origin. Metres. */
export function bagGeometry(): THREE.BufferGeometry {
  const sack = new THREE.BoxGeometry(0.13, 0.3, 0.3, 3, 5, 5).translate(0, -0.33, 0), p = sack.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), up = (y + 0.48) / 0.3;
    // Heavy at the bottom, drawn together at the handles, with creases.
    const wide = 1.12 - 0.5 * up * up, long = 1.05 - 0.3 * up * up, crease = 0.008 * Math.sin(z * 55 + y * 31) * (0.4 + up);
    const corner = 1 - 0.14 * Math.min(1, Math.abs(x) / 0.065) * Math.min(1, Math.abs(z) / 0.15);
    p.setXYZ(i, (x * wide + crease) * corner, y - 0.018 * (1 - up) * (1 - (z / 0.15) ** 2), z * long * corner);
  }
  const parts = [sack];
  for (const s of [-1, 1]) {
    const path = new THREE.CatmullRomCurve3([[s * 0.035, -0.19, -0.075], [s * 0.02, -0.06, -0.035], [s * 0.004, 0.005, 0], [s * 0.02, -0.06, 0.035], [s * 0.035, -0.19, 0.075]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    parts.push(new THREE.TubeGeometry(path, 8, 0.005, 3) as unknown as THREE.BoxGeometry);
  }
  const g = mergeGeometries(parts.map((q) => (q.deleteAttribute('uv'), q)))!;
  g.computeVertexNormals();
  return g;
}

/** Shops' carriers, paper and plastic. */
export const BAGS = [0xd8d4c8, 0x8a6a44, 0xc8382c, 0xe3b21c, 0x2c6b3c, 0x24262b, 0x3558a0].map((c) => new THREE.Color(c));
