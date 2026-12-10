//! Reading the server's pixels (in the format this client asked for) into RGBA.
//!
//! PIXEL is bits-per-pixel / 8 bytes; CPIXEL (TRLE, ZRLE) drops the unused byte of 32-bit
//! true-colour formats; TPIXEL (Tight) is three bytes R, G, B for 24-bit colour.

use crate::proto::PixelFormat;

/// The colour depths a person can pick, as in classic viewers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ColorLevel {
    /// 24-bit colour in 32 bits.
    #[default]
    Full,
    /// 16 bits (5-6-5).
    Medium,
    /// 8 bits (3-3-2).
    Low,
    /// 8 bits through the server's colour map (palette).
    Palette,
}

impl ColorLevel {
    pub fn format(self) -> PixelFormat {
        match self {
            ColorLevel::Full => PixelFormat::rgb888(),
            ColorLevel::Medium => PixelFormat::rgb565(),
            ColorLevel::Low => PixelFormat::bgr233(),
            ColorLevel::Palette => PixelFormat { true_color: false, ..PixelFormat::bgr233() },
        }
    }
}

pub struct Pixels {
    pub pf: PixelFormat,
    /// Bytes of one PIXEL.
    pub bytes: usize,
    cpixel: Option<bool>,
    tight24: bool,
    fast: bool,
    red: Vec<u8>,
    green: Vec<u8>,
    blue: Vec<u8>,
    pub colour_map: Vec<[u8; 4]>,
}

fn scale_table(max: u16) -> Vec<u8> {
    let max = max.max(1) as u32;
    (0..=max).map(|v| ((v * 255 + max / 2) / max) as u8).collect()
}

impl Pixels {
    pub fn new(pf: PixelFormat) -> Pixels {
        let top = |max: u16, shift: u8| shift as u32 + (32 - (max as u32).leading_zeros());
        let cpixel = if pf.bpp == 32 && pf.depth <= 24 && pf.true_color {
            let low = top(pf.red_max, pf.red_shift).max(top(pf.green_max, pf.green_shift)).max(top(pf.blue_max, pf.blue_shift)) <= 24;
            let high = pf.red_shift >= 8 && pf.green_shift >= 8 && pf.blue_shift >= 8;
            if low {
                Some(true)
            } else if high {
                Some(false)
            } else {
                None
            }
        } else {
            None
        };
        let tight24 = pf.bpp == 32 && pf.depth == 24 && pf.true_color && pf.red_max == 255 && pf.green_max == 255 && pf.blue_max == 255;
        // A grey ramp until the server sends its colour map.
        let colour_map = (0..256u32).map(|i| [i as u8, i as u8, i as u8, 255]).collect();
        Pixels { pf, bytes: pf.bytes_per_pixel(), cpixel, tight24, fast: pf.is_rgb888_le(), red: scale_table(pf.red_max), green: scale_table(pf.green_max), blue: scale_table(pf.blue_max), colour_map }
    }

    /// SetColourMapEntries: 16-bit channels.
    pub fn set_colours(&mut self, first: usize, colours: &[[u16; 3]]) {
        for (i, c) in colours.iter().enumerate() {
            if let Some(slot) = self.colour_map.get_mut(first + i) {
                *slot = [(c[0] >> 8) as u8, (c[1] >> 8) as u8, (c[2] >> 8) as u8, 255];
            }
        }
    }

    fn value(&self, b: &[u8]) -> u32 {
        match self.bytes {
            1 => b[0] as u32,
            2 => {
                if self.pf.big_endian {
                    u16::from_be_bytes([b[0], b[1]]) as u32
                } else {
                    u16::from_le_bytes([b[0], b[1]]) as u32
                }
            }
            _ => {
                if self.pf.big_endian {
                    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
                } else {
                    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
                }
            }
        }
    }

    /// A pixel value → RGBA.
    pub fn rgba_of(&self, v: u32) -> [u8; 4] {
        if !self.pf.true_color {
            return self.colour_map[(v & 0xff) as usize];
        }
        let pf = &self.pf;
        let ch = |shift: u8, max: u16, table: &[u8]| table[((v >> shift) & max as u32).min(max as u32) as usize];
        [ch(pf.red_shift, pf.red_max, &self.red), ch(pf.green_shift, pf.green_max, &self.green), ch(pf.blue_shift, pf.blue_max, &self.blue), 255]
    }

