//! Pictures, charts, decorative text and shapes of a document: putting them in, where they stand, how
//! they look, and the text inside shapes.

use super::*;
use docscore::model::{Graphic, Image, Inline, Place, Shape};
use docscore::objx::ImageX;
use docscore::util::mm_to_pt;

/// What pictures and shapes beside the text share.
struct Float {
    w: f32,
    h: f32,
    place: Place,
    fx: ImageX,
    alt: Option<String>,
}

/// A picture or shape to come: where, and its left, top, width and height when it stands free.
#[derive(Clone)]
pub struct Coming {
    pub at: S,
    pub free: Option<[Option<f32>; 4]>,
    pub graphic: Option<Graphic>,
    pub alt: String,
}

/// Chart kinds of the app by the object model's numbers.
const CHARTS: &[(i64, &str)] = &[(51, "column"), (52, "columnStacked"), (57, "bar"), (58, "barStacked"), (4, "line"), (65, "lineMarkers"), (1, "area"), (76, "areaStacked"), (5, "pie"), (-4120, "doughnut"), (-4169, "scatter"), (-4151, "radar"), (54, "column"), (60, "bar"), (-4101, "line"), (-4102, "pie"), (74, "scatter"), (81, "radar"), (-4100, "column"), (69, "pie")];

/// The lines of the paragraphs in a shape.
fn plain(blocks: &[Block]) -> String {
    let mut out: Vec<String> = Vec::new();
    fn walk(blocks: &[Block], out: &mut Vec<String>) {
        for b in blocks {
            match b {
                Block::Paragraph(p) => out.push(p.plain()),
                Block::Table(t) => t.rows.iter().flat_map(|r| &r.cells).for_each(|c| walk(&c.blocks, out)),
                _ => {}
            }
        }
    }
    walk(blocks, &mut out);
    out.join("\n")
}
fn from_plain(t: &str) -> Vec<Block> {
    t.split('\n').map(|l| Block::para("p", l)).collect()
}

/// Shapes with formatted text say it plainly too; one whose text has no look of its own only plainly.
pub(super) fn settle_boxes(d: &mut Document) {
    d.for_each_inline_mut(&mut |x| {
        if let Inline::Shape(s) = x {
            if !s.blocks.is_empty() {
                s.text = plain(&s.blocks);
                if s.blocks == from_plain(&s.text) {
                    s.blocks.clear();
                }
            }
        }
    });
}

impl WordHost {
    // ───────────────────────── the text in a shape

    /// The shape at a place, to change.
    pub(super) fn shape_mut(&mut self, s: &S) -> Option<&mut Shape> {
        let ix = self.ix(&s.story);
        let l = &ix.leaves[ix.leaf(s.a.get())];
        let mut pos = l.start;
        for x in &mut story::para_mut(self.blocks_mut(&s.story), &l.path)?.inlines {
            let n = story::inline_len(x);
            if s.a.get() < pos + n {
                return if let Inline::Shape(x) = x { Some(x) } else { None };
            }
            pos += n;
        }
        None
    }

    /// The story of a shape's text.
    pub(super) fn box_story(&mut self, s: &S) -> Option<StoryId> {
        let t = self.shape_mut(s)?;
        if t.blocks.is_empty() {
            t.blocks = from_plain(&t.text.clone());
        }
        let k = match self.boxes.iter().position(|b| b.story == s.story && b.at() == s.at()) {
            Some(k) => k,
            None => {
                let (a, b) = s.at();
                let own = self.span(&s.story, a, b);
                self.boxes.push(own);
                self.boxes.len() - 1
            }
        };
        Some(StoryId::Box(k as u32))
    }
    pub(super) fn set_box_text(&mut self, s: &S, t: &str) -> Run<()> {
        self.guard()?;
        let id = self.box_story(s).ok_or_else(no_item)?;
        let n = self.ix(&id).len();
        let all = self.span(&id, 0, n - 1);
        self.put_text(&all, t)
    }

    // ───────────────────────── lists

    /// The shapes and pictures of a story that stand beside its text.
    pub(super) fn floats(&mut self, id: &StoryId) -> Vec<usize> {
        let n = self.ix(id).len();
        let all = self.span(id, 0, n);
        let mut list = self.places(&all, story::DRAWING);
        list.retain(|p| matches!(self.inline_at(id, *p), Some(Inline::Shape(_))));
        let mut pictures = self.places(&all, story::PICTURE);
        pictures.retain(|p| matches!(self.inline_at(id, *p), Some(Inline::Image(i)) if i.placement().0 != "inline"));
        list.append(&mut pictures);
        list.sort_unstable();
        list
    }
    /// The pictures in line with a stretch of text.
    pub(super) fn inline_pictures(&mut self, s: &S) -> Vec<usize> {
        let mut list = self.places(s, story::PICTURE);
        list.retain(|p| matches!(self.inline_at(&s.story, *p), Some(Inline::Image(i)) if i.placement().0 == "inline"));
        list
    }
    /// A shape's name: its own, or what it is and its number.
    pub(super) fn float_name(&mut self, s: &S) -> String {
        match self.inline_at(&s.story, s.a.get()) {
            Some(Inline::Shape(x)) if !x.name.is_empty() => x.name,
            x => {
                let what = match &x { Some(Inline::Image(i)) => if i.graphic.as_ref().is_some_and(|g| g.kind == "chart") { "Chart" } else { "Picture" }, Some(Inline::Shape(x)) if x.kind == "textbox" => "Text Box", Some(Inline::Shape(x)) if x.kind == "group" => "Group", _ => "Shape" };
                let i = self.floats(&s.story).iter().position(|p| *p == s.a.get()).unwrap_or(0);
                format!("{what} {}", i + 1)
            }
        }
    }

