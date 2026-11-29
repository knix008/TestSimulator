//! NTFS journals. $LogFile (MFT record 2): two restart pages ("RSTR": system / log page size, the restart area with
//! the current LSN, sequence-number bits, the client records), then log record pages ("RCRD", update sequence fixups)
//! holding log records (48-byte header: LSN, previous / undo-next LSN, client data length, record type, transaction;
//! client data: redo / undo operations with their data, target attribute, target VCN, cluster block offset, LCNs).
//! Records span pages; the buffer (tail) copies are folded by LSN. For operations on MFT records the target record is
//! (VCN × cluster size + cluster block offset × 512) / record size.
//! $Extend\$UsnJrnl:$J, the change journal: USN_RECORD_V2 / V3 / V4 (USN, time, reasons, file name, file and parent
//! references, attributes), found in the stream's allocated runs (its sparse start is skipped).
use super::{filetime_text, ntfs, u16le, u32le, u64le, utf16, Entry, Vol};
use crate::doc::Bytes;
use crate::util::Progress;
use std::collections::BTreeMap;

const MAX_LOG_RECORDS: usize = 2_000_000;
const MAX_USN_RECORDS: usize = 4_000_000;

/// `len` bytes at `pos` of a stream (resident data or extents, sparse runs as zeros), short at its end.
pub(crate) fn stream_read(src: &dyn Bytes, e: &Entry, pos: u64, len: usize) -> Result<Vec<u8>, String> {
    let end = pos.saturating_add(len as u64).min(e.size);
    if pos >= end {
        return Ok(Vec::new());
    }
    if let Some(r) = &e.resident {
        return Ok(r.get(pos as usize..(end as usize).min(r.len())).unwrap_or(&[]).to_vec());
    }
    let mut out = vec![0u8; (end - pos) as usize];
    let mut v = 0u64;
    for &(off, l) in &e.extents {
        let (s, t) = (v.max(pos), v.saturating_add(l).min(end));
        if t > s && off >= 0 {
            let at = off as u64 + (s - v);
            if at.saturating_add(t - s) > src.len() {
                return Err(format!("the stream runs past the end of the source (at {at:#x})"));
            }
            src.read(at, &mut out[(s - pos) as usize..(t - pos) as usize])?;
        }
        v = v.saturating_add(l);
        if v >= end {
            break;
        }
    }
    Ok(out)
}

/// The absolute source offset of stream position `pos` (-1 when sparse or resident).
pub(crate) fn abs_of(e: &Entry, pos: u64) -> i64 {
    let mut v = 0u64;
    for &(off, l) in &e.extents {
        if pos < v + l {
            return if off < 0 { -1 } else { off + (pos - v) as i64 };
        }
        v += l;
    }
    -1
}

/// Undoes the update sequence of a multi-sector structure (every 512 bytes); false when a sector end did not match.
pub(crate) fn fixups(buf: &mut [u8]) -> bool {
    let (off, count) = (u16le(buf, 4) as usize, u16le(buf, 6) as usize);
    if count == 0 || off + count * 2 > buf.len() {
        return false;
    }
    let usn = [buf[off], buf[off + 1]];
    let mut ok = true;
    for k in 1..count {
        let pos = k * 512 - 2;
        if pos + 2 > buf.len() {
            break;
        }
        ok &= buf[pos..pos + 2] == usn;
        buf[pos] = buf[off + 2 * k];
        buf[pos + 1] = buf[off + 2 * k + 1];
    }
    ok
}

pub(crate) fn op_name(op: u16) -> &'static str {
    const NAMES: [&str; 38] = [
        "Noop", "CompensationLogRecord", "InitializeFileRecordSegment", "DeallocateFileRecordSegment", "WriteEndOfFileRecordSegment",
        "CreateAttribute", "DeleteAttribute", "UpdateResidentValue", "UpdateNonresidentValue", "UpdateMappingPairs", "DeleteDirtyClusters",
        "SetNewAttributeSizes", "AddIndexEntryRoot", "DeleteIndexEntryRoot", "AddIndexEntryAllocation", "DeleteIndexEntryAllocation",
        "WriteEndOfIndexBuffer", "SetIndexEntryVcnRoot", "SetIndexEntryVcnAllocation", "UpdateFileNameRoot", "UpdateFileNameAllocation",
        "SetBitsInNonresidentBitMap", "ClearBitsInNonresidentBitMap", "HotFix", "EndTopLevelAction", "PrepareTransaction",
        "CommitTransaction", "ForgetTransaction", "OpenNonresidentAttribute", "OpenAttributeTableDump", "AttributeNamesDump",
        "DirtyPageTableDump", "TransactionTableDump", "UpdateRecordDataRoot", "UpdateRecordDataAllocation", "UpdateRelativeDataInIndex",
        "UpdateRelativeDataInIndex2", "ZeroEndOfFileRecord",
    ];
    NAMES.get(op as usize).copied().unwrap_or("Unknown")
}

