//! Minimal DER writer and DER/BER reader.
//!
//! The reader accepts the BER forms found in the wild (indefinite lengths,
//! constructed OCTET STRINGs, non-minimal lengths) so it can read files made by
//! older toolkits; the writer always emits DER.

// ---------------------------------------------------------------- tags

pub const BOOLEAN: u8 = 0x01;
pub const INTEGER: u8 = 0x02;
pub const BIT_STRING: u8 = 0x03;
pub const OCTET_STRING: u8 = 0x04;
pub const NULL: u8 = 0x05;
pub const OID: u8 = 0x06;
pub const UTF8_STRING: u8 = 0x0C;
pub const PRINTABLE_STRING: u8 = 0x13;
pub const T61_STRING: u8 = 0x14;
pub const IA5_STRING: u8 = 0x16;
pub const UTC_TIME: u8 = 0x17;
pub const GENERALIZED_TIME: u8 = 0x18;
pub const UNIVERSAL_STRING: u8 = 0x1C;
pub const BMP_STRING: u8 = 0x1E;
pub const SEQUENCE: u8 = 0x30;
pub const SET: u8 = 0x31;

/// Context-specific tag `[n]`, constructed (EXPLICIT or IMPLICIT over a constructed type).
pub const fn ctx(n: u8) -> u8 {
    0xA0 | n
}

/// Context-specific tag `[n]`, primitive (IMPLICIT over a primitive type).
pub const fn ctx_prim(n: u8) -> u8 {
    0x80 | n
}

// ---------------------------------------------------------------- reader

/// One decoded element.
#[derive(Clone, Copy, Debug)]
pub struct Tlv<'a> {
    /// Identifier octet (class, constructed bit and tag number below 31).
    pub tag: u8,
    /// Content octets. For an indefinite length this excludes the end-of-contents marker.
    pub content: &'a [u8],
    /// The whole element: header, content and any end-of-contents marker.
    pub raw: &'a [u8],
}

impl<'a> Tlv<'a> {
    pub fn constructed(&self) -> bool {
        self.tag & 0x20 != 0
    }

    /// Reader over the children of a constructed element.
    pub fn reader(&self) -> Reader<'a> {
        Reader::new(self.content)
    }

    /// Fails unless the tag matches.
    pub fn expect(self, tag: u8) -> Result<Tlv<'a>, String> {
        if self.tag == tag {
            Ok(self)
        } else {
            Err(format!("DER: expected tag {:02X}, found {:02X}", tag, self.tag))
        }
    }

    /// OCTET STRING (or IMPLICIT-tagged equivalent) content; joins the chunks of a constructed one.
    pub fn octets(&self) -> Result<Vec<u8>, String> {
        if !self.constructed() {
            return Ok(self.content.to_vec());
        }
        let mut out = Vec::new();
        let mut r = self.reader();
        while !r.is_empty() {
            out.extend_from_slice(&r.next()?.octets()?);
        }
        Ok(out)
    }

    /// Dotted form of an OBJECT IDENTIFIER.
    pub fn oid(&self) -> Result<String, String> {
        if self.tag != OID {
            return Err("DER: expected OID".into());
        }
        oid_to_string(self.content)
    }

    /// INTEGER as a small non-negative number.
    pub fn small_uint(&self) -> Result<u64, String> {
        if self.tag != INTEGER || self.content.is_empty() || self.content.len() > 9 {
            return Err("DER: bad INTEGER".into());
        }
        if self.content[0] & 0x80 != 0 {
            return Err("DER: negative INTEGER".into());
        }
        let mut v: u64 = 0;
        for &b in self.content {
            v = v.checked_mul(256).ok_or("DER: INTEGER too large")? | b as u64;
        }
        Ok(v)
    }

    /// INTEGER magnitude without leading zero octets (big-endian).
    pub fn uint_bytes(&self) -> Result<&'a [u8], String> {
        if self.tag != INTEGER || self.content.is_empty() {
            return Err("DER: bad INTEGER".into());
        }
        let mut c = self.content;
        while c.len() > 1 && c[0] == 0 {
            c = &c[1..];
        }
        Ok(c)
    }

    /// Content of a BIT STRING without the unused-bits octet.
    pub fn bits(&self) -> Result<&'a [u8], String> {
        if self.tag != BIT_STRING || self.content.is_empty() {
            return Err("DER: bad BIT STRING".into());
        }
        Ok(&self.content[1..])
    }
}

