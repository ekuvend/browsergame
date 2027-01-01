import type { PostOptions } from '../PostPipeline';
import { NIGHT_GLSL } from '../NightLights';
import { SKY_GLSL } from '../atmosphere';

export const VERT = 'out vec2 u; void main() { u = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';


export const VIEW_GLSL = /* glsl */ `
  uniform highp sampler2D tDepth; uniform mat4 uProj; uniform mat4 uUnproj; uniform vec2 uFull;
  float rawDepth(vec2 p) { return textureLod(tDepth, p, 0.0).r; }
  /** View space point. -z looks ahead. */
  vec3 viewAt(vec2 p, float d) { vec4 v = uUnproj * vec4(vec3(p, d) * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
  vec3 viewAt(vec2 p) { return viewAt(p, rawDepth(p)); }
  /** Surface normal from the flatter side, so edges do not bleed. */
  vec3 normalAt(vec2 p, vec3 c) {
    vec2 t = 1.0 / uFull;
    vec3 l = c - viewAt(p - vec2(t.x, 0)), r = viewAt(p + vec2(t.x, 0)) - c;
    vec3 b = c - viewAt(p - vec2(0, t.y)), a = viewAt(p + vec2(0, t.y)) - c;
    return normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(a.z) ? b : a));
  }
  /** 16 steps in a 4 x 4 square: a 4 x 4 blur takes them out again without a trace. */
  float bayer(vec2 p) { ivec2 i = ivec2(p) & 3; int a = i.x ^ i.y; return (float(((a & 1) << 3) | ((i.y & 1) << 2) | (a & 2) | ((i.y & 2) >> 1)) + 0.5) / 16.0; }
  float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

/** RG: occlusion and distance. */
export const aoShader = (o: PostOptions) => /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL}
  uniform vec2 uHalf;
  void main() {
    float d = rawDepth(u);
    if (d >= 1.0) { color = vec4(1.0, 1.0, 0.0, 1.0); return; }
    vec3 c = viewAt(u, d);
    // The cabin has its shade baked in, finer than steps this wide could find it.
    float ours = smoothstep(1.1, 2.4, -c.z);
    if (ours <= 0.0) { color = vec4(1.0, clamp(-c.z / 400.0, 0.0, 1.0), 0.0, 1.0); return; }
    vec3 n = normalAt(u, c);
    float turn = dither(gl_FragCoord.xy), start = dither(gl_FragCoord.yx + 17.0);
    float reach = 1.5, scale = reach * uProj[1][1] * 0.5 / -c.z;     // world reach on screen
    float r = min(scale, 0.22), seen = 0.0;
    for (int i = 0; i < ${o.aoDirections}; i++) {
      float a = (float(i) + turn) * ${(Math.PI * 2 / o.aoDirections).toFixed(5)};
      vec2 way = vec2(cos(a) * uFull.y / uFull.x, sin(a)) * r;
      float horizon = 0.06;
      for (int s = 0; s < ${o.aoSteps}; s++) {
        float f = (float(s) + 0.3 + start * 0.7) / ${o.aoSteps}.0;
        vec3 v = viewAt(u + way * f * f) - c;
        float l = length(v);
        float h = dot(v, n) / max(l, 1e-4) * (1.0 - smoothstep(reach * 0.5, reach, l));
        horizon = max(horizon, h);
      }
      seen += 1.0 - horizon;
    }
    float ao = seen / ${o.aoDirections}.0;
    color = vec4(mix(1.0, clamp((ao - 0.02) * 1.06, 0.0, 1.0), ours), clamp(-c.z / 400.0, 0.0, 1.0), 0.0, 1.0);
  }`;

