//! Minimal zip reader / writer (stored + deflate via miniz_oxide). No zip64, no encryption.

use std::collections::HashMap;

const fn crc_table() -> [u32; 256] {
    let mut t = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u32;
        let mut k = 0;
        while k < 8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            k += 1;
        }
        t[i] = c;
        i += 1;
    }
    t
}
static CRC_TABLE: [u32; 256] = crc_table();

pub fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c = CRC_TABLE[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8);
    }
    c ^ 0xFFFF_FFFF
}

// 2026-01-01 00:00 in DOS format (fixed, so output is reproducible).
const DOS_TIME: u16 = 0;
const DOS_DATE: u16 = ((2026 - 1980) << 9) | (1 << 5) | 1;

pub struct ZipWriter {
    buf: Vec<u8>,
    central: Vec<u8>,
    count: usize,
    names: std::collections::HashSet<String>,
}

impl Default for ZipWriter {
    fn default() -> Self {
        Self::new()
    }
}

impl ZipWriter {
    pub fn new() -> Self {
        ZipWriter { buf: Vec::new(), central: Vec::new(), count: 0, names: Default::default() }
    }

    /// Adds a file. `compress`: try deflate (kept only if smaller). Duplicate names are ignored.
    pub fn add(&mut self, name: &str, data: &[u8], compress: bool) -> Result<(), String> {
        if !self.names.insert(name.to_ascii_lowercase()) {
            return Ok(());
        }
        let crc = crc32(data);
        let deflated = if compress && data.len() > 64 { Some(miniz_oxide::deflate::compress_to_vec(data, 6)) } else { None };
        let (method, body): (u16, &[u8]) = match &deflated {
            Some(d) if d.len() < data.len() => (8, d),
            _ => (0, data),
        };
        if body.len() > u32::MAX as usize || data.len() > u32::MAX as usize || self.buf.len() > u32::MAX as usize {
            return Err("file too large for zip (over 4 GB)".into());
        }
        let offset = self.buf.len() as u32;
        let flags: u16 = 0x0800; // UTF-8 names
        let n = name.as_bytes();
        let b = &mut self.buf;
        b.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        b.extend_from_slice(&20u16.to_le_bytes());
        b.extend_from_slice(&flags.to_le_bytes());
        b.extend_from_slice(&method.to_le_bytes());
        b.extend_from_slice(&DOS_TIME.to_le_bytes());
        b.extend_from_slice(&DOS_DATE.to_le_bytes());
        b.extend_from_slice(&crc.to_le_bytes());
        b.extend_from_slice(&(body.len() as u32).to_le_bytes());
        b.extend_from_slice(&(data.len() as u32).to_le_bytes());
        b.extend_from_slice(&(n.len() as u16).to_le_bytes());
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(n);
        b.extend_from_slice(body);

        let c = &mut self.central;
        c.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        c.extend_from_slice(&20u16.to_le_bytes());
        c.extend_from_slice(&20u16.to_le_bytes());
        c.extend_from_slice(&flags.to_le_bytes());
        c.extend_from_slice(&method.to_le_bytes());
        c.extend_from_slice(&DOS_TIME.to_le_bytes());
        c.extend_from_slice(&DOS_DATE.to_le_bytes());
        c.extend_from_slice(&crc.to_le_bytes());
        c.extend_from_slice(&(body.len() as u32).to_le_bytes());
        c.extend_from_slice(&(data.len() as u32).to_le_bytes());
        c.extend_from_slice(&(n.len() as u16).to_le_bytes());
        c.extend_from_slice(&0u16.to_le_bytes()); // extra
        c.extend_from_slice(&0u16.to_le_bytes()); // comment
        c.extend_from_slice(&0u16.to_le_bytes()); // disk
        c.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        c.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        c.extend_from_slice(&offset.to_le_bytes());
        c.extend_from_slice(n);
        self.count += 1;
        Ok(())
    }

