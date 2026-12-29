//! One door in: a question as JSON, `{"do": "pick", "p": [1, 2]}`; the answer is `{"ok": …}`,
//! `{"error": [korean, english]}` or a zero and then bytes. The page, the command line and the tests use it.
use crate::geom::*;
use crate::model::*;
use crate::paint::{self, Item, Look, Mark, Style};
use crate::session::Session;
use crate::table;
use crate::{dxf, exchange, hatch, jww, machine, parts, strokes};
use serde::Deserialize;
use serde_json::{json, Value};
use std::rc::Rc;

struct Tab {
    id: u32,
    s: Session,
    /// The drawing and the block that is being changed here.
    of: Option<(u32, String)>,
}
pub struct App {
    tabs: Vec<Tab>,
    at: usize,
    next: u32,
}
impl Default for App {
    fn default() -> Self {
        App { tabs: vec![Tab { id: 1, s: Session::default(), of: None }], at: 0, next: 2 }
    }
}

enum Out {
    Json(Value),
    Bytes(Vec<u8>),
}
type Said = (String, String);
type R<T> = Result<T, Said>;
fn no<T>(ko: &str, en: &str) -> R<T> {
    Err((ko.into(), en.into()))
}
fn fail(e: (&'static str, &'static str)) -> Said {
    (e.0.into(), e.1.into())
}
fn arg<T: for<'a> Deserialize<'a>>(q: &Value, k: &str) -> R<T> {
    T::deserialize(&q[k]).map_err(|e| (format!("{k}: {e}"), format!("{k}: {e}")))
}
fn or<T: for<'a> Deserialize<'a>>(q: &Value, k: &str, usual: T) -> T {
    T::deserialize(&q[k]).unwrap_or(usual)
}

pub fn base64(d: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    d.chunks(3).flat_map(|c| { let v = u32::from(c[0]) << 16 | u32::from(*c.get(1).unwrap_or(&0)) << 8 | u32::from(*c.get(2).unwrap_or(&0)); (0..4).map(move |i| if i <= c.len() { A[(v >> (18 - 6 * i) & 63) as usize] as char } else { '=' }) }).collect()
}
pub fn unbase64(t: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(t.len() * 3 / 4);
    let (mut v, mut n) = (0u32, 0);
    for c in t.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        let d = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63, _ => return None };
        v = v << 6 | u32::from(d);
        n += 6;
        if n >= 8 { n -= 8; out.push((v >> n) as u8) }
    }
    Some(out)
}

/// A small picture of a drawing, `size` millimetres at its longer side: lines keep their widths.
fn thumb(d: &Doc, size: f64) -> String {
    let b = d.bounds();
    let most = if b.empty() { 100.0 } else { b.size().0.max(b.size().1).max(1e-9) };
    paint::svg(d, None, most * d.unit_mm() / size, false, None)
}
/// A part of the library as a drawing.
fn part(id: &str) -> R<Doc> {
    parts::find(id).and_then(|i| parts::draw(&i.strokes)).ok_or_else(|| (format!("없는 부품입니다: {id}"), format!("There is no such part: {id}")))
}
/// Reads our own files, DXF, DWG, JWW and PIC; says which kinds of entities were left out.
pub fn open(data: &[u8]) -> R<(Doc, Value)> {
    let first = data.iter().find(|c| !c.is_ascii_whitespace() && **c != 0xef && **c != 0xbb && **c != 0xbf);
    if first == Some(&b'{') {
        let text = std::str::from_utf8(data).map_err(|_| ("파일을 읽을 수 없습니다".to_string(), "The file cannot be read".to_string()))?;
        let mut d: Doc = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| (format!("파일을 읽을 수 없습니다: {e}"), format!("The file cannot be read: {e}")))?;
        if d.format > 1 { return no("더 새로운 버전에서 만든 파일입니다", "This file was made by a newer version") }
        d.tidy();
        return Ok((d, json!({})));
    }
    let r = if data.starts_with(b"AC1") { exchange::read_dwg(data) } else if exchange::is_pic(data) { exchange::read_pic(data) } else if jww::is(data) { jww::read(data) } else { dxf::read(data) }.map_err(|e| (format!("파일을 읽을 수 없습니다: {e}"), format!("The file cannot be read: {e}")))?;
    Ok((r.doc, json!(r.lost)))
}
pub fn save(doc: &Doc, kind: &str) -> R<Vec<u8>> {
    match kind {
        "mdc" => serde_json::to_vec(doc).map_err(|e| (e.to_string(), e.to_string())),
        "dxf" => Ok(dxf::write(doc, &dxf::picture_name)),
        "svg" => Ok(paint::svg(doc, None, 1.0, false, None).into_bytes()),
        _ => exchange::save(doc, kind).map_err(|e| (format!("이 형식으로 저장할 수 없습니다: {e}"), format!("This format cannot be written: {e}"))),
    }
}

/// Numbers in a row, with a head that tells about them: see `drawing()` in the page's engine.js.
fn pack(items: &[Item], more: Value) -> Vec<u8> {
    let mut styles: Vec<&Style> = vec![];
    let (mut texts, mut images, mut n): (Vec<Value>, Vec<Value>, Vec<f64>) = (vec![], vec![], vec![]);
    let mut last = usize::MAX;
    for i in items {
        if last >= styles.len() || *styles[last] != i.style { last = styles.iter().position(|s| **s == i.style).unwrap_or_else(|| { styles.push(&i.style); styles.len() - 1 }) }
        let mut head = |kind: f64, k: f64| n.extend([f64::from(i.id), kind, last as f64, k]);
        match &i.mark {
            Mark::Stroke(l) | Mark::Fill(l) => { head(if matches!(i.mark, Mark::Fill(_)) { 1.0 } else { 0.0 }, l.len() as f64); for r in l { n.push(r.len() as f64); r.iter().for_each(|p| n.extend([p.0, p.1])) } }
            Mark::Text(t) => { head(2.0, texts.len() as f64); texts.push(json!({ "p": t.p, "angle": t.angle, "along": t.along, "lines": t.lines(), "first": t.first(), "step": t.step(), "height": t.height, "stretch": t.stretch, "font": t.font })) }
            Mark::Image(p, u, v, d) => { head(3.0, images.len() as f64); images.push(json!({ "p": p, "u": u, "v": v, "data": d })) }
            Mark::Point(p) => { head(4.0, 0.0); n.extend([p.0, p.1]) }
        }
    }
    let mut h = json!({ "styles": styles.iter().map(|s| json!([s.color, s.width, dashes(&s.line)])).collect::<Vec<_>>(), "texts": texts, "images": images });
    if let (Some(h), Value::Object(m)) = (h.as_object_mut(), more) { h.extend(m) }
    let mut head = serde_json::to_vec(&h).unwrap_or_default();
    // The numbers begin at a multiple of eight, counted from the length.
    while (head.len() + 4) % 8 != 0 { head.push(b' ') }
    let mut out = (head.len() as u32).to_le_bytes().to_vec();
    out.extend(head);
    n.iter().for_each(|v| out.extend(v.to_le_bytes()));
    out
}

