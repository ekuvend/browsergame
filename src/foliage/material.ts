import * as THREE from 'three';
import type { NightLights } from '../render/NightLights';
import { SURF, SURF_GLSL, surfaceUniforms } from '../render/surfaces';

/** Shared by everything that grows. */
export const foliageUniforms = {
  uPicture: { value: null as THREE.Texture | null },
  /** Atlas of the baked trees. */
  uBaked: { value: null as THREE.Texture | null },
  /** Where the eye is, and how far away real branches turn into a picture. */
  uGrove: { value: new THREE.Vector4(0, 0, 0, 0) },
  uWindTime: { value: 0 },
};

/** Columns of the atlas per kind: first one and how many. Two rows: seen from the front and from the side. */
export const BAKED = { tree: [0, 3], conifer: [3, 2], bush: [5, 1] } as const;
export const COLUMNS = 6;

const HASH_GLSL = /* glsl */ `float plantDice(vec2 p) { return fract(p.x * 0.5 + p.y * 0.25 + fract(p.y * 0.5) * 0.375); }`;
/** The same on the CPU. Places are whole 1/64 m, so both sides agree. */
export const plantDice = (x: number, z: number): number => {
  const fr = (v: number) => v - Math.floor(v);
  return fr(x * 0.5 + z * 0.25 + fr(z * 0.5) * 0.375);
};

const WIND_GLSL = /* glsl */ `
  uniform float uWindTime;
  vec3 windAt(vec3 foot, float sway) {
    float t = uWindTime, gust = 0.55 + 0.45 * sin(t * 0.37 + foot.x * 0.04 + foot.z * 0.03);
    return vec3(sin(t * 1.3 + foot.x * 0.7), 0.25 * sin(t * 2.1 + foot.z), cos(t * 1.1 + foot.z * 0.8)) * sway * sway * 0.11 * gust;
  }`;

/** Nothing that grows shines: skip the polish of the standard material. */
const DULL = ['#include <lights_physical_fragment>', `#include <lights_physical_fragment>
  #ifdef STANDARD
    material.specularColor = vec3(0.0); material.specularF90 = 0.0;
  #endif`] as const;
/** Cards seen from behind are lit like their front: the crown is round. */
const ROUND = ['#include <normal_fragment_begin>', `#include <normal_fragment_begin>
  #ifdef DOUBLE_SIDED
    normal *= faceDirection; nonPerturbedNormal = normal;
  #endif`] as const;

const make = (rich: boolean): THREE.Material => (rich ? new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }) : new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }));

const SKIN = /* glsl */ `
  varying vec2 vLeaf; varying vec3 vLook; varying vec3 vUp; varying vec3 vSpot; varying float vMood;
  uniform sampler2D uPicture; uniform sampler2D uNoise;
  vec3 barkTilt;
  /** Colour of a spot; the alpha cuts out. */
  vec4 plantSkin(vec3 up) {
    vec3 snow = vec3(0.79, 0.84, 0.91);
    barkTilt = vec3(0.0);
    float lump = texture2D(uNoise, vSpot.xz / 1.9 + vSpot.y * 0.13).a;
    if (vLook.x < 0.5) {
      vec2 p = vLeaf / vec2(0.55, 1.1); vec3 c = mix(vec3(0.090, 0.075, 0.064), vec3(0.125, 0.118, 0.108), vMood);
      #ifdef SURFACES
        vec4 b = surf(${SURF.bark}.0, p, dFdx(p), dFdy(p)); c *= 0.35 + 0.65 * b.z; barkTilt = vec3(b.xy, 1.0);
      #endif
      // Lies on top of the limbs and is blown against one side of the trunk.
      float patch_ = texture2D(uNoise, vec2(vSpot.x + vSpot.z, vSpot.y * 0.45) / 1.1).a;
      float hold = up.y * 1.15 + 0.26 * dot(up, vec3(0.62, 0.0, -0.78)) + (patch_ - 0.5) * 0.5;
      return vec4(mix(c, snow, smoothstep(0.34, 0.60, hold)), 1.0);
    }
    vec4 t = texture2D(uPicture, vLeaf);
    vec2 q = vLeaf * vec2(1024.0, 512.0); float lod = max(0.0, 0.5 * log2(max(dot(dFdx(q), dFdx(q)), dot(dFdy(q), dFdy(q)))));
    float a = t.a * (1.0 + lod * 0.24);
    if (vLook.x < 1.5) return vec4(mix(mix(vec3(0.095, 0.068, 0.056), vec3(0.13, 0.105, 0.085), vMood) * (0.5 + t.r), snow * 0.94, t.b * 0.85), a);
    vec3 green = mix(vec3(0.022, 0.042, 0.024), vec3(0.036, 0.060, 0.026), vMood) * (0.35 + 1.5 * t.r);
    float laid = smoothstep(0.38, 0.62, lump * 0.75 + 0.22 * vLook.z + 0.12 * (t.r - 0.5)) * vLook.z;
    return vec4(mix(green, snow, laid * 0.92), a);
  }`;

const VERT = /* glsl */ `
  attribute vec3 look; varying vec2 vLeaf; varying vec3 vLook; varying vec3 vUp; varying vec3 vSpot; varying float vMood; ${WIND_GLSL}`;
const MOVE = /* glsl */ `
  vec3 foot = vec3(0.0);
  #ifdef USE_INSTANCING
    foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  #endif
  vLeaf = uv; vLook = look; vUp = normal; vSpot = position; vMood = fract(foot.x * 0.37 + foot.z * 0.73);`;