/// Sequential reader over concatenated elements.
#[derive(Clone, Debug)]
pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Reader { data, pos: 0 }
    }

    pub fn is_empty(&self) -> bool {
        self.pos >= self.data.len()
    }

    /// Bytes not read yet.
    pub fn rest(&self) -> &'a [u8] {
        &self.data[self.pos.min(self.data.len())..]
    }

    /// Tag of the next element, if any.
    pub fn peek_tag(&self) -> Option<u8> {
        self.data.get(self.pos).copied()
    }

    /// Reads the next element.
    pub fn next(&mut self) -> Result<Tlv<'a>, String> {
        let (tlv, used) = parse(self.rest(), 0)?;
        self.pos += used;
        Ok(tlv)
    }

    /// Reads the next element and checks its tag.
    pub fn expect(&mut self, tag: u8) -> Result<Tlv<'a>, String> {
        self.next()?.expect(tag)
    }

    /// Reads the next element only when it has the given tag.
    pub fn optional(&mut self, tag: u8) -> Result<Option<Tlv<'a>>, String> {
        if self.peek_tag() == Some(tag) {
            Ok(Some(self.next()?))
        } else {
            Ok(None)
        }
    }
}

/// Parses the first element of `data`; trailing bytes (such as zero padding) are ignored.
pub fn parse_one(data: &[u8]) -> Result<Tlv<'_>, String> {
    Ok(parse(data, 0)?.0)
}

const MAX_DEPTH: usize = 64;

fn parse(data: &[u8], depth: usize) -> Result<(Tlv<'_>, usize), String> {
    if depth > MAX_DEPTH {
        return Err("DER: nesting too deep".into());
    }
    let short = || "DER: truncated".to_string();
    let tag = *data.first().ok_or_else(short)?;
    if tag & 0x1F == 0x1F {
        return Err("DER: high tag numbers are not supported".into());
    }
    let lb = *data.get(1).ok_or_else(short)?;
    let mut hdr = 2usize;
    if lb == 0x80 {
        // Indefinite length: children until the end-of-contents marker.
        if tag & 0x20 == 0 {
            return Err("DER: indefinite length on a primitive".into());
        }
        let mut pos = hdr;
        loop {
            let rest = data.get(pos..).ok_or_else(short)?;
            if rest.len() >= 2 && rest[0] == 0 && rest[1] == 0 {
                let content = &data[hdr..pos];
                let end = pos + 2;
                return Ok((Tlv { tag, content, raw: &data[..end] }, end));
            }
            if rest.is_empty() {
                return Err(short());
            }
            let (_, used) = parse(rest, depth + 1)?;
            pos += used;
        }
    }
    let len = if lb < 0x80 {
        lb as usize
    } else {
        let n = (lb & 0x7F) as usize;
        if n > 4 {
            return Err("DER: length too large".into());
        }
        let mut l = 0usize;
        for i in 0..n {
            l = (l << 8) | *data.get(2 + i).ok_or_else(short)? as usize;
        }
        hdr += n;
        l
    };
    let end = hdr.checked_add(len).ok_or_else(short)?;
    if end > data.len() {
        return Err(short());
    }
    Ok((Tlv { tag, content: &data[hdr..end], raw: &data[..end] }, end))
}

// ---------------------------------------------------------------- OIDs

pub fn oid_to_string(c: &[u8]) -> Result<String, String> {
    if c.is_empty() {
        return Err("DER: empty OID".into());
    }
    let mut arcs: Vec<u64> = Vec::new();
    let mut v: u64 = 0;
    for (i, &b) in c.iter().enumerate() {
        if v > (u64::MAX >> 7) {
            return Err("DER: OID arc too large".into());
        }
        v = (v << 7) | (b & 0x7F) as u64;
        if b & 0x80 == 0 {
            if arcs.is_empty() {
                let first = (v / 40).min(2);
                arcs.push(first);
                arcs.push(v - first * 40);
            } else {
                arcs.push(v);
            }
            v = 0;
        } else if i == c.len() - 1 {
            return Err("DER: truncated OID".into());
        }
    }
    Ok(arcs.iter().map(|a| a.to_string()).collect::<Vec<_>>().join("."))
}

