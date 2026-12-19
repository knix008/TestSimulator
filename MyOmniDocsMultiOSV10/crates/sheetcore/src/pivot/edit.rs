//! Changes to a pivot table (grouping, folding, listing the records behind a value) and what the page asks about one.

use super::data::{self, Data};
use super::engine::{Engine, ANY};
use super::layout::{self, Kind, Level, LineKind};
use super::{calc, draw, item_text, page_filters};
use crate::addr::Rect;
use crate::model::{Doc, Pivot, PivotField, PivotGroup, PivotGroupItem, Style};
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

pub const OPS: [&str; 5] = ["pivotGroup", "pivotUngroup", "pivotExpand", "pivotMoveItem", "pivotDetail"];
pub const FUNCS: [&str; 11] = ["sum", "count", "average", "min", "max", "product", "countNums", "stdDev", "stdDevp", "var", "varp"];
pub const SHOW_AS: [&str; 15] = ["", "grand", "row", "col", "parentRow", "parentCol", "parent", "pctOf", "diff", "pctDiff", "running", "pctRunning", "rankAsc", "rankDesc", "index"];
/// Date units, the smallest first.
pub const UNITS: [&str; 7] = ["seconds", "minutes", "hours", "days", "months", "quarters", "years"];

/// Refuses a pivot table that cannot be worked out.
pub fn check(doc: &Doc, home: usize, p: &Pivot) -> Result<(), String> {
    for v in &p.values {
        if !FUNCS.contains(&v.func.as_str()) {
            return Err(format!("invalid: no summary function {}", v.func));
        }
        if !SHOW_AS.contains(&v.show_as.as_str()) {
            return Err(format!("invalid: values cannot be shown as {}", v.show_as));
        }
    }
    if let Some(f) = p.fields.iter().flat_map(|f| f.subtotals.iter().flatten()).find(|f| f.as_str() != "auto" && !FUNCS.contains(&f.as_str())) {
        return Err(format!("invalid: no summary function {f}"));
    }
    if let Some(g) = p.groups.iter().find(|g| g.by != "number" && g.by != "items" && !UNITS.contains(&g.by.as_str())) {
        return Err(format!("invalid: cannot group by {}", g.by));
    }
    let d = Data::new(doc, home, p)?;
    let mut names = d.src.fields.clone();
    names.extend(p.calc.iter().filter(|c| c.field.is_empty()).map(|c| c.name.clone()));
    for (i, c) in p.calc.iter().enumerate() {
        if c.name.trim().is_empty() {
            return Err("invalid: a calculated field needs a name".into());
        }
        if p.calc[..i].iter().any(|o| o.field.eq_ignore_ascii_case(&c.field) && o.name.eq_ignore_ascii_case(&c.name)) || (c.field.is_empty() && d.raw(&c.name).is_some()) {
            return Err(format!("invalid: the name \"{}\" is taken", c.name));
        }
        if c.field.is_empty() {
            calc::compile(&c.formula, &names, None)?;
        } else {
            let mut items: Vec<String> = d.items(d.find(&c.field)?).iter().map(item_text).collect();
            if items.iter().any(|t| t.eq_ignore_ascii_case(&c.name)) {
                return Err(format!("invalid: the name \"{}\" is taken", c.name));
            }
            items.extend(p.calc.iter().filter(|o| o.field.eq_ignore_ascii_case(&c.field)).map(|o| o.name.clone()));
            calc::compile(&c.formula, &items, Some(&c.field))?;
        }
    }
    Ok(())
}

/// The pivot table an op is about.
fn target(wb: &Workbook, si: usize, op: &Json) -> Result<(usize, usize), String> {
    let id = op.get("id").and_then(Json::as_str).unwrap_or("");
    super::locate(&wb.doc, si, id).ok_or_else(|| format!("no pivot table {id}"))
}

fn texts(v: Option<&Json>) -> Vec<String> {
    match v {
        Some(Json::Array(a)) => a.iter().map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())).collect(),
        Some(Json::String(s)) => vec![s.clone()],
        _ => Vec::new(),
    }
}

/// `want`, or `want` with the first free number after it.
fn unique(taken: &dyn Fn(&str) -> bool, want: &str, sep: &str, from: usize) -> String {
    if from > 1 && !taken(want) {
        return want.into();
    }
    (from..).map(|n| format!("{want}{sep}{n}")).find(|n| !taken(n)).unwrap_or_default()
}