    // ───────────────────────── place and look

    fn float_of(&mut self, s: &S) -> Option<Float> {
        Some(match self.inline_at(&s.story, s.a.get())? {
            Inline::Shape(x) => Float { w: x.width, h: x.height, place: x.place, fx: x.fx, alt: None },
            Inline::Image(x) => {
                let (wrap, align) = (x.placement().0.to_string(), x.placement().1.to_string());
                let wrap = if wrap == "inline" { String::new() } else { wrap };
                Float { w: x.width, h: x.height, place: Place { wrap, align, x: x.x, y: x.y, dist: x.dist, fx: None }, fx: x.fx, alt: Some(x.alt) }
            }
            _ => return None,
        })
    }
    fn float_set(&mut self, s: &S, f: Float) -> Run<()> {
        self.change_inline(&s.story, s.a.get(), |x| match x {
            Inline::Shape(x) => (x.width, x.height, x.place, x.fx) = (f.w, f.h, f.place, f.fx),
            Inline::Image(x) => {
                x.set_placement(&f.place.wrap, &f.place.align);
                (x.width, x.height, x.x, x.y, x.dist, x.fx) = (f.w, f.h, f.place.x, f.place.y, f.place.dist, f.fx);
                if let Some(t) = f.alt {
                    x.alt = t;
                }
            }
            _ => {}
        })
    }

