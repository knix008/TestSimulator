//! The ext3 / ext4 journal (jbd2, big-endian): in inode 8 (s_journal_inum), on this volume when it is itself a journal
//! device (INCOMPAT_JOURNAL_DEV), or on another partition of the source whose journal device UUID is s_journal_uuid.
//! The journal superblock (v1 / v2: block size, length, first block, sequence, start, features, UUID), then descriptor
//! blocks (tags of 8 / 12 bytes, 10 / 14 with CSUM_V2, 16 with CSUM_V3; 64BIT high block numbers; ESCAPE, SAME_UUID,
//! DELETED, LAST_TAG flags; a 4-byte tail with checksums) followed by their data blocks, commit blocks (commit time)
//! and revoke blocks (4- or 8-byte block numbers). The whole journal area is scanned, so older (checkpointed)
//! transactions still in the log are found too; transactions are grouped by sequence number.
//! Each journaled block is named by the file system layout (superblock, group descriptors, bitmaps, inode table with
//! its inodes, other data). A "view" at transaction S is the volume with every block copied by the committed
//! transactions up to S put back (the latest copy at or before S), which lets the ext reader show older inodes and
//! files (`journalSeq`).
use super::ext::{self, Layout};
use super::view::{Overlay, Piece};
use super::{u16le, u32le, unix_text, Vol};
use crate::doc::Bytes;
use crate::util::{no_progress, Progress};
use std::collections::BTreeMap;

pub(crate) const MAGIC: u32 = 0xC03B_3998;
const MAX_BLOCKS: u64 = 1 << 24;
const MAX_TAGS: usize = 4_000_000;