/// Takes out everything that names a field which is no longer there.
fn tidy(doc: &Doc, home: usize, p: &mut Pivot) -> Result<(), String> {
    let names: Vec<String> = super::source(doc, home, &p.source)?.fields;
    loop {
        // A group on a group that went away goes too.
        let have: Vec<String> = p.groups.iter().map(|g| g.name.clone()).collect();
        let n = p.groups.len();
        p.groups.retain(|g| names.iter().chain(&have).any(|x| x.eq_ignore_ascii_case(&g.field)));
        if n == p.groups.len() {
            break;
        }
    }
    let d = Data::new(doc, home, p)?;
    let ok = |n: &String| d.find(n).is_ok();
    p.rows.retain(ok);
    p.cols.retain(ok);
    p.filters.retain(|f| ok(&f.field));
    p.fields.retain(|f| ok(&f.field));
    p.calc.retain(|c| c.field.is_empty() || ok(&c.field));
    Ok(())
}

fn forget_items(p: &mut Pivot, field: &str) {
    for f in p.filters.iter_mut().filter(|f| f.field.eq_ignore_ascii_case(field)) {
        f.items = None;
    }
    for f in p.fields.iter_mut() {
        f.sort_at.retain(|x| !x.field.eq_ignore_ascii_case(field));
    }
    for f in p.fields.iter_mut().filter(|f| f.field.eq_ignore_ascii_case(field)) {
        f.collapsed.clear();
        f.order.clear();
        f.label = None;
    }
    p.calc.retain(|c| c.field.is_empty() || !c.field.eq_ignore_ascii_case(field));
}

/// Takes the number and date groups of a field away (and the year, quarter … fields made with them).
fn ungroup_values(p: &mut Pivot, field: &str) -> bool {
    let root = p.groups.iter().find(|g| g.by != "items" && g.name.eq_ignore_ascii_case(field)).map(|g| g.field.clone()).unwrap_or_else(|| field.to_string());
    let gone: Vec<String> = p.groups.iter().filter(|g| g.by != "items" && g.field.eq_ignore_ascii_case(&root)).map(|g| g.name.clone()).collect();
    p.groups.retain(|g| g.by == "items" || !g.field.eq_ignore_ascii_case(&root));
    for n in gone.iter().filter(|n| !n.eq_ignore_ascii_case(&root)) {
        p.rows.retain(|x| !x.eq_ignore_ascii_case(n));
        p.cols.retain(|x| !x.eq_ignore_ascii_case(n));
    }
    if !gone.is_empty() {
        forget_items(p, &root);
    }
    !gone.is_empty()
}

pub fn field_mut<'a>(p: &'a mut Pivot, name: &str) -> &'a mut PivotField {
    let i = p.fields.iter().position(|f| f.field.eq_ignore_ascii_case(name)).unwrap_or_else(|| {
        p.fields.push(PivotField { field: name.to_string(), ..Default::default() });
        p.fields.len() - 1
    });
    &mut p.fields[i]
}

