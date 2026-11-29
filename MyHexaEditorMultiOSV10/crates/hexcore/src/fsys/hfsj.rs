//! The HFS+ / HFSX journal: the volume header's journaled bit (0x2000) and journal info block (flags: in the file
//! system / on another device, the journal's offset and size), the journal header ("JNLx", written in the byte order of
//! the Mac that wrote it — detected by the magic; start, end, size, block list header size, sector size, sequence),
//! then the transactions between start and end in the circular buffer: block list headers (max / number of blocks,
//! bytes used, checksum, flags) each followed by the blocks it lists. As TN1150 replays them, binfo[i].bnum is a sector
//! number in units of jhdr_size (the device's sector size, which may differ from the volume's allocation block size)
//! counted from the start of the device: the data goes to byte bnum × jhdr_size of the device (inside an HFS wrapper the
//! device starts at the wrapper, the HFS+ volume and its journal `offset` further in). Transactions: in the TN1150
//! layout binfo[0].next is non-zero while more block lists of the same transaction follow; journals written by newer
//! macOS mark the first block list of each transaction with BLHDR_FIRST_HEADER (flags 0x2) and keep the transaction's
//! sequence number in binfo[0] (the same word). Each block is named by what it lands on (volume header, allocation /
//! extents / catalog / attributes / startup file, journal info block, other data).
use super::Vol;

fn be16(b: &[u8], o: usize) -> u16 {
    b.get(o..o + 2).map(|s| u16::from_be_bytes([s[0], s[1]])).unwrap_or(0)
}
fn be32(b: &[u8], o: usize) -> u32 {
    b.get(o..o + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}
fn be64(b: &[u8], o: usize) -> u64 {
    (be32(b, o) as u64) << 32 | be32(b, o + 4) as u64
}

const MAGIC: u32 = 0x4a4e_4c78;
const ENDIAN: u32 = 0x1234_5678;
const MAX_TXNS: usize = 1 << 20;
const MAX_LISTS: usize = 1 << 21;

#[derive(Clone, Copy)]
struct Order(bool);
impl Order {
    fn u16(self, b: &[u8], o: usize) -> u16 {
        if self.0 { be16(b, o) } else { b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).unwrap_or(0) }
    }
    fn u32(self, b: &[u8], o: usize) -> u32 {
        if self.0 { be32(b, o) } else { super::u32le(b, o) }
    }
    fn u64(self, b: &[u8], o: usize) -> u64 {
        if self.0 { be64(b, o) } else { super::u64le(b, o) }
    }
}

pub(crate) struct HBlock {
    pub sector: u64,
    /// The HFS+ allocation block the data lands in (counted from the HFS+ volume).
    pub block: u64,
    pub size: u32,
    /// Where the copy is (absolute in the source).
    pub at: u64,
    /// Where it is written (absolute in the source): bnum × jhdr_size from the start of the device.
    pub target: u64,
    pub what: &'static str,
}

pub(crate) struct HTxn {
    /// The sequence number (newer macOS journals); None in the TN1150 layout.
    pub seq: Option<u32>,
    pub lists: u32,
    pub at: u64,
    pub bytes: u64,
    pub blocks: Vec<HBlock>,
}

pub(crate) struct HJournal {
    pub big_endian: bool,
    pub info_block: u64,
    pub flags: u32,
    pub offset: u64,
    pub size: u64,
    pub start: u64,
    pub end: u64,
    pub blhdr_size: u32,
    pub jhdr_size: u32,
    pub sequence: u32,
    pub checksum: u32,
    /// "xnu" (BLHDR_FIRST_HEADER and sequence numbers) or "tn1150" (transactions chained by binfo[0].next).
    pub layout: &'static str,
    pub txns: Vec<HTxn>,
}

pub(crate) enum Found {
    Journal(Box<HJournal>),
    NotJournaled,
    /// The journal is on another device (flags of the info block).
    External(u32),
}

/// The forks of the special files: (kind, extents in allocation blocks).
fn special_files(vh: &[u8]) -> Vec<(&'static str, Vec<(u64, u64)>)> {
    [("allocationFile", 112), ("extentsFile", 192), ("catalogFile", 272), ("attributesFile", 352), ("startupFile", 432)]
        .iter()
        .map(|&(k, o)| (k, (0..8).map(|i| (be32(vh, o + 16 + i * 8) as u64, be32(vh, o + 20 + i * 8) as u64)).filter(|r| r.1 > 0).collect()))
        .collect()
}

