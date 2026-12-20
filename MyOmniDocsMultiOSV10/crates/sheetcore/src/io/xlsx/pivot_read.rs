//! xlsx reading of pivot tables (see pivot_write.rs).

use super::features::{page_rows, quote_sheet};
use super::pivot_write::{own_json, sign, NEXT, PIVOT_EXT, PREVIOUS, SHOW, SUBTOTALS, TESTS};
use crate::addr::Rect;
use crate::io::pivot_records::Records;
use crate::model::{Pivot, PivotCalc, PivotField, PivotFilter, PivotGroup, PivotGroupItem, PivotStyle, PivotTest, PivotTop, PivotValue};
use crate::pivot::data::{all_items, Limits};
use crate::pivot::{func_caption, item_cmp, item_text};
use crate::util::{attr, child, children, parse_xml, Node};
use crate::value::{ErrKind, Value};

fn flag(n: Node, name: &str) -> Option<bool> {
    attr(n, name).map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

fn num<T: std::str::FromStr>(n: Node, name: &str) -> Option<T> {
    attr(n, name)?.parse().ok()
}

/// `2025-01-10T09:30:00` as a serial number.
fn date(t: &str) -> Option<f64> {
    let (d, h) = t.split_once('T').unwrap_or((t, ""));
    let mut p = d.split('-').map(|x| x.parse::<i64>().ok());
    let day = crate::dates::serial(p.next()??, p.next()??, p.next()??).unwrap_or(0.0);
    let t: Vec<f64> = h.trim_end_matches('Z').split(':').filter_map(|x| x.parse().ok()).collect();
    let at = |i: usize| t.get(i).copied().unwrap_or(0.0);
    Some(day + (at(0) * 3600.0 + at(1) * 60.0 + at(2)) / 86_400.0)
}

fn shared(n: Node) -> Value {
    let v = attr(n, "v").unwrap_or("");
    match n.tag_name().name() {
        "n" => v.parse().map(Value::Num).unwrap_or_else(|_| Value::Str(v.into())),
        "d" => date(v).map(Value::Num).unwrap_or_else(|| Value::Str(v.into())),
        "b" => Value::Bool(v == "1" || v.eq_ignore_ascii_case("true")),
        "m" => Value::Empty,
        "e" => ErrKind::parse(v).map(Value::Err).unwrap_or_else(|| Value::Str(v.into())),
        _ => Value::Str(v.into()),
    }
}

/// A field of the cache.
struct Field {
    name: String,
    /// The items that pivot tables refer to by number, and which of them are calculated.
    items: Vec<Value>,
    made: Vec<bool>,
    calculated: bool,
}

impl Field {
    fn text(&self, i: usize) -> String {
        self.items.get(i).map(item_text).unwrap_or_default()
    }
}

fn elements<'a, 'i>(n: Option<Node<'a, 'i>>) -> Vec<Node<'a, 'i>> {
    n.map(|n| n.children().filter(|x| x.is_element()).collect()).unwrap_or_default()
}

/// The records of a cache: a column for every field that is neither a group nor a formula.
pub(super) fn records(cache_xml: &str, records_xml: &str) -> Option<Records> {
    let cx = parse_xml(cache_xml).ok()?;
    let rx = parse_xml(records_xml).ok()?;
    let mut out = Records::default();
    let mut shared_items: Vec<Vec<Value>> = Vec::new();
    for f in children(child(cx.root_element(), "cacheFields")?, "cacheField").filter(|f| flag(*f, "databaseField") != Some(false)) {
        let s = child(f, "sharedItems");
        let list = elements(s);
        out.dates.push(list.iter().any(|n| n.has_tag_name((n.tag_name().namespace().unwrap_or(""), "d"))) || s.is_some_and(|s| flag(s, "containsDate") == Some(true)));
        out.names.push(attr(f, "name").unwrap_or("").to_string());
        shared_items.push(list.iter().map(|n| shared(*n)).collect());
    }
    for r in children(rx.root_element(), "r") {
        let values = elements(Some(r));
        let row = values.iter().zip(&shared_items).map(|(n, s)| if n.tag_name().name() == "x" { num::<usize>(*n, "v").and_then(|k| s.get(k)).cloned().unwrap_or_default() } else { shared(*n) });
        out.rows.push(row.collect());
    }
    Some(out)
}

/// The fields of a cache definition, with the groups and formulas in them.
fn fields(c: Node) -> (Vec<Field>, Vec<PivotGroup>, Vec<PivotCalc>) {
    let nodes: Vec<Node> = child(c, "cacheFields").map(|f| children(f, "cacheField").collect()).unwrap_or_default();
    let mut out: Vec<Field> = Vec::new();
    let mut groups: Vec<PivotGroup> = Vec::new();
    let mut calc: Vec<PivotCalc> = Vec::new();
    let mut raw: Vec<Vec<Value>> = Vec::new();
    for f in &nodes {
        let list = elements(child(*f, "sharedItems"));
        raw.push(list.iter().map(|n| shared(*n)).collect());
        out.push(Field {
            name: attr(*f, "name").unwrap_or("").to_string(),
            items: raw[raw.len() - 1].clone(),
            made: list.iter().map(|n| flag(*n, "f") == Some(true)).collect(),
            calculated: attr(*f, "formula").is_some(),
        });
        if let Some(t) = attr(*f, "formula") {
            calc.push(PivotCalc { name: out[out.len() - 1].name.clone(), formula: format!("={}", t.trim_start_matches('=')), field: String::new() });
        }
    }
    // Ranges first: chosen items may stand on them.
    let mut chosen = Vec::new();
    for (i, f) in nodes.iter().enumerate() {
        let Some(g) = child(*f, "fieldGroup") else { continue };
        let items = elements(child(g, "groupItems"));
        if items.is_empty() {
            continue;
        }
        let base = num::<usize>(g, "base").filter(|b| *b < out.len()).unwrap_or(i);
        out[i].items = items.iter().map(|n| shared(*n)).collect();
        out[i].made = items.iter().map(|n| flag(*n, "f") == Some(true)).collect();
        let field = out[base].name.clone();
        let Some(r) = child(g, "rangePr") else {
            let list: Vec<usize> = elements(child(g, "discretePr")).iter().map(|x| num(*x, "v").unwrap_or(0)).collect();
            chosen.push((i, base, field, list));
            continue;
        };
        let by = match attr(r, "groupBy").unwrap_or("range") {
            "range" => "number",
            unit => unit,
        };
        let step = num::<f64>(r, "groupInterval").unwrap_or(1.0);
        let edge = |n: &str, d: &str| if by == "number" { num::<f64>(r, n) } else { attr(r, d).and_then(date) };
        let start = edge("startNum", "startDate").unwrap_or(0.0);
        // The last day itself belongs to the groups; the file has the one after it.
        let end = edge("endNum", "endDate").map_or(start, |e| if by == "number" { e } else { (e - 1.0).ceil().max(start) });
        let whole = start.fract() == 0.0 && step.fract() == 0.0 && raw[base].iter().all(|v| v.as_num().is_none_or(|n| n.fract() == 0.0)) && child(nodes[base], "sharedItems").is_none_or(|s| !raw[base].is_empty() || flag(s, "containsInteger") == Some(true));
        let l = Limits { start, end, step, whole, ..Default::default() };
        // Groups are known by their place: the names of months differ from language to language.
        let names = all_items(by, &l);
        for (k, t) in names.into_iter().enumerate().take(out[i].items.len()) {
            if matches!(out[i].items[k], Value::Str(_)) && !out[i].made[k] {
                out[i].items[k] = Value::Str(t);
            }
        }
        let auto = |n: &str| flag(r, n) != Some(false);
        groups.push(PivotGroup {
            name: out[i].name.clone(),
            field,
            by: by.into(),
            start: (!auto("autoStart")).then_some(start),
            end: (!auto("autoEnd")).then_some(end),
            step: (by == "number" || (by == "days" && step > 1.0)).then_some(step),
            groups: Vec::new(),
        });
    }
    for (i, base, field, list) in chosen {
        let mut g = PivotGroup { name: out[i].name.clone(), field, by: "items".into(), ..Default::default() };
        for k in 0..out[i].items.len() {
            let name = out[i].text(k);
            let items: Vec<String> = list.iter().enumerate().filter(|(_, x)| **x == k).map(|(b, _)| out[base].text(b)).collect();
            // An item on its own is no group.
            if !items.is_empty() && !(items.len() == 1 && items[0] == name) {
                g.groups.push(PivotGroupItem { name, items });
            }
        }
        groups.push(g);
    }
    for c in child(c, "calculatedItems").map(|x| children(x, "calculatedItem").collect::<Vec<_>>()).unwrap_or_default() {
        let Some(r) = c.descendants().find(|n| n.is_element() && n.tag_name().name() == "reference" && child(*n, "x").is_some()) else { continue };
        let (Some(f), Some(k)) = (num::<usize>(r, "field").or_else(|| num(c, "field")), child(r, "x").and_then(|x| num::<usize>(x, "v"))) else { continue };
        let Some(field) = out.get_mut(f) else { continue };
        if let Some(m) = field.made.get_mut(k) {
            *m = true;
        }
        calc.push(PivotCalc { name: field.text(k), formula: format!("={}", attr(c, "formula").unwrap_or("").trim_start_matches('=')), field: field.name.clone() });
    }
    (out, groups, calc)
}

/// What a pivot filter says: for labels and values a test, for the first items a count.
fn filter(f: Node, p: &mut Pivot, fields: &[Field]) -> Option<()> {
    let field = fields.get(num::<usize>(f, "fld")?)?.name.clone();
    let ty = attr(f, "type")?;
    let by = num(f, "iMeasureFld").unwrap_or(0);
    // "This month", "the first quarter" …: the days are those of the last refresh.
    if crate::cf::period(ty, 1.0).is_some() || (ty.len() > 1 && ty.starts_with(['M', 'Q']) && ty[1..].bytes().all(|b| b.is_ascii_digit())) {
        let dynamic = f.descendants().find(|n| n.is_element() && n.tag_name().name() == "dynamicFilter");
        let days = dynamic.and_then(|n| Some([num::<f64>(n, "val")?, num::<f64>(n, "maxVal")? - 1.0])).filter(|_| !ty.starts_with(['M', 'Q']));
        let period = Some(ty.to_string());
        match p.filters.iter_mut().find(|x| x.field == field) {
            Some(x) => (x.days, x.period) = (days, period),
            None => p.filters.push(PivotFilter { field, days, period, ..Default::default() }),
        }
        return Some(());
    }
    let custom: Vec<Node> = f.descendants().filter(|n| n.is_element() && n.tag_name().name() == "customFilter").collect();
    let val = |i: usize| custom.get(i).and_then(|c| attr(*c, "val")).unwrap_or("").to_string();
    if ty.starts_with("date") {
        let n = |i: usize| val(i).parse::<f64>().ok().or_else(|| date(attr(f, if i == 0 { "stringValue1" } else { "stringValue2" })?));
        const LAST: f64 = 2_958_465.0;
        let days = match ty {
            "dateBetween" => [n(0)?, n(1)?],
            "dateEqual" => [n(0)?, n(1).unwrap_or(n(0)?)],
            "dateNewerThan" => [n(0)? + 1.0, LAST],
            "dateNewerThanOrEqual" => [n(0)?, LAST],
            "dateOlderThan" => [0.0, n(0)? - 1.0],
            "dateOlderThanOrEqual" => [0.0, n(0)?],
            _ => return None,
        };
        match p.filters.iter_mut().find(|x| x.field == field) {
            Some(x) => x.days = Some(days),
            None => p.filters.push(PivotFilter { field, days: Some(days), ..Default::default() }),
        }
        return Some(());
    }
    let set = crate::pivot::edit::field_mut(p, &field);
    if matches!(ty, "count" | "percent" | "sum") {
        let t = f.descendants().find(|n| n.is_element() && n.tag_name().name() == "top10")?;
        set.top = Some(PivotTop { n: num(t, "val")?, kind: if ty == "count" { "items" } else { ty }.into(), bottom: flag(t, "top") == Some(false), by });
        return Some(());
    }
    let &(op, label, _, _, _, _) = TESTS.iter().find(|x| x.1 == ty || x.2 == ty)?;
    if label == ty {
        let a = attr(f, "stringValue1").map(str::to_string).unwrap_or_else(|| val(0).trim_matches('*').to_string());
        let b = attr(f, "stringValue2").map(str::to_string).unwrap_or_else(|| val(1));
        set.label = Some(PivotTest { op: op.into(), a, b, by: 0 });
    } else {
        set.value = Some(PivotTest { op: op.into(), a: val(0), b: val(1), by });
    }
    Some(())
}

/// A pivot table from its definition and cache definition; `n` numbers it, `fmt` knows the number formats.
pub(super) fn read_with(table_xml: &str, cache_xml: &str, n: usize, fmt: &dyn Fn(u32) -> Option<String>) -> Option<Pivot> {
    let tx = parse_xml(table_xml).ok()?;
    let cx = parse_xml(cache_xml).ok()?;
    let t = tx.root_element();
    let c = cx.root_element();
    // Nothing to name when the data is not in this workbook (another file is named by a relationship).
    let cells = child(c, "cacheSource").and_then(|s| child(s, "worksheetSource")).filter(|w| attr(*w, "id").is_none());
    let source = cells.and_then(|w| {
        let area = attr(w, "ref").or(attr(w, "name"))?.replace('$', "");
        Some(match attr(w, "sheet").filter(|_| attr(w, "ref").is_some()) {
            Some(s) => format!("{}!{area}", quote_sheet(s)),
            None => area,
        })
    });
    let source = source.unwrap_or_default();
    let (fields, groups, calc) = fields(c);
    let name_of = |i: i64| -> Option<String> { usize::try_from(i).ok().and_then(|i| fields.get(i)).map(|f| f.name.clone()) };
    let ids = |tag: &str| -> Vec<i64> { child(t, tag).map(|n| children(n, "field").filter_map(|f| num(f, "x")).collect()).unwrap_or_default() };
    let (mut rows, mut cols) = (ids("rowFields"), ids("colFields"));
    let data_nodes: Vec<Node> = child(t, "dataFields").map(|d| children(d, "dataField").collect()).unwrap_or_default();
    let mut p = Pivot { id: format!("pivot{n}"), name: attr(t, "name").unwrap_or("").to_string(), source, groups, calc, ..Default::default() };
    let many = data_nodes.len() > 1;
    for (on_rows, list) in [(true, &mut rows), (false, &mut cols)] {
        if let Some(at) = list.iter().position(|i| *i < 0) {
            list.remove(at);
            if many {
                p.values_on_rows = on_rows;
                p.values_at = (at < list.len()).then_some(at);
            }
        }
    }
    let on_axis = |i: usize| rows.iter().chain(&cols).any(|x| *x == i as i64);
    let pages: Vec<Node> = child(t, "pageFields").map(|f| children(f, "pageField").collect()).unwrap_or_default();
    let view: Vec<Node> = child(t, "pivotFields").map(|f| children(f, "pivotField").collect()).unwrap_or_default();

    // The layout: that of the first row field.
    let lead = rows.first().and_then(|i| view.get(*i as usize)).copied();
    let (compact, outline) = match lead {
        Some(f) => (flag(f, "compact") != Some(false), flag(f, "outline") != Some(false)),
        None => (flag(t, "compact") != Some(false), flag(t, "outline") == Some(true) || flag(t, "compact") != Some(false)),
    };
    p.form = if !outline { "" } else if compact { "compact" } else { "outline" }.into();
    let sample = lead.or_else(|| view.first().copied());
    p.subtotals_top = !p.form.is_empty() && sample.is_some_and(|f| flag(f, "subtotalTop") != Some(false));
    p.blank_rows = sample.is_some_and(|f| flag(f, "insertBlankRow") == Some(true));
    p.repeat_labels = lead.is_some_and(|f| f.descendants().any(|n| n.is_element() && flag(n, "fillDownLabels") == Some(true)));

    // Every field: how it is sorted, totalled, folded, and what it hides.
    let funcs_of = |f: Node| -> Vec<String> {
        let mut v: Vec<String> = if flag(f, "defaultSubtotal") == Some(false) { Vec::new() } else { vec!["auto".into()] };
        v.extend(SUBTOTALS.iter().filter(|s| flag(f, s.1) == Some(true)).map(|s| s.0.to_string()));
        v
    };
    // The innermost field of an axis has no subtotals, whatever the file says.
    let outer: Vec<i64> = [&rows, &cols].into_iter().flat_map(|l| l.iter().take(l.len().saturating_sub(1)).copied()).collect();
    let first = outer.first().or(rows.first()).or(cols.first()).and_then(|i| view.get(*i as usize));
    p.subtotals = first.is_none_or(|f| !funcs_of(*f).is_empty());
    let mut shown: Vec<Option<Vec<String>>> = Vec::new();
    for (i, f) in view.iter().enumerate() {
        let Some(field) = fields.get(i) else { break };
        let mut set = PivotField { field: field.name.clone(), caption: attr(*f, "name").filter(|n| *n != field.name).unwrap_or("").to_string(), ..Default::default() };
        let items: Vec<(usize, Node)> = child(*f, "items").map(|l| children(l, "item").filter(|x| attr(*x, "t").is_none_or(|t| t == "data")).filter_map(|x| Some((num(x, "x")?, x))).collect()).unwrap_or_default();
        shown.push(items.iter().any(|(_, x)| flag(*x, "h") == Some(true)).then(|| items.iter().filter(|(_, x)| flag(*x, "h") != Some(true)).map(|(k, _)| field.text(*k)).collect()));
        set.collapsed = items.iter().filter(|(_, x)| flag(*x, "sd") == Some(false)).map(|(k, _)| field.text(*k)).collect();
        set.sort = match attr(*f, "sortType") {
            Some("ascending") => "asc",
            Some("descending") => "desc",
            _ => "",
        }
        .into();
        if let Some(scope) = child(*f, "autoSortScope") {
            let refs: Vec<Node> = scope.descendants().filter(|n| n.is_element() && n.tag_name().name() == "reference").collect();
            if let Some(r) = refs.iter().find(|r| attr(**r, "field") == Some("4294967294")) {
                set.sort_by = child(*r, "x").and_then(|x| num(x, "v")).or(Some(0));
                for r in &refs {
                    let Some(other) = num::<usize>(*r, "field").and_then(|k| fields.get(k)) else { continue };
                    let Some(k) = child(*r, "x").and_then(|x| num::<usize>(x, "v")) else { continue };
                    set.sort_at.push(crate::model::PivotItem { field: other.name.clone(), item: other.text(k) });
                }
            }
        }
        if set.sort.is_empty() && on_axis(i) {
            let real: Vec<usize> = items.iter().map(|x| x.0).filter(|k| field.made.get(*k) != Some(&true)).collect();
            let ranged = p.groups.iter().any(|g| g.name == field.name && g.by != "items");
            let sorted = real.windows(2).all(|w| if ranged { w[0] < w[1] } else { item_cmp(&field.items.get(w[0]).cloned().unwrap_or_default(), &field.items.get(w[1]).cloned().unwrap_or_default()).is_le() });
            if !sorted {
                set.sort = "manual".into();
                set.order = items.iter().map(|x| field.text(x.0)).collect();
            }
        }
        if outer.contains(&(i as i64)) {
            let own = funcs_of(*f);
            let plain: Vec<String> = if p.subtotals { vec!["auto".into()] } else { Vec::new() };
            if own != plain {
                set.subtotals = Some(own);
            }
        }
        if set != (PivotField { field: field.name.clone(), ..Default::default() }) {
            p.fields.push(set);
        }
    }

    // Filters: report filters, hidden items of the axes, and those of fields that only a slicer shows.
    for x in &pages {
        let Some(i) = num::<usize>(*x, "fld") else { continue };
        let Some(field) = fields.get(i) else { continue };
        let one = num::<usize>(*x, "item").and_then(|k| {
            // The place among the field's items.
            let it = view.get(i).and_then(|f| child(*f, "items")).and_then(|l| children(l, "item").filter(|x| attr(*x, "x").is_some()).nth(k));
            it.and_then(|it| num::<usize>(it, "x")).map(|k| field.text(k))
        });
        p.filters.push(PivotFilter { field: field.name.clone(), items: one.map(|o| vec![o]).or_else(|| shown.get(i).cloned().flatten()), ..Default::default() });
    }
    for i in rows.iter().chain(&cols) {
        if let Some(Some(v)) = shown.get(*i as usize) {
            p.filters.push(PivotFilter { field: name_of(*i).unwrap_or_default(), items: Some(v.clone()), ..Default::default() });
        }
    }
    for (i, v) in shown.iter().enumerate() {
        if let (Some(v), Some(name)) = (v, name_of(i as i64)) {
            if !p.filters.iter().any(|f| f.field == name) {
                p.filters.push(PivotFilter { field: name, items: Some(v.clone()), ..Default::default() });
            }
        }
    }
    if let Some(list) = child(t, "filters") {
        for f in children(list, "filter") {
            filter(f, &mut p, &fields);
        }
    }
    let visible = |f: &str| pages.iter().filter_map(|x| num::<i64>(*x, "fld")).chain(rows.iter().copied()).chain(cols.iter().copied()).any(|i| name_of(i).as_deref() == Some(f));
    let by_slicer: Vec<serde_json::Value> = p.filters.iter().filter(|f| !visible(&f.field)).map(|f| serde_json::Value::String(f.field.clone())).collect();
    if !by_slicer.is_empty() {
        p.extra.insert("slicerFields".into(), serde_json::Value::Array(by_slicer));
    }

    // Values.
    for d in &data_nodes {
        let Some(i) = num::<usize>(*d, "fld") else { continue };
        let Some(field) = fields.get(i) else { continue };
        let func = attr(*d, "subtotal").unwrap_or("sum").to_string();
        let name = attr(*d, "name").unwrap_or("").trim_end().to_string();
        let default = [true, false].iter().any(|ko| func_caption(&func, &field.name, *ko) == name);
        let newer = d.descendants().find_map(|n| attr(n, "pivotShowAs"));
        let show = SHOW.iter().find(|s| newer.map_or_else(|| Some(s.1) == attr(*d, "showDataAs") && !s.1.is_empty(), |x| s.2 == x));
        let mut v = PivotValue { field: field.name.clone(), name: if default { String::new() } else { name }, func, ..Default::default() };
        if let Some(s) = show {
            v.show_as = s.0.into();
            if !matches!(s.0, "grand" | "row" | "col" | "index" | "parentRow" | "parentCol") {
                let base = num::<usize>(*d, "baseField").unwrap_or(0);
                v.base_field = name_of(base as i64).unwrap_or_default();
                if matches!(s.0, "diff" | "pctDiff" | "pctOf") {
                    v.base_item = match attr(*d, "baseItem").unwrap_or("0") {
                        PREVIOUS => "@previous".into(),
                        NEXT => "@next".into(),
                        k => {
                            let it = view.get(base).and_then(|f| child(*f, "items")).and_then(|l| children(l, "item").filter(|x| attr(*x, "x").is_some()).nth(k.parse().unwrap_or(0)));
                            it.and_then(|it| num::<usize>(it, "x")).and_then(|k| fields.get(base).map(|f| f.text(k))).unwrap_or_default()
                        }
                    };
                }
            }
        }
        if let Some(code) = num::<u32>(*d, "numFmtId").filter(|i| *i > 0).and_then(fmt) {
            let percent = !matches!(v.show_as.as_str(), "" | "diff" | "running" | "rankAsc" | "rankDesc" | "index");
            if !(percent && code == "0.00%") && code != "General" {
                v.num_fmt = code;
            }
        }
        p.values.push(v);
    }
    let loc = child(t, "location").and_then(|l| attr(l, "ref")).and_then(Rect::parse)?;
    let range = Rect::new(loc.r1.saturating_sub(page_rows(pages.len())), loc.c1, loc.r2, loc.c2);
    p.r = range.r1;
    p.c = range.c1;
    p.range = Some(range);
    p.rows = rows.iter().filter_map(|&i| name_of(i)).collect();
    p.cols = cols.iter().filter_map(|&i| name_of(i)).collect();
    p.row_totals = flag(t, "rowGrandTotals") != Some(false);
    p.col_totals = flag(t, "colGrandTotals") != Some(false);
    p.empty_text = attr(t, "missingCaption").unwrap_or("").to_string();
    p.error_text = attr(t, "errorCaption").filter(|_| flag(t, "showError") == Some(true)).unwrap_or("").to_string();
    let on = |s: Node, k: &str| flag(s, k) == Some(true);
    let style = child(t, "pivotTableStyleInfo").map(|s| PivotStyle { name: attr(s, "name").unwrap_or("None").to_string(), row_headers: on(s, "showRowHeaders"), col_headers: on(s, "showColHeaders"), row_stripes: on(s, "showRowStripes"), col_stripes: on(s, "showColStripes") });
    p.style = style.filter(|s| *s != PivotStyle { name: "PivotStyleLight16".into(), ..Default::default() });
    // A calculated field is only known from its formula; one the table does not use is kept all the same.
    debug_assert!(fields.iter().all(|f| !f.calculated || p.calc.iter().any(|c| c.name == f.name)));

    // Kept as it was written, unless another program changed the table since.
    let own = t.descendants().find(|n| n.is_element() && n.tag_name().name() == "ext" && attr(*n, "uri") == Some(PIVOT_EXT)).and_then(|e| child(e, "pivot"));
    if let Some(o) = own.filter(|o| attr(*o, "seen") == Some(seen(&p).as_str())) {
        if let Some(q) = o.text().and_then(|x| serde_json::from_str::<Pivot>(x).ok()) {
            return Some(Pivot { r: p.r, c: p.c, range: p.range, ..q });
        }
    }
    Some(p)
}

/// The mark of what a reader makes of a table (its number in the file does not count).
pub(super) fn seen(p: &Pivot) -> String {
    sign(&own_json(&Pivot { id: String::new(), ..p.clone() }))
}
