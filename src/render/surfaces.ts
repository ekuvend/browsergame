import * as THREE from 'three';

/** Order of the rows in public/textures/surfaces.webp (tools/textures/build.py). */
export const SURF = { snow: 0, crust: 1, asphalt: 2, pavers: 3, brick: 4, plaster: 5, concrete: 6, stone: 7, bark: 8, boards: 9, soil: 10, rock: 11 } as const;
const SIZE = 512, LAYERS = Object.keys(SURF).length;

/** One texture array holds the relief and the brightness of every material. */
export const surfaceUniforms: { uSurf: { value: THREE.DataArrayTexture | null } } = { uSurf: { value: null } };

/** `surf` gives xy = slope of the normal along u and v, z = brightness about 1, w = height 0..1. */
export const SURF_GLSL = /* glsl */ `
  uniform highp sampler2DArray uSurf;
  vec4 surf(float layer, vec2 p, vec2 dx, vec2 dy) { return textureGrad(uSurf, vec3(p, layer), dx, dy) * vec4(2.0, 2.0, 2.0, 1.0) - vec4(1.0, 1.0, 0.0, 0.0); }
  /** A tile laid twice at odd angles, one fading into the other, so that it does not repeat. */
  vec4 surfWide(float layer, vec2 p, float pick, vec2 dx, vec2 dy) {
    // Most places see only one of the two.
    float k = smoothstep(0.40, 0.60, pick); vec4 a = vec4(0.0), b = a; mat2 m = mat2(0.79, 0.61, -0.61, 0.79);
    if (k < 0.99) a = surf(layer, p, dx, dy);
    if (k > 0.01) { b = surf(layer, m * p * 0.83 + 0.37, m * dx * 0.83, m * dy * 0.83); b.xy = b.xy * m; }
    return k < 0.01 ? a : k > 0.99 ? b : mix(a, b, k);
  }`;

export async function loadSurfaces(url: string, anisotropy: number): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Surfaces: ${res.status}`);
  const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(SIZE * 4, SIZE), g = c.getContext('2d', { willReadFrequently: true })!;
  const out = new Uint8Array(SIZE * SIZE * 4 * LAYERS);
  for (let l = 0; l < LAYERS; l++) {
    g.drawImage(image, 0, l * SIZE, SIZE * 4, SIZE, 0, 0, SIZE * 4, SIZE);
    const px = g.getImageData(0, 0, SIZE * 4, SIZE).data;
    for (let y = 0, o = l * SIZE * SIZE * 4; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) for (let k = 0; k < 4; k++) out[o++] = px[(y * SIZE * 4 + k * SIZE + x) * 4];
  }
  image.close();
  const t = new THREE.DataArrayTexture(out, SIZE, SIZE, LAYERS);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  surfaceUniforms.uSurf.value = t;
}