/// Content octets of a dotted OID. Panics on a malformed literal (all callers pass constants).
pub fn oid_bytes(dotted: &str) -> Vec<u8> {
    let arcs: Vec<u64> = dotted.split('.').map(|a| a.parse().expect("OID literal")).collect();
    assert!(arcs.len() >= 2, "OID literal");
    let mut out = Vec::new();
    let mut push = |mut v: u64| {
        let mut tmp = vec![(v & 0x7F) as u8];
        v >>= 7;
        while v > 0 {
            tmp.push(0x80 | (v & 0x7F) as u8);
            v >>= 7;
        }
        tmp.reverse();
        out.extend(tmp);
    };
    push(arcs[0] * 40 + arcs[1]);
    for &a in &arcs[2..] {
        push(a);
    }
    out
}

// ---------------------------------------------------------------- writer

/// Encodes one element.
pub fn tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(content.len() + 6);
    out.push(tag);
    let n = content.len();
    if n < 0x80 {
        out.push(n as u8);
    } else {
        let bytes = (n as u64).to_be_bytes();
        let skip = bytes.iter().take_while(|&&b| b == 0).count();
        out.push(0x80 | (8 - skip) as u8);
        out.extend_from_slice(&bytes[skip..]);
    }
    out.extend_from_slice(content);
    out
}

/// Concatenates encoded children into one constructed element.
pub fn cons(tag: u8, parts: &[&[u8]]) -> Vec<u8> {
    tlv(tag, &parts.concat())
}

pub fn seq(parts: &[&[u8]]) -> Vec<u8> {
    cons(SEQUENCE, parts)
}

/// SET OF: children sorted by their encodings, as DER requires.
pub fn set_of(parts: &[&[u8]]) -> Vec<u8> {
    let mut v: Vec<&[u8]> = parts.to_vec();
    v.sort();
    cons(SET, &v)
}

pub fn oid(dotted: &str) -> Vec<u8> {
    tlv(OID, &oid_bytes(dotted))
}

pub fn null() -> Vec<u8> {
    vec![NULL, 0]
}

pub fn octets(b: &[u8]) -> Vec<u8> {
    tlv(OCTET_STRING, b)
}

pub fn boolean(v: bool) -> Vec<u8> {
    vec![BOOLEAN, 1, if v { 0xFF } else { 0 }]
}

/// INTEGER from a non-negative big-endian magnitude.
pub fn uint(be: &[u8]) -> Vec<u8> {
    let mut b = be;
    while b.len() > 1 && b[0] == 0 {
        b = &b[1..];
    }
    if b.is_empty() {
        return tlv(INTEGER, &[0]);
    }
    if b[0] & 0x80 != 0 {
        let mut c = Vec::with_capacity(b.len() + 1);
        c.push(0);
        c.extend_from_slice(b);
        tlv(INTEGER, &c)
    } else {
        tlv(INTEGER, b)
    }
}

pub fn small_int(v: u64) -> Vec<u8> {
    uint(&v.to_be_bytes())
}

/// BIT STRING with no unused bits.
pub fn bit_string(b: &[u8]) -> Vec<u8> {
    let mut c = Vec::with_capacity(b.len() + 1);
    c.push(0);
    c.extend_from_slice(b);
    tlv(BIT_STRING, &c)
}

pub fn utf8(s: &str) -> Vec<u8> {
    tlv(UTF8_STRING, s.as_bytes())
}

pub fn ia5(s: &str) -> Vec<u8> {
    tlv(IA5_STRING, s.as_bytes())
}

/// BMPString (UTF-16 big-endian).
pub fn bmp(s: &str) -> Vec<u8> {
    let b: Vec<u8> = s.encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
    tlv(BMP_STRING, &b)
}

/// AlgorithmIdentifier with optional parameters.
pub fn alg(dotted: &str, params: Option<&[u8]>) -> Vec<u8> {
    match params {
        Some(p) => seq(&[&oid(dotted), p]),
        None => seq(&[&oid(dotted)]),
    }
}

