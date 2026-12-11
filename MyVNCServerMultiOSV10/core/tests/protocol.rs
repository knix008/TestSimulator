//! End-to-end tests over real TCP: a small viewer written here talks to the server running on the
//! test picture. Every encoding is decoded and compared pixel by pixel with the server's picture;
//! every security type, input, clipboard, chat, file transfer, access rules and the web port are used.

use flate2::{Decompress, FlushDecompress};
use myvnc_core::config::{hash_password, new_salt, AccessRule, Config, Permissions, User};
use myvnc_core::identity::Identity;
use myvnc_core::platform::test as tp;
use myvnc_core::proto::*;
use myvnc_core::security::{rsaaes, vncauth};
use myvnc_core::server::Server;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

static LOCK: Mutex<()> = Mutex::new(());

fn config() -> Config {
    Config {
        capture: "test".into(),
        port: 0,
        http_port: 0,
        ipv6: false,
        loopback_only: true,
        password: vncauth::obscure("secret"),
        view_password: vncauth::obscure("viewonly"),
        poll_ms: 5,
        max_fps: 120,
        ..Config::default()
    }
}

fn server(cfg: Config) -> Arc<Server> {
    tp::FROZEN.store(true, std::sync::atomic::Ordering::Relaxed);
    let s = Server::new(None, cfg, Identity::ephemeral(), None);
    s.start().expect("start");
    s
}

fn port(s: &Server) -> u16 {
    s.shared.bound.lock().unwrap().rfb_port
}

// ───────────────────────── a tiny viewer

trait Io: Read + Write {}
impl<T: Read + Write> Io for T {}

struct Viewer {
    s: Box<dyn Io>,
    pf: PixelFormat,
    w: u16,
    h: u16,
    fb: Vec<u32>,
    zlib: Decompress,
    zrle: Decompress,
    tight: [Decompress; 4],
    pseudo: Vec<i32>,
    name: String,
}

fn rd(s: &mut dyn Io, n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    s.read_exact(&mut v).unwrap();
    v
}
fn u8_(s: &mut dyn Io) -> u8 {
    rd(s, 1)[0]
}
fn u16_(s: &mut dyn Io) -> u16 {
    be16(&rd(s, 2))
}
fn u32_(s: &mut dyn Io) -> u32 {
    be32(&rd(s, 4))
}

fn tcp(port: u16) -> TcpStream {
    let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    s
}

/// Version exchange; returns the security types offered (3.8).
fn hello(s: &mut dyn Io) -> Vec<u8> {
    assert_eq!(&rd(s, 12), VERSION_38);
    s.write_all(VERSION_38).unwrap();
    let n = u8_(s) as usize;
    if n == 0 {
        let len = u32_(s) as usize;
        panic!("refused: {}", String::from_utf8_lossy(&rd(s, len)));
    }
    rd(s, n)
}

fn vnc_auth(s: &mut dyn Io, password: &str) {
    let c: [u8; 16] = rd(s, 16).try_into().unwrap();
    s.write_all(&vncauth::response(password, &c)).unwrap();
}

fn result(s: &mut dyn Io) -> Result<(), String> {
    match u32_(s) {
        0 => Ok(()),
        _ => {
            let len = u32_(s) as usize;
            Err(String::from_utf8_lossy(&rd(s, len)).into_owned())
        }
    }
}

impl Viewer {
    fn init(mut s: Box<dyn Io>, tight_caps: bool) -> Viewer {
        s.write_all(&[1]).unwrap();
        let w = u16_(&mut *s);
        let h = u16_(&mut *s);
        let pf = PixelFormat::parse(&rd(&mut *s, 16));
        let n = u32_(&mut *s) as usize;
        let name = String::from_utf8_lossy(&rd(&mut *s, n)).into_owned();
        if tight_caps {
            let a = u16_(&mut *s) as usize;
            let b = u16_(&mut *s) as usize;
            let c = u16_(&mut *s) as usize;
            u16_(&mut *s);
            rd(&mut *s, (a + b + c) * 16);
        }
        Viewer { s, pf, w, h, fb: vec![0; w as usize * h as usize], zlib: Decompress::new(true), zrle: Decompress::new(true), tight: [Decompress::new(true), Decompress::new(true), Decompress::new(true), Decompress::new(true)], pseudo: Vec::new(), name }
    }

    fn connect(port: u16, password: &str) -> Viewer {
        let mut s: Box<dyn Io> = Box::new(tcp(port));
        let types = hello(&mut *s);
        assert!(types.contains(&SEC_VNC), "{types:?}");
        s.write_all(&[SEC_VNC]).unwrap();
        vnc_auth(&mut *s, password);
        result(&mut *s).unwrap();
        Viewer::init(s, false)
    }

    fn set_pf(&mut self, pf: PixelFormat) {
        let mut m = vec![C_SET_PIXEL_FORMAT, 0, 0, 0];
        pf.write(&mut m);
        self.s.write_all(&m).unwrap();
        self.pf = pf;
    }

    fn set_encodings(&mut self, list: &[i32]) {
        let mut m = vec![C_SET_ENCODINGS, 0];
        m.u16(list.len() as u16);
        for e in list {
            m.i32(*e);
        }
        self.s.write_all(&m).unwrap();
    }

    fn request(&mut self, incremental: bool) {
        let mut m = vec![C_FB_UPDATE_REQUEST, incremental as u8];
        m.u16(0);
        m.u16(0);
        m.u16(self.w);
        m.u16(self.h);
        self.s.write_all(&m).unwrap();
    }

