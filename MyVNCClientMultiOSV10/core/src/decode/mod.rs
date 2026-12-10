//! Decoding a FramebufferUpdate's rectangles: every standard encoding and pseudo-encoding.
//! Each rectangle is decoded into its own RGBA block first, then put on the screen under a short
//! lock, so the window can take what changed while the next rectangle is still arriving.

mod hextile;
mod rle;
mod tight;

use crate::framebuffer::Framebuffer;
use crate::pixels::Pixels;
use crate::proto::*;
use flate2::Decompress;
use std::io::{self, ErrorKind, Read};
use std::sync::Mutex;

/// Rectangles bigger than this (pixels) are refused: no screen is that big.
const MAX_AREA: u32 = 64 * 1024 * 1024;

/// The pointer's shape: RGBA and its hot spot.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CursorShape {
    pub width: u16,
    pub height: u16,
    pub hot_x: u16,
    pub hot_y: u16,
    pub rgba: Vec<u8>,
}

/// One screen of an ExtendedDesktopSize message.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Screen {
    pub id: u32,
    pub x: u16,
    pub y: u16,
    pub width: u16,
    pub height: u16,
}

/// What a rectangle meant besides pixels.
#[derive(Debug, PartialEq)]
pub enum Outcome {
    Pixels,
    LastRect,
    Resize { width: u16, height: u16 },
    /// ExtendedDesktopSize: x = who asked (0 server, 1 this client, 2 another client), y = the answer.
    ExtResize { width: u16, height: u16, reason: u16, status: u16, screens: Vec<Screen> },
    Cursor(CursorShape),
    PointerPos { x: u16, y: u16 },
    Name(String),
    QemuKeys,
    /// A pseudo-encoding this client did not ask for (nothing to read).
    Ignored,
}

pub struct Decoders {
    zlib: Decompress,
    zrle: Decompress,
    tight: [Decompress; 4],
    /// TRLE may reuse the palette of the tile before.
    trle_palette: Vec<[u8; 4]>,
    /// Rectangles decoded per encoding (for the session's numbers).
    pub counts: std::collections::BTreeMap<i32, u64>,
    pub last_encoding: i32,
}

impl Default for Decoders {
    fn default() -> Self {
        Decoders { zlib: Decompress::new(true), zrle: Decompress::new(true), tight: std::array::from_fn(|_| Decompress::new(true)), trle_palette: Vec::new(), counts: Default::default(), last_encoding: ENC_RAW }
    }
}

pub fn bad(msg: &str) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, msg.to_string())
}

pub fn read_n(rd: &mut impl Read, n: usize) -> io::Result<Vec<u8>> {
    let mut v = vec![0u8; n];
    rd.read_exact(&mut v)?;
    Ok(v)
}

