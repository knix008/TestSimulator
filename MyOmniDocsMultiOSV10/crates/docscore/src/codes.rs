//! QR codes (byte mode, versions 1–10, all four error correction levels) and bar codes
//! (Code 128, EAN-13) as SVG pictures for documents.

/// (error correction codewords per block, blocks in group 1, data codewords per block in group 1,
/// blocks in group 2, data codewords per block in group 2) per version (1–10) and level L, M, Q, H.
const BLOCKS: [[(usize, usize, usize, usize, usize); 4]; 10] = [
    [(7, 1, 19, 0, 0), (10, 1, 16, 0, 0), (13, 1, 13, 0, 0), (17, 1, 9, 0, 0)],
    [(10, 1, 34, 0, 0), (16, 1, 28, 0, 0), (22, 1, 22, 0, 0), (28, 1, 16, 0, 0)],
    [(15, 1, 55, 0, 0), (26, 1, 44, 0, 0), (18, 2, 17, 0, 0), (22, 2, 13, 0, 0)],
    [(20, 1, 80, 0, 0), (18, 2, 32, 0, 0), (26, 2, 24, 0, 0), (16, 4, 9, 0, 0)],
    [(26, 1, 108, 0, 0), (24, 2, 43, 0, 0), (18, 2, 15, 2, 16), (22, 2, 11, 2, 12)],
    [(18, 2, 68, 0, 0), (16, 4, 27, 0, 0), (24, 4, 19, 0, 0), (28, 4, 15, 0, 0)],
    [(20, 2, 78, 0, 0), (18, 4, 31, 0, 0), (18, 2, 14, 4, 15), (26, 4, 13, 1, 14)],
    [(24, 2, 97, 0, 0), (22, 2, 38, 2, 39), (22, 4, 18, 2, 19), (26, 4, 14, 2, 15)],
    [(30, 2, 116, 0, 0), (22, 3, 36, 2, 37), (20, 4, 16, 4, 17), (24, 4, 12, 4, 13)],
    [(18, 2, 68, 2, 69), (26, 4, 43, 1, 44), (24, 6, 19, 2, 20), (28, 6, 15, 2, 16)],
];

const ALIGN: [&[usize]; 10] = [&[], &[6, 18], &[6, 22], &[6, 26], &[6, 30], &[6, 34], &[6, 22, 38], &[6, 24, 42], &[6, 26, 46], &[6, 28, 50]];

/// The most bytes a QR code here holds (version 10, level L).
pub fn qr_capacity(level: char) -> usize {
    let (_, b1, d1, b2, d2) = BLOCKS[9][level_index(level)];
    b1 * d1 + b2 * d2 - 3
}

fn level_index(level: char) -> usize {
    match level.to_ascii_uppercase() {
        'L' => 0,
        'Q' => 2,
        'H' => 3,
        _ => 1,
    }
}

struct Gf {
    exp: [u8; 512],
    log: [u8; 256],
}

impl Gf {
    fn new() -> Self {
        let mut gf = Gf { exp: [0; 512], log: [0; 256] };
        let mut x: u16 = 1;
        for i in 0..255 {
            gf.exp[i] = x as u8;
            gf.log[x as usize] = i as u8;
            x <<= 1;
            if x & 0x100 != 0 {
                x ^= 0x11D;
            }
        }
        for i in 255..512 {
            gf.exp[i] = gf.exp[i - 255];
        }
        gf
    }

    fn mul(&self, a: u8, b: u8) -> u8 {
        if a == 0 || b == 0 {
            return 0;
        }
        self.exp[self.log[a as usize] as usize + self.log[b as usize] as usize]
    }

    /// The error correction codewords of `data`.
    fn ecc(&self, data: &[u8], count: usize) -> Vec<u8> {
        // Generator polynomial: (x - α^0)(x - α^1)…(x - α^(count-1)), highest degree first.
        let mut generator = vec![1u8];
        for i in 0..count {
            let mut next = vec![0u8; generator.len() + 1];
            for (j, g) in generator.iter().enumerate() {
                next[j] ^= *g;
                next[j + 1] ^= self.mul(*g, self.exp[i]);
            }
            generator = next;
        }
        let mut rest = data.to_vec();
        rest.resize(data.len() + count, 0);
        for i in 0..data.len() {
            let factor = rest[i];
            if factor != 0 {
                for (j, g) in generator.iter().enumerate() {
                    rest[i + j] ^= self.mul(*g, factor);
                }
            }
        }
        rest[data.len()..].to_vec()
    }
}

