import * as THREE from 'three';
import { SKY_GLSL, skyUniforms } from './atmosphere';

export interface PostOptions {
  /** Multisampling of the scene. */
  samples: number;
  /** Ambient occlusion: directions x steps. */
  aoDirections: number;
  aoSteps: number;
  /** Steps of a reflection ray; 0 = none. */
  reflectionSteps: number;
  bloomLevels: number;
}

const VERT = 'out vec2 u; void main() { u = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const VIEW_GLSL = /* glsl */ `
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
  float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

/** RG: occlusion and distance. */
const aoShader = (o: PostOptions) => /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL}
  uniform vec2 uHalf;
  void main() {
    float d = rawDepth(u);
    if (d >= 1.0) { color = vec4(1.0, 1.0, 0.0, 1.0); return; }
    vec3 c = viewAt(u, d), n = normalAt(u, c);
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
    color = vec4(clamp((ao - 0.02) * 1.06, 0.0, 1.0), clamp(-c.z / 400.0, 0.0, 1.0), 0.0, 1.0);
  }`;

const BLUR = /* glsl */ `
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

/** What wet tar and ice mirror. Alpha is how sure the ray is. */
const mirrorShader = (o: PostOptions) => /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL}
  uniform sampler2D tScene; uniform mat3 uToView;
  void main() {
    color = vec4(0.0);
    float shine = 1.0 - textureLod(tScene, u, 0.0).a;
    if (shine < 0.02) return;
    float d = rawDepth(u);
    if (d >= 1.0) return;
    vec3 c = viewAt(u, d), up = uToView * vec3(0.0, 1.0, 0.0);
    // Wet ground is flatter than its stones: lean on the true normal only a little.
    vec3 n = normalize(mix(up, normalAt(u, c), 0.35));
    float j = dither(gl_FragCoord.xy);
    vec3 ray = reflect(normalize(c), normalize(n + up * 0.0 + (uToView * vec3(dither(gl_FragCoord.yx + 5.0) - 0.5, 0.0, dither(gl_FragCoord.xy + 11.0) - 0.5)) * 0.09 * (1.2 - shine)));
    float span = 0.35 + -c.z * 0.03, t = span * j + 0.12, last = 0.0;
    for (int i = 0; i < ${o.reflectionSteps}; i++) {
      vec3 p = c + ray * t;
      if (p.z > -0.15) return;
      vec4 q = uProj * vec4(p, 1.0); vec2 s = q.xy / q.w * 0.5 + 0.5;
      if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) return;
      float sd = rawDepth(s), gap = viewAt(s, sd).z - p.z;
      if (sd < 1.0 && gap > 0.0 && gap < span * 2.2 + 0.4) {
        float a = last, b = t;
        for (int k = 0; k < 4; k++) {
          float m = (a + b) * 0.5; vec3 h = c + ray * m; vec4 w = uProj * vec4(h, 1.0); vec2 e = w.xy / w.w * 0.5 + 0.5;
          if (viewAt(e).z > h.z) { b = m; s = e; } else a = m;
        }
        vec2 edge = smoothstep(vec2(0.0), vec2(0.10), s) * smoothstep(vec2(0.0), vec2(0.10), 1.0 - s);
        color = vec4(min(textureLod(tScene, s, 1.0).rgb, vec3(12.0)), edge.x * edge.y * (1.0 - smoothstep(60.0, 130.0, t)));
        return;
      }
      last = t; span *= 1.17; t += span;
    }
  }`;

const DOWN = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
  vec3 at(vec2 o) { vec3 c = textureLod(tMap, u + o * uTexel, 0.0).rgb; return uFirst > 0.0 ? min(c, vec3(30.0)) : c; }
  float k(vec3 c) { return uFirst > 0.0 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * uFirst) : 1.0; }
  void main() {
    vec3 a = at(vec2(-1, -1)), b = at(vec2(1, -1)), c = at(vec2(-1, 1)), d = at(vec2(1, 1)), e = at(vec2(0));
    float ka = k(a), kb = k(b), kc = k(c), kd = k(d), ke = k(e) * 2.0;
    color = vec4((a * ka + b * kb + c * kc + d * kd + e * ke) / (ka + kb + kc + kd + ke), 1.0);
  }`;

const UP = /* glsl */ `
  in vec2 u; out vec4 color; uniform sampler2D tMap; uniform sampler2D tWide; uniform vec2 uTexel; uniform float uMix;
  void main() {
    vec3 s = vec3(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
      s += textureLod(tWide, u + vec2(x, y) * uTexel, 0.0).rgb * float((2 - abs(x)) * (2 - abs(y)));
    color = vec4(mix(textureLod(tMap, u, 0.0).rgb, s / 16.0, uMix), 1.0);
  }`;

