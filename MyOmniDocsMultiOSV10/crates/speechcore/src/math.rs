//! The few numeric kernels the recogniser needs: weights kept as 8-bit numbers with a scale for every
//! 32 of them, matrix products with those weights, softmax, GELU and layer normalisation.

#[cfg(not(target_arch = "wasm32"))]
use rayon::prelude::*;

/// Numbers that share one scale.
pub const BLOCK: usize = 32;
/// Rows of a weight matrix unpacked at a time.
const ROWS: usize = 64;

/// Runs `f(i)` for every i below `n`, on all processor cores where there are threads.
pub fn each(n: usize, f: impl Fn(usize) + Sync + Send) {
    #[cfg(not(target_arch = "wasm32"))]
    (0..n).into_par_iter().for_each(f);
    #[cfg(target_arch = "wasm32")]
    (0..n).for_each(f);
}

/// Runs `f(row index, row)` for every row of `width` numbers.
pub fn each_row(data: &mut [f32], width: usize, f: impl Fn(usize, &mut [f32]) + Sync + Send) {
    #[cfg(not(target_arch = "wasm32"))]
    data.par_chunks_mut(width).with_min_len(16).enumerate().for_each(|(i, r)| f(i, r));
    #[cfg(target_arch = "wasm32")]
    data.chunks_mut(width).enumerate().for_each(|(i, r)| f(i, r));
}

/// A pointer shared between threads that write to separate places.
#[derive(Clone, Copy)]
pub struct Shared(pub *mut f32);
// Every user writes to its own columns or rows.
unsafe impl Send for Shared {}
unsafe impl Sync for Shared {}
impl Shared {
    pub fn at(&self, i: usize) -> *mut f32 {
        self.0.wrapping_add(i)
    }
}

/// `c = a · b` for row-major matrices given with their row strides: a is m×k, b is k×n, c is m×n.
#[allow(clippy::too_many_arguments)]
pub fn matmul(m: usize, k: usize, n: usize, a: &[f32], a_stride: usize, b: &[f32], b_stride: usize, c: *mut f32, c_stride: usize) {
    if m == 0 || n == 0 || k == 0 {
        return;
    }
    assert!(a.len() >= (m - 1) * a_stride + k && b.len() >= (k - 1) * b_stride + n);
    unsafe { product(m, k, n, a, a_stride, b, (b_stride, 1), c, c_stride) }
}

/// `c = a · bᵀ` with b given row by row: a is m×k, b is n×k, c is m×n.
#[allow(clippy::too_many_arguments)]
pub fn matmul_t(m: usize, k: usize, n: usize, a: &[f32], a_stride: usize, b: &[f32], b_stride: usize, c: *mut f32, c_stride: usize) {
    if m == 0 || n == 0 || k == 0 {
        return;
    }
    assert!(a.len() >= (m - 1) * a_stride + k && b.len() >= (n - 1) * b_stride + k);
    unsafe { product(m, k, n, a, a_stride, b, (1, b_stride), c, c_stride) }
}

/// The product itself; `b_steps` are the distances in b of the next row and the next column.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::too_many_arguments)]
unsafe fn product(m: usize, k: usize, n: usize, a: &[f32], a_stride: usize, b: &[f32], b_steps: (usize, usize), c: *mut f32, c_stride: usize) {
    gemm::gemm(m, n, k, c, 1, c_stride as isize, false, a.as_ptr(), 1, a_stride as isize, b.as_ptr(), b_steps.1 as isize, b_steps.0 as isize, 0.0, 1.0, false, false, false, gemm::Parallelism::None);
}

#[cfg(target_arch = "wasm32")]
use small::product;

/// The product for WebAssembly: columns of b in strips of eight, four rows of a at a time — as much as
/// the sixteen vector registers hold.
#[cfg(any(target_arch = "wasm32", test))]
mod small {
    const WIDE: usize = 8;
    /// Length of a strip worked on at once (it stays in the first-level cache).
    const DEEP: usize = 384;

