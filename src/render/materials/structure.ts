import * as THREE from 'three';
import { skyUniforms } from '../atmosphere';
import type { NightLights } from '../NightLights';
import { SURF, SURF_GLSL, surfaceUniforms } from '../surfaces';
import { STYLE } from '../../map/build/mesh';

const is = (s: keyof typeof STYLE) => `(vStyle == ${STYLE[s]}.0)`;

/** Facades are drawn from wall metres. Floors are counted from the ground floor
 *  of the house, not from the foot of the wall, which is buried. A window is
 *  drawn only where its sill clears the real ground at that place. */
const FACADE = /* glsl */ `
  float u = vWall.x, v = vWall.y, len = max(vWall.z, 0.01), high = vWall.w;
  float px = max(fwidth(u), fwidth(v)) + 1e-4, crisp = 1.0 - smoothstep(0.05, 0.22, px);
  float soil = mix(vFoot.x, vFoot.y, clamp(u / len, 0.0, 1.0)), above = v - soil;
  bool timber = ${is('timber')}, panel = ${is('panel')}, office = ${is('office')};
  bool brick = ${is('brick')}, church = ${is('church')};
  bool homes = ${is('homes')} || timber || panel || brick;
  // Dressed limestone is grey, plaster and burnt brick are not.
  bool grey = vTint.r - vTint.b < 0.10;
  bool wallLike = homes || office || church || ${is('hall')} || ${is('stone')};
  vec4 stain = texture2D(uNoise, vec2(u, v) / 11.0 + vSeed), rough_ = texture2D(uNoise, vec2(u, v) / 1.7);
  if (wallLike) {
    col *= 0.88 + 0.20 * stain.r;
    col *= 1.0 + (rough_.g - 0.5) * 0.10 * crisp;
    bool rubble = ${is('stone')} || (church || brick) && grey, burnt = brick && !grey;
    #ifdef STANDARD
    // Photographed relief and wear; the colour stays that of the house.
    float layer = burnt ? ${SURF.brick}.0 : rubble ? ${SURF.stone}.0 : timber ? ${SURF.boards}.0 : panel || office || ${is('hall')} ? ${SURF.concrete}.0 : ${SURF.plaster}.0;
    float tile = burnt ? 1.08 : rubble ? 2.5 : timber ? 1.02 : panel || office ? 2.9 : 3.7;
    vec2 wp = vec2(u, -v) / tile, wx = dFdx(wp), wy = dFdy(wp);
    if (px < 0.35) {
      wp.x += timber ? floor(wp.y * 6.0) * 0.37 : vSeed * 3.0;
      vec4 face = surf(layer, wp, wx, wy);
      float near_ = 1.0 - smoothstep(0.12, 0.35, px);
      col *= mix(1.0, burnt ? mix(0.78 + 0.34 * stain.g, 1.0, 0.3) : face.z, near_ * (timber ? 0.75 : rubble ? 0.9 : 0.4));
      if (burnt) { float mortar = 1.0 - smoothstep(0.10, 0.34, face.w); col = mix(col * mix(1.0, face.z, 0.3), vec3(0.34, 0.32, 0.30), mortar * 0.8 * near_); }
      gPhoto = face.xy * near_ * (burnt ? 1.3 : rubble ? 1.5 : timber ? 2.6 : 1.5);
    }
    #else
    if (${is('hall')}) col *= 0.90 + 0.10 * mix(0.5, smoothstep(0.25, 0.4, abs(fract(u * 3.0) - 0.5)), crisp);
    if (${is('stone')} || (church || brick) && grey) {
      vec2 b = vec2(u / 0.9 + 0.5 * floor(mod(v / 0.42, 2.0)), v / 0.42), e = abs(fract(b) - 0.5);
      col *= mix(0.93, 0.84 + 0.16 * h21(floor(b)), crisp) * (1.0 - 0.22 * crisp * max(smoothstep(0.47, 0.49, e.x), smoothstep(0.44, 0.48, e.y)));
    }
    if (brick && !grey) {
      vec2 b = vec2(u / 0.26 + 0.5 * floor(mod(v / 0.077, 2.0)), v / 0.077), e = abs(fract(b) - 0.5);
      float close = 1.0 - smoothstep(0.012, 0.05, px);
      col *= mix(0.94, 0.78 + 0.34 * h21(floor(b)), close);
      col = mix(col, vec3(0.33, 0.31, 0.29), 0.55 * close * max(smoothstep(0.455, 0.475, e.x), smoothstep(0.40, 0.44, e.y)));
      col *= 0.90 + 0.2 * stain.a;
    }
    if (timber) {
      float b = fract(v / 0.17);
      col *= 1.0 - 0.26 * crisp * (1.0 - smoothstep(0.0, 0.16, b)) + 0.05 * crisp * b;
    }
    #endif
    if (timber) {
      float corner = 1.0 - band(u, 0.14, len - 0.14, px);
      col = mix(col, vec3(0.62, 0.60, 0.55), corner * 0.75);
    }
  }
  if ((homes || office) && len > 1.5) {
    const float BASE = 0.55;                    // plinth, metres above the ground floor
    float top = high - 0.35;
    float floors = vFloors > 0.0 ? vFloors : max(1.0, floor((top - BASE) / (panel ? 2.75 : 3.05)));
    float fh = max((top - BASE) / floors, 1.9);
    float cols = max(1.0, floor(len / (office ? 2.2 : panel ? 3.2 : 2.8))), cw = len / cols;
    vec2 cell = vec2(u / cw, (v - BASE) / fh), id = floor(cell);
    vec2 at = (cell - id - vec2(0.5, 0.56)) * vec2(cw, fh);     // metres from the window centre
    float mid = mix(vFoot.x, vFoot.y, (id.x + 0.5) / cols);     // ground below this window
    bool street = id.y == 0.0 && abs(mid) < 0.7;
    bool shop = street && !timber && !panel && high > 6.5 && fract(vSeed * 13.7) > 0.55;
    float dice = h21(id + 3.0);
    vec2 size = office ? vec2(cw * 0.46, fh * 0.37) : vec2(min(timber ? 0.5 : 0.62, cw * 0.34), min(fh * 0.25, 0.85));
    if (panel && fract(id.x * 0.5 + vSeed) < 0.5) size.x = min(cw * 0.40, 1.05);
    if (shop) { size = vec2(cw * 0.42, fh * 0.36); at.y += fh * 0.05; }

    float sill = BASE + (id.y + 0.56) * fh - size.y - (shop ? fh * 0.05 : 0.0);
    // The whole window, frame and sill clear the snow, or there is none.
    float open = step(mid + 0.45, sill) * step(id.y, floors - 0.5) * step(sill + 2.0 * size.y, high - 0.1);

    // House door: from the real ground up, once per wall that has a street floor.
    float doorCol = floor(h21(vec2(7.0, 1.0)) * cols);
    bool door = homes && len > 5.0 && id.x == doorCol && abs(mid) < 1.1 && v < BASE + fh;
    if (door) open = 0.0;

    // Plinth, joints, string course, cornice
    float plinth = 1.0 - smoothstep(BASE - 0.12 - px, BASE - 0.12 + px, v);
    if (!office) col = mix(col, vec3(0.20, 0.195, 0.185) * (0.75 + 0.5 * rough_.a), plinth * 0.85);
    if (panel) {
      vec2 j = abs(fract(vec2(cell.x * 0.5, cell.y)) - 0.5);
      float line = max(smoothstep(0.5 - 0.02 / cw - px / cw, 0.5, j.x), smoothstep(0.5 - 0.03 / fh - px / fh, 0.5, j.y));
      col *= 1.0 - 0.30 * line * crisp;
    }
    if (homes && !timber && !panel) {
      col = mix(col, col * 1.22, band(v, BASE + fh - 0.10, BASE + fh + 0.10, px) * step(1.5, floors) * 0.8);
      col = mix(col, col * 1.18, band(v, high - 0.36, high, px));
      col *= 1.0 - 0.35 * band(v, high - 0.46, high - 0.36, px);
    }

    vec2 a = abs(at);
    float glass = box(a, size, px) * open;
    float trim = box(a, size + (timber ? 0.13 : 0.10), px) * open * (office ? 0.0 : 1.0);
    col = mix(col, timber ? vec3(0.66, 0.65, 0.61) : col * 1.22, trim * 0.85);
    gPhoto *= 1.0 - max(trim, glass);
    gHigh = trim * (timber ? 0.03 : 0.045) - glass * (timber ? 0.05 : 0.12);
    // Frame, mullion and transom, then the pane set back in shade.
    vec2 pane = office ? vec2(size.x, size.y) : size - 0.055;
    float bars = box(a, pane, px);
    if (!office) {
      bars *= 1.0 - (1.0 - smoothstep(0.022, 0.022 + px, a.x)) * step(shop ? 9.0 : 0.0, 1.0);
      if (!panel && !shop) bars *= 1.0 - (1.0 - smoothstep(0.022, 0.022 + px, abs(at.y - size.y * 0.35)));
    }
    bars = mix(box(a, pane, px) * (office ? 1.0 : 0.88), bars, crisp) * open;
    vec3 frameCol = office ? vec3(0.09, 0.10, 0.11) : fract(vSeed * 5.3) > 0.35 ? vec3(0.60, 0.60, 0.58) : vec3(0.17, 0.12, 0.09);
    float lit = step(mix(0.86, 0.52, uNight), h21(id * 1.7 + 11.0));
    if (shop) lit = step(mix(0.45, 0.30, uNight), fract(vSeed * 23.3)); // a shop lights all its windows
    vec3 eye = normalize(vViewPosition), n = normalize(vNormal);
    float graze = pow(1.0 - clamp(abs(dot(eye, n)), 0.0, 1.0), 3.0);
    vec3 inside = mix(vec3(0.028, 0.034, 0.044), vec3(0.10, 0.10, 0.095), dice * step(0.4, dice) * step(-0.1, at.y) * (shop || office ? 0.25 : 1.0));  // curtains
    #ifndef STANDARD
    inside += vec3(0.30, 0.36, 0.44) * (0.10 + 0.75 * graze) * (0.75 + 0.35 * at.y / size.y) * (1.0 - uNight);
    #endif
    inside *= 1.0 - 0.55 * smoothstep(size.y - 0.22, size.y - 0.04, at.y);
    col = mix(col, frameCol, glass);
    col = mix(col, inside, bars);
    gGloss = bars;
    gHigh -= bars * (office ? 0.01 : 0.035);
    vec3 lamp = mix(vec3(1.0, 0.60, 0.26), vec3(1.0, 0.82, 0.56), dice);
    float far = 1.0 - crisp;
    gGlow = bars * mix(lit, mix(0.14, 0.48, uNight), far * 0.5) * lamp * (shop ? 0.9 : 0.62) * (0.85 + 0.2 * rough_.r);
    if (shop) gGlow += bars * lamp * 0.05 * smoothstep(-size.y, size.y, at.y);
    #ifdef STANDARD
    // Behind a lit pane near the car lies a room: follow the look into a box.
    if (bars * lit * crisp > 0.01) {
      vec3 nw = normalize((vec4(n, 0.0) * viewMatrix).xyz), look = normalize(vNightAt - cameraPosition);
      vec3 ray = vec3(dot(look, vec3(nw.z, 0.0, -nw.x)), look.y, max(-dot(look, nw), 0.02));
      vec3 room = vec3(cw * 0.5, fh * 0.5, shop ? 6.0 : 3.6), o = vec3(at.x, at.y + (0.56 - 0.5) * fh, 0.0);
      vec3 into = vec3(ray.x > 0.0 ? max(ray.x, 1e-4) : min(ray.x, -1e-4), ray.y > 0.0 ? max(ray.y, 1e-4) : min(ray.y, -1e-4), ray.z);
      vec3 far3 = (vec3(sign(into.xy) * room.xy, room.z) - o) / into;
      float hit = min(far3.x, min(far3.y, far3.z)); vec3 q = o + ray * hit;
      float depth = q.z / room.z;
      vec3 paper = mix(vec3(0.80, 0.72, 0.58), mix(vec3(0.62, 0.72, 0.66), vec3(0.80, 0.60, 0.50), step(0.75, dice)), step(0.45, dice)), c = paper;
      if (hit == far3.y) c = ray.y > 0.0 ? vec3(0.95, 0.93, 0.88) : vec3(0.34, 0.24, 0.16);
      else if (hit == far3.z || shop) {
        vec2 w = hit == far3.z ? q.xy : vec2(q.z, q.y);
        if (shop) {
          // Shelves as high as a hand reaches; every shop sells things of its own colours.
          float shelf = fract(w.y / 0.42), item = h21(floor(vec2(w.x / 0.17, w.y / 0.42)) + id);
          vec3 hue = 0.5 + 0.5 * cos(6.283 * (vec3(0.0, 0.33, 0.67) + fract(vSeed * 31.0) + 0.16 * item));
          vec3 thing = mix(vec3(0.62, 0.58, 0.52), hue, 0.45) * (0.45 + 0.55 * fract(item * 7.0));
          if (w.y < 0.42 && fract(w.x / 2.3 + 0.2) < 0.84) c = shelf < 0.10 ? vec3(0.55) : shelf < 0.45 + 0.45 * fract(item * 13.0) ? thing : vec3(0.42, 0.38, 0.33);
        } else {
          // A cupboard, a picture
          float x = w.x - (dice - 0.5) * cw * 0.5;
          if (abs(x) < 0.55 && w.y < 0.25) c = vec3(0.30, 0.19, 0.11);
          else if (box(abs(vec2(x + 0.9 * sign(dice - 0.6), w.y - 0.25)), vec2(0.28, 0.2), px) > 0.5) c = vec3(0.24, 0.30, 0.36);
        }
      }
      // One lamp under the ceiling
      float d = distance(q, vec3(0.0, room.y - 0.5, room.z * 0.5));
      float shade = 0.35 + 1.5 / (0.8 + d * d * (shop ? 0.10 : 0.45));
      c = c * c * shade * (0.75 + 0.25 * (1.0 - depth));
      bool drawn = !shop && !office && fract(dice * 17.0) < 0.38;                      // curtains drawn
      if (!drawn && !shop && !office) c = mix(c, lamp * 0.75, step(size.x * 0.72, a.x) * (0.8 + 0.2 * sin(at.x * 60.0)));  // or pulled aside
      if (!drawn) gGlow = mix(gGlow, bars * lit * c * lamp * mix(0.22, 0.75, uNight) * (shop ? 1.25 : 1.0), crisp);
      else gGlow *= 0.75 + 0.2 * sin(at.x * 38.0 + dice * 9.0);
    }
    #endif
    // Snow on the sill
    float ledge = band(at.y, -size.y - 0.11, -size.y - 0.03, px) * (1.0 - smoothstep(size.x + 0.10, size.x + 0.10 + px, a.x)) * open;
    if (!office) col = mix(col, vec3(0.78, 0.83, 0.90), ledge * 0.9 * crisp);
    if (!office) gHigh = max(gHigh, ledge * 0.07);

    if (door) {
      vec2 d = vec2(abs(at.x), v - mid);
      float leaf = (1.0 - smoothstep(0.55, 0.55 + px, d.x)) * band(d.y, -1.0, 2.15, px);
      float jamb = (1.0 - smoothstep(0.68, 0.68 + px, d.x)) * band(d.y, -1.0, 2.30, px);
      vec3 wood = mix(vec3(0.14, 0.075, 0.045), vec3(0.055, 0.085, 0.075), step(0.5, fract(vSeed * 9.1)));
      wood *= 1.0 - 0.35 * crisp * band(d.y, 1.35, 1.42, px) - 0.3 * crisp * step(d.x, 0.012 + px);
      col = mix(col, vec3(0.45, 0.44, 0.41), jamb);
      col = mix(col, wood, leaf);
      gHigh += jamb * 0.05 - leaf * 0.12 - leaf * 0.02 * band(abs(d.y - 0.75), -0.1, 0.45, px) * (1.0 - smoothstep(0.4, 0.4 + px, d.x));
      gPhoto *= 1.0 - jamb;
      float light = box(vec2(d.x, abs(d.y - 1.78)), vec2(0.36, 0.22), px) * leaf;
      col = mix(col, vec3(0.05), light);
      gGlow += light * lamp * 0.4;
    }
  }
  if (${is('hall')} && len > 9.0 && high > 4.2 && vSeed > 0.35) {
    // Workshops get their daylight from a band of panes below the roof.
    float cw = len / floor(len / 6.0), x = abs(fract(u / cw) - 0.5) * cw, tall = min(1.5, high * 0.2);
    float band_ = band(v, high - 0.7 - tall, high - 0.7, px) * (1.0 - smoothstep(cw * 0.42, cw * 0.42 + px, x));
    vec2 e = abs(fract(vec2(u / 0.9, (v - high) / (tall * 0.5))) - 0.5);
    float pane = band_ * (1.0 - crisp * max(smoothstep(0.455, 0.475, e.x), smoothstep(0.45, 0.47, e.y)));
    float lit = step(0.62, h21(vec2(floor(u / cw), 3.0)));
    col = mix(col, vec3(0.16, 0.17, 0.18), band_);
    col = mix(col, vec3(0.05, 0.06, 0.07), pane);
    gGloss = pane * 0.9;
    gGlow = pane * lit * mix(0.10, 0.34, uNight) * vec3(0.86, 0.95, 1.0) * 0.5;
  }
  if (church && len > 3.6 && high > 5.5) {
    // Pointed windows with leaded glass between shallow buttresses.
    float bays = max(1.0, floor(len / 5.4)), cw = len / bays, id = floor(u / cw), x = abs(u / cw - id - 0.5) * cw;
    float foot = max(1.9, high * 0.20), tip = min(high * 0.84, foot + 9.0), wide = clamp(cw * 0.16, 0.38, 0.95), arch = tip - wide * 2.1;
    float half_ = wide * (1.0 - pow(clamp((v - arch) / (tip - arch), 0.0, 1.0), 1.7));
    float mid = mix(vFoot.x, vFoot.y, (id + 0.5) / bays), open = step(mid + 1.2, foot) * band(v, foot, tip, px);
    float trim = open * (1.0 - smoothstep(half_ + 0.24, half_ + 0.24 + px, x)) * step(0.02, half_);
    float glass = open * (1.0 - smoothstep(half_, half_ + px, x)) * step(0.02, half_);
    col *= 1.0 - 0.16 * smoothstep(cw * 0.5 - 0.42 - px, cw * 0.5 - 0.42, x) * step(1.5, bays);
    col = mix(col, col * 1.28 + 0.02, trim * 0.8);
    vec2 lead = abs(fract(vec2(x / 0.32, v / 0.45)) - 0.5);
    float bars = max(smoothstep(0.44, 0.48, max(lead.x, lead.y)) * crisp, (1.0 - smoothstep(0.05, 0.05 + px, x)));
    col = mix(col, mix(vec3(0.035, 0.042, 0.055), vec3(0.10, 0.10, 0.10), bars), glass);
    gGloss = glass * (1.0 - bars) * 0.8;
    gGlow = glass * (1.0 - bars) * vec3(1.0, 0.66, 0.34) * 0.16 * uNight;
    float ledge = band(v, foot - 0.10, foot + 0.02, px) * (1.0 - smoothstep(wide + 0.15, wide + 0.15 + px, x)) * step(mid + 1.2, foot);
    col = mix(col, vec3(0.78, 0.83, 0.90), ledge * 0.9 * crisp);
  }
  if (${is('pane')}) {
    // A single window: u, v from its middle, len and high are half its size.
    vec2 a = abs(vec2(u, v)), size = vec2(len, high);
    float glass = box(a, size, px), bars = box(a, size - 0.05, px) * (1.0 - (1.0 - smoothstep(0.02, 0.02 + px, a.x)) * crisp);
    float lit = step(mix(0.9, 0.6, uNight), fract(vTint.r * 41.7));
    col = mix(vec3(0.60, 0.59, 0.56), vec3(0.42, 0.41, 0.39), glass);
    col = mix(col, vec3(0.03, 0.036, 0.046), bars);
    gGloss = bars;
    gGlow = bars * lit * mix(0.14, 0.45, uNight) * vec3(1.0, 0.72, 0.42) * 0.6;
    col = mix(col, vec3(0.78, 0.83, 0.90), band(v, -high - 0.09, -high - 0.01, px) * crisp);
  }
  if (wallLike) {
    // Splash dirt and a crust of drifted snow where the wall meets the ground.
    col *= 0.72 + 0.28 * smoothstep(0.0, 1.1, above + 0.4 * stain.a);
    float crust = 1.0 - smoothstep(0.02, 0.10 + px, above - 0.26 * stain.a);
    col = mix(col, vec3(0.74, 0.79, 0.86), crust * 0.9);
    gGlow *= 1.0 - crust;
  }
  if (${is('snow')}) {
    vec4 t = texture2D(uNoise, vPlan / 7.0);
    col *= 0.93 + 0.10 * t.r + 0.04 * t.a;
  }
  if (${is('trod')}) {
    // Platforms: snow walked flat with grit in it; stone and paint at the edge, swept but never clean.
    vec4 t = texture2D(uNoise, vPlan / 6.1), g = texture2D(uNoise, vPlan / 1.3);
    float packed = smoothstep(0.34, 0.66, t.r * 0.55 + g.g * 0.45), left = smoothstep(0.50, 0.68, t.g * 0.5 + g.r * 0.5);
    vec3 flat_ = mix(vec3(0.80, 0.83, 0.87), vec3(0.60, 0.605, 0.615), packed * 0.75) * (0.92 + 0.16 * g.r);
    // Soles, each its own way, pressed over one another.
    float sole = 0.0;
    for (int k = 0; k < 2; k++) {
      vec2 at = vPlan / 0.46 + float(k) * vec2(0.37, 0.71), cell = floor(at);
      vec3 h = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9))) + float(k) * 17.0) * 43758.5);
      vec2 d = (at - cell - 0.5 - (h.xy - 0.5) * 0.45) * 0.46;
      float a = h.z * 6.283, s = sin(a), c = cos(a);
      d = vec2(d.x * c + d.y * s, d.y * c - d.x * s);
      float heel = length((d + vec2(0.085, 0.0)) / vec2(0.042, 0.036)), ball = length((d - vec2(0.035, 0.0)) / vec2(0.078, 0.046));
      sole = max(sole, (1.0 - smoothstep(0.75, 1.25, min(heel, ball))) * step(0.42, fract(h.x * 7.3)) * (0.4 + 0.6 * h.y));
    }
    flat_ *= 1.0 - 0.17 * crisp * sole;
    col = vTint.b > 0.85 ? flat_ : mix(col * (0.80 + 0.3 * g.b), flat_, left * 0.85);
  }
  if (${is('roof')}) {
    // u along the eaves, v down the slope, len = how flat, high = tiles or sheet metal.
    vec4 t = texture2D(uNoise, vPlan / 7.0), w = texture2D(uNoise, vec2(u / 3.1, v / 13.0)), g = texture2D(uNoise, vec2(u, v) / 1.3);
    float steep = 1.0 - len, near = 1.0 - smoothstep(0.04, 0.16, px), row, seam;
    if (high > 0.5) {
      vec2 b = vec2(u / 0.24, v / 0.36);
      float roll = abs(fract(b.x) - 0.5) * 2.0;
      row = 1.0 - smoothstep(0.0, 0.22, fract(-b.y));
      gHigh = (roll * roll * 0.045 - 0.03 * row) * near;
      col *= mix(1.0, (0.72 + 0.45 * roll) * (1.0 - 0.45 * row) * (0.80 + 0.4 * h21(floor(b))), near);
    } else {
      seam = 1.0 - smoothstep(0.03, 0.03 + px, abs(fract(u / 0.62) - 0.5) * 0.62);
      row = seam * 0.7;
      gHigh = seam * 0.03 * near;
      col *= (1.0 - 0.35 * seam * near) * (0.86 + 0.28 * t.a);
    }
    col *= 0.80 + 0.35 * t.g;
    // Snow slides off steep roofs in tongues and thins out where the attic is warm.
    float hold = t.r * 0.42 + w.r * 0.40 + w.a * 0.18 + (g.g - 0.5) * 0.10 * near;
    float bare = smoothstep(0.0, 0.10, hold - (1.02 - 1.35 * smoothstep(0.02, 0.62, steep)));
    float thin = smoothstep(0.0, 0.30, hold - (0.98 - 1.35 * smoothstep(0.02, 0.62, steep)) + 0.16);
    vec3 cover = vec3(0.79, 0.845, 0.915) * (0.92 + 0.12 * t.r) * (1.0 - 0.16 * row * near * smoothstep(0.08, 0.3, steep));
    cover = mix(cover, mix(cover, col, 0.35), thin);
    col = mix(cover, col, bare);
    gHigh = mix(gHigh * mix(0.35, 0.8, thin) + 0.05 + 0.05 * t.a * near, gHigh, bare);
  }
  if (${is('road')}) {
    // Bridge deck: u across from the middle, len = half width. Salted, like the streets below.
    vec4 t = texture2D(uNoise, vPlan / 9.3);
    float slow = texture2D(uNoise, vPlan / 61.0).r, grain = texture2D(uNoise, vPlan / 0.71).g;
    vec3 tar = vec3(0.095, 0.096, 0.10) * (0.85 + 0.35 * slow) * (1.0 + (grain - 0.5) * 0.6 * crisp);
    float lane = abs(fract((abs(u) + 0.2) / 3.5) - 0.5) * 3.5 + (texture2D(uNoise, vPlan / 37.0).g - 0.5) * 0.5;
    // The tracks wander, widen and fade, like on the streets.
    float wheel = (1.0 - smoothstep(0.10, 0.62, abs(lane - 0.76))) * (0.25 + 0.75 * smoothstep(0.3, 0.7, slow * 0.55 + t.b * 0.45));
    float slush = clamp(smoothstep(0.35, 0.7, t.r * 0.6 + slow * 0.5) - wheel * 0.4, 0.0, 1.0);
    slush = max(slush * 0.34, smoothstep(len - 1.5, len - 0.7, abs(u) + (t.a - 0.5) * 0.6));
    col = mix(tar * mix(1.12, 0.86, wheel), vec3(0.30, 0.305, 0.32) * (0.8 + 0.4 * t.a), slush);
  }`;

