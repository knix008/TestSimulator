//! The parts of pivot tables in a binary workbook (the cache, its records, and the table) as the XML parts the
//! .xlsx reader takes.

use super::formula::{err_text, quoted, tokens, Book, Tokens};
use super::names::{name_of, Numbered};
use super::read::{attr_text, auto_filter, num, Area, MAIN};
use super::records::{records, Cur};
use std::fmt::Write as _;

pub(super) const GROUPS: [&str; 8] = ["range", "seconds", "minutes", "hours", "days", "months", "quarters", "years"];
pub(super) const FUNCTIONS: [&str; 11] = ["sum", "count", "average", "max", "min", "product", "countNums", "stdDev", "stdDevp", "var", "varp"];
pub(super) const SHOWN_AS: [&str; 9] = ["normal", "difference", "percent", "percentDiff", "runTotal", "percentOfRow", "percentOfCol", "percentOfTotal", "index"];
/// Those of the newer record, from number 9 on.
pub(super) const SHOWN_AS_14: [&str; 6] = ["percentOfParentRow", "percentOfParentCol", "percentOfParent", "percentOfRunningTotal", "rankAscending", "rankDescending"];
pub(super) const ITEMS: [&str; 15] = ["data", "default", "sum", "countA", "avg", "max", "min", "product", "count", "stdDev", "stdDevP", "var", "varP", "grand", "blank"];
#[rustfmt::skip]
pub(super) const SUBTOTALS: [&str; 11] = [
    "sumSubtotal", "countASubtotal", "avgSubtotal", "maxSubtotal", "minSubtotal", "productSubtotal", "countSubtotal", "stdDevSubtotal",
    "stdDevPSubtotal", "varSubtotal", "varPSubtotal",
];
/// From number 1 on.
#[rustfmt::skip]
pub(super) const FILTERS: [&str; 65] = [
    "count", "percent", "sum", "captionEqual", "captionNotEqual", "captionBeginsWith", "captionNotBeginsWith", "captionEndsWith", "captionNotEndsWith",
    "captionContains", "captionNotContains", "captionGreaterThan", "captionGreaterThanOrEqual", "captionLessThan", "captionLessThanOrEqual",
    "captionBetween", "captionNotBetween", "valueEqual", "valueNotEqual", "valueGreaterThan", "valueGreaterThanOrEqual", "valueLessThan",
    "valueLessThanOrEqual", "valueBetween", "valueNotBetween", "dateEqual", "dateOlderThan", "dateNewerThan", "dateBetween", "tomorrow", "today",
    "yesterday", "nextWeek", "thisWeek", "lastWeek", "nextMonth", "thisMonth", "lastMonth", "nextQuarter", "thisQuarter", "lastQuarter", "nextYear",
    "thisYear", "lastYear", "yearToDate", "Q1", "Q2", "Q3", "Q4", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "M9", "M10", "M11", "M12",
    "dateNotEqual", "dateOlderThanOrEqual", "dateNewerThanOrEqual", "dateNotBetween",
];
pub(super) const AXES: &Numbered = &[(1, "axisRow"), (2, "axisCol"), (4, "axisPage")];
/// What the cache says of the kinds of a field's values, bit by bit.
pub(super) const CONTAINS: [&str; 8] = ["SemiMixedTypes", "NonDate", "Date", "String", "Blank", "MixedTypes", "Number", "Integer"];
pub(super) const STYLE: [&str; 5] = ["showLastColumn", "showRowStripes", "showColStripes", "showRowHeaders", "showColHeaders"];

/// What the records of a cache need to know of a field.
#[derive(Clone, Copy, Default)]
pub(super) struct Kind {
    items: bool,
    num: bool,
    date: bool,
}

fn date(c: &mut Cur) -> String {
    let (y, m, d) = (c.u16(), c.u16(), c.u8());
    let (h, min, s) = (c.u8(), c.u8(), c.u8());
    // Day 0: a time of no day.
    let (y, m, d) = if d == 0 { (1899, 12, 30) } else { (y, m, d) };
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{s:02}")
}

