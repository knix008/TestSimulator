// The random numbers of a tool with a "Random Seed": the same seed picks the same points every time, and the same as in other programs.
import { ORDER } from './texturenoise.js';

const MASK = (1n << 48n) - 1n;

/** A maker of numbers in 0…1 from a whole number. `stirred`: near seeds are stirred apart first. */
export function seededRandom(seed, stirred = true) {
  let x = 0n;
  const set = (s) => { x = (BigInt(s >>> 0) << 16n) | 0x330En; };
  const next = () => { x = (0x5DEECE66Dn * x + 0xBn) & MASK; return Number(x >> 17n); };
  if (!stirred) { set(seed); return () => next() / 0x80000000; }
  const first = seed >>> 0;
  set(first + ORDER[first & 255]);
  for (let i = 0; i < 2; i++) { const t = next(); set(t + ORDER[t & 255]); }
  return () => next() / 0x80000000;
}
