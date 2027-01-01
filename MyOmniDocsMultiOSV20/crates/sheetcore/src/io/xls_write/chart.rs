//! Charts as BIFF8 chart substreams (BOF … EOF), embedded after the OBJ record of their shape.
//!
//! Written: column, bar, line, area (clustered, stacked, percent), combo charts with a secondary value axis, pie,
//! exploded pie, doughnut, scatter, bubble, radar, filled radar, high-low-close and open-high-low-close stock charts
//! surfaces at an angle and from above (the heat map too); titles, axis titles and scales, gridlines, legend, series colours,
//! markers, smoothing, data labels, trendlines and error bars. Series refer to the cells and carry cached values.
//! The newer kinds (`has_form` is false) are written as a picture of the chart; when there is no picture, as the
//! nearest kind the format has.

use super::chart_records::*;
use super::{rec, w16, w32, w8, wf64, Externs, Font, Palette, StyleTables};
use crate::addr::Rect;
use crate::io::xlsx::{chart_series, Series};
use crate::model::{Chart, Sheet, Styles};
use serde_json::Value as Json;

/// The colours the page draws series with when the chart sets none.
pub(crate) const CHART_COLORS: [&str; 12] =
    ["#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47", "#264478", "#9e480e", "#636363", "#997300", "#255e91", "#43682b"];

/// The fonts of the charts (indices as records refer to them).
#[derive(Clone, Copy, Default)]
pub(super) struct Fonts {
    text: u16,
    title: u16,
    axis: u16,
}

impl Fonts {
    /// Adds the three fonts to the workbook's font table.
    pub(super) fn add(tables: &mut StyleTables) -> Fonts {
        let mut one = |twips: u16, bold: bool| -> u16 {
            let f = Font { twips, bold, color: 0x7FFF, italic: false, underline: 0, vert: 0, strike: false, name: super::DEFAULT_FONT.into() };
            tables.fonts.push(f);
            tables.fonts.len() as u16 + 3 // no record has index 4
        };
        Fonts { text: one(200, false), title: one(280, true), axis: one(200, true) }
    }
}

/// What a chart is written with.
pub(super) struct ChartCx<'a> {
    pub book: &'a [std::sync::Arc<Sheet>],
    pub sheet: &'a Sheet,
    pub si: usize,
    pub styles: &'a Styles,
    pub fonts: Fonts,
    pub formats: &'a mut Vec<(u16, String)>,
    pub ext: &'a mut Externs,
    pub pal: &'a mut Palette,
}

impl ChartCx<'_> {
    /// The index of a number format, added when it is new.
    fn format(&mut self, code: &str) -> u16 {
        super::format_index(self.formats, code)
    }
    /// The tokens of cells on the sheet `home`, or on the chart's own.
    fn cells(&mut self, r: &Rect, home: Option<&str>) -> Option<Vec<u8>> {
        let si = match home {
            Some(h) => self.book.iter().position(|s| s.name.to_lowercase() == h.to_lowercase())?,
            None => self.si,
        };
        cells_ref(self.ext, si, r)
    }
    fn fill(&mut self, hex: Option<&str>, or: Fill) -> Fill {
        hex.and_then(|c| color(self.pal, c)).map(|(c, i)| Fill::Solid(c, i)).unwrap_or(or)
    }
    fn line(&mut self, hex: &str, weight: i16) -> Line {
        color(self.pal, hex).map(|(c, i)| Line::Solid(c, i, weight)).unwrap_or(Line::Auto)
    }
}

/// How a series is drawn; the order is the order the groups are drawn in.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Group {
    Area,
    Bar,
    Line,
    Pie,
    Doughnut,
    Scatter,
    Bubble,
    Radar,
    RadarArea,
    Stock,
    Surface,
}

/// The nearest classic kind of a newer kind.
fn classic_kind(kind: &str) -> &str {
    match kind {
        "histogram" | "pareto" | "boxWhisker" | "treemap" | "sunburst" | "waterfall" => "column",
        "funnel" => "bar",
        k => k,
    }
}