fn group(wb: &Workbook, si: usize, p: &mut Pivot, op: &Json) -> Result<(), String> {
    let ko = wb.lang.starts_with("ko");
    let field = op.get("field").and_then(Json::as_str).ok_or("missing field")?.to_string();
    let num = |k: &str| op.get(k).and_then(Json::as_f64);
    let items = texts(op.get("items"));
    if !items.is_empty() {
        // Chosen items become one group of a field of their own.
        let d = Data::new(&wb.doc, si, p)?;
        let base = d.name(d.find(&field)?).to_string();
        let at = p.groups.iter().position(|g| g.by == "items" && g.field.eq_ignore_ascii_case(&base)).unwrap_or_else(|| {
            let made = p.groups.iter().any(|g| g.by == "items" && g.name == base);
            let stem = if made { base.trim_end_matches(|c: char| c.is_ascii_digit()).to_string() } else { base.clone() };
            let name = (2..).map(|n| format!("{stem}{n}")).find(|n| d.find(n).is_err()).unwrap_or_default();
            for axis in [&mut p.rows, &mut p.cols] {
                if let Some(i) = axis.iter().position(|x| x.eq_ignore_ascii_case(&base)) {
                    axis.insert(i, name.clone());
                }
            }
            p.groups.push(PivotGroup { name, field: base.clone(), by: "items".into(), ..Default::default() });
            p.groups.len() - 1
        });
        let g = &mut p.groups[at];
        for x in &mut g.groups {
            x.items.retain(|i| !items.contains(i));
        }
        g.groups.retain(|x| !x.items.is_empty());
        let taken = |n: &str| g.groups.iter().any(|x| x.name.eq_ignore_ascii_case(n));
        let name = match op.get("name").and_then(Json::as_str).map(str::trim).filter(|n| !n.is_empty()) {
            Some(n) if !taken(n) => n.to_string(),
            Some(_) => return Err("invalid: there is already a group with this name".into()),
            None => unique(&taken, if ko { "그룹" } else { "Group" }, "", 1),
        };
        g.groups.push(PivotGroupItem { name, items });
        let made = g.name.clone();
        forget_items(p, &made);
        return Ok(());
    }
    let mut by = texts(op.get("by"));
    if by.is_empty() {
        return Err("invalid: choose how to group".into());
    }
    let root = p.groups.iter().find(|g| g.by != "items" && g.name.eq_ignore_ascii_case(&field)).map(|g| g.field.clone()).unwrap_or(field);
    let src = super::source(&wb.doc, si, &p.source)?;
    let col = src.fields.iter().position(|f| f.eq_ignore_ascii_case(&root)).ok_or_else(|| format!("invalid: no field \"{root}\" in the source"))?;
    let root = src.fields[col].clone();
    if !src.records.iter().any(|r| matches!(r[col], Value::Num(_))) {
        return Err("invalid: only numbers and dates can be grouped this way".into());
    }
    let step = num("step");
    if step.is_some_and(|s| s <= 0.0) || matches!((num("start"), num("end")), (Some(a), Some(b)) if a >= b) {
        return Err("invalid: the start, end or step of the groups".into());
    }
    let make = |name: String, unit: &str| PivotGroup { name, field: root.clone(), by: unit.into(), start: num("start"), end: num("end"), step: step.filter(|_| unit == "number" || unit == "days"), groups: Vec::new() };
    ungroup_values(p, &root);
    if by.iter().any(|b| b == "number") {
        p.groups.insert(0, make(root.clone(), "number"));
        return Ok(());
    }
    if by.iter().any(|b| !UNITS.contains(&b.as_str())) {
        return Err("invalid: no such date unit".into());
    }
    by.sort_by_key(|b| UNITS.iter().position(|u| u == b));
    by.dedup();
    let mut made = vec![make(root.clone(), &by[0])];
    for unit in &by[1..] {
        let word = match (unit.as_str(), ko) {
            ("minutes", true) => "분",
            ("hours", true) => "시간",
            ("days", true) => "일",
            ("months", true) => "월",
            ("quarters", true) => "분기",
            ("years", true) => "연",
            ("minutes", _) => "Minutes",
            ("hours", _) => "Hours",
            ("days", _) => "Days",
            ("months", _) => "Months",
            ("quarters", _) => "Quarters",
            _ => "Years",
        };
        let taken = |n: &str| src.fields.iter().any(|f| f.eq_ignore_ascii_case(n)) || p.groups.iter().any(|g| g.name.eq_ignore_ascii_case(n));
        let name = unique(&taken, &format!("{word} ({root})"), " ", 2);
        for axis in [&mut p.rows, &mut p.cols] {
            if let Some(i) = made.iter().filter_map(|g| axis.iter().position(|x| x.eq_ignore_ascii_case(&g.name))).min() {
                axis.insert(i, name.clone());
            }
        }
        made.push(make(name, unit));
    }
    p.groups.splice(0..0, made);
    Ok(())
}

fn ungroup(p: &mut Pivot, op: &Json) -> Result<(), String> {
    let field = op.get("field").and_then(Json::as_str).ok_or("missing field")?.to_string();
    let items = texts(op.get("items"));
    // A field of chosen items: one group of it, or all.
    let values = p.groups.iter().any(|g| g.by != "items" && g.name.eq_ignore_ascii_case(&field));
    let own = p.groups.iter().position(|g| g.by == "items" && g.name.eq_ignore_ascii_case(&field)).or_else(|| p.groups.iter().position(|g| g.by == "items" && g.field.eq_ignore_ascii_case(&field)).filter(|_| !values));
    if let Some(i) = own {
        if items.is_empty() {
            p.groups[i].groups.clear();
        } else {
            p.groups[i].groups.retain(|g| !items.contains(&g.name) && !g.items.iter().any(|x| items.contains(x)));
        }
        let name = p.groups[i].name.clone();
        if p.groups[i].groups.is_empty() {
            p.groups.remove(i);
        }
        forget_items(p, &name);
        return Ok(());
    }
    if ungroup_values(p, &field) {
        return Ok(());
    }
    Err("invalid: the field is not grouped".into())
}

