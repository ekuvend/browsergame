import * as THREE from 'three';

/** What street lamps and the player's own lamps add at a point. */
export const NIGHT_GLSL = /* glsl */ `
        uniform sampler2D uLamps; uniform vec4 uLampAt;
        uniform vec3 uBeamPos; uniform vec3 uBeamDir; uniform vec3 uBeamUp; uniform float uBeamOn; uniform vec3 uTail;
        vec3 nightLight(vec3 at, vec3 n) {
          vec3 sum = vec3(0.0);
          if (uLampAt.w > 0.0) {
            vec2 l = texture2D(uLamps, (at.xz - uLampAt.xy) * uLampAt.z + 0.5).xy;
            float up = at.y - l.y;
            sum += vec3(1.0, 0.74, 0.46) * l.x * uLampAt.w * 0.85 * (0.35 + 0.65 * max(n.y, 0.35)) * smoothstep(10.5, 5.0, up);
          }
          if (uBeamOn > 0.0) {
            vec3 to = at - uBeamPos; float d = length(to); vec3 r = to / d;
            float ahead = dot(r, uBeamDir);
            // Tail and brake lamps paint the snow behind.
            vec3 past = at - uBeamPos + uBeamDir * 4.6; float b = max(-dot(past, uBeamDir), 0.0);
            sum += uTail * smoothstep(0.0, 0.7, b) / (0.5 + dot(past, past) * 0.55);
            if (ahead > 0.3) {
              vec3 rightward = cross(uBeamDir, uBeamUp);
              float x = dot(r, rightward) / ahead, y = dot(r, uBeamUp) / ahead;
              // Flat cut-off, lifted to the right where the kerb is.
              float cut = 1.0 - smoothstep(-0.018, 0.012, y - max(x, 0.0) * 0.13 + 0.008);
              float wide = exp(-x * x * 2.6) * 0.55 + exp(-pow(x - 0.05, 2.0) * 22.0);
              float tall = smoothstep(-0.62, -0.05, y);
              float e = uBeamOn * wide * tall * (cut + 0.035) / (0.06 + d * d * 0.0042);
              e = e / (1.0 + e * 0.30); // the eye closes a little
              sum += vec3(1.0, 0.86, 0.66) * e * (0.25 + 0.75 * max(dot(n, -r), 0.0));
            }
          }
          return sum;
        }
        /** What mist at a point throws back of it, seen from anywhere. */
        vec3 nightAir(vec3 at) {
          vec3 sum = vec3(0.0);
          if (uLampAt.w > 0.0) {
            vec2 l = texture2D(uLamps, (at.xz - uLampAt.xy) * uLampAt.z + 0.5).xy; float up = at.y - l.y;
            // Under the mast the cone is narrow at the top and wide at the foot.
            float cone = pow(clamp(l.x, 0.0, 1.5), 1.0 + clamp(up, 0.0, 9.0) * 0.28);
            sum += vec3(1.0, 0.72, 0.43) * cone * uLampAt.w * 0.55 * smoothstep(9.0, 7.0, up) * step(-1.0, up);
          }
          if (uBeamOn > 0.0) {
            vec3 to = at - uBeamPos; float d = length(to); vec3 r = to / max(d, 1e-3); float ahead = dot(r, uBeamDir);
            if (ahead > 0.3) {
              float x = dot(r, cross(uBeamDir, uBeamUp)) / ahead, y = dot(r, uBeamUp) / ahead;
              float e = (exp(-x * x * 2.6) * 0.55 + exp(-pow(x - 0.05, 2.0) * 22.0)) * (1.0 - smoothstep(-0.02, 0.06, y - max(x, 0.0) * 0.13)) * smoothstep(-0.62, -0.05, y);
              sum += vec3(1.0, 0.86, 0.66) * uBeamOn * e * 0.5 / (0.5 + d * d * 0.012);
            }
            vec3 past = at - uBeamPos + uBeamDir * 4.6;
            sum += uTail * step(0.0, -dot(past, uBeamDir)) * 0.25 / (0.4 + dot(past, past));
          }
          return sum;
        }`;

const SIZE = 512, CELL = 2, SPAN = SIZE * CELL;