    fn pixel(&mut self) -> u32 {
        let bpp = self.pf.bytes_per_pixel();
        let b = rd(&mut *self.s, bpp);
        self.to_rgb(&b)
    }

    fn to_rgb(&self, b: &[u8]) -> u32 {
        let v = match b.len() {
            1 => b[0] as u32,
            2 => if self.pf.big_endian { u16::from_be_bytes([b[0], b[1]]) as u32 } else { u16::from_le_bytes([b[0], b[1]]) as u32 },
            3 => u32::from_le_bytes([b[0], b[1], b[2], 0]),
            _ => if self.pf.big_endian { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) },
        };
        let pf = &self.pf;
        let c = |shift: u8, max: u16| (((v >> shift) & max as u32) * 255 / max as u32) & 255;
        (c(pf.red_shift, pf.red_max) << 16) | (c(pf.green_shift, pf.green_max) << 8) | c(pf.blue_shift, pf.blue_max)
    }

    fn cpixel(&self, data: &[u8], at: &mut usize) -> u32 {
        let n = if self.pf.bpp == 32 && self.pf.depth <= 24 && self.pf.true_color { 3 } else { self.pf.bytes_per_pixel() };
        let b = &data[*at..*at + n];
        *at += n;
        self.to_rgb(b)
    }

    fn tpixel(&self, data: &[u8], at: &mut usize) -> u32 {
        if self.pf.bpp == 32 && self.pf.depth == 24 && self.pf.red_max == 255 {
            let v = ((data[*at] as u32) << 16) | ((data[*at + 1] as u32) << 8) | data[*at + 2] as u32;
            *at += 3;
            v
        } else {
            let n = self.pf.bytes_per_pixel();
            let v = self.to_rgb(&data[*at..*at + n]);
            *at += n;
            v
        }
    }

    fn put(&mut self, x: usize, y: usize, rgb: u32) {
        self.fb[y * self.w as usize + x] = rgb;
    }

    fn fill(&mut self, x: usize, y: usize, w: usize, h: usize, rgb: u32) {
        for yy in y..y + h {
            for xx in x..x + w {
                self.put(xx, yy, rgb);
            }
        }
    }

    fn inflate(z: &mut Decompress, data: &[u8], size_hint: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(size_hint + 1024);
        let mut input = data;
        loop {
            if out.capacity() - out.len() < 1024 {
                out.reserve(out.capacity().max(4096));
            }
            let before = z.total_in();
            z.decompress_vec(input, &mut out, FlushDecompress::Sync).unwrap();
            input = &input[(z.total_in() - before) as usize..];
            if input.is_empty() && out.capacity() - out.len() >= 1024 {
                break;
            }
        }
        out
    }

    fn compact_len(&mut self) -> usize {
        let mut n = 0usize;
        for i in 0..3 {
            let b = u8_(&mut *self.s) as usize;
            n |= (b & if i == 2 { 0xff } else { 0x7f }) << (7 * i);
            if i == 2 || b & 0x80 == 0 {
                break;
            }
        }
        n
    }

    fn rle_tiles(&mut self, data: &[u8], x: usize, y: usize, w: usize, h: usize, tile: usize) {
        let mut at = 0;
        let mut ty = y;
        while ty < y + h {
            let th = tile.min(y + h - ty);
            let mut tx = x;
            while tx < x + w {
                let tw = tile.min(x + w - tx);
                let sub = data[at];
                at += 1;
                match sub {
                    0 => {
                        for yy in 0..th {
                            for xx in 0..tw {
                                let c = self.cpixel(data, &mut at);
                                self.put(tx + xx, ty + yy, c);
                            }
                        }
                    }
                    1 => {
                        let c = self.cpixel(data, &mut at);
                        self.fill(tx, ty, tw, th, c);
                    }
                    2..=16 => {
                        let pal: Vec<u32> = (0..sub).map(|_| self.cpixel(data, &mut at)).collect();
                        let bits = if sub <= 2 { 1 } else if sub <= 4 { 2 } else { 4 };
                        for yy in 0..th {
                            let mut bitpos = 0;
                            for xx in 0..tw {
                                let byte = data[at + bitpos / 8];
                                let shift = 8 - bits - (bitpos % 8);
                                let idx = (byte >> shift) & ((1 << bits) - 1);
                                self.put(tx + xx, ty + yy, pal[idx as usize]);
                                bitpos += bits;
                            }
                            at += (tw * bits).div_ceil(8);
                        }
                    }
                    128 | 130..=255 => {
                        let pal: Vec<u32> = if sub == 128 { Vec::new() } else { (0..sub - 128).map(|_| self.cpixel(data, &mut at)).collect() };
                        let mut i = 0;
                        while i < tw * th {
                            let (c, run) = if sub == 128 {
                                let c = self.cpixel(data, &mut at);
                                let mut run = 1;
                                loop {
                                    let b = data[at] as usize;
                                    at += 1;
                                    run += b;
                                    if b != 255 {
                                        break;
                                    }
                                }
                                (c, run)
                            } else {
                                let idx = data[at];
                                at += 1;
                                let mut run = 1;
                                if idx & 128 != 0 {
                                    loop {
                                        let b = data[at] as usize;
                                        at += 1;
                                        run += b;
                                        if b != 255 {
                                            break;
                                        }
                                    }
                                }
                                (pal[(idx & 127) as usize], run)
                            };
                            for k in i..i + run {
                                self.put(tx + k % tw, ty + k / tw, c);
                            }
                            i += run;
                        }
                    }
                    other => panic!("bad RLE sub-encoding {other}"),
                }
                tx += tw;
            }
            ty += th;
        }
    }

    /// Reads one FramebufferUpdate into the framebuffer. Returns the number of real rectangles.
    fn read_update(&mut self) -> usize {
        loop {
            let t = u8_(&mut *self.s);
            match t {
                S_FB_UPDATE => break,
                S_SET_COLOUR_MAP => {
                    u8_(&mut *self.s);
                    u16_(&mut *self.s);
                    let n = u16_(&mut *self.s) as usize;
                    rd(&mut *self.s, n * 6);
                }
                S_END_OF_CONTINUOUS_UPDATES => {}
                S_FENCE => {
                    rd(&mut *self.s, 7);
                    let n = u8_(&mut *self.s) as usize;
                    rd(&mut *self.s, n);
                }
                S_SERVER_CUT_TEXT => {
                    rd(&mut *self.s, 3);
                    let n = u32_(&mut *self.s) as i32;
                    rd(&mut *self.s, n.unsigned_abs() as usize);
                }
                other => panic!("unexpected message {other}"),
            }
        }
        u8_(&mut *self.s);
        let n = u16_(&mut *self.s);
        let mut real = 0;
        let mut i = 0u32;
        loop {
            if n != 0xffff && i >= n as u32 {
                break;
            }
            i += 1;
            let x = u16_(&mut *self.s) as usize;
            let y = u16_(&mut *self.s) as usize;
            let w = u16_(&mut *self.s) as usize;
            let h = u16_(&mut *self.s) as usize;
            let enc = u32_(&mut *self.s) as i32;
            match enc {
                ENC_LAST_RECT => break,
                ENC_RAW => {
                    for yy in 0..h {
                        for xx in 0..w {
                            let c = self.pixel();
                            self.put(x + xx, y + yy, c);
                        }
                    }
                }
                ENC_RRE | ENC_CORRE => {
                    let subs = u32_(&mut *self.s);
                    let bg = self.pixel();
                    self.fill(x, y, w, h, bg);
                    for _ in 0..subs {
                        let c = self.pixel();
                        let (sx, sy, sw, sh) = if enc == ENC_RRE { (u16_(&mut *self.s) as usize, u16_(&mut *self.s) as usize, u16_(&mut *self.s) as usize, u16_(&mut *self.s) as usize) } else { let b = rd(&mut *self.s, 4); (b[0] as usize, b[1] as usize, b[2] as usize, b[3] as usize) };
                        self.fill(x + sx, y + sy, sw, sh, c);
                    }
                }
                ENC_HEXTILE => {
                    let (mut bg, mut fg) = (0u32, 0u32);
                    let mut ty = y;
                    while ty < y + h {
                        let th = 16.min(y + h - ty);
                        let mut tx = x;
                        while tx < x + w {
                            let tw = 16.min(x + w - tx);
                            let flags = u8_(&mut *self.s);
                            if flags & 1 != 0 {
                                for yy in 0..th {
                                    for xx in 0..tw {
                                        let c = self.pixel();
                                        self.put(tx + xx, ty + yy, c);
                                    }
                                }
                            } else {
                                if flags & 2 != 0 {
                                    bg = self.pixel();
                                }
                                if flags & 4 != 0 {
                                    fg = self.pixel();
                                }
                                self.fill(tx, ty, tw, th, bg);
                                if flags & 8 != 0 {
                                    let count = u8_(&mut *self.s);
                                    for _ in 0..count {
                                        let c = if flags & 16 != 0 { self.pixel() } else { fg };
                                        let xy = u8_(&mut *self.s);
                                        let wh = u8_(&mut *self.s);
                                        self.fill(tx + (xy >> 4) as usize, ty + (xy & 15) as usize, (wh >> 4) as usize + 1, (wh & 15) as usize + 1, c);
                                    }
                                }
                            }
                            tx += tw;
                        }
                        ty += th;
                    }
                }
                ENC_ZLIB => {
                    let len = u32_(&mut *self.s) as usize;
                    let data = rd(&mut *self.s, len);
                    let raw = Self::inflate(&mut self.zlib, &data, w * h * 4);
                    let bpp = self.pf.bytes_per_pixel();
                    for (k, px) in raw.chunks_exact(bpp).enumerate() {
                        let c = self.to_rgb(px);
                        self.put(x + k % w, y + k / w, c);
                    }
                }
                ENC_ZRLE => {
                    let len = u32_(&mut *self.s) as usize;
                    let data = rd(&mut *self.s, len);
                    let raw = Self::inflate(&mut self.zrle, &data, w * h * 4);
                    self.rle_tiles(&raw, x, y, w, h, 64);
                }
                ENC_TRLE => {
                    // Read tile by tile straight from the stream: collect enough bytes first.
                    let mut buf = Vec::new();
                    // TRLE has no length: read generously by decoding from a growing buffer.
                    let mut tmp = [0u8; 1];
                    let need = trle_size(self, x, y, w, h, &mut buf, &mut tmp);
                    let _ = need;
                    self.rle_tiles(&buf, x, y, w, h, 16);
                }
                ENC_TIGHT => {
                    let ctl = u8_(&mut *self.s);
                    if ctl == 0x80 {
                        let n = if self.pf.bpp == 32 && self.pf.depth == 24 { 3 } else { self.pf.bytes_per_pixel() };
                        let b = rd(&mut *self.s, n);
                        let mut at = 0;
                        let c = self.tpixel(&b, &mut at);
                        self.fill(x, y, w, h, c);
                    } else if ctl == 0x90 {
                        let n = self.compact_len();
                        rd(&mut *self.s, n);
                        self.pseudo.push(-9999);
                    } else {
                        let stream = ((ctl >> 4) & 3) as usize;
                        let mut palette = Vec::new();
                        let tlen = if self.pf.bpp == 32 && self.pf.depth == 24 { 3 } else { self.pf.bytes_per_pixel() };
                        if ctl & 0x40 != 0 {
                            let filter = u8_(&mut *self.s);
                            assert_eq!(filter, 1, "only the palette filter is used");
                            let count = u8_(&mut *self.s) as usize + 1;
                            let b = rd(&mut *self.s, count * tlen);
                            let mut at = 0;
                            for _ in 0..count {
                                palette.push(self.tpixel(&b, &mut at));
                            }
                        }
                        let size = if palette.len() == 2 { h * w.div_ceil(8) } else if !palette.is_empty() { w * h } else { w * h * tlen };
                        let data = if size < 12 {
                            rd(&mut *self.s, size)
                        } else {
                            let n = self.compact_len();
                            let z = rd(&mut *self.s, n);
                            Self::inflate(&mut self.tight[stream], &z, size)
                        };
                        assert_eq!(data.len(), size);
                        if palette.len() == 2 {
                            let row = w.div_ceil(8);
                            for yy in 0..h {
                                for xx in 0..w {
                                    let bit = (data[yy * row + xx / 8] >> (7 - xx % 8)) & 1;
                                    self.put(x + xx, y + yy, palette[bit as usize]);
                                }
                            }
                        } else if !palette.is_empty() {
                            for (k, idx) in data.iter().enumerate() {
                                self.put(x + k % w, y + k / w, palette[*idx as usize]);
                            }
                        } else {
                            let mut at = 0;
                            for k in 0..w * h {
                                let c = self.tpixel(&data, &mut at);
                                self.put(x + k % w, y + k / w, c);
                            }
                        }
                    }
                }
                ENC_RICH_CURSOR => {
                    rd(&mut *self.s, w * h * self.pf.bytes_per_pixel() + w.div_ceil(8) * h);
                    self.pseudo.push(enc);
                    continue;
                }
                ENC_X_CURSOR => {
                    if w * h > 0 {
                        rd(&mut *self.s, 6 + 2 * w.div_ceil(8) * h);
                    }
                    self.pseudo.push(enc);
                    continue;
                }
                ENC_EXT_DESKTOP_SIZE => {
                    let n = u8_(&mut *self.s) as usize;
                    rd(&mut *self.s, 3 + n * 16);
                    self.pseudo.push(enc);
                    self.pseudo.push(x as i32 * 1000 + y as i32);
                    continue;
                }
                ENC_DESKTOP_SIZE | ENC_POINTER_POS | ENC_QEMU_EXT_KEY => {
                    self.pseudo.push(enc);
                    continue;
                }
                other => panic!("unexpected encoding {other}"),
            }
            real += 1;
        }
        real
    }

    fn expected(&self) -> Vec<u32> {
        let f = tp::draw(0.0);
        (0..f.height).flat_map(|y| (0..f.width).map(move |x| (x, y))).map(|(x, y)| f.pixel(x, y)).collect()
    }

    /// The decoded picture equals the server's, allowing `tolerance` per channel (low-depth formats).
    fn assert_matches(&self, tolerance: i32) {
        let want = self.expected();
        let mut bad = 0;
        let mut first = None;
        for (i, (a, b)) in self.fb.iter().zip(want.iter()).enumerate() {
            let d = |s: u32| (((a >> s) & 255) as i32 - ((b >> s) & 255) as i32).abs();
            if d(16) > tolerance || d(8) > tolerance || d(0) > tolerance {
                bad += 1;
                first.get_or_insert((i % self.w as usize, i / self.w as usize, *a, *b));
            }
        }
        assert_eq!(bad, 0, "{bad} pixels differ; first at {first:x?}");
    }
}

