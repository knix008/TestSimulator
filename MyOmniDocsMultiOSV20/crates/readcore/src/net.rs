//! The line reader's network: a small stack of separable convolutions over a picture of one line, two
//! attention blocks along it, and one score per character for every eight columns.

use speechcore::math::{matmul, softmax};

/// The height of the pictures the network reads.
pub const HEIGHT: usize = 48;
/// Columns of the picture for each step of the answer.
pub const STEP: usize = 8;
/// Width of the attention blocks, and their heads.
const DIM: usize = 120;
const HEADS: usize = 8;

/// Channels in and out, kernel, steps down and across, and whether channels are weighed by their means.
const LAYERS: [(usize, usize, usize, usize, usize, bool); 14] = [
    (16, 32, 3, 1, 1, false),
    (32, 64, 3, 1, 1, false),
    (64, 64, 3, 1, 1, false),
    (64, 128, 3, 2, 1, false),
    (128, 128, 3, 1, 1, false),
    (128, 240, 3, 1, 2, false),
    (240, 240, 5, 1, 1, false),
    (240, 240, 5, 1, 1, false),
    (240, 240, 5, 1, 1, false),
    (240, 240, 5, 1, 1, false),
    (240, 480, 5, 2, 1, true),
    (480, 480, 5, 1, 1, true),
    (480, 480, 5, 2, 1, false),
    (480, 480, 5, 1, 1, false),
];

/// Channels of rows of numbers.
struct Map {
    c: usize,
    h: usize,
    w: usize,
    v: Vec<f32>,
}

/// A weight matrix (outputs × inputs) and what is added to each output.
struct Dense {
    inputs: usize,
    w: Vec<f32>,
    b: Vec<f32>,
}

impl Dense {
    fn outputs(&self) -> usize {
        self.b.len()
    }

    /// Every column of `x` (inputs × n) through the matrix.
    fn columns(&self, x: &[f32], n: usize) -> Vec<f32> {
        let mut out = vec![0f32; self.outputs() * n];
        matmul(self.outputs(), self.inputs, n, &self.w, self.inputs, x, n, out.as_mut_ptr(), n);
        for (row, b) in out.chunks_exact_mut(n).zip(&self.b) {
            row.iter_mut().for_each(|v| *v += b);
        }
        out
    }
}

struct Layer {
    k: usize,
    down: usize,
    across: usize,
    /// k × k weights for every channel.
    deep: Dense,
    first: [f32; 4],
    weigh: Option<(Dense, Dense)>,
    wide: Dense,
    second: [f32; 4],
}

/// Scale and shift, the same numbers for every channel, kept with the attention blocks.
struct Norm {
    scale: Vec<f32>,
    shift: Vec<f32>,
    eps: f32,
}

struct Block {
    before: Norm,
    asked: Dense,
    out: Dense,
    between: Norm,
    up: Dense,
    down: Dense,
}

pub struct Net {
    stem: Dense,
    layers: Vec<Layer>,
    squeeze: [Dense; 2],
    blocks: Vec<Block>,
    last: Norm,
    join: [Dense; 3],
    head: Dense,
}

fn hard(v: f32) -> f32 {
    (v / 6.0 + 0.5).clamp(0.0, 1.0)
}

/// The activation between convolutions, with a scale and a shift on both sides.
fn bend(v: &mut [f32], p: &[f32; 4]) {
    let [a, b, c, d] = *p;
    for x in v {
        let y = *x * a + b;
        *x = y * hard(y) * c + d;
    }
}

fn swish(v: &mut [f32]) {
    for x in v {
        *x /= 1.0 + (-*x).exp();
    }
}

/// One kernel for every channel (`joined`: one kernel over the only channel for every output).
fn convolve(x: &Map, d: &Dense, k: usize, down: usize, across: usize, joined: bool) -> Map {
    let pad = k / 2;
    let (h, w) = (x.h.div_ceil(down), x.w.div_ceil(across));
    let c = d.outputs();
    let mut out = vec![0f32; c * h * w];
    let long = x.w + 2 * pad;
    let mut rows = vec![0f32; long * (x.h + 2 * pad)];
    let mut line = vec![0f32; x.w];
    for ch in 0..c {
        if !joined || ch == 0 {
            let from = &x.v[ch * x.h * x.w..][..x.h * x.w];
            for (y, r) in from.chunks_exact(x.w).enumerate() {
                rows[(y + pad) * long + pad..][..x.w].copy_from_slice(r);
            }
        }
        let kernel = &d.w[ch * k * k..][..k * k];
        for y in 0..h {
            line.fill(d.b[ch]);
            for (i, part) in kernel.chunks_exact(k).enumerate() {
                let row = &rows[(y * down + i) * long..][..long];
                match *part {
                    [a, b, c] => {
                        let (r0, r1, r2) = (&row[..x.w], &row[1..][..x.w], &row[2..][..x.w]);
                        for (o, ((p, q), r)) in line.iter_mut().zip(r0.iter().zip(r1).zip(r2)) {
                            *o += a * p + b * q + c * r;
                        }
                    }
                    [a, b, c, d, e] => {
                        let (r0, r1, r2, r3, r4) = (&row[..x.w], &row[1..][..x.w], &row[2..][..x.w], &row[3..][..x.w], &row[4..][..x.w]);
                        for (o, ((((p, q), r), s), t)) in line.iter_mut().zip(r0.iter().zip(r1).zip(r2).zip(r3).zip(r4)) {
                            *o += a * p + b * q + c * r + d * s + e * t;
                        }
                    }
                    _ => unreachable!("kernels are 3 or 5 wide"),
                }
            }
            let to = &mut out[(ch * h + y) * w..][..w];
            if across == 1 {
                to.copy_from_slice(&line);
            } else {
                to.iter_mut().zip(line.iter().step_by(across)).for_each(|(o, v)| *o = *v);
            }
        }
    }
    Map { c, h, w, v: out }
}