/// A QR code's modules (true = dark), for `text` as UTF-8 bytes, with the error correction `level`
/// (L, M, Q or H). None when the text is too long.
pub fn qr(text: &str, level: char) -> Option<Vec<Vec<bool>>> {
    let bytes = text.as_bytes();
    let li = level_index(level);
    let version = (1..=10).find(|v| {
        let (_, b1, d1, b2, d2) = BLOCKS[v - 1][li];
        let count_bits = if *v < 10 { 8 } else { 16 };
        4 + count_bits + 8 * bytes.len() <= 8 * (b1 * d1 + b2 * d2)
    })?;
    let (ec, b1, d1, b2, d2) = BLOCKS[version - 1][li];
    let capacity = b1 * d1 + b2 * d2;
    // The data bits: byte mode, the count, the bytes, the terminator, padding.
    let mut bits: Vec<bool> = Vec::new();
    let put = |value: u32, n: usize, bits: &mut Vec<bool>| {
        for i in (0..n).rev() {
            bits.push(value >> i & 1 == 1);
        }
    };
    put(0b0100, 4, &mut bits);
    put(bytes.len() as u32, if version < 10 { 8 } else { 16 }, &mut bits);
    for b in bytes {
        put(u32::from(*b), 8, &mut bits);
    }
    let terminator = (capacity * 8 - bits.len()).min(4);
    put(0, terminator, &mut bits);
    while bits.len() % 8 != 0 {
        bits.push(false);
    }
    let mut data: Vec<u8> = bits.chunks(8).map(|c| c.iter().fold(0u8, |a, b| (a << 1) | u8::from(*b))).collect();
    let mut pad = [0xECu8, 0x11].into_iter().cycle();
    while data.len() < capacity {
        data.push(pad.next().unwrap_or(0xEC));
    }
    // Blocks and their error correction, interleaved.
    let gf = Gf::new();
    let mut blocks: Vec<&[u8]> = Vec::new();
    let mut at = 0;
    for (count, size) in [(b1, d1), (b2, d2)] {
        for _ in 0..count {
            blocks.push(&data[at..at + size]);
            at += size;
        }
    }
    let eccs: Vec<Vec<u8>> = blocks.iter().map(|b| gf.ecc(b, ec)).collect();
    let mut codewords = Vec::new();
    for i in 0..d1.max(d2) {
        for b in &blocks {
            if let Some(c) = b.get(i) {
                codewords.push(*c);
            }
        }
    }
    for i in 0..ec {
        for e in &eccs {
            codewords.push(e[i]);
        }
    }

    let size = 17 + 4 * version;
    let mut dark = vec![vec![false; size]; size];
    let mut reserved = vec![vec![false; size]; size];
    let set = |dark: &mut Vec<Vec<bool>>, reserved: &mut Vec<Vec<bool>>, r: usize, c: usize, on: bool| {
        dark[r][c] = on;
        reserved[r][c] = true;
    };
    // Finder patterns with their separators.
    for (fr, fc) in [(0usize, 0usize), (0, size - 7), (size - 7, 0)] {
        for dr in -1i32..=7 {
            for dc in -1i32..=7 {
                let (r, c) = (fr as i32 + dr, fc as i32 + dc);
                if r < 0 || c < 0 || r >= size as i32 || c >= size as i32 {
                    continue;
                }
                let inside = (0..=6).contains(&dr) && (0..=6).contains(&dc);
                let on = inside && (dr == 0 || dr == 6 || dc == 0 || dc == 6 || ((2..=4).contains(&dr) && (2..=4).contains(&dc)));
                set(&mut dark, &mut reserved, r as usize, c as usize, on);
            }
        }
    }
    // Alignment patterns.
    let centres = ALIGN[version - 1];
    for &r in centres {
        for &c in centres {
            if reserved[r][c] {
                continue;
            }
            for dr in -2i32..=2 {
                for dc in -2i32..=2 {
                    let on = dr.abs() == 2 || dc.abs() == 2 || (dr == 0 && dc == 0);
                    set(&mut dark, &mut reserved, (r as i32 + dr) as usize, (c as i32 + dc) as usize, on);
                }
            }
        }
    }
    // Timing patterns.
    for i in 8..size - 8 {
        set(&mut dark, &mut reserved, 6, i, i % 2 == 0);
        set(&mut dark, &mut reserved, i, 6, i % 2 == 0);
    }
    // The dark module, and room for the format (and version) information.
    set(&mut dark, &mut reserved, 4 * version + 9, 8, true);
    for i in 0..9 {
        reserved[8][i] = true;
        reserved[i][8] = true;
    }
    for i in 0..8 {
        reserved[8][size - 1 - i] = true;
        reserved[size - 1 - i][8] = true;
    }
    if version >= 7 {
        for i in 0..6 {
            for j in 0..3 {
                reserved[i][size - 11 + j] = true;
                reserved[size - 11 + j][i] = true;
            }
        }
    }
    // The codewords, in the zigzag from the bottom right.
    let mut bit_stream = codewords.iter().flat_map(|c| (0..8).rev().map(move |i| c >> i & 1 == 1));
    let mut placed = vec![vec![false; size]; size];
    let mut col = size as i32 - 1;
    let mut upward = true;
    while col > 0 {
        if col == 6 {
            col -= 1;
        }
        for k in 0..size {
            let r = if upward { size - 1 - k } else { k };
            for dc in 0..2 {
                let c = (col - dc) as usize;
                if !reserved[r][c] {
                    dark[r][c] = bit_stream.next().unwrap_or(false);
                    placed[r][c] = true;
                }
            }
        }
        upward = !upward;
        col -= 2;
    }
    // The mask with the lowest penalty.
    let ec_bits: u32 = [1, 0, 3, 2][li];
    let mut best: Option<(u32, Vec<Vec<bool>>)> = None;
    for mask in 0..8u32 {
        let mut m = dark.clone();
        for r in 0..size {
            for c in 0..size {
                if placed[r][c] && mask_bit(mask, r, c) {
                    m[r][c] = !m[r][c];
                }
            }
        }
        write_format(&mut m, (ec_bits << 3) | mask, size);
        if version >= 7 {
            write_version(&mut m, version as u32, size);
        }
        let score = penalty(&m);
        if best.as_ref().is_none_or(|(s, _)| score < *s) {
            best = Some((score, m));
        }
    }
    best.map(|(_, m)| m)
}

