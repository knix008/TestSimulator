//! RFB (Remote Framebuffer) protocol constants, the pixel format and small wire helpers.
//! Numbers follow the community RFB specification (rfbproto).

use std::io::{self, Read};

// ── protocol versions
pub const VERSION_33: &[u8; 12] = b"RFB 003.003\n";
pub const VERSION_37: &[u8; 12] = b"RFB 003.007\n";
pub const VERSION_38: &[u8; 12] = b"RFB 003.008\n";

// ── security types
pub const SEC_INVALID: u8 = 0;
pub const SEC_NONE: u8 = 1;
pub const SEC_VNC: u8 = 2;
pub const SEC_RA2: u8 = 5;
pub const SEC_RA2NE: u8 = 6;
pub const SEC_TIGHT: u8 = 16;
pub const SEC_VENCRYPT: u8 = 19;
pub const SEC_RA2_256: u8 = 129;
pub const SEC_RA2NE_256: u8 = 130;

// VeNCrypt sub-types
pub const VENCRYPT_PLAIN: u32 = 256;
pub const VENCRYPT_TLS_NONE: u32 = 257;
pub const VENCRYPT_TLS_VNC: u32 = 258;
pub const VENCRYPT_TLS_PLAIN: u32 = 259;
pub const VENCRYPT_X509_NONE: u32 = 260;
pub const VENCRYPT_X509_VNC: u32 = 261;
pub const VENCRYPT_X509_PLAIN: u32 = 262;

// ── client → server messages
pub const C_SET_PIXEL_FORMAT: u8 = 0;
pub const C_SET_ENCODINGS: u8 = 2;
pub const C_FB_UPDATE_REQUEST: u8 = 3;
pub const C_KEY_EVENT: u8 = 4;
pub const C_POINTER_EVENT: u8 = 5;
pub const C_CLIENT_CUT_TEXT: u8 = 6;
pub const C_TEXT_CHAT: u8 = 11;
pub const C_FILE_LIST_REQUEST: u8 = 130;
pub const C_FILE_DOWNLOAD_REQUEST: u8 = 131;
pub const C_FILE_UPLOAD_REQUEST: u8 = 132;
pub const C_FILE_UPLOAD_DATA: u8 = 133;
pub const C_FILE_DOWNLOAD_CANCEL: u8 = 134;
pub const C_FILE_UPLOAD_FAILED: u8 = 135;
pub const C_FILE_CREATE_DIR: u8 = 136;
/// Our own file transfer additions (advertised with the vendor "MYVN"): rename and delete.
pub const C_FILE_RENAME: u8 = 137;
pub const C_FILE_DELETE: u8 = 138;
pub const C_ENABLE_CONTINUOUS_UPDATES: u8 = 150;
pub const C_FENCE: u8 = 248;
pub const C_SET_DESKTOP_SIZE: u8 = 251;
pub const C_QEMU: u8 = 255;

// ── server → client messages
pub const S_FB_UPDATE: u8 = 0;
pub const S_SET_COLOUR_MAP: u8 = 1;
pub const S_BELL: u8 = 2;
pub const S_SERVER_CUT_TEXT: u8 = 3;
pub const S_TEXT_CHAT: u8 = 11;
pub const S_FILE_LIST_DATA: u8 = 130;
pub const S_FILE_DOWNLOAD_DATA: u8 = 131;
pub const S_FILE_UPLOAD_CANCEL: u8 = 132;
pub const S_FILE_DOWNLOAD_FAILED: u8 = 133;
/// Answer to rename / delete / create folder (our addition): u8 type, u8 ok, u16 len, message.
pub const S_FILE_ACTION_RESULT: u8 = 134;
pub const S_END_OF_CONTINUOUS_UPDATES: u8 = 150;
pub const S_FENCE: u8 = 248;

// ── encodings
pub const ENC_RAW: i32 = 0;
pub const ENC_COPYRECT: i32 = 1;
pub const ENC_RRE: i32 = 2;
pub const ENC_CORRE: i32 = 4;
pub const ENC_HEXTILE: i32 = 5;
pub const ENC_ZLIB: i32 = 6;
pub const ENC_TIGHT: i32 = 7;
pub const ENC_ZLIBHEX: i32 = 8;
pub const ENC_TRLE: i32 = 15;
pub const ENC_ZRLE: i32 = 16;
// pseudo-encodings
pub const ENC_COMPRESS_LEVEL_0: i32 = -256;
pub const ENC_COMPRESS_LEVEL_9: i32 = -247;
pub const ENC_QEMU_EXT_KEY: i32 = -258;
pub const ENC_QUALITY_LEVEL_0: i32 = -32;
pub const ENC_QUALITY_LEVEL_9: i32 = -23;
pub const ENC_X_CURSOR: i32 = -240;
pub const ENC_RICH_CURSOR: i32 = -239;
pub const ENC_POINTER_POS: i32 = -232;
pub const ENC_LAST_RECT: i32 = -224;
pub const ENC_DESKTOP_SIZE: i32 = -223;
pub const ENC_DESKTOP_NAME: i32 = -307;
pub const ENC_EXT_DESKTOP_SIZE: i32 = -308;
pub const ENC_FENCE: i32 = -312;
pub const ENC_CONTINUOUS_UPDATES: i32 = -313;
pub const ENC_EXT_CLIPBOARD: i32 = 0xC0A1E5CEu32 as i32;
/// Our own extension: a viewer that lists it learns (from an answer rectangle whose x carries
/// 1 = file transfer, 2 = changing files, 4 = chat) that this server takes the file transfer and
/// chat messages outside Tight security too.
pub const ENC_MYVNC_EXT: i32 = 0x4D59_5645;

