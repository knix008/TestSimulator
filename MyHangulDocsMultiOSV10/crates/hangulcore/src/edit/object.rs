//! Drawn objects, pictures, text boxes, equations and charts. Sizes and places are millimetres.
use super::format::*;
use super::*;
use crate::layout::{mul, place_matrix};
use base64::Engine as _;

pub const WRAPS: [&str; 6] = ["square", "topbottom", "behind", "front", "tight", "through"];
const HRELS: [&str; 4] = ["paper", "page", "column", "para"];
const VRELS: [&str; 3] = ["paper", "page", "para"];
const HALIGNS: [&str; 5] = ["left", "center", "right", "inside", "outside"];
const VALIGNS: [&str; 5] = ["top", "center", "bottom", "inside", "outside"];
const SIDES: [&str; 4] = ["both", "left", "right", "largest"];
const CAPS: [&str; 4] = ["left", "right", "top", "bottom"];
const DASHES: [&str; 7] = ["none", "solid", "dash", "dot", "dashdot", "dashdotdot", "longdash"];

pub fn from_base64(s: &str) -> Option<Vec<u8>> {
    let s = s.split_once("base64,").map_or(s, |x| x.1);
    base64::engine::general_purpose::STANDARD.decode(s.trim()).ok()
}
pub fn to_base64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}
/// The size of the box around an object that has been turned.
fn turned(w: i32, h: i32, angle: i32) -> (i32, i32) {
    if angle % 360 == 0 { return (w, h) }
    let (s, c) = (angle as f64).to_radians().sin_cos();
    (((w as f64 * c).abs() + (h as f64 * s).abs()) as i32, ((w as f64 * s).abs() + (h as f64 * c).abs()) as i32)
}
pub fn new_shape(w: i32, h: i32, geom: Geom) -> Shape {
    let (w, h) = (w.max(1), h.max(1));
    let mut line = DrawLine { color: 0, width: 33, ..Default::default() };
    line.set_kind(1);
    let mut common = ObjCommon::inline_of(w, h);
    common.set_inline(0);
    common.set_hrel(3);
    common.set_wrap(3);
    common.set_overlap(1);
    Shape { common, comp: Comp { ver: 1, ow: w, oh: h, w, h, cx: w / 2, cy: h / 2, line, geom, ..Default::default() }, caption: None }
}
/// Ready shapes by name, as points in a box.
pub fn preset(kind: &str, w: i32, h: i32) -> Option<Geom> {
    let p = |v: &[(f64, f64)]| {
        let mut v: Vec<(i32, i32)> = v.iter().map(|q| ((q.0 * w as f64) as i32, (q.1 * h as f64) as i32)).collect();
        v.push(v[0]);
        Geom::Polygon(v)
    };
    let around = |n: usize, inner: f64, from: f64| {
        let k = if inner < 1.0 { n * 2 } else { n };
        p(&(0..k).map(|i| {
            let a = (from + 360.0 * i as f64 / k as f64).to_radians();
            let r = if inner < 1.0 && i % 2 == 1 { inner } else { 1.0 };
            (0.5 + 0.5 * r * a.cos(), 0.5 + 0.5 * r * a.sin())
        }).collect::<Vec<_>>())
    };
    let box4 = [(0, 0), (w, 0), (w, h), (0, h)];
    let circle = |attr| Geom::Ellipse { attr, c: (w / 2, h / 2), a: (w, h / 2), b: (w / 2, h), s: (0, 0), e: (0, 0), s2: (0, 0), e2: (0, 0) };
    Some(match kind {
        "line" | "arrow" => Geom::Line { a: (0, 0), b: (w, h), attr: 0 },
        "rect" | "textbox" => Geom::Rect { round: 0, pts: box4 },
        "roundrect" => Geom::Rect { round: 20, pts: box4 },
        "capsule" => Geom::Rect { round: 50, pts: box4 },
        "ellipse" => circle(0),
        "arc" => Geom::Arc { kind: 0, c: (0, h), a: (0, 0), b: (w, h) },
        "pie" => Geom::Arc { kind: 1, c: (0, h), a: (0, 0), b: (w, h) },
        "chord" => Geom::Arc { kind: 2, c: (0, h), a: (0, 0), b: (w, h) },
        "triangle" => p(&[(0.5, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        "righttriangle" => p(&[(0.0, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        "diamond" => p(&[(0.5, 0.0), (1.0, 0.5), (0.5, 1.0), (0.0, 0.5)]),
        "parallelogram" => p(&[(0.25, 0.0), (1.0, 0.0), (0.75, 1.0), (0.0, 1.0)]),
        "trapezoid" => p(&[(0.2, 0.0), (0.8, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        "pentagon" => around(5, 1.0, -90.0),
        "hexagon" => p(&[(0.25, 0.0), (0.75, 0.0), (1.0, 0.5), (0.75, 1.0), (0.25, 1.0), (0.0, 0.5)]),
        "octagon" => p(&[(0.3, 0.0), (0.7, 0.0), (1.0, 0.3), (1.0, 0.7), (0.7, 1.0), (0.3, 1.0), (0.0, 0.7), (0.0, 0.3)]),
        "star4" => around(4, 0.38, -90.0),
        "star5" => around(5, 0.4, -90.0),
        "star8" => around(8, 0.6, -90.0),
        "burst" => around(12, 0.72, -90.0),
        "cross" => p(&[(0.33, 0.0), (0.67, 0.0), (0.67, 0.33), (1.0, 0.33), (1.0, 0.67), (0.67, 0.67), (0.67, 1.0), (0.33, 1.0), (0.33, 0.67), (0.0, 0.67), (0.0, 0.33), (0.33, 0.33)]),
        "arrow_right" => p(&[(0.0, 0.25), (0.65, 0.25), (0.65, 0.0), (1.0, 0.5), (0.65, 1.0), (0.65, 0.75), (0.0, 0.75)]),
        "arrow_left" => p(&[(1.0, 0.25), (0.35, 0.25), (0.35, 0.0), (0.0, 0.5), (0.35, 1.0), (0.35, 0.75), (1.0, 0.75)]),
        "arrow_up" => p(&[(0.25, 1.0), (0.25, 0.35), (0.0, 0.35), (0.5, 0.0), (1.0, 0.35), (0.75, 0.35), (0.75, 1.0)]),
        "arrow_down" => p(&[(0.25, 0.0), (0.25, 0.65), (0.0, 0.65), (0.5, 1.0), (1.0, 0.65), (0.75, 0.65), (0.75, 0.0)]),
        "arrow_updown" => p(&[(0.5, 0.0), (0.0, 0.25), (0.25, 0.25), (0.25, 0.75), (0.0, 0.75), (0.5, 1.0), (1.0, 0.75), (0.75, 0.75), (0.75, 0.25), (1.0, 0.25)]),
        "arrow_both" => p(&[(0.0, 0.5), (0.25, 0.0), (0.25, 0.25), (0.75, 0.25), (0.75, 0.0), (1.0, 0.5), (0.75, 1.0), (0.75, 0.75), (0.25, 0.75), (0.25, 1.0)]),
        "chevron" => p(&[(0.0, 0.0), (0.7, 0.0), (1.0, 0.5), (0.7, 1.0), (0.0, 1.0), (0.3, 0.5)]),
        "homeplate" => p(&[(0.0, 0.0), (0.75, 0.0), (1.0, 0.5), (0.75, 1.0), (0.0, 1.0)]),
        "callout" => p(&[(0.0, 0.0), (1.0, 0.0), (1.0, 0.72), (0.45, 0.72), (0.2, 1.0), (0.25, 0.72), (0.0, 0.72)]),
        "bracket_left" | "bracket_right" => {
            let r = kind.ends_with("right");
            let x = |v: f64| ((if r { 1.0 - v } else { v }) * w as f64) as i32;
            Geom::Polygon(vec![(x(1.0), 0), (x(0.0), 0), (x(0.0), h), (x(1.0), h)])
        }
        "heart" | "cloud" => {
            let v: &[(f64, f64)] = if kind == "heart" {
                &[(0.5, 0.25), (0.5, 0.0), (0.0, -0.05), (0.0, 0.32), (0.0, 0.6), (0.35, 0.78), (0.5, 1.0), (0.65, 0.78), (1.0, 0.6), (1.0, 0.32), (1.0, -0.05), (0.5, 0.0), (0.5, 0.25)]
            } else {
                &[(0.2, 0.85), (-0.05, 0.85), (-0.05, 0.45), (0.15, 0.45), (0.12, 0.1), (0.45, 0.0), (0.52, 0.2), (0.7, 0.0), (0.92, 0.2), (0.85, 0.45), (1.05, 0.5), (1.02, 0.85), (0.8, 0.85), (0.65, 1.02), (0.35, 1.02), (0.2, 0.85)]
            };
            let q: Vec<(i32, i32)> = v.iter().map(|q| ((q.0 * w as f64) as i32, (q.1 * h as f64) as i32)).collect();
            let n = q.len() - 1;
            Geom::Curve(q, vec![1; n])
        }
        _ => return None,
    })
}

pub fn kind_of(c: &Ctrl) -> &'static str {
    match c {
        Ctrl::Table(_) => "table",
        Ctrl::Equation(_) => "equation",
        Ctrl::Form(_) => "form",
        Ctrl::Shape(s) => match &s.comp.geom {
            Geom::Picture(_) => "picture",
            Geom::Group(_) => "group",
            Geom::TextArt(_) => "textart",
            Geom::Ole { chart: Some(_), .. } => "chart",
            Geom::Ole { .. } => "ole",
            Geom::Line { .. } => "line",
            _ if s.comp.text.is_some() => "textbox",
            _ => "shape",
        },
        _ => "other",
    }
}

impl Editor {
    pub fn the_object(&self, v: &Value) -> Result<Obj, String> {
        if let Some(o) = v.get("obj").and_then(Obj::from) {
            return self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).map(|_| o).ok_or("no such object".into());
        }
        if let Some(o) = self.sel.objs.first() {
            return Ok(o.clone());
        }
        // The object around the caret.
        let h = &self.sel.head;
        for n in (0..h.steps.len()).rev() {
            let s = h.steps[n];
            if s.0 < MEMO && self.doc.ctrl(h.sec, &h.steps[..n], s.0 as usize, s.1 as usize).is_some_and(|c| c.common().is_some()) {
                return Ok(Obj { sec: h.sec, steps: h.steps[..n].to_vec(), para: s.0 as usize, ctrl: s.1 as usize });
            }
        }
        fail("select an object first")
    }
    fn objects(&self, v: &Value) -> Result<Vec<Obj>, String> {
        if v.get("obj").is_none() && self.sel.objs.len() > 1 {
            return Ok(self.sel.objs.clone());
        }
        self.the_object(v).map(|o| vec![o])
    }
    pub fn select_objects(&mut self, v: Vec<Obj>) -> Res {
        let v: Vec<Obj> = v.into_iter().filter(|o| self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).is_some_and(|c| c.common().is_some())).collect();
        let Some(o) = v.last() else { return fail("no such object") };
        let off = self.doc.list(o.sec, &o.steps).unwrap()[o.para].ctrl_pos(o.ctrl);
        self.caret_to(Pos::new(o.sec, &o.steps, o.para, off));
        self.sel.objs = v;
        ok()
    }
    /// All objects of the document, in order.
    pub fn all_objects(&self) -> Vec<Obj> {
        fn look(l: &[Arc<Para>], sec: usize, steps: &[Step], out: &mut Vec<Obj>) {
            for (i, p) in l.iter().enumerate() {
                for (n, c) in p.ctrls.iter().enumerate() {
                    if c.common().is_some() { out.push(Obj { sec, steps: steps.to_vec(), para: i, ctrl: n }) }
                    for k in c.lists() {
                        let mut s = steps.to_vec();
                        s.push((i as u32, n as u32, k as u32));
                        look(c.list(k).unwrap(), sec, &s, out);
                    }
                }
            }
        }
        let mut v = vec![];
        for (i, s) in self.doc.sections.iter().enumerate() { look(&s.paras, i, &[], &mut v) }
        v
    }
    pub fn delete_objects(&mut self) -> Res {
        let mut v = std::mem::take(&mut self.sel.objs);
        v.sort_by_key(|o| (o.sec, o.steps.clone(), o.para, o.ctrl));
        for o in v.iter().rev() {
            let at = Pos::new(o.sec, &o.steps, o.para, 0);
            let off = self.doc.para(&at).ok_or("no such object")?.ctrl_pos(o.ctrl);
            self.cut_range(&Range { sec: o.sec, steps: o.steps.clone(), a: (o.para, off), b: (o.para, off + 1) })?;
            self.caret_to(at.at(o.para, off));
        }
        ok()
    }
    /// The first paragraph of the body text on a page, and where an anchored object at (x, y) stands.
    fn anchor(&mut self, page: usize) -> Pos {
        let pages = self.layout().pages.len();
        let p = &self.layout().pages[page.min(pages - 1)];
        let (sec, first) = (p.sec, p.paras.0);
        let l = &self.doc.sections[sec].paras;
        // A paragraph that began on the page before would take the object there.
        let cut = page > 0 && self.lay.as_ref().unwrap().pages[page - 1].sec == sec && self.lay.as_ref().unwrap().pages[page - 1].paras.1 >= first;
        let n = if cut && first + 1 < l.len() && first < self.lay.as_ref().unwrap().pages[page].paras.1 { first + 1 } else { first };
        Pos::new(sec, &[], n, 0)
    }
    /// Puts an object at the caret, or on a page at a place measured from the paper.
    pub fn put_object(&mut self, mut c: Ctrl, v: &Value) -> Result<Obj, String> {
        if let (Some(page), Some(x), Some(y)) = (v.i("page"), v.mm("x"), v.mm("y")) {
            let at = self.anchor(page.max(0) as usize);
            self.caret_to(at);
            let o = c.common_mut().unwrap();
            o.set_inline(0);
            o.set_hrel(0);
            o.set_vrel(0);
            (o.x, o.y) = (x, y);
        } else if v.b("inline") == Some(true) {
            c.common_mut().unwrap().set_inline(1);
        }
        let z = self.top_z() + 1;
        let o = c.common_mut().unwrap();
        o.z = z;
        if o.id == 0 { o.id = next_rev() as u32 | 0x4000_0000 }
        if self.sel.objs.is_empty() { self.delete_selection()?; }
        self.sel.objs.clear();
        let o = self.put_ctrl(c)?;
        self.select_objects(vec![o.clone()])?;
        let mut rest = v.clone();
        if let Some(m) = rest.as_object_mut() {
            for k in ["obj", "width", "height", "page", "inline", "kind", "type", "data", "text"] { m.remove(k); }
            if v.get("page").is_some() { m.remove("x"); m.remove("y"); }
            if !m.is_empty() { self.set_object(&rest)?; }
        }
        Ok(o)
    }
    pub fn top_z(&self) -> i32 {
        self.all_objects().iter().filter_map(|o| self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl)?.common().map(|c| c.z)).max().unwrap_or(0)
    }
    pub fn insert_shape(&mut self, v: &Value) -> Res {
        let kind = if v.s("kind").is_empty() { "rect" } else { v.s("kind") }.to_string();
        let mut w = v.mm("width").unwrap_or(mm(40));
        let mut h = v.mm("height").unwrap_or(mm(25));
        let mut geom = None;
        if let Some(a) = v.get("points").and_then(|p| p.as_array()) {
            // Drawn by hand: points in millimetres from the corner of the box.
            let p: Vec<(i32, i32)> = a.iter().map(|q| ((q[0].as_f64().unwrap_or(0.0) * MM) as i32, (q[1].as_f64().unwrap_or(0.0) * MM) as i32)).collect();
            if p.len() < 2 { return fail("a shape needs two points or more") }
            w = p.iter().map(|q| q.0).max().unwrap().max(1);
            h = p.iter().map(|q| q.1).max().unwrap().max(1);
            geom = Some(match kind.as_str() {
                "line" | "arrow" => Geom::Line { a: p[0], b: p[p.len() - 1], attr: 0 },
                "curve" => { let n = p.len(); Geom::Curve(smooth(&p), vec![1; (n - 1) * 3]) }
                _ => { let mut p = p; if v.b("closed") == Some(true) && p[0] != p[p.len() - 1] { p.push(p[0]) } Geom::Polygon(p) }
            });
        }
        let geom = geom.or_else(|| preset(&kind, w, h)).ok_or("unknown shape")?;
        let mut s = new_shape(w, h, geom);
        if kind == "arrow" { s.comp.line.set_end(1); s.comp.line.set_end_size(4) }
        if kind == "textbox" || v.get("text").is_some() {
            let cs = self.typing_cs();
            let ps = self.doc.para(&self.sel.head).map_or(0, |p| p.ps);
            let mut t = TextBox { pad: [283; 4], max: w, paras: v.s("text").split('\n').map(|l| Arc::new(Para::with(l, ps, cs))).collect(), ..Default::default() };
            if kind != "textbox" { t.attr = 1 << 5 }
            s.comp.text = Some(Box::new(t));
        }
        if !matches!(s.comp.geom, Geom::Line { .. } | Geom::Arc { kind: 0, .. }) && !kind.starts_with("bracket") {
            s.comp.fill = Fill::color(0xFFFFFF);
        }
        if v.b("inline").is_none() && v.get("page").is_none() && v.get("x").is_none() && v.get("wrap").is_none() { s.common.set_inline(1); s.common.set_wrap(1) } else if v.b("inline").is_none() && v.get("page").is_none() { s.common.set_wrap(if kind == "textbox" { 0 } else { 3 }) }
        let o = self.put_object(Ctrl::Shape(Box::new(s)), v)?;
        Ok(json!({ "obj": o.json() }))
    }
    pub fn insert_picture(&mut self, v: &Value) -> Res {
        let data = from_base64(v.s("data")).ok_or("the picture cannot be read")?;
        let kind = crate::picture::kind(&data);
        if kind.is_empty() { return fail("this kind of picture is not known") }
        let (pw, ph) = crate::util::image_size(&data).or_else(|| crate::picture::decode(&data).map(|p| p.dimensions())).unwrap_or((400, 300));
        let bin = self.doc.add_bin(kind, data);
        let room = self.room_width();
        let (pw, ph) = ((pw as i32).max(1) * 75, (ph as i32).max(1) * 75);
        let page = self.doc.sections[self.sel.head.sec.min(self.doc.sections.len() - 1)].def.page.size().1;
        let k = (room as f64 / pw as f64).min(page as f64 * 0.7 / ph as f64).min(1.0);
        let (mut w, mut h) = ((pw as f64 * k) as i32, (ph as f64 * k) as i32);
        match (v.mm("width"), v.mm("height")) {
            (Some(a), Some(b)) => (w, h) = (a, b),
            (Some(a), None) => (w, h) = (a, (a as i64 * ph as i64 / pw as i64) as i32),
            (None, Some(b)) => (w, h) = ((b as i64 * pw as i64 / ph as i64) as i32, b),
            _ => {}
        }
        let mut s = new_shape(w, h, Geom::Picture(Box::new(Picture { pts: [(0, 0), (w, 0), (w, h), (0, h)], crop: [0, 0, pw, ph], bin, size: (pw, ph), ..Default::default() })));
        s.comp.line = DrawLine::default();
        s.common.set_wrap(1);
        s.common.set_inline((v.get("page").is_none()) as u32);
        s.common.desc = v.s("desc").into();
        let o = self.put_object(Ctrl::Shape(Box::new(s)), v)?;
        Ok(json!({ "obj": o.json() }))
    }
    /// A small picture among the words: the caret goes behind it, ready for the next.
    pub fn insert_sign(&mut self, v: &Value) -> Res {
        let r = self.insert_picture(v)?;
        if let Some(o) = self.sel.objs.first().cloned() {
            let p = Pos::new(o.sec, &o.steps, o.para, 0);
            if let Some(off) = self.doc.para(&p).map(|q| q.ctrl_pos(o.ctrl) + 1) { self.sel.objs.clear(); self.caret_to(p.at(o.para, off)) }
        }
        Ok(r)
    }
    pub fn insert_equation(&mut self, v: &Value) -> Res {
        let size = v.pt("size").unwrap_or(1000);
        let b = crate::eqn::set(v.s("script"), size as f32);
        let mut e = Equation { common: ObjCommon::inline_of(b.w.ceil() as i32, (b.up + b.down).ceil() as i32), script: v.s("script").into(), size, color: v.color("color").unwrap_or(0), baseline: (b.up / (b.up + b.down).max(1.0) * 100.0) as i16, version: "Equation Version 60".into(), font: "HancomEQN".into(), ..Default::default() };
        e.common.margin = [56, 56, 0, 0];
        let o = self.put_object(Ctrl::Equation(Box::new(e)), v)?;
        let h = self.sel.head.clone();
        self.caret_to(h.at(h.para, h.off + 1));
        Ok(json!({ "obj": o.json() }))
    }
    pub fn insert_textart(&mut self, v: &Value) -> Res {
        if v.s("text").is_empty() { return fail("text is missing") }
        let (w, h) = (v.mm("width").unwrap_or(mm(100)), v.mm("height").unwrap_or(mm(25)));
        let t = TextArt { text: v.s("text").into(), font: if v.s("font").is_empty() { "함초롬돋움".into() } else { v.s("font").into() }, style: v.s("style").into(), shape: shape_id(v).unwrap_or(42), line_space: 120, char_space: 100, align: v.i("align").unwrap_or(3) as u32 };
        let mut s = new_shape(w, h, Geom::TextArt(Box::new(t)));
        s.comp.fill = Fill::color(v.color("color").unwrap_or(rgb(0x2B, 0x57, 0x9A)));
        s.comp.line = DrawLine::default();
        s.common.set_wrap(1);
        s.common.set_inline(1);
        let o = self.put_object(Ctrl::Shape(Box::new(s)), v)?;
        Ok(json!({ "obj": o.json() }))
    }
    pub fn insert_chart(&mut self, v: &Value) -> Res {
        let c: Chart = serde_json::from_value(v.get("chart").cloned().unwrap_or(v.clone())).map_err(|e| e.to_string())?;
        if c.series.is_empty() { return fail("a chart needs a series of numbers") }
        let (w, h) = (v.mm("width").unwrap_or(mm(120)), v.mm("height").unwrap_or(mm(70)));
        let mut s = new_shape(w, h, Geom::Ole { bin: 0, w, h, attr: 0, line: DrawLine::default(), chart: Some(Box::new(c)) });
        s.comp.line = DrawLine::default();
        s.common.set_wrap(1);
        s.common.set_inline(1);
        let o = self.put_object(Ctrl::Shape(Box::new(s)), &json!({ "obj": Value::Null, "page": v.get("page"), "x": v.get("x"), "y": v.get("y") }))?;
        Ok(json!({ "obj": o.json() }))
    }

    // --- Properties ------------------------------------------------------------------------------------------------

    pub fn object_json(&self, o: &Obj) -> Value {
        let Some(c) = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) else { return Value::Null };
        let Some(k) = c.common() else { return Value::Null };
        let mut v = json!({
            "obj": o.json(), "type": kind_of(c), "x": to_mm(k.x), "y": to_mm(k.y), "width": to_mm(k.w), "height": to_mm(k.h), "inline": k.inline() == 1, "affects_line": k.affects_line() == 1,
            "wrap": WRAPS[(k.wrap() as usize).min(5)], "side": SIDES[k.side() as usize], "hrel": HRELS[k.hrel() as usize], "vrel": VRELS[(k.vrel() as usize).min(2)], "halign": HALIGNS[(k.halign() as usize).min(4)], "valign": VALIGNS[(k.valign() as usize).min(4)],
            "margin": k.margin.map(|v| to_mm(v as i32)), "z": k.z, "desc": k.desc, "protect": k.protect() == 1, "overlap": k.overlap() == 1, "inside": k.inside() == 1,
        });
        if let Some(q) = c.caption() {
            v["caption"] = json!({ "side": CAPS[(q.side as usize).min(3)], "gap": to_mm(q.gap as i32), "width": to_mm(q.width), "text": q.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n") });
        }
        match c {
            Ctrl::Shape(s) => {
                let c = &s.comp;
                v["own_width"] = json!(to_mm(c.w));
                v["own_height"] = json!(to_mm(c.h));
                v["angle"] = json!(c.angle);
                v["flip_h"] = json!(c.flip & 1 == 1);
                v["flip_v"] = json!(c.flip & 2 == 2);
                v["line"] = json!({ "kind": DASHES[(c.line.kind() as usize).min(6)], "width": to_mm(c.line.width), "color": color_json(c.line.color), "start": c.line.start(), "end": c.line.end(), "start_size": c.line.start_size(), "end_size": c.line.end_size() });
                v["fill"] = fill_json(&c.fill);
                v["shadow"] = json!({ "kind": c.shadow.kind, "color": color_json(c.shadow.color), "x": to_mm(c.shadow.x), "y": to_mm(c.shadow.y), "alpha": (c.shadow.alpha as f64 / 2.55).round() });
                v["link"] = json!(c.link);
                if let Some(t) = &c.text {
                    v["text"] = json!({ "pad": t.pad.map(|v| to_mm(v as i32)), "valign": (["top", "center", "bottom"][(t.attr >> 5 & 3).min(2) as usize]), "vertical": t.attr & 7 != 0, "name": t.name, "words": t.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n") });
                }
                match &c.geom {
                    Geom::Rect { round, .. } => v["round"] = json!(round),
                    Geom::Picture(p) => {
                        v["picture"] = json!({ "bright": p.bright, "contrast": p.contrast, "effect": p.effect, "alpha": (p.alpha as f64 / 2.55).round(), "bin": p.bin, "pixels": self.doc.bin(p.bin).and_then(|b| crate::util::image_size(&b.data)),
                            "crop": [to_mm(p.crop[0]), to_mm(p.crop[1]), to_mm((p.size.0.max(p.crop[2]) - p.crop[2]).max(0)), to_mm((p.size.1.max(p.crop[3]) - p.crop[3]).max(0))], "size": [to_mm(p.size.0), to_mm(p.size.1)], "ext": self.doc.bin(p.bin).map(|b| b.ext.clone()) });
                    }
                    Geom::TextArt(t) => v["textart"] = json!({ "text": t.text, "font": t.font, "style": t.style, "shape": t.shape, "shape_name": crate::textart::name_of(t.shape), "align": t.align, "line_space": t.line_space, "char_space": t.char_space }),
                    Geom::Ole { chart: Some(ch), .. } => v["chart"] = json!(ch),
                    Geom::Polygon(p) | Geom::Curve(p, _) => v["points"] = json!(p.iter().map(|q| [to_mm((q.0 as i64 * c.w as i64 / c.ow.max(1) as i64) as i32), to_mm((q.1 as i64 * c.h as i64 / c.oh.max(1) as i64) as i32)]).collect::<Vec<_>>()),
                    Geom::Line { a, b, .. } => v["points"] = json!([a, b].map(|q| [to_mm((q.0 as i64 * c.w as i64 / c.ow.max(1) as i64) as i32), to_mm((q.1 as i64 * c.h as i64 / c.oh.max(1) as i64) as i32)])),
                    Geom::Group(g) => v["parts"] = json!(g.len()),
                    _ => {}
                }
            }
            Ctrl::Equation(e) => v["equation"] = json!({ "script": e.script, "size": to_pt(e.size), "color": color_json(e.color), "baseline": e.baseline }),
            Ctrl::Form(f) => v["form"] = json!({ "kind": f.kind, "props": f.props.iter().map(|p| (p.0.clone(), json!(p.2))).collect::<Map<_, _>>() }),
            _ => {}
        }
        v
    }
    pub fn set_object(&mut self, v: &Value) -> Res {
        for o in self.objects(v)? {
            self.set_one(&o, v)?;
        }
        self.touch();
        ok()
    }
    fn set_one(&mut self, o: &Obj, v: &Value) -> Result<(), String> {
        // What needs the document comes first.
        let old_fill = match self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) {
            Some(Ctrl::Shape(s)) => s.comp.fill.clone(),
            _ => Fill::default(),
        };
        let mut fill = None;
        if let Some(f) = v.get("fill") {
            let mut n = old_fill;
            fill_apply(&mut self.doc, &mut n, f);
            fill = Some(n);
        }
        let bin = match v.get("picture").map(|p| p.s("data")).filter(|d| !d.is_empty()) {
            Some(d) => {
                let b = from_base64(d).ok_or("the picture cannot be read")?;
                let size = crate::util::image_size(&b);
                let k = crate::picture::kind(&b);
                if k.is_empty() { return fail("this kind of picture is not known") }
                Some((self.doc.add_bin(k, b), size))
            }
            None => None,
        };
        if v.get("caption").is_some() { self.set_caption(o, &v["caption"])? }
        let table = matches!(self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl), Some(Ctrl::Table(_)));
        if table && (v.get("width").is_some() || v.get("height").is_some()) {
            let was = std::mem::replace(&mut self.sel.objs, vec![o.clone()]);
            if v.get("width").is_some() { self.set_table(&json!({ "width": v["width"] }))? ; }
            if let Some(h) = v.mm("height") {
                let t = self.table_mut(o)?;
                let old: i64 = t.common.h.max(1) as i64;
                for c in &mut t.cells { c.h = (c.h as i64 * h as i64 / old) as i32 }
                t.common.h = h;
            }
            self.sel.objs = was;
        }
        let c = self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).ok_or("no such object")?;
        let k = c.common_mut().ok_or("no such object")?;
        if let Some(b) = v.b("inline") { k.set_inline(b as u32) }
        if let Some(b) = v.b("affects_line") { k.set_affects_line(b as u32) }
        if let Some(n) = v.get("wrap").and_then(|x| index(&WRAPS, x)) { k.set_wrap(n) }
        if let Some(n) = v.get("side").and_then(|x| index(&SIDES, x)) { k.set_side(n) }
        if let Some(n) = v.get("hrel").and_then(|x| index(&HRELS, x)) { k.set_hrel(n) }
        if let Some(n) = v.get("vrel").and_then(|x| index(&VRELS, x)) { k.set_vrel(n) }
        if let Some(n) = v.get("halign").and_then(|x| index(&HALIGNS, x)) { k.set_halign(n) }
        if let Some(n) = v.get("valign").and_then(|x| index(&VALIGNS, x)) { k.set_valign(n) }
        if let Some(n) = v.mm("x") { k.x = n }
        if let Some(n) = v.mm("y") { k.y = n }
        if let Some(n) = v.i("z") { k.z = n as i32 }
        if v.get("desc").is_some() { k.desc = v.s("desc").into() }
        if let Some(b) = v.b("protect") { k.set_protect(b as u32) }
        if let Some(b) = v.b("overlap") { k.set_overlap(b as u32) }
        if let Some(b) = v.b("inside") { k.set_inside(b as u32) }
        if let Some(a) = v.get("margin").and_then(|a| a.as_array()) { for i in 0..4 { k.margin[i] = (a.get(i).and_then(|x| x.as_f64()).unwrap_or(0.0) * MM) as i16 } }
        match c {
            Ctrl::Shape(s) => {
                let angle0 = s.comp.angle as i32;
                let c = &mut s.comp;
                let mut own = (c.w, c.h);
                if let Some(a) = v.n("angle") { c.angle = (a.round() as i32).rem_euclid(360) as i16 }
                if let Some(b) = v.b("flip_h") { c.flip = c.flip & !1 | b as u32 }
                if let Some(b) = v.b("flip_v") { c.flip = c.flip & !2 | (b as u32) << 1 }
                if angle0 == 0 && c.angle == 0 {
                    if let Some(w) = v.mm("width") { own.0 = w.max(1) }
                    if let Some(h) = v.mm("height") { own.1 = h.max(1) }
                } else if v.get("width").is_some() || v.get("height").is_some() {
                    // The size asked for is that of the turned box.
                    let (kx, ky) = (v.mm("width").map_or(1.0, |w| w as f64 / s.common.w.max(1) as f64), v.mm("height").map_or(1.0, |h| h as f64 / s.common.h.max(1) as f64));
                    own = ((own.0 as f64 * kx) as i32, (own.1 as f64 * ky) as i32);
                }
                if let Some(w) = v.mm("own_width") { own.0 = w.max(1) }
                if let Some(h) = v.mm("own_height") { own.1 = h.max(1) }
                if v.get("angle").is_some() || own != (c.w, c.h) || v.get("flip_h").is_some() || v.get("flip_v").is_some() {
                    // The middle stays where it is when it is turned.
                    let old = (s.common.w, s.common.h);
                    (c.w, c.h) = own;
                    (c.cx, c.cy) = (own.0 / 2, own.1 / 2);
                    c.mats.clear();
                    c.trans = [0.0; 6];
                    let (w, h) = turned(c.w, c.h, c.angle as i32);
                    if v.get("angle").is_some() && s.common.inline() == 0 && s.common.halign() == 0 && v.get("x").is_none() {
                        s.common.x += (old.0 - w) / 2;
                        s.common.y += (old.1 - h) / 2;
                    }
                    (s.common.w, s.common.h) = (w, h);
                }
                if let Some(l) = v.get("line") {
                    let x = &mut c.line;
                    if l.is_null() { x.set_kind(0) }
                    if let Some(n) = l.get("kind").and_then(|k| index(&DASHES, k)) { x.set_kind(n) }
                    if let Some(w) = l.mm("width") { x.width = w; if x.kind() == 0 && w > 0 && l.get("kind").is_none() { x.set_kind(1) } }
                    if let Some(n) = l.color("color") { if n == NO_COLOR { x.set_kind(0) } else { x.color = n; if x.kind() == 0 && l.get("kind").is_none() { x.set_kind(1); if x.width == 0 { x.width = 33 } } } }
                    if let Some(n) = l.i("start") { x.set_start(n as u32); if x.start_size() == 0 { x.set_start_size(4) } }
                    if let Some(n) = l.i("end") { x.set_end(n as u32); if x.end_size() == 0 { x.set_end_size(4) } }
                    if let Some(n) = l.i("start_size") { x.set_start_size(n as u32) }
                    if let Some(n) = l.i("end_size") { x.set_end_size(n as u32) }
                }
                if let Some(f) = fill { c.fill = f }
                if let Some(l) = v.get("shadow") {
                    let x = &mut c.shadow;
                    if l.is_null() { *x = Shadow::default() } else {
                        x.kind = l.i("kind").unwrap_or(1) as u32;
                        if let Some(n) = l.color("color") { x.color = n } else if x.color == 0 { x.color = 0xB2B2B2 }
                        x.x = l.mm("x").unwrap_or(if x.x == 0 { 283 } else { x.x });
                        x.y = l.mm("y").unwrap_or(if x.y == 0 { 283 } else { x.y });
                        if let Some(a) = l.n("alpha") { x.alpha = (a * 2.55) as u8 }
                    }
                }
                if let Some(l) = v.get("link") { c.link = l.as_str().filter(|s| !s.is_empty()).map(String::from) }
                if let Some(t) = v.get("text") {
                    if t.is_null() { c.text = None } else {
                        let x = c.text.get_or_insert_with(|| Box::new(TextBox { attr: 1 << 5, pad: [283; 4], paras: vec![Arc::new(Para::new(0, 0))], ..Default::default() }));
                        if let Some(n) = t.get("valign").and_then(|k| index(&["top", "center", "bottom"], k)) { set_bits(&mut x.attr, 5, 2, n) }
                        if let Some(b) = t.b("vertical") { set_bits(&mut x.attr, 0, 3, b as u32) }
                        if let Some(a) = t.get("pad").and_then(|a| a.as_array()) { for i in 0..4 { x.pad[i] = (a.get(i).and_then(|x| x.as_f64()).unwrap_or(1.0) * MM) as i16 } }
                        if t.get("name").is_some() { x.name = t.s("name").into() }
                        if let Some(w) = t.get("words").and_then(|w| w.as_str()).or(t.as_str()) {
                            let p = x.paras[0].clone();
                            x.paras = w.split('\n').map(|l| Arc::new(Para { style: p.style, ..Para::with(l, p.ps, p.cs_at(0)) })).collect();
                        }
                    }
                }
                match &mut c.geom {
                    Geom::Rect { round, .. } => if let Some(n) = v.i("round") { *round = n.clamp(0, 50) as u8 },
                    Geom::Picture(p) => {
                        if let Some((b, size)) = bin {
                            p.bin = b;
                            if let Some((w, h)) = size { p.size = (w as i32 * 75, h as i32 * 75); p.crop = [0, 0, p.size.0, p.size.1] }
                        }
                        if let Some(x) = v.get("picture") {
                            if let Some(n) = x.i("bright") { p.bright = n.clamp(-100, 100) as i8 }
                            if let Some(n) = x.i("contrast") { p.contrast = n.clamp(-100, 100) as i8 }
                            if let Some(n) = x.i("effect") { p.effect = n as u8 }
                            if let Some(n) = x.n("alpha") { p.alpha = (n * 2.55) as u8 }
                            if let Some(a) = x.get("crop").and_then(|a| a.as_array()) {
                                let q: Vec<i32> = (0..4).map(|i| (a.get(i).and_then(|x| x.as_f64()).unwrap_or(0.0).max(0.0) * MM) as i32).collect();
                                let old = (p.crop[2] - p.crop[0], p.crop[3] - p.crop[1]);
                                let n = [q[0], q[1], p.size.0 - q[2], p.size.1 - q[3]];
                                if n[2] - n[0] > 100 && n[3] - n[1] > 100 {
                                    p.crop = n;
                                    // The picture keeps its scale.
                                    let (w, h) = ((c.w as i64 * (n[2] - n[0]) as i64 / old.0.max(1) as i64) as i32, (c.h as i64 * (n[3] - n[1]) as i64 / old.1.max(1) as i64) as i32);
                                    (c.w, c.h) = (w, h);
                                    c.mats.clear();
                                    (s.common.w, s.common.h) = turned(w, h, c.angle as i32);
                                }
                            }
                            if x.b("original_size") == Some(true) {
                                let n = (p.crop[2] - p.crop[0], p.crop[3] - p.crop[1]);
                                (c.w, c.h) = n;
                                c.mats.clear();
                                (s.common.w, s.common.h) = turned(n.0, n.1, c.angle as i32);
                            }
                        }
                    }
                    Geom::TextArt(t) => if let Some(x) = v.get("textart") {
                        if !x.s("text").is_empty() { t.text = x.s("text").into() }
                        if !x.s("font").is_empty() { t.font = x.s("font").into() }
                        if x.get("style").is_some() { t.style = x.s("style").into() }
                        if let Some(n) = shape_id(x) { t.shape = n }
                        if let Some(n) = x.i("align") { t.align = n as u32 }
                        if let Some(n) = x.i("line_space") { t.line_space = n as i32 }
                        if let Some(n) = x.i("char_space") { t.char_space = n as i32 }
                    },
                    Geom::Ole { chart, bin, .. } => if let Some(x) = v.get("chart") {
                        *bin = 0;
                        *chart = Some(Box::new(serde_json::from_value(x.clone()).map_err(|e| e.to_string())?));
                    },
                    Geom::Polygon(p) | Geom::Curve(p, _) => if let Some(a) = v.get("points").and_then(|a| a.as_array()).filter(|a| a.len() > 1) {
                        *p = a.iter().map(|q| ((q[0].as_f64().unwrap_or(0.0) * MM * c.ow as f64 / c.w.max(1) as f64) as i32, (q[1].as_f64().unwrap_or(0.0) * MM * c.oh as f64 / c.h.max(1) as f64) as i32)).collect();
                    },
                    Geom::Line { a, b, .. } => if let Some(q) = v.get("points").and_then(|a| a.as_array()).filter(|a| a.len() == 2) {
                        let f = |q: &Value| ((q[0].as_f64().unwrap_or(0.0) * MM) as i32, (q[1].as_f64().unwrap_or(0.0) * MM) as i32);
                        let (p, r) = (f(&q[0]), f(&q[1]));
                        let (x, y) = (p.0.min(r.0), p.1.min(r.1));
                        (*a, *b) = ((p.0 - x, p.1 - y), (r.0 - x, r.1 - y));
                        s.common.x += x;
                        s.common.y += y;
                        let (w, h) = ((p.0 - r.0).abs().max(1), (p.1 - r.1).abs().max(1));
                        (c.ow, c.oh, c.w, c.h, s.common.w, s.common.h) = (w, h, w, h, w, h);
                        c.mats.clear();
                    },
                    _ => {}
                }
            }
            Ctrl::Equation(e) => if let Some(x) = v.get("equation") {
                if x.get("script").is_some() { e.script = x.s("script").into() }
                if let Some(n) = x.pt("size") { e.size = n }
                if let Some(n) = x.color("color") { e.color = n }
                let b = crate::eqn::set(&e.script, e.size as f32);
                (e.common.w, e.common.h) = (b.w.ceil() as i32, (b.up + b.down).ceil() as i32);
                e.baseline = (b.up / (b.up + b.down).max(1.0) * 100.0) as i16;
            },
            Ctrl::Form(f) => {
                if let Some(w) = v.mm("width") { f.common.w = w }
                if let Some(w) = v.mm("height") { f.common.h = w }
                if let Some(m) = v.get("form").and_then(|m| m.as_object()) {
                    for (k, x) in m {
                        let ty = if x.is_boolean() { "bool" } else if x.is_number() { "int" } else { "wstring" };
                        let s = match x { Value::Bool(b) => (*b as u8).to_string(), Value::String(s) => s.clone(), x => x.to_string() };
                        f.set(k, ty, &s);
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }
    fn set_caption(&mut self, o: &Obj, v: &Value) -> Result<(), String> {
        let c = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).ok_or("no such object")?;
        let kind = match kind_of(c) { "table" => 4, "equation" => 5, _ => 3 };
        let old = c.caption().cloned();
        let w = c.common().map_or(8504, |c| c.w);
        let fresh = match (&old, v.is_null()) {
            (_, true) => None,
            (Some(q), _) => Some(q.clone()),
            (None, _) => {
                let cs = self.doc.info.styles.first().map_or(0, |s| s.cs as u32);
                let mut c = self.doc.info.cs(cs).clone();
                c.size = 900;
                let cs = self.doc.cs_id(c);
                let mut p = Para::new(0, cs);
                p.push_str(match kind { 4 => "표 ", 5 => "수식 ", _ => "그림 " }, cs);
                p.push_ctrl(Ctrl::AutoNum { kind, fmt: 0, sup: false, num: 0, before: 0, after: 0 }, cs);
                p.push_str(" ", cs);
                Some(Caption { side: if kind == 4 { 2 } else { 3 }, width: 8504, gap: 850, max: w, paras: vec![Arc::new(p)], ..Default::default() })
            }
        };
        let mut fresh = fresh;
        if let Some(q) = &mut fresh {
            if let Some(n) = v.get("side").and_then(|k| index(&CAPS, k)) { q.side = n as u8 }
            if let Some(n) = v.mm("gap") { q.gap = n as i16 }
            if let Some(n) = v.mm("width") { q.width = n }
            if let Some(s) = v.get("text").and_then(|s| s.as_str()) {
                // The words behind the number.
                let mut p = (*q.paras[0]).clone();
                let cs = p.cs_at(0);
                match p.ctrls.iter().position(|c| matches!(c, Ctrl::AutoNum { .. })) {
                    Some(n) => { let at = p.ctrl_pos(n) + 1; p.remove(at, p.len()); p.push_str(&format!(" {s}"), cs) }
                    None => { p.text.clear(); p.ctrls.clear(); p.push_str(s, cs) }
                }
                p.rev = next_rev();
                q.paras = vec![Arc::new(p)];
            }
        }
        *self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).unwrap().caption_mut().ok_or("this object has no caption")? = fresh;
        Ok(())
    }
    /// front, back, forward, backward.
    pub fn order(&mut self, to: &str, v: &Value) -> Res {
        if let "in_front_of_text" | "behind_text" = to {
            for o in self.objects(v)? {
                let c = self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).unwrap().common_mut().unwrap();
                c.set_inline(0);
                c.set_wrap(if to == "behind_text" { 2 } else { 3 });
            }
            self.touch();
            return ok();
        }
        let all = self.all_objects();
        let zs: Vec<i32> = all.iter().map(|o| self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).unwrap().common().unwrap().z).collect();
        for o in self.objects(v)? {
            let z = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).unwrap().common().unwrap().z;
            let new = match to {
                "front" => zs.iter().max().unwrap_or(&0) + 1,
                "back" => zs.iter().min().unwrap_or(&0) - 1,
                "forward" => zs.iter().filter(|x| **x > z).min().map_or(z, |x| x + 1),
                _ => zs.iter().filter(|x| **x < z).max().map_or(z, |x| x - 1),
            };
            self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).unwrap().common_mut().unwrap().z = new;
        }
        // Counted from 0 again.
        let mut order: Vec<(i32, usize)> = all.iter().enumerate().map(|(i, o)| (self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).unwrap().common().unwrap().z, i)).collect();
        order.sort();
        for (z, (_, i)) in order.into_iter().enumerate() {
            let o = &all[i];
            self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).unwrap().common_mut().unwrap().z = z as i32;
        }
        self.touch();
        ok()
    }
    /// The place of an object on its page: page, x, y, width, height.
    pub fn box_of(&mut self, o: &Obj) -> Option<(usize, [f64; 4])> {
        let was = std::mem::replace(&mut self.sel.objs, vec![o.clone()]);
        let v = self.object_quads();
        self.sel.objs = was;
        v.first().map(|(p, q)| (*p, [q[0], q[1], q[4] - q[0], q[5] - q[1]]))
    }
    /// Moves an object to a place on a page, measured from the paper's corner (mm).
    pub fn move_object(&mut self, v: &Value) -> Res {
        let list = self.objects(v)?;
        if let (Some(dx), Some(dy)) = (v.mm("dx"), v.mm("dy")) {
            for o in list {
                if let Some(c) = self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).and_then(|c| c.common_mut()) {
                    let sx = if c.halign() == 2 { -1 } else { 1 };
                    let sy = if c.valign() == 2 && c.vrel() != 2 { -1 } else { 1 };
                    c.x += dx * sx;
                    c.y += dy * sy;
                }
            }
            self.touch();
            return ok();
        }
        let o = list[0].clone();
        let (page, x, y) = (v.i("page").unwrap_or(0).max(0) as usize, v.mm("x").unwrap_or(0), v.mm("y").unwrap_or(0));
        let now = self.box_of(&o).map(|b| b.0);
        let c = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).ok_or("no such object")?;
        let mut c = c.clone();
        let q = c.common_mut().unwrap();
        q.set_inline(0);
        q.set_hrel(0);
        q.set_vrel(0);
        q.set_halign(0);
        q.set_valign(0);
        (q.x, q.y) = (x, y);
        if q.wrap() == 1 { q.set_wrap(0) }
        if now == Some(page) {
            *self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl).unwrap() = c;
            self.touch();
            return ok();
        }
        // To another page: it hangs on a paragraph there.
        let to = self.anchor(page);
        let from = Pos::new(o.sec, &o.steps, o.para, 0);
        let p = self.doc.para_mut(&from).unwrap();
        let at = p.ctrl_pos(o.ctrl);
        p.remove(at, at + 1);
        self.caret_to(to);
        let n = self.put_ctrl(c)?;
        self.select_objects(vec![n])
    }
    pub fn align_objects(&mut self, how: &str) -> Res {
        let how = match how { "across" => "distribute_h", "down" => "distribute_v", h => h };
        let list = self.sel.objs.clone();
        if list.len() < 2 { return fail("select two objects or more") }
        let mut b: Vec<(Obj, [f64; 4])> = vec![];
        for o in list { if let Some((_, r)) = self.box_of(&o) { b.push((o, r)) } }
        let f = |k: fn(f64, f64) -> f64, g: fn(&[f64; 4]) -> f64| b.iter().map(|x| g(&x.1)).reduce(k).unwrap_or(0.0);
        let (l, t, r, m) = (f(f64::min, |r| r[0]), f(f64::min, |r| r[1]), f(f64::max, |r| r[0] + r[2]), f(f64::max, |r| r[1] + r[3]));
        let mut order: Vec<usize> = (0..b.len()).collect();
        let hor = how == "distribute_h";
        order.sort_by(|x, y| if hor { b[*x].1[0].total_cmp(&b[*y].1[0]) } else { b[*x].1[1].total_cmp(&b[*y].1[1]) });
        let gap = if how.starts_with("distribute") {
            let used: f64 = b.iter().map(|x| if hor { x.1[2] } else { x.1[3] }).sum();
            ((if hor { r - l } else { m - t }) - used) / (b.len() - 1) as f64
        } else { 0.0 };
        let mut at = if hor { l } else { t };
        for i in order {
            let (o, q) = b[i].clone();
            let (dx, dy) = match how {
                "left" => (l - q[0], 0.0),
                "right" => (r - q[0] - q[2], 0.0),
                "center" => ((l + r) / 2.0 - q[0] - q[2] / 2.0, 0.0),
                "top" => (0.0, t - q[1]),
                "bottom" => (0.0, m - q[1] - q[3]),
                "middle" => (0.0, (t + m) / 2.0 - q[1] - q[3] / 2.0),
                "distribute_h" => { let d = at - q[0]; at += q[2] + gap; (d, 0.0) }
                "distribute_v" => { let d = at - q[1]; at += q[3] + gap; (0.0, d) }
                "same_width" | "same_height" | "same_size" => {
                    let k = &b[0].1;
                    let mut v = json!({ "obj": o.json() });
                    if how != "same_height" { v["width"] = json!(k[2] / MM) }
                    if how != "same_width" { v["height"] = json!(k[3] / MM) }
                    self.set_object(&v)?;
                    continue;
                }
                _ => return fail("unknown alignment"),
            };
            self.move_object(&json!({ "obj": o.json(), "dx": dx / MM, "dy": dy / MM }))?;
        }
        ok()
    }
    pub fn group(&mut self) -> Res {
        let list = self.sel.objs.clone();
        if list.len() < 2 { return fail("select two objects or more") }
        let mut parts = vec![];
        let mut page = 0;
        for o in &list {
            let Some((p, r)) = self.box_of(o) else { continue };
            page = p;
            match self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) {
                Some(Ctrl::Shape(s)) => parts.push((s.common.z, r, s.clone())),
                _ => return fail("tables and equations cannot be grouped"),
            }
        }
        parts.sort_by_key(|p| p.0);
        let (x0, y0) = (parts.iter().map(|p| p.1[0]).fold(1e12, f64::min), parts.iter().map(|p| p.1[1]).fold(1e12, f64::min));
        let (x1, y1) = (parts.iter().map(|p| p.1[0] + p.1[2]).fold(-1e12, f64::max), parts.iter().map(|p| p.1[1] + p.1[3]).fold(-1e12, f64::max));
        let g: Vec<Comp> = parts.into_iter().map(|(_, r, s)| {
            let mut c = s.comp;
            let (dx, dy) = (r[0] - x0, r[1] - y0);
            let m = place_matrix(&c, 0, 0, s.common.w, s.common.h);
            let scale = [c.w as f64 / c.ow.max(1) as f64, 0.0, 0.0, 0.0, c.h as f64 / c.oh.max(1) as f64, 0.0];
            let inv = [1.0 / scale[0].max(1e-9), 0.0, 0.0, 0.0, 1.0 / scale[4].max(1e-9), 0.0];
            c.mats = vec![(scale, mul(&m, &inv))];
            c.trans = [1.0, 0.0, dx, 0.0, 1.0, dy];
            (c.x, c.y, c.level) = (dx as i32, dy as i32, 1);
            c
        }).collect();
        let first = self.doc.ctrl(list[0].sec, &list[0].steps, list[0].para, list[0].ctrl).unwrap().common().unwrap().clone();
        let mut s = new_shape((x1 - x0) as i32, (y1 - y0) as i32, Geom::Group(g));
        s.comp.line = DrawLine::default();
        s.common.attr = first.attr;
        let (mx, my) = (x0 / MM, y0 / MM);
        self.sel.objs = list;
        self.delete_objects()?;
        let o = self.put_object(Ctrl::Shape(Box::new(s)), &json!({ "page": page, "x": mx, "y": my }))?;
        Ok(json!({ "obj": o.json() }))
    }
    pub fn ungroup(&mut self) -> Res {
        let o = self.the_object(&Value::Null)?;
        let (page, r) = self.box_of(&o).ok_or("the object is not on a page")?;
        let Some(Ctrl::Shape(s)) = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) else { return fail("this is not a group") };
        let s = s.clone();
        let Geom::Group(parts) = s.comp.geom.clone() else { return fail("this is not a group") };
        let outer = place_matrix(&s.comp, 0, 0, s.common.w, s.common.h);
        self.sel.objs = vec![o];
        self.delete_objects()?;
        let mut made = vec![];
        for mut c in parts {
            let m = mul(&outer, &crate::layout::matrix_of(&c));
            // Size, turn and place read back from the matrix.
            let (sx, sy) = ((m[0] * m[0] + m[3] * m[3]).sqrt(), (m[1] * m[1] + m[4] * m[4]).sqrt());
            let flip = m[0] * m[4] - m[1] * m[3] < 0.0;
            let angle = if flip { (-m[3]).atan2(-m[0]) } else { m[3].atan2(m[0]) }.to_degrees().round() as i32;
            let (w, h) = ((c.ow as f64 * sx) as i32, (c.oh as f64 * sy) as i32);
            let (cx, cy) = (m[0] * c.ow as f64 / 2.0 + m[1] * c.oh as f64 / 2.0 + m[2], m[3] * c.ow as f64 / 2.0 + m[4] * c.oh as f64 / 2.0 + m[5]);
            (c.w, c.h, c.angle, c.flip, c.level, c.x, c.y) = (w.max(1), h.max(1), angle.rem_euclid(360) as i16, flip as u32, 0, 0, 0);
            c.mats.clear();
            c.trans = [0.0; 6];
            let (bw, bh) = turned(c.w, c.h, c.angle as i32);
            let mut n = new_shape(bw, bh, Geom::default());
            n.common.attr = s.common.attr;
            n.comp = c;
            made.push(self.put_object(Ctrl::Shape(Box::new(n)), &json!({ "page": page, "x": (r[0] + cx - bw as f64 / 2.0) / MM, "y": (r[1] + cy - bh as f64 / 2.0) / MM }))?);
        }
        // Each new one stands in front of those made before it.
        let n = made.len();
        for (i, m) in made.iter_mut().enumerate() { m.ctrl = made_index(&self.doc, m, n - 1 - i) }
        self.select_objects(made)
    }
}
/// Every control put at the same place later has pushed this one on.
fn made_index(doc: &Document, o: &Obj, after: usize) -> usize {
    let n = doc.list(o.sec, &o.steps).and_then(|l| l.get(o.para)).map_or(0, |p| p.ctrls.len());
    (o.ctrl + after).min(n.saturating_sub(1))
}
fn shape_id(v: &Value) -> Option<u32> {
    v.i("shape").map(|n| n.clamp(0, 54) as u32).or_else(|| crate::textart::NAMES.iter().position(|n| *n == v.s("shape")).map(|n| n as u32))
}
/// A smooth curve through points: a stretch with two handles between each pair.
pub fn smooth(p: &[(i32, i32)]) -> Vec<(i32, i32)> {
    let mut v = vec![p[0]];
    let at = |i: isize| p[i.clamp(0, p.len() as isize - 1) as usize];
    for i in 0..p.len() as isize - 1 {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        v.push((b.0 + (c.0 - a.0) / 6, b.1 + (c.1 - a.1) / 6));
        v.push((c.0 - (d.0 - b.0) / 6, c.1 - (d.1 - b.1) / 6));
        v.push(c);
    }
    v
}
