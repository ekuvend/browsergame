import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vehicle } from './Vehicle';
import type { VehicleSpec } from './VehicleSpec';

/** Simple boxy saloon built from the spec's sizes. Swap for a glTF later. */
function bodyShape(s: VehicleSpec): THREE.Shape {
  // Side view: x = toward the nose, y = up from the ground.
  const f = s.axleFront, r = -s.axleRear, a = s.wheel.radius + 0.055, L = s.body.length / 2, y = 0.2;
  const shape = new THREE.Shape();
  shape.moveTo(-L + 0.05, 0.3);
  shape.lineTo(r - a, y);
  shape.absarc(r, s.wheel.radius, a, Math.PI + 0.32, -0.32, true);
  shape.lineTo(f - a, y);
  shape.absarc(f, s.wheel.radius, a, Math.PI + 0.32, -0.32, true);
  shape.lineTo(L - 0.04, 0.28);
  shape.lineTo(L, 0.5);
  shape.lineTo(L - 0.06, 0.74);
  shape.lineTo(0.78, 0.89);
  shape.lineTo(-1.3, 0.92);
  shape.lineTo(-L + 0.03, 0.88);
  shape.lineTo(-L, 0.52);
  shape.closePath();
  return shape;
}

const CABIN: [x: number, y: number, half: number][] = [[0.86, 0.87, 0.74], [0.2, 1.33, 0.56], [-0.88, 1.33, 0.56], [-1.48, 0.9, 0.74]];

/** Greenhouse as a tapered loft. `grow` pushes pillars past the glass. */
function cabin(): { glass: THREE.BufferGeometry; roof: THREE.BufferGeometry; pillars: THREE.BufferGeometry } {
  const quad = (p: number[][]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...p[0], ...p[2], ...p[1], ...p[0], ...p[3], ...p[2]], 3));
    g.computeVertexNormals();
    return g;
  };
  const [a, b, c, d] = CABIN;
  const P = ([x, y, h]: [number, number, number], s: number) => [s * h, y, -x];
  const glass = mergeGeometries([
    quad([P(a, 1), P(b, 1), P(b, -1), P(a, -1)]), quad([P(d, -1), P(c, -1), P(c, 1), P(d, 1)]),
    quad([P(a, 1), P(d, 1), P(c, 1), P(b, 1)]), quad([P(a, -1), P(b, -1), P(c, -1), P(d, -1)]),
  ]);
  const roof = new THREE.BoxGeometry(1.16, 0.05, b[0] - c[0] + 0.1).translate(0, 1.345, -(b[0] + c[0]) / 2);
  const bar = (p: number[], q: number[], w: number) => {
    const u = new THREE.Vector3(...p), v = new THREE.Vector3(...q), dir = v.clone().sub(u);
    const g = new THREE.BoxGeometry(w, dir.length(), w);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    return g.translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
  };
  const pillars = mergeGeometries([1, -1].flatMap((s) => [
    bar(P(a, s), P(b, s), 0.06), bar(P(c, s), P(d, s), 0.11),
    bar(P([-0.28, 0.88, 0.75], s), P([-0.3, 1.33, 0.565], s), 0.07), bar(P(b, s), P(c, s), 0.05),
  ]));
  return { glass, roof, pillars };
}

export class VehicleView {
  readonly group = new THREE.Group();
  private wheels: THREE.Group[] = [];
  private brakeLights: THREE.MeshStandardMaterial;
  private reverseLights: THREE.MeshStandardMaterial;

