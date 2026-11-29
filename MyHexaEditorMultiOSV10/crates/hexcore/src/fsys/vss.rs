//! Volume Shadow Copies (Windows VSS) of a volume: the volume header at 0x1e00 (identifier
//! {3808876b-c176-4e48-b7ae-04046e6cc752}), the catalog (16 KiB blocks of 128-byte entries: type 2 = snapshot (volume
//! size, store id, creation time), type 3 = its store (block list, header, bitmaps)), each store's header (shadow copy
//! and set ids, context, attributes, machine names) and its block list (32-byte descriptors: original offset, relative
//! store offset, store offset, flags (1 forwarder, 2 overlay, 4 not used), sector bitmap).
//!
//! A snapshot is read as the current volume with its changed 16 KiB blocks put back: a block is looked up in the
//! snapshot's store, then in the stores of the newer snapshots (each keeps the blocks that changed after it was
//! taken), else it is the current block. A forwarder continues in the next store at its relative offset; an overlay
//! replaces only the 512-byte sectors of its bitmap (in the snapshot's own store only). In the newest store, a block it
//! does not hold that its current bitmap (and previous bitmap, when present) marks as free at snapshot time reads as
//! zeros, unless it is the relative offset of one of the store's descriptors (libvshadow's reverse list). The store
//! block range list is read and counted. Read-only: nothing is written.
use super::view::{Overlay, Piece};
use super::{filetime_text, u16le, u32le, u64le, utf16, Vol};
use crate::doc::Bytes;
use std::collections::{BTreeMap, HashMap, HashSet};

pub(crate) const VSS_ID: [u8; 16] = [0x6b, 0x87, 0x08, 0x38, 0x76, 0xc1, 0x48, 0x4e, 0xb7, 0xae, 0x04, 0x04, 0x6e, 0x6c, 0xc7, 0x52];
pub(crate) const HEADER_AT: u64 = 0x1e00;
pub(crate) const BLOCK: u64 = 0x4000;
const MAX_CHAIN: usize = 1 << 16;
const MAX_DESCRIPTORS: usize = 1 << 22;