    #[cfg(target_arch = "wasm32")]
    #[inline(always)]
    unsafe fn tile<const R: usize>(k: usize, a: *const f32, stride: usize, strip: &[[f32; WIDE]], c: *mut f32, c_stride: usize, n: usize) {
        use std::arch::wasm32::*;
        let mut sum = [[f32x4_splat(0.0); 2]; R];
        let mut b = strip.as_ptr() as *const v128;
        for p in 0..k {
            let (b0, b1) = (v128_load(b), v128_load(b.add(1)));
            b = b.add(2);
            for r in 0..R {
                let x = v128_load32_splat(a.add(r * stride + p) as *const u32);
                sum[r][0] = f32x4_add(sum[r][0], f32x4_mul(x, b0));
                sum[r][1] = f32x4_add(sum[r][1], f32x4_mul(x, b1));
            }
        }
        for (r, sum) in sum.iter().enumerate() {
            let sum: [f32; WIDE] = std::mem::transmute(*sum);
            for (j, s) in sum[..n].iter().enumerate() {
                *c.add(r * c_stride + j) += s;
            }
        }
    }

    /// `R` rows of a (`a[r·stride + p]`) times a strip, added to `c`.
    #[cfg(not(target_arch = "wasm32"))]
    #[inline(always)]
    unsafe fn tile<const R: usize>(k: usize, a: *const f32, stride: usize, strip: &[[f32; WIDE]], c: *mut f32, c_stride: usize, n: usize) {
        let mut sum = [[0f32; WIDE]; R];
        for (p, b) in strip[..k].iter().enumerate() {
            for (r, sum) in sum.iter_mut().enumerate() {
                let x = *a.add(r * stride + p);
                for (s, b) in sum.iter_mut().zip(b) {
                    *s += x * b;
                }
            }
        }
        for (r, sum) in sum.iter().enumerate() {
            for (j, s) in sum[..n].iter().enumerate() {
                *c.add(r * c_stride + j) += s;
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub unsafe fn product(m: usize, k: usize, n: usize, a: &[f32], a_stride: usize, b: &[f32], b_steps: (usize, usize), c: *mut f32, c_stride: usize) {
        for i in 0..m {
            std::slice::from_raw_parts_mut(c.add(i * c_stride), n).fill(0.0);
        }
        let mut strip = [[0f32; WIDE]; DEEP];
        for j in (0..n).step_by(WIDE) {
            let wide = WIDE.min(n - j);
            for from in (0..k).step_by(DEEP) {
                let deep = DEEP.min(k - from);
                for (p, row) in strip[..deep].iter_mut().enumerate() {
                    row.fill(0.0);
                    for (x, v) in row[..wide].iter_mut().enumerate() {
                        *v = b[(from + p) * b_steps.0 + (j + x) * b_steps.1];
                    }
                }
                let a = a.as_ptr().add(from);
                let mut i = 0;
                while i + 4 <= m {
                    tile::<4>(deep, a.add(i * a_stride), a_stride, &strip, c.add(i * c_stride + j), c_stride, wide);
                    i += 4;
                }
                while i < m {
                    tile::<1>(deep, a.add(i * a_stride), a_stride, &strip, c.add(i * c_stride + j), c_stride, wide);
                    i += 1;
                }
            }
        }
    }
}

/// A weight matrix of `rows` × `cols`, kept as 8-bit numbers.
#[derive(Default)]
pub struct Weights {
    pub rows: usize,
    pub cols: usize,
    q: Vec<i8>,
    scale: Vec<f32>,
}

impl Weights {
    pub fn new(rows: usize, cols: usize) -> Self {
        Weights { rows, cols, q: Vec::with_capacity(rows * cols), scale: Vec::with_capacity(rows * cols.div_ceil(BLOCK)) }
    }

    /// Adds the next values of the matrix, up to a block of a row.
    pub fn push_block(&mut self, v: &[f32]) {
        let top = v.iter().fold(0f32, |m, x| m.max(x.abs()));
        let s = top / 127.0;
        let inv = if s > 0.0 { 1.0 / s } else { 0.0 };
        self.q.extend(v.iter().map(|x| (x * inv).round() as i8));
        self.scale.push(s);
    }

    #[cfg(test)]
    fn complete(&self) -> bool {
        self.q.len() == self.rows * self.cols
    }

    /// Row `r` as plain numbers.
    pub fn row(&self, r: usize, out: &mut [f32]) {
        let q = &self.q[r * self.cols..(r + 1) * self.cols];
        let per = self.cols.div_ceil(BLOCK);
        for ((o, q), s) in out.chunks_mut(BLOCK).zip(q.chunks(BLOCK)).zip(&self.scale[r * per..]) {
            for (o, q) in o.iter_mut().zip(q) {
                *o = *q as f32 * s;
            }
        }
    }

    /// `x · Wᵀ + bias` for `n` rows of `x`; `out` gets n × rows.
    pub fn apply(&self, x: &[f32], n: usize, bias: Option<&[f32]>, out: &mut Vec<f32>) {
        out.clear();
        out.resize(n * self.rows, 0.0);
        let (rows, cols) = (self.rows, self.cols);
        let per = cols.div_ceil(BLOCK);
        let dst = Shared(out.as_mut_ptr());
        if n < 4 {
            // One token at a time: straight from the packed numbers.
            each(rows.div_ceil(ROWS * 4), |c| {
                for r in c * ROWS * 4..((c + 1) * ROWS * 4).min(rows) {
                    for t in 0..n {
                        let v = dot_packed(&self.q[r * cols..(r + 1) * cols], &self.scale[r * per..(r + 1) * per], &x[t * cols..(t + 1) * cols]);
                        unsafe { *dst.at(t * rows + r) = v };
                    }
                }
            });
        } else {
            each(rows.div_ceil(ROWS), |c| {
                let (from, to) = (c * ROWS, ((c + 1) * ROWS).min(rows));
                let mut plain = vec![0f32; (to - from) * cols];
                for r in from..to {
                    self.row(r, &mut plain[(r - from) * cols..(r - from + 1) * cols]);
                }
                matmul_t(n, cols, to - from, x, cols, &plain, cols, dst.at(from), rows);
            });
        }
        if let Some(b) = bias {
            for row in out.chunks_mut(rows) {
                for (o, b) in row.iter_mut().zip(b) {
                    *o += b;
                }
            }
        }
    }
}

#[inline(always)]
fn dot_body(q: &[i8], s: &[f32], x: &[f32]) -> f32 {
    let mut sum = 0.0;
    for ((q, x), s) in q.chunks(BLOCK).zip(x.chunks(BLOCK)).zip(s) {
        let mut lanes = [0f32; 8];
        let mut qi = q.chunks_exact(8);
        let mut xi = x.chunks_exact(8);
        for (q, x) in (&mut qi).zip(&mut xi) {
            for k in 0..8 {
                lanes[k] += q[k] as f32 * x[k];
            }
        }
        let mut part: f32 = lanes.iter().sum();
        for (q, x) in qi.remainder().iter().zip(xi.remainder()) {
            part += *q as f32 * x;
        }
        sum += part * s;
    }
    sum
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2,fma")]
unsafe fn dot_avx2(q: &[i8], s: &[f32], x: &[f32]) -> f32 {
    dot_body(q, s, x)
}

fn dot_packed(q: &[i8], s: &[f32], x: &[f32]) -> f32 {
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("avx2") && std::arch::is_x86_feature_detected!("fma") {
        return unsafe { dot_avx2(q, s, x) };
    }
    dot_body(q, s, x)
}

/// e^x, good to about 7 digits, in a form the compiler turns into vector code.
#[inline(always)]
fn exp(x: f32) -> f32 {
    let x = x.clamp(-87.0, 88.0);
    let k = (x * std::f32::consts::LOG2_E + 0.5).floor();
    let r = x - k * 0.693_359_4 + k * 2.121_944_4e-4;
    let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.166_666_55 + r * (0.041_665_8 + r * (0.008_333_6 + r * 0.001_39)))));
    p * f32::from_bits(((k as i32 + 127) << 23) as u32)
}

pub fn softmax(row: &mut [f32]) {
    let top = row.iter().fold(f32::MIN, |m, &x| m.max(x));
    let mut sum = 0.0;
    for v in row.iter_mut() {
        *v = exp(*v - top);
    }
    for v in row.iter() {
        sum += *v;
    }
    let k = 1.0 / sum;
    // Next to nothing becomes nothing: numbers too small for the usual form are a hundred times slower.
    for v in row.iter_mut() {
        *v = if *v > 1e-15 { *v * k } else { 0.0 };
    }
}

/// Gaussian error linear unit (the form with tanh).
pub fn gelu(data: &mut [f32], width: usize) {
    each_row(data, width, |_, row| {
        for v in row {
            let x = *v;
            let u = 0.797_884_56 * x * (1.0 + 0.044_715 * x * x);
            // 0.5 · x · (1 + tanh u) = x · sigmoid(2u)
            // (the bound keeps the result out of the slow tiniest numbers, as in `softmax`)
            *v = x / (1.0 + exp((-2.0 * u).min(40.0)));
        }
    });
}

/// A layer normalisation: gain and offset for each channel.
#[derive(Default)]
pub struct Norm {
    pub gain: Vec<f32>,
    pub offset: Vec<f32>,
}

impl Norm {
    pub fn apply(&self, x: &[f32], out: &mut Vec<f32>) {
        let d = self.gain.len();
        out.clear();
        out.extend_from_slice(x);
        for row in out.chunks_mut(d) {
            let mean = row.iter().sum::<f32>() / d as f32;
            let var = row.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / d as f32;
            let k = 1.0 / (var + 1e-5).sqrt();
            for ((v, g), o) in row.iter_mut().zip(&self.gain).zip(&self.offset) {
                *v = (*v - mean) * k * g + o;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_small_product_agrees() {
        let numbers = |n: usize, by: usize| -> Vec<f32> { (0..n).map(|i| ((i * by) % 97) as f32 / 97.0 - 0.5).collect() };
        for (m, k, n) in [(1, 1, 1), (9, 500, 21), (4, 384, 8), (6, 31, 9)] {
            let (a, b) = (numbers(m * (k + 2), 31), numbers((n + 1) * (k + 1), 57));
            for steps in [(1, k + 1), (n + 1, 1)] {
                let (mut x, mut y) = (vec![7f32; m * n], vec![7f32; m * n]);
                unsafe {
                    product(m, k, n, &a, k + 2, &b, steps, x.as_mut_ptr(), n);
                    small::product(m, k, n, &a, k + 2, &b, steps, y.as_mut_ptr(), n);
                }
                assert!(x.iter().zip(&y).all(|(x, y)| (x - y).abs() < 1e-3), "{m} {k} {n}");
            }
        }
    }

    #[test]
    fn exp_is_close() {
        for i in -400..400 {
            let x = i as f32 * 0.1;
            let e = (exp(x) - x.exp()).abs() / x.exp();
            assert!(e < 3e-6, "{x}: {e}");
        }
    }

    #[test]
    fn products_agree() {
        // One row at a time, several rows at once and the plain sum give the same.
        let (rows, cols) = (70, 40);
        let value = |r: usize, c: usize| ((r * 31 + c * 17) % 23) as f32 / 11.0 - 1.0;
        let mut w = Weights::new(rows, cols);
        for r in 0..rows {
            let row: Vec<f32> = (0..cols).map(|c| value(r, c)).collect();
            row.chunks(BLOCK).for_each(|b| w.push_block(b));
        }
        assert!(w.complete());
        let n = 6;
        let x: Vec<f32> = (0..n * cols).map(|i| (i % 7) as f32 - 3.0).collect();
        let mut many = Vec::new();
        w.apply(&x, n, None, &mut many);
        for t in 0..n {
            let mut one = Vec::new();
            w.apply(&x[t * cols..(t + 1) * cols], 1, None, &mut one);
            for r in 0..rows {
                let plain: f32 = (0..cols).map(|c| value(r, c) * x[t * cols + c]).sum();
                assert!((one[r] - plain).abs() < 0.3 && (one[r] - many[t * rows + r]).abs() < 1e-3, "{t} {r}: {} {} {plain}", one[r], many[t * rows + r]);
            }
        }
    }
}