pub fn run(wb: &mut Workbook, si: usize, kind: &str, op: &Json, fx: &mut crate::ops::Effects) -> Result<(), String> {
    let (psi, pi) = target(wb, si, op)?;
    let mut p = wb.doc.sheets[psi].pivots[pi].clone();
    match kind {
        "pivotGroup" => group(wb, psi, &mut p, op)?,
        "pivotUngroup" => ungroup(&mut p, op)?,
        "pivotExpand" => {
            let d = Data::new(&wb.doc, psi, &p)?;
            let col = d.find(op.get("field").and_then(Json::as_str).ok_or("missing field")?)?;
            let items = texts(op.get("item"));
            let fold = op.get("collapsed").and_then(Json::as_bool).unwrap_or(true);
            let all: Vec<String> = d.items(col).iter().map(item_text).collect();
            let f = field_mut(&mut p, d.name(col));
            if items.is_empty() {
                f.collapsed = if fold { all } else { Vec::new() };
            } else {
                f.collapsed.retain(|x| !items.contains(x));
                if fold {
                    f.collapsed.extend(items);
                }
            }
        }
        "pivotMoveItem" => {
            let ko = wb.lang.starts_with("ko");
            let (name, order) = moved(&Engine::new(&wb.doc, psi, &p, ko)?, op)?;
            let f = field_mut(&mut p, &name);
            (f.sort, f.sort_by, f.order) = ("manual".into(), None, order);
            f.sort_at.clear();
        }
        _ => {
            let at = |k: &str| op.get(k).and_then(Json::as_u64).unwrap_or(0) as u32;
            detail(wb, psi, &p, at("r"), at("c"))?;
            fx.full = true;
            return Ok(());
        }
    }
    p.fields.retain(|f| *f != PivotField { field: f.field.clone(), ..Default::default() });
    tidy(&wb.doc, psi, &mut p)?;
    check(&wb.doc, psi, &p)?;
    wb.doc.sheet_mut(psi).pivots[pi] = p;
    fx.changed.extend(draw(wb, psi, pi)?);
    fx.full = true;
    Ok(())
}

/// The order of a field's items after one of them goes one place up (`by` -1) or down (1) among its neighbours.
fn moved(e: &Engine, op: &Json) -> Result<(String, Vec<String>), String> {
    let text = |k: &str| op.get(k).and_then(Json::as_str).ok_or_else(|| format!("missing {k}"));
    let (field, item) = (text("field")?, text("item")?);
    let down = op.get("by").and_then(Json::as_f64).unwrap_or(1.0) > 0.0;
    let f = e.axis.iter().position(|a| a.name.eq_ignore_ascii_case(field)).ok_or("invalid: choose an item of a row or column field")?;
    let from = if f < e.nrow { 0 } else { e.nrow };
    let l = layout::place(e, None, false);
    // The items in the order they stand in, all of them and under each outer item.
    let mut all: Vec<u32> = Vec::new();
    let mut under: Vec<(Vec<u32>, Vec<u32>)> = Vec::new();
    for line in if f < e.nrow { &l.row_lines } else { &l.col_lines } {
        let i = line.a[f];
        if i == ANY {
            continue;
        }
        if !all.contains(&i) {
            all.push(i);
        }
        let outer = line.a[from..f].to_vec();
        match under.iter_mut().find(|x| x.0 == outer) {
            Some((_, v)) if v.contains(&i) => {}
            Some((_, v)) => v.push(i),
            None => under.push((outer, vec![i])),
        }
    }
    let items = &e.axis[f].items;
    let me = all.iter().copied().find(|i| items[*i as usize].text == item).ok_or("invalid: choose an item of a row or column field")?;
    let next = under.iter().find_map(|(_, v)| {
        let i = v.iter().position(|x| *x == me)?;
        v.get(if down { i + 1 } else { i.wrapping_sub(1) }).copied()
    });
    if let Some(n) = next {
        all.retain(|x| *x != me);
        let i = all.iter().position(|x| *x == n).unwrap_or(0);
        all.insert(i + usize::from(down), me);
    }
    Ok((e.axis[f].name.clone(), all.iter().map(|i| items[*i as usize].text.clone()).collect()))
}

