//! Pictures, drawn shapes and groups of a .doc file: the drawings with their text boxes, the look of
//! the pictures in the text, and what our own writer keeps beside them (export/doc_object.rs).

use super::{find_blip, u16_at, u32_at, Reader};
use crate::model::*;
use crate::officeart::{self, Props, Spot, Value};
use crate::util;
use std::collections::HashMap;

/// A shape as it is drawn.
#[derive(Default)]
struct Drawn {
    id: u32,
    kind: i32,
    props: Props,
    /// Its place in its group; a group's own units; the parts of it.
    inner: Option<[i32; 4]>,
    units: [i32; 4],
    parts: Option<Vec<Drawn>>,
}

#[derive(Default)]
pub(super) struct Objects {
    /// The placed ones, by the letter they hang on.
    placed: HashMap<usize, Vec<Inline>>,
    pub own: Own,
}

/// What our own writer kept: the objects by their names, with the pictures of the file.
#[derive(Default)]
pub(super) struct Own {
    objects: HashMap<String, String>,
    there: Vec<String>,
}

impl Own {
    /// Reads it, when the file is still as it was written.
    pub fn read(stream: &[u8], word: &[u8], data: &[u8]) -> Own {
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(stream) else { return Own::default() };
        let len = |name: &str| v[name].as_u64().unwrap_or(0) as usize;
        if len("word") != word.len() || len("data") != data.len() {
            return Own::default();
        }
        let file = |f: &serde_json::Value| {
            let n = |i: usize| f[i].as_u64().unwrap_or(0) as usize;
            let bytes = if n(0) == 1 { data } else { word }.get(n(1)..n(1).saturating_add(n(2))).unwrap_or(&[]);
            util::data_url(bytes, &format!("picture.{}", f[3].as_str().unwrap_or("png")))
        };
        Own {
            objects: v["objects"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect(),
            there: v["files"].as_array().into_iter().flatten().map(file).collect(),
        }
    }

    pub fn get(&self, name: &str) -> Option<Vec<Inline>> {
        Some(match officeart::restored(self.objects.get(name)?, &self.there)? {
            Inline::Shape(s) if s.kind == "group" => crate::export::hwp_object::parted(s),
            one => vec![one],
        })
    }
}

/// The records of a container: (instance, kind, body).
fn records(buf: &[u8]) -> Vec<(u16, u16, &[u8])> {
    let (mut out, mut i) = (Vec::new(), 0);
    while i + 8 <= buf.len() {
        let len = u32_at(buf, i + 4) as usize;
        let end = (i + 8).saturating_add(len).min(buf.len());
        out.push((u16_at(buf, i) >> 4, u16_at(buf, i + 2), &buf[i + 8..end]));
        i = end;
    }
    out
}

fn four(b: &[u8]) -> [i32; 4] {
    [0, 4, 8, 12].map(|i| u32_at(b, i) as i32)
}

/// A list of properties; `picture`: the file of a number.
fn properties(p: &mut Props, count: u16, body: &[u8], picture: &dyn Fn(u32) -> Option<String>) {
    let mut more = body.get(usize::from(count) * 6..).unwrap_or(&[]);
    for k in 0..usize::from(count) {
        if k * 6 + 6 > body.len() {
            break;
        }
        let (id, v) = (u16_at(body, k * 6), u32_at(body, k * 6 + 2));
        let number = id & 0x3FFF;
        if id & 0x8000 == 0 {
            match number {
                260 | 390 => {
                    if let Some(src) = picture(v) {
                        p.numbered(number, Value::Picture(src));
                    }
                }
                _ => p.numbered(number, Value::Int(v as i32)),
            }
            continue;
        }
        let data = more.get(..(v as usize).min(more.len())).unwrap_or(&[]);
        more = &more[data.len()..];
        let items = || {
            // (Elements said to be 0xFFF0 long are of four bytes.)
            let (n, size) = (usize::from(u16_at(data, 0)), usize::from(u16_at(data, 4)));
            data.get(6..).unwrap_or(&[]).chunks_exact(if size == 0xFFF0 { 4 } else { size.max(1) }).take(n)
        };
        let pair = |c: &[u8]| if c.len() >= 8 { [u32_at(c, 0) as i32, u32_at(c, 4) as i32] } else { [i32::from(u16_at(c, 0) as i16), i32::from(u16_at(c, 2) as i16)] };
        match number {
            325 => p.numbered(number, Value::Points(items().map(pair).collect())),
            407 => p.numbered(number, Value::Colors(items().map(pair).collect())),
            326 => p.numbered(number, Value::Parts(items().map(|c| u16_at(c, 0)).collect())),
            897 => p.numbered(number, Value::Text(String::from_utf16_lossy(&data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).collect::<Vec<_>>()))),
            390 => {
                if let Some((bytes, ext)) = find_blip(data, 0) {
                    p.numbered(number, Value::Picture(util::data_url(&bytes, &format!("picture.{ext}"))));
                }
            }
            _ => {}
        }
    }
}

