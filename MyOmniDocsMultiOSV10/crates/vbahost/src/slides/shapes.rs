//! Shapes on slides: the collections, making and arranging them, tables, charts, animations.

use super::*;
use crate::el::{self, Got};
use crate::textrange::{set_text, text_len};
use slidecore::model::{Anim, Arrow, Borders, Cell, Chart, Conn, CustomGeom, Glue, Line, Series, Table, TextBody};
use slidecore::themes;

const HOLDERS: &[(i64, &str)] = &[(1, "title"), (2, "body"), (3, "title"), (4, "subtitle"), (7, "body"), (13, "slideNumber"), (15, "footer"), (16, "date"), (18, "picture")];
/// Animation effects: the number, kind, effect.
const ANIMS: &[(i64, &str)] = &[(1, "appear"), (10, "fade"), (2, "fly"), (22, "wipe"), (23, "zoom"), (30, "float"), (16, "split"), (26, "bounce"), (7, "fly"), (9, "fade"), (12, "fly"), (31, "zoom"), (34, "float"), (48, "zoom"), (59, "grow"), (61, "spin"), (68, "pulse")];
const CHARTS: &[(i64, &str, bool, bool)] = &[
    (51, "column", false, false), (52, "column", true, false), (53, "column", true, true), (57, "bar", false, false), (58, "bar", true, false), (59, "bar", true, true), (4, "line", false, false), (65, "line", false, false), (63, "line", true, false), (1, "area", false, false), (76, "area", true, false), (77, "area", true, true),
    (5, "pie", false, false), (-4102, "pie", false, false), (69, "pie", false, false), (-4120, "doughnut", false, false), (-4169, "scatter", false, false), (74, "scatter", false, false), (72, "scatter", false, false), (-4151, "radar", false, false), (81, "radar", false, false), (54, "column", false, false), (-4100, "column", false, false), (60, "bar", false, false),
];
const JUMPS: &[(i64, &str)] = &[(1, "#next"), (2, "#prev"), (3, "#first"), (4, "#last"), (6, "#end")];

fn gone() -> RtError {
    RtError::say(-2147188160, "The shape has been deleted.", "도형이 삭제되었습니다.")
}

fn find<'a>(list: &'a [El], id: &str) -> Option<&'a El> {
    list.iter().find_map(|e| if e.id == id { Some(e) } else { find(&e.children, id) })
}
fn find_mut<'a>(list: &'a mut [El], id: &str) -> Option<&'a mut El> {
    list.iter_mut().find_map(|e| if e.id == id { Some(e) } else { find_mut(&mut e.children, id) })
}

/// The name people see for a shape that has none.
fn label(e: &El) -> String {
    if !e.name.is_empty() {
        return e.name.clone();
    }
    let n: String = e.id.chars().filter(|c| c.is_ascii_digit()).collect();
    let kind = match (e.placeholder.as_deref(), e.kind.as_str(), e.shape.as_deref()) {
        (Some("title"), ..) => "Title",
        (Some("subtitle"), ..) => "Subtitle",
        (Some(_), ..) => "Content Placeholder",
        (_, "text", _) => "TextBox",
        (_, "image", _) => "Picture",
        (_, "table", _) => "Table",
        (_, "chart", _) => "Chart",
        (_, "line", _) => "Straight Connector",
        (_, "group", _) => "Group",
        (_, "shape", Some("ellipse")) => "Oval",
        (_, "shape", Some("rect")) => "Rectangle",
        (_, "shape", _) => "AutoShape",
        _ => "Object",
    };
    format!("{kind} {n}")
}

/// Puts an element and what is in it into another box.
fn into_box(e: &mut El, old: (f64, f64, f64, f64)) {
    let new = (e.x, e.y, e.w, e.h);
    if old == new || e.children.is_empty() {
        return;
    }
    let (kx, ky) = (if old.2 > 0.0 { new.2 / old.2 } else { 1.0 }, if old.3 > 0.0 { new.3 / old.3 } else { 1.0 });
    for c in &mut e.children {
        c.walk_mut(&mut |c| (c.x, c.y, c.w, c.h) = (new.0 + (c.x - old.0) * kx, new.1 + (c.y - old.1) * ky, c.w * kx, c.h * ky));
    }
}

fn plain_text(theme: &slidecore::model::Theme, size: f64) -> TextBody {
    TextBody { paragraphs: vec![layouts::plain_para(theme, "", size, false, "left")], ..Default::default() }
}

impl SlideHost {
    pub(super) fn els(&self, o: &Owner) -> Run<&[El]> {
        Ok(match o {
            Owner::Slide(id) => &self.slide(id)?.elements,
            Owner::Master => self.pres.master.as_ref().map_or(&[], |m| &m.elements),
            Owner::Notes(_) => &[],
        })
    }
    fn els_mut(&mut self, o: &Owner) -> Run<&mut Vec<El>> {
        Ok(match o {
            Owner::Slide(id) => &mut self.slide_mut(id)?.elements,
            Owner::Master => &mut self.pres.master.get_or_insert_with(Default::default).elements,
            Owner::Notes(_) => return Err(not_here("NotesPage.Shapes")),
        })
    }
    fn shape(&self, o: &Owner, id: &Id) -> Run<&El> {
        find(self.els(o)?, id).ok_or_else(gone)
    }
    fn shape_mut(&mut self, o: &Owner, id: &Id) -> Run<&mut El> {
        find_mut(self.els_mut(o)?, id).ok_or_else(gone)
    }
    /// The shapes of a page macros count: not the ones its master draws.
    fn list(&self, o: &Owner) -> Run<Vec<Id>> {
        Ok(self.els(o)?.iter().filter(|e| !e.master).map(|e| Rc::from(e.id.as_str())).collect())
    }

    /// Works on what a place holds, as if it were an element of its own.
    fn with<R>(&mut self, w: &Where, f: impl FnOnce(&mut El, &slidecore::model::Theme) -> Run<R>) -> Run<R> {
        let theme = self.pres.theme.clone();
        match w {
            Where::El(o, id) => {
                let e = self.shape_mut(o, id)?;
                let old = (e.x, e.y, e.w, e.h);
                let r = f(e, &theme)?;
                into_box(e, old);
                if let Some(t) = &mut e.table {
                    // A table is as wide as its columns and as high as its rows.
                    for (sum, list) in [(e.w, &mut t.col_widths), (e.h, &mut t.row_heights)] {
                        let now: f64 = list.iter().sum();
                        if now > 0.0 && (now - sum).abs() > 0.01 {
                            list.iter_mut().for_each(|x| *x *= sum / now);
                        }
                    }
                }
                Ok(r)
            }
            Where::Cell(o, id, r, c) => {
                let t = self.table_mut(o, id)?;
                let (h, wd) = (t.row_heights.get(*r).copied().unwrap_or(0.0), t.col_widths.get(*c).copied().unwrap_or(0.0));
                let cell = t.rows.get_mut(*r).and_then(|x| x.get_mut(*c)).ok_or_else(no_item)?;
                let mut e = El { kind: "shape".into(), w: wd, h, text: Some(std::mem::take(&mut cell.text)), fill: cell.fill.take(), ..Default::default() };
                let x = f(&mut e, &theme);
                let cell = self.table_mut(o, id)?.rows.get_mut(*r).and_then(|x| x.get_mut(*c)).ok_or_else(no_item)?;
                cell.text = e.text.unwrap_or_default();
                cell.fill = e.fill;
                x
            }
            Where::Edge(o, id, r, c, side) => {
                let cell = self.table_mut(o, id)?.rows.get_mut(*r).and_then(|x| x.get_mut(*c)).ok_or_else(no_item)?;
                let b = cell.borders.get_or_insert_with(Borders::default);
                let slot = match side { 1 => &mut b.t, 2 => &mut b.l, 3 => &mut b.b, _ => &mut b.r };
                let mut e = El { line: slot.clone(), ..Default::default() };
                let x = f(&mut e, &theme)?;
                let changed = *slot != e.line;
                *slot = e.line.clone();
                if *b == Borders::default() {
                    cell.borders = None;
                }
                // The line belongs to the cell beside it too.
                if changed {
                    let t = self.table_mut(o, id)?;
                    let beside = match side { 1 => r.checked_sub(1).map(|r| (r, *c)), 2 => c.checked_sub(1).map(|c| (*r, c)), 3 => Some((r + 1, *c)), _ => Some((*r, c + 1)) };
                    if let Some(cell) = beside.and_then(|(r, c)| t.rows.get_mut(r).and_then(|x| x.get_mut(c))) {
                        let b = cell.borders.get_or_insert_with(Borders::default);
                        *(match side { 1 => &mut b.b, 2 => &mut b.r, 3 => &mut b.t, _ => &mut b.l }) = e.line;
                    }
                }
                Ok(x)
            }
            Where::Notes(id, _) => {
                let mut b = plain_text(&theme, 12.0);
                set_text(&mut b, 0, 0, &self.slide(id)?.notes.replace('\n', "\r"));
                let mut e = El { kind: "text".into(), w: 540.0, h: 324.0, name: "Notes Placeholder 2".into(), placeholder: Some("body".into()), text: Some(b), ..Default::default() };
                let x = f(&mut e, &theme)?;
                let t = e.text.unwrap_or_default();
                let text = crate::textrange::text_of(&t, 0, text_len(&t)).replace('\r', "\n");
                let s = self.slide_mut(id)?;
                if s.notes != text {
                    s.notes = text;
                }
                Ok(x)
            }
            Where::Back(o) => {
                let was = self.background(o)?;
                let mut e = El { w: self.pres.width, h: self.pres.height, fill: Some(was.clone()), ..Default::default() };
                let x = f(&mut e, &theme)?;
                let now = e.fill.unwrap_or(Fill::None);
                if now != was {
                    match o {
                        Owner::Slide(id) => self.slide_mut(id)?.background = Some(now),
                        _ => self.pres.theme.background = now,
                    }
                }
                Ok(x)
            }
            Where::ChartTitle(o, id) => {
                let mut b = plain_text(&theme, 18.0);
                set_text(&mut b, 0, 0, &self.chart(o, id)?.title);
                let mut e = El { kind: "text".into(), text: Some(b), ..Default::default() };
                let x = f(&mut e, &theme)?;
                let t = e.plain_text();
                self.chart_mut(o, id)?.title = t;
                Ok(x)
            }
        }
    }