impl App {
    pub fn answer(&mut self, question: &[u8]) -> Vec<u8> {
        let q: Value = match serde_json::from_slice(question) { Ok(q) => q, Err(e) => return json!({ "error": [e.to_string(), e.to_string()] }).to_string().into_bytes() };
        match self.call(&q) {
            Ok(Out::Json(v)) => json!({ "ok": v }).to_string().into_bytes(),
            Ok(Out::Bytes(b)) => [vec![0], b].concat(),
            Err((ko, en)) => json!({ "error": [ko, en] }).to_string().into_bytes(),
        }
    }
    /// For the command line and the tests.
    pub fn ask(&mut self, q: Value) -> Result<Value, String> {
        match self.call(&q) { Ok(Out::Json(v)) => Ok(v), Ok(Out::Bytes(b)) => Ok(json!(String::from_utf8_lossy(&b))), Err(e) => Err(e.1) }
    }
    pub fn session(&mut self) -> &mut Session {
        &mut self.tabs[self.at].s
    }
    fn state(&self) -> Value {
        let mut v = self.tabs[self.at].s.state();
        v["tabs"] = self.tabs.iter().map(|t| json!({ "id": t.id, "name": t.s.name, "changed": t.s.changed, "block": t.of.as_ref().map(|o| &o.1) })).collect();
        v["tab"] = json!(self.tabs[self.at].id);
        let d = &self.tabs[self.at].s.doc;
        v["layer"] = json!(d.current);
        v["pen"] = json!(d.pen);
        v["unit"] = json!(d.unit);
        v["frame"] = json!(d.frame);
        v
    }
    fn put(&mut self, doc: Doc, name: &str) {
        let mut s = Session::new(doc, name);
        s.snap = self.tabs[self.at].s.snap.clone();
        s.clip = self.tabs[self.at].s.clip.clone();
        // An empty drawing nobody touched gives way.
        let blank = { let t = &self.tabs[self.at]; t.of.is_none() && !t.s.changed && t.s.doc.entities.is_empty() && t.s.doc.blocks.is_empty() };
        let t = Tab { id: self.next, s, of: None };
        self.next += 1;
        if blank { self.tabs[self.at] = t } else { self.tabs.push(t); self.at = self.tabs.len() - 1 }
    }

