//! Finite elements: a sparse direct solver, bars in space, rectangular plates and wall panels, and
//! the eigenvalues of small symmetric matrices. Units are N and mm throughout.
use crate::geom::P2;
use crate::mesh::*;

const NONE: usize = usize::MAX;

/// Where one movement of a node goes: up to two unknowns with their share. A node of a stiff floor
/// moves with the floor (its shift and its turn).
pub type Dof = [(usize, f64); 2];
pub const HELD: Dof = [(NONE, 0.); 2];
pub fn free(i: usize) -> Dof {
    [(i, 1.), (NONE, 0.)]
}

/// The lower half of a symmetric matrix, each row from its first entry that is not zero.
pub struct Matrix {
    first: Vec<usize>,
    rows: Vec<Vec<f64>>,
}

fn dots(a: &[f64], b: &[f64]) -> f64 {
    // Eight sums side by side let the compiler use wide registers.
    let (mut s, n) = ([0.; 8], a.len() / 8 * 8);
    for (x, y) in a[..n].chunks_exact(8).zip(b[..n].chunks_exact(8)) {
        for k in 0..8 {
            s[k] += x[k] * y[k];
        }
    }
    s.iter().sum::<f64>() + a[n..].iter().zip(&b[n..]).map(|(x, y)| x * y).sum::<f64>()
}

impl Matrix {
    /// Room for the elements that will be added: each a list of movements.
    pub fn new<'a>(size: usize, elements: impl Iterator<Item = &'a [Dof]>) -> Matrix {
        let mut first: Vec<usize> = (0..size).collect();
        for e in elements {
            let all = || e.iter().flatten().filter(|d| d.0 != NONE).map(|d| d.0);
            let lo = all().min().unwrap_or(0);
            all().for_each(|i| first[i] = first[i].min(lo));
        }
        let rows = first.iter().enumerate().map(|(i, f)| vec![0.; i + 1 - f]).collect();
        Matrix { first, rows }
    }
    pub fn size(&self) -> usize {
        self.rows.len()
    }
    /// Adds an element: `k(i, j)` for its movements i and j.
    pub fn add(&mut self, dofs: &[Dof], k: impl Fn(usize, usize) -> f64) {
        for (i, a) in dofs.iter().enumerate() {
            for (j, b) in dofs.iter().enumerate() {
                let v = k(i, j);
                if v == 0. {
                    continue;
                }
                for &(gi, ci) in a.iter().filter(|x| x.0 != NONE) {
                    for &(gj, cj) in b.iter().filter(|x| x.0 != NONE && x.0 <= gi) {
                        self.rows[gi][gj - self.first[gi]] += ci * cj * v;
                    }
                }
            }
        }
    }
    /// Cholesky in place. Movements that nothing holds back are held and returned.
    pub fn factor(&mut self) -> Vec<usize> {
        let mut loose = vec![];
        for i in 0..self.rows.len() {
            let (done, rest) = self.rows.split_at_mut(i);
            let (row, fi) = (&mut rest[0], self.first[i]);
            let was = row[i - fi];
            for j in fi..i {
                let from = fi.max(self.first[j]);
                let s = if from < j { dots(&row[from - fi..j - fi], &done[j][from - self.first[j]..j - self.first[j]]) } else { 0. };
                row[j - fi] = (row[j - fi] - s) / done[j][j - self.first[j]];
            }
            let v = was - dots(&row[..i - fi], &row[..i - fi]);
            row[i - fi] = if v > was.abs() * 1e-10 && v > 0. {
                v.sqrt()
            } else {
                if was > 0. {
                    loose.push(i);
                }
                (was.abs() * 1e8).max(1e12).sqrt()
            };
        }
        loose
    }
    pub fn solve(&self, b: &mut [f64]) {
        for i in 0..self.rows.len() {
            let fi = self.first[i];
            b[i] = (b[i] - dots(&self.rows[i][..i - fi], &b[fi..i])) / self.rows[i][i - fi];
        }
        for i in (0..self.rows.len()).rev() {
            let fi = self.first[i];
            b[i] /= self.rows[i][i - fi];
            let v = b[i];
            for (x, k) in b[fi..i].iter_mut().zip(&self.rows[i]) {
                *x -= k * v;
            }
        }
    }
}