    /// Members that pictures and shapes have alike; None: the shape's own.
    pub(super) fn float_call(&mut self, n: &Node, s: &S, part: u8, name: &str, a: &Args) -> Option<Run<Outcome>> {
        let f = self.float_of(s)?;
        let picture = matches!(self.inline_at(&s.story, s.a.get()), Some(Inline::Image(_)));
        let page = self.page_setup(0).clone();
        let (ml, mt) = (mm_to_pt(page.margin_left), mm_to_pt(page.margin_top));
        let sub = |k: u8| give(Node::Shape(s.clone(), k));
        let on = |b: bool| long(if b { -1 } else { 0 });
        Some(match (part, name) {
            (0, "" | "name") => text(&self.float_name(s)),
            (0, "left") => double(match f.fx.align_h.as_str() { "left" => -999_998.0, "center" => -999_995.0, "right" => -999_996.0, _ => if f.fx.rel_h.is_empty() { f.place.x + ml } else { f.fx.rel_x } } as f64),
            (0, "top") => double(match f.fx.align_v.as_str() { "top" => -999_999.0, "middle" => -999_995.0, "bottom" => -999_997.0, _ => if f.fx.rel_v.is_empty() { f.place.y + mt } else { f.fx.rel_y } } as f64),
            (0, "relativehorizontalposition") => long(match f.fx.rel_h.as_str() { "margin" => 0, "page" => 1, _ => 2 }),
            (0, "relativeverticalposition") => long(match f.fx.rel_v.as_str() { "margin" => 0, "page" => 1, _ => 2 }),
            (0, "rotation") => double(f.fx.rotate as f64),
            (0, "flip") => {
                let mut f = f;
                match a.int(0, "flipcmd") { Ok(Some(1)) => f.fx.flip_v = !f.fx.flip_v, Ok(_) => f.fx.flip_h = !f.fx.flip_h, Err(e) => return Some(Err(e)) }
                return Some(self.float_set(s, f).and_then(|()| nothing()));
            }
            (0, "horizontalflip") => on(f.fx.flip_h),
            (0, "verticalflip") => on(f.fx.flip_v),
            (0, "lockaspectratio") => on(!f.fx.unlocked && picture),
            (0, "zorderposition") => long(self.floats(&s.story).iter().position(|p| *p == s.a.get()).map_or(0, |i| i as i64 + 1)),
            (0, "alternativetext" | "title") if picture => text(&f.alt.unwrap_or_default()),
            (0, "incrementrotation") => {
                let k = match a.num(0, "increment") { Ok(k) => k.unwrap_or(0.0) as f32, Err(e) => return Some(Err(e)) };
                let mut f = f;
                f.fx.rotate = (f.fx.rotate + k).rem_euclid(360.0);
                self.float_set(s, f).and_then(|()| nothing())
            }
            (0, "shadow") => sub(7),
            (0, "glow") => sub(9),
            (0, "reflection") => sub(11),
            (0, "softedge") => sub(13),
            (0, "pictureformat") if picture => sub(12),
            (0, "converttoinlineshape") => {
                if !picture {
                    return Some(Err(not_here("Shape.ConvertToInlineShape")));
                }
                let mut f = f;
                f.place = Place::default();
                (f.fx.rel_h, f.fx.rel_v, f.fx.align_h, f.fx.align_v) = Default::default();
                let (x, y) = s.at();
                match self.float_set(s, f) { Ok(()) => give(Node::Picture(self.span(&s.story, x, y))), Err(e) => Err(e) }
            }
            // What a picture has where a shape has its own.
            (0, "width") if picture => return Some(self.part_call(&Node::Picture(s.clone()), "width", Args::default())),
            (0, "height") if picture => return Some(self.part_call(&Node::Picture(s.clone()), "height", Args::default())),
            (0, "type") if picture => long(if self.chart_of(s).is_some() { 3 } else if matches!(self.inline_at(&s.story, s.a.get()), Some(Inline::Image(i)) if i.graphic.as_ref().is_some_and(|g| g.kind == "wordart")) { 15 } else if self.object_of(s).is_some() { 7 } else { 13 }),
            (0, "oleformat") if picture => if self.object_of(s).is_some() { sub(14) } else { Err(no_item()) },
            (14, _) => {
                let Some(e) = self.object_of(s) else { return Some(Err(no_item())) };
                match name {
                    "progid" | "classtype" => text(&e.prog),
                    "displayasicon" => boolean(e.as_icon),
                    "iconlabel" | "label" => text(&f.alt.filter(|a| !a.is_empty()).unwrap_or_else(|| e.name().to_string())),
                    "open" | "activate" | "doverb" | "edit" | "object" => Err(not_here(&format!("OLEFormat.{name}"))),
                    _ => Err(RtError::no_member("OLEFormat", name)),
                }
            }
            (0, "haschart") => on(picture && self.chart_of(s).is_some()),
            (0, "chart") if picture => return Some(self.part_call(&Node::Picture(s.clone()), "chart", Args::default())),
            (0, "autoshapetype") if picture => long(-2),
            (0, "wrapformat") => sub(4),
            (0, "visible") => long(-1),
            (0, "anchor") => {
                let ix = self.ix(&s.story);
                let l = &ix.leaves[ix.leaf(s.a.get())];
                let (a, b) = (l.start, l.end());
                give(Node::Range(self.span(&s.story, a, b)))
            }
            (0, "delete") if picture => self.erase(&s.story, s.a.get(), s.a.get() + 1).and_then(|()| nothing()),
            (0, "select") if picture => {
                let (a, b) = s.at();
                self.selection = self.span(&s.story, a, b);
                nothing()
            }
            (0, "zorder") => {
                // To the front or back, or a step; behind or in front of the text.
                let k = match a.int(0, "zordercmd") { Ok(k) => k.unwrap_or(0), Err(e) => return Some(Err(e)) };
                let orders: Vec<i32> = self.floats(&s.story).into_iter().filter(|p| *p != s.a.get()).filter_map(|p| {
                    let o = self.span(&s.story, p, p + 1);
                    self.float_of(&o).map(|f| f.fx.order)
                }).collect();
                let mut f = f;
                match k {
                    0 => f.fx.order = orders.iter().max().map_or(1, |m| m + 1),
                    1 => f.fx.order = orders.iter().min().map_or(-1, |m| m - 1),
                    2 => f.fx.order = orders.iter().filter(|o| **o >= f.fx.order).min().map_or(f.fx.order, |o| o + 1),
                    3 => f.fx.order = orders.iter().filter(|o| **o <= f.fx.order).max().map_or(f.fx.order, |o| o - 1),
                    4 => f.place.wrap = "front".into(),
                    _ => f.place.wrap = "behind".into(),
                }
                self.float_set(s, f).and_then(|()| nothing())
            }
            (0, "incrementleft" | "incrementtop") => {
                let k = match a.num(0, "increment") { Ok(k) => k.unwrap_or(0.0) as f32, Err(e) => return Some(Err(e)) };
                let mut f = f;
                match (name, f.fx.rel_h.is_empty(), f.fx.rel_v.is_empty()) {
                    ("incrementleft", true, _) => f.place.x += k,
                    ("incrementleft", ..) => f.fx.rel_x += k,
                    (_, _, true) => f.place.y += k,
                    _ => f.fx.rel_y += k,
                }
                self.float_set(s, f).and_then(|()| nothing())
            }
            (1, "textrange") => match self.box_story(s) {
                Some(id) => {
                    let n = self.ix(&id).len();
                    give(Node::Range(self.span(&id, 0, n)))
                }
                None => Err(no_item()),
            },
            (1, "marginleft" | "margintop" | "marginright" | "marginbottom") => {
                let pad = f.fx.obj.as_ref().map(|o| o.pad.clone()).filter(|p| p.len() == 4).unwrap_or_else(|| vec![3.6, 7.2, 3.6, 7.2]);
                double(pad[side(name)])
            }
            (1, "verticalanchor") => long(match f.fx.obj.as_ref().map_or("", |o| o.valign.as_str()) { "middle" => 3, "bottom" => 4, _ => 1 }),
            (1, "orientation") => long(match f.fx.obj.as_ref().map_or("", |o| o.direction.as_str()) { "vertical" => 3, "down" => 5, _ => 1 }),
            (2, "transparency") => double(f.fx.transparency as f64 / 100.0),
            (4, "" | "type") => long(match f.place.wrap.as_str() { "square" => 0, "topBottom" => 4, "behind" => 5, "front" => 3, _ => 7 }),
            (4, "side") => long(match f.fx.obj.as_ref().map_or("", |o| o.side.as_str()) { "left" => 1, "right" => 2, "largest" => 3, _ => 0 }),
            (4, "distancetop" | "distancebottom" | "distanceleft" | "distanceright") => {
                let m = f.fx.obj.as_ref().map(|o| o.margins.clone()).filter(|m| m.len() == 4).unwrap_or_else(|| vec![f.place.dist as f64; 4]);
                double(m[side(name)])
            }
            (4, "allowoverlap") => long(-1),
            (7, "" | "visible") => on(!f.fx.shadow.is_empty()),
            (7, "forecolor") => sub(8),
            (7, "offsetx" | "offsety" | "size" | "blur") => double(f.fx.shadow_dist as f64),
            (8, "" | "rgb") => long(if f.fx.shadow.is_empty() { 0 } else { rgb_number(&f.fx.shadow) }),
            (9, "" | "radius") => double(f.fx.glow_size as f64),
            (9, "color") => sub(10),
            (10, "" | "rgb") => long(if f.fx.glow.is_empty() { 0 } else { rgb_number(&f.fx.glow) }),
            (11, "type" | "") => long(i64::from(f.fx.reflection > 0.0)),
            (11, "size") => double(f.fx.reflection as f64),
            (13, "" | "radius" | "type") => double(f.fx.obj.as_ref().map_or(0.0, |o| o.soft)),
            // Half is as it is.
            (12, "brightness") => double((f.fx.brightness as f64 + 100.0) / 200.0),
            (12, "contrast") => double((f.fx.contrast as f64 + 100.0) / 200.0),
            (12, "colortype") => long(match f.fx.tone.as_str() { "gray" => 2, "black" => 3, _ => 1 }),
            (12, "croptop" | "cropright" | "cropbottom" | "cropleft") => {
                let k = f.fx.crop.get(side(name)).copied().unwrap_or(0.0) / 100.0;
                let of = if matches!(name, "croptop" | "cropbottom") { f.h } else { f.w };
                double((k * of) as f64)
            }
            _ if picture && part == 0 => Err(RtError::no_member(&n.type_name(), name)),
            _ => return None,
        })
    }

