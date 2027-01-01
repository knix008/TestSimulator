//! Text formatting of legacy presentations: the paragraph and character exceptions, the master's
//! text styles, rulers and automatic numbers, resolved level by level.

use crate::ppt::{i16le, u16le, u32le};
use std::collections::HashMap;

/// A paragraph's formatting as far as a record says it.
#[derive(Clone, Default, Debug)]
pub struct Pf {
    pub bullet: Option<bool>,
    pub has_font: Option<bool>,
    pub has_color: Option<bool>,
    pub has_size: Option<bool>,
    pub ch: Option<u16>,
    pub font: Option<u16>,
    pub size: Option<i16>,
    pub color: Option<u32>,
    pub align: Option<u16>,
    pub line: Option<i16>,
    pub before: Option<i16>,
    pub after: Option<i16>,
    pub margin: Option<i16>,
    pub indent: Option<i16>,
    pub tabs: Option<Vec<(i16, u16)>>,
}

/// A run's formatting as far as a record says it; `bits` holds bold, italic, underline, shadow, emboss.
#[derive(Clone, Default, Debug)]
pub struct Cf {
    pub mask: u16,
    pub bits: u16,
    pub font: Option<u16>,
    pub ea: Option<u16>,
    pub size: Option<u16>,
    pub color: Option<u32>,
    pub position: Option<i16>,
}

/// An automatic number: its scheme and its first number.
pub type Number = (u16, u16);

impl Pf {
    /// Reads the record from `i` on; `i` ends behind it.
    pub fn read(d: &[u8], i: &mut usize) -> Pf {
        let m = u32le(d, *i);
        *i += 4;
        let mut p = Pf::default();
        let mut word = |on: bool| {
            on.then(|| {
                *i += 2;
                u16le(d, *i - 2)
            })
        };
        if let Some(f) = word(m & 0x0F != 0) {
            let flag = |b: u32| (m & b != 0).then_some(u32::from(f) & b != 0);
            (p.bullet, p.has_font, p.has_color, p.has_size) = (flag(1), flag(2), flag(4), flag(8));
        }
        p.ch = word(m & 0x80 != 0);
        p.font = word(m & 0x10 != 0);
        p.size = word(m & 0x40 != 0).map(|v| v as i16);
        if m & 0x20 != 0 {
            p.color = Some(u32::from(word(true).unwrap_or(0)) | u32::from(word(true).unwrap_or(0)) << 16);
        }
        p.align = word(m & 0x800 != 0);
        let mut short = |b: u32| word(m & b != 0).map(|v| v as i16);
        p.line = short(0x1000);
        p.before = short(0x2000);
        p.after = short(0x4000);
        p.margin = short(0x100);
        p.indent = short(0x400);
        short(0x8000);
        if m & 0x0010_0000 != 0 {
            p.tabs = Some(tabs(d, i));
        }
        for b in [0x1_0000, 0xE_0000, 0x20_0000] {
            if m & b != 0 {
                *i += 2;
            }
        }
        *i = (*i).min(d.len());
        p
    }

    /// This formatting, and where it says nothing, the other.
    pub fn over(&self, base: &Pf) -> Pf {
        Pf {
            bullet: self.bullet.or(base.bullet),
            has_font: self.has_font.or(base.has_font),
            has_color: self.has_color.or(base.has_color),
            has_size: self.has_size.or(base.has_size),
            ch: self.ch.or(base.ch),
            font: self.font.or(base.font),
            size: self.size.or(base.size),
            color: self.color.or(base.color),
            align: self.align.or(base.align),
            line: self.line.or(base.line),
            before: self.before.or(base.before),
            after: self.after.or(base.after),
            margin: self.margin.or(base.margin),
            indent: self.indent.or(base.indent),
            tabs: self.tabs.clone().or_else(|| base.tabs.clone()),
        }
    }
}

fn tabs(d: &[u8], i: &mut usize) -> Vec<(i16, u16)> {
    let n = usize::from(u16le(d, *i));
    *i += 2;
    let list = (0..n.min(d.len() / 4)).map(|k| (i16le(d, *i + k * 4), u16le(d, *i + k * 4 + 2))).collect();
    *i += n * 4;
    list
}

