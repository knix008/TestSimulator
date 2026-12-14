//! Tiny PNG encoder (RGB, 8 bit) for generated poster frames of video / audio objects.

use crate::zip::crc32;

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let mut c = Vec::with_capacity(4 + data.len());
    c.extend_from_slice(kind);
    c.extend_from_slice(data);
    out.extend_from_slice(&c);
    out.extend_from_slice(&crc32(&c).to_be_bytes());
}

pub fn encode_rgb(w: u32, h: u32, rgb: &[u8]) -> Vec<u8> {
    let mut raw = Vec::with_capacity((w as usize * 3 + 1) * h as usize);
    for y in 0..h as usize {
        raw.push(0);
        raw.extend_from_slice(&rgb[y * w as usize * 3..(y + 1) * w as usize * 3]);
    }
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &miniz_oxide::deflate::compress_to_vec_zlib(&raw, 9));
    chunk(&mut out, b"IEND", &[]);
    out
}

/// A dark 160×90 frame with a light "play" triangle (or a speaker-ish block for audio).
pub fn poster(audio: bool) -> Vec<u8> {
    let (w, h) = (160u32, 90u32);
    let mut px = vec![0u8; (w * h * 3) as usize];
    for y in 0..h {
        for x in 0..w {
            let i = ((y * w + x) * 3) as usize;
            let (fx, fy) = (x as f32, y as f32);
            let inside = if audio {
                // speaker: a box plus a cone
                (fx >= 58.0 && fx <= 72.0 && fy >= 36.0 && fy <= 54.0)
                    || (fx > 72.0 && fx <= 94.0 && (fy - 45.0).abs() <= 9.0 + (fx - 72.0) * 0.8)
            } else {
                // play triangle pointing right, centred
                fx >= 66.0 && fx <= 100.0 && (fy - 45.0).abs() <= (100.0 - fx) * 0.6
            };
            let c = if inside { [235, 235, 235] } else { [40, 44, 52] };
            px[i..i + 3].copy_from_slice(&c);
        }
    }
    encode_rgb(w, h, &px)
}
