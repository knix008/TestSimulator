//! SquashFS images and AppImages.
//!
//! No tool on a Windows machine makes SquashFS, so the test carries a small writer. A writer proves
//! nothing by itself: 7-Zip must unpack every image it writes to exactly the original before our
//! reader is asked to.

mod common;
use common::*;

use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

use zipmaster_core::ops;

const GZIP: u16 = 1;
const LZMA: u16 = 2;
const XZ: u16 = 4;
const LZ4: u16 = 5;
const ZSTD: u16 = 6;

#[derive(Clone, Copy)]
struct Options {
    compressor: u16,
    block_log: u16,
    fragments: bool,
    extended: bool,
}

impl Options {
    fn new(compressor: u16) -> Self {
        Options { compressor, block_log: 12, fragments: true, extended: false }
    }
}

// ── Compressors ───────────────────────────────────────────────────────────────────────────────

/// A plain greedy LZ4 block writer: enough matches to exercise a reader.
fn lz4_compress(src: &[u8]) -> Vec<u8> {
    let n = src.len();
    let mut out = Vec::new();
    let mut table = vec![usize::MAX; 1 << 14];
    let hash = |i: usize| (u32::from_le_bytes(src[i..i + 4].try_into().unwrap()).wrapping_mul(2654435761) >> 18) as usize;
    let lengths = |out: &mut Vec<u8>, mut v: usize| {
        while v >= 255 {
            out.push(255);
            v -= 255;
        }
        out.push(v as u8);
    };
    let mut anchor = 0;
    let mut i = 0;
    // The last match starts at least 12 bytes before the end; the last 5 bytes are literals.
    while n >= 13 && i + 12 < n {
        let h = hash(i);
        let cand = table[h];
        table[h] = i;
        if cand != usize::MAX && i - cand <= 0xFFFF && src[cand..cand + 4] == src[i..i + 4] {
            let mut len = 4;
            while i + len < n - 5 && src[cand + len] == src[i + len] {
                len += 1;
            }
            let lit = i - anchor;
            let ml = len - 4;
            out.push(((lit.min(15) as u8) << 4) | ml.min(15) as u8);
            if lit >= 15 {
                lengths(&mut out, lit - 15);
            }
            out.extend_from_slice(&src[anchor..i]);
            out.extend_from_slice(&((i - cand) as u16).to_le_bytes());
            if ml >= 15 {
                lengths(&mut out, ml - 15);
            }
            i += len;
            anchor = i;
        } else {
            i += 1;
        }
    }
    let lit = n - anchor;
    out.push((lit.min(15) as u8) << 4);
    if lit >= 15 {
        lengths(&mut out, lit - 15);
    }
    out.extend_from_slice(&src[anchor..]);
    out
}

fn compress(id: u16, data: &[u8]) -> Vec<u8> {
    match id {
        GZIP => {
            let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(data).unwrap();
            e.finish().unwrap()
        }
        LZMA => {
            let mut w = lzma_rust2::LzmaWriter::new_use_header(Vec::new(), &lzma_rust2::LzmaOptions::with_preset(6), Some(data.len() as u64)).unwrap();
            w.write_all(data).unwrap();
            w.finish().unwrap()
        }
        XZ => {
            let mut w = lzma_rust2::XzWriter::new(Vec::new(), lzma_rust2::XzOptions::with_preset(6)).unwrap();
            w.write_all(data).unwrap();
            w.finish().unwrap()
        }
        LZ4 => lz4_compress(data),
        ZSTD => zstd::bulk::compress(data, 3).unwrap(),
        _ => unreachable!(),
    }
}

// ── The writer ────────────────────────────────────────────────────────────────────────────────

/// Metadata (inode and folder tables): 8 KiB blocks compressed as they fill, so the place of the
/// next byte is always known as (block's position in the table, offset in the block).
struct Meta {
    comp: u16,
    disk: Vec<u8>,
    buf: Vec<u8>,
}

