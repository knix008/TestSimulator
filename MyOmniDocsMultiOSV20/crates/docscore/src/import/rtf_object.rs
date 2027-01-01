//! Pictures, drawn shapes and groups of an .rtf file (written by export/rtf_object.rs, or by others).

use super::{Dest, Flow, Pict, Reader};
use crate::model::*;
use crate::officeart::{self, Props, Spot, Value};
use crate::util;

/// A shape or group being read.
#[derive(Default)]
struct Open {
    group: bool,
    /// Left, top, right, bottom (twips), by the text and in the group it is in, and its own units as a group.
    edges: [i32; 4],
    inner: Option<[i32; 4]>,
    units: [i32; 4],
    spot: Spot,
    kind: i32,
    props: Props,
    parts: Vec<Inline>,
    words: Vec<Block>,
}

#[derive(Default)]
pub(super) struct Objects {
    open: Vec<Open>,
    name: String,
    value: String,
    /// The word that a shape is drawn as.
    word: String,
    /// The properties said are those of a picture in the text.
    of_picture: bool,
    /// Our own data of the object that comes, and the pictures found since.
    own: String,
    there: Vec<String>,
    /// The embedded file that comes: its kind, its data, where its picture will stand, and the storage in it.
    kind: String,
    pub(super) bytes: Vec<u8>,
    half: Option<u8>,
    from: usize,
    storage: Option<(String, Vec<u8>)>,
}

/// The place of a child's edges in its group, as a share of the group's own.
fn within(units: [i32; 4], r: [i32; 4], size: (f32, f32)) -> (f32, f32, f32, f32) {
    let x = size.0 / ((units[2] - units[0]) as f32).max(1.0);
    let y = size.1 / ((units[3] - units[1]) as f32).max(1.0);
    ((r[0] - units[0]) as f32 * x, (r[1] - units[1]) as f32 * y, (r[2] - r[0]) as f32 * x, (r[3] - r[1]) as f32 * y)
}

fn value(text: &str, name: &str) -> Value {
    let text = text.trim();
    if matches!(name, "wzDescription" | "gtextUNICODE") {
        return Value::Text(text.into());
    }
    let number = |t: &str| t.trim().parse::<i64>().unwrap_or(0) as i32;
    if !text.contains(';') {
        return Value::Int(number(text));
    }
    let items = text.split(';').skip(2).map(str::trim).filter(|t| !t.is_empty());
    if text.contains('(') {
        let all = items.filter_map(|t| t.trim_matches(['(', ')']).split_once(',')).map(|(a, b)| [number(a), number(b)]).collect();
        return if name == "fillShadeColors" { Value::Colors(all) } else { Value::Points(all) };
    }
    Value::Parts(items.map(|t| number(t) as u16).collect())
}

