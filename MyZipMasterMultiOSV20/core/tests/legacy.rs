//! Older formats this program reads: CPIO, AR/DEB, RPM, `.Z`, `.lzma`, LHA and ARJ.
//!
//! Nothing here can make most of these, so the tests carry small writers of their own. A writer
//! proves nothing by itself, so 7-Zip must unpack each file it writes to exactly the original before
//! our reader is asked to: the format is then the real one, not one we agree with ourselves on.

mod common;
use common::*;

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use zipmaster_core::ops;

/// Files to pack: text that compresses, noise that does not, a long repeat, an empty file.
fn sample() -> Vec<(String, Vec<u8>)> {
    vec![
        ("readme.txt".into(), text(30_000)),
        ("dir/noise.bin".into(), noise(20_000, 3)),
        ("dir/sub/repeat.txt".into(), b"abcabcabcabc".repeat(3000)),
        ("dir/sub/empty.dat".into(), Vec::new()),
        ("dir/mixed.bin".into(), [text(5000), noise(3000, 9), text(9000)].concat()),
    ]
}

fn want_of(files: &[(String, Vec<u8>)]) -> BTreeMap<String, Vec<u8>> {
    files.iter().map(|(n, d)| (n.clone(), d.clone())).collect()
}

/// 7-Zip agrees with the writer, and then our reader agrees with both.
fn check(archive: &Path, files: &[(String, Vec<u8>)], format: &str) {
    let want = want_of(files);
    let dir = archive.parent().unwrap();
    let theirs = seven_zip_extracts(archive, &dir.join("theirs"), None);
    assert_same(&theirs, &want, "7-Zip's extraction");
    let info = listing(archive, None);
    assert_eq!(info.format, format);
    assert!(info.read_only);
    for (name, data) in files {
        let e = info.entries.iter().find(|e| &e.path == name).unwrap_or_else(|| panic!("{name} not listed: {:?}", info.entries));
        assert_eq!(e.size, Some(data.len() as u64), "{name}");
    }
    test_ok(archive, None);
    let ours = unpack(archive, &dir.join("ours"), None);
    assert_same(&ours, &want, "our extraction");
}

// ── CPIO ──────────────────────────────────────────────────────────────────────────────────────

fn cpio_newc(files: &[(String, Vec<u8>)], crc: bool) -> Vec<u8> {
    let mut out = Vec::new();
    // Every entry its own inode: a shared one would make them hard links of each other.
    let mut ino = 0u32;
    let mut put = |name: &str, mode: u32, data: &[u8], out: &mut Vec<u8>| {
        ino += 1;
        let sum: u32 = if crc { data.iter().map(|&b| b as u32).fold(0u32, u32::wrapping_add) } else { 0 };
        let magic = if crc { "070702" } else { "070701" };
        let head = format!(
            "{magic}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}{:08X}",
            ino, mode, 0, 0, 1, 1_700_000_000u32, data.len(), 0, 0, 0, 0, name.len() + 1, sum
        );
        out.extend_from_slice(head.as_bytes());
        out.extend_from_slice(name.as_bytes());
        out.push(0);
        while out.len() % 4 != 0 {
            out.push(0);
        }
        out.extend_from_slice(data);
        while out.len() % 4 != 0 {
            out.push(0);
        }
    };
    put("dir", 0o040755, &[], &mut out);
    put("dir/sub", 0o040755, &[], &mut out);
    for (name, data) in files {
        put(name, 0o100644, data, &mut out);
    }
    put("TRAILER!!!", 0, &[], &mut out);
    out
}

fn cpio_odc(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut ino = 0;
    for (name, mode, data) in [("dir".to_string(), 0o040755u32, Vec::new()), ("dir/sub".to_string(), 0o040755, Vec::new())]
        .into_iter()
        .chain(files.iter().map(|(n, d)| (n.clone(), 0o100644, d.clone())))
        .chain([("TRAILER!!!".to_string(), 0, Vec::new())])
    {
        ino += 1;
        let head = format!("070707{:06o}{:06o}{:06o}{:06o}{:06o}{:06o}{:06o}{:011o}{:06o}{:011o}", 0, ino, mode, 0, 0, 1, 0, 1_700_000_000u64, name.len() + 1, data.len());
        out.extend_from_slice(head.as_bytes());
        out.extend_from_slice(name.as_bytes());
        out.push(0);
        out.extend_from_slice(&data);
    }
    out
}