fn group_of(kind: &str, ser_type: Option<&str>) -> Group {
    match ser_type {
        Some("line") => return Group::Line,
        Some("area") => return Group::Area,
        Some("column") => return Group::Bar,
        _ => {}
    }
    match kind {
        k if k.starts_with("line") => Group::Line,
        k if k.starts_with("area") => Group::Area,
        "pie" | "pieExploded" => Group::Pie,
        "doughnut" => Group::Doughnut,
        "scatter" => Group::Scatter,
        "bubble" => Group::Bubble,
        "radar" => Group::Radar,
        "radarFilled" => Group::RadarArea,
        "stockHLC" | "stockOHLC" => Group::Stock,
        "heatmap" | "surface" | "surfaceWire" | "contour" | "contourWire" => Group::Surface,
        _ => Group::Bar,
    }
}

fn opt<'a>(chart: &'a Chart, k: &str) -> Option<&'a Json> {
    chart.extra.get(k).filter(|v| !v.is_null())
}

fn ser_options(chart: &Chart, i: usize) -> Option<&Json> {
    opt(chart, "seriesOptions").and_then(|a| a.get(i)).filter(|o| o.is_object())
}

/// The colour of series `i`, or of slice `i` of a pie.
fn color_of(chart: &Chart, i: usize, series: bool) -> String {
    let own = if series { text(ser_options(chart, i), "color") } else { None };
    own.map(str::to_string)
        .or_else(|| chart.colors.as_ref().and_then(|c| c.get(i).cloned()).filter(|c| !c.is_empty()))
        .unwrap_or_else(|| CHART_COLORS[i % CHART_COLORS.len()].to_string())
}

fn label_position(group: Group, stacked: bool, pos: &str) -> u16 {
    match (group, pos) {
        (Group::Area | Group::Doughnut | Group::Radar | Group::RadarArea | Group::Surface, _) => 0,
        (_, "center") => 3,
        (Group::Bar, "below") => 4,
        (Group::Bar | Group::Pie, "inside") => 2,
        (Group::Bar, "outside" | "above") if stacked => 0,
        (Group::Bar | Group::Pie, "outside" | "above") => 1,
        (_, "above" | "outside") => 5,
        (Group::Pie, _) => 0,
        (_, "below") => 6,
        (_, "inside") => 8,
        _ => 0,
    }
}

/// The chart's kind has a form in BIFF8.
pub(super) fn has_form(kind: &str) -> bool {
    !crate::chartx::is_chartex(kind)
}

/// Which group a series is drawn in, on which axes, and its index.
struct Member {
    group: Group,
    secondary: bool,
    index: usize,
}

fn members(chart: &Chart, kind: &str, count: usize) -> Vec<Member> {
    let step = if kind == "bubble" { 2 } else { 1 };
    let mut out: Vec<Member> = (0..count)
        .step_by(step)
        .map(|index| {
            let o = ser_options(chart, index);
            let ty = text(o, "type");
            let ty = if kind == "combo" {
                ty.or(if index == 0 { Some("column") } else { Some("line") })
            } else {
                ty.filter(|_| matches!(group_of(kind, None), Group::Bar | Group::Line | Group::Area))
            };
            let group = group_of(kind, ty);
            Member { group, secondary: flag(o, "secondary") && matches!(group, Group::Bar | Group::Line | Group::Area), index }
        })
        .collect();
    if out.iter().all(|m| m.secondary) {
        // Everything on the secondary axis is the same chart on the primary one.
        out.iter_mut().for_each(|m| m.secondary = false);
    }
    out
}