/// Reads exactly the bytes of a TRLE rectangle by walking its tiles.
fn trle_size(v: &mut Viewer, _x: usize, _y: usize, w: usize, h: usize, buf: &mut Vec<u8>, _tmp: &mut [u8; 1]) -> usize {
    let cp = if v.pf.bpp == 32 && v.pf.depth <= 24 && v.pf.true_color { 3 } else { v.pf.bytes_per_pixel() };
    let take = |v: &mut Viewer, n: usize, buf: &mut Vec<u8>| -> Vec<u8> {
        let b = rd(&mut *v.s, n);
        buf.extend_from_slice(&b);
        b
    };
    let mut ty = 0;
    while ty < h {
        let th = 16.min(h - ty);
        let mut tx = 0;
        while tx < w {
            let tw = 16.min(w - tx);
            let sub = take(v, 1, buf)[0] as usize;
            match sub {
                0 => {
                    take(v, tw * th * cp, buf);
                }
                1 => {
                    take(v, cp, buf);
                }
                2..=16 => {
                    let bits = if sub <= 2 { 1 } else if sub <= 4 { 2 } else { 4 };
                    take(v, sub * cp + th * (tw * bits).div_ceil(8), buf);
                }
                128 | 130..=255 => {
                    if sub > 128 {
                        take(v, (sub - 128) * cp, buf);
                    }
                    let mut i = 0;
                    while i < tw * th {
                        let mut run = 1;
                        let long = if sub == 128 {
                            take(v, cp, buf);
                            true
                        } else {
                            take(v, 1, buf)[0] & 128 != 0
                        };
                        if long {
                            loop {
                                let b = take(v, 1, buf)[0] as usize;
                                run += b;
                                if b != 255 {
                                    break;
                                }
                            }
                        }
                        i += run;
                    }
                }
                other => panic!("bad TRLE {other}"),
            }
            tx += tw;
        }
        ty += th;
    }
    buf.len()
}

