//! Draws the program icon.
//!
//! A thick, glossy tile: a darker side below gives it depth, the face is lit from the upper
//! left, a bevel runs round its edge and a soft highlight lies across the top. On it is one
//! plain white sign, a megaphone with two sound waves, standing upright: news being told.
//! Everything is drawn at four times the size and scaled down; the edge stays transparent.

use std::f32::consts::PI;
use std::fs;
use std::path::Path;
use tiny_skia::{FillRule, LineCap, Mask, Paint, Path as Shape, PathBuilder, Pixmap, Rect, Stroke, Transform};

const SIZE: u32 = 512;
const SCALE: u32 = 4;
const FULL: usize = (SIZE * SCALE) as usize;
/// The tile's face: left, top, right, bottom; its corners, and how far its side shows below.
const FACE: [f32; 4] = [40.0, 32.0, 472.0, 456.0];
const RADIUS: f32 = 104.0;
const DEPTH: i32 = 26;

type Rgb = [f32; 3];

/// How much of each pixel a shape covers, 0 to 1.
#[derive(Clone)]
struct Cover(Vec<f32>);

impl Cover {
  fn of(shapes: &[(Shape, Option<f32>)]) -> Self {
    let mut mask = Mask::new(FULL as u32, FULL as u32).expect("a canvas");
    let big = Transform::from_scale(SCALE as f32, SCALE as f32);
    let mut lines = Pixmap::new(FULL as u32, FULL as u32).expect("a canvas");
    for (shape, width) in shapes {
      match width {
        None => mask.fill_path(shape, FillRule::Winding, true, big),
        Some(width) => lines.stroke_path(shape, &Paint { anti_alias: true, ..Paint::default() }, &Stroke { width: *width, line_cap: LineCap::Round, ..Stroke::default() }, big, None),
      }
    }
    Self(mask.data().iter().zip(lines.pixels()).map(|(filled, line)| (*filled).max(line.alpha()) as f32 / 255.0).collect())
  }

  fn at(&self, x: i32, y: i32) -> f32 {
    let inside = |n: i32| (0..FULL as i32).contains(&n);
    if inside(x) && inside(y) { self.0[y as usize * FULL + x as usize] } else { 0.0 }
  }

  /// Moved by (dx, dy) of the 512-pixel drawing.
  fn moved(&self, dx: i32, dy: i32) -> Self {
    let (dx, dy) = (dx * SCALE as i32, dy * SCALE as i32);
    Self((0..FULL * FULL).map(|n| self.at((n % FULL) as i32 - dx, (n / FULL) as i32 - dy)).collect())
  }

  fn with(&self, other: &Self, join: impl Fn(f32, f32) -> f32) -> Self {
    Self(self.0.iter().zip(&other.0).map(|(a, b)| join(*a, *b)).collect())
  }

  fn times(&self, other: &Self) -> Self {
    self.with(other, |a, b| a * b)
  }

  /// Three box blurs are close to a Gaussian one of the given radius.
  fn blurred(&self, radius: f32) -> Self {
    let reach = (radius * SCALE as f32).round().max(1.0) as usize;
    let mut now = self.0.clone();
    for _ in 0..3 {
      for turned in [false, true] {
        let place = |line: usize, n: usize| if turned { n * FULL + line } else { line * FULL + n };
        let before = now.clone();
        for line in 0..FULL {
          let value = |n: isize| if (0..FULL as isize).contains(&n) { before[place(line, n as usize)] } else { 0.0 };
          let mut sum: f32 = (0..reach as isize).map(value).sum();
          for n in 0..FULL {
            sum += value((n + reach) as isize);
            now[place(line, n)] = sum / (2 * reach + 1) as f32;
            sum -= value(n as isize - reach as isize);
          }
        }
      }
    }
    Self(now)
  }
}

fn rounded(left: f32, top: f32, right: f32, bottom: f32, radius: f32) -> (Shape, Option<f32>) {
  // The distance of a curve's handles that makes a quarter of a circle.
  let k = radius * 0.447_715_3;
  let mut path = PathBuilder::new();
  path.move_to(left + radius, top);
  path.line_to(right - radius, top);
  path.cubic_to(right - k, top, right, top + k, right, top + radius);
  path.line_to(right, bottom - radius);
  path.cubic_to(right, bottom - k, right - k, bottom, right - radius, bottom);
  path.line_to(left + radius, bottom);
  path.cubic_to(left + k, bottom, left, bottom - k, left, bottom - radius);
  path.line_to(left, top + radius);
  path.cubic_to(left, top + k, left + k, top, left + radius, top);
  path.close();
  (path.finish().expect("a shape"), None)
}

fn arc(cx: f32, cy: f32, radius: f32, half: f32, width: f32) -> (Shape, Option<f32>) {
  let mut path = PathBuilder::new();
  for step in 0..=40 {
    let angle = (half * (step as f32 / 20.0 - 1.0)) * PI / 180.0;
    let (x, y) = (cx + angle.cos() * radius, cy + angle.sin() * radius);
    if step == 0 { path.move_to(x, y) } else { path.line_to(x, y) }
  }
  (path.finish().expect("a shape"), Some(width))
}