export const BLUR = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tMap; uniform vec2 uHalf;
  void main() {
    vec2 mid = textureLod(tMap, u, 0.0).rg; float sum = 0.0, w = 0.0;
    for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
      vec2 s = textureLod(tMap, u + (vec2(x, y) + 0.5) / uHalf, 0.0).rg;
      float k = exp(-abs(s.g - mid.g) / (0.004 + mid.g * 0.06));
      sum += s.r * k; w += k;
    }
    color = vec4(sum / max(w, 1e-3), mid.g, 0.0, 1.0);
  }`;

/** What wet tar and ice mirror. Alpha is how sure it is. Level ground near the car
 *  reads the mirrored picture; everything else follows the ray on screen. */
export const mirrorShader = (o: PostOptions) => /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL}
  uniform sampler2D tScene; uniform mat3 uToView; uniform mat3 uToWorld; uniform vec3 uEye;
  #ifdef PLANAR
    uniform sampler2D tPlanar; uniform mat4 uPlanarVP; uniform vec4 uPlane; uniform float uPlanarOn;
  #endif
  void main() {
    color = vec4(0.0);
    float shine = 1.0 - textureLod(tScene, u, 0.0).a;
    if (shine < 0.02) return;
    float d = rawDepth(u);
    if (d >= 1.0) return;
    vec3 c = viewAt(u, d), up = uToView * vec3(0.0, 1.0, 0.0), own = normalAt(u, c);
    #ifdef PLANAR
      vec3 world = uEye + uToWorld * c; float off = abs(dot(world, uPlane.xyz) + uPlane.w);
      float sure = uPlanarOn * (1.0 - smoothstep(0.10 - c.z * 0.006, 0.28 - c.z * 0.012, off));
      vec4 seen = vec4(0.0);
      if (sure > 0.0) {
        vec3 tilt = uToWorld * own - uPlane.xyz;
        vec4 q = uPlanarVP * vec4(world - uPlane.xyz * (dot(world, uPlane.xyz) + uPlane.w), 1.0); vec2 s = q.xy / q.w * 0.5 + 0.5;
        s += clamp(tilt.xz, -0.25, 0.25) * 0.10;
        vec2 edge = smoothstep(vec2(0.0), vec2(0.04), s) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - s);
        sure *= edge.x * edge.y;
        seen = vec4(min(textureLod(tPlanar, s, (1.0 - shine) * 3.5).rgb, vec3(12.0)), 1.0);
        if (sure > 0.97) { color = seen; return; }
      }
    #endif
    // Wet ground is flatter than its stones: lean on the true normal only a little.
    vec3 n = normalize(mix(up, own, 0.35));
    float j = dither(gl_FragCoord.xy);
    vec3 ray = reflect(normalize(c), normalize(n + (uToView * vec3(dither(gl_FragCoord.yx + 5.0) - 0.5, 0.0, dither(gl_FragCoord.xy + 11.0) - 0.5)) * 0.09 * (1.2 - shine)));
    float span = 0.35 + -c.z * 0.03, t = span * j + 0.12, last = 0.0;
    for (int i = 0; i < ${o.reflectionSteps}; i++) {
      vec3 p = c + ray * t;
      if (p.z > -0.15) break;
      vec4 q = uProj * vec4(p, 1.0); vec2 s = q.xy / q.w * 0.5 + 0.5;
      if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
      float sd = rawDepth(s), gap = viewAt(s, sd).z - p.z;
      if (sd < 1.0 && gap > 0.0 && gap < span * 2.2 + 0.4) {
        float a = last, b = t;
        for (int k = 0; k < 4; k++) {
          float m = (a + b) * 0.5; vec3 h = c + ray * m; vec4 w = uProj * vec4(h, 1.0); vec2 e = w.xy / w.w * 0.5 + 0.5;
          if (viewAt(e).z > h.z) { b = m; s = e; } else a = m;
        }
        vec2 edge = smoothstep(vec2(0.0), vec2(0.10), s) * smoothstep(vec2(0.0), vec2(0.10), 1.0 - s);
        color = vec4(min(textureLod(tScene, s, 1.0).rgb, vec3(12.0)), edge.x * edge.y * (1.0 - smoothstep(60.0, 130.0, t)));
        break;
      }
      last = t; span *= 1.17; t += span;
    }
    #ifdef PLANAR
      color = mix(color, seen, sure);
    #endif
  }`;

/** Metres of air that are marched; beyond that fog is worked out. */
export const AIR_REACH = 190;

/** Light that the air between the eye and the scene throws at the eye, and how much of the
 *  scene comes through (alpha). Where a house or a tree stands in the sun the air is dark:
 *  that makes the shafts. At night street lamps and the own beam light it. */
