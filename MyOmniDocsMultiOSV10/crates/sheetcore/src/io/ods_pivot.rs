//! OpenDocument forms of pivot tables (data pilot tables): groups, shown items, sorting, the first items by a value,
//! subtotals, layouts and values compared with others are written as the format knows them. What it has no words for
//! (formulas, label and value filters, styles …) stays in an attribute of our own, which counts as long as no other
//! program changed the table.

use super::ods_features::{a1_sheet, of_range, read_range, yes_no};
use super::xlsx::{pivot_own_json, pivot_sign};
use crate::addr::Rect;
use crate::model::{Doc, Pivot, PivotField, PivotFilter, PivotGroup, PivotGroupItem, PivotTop, PivotValue, Sheet};
use crate::pivot::{self, data::{all_items, iso, Data, Limits}, item_text};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node};
use crate::value::{num_text, Value};
use serde_json::{json, Value as Json};
use std::collections::HashMap;
use std::fmt::Write as _;

const NS: &str = "xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" xmlns:omni=\"urn:myomnidocs:xmlns:spreadsheet:1.0\" xmlns:loext=\"urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0\" xmlns:tableooo=\"http://openoffice.org/2009/table\"";

/// Functions: ours, the file's.
const FUNCS: [(&str, &str); 12] = [
    ("sum", "sum"),
    ("count", "count"),
    ("average", "average"),
    ("min", "min"),
    ("max", "max"),
    ("product", "product"),
    ("countNums", "countnums"),
    ("stdDev", "stdev"),
    ("stdDevp", "stdevp"),
    ("var", "var"),
    ("varp", "varp"),
    ("auto", "auto"),
];
/// Ways to show values: ours, the file's.
const SHOW: [(&str, &str); 8] = [
    ("grand", "total-percentage"),
    ("row", "row-percentage"),
    ("col", "column-percentage"),
    ("pctOf", "member-percentage"),
    ("diff", "member-difference"),
    ("pctDiff", "member-percentage-difference"),
    ("running", "running-total"),
    ("index", "index"),
];

fn func_of(f: &str) -> &'static str {
    FUNCS.iter().find(|x| x.0 == f).map_or("sum", |x| x.1)
}

fn func_from(f: &str) -> String {
    FUNCS.iter().find(|x| x.1 == f).map_or("sum", |x| x.0).into()
}

struct Writer<'a> {
    p: &'a Pivot,
    data: Option<Data>,
}