/// The chart's substream, from BOF to EOF; None when it draws nothing or its cells are outside the format's sheet.
pub(super) fn substream(chart: &Chart, cx: &mut ChartCx) -> Option<Vec<u8>> {
    let kind = classic_kind(&chart.kind);
    let mut series = chart_series(cx.book, cx.sheet, chart, cx.styles);
    if matches!(chart.kind.as_str(), "treemap" | "sunburst") {
        series = crate::chartx::split_levels(crate::chartx::home_of(cx.book, cx.sheet, &series), cx.styles, series).1;
    }
    if series.is_empty() || series.len() > 255 {
        return None;
    }
    let members = members(chart, kind, series.len());
    let mut groups: Vec<(bool, Group)> = members.iter().map(|m| (m.secondary, m.group)).collect();
    groups.sort();
    groups.dedup();
    let first = groups[0].1;
    let pie_like = matches!(first, Group::Pie | Group::Doughnut);
    let percent = kind.ends_with("Percent");
    let stacked = kind.ends_with("Stacked") || percent;
    // Data labels: what they show, where they stand, their number format.
    let dl = opt(chart, "dataLabels").filter(|d| d.as_bool() != Some(false));
    let dlo = dl.filter(|d| d.is_object());
    let any = ["value", "category", "series", "percent"].iter().any(|k| flag(dlo, k));
    let shows = dl.filter(|_| first != Group::Surface).map(|_| Shows {
        value: !any || flag(dlo, "value"),
        category: flag(dlo, "category"),
        series: flag(dlo, "series"),
        percent: flag(dlo, "percent") && pie_like,
    });
    let label_fmt = text(dlo, "numFmt").map(|c| cx.format(c));

    let mut data: Vec<Ser> = Vec::new();
    let mut tails: Vec<Vec<u8>> = Vec::new();
    for m in &members {
        let crt = groups.iter().position(|g| *g == (m.secondary, m.group)).unwrap_or(0) as u16;
        let s = &series[m.index];
        let next = series.get(m.index + 1).unwrap_or(s);
        let idx = data.len() as u16;
        let mut tail = Vec::new();
        series_look(&mut tail, chart, kind, m, idx, series.len(), s.vals.len(), shows, cx);
        words(&mut tail, 0x1045, &[crt]);
        let mut link = |r: &Option<Rect>, home: &Option<String>| -> Option<Option<Link>> {
            match r {
                Some(r) => Some(Some(Link::Cells(cx.cells(r, home.as_deref())?))),
                None => Some(None),
            }
        };
        data.push(Ser {
            name: &s.name,
            name_ref: link(&s.name_ref, &s.homes[0])?,
            cats: Some((s, link(&s.cat_ref, &s.homes[1])?.unwrap_or(if s.literal { Link::Literal } else { Link::Auto }))),
            vals: if s.literal { Link::Literal } else { link(&Some(s.val_ref), &s.homes[2])?.unwrap_or(Link::Auto) },
            cached: s.vals.clone(),
            sizes: match m.group {
                Group::Bubble if next.literal => Some((Link::Literal, next.vals.clone())),
                Group::Bubble => link(&Some(next.val_ref), &next.homes[2])?.map(|l| (l, next.vals.clone())),
                _ => None,
            },
            points: s.vals.len(),
        });
        tails.push(tail);
    }
    let own = data.len();
    for (parent, m) in members.iter().enumerate() {
        if matches!(m.group, Group::Bar | Group::Line | Group::Area | Group::Scatter | Group::Bubble) {
            trendline(chart, m.index, parent, &series, &mut data, &mut tails, cx);
            error_bars(chart, m.index, parent, &mut data, &mut tails, cx);
        }
    }

    let mut out = Vec::new();
    super::bof(&mut out, 0x0020);
    chart_page(&mut out);
    // The chart: its size in points as 16.16 fixed-point numbers.
    let mut d = Vec::new();
    for v in [0.0, 0.0, chart.w * 0.75, chart.h * 0.75] {
        w32(&mut d, (v.clamp(0.0, 32000.0) * 65536.0) as u32);
    }
    rec(&mut out, 0x1002, &d);
    begin(&mut out);
    words(&mut out, 0x00A0, &[1, 1]); // SCL
    words(&mut out, 0x1064, &[0, 1, 0, 1]); // PlotGrowth: 1.0, 1.0
    let back = cx.fill(opt(chart, "fill").and_then(|v| v.as_str()), Fill::Solid(0x00FF_FFFF, 9));
    frame(&mut out, Line::None, back);
    for (s, tail) in data.iter().zip(&tails) {
        series_head(&mut out, s);
        out.extend_from_slice(tail);
        end(&mut out);
    }
    words(&mut out, 0x1044, &[0x0012, 0]); // ShtProps: visible cells only, automatic plot area, gaps for empty cells
    let auto_text = Label { flags: 0x00B1, font: cx.fonts.text, ..Default::default() };
    for id in [2u16, 3] {
        words(&mut out, 0x1024, &[id]);
        attached_label(&mut out, &auto_text);
    }
    let secondary = groups.iter().any(|g| g.0);
    words(&mut out, 0x1046, &[1 + u16::from(secondary)]);
    for side in [false, true] {
        if side && !secondary {
            break;
        }
        words(&mut out, 0x1041, &[u16::from(side), 0, 0, 0, 0, 0, 0, 0, 0]);
        begin(&mut out);
        pos(&mut out, (2, 2), [300, 400, 3300, 3000]);
        if !pie_like {
            axes(&mut out, chart, kind, side, &groups, cx);
        }
        for (k, &(sec, g)) in groups.iter().enumerate() {
            if sec != side {
                continue;
            }
            chart_group(&mut out, k as u16, g, chart, stacked, percent);
            if k == 0 {
                legend(&mut out, &chart.legend, &auto_text);
            }
            if g == Group::Stock {
                stock_lines(&mut out, kind == "stockOHLC", cx);
            }
            end(&mut out);
        }
        end(&mut out);
    }
    if !chart.title.is_empty() {
        title(&mut out, &chart.title, cx.fonts.title, false, 1);
    }
    // One label object per series: it carries the position, the number format and the parts.
    if let Some(s) = shows {
        let ext = s.extended();
        if ext {
            future_info(&mut out);
        }
        for (i, m) in members.iter().enumerate().take(own) {
            let l = Label {
                flags: 0x00B1 | s.bits(),
                font: cx.fonts.text,
                dlp: label_position(m.group, stacked, text(dlo, "position").unwrap_or("")),
                ifmt: label_fmt,
                link: Some((4, i as u16, 0xFFFF)),
                extended: ext.then_some(s),
                ..Default::default()
            };
            if ext {
                extended_label(&mut out, &l);
            } else {
                attached_label(&mut out, &l);
            }
        }
    }
    end(&mut out);
    series_data(&mut out, &data);
    rec(&mut out, 0x000A, &[]);
    Some(out)
}