pub fn load(b: &mut [f64], dof: &Dof, v: f64) {
    for (i, c) in dof.iter().filter(|d| d.0 != NONE) {
        b[*i] += c * v;
    }
}
pub fn moved(u: &[f64], dof: &Dof) -> f64 {
    dof.iter().filter(|d| d.0 != NONE).map(|(i, c)| u[*i] * c).sum()
}

// ───────────── bars

pub type M12 = [[f64; 12]; 12];

/// A bar in its own axes (x along it): stretch, twist and bending in two planes.
pub fn bar(ea: f64, gj: f64, eiy: f64, eiz: f64, l: f64) -> M12 {
    let mut k = [[0.; 12]; 12];
    let mut put = |i: usize, j: usize, v: f64| {
        k[i][j] = v;
        k[j][i] = v;
    };
    for (i, v) in [(0, ea / l), (3, gj / l)] {
        put(i, i, v);
        put(i + 6, i + 6, v);
        put(i, i + 6, -v);
    }
    // Bending about z moves y, about y moves z (with the other sign).
    for (t, r, e, sign) in [(1, 5, eiz, 1.), (2, 4, eiy, -1.)] {
        bend(&mut put, t, r, sign, 12. * e / l.powi(3), 6. * e / l.powi(2), 4. * e / l, 2. * e / l);
    }
    k
}
#[allow(clippy::too_many_arguments)]
fn bend(put: &mut impl FnMut(usize, usize, f64), t: usize, r: usize, sign: f64, a: f64, b: f64, c: f64, d: f64) {
    let b = b * sign;
    for (i, j, v) in [(t, t, a), (t + 6, t + 6, a), (t, t + 6, -a), (t, r, b), (t, r + 6, b), (r, t + 6, -b), (t + 6, r + 6, -b), (r, r, c), (r + 6, r + 6, c), (r, r + 6, d)] {
        put(i, j, v);
    }
}
/// What a pull (positive) in the bar adds to its stiffness sideways; a push takes away (P-Δ, P-δ).
pub fn bar_pull(n: f64, l: f64) -> M12 {
    let mut k = [[0.; 12]; 12];
    let mut put = |i: usize, j: usize, v: f64| {
        k[i][j] = v;
        k[j][i] = v;
    };
    for (t, r, sign) in [(1, 5, 1.), (2, 4, -1.)] {
        bend(&mut put, t, r, sign, 1.2 * n / l, n / 10., 2. * n * l / 15., -n * l / 30.);
    }
    k
}
/// Turns a bar from its axes into space: T' K T.
pub fn turned(k: &M12, t: &[V3; 3]) -> M12 {
    let kt: M12 = std::array::from_fn(|i| std::array::from_fn(|j| { let g = j / 3 * 3; (0..3).map(|c| k[i][g + c] * t[c][j % 3]).sum() }));
    std::array::from_fn(|i| std::array::from_fn(|j| { let g = i / 3 * 3; (0..3).map(|c| t[c][i % 3] * kt[g + c][j]).sum() }))
}
/// The forces that hold both ends of a bar still under a force `f` (its own axes) at `x` from the start.
pub fn held(f: V3, x: f64, l: f64) -> [f64; 12] {
    let (a, b) = (x / l, 1. - x / l);
    let (near, far) = (b * b * (1. + 2. * a), a * a * (1. + 2. * b));
    let (m0, m1) = (l * a * b * b, l * a * a * b);
    [f[0] * b, f[1] * near, f[2] * near, 0., -f[2] * m0, f[1] * m0, f[0] * a, f[1] * far, f[2] * far, 0., f[2] * m1, -f[1] * m1]
}
/// The same for a force `w` on every millimetre.
pub fn held_along(w: V3, l: f64) -> [f64; 12] {
    let (h, m) = (l / 2., l * l / 12.);
    [w[0] * h, w[1] * h, w[2] * h, 0., -w[2] * m, w[1] * m, w[0] * h, w[1] * h, w[2] * h, 0., w[2] * m, -w[1] * m]
}