  /** Soft contact shadow. The sun shadow is missing in shade; this is not. */
  private contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    vertexShader: 'varying vec2 u; void main() { u = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 u; void main() { vec2 a = smoothstep(1.0, 0.55, abs(u)); gl_FragColor = vec4(0.05, 0.07, 0.11, 0.62 * a.x * a.y); }',
  }));

  constructor(private vehicle: Vehicle) {
    const s = vehicle.spec, W = s.body.width;
    const bevel = 0.05, L = s.body.length / 2 + bevel; // the bevel grows the outline
    const shell = new THREE.Group();
    shell.position.y = -s.comHeight;
    this.group.add(shell);

    const paint = new THREE.MeshStandardMaterial({ color: s.paint, roughness: 0.45, metalness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.8 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0d1318, roughness: 0.12, metalness: 0.4 });
    const snow = new THREE.MeshStandardMaterial({ color: 0xe8eef6, roughness: 1 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.35, metalness: 0.8 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      shell.add(mesh);
      return mesh;
    };
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

    add(new THREE.ExtrudeGeometry(bodyShape(s), { depth: W - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 10 })
      .translate(0, 0, -(W - bevel * 2) / 2).rotateY(Math.PI / 2), paint);
    // Dark filling so you cannot look through the wheel arches.
    add(box(W - 0.5, 0.42, s.body.length - 0.5, 0, 0.46, 0), dark);
    const { glass, roof, pillars } = cabin();
    add(glass, glassMat);
    add(roof, paint);
    add(pillars, paint);
    add(box(W + 0.03, 0.13, 0.12, 0, 0.42, -L - 0.03), dark);
    add(box(W + 0.03, 0.13, 0.12, 0, 0.44, L + 0.03), dark);
    add(box(1.0, 0.13, 0.03, 0, 0.63, -L + 0.02), dark);
    add(box(0.5, 0.11, 0.02, 0, 0.42, -L - 0.1), chrome);
    add(box(0.5, 0.11, 0.02, 0, 0.6, L + 0.02), chrome);
    // A lazy owner: snow left on roof, bonnet and boot.
    add(box(0.96, 0.05, 0.86, 0, 1.385, 0.34), snow);
    add(box(1.0, 0.035, 0.3, 0, 0.965, 1.84), snow);
    add(box(1.1, 0.04, 0.42, 0.05, 0.925, -1.25).rotateX(-0.085), snow);

    const lamp = (color: number, glow: number) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.3 });
    const head = lamp(0xfff0cf, 1.4);
    this.brakeLights = lamp(0xb01210, 0.35);
    this.reverseLights = lamp(0xd8dde2, 0);
    for (const x of [-1, 1]) {
      add(box(0.24, 0.13, 0.04, x * 0.64, 0.63, -L + 0.02), head);
      add(box(0.32, 0.14, 0.04, x * 0.6, 0.66, L - 0.0), this.brakeLights);
      add(box(0.12, 0.08, 0.045, x * 0.36, 0.66, L - 0.0), this.reverseLights);
      add(box(0.16, 0.1, 0.1, x * (W / 2 + 0.06), 0.96, -0.62), dark);
    }

    this.contact.scale.set(W * 1.35, 1, L * 2.2);
    this.group.add(this.contact);

    const tyre = new THREE.CylinderGeometry(s.wheel.radius, s.wheel.radius, s.wheel.width, 22).rotateZ(Math.PI / 2);
    const rim = mergeGeometries([
      new THREE.CylinderGeometry(s.wheel.radius * 0.64, s.wheel.radius * 0.64, s.wheel.width + 0.012, 14).rotateZ(Math.PI / 2),
    ]);
    const spokes = mergeGeometries([0, 1, 2, 3, 4].map((i) =>
      new THREE.BoxGeometry(s.wheel.width + 0.022, s.wheel.radius * 0.5, 0.05)
        .translate(0, s.wheel.radius * 0.34, 0).rotateX((i * Math.PI * 2) / 5)));
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      for (const [geo, mat] of [[tyre, dark], [rim, new THREE.MeshStandardMaterial({ color: 0x33363a, roughness: 0.7 })], [spokes, chrome]] as const) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        g.add(mesh);
      }
      this.wheels.push(g);
      this.group.add(g);
    }
  }

  update(alpha: number): void {
    const v = this.vehicle;
    v.pose(alpha, this.group.position, this.group.quaternion);
    v.wheels.forEach((w, i) => {
      const g = this.wheels[i];
      g.position.copy(w.mount);
      g.position.y -= v.spec.suspension.travel - w.compression;
      g.rotation.set(-w.angle, -w.steer, 0, 'YXZ');
    });
    const lift = v.wheels.reduce((s, w) => s + w.compression, 0) / 4;
    this.contact.position.y = v.wheels[0].mount.y - v.spec.suspension.travel + lift - v.spec.wheel.radius + 0.015;
    this.contact.visible = v.grounded > 1;
    const back = v.drivetrain.gear < 0;
    const braking = back ? v.controls.throttle > 0.1 : v.controls.brake > 0.1;
    this.brakeLights.emissiveIntensity = braking ? 3 : 0.35;
    this.reverseLights.emissiveIntensity = back ? 1.5 : 0;
  }
}
