//! Journals and snapshots on volumes built in code: an NTFS volume with a $LogFile (restart pages, log record pages
//! with fixups, a record spanning two pages), a change journal ($UsnJrnl:$J with a sparse start, USN records V2 / V3
//! / V4) and two volume shadow copies (normal, overlay and forwarder block descriptors); ext4 volumes with jbd2
//! journals in inode 8 for every tag format (plain, 64-bit, CSUM_V2, CSUM_V3), an escaped block, a revoke block, an
//! uncommitted transaction, and an external journal device; HFS+ journals in both byte orders (one wrapping around the
//! circular buffer); FAT (no journal). The same volumes make the disk image of the web test (test/fixtures).
use super::tests::{attr_nr, attr_res, attr_resident, ext, fat12, file_name, inode, ntfs_more, put16, put32, put64, record, CS, REC};
use super::*;
use crate::util::{no_progress, unb64};
use serde_json::json;

fn u16s(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}
fn names(v: &Value) -> Vec<String> {
    v["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect()
}
fn read_view(img: &[u8], args: Value) -> Vec<u8> {
    let r = read(&img.to_vec(), &args).unwrap();
    unb64(r["data"].as_str().unwrap()).unwrap()
}
fn journal_of(img: &[u8], args: Value) -> Value {
    journal(&img.to_vec(), &args, &mut no_progress()).unwrap()
}

// ───────── NTFS: $LogFile

const LOG_AT: usize = 82; // cluster of $LogFile (8 clusters)
const J_AT: usize = 92; // cluster of the allocated part of $J (2 clusters, after 2 sparse ones)

/// Update sequence: the last two bytes of every 512-byte sector go to the array at `usa`, replaced by `usn`.
fn protect(page: &mut [u8], usa: usize, usn: u16) {
    let sectors = page.len() / 512;
    put16(page, 4, usa as u16);
    put16(page, 6, sectors as u16 + 1);
    put16(page, usa, usn);
    for k in 1..=sectors {
        let end = k * 512 - 2;
        let (a, b) = (page[end], page[end + 1]);
        page[usa + 2 * k] = a;
        page[usa + 2 * k + 1] = b;
        put16(page, end, usn);
    }
}

fn restart_page(lsn: u64) -> Vec<u8> {
    let mut p = vec![0u8; 4096];
    p[0..4].copy_from_slice(b"RSTR");
    put32(&mut p, 16, 4096);
    put32(&mut p, 20, 4096);
    put16(&mut p, 24, 0x30);
    put16(&mut p, 26, 1);
    put16(&mut p, 28, 1);
    let a = 0x30;
    put64(&mut p, a, lsn);
    put16(&mut p, a + 8, 1);
    put16(&mut p, a + 10, 0xFFFF);
    put32(&mut p, a + 16, 44);
    put16(&mut p, a + 20, 0xD0);
    put16(&mut p, a + 22, 0x40);
    put64(&mut p, a + 24, 8 * 4096);
    put16(&mut p, a + 36, 0x30);
    put16(&mut p, a + 38, 0x40);
    put32(&mut p, a + 40, 1);
    let c = a + 0x40;
    put64(&mut p, c, 0x1000);
    put64(&mut p, c + 8, 0x1000);
    put16(&mut p, c + 16, 0xFFFF);
    put16(&mut p, c + 18, 0xFFFF);
    put16(&mut p, c + 20, 1);
    put32(&mut p, c + 28, 8);
    p[c + 32..c + 40].copy_from_slice(&u16s("NTFS"));
    protect(&mut p, 0x1E, 3);
    p
}

#[allow(clippy::too_many_arguments)]
fn log_record(lsn: u64, prev: u64, txn: u32, redo: u16, undo: u16, vcn: u64, cbo: u16, redo_data: &[u8], undo_data: &[u8]) -> Vec<u8> {
    let ro = 40;
    let uo = ro + redo_data.len().div_ceil(8) * 8;
    let clen = uo + undo_data.len().div_ceil(8) * 8;
    let mut r = vec![0u8; 48 + clen];
    put64(&mut r, 0, lsn);
    put64(&mut r, 8, prev);
    put64(&mut r, 16, prev);
    put32(&mut r, 24, clen as u32);
    put32(&mut r, 32, 1);
    put32(&mut r, 36, txn);
    let c = 48;
    put16(&mut r, c, redo);
    put16(&mut r, c + 2, undo);
    put16(&mut r, c + 4, ro as u16);
    put16(&mut r, c + 6, redo_data.len() as u16);
    put16(&mut r, c + 8, uo as u16);
    put16(&mut r, c + 10, undo_data.len() as u16);
    put16(&mut r, c + 12, 0x18);
    put16(&mut r, c + 14, 1);
    put16(&mut r, c + 16, 0x98);
    put16(&mut r, c + 18, 0x18);
    put16(&mut r, c + 20, cbo);
    put64(&mut r, c + 24, vcn);
    put64(&mut r, c + 32, 4 + vcn);
    r[c + ro..c + ro + redo_data.len()].copy_from_slice(redo_data);
    r[c + uo..c + uo + undo_data.len()].copy_from_slice(undo_data);
    r
}

fn spanning_data() -> Vec<u8> {
    (0..4000).map(|i| (i % 251) as u8).collect()
}

/// $LogFile (8 pages of 4 KiB): two restart pages, two empty buffer pages, two log record pages.
fn logfile_bytes() -> Vec<u8> {
    let mut f = vec![0u8; 8 * 4096];
    f[..4096].copy_from_slice(&restart_page(0x2000));
    f[4096..8192].copy_from_slice(&restart_page(0x1F00));
    let a = log_record(0x1000, 0, 1, 7, 7, 3, 0, b"hello ntfs", b"hello OLD!");
    let mut attr = vec![0u8; 32];
    put32(&mut attr, 0, 0x80);
    put32(&mut attr, 4, 32);
    let b = log_record(0x1010, 0x1000, 1, 5, 6, 3, 2, &attr, &[]);
    let c = log_record(0x1020, 0x1010, 2, 8, 0, 0x20, 0, &spanning_data(), &[]);
    let d = log_record(0x2000, 0x1020, 2, 27, 0, 0, 0, &[], &[]);
    let mut p4 = vec![0u8; 4096];
    p4[0..4].copy_from_slice(b"RCRD");
    put64(&mut p4, 8, 0x1020);
    let mut at = 0x40;
    for r in [&a, &b] {
        p4[at..at + r.len()].copy_from_slice(r);
        at = (at + r.len()).div_ceil(8) * 8;
    }
    let first = 4096 - at;
    p4[at..].copy_from_slice(&c[..first]);
    put16(&mut p4, 24, at as u16);
    let mut p5 = vec![0u8; 4096];
    p5[0..4].copy_from_slice(b"RCRD");
    put64(&mut p5, 8, 0x2000);
    let rest = c.len() - first;
    p5[0x40..0x40 + rest].copy_from_slice(&c[first..]);
    let at = (0x40 + rest).div_ceil(8) * 8;
    p5[at..at + d.len()].copy_from_slice(&d);
    protect(&mut p4, 0x28, 9);
    protect(&mut p5, 0x28, 10);
    f[4 * 4096..5 * 4096].copy_from_slice(&p4);
    f[5 * 4096..6 * 4096].copy_from_slice(&p5);
    f
}

// ───────── NTFS: the change journal

fn usn_v2(usn: u64, file: u64, parent: u64, reason: u32, name: &str) -> Vec<u8> {
    let n = u16s(name);
    let len = (60 + n.len()).div_ceil(8) * 8;
    let mut r = vec![0u8; len];
    put32(&mut r, 0, len as u32);
    put16(&mut r, 4, 2);
    put64(&mut r, 8, file);
    put64(&mut r, 16, parent);
    put64(&mut r, 24, usn);
    put64(&mut r, 32, 133_500_000_000_000_000);
    put32(&mut r, 40, reason);
    put32(&mut r, 52, 0x20);
    put16(&mut r, 56, n.len() as u16);
    put16(&mut r, 58, 60);
    r[60..60 + n.len()].copy_from_slice(&n);
    r
}

fn usn_v3(usn: u64, file: u64, parent: u64, reason: u32, name: &str) -> Vec<u8> {
    let n = u16s(name);
    let len = (76 + n.len()).div_ceil(8) * 8;
    let mut r = vec![0u8; len];
    put32(&mut r, 0, len as u32);
    put16(&mut r, 4, 3);
    put64(&mut r, 8, file);
    put64(&mut r, 24, parent);
    put64(&mut r, 40, usn);
    put64(&mut r, 48, 133_600_000_000_000_000);
    put32(&mut r, 56, reason);
    put32(&mut r, 68, 0x20);
    put16(&mut r, 72, n.len() as u16);
    put16(&mut r, 74, 76);
    r[76..76 + n.len()].copy_from_slice(&n);
    r
}

fn usn_v4(usn: u64, file: u64, reason: u32) -> Vec<u8> {
    let mut r = vec![0u8; 80];
    put32(&mut r, 0, 80);
    put16(&mut r, 4, 4);
    put64(&mut r, 8, file);
    put64(&mut r, 24, 0xABCD);
    put64(&mut r, 40, usn);
    put32(&mut r, 48, reason);
    put16(&mut r, 60, 1);
    put16(&mut r, 62, 16);
    put64(&mut r, 64, 0);
    put64(&mut r, 72, 4096);
    r
}

/// $J: 2 sparse clusters, then clusters 92-93 (stream positions 8192-16383) with four records.
fn usn_bytes() -> Vec<u8> {
    let mut d = vec![0u8; 2 * CS];
    let a = usn_v2(8192, 12 | 1 << 48, 5 | 5 << 48, 0x100, "small.txt");
    let b = usn_v2(8192 + a.len() as u64, 12 | 1 << 48, 5 | 5 << 48, 0x8000_0002, "small.txt");
    let c = usn_v3(8192 + (a.len() + b.len()) as u64, 13 | 1 << 48, 5 | 5 << 48, 0x2000, "renamed.txt");
    let mut at = 0;
    for r in [&a, &b, &c] {
        d[at..at + r.len()].copy_from_slice(r);
        at += r.len();
    }
    let v4 = usn_v4(12288, 13 | 1 << 48, 0x1);
    d[CS..CS + v4.len()].copy_from_slice(&v4);
    d
}

// ───────── NTFS: volume shadow copies

const VSS_ID: [u8; 16] = super::vss::VSS_ID;
const MFT_BLOCK: usize = 0x4000; // the 16 KiB block holding MFT records 0-15

fn vss_block(kind: u32, cur: u64, next: u64) -> Vec<u8> {
    let mut b = vec![0u8; 0x4000];
    b[..16].copy_from_slice(&VSS_ID);
    put32(&mut b, 16, 1);
    put32(&mut b, 20, kind);
    put64(&mut b, 32, cur);
    put64(&mut b, 40, next);
    b
}

fn descriptors(at: u64, list: &[(u64, u64, u64, u32, u32)]) -> Vec<u8> {
    let mut b = vss_block(3, at, 0);
    for (i, &(orig, rel, off, flags, bitmap)) in list.iter().enumerate() {
        let o = 128 + i * 32;
        put64(&mut b, o, orig);
        put64(&mut b, o + 8, rel);
        put64(&mut b, o + 16, off);
        put32(&mut b, o + 24, flags);
        put32(&mut b, o + 28, bitmap);
    }
    b
}

fn store_header(at: u64, n: u8, machine: &str) -> Vec<u8> {
    let mut b = vss_block(4, at, 0);
    b[128 + 16..128 + 32].fill(0xB0 + n);
    b[128 + 32..128 + 48].fill(0xC0);
    put32(&mut b, 128 + 56, 0x0042_000D);
    let m = u16s(machine);
    put16(&mut b, 128 + 64, m.len() as u16);
    b[128 + 66..128 + 66 + m.len()].copy_from_slice(&m);
    put16(&mut b, 128 + 66 + m.len(), m.len() as u16);
    b[128 + 68 + m.len()..128 + 68 + 2 * m.len()].copy_from_slice(&m);
    b
}

fn small_record(text: &[u8; 10]) -> Vec<u8> {
    record(12, 1, &[attr_resident(0x30, &file_name(5, "small.txt", 10)), attr_resident(0x80, text)])
}

fn mft_block_with(img: &[u8], text: &[u8; 10]) -> Vec<u8> {
    let mut b = img[MFT_BLOCK..MFT_BLOCK + 0x4000].to_vec();
    let at = 4 * CS + 12 * REC - MFT_BLOCK;
    b[at..at + REC].copy_from_slice(&small_record(text));
    b
}

/// Two shadow copies. Store 0 (older): the MFT block with "hello OLD!", an overlay of sectors 16-23 of the block at
/// 0x1c000 (cluster 30) with 0x99, a forwarder of block 0x18000 to block 0x14000 of the next store. Store 1 (newer):
/// the MFT block with "hello MID!" and block 0x14000 with cluster 20 filled with 0x01.
fn add_shadow_copies(img: &mut [u8]) {
    let c = |n: usize| (n * CS) as u64;
    let mut h = vec![0u8; 512];
    h[..16].copy_from_slice(&VSS_ID);
    put32(&mut h, 16, 1);
    put32(&mut h, 20, 1);
    put64(&mut h, 48, c(96));
    put64(&mut h, 56, 64 << 20);
    h[64..80].fill(0x11);
    h[80..96].fill(0x22);
    img[0x1e00..0x2000].copy_from_slice(&h);
    let mut cat = vss_block(2, c(96), 0);
    let stores = [(0xA0u8, 133_400_000_000_000_000u64, c(100), c(104)), (0xA1, 133_450_000_000_000_000, c(116), c(120))];
    // newest first in the catalog: the reader sorts by creation time
    for (i, &(id, created, list, header)) in stores.iter().rev().enumerate() {
        let o = 128 + i * 256;
        put64(&mut cat, o, 2);
        put64(&mut cat, o + 8, c(160));
        cat[o + 16..o + 32].fill(id);
        put64(&mut cat, o + 48, created);
        put64(&mut cat, o + 128, 3);
        put64(&mut cat, o + 128 + 8, list);
        cat[o + 128 + 16..o + 128 + 32].fill(id);
        put64(&mut cat, o + 128 + 32, header);
        if id == 0xA1 {
            put64(&mut cat, o + 128 + 40, c(140));
            put64(&mut cat, o + 128 + 48, c(132));
            put64(&mut cat, o + 128 + 72, c(136));
        }
    }
    img[96 * CS..100 * CS].copy_from_slice(&cat);
    img[100 * CS..104 * CS].copy_from_slice(&descriptors(c(100), &[(MFT_BLOCK as u64, 0, c(108), 0, 0), (0x1c000, 0, c(112), 2, 0x00FF_0000), (0x18000, 0x14000, 0, 1, 0)]));
    img[104 * CS..108 * CS].copy_from_slice(&store_header(c(104), 0, "pc1.test"));
    let old = mft_block_with(img, b"hello OLD!");
    img[108 * CS..112 * CS].copy_from_slice(&old);
    img[112 * CS + 8192..112 * CS + 12288].fill(0x99);
    img[116 * CS..120 * CS].copy_from_slice(&descriptors(c(116), &[(MFT_BLOCK as u64, 0, c(124), 0, 0), (0x14000, 0x8000, c(128), 0, 0), (0x24000, 0, c(144), 2, 0xFF)]));
    img[144 * CS..145 * CS].fill(0x77);
    // Store 1's bitmaps: blocks 2, 7 and 10 free in the current one, 2 and 7 in the previous one. Block 7 (cluster 30)
    // then reads as zeros in snapshot 1; block 2 (MFT records 16-31) is in its reverse list (a descriptor's relative
    // offset) and block 10 (frag.bin's data) is not free in the previous bitmap, so both read as they are now.
    let mut cur = vss_block(6, c(132), 0);
    cur[128] = 0x84;
    cur[129] = 0x04;
    img[132 * CS..136 * CS].copy_from_slice(&cur);
    let mut prev = vss_block(6, c(136), 0);
    prev[128] = 0x84;
    img[136 * CS..140 * CS].copy_from_slice(&prev);
    let mut ranges = vss_block(5, c(140), 0);
    put64(&mut ranges, 128, 0x14000);
    put64(&mut ranges, 128 + 16, 0x4000);
    img[140 * CS..144 * CS].copy_from_slice(&ranges);
    img[120 * CS..124 * CS].copy_from_slice(&store_header(c(120), 1, "pc2.test"));
    let mid = mft_block_with(img, b"hello MID!");
    img[124 * CS..128 * CS].copy_from_slice(&mid);
    let mut blk = img[0x14000..0x18000].to_vec();
    blk[..CS].fill(0x01);
    img[128 * CS..132 * CS].copy_from_slice(&blk);
}

/// `ntfs_more()` grown to 160 clusters with $LogFile (record 2), $Extend (26), $UsnJrnl (27) and two shadow copies.
pub(super) fn ntfs_journaled() -> Vec<u8> {
    let mut img = ntfs_more();
    img.resize(160 * CS, 0);
    put64(&mut img, 40, 160 * 8);
    let mft = 4 * CS;
    let put = |img: &mut Vec<u8>, n: usize, rec: Vec<u8>| img[mft + n * REC..mft + (n + 1) * REC].copy_from_slice(&rec);
    let log = (8 * CS) as u64;
    put(&mut img, 2, record(2, 1, &[attr_resident(0x30, &file_name(5, "$LogFile", log)), attr_nr(0x80, "", 0, (0, 7), &[0x11, 8, LOG_AT as u8, 0], log, log)]));
    img[LOG_AT * CS..(LOG_AT + 8) * CS].copy_from_slice(&logfile_bytes());
    put(&mut img, 26, record(26, 3, &[attr_resident(0x30, &file_name(5, "$Extend", 0))]));
    let mut max = vec![0u8; 32];
    put64(&mut max, 0, 32 << 20);
    put64(&mut max, 8, 4 << 20);
    put64(&mut max, 16, 0x01D9_0000_1234_5678);
    let jsize = (4 * CS) as u64;
    put(&mut img, 27, record(27, 1, &[attr_resident(0x30, &file_name(26, "$UsnJrnl", 0)), attr_res(0x80, "$Max", 0, &max), attr_nr(0x80, "$J", 0, (0, 3), &[0x01, 2, 0x11, 2, J_AT as u8, 0], jsize, jsize)]));
    img[J_AT * CS..(J_AT + 2) * CS].copy_from_slice(&usn_bytes());
    add_shadow_copies(&mut img);
    img
}

#[test]
fn ntfs_logfile_records() {
    let img = ntfs_journaled();
    let r = journal_of(&img, json!({}));
    assert_eq!((r["fs"].as_str(), r["kind"].as_str()), (Some("ntfs"), Some("logfile")));
    assert_eq!(r["kinds"], json!(["logfile", "usn"]));
    assert_eq!(r["total"], 4);
    let rows = r["rows"].as_array().unwrap();
    let lsns: Vec<u64> = rows.iter().map(|x| x["lsn"].as_u64().unwrap()).collect();
    assert_eq!(lsns, [0x1000, 0x1010, 0x1020, 0x2000]);
    assert_eq!((rows[0]["redo"].as_str(), rows[0]["undo"].as_str(), rows[0]["record"].as_u64()), (Some("UpdateResidentValue"), Some("UpdateResidentValue"), Some(12)));
    assert_eq!(rows[0]["data"], "68 65 6C 6C 6F 20 6E 74 66 73");
    assert_eq!(rows[0]["at"], (LOG_AT * CS + 4 * 4096 + 0x40) as u64);
    assert_eq!((rows[1]["redo"].as_str(), rows[1]["undo"].as_str(), rows[1]["record"].as_u64(), rows[1]["attr"].as_str()), (Some("CreateAttribute"), Some("DeleteAttribute"), Some(13), Some("$DATA")));
    // The record that spans two pages comes back whole (its data crosses sector ends: fixups undone).
    assert_eq!((rows[2]["redo"].as_str(), rows[2]["redoLength"].as_u64(), rows[2]["record"].is_null(), rows[2]["txn"].as_u64()), (Some("UpdateNonresidentValue"), Some(4000), true, Some(2)));
    assert_eq!(rows[2]["length"], 48 + 40 + 4000);
    assert_eq!(rows[3]["redo"], "ForgetTransaction");
    assert_eq!(rows[3]["prevLsn"], 0x1020);
    let s = &r["summary"];
    assert!(s[0][1].as_str().unwrap().contains("current LSN 8192") && s[0][1].as_str().unwrap().contains("NTFS"), "{s}");
    assert!(s.as_array().unwrap().iter().any(|x| x[0] == "Log page size" && x[1] == "4096"));
    // Paging and the filter.
    let p = journal_of(&img, json!({ "kind": "logfile", "start": 2, "count": 2 }));
    assert_eq!((p["start"].as_u64(), p["rows"].as_array().unwrap().len()), (Some(2), 2));
    let f = journal_of(&img, json!({ "kind": "logfile", "filter": "createattr" }));
    assert_eq!(f["total"], 1);
    // The spanning record's data, checked through the parser directly.
    let lf = ntfslog::logfile(&Vol { src: &img.clone(), base: 0 }, &mut no_progress()).unwrap().unwrap();
    assert_eq!(lf.records[2].redo_data, spanning_data());
    assert_eq!(lf.restarts.len(), 2);
}

#[test]
fn ntfs_usn_journal() {
    let img = ntfs_journaled();
    let r = journal_of(&img, json!({ "kind": "usn" }));
    assert_eq!(r["total"], 4);
    let rows = r["rows"].as_array().unwrap();
    assert_eq!(rows[0]["usn"], 8192);
    assert_eq!((rows[0]["name"].as_str(), rows[0]["file"].as_str(), rows[0]["parent"].as_str()), (Some("small.txt"), Some("12-1"), Some("5-5")));
    assert_eq!(rows[0]["reason"], json!(["FILE_CREATE"]));
    assert_eq!(rows[0]["time"], "2024-01-17 21:20:00");
    assert_eq!(rows[0]["version"], "2.0");
    assert_eq!(rows[0]["at"], (J_AT * CS) as u64);
    assert_eq!(rows[1]["reason"], json!(["DATA_EXTEND", "CLOSE"]));
    assert_eq!((rows[2]["version"].as_str(), rows[2]["name"].as_str(), rows[2]["file"].as_str()), (Some("3.0"), Some("renamed.txt"), Some("13-1")));
    assert_eq!(rows[2]["reason"], json!(["RENAME_NEW_NAME"]));
    assert_eq!((rows[3]["version"].as_str(), rows[3]["usn"].as_u64(), rows[3]["file"].as_str()), (Some("4.0"), Some(12288), Some("13-1")));
    assert_eq!(rows[3]["extents"], json!([[0, 4096]]));
    assert_eq!(rows[3]["parent"], "43981-0");
    let s = &r["summary"];
    assert!(s.as_array().unwrap().iter().any(|x| x[0] == "Maximum size" && x[1] == "33554432"));
    assert!(s.as_array().unwrap().iter().any(|x| x[0] == "$J allocated" && x[1] == "8192"));
    assert_eq!(journal_of(&img, json!({ "kind": "usn", "filter": "renamed" }))["total"], 1);
    assert_eq!(journal_of(&img, json!({ "kind": "usn", "filter": "close" }))["total"], 1);
    // Without $UsnJrnl: a note, not an error.
    let plain = journal_of(&ntfs_more(), json!({ "kind": "usn" }));
    assert_eq!((plain["note"].as_str(), plain["total"].as_u64()), (Some("noUsn"), Some(0)));
    assert!(journal(&img.to_vec(), &json!({ "kind": "jbd2" }), &mut no_progress()).is_err());
    assert_eq!(journal_of(&ntfs_more(), json!({}))["note"], "noLogFile");
}

#[test]
fn ntfs_shadow_copies() {
    let img = ntfs_journaled();
    let src = img.clone();
    let s = snapshots(&src, &json!({})).unwrap();
    assert_eq!((s["present"].as_bool(), s["fs"].as_str()), (Some(true), Some("ntfs")));
    let snaps = s["snapshots"].as_array().unwrap();
    assert_eq!(snaps.len(), 2);
    assert_eq!((snaps[0]["created"].as_str(), snaps[1]["created"].as_str()), (Some("2023-09-24 03:33:20"), Some("2023-11-21 00:26:40")));
    assert_eq!(snaps[0]["storeId"], "a0a0a0a0-a0a0-a0a0-a0a0-a0a0a0a0a0a0");
    assert_eq!(snaps[0]["shadowId"], "b0b0b0b0-b0b0-b0b0-b0b0-b0b0b0b0b0b0");
    assert_eq!((snaps[0]["machine"].as_str(), snaps[1]["machine"].as_str()), (Some("pc1.test"), Some("pc2.test")));
    assert_eq!((snaps[0]["blocks"].as_u64(), snaps[0]["overlays"].as_u64(), snaps[0]["forwarders"].as_u64()), (Some(1), Some(1), Some(1)));
    assert_eq!((snaps[1]["blocks"].as_u64(), snaps[1]["overlays"].as_u64()), (Some(2), Some(1)));
    assert_eq!((snaps[1]["bitmap"].as_bool(), snaps[1]["previousBitmap"].as_bool(), snaps[1]["ranges"].as_u64(), snaps[1]["freeBlocks"].as_u64()), (Some(true), Some(true), Some(1), Some(3)));
    assert_eq!((snaps[0]["bitmap"].as_bool(), snaps[0]["freeBlocks"].is_null()), (Some(false), true));
    assert_eq!(snaps[0]["volumeSize"], 160 * CS);
    // The current volume, then each snapshot.
    assert_eq!(read_view(&img, json!({ "id": "12" })), b"hello ntfs");
    assert_eq!(read_view(&img, json!({ "id": "12", "snapshot": 1 })), b"hello MID!");
    assert_eq!(read_view(&img, json!({ "id": "12", "snapshot": 0 })), b"hello OLD!");
    // big.bin: clusters 20-21, sparse, cluster 30 (2048 bytes of it).
    let now = read_view(&img, json!({ "id": "13" }));
    let older = read_view(&img, json!({ "id": "13", "snapshot": 0 }));
    let newer = read_view(&img, json!({ "id": "13", "snapshot": 1 }));
    assert!(now[..4096].iter().all(|&b| b == 0xAB) && now[12288..].iter().all(|&b| b == 0xCD));
    // In the newest snapshot cluster 30 was free (its store bitmaps): zeros, not the current 0xCD.
    assert!(newer[..4096].iter().all(|&b| b == 0x01) && newer[4096..8192].iter().all(|&b| b == 0xAB) && newer[12288..].iter().all(|&b| b == 0));
    // The older snapshot: block 0x14000 from the newer store, cluster 30 from its overlay sectors.
    assert!(older[..4096].iter().all(|&b| b == 0x01) && older[12288..].iter().all(|&b| b == 0x99));
    // The forwarder: block 0x18000 of the older snapshot is block 0x14000 of the newer store.
    let v = vss::view(&src, 0, 0).unwrap();
    let mut b = [0u8; 4];
    v.read(0x18000, &mut b).unwrap();
    assert_eq!(b, [1; 4]);
    v.read(0x1c000 + 8192 - 2, &mut b).unwrap();
    assert_eq!(b, [0, 0, 0x99, 0x99], "overlay starts at sector 16");
    // Overlays count only in the snapshot's own store: store 1's overlay of block 0x24000 shows in snapshot 1 only.
    let newest = vss::view(&src, 0, 1).unwrap();
    newest.read(0x24000 + 4090, &mut b).unwrap();
    assert_eq!(b, [0x77, 0x77, 0x77, 0x77]);
    newest.read(0x24000 + 4096 - 2, &mut b).unwrap();
    assert_eq!(b, [0x77, 0x77, 0, 0], "sectors 0-7 only");
    v.read(0x24000, &mut b).unwrap();
    assert_eq!(b, [0; 4]);
    // The bitmaps: the reverse list and the previous bitmap keep blocks 2 and 10 as they are now.
    assert_eq!(read_view(&img, json!({ "id": "16", "snapshot": 1 })), read_view(&img, json!({ "id": "16" })), "frag.bin: record 16 and its data");
    assert_eq!(read_view(&img, json!({ "id": "13", "snapshot": 1 })).len(), 14336);
    let mut z = [9u8; 8];
    newest.read(0x1c000 - 4, &mut z).unwrap();
    assert_eq!(z, [0; 8], "block 7 reads as zeros from its first byte");
    // The older snapshot does not use store 1's bitmaps (libvshadow: only the newest, active store's).
    v.read(0x1c000 + 4096, &mut z).unwrap();
    assert_eq!(z, [0; 8]);
    assert!(older[12288..].iter().all(|&b| b == 0x99));
    // Listing a snapshot and opening it.
    let root = list(&src, &json!({ "snapshot": 0 })).unwrap();
    assert_eq!(root["view"], "snapshot");
    assert!(names(&root).contains(&"small.txt".to_string()));
    assert!(list(&src, &json!({})).unwrap()["view"].is_null());
    let o = snapshot_open(&src, &json!({ "snapshot": 1 })).unwrap();
    assert_eq!((o["snapshot"]["index"].as_u64(), o["info"]["fs"].as_str(), o["list"]["view"].as_str()), (Some(1), Some("ntfs"), Some("snapshot")));
    assert!(snapshot_open(&src, &json!({ "snapshot": 5 })).is_err());
    assert!(read(&src, &json!({ "id": "12", "snapshot": 9 })).is_err());
    // A volume without VSS, a non-NTFS volume.
    let none = snapshots(&ntfs_more(), &json!({})).unwrap();
    assert_eq!((none["present"].as_bool(), none["note"].as_str()), (Some(false), Some("noShadowCopies")));
    assert_eq!(snapshots(&fat12(), &json!({})).unwrap()["note"], "ntfsOnly");
}

// ───────── ext4: jbd2

const JB: usize = 64; // the journal in inode 8: fs blocks 64-127 (journal blocks 0-63)
const KB: usize = 1024;

fn bput16(b: &mut [u8], o: usize, v: u16) {
    b[o..o + 2].copy_from_slice(&v.to_be_bytes());
}
fn bput32(b: &mut [u8], o: usize, v: u32) {
    b[o..o + 4].copy_from_slice(&v.to_be_bytes());
}
fn bput64(b: &mut [u8], o: usize, v: u64) {
    b[o..o + 8].copy_from_slice(&v.to_be_bytes());
}

fn jheader(kind: u32, seq: u32) -> Vec<u8> {
    let mut b = vec![0u8; KB];
    bput32(&mut b, 0, jbd2::MAGIC);
    bput32(&mut b, 4, kind);
    bput32(&mut b, 8, seq);
    b
}

/// A descriptor block with tags (fs block, flags) in the format `incompat` asks for; the first tag carries the UUID.
fn descriptor(incompat: u32, seq: u32, tags: &[(u64, u32)]) -> Vec<u8> {
    let mut b = jheader(1, seq);
    let (csum3, is64) = (incompat & 0x10 != 0, incompat & 0x2 != 0);
    let size = if csum3 { 16 } else { 12 + if incompat & 0x8 != 0 { 2 } else { 0 } - if is64 { 0 } else { 4 } };
    let mut pos = 12;
    for (i, &(blk, flags)) in tags.iter().enumerate() {
        let f = flags | if i > 0 { 2 } else { 0 } | if i + 1 == tags.len() { 8 } else { 0 };
        bput32(&mut b, pos, blk as u32);
        if csum3 {
            bput32(&mut b, pos + 4, f);
        } else {
            bput16(&mut b, pos + 4, 0xC5C5);
            bput16(&mut b, pos + 6, f as u16);
        }
        if is64 {
            bput32(&mut b, pos + 8, (blk >> 32) as u32);
        }
        pos += size;
        if f & 2 == 0 {
            b[pos..pos + 16].fill(0x33);
            pos += 16;
        }
    }
    b
}

fn commit(seq: u32, secs: u64) -> Vec<u8> {
    let mut b = jheader(2, seq);
    bput64(&mut b, 48, secs);
    bput32(&mut b, 56, 5);
    b
}

fn revoke(incompat: u32, seq: u32, list: &[u64]) -> Vec<u8> {
    let mut b = jheader(5, seq);
    let size = if incompat & 0x2 != 0 { 8 } else { 4 };
    bput32(&mut b, 12, (16 + list.len() * size) as u32);
    for (i, &x) in list.iter().enumerate() {
        if size == 8 { bput64(&mut b, 16 + i * 8, x) } else { bput32(&mut b, 16 + i * 4, x as u32) }
    }
    b
}

/// Block 6 of the inode table (inodes 9-16) with inode 12's size changed, inode 14 alive (or as now: deleted).
fn inode_block(main: &[u8], size12: u32, alive14: bool) -> Vec<u8> {
    let mut b = main[6 * KB..7 * KB].to_vec();
    put32(&mut b, 3 * 128 + 4, size12);
    if alive14 {
        put32(&mut b, 5 * 128 + 20, 0);
        put16(&mut b, 5 * 128 + 26, 1);
    }
    b
}

/// The journal blocks (journal block, bytes): the superblock at `sb_block`, then from `first`: transaction 10 (inode
/// table block 6 with plain.txt at 700 bytes and old.txt alive, root directory block 9), transaction 11 (block 6 at
/// 1000 bytes, block 20 escaped, block 9 revoked), transaction 12 without a commit block (block 6 at 1200 bytes).
fn journal_content(main: &[u8], incompat: u32, sb_block: u64, first: u64, maxlen: u32) -> Vec<(u64, Vec<u8>)> {
    let mut sb = jheader(4, 0);
    bput32(&mut sb, 12, KB as u32);
    bput32(&mut sb, 16, maxlen);
    bput32(&mut sb, 20, first as u32);
    bput32(&mut sb, 24, 13);
    bput32(&mut sb, 40, incompat | 1);
    sb[48..64].fill(0x33);
    bput32(&mut sb, 64, 1);
    let mut escaped = vec![0u8; KB];
    escaped[4..12].copy_from_slice(b"escaped!");
    let f = first;
    vec![
        (sb_block, sb),
        (f, descriptor(incompat, 10, &[(6, 0), (9, 0)])),
        (f + 1, inode_block(main, 700, true)),
        (f + 2, main[9 * KB..10 * KB].to_vec()),
        (f + 3, commit(10, 1_690_000_000)),
        (f + 4, descriptor(incompat, 11, &[(6, 0), (20, 1)])),
        (f + 5, inode_block(main, 1000, true)),
        (f + 6, escaped),
        (f + 7, revoke(incompat, 11, &[9])),
        (f + 8, commit(11, 1_695_000_000)),
        (f + 9, descriptor(incompat, 12, &[(6, 0)])),
        (f + 10, inode_block(main, 1200, false)),
    ]
}

/// `ext(true)` grown to 128 blocks with a journal in inode 8 (blocks 64-127).
pub(super) fn ext_journaled(incompat: u32) -> Vec<u8> {
    let mut img = ext(true);
    img.resize(128 * KB, 0);
    put32(&mut img, 1024 + 4, 128);
    put32(&mut img, 1024 + 92, 0x4);
    put32(&mut img, 1024 + 0xE0, 8);
    put32(&mut img, 2 * KB, 3);
    put32(&mut img, 2 * KB + 4, 4);
    let mut ex = vec![0u8; 24];
    put16(&mut ex, 0, 0xF30A);
    put16(&mut ex, 2, 1);
    put16(&mut ex, 4, 4);
    put16(&mut ex, 16, 64);
    put32(&mut ex, 20, JB as u32);
    inode(&mut img, 8, 0x8180, 64 * KB as u32, 1, 0x80000, &ex);
    let main = img.clone();
    for (k, b) in journal_content(&main, incompat, 0, 1, 64) {
        let at = (JB + k as usize) * KB;
        img[at..at + KB].copy_from_slice(&b);
    }
    img
}

#[test]
fn ext_jbd2_transactions() {
    for (incompat, tag) in [(0, 8), (0x2, 12), (0x8, 10), (0xA, 14), (0x10, 16), (0x12, 16)] {
        let img = ext_journaled(incompat);
        let r = journal_of(&img, json!({}));
        assert_eq!((r["kind"].as_str(), r["kinds"].clone()), (Some("jbd2"), json!(["jbd2"])), "{incompat:#x}");
        let s = r["summary"].as_array().unwrap();
        let get = |k: &str| s.iter().find(|x| x[0] == k).map(|x| x[1].as_str().unwrap().to_string()).unwrap_or_default();
        assert_eq!((get("Location"), get("Tag size"), get("Length (blocks)"), get("First transaction sequence")), ("inode 8".into(), tag.to_string(), "64".into(), "13".into()), "{incompat:#x}");
        assert!(get("Features").contains("REVOKE"));
        assert_eq!(get("UUID"), "33333333-3333-3333-3333-333333333333");
        assert_eq!(r["total"], 3);
        let rows = r["rows"].as_array().unwrap();
        let seqs: Vec<u64> = rows.iter().map(|x| x["seq"].as_u64().unwrap()).collect();
        assert_eq!(seqs, [10, 11, 12]);
        let states: Vec<&str> = rows.iter().map(|x| x["state"].as_str().unwrap()).collect();
        assert_eq!(states, ["committed", "committed", "incomplete"]);
        assert_eq!(rows[0]["commit"], "2023-07-22 04:26:40");
        let a = &rows[0]["items"][0];
        assert_eq!((a["block"].as_u64(), a["what"].as_str(), a["journal"].as_u64(), a["at"].as_u64()), (Some(6), Some("inodeTable"), Some(2), Some((JB as u64 + 2) * 1024)), "{incompat:#x}");
        assert_eq!(a["inodes"], json!([9, 16]));
        assert_eq!((rows[0]["items"][1]["block"].as_u64(), rows[0]["items"][1]["what"].as_str()), (Some(9), Some("data")));
        assert_eq!(rows[0]["inodes"], json!([[9, 16]]));
        assert_eq!((rows[1]["items"][1]["block"].as_u64(), rows[1]["items"][1]["escaped"].as_bool()), (Some(20), Some(true)));
        assert_eq!((rows[1]["revoked"].as_u64(), rows[1]["revokedBlocks"].clone()), (Some(1), json!([9])));
        assert_eq!(rows[2]["commit"], "");
        assert_eq!(journal_of(&img, json!({ "filter": "20" }))["total"], 1);
        assert_eq!(journal_of(&img, json!({ "filter": "inodetable" }))["total"], 3);
    }
    // Block names from the layout.
    let img = ext_journaled(0);
    let l = ext::layout(&Vol { src: &img.clone(), base: 0 }).unwrap();
    assert_eq!(jbd2::what(&l, 1).0, "superblock");
    assert_eq!(jbd2::what(&l, 2).0, "groupDescriptors");
    assert_eq!((jbd2::what(&l, 3).0, jbd2::what(&l, 4).0), ("blockBitmap", "inodeBitmap"));
    assert_eq!(jbd2::what(&l, 8).2, Some((25, 32)));
}

#[test]
fn ext_jbd2_older_versions() {
    let img = ext_journaled(0x10);
    let src = img.clone();
    let v = journal_inode(&src, &json!({ "inode": 12 })).unwrap();
    let vs = v["versions"].as_array().unwrap();
    let seqs: Vec<Value> = vs.iter().map(|x| x["seq"].clone()).collect();
    assert_eq!(seqs, [json!(10), json!(11), json!(12), Value::Null]);
    let sizes: Vec<u64> = vs.iter().map(|x| x["size"].as_u64().unwrap()).collect();
    assert_eq!(sizes, [700, 1000, 1200, 1500]);
    assert_eq!((vs[0]["kind"].as_str(), vs[0]["commit"].as_str(), vs[0]["at"].as_u64()), (Some("file"), Some("2023-07-22 04:26:40"), Some(((JB + 2) * KB + 3 * 128) as u64)));
    let gone = journal_inode(&src, &json!({ "inode": 14 })).unwrap();
    let del: Vec<bool> = gone["versions"].as_array().unwrap().iter().map(|x| x["deleted"].as_bool().unwrap()).collect();
    assert_eq!(del, [false, false, true, true]);
    // plain.txt (inode 12) as transaction 10 and 11 left it; now.
    let now = read_view(&img, json!({ "id": "12" }));
    assert_eq!(read_view(&img, json!({ "id": "12", "journalSeq": 10 })), now[..700]);
    assert_eq!(read_view(&img, json!({ "id": "12", "journalSeq": 11 })), now[..1000]);
    assert_eq!(read_view(&img, json!({ "id": "12", "journalSeq": 12 })), now[..1200], "the uncommitted transaction itself");
    let root = list(&src, &json!({ "journalSeq": 10 })).unwrap();
    assert_eq!(root["view"], "journal");
    assert_eq!(root["entries"].as_array().unwrap().iter().find(|e| e["name"] == "plain.txt").unwrap()["size"], 700);
    assert!(file(&src, &json!({ "id": "14", "journalSeq": 11 })).unwrap()["deleted"] == false);
    // The escaped block gets its magic back.
    let mut b = [0u8; 12];
    jbd2::view(&src, 0, 11).unwrap().read(20 * 1024, &mut b).unwrap();
    assert_eq!(&b[..4], &jbd2::MAGIC.to_be_bytes());
    assert_eq!(&b[4..], b"escaped!");
    jbd2::view(&src, 0, 10).unwrap().read(20 * 1024, &mut b).unwrap();
    assert_eq!(b, [0; 12]);
    assert!(read(&src, &json!({ "id": "12", "journalSeq": 99 })).is_err());
    assert!(journal_inode(&src, &json!({ "inode": 999 })).is_err());
    assert!(journal_inode(&fat12(), &json!({ "inode": 1 })).is_err());
}

/// An ext journal device of 64 blocks (UUID 0x55…) holding `journal_content` for `main` (log from device block 3).
fn journal_device(main: &[u8]) -> Vec<u8> {
    let mut d = vec![0u8; 64 * KB];
    let sb = &mut d[1024..2048];
    put32(sb, 0, 8);
    put32(sb, 4, 64);
    put32(sb, 20, 1);
    put32(sb, 32, 8192);
    put32(sb, 40, 8);
    put16(sb, 56, 0xEF53);
    put32(sb, 76, 1);
    put16(sb, 88, 128);
    put32(sb, 96, 0x8);
    sb[104..120].fill(0x55);
    for (k, b) in journal_content(main, 0x2, 2, 3, 64) {
        d[k as usize * KB..(k as usize + 1) * KB].copy_from_slice(&b);
    }
    d
}

fn mbr(parts: &[(u8, &[u8])], gap: usize) -> (Vec<u8>, Vec<u64>) {
    let mut disk = vec![0u8; 64 * 512];
    let mut offs = Vec::new();
    for (i, (kind, img)) in parts.iter().enumerate() {
        let start = disk.len() / 512;
        offs.push(disk.len() as u64);
        let o = 446 + i * 16;
        disk[o + 4] = *kind;
        put32(&mut disk, o + 8, start as u32);
        put32(&mut disk, o + 12, img.len().div_ceil(512) as u32);
        disk.extend_from_slice(img);
        disk.resize(disk.len().div_ceil(512) * 512 + gap, 0);
    }
    disk[510] = 0x55;
    disk[511] = 0xAA;
    (disk, offs)
}

#[test]
fn ext_external_journal_and_none() {
    assert_eq!(journal_of(&ext(false), json!({}))["note"], "noJournal");
    let mut main = ext(true);
    put32(&mut main, 1024 + 92, 0x4);
    main[1024 + 0xD0..1024 + 0xE0].fill(0x55);
    let alone = journal_of(&main, json!({}));
    assert_eq!((alone["note"].as_str(), alone["noteArg"].as_str()), (Some("externalJournal"), Some("55555555-5555-5555-5555-555555555555")));
    let dev = journal_device(&main);
    let (disk, offs) = mbr(&[(0x83, &main[..]), (0x83, &dev[..])], 0);
    let r = journal_of(&disk, json!({ "offset": offs[0] }));
    assert_eq!(r["total"], 3);
    let loc = r["summary"][0][1].as_str().unwrap().to_string();
    assert_eq!(loc, format!("journal device at {:#x}", offs[1]));
    assert_eq!(r["rows"][0]["items"][0]["at"], offs[1] + 4 * 1024);
    assert_eq!(read_view(&disk, json!({ "offset": offs[0], "id": "12", "journalSeq": 10 })).len(), 700);
    // The device partition itself.
    let d = journal_of(&disk, json!({ "offset": offs[1] }));
    assert_eq!((d["summary"][0][1].as_str(), d["total"].as_u64()), (Some("this volume is a journal device"), Some(3)));
}

// ───────── HFS+

type Writers = (fn(&mut [u8], usize, u16), fn(&mut [u8], usize, u32), fn(&mut [u8], usize, u64));

fn put_order(big: bool) -> Writers {
    if big { (bput16, bput32, bput64) } else { (put16, put32, put64) }
}

/// The HFS+ test volume grown to 400 blocks of 512 bytes, journaled: info block 256, a 64 KiB journal at block 257
/// written in `big` or little-endian order. Transaction 100: the volume header and a catalog node; transaction 101 in
/// two block lists: a data block (36) and an attributes block. The little-endian journal starts 1 KiB before the end of
/// its buffer so the data wraps around.
pub(super) fn hfs_journaled(big: bool) -> Vec<u8> {
    hfs_journal_image(big, 512, true, false)
}

/// The same journal with `sect`-byte sectors (jhdr_size; block numbers count in them, from the start of the device),
/// in the newer macOS layout (`newer`: first-header flags, sequence numbers) or the TN1150 one (block lists chained by
/// binfo[0].next), optionally inside an HFS wrapper whose embedded volume starts 8 KiB into the device.
fn hfs_journal_image(big: bool, sect: usize, newer: bool, wrap: bool) -> Vec<u8> {
    let mut img = super::hfs::tests::sample();
    let bs = 512usize;
    img.resize(400 * bs, 0);
    let vh = 1024;
    let attrs = u32::from_be_bytes([img[vh + 4], img[vh + 5], img[vh + 6], img[vh + 7]]) | 0x2000;
    bput32(&mut img, vh + 4, attrs);
    bput32(&mut img, vh + 12, 256);
    bput32(&mut img, vh + 44, 400);
    let jib = 256 * bs;
    bput32(&mut img, jib, 1);
    bput64(&mut img, jib + 36, (257 * bs) as u64);
    bput64(&mut img, jib + 44, 65536);
    let (w16, w32, w64) = put_order(big);
    let (size, blh) = (65536usize, 1024usize);
    let lead = if wrap { 8192 } else { 0 };
    // sector numbers on the device for a byte offset in the HFS+ volume
    let sector = |byte: usize| ((lead + byte) / sect) as u64;
    let mut j = vec![0u8; size];
    let cw = |j: &mut Vec<u8>, pos: usize, data: &[u8]| -> usize {
        let mut p = pos;
        for &b in data {
            j[p] = b;
            p += 1;
            if p >= size {
                p = sect;
            }
        }
        p
    };
    // (seq, first block list of its transaction, more lists follow, blocks)
    let list = |seq: u32, first: bool, more: bool, blocks: &[(u64, u32)]| -> Vec<u8> {
        let mut h = vec![0u8; blh];
        w16(&mut h, 0, (blh / 16 - 1) as u16);
        w16(&mut h, 2, blocks.len() as u16 + 1);
        w32(&mut h, 4, (blh + blocks.iter().map(|b| b.1 as usize).sum::<usize>()) as u32);
        if newer {
            w32(&mut h, 12, if first { 2 } else { 0 });
            w32(&mut h, 28, seq);
        } else {
            w32(&mut h, 28, more as u32);
        }
        for (i, &(sector, n)) in blocks.iter().enumerate() {
            w64(&mut h, 16 + (i + 1) * 16, sector);
            w32(&mut h, 16 + (i + 1) * 16 + 8, n);
        }
        h
    };
    // The blocks: 512-byte sectors copy the volume header sector, catalog blocks 6-7, block 36, attributes block 14;
    // bigger sectors copy whole sectors: from 0 (the volume header), 4096 (catalog), 18432 (block 36), 8192 (attributes).
    let (vh_at, cat_at, attr_at) = if sect == 512 { (1024, 3072, 7168) } else { (0, 4096, 8192) };
    let (n1, n2) = if sect == 512 { (512, 1024) } else { (sect, sect) };
    let start = if big { sect } else { size - 1024 };
    let mut p = start;
    p = cw(&mut j, p, &list(100, true, false, &[(sector(vh_at), n1 as u32), (sector(cat_at), n2 as u32)]));
    p = cw(&mut j, p, &img[vh_at..vh_at + n1]);
    p = cw(&mut j, p, &img[cat_at..cat_at + n2]);
    p = cw(&mut j, p, &list(101, true, true, &[(sector(36 * bs), n1 as u32)]));
    p = cw(&mut j, p, &vec![0x36; n1]);
    p = cw(&mut j, p, &list(101, false, false, &[(sector(attr_at), n1 as u32)]));
    p = cw(&mut j, p, &img[attr_at..attr_at + n1]);
    let h = &mut j[..sect];
    w32(h, 0, 0x4a4e_4c78);
    w32(h, 4, 0x1234_5678);
    w64(h, 8, start as u64);
    w64(h, 16, p as u64);
    w64(h, 24, size as u64);
    w32(h, 32, blh as u32);
    w32(h, 40, sect as u32);
    w32(h, 44, 7);
    img[257 * bs..257 * bs + size].copy_from_slice(&j);
    if !wrap {
        return img;
    }
    // An HFS master directory block whose embedded HFS+ volume starts at 512-byte block 16 (allocation block 0).
    let mut dev = vec![0u8; lead];
    dev[1024..1026].copy_from_slice(b"BD");
    bput32(&mut dev, 1024 + 20, 512);
    bput16(&mut dev, 1024 + 28, (lead / 512) as u16);
    dev[1024 + 124..1024 + 126].copy_from_slice(b"H+");
    dev.extend_from_slice(&img);
    dev
}

#[test]
fn hfs_journal_transactions() {
    for big in [true, false] {
        let img = hfs_journaled(big);
        let r = journal_of(&img, json!({}));
        assert_eq!((r["fs"].as_str(), r["kind"].as_str()), (Some("hfsplus"), Some("hfs")));
        let s = r["summary"].as_array().unwrap();
        assert!(s.iter().any(|x| x[0] == "Byte order" && x[1] == if big { "big-endian" } else { "little-endian" }));
        assert!(s.iter().any(|x| x[0] == "Journal offset" && x[1] == "0x20200"));
        assert_eq!(r["total"], 2, "big {big}");
        let rows = r["rows"].as_array().unwrap();
        assert_eq!((rows[0]["seq"].as_u64(), rows[0]["lists"].as_u64(), rows[0]["blocks"].as_u64()), (Some(100), Some(1), Some(2)));
        assert_eq!((rows[1]["seq"].as_u64(), rows[1]["lists"].as_u64(), rows[1]["blocks"].as_u64()), (Some(101), Some(2), Some(2)));
        let what = |t: usize| -> Vec<(u64, String)> { rows[t]["items"].as_array().unwrap().iter().map(|b| (b["block"].as_u64().unwrap(), b["what"].as_str().unwrap().to_string())).collect() };
        assert_eq!(what(0), [(2, "volumeHeader".to_string()), (6, "catalogFile".to_string())]);
        assert_eq!(what(1), [(36, "data".to_string()), (14, "attributesFile".to_string())]);
        // The copies are where the transaction says (also after the wrap).
        let at = |t: usize, i: usize| rows[t]["items"][i]["at"].as_u64().unwrap() as usize;
        assert_eq!(&img[at(0, 0)..at(0, 0) + 2], b"H+");
        assert_eq!(img[at(0, 1)..at(0, 1) + 64], img[6 * 512..6 * 512 + 64]);
        assert!(img[at(1, 0)..at(1, 0) + 512].iter().all(|&b| b == 0x36));
        assert_eq!(rows[0]["items"][1]["target"], 6 * 512);
        if !big {
            assert_eq!(at(0, 0), 257 * 512 + 512, "the first copy wrapped to the start of the buffer");
        }
    }
    assert_eq!(journal_of(&super::hfs::tests::sample(), json!({}))["note"], "notJournaled");
}

/// Block numbers count in jhdr_size sectors from the start of the device: 2048-byte sectors on 512-byte allocation
/// blocks, both block list layouts, with and without an HFS wrapper in front of the HFS+ volume.
#[test]
fn hfs_journal_sector_size_and_layouts() {
    for (newer, wrap) in [(true, false), (false, false), (true, true), (false, true)] {
        let img = hfs_journal_image(!wrap, 2048, newer, wrap);
        let lead = if wrap { 8192u64 } else { 0 };
        let r = journal_of(&img, json!({}));
        assert_eq!(r["fs"], "hfsplus");
        let s = r["summary"].as_array().unwrap();
        assert!(s.iter().any(|x| x[0] == "Sector size (jhdr_size, unit of block numbers)" && x[1] == "2048"));
        assert!(s.iter().any(|x| x[0] == "Block list layout" && x[1].as_str().unwrap().starts_with(if newer { "macOS" } else { "TN1150" })));
        assert_eq!(r["total"], 2, "newer {newer} wrap {wrap}");
        let rows = r["rows"].as_array().unwrap();
        if newer {
            assert_eq!((rows[0]["seq"].as_u64(), rows[1]["seq"].as_u64()), (Some(100), Some(101)));
        } else {
            assert!(rows[0]["seq"].is_null() && rows[1]["seq"].is_null());
        }
        assert_eq!((rows[0]["lists"].as_u64(), rows[1]["lists"].as_u64()), (Some(1), Some(2)));
        let items: Vec<(u64, u64, u64, String)> = rows
            .iter()
            .flat_map(|t| t["items"].as_array().unwrap().iter().map(|b| (b["sector"].as_u64().unwrap(), b["block"].as_u64().unwrap(), b["target"].as_u64().unwrap(), b["what"].as_str().unwrap().to_string())))
            .collect();
        let sec = |byte: u64| (lead + byte) / 2048;
        assert_eq!(
            items,
            [
                (sec(0), 0, lead, "volumeHeader".to_string()),
                (sec(4096), 8, lead + 4096, "catalogFile".to_string()),
                (sec(18432), 36, lead + 18432, "data".to_string()),
                (sec(8192), 16, lead + 8192, "attributesFile".to_string()),
            ],
            "newer {newer} wrap {wrap}"
        );
        // Each copy is the data of its target (the volume header sector, the catalog node, the attributes block).
        for (t, i) in [(0, 0), (0, 1), (1, 1)] {
            let b = &rows[t]["items"][i];
            let (at, target) = (b["at"].as_u64().unwrap() as usize, b["target"].as_u64().unwrap() as usize);
            assert_eq!(img[at..at + 2048], img[target..target + 2048], "copy {t}/{i}");
        }
        let at = rows[1]["items"][0]["at"].as_u64().unwrap() as usize;
        assert!(img[at..at + 2048].iter().all(|&b| b == 0x36));
    }
}

#[test]
fn fat_has_no_journal() {
    let r = journal_of(&fat12(), json!({}));
    assert_eq!((r["kind"].as_str(), r["note"].as_str(), r["total"].as_u64()), (Some("none"), Some("noJournal"), Some(0)));
    assert_eq!(r["kinds"], json!([]));
}

#[test]
fn journals_survive_garbage() {
    let mut x = 0x2545_F491u32;
    let junk: Vec<u8> = (0..200_000).map(|_| { x ^= x << 13; x ^= x >> 17; x ^= x << 5; x as u8 }).collect();
    for (off, len) in [(LOG_AT * CS + 4 * 4096, 8192), (LOG_AT * CS, 4096), (J_AT * CS, 8192), (96 * CS, 4 * CS), (100 * CS, 4 * CS), (116 * CS, 200), (0x1e00, 512)] {
        let mut img = ntfs_journaled();
        img[off..off + len].copy_from_slice(&junk[..len]);
        // keep the VSS magic so the catalog is parsed
        if off == 96 * CS || off == 100 * CS {
            img[off..off + 16].copy_from_slice(&VSS_ID);
            put32(&mut img, off + 20, if off == 96 * CS { 2 } else { 3 });
        }
        let src = img.clone();
        for kind in ["logfile", "usn"] {
            let _ = journal(&src, &json!({ "kind": kind }), &mut no_progress());
        }
        let _ = snapshots(&src, &json!({}));
        let _ = read(&src, &json!({ "id": "12", "snapshot": 0 }));
        let _ = list(&src, &json!({ "snapshot": 1 }));
    }
    for (off, len) in [((JB + 1) * KB, 4 * KB), (JB * KB, KB), ((JB + 7) * KB, KB)] {
        let mut img = ext_journaled(0x12);
        img[off..off + len].copy_from_slice(&junk[..len]);
        let src = img.clone();
        let _ = journal(&src, &json!({}), &mut no_progress());
        let _ = journal_inode(&src, &json!({ "inode": 12 }));
        let _ = read(&src, &json!({ "id": "12", "journalSeq": 10 }));
    }
    for (off, len) in [(257 * 512, 512), (257 * 512 + 512, 4096), (256 * 512, 512)] {
        let mut img = hfs_journaled(true);
        img[off..off + len].copy_from_slice(&junk[..len]);
        let _ = journal(&img.clone(), &json!({}), &mut no_progress());
    }
}

// ───────── the web test's disk image

/// An MBR disk: NTFS (journals, shadow copies), ext4 (jbd2), HFS+ (journal) and FAT12 (no journal).
pub(super) fn journal_disk() -> Vec<u8> {
    let (disk, _) = mbr(&[(0x07, &ntfs_journaled()[..]), (0x83, &ext_journaled(0x10)[..]), (0xAF, &hfs_journaled(false)[..]), (0x01, &fat12()[..])], 0);
    disk
}

#[test]
fn journal_fixture_matches_the_builder() {
    let disk = journal_disk();
    let parts = partitions(&disk, &json!({})).unwrap();
    let fs: Vec<&str> = parts["partitions"].as_array().unwrap().iter().map(|p| p["fs"].as_str().unwrap()).collect();
    assert_eq!(fs, ["ntfs", "ext4", "hfsplus", "fat12"]);
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../test/fixtures/fsjournal.disk.zz");
    if std::env::var_os("MYHEXA_WRITE_FIXTURES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, miniz_oxide::deflate::compress_to_vec_zlib(&disk, 9)).unwrap();
    }
    let packed = std::fs::read(&path).expect("test/fixtures/fsjournal.disk.zz is missing (MYHEXA_WRITE_FIXTURES=1 cargo test -p hexcore journal_fixture writes it)");
    assert!(packed.len() < 64 << 10, "the fixture stays small");
    assert!(miniz_oxide::inflate::decompress_to_vec_zlib(&packed).unwrap() == disk, "the fixture differs from journal_disk(): run MYHEXA_WRITE_FIXTURES=1 cargo test -p hexcore journal_fixture");
}