// ───────────── plates

/// Solves a small dense system for several right sides at once.
pub fn invert<const N: usize>(mut a: [[f64; N]; N]) -> [[f64; N]; N] {
    let mut r: [[f64; N]; N] = std::array::from_fn(|i| std::array::from_fn(|j| (i == j) as u8 as f64));
    for c in 0..N {
        let p = (c..N).max_by(|x, y| a[*x][c].abs().total_cmp(&a[*y][c].abs())).unwrap();
        a.swap(c, p);
        r.swap(c, p);
        let v = 1. / a[c][c];
        for k in 0..N {
            a[c][k] *= v;
            r[c][k] *= v;
        }
        for i in (0..N).filter(|i| *i != c) {
            let f = a[i][c];
            if f != 0. {
                for k in 0..N {
                    a[i][k] -= f * a[c][k];
                    r[i][k] -= f * r[c][k];
                }
            }
        }
    }
    r
}

/// Three points of Gauss on -1…1.
const G3: [(f64, f64); 3] = [(-0.774_596_669_241_483_4, 5. / 9.), (0., 8. / 9.), (0.774_596_669_241_483_4, 5. / 9.)];
const G2: [f64; 2] = [-0.577_350_269_189_625_8, 0.577_350_269_189_625_8];
/// Corners of a panel, counter-clockwise from the lower left.
const CORNERS: [(f64, f64); 4] = [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)];

/// A thin rectangular plate of twelve movements (at each corner: w, turn about x = ∂w/∂y, turn
/// about y = -∂w/∂x), after Adini, Clough and Melosh.
#[derive(Clone)]
pub struct Plate {
    pub a: f64,
    pub b: f64,
    d: f64,
    nu: f64,
    /// Polynomial coefficients from the corner movements.
    c: M12,
}

impl Plate {
    /// `d`: bending stiffness E t³ / 12(1 - ν²).
    pub fn new(a: f64, b: f64, d: f64, nu: f64) -> Plate {
        // In the plate's own measure (-1…1) the matrix is well conditioned.
        let mut m = [[0.; 12]; 12];
        for (i, (x, y)) in CORNERS.iter().enumerate() {
            m[i * 3] = Self::terms(*x, *y);
            m[i * 3 + 1] = Self::dy(*x, *y).map(|v| v * 2. / b);
            m[i * 3 + 2] = Self::dx(*x, *y).map(|v| -v * 2. / a);
        }
        Plate { a, b, d, nu, c: invert(m) }
    }
    fn terms(x: f64, y: f64) -> [f64; 12] {
        [1., x, y, x * x, x * y, y * y, x * x * x, x * x * y, x * y * y, y * y * y, x * x * x * y, x * y * y * y]
    }
    fn dx(x: f64, y: f64) -> [f64; 12] {
        [0., 1., 0., 2. * x, y, 0., 3. * x * x, 2. * x * y, y * y, 0., 3. * x * x * y, y * y * y]
    }
    fn dy(x: f64, y: f64) -> [f64; 12] {
        [0., 0., 1., 0., x, 2. * y, 0., x * x, 2. * x * y, 3. * y * y, x * x * x, 3. * x * y * y]
    }
    /// How the corners share a force at (x, y) in -1…1; also the height there from the corners.
    pub fn share(&self, x: f64, y: f64) -> [f64; 12] {
        let p = Self::terms(x, y);
        std::array::from_fn(|j| (0..12).map(|k| p[k] * self.c[k][j]).sum())
    }
    /// Curvatures (-w,xx  -w,yy  -2w,xy) for each corner movement.
    fn curve(&self, x: f64, y: f64) -> [[f64; 12]; 3] {
        let (p, q, r) = (4. / self.a / self.a, 4. / self.b / self.b, 4. / self.a / self.b);
        let k = [
            [0., 0., 0., 2., 0., 0., 6. * x, 2. * y, 0., 0., 6. * x * y, 0.].map(|v| -v * p),
            [0., 0., 0., 0., 0., 2., 0., 0., 2. * x, 6. * y, 0., 6. * x * y].map(|v| -v * q),
            [0., 0., 0., 0., 1., 0., 0., 2. * x, 2. * y, 0., 3. * x * x, 3. * y * y].map(|v| -2. * v * r),
        ];
        k.map(|k| std::array::from_fn(|j| (0..12).map(|i| k[i] * self.c[i][j]).sum()))
    }
    fn stress(&self, k: [f64; 3]) -> [f64; 3] {
        [self.d * (k[0] + self.nu * k[1]), self.d * (k[1] + self.nu * k[0]), self.d * (1. - self.nu) / 2. * k[2]]
    }
    pub fn stiffness(&self) -> M12 {
        let mut out = [[0.; 12]; 12];
        for (x, wx) in G3 {
            for (y, wy) in G3 {
                let b = self.curve(x, y);
                let w = wx * wy * self.a * self.b / 4.;
                for j in 0..12 {
                    let s = self.stress([b[0][j], b[1][j], b[2][j]]);
                    for (i, row) in out.iter_mut().enumerate() {
                        row[j] += w * (0..3).map(|c| b[c][i] * s[c]).sum::<f64>();
                    }
                }
            }
        }
        out
    }
    /// The even load of a pressure 1 on the corners.
    pub fn pressure(&self) -> [f64; 12] {
        let mut out = [0.; 12];
        for (x, wx) in G3 {
            for (y, wy) in G3 {
                let n = self.share(x, y);
                (0..12).for_each(|i| out[i] += n[i] * wx * wy * self.a * self.b / 4.);
            }
        }
        out
    }
    /// Moments for each millimetre of width (about the middle): mx, my, mxy. Sagging is positive.
    pub fn moments(&self, u: &[f64; 12]) -> [f64; 3] {
        let b = self.curve(0., 0.);
        self.stress(b.map(|b| (0..12).map(|i| b[i] * u[i]).sum()))
    }
}

