//! The speech model: reading its file, and the network itself (an audio encoder and a text decoder;
//! the weights are openly published under the MIT licence).
//!
//! The file holds the sizes, the mel filter bank, the vocabulary and the weights (plain, half precision
//! or packed in blocks of 5 or 8 bits). Weights are kept as 8-bit numbers, so the memory needed is a
//! little more than the size of an 8-bit file.

use crate::math::{self, matmul, matmul_t, softmax, Norm, Shared, Weights, BLOCK};
use std::collections::HashMap;

pub const RATE: usize = 16_000;
const FFT: usize = 400;
const HOP: usize = 160;
/// Frames of the encoder for half a minute of sound, the most the model takes at once.
const FULL: usize = 1500;

#[derive(Clone, Copy, Debug, Default)]
pub struct Sizes {
    pub vocab: usize,
    pub audio_ctx: usize,
    pub audio_state: usize,
    pub audio_head: usize,
    pub audio_layer: usize,
    pub text_ctx: usize,
    pub text_state: usize,
    pub text_head: usize,
    pub text_layer: usize,
    pub mels: usize,
}

#[derive(Default)]
struct Linear {
    w: Weights,
    bias: Option<Vec<f32>>,
}

impl Linear {
    fn run(&self, x: &[f32], n: usize, out: &mut Vec<f32>) {
        self.w.apply(x, n, self.bias.as_deref(), out);
    }
}

#[derive(Default)]
struct Attention {
    norm: Norm,
    query: Linear,
    key: Linear,
    value: Linear,
    out: Linear,
}

#[derive(Default)]
struct Block {
    own: Attention,
    cross: Option<Attention>,
    norm: Norm,
    up: Linear,
    down: Linear,
}

/// A convolution over time, 3 frames wide.
#[derive(Default)]
struct Conv {
    /// out × (channels · 3)
    w: Vec<f32>,
    bias: Vec<f32>,
    channels: usize,
}

pub struct Model {
    pub sizes: Sizes,
    /// Mel filter bank: mels × (FFT / 2 + 1).
    filters: Vec<f32>,
    /// Bytes of each word piece.
    pub pieces: Vec<Vec<u8>>,
    conv1: Conv,
    conv2: Conv,
    audio_pos: Vec<f32>,
    encoder: Vec<Block>,
    encoder_norm: Norm,
    words: Weights,
    text_pos: Vec<f32>,
    decoder: Vec<Block>,
    decoder_norm: Norm,
}

// ---------------------------------------------------------------- the file

struct Input<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Input<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self.at.checked_add(n).filter(|&e| e <= self.data.len()).ok_or("the speech model file is cut short")?;
        let s = &self.data[self.at..end];
        self.at = end;
        Ok(s)
    }
    fn int(&mut self) -> Result<usize, String> {
        let v = i32::from_le_bytes(self.take(4)?.try_into().unwrap());
        usize::try_from(v).map_err(|_| "the speech model file is damaged".into())
    }
    fn floats(&mut self, n: usize) -> Result<Vec<f32>, String> {
        Ok(self.take(n * 4)?.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect())
    }
}

fn half(b: &[u8]) -> f32 {
    let h = u16::from_le_bytes([b[0], b[1]]) as u32;
    let (sign, e, m) = ((h & 0x8000) << 16, (h >> 10) & 31, h & 0x3FF);
    match e {
        0 => {
            let v = m as f32 * 2f32.powi(-24);
            if sign != 0 { -v } else { v }
        }
        31 => f32::from_bits(sign | 0x7F80_0000 | (m << 13)),
        _ => f32::from_bits(sign | ((e + 112) << 23) | (m << 13)),
    }
}

/// Bytes of 32 numbers of a storage type, or `None` for a type not known.
fn block_bytes(kind: usize) -> Option<usize> {
    Some(match kind {
        0 => 128,
        1 => 64,
        2 => 18,
        3 => 20,
        6 => 22,
        7 => 24,
        8 => 34,
        _ => return None,
    })
}

