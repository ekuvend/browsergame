import * as THREE from 'three';
import { SKY_GLSL, skyUniforms } from '../render/atmosphere';
import { NIGHT_GLSL, type NightLights } from '../render/NightLights';

/** x: how wet the side and rear windows are, 0..1; y: speed of the air, m/s. */
export const wet = { uWet: { value: new THREE.Vector2() } };

/**
 * Flakes and drops on the side and rear windows, by rule: no wiper and no
 * driver looks closely here. Every cell of a grid lives through its own life,
 * flake, drop, dry. The windscreen has real ones, see Drops.
 */
const BEADS = /* glsl */ `
  float wh(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.7); }
  /** xy slope of the water, z how much is covered, w how white. */
  vec4 bead(vec2 p, float size, float salt, float amount) {
    vec2 i = floor(p / size), f = fract(p / size) - 0.5; float a = wh(i + salt), b = wh(i + salt + 17.3), c = wh(i + salt + 41.7);
    float life = uSkyTime / (16.0 + 22.0 * b) + a, age = fract(life), turn = floor(life);
    a = wh(i + salt + turn * 3.1); b = wh(i + salt + turn * 5.7 + 9.0);
    if (c * 0.9 + 0.1 > amount) return vec4(0.0);
    float ice = 1.0 - smoothstep(0.02, 0.07, age), r = mix(0.10 + 0.16 * b, 0.30, ice) * smoothstep(1.0, 0.55, age);
    vec2 d = (f - (vec2(a, b) - 0.5) * 0.45) / max(r, 1e-3); float ang = atan(d.y, d.x);
    float l = length(d) * (1.0 + 0.22 * ice * cos(ang * 6.0 + a * 40.0)), px = max(fwidth(l), 0.04), cover = (1.0 - smoothstep(1.0 - px, 1.0, l)) * (1.0 - 0.75 * smoothstep(0.3, 1.1, px));
    return vec4(d * cover, cover, ice);
  }
  /** Drops that run: down when the car stands, back along the glass when it drives. */
  vec3 runs(vec2 p, float amount, float speed, float salt) {
    float lane = 0.034, i = floor(p.x / lane), h = wh(vec2(i, salt)), t = uSkyTime * (0.018 + 0.03 * h) * speed + h * 9.0, long_ = 0.55;
    float y = p.y + t, j = floor(y / long_), k = wh(vec2(i, j) + salt);
    if (k > amount * 0.45) return vec3(0.0);
    float x = (fract(p.x / lane) - 0.5) * lane + 0.006 * sin(p.y * 70.0 + k * 30.0) + (k - 0.2) * 0.01, s = fract(y / long_) * long_ - 0.06;
    vec2 d = vec2(x, s) / vec2(0.0024, 0.0032); float head = 1.0 - smoothstep(0.85, 1.0, length(d));
    // The string of beads behind it.
    float q = fract(s * 95.0) - 0.5, tail = step(0.0, s) * (1.0 - smoothstep(0.0, 0.32, s)); vec2 e = vec2(x, q / 95.0) / (0.0011 + 0.0007 * k);
    float bits = (1.0 - smoothstep(0.8, 1.0, length(e))) * step(0.01, tail) * step(wh(vec2(floor(s * 95.0), i)), tail);
    return head > 0.0 ? vec3(d * head, head) : vec3(e * bits, bits);
  }
  vec4 water(vec3 at, vec3 n) {
    // The windscreen looks after itself.
    if (uWet.x < 0.01 || (n.z < -0.35 && at.y > 0.9)) return vec4(0.0);
    bool flank = abs(n.x) > 0.5; vec2 p = flank ? at.zy : vec2(at.x, at.y * 1.5); p.x += flank ? 7.0 * sign(n.x) : 0.0;
    vec4 a = bead(p, 0.016, 3.0, uWet.x), b = bead(p + 0.37, 0.0095, 11.0, uWet.x * 1.1);
    if (a.z < b.z) a = b;
    float fast = flank ? smoothstep(6.0, 14.0, uWet.y) : smoothstep(14.0, 24.0, uWet.y);
    vec3 r = fast < 0.5 ? runs(p, uWet.x, 1.0, 5.0) : runs(flank ? vec2(p.y + p.x * 0.18, -p.x) : vec2(p.x, -p.y), uWet.x, 2.2, 8.0);
    if (fast >= 0.5) r.xy = flank ? vec2(-r.y, r.x) : vec2(r.x, -r.y);
    if (r.z > a.z) a = vec4(r, 0.0);
    return a;
  }`;

/** Lets drops show on window glass. With `only` the glass itself stays unseen, for the view from the seat. */
export function wetGlass(m: THREE.MeshStandardMaterial, night: NightLights, only = false): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, wet, skyUniforms, night.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt; varying vec3 vOn; varying vec3 vWorldAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vOn = normal; vWorldAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vAt; varying vec3 vOn; varying vec3 vWorldAt; uniform vec2 uWet; ${SKY_GLSL} ${NIGHT_GLSL} ${BEADS}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec4 drop_ = water(vAt, normalize(vOn));
        ${only ? 'if (drop_.z < 0.01) discard;' : ''}
        normal = normalize(normal + drop_.z * vec3(drop_.xy, 0.0) * 0.55);
        diffuseColor.a = mix(${only ? '0.0' : 'diffuseColor.a'}, mix(0.55, 0.92, drop_.w), drop_.z);`)
      .replace('#include <opaque_fragment>', `{
          vec3 air = mix(uHorizon, uZenith, 0.35) + uTown * 1.2, lamp = nightLight(vWorldAt, vec3(0.0, 1.0, 0.0));
          float e = length(drop_.xy);
          // Bright at the foot where the sky shows upside down, dark at the rim, a glint at the head.
          vec3 lens = air * (0.30 + 0.55 * smoothstep(0.1, -0.8, drop_.y)) * (1.0 - 0.5 * smoothstep(0.6, 1.0, e)) + (uSunCol * 0.5 + air * 0.6 + lamp * 0.4) * smoothstep(0.35, 0.12, length(drop_.xy - vec2(-0.25, 0.4)));
          outgoingLight = mix(outgoingLight, mix(lens, air * 0.8 + uSunCol * 0.1 + lamp * 0.3, drop_.w), drop_.z);
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `wet${only}`;
  return m;
}