/// The sign as one shape: horn, grip and two waves.
fn megaphone() -> Cover {
  let mut horn = PathBuilder::new();
  horn.move_to(163.0, 196.0);
  horn.line_to(279.0, 136.0);
  horn.line_to(279.0, 348.0);
  horn.line_to(163.0, 288.0);
  horn.close();
  Cover::of(&[
    rounded(109.0, 196.0, 193.0, 288.0, 30.0),
    (horn.finish().expect("a shape"), None),
    rounded(263.0, 122.0, 299.0, 362.0, 18.0),
    rounded(153.0, 246.0, 201.0, 368.0, 24.0),
    arc(291.0, 242.0, 49.0, 38.0, 26.0),
    arc(291.0, 242.0, 99.0, 38.0, 26.0),
  ])
}

/// A colour that changes along a direction, from stops at 0 to 1.
fn gradient(stops: &[(f32, Rgb)], degrees: f32) -> impl Fn(usize) -> Rgb + '_ {
  let (dx, dy) = ((degrees * PI / 180.0).cos(), (degrees * PI / 180.0).sin());
  move |n| {
    let (x, y) = ((n % FULL) as f32 / FULL as f32 - 0.5, (n / FULL) as f32 / FULL as f32 - 0.5);
    let t = ((x * dx + y * dy) / (dx.abs() + dy.abs()) + 0.5).clamp(0.0, 1.0);
    let pair = stops.windows(2).find(|pair| t <= pair[1].0).unwrap_or(&stops[stops.len() - 2..]);
    let k = ((t - pair[0].0) / (pair[1].0 - pair[0].0)).clamp(0.0, 1.0);
    std::array::from_fn(|c| pair[0].1[c] + (pair[1].1[c] - pair[0].1[c]) * k)
  }
}

/// The picture: colours multiplied by how opaque they are.
struct Canvas(Vec<[f32; 4]>);

impl Canvas {
  fn paint(&mut self, cover: &Cover, strength: f32, color: impl Fn(usize) -> Rgb) {
    for (n, (under, part)) in self.0.iter_mut().zip(&cover.0).enumerate() {
      let alpha = part * strength;
      if alpha > 0.0 {
        let over = color(n);
        for c in 0..3 {
          under[c] = over[c] * alpha + under[c] * (1.0 - alpha);
        }
        under[3] = alpha + under[3] * (1.0 - alpha);
      }
    }
  }

  /// The picture at another size, each pixel the mean of what it covers, as plain RGBA.
  fn scaled(&self, size: usize) -> Vec<u8> {
    let step = FULL as f32 / size as f32;
    let mut out = Vec::with_capacity(size * size * 4);
    for y in 0..size {
      for x in 0..size {
        let span = |n: usize| (n as f32 * step).round() as usize..(((n + 1) as f32 * step).round() as usize).min(FULL);
        let mut sum = [0.0f32; 4];
        for row in span(y) {
          for pixel in &self.0[row * FULL + span(x).start..row * FULL + span(x).end] {
            for c in 0..4 {
              sum[c] += pixel[c];
            }
          }
        }
        let count = (span(x).len() * span(y).len()) as f32;
        let alpha = sum[3] / count;
        for part in &sum[..3] {
          out.push(if alpha > 0.0 { (part / count / alpha).round().clamp(0.0, 255.0) as u8 } else { 0 });
        }
        out.push((alpha * 255.0).round() as u8);
      }
    }
    out
  }
}

fn picture() -> Canvas {
  let [left, top, right, bottom] = FACE;
  let face = Cover::of(&[rounded(left, top, right, bottom, RADIUS)]);
  let mut canvas = Canvas(vec![[0.0; 4]; FULL * FULL]);

  // The side is the face drawn again and again on its way down.
  let side = (1..=DEPTH / 2).fold(face.clone(), |side, step| side.with(&face.moved(0, step * 2), f32::max));
  canvas.paint(&side, 1.0, gradient(&[(0.0, [176.0, 58.0, 22.0]), (0.8, [164.0, 44.0, 24.0]), (1.0, [96.0, 18.0, 22.0])], 90.0));
  // The face, lit from the upper left.
  canvas.paint(&face, 1.0, gradient(&[(0.0, [255.0, 206.0, 92.0]), (0.45, [255.0, 134.0, 44.0]), (1.0, [226.0, 58.0, 52.0])], 62.0));
  // The bevel: a light rim at the upper left, a dark one at the lower right.
  let rim = |dx: i32, dy: i32, soft: f32| face.with(&face.moved(dx, dy), |here, moved| (here - moved).max(0.0)).blurred(soft).times(&face);
  canvas.paint(&rim(9, 11, 3.0), 0.85, |_| [255.0, 255.0, 240.0]);
  canvas.paint(&rim(-9, -12, 4.0), 0.75, |_| [120.0, 12.0, 24.0]);
  // Gloss: a curved highlight that fades towards the middle.
  let oval = PathBuilder::from_oval(Rect::from_ltrb(-60.0, -190.0, 500.0, 222.0).expect("a rectangle")).expect("a shape");
  let gloss = Cover::of(&[(oval, None)]).blurred(1.0).times(&Cover::of(&[rounded(left + 14.0, top + 12.0, right - 14.0, bottom - 14.0, RADIUS - 14.0)]));
  let fading = Cover(gloss.0.iter().enumerate().map(|(n, part)| part * (150.0 / 255.0 - (n / FULL) as f32 / FULL as f32).max(0.0)).collect());
  canvas.paint(&fading, 1.0, |_| [255.0; 3]);
  // The sign and its shadow.
  let sign = megaphone();
  canvas.paint(&sign.moved(0, 12).blurred(5.0).times(&face), 0.6, |_| [110.0, 16.0, 16.0]);
  canvas.paint(&sign, 1.0, gradient(&[(0.0, [255.0; 3]), (0.55, [255.0; 3]), (1.0, [255.0, 224.0, 200.0])], 80.0));
  canvas
}

