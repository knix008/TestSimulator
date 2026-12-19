//! Looks beyond the plain cell style: parts of a text with a look of their own (rich text), and what the
//! file formats have no word for.

use crate::model::{Cell, Sheet, Style, Styles};
use crate::value::Value;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::sync::Arc;

/// From the UTF-16 place `at` to the next run: the font properties that differ from the cell's.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Run {
    pub at: u32,
    #[serde(flatten)]
    pub style: Style,
}

pub const DEFAULT_FONT: &str = "Arial";
pub const DEFAULT_SIZE: f64 = 11.0;

/// The font properties of `run` laid over the cell's: a complete description.
pub fn whole(cell: &Style, run: &Style) -> Style {
    let mut s = Style {
        font: run.font.clone().or_else(|| cell.font.clone()),
        size: run.size.or(cell.size),
        bold: run.bold.or(cell.bold),
        italic: run.italic.or(cell.italic),
        underline: run.underline.or(cell.underline),
        strike: run.strike.or(cell.strike),
        color: run.color.clone().or_else(|| cell.color.clone()),
        underline_kind: run.underline_kind.clone().or_else(|| cell.underline_kind.clone()),
        vert: run.vert.clone().or_else(|| cell.vert.clone()),
        ..Default::default()
    };
    for b in [&mut s.bold, &mut s.italic, &mut s.underline, &mut s.strike] {
        *b = b.filter(|x| *x);
    }
    if s.underline.is_none() {
        s.underline_kind = None;
    }
    s.vert = s.vert.filter(|v| v == "super" || v == "sub");
    s
}

/// What of a complete description differs from the cell's font.
pub fn part(cell: &Style, full: &Style) -> Style {
    let on = |a: Option<bool>, b: Option<bool>| (a == Some(true)) != (b == Some(true));
    let font = |s: &Style| s.font.clone().unwrap_or_else(|| DEFAULT_FONT.into());
    let size = |s: &Style| s.size.unwrap_or(DEFAULT_SIZE);
    let color = |s: &Style| s.color.clone().unwrap_or_else(|| "#000000".into()).to_lowercase();
    Style {
        font: (font(cell) != font(full)).then(|| font(full)),
        size: (size(cell) != size(full)).then(|| size(full)),
        bold: on(cell.bold, full.bold).then_some(full.bold == Some(true)),
        italic: on(cell.italic, full.italic).then_some(full.italic == Some(true)),
        underline: on(cell.underline, full.underline).then_some(full.underline == Some(true)),
        strike: on(cell.strike, full.strike).then_some(full.strike == Some(true)),
        color: (color(cell) != color(full)).then(|| color(full)),
        underline_kind: if full.underline == Some(true) && cell.underline_kind != full.underline_kind { full.underline_kind.clone() } else { None },
        vert: (cell.vert != full.vert).then(|| full.vert.clone().unwrap_or_else(|| "none".into())),
        ..Default::default()
    }
}

/// Runs in order, inside the text, neighbours of the same look joined; None when nothing looks different.
pub fn tidy(mut runs: Vec<Run>, len: u32) -> Option<Arc<Vec<Run>>> {
    runs.retain(|r| r.at < len);
    runs.sort_by_key(|r| r.at);
    let mut out: Vec<Run> = Vec::new();
    for r in runs {
        match out.last_mut() {
            Some(l) if l.at == r.at => l.style = r.style,
            Some(l) if l.style == r.style => {}
            None if r.style == Style::default() => {}
            _ => out.push(r),
        }
    }
    // An overwritten run may equal the one before it now.
    out.dedup_by(|b, a| a.style == b.style);
    (!out.is_empty()).then(|| Arc::new(out))
}

/// The pieces of a cell's text with their complete looks.
pub fn pieces(cell: &Cell, styles: &Styles) -> Option<Vec<(String, Style)>> {
    let runs = cell.rich.as_ref().filter(|_| cell.formula.is_none())?;
    let Value::Str(text) = &cell.value else { return None };
    let base = styles.get(cell.style);
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut cuts = vec![(0usize, Style::default())];
    for r in runs.iter() {
        if r.at == 0 {
            cuts[0].1 = r.style.clone();
        } else {
            cuts.push((r.at as usize, r.style.clone()));
        }
    }
    let mut out = Vec::new();
    for (i, (from, st)) in cuts.iter().enumerate() {
        let to = cuts.get(i + 1).map_or(units.len(), |c| c.0).min(units.len());
        if *from < to {
            out.push((String::from_utf16_lossy(&units[*from..to]), whole(base, st)));
        }
    }
    Some(out)
}