/// Lists the records behind a value on a new sheet before the pivot table's.
fn detail(wb: &mut Workbook, si: usize, p: &Pivot, r: u32, c: u32) -> Result<(), String> {
    const WHERE: &str = "invalid: choose a value of the pivot table";
    let ko = wb.lang.starts_with("ko");
    let (rect, sheet, fields, recs) = {
        let e = Engine::new(&wb.doc, si, p, ko)?;
        let l = layout::place(&e, None, ko);
        let i = r.checked_sub(p.r + l.first_row).ok_or(WHERE)? as usize;
        let j = c.checked_sub(p.c + l.first_col).ok_or(WHERE)? as usize;
        let (rl, cl) = l.row_lines.get(i).filter(|x| x.kind != LineKind::Blank).zip(l.col_lines.get(j)).ok_or(WHERE)?;
        let a: Vec<u32> = (0..rl.a.len()).map(|f| if f < e.nrow { rl.a[f] } else { cl.a[f] }).collect();
        (e.data.src.rect, e.data.src.sheet, e.data.src.fields.clone(), e.records(&a))
    };
    // The records leave the empty rows of the source out, so their rows are counted again.
    let src = wb.doc.sheets[sheet].clone();
    let rows: Vec<u32> = (rect.r1 + 1..=rect.r2).filter(|r| (rect.c1..=rect.c2).any(|c| !src.value(*r, c).is_empty())).collect();
    let taken = |n: &str| wb.doc.sheets.iter().any(|s| s.name.eq_ignore_ascii_case(n));
    let name = unique(&taken, if ko { "세부" } else { "Detail" }, "", 1);
    wb.doc.sheets.insert(si, std::sync::Arc::new(crate::model::Sheet::new(&name)));
    wb.invalidate();
    let head = wb.styles.add(Style { bold: Some(true), fill: Some("#dde7f5".into()), ..Default::default() });
    for (k, f) in fields.iter().enumerate() {
        wb.set_input(si, 0, k as u32, &crate::io::input_for_value(&Value::Str(f.clone()), "General"))?;
        let s = wb.doc.sheet_mut(si);
        s.cell_mut(0, k as u32).style = head;
        if let Some(w) = src.col_widths.get(&(rect.c1 + k as u32)) {
            s.col_widths.insert(k as u32, *w);
        }
    }
    for (n, rec) in recs.iter().enumerate() {
        let Some(from) = rows.get(*rec) else { continue };
        let to = n as u32 + 1;
        for k in 0..rect.cols() {
            let Some(cell) = src.get(*from, rect.c1 + k) else { continue };
            wb.set_input(si, to, k, &crate::io::input_for_value(&cell.value, "General"))?;
            let s = wb.doc.sheet_mut(si);
            s.cell_mut(to, k).style = cell.style;
            s.tidy(to, k);
        }
    }
    wb.doc.active = si;
    Ok(())
}

// ───────────────────────── what the page asks