// ───────────── wall panels

pub type M24 = Box<[[f64; 24]; 24]>;

/// An upright rectangular panel: in its plane with bending modes of its own (so that few panels
/// bend as a wall does), across it as a plate, and with turning stiffness about its normal.
/// Movements: at each corner the shifts and turns along u (level), up, and n = u × up.
pub fn panel(e: f64, nu: f64, t: f64, a: f64, b: f64, across: f64) -> M24 {
    let mut out: M24 = Box::new([[0.; 24]; 24]);
    let g = e / (2. * (1. + nu));
    let c = e / (1. - nu * nu);
    let stress = |s: [f64; 3]| [c * (s[0] + nu * s[1]), c * (s[1] + nu * s[0]), g * s[2]];
    // Eight corner movements and four of the bending modes, which are then worked out.
    let mut k = [[0.; 12]; 12];
    for x in G2 {
        for y in G2 {
            let mut s = [[0.; 12]; 3];
            for (i, (p, q)) in CORNERS.iter().enumerate() {
                let (dx, dy) = (p * (1. + q * y) / 4. * 2. / a, q * (1. + p * x) / 4. * 2. / b);
                (s[0][i * 2], s[2][i * 2 + 1]) = (dx, dx);
                (s[1][i * 2 + 1], s[2][i * 2]) = (dy, dy);
            }
            let (mx, my) = (-2. * x * 2. / a, -2. * y * 2. / b);
            (s[0][8], s[2][9]) = (mx, mx);
            (s[2][10], s[1][11]) = (my, my);
            for j in 0..12 {
                let f = stress([s[0][j], s[1][j], s[2][j]]);
                for (i, row) in k.iter_mut().enumerate() {
                    row[j] += t * a * b / 4. * (0..3).map(|c| s[c][i] * f[c]).sum::<f64>();
                }
            }
        }
    }
    let own: [[f64; 4]; 4] = invert(std::array::from_fn(|i| std::array::from_fn(|j| k[8 + i][8 + j])));
    let at = |i: usize| i / 2 * 6 + i % 2;
    for i in 0..8 {
        for j in 0..8 {
            let less: f64 = (0..4).flat_map(|p| (0..4).map(move |q| (p, q))).map(|(p, q)| k[i][8 + p] * own[p][q] * k[8 + q][j]).sum();
            out[at(i)][at(j)] += k[i][j] - less;
        }
    }
    // Across: w is the shift along n, the turns are about u and about up.
    let i = across * t * t * t / 12.;
    let p = Plate::new(a, b, e * i / (1. - nu * nu), nu).stiffness();
    let at = |i: usize| i / 3 * 6 + [2, 3, 4][i % 3];
    for i in 0..12 {
        for j in 0..12 {
            out[at(i)][at(j)] += p[i][j];
        }
    }
    // The turn about n follows the turn of the panel; a little stiffness between the corners.
    let mut r = [0.; 24];
    for (i, (p, q)) in CORNERS.iter().enumerate() {
        r[i * 6 + 5] = 0.25;
        r[i * 6 + 1] = -0.5 * p / 4. * 2. / a;
        r[i * 6] = 0.5 * q / 4. * 2. / b;
    }
    let w = 0.2 * g * t * a * b;
    for i in 0..24 {
        for j in 0..24 {
            out[i][j] += w * r[i] * r[j];
        }
    }
    for i in 0..4 {
        for j in 0..4 {
            out[i * 6 + 5][j * 6 + 5] += 1e-3 * w * if i == j { 1. } else { -1. / 3. };
        }
    }
    out
}