/// Unpacks up to 32 numbers (types 0 and 1 may hold fewer).
fn unpack(kind: usize, b: &[u8], out: &mut [f32]) {
    let nibbles = |qs: &[u8], qh: Option<&[u8]>, out: &mut [f32], f: &dyn Fn(i32) -> f32| {
        let high = qh.map_or(0, |h| u32::from_le_bytes(h.try_into().unwrap()));
        for j in 0..16 {
            let bit = |k: usize| (((high >> k) & 1) << 4) as i32;
            out[j] = f((qs[j] & 15) as i32 | bit(j));
            out[j + 16] = f((qs[j] >> 4) as i32 | bit(j + 16));
        }
    };
    match kind {
        0 => out.iter_mut().zip(b.chunks_exact(4)).for_each(|(o, b)| *o = f32::from_le_bytes(b.try_into().unwrap())),
        1 => out.iter_mut().zip(b.chunks_exact(2)).for_each(|(o, b)| *o = half(b)),
        2 => {
            let d = half(b);
            nibbles(&b[2..18], None, out, &|q| (q - 8) as f32 * d);
        }
        3 => {
            let (d, m) = (half(b), half(&b[2..]));
            nibbles(&b[4..20], None, out, &|q| q as f32 * d + m);
        }
        6 => {
            let d = half(b);
            nibbles(&b[6..22], Some(&b[2..6]), out, &|q| (q - 16) as f32 * d);
        }
        7 => {
            let (d, m) = (half(b), half(&b[2..]));
            nibbles(&b[8..24], Some(&b[4..8]), out, &|q| q as f32 * d + m);
        }
        _ => {
            let d = half(b);
            out.iter_mut().zip(&b[2..]).for_each(|(o, q)| *o = *q as i8 as f32 * d);
        }
    }
}

struct Tensor<'a> {
    kind: usize,
    /// Fastest changing first.
    dims: Vec<usize>,
    data: &'a [u8],
}

impl Tensor<'_> {
    fn plain(&self) -> Vec<f32> {
        let n: usize = self.dims.iter().product();
        let mut out = vec![0f32; n];
        self.blocks(|k, v| out[k..k + v.len()].copy_from_slice(v));
        out
    }
    /// Hands over the numbers block by block, each block within one row.
    fn blocks(&self, mut f: impl FnMut(usize, &[f32])) {
        let cols = self.dims[0];
        let total: usize = self.dims.iter().product();
        let size = block_bytes(self.kind).unwrap_or(0);
        let mut buf = [0f32; BLOCK];
        let (mut at, mut k) = (0, 0);
        while k < total {
            let n = BLOCK.min(cols - k % cols);
            // Only plain and half-precision rows may end inside a block.
            let bytes = size * n / BLOCK;
            let bytes = if n < BLOCK && self.kind > 1 { size } else { bytes };
            unpack(self.kind, &self.data[at..at + bytes], &mut buf);
            f(k, &buf[..n]);
            at += bytes;
            k += n;
        }
    }
    fn weights(&self) -> Weights {
        let mut w = Weights::new(self.dims[1..].iter().product(), self.dims[0]);
        self.blocks(|_, v| w.push_block(v));
        w
    }
}

struct Tensors<'a>(HashMap<String, Tensor<'a>>);

impl Tensors<'_> {
    fn get(&self, name: &str, dims: &[usize]) -> Result<&Tensor<'_>, String> {
        let t = self.0.get(name).ok_or_else(|| format!("the speech model file lacks {name}"))?;
        let have: Vec<usize> = t.dims.iter().copied().filter(|&d| d != 1).collect();
        let want: Vec<usize> = dims.iter().copied().filter(|&d| d != 1).collect();
        if have != want {
            return Err(format!("the speech model file has another shape for {name}"));
        }
        Ok(t)
    }
    fn plain(&self, name: &str, dims: &[usize]) -> Result<Vec<f32>, String> {
        Ok(self.get(name, dims)?.plain())
    }
    fn linear(&self, name: &str, from: usize, to: usize, bias: bool) -> Result<Linear, String> {
        Ok(Linear { w: self.get(&format!("{name}.weight"), &[from, to])?.weights(), bias: bias.then(|| self.plain(&format!("{name}.bias"), &[to])).transpose()? })
    }
    fn norm(&self, name: &str, d: usize) -> Result<Norm, String> {
        Ok(Norm { gain: self.plain(&format!("{name}.weight"), &[d])?, offset: self.plain(&format!("{name}.bias"), &[d])? })
    }
    fn attention(&self, name: &str, d: usize) -> Result<Attention, String> {
        Ok(Attention {
            norm: self.norm(&format!("{name}_ln"), d)?,
            query: self.linear(&format!("{name}.query"), d, d, true)?,
            key: self.linear(&format!("{name}.key"), d, d, false)?,
            value: self.linear(&format!("{name}.value"), d, d, true)?,
            out: self.linear(&format!("{name}.out"), d, d, true)?,
        })
    }
    fn block(&self, name: &str, d: usize, cross: bool) -> Result<Block, String> {
        Ok(Block {
            own: self.attention(&format!("{name}.attn"), d)?,
            cross: cross.then(|| self.attention(&format!("{name}.cross_attn"), d)).transpose()?,
            norm: self.norm(&format!("{name}.mlp_ln"), d)?,
            up: self.linear(&format!("{name}.mlp.0"), d, 4 * d, true)?,
            down: self.linear(&format!("{name}.mlp.2"), 4 * d, d, true)?,
        })
    }
    fn conv(&self, name: &str, from: usize, to: usize) -> Result<Conv, String> {
        Ok(Conv { w: self.plain(&format!("{name}.weight"), &[3, from, to])?, bias: self.plain(&format!("{name}.bias"), &[to])?, channels: from })
    }
}