impl Norm {
    /// Each row of DIM numbers brought to mean 0 and spread 1, then scaled and shifted.
    fn over(&self, x: &[f32]) -> Vec<f32> {
        let mut out = x.to_vec();
        for row in out.chunks_exact_mut(DIM) {
            let mean = row.iter().sum::<f32>() / DIM as f32;
            let spread = (row.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / DIM as f32 + self.eps).sqrt();
            for ((v, a), b) in row.iter_mut().zip(&self.scale).zip(&self.shift) {
                *v = (*v - mean) / spread * a + b;
            }
        }
        out
    }
}

/// Every row of `x` through the matrix.
fn rows(d: &Dense, x: &[f32]) -> Vec<f32> {
    let n = x.len() / d.inputs;
    let mut out = vec![0f32; n * d.outputs()];
    speechcore::math::matmul_t(n, d.inputs, d.outputs(), x, d.inputs, &d.w, d.inputs, out.as_mut_ptr(), d.outputs());
    for row in out.chunks_exact_mut(d.outputs()) {
        row.iter_mut().zip(&d.b).for_each(|(v, b)| *v += b);
    }
    out
}

impl Block {
    fn run(&self, x: &mut [f32]) {
        let t = x.len() / DIM;
        let each = DIM / HEADS;
        let all = rows(&self.asked, &self.before.over(x));
        let mut mixed = vec![0f32; t * DIM];
        let mut near = vec![0f32; t * t];
        for h in 0..HEADS {
            let at = h * each;
            matmul_t_scores(t, each, &all[at..], &all[DIM + at..], &mut near);
            for row in near.chunks_exact_mut(t) {
                softmax(row);
            }
            matmul(t, t, each, &near, t, &all[2 * DIM + at..], 3 * DIM, mixed[at..].as_mut_ptr(), DIM);
        }
        x.iter_mut().zip(rows(&self.out, &mixed)).for_each(|(v, a)| *v += a);
        let mut wide = rows(&self.up, &self.between.over(x));
        swish(&mut wide);
        x.iter_mut().zip(rows(&self.down, &wide)).for_each(|(v, a)| *v += a);
    }
}

/// How much every step asks of every other one.
fn matmul_t_scores(t: usize, each: usize, asks: &[f32], keys: &[f32], out: &mut [f32]) {
    speechcore::math::matmul_t(t, each, t, asks, 3 * DIM, keys, 3 * DIM, out.as_mut_ptr(), t);
    let scale = 1.0 / (each as f32).sqrt();
    out.iter_mut().for_each(|v| *v *= scale);
}

/// Takes numbers off the front of a model file.
pub struct Reader<'a>(pub &'a [u8]);