/// The page settings a chart substream starts with, up to its Units record.
fn chart_page(out: &mut Vec<u8>) {
    rec(out, 0x0014, &[]); // header, footer: none
    rec(out, 0x0015, &[]);
    words(out, 0x0083, &[0]);
    words(out, 0x0084, &[0]);
    let mut setup = Vec::new();
    for v in [0u16, 100, 1, 1, 1, 0x0004, 600, 600] {
        w16(&mut setup, v);
    }
    wf64(&mut setup, 0.3);
    wf64(&mut setup, 0.3);
    w16(&mut setup, 1);
    rec(out, 0x00A1, &setup);
    words(out, 0x0033, &[3]); // PrintSize: as on screen
    words(out, 0x1001, &[0]);
}

/// The formats of a series and, for a pie, of its slices.
#[allow(clippy::too_many_arguments)]
fn series_look(out: &mut Vec<u8>, chart: &Chart, kind: &str, m: &Member, idx: u16, count: usize, points: usize, shows: Option<Shows>, cx: &mut ChartCx) {
    let o = ser_options(chart, m.index);
    let g = m.group;
    let pie = matches!(g, Group::Pie | Group::Doughnut);
    let lineish = matches!(g, Group::Line | Group::Scatter | Group::Radar | Group::Stock);
    let own = color_of(chart, m.index, true);
    let marked = match o.and_then(|o| o.get("marker")).and_then(|v| v.as_bool()) {
        Some(v) => v,
        None => kind == "lineMarkers" || matches!(g, Group::Scatter | Group::Radar) || (g == Group::Stock && m.index + 1 == count),
    };
    let explode = if kind == "pieExploded" { 12 } else { 0 };
    let marker = match (marked, g) {
        (false, _) => (0, None),
        (true, Group::Stock) => (6, color(cx.pal, &own)),
        (true, _) => (8, color(cx.pal, &own)),
    };
    let look = Look {
        line: Some(if matches!(g, Group::Line | Group::Radar) { cx.line(&own, 1) } else { Line::None }),
        fill: Some(if lineish || pie { Fill::Auto } else { cx.fill(Some(&own), Fill::Auto) }),
        explode,
        smooth: flag(o, "smooth") && matches!(g, Group::Line | Group::Scatter),
        marker: lineish.then_some(marker),
        labels: shows,
    };
    data_format(out, 0xFFFF, idx, &look);
    if pie {
        for p in 0..points.min(255) {
            let (line, fill) = (cx.line("#ffffff", 0), cx.fill(Some(&color_of(chart, p, false)), Fill::Auto));
            data_format(out, p as u16, idx, &Look { line: Some(line), fill: Some(fill), explode, ..Default::default() });
        }
    }
}

