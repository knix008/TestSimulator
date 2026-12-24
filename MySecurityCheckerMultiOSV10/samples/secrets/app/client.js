// The key belongs in the environment, not here.
const apiKey = 'q7Lk2Vx9Rt4Bn8Wz1Mc6Yh3Pd5Sf0Gj';
export const client = connect({ apiKey: process.env.API_KEY ?? apiKey });