function patch(shader: THREE.WebGLProgramParametersWithUniforms, noise: THREE.Texture, fence: boolean, rich: boolean): void {
  shader.uniforms.uNoise = { value: noise };
  shader.uniforms.uNight = skyUniforms.uNight;
  if (rich) Object.assign(shader.uniforms, surfaceUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 tint; attribute vec4 wall; attribute vec2 foot;
      varying vec3 vTint; varying vec4 vWall; varying vec2 vPlan; flat varying vec2 vFoot; flat varying float vStyle; flat varying float vFloors; flat varying float vSeed;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vTint = tint.rgb; vFloors = floor((tint.a * 255.0 + 0.5) / 16.0); vStyle = floor(tint.a * 255.0 + 0.5 - vFloors * 16.0); vWall = wall; vFoot = foot;
      vPlan = (modelMatrix * vec4(position, 1.0)).xz;
      vSeed = fract(wall.z * 7.31 + wall.w * 3.17);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform sampler2D uNoise;
      varying vec3 vTint; varying vec4 vWall; varying vec2 vPlan; flat varying vec2 vFoot; flat varying float vStyle; flat varying float vFloors; flat varying float vSeed;
      vec2 gPhoto; float gHigh; ${rich ? SURF_GLSL : ''}
      vec3 gGlow; float gGloss; uniform float uNight;
      float h21(vec2 p) { p = fract(p * vec2(0.1031, 0.1030) + vSeed); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.7); }
      float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
      float box(vec2 a, vec2 h, float w) { vec2 s = 1.0 - smoothstep(h - w, h + w, a); return s.x * s.y; }`)
    .replace('#include <color_fragment>', `
      vec3 col = pow(vTint, vec3(2.2));
      gGlow = vec3(0.0); gGloss = 0.0; gPhoto = vec2(0.0); gHigh = 0.0;
      ${fence ? `
      // How much of this pixel the bars and the two rails cover. Far away that is a soft grey veil, not a pattern.
      float fw = max(fwidth(vWall.x) * 7.0, 1e-4), fy = max(fwidth(vWall.y), 1e-4), top = vWall.w - 0.06;
      float bar = clamp((0.14 - abs(fract(vWall.x * 7.0) - 0.5)) / fw + 0.5, 0.0, 1.0);
      bar = mix(bar, 0.28, smoothstep(0.35, 0.9, fw));
      float railing = clamp((0.06 - abs(vWall.y - top)) / fy + 0.5, 0.0, 1.0) + clamp((0.05 - abs(vWall.y - 0.5)) / fy + 0.5, 0.0, 1.0);
      diffuseColor.a = max(bar, min(railing, 1.0) * min(1.0, 0.12 / fy));
      if (diffuseColor.a < 0.04) discard;` : FACADE}
      diffuseColor.rgb = col;`)
    .replace('#include <normal_fragment_maps>', rich && !fence ? `
      // Relief of the wall: u runs along it, the picture's second axis points down.
      if (gPhoto != vec2(0.0)) {
        vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        vec3 along = length(wn.xz) > 0.1 ? normalize(vec3(wn.z, 0.0, -wn.x)) : vec3(1.0, 0.0, 0.0);
        normal = normalize(normal + mat3(viewMatrix) * (along * gPhoto.x - vec3(0.0, 1.0, 0.0) * gPhoto.y));
      }
      // Steps of the facade: reveals, sills, tiles.
      vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
      float det = dot(sx, r1), flat_ = 1.0 - smoothstep(0.03, 0.10, fwidth(vWall.x) + fwidth(vWall.y));
      vec3 lean = sign(det) * (clamp(dFdx(gHigh), -0.05, 0.05) * r1 + clamp(dFdy(gHigh), -0.05, 0.05) * r2) * flat_;
      normal = normalize(abs(det) * normal - lean);
      // Old panes are never flat: each mirrors a little askew.
      if (gGloss > 0.5) normal = normalize(normal + (vec3(texture2D(uNoise, vWall.xy / 5.1 + vSeed).ra, 0.5) - 0.5) * 0.05);` : '')
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gGlow * mix(0.55, 0.36, uNight);')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.92, 0.07, gGloss);');
}

/** `rich`: panes mirror the sky, walls take the light of the whole sky. */
export function createStructureMaterials(noise: THREE.Texture, rich: boolean, night: NightLights) {
  const make = (fence: boolean) => {
    const m = rich ? new THREE.MeshStandardMaterial({ roughness: 0.9 }) : new THREE.MeshLambertMaterial();
    m.transparent = fence;
    m.customProgramCacheKey = () => (fence ? 'fence' : 'structure');
    m.onBeforeCompile = (s) => {
      patch(s, noise, fence, rich);
      night.patch(s);
    };
    return m;
  };
  return { solid: make(false), fence: make(true) };
}