    pub(super) fn float_put(&mut self, s: &S, part: u8, name: &str, v: &Value) -> Option<Run<()>> {
        let mut f = self.float_of(s)?;
        let picture = matches!(self.inline_at(&s.story, s.a.get()), Some(Inline::Image(_)));
        let page = self.page_setup(0).clone();
        let (ml, mt) = (mm_to_pt(page.margin_left), mm_to_pt(page.margin_top));
        let mut work = || -> Run<bool> {
            let num = || v.to_f64().map(|x| x as f32);
            let color = || v.to_i32().map(|c| look::color_text(c as i64));
            match (part, name) {
                (0, "left") => {
                    let k = num()?;
                    f.fx.align_h = match k as i64 { -999_998 | -999_994 => "left", -999_995 => "center", -999_996 | -999_993 => "right", _ => "" }.into();
                    if !f.fx.align_h.is_empty() {
                        if f.fx.rel_h.is_empty() {
                            f.fx.rel_h = "margin".into();
                        }
                    } else if f.fx.rel_h.is_empty() {
                        f.place.x = from_page(k, ml, &mut f.fx.rel_h, &mut f.fx.rel_x);
                    } else {
                        f.fx.rel_x = k;
                    }
                }
                (0, "top") => {
                    let k = num()?;
                    f.fx.align_v = match k as i64 { -999_999 | -999_994 => "top", -999_995 => "middle", -999_997 | -999_993 => "bottom", _ => "" }.into();
                    if !f.fx.align_v.is_empty() {
                        if f.fx.rel_v.is_empty() {
                            f.fx.rel_v = "margin".into();
                        }
                    } else if f.fx.rel_v.is_empty() {
                        f.place.y = from_page(k, mt, &mut f.fx.rel_v, &mut f.fx.rel_y);
                    } else {
                        f.fx.rel_y = k;
                    }
                }
                (0, "relativehorizontalposition") => {
                    // It stays where it is, counted from somewhere else.
                    let now = match f.fx.rel_h.as_str() { "page" => f.fx.rel_x - ml, "margin" => f.fx.rel_x, _ => f.place.x };
                    match v.to_i32()? {
                        0 => (f.fx.rel_h, f.fx.rel_x) = ("margin".into(), now),
                        1 => (f.fx.rel_h, f.fx.rel_x) = ("page".into(), now + ml),
                        _ => (f.fx.rel_h, f.place.x) = (String::new(), now.max(0.0)),
                    }
                }
                (0, "relativeverticalposition") => {
                    let now = match f.fx.rel_v.as_str() { "page" => f.fx.rel_y - mt, "margin" => f.fx.rel_y, _ => f.place.y };
                    match v.to_i32()? {
                        0 => (f.fx.rel_v, f.fx.rel_y) = ("margin".into(), now),
                        1 => (f.fx.rel_v, f.fx.rel_y) = ("page".into(), now + mt),
                        _ => (f.fx.rel_v, f.place.y) = (String::new(), now.max(0.0)),
                    }
                }
                (0, "rotation") => f.fx.rotate = num()?.rem_euclid(360.0),
                (0, "lockaspectratio") => f.fx.unlocked = !v.to_bool()?,
                (0, "alternativetext" | "title") if picture => f.alt = Some(v.to_text()?.to_string()),
                (0, "width" | "height") if picture => {
                    let k = num()?.max(1.0);
                    let by = k / if name == "width" { f.w } else { f.h }.max(0.01);
                    (f.w, f.h) = match (name, f.fx.unlocked) { ("width", false) => (k, f.h * by), ("width", true) => (k, f.h), (_, false) => (f.w * by, k), _ => (f.w, k) };
                }
                (0, "name" | "visible") if picture => {}
                (1, "marginleft" | "margintop" | "marginright" | "marginbottom") => {
                    let o = f.fx.more();
                    if o.pad.len() != 4 {
                        o.pad = vec![3.6, 7.2, 3.6, 7.2];
                    }
                    o.pad[side(name)] = v.to_f64()?;
                }
                (1, "verticalanchor") => f.fx.more().valign = match v.to_i32()? { 3 => "middle", 4 => "bottom", _ => "" }.into(),
                (1, "orientation") => f.fx.more().direction = match v.to_i32()? { 2 | 3 | 4 => "vertical", 5 | 6 => "down", _ => "" }.into(),
                (2, "transparency") => f.fx.transparency = num()?.clamp(0.0, 1.0) * 100.0,
                (4, "" | "type") => {
                    let w = match v.to_i32()? { 0..=2 => "square", 4 => "topBottom", 5 => "behind", 7 => "", _ => "front" };
                    f.place = Place::new(w, if f.place.align.is_empty() { "left" } else { &f.place.align }, f.place.x, f.place.y, f.place.dist);
                }
                (4, "side") => f.fx.more().side = match v.to_i32()? { 1 => "left", 2 => "right", 3 => "largest", _ => "" }.into(),
                (4, "distancetop" | "distancebottom" | "distanceleft" | "distanceright") => {
                    let d = f.place.dist as f64;
                    let o = f.fx.more();
                    if o.margins.len() != 4 {
                        o.margins = vec![d; 4];
                    }
                    o.margins[side(name)] = v.to_f64()?;
                }
                (7, "" | "visible") => {
                    let on = v.to_bool()?;
                    if !on {
                        f.fx.shadow.clear();
                    } else if f.fx.shadow.is_empty() {
                        (f.fx.shadow, f.fx.shadow_dist) = ("#808080".into(), 3.0);
                    }
                }
                (7, "offsetx" | "offsety" | "blur") => {
                    f.fx.shadow_dist = num()?.abs();
                    if f.fx.shadow.is_empty() {
                        f.fx.shadow = "#808080".into();
                    }
                }
                (7, "transparency" | "style" | "type" | "size" | "obscured" | "rotatewithshape") => return Ok(true),
                (7, "forecolor") | (8, "" | "rgb") => {
                    f.fx.shadow = color()?;
                    f.fx.shadow_dist = if f.fx.shadow_dist == 0.0 { 3.0 } else { f.fx.shadow_dist };
                }
                (9, "" | "radius") => {
                    f.fx.glow_size = num()?.max(0.0);
                    if f.fx.glow_size == 0.0 { f.fx.glow.clear() } else if f.fx.glow.is_empty() { f.fx.glow = "#4472c4".into() }
                }
                (9, "color") | (10, "" | "rgb") => {
                    f.fx.glow = color()?;
                    f.fx.glow_size = if f.fx.glow_size == 0.0 { 5.0 } else { f.fx.glow_size };
                }
                (9, "transparency") => return Ok(true),
                (11, "" | "type") => f.fx.reflection = match v.to_i32()? { 0 => 0.0, k if k <= 3 => 35.0, k if k <= 6 => 55.0, _ => 90.0 },
                (11, "size") => f.fx.reflection = num()?.clamp(0.0, 100.0),
                (13, "" | "radius") => f.fx.more().soft = v.to_f64()?.max(0.0),
                (13, "type") => f.fx.more().soft = match v.to_i32()? { 1 => 1.0, 2 => 2.5, 3 => 5.0, 4 => 10.0, 5 => 25.0, 6 => 50.0, _ => 0.0 },
                (12, "brightness") => f.fx.brightness = num()?.clamp(0.0, 1.0) * 200.0 - 100.0,
                (12, "contrast") => f.fx.contrast = num()?.clamp(0.0, 1.0) * 200.0 - 100.0,
                (12, "colortype") => f.fx.tone = match v.to_i32()? { 2 => "gray", 3 => "black", _ => "" }.into(),
                (12, "croptop" | "cropright" | "cropbottom" | "cropleft") => {
                    if f.fx.crop.len() != 4 {
                        f.fx.crop = vec![0.0; 4];
                    }
                    let of = if matches!(name, "croptop" | "cropbottom") { f.h } else { f.w }.max(0.01);
                    f.fx.crop[side(name)] = (num()? / of * 100.0).clamp(0.0, 95.0);
                }
                _ => return Ok(false),
            }
            Ok(true)
        };
        match work() {
            Ok(true) => Some(self.float_set(s, f)),
            Ok(false) => None,
            Err(e) => Some(Err(e)),
        }
    }

