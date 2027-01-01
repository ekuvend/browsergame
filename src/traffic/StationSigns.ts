import * as THREE from 'three';
import type { NightLights } from '../render/NightLights';
import type { StationSign } from './Trains';

const W = 2.6, H = 0.56, ROW = 64, WIDE = ROW * (W / H), FAR = 260;

/** Name boards of the halts: one picture with all names, one mesh. Look and lettering are ours. */
export class StationSigns {
  private mesh: THREE.Mesh | null = null;
  private posts: THREE.InstancedMesh | null = null;

  constructor(private scene: THREE.Scene, private night: NightLights) {}

  lay(signs: StationSign[]): void {
    if (!signs.length) return;
    const names = [...new Set(signs.map((s) => s.name))], c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = Math.round(WIDE);
    c.height = names.length * ROW;
    g.fillStyle = '#16305e';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#f2f4f6';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '600 42px Arial, sans-serif';
    for (const [i, n] of names.entries()) g.fillText(n, c.width / 2, (i + 0.53) * ROW, c.width - 24);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const p: number[] = [], n: number[] = [], uv: number[] = [], index: number[] = [];
    for (const s of signs) {
      const row = names.indexOf(s.name), low = 1 - (row + 1) / names.length, top = 1 - row / names.length;
      for (const f of [1, -1]) {
        // To the right for whoever reads it.
        const rx = s.uz * f, rz = -s.ux * f, o = p.length / 3, x = s.x + s.ux * f * 0.03, z = s.z + s.uz * f * 0.03;
        for (const [a, b] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
          p.push(x + (rx * a * W) / 2, s.y + 2.35 + b * H, z + (rz * a * W) / 2);
          n.push(s.ux * f, 0, s.uz * f);
          uv.push(a < 0 ? 0 : 1, b ? top : low);
        }
        index.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
    }
    const geo = new THREE.BufferGeometry().setIndex(index);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const board = new THREE.MeshStandardMaterial({ map, roughness: 0.45 }), steel = new THREE.MeshStandardMaterial({ color: 0x5b6166, roughness: 0.6, metalness: 0.4 });
    for (const m of [board, steel]) {
      m.onBeforeCompile = (s) => this.night.patch(s);
      m.customProgramCacheKey = () => 'station';
    }
    this.mesh = new THREE.Mesh(geo, board);
    this.posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 2.95, 8).translate(0, 1.45, 0), steel, signs.length * 2);
    const at = new THREE.Matrix4();
    for (const [i, s] of signs.entries()) for (const k of [0, 1]) this.posts.setMatrixAt(i * 2 + k, at.makeTranslation(s.x + s.uz * (k - 0.5) * (W - 0.3), s.y, s.z - s.ux * (k - 0.5) * (W - 0.3)));
    for (const m of [this.mesh, this.posts]) {
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
    }
    this.posts.computeBoundingSphere();
    this.signs = signs;
  }

  private signs: StationSign[] = [];

  /** Hidden where no halt is near: most of the town has none. */
  update(eye: THREE.Vector3): void {
    if (!this.mesh || !this.posts) return;
    this.mesh.visible = this.posts.visible = this.signs.some((s) => Math.hypot(s.x - eye.x, s.z - eye.z) < FAR);
  }
}