    fn call(&mut self, q: &Value) -> R<Out> {
        let what = q["do"].as_str().unwrap_or("");
        let reach = q["reach"].as_f64().unwrap_or(0.0);
        let ok = |v: Value| Ok(Out::Json(v));
        // ───────────── drawings
        match what {
            "table" => return ok(json!({ "tools": table::TOOLS, "lines": LINES.iter().map(|l| json!([l.0, l.1])).collect::<Vec<_>>(), "patterns": hatch::PATTERNS.iter().map(|p| json!([p.0, p.1, p.2])).collect::<Vec<_>>(), "units": UNITS.iter().map(|u| u.0).collect::<Vec<_>>(), "colors": (1..=255).map(dxf::index_color).collect::<Vec<_>>() })),
            // The library of parts: names only; a picture is drawn when it comes in sight.
            "parts" => return ok(parts::all().iter().map(|g| json!({ "id": g.id, "field": g.field, "ko": g.ko, "en": g.en, "sets": g.sets.iter().map(|s| json!({ "ko": s.ko, "en": s.en, "items": s.items.iter().map(|i| json!([i.id, i.ko, i.en])).collect::<Vec<_>>() })).collect::<Vec<_>>() })).collect()),
            "part_thumb" => return Ok(Out::Bytes(thumb(&part(&arg::<String>(q, "id")?)?, or(q, "size", 42.0)).into_bytes())),
            "state" => return ok(self.state()),
            "new" => { let mut d: Doc = if q["like"].is_object() { arg(q, "like")? } else { Doc::default() }; d.tidy(); self.put(d, &or(q, "name", String::new())); return ok(self.state()) }
            "open" => {
                let bytes = match q["data"].as_str() { Some(b) => unbase64(b).ok_or(("파일을 읽을 수 없습니다".to_string(), "The file cannot be read".to_string()))?, None => arg::<String>(q, "text")?.into_bytes() };
                let (d, lost) = open(&bytes)?;
                self.put(d, &or(q, "name", String::new()));
                return ok(json!({ "lost": lost, "state": self.state() }));
            }
            // The views of a model as a new drawing, at their real size.
            "sheet" => {
                let v: Vec<(String, String)> = arg(q, "views")?;
                let (d, places) = crate::convert::sheet(&v.into_iter().map(|(n, t)| (n, t.into_bytes())).collect::<Vec<_>>(), or(q, "first", false)).map_err(|e| (format!("도면을 만들 수 없습니다: {e}"), format!("The drawing cannot be made: {e}")))?;
                self.put(d, &or(q, "name", String::new()));
                self.session().changed = true;
                return ok(json!({ "state": self.state(), "places": places.iter().map(|(n, b)| json!([n, b.min, b.max])).collect::<Vec<_>>() }));
            }
            // The ways to a model that this drawing offers, and the commands of one of them.
            "ways" => { let s = self.session(); return ok(crate::solids::ways(&s.doc, &if or(q, "selected", false) { s.selection.clone() } else { vec![] })) }
            "solids" => {
                let s = self.session();
                let (steps, lost) = crate::solids::make(&s.doc, &if or(q, "selected", false) { s.selection.clone() } else { vec![] }, &or(q, "how", String::new()), or(q, "ko", false)).ok_or(("이 방법으로 만들 모양을 찾지 못했습니다".to_string(), "Nothing was found that this way could be used on".to_string()))?;
                return ok(json!({ "steps": steps.0, "lost": lost }));
            }
            // What a solid can be made of, as DXF in millimetres.
            "outline" => {
                let s = self.session();
                let d = crate::convert::outline(&s.doc, &if or(q, "selected", false) { s.selection.clone() } else { vec![] }).ok_or(("입체로 만들 선이 없습니다. 선, 원, 폴리라인 같은 실선 윤곽이 필요합니다".to_string(), "There are no outlines to make a solid of: solid lines, circles or polylines are needed".to_string()))?;
                return Ok(Out::Bytes(save(&d, "dxf")?));
            }
            "tab" => { let id: u32 = arg(q, "id")?; if let Some(i) = self.tabs.iter().position(|t| t.id == id) { let clip = self.tabs[self.at].s.clip.clone(); self.at = i; self.session().clip = clip } return ok(self.state()) }
            "close" => {
                let id: u32 = or(q, "id", self.tabs[self.at].id);
                if let Some(i) = self.tabs.iter().position(|t| t.id == id) {
                    self.tabs.remove(i);
                    if self.tabs.is_empty() { self.tabs.push(Tab { id: self.next, s: Session::default(), of: None }); self.next += 1 }
                    if self.at > i || self.at >= self.tabs.len() { self.at = self.at.saturating_sub(1) }
                }
                return ok(self.state());
            }
            "save" => {
                let i = q["id"].as_u64().and_then(|id| self.tabs.iter().position(|t| u64::from(t.id) == id)).unwrap_or(self.at);
                return Ok(Out::Bytes(save(&self.tabs[i].s.doc, &or(q, "kind", "mdc".to_string()))?));
            }
            "pattern_thumb" => {
                let sheet = |w: f64, h: f64| ["0,0".to_string(), format!("{w},{h}")].join(";");
                let mut s = Session::default();
                s.script(&format!("rec;{};k;sa;hs;pattern={};scale={};angle={}\n\n", sheet(60.0, 36.0), arg::<String>(q, "pattern")?, or(q, "scale", 1.0), or(q, "angle", 0.0))).map_err(|e| fail(e.1))?;
                return Ok(Out::Bytes(paint::svg(&s.doc, Some(Bounds::of([P(0.0, 0.0), P(60.0, 36.0)])), 1.0, false, None).into_bytes()));
            }
            // The user's own words for tools: [[word, tool], …].
            "own_words" => return crate::table::own_words(&arg::<Vec<(String, String)>>(q, "list")?).map(|()| Out::Json(Value::Null)).map_err(|w| (format!("쓸 수 없거나 두 번 쓴 명령어입니다: {w}"), format!("This word cannot be used, or is used twice: {w}"))),
            "saved" => { if let Some(n) = q["name"].as_str() { self.session().name = n.into() } self.session().changed = false; return ok(self.state()) }
            // A picture of a file that is not open: for the start page and the library.
            "thumb" => { let (d, _) = open(arg::<String>(q, "text")?.as_bytes())?; return Ok(Out::Bytes(thumb(&d, or(q, "size", 130.0)).into_bytes())) }
            "block_edit" => {
                let name: String = arg(q, "name")?;
                let me = &self.tabs[self.at];
                if let Some(i) = self.tabs.iter().position(|t| t.of.as_ref().is_some_and(|o| o.0 == me.id && o.1 == name)) { self.at = i; return ok(self.state()) }
                let Some(b) = me.s.doc.blocks.get(&name) else { return no("없는 블록입니다", "There is no such block") };
                let mut d = me.s.doc.clone();
                d.entities = b.entities.iter().map(|e| Rc::new(e.clone())).collect();
                // Drawn around the reference point, which is the origin here.
                let back = Map::shift(-b.base);
                d.entities.iter_mut().for_each(|e| { let s = e.shape.moved(&back); Rc::make_mut(e).shape = s });
                let of = Some((me.id, name.clone()));
                let mut s = Session::new(d, &name);
                s.snap = me.s.snap.clone();
                self.tabs.push(Tab { id: self.next, s, of });
                self.next += 1;
                self.at = self.tabs.len() - 1;
                return ok(self.state());
            }
            "block_done" => {
                let Some((id, name)) = self.tabs[self.at].of.clone() else { return no("블록을 고치는 중이 아닙니다", "No block is being changed here") };
                let mine = self.tabs[self.at].s.doc.clone();
                let Some(p) = self.tabs.iter().position(|t| t.id == id) else { return no("이 블록의 도면이 닫혔습니다", "The drawing of this block is closed") };
                if mine.entities.iter().any(|e| matches!(&e.shape, Shape::Insert { block, .. } if mine.block_holds(block, &name))) { return no("블록이 자기 자신을 담을 수 없습니다", "A block cannot hold itself") }
                self.tabs[p].s.change(|d| {
                    for l in &mine.layers { if d.layer(&l.name).is_none() { d.layers.push(l.clone()) } }
                    for (n, b) in &mine.blocks { if *n != name { d.blocks.entry(n.clone()).or_insert_with(|| b.clone()); } }
                    d.blocks.insert(name.clone(), Rc::new(Block { base: P(0.0, 0.0), entities: mine.entities.iter().map(|e| Entity { id: 0, ..(**e).clone() }).collect(), hidden: false }));
                });
                self.tabs.remove(self.at);
                self.at = self.tabs.iter().position(|t| t.id == id).unwrap_or(0);
                return ok(self.state());
            }
            _ => {}
        }
        let s = &mut self.tabs[self.at].s;
        let answer: Value = match what {
            // ───────────── pictures
            "paint" => {
                let look = Look { tol: arg(q, "tol")?, draft: or(q, "draft", false), paper: or(q, "paper", false) };
                let b = s.doc.bounds();
                let more = json!({ "bounds": if b.empty() { None } else { Some([b.min, b.max]) }, "point": s.doc.point, "pointSize": s.doc.point_size / s.doc.unit_mm(), "mm": s.doc.unit_mm(), "grid": s.doc.grid, "paper": s.doc.paper, "frame": s.doc.frames.get(&s.doc.frame) });
                return Ok(Out::Bytes(pack(&paint::items(&s.doc, &look), more)));
            }
            "preview" => {
                let v = s.preview(arg(q, "p")?, reach);
                let look = Look { tol: arg(q, "tol")?, draft: false, paper: false };
                let mut items = vec![];
                v.iter().for_each(|e| paint::entity(&s.doc, e, &look, &Map::ONE, None, e.id, false, 0, &mut items));
                return Ok(Out::Bytes(pack(&items, json!({}))));
            }
            // Paths for a machine; what is selected, or everything.
            "machine" => { let some: Vec<u32> = if or(q, "selected", false) { s.selection.clone() } else { vec![] }; return Ok(Out::Bytes(machine::gcode(&s.doc, &some, &or(q, "job", machine::Job::default())).into_bytes())) }
            // Letters of the selected texts as lines of a stroke font.
            "strokes" => {
                let font = strokes::Font::read(&arg::<String>(q, "font")?).ok_or(("획 글꼴 파일이 아닙니다".to_string(), "This is not a file of a stroke font".to_string()))?;
                let ids: Vec<u32> = s.selection.iter().copied().filter(|i| s.doc.get(*i).is_some_and(|e| matches!(e.shape, Shape::Text(_)))).collect();
                if ids.is_empty() { return no("먼저 글을 고르세요", "Select texts first") }
                let missing = s.change(|d| {
                    let mut missing = std::collections::BTreeSet::new();
                    let mut new = vec![];
                    d.entities.retain(|e| match &e.shape {
                        Shape::Text(t) if ids.contains(&e.id) => { let (v, m) = font.write(t); missing.extend(m); new.extend(v.into_iter().map(|shape| Entity { id: 0, layer: e.layer.clone(), pen: e.pen.clone(), shape })); false }
                        _ => true,
                    });
                    for e in new { d.add(e); }
                    missing
                });
                s.selection.clear();
                json!(missing.into_iter().collect::<String>())
            }
            "print" => {
                // One sheet: which part of the drawing it shows is worked out here.
                let area: Option<[P; 2]> = or(q, "area", None);
                let svg = paint::svg(&s.doc, area.map(Bounds::of), or(q, "scale", 1.0), or(q, "mono", false), None);
                return Ok(Out::Bytes(svg.into_bytes()));
            }
            "bounds" => { let b = s.doc.bounds(); if b.empty() { Value::Null } else { json!([b.min, b.max]) } }
            "selection_bounds" => { let mut b = Bounds::default(); s.selection.iter().filter_map(|i| s.doc.get(*i)).for_each(|e| b.join(&e.shape.bounds(&s.doc))); if b.empty() { Value::Null } else { json!([b.min, b.max]) } }
            // Work that was brought back was never saved.
            "touched" => { s.changed = true; Value::Null }
            "shift" => { let m = Map::shift(arg(q, "by")?); let ids = s.selection.clone(); s.change(|d| for e in d.entities.iter_mut().filter(|e| ids.contains(&e.id)) { let n = e.shape.moved(&m); Rc::make_mut(e).shape = n }); Value::Null }
            // ───────────── the tool at work
            "start" => { let r = s.start(&arg::<String>(q, "tool")?); r.map_err(fail)?; Value::Null }
            "aid" => { s.aid(&or(q, "kind", String::new())).map_err(fail)?; Value::Null }
            "again" => { s.again().map_err(fail)?; Value::Null }
            "pick" => { s.pick(arg(q, "p")?, reach).map_err(fail)?; Value::Null }
            "finish" => { s.finish().map_err(fail)?; Value::Null }
            "cancel" => { s.cancel(); Value::Null }
            "stop" => { s.stop(); Value::Null }
            "option" => { s.set_option(&arg::<String>(q, "tool")?, &arg::<String>(q, "k")?, q["v"].clone()); Value::Null }
            "snap" => { let (p, why) = s.snapped(arg(q, "p")?, reach); json!([p, why]) }
            "snaps" => { s.snap = arg(q, "to")?; Value::Null }
            "zero" => { if q["p"].is_array() { s.zero = arg(q, "p")? } if let Some(l) = q["locked"].as_bool() { s.zero_locked = l } Value::Null }
            "type" => json!(s.type_in(&arg::<String>(q, "text")?).map_err(fail)?),
            "script" => json!(s.script(&arg::<String>(q, "text")?).map_err(|(n, e)| (format!("{n}번째 줄: {}", e.0), format!("Line {n}: {}", e.1)))?),
            // What an AI designs, and what it has to know for it.
            "design" => s.design(&arg::<Vec<String>>(q, "lines")?).map_err(|(n, e)| (format!("{n}번째 줄: {}", e.0), format!("Line {n}: {}", e.1)))?,
            "design_words" => json!(crate::design::WORDS),
            "in_numbers" => s.told_in_numbers(or(q, "most", 150)),
            "undo" => json!(s.undo()),
            "redo" => json!(s.redo()),
            // ───────────── selecting
            "at" => json!(s.at(arg(q, "p")?, reach, |s, e| s.doc.visible(e))),
            "toggle" => { s.toggle(arg(q, "id")?); Value::Null }
            "choose" => { let v: Vec<u32> = arg(q, "ids")?; s.selection = v.into_iter().filter(|i| s.doc.get(*i).is_some_and(|e| s.doc.free(e))).collect(); Value::Null }
            "window" => { s.window(arg(q, "a")?, arg(q, "b")?, or(q, "off", false)); Value::Null }
            "crossed" => { s.crossed(arg(q, "a")?, arg(q, "b")?, or(q, "off", false)); Value::Null }
            "select" => { s.select(&arg::<String>(q, "what")?, or(q, "by", None)); Value::Null }
            "select_layer" => { let l: String = arg(q, "name")?; s.selection = s.doc.entities.iter().filter(|e| e.layer == l && s.doc.free(e)).map(|e| e.id).collect(); Value::Null }
            "grips" => s.selection.iter().take(200).filter_map(|id| s.doc.get(*id)).map(|e| json!([e.id, e.shape.grips()])).collect(),
            "grip" => {
                let (id, i, to): (u32, usize, P) = (arg(q, "id")?, arg(q, "i")?, arg(q, "p")?);
                s.change(|d| if let Some(e) = d.entities.iter_mut().find(|e| e.id == id) { let n = e.shape.with_grip(i, to); Rc::make_mut(e).shape = n });
                Value::Null
            }
            "clip" => { if q["cut"].is_boolean() { let b = { let mut b = Bounds::default(); s.selection.iter().filter_map(|i| s.doc.get(*i)).for_each(|e| b.join(&e.shape.bounds(&s.doc))); b }; if b.empty() { return no("먼저 고르세요", "Select something first") } let m = Map::shift(-b.middle()); s.clip = s.selection.iter().filter_map(|i| s.doc.get(*i)).map(|e| Entity { id: 0, shape: e.shape.moved(&m), ..e.clone() }).collect(); if q["cut"] == true { let v = std::mem::take(&mut s.selection); s.change(|d| d.entities.retain(|e| !v.contains(&e.id))) } } json!(s.clip.len()) }
            // ───────────── properties
            "props" => { let v: Vec<&Entity> = s.selection.iter().filter_map(|i| s.doc.get(*i)).collect(); let mut kinds = std::collections::BTreeMap::new(); v.iter().for_each(|e| *kinds.entry(e.shape.name()).or_insert(0) += 1); json!({ "count": v.len(), "entities": v.iter().take(1).map(|e| { let c = e.shape.curves(); let area = matches!(&e.shape, Shape::Poly { closed: true, .. } | Shape::Circle { .. } | Shape::Ellipse { .. }).then(|| c.iter().map(Curve::swept).sum::<f64>().abs()); let l: f64 = c.iter().map(Curve::length).sum(); let mut j = json!(e); if let Shape::Image { .. } = e.shape { j["shape"]["data"] = json!("") } json!({ "entity": j, "length": l, "area": area, "label": if let Shape::Dim(d) = &e.shape { Some(d.label(s.doc.look(d))) } else { None } }) }).collect::<Vec<_>>(), "layers": same(v.iter().map(|e| e.layer.clone())), "color": same(v.iter().map(|e| e.pen.color.clone())), "width": same(v.iter().map(|e| e.pen.width)), "line": same(v.iter().map(|e| e.pen.line.clone())), "kinds": kinds }) }
            "set_pen" => {
                let ids = s.selection.clone();
                let q = q.clone();
                let has = |k: &str| q.get(k).is_some();
                let pen: Pen = or(&q, "pen", Pen::default());
                let layer: Option<String> = or(&q, "layer", None);
                s.change(|d| { let known = layer.as_ref().is_none_or(|l| d.layer(l).is_some()); for e in d.entities.iter_mut().filter(|e| ids.contains(&e.id)) { let e = Rc::make_mut(e); if let (Some(l), true) = (&layer, known) { e.layer.clone_from(l) } if has("pen") { if q["pen"].get("color").is_some() { e.pen.color.clone_from(&pen.color) } if q["pen"].get("width").is_some() { e.pen.width = pen.width } if q["pen"].get("line").is_some() { e.pen.line.clone_from(&pen.line) } } } });
                Value::Null
            }
            // Some fields of one shape; the others stay.
            "set_shape" => {
                let id: u32 = arg(q, "id")?;
                let Some(e) = s.doc.get(id).cloned() else { return no("없는 객체입니다", "There is no such entity") };
                let mut j = json!(e.shape);
                if let (Some(j), Some(n)) = (j.as_object_mut(), q["with"].as_object()) { for (k, v) in n { if k != "kind" { j.insert(k.clone(), v.clone()); } } }
                let new: Shape = serde_json::from_value(j).map_err(|e| (format!("맞지 않는 값입니다: {e}"), format!("This value does not fit: {e}")))?;
                if !new.sound() { return no("이 값으로는 도형이 되지 않습니다", "This value makes no shape") }
                s.change(|d| if let Some(e) = d.entities.iter_mut().find(|e| e.id == id) { Rc::make_mut(e).shape = new });
                Value::Null
            }
            // ───────────── layers and pens
            "layers" => { let d = &s.doc; json!({ "current": d.current, "layers": d.layers.iter().map(|l| { let mut j = json!(l); j["count"] = json!(d.entities.iter().filter(|e| e.layer == l.name).count()); j }).collect::<Vec<_>>() }) }
            "layer_use" => { let n: String = arg(q, "name")?; if s.doc.layer(&n).is_none() { return no("없는 레이어입니다", "There is no such layer") } s.doc.current = n; Value::Null }
            "layer_add" => {
                let mut l: Layer = arg(q, "layer")?;
                l.name = l.name.trim().into();
                if l.name.is_empty() { l.name = (1..).map(|i| format!("layer-{i}")).find(|n| s.doc.layer(n).is_none()).unwrap_or_default() }
                if s.doc.layer(&l.name).is_some() { return no("같은 이름의 레이어가 있습니다", "There is a layer of this name") }
                s.change(|d| { d.current.clone_from(&l.name); d.layers.push(l) });
                Value::Null
            }
            "layer_set" => {
                let (name, l): (String, Layer) = (arg(q, "name")?, arg(q, "layer")?);
                let new = l.name.trim().to_string();
                if new.is_empty() || new != name && (s.doc.layer(&new).is_some() || name == "0") { return no("쓸 수 없는 이름입니다", "This name cannot be used") }
                s.change(|d| {
                    if let Some(o) = d.layers.iter_mut().find(|o| o.name == name) { *o = Layer { name: new.clone(), ..l } }
                    if new != name {
                        for e in &mut d.entities { if e.layer == name { Rc::make_mut(e).layer.clone_from(&new) } }
                        for b in d.blocks.values_mut() { if b.entities.iter().any(|e| e.layer == name) { Rc::make_mut(b).entities.iter_mut().filter(|e| e.layer == name).for_each(|e| e.layer.clone_from(&new)) } }
                        if d.current == name { d.current = new }
                    }
                });
                Value::Null
            }
            "layers_all" => { let (k, v): (String, bool) = (arg(q, "k")?, arg(q, "v")?); s.change(|d| d.layers.iter_mut().for_each(|l| match k.as_str() { "shown" => l.shown = v, "locked" => l.locked = v, "print" => l.print = v, _ => {} })); Value::Null }
            "layer_remove" => {
                let names: Vec<String> = arg(q, "names")?;
                if names.iter().any(|n| n == "0") { return no("레이어 0은 지울 수 없습니다", "Layer 0 cannot be deleted") }
                s.change(|d| { d.layers.retain(|l| !names.contains(&l.name)); if d.layers.is_empty() { d.layers.push(Layer::new("0")) } d.entities.retain(|e| !names.contains(&e.layer)); let first = d.layers[0].name.clone(); for b in d.blocks.values_mut() { if b.entities.iter().any(|e| names.contains(&e.layer)) { Rc::make_mut(b).entities.iter_mut().filter(|e| names.contains(&e.layer)).for_each(|e| e.layer.clone_from(&first)) } } if d.layer(&d.current).is_none() { d.current = first } });
                Value::Null
            }
            "pen" => { s.doc.pen = arg(q, "pen")?; Value::Null }
            // ───────────── blocks
            "blocks" => s.doc.blocks.iter().filter(|b| !b.0.starts_with('*')).map(|(n, b)| json!({ "name": n, "count": b.entities.len(), "hidden": b.hidden, "used": s.doc.entities.iter().filter(|e| matches!(&e.shape, Shape::Insert { block, .. } if block == n)).count() })).collect(),
            "block_thumb" => { let n: String = arg(q, "name")?; let d = alone(&s.doc, &n)?; return Ok(Out::Bytes(thumb(&d, 42.0).into_bytes())) }
            "block_save" => { let d = alone(&s.doc, &arg::<String>(q, "name")?)?; return Ok(Out::Bytes(save(&d, &or(q, "kind", "mdc".to_string()))?)) }
            "block_add" => { let n: String = arg(q, "name")?; if n.trim().is_empty() || s.doc.blocks.contains_key(n.trim()) { return no("쓸 수 없는 이름입니다", "This name cannot be used") } s.change(|d| { d.blocks.insert(n.trim().into(), Rc::new(Block::default())); }); Value::Null }
            "block_hide" => { let (n, v): (Option<String>, bool) = (or(q, "name", None), arg(q, "v")?); s.change(|d| for (k, b) in &mut d.blocks { if n.as_ref().is_none_or(|n| n == k) && b.hidden != v { Rc::make_mut(b).hidden = v } }); Value::Null }
            "block_remove" => { let n: String = arg(q, "name")?; s.change(|d| { d.blocks.remove(&n); d.entities.retain(|e| !matches!(&e.shape, Shape::Insert { block, .. } if *block == n)); for b in d.blocks.values_mut() { if b.entities.iter().any(|e| matches!(&e.shape, Shape::Insert { block, .. } if *block == n)) { Rc::make_mut(b).entities.retain(|e| !matches!(&e.shape, Shape::Insert { block, .. } if *block == n)) } } }); Value::Null }
            "block_rename" => {
                let (n, to): (String, String) = (arg(q, "name")?, arg::<String>(q, "to")?.trim().into());
                if to.is_empty() || s.doc.blocks.contains_key(&to) { return no("쓸 수 없는 이름입니다", "This name cannot be used") }
                s.change(|d| { let Some(b) = d.blocks.remove(&n) else { return }; d.blocks.insert(to.clone(), b); let fix = |e: &mut Entity| if let Shape::Insert { block, .. } = &mut e.shape { if *block == n { block.clone_from(&to) } }; for e in &mut d.entities { if matches!(&e.shape, Shape::Insert { block, .. } if *block == n) { fix(Rc::make_mut(e)) } } for b in d.blocks.values_mut() { if b.entities.iter().any(|e| matches!(&e.shape, Shape::Insert { block, .. } if *block == n)) { Rc::make_mut(b).entities.iter_mut().for_each(fix) } } });
                Value::Null
            }
            // Another drawing as a block of this one: from a file or the library.
            "block_from" => {
                let from = match (q["part"].as_str(), q["data"].as_str()) { (Some(id), _) => part(id)?, (_, Some(b)) => open(&unbase64(b).unwrap_or_default())?.0, _ => open(arg::<String>(q, "text")?.as_bytes())?.0 };
                // Other programs do not take these signs in the name of a block.
                let mut n = arg::<String>(q, "name")?.replace(['<', '>', '/', '\\', '"', ':', ';', '?', '*', '|', '=', ',', '`'], "-");
                if or(q, "fresh", false) { let base = n.clone(); let mut i = 2; while s.doc.blocks.contains_key(&n) { n = format!("{base}-{i}"); i += 1 } }
                if !s.doc.blocks.contains_key(&n) {
                    let k = from.unit_mm() / s.doc.unit_mm();
                    let m = Map::scale(P(0.0, 0.0), k, k);
                    s.change(|d| {
                        for l in &from.layers { if d.layer(&l.name).is_none() { d.layers.push(l.clone()) } }
                        for (n, s) in &from.styles { d.styles.entry(n.clone()).or_insert_with(|| s.clone()); }
                        for (n, b) in &from.blocks { d.blocks.entry(n.clone()).or_insert_with(|| b.clone()); }
                        d.blocks.insert(n.clone(), Rc::new(Block { base: P(0.0, 0.0), entities: from.entities.iter().map(|e| Entity { id: 0, shape: e.shape.moved(&m), ..(**e).clone() }).collect(), hidden: false }));
                    });
                }
                json!(n)
            }
            // ───────────── the drawing as a whole
            "doc" => { let d = &s.doc; json!({ "unit": d.unit, "dims": d.dims, "styles": d.styles, "style": d.style, "frames": d.frames, "frame": d.frame, "paper": d.paper, "grid": d.grid, "point": d.point, "pointSize": d.point_size, "views": d.views, "pieces": d.pieces }) }
            "set_doc" => {
                let q = q.clone();
                let scale = or(&q, "convert", false);
                let new = (or(&q, "unit", s.doc.unit.clone()), or(&q, "dims", s.doc.dims.clone()), or(&q, "paper", s.doc.paper.clone()), or(&q, "grid", s.doc.grid.clone()), or(&q, "point", s.doc.point.clone()), or(&q, "pointSize", s.doc.point_size));
                if !(new.3.x > 0.0 && new.3.y > 0.0 && new.2.scale > 0.0 && new.1.scale > 0.0) { return no("0보다 큰 값이어야 합니다", "The value has to be greater than 0") }
                let mut pieces: Vec<crate::solids::Piece> = if q["pieces"].is_array() { arg(&q, "pieces")? } else { s.doc.pieces.clone() };
                let mut styles: std::collections::BTreeMap<String, DimStyle> = or(&q, "styles", s.doc.styles.clone());
                if styles.values().any(|d| !(d.scale > 0.0)) { return no("0보다 큰 값이어야 합니다", "The value has to be greater than 0") }
                if styles.keys().any(|n| n.trim().is_empty() || n.eq_ignore_ascii_case("standard")) { return no("쓸 수 없는 이름입니다", "This name cannot be used") }
                // Names of styles that were changed: [[old, new], …].
                let renamed: Vec<(String, String)> = or(&q, "renamed", vec![]);
                let style: String = or(&q, "style", s.doc.style.clone());
                s.change(|d| {
                    if q.get("styles").is_some() {
                        let name = |n: &str| { let n = renamed.iter().find(|r| r.0 == n).map_or(n, |r| &r.1); if styles.contains_key(n) { n.to_string() } else { String::new() } };
                        let other = |e: &Entity| matches!(&e.shape, Shape::Dim(d) if name(&d.style) != d.style);
                        let fix = |e: &mut Entity| if let Shape::Dim(d) = &mut e.shape { d.style = name(&d.style) };
                        for e in &mut d.entities { if other(e) { fix(Rc::make_mut(e)) } }
                        for b in d.blocks.values_mut() { if b.entities.iter().any(other) { Rc::make_mut(b).entities.iter_mut().for_each(fix) } }
                    }
                    d.style = if styles.contains_key(&style) { style } else { String::new() };
                    d.styles = std::mem::take(&mut styles);
                    let old = d.unit_mm();
                    (d.unit, d.dims, d.paper, d.grid, d.point, d.point_size) = new;
                    let k = old / d.unit_mm();
                    d.pieces = std::mem::take(&mut pieces);
                    if scale { d.pieces = std::mem::take(&mut d.pieces).into_iter().map(|p| p.scaled(k)).collect() }
                    // The same drawing in the new unit.
                    if scale { d.frames.values_mut().for_each(|f| { f[0] *= k; f[1] *= k }) }
                    if scale && (k - 1.0).abs() > 1e-15 { let m = Map::scale(P(0.0, 0.0), k, k); for e in &mut d.entities { let n = e.shape.moved(&if matches!(e.shape, Shape::Insert { .. }) { Map { o: P(0.0, 0.0), ..m } } else { m }); Rc::make_mut(e).shape = n } }
                });
                Value::Null
            }
            "view" => { let n: String = arg(q, "name")?; if q["at"].is_array() { let v: [f64; 3] = arg(q, "at")?; s.change(|d| { d.views.insert(n, v); }); } else { s.change(|d| { d.views.remove(&n); }); } Value::Null }
            // Coordinates of the user's own: `use` one, or `drop` one.
            "frame" => {
                if let Some(n) = q["drop"].as_str() { s.change(|d| { d.frames.remove(n); if d.frame == n { d.frame.clear() } }); }
                if let Some(n) = q["use"].as_str() { s.use_frame(n).map_err(fail)? }
                json!({ "frames": s.doc.frames, "frame": s.doc.frame })
            }
            // A part of the drawing as a file: what is selected, what is shown, or some layers.
            "save_part" => {
                let what: String = arg(q, "what")?;
                let layers: Vec<String> = or(q, "layers", vec![]);
                let mut d = s.doc.clone();
                let ids: std::collections::BTreeSet<u32> = s.selection.iter().copied().collect();
                match what.as_str() { "selected" => d.entities.retain(|e| ids.contains(&e.id)), "shown" => { let all = s.doc.clone(); d.entities.retain(|e| all.visible(e)) } "layers" => d.entities.retain(|e| layers.contains(&e.layer)), _ => return no("모르는 요청입니다", "unknown part") }
                if d.entities.is_empty() { return no("저장할 것이 없습니다", "There is nothing to save") }
                let used: Vec<String> = d.blocks.keys().filter(|k| d.entities.iter().any(|e| matches!(&e.shape, Shape::Insert { block, .. } if s.doc.block_holds(block, k)))).cloned().collect();
                d.blocks.retain(|k, _| used.contains(k));
                let used: std::collections::BTreeSet<&String> = d.entities.iter().map(|e| &**e).chain(d.blocks.values().flat_map(|b| &b.entities)).map(|e| &e.layer).collect();
                d.layers.retain(|l| used.contains(&l.name));
                d.tidy();
                return Ok(Out::Bytes(save(&d, &or(q, "kind", "mdc".to_string()))?));
            }
            // The places of points as lines of text; with `nodes` also the ends and nodes of everything else.
            "points_out" => {
                let (nodes, some) = (or(q, "nodes", false), or(q, "selected", false));
                let mut out = String::new();
                let mut seen = std::collections::BTreeSet::new();
                for e in s.doc.entities.iter().filter(|e| if some { s.selection.contains(&e.id) } else { s.doc.visible(e) }) {
                    let v = match &e.shape {
                        Shape::Point { p } => vec![*p],
                        _ if !nodes => vec![],
                        Shape::Insert { p, .. } => vec![*p],
                        Shape::Circle { c, .. } => vec![*c],
                        Shape::Poly { nodes, .. } => nodes.iter().map(|n| n.p).collect(),
                        Shape::Spline { points, .. } | Shape::Fit { points, .. } | Shape::Solid { points } | Shape::Leader { points, .. } => points.clone(),
                        Shape::Line { .. } | Shape::Arc { .. } | Shape::Ellipse { .. } => e.shape.curves().iter().flat_map(|c| [c.start(), c.end()]).collect(),
                        _ => vec![],
                    };
                    for p in v { let l = format!("{},{}\n", p.0 + 0.0, p.1 + 0.0); if seen.insert(l.clone()) { out += &l } }
                }
                if out.is_empty() { return no("점이 없습니다", "There are no points in it") }
                json!(out)
            }
            "purge" => {
                let before = (s.doc.blocks.len(), s.doc.layers.len());
                s.change(|d| {
                    loop {
                        let used: Vec<String> = d.entities.iter().map(|e| &**e).chain(d.blocks.values().flat_map(|b| &b.entities)).filter_map(|e| if let Shape::Insert { block, .. } = &e.shape { Some(block.clone()) } else { None }).collect();
                        let n = d.blocks.len();
                        d.blocks.retain(|k, _| used.contains(k));
                        if d.blocks.len() == n { break }
                    }
                    let used: Vec<String> = d.entities.iter().map(|e| &**e).chain(d.blocks.values().flat_map(|b| &b.entities)).map(|e| e.layer.clone()).collect();
                    let now = d.current.clone();
                    d.layers.retain(|l| l.name == "0" || l.name == now || used.contains(&l.name));
                });
                json!([before.0 - s.doc.blocks.len(), before.1 - s.doc.layers.len()])
            }
            // Points from a text file: x y [z] or a number, x, y, z, a word; between commas, tabs or spaces.
            "points" => {
                let (text, make): (String, String) = (arg(q, "text")?, or(q, "as", "points".into()));
                let pts: Vec<P> = text.lines().filter_map(|l| { let f: Vec<&str> = l.split([',', ';', '\t', ' ']).map(str::trim).filter(|f| !f.is_empty()).collect(); let n: Vec<Option<f64>> = f.iter().map(|f| f.parse().ok()).collect(); let from = usize::from(n.len() > 3 || n.first() == Some(&None)); Some(P((*n.get(from)?)?, (*n.get(from + 1)?)?)) }).filter(|p| p.finite()).collect();
                if pts.is_empty() { return no("점이 없습니다", "There are no points in it") }
                let n = pts.len();
                s.change(|d| match make.as_str() { "poly" if n > 1 => { d.draw(poly(pts, false)); } "spline" if n > 1 => { d.draw(Shape::Fit { points: pts, closed: false }); } _ => for p in pts { d.draw(Shape::Point { p }); } });
                json!(n)
            }
            _ => return no("모르는 요청입니다", &format!("unknown request {what}")),
        };
        ok(answer)
    }
}
/// The value all have in common, in a list; an empty list when they differ.
fn same<T: PartialEq + serde::Serialize>(mut it: impl Iterator<Item = T>) -> Value {
    let Some(f) = it.next() else { return json!([]) };
    if it.all(|x| x == f) { json!([f]) } else { json!([]) }
}
/// A block as a drawing of its own.
fn alone(doc: &Doc, name: &str) -> R<Doc> {
    let Some(b) = doc.blocks.get(name) else { return no("없는 블록입니다", "There is no such block") };
    let back = Map::shift(-b.base);
    let mut d = Doc { entities: b.entities.iter().map(|e| Rc::new(Entity { shape: e.shape.moved(&back), ..e.clone() })).collect(), views: Default::default(), ..doc.clone() };
    d.blocks.remove(name);
    let used: Vec<String> = d.blocks.keys().filter(|k| b.entities.iter().any(|e| matches!(&e.shape, Shape::Insert { block, .. } if doc.block_holds(block, k)))).cloned().collect();
    d.blocks.retain(|k, _| used.contains(k));
    d.tidy();
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app() -> App {
        let mut a = App::default();
        a.ask(json!({ "do": "script", "text": "rec;0,0;30,20;k;ci;15,10;5;k" })).unwrap();
        a
    }
    #[test]
    fn base64_is_undone() {
        for t in [&b""[..], b"a", b"ab", b"abc", b"\x00\xff\x10\x80"] { assert_eq!(unbase64(&base64(t)).unwrap(), t) }
    }
    #[test]
    fn layers_are_kept_in_order() {
        let mut a = app();
        let l = json!({ "name": "walls", "color": "#ff0000", "width": 0.5, "line": "dash" });
        a.ask(json!({ "do": "layer_add", "layer": l })).unwrap();
        assert!(a.ask(json!({ "do": "layer_add", "layer": l })).is_err());
        a.ask(json!({ "do": "choose", "ids": [1] })).unwrap();
        a.ask(json!({ "do": "set_pen", "layer": "walls", "pen": { "color": "#00ff00" } })).unwrap();
        a.ask(json!({ "do": "layer_set", "name": "walls", "layer": { "name": "outer", "color": "#ff0000", "width": 0.5, "line": "dash", "locked": true } })).unwrap();
        let s = a.ask(json!({ "do": "state" })).unwrap();
        assert!(s["layer"] == "outer" && s["selection"] == json!([]), "{s}");
        assert!(a.ask(json!({ "do": "layer_remove", "names": ["0"] })).is_err());
        a.ask(json!({ "do": "layer_remove", "names": ["outer"] })).unwrap();
        assert_eq!(a.ask(json!({ "do": "state" })).unwrap()["count"], 1);
        a.ask(json!({ "do": "undo" })).unwrap();
        assert_eq!(a.ask(json!({ "do": "state" })).unwrap()["count"], 2);
    }
    #[test]
    fn a_block_is_changed_in_its_own_tab() {
        let mut a = app();
        a.ask(json!({ "do": "script", "text": "sa;block;name=b;0,0;insert;block=b;100,0;k" })).unwrap();
        a.ask(json!({ "do": "block_edit", "name": "b" })).unwrap();
        a.ask(json!({ "do": "script", "text": "insert;block=b;0,0;k" })).unwrap();
        assert!(a.ask(json!({ "do": "block_done" })).is_err(), "a block within itself");
        a.ask(json!({ "do": "script", "text": "u;li;0,0;0,99;;k" })).unwrap();
        let s = a.ask(json!({ "do": "block_done" })).unwrap();
        assert_eq!(s["tabs"].as_array().unwrap().len(), 1);
        assert_eq!(a.ask(json!({ "do": "bounds" })).unwrap()[1][1], 99.0);
        a.ask(json!({ "do": "block_rename", "name": "b", "to": "c" })).unwrap();
        assert_eq!(a.ask(json!({ "do": "blocks" })).unwrap()[0]["used"], 2);
        let file = a.ask(json!({ "do": "block_save", "name": "c" })).unwrap();
        assert_eq!(a.ask(json!({ "do": "block_from", "name": "c", "fresh": true, "text": file })).unwrap(), "c-2");
        assert_eq!(a.ask(json!({ "do": "purge" })).unwrap()[0], 1);
        a.ask(json!({ "do": "block_remove", "name": "c" })).unwrap();
        assert_eq!(a.ask(json!({ "do": "state" })).unwrap()["count"], 0);
    }
    #[test]
    fn tabs_open_and_close() {
        let mut a = app();
        let f = a.ask(json!({ "do": "save", "kind": "dxf" })).unwrap();
        let s = a.ask(json!({ "do": "open", "name": "x.dxf", "text": f })).unwrap();
        assert_eq!(s["state"]["tabs"].as_array().unwrap().len(), 2);
        assert_eq!(s["state"]["count"], 2);
        a.ask(json!({ "do": "close" })).unwrap();
        a.ask(json!({ "do": "close" })).unwrap();
        assert_eq!(a.ask(json!({ "do": "state" })).unwrap()["count"], 0);
        assert!(a.ask(json!({ "do": "open", "text": "AC1032xxx" })).is_err());
    }
    #[test]
    fn own_words_start_tools() {
        let mut a = app();
        a.ask(json!({ "do": "own_words", "list": [["선분", "line"], ["K", "circle"]] })).unwrap();
        for (word, tool) in [("선분", "line"), ("k", "circle"), ("li", "line")] {
            a.ask(json!({ "do": "type", "text": word })).unwrap();
            assert_eq!(a.ask(json!({ "do": "state" })).unwrap()["run"]["tool"], tool, "{word}");
        }
        for bad in [json!([["a b", "line"]]), json!([["10", "line"]]), json!([["x", "nothing"]]), json!([["x", "line"], ["X", "circle"]])] { assert!(a.ask(json!({ "do": "own_words", "list": bad })).is_err(), "{bad}") }
        a.ask(json!({ "do": "own_words", "list": [] })).unwrap();
        a.ask(json!({ "do": "type", "text": "k" })).unwrap();
        assert!(a.ask(json!({ "do": "state" })).unwrap()["run"].is_null());
    }
    #[test]
    fn units_convert_and_points_arrive() {
        let mut a = app();
        a.ask(json!({ "do": "set_doc", "unit": "cm", "convert": true })).unwrap();
        assert_eq!(a.ask(json!({ "do": "bounds" })).unwrap()[1][0], 3.0);
        assert!(a.ask(json!({ "do": "set_doc", "grid": { "x": 0, "y": 1 } })).is_err());
        assert_eq!(a.ask(json!({ "do": "points", "text": "1,2\n3 4 5\nA1,5,6,0,tree\n\nhello" })).unwrap(), 3);
        a.ask(json!({ "do": "choose", "ids": [2] })).unwrap();
        a.ask(json!({ "do": "set_shape", "id": 2, "with": { "r": 9 } })).unwrap();
        assert!(a.ask(json!({ "do": "set_shape", "id": 2, "with": { "r": -1 } })).is_err());
        assert_eq!(a.ask(json!({ "do": "props" })).unwrap()["entities"][0]["entity"]["shape"]["r"], 9.0);
    }
    #[test]
    fn every_pattern_has_a_picture() {
        let mut a = App::default();
        for p in hatch::PATTERNS { let v = a.ask(json!({ "do": "pattern_thumb", "pattern": p.0 })).unwrap(); assert!(v.as_str().unwrap().matches("<path").count() > 1, "{}", p.0) }
    }
    #[test]
    fn numbers_are_aligned_for_the_page() {
        let mut a = app();
        let b = a.answer(br#"{"do":"paint","tol":0.1}"#);
        assert_eq!(b[0], 0);
        let n = u32::from_le_bytes([b[1], b[2], b[3], b[4]]) as usize;
        assert!((n + 4) % 8 == 0 && (b.len() - 5 - n) % 8 == 0);
    }
}
