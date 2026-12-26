//! Sheet and workbook protection: password hashes (the legacy 16-bit one that files write,
//! and the salted SHA-2 ones other programs write), and the check of each op against the
//! actions a protected sheet still allows.

use crate::addr::Rect;
use crate::model::{Password, Sheet, SheetProtection, Styles};
use crate::ops::clip_to_used;
use base64::Engine as _;
use serde_json::Value as Json;

/// The legacy password hash of the file formats: four upper-case hex digits.
pub fn legacy_hash(password: &str) -> String {
    let bytes: Vec<u16> = password.chars().map(|c| (c as u32 & 0xFF) as u16).collect();
    let mut h: u16 = 0;
    for &b in bytes.iter().rev() {
        h = ((h >> 14) & 0x01) | ((h << 1) & 0x7FFF);
        h ^= b;
    }
    h = ((h >> 14) & 0x01) | ((h << 1) & 0x7FFF);
    h ^= bytes.len() as u16;
    h ^= 0xCE4B;
    format!("{h:04X}")
}

/// A password for a new protection (legacy hash; empty = none).
pub fn password_of(text: &str) -> Password {
    if text.is_empty() {
        Password::default()
    } else {
        Password { hash: Some(legacy_hash(text)), ..Default::default() }
    }
}

/// Whether `text` opens a protection with this password.
pub fn verify(p: &Password, text: &str) -> bool {
    if !p.is_set() {
        return true;
    }
    if let Some(h) = &p.hash {
        if h.eq_ignore_ascii_case(&legacy_hash(text)) {
            return true;
        }
    }
    if let (Some(alg), Some(value)) = (&p.algorithm, &p.hash_value) {
        let b64 = base64::engine::general_purpose::STANDARD;
        let salt = p.salt_value.as_deref().and_then(|s| b64.decode(s.trim()).ok()).unwrap_or_default();
        let digest: fn(&[u8]) -> Vec<u8> = match alg.to_ascii_uppercase().replace('-', "").as_str() {
            "SHA512" => sha512,
            "SHA256" => sha256,
            _ => return false,
        };
        let utf16: Vec<u8> = text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        let mut h = digest(&[salt.as_slice(), utf16.as_slice()].concat());
        for i in 0..p.spin_count.unwrap_or(0).min(10_000_000) {
            let mut buf = h;
            buf.extend_from_slice(&i.to_le_bytes());
            h = digest(&buf);
        }
        return b64.encode(&h) == value.trim();
    }
    false
}

// ───────────────────────── SHA-2

