//! Formats this program opens but does not make, read front to back: CPIO, AR (and DEB), RPM,
//! LHA/LZH and ARJ. Each walker hands every entry to a callback together with a reader of its
//! data; what the callback leaves unread is skipped.

use std::io::{self, Read, Seek, SeekFrom, Write};

use crate::codecs::{copy_all, read_fill};
use crate::error::{Error, Result};
use crate::formats::legacy_codecs::{crc16, decode_arj4, decode_lh};
use crate::model::*;
use crate::vfs::Fs;
use crate::volumes::{ConcatReader, VolumeSet};

fn io_err(e: io::Error) -> Error {
    let text = e.to_string();
    if text.contains(crate::error::CANCEL_MARK) {
        return Error::Cancelled;
    }
    match e.kind() {
        io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied | io::ErrorKind::WriteZero => Error::Io(text),
        _ => Error::Corrupt(text),
    }
}

/// A source that can skip ahead: by seeking on a file, by reading through a stream.
pub enum Src {
    File(ConcatReader),
    Stream(Box<dyn Read>),
}

impl Read for Src {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Src::File(f) => f.read(buf),
            Src::Stream(s) => s.read(buf),
        }
    }
}

impl Src {
    fn skip(&mut self, n: u64) -> io::Result<()> {
        match self {
            Src::File(f) => {
                f.seek(SeekFrom::Current(n as i64))?;
                Ok(())
            }
            Src::Stream(s) => {
                let got = io::copy(&mut s.take(n), &mut io::sink())?;
                if got < n {
                    return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "the archive ends early"));
                }
                Ok(())
            }
        }
    }
}

/// What the walker found for one entry: its listing and how its data is stored.
pub struct Found {
    pub entry: Entry,
    /// Bytes of stored data that follow the header.
    pub stored: u64,
    pub how: Stored,
}

pub enum Stored {
    /// The bytes as they are; `check` is a CPIO "crc" sum when there is one.
    Plain { check: Option<u32> },
    /// LHA: method and CRC-16 of the data.
    Lzh { dicbit: u32, crc: u16 },
    LzhStore { crc: u16 },
    /// ARJ: method and CRC-32.
    Arj { method: u8, crc: u32 },
}

/// Decodes one entry's data into `out`, checking what can be checked.
fn decode(src: &mut Src, f: &Found, out: &mut dyn Write) -> Result<()> {
    let mut raw = (&mut *src).take(f.stored);
    let result = decode_from(&mut raw, f, out);
    // Whatever the decoder did not need, or left after an error, is skipped: the next header
    // follows the stored bytes.
    let rest = raw.limit();
    if rest > 0 {
        src.skip(rest).map_err(io_err)?;
    }
    result
}

fn decode_from(raw: &mut io::Take<&mut Src>, f: &Found, out: &mut dyn Write) -> Result<()> {
    let size = f.entry.size.unwrap_or(0);
    let raw = &mut *raw;
    match f.how {
        Stored::Plain { check } => {
            let mut sum = 0u32;
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let n = raw.read(&mut buf).map_err(io_err)?;
                if n == 0 {
                    break;
                }
                for &b in &buf[..n] {
                    sum = sum.wrapping_add(b as u32);
                }
                out.write_all(&buf[..n]).map_err(io_err)?;
            }
            if raw.limit() > 0 {
                return Err(Error::Corrupt(format!("{}: the archive ends early", f.entry.path)));
            }
            if let Some(want) = check {
                if want != sum {
                    return Err(Error::Corrupt(format!("{}: checksum does not match", f.entry.path)));
                }
            }
        }
        Stored::LzhStore { crc } | Stored::Lzh { crc, .. } => {
            let mut w = Crc16Writer { inner: out, crc: 0, count: 0 };
            match f.how {
                Stored::Lzh { dicbit, .. } => decode_lh(raw, &mut w, size, dicbit, false).map_err(io_err)?,
                _ => {
                    copy_all(raw, &mut w).map_err(io_err)?;
                }
            }
            if w.count != size {
                return Err(Error::Corrupt(format!("{}: the data is short", f.entry.path)));
            }
            if w.crc != crc {
                return Err(Error::Corrupt(format!("{}: CRC does not match", f.entry.path)));
            }
        }
        Stored::Arj { method, crc } => {
            let mut w = Crc32Writer { inner: out, hasher: crc32fast::Hasher::new(), count: 0 };
            match method {
                0 => {
                    copy_all(raw, &mut w).map_err(io_err)?;
                }
                1..=3 => decode_lh(raw, &mut w, size, 16, true).map_err(io_err)?,
                4 => decode_arj4(raw, &mut w, size).map_err(io_err)?,
                m => return Err(Error::Unsupported(format!("{}: ARJ method {m}", f.entry.path))),
            }
            if w.count != size {
                return Err(Error::Corrupt(format!("{}: the data is short", f.entry.path)));
            }
            if w.hasher.finalize() != crc {
                return Err(Error::Corrupt(format!("{}: CRC does not match", f.entry.path)));
            }
        }
    }
    Ok(())
}