    // ───────────────────────── putting them in

    /// Where a new picture or shape is anchored: the range given, or the selection.
    fn anchor(&mut self, v: Option<Value>, or: &S) -> Run<S> {
        let s = match v {
            Some(v) => self.span_arg(v)?,
            None => or.clone(),
        };
        let (a, b) = s.at();
        Ok(self.span(&s.story, a, b))
    }

    pub(super) fn add_float(&mut self, name: &str, free: bool, or: &S, a: &Args) -> Run<Outcome> {
        self.guard()?;
        let pt = |v: Option<f64>| v.map(|v| v as f32).filter(|v| *v >= 0.0);
        match name {
            "addpicture" => {
                let path = a.need(0, "filename")?.to_text()?.to_string();
                let (at, place) = if free {
                    (self.anchor(a.get(7, "anchor"), or)?, Some([a.num(3, "left")?.map(|v| v as f32), a.num(4, "top")?.map(|v| v as f32), pt(a.num(5, "width")?), pt(a.num(6, "height")?)]))
                } else {
                    (self.anchor(a.get(3, "range"), or)?, None)
                };
                self.ask(json!({ "kind": "picture", "path": path }), Pending::Picture(Coming { at, free: place, graphic: None, alt: String::new() }))
            }
            "addoleobject" => {
                // A file becomes an object; a new object of a class would need its program.
                let Some(path) = a.text(1, "filename")?.filter(|p| !p.is_empty()) else {
                    return Err(RtError::say(445, "Give a file name: new objects of other programs cannot be made.", "파일 이름을 지정하세요. 다른 프로그램의 새 개체는 만들 수 없습니다."));
                };
                if a.flag(2, "linktofile")?.unwrap_or(false) {
                    return Err(not_here("AddOLEObject LinkToFile"));
                }
                let icon = a.flag(3, "displayasicon")?.unwrap_or(false);
                let label = a.text(6, "iconlabel")?.unwrap_or_default();
                let (at, place) = if free {
                    (self.anchor(a.get(11, "anchor"), or)?, Some([a.num(7, "left")?.map(|v| v as f32), a.num(8, "top")?.map(|v| v as f32), pt(a.num(9, "width")?), pt(a.num(10, "height")?)]))
                } else {
                    (self.anchor(a.get(7, "range"), or)?, None)
                };
                self.ask(json!({ "kind": "bytes", "path": path }), Pending::Object(Coming { at, free: place, graphic: None, alt: label }, icon))
            }
            "addtexteffect" => {
                let t = a.need(1, "text")?.to_text()?.to_string();
                let data = crate::freeform::text_effect(a, "#2f5496")?.art.unwrap_or(Json::Null);
                let at = self.anchor(a.get(8, "anchor"), or)?;
                let place = Some([a.num(6, "left")?.map(|v| v as f32), a.num(7, "top")?.map(|v| v as f32), None, None]);
                self.ask(json!({ "kind": "drawArt", "art": data }), Pending::Picture(Coming { at, free: place, graphic: Some(Graphic { kind: "wordart".into(), data }), alt: t }))
            }
            _ => {
                // AddChart(Type, Range or Left…), AddChart2(Style, Type, …).
                let o = usize::from(name == "addchart2");
                let kind = a.int(o, if o == 1 { "xlcharttype" } else { "type" })?.unwrap_or(51);
                let kind = CHARTS.iter().find(|k| k.0 == kind).map(|k| k.1).ok_or_else(|| not_here(&format!("AddChart({kind})")))?;
                let (at, place) = if free {
                    (self.anchor(a.get(o + 5, "anchor"), or)?, Some([a.num(o + 1, "left")?.map(|v| v as f32), a.num(o + 2, "top")?.map(|v| v as f32), pt(a.num(o + 3, "width")?), pt(a.num(o + 4, "height")?)]))
                } else {
                    (self.anchor(a.get(o + 1, "range"), or)?, None)
                };
                let ko = vba::run::korean();
                let name = |k: usize, en: &str, kor: &str| format!("{} {k}", if ko { kor } else { en });
                let series: Vec<Json> = [[4.3, 2.5, 3.5, 4.5], [2.4, 4.4, 1.8, 2.8], [2.0, 2.0, 3.0, 5.0]].iter().enumerate().take(if matches!(kind, "pie" | "doughnut") { 1 } else { 3 }).map(|(i, v)| json!({ "name": name(i + 1, "Series", "계열"), "values": v })).collect();
                let data = json!({ "kind": kind, "title": "", "categories": (1..=4).map(|k| name(k, "Category", "항목")).collect::<Vec<_>>(), "series": series, "legend": "bottom" });
                let size = [place.and_then(|p| p[2]).unwrap_or(360.0), place.and_then(|p| p[3]).unwrap_or(216.0)];
                let place = place.map(|p| [p[0], p[1], Some(size[0]), Some(size[1])]);
                let image = Image { width: size[0], height: size[1], graphic: Some(Graphic { kind: "chart".into(), data }), ..Default::default() };
                self.put_picture(&at, place, image)
            }
        }
    }