fn png(canvas: &Canvas, size: usize) -> Result<Vec<u8>, String> {
  let mut out = Vec::new();
  let mut encoder = png::Encoder::new(&mut out, size as u32, size as u32);
  encoder.set_color(png::ColorType::Rgba);
  encoder.set_depth(png::BitDepth::Eight);
  encoder.set_compression(png::Compression::Best);
  encoder.write_header().and_then(|mut writer| writer.write_image_data(&canvas.scaled(size))).map_err(|error| error.to_string())?;
  Ok(out)
}

/// ICO: a table of contents, then the pictures as PNG.
fn ico(pictures: &[(usize, Vec<u8>)]) -> Vec<u8> {
  let mut out = vec![0, 0, 1, 0, pictures.len() as u8, 0];
  let mut at = 6 + 16 * pictures.len();
  for (size, data) in pictures {
    let side = if *size == 256 { 0 } else { *size as u8 };
    out.extend([side, side, 0, 0, 1, 0, 32, 0]);
    out.extend((data.len() as u32).to_le_bytes());
    out.extend((at as u32).to_le_bytes());
    at += data.len();
  }
  for (_, data) in pictures {
    out.extend(data);
  }
  out
}

/// ICNS: each picture as PNG behind its type and length.
fn icns(pictures: &[(&[u8; 4], Vec<u8>)]) -> Vec<u8> {
  let mut body = Vec::new();
  for (kind, data) in pictures {
    body.extend(*kind);
    body.extend((data.len() as u32 + 8).to_be_bytes());
    body.extend(data);
  }
  let mut out = b"icns".to_vec();
  out.extend((body.len() as u32 + 8).to_be_bytes());
  out.extend(body);
  out
}

pub fn draw(folder: &Path) -> Result<(), String> {
  let canvas = picture();
  fs::create_dir_all(folder).map_err(|error| error.to_string())?;
  let save = |name: &str, data: Vec<u8>| fs::write(folder.join(name), data).map_err(|error| format!("{name}: {error}"));
  save("icon.png", png(&canvas, SIZE as usize)?)?;
  let sizes: Vec<(usize, Vec<u8>)> = [16, 24, 32, 48, 64, 128, 256].into_iter().map(|size| Ok((size, png(&canvas, size)?))).collect::<Result<_, String>>()?;
  save("icon.ico", ico(&sizes))?;
  let large: Vec<(&[u8; 4], Vec<u8>)> = [(b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024)].into_iter().map(|(kind, size)| Ok((kind, png(&canvas, size)?))).collect::<Result<_, String>>()?;
  save("icon.icns", icns(&large))?;
  println!("drew icon.png, icon.ico and icon.icns in {}", folder.display());
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_icon_is_lit_has_a_clear_edge_and_every_format() {
    let canvas = picture();
    let small = canvas.scaled(64);
    let at = |x: usize, y: usize| &small[(y * 64 + x) * 4..(y * 64 + x) * 4 + 4];
    for (x, y) in [(0, 0), (63, 0), (0, 63), (63, 63), (32, 0), (0, 32)] {
      assert_eq!(at(x, y)[3], 0, "{x},{y}");
    }
    let light = |pixel: &[u8]| pixel[..3].iter().map(|part| *part as u32).sum::<u32>();
    assert!(light(at(12, 12)) > light(at(52, 51)) + 100, "lit from the upper left");
    assert!(light(at(24, 30)) > 740, "the sign is white");
    // The sign stands upright: its bell is one straight column.
    assert!(light(at(35, 18)) > 700 && light(at(35, 43)) > 700);
    let pictures = vec![(16, png(&canvas, 16).unwrap()), (256, png(&canvas, 256).unwrap())];
    let file = ico(&pictures);
    assert_eq!((file[4], file[6], file[22]), (2, 16, 0));
    assert_eq!(&file[38..42], b"\x89PNG");
    let mac = icns(&[(b"ic07", vec![1, 2, 3])]);
    assert_eq!((mac.len(), &mac[8..12]), (19, b"ic07".as_slice()));
  }
}