/// A GUID as text (mixed-endian, lower case, no braces).
pub(crate) fn guid(b: &[u8]) -> String {
    if b.len() < 16 {
        return String::new();
    }
    format!(
        "{:08x}-{:04x}-{:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        u32le(b, 0), u16le(b, 4), u16le(b, 6), b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Desc {
    pub orig: u64,
    pub rel: u64,
    pub at: u64,
    pub flags: u32,
    pub bitmap: u32,
}

#[derive(Default, Debug)]
pub(crate) struct Store {
    pub store_id: String,
    pub created: u64,
    pub volume_size: u64,
    pub list_at: u64,
    pub header_at: u64,
    pub range_at: u64,
    pub bitmap_at: u64,
    pub prev_bitmap_at: u64,
    pub shadow_id: String,
    pub set_id: String,
    pub context: u32,
    pub attributes: u32,
    pub machine: String,
    pub service: String,
    pub descs: Vec<Desc>,
    /// The store bitmaps (one bit per 16 KiB block of the volume, set = free when the snapshot was taken): current and
    /// previous; None when the store has none.
    pub bitmap: Option<Vec<u8>>,
    pub prev_bitmap: Option<Vec<u8>>,
    /// The store block range list: (offset, relative offset, size). Read and shown; like libvshadow, not used to read.
    pub ranges: Vec<(u64, u64, u64)>,
}

#[derive(Default, Debug)]
pub(crate) struct Catalog {
    pub version: u32,
    pub catalog_at: u64,
    pub max_size: u64,
    pub volume_id: String,
    pub storage_id: String,
    /// Oldest first.
    pub stores: Vec<Store>,
}

fn block_ok(b: &[u8], kind: u32) -> bool {
    b.len() >= 128 && b[..16] == VSS_ID && u32le(b, 20) == kind
}

/// The shadow copies of the volume, or None when it has no VSS volume header.
pub(crate) fn catalog(vol: &Vol) -> Result<Option<Catalog>, String> {
    let Ok(h) = vol.read(HEADER_AT, 512) else { return Ok(None) };
    if !block_ok(&h, 1) {
        return Ok(None);
    }
    let mut cat = Catalog { version: u32le(&h, 16), catalog_at: u64le(&h, 48), max_size: u64le(&h, 56), volume_id: guid(&h[64..80]), storage_id: guid(&h[80..96]), stores: Vec::new() };
    let mut by_id: HashMap<String, usize> = HashMap::new();
    let mut next = cat.catalog_at;
    let mut seen = 0usize;
    while next != 0 && seen < MAX_CHAIN {
        seen += 1;
        let b = vol.read(next, BLOCK as usize)?;
        if !block_ok(&b, 2) {
            return Err(format!("VSS: the catalog block at {next:#x} is not valid"));
        }
        for e in 0..127usize {
            let o = 128 + e * 128;
            let kind = u64le(&b, o);
            if kind != 2 && kind != 3 {
                continue;
            }
            let id = guid(&b[o + 16..o + 32]);
            let at = *by_id.entry(id.clone()).or_insert_with(|| {
                cat.stores.push(Store { store_id: id.clone(), ..Default::default() });
                cat.stores.len() - 1
            });
            let s = &mut cat.stores[at];
            if kind == 2 {
                s.volume_size = u64le(&b, o + 8);
                s.created = u64le(&b, o + 48);
            } else {
                s.list_at = u64le(&b, o + 8);
                s.header_at = u64le(&b, o + 32);
                s.range_at = u64le(&b, o + 40);
                s.bitmap_at = u64le(&b, o + 48);
                s.prev_bitmap_at = u64le(&b, o + 72);
            }
        }
        let n = u64le(&b, 40);
        next = if n == next { 0 } else { n };
    }
    let mut total = 0usize;
    for s in &mut cat.stores {
        if s.header_at != 0 {
            if let Ok(b) = vol.read(s.header_at, BLOCK as usize) {
                if block_ok(&b, 4) {
                    let i = &b[128..];
                    s.shadow_id = guid(&i[16..32]);
                    s.set_id = guid(&i[32..48]);
                    s.context = u32le(i, 48);
                    s.attributes = u32le(i, 56);
                    let n = u16le(i, 64) as usize;
                    s.machine = utf16(i.get(66..66 + n).unwrap_or(&[]));
                    let at = 66 + n;
                    let m = u16le(i, at) as usize;
                    s.service = utf16(i.get(at + 2..at + 2 + m).unwrap_or(&[]));
                }
            }
        }
        let mut next = s.list_at;
        let mut hops = 0usize;
        while next != 0 && hops < MAX_CHAIN && total < MAX_DESCRIPTORS {
            hops += 1;
            let b = vol.read(next, BLOCK as usize)?;
            if !block_ok(&b, 3) {
                return Err(format!("VSS: the store block list at {next:#x} is not valid"));
            }
            for d in b[128..].chunks_exact(32) {
                if d.iter().all(|&x| x == 0) {
                    continue;
                }
                let desc = Desc { orig: u64le(d, 0), rel: u64le(d, 8), at: u64le(d, 16), flags: u32le(d, 24), bitmap: u32le(d, 28) };
                if desc.flags & 4 != 0 {
                    continue;
                }
                s.descs.push(desc);
                total += 1;
            }
            let n = u64le(&b, 40);
            next = if n == next { 0 } else { n };
        }
        s.bitmap = bitmap(vol, s.bitmap_at)?;
        s.prev_bitmap = bitmap(vol, s.prev_bitmap_at)?;
        let mut next = s.range_at;
        let mut hops = 0usize;
        while next != 0 && hops < MAX_CHAIN && s.ranges.len() < MAX_DESCRIPTORS {
            hops += 1;
            let b = vol.read(next, BLOCK as usize)?;
            if !block_ok(&b, 5) {
                return Err(format!("VSS: the store block range list at {next:#x} is not valid"));
            }
            for r in b[128..].chunks_exact(24) {
                if r.iter().any(|&x| x != 0) {
                    s.ranges.push((u64le(r, 0), u64le(r, 8), u64le(r, 16)));
                }
            }
            let n = u64le(&b, 40);
            next = if n == next { 0 } else { n };
        }
    }
    cat.stores.retain(|s| s.list_at != 0 || s.created != 0);
    cat.stores.sort_by_key(|s| s.created);
    Ok(Some(cat))
}

/// A store bitmap: the data of a chain of 16 KiB blocks (record type 6) after their 128-byte headers.
fn bitmap(vol: &Vol, at: u64) -> Result<Option<Vec<u8>>, String> {
    if at == 0 {
        return Ok(None);
    }
    let (mut out, mut next, mut hops) = (Vec::new(), at, 0usize);
    while next != 0 && hops < MAX_CHAIN {
        hops += 1;
        let b = vol.read(next, BLOCK as usize)?;
        if !block_ok(&b, 6) {
            return Err(format!("VSS: the store bitmap at {next:#x} is not valid"));
        }
        out.extend_from_slice(&b[128..]);
        let n = u64le(&b, 40);
        next = if n == next { 0 } else { n };
    }
    Ok(Some(out))
}

fn bit(map: &[u8], block: u64) -> bool {
    map.get((block / 8) as usize).is_some_and(|b| b >> (block % 8) & 1 == 1)
}

impl Store {
    pub fn summary(&self) -> (usize, usize, usize) {
        let f = self.descs.iter().filter(|d| d.flags & 1 != 0).count();
        let o = self.descs.iter().filter(|d| d.flags & 2 != 0).count();
        (self.descs.len() - f - o, o, f)
    }
    pub fn created_text(&self) -> String {
        filetime_text(self.created)
    }
}

/// Snapshot `index` (0 = oldest) of the volume at `base`, as an overlay on the source.
pub(crate) fn view(src: &dyn Bytes, base: u64, index: usize) -> Result<Overlay<'_>, String> {
    let vol = Vol { src, base };
    let cat = catalog(&vol)?.ok_or("this volume has no shadow copies (no VSS header at 0x1e00)")?;
    if index >= cat.stores.len() {
        return Err(format!("no shadow copy {index} (the volume has {})", cat.stores.len()));
    }
    // Each store's normal and overlay descriptors by original offset.
    let maps: Vec<(HashMap<u64, Desc>, HashMap<u64, Desc>)> = cat
        .stores
        .iter()
        .map(|s| {
            let (mut normal, mut over) = (HashMap::new(), HashMap::new());
            for d in &s.descs {
                if d.flags & 2 != 0 { over.insert(d.orig, *d) } else { normal.insert(d.orig, *d) };
            }
            (normal, over)
        })
        .collect();
    let mut offsets: Vec<u64> = maps[index..].iter().flat_map(|(n, o)| n.keys().chain(o.keys()).copied()).collect();
    offsets.sort_unstable();
    offsets.dedup();
    let mut map = BTreeMap::new();
    for x in offsets {
        if x % BLOCK != 0 {
            continue;
        }
        let p = resolve(&vol, &maps, index, index, x, 0);
        if p != Piece::At(vol.abs(x)) {
            map.insert(vol.abs(x), p);
        }
    }
    // libvshadow: in the newest store (no next store) a block it does not hold, that is not the relative offset of one
    // of its descriptors (the reverse list), and that is set in its current bitmap and in its previous bitmap (when it
    // has one) was free when the snapshot was taken: it reads as zeros, not as the current volume.
    let mut zeros: Vec<(u64, u64)> = Vec::new();
    let store = &cat.stores[index];
    if let (true, Some(cur)) = (index + 1 == cat.stores.len(), &store.bitmap) {
        let (normal, over) = &maps[index];
        let reverse: HashSet<u64> = store.descs.iter().filter(|d| d.flags & 2 == 0).map(|d| d.rel).collect();
        for b in 0..cur.len() as u64 * 8 {
            let x = b * BLOCK;
            if !bit(cur, b) || store.prev_bitmap.as_ref().is_some_and(|p| !bit(p, b)) || normal.contains_key(&x) || over.contains_key(&x) || reverse.contains(&x) {
                continue;
            }
            let at = vol.abs(x);
            match zeros.last_mut() {
                Some(last) if last.1 == at => last.1 = at + BLOCK,
                _ => zeros.push((at, at + BLOCK)),
            }
        }
    }
    Ok(Overlay { src, block: BLOCK, map, zeros })
}

/// Each store's normal and overlay descriptors by original offset.
type Maps = [(HashMap<u64, Desc>, HashMap<u64, Desc>)];

/// Block `x` as store `j` (and the newer ones) give it; overlays count only in the snapshot's own store (`active`),
/// as in libvshadow.
fn resolve(vol: &Vol, maps: &Maps, active: usize, j: usize, x: u64, depth: u32) -> Piece {
    if j >= maps.len() || depth > 64 {
        return Piece::At(vol.abs(x));
    }
    let (normal, over) = &maps[j];
    let base = match normal.get(&x) {
        Some(d) if d.flags & 1 != 0 => resolve(vol, maps, active, j + 1, d.rel, depth + 1),
        Some(d) => Piece::At(vol.abs(d.at)),
        None => resolve(vol, maps, active, j + 1, x, depth + 1),
    };
    match over.get(&x) {
        Some(d) if j == active => Piece::Sectors { bitmap: d.bitmap, at: vol.abs(d.at), below: Box::new(base) },
        _ => base,
    }
}
