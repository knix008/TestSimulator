//! The filters a content stream, a character map or an uncompressed picture may be stored with:
//! Flate, LZW, ASCII hex, ASCII 85 and run length, one after the other, with their predictors.
//! (Picture formats such as JPEG are left to the renderer: see `pixels`.)

use crate::cstream::inflate;
use crate::obj::{Dict, Model, Obj, Stream};

fn hex(d: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(d.len() / 2);
    let mut high: Option<u8> = None;
    for &c in d {
        if c == b'>' {
            break;
        }
        let Some(v) = (c as char).to_digit(16) else { continue };
        match high.take() {
            Some(h) => out.push(h << 4 | v as u8),
            None => high = Some(v as u8),
        }
    }
    if let Some(h) = high {
        out.push(h << 4);
    }
    out
}

fn ascii85(d: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(d.len() * 4 / 5);
    let mut group = [0u32; 5];
    let mut n = 0;
    for &c in d {
        match c {
            b'~' => break,
            b'z' if n == 0 => out.extend_from_slice(&[0; 4]),
            b'!'..=b'u' => {
                group[n] = (c - b'!') as u32;
                n += 1;
                if n == 5 {
                    let v = group.iter().fold(0u32, |a, &x| a.wrapping_mul(85).wrapping_add(x));
                    out.extend_from_slice(&v.to_be_bytes());
                    n = 0;
                }
            }
            _ => {}
        }
    }
    if n > 1 {
        group[n..].fill(84);
        let v = group.iter().fold(0u32, |a, &x| a.wrapping_mul(85).wrapping_add(x));
        out.extend_from_slice(&v.to_be_bytes()[..n - 1]);
    }
    out
}

fn run_length(d: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < d.len() {
        let l = d[i] as usize;
        i += 1;
        match l {
            128 => break,
            0..=127 => {
                let end = (i + l + 1).min(d.len());
                out.extend_from_slice(&d[i..end]);
                i = end;
            }
            _ => {
                if let Some(&b) = d.get(i) {
                    out.extend(std::iter::repeat_n(b, 257 - l));
                }
                i += 1;
            }
        }
    }
    out
}

fn lzw(d: &[u8], early: bool) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    // Each entry is a piece of the output already written.
    let mut table: Vec<(usize, usize)> = Vec::new();
    let mut prev: Option<(usize, usize)> = None;
    let (mut acc, mut bits, mut width) = (0u32, 0u32, 9u32);
    let early = usize::from(early);
    for &b in d {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= width {
            let code = ((acc >> (bits - width)) & ((1 << width) - 1)) as usize;
            bits -= width;
            if code == 256 {
                table.clear();
                prev = None;
                width = 9;
                continue;
            }
            if code == 257 {
                return out;
            }
            let start = out.len();
            if code < 256 {
                out.push(code as u8);
            } else if let Some(&(s, l)) = table.get(code - 258) {
                for k in 0..l {
                    out.push(out[s + k]);
                }
            } else {
                let Some((s, l)) = prev else { return out };
                for k in 0..l {
                    out.push(out[s + k]);
                }
                out.push(out[s]);
            }
            if let Some((s, l)) = prev {
                // The entry before plus the first byte of this one: they follow each other in the output.
                if table.len() < 4096 - 258 {
                    table.push((s, l + 1));
                }
            }
            prev = Some((start, out.len() - start));
            let next = table.len() + 258 + early + 1;
            width = if next > 4096 { 12 } else if next > 2048 { 12 } else if next > 1024 { 11 } else if next > 512 { 10 } else { 9 };
        }
    }
    out
}

fn predict(m: &Model, data: Vec<u8>, parms: &Dict) -> Vec<u8> {
    let get = |k: &str, def: usize| m.rnum(parms.get(k)).map(|v| v.max(0.0) as usize).unwrap_or(def);
    let predictor = get("Predictor", 1);
    if predictor < 2 {
        return data;
    }
    let (colors, bpc, columns) = (get("Colors", 1).clamp(1, 32), get("BitsPerComponent", 8).clamp(1, 16), get("Columns", 1).max(1));
    let bpp = (colors * bpc).div_ceil(8);
    let row = (colors * bpc * columns).div_ceil(8);
    if predictor == 2 {
        let mut data = data;
        if bpc == 8 {
            for r in data.chunks_mut(row) {
                for i in bpp..r.len() {
                    r[i] = r[i].wrapping_add(r[i - bpp]);
                }
            }
        }
        return data;
    }
    let mut out: Vec<u8> = Vec::with_capacity(data.len());
    let mut up = vec![0u8; row];
    for r in data.chunks(row + 1) {
        let kind = r[0];
        let mut cur = r[1..].to_vec();
        cur.resize(row, 0);
        for i in 0..row {
            let a = if i >= bpp { cur[i - bpp] } else { 0 } as i32;
            let b = up[i] as i32;
            let c = if i >= bpp { up[i - bpp] } else { 0 } as i32;
            let add = match kind {
                1 => a,
                2 => b,
                3 => (a + b) / 2,
                4 => {
                    let p = a + b - c;
                    let (pa, pb, pc) = ((p - a).abs(), (p - b).abs(), (p - c).abs());
                    if pa <= pb && pa <= pc { a } else if pb <= pc { b } else { c }
                }
                _ => 0,
            };
            cur[i] = cur[i].wrapping_add(add as u8);
        }
        out.extend_from_slice(&cur);
        up = cur;
    }
    out
}