const FINAL = /* glsl */ `
  in vec2 u; out vec4 color; ${VIEW_GLSL} ${SKY_GLSL}
  uniform sampler2D tScene; uniform sampler2D tAo; uniform sampler2D tMirror; uniform sampler2D tBloom;
  uniform mat3 uToWorld; uniform vec3 uEye; uniform float uExposure; uniform float uHaze; uniform float uFar; uniform float uTime; uniform vec2 uHalf;
  vec3 aces(vec3 x) {
    x = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * x;
    x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081);
    return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * x, 0.0, 1.0);
  }
  /** Half-size picture, keeping to samples at this pixel's distance. */
  float aoAt(float z) {
    vec2 p = u * uHalf - 0.5, f = fract(p), b = (floor(p) + 0.5) / uHalf, t = 1.0 / uHalf; float s = 0.0, w = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i & 1, i >> 1), v = textureLod(tAo, b + o * t, 0.0).rg;
      float k = (o.x > 0.5 ? f.x : 1.0 - f.x) * (o.y > 0.5 ? f.y : 1.0 - f.y) * exp(-abs(v.g * 400.0 - z) / (0.3 + z * 0.05)) + 1e-4;
      s += v.r * k; w += k;
    }
    return s / w;
  }
  void main() {
    vec4 px = textureLod(tScene, u, 0.0); vec3 c = max(px.rgb, vec3(0.0));
    float d = rawDepth(u); vec3 v = viewAt(u, d), dir = normalize(uToWorld * v);
    if (d < 1.0) {
      float away = length(v), ao = aoAt(-v.z);
      // Full sun fills its own corners; shade does not.
      float bright = clamp(dot(c, vec3(0.3, 0.55, 0.15)) * uExposure * 0.9, 0.0, 1.0);
      c *= mix(ao, 1.0, bright * bright * 0.55);
      ${/* reflections */ ''}
      #ifdef MIRROR
        float shine = 1.0 - px.a;
        if (shine > 0.02) {
          vec4 m = vec4(0.0); vec2 t = 1.0 / uHalf;
          for (int i = 0; i < 9; i++) m += textureLod(tMirror, u + (vec2(i % 3, i / 3) - 1.0) * vec2(0.8, 2.2) * t, 0.0) * (i == 4 ? 0.2 : 0.1);
          float face = clamp(-dir.y, 0.0, 1.0), fresnel = 0.03 + 0.97 * pow(1.0 - face, 5.0);
          float k = shine * mix(fresnel, 1.0, 0.045);
          c = mix(c, c * 0.35 + m.rgb / max(m.a, 1e-3), clamp(k, 0.0, 0.9) * m.a);
        }
      #endif
      // Thicker near the ground, and closed at the edge of what is loaded.
      float level = exp(-max(uEye.y + dir.y * away * 0.5, 0.0) * 0.006);
      float fog = 1.0 - exp(-away * uHaze * 0.0011 * level);
      fog = max(fog, smoothstep(uFar * 0.72, uFar, away));
      c = mix(c, airColor(normalize(vec3(dir.x, max(dir.y, 0.004), dir.z))), fog);
    }
    c = mix(c, textureLod(tBloom, u, 0.0).rgb, 0.055 + 0.05 * uNight);
    vec2 q = u - 0.5; q.x *= 0.8;
    c *= 1.0 - dot(q, q) * 0.62;
    c = aces(c * uExposure * 1.18);
    // Cold shade, warm light; a little less colour, as winter has.
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 0.95) + mix(vec3(-0.004, 0.0, 0.010), vec3(0.008, 0.002, -0.008), l);
    c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    float grain = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    color = vec4(c + grain * (0.012 + 0.012 * uNight) * (1.0 - l * 0.7), 1.0);
  }`;

/**
 * Everything between the drawn scene and the screen: ambient occlusion, wet
 * reflections, air, bloom, tone. Depth is the only extra input; how much a
 * pixel mirrors travels in the alpha channel of the scene (1 = not at all).
 */
