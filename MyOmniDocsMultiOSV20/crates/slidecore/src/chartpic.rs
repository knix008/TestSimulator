//! Simple pictures (EMF) of charts and files, for embedded objects saved without the page's own
//! drawing of them: another program shows these until the object is opened.

use crate::model::*;
use crate::util;

/// Units in a point.
const UNIT: f64 = 10.0;

struct Emf {
    records: Vec<u8>,
    count: u32,
}

impl Emf {
    fn rec(&mut self, kind: u32, words: &[i32]) {
        self.raw(kind, &words.iter().flat_map(|w| w.to_le_bytes()).collect::<Vec<u8>>());
    }
    fn raw(&mut self, kind: u32, data: &[u8]) {
        self.records.extend(kind.to_le_bytes());
        self.records.extend((8 + data.len() as u32).to_le_bytes());
        self.records.extend(data);
        self.count += 1;
    }
    fn u(v: f64) -> i32 {
        (v * UNIT).round().clamp(-30000.0, 30000.0) as i32
    }
    fn color(c: &str) -> i32 {
        let (r, g, b) = util::rgb(c).unwrap_or((0, 0, 0));
        i32::from(r) | i32::from(g) << 8 | i32::from(b) << 16
    }
    /// Draws with a pen (object 1) and a brush (object 2) made for it.
    fn with(&mut self, fill: Option<&str>, line: Option<(&str, f64)>, draw: impl Fn(&mut Emf)) {
        let (style, color, width) = line.map_or((5, 0, 0), |l| (0, Self::color(l.0), Self::u(l.1)));
        self.rec(38, &[1, style, width, 0, color]);
        self.rec(39, &[2, i32::from(fill.is_none()), fill.map_or(0, Self::color), 0]);
        self.rec(37, &[1]);
        self.rec(37, &[2]);
        draw(self);
        // The system's own pen and brush again, then the two go.
        self.rec(37, &[0x8000_0007u32 as i32]);
        self.rec(37, &[0x8000_0000u32 as i32]);
        self.rec(40, &[1]);
        self.rec(40, &[2]);
    }
    fn bar(&mut self, x: f64, y: f64, w: f64, h: f64, fill: Option<&str>, line: Option<(&str, f64)>) {
        self.with(fill, line, |e| e.rec(43, &[Self::u(x), Self::u(y), Self::u(x + w), Self::u(y + h)]));
    }
    fn points(&mut self, closed: bool, p: &[(f64, f64)]) {
        let mut d: Vec<u8> = [0i32, 0, 0, 0, p.len() as i32].iter().flat_map(|w| w.to_le_bytes()).collect();
        for q in p {
            d.extend((Self::u(q.0) as i16).to_le_bytes());
            d.extend((Self::u(q.1) as i16).to_le_bytes());
        }
        self.raw(if closed { 86 } else { 87 }, &d);
    }
    fn line(&mut self, p: &[(f64, f64)], color: &str, width: f64) {
        self.with(None, Some((color, width)), |e| e.points(false, p));
    }
    /// A line of text; `align` 0 from x on, 1 ending there, 2 around it.
    fn text(&mut self, x: f64, y: f64, size: f64, align: u8, bold: bool, color: &str, text: &str) {
        let units: Vec<u16> = text.encode_utf16().take(200).collect();
        if units.is_empty() {
            return;
        }
        let mut font: Vec<u8> = [3i32, -Self::u(size), 0, 0, 0, if bold { 700 } else { 400 }].iter().flat_map(|w| w.to_le_bytes()).collect();
        font.extend([0, 0, 0, 1, 0, 0, 0, 0]);
        let mut face: Vec<u8> = "Calibri".encode_utf16().flat_map(u16::to_le_bytes).collect();
        face.resize(64, 0);
        font.extend(face);
        font.resize(font.len() + 228, 0);
        self.raw(82, &font);
        self.rec(37, &[3]);
        self.rec(24, &[Self::color(color)]);
        self.rec(22, &[[0, 2, 6][usize::from(align.min(2))]]);
        let len = units.len() as i32;
        let chars = (units.len() * 2).div_ceil(4) * 4;
        let mut d: Vec<u8> = [0, 0, -1, -1, 2, 0, 0, Self::u(x), Self::u(y), len, 76, 0, 0, 0, -1, -1, 76 + chars as i32].iter().flat_map(|w: &i32| w.to_le_bytes()).collect();
        d.extend(units.iter().flat_map(|u| u.to_le_bytes()));
        d.resize(68 + chars, 0);
        for u in &units {
            let wide = match char::from_u32(u32::from(*u)).unwrap_or('가') {
                'i' | 'j' | 'l' | 'I' | '.' | ',' | ' ' | '\'' | '!' | '|' | ':' | ';' => 0.24,
                'f' | 'r' | 't' | '-' | '(' | ')' => 0.33,
                'm' | 'w' | 'M' | 'W' | '%' => 0.8,
                c if c.is_ascii() => 0.52,
                c if c < '\u{1100}' => 0.55,
                _ => 0.95,
            };
            d.extend(Self::u(size * wide).to_le_bytes());
        }
        self.raw(84, &d);
        self.rec(37, &[0x8000_000Du32 as i32]);
        self.rec(40, &[3]);
    }
}

