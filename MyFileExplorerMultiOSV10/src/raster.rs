//! Draws what egui laid out straight into the window's pixels, without a graphics card. A
//! graphics driver alone takes more memory than this whole program, and a window that only
//! changes when something happens gains nothing from one.
//!
//! Pixels are 0xAARRGGBB with the colour already multiplied by alpha, as window systems want.

use egui::epaint::{ClippedPrimitive, ImageData, Mesh, Primitive, Vertex};
use egui::{Color32, TextureId, TexturesDelta};
use std::collections::HashMap;

/// Rows are shared among threads once a window has this many pixels.
const LARGE: usize = 500_000;

impl Ground {
  fn fill(&self, pixels: &mut [u32], width: usize, top: usize, height: usize) {
    for (row, line) in pixels.chunks_mut(width).enumerate() {
      let at = (top + row) as f32 / height.max(1) as f32;
      let part = |i: usize| (self.top[i] as f32 + (self.bottom[i] as f32 - self.top[i] as f32) * at).round() as u8;
      line.fill(packed(Color32::from_rgba_premultiplied(part(0), part(1), part(2), part(3))));
    }
  }

  /// Cuts the corners off, whatever was drawn there.
  fn round(&self, pixels: &mut [u32], width: usize, height: usize) {
    let edge = (self.radius.ceil() as usize).min(width / 2).min(height / 2);
    for y in 0..edge {
      for x in 0..edge {
        let far = (self.radius - x as f32 - 0.5).hypot(self.radius - y as f32 - 0.5);
        let kept = (self.radius - far + 0.5).clamp(0.0, 1.0);
        if kept < 1.0 {
          for at in [y * width + x, y * width + width - 1 - x, (height - 1 - y) * width + x, (height - 1 - y) * width + width - 1 - x] {
            pixels[at] = u32::from_be_bytes(pixels[at].to_be_bytes().map(|part| (part as f32 * kept).round() as u8));
          }
        }
      }
    }
  }
}

struct Texture {
  width: usize,
  height: usize,
  pixels: Vec<Color32>,
}

/// What lies under everything: a colour from top to bottom, in a window with round corners.
#[derive(Clone, Copy)]
pub struct Ground {
  pub top: Color32,
  pub bottom: Color32,
  /// In pixels.
  pub radius: f32,
}

#[derive(Default)]
pub struct Raster {
  textures: HashMap<TextureId, Texture>,
}

impl Raster {
  pub fn update(&mut self, delta: &TexturesDelta) {
    for (id, parts) in &delta.set {
      for part in parts {
        let ImageData::Color(image) = &part.image;
        let [width, height] = image.resolution();
        match (part.pos, self.textures.get_mut(id)) {
          (Some([x, y]), Some(texture)) => {
            for row in 0..height.min(texture.height.saturating_sub(y)) {
              let to = (y + row) * texture.width + x;
              texture.pixels[to..to + width].copy_from_slice(&image.pixels()[row * width..(row + 1) * width]);
            }
          }
          _ => drop(self.textures.insert(*id, Texture { width, height, pixels: image.pixels().to_vec() })),
        }
      }
    }
  }

  pub fn free(&mut self, delta: &TexturesDelta) {
    delta.free.iter().for_each(|id| drop(self.textures.remove(id)));
  }

  pub fn paint(&self, pixels: &mut [u32], width: usize, scale: f32, ground: Ground, shapes: &[ClippedPrimitive]) {
    let height = pixels.len() / width.max(1);
    let threads = if pixels.len() < LARGE { 1 } else { std::thread::available_parallelism().map_or(1, usize::from).min(6) };
    let rows = height.div_ceil(threads).max(1);
    std::thread::scope(|scope| {
      let mut bands = pixels.chunks_mut(rows * width).enumerate();
      let first = bands.next();
      for (i, band) in bands {
        scope.spawn(move || {
          ground.fill(band, width, i * rows, height);
          self.band(band, width, i * rows, scale, shapes);
        });
      }
      if let Some((_, band)) = first {
        ground.fill(band, width, 0, height);
        self.band(band, width, 0, scale, shapes);
      }
    });
    ground.round(pixels, width, height);
  }

