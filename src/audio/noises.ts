/** Noise loops, made once. Each ends as it starts, so no click. */
function loop(ctx: BaseAudioContext, seconds: number, fill: (d: Float32Array, rnd: () => number) => void): AudioBuffer {
  const n = Math.floor(seconds * ctx.sampleRate), over = Math.floor(0.05 * ctx.sampleRate), long = new Float32Array(n + over);
  let seed = 4711;
  fill(long, () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2147483648));
  const b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let peak = 1e-6;
  for (let i = 0; i < n; i++) {
    const k = Math.min(1, i / over);
    d[i] = long[i] * k + (i < over ? long[n + i] * (1 - k) : 0);
    peak = Math.max(peak, Math.abs(d[i]));
  }
  for (let i = 0; i < n; i++) d[i] /= peak;
  return b;
}

export const white = (ctx: BaseAudioContext) => loop(ctx, 2.7, (d, r) => { for (let i = 0; i < d.length; i++) d[i] = r(); });

export const brown = (ctx: BaseAudioContext) => loop(ctx, 3.9, (d, r) => {
  let v = 0;
  for (let i = 0; i < d.length; i++) d[i] = v = v * 0.985 + r() * 0.1;
});

/** Snow breaking under a tyre: thousands of small snaps, each a short ring. */
export const crunch = (ctx: BaseAudioContext) => loop(ctx, 3.1, (d, r) => {
  const rate = ctx.sampleRate, count = Math.floor((d.length / rate) * 900);
  for (let k = 0; k < count; k++) {
    const at = Math.floor(Math.abs(r()) * d.length), size = Math.abs(r()) ** 3, hz = 900 + 3800 * Math.abs(r()), len = Math.floor(rate * (0.001 + 0.005 * Math.abs(r())));
    for (let i = 0; i < len && at + i < d.length; i++) d[at + i] += size * Math.sin((2 * Math.PI * hz * i) / rate) * (1 - i / len) + size * 0.4 * r() * (1 - i / len);
  }
});

/** Echo of a street between houses: early walls, then a short tail. */
export function streetEcho(ctx: BaseAudioContext): AudioBuffer {
  const n = Math.floor(1.3 * ctx.sampleRate), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      low += ((Math.random() * 2 - 1) - low) * Math.max(0.05, 0.5 - t * 0.6);
      d[i] = t < 0.012 ? 0 : low * Math.exp(-t * 6.5) * 0.35;
    }
    for (const [t, g] of [[0.031, 0.5], [0.047, 0.4], [0.083, 0.28], [0.127, 0.18]]) d[Math.floor((t + c * 0.004) * ctx.sampleRate)] += g;
  }
  return b;
}