fn mask_bit(mask: u32, r: usize, c: usize) -> bool {
    match mask {
        0 => (r + c) % 2 == 0,
        1 => r % 2 == 0,
        2 => c % 3 == 0,
        3 => (r + c) % 3 == 0,
        4 => (r / 2 + c / 3) % 2 == 0,
        5 => (r * c) % 2 + (r * c) % 3 == 0,
        6 => ((r * c) % 2 + (r * c) % 3) % 2 == 0,
        _ => ((r + c) % 2 + (r * c) % 3) % 2 == 0,
    }
}

/// `value` followed by its BCH remainder for the generator `poly`.
fn bch(value: u32, poly: u32) -> u32 {
    let degree = 32 - poly.leading_zeros() - 1;
    let mut v = value << degree;
    while v != 0 && 32 - v.leading_zeros() > degree {
        v ^= poly << (32 - v.leading_zeros() - 1 - degree);
    }
    (value << degree) | v
}

fn write_format(m: &mut [Vec<bool>], data: u32, size: usize) {
    let format = bch(data, 0x537) ^ 0x5412;
    let bit = |i: usize| format >> i & 1 == 1;
    // Around the top left finder: bits 0–7 down column 8 (skipping the timing row), 8–14 along row 8.
    for i in 0..=5 {
        m[i][8] = bit(i);
    }
    m[7][8] = bit(6);
    m[8][8] = bit(7);
    m[8][7] = bit(8);
    for i in 9..15 {
        m[8][14 - i] = bit(i);
    }
    // The copy: bits 0–7 along the bottom of row 8 from the right, 8–14 up column 8 from the bottom.
    for i in 0..8 {
        m[8][size - 1 - i] = bit(i);
    }
    for i in 8..15 {
        m[size - 15 + i][8] = bit(i);
    }
    m[size - 8][8] = true;
}

fn write_version(m: &mut [Vec<bool>], version: u32, size: usize) {
    let info = bch(version, 0x1F25);
    for i in 0..18 {
        let on = info >> i & 1 == 1;
        let (a, b) = (i / 3, size - 11 + i % 3);
        m[a][b] = on;
        m[b][a] = on;
    }
}