export interface LampSpot { x: number; y: number; z: number; /** mast height, m */ high: number }

/**
 * Street lamps and the car's headlights, without one Three.js light.
 *
 * Lamps are summed into a texture around the car: how bright, and how high the
 * ground is there. Any number of lamps then costs one texture read. The
 * headlights are one beam worked out in the shader, with the flat cut-off of
 * a real dipped lamp.
 */
export class NightLights {
  readonly uniforms = {
    uLamps: { value: null as unknown as THREE.DataTexture },
    /** centre x, z, 1 / width, strength */
    uLampAt: { value: new THREE.Vector4(0, 0, 1 / SPAN, 0) },
    uBeamPos: { value: new THREE.Vector3() },
    uBeamDir: { value: new THREE.Vector3(0, 0, -1) },
    uBeamUp: { value: new THREE.Vector3(0, 1, 0) },
    uBeamOn: { value: 0 },
    /** Red light behind the car. */
    uTail: { value: new THREE.Vector3() },
  };
  private data = new Uint16Array(SIZE * SIZE * 2);
  private light = new Float32Array(SIZE * SIZE);
  private base = new Float32Array(SIZE * SIZE);
  private texture = new THREE.DataTexture(this.data, SIZE, SIZE, THREE.RGFormat, THREE.HalfFloatType);
  private dirty = true;
  private wait = 0;

  constructor() {
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.uniforms.uLamps.value = this.texture;
  }

  /** Chunks came or went. */
  touch(): void {
    this.dirty = true;
  }

  set night(v: number) {
    this.uniforms.uLampAt.value.w = v * v;
  }

  update(dt: number, x: number, z: number, lamps: (each: (l: LampSpot) => void) => void): void {
    const at = this.uniforms.uLampAt.value;
    this.wait -= dt;
    if (at.w < 0.004 || this.wait > 0) return;
    if (!this.dirty && Math.hypot(x - at.x, z - at.y) < 120) return;
    this.dirty = false;
    this.wait = 0.4;
    at.x = Math.round(x / CELL) * CELL;
    at.y = Math.round(z / CELL) * CELL;
    this.light.fill(0);
    this.base.fill(0);
    const x0 = at.x - SPAN / 2, z0 = at.y - SPAN / 2;
    lamps((l) => {
      const reach = l.high * 3.2, u = (l.x - x0) / CELL - 0.5, v = (l.z - z0) / CELL - 0.5, r = reach / CELL;
      const i0 = Math.max(0, Math.ceil(u - r)), i1 = Math.min(SIZE - 1, Math.floor(u + r));
      const j0 = Math.max(0, Math.ceil(v - r)), j1 = Math.min(SIZE - 1, Math.floor(v + r));
      for (let j = j0; j <= j1; j++)
        for (let i = i0, k = j * SIZE + i0; i <= i1; i++, k++) {
          const d = Math.hypot(i - u, j - v) * CELL, q = d / l.high, edge = 1 - d / reach;
          if (edge <= 0) continue;
          const e = Math.min(1, edge * 2) / (1 + q * q * 1.4) ** 1.5;
          this.light[k] += e;
          this.base[k] += e * l.y;
        }
    });
    for (let k = 0; k < SIZE * SIZE; k++) {
      const e = this.light[k];
      this.data[k * 2] = THREE.DataUtils.toHalfFloat(Math.min(e, 3));
      this.data[k * 2 + 1] = THREE.DataUtils.toHalfFloat(e > 1e-4 ? this.base[k] / e : 0);
    }
    this.texture.needsUpdate = true;
  }

  /** Adds both to a lit material. Call from onBeforeCompile, after other patches. */
  patch(shader: THREE.WebGLProgramParametersWithUniforms): void {
    Object.assign(shader.uniforms, this.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNightAt;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 nightAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          nightAt = instanceMatrix * nightAt;
        #endif
        vNightAt = (modelMatrix * nightAt).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vNightAt; ${NIGHT_GLSL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (uLampAt.w + uBeamOn > 0.0) reflectedLight.indirectDiffuse += nightLight(vNightAt, transformDirectionByInverseViewMatrix(normal, viewMatrix)) * diffuseColor.rgb;`);
  }
}