impl Meta {
    fn new(comp: u16) -> Self {
        Meta { comp, disk: Vec::new(), buf: Vec::new() }
    }
    fn here(&self) -> (u32, u16) {
        (self.disk.len() as u32, self.buf.len() as u16)
    }
    fn put(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.buf.push(b);
            if self.buf.len() == 8192 {
                self.flush();
            }
        }
    }
    fn flush(&mut self) {
        if self.buf.is_empty() {
            return;
        }
        let packed = compress(self.comp, &self.buf);
        if packed.len() < self.buf.len() {
            self.disk.extend_from_slice(&(packed.len() as u16).to_le_bytes());
            self.disk.extend_from_slice(&packed);
        } else {
            self.disk.extend_from_slice(&(self.buf.len() as u16 | 0x8000).to_le_bytes());
            self.disk.extend_from_slice(&self.buf);
        }
        self.buf.clear();
    }
    fn finish(mut self) -> Vec<u8> {
        self.flush();
        self.disk
    }
}

enum Node {
    Dir(BTreeMap<String, Node>),
    File(Vec<u8>),
    Link(String),
}

fn tree(files: &[(String, Vec<u8>)], links: &[(&str, &str)], empty_dirs: &[&str]) -> BTreeMap<String, Node> {
    fn dir<'a>(root: &'a mut BTreeMap<String, Node>, parts: &[&str]) -> &'a mut BTreeMap<String, Node> {
        let mut at = root;
        for p in parts {
            let Node::Dir(next) = at.entry(p.to_string()).or_insert_with(|| Node::Dir(BTreeMap::new())) else { panic!("{p} is a file") };
            at = next;
        }
        at
    }
    let mut root = BTreeMap::new();
    for (path, data) in files {
        let parts: Vec<&str> = path.split('/').collect();
        dir(&mut root, &parts[..parts.len() - 1]).insert(parts[parts.len() - 1].to_string(), Node::File(data.clone()));
    }
    for (path, target) in links {
        let parts: Vec<&str> = path.split('/').collect();
        dir(&mut root, &parts[..parts.len() - 1]).insert(parts[parts.len() - 1].to_string(), Node::Link(target.to_string()));
    }
    for d in empty_dirs {
        dir(&mut root, &d.split('/').collect::<Vec<_>>());
    }
    root
}

struct Writer {
    o: Options,
    /// Where data starts: after the superblock and any compressor options.
    head: u64,
    block_size: usize,
    data: Vec<u8>,
    frag_buf: Vec<u8>,
    frags: Vec<(u64, u32)>,
    inodes: Meta,
    dirs: Meta,
    next_ino: u32,
    count: u32,
}

const MTIME: u32 = 1_700_000_000;

impl Writer {
    fn block(&mut self, raw: &[u8]) -> u32 {
        if raw.iter().all(|&b| b == 0) && raw.len() == self.block_size {
            return 0; // sparse
        }
        let packed = compress(self.o.compressor, raw);
        if packed.len() < raw.len() {
            self.data.extend_from_slice(&packed);
            packed.len() as u32
        } else {
            self.data.extend_from_slice(raw);
            raw.len() as u32 | 1 << 24
        }
    }

    fn flush_fragments(&mut self) {
        if self.frag_buf.is_empty() {
            return;
        }
        let start = self.head + self.data.len() as u64;
        let raw = std::mem::take(&mut self.frag_buf);
        let word = {
            let packed = compress(self.o.compressor, &raw);
            if packed.len() < raw.len() {
                self.data.extend_from_slice(&packed);
                packed.len() as u32
            } else {
                self.data.extend_from_slice(&raw);
                raw.len() as u32 | 1 << 24
            }
        };
        self.frags.push((start, word));
    }