/// Runs from pieces with complete looks (None: the cell's own).
pub fn from_pieces(list: &[(String, Option<Style>)], cell: &Style) -> Option<Arc<Vec<Run>>> {
    let mut at = 0u32;
    let mut runs = Vec::new();
    for (t, st) in list {
        runs.push(Run { at, style: st.as_ref().map(|s| part(cell, s)).unwrap_or_default() });
        at += t.encode_utf16().count() as u32;
    }
    tidy(runs, at)
}

/// The op `rich` { sheet, r, c, runs: [{ at, bold?, … }] }: the runs of the text the cell has.
pub fn set_runs(sheet: &mut Sheet, r: u32, c: u32, runs: &Json) -> Result<(), String> {
    let cell = sheet.cell_mut(r, c);
    let len = match &cell.value {
        Value::Str(s) if cell.formula.is_none() => s.encode_utf16().count() as u32,
        _ => {
            cell.rich = None;
            return Ok(());
        }
    };
    let list: Vec<Run> = serde_json::from_value(runs.clone()).map_err(|e| e.to_string())?;
    cell.rich = tidy(list, len);
    Ok(())
}

/// The parts of a style OpenDocument has no property for, as JSON for our own attribute.
pub fn beyond_ods(s: &Style) -> Option<String> {
    let Json::Object(all) = s.to_json() else { return None };
    let mut m: Map<String, Json> = Map::new();
    let mut take = |k: &str| {
        if let Some(v) = all.get(k) {
            m.insert(k.into(), v.clone());
        }
    };
    if s.pattern.is_some() || s.gradient.is_some() {
        take("pattern");
        take("gradient");
        take("fill");
    }
    if s.underline_kind.as_deref().is_some_and(|k| k.contains("ccounting")) {
        take("underlineKind");
    }
    if matches!(s.h_align.as_deref(), Some("centerAcross" | "distributed")) {
        take("hAlign");
    }
    if matches!(s.v_align.as_deref(), Some("justify" | "distributed")) {
        take("vAlign");
    }
    if s.border.as_ref().is_some_and(|b| [&b.top, &b.bottom, &b.left, &b.right, &b.diag_down, &b.diag_up].iter().any(|x| x.as_ref().is_some_and(|x| matches!(x.style.as_str(), "mediumDashed" | "mediumDashDot" | "mediumDashDotDot" | "slantDashDot")))) {
        take("border");
    }
    for k in ["colorTheme", "fillTheme", "fontTheme"] {
        take(k);
    }
    (!m.is_empty()).then(|| Json::Object(m).to_string())
}