#[test]
fn cpio_newc_reads() {
    let dir = scratch("legacy-cpio-newc");
    let files = sample();
    let a = dir.join("t.cpio");
    std::fs::write(&a, cpio_newc(&files, false)).unwrap();
    check(&a, &files, "cpio");
    assert!(listing(&a, None).entries.iter().any(|e| e.is_dir && e.path == "dir/sub"));
}

#[test]
fn cpio_crc_reads_and_catches_damage() {
    let dir = scratch("legacy-cpio-crc");
    let files = sample();
    let a = dir.join("t.cpio");
    let mut bytes = cpio_newc(&files, true);
    std::fs::write(&a, &bytes).unwrap();
    check(&a, &files, "cpio");
    // One changed byte in the text is caught by the sum.
    let at = bytes.windows(9).position(|w| w == b"The quick").unwrap() + 4;
    bytes[at] ^= 0x20;
    let bad = dir.join("bad.cpio");
    std::fs::write(&bad, &bytes).unwrap();
    let r = ops::test(&ctx(), &ops::TestOptions { path: s(&bad), ..Default::default() }).unwrap();
    assert!(!r.ok, "damage not found");
}

#[test]
fn cpio_odc_reads() {
    let dir = scratch("legacy-cpio-odc");
    let files = sample();
    let a = dir.join("t.cpio");
    std::fs::write(&a, cpio_odc(&files)).unwrap();
    check(&a, &files, "cpio");
}

// ── AR ────────────────────────────────────────────────────────────────────────────────────────

/// GNU `ar`, with its table of long names. AR has no folders: names are flat.
fn ar_gnu(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = b"!<arch>\n".to_vec();
    let mut table = Vec::new();
    let mut names = Vec::new();
    for (name, _) in files {
        if name.len() > 15 {
            names.push(format!("/{}", table.len()));
            table.extend_from_slice(name.as_bytes());
            table.extend_from_slice(b"/\n");
        } else {
            names.push(format!("{name}/"));
        }
    }
    let member = |out: &mut Vec<u8>, name: &str, data: &[u8]| {
        out.extend_from_slice(format!("{:<16}{:<12}{:<6}{:<6}{:<8}{:<10}`\n", name, 1_700_000_000u64, 0, 0, "100644", data.len()).as_bytes());
        out.extend_from_slice(data);
        if out.len() % 2 == 1 {
            out.push(b'\n');
        }
    };
    if !table.is_empty() {
        member(&mut out, "//", &table);
    }
    for ((_, data), name) in files.iter().zip(&names) {
        member(&mut out, name, data);
    }
    out
}

#[test]
fn ar_reads_with_long_names() {
    let dir = scratch("legacy-ar");
    let files: Vec<(String, Vec<u8>)> = vec![
        ("short.txt".into(), text(1001)),
        ("a-rather-long-member-name.bin".into(), noise(3333, 1)),
        ("debian-binary".into(), b"2.0\n".to_vec()),
        ("empty".into(), Vec::new()),
    ];
    let a = dir.join("t.ar");
    std::fs::write(&a, ar_gnu(&files)).unwrap();
    check(&a, &files, "ar");
}

// ── RPM ───────────────────────────────────────────────────────────────────────────────────────

fn rpm_header_block(pad: bool) -> Vec<u8> {
    // One tag is enough to be a header: 1000 (NAME), a string.
    let data = b"demo\0".to_vec();
    let mut h = vec![0x8E, 0xAD, 0xE8, 0x01, 0, 0, 0, 0];
    h.extend_from_slice(&1u32.to_be_bytes());
    h.extend_from_slice(&(data.len() as u32).to_be_bytes());
    h.extend_from_slice(&1000u32.to_be_bytes());
    h.extend_from_slice(&6u32.to_be_bytes());
    h.extend_from_slice(&0u32.to_be_bytes());
    h.extend_from_slice(&1u32.to_be_bytes());
    h.extend_from_slice(&data);
    if pad {
        while h.len() % 8 != 0 {
            h.push(0);
        }
    }
    h
}