    fn header(&mut self, kind: u16, mode: u16, ino: u32) -> Vec<u8> {
        let mut h = Vec::new();
        h.extend_from_slice(&kind.to_le_bytes());
        h.extend_from_slice(&mode.to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(&MTIME.to_le_bytes());
        h.extend_from_slice(&ino.to_le_bytes());
        h
    }

    fn file(&mut self, data: &[u8], ino: u32) -> (u32, u16) {
        let start = self.head + self.data.len() as u64;
        let full = data.len() / self.block_size;
        let tail = data.len() % self.block_size;
        let mut sizes = Vec::new();
        for k in 0..full {
            let raw = data[k * self.block_size..(k + 1) * self.block_size].to_vec();
            sizes.push(self.block(&raw));
        }
        let (mut frag, mut frag_off) = (u32::MAX, 0u32);
        if tail > 0 {
            if self.o.fragments {
                if self.frag_buf.len() + tail > self.block_size {
                    self.flush_fragments();
                }
                frag = self.frags.len() as u32;
                frag_off = self.frag_buf.len() as u32;
                self.frag_buf.extend_from_slice(&data[full * self.block_size..]);
            } else {
                let raw = data[full * self.block_size..].to_vec();
                sizes.push(self.block(&raw));
            }
        }
        let at = self.inodes.here();
        let mut b = self.header(if self.o.extended { 9 } else { 2 }, 0o644, ino);
        if self.o.extended {
            b.extend_from_slice(&start.to_le_bytes());
            b.extend_from_slice(&(data.len() as u64).to_le_bytes());
            b.extend_from_slice(&0u64.to_le_bytes()); // sparse bytes
            b.extend_from_slice(&1u32.to_le_bytes()); // links
            b.extend_from_slice(&frag.to_le_bytes());
            b.extend_from_slice(&frag_off.to_le_bytes());
            b.extend_from_slice(&u32::MAX.to_le_bytes()); // no xattr
        } else {
            b.extend_from_slice(&(start as u32).to_le_bytes());
            b.extend_from_slice(&frag.to_le_bytes());
            b.extend_from_slice(&frag_off.to_le_bytes());
            b.extend_from_slice(&(data.len() as u32).to_le_bytes());
        }
        for s in sizes {
            b.extend_from_slice(&s.to_le_bytes());
        }
        self.inodes.put(&b);
        self.count += 1;
        at
    }

    fn link(&mut self, target: &str, ino: u32) -> (u32, u16) {
        let at = self.inodes.here();
        let mut b = self.header(3, 0o777, ino);
        b.extend_from_slice(&1u32.to_le_bytes());
        b.extend_from_slice(&(target.len() as u32).to_le_bytes());
        b.extend_from_slice(target.as_bytes());
        self.inodes.put(&b);
        self.count += 1;
        at
    }

    /// Children first, so the folder's listing can point at their inodes; the folder's own inode last.
    fn dir(&mut self, children: &BTreeMap<String, Node>, ino: u32, parent: u32) -> (u32, u16) {
        let mut listed: Vec<(String, u16, (u32, u16), u32)> = Vec::new();
        let mut subdirs = 0;
        // Numbers first: a folder's children get theirs before its grandchildren.
        let numbers: Vec<u32> = children.keys().map(|_| {
            self.next_ino += 1;
            self.next_ino
        }).collect();
        for ((name, node), &n) in children.iter().zip(&numbers) {
            let (kind, at) = match node {
                Node::Dir(c) => {
                    subdirs += 1;
                    (1, self.dir(c, n, ino))
                }
                Node::File(d) => (2, self.file(d, n)),
                Node::Link(t) => (3, self.link(t, n)),
            };
            listed.push((name.clone(), kind, at, n));
        }
        let listing_at = self.dirs.here();
        let mut bytes = Vec::new();
        let mut k = 0;
        while k < listed.len() {
            let block = listed[k].2 .0;
            let base = listed[k].3;
            let run: Vec<_> = listed[k..].iter().take_while(|e| e.2 .0 == block).take(256).collect();
            bytes.extend_from_slice(&(run.len() as u32 - 1).to_le_bytes());
            bytes.extend_from_slice(&block.to_le_bytes());
            bytes.extend_from_slice(&base.to_le_bytes());
            for (name, kind, at, n) in &run {
                bytes.extend_from_slice(&at.1.to_le_bytes());
                bytes.extend_from_slice(&((*n as i32 - base as i32) as i16).to_le_bytes());
                bytes.extend_from_slice(&kind.to_le_bytes());
                bytes.extend_from_slice(&(name.len() as u16 - 1).to_le_bytes());
                bytes.extend_from_slice(name.as_bytes());
            }
            k += run.len();
        }
        self.dirs.put(&bytes);
        let at = self.inodes.here();
        let mut b = self.header(1, 0o755, ino);
        b.extend_from_slice(&listing_at.0.to_le_bytes());
        b.extend_from_slice(&(2 + subdirs as u32).to_le_bytes());
        b.extend_from_slice(&(bytes.len() as u16 + 3).to_le_bytes());
        b.extend_from_slice(&listing_at.1.to_le_bytes());
        b.extend_from_slice(&parent.to_le_bytes());
        self.inodes.put(&b);
        self.count += 1;
        at
    }
}

fn squashfs(root: &BTreeMap<String, Node>, o: Options) -> Vec<u8> {
    // LZ4 images always carry their options: version 1 (the only one), no flags.
    let options: Vec<u8> = if o.compressor == LZ4 { [&(8u16 | 0x8000).to_le_bytes()[..], &1u32.to_le_bytes(), &0u32.to_le_bytes()].concat() } else { Vec::new() };
    let mut w = Writer {
        o,
        head: 96 + options.len() as u64,
        block_size: 1 << o.block_log,
        data: Vec::new(),
        frag_buf: Vec::new(),
        frags: Vec::new(),
        inodes: Meta::new(o.compressor),
        dirs: Meta::new(o.compressor),
        next_ino: 1,
        count: 0,
    };
    let root_at = w.dir(root, 1, w.next_ino + 100_000);
    w.flush_fragments();
    let inodes = std::mem::replace(&mut w.inodes, Meta::new(o.compressor)).finish();
    let dirs = std::mem::replace(&mut w.dirs, Meta::new(o.compressor)).finish();

    let mut img = vec![0u8; 96];
    img.extend_from_slice(&options);
    img.extend_from_slice(&w.data);
    let inode_table = img.len() as u64;
    img.extend_from_slice(&inodes);
    let dir_table = img.len() as u64;
    img.extend_from_slice(&dirs);
    // With no fragments there is still a table, an empty one, as mksquashfs writes it.
    let mut frag_table = img.len() as u64;
    if !w.frags.is_empty() {
        let mut m = Meta::new(o.compressor);
        let mut blocks = vec![img.len() as u64];
        for (k, (start, word)) in w.frags.iter().enumerate() {
            if k > 0 && k % 512 == 0 {
                // Each block holds 512 entries; the index needs every block's place.
                let done = std::mem::replace(&mut m, Meta::new(o.compressor)).finish();
                img.extend_from_slice(&done);
                blocks.push(img.len() as u64);
            }
            m.put(&start.to_le_bytes());
            m.put(&word.to_le_bytes());
            m.put(&0u32.to_le_bytes());
        }
        img.extend_from_slice(&m.finish());
        frag_table = img.len() as u64;
        for b in blocks {
            img.extend_from_slice(&b.to_le_bytes());
        }
    }
    // One owner id, 0.
    let id_block = img.len() as u64;
    let mut ids = Meta::new(o.compressor);
    ids.put(&0u32.to_le_bytes());
    img.extend_from_slice(&ids.finish());
    let id_table = img.len() as u64;
    img.extend_from_slice(&id_block.to_le_bytes());
    let used = img.len() as u64;
    while img.len() % 4096 != 0 {
        img.push(0);
    }

    let sb = &mut img[..96];
    let mut put = |at: usize, b: &[u8]| sb[at..at + b.len()].copy_from_slice(b);
    put(0, b"hsqs");
    put(4, &w.count.to_le_bytes());
    put(8, &MTIME.to_le_bytes());
    put(12, &(1u32 << o.block_log).to_le_bytes());
    put(16, &(w.frags.len() as u32).to_le_bytes());
    put(20, &o.compressor.to_le_bytes());
    put(22, &o.block_log.to_le_bytes());
    let flags = if o.fragments { 0u16 } else { 0x0010 } | if o.compressor == LZ4 { 0x0400 } else { 0 };
    put(24, &flags.to_le_bytes()); // NO_FRAGMENTS, COMPRESSOR_OPTIONS
    put(26, &1u16.to_le_bytes());
    put(28, &4u16.to_le_bytes());
    put(30, &0u16.to_le_bytes());
    put(32, &(((root_at.0 as u64) << 16) | root_at.1 as u64).to_le_bytes());
    put(40, &used.to_le_bytes());
    put(48, &id_table.to_le_bytes());
    put(56, &u64::MAX.to_le_bytes());
    put(64, &inode_table.to_le_bytes());
    put(72, &dir_table.to_le_bytes());
    put(80, &frag_table.to_le_bytes());
    put(88, &u64::MAX.to_le_bytes());
    img
}

/// A 64-bit ELF header with the AppImage type 2 mark, its section headers ending at `len`, then
/// padding up to there: the shape of a real AppImage runtime.
fn appimage(image: &[u8], runtime_len: usize) -> Vec<u8> {
    let mut elf = vec![0u8; runtime_len];
    elf[..4].copy_from_slice(b"\x7fELF");
    elf[4] = 2; // 64-bit
    elf[5] = 1; // little-endian
    elf[6] = 1;
    elf[8..11].copy_from_slice(b"AI\x02");
    elf[16..18].copy_from_slice(&2u16.to_le_bytes()); // executable
    elf[18..20].copy_from_slice(&62u16.to_le_bytes()); // x86-64
    let shnum = 4u16;
    let shoff = (runtime_len - 64 * shnum as usize) as u64;
    elf[0x28..0x30].copy_from_slice(&shoff.to_le_bytes());
    elf[0x34..0x36].copy_from_slice(&64u16.to_le_bytes());
    elf[0x3A..0x3C].copy_from_slice(&64u16.to_le_bytes());
    elf[0x3C..0x3E].copy_from_slice(&shnum.to_le_bytes());
    // Bytes in the runtime that look like an image must not fool the reader.
    elf[200..204].copy_from_slice(b"hsqs");
    elf.extend_from_slice(image);
    elf
}

// ── Checks ────────────────────────────────────────────────────────────────────────────────────

fn sample() -> Vec<(String, Vec<u8>)> {
    vec![
        ("readme.txt".into(), text(30_000)),
        ("usr/bin/app".into(), noise(20_000, 3)),
        ("usr/share/doc/repeat.txt".into(), b"abcabcabcabc".repeat(3000)),
        ("usr/share/doc/empty.dat".into(), Vec::new()),
        ("usr/lib/mixed.bin".into(), [text(5000), noise(3000, 9), text(9000)].concat()),
        ("usr/lib/sparse.bin".into(), [vec![0u8; 8192], text(100), vec![0u8; 4096]].concat()),
        ("tiny.txt".into(), b"hi".to_vec()),
        ("한글 이름.txt".into(), "안녕하세요".repeat(50).into_bytes()),
    ]
}

fn want_of(files: &[(String, Vec<u8>)]) -> BTreeMap<String, Vec<u8>> {
    files.iter().map(|(n, d)| (n.clone(), d.clone())).collect()
}

fn image(files: &[(String, Vec<u8>)], o: Options) -> Vec<u8> {
    squashfs(&tree(files, &[("usr/bin/app-link", "app")], &["opt/empty"]), o)
}

/// 7-Zip agrees with the writer, and then our reader agrees with both.
fn check(archive: &Path, files: &[(String, Vec<u8>)], format: &str, witness: bool) {
    let want = want_of(files);
    let dir = archive.parent().unwrap();
    if witness {
        // Windows lets only administrators make symbolic links, so 7-Zip leaves the one link out.
        let out = dir.join("theirs");
        let (ok, log) = run_7z(&["x", "-y", &format!("-o{}", s(&out)), "-xr!app-link", &s(archive)]);
        assert!(ok, "7z could not extract {}:\n{log}", archive.display());
        let theirs = read_tree(&out);
        assert_same(&theirs, &want, "7-Zip's extraction");
    }
    let info = listing(archive, None);
    assert_eq!(info.format, format);
    assert!(info.read_only);
    for (name, data) in files {
        let e = info.entries.iter().find(|e| &e.path == name).unwrap_or_else(|| panic!("{name} not listed: {:?}", info.entries));
        assert_eq!(e.size, Some(data.len() as u64), "{name}");
        assert_eq!(e.mtime, Some(MTIME as i64), "{name}");
    }
    let link = info.entries.iter().find(|e| e.path == "usr/bin/app-link").expect("the link is listed");
    assert!(link.is_link);
    assert!(info.entries.iter().any(|e| e.path == "opt/empty" && e.is_dir), "an empty folder is listed");
    test_ok(archive, None);
    let ours = unpack(archive, &dir.join("ours"), None);
    assert_same(&ours, &want, "our extraction");
    assert!(dir.join("ours").join("opt").join("empty").is_dir(), "the empty folder is made");
}

#[test]
fn every_compressor_and_7zip_agrees() {
    let files = sample();
    for (name, comp) in [("gzip", GZIP), ("lzma", LZMA), ("xz", XZ), ("lz4", LZ4), ("zstd", ZSTD)] {
        let dir = scratch(&format!("squashfs-{name}"));
        let path = dir.join("image.sqsh");
        std::fs::write(&path, image(&files, Options::new(comp))).unwrap();
        // 7-Zip does not open LZ4 images; the reader's LZ4 is checked against the reference library's output instead.
        check(&path, &files, "squashfs", comp != LZ4);
    }
}

#[test]
fn without_fragments_with_extended_inodes_and_big_blocks() {
    let files = sample();
    for (tag, o) in [
        ("nofrag", Options { fragments: false, ..Options::new(GZIP) }),
        ("ext", Options { extended: true, ..Options::new(ZSTD) }),
        ("big", Options { block_log: 17, ..Options::new(XZ) }),
    ] {
        let dir = scratch(&format!("squashfs-{tag}"));
        let path = dir.join("image.squashfs");
        std::fs::write(&path, image(&files, o)).unwrap();
        check(&path, &files, "squashfs", true);
    }
}

#[test]
fn many_files_span_several_table_blocks() {
    // Enough inodes and names to fill several 8 KiB metadata blocks, and more than 256 in a folder.
    let files: Vec<(String, Vec<u8>)> = (0..700).map(|k| (format!("many/file-{k:04}.txt"), format!("file number {k}\n").repeat(k % 7 + 1).into_bytes())).collect();
    let dir = scratch("squashfs-many");
    let path = dir.join("many.sqsh");
    std::fs::write(&path, squashfs(&tree(&files, &[], &[]), Options::new(GZIP))).unwrap();
    let want = want_of(&files);
    assert_same(&seven_zip_extracts(&path, &dir.join("theirs"), None), &want, "7-Zip's extraction");
    let info = listing(&path, None);
    assert_eq!(info.entries.iter().filter(|e| !e.is_dir).count(), 700);
    assert_same(&unpack(&path, &dir.join("ours"), None), &want, "our extraction");
}

#[test]
fn an_appimage_opens_as_its_image() {
    let files = sample();
    let dir = scratch("squashfs-appimage");
    let path = dir.join("Tool-x86_64.AppImage");
    std::fs::write(&path, appimage(&image(&files, Options::new(ZSTD)), 188_416)).unwrap();
    // 7-Zip opens the program part of it, not the image: the plain image was already checked.
    check(&path, &files, "appimage", false);
    // The same image on its own unpacks the same.
    let plain = dir.join("same.sqsh");
    std::fs::write(&plain, image(&files, Options::new(ZSTD))).unwrap();
    seven_zip_tests(&plain, None);
}

#[test]
fn an_elf_program_without_an_image_is_not_an_archive() {
    let dir = scratch("squashfs-elf");
    let path = dir.join("program");
    let mut elf = appimage(&[], 4096);
    elf[8..11].copy_from_slice(&[0, 0, 0]);
    std::fs::write(&path, &elf).unwrap();
    assert!(ops::list(&ctx(), &ops::ListOptions { path: s(&path), password: None, encoding: None }).is_err());
}

#[test]
fn damaged_images_fail_cleanly() {
    let files = sample();
    let good = image(&files, Options::new(GZIP));
    let dir = scratch("squashfs-damaged");
    // Cut short, tables pointing outside, and noise in every part: errors, never a panic or a hang.
    let mut cases: Vec<(String, Vec<u8>)> = vec![("short".into(), good[..good.len() / 2].to_vec())];
    let mut far = good.clone();
    far[64..72].copy_from_slice(&u64::MAX.to_le_bytes());
    cases.push(("far".into(), far));
    for k in 0..24 {
        let mut bad = good.clone();
        let at = 96 + (k * 7919) % (good.len() - 96);
        for b in &mut bad[at..(at + 64).min(good.len())] {
            *b ^= 0xA5;
        }
        cases.push((format!("noise-{k}"), bad));
    }
    for (name, bytes) in cases {
        let path = dir.join(format!("{name}.sqsh"));
        std::fs::write(&path, &bytes).unwrap();
        let listed = ops::list(&ctx(), &ops::ListOptions { path: s(&path), password: None, encoding: None });
        if listed.is_ok() {
            let r = ops::test(&ctx(), &ops::TestOptions { path: s(&path), password: None, encoding: None });
            let _ = r; // either verdict is fine; it must return
        }
    }
}