/// The stream's data with its filters taken off; `None` when one of them is a picture format (or unknown).
pub fn decode(m: &Model, s: &Stream) -> Option<Vec<u8>> {
    let key = |long: &str, short: &str| s.dict.get(long).or_else(|| s.dict.get(short)).map(|o| m.resolve(o));
    let filters: Vec<&Obj> = match key("Filter", "F") {
        None | Some(Obj::Null) => Vec::new(),
        Some(Obj::Array(a)) => a.iter().map(|o| m.resolve(o)).collect(),
        Some(o) => vec![o],
    };
    let parms: Vec<Option<&Dict>> = match key("DecodeParms", "DP") {
        Some(Obj::Array(a)) => a.iter().map(|o| m.rdict(o)).collect(),
        Some(Obj::Dict(d)) => vec![Some(d)],
        _ => Vec::new(),
    };
    let mut data = s.data.to_vec();
    for (i, f) in filters.iter().enumerate() {
        let Obj::Name(f) = f else { return None };
        let p = parms.get(i).copied().flatten();
        data = match f.as_slice() {
            b"FlateDecode" | b"Fl" => {
                let d = if data.is_empty() { data } else { inflate(&data)? };
                p.map_or_else(|| d.clone(), |p| predict(m, d.clone(), p))
            }
            b"LZWDecode" | b"LZW" => {
                let d = lzw(&data, p.and_then(|p| m.rnum(p.get("EarlyChange"))) != Some(0.0));
                p.map_or_else(|| d.clone(), |p| predict(m, d.clone(), p))
            }
            b"ASCIIHexDecode" | b"AHx" => hex(&data),
            b"ASCII85Decode" | b"A85" => ascii85(&data),
            b"RunLengthDecode" | b"RL" => run_length(&data),
            b"Crypt" => data,
            _ => return None,
        };
    }
    Some(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::obj::name;

    #[test]
    fn filters_come_off() {
        let m = Model::default();
        let s = |f: Obj, d: &[u8]| Stream { dict: Dict::new().with("Filter", f), data: std::sync::Arc::new(d.to_vec()) };
        assert_eq!(decode(&m, &s(name("ASCIIHexDecode"), b"48 65 6C 6C 6F>")).unwrap(), b"Hello");
        assert_eq!(decode(&m, &s(name("ASCII85Decode"), b"87cURD]j7BEbo80~>")).unwrap(), b"Hello world!");
        assert_eq!(decode(&m, &s(name("RunLengthDecode"), &[2, b'a', b'b', b'c', 254, b'x', 128])).unwrap(), b"abcxxx");
        // The example of the PDF specification: 45 45 45 45 45 65 45 45 45 66.
        let lz = [0x80, 0x0B, 0x60, 0x50, 0x22, 0x0C, 0x0C, 0x85, 0x01];
        assert_eq!(decode(&m, &s(name("LZWDecode"), &lz)).unwrap(), [45, 45, 45, 45, 45, 65, 45, 45, 45, 66]);
        // Two filters in a row.
        let z = crate::obj::deflate(b"BT ET");
        let h: String = z.iter().map(|b| format!("{b:02x}")).collect();
        let two = s(Obj::Array(vec![name("AHx"), name("Fl")]), h.as_bytes());
        assert_eq!(decode(&m, &two).unwrap(), b"BT ET");
        assert!(decode(&m, &s(name("DCTDecode"), b"x")).is_none());
    }

    #[test]
    fn long_lzw_round_trip() {
        // A plain encoder to check the code widths across 512, 1024, 2048 and the table reset.
        fn encode(d: &[u8]) -> Vec<u8> {
            let (mut out, mut acc, mut bits) = (Vec::new(), 0u64, 0u32);
            let mut table: std::collections::HashMap<Vec<u8>, usize> = std::collections::HashMap::new();
            let mut width = 9;
            let mut put = |code: usize, width: u32| {
                acc = (acc << width) | code as u64;
                bits += width;
                while bits >= 8 {
                    out.push((acc >> (bits - 8)) as u8);
                    bits -= 8;
                    acc &= (1 << bits) - 1;
                }
            };
            put(256, 9);
            let mut w: Vec<u8> = Vec::new();
            let code_of = |t: &std::collections::HashMap<Vec<u8>, usize>, w: &[u8]| if w.len() == 1 { w[0] as usize } else { t[w] };
            for &b in d {
                let mut wb = w.clone();
                wb.push(b);
                if wb.len() == 1 || table.contains_key(&wb) {
                    w = wb;
                    continue;
                }
                put(code_of(&table, &w), width);
                let n = table.len() + 258;
                table.insert(wb, n);
                let next = n + 2;
                width = if next > 2048 { 12 } else if next > 1024 { 11 } else if next > 512 { 10 } else { 9 };
                if n >= 4093 {
                    put(256, width);
                    table.clear();
                    width = 9;
                }
                w = vec![b];
            }
            put(code_of(&table, &w), width);
            put(257, width);
            put(0, 7);
            out
        }
        let mut x = 7u32;
        let data: Vec<u8> = (0..60000).map(|i| { x = x.wrapping_mul(1103515245).wrapping_add(12345); if i % 3 == 0 { b'a' } else { (x >> 20) as u8 % 23 } }).collect();
        assert_eq!(lzw(&encode(&data), true), data);
    }
}