/// What an upright pull (positive, N/mm² of the panel) adds to its stiffness sideways.
pub fn panel_pull(s: f64, t: f64, a: f64, b: f64) -> M24 {
    let mut out: M24 = Box::new([[0.; 24]; 24]);
    for x in G2 {
        for _ in G2 {
            let d: [f64; 4] = std::array::from_fn(|i| { let (p, q) = CORNERS[i]; q * (1. + p * x) / 4. * 2. / b });
            for i in 0..4 {
                for j in 0..4 {
                    for c in [0, 2] {
                        out[i * 6 + c][j * 6 + c] += s * t * a * b / 4. * d[i] * d[j];
                    }
                }
            }
        }
    }
    out
}
/// The axes of a panel along the plan direction `u`.
pub fn panel_axes(u: P2) -> [V3; 3] {
    [[u.x, u.y, 0.], [0., 0., 1.], [u.y, -u.x, 0.]]
}
/// Turns groups of three: into the axes `t`, or back out of them.
pub fn into<const N: usize>(t: &[V3; 3], v: &[f64; N]) -> [f64; N] {
    std::array::from_fn(|i| { let g = i / 3 * 3; (0..3).map(|c| t[i % 3][c] * v[g + c]).sum() })
}
pub fn out_of<const N: usize>(t: &[V3; 3], v: &[f64; N]) -> [f64; N] {
    std::array::from_fn(|i| { let g = i / 3 * 3; (0..3).map(|c| t[c][i % 3] * v[g + c]).sum() })
}
pub fn panel_turned(k: &M24, t: &[V3; 3]) -> M24 {
    let mut kt: M24 = Box::new([[0.; 24]; 24]);
    let mut out: M24 = Box::new([[0.; 24]; 24]);
    for i in 0..24 {
        for j in 0..24 {
            let g = j / 3 * 3;
            kt[i][j] = (0..3).map(|c| k[i][g + c] * t[c][j % 3]).sum();
        }
    }
    for i in 0..24 {
        let g = i / 3 * 3;
        for j in 0..24 {
            out[i][j] = (0..3).map(|c| t[c][i % 3] * kt[g + c][j]).sum();
        }
    }
    out
}

// ───────────── vibrations