    /// The page read or drew a picture: it goes in.
    pub(super) fn take_picture(&mut self, c: Coming, answer: &Json) -> Run<Outcome> {
        let src = answer["src"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| match answer["error"].as_str() {
            Some(e) => RtError::app(e.to_string()),
            None => RtError::say(5152, "This is not a valid file name.", "올바른 그림 파일이 아닙니다."),
        })?;
        let (w, h) = (answer["width"].as_f64().unwrap_or(96.0) as f32 * 0.75, answer["height"].as_f64().unwrap_or(96.0) as f32 * 0.75);
        let image = Image { src: src.to_string(), width: w, height: h, alt: c.alt, graphic: c.graphic, ..Default::default() };
        self.put_picture(&c.at, c.free, image)
    }

    /// The page read a file: it goes in as an object.
    pub(super) fn take_object(&mut self, c: Coming, icon: bool, answer: &Json) -> Run<Outcome> {
        let (name, data) = Self::file_answer(answer)?;
        let mut image = docscore::embedded::picture(&name, &data).ok_or_else(|| RtError::say(5152, "This file cannot be embedded.", "이 파일은 넣을 수 없습니다."))?;
        image.fx.more().as_icon = icon;
        if !c.alt.is_empty() {
            image.alt = c.alt;
        }
        self.put_picture(&c.at, c.free, image)
    }