// ───────────────────────── tests

#[test]
fn every_encoding_decodes_to_the_server_picture() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let s = server(config());
    for (enc, name) in ENCODINGS.iter().filter(|(e, _)| *e != ENC_COPYRECT) {
        for pf in [PixelFormat::rgb888(), PixelFormat::rgb565()] {
            let mut v = Viewer::connect(port(&s), "secret");
            assert_eq!(v.w as u32, tp::WIDTH);
            v.set_pf(pf);
            v.set_encodings(&[*enc, ENC_RICH_CURSOR, ENC_DESKTOP_SIZE]);
            v.request(false);
            let start = Instant::now();
            let mut rects = 0;
            while rects == 0 {
                rects = v.read_update();
                assert!(start.elapsed() < Duration::from_secs(20));
            }
            v.assert_matches(if pf.bpp == 16 { 9 } else { 0 });
            let _ = name;
        }
    }
    s.stop();
}

#[test]
fn tight_jpeg_and_incremental_updates() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let s = server(config());
    let mut v = Viewer::connect(port(&s), "secret");
    v.set_encodings(&[ENC_TIGHT, ENC_QUALITY_LEVEL_0 + 5, ENC_COMPRESS_LEVEL_0 + 9]);
    v.request(false);
    v.read_update();
    assert!(v.pseudo.contains(&-9999), "a gradient area should go as JPEG");
    // Nothing changes on a frozen picture: an incremental request waits, then the pointer moves.
    v.request(true);
    let mut m = vec![C_POINTER_EVENT, 0];
    m.u16(400);
    m.u16(300);
    v.s.write_all(&m).unwrap();
    let rects = v.read_update();
    assert!(rects >= 1);
    s.stop();
}