    pub(super) fn table_mut(&mut self, o: &Owner, id: &Id) -> Run<&mut Table> {
        self.shape_mut(o, id)?.table.as_mut().ok_or_else(|| RtError::say(-2147188160, "This shape has no table.", "이 도형에는 표가 없습니다."))
    }
    fn table(&self, o: &Owner, id: &Id) -> Run<&Table> {
        self.shape(o, id)?.table.as_ref().ok_or_else(|| RtError::say(-2147188160, "This shape has no table.", "이 도형에는 표가 없습니다."))
    }
    fn chart(&self, o: &Owner, id: &Id) -> Run<&Chart> {
        self.shape(o, id)?.chart.as_ref().ok_or_else(|| RtError::say(-2147188160, "This shape has no chart.", "이 도형에는 차트가 없습니다."))
    }
    fn chart_mut(&mut self, o: &Owner, id: &Id) -> Run<&mut Chart> {
        self.shape_mut(o, id)?.chart.as_mut().ok_or_else(|| RtError::say(-2147188160, "This shape has no chart.", "이 도형에는 차트가 없습니다."))
    }
    /// The table's box after its rows or columns changed.
    fn fit_table(&mut self, o: &Owner, id: &Id) -> Run<()> {
        let e = self.shape_mut(o, id)?;
        if let Some(t) = &e.table {
            e.w = t.col_widths.iter().sum();
            e.h = t.row_heights.iter().sum();
        }
        Ok(())
    }

    fn add(&mut self, o: &Owner, mut e: El) -> Run<Outcome> {
        self.fresh(&mut e);
        if e.name.is_empty() {
            e.name = label(&e);
        }
        let id: Id = Rc::from(e.id.as_str());
        self.els_mut(o)?.push(e);
        self.shape_node(o, &id)
    }
    fn shape_node(&self, o: &Owner, id: &Id) -> Run<Outcome> {
        give(Node::At(Where::El(o.clone(), id.clone()), Part::Shape))
    }

    /// Copies of shapes put on a page.
    pub(super) fn paste(&mut self, o: &Owner) -> Run<Outcome> {
        let Some(Clip::Els(list)) = self.clip.clone() else {
            return Err(RtError::say(-2147188160, "No shape was copied.", "복사한 도형이 없습니다."));
        };
        let mut ids = Vec::new();
        for mut e in list {
            self.fresh(&mut e);
            ids.push(Rc::from(e.id.as_str()));
            self.els_mut(o)?.push(e);
        }
        give(Node::ShapeSet(o.clone(), ids))
    }

    fn find_shape(&mut self, o: &Owner, ids: &[Id], v: Value) -> Run<Id> {
        let v = self.plain(v)?;
        match which(&v)? {
            Which::At(i) => ids.get(i).cloned().ok_or_else(no_item),
            Which::Name(n) => {
                for id in ids {
                    if label(self.shape(o, id)?).to_lowercase() == n {
                        return Ok(id.clone());
                    }
                }
                Err(RtError::say(-2147188160, &format!("No shape is called {n}."), &format!("{n} 도형이 없습니다.")))
            }
        }
    }

    /// left, top, width, height from argument `i` on.
    fn place(a: &Args, i: usize) -> Run<[Option<f64>; 4]> {
        Ok([a.num(i, "left")?, a.num(i + 1, "top")?, a.num(i + 2, "width")?, a.num(i + 3, "height")?])
    }
    /// The picture the person picked for AddPicture.
    pub(super) fn picture_chosen(&mut self, o: Owner, place: [Option<f64>; 4], answer: &Json) -> Run<Outcome> {
        let Some(src) = answer["src"].as_str() else { return Err(RtError::say(53, "No picture was chosen.", "그림을 선택하지 않았습니다.")) };
        let (w, h) = (answer["width"].as_f64().unwrap_or(0.0) * 0.75, answer["height"].as_f64().unwrap_or(0.0) * 0.75);
        let (w, h) = if w > 0.0 && h > 0.0 { (w, h) } else { (240.0, 180.0) };
        let (pw, ph) = match (place[2].filter(|x| *x >= 0.0), place[3].filter(|x| *x >= 0.0)) {
            (Some(x), Some(y)) => (x, y),
            (Some(x), None) => (x, x * h / w),
            (None, Some(y)) => (y * w / h, y),
            _ => (w, h),
        };
        let mut e = El::new("image", place[0].unwrap_or(0.0), place[1].unwrap_or(0.0), pw, ph);
        e.src = Some(src.into());
        self.add(&o, e)
    }