/// The fields of a pivot table (or of a source range): names, items with their labels, kinds and groups.
pub fn fields_json(wb: &Workbook, si: usize, args: &Json) -> Result<Json, String> {
    let mut p: Pivot = match args.get("pivot") {
        Some(Json::String(id)) => super::locate(&wb.doc, si, id).map(|(s, i)| wb.doc.sheets[s].pivots[i].clone()).ok_or_else(|| format!("no pivot table {id}"))?,
        Some(v @ Json::Object(_)) => serde_json::from_value(v.clone()).map_err(|e| format!("bad pivot table: {e}"))?,
        _ => Pivot::default(),
    };
    if let Some(s) = args.get("source").and_then(Json::as_str) {
        p.source = s.to_string();
    }
    let ko = wb.lang.starts_with("ko");
    let d = Data::new(&wb.doc, si, &p)?;
    let s = &d.src;
    let mut out = json!({ "fields": [], "items": [], "labels": [], "kinds": [], "by": [], "limits": [], "calc": p.calc });
    let mut push = |k: &str, v: Json| {
        if let Some(a) = out[k].as_array_mut() {
            a.push(v);
        }
    };
    for col in d.columns() {
        let root = d.root(col);
        let nums = s.records.iter().any(|r| matches!(r[root], Value::Num(_)));
        let other = s.records.iter().any(|r| !matches!(r[root], Value::Num(_) | Value::Empty));
        let sheet = &wb.doc.sheets[s.sheet];
        let first = (s.rect.r1 + 1..=s.rect.r2).filter_map(|r| sheet.get(r, s.rect.c1 + root as u32)).find(|x| matches!(x.value, Value::Num(_)));
        let fmt = first.map(|x| wb.styles.num_fmt(x.style).to_string()).unwrap_or_default();
        let date = crate::numfmt::is_date_format(&fmt);
        let g = d.group(col);
        let list = d.items(col);
        let label = |v: &Value| match (g, v) {
            (Some(g), Value::Str(t)) => data::shown(&g.by, t, ko),
            (_, Value::Num(_)) if date => crate::numfmt::format(v, &fmt).text,
            _ => item_text(v),
        };
        push("fields", json!(d.name(col)));
        push("labels", json!(list.iter().map(label).collect::<Vec<_>>()));
        push("items", json!(list.iter().map(item_text).collect::<Vec<_>>()));
        push("kinds", json!(if date { "date" } else if nums && !other { "number" } else { "text" }));
        push("by", json!(g.map(|g| g.by.clone())));
        let l = data::limits(&PivotGroup { by: if date { "days".into() } else { "number".into() }, ..Default::default() }, s.records.iter().map(|r| &r[root]));
        push("limits", if nums { json!({ "start": l.start, "end": l.end, "step": l.step }) } else { Json::Null });
    }
    Ok(out)
}

/// The buttons the page draws on a sheet's pivot tables: `folds` (items that open and close) and `menus` (the
/// names of fields, with the drop-down for sorting and filtering; `on`: something filters the field).
pub fn folds_json(wb: &Workbook, si: usize) -> Json {
    let ko = wb.lang.starts_with("ko");
    let (mut out, mut menus) = (Vec::new(), Vec::new());
    for p in &wb.doc.sheets[si].pivots {
        let Ok(e) = Engine::new(&wb.doc, si, p, ko) else { continue };
        let l = layout::place(&e, None, ko);
        let mut menu = |r: u32, c: u32, fields: Vec<&str>| {
            let on = fields.iter().any(|f| {
                p.filters.iter().any(|x| x.field.eq_ignore_ascii_case(f) && (x.items.is_some() || x.days.is_some() || x.period.is_some())) || p.fields.iter().any(|x| x.field.eq_ignore_ascii_case(f) && (x.label.is_some() || x.value.is_some() || x.top.is_some()))
            });
            menus.push(json!({ "id": p.id, "r": p.r + r, "c": p.c + c, "fields": fields, "on": on }));
        };
        let names = |levels: &[Level]| -> Vec<(usize, &str)> { levels.iter().enumerate().filter_map(|(d, l)| if let Level::Field(f) = l { Some((d, e.axis[*f].name.as_str())) } else { None }).collect() };
        let mut row = 0;
        for i in page_filters(p) {
            if e.data.find(&p.filters[i].field).is_ok() {
                menu(row, 1, vec![&p.filters[i].field]);
                row += 1;
            }
        }
        let (rows, cols) = (names(&l.row_levels), names(&l.col_levels));
        if p.form == "compact" {
            if !rows.is_empty() {
                menu(l.first_row - 1, 0, rows.iter().map(|x| x.1).collect());
            }
            if !cols.is_empty() && cols[0].0 == 0 {
                menu(l.head, 0, cols.iter().map(|x| x.1).collect());
            }
        } else {
            rows.iter().for_each(|(d, n)| menu(l.first_row - 1, *d as u32, vec![n]));
            cols.iter().for_each(|(d, n)| menu(l.head + *d as u32, l.first_col - 1, vec![n]));
        }
        out.extend(l.folds.iter().map(|(r, c, f, i, folded)| json!({ "id": p.id, "r": p.r + r, "c": p.c + c, "field": e.axis[*f].name, "item": e.axis[*f].items[*i as usize].text, "collapsed": folded })));
    }
    json!({ "folds": out, "menus": menus })
}