fn rpm(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut lead = vec![0u8; 96];
    lead[..4].copy_from_slice(&[0xED, 0xAB, 0xEE, 0xDB]);
    lead[4] = 3;
    lead[10..14].copy_from_slice(b"demo");
    lead[78] = 5; // signature type: header-style
    let mut out = lead;
    out.extend(rpm_header_block(true));
    out.extend(rpm_header_block(false));
    let named: Vec<(String, Vec<u8>)> = files.iter().map(|(n, d)| (format!("./usr/share/demo/{n}"), d.clone())).collect();
    let cpio = cpio_newc(&named, false);
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    std::io::Write::write_all(&mut gz, &cpio).unwrap();
    out.extend(gz.finish().unwrap());
    out
}

#[test]
fn rpm_reads_its_payload() {
    let dir = scratch("legacy-rpm");
    let files = sample();
    let a = dir.join("demo-1.0.noarch.rpm");
    std::fs::write(&a, rpm(&files)).unwrap();
    // 7-Zip takes the payload out as one compressed file; that it reads the package is the check.
    seven_zip_tests(&a, None);
    let info = listing(&a, None);
    assert_eq!(info.format, "rpm");
    let got = unpack(&a, &dir.join("ours"), None);
    let want: BTreeMap<String, Vec<u8>> = files.iter().map(|(n, d)| (format!("usr/share/demo/{n}"), d.clone())).collect();
    assert_same(&got, &want, "the payload");
}

// ── .Z ────────────────────────────────────────────────────────────────────────────────────────

/// Unix `compress`, as its reference program writes it: codes in groups of eight, padded when the
/// code width grows.
fn compress_z(data: &[u8]) -> Vec<u8> {
    const MAXBITS: u32 = 16;
    let maxmax: u32 = 1 << MAXBITS;
    let mut out = vec![0x1F, 0x9D, 0x80 | MAXBITS as u8];
    if data.is_empty() {
        return out;
    }
    struct St {
        n_bits: u32,
        maxcode: u32,
        free_ent: u32,
        buf: Vec<u8>,
        offset: u32,
    }
    let mut st = St { n_bits: 9, maxcode: 511, free_ent: 257, buf: vec![0; 16], offset: 0 };
    let output = |st: &mut St, out: &mut Vec<u8>, code: u32| {
        for i in 0..st.n_bits {
            if code >> i & 1 != 0 {
                let bit = st.offset + i;
                st.buf[(bit / 8) as usize] |= 1 << (bit % 8);
            }
        }
        st.offset += st.n_bits;
        if st.offset == st.n_bits * 8 {
            out.extend_from_slice(&st.buf[..st.n_bits as usize]);
            st.buf.fill(0);
            st.offset = 0;
        }
        if st.free_ent > st.maxcode {
            if st.offset > 0 {
                out.extend_from_slice(&st.buf[..st.n_bits as usize]);
                st.buf.fill(0);
                st.offset = 0;
            }
            st.n_bits += 1;
            st.maxcode = if st.n_bits == MAXBITS { maxmax } else { (1 << st.n_bits) - 1 };
        }
    };
    let mut table: HashMap<(u32, u8), u32> = HashMap::new();
    let mut ent = data[0] as u32;
    for &c in &data[1..] {
        if let Some(&e) = table.get(&(ent, c)) {
            ent = e;
            continue;
        }
        output(&mut st, &mut out, ent);
        if st.free_ent < maxmax {
            table.insert((ent, c), st.free_ent);
            st.free_ent += 1;
        }
        ent = c as u32;
    }
    output(&mut st, &mut out, ent);
    let tail = st.offset.div_ceil(8) as usize;
    out.extend_from_slice(&st.buf[..tail]);
    out
}

#[test]
fn z_reads_what_compress_writes() {
    let dir = scratch("legacy-z");
    // Long enough for every code width up to 16 bits.
    let data = [text(200_000), noise(60_000, 5), b"xyz".repeat(40_000)].concat();
    let a = dir.join("big.txt.Z");
    std::fs::write(&a, compress_z(&data)).unwrap();
    let theirs = seven_zip_extracts(&a, &dir.join("theirs"), None);
    assert_eq!(theirs.get("big.txt").map(Vec::len), Some(data.len()), "7-Zip's copy");
    assert!(theirs["big.txt"] == data, "7-Zip's copy differs");
    let info = listing(&a, None);
    assert_eq!(info.format, "z");
    assert_eq!(info.entries[0].path, "big.txt");
    let ours = unpack(&a, &dir.join("ours"), None);
    assert!(ours["big.txt"] == data, "our copy differs");
    // Short ones too, where the first code is all there is.
    for (i, small) in [b"a".to_vec(), b"ab".to_vec(), b"aaaaaaaaaaaaaaaaaaaa".to_vec()].iter().enumerate() {
        let p = dir.join(format!("s{i}.Z"));
        std::fs::write(&p, compress_z(small)).unwrap();
        let got = unpack(&p, &dir.join(format!("s{i}")), None);
        assert_eq!(got.values().next().unwrap(), small);
    }
}

