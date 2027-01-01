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
  /** Share of each sky photo (day, dusk); what is left is drawn. And what its light is multiplied by. */
  photo: [number, number];
  tint: [number, number, number];
  /** 0 clear .. 1 closed. */
  clouds: number;
  /** 0 day .. 1 night: street lamps, windows, headlights. */
  night: number;
  exposure: number;
  /** Fog: share of light lost over 1 km. */
  haze: number;
  /** Mist close to the ground, per metre: what sun shafts and lamp cones show in. */
  mist: number;
  /** Falling snow, share of the most. */
  snowfall: number;
  /** Grade: cast of the shade and of the light, strength of colour, contrast. */
  shade: [number, number, number];
  light: [number, number, number];
  colour: number;
  contrast: number;
}

/** Tallinn on a day in late January. The first one is where the game starts. */
export const SKIES: Sky[] = [
  { name: 'Afternoon', sunHeight: 11, sunBearing: 218, sun: [1, 0.66, 0.38], sunPower: 4.8, horizon: [0.46, 0.53, 0.57], zenith: [0.13, 0.24, 0.45], town: [0, 0, 0],
    photo: [1, 0], tint: [1.12, 1.06, 1.0], clouds: 0.42, night: 0, exposure: 1.45, haze: 0.62, mist: 0.0022, snowfall: 0.35,
    shade: [0.95, 1.0, 1.10], light: [1.03, 1.0, 0.955], colour: 1.06, contrast: 1.06 },
  { name: 'Blue hour', sunHeight: 4, sunBearing: 236, sun: [1, 0.42, 0.2], sunPower: 0.12, horizon: [0.108, 0.134, 0.196], zenith: [0.022, 0.050, 0.120], town: [0.045, 0.026, 0.012],
    photo: [0, 1], tint: [0.20, 0.28, 0.345], clouds: 0.55, night: 0.85, exposure: 2.3, haze: 0.62, mist: 0.0032, snowfall: 0.5,
    shade: [0.95, 1.0, 1.08], light: [1.05, 1.0, 0.94], colour: 0.90, contrast: 1.05 },
  { name: 'Night', sunHeight: 38, sunBearing: 150, sun: [0.55, 0.68, 1], sunPower: 0.05, horizon: [0.030, 0.034, 0.050], zenith: [0.009, 0.013, 0.025], town: [0.068, 0.045, 0.025],
    photo: [0, 0], tint: [0.1, 0.1, 0.2], clouds: 0.5, night: 1, exposure: 3.9, haze: 0.7, mist: 0.0040, snowfall: 0.8,
    shade: [0.94, 1.0, 1.10], light: [1.04, 1.0, 0.94], colour: 1.0, contrast: 1.07 },
  { name: 'Snowfall', sunHeight: 13, sunBearing: 190, sun: [1, 0.95, 0.9], sunPower: 0.35, horizon: [0.60, 0.63, 0.68], zenith: [0.46, 0.49, 0.55], town: [0, 0, 0],
    photo: [0, 0], tint: [1, 1, 1], clouds: 1, night: 0.12, exposure: 1.25, haze: 0.9, mist: 0.0042, snowfall: 1,
    shade: [0.96, 1.0, 1.06], light: [1.0, 1.0, 1.0], colour: 0.92, contrast: 1.04 },
  { name: 'Morning', sunHeight: 6, sunBearing: 138, sun: [1, 0.52, 0.3], sunPower: 2.6, horizon: [0.44, 0.34, 0.39], zenith: [0.09, 0.17, 0.36], town: [0.01, 0.006, 0.004],
    photo: [0, 1], tint: [1.15, 1.25, 1.04], clouds: 0.3, night: 0.25, exposure: 1.6, haze: 0.75, mist: 0.0060, snowfall: 0.12,
    shade: [0.93, 0.98, 1.12], light: [1.06, 0.995, 0.92], colour: 1.08, contrast: 1.05 },
];

const v3 = () => ({ value: new THREE.Vector3() });