impl Writer<'_> {
    fn set(&self, f: &str) -> Option<&PivotField> {
        self.p.fields.iter().find(|x| x.field.eq_ignore_ascii_case(f))
    }

    fn caption(&self, f: &str) -> String {
        self.set(f).filter(|s| !s.caption.is_empty()).map(|s| format!(" tableooo:display-name=\"{}\"", xml_escape(&s.caption))).unwrap_or_default()
    }

    /// The name of the value field at a place.
    fn value(&self, by: usize) -> String {
        self.p.values.get(by).map(|v| xml_escape(&v.field)).unwrap_or_default()
    }

    /// The items of a field, and whether a timeline leaves each.
    fn items(&self, f: &str, days: Option<[f64; 2]>) -> Vec<(String, bool)> {
        let Some((d, col)) = self.data.as_ref().and_then(|d| Some((d, d.find(f).ok()?))) else { return Vec::new() };
        let shown = |v: &Value| days.is_none_or(|x| v.as_num().is_some_and(|n| n.floor() >= x[0] && n.floor() <= x[1]));
        d.items(col).iter().map(|v| (item_text(v), shown(v))).collect()
    }

    fn members(&self, f: &str) -> String {
        let filter = self.p.filters.iter().find(|x| x.field.eq_ignore_ascii_case(f));
        let set = self.set(f);
        let none = Vec::new();
        let folded = set.map_or(&none, |s| &s.collapsed);
        let manual = set.filter(|s| s.sort == "manual").map_or(&none, |s| &s.order);
        let days = filter.and_then(|x| x.days);
        let chosen = filter.and_then(|x| x.items.as_ref());
        if chosen.is_none() && days.is_none() && folded.is_empty() && manual.is_empty() {
            return String::new();
        }
        let mut list = self.items(f, days);
        for s in chosen.into_iter().flatten() {
            if !list.iter().any(|x| x.0 == *s) {
                list.push((s.clone(), true));
            }
        }
        list.sort_by_key(|x| manual.iter().position(|m| *m == x.0).unwrap_or(usize::MAX));
        let mut m = String::from("<table:data-pilot-members>");
        for (it, on) in &list {
            let on = *on && chosen.is_none_or(|c| c.contains(it));
            let _ = write!(m, "<table:data-pilot-member table:name=\"{}\" table:display=\"{}\" table:show-details=\"{}\"/>", xml_escape(it), yes_no(on), yes_no(!folded.contains(it)));
        }
        m.push_str("</table:data-pilot-members>");
        m
    }

    fn level(&self, f: &str, subtotals: &[String], row: bool) -> String {
        let p = self.p;
        let set = self.set(f);
        let mut x = format!("<table:data-pilot-level table:show-empty=\"false\"{}>", if p.repeat_labels && row { " loext:repeat-item-labels=\"true\"" } else { "" });
        if !subtotals.is_empty() {
            x.push_str("<table:data-pilot-subtotals>");
            for s in subtotals {
                let _ = write!(x, "<table:data-pilot-subtotal table:function=\"{}\"/>", func_of(s));
            }
            x.push_str("</table:data-pilot-subtotals>");
        }
        x.push_str(&self.members(f));
        if let Some(t) = set.and_then(|s| s.top.as_ref()).filter(|t| t.kind == "items" && t.n >= 1.0) {
            let side = if t.bottom { "from-bottom" } else { "from-top" };
            let _ = write!(x, "<table:data-pilot-display-info table:enabled=\"true\" table:data-field=\"{}\" table:member-count=\"{}\" table:display-member-mode=\"{side}\"/>", self.value(t.by), t.n.floor() as u64);
        }
        let order = |d: bool| if d { "descending" } else { "ascending" };
        if let Some(s) = set.filter(|s| !s.sort.is_empty()) {
            let _ = match (s.sort.as_str(), s.sort_by) {
                ("manual", _) => write!(x, "<table:data-pilot-sort-info table:sort-mode=\"manual\" table:order=\"ascending\"/>"),
                (o, Some(by)) => write!(x, "<table:data-pilot-sort-info table:sort-mode=\"data\" table:data-field=\"{}\" table:order=\"{}\"/>", self.value(by), order(o == "desc")),
                (o, None) => write!(x, "<table:data-pilot-sort-info table:sort-mode=\"name\" table:order=\"{}\"/>", order(o == "desc")),
            };
        }
        if row && (!p.form.is_empty() || p.blank_rows) {
            let mode = match (p.form.as_str(), p.subtotals_top) {
                ("", _) => "tabular-layout",
                (_, true) => "outline-subtotals-top",
                _ => "outline-subtotals-bottom",
            };
            let _ = write!(x, "<table:data-pilot-layout-info table:layout-mode=\"{mode}\" table:add-empty-lines=\"{}\"/>", yes_no(p.blank_rows));
        }
        x.push_str("</table:data-pilot-level>");
        x
    }

    /// How a field is grouped.
    fn groups(&self, f: &str) -> String {
        let Some(g) = self.p.groups.iter().find(|g| g.name.eq_ignore_ascii_case(f)) else { return String::new() };
        let mut x = String::from("<table:data-pilot-groups");
        if !g.name.eq_ignore_ascii_case(&g.field) {
            let _ = write!(x, " table:source-field-name=\"{}\"", xml_escape(&g.field));
        }
        if g.by == "items" {
            x.push('>');
            for i in &g.groups {
                let _ = write!(x, "<table:data-pilot-group table:name=\"{}\">", xml_escape(&i.name));
                for m in &i.items {
                    let _ = write!(x, "<table:data-pilot-group-member table:name=\"{}\"/>", xml_escape(m));
                }
                x.push_str("</table:data-pilot-group>");
            }
            x.push_str("</table:data-pilot-groups>");
            return x;
        }
        let number = g.by == "number";
        let edge = |v: Option<f64>| v.map_or("auto".to_string(), |n| if number { num_text(n) } else { iso(n) });
        let d = if number { "" } else { "date-" };
        let _ = write!(x, " table:{d}start=\"{}\" table:{d}end=\"{}\"", edge(g.start), edge(g.end));
        if let Some(s) = g.step.or(number.then_some(1.0)) {
            let _ = write!(x, " table:step=\"{}\"", num_text(s));
        }
        if !number {
            let _ = write!(x, " table:grouped-by=\"{}\"", g.by);
        }
        x.push_str("/>");
        x
    }

    fn field(&self, f: &str, orientation: &str, subtotals: &[String]) -> String {
        let selected = match self.p.filters.iter().find(|x| x.field.eq_ignore_ascii_case(f)).and_then(|x| x.items.as_ref()) {
            Some(v) if v.len() == 1 && orientation == "page" => format!(" table:selected-page=\"{}\"", xml_escape(&v[0])),
            _ => String::new(),
        };
        format!(
            "<table:data-pilot-field table:source-field-name=\"{}\" table:orientation=\"{orientation}\" table:function=\"auto\"{selected}{}>{}{}</table:data-pilot-field>",
            xml_escape(f),
            self.caption(f),
            self.level(f, subtotals, orientation == "row"),
            self.groups(f)
        )
    }

    fn axis(&self, rows: bool) -> String {
        let p = self.p;
        let list = if rows { &p.rows } else { &p.cols };
        let o = if rows { "row" } else { "column" };
        let mut parts: Vec<String> = Vec::new();
        for (i, f) in list.iter().enumerate() {
            // Only the outer fields carry subtotals.
            let own = self.set(f).and_then(|s| s.subtotals.clone());
            let subtotals = if i + 1 == list.len() { Vec::new() } else { own.unwrap_or_else(|| if p.subtotals { vec!["auto".to_string()] } else { Vec::new() }) };
            parts.push(self.field(f, o, &subtotals));
        }
        if p.values.len() > 1 && p.values_on_rows == rows {
            let at = p.values_at.unwrap_or(parts.len()).min(parts.len());
            parts.insert(at, format!("<table:data-pilot-field table:source-field-name=\"\" table:is-data-layout-field=\"true\" table:orientation=\"{o}\" table:function=\"auto\"/>"));
        }
        parts.concat()
    }

    fn data_field(&self, v: &PivotValue) -> String {
        let name = if v.name.is_empty() { String::new() } else { format!(" tableooo:display-name=\"{0}\" omni:caption=\"{0}\"", xml_escape(&v.name)) };
        let head = format!("<table:data-pilot-field table:source-field-name=\"{}\" table:orientation=\"data\" table:function=\"{}\"{name}", xml_escape(&v.field), func_of(&v.func));
        let Some(kind) = SHOW.iter().find(|s| s.0 == v.show_as) else { return format!("{head}/>") };
        let item = match v.base_item.as_str() {
            "@previous" => " table:member-type=\"previous\"".to_string(),
            "@next" => " table:member-type=\"next\"".to_string(),
            n => format!(" table:member-type=\"named\" table:member-name=\"{}\"", xml_escape(n)),
        };
        let item = if matches!(v.show_as.as_str(), "pctOf" | "diff" | "pctDiff") { item } else { String::new() };
        format!("{head}><table:data-pilot-field-reference table:field-name=\"{}\"{item} table:type=\"{}\"/></table:data-pilot-field>", xml_escape(&v.base_field), kind.1)
    }

    fn fields(&self) -> String {
        let p = self.p;
        let mut x = self.axis(true);
        x.push_str(&self.axis(false));
        let on_axis = |n: &str| p.rows.iter().chain(&p.cols).any(|a| a.eq_ignore_ascii_case(n));
        let by_slicer = |n: &str| p.extra.get("slicerFields").and_then(Json::as_array).is_some_and(|a| a.iter().any(|x| x.as_str().is_some_and(|x| x.eq_ignore_ascii_case(n))));
        for f in p.filters.iter().filter(|f| !on_axis(&f.field)) {
            // A field that only a slicer filters has no filter row.
            x.push_str(&self.field(&f.field, if by_slicer(&f.field) { "hidden" } else { "page" }, &[]));
        }
        for g in p.groups.iter().filter(|g| !on_axis(&g.name) && !p.filters.iter().any(|f| f.field.eq_ignore_ascii_case(&g.name))) {
            x.push_str(&self.field(&g.name, "hidden", &[]));
        }
        // Formulas are unknown to the format: a table that names one would not open.
        for v in p.values.iter().filter(|v| !p.calc.iter().any(|c| c.field.is_empty() && c.name.eq_ignore_ascii_case(&v.field))) {
            x.push_str(&self.data_field(v));
        }
        x
    }
}