/// The pattern names of the files, by their number in the older one.
pub const PATTERNS: [&str; 19] = [
    "none", "solid", "mediumGray", "darkGray", "lightGray", "darkHorizontal", "darkVertical", "darkDown", "darkUp", "darkGrid", "darkTrellis", "lightHorizontal", "lightVertical", "lightDown",
    "lightUp", "lightGrid", "lightTrellis", "gray125", "gray0625",
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Gradient, Pattern};
    use crate::{io, Workbook};
    use serde_json::json;

    fn run(wb: &mut Workbook, op: Json) {
        crate::ops::apply(wb, &[op]).unwrap();
    }

    #[test]
    fn looks_in_a_web_page() {
        let mut wb = book();
        run(&mut wb, json!({"op":"border","sheet":0,"ranges":["C3:D4"],"preset":"insideH","style":"dashDot","color":"#00ff00"}));
        run(&mut wb, json!({"op":"border","sheet":0,"ranges":["C3:D4"],"preset":"diagUp","style":"thin"}));
        let b = |r, c| wb.styles.get(wb.doc.sheets[0].get(r, c).unwrap().style).border.clone().unwrap();
        assert!(b(2, 2).bottom.is_some() && b(2, 2).top.is_none() && b(3, 3).top.is_some() && b(3, 3).bottom.is_none() && b(2, 3).diag_up.is_some());
        let h = io::html::write(&wb);
        for want in ["H<span style=", "vertical-align:sub;font-size:smaller", "text-decoration-style:double", "repeating-linear-gradient(45deg,#ff0000 0 2px", "linear-gradient(180deg,#ffffff 0%,#0000ff 100%)", "text-orientation:upright", "direction:rtl", "1px dashed #00ff00"] {
            assert!(h.contains(want), "{want}");
        }
    }

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"H2O 한글 and a tail"}));
        run(&mut wb, json!({"op":"style","sheet":0,"ranges":["A1:A1"],"patch":{"italic":true,"size":14.0}}));
        run(&mut wb, json!({"op":"rich","sheet":0,"r":0,"c":0,"runs":[{"at":1,"vert":"sub"},{"at":2},{"at":4,"bold":true,"color":"#ff0000","font":"Batang"},{"at":6,"italic":false,"underline":true,"underlineKind":"double","size":9.0}]}));
        for (i, patch) in [
            json!({"underline":true,"underlineKind":"double"}),
            json!({"underline":true,"underlineKind":"accounting","vert":"super"}),
            json!({"shrink":true,"readOrder":"rtl","hAlign":"distributed","vAlign":"justify"}),
            json!({"fill":"#ffff00","pattern":{"kind":"darkDown","color":"#ff0000"}}),
            json!({"fill":"#ffffff","gradient":{"angle":90.0,"stops":[[0.0,"#ffffff"],[1.0,"#0000ff"]]}}),
            json!({"border":{"top":{"style":"mediumDashDot","color":"#ff0000"},"left":{"style":"dashDotDot","color":"#000000"},"right":{"style":"slantDashDot","color":"#000000"}}}),
            json!({"rotate":255.0,"hAlign":"centerAcross"}),
            json!({"vert":"sub","strike":true}),
        ]
        .into_iter()
        .enumerate()
        {
            run(&mut wb, json!({"op":"set","sheet":0,"r":i+1,"c":0,"input":"x"}));
            let a = format!("A{0}:A{0}", i + 2);
            run(&mut wb, json!({"op":"style","sheet":0,"ranges":[a],"patch":patch}));
        }
        wb
    }

    fn same(wb: &Workbook, back: &io::Loaded) {
        for (k, a) in &wb.doc.sheets[0].cells {
            let b = back.doc.sheets[0].get(k.0, k.1).unwrap();
            assert_eq!(back.styles.get(b.style), wb.styles.get(a.style), "{k:?}");
            assert_eq!(b.rich, a.rich, "{k:?}");
            assert_eq!(b.value, a.value);
        }
    }

    #[test]
    fn looks_come_back_from_every_file() {
        let wb = book();
        assert_eq!(wb.doc.sheets[0].get(0, 0).unwrap().rich.as_ref().unwrap().len(), 4);
        same(&wb, &io::xlsx::read(&io::xlsx::write(&wb).unwrap()).unwrap());
        same(&wb, &io::ods::read(&io::ods::write(&wb).unwrap()).unwrap());
        let xls = io::xls_write::write(&wb).unwrap();
        same(&wb, &io::read_xls(&xls).unwrap());
        // Without our own stream: what the format itself says.
        let plain = io::xls_read::read_parts(&xls).unwrap().0;
        assert_eq!(plain.doc.sheets[0].get(0, 0).unwrap().rich, wb.doc.sheets[0].get(0, 0).unwrap().rich);
        let st = |r: u32| plain.styles.get(plain.doc.sheets[0].get(r, 0).unwrap().style).clone();
        assert_eq!(st(1).underline_kind.as_deref(), Some("double"));
        assert_eq!((st(2).underline_kind.as_deref(), st(2).vert.as_deref()), (Some("accounting"), Some("super")));
        assert_eq!((st(3).shrink, st(3).read_order.as_deref(), st(3).h_align.as_deref()), (Some(true), Some("rtl"), Some("distributed")));
        assert_eq!(st(4).pattern, Some(Pattern { kind: "darkDown".into(), color: Some("#ff0000".into()) }));
        assert_eq!(st(6).border, wb.styles.get(wb.doc.sheets[0].get(6, 0).unwrap().style).border);
    }

    #[test]
    fn a_new_text_has_no_runs() {
        let mut wb = book();
        run(&mut wb, json!({"op":"copy","sheet":0,"from":"A1:A1","toSheet":0,"to":{"r":0,"c":3},"what":"all"}));
        assert!(wb.doc.sheets[0].get(0, 3).unwrap().rich.is_some());
        run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"new"}));
        assert!(wb.doc.sheets[0].get(0, 0).unwrap().rich.is_none());
        let _ = Gradient::default();
    }

    #[test]
    fn rich_json_form() {
        let wb = book();
        let j = crate::json::save(&wb);
        let back = crate::json::load(&j, "en").unwrap();
        assert_eq!(back.doc.sheets[0].get(0, 0).unwrap().rich, wb.doc.sheets[0].get(0, 0).unwrap().rich);
    }
}
