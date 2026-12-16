//! The file system of a Blu-ray disc: UDF 2.50. The folders and the entries of the files are kept in a
//! "metadata partition", twice, so that a player finds them in one place.
use crate::dvd::{charspec, crc16, cs0, dstring, l64, regid, udf_time};
use crate::{date, l16, l32, put, SECTOR};

/// A file or a folder of the disc; its place is known once `lay_out` has gone through them.
pub struct Node {
    pub name: String,
    pub kind: Kind,
}

pub enum Kind {
    Folder(Vec<Node>),
    /// The number the caller knows it by, and its size in bytes.
    File(usize, u64),
}

pub fn folder(name: &str, nodes: Vec<Node>) -> Node {
    Node { name: name.into(), kind: Kind::Folder(nodes) }
}
pub fn file(name: &str, id: usize, size: u64) -> Node {
    Node { name: name.into(), kind: Kind::File(id, size) }
}

/// Everything round the files: `head`, then each file filled up to `BLOCK` sectors in the order of their
/// numbers, then `tail`.
pub struct System {
    pub head: Vec<u8>,
    pub tail: Vec<u8>,
}

/// Files start on an error correction block (64 KB).
pub const BLOCK: u32 = 32;
const PARTITION: u32 = 288;
const SUFFIX: [u8; 8] = [0x50, 0x02, 0, 0, 0, 0, 0, 0];
/// The largest piece one allocation descriptor holds, in whole blocks.
const PIECE: u64 = (1 << 30) - 65_536;
const OWN: &str = "*MyVideoEditor";

pub fn sectors(size: u64) -> u32 {
    (size.div_ceil(SECTOR as u64) as u32).div_ceil(BLOCK) * BLOCK
}

fn tag(b: &mut [u8], kind: u16, place: u32, length: usize) {
    l16(b, 0, kind);
    l16(b, 2, 3);
    l16(b, 6, 1);
    l16(b, 8, crc16(&b[16..length]));
    l16(b, 10, (length - 16) as u16);
    l32(b, 12, place);
    b[4] = 0;
    b[4] = b[..16].iter().fold(0u8, |sum, x| sum.wrapping_add(*x));
}

/// An extended file entry without its allocation descriptors.
const HEAD: usize = 216;

/// What the entry of a file or folder says.
struct Entry {
    kind: u8,
    links: u16,
    id: u64,
    size: u64,
    /// (first block, bytes, partition: 0 the disc's, 1 the metadata's, none: short descriptors).
    place: u32,
    partition: Option<u16>,
}

fn entry(at: u32, e: &Entry, stamp: &[u8; 12]) -> Vec<u8> {
    let mut d = vec![0u8; HEAD];
    l16(&mut d, 20, 4);
    l16(&mut d, 24, 1);
    d[27] = e.kind;
    l16(&mut d, 34, u16::from(e.partition.is_some()));
    l32(&mut d, 36, u32::MAX);
    l32(&mut d, 40, u32::MAX);
    l32(&mut d, 44, 0x14a5);
    l16(&mut d, 48, e.links);
    l64(&mut d, 56, e.size);
    l64(&mut d, 64, e.size);
    l64(&mut d, 72, e.size.div_ceil(SECTOR as u64));
    for at in [80, 92, 104, 116] {
        put(&mut d, at, stamp);
    }
    l32(&mut d, 128, 1);
    regid(&mut d, 168, OWN, &[]);
    l64(&mut d, 200, e.id);
    let (mut left, mut block) = (e.size, e.place);
    while left > 0 {
        let take = left.min(PIECE);
        d.extend((take as u32).to_le_bytes());
        d.extend(block.to_le_bytes());
        if let Some(partition) = e.partition {
            d.extend(partition.to_le_bytes());
            d.extend([0; 6]);
        }
        block += (take / SECTOR as u64) as u32;
        left -= take;
    }
    let descriptors = d.len() - HEAD;
    l32(&mut d, 212, descriptors as u32);
    let length = d.len();
    tag(&mut d, 266, at, length);
    d
}

/// The folders and entries as one run of blocks.
struct Metadata<'a> {
    blocks: Vec<u8>,
    stamp: [u8; 12],
    /// Each file's first block in the partition.
    places: &'a [u32],
    next_id: u64,
}

