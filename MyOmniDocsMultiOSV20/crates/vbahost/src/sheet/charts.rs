//! What floats over the cells: charts and their parts, shapes, pictures and form controls.

use super::*;
use crate::el::{self, Got};
use crate::textrange::{set_text, text_len};
use sheetcore::chartx::{series_refs, series_values};
use sheetcore::misc::Control;
use sheetcore::model::{Chart, Image};
use sheetcore::shapes::{image_el, image_of, Shape};
use slidecore::model::{El, Fill, Line, Para, Run as TextRun, TextBody};

/// What a fill or a line belongs to.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Paint {
    Area,
    Plot,
    Series(usize),
    Point(usize, usize),
    /// Gridlines: of the value axis?, the secondary one?
    Grid(bool, bool),
}

/// A chart object, its chart, or a part of it.
#[derive(Clone, PartialEq, Debug)]
pub enum ChartPart {
    Object,
    Chart,
    Title,
    Legend,
    AllSeries,
    Series(usize),
    /// Value axis?, secondary?
    Axis(bool, bool),
    AxisTitle(bool, bool),
    Gridlines(bool, bool),
    Area,
    Plot,
    /// Of one series, or of the whole chart.
    Labels(Option<usize>),
    Trends(usize),
    Trend(usize),
    Points(usize),
    Point(usize, usize),
    Format(Paint),
    Fill(Paint),
    Color(Paint),
    /// The letters of a part (its key in the chart's `fonts`), and the format object that leads to them.
    Font(&'static str),
    TextFormat(&'static str),
    Group,
    Groups,
    /// Looks charts do not keep: what is set is let go.
    Loose,
}

impl ChartPart {
    pub fn type_name(&self) -> &'static str {
        match self {
            ChartPart::Object => "ChartObject",
            ChartPart::Chart => "Chart",
            ChartPart::Title => "ChartTitle",
            ChartPart::Legend => "Legend",
            ChartPart::AllSeries => "SeriesCollection",
            ChartPart::Series(_) => "Series",
            ChartPart::Axis(..) => "Axis",
            ChartPart::AxisTitle(..) => "AxisTitle",
            ChartPart::Gridlines(..) => "Gridlines",
            ChartPart::Area => "ChartArea",
            ChartPart::Plot => "PlotArea",
            ChartPart::Labels(_) => "DataLabels",
            ChartPart::Trends(_) => "Trendlines",
            ChartPart::Trend(_) => "Trendline",
            ChartPart::Points(_) => "Points",
            ChartPart::Point(..) => "Point",
            ChartPart::Format(_) => "ChartFormat",
            ChartPart::Fill(_) => "FillFormat",
            ChartPart::Color(_) => "ColorFormat",
            ChartPart::Font(_) => "Font",
            ChartPart::TextFormat(_) | ChartPart::Loose => "ChartFormat",
            ChartPart::Group => "ChartGroup",
            ChartPart::Groups => "ChartGroups",
        }
    }
}

/// Chart types by the object model's numbers; the first with a name is the one given back.
const KINDS: &[(i64, &str)] = &[
    (51, "column"), (52, "columnStacked"), (53, "columnPercent"), (57, "bar"), (58, "barStacked"), (59, "barPercent"), (4, "line"), (65, "lineMarkers"), (63, "lineStacked"), (64, "linePercent"), (66, "lineStacked"), (67, "linePercent"),
    (1, "area"), (76, "areaStacked"), (77, "areaPercent"), (5, "pie"), (69, "pieExploded"), (-4102, "pie"), (70, "pieExploded"), (68, "pie"), (71, "pie"), (-4120, "doughnut"), (80, "doughnut"),
    (-4169, "scatter"), (72, "scatter"), (73, "scatter"), (74, "scatter"), (75, "scatter"), (15, "bubble"), (87, "bubble"), (-4151, "radar"), (81, "radar"), (82, "radarFilled"), (88, "stockHLC"), (89, "stockOHLC"), (90, "stockHLC"), (91, "stockOHLC"),
    (-4100, "column"), (54, "column"), (55, "columnStacked"), (56, "columnPercent"), (60, "bar"), (61, "barStacked"), (62, "barPercent"), (-4101, "line"), (-4098, "area"), (78, "areaStacked"), (79, "areaPercent"), (83, "surface"), (84, "surfaceWire"), (85, "contour"), (86, "contourWire"), (85, "heatmap"),
    (118, "histogram"), (122, "pareto"), (121, "boxWhisker"), (119, "waterfall"), (123, "funnel"), (117, "treemap"), (120, "sunburst"),
    (92, "column"), (99, "bar"), (106, "column"), (-4111, "combo"),
];

const COLORS: [&str; 6] = ["#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47"];
const TRENDS: &[(i64, &str)] = &[(-4132, "linear"), (5, "exponential"), (-4133, "logarithmic"), (3, "polynomial"), (4, "power"), (6, "movingAverage")];
/// Form controls: the collection's name, the Forms number, the app's kind.
const CONTROLS: &[(&str, i64, &str)] = &[("buttons", 0, "button"), ("checkboxes", 1, "checkbox"), ("dropdowns", 2, "dropdown"), ("groupboxes", 4, "group"), ("labels", 5, "label"), ("listboxes", 6, "listbox"), ("optionbuttons", 7, "option"), ("scrollbars", 8, "scroll"), ("spinners", 9, "spin")];

pub fn control_kind(collection: &str) -> Option<&'static str> {
    CONTROLS.iter().find(|c| c.0 == collection).map(|c| c.2)
}

/// A thing on the drawing layer.
pub(super) enum Thing {
    Shape(Box<Shape>),
    /// A part of a group.
    Inside(Box<Shape>, String),
    Image(Box<Image>),
    Chart(Box<Chart>),
    Control(Box<Control>),
}

pub(super) const PT: f64 = 0.75;

pub(super) fn chart_name(list: &[Chart], i: usize) -> String {
    list[i].extra.get("name").and_then(Json::as_str).map_or_else(|| format!("Chart {}", i + 1), String::from)
}

impl Thing {
    /// The thing as the element shapes are made of (its box in points).
    pub(super) fn el(&self) -> El {
        let hidden = |extra: &serde_json::Map<String, Json>| extra.get("invisible").and_then(Json::as_bool) == Some(true);
        match self {
            Thing::Shape(s) => s.el.clone(),
            Thing::Inside(s, id) => {
                let mut found = None;
                s.el.walk(&mut |e| {
                    if e.id == *id {
                        found = Some(e.clone());
                    }
                });
                found.unwrap_or_default()
            }
            Thing::Image(i) => image_el(i),
            Thing::Chart(c) => El { invisible: hidden(&c.extra), id: c.id.clone(), kind: "chart".into(), x: c.x * PT, y: c.y * PT, w: c.w * PT, h: c.h * PT, name: c.extra.get("name").and_then(Json::as_str).unwrap_or("").into(), alt: c.extra.get("alt").and_then(Json::as_str).unwrap_or("").into(), ..Default::default() },
            Thing::Control(c) => {
                let mut text = TextBody::default();
                let n = text_len(&text);
                set_text(&mut text, 0, n, &c.caption);
                El { invisible: hidden(&c.extra), id: c.id.clone(), kind: "control".into(), x: c.x * PT, y: c.y * PT, w: c.w * PT, h: c.h * PT, name: c.extra.get("name").and_then(Json::as_str).unwrap_or("").into(), alt: c.alt.clone().unwrap_or_default(), text: Some(text), ..Default::default() }
            }
        }
    }
}

