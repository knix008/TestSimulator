//! Renders the application icon as a small 3D scene: one plain gold folder with a large blue
//! magnifying glass in front of it, on a transparent ground, seen straight from the front so
//! that it still reads at 16 pixels. The light comes from the upper left; shadows and shading
//! are computed, not painted.
//!
//! Writes assets/icon.png (512), icon.ico (16..256), icon.icns and drag.png.

use crate::{root, text_of, Done};
use image::codecs::ico::{IcoEncoder, IcoFrame};
use image::imageops::{blur, overlay, resize, FilterType};
use image::{ExtendedColorType, ImageFormat, Rgba, RgbaImage};
use std::io::Cursor;
use std::ops::{Add, Mul, Sub};

const SIZE: u32 = 512;
/// Rays per pixel along each side.
const SCALE: u32 = 3;

#[derive(Clone, Copy)]
struct V(f32, f32, f32);

impl Add for V {
  type Output = V;
  fn add(self, o: V) -> V {
    V(self.0 + o.0, self.1 + o.1, self.2 + o.2)
  }
}

impl Sub for V {
  type Output = V;
  fn sub(self, o: V) -> V {
    V(self.0 - o.0, self.1 - o.1, self.2 - o.2)
  }
}

impl Mul<f32> for V {
  type Output = V;
  fn mul(self, k: f32) -> V {
    V(self.0 * k, self.1 * k, self.2 * k)
  }
}

impl V {
  fn dot(self, o: V) -> f32 {
    self.0 * o.0 + self.1 * o.1 + self.2 * o.2
  }

  fn length(self) -> f32 {
    self.dot(self).sqrt()
  }

  fn unit(self) -> V {
    self * (1.0 / self.length().max(1e-9))
  }

  fn times(self, o: V) -> V {
    V(self.0 * o.0, self.1 * o.1, self.2 * o.2)
  }
}

// x right, y up, z towards the viewer; the picture reaches from -1 to 1.
const LIGHT: V = V(-0.50, 0.74, 0.86);
const VIEW: V = V(0.0, 0.0, 1.0);
/// The middle of the glass, its radius, and the far end of the handle.
const LENS: V = V(0.33, -0.23, 0.30);
const REACH: f32 = 0.37;
const GRIP: V = V(0.80, -0.70, 0.30);

/// Distance to a flat box with round corners (seen from the front) and round edges.
fn slab(p: V, center: V, half: V, corner: f32, edge: f32) -> f32 {
  let (x, y) = ((p.0 - center.0).abs() - half.0 + corner, (p.1 - center.1).abs() - half.1 + corner);
  let flat = x.max(y).min(0.0) + x.max(0.0).hypot(y.max(0.0)) - corner + edge;
  let deep = (p.2 - center.2).abs() - half.2 + edge;
  flat.max(deep).min(0.0) + flat.max(0.0).hypot(deep.max(0.0)) - edge
}

/// The nearer of two shapes, with the crease between them filled.
fn melt(a: f32, b: f32, k: f32) -> f32 {
  let h = (k - (a - b).abs()).max(0.0) / k;
  a.min(b) - h * h * k * 0.25
}

/// To the folder's back, its front, the rim with the handle, and the glass.
fn distances(p: V) -> [f32; 4] {
  let board = slab(p, V(-0.04, 0.15, -0.10), V(0.84, 0.56, 0.06), 0.14, 0.035);
  let back = melt(board, slab(p, V(-0.49, 0.56, -0.10), V(0.39, 0.27, 0.06), 0.14, 0.035), 0.08);
  let front = slab(p, V(-0.04, -0.04, 0.05), V(0.90, 0.56, 0.07), 0.15, 0.04);
  let q = p - LENS;
  let ring = (q.0.hypot(q.1) - REACH).hypot(q.2) - 0.075;
  let way = (GRIP - LENS).unit();
  let start = LENS + way * (REACH + 0.06);
  let long = (GRIP - start).length();
  let along = ((p - start).dot(way) / long).clamp(0.0, 1.0);
  let handle = (p - start - (GRIP - start) * along).length() - 0.105;
  [back, front, melt(ring, handle, 0.04), slab(p, LENS, V(REACH, REACH, 0.03), REACH, 0.02)]
}