/// Operations whose target is an MFT record.
fn on_record(op: u16) -> bool {
    matches!(op, 2..=7 | 9 | 11..=13 | 17 | 19 | 33 | 37)
}

pub(crate) fn attr_name(t: u32) -> &'static str {
    match t {
        0x10 => "$STANDARD_INFORMATION",
        0x20 => "$ATTRIBUTE_LIST",
        0x30 => "$FILE_NAME",
        0x40 => "$OBJECT_ID",
        0x50 => "$SECURITY_DESCRIPTOR",
        0x60 => "$VOLUME_NAME",
        0x70 => "$VOLUME_INFORMATION",
        0x80 => "$DATA",
        0x90 => "$INDEX_ROOT",
        0xA0 => "$INDEX_ALLOCATION",
        0xB0 => "$BITMAP",
        0xC0 => "$REPARSE_POINT",
        0xD0 => "$EA_INFORMATION",
        0xE0 => "$EA",
        0x100 => "$LOGGED_UTILITY_STREAM",
        _ => "",
    }
}

pub(crate) struct Restart {
    pub at: i64,
    pub magic: String,
    pub sys_page: u32,
    pub log_page: u32,
    pub version: String,
    pub current_lsn: u64,
    pub seq_bits: u32,
    pub clients: Vec<(String, u64, u64)>,
    pub file_size: u64,
    pub data_offset: u16,
    pub flags: u16,
}

pub(crate) struct LogRec {
    pub lsn: u64,
    pub prev: u64,
    pub undo_next: u64,
    pub kind: u32,
    pub txn: u32,
    pub flags: u16,
    pub redo: u16,
    pub undo: u16,
    pub redo_len: u16,
    pub undo_len: u16,
    pub target_attr: u16,
    pub vcn: u64,
    pub cbo: u16,
    pub rec_off: u16,
    pub attr_off: u16,
    pub lcns: Vec<u64>,
    pub record: Option<u64>,
    pub attr_type: Option<u32>,
    pub length: u32,
    pub at: i64,
    pub redo_data: Vec<u8>,
}

pub(crate) struct LogFile {
    pub restarts: Vec<Restart>,
    pub size: u64,
    pub pages: u64,
    pub records: Vec<LogRec>,
}

/// Cluster size and MFT record size from the boot sector.
fn geometry(vol: &Vol) -> (u64, u64) {
    let Ok(b) = vol.read(0, 512) else { return (4096, 1024) };
    let bps = u16le(&b, 11) as u64;
    let spcb = b[13];
    let spc = if spcb > 0x80 { 1u64 << (256 - spcb as u32).min(31) } else { spcb as u64 };
    let cs = (bps * spc).max(512);
    let cpr = b[64] as i8;
    let rec = if cpr < 0 { 1u64 << (-(cpr as i32)).min(20) } else { cpr as u64 * cs };
    (cs, rec.max(256))
}

fn parse_restart(page: &mut [u8], at: i64) -> Option<Restart> {
    let magic = String::from_utf8_lossy(&page[..4]).into_owned();
    if magic != "RSTR" && magic != "CHKD" {
        return None;
    }
    fixups(page);
    let ra = u16le(page, 24) as usize;
    let a = page.get(ra..)?;
    let client_at = u16le(a, 22) as usize;
    let count = u16le(a, 8) as usize;
    let mut clients = Vec::new();
    for i in 0..count.min(8) {
        let c = ra + client_at + i * 160;
        if c + 160 > page.len() {
            break;
        }
        let n = (u32le(page, c + 28) as usize).min(128);
        clients.push((utf16(&page[c + 32..c + 32 + n]), u64le(page, c), u64le(page, c + 8)));
    }
    Some(Restart {
        at,
        magic,
        sys_page: u32le(page, 16),
        log_page: u32le(page, 20),
        version: format!("{}.{}", u16le(page, 28) as i16, u16le(page, 26) as i16),
        current_lsn: u64le(a, 0),
        seq_bits: u32le(a, 16),
        clients,
        file_size: u64le(a, 24),
        data_offset: u16le(a, 38),
        flags: u16le(a, 14),
    })
}

