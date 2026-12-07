// Compressible neo-Hookean material for the total-Lagrangian nonlinear solver (nonlinear.js): large strains of
// rubber-like solids. W = μ/2 (I₁ − 3) − μ ln J + λ/2 (ln J)², so with C = FᵀF = I + 2E:
//   S = μ (I − C⁻¹) + λ ln J C⁻¹
//   ℂ = λ C⁻¹ ⊗ C⁻¹ + 2 (μ − λ ln J) 𝕀(C⁻¹),  𝕀_IJKL = ½ (C⁻¹_IK C⁻¹_JL + C⁻¹_IL C⁻¹_JK)
// Voigt order xx, yy, zz, xy, yz, zx with engineering shear strains (the same as the J2 update).

const PAIRS = [[0, 0], [1, 1], [2, 2], [0, 1], [1, 2], [2, 0]];

/**
 * The neo-Hookean stress and tangent of a Green strain E (Voigt, engineering shear): fills out.S (6) and out.D (36)
 * as the J2 update does; mat: { lambda, mu }. Returns out (out.yielded false; J in out.J, or NaN for an inverted point).
 */
export function neoHookeanUpdate(E, mat, out) {
  const { lambda, mu } = mat;
  const C = [[1 + 2 * E[0], E[3], E[5]], [E[3], 1 + 2 * E[1], E[4]], [E[5], E[4], 1 + 2 * E[2]]];
  const det = C[0][0] * (C[1][1] * C[2][2] - C[1][2] * C[2][1]) - C[0][1] * (C[1][0] * C[2][2] - C[1][2] * C[2][0]) + C[0][2] * (C[1][0] * C[2][1] - C[1][1] * C[2][0]);
  const S = out.S, D = out.D;
  out.yielded = false;
  if (!(det > 1e-12)) {
    // Inverted: fall back on the linear law so Newton can recover.
    for (let i = 0; i < 6; i++) S[i] = 0;
    D.fill(0);
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) D[i * 6 + j] = lambda; D[i * 6 + i] = lambda + 2 * mu; D[(i + 3) * 6 + i + 3] = mu; }
    out.J = NaN;
    return out;
  }
  const inv = [
    [(C[1][1] * C[2][2] - C[1][2] * C[2][1]) / det, (C[0][2] * C[2][1] - C[0][1] * C[2][2]) / det, (C[0][1] * C[1][2] - C[0][2] * C[1][1]) / det],
    [(C[1][2] * C[2][0] - C[1][0] * C[2][2]) / det, (C[0][0] * C[2][2] - C[0][2] * C[2][0]) / det, (C[0][2] * C[1][0] - C[0][0] * C[1][2]) / det],
    [(C[1][0] * C[2][1] - C[1][1] * C[2][0]) / det, (C[0][1] * C[2][0] - C[0][0] * C[2][1]) / det, (C[0][0] * C[1][1] - C[0][1] * C[1][0]) / det],
  ];
  const lnJ = 0.5 * Math.log(det);
  PAIRS.forEach(([i, j], a) => { S[a] = mu * ((i === j ? 1 : 0) - inv[i][j]) + lambda * lnJ * inv[i][j]; });
  const c2 = 2 * (mu - lambda * lnJ);
  PAIRS.forEach(([I, J], a) => PAIRS.forEach(([K, L], b) => {
    D[a * 6 + b] = lambda * inv[I][J] * inv[K][L] + c2 * 0.5 * (inv[I][K] * inv[J][L] + inv[I][L] * inv[J][K]);
  }));
  out.J = Math.sqrt(det);
  return out;
}