impl Model {
    pub fn read(data: &[u8]) -> Result<Model, String> {
        let mut f = Input { data, at: 0 };
        if f.take(4)? != b"lmgg" {
            return Err("this is not a speech model file".into());
        }
        let mut h = [0usize; 11];
        for v in h.iter_mut() {
            *v = f.int()?;
        }
        let s = Sizes {
            vocab: h[0],
            audio_ctx: h[1],
            audio_state: h[2],
            audio_head: h[3],
            audio_layer: h[4],
            text_ctx: h[5],
            text_state: h[6],
            text_head: h[7],
            text_layer: h[8],
            mels: h[9],
        };
        let sane = s.audio_ctx == FULL && (1..=2048).contains(&s.audio_state) && (1..=2048).contains(&s.text_state) && s.audio_layer <= 64 && s.text_layer <= 64 && (1..=2048).contains(&s.text_ctx) && (50_000..60_000).contains(&s.vocab) && (1..=256).contains(&s.mels) && s.audio_head > 0 && s.text_head > 0;
        if !sane || s.audio_state % s.audio_head != 0 || s.text_state % s.text_head != 0 {
            return Err("the speech model file is of a kind this program does not know".into());
        }
        let (fm, ff) = (f.int()?, f.int()?);
        if fm != s.mels || ff != FFT / 2 + 1 {
            return Err("the speech model file has another filter bank".into());
        }
        let filters = f.floats(fm * ff)?;
        let n = f.int()?;
        let mut pieces = Vec::with_capacity(n.min(60_000));
        for _ in 0..n {
            let len = f.int()?;
            pieces.push(f.take(len)?.to_vec());
        }
        let mut map = HashMap::new();
        while f.at < data.len() {
            let (nd, nl, kind) = (f.int()?, f.int()?, f.int()?);
            if nd == 0 || nd > 4 || nl > 256 {
                return Err("the speech model file is damaged".into());
            }
            let dims = (0..nd).map(|_| f.int()).collect::<Result<Vec<_>, _>>()?;
            let name = String::from_utf8_lossy(f.take(nl)?).into_owned();
            let block = block_bytes(kind).ok_or("the speech model file uses numbers of an unknown kind")?;
            let count = dims.iter().try_fold(1usize, |a, &b| a.checked_mul(b)).ok_or("the speech model file is damaged")?;
            if kind > 1 && dims[0] % BLOCK != 0 {
                return Err("the speech model file is damaged".into());
            }
            let t = Tensor { kind, dims, data: f.take(count * block / BLOCK)? };
            map.insert(name, t);
        }
        let t = Tensors(map);
        let (a, d) = (s.audio_state, s.text_state);
        Ok(Model {
            sizes: s,
            filters,
            pieces,
            conv1: t.conv("encoder.conv1", s.mels, a)?,
            conv2: t.conv("encoder.conv2", a, a)?,
            audio_pos: t.plain("encoder.positional_embedding", &[a, s.audio_ctx])?,
            encoder: (0..s.audio_layer).map(|i| t.block(&format!("encoder.blocks.{i}"), a, false)).collect::<Result<_, _>>()?,
            encoder_norm: t.norm("encoder.ln_post", a)?,
            words: t.get("decoder.token_embedding.weight", &[d, s.vocab])?.weights(),
            text_pos: t.plain("decoder.positional_embedding", &[d, s.text_ctx])?,
            decoder: (0..s.text_layer).map(|i| t.block(&format!("decoder.blocks.{i}"), d, true)).collect::<Result<_, _>>()?,
            decoder_norm: t.norm("decoder.ln", d)?,
        })
    }

    // ------------------------------------------------------------ sound to features