/** Real branches and boughs, close to the eye. */
export function plantMaterial(noise: THREE.Texture, rich: boolean, night: NightLights): THREE.Material {
  const m = make(rich);
  m.customProgramCacheKey = () => 'plant';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, foliageUniforms, surfaceUniforms, { uNoise: { value: noise } });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${MOVE}\ntransformed += windAt(foot, look.y);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${rich ? `#define SURFACES\n${SURF_GLSL}` : ''}\n${SKIN}`)
      .replace('#include <color_fragment>', 'vec4 skin = plantSkin(normalize(vUp)); if (skin.a < 0.5) discard; diffuseColor.rgb = skin.rgb;')
      .replace(...ROUND).replace('#include <normal_fragment_maps>', `
        if (barkTilt.z > 0.5) { vec3 a = normalize(dFdx(-vViewPosition)), b = cross(normal, a); normal = normalize(normal + (a * barkTilt.x + b * barkTilt.y) * 0.8); }`)
      .replace(...DULL);
    night.patch(s);
  };
  return m;
}

/** Its shadow. */
export function plantShadow(): THREE.Material {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, foliageUniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${MOVE}\ntransformed += windAt(foot, look.y);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vLeaf; varying vec3 vLook; uniform sampler2D uPicture;')
      .replace('#include <map_fragment>', 'if (vLook.x > 0.5 && texture2D(uPicture, vLeaf).a < 0.35) discard;');
  };
  return m;
}

/** Plain colour and cover, for the atlas. */
export function plantBake(noise: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, uniforms: { ...foliageUniforms, uNoise: { value: noise } },
    vertexShader: `${VERT} void main() { ${MOVE} vMood = 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${SKIN} void main() { vec4 c = plantSkin(normalize(vUp)); if (c.a < 0.35) discard; gl_FragColor = vec4(sqrt(c.rgb), 1.0); }`,
  });
}

const CARD_VERT = (kind: keyof typeof BAKED) => /* glsl */ `
  uniform vec4 uGrove; varying vec2 vLeaf; varying float vFar; varying float vMood; ${HASH_GLSL} ${WIND_GLSL}
  void card(inout vec3 p, vec2 at, vec3 foot) {
    float column = ${BAKED[kind][0]}.0 + floor(plantDice(at) * ${BAKED[kind][1]}.0);
    vLeaf = vec2((column + uv.x) / ${COLUMNS}.0, uv.y); vMood = fract(foot.x * 0.37 + foot.z * 0.73);
    vFar = (distance(foot.xz, uGrove.xz) - uGrove.w) / max(uGrove.w * 0.12, 0.001) + 1.0;
    p += windAt(foot, clamp(p.y * 0.07, 0.0, 0.7));
    if (vFar < 0.0) p = vec3(0.0, -50.0, 0.0);
  }`;
const CARD_PLACE = 'vec3 foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; card(transformed, instanceMatrix[3].xz, foot);';
const CARD_READ = /* glsl */ `
  varying vec2 vLeaf; varying float vFar; varying float vMood; uniform sampler2D uBaked;
  float cover(vec4 t) {
    vec2 q = vLeaf * vec2(textureSize(uBaked, 0)); float lod = max(0.0, 0.5 * log2(max(dot(dFdx(q), dFdx(q)), dot(dFdy(q), dFdy(q)))));
    return t.a * (1.0 + lod * 0.18);
  }
  /** Near: a clean cut. Far, where twigs are finer than a pixel, a crown lets
   *  through as much sky as the picture says: each pixel tosses its own coin. */
  bool thin(vec4 t) {
    vec2 q = vLeaf * vec2(textureSize(uBaked, 0)); float lod = 0.5 * log2(max(dot(dFdx(q), dFdx(q)), dot(dFdy(q), dFdy(q))));
    // Loose grain, not a raster: a raster shows as dots against the night sky. Pinned to the picture, so it does not crawl.
    vec2 g = floor(q / exp2(max(floor(lod), 0.0))); float coin = fract(sin(dot(g, vec2(12.9898, 78.233)) + vMood * 31.0) * 43758.5453);
    coin = mix(coin, 0.5, 0.35);
    return mix(cover(t) - 0.42, t.a * 0.86 - 0.06 - 0.84 * coin, smoothstep(0.3, 1.6, lod)) < 0.0;
  }`;

/** The same plants as crossed pictures, from a distance. */
export function cardMaterial(kind: keyof typeof BAKED, rich: boolean, night: NightLights): { look: THREE.Material; shadow: THREE.Material } {
  const look = make(rich), shadow = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  look.customProgramCacheKey = shadow.customProgramCacheKey = () => `card-${kind}`;
  look.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, foliageUniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${CARD_VERT(kind)}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${CARD_PLACE}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${CARD_READ}`)
      .replace('#include <color_fragment>', `
        vec4 t = texture2D(uBaked, vLeaf);
        if (thin(t)) discard;
        // Near the border both stand there, each in its own share of the pixels.
        if (vFar < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > vFar) discard;
        // Filtering mixed in empty black; the share of plant says how much.
        vec3 own = min(t.rgb / max(t.a, 0.05), 1.0);
        diffuseColor.rgb = own * own * (0.88 + 0.24 * vMood);`)
      .replace(...ROUND).replace(...DULL);
    night.patch(s);
  };
  shadow.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, foliageUniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${CARD_VERT(kind)}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${CARD_PLACE}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${CARD_READ}`).replace('#include <map_fragment>', 'if (cover(texture2D(uBaked, vLeaf)) < 0.42) discard;');
  };
  return { look, shadow };
}