// ── .lzma ─────────────────────────────────────────────────────────────────────────────────────

#[test]
fn lzma_reads_xz_utils_and_writes_for_seven_zip() {
    let fixture = fixtures().join("legacy").join("poem.txt.lzma");
    let dir = scratch("legacy-lzma");
    let want = b"A slow river carries the old stones down to the sea.\n".repeat(400);
    let info = listing(&fixture, None);
    assert_eq!(info.format, "lzma");
    assert_eq!(info.entries[0].path, "poem.txt");
    let got = unpack(&fixture, &dir.join("ours"), None);
    assert_eq!(got["poem.txt"], want);

    // And ours, which 7-Zip reads.
    let src = dir.join("note.txt");
    std::fs::write(&src, text(50_000)).unwrap();
    let made = dir.join("note.txt.lzma");
    pack(&made, "lzma", &[&src], |o| o.level = Some(6));
    let theirs = seven_zip_extracts(&made, &dir.join("theirs"), None);
    assert_eq!(theirs["note.txt"], text(50_000));
    assert_eq!(unpack(&made, &dir.join("back"), None)["note.txt"], text(50_000));
}

// ── LHA's Huffman coder, shared by LZH and ARJ methods 1-3 ────────────────────────────────────

struct BitWriter {
    out: Vec<u8>,
    acc: u32,
    n: u32,
}

impl BitWriter {
    fn new() -> Self {
        BitWriter { out: Vec::new(), acc: 0, n: 0 }
    }
    fn put(&mut self, value: u32, bits: u32) {
        for i in (0..bits).rev() {
            self.acc = (self.acc << 1) | ((value >> i) & 1);
            self.n += 1;
            if self.n == 8 {
                self.out.push(self.acc as u8);
                self.acc = 0;
                self.n = 0;
            }
        }
    }
    fn finish(mut self) -> Vec<u8> {
        if self.n > 0 {
            self.out.push((self.acc << (8 - self.n)) as u8);
        }
        self.out
    }
}

enum Token {
    Lit(u8),
    Copy { len: usize, dist: usize },
}

fn lz77(data: &[u8], window: usize, max_len: usize) -> Vec<Token> {
    let mut head: HashMap<[u8; 3], usize> = HashMap::new();
    let mut out = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let mut best = (0, 0);
        if i + 3 <= data.len() {
            let key = [data[i], data[i + 1], data[i + 2]];
            if let Some(&j) = head.get(&key) {
                if i - j <= window {
                    let mut l = 0;
                    while l < max_len && i + l < data.len() && data[j + l] == data[i + l] {
                        l += 1;
                    }
                    best = (l, i - j);
                }
            }
        }
        let step = if best.0 >= 3 {
            out.push(Token::Copy { len: best.0, dist: best.1 });
            best.0
        } else {
            out.push(Token::Lit(data[i]));
            1
        };
        for k in i..(i + step) {
            if k + 3 <= data.len() {
                head.insert([data[k], data[k + 1], data[k + 2]], k);
            }
        }
        i += step;
    }
    out
}

/// Lengths of a complete prefix code over the used symbols (none longer than needed).
fn lengths(used: &[bool]) -> Vec<u8> {
    let n = used.iter().filter(|u| **u).count();
    let mut out = vec![0u8; used.len()];
    if n < 2 {
        return out;
    }
    let k = (usize::BITS - (n - 1).leading_zeros()) as u8;
    let mut short = (1usize << k) - n;
    for (i, u) in used.iter().enumerate() {
        if *u {
            out[i] = if short > 0 {
                short -= 1;
                k - 1
            } else {
                k
            };
        }
    }
    out
}