#[test]
fn local_viewer_without_password_while_no_login_is_set() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let open = Config { password: String::new(), view_password: String::new(), ..config() };
    assert!(open.local_no_password, "on by default");
    // No password: a viewer on this computer comes in without one.
    let s = server(open.clone());
    let mut c: Box<dyn Io> = Box::new(tcp(port(&s)));
    let types = hello(&mut *c);
    assert!(types.contains(&SEC_NONE), "{types:?}");
    c.write_all(&[SEC_NONE]).unwrap();
    result(&mut *c).unwrap();
    let v = Viewer::init(c, false);
    assert!(!v.name.is_empty());
    s.stop();
    // Turned off: no way in without a login.
    let s = server(Config { local_no_password: false, ..open });
    let mut c = tcp(port(&s));
    let types = hello(&mut c);
    assert!(!types.contains(&SEC_NONE), "{types:?}");
    s.stop();
    // A password is set: the local viewer logs in like any other.
    let s = server(config());
    let mut c = tcp(port(&s));
    let types = hello(&mut c);
    assert!(!types.contains(&SEC_NONE), "{types:?}");
    s.stop();
}

#[test]
fn security_types() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // None.
    let s = server(Config { auth: "none".into(), ..config() });
    let mut c: Box<dyn Io> = Box::new(tcp(port(&s)));
    let types = hello(&mut *c);
    assert!(types.contains(&SEC_NONE) && types.contains(&SEC_VENCRYPT), "{types:?}");
    c.write_all(&[SEC_NONE]).unwrap();
    result(&mut *c).unwrap();
    let v = Viewer::init(c, false);
    assert!(!v.name.is_empty());
    s.stop();

    // Wrong VNC password, then the block list after too many.
    let s = server(Config { blacklist_threshold: 2, ..config() });
    for attempt in 0..2 {
        let mut c: Box<dyn Io> = Box::new(tcp(port(&s)));
        hello(&mut *c);
        c.write_all(&[SEC_VNC]).unwrap();
        vnc_auth(&mut *c, "wrong");
        assert!(result(&mut *c).is_err(), "attempt {attempt}");
    }
    let mut c = tcp(port(&s));
    assert_eq!(&rd(&mut c, 12), VERSION_38);
    c.write_all(VERSION_38).unwrap();
    assert_eq!(u8_(&mut c), 0, "blocked address gets no security types");
    s.shared.blocklist.lock().unwrap().clear();

    // RFB 3.3: the server picks VNC authentication.
    let mut c = tcp(port(&s));
    rd(&mut c, 12);
    c.write_all(VERSION_33).unwrap();
    assert_eq!(u32_(&mut c), SEC_VNC as u32);
    vnc_auth(&mut c, "secret");
    assert_eq!(u32_(&mut c), 0);

    // Tight security with its capability lists.
    let mut c: Box<dyn Io> = Box::new(tcp(port(&s)));
    let types = hello(&mut *c);
    assert!(types.contains(&SEC_TIGHT));
    c.write_all(&[SEC_TIGHT]).unwrap();
    assert_eq!(u32_(&mut *c), 0, "no tunnels");
    assert_eq!(u32_(&mut *c), 1, "one auth type");
    let cap = rd(&mut *c, 16);
    assert_eq!(&cap[4..16], b"STDVVNCAUTH_");
    c.write_all(&2u32.to_be_bytes()).unwrap();
    vnc_auth(&mut *c, "secret");
    result(&mut *c).unwrap();
    let v = Viewer::init(c, true);
    assert_eq!(v.w as u32, tp::WIDTH);

    // VeNCrypt X509Vnc over TLS.
    let mut c = tcp(port(&s));
    hello(&mut c);
    c.write_all(&[SEC_VENCRYPT]).unwrap();
    assert_eq!(rd(&mut c, 2), vec![0, 2]);
    c.write_all(&[0, 2]).unwrap();
    assert_eq!(u8_(&mut c), 0);
    let n = u8_(&mut c) as usize;
    let subs: Vec<u32> = (0..n).map(|_| u32_(&mut c)).collect();
    assert!(subs.contains(&VENCRYPT_X509_VNC));
    c.write_all(&VENCRYPT_X509_VNC.to_be_bytes()).unwrap();
    assert_eq!(u8_(&mut c), 1);
    let mut tls = tls_client(c);
    vnc_auth(&mut tls, "secret");
    result(&mut tls).unwrap();
    let v = Viewer::init(Box::new(tls), false);
    assert_eq!(v.h as u32, tp::HEIGHT);

    // RSA-AES (all encrypted, 256 bit) with the view-only password.
    let mut c = tcp(port(&s));
    let types = hello(&mut c);
    assert!(types.contains(&SEC_RA2_256));
    c.write_all(&[SEC_RA2_256]).unwrap();
    let (send, recv, subtype) = rsaaes::client_handshake(&mut c, true, "", "viewonly").unwrap();
    assert_eq!(subtype, rsaaes::SUBTYPE_PASS);
    let mut aes = AesClient { s: c, send, recv, plain: Vec::new() };
    result(&mut aes).unwrap();
    let mut v = Viewer::init(Box::new(aes), false);
    v.set_encodings(&[ENC_ZRLE, ENC_RICH_CURSOR]);
    v.request(false);
    v.read_update();
    v.assert_matches(0);
    let clients = s.shared.client_list();
    assert!(clients.iter().any(|c| c.method == "RSA-AES-256" && c.view_only), "{clients:?}");
    s.stop();

    // User names and passwords: VeNCrypt X509Plain and RSA-AES-128 (login only).
    let salt = new_salt();
    let user = User { name: "kim".into(), hash: hash_password(&salt, "pw123"), salt, permissions: Permissions::default(), enabled: true };
    let s = server(Config { auth: "users".into(), users: vec![user], ..config() });
    let mut c = tcp(port(&s));
    hello(&mut c);
    c.write_all(&[SEC_VENCRYPT]).unwrap();
    rd(&mut c, 2);
    c.write_all(&[0, 2]).unwrap();
    u8_(&mut c);
    let n = u8_(&mut c) as usize;
    let subs: Vec<u32> = (0..n).map(|_| u32_(&mut c)).collect();
    assert_eq!(subs[0], VENCRYPT_X509_PLAIN);
    c.write_all(&VENCRYPT_X509_PLAIN.to_be_bytes()).unwrap();
    u8_(&mut c);
    let mut tls = tls_client(c);
    let mut m = Vec::new();
    m.u32(3);
    m.u32(5);
    m.extend_from_slice(b"kimpw123");
    tls.write_all(&m).unwrap();
    result(&mut tls).unwrap();

    let mut c = tcp(port(&s));
    hello(&mut c);
    c.write_all(&[SEC_RA2NE]).unwrap();
    let (_s, _r, subtype) = rsaaes::client_handshake(&mut c, false, "kim", "bad").unwrap();
    assert_eq!(subtype, rsaaes::SUBTYPE_USER_PASS);
    assert!(result(&mut c).is_err(), "wrong user password");
    s.stop();
}

