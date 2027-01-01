//! The rest of a presentation: pictures of slides, slides of other files, free drawings, clips and sounds,
//! diagrams, own properties, fonts, how the show runs, tags, and the finer sides of shapes and their text.

use super::shapes::one_shape;
use super::*;
use slidecore::diagram;
use slidecore::model::{Bevel, CustomShow, Diagram, DiagramNode, MediaInfo, Property, Sound, TabStop, TextBody, Turn};

const CLIPS: &[(&str, &str)] = &[
    ("mp4", "video/mp4"), ("m4v", "video/mp4"), ("webm", "video/webm"), ("ogv", "video/ogg"), ("mov", "video/quicktime"), ("wmv", "video/x-ms-wmv"), ("avi", "video/x-msvideo"), ("mpg", "video/mpeg"), ("mpeg", "video/mpeg"),
    ("mp3", "audio/mpeg"), ("wav", "audio/wav"), ("ogg", "audio/ogg"), ("oga", "audio/ogg"), ("m4a", "audio/mp4"), ("aac", "audio/aac"), ("flac", "audio/flac"), ("weba", "audio/webm"), ("mid", "audio/midi"), ("wma", "audio/x-ms-wma"),
];
/// msoPatternType in order from 1.
const PATTERNS: [&str; 48] = [
    "pct5", "pct10", "pct20", "pct25", "pct30", "pct40", "pct50", "pct60", "pct70", "pct75", "pct80", "pct90", "dkHorz", "dkVert", "dkDnDiag", "dkUpDiag", "smCheck", "trellis", "ltHorz", "ltVert", "ltDnDiag", "ltUpDiag", "smGrid", "dotDmnd", "wdDnDiag", "wdUpDiag", "dashUpDiag", "dashDnDiag", "narVert", "narHorz", "dashVert", "dashHorz", "lgConfetti", "lgGrid", "horzBrick", "lgCheck",
    "smConfetti", "zigZag", "solidDmnd", "diagBrick", "openDmnd", "plaid", "sphere", "weave", "dotGrid", "divot", "shingle", "wave",
];
/// msoBevelType from 2 on.
const BEVELS: [&str; 12] = ["relaxedInset", "circle", "slope", "cross", "angle", "softRound", "convex", "coolSlant", "divot", "riblet", "hardEdge", "artDeco"];

/// The bytes of a file the page read ({ name, data }).
fn file_of(answer: &Json, path: &str) -> Run<(String, Vec<u8>)> {
    use base64::Engine;
    let data = answer["data"].as_str().ok_or_else(|| RtError::say(53, &format!("The file was not read: {path}"), &format!("파일을 읽지 못했습니다: {path}")))?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| RtError::with(57, e.to_string()))?;
    Ok((answer["name"].as_str().unwrap_or(path).to_string(), bytes))
}
/// A clip as a data URL, with its kind.
fn clip_url(name: &str, data: &str) -> Run<(String, &'static str, String)> {
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    let mime = CLIPS.iter().find(|c| c.0 == ext).map(|c| c.1).ok_or_else(|| RtError::say(-2147188160, &format!("This is no sound or video the program knows: {name}"), &format!("이 프로그램이 아는 소리나 비디오가 아닙니다: {name}")))?;
    Ok((format!("data:{mime};base64,{data}"), if mime.starts_with("audio") { "audio" } else { "video" }, mime.into()))
}

impl SlideHost {
    fn refresh_diagram(&mut self, o: &Owner, id: &Id) -> Run<()> {
        let theme = self.pres.theme.clone();
        let e = self.shape_mut(o, id)?;
        if let Some(d) = &e.diagram {
            let mut kids = diagram::layout(d, e.x, e.y, e.w, e.h, &theme);
            let base = e.id.clone();
            let mut n = 0;
            for k in &mut kids {
                k.walk_mut(&mut |k| {
                    n += 1;
                    k.id = format!("{base}-{n}");
                });
            }
            e.children = kids;
        }
        Ok(())
    }
    pub(super) fn diagram_of(&self, o: &Owner, id: &Id) -> Run<&Diagram> {
        self.shape(o, id)?.diagram.as_ref().ok_or_else(|| RtError::say(-2147188160, "This shape has no diagram.", "이 도형에는 다이어그램이 없습니다."))
    }
    /// Changes a diagram's outline; its shapes are drawn again.
    pub(super) fn with_diagram<R>(&mut self, o: &Owner, id: &Id, f: impl FnOnce(&mut Diagram) -> Run<R>) -> Run<R> {
        self.diagram_of(o, id)?;
        let Some(d) = self.shape_mut(o, id)?.diagram.as_mut() else { return Err(no_item()) };
        let was = d.clone();
        let r = f(d)?;
        if *d != was {
            self.refresh_diagram(o, id)?;
        }
        Ok(r)
    }