    /// Log-mel spectrogram of `sound` followed by silence up to `frames` frames: frames × mels.
    fn mel(&self, sound: &[f32], frames: usize) -> Vec<f32> {
        let bins = FFT / 2 + 1;
        let mels = self.sizes.mels;
        // The Fourier transform as a matrix product: windowed cosines and sines.
        let mut wave = vec![0f32; FFT * bins * 2];
        for k in 0..FFT {
            let win = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * k as f64 / FFT as f64).cos();
            for b in 0..bins {
                let a = 2.0 * std::f64::consts::PI * ((k * b) % FFT) as f64 / FFT as f64;
                wave[k * bins * 2 + b] = (win * a.cos()) as f32;
                wave[k * bins * 2 + bins + b] = (win * a.sin()) as f32;
            }
        }
        let at = |i: isize| -> f32 {
            let i = if i < 0 { (-i) as usize } else { i as usize };
            sound.get(i).copied().unwrap_or(0.0)
        };
        let mut out = vec![0f32; frames * mels];
        let dst = Shared(out.as_mut_ptr());
        const PART: usize = 100;
        math::each(frames.div_ceil(PART), |p| {
            let (from, to) = (p * PART, ((p + 1) * PART).min(frames));
            let n = to - from;
            let mut x = vec![0f32; n * FFT];
            for (j, row) in x.chunks_mut(FFT).enumerate() {
                let start = ((from + j) * HOP) as isize - (FFT / 2) as isize;
                row.iter_mut().enumerate().for_each(|(k, v)| *v = at(start + k as isize));
            }
            let mut spec = vec![0f32; n * bins * 2];
            matmul(n, FFT, bins * 2, &x, FFT, &wave, bins * 2, spec.as_mut_ptr(), bins * 2);
            let mut power = vec![0f32; n * bins];
            for (p, s) in power.chunks_mut(bins).zip(spec.chunks(bins * 2)) {
                for b in 0..bins {
                    p[b] = s[b] * s[b] + s[bins + b] * s[bins + b];
                }
            }
            matmul_t(n, bins, mels, &power, bins, &self.filters, bins, dst.at(from * mels), mels);
        });
        let mut top = f32::MIN;
        for v in out.iter_mut() {
            *v = v.max(1e-10).log10();
            top = top.max(*v);
        }
        for v in out.iter_mut() {
            *v = (v.max(top - 8.0) + 4.0) / 4.0;
        }
        out
    }

    /// The encoder's view of `sound` (16 kHz, at most half a minute).
    pub fn encode(&self, sound: &[f32]) -> Encoded {
        let d = self.sizes.audio_state;
        let sound = &sound[..sound.len().min(RATE * 30)];
        // Silence after the sound: the model was made for half a minute, yet shorter input is far
        // quicker and reads as well with a good margin.
        let need = sound.len().div_ceil(HOP * 2) + 100;
        let ctx = need.max(400).next_multiple_of(50).min(FULL);
        let mel = self.mel(sound, ctx * 2);
        let x = conv(&self.conv1, &mel, ctx * 2, 1);
        let mut x = conv(&self.conv2, &x, ctx * 2, 2);
        for (v, p) in x.iter_mut().zip(&self.audio_pos) {
            *v += p;
        }
        for b in &self.encoder {
            let mut y = Vec::new();
            b.own.norm.apply(&x, &mut y);
            let (mut q, mut k, mut v, mut o) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
            b.own.query.run(&y, ctx, &mut q);
            b.own.key.run(&y, ctx, &mut k);
            b.own.value.run(&y, ctx, &mut v);
            attend(&q, &k, &v, ctx, ctx, d, self.sizes.audio_head, None, &mut o);
            b.own.out.run(&o, ctx, &mut y);
            add(&mut x, &y);
            feed(b, &mut x, ctx);
        }
        let mut y = Vec::new();
        self.encoder_norm.apply(&x, &mut y);
        let cross = self
            .decoder
            .iter()
            .filter_map(|b| b.cross.as_ref())
            .map(|c| {
                let (mut k, mut v) = (Vec::new(), Vec::new());
                c.key.run(&y, ctx, &mut k);
                c.value.run(&y, ctx, &mut v);
                (k, v)
            })
            .collect();
        Encoded { ctx, cross }
    }

    // ------------------------------------------------------------ features to text

    /// Scores of every word piece after `tokens`, which follow those already in `past`.
    pub fn decode(&self, enc: &Encoded, past: &mut Past, tokens: &[u32]) -> Vec<f32> {
        let d = self.sizes.text_state;
        let n = tokens.len();
        let start = past.len;
        let mut x = vec![0f32; n * d];
        for (i, (&t, row)) in tokens.iter().zip(x.chunks_mut(d)).enumerate() {
            self.words.row(t as usize, row);
            row.iter_mut().zip(&self.text_pos[(start + i) * d..]).for_each(|(v, p)| *v += p);
        }
        past.layers.resize_with(self.decoder.len(), Default::default);
        let heads = self.sizes.text_head;
        for (l, b) in self.decoder.iter().enumerate() {
            let (mut y, mut q, mut k, mut v, mut o) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
            b.own.norm.apply(&x, &mut y);
            b.own.query.run(&y, n, &mut q);
            b.own.key.run(&y, n, &mut k);
            b.own.value.run(&y, n, &mut v);
            let kept = &mut past.layers[l];
            kept.0.extend_from_slice(&k);
            kept.1.extend_from_slice(&v);
            attend(&q, &kept.0, &kept.1, n, start + n, d, heads, Some(start), &mut o);
            b.own.out.run(&o, n, &mut y);
            add(&mut x, &y);
            if let Some(c) = &b.cross {
                c.norm.apply(&x, &mut y);
                c.query.run(&y, n, &mut q);
                let (k, v) = &enc.cross[l];
                attend(&q, k, v, n, enc.ctx, d, heads, None, &mut o);
                c.out.run(&o, n, &mut y);
                add(&mut x, &y);
            }
            feed(b, &mut x, n);
        }
        past.len += n;
        let mut last = Vec::new();
        self.decoder_norm.apply(&x[(n - 1) * d..], &mut last);
        let mut scores = Vec::new();
        self.words.apply(&last, 1, None, &mut scores);
        scores
    }
}

