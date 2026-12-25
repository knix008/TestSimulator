//! Schedules the user puts together: own columns, formulas, filters, order and sums, tables that
//! change the model when they are edited, and CSV files that go out and come back.
use crate::build::{self, Joins};
use crate::component::{eval, Values};
use crate::edit;
use crate::geom::*;
use crate::model::*;
use crate::seen::Filter;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Column {
    /// A measure (count, length, area, volume, weight, cost), a field (id, type, level, mark, material, host …),
    /// or any parameter; with a formula, a name of its own.
    pub id: String,
    pub name: String,
    pub formula: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Spec {
    pub cat: String,
    pub columns: Vec<Column>,
    pub filters: Vec<Filter>,
    /// Column ids; "-width" is downwards.
    pub sort: Vec<String>,
    /// Every element in a row of its own.
    pub each: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Grid {
    pub columns: Vec<Column>,
    pub rows: Vec<Row>,
    /// Sums of the measures, empty for the other columns.
    pub total: Vec<String>,
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Row {
    pub cells: Vec<String>,
    pub ids: Vec<Id>,
}

const MEASURES: &[&str] = &["count", "length", "area", "volume", "weight", "cost"];
/// Cells that cannot be typed over.
pub const FIXED: &[&str] = &["id", "count", "length", "area", "volume", "weight", "cost", "host", "cat"];

fn measure(d: &Doc, e: &Elem, joins: &Joins, id: &str) -> f64 {
    match id {
        "count" => 1.0,
        "length" => if e.path.len() < 2 { 0.0 } else if matches!(e.cat.as_str(), "wall" | "curtain") { d.track(e).len() / 1000.0 } else { e.path.windows(2).map(|s| s[0].dist(s[1])).sum::<f64>() / 1000.0 },
        "area" => match category(&e.cat).map_or("", |c| c.3) {
            "area" if e.cat == "room" => crate::rooms::net_area(d, e.level, &e.path) / 1e6,
            "area" => (area(&e.path) - build::holes(d, e).iter().map(|h| area(h)).sum::<f64>()) / 1e6,
            "hosted" => d.num(e, "width") * d.num(e, "height") / 1e6,
            "line" if matches!(e.cat.as_str(), "wall" | "curtain") => d.track(e).len() * d.num(e, "height") / 1e6 - d.hosted(e.id).filter(|o| category(&o.cat).is_some_and(|c| c.3 == "hosted")).map(|o| d.num(o, "width") * d.num(o, "height") / 1e6).sum::<f64>(),
            _ => 0.0,
        },
        _ => {
            let m = build::element(d, e, joins);
            let list = crate::rules::materials(d);
            let of = |mat: &str, k: &str| list.iter().find(|m| m["id"] == mat).and_then(|m| m[k].as_f64()).unwrap_or(0.0);
            // Layers share the volume by their thickness.
            let layers = d.ty(&e.ty).map(|t| t.layers.clone()).unwrap_or_default();
            let t: f64 = layers.iter().map(|l| l.t).sum();
            let v = m.volume().abs() / 1e9;
            match id {
                "volume" => v,
                _ => {
                    let k = if id == "weight" { "density" } else { "price" };
                    let own = if id == "cost" { d.num(e, "cost") } else { 0.0 };
                    own + if t > 0.0 {
                        layers.iter().map(|l| v * l.t / t * of(&l.material, k)).sum::<f64>()
                    } else {
                        m.tris.iter().map(|(mat, tris)| { let mut one = crate::mesh::Mesh::default(); one.tris.insert(mat.clone(), tris.clone()); one.volume().abs() / 1e9 * of(mat, k) }).sum()
                    }
                }
            }
        }
    }
}

fn field(d: &Doc, e: &Elem, id: &str) -> String {
    match id {
        "id" => e.id.to_string(),
        "cat" => category(&e.cat).map_or(e.cat.clone(), |c| c.1.to_string()),
        "type" => crate::schedule::type_name(d, e),
        "level" => d.level(e.host.and_then(|h| d.elems.get(&h)).map_or(e.level, |h| h.level)).map_or(String::new(), |l| l.name.clone()),
        "host" => e.host.map_or(String::new(), |h| h.to_string()),
        "keynote" => d.text(e, "keynote").to_string(),
        _ => match d.val(e, id) {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Bool(b)) => b.to_string(),
            Some(Value::Number(n)) => trim(n.as_f64().unwrap_or(0.0)),
            _ if fallback(&e.cat, id) != 0.0 => trim(fallback(&e.cat, id)),
            _ => match (e.cat.as_str(), id, crate::assets::find(&e.ty)) {
                ("asset", "width", Some(a)) => trim(a.size[0]),
                ("asset", "depth", Some(a)) => trim(a.size[1]),
                ("asset", "height", Some(a)) => trim(a.size[2]),
                _ => String::new(),
            },
        },
    }
}

fn trim(v: f64) -> String {
    let t = format!("{v:.3}");
    t.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn before(a: &str, b: &str) -> std::cmp::Ordering {
    match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(x), Ok(y)) => x.total_cmp(&y),
        _ => a.cmp(b),
    }
}

pub fn grid(d: &Doc, s: &Spec) -> Result<Grid, String> {
    if category(&s.cat).is_none() && !s.cat.is_empty() {
        return Err("unknown category".into());
    }
    let joins = Joins::new(d);
    let sums: Vec<bool> = s.columns.iter().map(|c| !c.formula.is_empty() || MEASURES.contains(&c.id.as_str())).collect();
    // Measures a formula speaks of are counted even if they are not shown.
    let extra: Vec<&str> = MEASURES.iter().copied().filter(|m| s.columns.iter().any(|c| c.formula.contains(m)) && !s.columns.iter().any(|c| c.id == *m && c.formula.is_empty())).collect();
    let mut by: Vec<(Vec<String>, Vec<f64>, Vec<Id>, Id)> = vec![];
    let mut find: std::collections::HashMap<Vec<String>, usize> = Default::default();
    for e in d.elems.values().filter(|e| (s.cat.is_empty() && e.cat != "note" || e.cat == s.cat) && s.filters.iter().all(|f| f.fits(d, e))) {
        let key: Vec<String> = s.columns.iter().zip(&sums).map(|(c, m)| if *m { String::new() } else { field(d, e, &c.id) }).collect();
        let nums: Vec<f64> = s.columns.iter().map(|c| c.id.as_str()).zip(&s.columns).map(|(id, c)| if c.formula.is_empty() && MEASURES.contains(&id) { measure(d, e, &joins, id) } else { 0.0 }).chain(extra.iter().map(|m| measure(d, e, &joins, m))).collect();
        match find.get(&key).filter(|_| !s.each) {
            Some(i) => {
                let r = &mut by[*i];
                r.1.iter_mut().zip(nums).for_each(|(a, b)| *a += b);
                r.2.push(e.id);
            }
            None => {
                find.insert(key.clone(), by.len());
                by.push((key, nums, vec![e.id], e.id));
            }
        }
    }
    let globals = crate::rules::globals(d).unwrap_or_default();
    let mut total = vec![0.0; s.columns.len()];
    let mut out = Grid { columns: s.columns.clone(), ..Default::default() };
    for (key, nums, ids, first) in by {
        let mut vars: Values = globals.clone();
        for (m, v) in extra.iter().zip(&nums[s.columns.len()..]) {
            vars.insert(m.to_string(), *v);
        }
        let mut cells = vec![];
        for (i, c) in s.columns.iter().enumerate() {
            let cell = if !c.formula.is_empty() {
                // Parameters a formula names and no column shows.
                for w in c.formula.split(|c: char| !c.is_alphanumeric() && c != '_').filter(|w| w.chars().next().is_some_and(char::is_alphabetic)) {
                    if !vars.contains_key(w) {
                        if let Ok(v) = field(d, &d.elems[&first], w).parse() {
                            vars.insert(w.into(), v);
                        }
                    }
                }
                let v = eval(&c.formula, &vars).map_err(|e| format!("{}: {e}", if c.name.is_empty() { &c.id } else { &c.name }))?;
                vars.insert(c.id.clone(), v);
                total[i] += v;
                trim((v * 1000.0).round() / 1000.0)
            } else if sums[i] {
                vars.insert(c.id.clone(), nums[i]);
                total[i] += nums[i];
                if c.id == "count" { format!("{:.0}", nums[i]) } else { format!("{:.2}", nums[i]) }
            } else {
                if let Ok(v) = key[i].parse() {
                    vars.insert(c.id.clone(), v);
                }
                key[i].clone()
            };
            cells.push(cell);
        }
        out.rows.push(Row { cells, ids });
    }
    let at = |id: &str| s.columns.iter().position(|c| c.id == id);
    let order: Vec<(usize, bool)> = s.sort.iter().filter_map(|k| Some((at(k.trim_start_matches('-'))?, k.starts_with('-')))).collect();
    out.rows.sort_by(|a, b| {
        for (i, down) in &order {
            let o = before(&a.cells[*i], &b.cells[*i]);
            if o.is_ne() {
                return if *down { o.reverse() } else { o };
            }
        }
        if order.is_empty() { a.cells.iter().zip(&b.cells).map(|(x, y)| before(x, y)).find(|o| o.is_ne()).unwrap_or(std::cmp::Ordering::Equal) } else { std::cmp::Ordering::Equal }
    });
    out.total = s.columns.iter().enumerate().map(|(i, c)| if !sums[i] { String::new() } else if c.id == "count" { format!("{:.0}", total[i]) } else { format!("{:.2}", total[i]) }).collect();
    Ok(out)
}

/// Types a value into a cell: it goes to every element of the row.
pub fn write(d: &mut Doc, ids: &[Id], key: &str, text: &str) -> Result<(), String> {
    if FIXED.contains(&key) {
        return Err("this is counted from the model".into());
    }
    let text = text.trim();
    match key {
        "level" => {
            let l = d.levels.iter().find(|l| l.name == text).ok_or_else(|| format!("no level {text}"))?.id;
            edit::set(d, ids, "level", &l.into())
        }
        "type" => {
            let cat = ids.first().and_then(|i| d.elems.get(i)).map_or(String::new(), |e| e.cat.clone());
            let ty = d.types.iter().find(|t| t.cat == cat && (t.name == text || t.id == text)).map(|t| t.id.clone()).or_else(|| crate::assets::ASSETS.iter().find(|a| cat == "asset" && (a.ko == text || a.en == text || a.id == text)).map(|a| a.id.to_string())).ok_or_else(|| format!("no type {text}"))?;
            edit::set(d, ids, "ty", &ty.into())
        }
        _ => {
            // A field that was a number stays one.
            let number = ids.first().and_then(|i| d.elems.get(i)).is_some_and(|e| d.val(e, key).map_or(fallback(&e.cat, key) != 0.0, Value::is_number));
            let v = match (text, text.parse::<f64>()) {
                ("", _) => Value::Null,
                ("true" | "false", _) => (text == "true").into(),
                (_, Ok(v)) if v.is_finite() && !matches!(key, "mark" | "number" | "name" | "keynote") => v.into(),
                _ if number => return Err(format!("{key}: {text} is no number")),
                _ => text.into(),
            };
            edit::set(d, ids, key, &v)
        }
    }
}

fn quote(t: &str) -> String {
    // A cell that a spreadsheet would take for a formula stays text.
    let t = if t.starts_with(['=', '+', '@']) || t.starts_with('-') && t.parse::<f64>().is_err() { format!("'{t}") } else { t.to_string() };
    if t.contains([',', '"', '\n', '\r']) { format!("\"{}\"", t.replace('"', "\"\"")) } else { t }
}

/// The table as CSV, with the numbers of the elements first and the ids of the columns above.
/// The name of a column that is worked out starts with `=`; it is not read back.
pub fn csv(d: &Doc, s: &Spec) -> Result<String, String> {
    let g = grid(d, &Spec { each: true, ..s.clone() })?;
    let mut out = format!("\u{feff}id{}\r\n", g.columns.iter().map(|c| format!(",{}", quote(&if c.formula.is_empty() { c.id.clone() } else { format!("={}", c.id) }))).collect::<String>());
    for r in &g.rows {
        out += &format!("{}{}\r\n", r.ids[0], r.cells.iter().map(|c| format!(",{}", quote(c))).collect::<String>());
    }
    Ok(out)
}

pub fn read_csv(text: &str) -> Vec<Vec<String>> {
    let text = text.trim_start_matches('\u{feff}');
    // Spreadsheets of some countries write semicolons.
    let line = text.lines().next().unwrap_or("");
    let by = if line.matches(';').count() > line.matches(',').count() { ';' } else if line.contains('\t') { '\t' } else { ',' };
    let (mut rows, mut row, mut cell, mut inside) = (vec![], vec![], String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if inside && it.peek() == Some(&'"') => { cell.push('"'); it.next(); }
            '"' if inside || cell.is_empty() => inside = !inside,
            c if c == by && !inside => row.push(std::mem::take(&mut cell)),
            '\n' if !inside => { row.push(std::mem::take(&mut cell)); rows.push(std::mem::take(&mut row)); }
            '\r' if !inside => {}
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows.retain(|r| r.iter().any(|c| !c.trim().is_empty()));
    rows
}

/// Takes the values of a table back into the model; answers how many cells changed.
pub fn take(d: &mut Doc, text: &str) -> Result<usize, String> {
    let rows = read_csv(text);
    let head = rows.first().ok_or("the table is empty")?;
    let id = head.iter().position(|h| h.trim() == "id").ok_or("the column id is missing")?;
    let mut n = 0;
    for r in &rows[1..] {
        let Some(i) = r.get(id).and_then(|v| v.trim().parse::<Id>().ok()) else { continue };
        if !d.elems.contains_key(&i) {
            return Err(format!("there is no element {i}"));
        }
        for (k, v) in head.iter().zip(r).filter(|(k, _)| !FIXED.contains(&k.trim()) && !k.trim_start_matches('\'').starts_with('=')) {
            let v = v.strip_prefix('\'').unwrap_or(v);
            if field(d, &d.elems[&i], k.trim()) != v.trim() {
                write(d, &[i], k.trim(), v)?;
                n += 1;
            }
        }
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn own_tables_count_and_change_the_model() {
        let mut d = Doc::default();
        let w = d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(0., 0.), p2(12000., 0.)], ..Default::default() });
        for (i, (ty, width)) in [("d-single", 900), ("d-single", 900), ("d-fire", 1100)].iter().enumerate() {
            d.add(Elem { cat: "door".into(), ty: (*ty).into(), level: 1, host: Some(w), p: json!({"at": 2000 + 3000 * i, "width": width, "mark": format!("D,{i}")}).as_object().unwrap().clone(), ..Default::default() });
        }
        let s = |v: Value| serde_json::from_value::<Spec>(v).unwrap();
        let t = s(json!({"cat": "door", "columns": [{"id": "type"}, {"id": "width"}, {"id": "count"}, {"id": "area"}, {"id": "price", "formula": "count*width*0.5"}], "sort": ["-width"]}));
        let g = grid(&d, &t).unwrap();
        assert_eq!(g.rows.iter().map(|r| r.cells.clone()).collect::<Vec<_>>(), [["방화문 1000", "1100", "1", "2.31", "550"], ["외여닫이문 900", "900", "2", "3.78", "900"]]);
        assert_eq!((g.total[2].as_str(), g.total[4].as_str(), g.rows[1].ids.len()), ("3", "1450.00", 2));
        assert_eq!(grid(&d, &s(json!({"cat": "door", "columns": [{"id": "mark"}], "filters": [{"key": "width", "op": ">", "value": 1000}]}))).unwrap().rows.len(), 1);
        assert!(grid(&d, &s(json!({"cat": "door", "columns": [{"id": "x", "formula": "nothing"}]}))).is_err());
        // Typing over a cell changes every element of the row.
        write(&mut d, &g.rows[1].ids, "width", "950").unwrap();
        assert!(write(&mut d, &g.rows[1].ids, "width", "wide").is_err() && write(&mut d, &g.rows[1].ids, "area", "3").is_err());
        assert_eq!(d.elems.values().filter(|e| d.num(e, "width") == 950.).count(), 2);
        // Out, changed in a spreadsheet, and back.
        let out = csv(&d, &s(json!({"cat": "door", "columns": [{"id": "mark"}, {"id": "type"}, {"id": "width"}, {"id": "count"}]}))).unwrap();
        assert!(out.contains("\"D,1\""), "{out}");
        assert_eq!(take(&mut d, &out), Ok(0));
        assert_eq!(take(&mut d, &out.replace("950", "1000").replace("\"D,1\"", "문 1")), Ok(3));
        assert_eq!(d.elems.values().filter(|e| d.num(e, "width") == 1000.).count(), 2);
        assert!(take(&mut d, "a,b\n1,2").is_err());
        let v = grid(&d, &s(json!({"cat": "wall", "columns": [{"id": "volume"}, {"id": "weight"}]}))).unwrap();
        assert!((v.rows[0].cells[1].parse::<f64>().unwrap() / v.rows[0].cells[0].parse::<f64>().unwrap() - 2400.).abs() < 5., "{v:?}");
    }
}