fn decode(r: &[u8], at: i64, cs: u64, rec_size: u64) -> Option<LogRec> {
    if r.len() < 48 {
        return None;
    }
    let kind = u32le(r, 32);
    let c = &r[48..];
    let mut x = LogRec {
        lsn: u64le(r, 0), prev: u64le(r, 8), undo_next: u64le(r, 16), kind, txn: u32le(r, 36), flags: u16le(r, 40),
        redo: 0, undo: 0, redo_len: 0, undo_len: 0, target_attr: 0, vcn: 0, cbo: 0, rec_off: 0, attr_off: 0, lcns: Vec::new(),
        record: None, attr_type: None, length: r.len() as u32, at, redo_data: Vec::new(),
    };
    if kind == 1 && c.len() >= 32 {
        x.redo = u16le(c, 0);
        x.undo = u16le(c, 2);
        let (ro, rl, uo, ul) = (u16le(c, 4) as usize, u16le(c, 6) as usize, u16le(c, 8) as usize, u16le(c, 10) as usize);
        x.redo_len = rl as u16;
        x.undo_len = ul as u16;
        x.target_attr = u16le(c, 12);
        let n = u16le(c, 14) as usize;
        x.rec_off = u16le(c, 16);
        x.attr_off = u16le(c, 18);
        x.cbo = u16le(c, 20);
        x.vcn = u64le(c, 24);
        x.lcns = (0..n.min(64)).filter(|i| 40 + i * 8 <= c.len()).map(|i| u64le(c, 32 + i * 8)).collect();
        x.redo_data = c.get(ro..ro + rl).unwrap_or(&[]).to_vec();
        let undo_data = c.get(uo..uo + ul).unwrap_or(&[]);
        if on_record(x.redo) || on_record(x.undo) {
            x.record = Some((x.vcn.saturating_mul(cs) + x.cbo as u64 * 512) / rec_size);
        }
        x.attr_type = if x.redo == 5 && x.redo_data.len() >= 4 {
            Some(u32le(&x.redo_data, 0))
        } else if x.undo == 5 && undo_data.len() >= 4 {
            Some(u32le(undo_data, 0))
        } else {
            None
        };
    }
    Some(x)
}

/// The $LogFile of the volume (None when MFT record 2 is not $LogFile).
pub(crate) fn logfile(vol: &Vol, progress: &mut Progress) -> Result<Option<LogFile>, String> {
    let Ok(e) = ntfs::file(vol, "2") else { return Ok(None) };
    if e.name != "$LogFile" || e.size == 0 {
        return Ok(None);
    }
    let (cs, rec_size) = geometry(vol);
    let head = stream_read(vol.src, &e, 0, 512)?;
    let sys = u32le(&head, 16) as u64;
    if !(512..=65536).contains(&sys) || !sys.is_power_of_two() {
        return Err("NTFS: $LogFile has no restart page".into());
    }
    let mut restarts = Vec::new();
    for i in 0..2 {
        let mut p = stream_read(vol.src, &e, i * sys, sys as usize)?;
        if let Some(r) = parse_restart(&mut p, abs_of(&e, i * sys)) {
            restarts.push(r);
        }
    }
    let best = restarts.iter().max_by_key(|r| r.current_lsn).ok_or("NTFS: $LogFile has no restart page")?;
    let page = if (512..=65536).contains(&best.log_page) && best.log_page.is_power_of_two() { best.log_page as u64 } else { 4096 };
    let data_off = if best.data_offset >= 0x28 && (best.data_offset as u64) < page { best.data_offset as usize } else { 0x40 };
    let mut found: BTreeMap<u64, LogRec> = BTreeMap::new();
    let first = 2 * sys;
    let pages = e.size.saturating_sub(first) / page;
    let mut carry: Option<(Vec<u8>, usize, i64)> = None;
    for i in 0..pages {
        if i % 64 == 0 && !progress(i, pages) {
            return Err("cancelled".into());
        }
        if found.len() >= MAX_LOG_RECORDS {
            break;
        }
        let pos = first + i * page;
        let mut p = stream_read(vol.src, &e, pos, page as usize)?;
        if &p[..4] != b"RCRD" {
            carry = None;
            continue;
        }
        fixups(&mut p);
        let page_len = p.len();
        let mut at = data_off;
        if let Some((mut buf, need, rat)) = carry.take() {
            let take = need.min(page_len - data_off);
            buf.extend_from_slice(&p[data_off..data_off + take]);
            if take == need {
                if let Some(r) = decode(&buf, rat, cs, rec_size) {
                    found.entry(r.lsn).or_insert(r);
                }
                at = (data_off + take + 7) & !7;
            } else {
                carry = Some((buf, need - take, rat));
                continue;
            }
        }
        while at + 48 <= page_len {
            let lsn = u64le(&p, at);
            let kind = u32le(&p, at + 32);
            let clen = u32le(&p, at + 24) as usize;
            if lsn == 0 || !(1..=2).contains(&kind) || clen > 1 << 20 {
                break;
            }
            let total = 48 + clen;
            let rat = abs_of(&e, pos + at as u64);
            if at + total <= page_len {
                if let Some(r) = decode(&p[at..at + total], rat, cs, rec_size) {
                    found.entry(r.lsn).or_insert(r);
                }
                at = (at + total + 7) & !7;
            } else {
                carry = Some((p[at..].to_vec(), total - (page_len - at), rat));
                break;
            }
        }
    }
    Ok(Some(LogFile { restarts, size: e.size, pages, records: found.into_values().collect() }))
}

