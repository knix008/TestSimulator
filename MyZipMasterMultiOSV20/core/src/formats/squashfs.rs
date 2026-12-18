//! SquashFS 4.0 images, and AppImages: a small Linux program with a SquashFS image on its end.
//!
//! Read only. Tables (inodes, folders, fragments) are small and read whole; file data is read block
//! by block as it is unpacked. Links, devices and pipes are listed but carry no data.

use std::collections::HashMap;
use std::io::{self, Read, Seek, SeekFrom};

use crate::error::{Error, Result};
use crate::model::*;
use crate::vfs::Fs;
use crate::volumes::{ConcatReader, VolumeSet};

pub const MAGIC: &[u8; 4] = b"hsqs";
const META_MAX: usize = 8192;
const NO_FRAGMENT: u32 = 0xFFFF_FFFF;
const UNCOMPRESSED_BLOCK: u32 = 1 << 24;
const NONE: u64 = u64::MAX;

fn bad(what: &str) -> Error {
    Error::Corrupt(format!("squashfs: {what}"))
}

fn u16_at(b: &[u8], at: usize) -> Result<u16> {
    b.get(at..at + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).ok_or_else(|| bad("table ends early"))
}
fn u32_at(b: &[u8], at: usize) -> Result<u32> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes(s.try_into().unwrap())).ok_or_else(|| bad("table ends early"))
}
fn u64_at(b: &[u8], at: usize) -> Result<u64> {
    b.get(at..at + 8).map(|s| u64::from_le_bytes(s.try_into().unwrap())).ok_or_else(|| bad("table ends early"))
}

// ── Where the image starts ────────────────────────────────────────────────────────────────────

/// An AppImage (type 2) is an ELF program; the image starts where the ELF file ends, after its
/// section headers. `None` when the header does not say so plainly.
pub fn appimage_offset(head: &[u8]) -> Option<u64> {
    if head.len() < 64 || !head.starts_with(b"\x7fELF") || head[4] == 0 || head[4] > 2 || head[5] != 1 {
        return None;
    }
    let (shoff, entsize, count) = if head[4] == 2 {
        (u64::from_le_bytes(head[0x28..0x30].try_into().ok()?), u16::from_le_bytes([head[0x3A], head[0x3B]]), u16::from_le_bytes([head[0x3C], head[0x3D]]))
    } else {
        (u32::from_le_bytes(head[0x20..0x24].try_into().ok()?) as u64, u16::from_le_bytes([head[0x2E], head[0x2F]]), u16::from_le_bytes([head[0x30], head[0x31]]))
    };
    shoff.checked_add(entsize as u64 * count as u64)
}

/// The "AI" mark and type byte AppImages put in the ELF header's padding.
pub fn appimage_type(head: &[u8]) -> Option<u8> {
    (head.len() > 11 && head.starts_with(b"\x7fELF") && &head[8..10] == b"AI").then(|| head[10])
}

// ── Decompression ─────────────────────────────────────────────────────────────────────────────

fn compressor_name(id: u16) -> &'static str {
    match id {
        1 => "gzip",
        2 => "LZMA",
        3 => "LZO",
        4 => "XZ",
        5 => "LZ4",
        6 => "Zstandard",
        _ => "?",
    }
}

fn read_capped<R: Read>(r: R, max: usize) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    r.take(max as u64 + 1).read_to_end(&mut out).map_err(|e| bad(&e.to_string()))?;
    if out.len() > max {
        return Err(bad("block unpacks larger than allowed"));
    }
    Ok(out)
}

fn decompress(id: u16, data: &[u8], max: usize) -> Result<Vec<u8>> {
    match id {
        1 => read_capped(flate2::read::ZlibDecoder::new(data), max),
        2 => {
            let r = lzma_rust2::LzmaReader::new_mem_limit(data, u32::MAX, None).map_err(|e| bad(&e.to_string()))?;
            read_capped(r, max)
        }
        4 => read_capped(lzma_rust2::XzReader::new(data, true), max),
        5 => lz4_block(data, max),
        6 => {
            let r = ruzstd::decoding::StreamingDecoder::new(data).map_err(|e| bad(&format!("zstd: {e}")))?;
            read_capped(r, max)
        }
        3 => Err(Error::Unsupported("SquashFS with LZO compression".into())),
        _ => Err(Error::Unsupported(format!("SquashFS compressor {id}"))),
    }
}

