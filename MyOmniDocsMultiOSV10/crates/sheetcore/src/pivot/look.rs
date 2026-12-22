//! Pivot styles: what `PivotStyleLight16` and its siblings colour. Without a style, a pale header and bold totals.

use super::layout::{Kind, Layout, LineKind};
use crate::model::{BorderSide, Borders, Pivot, PivotStyle, Style};
use crate::tables::{hex, shade, tint, ACCENTS};
use crate::value::Value;
use std::collections::{BTreeMap, HashMap};

#[derive(Default, Clone)]
pub struct Look {
    plain: bool,
    set: PivotStyle,
    header_fill: Option<String>,
    header_color: Option<String>,
    body_fill: Option<String>,
    body_color: Option<String>,
    /// Outermost subtotals (and the outer rows of outline tables).
    sub_fill: Option<String>,
    grand_fill: Option<String>,
    grand_color: Option<String>,
    stripe: Option<String>,
    line: Option<String>,
}

/// How many styles each family (light, medium, dark) has.
pub const COUNT: usize = 28;

impl Look {
    /// The look of a style, the workbook's custom styles and its default pivot style included.
    pub fn of_in(doc: &crate::model::Doc, s: Option<&PivotStyle>) -> Look {
        let name = s.map(|x| x.name.clone()).or_else(|| crate::calcx::default_pivot_style(doc));
        let own = name.as_deref().and_then(|n| crate::calcx::custom(doc, n, true));
        let Some(own) = own else {
            return match (s, name) {
                (None, Some(n)) => Look::of(Some(&PivotStyle { name: n, ..Default::default() })),
                _ => Look::of(s),
            };
        };
        let k = crate::calcx::pivot_colors(own);
        Look {
            plain: false,
            set: s.cloned().unwrap_or_else(|| PivotStyle { name: own.name.clone(), ..Default::default() }),
            header_fill: k.header_fill,
            header_color: k.header_color,
            body_fill: k.body_fill,
            body_color: k.body_color,
            sub_fill: k.sub_fill,
            grand_fill: k.grand_fill,
            grand_color: k.grand_color,
            stripe: k.stripe,
            line: k.line,
        }
    }

    pub fn of(s: Option<&PivotStyle>) -> Look {
        let Some(s) = s else { return Look { plain: true, ..Default::default() } };
        let mut l = Look { set: s.clone(), ..Default::default() };
        let parsed = [("PivotStyleLight", 0), ("PivotStyleMedium", 1), ("PivotStyleDark", 2)].iter().find_map(|(k, f)| s.name.strip_prefix(k)?.parse::<usize>().ok().map(|n| (*f, n)));
        let Some((family, n)) = parsed.filter(|(_, n)| (1..=COUNT).contains(n)) else {
            // "None" colours nothing; a style the file defines itself looks like a table without one.
            l.plain = s.name != "None";
            return l;
        };
        let group = (n - 1) / 7;
        let acc = ACCENTS[(n - 1) % 7];
        let main = if acc == 0 { 0x404040 } else { acc };
        let white = || Some("#ffffff".to_string());
        l.line = Some(hex(main));
        l.stripe = Some(tint(main, 0.9));
        match (family, group) {
            (0, 0) => {
                l.header_color = Some(shade(main, 0.25));
                l.sub_fill = Some(tint(main, 0.9));
            }
            (0, 1) => {
                l.header_fill = Some(hex(main));
                l.header_color = white();
                l.sub_fill = Some(tint(main, 0.8));
            }
            (0, 2) => {
                l.header_fill = Some(tint(main, 0.8));
                l.grand_fill = Some(tint(main, 0.8));
            }
            (0, _) => {
                l.header_fill = Some(tint(main, 0.8));
                l.grand_fill = Some(tint(main, 0.6));
                l.sub_fill = Some(tint(main, 0.9));
            }
            (1, 0) => {
                l.header_fill = Some(hex(main));
                l.header_color = white();
                l.sub_fill = Some(tint(main, 0.8));
                l.grand_fill = Some(tint(main, 0.6));
            }
            (1, 1) => {
                l.header_fill = Some(hex(main));
                l.header_color = white();
                l.body_fill = Some(tint(main, 0.8));
                l.sub_fill = Some(tint(main, 0.6));
                l.grand_fill = Some(hex(main));
                l.grand_color = white();
                l.stripe = Some(tint(main, 0.7));
            }
            (1, 2) => {
                l.header_fill = Some("#000000".into());
                l.header_color = white();
                l.sub_fill = Some(tint(main, 0.8));
                l.grand_fill = Some(hex(main));
                l.grand_color = white();
            }
            (1, _) => {
                l.header_fill = Some(tint(main, 0.6));
                l.body_fill = Some(tint(main, 0.9));
                l.sub_fill = Some(tint(main, 0.8));
                l.grand_fill = Some(tint(main, 0.4));
                l.stripe = Some(tint(main, 0.8));
            }
            (_, g) => {
                l.header_fill = Some(if g == 1 { "#000000".into() } else { shade(main, 0.5) });
                l.header_color = white();
                l.body_fill = Some(shade(main, if g == 2 { 0.15 } else { 0.25 }));
                l.body_color = white();
                l.sub_fill = Some(shade(main, 0.4));
                l.grand_fill = Some(shade(main, if g == 3 { 0.6 } else { 0.5 }));
                l.grand_color = white();
                l.stripe = Some(shade(main, 0.35));
            }
        }
        l
    }