/// Sound as the decoder sees it: keys and values for each of its layers.
pub struct Encoded {
    ctx: usize,
    cross: Vec<(Vec<f32>, Vec<f32>)>,
}

/// What the decoder keeps of the text so far.
#[derive(Default, Clone)]
pub struct Past {
    pub len: usize,
    layers: Vec<(Vec<f32>, Vec<f32>)>,
}

fn add(x: &mut [f32], y: &[f32]) {
    x.iter_mut().zip(y).for_each(|(a, b)| *a += b);
}

/// The two layers after the attention.
fn feed(b: &Block, x: &mut [f32], n: usize) {
    let (mut y, mut z) = (Vec::new(), Vec::new());
    b.norm.apply(x, &mut y);
    b.up.run(&y, n, &mut z);
    math::gelu(&mut z, b.up.w.rows);
    b.down.run(&z, n, &mut y);
    add(x, &y);
}

/// Attention of `n` queries over `m` keys. With `causal` (the number of earlier positions) a query
/// sees only the keys up to its own place.
#[allow(clippy::too_many_arguments)]
fn attend(q: &[f32], k: &[f32], v: &[f32], n: usize, m: usize, d: usize, heads: usize, causal: Option<usize>, out: &mut Vec<f32>) {
    out.clear();
    out.resize(n * d, 0.0);
    let w = d / heads;
    let scale = 1.0 / (w as f32).sqrt();
    let dst = Shared(out.as_mut_ptr());
    math::each(heads, |h| {
        let mut s = vec![0f32; n * m];
        matmul_t(n, w, m, &q[h * w..], d, &k[h * w..], d, s.as_mut_ptr(), m);
        for (i, row) in s.chunks_mut(m).enumerate() {
            row.iter_mut().for_each(|x| *x *= scale);
            if let Some(before) = causal {
                row[(before + i + 1).min(m)..].fill(-1e9);
            }
            softmax(row);
        }
        matmul(n, m, w, &s, m, &v[h * w..], d, dst.at(h * w), d);
    });
}

/// Convolution over `n` frames (n × channels), stepping `step` frames; then GELU.
fn conv(c: &Conv, x: &[f32], n: usize, step: usize) -> Vec<f32> {
    let (ch, out) = (c.channels, c.bias.len());
    let frames = n / step;
    // Each output frame looks at three input frames: gather them channel by channel, as the weights lie.
    let mut near = vec![0f32; frames * ch * 3];
    math::each_row(&mut near, ch * 3, |i, row| {
        let mid = i * step;
        for k in 0..3 {
            let Some(f) = (mid + k).checked_sub(1).filter(|&f| f < n) else { continue };
            for (j, v) in x[f * ch..(f + 1) * ch].iter().enumerate() {
                row[j * 3 + k] = *v;
            }
        }
    });
    let mut y = vec![0f32; frames * out];
    let dst = Shared(y.as_mut_ptr());
    const PART: usize = 64;
    math::each(frames.div_ceil(PART), |p| {
        let (from, to) = (p * PART, ((p + 1) * PART).min(frames));
        matmul_t(to - from, ch * 3, out, &near[from * ch * 3..], ch * 3, &c.w, ch * 3, dst.at(from * out), out);
    });
    for row in y.chunks_mut(out) {
        row.iter_mut().zip(&c.bias).for_each(|(v, b)| *v += b);
    }
    math::gelu(&mut y, out);
    y
}