impl Cf {
    pub fn read(d: &[u8], i: &mut usize) -> Cf {
        let m = u32le(d, *i);
        *i += 4;
        let mut word = |on: bool| {
            on.then(|| {
                *i += 2;
                u16le(d, *i - 2)
            })
        };
        let mut c = Cf { mask: m as u16, ..Default::default() };
        c.bits = word(m & 0x3EB7 != 0).unwrap_or(0);
        c.font = word(m & 0x1_0000 != 0);
        c.ea = word(m & 0x20_0000 != 0);
        word(m & 0x40_0000 != 0);
        word(m & 0x80_0000 != 0);
        c.size = word(m & 0x2_0000 != 0);
        if m & 0x4_0000 != 0 {
            c.color = Some(u32::from(word(true).unwrap_or(0)) | u32::from(word(true).unwrap_or(0)) << 16);
        }
        c.position = word(m & 0x8_0000 != 0).map(|v| v as i16);
        *i = (*i).min(d.len());
        c
    }

    pub fn over(&self, base: &Cf) -> Cf {
        Cf {
            mask: self.mask | base.mask,
            bits: (self.bits & self.mask) | (base.bits & base.mask & !self.mask),
            font: self.font.or(base.font),
            ea: self.ea.or(base.ea),
            size: self.size.or(base.size),
            color: self.color.or(base.color),
            position: self.position.or(base.position),
        }
    }

    pub fn on(&self, bit: u16) -> bool {
        self.bits & self.mask & bit != 0
    }
    /// Which entry of the shape's further formatting (automatic numbers) the run uses.
    pub fn more(&self) -> Option<usize> {
        (self.mask & 0x3C00 != 0).then_some(usize::from(self.bits >> 10 & 0x0F))
    }
}

/// The text styles of a master: by text type, level by level.
#[derive(Clone, Default)]
pub struct Styles(HashMap<u32, Vec<(Pf, Cf)>>, (Pf, Cf));

impl Styles {
    /// What text looks like that no style says anything about.
    pub fn set_default(&mut self, pf: Pf, cf: Cf) {
        self.1 = (pf, cf);
    }

    /// A TextMasterStyleAtom.
    pub fn add(&mut self, kind: u32, d: &[u8]) {
        let levels = u16le(d, 0).min(9);
        let mut i = 2;
        let mut list: Vec<(Pf, Cf)> = Vec::new();
        for _ in 0..levels {
            if kind >= 5 {
                i += 2;
            }
            if i + 8 > d.len() {
                break;
            }
            let (pf, cf) = (Pf::read(d, &mut i), Cf::read(d, &mut i));
            list.push(match list.last() {
                // (A level says what differs from the one above it.)
                Some((p, c)) => (pf.over(p), cf.over(c)),
                None => (pf, cf),
            });
        }
        self.0.insert(kind, list);
    }

    pub fn level(&self, kind: u32, level: u16) -> (Pf, Cf) {
        let of = |k: u32| self.0.get(&k).and_then(|l| l.get(usize::from(level)).or(l.last())).cloned().unwrap_or_default();
        let own = of(kind);
        let base = match kind {
            5 | 7 | 8 => 1,
            6 => 0,
            _ => return (own.0.over(&self.1 .0), own.1.over(&self.1 .1)),
        };
        let base = of(base);
        (own.0.over(&base.0), own.1.over(&base.1))
    }
}

/// A shape's ruler: tab stops, and the margins of its five levels.
#[derive(Default)]
pub struct Ruler {
    tabs: Option<Vec<(i16, u16)>>,
    levels: [(Option<i16>, Option<i16>); 5],
}

impl Ruler {
    pub fn read(d: &[u8]) -> Ruler {
        let m = u32le(d, 0);
        let mut i = 4;
        for b in [0x2, 0x1] {
            if m & b != 0 {
                i += 2;
            }
        }
        let mut r = Ruler::default();
        if m & 0x4 != 0 {
            r.tabs = Some(tabs(d, &mut i));
        }
        for (k, l) in r.levels.iter_mut().enumerate() {
            let mut short = |b: u32| {
                (m & b != 0).then(|| {
                    i += 2;
                    i16le(d, i - 2)
                })
            };
            *l = (short(0x8 << k), short(0x100 << k));
        }
        r
    }
    pub fn at(&self, level: u16) -> Pf {
        let (margin, indent) = self.levels.get(usize::from(level)).copied().unwrap_or_default();
        Pf { margin, indent, tabs: self.tabs.clone(), ..Default::default() }
    }
}