/// One LZ4 block (no frame): literal runs and back references.
pub fn lz4_block(src: &[u8], max: usize) -> Result<Vec<u8>> {
    let mut out: Vec<u8> = Vec::with_capacity(max.min(1 << 20));
    let mut i = 0usize;
    let byte = |i: &mut usize| -> Result<usize> {
        let b = *src.get(*i).ok_or_else(|| bad("LZ4 block ends early"))?;
        *i += 1;
        Ok(b as usize)
    };
    loop {
        let token = byte(&mut i)?;
        let mut lit = token >> 4;
        if lit == 15 {
            loop {
                let b = byte(&mut i)?;
                lit += b;
                if b != 255 {
                    break;
                }
            }
        }
        let run = src.get(i..i + lit).ok_or_else(|| bad("LZ4 literals run past the block"))?;
        out.extend_from_slice(run);
        i += lit;
        if out.len() > max {
            return Err(bad("block unpacks larger than allowed"));
        }
        if i == src.len() {
            return Ok(out);
        }
        let off = byte(&mut i)? | (byte(&mut i)? << 8);
        if off == 0 || off > out.len() {
            return Err(bad("LZ4 reference before the start"));
        }
        let mut len = token & 15;
        if len == 15 {
            loop {
                let b = byte(&mut i)?;
                len += b;
                if b != 255 {
                    break;
                }
            }
        }
        len += 4;
        if out.len() + len > max {
            return Err(bad("block unpacks larger than allowed"));
        }
        let from = out.len() - off;
        for k in 0..len {
            let b = out[from + k];
            out.push(b);
        }
    }
}

// ── The image ─────────────────────────────────────────────────────────────────────────────────

struct Super {
    inode_count: u32,
    block_size: u32,
    frag_count: u32,
    compressor: u16,
    root: u64,
    bytes_used: u64,
    id_table: u64,
    xattr_table: u64,
    inode_table: u64,
    dir_table: u64,
    frag_table: u64,
    export_table: u64,
}

fn read_super(src: &mut ConcatReader, base: u64) -> Result<Super> {
    let mut b = [0u8; 96];
    src.seek(SeekFrom::Start(base))?;
    src.read_exact(&mut b).map_err(|_| bad("too short for a superblock"))?;
    if &b[0..4] != MAGIC {
        return Err(Error::NotArchive("no SquashFS image".into()));
    }
    let major = u16::from_le_bytes([b[28], b[29]]);
    if major != 4 {
        return Err(Error::Unsupported(format!("SquashFS version {major}")));
    }
    let q = |at: usize| u64::from_le_bytes(b[at..at + 8].try_into().unwrap());
    let sb = Super {
        inode_count: u32::from_le_bytes(b[4..8].try_into().unwrap()),
        block_size: u32::from_le_bytes(b[12..16].try_into().unwrap()),
        frag_count: u32::from_le_bytes(b[16..20].try_into().unwrap()),
        compressor: u16::from_le_bytes([b[20], b[21]]),
        root: q(32),
        bytes_used: q(40),
        id_table: q(48),
        xattr_table: q(56),
        inode_table: q(64),
        dir_table: q(72),
        frag_table: q(80),
        export_table: q(88),
    };
    let log = u16::from_le_bytes([b[22], b[23]]);
    if !(12..=20).contains(&log) || sb.block_size != 1 << log {
        return Err(bad("bad block size"));
    }
    if sb.inode_table >= sb.dir_table || sb.dir_table > sb.bytes_used || base + sb.bytes_used > src.len() {
        return Err(bad("tables lie outside the image"));
    }
    Ok(sb)
}

/// Metadata blocks from `start` up to `end`, unpacked into one buffer, with where each block begins.
fn read_meta(src: &mut ConcatReader, base: u64, comp: u16, start: u64, end: u64) -> Result<(Vec<u8>, HashMap<u64, usize>)> {
    let mut out = Vec::new();
    let mut at_block = HashMap::new();
    let mut pos = start;
    src.seek(SeekFrom::Start(base + start))?;
    while pos + 2 <= end {
        let mut h = [0u8; 2];
        src.read_exact(&mut h)?;
        let word = u16::from_le_bytes(h);
        let len = (word & 0x7FFF) as usize;
        if len == 0 || len > META_MAX || pos + 2 + len as u64 > end {
            break;
        }
        let mut raw = vec![0u8; len];
        src.read_exact(&mut raw)?;
        at_block.insert(pos - start, out.len());
        if word & 0x8000 != 0 {
            out.extend_from_slice(&raw);
        } else {
            out.extend(decompress(comp, &raw, META_MAX)?);
        }
        pos += 2 + len as u64;
    }
    Ok((out, at_block))
}