/** Uniforms every shader that asks about the sky shares. */
export const skyUniforms = {
  uSunDir: v3(), uSunCol: v3(), uHorizon: v3(), uZenith: v3(), uTown: v3(),
  uClouds: { value: 0 }, uNight: { value: 0 }, uSkyTime: { value: 0 },
  uSkyDay: { value: null as THREE.Texture | null }, uSkyDusk: { value: null as THREE.Texture | null },
  /** x, y share of each photo, z where the sun stands, w = -1 turns the dusk photo inside out: a dawn. */
  uPhoto: { value: new THREE.Vector4(0, 0, 0, 1) }, uSkyTint: v3(),
};

export const SKY_GLSL = /* glsl */ `
  uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uTown;
  uniform float uClouds; uniform float uNight; uniform float uSkyTime;
  uniform sampler2D uSkyDay; uniform sampler2D uSkyDusk; uniform vec4 uPhoto; uniform vec3 uSkyTint;
  /** The sky photos, the sun in the middle. */
  vec3 photoSky(vec3 d, float lod) {
    float az = (atan(d.x, -d.z) - uPhoto.z) / 6.28319, el = asin(clamp(d.y, 0.0, 1.0)) / 1.570796; vec3 c = vec3(0.0);
    if (uPhoto.x > 0.0) c += uPhoto.x * pow(textureLod(uSkyDay, vec2(0.5 + az, el), lod).rgb, vec3(2.2));
    if (uPhoto.y > 0.0) c += uPhoto.y * pow(textureLod(uSkyDusk, vec2(0.5 + az * uPhoto.w, el), lod).rgb, vec3(2.2));
    return c * 8.0 * uSkyTint;
  }
  /** Air between here and far away in direction d. No clouds, no sun disc. */
  vec3 airColor(vec3 d) {
    float up = clamp(d.y, 0.0, 1.0);
    vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-up * 3.6));
    float g = max(dot(d, uSunDir), 0.0), low = exp(-up * 4.0);
    c += uSunCol * (0.055 * pow(g, 5.0) + 0.10 * pow(g, 40.0)) * mix(0.5, 1.0, low);
    float photo = uPhoto.x + uPhoto.y;
    if (photo > 0.0) c = mix(c, photoSky(vec3(d.x, max(d.y, 0.08), d.z), 5.5) / photo, photo * 0.8);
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
    float photo = uPhoto.x + uPhoto.y;
    if (d.y > 0.0 && photo < 1.0) {
      vec2 q = d.xz / (d.y + 0.16);
      // Long winter bands: stretched along the wind.
      vec2 w = vec2(q.x * 0.55 + q.y * 0.35, q.y * 1.15 - q.x * 0.5) + uSkyTime * 0.004;
      float n = fbm(w * 1.15 + 1.4 * fbm(w * 0.45)), m = fbm(w * 1.15 + 0.25 * uSunDir.xz + 1.4 * fbm(w * 0.45));
      float cover = mix(0.86, 0.20, uClouds), a = smoothstep(cover - 0.16, cover + 0.24, n) * smoothstep(0.0, 0.16, d.y);
      vec3 base = mix(uHorizon, uZenith, 0.35) * mix(1.15, 0.80, a);
      vec3 rim = uSunCol * (0.05 + 0.40 * pow(g, 4.0)) * clamp(0.5 + (n - m) * 5.0, 0.0, 1.0) * (1.0 - 0.8 * smoothstep(0.7, 1.0, uClouds));
      c = mix(c, base + rim + uTown * 1.3, a * 0.88);
      disc *= 1.0 - a * (1.0 - photo);
    }
    // The photo runs into the haze at the horizon.
    if (photo > 0.0) {
      // The photo is soft; a little turbulence gives its clouds an edge again.
      vec2 q = d.xz / (d.y + 0.25); float a = fbm(q * 9.0), b = fbm(q * 9.0 + 17.3);
      c = mix(c, photoSky(normalize(d + vec3(a - 0.47, 0.6 * (b - 0.47), 0.47 - a) * 0.035), 0.0) * (0.90 + 0.2 * b) + uTown * exp(-max(d.y, 0.0) * 4.0), photo * smoothstep(0.0, 0.09, d.y));
    }
    disc *= smoothstep(0.1, 0.8, uSunCol.r);
    float r = smoothstep(0.99986, 0.99993, g);
    return c + uSunCol * disc * (r * 9.0 + 0.35 * pow(g, 900.0)) * smoothstep(-0.01, 0.02, d.y);
  }`;