  fn band(&self, pixels: &mut [u32], width: usize, top: usize, scale: f32, shapes: &[ClippedPrimitive]) {
    let bottom = top + pixels.len() / width;
    for ClippedPrimitive { clip_rect, primitive } in shapes {
      let Primitive::Mesh(mesh) = primitive else { continue };
      let edge = |value: f32, most: usize| ((value * scale).round().max(0.0) as usize).min(most);
      let clip = Clip { left: edge(clip_rect.min.x, width), right: edge(clip_rect.max.x, width), top: edge(clip_rect.min.y, bottom).max(top), bottom: edge(clip_rect.max.y, bottom) };
      if clip.left >= clip.right || clip.top >= clip.bottom {
        continue;
      }
      if let Some(texture) = self.textures.get(&mesh.texture_id) {
        triangles(&mut Target { pixels, width, top, scale, clip, texture }, mesh);
      }
    }
  }
}

#[derive(Clone, Copy)]
struct Clip {
  left: usize,
  right: usize,
  top: usize,
  bottom: usize,
}

struct Target<'a> {
  pixels: &'a mut [u32],
  width: usize,
  /// The row of the window that `pixels` begins with.
  top: usize,
  scale: f32,
  clip: Clip,
  texture: &'a Texture,
}

fn triangles(target: &mut Target, mesh: &Mesh) {
  for three in mesh.indices.chunks_exact(3) {
    let corner = |i: usize| mesh.vertices[three[i] as usize];
    target.triangle([corner(0), corner(1), corner(2)]);
  }
}

/// A value that changes evenly over a triangle: at the origin, and per pixel right and down.
#[derive(Clone, Copy)]
struct Plane(f32, f32, f32);

impl Plane {
  fn at(self, x: f32, y: f32) -> f32 {
    self.0 + self.1 * x + self.2 * y
  }
}

impl Target<'_> {
  fn triangle(&mut self, corners: [Vertex; 3]) {
    let at = corners.map(|v| (v.pos.x * self.scale, v.pos.y * self.scale));
    let [(ax, ay), (bx, by), (cx, cy)] = at;
    let area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if area == 0.0 || !area.is_finite() {
      return;
    }
    // A pixel belongs to the triangle that holds its middle, so neighbours neither overlap
    // nor leave a gap.
    let (low, high) = (ay.min(by).min(cy), ay.max(by).max(cy));
    let first = ((low - 0.5).ceil().max(self.clip.top as f32)) as usize;
    let last = ((high - 0.5).ceil().min(self.clip.bottom as f32)).max(0.0) as usize;
    if first >= last {
      return;
    }
    let plane = |a: f32, b: f32, c: f32| {
      let right = ((b - a) * (cy - ay) - (c - a) * (by - ay)) / area;
      let down = ((c - a) * (bx - ax) - (b - a) * (cx - ax)) / area;
      Plane(a - right * ax - down * ay, right, down)
    };
    let [a, b, c] = corners;
    let flat = a.color == b.color && b.color == c.color;
    let plain = a.uv == b.uv && b.uv == c.uv;
    if flat && a.color == Color32::TRANSPARENT {
      return;
    }
    let uv = [plane(a.uv.x, b.uv.x, c.uv.x), plane(a.uv.y, b.uv.y, c.uv.y)];
    let colors: [Plane; 4] = std::array::from_fn(|i| plane(a.color[i].into(), b.color[i].into(), c.color[i].into()));
    let texel = plain.then(|| self.texture.near(a.uv.x, a.uv.y));
    // One texel to a pixel, as with letters: no need to mix neighbours.
    let exact = (uv[0].1 * self.texture.width as f32 - 1.0).abs() < 0.01 && (uv[1].2 * self.texture.height as f32 - 1.0).abs() < 0.01;
    let edges = [(at[0], at[1]), (at[1], at[2]), (at[2], at[0])];
    for row in first..last {
      let y = row as f32 + 0.5;
      let (mut left, mut right) = (f32::MAX, f32::MIN);
      for ((x0, y0), (x1, y1)) in edges {
        if (y0 <= y) != (y1 <= y) {
          let x = x0 + (y - y0) / (y1 - y0) * (x1 - x0);
          left = left.min(x);
          right = right.max(x);
        }
      }
      let from = (left - 0.5).ceil().max(self.clip.left as f32) as usize;
      let to = (right - 0.5).ceil().min(self.clip.right as f32).max(0.0) as usize;
      if from >= to {
        continue;
      }
      let start = (row - self.top) * self.width;
      let line = &mut self.pixels[start + from..start + to];
      let x = from as f32 + 0.5;
      if let (true, Some(texel)) = (flat, texel) {
        fill(line, times(a.color, texel));
        continue;
      }
      // Fixed point with 16 bits after the point; a corner may lie a hair outside 0..=255.
      let mut color = colors.map(|plane| (plane.at(x, y) * 65536.0) as i32 + 32768);
      let step = colors.map(|plane| (plane.1 * 65536.0) as i32);
      let (mut u, mut v) = (uv[0].at(x, y), uv[1].at(x, y));
      for pixel in line {
        let texel = match texel {
          Some(texel) => texel,
          None if exact => self.texture.near(u, v),
          None => self.texture.smooth(u, v),
        };
        if texel != Color32::TRANSPARENT {
          let tint = if flat { a.color } else { Color32::from_rgba_premultiplied(byte(color[0]), byte(color[1]), byte(color[2]), byte(color[3])) };
          *pixel = over(*pixel, times(tint, texel));
        }
        (0..4).for_each(|i| color[i] = color[i].wrapping_add(step[i]));
        u += uv[0].1;
        v += uv[1].1;
      }
    }
  }
}