    fn shapes_call(&mut self, o: &Owner, name: &str, a: Args) -> Run<Outcome> {
        if let Owner::Notes(id) = o {
            return match name {
                "count" => long(2),
                "item" | "" => {
                    let i = item_at(&self.plain(a.need(0, "index")?)?, 2)? as u8 + 1;
                    give(Node::At(Where::Notes(id.clone(), i), Part::Shape))
                }
                "placeholders" => self.maybe_item(Node::Holders(o.clone()), a),
                "hastitle" => tri(false),
                _ => Err(not_here(&format!("NotesPage.Shapes.{name}"))),
            };
        }
        let ids = self.list(o)?;
        let theme = self.pres.theme.clone();
        match name {
            "count" => long(ids.len() as i64),
            "item" | "" => {
                let id = self.find_shape(o, &ids, a.need(0, "index")?)?;
                self.shape_node(o, &id)
            }
            "range" => {
                let some = match a.get(0, "index") {
                    None => ids,
                    Some(Value::Array(l)) => l.data.iter().map(|v| self.find_shape(o, &ids, v.clone())).collect::<Run<_>>()?,
                    Some(v) => vec![self.find_shape(o, &ids, v)?],
                };
                give(Node::ShapeSet(o.clone(), some))
            }
            "title" => {
                let id = self.els(o)?.iter().find(|e| e.placeholder.as_deref() == Some("title")).map(|e| Rc::from(e.id.as_str())).ok_or_else(|| RtError::say(-2147188160, "The slide has no title.", "슬라이드에 제목이 없습니다."))?;
                self.shape_node(o, &id)
            }
            "hastitle" => tri(self.els(o)?.iter().any(|e| e.placeholder.as_deref() == Some("title"))),
            "placeholders" => self.maybe_item(Node::Holders(o.clone()), a),
            "parent" => match o {
                Owner::Slide(id) => give(Node::Slide(id.clone())),
                _ => give(Node::Master),
            },
            "selectall" => {
                self.picked = ids;
                nothing()
            }
            "paste" | "pastespecial" => self.paste(o),
            "addtitle" | "addplaceholder" => {
                let kind = if name == "addtitle" { "title" } else {
                    let n = a.need(0, "type")?.to_i32()? as i64;
                    HOLDERS.iter().find(|h| h.0 == n).ok_or_else(|| RtError::new(5))?.1
                };
                if let (Owner::Slide(id), "slideNumber" | "footer" | "date") = (o, kind) {
                    self.footer(id, kind, None, true)?;
                    let id = self.els(o)?.iter().find(|e| e.placeholder.as_deref() == Some(kind)).map(|e| Rc::from(e.id.as_str())).ok_or_else(gone)?;
                    return self.shape_node(o, &id);
                }
                if kind == "title" && self.els(o)?.iter().any(|e| e.placeholder.as_deref() == Some("title")) {
                    return Err(RtError::say(-2147188160, "The slide has a title already.", "슬라이드에 제목이 이미 있습니다."));
                }
                let layout = match kind { "subtitle" => "title", "picture" => "pictureCaption", _ => "titleContent" };
                let mut e = layouts::placeholders(layout, self.pres.width, self.pres.height, &theme, &self.lang, false).into_iter().find(|e| e.placeholder.as_deref() == Some(kind)).ok_or_else(|| RtError::new(5))?;
                let [x, y, w, h] = Self::place(&a, 1)?;
                (e.x, e.y, e.w, e.h) = (x.unwrap_or(e.x), y.unwrap_or(e.y), w.unwrap_or(e.w), h.unwrap_or(e.h));
                self.add(o, e)
            }
            "addtextbox" | "addlabel" => {
                let [x, y, w, h] = Self::place(&a, 1)?;
                let mut e = El::new("text", x.unwrap_or(0.0), y.unwrap_or(0.0), w.unwrap_or(72.0), h.unwrap_or(28.0));
                let mut t = plain_text(&theme, 18.0);
                t.vertical = a.int(0, "orientation")?.unwrap_or(1) != 1;
                t.autofit = "resize".into();
                e.shape = Some("rect".into());
                e.text = Some(t);
                self.add(o, e)
            }
            "addshape" => {
                let shape = el::shape_name(a.need(0, "type")?.to_i32()? as i64)?;
                let [x, y, w, h] = Self::place(&a, 1)?;
                let mut e = El::new("shape", x.unwrap_or(0.0), y.unwrap_or(0.0), w.unwrap_or(72.0), h.unwrap_or(72.0));
                e.shape = Some(shape.into());
                e.fill = Some(Fill::scheme(&theme.colors.accent1, "accent1"));
                let edge = themes::resolve(&theme, "accent1 lumMod 50000").map_or_else(|| "#000000".into(), |c| c.0);
                e.line = Some(Line { scheme: Some("accent1 lumMod 50000".into()), ..Line::new(&edge, 1.0) });
                let mut p = layouts::plain_para(&theme, "", 18.0, false, "center");
                p.runs[0].color = theme.colors.lt1.clone();
                p.runs[0].color_scheme = Some("lt1".into());
                e.text = Some(TextBody { v_align: "middle".into(), paragraphs: vec![p], ..Default::default() });
                self.add(o, e)
            }
            "addline" | "addconnector" => {
                let k = usize::from(name == "addconnector");
                let n = |i: usize, t: &str| a.need(i + k, t).and_then(|v| v.to_f64());
                let (x1, y1, x2, y2) = (n(0, "beginx")?, n(1, "beginy")?, n(2, "endx")?, n(3, "endy")?);
                // (A connector's last two numbers are where it ends, too.)
                let mut e = El::new("line", x1.min(x2), y1.min(y2), (x2 - x1).abs(), (y2 - y1).abs());
                (e.flip_h, e.flip_v) = (x2 < x1, y2 < y1);
                e.shape = Some(match if k == 1 { a.int(0, "type")?.unwrap_or(1) } else { 1 } { 2 => "bentConnector3", 3 => "curvedConnector3", _ => "line" }.into());
                e.line = Some(Line { scheme: Some("accent1".into()), ..Line::new(&theme.colors.accent1, 1.0) });
                e.arrow = Some(Arrow::default());
                self.add(o, e)
            }
            "addpolyline" => {
                let Some(Value::Array(l)) = a.get(0, "safearrayofpoints") else { return Err(RtError::new(13)) };
                let (rows, cols) = l.shape();
                if cols < 2 || rows < 2 {
                    return Err(RtError::new(5));
                }
                let pts = (0..rows).map(|r| Ok((l.at(r, 0).ok_or_else(no_item)?.to_f64()?, l.at(r, 1).ok_or_else(no_item)?.to_f64()?))).collect::<Run<Vec<(f64, f64)>>>()?;
                let low = |f: fn(&(f64, f64)) -> f64| pts.iter().map(f).fold(f64::MAX, f64::min);
                let high = |f: fn(&(f64, f64)) -> f64| pts.iter().map(f).fold(f64::MIN, f64::max);
                let (x, y) = (low(|p| p.0), low(|p| p.1));
                let (w, h) = ((high(|p| p.0) - x).max(1.0), (high(|p| p.1) - y).max(1.0));
                let mut path = String::new();
                for (i, p) in pts.iter().enumerate() {
                    path.push_str(&format!("{} {:.2} {:.2} ", if i == 0 { 'M' } else { 'L' }, p.0 - x, p.1 - y));
                }
                let closed = pts.first() == pts.last();
                if closed {
                    path.push('Z');
                }
                let mut e = El::new("shape", x, y, w, h);
                e.custom = Some(CustomGeom { w, h, path: path.trim().into() });
                e.fill = Some(if closed { Fill::scheme(&theme.colors.accent1, "accent1") } else { Fill::None });
                e.line = Some(Line { scheme: Some("accent1".into()), ..Line::new(&theme.colors.accent1, 1.0) });
                self.add(o, e)
            }
            "addtable" => {
                let (r, c) = (a.need(0, "numrows")?.to_i32()?, a.need(1, "numcolumns")?.to_i32()?);
                if !(1..=75).contains(&r) || !(1..=75).contains(&c) {
                    return Err(RtError::new(5));
                }
                let [x, y, w, h] = Self::place(&a, 2)?;
                let w = w.unwrap_or(self.pres.width * 0.8);
                let h = h.unwrap_or(30.0 * r as f64);
                let mut e = El::new("table", x.unwrap_or((self.pres.width - w) / 2.0), y.unwrap_or((self.pres.height - h) / 2.0), w, h);
                let cell = |head: bool| {
                    let mut p = layouts::plain_para(&theme, "", 18.0, false, "left");
                    p.runs[0].color = if head { theme.colors.lt1.clone() } else { theme.colors.dk1.clone() };
                    p.runs[0].color_scheme = Some(if head { "lt1" } else { "dk1" }.into());
                    p.runs[0].bold = head;
                    let mut cell = Cell::default();
                    cell.text.paragraphs = vec![p];
                    cell
                };
                e.table = Some(Table { rows: (0..r).map(|i| vec![cell(i == 0); c as usize]).collect(), col_widths: vec![w / c as f64; c as usize], row_heights: vec![h / r as f64; r as usize], ..Default::default() });
                self.add(o, e)
            }
            "addchart" | "addchart2" => {
                let k = usize::from(name == "addchart2");
                let n = a.int(k, "type")?.unwrap_or(51);
                let n = if n < 0 && !CHARTS.iter().any(|c| c.0 == n) { 51 } else { n };
                let (_, kind, stacked, percent) = *CHARTS.iter().find(|c| c.0 == n).ok_or_else(|| not_here("Shapes.AddChart"))?;
                let [x, y, w, h] = Self::place(&a, k + 1)?;
                let mut e = El::new("chart", x.unwrap_or(self.pres.width * 0.15), y.unwrap_or(self.pres.height * 0.2), w.unwrap_or(self.pres.width * 0.7), h.unwrap_or(self.pres.height * 0.6));
                let ko = vba::run::korean();
                let cats = (1..=4).map(|i| if ko { format!("항목 {i}") } else { format!("Category {i}") }).collect();
                let values = [[4.3, 2.5, 3.5, 4.5], [2.4, 4.4, 1.8, 2.8], [2.0, 2.0, 3.0, 5.0]];
                let one = matches!(kind, "pie" | "doughnut");
                let series = values.iter().enumerate().take(if one { 1 } else { 3 }).map(|(i, v)| Series { name: if ko { format!("계열 {}", i + 1) } else { format!("Series {}", i + 1) }, values: v.to_vec(), ..Default::default() }).collect();
                e.chart = Some(Chart { kind: kind.into(), stacked, percent, categories: cats, series, ..Default::default() });
                self.add(o, e)
            }
            "addpicture" | "addpicture2" => {
                let file = self.plain(a.need(0, "filename")?)?.to_text()?.to_string();
                let place = Self::place(&a, 3)?;
                // Files are not read by name: the person picks the picture.
                self.ask(json!({ "kind": "picture", "name": file }), Pending::Picture(o.clone(), place))
            }
            "addmediaobject" | "addmediaobject2" | "addoleobject" | "addtexteffect" | "addsmartart" | "buildfreeform" | "addcallout" | "addcurve" | "add3dmodel" | "addinkshapefromxml" => Err(not_here(&format!("Shapes.{name}"))),
            _ => Err(RtError::no_member("Shapes", name)),
        }
    }