fn file(w: f64, h: f64, draw: impl FnOnce(&mut Emf)) -> Vec<u8> {
    let mut e = Emf { records: Vec::new(), count: 0 };
    let px = |v: f64| (v * 96.0 / 72.0).round().max(1.0) as i32;
    e.rec(17, &[8]);
    e.rec(9, &[Emf::u(w), Emf::u(h)]);
    e.rec(11, &[px(w), px(h)]);
    e.rec(18, &[1]);
    draw(&mut e);
    e.rec(14, &[0, 16, 20]);
    let mm = |v: f64| (v * 2540.0 / 72.0).round() as i32;
    let mut out: Vec<u8> = [1i32, 88, 0, 0, px(w), px(h), 0, 0, mm(w), mm(h), 0x464D_4520, 0x1_0000, 88 + e.records.len() as i32, e.count as i32 + 1, 4, 0, 0, 0, 1920, 1080, 508, 286].iter().flat_map(|w| w.to_le_bytes()).collect();
    out.extend(e.records);
    out
}

/// A box with a file's name in it.
pub fn label(name: &str, w: f64, h: f64) -> Vec<u8> {
    let (w, h) = (w.clamp(10.0, 2900.0), h.clamp(10.0, 2900.0));
    file(w, h, |e| {
        e.bar(0.4, 0.4, w - 0.8, h - 0.8, Some("#f7f7f7"), Some(("#7f7f7f", 0.75)));
        e.text(w / 2.0, h / 2.0 - 6.0, 10.0, 2, false, "#404040", name);
    })
}

/// The same for a file of an object without a picture, in whole points (see `name_of_label`).
pub fn file_label(name: &str, w: f64, h: f64) -> Vec<u8> {
    label(name, w.round(), h.round())
}