impl Texture {
  fn get(&self, x: usize, y: usize) -> Color32 {
    self.pixels[y.min(self.height - 1) * self.width + x.min(self.width - 1)]
  }

  fn near(&self, u: f32, v: f32) -> Color32 {
    self.get((u * self.width as f32) as usize, (v * self.height as f32) as usize)
  }

  fn smooth(&self, u: f32, v: f32) -> Color32 {
    let (x, y) = ((u * self.width as f32 - 0.5).max(0.0), (v * self.height as f32 - 0.5).max(0.0));
    let (left, top) = (x as usize, y as usize);
    let (fx, fy) = (((x - left as f32) * 256.0) as u32, ((y - top as f32) * 256.0) as u32);
    let (a, b, c, d) = (self.get(left, top), self.get(left + 1, top), self.get(left, top + 1), self.get(left + 1, top + 1));
    let mix = |i: usize| {
      let upper = a[i] as u32 * (256 - fx) + b[i] as u32 * fx;
      let lower = c[i] as u32 * (256 - fx) + d[i] as u32 * fx;
      ((upper * (256 - fy) + lower * fy + 32768) >> 16) as u8
    };
    Color32::from_rgba_premultiplied(mix(0), mix(1), mix(2), mix(3))
  }
}

fn byte(fixed: i32) -> u8 {
  (fixed >> 16).clamp(0, 255) as u8
}

fn times(a: Color32, b: Color32) -> Color32 {
  if b == Color32::WHITE {
    return a;
  }
  let part = |i: usize| ((a[i] as u32 * b[i] as u32 + 127) / 255) as u8;
  Color32::from_rgba_premultiplied(part(0), part(1), part(2), part(3))
}

fn packed(color: Color32) -> u32 {
  u32::from_be_bytes([color.a(), color.r(), color.g(), color.b()])
}

fn fill(line: &mut [u32], color: Color32) {
  if color.a() == 255 {
    line.fill(packed(color));
  } else {
    line.iter_mut().for_each(|pixel| *pixel = over(*pixel, color));
  }
}

/// `color` laid over a pixel. Two channels are worked on at once in each half.
#[inline]
fn over(under: u32, color: Color32) -> u32 {
  let rest = 255 - color.a() as u32;
  let scaled = |pair: u32| {
    let pair = pair * rest + 0x0080_0080;
    ((pair + ((pair >> 8) & 0x00ff_00ff)) >> 8) & 0x00ff_00ff
  };
  let low = scaled(under & 0x00ff_00ff);
  let high = scaled((under >> 8) & 0x00ff_00ff) << 8;
  packed(color).saturating_add(low | high)
}
