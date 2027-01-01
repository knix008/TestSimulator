//! A1 addresses.

pub const MAX_ROWS: u32 = 1_048_576;
pub const MAX_COLS: u32 = 16_384;

/// Zero-based column → "A", "Z", "AA" …
pub fn col_name(mut c: u32) -> String {
    let mut out = Vec::new();
    c += 1;
    while c > 0 {
        c -= 1;
        out.push((b'A' + (c % 26) as u8) as char);
        c /= 26;
    }
    out.iter().rev().collect()
}

/// "AA" → 26 (zero-based).
pub fn col_index(name: &str) -> Option<u32> {
    if name.is_empty() || name.len() > 3 {
        return None;
    }
    let mut n: u32 = 0;
    for ch in name.chars() {
        if !ch.is_ascii_alphabetic() {
            return None;
        }
        n = n * 26 + (ch.to_ascii_uppercase() as u32 - 'A' as u32 + 1);
    }
    if n == 0 || n > MAX_COLS {
        None
    } else {
        Some(n - 1)
    }
}

pub fn cell_name(r: u32, c: u32) -> String {
    format!("{}{}", col_name(c), r + 1)
}

/// "B3" or "$B$3" → (row, col) zero-based.
pub fn parse_cell(text: &str) -> Option<(u32, u32)> {
    let t = text.replace('$', "");
    let split = t.find(|ch: char| ch.is_ascii_digit())?;
    let (letters, digits) = t.split_at(split);
    let c = col_index(letters)?;
    if !digits.chars().all(|ch| ch.is_ascii_digit()) || digits.starts_with('0') {
        return None;
    }
    let r: u32 = digits.parse().ok()?;
    if r == 0 || r > MAX_ROWS {
        return None;
    }
    Some((r - 1, c))
}

/// An inclusive rectangle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, serde::Serialize)]
pub struct Rect {
    pub r1: u32,
    pub c1: u32,
    pub r2: u32,
    pub c2: u32,
}

impl Rect {
    pub fn new(r1: u32, c1: u32, r2: u32, c2: u32) -> Rect {
        Rect { r1: r1.min(r2), c1: c1.min(c2), r2: r1.max(r2), c2: c1.max(c2) }
    }
    pub fn cell(r: u32, c: u32) -> Rect {
        Rect { r1: r, c1: c, r2: r, c2: c }
    }
    pub fn rows(&self) -> u32 {
        self.r2 - self.r1 + 1
    }
    pub fn cols(&self) -> u32 {
        self.c2 - self.c1 + 1
    }
    pub fn area(&self) -> u64 {
        self.rows() as u64 * self.cols() as u64
    }
    pub fn contains(&self, r: u32, c: u32) -> bool {
        r >= self.r1 && r <= self.r2 && c >= self.c1 && c <= self.c2
    }
    pub fn intersects(&self, o: &Rect) -> bool {
        self.r1 <= o.r2 && o.r1 <= self.r2 && self.c1 <= o.c2 && o.c1 <= self.c2
    }
    pub fn contains_rect(&self, o: &Rect) -> bool {
        o.r1 >= self.r1 && o.r2 <= self.r2 && o.c1 >= self.c1 && o.c2 <= self.c2
    }
    /// "A1:C5" (or "A1" for one cell).
    pub fn a1(&self) -> String {
        if self.r1 == self.r2 && self.c1 == self.c2 {
            cell_name(self.r1, self.c1)
        } else {
            format!("{}:{}", cell_name(self.r1, self.c1), cell_name(self.r2, self.c2))
        }
    }
    /// "A1:C5", "A1", "A:C", "3:5" → rect.
    pub fn parse(text: &str) -> Option<Rect> {
        let t = text.trim().replace('$', "");
        let t = t.rsplit_once('!').map(|(_, r)| r.to_string()).unwrap_or(t);
        let (a, b) = t.split_once(':').unwrap_or((&t, &t));
        if let (Some((r1, c1)), Some((r2, c2))) = (parse_cell(a), parse_cell(b)) {
            return Some(Rect::new(r1, c1, r2, c2));
        }
        if let (Some(c1), Some(c2)) = (col_index(a), col_index(b)) {
            return Some(Rect::new(0, c1, MAX_ROWS - 1, c2));
        }
        if let (Ok(r1), Ok(r2)) = (a.parse::<u32>(), b.parse::<u32>()) {
            if r1 >= 1 && r2 >= 1 && r1 <= MAX_ROWS && r2 <= MAX_ROWS {
                return Some(Rect::new(r1 - 1, 0, r2 - 1, MAX_COLS - 1));
            }
        }
        None
    }
}

impl<'de> serde::Deserialize<'de> for Rect {
    /// `{ r1, c1, r2, c2 }` or "A1:C5".
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Rect, D::Error> {
        let v = serde_json::Value::deserialize(d)?;
        rect_from_json(&v).ok_or_else(|| serde::de::Error::custom("bad range"))
    }
}

pub fn rect_from_json(v: &serde_json::Value) -> Option<Rect> {
    match v {
        serde_json::Value::String(s) => Rect::parse(s),
        serde_json::Value::Object(o) => {
            let g = |k: &str| o.get(k).and_then(|x| x.as_f64()).map(|x| x.max(0.0) as u32);
            let r1 = g("r1").or_else(|| g("r"))?;
            let c1 = g("c1").or_else(|| g("c"))?;
            let r2 = g("r2").unwrap_or(r1);
            let c2 = g("c2").unwrap_or(c1);
            Some(Rect::new(r1, c1, r2.min(MAX_ROWS - 1), c2.min(MAX_COLS - 1)))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn columns() {
        assert_eq!(col_name(0), "A");
        assert_eq!(col_name(25), "Z");
        assert_eq!(col_name(26), "AA");
        assert_eq!(col_name(16383), "XFD");
        assert_eq!(col_index("XFD"), Some(16383));
        assert_eq!(col_index("XFE"), None);
        assert_eq!(parse_cell("$B$3"), Some((2, 1)));
        assert_eq!(Rect::parse("A1:C5"), Some(Rect::new(0, 0, 4, 2)));
        assert_eq!(Rect::parse("B:B").unwrap().r2, MAX_ROWS - 1);
    }
}