const K256: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be,
    0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
    0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
    0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
    0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub fn sha256(data: &[u8]) -> Vec<u8> {
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut msg = data.to_vec();
    let bits = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bits.to_be_bytes());
    for block in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[i * 4], block[i * 4 + 1], block[i * 4 + 2], block[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K256[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(maj);
            v = [t1.wrapping_add(t2), v[0], v[1], v[2], v[3].wrapping_add(t1), v[4], v[5], v[6]];
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    h.iter().flat_map(|x| x.to_be_bytes()).collect()
}

const K512: [u64; 80] = [
    0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc, 0x3956c25bf348b538, 0x59f111f1b605d019,
    0x923f82a4af194f9b, 0xab1c5ed5da6d8118, 0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2,
    0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694, 0xe49b69c19ef14ad2, 0xefbe4786384f25e3,
    0x0fc19dc68b8cd5b5, 0x240ca1cc77ac9c65, 0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5,
    0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4, 0xc6e00bf33da88fc2, 0xd5a79147930aa725,
    0x06ca6351e003826f, 0x142929670a0e6e70, 0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df,
    0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b, 0xa2bfe8a14cf10364, 0xa81a664bbc423001,
    0xc24b8b70d0f89791, 0xc76c51a30654be30, 0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8,
    0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8, 0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb,
    0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3, 0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec,
    0x90befffa23631e28, 0xa4506cebde82bde9, 0xbef9a3f7b2c67915, 0xc67178f2e372532b, 0xca273eceea26619c, 0xd186b8c721c0c207,
    0xeada7dd6cde0eb1e, 0xf57d4f7fee6ed178, 0x06f067aa72176fba, 0x0a637dc5a2c898a6, 0x113f9804bef90dae, 0x1b710b35131c471b,
    0x28db77f523047d84, 0x32caab7b40c72493, 0x3c9ebe0a15c9bebc, 0x431d67c49c100d4c, 0x4cc5d4becb3e42b6, 0x597f299cfc657e2a,
    0x5fcb6fab3ad6faec, 0x6c44198c4a475817,
];

pub fn sha512(data: &[u8]) -> Vec<u8> {
    let mut h: [u64; 8] = [
        0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1, 0x510e527fade682d1, 0x9b05688c2b3e6c1f,
        0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
    ];
    let mut msg = data.to_vec();
    let bits = (data.len() as u128).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 128 != 112 {
        msg.push(0);
    }
    msg.extend_from_slice(&bits.to_be_bytes());
    for block in msg.chunks_exact(128) {
        let mut w = [0u64; 80];
        for i in 0..16 {
            let mut b = [0u8; 8];
            b.copy_from_slice(&block[i * 8..i * 8 + 8]);
            w[i] = u64::from_be_bytes(b);
        }
        for i in 16..80 {
            let s0 = w[i - 15].rotate_right(1) ^ w[i - 15].rotate_right(8) ^ (w[i - 15] >> 7);
            let s1 = w[i - 2].rotate_right(19) ^ w[i - 2].rotate_right(61) ^ (w[i - 2] >> 6);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..80 {
            let s1 = v[4].rotate_right(14) ^ v[4].rotate_right(18) ^ v[4].rotate_right(41);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K512[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(28) ^ v[0].rotate_right(34) ^ v[0].rotate_right(39);
            let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(maj);
            v = [t1.wrapping_add(t2), v[0], v[1], v[2], v[3].wrapping_add(t1), v[4], v[5], v[6]];
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    h.iter().flat_map(|x| x.to_be_bytes()).collect()
}

// ───────────────────────── what a protected sheet allows

/// The reason an op is refused: `protected:<what>` (the page shows its own words for each).
fn refuse(what: &str) -> String {
    format!("protected:{what}")
}

fn rect_of(op: &Json, key: &str) -> Option<Rect> {
    op.get(key).and_then(crate::addr::rect_from_json)
}

fn rects_of(op: &Json, key: &str) -> Vec<Rect> {
    match op.get(key) {
        Some(Json::Array(a)) => a.iter().filter_map(crate::addr::rect_from_json).collect(),
        Some(v) => crate::addr::rect_from_json(v).into_iter().collect(),
        None => Vec::new(),
    }
}

/// Any locked cell in the rectangle (empty cells count: they are locked by default),
/// cut to the used area for whole rows and columns.
fn any_locked(sheet: &Sheet, styles: &Styles, r: Rect, existing_only: bool) -> bool {
    let r = clip_to_used(sheet, r);
    if existing_only || r.area() > 200_000 {
        return sheet.cells_in(r).any(|(rr, cc, _)| sheet.locked(styles, rr, cc));
    }
    (r.r1..=r.r2).any(|rr| (r.c1..=r.c2).any(|cc| sheet.locked(styles, rr, cc)))
}

/// Checks one op against the sheet's protection (and data tables, whose cells only the core writes).
pub fn guard(sheet: &Sheet, styles: &Styles, kind: &str, op: &Json) -> Result<(), String> {
    let num = |k: &str| op.get(k).and_then(|v| v.as_f64()).map(|v| v.max(0.0) as u32);
    // A data table's results cannot be typed over.
    if matches!(kind, "set" | "setMany" | "cellImage") {
        if let (Some(r), Some(c)) = (num("r"), num("c")) {
            let (h, w) = match op.get("rows").and_then(|v| v.as_array()) {
                Some(rows) => (rows.len() as u32, rows.iter().filter_map(|x| x.as_array()).map(|x| x.len() as u32).max().unwrap_or(0)),
                None => (1, 1),
            };
            if h > 0 && w > 0 {
                let area = Rect::new(r, c, r + h - 1, c + w - 1);
                if sheet.data_tables.iter().any(|t| t.results().is_some_and(|x| x.intersects(&area))) {
                    return Err(refuse("dataTable"));
                }
            }
        }
    }
    let Some(p) = &sheet.protection else { return Ok(()) };
    let p: &SheetProtection = p;
    let allow = |ok: bool, what: &str| if ok { Ok(()) } else { Err(refuse(what)) };
    match kind {
        "set" | "cellImage" => {
            let (r, c) = (num("r").unwrap_or(0), num("c").unwrap_or(0));
            allow(!sheet.locked(styles, r, c), "cell")
        }
        "setMany" => {
            let (r, c) = (num("r").unwrap_or(0), num("c").unwrap_or(0));
            let rows = op.get("rows").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            for (i, row) in rows.iter().enumerate() {
                for j in 0..row.as_array().map_or(0, |a| a.len()) {
                    if sheet.locked(styles, r + i as u32, c + j as u32) {
                        return Err(refuse("cell"));
                    }
                }
            }
            Ok(())
        }
        "clear" => {
            let what = op.get("what").and_then(|v| v.as_str()).unwrap_or("all");
            match what {
                "formats" => allow(p.format_cells, "format"),
                "comments" => allow(p.objects, "objects"),
                "links" => allow(p.insert_hyperlinks, "links"),
                _ => allow(!rects_of(op, "ranges").into_iter().any(|r| any_locked(sheet, styles, r, true)), "cell"),
            }
        }
        "style" | "border" | "conditional" => allow(p.format_cells, "format"),
        "insertRows" => allow(p.insert_rows, "insertRows"),
        "deleteRows" => allow(p.delete_rows, "deleteRows"),
        "insertCols" => allow(p.insert_columns, "insertCols"),
        "deleteCols" => allow(p.delete_columns, "deleteCols"),
        "colWidth" => allow(p.format_columns, "formatCols"),
        "rowHeight" => allow(p.format_rows, "formatRows"),
        "autoFit" => {
            let cols = op.get("cols").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty());
            let rows = op.get("rows").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty());
            allow((!cols || p.format_columns) && (!rows || p.format_rows), if cols { "formatCols" } else { "formatRows" })
        }
        "hide" => {
            let cols = op.get("cols").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty());
            let rows = op.get("rows").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty());
            allow((!cols || p.format_columns) && (!rows || p.format_rows), if cols { "formatCols" } else { "formatRows" })
        }
        "sort" => {
            if !p.sort {
                return Err(refuse("sort"));
            }
            allow(!rect_of(op, "range").is_some_and(|r| any_locked(sheet, styles, r, false)), "cell")
        }
        "filter" | "filterColumn" => allow(p.auto_filter, "filter"),
        "fill" => allow(!rect_of(op, "to").is_some_and(|r| any_locked(sheet, styles, r, false)), "cell"),
        "textToColumns" | "removeDuplicates" => allow(!rect_of(op, "range").is_some_and(|r| any_locked(sheet, styles, r, false)), "cell"),
        "chart" | "image" | "comment" | "sparkline" => allow(p.objects, "objects"),
        "shapes" => allow(p.objects || crate::shapes::all_unlocked(sheet, op), "objects"),
        "link" => allow(p.insert_hyperlinks, "links"),
        "pivot" | "refreshPivot" => allow(p.pivot_tables, "pivot"),
        "scenario" => allow(p.scenarios, "scenarios"),
        "insertCells" | "deleteCells" | "merge" | "unmerge" | "validation" | "dataTable" | "group" | "ungroup" | "subtotal"
        | "removeSubtotals" | "clearOutline" | "outlineSettings" => Err(refuse("sheet")),
        "tableFilter" | "slicerSelect" => allow(p.auto_filter, "filter"),
        "slicer" => allow(p.objects, "objects"),
        "tableCreate" | "tableUpdate" | "tableResize" | "tableTotal" | "tableRow" | "tableConvert" | "tableDelete" => Err(refuse("sheet")),
        _ => Ok(()),
    }
}

/// The ops that change the workbook's structure (refused while the structure is protected).
pub fn is_structure_op(kind: &str) -> bool {
    matches!(kind, "addSheet" | "importSheets" | "deleteSheet" | "renameSheet" | "moveSheet" | "copySheet" | "hideSheet" | "sheetColor" | "scenarioSummary")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn digests() {
        assert_eq!(hex(&sha256(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(
            hex(&sha512(b"abc")),
            "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f"
        );
        assert_eq!(hex(&sha256(b"")), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    }

    #[test]
    fn legacy() {
        // Known values of the legacy algorithm.
        assert_eq!(legacy_hash("password"), "83AF");
        assert_eq!(legacy_hash("test"), "CBEB");
        let p = password_of("secret");
        assert!(verify(&p, "secret"));
        assert!(!verify(&p, "Secret"));
        assert!(verify(&Password::default(), "anything"));
    }

    #[test]
    fn salted() {
        let b64 = base64::engine::general_purpose::STANDARD;
        let salt = b"0123456789abcdef".to_vec();
        let utf16: Vec<u8> = "pw".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        let mut h = sha512(&[salt.clone(), utf16].concat());
        for i in 0u32..3 {
            let mut b = h;
            b.extend_from_slice(&i.to_le_bytes());
            h = sha512(&b);
        }
        let p = Password { algorithm: Some("SHA-512".into()), hash_value: Some(b64.encode(&h)), salt_value: Some(b64.encode(&salt)), spin_count: Some(3), hash: None };
        assert!(verify(&p, "pw"));
        assert!(!verify(&p, "px"));
    }
}