/// An item of a cache as an element, and its text; None: the record is no item.
fn item(id: u32, b: &[u8]) -> Option<(String, String)> {
    let mut c = Cur::new(b);
    let (tag, v) = match id {
        20 | 27 => ("m", String::new()),
        21 | 28 => ("n", num(c.f64())),
        22 | 29 => ("b", u8::from(c.u8() != 0).to_string()),
        23 | 30 => ("e", err_text(c.u8()).to_string()),
        24 | 31 => ("s", c.string()),
        25 | 32 => ("d", date(&mut c)),
        26 => ("x", c.u32().to_string()),
        _ => return None,
    };
    // Items with more to say: whether they are calculated.
    let made = (27..=32).contains(&id) && c.u16() & 2 != 0;
    let value = if tag == "m" { String::new() } else { format!(" v=\"{}\"", attr_text(&v)) };
    Some((format!("<{tag}{value}{}/>", if made { " f=\"1\"" } else { "" }), v))
}

/// A record that has many items of one kind.
fn run(b: &[u8]) -> Vec<(String, String)> {
    let mut c = Cur::new(b);
    let (kind, n) = (c.u16(), c.u32());
    let mut out = Vec::new();
    for _ in 0..n {
        if c.left() == 0 {
            break;
        }
        let (tag, v) = match kind {
            1 => ("n", num(c.f64())),
            2 => ("s", c.string()),
            0x10 => ("e", err_text(c.u8()).to_string()),
            0x20 => ("d", date(&mut c)),
            _ => break,
        };
        out.push((format!("<{tag} v=\"{}\"/>", attr_text(&v)), v));
    }
    out
}

/// The part of a table (or of a cache) a rule speaks of: its references to fields and items.
#[derive(Default)]
struct Rule(Vec<(u32, Vec<u32>)>);

impl Rule {
    /// Takes a record of the rule.
    fn take(&mut self, id: u32, b: &[u8]) {
        let mut c = Cur::new(b);
        match id {
            247 => self.0.clear(),
            251 => self.0.push((c.u32(), Vec::new())),
            382 => self.0.last_mut().into_iter().for_each(|r| r.1.push(c.u32())),
            _ => {}
        }
    }
    fn xml(&self) -> String {
        let mut x = format!("<pivotArea><references count=\"{}\">", self.0.len());
        for (f, items) in &self.0 {
            let list: String = items.iter().map(|i| format!("<x v=\"{i}\"/>")).collect();
            let _ = write!(x, "<reference field=\"{f}\" count=\"{}\">{list}</reference>", items.len());
        }
        x + "</references></pivotArea>"
    }
}

/// A name in the formula of a calculated field or item.
#[derive(Clone, Copy)]
enum Name {
    Field(u32),
    /// Field, item, and how the item is meant: bit 0 a place, not a number; bit 1 counted from here.
    Item(u32, i32, u8),
}

/// The name of a field, and the texts of its items.
type Texts = (String, Vec<String>);

/// A formula with the names behind it put in.
fn formula(t: &Tokens, names: &[Name], fields: &[Texts], home: Option<u32>) -> String {
    let mut text = Book::default().text(t, (0, 0), None).unwrap_or_else(|| "#NAME?".into());
    for (i, n) in names.iter().enumerate() {
        let field = |f: u32| fields.get(f as usize).map_or_else(|| "#NAME?".to_string(), |f| quoted(&f.0));
        let to = match n {
            Name::Field(f) => field(*f),
            Name::Item(f, k, 0 | 2) => {
                let name = fields.get(*f as usize).and_then(|x| x.1.get(*k as usize)).map_or_else(|| "#NAME?".to_string(), |t| quoted(t));
                if home == Some(*f) { name } else { format!("{}[{name}]", field(*f)) }
            }
            Name::Item(f, k, 1) => format!("{}[{}]", field(*f), k + 1),
            Name::Item(f, k, _) => format!("{}[{k:+}]", field(*f)),
        };
        text = text.replace(&format!("pvx_{i}_"), &to);
    }
    text
}

#[derive(Default)]
struct Field {
    head: String,
    formula: Option<Tokens>,
    names: Vec<Name>,
    body: String,
}

struct CalcItem {
    formula: Tokens,
    names: Vec<Name>,
    rule: Rule,
}