struct Crc16Writer<'a> {
    inner: &'a mut dyn Write,
    crc: u16,
    count: u64,
}

impl Write for Crc16Writer<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.crc = crc16(self.crc, &buf[..n]);
        self.count += n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

struct Crc32Writer<'a> {
    inner: &'a mut dyn Write,
    hasher: crc32fast::Hasher,
    count: u64,
}

impl Write for Crc32Writer<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.hasher.update(&buf[..n]);
        self.count += n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn clean_path(raw: &str) -> String {
    let p = raw.replace('\\', "/");
    let p = p.trim_start_matches("./").trim_start_matches('/');
    p.trim_end_matches('/').to_string()
}

fn text(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => crate::formats::zip::decode_name(bytes, false, None),
    }
}

const S_IFMT: u32 = 0o170000;
const S_IFDIR: u32 = 0o040000;
const S_IFLNK: u32 = 0o120000;
const S_IFREG: u32 = 0o100000;

// ── CPIO ──────────────────────────────────────────────────────────────────────────────────────

fn hex(field: &[u8]) -> Result<u64> {
    let s = std::str::from_utf8(field).map_err(|_| Error::Corrupt("cpio: bad header".into()))?;
    u64::from_str_radix(s, 16).map_err(|_| Error::Corrupt("cpio: bad header".into()))
}

fn oct(field: &[u8]) -> Result<u64> {
    let s = std::str::from_utf8(field).map_err(|_| Error::Corrupt("cpio: bad header".into()))?;
    u64::from_str_radix(s.trim_matches(|c: char| c == ' ' || c == '\0'), 8).map_err(|_| Error::Corrupt("cpio: bad header".into()))
}

fn pad_to(src: &mut Src, at: &mut u64, align: u64) -> Result<()> {
    let extra = (align - *at % align) % align;
    if extra > 0 {
        src.skip(extra).map_err(io_err)?;
        *at += extra;
    }
    Ok(())
}