/// What a cell of a pivot table is: a field's name, an item, a value …
pub fn cell_json(wb: &Workbook, si: usize, args: &Json) -> Result<Json, String> {
    let at = |k: &str| args.get(k).and_then(Json::as_u64).unwrap_or(0) as u32;
    let (r, c) = (at("r"), at("c"));
    let Some(p) = wb.doc.sheets[si].pivots.iter().find(|p| p.range.is_some_and(|x: Rect| x.contains(r, c))) else { return Ok(Json::Null) };
    let ko = wb.lang.starts_with("ko");
    let e = Engine::new(&wb.doc, si, p, ko)?;
    let l = layout::place(&e, Some(&wb.styles), ko);
    let (dr, dc) = (r - p.r, c - p.c);
    let only = (p.values.len() == 1).then_some(0);
    let mut out = json!({ "id": p.id, "kind": "none" });
    let field = |out: &mut Json, f: usize| {
        let a = &e.axis[f];
        out["field"] = json!(a.name);
        out["axis"] = json!(if f < e.nrow { "rows" } else { "cols" });
        out["by"] = json!(e.data.group(a.col).map(|g| g.by.clone()));
        out["base"] = json!(e.data.group(a.col).map(|g| e.data.name(g.base).to_string()));
        out["outer"] = json!(f + 1 < if f < e.nrow { e.nrow } else { e.axis.len() });
    };
    let pages = page_filters(p);
    if (dr as usize) < pages.len() {
        out["kind"] = json!("page");
        out["field"] = json!(p.filters[pages[dr as usize]].field);
        return Ok(out);
    }
    if let (Some(i), Some(j)) = (dr.checked_sub(l.first_row), dc.checked_sub(l.first_col)) {
        let (Some(rl), Some(cl)) = (l.row_lines.get(i as usize), l.col_lines.get(j as usize)) else { return Ok(out) };
        if rl.kind == LineKind::Blank {
            return Ok(out);
        }
        out["kind"] = json!("value");
        out["value"] = json!(rl.value.or(cl.value).or(only));
        let pick = |f: usize| if f < e.nrow { rl.a[f] } else { cl.a[f] };
        out["path"] = (0..e.axis.len()).filter(|f| pick(*f) != ANY).map(|f| json!({ "field": e.axis[f].name, "item": e.axis[f].items[pick(f) as usize].text })).collect();
        return Ok(out);
    }
    let Some(cell) = l.cells.iter().find(|x| (x.r, x.c) == (dr, dc)) else { return Ok(out) };
    let (levels, line) = if dr >= l.first_row { (&l.row_levels, l.row_lines.get((dr - l.first_row) as usize)) } else { (&l.col_levels, dc.checked_sub(l.first_col).and_then(|j| l.col_lines.get(j as usize))) };
    if let Some(line) = line.filter(|_| dr >= l.first_row || dr + 1 < l.first_row) {
        let total = cell.kind == Kind::TotalLabel || (dr < l.first_row && cell.level == line.level && matches!(line.kind, LineKind::Sub | LineKind::Grand));
        out["kind"] = json!(if total { "total" } else { "item" });
        match levels.get(cell.level) {
            Some(Level::Field(f)) => {
                field(&mut out, *f);
                if line.a[*f] != ANY {
                    let it = &e.axis[*f].items[line.a[*f] as usize];
                    out["item"] = json!(it.text);
                    out["calc"] = json!(it.calc.is_some());
                    out["collapsed"] = json!(e.axis[*f].set.collapsed.contains(&it.text));
                }
            }
            Some(Level::Values) if !total => {
                out["kind"] = json!("caption");
                out["value"] = json!(line.value);
            }
            _ => {}
        }
        return Ok(out);
    }
    if dc < l.first_col {
        // A field's name in the header.
        let levels = if dr + 1 == l.first_row { l.row_levels.get(dc as usize) } else { l.col_levels.get((dr - l.head) as usize) };
        out["kind"] = json!("field");
        if let Some(Level::Field(f)) = levels {
            field(&mut out, *f);
        }
    } else if let Some(v) = l.col_lines.get((dc - l.first_col) as usize).and_then(|x| x.value.or(only)) {
        out["kind"] = json!("caption");
        out["value"] = json!(v);
    }
    Ok(out)
}