struct AesClient {
    s: TcpStream,
    send: rsaaes::Direction,
    recv: rsaaes::Direction,
    plain: Vec<u8>,
}

impl Read for AesClient {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        while self.plain.is_empty() {
            let mut h = [0u8; 2];
            self.s.read_exact(&mut h)?;
            let len = u16::from_be_bytes(h) as usize;
            let mut rest = vec![0u8; len + 16];
            self.s.read_exact(&mut rest)?;
            let mut all = h.to_vec();
            all.extend_from_slice(&rest);
            self.plain.extend_from_slice(&self.recv.open(&all)?.unwrap().0);
        }
        let n = out.len().min(self.plain.len());
        out[..n].copy_from_slice(&self.plain[..n]);
        self.plain.drain(..n);
        Ok(n)
    }
}

impl Write for AesClient {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        let sealed = self.send.seal(data);
        self.s.write_all(&sealed)?;
        Ok(data.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[derive(Debug)]
struct AnyCert;
impl rustls::client::danger::ServerCertVerifier for AnyCert {
    fn verify_server_cert(&self, _: &rustls::pki_types::CertificateDer<'_>, _: &[rustls::pki_types::CertificateDer<'_>], _: &rustls::pki_types::ServerName<'_>, _: &[u8], _: rustls::pki_types::UnixTime) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, _: &[u8], _: &rustls::pki_types::CertificateDer<'_>, _: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(&self, _: &[u8], _: &rustls::pki_types::CertificateDer<'_>, _: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        #[allow(deprecated)]
        rustls::crypto::ring::default_provider().signature_verification_algorithms.supported_schemes()
    }
}

fn tls_client(s: TcpStream) -> rustls::StreamOwned<rustls::ClientConnection, TcpStream> {
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = rustls::ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions().unwrap().dangerous().with_custom_certificate_verifier(Arc::new(AnyCert)).with_no_client_auth();
    let conn = rustls::ClientConnection::new(Arc::new(cfg), "localhost".try_into().unwrap()).unwrap();
    rustls::StreamOwned::new(conn, s)
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let start = Instant::now();
    while !f() {
        assert!(start.elapsed() < Duration::from_secs(10), "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn input_clipboard_chat_and_view_only() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let s = server(config());
    let events = s.shared.events.subscribe();
    tp::clear_events();
    let mut v = Viewer::connect(port(&s), "secret");
    v.set_encodings(&[ENC_RAW, ENC_EXT_CLIPBOARD]);
    let mut m = vec![C_KEY_EVENT, 1, 0, 0];
    m.u32(0x61);
    v.s.write_all(&m).unwrap();
    let mut m = vec![C_POINTER_EVENT, 1];
    m.u16(100);
    m.u16(50);
    v.s.write_all(&m).unwrap();
    wait_for("input", || {
        let e = tp::events();
        e.iter().any(|x| x == "key 97 down") && e.iter().any(|x| x == "pointer 100,50 1")
    });
    // Clipboard from the viewer (legacy text).
    let mut m = vec![C_CLIENT_CUT_TEXT, 0, 0, 0];
    m.u32(5);
    m.extend_from_slice(b"hello");
    v.s.write_all(&m).unwrap();
    wait_for("clipboard", || myvnc_core::clipboard::get(true).as_deref() == Some(if cfg!(windows) { "hello" } else { "hello" }));
    // Chat from the viewer.
    let mut m = vec![C_TEXT_CHAT, 0, 0, 0];
    m.u32(2);
    m.extend_from_slice(b"hi");
    v.s.write_all(&m).unwrap();
    wait_for("chat", || events.try_iter().any(|e| matches!(e, myvnc_core::events::Event::Chat { ref text, incoming: true, .. } if text == "hi")));

    // View-only password: input goes nowhere.
    tp::clear_events();
    let mut ro = Viewer::connect(port(&s), "viewonly");
    let mut m = vec![C_KEY_EVENT, 1, 0, 0];
    m.u32(0x62);
    ro.s.write_all(&m).unwrap();
    ro.set_encodings(&[ENC_RAW]);
    ro.request(false);
    ro.read_update();
    assert!(!tp::events().iter().any(|x| x == "key 98 down"));
    s.stop();
}

#[test]
fn access_rules_and_sharing() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let s = server(Config { access_rules: vec![AccessRule { pattern: "127.0.0.0/8".into(), action: "deny".into(), enabled: true, note: String::new() }], ..config() });
    let mut c = tcp(port(&s));
    rd(&mut c, 12);
    c.write_all(VERSION_38).unwrap();
    assert_eq!(u8_(&mut c), 0);
    let len = u32_(&mut c) as usize;
    assert!(String::from_utf8_lossy(&rd(&mut c, len)).contains("denied"));
    s.stop();

    // Ask the local user: answered "accept" through the API.
    let s = server(Config { query_connect: true, ..config() });
    let events = s.shared.events.subscribe();
    let shared = s.shared.clone();
    std::thread::spawn(move || {
        for e in events.iter() {
            if let myvnc_core::events::Event::Query { id, .. } = e {
                shared.answer(id, true, true);
                return;
            }
        }
    });
    let v = Viewer::connect(port(&s), "secret");
    assert_eq!(v.w as u32, tp::WIDTH);
    wait_for("view-only client", || s.shared.client_list().iter().any(|c| c.state == "active" && c.view_only));
    s.stop();
}

#[test]
fn file_transfer_over_tight() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let s = server(Config { file_root: dir.path().to_string_lossy().into_owned(), ..config() });
    let mut c: Box<dyn Io> = Box::new(tcp(port(&s)));
    hello(&mut *c);
    c.write_all(&[SEC_TIGHT]).unwrap();
    u32_(&mut *c);
    u32_(&mut *c);
    rd(&mut *c, 16);
    c.write_all(&2u32.to_be_bytes()).unwrap();
    vnc_auth(&mut *c, "secret");
    result(&mut *c).unwrap();
    let mut v = Viewer::init(c, true);
    // Upload "a.txt".
    let name = b"/a.txt";
    let mut m = vec![C_FILE_UPLOAD_REQUEST, 0];
    m.u16(name.len() as u16);
    m.u32(0);
    m.extend_from_slice(name);
    let data = b"file contents";
    m.extend_from_slice(&[C_FILE_UPLOAD_DATA, 0]);
    m.u16(data.len() as u16);
    m.u16(data.len() as u16);
    m.extend_from_slice(data);
    m.extend_from_slice(&[C_FILE_UPLOAD_DATA, 0, 0, 0, 0, 0]);
    m.u32(1_600_000_000);
    v.s.write_all(&m).unwrap();
    wait_for("upload", || std::fs::read(dir.path().join("a.txt")).map(|b| b == data).unwrap_or(false));
    // List the folder.
    let mut m = vec![C_FILE_LIST_REQUEST, 0];
    m.u16(1);
    m.push(b'/');
    v.s.write_all(&m).unwrap();
    assert_eq!(u8_(&mut *v.s), S_FILE_LIST_DATA);
    u8_(&mut *v.s);
    let files = u16_(&mut *v.s);
    let size = u16_(&mut *v.s) as usize;
    let _comp = u16_(&mut *v.s);
    assert_eq!(files, 1);
    let info = rd(&mut *v.s, 8);
    assert_eq!(be32(&info), data.len() as u32);
    assert_eq!(rd(&mut *v.s, size), b"a.txt\0");
    // Download it.
    let mut m = vec![C_FILE_DOWNLOAD_REQUEST, 0];
    m.u16(name.len() as u16);
    m.u32(0);
    m.extend_from_slice(name);
    v.s.write_all(&m).unwrap();
    let mut got = Vec::new();
    loop {
        assert_eq!(u8_(&mut *v.s), S_FILE_DOWNLOAD_DATA);
        u8_(&mut *v.s);
        let real = u16_(&mut *v.s) as usize;
        let comp = u16_(&mut *v.s) as usize;
        if real == 0 && comp == 0 {
            assert_eq!(u32_(&mut *v.s), 1_600_000_000);
            break;
        }
        got.extend_from_slice(&rd(&mut *v.s, comp));
    }
    assert_eq!(got, data);
    // Delete it (our addition).
    let mut m = vec![C_FILE_DELETE, 0];
    m.u16(name.len() as u16);
    m.extend_from_slice(name);
    v.s.write_all(&m).unwrap();
    assert_eq!(u8_(&mut *v.s), S_FILE_ACTION_RESULT);
    assert_eq!(u8_(&mut *v.s), 1);
    u16_(&mut *v.s);
    assert!(!dir.path().join("a.txt").exists());
    s.stop();
}

#[test]
fn extensions_fence_continuous_desktop_size_qemu_ext_clipboard() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let s = server(config());
    tp::clear_events();
    let mut v = Viewer::connect(port(&s), "secret");
    v.set_encodings(&[ENC_RAW, ENC_RICH_CURSOR, ENC_FENCE, ENC_CONTINUOUS_UPDATES, ENC_EXT_DESKTOP_SIZE, ENC_QEMU_EXT_KEY]);
    // Fence and end-of-continuous-updates come at once.
    assert_eq!(u8_(&mut *v.s), S_END_OF_CONTINUOUS_UPDATES);
    assert_eq!(u8_(&mut *v.s), S_FENCE);
    rd(&mut *v.s, 7);
    let n = u8_(&mut *v.s) as usize;
    rd(&mut *v.s, n);
    // Continuous updates: no further requests needed.
    let mut m = vec![C_ENABLE_CONTINUOUS_UPDATES, 1];
    m.u16(0);
    m.u16(0);
    m.u16(v.w);
    m.u16(v.h);
    v.s.write_all(&m).unwrap();
    v.request(false);
    v.read_update();
    assert!(v.pseudo.contains(&ENC_EXT_DESKTOP_SIZE));
    assert!(v.pseudo.contains(&ENC_QEMU_EXT_KEY));
    v.assert_matches(0);
    // A QEMU key event by scan code.
    let mut m = vec![C_QEMU, 0];
    m.u16(1);
    m.u32(0x61);
    m.u32(0x1e);
    v.s.write_all(&m).unwrap();
    wait_for("scancode", || tp::events().iter().any(|e| e == "scancode 30 97 down"));
    // The viewer asks for another size: refused (status 1).
    let mut m = vec![C_SET_DESKTOP_SIZE, 0];
    m.u16(800);
    m.u16(600);
    m.push(1);
    m.push(0);
    m.extend_from_slice(&[0u8; 16]);
    v.s.write_all(&m).unwrap();
    v.pseudo.clear();
    for _ in 0..20 {
        v.read_update();
        if v.pseudo.contains(&1001) {
            break;
        }
    }
    assert!(v.pseudo.contains(&1001), "client-initiated, status 1: {:?}", v.pseudo);
    s.stop();
}

fn http(port: u16, req: &str) -> String {
    let mut c = tcp(port);
    c.write_all(req.as_bytes()).unwrap();
    let mut buf = Vec::new();
    let mut chunk = [0u8; 65536];
    let start = Instant::now();
    loop {
        let n = c.read(&mut chunk).unwrap_or(0);
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        let text = String::from_utf8_lossy(&buf);
        if let Some(end) = text.find("\r\n\r\n") {
            let len: usize = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
            if buf.len() >= end + 4 + len {
                break;
            }
        }
        if start.elapsed() > Duration::from_secs(10) {
            break;
        }
    }
    String::from_utf8_lossy(&buf).into_owned()
}

#[test]
fn web_port_viewer_websocket_and_admin_api() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut cfg = config();
    cfg.web_admin = true;
    cfg.set_admin_password("admin-pw");
    let s = server(cfg);
    let hp = s.shared.bound.lock().unwrap().http_port;
    assert!(hp > 0);
    let page = http(hp, "GET / HTTP/1.1\r\nHost: x\r\n\r\n");
    assert!(page.starts_with("HTTP/1.1 200") || page.starts_with("HTTP/1.1 404"), "{}", &page[..page.len().min(200)]);
    let denied = http(hp, "POST /api/status HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n");
    assert!(denied.starts_with("HTTP/1.1 401"));
    let body = r#"{"password":"admin-pw"}"#;
    let login = http(hp, &format!("POST /api/login HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{body}", body.len()));
    assert!(login.starts_with("HTTP/1.1 200"), "{login}");
    let token = login.split("\"token\":\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    let status = http(hp, &format!("POST /api/status HTTP/1.1\r\nHost: x\r\nX-Admin-Token: {token}\r\nContent-Length: 0\r\n\r\n"));
    assert!(status.contains("\"running\":true"), "{status}");
    let cfg = http(hp, &format!("POST /api/getConfig HTTP/1.1\r\nHost: x\r\nX-Admin-Token: {token}\r\nContent-Length: 0\r\n\r\n"));
    assert!(cfg.contains("\"password\":\"\""), "secrets stay on the server");

    // VNC over WebSocket.
    let mut c = tcp(hp);
    c.write_all(b"GET /websockify HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").unwrap();
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        head.push(u8_(&mut c));
    }
    assert!(String::from_utf8_lossy(&head).contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
    // The first frame carries the version.
    let b0 = u8_(&mut c);
    assert_eq!(b0, 0x82);
    let len = u8_(&mut c) as usize;
    assert_eq!(rd(&mut c, len), VERSION_38.to_vec());
    s.stop();
}