fn penalty(m: &[Vec<bool>]) -> u32 {
    let size = m.len();
    let mut score = 0;
    // Runs of five or more in a row or column.
    for line in 0..size {
        for horizontal in [true, false] {
            let mut run = 1;
            for k in 1..size {
                let (a, b) = if horizontal { (m[line][k], m[line][k - 1]) } else { (m[k][line], m[k - 1][line]) };
                if a == b {
                    run += 1;
                } else {
                    if run >= 5 {
                        score += run - 2;
                    }
                    run = 1;
                }
            }
            if run >= 5 {
                score += run - 2;
            }
        }
    }
    // 2×2 blocks.
    for r in 0..size - 1 {
        for c in 0..size - 1 {
            let v = m[r][c];
            if m[r][c + 1] == v && m[r + 1][c] == v && m[r + 1][c + 1] == v {
                score += 3;
            }
        }
    }
    // Finder-like patterns.
    let pattern = [true, false, true, true, true, false, true];
    for line in 0..size {
        for k in 0..size.saturating_sub(10) {
            for horizontal in [true, false] {
                let get = |i: usize| if horizontal { m[line][k + i] } else { m[k + i][line] };
                let core = (0..7).all(|i| get(i) == pattern[i]);
                let light = |range: std::ops::Range<usize>| range.into_iter().all(|i| !get(i));
                if core && light(7..11) {
                    score += 40;
                }
                let core_after = (0..7).all(|i| get(i + 4) == pattern[i]);
                if core_after && light(0..4) {
                    score += 40;
                }
            }
        }
    }
    // Balance of dark and light.
    let dark = m.iter().flatten().filter(|d| **d).count() as i64;
    let total = (size * size) as i64;
    let percent = dark * 100 / total;
    score += (((percent - 50).abs() / 5) * 10) as u32;
    score as u32
}