/// The definition of a cache, and what its records need to know.
pub(super) fn cache(data: &[u8]) -> (String, Vec<Kind>) {
    let mut x = format!("<pivotCacheDefinition {MAIN}");
    let mut kinds: Vec<Kind> = Vec::new();
    let mut fields: Vec<Field> = Vec::new();
    let mut texts: Vec<Texts> = Vec::new();
    let mut calc: Vec<CalcItem> = Vec::new();
    // Inside the groups of a field; inside a calculated item.
    let (mut grouping, mut in_item) = (false, false);
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            179 => {
                c.take(3);
                let flags = c.u8();
                c.take(12);
                let (more, n) = (c.u8(), c.u32());
                if more & 1 != 0 {
                    c.string();
                }
                if more & 2 != 0 {
                    let _ = write!(x, " r:id=\"{}\"", attr_text(&c.string()));
                }
                let _ = write!(x, " saveData=\"{}\" refreshOnLoad=\"{}\" recordCount=\"{n}\">", flags & 1, flags >> 2 & 1);
            }
            185 => {
                let kind = ["worksheet", "external", "consolidation", "scenario"].get(c.u32() as usize).copied().unwrap_or("external");
                let _ = write!(x, "<cacheSource type=\"{kind}\">");
            }
            186 => x.push_str("</cacheSource>"),
            187 => {
                let (named, _, more) = (c.u8() & 1 != 0, c.u8(), c.u8());
                let sheet = (more & 2 != 0).then(|| c.string());
                let rel = (more & 1 != 0).then(|| c.string()).filter(|r| !r.is_empty());
                let place = if named { format!("name=\"{}\"", attr_text(&c.string())) } else { format!("ref=\"{}\"", Area::of(&mut c).a1()) };
                let sheet = sheet.map_or(String::new(), |s| format!(" sheet=\"{}\"", attr_text(&s)));
                let rel = rel.map_or(String::new(), |r| format!(" r:id=\"{}\"", attr_text(&r)));
                let _ = write!(x, "<worksheetSource {place}{sheet}{rel}/>");
            }
            183 => {
                let (flags, format) = (c.u16(), c.u32());
                c.take(10);
                let props = c.u32() as usize;
                let name = c.string();
                let mut head = format!(" name=\"{}\" numFmtId=\"{}\"", attr_text(&name), if format == u32::MAX { 0 } else { format & 0xFFFF });
                if flags & 8 != 0 {
                    let _ = write!(head, " caption=\"{}\"", attr_text(&c.string()));
                }
                if flags & 4 == 0 {
                    head.push_str(" databaseField=\"0\"");
                } else {
                    kinds.push(Kind::default());
                }
                let formula = (flags & 0x100 != 0).then(|| tokens(&mut c));
                if props > 0 {
                    c.take(4 + props.saturating_mul(4));
                }
                fields.push(Field { head, formula, ..Default::default() });
                texts.push((name, Vec::new()));
                grouping = false;
            }
            245 => {
                c.u32();
                calc.push(CalcItem { formula: tokens(&mut c), names: Vec::new(), rule: Rule::default() });
                in_item = true;
            }
            246 => in_item = false,
            247..=252 | 382 | 383 if in_item => calc.last_mut().into_iter().for_each(|i| i.rule.take(id, b)),
            255 => {
                let n = Name::Field(c.i32().max(0) as u32);
                if in_item {
                    calc.last_mut().into_iter().for_each(|i| i.names.push(n));
                } else {
                    fields.last_mut().into_iter().for_each(|f| f.names.push(n));
                }
            }
            259 => {
                let (how, f, k) = (c.u8() & 3, c.u32(), c.i32());
                if let Some(n) = calc.last_mut().filter(|_| in_item).and_then(|i| i.names.last_mut()) {
                    *n = Name::Item(f, k, how);
                }
            }
            _ => {
                let (Some(f), Some(t)) = (fields.last_mut(), texts.last_mut()) else { continue };
                if in_item {
                    continue;
                }
                let more = match id {
                    189 => {
                        let (flags, n) = (c.u16(), c.u32());
                        let bit = |i: usize| flags >> i & 1;
                        let mut s = String::from("<sharedItems");
                        CONTAINS.iter().enumerate().for_each(|(i, k)| _ = write!(s, " contains{k}=\"{}\"", bit(i)));
                        if bit(8) == 1 {
                            let (lo, hi) = (c.f64(), c.f64());
                            let day = crate::io::xlsx::date_text;
                            let _ = if bit(2) == 1 { write!(s, " minDate=\"{}\" maxDate=\"{}\"", day(lo), day(hi)) } else { write!(s, " minValue=\"{lo}\" maxValue=\"{hi}\"") };
                        }
                        if let Some(k) = kinds.last_mut().filter(|_| f.formula.is_none()) {
                            *k = Kind { items: n > 0, num: bit(6) == 1, date: bit(2) == 1 && bit(3) == 0 };
                        }
                        format!("{s} count=\"{n}\">")
                    }
                    190 => "</sharedItems>".into(),
                    219 => {
                        grouping = true;
                        let name = |k: &str, v: i32| if v >= 0 { format!(" {k}=\"{v}\"") } else { String::new() };
                        format!("<fieldGroup{}{}>", name("par", c.i32()), name("base", c.i32()))
                    }
                    220 => "</fieldGroup>".into(),
                    223 => {
                        let (by, flags, start, end, step) = (c.u8(), c.u8(), c.f64(), c.f64(), c.f64());
                        let day = crate::io::xlsx::date_text;
                        let ends = if flags & 4 != 0 { format!("startDate=\"{}\" endDate=\"{}\"", day(start), day(end)) } else { format!("startNum=\"{start}\" endNum=\"{end}\"") };
                        format!("<rangePr autoStart=\"{}\" autoEnd=\"{}\" groupBy=\"{}\" {ends} groupInterval=\"{step}\"/>", flags & 1, flags >> 1 & 1, GROUPS.get(by as usize).unwrap_or(&"range"))
                    }
                    225 => "<discretePr>".into(),
                    226 => "</discretePr>".into(),
                    221 => {
                        // Formulas name the groups, not what stands in them.
                        t.1.clear();
                        "<groupItems>".into()
                    }
                    222 => "</groupItems>".into(),
                    191 => {
                        let list = run(b);
                        if !grouping && !list.is_empty() {
                            kinds.last_mut().into_iter().for_each(|k| k.items = true);
                        }
                        t.1.extend(list.iter().map(|i| i.1.clone()));
                        list.into_iter().map(|i| i.0).collect()
                    }
                    _ => {
                        let Some((e, text)) = item(id, b) else { continue };
                        if id != 26 {
                            t.1.push(text);
                        }
                        e
                    }
                };
                f.body.push_str(&more);
            }
        }
    }
    let _ = write!(x, "<cacheFields count=\"{}\">", fields.len());
    for f in &fields {
        let formula = f.formula.as_ref().map_or(String::new(), |t| format!(" formula=\"{}\"", attr_text(&formula(t, &f.names, &texts, None))));
        let _ = write!(x, "<cacheField{}{formula}>{}</cacheField>", f.head, f.body);
    }
    x.push_str("</cacheFields>");
    if !calc.is_empty() {
        let _ = write!(x, "<calculatedItems count=\"{}\">", calc.len());
        for i in &calc {
            let home = i.rule.0.iter().find(|r| !r.1.is_empty()).map(|r| r.0);
            let _ = write!(x, "<calculatedItem formula=\"{}\">{}</calculatedItem>", attr_text(&formula(&i.formula, &i.names, &texts, home)), i.rule.xml());
        }
        x.push_str("</calculatedItems>");
    }
    (x + "</pivotCacheDefinition>", kinds)
}