/// The automatic numbers of a shape's text (StyleTextProp9Atom), by the entry the runs name.
pub fn numbers(d: &[u8]) -> Vec<Option<Number>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 12 <= d.len() && out.len() < 4096 {
        let m = u32le(d, i);
        i += 4;
        if m & 0x0080_0000 != 0 {
            i += 2;
        }
        let mut on = true;
        if m & 0x0200_0000 != 0 {
            on = u16le(d, i) != 0;
            i += 2;
        }
        let mut number = None;
        if m & 0x0100_0000 != 0 {
            number = Some((u16le(d, i), u16le(d, i + 2)));
            i += 4;
        }
        out.push(number.filter(|_| on));
        let c = u32le(d, i);
        i += 4;
        if c & 0x0010_0000 != 0 {
            i += 4;
        }
        let s = u32le(d, i);
        i += 4;
        for (b, n) in [(1, 2), (2, 2), (4, 2), (0x40, 2), (0x20, 4)] {
            if s & b != 0 {
                i += n;
            }
        }
        if s & 0x200 != 0 {
            i += 4 + u32le(d, i).min(1 << 16) as usize * 4;
        }
    }
    out
}

/// The schemes of automatic numbers, by their number in the format.
pub const SCHEMES: [&str; 41] = [
    "alphaLcPeriod",
    "alphaUcPeriod",
    "arabicParenR",
    "arabicPeriod",
    "romanLcParenBoth",
    "romanLcParenR",
    "romanLcPeriod",
    "romanUcPeriod",
    "alphaLcParenBoth",
    "alphaLcParenR",
    "alphaUcParenBoth",
    "alphaUcParenR",
    "arabicParenBoth",
    "arabicPlain",
    "romanUcParenBoth",
    "romanUcParenR",
    "ea1ChsPlain",
    "ea1ChsPeriod",
    "circleNumDbPlain",
    "circleNumWdWhitePlain",
    "circleNumWdBlackPlain",
    "ea1ChtPlain",
    "ea1ChtPeriod",
    "arabic1Minus",
    "arabic2Minus",
    "hebrew2Minus",
    "ea1JpnKorPlain",
    "ea1JpnKorPeriod",
    "arabicDbPlain",
    "arabicDbPeriod",
    "thaiAlphaPeriod",
    "thaiAlphaParenR",
    "thaiAlphaParenBoth",
    "thaiNumPeriod",
    "thaiNumParenR",
    "thaiNumParenBoth",
    "hindiAlphaPeriod",
    "hindiNumPeriod",
    "ea1JpnChsDbPeriod",
    "hindiNumParenR",
    "hindiAlpha1Period",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exceptions_read_in_the_order_of_the_format() {
        // Bullet flag and character, centred, 90 % lines, margin and a tab stop; then bold 20 pt text.
        let mut d = Vec::new();
        d.extend(0x0010_1981u32.to_le_bytes());
        for v in [1u16, 0x2022, 1, 90, 144, 1, 576, 2] {
            d.extend(v.to_le_bytes());
        }
        d.extend(0x0002_0001u32.to_le_bytes());
        d.extend([1u8, 0, 20, 0]);
        let mut i = 0;
        let p = Pf::read(&d, &mut i);
        assert_eq!((p.bullet, p.ch, p.align, p.line, p.margin), (Some(true), Some(0x2022), Some(1), Some(90), Some(144)));
        assert_eq!(p.tabs, Some(vec![(576, 2)]));
        let c = Cf::read(&d, &mut i);
        assert!(c.on(1) && c.size == Some(20) && i == d.len());
        // Plain text over a bold style stays plain.
        assert!(!Cf { mask: 1, bits: 0, ..Default::default() }.over(&c).on(1));
    }
}