/// One shape's records.
fn shape(buf: &[u8], picture: &dyn Fn(u32) -> Option<String>) -> Drawn {
    let mut d = Drawn::default();
    for (inst, kind, body) in records(buf) {
        match kind {
            0xF009 => d.units = four(body),
            0xF00A => {
                (d.id, d.kind) = (u32_at(body, 0), i32::from(inst));
                let flags = u32_at(body, 4);
                d.props.int("fFlipH", (flags >> 6 & 1) as i32);
                d.props.int("fFlipV", (flags >> 7 & 1) as i32);
            }
            0xF00B | 0xF121 | 0xF122 => properties(&mut d.props, inst, body, picture),
            0xF00F => d.inner = Some(four(body)),
            _ => {}
        }
    }
    d
}

/// The shapes and groups of a group's container, the first of which is the group itself.
fn shapes(buf: &[u8], picture: &dyn Fn(u32) -> Option<String>, deep: u32) -> Vec<Drawn> {
    if deep > 16 {
        return Vec::new();
    }
    let mut out = Vec::new();
    for (_, kind, body) in records(buf) {
        match kind {
            0xF004 => out.push(shape(body, picture)),
            0xF003 => {
                let mut parts = shapes(body, picture, deep + 1);
                if !parts.is_empty() {
                    let mut group = parts.remove(0);
                    group.parts = Some(parts);
                    out.push(group);
                }
            }
            _ => {}
        }
    }
    out
}

/// The look of a picture in the text: (its number, its properties).
pub(super) fn look(buf: &[u8]) -> (u32, Props) {
    match records(buf).into_iter().find(|r| r.1 == 0xF004) {
        Some((.., body)) => {
            let d = shape(body, &|_| None);
            (d.id, d.props)
        }
        None => Default::default(),
    }
}

