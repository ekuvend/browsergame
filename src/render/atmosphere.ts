import * as THREE from 'three';

/** One state of the sky. Colours are linear radiance, as the camera would meter them. */
export interface Sky {
  name: string;
  /** Degrees above the horizon and clockwise from north. */
  sunHeight: number;
  sunBearing: number;
  sun: [number, number, number];
  sunPower: number;
  horizon: [number, number, number];
  zenith: [number, number, number];
  /** Glow of the town under the clouds. */
  town: [number, number, number];
  /** 0 clear .. 1 closed. */
  clouds: number;
  /** 0 day .. 1 night: street lamps, windows, headlights. */
  night: number;
  exposure: number;
  /** Fog: share of light lost over 1 km. */
  haze: number;
  /** Falling snow, share of the most. */
  snowfall: number;
}

/** Tallinn on a day in late January. The first one is where the game starts. */
export const SKIES: Sky[] = [
  { name: 'Afternoon', sunHeight: 11, sunBearing: 218, sun: [1, 0.66, 0.38], sunPower: 4.8, horizon: [0.62, 0.60, 0.62], zenith: [0.13, 0.24, 0.45], town: [0, 0, 0],
    clouds: 0.42, night: 0, exposure: 1.45, haze: 0.62, snowfall: 0.35 },
  { name: 'Blue hour', sunHeight: 4, sunBearing: 236, sun: [1, 0.42, 0.2], sunPower: 0.12, horizon: [0.115, 0.125, 0.205], zenith: [0.022, 0.045, 0.125], town: [0.045, 0.026, 0.012],
    clouds: 0.55, night: 0.85, exposure: 2.3, haze: 0.62, snowfall: 0.5 },
  { name: 'Night', sunHeight: 38, sunBearing: 150, sun: [0.55, 0.68, 1], sunPower: 0.05, horizon: [0.014, 0.017, 0.028], zenith: [0.003, 0.005, 0.012], town: [0.034, 0.020, 0.009],
    clouds: 0.5, night: 1, exposure: 3.0, haze: 0.7, snowfall: 0.8 },
  { name: 'Snowfall', sunHeight: 13, sunBearing: 190, sun: [1, 0.95, 0.9], sunPower: 0.35, horizon: [0.60, 0.63, 0.68], zenith: [0.46, 0.49, 0.55], town: [0, 0, 0],
    clouds: 1, night: 0.12, exposure: 1.25, haze: 0.9, snowfall: 1 },
  { name: 'Morning', sunHeight: 6, sunBearing: 138, sun: [1, 0.52, 0.3], sunPower: 2.6, horizon: [0.52, 0.42, 0.44], zenith: [0.09, 0.17, 0.36], town: [0.01, 0.006, 0.004],
    clouds: 0.3, night: 0.25, exposure: 1.6, haze: 0.75, snowfall: 0.12 },
];

const v3 = () => ({ value: new THREE.Vector3() });

/** Uniforms every shader that asks about the sky shares. */
export const skyUniforms = {
  uSunDir: v3(), uSunCol: v3(), uHorizon: v3(), uZenith: v3(), uTown: v3(),
  uClouds: { value: 0 }, uNight: { value: 0 }, uSkyTime: { value: 0 },
};

export const SKY_GLSL = /* glsl */ `
  uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uTown;
  uniform float uClouds; uniform float uNight; uniform float uSkyTime;
  /** Air between here and far away in direction d. No clouds, no sun disc. */
  vec3 airColor(vec3 d) {
    float up = clamp(d.y, 0.0, 1.0);
    vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-up * 3.6));
    float g = max(dot(d, uSunDir), 0.0), low = exp(-up * 4.0);
    c += uSunCol * (0.055 * pow(g, 5.0) + 0.10 * pow(g, 40.0)) * mix(0.5, 1.0, low);
    return c + uTown * low;
  }`;

export const CLOUD_GLSL = /* glsl */ `
  float sh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float sn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(sh(i), sh(i + vec2(1, 0)), f.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * sn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= 0.5; } return s; }
  vec3 fullSky(vec3 d, float disc) {
    vec3 c = airColor(d);
    float g = max(dot(d, uSunDir), 0.0);
    if (uNight > 0.5 && d.y > 0.0) {
      vec2 q = d.xz / (1.0 + d.y) * 210.0; vec2 i = floor(q);
      float s = step(0.988, sh(i)) * smoothstep(0.32, 0.0, length(fract(q) - 0.5));
      c += vec3(0.10, 0.11, 0.13) * s * (0.4 + sh(i + 7.0)) * smoothstep(0.05, 0.4, d.y);
    }
    if (d.y > 0.0) {
      vec2 q = d.xz / (d.y + 0.16);
      // Long winter bands: stretched along the wind.
      vec2 w = vec2(q.x * 0.55 + q.y * 0.35, q.y * 1.15 - q.x * 0.5) + uSkyTime * 0.004;
      float n = fbm(w * 1.15 + 1.4 * fbm(w * 0.45)), m = fbm(w * 1.15 + 0.25 * uSunDir.xz + 1.4 * fbm(w * 0.45));
      float cover = mix(0.86, 0.20, uClouds), a = smoothstep(cover - 0.16, cover + 0.24, n) * smoothstep(0.0, 0.16, d.y);
      vec3 base = mix(uHorizon, uZenith, 0.35) * mix(1.15, 0.80, a);
      vec3 rim = uSunCol * (0.05 + 0.40 * pow(g, 4.0)) * clamp(0.5 + (n - m) * 5.0, 0.0, 1.0) * (1.0 - 0.8 * smoothstep(0.7, 1.0, uClouds));
      c = mix(c, base + rim + uTown * 1.3, a * 0.88);
      disc *= 1.0 - a;
    }
    float r = smoothstep(0.99986, 0.99993, g);
    return c + uSunCol * disc * (r * 9.0 + 0.35 * pow(g, 900.0)) * smoothstep(-0.01, 0.02, d.y);
  }`;