    /// What the shapes of a page can be made of besides the plain ones.
    pub(super) fn add_more(&mut self, o: &Owner, name: &str, a: &Args) -> Run<Outcome> {
        let theme = self.pres.theme.clone();
        match name {
            "addpolyline" | "addcurve" => {
                let Some(Value::Array(l)) = a.get(0, "safearrayofpoints") else { return Err(RtError::new(13)) };
                let e = crate::freeform::from_points(&l, name == "addcurve")?;
                self.add_drawn(o, e)
            }
            "buildfreeform" => give(Node::Freeform(o.clone(), crate::freeform::Path::start(a.need(1, "x1")?.to_f64()?, a.need(2, "y1")?.to_f64()?))),
            "addtexteffect" => {
                let e = crate::freeform::text_effect(a, &theme.colors.accent1)?;
                self.add(o, e)
            }
            "addcallout" => {
                // 1…4: a line with the text beside it.
                let [x, y, w, h] = Self::place(a, 1)?;
                let shape = match a.need(0, "type")?.to_i32()? { 1 => "borderCallout1", 2 => "borderCallout1", 3 => "borderCallout2", 4 => "borderCallout3", _ => return Err(RtError::new(5)) };
                let r = self.shapes_call(o, "addshape", Args::of(vec![Value::Long(1), Value::Double(x.unwrap_or(0.0)), Value::Double(y.unwrap_or(0.0)), Value::Double(w.unwrap_or(100.0)), Value::Double(h.unwrap_or(60.0))]))?;
                if let Outcome::Done(v) = &r {
                    let (_, id) = one_shape(Some(v.clone()))?;
                    let e = self.shape_mut(o, &id)?;
                    e.shape = Some(shape.into());
                    e.name = format!("Callout {}", id.trim_start_matches('e'));
                }
                Ok(r)
            }
            "addmediaobject" | "addmediaobject2" | "addmediaobjectfromembedtag" => {
                if name.ends_with("tag") {
                    return Err(not_here("Shapes.AddMediaObjectFromEmbedTag"));
                }
                let path = self.plain(a.need(0, "filename")?)?.to_text()?.to_string();
                let place = Self::place(a, if name == "addmediaobject2" { 3 } else { 1 })?;
                self.ask(json!({ "kind": "bytes", "path": path }), Pending::Clip(o.clone(), place, path))
            }
            "addsmartart" => {
                let Some(Value::Object(Some(Obj::Host(h)))) = a.get(0, "layout") else { return Err(RtError::new(13)) };
                let Node::SmartLayout(i) = node::<Node>(&h)? else { return Err(RtError::new(13)) };
                let [x, y, w, h] = Self::place(a, 1)?;
                let (w, h) = (w.unwrap_or(self.pres.width * 0.66), h.unwrap_or(self.pres.height * 0.66));
                let mut e = El::new("diagram", x.unwrap_or((self.pres.width - w) / 2.0), y.unwrap_or((self.pres.height - h) / 2.0), w, h);
                e.diagram = Some(diagram::sample(diagram::LAYOUTS[i].0, &self.lang));
                let r = self.add(o, e)?;
                if let Outcome::Done(v) = &r {
                    let (_, id) = one_shape(Some(v.clone()))?;
                    self.refresh_diagram(o, &id)?;
                }
                Ok(r)
            }
            "addoleobject" => {
                // A file becomes an object; a new object of a class would need its program.
                let Some(path) = a.get(5, "filename").map(|v| v.to_text()).transpose()?.filter(|p| !p.is_empty()) else {
                    return Err(RtError::say(445, "Give a file name: new objects of other programs cannot be made.", "파일 이름을 지정하세요. 다른 프로그램의 새 개체는 만들 수 없습니다."));
                };
                if a.get(9, "link").map(|v| v.to_i32()).transpose()?.unwrap_or(0) != 0 {
                    return Err(not_here("AddOLEObject Link"));
                }
                self.ask(json!({ "kind": "bytes", "path": path.to_string() }), Pending::Object(o.clone(), Self::place(a, 0)?, path.to_string()))
            }
            _ => Err(not_here(&format!("Shapes.{name}"))),
        }
    }
    /// A free drawing in the theme's colours.
    fn add_drawn(&mut self, o: &Owner, mut e: El) -> Run<Outcome> {
        let accent = self.pres.theme.colors.accent1.clone();
        if e.fill.as_ref().is_some_and(|f| !f.is_none()) {
            e.fill = Some(Fill::scheme(&accent, "accent1"));
        }
        e.line = Some(slidecore::model::Line { scheme: Some("accent1".into()), ..slidecore::model::Line::new(&accent, 1.0) });
        self.fresh(&mut e);
        e.name = format!("Freeform {}", e.id.trim_start_matches('e'));
        self.add_as_is(o, e)
    }

    pub(super) fn answered(&mut self, p: Pending, answer: &Json) -> Run<Outcome> {
        match p {
            Pending::Dialog => long(self.picker.answer(answer)),
            Pending::Nothing => nothing(),
            Pending::Picture(owner, place) => self.picture_chosen(owner, place, answer),
            Pending::FillPicture(w) => {
                let Some(src) = answer["src"].as_str() else { return Err(RtError::say(53, "The picture was not read.", "그림을 읽지 못했습니다.")) };
                let fill = Fill::Image { src: src.into(), fit: None };
                self.with(&w, |e, _| {
                    e.fill = Some(fill);
                    Ok(())
                })?;
                nothing()
            }
            Pending::Clip(o, place, path) => {
                let name = answer["name"].as_str().unwrap_or(&path).to_string();
                let Some(data) = answer["data"].as_str() else { return Err(RtError::say(53, &format!("The file was not read: {path}"), &format!("파일을 읽지 못했습니다: {path}"))) };
                let (src, kind, mime) = clip_url(&name, data)?;
                let (w, h) = if kind == "audio" { (64.0, 64.0) } else { (480.0, 270.0) };
                let size = |v: Option<f64>, d: f64| v.filter(|x| *x > 0.0).unwrap_or(d);
                let mut e = El::new("media", place[0].unwrap_or(0.0), place[1].unwrap_or(0.0), size(place[2], w), size(place[3], h));
                (e.name, e.src, e.media) = (name, Some(src), Some(MediaInfo { kind: kind.into(), mime, ..Default::default() }));
                self.add(&o, e)
            }
            Pending::Object(o, place, path) => {
                let name = answer["name"].as_str().unwrap_or(&path).to_string();
                let Some(data) = answer["data"].as_str() else { return Err(RtError::say(53, &format!("The file was not read: {path}"), &format!("파일을 읽지 못했습니다: {path}"))) };
                let size = |v: Option<f64>, d: f64| v.filter(|x| *x > 0.0).unwrap_or(d);
                let mut e = El::new("object", place[0].unwrap_or(0.0), place[1].unwrap_or(0.0), size(place[2], 96.0), size(place[3], 96.0));
                (e.name, e.src, e.file) = (name.clone(), Some(format!("data:application/octet-stream;base64,{data}")), name);
                e.media = Some(MediaInfo { kind: "object".into(), ..Default::default() });
                self.add(&o, e)
            }
            Pending::Sound(at, path) => {
                let name = answer["name"].as_str().unwrap_or(&path).to_string();
                let Some(data) = answer["data"].as_str() else { return Err(RtError::say(53, &format!("The file was not read: {path}"), &format!("파일을 읽지 못했습니다: {path}"))) };
                let (src, kind, _) = clip_url(&name, data)?;
                if kind != "audio" {
                    return Err(RtError::new(5));
                }
                let looping = self.sound(&at)?.as_ref().is_some_and(|s| s.looping);
                *self.sound(&at)? = Some(Sound { name, src, looping, stop: false });
                nothing()
            }
            Pending::Design(path) => {
                let (name, bytes) = file_of(answer, &path)?;
                self.design_read(&name, &bytes)
            }
            Pending::Template(path, whole) => {
                let (name, bytes) = file_of(answer, &path)?;
                self.apply_design(&name, &bytes, whole)?;
                nothing()
            }
            Pending::Colors(master, path) => {
                let (name, bytes) = file_of(answer, &path)?;
                self.colors_read(&master, &name, &bytes)?;
                nothing()
            }
            Pending::Slides(path, at, from, to) => {
                let (name, bytes) = file_of(answer, &path)?;
                self.slides_read(&name, &bytes, at, from, to)
            }
            Pending::Written => if answer.as_bool() == Some(true) { nothing() } else { Err(RtError::say(75, "The file was not written.", "파일을 쓰지 못했습니다.")) },
        }
    }

    /// Slides of another file come in with this presentation's design.
    fn slides_read(&mut self, name: &str, bytes: &[u8], at: usize, from: i64, to: i64) -> Run<Outcome> {
        let mut other = slidecore::import(name, bytes).map_err(|e| RtError::with(-2147467259, e.to_string()))?;
        super::deck::resize(&mut other, self.pres.width, self.pres.height);
        let bases: Vec<String> = other.slides.iter().map(|s| slidecore::deck::base_of(&other, &s.layout).to_string()).collect();
        // (Their masters' drawing stays behind.)
        for s in &mut other.slides {
            s.elements.retain(|e| !e.master);
        }
        slidecore::themes::apply(&mut other, self.pres.theme.clone());
        let last = if to < 1 { other.slides.len() as i64 } else { to };
        let from = from.max(1);
        let mut list = Vec::new();
        for (i, mut s) in other.slides.into_iter().enumerate() {
            if (from..=last).contains(&(i as i64 + 1)) {
                s.layout = self.layout_id(&bases[i]);
                list.push(s);
            }
        }
        let n = list.len();
        self.insert_slides(at, list)?;
        long(n as i64)
    }