/// Walks a CPIO stream in any of its four header kinds.
pub fn walk_cpio(src: &mut Src, f: &mut dyn FnMut(&mut Src, &Found) -> Result<()>) -> Result<()> {
    let mut at = 0u64;
    loop {
        let mut magic = [0u8; 6];
        let n = read_fill(src, &mut magic).map_err(io_err)?;
        if n == 0 {
            return Ok(());
        }
        if n < 2 {
            return Err(Error::Corrupt("cpio: the archive ends early".into()));
        }
        at += n as u64;
        let (name, mode, mtime, size, check, align): (Vec<u8>, u32, u64, u64, Option<u32>, u64);
        if n == 6 && (&magic == b"070701" || &magic == b"070702") {
            let mut h = [0u8; 104];
            src.read_exact(&mut h).map_err(io_err)?;
            at += 104;
            mode = hex(&h[8..16])? as u32;
            mtime = hex(&h[40..48])?;
            size = hex(&h[48..56])?;
            let namesize = hex(&h[88..96])? as usize;
            let sum = hex(&h[96..104])? as u32;
            check = (&magic == b"070702").then_some(sum);
            if namesize == 0 || namesize > 64 * 1024 {
                return Err(Error::Corrupt("cpio: bad name".into()));
            }
            let mut nm = vec![0u8; namesize];
            src.read_exact(&mut nm).map_err(io_err)?;
            at += namesize as u64;
            pad_to(src, &mut at, 4)?;
            nm.pop();
            name = nm;
            align = 4;
        } else if n == 6 && &magic == b"070707" {
            let mut h = [0u8; 70];
            src.read_exact(&mut h).map_err(io_err)?;
            at += 70;
            mode = oct(&h[12..18])? as u32;
            mtime = oct(&h[42..53])?;
            let namesize = oct(&h[53..59])? as usize;
            size = oct(&h[59..70])?;
            check = None;
            if namesize == 0 || namesize > 64 * 1024 {
                return Err(Error::Corrupt("cpio: bad name".into()));
            }
            let mut nm = vec![0u8; namesize];
            src.read_exact(&mut nm).map_err(io_err)?;
            at += namesize as u64;
            nm.pop();
            name = nm;
            align = 1;
        } else if magic[..2] == [0xC7, 0x71] || magic[..2] == [0x71, 0xC7] {
            // Old binary headers: 13 16-bit words in the writer's byte order.
            let le = magic[0] == 0xC7;
            let mut h = [0u8; 26];
            h[..n].copy_from_slice(&magic[..n]);
            src.read_exact(&mut h[n..]).map_err(io_err)?;
            at += (26 - n) as u64;
            let w = |i: usize| -> u32 {
                if le {
                    u16::from_le_bytes([h[i * 2], h[i * 2 + 1]]) as u32
                } else {
                    u16::from_be_bytes([h[i * 2], h[i * 2 + 1]]) as u32
                }
            };
            mode = w(3);
            mtime = ((w(8) as u64) << 16) | w(9) as u64;
            let namesize = w(10) as usize;
            size = ((w(11) as u64) << 16) | w(12) as u64;
            check = None;
            if namesize == 0 {
                return Err(Error::Corrupt("cpio: bad name".into()));
            }
            let mut nm = vec![0u8; namesize];
            src.read_exact(&mut nm).map_err(io_err)?;
            at += namesize as u64;
            pad_to(src, &mut at, 2)?;
            nm.pop();
            name = nm;
            align = 2;
        } else {
            return Err(Error::Corrupt("cpio: bad header".into()));
        }
        let path = text(&name);
        if path == "TRAILER!!!" {
            return Ok(());
        }
        let kind = mode & S_IFMT;
        let is_dir = kind == S_IFDIR;
        let is_link = kind == S_IFLNK;
        let found = Found {
            entry: Entry {
                path: clean_path(&path),
                is_dir,
                size: Some(if is_dir { 0 } else { size }),
                packed: Some(size),
                mtime: Some(mtime as i64),
                method: "Store".into(),
                is_link,
                mode: Some(mode & 0o7777),
                ..Entry::default()
            },
            stored: size,
            how: Stored::Plain { check },
        };
        if !found.entry.path.is_empty() && found.entry.path != "." && (kind == S_IFREG || is_dir || is_link || kind == 0) {
            f(src, &found)?;
        } else {
            src.skip(size).map_err(io_err)?;
        }
        at += size;
        pad_to(src, &mut at, align)?;
    }
}

// ── AR (and DEB, which is one) ────────────────────────────────────────────────────────────────