impl Reader<'_> {
    /// A shape of the size it is shown in (pt); `texts`: the first letters of the boxes' texts.
    fn made(&mut self, d: Drawn, (w, h): (f32, f32), texts: &[(usize, usize)]) -> Option<Inline> {
        let two = util::round2;
        if let Some(parts) = d.parts {
            let mut g = Shape { kind: "group".into(), width: w, height: h, ..Default::default() };
            d.props.look(&mut g.fx);
            let u = d.units;
            let (sx, sy) = (w / ((u[2] - u[0]) as f32).max(1.0), h / ((u[3] - u[1]) as f32).max(1.0));
            for one in parts {
                let r = one.inner.unwrap_or(u);
                let size = (two((r[2] - r[0]) as f32 * sx).max(0.0), two((r[3] - r[1]) as f32 * sy).max(0.0));
                let (x, y) = (two((r[0] - u[0]) as f32 * sx), two((r[1] - u[1]) as f32 * sy));
                match self.made(one, size, texts) {
                    Some(Inline::Image(mut i)) => {
                        i.set_placement("front", "");
                        (i.x, i.y) = (x, y);
                        g.parts.push(Inline::Image(i));
                    }
                    Some(Inline::Shape(mut s)) => {
                        s.place = Place::new("front", "", x, y, 0.0);
                        g.parts.push(Inline::Shape(s));
                    }
                    _ => {}
                }
            }
            return (!g.parts.is_empty()).then_some(Inline::Shape(g));
        }
        if let Some(Value::Picture(src)) = d.props.get("pib") {
            let (_, bytes) = util::parse_data_url(src)?;
            let mut i = officeart::found(&bytes, "picture");
            (i.width, i.height) = (w, h);
            d.props.read_picture(&mut i.fx);
            if let Some(Value::Text(t)) = d.props.get("wzDescription") {
                i.alt.clone_from(t);
            }
            return Some(Inline::Image(i));
        }
        if d.kind == officeart::PICTURE {
            return None;
        }
        let mut s = d.props.read_shape(d.kind, (w, h));
        let text = d.props.number("lTxid").map(|n| (n >> 16) as usize).filter(|n| *n > 0).and_then(|n| texts.get(n - 1)).copied();
        if let Some((from, to)) = text {
            let blocks = self.story(from, to, &[]);
            d.props.read_text(&mut s, blocks);
        }
        Some(Inline::Shape(s))
    }

    /// The placed objects of the main text and of the headers; `bases`: the first letters of both,
    /// and of the texts of their boxes.
    pub(super) fn read_drawn(&mut self, bases: [(usize, usize); 2]) {
        let info = self.sub(50);
        if info.len() < 8 {
            return;
        }
        let mut blips: Vec<&[u8]> = Vec::new();
        let word = self.word;
        let head = (8 + u32_at(info, 4) as usize).min(info.len());
        for (_, kind, body) in records(&info[8..head]) {
            if kind == 0xF001 {
                blips = records(body).into_iter().map(|(_, _, b)| b).collect();
            }
        }
        let picture = |n: u32| {
            let entry = *blips.get((n as usize).checked_sub(1)?)?;
            let name = entry.get(33).copied().unwrap_or(0) as usize;
            let (bytes, ext) = find_blip(entry.get(36 + name..).unwrap_or(&[]), 0).or_else(|| {
                let at = u32_at(entry, 28) as usize;
                let len = 8 + u32_at(word, at + 4) as usize;
                find_blip(word.get(at..at.saturating_add(len).min(word.len()))?, 0)
            })?;
            Some(util::data_url(&bytes, &format!("picture.{ext}")))
        };
        let mut found: HashMap<u32, Drawn> = HashMap::new();
        let mut at = head;
        while at + 9 <= info.len() {
            let end = (at + 9).saturating_add(u32_at(info, at + 5) as usize).min(info.len());
            for (_, kind, body) in records(&info[at + 9..end]) {
                if kind == 0xF003 {
                    found.extend(shapes(body, &picture, 0).into_iter().map(|d| (d.id, d)));
                }
            }
            at = end;
        }
        for (part, (base, boxes)) in bases.into_iter().enumerate() {
            let plc = self.sub(40 + part);
            let n = plc.len().saturating_sub(4) / 30;
            let list = self.sub(56 + part);
            let count = list.len().saturating_sub(4) / 26;
            let texts: Vec<(usize, usize)> = (0..count).map(|k| (boxes + u32_at(list, k * 4) as usize, boxes + u32_at(list, k * 4 + 4) as usize)).collect();
            for k in 0..n {
                let cp = base + u32_at(plc, k * 4) as usize;
                let a = &plc[(n + 1) * 4 + k * 26..];
                let Some(d) = found.remove(&u32_at(a, 0)) else { continue };
                if let Some(own) = self.objects.own.get(&d.id.to_string()) {
                    self.objects.placed.entry(cp).or_default().extend(own);
                    continue;
                }
                let [l, t, r, b] = four(&a[4..]).map(|v| util::round2(util::twips_to_pt(v as f32)));
                let flags = u16_at(a, 20);
                let bits = |from: u16, mask: u16| (flags >> from & mask) as u8;
                let spot = Spot { left: l, top: t, width: util::round2(r - l).max(0.0), height: util::round2(b - t).max(0.0), by: [bits(1, 3), bits(3, 3)], wrap: bits(5, 15), side: bits(9, 15), below: bits(14, 1) == 1 };
                let props = d.props.clone();
                if let Some(mut one) = self.made(d, (spot.width, spot.height), &texts) {
                    officeart::put(&mut one, &spot, &props, 0);
                    self.objects.placed.entry(cp).or_default().push(one);
                }
            }
        }
    }

    /// The objects that hang on a letter.
    pub(super) fn placed_at(&mut self, cp: usize) -> Vec<Inline> {
        self.objects.placed.remove(&cp).unwrap_or_default()
    }
}