fn nearest(p: V) -> f32 {
  distances(p).into_iter().fold(f32::MAX, f32::min)
}

/// How far a ray gets, whether it hit, and how narrowly it missed things, for soft shadows.
fn march(from: V, way: V, reach: f32, steps: usize) -> (f32, bool, f32) {
  let (mut far, mut soft) = (0.0f32, 1.0f32);
  for _ in 0..steps {
    let d = nearest(from + way * far);
    soft = soft.min((0.5 + 7.0 * d / far.max(0.05)).clamp(0.0, 1.0));
    if d < 0.0006 {
      return (far, true, soft);
    }
    far += d * 0.92;
    if far >= reach {
      break;
    }
  }
  (far, false, soft)
}

fn normal(p: V) -> V {
  let e = 0.0015;
  [V(1.0, -1.0, -1.0), V(-1.0, -1.0, 1.0), V(-1.0, 1.0, -1.0), V(1.0, 1.0, 1.0)].into_iter().fold(V(0.0, 0.0, 0.0), |sum, s| sum + s * nearest(p + s * e)).unit()
}

/// The colour before light at the top and at the bottom, in linear terms, and how much it shines.
const PAINT: [(V, V, f32); 4] = [
  (V(0.93, 0.43, 0.03), V(0.72, 0.26, 0.01), 0.20),
  (V(1.0, 0.70, 0.11), V(1.0, 0.47, 0.02), 0.30),
  (V(0.03, 0.26, 0.90), V(0.015, 0.13, 0.62), 0.45),
  (V(0.80, 0.93, 1.0), V(0.50, 0.78, 1.0), 0.30),
];

/// The colour seen from here, or nothing.
fn look(x: f32, y: f32) -> Option<V> {
  let light = LIGHT.unit();
  let from = V(x, y, 1.5);
  let (far, hit, _) = march(from, VIEW * -1.0, 3.2, 110);
  if !hit {
    return None;
  }
  let p = from - VIEW * far;
  let n = normal(p);
  let all = distances(p);
  let part = (0..4).min_by(|a, b| all[*a].total_cmp(&all[*b])).expect("four parts");
  let (top, low, shine) = PAINT[part];
  let down = (0.5 - p.1 * 0.6).clamp(0.0, 1.0);
  let color = top * (1.0 - down) + low * down;
  let lit = n.dot(light).clamp(0.0, 1.0);
  let (_, _, soft) = march(p + n * 0.012, light, 1.7, 60);
  let shadow = if lit > 0.0 { soft * soft * (3.0 - 2.0 * soft) } else { 0.0 };
  let open = [(0.03, 5.0), (0.08, 2.4), (0.17, 1.2)].into_iter().fold(1.0, |open, (step, weight)| open - weight * (step - nearest(p + n * step)).max(0.0)).clamp(0.25, 1.0);
  let facing = n.dot((light + VIEW).unit()).clamp(0.0, 1.0);
  let spark = (facing.powi(90) * 0.9 + facing.powi(14) * 0.16) * shadow;
  let rim = (1.0 - n.2.clamp(0.0, 1.0)).powi(3) * (0.4 + n.1).clamp(0.0, 1.0);
  let sky = 0.40 + 0.22 * n.1 + 0.10 * n.2;
  let light = V(0.92, 0.98, 1.10) * (sky * open) + V(1.12, 1.06, 0.98) * (lit * shadow * 0.95);
  let gloss = shine * (spark + 0.45 * rim * open);
  let tone = |v: f32| {
    let v = v.max(0.0);
    let v = if v > 0.8 { 0.8 + 0.2 * (1.0 - (-(v - 0.8) / 0.2).exp()) } else { v };
    v.powf(1.0 / 2.2)
  };
  let out = color.times(light) + V(gloss, gloss, gloss);
  Some(V(tone(out.0), tone(out.1), tone(out.2)))
}

