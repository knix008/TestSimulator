//! The records of a binary workbook part: a number, a size and bytes.

/// The records of a part, in order. A damaged tail ends the list.
pub struct Records<'a> {
    data: &'a [u8],
}

pub fn records(data: &[u8]) -> Records<'_> {
    Records { data }
}

impl<'a> Iterator for Records<'a> {
    type Item = (u32, &'a [u8]);
    fn next(&mut self) -> Option<Self::Item> {
        let d = self.data;
        let mut p = 1;
        let mut id = *d.first()? as u32;
        if id & 0x80 != 0 {
            id = (id & 0x7F) | ((*d.get(1)? as u32 & 0x7F) << 7);
            p = 2;
        }
        let mut n = 0usize;
        for i in 0..4 {
            let b = *d.get(p)? as usize;
            p += 1;
            n |= (b & 0x7F) << (7 * i);
            if b & 0x80 == 0 {
                break;
            }
        }
        let end = (p + n).min(d.len());
        self.data = &d[end..];
        Some((id, &d[p..end]))
    }
}

/// Reads the fields of a record; what lies behind its end reads as zero.
pub struct Cur<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Cur<'a> {
    pub fn new(b: &'a [u8]) -> Cur<'a> {
        Cur { b, p: 0 }
    }
    pub fn take(&mut self, n: usize) -> &'a [u8] {
        let a = self.p.min(self.b.len());
        let e = a.saturating_add(n).min(self.b.len());
        self.p = e;
        &self.b[a..e]
    }
    fn fixed<const N: usize>(&mut self) -> [u8; N] {
        let mut out = [0; N];
        let t = self.take(N);
        out[..t.len()].copy_from_slice(t);
        out
    }
    pub fn u8(&mut self) -> u8 {
        self.fixed::<1>()[0]
    }
    pub fn u16(&mut self) -> u16 {
        u16::from_le_bytes(self.fixed())
    }
    pub fn u32(&mut self) -> u32 {
        u32::from_le_bytes(self.fixed())
    }
    pub fn i32(&mut self) -> i32 {
        i32::from_le_bytes(self.fixed())
    }
    pub fn f64(&mut self) -> f64 {
        f64::from_le_bytes(self.fixed())
    }
    pub fn left(&self) -> usize {
        self.b.len() - self.p.min(self.b.len())
    }
    /// `n` characters.
    pub fn chars(&mut self, n: usize) -> String {
        let t = self.take(n.saturating_mul(2));
        String::from_utf16_lossy(&t.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>())
    }
    /// A text, or None for "no text".
    pub fn text(&mut self) -> Option<String> {
        if self.left() < 4 {
            self.p = self.b.len();
            return None;
        }
        match self.u32() {
            u32::MAX => None,
            n => Some(self.chars(n as usize)),
        }
    }
    pub fn string(&mut self) -> String {
        self.text().unwrap_or_default()
    }
}

/// The bytes of a record being made.
#[derive(Default, Clone)]
pub struct Body(pub Vec<u8>);

impl Body {
    pub fn new() -> Body {
        Body::default()
    }
    pub fn u8(mut self, v: u8) -> Body {
        self.0.push(v);
        self
    }
    pub fn u16(mut self, v: u16) -> Body {
        self.0.extend(v.to_le_bytes());
        self
    }
    pub fn u32(mut self, v: u32) -> Body {
        self.0.extend(v.to_le_bytes());
        self
    }
    pub fn f64(mut self, v: f64) -> Body {
        self.0.extend(v.to_le_bytes());
        self
    }
    pub fn bytes(mut self, v: &[u8]) -> Body {
        self.0.extend(v);
        self
    }
    pub fn text(mut self, s: &str) -> Body {
        let units: Vec<u16> = s.encode_utf16().collect();
        self.0.extend((units.len() as u32).to_le_bytes());
        self.0.extend(units.iter().flat_map(|u| u.to_le_bytes()));
        self
    }
    /// "No text" when there is none.
    pub fn maybe(self, s: Option<&str>) -> Body {
        match s {
            Some(s) => self.text(s),
            None => self.u32(u32::MAX),
        }
    }
    /// A formula: its tokens and what belongs to them.
    pub fn formula(self, f: &super::formula::Tokens) -> Body {
        self.u32(f.rgce.len() as u32).bytes(&f.rgce).u32(f.rgcb.len() as u32).bytes(&f.rgcb)
    }
}

/// A part being made.
#[derive(Default)]
pub struct Part(pub Vec<u8>);

impl Part {
    pub fn add(&mut self, id: u32, body: Body) {
        self.raw(id, &body.0);
    }
    /// A record without a body.
    pub fn mark(&mut self, id: u32) {
        self.raw(id, &[]);
    }
    pub fn raw(&mut self, id: u32, body: &[u8]) {
        if id < 0x80 {
            self.0.push(id as u8);
        } else {
            self.0.extend([(id & 0x7F) as u8 | 0x80, (id >> 7) as u8]);
        }
        let mut n = body.len();
        loop {
            let b = (n & 0x7F) as u8;
            n >>= 7;
            if n == 0 {
                self.0.push(b);
                break;
            }
            self.0.push(b | 0x80);
        }
        self.0.extend(body);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_go_round() {
        let mut p = Part::default();
        p.mark(131);
        p.add(19, Body::new().u8(0).text("가나 ab"));
        p.add(660, Body::new().bytes(&[7; 300]));
        let list: Vec<(u32, usize)> = records(&p.0).map(|(i, b)| (i, b.len())).collect();
        assert_eq!(list, [(131, 0), (19, 15), (660, 300)]);
        let (_, b) = records(&p.0).nth(1).unwrap();
        let mut c = Cur::new(&b[1..]);
        assert_eq!(c.text().as_deref(), Some("가나 ab"));
        assert_eq!((c.text(), c.u32(), c.f64()), (None, 0, 0.0));
        assert_eq!(records(&[0x83]).count(), 0);
    }
}