/// The records of a cache.
pub(super) fn rows(data: &[u8], kinds: &[Kind]) -> String {
    let mut x = format!("<pivotCacheRecords {MAIN}>");
    let mut open = false;
    for (id, b) in records(data) {
        if matches!(id, 33 | 34 | 194) && std::mem::take(&mut open) {
            x.push_str("</r>");
        }
        match id {
            33 => {
                let mut c = Cur::new(b);
                x.push_str("<r>");
                for k in kinds {
                    let _ = if k.items {
                        write!(x, "<x v=\"{}\"/>", c.u32())
                    } else if k.num {
                        write!(x, "<n v=\"{}\"/>", c.f64())
                    } else if k.date {
                        write!(x, "<d v=\"{}\"/>", date(&mut c))
                    } else {
                        write!(x, "<s v=\"{}\"/>", attr_text(&c.string()))
                    };
                }
                x.push_str("</r>");
            }
            // The values of this row are records of their own.
            34 => {
                x.push_str("<r>");
                open = true;
            }
            _ if open => item(id, b).into_iter().for_each(|i| x.push_str(&i.0)),
            _ => {}
        }
    }
    if open {
        x.push_str("</r>");
    }
    x + "</pivotCacheRecords>"
}

/// The fields in their order on an axis.
fn axis(tag: &str, c: &mut Cur) -> String {
    let n = (c.u32() as usize).min(c.left() / 4);
    let list: String = (0..n).map(|_| format!("<field x=\"{}\"/>", c.i32())).collect();
    if n == 0 { String::new() } else { format!("<{tag} count=\"{n}\">{list}</{tag}>") }
}