/// Canonical codes in LHA's order: shorter first, then by symbol.
fn codes(lens: &[u8]) -> Vec<u32> {
    let mut count = [0u32; 17];
    for &l in lens {
        count[l as usize] += 1;
    }
    count[0] = 0;
    let mut next = [0u32; 18];
    let mut code = 0u32;
    for bits in 1..=16 {
        code = (code + count[bits - 1]) << 1;
        next[bits] = code;
    }
    lens.iter().map(|&l| if l == 0 { 0 } else { let c = next[l as usize]; next[l as usize] += 1; c }).collect()
}

/// A table of code lengths in LHA's "pt" form; `special` is the position after which two bits
/// say how many zero lengths follow.
fn write_pt(w: &mut BitWriter, lens: &[u8], nbit: u32, special: Option<usize>, single: u32) {
    let n = lens.iter().rposition(|&l| l > 0).map_or(0, |p| p + 1);
    if n == 0 {
        w.put(0, nbit);
        w.put(single, nbit);
        return;
    }
    w.put(n as u32, nbit);
    let mut i = 0;
    while i < n {
        let c = lens[i] as u32;
        if c < 7 {
            w.put(c, 3);
        } else {
            w.put(7, 3);
            for _ in 7..c {
                w.put(1, 1);
            }
            w.put(0, 1);
        }
        i += 1;
        if Some(i) == special {
            let mut z = 0;
            while z < 3 && i + z < n && lens[i + z] == 0 {
                z += 1;
            }
            w.put(z as u32, 2);
            i += z;
        }
    }
}

fn p_slot(v: u32) -> (u32, u32, u32) {
    // (slot, extra bits, extra value)
    if v == 0 {
        (0, 0, 0)
    } else {
        let j = 32 - v.leading_zeros();
        (j, j - 1, v - (1 << (j - 1)))
    }
}

/// LHA `-lh5-`/`-lh6-`/`-lh7-` or ARJ 1-3 data.
fn encode_lh(data: &[u8], window: usize, np: usize, pbit: u32) -> Vec<u8> {
    let tokens = lz77(data, window, 256);
    let mut w = BitWriter::new();
    for block in tokens.chunks(20_000) {
        let mut c_used = vec![false; 510];
        let mut p_used = vec![false; np];
        for t in block {
            match t {
                Token::Lit(b) => c_used[*b as usize] = true,
                Token::Copy { len, dist } => {
                    c_used[len - 3 + 256] = true;
                    p_used[p_slot(*dist as u32 - 1).0 as usize] = true;
                }
            }
        }
        let c_len = lengths(&c_used);
        let p_len = lengths(&p_used);
        let c_single = c_used.iter().position(|u| *u).unwrap_or(0) as u32;
        let p_single = p_used.iter().position(|u| *u).unwrap_or(0) as u32;

        // The code lengths of C, said in T symbols.
        let cn = c_len.iter().rposition(|&l| l > 0).map_or(0, |p| p + 1);
        let mut t_syms: Vec<(u32, u32, u32)> = Vec::new(); // (symbol, extra bits, extra value)
        let mut i = 0;
        while i < cn {
            if c_len[i] == 0 {
                let mut r = 0;
                while i + r < cn && c_len[i + r] == 0 {
                    r += 1;
                }
                let mut left = r;
                while left > 0 {
                    if left >= 20 {
                        let m = left.min(531);
                        t_syms.push((2, 9, (m - 20) as u32));
                        left -= m;
                    } else if left >= 3 {
                        let m = left.min(18);
                        t_syms.push((1, 4, (m - 3) as u32));
                        left -= m;
                    } else {
                        t_syms.push((0, 0, 0));
                        left -= 1;
                    }
                }
                i += r;
            } else {
                t_syms.push((c_len[i] as u32 + 2, 0, 0));
                i += 1;
            }
        }
        let mut t_used = vec![false; 19];
        for (s, _, _) in &t_syms {
            t_used[*s as usize] = true;
        }
        let t_len = lengths(&t_used);
        let t_single = t_used.iter().position(|u| *u).unwrap_or(0) as u32;
        let t_code = codes(&t_len);
        let c_code = codes(&c_len);
        let p_code = codes(&p_len);

        w.put(block.len() as u32, 16);
        write_pt(&mut w, &t_len, 5, Some(3), t_single);
        if cn == 0 {
            w.put(0, 9);
            w.put(c_single, 9);
        } else {
            w.put(cn as u32, 9);
            for (s, bits, v) in &t_syms {
                w.put(t_code[*s as usize], t_len[*s as usize] as u32);
                w.put(*v, *bits);
            }
        }
        write_pt(&mut w, &p_len, pbit, None, p_single);
        for t in block {
            match t {
                Token::Lit(b) => w.put(c_code[*b as usize], c_len[*b as usize] as u32),
                Token::Copy { len, dist } => {
                    let c = len - 3 + 256;
                    w.put(c_code[c], c_len[c] as u32);
                    let (slot, bits, v) = p_slot(*dist as u32 - 1);
                    w.put(p_code[slot as usize], p_len[slot as usize] as u32);
                    w.put(v, bits);
                }
            }
        }
    }
    w.finish()
}