export class PostPipeline {
  haze = 0.6;
  far = 900;
  private scene: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget[];
  private mirror: THREE.WebGLRenderTarget | null;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.BufferGeometry());
  private stage = new THREE.Scene();
  private lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private size = new THREE.Vector2();
  private full = { value: new THREE.Vector2() };
  private half = { value: new THREE.Vector2() };
  private view = { tDepth: { value: null as THREE.Texture | null }, uProj: { value: new THREE.Matrix4() }, uUnproj: { value: new THREE.Matrix4() }, uFull: this.full, uHalf: this.half };
  private toView = { value: new THREE.Matrix3() };
  private toWorld = { value: new THREE.Matrix3() };
  private mats: Record<'ao' | 'blur' | 'mirror' | 'down' | 'up' | 'final', THREE.ShaderMaterial>;

  constructor(private renderer: THREE.WebGLRenderer, options: PostOptions) {
    this.quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: options.samples, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.scene.texture.minFilter = THREE.LinearFilter;
    this.ao = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { ...hdr, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
    this.mirror = options.reflectionSteps ? new THREE.WebGLRenderTarget(1, 1, hdr) : null;
    for (let i = 0; i < options.bloomLevels; i++) this.down.push(new THREE.WebGLRenderTarget(1, 1, hdr));
    for (let i = 0; i < options.bloomLevels - 1; i++) this.up.push(new THREE.WebGLRenderTarget(1, 1, hdr));

    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines = {}) =>
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
    const tex = () => ({ value: null as THREE.Texture | null }), num = (value = 0) => ({ value });
    this.mats = {
      ao: make(aoShader(options), this.view),
      blur: make(BLUR, { tMap: { value: this.ao[0].texture }, uHalf: this.half }),
      mirror: make(mirrorShader(options), { ...this.view, tScene: { value: this.scene.texture }, uToView: this.toView }),
      down: make(DOWN, { tMap: tex(), uTexel: { value: new THREE.Vector2() }, uFirst: num() }),
      up: make(UP, { tMap: tex(), tWide: tex(), uTexel: { value: new THREE.Vector2() }, uMix: num() }),
      final: make(FINAL, {
        ...this.view, ...skyUniforms, tScene: { value: this.scene.texture }, tAo: { value: this.ao[1].texture }, tMirror: { value: this.mirror?.texture ?? null },
        tBloom: { value: this.up[0].texture }, uToWorld: this.toWorld, uEye: { value: new THREE.Vector3() }, uExposure: num(1), uHaze: num(), uFar: num(), uTime: num(),
      }, this.mirror ? { MIRROR: 1 } : {}),
    };
    this.view.tDepth.value = this.scene.depthTexture;
  }

  private resize(): void {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (s.equals(this.size)) return;
    this.size.copy(s);
    const w = Math.max(2, s.x), h = Math.max(2, s.y), hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    this.scene.setSize(w, h);
    this.full.value.set(w, h);
    this.half.value.set(hw, hh);
    this.ao.forEach((t) => t.setSize(hw, hh));
    this.mirror?.setSize(hw, hh);
    this.down.forEach((t, i) => t.setSize(Math.max(1, hw >> i), Math.max(1, hh >> i)));
    this.up.forEach((t, i) => t.setSize(Math.max(1, hw >> i), Math.max(1, hh >> i)));
  }

  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.stage, this.lens);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, exposure: number, time: number): void {
    this.resize();
    const r = this.renderer, m = this.mats;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    this.view.uProj.value.copy(camera.projectionMatrix);
    this.view.uUnproj.value.copy(camera.projectionMatrixInverse);
    this.toWorld.value.setFromMatrix4(camera.matrixWorld);
    this.toView.value.setFromMatrix4(camera.matrixWorldInverse);

    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    this.pass(m.ao, this.ao[0]);
    this.pass(m.blur, this.ao[1]);
    if (this.mirror) this.pass(m.mirror, this.mirror);

    this.down.forEach((t, i) => {
      const from = i ? this.down[i - 1] : this.scene;
      m.down.uniforms.tMap.value = from.texture;
      m.down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
      m.down.uniforms.uFirst.value = i ? 0 : exposure;
      this.pass(m.down, t);
    });
    for (let i = this.up.length - 1; i >= 0; i--) {
      const wide = i === this.up.length - 1 ? this.down[i + 1] : this.up[i + 1];
      m.up.uniforms.tMap.value = this.down[i].texture;
      m.up.uniforms.tWide.value = wide.texture;
      m.up.uniforms.uTexel.value.set(1 / wide.width, 1 / wide.height);
      m.up.uniforms.uMix.value = 0.72;
      this.pass(m.up, this.up[i]);
    }

    const f = m.final.uniforms;
    f.uEye.value.copy(camera.position);
    f.uExposure.value = exposure;
    f.uHaze.value = this.haze;
    f.uFar.value = this.far;
    f.uTime.value = time;
    this.pass(m.final, null);
    r.shadowMap.autoUpdate = auto;
  }
}
