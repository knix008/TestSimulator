//! Pictures from files: small ones for the icon view, and the window's background.

use image::{DynamicImage, ImageDecoder, ImageReader, Limits, RgbaImage};
use std::io::Cursor;
use std::path::Path;

const MAX_FILE: u64 = 60 << 20;

/// The picture, at most `edge` pixels on its longer side.
pub fn thumbnail(path: &Path, edge: u32) -> Option<RgbaImage> {
  let picture = load(path)?;
  Some(if picture.width().max(picture.height()) > edge { picture.thumbnail(edge, edge) } else { picture }.into_rgba8())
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
  (out.into_inner(), if clear { "png" } else { "jpg" })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn pictures_shrink_and_keep_their_shape() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("wide.png");
    image::RgbImage::from_pixel(400, 100, image::Rgb([200, 30, 30])).save(&path).unwrap();
    let small = thumbnail(&path, 96).unwrap();
    assert_eq!((small.width(), small.height()), (96, 24));
    assert_eq!(encode(&load(&path).unwrap()).1, "jpg");
    image::RgbaImage::from_pixel(10, 10, image::Rgba([0, 0, 0, 0])).save(&path).unwrap();
    assert_eq!(encode(&load(&path).unwrap()).1, "png");
  }

  #[test]
  fn a_broken_picture_gives_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("broken.png");
    std::fs::write(&path, b"\x89PNG\r\n\x1a\nnot really").unwrap();
    assert!(thumbnail(&path, 96).is_none());
    assert!(thumbnail(&dir.path().join("missing.png"), 96).is_none());
  }
}