// ───────── the change journal

pub(crate) struct Usn {
    pub usn: i64,
    pub major: u16,
    pub minor: u16,
    pub file: String,
    pub parent: String,
    pub time: u64,
    pub reason: u32,
    pub source: u32,
    pub security: u32,
    pub attributes: u32,
    pub name: String,
    pub extents: Vec<(i64, i64)>,
    pub at: i64,
}

pub(crate) const REASONS: [(u32, &str); 23] = [
    (0x1, "DATA_OVERWRITE"), (0x2, "DATA_EXTEND"), (0x4, "DATA_TRUNCATION"), (0x10, "NAMED_DATA_OVERWRITE"), (0x20, "NAMED_DATA_EXTEND"),
    (0x40, "NAMED_DATA_TRUNCATION"), (0x100, "FILE_CREATE"), (0x200, "FILE_DELETE"), (0x400, "EA_CHANGE"), (0x800, "SECURITY_CHANGE"),
    (0x1000, "RENAME_OLD_NAME"), (0x2000, "RENAME_NEW_NAME"), (0x4000, "INDEXABLE_CHANGE"), (0x8000, "BASIC_INFO_CHANGE"),
    (0x10000, "HARD_LINK_CHANGE"), (0x20000, "COMPRESSION_CHANGE"), (0x40000, "ENCRYPTION_CHANGE"), (0x80000, "OBJECT_ID_CHANGE"),
    (0x100000, "REPARSE_POINT_CHANGE"), (0x200000, "STREAM_CHANGE"), (0x400000, "TRANSACTED_CHANGE"), (0x800000, "INTEGRITY_CHANGE"),
    (0x80000000, "CLOSE"),
];

pub(crate) fn reasons(r: u32) -> Vec<&'static str> {
    REASONS.iter().filter(|(bit, _)| r & bit != 0).map(|(_, n)| *n).collect()
}

/// A 64-bit file reference as "record-sequence".
fn ref64(r: u64) -> String {
    format!("{}-{}", r & 0xFFFF_FFFF_FFFF, r >> 48)
}
/// A 128-bit file id (V3 / V4): as a 64-bit reference when the high half is zero (NTFS), else hex.
fn ref128(b: &[u8]) -> String {
    let (lo, hi) = (u64le(b, 0), u64le(b, 8));
    if hi == 0 { ref64(lo) } else { format!("{hi:016X}{lo:016X}") }
}