export const airShader = (steps: number) => /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL} ${SKY_GLSL} ${NIGHT_GLSL}
  uniform highp sampler2DShadow tNear; uniform highp sampler2DShadow tFar; uniform mat4 uNearM; uniform mat4 uFarM; uniform float uShafts;
  uniform mat3 uToWorld; uniform vec3 uEye; uniform sampler2D uNoise; uniform float uHaze; uniform float uMist; uniform float uFloor; uniform float uWind;
  float sunAt(vec3 p) {
    if (uShafts < 0.5) return 1.0;
    vec3 a = (uNearM * vec4(p, 1.0)).xyz; vec2 e = abs(a.xy - 0.5);
    if (max(e.x, e.y) < 0.495) return textureLod(tNear, vec3(a.xy, a.z - 0.0002), 0.0);
    a = (uFarM * vec4(p, 1.0)).xyz; e = abs(a.xy - 0.5);
    return max(e.x, e.y) < 0.495 ? textureLod(tFar, vec3(a.xy, a.z - 0.0006), 0.0) : 1.0;
  }
  void main() {
    float d = rawDepth(u); vec3 v = viewAt(u, d), dir = normalize(uToWorld * v);
    float len = min(length(v), ${AIR_REACH}.0), j = bayer(gl_FragCoord.xy), last = 0.0, through = 1.0; vec3 sum = vec3(0.0);
    float g = max(dot(dir, uSunDir), 0.0);
    vec3 flat_ = normalize(vec3(dir.x, max(dir.y, 0.004), dir.z)), sky = airColor(flat_), glow = uSunCol * (0.055 * pow(g, 5.0) + 0.10 * pow(g, 40.0));
    sky = max(sky - glow, 0.0);
    glow += uSunCol * (0.10 * g * g * g + 0.03);
    for (int i = 0; i < ${steps}; i++) {
      float f = (float(i) + j) / ${steps}.0, t = len * f * (0.35 + 0.65 * f), next = len * (f + ${(1 / steps).toFixed(5)}) * (0.35 + 0.65 * (f + ${(1 / steps).toFixed(5)}));
      vec3 p = uEye + dir * t; float h = max(p.y - uFloor, 0.0);
      // Mist lies in slow banks close to the ground.
      vec2 w = p.xz / 47.0 + vec2(uWind, uWind * 0.6);
      float bank = textureLod(uNoise, w, 1.0).r * 0.6 + textureLod(uNoise, w * 2.7 + h * 0.021 - uWind, 1.0).a * 0.4;
      float thick = uHaze * 0.0011 * exp(-h * 0.006) + uMist * exp(-h * 0.085) * smoothstep(0.25, 0.75, bank);
      float a = 1.0 - exp(-thick * (next - t));
      vec3 light = sky + glow * sunAt(p);
      if (uLampAt.w + uBeamOn > 0.0) light += nightAir(p);
      sum += through * a * light; through *= 1.0 - a;
    }
    color = vec4(sum, through);
  }`;

/** Takes the 4 x 4 pattern out of the marched air, without bleeding over edges. */
export const AIR_BLUR = /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL} uniform sampler2D tMap; uniform vec2 uHalf;
  void main() {
    float mid = -viewAt(u).z, w = 0.0; vec4 sum = vec4(0.0);
    for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
      vec2 p = u + (vec2(x, y) + 0.5) / uHalf; float k = exp(-abs(-viewAt(p).z - mid) / (0.5 + mid * 0.10)) + 1e-3;
      sum += textureLod(tMap, p, 0.0) * k; w += k;
    }
    color = sum / w;
  }`;