fn crc16(data: &[u8]) -> u16 {
    let mut crc = 0u16;
    for &b in data {
        crc ^= b as u16;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xA001 } else { crc >> 1 };
        }
    }
    crc
}

const DOS_TIME: u32 = (45 << 25) | (6 << 21) | (15 << 16) | (12 << 11) | (30 << 5);

// ── LZH ───────────────────────────────────────────────────────────────────────────────────────

fn lzh_data(method: &str, data: &[u8]) -> Vec<u8> {
    match method {
        "-lh0-" => data.to_vec(),
        "-lh5-" => encode_lh(data, 8192, 14, 4),
        "-lh6-" => encode_lh(data, 32768, 16, 5),
        "-lh7-" => encode_lh(data, 65536, 17, 5),
        _ => unreachable!(),
    }
}

/// Level 0 headers: DOS paths in the name.
fn lzh_level0(files: &[(String, Vec<u8>)], method: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for (name, data) in files {
        let packed = lzh_data(method, data);
        let dos = name.replace('/', "\\");
        let mut h = Vec::new();
        h.extend_from_slice(method.as_bytes());
        h.extend_from_slice(&(packed.len() as u32).to_le_bytes());
        h.extend_from_slice(&(data.len() as u32).to_le_bytes());
        h.extend_from_slice(&DOS_TIME.to_le_bytes());
        h.push(0x20);
        h.push(0);
        h.push(dos.len() as u8);
        h.extend_from_slice(dos.as_bytes());
        h.extend_from_slice(&crc16(data).to_le_bytes());
        let sum = h.iter().fold(0u8, |a, &b| a.wrapping_add(b));
        out.push(h.len() as u8);
        out.push(sum);
        out.extend(h);
        out.extend(packed);
    }
    out.push(0);
    out
}

/// Level 2 headers: names and folders in extended headers, and folders as entries of their own.
fn lzh_level2(files: &[(String, Vec<u8>)], method: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let entry = |out: &mut Vec<u8>, method: &str, dir: &str, name: &str, data: &[u8], packed: &[u8]| {
        let mut ext = Vec::new();
        if !name.is_empty() {
            let mut e = vec![0x01];
            e.extend_from_slice(name.as_bytes());
            ext.push(e);
        }
        if !dir.is_empty() {
            let mut e = vec![0x02];
            e.extend(dir.bytes().map(|b| if b == b'/' { 0xFF } else { b }));
            e.push(0xFF);
            ext.push(e);
        }
        let ext_total: usize = ext.iter().map(|e| e.len() + 2).sum();
        let total = 26 + ext_total;
        let mut h = Vec::new();
        h.extend_from_slice(&(total as u16).to_le_bytes());
        h.extend_from_slice(method.as_bytes());
        h.extend_from_slice(&(packed.len() as u32).to_le_bytes());
        h.extend_from_slice(&(data.len() as u32).to_le_bytes());
        h.extend_from_slice(&1_700_000_000u32.to_le_bytes());
        h.push(0x20);
        h.push(2);
        h.extend_from_slice(&crc16(data).to_le_bytes());
        h.push(b'U');
        let sizes: Vec<u16> = ext.iter().map(|e| (e.len() + 2) as u16).collect();
        h.extend_from_slice(&sizes.first().copied().unwrap_or(0).to_le_bytes());
        for (i, e) in ext.iter().enumerate() {
            h.extend_from_slice(e);
            h.extend_from_slice(&sizes.get(i + 1).copied().unwrap_or(0).to_le_bytes());
        }
        assert_eq!(h.len(), total);
        out.extend(h);
        out.extend_from_slice(packed);
    };
    entry(&mut out, "-lhd-", "dir", "", &[], &[]);
    entry(&mut out, "-lhd-", "dir/sub", "", &[], &[]);
    for (name, data) in files {
        let (dir, file) = name.rsplit_once('/').unwrap_or(("", name));
        entry(&mut out, method, dir, file, data, &lzh_data(method, data));
    }
    out.push(0);
    out
}

