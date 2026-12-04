//! Small dense linear algebra: symmetric eigenvalues (cyclic Jacobi), Cholesky, LU solves,
//! least squares — for element matrices, Rayleigh–Ritz steps and response-surface fits.

/// Row-major n×n symmetric matrix → (eigenvalues ascending, eigenvectors as columns, row-major).
pub fn sym_eigen(a: &[f64], n: usize) -> (Vec<f64>, Vec<f64>) {
    let mut m = a.to_vec();
    let mut v = vec![0.0; n * n];
    for i in 0..n { v[i * n + i] = 1.0; }
    let scale: f64 = m.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-300);
    for _sweep in 0..100 {
        let mut off = 0.0;
        for i in 0..n { for j in i + 1..n { off += m[i * n + j] * m[i * n + j]; } }
        if off.sqrt() < 1e-15 * scale { break; }
        for p in 0..n {
            for q in p + 1..n {
                let apq = m[p * n + q];
                if apq.abs() < 1e-300 { continue; }
                let app = m[p * n + p];
                let aqq = m[q * n + q];
                let theta = (aqq - app) / (2.0 * apq);
                let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
                let t = if theta == 0.0 { 1.0 } else { t };
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for k in 0..n {
                    let mkp = m[k * n + p];
                    let mkq = m[k * n + q];
                    m[k * n + p] = c * mkp - s * mkq;
                    m[k * n + q] = s * mkp + c * mkq;
                }
                for k in 0..n {
                    let mpk = m[p * n + k];
                    let mqk = m[q * n + k];
                    m[p * n + k] = c * mpk - s * mqk;
                    m[q * n + k] = s * mpk + c * mqk;
                }
                for k in 0..n {
                    let vkp = v[k * n + p];
                    let vkq = v[k * n + q];
                    v[k * n + p] = c * vkp - s * vkq;
                    v[k * n + q] = s * vkp + c * vkq;
                }
            }
        }
    }
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| m[a * n + a].partial_cmp(&m[b * n + b]).unwrap_or(std::cmp::Ordering::Equal));
    let vals: Vec<f64> = order.iter().map(|&i| m[i * n + i]).collect();
    let mut vecs = vec![0.0; n * n];
    for (c, &i) in order.iter().enumerate() {
        for r in 0..n { vecs[r * n + c] = v[r * n + i]; }
    }
    (vals, vecs)
}

/// Solves a·x = b (n×n, row-major) by Gaussian elimination with partial pivoting.
pub fn solve(a: &[f64], b: &[f64], n: usize) -> Option<Vec<f64>> {
    let mut m = a.to_vec();
    let mut x = b.to_vec();
    for c in 0..n {
        let mut p = c;
        for r in c + 1..n { if m[r * n + c].abs() > m[p * n + c].abs() { p = r; } }
        if m[p * n + c].abs() < 1e-300 { return None; }
        if p != c {
            for k in 0..n { m.swap(c * n + k, p * n + k); }
            x.swap(c, p);
        }
        for r in c + 1..n {
            let f = m[r * n + c] / m[c * n + c];
            if f == 0.0 { continue; }
            for k in c..n { m[r * n + k] -= f * m[c * n + k]; }
            x[r] -= f * x[c];
        }
    }
    for c in (0..n).rev() {
        let mut s = x[c];
        for k in c + 1..n { s -= m[c * n + k] * x[k]; }
        x[c] = s / m[c * n + c];
    }
    Some(x)
}