    /// Slide.Export, Presentation.Export, Shape.Export: pictures written to files.
    pub(super) fn export(&mut self, slides: Vec<usize>, id: Option<&Id>, folder: bool, a: &Args) -> Run<Outcome> {
        let path = self.plain(a.need(0, if folder { "path" } else if id.is_some() { "pathname" } else { "filename" })?)?.to_text()?.to_string();
        let kind = match a.get(1, if id.is_some() { "filter" } else { "filtername" }) {
            // ppShapeFormatGIF 0, JPG 1, PNG 2, BMP 3.
            Some(v) if id.is_some() => ["gif", "jpg", "png", "bmp"].get(v.to_i32()? as usize).copied().ok_or_else(|| not_here("Shape.Export (WMF)"))?.to_string(),
            Some(v) => v.to_text()?.to_lowercase(),
            None => String::new(),
        };
        let width = a.int(2, "scalewidth")?.filter(|w| *w > 0);
        self.ask(json!({ "kind": "exportSlides", "slides": slides, "path": path, "type": kind, "width": width, "folder": folder, "id": id.map(|i| &**i) }), Pending::Written)
    }

    /// The text properties of a whole frame.
    fn frame_text<R>(&mut self, w: &Where, f: impl FnOnce(&mut TextBody) -> Run<R>) -> Run<R> {
        self.with(w, |e, _| f(e.text.get_or_insert_with(TextBody::default)))
    }

    /// Tags: of the presentation, a slide or a shape.
    pub(super) fn tags(&mut self, at: &Option<Where>, slide: &Option<Id>) -> Run<&mut Vec<[String; 2]>> {
        Ok(match (at, slide) {
            (Some(Where::El(o, id)), _) => &mut self.shape_mut(o, id)?.tags,
            (_, Some(id)) => &mut self.slide_mut(id)?.tags,
            _ => &mut self.pres.tags,
        })
    }

    fn sound(&mut self, at: &SoundAt) -> Run<&mut Option<Sound>> {
        Ok(match at {
            SoundAt::Click(o, id) => &mut self.shape_mut(o, id)?.click_sound,
            SoundAt::Slide(id) => &mut self.slide_mut(id)?.transition.get_or_insert_with(|| Transition { kind: "none".into(), duration: 0.7, advance_on_click: true, ..Default::default() }).sound,
            SoundAt::Effect(id, el, i) => &mut self.shape_mut(&Owner::Slide(id.clone()), el)?.anim.get_mut(*i).ok_or_else(no_item)?.sound,
        })
    }

    pub(super) fn media(&self, o: &Owner, id: &Id) -> Run<&MediaInfo> {
        self.shape(o, id)?.media.as_ref().ok_or_else(|| RtError::say(-2147188160, "This shape is no sound or video.", "이 도형은 소리나 비디오가 아닙니다."))
    }

    fn fonts(&self) -> Vec<String> {
        let f = &self.pres.theme.fonts;
        let mut out: Vec<String> = Vec::new();
        let mut add = |n: &str| {
            if !n.is_empty() && !out.iter().any(|x| x == n) {
                out.push(n.into());
            }
        };
        [&f.major_latin, &f.major, &f.minor_latin, &f.minor].into_iter().for_each(|n| add(n));
        for e in self.pres.slides.iter().flat_map(|s| &s.elements) {
            e.walk(&mut |e| {
                let cells = e.table.iter().flat_map(|t| t.rows.iter().flatten()).map(|c| &c.text);
                for r in e.text.iter().chain(cells).flat_map(|t| &t.paragraphs).flat_map(|p| &p.runs) {
                    add(&r.font);
                    add(&r.font_ea);
                }
            });
        }
        out
    }
    fn replace_font(&mut self, from: &str, to: &str) {
        let same = |n: &mut String| if n.eq_ignore_ascii_case(from) { *n = to.into() };
        let f = &mut self.pres.theme.fonts;
        [&mut f.major_latin, &mut f.major, &mut f.minor_latin, &mut f.minor].into_iter().for_each(same);
        let p = &mut self.pres;
        let lists = p.slides.iter_mut().map(|s| &mut s.elements).chain(p.layouts.iter_mut().map(|l| &mut l.elements)).chain(p.master.iter_mut().chain(&mut p.masters).map(|m| &mut m.elements));
        for e in lists.flatten() {
            e.walk_mut(&mut |e| {
                let cells = e.table.iter_mut().flat_map(|t| t.rows.iter_mut().flatten()).map(|c| &mut c.text);
                for r in e.text.iter_mut().chain(cells).flat_map(|t| &mut t.paragraphs).flat_map(|p| &mut p.runs) {
                    same(&mut r.font);
                    same(&mut r.font_ea);
                }
            });
        }
    }

    // ───────────────────────── members

