//! Compound files (the container of .xls): a writer for any number of streams, in the root or in one level of
//! storages. Reading a stream by its name is in `xls_lite::cfb_stream`.

/// One stream to write: its storage (none = the root), its name and its bytes.
pub(crate) struct Stream<'a> {
    pub storage: Option<&'a str>,
    pub name: String,
    pub data: &'a [u8],
}

impl<'a> Stream<'a> {
    pub fn root(name: &str, data: &'a [u8]) -> Stream<'a> {
        Stream { storage: None, name: name.to_string(), data }
    }
}

const FREESECT: u32 = 0xFFFF_FFFF;
const ENDOFCHAIN: u32 = 0xFFFF_FFFE;
const FATSECT: u32 = 0xFFFF_FFFD;
const DIFSECT: u32 = 0xFFFF_FFFC;
const SECTOR: usize = 512;
const MINI: usize = 64;
const CUTOFF: usize = 4096;

fn w16(v: &mut Vec<u8>, x: u16) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn w32(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}

/// FAT and DIFAT sector counts for `content` sectors of data.
pub(crate) fn fat_sizes(content: usize) -> (usize, usize) {
    let mut fat: usize = 1;
    loop {
        let difat = if fat > 109 { (fat - 109).div_ceil(127) } else { 0 };
        if fat * 128 >= content + fat + difat {
            return (fat, difat);
        }
        fat += 1;
    }
}

/// A directory entry before it is written.
struct Node {
    name: String,
    kind: u8, // 5 root, 1 storage, 2 stream
    red: bool,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: u32,
}

impl Node {
    fn new(name: &str, kind: u8) -> Node {
        Node { name: name.to_string(), kind, red: false, left: FREESECT, right: FREESECT, child: FREESECT, start: 0, size: 0 }
    }
}

/// The order of names in a directory: the shorter first, then by their upper-case characters.
fn name_key(name: &str) -> (usize, Vec<u16>) {
    let units: Vec<u16> = name.encode_utf16().collect();
    (units.len(), name.to_uppercase().encode_utf16().collect())
}

/// Links `ids` (sorted) as a balanced search tree; the deepest, incomplete row is red, which makes it a valid
/// red-black tree. Gives its root.
fn link(nodes: &mut [Node], ids: &[u32], depth: u32, full: u32) -> u32 {
    if ids.is_empty() {
        return FREESECT;
    }
    let mid = ids.len() / 2;
    let left = link(nodes, &ids[..mid], depth + 1, full);
    let right = link(nodes, &ids[mid + 1..], depth + 1, full);
    let n = &mut nodes[ids[mid] as usize];
    n.left = left;
    n.right = right;
    n.red = depth >= full;
    ids[mid]
}

fn link_children(nodes: &mut [Node], mut ids: Vec<u32>) -> u32 {
    ids.sort_by_key(|&i| name_key(&nodes[i as usize].name));
    // Rows that are complete in a balanced tree of this size.
    let full = (ids.len() as u32 + 1).ilog2();
    link(nodes, &ids, 0, full)
}

fn dir_entry(out: &mut Vec<u8>, n: Option<&Node>) {
    let mut e = vec![0u8; 128];
    let put = |e: &mut Vec<u8>, at: usize, v: u32| e[at..at + 4].copy_from_slice(&v.to_le_bytes());
    for at in [0x44, 0x48, 0x4C] {
        put(&mut e, at, FREESECT);
    }
    if let Some(n) = n {
        let units: Vec<u16> = n.name.encode_utf16().take(31).collect();
        for (i, u) in units.iter().enumerate() {
            e[i * 2..i * 2 + 2].copy_from_slice(&u.to_le_bytes());
        }
        e[0x40..0x42].copy_from_slice(&(((units.len() + 1) * 2) as u16).to_le_bytes());
        e[0x42] = n.kind;
        e[0x43] = u8::from(!n.red); // 1 = black
        put(&mut e, 0x44, n.left);
        put(&mut e, 0x48, n.right);
        put(&mut e, 0x4C, n.child);
        put(&mut e, 0x74, n.start);
        put(&mut e, 0x78, n.size);
    }
    out.extend_from_slice(&e);
}

/// A compound file with the given streams. The directory lists the root, then the streams and storages in order.
pub(crate) fn write(streams: &[Stream]) -> Vec<u8> {
    let mut fat: Vec<u32> = Vec::new();
    let mut body: Vec<u8> = Vec::new();
    let chain = |fat: &mut Vec<u32>, n: usize| -> u32 {
        let start = fat.len() as u32;
        for i in 0..n {
            fat.push(if i + 1 == n { ENDOFCHAIN } else { start + i as u32 + 1 });
        }
        if n == 0 {
            ENDOFCHAIN
        } else {
            start
        }
    };
    let pad = |v: &mut Vec<u8>, to: usize| {
        let n = v.len().div_ceil(to) * to;
        v.resize(n, 0);
    };
    // Directory entries: streams of the root directly, the others under their storage.
    let mut nodes = vec![Node::new("Root Entry", 5)];
    let mut top: Vec<u32> = Vec::new();
    let mut storages: Vec<(u32, Vec<u32>)> = Vec::new();
    let mut mini: Vec<u8> = Vec::new();
    let mut minifat: Vec<u32> = Vec::new();
    for s in streams {
        let mut n = Node::new(&s.name, 2);
        n.size = s.data.len() as u32;
        if s.data.len() >= CUTOFF {
            n.start = chain(&mut fat, s.data.len().div_ceil(SECTOR));
            body.extend_from_slice(s.data);
            pad(&mut body, SECTOR);
        } else if s.data.is_empty() {
            n.start = ENDOFCHAIN;
        } else {
            n.start = chain(&mut minifat, s.data.len().div_ceil(MINI));
            mini.extend_from_slice(s.data);
            pad(&mut mini, MINI);
        }
        let parent = s.storage.map(|name| match storages.iter().position(|(i, _)| nodes[*i as usize].name == name) {
            Some(k) => k,
            None => {
                nodes.push(Node::new(name, 1));
                let id = nodes.len() as u32 - 1;
                top.push(id);
                storages.push((id, Vec::new()));
                storages.len() - 1
            }
        });
        nodes.push(n);
        let id = nodes.len() as u32 - 1;
        match parent {
            Some(k) => storages[k].1.push(id),
            None => top.push(id),
        }
    }
    for (id, children) in storages {
        nodes[id as usize].child = link_children(&mut nodes, children);
    }
    nodes[0].child = link_children(&mut nodes, top);
    // The mini stream (the root entry's data) and its allocation table.
    nodes[0].size = mini.len() as u32;
    pad(&mut mini, SECTOR);
    nodes[0].start = chain(&mut fat, mini.len() / SECTOR);
    body.extend_from_slice(&mini);
    let mut mf: Vec<u8> = Vec::new();
    for &x in &minifat {
        w32(&mut mf, x);
    }
    while mf.len() % SECTOR != 0 {
        w32(&mut mf, FREESECT);
    }
    let minifat_count = mf.len() / SECTOR;
    let minifat_start = chain(&mut fat, minifat_count);
    body.extend_from_slice(&mf);
    // The directory, four entries per sector.
    let dir_sectors = nodes.len().div_ceil(4);
    let dir_start = chain(&mut fat, dir_sectors);
    for i in 0..dir_sectors * 4 {
        dir_entry(&mut body, nodes.get(i));
    }
    // Allocation tables.
    let (nfat, ndifat) = fat_sizes(fat.len());
    let fat_first = fat.len() as u32;
    fat.extend(std::iter::repeat_n(FATSECT, nfat));
    let difat_first = fat.len() as u32;
    fat.extend(std::iter::repeat_n(DIFSECT, ndifat));
    fat.resize(nfat * 128, FREESECT);
    for x in &fat {
        w32(&mut body, *x);
    }
    let fat_secs: Vec<u32> = (0..nfat as u32).map(|i| fat_first + i).collect();
    for d in 0..ndifat {
        let part: Vec<u32> = fat_secs.iter().skip(109 + d * 127).take(127).copied().collect();
        for i in 0..127 {
            w32(&mut body, part.get(i).copied().unwrap_or(FREESECT));
        }
        w32(&mut body, if d + 1 == ndifat { ENDOFCHAIN } else { difat_first + d as u32 + 1 });
    }
    // Header.
    let mut h = Vec::with_capacity(SECTOR + body.len());
    h.extend_from_slice(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    h.extend_from_slice(&[0; 16]);
    w16(&mut h, 0x003E);
    w16(&mut h, 0x0003);
    w16(&mut h, 0xFFFE);
    w16(&mut h, 9);
    w16(&mut h, 6);
    h.extend_from_slice(&[0; 6]);
    w32(&mut h, 0);
    w32(&mut h, nfat as u32);
    w32(&mut h, dir_start);
    w32(&mut h, 0);
    w32(&mut h, CUTOFF as u32);
    w32(&mut h, minifat_start);
    w32(&mut h, minifat_count as u32);
    w32(&mut h, if ndifat > 0 { difat_first } else { ENDOFCHAIN });
    w32(&mut h, ndifat as u32);
    for i in 0..109 {
        w32(&mut h, fat_secs.get(i).copied().unwrap_or(FREESECT));
    }
    h.extend_from_slice(&body);
    h
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::io::xls_lite::cfb_stream;

    fn u32_at(b: &[u8], i: usize) -> u32 {
        u32::from_le_bytes(b[i..i + 4].try_into().unwrap())
    }

    /// The directory entries of a small file (its FAT fits in the header's list), in order.
    pub(crate) fn directory(file: &[u8]) -> Vec<Vec<u8>> {
        let sector = |n: u32| &file[(n as usize + 1) * 512..(n as usize + 2) * 512];
        let fat: Vec<u32> = (0..109).map(|i| u32_at(file, 0x4C + i * 4)).filter(|&s| s < 0xFFFF_FFFA).flat_map(|s| sector(s).chunks_exact(4).map(|c| u32_at(c, 0)).collect::<Vec<_>>()).collect();
        let mut out = Vec::new();
        let mut s = u32_at(file, 0x30);
        while s < 0xFFFF_FFFA {
            out.extend(sector(s).chunks_exact(128).filter(|e| e[0x42] != 0).map(|e| e.to_vec()));
            s = fat[s as usize];
        }
        out
    }

    pub(crate) fn entry_name(e: &[u8]) -> String {
        let n = u16::from_le_bytes([e[0x40], e[0x41]]) as usize / 2 - 1;
        String::from_utf16_lossy(&(0..n).map(|i| u16::from_le_bytes([e[i * 2], e[i * 2 + 1]])).collect::<Vec<_>>())
    }

    /// Checks the tree under `root`: order, no red node under a red one, the same number of black nodes to every leaf.
    fn check_tree(dir: &[Vec<u8>], root: u32, names: &mut Vec<String>) -> u32 {
        if root == FREESECT {
            return 1;
        }
        let e = &dir[root as usize];
        let (l, r) = (u32_at(e, 0x44), u32_at(e, 0x48));
        let red = e[0x43] == 0;
        for c in [l, r] {
            assert!(!(red && c != FREESECT && dir[c as usize][0x43] == 0), "red under red");
        }
        let a = check_tree(dir, l, names);
        names.push(entry_name(e));
        let b = check_tree(dir, r, names);
        assert_eq!(a, b, "black height");
        a + u32::from(!red)
    }

    #[test]
    fn many_streams_and_a_storage_read_back() {
        for n in 0..24usize {
            let datas: Vec<Vec<u8>> = (0..n).map(|i| (0..i * 911).map(|k| (k * 7 + i) as u8).collect()).collect();
            let book = vec![5u8; 9000];
            let mut streams = vec![Stream::root("Workbook", &book)];
            for (i, d) in datas.iter().enumerate() {
                streams.push(Stream { storage: (i % 2 == 0).then_some("_SX_DB_CUR"), name: format!("{i:04X}"), data: d });
            }
            let file = write(&streams);
            assert_eq!(file.len() % 512, 0);
            assert_eq!(cfb_stream(&file, &["Workbook"]).unwrap(), book);
            for (i, d) in datas.iter().enumerate() {
                assert_eq!(&cfb_stream(&file, &[&format!("{i:04X}")]).unwrap(), d, "stream {i} of {n}");
            }
            let dir = directory(&file);
            assert_eq!(entry_name(&dir[1]), "Workbook");
            let mut names = Vec::new();
            check_tree(&dir, u32_at(&dir[0], 0x4C), &mut names);
            let mut sorted = names.clone();
            sorted.sort_by_key(|n| name_key(n));
            assert_eq!(names, sorted);
            assert_eq!(names.len(), 1 + n / 2 + usize::from(n > 0));
            if let Some(st) = dir.iter().find(|e| e[0x42] == 1) {
                let mut names = Vec::new();
                check_tree(&dir, u32_at(st, 0x4C), &mut names);
                assert_eq!(names.len(), n.div_ceil(2));
            }
        }
    }

    #[test]
    fn fat_and_difat_sizes() {
        assert_eq!(fat_sizes(1), (1, 0));
        assert_eq!(fat_sizes(127), (1, 0));
        assert_eq!(fat_sizes(128), (2, 0));
        // 109 FAT sectors are the most the header lists.
        let (f, d) = fat_sizes(109 * 128 - 109);
        assert_eq!((f, d), (109, 0));
        let (f, d) = fat_sizes(109 * 128);
        assert!(f > 109 && d == 1);
        for n in [1usize, 500, 13_952, 20_000, 40_000] {
            let (f, d) = fat_sizes(n);
            assert!(f * 128 >= n + f + d);
            assert!(d == 0 || (f - 109).div_ceil(127) == d);
        }
    }

    /// A stream big enough to need DIFAT sectors reads back whole.
    #[test]
    fn big_stream_uses_difat() {
        let stream: Vec<u8> = (0..(130 * 128 * 512)).map(|i: usize| (i % 251) as u8).collect();
        let file = write(&[Stream::root("Workbook", &stream)]);
        let u32_at = |i: usize| u32::from_le_bytes(file[i..i + 4].try_into().unwrap());
        assert!(u32_at(0x48) >= 1, "DIFAT sectors");
        let sector = |n: u32| &file[(n as usize + 1) * 512..(n as usize + 2) * 512];
        let mut fat_secs: Vec<u32> = (0..109).map(|i| u32_at(0x4C + i * 4)).filter(|&s| s < 0xFFFF_FFFA).collect();
        let mut difat = u32_at(0x44);
        while difat < 0xFFFF_FFFA {
            let s = sector(difat);
            for i in 0..127 {
                let v = u32::from_le_bytes(s[i * 4..i * 4 + 4].try_into().unwrap());
                if v < 0xFFFF_FFFA {
                    fat_secs.push(v);
                }
            }
            difat = u32::from_le_bytes(s[508..512].try_into().unwrap());
        }
        assert_eq!(fat_secs.len(), u32_at(0x2C) as usize);
        let fat: Vec<u32> = fat_secs.iter().flat_map(|&s| sector(s).chunks_exact(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect::<Vec<_>>()).collect();
        // The directory's second entry is the stream.
        let dir = sector(u32_at(0x30));
        let start = u32::from_le_bytes(dir[128 + 0x74..128 + 0x78].try_into().unwrap());
        let size = u32::from_le_bytes(dir[128 + 0x78..128 + 0x7C].try_into().unwrap()) as usize;
        assert_eq!(size, stream.len());
        let mut out = Vec::new();
        let mut s = start;
        while s < 0xFFFF_FFFA {
            out.extend_from_slice(sector(s));
            s = fat[s as usize];
        }
        out.truncate(size);
        assert!(out == stream);
    }
}