pub fn inv3(m: &[[f64; 3]; 3]) -> Option<([[f64; 3]; 3], f64)> {
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    if det.abs() < 1e-300 { return None; }
    let d = 1.0 / det;
    Some(([
        [(m[1][1] * m[2][2] - m[1][2] * m[2][1]) * d, (m[0][2] * m[2][1] - m[0][1] * m[2][2]) * d, (m[0][1] * m[1][2] - m[0][2] * m[1][1]) * d],
        [(m[1][2] * m[2][0] - m[1][0] * m[2][2]) * d, (m[0][0] * m[2][2] - m[0][2] * m[2][0]) * d, (m[0][2] * m[1][0] - m[0][0] * m[1][2]) * d],
        [(m[1][0] * m[2][1] - m[1][1] * m[2][0]) * d, (m[0][1] * m[2][0] - m[0][0] * m[2][1]) * d, (m[0][0] * m[1][1] - m[0][1] * m[1][0]) * d],
    ], det))
}

/// Least squares: rows of `x` (m×p) against `y` → coefficients (p), with a tiny ridge for safety.
pub fn lstsq(x: &[Vec<f64>], y: &[f64]) -> Option<Vec<f64>> {
    let p = x.first()?.len();
    let mut a = vec![0.0; p * p];
    let mut b = vec![0.0; p];
    for (row, &yv) in x.iter().zip(y.iter()) {
        for i in 0..p {
            b[i] += row[i] * yv;
            for j in 0..p { a[i * p + j] += row[i] * row[j]; }
        }
    }
    let tr: f64 = (0..p).map(|i| a[i * p + i]).sum::<f64>() / p as f64;
    for i in 0..p { a[i * p + i] += 1e-10 * tr.max(1e-300); }
    solve(&a, &b, p)
}

/// Eigenvalues of a symmetric 3×3 (stress tensor): descending.
pub fn principal3(s: [f64; 6]) -> [f64; 3] {
    // s = [xx, yy, zz, xy, yz, zx]
    let a = [s[0], s[3], s[5], s[3], s[1], s[4], s[5], s[4], s[2]];
    let (v, _) = sym_eigen(&a, 3);
    [v[2], v[1], v[0]]
}