/** Puts shade, reflections and air on the scene. Still linear light. */
export const COMPOSE = /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL} ${SKY_GLSL}
  uniform sampler2D tScene; uniform sampler2D tAo; uniform sampler2D tMirror; uniform sampler2D tAir;
  uniform mat3 uToWorld; uniform vec3 uEye; uniform float uExposure; uniform float uHaze; uniform float uFar; uniform vec2 uHalf;
  /** Half-size pictures, keeping to samples at this pixel's distance. */
  void soft(float z, out float ao, out vec4 air) {
    vec2 p = u * uHalf - 0.5, f = fract(p), b = (floor(p) + 0.5) / uHalf, t = 1.0 / uHalf; float w = 0.0; ao = 0.0; air = vec4(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i & 1, i >> 1), q = b + o * t, v = textureLod(tAo, q, 0.0).rg;
      float k = (o.x > 0.5 ? f.x : 1.0 - f.x) * (o.y > 0.5 ? f.y : 1.0 - f.y) * exp(-abs(v.g * 400.0 - z) / (0.3 + z * 0.05)) + 1e-4;
      ao += v.r * k; w += k;
      #ifdef AIR
        air += textureLod(tAir, q, 0.0) * k;
      #endif
    }
    ao /= w; air /= w;
  }
  void main() {
    vec4 px = textureLod(tScene, u, 0.0); vec3 c = max(px.rgb, vec3(0.0));
    float d = rawDepth(u); vec3 v = viewAt(u, d), dir = normalize(uToWorld * v);
    float ao = 1.0; vec4 air = vec4(0.0, 0.0, 0.0, 1.0);
    if (d < 1.0) {
      float away = length(v);
      soft(-v.z, ao, air);
      // Full sun fills its own corners; shade does not.
      float bright = clamp(dot(c, vec3(0.3, 0.55, 0.15)) * uExposure * 0.9, 0.0, 1.0);
      c *= mix(ao, 1.0, bright * bright * 0.55);
      #ifdef MIRROR
        float shine = 1.0 - px.a;
        if (shine > 0.02) {
          vec4 m = vec4(0.0); vec2 t = 1.0 / uHalf;
          for (int i = 0; i < 9; i++) m += textureLod(tMirror, u + (vec2(i % 3, i / 3) - 1.0) * vec2(0.8, 2.2) * (1.35 - shine) * t, 0.0) * (i == 4 ? 0.2 : 0.1);
          float face = clamp(-dir.y, 0.0, 1.0), fresnel = 0.03 + 0.97 * pow(1.0 - face, 5.0);
          float k = shine * mix(fresnel, 1.0, 0.045);
          c = mix(c, c * 0.35 + m.rgb / max(m.a, 1e-3), clamp(k, 0.0, 0.9) * m.a);
        }
      #endif
      // Thicker near the ground, and closed at the edge of what is loaded.
      float level = exp(-max(uEye.y + dir.y * away * 0.5, 0.0) * 0.006), from = 0.0;
      #ifdef AIR
        c = c * air.a + air.rgb; from = ${AIR_REACH}.0;
      #endif
      float fog = 1.0 - exp(-max(away - from, 0.0) * uHaze * 0.0011 * level);
      fog = max(fog, smoothstep(uFar * 0.72, uFar, away));
      c = mix(c, airColor(normalize(vec3(dir.x, max(dir.y, 0.004), dir.z))), fog);
    }
    #ifdef AIR
      else c = mix(c, textureLod(tAir, u, 0.0).rgb + c * textureLod(tAir, u, 0.0).a, 1.0 - smoothstep(0.02, 0.35, dir.y));
    #endif
    color = vec4(c, 1.0);
  }`;

/** How far each spot of the picture has moved since the last frame, in picture widths. First from the camera alone. */
export const FLOW = /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL} uniform mat4 uBack; uniform float uShutter; uniform float uMost;
  void main() {
    vec4 p = uBack * vec4(viewAt(u), 1.0); vec2 v = (u - (p.xy / p.w * 0.5 + 0.5)) * uShutter;
    float aspect = uFull.x / uFull.y, l = length(v * vec2(1.0, 1.0 / aspect));
    color = vec4(v * min(1.0, uMost / max(l, 1e-6)), -viewAt(u).z, 1.0);
  }`;

/** Then whatever moves by itself, drawn as the box around it: inside the box the spot moved with the box. */
export const MOVER_VERT = /* glsl */ `
  in vec4 back0; in vec4 back1; in vec4 back2; flat out mat4 vInto; flat out mat4 vBack; uniform mat4 uViewProj;
  void main() {
    vInto = inverse(instanceMatrix); vBack = transpose(mat4(back0, back1, back2, vec4(0.0, 0.0, 0.0, 1.0)));
    gl_Position = uViewProj * instanceMatrix * vec4(position, 1.0);
  }`;
