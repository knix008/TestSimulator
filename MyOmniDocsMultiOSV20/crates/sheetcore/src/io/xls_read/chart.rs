//! Reads a BIFF8 chart substream into a chart of the sheet that holds its data.

use super::{short_string, Fctx};
use crate::addr::Rect;
use crate::io::xls_lite::{f64_at, u16_at, u32_at};
use crate::io::xls_write::chart::CHART_COLORS;
use crate::model::Chart;
use serde_json::{json, Map, Value as Json};
use std::collections::HashMap;

type Rec<'a> = (usize, u16, &'a [u8]);

/// A record with the records between the Begin and End that follow it.
struct Node<'a> {
    kind: u16,
    data: &'a [u8],
    inner: Vec<Node<'a>>,
}

impl<'a> Node<'a> {
    fn all(&self, kind: u16) -> impl Iterator<Item = &Node<'a>> {
        self.inner.iter().filter(move |n| n.kind == kind)
    }
    fn get(&self, kind: u16) -> Option<&Node<'a>> {
        self.all(kind).next()
    }
    fn word(&self, at: usize) -> u16 {
        u16_at(self.data, at)
    }
}

/// The records from `i` up to the End that closes them.
fn tree<'a>(recs: &[Rec<'a>], i: &mut usize, depth: usize) -> Vec<Node<'a>> {
    let mut out: Vec<Node> = Vec::new();
    while *i < recs.len() {
        let (_, kind, data) = recs[*i];
        *i += 1;
        match kind {
            0x1034 => return out,
            0x1033 if depth < 64 => {
                let inner = tree(recs, i, depth + 1);
                if let Some(n) = out.last_mut() {
                    n.inner = inner;
                }
            }
            _ => out.push(Node { kind, data, inner: Vec::new() }),
        }
    }
    out
}

/// What a chart is read with.
pub(super) struct ChartCx<'a> {
    pub fx: &'a Fctx<'a>,
    pub formats: &'a HashMap<u16, String>,
    /// The names of the tabs.
    pub tabs: Vec<String>,
}

impl ChartCx<'_> {
    fn format(&self, i: u16) -> Option<String> {
        if i == 0 {
            return None;
        }
        self.formats.get(&i).cloned().or_else(|| crate::io::xlsx::builtin_format(i as u32).map(String::from))
    }

    /// The cells a link names, as one range, and the tab they are on.
    fn cells(&self, link: Option<&Link>) -> Option<(usize, Rect)> {
        let rgce = link?.rgce;
        let mut p = 0;
        let mut found: Option<(usize, Rect)> = None;
        while p < rgce.len() {
            let len = match rgce[p] {
                0x3A | 0x5A | 0x7A => 7,
                0x3B | 0x5B | 0x7B => 11,
                // A list of ranges: the length of the list, the ranges, the operators between them.
                0x29 | 0x49 | 0x69 => {
                    p += 3;
                    continue;
                }
                0x10 | 0x15 => {
                    p += 1;
                    continue;
                }
                _ => return found,
            };
            let t = rgce.get(p..p + len)?;
            let (book, tab, _) = *self.fx.externs.get(u16_at(t, 1) as usize)?;
            if !self.fx.books.get(book as usize).is_some_and(|b| b.own) {
                return None;
            }
            let r = super::area_of(t, self.fx)?;
            found = match found {
                None => Some((tab as usize, r)),
                Some((s, a)) if s == tab as usize => Some((s, join(a, r))),
                _ => return None,
            };
            p += len;
        }
        found
    }
}

fn join(a: Rect, b: Rect) -> Rect {
    Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2))
}

/// A BRAI record: what a name, a list of values or a text is taken from.
struct Link<'a> {
    ifmt: Option<u16>,
    rgce: &'a [u8],
}

fn links<'a>(n: &Node<'a>) -> [Option<Link<'a>>; 4] {
    let mut out = [None, None, None, None];
    for b in n.all(0x1051) {
        let id = b.data.first().copied().unwrap_or(9) as usize;
        if id < 4 {
            let cce = b.word(6) as usize;
            out[id] = Some(Link { ifmt: (b.word(2) & 1 != 0).then(|| b.word(4)), rgce: b.data.get(8..(8 + cce).min(b.data.len())).unwrap_or(&[]) });
        }
    }
    out
}