/// Polar decomposition F = R U (Higham's iteration).
pub fn polar(f: [[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut r = f;
    for _ in 0..30 {
        let Some((inv, _)) = inv3(&r) else { return identity3() };
        let mut next = [[0.0; 3]; 3];
        let mut diff = 0.0;
        for i in 0..3 {
            for j in 0..3 {
                next[i][j] = 0.5 * (r[i][j] + inv[j][i]);
                diff += (next[i][j] - r[i][j]).abs();
            }
        }
        r = next;
        if diff < 1e-12 { break; }
    }
    r
}

pub fn identity3() -> [[f64; 3]; 3] { [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jacobi_eigen_of_known_matrix() {
        let a = [2.0, 1.0, 0.0, 1.0, 2.0, 0.0, 0.0, 0.0, 5.0];
        let (v, _) = sym_eigen(&a, 3);
        assert!((v[0] - 1.0).abs() < 1e-12 && (v[1] - 3.0).abs() < 1e-12 && (v[2] - 5.0).abs() < 1e-12);
    }

    #[test]
    fn solve_and_lstsq() {
        let a = [4.0, 1.0, 1.0, 3.0];
        let x = solve(&a, &[1.0, 2.0], 2).unwrap();
        assert!((4.0 * x[0] + x[1] - 1.0).abs() < 1e-12);
        let rows: Vec<Vec<f64>> = (0..10).map(|i| vec![1.0, i as f64]).collect();
        let y: Vec<f64> = (0..10).map(|i| 3.0 + 2.0 * i as f64).collect();
        let c = lstsq(&rows, &y).unwrap();
        assert!((c[0] - 3.0).abs() < 1e-6 && (c[1] - 2.0).abs() < 1e-6);
    }

    #[test]
    fn polar_recovers_rotation() {
        let (c, s) = (0.6f64, 0.8f64);
        let r = [[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]];
        let u = [[1.2, 0.1, 0.0], [0.1, 0.9, 0.0], [0.0, 0.0, 1.1]];
        let mut f = [[0.0; 3]; 3];
        for i in 0..3 { for j in 0..3 { f[i][j] = (0..3).map(|k| r[i][k] * u[k][j]).sum(); } }
        let rr = polar(f);
        for i in 0..3 { for j in 0..3 { assert!((rr[i][j] - r[i][j]).abs() < 1e-9); } }
    }
}

// ───────────────────────── general (non-symmetric) eigenproblems

/// Eigenvalues (re, im) of a real square matrix: reduction to Hessenberg form by elimination, then
/// Francis double-shift QR.
pub fn eigen_general(a0: &[Vec<f64>]) -> Result<Vec<(f64, f64)>, String> {
    let n = a0.len();
    if n == 0 { return Ok(Vec::new()); }
    let mut a: Vec<Vec<f64>> = a0.to_vec();
    // Hessenberg form (elmhes).
    for m in 1..n.saturating_sub(1) {
        let mut x: f64 = 0.0;
        let mut i = m;
        for j in m..n { if a[j][m - 1].abs() > x.abs() { x = a[j][m - 1]; i = j; } }
        if i != m {
            for j in (m - 1)..n { let t = a[i][j]; a[i][j] = a[m][j]; a[m][j] = t; }
            for row in a.iter_mut() { row.swap(i, m); }
        }
        if x != 0.0 {
            for i in (m + 1)..n {
                let mut y = a[i][m - 1];
                if y != 0.0 {
                    y /= x;
                    a[i][m - 1] = y;
                    for j in m..n { a[i][j] -= y * a[m][j]; }
                    for row in a.iter_mut() { row[m] += y * row[i]; }
                }
            }
        }
    }
    for i in 2..n { for j in 0..i - 1 { a[i][j] = 0.0; } }
    // QR (hqr).
    let mut wr = vec![0.0; n];
    let mut wi = vec![0.0; n];
    let mut anorm = 0.0;
    for i in 0..n { for j in i.saturating_sub(1)..n { anorm += a[i][j].abs(); } }
    let mut nn = n as isize - 1;
    let mut t = 0.0;
    let sign = |x: f64, y: f64| if y >= 0.0 { x.abs() } else { -x.abs() };
    while nn >= 0 {
        let mut its = 0;
        loop {
            let nu = nn as usize;
            let mut l = nu;
            while l >= 1 {
                let mut s = a[l - 1][l - 1].abs() + a[l][l].abs();
                if s == 0.0 { s = anorm; }
                if a[l][l - 1].abs() + s == s { a[l][l - 1] = 0.0; break; }
                l -= 1;
            }
            let mut x = a[nu][nu];
            if l == nu { wr[nu] = x + t; wi[nu] = 0.0; nn -= 1; break; }
            let mut y = a[nu - 1][nu - 1];
            let mut w = a[nu][nu - 1] * a[nu - 1][nu];
            if l == nu - 1 {
                let p = 0.5 * (y - x);
                let q = p * p + w;
                let z = q.abs().sqrt();
                x += t;
                if q >= 0.0 {
                    let z = p + sign(z, p);
                    wr[nu - 1] = x + z;
                    wr[nu] = if z != 0.0 { x - w / z } else { x + z };
                    wi[nu - 1] = 0.0;
                    wi[nu] = 0.0;
                } else {
                    wr[nu - 1] = x + p;
                    wr[nu] = x + p;
                    wi[nu - 1] = -z;
                    wi[nu] = z;
                }
                nn -= 2;
                break;
            }
            if its == 60 { return Err("eigen.noConvergence".into()); }
            if its == 10 || its == 20 {
                t += x;
                for i in 0..=nu { a[i][i] -= x; }
                let s = a[nu][nu - 1].abs() + a[nu - 1][nu - 2].abs();
                x = 0.75 * s;
                y = x;
                w = -0.4375 * s * s;
            }
            its += 1;
            let mut m = nu - 2;
            let (mut p, mut q, mut r);
            loop {
                let z = a[m][m];
                let r0 = x - z;
                let s0 = y - z;
                p = (r0 * s0 - w) / a[m + 1][m] + a[m][m + 1];
                q = a[m + 1][m + 1] - z - r0 - s0;
                r = a[m + 2][m + 1];
                let s = p.abs() + q.abs() + r.abs();
                p /= s; q /= s; r /= s;
                if m == l { break; }
                let u = a[m][m - 1].abs() * (q.abs() + r.abs());
                let v = p.abs() * (a[m - 1][m - 1].abs() + z.abs() + a[m + 1][m + 1].abs());
                if u + v == v { break; }
                m -= 1;
            }
            for i in (m + 2)..=nu { a[i][i - 2] = 0.0; if i != m + 2 { a[i][i - 3] = 0.0; } }
            let mut k = m;
            while k + 1 <= nu {
                if k != m {
                    p = a[k][k - 1];
                    q = a[k + 1][k - 1];
                    r = if k + 1 != nu { a[k + 2][k - 1] } else { 0.0 };
                    x = p.abs() + q.abs() + r.abs();
                    if x != 0.0 { p /= x; q /= x; r /= x; }
                }
                let s = sign((p * p + q * q + r * r).sqrt(), p);
                if s != 0.0 {
                    if k == m { if l != m { a[k][k - 1] = -a[k][k - 1]; } } else { a[k][k - 1] = -s * x; }
                    p += s;
                    x = p / s;
                    y = q / s;
                    let z = r / s;
                    q /= p;
                    r /= p;
                    for j in k..=nu {
                        p = a[k][j] + q * a[k + 1][j];
                        if k + 1 != nu { p += r * a[k + 2][j]; a[k + 2][j] -= p * z; }
                        a[k + 1][j] -= p * y;
                        a[k][j] -= p * x;
                    }
                    let mmin = if nu < k + 3 { nu } else { k + 3 };
                    for i in l..=mmin {
                        p = x * a[i][k] + y * a[i][k + 1];
                        if k + 1 != nu { p += z * a[i][k + 2]; a[i][k + 2] -= p * r; }
                        a[i][k + 1] -= p * q;
                        a[i][k] -= p;
                    }
                }
                k += 1;
            }
        }
    }
    Ok(wr.into_iter().zip(wi).collect())
}

/// An eigenvector (complex, as (re, im) pairs) of a real matrix for its eigenvalue `lam`, by inverse iteration.
pub fn eigvec_general(a: &[Vec<f64>], lam: (f64, f64)) -> Result<Vec<(f64, f64)>, String> {
    let n = a.len();
    let scale = a.iter().flatten().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-300);
    // (A − λ I), λ nudged off the exact value so the system can be solved.
    let shift = (lam.0 + 1e-10 * scale, lam.1 + 1e-10 * scale);
    let mut m: Vec<Vec<(f64, f64)>> = (0..n).map(|i| (0..n).map(|j| (a[i][j] - if i == j { shift.0 } else { 0.0 }, if i == j { -shift.1 } else { 0.0 })).collect()).collect();
    let mul = |x: (f64, f64), y: (f64, f64)| (x.0 * y.0 - x.1 * y.1, x.0 * y.1 + x.1 * y.0);
    let div = |x: (f64, f64), y: (f64, f64)| { let d = y.0 * y.0 + y.1 * y.1; ((x.0 * y.0 + x.1 * y.1) / d, (x.1 * y.0 - x.0 * y.1) / d) };
    let abs = |x: (f64, f64)| x.0.hypot(x.1);
    // LU with partial pivoting.
    let mut perm: Vec<usize> = (0..n).collect();
    for c in 0..n {
        let p = (c..n).max_by(|&i, &j| abs(m[i][c]).partial_cmp(&abs(m[j][c])).unwrap()).unwrap();
        m.swap(c, p);
        perm.swap(c, p);
        if abs(m[c][c]) == 0.0 { m[c][c] = (1e-14 * scale, 0.0); }
        for i in (c + 1)..n {
            let f = div(m[i][c], m[c][c]);
            m[i][c] = f;
            for j in (c + 1)..n { let v = mul(f, m[c][j]); m[i][j] = (m[i][j].0 - v.0, m[i][j].1 - v.1); }
        }
    }
    let mut x: Vec<(f64, f64)> = vec![(1.0, 0.0); n];
    for _ in 0..3 {
        // Solve L U y = P x.
        let mut y: Vec<(f64, f64)> = perm.iter().map(|&p| x[p]).collect();
        for i in 0..n { for j in 0..i { let v = mul(m[i][j], y[j]); y[i] = (y[i].0 - v.0, y[i].1 - v.1); } }
        for i in (0..n).rev() {
            for j in (i + 1)..n { let v = mul(m[i][j], y[j]); y[i] = (y[i].0 - v.0, y[i].1 - v.1); }
            y[i] = div(y[i], m[i][i]);
        }
        let s = y.iter().map(|v| abs(*v)).fold(0.0, f64::max).max(1e-300);
        x = y.iter().map(|v| (v.0 / s, v.1 / s)).collect();
    }
    Ok(x)
}

#[cfg(test)]
mod eig_tests {
    use super::*;

    #[test]
    fn general_eigenvalues_of_known_matrices() {
        // Companion matrix of (λ − 1)(λ − 2)(λ² + 4) = λ⁴ − 3λ³ + 6λ² − 12λ + 8: roots 1, 2, ±2i.
        let c = vec![vec![3.0, -6.0, 12.0, -8.0], vec![1.0, 0.0, 0.0, 0.0], vec![0.0, 1.0, 0.0, 0.0], vec![0.0, 0.0, 1.0, 0.0]];
        let mut e = eigen_general(&c).unwrap();
        e.sort_by(|a, b| (a.0, a.1).partial_cmp(&(b.0, b.1)).unwrap());
        let want = [(0.0, -2.0), (0.0, 2.0), (1.0, 0.0), (2.0, 0.0)];
        for (g, w) in e.iter().zip(want.iter()) { assert!((g.0 - w.0).abs() < 1e-9 && (g.1 - w.1).abs() < 1e-9, "{e:?}"); }
        // A damped oscillator's state matrix: λ = −ζω ± iω√(1 − ζ²); its eigenvector satisfies A x = λ x.
        let (w, z) = (10.0, 0.05);
        let a = vec![vec![0.0, 1.0], vec![-w * w, -2.0 * z * w]];
        let e = eigen_general(&a).unwrap();
        let im = e.iter().map(|v| v.1.abs()).fold(0.0, f64::max);
        assert!((im - w * (1.0 - z * z).sqrt()).abs() < 1e-9);
        let lam = *e.iter().find(|v| v.1 > 0.0).unwrap();
        let x = eigvec_general(&a, lam).unwrap();
        let ax = (a[1][0] * x[0].0 + a[1][1] * x[1].0, a[1][0] * x[0].1 + a[1][1] * x[1].1);
        let lx = (lam.0 * x[1].0 - lam.1 * x[1].1, lam.0 * x[1].1 + lam.1 * x[1].0);
        assert!((ax.0 - lx.0).abs() < 1e-6 && (ax.1 - lx.1).abs() < 1e-6, "{ax:?} vs {lx:?}");
        // A random-ish 7 × 7: the eigenvalues' sum is the trace.
        let r: Vec<Vec<f64>> = (0..7).map(|i| (0..7).map(|j| (((i * 7 + j) * 37 % 23) as f64 - 11.0) / 7.0).collect()).collect();
        let e = eigen_general(&r).unwrap();
        let tr: f64 = (0..7).map(|i| r[i][i]).sum();
        let s: f64 = e.iter().map(|v| v.0).sum();
        assert!((s - tr).abs() < 1e-9, "{s} vs {tr}");
        assert!(e.iter().map(|v| v.1).sum::<f64>().abs() < 1e-9);
    }
}