fn trendline<'a>(chart: &'a Chart, i: usize, parent: usize, series: &[Series], data: &mut Vec<Ser<'a>>, tails: &mut Vec<Vec<u8>>, cx: &mut ChartCx) {
    let t = ser_options(chart, i).and_then(|o| o.get("trendline")).filter(|t| text(Some(t), "type").is_some());
    if t.is_none() {
        return;
    }
    let (regt, order) = match text(t, "type").unwrap_or("linear") {
        "exponential" => (1, 1),
        "logarithmic" => (2, 1),
        "power" => (3, 1),
        "movingAverage" => (4, num(t, "period").unwrap_or(2.0).clamp(2.0, 255.0) as u8),
        "polynomial" => (0, num(t, "order").unwrap_or(2.0).clamp(2.0, 6.0) as u8),
        _ => (0, 1),
    };
    let mut tail = Vec::new();
    let line = cx.line(&color_of(chart, i, true), 1);
    data_format(&mut tail, 0xFFFF, data.len() as u16, &Look { line: Some(line), marker: Some((0, None)), ..Default::default() });
    words(&mut tail, 0x104A, &[parent as u16 + 1]);
    let mut d = vec![regt, order];
    d.extend_from_slice(&[0x00, 0x01, 0, 0, 0, 0, 0xFF, 0xFF]); // no fixed intercept
    w8(&mut d, u8::from(flag(t, "showEquation")));
    w8(&mut d, u8::from(flag(t, "showR2")));
    wf64(&mut d, num(t, "forward").unwrap_or(0.0).max(0.0));
    wf64(&mut d, num(t, "backward").unwrap_or(0.0).max(0.0));
    rec(&mut tail, 0x104B, &d);
    data.push(Ser { name: text(t, "name").unwrap_or(""), name_ref: None, cats: None, vals: Link::Auto, cached: Vec::new(), sizes: None, points: series[i].vals.len() });
    tails.push(tail);
}

/// The values of a custom error bar: cells of the sheet, or a list of numbers.
fn err_values(spec: &str, cx: &mut ChartCx) -> (Link, Vec<Option<f64>>) {
    if let Some((away, r)) = crate::chartx::split_ref(spec) {
        let sheet = crate::chartx::sheet_at(cx.book, cx.sheet, away.clone()).map_or(cx.sheet, |x| x.0);
        if let Some(t) = cx.cells(&r, away.as_deref()) {
            let mut vals = Vec::new();
            for rr in r.r1..=r.r2 {
                vals.extend((r.c1..=r.c2).map(|c| sheet.value(rr, c).as_num()));
            }
            return (Link::Cells(t), vals);
        }
    }
    (Link::Literal, spec.split([',', ';']).filter_map(|t| t.trim().parse().ok()).map(Some).collect())
}