/// Every real encoding this server can send, in its default order of preference.
pub const ENCODINGS: &[(i32, &str)] = &[
    (ENC_TIGHT, "Tight"),
    (ENC_ZRLE, "ZRLE"),
    (ENC_TRLE, "TRLE"),
    (ENC_HEXTILE, "Hextile"),
    (ENC_ZLIB, "Zlib"),
    (ENC_CORRE, "CoRRE"),
    (ENC_RRE, "RRE"),
    (ENC_COPYRECT, "CopyRect"),
    (ENC_RAW, "Raw"),
];

pub fn encoding_name(encoding: i32) -> String {
    if let Some((_, name)) = ENCODINGS.iter().find(|(e, _)| *e == encoding) {
        return (*name).to_string();
    }
    match encoding {
        ENC_ZLIBHEX => "ZlibHex".into(),
        ENC_COMPRESS_LEVEL_0..=ENC_COMPRESS_LEVEL_9 => format!("CompressLevel{}", encoding - ENC_COMPRESS_LEVEL_0),
        ENC_QUALITY_LEVEL_0..=ENC_QUALITY_LEVEL_9 => format!("QualityLevel{}", encoding - ENC_QUALITY_LEVEL_0),
        ENC_QEMU_EXT_KEY => "QEMUExtendedKeyEvent".into(),
        ENC_X_CURSOR => "XCursor".into(),
        ENC_RICH_CURSOR => "Cursor".into(),
        ENC_POINTER_POS => "PointerPos".into(),
        ENC_LAST_RECT => "LastRect".into(),
        ENC_DESKTOP_SIZE => "DesktopSize".into(),
        ENC_DESKTOP_NAME => "DesktopName".into(),
        ENC_EXT_DESKTOP_SIZE => "ExtendedDesktopSize".into(),
        ENC_FENCE => "Fence".into(),
        ENC_CONTINUOUS_UPDATES => "ContinuousUpdates".into(),
        ENC_EXT_CLIPBOARD => "ExtendedClipboard".into(),
        ENC_MYVNC_EXT => "MyVNCExtensions".into(),
        other => format!("{other}"),
    }
}

/// A rectangle in framebuffer pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Rect {
    pub x: u16,
    pub y: u16,
    pub w: u16,
    pub h: u16,
}

impl Rect {
    pub const fn new(x: u16, y: u16, w: u16, h: u16) -> Self {
        Rect { x, y, w, h }
    }
    pub fn is_empty(&self) -> bool {
        self.w == 0 || self.h == 0
    }
    pub fn area(&self) -> u32 {
        self.w as u32 * self.h as u32
    }
    pub fn right(&self) -> u32 {
        self.x as u32 + self.w as u32
    }
    pub fn bottom(&self) -> u32 {
        self.y as u32 + self.h as u32
    }
    pub fn intersect(&self, other: &Rect) -> Rect {
        let x0 = self.x.max(other.x) as u32;
        let y0 = self.y.max(other.y) as u32;
        let x1 = self.right().min(other.right());
        let y1 = self.bottom().min(other.bottom());
        if x1 <= x0 || y1 <= y0 {
            return Rect::default();
        }
        Rect::new(x0 as u16, y0 as u16, (x1 - x0) as u16, (y1 - y0) as u16)
    }
    pub fn union(&self, other: &Rect) -> Rect {
        if self.is_empty() {
            return *other;
        }
        if other.is_empty() {
            return *self;
        }
        let x0 = self.x.min(other.x);
        let y0 = self.y.min(other.y);
        let x1 = self.right().max(other.right());
        let y1 = self.bottom().max(other.bottom());
        Rect::new(x0, y0, (x1 - x0 as u32) as u16, (y1 - y0 as u32) as u16)
    }
}

/// The client's pixel format (SetPixelFormat).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PixelFormat {
    pub bpp: u8,
    pub depth: u8,
    pub big_endian: bool,
    pub true_color: bool,
    pub red_max: u16,
    pub green_max: u16,
    pub blue_max: u16,
    pub red_shift: u8,
    pub green_shift: u8,
    pub blue_shift: u8,
}