/// One metadata block, by its own position (fragment table).
fn read_one_meta(src: &mut ConcatReader, base: u64, comp: u16, at: u64) -> Result<Vec<u8>> {
    src.seek(SeekFrom::Start(base + at))?;
    let mut h = [0u8; 2];
    src.read_exact(&mut h)?;
    let word = u16::from_le_bytes(h);
    let len = (word & 0x7FFF) as usize;
    if len == 0 || len > META_MAX {
        return Err(bad("bad metadata block"));
    }
    let mut raw = vec![0u8; len];
    src.read_exact(&mut raw)?;
    if word & 0x8000 != 0 { Ok(raw) } else { decompress(comp, &raw, META_MAX) }
}

enum Kind {
    Dir { block: u32, offset: u16, size: u32 },
    File { start: u64, size: u64, fragment: u32, frag_offset: u32, blocks: Vec<u32> },
    Link,
    Other,
}

struct Inode {
    kind: Kind,
    mode: u16,
    mtime: u32,
}

#[derive(Clone)]
struct Data {
    start: u64,
    size: u64,
    fragment: u32,
    frag_offset: u32,
    blocks: Vec<u32>,
}

struct Item {
    entry: Entry,
    data: Option<Data>,
}

struct Image {
    src: ConcatReader,
    base: u64,
    sb: Super,
    inodes: Vec<u8>,
    inode_at: HashMap<u64, usize>,
    dirs: Vec<u8>,
    dir_at: HashMap<u64, usize>,
    fragments: Vec<(u64, u32)>,
}

impl Image {
    fn open(fs: &Fs, set: &VolumeSet, base: u64) -> Result<Image> {
        let mut src = ConcatReader::new(fs.clone(), &set.paths)?;
        let sb = read_super(&mut src, base)?;
        // A table ends where the next one begins; the ones after it are in no fixed order.
        let next_after = |from: u64| {
            [sb.dir_table, sb.frag_table, sb.export_table, sb.id_table, sb.xattr_table]
                .into_iter()
                .filter(|&t| t != NONE && t > from)
                .min()
                .unwrap_or(sb.bytes_used)
        };
        let (inodes, inode_at) = read_meta(&mut src, base, sb.compressor, sb.inode_table, next_after(sb.inode_table))?;
        let (dirs, dir_at) = read_meta(&mut src, base, sb.compressor, sb.dir_table, next_after(sb.dir_table))?;
        let mut fragments = Vec::new();
        if sb.frag_count > 0 && sb.frag_table != NONE {
            let bytes = sb.frag_count as usize * 16;
            let blocks = bytes.div_ceil(META_MAX);
            let mut index = vec![0u8; blocks * 8];
            src.seek(SeekFrom::Start(base + sb.frag_table))?;
            src.read_exact(&mut index).map_err(|_| bad("fragment table ends early"))?;
            let mut table = Vec::new();
            for k in 0..blocks {
                table.extend(read_one_meta(&mut src, base, sb.compressor, u64_at(&index, k * 8)?)?);
            }
            for k in 0..sb.frag_count as usize {
                fragments.push((u64_at(&table, k * 16)?, u32_at(&table, k * 16 + 8)?));
            }
        }
        Ok(Image { src, base, sb, inodes, inode_at, dirs, dir_at, fragments })
    }

    fn inode(&self, block: u64, offset: usize) -> Result<Inode> {
        let at = self.inode_at.get(&block).ok_or_else(|| bad("inode reference points nowhere"))? + offset;
        let b = &self.inodes;
        let kind = u16_at(b, at)?;
        let mode = u16_at(b, at + 2)?;
        let mtime = u32_at(b, at + 8)?;
        let p = at + 16;
        let block_count = |size: u64, fragment: u32| -> usize {
            let bs = self.sb.block_size as u64;
            (if fragment == NO_FRAGMENT { size.div_ceil(bs) } else { size / bs }) as usize
        };
        let sizes = |from: usize, n: usize| -> Result<Vec<u32>> {
            if n > b.len() / 4 {
                return Err(bad("file has more blocks than the table holds"));
            }
            (0..n).map(|k| u32_at(b, from + k * 4)).collect()
        };
        let kind = match kind {
            1 => Kind::Dir { block: u32_at(b, p)?, size: u16_at(b, p + 8)? as u32, offset: u16_at(b, p + 10)? },
            8 => Kind::Dir { size: u32_at(b, p + 4)?, block: u32_at(b, p + 8)?, offset: u16_at(b, p + 18)? },
            2 => {
                let (start, fragment, frag_offset, size) = (u32_at(b, p)? as u64, u32_at(b, p + 4)?, u32_at(b, p + 8)?, u32_at(b, p + 12)? as u64);
                Kind::File { start, size, fragment, frag_offset, blocks: sizes(p + 16, block_count(size, fragment))? }
            }
            9 => {
                let (start, size, fragment, frag_offset) = (u64_at(b, p)?, u64_at(b, p + 8)?, u32_at(b, p + 28)?, u32_at(b, p + 32)?);
                Kind::File { start, size, fragment, frag_offset, blocks: sizes(p + 40, block_count(size, fragment))? }
            }
            3 | 10 => Kind::Link,
            4..=7 | 11..=14 => Kind::Other,
            _ => return Err(bad("unknown inode type")),
        };
        Ok(Inode { kind, mode, mtime })
    }