    /// The embedded file of a picture.
    fn object_of(&mut self, s: &S) -> Option<docscore::embedded::Embedded> {
        match self.inline_at(&s.story, s.a.get()) {
            Some(Inline::Image(i)) => docscore::embedded::of(&i),
            _ => None,
        }
    }

    fn put_picture(&mut self, at: &S, free: Option<[Option<f32>; 4]>, mut image: Image) -> Run<Outcome> {
        let page = self.page_setup(0).clone();
        let (w, h) = (image.width.max(1.0), image.height.max(1.0));
        if let Some([left, top, width, height]) = free {
            (image.width, image.height) = match (width, height) { (Some(a), Some(b)) => (a, b), (Some(a), None) => (a, h * a / w), (None, Some(b)) => (w * b / h, b), _ => (w, h) };
            image.set_placement("front", "");
            // Without a place it stands where its paragraph begins.
            image.x = left.map_or(0.0, |l| from_page(l, mm_to_pt(page.margin_left), &mut image.fx.rel_h, &mut image.fx.rel_x));
            image.y = top.map_or(0.0, |t| from_page(t, mm_to_pt(page.margin_top), &mut image.fx.rel_v, &mut image.fx.rel_y));
        } else {
            // No wider than the text.
            let most = mm_to_pt(page.width - page.margin_left - page.margin_right) / page.columns.max(1) as f32;
            let k = (most / w).min(1.0);
            (image.width, image.height) = (w * k, h * k);
            let (a, b) = at.at();
            let b = if b > a && matches!(self.ix(&at.story).text[b - 1], '\r' | story::CELL) { b - 1 } else { b };
            self.erase(&at.story, a, b)?;
        }
        let (p, q) = self.put_inline(&at.story, at.a.get(), Inline::Image(image))?;
        let s = self.span(&at.story, p, q);
        give(if free.is_some() { Node::Shape(s, 0) } else { Node::Picture(s) })
    }

    // ───────────────────────── charts

    pub(super) fn chart_of(&mut self, s: &S) -> Option<Json> {
        match self.inline_at(&s.story, s.a.get())? {
            Inline::Image(i) => i.graphic.filter(|g| g.kind == "chart").map(|g| g.data),
            _ => None,
        }
    }
    /// Changes a chart; the page draws it anew.
    fn change_chart(&mut self, s: &S, f: impl FnOnce(&mut Json)) -> Run<()> {
        self.change_inline(&s.story, s.a.get(), |x| {
            if let Inline::Image(i) = x {
                if let Some(g) = &mut i.graphic {
                    f(&mut g.data);
                    i.src.clear();
                }
            }
        })
    }