pub fn walk_ar(src: &mut Src, f: &mut dyn FnMut(&mut Src, &Found) -> Result<()>) -> Result<()> {
    let mut magic = [0u8; 8];
    src.read_exact(&mut magic).map_err(io_err)?;
    if &magic != b"!<arch>\n" {
        return Err(Error::Corrupt("ar: bad signature".into()));
    }
    let mut long_names: Vec<u8> = Vec::new();
    let mut at = 8u64;
    loop {
        if at % 2 == 1 {
            let mut pad = [0u8; 1];
            if read_fill(src, &mut pad).map_err(io_err)? == 0 {
                return Ok(());
            }
            at += 1;
        }
        let mut h = [0u8; 60];
        let n = read_fill(src, &mut h).map_err(io_err)?;
        if n == 0 {
            return Ok(());
        }
        if n < 60 || &h[58..60] != b"`\n" {
            return Err(Error::Corrupt("ar: bad header".into()));
        }
        at += 60;
        let field = |a: usize, b: usize| String::from_utf8_lossy(&h[a..b]).trim().to_string();
        let raw_name = String::from_utf8_lossy(&h[..16]).trim_end().to_string();
        let mtime = field(16, 28).parse::<i64>().ok();
        let mode = u32::from_str_radix(&field(40, 48), 8).ok();
        let mut size: u64 = field(48, 58).parse().map_err(|_| Error::Corrupt("ar: bad size".into()))?;
        let total = size;
        let name: String = if raw_name == "//" {
            // GNU's table of long names.
            if size > 16 << 20 {
                return Err(Error::Corrupt("ar: name table too big".into()));
            }
            long_names = vec![0u8; size as usize];
            src.read_exact(&mut long_names).map_err(io_err)?;
            at += size;
            continue;
        } else if raw_name == "/" || raw_name == "/SYM64/" || raw_name == "__.SYMDEF" || raw_name == "__.SYMDEF SORTED" {
            src.skip(size).map_err(io_err)?;
            at += size;
            continue;
        } else if let Some(len) = raw_name.strip_prefix("#1/") {
            // BSD: the name comes first in the data.
            let len: u64 = len.trim().parse().map_err(|_| Error::Corrupt("ar: bad name".into()))?;
            if len > size || len > 4096 {
                return Err(Error::Corrupt("ar: bad name".into()));
            }
            let mut nm = vec![0u8; len as usize];
            src.read_exact(&mut nm).map_err(io_err)?;
            size -= len;
            while nm.last() == Some(&0) {
                nm.pop();
            }
            text(&nm)
        } else if let Some(off) = raw_name.strip_prefix('/').and_then(|s| s.parse::<usize>().ok()) {
            let rest = long_names.get(off..).ok_or_else(|| Error::Corrupt("ar: bad name".into()))?;
            let end = rest.iter().position(|&b| b == b'\n').unwrap_or(rest.len());
            text(&rest[..end]).trim_end_matches('/').to_string()
        } else {
            raw_name.trim_end_matches('/').to_string()
        };
        let found = Found {
            entry: Entry { path: clean_path(&name), size: Some(size), packed: Some(size), mtime, method: "Store".into(), mode, ..Entry::default() },
            stored: size,
            how: Stored::Plain { check: None },
        };
        f(src, &found)?;
        at += total;
    }
}

// ── RPM: headers, then a compressed CPIO ──────────────────────────────────────────────────────

fn rpm_header(src: &mut Src, pad: bool) -> Result<()> {
    let mut h = [0u8; 16];
    src.read_exact(&mut h).map_err(io_err)?;
    if h[..3] != [0x8E, 0xAD, 0xE8] {
        return Err(Error::Corrupt("rpm: bad header".into()));
    }
    let count = u32::from_be_bytes([h[8], h[9], h[10], h[11]]) as u64;
    let data = u32::from_be_bytes([h[12], h[13], h[14], h[15]]) as u64;
    if count > 1 << 20 || data > 256 << 20 {
        return Err(Error::Corrupt("rpm: header too big".into()));
    }
    let mut len = count * 16 + data;
    if pad {
        len += (8 - len % 8) % 8;
    }
    src.skip(len).map_err(io_err)
}