/// A QR code as an SVG picture (a quiet zone of four modules around it).
pub fn qr_svg(text: &str, level: char) -> Option<String> {
    let m = qr(text, level)?;
    let size = m.len() + 8;
    let mut path = String::new();
    for (r, row) in m.iter().enumerate() {
        for (c, on) in row.iter().enumerate() {
            if *on {
                path.push_str(&format!("M{} {}h1v1h-1z", c + 4, r + 4));
            }
        }
    }
    Some(format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{w}" height="{w}" shape-rendering="crispEdges"><rect width="{size}" height="{size}" fill="#ffffff"/><path d="{path}" fill="#000000"/></svg>"##, w = size * 4))
}

/// Code 128 bar and space widths of each symbol (0–102 values, 103–105 starts, 106 stop).
const CODE128: [&str; 107] = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

/// The modules (true = bar) of a Code 128 symbol for printable ASCII text (code set B, or C for
/// all-digit text of even length).
pub fn code128(text: &str) -> Option<Vec<bool>> {
    if text.is_empty() || !text.chars().all(|c| (' '..='~').contains(&c)) {
        return None;
    }
    let digits = text.len() % 2 == 0 && text.len() >= 4 && text.chars().all(|c| c.is_ascii_digit());
    let mut values: Vec<usize> = Vec::new();
    if digits {
        values.push(105);
        for pair in text.as_bytes().chunks(2) {
            values.push(usize::from(pair[0] - b'0') * 10 + usize::from(pair[1] - b'0'));
        }
    } else {
        values.push(104);
        values.extend(text.bytes().map(|b| usize::from(b - 32)));
    }
    let check = values.iter().enumerate().map(|(i, v)| if i == 0 { *v } else { v * i }).sum::<usize>() % 103;
    values.push(check);
    values.push(106);
    let mut out = Vec::new();
    for v in values {
        for (k, w) in CODE128[v].bytes().enumerate() {
            for _ in 0..(w - b'0') {
                out.push(k % 2 == 0);
            }
        }
    }
    Some(out)
}

/// The modules of an EAN-13 symbol for 12 or 13 digits (the check digit is computed for 12 and
/// checked for 13).
pub fn ean13(text: &str) -> Option<Vec<bool>> {
    let digits: Vec<u8> = text.bytes().filter(|b| b.is_ascii_digit()).map(|b| b - b'0').collect();
    if digits.len() != text.trim().len() || !(12..=13).contains(&digits.len()) {
        return None;
    }
    let sum: u32 = digits[..12].iter().enumerate().map(|(i, d)| u32::from(*d) * if i % 2 == 0 { 1 } else { 3 }).sum();
    let check = ((10 - sum % 10) % 10) as u8;
    if digits.len() == 13 && digits[12] != check {
        return None;
    }
    let mut d = digits[..12].to_vec();
    d.push(check);
    const L: [u8; 10] = [0x0D, 0x19, 0x13, 0x3D, 0x23, 0x31, 0x2F, 0x3B, 0x37, 0x0B];
    const G: [u8; 10] = [0x27, 0x33, 0x1B, 0x21, 0x1D, 0x39, 0x05, 0x11, 0x09, 0x17];
    const PARITY: [u8; 10] = [0x00, 0x0B, 0x0D, 0x0E, 0x13, 0x19, 0x1C, 0x15, 0x16, 0x1A];
    let mut out = Vec::new();
    let push = |out: &mut Vec<bool>, code: u8| {
        for i in (0..7).rev() {
            out.push(code >> i & 1 == 1);
        }
    };
    out.extend([true, false, true]);
    for (i, digit) in d[1..7].iter().enumerate() {
        let even = PARITY[d[0] as usize] >> (5 - i) & 1 == 1;
        push(&mut out, if even { G[*digit as usize] } else { L[*digit as usize] });
    }
    out.extend([false, true, false, true, false]);
    for digit in &d[7..13] {
        push(&mut out, !L[*digit as usize] & 0x7F);
    }
    out.extend([true, false, true]);
    Some(out)
}

/// A bar code as an SVG picture with its text under it. `kind`: code128 or ean13.
pub fn barcode_svg(text: &str, kind: &str) -> Option<String> {
    let modules = match kind {
        "ean13" => ean13(text)?,
        _ => code128(text)?,
    };
    let quiet = 10;
    let width = modules.len() + 2 * quiet;
    let height = 60;
    let mut path = String::new();
    let mut i = 0;
    while i < modules.len() {
        if modules[i] {
            let start = i;
            while i < modules.len() && modules[i] {
                i += 1;
            }
            path.push_str(&format!("M{} 4h{}v{}h-{}z", start + quiet, i - start, height - 18, i - start));
        } else {
            i += 1;
        }
    }
    let label = text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    Some(format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{w}" height="{h}" shape-rendering="crispEdges"><rect width="{width}" height="{height}" fill="#ffffff"/><path d="{path}" fill="#000000"/><text x="{x}" y="{ty}" font-family="monospace" font-size="10" text-anchor="middle" fill="#000000">{label}</text></svg>"##,
        w = width * 2,
        h = height * 2,
        x = width / 2,
        ty = height - 4
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qr_tables_add_up() {
        let totals = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
        for (v, levels) in BLOCKS.iter().enumerate() {
            for (ec, b1, d1, b2, d2) in levels {
                assert_eq!(b1 * (d1 + ec) + b2 * (d2 + ec), totals[v], "version {}", v + 1);
            }
        }
        // The format information of level M, mask 0 (a value from the standard's table).
        assert_eq!(bch(0, 0x537) ^ 0x5412, 0x5412);
        assert_eq!(bch(0b01000, 0x537) ^ 0x5412, 0x77C4);
        // Version 7's information.
        assert_eq!(bch(7, 0x1F25), 0x07C94);
    }

    #[test]
    fn qr_codes_grow_with_their_text() {
        let small = qr("https://example.com", 'M').unwrap();
        assert_eq!(small.len(), 25);
        let big = qr(&"x".repeat(150), 'M').unwrap();
        assert!(big.len() > 45);
        assert!(qr(&"x".repeat(400), 'H').is_none());
        assert!(qr_svg("hello", 'L').unwrap().starts_with("<svg"));
    }

    #[test]
    fn code128_table_is_consistent() {
        for (i, p) in CODE128.iter().enumerate() {
            let widths: Vec<u32> = p.bytes().map(|b| u32::from(b - b'0')).collect();
            let total: u32 = widths.iter().sum();
            assert_eq!(total, if i == 106 { 13 } else { 11 }, "symbol {i}");
            let bars: u32 = widths.iter().step_by(2).sum();
            assert_eq!(bars % 2, 0, "symbol {i}: bars must be even");
        }
        let mut unique: Vec<&str> = CODE128.to_vec();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), 107);
        assert_eq!(code128("Hi").unwrap().len(), 11 * 4 + 13);
    }

    #[test]
    fn ean13_checks_its_digit() {
        assert!(ean13("4006381333931").is_some());
        assert!(ean13("4006381333932").is_none());
        assert_eq!(ean13("400638133393").unwrap().len(), 95);
    }
}