/// One table with what the format says alone, or with our own words for the rest.
fn table_xml(doc: &Doc, si: usize, p: &Pivot, plain_only: bool) -> Option<String> {
    let (src_si, src) = pivot::resolve(doc, si, &p.source)?;
    let sheet = &doc.sheets[si];
    let target = p.range.unwrap_or(Rect::new(p.r, p.c, p.r, p.c));
    let grand = match (p.row_totals, p.col_totals) {
        (true, true) => "both",
        (true, false) => "row",
        (false, true) => "column",
        (false, false) => "none",
    };
    let head = format!(
        "<table:data-pilot-table table:name=\"{}\" table:target-range-address=\"{}\" table:grand-total=\"{grand}\" table:application-data=\"\" omni:id=\"{}\" omni:subtotals=\"{}\"",
        xml_escape(&p.name),
        xml_escape(&of_range(&sheet.name, target)),
        xml_escape(&p.id),
        yes_no(p.subtotals),
    );
    let w = Writer { p, data: Data::new(doc, si, p).ok() };
    let body = format!("><table:source-cell-range table:cell-range-address=\"{}\"/>{}</table:data-pilot-table>", xml_escape(&of_range(&doc.sheets[src_si].name, src)), w.fields());
    let whole = format!("{head}{body}");
    let wrapped = format!("<x {NS}>{whole}</x>");
    let back = parse_xml(&wrapped).ok().and_then(|d| d.root_element().first_element_child().and_then(|t| read_plain(t, 0))).map(|x| x.1);
    let own = pivot_own_json(p);
    if plain_only || back.as_ref().is_some_and(|b| pivot_own_json(b) == own) {
        return Some(whole);
    }
    let seen = back.map(|b| pivot_sign(&pivot_own_json(&b))).unwrap_or_default();
    Some(format!("{head} omni:pivot=\"{}\" omni:seen=\"{seen}\"{body}", xml_escape(&own)))
}