impl<'a> Reader<'a> {
    pub fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let part = self.0.get(..n)?;
        self.0 = &self.0[n..];
        Some(part)
    }
    pub fn number(&mut self) -> Option<u32> {
        self.bytes(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn floats(&mut self, n: usize) -> Option<Vec<f32>> {
        Some(self.bytes(4 * n)?.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
    }
    fn four(&mut self) -> Option<[f32; 4]> {
        self.floats(4)?.try_into().ok()
    }
    /// A scale for each output, the weights as 8-bit numbers, and the shifts.
    fn dense(&mut self, outputs: usize, inputs: usize) -> Option<Dense> {
        let scale = self.floats(outputs)?;
        let w = self.bytes(outputs * inputs)?.chunks_exact(inputs).zip(&scale).flat_map(|(r, s)| r.iter().map(move |&v| v as i8 as f32 * s)).collect();
        Some(Dense { inputs, w, b: self.floats(outputs)? })
    }
    fn norm(&mut self, eps: f32) -> Option<Norm> {
        Some(Norm { scale: self.floats(DIM)?, shift: self.floats(DIM)?, eps })
    }
}

impl Net {
    /// The weights, layer after layer (see tools in `train/`).
    pub fn read(r: &mut Reader, classes: usize) -> Option<Net> {
        let stem = r.dense(16, 9)?;
        let mut layers = Vec::new();
        for (c, o, k, down, across, weigh) in LAYERS {
            let deep = r.dense(c, k * k)?;
            let first = r.four()?;
            let weigh = if weigh { Some((r.dense(c / 4, c)?, r.dense(c, c / 4)?)) } else { None };
            let wide = r.dense(o, c)?;
            layers.push(Layer { k, down, across, deep, first, weigh, wide, second: r.four()? });
        }
        let squeeze = [r.dense(60, 480 * 3)?, r.dense(DIM, 60)?];
        let mut blocks = Vec::new();
        for _ in 0..2 {
            blocks.push(Block { before: r.norm(1e-5)?, asked: r.dense(3 * DIM, DIM)?, out: r.dense(DIM, DIM)?, between: r.norm(1e-5)?, up: r.dense(2 * DIM, DIM)?, down: r.dense(DIM, 2 * DIM)? });
        }
        let last = r.norm(1e-6)?;
        let join = [r.dense(480, DIM)?, r.dense(60, 960 * 3)?, r.dense(DIM, 60)?];
        Some(Net { stem, layers, squeeze, blocks, last, join, head: r.dense(classes, DIM)? })
    }

    /// What the network makes of a picture (HEIGHT rows of `w`, a multiple of STEP; ink -1, paper 1): a row
    /// of DIM numbers for each step.
    pub fn look(&self, picture: &[f32], w: usize) -> Vec<f32> {
        let mut x = Map { c: 1, h: HEIGHT, w, v: picture.to_vec() };
        x = convolve(&x, &self.stem, 3, 2, 2, true);
        for l in &self.layers {
            x = convolve(&x, &l.deep, l.k, l.down, l.across, false);
            bend(&mut x.v, &l.first);
            let n = x.h * x.w;
            if let Some((a, b)) = &l.weigh {
                let mean: Vec<f32> = x.v.chunks_exact(n).map(|p| p.iter().sum::<f32>() / n as f32).collect();
                let mut few = a.columns(&mean, 1);
                few.iter_mut().for_each(|v| *v = v.max(0.0));
                for (part, g) in x.v.chunks_exact_mut(n).zip(b.columns(&few, 1)) {
                    let g = hard(g);
                    part.iter_mut().for_each(|v| *v *= g);
                }
            }
            x = Map { c: l.wide.outputs(), h: x.h, w: x.w, v: l.wide.columns(&x.v, n) };
            bend(&mut x.v, &l.second);
        }
        // Three rows and two columns into one.
        let t = x.w / 2;
        let mut h = vec![0f32; x.c * t];
        for (c, to) in h.chunks_exact_mut(t).enumerate() {
            for (i, o) in to.iter_mut().enumerate() {
                *o = (0..3).map(|y| (c * x.h + y) * x.w + 2 * i).map(|p| x.v[p] + x.v[p + 1]).sum::<f32>() / 6.0;
            }
        }
        let mut y = self.squeeze[0].columns(&beside(&h, t), t);
        swish(&mut y);
        y = self.squeeze[1].columns(&y, t);
        swish(&mut y);
        let mut steps = turned(&y, t);
        for b in &self.blocks {
            b.run(&mut steps);
        }
        let mut y = self.join[0].columns(&turned(&self.last.over(&steps), DIM), t);
        swish(&mut y);
        h.extend(y);
        let mut y = self.join[1].columns(&beside(&h, t), t);
        swish(&mut y);
        y = self.join[2].columns(&y, t);
        swish(&mut y);
        turned(&y, t)
    }

    /// The scores of every character for a few steps.
    pub fn scores(&self, steps: &[f32]) -> Vec<f32> {
        rows(&self.head, steps)
    }
    pub fn classes(&self) -> usize {
        self.head.outputs()
    }
}

pub const WIDTH: usize = DIM;

/// Rows and columns changed over; `w` numbers a row.
fn turned(x: &[f32], w: usize) -> Vec<f32> {
    let h = x.len() / w;
    let mut out = vec![0f32; x.len()];
    for (y, row) in x.chunks_exact(w).enumerate() {
        for (i, v) in row.iter().enumerate() {
            out[i * h + y] = *v;
        }
    }
    out
}

/// Each channel as three rows: the step before, the step itself and the one after (a kernel of three).
fn beside(x: &[f32], t: usize) -> Vec<f32> {
    let mut out = vec![0f32; 3 * x.len()];
    for (row, to) in x.chunks_exact(t).zip(out.chunks_exact_mut(3 * t)) {
        to[1..t].copy_from_slice(&row[..t - 1]);
        to[t..2 * t].copy_from_slice(row);
        to[2 * t..3 * t - 1].copy_from_slice(&row[1..]);
    }
    out
}