    /// What works on several shapes at once.
    fn set_call(&mut self, o: &Owner, ids: &[Id], name: &str, a: Args) -> Run<Outcome> {
        match name {
            "count" => long(ids.len() as i64),
            "item" | "" if !a.is_empty() || name == "item" => {
                let id = self.find_shape(o, ids, a.need(0, "index")?)?;
                self.shape_node(o, &id)
            }
            "delete" => {
                for id in ids {
                    self.shape(o, id)?;
                }
                let list = self.els_mut(o)?;
                fn remove(list: &mut Vec<El>, ids: &[Id]) {
                    list.retain(|e| !ids.iter().any(|i| **i == *e.id));
                    list.iter_mut().for_each(|e| remove(&mut e.children, ids));
                    list.retain(|e| e.kind != "group" || !e.children.is_empty());
                }
                remove(list, ids);
                self.picked.retain(|p| !ids.contains(p));
                nothing()
            }
            "copy" | "cut" => {
                let l = ids.iter().map(|id| self.shape(o, id).cloned()).collect::<Run<Vec<_>>>()?;
                self.clip = Some(Clip::Els(l));
                if name == "cut" { self.set_call(o, ids, "delete", a) } else { nothing() }
            }
            "duplicate" => {
                let mut new = Vec::new();
                for id in ids {
                    let mut e = self.shape(o, id)?.clone();
                    let old = (e.x, e.y, e.w, e.h);
                    (e.x, e.y) = (e.x + 12.0, e.y + 12.0);
                    into_box(&mut e, old);
                    e.name.clear();
                    self.fresh(&mut e);
                    e.name = label(&e);
                    new.push(Rc::from(e.id.as_str()));
                    self.els_mut(o)?.push(e);
                }
                self.maybe_item(Node::ShapeSet(o.clone(), new), a)
            }
            "select" => {
                if let Owner::Slide(s) = o {
                    let i = self.index(s)?;
                    if i != self.at || a.flag(0, "replace")?.unwrap_or(true) {
                        self.picked.clear();
                    }
                    self.at = i;
                }
                for id in ids {
                    if !self.picked.contains(id) {
                        self.picked.push(id.clone());
                    }
                }
                self.in_text = None;
                self.slides_picked = false;
                nothing()
            }
            "group" => {
                if ids.len() < 2 {
                    return Err(RtError::say(-2147188160, "A group needs two shapes or more.", "그룹에는 도형이 둘 이상 필요합니다."));
                }
                let list = self.els_mut(o)?;
                let at = list.iter().rposition(|e| ids.iter().any(|i| **i == *e.id)).ok_or_else(gone)?;
                let (mut inside, mut rest, mut before) = (Vec::new(), Vec::new(), 0);
                for (i, e) in std::mem::take(list).into_iter().enumerate() {
                    if ids.iter().any(|x| **x == *e.id) {
                        inside.push(e);
                    } else {
                        before += usize::from(i < at);
                        rest.push(e);
                    }
                }
                let x = inside.iter().map(|e| e.x).fold(f64::MAX, f64::min);
                let y = inside.iter().map(|e| e.y).fold(f64::MAX, f64::min);
                let w = inside.iter().map(|e| e.x + e.w).fold(f64::MIN, f64::max) - x;
                let h = inside.iter().map(|e| e.y + e.h).fold(f64::MIN, f64::max) - y;
                *list = rest;
                let mut g = El::new("group", x, y, w, h);
                let keep: Vec<El> = inside;
                self.fresh(&mut g);
                g.children = keep;
                g.name = label(&g);
                let id: Id = Rc::from(g.id.as_str());
                self.els_mut(o)?.insert(before, g);
                self.shape_node(o, &id)
            }
            "align" | "distribute" => {
                let how = a.need(0, if name == "align" { "aligncmd" } else { "distributecmd" })?.to_i32()?;
                let slide = a.need(1, "relativeto")?.to_bool()?;
                let boxes = ids.iter().map(|id| self.shape(o, id).map(|e| (e.x, e.y, e.w, e.h))).collect::<Run<Vec<_>>>()?;
                let area = if slide { (0.0, 0.0, self.pres.width, self.pres.height) } else {
                    let x = boxes.iter().map(|b| b.0).fold(f64::MAX, f64::min);
                    let y = boxes.iter().map(|b| b.1).fold(f64::MAX, f64::min);
                    (x, y, boxes.iter().map(|b| b.0 + b.2).fold(f64::MIN, f64::max) - x, boxes.iter().map(|b| b.1 + b.3).fold(f64::MIN, f64::max) - y)
                };
                let mut to: Vec<(f64, f64)> = boxes.iter().map(|b| (b.0, b.1)).collect();
                if name == "align" {
                    for (t, b) in to.iter_mut().zip(&boxes) {
                        match how {
                            0 => t.0 = area.0,
                            1 => t.0 = area.0 + (area.2 - b.2) / 2.0,
                            2 => t.0 = area.0 + area.2 - b.2,
                            3 => t.1 = area.1,
                            4 => t.1 = area.1 + (area.3 - b.3) / 2.0,
                            _ => t.1 = area.1 + area.3 - b.3,
                        }
                    }
                } else if boxes.len() > 1 {
                    let flat = how == 0;
                    let size = |b: &(f64, f64, f64, f64)| if flat { b.2 } else { b.3 };
                    let from = |b: &(f64, f64, f64, f64)| if flat { b.0 } else { b.1 };
                    let mut order: Vec<usize> = (0..boxes.len()).collect();
                    order.sort_by(|x, y| from(&boxes[*x]).total_cmp(&from(&boxes[*y])));
                    let free = (if flat { area.2 } else { area.3 }) - boxes.iter().map(size).sum::<f64>();
                    let gap = free / if slide { (boxes.len() + 1) as f64 } else { (boxes.len() - 1) as f64 };
                    let mut at = if flat { area.0 } else { area.1 } + if slide { gap } else { 0.0 };
                    for i in order {
                        if flat { to[i].0 = at } else { to[i].1 = at }
                        at += size(&boxes[i]) + gap;
                    }
                }
                for (id, t) in ids.iter().zip(to) {
                    let e = self.shape_mut(o, id)?;
                    let old = (e.x, e.y, e.w, e.h);
                    (e.x, e.y) = t;
                    into_box(e, old);
                }
                nothing()
            }
            _ => {
                let Some(first) = ids.first() else { return Err(no_item()) };
                let first = Node::At(Where::El(o.clone(), first.clone()), Part::Shape);
                // The parts of a range are those of its first shape; methods go to all of them.
                if matches!(name, "zorder" | "flip" | "incrementleft" | "incrementtop" | "incrementrotation" | "scalewidth" | "scaleheight" | "apply") {
                    for id in ids {
                        self.shape_call(&Node::At(Where::El(o.clone(), id.clone()), Part::Shape), name, a.clone())?;
                    }
                    return nothing();
                }
                self.shape_call(&first, name, a)
            }
        }
    }