/// `<table:data-pilot-tables>` for every pivot table of the workbook (empty when there are none).
pub(crate) fn pivots_xml(doc: &Doc) -> String {
    let x: String = doc.sheets.iter().enumerate().flat_map(|(si, s)| s.pivots.iter().filter_map(move |p| table_xml(doc, si, p, false))).collect();
    if x.is_empty() {
        x
    } else {
        format!("<table:data-pilot-tables>{x}</table:data-pilot-tables>")
    }
}

/// What another program sees of a table.
#[cfg(test)]
pub(crate) fn plain(doc: &Doc, si: usize, pi: usize) -> Option<Pivot> {
    let x = table_xml(doc, si, &doc.sheets[si].pivots[pi], true)?;
    let d = parse_xml(&format!("<x {NS}>{x}</x>")).map(|d| d.root_element().first_element_child().and_then(|t| read_plain(t, 0)).map(|p| p.1));
    d.ok().flatten()
}

fn date(t: &str) -> Option<f64> {
    let mut p = t.split('T').next()?.split('-').map(|x| x.parse::<i64>().ok());
    crate::dates::serial(p.next()??, p.next()??, p.next()??)
}

/// The table of an element by the format's own words, with the name of its sheet.
fn read_plain(t: Node, n: usize) -> Option<(String, Pivot)> {
    let (host, target) = read_range(attr(t, "target-range-address")?)?;
    let (src_sheet, src) = child(t, "source-cell-range").and_then(|s| attr(s, "cell-range-address")).and_then(read_range)?;
    let source = match src_sheet {
        Some(s) => format!("{}!{}", a1_sheet(&s), src.a1()),
        None => src.a1(),
    };
    let mut p = Pivot {
        id: attr(t, "id").filter(|v| !v.is_empty()).map(str::to_string).unwrap_or_else(|| format!("pivot{n}")),
        name: attr(t, "name").unwrap_or("").to_string(),
        source,
        r: target.r1,
        c: target.c1,
        range: Some(target),
        ..Default::default()
    };
    let grand = attr(t, "grand-total").unwrap_or("both");
    p.row_totals = matches!(grand, "both" | "row");
    p.col_totals = matches!(grand, "both" | "column");
    let nodes: Vec<Node> = children(t, "data-pilot-field").collect();
    let name = |f: &Node| attr(*f, "source-field-name").unwrap_or("").to_string();
    let at = |field: &str| nodes.iter().filter(|f| attr(**f, "orientation") == Some("data")).position(|f| name(f) == field).unwrap_or(0);
    let (mut page, mut axis, mut hidden) = (Vec::new(), Vec::new(), Vec::new());
    // Subtotals of every field of an axis, to tell the table's setting from a field's own.
    let mut subs: Vec<(String, Vec<String>, &str)> = Vec::new();
    let mut layout_seen = false;
    for f in &nodes {
        let o = attr(*f, "orientation").unwrap_or("hidden");
        if attr(*f, "is-data-layout-field") == Some("true") {
            if o == "row" || o == "column" {
                p.values_on_rows = o == "row";
                p.values_at = Some(if o == "row" { p.rows.len() } else { p.cols.len() });
            }
            continue;
        }
        let name = name(f);
        let caption = attr(*f, "display-name").or(attr(*f, "caption")).unwrap_or("").to_string();
        if o == "data" {
            let mut v = PivotValue { field: name, func: func_from(attr(*f, "function").unwrap_or("sum")), name: caption, ..Default::default() };
            if v.func == "auto" {
                v.func = "sum".into();
            }
            if let Some(r) = child(*f, "data-pilot-field-reference") {
                if let Some(s) = SHOW.iter().find(|s| Some(s.1) == attr(r, "type")) {
                    v.show_as = s.0.into();
                    if matches!(s.0, "pctOf" | "diff" | "pctDiff" | "running") {
                        v.base_field = attr(r, "field-name").unwrap_or("").into();
                    }
                    if matches!(s.0, "pctOf" | "diff" | "pctDiff") {
                        v.base_item = match attr(r, "member-type") {
                            Some("previous") => "@previous",
                            Some("next") => "@next",
                            _ => attr(r, "member-name").unwrap_or(""),
                        }
                        .into();
                    }
                }
            }
            p.values.push(v);
            continue;
        }
        if let Some(g) = child(*f, "data-pilot-groups") {
            let chosen: Vec<PivotGroupItem> = children(g, "data-pilot-group").map(|x| PivotGroupItem { name: attr(x, "name").unwrap_or("").into(), items: children(x, "data-pilot-group-member").filter_map(|m| attr(m, "name").map(str::to_string)).collect() }).collect();
            let by = if !chosen.is_empty() { "items" } else { attr(g, "grouped-by").unwrap_or("number") };
            let (a, b) = if by == "number" { ("start", "end") } else { ("date-start", "date-end") };
            let edge = |k: &str| attr(g, k).filter(|v| *v != "auto").and_then(|v| if by == "number" { v.parse().ok() } else { date(v) });
            p.groups.push(PivotGroup {
                name: name.clone(),
                field: attr(g, "source-field-name").filter(|x| !x.is_empty()).map_or_else(|| name.clone(), str::to_string),
                by: by.into(),
                start: edge(a),
                end: edge(b),
                step: attr(g, "step").and_then(|s| s.parse().ok()).filter(|s| by == "number" || (by == "days" && *s > 1.0)),
                groups: chosen,
            });
        }
        let lvl = child(*f, "data-pilot-level");
        let part = |k: &str| lvl.and_then(|l| child(l, k));
        let mut set = PivotField { field: name.clone(), caption, ..Default::default() };
        let members: Vec<Node> = part("data-pilot-members").map(|m| children(m, "data-pilot-member").collect()).unwrap_or_default();
        // Days, months and quarters are called differently in every language: then their place says which they are.
        let unit = p.groups.iter().find(|g| g.name == name).map_or("", |g| g.by.as_str());
        let all = if matches!(unit, "days" | "months" | "quarters") { all_items(unit, &Limits { step: 1.0, ..Default::default() }) } else { Vec::new() };
        let raw: Vec<&str> = members.iter().map(|m| attr(*m, "name").unwrap_or("")).collect();
        let foreign = !all.is_empty() && !raw.iter().any(|t| all.iter().any(|a| a == t));
        let names: HashMap<&str, &String> = match (foreign, raw.len()) {
            (true, n) if n == all.len() => raw.iter().copied().zip(&all).collect(),
            (true, n) if n + 2 == all.len() => raw.iter().copied().zip(&all[1..]).collect(),
            _ => HashMap::new(),
        };
        let members = if foreign && names.is_empty() { Vec::new() } else { members };
        let word = |t: &str| names.get(t).map_or_else(|| t.to_string(), |x| x.to_string());
        let label = |m: &Node| word(attr(*m, "name").unwrap_or(""));
        let off = |m: &&Node| attr(**m, "display") == Some("false");
        let shown = members.iter().any(|m| off(&m)).then(|| members.iter().filter(|m| !off(m)).map(label).collect::<Vec<_>>());
        set.collapsed = members.iter().filter(|m| attr(**m, "show-details") == Some("false")).map(label).collect();
        if let Some(s) = part("data-pilot-sort-info") {
            let order = if attr(s, "order") == Some("descending") { "desc" } else { "asc" };
            match attr(s, "sort-mode") {
                Some("manual") if !members.is_empty() => {
                    set.sort = "manual".into();
                    set.order = members.iter().map(label).collect();
                }
                Some("name") => set.sort = order.into(),
                Some("data") => {
                    set.sort = order.into();
                    set.sort_by = Some(at(attr(s, "data-field").unwrap_or("")));
                }
                _ => {}
            }
        }
        if let Some(d) = part("data-pilot-display-info").filter(|d| attr(*d, "enabled") != Some("false")) {
            let n = attr(d, "member-count").and_then(|x| x.parse().ok()).unwrap_or(10.0);
            set.top = Some(PivotTop { n, kind: "items".into(), bottom: attr(d, "display-member-mode") == Some("from-bottom"), by: at(attr(d, "data-field").unwrap_or("")) });
        }
        if let Some(l) = part("data-pilot-layout-info").filter(|_| o == "row" && !layout_seen) {
            layout_seen = true;
            p.blank_rows = attr(l, "add-empty-lines") == Some("true");
            match attr(l, "layout-mode") {
                Some("outline-subtotals-top") => (p.form, p.subtotals_top) = ("outline".into(), true),
                Some("outline-subtotals-bottom") => p.form = "outline".into(),
                Some("compact-layout") => (p.form, p.subtotals_top) = ("compact".into(), true),
                _ => {}
            }
        }
        if o == "row" && lvl.is_some_and(|l| attr(l, "repeat-item-labels") == Some("true")) {
            p.repeat_labels = true;
        }
        if o == "row" || o == "column" {
            let list = part("data-pilot-subtotals").map(|s| children(s, "data-pilot-subtotal").map(|x| func_from(attr(x, "function").unwrap_or("auto"))).collect()).unwrap_or_default();
            subs.push((name.clone(), list, o));
        }
        let filter = |items| PivotFilter { field: name.clone(), items, ..Default::default() };
        match o {
            "row" | "column" => {
                (if o == "row" { &mut p.rows } else { &mut p.cols }).push(name.clone());
                if shown.is_some() {
                    axis.push(filter(shown));
                }
            }
            "page" => page.push(filter(attr(*f, "selected-page").map(|s| vec![word(s)]).or(shown))),
            _ if shown.is_some() => hidden.push(filter(shown)),
            _ => {}
        }
        if set != (PivotField { field: name, ..Default::default() }) {
            p.fields.push(set);
        }
    }
    // Last on its axis is where the values stand anyway.
    if p.values.len() < 2 {
        (p.values_on_rows, p.values_at) = (false, None);
    } else if p.values_at == Some(if p.values_on_rows { p.rows.len() } else { p.cols.len() }) {
        p.values_at = None;
    }
    p.subtotals = match attr(t, "subtotals") {
        Some(v) => v == "true",
        None => subs.iter().any(|s| s.1.iter().any(|f| f == "auto")) || p.rows.len().max(p.cols.len()) < 2,
    };
    let usual: Vec<String> = if p.subtotals { vec!["auto".into()] } else { Vec::new() };
    for o in ["row", "column"] {
        let list: Vec<_> = subs.iter().filter(|s| s.2 == o).collect();
        for s in list.iter().take(list.len().saturating_sub(1)).filter(|s| s.1 != usual) {
            pivot::edit::field_mut(&mut p, &s.0).subtotals = Some(s.1.clone());
        }
    }
    // Groups before the groups that stand on them.
    p.groups.sort_by_key(|g| (g.name != g.field, g.by == "items"));
    if !hidden.is_empty() {
        p.extra.insert("slicerFields".into(), json!(hidden.iter().map(|f| f.field.clone()).collect::<Vec<_>>()));
    }
    p.filters = page.into_iter().chain(axis).chain(hidden).collect();
    Some((host.unwrap_or_default(), p))
}

/// Reads the data pilot tables into the pivots of the sheets they are on.
pub(crate) fn read_pivots(root: Node, sheets: &mut [Sheet]) {
    let Some(list) = root.descendants().find(|n| n.is_element() && n.tag_name().name() == "data-pilot-tables") else { return };
    let mut n = 0;
    for t in children(list, "data-pilot-table") {
        let Some((host, p)) = read_plain(t, n + 1) else { continue };
        let Some(si) = sheets.iter().position(|s| s.name == host) else { continue };
        n += 1;
        // Kept as it was written, unless another program changed the table since.
        let own = attr(t, "pivot").filter(|_| attr(t, "seen") == Some(pivot_sign(&pivot_own_json(&p)).as_str())).and_then(|x| serde_json::from_str::<Pivot>(x).ok());
        sheets[si].pivots.push(match own {
            Some(q) => Pivot { r: p.r, c: p.c, range: p.range, ..q },
            None => p,
        });
    }
}