    fn items(&self) -> Result<Vec<Item>> {
        let root = self.inode(self.sb.root >> 16, (self.sb.root & 0xFFFF) as usize)?;
        let Kind::Dir { block, offset, size } = root.kind else { return Err(bad("the root is not a folder")) };
        let mut out = Vec::new();
        self.walk(block, offset, size, "", 0, &mut out)?;
        Ok(out)
    }

    fn walk(&self, block: u32, offset: u16, size: u32, prefix: &str, depth: u32, out: &mut Vec<Item>) -> Result<()> {
        if depth > 256 || out.len() > self.sb.inode_count as usize + 1 {
            return Err(bad("folders loop or nest too deep"));
        }
        if size <= 3 {
            return Ok(());
        }
        let from = self.dir_at.get(&(block as u64)).ok_or_else(|| bad("folder reference points nowhere"))? + offset as usize;
        let end = from + size as usize - 3;
        let d = &self.dirs;
        if end > d.len() {
            return Err(bad("folder listing runs past its table"));
        }
        let mut at = from;
        while at + 12 <= end {
            let count = u32_at(d, at)? as usize + 1;
            let start = u32_at(d, at + 4)? as u64;
            at += 12;
            for _ in 0..count {
                let ioff = u16_at(d, at)? as usize;
                let name_len = u16_at(d, at + 6)? as usize + 1;
                let raw = d.get(at + 8..at + 8 + name_len).ok_or_else(|| bad("name runs past its table"))?;
                at += 8 + name_len;
                let name = String::from_utf8_lossy(raw).into_owned();
                if name.is_empty() || name == "." || name == ".." || name.contains('/') {
                    continue;
                }
                let path = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
                let node = self.inode(start, ioff)?;
                let mut entry = Entry {
                    path: path.clone(),
                    mtime: Some(node.mtime as i64),
                    mode: Some(node.mode as u32 & 0o7777),
                    method: compressor_name(self.sb.compressor).to_string(),
                    ..Entry::default()
                };
                match node.kind {
                    Kind::Dir { block, offset, size } => {
                        entry.is_dir = true;
                        entry.size = Some(0);
                        entry.packed = Some(0);
                        out.push(Item { entry, data: None });
                        self.walk(block, offset, size, &path, depth + 1, out)?;
                    }
                    Kind::File { start, size, fragment, frag_offset, blocks } => {
                        entry.size = Some(size);
                        entry.packed = Some(blocks.iter().map(|w| (w & !UNCOMPRESSED_BLOCK) as u64).sum());
                        out.push(Item { entry, data: Some(Data { start, size, fragment, frag_offset, blocks }) });
                    }
                    Kind::Link => {
                        entry.is_link = true;
                        entry.size = Some(0);
                        out.push(Item { entry, data: None });
                    }
                    Kind::Other => {}
                }
            }
        }
        Ok(())
    }

    fn block(&mut self, at: u64, word: u32) -> Result<Vec<u8>> {
        let len = (word & !UNCOMPRESSED_BLOCK) as usize;
        if len > self.sb.block_size as usize + 64 {
            return Err(bad("data block larger than the block size"));
        }
        let mut raw = vec![0u8; len];
        self.src.seek(SeekFrom::Start(self.base + at))?;
        self.src.read_exact(&mut raw).map_err(|_| bad("image ends early"))?;
        if word & UNCOMPRESSED_BLOCK != 0 { Ok(raw) } else { decompress(self.sb.compressor, &raw, self.sb.block_size as usize) }
    }