impl Metadata<'_> {
    fn room(&mut self, count: usize) -> u32 {
        let at = self.blocks.len() / SECTOR;
        self.blocks.resize(self.blocks.len() + count * SECTOR, 0);
        at as u32
    }
    fn set(&mut self, block: u32, bytes: &[u8]) {
        put(&mut self.blocks, block as usize * SECTOR, bytes);
    }
    fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    /// Writes a folder with all it holds; `own` is the block of its entry.
    fn folder(&mut self, nodes: &[Node], own: u32, above: (u32, u64), id: u64) {
        let names: Vec<Vec<u8>> = nodes.iter().map(|n| cs0(&n.name, 255)).collect();
        let long = |name: &[u8]| (38 + name.len()).div_ceil(4) * 4;
        let size = long(&[]) + names.iter().map(|n| long(n)).sum::<usize>();
        let data = self.room(size.div_ceil(SECTOR));
        let folders = nodes.iter().filter(|n| matches!(n.kind, Kind::Folder(_))).count() as u16;
        let mut list: Vec<u8> = Vec::with_capacity(size);
        let mut add = |name: &[u8], block: u32, id: u64, flags: u8| {
            let mut d = vec![0u8; long(name)];
            l16(&mut d, 16, 1);
            d[18] = flags;
            d[19] = name.len() as u8;
            l32(&mut d, 20, SECTOR as u32);
            l32(&mut d, 24, block);
            l16(&mut d, 28, 1);
            l32(&mut d, 32, id as u32);
            put(&mut d, 38, name);
            let place = data + (list.len() / SECTOR) as u32;
            let length = d.len();
            tag(&mut d, 257, place, length);
            list.extend(d);
        };
        add(&[], above.0, above.1, 0x0a);
        let mut inner = Vec::new();
        for (node, name) in nodes.iter().zip(&names) {
            let (block, number) = (self.blocks.len() as u32 / SECTOR as u32, self.next_id + 1);
            self.next_id = number;
            self.blocks.resize(self.blocks.len() + SECTOR, 0);
            let is_folder = matches!(node.kind, Kind::Folder(_));
            add(name, block, number, if is_folder { 2 } else { 0 });
            inner.push((node, block, number));
        }
        self.set(data, &list);
        let stamp = self.stamp;
        self.set(own, &entry(own, &Entry { kind: 4, links: folders + 1, id, size: size as u64, place: data, partition: Some(1) }, &stamp));
        for (node, block, number) in inner {
            match &node.kind {
                Kind::Folder(nodes) => self.folder(nodes, block, (own, id), number),
                Kind::File(which, size) => {
                    let e = Entry { kind: 5, links: 1, id: number, size: *size, place: self.places[*which], partition: Some(0) };
                    self.set(block, &entry(block, &e, &stamp));
                }
            }
        }
    }
}