pub(crate) fn open(vol: &Vol) -> Result<Found, String> {
    let mut vh = vol.read(1024, 512)?;
    let mut off = 0u64;
    if be16(&vh, 0) == 0x4244 && be16(&vh, 124) == 0x482B {
        let alloc = be32(&vh, 20) as u64;
        off = be16(&vh, 28) as u64 * 512 + be16(&vh, 126) as u64 * alloc;
        vh = vol.read(off + 1024, 512)?;
    }
    let bs = be32(&vh, 40) as u64;
    if bs < 512 || !bs.is_power_of_two() {
        return Err("hfs: bad block size".into());
    }
    if be32(&vh, 4) & 0x2000 == 0 {
        return Ok(Found::NotJournaled);
    }
    let info_block = be32(&vh, 12) as u64;
    let jib = vol.read(off + info_block * bs, 512)?;
    let flags = be32(&jib, 0);
    if flags & 2 != 0 || flags & 1 == 0 {
        return Ok(Found::External(flags));
    }
    let (offset, size) = (be64(&jib, 36), be64(&jib, 44));
    let jh = vol.read(off + offset, 512)?;
    let order = if be32(&jh, 0) == MAGIC && be32(&jh, 4) == ENDIAN {
        Order(true)
    } else if super::u32le(&jh, 0) == MAGIC && super::u32le(&jh, 4) == ENDIAN {
        Order(false)
    } else {
        return Err("hfs: no journal header (JNLx) at the journal offset".into());
    };
    let mut j = HJournal {
        big_endian: order.0, info_block, flags, offset, size,
        start: order.u64(&jh, 8), end: order.u64(&jh, 16), blhdr_size: order.u32(&jh, 32), checksum: order.u32(&jh, 36),
        jhdr_size: order.u32(&jh, 40), sequence: order.u32(&jh, 44), layout: "tn1150", txns: Vec::new(),
    };
    let jsize = if size > 0 { order.u64(&jh, 24).min(size) } else { order.u64(&jh, 24) };
    let (blh, sect) = (j.blhdr_size as u64, j.jhdr_size as u64);
    if !(512..=1 << 20).contains(&blh) || !(512..=65536).contains(&sect) || jsize <= sect || j.start < sect || j.end < sect || j.start >= jsize || j.end >= jsize {
        return Err("hfs: bad journal header".into());
    }
    let specials = special_files(&vh);
    // `byte` counts from the HFS+ volume.
    let what = |byte: u64, len: u64| -> &'static str {
        if byte < 1536 && byte + len > 1024 {
            return "volumeHeader";
        }
        let blk = byte / bs;
        for (k, runs) in &specials {
            if runs.iter().any(|&(s, n)| blk >= s && blk < s + n) {
                return k;
            }
        }
        if blk == info_block {
            return "journalInfo";
        }
        "data"
    };
    // Reads `len` bytes at journal position `pos`, wrapping from the end of the buffer to just after the header.
    let cread = |pos: u64, len: usize| -> Result<Vec<u8>, String> {
        let mut out = Vec::with_capacity(len);
        let mut p = pos;
        while out.len() < len {
            let n = ((jsize - p) as usize).min(len - out.len());
            out.extend_from_slice(&vol.read(off + offset + p, n)?);
            p += n as u64;
            if p >= jsize {
                p = sect;
            }
        }
        Ok(out)
    };
    let adv = |pos: u64, n: u64| -> u64 {
        let mut p = pos + n;
        while p >= jsize {
            p = p - jsize + sect;
        }
        p
    };
    let mut pos = j.start;
    let mut lists = 0usize;
    let mut guard = 0u64;
    // The layout: newer journals flag the first block list of every transaction, so the oldest one has the flag.
    let newer = pos != j.end && order.u32(&cread(pos, blh as usize)?, 12) & 2 != 0;
    j.layout = if newer { "xnu" } else { "tn1150" };
    let mut ended = true;
    while pos != j.end && lists < MAX_LISTS && j.txns.len() < MAX_TXNS {
        let h = cread(pos, blh as usize)?;
        let (num, used, lflags) = (order.u16(&h, 2) as usize, order.u32(&h, 4) as u64, order.u32(&h, 12));
        if num == 0 || used < blh || used > jsize || num * 16 + 16 > blh as usize {
            break;
        }
        lists += 1;
        let next0 = order.u32(&h, 28);
        let starts = if newer { lflags & 2 != 0 || j.txns.is_empty() } else { ended };
        if starts {
            j.txns.push(HTxn { seq: newer.then_some(next0), lists: 0, at: vol.abs(off + offset + pos), bytes: 0, blocks: Vec::new() });
        }
        ended = next0 == 0;
        let t = j.txns.last_mut().unwrap();
        t.lists += 1;
        t.bytes += used;
        let mut data = adv(pos, blh);
        for i in 1..num {
            let o = 16 + i * 16;
            let (sector, size) = (order.u64(&h, o), order.u32(&h, o + 8));
            let byte = sector.saturating_mul(sect);
            let inner = byte.saturating_sub(off);
            let killed = sector == u64::MAX;
            t.blocks.push(HBlock { sector, block: if killed { 0 } else { inner / bs }, size, at: vol.abs(off + offset + data), target: if killed { 0 } else { vol.abs(byte) }, what: if killed { "killed" } else if byte < off { "wrapper" } else { what(inner, size as u64) } });
            data = adv(data, size as u64);
        }
        pos = adv(pos, used);
        guard += used;
        if guard > jsize.saturating_mul(2) {
            break;
        }
    }
    Ok(Found::Journal(Box::new(j)))
}