/// Decodes a directory string of any of the usual string types.
pub fn decode_string(t: &Tlv) -> Option<String> {
    let c = t.content;
    match t.tag {
        UTF8_STRING | PRINTABLE_STRING | IA5_STRING | 0x12 | 0x1A => Some(String::from_utf8_lossy(c).into_owned()),
        T61_STRING => Some(c.iter().map(|&b| b as char).collect()),
        BMP_STRING => {
            let u: Vec<u16> = c.chunks(2).filter(|p| p.len() == 2).map(|p| u16::from_be_bytes([p[0], p[1]])).collect();
            Some(String::from_utf16_lossy(&u))
        }
        UNIVERSAL_STRING => Some(
            c.chunks(4)
                .filter(|p| p.len() == 4)
                .filter_map(|p| char::from_u32(u32::from_be_bytes([p[0], p[1], p[2], p[3]])))
                .collect(),
        ),
        _ => None,
    }
}

// ---------------------------------------------------------------- time

/// Civil date of a Unix day number.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// (year, month, day, hour, minute, second) of a Unix time in UTC.
pub fn unix_to_parts(t: i64) -> (i64, u32, u32, u32, u32, u32) {
    let (y, mo, d) = civil_from_days(t.div_euclid(86_400));
    let s = t.rem_euclid(86_400);
    (y, mo, d, (s / 3600) as u32, (s / 60 % 60) as u32, (s % 60) as u32)
}

pub fn parts_to_unix(y: i64, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> i64 {
    days_from_civil(y, mo, d) * 86_400 + h as i64 * 3600 + mi as i64 * 60 + s as i64
}

/// X.509 / CMS Time: UTCTime through 2049, GeneralizedTime from 2050.
pub fn time(t: i64) -> Vec<u8> {
    let (y, mo, d, h, mi, s) = unix_to_parts(t);
    if (1950..2050).contains(&y) {
        tlv(UTC_TIME, format!("{:02}{:02}{:02}{:02}{:02}{:02}Z", y % 100, mo, d, h, mi, s).as_bytes())
    } else {
        tlv(GENERALIZED_TIME, format!("{:04}{:02}{:02}{:02}{:02}{:02}Z", y, mo, d, h, mi, s).as_bytes())
    }
}

/// Unix time of a UTCTime or GeneralizedTime (fractions dropped, offsets applied).
pub fn parse_time(t: &Tlv) -> Result<i64, String> {
    let s = std::str::from_utf8(t.content).map_err(|_| "DER: bad time")?;
    let bad = || "DER: bad time".to_string();
    let num = |a: &str| a.parse::<i64>().map_err(|_| bad());
    let (year, rest) = match t.tag {
        UTC_TIME => {
            let yy = num(s.get(0..2).ok_or_else(bad)?)?;
            (if yy < 50 { 2000 + yy } else { 1900 + yy }, &s[2..])
        }
        GENERALIZED_TIME => (num(s.get(0..4).ok_or_else(bad)?)?, &s[4..]),
        _ => return Err(bad()),
    };
    let field = |i: usize| -> Result<i64, String> { num(rest.get(i..i + 2).ok_or_else(bad)?) };
    let (mo, d, h, mi) = (field(0)?, field(2)?, field(4)?, field(6)?);
    let mut idx = 8;
    let mut sec = 0;
    if rest.len() >= 10 && rest.as_bytes()[8].is_ascii_digit() {
        sec = field(8)?;
        idx = 10;
    }
    let mut tail = &rest[idx..];
    if let Some(stripped) = tail.strip_prefix(['.', ',']) {
        let n = stripped.bytes().take_while(|b| b.is_ascii_digit()).count();
        tail = &stripped[n..];
    }
    let mut offset = 0;
    if tail.len() >= 5 && (tail.starts_with('+') || tail.starts_with('-')) {
        let oh = num(&tail[1..3])?;
        let om = num(&tail[3..5])?;
        offset = (oh * 3600 + om * 60) * if tail.starts_with('-') { -1 } else { 1 };
    }
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || sec > 60 {
        return Err(bad());
    }
    Ok(parts_to_unix(year, mo as u32, d as u32, h as u32, mi as u32, sec as u32) - offset)
}

/// ISO 8601 UTC form, e.g. `2024-01-02T03:04:05Z`.
pub fn iso(t: i64) -> String {
    let (y, mo, d, h, mi, s) = unix_to_parts(t);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", y, mo, d, h, mi, s)
}