/// An RGBA block being decoded.
pub struct Block {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

impl Block {
    pub fn new(w: usize, h: usize) -> Block {
        Block { w, h, data: vec![0u8; w * h * 4] }
    }
    pub fn fill(&mut self, x: usize, y: usize, w: usize, h: usize, c: [u8; 4]) {
        let x1 = (x + w).min(self.w);
        let y1 = (y + h).min(self.h);
        for yy in y.min(self.h)..y1 {
            let row = &mut self.data[(yy * self.w + x.min(self.w)) * 4..(yy * self.w + x1) * 4];
            for p in row.chunks_exact_mut(4) {
                p.copy_from_slice(&c);
            }
        }
    }
    #[inline]
    pub fn set(&mut self, x: usize, y: usize, c: [u8; 4]) {
        if x < self.w && y < self.h {
            let i = (y * self.w + x) * 4;
            self.data[i..i + 4].copy_from_slice(&c);
        }
    }
}

impl Decoders {
    /// Decodes one rectangle (its header already read) and puts it on `fb`.
    pub fn rect(&mut self, rd: &mut impl Read, encoding: i32, r: Rect, px: &Pixels, fb: &Mutex<Framebuffer>) -> io::Result<Outcome> {
        let real = matches!(encoding, ENC_RAW | ENC_COPYRECT | ENC_RRE | ENC_CORRE | ENC_HEXTILE | ENC_ZLIB | ENC_TIGHT | ENC_TRLE | ENC_ZRLE);
        if real {
            if r.area() > MAX_AREA {
                return Err(bad("rectangle too big"));
            }
            *self.counts.entry(encoding).or_default() += 1;
            if encoding != ENC_COPYRECT {
                self.last_encoding = encoding;
            }
        }
        let (w, h) = (r.w as usize, r.h as usize);
        match encoding {
            ENC_RAW => {
                // Row by row, so a big rectangle never needs two copies of itself.
                let stride = w * px.bytes;
                let rows_per_part = (256 * 1024 / stride.max(1)).max(1);
                let mut y = 0;
                while y < h {
                    let n = rows_per_part.min(h - y);
                    let src = read_n(rd, stride * n)?;
                    let mut out = vec![0u8; w * n * 4];
                    for row in 0..n {
                        px.row(&src[row * stride..(row + 1) * stride], &mut out[row * w * 4..(row + 1) * w * 4]);
                    }
                    fb.lock().unwrap().put(Rect::new(r.x, r.y + y as u16, r.w, n as u16), &out);
                    y += n;
                }
                Ok(Outcome::Pixels)
            }
            ENC_COPYRECT => {
                let b = read_n(rd, 4)?;
                fb.lock().unwrap().copy(r, be16(&b), be16(&b[2..]));
                Ok(Outcome::Pixels)
            }
            ENC_RRE | ENC_CORRE => {
                let n = read_n(rd, 4)?;
                let count = be32(&n) as usize;
                let bg = px.pixel(&read_n(rd, px.bytes)?);
                let mut block = Block::new(w, h);
                block.fill(0, 0, w, h, bg);
                let item = px.bytes + if encoding == ENC_RRE { 8 } else { 4 };
                // Read in pieces: a hostile count should not make one huge buffer.
                let mut left = count;
                while left > 0 {
                    let take = left.min(4096);
                    let data = read_n(rd, take * item)?;
                    for s in data.chunks_exact(item) {
                        let c = px.pixel(s);
                        let g = &s[px.bytes..];
                        let (x, y, sw, sh) = if encoding == ENC_RRE {
                            (be16(g) as usize, be16(&g[2..]) as usize, be16(&g[4..]) as usize, be16(&g[6..]) as usize)
                        } else {
                            (g[0] as usize, g[1] as usize, g[2] as usize, g[3] as usize)
                        };
                        block.fill(x, y, sw, sh, c);
                    }
                    left -= take;
                }
                fb.lock().unwrap().put(r, &block.data);
                Ok(Outcome::Pixels)
            }
            ENC_HEXTILE => {
                hextile::decode(rd, r, px, fb)?;
                Ok(Outcome::Pixels)
            }
            ENC_ZLIB => {
                let len = be32(&read_n(rd, 4)?) as usize;
                if len > 64 * 1024 * 1024 {
                    return Err(bad("zlib data too long"));
                }
                let data = read_n(rd, len)?;
                let plain = crate::util::inflate(&mut self.zlib, &data, Some(w * h * px.bytes))?;
                let mut out = vec![0u8; w * h * 4];
                for row in 0..h {
                    px.row(&plain[row * w * px.bytes..(row + 1) * w * px.bytes], &mut out[row * w * 4..(row + 1) * w * 4]);
                }
                fb.lock().unwrap().put(r, &out);
                Ok(Outcome::Pixels)
            }
            ENC_TIGHT => {
                tight::decode(rd, r, px, &mut self.tight, fb)?;
                Ok(Outcome::Pixels)
            }
            ENC_TRLE => {
                let block = rle::decode(rd, w, h, 16, px, Some(&mut self.trle_palette))?;
                fb.lock().unwrap().put(r, &block.data);
                Ok(Outcome::Pixels)
            }
            ENC_ZRLE => {
                let len = be32(&read_n(rd, 4)?) as usize;
                if len > 64 * 1024 * 1024 {
                    return Err(bad("ZRLE data too long"));
                }
                let data = read_n(rd, len)?;
                let plain = crate::util::inflate(&mut self.zrle, &data, None)?;
                let mut cur = io::Cursor::new(plain);
                let block = rle::decode(&mut cur, w, h, 64, px, None)?;
                fb.lock().unwrap().put(r, &block.data);
                Ok(Outcome::Pixels)
            }
            ENC_RICH_CURSOR => {
                let pixels = read_n(rd, w * h * px.bytes)?;
                let mask = read_n(rd, w.div_ceil(8) * h)?;
                let mut rgba = Vec::with_capacity(w * h * 4);
                for y in 0..h {
                    for x in 0..w {
                        let mut c = px.pixel(&pixels[(y * w + x) * px.bytes..]);
                        let on = mask[y * w.div_ceil(8) + x / 8] & (0x80 >> (x % 8)) != 0;
                        c[3] = if on { 255 } else { 0 };
                        rgba.extend_from_slice(&c);
                    }
                }
                Ok(Outcome::Cursor(CursorShape { width: r.w, height: r.h, hot_x: r.x, hot_y: r.y, rgba }))
            }
            ENC_X_CURSOR => {
                if w * h == 0 {
                    return Ok(Outcome::Cursor(CursorShape { hot_x: r.x, hot_y: r.y, ..Default::default() }));
                }
                let colours = read_n(rd, 6)?;
                let row = w.div_ceil(8);
                let bitmap = read_n(rd, row * h)?;
                let mask = read_n(rd, row * h)?;
                let mut rgba = Vec::with_capacity(w * h * 4);
                for y in 0..h {
                    for x in 0..w {
                        let bit = 0x80 >> (x % 8);
                        let fg = bitmap[y * row + x / 8] & bit != 0;
                        let on = mask[y * row + x / 8] & bit != 0;
                        let c = if fg { &colours[0..3] } else { &colours[3..6] };
                        rgba.extend_from_slice(&[c[0], c[1], c[2], if on { 255 } else { 0 }]);
                    }
                }
                Ok(Outcome::Cursor(CursorShape { width: r.w, height: r.h, hot_x: r.x, hot_y: r.y, rgba }))
            }
            ENC_POINTER_POS => Ok(Outcome::PointerPos { x: r.x, y: r.y }),
            ENC_LAST_RECT => Ok(Outcome::LastRect),
            ENC_DESKTOP_SIZE => Ok(Outcome::Resize { width: r.w, height: r.h }),
            ENC_EXT_DESKTOP_SIZE => {
                let head = read_n(rd, 4)?;
                let n = head[0] as usize;
                let data = read_n(rd, n * 16)?;
                let screens = data.chunks_exact(16).map(|s| Screen { id: be32(s), x: be16(&s[4..]), y: be16(&s[6..]), width: be16(&s[8..]), height: be16(&s[10..]) }).collect();
                Ok(Outcome::ExtResize { width: r.w, height: r.h, reason: r.x, status: r.y, screens })
            }
            ENC_DESKTOP_NAME => {
                let n = be32(&read_n(rd, 4)?) as usize;
                if n > 65536 {
                    return Err(bad("desktop name too long"));
                }
                let name = read_n(rd, n)?;
                Ok(Outcome::Name(String::from_utf8_lossy(&name).into_owned()))
            }
            ENC_QEMU_EXT_KEY => Ok(Outcome::QemuKeys),
            ENC_FENCE | ENC_CONTINUOUS_UPDATES | ENC_EXT_CLIPBOARD => Ok(Outcome::Ignored),
            other => Err(bad(&format!("the server used encoding {other}, which was not asked for"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fb() -> Mutex<Framebuffer> {
        let f = Framebuffer::new(32, 32);
        Mutex::new(f)
    }

    #[test]
    fn raw_rre_corre_copyrect() {
        let px = Pixels::new(PixelFormat::rgb888());
        let mut d = Decoders::default();
        let f = fb();
        let data: Vec<u8> = (0..4).flat_map(|_| [10u8, 20, 30, 0]).collect();
        d.rect(&mut &data[..], ENC_RAW, Rect::new(0, 0, 2, 2), &px, &f).unwrap();
        assert_eq!(&f.lock().unwrap().data[0..4], &[30, 20, 10, 255]);

        let mut rre = vec![0, 0, 0, 1, 0, 0, 255, 0];
        rre.extend_from_slice(&[255, 0, 0, 0]);
        rre.extend_from_slice(&[0, 1, 0, 1, 0, 1, 0, 1]);
        d.rect(&mut &rre[..], ENC_RRE, Rect::new(4, 4, 3, 3), &px, &f).unwrap();
        {
            let g = f.lock().unwrap();
            let at = |x: usize, y: usize| g.data[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4].to_vec();
            assert_eq!(at(4, 4), vec![255, 0, 0, 255]);
            assert_eq!(at(5, 5), vec![0, 0, 255, 255]);
        }
        let mut corre = vec![0, 0, 0, 1, 0, 255, 0, 0];
        corre.extend_from_slice(&[0, 0, 255, 0, 0, 0, 1, 1]);
        d.rect(&mut &corre[..], ENC_CORRE, Rect::new(10, 10, 2, 2), &px, &f).unwrap();
        d.rect(&mut &[0u8, 10, 0, 10][..], ENC_COPYRECT, Rect::new(20, 20, 2, 2), &px, &f).unwrap();
        let g = f.lock().unwrap();
        assert_eq!(&g.data[(20 * 32 + 20) * 4..(20 * 32 + 20) * 4 + 4], &[255, 0, 0, 255]);
        assert_eq!(&g.data[(21 * 32 + 21) * 4..(21 * 32 + 21) * 4 + 4], &[0, 255, 0, 255]);
    }

    #[test]
    fn rich_and_x_cursor() {
        let px = Pixels::new(PixelFormat::rgb888());
        let mut d = Decoders::default();
        let f = fb();
        let mut data = vec![0u8, 0, 255, 0, 0, 255, 0, 0];
        data.push(0b1000_0000);
        match d.rect(&mut &data[..], ENC_RICH_CURSOR, Rect::new(1, 0, 2, 1), &px, &f).unwrap() {
            Outcome::Cursor(c) => {
                assert_eq!(c.hot_x, 1);
                assert_eq!(&c.rgba, &[255, 0, 0, 255, 0, 255, 0, 0]);
            }
            other => panic!("{other:?}"),
        }
        let x = [255u8, 255, 255, 0, 0, 0, 0b0100_0000, 0b1100_0000];
        match d.rect(&mut &x[..], ENC_X_CURSOR, Rect::new(0, 0, 2, 1), &px, &f).unwrap() {
            Outcome::Cursor(c) => assert_eq!(&c.rgba, &[0, 0, 0, 255, 255, 255, 255, 255]),
            other => panic!("{other:?}"),
        }
    }
}