    pub(super) fn chart_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let (Node::Chart(s) | Node::ChartTitle(s) | Node::SeriesAll(s) | Node::Series(s, _)) = n else { return Err(RtError::new(438)) };
        let c = self.chart_of(s).ok_or_else(no_item)?;
        let count = c["series"].as_array().map_or(0, Vec::len);
        match n {
            Node::Chart(_) => match name {
                "charttype" => long(CHARTS.iter().find(|k| Some(k.1) == c["kind"].as_str()).map_or(51, |k| k.0)),
                "hastitle" => boolean(c["title"].as_str().is_some_and(|t| !t.is_empty())),
                "charttitle" => give(Node::ChartTitle(s.clone())),
                "haslegend" => boolean(!matches!(c["legend"].as_str(), Some("" | "none")) && c["legend"] != json!(false)),
                "seriescollection" | "fullseriescollection" => self.maybe_item(Node::SeriesAll(s.clone()), a),
                "refresh" | "select" => nothing(),
                "chartdata" | "setsourcedata" => Err(RtError::say(445, "A document's chart has no workbook behind it here: set SeriesCollection(n).Name, .Values and .XValues.", "여기서는 문서의 차트에 통합 문서가 없습니다. SeriesCollection(n).Name, .Values, .XValues 를 설정하세요.")),
                _ => Err(RtError::no_member("Chart", name)),
            },
            Node::ChartTitle(_) => match name {
                "" | "text" | "caption" => text(c["title"].as_str().unwrap_or("")),
                "delete" => self.change_chart(s, |c| c["title"] = json!("")).and_then(|()| nothing()),
                _ => Err(RtError::no_member("ChartTitle", name)),
            },
            Node::SeriesAll(_) => match name {
                "count" => long(count as i64),
                "item" | "" => {
                    let i = match which(&self.plain(a.need(0, "index")?)?)? {
                        Which::At(i) => Some(i).filter(|i| *i < count),
                        Which::Name(n) => c["series"].as_array().and_then(|l| l.iter().position(|x| x["name"].as_str().is_some_and(|t| t.to_lowercase() == n))),
                    }.ok_or_else(no_item)?;
                    give(Node::Series(s.clone(), i))
                }
                "newseries" => {
                    self.change_chart(s, |c| if let Some(l) = c["series"].as_array_mut() { l.push(json!({ "name": format!("Series{}", count + 1), "values": [] })) })?;
                    give(Node::Series(s.clone(), count))
                }
                _ => Err(RtError::no_member("SeriesCollection", name)),
            },
            Node::Series(_, i) => {
                let one = &c["series"][*i];
                let list = |l: &Json| done(Value::Array(Rc::new(vba::run::value::Array::list(l.as_array().into_iter().flatten().map(|v| v.as_f64().map_or_else(|| Value::str(v.as_str().unwrap_or("")), Value::Double)).collect()))));
                match name {
                    "" | "name" => text(one["name"].as_str().unwrap_or("")),
                    "values" => list(&one["values"]),
                    "xvalues" => list(&c["categories"]),
                    "delete" => {
                        self.change_chart(s, |c| if let Some(l) = c["series"].as_array_mut() { l.remove(*i); })?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Series", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn chart_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let items = |v: &Value| -> Run<Vec<Value>> {
            Ok(match v {
                Value::Array(a) => a.data.to_vec(),
                v => v.to_text()?.trim_matches(|c| matches!(c, '=' | '{' | '}')).split(',').map(|t| Value::str(t.trim().trim_matches('"'))).collect(),
            })
        };
        match (n, name) {
            (Node::Chart(s), "charttype") => {
                let k = v.to_i32()? as i64;
                let kind = CHARTS.iter().find(|x| x.0 == k).ok_or_else(|| not_here(&format!("ChartType {k}")))?.1;
                self.change_chart(s, |c| c["kind"] = json!(kind))
            }
            (Node::Chart(s), "hastitle") => {
                let on = v.to_bool()?;
                let t = if vba::run::korean() { "차트 제목" } else { "Chart Title" };
                self.change_chart(s, |c| if !on { c["title"] = json!("") } else if c["title"].as_str().is_none_or(str::is_empty) { c["title"] = json!(t) })
            }
            (Node::Chart(s), "haslegend") => {
                let on = v.to_bool()?;
                self.change_chart(s, |c| c["legend"] = json!(if on { "bottom" } else { "none" }))
            }
            (Node::Chart(_), "chartstyle") => Ok(()),
            (Node::ChartTitle(s), "" | "text" | "caption") | (Node::Chart(s), "charttitle") => {
                let t = v.to_text()?.to_string();
                self.change_chart(s, |c| c["title"] = json!(t))
            }
            (Node::Series(s, i), "name") => {
                let t = v.to_text()?.trim_start_matches('=').trim_matches('"').to_string();
                self.change_chart(s, |c| c["series"][*i]["name"] = json!(t))
            }
            (Node::Series(s, i), "values") => {
                let l = items(&v)?.iter().map(|v| v.to_f64()).collect::<Run<Vec<f64>>>()?;
                self.change_chart(s, |c| c["series"][*i]["values"] = json!(l))
            }
            (Node::Series(s, _), "xvalues") => {
                let l = items(&v)?.iter().map(|v| v.to_text().map(|t| t.to_string())).collect::<Run<Vec<String>>>()?;
                self.change_chart(s, |c| c["categories"] = json!(l))
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

/// A distance from the page's corner as one from the text; in the margin it stays one from the page.
pub(super) fn from_page(k: f32, margin: f32, from: &mut String, distance: &mut f32) -> f32 {
    if k < margin {
        (*from, *distance) = ("page".into(), k);
        return 0.0;
    }
    k - margin
}

/// Top, right, bottom, left by a member's last word.
fn side(name: &str) -> usize {
    ["top", "right", "bottom", "left"].iter().position(|s| name.ends_with(s)).unwrap_or(0)
}