    /// The style of every cell that has one: (row, column, style).
    pub fn cells(&self, lay: &Layout, p: &Pivot, formats: &HashMap<usize, Option<String>>) -> Vec<(u32, u32, Style)> {
        let mut out: BTreeMap<(u32, u32), Style> = BTreeMap::new();
        if !self.plain {
            self.paint(lay, &mut out);
        }
        for cell in &lay.cells {
            let source = cell.col.and_then(|c| formats.get(&c).cloned().flatten());
            let number = matches!(cell.v, Value::Num(_));
            let s = out.entry((cell.r, cell.c)).or_default();
            s.num_fmt = match cell.value.map(|j| &p.values[j]) {
                Some(v) if !v.num_fmt.is_empty() => Some(v.num_fmt.clone()).filter(|f| f != "General"),
                Some(v) => match v.show_as.as_str() {
                    "" | "diff" | "running" => source.filter(|_| !matches!(v.func.as_str(), "count" | "countNums" | "var" | "varp")),
                    "rankAsc" | "rankDesc" | "index" => None,
                    _ => Some("0.00%".into()),
                },
                None => source.filter(|_| number),
            };
            if cell.indent > 0 {
                s.indent = Some(cell.indent as f64);
            }
            if cell.indent > 0 || (p.form == "compact" && cell.kind == Kind::Label && number) {
                s.h_align = Some("left".into());
            }
            if !self.plain {
                continue;
            }
            match cell.kind {
                Kind::Header => {
                    s.bold = Some(true);
                    s.fill = Some("#dde7f5".into());
                }
                Kind::Total | Kind::TotalLabel => s.bold = Some(true),
                // The rows of outer items stand out in outline tables.
                _ if cell.r >= lay.first_row && lay.row_lines.get((cell.r - lay.first_row) as usize).is_some_and(|l| l.kind == LineKind::Header) => s.bold = Some(true),
                _ => {}
            }
        }
        out.into_iter().map(|((r, c), s)| (r, c, s)).collect()
    }

    fn paint(&self, lay: &Layout, out: &mut BTreeMap<(u32, u32), Style>) {
        let side = |c: &Option<String>| c.as_ref().map(|c| BorderSide { style: "thin".into(), color: Some(c.clone()) });
        for r in lay.head..lay.rows {
            let line = r.checked_sub(lay.first_row).and_then(|i| lay.row_lines.get(i as usize));
            let item = r.saturating_sub(lay.first_row);
            for c in 0..lay.cols {
                let col = c.checked_sub(lay.first_col).and_then(|i| lay.col_lines.get(i as usize));
                let mut s = Style { fill: self.body_fill.clone(), color: self.body_color.clone(), ..Default::default() };
                let mut b = Borders::default();
                if let Some(line) = line {
                    let stripe = (self.set.row_stripes && line.kind == LineKind::Item && item % 2 == 0) || (self.set.col_stripes && c >= lay.first_col && (c - lay.first_col) % 2 == 0);
                    if stripe {
                        s.fill = self.stripe.clone().or(s.fill);
                    }
                    match line.kind {
                        LineKind::Grand => {
                            s.fill = self.grand_fill.clone().or(s.fill);
                            s.color = self.grand_color.clone().or(s.color);
                            s.bold = Some(true);
                            b.top = side(&self.line);
                        }
                        LineKind::Sub | LineKind::Header if self.set.row_headers || line.kind == LineKind::Sub => {
                            s.bold = Some(true);
                            if line.level == 0 && lay.row_levels.len() > 1 {
                                s.fill = self.sub_fill.clone().or(s.fill);
                            }
                        }
                        _ => {}
                    }
                    // Total columns beside item columns.
                    if col.is_some_and(|l| l.kind != LineKind::Item) && lay.col_lines.len() > 1 {
                        s.bold = Some(true);
                    }
                } else if self.set.col_headers {
                    s.fill = self.header_fill.clone().or(s.fill);
                    s.color = self.header_color.clone().or(s.color);
                    s.bold = Some(true);
                }
                if r + 1 == lay.first_row || r + 1 == lay.rows {
                    b.bottom = side(&self.line);
                }
                if !b.is_empty() {
                    s.border = Some(b);
                }
                if s != Style::default() {
                    out.insert((r, c), s);
                }
            }
        }
    }
}

/// The colours of a style for the page's gallery.
pub fn swatch(name: &str) -> serde_json::Value {
    let l = Look::of(Some(&PivotStyle { name: name.into(), ..Default::default() }));
    serde_json::json!({ "name": name, "header": l.header_fill, "headerText": l.header_color, "body": l.body_fill, "text": l.body_color, "sub": l.sub_fill, "grand": l.grand_fill, "line": l.line })
}