impl Reader<'_> {
    /// The words about objects; → done.
    pub(super) fn object_word(&mut self, word: &str, n: i32) -> bool {
        let o = &mut self.objects;
        let dest = match word {
            "shp" | "shpgrp" => {
                o.open.push(Open { group: word == "shpgrp", units: [0, 0, 21600, 21600], spot: Spot { wrap: 3, by: [2, 2], ..Default::default() }, kind: 1, ..Default::default() });
                Dest::Shape
            }
            "shpinst" | "sp" => Dest::ShapeData,
            "shprslt" => Dest::Skip,
            "picprop" => {
                o.of_picture = true;
                Dest::PictureLook
            }
            "sn" => {
                o.name.clear();
                Dest::PropertyName
            }
            "sv" => {
                o.value.clear();
                Dest::PropertyValue
            }
            "shptxt" => {
                self.flows.push(Flow::default());
                (self.state.in_table, self.state.marks) = Default::default();
                Dest::ShapeText
            }
            "object" => {
                (o.kind, o.bytes, o.half, o.storage) = Default::default();
                o.from = self.flows.last().map_or(0, |f| f.inlines.len());
                Dest::Object
            }
            "objclass" => Dest::ObjectKind,
            "objdata" => Dest::ObjectData,
            "result" if self.state.dest == Dest::Object => Dest::FieldResult,
            "omdobj" => {
                o.own.clear();
                Dest::OwnData
            }
            "omdold" => {
                o.there.clear();
                self.flows.push(Flow::default());
                Dest::OwnShown
            }
            _ => {
                let Some(top) = o.open.last_mut() else { return false };
                let s = &mut top.spot;
                match word {
                    "shpleft" => top.edges[0] = n,
                    "shptop" => top.edges[1] = n,
                    "shpright" => top.edges[2] = n,
                    "shpbottom" => top.edges[3] = n,
                    "shpbxmargin" => s.by[0] = 0,
                    "shpbxpage" => s.by[0] = 1,
                    "shpbxcolumn" => s.by[0] = 2,
                    "shpbymargin" => s.by[1] = 0,
                    "shpbypage" => s.by[1] = 1,
                    "shpbypara" => s.by[1] = 2,
                    "shpwr" => s.wrap = n.clamp(0, 5) as u8,
                    "shpwrk" => s.side = n.clamp(0, 3) as u8,
                    "shpfblwtxt" => s.below = n == 1,
                    _ => return false,
                }
                return true;
            }
        };
        self.state.dest = dest;
        true
    }

    /// Letters that say a property or our own data; → done.
    pub(super) fn object_char(&mut self, c: char) -> bool {
        match self.state.dest {
            Dest::PropertyName => self.objects.name.push(c),
            Dest::PropertyValue => self.objects.value.push(c),
            Dest::OwnData => self.objects.own.push(c),
            Dest::ObjectKind => self.objects.kind.push(c),
            Dest::ObjectData => {
                let o = &mut self.objects;
                if let Some(n) = c.to_digit(16).map(|n| n as u8) {
                    match o.half.take() {
                        Some(high) => o.bytes.push(high << 4 | n),
                        None => o.half = Some(n),
                    }
                }
            }
            Dest::Object => {}
            Dest::Shape | Dest::ShapeData | Dest::PictureLook | Dest::OwnShown => {}
            _ => return false,
        }
        true
    }

    /// Is the picture that comes one of a shape (and not one of the text)?
    pub(super) fn in_value(&self) -> bool {
        self.state.dest == Dest::PropertyValue
    }

    fn property(&mut self, name: &str, v: Value) {
        if self.objects.of_picture {
            if let Some(p) = &mut self.pict {
                p.look.named(name, v);
            }
            return;
        }
        let Some(top) = self.objects.open.last_mut() else { return };
        if let Value::Int(n) = v {
            let edge = ["Left", "Top", "Right", "Bottom"].iter().position(|e| name.ends_with(e));
            match (name, edge) {
                ("shapeType", _) => top.kind = n,
                (_, Some(i)) if name.starts_with("rel") => top.inner.get_or_insert_default()[i] = n,
                (_, Some(i)) if name.starts_with("group") => top.units[i] = n,
                _ => top.props.named(name, v),
            }
        } else {
            top.props.named(name, v);
        }
    }

    /// Is this group, or one round it, such a destination?
    fn inside(&self, such: impl Fn(&Dest) -> bool) -> bool {
        such(&self.state.dest) || self.stack.iter().any(|s| such(&s.dest))
    }

    /// A destination of an object ends.
    pub(super) fn end_object(&mut self, dest: &Dest) {
        match dest {
            Dest::PictureLook => self.objects.of_picture = false,
            Dest::ObjectData => {
                let found = crate::embedded::from_rtf_data(&std::mem::take(&mut self.objects.bytes));
                if let Some((_, storage)) = &found {
                    self.objects.there.push(crate::embedded::url(storage));
                }
                self.objects.storage = found;
            }
            Dest::Object => {
                let Some((prog, storage)) = self.objects.storage.take() else { return };
                let kind = std::mem::take(&mut self.objects.kind);
                let prog = if kind.trim().is_empty() { prog } else { kind.trim().to_string() };
                let name = crate::embedded::file_of(&storage).map(|f| f.0).unwrap_or_default();
                let from = self.objects.from;
                let list = &mut self.flow().inlines;
                let from = from.min(list.len());
                let there = list[from..].iter_mut().find_map(|i| if let Inline::Image(i) = i { Some(i) } else { None });
                if let Some(image) = there {
                    crate::embedded::put(image, &storage, &name, &prog, false);
                } else {
                    let mut image = Image::default();
                    crate::embedded::put(&mut image, &storage, &name, &prog, false);
                    list.push(Inline::Image(image));
                }
            }
            Dest::PropertyValue => {
                let (name, text) = (self.objects.name.trim().to_string(), std::mem::take(&mut self.objects.value));
                if name == "gtextUNICODE" {
                    self.objects.word = text.trim().to_string();
                } else if !text.trim().is_empty() {
                    self.property(&name, value(&text, &name));
                }
            }
            Dest::ShapeText => {
                self.end_paragraph(false);
                self.end_table();
                let flow = self.flows.pop().unwrap_or_default();
                if let Some(top) = self.objects.open.last_mut() {
                    top.words = flow.blocks;
                }
            }
            Dest::Shape if self.inside(|d| *d == Dest::Background) => {
                // The colour of the page.
                if let Some(n) = self.objects.open.pop().and_then(|s| s.props.number("fillColor")) {
                    self.doc.look.page_color = format!("#{:02x}{:02x}{:02x}", n & 255, (n >> 8) & 255, (n >> 16) & 255);
                }
            }
            Dest::Shape if !self.objects.word.is_empty() && self.inside(|d| matches!(d, Dest::Header(_))) => {
                // A word across the page: the watermark.
                let Some(shape) = self.objects.open.pop() else { return };
                let mut look = crate::pagex::Watermark::default();
                if let Some(n) = shape.props.number("fillColor") {
                    look.color = format!("#{:02x}{:02x}{:02x}", n & 255, (n >> 8) & 255, (n >> 16) & 255);
                }
                if let Some(n) = shape.props.number("fillOpacity") {
                    look.strength = (n as f32 / 655.36).round() as u32;
                }
                look.angle = (shape.props.number("rotation").unwrap_or(0) as f32 / 65536.0).round();
                let height = util::twips_to_pt((shape.edges[3] - shape.edges[1]) as f32).round();
                look.size = if height == 117.0 { 0.0 } else { height };
                self.doc.look.watermark = std::mem::take(&mut self.objects.word);
                self.doc.look.x.watermark = (look != Default::default()).then_some(look);
            }
            Dest::Shape => {
                self.objects.word.clear();
                if let Some(one) = self.end_shape() {
                    match self.objects.open.last_mut() {
                        Some(group) if group.group => group.parts.push(one),
                        _ => self.flow().inlines.push(one),
                    }
                }
            }
            Dest::OwnShown => {
                let shown = self.flows.pop().unwrap_or_default();
                let own = std::mem::take(&mut self.objects.own);
                let there = std::mem::take(&mut self.objects.there);
                match officeart::restored(&own, &there) {
                    Some(Inline::Shape(s)) if s.kind == "group" => self.flow().inlines.extend(crate::export::hwp_object::parted(s)),
                    Some(one) => self.flow().inlines.push(one),
                    None => self.flow().inlines.extend(shown.inlines),
                }
            }
            _ => {}
        }
    }

    /// The place and size a shape is shown in, through the groups it is in.
    fn box_of(&self, depth: usize, this: &Open) -> (f32, f32, f32, f32) {
        match this.inner.filter(|_| depth > 0) {
            Some(r) => {
                let group = &self.objects.open[depth - 1];
                let (_, _, w, h) = self.box_of(depth - 1, group);
                within(group.units, r, (w, h))
            }
            None => {
                let [l, t, r, b] = this.edges.map(|v| util::twips_to_pt(v as f32));
                (l, t, r - l, b - t)
            }
        }
    }

    fn end_shape(&mut self) -> Option<Inline> {
        let this = self.objects.open.pop()?;
        let deep = self.objects.open.len();
        let in_group = deep > 0 && this.inner.is_some();
        let (x, y, w, h) = self.box_of(deep, &this);
        let two = util::round2;
        let (x, y, w, h) = (two(x), two(y), two(w.max(0.0)), two(h.max(0.0)));
        let mut one = if this.group {
            let mut g = Shape { kind: "group".into(), width: w, height: h, parts: this.parts, ..Default::default() };
            this.props.look(&mut g.fx);
            if g.parts.is_empty() {
                return None;
            }
            Inline::Shape(g)
        } else if let Some(Value::Picture(src)) = this.props.get("pib") {
            let (_, bytes) = util::parse_data_url(src)?;
            let mut i = officeart::found(&bytes, "picture");
            (i.width, i.height) = (w, h);
            this.props.read_picture(&mut i.fx);
            if let Some(Value::Text(t)) = this.props.get("wzDescription") {
                i.alt.clone_from(t);
            }
            Inline::Image(i)
        } else {
            let mut s = this.props.read_shape(this.kind, (w, h));
            this.props.read_text(&mut s, this.words);
            Inline::Shape(s)
        };
        if in_group {
            match &mut one {
                Inline::Image(i) => {
                    i.set_placement("front", "");
                    (i.x, i.y) = (x, y);
                }
                Inline::Shape(s) => s.place = Place::new("front", "", x, y, 0.0),
                _ => {}
            }
        } else {
            officeart::put(&mut one, &Spot { left: x, top: y, width: w, height: h, ..this.spot }, &this.props, 0);
        }
        Some(one)
    }

    /// A picture's bytes are complete.
    pub(super) fn add_picture(&mut self, pict: Pict) {
        let bytes: Vec<u8> = if pict.raw.is_empty() { (0..pict.hex.len() / 2).filter_map(|i| u8::from_str_radix(&pict.hex[i * 2..i * 2 + 2], 16).ok()).collect() } else { pict.raw };
        if bytes.is_empty() {
            return;
        }
        let name = format!("picture.{}", if pict.kind == "dib" { "bmp" } else { pict.kind });
        let src = util::data_url(&bytes, &name);
        self.objects.there.push(src.clone());
        if pict.of_shape {
            let name = self.objects.name.trim().to_string();
            return self.property(&name, Value::Picture(src));
        }
        let mut i = officeart::found(&bytes, &name);
        let (mut w, mut h) = (pict.goal_w, pict.goal_h);
        if w == 0.0 || h == 0.0 {
            if let Some((pw, ph)) = util::image_size(&bytes) {
                (w, h) = (pw as f32 * 0.75, ph as f32 * 0.75);
            } else if matches!(pict.kind, "wmf" | "emf") {
                // (Hundredths of a millimetre.)
                (w, h) = (pict.width * 72.0 / 2540.0, pict.height * 72.0 / 2540.0);
            }
        }
        pict.look.read_picture(&mut i.fx);
        // (Its size was the whole picture's.)
        let cut = pict.cut;
        if cut.iter().any(|v| *v > 0.0) && w > 0.0 && h > 0.0 {
            i.fx.crop = [cut[0] / h, cut[1] / w, cut[2] / h, cut[3] / w].iter().map(|v| util::round2((v * 100.0).max(0.0))).collect();
        }
        (w, h) = ((w - cut[1] - cut[3]).max(1.0), (h - cut[0] - cut[2]).max(1.0));
        (i.width, i.height) = (util::round2(w * pict.scale_x / 100.0), util::round2(h * pict.scale_y / 100.0));
        if let Some(Value::Text(t)) = pict.look.get("wzDescription") {
            i.alt.clone_from(t);
        }
        self.flow().inlines.push(Inline::Image(i));
    }
}