    pub fn finish(mut self) -> Result<Vec<u8>, String> {
        if self.count > 0xFFFF {
            return Err("too many files for zip".into());
        }
        let cd_off = self.buf.len() as u32;
        let cd_len = self.central.len() as u32;
        self.buf.extend_from_slice(&self.central);
        let b = &mut self.buf;
        b.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(&(self.count as u16).to_le_bytes());
        b.extend_from_slice(&(self.count as u16).to_le_bytes());
        b.extend_from_slice(&cd_len.to_le_bytes());
        b.extend_from_slice(&cd_off.to_le_bytes());
        b.extend_from_slice(&0u16.to_le_bytes());
        Ok(self.buf)
    }
}

/// A read zip: entries in central directory order, lookups are case-insensitive.
pub struct Zip {
    pub entries: Vec<(String, Vec<u8>)>,
    index: HashMap<String, usize>,
}

impl Zip {
    pub fn get(&self, name: &str) -> Option<&[u8]> {
        let key = name.trim_start_matches('/').to_ascii_lowercase();
        self.index.get(&key).map(|&i| self.entries[i].1.as_slice())
    }
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().map(|(n, _)| n.as_str())
    }
}

fn u16_at(d: &[u8], p: usize) -> Result<u16, String> {
    d.get(p..p + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).ok_or_else(|| "zip is truncated".to_string())
}
fn u32_at(d: &[u8], p: usize) -> Result<u32, String> {
    d.get(p..p + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]])).ok_or_else(|| "zip is truncated".to_string())
}

pub fn read(d: &[u8]) -> Result<Zip, String> {
    if d.len() < 22 || &d[0..2] != b"PK" {
        return Err("not a zip file".into());
    }
    // find the end of central directory record
    let min = d.len().saturating_sub(22 + 65535);
    let mut eocd = None;
    let mut p = d.len() - 22;
    loop {
        if d[p..p + 4] == [0x50, 0x4b, 0x05, 0x06] {
            eocd = Some(p);
            break;
        }
        if p == min {
            break;
        }
        p -= 1;
    }
    let e = eocd.ok_or("zip end record not found (file damaged?)")?;
    let count = u16_at(d, e + 10)? as usize;
    let cd_off = u32_at(d, e + 16)? as usize;
    if cd_off == 0xFFFF_FFFF || count == 0xFFFF {
        return Err("zip64 archives are not supported".into());
    }
    let mut entries = Vec::with_capacity(count);
    let mut index = HashMap::new();
    let mut p = cd_off;
    for _ in 0..count {
        if u32_at(d, p)? != 0x0201_4b50 {
            return Err("zip central directory is damaged".into());
        }
        let flags = u16_at(d, p + 8)?;
        let method = u16_at(d, p + 10)?;
        let csize = u32_at(d, p + 20)? as usize;
        let usize_ = u32_at(d, p + 24)? as usize;
        let nlen = u16_at(d, p + 28)? as usize;
        let xlen = u16_at(d, p + 30)? as usize;
        let clen = u16_at(d, p + 32)? as usize;
        let loff = u32_at(d, p + 42)? as usize;
        let name = String::from_utf8_lossy(d.get(p + 46..p + 46 + nlen).ok_or("zip is truncated")?).into_owned();
        p += 46 + nlen + xlen + clen;
        if name.ends_with('/') {
            continue;
        }
        if flags & 1 != 0 {
            return Err(format!("zip entry {name} is encrypted"));
        }
        if u32_at(d, loff)? != 0x0403_4b50 {
            return Err(format!("zip entry {name} is damaged"));
        }
        let start = loff + 30 + u16_at(d, loff + 26)? as usize + u16_at(d, loff + 28)? as usize;
        let raw = d.get(start..start + csize).ok_or_else(|| format!("zip entry {name} is truncated"))?;
        let data = match method {
            0 => raw.to_vec(),
            8 => miniz_oxide::inflate::decompress_to_vec_with_limit(raw, usize_.max(1) * 2 + 1024)
                .map_err(|_| format!("zip entry {name} cannot be decompressed"))?,
            m => return Err(format!("zip entry {name} uses unsupported compression {m}")),
        };
        index.insert(name.to_ascii_lowercase(), entries.len());
        entries.push((name, data));
    }
    Ok(Zip { entries, index })
}