    /// One PIXEL (self.bytes bytes) → RGBA.
    #[inline]
    pub fn pixel(&self, b: &[u8]) -> [u8; 4] {
        if self.fast {
            return [b[2], b[1], b[0], 255];
        }
        self.rgba_of(self.value(b))
    }

    pub fn cpixel_len(&self) -> usize {
        if self.cpixel.is_some() {
            3
        } else {
            self.bytes
        }
    }

    /// One CPIXEL → RGBA.
    #[inline]
    pub fn cpixel(&self, b: &[u8]) -> [u8; 4] {
        match self.cpixel {
            None => self.pixel(b),
            Some(low) => {
                if self.fast {
                    return [b[2], b[1], b[0], 255];
                }
                // The three bytes are the pixel's low (or high) bytes in the pixel's byte order.
                let take_first = low != self.pf.big_endian;
                let mut full = [0u8; 4];
                if take_first {
                    full[0..3].copy_from_slice(&b[0..3]);
                } else {
                    full[1..4].copy_from_slice(&b[0..3]);
                }
                self.rgba_of(self.value(&full))
            }
        }
    }

    pub fn tpixel_len(&self) -> usize {
        if self.tight24 {
            3
        } else {
            self.bytes
        }
    }

    /// One TPIXEL → RGBA.
    #[inline]
    pub fn tpixel(&self, b: &[u8]) -> [u8; 4] {
        if self.tight24 {
            [b[0], b[1], b[2], 255]
        } else {
            self.pixel(b)
        }
    }

    pub fn tight_rgb24(&self) -> bool {
        self.tight24
    }

    /// A whole row of PIXELs → RGBA.
    pub fn row(&self, src: &[u8], out: &mut [u8]) {
        if self.fast {
            for (s, d) in src.chunks_exact(4).zip(out.chunks_exact_mut(4)) {
                d[0] = s[2];
                d[1] = s[1];
                d[2] = s[0];
                d[3] = 255;
            }
            return;
        }
        for (s, d) in src.chunks_exact(self.bytes).zip(out.chunks_exact_mut(4)) {
            d.copy_from_slice(&self.pixel(s));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_read_back() {
        let p = Pixels::new(PixelFormat::rgb888());
        assert_eq!(p.pixel(&[0x30, 0x20, 0x10, 0]), [0x10, 0x20, 0x30, 255]);
        assert_eq!(p.cpixel_len(), 3);
        assert_eq!(p.cpixel(&[0x30, 0x20, 0x10]), [0x10, 0x20, 0x30, 255]);
        assert_eq!(p.tpixel(&[1, 2, 3]), [1, 2, 3, 255]);

        let p = Pixels::new(PixelFormat::rgb565());
        // Pure red in 5-6-5, little endian.
        let v: u16 = 31 << 11;
        assert_eq!(p.pixel(&v.to_le_bytes()), [255, 0, 0, 255]);
        assert_eq!(p.cpixel_len(), 2);

        let p = Pixels::new(PixelFormat::bgr233());
        // Blue is the top two bits.
        assert_eq!(p.pixel(&[0b11_000_000]), [0, 0, 255, 255]);

        let be = PixelFormat { big_endian: true, ..PixelFormat::rgb888() };
        let p = Pixels::new(be);
        assert_eq!(p.pixel(&[0, 0x10, 0x20, 0x30]), [0x10, 0x20, 0x30, 255]);
        assert_eq!(p.cpixel(&[0x10, 0x20, 0x30]), [0x10, 0x20, 0x30, 255]);
    }

    #[test]
    fn colour_map() {
        let mut p = Pixels::new(ColorLevel::Palette.format());
        p.set_colours(5, &[[0xffff, 0x8000, 0]]);
        assert_eq!(p.pixel(&[5]), [255, 128, 0, 255]);
    }
}