export const MOVER = /* glsl */ `
  flat in mat4 vInto; flat in mat4 vBack; out vec4 color; ${VIEW_GLSL}
  uniform mat3 uToWorld; uniform vec3 uEye; uniform mat4 uLast; uniform float uShutter; uniform float uMost; uniform vec2 uHalf;
  void main() {
    vec2 u = gl_FragCoord.xy / uHalf; vec3 v = viewAt(u), w = uEye + uToWorld * v, in_ = abs((vInto * vec4(w, 1.0)).xyz);
    if (max(in_.x, max(in_.y, in_.z)) > 0.5) discard;
    vec4 p = uLast * vBack * vec4(w, 1.0); vec2 m = (u - (p.xy / p.w * 0.5 + 0.5)) * uShutter;
    float aspect = uFull.x / uFull.y, l = length(m * vec2(1.0, 1.0 / aspect));
    color = vec4(m * min(1.0, uMost / max(l, 1e-6)), -v.z, 1.0);
  }`;

export const FLOW_TILE = 20;
/** Longest move in a tile, then in its neighbours. */
export const TILE_MAX = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tMap; uniform int uSide;
  void main() {
    vec2 best = vec2(0.0); float most = 0.0; ivec2 size = textureSize(tMap, 0), at = ivec2(gl_FragCoord.xy);
    for (int y = 0; y < uSide; y += uSide > 3 ? 2 : 1) for (int x = 0; x < uSide; x += uSide > 3 ? 2 : 1) {
      ivec2 p = uSide > 3 ? at * uSide + ivec2(x, y) : at + ivec2(x, y) - 1;
      vec2 v = texelFetch(tMap, clamp(p, ivec2(0), size - 1), 0).xy; float l = dot(v, v);
      if (l > most) { most = l; best = v; }
    }
    color = vec4(best, 0.0, 1.0);
  }`;

/** Smears along the longest move nearby; still things in front stay sharp, moving things spill over their edge. */
export const SMEAR = (taps: number) => /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL} uniform sampler2D tMap; uniform sampler2D tFlow; uniform sampler2D tTiles;
  void main() {
    vec4 own = textureLod(tMap, u, 0.0);
    vec2 way = textureLod(tTiles, u + (vec2(dither(gl_FragCoord.yx), dither(gl_FragCoord.xy + 31.0)) - 0.5) / vec2(textureSize(tTiles, 0)) * 0.6, 0.0).xy;
    float far = length(way * uFull);
    if (far < 1.0) { color = own; return; }
    vec3 f = textureLod(tFlow, u, 0.0).xyz; float mine = length(f.xy * uFull), w = 1.0 / max(mine, 0.5), j = dither(gl_FragCoord.xy) - 0.5;
    // What moves fast itself smears its own way: a wheel goes round.
    if (mine > far * 0.35) { way = f.xy; far = mine; }
    vec3 sum = own.rgb * w;
    for (int i = 0; i < ${taps}; i++) {
      float t = (float(i) + 0.5 + j) / ${taps}.0 - 0.5; vec2 p = u + way * t;
      vec3 g = textureLod(tFlow, p, 0.0).xyz; float off = abs(t) * far, theirs = length(g.xy * uFull), size = 0.02 * min(f.z, g.z) + 0.05;
      float front = clamp(1.0 + (f.z - g.z) / size, 0.0, 1.0), behind = clamp(1.0 + (g.z - f.z) / size, 0.0, 1.0);
      float k = front * clamp(1.0 - off / max(theirs, 0.5), 0.0, 1.0) + behind * clamp(1.0 - off / max(mine, 0.5), 0.0, 1.0)
        + 2.0 * (1.0 - smoothstep(0.95, 1.05, off / max(theirs, 0.5))) * (1.0 - smoothstep(0.95, 1.05, off / max(mine, 0.5)));
      sum += textureLod(tMap, p, 0.0).rgb * k; w += k;
    }
    color = vec4(sum / w, 1.0);
  }`;

