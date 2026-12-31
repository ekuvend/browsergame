import * as THREE from 'three';
import { skyUniforms } from '../render/atmosphere';
import { PUFF_GLSL, puffQuads, WIND } from './puff';

const PUFFS = 16;
let quads: THREE.InstancedBufferGeometry | null = null;

/** Smoke of wood stoves. Each plume loops by itself: the shader needs the time and the place, nothing else. */
export function createSmokeMaterial(): THREE.ShaderMaterial {
  const { uSkyTime, uHorizon, uZenith, uTown, uSunDir, uSunCol } = skyUniforms;
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uSkyTime, uHorizon, uZenith, uTown, uSunDir, uSunCol, wind: { value: new THREE.Vector2(WIND.x, WIND.z) } },
    vertexShader: `attribute vec3 stack; uniform float uSkyTime; uniform vec2 wind; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uTown;
      varying vec2 u; varying vec3 lit; varying float a; varying float seed; varying float k;
      void main() {
        vec3 at = (modelMatrix * vec4(stack, 1.0)).xyz;
        float own = fract(sin(dot(at.xz, vec2(12.99, 78.23))) * 43758.5), life = 9.0 + own * 4.0;
        float turn = uSkyTime / life + position.z + own; k = fract(turn);
        seed = fract(floor(turn) * 0.618 + position.z * 7.1 + own);
        float t = k * life;
        // Up while warm, then along with the wind; still air lets it stand taller.
        at.y += 1.5 * (1.0 - exp(-t * 0.55)) / 0.55 + t * 0.22;
        at.xz += wind * (1.5 + own) * (t - (1.0 - exp(-t * 0.5)) / 0.5) * 0.9;
        at += (vec3(seed, fract(seed * 7.0), fract(seed * 13.0)) - 0.5) * (0.1 + t * 0.16);
        float size = 0.3 + 2.3 * pow(k, 0.8), c = cos(seed * 6.3 + k), s = sin(seed * 6.3 + k);
        vec4 v = viewMatrix * vec4(at, 1.0);
        u = position.xy;
        v.xy += mat2(c, s, -s, c) * position.xy * size;
        gl_Position = projectionMatrix * v;
        vec3 to = normalize(at - cameraPosition);
        lit = (uHorizon * 0.75 + uZenith * 0.35 + uTown * 0.6) * mix(0.42, 0.85, k) + uSunCol * (0.08 + 0.40 * pow(max(dot(to, uSunDir), 0.0), 5.0));
        a = (0.75 + 0.25 * own) * pow(1.0 - k, 1.1) * smoothstep(0.0, 0.05, k) * smoothstep(520.0, 260.0, -v.z);
      }`,
    fragmentShader: `varying vec2 u; varying vec3 lit; varying float a; varying float seed; varying float k; ${PUFF_GLSL}
      void main() {
        gl_FragColor = vec4(lit, a * puff(u, seed, k));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** The plumes of one chunk. `at`: x, y, z of each chimney mouth. */
export function smokeMesh(at: Float32Array, material: THREE.Material): THREE.Mesh {
  quads ??= puffQuads(PUFFS);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', quads.getAttribute('position'));
  g.setIndex(quads.index);
  g.setAttribute('stack', new THREE.InstancedBufferAttribute(at, 3));
  g.instanceCount = at.length / 3;
  const box = new THREE.Box3().setFromArray(at);
  box.min.addScalar(-4);
  box.max.add(new THREE.Vector3(24, 14, 14));
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  const mesh = new THREE.Mesh(g, material);
  mesh.renderOrder = 6;
  return mesh;
}