/// One extra series per side of the error bars.
fn error_bars<'a>(chart: &'a Chart, i: usize, parent: usize, data: &mut Vec<Ser<'a>>, tails: &mut Vec<Vec<u8>>, cx: &mut ChartCx) {
    let e = ser_options(chart, i).and_then(|o| o.get("errorBars")).filter(|t| text(Some(t), "type").is_some());
    if e.is_none() {
        return;
    }
    let (source, default) = match text(e, "type").unwrap_or("fixed") {
        "percent" => (1u8, 5.0),
        "stdDev" => (3, 1.0),
        "custom" => (4, 0.0),
        "stdErr" => (5, 1.0),
        _ => (2, 1.0),
    };
    let dir = text(e, "direction").unwrap_or("both");
    for (side, sertm) in [("plus", 3u8), ("minus", 4)] {
        if dir != side && dir != "both" {
            continue;
        }
        let (vals, cached) = if source == 4 { err_values(text(e, side).unwrap_or("0"), cx) } else { (Link::Auto, Vec::new()) };
        let mut tail = Vec::new();
        data_format(&mut tail, 0xFFFF, data.len() as u16, &Look { line: Some(Line::Auto), marker: Some((0, None)), ..Default::default() });
        words(&mut tail, 0x104A, &[parent as u16 + 1]);
        let mut d = vec![sertm, source, 1, 1];
        wf64(&mut d, num(e, "value").unwrap_or(default));
        w16(&mut d, cached.len().min(32000) as u16);
        rec(&mut tail, 0x105B, &d);
        data.push(Ser { name: "", name_ref: None, cats: None, vals, points: cached.len(), cached, sizes: None });
        tails.push(tail);
    }
}

/// The axes of the primary or the secondary axis group, their titles and the plot area.
fn axes(out: &mut Vec<u8>, chart: &Chart, kind: &str, side: bool, groups: &[(bool, Group)], cx: &mut ChartCx) {
    let all = opt(chart, "axes");
    let get = |k: &str| all.and_then(|a| a.get(k));
    let (ov, oc) = if side { (get("secondary"), None) } else { (get("value"), get("category")) };
    let grid = |o: Option<&Json>, default: bool| o.and_then(|v| v.get("gridlines")).and_then(|v| v.as_bool()).unwrap_or(default);
    let first = groups[0].1;
    let font = cx.fonts.text;
    let fv = match text(ov, "numFmt") {
        Some(code) => Some(cx.format(code)),
        None => (kind.ends_with("Percent") && !side).then_some(9),
    };
    let fc = text(oc, "numFmt").map(|code| cx.format(code));
    let cat = AxisLook { o: oc, gridlines: grid(oc, false), shown: !side, font, ifmt: fc };
    if matches!(first, Group::Scatter | Group::Bubble) {
        value_axis(out, 0, &cat, cx.pal);
    } else {
        let between = !groups.iter().filter(|g| g.0 == side).all(|g| matches!(g.1, Group::Area | Group::Surface));
        category_axis(out, 0, &cat, between, side, cx.pal);
    }
    value_axis(out, 1, &AxisLook { o: ov, gridlines: grid(ov, !side), shown: true, font, ifmt: fv }, cx.pal);
    if first == Group::Surface {
        category_axis(out, 2, &AxisLook { o: None, gridlines: false, shown: true, font, ifmt: None }, false, false, cx.pal);
    }
    let horizontal = kind.starts_with("bar");
    if let Some(t) = text(ov, "title") {
        title(out, t, cx.fonts.axis, !horizontal, 2);
    }
    if let Some(t) = text(oc, "title") {
        title(out, t, cx.fonts.axis, horizontal, 3);
    }
    if !side {
        rec(out, 0x1035, &[]); // PlotArea
        let fill = cx.fill(opt(chart, "plotFill").and_then(|v| v.as_str()), Fill::None);
        frame(out, Line::None, fill);
    }
}