/// Eigenvalues and vectors of a symmetric matrix (Jacobi), the largest first.
pub fn eigen(mut a: Vec<Vec<f64>>) -> Vec<(f64, Vec<f64>)> {
    let n = a.len();
    let mut v: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| (i == j) as u8 as f64).collect()).collect();
    let all: f64 = a.iter().flatten().map(|x| x * x).sum();
    for _ in 0..60 {
        let off: f64 = (0..n).flat_map(|i| (0..i).map(move |j| (i, j))).map(|(i, j)| a[i][j] * a[i][j]).sum();
        if off <= all * 1e-24 {
            break;
        }
        for p in 0..n {
            for q in p + 1..n {
                if a[p][q].abs() < 1e-300 {
                    continue;
                }
                let h = (a[q][q] - a[p][p]) / (2. * a[p][q]);
                let t = h.signum() / (h.abs() + (h * h + 1.).sqrt());
                let t = if h == 0. { 1. } else { t };
                let c = 1. / (t * t + 1.).sqrt();
                let s = t * c;
                for row in a.iter_mut() {
                    let (x, y) = (row[p], row[q]);
                    (row[p], row[q]) = (c * x - s * y, s * x + c * y);
                }
                let (up, down) = a.split_at_mut(q);
                for (x, y) in up[p].iter_mut().zip(down[0].iter_mut()) {
                    (*x, *y) = (c * *x - s * *y, s * *x + c * *y);
                }
                // Vectors lie in the rows of `v`.
                let (up, down) = v.split_at_mut(q);
                for (x, y) in up[p].iter_mut().zip(down[0].iter_mut()) {
                    (*x, *y) = (c * *x - s * *y, s * *x + c * *y);
                }
            }
        }
    }
    let mut out: Vec<(f64, Vec<f64>)> = v.into_iter().enumerate().map(|(i, v)| (a[i][i], v)).collect();
    out.sort_by(|x, y| y.0.total_cmp(&x.0));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: f64, b: f64, by: f64, what: &str) {
        assert!((a / b - 1.).abs() < by, "{what}: {a} against {b}");
    }

    /// The middle of a square plate under an even load, against Timoshenko's series.
    #[test]
    fn plates_bend_as_the_books_say() {
        let (n, l, d) = (16, 6000., 5e10);
        for (fixed, want_w, want_m) in [(false, 0.00406, 0.0479), (true, 0.00126, 0.0231)] {
            let p = Plate::new(l / n as f64, l / n as f64, d, 0.3);
            let mut next = 0;
            let mut dof = vec![HELD; (n + 1) * (n + 1) * 3];
            for j in 0..=n {
                for i in 0..=n {
                    let (ex, ey) = (i == 0 || i == n, j == 0 || j == n);
                    for c in 0..3 {
                        // Simply held: no turn along the edge either.
                        let hold = if fixed { ex || ey } else { match c { 0 => ex || ey, 1 => ex, _ => ey } };
                        if !hold {
                            dof[(j * (n + 1) + i) * 3 + c] = free(next);
                            next += 1;
                        }
                    }
                }
            }
            let cells: Vec<Vec<Dof>> = (0..n * n).map(|k| { let (i, j) = (k % n, k / n); [(0, 0), (1, 0), (1, 1), (0, 1)].iter().flat_map(|(a, b)| { let m = (j + b) * (n + 1) + i + a; [dof[m * 3], dof[m * 3 + 1], dof[m * 3 + 2]] }).collect() }).collect();
            let mut m = Matrix::new(next, cells.iter().map(|c| &c[..]));
            let (k, f) = (p.stiffness(), p.pressure());
            let mut b = vec![0.; next];
            for c in &cells {
                m.add(c, |i, j| k[i][j]);
                c.iter().zip(f).for_each(|(d, f)| load(&mut b, d, f * 0.01));
            }
            assert!(m.factor().is_empty());
            m.solve(&mut b);
            let mid = moved(&b, &dof[(n / 2 * (n + 1) + n / 2) * 3]);
            near(mid, want_w * 0.01 * l.powi(4) / d, 0.02, "deflection");
            let c = &cells[n / 2 * n + n / 2];
            let u: [f64; 12] = std::array::from_fn(|i| moved(&b, &c[i]));
            near(p.moments(&u)[0], want_m * 0.01 * l * l, 0.03, "moment");
        }
    }

    /// A tall wall pushed at its top: bending and shear of a cantilever, with few panels; and across.
    #[test]
    fn walls_bend_and_shear() {
        let (e, nu, t, w, h) = (26_000., 0.2, 200., 4000., 16_000.);
        let (nx, ny) = (2, 8);
        let id = |i: usize, j: usize| j * (nx + 1) + i;
        let size = (nx + 1) * ny * 6;
        let dof = |k: usize, c: usize| if k <= nx { HELD } else { free((k - nx - 1) * 6 + c) };
        let (a, b) = (w / nx as f64, h / ny as f64);
        let axes = panel_axes(crate::geom::p2(0.6, 0.8));
        let k = panel_turned(&panel(e, nu, t, a, b, 1.), &axes);
        let cells: Vec<Vec<Dof>> = (0..nx * ny).map(|c| { let (i, j) = (c % nx, c / nx); [id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)].iter().flat_map(|n| (0..6).map(|c| dof(*n, c))).collect() }).collect();
        let mut m = Matrix::new(size, cells.iter().map(|c| &c[..]));
        cells.iter().for_each(|c| m.add(c, |i, j| k[i][j]));
        assert!(m.factor().is_empty());
        for (way, i) in [(0, t * w * w * w / 12.), (2, w * t * t * t / 12.)] {
            let mut f = vec![0.; size];
            for i in 0..=nx {
                for c in 0..3 {
                    let share = if i == 0 || i == nx { 0.25 } else { 0.5 };
                    load(&mut f, &dof(id(i, ny), c), 100_000. * share * axes[way][c]);
                }
            }
            m.solve(&mut f);
            let top: f64 = (0..3).map(|c| moved(&f, &dof(id(1, ny), c)) * axes[way][c]).sum();
            let shear = if way == 0 { 1.2 * 1e5 * h / (e / 2. / (1. + nu) * w * t) } else { 0. };
            near(top, 1e5 * h.powi(3) / (3. * e * i) + shear, 0.05, if way == 0 { "in its plane" } else { "across" });
        }
    }

    #[test]
    fn columns_buckle_where_euler_says() {
        // A pinned column of four bars: just below π²EI/l² it stands, just above it does not.
        let (ei, l, n) = (2e12, 5000., 4);
        let euler = std::f64::consts::PI.powi(2) * ei / l / l;
        for (share, stands) in [(0.98, true), (1.02, false)] {
            let mut next = 0;
            let mut f = |on: bool| if on { next += 1; free(next - 1) } else { HELD };
            // Only the plane of y: shift y and turn about z.
            let nodes: Vec<[Dof; 6]> = (0..=n).map(|i| [HELD, f(i > 0 && i < n), HELD, HELD, HELD, f(true)]).collect();
            let cells: Vec<Vec<Dof>> = (0..n).map(|i| [nodes[i], nodes[i + 1]].concat()).collect();
            let mut m = Matrix::new(next, cells.iter().map(|c| &c[..]));
            let (k, g) = (bar(1e9, 1e12, ei, ei, l / n as f64), bar_pull(-share * euler, l / n as f64));
            cells.iter().for_each(|c| m.add(c, |i, j| k[i][j] + g[i][j]));
            assert_eq!(m.factor().is_empty(), stands, "{share}");
        }
    }

    #[test]
    fn vibrations_of_three_storeys() {
        // Three equal storeys: ω² = (k/m) (2 sin((2j-1)π/14))².
        let k = [[2., -1., 0.], [-1., 2., -1.], [0., -1., 1.]];
        let r = eigen(k.iter().map(|r| r.to_vec()).collect());
        for (j, (v, x)) in r.iter().rev().enumerate() {
            near(*v, (2. * ((2 * j + 1) as f64 * std::f64::consts::PI / 14.).sin()).powi(2), 1e-9, "ω²");
            let kx: Vec<f64> = k.iter().map(|r| dots(r, x)).collect();
            assert!(kx.iter().zip(x).all(|(a, b)| (a - v * b).abs() < 1e-9));
        }
    }
}