/// The decompressed payload of an RPM, which is a CPIO.
pub fn rpm_payload(fs: &Fs, set: &VolumeSet) -> Result<(Src, &'static str)> {
    let mut src = Src::File(ConcatReader::new(fs.clone(), &set.paths)?);
    let mut lead = [0u8; 96];
    src.read_exact(&mut lead).map_err(io_err)?;
    if lead[..4] != [0xED, 0xAB, 0xEE, 0xDB] {
        return Err(Error::NotArchive("not an RPM".into()));
    }
    rpm_header(&mut src, true)?;
    rpm_header(&mut src, false)?;
    let Src::File(mut file) = src else { unreachable!() };
    let start = file.stream_position().map_err(io_err)?;
    let mut magic = [0u8; 6];
    let n = read_fill(&mut file, &mut magic).map_err(io_err)?;
    file.seek(SeekFrom::Start(start)).map_err(io_err)?;
    let m = &magic[..n];
    Ok(if m.starts_with(&[0x1F, 0x8B]) {
        (Src::Stream(Box::new(flate2::read::MultiGzDecoder::new(file))), "gzip")
    } else if m.starts_with(b"BZh") {
        (Src::Stream(Box::new(bzip2::read::MultiBzDecoder::new(file))), "bzip2")
    } else if m.starts_with(&[0xFD, b'7', b'z', b'X', b'Z', 0]) {
        (Src::Stream(Box::new(lzma_rust2::XzReader::new(file, true))), "xz")
    } else if m.starts_with(&[0x28, 0xB5, 0x2F, 0xFD]) {
        (Src::Stream(crate::codecs::zstd_reader(file)?), "zstd")
    } else if m.starts_with(&[0x5D, 0]) {
        let r = lzma_rust2::LzmaReader::new_mem_limit(file, u32::MAX, None).map_err(crate::codecs::lzma_err)?;
        (Src::Stream(Box::new(r)), "lzma")
    } else {
        (Src::File(file), "none")
    })
}

// ── LHA / LZH ─────────────────────────────────────────────────────────────────────────────────

