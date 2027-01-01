/** Shared by the tests of what drives in the streets. */
export const seeded = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

export { overlap } from '../src/traffic/overlap';
