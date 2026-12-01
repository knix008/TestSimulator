//! Compound File Binary format ([MS-CFB]) — reader and writer.
//!
//! Used for encrypted OOXML packages ([MS-OFFCRYPTO]: `EncryptionInfo` + `EncryptedPackage`)
//! and legacy PowerPoint 97-2003 files (`PowerPoint Document`, `Current User`, `Pictures`).
//! Streams are addressed by their full path, storages separated by `/`
//! (e.g. `\u{6}DataSpaces/Version`).

pub const SIGNATURE: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
const FREESECT: u32 = 0xFFFF_FFFF;
const ENDOFCHAIN: u32 = 0xFFFF_FFFE;
const FATSECT: u32 = 0xFFFF_FFFD;
const DIFSECT: u32 = 0xFFFF_FFFC;
const NOSTREAM: u32 = 0xFFFF_FFFF;

pub fn is_cfb(d: &[u8]) -> bool {
    d.len() >= 512 && d[..8] == SIGNATURE
}

fn u16_at(d: &[u8], p: usize) -> u16 {
    d.get(p..p + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).unwrap_or(0)
}
fn u32_at(d: &[u8], p: usize) -> u32 {
    d.get(p..p + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(FREESECT)
}

#[derive(Debug, Clone)]
struct Entry {
    name: String,
    kind: u8,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: u64,
}

/// A parsed compound file: every stream with its full path.
#[derive(Debug, Default)]
pub struct Cfb {
    pub streams: Vec<(String, Vec<u8>)>,
}

impl Cfb {
    pub fn get(&self, path: &str) -> Option<&[u8]> {
        self.streams.iter().find(|(p, _)| p.eq_ignore_ascii_case(path)).map(|(_, d)| d.as_slice())
    }
    pub fn has(&self, path: &str) -> bool {
        self.get(path).is_some()
    }
}

pub fn read(d: &[u8]) -> Result<Cfb, String> {
    if !is_cfb(d) {
        return Err("not a compound file".into());
    }
    let shift = u16_at(d, 0x1E);
    if shift != 9 && shift != 12 {
        return Err("compound file: bad sector size".into());
    }
    let ss = 1usize << shift;
    let mini_ss = 1usize << u16_at(d, 0x20).min(12);
    let n_fat = u32_at(d, 0x2C) as usize;
    let dir_start = u32_at(d, 0x30);
    let cutoff = u32_at(d, 0x38) as u64;
    let minifat_start = u32_at(d, 0x3C);
    let mut difat_sec = u32_at(d, 0x44);
    let sector = |i: u32| -> Option<&[u8]> {
        let off = (i as usize).checked_add(1)?.checked_mul(ss)?;
        d.get(off..off + ss)
    };
    // DIFAT → FAT sector list
    let mut fat_secs: Vec<u32> = (0..109).map(|i| u32_at(d, 0x4C + i * 4)).filter(|&s| s < DIFSECT).collect();
    let mut guard = 0;
    while difat_sec < DIFSECT && guard < 100_000 {
        guard += 1;
        let Some(s) = sector(difat_sec) else { break };
        let per = ss / 4 - 1;
        for i in 0..per {
            let v = u32_at(s, i * 4);
            if v < DIFSECT {
                fat_secs.push(v);
            }
        }
        difat_sec = u32_at(s, per * 4);
    }
    let _ = n_fat;
    let mut fat: Vec<u32> = Vec::with_capacity(fat_secs.len() * ss / 4);
    for fs in &fat_secs {
        let s = sector(*fs).ok_or("compound file: FAT sector out of range")?;
        for i in 0..ss / 4 {
            fat.push(u32_at(s, i * 4));
        }
    }
    let chain = |start: u32| -> Vec<u32> {
        let mut out = Vec::new();
        let mut cur = start;
        while cur < DIFSECT && (cur as usize) < fat.len() && out.len() <= fat.len() {
            out.push(cur);
            cur = fat[cur as usize];
        }
        out
    };
    let read_chain = |start: u32, size: Option<u64>| -> Vec<u8> {
        let mut out = Vec::new();
        for s in chain(start) {
            if let Some(b) = sector(s) {
                out.extend_from_slice(b);
            }
            if let Some(sz) = size {
                if out.len() as u64 >= sz {
                    break;
                }
            }
        }
        if let Some(sz) = size {
            out.truncate(sz as usize);
        }
        out
    };
    // directory
    let dir = read_chain(dir_start, None);
    let mut entries = Vec::new();
    for c in dir.chunks(128) {
        if c.len() < 128 {
            break;
        }
        let nlen = (u16_at(c, 0x40) as usize).min(64);
        let units: Vec<u16> = (0..nlen.saturating_sub(2) / 2).map(|i| u16_at(c, i * 2)).collect();
        let size = if ss == 512 { u32_at(c, 0x78) as u64 } else { u32_at(c, 0x78) as u64 | ((u32_at(c, 0x7C) as u64) << 32) };
        entries.push(Entry {
            name: String::from_utf16_lossy(&units),
            kind: c[0x42],
            left: u32_at(c, 0x44),
            right: u32_at(c, 0x48),
            child: u32_at(c, 0x4C),
            start: u32_at(c, 0x74),
            size,
        });
    }
    let root = entries.first().cloned().ok_or("compound file: no root entry")?;
    let mini_stream = read_chain(root.start, Some(root.size));
    let mut minifat: Vec<u32> = Vec::new();
    if minifat_start < DIFSECT {
        let b = read_chain(minifat_start, None);
        for i in 0..b.len() / 4 {
            minifat.push(u32_at(&b, i * 4));
        }
    }
    let read_mini = |start: u32, size: u64| -> Vec<u8> {
        let mut out = Vec::new();
        let mut cur = start;
        let mut n = 0;
        while cur < DIFSECT && (cur as usize) < minifat.len() && n <= minifat.len() {
            let off = cur as usize * mini_ss;
            if let Some(b) = mini_stream.get(off..(off + mini_ss).min(mini_stream.len())) {
                out.extend_from_slice(b);
            }
            if out.len() as u64 >= size {
                break;
            }
            cur = minifat[cur as usize];
            n += 1;
        }
        out.truncate(size as usize);
        out
    };
    // walk the tree
    let mut cfb = Cfb::default();
    let mut stack: Vec<(u32, String)> = vec![(root.child, String::new())];
    let mut seen = vec![false; entries.len()];
    while let Some((idx, prefix)) = stack.pop() {
        if idx == NOSTREAM || idx as usize >= entries.len() || seen[idx as usize] {
            continue;
        }
        seen[idx as usize] = true;
        let e = &entries[idx as usize];
        stack.push((e.left, prefix.clone()));
        stack.push((e.right, prefix.clone()));
        let path = if prefix.is_empty() { e.name.clone() } else { format!("{prefix}/{}", e.name) };
        match e.kind {
            1 => stack.push((e.child, path)),
            2 => {
                let data = if e.size < cutoff { read_mini(e.start, e.size) } else { read_chain(e.start, Some(e.size)) };
                cfb.streams.push((path, data));
            }
            _ => {}
        }
    }
    Ok(cfb)
}

// ------------------------------------------------------------------------------------- writer

struct Node {
    name: String,
    kind: u8, // 1 storage, 2 stream, 5 root
    children: Vec<usize>,
    data: Vec<u8>,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: u64,
}

fn cmp_name(a: &str, b: &str) -> std::cmp::Ordering {
    let au: Vec<u16> = a.to_uppercase().encode_utf16().collect();
    let bu: Vec<u16> = b.to_uppercase().encode_utf16().collect();
    au.len().cmp(&bu.len()).then(au.cmp(&bu))
}

/// Builds a balanced binary search tree over sorted siblings; returns the root index.
fn build_tree(nodes: &mut [Node], sibs: &[usize]) -> u32 {
    if sibs.is_empty() {
        return NOSTREAM;
    }
    let mid = sibs.len() / 2;
    let me = sibs[mid];
    let l = build_tree(nodes, &sibs[..mid]);
    let r = build_tree(nodes, &sibs[mid + 1..]);
    nodes[me].left = l;
    nodes[me].right = r;
    me as u32
}

/// Writes a version 3 (512-byte sector) compound file holding `streams` (`a/b/c` paths).
pub fn write(streams: &[(String, Vec<u8>)]) -> Vec<u8> {
    write_with_clsid(streams, [0u8; 16])
}

/// As `write`, with the root storage's CLSID (OLE embeddings: package dnd).
pub fn write_with_clsid(streams: &[(String, Vec<u8>)], root_clsid: [u8; 16]) -> Vec<u8> {
    const SS: usize = 512;
    const MSS: usize = 64;
    const CUTOFF: usize = 4096;
    let mut nodes: Vec<Node> = vec![Node { name: "Root Entry".into(), kind: 5, children: vec![], data: vec![], left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, start: ENDOFCHAIN, size: 0 }];
    for (path, data) in streams {
        let mut parent = 0usize;
        let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
        for (i, part) in parts.iter().enumerate() {
            let last = i + 1 == parts.len();
            let found = nodes[parent].children.iter().copied().find(|&c| nodes[c].name == *part);
            let idx = match found {
                Some(c) => c,
                None => {
                    nodes.push(Node { name: part.to_string(), kind: if last { 2 } else { 1 }, children: vec![], data: vec![], left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, start: ENDOFCHAIN, size: 0 });
                    let c = nodes.len() - 1;
                    nodes[parent].children.push(c);
                    c
                }
            };
            if last {
                nodes[idx].data = data.clone();
                nodes[idx].size = data.len() as u64;
            }
            parent = idx;
        }
    }
    for i in 0..nodes.len() {
        let mut sibs = nodes[i].children.clone();
        sibs.sort_by(|a, b| cmp_name(&nodes[*a].name, &nodes[*b].name));
        let r = build_tree(&mut nodes, &sibs);
        nodes[i].child = r;
    }
    // mini stream
    let mut mini = Vec::new();
    let mut minifat: Vec<u32> = Vec::new();
    for n in nodes.iter_mut() {
        if n.kind == 2 && n.data.len() < CUTOFF {
            if n.data.is_empty() {
                n.start = ENDOFCHAIN;
                continue;
            }
            let first = (mini.len() / MSS) as u32;
            let cnt = n.data.len().div_ceil(MSS);
            mini.extend_from_slice(&n.data);
            mini.resize(mini.len().div_ceil(MSS) * MSS, 0);
            for k in 0..cnt {
                minifat.push(if k + 1 == cnt { ENDOFCHAIN } else { first + k as u32 + 1 });
            }
            n.start = first;
        }
    }
    nodes[0].size = mini.len() as u64;
    // regular sectors: mini stream, mini FAT, big streams, directory
    let mut body: Vec<u8> = Vec::new();
    let mut fat: Vec<u32> = Vec::new();
    let put = |data: &[u8], fat: &mut Vec<u32>, body: &mut Vec<u8>| -> u32 {
        if data.is_empty() {
            return ENDOFCHAIN;
        }
        let first = fat.len() as u32;
        let cnt = data.len().div_ceil(SS);
        for k in 0..cnt {
            fat.push(if k + 1 == cnt { ENDOFCHAIN } else { first + k as u32 + 1 });
        }
        body.extend_from_slice(data);
        body.resize(fat.len() * SS, 0);
        first
    };
    nodes[0].start = put(&mini, &mut fat, &mut body);
    let mut mf = Vec::with_capacity(minifat.len() * 4);
    for v in &minifat {
        mf.extend_from_slice(&v.to_le_bytes());
    }
    let n_minifat = mf.len().div_ceil(SS) as u32;
    let minifat_start = if mf.is_empty() { ENDOFCHAIN } else { put(&mf, &mut fat, &mut body) };
    for i in 0..nodes.len() {
        if nodes[i].kind == 2 && nodes[i].data.len() >= CUTOFF {
            let data = std::mem::take(&mut nodes[i].data);
            nodes[i].start = put(&data, &mut fat, &mut body);
        }
    }
    let mut dir = Vec::with_capacity(nodes.len() * 128);
    for n in &nodes {
        let mut e = [0u8; 128];
        let units: Vec<u16> = n.name.encode_utf16().take(31).collect();
        for (i, u) in units.iter().enumerate() {
            e[i * 2..i * 2 + 2].copy_from_slice(&u.to_le_bytes());
        }
        e[0x40..0x42].copy_from_slice(&(((units.len() + 1) * 2) as u16).to_le_bytes());
        e[0x42] = n.kind;
        e[0x43] = 1; // black
        e[0x44..0x48].copy_from_slice(&n.left.to_le_bytes());
        e[0x48..0x4C].copy_from_slice(&n.right.to_le_bytes());
        e[0x4C..0x50].copy_from_slice(&n.child.to_le_bytes());
        if n.kind == 5 {
            e[0x50..0x60].copy_from_slice(&root_clsid);
        }
        let start = if n.kind == 1 { 0 } else { n.start };
        e[0x74..0x78].copy_from_slice(&start.to_le_bytes());
        let size = if n.kind == 1 { 0 } else { n.size };
        e[0x78..0x80].copy_from_slice(&size.to_le_bytes());
        dir.extend_from_slice(&e);
    }
    // unused directory slots
    while dir.len() % SS != 0 {
        let mut e = [0u8; 128];
        e[0x44..0x50].copy_from_slice(&[0xFF; 12]);
        dir.extend_from_slice(&e);
    }
    let dir_start = put(&dir, &mut fat, &mut body);
    // FAT (+ DIFAT) sectors at the end: sizes depend on each other
    let data_secs = fat.len();
    let mut n_fat = 1usize;
    let mut n_difat;
    loop {
        n_difat = if n_fat > 109 { (n_fat - 109).div_ceil(SS / 4 - 1) } else { 0 };
        let total = data_secs + n_fat + n_difat;
        let need = total.div_ceil(SS / 4);
        if need <= n_fat {
            break;
        }
        n_fat = need;
    }
    let fat_first = data_secs as u32;
    for _ in 0..n_fat {
        fat.push(FATSECT);
    }
    let difat_first = fat.len() as u32;
    for _ in 0..n_difat {
        fat.push(DIFSECT);
    }
    fat.resize(n_fat * SS / 4, FREESECT);
    let mut fat_bytes = Vec::with_capacity(fat.len() * 4);
    for v in &fat {
        fat_bytes.extend_from_slice(&v.to_le_bytes());
    }
    body.extend_from_slice(&fat_bytes);
    // DIFAT sectors
    let fat_ids: Vec<u32> = (0..n_fat as u32).map(|i| fat_first + i).collect();
    let rest: Vec<u32> = fat_ids.iter().skip(109).copied().collect();
    let per = SS / 4 - 1;
    for k in 0..n_difat {
        let mut sec = Vec::with_capacity(SS);
        for i in 0..per {
            sec.extend_from_slice(&rest.get(k * per + i).copied().unwrap_or(FREESECT).to_le_bytes());
        }
        let next = if k + 1 < n_difat { difat_first + k as u32 + 1 } else { ENDOFCHAIN };
        sec.extend_from_slice(&next.to_le_bytes());
        body.extend_from_slice(&sec);
    }
    // header
    let mut h = vec![0u8; SS];
    h[..8].copy_from_slice(&SIGNATURE);
    h[0x18..0x1A].copy_from_slice(&0x003Eu16.to_le_bytes());
    h[0x1A..0x1C].copy_from_slice(&3u16.to_le_bytes());
    h[0x1C..0x1E].copy_from_slice(&0xFFFEu16.to_le_bytes());
    h[0x1E..0x20].copy_from_slice(&9u16.to_le_bytes());
    h[0x20..0x22].copy_from_slice(&6u16.to_le_bytes());
    h[0x2C..0x30].copy_from_slice(&(n_fat as u32).to_le_bytes());
    h[0x30..0x34].copy_from_slice(&dir_start.to_le_bytes());
    h[0x38..0x3C].copy_from_slice(&(CUTOFF as u32).to_le_bytes());
    h[0x3C..0x40].copy_from_slice(&minifat_start.to_le_bytes());
    h[0x40..0x44].copy_from_slice(&n_minifat.to_le_bytes());
    h[0x44..0x48].copy_from_slice(&(if n_difat > 0 { difat_first } else { ENDOFCHAIN }).to_le_bytes());
    h[0x48..0x4C].copy_from_slice(&(n_difat as u32).to_le_bytes());
    for i in 0..109 {
        let v = fat_ids.get(i).copied().unwrap_or(FREESECT);
        h[0x4C + i * 4..0x50 + i * 4].copy_from_slice(&v.to_le_bytes());
    }
    let mut out = h;
    out.extend_from_slice(&body);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_small_and_big_streams() {
        let big: Vec<u8> = (0..70_000u32).map(|i| (i * 31 % 251) as u8).collect();
        let streams = vec![
            ("EncryptionInfo".to_string(), b"hello".to_vec()),
            ("EncryptedPackage".to_string(), big.clone()),
            ("\u{6}DataSpaces/Version".to_string(), vec![1, 2, 3]),
            ("\u{6}DataSpaces/TransformInfo/StrongEncryptionTransform/\u{6}Primary".to_string(), vec![9; 300]),
            ("Empty".to_string(), vec![]),
        ];
        let bytes = write(&streams);
        let c = read(&bytes).unwrap();
        for (p, d) in &streams {
            assert_eq!(c.get(p).unwrap(), d.as_slice(), "{p}");
        }
    }
    #[test]
    fn many_fat_sectors_use_difat() {
        let big = vec![7u8; 8_000_000];
        let bytes = write(&[("Big".to_string(), big.clone())]);
        let c = read(&bytes).unwrap();
        assert_eq!(c.get("Big").unwrap().len(), big.len());
        assert!(c.get("Big").unwrap().iter().all(|b| *b == 7));
    }
}