fn le16(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn le32(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn dos_time(t: u32) -> Option<i64> {
    let (date, time) = ((t >> 16) as u16, t as u16);
    local_to_unix(
        1980 + (date >> 9) as i32,
        ((date >> 5) & 15) as u32,
        (date & 31) as u32,
        (time >> 11) as u32,
        ((time >> 5) & 63) as u32,
        ((time & 31) * 2) as u32,
    )
}

fn lzh_method(m: &[u8]) -> Option<(Option<u32>, bool)> {
    // (dictionary bits for a compressed method, is a folder)
    Some(match m {
        b"-lh0-" | b"-lz4-" => (None, false),
        b"-lhd-" => (None, true),
        b"-lh4-" => (Some(12), false),
        b"-lh5-" => (Some(13), false),
        b"-lh6-" => (Some(15), false),
        b"-lh7-" => (Some(16), false),
        _ => return None,
    })
}

/// Reads LHA extended headers: names, folders and times.
fn lzh_ext(src: &mut Src, mut next: u16, dir: &mut Vec<u8>, name: &mut Vec<u8>, mtime: &mut Option<i64>) -> Result<u64> {
    let mut used = 0u64;
    let mut guard = 0;
    while next != 0 {
        guard += 1;
        if guard > 1000 || next < 3 {
            return Err(Error::Corrupt("lzh: bad extended header".into()));
        }
        let mut h = vec![0u8; next as usize];
        src.read_exact(&mut h).map_err(io_err)?;
        used += next as u64;
        let body = &h[1..h.len() - 2];
        match h[0] {
            0x01 => *name = body.to_vec(),
            0x02 => *dir = body.iter().map(|&b| if b == 0xFF { b'/' } else { b }).collect(),
            0x54 if body.len() >= 4 => *mtime = Some(le32(body, 0) as i64),
            _ => {}
        }
        next = le16(&h, h.len() - 2);
    }
    Ok(used)
}

pub fn walk_lzh(src: &mut Src, f: &mut dyn FnMut(&mut Src, &Found) -> Result<()>) -> Result<()> {
    loop {
        let mut first = [0u8; 1];
        if read_fill(src, &mut first).map_err(io_err)? == 0 || first[0] == 0 {
            return Ok(());
        }
        let mut h = [0u8; 21];
        h[0] = first[0];
        src.read_exact(&mut h[1..]).map_err(io_err)?;
        let level = h[20];
        let method = h[2..7].to_vec();
        let Some((dicbit, is_dir)) = lzh_method(&method) else {
            return Err(Error::Unsupported(format!("LHA method {}", String::from_utf8_lossy(&method))));
        };
        let mut csize = le32(&h, 7) as u64;
        let size = le32(&h, 11) as u64;
        let mut name = Vec::new();
        let mut dir = Vec::new();
        let mut mtime;
        let crc;
        match level {
            0 | 1 => {
                let head_size = h[0] as usize;
                mtime = dos_time(le32(&h, 15));
                let mut rest = vec![0u8; head_size + 2 - 21];
                src.read_exact(&mut rest).map_err(io_err)?;
                let name_len = rest[0] as usize;
                if 1 + name_len + 2 > rest.len() {
                    return Err(Error::Corrupt("lzh: bad header".into()));
                }
                name = rest[1..1 + name_len].to_vec();
                crc = le16(&rest, 1 + name_len);
                if level == 1 {
                    // Extended headers follow, and are counted in the compressed size.
                    let next = le16(&rest, rest.len() - 2);
                    let used = lzh_ext(src, next, &mut dir, &mut name, &mut mtime)?;
                    csize = csize.checked_sub(used).ok_or_else(|| Error::Corrupt("lzh: bad size".into()))?;
                }
            }
            2 => {
                let total = le16(&h, 0) as usize;
                mtime = Some(le32(&h, 15) as i64);
                let mut rest = [0u8; 5];
                src.read_exact(&mut rest).map_err(io_err)?;
                crc = le16(&rest, 0);
                let next = le16(&rest, 3);
                let used = lzh_ext(src, next, &mut dir, &mut name, &mut mtime)?;
                // Level 2 headers may end with a padding byte.
                let read = 26 + used as usize;
                if total > read {
                    src.skip((total - read) as u64).map_err(io_err)?;
                }
            }
            other => return Err(Error::Unsupported(format!("LHA header level {other}"))),
        }
        let mut full = dir;
        if !full.is_empty() && !full.ends_with(b"/") {
            full.push(b'/');
        }
        full.extend_from_slice(&name);
        let path = clean_path(&text(&full).replace('\u{FF}', "/"));
        let how = match dicbit {
            Some(d) => Stored::Lzh { dicbit: d, crc },
            None => Stored::LzhStore { crc },
        };
        let found = Found {
            entry: Entry {
                path,
                is_dir,
                size: Some(size),
                packed: Some(csize),
                mtime,
                crc: None,
                method: String::from_utf8_lossy(&method).into_owned(),
                ..Entry::default()
            },
            stored: csize,
            how,
        };
        f(src, &found)?;
    }
}

// ── ARJ ───────────────────────────────────────────────────────────────────────────────────────

/// One ARJ header: the basic header after `60 EA`, or `None` at the end mark.
fn arj_header(src: &mut Src) -> Result<Option<Vec<u8>>> {
    let mut id = [0u8; 4];
    let n = read_fill(src, &mut id).map_err(io_err)?;
    if n == 0 {
        return Ok(None);
    }
    if n < 4 || id[0] != 0x60 || id[1] != 0xEA {
        return Err(Error::Corrupt("arj: bad header".into()));
    }
    let size = le16(&id, 2) as usize;
    if size == 0 {
        return Ok(None);
    }
    if size > 2600 {
        return Err(Error::Corrupt("arj: header too big".into()));
    }
    let mut h = vec![0u8; size];
    src.read_exact(&mut h).map_err(io_err)?;
    let mut crc = [0u8; 4];
    src.read_exact(&mut crc).map_err(io_err)?;
    if crc32fast::hash(&h) != u32::from_le_bytes(crc) {
        return Err(Error::Corrupt("arj: header CRC does not match".into()));
    }
    // Extended headers, each with its own CRC, until a zero size.
    loop {
        let mut s = [0u8; 2];
        src.read_exact(&mut s).map_err(io_err)?;
        let ext = u16::from_le_bytes(s) as u64;
        if ext == 0 {
            break;
        }
        src.skip(ext + 4).map_err(io_err)?;
    }
    Ok(Some(h))
}

pub fn walk_arj(src: &mut Src, f: &mut dyn FnMut(&mut Src, &Found) -> Result<()>) -> Result<()> {
    // The main header names the archive and is not an entry.
    if arj_header(src)?.is_none() {
        return Err(Error::Corrupt("arj: no main header".into()));
    }
    while let Some(h) = arj_header(src)? {
        let first = h[0] as usize;
        if first < 30 || first > h.len() {
            return Err(Error::Corrupt("arj: bad header".into()));
        }
        let flags = h[4];
        let method = h[5];
        let kind = h[6];
        let mtime = dos_time(le32(&h, 8));
        let csize = le32(&h, 12) as u64;
        let size = le32(&h, 16) as u64;
        let crc = le32(&h, 20);
        let rest = &h[first..];
        let end = rest.iter().position(|&b| b == 0).unwrap_or(rest.len());
        let path = clean_path(&text(&rest[..end]));
        let is_dir = kind == 3;
        let found = Found {
            entry: Entry {
                path,
                is_dir,
                size: Some(size),
                packed: Some(csize),
                mtime,
                crc: Some(crc),
                method: if method == 0 { "Store".into() } else { format!("ARJ {method}") },
                encrypted: flags & 0x01 != 0,
                ..Entry::default()
            },
            stored: csize,
            how: Stored::Arj { method, crc },
        };
        // Volume labels and chapter marks are not files.
        if kind <= 1 || is_dir {
            f(src, &found)?;
        } else {
            src.skip(csize).map_err(io_err)?;
        }
    }
    Ok(())
}

// ── Listing and visiting, for all of them ─────────────────────────────────────────────────────

type Walker = fn(&mut Src, &mut dyn FnMut(&mut Src, &Found) -> Result<()>) -> Result<()>;

fn open(fs: &Fs, set: &VolumeSet, format: Format) -> Result<(Src, Walker, String)> {
    Ok(match format {
        Format::Cpio => (Src::File(ConcatReader::new(fs.clone(), &set.paths)?), walk_cpio as Walker, String::new()),
        Format::Ar => (Src::File(ConcatReader::new(fs.clone(), &set.paths)?), walk_ar as Walker, String::new()),
        Format::Rpm => {
            let (src, how) = rpm_payload(fs, set)?;
            (src, walk_cpio as Walker, how.to_string())
        }
        Format::Lzh => (Src::File(ConcatReader::new(fs.clone(), &set.paths)?), walk_lzh as Walker, String::new()),
        Format::Arj => (Src::File(ConcatReader::new(fs.clone(), &set.paths)?), walk_arj as Walker, String::new()),
        other => return Err(Error::Invalid(format!("{} is not a legacy format", other.name()))),
    })
}

pub fn list(fs: &Fs, set: &VolumeSet, format: Format) -> Result<ArchiveInfo> {
    let (mut src, walk, payload) = open(fs, set, format)?;
    let mut entries = Vec::new();
    walk(&mut src, &mut |s, found| {
        entries.push(found.entry.clone());
        s.skip(found.stored).map_err(io_err)
    })?;
    if !payload.is_empty() && payload != "none" {
        for e in &mut entries {
            e.method = format!("Store ({payload})");
            e.packed = None;
        }
    }
    let encrypted = entries.iter().any(|e| e.encrypted);
    Ok(ArchiveInfo { format: format.name().into(), read_only: true, encrypted, entries, ..ArchiveInfo::default() })
}

pub fn visit(fs: &Fs, set: &VolumeSet, format: Format, v: &mut dyn Visitor) -> Result<()> {
    let (mut src, walk, _) = open(fs, set, format)?;
    walk(&mut src, &mut |s, found| {
        let Some(mut out) = v.open(&found.entry)? else {
            return s.skip(found.stored).map_err(io_err);
        };
        if found.entry.encrypted {
            drop(out);
            s.skip(found.stored).map_err(io_err)?;
            return v.failed(&found.entry, Error::Unsupported("encrypted ARJ entries".into()));
        }
        let result = decode(s, found, &mut out);
        drop(out);
        match result {
            Ok(()) => v.done(&found.entry),
            Err(e @ Error::Cancelled) => Err(e),
            Err(e) => v.failed(&found.entry, e),
        }
    })
}