fn usn_record(r: &[u8], at: i64) -> Option<Usn> {
    let (major, minor) = (u16le(r, 4), u16le(r, 6));
    let mut u = Usn { usn: 0, major, minor, file: String::new(), parent: String::new(), time: 0, reason: 0, source: 0, security: 0, attributes: 0, name: String::new(), extents: Vec::new(), at };
    let name = |len: u16, off: u16| -> String { r.get(off as usize..off as usize + len as usize).map(utf16).unwrap_or_default() };
    match major {
        2 => {
            u.file = ref64(u64le(r, 8));
            u.parent = ref64(u64le(r, 16));
            u.usn = u64le(r, 24) as i64;
            u.time = u64le(r, 32);
            u.reason = u32le(r, 40);
            u.source = u32le(r, 44);
            u.security = u32le(r, 48);
            u.attributes = u32le(r, 52);
            u.name = name(u16le(r, 56), u16le(r, 58));
        }
        3 => {
            u.file = ref128(&r[8..24]);
            u.parent = ref128(&r[24..40]);
            u.usn = u64le(r, 40) as i64;
            u.time = u64le(r, 48);
            u.reason = u32le(r, 56);
            u.source = u32le(r, 60);
            u.security = u32le(r, 64);
            u.attributes = u32le(r, 68);
            u.name = name(u16le(r, 72), u16le(r, 74));
        }
        4 => {
            u.file = ref128(&r[8..24]);
            u.parent = ref128(&r[24..40]);
            u.usn = u64le(r, 40) as i64;
            u.reason = u32le(r, 48);
            u.source = u32le(r, 52);
            let n = u16le(r, 60) as usize;
            let size = (u16le(r, 62) as usize).max(16);
            for i in 0..n.min(256) {
                let o = 64 + i * size;
                if o + 16 > r.len() {
                    break;
                }
                u.extents.push((u64le(r, o) as i64, u64le(r, o + 8) as i64));
            }
        }
        _ => return None,
    }
    Some(u)
}

pub(crate) struct UsnJournal {
    pub size: u64,
    pub allocated: u64,
    pub max: Option<(u64, u64, u64, i64)>,
    pub records: Vec<Usn>,
}

/// $Extend\$UsnJrnl: the $J stream's records (and the $Max settings); None when the volume has no change journal.
pub(crate) fn usn(vol: &Vol, progress: &mut Progress) -> Result<Option<UsnJournal>, String> {
    let root = ntfs::list(vol, None, true)?;
    let Some(ext) = root.entries.iter().find(|e| e.dir && e.name == "$Extend" && !e.deleted) else { return Ok(None) };
    let dir = ntfs::list(vol, Some(&ext.id), true)?;
    let Some(j) = dir.entries.iter().find(|e| e.name == "$UsnJrnl:$J" && !e.deleted) else { return Ok(None) };
    let max = dir.entries.iter().find(|e| e.name == "$UsnJrnl:$Max").and_then(|m| stream_read(vol.src, m, 0, 32).ok()).filter(|b| b.len() >= 32).map(|b| (u64le(&b, 0), u64le(&b, 8), u64le(&b, 16), u64le(&b, 24) as i64));
    // Allocated ranges of the stream (position, length).
    let mut ranges = Vec::new();
    let mut v = 0u64;
    for &(off, l) in &j.extents {
        if off >= 0 {
            let l = l.min(j.size.saturating_sub(v));
            if l > 0 {
                ranges.push((v, l));
            }
        }
        v += l;
    }
    if j.resident.is_some() {
        ranges.push((0, j.size));
    }
    let allocated: u64 = ranges.iter().map(|r| r.1).sum();
    let mut records = Vec::new();
    let mut done = 0u64;
    const CHUNK: u64 = 1 << 20;
    for (start, len) in ranges {
        let mut pos = start;
        let end = start + len;
        while pos + 8 <= end && records.len() < MAX_USN_RECORDS {
            if !progress(done + (pos - start), allocated) {
                return Err("cancelled".into());
            }
            let want = (end - pos).min(CHUNK + 65536) as usize;
            let buf = stream_read(vol.src, j, pos, want)?;
            let mut i = 0usize;
            let last = pos + want as u64 >= end;
            while i + 8 <= buf.len() {
                let len = u32le(&buf, i) as usize;
                let major = u16le(&buf, i + 4);
                if !len.is_multiple_of(8) || !(2..=4).contains(&major) || !(60..=65536).contains(&len) {
                    i += 8;
                    continue;
                }
                if i + len > buf.len() {
                    if last {
                        i = buf.len();
                    }
                    break;
                }
                if let Some(u) = usn_record(&buf[i..i + len], abs_of(j, pos + i as u64)) {
                    records.push(u);
                }
                i += len;
                if i >= CHUNK as usize && !last {
                    break;
                }
            }
            pos += (i as u64).max(8);
        }
        done += len;
    }
    Ok(Some(UsnJournal { size: j.size, allocated, max, records }))
}

impl Usn {
    pub fn time_text(&self) -> String {
        filetime_text(self.time)
    }
}