    pub(super) fn more_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let single = |v: f64| done(Value::Single(v as f32));
        match n {
            Node::Freeform(o, p) => match name {
                "addnodes" => {
                    p.call_add(&a)?;
                    nothing()
                }
                "converttoshape" => {
                    let e = p.shape()?;
                    self.add_drawn(o, e)
                }
                _ => Err(RtError::no_member("FreeformBuilder", name)),
            },
            Node::SmartLayouts => match name {
                "count" => long(diagram::LAYOUTS.len() as i64),
                "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                    Which::At(i) if i < diagram::LAYOUTS.len() => give(Node::SmartLayout(i)),
                    Which::Name(n) => {
                        let key = n.rsplit('/').next().unwrap_or("").replace(' ', "");
                        give(Node::SmartLayout(diagram::LAYOUTS.iter().position(|l| l.0.to_lowercase() == key).ok_or_else(no_item)?))
                    }
                    _ => Err(no_item()),
                },
                _ => Err(RtError::no_member("SmartArtLayouts", name)),
            },
            Node::SmartLayout(i) => match name {
                "name" | "" => {
                    // "basicBlockList" → "Basic Block List"
                    let mut t = String::new();
                    for (k, c) in diagram::LAYOUTS[*i].0.chars().enumerate() {
                        if k == 0 { t.extend(c.to_uppercase()) } else {
                            if c.is_uppercase() { t.push(' ') }
                            t.push(c);
                        }
                    }
                    text(&t)
                }
                "id" => text(&format!("urn:microsoft.com/office/officeart/2005/8/layout/{}", diagram::LAYOUTS[*i].0)),
                "category" => text(diagram::LAYOUTS[*i].1),
                _ => Err(RtError::no_member("SmartArtLayout", name)),
            },
            Node::Smart(o, id) => {
                let d = self.diagram_of(o, id)?;
                match name {
                    "layout" => give(Node::SmartLayout(diagram::LAYOUTS.iter().position(|l| l.0 == d.layout).unwrap_or(0))),
                    "allnodes" => self.maybe_item(Node::SmartNodes(o.clone(), id.clone(), None, true), a),
                    "nodes" => self.maybe_item(Node::SmartNodes(o.clone(), id.clone(), None, false), a),
                    "parent" => self.shape_node(o, id),
                    "reset" => {
                        self.refresh_diagram(o, id)?;
                        nothing()
                    }
                    "color" | "quickstyle" | "reverse" => Err(not_here(&format!("SmartArt.{name}"))),
                    _ => Err(RtError::no_member("SmartArt", name)),
                }
            }
            Node::SmartNodes(o, id, under, all) => {
                let d = self.diagram_of(o, id)?;
                let list: Vec<usize> = match under {
                    None if *all => (0..d.nodes.len()).collect(),
                    None => (0..d.nodes.len()).filter(|i| d.nodes[*i].level == 0).collect(),
                    Some(p) => {
                        let level = d.nodes.get(*p).ok_or_else(no_item)?.level;
                        (p + 1..below(&d.nodes, *p)).filter(|i| d.nodes[*i].level == level + 1).collect()
                    }
                };
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = item_at(&self.plain(a.need(0, "index")?)?, list.len())?;
                        give(Node::SmartNode(o.clone(), id.clone(), list[i]))
                    }
                    "add" => {
                        let (at, level) = match under {
                            Some(p) => (below(&d.nodes, *p), d.nodes[*p].level + 1),
                            None => (d.nodes.len(), 0),
                        };
                        self.with_diagram(o, id, |d| {
                            d.nodes.insert(at, DiagramNode { text: String::new(), level, pic: None });
                            Ok(())
                        })?;
                        give(Node::SmartNode(o.clone(), id.clone(), at))
                    }
                    _ => Err(RtError::no_member("SmartArtNodes", name)),
                }
            }
            Node::SmartNode(o, id, i) => {
                let d = self.diagram_of(o, id)?;
                let it = d.nodes.get(*i).ok_or_else(no_item)?.clone();
                let end = below(&d.nodes, *i);
                let same = |k: usize| give(Node::SmartNode(o.clone(), id.clone(), k));
                match name {
                    "level" => long(it.level as i64 + 1),
                    "textframe2" | "textframe" => give(Node::At(Where::Node(o.clone(), id.clone(), *i), Part::Frame)),
                    "nodes" => self.maybe_item(Node::SmartNodes(o.clone(), id.clone(), Some(*i), false), a),
                    "parentnode" => {
                        let p = (0..*i).rev().find(|k| d.nodes[*k].level < it.level).ok_or_else(no_item)?;
                        same(p)
                    }
                    "hidden" => tri(false),
                    "type" => long(1),
                    "addnode" => {
                        // msoSmartArtNodeDefault 1, After 2, Before 3, Above 4, Below 5.
                        let how = a.int(0, "position")?.unwrap_or(1);
                        let (at, level) = match how { 3 => (*i, it.level), 5 => (end, it.level + 1), 4 => (*i, it.level), _ => (end, it.level) };
                        self.with_diagram(o, id, |d| {
                            if how == 4 {
                                // Above: the node and what is under it go one level down.
                                d.nodes[*i..end].iter_mut().for_each(|n| n.level += 1);
                            }
                            d.nodes.insert(at, DiagramNode { text: String::new(), level, pic: None });
                            Ok(())
                        })?;
                        same(at)
                    }
                    "delete" => {
                        self.with_diagram(o, id, |d| {
                            // What was under it moves up.
                            d.nodes[*i + 1..end].iter_mut().for_each(|n| n.level = n.level.saturating_sub(1).max(it.level));
                            d.nodes.remove(*i);
                            Ok(())
                        })?;
                        nothing()
                    }
                    "promote" | "demote" => {
                        let up = name == "promote";
                        if up && it.level == 0 || !up && (*i == 0 || d.nodes[i - 1].level < it.level) {
                            return Err(RtError::new(5));
                        }
                        self.with_diagram(o, id, |d| {
                            d.nodes[*i..end].iter_mut().for_each(|n| n.level = if up { n.level - 1 } else { n.level + 1 });
                            Ok(())
                        })?;
                        nothing()
                    }
                    "reorderup" | "reorderdown" => {
                        let up = name == "reorderup";
                        let other = if up { (0..*i).rev().find(|k| d.nodes[*k].level <= it.level) } else { Some(end).filter(|k| *k < d.nodes.len()) }.filter(|k| d.nodes[*k].level == it.level).ok_or_else(|| RtError::new(5))?;
                        let stop = below(&d.nodes, other);
                        self.with_diagram(o, id, |d| {
                            if up { d.nodes[other..end].rotate_left(*i - other) } else { d.nodes[*i..stop].rotate_left(end - *i) }
                            Ok(())
                        })?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("SmartArtNode", name)),
                }
            }
            Node::Media(o, id) => {
                let m = self.media(o, id)?;
                match name {
                    "length" => long((m.duration * 1000.0) as i64),
                    "volume" => single(m.volume),
                    "muted" => tri(m.volume == 0.0),
                    "startpoint" => long((m.trim_start * 1000.0) as i64),
                    "endpoint" => long((if m.trim_end > 0.0 { m.trim_end } else { m.duration } * 1000.0) as i64),
                    "fadeinduration" => long((m.fade_in * 1000.0) as i64),
                    "fadeoutduration" => long((m.fade_out * 1000.0) as i64),
                    "isembedded" => tri(true),
                    "islinked" => tri(false),
                    "mediabookmarks" => self.maybe_item(Node::Bookmarks(o.clone(), id.clone()), a),
                    "setdisplaypicturefromfile" | "resample" | "resamplefromprofile" | "setdisplaypicture" => Err(not_here(&format!("MediaFormat.{name}"))),
                    _ => Err(RtError::no_member("MediaFormat", name)),
                }
            }
            Node::Bookmarks(o, id) => {
                let count = self.media(o, id)?.bookmarks.len();
                match name {
                    "count" => long(count as i64),
                    "item" | "" => {
                        let i = item_at(&a.need(0, "index")?, count)?;
                        give(Node::Bookmark(o.clone(), id.clone(), i))
                    }
                    "add" => {
                        let b = json!({ "time": a.need(0, "position")?.to_f64()? / 1000.0, "name": a.need(1, "name")?.to_text()?.to_string() });
                        let b = serde_json::from_value(b).map_err(|e| RtError::with(5, e.to_string()))?;
                        if let Some(m) = &mut self.shape_mut(o, id)?.media {
                            m.bookmarks.push(b);
                        }
                        give(Node::Bookmark(o.clone(), id.clone(), count))
                    }
                    _ => Err(RtError::no_member("MediaBookmarks", name)),
                }
            }
            Node::Bookmark(o, id, i) => {
                let b = json!(self.media(o, id)?.bookmarks.get(*i).ok_or_else(no_item)?);
                match name {
                    "name" | "" => text(b["name"].as_str().unwrap_or("")),
                    "position" => long((b["time"].as_f64().unwrap_or(0.0) * 1000.0) as i64),
                    "index" => long(*i as i64 + 1),
                    "delete" => {
                        if let Some(m) = &mut self.shape_mut(o, id)?.media {
                            m.bookmarks.remove(*i);
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("MediaBookmark", name)),
                }
            }
            Node::Play(o, id) => {
                let m = self.media(o, id)?;
                match name {
                    "playonentry" => tri(m.autoplay),
                    "loopuntilstopped" => tri(m.looping),
                    "hidewhilenotplaying" => tri(m.hide),
                    "rewindmovie" => tri(m.rewind),
                    "stopafterslides" => long(m.across as i64),
                    "pauseanimation" => tri(false),
                    "actionverb" => text(""),
                    _ => Err(RtError::no_member("PlaySettings", name)),
                }
            }
            Node::Sound(at) => match name {
                "name" | "" => {
                    let t = self.sound(at)?.as_ref().map_or(String::new(), |s| s.name.clone());
                    text(&t)
                }
                // ppSoundNone 0, StopPrevious 1, File 2.
                "type" => {
                    let k = self.sound(at)?.as_ref().map_or(0, |s| if s.stop { 1 } else { 2 });
                    long(k)
                }
                "importfromfile" => {
                    let path = self.plain(a.need(0, "fullname")?)?.to_text()?.to_string();
                    self.ask(json!({ "kind": "bytes", "path": path }), Pending::Sound(at.clone(), path))
                }
                "play" => nothing(),
                _ => Err(RtError::no_member("SoundEffect", name)),
            },
            Node::Space(w) => {
                let (bevel, turn) = self.with(w, |e, _| Ok(e.effects.as_ref().map(|x| (x.bevel.clone(), x.turn.clone())).unwrap_or_default()))?;
                let t = turn.clone().unwrap_or_default();
                match name {
                    "visible" => tri(bevel.is_some() || turn.is_some()),
                    "beveltoptype" => long(bevel.map_or(1, |b| BEVELS.iter().position(|x| *x == b.kind).map_or(1, |i| i as i64 + 2))),
                    "beveltopinset" => single(bevel.map_or(0.0, |b| b.w)),
                    "beveltopdepth" => single(bevel.map_or(0.0, |b| b.h)),
                    "rotationx" => single(t.x),
                    "rotationy" => single(t.y),
                    "rotationz" => single(t.z),
                    "fieldofview" => single(t.perspective),
                    "perspective" => tri(t.perspective > 0.0),
                    "incrementrotationx" | "incrementrotationy" | "incrementrotationz" => {
                        let d = a.need(0, "increment")?.to_f64()?;
                        self.more_put(n, &name[9..], Value::Double(match name { "incrementrotationx" => t.x, "incrementrotationy" => t.y, _ => t.z } + d))?;
                        nothing()
                    }
                    "resetrotation" => {
                        self.with(w, |e, _| {
                            if let Some(x) = &mut e.effects {
                                x.turn = None;
                            }
                            Ok(())
                        })?;
                        nothing()
                    }
                    "bevelbottomtype" => long(1),
                    "depth" | "contourwidth" | "z" | "bevelbottominset" | "bevelbottomdepth" => single(0.0),
                    _ => Err(not_here(&format!("ThreeDFormat.{name}"))),
                }
            }
            Node::TextColumns(w) => {
                let (c, g) = self.frame_text(w, |t| Ok((t.columns, t.column_gap)))?;
                match name {
                    "number" | "" => long(c.max(1) as i64),
                    "spacing" => single(g),
                    _ => Err(RtError::no_member("TextColumn", name)),
                }
            }
            Node::Ruler(w) => match name {
                "tabstops" => self.maybe_item(Node::Tabs(w.clone()), a),
                "levels" => self.maybe_item(Node::Levels(w.clone(), None), a),
                _ => Err(RtError::no_member("Ruler", name)),
            },
            Node::Levels(w, None) => match name {
                "count" => long(5),
                "item" | "" => {
                    let i = item_at(&a.need(0, "index")?, 5)?;
                    give(Node::Levels(w.clone(), Some(i as u32)))
                }
                _ => Err(RtError::no_member("RulerLevels", name)),
            },
            Node::Levels(w, Some(k)) => {
                let (left, first) = self.frame_text(w, |t| Ok(t.paragraphs.iter().find(|p| p.level == *k).map_or((0.0, 0.0), |p| (p.margin_left, p.margin_left + p.indent))))?;
                match name {
                    "leftmargin" => single(left),
                    "firstmargin" => single(first),
                    _ => Err(RtError::no_member("RulerLevel", name)),
                }
            }
            Node::Tabs(w) => {
                let all = self.frame_text(w, |t| Ok(t.paragraphs.first().map_or(Vec::new(), |p| p.tabs.clone())))?;
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => {
                        let i = item_at(&a.need(0, "index")?, all.len())?;
                        give(Node::Tab(w.clone(), i))
                    }
                    "add" => {
                        // ppTabStopLeft 1, Center 2, Right 3, Decimal 4.
                        let align = match a.need(0, "type")?.to_i32()? { 2 => "center", 3 => "right", 4 => "decimal", _ => "left" };
                        let pos = a.need(1, "position")?.to_f64()?;
                        self.frame_text(w, |t| {
                            for p in &mut t.paragraphs {
                                p.tabs.retain(|x| (x.pos - pos).abs() > 0.05);
                                p.tabs.push(TabStop { pos, align: align.into() });
                                p.tabs.sort_by(|x, y| x.pos.total_cmp(&y.pos));
                            }
                            Ok(())
                        })?;
                        let i = all.iter().filter(|x| x.pos < pos - 0.05).count();
                        give(Node::Tab(w.clone(), i))
                    }
                    "defaultspacing" => single(72.0),
                    _ => Err(RtError::no_member("TabStops", name)),
                }
            }
            Node::Tab(w, i) => {
                let tab = self.frame_text(w, |t| t.paragraphs.first().and_then(|p| p.tabs.get(*i)).cloned().ok_or_else(no_item))?;
                match name {
                    "position" | "" => single(tab.pos),
                    "type" => long(match tab.align.as_str() { "center" => 2, "right" => 3, "decimal" => 4, _ => 1 }),
                    "clear" => {
                        self.frame_text(w, |t| {
                            t.paragraphs.iter_mut().for_each(|p| p.tabs.retain(|x| (x.pos - tab.pos).abs() > 0.05));
                            Ok(())
                        })?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("TabStop", name)),
                }
            }
            Node::Points(o, id) => {
                let pts = points(self.shape(o, id)?);
                match name {
                    "count" => long(pts.len() as i64),
                    "item" | "" => {
                        let i = item_at(&a.need(0, "index")?, pts.len())?;
                        give(Node::Point(o.clone(), id.clone(), i))
                    }
                    "setposition" => {
                        let i = item_at(&a.need(0, "index")?, pts.len())?;
                        let (x, y) = (a.need(1, "x1")?.to_f64()?, a.need(2, "y1")?.to_f64()?);
                        move_point(self.shape_mut(o, id)?, Some((i, x, y)));
                        nothing()
                    }
                    "insert" | "delete" | "seteditingtype" | "setsegmenttype" => Err(not_here(&format!("ShapeNodes.{name}"))),
                    _ => Err(RtError::no_member("ShapeNodes", name)),
                }
            }
            Node::Point(o, id, i) => {
                let pts = points(self.shape(o, id)?);
                let (x, y, curve) = *pts.get(*i).ok_or_else(no_item)?;
                match name {
                    "points" => {
                        let data = vec![Value::Single(x as f32), Value::Single(y as f32)];
                        match (a.get(0, "row"), a.get(1, "column")) {
                            (Some(_), Some(c)) => done(data[item_at(&c, 2)?].clone()),
                            _ => done(Value::Array(Rc::new(vba::run::value::Array { dims: vec![(1, 1), (1, 2)], data, ..vba::run::value::Array::list(Vec::new()) }))),
                        }
                    }
                    "segmenttype" => long(i64::from(curve)),
                    "editingtype" => long(1),
                    _ => Err(RtError::no_member("ShapeNode", name)),
                }
            }
            Node::Custom => match name {
                "count" => long(self.pres.meta.custom.len() as i64),
                "item" | "" => {
                    let list = &self.pres.meta.custom;
                    let i = match which(&a.need(0, "index")?)? {
                        Which::At(i) if i < list.len() => i,
                        Which::Name(n) => list.iter().position(|p| p.name.to_lowercase() == n).ok_or_else(|| RtError::new(5))?,
                        _ => return Err(RtError::new(5)),
                    };
                    give(Node::CustomProp(i))
                }
                "add" => {
                    let title = a.need(0, "name")?.to_text()?.to_string();
                    if self.pres.meta.custom.iter().any(|p| p.name.eq_ignore_ascii_case(&title)) {
                        return Err(RtError::new(5));
                    }
                    // msoPropertyTypeNumber 1, Boolean 2, Date 3, String 4, Float 5.
                    let kind = match a.int(2, "type")?.unwrap_or(4) { 1 | 5 => "number", 2 => "yes", 3 => "date", _ => "" };
                    let v = a.get(3, "value").unwrap_or(Value::Empty);
                    let value = stored(kind, &v)?;
                    self.pres.meta.custom.push(Property { name: title, kind: kind.into(), value });
                    give(Node::CustomProp(self.pres.meta.custom.len() - 1))
                }
                _ => Err(RtError::no_member("DocumentProperties", name)),
            },
            Node::CustomProp(i) => {
                let p = self.pres.meta.custom.get(*i).ok_or_else(no_item)?.clone();
                match name {
                    "name" => text(&p.name),
                    "value" | "" => match p.kind.as_str() {
                        "number" => double(p.value.parse().unwrap_or(0.0)),
                        "yes" => boolean(matches!(p.value.as_str(), "true" | "yes" | "1")),
                        "date" => done(vba::run::dates::parse(&p.value.replace('T', " "), vba::run::dates::this_year(), "en").map_or(Value::Empty, Value::Date)),
                        _ => text(&p.value),
                    },
                    "type" => long(match p.kind.as_str() { "number" => 5, "yes" => 2, "date" => 3, _ => 4 }),
                    "linktocontent" => boolean(false),
                    "delete" => {
                        self.pres.meta.custom.remove(*i);
                        nothing()
                    }
                    _ => Err(RtError::no_member("DocumentProperty", name)),
                }
            }
            Node::Fonts => match name {
                "count" => long(self.fonts().len() as i64),
                "item" | "" => {
                    let all = self.fonts();
                    match which(&a.need(0, "index")?)? {
                        Which::At(i) => give(Node::FontOf(all.get(i).ok_or_else(no_item)?.clone())),
                        Which::Name(n) => give(Node::FontOf(all.into_iter().find(|f| f.to_lowercase() == n).ok_or_else(no_item)?)),
                    }
                }
                "replace" => {
                    let (x, y) = (a.need(0, "original")?.to_text()?.to_string(), a.need(1, "replacement")?.to_text()?.to_string());
                    self.replace_font(&x, &y);
                    nothing()
                }
                _ => Err(RtError::no_member("Fonts", name)),
            },
            Node::FontOf(f) => match name {
                "name" | "" => text(f),
                "embedded" | "embeddable" => tri(false),
                _ => Err(RtError::no_member("Font", name)),
            },
            Node::NamedShows => match name {
                "count" => long(self.pres.custom_shows.len() as i64),
                "item" | "" => {
                    let key = which(&self.plain(a.need(0, "index")?)?)?;
                    let l = &self.pres.custom_shows;
                    let i = match key {
                        Which::At(i) if i < l.len() => i,
                        Which::Name(n) => l.iter().position(|s| s.name.to_lowercase() == n).ok_or_else(no_item)?,
                        _ => return Err(no_item()),
                    };
                    give(Node::NamedShow(i))
                }
                "add" => {
                    let title = a.need(0, "name")?.to_text()?.to_string();
                    let Some(Value::Array(l)) = a.get(1, "safearrayofslideids") else { return Err(RtError::new(13)) };
                    let mut slides = Vec::new();
                    for v in &l.data {
                        if matches!(v, Value::Empty) {
                            continue;
                        }
                        let n = v.to_i32()? as i64;
                        slides.push(self.pres.slides.iter().find(|s| self.number_of(&s.id) == n).ok_or_else(no_item)?.id.clone());
                    }
                    self.pres.custom_shows.push(CustomShow { name: title, slides });
                    give(Node::NamedShow(self.pres.custom_shows.len() - 1))
                }
                _ => Err(RtError::no_member("NamedSlideShows", name)),
            },
            Node::NamedShow(i) => {
                let s = self.pres.custom_shows.get(*i).ok_or_else(no_item)?;
                match name {
                    "name" | "" => text(&s.name),
                    "count" => long(s.slides.len() as i64),
                    "slideids" => done(Value::Array(Rc::new(vba::run::value::Array::list(s.slides.iter().map(|x| Value::Long(self.number_of(x) as i32)).collect())))),
                    "delete" => {
                        self.pres.custom_shows.remove(*i);
                        nothing()
                    }
                    _ => Err(RtError::no_member("NamedSlideShow", name)),
                }
            }
            Node::Show => {
                let s = self.pres.show.clone().unwrap_or_default();
                let count = self.pres.slides.len() as i64;
                match name {
                    "run" => {
                        let at = (s.from.max(1) as usize - 1).min(self.pres.slides.len().saturating_sub(1));
                        self.show = Some(at);
                        self.wishes.push(json!({ "kind": "show", "slide": at }));
                        give(Node::ShowWindow)
                    }
                    "loopuntilstopped" => tri(s.looping),
                    "advancemode" => long(if s.use_timings { 2 } else { 1 }),
                    "showtype" => long(match s.kind.as_str() { "window" => 2, "kiosk" => 3, _ => 1 }),
                    "startingslide" => long(s.from.max(1) as i64),
                    "endingslide" => long(if s.to > 0 { s.to as i64 } else { count }),
                    "rangetype" => long(if !s.custom.is_empty() { 3 } else if s.from > 0 { 2 } else { 1 }),
                    "slideshowname" => text(&s.custom),
                    "namedslideshows" => self.maybe_item(Node::NamedShows, a),
                    "showwithnarration" => tri(!s.no_narration),
                    "showwithanimation" => tri(!s.no_animation),
                    "showmediacontrols" => tri(s.media_controls),
                    "showpresenterview" => tri(s.presenter),
                    "pointercolor" => give(Node::PenColor),
                    "parent" => give(Node::File),
                    _ => Err(RtError::no_member("SlideShowSettings", name)),
                }
            }
            Node::PenColor => match name {
                "rgb" | "" => {
                    let c = self.pres.show.as_ref().map_or("", |s| s.pen_color.as_str());
                    long(crate::obj::rgb_number(if c.is_empty() { "#ff0000" } else { c }))
                }
                "type" => long(1),
                _ => Err(RtError::no_member("ColorFormat", name)),
            },
            Node::Tags(at, slide) => {
                let list = self.tags(at, slide)?;
                match name {
                    "count" => long(list.len() as i64),
                    "add" => {
                        let n = a.need(0, "name")?.to_text()?.to_uppercase();
                        let v = a.need(1, "value")?.to_text()?.to_string();
                        match list.iter_mut().find(|t| t[0] == n) {
                            Some(t) => t[1] = v,
                            None => list.push([n, v]),
                        }
                        nothing()
                    }
                    "delete" => {
                        let n = a.need(0, "name")?.to_text()?.to_uppercase();
                        list.retain(|t| t[0] != n);
                        nothing()
                    }
                    "name" | "value" => {
                        let i = item_at(&a.need(0, "index")?, list.len())?;
                        text(&list[i][usize::from(name == "value")].clone())
                    }
                    "item" | "" => {
                        let n = a.need(0, "name")?.to_text()?.to_uppercase();
                        let t = list.iter().find(|t| t[0] == n).map_or(String::new(), |t| t[1].clone());
                        text(&t)
                    }
                    _ => Err(RtError::no_member("Tags", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn more_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        match n {
            Node::Smart(o, id) if name == "layout" => {
                let Value::Object(Some(Obj::Host(h))) = &v else { return Err(RtError::new(13)) };
                let Node::SmartLayout(i) = node::<Node>(h)? else { return Err(RtError::new(13)) };
                self.with_diagram(o, id, |d| {
                    d.layout = diagram::LAYOUTS[i].0.into();
                    Ok(())
                })
            }
            Node::Media(o, id) => {
                let k = v.to_f64()?;
                let Some(m) = &mut self.shape_mut(o, id)?.media else { return Err(no_item()) };
                match name {
                    "volume" => m.volume = k.clamp(0.0, 1.0),
                    "muted" => m.volume = if k != 0.0 { 0.0 } else if m.volume == 0.0 { 1.0 } else { m.volume },
                    "startpoint" => m.trim_start = (k / 1000.0).max(0.0),
                    "endpoint" => m.trim_end = (k / 1000.0).max(0.0),
                    "fadeinduration" => m.fade_in = (k / 1000.0).max(0.0),
                    "fadeoutduration" => m.fade_out = (k / 1000.0).max(0.0),
                    _ => return Err(RtError::no_member("MediaFormat", name)),
                }
                Ok(())
            }
            Node::Play(o, id) => {
                let k = v.to_f64()?;
                let Some(m) = &mut self.shape_mut(o, id)?.media else { return Err(RtError::say(-2147188160, "This shape is no sound or video.", "이 도형은 소리나 비디오가 아닙니다.")) };
                match name {
                    "playonentry" => m.autoplay = k != 0.0,
                    "loopuntilstopped" => m.looping = k != 0.0,
                    "hidewhilenotplaying" => m.hide = k != 0.0,
                    "rewindmovie" => m.rewind = k != 0.0,
                    "stopafterslides" => m.across = k.clamp(0.0, 999.0) as u32,
                    "pauseanimation" | "actionverb" => {}
                    _ => return Err(RtError::no_member("PlaySettings", name)),
                }
                Ok(())
            }
            Node::Sound(at) if name == "type" => {
                let k = v.to_i32()?;
                let s = self.sound(at)?;
                match k {
                    0 => *s = None,
                    1 => *s = Some(Sound { stop: true, ..Default::default() }),
                    _ => {}
                }
                Ok(())
            }
            Node::Space(w) => {
                let k = v.to_f64()?;
                self.with(w, |e, _| {
                    let x = e.effects.get_or_insert_with(Default::default);
                    match name {
                        "visible" => if k == 0.0 {
                            (x.bevel, x.turn) = (None, None);
                        },
                        "beveltoptype" => match k as i64 {
                            1 => x.bevel = None,
                            n => x.bevel.get_or_insert_with(Bevel::default).kind = BEVELS.get((n - 2) as usize).ok_or_else(|| RtError::new(5))?.to_string(),
                        },
                        "beveltopinset" => x.bevel.get_or_insert_with(Bevel::default).w = k.max(0.0),
                        "beveltopdepth" => x.bevel.get_or_insert_with(Bevel::default).h = k.max(0.0),
                        "rotationx" => x.turn.get_or_insert_with(Turn::default).x = k,
                        "rotationy" => x.turn.get_or_insert_with(Turn::default).y = k,
                        "rotationz" => x.turn.get_or_insert_with(Turn::default).z = k,
                        "fieldofview" => x.turn.get_or_insert_with(Turn::default).perspective = k.clamp(0.0, 180.0),
                        "perspective" => {
                            let t = x.turn.get_or_insert_with(Turn::default);
                            t.perspective = if k == 0.0 { 0.0 } else if t.perspective > 0.0 { t.perspective } else { 45.0 };
                        }
                        _ => return Err(not_here(&format!("ThreeDFormat.{name}"))),
                    }
                    Ok(())
                })
            }
            Node::TextColumns(w) => {
                let k = v.to_f64()?;
                self.frame_text(w, |t| {
                    match name {
                        "number" => t.columns = k.clamp(1.0, 16.0) as u32,
                        "spacing" => t.column_gap = k.max(0.0),
                        _ => return Err(RtError::no_member("TextColumn", name)),
                    }
                    Ok(())
                })
            }
            Node::Levels(w, Some(level)) => {
                let k = v.to_f64()?;
                self.frame_text(w, |t| {
                    for p in t.paragraphs.iter_mut().filter(|p| p.level == *level) {
                        match name {
                            "leftmargin" => (p.indent, p.margin_left) = (p.indent + p.margin_left - k, k),
                            "firstmargin" => p.indent = k - p.margin_left,
                            _ => return Err(RtError::no_member("RulerLevel", name)),
                        }
                    }
                    Ok(())
                })
            }
            Node::Tab(w, i) if matches!(name, "position" | "type") => {
                let k = v.to_f64()?;
                let i = *i;
                self.frame_text(w, |t| {
                    for x in t.paragraphs.iter_mut().filter_map(|p| p.tabs.get_mut(i)) {
                        if name == "position" { x.pos = k } else { x.align = match k as i64 { 2 => "center", 3 => "right", 4 => "decimal", _ => "left" }.into() }
                    }
                    Ok(())
                })
            }
            Node::CustomProp(i) => {
                let p = self.pres.meta.custom.get_mut(*i).ok_or_else(no_item)?;
                match name {
                    "value" | "" => p.value = stored(&p.kind, &v)?,
                    "name" => p.name = v.to_text()?.to_string(),
                    _ => return Err(RtError::no_member("DocumentProperty", name)),
                }
                Ok(())
            }
            Node::Show => {
                let count = self.pres.slides.len() as u32;
                let s = self.pres.show.get_or_insert_with(Default::default);
                if name == "slideshowname" {
                    s.custom = v.to_text()?.to_string();
                    return Ok(());
                }
                let k = v.to_f64()?;
                match name {
                    "loopuntilstopped" => s.looping = k != 0.0,
                    "advancemode" => s.use_timings = k != 1.0,
                    "showtype" => s.kind = match k as i64 { 2 => "window", 3 => "kiosk", _ => "" }.into(),
                    "startingslide" => {
                        if k < 1.0 || k > count as f64 {
                            return Err(no_item());
                        }
                        s.from = k as u32;
                        s.to = if s.to == 0 { count } else { s.to.max(s.from) };
                    }
                    "endingslide" => {
                        if k < 1.0 || k > count as f64 {
                            return Err(no_item());
                        }
                        s.to = k as u32;
                        s.from = s.from.clamp(1, s.to);
                    }
                    "rangetype" => match k as i64 {
                        1 => (s.from, s.to, s.custom) = (0, 0, String::new()),
                        2 => s.custom.clear(),
                        _ => {}
                    },
                    "showwithnarration" => s.no_narration = k == 0.0,
                    "showwithanimation" => s.no_animation = k == 0.0,
                    "showmediacontrols" => s.media_controls = k != 0.0,
                    "showpresenterview" => s.presenter = k != 0.0,
                    _ => return Err(RtError::no_member("SlideShowSettings", name)),
                }
                Ok(())
            }
            Node::PenColor if matches!(name, "rgb" | "") => {
                self.pres.show.get_or_insert_with(Default::default).pen_color = crate::obj::hex_color(v.to_whole(i64::MIN, i64::MAX)?);
                Ok(())
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    /// Fill.Patterned, UserPicture…: what only slides can do with a fill.
    pub(super) fn fill_call(&mut self, w: &Where, name: &str, a: &Args) -> Run<Outcome> {
        match name {
            "patterned" => {
                let n = a.need(0, "pattern")?.to_i32()?;
                let p = PATTERNS.get((n - 1) as usize).ok_or_else(|| RtError::new(5))?;
                self.with(w, |e, _| {
                    let color = e.fill.as_ref().and_then(|f| f.main_color()).unwrap_or("#000000").to_string();
                    let back = match &e.fill { Some(Fill::Pattern { back, .. }) => back.clone(), _ => crate::el::kept_back(e).unwrap_or_else(|| "#ffffff".into()) };
                    e.fill = Some(Fill::Pattern { pattern: p.to_string(), color, back });
                    Ok(())
                })?;
                nothing()
            }
            "pattern" => {
                let n = self.with(w, |e, _| Ok(match &e.fill { Some(Fill::Pattern { pattern, .. }) => PATTERNS.iter().position(|p| p == pattern).map_or(-2, |i| i as i64 + 1), _ => -2 }))?;
                long(n)
            }
            _ => {
                let path = self.plain(a.need(0, if name == "userpicture" { "picturefile" } else { "texturefile" })?)?.to_text()?.to_string();
                self.ask(json!({ "kind": "picture", "name": path, "path": path }), Pending::FillPicture(w.clone()))
            }
        }
    }
}

/// How an own property's value is kept.
fn stored(kind: &str, v: &Value) -> Run<String> {
    Ok(match kind {
        "yes" => if v.to_bool()? { "true" } else { "false" }.into(),
        "number" => v.to_f64()?.to_string(),
        "date" => {
            let d = match v {
                Value::Date(d) => *d,
                v => vba::run::dates::parse(&v.to_text()?, vba::run::dates::this_year(), &vba::run::lang()).ok_or_else(|| RtError::new(13))?,
            };
            let p = vba::run::dates::parts(d);
            format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", p.y, p.m, p.d, p.h, p.min, p.s)
        }
        _ => v.to_text()?.to_string(),
    })
}

/// The end of a node and what is under it.
fn below(nodes: &[DiagramNode], i: usize) -> usize {
    (i + 1..nodes.len()).find(|k| nodes[*k].level <= nodes[i].level).unwrap_or(nodes.len())
}

/// The points of a free drawing on the slide: where, and whether a curve leads there.
fn points(e: &El) -> Vec<(f64, f64, bool)> {
    let mut e = e.clone();
    move_point(&mut e, None)
}
/// The points; with `to`, one of them goes to another place and the box follows.
fn move_point(e: &mut El, to: Option<(usize, f64, f64)>) -> Vec<(f64, f64, bool)> {
    let Some(g) = &e.custom else { return Vec::new() };
    let (kx, ky) = (e.w / g.w.max(0.001), e.h / g.h.max(0.001));
    let mut parts: Vec<(char, Vec<f64>)> = Vec::new();
    let mut num = String::new();
    for c in g.path.chars().chain([' ']) {
        if c.is_ascii_digit() || c == '.' || c == '-' && num.is_empty() {
            num.push(c);
            continue;
        }
        if let (Ok(n), Some(p)) = (num.parse(), parts.last_mut()) {
            p.1.push(n);
        }
        num.clear();
        if c == '-' {
            num.push(c);
        } else if c.is_ascii_alphabetic() {
            parts.push((c, Vec::new()));
        }
    }
    let mut out = Vec::new();
    for (c, n) in &mut parts {
        let curve = matches!(c, 'C' | 'Q');
        for p in n.chunks_exact_mut(2) {
            if let Some((_, x, y)) = to.filter(|t| t.0 == out.len()) {
                (p[0], p[1]) = ((x - e.x) / kx, (y - e.y) / ky);
            }
            out.push((e.x + p[0] * kx, e.y + p[1] * ky, curve));
        }
    }
    if to.is_some() {
        let edge = |f: fn(f64, f64) -> f64, from: f64, y: bool| out.iter().map(|p| if y { p.1 } else { p.0 }).fold(from, f);
        let (x, y) = (edge(f64::min, f64::MAX, false), edge(f64::min, f64::MAX, true));
        let (w, h) = ((edge(f64::max, f64::MIN, false) - x).max(0.01), (edge(f64::max, f64::MIN, true) - y).max(0.01));
        let path: Vec<String> = parts.iter().map(|(c, n)| {
            let n: Vec<String> = n.chunks_exact(2).map(|p| format!("{:.3} {:.3}", e.x + p[0] * kx - x, e.y + p[1] * ky - y)).collect();
            format!("{c}{}", n.join(" "))
        }).collect();
        (e.x, e.y, e.w, e.h) = (x, y, w, h);
        e.custom = Some(slidecore::model::CustomGeom { w, h, path: path.join(" ") });
    }
    out
}