/// `sizes`: the bytes of each file by its number.
pub fn lay_out(root: &[Node], sizes: &[u64], label: &str, clock: i64) -> System {
    let stamp = udf_time(clock);
    // The size of the metadata does not depend on where the files are: a first go finds it.
    let build = |places: &[u32]| {
        let mut m = Metadata { blocks: Vec::new(), stamp, places, next_id: 15 };
        let set_at = m.room(2);
        let own = m.room(1);
        m.folder(root, own, (own, 0), 0);
        let mut d = [0u8; 512];
        put(&mut d, 16, &stamp);
        l16(&mut d, 28, 3);
        l16(&mut d, 30, 3);
        l32(&mut d, 32, 1);
        l32(&mut d, 36, 1);
        charspec(&mut d, 48);
        put(&mut d, 112, &dstring(label, 128));
        charspec(&mut d, 240);
        put(&mut d, 304, &dstring(label, 32));
        l32(&mut d, 400, SECTOR as u32);
        l32(&mut d, 404, own);
        l16(&mut d, 408, 1);
        regid(&mut d, 416, "*OSTA UDF Compliant", &SUFFIX);
        tag(&mut d, 256, set_at, 512);
        m.set(set_at, &d);
        let mut d = [0u8; 512];
        tag(&mut d, 8, set_at + 1, 512);
        m.set(set_at + 1, &d);
        let blocks = (m.blocks.len() / SECTOR).div_ceil(BLOCK as usize) * BLOCK as usize;
        m.blocks.resize(blocks * SECTOR, 0);
        let last = m.id();
        (m.blocks, last)
    };
    let (trial, _) = build(&vec![0; sizes.len()]);
    let meta = (trial.len() / SECTOR) as u32;
    // In the partition: the metadata file's entry, its blocks, the files, the copy's entry and blocks.
    let first = BLOCK + meta;
    let mut at = first;
    let places: Vec<u32> = sizes
        .iter()
        .map(|size| {
            let here = at;
            at += sectors(*size);
            here
        })
        .collect();
    let mirror = at;
    let length = mirror + BLOCK + meta;
    let total = PARTITION + length + PARTITION;
    let (metadata, last_id) = build(&places);

    let mut b = vec![0u8; (PARTITION + first) as usize * SECTOR];
    let set = |b: &mut Vec<u8>, sector: u32, bytes: &[u8]| put(b, sector as usize * SECTOR, bytes);
    for (n, id) in [b"BEA01", b"NSR03", b"TEA01"].iter().enumerate() {
        let mut v = [0u8; 8];
        put(&mut v, 1, *id);
        v[6] = 1;
        set(&mut b, 16 + n as u32, &v);
    }
    let (y, month, day, h, min, s) = date(clock);
    let serial = crc16(format!("{y}{month}{day}{h}{min}{s}{label}").as_bytes());
    for base in [32u32, 48] {
        let mut d = [0u8; 512]; // primary volume
        put(&mut d, 24, &dstring(label, 32));
        l16(&mut d, 56, 1);
        l16(&mut d, 58, 1);
        l16(&mut d, 60, 2);
        l16(&mut d, 62, 3);
        l32(&mut d, 64, 1);
        l32(&mut d, 68, 1);
        put(&mut d, 72, &dstring(&format!("{serial:08X}{label:.20}"), 128));
        charspec(&mut d, 200);
        charspec(&mut d, 264);
        put(&mut d, 376, &stamp);
        regid(&mut d, 388, OWN, &[]);
        tag(&mut d, 1, base, 512);
        set(&mut b, base, &d);

        let mut d = [0u8; 512]; // implementation use
        l32(&mut d, 16, 1);
        regid(&mut d, 20, "*UDF LV Info", &SUFFIX);
        charspec(&mut d, 52);
        put(&mut d, 116, &dstring(label, 128));
        regid(&mut d, 352, OWN, &[]);
        tag(&mut d, 4, base + 1, 512);
        set(&mut b, base + 1, &d);

        let mut d = [0u8; 512]; // partition
        l32(&mut d, 16, 2);
        l16(&mut d, 20, 1);
        put(&mut d, 25, b"+NSR03");
        l32(&mut d, 184, 1);
        l32(&mut d, 188, PARTITION);
        l32(&mut d, 192, length);
        regid(&mut d, 196, OWN, &[]);
        tag(&mut d, 5, base + 2, 512);
        set(&mut b, base + 2, &d);

        let mut d = [0u8; 510]; // logical volume
        l32(&mut d, 16, 3);
        charspec(&mut d, 20);
        put(&mut d, 84, &dstring(label, 128));
        l32(&mut d, 212, SECTOR as u32);
        regid(&mut d, 216, "*OSTA UDF Compliant", &SUFFIX);
        l32(&mut d, 248, 2 * SECTOR as u32); // where the file set is: the metadata partition's start
        l16(&mut d, 256, 1);
        l32(&mut d, 264, 70);
        l32(&mut d, 268, 2);
        regid(&mut d, 272, OWN, &[]);
        l32(&mut d, 432, 2 * SECTOR as u32);
        l32(&mut d, 436, 64);
        put(&mut d, 440, &[1, 6, 1, 0, 0, 0]);
        put(&mut d, 446, &[2, 64]);
        regid(&mut d, 450, "*UDF Metadata Partition", &SUFFIX);
        l16(&mut d, 482, 1);
        l32(&mut d, 486, 0); // the metadata file, its copy, no bitmap
        l32(&mut d, 490, mirror);
        l32(&mut d, 494, u32::MAX);
        l32(&mut d, 498, BLOCK);
        l16(&mut d, 502, BLOCK as u16);
        d[504] = 1; // the copy has blocks of its own
        tag(&mut d, 6, base + 3, 510);
        set(&mut b, base + 3, &d);

        let mut d = [0u8; 512];
        l32(&mut d, 16, 4);
        tag(&mut d, 7, base + 4, 24);
        set(&mut b, base + 4, &d);
        let mut d = [0u8; 512];
        tag(&mut d, 8, base + 5, 512);
        set(&mut b, base + 5, &d);
    }
    let folders = 1 + count(root, true);
    let mut d = [0u8; 142]; // the volume is closed properly
    put(&mut d, 16, &stamp);
    l32(&mut d, 28, 1);
    l64(&mut d, 40, last_id + 1);
    l32(&mut d, 72, 2);
    l32(&mut d, 76, 46);
    l32(&mut d, 88, length);
    l32(&mut d, 92, meta);
    regid(&mut d, 96, OWN, &[]);
    l32(&mut d, 128, count(root, false));
    l32(&mut d, 132, folders);
    for at in [136, 138, 140] {
        l16(&mut d, at, 0x0250);
    }
    tag(&mut d, 9, 64, 142);
    set(&mut b, 64, &d);
    let mut d = [0u8; 512];
    tag(&mut d, 8, 65, 512);
    set(&mut b, 65, &d);
    let anchor = |place: u32| {
        let mut d = [0u8; 512];
        for (at, sector) in [(16, 32), (24, 48)] {
            l32(&mut d, at, 16 * SECTOR as u32);
            l32(&mut d, at + 4, sector);
        }
        tag(&mut d, 2, place, 512);
        d
    };
    set(&mut b, 256, &anchor(256));
    let meta_file = |at: u32, kind: u8| entry(at, &Entry { kind, links: 0, id: 0, size: metadata.len() as u64, place: at + BLOCK, partition: None }, &stamp);
    set(&mut b, PARTITION, &meta_file(0, 250));
    set(&mut b, PARTITION + BLOCK, &metadata);

    let mut tail = vec![0u8; (BLOCK + meta + PARTITION) as usize * SECTOR];
    put(&mut tail, 0, &meta_file(mirror, 251));
    put(&mut tail, BLOCK as usize * SECTOR, &metadata);
    for place in [total - 257, total - 1] {
        put(&mut tail, (place - PARTITION - mirror) as usize * SECTOR, &anchor(place));
    }
    System { head: b, tail }
}

fn count(nodes: &[Node], folders: bool) -> u32 {
    nodes.iter().map(|n| if let Kind::Folder(inner) = &n.kind { u32::from(folders) + count(inner, folders) } else { u32::from(!folders) }).sum()
}
