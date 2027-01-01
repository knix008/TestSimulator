//! Pictures, drawn shapes and groups of a .doc file: those in the text with their look, the placed ones
//! as drawings of their own with their text boxes; beside them, what only our own programs read.

use super::{twips, Grp, Writer};
use crate::model::*;
use crate::officeart::{self, Props, Spot, Value};
use crate::util;

/// The stream of what our own programs read back.
pub const OWN: &str = "/OmniObjects";

/// A picture file of the drawings.
struct Blip {
    src: String,
    kind: &'static str,
    /// Its record.
    record: Vec<u8>,
    uid: [u8; 16],
    /// Where the file itself begins in the record.
    skip: usize,
}

/// The drawing of the main text, or of the headers.
#[derive(Default)]
struct Drawing {
    shapes: Vec<u8>,
    /// Where each stands: the letter it hangs on, its number, its box.
    anchors: Vec<(usize, u32, Spot)>,
    boxes: Vec<(u32, Vec<Block>)>,
    count: u32,
    last: u32,
}

#[derive(Default)]
pub struct Objects {
    /// 0: the main text, 1: headers and footers, 2: where nothing can be placed (notes, boxes).
    pub part: usize,
    drawings: [Drawing; 2],
    /// Numbers are given in lots of 1024: the drawing each belongs to, and how many are taken.
    lots: Vec<(u32, u32)>,
    blips: Vec<Blip>,
    /// The pictures written, where (the Data stream's place, or the drawings' picture), and their sizes.
    there: Vec<String>,
    files: Vec<(Option<usize>, usize, usize, &'static str)>,
    kept: serde_json::Map<String, serde_json::Value>,
}

fn record(version: u16, instance: u16, kind: u16, body: &[u8]) -> Vec<u8> {
    let mut r = Vec::with_capacity(body.len() + 8);
    r.extend((version | instance << 4).to_le_bytes());
    r.extend(kind.to_le_bytes());
    r.extend((body.len() as u32).to_le_bytes());
    r.extend(body);
    r
}

fn blip((src, bytes, kind): (String, Vec<u8>, &'static str), (w, h): (f32, f32)) -> Blip {
    let mut uid = [0u8; 16];
    for (i, b) in bytes.iter().enumerate() {
        uid[i % 16] = uid[i % 16].wrapping_mul(31).wrapping_add(*b);
    }
    let mut body = uid.to_vec();
    let (instance, number) = match kind {
        "png" => (0x6E0, 0xF01E),
        "jpeg" => (0x46A, 0xF01D),
        "emf" => (0x3D4, 0xF01A),
        _ => (0x216, 0xF01B),
    };
    if matches!(kind, "png" | "jpeg") {
        body.push(0xFF);
    } else {
        // (Calls: their length, frame and size, not packed.)
        let emu = |v: f32| util::pt_to_emu(v) as i32;
        for v in [bytes.len() as i32, 0, 0, emu(w), emu(h), emu(w), emu(h), bytes.len() as i32] {
            body.extend(v.to_le_bytes());
        }
        body.extend([0xFE, 0xFE]);
    }
    let skip = 8 + body.len();
    body.extend(&bytes);
    Blip { src, kind, record: record(0, instance, number, &body), uid, skip }
}

/// An entry of the list of pictures; its record stands at `at` in the main stream (None: here).
fn entry(b: &Blip, at: Option<u32>) -> Vec<u8> {
    let kind: u8 = match b.kind {
        "png" => 6,
        "jpeg" => 5,
        "emf" => 2,
        _ => 3,
    };
    let mut e = vec![kind, kind];
    e.extend(b.uid);
    e.extend(0x00FFu16.to_le_bytes());
    e.extend((b.record.len() as u32).to_le_bytes());
    e.extend(1u32.to_le_bytes());
    e.extend(at.unwrap_or(0).to_le_bytes());
    e.extend([0, 0, 0, 0]);
    if at.is_none() {
        e.extend(&b.record);
    }
    record(2, kind.into(), 0xF007, &e)
}

/// What other programs can show of a picture.
fn bytes_of(i: &Image) -> Option<(String, Vec<u8>, &'static str)> {
    officeart::plain_picture(&i.src).or_else(|| officeart::calls(i).map(|(kind, b)| (String::from("-"), b, kind)))
}

impl Objects {
    fn number(&mut self, part: usize) -> u32 {
        let drawing = part.min(1) as u32 + 1;
        let lot = match self.lots.iter().rposition(|(d, n)| *d == drawing && *n < 1024) {
            Some(i) => i,
            None => {
                // (The first number of a drawing's first lot is the drawing's own.)
                let first = u32::from(!self.lots.iter().any(|(d, _)| *d == drawing));
                self.lots.push((drawing, first));
                self.lots.len() - 1
            }
        };
        let n = self.lots[lot].1;
        self.lots[lot].1 += 1;
        (lot as u32 + 1) * 1024 + n
    }

    fn add_blip(&mut self, file: (String, Vec<u8>, &'static str), size: (f32, f32)) -> i32 {
        if let Some(at) = self.blips.iter().position(|b| b.src == file.0 && b.src != "-") {
            return at as i32 + 1;
        }
        let b = blip(file, size);
        self.there.push(b.src.clone());
        self.files.push((None, self.blips.len(), b.record.len() - b.skip, b.kind));
        self.blips.push(b);
        self.blips.len() as i32
    }

    /// Properties as the two lists a shape has: the usual, and those the later programs added.
    fn properties(&mut self, p: &Props, pib: Option<i32>) -> Vec<u8> {
        let mut lists: [(Vec<u8>, Vec<u8>, u16); 2] = Default::default();
        let mut all = p.by_number();
        if let Some(n) = pib {
            all.push((260, Value::Int(n)));
            all.sort_by_key(|(id, _)| *id);
        }
        for (id, v) in all {
            let list = &mut lists[usize::from(matches!(id, 911..=914 | 1343))];
            let array = |size: u16, count: usize, data: Vec<u8>| {
                let mut d = Vec::new();
                d.extend((count as u16).to_le_bytes());
                d.extend((count as u16).to_le_bytes());
                d.extend(size.to_le_bytes());
                d.extend(data);
                d
            };
            let (flags, number, more) = match v {
                Value::Int(n) => (if id == 260 { 0x4000 } else { 0 }, n, Vec::new()),
                Value::Picture(src) => match officeart::plain_picture(&src) {
                    Some(file) => (0x4000, self.add_blip(file, (0.0, 0.0)), Vec::new()),
                    None => continue,
                },
                Value::Points(l) | Value::Colors(l) => (0x8000, 0, array(8, l.len(), l.iter().flatten().flat_map(|n| n.to_le_bytes()).collect())),
                Value::Parts(l) => (0x8000, 0, array(2, l.len(), l.iter().flat_map(|n| n.to_le_bytes()).collect())),
                Value::Text(t) => (0x8000, 0, t.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect()),
            };
            list.0.extend((id | flags).to_le_bytes());
            list.0.extend(if flags == 0x8000 { more.len() as i32 } else { number }.to_le_bytes());
            list.1.extend(more);
            list.2 += 1;
        }
        let mut out = Vec::new();
        for ((mut fixed, more, count), kind) in lists.into_iter().zip([0xF00B, 0xF122]) {
            if count > 0 {
                fixed.extend(more);
                out.extend(record(3, count, kind, &fixed));
            }
        }
        out
    }

    /// What our own programs read of the object of this number.
    fn keep(&mut self, name: String, one: &Inline) {
        let text = officeart::kept(&officeart::without_notes(one), &self.there);
        self.kept.insert(name, text.into());
    }

    /// A shape, picture or group; `at`: its place in its group (None: placed on the page).
    fn shape(&mut self, part: usize, one: &Inline, at: Option<(f32, f32)>, mut p: Props, id: u32) -> Vec<u8> {
        let tw = |v: f32| util::pt_to_twips(v) as i32;
        let (w, h) = officeart::placed(one).map_or((0.0, 0.0), |p| p.0);
        let group = matches!(one, Inline::Shape(s) if s.kind == "group");
        let (mut pib, mut text) = (None, None);
        let (kind, look) = match one {
            Inline::Image(i) => {
                pib = bytes_of(i).map(|f| self.add_blip(f, (w, h)));
                (officeart::PICTURE, officeart::picture(i))
            }
            Inline::Shape(s) if group => {
                let mut p = Props::default();
                p.turned(&s.fx);
                (0, p)
            }
            Inline::Shape(s) => {
                let (kind, mut p) = officeart::shape(s);
                let words: Vec<Block> = if s.blocks.is_empty() { s.text.lines().map(|l| Block::Paragraph(Paragraph { align: "center".into(), ..Paragraph::text("p", l) })).collect() } else { super::super::docx::without_shapes(&s.blocks) };
                if !words.is_empty() {
                    let boxes = &mut self.drawings[part].boxes;
                    boxes.push((id, words));
                    let number = (boxes.len() as i32) << 16;
                    p.int("lTxid", number);
                    text = Some(number);
                }
                (kind, p)
            }
            _ => (0, Props::default()),
        };
        p.0.extend(look.0);
        let mut inside = Vec::new();
        if group {
            let mut own = Vec::new();
            for v in [0, 0, tw(w), tw(h)] {
                own.extend(v.to_le_bytes());
            }
            inside.extend(record(1, 0, 0xF009, &own));
        }
        let mut flags = 0xA00u32 | u32::from(group) | u32::from(at.is_some()) << 1;
        flags |= u32::from(p.has("fFlipH")) << 6 | u32::from(p.has("fFlipV")) << 7;
        let mut fsp = id.to_le_bytes().to_vec();
        fsp.extend(flags.to_le_bytes());
        inside.extend(record(2, kind as u16, 0xF00A, &fsp));
        inside.extend(self.properties(&p, pib));
        match at {
            Some((x, y)) => {
                let edges: Vec<u8> = [tw(x), tw(y), tw(x) + tw(w), tw(y) + tw(h)].iter().flat_map(|v| v.to_le_bytes()).collect();
                inside.extend(record(0, 0, 0xF00F, &edges));
            }
            None => inside.extend(record(0, 0, 0xF010, &0u32.to_le_bytes())),
        }
        inside.extend(record(0, 0, 0xF011, &1u32.to_le_bytes()));
        if let Some(n) = text {
            inside.extend(record(0, 0, 0xF00D, &n.to_le_bytes()));
        }
        let shape = record(0xF, 0, 0xF004, &inside);
        self.drawings[part].count += 1;
        self.drawings[part].last = self.drawings[part].last.max(id);
        let Inline::Shape(g) = one else { return shape };
        if !group {
            return shape;
        }
        let mut all = shape;
        for one in &g.parts {
            if let Some((.., at, _, _)) = officeart::placed(one) {
                let id = self.number(part);
                all.extend(self.shape(part, one, Some(at), Props::default(), id));
            }
        }
        record(0xF, 0, 0xF003, &all)
    }

    /// The drawings with their pictures, the records of which go to the end of the main stream.
    pub fn drawings(&self, word: &mut Vec<u8>) -> Vec<u8> {
        if self.drawings.iter().all(|d| d.anchors.is_empty()) {
            return Vec::new();
        }
        let used: Vec<(u32, &Drawing)> = (1..).zip(&self.drawings).filter(|(_, d)| !d.anchors.is_empty()).collect();
        let mut head = Vec::new();
        for v in [(self.lots.len() as u32 + 1) * 1024, self.lots.len() as u32 + 1, used.iter().map(|(_, d)| d.count + 1).sum(), used.len() as u32] {
            head.extend(v.to_le_bytes());
        }
        for (drawing, n) in &self.lots {
            head.extend(drawing.to_le_bytes());
            head.extend(n.to_le_bytes());
        }
        let mut all = record(0, 0, 0xF006, &head);
        if !self.blips.is_empty() {
            let mut list = Vec::new();
            for b in &self.blips {
                let at = word.len() as u32;
                word.extend(&b.record);
                list.extend(entry(b, Some(at)));
            }
            all.extend(record(0xF, self.blips.len() as u16, 0xF001, &list));
        }
        let mut out = record(0xF, 0, 0xF000, &all);
        for (n, d) in used {
            let first = self.lots.iter().position(|(drawing, _)| *drawing == n).map_or(1, |l| l as u32 + 1) * 1024;
            let mut fdg = (d.count + 1).to_le_bytes().to_vec();
            fdg.extend(d.last.to_le_bytes());
            let mut own = record(1, 0, 0xF009, &[0; 16]);
            let mut fsp = first.to_le_bytes().to_vec();
            fsp.extend(5u32.to_le_bytes());
            own.extend(record(2, 0, 0xF00A, &fsp));
            let mut shapes = record(0xF, 0, 0xF004, &own);
            shapes.extend(&d.shapes);
            let mut body = record(0, n as u16, 0xF008, &fdg);
            body.extend(record(0xF, 0, 0xF003, &shapes));
            out.push(n as u8 - 1);
            out.extend(record(0xF, 0, 0xF002, &body));
        }
        out
    }

    /// Where the placed objects of a part stand; `base`: its first letter, `end`: its length.
    pub fn places(&self, part: usize, base: usize, end: usize) -> Vec<u8> {
        let d = &self.drawings[part];
        if d.anchors.is_empty() {
            return Vec::new();
        }
        let mut out: Vec<u8> = d.anchors.iter().map(|a| a.0 - base).chain([end]).flat_map(|cp| (cp as u32).to_le_bytes()).collect();
        for (_, id, s) in &d.anchors {
            let tw = |v: f32| util::pt_to_twips(v) as i32;
            out.extend(id.to_le_bytes());
            for v in [tw(s.left), tw(s.top), tw(s.left) + tw(s.width), tw(s.top) + tw(s.height)] {
                out.extend(v.to_le_bytes());
            }
            let flags = part as u16 | u16::from(s.by[0]) << 1 | u16::from(s.by[1]) << 3 | u16::from(s.wrap) << 5 | u16::from(s.side) << 9 | u16::from(s.below) << 14;
            out.extend(flags.to_le_bytes());
            out.extend(0u32.to_le_bytes());
        }
        out
    }

    /// The data our own programs read, with the lengths of the streams it belongs to.
    pub fn own_stream(&self, word: &[u8], data: usize) -> Vec<u8> {
        if self.kept.is_empty() {
            return Vec::new();
        }
        // (The places of the drawings' pictures in the main stream, which they end.)
        let mut at = word.len() - if self.drawings.iter().all(|d| d.anchors.is_empty()) { 0 } else { self.blips.iter().map(|b| b.record.len()).sum() };
        let starts: Vec<usize> = self.blips.iter().map(|b| (at + b.skip, at += b.record.len()).0).collect();
        let files: Vec<serde_json::Value> = self.files.iter().map(|(inline, n, len, kind)| serde_json::json!([usize::from(inline.is_some()), inline.unwrap_or_else(|| starts[*n]), len, kind])).collect();
        serde_json::json!({ "word": word.len(), "data": data, "files": files, "objects": self.kept }).to_string().into_bytes()
    }
}

impl Writer<'_> {
    /// An object of a paragraph.
    pub(super) fn object(&mut self, one: &Inline) {
        if let Inline::Image(i) = one {
            if let Some(e) = crate::embedded::of(i) {
                return self.embedded(i, e);
            }
        }
        let part = self.objects.part;
        let line = officeart::in_line(one);
        match one {
            Inline::Image(i) if line || part > 1 => {
                if let Some(file) = bytes_of(i) {
                    let id = self.objects.number(0);
                    self.picture(i, file, id);
                    if officeart::more_than_plain(i) {
                        self.objects.keep(id.to_string(), one);
                    }
                    return;
                }
            }
            Inline::Image(i) if bytes_of(i).is_none() => {}
            Inline::Image(_) | Inline::Shape(_) if part < 2 => {
                let mut p = Props::default();
                let spot = officeart::spot(one, &mut p);
                let id = self.objects.number(part);
                let shape = self.objects.shape(part, one, None, p, id);
                self.objects.drawings[part].shapes.extend(shape);
                self.objects.keep(id.to_string(), one);
                if line {
                    // (As a letter of the text: the result of a field made for this.)
                    self.text.fields.push((self.text.cp(), [0x13, 95]));
                    self.text.special(0x13, &[]);
                    self.text.push(" SHAPE  \\* MERGEFORMAT ", &[]);
                    self.text.fields.push((self.text.cp(), [0x14, 0xFF]));
                    self.text.special(0x14, &[]);
                }
                self.objects.drawings[part].anchors.push((self.text.cp(), id, spot));
                self.text.special(8, &[]);
                if line {
                    self.text.fields.push((self.text.cp(), [0x15, 0x80]));
                    self.text.special(0x15, &[]);
                }
                return;
            }
            _ => {}
        }
        // What has no place of its own here: its words, in a field that names it.
        let words = match one {
            Inline::Equation { tex, .. } => tex.clone(),
            Inline::Image(i) => i.alt.clone(),
            Inline::Shape(s) => if s.text.is_empty() { crate::drawx::plain(&s.blocks) } else { s.text.clone() }.replace('\n', " "),
            _ => return,
        };
        let name = format!("t{}", self.objects.kept.len());
        self.field(81, &format!(" ADDIN OMD {name} "), if words.is_empty() { " " } else { &words }, &[]);
        self.objects.keep(name, one);
    }

    /// An embedded file: a field with the number of its storage, and its picture as the result.
    fn embedded(&mut self, i: &Image, e: crate::embedded::Embedded) {
        // (Its data is in the storage, not beside.)
        let mut kept = i.clone();
        kept.fx.more().ole.clear();
        let n = 1_700_000_000 + self.embeds.len() as u32;
        self.text.fields.push((self.text.cp(), [0x13, 58]));
        self.text.special(0x13, &[]);
        self.text.push(&format!(" EMBED {} ", e.prog), &[]);
        self.text.fields.push((self.text.cp(), [0x14, 0xFF]));
        let mut g = Grp::new();
        g.d(super::sprm::C_PIC_LOCATION, n).b(super::sprm::C_FOLE2, 1).b(super::sprm::C_FOBJ, 1);
        self.text.special(0x14, &g.0);
        if let Some(file) = bytes_of(i).or_else(|| officeart::plain_picture(&crate::embedded::icon())) {
            let id = self.objects.number(0);
            self.picture(&kept, file, id);
            self.objects.keep(id.to_string(), &Inline::Image(kept));
        }
        self.text.fields.push((self.text.cp(), [0x15, 0x80]));
        self.text.special(0x15, &[]);
        self.embeds.push((n, e.storage, e.as_icon));
    }

    /// A picture of the text, with its look.
    fn picture(&mut self, i: &Image, file: (String, Vec<u8>, &'static str), id: u32) {
        let natural = util::image_size(&file.1).map_or((144.0, 108.0), |(w, h)| (w as f32 * 0.75, h as f32 * 0.75));
        let (w, h) = match (i.width > 0.0, i.height > 0.0) {
            (true, true) => (i.width, i.height),
            (true, false) => (i.width, i.width * natural.1 / natural.0.max(1.0)),
            (false, true) => (i.height * natural.0 / natural.1.max(1.0), i.height),
            _ => natural,
        };
        // (Its whole size: what is cut away counts.)
        let cut = i.fx.cut().unwrap_or_default();
        let (w, h) = (w / (1.0 - cut[1] - cut[3]), h / (1.0 - cut[0] - cut[2]));
        let look = officeart::picture(i);
        let mut fsp = id.to_le_bytes().to_vec();
        fsp.extend((0xA00u32 | u32::from(look.has("fFlipH")) << 6 | u32::from(look.has("fFlipV")) << 7).to_le_bytes());
        let mut shape = record(2, officeart::PICTURE as u16, 0xF00A, &fsp);
        shape.extend(self.objects.properties(&look, Some(1)));
        let shape = record(0xF, 0, 0xF004, &shape);
        let b = blip(file, (w, h));
        let bse = entry(&b, None);
        // Scaled when it is larger than the numbers hold.
        let scale = (w.max(h) / 1500.0).max(1.0);
        let mut head = Vec::new();
        head.extend(((68 + shape.len() + bse.len()) as u32).to_le_bytes());
        head.extend(0x44u16.to_le_bytes());
        head.extend(0x64i16.to_le_bytes()); // a shape
        head.extend([0u8; 20]);
        head.extend(twips(w / scale).to_le_bytes());
        head.extend(twips(h / scale).to_le_bytes());
        head.extend(((1000.0 * scale) as u16).to_le_bytes());
        head.extend(((1000.0 * scale) as u16).to_le_bytes());
        // (Some programs read what is cut away here: left, top, right, bottom.)
        for v in [cut[3] * w, cut[0] * h, cut[1] * w, cut[2] * h] {
            head.extend(twips(v / scale).to_le_bytes());
        }
        head.resize(68, 0);
        let offset = self.data.len();
        let start = offset + 68 + shape.len() + bse.len() - b.record.len() + b.skip;
        self.objects.there.push(b.src.clone());
        self.objects.files.push((Some(start), 0, b.record.len() - b.skip, b.kind));
        self.data.extend(head);
        self.data.extend(shape);
        self.data.extend(bse);
        let mut g = Grp::new();
        g.d(super::sprm::C_PIC_LOCATION, offset as u32).b(super::sprm::C_FDATA, 0);
        self.text.special(1, &g.0);
    }

    /// The text of the boxes of a part: (their list, the list of their ends).
    pub(super) fn boxes(&mut self, part: usize) -> (Vec<u8>, Vec<u8>) {
        let boxes = std::mem::take(&mut self.objects.drawings[part].boxes);
        if boxes.is_empty() {
            return Default::default();
        }
        let base = self.text.cp();
        let mut cps = Vec::new();
        for (_, blocks) in &boxes {
            cps.push(self.text.cp() - base);
            self.story(blocks);
        }
        cps.push(self.text.cp() - base);
        self.text.end_para(13, 0, Vec::new());
        cps.push(self.text.cp() - base);
        let cps: Vec<u8> = cps.iter().flat_map(|cp| (*cp as u32).to_le_bytes()).collect();
        let (mut list, mut ends) = (cps.clone(), cps);
        for n in 0..=boxes.len() {
            let id = boxes.get(n).map_or(0, |b| b.0);
            list.extend(u32::from(id > 0).to_le_bytes());
            list.extend([0; 6]);
            list.extend((-1i32).to_le_bytes());
            list.extend(id.to_le_bytes());
            list.extend([0; 4]);
            ends.extend(if id > 0 { n as i16 } else { -1 }.to_le_bytes());
            ends.extend([0; 4]);
        }
        (list, ends)
    }
}