fn render(size: u32) -> RgbaImage {
  let rays = size * SCALE;
  let place = |i: u32| (i as f32 + 0.5) / rays as f32 * 2.0 - 1.0;
  let pixel = |x: u32, y: u32| {
    // Averaged with the coverage counted in, so that the rim takes no colour from outside.
    let (mut sum, mut hits) = (V(0.0, 0.0, 0.0), 0.0);
    for i in 0..SCALE * SCALE {
      if let Some(color) = look(place(x * SCALE + i % SCALE), -place(y * SCALE + i / SCALE)) {
        sum = sum + color;
        hits += 1.0;
      }
    }
    let part = |v: f32| (v / f32::max(hits, 1e-6)).clamp(0.0, 1.0);
    let byte = |v: f32| (v * 255.0 + 0.5) as u8;
    Rgba([byte(part(sum.0)), byte(part(sum.1)), byte(part(sum.2)), byte(hits / (SCALE * SCALE) as f32)])
  };
  let mut image = RgbaImage::new(size, size);
  // Half of the processor at most; the computer has other things to do.
  let threads = std::thread::available_parallelism().map_or(1, |n| n.get() / 2).max(1);
  let rows = (size as usize).div_ceil(threads) * size as usize * 4;
  std::thread::scope(|scope| {
    for (part, bytes) in image.chunks_mut(rows).enumerate() {
      let first = (part * rows / 4) as u32;
      scope.spawn(move || {
        for (i, four) in bytes.chunks_exact_mut(4).enumerate() {
          let at = first + i as u32;
          four.copy_from_slice(&pixel(at % size, at / size).0);
        }
      });
    }
  });
  let mut ground = RgbaImage::from_pixel(size, size, Rgba([4, 16, 44, 0]));
  let down = size / 50;
  for (x, y, own) in image.enumerate_pixels() {
    if y + down < size {
      ground.get_pixel_mut(x, y + down).0[3] = (own.0[3] as u32 * 95 / 255) as u8;
    }
  }
  let mut ground = blur(&ground, size as f32 / 46.0);
  overlay(&mut ground, &image, 0, 0);
  ground
}

fn png(image: &RgbaImage) -> Done<Vec<u8>> {
  let mut out = Cursor::new(Vec::new());
  image.write_to(&mut out, ImageFormat::Png).map_err(text_of)?;
  Ok(out.into_inner())
}

pub fn run(args: &[&str]) -> Done {
  if let [size, file] = args {
    return render(size.parse().map_err(text_of)?).save(file).map_err(text_of);
  }
  let assets = root().join("assets");
  let write = |name: &str, bytes: Vec<u8>| std::fs::write(assets.join(name), bytes).map_err(text_of);
  let icon = render(SIZE);
  let at = |side: u32| if side == SIZE { icon.clone() } else { resize(&icon, side, side, FilterType::Lanczos3) };
  write("icon.png", png(&icon)?)?;
  write("drag.png", png(&at(48))?)?; // under the pointer while dragging out
  let frames: Vec<IcoFrame> = [16, 20, 24, 32, 40, 48, 64, 128, 256].into_iter().map(|side| IcoFrame::as_png(&at(side), side, side, ExtendedColorType::Rgba8)).collect::<Result<_, _>>().map_err(text_of)?;
  let mut ico = Vec::new();
  IcoEncoder::new(&mut ico).encode_images(&frames).map_err(text_of)?;
  write("icon.ico", ico)?;
  // The other container is as plain: a name of four letters and a length before each picture.
  let mut parts = Vec::new();
  for (name, side) in [(b"icp4", 16), (b"icp5", 32), (b"icp6", 64), (b"ic07", 128), (b"ic08", 256), (b"ic09", 512)] {
    let picture = png(&at(side))?;
    parts.extend(name);
    parts.extend((picture.len() as u32 + 8).to_be_bytes());
    parts.extend(picture);
  }
  let mut icns = b"icns".to_vec();
  icns.extend((parts.len() as u32 + 8).to_be_bytes());
  icns.extend(parts);
  write("icon.icns", icns)?;
  println!("assets/icon.png, icon.ico, icon.icns, drag.png");
  Ok(())
}
