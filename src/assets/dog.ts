import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { NightLights } from '../render/NightLights';

/** Made by tools/folk/dog.py, which also says what `part` holds. Looks along +z, 57 cm at the shoulder. */
export interface DogModel { near: THREE.BufferGeometry; far: THREE.BufferGeometry }

export async function loadDog(url: string): Promise<DogModel> {
  const { scene } = await new GLTFLoader().loadAsync(url), out: Partial<DogModel> = {};
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    g.setAttribute('part', g.getAttribute('color'));
    g.deleteAttribute('color');
    out[m.name as keyof DogModel] = g;
  });
  return out as DogModel;
}

/** Bones worked out in the shader. `gait` = step phase, swing (0 stands, 1 walks), sniffing 0..1, tail in rad. */
const TROT = /* glsl */ `
  attribute vec4 part; attribute vec4 gait;
  void bend(inout vec3 p, inout vec3 n, float y0, float z0, float a) {
    float s = sin(a), c = cos(a); p.y -= y0; p.z -= z0;
    p.yz = vec2(p.y * c + p.z * s, p.z * c - p.y * s) + vec2(y0, z0);
    n.yz = vec2(n.y * c + n.z * s, n.z * c - n.y * s);
  }
  void trot(inout vec3 p, inout vec3 n) {
    float A = min(gait.y, 1.5), leg = part.r, fore = step(0.5, part.g), left = step(0.0, p.x);
    float tail = part.b > 0.502 ? part.b * 2.0 - 1.0 : 0.0, head = part.b < 0.5 ? part.b * 2.008 : 0.0;
    // Slow: one foot after the other. Fast: two across the body together.
    float f = gait.x + 6.28318 * mix(mix(0.5, 0.0, left) + 0.25 * fore, abs(left - fore) * 0.5, smoothstep(0.8, 1.3, A)), lift = max(cos(f + 0.3), 0.0) * A;
    if (fore > 0.5) {
      bend(p, n, 0.115, 0.185, -1.15 * lift * smoothstep(0.15, 0.09, p.y) * leg);
      bend(p, n, 0.300, 0.165, 0.75 * lift * smoothstep(0.34, 0.27, p.y) * leg);
      bend(p, n, 0.430, 0.190, (0.40 * A * sin(f) - 0.10 * lift) * leg);
    } else {
      bend(p, n, 0.165, -0.290, 0.55 * lift * smoothstep(0.20, 0.13, p.y) * leg);
      bend(p, n, 0.295, -0.165, -0.75 * lift * smoothstep(0.33, 0.26, p.y) * leg);
      bend(p, n, 0.440, -0.225, (0.38 * A * sin(f) + 0.16 * lift) * leg);
    }
    bend(p, n, 0.52, 0.22, head * (-1.15 * gait.z - 0.16 * A + 0.05 * A * sin(gait.x * 2.0)));
    bend(p, n, 0.535, -0.30, tail * (0.5 * smoothstep(0.9, 0.0, abs(gait.y - 0.4)) - 0.55 * gait.z * 0.3));
    float w = gait.w * tail * smoothstep(-0.28, -0.56, p.z) * 1.4, r = length(vec2(p.x, p.z + 0.30));
    p.x += sin(w) * r * tail;
    p.y += 0.008 * A * sin(gait.x * 2.0) * (1.0 - leg) - 0.02 * gait.z;
  }`;

const COAT = /* glsl */ `
  varying vec3 vRest; varying vec4 vPart; varying float vShade; varying float vDice;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5); }
  float blot(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  vec3 dogColour(out float hair) {
    vec3 p = vRest; float kind = vDice * 6.0;
    hair = blot(vec3(p.x * 160.0, p.y * 190.0, p.z * 75.0)) - 0.5;
    if (vPart.a < 0.4) return fract(vDice * 37.0) < 0.5 ? vec3(0.25, 0.012, 0.012) : vec3(0.012, 0.03, 0.12);
    if (vPart.a < 0.8) return vec3(0.006);
    float low = smoothstep(0.40, 0.30, p.y), belly = smoothstep(0.44, 0.34, p.y), muzzle = smoothstep(0.47, 0.51, p.z), edge = (blot(p * 22.0) - 0.5) * 0.10;
    vec3 c;
    if (kind < 1.0) c = mix(vec3(0.010, 0.010, 0.011), vec3(0.42, 0.40, 0.37), smoothstep(0.02, 0.0, length(vec2(p.x, (p.y - 0.42) * 0.5)) - 0.045 + edge * 0.3) * step(0.2, p.z));
    else if (kind < 2.0) c = mix(vec3(0.34, 0.20, 0.085), vec3(0.50, 0.36, 0.21), max(belly * 0.7, muzzle * 0.3));
    else if (kind < 3.0) c = mix(vec3(0.060, 0.030, 0.016), vec3(0.10, 0.055, 0.03), low);
    else if (kind < 4.0) c = mix(vec3(0.23, 0.115, 0.042), vec3(0.012, 0.011, 0.010), max(smoothstep(0.42, 0.50, p.y + edge) * smoothstep(0.30, 0.20, p.z), max(muzzle * 0.9, step(0.045, abs(p.x)) * smoothstep(0.66, 0.70, p.y))));
    else if (kind < 5.0) c = mix(vec3(0.52, 0.50, 0.46), vec3(0.014, 0.013, 0.013), smoothstep(0.55, 0.60, blot(p * 5.0 + vDice * 90.0) + 0.12 * step(0.66, p.y)));
    else c = mix(vec3(0.085, 0.088, 0.095), vec3(0.55, 0.55, 0.54), max(smoothstep(0.43, 0.37, p.y + edge), max(muzzle, smoothstep(0.02, 0.0, abs(abs(p.x) - 0.03) - 0.012) * step(0.70, p.y) * step(0.44, p.z))));
    return c * (1.0 + hair * 0.42);
  }`;

export function dogMaterials(night: NightLights): { material: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.82 });
  material.customProgramCacheKey = () => 'dog';
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n attribute float coat; varying vec3 vRest; varying vec4 vPart; varying float vShade; varying float vDice; ${TROT}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal, posed = position; vRest = position; vPart = part; vDice = coat; vShade = length(normal); trot(posed, objectNormal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\n float gHair;\n' + COAT)
      .replace('#include <map_fragment>', 'diffuseColor.rgb = dogColour(gHair) * smoothstep(0.1, 1.0, vShade);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPart.a > 0.4 && vPart.a < 0.8 ? 0.12 : roughness;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n if (vPart.a > 0.8) normal = normalize(normal + (viewMatrix * vec4(gHair * 0.4, gHair, 0.0, 0.0)).xyz * 0.55);');
    night.patch(s);
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${TROT}`)
      .replace('#include <begin_vertex>', 'vec3 n_ = vec3(0.0, 1.0, 0.0), transformed = position; trot(transformed, n_);');
  };
  return { material, depth };
}