export const DOWN = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
  vec3 at(vec2 o) { vec3 c = textureLod(tMap, u + o * uTexel, 0.0).rgb; return uFirst > 0.0 ? min(c, vec3(30.0)) : c; }
  float k(vec3 c) { return uFirst > 0.0 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * uFirst) : 1.0; }
  void main() {
    vec3 a = at(vec2(-1, -1)), b = at(vec2(1, -1)), c = at(vec2(-1, 1)), d = at(vec2(1, 1)), e = at(vec2(0));
    float ka = k(a), kb = k(b), kc = k(c), kd = k(d), ke = k(e) * 2.0;
    color = vec4((a * ka + b * kb + c * kc + d * kd + e * ke) / (ka + kb + kc + kd + ke), 1.0);
  }`;

export const UP = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tMap; uniform sampler2D tWide; uniform vec2 uTexel; uniform float uMix;
  void main() {
    vec3 s = vec3(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
      s += textureLod(tWide, u + vec2(x, y) * uTexel, 0.0).rgb * float((2 - abs(x)) * (2 - abs(y)));
    color = vec4(mix(textureLod(tMap, u, 0.0).rgb, s / 16.0, uMix), 1.0);
  }`;

/** Bloom, tone, colour. */
export const FINAL = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tScene; uniform sampler2D tBloom;
  uniform float uExposure; uniform float uTime; uniform float uNight; uniform vec3 uShade; uniform vec3 uLight; uniform vec2 uGrade;
  vec3 aces(vec3 x) {
    x = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * x;
    x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081);
    return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * x, 0.0, 1.0);
  }
  /** Brightness as the eye will see it, so a lamp does not drown its edge. */
  float seen(vec3 c) { float l = dot(c, vec3(0.299, 0.587, 0.114)) * uExposure; return sqrt(l / (1.0 + l)); }
  /** Edges left by the smear, wires, railings: blend along the edge (after FXAA, Timothy Lottes). */
  vec3 smoothed(vec2 at) {
    vec2 px = 1.0 / vec2(textureSize(tScene, 0)); vec3 mid = textureLod(tScene, at, 0.0).rgb;
    float m = seen(mid), a = seen(textureLod(tScene, at + vec2(-0.5, -0.5) * px, 0.0).rgb), b = seen(textureLod(tScene, at + vec2(0.5, -0.5) * px, 0.0).rgb),
      c = seen(textureLod(tScene, at + vec2(-0.5, 0.5) * px, 0.0).rgb), d = seen(textureLod(tScene, at + vec2(0.5, 0.5) * px, 0.0).rgb);
    float low = min(m, min(min(a, b), min(c, d))), high = max(m, max(max(a, b), max(c, d)));
    if (high - low < max(0.035, high * 0.11)) return mid;
    vec2 way = vec2(c + d - a - b, a + c - b - d); way.x = -way.x; way = -way;
    way = clamp(way / (min(abs(way.x), abs(way.y)) + max((a + b + c + d) * 0.03, 0.008)), -7.0, 7.0) * px;
    vec3 near = 0.5 * (textureLod(tScene, at - way / 6.0, 0.0).rgb + textureLod(tScene, at + way / 6.0, 0.0).rgb);
    vec3 wide = 0.5 * near + 0.25 * (textureLod(tScene, at - way * 0.5, 0.0).rgb + textureLod(tScene, at + way * 0.5, 0.0).rgb);
    float w = seen(wide); return w < low || w > high ? near : wide;
  }
  void main() {
    vec2 q = u - 0.5; float rim = dot(q, q);
    // A cheap lens: the colours part a little in the corners.
    vec2 part = q * rim * 0.0035;
    vec3 c = smoothed(u);
    if (rim > 0.06) {
      vec3 here = textureLod(tScene, u, 0.0).rgb;
      c = max(c + smoothstep(0.06, 0.16, rim) * 0.7 * vec3(textureLod(tScene, u + part, 0.0).r - here.r, 0.0, textureLod(tScene, u - part, 0.0).b - here.b), min(c, here) * 0.5);
    }
    c = mix(c, textureLod(tBloom, u, 0.0).rgb, 0.06 + 0.07 * uNight);
    q.x *= 0.8;
    c *= 1.0 - dot(q, q) * 0.62;
    c = aces(c * uExposure * 1.18);
    // Grade: shade and light each get their own cast, then contrast about the middle, then colour.
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c *= mix(uShade, uLight, smoothstep(0.02, 0.62, l));
    c = 0.2 * pow(max(c, 1e-5) * 5.0, vec3(uGrade.y));
    l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = max(mix(vec3(l), c, uGrade.x), 0.0);
    c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    float grain = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    color = vec4(c + grain * (0.012 + 0.012 * uNight) * (1.0 - l * 0.7), 1.0);
  }`;