impl PixelFormat {
    /// The server's own format: 32 bits, depth 24, little endian, 0x00RRGGBB (bytes B, G, R, X).
    pub const fn rgb888() -> Self {
        PixelFormat { bpp: 32, depth: 24, big_endian: false, true_color: true, red_max: 255, green_max: 255, blue_max: 255, red_shift: 16, green_shift: 8, blue_shift: 0 }
    }
    pub const fn rgb565() -> Self {
        PixelFormat { bpp: 16, depth: 16, big_endian: false, true_color: true, red_max: 31, green_max: 63, blue_max: 31, red_shift: 11, green_shift: 5, blue_shift: 0 }
    }
    pub const fn bgr233() -> Self {
        PixelFormat { bpp: 8, depth: 8, big_endian: false, true_color: true, red_max: 7, green_max: 7, blue_max: 3, red_shift: 0, green_shift: 3, blue_shift: 6 }
    }
    pub fn bytes_per_pixel(&self) -> usize {
        (self.bpp as usize / 8).max(1)
    }
    pub fn is_rgb888_le(&self) -> bool {
        self.bpp == 32 && self.true_color && !self.big_endian && self.red_max == 255 && self.green_max == 255 && self.blue_max == 255 && self.red_shift == 16 && self.green_shift == 8 && self.blue_shift == 0
    }
    pub fn write(&self, out: &mut Vec<u8>) {
        out.extend_from_slice(&[self.bpp, self.depth, self.big_endian as u8, self.true_color as u8]);
        out.extend_from_slice(&self.red_max.to_be_bytes());
        out.extend_from_slice(&self.green_max.to_be_bytes());
        out.extend_from_slice(&self.blue_max.to_be_bytes());
        out.extend_from_slice(&[self.red_shift, self.green_shift, self.blue_shift, 0, 0, 0]);
    }
    pub fn parse(b: &[u8]) -> PixelFormat {
        PixelFormat {
            bpp: b[0],
            depth: b[1],
            big_endian: b[2] != 0,
            true_color: b[3] != 0,
            red_max: u16::from_be_bytes([b[4], b[5]]),
            green_max: u16::from_be_bytes([b[6], b[7]]),
            blue_max: u16::from_be_bytes([b[8], b[9]]),
            red_shift: b[10],
            green_shift: b[11],
            blue_shift: b[12],
        }
    }
    /// A format the server can produce: 8, 16 or 32 bits per pixel, sensible channel sizes.
    pub fn is_valid(&self) -> bool {
        matches!(self.bpp, 8 | 16 | 32)
            && (!self.true_color || (self.red_max > 0 && self.green_max > 0 && self.blue_max > 0))
            && (self.red_shift as u32) < self.bpp as u32
            && (self.green_shift as u32) < self.bpp as u32
            && (self.blue_shift as u32) < self.bpp as u32
    }
}

// ── writing helpers
pub trait PutBe {
    fn u8(&mut self, v: u8);
    fn u16(&mut self, v: u16);
    fn u32(&mut self, v: u32);
    fn i32(&mut self, v: i32);
    fn rect_header(&mut self, r: Rect, encoding: i32);
}

impl PutBe for Vec<u8> {
    fn u8(&mut self, v: u8) {
        self.push(v);
    }
    fn u16(&mut self, v: u16) {
        self.extend_from_slice(&v.to_be_bytes());
    }
    fn u32(&mut self, v: u32) {
        self.extend_from_slice(&v.to_be_bytes());
    }
    fn i32(&mut self, v: i32) {
        self.extend_from_slice(&v.to_be_bytes());
    }
    fn rect_header(&mut self, r: Rect, encoding: i32) {
        self.u16(r.x);
        self.u16(r.y);
        self.u16(r.w);
        self.u16(r.h);
        self.i32(encoding);
    }
}

pub fn be16(b: &[u8]) -> u16 {
    u16::from_be_bytes([b[0], b[1]])
}
pub fn be32(b: &[u8]) -> u32 {
    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
}

pub fn read_u8(r: &mut impl Read) -> io::Result<u8> {
    let mut b = [0u8; 1];
    r.read_exact(&mut b)?;
    Ok(b[0])
}
pub fn read_u16(r: &mut impl Read) -> io::Result<u16> {
    let mut b = [0u8; 2];
    r.read_exact(&mut b)?;
    Ok(u16::from_be_bytes(b))
}
pub fn read_u32(r: &mut impl Read) -> io::Result<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b)?;
    Ok(u32::from_be_bytes(b))
}
pub fn read_vec(r: &mut impl Read, n: usize) -> io::Result<Vec<u8>> {
    let mut v = vec![0u8; n];
    r.read_exact(&mut v)?;
    Ok(v)
}

/// Latin-1 bytes → text (legacy cut text).
pub fn latin1_to_string(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| b as char).collect()
}
/// Text → Latin-1 (characters outside Latin-1 become '?').
pub fn string_to_latin1(text: &str) -> Vec<u8> {
    text.chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect()
}