fn text_of(n: &Node) -> String {
    n.get(0x100D).map(|t| short_string(t.data, 2)).unwrap_or_default()
}

fn rgb(d: &[u8]) -> String {
    let b = |i: usize| d.get(i).copied().unwrap_or(0);
    format!("#{:02x}{:02x}{:02x}", b(0), b(1), b(2))
}

/// The explicit fill colour of a node's AreaFormat.
fn fill_of(n: &Node) -> Option<String> {
    let a = n.get(0x100A)?;
    (a.word(8) != 0 && a.word(10) & 1 == 0).then(|| rgb(a.data))
}

/// The explicit line colour of a node's LineFormat.
fn line_of(n: &Node) -> Option<String> {
    let l = n.get(0x1007)?;
    (l.word(4) != 5 && l.word(8) & 1 == 0).then(|| rgb(l.data))
}

/// The marker of a node: shown or not, and its own colour.
fn marker_of(n: &Node) -> Option<(bool, Option<String>)> {
    let m = n.get(0x1009)?;
    let auto = m.word(10) & 1 != 0;
    Some((m.word(8) != 0 || auto, (!auto && m.word(8) != 0).then(|| rgb(m.data))))
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Group {
    Bar,
    Line,
    Area,
    Pie,
    Doughnut,
    Scatter,
    Bubble,
    Radar,
    RadarArea,
    Surface,
}

fn group_of(f: &Node) -> Option<(Group, u16)> {
    f.inner.iter().find_map(|n| {
        Some(match n.kind {
            0x1017 => (Group::Bar, n.word(4)),
            0x1018 => (Group::Line, n.word(0)),
            0x1019 => (if n.word(2) > 0 { Group::Doughnut } else { Group::Pie }, 0),
            0x101A => (Group::Area, n.word(0)),
            0x101B => (if n.word(4) & 1 != 0 { Group::Bubble } else { Group::Scatter }, 0),
            0x103E => (Group::Radar, 0),
            0x1040 => (Group::RadarArea, 0),
            0x103F => (Group::Surface, n.word(0)),
            _ => return None,
        })
    })
}

/// A number without the dust a power of ten leaves.
fn tidy(v: f64) -> f64 {
    format!("{v:.12e}").parse().unwrap_or(v)
}

/// The options of an axis the records set, in the page's terms.
fn axis(n: &Node, gridlines: bool, percent: bool, cx: &ChartCx) -> Map<String, Json> {
    let mut m = Map::new();
    if let Some(v) = n.get(0x101F) {
        let flags = v.word(40);
        let log = flags & 0x20 != 0;
        let num = |x: f64| json!(if log { tidy(10f64.powf(x)) } else { x });
        for (k, at, bit) in [("min", 0, 1u16), ("max", 8, 2), ("major", 16, 4)] {
            if flags & bit == 0 {
                m.insert(k.into(), num(f64_at(v.data, at)));
            }
        }
        if log {
            m.insert("log".into(), json!(true));
        }
        if flags & 0x40 != 0 {
            m.insert("reverse".into(), json!(true));
        }
    }
    if n.get(0x1020).is_some_and(|c| c.word(6) & 4 != 0) {
        m.insert("reverse".into(), json!(true));
    }
    if let Some(code) = n.get(0x104E).map(|f| f.word(0)).filter(|i| !(percent && *i == 9)).and_then(|i| cx.format(i)) {
        m.insert("numFmt".into(), json!(code));
    }
    let grid = n.all(0x1021).any(|l| l.word(0) == 1);
    if grid != gridlines {
        m.insert("gridlines".into(), json!(grid));
    }
    m
}

/// The cached values of series `column` (the records after the chart's own, one column per series).
fn value_list(recs: &[Rec], column: usize) -> Vec<f64> {
    let values = recs.iter().skip_while(|r| !(r.1 == 0x1065 && u16_at(r.2, 0) == 1)).skip(1).take_while(|r| r.1 != 0x1065);
    values.filter(|r| r.1 == 0x0203 && u16_at(r.2, 2) as usize == column).map(|r| f64_at(r.2, 6)).collect()
}

fn trendline(s: &Node, t: &Node) -> Json {
    let (kind, order) = (t.data.first().copied().unwrap_or(0), t.data.get(1).copied().unwrap_or(1));
    let name = match (kind, order) {
        (0, 0 | 1) => "linear",
        (0, _) => "polynomial",
        (1, _) => "exponential",
        (2, _) => "logarithmic",
        (3, _) => "power",
        _ => "movingAverage",
    };
    let mut m = Map::new();
    m.insert("type".into(), json!(name));
    if name == "polynomial" {
        m.insert("order".into(), json!(order));
    }
    if name == "movingAverage" {
        m.insert("period".into(), json!(order));
    }
    for (k, at) in [("forward", 12), ("backward", 20)] {
        let v = f64_at(t.data, at);
        if v.is_finite() && v > 0.0 {
            m.insert(k.into(), json!(v));
        }
    }
    for (k, at) in [("showEquation", 10), ("showR2", 11)] {
        if t.data.get(at).is_some_and(|b| *b != 0) {
            m.insert(k.into(), json!(true));
        }
    }
    let n = text_of(s);
    if !n.is_empty() {
        m.insert("name".into(), json!(n));
    }
    Json::Object(m)
}

/// One side of the error bars of a series, added to `opts`.
fn error_bar(s: &Node, e: &Node, values: Vec<f64>, opts: &mut Map<String, Json>, cx: &ChartCx) {
    let side = match e.data.first() {
        Some(3) => "plus",
        Some(4) => "minus",
        _ => return, // along the x axis: the page has no such bars
    };
    let source = match e.data.get(1) {
        Some(1) => "percent",
        Some(3) => "stdDev",
        Some(4) => "custom",
        Some(5) => "stdErr",
        _ => "fixed",
    };
    let both = opts.contains_key("errorBars");
    let bars = opts.entry("errorBars").or_insert_with(|| json!({ "type": source, "direction": side }));
    let Some(m) = bars.as_object_mut() else { return };
    if both {
        m.remove("direction");
    }
    if matches!(source, "percent" | "fixed" | "stdDev") {
        m.insert("value".into(), json!(f64_at(e.data, 4)));
    }
    if source == "custom" {
        let spec = match cx.cells(links(s)[1].as_ref()) {
            Some((_, r)) => r.a1(),
            None => values.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(", "),
        };
        m.insert(side.into(), json!(spec));
    }
}

/// What the data labels show, where they stand and their number format.
fn labels(chart: &Node, series: &[(usize, &Node)], cx: &ChartCx) -> Option<Json> {
    let text = chart.all(0x1025).find(|t| t.get(0x1027).is_some_and(|l| l.word(0) == 4 && l.word(4) == 0xFFFF) && t.word(24) & 0x40 == 0);
    let shown = if let Some(x) = text.and_then(|t| t.get(0x086B)) {
        let f = x.word(12);
        [f & 4 != 0, f & 2 != 0, f & 1 != 0, f & 8 != 0]
    } else if let Some(t) = text {
        let f = t.word(24);
        [f & 0x0004 != 0, f & 0x4800 != 0, false, f & 0x1800 != 0]
    } else {
        let f = series.iter().find_map(|(_, s)| s.all(0x1006).filter(|d| d.word(0) == 0xFFFF).find_map(|d| d.get(0x100C)))?.word(0);
        [f & 1 != 0, f & 0x14 != 0, f & 0x40 != 0, f & 6 != 0]
    };
    let mut m = Map::new();
    for (k, on) in ["value", "category", "series", "percent"].iter().zip(shown) {
        if on {
            m.insert(k.to_string(), json!(true));
        }
    }
    if m.is_empty() {
        return None;
    }
    if let Some(t) = text {
        let place = match t.word(28) & 0x0F {
            1 => "outside",
            2 | 7 | 8 => "inside",
            3 => "center",
            4 | 6 => "below",
            5 => "above",
            _ => "",
        };
        if !place.is_empty() {
            m.insert("position".into(), json!(place));
        }
        if let Some(code) = links(t)[0].as_ref().and_then(|l| l.ifmt).and_then(|i| cx.format(i)) {
            m.insert("numFmt".into(), json!(code));
        }
    }
    Some(Json::Object(m))
}

/// The text attached to `what`: 1 the chart's title, 2 the value axis's, 3 the category axis's.
fn title(n: &Node, what: u16) -> String {
    n.all(0x1025).find(|t| t.get(0x1027).is_some_and(|l| l.word(0) == what)).map(text_of).unwrap_or_default()
}

/// The values the file keeps for each series after its series index record: [values, categories, sizes] by series.
fn caches(recs: &[Rec]) -> [HashMap<usize, Vec<Json>>; 3] {
    let mut out = [HashMap::new(), HashMap::new(), HashMap::new()];
    let mut at = 3;
    for (_, kind, d) in recs {
        let value = match kind {
            0x1065 if d.len() >= 2 => {
                at = (u16_at(d, 0) as usize).wrapping_sub(1);
                continue;
            }
            0x0203 if d.len() >= 14 => json!(f64_at(d, 6)),
            0x0204 if d.len() >= 9 => json!(super::chars_at(d, 9, u16_at(d, 6) as usize, d[8] & 1 != 0)),
            _ => continue,
        };
        let (point, ser) = (u16_at(d, 0) as usize, u16_at(d, 2) as usize);
        if let Some(m) = out.get_mut(at) {
            let l: &mut Vec<Json> = m.entry(ser).or_default();
            if l.len() <= point {
                l.resize(point + 1, Json::Null);
            }
            l[point] = value;
        }
    }
    out
}

/// What each series refers to, for `chartx::settle`.
fn read_refs(recs: &[Rec], own: &[(usize, &Node)], cx: &ChartCx, bubbles: bool) -> Vec<Json> {
    let [vals, cats, sizes] = caches(recs);
    let mut out = Vec::new();
    for (i, s) in own {
        let l = links(s);
        let cells = |k: usize| cx.cells(l[k].as_ref()).map(|(t, r)| crate::chartx::join_ref(cx.tabs.get(t).map(String::as_str), &r));
        let name = text_of(s);
        let mut o = json!({ "nameRef": cells(0), "values": cells(1), "cats": cells(2), "valuesList": vals.get(i) });
        if !name.is_empty() {
            o["name"] = json!(name);
        }
        // 1, 2, 3 … are no categories at all.
        if let Some(c) = cats.get(i).filter(|c| !c.iter().enumerate().all(|(n, v)| v.as_f64() == Some(n as f64 + 1.0) || v.as_str().is_some_and(|t| t == (n + 1).to_string()))) {
            o["catsList"] = json!(c);
        }
        let cat = o["cats"].clone();
        out.push(o);
        if bubbles {
            out.push(json!({ "values": cells(3), "valuesList": sizes.get(i), "cats": cat }));
        }
    }
    out
}

/// The chart of the records between the BOF and the EOF of its substream. None when it has neither cells of this
/// workbook nor values of its own.
pub(super) fn read(recs: &[Rec], cx: &ChartCx) -> Option<Chart> {
    let mut i = 0;
    let top = tree(recs, &mut i, 0);
    let chart = top.iter().find(|n| n.kind == 0x1002)?;
    let parents: Vec<&Node> = chart.all(0x1041).collect();
    // The groups in the order series refer to them, with the axes they stand on.
    let mut groups: Vec<(bool, &Node, Group, u16)> = Vec::new();
    for (k, p) in parents.iter().enumerate() {
        groups.extend(p.all(0x1014).filter_map(|f| group_of(f).map(|(g, flags)| (k > 0, f, g, flags))));
    }
    let &(_, first, group, flags) = groups.first()?;
    let series: Vec<(usize, &Node)> = chart.all(0x1003).enumerate().collect();
    // Trendlines and error bars are series that name the series they belong to.
    let (own, aux): (Vec<_>, Vec<_>) = series.into_iter().partition(|(_, s)| s.get(0x104A).is_none());
    if own.is_empty() {
        return None;
    }
    let group_at = |s: &Node| groups.get(s.get(0x1045).map_or(0, |c| c.word(0)) as usize).unwrap_or(&groups[0]);

    // The cells: names, values, categories, sizes.
    let mut tab = None;
    let mut range: Option<Rect> = None;
    let (mut headers, mut in_rows) = (false, None);
    for (_, s) in &own {
        for (k, link) in links(s).iter().enumerate() {
            let Some((t, r)) = cx.cells(link.as_ref()) else { continue };
            if *tab.get_or_insert(t) != t {
                continue;
            }
            headers |= k == 0;
            if k == 1 && in_rows.is_none() {
                in_rows = Some(r.rows() == 1 && r.cols() > 1);
            }
            range = Some(range.map_or(r, |a| join(a, r)));
        }
    }
    let refs = read_refs(recs, &own, cx, group == Group::Bubble);
    if range.is_none() && refs.iter().all(|o| o["valuesList"].is_null()) {
        return None;
    }
    let mut range = range.unwrap_or_default();
    let in_rows = in_rows.unwrap_or(false);
    let categories = own.iter().any(|(_, s)| cx.cells(links(s)[2].as_ref()).is_some());
    if categories && !headers {
        // Categories but no cells for the names: the page has both or neither, so the line before the values
        // gives the names.
        headers = true;
        if in_rows {
            range.c1 = range.c1.saturating_sub(1);
        } else {
            range.r1 = range.r1.saturating_sub(1);
        }
    }

    let combo = groups.len() > 1 && own.iter().any(|(_, s)| !std::ptr::eq(group_at(s).1, first));
    let hi_lo = first.all(0x101C).any(|l| l.word(0) == 1);
    let exploded = own.iter().any(|(_, s)| s.all(0x1006).any(|d| d.get(0x100B).is_some_and(|p| p.word(0) > 0)));
    let preset = first.get(0x1006).and_then(marker_of);
    let marked = |s: &Node| s.all(0x1006).filter(|d| d.word(0) == 0xFFFF).find_map(marker_of).or_else(|| preset.clone()).is_none_or(|m| m.0);
    let all_marked = own.iter().all(|(_, s)| marked(s));
    let eye = first.get(0x103A);
    let turn = |at: usize, d: i32| eye.map_or(d, |v| i32::from(v.word(at) as i16));
    let (surface, view3d) = crate::chartx::surface_kind(false, flags & 1 == 0, turn(2, 15), turn(0, 20));
    let heat = surface == "contour" && eye.is_some_and(|v| v.word(4) == crate::io::xls_write::chart::HEATMAP_EYE);
    let kind = match group {
        _ if combo => "combo",
        Group::Bar => match (flags & 1 != 0, flags & 4 != 0, flags & 2 != 0) {
            (true, true, _) => "barPercent",
            (true, _, true) => "barStacked",
            (true, ..) => "bar",
            (_, true, _) => "columnPercent",
            (_, _, true) => "columnStacked",
            _ => "column",
        },
        Group::Line if hi_lo && first.get(0x103D).is_some() => "stockOHLC",
        Group::Line if hi_lo => "stockHLC",
        Group::Line if flags & 2 != 0 => "linePercent",
        Group::Line if flags & 1 != 0 => "lineStacked",
        Group::Line if all_marked => "lineMarkers",
        Group::Line => "line",
        Group::Area if flags & 2 != 0 => "areaPercent",
        Group::Area if flags & 1 != 0 => "areaStacked",
        Group::Area => "area",
        Group::Pie if exploded => "pieExploded",
        Group::Pie => "pie",
        Group::Doughnut => "doughnut",
        Group::Scatter => "scatter",
        Group::Bubble => "bubble",
        Group::Radar => "radar",
        Group::RadarArea => "radarFilled",
        Group::Surface if heat => "heatmap",
        Group::Surface => surface,
    };
    let percent = kind.ends_with("Percent");
    let pie = matches!(group, Group::Pie | Group::Doughnut);

    // The looks of the series (for a pie, of its slices). A bubble series takes two columns.
    let step = if kind == "bubble" { 2 } else { 1 };
    let mut options: Vec<Map<String, Json>> = vec![Map::new(); own.len() * step];
    let usual = |i: usize| CHART_COLORS[i % CHART_COLORS.len()].to_string();
    let mut colors: Vec<String> = if pie { Vec::new() } else { (0..options.len()).map(usual).collect() };
    for (k, (at, s)) in own.iter().enumerate() {
        let &(secondary, _, g, _) = group_at(s);
        let o = &mut options[k * step];
        if combo {
            o.insert("type".into(), json!(match g {
                Group::Line => "line",
                Group::Area => "area",
                _ => "column",
            }));
            if secondary {
                o.insert("secondary".into(), json!(true));
            }
        }
        let whole: Vec<&Node> = s.all(0x1006).filter(|d| d.word(0) == 0xFFFF).collect();
        if matches!(g, Group::Line | Group::Scatter) && !hi_lo {
            if whole.iter().any(|d| d.get(0x105D).is_some_and(|f| f.word(0) & 1 != 0)) {
                o.insert("smooth".into(), json!(true));
            }
            let default = kind == "lineMarkers" || g == Group::Scatter;
            if marked(s) != default {
                o.insert("marker".into(), json!(marked(s)));
            }
        }
        if !pie {
            let color = match g {
                Group::Line | Group::Radar | Group::Scatter => whole.iter().find_map(|d| line_of(d).or_else(|| marker_of(d).and_then(|m| m.1))),
                _ => whole.iter().find_map(|d| fill_of(d)),
            };
            if let Some(c) = color {
                colors[k * step] = c;
            }
        } else if k == 0 {
            for d in s.all(0x1006).filter(|d| d.word(0) < 256) {
                let p = d.word(0) as usize;
                while colors.len() <= p {
                    colors.push(usual(colors.len()));
                }
                if let Some(c) = fill_of(d) {
                    colors[p] = c;
                }
            }
        }
        for (column, h) in aux.iter().filter(|(_, h)| h.get(0x104A).is_some_and(|p| p.word(0) as usize == at + 1)) {
            if let Some(t) = h.get(0x104B) {
                o.insert("trendline".into(), trendline(h, t));
            } else if let Some(e) = h.get(0x105B) {
                error_bar(h, e, value_list(recs, *column), o, cx);
            }
        }
    }
    let plain = colors.iter().enumerate().all(|(i, c)| c.eq_ignore_ascii_case(&usual(i)));

    let mut extra = Map::new();
    if let Some(v) = view3d.filter(|_| group == Group::Surface) {
        extra.insert("view3d".into(), v);
    }
    if options.iter().any(|o| !o.is_empty()) {
        extra.insert("seriesOptions".into(), Json::Array(options.into_iter().map(Json::Object).collect()));
    }
    if let Some(l) = labels(chart, &own, cx) {
        extra.insert("dataLabels".into(), l);
    }
    // The axes and their titles.
    let mut axes = Map::new();
    for (k, p) in parents.iter().enumerate().take(2).filter(|_| !pie) {
        for n in p.all(0x101D) {
            let (key, what) = match (k, n.word(0)) {
                (0, 1) => ("value", 2),
                (0, 0) => ("category", 3),
                (1, 1) => ("secondary", 2),
                _ => continue,
            };
            let mut m = axis(n, key == "value", percent && key == "value", cx);
            let t = title(p, what);
            if !t.is_empty() {
                m.insert("title".into(), json!(t));
            }
            if !m.is_empty() {
                axes.insert(key.into(), Json::Object(m));
            }
        }
    }
    if !axes.is_empty() {
        extra.insert("axes".into(), Json::Object(axes));
    }
    if let Some(c) = chart.get(0x1032).and_then(fill_of).filter(|c| c != "#ffffff") {
        extra.insert("fill".into(), json!(c));
    }
    // The frame after the PlotArea record is the plot area's.
    let plot = parents[0].inner.iter().skip_while(|n| n.kind != 0x1035).find(|n| n.kind == 0x1032);
    if let Some(c) = plot.and_then(fill_of) {
        extra.insert("plotFill".into(), json!(c));
    }
    let legend = groups.iter().find_map(|f| f.1.get(0x1015)).map_or("none", |l| match l.data.get(16) {
        Some(0) => "bottom",
        Some(2) => "top",
        Some(4) => "left",
        _ => "right",
    });
    let size = |at: usize| (u32_at(chart.data, at) as f64 / 65536.0 / 0.75).round();
    extra.insert(crate::chartx::READ_REFS.into(), Json::Array(refs));
    Some(Chart {
            id: String::new(),
            kind: kind.into(),
            title: title(chart, 1),
            data: range.a1(),
            series_in_rows: in_rows,
            headers,
            x: 0.0,
            y: 0.0,
            w: size(8),
            h: size(12),
            legend: legend.into(),
            colors: (!plain).then_some(colors),
            extra,
        })
}