    fn copy(&mut self, d: &Data, out: &mut dyn io::Write, cache: &mut Option<(u32, Vec<u8>)>) -> Result<()> {
        let bs = self.sb.block_size as u64;
        let mut left = d.size;
        let mut at = d.start;
        for &w in &d.blocks {
            let want = left.min(bs) as usize;
            let len = (w & !UNCOMPRESSED_BLOCK) as u64;
            let data = if len == 0 { vec![0u8; want] } else { self.block(at, w)? };
            at += len;
            if data.len() < want {
                return Err(bad("data block unpacks short"));
            }
            out.write_all(&data[..want])?;
            left -= want as u64;
        }
        if left > 0 {
            if d.fragment == NO_FRAGMENT {
                return Err(bad("file ends early"));
            }
            if cache.as_ref().map(|c| c.0) != Some(d.fragment) {
                let &(start, word) = self.fragments.get(d.fragment as usize).ok_or_else(|| bad("fragment number out of range"))?;
                *cache = Some((d.fragment, self.block(start, word)?));
            }
            let frag = &cache.as_ref().unwrap().1;
            let from = d.frag_offset as usize;
            let tail = frag.get(from..from + left as usize).ok_or_else(|| bad("fragment too short"))?;
            out.write_all(tail)?;
        }
        Ok(())
    }
}

pub fn list(fs: &Fs, set: &VolumeSet, base: u64, format: Format) -> Result<ArchiveInfo> {
    let image = Image::open(fs, set, base)?;
    let entries = image.items()?.into_iter().map(|i| i.entry).collect();
    Ok(ArchiveInfo { format: format.name().into(), read_only: true, entries, ..ArchiveInfo::default() })
}

pub fn visit(fs: &Fs, set: &VolumeSet, base: u64, v: &mut dyn Visitor) -> Result<()> {
    let mut image = Image::open(fs, set, base)?;
    let items = image.items()?;
    let mut cache = None;
    for item in items {
        let Some(mut out) = v.open(&item.entry)? else {
            if item.entry.is_dir {
                v.done(&item.entry)?;
            }
            continue;
        };
        let Some(data) = item.data.as_ref() else {
            drop(out);
            v.done(&item.entry)?;
            continue;
        };
        match image.copy(data, &mut out, &mut cache) {
            Ok(()) => {
                drop(out);
                v.done(&item.entry)?;
            }
            Err(Error::Cancelled) => return Err(Error::Cancelled),
            Err(e) => {
                drop(out);
                v.failed(&item.entry, e)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lz4_literals_and_a_back_reference() {
        // "abc" then a 6-byte copy from 3 back, then a final literal "!".
        let block = [0x32, b'a', b'b', b'c', 3, 0, 0x10, b'!'];
        assert_eq!(lz4_block(&block, 100).unwrap(), b"abcabcabc!");
        assert!(lz4_block(&block, 5).is_err(), "the cap holds");
        assert!(lz4_block(&[0x10, b'a', 9, 0], 100).is_err(), "a reference before the start");
    }

    #[test]
    fn lz4_block_from_the_reference_library() {
        // Made by the reference LZ4 library (high compression): long literal and match lengths.
        let hex = concat!(
            "ff1e54686520717569636b2062726f776e20666f78206a756d7073206f76657220746865206c617a7920646f672e202d",
            "00ffddfff2000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a",
            "2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f505152535455565758595a",
            "5b5c5d5e5f606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f808182838485868788898a",
            "8b8c8d8e8f909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9ba",
            "bbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecfd0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9ea",
            "ebecedeeeff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff780100ff19907461696c20656e6421"
        );
        let block: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
        let mut want = b"The quick brown fox jumps over the lazy dog. ".repeat(12);
        want.extend((0..=255u8).collect::<Vec<_>>());
        want.extend([b'x'; 300]);
        want.extend(b"tail end!");
        assert_eq!(lz4_block(&block, want.len()).unwrap(), want);
    }

    #[test]
    fn appimage_header() {
        let mut h = vec![0u8; 64];
        h[..4].copy_from_slice(b"\x7fELF");
        h[4] = 2;
        h[5] = 1;
        h[8..11].copy_from_slice(b"AI\x02");
        h[0x28..0x30].copy_from_slice(&1000u64.to_le_bytes());
        h[0x3A..0x3C].copy_from_slice(&64u16.to_le_bytes());
        h[0x3C..0x3E].copy_from_slice(&3u16.to_le_bytes());
        assert_eq!(appimage_type(&h), Some(2));
        assert_eq!(appimage_offset(&h), Some(1192));
    }
}