#[test]
fn lzh_lh5_level0() {
    let dir = scratch("legacy-lzh-lh5-0");
    let files = sample();
    let a = dir.join("t.lzh");
    std::fs::write(&a, lzh_level0(&files, "-lh5-")).unwrap();
    check(&a, &files, "lzh");
}

#[test]
fn lzh_lh6_level2_with_folders() {
    let dir = scratch("legacy-lzh-lh6-2");
    let files = sample();
    let a = dir.join("t.lzh");
    std::fs::write(&a, lzh_level2(&files, "-lh6-")).unwrap();
    check(&a, &files, "lzh");
    assert!(listing(&a, None).entries.iter().any(|e| e.is_dir && e.path == "dir/sub"));
}

#[test]
fn lzh_lh7_and_stored() {
    let dir = scratch("legacy-lzh-lh7");
    let files = sample();
    let a = dir.join("t.lzh");
    std::fs::write(&a, lzh_level2(&files, "-lh7-")).unwrap();
    check(&a, &files, "lzh");
    let dir2 = scratch("legacy-lzh-lh0");
    let b = dir2.join("t.lha");
    std::fs::write(&b, lzh_level0(&files, "-lh0-")).unwrap();
    check(&b, &files, "lzh");
}

#[test]
fn lzh_damage_is_caught() {
    let dir = scratch("legacy-lzh-bad");
    let files = sample();
    let mut bytes = lzh_level2(&files, "-lh5-");
    let mid = bytes.len() / 2;
    for b in &mut bytes[mid..mid + 40] {
        *b ^= 0x5A;
    }
    let a = dir.join("bad.lzh");
    std::fs::write(&a, &bytes).unwrap();
    match ops::test(&ctx(), &ops::TestOptions { path: s(&a), ..Default::default() }) {
        Ok(r) => assert!(!r.ok, "damage not found"),
        Err(e) => assert_eq!(e.code(), "corrupt"),
    }
}

// ── ARJ ───────────────────────────────────────────────────────────────────────────────────────

fn encode_arj4(data: &[u8]) -> Vec<u8> {
    let tokens = lz77(data, 15_872, 256);
    let mut w = BitWriter::new();
    let code = |w: &mut BitWriter, value: u32, first: u32, last: u32| {
        let mut width = first;
        let mut plus = 0u32;
        let mut power = 1u32 << first;
        while width < last && value >= plus + power {
            plus += power;
            power <<= 1;
            width += 1;
        }
        for _ in first..width {
            w.put(1, 1);
        }
        if width < last {
            w.put(0, 1);
        }
        w.put(value - plus, width);
    };
    for t in tokens {
        match t {
            Token::Lit(b) => {
                code(&mut w, 0, 0, 7);
                w.put(b as u32, 8);
            }
            Token::Copy { len, dist } => {
                code(&mut w, (len - 2) as u32, 0, 7);
                code(&mut w, (dist - 1) as u32, 9, 13);
            }
        }
    }
    w.finish()
}