/// The name on a picture that `file_label` made: nothing to keep.
pub fn name_of_label(picture: &[u8]) -> Option<String> {
    let int = |at: usize| picture.get(at..at + 4).map(|b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if int(0)? != 1 {
        return None;
    }
    // The record with the text.
    let mut at = 88;
    while int(at)? != 84 {
        at += usize::try_from(int(at + 4)?).ok().filter(|n| *n >= 8)?;
    }
    let units = usize::try_from(int(at + 44)?).ok()?;
    let units: Vec<u16> = picture.get(at + 76..at + 76 + units * 2)?.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let name = String::from_utf16_lossy(&units);
    let size = |at: usize| int(at).map(|v| (f64::from(v) * 72.0 / 2540.0).round());
    (label(&name, size(32)?, size(36)?) == picture).then_some(name)
}

/// A chart: its title, axes with lines, bars, lines, dots or slices, and the legend.
pub fn emf(c: &Chart, theme: &Theme, w: f64, h: f64) -> Vec<u8> {
    let (w, h) = (w.clamp(60.0, 2900.0), h.clamp(45.0, 2900.0));
    let t = &theme.colors;
    let accents = [&t.accent1, &t.accent2, &t.accent3, &t.accent4, &t.accent5, &t.accent6];
    let color = |i: usize| c.series.get(i).and_then(|s| s.color.clone()).unwrap_or_else(|| accents[i % 6].clone());
    let size = (h / 28.0).clamp(6.0, 14.0);
    let ink = "#404040";
    file(w, h, |e| {
        e.bar(0.0, 0.0, w, h, Some("#ffffff"), None);
        let mut top = size * 0.6;
        if !c.title.trim().is_empty() {
            e.text(w / 2.0, top, size * 1.4, 2, false, ink, c.title.trim());
            top += size * 2.2;
        }
        let pie = matches!(c.kind.as_str(), "pie" | "doughnut" | "pie3d" | "ofPie");
        let n = c.series.iter().map(|s| s.values.len()).max().unwrap_or(0).max(c.categories.len());
        let mut bottom = h - size * 0.6;
        if c.legend != "none" {
            let names: Vec<(String, String)> = if pie { c.categories.iter().enumerate().map(|(i, n)| (n.clone(), accents[i % 6].clone())).collect() } else { c.series.iter().enumerate().map(|(i, s)| (s.name.clone(), color(i))).collect() };
            let wide = |s: &str| s.chars().map(|c| if c.is_ascii() { 0.5 } else { 1.0 }).sum::<f64>() * size + size * 2.0;
            let mut x = (w - names.iter().map(|n| wide(&n.0)).sum::<f64>()).max(0.0) / 2.0;
            bottom -= size * 1.2;
            for (name, c) in names {
                e.bar(x, bottom + size * 0.25, size * 0.7, size * 0.7, Some(&c), None);
                e.text(x + size, bottom, size, 0, false, ink, &name);
                x += wide(&name);
            }
            bottom -= size * 0.6;
        }
        if pie {
            let values: Vec<f64> = c.series.first().map(|s| s.values.iter().map(|v| v.max(0.0)).collect()).unwrap_or_default();
            let all: f64 = values.iter().sum::<f64>().max(f64::MIN_POSITIVE);
            let (cx, cy, r) = (w / 2.0, (top + bottom) / 2.0, ((bottom - top) / 2.0).min(w / 2.0) * 0.95);
            let at = |k: f64| (cx + r * (k * std::f64::consts::TAU).sin(), cy - r * (k * std::f64::consts::TAU).cos());
            let mut from = 0.0;
            for (i, v) in values.iter().enumerate() {
                let to = from + v / all;
                let mut p = vec![(cx, cy)];
                p.extend((0..=40).map(|k| at(from + (to - from) * f64::from(k) / 40.0)));
                e.with(Some(accents[i % 6]), Some(("#ffffff", 1.0)), |e| e.points(true, &p));
                from = to;
            }
            if c.kind == "doughnut" {
                let p: Vec<(f64, f64)> = (0..64).map(|k| f64::from(k) / 64.0 * std::f64::consts::TAU).map(|a| (cx + r * 0.5 * a.sin(), cy - r * 0.5 * a.cos())).collect();
                e.with(Some("#ffffff"), None, |e| e.points(true, &p));
            }
            return;
        }
        // The scale of the values (stacked ones add up).
        let sums = |sign: f64| (0..n).map(|k| c.series.iter().filter_map(|s| s.values.get(k)).filter(|v| **v * sign > 0.0).sum::<f64>()).fold(0.0, |a: f64, v| if v * sign > a * sign { v } else { a });
        let all = || c.series.iter().flat_map(|s| s.values.iter().copied()).filter(|v| v.is_finite());
        let (low, high) = if c.stacked { (sums(-1.0), sums(1.0)) } else { (all().fold(0.0, f64::min), all().fold(0.0, f64::max)) };
        let (low, high) = (c.y_min.unwrap_or(low), c.y_max.unwrap_or(high));
        let rough = (high - low).max(1e-9) / 5.0;
        let ten = 10f64.powf(rough.log10().floor());
        let step = [1.0, 2.0, 2.5, 5.0, 10.0].into_iter().map(|k| k * ten).find(|s| *s >= rough).unwrap_or(rough);
        let (low, high) = ((low / step).floor() * step, ((high / step).ceil() * step).max((low / step).floor() * step + step));
        let across = c.kind == "bar";
        let (left, right) = (size * if across { 5.0 } else { 3.5 }, w - size);
        bottom -= size * 1.6;
        let span = |v: f64| (v.clamp(low, high) - low) / (high - low);
        let place = |v: f64| if across { left + (right - left) * span(v) } else { bottom - (bottom - top) * span(v) };
        for k in 0..=((high - low) / step).round().min(20.0) as i32 {
            let v = low + f64::from(k) * step;
            let name = format!("{}", (v * 1e6).round() / 1e6);
            if across {
                e.line(&[(place(v), top), (place(v), bottom)], "#d9d9d9", 0.75);
                e.text(place(v), bottom + size * 0.3, size * 0.9, 2, false, ink, &name);
            } else {
                e.line(&[(left, place(v)), (right, place(v))], "#d9d9d9", 0.75);
                e.text(left - size * 0.4, place(v) - size * 0.55, size * 0.9, 1, false, ink, &name);
            }
        }
        let room = if across { bottom - top } else { right - left } / n.max(1) as f64;
        for (k, name) in c.categories.iter().enumerate().take(60) {
            let mid = (k as f64 + 0.5) * room;
            if across {
                e.text(left - size * 0.4, bottom - mid - size * 0.55, size * 0.9, 1, false, ink, name);
            } else {
                e.text(left + mid, bottom + size * 0.3, size * 0.9, 2, false, ink, name);
            }
        }
        let bars = matches!(c.kind.as_str(), "column" | "bar" | "combo") || !matches!(c.kind.as_str(), "line" | "area" | "scatter" | "radar" | "bubble" | "stock");
        let count = c.series.len().max(1) as f64;
        let mut piled = vec![(0.0, 0.0); n];
        for (i, s) in c.series.iter().enumerate() {
            let paint = color(i);
            if !bars {
                let p: Vec<(f64, f64)> = s.values.iter().enumerate().filter(|v| v.1.is_finite()).map(|(k, v)| (left + (k as f64 + 0.5) * room, place(*v))).collect();
                if c.kind == "scatter" || c.kind == "bubble" {
                    p.iter().for_each(|q| e.bar(q.0 - size * 0.25, q.1 - size * 0.25, size * 0.5, size * 0.5, Some(&paint), None));
                } else if p.len() > 1 && c.kind == "area" {
                    let zero = place(0.0f64.clamp(low, high));
                    let mut q = p.clone();
                    q.extend([(p[p.len() - 1].0, zero), (p[0].0, zero)]);
                    e.with(Some(&paint), None, |e| e.points(true, &q));
                } else if p.len() > 1 {
                    e.line(&p, &paint, 2.0);
                }
                continue;
            }
            for (k, v) in s.values.iter().enumerate().filter(|v| v.1.is_finite()) {
                let (from, thick, shift) = if c.stacked {
                    let pile = if *v >= 0.0 { &mut piled[k].0 } else { &mut piled[k].1 };
                    *pile += *v;
                    (*pile - *v, room * 0.6, room * 0.2)
                } else {
                    (0.0, room * 0.7 / count, room * (0.15 + 0.7 * i as f64 / count))
                };
                let (a, b) = (place(from), place(from + v));
                let start = k as f64 * room + shift;
                if across {
                    e.bar(a.min(b), bottom - start - thick, (a - b).abs(), thick, Some(&paint), None);
                } else {
                    e.bar(left + start, a.min(b), thick, (a - b).abs(), Some(&paint), None);
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chart_pictures_are_drawings_a_reader_takes() {
        for kind in ["column", "bar", "line", "area", "pie", "doughnut", "scatter"] {
            let c = Chart { kind: kind.into(), title: "Sales 매출".into(), categories: vec!["A".into(), "B".into()], series: vec![Series { name: "One".into(), values: vec![3.0, -5.0], ..Default::default() }, Series { name: "Two".into(), values: vec![2.0, 9.0], ..Default::default() }], ..Default::default() };
            let b = emf(&c, &Theme::default(), 400.0, 300.0);
            assert_eq!(u32::from_le_bytes(b[48..52].try_into().unwrap()) as usize, b.len());
            let (svg, name) = docscore::picconv::shown(&b, "c.emf").unwrap();
            let svg = String::from_utf8(svg).unwrap();
            assert!(name.ends_with(".svg") && svg.contains("Sales 매출"), "{kind}");
        }
        if let Ok(dir) = std::env::var("CHARTPIC_OUT") {
            let c = Chart { title: "Sales 매출".into(), categories: vec!["A".into(), "B".into(), "C".into()], series: vec![Series { name: "One".into(), values: vec![3.0, -5.0, 4.0], ..Default::default() }, Series { name: "둘".into(), values: vec![2.0, 9.0, 12.5], ..Default::default() }], ..Default::default() };
            for kind in ["column", "bar", "line", "pie"] {
                std::fs::write(format!("{dir}/{kind}.emf"), emf(&Chart { kind: kind.into(), ..c.clone() }, &Theme::default(), 400.0, 300.0)).unwrap();
            }
        }
    }
}