fn be16(b: &[u8], o: usize) -> u16 {
    b.get(o..o + 2).map(|s| u16::from_be_bytes([s[0], s[1]])).unwrap_or(0)
}
fn be32(b: &[u8], o: usize) -> u32 {
    b.get(o..o + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}
fn be64(b: &[u8], o: usize) -> u64 {
    (be32(b, o) as u64) << 32 | be32(b, o + 4) as u64
}

pub(crate) fn uuid_text(u: &[u8]) -> String {
    let h: Vec<String> = u.iter().map(|b| format!("{b:02x}")).collect();
    if h.len() < 16 {
        return h.concat();
    }
    format!("{}-{}-{}-{}-{}", h[0..4].concat(), h[4..6].concat(), h[6..8].concat(), h[8..10].concat(), h[10..16].concat())
}

#[derive(Debug, Clone)]
pub(crate) struct Sb {
    pub version: u32,
    pub bs: u64,
    pub maxlen: u64,
    pub first: u64,
    pub sequence: u32,
    pub start: u64,
    pub errno: i32,
    pub compat: u32,
    pub incompat: u32,
    pub ro: u32,
    pub uuid: String,
    pub users: u32,
    pub tag: usize,
}

impl Sb {
    pub fn is64(&self) -> bool {
        self.incompat & 0x2 != 0
    }
    pub fn csum(&self) -> bool {
        self.incompat & 0x18 != 0
    }
    pub fn features(&self) -> Vec<&'static str> {
        let mut f = Vec::new();
        if self.compat & 0x1 != 0 { f.push("CHECKSUM") }
        if self.incompat & 0x1 != 0 { f.push("REVOKE") }
        if self.incompat & 0x2 != 0 { f.push("64BIT") }
        if self.incompat & 0x4 != 0 { f.push("ASYNC_COMMIT") }
        if self.incompat & 0x8 != 0 { f.push("CSUM_V2") }
        if self.incompat & 0x10 != 0 { f.push("CSUM_V3") }
        if self.incompat & 0x20 != 0 { f.push("FAST_COMMIT") }
        f
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Tag {
    pub fs_block: u64,
    pub jblock: u64,
    pub at: u64,
    pub flags: u32,
}

#[derive(Debug, Default)]
pub(crate) struct Txn {
    pub seq: u32,
    pub tags: Vec<Tag>,
    pub revoked: Vec<u64>,
    pub commit: Option<(u64, u32)>,
    pub descriptors: u32,
    pub first: Option<u64>,
    pub commit_at: Option<u64>,
}

impl Txn {
    pub fn commit_text(&self) -> String {
        self.commit.map(|(s, _)| unix_text(s as i64)).unwrap_or_default()
    }
}

pub(crate) struct Journal {
    pub sb: Sb,
    /// "inode" (inode 8), "device" (this volume is the journal device), "external" (another partition).
    pub location: &'static str,
    pub sb_at: u64,
    pub inode: u32,
    pub device: Option<u64>,
    pub txns: Vec<Txn>,
    pub layout: Layout,
}

pub(crate) enum Found {
    Journal(Box<Journal>),
    /// ext2 or a volume without a journal.
    None,
    /// The journal is on another device that is not in this source (its UUID).
    External(String),
}

enum Map {
    Extents(Vec<(i64, u64)>),
    Linear(u64),
}

impl Map {
    fn abs(&self, k: u64, bs: u64) -> Option<u64> {
        match self {
            Map::Linear(base) => base.checked_add(k.checked_mul(bs)?),
            Map::Extents(list) => {
                let mut pos = k.checked_mul(bs)?;
                for &(off, len) in list {
                    if pos < len {
                        return if off < 0 { None } else { Some(off as u64 + pos) };
                    }
                    pos -= len;
                }
                None
            }
        }
    }
}

/// What a file system block is, by the layout: (kind, group, inodes first..=last for inode table blocks).
pub(crate) fn what(l: &Layout, b: u64) -> (&'static str, Option<u64>, Option<(u64, u64)>) {
    if b == l.first_block {
        return ("superblock", Some(0), None);
    }
    if b > l.first_block && b <= l.first_block + l.gdt_blocks {
        return ("groupDescriptors", Some(0), None);
    }
    let ipb = (l.bs / l.inode_size.max(1)).max(1);
    let itb = (l.ipg * l.inode_size).div_ceil(l.bs);
    for (g, &(bb, ib, it)) in l.groups.iter().enumerate() {
        let g = g as u64;
        if b == bb {
            return ("blockBitmap", Some(g), None);
        }
        if b == ib {
            return ("inodeBitmap", Some(g), None);
        }
        if it > 0 && b >= it && b < it + itb {
            let first = g * l.ipg + (b - it) * ipb + 1;
            return ("inodeTable", Some(g), Some((first, first + ipb - 1)));
        }
    }
    ("data", None, None)
}

/// The journal of the ext volume at `base`.
pub(crate) fn open(src: &dyn Bytes, base: u64, progress: &mut Progress) -> Result<Found, String> {
    let vol = Vol { src, base };
    let layout = ext::layout(&vol)?;
    let (compat, incompat) = (u32le(&layout.sb, 92), u32le(&layout.sb, 96));
    if incompat & 0x8 != 0 {
        let k = layout.first_block + 1;
        return scan(src, Map::Linear(base), k, layout, "device", 0, Some(base), progress).map(|j| Found::Journal(Box::new(j)));
    }
    if compat & 0x4 == 0 {
        return Ok(Found::None);
    }
    let inum = u32le(&layout.sb, 0xE0);
    if inum != 0 {
        let e = ext::file(&vol, 4, &inum.to_string())?;
        if e.extents.is_empty() {
            return Err(format!("ext: the journal inode {inum} has no blocks"));
        }
        return scan(src, Map::Extents(e.extents), 0, layout, "inode", inum, None, progress).map(|j| Found::Journal(Box::new(j)));
    }
    let want = layout.sb[0xD0..0xE0].to_vec();
    if want.iter().all(|&b| b == 0) {
        return Ok(Found::None);
    }
    // An external journal: a journal device with that UUID among the partitions of the source.
    if let Ok(parts) = super::part::partitions(src) {
        for p in parts["partitions"].as_array().into_iter().flatten() {
            let off = p["offset"].as_u64().unwrap_or(0);
            if off == base {
                continue;
            }
            let Ok(l) = ext::layout(&Vol { src, base: off }) else { continue };
            if u32le(&l.sb, 96) & 0x8 != 0 && l.sb[104..120] == want[..] {
                let k = l.first_block + 1;
                return scan(src, Map::Linear(off), k, layout, "external", 0, Some(off), progress).map(|j| Found::Journal(Box::new(j)));
            }
        }
    }
    Ok(Found::External(uuid_text(&want)))
}

#[allow(clippy::too_many_arguments)]
fn scan(src: &dyn Bytes, map: Map, sbk: u64, layout: Layout, location: &'static str, inode: u32, device: Option<u64>, progress: &mut Progress) -> Result<Journal, String> {
    let read = |at: u64, len: usize| -> Result<Vec<u8>, String> {
        if at.saturating_add(len as u64) > src.len() {
            return Err(format!("jbd2: read past the end of the data (at {at:#x})"));
        }
        let mut b = vec![0u8; len];
        src.read(at, &mut b)?;
        Ok(b)
    };
    let sb_at = map.abs(sbk, layout.bs).ok_or("jbd2: the journal superblock is not mapped")?;
    let h = read(sb_at, 1024)?;
    let version = match (be32(&h, 0), be32(&h, 4)) {
        (MAGIC, 3) => 1,
        (MAGIC, 4) => 2,
        _ => return Err("jbd2: no journal superblock".into()),
    };
    let bs = be32(&h, 12) as u64;
    if !(1024..=65536).contains(&bs) || !bs.is_power_of_two() {
        return Err("jbd2: bad journal block size".into());
    }
    let (compat, incompat, ro) = if version == 2 { (be32(&h, 36), be32(&h, 40), be32(&h, 44)) } else { (0, 0, 0) };
    let tag = if incompat & 0x10 != 0 {
        16
    } else {
        let s = 12 + if incompat & 0x8 != 0 { 2 } else { 0 };
        if incompat & 0x2 != 0 { s } else { s - 4 }
    };
    let sb = Sb {
        version, bs, maxlen: (be32(&h, 16) as u64).min(MAX_BLOCKS), first: (be32(&h, 20) as u64).max(1), sequence: be32(&h, 24), start: be32(&h, 28) as u64,
        errno: be32(&h, 32) as i32, compat, incompat, ro, uuid: if version == 2 { uuid_text(&h[48..64]) } else { String::new() },
        users: if version == 2 { be32(&h, 64) } else { 0 }, tag,
    };
    if sb.first >= sb.maxlen {
        return Err("jbd2: bad journal length".into());
    }
    let wrap = |j: u64| if j >= sb.maxlen { sb.first + (j - sb.maxlen) % (sb.maxlen - sb.first) } else { j };
    // For a journal device, block numbers count from the start of the device; in inode 8 from the journal's start.
    let mut txns: BTreeMap<u32, Txn> = BTreeMap::new();
    let (tail, total) = (if sb.csum() { 4 } else { 0 }, sb.maxlen);
    let mut tags_seen = 0usize;
    let mut k = sb.first;
    while k < total && tags_seen < MAX_TAGS {
        if k.is_multiple_of(1024) && !progress(k, total) {
            return Err("cancelled".into());
        }
        let Some(at) = map.abs(k, bs) else { k += 1; continue };
        let Ok(hd) = read(at, 12) else { break };
        if be32(&hd, 0) != MAGIC {
            k += 1;
            continue;
        }
        let (kind, seq) = (be32(&hd, 4), be32(&hd, 8));
        match kind {
            1 => {
                let b = read(at, bs as usize)?;
                let t = txns.entry(seq).or_insert_with(|| Txn { seq, ..Default::default() });
                t.descriptors += 1;
                t.first.get_or_insert(k);
                let (mut pos, mut i) = (12usize, 0u64);
                while pos + tag <= bs as usize - tail {
                    let (lo, flags, hi) = if tag == 16 {
                        (be32(&b, pos), be32(&b, pos + 4), be32(&b, pos + 8))
                    } else {
                        (be32(&b, pos), be16(&b, pos + 6) as u32, if sb.is64() { be32(&b, pos + 8) } else { 0 })
                    };
                    let fs_block = lo as u64 | if sb.is64() { (hi as u64) << 32 } else { 0 };
                    let jblock = wrap(k + 1 + i);
                    if let Some(at) = map.abs(jblock, bs) {
                        t.tags.push(Tag { fs_block, jblock, at, flags });
                        tags_seen += 1;
                    }
                    i += 1;
                    pos += tag;
                    if flags & 2 == 0 {
                        pos += 16;
                    }
                    if flags & 8 != 0 {
                        break;
                    }
                }
                k += 1 + i;
            }
            2 => {
                let b = read(at, 64)?;
                let t = txns.entry(seq).or_insert_with(|| Txn { seq, ..Default::default() });
                t.commit = Some((be64(&b, 48), be32(&b, 56)));
                t.commit_at = Some(k);
                t.first.get_or_insert(k);
                k += 1;
            }
            5 => {
                let b = read(at, bs as usize)?;
                let t = txns.entry(seq).or_insert_with(|| Txn { seq, ..Default::default() });
                t.first.get_or_insert(k);
                let size = if sb.is64() { 8 } else { 4 };
                let count = (be32(&b, 12) as usize).min(bs as usize - tail);
                let mut pos = 16;
                while pos + size <= count && t.revoked.len() < 1 << 20 {
                    t.revoked.push(if size == 8 { be64(&b, pos) } else { be32(&b, pos) as u64 });
                    pos += size;
                }
                k += 1;
            }
            _ => k += 1,
        }
    }
    Ok(Journal { sb, location, sb_at, inode, device, txns: txns.into_values().collect(), layout })
}

/// The bytes of a journal copy (ESCAPE: its first word was the journal magic and is put back).
pub(crate) fn tag_bytes(src: &dyn Bytes, t: &Tag, bs: u64) -> Result<Vec<u8>, String> {
    if t.at.saturating_add(bs) > src.len() {
        return Err("jbd2: a journal block is past the end of the data".into());
    }
    let mut b = vec![0u8; bs as usize];
    src.read(t.at, &mut b)?;
    if t.flags & 1 != 0 {
        b[..4].copy_from_slice(&MAGIC.to_be_bytes());
    }
    Ok(b)
}

/// The ext volume at `base` as it was after transaction `seq` (see the module comment).
pub(crate) fn view(src: &dyn Bytes, base: u64, seq: u32) -> Result<Overlay<'_>, String> {
    let mut p = no_progress();
    let j = match open(src, base, &mut p)? {
        Found::Journal(j) => j,
        Found::None => return Err("this ext volume has no journal".into()),
        Found::External(u) => return Err(format!("the journal is on another device ({u})")),
    };
    if !j.txns.iter().any(|t| t.seq == seq) {
        return Err(format!("the journal has no transaction {seq}"));
    }
    if j.sb.bs != j.layout.bs {
        return Err("jbd2: the journal block size differs from the file system's".into());
    }
    let bs = j.layout.bs;
    let mut map = BTreeMap::new();
    for t in j.txns.iter().filter(|t| t.seq <= seq && (t.commit.is_some() || t.seq == seq)) {
        for tag in &t.tags {
            let Some(at) = tag.fs_block.checked_mul(bs).and_then(|o| o.checked_add(base)) else { continue };
            let piece = if tag.flags & 1 != 0 { Piece::Data(tag_bytes(src, tag, bs)?) } else { Piece::At(tag.at) };
            map.insert(at, piece);
        }
    }
    Ok(Overlay { src, block: bs, map, zeros: Vec::new() })
}

pub(crate) struct InodeVersion {
    pub seq: Option<u32>,
    pub commit: String,
    pub at: u64,
    pub mode: u16,
    pub size: u64,
    pub links: u16,
    pub atime: u32,
    pub ctime: u32,
    pub mtime: u32,
    pub dtime: u32,
    pub flags: u32,
}

fn inode_version(b: &[u8], seq: Option<u32>, commit: String, at: u64) -> InodeVersion {
    InodeVersion {
        seq, commit, at, mode: u16le(b, 0), size: u32le(b, 4) as u64 | (u32le(b, 108) as u64) << 32, links: u16le(b, 26),
        atime: u32le(b, 8), ctime: u32le(b, 12), mtime: u32le(b, 16), dtime: u32le(b, 20), flags: u32le(b, 32),
    }
}

/// Inode `n` in every journal copy of its inode table block (oldest first), then as it is on the volume now (seq None).
pub(crate) fn inode_versions(src: &dyn Bytes, base: u64, j: &Journal, n: u64) -> Result<Vec<InodeVersion>, String> {
    let l = &j.layout;
    if n == 0 || l.ipg == 0 {
        return Err(format!("inode {n} is outside the volume"));
    }
    let (group, index) = ((n - 1) / l.ipg, (n - 1) % l.ipg);
    let &(_, _, table) = l.groups.get(group as usize).ok_or_else(|| format!("inode {n} is outside the volume"))?;
    let byte = index * l.inode_size;
    let (block, off) = (table + byte / l.bs, (byte % l.bs) as usize);
    let isz = (l.inode_size as usize).min(256);
    let mut out = Vec::new();
    for t in &j.txns {
        for tag in t.tags.iter().filter(|x| x.fs_block == block) {
            let b = tag_bytes(src, tag, j.sb.bs)?;
            if let Some(raw) = b.get(off..off + isz) {
                out.push(inode_version(raw, Some(t.seq), t.commit_text(), tag.at + off as u64));
            }
        }
    }
    let at = base.saturating_add(block.saturating_mul(l.bs)).saturating_add(off as u64);
    if at.saturating_add(isz as u64) <= src.len() {
        let mut raw = vec![0u8; isz];
        src.read(at, &mut raw)?;
        out.push(inode_version(&raw, None, String::new(), at));
    }
    Ok(out)
}
