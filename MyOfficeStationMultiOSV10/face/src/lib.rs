//! Finds faces and tells people apart. Two small networks run inside this program, on the
//! processor; no picture leaves the computer. Where they come from: models/README.md.
pub mod alive;
pub mod reader;

use image::{Rgb, RgbImage};
use std::cmp::Ordering;
use std::sync::Arc;
use tract_onnx::prelude::*;

type Net = Arc<TypedRunnableModel>;
/// The finder sees a square of this size.
const SEEN: u32 = 320;
/// The five points of a face in the picture that the second network expects.
const PLACES: [(f32, f32); 5] = [(38.2946, 51.6963), (73.5318, 51.5014), (56.0252, 71.7366), (41.5493, 92.3655), (70.7299, 92.2041)];
const CROP: u32 = 112;

pub struct Engine { find: Net, tell: Net }

/// Numbers that are alike for pictures of one person. Its length is 1.
pub type Print = Vec<f32>;

#[derive(Clone, Debug)]
pub struct Face {
    pub score: f32,
    /// Left, top, width, height in the picture's points.
    pub place: [f32; 4],
    /// The eyes, the nose, the corners of the mouth; from the left of the picture.
    pub points: [(f32, f32); 5],
}

/// What the reader needs of the networks.
pub trait Eyes: Send + Sync {
    fn faces(&self, p: &RgbImage) -> Result<Vec<Face>, String>;
    fn print(&self, p: &RgbImage, f: &Face) -> Result<Print, String>;
}
impl Eyes for Engine {
    fn faces(&self, p: &RgbImage) -> Result<Vec<Face>, String> { Engine::faces(self, p) }
    fn print(&self, p: &RgbImage, f: &Face) -> Result<Print, String> { Engine::print(self, p, f) }
}

impl Engine {
    pub fn new() -> Result<Engine, String> {
        let load = |b: &[u8], size: u32| -> TractResult<Net> {
            let s = size as usize;
            tract_onnx::onnx().with_ignore_value_info(true).with_ignore_output_shapes(true).model_for_read(&mut std::io::Cursor::new(b))?.with_input_fact(0, f32::fact([1, 3, s, s]).into())?.into_optimized()?.into_runnable()
        };
        let e = |e: TractError| format!("face network: {e:#}");
        Ok(Engine { find: load(include_bytes!("../models/yunet.onnx"), SEEN).map_err(e)?, tell: load(include_bytes!("../models/sface.onnx"), CROP).map_err(e)? })
    }

    /// Every face, the largest first.
    pub fn faces(&self, p: &RgbImage) -> Result<Vec<Face>, String> {
        let (w, h) = p.dimensions();
        if w < 16 || h < 16 { return Ok(vec![]) }
        let scale = SEEN as f32 / w.max(h) as f32;
        let small = image::imageops::thumbnail(p, ((w as f32 * scale) as u32).max(1), ((h as f32 * scale) as u32).max(1));
        // Blue first, as this network learned it.
        let input = tract_ndarray::Array4::from_shape_fn((1, 3, SEEN as usize, SEEN as usize), |(_, c, y, x)| if (x as u32) < small.width() && (y as u32) < small.height() { f32::from(small.get_pixel(x as u32, y as u32)[2 - c]) } else { 0.0 });
        let out = self.find.run(tvec!(input.into_tensor().into())).map_err(|e| format!("{e:#}"))?;
        let part = |i: usize| -> Result<Vec<f32>, String> { Ok(out[i].to_plain_array_view::<f32>().map_err(|e| e.to_string())?.iter().copied().collect()) };
        let mut found = vec![];
        for (i, step) in [8u32, 16, 32].into_iter().enumerate() {
            let (class, object, place, points) = (part(i)?, part(i + 3)?, part(i + 6)?, part(i + 9)?);
            let across = SEEN / step;
            for n in 0..(across * across) as usize {
                let score = (class[n].clamp(0.0, 1.0) * object[n].clamp(0.0, 1.0)).sqrt();
                if score < 0.75 { continue }
                let (col, row, s) = ((n as u32 % across) as f32, (n as u32 / across) as f32, step as f32);
                let b = &place[n * 4..n * 4 + 4];
                let (fw, fh) = (b[2].exp() * s, b[3].exp() * s);
                let (x, y) = ((col + b[0]) * s - fw / 2.0, (row + b[1]) * s - fh / 2.0);
                let k = &points[n * 10..n * 10 + 10];
                found.push(Face { score, place: [x / scale, y / scale, fw / scale, fh / scale], points: std::array::from_fn(|i| ((k[i * 2] + col) * s / scale, (k[i * 2 + 1] + row) * s / scale)) });
            }
        }
        found.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(Ordering::Equal));
        let mut kept: Vec<Face> = vec![];
        for f in found { if kept.iter().all(|k| overlap(&k.place, &f.place) < 0.3) { kept.push(f) } }
        kept.sort_by(|a, b| (b.place[2] * b.place[3]).partial_cmp(&(a.place[2] * a.place[3])).unwrap_or(Ordering::Equal));
        Ok(kept)
    }

    pub fn print(&self, p: &RgbImage, f: &Face) -> Result<Print, String> {
        let crop = straight(p, &f.points);
        let input = tract_ndarray::Array4::from_shape_fn((1, 3, CROP as usize, CROP as usize), |(_, c, y, x)| f32::from(crop.get_pixel(x as u32, y as u32)[c]));
        let out = self.tell.run(tvec!(input.into_tensor().into())).map_err(|e| format!("{e:#}"))?;
        Ok(unit(out[0].to_plain_array_view::<f32>().map_err(|e| e.to_string())?.iter().copied().collect()))
    }
}