/// A number as JSON, whole when it is.
pub(super) fn num_json(n: f64) -> Json {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

impl SheetHost {
    fn chart_at(&self, uid: u32, id: &str) -> Run<(usize, usize)> {
        let si = self.si(uid)?;
        let i = self.wb.doc.sheets[si].charts.iter().position(|c| c.id == id).ok_or_else(|| RtError::say(424, "The chart has been deleted.", "차트가 삭제되었습니다."))?;
        Ok((si, i))
    }
    pub(super) fn chart(&self, uid: u32, id: &str) -> Run<&Chart> {
        let (si, i) = self.chart_at(uid, id)?;
        Ok(&self.wb.doc.sheets[si].charts[i])
    }
    pub(super) fn edit_chart(&mut self, uid: u32, id: &str, f: &mut dyn FnMut(&mut Chart)) -> Run<()> {
        let mut c = self.chart(uid, id)?.clone();
        f(&mut c);
        let si = self.si(uid)?;
        self.op(json!({ "op": "chart", "sheet": si, "id": id, "chart": c }))
    }

    pub(super) fn free_id(&self, si: usize, letter: char) -> String {
        let s = &self.wb.doc.sheets[si];
        (1..)
            .map(|n| format!("{letter}m{n}"))
            .find(|id| !s.charts.iter().any(|c| c.id == *id) && !s.images.iter().any(|c| c.id == *id) && !s.shapes.iter().any(|c| c.el.id == *id) && !s.misc.controls.iter().any(|c| c.id == *id))
            .unwrap_or_default()
    }

    /// Objects in the order they are drawn: (id, name).
    pub(super) fn drawn(&self, si: usize) -> Vec<(String, String)> {
        let s = &self.wb.doc.sheets[si];
        let mut v: Vec<(String, String)> = Vec::new();
        for (i, x) in sheetcore::shapes::stack(s).into_iter().enumerate() {
            let name = if x.el.name.is_empty() { format!("{} {}", if x.el.kind == "image" { "Picture" } else { "Shape" }, i + 1) } else { x.el.name };
            v.push((x.el.id, name));
        }
        v.extend((0..s.charts.len()).map(|i| (s.charts[i].id.clone(), chart_name(&s.charts, i))));
        v.extend(self.controls(si, "").into_iter());
        v
    }
    fn controls(&self, si: usize, kind: &str) -> Vec<(String, String)> {
        let word = |k: &str| match k {
            "button" => "Button",
            "checkbox" => "Check Box",
            "option" => "Option Button",
            "dropdown" => "Drop Down",
            "listbox" => "List Box",
            "spin" => "Spinner",
            "scroll" => "Scroll Bar",
            "group" => "Group Box",
            _ => "Label",
        };
        let all = &self.wb.doc.sheets[si].misc.controls;
        all.iter().enumerate().filter(|(_, c)| kind.is_empty() || c.kind == kind).map(|(i, c)| (c.id.clone(), c.extra.get("name").and_then(Json::as_str).map_or_else(|| format!("{} {}", word(&c.kind), i + 1), String::from))).collect()
    }

    pub(super) fn thing(&self, si: usize, id: &str) -> Run<Thing> {
        let s = &self.wb.doc.sheets[si];
        if let Some(x) = s.shapes.iter().find(|x| x.el.id == id) {
            return Ok(Thing::Shape(Box::new(x.clone())));
        }
        for x in s.shapes.iter().filter(|x| !x.el.children.is_empty()) {
            let mut inside = false;
            x.el.walk(&mut |e| inside |= e.id == id);
            if inside {
                return Ok(Thing::Inside(Box::new(x.clone()), id.to_string()));
            }
        }
        if let Some(x) = s.images.iter().find(|x| x.id == id) {
            return Ok(Thing::Image(Box::new(x.clone())));
        }
        if let Some(x) = s.charts.iter().find(|x| x.id == id) {
            return Ok(Thing::Chart(Box::new(x.clone())));
        }
        s.misc.controls.iter().find(|x| x.id == id).map(|x| Thing::Control(Box::new(x.clone()))).ok_or_else(|| RtError::say(424, "The shape has been deleted.", "도형이 삭제되었습니다."))
    }

    /// Puts a thing back after its element was changed.
    pub(super) fn keep(&mut self, si: usize, t: Thing, el: El) -> Run<()> {
        let named = |extra: &mut serde_json::Map<String, Json>, el: &El| {
            if !el.name.is_empty() {
                extra.insert("name".into(), json!(el.name));
            }
            if el.invisible {
                extra.insert("invisible".into(), json!(true));
            } else {
                extra.remove("invisible");
            }
        };
        match t {
            Thing::Inside(mut s, id) => {
                s.el.walk_mut(&mut |e| {
                    if e.id == id {
                        *e = el.clone();
                    }
                });
                self.op(json!({ "op": "shapes", "sheet": si, "set": [*s] }))
            }
            Thing::Shape(mut s) => {
                // A group takes its parts along.
                let (dx, dy) = (el.x - s.el.x, el.y - s.el.y);
                let (kx, ky) = (if s.el.w > 0.01 { el.w / s.el.w } else { 1.0 }, if s.el.h > 0.01 { el.h / s.el.h } else { 1.0 });
                let from = (s.el.x, s.el.y);
                s.el = el;
                if (dx, dy, kx, ky) != (0.0, 0.0, 1.0, 1.0) {
                    let to = (s.el.x, s.el.y);
                    for c in &mut s.el.children {
                        c.walk_mut(&mut |e| (e.x, e.y, e.w, e.h) = (to.0 + (e.x - from.0) * kx, to.1 + (e.y - from.1) * ky, e.w * kx, e.h * ky));
                    }
                }
                self.op(json!({ "op": "shapes", "sheet": si, "set": [*s] }))
            }
            Thing::Image(i) => {
                let anchor = sheetcore::shapes::image_anchor(&i).to_string();
                let mut new = image_of(&el, i.id.clone(), &anchor);
                for k in ["z", "noPrint", "unlocked"] {
                    if let Some(v) = i.extra.get(k) {
                        new.extra.insert(k.into(), v.clone());
                    }
                }
                self.op(json!({ "op": "image", "sheet": si, "id": i.id, "image": new }))
            }
            Thing::Chart(mut c) => {
                (c.x, c.y, c.w, c.h) = (el.x / PT, el.y / PT, el.w / PT, el.h / PT);
                named(&mut c.extra, &el);
                if !el.alt.is_empty() {
                    c.extra.insert("alt".into(), json!(el.alt));
                }
                self.op(json!({ "op": "chart", "sheet": si, "id": c.id, "chart": *c }))
            }
            Thing::Control(mut c) => {
                (c.x, c.y, c.w, c.h) = (el.x / PT, el.y / PT, el.w / PT, el.h / PT);
                named(&mut c.extra, &el);
                c.alt = (!el.alt.is_empty()).then(|| el.alt.clone());
                c.caption = el.text.as_ref().map(|t| crate::textrange::text_of(t, 0, text_len(t))).unwrap_or_default();
                self.op(json!({ "op": "control", "sheet": si, "id": c.id, "control": *c }))
            }
        }
    }

    // ───────────────────────── charts

    /// The area a chart shows: which way its series run and whether it has labels.
    fn chart_data(&mut self, uid: u32, r: &Rng, by: Option<i64>, c: &mut Chart) -> Run<()> {
        self.settle();
        let si = self.si(r.sheet)?;
        let home = if r.sheet == uid { String::new() } else { self.sheet_prefix(r.sheet)? };
        let at = |r: Rect| format!("{home}{}", r.a1());
        c.extra.remove("seriesRefs");
        c.extra.remove("pivot");
        let sheet = &self.wb.doc.sheets[si];
        // Separate areas side by side: the first has the labels.
        let areas: Vec<Rect> = r.areas.iter().map(|a| ops::clip_to_used(sheet, *a)).collect();
        let f = areas.iter().copied().reduce(|a, b| Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2))).unwrap_or(r.first());
        c.data = at(f);
        let f = if areas.len() == 1 { f } else { areas[0] };
        c.series_in_rows = match by {
            Some(n) => n == 1,
            None => f.cols() > f.rows() && areas.len() == 1,
        };
        let number = |r: u32, c: u32| matches!(sheet.value(r, c), Cell::Num(_));
        let (names, labels) = if areas[0].area() == 1 {
            (false, false)
        } else {
            // Headings: texts in the first row; labels: no numbers in the first column, or a blank corner.
            let corner = sheet.value(f.r1, f.c1).is_empty();
            let names = (f.c1..=areas.iter().map(|a| a.c2).max().unwrap_or(f.c2)).skip(usize::from(f.cols() > 1)).any(|c| !number(f.r1, c)) || corner;
            let labels = corner || (f.r1 + 1..=f.r2).any(|r| !number(r, f.c1)) && f.r2 > f.r1;
            (names, labels && (f.cols() > 1 || areas.len() > 1))
        };
        if names && labels && areas.len() == 1 {
            c.headers = true;
            return Ok(());
        }
        if !names && !labels && areas.len() == 1 {
            c.headers = false;
            return Ok(());
        }
        // One of the two, or areas apart: series by series.
        let mut refs = Vec::new();
        let (head, side) = (u32::from(names), u32::from(labels));
        let mut first = true;
        for a in &areas {
            if c.series_in_rows {
                let cats = (names && a.cols() > side).then(|| at(Rect::new(f.r1, a.c1 + side, f.r1, a.c2)));
                for row in a.r1 + if a.r1 == f.r1 { head } else { 0 }..=a.r2 {
                    let mut o = json!({ "values": at(Rect::new(row, a.c1 + side, row, a.c2)) });
                    if labels {
                        o["nameRef"] = json!(at(Rect::cell(row, a.c1)));
                    }
                    if let Some(c) = &cats {
                        o["cats"] = json!(c);
                    }
                    refs.push(o);
                }
            } else {
                for col in a.c1 + if first { side } else { 0 }..=a.c2 {
                    let mut o = json!({ "values": at(Rect::new(a.r1 + head, col, a.r2, col)) });
                    if names {
                        o["nameRef"] = json!(at(Rect::cell(a.r1, col)));
                    }
                    if labels {
                        o["cats"] = json!(at(Rect::new(f.r1 + head, f.c1, f.r2, f.c1)));
                    }
                    refs.push(o);
                }
            }
            first = false;
        }
        c.extra.insert("seriesRefs".into(), json!(refs));
        Ok(())
    }

    pub(super) fn add_chart(&mut self, uid: u32, kind: i64, at: (f64, f64, f64, f64)) -> Run<String> {
        let si = self.si(uid)?;
        let id = self.free_id(si, 'c');
        let ty = KINDS.iter().find(|k| k.0 == kind).map_or("column", |k| k.1);
        let mut c = Chart { id: id.clone(), kind: ty.into(), headers: true, legend: "right".into(), x: at.0 / PT, y: at.1 / PT, w: at.2 / PT, h: at.3 / PT, ..Default::default() };
        let used: Vec<String> = (0..self.wb.doc.sheets[si].charts.len()).map(|i| chart_name(&self.wb.doc.sheets[si].charts, i)).collect();
        let name = (1..).map(|n| format!("Chart {n}")).find(|n| !used.contains(n)).unwrap_or_default();
        c.extra.insert("name".into(), json!(name));
        // A new chart shows the selected table, as it does from the menu.
        let sel = self.selection.clone();
        if sel.sheet == uid {
            let f = sel.first();
            let r = if sel.one() { self.region(si, f.r1, f.c1) } else { f };
            if r.area() > 1 || !self.wb.doc.sheets[si].value(r.r1, r.c1).is_empty() {
                let r = Rng { sheet: uid, areas: if sel.one() { vec![r] } else { sel.areas.clone() }, by: By::Cells };
                self.chart_data(uid, &r, None, &mut c)?;
            }
        }
        self.op(json!({ "op": "chart", "sheet": si, "id": id, "chart": c }))?;
        Ok(id)
    }

    /// The reference text of a series' part, from a range or a formula text.
    pub(super) fn series_ref(&mut self, uid: u32, v: &Value) -> Run<Option<String>> {
        let r = match v {
            Value::Object(Some(_)) => self.range_arg(uid, v.clone())?,
            Value::Str(s) if s.starts_with('=') && !s.contains(['{', '"']) => self.parse_ref(uid, s)?,
            _ => return Ok(None),
        };
        let si = self.si(r.sheet)?;
        let home = if r.sheet == uid { String::new() } else { self.sheet_prefix(r.sheet)? };
        Ok(Some(format!("{home}{}", ops::clip_to_used(&self.wb.doc.sheets[si], r.first()).a1())))
    }

    pub(super) fn series_option(&mut self, uid: u32, id: &str, i: usize, f: &mut dyn FnMut(&mut serde_json::Map<String, Json>)) -> Run<()> {
        self.edit_chart(uid, id, &mut |c| {
            let list = c.extra.entry("seriesOptions").or_insert_with(|| json!([]));
            if !list.is_array() {
                *list = json!([]);
            }
            if let Some(l) = list.as_array_mut() {
                while l.len() <= i {
                    l.push(json!({}));
                }
                if let Some(m) = l[i].as_object_mut() {
                    f(m);
                }
            }
        })
    }

    pub(super) fn axis_option(&mut self, uid: u32, id: &str, axis: (bool, bool), key: &str, v: Json) -> Run<()> {
        let k = axis_key(axis);
        self.edit_chart(uid, id, &mut |c| {
            let axes = c.extra.entry("axes").or_insert_with(|| json!({}));
            if !axes[k].is_object() {
                axes[k] = json!({});
            }
            match (&v, axes[k].as_object_mut()) {
                (Json::Null, Some(m)) => drop(m.remove(key)),
                (_, Some(m)) => drop(m.insert(key.into(), v.clone())),
                _ => {}
            }
        })
    }

    fn chart_color(&self, uid: u32, id: &str, p: Paint) -> Run<Option<String>> {
        let c = self.chart(uid, id)?;
        let round = is_round(&c.kind);
        let of = |i: usize| c.colors.as_ref().and_then(|l| l.get(i).cloned()).unwrap_or_else(|| COLORS[i % 6].into());
        Ok(match p {
            Paint::Area => c.extra.get("fill").and_then(Json::as_str).map(String::from),
            Paint::Plot => c.extra.get("plotFill").and_then(Json::as_str).map(String::from),
            Paint::Series(i) => Some(c.extra.get("seriesOptions").and_then(|s| s[i]["color"].as_str()).map_or_else(|| of(i), String::from)),
            Paint::Point(_, i) if round => Some(of(i)),
            Paint::Point(s, i) => match c.extra.get("seriesOptions").and_then(|o| o[s]["points"][i.to_string()].as_str()) {
                Some(x) => Some(x.into()),
                None => self.chart_color(uid, id, Paint::Series(s))?,
            },
            Paint::Grid(v, s) => c.extra.get("axes").and_then(|x| x[axis_key((v, s))]["gridColor"].as_str()).map(String::from).or(Some("#d9d9d9".into())),
        })
    }
    fn set_chart_color(&mut self, uid: u32, id: &str, p: Paint, color: Option<String>) -> Run<()> {
        match p {
            Paint::Series(i) => self.series_option(uid, id, i, &mut |m| match &color {
                Some(c) => drop(m.insert("color".into(), json!(c))),
                None => drop(m.remove("color")),
            }),
            Paint::Point(_, i) => {
                if !is_round(&self.chart(uid, id)?.kind) {
                    let Paint::Point(s, _) = p else { return Ok(()) };
                    return self.series_option(uid, id, s, &mut |m| {
                        let l = m.entry("points").or_insert_with(|| json!({}));
                        if let Some(l) = l.as_object_mut() {
                            match &color {
                                Some(c) => drop(l.insert(i.to_string(), json!(c))),
                                None => drop(l.remove(&i.to_string())),
                            }
                        }
                    });
                }
                self.edit_chart(uid, id, &mut |c| {
                    let l = c.colors.get_or_insert_with(Vec::new);
                    while l.len() <= i {
                        l.push(COLORS[l.len() % 6].into());
                    }
                    l[i] = color.clone().unwrap_or_else(|| COLORS[i % 6].into());
                })
            }
            Paint::Grid(v, s) => self.axis_option(uid, id, (v, s), "gridColor", color.map_or(Json::Null, |c| json!(c))),
            _ => self.edit_chart(uid, id, &mut |c| {
                let k = if p == Paint::Area { "fill" } else { "plotFill" };
                match &color {
                    Some(x) => drop(c.extra.insert(k.into(), json!(x))),
                    None => drop(c.extra.remove(k)),
                }
            }),
        }
    }

    fn chart_call(&mut self, uid: u32, id: &str, part: &ChartPart, name: &str, a: Args) -> Run<Outcome> {
        let sub = |p: ChartPart| give(Node::Chart(uid, id.to_string(), p));
        let (si, at) = self.chart_at(uid, id)?;
        let c = self.wb.doc.sheets[si].charts[at].clone();
        let no = || Err(RtError::no_member(part.type_name(), name));
        // What parts with a look have in common.
        let paint = match part {
            ChartPart::Area => Some(Paint::Area),
            ChartPart::Plot => Some(Paint::Plot),
            ChartPart::Series(i) => Some(Paint::Series(*i)),
            ChartPart::Point(i, j) => Some(Paint::Point(*i, *j)),
            _ => None,
        };
        if let Some(p) = paint {
            match name {
                "format" => return sub(ChartPart::Format(p)),
                "interior" | "border" | "fill" => return sub(ChartPart::Color(p)),
                "font" => return sub(ChartPart::Font("all")),
                _ => {}
            }
        }
        match part {
            ChartPart::Object => match name {
                "chart" => sub(ChartPart::Chart),
                "name" | "" => text(&chart_name(&self.wb.doc.sheets[si].charts, at)),
                "index" => long(at as i64 + 1),
                "parent" => give(Node::Sheet(uid)),
                "activate" | "select" => {
                    self.active_chart = Some((uid, id.to_string()));
                    nothing()
                }
                "shaperange" => give(Node::Shape(uid, id.to_string(), Part::Shape)),
                "border" | "interior" => sub(ChartPart::Color(Paint::Area)),
                _ => self.shape_call(uid, id, &Part::Shape, name, a),
            },
            ChartPart::Chart => match name {
                "name" => text(&format!("{} {}", self.wb.doc.sheets[si].name, chart_name(&self.wb.doc.sheets[si].charts, at))),
                "parent" => sub(ChartPart::Object),
                "charttype" => long(if c.kind == "columnStacked" { 52 } else { KINDS.iter().find(|k| k.1 == c.kind).map_or(51, |k| k.0) }),
                "setsourcedata" => {
                    let r = self.range_arg(uid, a.need(0, "source")?)?;
                    let by = a.int(1, "plotby")?;
                    let mut new = c;
                    self.chart_data(uid, &r, by, &mut new)?;
                    self.op(json!({ "op": "chart", "sheet": si, "id": id, "chart": new }))?;
                    nothing()
                }
                "plotby" => long(if c.series_in_rows { 1 } else { 2 }),
                "hastitle" => boolean(!c.title.is_empty()),
                "charttitle" => {
                    if c.title.is_empty() {
                        return Err(RtError::say(-2147467259, "The chart has no title.", "차트에 제목이 없습니다."));
                    }
                    sub(ChartPart::Title)
                }
                "haslegend" => boolean(c.legend != "none"),
                "legend" => sub(ChartPart::Legend),
                "seriescollection" | "fullseriescollection" => match a.get(0, "index") {
                    Some(_) => self.chart_call(uid, id, &ChartPart::AllSeries, "item", a),
                    None => sub(ChartPart::AllSeries),
                },
                "axes" => match a.int(0, "type")? {
                    Some(t) => sub(ChartPart::Axis(t == 2, a.int(1, "axisgroup")?.unwrap_or(1) == 2)),
                    None => Err(not_here("Chart.Axes without a type")),
                },
                "hasaxis" => {
                    let ax = (a.int(0, "index1")?.unwrap_or(1) == 2, a.int(1, "index2")?.unwrap_or(1) == 2);
                    boolean(!is_round(&c.kind) && c.extra.get("axes").is_none_or(|x| x[axis_key(ax)]["hidden"] != json!(true)))
                }
                "hasdatatable" => boolean(c.extra.get("dataTable") == Some(&json!(true))),
                "chartgroups" if a.is_empty() => sub(ChartPart::Groups),
                "chartgroups" | "columngroups" | "bargroups" | "linegroups" | "areagroups" => sub(ChartPart::Group),
                "chartarea" => sub(ChartPart::Area),
                "plotarea" => sub(ChartPart::Plot),
                "applydatalabels" => {
                    self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("dataLabels".into(), json!({ "value": true }))))?;
                    nothing()
                }
                "setelement" => {
                    let n = a.need(0, "element")?.to_i32()?;
                    self.chart_element(uid, id, n)?;
                    nothing()
                }
                "delete" => {
                    self.op(json!({ "op": "chart", "sheet": si, "id": id, "chart": null }))?;
                    nothing()
                }
                "activate" | "select" => {
                    self.active_chart = Some((uid, id.to_string()));
                    nothing()
                }
                "refresh" | "deselect" | "clearToMatchStyle" | "cleartomatchstyle" | "applylayout" | "applycharttemplate" => nothing(),
                "chartstyle" | "chartcolor" => long(2),
                "location" => self.chart_location(uid, id, &a),
                "export" => {
                    let file = a.text(0, "filename")?.ok_or_else(|| RtError::new(449))?;
                    self.ask(json!({ "kind": "exportChart", "sheet": si, "id": id, "path": file, "type": a.text(1, "filtername")? }), Pending::Yes)
                }
                "exportasfixedformat" | "printout" | "printpreview" => self.ask(json!({ "kind": if name == "exportasfixedformat" { "pdf" } else { "print" }, "name": a.text(1, "filename")?, "sheet": si }), Pending::Nothing),
                "copypicture" => self.copy_picture(uid, id, None),
                "copy" => {
                    self.copy_objects(uid, &[id.to_string()])?;
                    nothing()
                }
                "paste" => Err(not_here("Chart.Paste")),
                "shapes" => Err(not_here("Chart.Shapes")),
                _ => no(),
            },
            ChartPart::Title => match name {
                "text" | "caption" | "" => text(&c.title),
                "font" | "characters" => sub(ChartPart::Font("title")),
                "format" => sub(ChartPart::TextFormat("title")),
                "interior" | "border" => sub(ChartPart::Loose),
                "delete" => {
                    self.edit_chart(uid, id, &mut |c| c.title.clear())?;
                    nothing()
                }
                "select" => nothing(),
                _ => no(),
            },
            ChartPart::Legend => match name {
                "position" => long(match c.legend.as_str() {
                    "bottom" => -4107,
                    "top" => -4160,
                    "left" => -4131,
                    _ => -4152,
                }),
                "font" => sub(ChartPart::Font("legend")),
                "format" => sub(ChartPart::TextFormat("legend")),
                "interior" | "border" => sub(ChartPart::Loose),
                "delete" => {
                    self.edit_chart(uid, id, &mut |c| c.legend = "none".into())?;
                    nothing()
                }
                "select" => nothing(),
                _ => no(),
            },
            ChartPart::AllSeries => {
                let list = series_values(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) if i < list.len() => i,
                            Which::Name(n) => list.iter().position(|s| s.0.to_lowercase() == n).ok_or_else(|| RtError::new(1004))?,
                            _ => return Err(RtError::new(1004)),
                        };
                        sub(ChartPart::Series(i))
                    }
                    "newseries" | "add" => {
                        self.settle();
                        let mut refs = series_refs(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles);
                        let n = refs.len();
                        if name == "add" {
                            let v = a.need(0, "source")?;
                            let r = match &v {
                                Value::Str(s) => self.parse_ref(uid, s)?,
                                v => self.range_arg(uid, v.clone())?,
                            };
                            let mut tmp = Chart::default();
                            self.chart_data(uid, &r, Some(2), &mut tmp)?;
                            refs.extend(series_refs(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &tmp, &self.wb.styles));
                        } else {
                            refs.push(json!({ "values": "", "name": format!("Series{}", n + 1) }));
                        }
                        self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("seriesRefs".into(), json!(refs))))?;
                        sub(ChartPart::Series(n))
                    }
                    _ => no(),
                }
            }
            ChartPart::Series(i) => {
                let opts = c.extra.get("seriesOptions").map_or(Json::Null, |s| s[*i].clone());
                let list = series_values(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles);
                let refs = series_refs(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles);
                let own = refs.get(*i).cloned().ok_or_else(|| RtError::new(424))?;
                match name {
                    "name" | "" => text(&list.get(*i).map_or_else(|| own["name"].as_str().unwrap_or("").to_string(), |s| s.0.clone())),
                    "values" | "xvalues" => {
                        let l: Vec<Value> = match list.get(*i) {
                            Some(s) if name == "values" => s.2.iter().map(|v| v.map_or(Value::Empty, Value::Double)).collect(),
                            Some(s) => s.1.iter().map(|v| Value::str(v)).collect(),
                            None => Vec::new(),
                        };
                        match a.int(0, "index")? {
                            Some(n) => done(l.into_iter().nth((n.max(1) - 1) as usize).ok_or_else(|| RtError::new(9))?),
                            None => done(Value::Array(Rc::new(from_one(l)))),
                        }
                    }
                    "formula" | "formular1c1" | "formulalocal" => text(&self.series_formula(uid, &own, *i)?),
                    "hasleaderlines" | "invertifnegative" => boolean(false),
                    "charttype" => long(opts["type"].as_str().or(Some(&c.kind)).and_then(|t| KINDS.iter().find(|k| k.1 == t)).map_or(51, |k| k.0)),
                    "axisgroup" => long(if opts["secondary"].as_bool() == Some(true) { 2 } else { 1 }),
                    "smooth" => boolean(opts["smooth"].as_bool() == Some(true)),
                    "hasdatalabels" => boolean(c.extra.get("dataLabels").is_some_and(|d| *d != json!(false))),
                    "datalabels" => sub(ChartPart::Labels(Some(*i))),
                    "applydatalabels" => {
                        self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("dataLabels".into(), json!({ "value": true }))))?;
                        nothing()
                    }
                    "trendlines" => match a.get(0, "index") {
                        Some(_) => sub(ChartPart::Trend(*i)),
                        None => sub(ChartPart::Trends(*i)),
                    },
                    "points" => match a.int(0, "index")? {
                        Some(n) => sub(ChartPart::Point(*i, (n.max(1) - 1) as usize)),
                        None => sub(ChartPart::Points(*i)),
                    },
                    "plotorder" => long(*i as i64 + 1),
                    "parent" => sub(ChartPart::Chart),
                    "select" => nothing(),
                    "markerstyle" => long(if opts["marker"].as_bool() == Some(false) { -4142 } else { -4105 }),
                    "errorbar" => {
                        let kind = match a.need(2, "type")?.to_i32()? {
                            1 => "fixed",
                            2 => "percent",
                            -4155 => "stdDev",
                            4 => "stdErr",
                            _ => return Err(not_here("Series.ErrorBar with custom values")),
                        };
                        let side = match a.need(1, "include")?.to_i32()? {
                            2 => "plus",
                            3 => "minus",
                            -4142 => "",
                            _ => "both",
                        };
                        let n = a.num(3, "amount")?;
                        self.series_option(uid, id, *i, &mut |m| {
                            if side.is_empty() {
                                m.remove("errorBars");
                            } else {
                                m.insert("errorBars".into(), json!({ "type": kind, "value": n, "direction": side }));
                            }
                        })?;
                        nothing()
                    }
                    "delete" => {
                        let mut refs = refs;
                        refs.remove(*i);
                        let n = *i;
                        self.edit_chart(uid, id, &mut |c| {
                            c.extra.insert("seriesRefs".into(), json!(refs));
                            if let Some(l) = c.extra.get_mut("seriesOptions").and_then(Json::as_array_mut) {
                                if n < l.len() {
                                    l.remove(n);
                                }
                            }
                            if refs.is_empty() {
                                c.extra.remove("seriesRefs");
                                c.data.clear();
                            }
                        })?;
                        nothing()
                    }
                    _ => no(),
                }
            }
            ChartPart::Axis(value, second) => {
                let o = c.extra.get("axes").map_or(Json::Null, |x| x[axis_key((*value, *second))].clone());
                match name {
                    "hastitle" => boolean(o["title"].as_str().is_some_and(|t| !t.is_empty())),
                    "axistitle" => sub(ChartPart::AxisTitle(*value, *second)),
                    "minimumscale" => double(o["min"].as_f64().unwrap_or(0.0)),
                    "maximumscale" => double(o["max"].as_f64().unwrap_or(0.0)),
                    "majorunit" => double(o["major"].as_f64().unwrap_or(0.0)),
                    "minimumscaleisauto" => boolean(!o["min"].is_number()),
                    "maximumscaleisauto" => boolean(!o["max"].is_number()),
                    "majorunitisauto" => boolean(!o["major"].is_number()),
                    "reverseplotorder" => boolean(o["reverse"].as_bool() == Some(true)),
                    "scaletype" => long(if o["log"].is_null() { -4132 } else { -4133 }),
                    "hasmajorgridlines" => boolean(o["gridlines"].as_bool().unwrap_or(*value)),
                    "hasminorgridlines" => boolean(false),
                    "majorgridlines" | "minorgridlines" => sub(ChartPart::Gridlines(*value, *second)),
                    "ticklabels" => sub(ChartPart::Axis(*value, *second)),
                    "numberformat" => text(o["numFmt"].as_str().unwrap_or("General")),
                    "font" => sub(ChartPart::Font(axis_key((*value, *second)))),
                    "format" => sub(ChartPart::TextFormat(axis_key((*value, *second)))),
                    "border" => sub(ChartPart::Loose),
                    "select" => nothing(),
                    "type" => long(if *value { 2 } else { 1 }),
                    "axisgroup" => long(if *second { 2 } else { 1 }),
                    "delete" => {
                        self.axis_option(uid, id, (*value, *second), "hidden", json!(true))?;
                        nothing()
                    }
                    _ => no(),
                }
            }
            ChartPart::AxisTitle(value, second) => match name {
                "text" | "caption" | "" => text(c.extra.get("axes").and_then(|x| x[axis_key((*value, *second))]["title"].as_str()).unwrap_or("")),
                "font" | "characters" => sub(ChartPart::Font(title_key(*value, *second))),
                "format" => sub(ChartPart::TextFormat(title_key(*value, *second))),
                "delete" => {
                    self.axis_option(uid, id, (*value, *second), "title", Json::Null)?;
                    nothing()
                }
                _ => no(),
            },
            ChartPart::Gridlines(value, second) => match name {
                "delete" => {
                    self.axis_option(uid, id, (*value, *second), "gridlines", json!(false))?;
                    nothing()
                }
                "format" => sub(ChartPart::Format(Paint::Grid(*value, *second))),
                "border" => sub(ChartPart::Color(Paint::Grid(*value, *second))),
                "select" => nothing(),
                _ => no(),
            },
            ChartPart::Labels(_) => {
                let d = c.extra.get("dataLabels").cloned().unwrap_or(Json::Null);
                let on = |k: &str| d[k].as_bool().unwrap_or(k == "value" && !d.is_null());
                match name {
                    "showvalue" => boolean(on("value")),
                    "showcategoryname" => boolean(on("category")),
                    "showseriesname" => boolean(on("series")),
                    "showpercentage" => boolean(on("percent")),
                    "numberformat" => text(d["numFmt"].as_str().unwrap_or("General")),
                    "font" => sub(ChartPart::Font("labels")),
                    "format" => sub(ChartPart::TextFormat("labels")),
                    "delete" => {
                        self.edit_chart(uid, id, &mut |c| drop(c.extra.remove("dataLabels")))?;
                        nothing()
                    }
                    "select" => nothing(),
                    _ => no(),
                }
            }
            ChartPart::Trends(i) | ChartPart::Trend(i) => {
                let t = c.extra.get("seriesOptions").map_or(Json::Null, |s| s[*i]["trendline"].clone());
                match name {
                    "count" => long(i64::from(!t.is_null())),
                    "item" if !t.is_null() => sub(ChartPart::Trend(*i)),
                    "add" => {
                        let kind = a.int(0, "type")?.unwrap_or(-4132);
                        let mut o = json!({ "type": TRENDS.iter().find(|t| t.0 == kind).ok_or_else(|| RtError::new(5))?.1 });
                        for (n, k, to) in [(1, "order", "order"), (2, "period", "period"), (3, "forward", "forward"), (4, "backward", "backward")] {
                            if let Some(x) = a.num(n, k)? {
                                o[to] = num_json(x);
                            }
                        }
                        if let Some(b) = a.flag(6, "displayequation")? {
                            o["showEquation"] = json!(b);
                        }
                        if let Some(b) = a.flag(7, "displayrsquared")? {
                            o["showR2"] = json!(b);
                        }
                        if let Some(b) = a.text(8, "name")? {
                            o["name"] = json!(b);
                        }
                        self.series_option(uid, id, *i, &mut |m| drop(m.insert("trendline".into(), o.clone())))?;
                        sub(ChartPart::Trend(*i))
                    }
                    "type" => long(TRENDS.iter().find(|x| t["type"] == x.1).map_or(-4132, |x| x.0)),
                    "displayequation" => boolean(t["showEquation"].as_bool() == Some(true)),
                    "displayrsquared" => boolean(t["showR2"].as_bool() == Some(true)),
                    "order" => long(t["order"].as_i64().unwrap_or(2)),
                    "delete" => {
                        self.series_option(uid, id, *i, &mut |m| drop(m.remove("trendline")))?;
                        nothing()
                    }
                    "format" | "border" => sub(ChartPart::Loose),
                    _ => no(),
                }
            }
            ChartPart::Points(i) => {
                let n = series_values(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles).get(*i).map_or(0, |s| s.2.len());
                match name {
                    "count" => long(n as i64),
                    "item" | "" => sub(ChartPart::Point(*i, (a.need(0, "index")?.to_i32()?.max(1) - 1) as usize)),
                    _ => no(),
                }
            }
            ChartPart::Point(i, _) => match name {
                "datalabel" | "datalabels" => sub(ChartPart::Labels(Some(*i))),
                "select" => nothing(),
                "explosion" => long(0),
                _ => no(),
            },
            ChartPart::Area | ChartPart::Plot => match name {
                "select" | "clear" | "clearformats" => nothing(),
                "name" => text(if *part == ChartPart::Area { "Chart Area" } else { "Plot Area" }),
                "width" | "insidewidth" => double(c.w * PT),
                "height" | "insideheight" => double(c.h * PT),
                "left" | "top" | "insideleft" | "insidetop" => double(0.0),
                _ => no(),
            },
            ChartPart::Format(p) => match name {
                "fill" | "line" => sub(ChartPart::Fill(*p)),
                "textframe2" => sub(ChartPart::TextFormat("all")),
                _ => sub(ChartPart::Loose),
            },
            ChartPart::Fill(p) => match name {
                "forecolor" | "backcolor" => sub(ChartPart::Color(*p)),
                "visible" => long(if self.chart_color(uid, id, *p)?.is_some() { -1 } else { 0 }),
                "solid" => nothing(),
                "weight" => double(line_look(&c, *p, "width").as_f64().unwrap_or(3.0) * PT),
                "dashstyle" => long(DASHES.iter().find(|d| line_look(&c, *p, "dash") == d.1).map_or(1, |d| d.0)),
                "transparency" => double(0.0),
                _ => no(),
            },
            ChartPart::Color(p) => match name {
                "rgb" | "color" | "" => long(self.chart_color(uid, id, *p)?.map_or(0xFFFFFF, |c| rgb_number(&c))),
                "colorindex" => long(self.chart_color(uid, id, *p)?.map_or(-4142, |c| palette_index(&c))),
                "forecolor" => sub(ChartPart::Color(*p)),
                "linestyle" => long(LINE_STYLES.iter().find(|d| line_look(&c, *p, "dash") == d.1).map_or(1, |d| d.0)),
                "weight" => long(match line_look(&c, *p, "width").as_f64().unwrap_or(1.0) {
                    w if w > 3.0 => 4,
                    w if w > 1.5 => -4138,
                    _ => 2,
                }),
                _ => no(),
            },
            ChartPart::Font(k) => self.chart_font(uid, id, &c, k, name),
            ChartPart::TextFormat(k) => match name {
                "font" => sub(ChartPart::Font(k)),
                "textframe2" | "textrange" | "characters" | "paragraphformat" => sub(ChartPart::TextFormat(k)),
                "text" if *k == "title" => text(&c.title),
                _ => sub(ChartPart::Loose),
            },
            ChartPart::Loose => match name {
                "visible" => long(-1),
                "weight" | "transparency" => double(0.75),
                "rgb" | "color" | "colorindex" | "dashstyle" | "style" | "linestyle" => long(0),
                _ => sub(ChartPart::Loose),
            },
            ChartPart::Groups => match name {
                "count" => long(1),
                "item" | "" => sub(ChartPart::Group),
                _ => no(),
            },
            ChartPart::Group => {
                let on = |k: &str| c.extra.get(k) == Some(&json!(true));
                match name {
                    "gapwidth" => long(c.extra.get("gapWidth").and_then(Json::as_f64).unwrap_or(150.0) as i64),
                    "overlap" => long(c.extra.get("overlap").and_then(Json::as_f64).unwrap_or(0.0) as i64),
                    "hasdroplines" => boolean(on("dropLines")),
                    "hashilolines" => boolean(on("hiLowLines")),
                    "hasupdownbars" => boolean(on("upDownBars")),
                    "droplines" | "hilolines" | "upbars" | "downbars" | "serieslines" => sub(ChartPart::Loose),
                    "seriescollection" | "fullseriescollection" => self.chart_call(uid, id, &ChartPart::Chart, name, a),
                    "axisgroup" | "index" => long(1),
                    _ => no(),
                }
            }
        }
    }

    /// Chart.SetElement: the elements the app has.
    fn chart_element(&mut self, uid: u32, id: &str, n: i32) -> Run<()> {
        let labels = |pos: &'static str| json!({ "value": true, "position": pos });
        match n {
            0 => self.edit_chart(uid, id, &mut |c| c.title.clear()),
            1 | 2 => self.edit_chart(uid, id, &mut |c| {
                if c.title.is_empty() {
                    c.title = "Chart Title".into();
                }
            }),
            100..=106 => self.edit_chart(uid, id, &mut |c| c.legend = ["none", "right", "top", "left", "bottom", "right", "left"][n as usize - 100].into()),
            200 => self.edit_chart(uid, id, &mut |c| drop(c.extra.remove("dataLabels"))),
            201..=210 => {
                let v = labels(match n {
                    202 | 210 => "center",
                    203 => "inside",
                    204 | 209 => "outside",
                    207 => "above",
                    208 => "below",
                    _ => "outside",
                });
                self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("dataLabels".into(), v.clone())))
            }
            300 => self.axis_option(uid, id, (false, false), "title", Json::Null),
            301..=305 => self.axis_option(uid, id, (false, false), "title", json!("Axis Title")),
            306 => self.axis_option(uid, id, (true, false), "title", Json::Null),
            307..=311 => self.axis_option(uid, id, (true, false), "title", json!("Axis Title")),
            328 => self.axis_option(uid, id, (true, false), "gridlines", json!(false)),
            329..=331 => self.axis_option(uid, id, (true, false), "gridlines", json!(true)),
            332 => self.axis_option(uid, id, (false, false), "gridlines", json!(false)),
            333..=335 => self.axis_option(uid, id, (false, false), "gridlines", json!(true)),
            _ => Err(not_here(&format!("Chart.SetElement {n}"))),
        }
    }

    fn chart_put(&mut self, uid: u32, id: &str, part: &ChartPart, name: &str, v: Value) -> Run<()> {
        // A range given to a series stays a range.
        let raw = v.clone();
        let v = if matches!((part, name), (ChartPart::Series(_), "values" | "xvalues" | "name")) && v.is_object() { v } else { self.plain(v)? };
        let no = || Err(RtError::no_member(part.type_name(), name));
        let t = || v.to_text().map(|t| t.to_string());
        match part {
            ChartPart::Object if name == "name" => {
                let t = t()?;
                self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("name".into(), json!(t))))
            }
            ChartPart::Object => self.shape_put(uid, id, &Part::Shape, name, v),
            ChartPart::Chart => match name {
                "charttype" => {
                    let n = v.to_i32()? as i64;
                    let k = KINDS.iter().find(|k| k.0 == n).ok_or_else(|| RtError::new(1004))?.1;
                    self.edit_chart(uid, id, &mut |c| c.kind = k.into())
                }
                "hastitle" => {
                    let on = v.to_bool()?;
                    self.edit_chart(uid, id, &mut |c| {
                        if !on {
                            c.title.clear();
                        } else if c.title.is_empty() {
                            c.title = "Chart Title".into();
                        }
                    })
                }
                "haslegend" => {
                    let on = v.to_bool()?;
                    self.edit_chart(uid, id, &mut |c| {
                        if !on {
                            c.legend = "none".into();
                        } else if c.legend == "none" {
                            c.legend = "right".into();
                        }
                    })
                }
                "plotby" => {
                    let rows = v.to_i32()? == 1;
                    self.edit_chart(uid, id, &mut |c| {
                        c.series_in_rows = rows;
                        c.extra.remove("seriesRefs");
                    })
                }
                "hasdatatable" => {
                    let on = v.to_bool()?;
                    self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("dataTable".into(), json!(on))))
                }
                "hasaxis" | "chartstyle" | "chartcolor" | "showallfieldbuttons" | "displayblanksas" | "plotvisibleonly" => Ok(()),
                "name" => {
                    let t = t()?;
                    self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("name".into(), json!(t))))
                }
                _ => no(),
            },
            ChartPart::Title => match name {
                "text" | "caption" | "" => {
                    let t = t()?;
                    self.edit_chart(uid, id, &mut |c| c.title.clone_from(&t))
                }
                "position" | "left" | "top" | "includeinlayout" | "overlay" | "horizontalalignment" | "verticalalignment" => Ok(()),
                _ => no(),
            },
            ChartPart::Legend => match name {
                "position" => {
                    let p = match v.to_i32()? {
                        -4107 => "bottom",
                        -4160 => "top",
                        -4131 => "left",
                        _ => "right",
                    };
                    self.edit_chart(uid, id, &mut |c| c.legend = p.into())
                }
                "left" | "top" | "width" | "height" | "includeinlayout" => Ok(()),
                _ => no(),
            },
            ChartPart::Series(i) => {
                let i = *i;
                match name {
                    "formula" | "formular1c1" | "formulalocal" => {
                        let t = t()?;
                        self.put_series_formula(uid, id, i, &t)
                    }
                    "values" | "xvalues" | "name" => {
                        let r = self.series_ref(uid, &raw)?;
                        let list = if r.is_none() && name != "name" { Some(chartlooks::literal(&raw)?) } else { None };
                        self.settle();
                        let si = self.si(uid)?;
                        let c = self.chart(uid, id)?.clone();
                        let mut refs = series_refs(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles);
                        let o = refs.get_mut(i).ok_or_else(|| RtError::new(424))?;
                        let mut swap = |gone: &str, key: &str, v: Json| {
                            if let Some(m) = o.as_object_mut() {
                                m.remove(gone);
                                m.insert(key.into(), v);
                            }
                        };
                        match (name, r) {
                            ("values", Some(r)) => swap("valuesList", "values", json!(r)),
                            ("values", None) => swap("values", "valuesList", json!(list.unwrap_or_default().iter().map(|v| v.parse::<f64>().map_or(Json::Null, num_json)).collect::<Vec<_>>())),
                            ("xvalues", Some(r)) => swap("catsList", "cats", json!(r)),
                            ("xvalues", None) => swap("cats", "catsList", json!(list.unwrap_or_default())),
                            (_, Some(r)) => {
                                o["nameRef"] = json!(r);
                                if let Some(m) = o.as_object_mut() {
                                    m.remove("name");
                                }
                            }
                            (_, None) => {
                                o["name"] = json!(t()?);
                                if let Some(m) = o.as_object_mut() {
                                    m.remove("nameRef");
                                }
                            }
                        }
                        self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("seriesRefs".into(), json!(refs))))
                    }
                    "charttype" => {
                        let n = v.to_i32()? as i64;
                        let k = KINDS.iter().find(|k| k.0 == n).ok_or_else(|| RtError::new(1004))?.1;
                        let base = if k.starts_with("line") { "line" } else if k.starts_with("area") { "area" } else if k.starts_with("column") { "column" } else { return Err(not_here("Series.ChartType of this kind")) };
                        let old = self.chart(uid, id)?.kind.clone();
                        if old != "combo" {
                            // Every series keeps the type it had.
                            let si = self.si(uid)?;
                            let c = self.chart(uid, id)?.clone();
                            let n = series_values(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles).len();
                            let was = if old.starts_with("line") { "line" } else if old.starts_with("area") { "area" } else { "column" };
                            for j in 0..n {
                                self.series_option(uid, id, j, &mut |m| {
                                    m.entry("type").or_insert(json!(was));
                                })?;
                            }
                            self.edit_chart(uid, id, &mut |c| c.kind = "combo".into())?;
                        }
                        self.series_option(uid, id, i, &mut |m| drop(m.insert("type".into(), json!(base))))
                    }
                    "axisgroup" => {
                        let on = v.to_i32()? == 2;
                        self.series_option(uid, id, i, &mut |m| drop(m.insert("secondary".into(), json!(on))))
                    }
                    "smooth" => {
                        let on = v.to_bool()?;
                        self.series_option(uid, id, i, &mut |m| drop(m.insert("smooth".into(), json!(on))))
                    }
                    "markerstyle" => {
                        let on = v.to_i32()? != -4142;
                        self.series_option(uid, id, i, &mut |m| drop(m.insert("marker".into(), json!(on))))
                    }
                    "hasdatalabels" => {
                        let on = v.to_bool()?;
                        self.edit_chart(uid, id, &mut |c| {
                            if on {
                                c.extra.insert("dataLabels".into(), json!({ "value": true }));
                            } else {
                                c.extra.remove("dataLabels");
                            }
                        })
                    }
                    "markersize" | "markerbackgroundcolor" | "markerforegroundcolor" | "markerbackgroundcolorindex" | "markerforegroundcolorindex" | "gapwidth" | "overlap" | "invertifnegative" | "plotorder" | "explosion" | "shadow" => Ok(()),
                    _ => no(),
                }
            }
            ChartPart::Axis(value, second) => {
                let ax = (*value, *second);
                let (k, x) = match name {
                    "hastitle" => {
                        let had = self.chart(uid, id)?.extra.get("axes").is_some_and(|x| x[axis_key(ax)]["title"].as_str().is_some_and(|t| !t.is_empty()));
                        match (v.to_bool()?, had) {
                            (true, false) => ("title", json!("Axis Title")),
                            (false, _) => ("title", Json::Null),
                            _ => return Ok(()),
                        }
                    }
                    "minimumscale" => ("min", num_json(v.to_f64()?)),
                    "maximumscale" => ("max", num_json(v.to_f64()?)),
                    "majorunit" => ("major", num_json(v.to_f64()?)),
                    "minimumscaleisauto" | "maximumscaleisauto" | "majorunitisauto" => {
                        if !v.to_bool()? {
                            return Ok(());
                        }
                        (if name.starts_with("min") { "min" } else if name.starts_with("max") { "max" } else { "major" }, Json::Null)
                    }
                    "reverseplotorder" => ("reverse", json!(v.to_bool()?)),
                    "scaletype" => ("log", if v.to_i32()? == -4133 { json!(10) } else { Json::Null }),
                    "hasmajorgridlines" => ("gridlines", json!(v.to_bool()?)),
                    "numberformat" => ("numFmt", json!(t()?)),
                    "ticklabelposition" => ("hidden", json!(v.to_i32()? == -4142)),
                    "hasminorgridlines" | "majortickmark" | "minortickmark" | "minorunit" | "orientation" | "numberformatlinked" | "categorytype" | "ticklabelspacing" | "crosses" | "crossesat" | "offset" => return Ok(()),
                    _ => return no(),
                };
                self.axis_option(uid, id, ax, k, x)
            }
            ChartPart::AxisTitle(value, second) => match name {
                "text" | "caption" | "" => {
                    let t = t()?;
                    self.axis_option(uid, id, (*value, *second), "title", json!(t))
                }
                "orientation" => Ok(()),
                _ => no(),
            },
            ChartPart::Labels(_) => {
                let (k, x) = match name {
                    "showvalue" => ("value", json!(v.to_bool()?)),
                    "showcategoryname" => ("category", json!(v.to_bool()?)),
                    "showseriesname" => ("series", json!(v.to_bool()?)),
                    "showpercentage" => ("percent", json!(v.to_bool()?)),
                    "numberformat" => ("numFmt", json!(t()?)),
                    "position" => (
                        "position",
                        json!(match v.to_i32()? {
                            -4108 => "center",
                            3 | 4 => "inside",
                            0 => "above",
                            1 => "below",
                            _ => "outside",
                        }),
                    ),
                    "showlegendkey" | "separator" | "showbubblesize" | "orientation" => return Ok(()),
                    _ => return no(),
                };
                self.edit_chart(uid, id, &mut |c| {
                    let d = c.extra.entry("dataLabels").or_insert_with(|| json!({ "value": true }));
                    if !d.is_object() {
                        *d = json!({ "value": true });
                    }
                    d[k] = x.clone();
                })
            }
            ChartPart::Trend(i) | ChartPart::Trends(i) => {
                let (k, x) = match name {
                    "type" => {
                        let n = v.to_i32()? as i64;
                        ("type", json!(TRENDS.iter().find(|t| t.0 == n).ok_or_else(|| RtError::new(5))?.1))
                    }
                    "displayequation" => ("showEquation", json!(v.to_bool()?)),
                    "displayrsquared" => ("showR2", json!(v.to_bool()?)),
                    "order" => ("order", num_json(v.to_f64()?)),
                    "period" => ("period", num_json(v.to_f64()?)),
                    "forward" | "forward2" => ("forward", num_json(v.to_f64()?)),
                    "backward" | "backward2" => ("backward", num_json(v.to_f64()?)),
                    "name" => ("name", json!(t()?)),
                    _ => return no(),
                };
                self.series_option(uid, id, *i, &mut |m| {
                    let o = m.entry("trendline").or_insert_with(|| json!({ "type": "linear" }));
                    o[k] = x.clone();
                })
            }
            ChartPart::Fill(p) => match name {
                "visible" => {
                    if !v.to_bool()? {
                        self.set_chart_color(uid, id, *p, None)?;
                    }
                    Ok(())
                }
                "weight" => {
                    let w = v.to_f64()? / PT;
                    self.put_line_look(uid, id, *p, "width", num_json((w * 100.0).round() / 100.0))
                }
                "dashstyle" => {
                    let n = v.to_i32()? as i64;
                    self.put_line_look(uid, id, *p, "dash", json!(DASHES.iter().find(|d| d.0 == n).map_or("dash", |d| d.1)))
                }
                "forecolor" => self.chart_put(uid, id, &ChartPart::Color(*p), "rgb", v),
                "transparency" | "style" => Ok(()),
                _ => no(),
            },
            ChartPart::Color(p) => {
                let c = match name {
                    "linestyle" => {
                        let n = v.to_i32()? as i64;
                        if let (-4142, Paint::Grid(a, b)) = (n, *p) {
                            return self.axis_option(uid, id, (a, b), "gridlines", json!(false));
                        }
                        return self.put_line_look(uid, id, *p, "dash", json!(LINE_STYLES.iter().find(|d| d.0 == n).map_or("solid", |d| d.1)));
                    }
                    "weight" => {
                        let w = match v.to_i32()? {
                            4 => 4.0,
                            -4138 => 2.5,
                            _ => 1.0,
                        };
                        return self.put_line_look(uid, id, *p, "width", json!(w));
                    }
                    "rgb" | "color" | "" => Some(hex_color(v.to_whole(i64::MIN, i64::MAX)?)),
                    "colorindex" => match v.to_i32()? as i64 {
                        n @ 1..=56 => Some(palette_hex(n)?),
                        _ => None,
                    },
                    "objectthemecolor" | "themecolor" | "schemecolor" => {
                        let scheme = el::scheme_of(v.to_i32()? as i64).ok_or_else(|| RtError::new(380))?;
                        let theme = serde_json::to_value(&sheetcore::shapes::slide_theme(&self.wb.doc).colors).unwrap_or_default();
                        theme[scheme].as_str().map(String::from)
                    }
                    "tintandshade" | "brightness" | "pattern" | "transparency" => return Ok(()),
                    _ => return no(),
                };
                self.set_chart_color(uid, id, *p, c)
            }
            ChartPart::Font(k) => self.put_chart_font(uid, id, k, name, &v),
            ChartPart::Group => {
                let (k, x) = match name {
                    "gapwidth" => ("gapWidth", num_json(v.to_f64()?.clamp(0.0, 500.0))),
                    "overlap" => ("overlap", num_json(v.to_f64()?.clamp(-100.0, 100.0))),
                    "hasdroplines" => ("dropLines", json!(v.to_bool()?)),
                    "hashilolines" => ("hiLowLines", json!(v.to_bool()?)),
                    "hasupdownbars" => ("upDownBars", json!(v.to_bool()?)),
                    "varybycategories" | "hasserieslines" | "firstsliceangle" | "doughnutholesize" => return Ok(()),
                    _ => return no(),
                };
                self.edit_chart(uid, id, &mut |c| drop(c.extra.insert(k.into(), x.clone())))
            }
            ChartPart::TextFormat(_) | ChartPart::Loose | ChartPart::Format(_) | ChartPart::Gridlines(..) => Ok(()),
            ChartPart::Point(..) if matches!(name, "explosion" | "markerstyle" | "markersize" | "hasdatalabel") => Ok(()),
            ChartPart::Plot | ChartPart::Area if matches!(name, "left" | "top" | "width" | "height" | "insideleft" | "insidetop" | "insidewidth" | "insideheight" | "roundedcorners") => Ok(()),
            _ => no(),
        }
    }

    // ───────────────────────── shapes

    pub(super) fn add_shape(&mut self, uid: u32, mut el: El, word: &str) -> Run<Outcome> {
        let si = self.si(uid)?;
        el.id = self.free_id(si, 's');
        let used = self.drawn(si);
        el.name = (used.len() + 1..).map(|n| format!("{word} {n}")).find(|n| !used.iter().any(|u| u.1 == *n)).unwrap_or_default();
        let id = el.id.clone();
        let z = sheetcore::shapes::stack(&self.wb.doc.sheets[si]).iter().map(|s| s.z).fold(0.0, f64::max);
        let s = Shape { el, z, ..Default::default() };
        self.op(json!({ "op": "shapes", "sheet": si, "set": [s] }))?;
        give(Node::Shape(uid, id, Part::Shape))
    }

    fn add_control(&mut self, uid: u32, kind: &str, b: (f64, f64, f64, f64)) -> Run<Outcome> {
        let si = self.si(uid)?;
        let id = self.free_id(si, 'k');
        let n = self.wb.doc.sheets[si].misc.controls.len() + 1;
        let caption = match kind {
            "button" => format!("Button {n}"),
            "checkbox" => format!("Check Box {n}"),
            "option" => format!("Option Button {n}"),
            "group" => format!("Group Box {n}"),
            "label" => format!("Label {n}"),
            _ => String::new(),
        };
        let c = Control { id: id.clone(), kind: kind.into(), x: b.0 / PT, y: b.1 / PT, w: b.2 / PT, h: b.3 / PT, caption, ..Default::default() };
        self.op(json!({ "op": "control", "sheet": si, "id": id, "control": c }))?;
        give(Node::Shape(uid, id, Part::Shape))
    }

    fn shapes_call(&mut self, uid: u32, name: &str, a: Args) -> Run<Outcome> {
        let si = self.si(uid)?;
        let list = self.drawn(si);
        let box4 = |i: usize| -> Run<(f64, f64, f64, f64)> { Ok((a.need(i, "left")?.to_f64()?, a.need(i + 1, "top")?.to_f64()?, a.need(i + 2, "width")?.to_f64()?, a.need(i + 3, "height")?.to_f64()?)) };
        match name {
            "count" => long(list.len() as i64),
            "item" | "" | "range" => {
                let v = match a.need(0, "index")? {
                    Value::Array(x) if x.data.len() == 1 => x.data[0].clone(),
                    Value::Array(x) => {
                        let mut ids = Vec::new();
                        for v in &x.data {
                            let v = self.plain(v.clone())?;
                            ids.push(self.drawn_id(&list, &v)?);
                        }
                        return give(Node::Shape(uid, ids.join(objects::JOIN), Part::Shape));
                    }
                    v => self.plain(v)?,
                };
                let id = self.drawn_id(&list, &v)?;
                give(Node::Shape(uid, id, Part::Shape))
            }
            "addshape" => {
                let shape = el::shape_name(a.need(0, "type")?.to_i32()? as i64)?;
                let (x, y, w, h) = box4(1)?;
                let el = El {
                    kind: "shape".into(), x, y, w, h, shape: Some(shape.into()),
                    fill: Some(Fill::Solid { color: self.accent(), alpha: 1.0, scheme: Some("accent1".into()) }),
                    line: Some(Line { color: "#2f528f".into(), width: 1.0, ..Default::default() }),
                    text: Some(TextBody { v_align: "middle".into(), paragraphs: vec![Para { align: "center".into(), runs: vec![TextRun { size: 11.0, color: "#ffffff".into(), ..Default::default() }], ..Default::default() }], ..Default::default() }),
                    ..Default::default()
                };
                let word = match shape {
                    "rect" => "Rectangle",
                    "ellipse" => "Oval",
                    "roundRect" => "Rounded Rectangle",
                    _ => "Shape",
                };
                self.add_shape(uid, el, word)
            }
            "addtextbox" | "addlabel" => {
                let (x, y, w, h) = box4(1)?;
                let vertical = a.need(0, "orientation")?.to_i32()? != 1;
                let plain = name == "addlabel";
                let el = El {
                    kind: "text".into(), x, y, w, h,
                    fill: (!plain).then(|| Fill::solid("#ffffff")),
                    line: (!plain).then(|| Line { color: "#bcbcbc".into(), width: 0.75, ..Default::default() }),
                    text: Some(TextBody { vertical, paragraphs: vec![Para { runs: vec![TextRun { size: 11.0, color: "#000000".into(), ..Default::default() }], ..Default::default() }], ..Default::default() }),
                    ..Default::default()
                };
                self.add_shape(uid, el, "TextBox")
            }
            "addline" | "addconnector" => {
                let o = usize::from(name == "addconnector");
                let n = |i: usize, k: &str| -> Run<f64> { a.need(i + o, k)?.to_f64() };
                let (x1, y1, x2, y2) = (n(0, "beginx")?, n(1, "beginy")?, n(2, "endx")?, n(3, "endy")?);
                let el = El { kind: "line".into(), x: x1.min(x2), y: y1.min(y2), w: (x2 - x1).abs(), h: (y2 - y1).abs(), flip_h: x2 < x1, flip_v: y2 < y1, line: Some(Line { color: self.accent(), width: 1.0, scheme: Some("accent1".into()), ..Default::default() }), ..Default::default() };
                self.add_shape(uid, el, "Straight Connector")
            }
            "addformcontrol" => {
                let n = a.need(0, "type")?.to_i32()? as i64;
                let kind = CONTROLS.iter().find(|c| c.1 == n).ok_or_else(|| RtError::new(5))?.2;
                let b = box4(1)?;
                self.add_control(uid, kind, b)
            }
            "addchart" | "addchart2" => {
                let o = usize::from(name == "addchart2");
                let kind = a.int(o, if o == 1 { "xlcharttype" } else { "type" })?.unwrap_or(51);
                let d = |i: usize, k: &str, v: f64| -> Run<f64> { Ok(a.num(i + o, k)?.unwrap_or(v)) };
                let at = (d(1, "left", 120.0)?, d(2, "top", 60.0)?, d(3, "width", 360.0)?, d(4, "height", 216.0)?);
                let id = self.add_chart(uid, kind, at)?;
                give(Node::Shape(uid, id, Part::Shape))
            }
            "addpicture" | "addpicture2" => {
                let path = a.text(0, "filename")?.ok_or_else(|| RtError::new(449))?;
                let place = [a.num(3, "left")?, a.num(4, "top")?, a.num(5, "width")?, a.num(6, "height")?];
                self.ask_picture(uid, &path, place)
            }
            "buildfreeform" => {
                let (x, y) = (a.need(1, "x1")?.to_f64()?, a.need(2, "y1")?.to_f64()?);
                give(Node::Freeform(uid, crate::freeform::Path::start(x, y)))
            }
            "addpolyline" | "addcurve" => {
                let Value::Array(x) = a.need(0, "safearrayofpoints")? else { return Err(RtError::new(13)) };
                let el = crate::freeform::from_points(&x, name == "addcurve")?;
                let el = El { line: Some(Line { color: self.accent(), width: 1.0, scheme: Some("accent1".into()), ..Default::default() }), ..el };
                self.add_shape(uid, el, "Freeform")
            }
            "addtexteffect" => {
                let el = crate::freeform::text_effect(&a, &self.accent())?;
                self.add_shape(uid, el, "WordArt")
            }
            "addoleobject" => self.ask_file(uid, &a),
            "addmediaobject" => Err(not_here(&format!("Shapes.{name}"))),
            "selectall" => nothing(),
            "parent" => give(Node::Sheet(uid)),
            _ => Err(RtError::no_member("Shapes", name)),
        }
    }

    pub(super) fn accent(&self) -> String {
        sheetcore::misc::theme_color(&sheetcore::misc::theme(&self.wb.doc), "4").unwrap_or_else(|| COLORS[0].into())
    }

    pub(super) fn shape_call(&mut self, uid: u32, id: &str, part: &Part, name: &str, a: Args) -> Run<Outcome> {
        let si = self.si(uid)?;
        if id.contains(objects::JOIN) {
            return self.many_call(uid, id, part, name, a);
        }
        let t = self.thing(si, id)?;
        let mut e = t.el();
        let before = e.clone();
        let args = self.plain_args(&a)?;
        if matches!(t, Thing::Control(_) | Thing::Chart(_)) && *part == Part::Shape && matches!(name, "type" | "name" | "autoshapetype") {
            return match (&t, name) {
                (_, "name") => text(&self.drawn(si).into_iter().find(|x| x.0 == id).map_or(String::new(), |x| x.1)),
                (Thing::Chart(_), "type") => long(3),
                (_, "type") => long(8),
                _ => long(-2),
            };
        }
        if *part == Part::Shape && name == "name" {
            return text(&self.drawn(si).into_iter().find(|x| x.0 == id).map_or(String::new(), |x| x.1));
        }
        match el::call(&mut e, part, name, &args)? {
            Got::Value(v) => {
                if e != before {
                    self.keep(si, t, e)?;
                }
                return done(v);
            }
            Got::Part(p) => {
                if e != before {
                    self.keep(si, t, e)?;
                }
                return give(Node::Shape(uid, id.to_string(), p));
            }
            Got::Other => {}
        }
        match name {
            "" => text(&before.name),
            "id" => long(self.drawn(si).iter().position(|x| x.0 == id).map_or(0, |i| i as i64 + 1)),
            "count" => long(1),
            "item" => give(Node::Shape(uid, id.to_string(), Part::Shape)),
            "parent" => give(Node::Sheet(uid)),
            "chart" if matches!(t, Thing::Chart(_)) => give(Node::Chart(uid, id.to_string(), ChartPart::Chart)),
            "select" | "activate" => {
                if matches!(t, Thing::Chart(_)) {
                    self.active_chart = Some((uid, id.to_string()));
                }
                self.picked_shape = Some((uid, id.to_string()));
                nothing()
            }
            "copy" | "cut" => {
                self.copy_objects(uid, &[id.to_string()])?;
                if name == "cut" { self.shape_call(uid, id, &Part::Shape, "delete", Args::default()) } else { nothing() }
            }
            "copypicture" => self.copy_picture(uid, id, None),
            "group" | "regroup" => Err(RtError::say(1004, "A group needs two shapes or more.", "그룹에는 도형이 둘 이상 필요합니다.")),
            "ungroup" => self.ungroup(uid, id),
            "groupitems" => self.group_items(uid, id, a),
            "delete" => {
                let op = match t {
                    Thing::Inside(mut s, _) => {
                        fn without(list: &mut Vec<El>, id: &str) {
                            list.retain(|e| e.id != id);
                            list.iter_mut().for_each(|e| without(&mut e.children, id));
                        }
                        without(&mut s.el.children, id);
                        json!({ "op": "shapes", "sheet": si, "set": [*s] })
                    }
                    Thing::Shape(_) => json!({ "op": "shapes", "sheet": si, "remove": [id] }),
                    Thing::Image(_) => json!({ "op": "image", "sheet": si, "id": id, "image": null }),
                    Thing::Chart(_) => json!({ "op": "chart", "sheet": si, "id": id, "chart": null }),
                    Thing::Control(_) => json!({ "op": "control", "sheet": si, "id": id, "control": null }),
                };
                self.op(op)?;
                nothing()
            }
            "duplicate" => {
                let new = self.free_id(si, 'd');
                let mut op = match t {
                    Thing::Inside(..) => return Err(not_here("Duplicate in a group")),
                    Thing::Shape(mut s) => {
                        s.el.id.clone_from(&new);
                        (s.el.x, s.el.y) = (s.el.x + 12.0, s.el.y + 12.0);
                        let mut n = 0;
                        for c in &mut s.el.children {
                            c.walk_mut(&mut |x| {
                                n += 1;
                                x.id = format!("{new}-{n}");
                                (x.x, x.y) = (x.x + 12.0, x.y + 12.0);
                            });
                        }
                        s.el.name.clear();
                        return self.op(json!({ "op": "shapes", "sheet": si, "set": [*s] })).and_then(|_| give(Node::Shape(uid, new, Part::Shape)));
                    }
                    Thing::Image(i) => json!({ "op": "image", "image": *i }),
                    Thing::Chart(c) => json!({ "op": "chart", "chart": *c }),
                    Thing::Control(c) => json!({ "op": "control", "control": *c }),
                };
                let k = op["op"].as_str().unwrap_or("").to_string();
                op["sheet"] = json!(si);
                op["id"] = json!(new);
                op[&k]["id"] = json!(new);
                op[&k]["x"] = json!(op[&k]["x"].as_f64().unwrap_or(0.0) + 16.0);
                op[&k]["y"] = json!(op[&k]["y"].as_f64().unwrap_or(0.0) + 16.0);
                if let Some(m) = op[&k].as_object_mut() {
                    m.remove("name");
                }
                self.op(op)?;
                give(Node::Shape(uid, new, Part::Shape))
            }
            "zorder" => {
                let cmd = args.need(0, "zordercmd")?.to_i32()?;
                if let Thing::Image(mut i) = t {
                    let z = sheetcore::shapes::stack(&self.wb.doc.sheets[si]);
                    let z = z.iter().map(|x| x.z);
                    let z = if matches!(cmd, 0 | 2) { z.fold(0.0, f64::max) + 1.0 } else { z.fold(0.0, f64::min) - 1.0 };
                    i.extra.insert("z".into(), json!(z));
                    self.op(json!({ "op": "image", "sheet": si, "id": id, "image": *i }))?;
                    return nothing();
                }
                let Thing::Shape(mut s) = t else { return nothing() };
                let mut list: Vec<String> = self.wb.doc.sheets[si].shapes.iter().map(|x| x.el.id.clone()).collect();
                let at = list.iter().position(|x| x == id).unwrap_or(0);
                let x = list.remove(at);
                let to = match cmd {
                    0 => list.len(),
                    1 => 0,
                    2 => (at + 1).min(list.len()),
                    _ => at.saturating_sub(1),
                };
                list.insert(to, x);
                let z = self.wb.doc.sheets[si].shapes.iter().map(|x| x.z);
                s.z = if cmd == 0 { z.fold(0.0, f64::max) } else if cmd == 1 { z.fold(0.0, f64::min) } else { s.z };
                self.op(json!({ "op": "shapes", "sheet": si, "set": [*s], "order": list }))?;
                nothing()
            }
            "zorderposition" => long(self.drawn(si).iter().position(|x| x.0 == id).map_or(0, |i| i as i64 + 1)),
            "topleftcell" | "bottomrightcell" => {
                let g = sheetcore::shapes::Grid::of(&self.wb.doc.sheets[si]);
                let (x, y) = if name == "topleftcell" { (before.x, before.y) } else { (before.x + before.w, before.y + before.h) };
                let (c, r) = (g.cols().locate(x / PT).0, g.rows().locate(y / PT).0);
                done(self.cell_at(uid, r, c))
            }
            "placement" => long(match &t {
                Thing::Shape(s) if s.anchor == "oneCell" => 2,
                Thing::Shape(s) if s.anchor == "absolute" => 3,
                Thing::Image(i) if sheetcore::shapes::image_anchor(i) == "oneCell" => 2,
                _ => 1,
            }),
            "onaction" => match &t {
                Thing::Control(c) => text(c.macro_name.as_deref().unwrap_or("")),
                Thing::Chart(c) => text(c.extra.get("macro").and_then(Json::as_str).unwrap_or("")),
                _ => text(before.link.as_deref().and_then(|l| l.strip_prefix(sheetcore::shapes::MACRO)).unwrap_or("")),
            },
            "caption" | "text" if matches!(t, Thing::Control(_)) => self.shape_call(uid, id, &Part::Frame, "textrange", Args::default()).and_then(|_| text(&before.text.as_ref().map(|t| crate::textrange::text_of(t, 0, text_len(t))).unwrap_or_default())),
            "characters" if before.text.is_some() => self.shape_call(uid, id, &Part::Frame, name, a),
            "progid" if before.kind == "object" => {
                let data = before.src.as_deref().and_then(slidecore::util::parse_data_url).map(|x| x.1).unwrap_or_default();
                text(&slidecore::embed::part(&before.file, &data).map(|p| p.prog).unwrap_or_default())
            }
            "controlformat" | "oleformat" | "object" => give(Node::Shape(uid, id.to_string(), Part::Shape)),
            "value" | "listindex" | "linkedcell" | "listfillrange" | "min" | "max" | "smallchange" | "largechange" | "formcontroltype" | "dropdownlines" => {
                let Thing::Control(c) = &t else { return Err(RtError::no_member("Shape", name)) };
                let linked = match &c.link {
                    Some(l) => {
                        let r = self.parse_ref(uid, l)?.first();
                        self.read_cell(si, r.r1, r.c1).as_num()
                    }
                    None => c.value,
                };
                match name {
                    "value" | "listindex" => long(match (c.kind.as_str(), linked.unwrap_or(0.0) as i64) {
                        ("checkbox" | "option", 0) => -4146,
                        (_, n) => n,
                    }),
                    "linkedcell" => text(c.link.as_deref().unwrap_or("")),
                    "listfillrange" => text(c.range.as_deref().unwrap_or("")),
                    "min" => double(c.min.unwrap_or(0.0)),
                    "max" => double(c.max.unwrap_or(100.0)),
                    "smallchange" => double(c.step.unwrap_or(1.0)),
                    "largechange" => double(c.page.unwrap_or(10.0)),
                    "dropdownlines" => long(c.lines.unwrap_or(8) as i64),
                    _ => long(CONTROLS.iter().find(|k| k.2 == c.kind).map_or(0, |k| k.1)),
                }
            }
            "pickup" | "apply" | "threed" | "nodes" => Err(not_here(&format!("Shape.{name}"))),
            _ => Err(RtError::no_member("Shape", name)),
        }
    }

    pub(super) fn shape_put(&mut self, uid: u32, id: &str, part: &Part, name: &str, v: Value) -> Run<()> {
        let si = self.si(uid)?;
        if id.contains(objects::JOIN) {
            for id in id.split(objects::JOIN) {
                self.shape_put(uid, id, part, name, v.clone())?;
            }
            return Ok(());
        }
        let mut t = self.thing(si, id)?;
        let mut e = t.el();
        let theme = sheetcore::shapes::slide_theme(&self.wb.doc);
        // A control's and a shape's own text.
        let (part, name) = match (part, name) {
            (Part::Shape, "caption" | "text") => (Part::Text(0, usize::MAX), "text"),
            (p, n) => (p.clone(), n),
        };
        if el::put(&mut e, &part, name, &v, &theme)? {
            return self.keep(si, t, e);
        }
        match (name, &mut t) {
            ("placement", Thing::Shape(s)) => {
                s.anchor = match v.to_i32()? {
                    2 => "oneCell",
                    3 => "absolute",
                    _ => "",
                }
                .into();
                self.keep(si, t, e)
            }
            ("placement" | "printobject" | "locked" | "onaction", Thing::Shape(_) | Thing::Image(_) | Thing::Chart(_)) if name != "onaction" => Ok(()),
            ("onaction", Thing::Control(c)) => {
                let m = macro_word(&v)?;
                c.macro_name = (!m.is_empty()).then_some(m);
                self.keep(si, t, e)
            }
            ("onaction", Thing::Chart(c)) => {
                let m = macro_word(&v)?;
                if m.is_empty() {
                    c.extra.remove("macro");
                } else {
                    c.extra.insert("macro".into(), json!(m));
                }
                self.keep(si, t, e)
            }
            ("onaction", _) => {
                let m = macro_word(&v)?;
                let had = e.link.as_deref().is_some_and(|l| l.starts_with(sheetcore::shapes::MACRO));
                if !m.is_empty() {
                    e.link = Some(format!("{}{m}", sheetcore::shapes::MACRO));
                } else if had {
                    e.link = None;
                }
                self.keep(si, t, e)
            }
            ("value" | "listindex", Thing::Control(c)) => {
                let n = match v.to_i32()? {
                    -4146 => 0.0,
                    n => n as f64,
                };
                match c.link.clone() {
                    Some(l) => {
                        let r = self.parse_ref(uid, &l)?;
                        let at = self.si(r.sheet)?;
                        let t = match c.kind.as_str() {
                            "checkbox" => if n != 0.0 { "TRUE" } else { "FALSE" }.to_string(),
                            _ => num_input(n),
                        };
                        self.write_cell(at, r.first().r1, r.first().c1, &t)
                    }
                    None => {
                        c.value = Some(n);
                        self.keep(si, t, e)
                    }
                }
            }
            (_, Thing::Control(c)) => {
                let text = || v.to_text().map(|t| t.trim_start_matches('=').to_string()).map(|t| (!t.is_empty()).then_some(t));
                match name {
                    "linkedcell" => c.link = text()?,
                    "listfillrange" => c.range = text()?,
                    "min" => c.min = Some(v.to_f64()?),
                    "max" => c.max = Some(v.to_f64()?),
                    "smallchange" => c.step = Some(v.to_f64()?),
                    "largechange" => c.page = Some(v.to_f64()?),
                    "dropdownlines" => c.lines = Some(v.to_whole(1, 1000)? as u32),
                    "printobject" | "locked" | "placement" | "display3dshading" => return Ok(()),
                    _ => return Err(RtError::no_member("Shape", name)),
                }
                self.keep(si, t, e)
            }
            _ => Err(RtError::no_member("Shape", name)),
        }
    }

    pub(super) fn drawing_call(&mut self, n: &Node, name: &str, a: Args, access: Access) -> Run<Outcome> {
        let _ = access;
        match n {
            Node::Freeform(u, p) => match name {
                "addnodes" => {
                    p.call_add(&a)?;
                    nothing()
                }
                "converttoshape" => {
                    let el = p.shape()?;
                    let (accent, scheme) = (self.accent(), Some("accent1".to_string()));
                    let el = El { fill: el.fill.as_ref().filter(|f| !f.is_none()).map(|_| Fill::Solid { color: accent, alpha: 1.0, scheme }), line: Some(Line { color: "#2f528f".into(), width: 1.0, ..Default::default() }), ..el };
                    self.add_shape(*u, el, "Freeform")
                }
                _ => Err(RtError::no_member("FreeformBuilder", name)),
            },
            Node::Pictures(u) => {
                let si = self.si(*u)?;
                let list: Vec<(String, String)> = self.drawn(si).into_iter().filter(|x| self.wb.doc.sheets[si].images.iter().any(|i| i.id == x.0)).collect();
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        let id = self.drawn_id(&list, &v)?;
                        give(Node::Shape(*u, id, Part::Shape))
                    }
                    "insert" => {
                        let path = a.text(0, "filename")?.ok_or_else(|| RtError::new(449))?;
                        self.ask_picture(*u, &path, [None; 4])
                    }
                    "paste" => {
                        self.paste_objects(*u, None)?;
                        nothing()
                    }
                    "delete" => {
                        let ops = list.iter().map(|x| json!({ "op": "image", "sheet": si, "id": x.0, "image": null })).collect();
                        self.op_list(ops)?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Pictures", name)),
                }
            }
            Node::Files(u) => {
                let si = self.si(*u)?;
                let list: Vec<(String, String)> = self.drawn(si).into_iter().filter(|x| self.wb.doc.sheets[si].shapes.iter().any(|s| s.el.id == x.0 && s.el.kind == "object")).collect();
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        let id = self.drawn_id(&list, &v)?;
                        give(Node::Shape(*u, id, Part::Shape))
                    }
                    "add" => self.ask_file(*u, &a),
                    "delete" => {
                        self.op(json!({ "op": "shapes", "sheet": si, "remove": list.iter().map(|x| &x.0).collect::<Vec<_>>() }))?;
                        nothing()
                    }
                    "parent" => give(Node::Sheet(*u)),
                    _ => Err(RtError::no_member("OLEObjects", name)),
                }
            }
            Node::Shapes(u) => self.shapes_call(*u, name, a),
            Node::Shape(u, id, p) => self.shape_call(*u, id, p, name, a),
            Node::Chart(u, id, p) => self.chart_call(*u, id, p, name, a),
            Node::Controls(u, kind) => {
                let si = self.si(*u)?;
                let list = self.controls(si, kind);
                match name {
                    "count" => long(list.len() as i64),
                    "add" => {
                        let b = (a.need(0, "left")?.to_f64()?, a.need(1, "top")?.to_f64()?, a.need(2, "width")?.to_f64()?, a.need(3, "height")?.to_f64()?);
                        self.add_control(*u, kind, b)
                    }
                    "item" | "" => {
                        let id = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) => list.get(i),
                            Which::Name(n) => list.iter().find(|x| x.1.to_lowercase() == n),
                        };
                        give(Node::Shape(*u, id.ok_or_else(|| RtError::new(1004))?.0.clone(), Part::Shape))
                    }
                    "delete" => {
                        let ops = list.iter().map(|x| json!({ "op": "control", "sheet": si, "id": x.0, "control": null })).collect();
                        self.op_list(ops)?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Controls", name)),
                }
            }
            Node::Charts(u) => {
                let si = self.si(*u)?;
                let charts = &self.wb.doc.sheets[si].charts;
                match name {
                    "count" => long(charts.len() as i64),
                    "item" | "" => {
                        let i = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) if i < self.wb.doc.sheets[si].charts.len() => i,
                            Which::Name(n) => (0..self.wb.doc.sheets[si].charts.len()).find(|i| chart_name(&self.wb.doc.sheets[si].charts, *i).to_lowercase() == n).ok_or_else(|| RtError::new(1004))?,
                            _ => return Err(RtError::new(1004)),
                        };
                        give(Node::Chart(*u, self.wb.doc.sheets[si].charts[i].id.clone(), ChartPart::Object))
                    }
                    "add" => {
                        let at = (a.need(0, "left")?.to_f64()?, a.need(1, "top")?.to_f64()?, a.need(2, "width")?.to_f64()?, a.need(3, "height")?.to_f64()?);
                        let id = self.add_chart(*u, 51, at)?;
                        self.active_chart = Some((*u, id.clone()));
                        give(Node::Chart(*u, id, ChartPart::Object))
                    }
                    "delete" => {
                        let ops = charts.iter().map(|c| json!({ "op": "chart", "sheet": si, "id": c.id, "chart": null })).collect();
                        self.op_list(ops)?;
                        nothing()
                    }
                    "parent" => give(Node::Sheet(*u)),
                    _ => Err(RtError::no_member("ChartObjects", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn drawing_put(&mut self, n: &Node, name: &str, a: Args, v: Value) -> Run<()> {
        match n {
            Node::Chart(u, id, ChartPart::Chart) if !a.is_empty() && name == "hasaxis" => {
                let ax = (a.int(0, "index1")?.unwrap_or(1) == 2, a.int(1, "index2")?.unwrap_or(1) == 2);
                let on = v.to_bool()?;
                self.axis_option(*u, id, ax, "hidden", if on { Json::Null } else { json!(true) })
            }
            Node::Shape(u, id, p) if !a.is_empty() && (matches!(p, Part::Adjust(_)) || name == "adjustments") => {
                let i = a.need(0, "index")?.to_i32()?.max(1) as usize;
                let v = self.plain(v)?;
                self.shape_put(*u, id, &Part::Adjust(i), "", v)
            }
            Node::Chart(u, id, p) => self.chart_put(*u, id, p, name, v),
            Node::Shape(u, id, p) => {
                let v = self.plain(v)?;
                self.shape_put(*u, id, p, name, v)
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    /// ActiveChart: the chart made or chosen last.
    pub(super) fn active_chart_node(&self) -> Value {
        match &self.active_chart {
            Some((u, id)) if self.chart_at(*u, id).is_ok() => wrap(Node::Chart(*u, id.clone(), ChartPart::Chart)),
            _ => Value::Object(None),
        }
    }
}

/// Charts without axes, whose points have the colours.
fn is_round(kind: &str) -> bool {
    matches!(kind, "pie" | "pieExploded" | "doughnut" | "treemap" | "sunburst")
}
/// Line styles by the two numberings of the object model.
const DASHES: &[(i64, &str)] = &[(1, "solid"), (4, "dash"), (3, "dot"), (5, "dashDot"), (2, "dot"), (6, "dashDot"), (7, "dash"), (8, "dashDot"), (10, "dash"), (11, "dot"), (12, "dashDot")];
const LINE_STYLES: &[(i64, &str)] = &[(1, "solid"), (-4115, "dash"), (-4118, "dot"), (4, "dashDot"), (5, "dashDot")];

/// The width (pixels) or dash of a series' line.
fn line_look(c: &Chart, p: Paint, key: &str) -> Json {
    match p {
        Paint::Series(i) => c.extra.get("seriesOptions").map_or(Json::Null, |s| s[i][key].clone()),
        _ => Json::Null,
    }
}

/// A macro's name as it is kept: without the file it is in.
fn macro_word(v: &Value) -> Run<String> {
    let t = v.to_text()?;
    Ok(t.rsplit('!').next().unwrap_or("").trim_matches('\'').to_string())
}

fn title_key(value: bool, second: bool) -> &'static str {
    match (value, second) {
        (false, _) => "categoryTitle",
        (true, false) => "valueTitle",
        _ => "secondaryTitle",
    }
}

fn axis_key(a: (bool, bool)) -> &'static str {
    match a {
        (false, _) => "category",
        (true, false) => "value",
        _ => "secondary",
    }
}

fn from_one(data: Vec<Value>) -> Array {
    let mut a = Array::list(data);
    a.dims = vec![(1, a.data.len() as i32)];
    a
}
