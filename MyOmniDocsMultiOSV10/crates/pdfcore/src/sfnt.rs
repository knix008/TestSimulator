//! Reading TrueType / OpenType fonts (single files and collections) and writing subsets of them for
//! embedding: the glyphs a document uses, nothing else. Outlines in `glyf` are subset (composite
//! glyphs keep their parts); fonts with `CFF ` outlines are embedded whole.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

fn u16_at(b: &[u8], o: usize) -> u16 {
    b.get(o..o + 2).map(|s| u16::from_be_bytes([s[0], s[1]])).unwrap_or(0)
}
fn i16_at(b: &[u8], o: usize) -> i16 {
    u16_at(b, o) as i16
}
fn u32_at(b: &[u8], o: usize) -> u32 {
    b.get(o..o + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}

/// One face of a font file.
pub struct Face {
    data: Arc<Vec<u8>>,
    /// Which face of the file this is.
    pub index: u32,
    tables: Vec<([u8; 4], usize, usize)>,
    pub units: u16,
    pub num_glyphs: u16,
    n_hmetrics: u16,
    long_loca: bool,
    cmap: Option<(usize, u16)>,
    pub cff: bool,
    pub ps_name: String,
    pub family: String,
    pub ascent: i16,
    pub descent: i16,
    pub cap_height: i16,
    pub bbox: [i16; 4],
    pub italic_angle: f64,
    pub weight: u16,
    pub italic: bool,
    pub fixed_pitch: bool,
    /// Panose serif style (11..=13 sans serif), 0 when unknown.
    pub serif_style: u8,
}

impl Face {
    /// Parse face `index` of a font file (a collection holds several).
    pub fn parse(data: Arc<Vec<u8>>, index: u32) -> Option<Face> {
        let d = &data[..];
        let base = if d.get(0..4)? == b"ttcf" {
            let n = u32_at(d, 8);
            if index >= n {
                return None;
            }
            u32_at(d, 12 + 4 * index as usize) as usize
        } else {
            0
        };
        let ver = u32_at(d, base);
        if ver != 0x0001_0000 && ver != u32::from_be_bytes(*b"OTTO") && ver != u32::from_be_bytes(*b"true") {
            return None;
        }
        let nt = u16_at(d, base + 4) as usize;
        let mut tables = Vec::with_capacity(nt);
        for i in 0..nt {
            let r = base + 12 + 16 * i;
            let tag: [u8; 4] = d.get(r..r + 4)?.try_into().ok()?;
            let off = u32_at(d, r + 8) as usize;
            let len = u32_at(d, r + 12) as usize;
            if off.checked_add(len)? > d.len() {
                continue;
            }
            tables.push((tag, off, len));
        }
        let tb = |tag: &[u8; 4]| tables.iter().find(|t| &t.0 == tag).map(|t| &d[t.1..t.1 + t.2]);
        let mut f = Face {
            index,
            data: data.clone(),
            tables: tables.clone(),
            units: 1000,
            num_glyphs: 0,
            n_hmetrics: 0,
            long_loca: false,
            cmap: None,
            cff: false,
            ps_name: String::new(),
            family: String::new(),
            ascent: 800,
            descent: -200,
            cap_height: 700,
            bbox: [0, -200, 1000, 800],
            italic_angle: 0.0,
            weight: 400,
            italic: false,
            fixed_pitch: false,
            serif_style: 0,
        };
        let head = tb(b"head")?;
        f.units = u16_at(head, 18).max(16);
        f.bbox = [i16_at(head, 36), i16_at(head, 38), i16_at(head, 40), i16_at(head, 42)];
        f.long_loca = i16_at(head, 50) != 0;
        f.num_glyphs = u16_at(tb(b"maxp")?, 4);
        let hhea = tb(b"hhea")?;
        f.ascent = i16_at(hhea, 4);
        f.descent = i16_at(hhea, 6);
        f.n_hmetrics = u16_at(hhea, 34).max(1);
        f.cff = tb(b"CFF ").is_some() || tb(b"CFF2").is_some();
        if !f.cff && (tb(b"glyf").is_none() || tb(b"loca").is_none()) {
            return None;
        }
        if let Some(os2) = tb(b"OS/2") {
            f.weight = u16_at(os2, 4);
            f.serif_style = os2.get(33).copied().unwrap_or(0);
            if os2.len() >= 72 {
                let (a, dsc) = (i16_at(os2, 68), i16_at(os2, 70));
                if a > 0 {
                    f.ascent = a;
                    f.descent = dsc;
                }
            }
            if u16_at(os2, 0) >= 2 && os2.len() >= 90 {
                f.cap_height = i16_at(os2, 88);
            }
            f.italic = u16_at(os2, 62) & 1 != 0;
        }
        if f.cap_height <= 0 {
            f.cap_height = (f.ascent as f64 * 0.7) as i16;
        }
        if let Some(post) = tb(b"post") {
            f.italic_angle = i32::from_be_bytes([post[4], post[5], post[6], post[7]]) as f64 / 65536.0;
            f.fixed_pitch = u32_at(post, 12) != 0;
        }
        f.cmap = f.find_cmap();
        f.ps_name = f.name(6).map(|s| s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect()).unwrap_or_default();
        f.family = f.name(16).or_else(|| f.name(1)).unwrap_or_default();
        if f.ps_name.is_empty() {
            f.ps_name = f.family.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        }
        if f.ps_name.is_empty() {
            f.ps_name = "Font".into();
        }
        Some(f)
    }

    fn table(&self, tag: &[u8; 4]) -> Option<&[u8]> {
        self.tables.iter().find(|t| &t.0 == tag).map(|t| &self.data[t.1..t.1 + t.2])
    }

    fn name(&self, id: u16) -> Option<String> {
        name_in(self.table(b"name")?, id)
    }

    fn find_cmap(&self) -> Option<(usize, u16)> {
        let t = self.table(b"cmap")?;
        let start = self.tables.iter().find(|t| &t.0 == b"cmap")?.1;
        pick_cmap(t).map(|(o, f)| (start + o, f))
    }

    /// The whole font file.
    pub fn file(&self) -> Arc<Vec<u8>> {
        self.data.clone()
    }

    /// The glyph shown for `c` (0 when the font has none).
    pub fn gid(&self, c: char) -> u16 {
        let Some((off, fmt)) = self.cmap else { return 0 };
        let g = cmap_lookup(&self.data[off..], fmt, c as u32);
        if g < self.num_glyphs as u32 {
            g as u16
        } else {
            0
        }
    }

    /// Whether every non-space character of `s` has a glyph.
    pub fn covers(&self, s: &str) -> bool {
        s.chars().filter(|c| !c.is_whitespace() && !c.is_control()).all(|c| self.gid(c) != 0)
    }

    /// Advance width of a glyph in font units.
    pub fn advance(&self, gid: u16) -> u16 {
        let Some(h) = self.table(b"hmtx") else { return self.units / 2 };
        let i = gid.min(self.n_hmetrics - 1) as usize;
        u16_at(h, 4 * i)
    }

    /// Advance in 1/1000 em.
    pub fn width(&self, gid: u16) -> f64 {
        self.advance(gid) as f64 * 1000.0 / self.units as f64
    }

    fn lsb(&self, gid: u16) -> i16 {
        let Some(h) = self.table(b"hmtx") else { return 0 };
        let nh = self.n_hmetrics as usize;
        let g = gid as usize;
        if g < nh {
            i16_at(h, 4 * g + 2)
        } else {
            i16_at(h, 4 * nh + 2 * (g - nh))
        }
    }

    fn glyph(&self, gid: u16) -> &[u8] {
        let (Some(loca), Some(glyf)) = (self.table(b"loca"), self.table(b"glyf")) else { return &[] };
        let g = gid as usize;
        let (a, b) = if self.long_loca {
            (u32_at(loca, 4 * g) as usize, u32_at(loca, 4 * g + 4) as usize)
        } else {
            (u16_at(loca, 2 * g) as usize * 2, u16_at(loca, 2 * g + 2) as usize * 2)
        };
        if a >= b || b > glyf.len() {
            return &[];
        }
        &glyf[a..b]
    }

    /// Glyphs a composite glyph is built from.
    fn components(&self, gid: u16) -> Vec<u16> {
        let g = self.glyph(gid);
        let mut out = Vec::new();
        if g.len() < 10 || i16_at(g, 0) >= 0 {
            return out;
        }
        let mut p = 10;
        loop {
            if p + 4 > g.len() {
                break;
            }
            let flags = u16_at(g, p);
            out.push(u16_at(g, p + 2));
            p += 4;
            p += if flags & 1 != 0 { 4 } else { 2 };
            if flags & 0x8 != 0 {
                p += 2;
            } else if flags & 0x40 != 0 {
                p += 4;
            } else if flags & 0x80 != 0 {
                p += 8;
            }
            if flags & 0x20 == 0 {
                break;
            }
        }
        out
    }

    /// A font file holding only `gids` (glyph numbers stay the same, so text written with the
    /// original numbers shows with the subset). With `cmap`, a Windows Unicode character map for those
    /// characters is added (fonts used with a simple encoding need one). The glyphs of fonts with CFF
    /// outlines become TrueType ones (cffglyph.rs).
    pub fn subset(&self, gids: &BTreeSet<u16>, cmap: Option<&BTreeMap<char, u16>>) -> Vec<u8> {
        let turned = if self.cff { ttf_parser::Face::parse(&self.data, self.index).ok() } else { None };
        let mut all: BTreeSet<u16> = gids.iter().copied().filter(|&g| g < self.num_glyphs).collect();
        all.insert(0);
        let mut todo: Vec<u16> = all.iter().copied().collect();
        while let Some(g) = todo.pop() {
            for c in self.components(g) {
                if c < self.num_glyphs && all.insert(c) {
                    todo.push(c);
                }
            }
        }
        let count = all.iter().next_back().copied().unwrap_or(0) as usize + 1;
        let mut glyf = Vec::new();
        let (mut most_points, mut most_contours) = (0, 0);
        let mut left: BTreeMap<u16, i16> = BTreeMap::new();
        let mut offsets = Vec::with_capacity(count + 1);
        for g in 0..count {
            offsets.push(glyf.len());
            if all.contains(&(g as u16)) {
                match &turned {
                    Some(face) => {
                        let one = crate::cffglyph::glyph(face, g as u16);
                        glyf.extend_from_slice(&one.data);
                        left.insert(g as u16, one.x_min);
                        (most_points, most_contours) = (one.points.max(most_points), one.contours.max(most_contours));
                    }
                    None => glyf.extend_from_slice(self.glyph(g as u16)),
                }
                while glyf.len() % 4 != 0 {
                    glyf.push(0);
                }
            }
        }
        offsets.push(glyf.len());
        let long = glyf.len() > 0x1fffe;
        let mut loca = Vec::new();
        for &o in &offsets {
            if long {
                loca.extend_from_slice(&(o as u32).to_be_bytes());
            } else {
                loca.extend_from_slice(&((o / 2) as u16).to_be_bytes());
            }
        }
        let mut hmtx = Vec::with_capacity(count * 4);
        for g in 0..count {
            let used = all.contains(&(g as u16));
            hmtx.extend_from_slice(&self.advance(g as u16).to_be_bytes());
            hmtx.extend_from_slice(&(if used { left.get(&(g as u16)).copied().unwrap_or_else(|| self.lsb(g as u16)) } else { 0 }).to_be_bytes());
        }
        let mut head = self.table(b"head").unwrap_or(&[]).to_vec();
        if head.len() >= 54 {
            head[8..12].copy_from_slice(&[0; 4]);
            head[50..52].copy_from_slice(&(long as i16).to_be_bytes());
        }
        let mut hhea = self.table(b"hhea").unwrap_or(&[]).to_vec();
        if hhea.len() >= 36 {
            hhea[34..36].copy_from_slice(&(count as u16).to_be_bytes());
        }
        let mut maxp = self.table(b"maxp").unwrap_or(&[]).to_vec();
        if turned.is_some() {
            // (The table of CFF fonts says no more than how many glyphs there are.)
            maxp = 0x0001_0000u32.to_be_bytes().to_vec();
            for v in [0, most_points, most_contours, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0] {
                maxp.extend_from_slice(&(v as u16).to_be_bytes());
            }
        }
        if maxp.len() >= 6 {
            maxp[4..6].copy_from_slice(&(count as u16).to_be_bytes());
        }
        let mut tabs = vec![
            (*b"head", head),
            (*b"hhea", hhea),
            (*b"maxp", maxp),
            (*b"hmtx", hmtx),
            (*b"loca", loca),
            (*b"glyf", glyf),
        ];
        for tag in [b"cvt ", b"fpgm", b"prep", b"OS/2", b"post"] {
            if let Some(t) = self.table(tag) {
                let mut t = t.to_vec();
                if tag == b"post" && t.len() >= 32 {
                    // Version 3: no glyph names (they would list glyphs that are gone).
                    t.truncate(32);
                    t[0..4].copy_from_slice(&0x0003_0000u32.to_be_bytes());
                }
                tabs.push((*tag, t));
            }
        }
        if let Some(map) = cmap {
            tabs.push((*b"cmap", cmap_format4(map)));
        }
        if let Some(nm) = self.table(b"name") {
            tabs.push((*b"name", nm.to_vec()));
        }
        write_sfnt(0x0001_0000, tabs)
    }
}

/// A name (1 family, 6 PostScript name, 16 typographic family) from a name table, English first.
pub fn name_in(t: &[u8], id: u16) -> Option<String> {
    let count = u16_at(t, 2) as usize;
    let strings = u16_at(t, 4) as usize;
    let mut best: Option<(u8, String)> = None;
    for i in 0..count {
        let r = 6 + 12 * i;
        let (pid, eid, lang, nid) = (u16_at(t, r), u16_at(t, r + 2), u16_at(t, r + 4), u16_at(t, r + 6));
        if nid != id {
            continue;
        }
        let (len, off) = (u16_at(t, r + 8) as usize, u16_at(t, r + 10) as usize);
        let Some(raw) = t.get(strings + off..strings + off + len) else { continue };
        let (rank, s) = match (pid, eid) {
            (3, 1) | (3, 10) | (0, _) => {
                let u: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                (if pid == 3 && lang == 0x409 { 3 } else { 2 }, String::from_utf16_lossy(&u))
            }
            (1, 0) => (1, raw.iter().map(|&b| b as char).collect()),
            _ => continue,
        };
        if best.as_ref().is_none_or(|b| rank > b.0) {
            best = Some((rank, s));
        }
    }
    best.map(|b| b.1)
}

/// The best Unicode subtable of a cmap table: (offset in the table, format).
pub fn pick_cmap(t: &[u8]) -> Option<(usize, u16)> {
    let n = u16_at(t, 2) as usize;
    let mut best: Option<(u8, usize, u16)> = None;
    for i in 0..n {
        let r = 4 + 8 * i;
        let (pid, eid, off) = (u16_at(t, r), u16_at(t, r + 2), u32_at(t, r + 4) as usize);
        let fmt = u16_at(t, off);
        let rank = match (pid, eid, fmt) {
            (3, 10, 12) | (0, 4, 12) | (0, 6, 12) => 4,
            (3, 1, 4) | (0, 3, 4) | (0, 1, 4) | (0, 0, 4) => 3,
            (3, 1, 12) => 3,
            (3, 0, 4) => 1,
            _ => 0,
        };
        if rank > 0 && best.is_none_or(|b| rank > b.0) {
            best = Some((rank, off, fmt));
        }
    }
    best.map(|b| (b.1, b.2))
}

/// Glyph number of code point `cp` in a cmap subtable (format 4 or 12).
pub fn cmap_lookup(t: &[u8], fmt: u16, cp: u32) -> u32 {
    match fmt {
        4 => {
            if cp > 0xffff {
                return 0;
            }
            let segs = u16_at(t, 6) as usize / 2;
            let ends = 14;
            let starts = ends + 2 * segs + 2;
            let deltas = starts + 2 * segs;
            let ranges = deltas + 2 * segs;
            // Binary search on end codes.
            let (mut lo, mut hi) = (0usize, segs);
            while lo < hi {
                let mid = (lo + hi) / 2;
                if (u16_at(t, ends + 2 * mid) as u32) < cp {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            if lo >= segs {
                return 0;
            }
            let i = lo;
            let start = u16_at(t, starts + 2 * i) as u32;
            if cp < start {
                return 0;
            }
            let delta = u16_at(t, deltas + 2 * i);
            let ro = u16_at(t, ranges + 2 * i) as usize;
            if ro == 0 {
                return (cp as u16).wrapping_add(delta) as u32;
            }
            let at = ranges + 2 * i + ro + 2 * (cp - start) as usize;
            let g = u16_at(t, at);
            if g == 0 {
                0
            } else {
                g.wrapping_add(delta) as u32
            }
        }
        12 => {
            let n = u32_at(t, 12) as usize;
            let (mut lo, mut hi) = (0usize, n);
            while lo < hi {
                let mid = (lo + hi) / 2;
                let r = 16 + 12 * mid;
                let (s, e) = (u32_at(t, r), u32_at(t, r + 4));
                if cp < s {
                    hi = mid;
                } else if cp > e {
                    lo = mid + 1;
                } else {
                    let g = u32_at(t, r + 8) + (cp - s);
                    return g;
                }
            }
            0
        }
        _ => 0,
    }
}

/// A cmap table with one Windows Unicode (3,1) format 4 subtable.
fn cmap_format4(map: &BTreeMap<char, u16>) -> Vec<u8> {
    let mut segs: Vec<(u16, u16, Vec<u16>)> = Vec::new();
    for (&c, &g) in map {
        let cp = c as u32;
        if cp > 0xfffe {
            continue;
        }
        let cp = cp as u16;
        match segs.last_mut() {
            Some(s) if s.1 + 1 == cp => {
                s.1 = cp;
                s.2.push(g);
            }
            _ => segs.push((cp, cp, vec![g])),
        }
    }
    segs.push((0xffff, 0xffff, vec![0]));
    let n = segs.len();
    let mut ends = Vec::new();
    let mut starts = Vec::new();
    let mut deltas = Vec::new();
    let mut ranges = Vec::new();
    let mut glyphs: Vec<u16> = Vec::new();
    for (i, (s, e, gs)) in segs.iter().enumerate() {
        ends.push(*e);
        starts.push(*s);
        if *s == 0xffff {
            deltas.push(1u16);
            ranges.push(0u16);
        } else {
            deltas.push(0);
            // Offset from this rangeOffset entry to its glyphs in the array after the ranges.
            ranges.push((2 * (n - i) + 2 * glyphs.len()) as u16);
            glyphs.extend_from_slice(gs);
        }
    }
    let mut sub = Vec::new();
    let len = 16 + 8 * n + 2 * glyphs.len();
    let mut e = 1usize;
    let mut log = 0u16;
    while e * 2 <= n {
        e *= 2;
        log += 1;
    }
    for v in [4u16, len as u16, 0, (2 * n) as u16, (2 * e) as u16, log, (2 * n - 2 * e) as u16] {
        sub.extend_from_slice(&v.to_be_bytes());
    }
    for v in &ends {
        sub.extend_from_slice(&v.to_be_bytes());
    }
    sub.extend_from_slice(&[0, 0]);
    for list in [&starts, &deltas, &ranges, &glyphs] {
        for v in list.iter() {
            sub.extend_from_slice(&v.to_be_bytes());
        }
    }
    let mut t = Vec::new();
    for v in [0u16, 1, 3, 1] {
        t.extend_from_slice(&v.to_be_bytes());
    }
    t.extend_from_slice(&12u32.to_be_bytes());
    t.extend_from_slice(&sub);
    t
}

fn checksum(b: &[u8]) -> u32 {
    let mut s = 0u32;
    for c in b.chunks(4) {
        let mut w = [0u8; 4];
        w[..c.len()].copy_from_slice(c);
        s = s.wrapping_add(u32::from_be_bytes(w));
    }
    s
}

fn write_sfnt(version: u32, mut tabs: Vec<([u8; 4], Vec<u8>)>) -> Vec<u8> {
    tabs.sort_by(|a, b| a.0.cmp(&b.0));
    let n = tabs.len();
    let mut e = 1usize;
    let mut log = 0u16;
    while e * 2 <= n {
        e *= 2;
        log += 1;
    }
    let mut out = Vec::new();
    out.extend_from_slice(&version.to_be_bytes());
    for v in [n as u16, (e * 16) as u16, log, (n * 16 - e * 16) as u16] {
        out.extend_from_slice(&v.to_be_bytes());
    }
    let mut off = 12 + 16 * n;
    let mut head_at = None;
    for (tag, b) in &tabs {
        out.extend_from_slice(tag);
        out.extend_from_slice(&checksum(b).to_be_bytes());
        out.extend_from_slice(&(off as u32).to_be_bytes());
        out.extend_from_slice(&(b.len() as u32).to_be_bytes());
        if tag == b"head" {
            head_at = Some(off);
        }
        off += b.len().div_ceil(4) * 4;
    }
    for (_, b) in &tabs {
        out.extend_from_slice(b);
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }
    if let Some(h) = head_at.filter(|h| h + 12 <= out.len()) {
        let adj = 0xB1B0_AFBAu32.wrapping_sub(checksum(&out));
        out[h + 8..h + 12].copy_from_slice(&adj.to_be_bytes());
    }
    out
}

/// Number of faces in a font file (1 for a single font).
pub fn face_count(data: &[u8]) -> u32 {
    if data.get(0..4) == Some(b"ttcf") {
        u32_at(data, 8)
    } else {
        1
    }
}