/// A pivot table.
pub(super) fn table(data: &[u8]) -> String {
    let mut x = format!("<pivotTableDefinition {MAIN}");
    let mut rule = Rule::default();
    let (mut sorted, mut filter) = (false, false);
    // What stands behind the items of a field, or in a value: what came with later versions.
    let mut tail = String::new();
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            280 => {
                c.take(4);
                let (f, g) = (c.u32(), c.u32());
                let on_rows = u8::from(c.u8() == 1);
                c.take(15);
                let cache = c.u32();
                let _ = write!(x, " name=\"{}\" cacheId=\"{cache}\" dataOnRows=\"{on_rows}\"", attr_text(&c.string()));
                for (k, has) in [("dataCaption", f >> 19 & 1), ("grandTotalCaption", f >> 20 & 1), ("errorCaption", !g >> 6 & 1), ("missingCaption", !g >> 7 & 1)] {
                    if has != 0 {
                        let _ = write!(x, " {k}=\"{}\"", attr_text(&c.string()));
                    }
                }
                for (i, k) in [(9, "showError"), (10, "showMissing"), (13, "rowGrandTotals"), (14, "colGrandTotals")] {
                    let _ = write!(x, " {k}=\"{}\"", f >> i & 1);
                }
                for (i, k) in ["compact", "outline", "outlineData", "compactData"].iter().enumerate() {
                    let _ = write!(x, " {k}=\"{}\"", g >> i & 1);
                }
                x.push('>');
            }
            314 => {
                let at = Area::of(&mut c);
                let from = |v: i32, n: u32| v.saturating_sub(n as i32).max(0);
                let (head, first, col) = (c.i32(), c.i32(), c.i32());
                let _ = write!(x, "<location ref=\"{}\" firstHeaderRow=\"{}\" firstDataRow=\"{}\" firstDataCol=\"{}\"", at.a1(), from(head, at.r1), from(first, at.r1), from(col, at.c1));
                let _ = write!(x, " rowPageCount=\"{}\" colPageCount=\"{}\"/>", c.u32(), c.u32());
            }
            287 => x.push_str("<pivotFields>"),
            288 => x.push_str("</pivotFields>"),
            285 => {
                let (axes, totals, more) = (c.u8(), c.u16(), c.u8());
                let (format, f, top, rank) = (c.u32(), c.u32(), c.u32(), c.i32());
                x.push_str("<pivotField");
                if let Some(a) = name_of(AXES, (axes & 7) as u32) {
                    let _ = write!(x, " axis=\"{a}\"");
                }
                if axes & 8 != 0 {
                    x.push_str(" dataField=\"1\"");
                }
                for (i, k) in [(5, "name"), (6, "subtotalCaption")] {
                    if more >> i & 1 != 0 {
                        let _ = write!(x, " {k}=\"{}\"", attr_text(&c.string()));
                    }
                }
                if format != u32::MAX && format & 0xFFFF != 0 {
                    let _ = write!(x, " numFmtId=\"{}\"", format & 0xFFFF);
                }
                let _ = write!(x, " defaultSubtotal=\"{}\" compact=\"{}\"", totals & 1, more >> 4 & 1);
                SUBTOTALS.iter().enumerate().filter(|(i, _)| totals >> (i + 1) & 1 != 0).for_each(|(_, k)| _ = write!(x, " {k}=\"1\""));
                for (i, k) in [(5, "showAll"), (6, "outline"), (7, "insertBlankRow"), (8, "subtotalTop"), (19, "multipleItemSelectionAllowed")] {
                    let _ = write!(x, " {k}=\"{}\"", f >> i & 1);
                }
                if f >> 12 & 1 != 0 {
                    let _ = write!(x, " sortType=\"{}\"", if f >> 13 & 1 != 0 { "ascending" } else { "descending" });
                }
                if f >> 14 & 1 != 0 {
                    let _ = write!(x, " autoShow=\"1\" topAutoShow=\"{}\" itemPageCount=\"{top}\" rankBy=\"{}\"", f >> 15 & 1, rank.max(0));
                }
                x.push('>');
            }
            286 => {
                let _ = write!(x, "{}</pivotField>", std::mem::take(&mut tail));
            }
            283 => x.push_str("<items>"),
            284 => x.push_str("</items>"),
            282 => {
                let (kind, f, at) = (c.u8() as usize, c.u16(), c.i32());
                x.push_str("<item");
                if f >> 4 & 1 != 0 {
                    let _ = write!(x, " n=\"{}\"", attr_text(&c.string()));
                }
                for (i, k) in [(0, "h=\"1\""), (1, "sd=\"0\""), (2, "f=\"1\""), (3, "m=\"1\"")] {
                    if f >> i & 1 != 0 {
                        let _ = write!(x, " {k}");
                    }
                }
                let _ = if kind == 0 { write!(x, " x=\"{at}\"/>") } else { write!(x, " t=\"{}\"/>", ITEMS.get(kind).unwrap_or(&"blank")) };
            }
            459 => sorted = true,
            460 => {
                sorted = false;
                let _ = write!(x, "<autoSortScope>{}</autoSortScope>", std::mem::take(&mut rule).xml());
            }
            247..=252 | 382 | 383 if sorted => rule.take(id, b),
            // Labels that repeat.
            1061 => {
                c.u32();
                if c.u32() & 1 != 0 {
                    tail = "<extLst><ext uri=\"{2946ED86-A175-432a-8AC1-64E0C546D7DE}\"><pivotField fillDownLabels=\"1\"/></ext></extLst>".into();
                }
            }
            309 => x.push_str(&axis("rowFields", &mut c)),
            311 => x.push_str(&axis("colFields", &mut c)),
            291 => x.push_str("<pageFields>"),
            292 => x.push_str("</pageFields>"),
            289 => {
                let (f, i) = (c.i32(), c.u32());
                // (A larger number: not one item but those that are not hidden.)
                let one = if i <= 0x10_0000 { format!(" item=\"{i}\"") } else { String::new() };
                let _ = write!(x, "<pageField fld=\"{f}\"{one} hier=\"-1\"/>");
            }
            295 => x.push_str("<dataFields>"),
            296 => x.push_str("</dataFields>"),
            293 => {
                let (f, how, show, base, at, format) = (c.i32(), c.u32(), c.u32(), c.i32(), c.u32(), c.u32());
                x.push_str("<dataField");
                if c.u8() != 0 {
                    let _ = write!(x, " name=\"{}\"", attr_text(&c.string()));
                }
                let _ = write!(x, " fld=\"{f}\" subtotal=\"{}\"", FUNCTIONS.get(how as usize).unwrap_or(&"sum"));
                if show != 0 {
                    let _ = write!(x, " showDataAs=\"{}\"", SHOWN_AS.get(show as usize).unwrap_or(&"normal"));
                }
                let _ = write!(x, " baseField=\"{base}\" baseItem=\"{at}\" numFmtId=\"{}\">", format & 0xFFFF);
            }
            // The newer ways to show a value.
            1044 => {
                c.u32();
                if let Some(s) = c.u32().checked_sub(9).and_then(|i| SHOWN_AS_14.get(i as usize)) {
                    tail = format!("<extLst><ext uri=\"{{E15A36E0-9728-4e99-A89B-3F7291B0FE68}}\"><dataField pivotShowAs=\"{s}\"/></ext></extLst>");
                }
            }
            294 => {
                let _ = write!(x, "{}</dataField>", std::mem::take(&mut tail));
            }
            513 => {
                let f = c.u16();
                let name = c.text().filter(|n| !n.is_empty()).map_or(String::new(), |n| format!(" name=\"{}\"", attr_text(&n)));
                let flags: String = STYLE.iter().enumerate().map(|(i, k)| format!(" {k}=\"{}\"", f >> (i + 1) & 1)).collect();
                let _ = write!(x, "<pivotTableStyleInfo{name}{flags}/>");
            }
            599 => x.push_str("<filters>"),
            600 => x.push_str("</filters>"),
            601 => {
                let (f, _, kind, _) = (c.i32(), c.u32(), c.u32(), c.u32());
                let (n, by, _) = (c.u32(), c.i32(), c.u32());
                let has = c.u16();
                let kind = (kind as usize).checked_sub(1).and_then(|i| FILTERS.get(i)).unwrap_or(&"unknown");
                let _ = write!(x, "<filter fld=\"{f}\" type=\"{kind}\" evalOrder=\"-1\" id=\"{n}\"");
                if by >= 0 {
                    let _ = write!(x, " iMeasureFld=\"{by}\"");
                }
                for (i, k) in ["name", "description", "stringValue1", "stringValue2"].iter().enumerate() {
                    if has >> i & 1 != 0 {
                        let _ = write!(x, " {k}=\"{}\"", attr_text(&c.string()));
                    }
                }
                x.push('>');
                filter = true;
            }
            602 => {
                filter = false;
                x.push_str("</filter>");
            }
            161..=175 if filter => auto_filter(id, b, &mut x),
            _ => {}
        }
    }
    x + "</pivotTableDefinition>"
}
