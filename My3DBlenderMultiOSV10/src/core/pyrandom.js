// The Mersenne Twister as Python seeds and reads it, so that what a seed scatters is the same here and there.
export function pythonRandom(seed) {
  const state = new Uint32Array(624);
  state[0] = 19650218;
  for (let i = 1; i < 624; i++) state[i] = Math.imul(1812433253, state[i - 1] ^ (state[i - 1] >>> 30)) + i;
  // The seed's absolute value, in 32-bit words.
  let rest = Math.abs(Math.trunc(seed));
  const key = [];
  do { key.push(rest >>> 0); rest = Math.floor(rest / 4294967296); } while (rest > 0);
  let [i, j] = [1, 0];
  const wrap = () => { if (++i >= 624) { state[0] = state[623]; i = 1; } };
  for (let k = Math.max(624, key.length); k; k--) {
    state[i] = (state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), 1664525)) + key[j] + j;
    wrap();
    if (++j >= key.length) j = 0;
  }
  for (let k = 623; k; k--) { state[i] = (state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), 1566083941)) - i; wrap(); }
  state[0] = 0x80000000;
  let at = 624;
  const word = () => {
    if (at >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (state[k] & 0x80000000) | (state[(k + 1) % 624] & 0x7fffffff);
        state[k] = state[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      at = 0;
    }
    let y = state[at++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    return (y ^ (y >>> 18)) >>> 0;
  };
  const random = () => { const a = word() >>> 5; const b = word() >>> 6; return (a * 67108864 + b) / 9007199254740992; };
  return { random, uniform: (a, b) => a + (b - a) * random() };
}