    pub(super) fn shape_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Shapes(o) => self.shapes_call(o, name, a),
            Node::Holders(o) => {
                if let Owner::Notes(id) = o {
                    return match name {
                        "count" => long(2),
                        _ => {
                            let i = item_at(&self.plain(a.need(0, "index")?)?, 2)? as u8 + 1;
                            give(Node::At(Where::Notes(id.clone(), i), Part::Shape))
                        }
                    };
                }
                let ids: Vec<Id> = self.els(o)?.iter().filter(|e| e.placeholder.is_some() && !e.master).map(|e| Rc::from(e.id.as_str())).collect();
                match name {
                    "count" => long(ids.len() as i64),
                    "item" | "" => {
                        let id = self.find_shape(o, &ids, a.need(0, "index")?)?;
                        self.shape_node(o, &id)
                    }
                    _ => Err(RtError::no_member("Placeholders", name)),
                }
            }
            Node::ShapeSet(o, ids) => self.set_call(o, ids, name, a),
            Node::Group(o, id) => {
                let ids: Vec<Id> = self.shape(o, id)?.children.iter().map(|e| Rc::from(e.id.as_str())).collect();
                self.set_call(o, &ids, if name.is_empty() { "item" } else { name }, a)
            }
            Node::At(w, part) => self.at_call(w, part, name, a),
            Node::Holder(o, id) => match name {
                "type" | "" => {
                    let k = self.shape(o, id)?.placeholder.clone().unwrap_or_default();
                    long(HOLDERS.iter().find(|h| h.1 == k).map_or(2, |h| h.0))
                }
                "name" => text(&label(self.shape(o, id)?)),
                "containedtype" => long(1),
                _ => Err(RtError::no_member("PlaceholderFormat", name)),
            },
            Node::Connector(o, id) => self.connector_call(o, id, name, a),
            Node::Actions(w) => match name {
                "item" | "" => {
                    let i = a.need(0, "index")?.to_i32()?;
                    if i != 1 {
                        return Err(not_here("ActionSettings(ppMouseOver)"));
                    }
                    give(Node::At(w.clone(), Part::Link(usize::MAX, usize::MAX)))
                }
                "count" => long(1),
                _ => Err(RtError::no_member("ActionSettings", name)),
            },
            Node::Animation(o, id) => {
                let e = self.shape(o, id)?;
                let first = e.anim.iter().find(|x| x.kind == "entrance");
                match name {
                    "animate" => tri(first.is_some()),
                    "animationorder" => long(first.map_or(0, |x| x.order as i64 + 1)),
                    "entryeffect" => long(first.map_or(0, |x| match x.effect.as_str() { "appear" => 3844, "fly" => 3329, "wipe" => 2817, "zoom" => 3345, "split" => 3587, _ => 1793 })),
                    "advancemode" => long(if first.is_some_and(|x| x.trigger != "click") { 2 } else { 1 }),
                    "advancetime" => done(Value::Single(first.map_or(0.0, |x| x.delay) as f32)),
                    _ => Err(RtError::no_member("AnimationSettings", name)),
                }
            }
            Node::Timeline(id) => match name {
                "mainsequence" => self.maybe_item(Node::Effects(id.clone()), a),
                "interactivesequences" => Err(not_here("TimeLine.InteractiveSequences")),
                _ => Err(RtError::no_member("TimeLine", name)),
            },
            Node::Effects(id) => {
                let all = self.effects(id)?;
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => {
                        let (e, i) = all[item_at(&self.plain(a.need(0, "index")?)?, all.len())?].clone();
                        give(Node::Effect(id.clone(), e, i))
                    }
                    "addeffect" => {
                        let (o, el) = one_shape(a.get(0, "shape"))?;
                        if o != Owner::Slide(id.clone()) {
                            return Err(RtError::new(5));
                        }
                        let n = a.need(1, "effectid")?.to_i32()? as i64;
                        // An entrance the app does not draw fades in.
                        let effect = ANIMS.iter().find(|x| x.0 == n).map(|x| x.1).or((1..54).contains(&n).then_some("fade")).ok_or_else(|| not_here("AddEffect"))?;
                        let trigger = match a.int(3, "trigger")?.unwrap_or(1) { 2 => "with", 3 => "after", _ => "click" };
                        let e = self.shape_mut(&Owner::Slide(id.clone()), &el)?;
                        e.anim.push(Anim { kind: if matches!(effect, "grow" | "spin" | "pulse") { "emphasis" } else { "entrance" }.into(), effect: effect.into(), trigger: trigger.into(), dir: if matches!(effect, "fly" | "wipe") { "d" } else { "" }.into(), duration: if effect == "appear" { 0.0 } else { 0.5 }, order: all.len() as u32, ..Default::default() });
                        let i = e.anim.len() - 1;
                        give(Node::Effect(id.clone(), el, i))
                    }
                    _ => Err(RtError::no_member("Sequence", name)),
                }
            }
            Node::Effect(id, el, i) => {
                let o = Owner::Slide(id.clone());
                let x = self.shape(&o, el)?.anim.get(*i).cloned().ok_or_else(no_item)?;
                match name {
                    "shape" => self.shape_node(&o, el),
                    "timing" => give(Node::Timing(id.clone(), el.clone(), *i)),
                    "effecttype" => long(ANIMS.iter().find(|k| k.1 == x.effect).map_or(0, |k| k.0)),
                    "exit" => tri(x.kind == "exit"),
                    "index" => long(self.effects(id)?.iter().position(|(e, k)| e == el && k == i).map_or(0, |k| k as i64 + 1)),
                    "displayname" => text(&label(self.shape(&o, el)?)),
                    "delete" => {
                        self.shape_mut(&o, el)?.anim.remove(*i);
                        // The others close up.
                        for (n, (e, k)) in self.effects(id)?.into_iter().enumerate() {
                            self.shape_mut(&o, &e)?.anim[k].order = n as u32;
                        }
                        nothing()
                    }
                    "moveto" => {
                        let mut all = self.effects(id)?;
                        let to = item_at(&a.need(0, "topos")?, all.len())?;
                        let from = all.iter().position(|(e, k)| e == el && k == i).ok_or_else(no_item)?;
                        let one = all.remove(from);
                        all.insert(to, one);
                        for (n, (e, k)) in all.into_iter().enumerate() {
                            self.shape_mut(&o, &e)?.anim[k].order = n as u32;
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("Effect", name)),
                }
            }
            Node::Timing(id, el, i) => {
                let x = self.shape(&Owner::Slide(id.clone()), el)?.anim.get(*i).cloned().ok_or_else(no_item)?;
                match name {
                    "duration" => done(Value::Single(x.duration as f32)),
                    "triggertype" => long(match x.trigger.as_str() { "with" => 2, "after" => 3, _ => 1 }),
                    "triggerdelaytime" => done(Value::Single(x.delay as f32)),
                    _ => Err(RtError::no_member("Timing", name)),
                }
            }
            Node::Table(..) | Node::Rows(..) | Node::Row(..) | Node::Cols(..) | Node::Col(..) | Node::Cells(..) | Node::Cell(..) | Node::CellBorders(..) => self.table_call(n, name, a),
            Node::Chart(..) | Node::Series(..) | Node::SeriesItem(..) | Node::Legend(..) => self.chart_call(n, name, a),
            _ => Err(RtError::new(438)),
        }
    }

    /// The animations of a slide in their order: shape and which of its own.
    fn effects(&self, id: &Id) -> Run<Vec<(Id, usize)>> {
        let mut all: Vec<(u32, Id, usize)> = Vec::new();
        for e in &self.slide(id)?.elements {
            all.extend(e.anim.iter().enumerate().map(|(i, x)| (x.order, Rc::from(e.id.as_str()), i)));
        }
        all.sort_by_key(|x| x.0);
        Ok(all.into_iter().map(|(_, e, i)| (e, i)).collect())
    }

    fn at_call(&mut self, w: &Where, part: &Part, name: &str, a: Args) -> Run<Outcome> {
        if let (Where::ChartTitle(..), Part::Shape) = (w, part) {
            return match name {
                "text" | "caption" | "" => {
                    let t = self.with(w, |e, _| Ok(e.plain_text()))?;
                    text(&t)
                }
                "characters" | "textframe" | "textframe2" => give(Node::At(w.clone(), Part::Frame)),
                "format" => give(Node::At(w.clone(), Part::Shape)),
                "font" => give(Node::At(w.clone(), Part::Font(0, usize::MAX))),
                _ => Err(RtError::no_member("ChartTitle", name)),
            };
        }
        if *part == Part::Shape {
            if let Some(r) = self.own_call(w, name, &a)? {
                return Ok(r);
            }
        }
        // A jump inside the show reads as its place in the presentation.
        if let Part::Link(x, y) = part {
            let link = self.with(w, |e, _| Ok(match el::call(e, &Part::Link(*x, *y), "address", &Args::default())? { Got::Value(v) => v.to_text()?.to_string(), _ => String::new() }))?;
            match name {
                "action" => return long(if link.is_empty() { 0 } else { JUMPS.iter().find(|j| j.1 == link).map_or(if link.starts_with("#macro=") { 8 } else { 7 }, |j| j.0) }),
                "run" => return text(link.strip_prefix("#macro=").unwrap_or("")),
                "address" if link.starts_with('#') => return text(""),
                "subaddress" => {
                    return text(&match link.strip_prefix("#slide=").and_then(|s| self.pres.slides.iter().position(|x| x.id == s)) {
                        Some(i) => format!("{},{},{}", self.number_of(&self.pres.slides[i].id), i + 1, self.slide_name(&self.pres.slides[i])),
                        None => String::new(),
                    })
                }
                "texttodisplay" => return self.at_call(w, &Part::Text(*x, *y), "text", a),
                "type" => return long(if matches!(w, Where::El(..)) && *x == usize::MAX { 1 } else { 0 }),
                "parent" => return give(Node::At(w.clone(), Part::Shape)),
                "follow" => {
                    if let Some(id) = link.strip_prefix("#slide=") {
                        self.at = self.pres.slides.iter().position(|s| s.id == id).unwrap_or(self.at);
                        return nothing();
                    }
                    return self.ask(json!({ "kind": "link", "url": link }), Pending::Nothing);
                }
                _ => {}
            }
        }
        if matches!(part, Part::Text(..)) && name == "actionsettings" {
            let Part::Text(x, y) = part else { return Err(RtError::new(438)) };
            return give(Node::At(w.clone(), Part::Link(*x, *y)));
        }
        match (part, name) {
            (Part::Text(x, y) | Part::Texts(x, y, _), "select") => {
                if let Where::El(Owner::Slide(s), id) = w {
                    self.at = self.index(s)?;
                    let n = self.shape(&Owner::Slide(s.clone()), id)?.text.as_ref().map_or(0, text_len);
                    self.picked = vec![id.clone()];
                    self.in_text = Some((id.clone(), (*x).min(n), (*y).min(n)));
                }
                return nothing();
            }
            (Part::Text(..) | Part::Texts(..) | Part::Frame | Part::Font(..) | Part::Para(..) | Part::Fill | Part::Line, "parent") => return give(Node::At(w.clone(), if matches!(part, Part::Text(..) | Part::Texts(..)) { Part::Frame } else { Part::Shape })),
            (Part::Frame, "column" | "ruler" | "threed" | "noautorotation") => return Err(not_here(&format!("TextFrame.{name}"))),
            (Part::Fill, "userpicture" | "usertextured" | "patterned" | "presettextured") => return Err(not_here(&format!("FillFormat.{name}"))),
            _ => {}
        }
        match self.with(w, |e, _| el::call(e, part, name, &a))? {
            Got::Value(v) => done(v),
            Got::Part(p) => give(Node::At(w.clone(), p)),
            Got::Other => Err(RtError::no_member(part.type_name(), name)),
        }
    }

    /// What only a shape on a slide has.
    fn own_call(&mut self, w: &Where, name: &str, a: &Args) -> Run<Option<Outcome>> {
        match w {
            Where::Notes(id, 1) => {
                // The slide's picture on its notes page.
                return Ok(Some(match name {
                    "hastextframe" => tri(false)?,
                    "type" => long(14)?,
                    "name" => text("Slide Image Placeholder 1")?,
                    "placeholderformat" => return Err(not_here("PlaceholderFormat")),
                    "parent" => give(Node::Notes(id.clone()))?,
                    _ => return Err(RtError::say(-2147188160, "The slide's picture cannot be changed.", "슬라이드 그림은 바꿀 수 없습니다.")),
                }));
            }
            Where::El(..) => {}
            Where::Cell(o, id, r, c) if name == "parent" => return give(Node::Cell(o.clone(), id.clone(), *r, *c)).map(Some),
            _ => return Ok(None),
        }
        let Where::El(o, id) = w else { return Ok(None) };
        let e = self.shape(o, id)?;
        let top = self.els(o)?.iter().position(|x| x.id == **id);
        Ok(Some(match name {
            "name" | "" => text(&label(e))?,
            "id" => long(id.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0))?,
            "visible" => tri(true)?,
            "parent" => match o {
                Owner::Slide(s) => give(Node::Slide(s.clone()))?,
                _ => give(Node::Master)?,
            },
            "zorderposition" => long(top.map_or(0, |i| i as i64 + 1))?,
            "child" => tri(top.is_none())?,
            "parentgroup" => {
                let g = self.els(o)?.iter().find(|g| find(&g.children, id).is_some()).map(|g| Rc::from(g.id.as_str())).ok_or_else(no_item)?;
                self.shape_node(o, &g)?
            }
            "zorder" => {
                let i = top.ok_or_else(|| RtError::new(5))?;
                let how = a.need(0, "zordercmd")?.to_i32()?;
                let list = self.els_mut(o)?;
                let e = list.remove(i);
                let n = list.len();
                let to = match how { 0 => n, 1 => 0, 2 => (i + 1).min(n), 3 => i.saturating_sub(1), _ => return Err(RtError::new(5)) };
                list.insert(to, e);
                nothing()?
            }
            "delete" | "copy" | "cut" | "duplicate" | "select" => self.set_call(o, std::slice::from_ref(id), name, a.clone())?,
            "table" => {
                self.table(o, id)?;
                give(Node::Table(o.clone(), id.clone()))?
            }
            "chart" => {
                self.chart(o, id)?;
                give(Node::Chart(o.clone(), id.clone()))?
            }
            "groupitems" => {
                if e.children.is_empty() {
                    return Err(RtError::say(-2147188160, "This shape is not a group.", "이 도형은 그룹이 아닙니다."));
                }
                self.maybe_item(Node::Group(o.clone(), id.clone()), a.clone())?
            }
            "ungroup" => {
                let i = top.filter(|_| e.kind == "group").ok_or_else(|| RtError::say(-2147188160, "This shape is not a group.", "이 도형은 그룹이 아닙니다."))?;
                let list = self.els_mut(o)?;
                let g = list.remove(i);
                let ids = g.children.iter().map(|e| Rc::from(e.id.as_str())).collect();
                list.splice(i..i, g.children);
                give(Node::ShapeSet(o.clone(), ids))?
            }
            "placeholderformat" => {
                if e.placeholder.is_none() {
                    return Err(RtError::say(-2147188160, "This shape is not a placeholder.", "이 도형은 개체 틀이 아닙니다."));
                }
                give(Node::Holder(o.clone(), id.clone()))?
            }
            "connectorformat" => give(Node::Connector(o.clone(), id.clone()))?,
            "actionsettings" => self.maybe_item(Node::Actions(w.clone()), a.clone())?,
            "animationsettings" => give(Node::Animation(o.clone(), id.clone()))?,
            "hyperlink" => give(Node::At(w.clone(), Part::Link(usize::MAX, usize::MAX)))?,
            "tags" => self.maybe_item(Node::Tags(Some(w.clone()), None), a.clone())?,
            "pickup" => {
                self.clip = Some(Clip::Els(vec![e.clone()]));
                nothing()?
            }
            "apply" => {
                let Some(Clip::Els(l)) = self.clip.clone() else { return Err(RtError::new(5)) };
                let from = l[0].clone();
                let e = self.shape_mut(o, id)?;
                (e.fill, e.line, e.shadow) = (from.fill, from.line, from.shadow);
                if let (Some(t), Some(run)) = (&mut e.text, from.text.as_ref().and_then(|t| t.paragraphs.first()?.runs.first().cloned())) {
                    for r in t.paragraphs.iter_mut().flat_map(|p| &mut p.runs) {
                        *r = slidecore::model::Run { text: std::mem::take(&mut r.text), link: r.link.take(), field: r.field.take(), ..run.clone() };
                    }
                }
                nothing()?
            }
            "nodes" | "pictureformat" | "soundformat" | "mediaformat" | "smartart" | "oleformat" | "linkformat" | "threed" | "glow" | "softedge" | "reflection" | "texteffect" | "adjustments" | "export" | "mergeshapes" => return self.rare_call(o, id, name, a).map(Some),
            _ => return Ok(None),
        }))
    }

    fn rare_call(&mut self, o: &Owner, id: &Id, name: &str, a: &Args) -> Run<Outcome> {
        if name == "adjustments" {
            let i = a.int(0, "index")?;
            let adj = self.shape(o, id)?.adj.clone().unwrap_or_default();
            if let Some(i) = i {
                return done(Value::Single(adj.values().nth((i.max(1) - 1) as usize).map_or(0.0, |v| v / 100_000.0) as f32));
            }
        }
        Err(not_here(&format!("Shape.{name}")))
    }

    fn connector_call(&mut self, o: &Owner, id: &Id, name: &str, a: Args) -> Run<Outcome> {
        let conn = self.shape(o, id)?.conn.clone().unwrap_or_default();
        match name {
            "beginconnected" => tri(conn.start.is_some()),
            "endconnected" => tri(conn.end.is_some()),
            "beginconnectionsite" => long(conn.start.map_or(0, |g| g.site as i64 + 1)),
            "endconnectionsite" => long(conn.end.map_or(0, |g| g.site as i64 + 1)),
            "beginconnectedshape" | "endconnectedshape" => {
                let g = if name.starts_with("begin") { conn.start } else { conn.end }.ok_or_else(no_item)?;
                self.shape_node(o, &Rc::from(g.id.as_str()))
            }
            "type" => long(match self.shape(o, id)?.shape.as_deref() { Some(s) if s.starts_with("bent") => 2, Some(s) if s.starts_with("curved") => 3, _ => 1 }),
            "beginconnect" | "endconnect" => {
                let (_, to) = one_shape(a.get(0, "connectedshape"))?;
                let site = (a.int(1, "connectionsite")?.unwrap_or(1).max(1) - 1) as u32 % 4;
                let b = self.shape(o, &to)?;
                let p = match site { 0 => (b.x + b.w / 2.0, b.y), 1 => (b.x, b.y + b.h / 2.0), 2 => (b.x + b.w / 2.0, b.y + b.h), _ => (b.x + b.w, b.y + b.h / 2.0) };
                let e = self.shape_mut(o, id)?;
                let ends = |e: &El| ((if e.flip_h { e.x + e.w } else { e.x }, if e.flip_v { e.y + e.h } else { e.y }), (if e.flip_h { e.x } else { e.x + e.w }, if e.flip_v { e.y } else { e.y + e.h }));
                let (mut s, mut t) = ends(e);
                let c = e.conn.get_or_insert_with(Conn::default);
                let glue = Some(Glue { id: to.to_string(), site });
                if name == "beginconnect" { (c.start, s) = (glue, p) } else { (c.end, t) = (glue, p) }
                (e.x, e.y, e.w, e.h) = (s.0.min(t.0), s.1.min(t.1), (s.0 - t.0).abs(), (s.1 - t.1).abs());
                (e.flip_h, e.flip_v) = (t.0 < s.0, t.1 < s.1);
                nothing()
            }
            "begindisconnect" | "enddisconnect" => {
                let e = self.shape_mut(o, id)?;
                if let Some(c) = &mut e.conn {
                    if name.starts_with("begin") { c.start = None } else { c.end = None }
                }
                nothing()
            }
            _ => Err(RtError::no_member("ConnectorFormat", name)),
        }
    }

    // ───────────────────────── tables

    fn table_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Table(o, id) => match name {
                "cell" => {
                    let (r, c) = (a.need(0, "row")?.to_i32()?, a.need(1, "column")?.to_i32()?);
                    let t = self.table(o, id)?;
                    if r < 1 || c < 1 || r as usize > t.rows.len() || c as usize > t.col_widths.len() {
                        return Err(no_item());
                    }
                    give(Node::Cell(o.clone(), id.clone(), r as usize - 1, c as usize - 1))
                }
                "rows" => self.maybe_item(Node::Rows(o.clone(), id.clone()), a),
                "columns" => self.maybe_item(Node::Cols(o.clone(), id.clone()), a),
                "firstrow" => boolean(self.table(o, id)?.first_row),
                "horizbanding" => boolean(self.table(o, id)?.band_rows),
                "firstcol" => boolean(self.table(o, id)?.first_col),
                "lastrow" => boolean(self.table(o, id)?.last_row),
                "lastcol" => boolean(self.table(o, id)?.last_col),
                "vertbanding" => boolean(self.table(o, id)?.band_cols),
                "parent" => self.shape_node(o, id),
                "applystyle" | "style" => Err(not_here("Table.ApplyStyle")),
                _ => Err(RtError::no_member("Table", name)),
            },
            Node::Rows(o, id) => {
                let t = self.table(o, id)?;
                let count = t.rows.len();
                match name {
                    "count" => long(count as i64),
                    "item" | "" => give(Node::Row(o.clone(), id.clone(), item_at(&self.plain(a.need(0, "index")?)?, count)?)),
                    "add" => {
                        let at = a.int(0, "beforerow")?.filter(|i| *i >= 1).map_or(count, |i| (i as usize - 1).min(count));
                        let like = if at > 0 { at - 1 } else { 0 };
                        let t = self.table_mut(o, id)?;
                        let mut row = t.rows[like].clone();
                        for cell in &mut row {
                            blank(cell);
                        }
                        // A cell that reaches over the new row grows.
                        if at < count {
                            for (c, cell) in row.iter_mut().enumerate() {
                                if t.rows[at][c].v_merge {
                                    cell.v_merge = true;
                                    if let Some(r) = (0..at).rev().find(|r| !t.rows[*r][c].v_merge) {
                                        t.rows[r][c].row_span += 1;
                                    }
                                }
                            }
                        }
                        // The first row's bold white letters are not those of the rows below.
                        if at == 1 && t.first_row && count > 1 {
                            for (cell, below) in row.iter_mut().zip(&t.rows[1]) {
                                cell.text = below.text.clone();
                                blank(cell);
                            }
                        }
                        let h = t.row_heights.get(like).copied().unwrap_or(30.0);
                        t.rows.insert(at, row);
                        t.row_heights.insert(at.min(t.row_heights.len()), h);
                        self.fit_table(o, id)?;
                        give(Node::Row(o.clone(), id.clone(), at))
                    }
                    _ => Err(RtError::no_member("Rows", name)),
                }
            }
            Node::Cols(o, id) => {
                let count = self.table(o, id)?.col_widths.len();
                match name {
                    "count" => long(count as i64),
                    "item" | "" => give(Node::Col(o.clone(), id.clone(), item_at(&self.plain(a.need(0, "index")?)?, count)?)),
                    "add" => {
                        let at = a.int(0, "beforecolumn")?.filter(|i| *i >= 1).map_or(count, |i| (i as usize - 1).min(count));
                        let like = if at > 0 { at - 1 } else { 0 };
                        let t = self.table_mut(o, id)?;
                        for row in &mut t.rows {
                            let mut cell = row[like].clone();
                            blank(&mut cell);
                            if at < count && row[at].h_merge {
                                cell.h_merge = true;
                                if let Some(c) = (0..at).rev().find(|c| !row[*c].h_merge) {
                                    row[c].grid_span += 1;
                                }
                            }
                            row.insert(at, cell);
                        }
                        let w = t.col_widths[like];
                        t.col_widths.insert(at, w);
                        self.fit_table(o, id)?;
                        give(Node::Col(o.clone(), id.clone(), at))
                    }
                    _ => Err(RtError::no_member("Columns", name)),
                }
            }
            Node::Row(o, id, r) => match name {
                "cells" => self.maybe_item(Node::Cells(o.clone(), id.clone(), Some(*r), None), a),
                "height" => done(Value::Single(self.table(o, id)?.row_heights.get(*r).copied().ok_or_else(no_item)? as f32)),
                "parent" => give(Node::Table(o.clone(), id.clone())),
                "select" => self.set_call(o, std::slice::from_ref(id), "select", Args::default()),
                "delete" => {
                    let t = self.table_mut(o, id)?;
                    if *r >= t.rows.len() {
                        return Err(no_item());
                    }
                    if t.rows.len() == 1 {
                        return self.set_call(o, std::slice::from_ref(id), "delete", a);
                    }
                    for c in 0..t.rows[*r].len() {
                        if t.rows[*r][c].v_merge {
                            if let Some(up) = (0..*r).rev().find(|x| !t.rows[*x][c].v_merge) {
                                t.rows[up][c].row_span -= 1;
                            }
                        } else if t.rows[*r][c].row_span > 1 && r + 1 < t.rows.len() {
                            // The merged cell goes on from the next row.
                            let mut cell = t.rows[*r][c].clone();
                            cell.row_span -= 1;
                            t.rows[r + 1][c] = cell;
                        }
                    }
                    t.rows.remove(*r);
                    if *r < t.row_heights.len() {
                        t.row_heights.remove(*r);
                    }
                    self.fit_table(o, id)?;
                    nothing()
                }
                _ => Err(RtError::no_member("Row", name)),
            },
            Node::Col(o, id, c) => match name {
                "cells" => self.maybe_item(Node::Cells(o.clone(), id.clone(), None, Some(*c)), a),
                "width" => done(Value::Single(self.table(o, id)?.col_widths.get(*c).copied().ok_or_else(no_item)? as f32)),
                "parent" => give(Node::Table(o.clone(), id.clone())),
                "select" => self.set_call(o, std::slice::from_ref(id), "select", Args::default()),
                "delete" => {
                    let t = self.table_mut(o, id)?;
                    if *c >= t.col_widths.len() {
                        return Err(no_item());
                    }
                    if t.col_widths.len() == 1 {
                        return self.set_call(o, std::slice::from_ref(id), "delete", a);
                    }
                    for row in &mut t.rows {
                        if row[*c].h_merge {
                            if let Some(x) = (0..*c).rev().find(|x| !row[*x].h_merge) {
                                row[x].grid_span -= 1;
                            }
                        } else if row[*c].grid_span > 1 && c + 1 < row.len() {
                            let mut cell = row[*c].clone();
                            cell.grid_span -= 1;
                            row[c + 1] = cell;
                        }
                        row.remove(*c);
                    }
                    t.col_widths.remove(*c);
                    self.fit_table(o, id)?;
                    nothing()
                }
                _ => Err(RtError::no_member("Column", name)),
            },
            Node::Cells(o, id, r, c) => {
                let t = self.table(o, id)?;
                let count = if r.is_some() { t.col_widths.len() } else { t.rows.len() };
                match name {
                    "count" => long(count as i64),
                    "item" | "" => {
                        let i = item_at(&self.plain(a.need(0, "index")?)?, count)?;
                        give(Node::Cell(o.clone(), id.clone(), r.unwrap_or(i), c.unwrap_or(i)))
                    }
                    _ => Err(RtError::no_member("CellRange", name)),
                }
            }
            Node::Cell(o, id, r, c) => {
                let w = Where::Cell(o.clone(), id.clone(), *r, *c);
                match name {
                    "shape" | "" => give(Node::At(w, Part::Shape)),
                    "borders" => self.maybe_item(Node::CellBorders(o.clone(), id.clone(), *r, *c), a),
                    "merged" => {
                        let x = self.table(o, id)?.rows.get(*r).and_then(|x| x.get(*c)).ok_or_else(no_item)?;
                        boolean(x.h_merge || x.v_merge || x.grid_span > 1 || x.row_span > 1)
                    }
                    "selected" => boolean(self.picked.contains(id)),
                    "select" => self.set_call(o, std::slice::from_ref(id), "select", Args::default()),
                    "merge" => {
                        let Some(Value::Object(Some(Obj::Host(h)))) = a.get(0, "mergeto") else { return Err(RtError::new(13)) };
                        let Node::Cell(_, other, r2, c2) = node::<Node>(&h)? else { return Err(RtError::new(13)) };
                        if other != *id {
                            return Err(RtError::new(5));
                        }
                        self.merge(o, id, (*r, *c), (r2, c2))?;
                        nothing()
                    }
                    "split" => {
                        let (rows, cols) = (a.int(0, "numrows")?.unwrap_or(1), a.int(1, "numcolumns")?.unwrap_or(1));
                        let t = self.table_mut(o, id)?;
                        let cell = t.rows.get(*r).and_then(|x| x.get(*c)).ok_or_else(no_item)?;
                        let (h, w) = (cell.row_span as i64, cell.grid_span as i64);
                        if rows != h || cols != w || (h, w) == (1, 1) {
                            return Err(not_here("Cell.Split"));
                        }
                        for y in *r..r + h as usize {
                            for x in *c..c + w as usize {
                                let cell = &mut t.rows[y][x];
                                (cell.h_merge, cell.v_merge, cell.grid_span, cell.row_span) = (false, false, 1, 1);
                            }
                        }
                        nothing()
                    }
                    "parent" => give(Node::Table(o.clone(), id.clone())),
                    _ => Err(RtError::no_member("Cell", name)),
                }
            }
            Node::CellBorders(o, id, r, c) => match name {
                "item" | "" => {
                    let k = a.need(0, "bordertype")?.to_i32()? as i64;
                    if !(1..=4).contains(&k) {
                        return Err(not_here("Borders(ppBorderDiagonal)"));
                    }
                    give(Node::At(Where::Edge(o.clone(), id.clone(), *r, *c, k), Part::Line))
                }
                "count" => long(4),
                _ => Err(RtError::no_member("Borders", name)),
            },
            _ => Err(RtError::new(438)),
        }
    }

    fn merge(&mut self, o: &Owner, id: &Id, a: (usize, usize), b: (usize, usize)) -> Run<()> {
        let t = self.table_mut(o, id)?;
        let (mut r1, mut c1, mut r2, mut c2) = (a.0.min(b.0), a.1.min(b.1), a.0.max(b.0), a.1.max(b.1));
        // Cells merged before come along whole.
        loop {
            let was = (r1, c1, r2, c2);
            for r in 0..t.rows.len() {
                for c in 0..t.rows[r].len() {
                    let x = &t.rows[r][c];
                    if x.h_merge || x.v_merge {
                        continue;
                    }
                    let (er, ec) = (r + x.row_span.max(1) as usize - 1, c + x.grid_span.max(1) as usize - 1);
                    if r <= r2 && er >= r1 && c <= c2 && ec >= c1 {
                        (r1, c1, r2, c2) = (r1.min(r), c1.min(c), r2.max(er), c2.max(ec));
                    }
                }
            }
            if was == (r1, c1, r2, c2) {
                break;
            }
        }
        if r2 >= t.rows.len() || c2 >= t.col_widths.len() {
            return Err(no_item());
        }
        let mut paras = Vec::new();
        for r in r1..=r2 {
            for c in c1..=c2 {
                let x = &mut t.rows[r][c];
                if !(x.h_merge || x.v_merge) && !x.plain().is_empty() {
                    paras.append(&mut x.text.paragraphs.clone());
                }
                if (r, c) != (r1, c1) {
                    blank(x);
                }
                (x.h_merge, x.v_merge, x.grid_span, x.row_span) = (c > c1, r > r1, 1, 1);
            }
        }
        let x = &mut t.rows[r1][c1];
        if !paras.is_empty() {
            x.text.paragraphs = paras;
        }
        (x.grid_span, x.row_span) = ((c2 - c1 + 1) as u32, (r2 - r1 + 1) as u32);
        Ok(())
    }

    // ───────────────────────── charts

    fn chart_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Chart(o, id) => {
                let c = self.chart(o, id)?;
                match name {
                    "charttype" => long(CHARTS.iter().find(|k| k.1 == c.kind && k.2 == c.stacked && k.3 == c.percent).or_else(|| CHARTS.iter().find(|k| k.1 == c.kind)).map_or(51, |k| k.0)),
                    "hastitle" => boolean(!c.title.is_empty()),
                    "charttitle" => {
                        if c.title.is_empty() {
                            return Err(RtError::say(-2147467259, "The chart has no title.", "차트에 제목이 없습니다."));
                        }
                        give(Node::At(Where::ChartTitle(o.clone(), id.clone()), Part::Shape))
                    }
                    "haslegend" => boolean(c.legend != "none" && !c.legend.is_empty()),
                    "legend" => give(Node::Legend(o.clone(), id.clone())),
                    "seriescollection" | "fullseriescollection" => self.maybe_item(Node::Series(o.clone(), id.clone()), a),
                    "parent" => self.shape_node(o, id),
                    "refresh" | "select" | "clearformats" => nothing(),
                    "applydatalabels" => {
                        self.chart_mut(o, id)?.data_labels = true;
                        nothing()
                    }
                    _ => Err(not_here(&format!("Chart.{name}"))),
                }
            }
            Node::Legend(o, id) => match name {
                "position" | "" => long(match self.chart(o, id)?.legend.as_str() { "right" => -4152, "top" => -4160, "left" => -4131, _ => -4107 }),
                "delete" => {
                    self.chart_mut(o, id)?.legend = "none".into();
                    nothing()
                }
                _ => Err(not_here(&format!("Legend.{name}"))),
            },
            Node::Series(o, id) => {
                let count = self.chart(o, id)?.series.len();
                match name {
                    "count" => long(count as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        let i = match which(&v)? {
                            Which::At(i) if i < count => i,
                            Which::Name(n) => self.chart(o, id)?.series.iter().position(|s| s.name.to_lowercase() == n).ok_or_else(no_item)?,
                            _ => return Err(no_item()),
                        };
                        give(Node::SeriesItem(o.clone(), id.clone(), i))
                    }
                    "newseries" => {
                        let c = self.chart_mut(o, id)?;
                        let n = c.categories.len();
                        c.series.push(Series { name: format!("Series{}", count + 1), values: vec![0.0; n], ..Default::default() });
                        give(Node::SeriesItem(o.clone(), id.clone(), count))
                    }
                    _ => Err(RtError::no_member("SeriesCollection", name)),
                }
            }
            Node::SeriesItem(o, id, i) => {
                let c = self.chart(o, id)?;
                let s = c.series.get(*i).ok_or_else(no_item)?;
                match name {
                    "name" | "" => text(&s.name),
                    "values" => done(Value::Array(Rc::new(vba::run::value::Array::list(s.values.iter().map(|v| Value::Double(*v)).collect())))),
                    "xvalues" => done(Value::Array(Rc::new(vba::run::value::Array::strings(c.categories.clone())))),
                    "hasdatalabels" => boolean(c.data_labels),
                    "applydatalabels" => {
                        self.chart_mut(o, id)?.data_labels = true;
                        nothing()
                    }
                    "delete" => {
                        self.chart_mut(o, id)?.series.remove(*i);
                        nothing()
                    }
                    _ => Err(not_here(&format!("Series.{name}"))),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    // ───────────────────────── setting

    pub(super) fn shape_put(&mut self, n: &Node, name: &str, a: Args, v: Value) -> Run<()> {
        match n {
            Node::ShapeSet(o, ids) => {
                for id in ids {
                    self.shape_put(&Node::At(Where::El(o.clone(), id.clone()), Part::Shape), name, a.clone(), v.clone())?;
                }
                Ok(())
            }
            Node::At(w, part) => self.at_put(w, part, name, v),
            Node::Cell(o, id, r, c) if name.is_empty() => self.at_put(&Where::Cell(o.clone(), id.clone(), *r, *c), &Part::Text(0, usize::MAX), "text", v),
            Node::Connector(o, id) if name == "type" => {
                let shape = match v.to_i32()? { 2 => "bentConnector3", 3 => "curvedConnector3", _ => "line" };
                self.shape_mut(o, id)?.shape = Some(shape.into());
                Ok(())
            }
            Node::Row(o, id, r) if name == "height" => {
                let h = v.to_f64()?.max(1.0);
                *self.table_mut(o, id)?.row_heights.get_mut(*r).ok_or_else(no_item)? = h;
                self.fit_table(o, id)
            }
            Node::Col(o, id, c) if name == "width" => {
                let w = v.to_f64()?.max(1.0);
                *self.table_mut(o, id)?.col_widths.get_mut(*c).ok_or_else(no_item)? = w;
                self.fit_table(o, id)
            }
            Node::Table(o, id) => {
                let t = self.table_mut(o, id)?;
                let slot = match name { "firstrow" => &mut t.first_row, "horizbanding" => &mut t.band_rows, "firstcol" => &mut t.first_col, "lastrow" => &mut t.last_row, "lastcol" => &mut t.last_col, "vertbanding" => &mut t.band_cols, _ => return Err(RtError::no_member("Table", name)) };
                *slot = v.to_bool()?;
                Ok(())
            }
            Node::Animation(o, id) => {
                let next = if let Owner::Slide(s) = o { self.effects(s)?.len() as u32 } else { 0 };
                let e = self.shape_mut(o, id)?;
                let at = e.anim.iter().position(|x| x.kind == "entrance");
                if name == "animate" && !v.to_bool()? {
                    e.anim.retain(|x| x.kind != "entrance");
                    return Ok(());
                }
                let at = at.unwrap_or_else(|| {
                    e.anim.push(Anim { effect: "appear".into(), duration: 0.0, order: next, ..Default::default() });
                    e.anim.len() - 1
                });
                let x = &mut e.anim[at];
                match name {
                    "animate" => {}
                    "entryeffect" => {
                        let n = v.to_i32()?;
                        (x.effect, x.duration) = match n { 3844 | 0 | 257 => ("appear".into(), 0.0), 3321..=3340 => ("fly".into(), 0.5), 2817..=2820 => ("wipe".into(), 0.5), 3345 => ("zoom".into(), 0.5), 3585..=3588 => ("split".into(), 0.5), _ => ("fade".into(), 0.5) };
                    }
                    "advancemode" => x.trigger = if v.to_i32()? == 2 { "after" } else { "click" }.into(),
                    "advancetime" => x.delay = v.to_f64()?.max(0.0),
                    "textlevleeffect" | "textleveleffect" => x.by_paragraph = v.to_i32()? > 0,
                    "animationorder" | "animatebackground" | "animatetextinreverse" | "dimcolor" | "aftereffect" | "textuniteffect" => {}
                    _ => return Err(RtError::no_member("AnimationSettings", name)),
                }
                Ok(())
            }
            Node::Effect(id, el, i) => {
                let n = v.to_i32()?;
                let x = self.shape_mut(&Owner::Slide(id.clone()), el)?.anim.get_mut(*i).ok_or_else(no_item)?;
                match name {
                    "exit" => x.kind = if n != 0 { "exit" } else { "entrance" }.into(),
                    "effecttype" => x.effect = ANIMS.iter().find(|k| k.0 == n as i64).ok_or_else(|| RtError::new(5))?.1.into(),
                    _ => return Err(RtError::no_member("Effect", name)),
                }
                Ok(())
            }
            Node::Timing(id, el, i) => {
                let k = v.to_f64()?;
                let x = self.shape_mut(&Owner::Slide(id.clone()), el)?.anim.get_mut(*i).ok_or_else(no_item)?;
                match name {
                    "duration" => x.duration = k.max(0.0),
                    "triggerdelaytime" => x.delay = k.max(0.0),
                    "triggertype" => x.trigger = match k as i64 { 2 => "with", 3 => "after", _ => "click" }.into(),
                    "speed" | "repeatcount" | "smoothstart" | "smoothend" | "autoreverse" => {}
                    _ => return Err(RtError::no_member("Timing", name)),
                }
                Ok(())
            }
            Node::Legend(o, id) if name == "position" => {
                let p = match v.to_i32()? { -4152 => "right", -4160 => "top", -4131 => "left", _ => "bottom" };
                self.chart_mut(o, id)?.legend = p.into();
                Ok(())
            }
            Node::Chart(o, id) => {
                let c = self.chart_mut(o, id)?;
                match name {
                    "charttype" => {
                        let n = v.to_i32()? as i64;
                        let k = CHARTS.iter().find(|k| k.0 == n).ok_or_else(|| not_here("Chart.ChartType"))?;
                        (c.kind, c.stacked, c.percent) = (k.1.into(), k.2, k.3);
                    }
                    "hastitle" => {
                        if !v.to_bool()? {
                            c.title.clear();
                        } else if c.title.is_empty() {
                            c.title = if vba::run::korean() { "차트 제목" } else { "Chart Title" }.into();
                        }
                    }
                    "haslegend" => c.legend = if v.to_bool()? { if c.legend == "none" { "bottom".into() } else { c.legend.clone() } } else { "none".into() },
                    "chartstyle" => {}
                    _ => return Err(not_here(&format!("Chart.{name}"))),
                }
                Ok(())
            }
            Node::SeriesItem(o, id, i) => {
                let list = |v: &Value| -> Run<Vec<Value>> { if let Value::Array(l) = v { Ok(l.data.clone()) } else { Err(RtError::new(13)) } };
                let c = self.chart_mut(o, id)?;
                let s = c.series.get_mut(*i).ok_or_else(no_item)?;
                match name {
                    "name" => s.name = v.to_text()?.to_string(),
                    "values" => s.values = list(&v)?.iter().map(Value::to_f64).collect::<Run<_>>()?,
                    "xvalues" => c.categories = list(&v)?.iter().map(|v| v.to_text().map(|t| t.to_string())).collect::<Run<_>>()?,
                    "hasdatalabels" => c.data_labels = v.to_bool()?,
                    _ => return Err(not_here(&format!("Series.{name}"))),
                }
                Ok(())
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    fn at_put(&mut self, w: &Where, part: &Part, name: &str, v: Value) -> Run<()> {
        if let (Where::ChartTitle(o, id), Part::Shape) = (w, part) {
            return match name {
                "text" | "caption" | "" => {
                    let t = v.to_text()?.to_string();
                    self.chart_mut(o, id)?.title = t;
                    Ok(())
                }
                _ => Err(RtError::no_member("ChartTitle", name)),
            };
        }
        if let Part::Link(x, y) = part {
            // Where the click goes: on, back, to a slide, a macro.
            let to = match name {
                "action" => {
                    let n = v.to_i32()? as i64;
                    if matches!(n, 7 | 8) {
                        return Ok(());
                    }
                    Some(if n == 0 { String::new() } else { JUMPS.iter().find(|j| j.0 == n).map(|j| j.1.to_string()).ok_or_else(|| not_here("ActionSetting.Action"))? })
                }
                "run" => Some(format!("#macro={}", v.to_text()?)),
                "subaddress" => {
                    // "256,1,Title": the slide's number, its place, its title.
                    let t = v.to_text()?.to_string();
                    let parts: Vec<&str> = t.split(',').collect();
                    let by_id = parts.first().and_then(|p| p.trim().parse::<i64>().ok()).filter(|_| parts.len() > 1).and_then(|n| self.pres.slides.iter().find(|s| self.number_of(&s.id) == n));
                    let at = parts.get(1).or(parts.first()).and_then(|p| p.trim().parse::<usize>().ok()).and_then(|i| self.pres.slides.get(i.wrapping_sub(1)));
                    by_id.or(at).map(|s| format!("#slide={}", s.id))
                }
                "texttodisplay" => return self.at_put(w, &Part::Text(*x, *y), "text", v),
                _ => None,
            };
            if let Some(t) = to {
                return self.with(w, |e, theme| el::put(e, &Part::Link(*x, *y), "address", &Value::str(&t), theme)).map(|_| ());
            }
        }
        if *part == Part::Shape && matches!(w, Where::El(..)) {
            match name {
                "visible" => {
                    return if v.to_bool()? { Ok(()) } else { Err(not_here("Shape.Visible = False")) };
                }
                "" => return self.at_put(w, &Part::Text(0, usize::MAX), "text", v),
                _ => {}
            }
        }
        // A new text in a text box that fits itself to its text: the page measures it.
        if self.with(w, |e, theme| el::put(e, part, name, &v, theme))? { Ok(()) } else { Err(RtError::no_member(part.type_name(), name)) }
    }
}

/// The shape given to a method: itself, or a range of one.
fn one_shape(v: Option<Value>) -> Run<(Owner, Id)> {
    let Some(Value::Object(Some(Obj::Host(h)))) = v else { return Err(RtError::new(13)) };
    match node::<Node>(&h)? {
        Node::At(Where::El(o, id), _) => Ok((o, id)),
        Node::ShapeSet(o, ids) if ids.len() == 1 => Ok((o, ids[0].clone())),
        _ => Err(RtError::new(13)),
    }
}

/// An empty cell that looks like the one it is made from.
fn blank(cell: &mut Cell) {
    let n = text_len(&cell.text);
    set_text(&mut cell.text, 0, n, "");
    cell.text.paragraphs.truncate(1);
    (cell.h_merge, cell.v_merge, cell.grid_span, cell.row_span) = (false, false, 1, 1);
}
