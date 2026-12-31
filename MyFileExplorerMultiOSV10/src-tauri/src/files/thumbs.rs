//! Small pictures of image files, kept in memory.

use base64::Engine;
use image::{DynamicImage, ImageDecoder, ImageReader, Limits};
use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};

const KEEP: usize = 600;
const MAX_FILE: u64 = 60 << 20;

/// Newest use last. Small enough that finding the oldest by a scan costs nothing.
#[derive(Default)]
pub struct Cache {
  map: HashMap<(PathBuf, u64, u32), (u64, String)>,
  clock: u64,
}

impl Cache {
  pub fn get(&mut self, path: &Path, modified: u64, edge: u32) -> Option<String> {
    self.clock += 1;
    let hit = self.map.get_mut(&(path.to_path_buf(), modified, edge))?;
    hit.0 = self.clock;
    Some(hit.1.clone())
  }

  pub fn put(&mut self, path: &Path, modified: u64, edge: u32, url: String) {
    if self.map.len() >= KEEP {
      if let Some(oldest) = self.map.iter().min_by_key(|(_, (used, _))| *used).map(|(key, _)| key.clone()) {
        self.map.remove(&oldest);
      }
    }
    self.clock += 1;
    self.map.insert((path.to_path_buf(), modified, edge), (self.clock, url));
  }
}

/// A `data:` URL of the picture, at most `edge` pixels on its longer side.
pub fn thumbnail(path: &Path, edge: u32) -> Option<String> {
  let picture = load(path)?;
  let small = if picture.width().max(picture.height()) > edge { picture.thumbnail(edge, edge) } else { picture };
  Some(data_url(&small))
}

/// Turned the way the camera was held. Damaged or absurdly large pictures give nothing.
pub fn load(path: &Path) -> Option<DynamicImage> {
  if std::fs::metadata(path).ok()?.len() > MAX_FILE {
    return None;
  }
  let mut reader = ImageReader::open(path).ok()?.with_guessed_format().ok()?;
  let mut limits = Limits::default();
  limits.max_image_width = Some(20_000);
  limits.max_image_height = Some(20_000);
  limits.max_alloc = Some(512 << 20);
  reader.limits(limits);
  let mut decoder = reader.into_decoder().ok()?;
  let orientation = decoder.orientation().ok();
  let mut picture = DynamicImage::from_decoder(decoder).ok()?;
  if let Some(orientation) = orientation {
    picture.apply_orientation(orientation);
  }
  Some(picture)
}

pub fn data_url(picture: &DynamicImage) -> String {
  let (bytes, mime) = encode(picture);
  format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// PNG when something shows through, JPEG otherwise.
pub fn encode(picture: &DynamicImage) -> (Vec<u8>, &'static str) {
  let clear = picture.color().has_alpha() && picture.to_rgba8().pixels().any(|p| p.0[3] < 255);
  let mut out = Cursor::new(Vec::new());
  let written = if clear {
    picture.to_rgba8().write_to(&mut out, image::ImageFormat::Png)
  } else {
    picture.to_rgb8().write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82))
  };
  debug_assert!(written.is_ok());
  (out.into_inner(), if clear { "image/png" } else { "image/jpeg" })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn pictures_shrink_and_keep_their_shape() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("wide.png");
    image::RgbImage::from_pixel(400, 100, image::Rgb([200, 30, 30])).save(&path).unwrap();
    let url = thumbnail(&path, 96).unwrap();
    let body = url.strip_prefix("data:image/jpeg;base64,").unwrap();
    let small = image::load_from_memory(&base64::engine::general_purpose::STANDARD.decode(body).unwrap()).unwrap();
    assert_eq!((small.width(), small.height()), (96, 24));
    image::RgbaImage::from_pixel(10, 10, image::Rgba([0, 0, 0, 0])).save(&path).unwrap();
    assert!(thumbnail(&path, 96).unwrap().starts_with("data:image/png"));
  }

  #[test]
  fn a_broken_picture_gives_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("broken.png");
    std::fs::write(&path, b"\x89PNG\r\n\x1a\nnot really").unwrap();
    assert!(thumbnail(&path, 96).is_none());
    assert!(thumbnail(&dir.path().join("missing.png"), 96).is_none());
  }

  #[test]
  fn the_cache_drops_the_least_used() {
    let mut cache = Cache::default();
    for i in 0..KEEP {
      cache.put(Path::new(&i.to_string()), 1, 96, String::new());
    }
    assert!(cache.get(Path::new("0"), 1, 96).is_some());
    cache.put(Path::new("new"), 1, 96, String::new());
    assert!(cache.get(Path::new("0"), 1, 96).is_some() && cache.get(Path::new("1"), 1, 96).is_none());
    assert!(cache.get(Path::new("0"), 2, 96).is_none(), "a changed file is drawn again");
  }
}