/// The eye distance of the heat map, a surface from above whose cells have one colour each.
pub(crate) const HEATMAP_EYE: u16 = 31;

/// A chart group up to its CrtLink (and its 3-D view): the legend, drop bars, lines and End follow.
fn chart_group(out: &mut Vec<u8>, index: u16, g: Group, chart: &Chart, stacked: bool, percent: bool) {
    let kind = chart.kind.as_str();
    let view = crate::chartx::surface_view(chart);
    let vary = u16::from(matches!(g, Group::Pie | Group::Doughnut)); // colours vary by point
    words(out, 0x1014, &[0, 0, 0, 0, 0, 0, 0, 0, vary, index]);
    begin(out);
    let stack = u16::from(stacked) | u16::from(percent) << 1;
    match g {
        Group::Bar => words(out, 0x1017, &[if stacked { -100i16 as u16 } else { 0 }, 150, u16::from(kind.starts_with("bar")) | stack << 1]),
        Group::Line => words(out, 0x1018, &[stack]),
        Group::Stock => words(out, 0x1018, &[0]),
        Group::Area => words(out, 0x101A, &[stack]),
        Group::Pie => words(out, 0x1019, &[0, 0, 2]),
        Group::Doughnut => words(out, 0x1019, &[0, 50, 2]),
        Group::Scatter => words(out, 0x101B, &[100, 1, 0]),
        Group::Bubble => words(out, 0x101B, &[100, 1, 1]),
        Group::Radar => words(out, 0x103E, &[1, 0]),
        Group::RadarArea => words(out, 0x1040, &[1, 0]),
        Group::Surface => words(out, 0x103F, &[u16::from(!view.is_some_and(|v| v.wire))]),
    }
    words(out, 0x1022, &[0; 5]); // CrtLink
    if let Some(v) = view {
        // From above the distance of the eye says nothing: there it tells the heat map from the contour.
        let eye = if kind == "heatmap" { HEATMAP_EYE } else { 30 };
        words(out, 0x103A, &[v.rot_y as u16, v.rot_x as u16, eye, 100, 100, 150, if v.above { 0x0014 } else { 0x0015 }]);
    }
}

/// The lines between the high and the low values, and the open-close bars.
fn stock_lines(out: &mut Vec<u8>, bars: bool, cx: &mut ChartCx) {
    for c in ["#ffffff", "#404040"].iter().filter(|_| bars) {
        words(out, 0x103D, &[150]);
        begin(out);
        line_format(out, Line::Auto, false);
        let fill = cx.fill(Some(c), Fill::Auto);
        area_format(out, fill);
        end(out);
    }
    words(out, 0x101C, &[1]);
    line_format(out, Line::Auto, false);
}

fn legend(out: &mut Vec<u8>, place: &str, auto_text: &Label) {
    let (side, vertical, at) = match place {
        "none" => return,
        "bottom" => (0u8, false, [1400u16, 3700, 1200, 200]),
        "top" => (2, false, [1400, 300, 1200, 200]),
        "left" => (4, true, [60, 1500, 500, 900]),
        _ => (3, true, [3450, 1500, 500, 900]),
    };
    let mut d = Vec::new();
    for v in at {
        w32(&mut d, v as u32);
    }
    w8(&mut d, side);
    w8(&mut d, 1);
    w16(&mut d, 0x000F | u16::from(vertical) << 4);
    rec(out, 0x1015, &d);
    begin(out);
    pos(out, (5, 2), at);
    attached_label(out, auto_text);
    frame(out, Line::None, Fill::None);
    end(out);
}