fn arj(files: &[(String, Vec<u8>)], method: u8) -> Vec<u8> {
    let header = |out: &mut Vec<u8>, basic: Vec<u8>| {
        out.extend_from_slice(&[0x60, 0xEA]);
        out.extend_from_slice(&(basic.len() as u16).to_le_bytes());
        out.extend_from_slice(&basic);
        out.extend_from_slice(&crc32fast::hash(&basic).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
    };
    let mut out = Vec::new();
    let mut main = vec![30, 11, 1, 0, 0x10, 0, 2, 0];
    main.extend_from_slice(&DOS_TIME.to_le_bytes());
    main.extend_from_slice(&DOS_TIME.to_le_bytes());
    main.extend_from_slice(&[0u8; 14]);
    assert_eq!(main.len(), 30);
    main.extend_from_slice(b"T.ARJ\0\0");
    header(&mut out, main);
    for (name, data) in files {
        let packed = match method {
            0 => data.to_vec(),
            1 => encode_lh(data, 26_624, 17, 5),
            4 => encode_arj4(data),
            _ => unreachable!(),
        };
        let mut h = vec![30, 11, 1, 0, 0x10, method, 0, 0];
        h.extend_from_slice(&DOS_TIME.to_le_bytes());
        h.extend_from_slice(&(packed.len() as u32).to_le_bytes());
        h.extend_from_slice(&(data.len() as u32).to_le_bytes());
        h.extend_from_slice(&crc32fast::hash(data).to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(&0x20u16.to_le_bytes());
        h.extend_from_slice(&[0, 0]);
        assert_eq!(h.len(), 30);
        h.extend_from_slice(name.as_bytes());
        h.extend_from_slice(&[0, 0]);
        header(&mut out, h);
        out.extend(packed);
    }
    out.extend_from_slice(&[0x60, 0xEA, 0, 0]);
    out
}

#[test]
fn arj_stored() {
    let dir = scratch("legacy-arj-0");
    let files = sample();
    let a = dir.join("t.arj");
    std::fs::write(&a, arj(&files, 0)).unwrap();
    check(&a, &files, "arj");
}

#[test]
fn arj_method_1() {
    let dir = scratch("legacy-arj-1");
    let files = sample();
    let a = dir.join("t.arj");
    std::fs::write(&a, arj(&files, 1)).unwrap();
    check(&a, &files, "arj");
}

#[test]
fn arj_method_4() {
    let dir = scratch("legacy-arj-4");
    let files = sample();
    let a = dir.join("t.arj");
    std::fs::write(&a, arj(&files, 4)).unwrap();
    check(&a, &files, "arj");
}

#[test]
fn arj_damage_is_caught() {
    let dir = scratch("legacy-arj-bad");
    let files = sample();
    let mut bytes = arj(&files, 1);
    let mid = bytes.len() / 2;
    bytes[mid] ^= 0xFF;
    let a = dir.join("bad.arj");
    std::fs::write(&a, &bytes).unwrap();
    match ops::test(&ctx(), &ops::TestOptions { path: s(&a), ..Default::default() }) {
        Ok(r) => assert!(!r.ok, "damage not found"),
        Err(e) => assert_eq!(e.code(), "corrupt"),
    }
}

// ── All of them: garbage never panics or hangs ────────────────────────────────────────────────

#[test]
fn mangled_legacy_archives_fail_cleanly() {
    let dir = scratch("legacy-fuzz");
    let files = sample();
    let samples: Vec<(&str, Vec<u8>)> = vec![
        ("a.cpio", cpio_newc(&files, false)),
        ("a.ar", ar_gnu(&[("x.txt".into(), text(3000))])),
        ("a.rpm", rpm(&files)),
        ("a.txt.Z", compress_z(&text(20_000))),
        ("a.lzh", lzh_level2(&files, "-lh5-")),
        ("b.lzh", lzh_level0(&files, "-lh7-")),
        ("a.arj", arj(&files, 1)),
        ("b.arj", arj(&files, 4)),
    ];
    let mut seed = 1u64;
    for (name, good) in samples {
        for round in 0..40 {
            let mut bytes = good.clone();
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let flips = 1 + (seed >> 60) as usize;
            for k in 0..flips {
                let at = ((seed >> (k * 7 % 40)) as usize) % bytes.len();
                bytes[at] ^= (seed >> 33) as u8 | 1;
            }
            if round % 5 == 0 {
                bytes.truncate(bytes.len() * (round % 7 + 1) / 8);
            }
            let p = dir.join(format!("{round}-{name}"));
            std::fs::write(&p, &bytes).unwrap();
            let opts = serde_json::json!({ "path": s(&p), "dest": s(&dir.join(format!("out-{round}-{name}"))) }).to_string();
            for op in ["list", "test", "extract"] {
                let r = zipmaster_core::dispatch_envelope(&ctx(), op, &opts);
                assert!(r.starts_with('{'), "{op} on {round}-{name}: {r}");
            }
        }
    }
}