/// How alike two prints are: 1 the same picture, about 0 strangers.
pub fn alike(a: &[f32], b: &[f32]) -> f32 { if a.len() == b.len() { a.iter().zip(b).map(|(x, y)| x * y).sum() } else { 0.0 } }

/// One print out of several of the same person.
pub fn together(all: &[Print]) -> Print {
    let mut sum = vec![0.0; all.first().map_or(0, Vec::len)];
    for p in all { for (s, v) in sum.iter_mut().zip(p) { *s += v } }
    unit(sum)
}
fn unit(mut v: Vec<f32>) -> Vec<f32> {
    let n = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
    for x in &mut v { *x /= n }
    v
}
fn overlap(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let (w, h) = ((a[0] + a[2]).min(b[0] + b[2]) - a[0].max(b[0]), (a[1] + a[3]).min(b[1] + b[3]) - a[1].max(b[1]));
    if w <= 0.0 || h <= 0.0 { return 0.0 }
    w * h / (a[2] * a[3] + b[2] * b[3] - w * h)
}

/// The face turned upright and brought to the usual size, so that its five points lie at `PLACES`.
fn straight(p: &RgbImage, points: &[(f32, f32); 5]) -> RgbImage {
    let mean = |v: &[(f32, f32); 5]| (v.iter().map(|p| p.0).sum::<f32>() / 5.0, v.iter().map(|p| p.1).sum::<f32>() / 5.0);
    // From the crop to the picture: turned, scaled, moved; the best such change in least squares.
    let (from, to) = (mean(&PLACES), mean(points));
    let (mut a, mut b, mut size) = (0.0, 0.0, 0.0);
    for (q, r) in PLACES.iter().zip(points) {
        let (x, y, u, v) = (q.0 - from.0, q.1 - from.1, r.0 - to.0, r.1 - to.1);
        a += x * u + y * v;
        b += x * v - y * u;
        size += x * x + y * y;
    }
    let (a, b) = (a / size, b / size);
    RgbImage::from_fn(CROP, CROP, |x, y| {
        let (dx, dy) = (x as f32 - from.0, y as f32 - from.1);
        sample(p, to.0 + a * dx - b * dy, to.1 + b * dx + a * dy)
    })
}
fn sample(p: &RgbImage, x: f32, y: f32) -> Rgb<u8> {
    let (w, h) = (p.width() as i64, p.height() as i64);
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = (x - x0, y - y0);
    let at = |dx: i64, dy: i64| { let (x, y) = (x0 as i64 + dx, y0 as i64 + dy); if x < 0 || y < 0 || x >= w || y >= h { [0u8; 3] } else { p.get_pixel(x as u32, y as u32).0 } };
    let (a, b, c, d) = (at(0, 0), at(1, 0), at(0, 1), at(1, 1));
    Rgb(std::array::from_fn(|i| ((f32::from(a[i]) * (1.0 - fx) + f32::from(b[i]) * fx) * (1.0 - fy) + (f32::from(c[i]) * (1.0 - fx) + f32::from(d[i]) * fx) * fy).round() as u8))
}
