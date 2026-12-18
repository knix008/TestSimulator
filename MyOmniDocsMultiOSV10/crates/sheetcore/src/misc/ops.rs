//! The misc ops of `sheet.apply`: cellStyle, defineCellStyle, theme, control, camera, thread,
//! notesToThreads, query, bookProps, inspectRemove.

use super::*;
use crate::ops::{restyle, Effects};
use crate::workbook::Workbook;

type Res<T> = Result<T, String>;

pub fn handles(kind: &str) -> bool {
    matches!(
        kind,
        "cellStyle" | "defineCellStyle" | "theme" | "control" | "camera" | "thread" | "notesToThreads" | "query" | "bookProps" | "inspectRemove"
    )
}

fn sheet_of(wb: &Workbook, op: &Json) -> Res<usize> {
    let s = op.get("sheet").and_then(|v| v.as_f64()).map(|v| v as usize).unwrap_or(wb.doc.active);
    if s < wb.doc.sheets.len() {
        Ok(s)
    } else {
        Err(format!("no sheet {s}"))
    }
}

fn text<'a>(op: &'a Json, k: &str) -> Option<&'a str> {
    op.get(k).and_then(|v| v.as_str())
}

/// Insert / replace / delete by id (`item` null deletes).
fn upsert_by_id<T: serde::de::DeserializeOwned>(list: &mut Vec<T>, id_of: impl Fn(&T) -> &str, op: &Json, key: &str, set_id: impl Fn(&mut T, &str)) -> Res<()> {
    let id = text(op, "id").unwrap_or("").to_string();
    let idx = list.iter().position(|x| id_of(x) == id);
    match op.get(key) {
        Some(Json::Null) | None => match idx {
            Some(i) => {
                list.remove(i);
                Ok(())
            }
            None => Err(format!("no {key} {id}")),
        },
        Some(v) => {
            let mut item: T = serde_json::from_value(v.clone()).map_err(|e| format!("bad {key}: {e}"))?;
            if !id.is_empty() {
                set_id(&mut item, &id);
            }
            match idx {
                Some(i) => list[i] = item,
                None => list.push(item),
            }
            Ok(())
        }
    }
}

fn rects(op: &Json, key: &str) -> Res<Vec<Rect>> {
    match op.get(key) {
        Some(Json::Array(a)) => a.iter().map(|v| crate::addr::rect_from_json(v).ok_or_else(|| "bad range".to_string())).collect(),
        Some(v) => Ok(vec![crate::addr::rect_from_json(v).ok_or("bad range")?]),
        None => Err(format!("missing {key}")),
    }
}

/// Moves every cell that uses the named style `name` to `f(old style)`.
fn remap_named(wb: &mut Workbook, name: &str, f: &dyn Fn(&Style) -> Style, fx: &mut Effects) {
    let lower = name.to_lowercase();
    let mut map: HashMap<u32, u32> = HashMap::new();
    for i in 0..wb.styles.list.len() {
        let s = wb.styles.list[i].clone();
        if s.style_name.as_deref().is_some_and(|n| n.to_lowercase() == lower) {
            let to = wb.styles.add(f(&s));
            if to != i as u32 {
                map.insert(i as u32, to);
            }
        }
    }
    if map.is_empty() {
        return;
    }
    for si in 0..wb.doc.sheets.len() {
        if !wb.doc.sheets[si].cells.values().any(|c| map.contains_key(&c.style)) {
            continue;
        }
        let sheet = wb.doc.sheet_mut(si);
        for (&(r, c), cell) in sheet.cells.iter_mut() {
            if let Some(&to) = map.get(&cell.style) {
                cell.style = to;
                fx.changed.push((si, r, c));
            }
        }
    }
}

fn now_text(wb: &Workbook) -> String {
    // Serial date → ISO text (local time as given by the page).
    let serial = wb.now();
    let secs = ((serial - serial.floor()) * 86400.0).round() as i64;
    let (y, m, d) = crate::dates::ymd(serial);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}", secs / 3600, secs / 60 % 60, secs % 60)
}

pub fn apply_op(wb: &mut Workbook, kind: &str, op: &Json, fx: &mut Effects) -> Res<()> {
    match kind {
        "cellStyle" => {
            let si = sheet_of(wb, op)?;
            let name = text(op, "name").ok_or("missing name")?;
            let ns = named_style(&wb.doc, name).ok_or_else(|| format!("no cell style {name}"))?;
            let ranges = rects(op, "ranges")?;
            let changed = restyle(wb, si, &ranges, &|st, _, _, _| apply_named(st, &ns));
            fx.changed.extend(changed);
        }
        "defineCellStyle" => {
            let name = text(op, "name").ok_or("missing name")?.trim().to_string();
            if name.is_empty() {
                return Err("invalid: the style needs a name".into());
            }
            let builtin = gallery::builtin_styles(&theme(&wb.doc)).into_iter().find(|b| b.name.eq_ignore_ascii_case(&name));
            match op.get("style") {
                Some(Json::Null) | None => {
                    if builtin.is_some() && name.eq_ignore_ascii_case("Normal") {
                        return Err("invalid: Normal cannot be deleted".into());
                    }
                    let b = book_mut(&mut wb.doc);
                    let before = b.cell_styles.len();
                    b.cell_styles.retain(|s| !s.name.eq_ignore_ascii_case(&name));
                    if before == b.cell_styles.len() && builtin.is_none() {
                        return Err(format!("no cell style {name}"));
                    }
                    if builtin.is_none() {
                        // Cells of a deleted style go back to Normal.
                        let normal = named_style(&wb.doc, "Normal").ok_or("no Normal")?;
                        remap_named(wb, &name, &|s| apply_named(s, &normal), fx);
                    }
                }
                Some(v) => {
                    let mut ns: NamedStyle = serde_json::from_value(v.clone()).map_err(|e| format!("bad style: {e}"))?;
                    ns.name = name.clone();
                    ns.builtin = builtin.as_ref().and_then(|b| b.builtin);
                    ns.category = None;
                    ns.style = clean_style(&ns.style);
                    ns.parts.retain(|p| PARTS.contains(&p.as_str()));
                    if let Some(old) = text(op, "rename").filter(|o| !o.eq_ignore_ascii_case(&name)) {
                        if named_style(&wb.doc, &name).is_some() {
                            return Err(format!("invalid: a style named {name} exists"));
                        }
                        let old = old.to_string();
                        book_mut(&mut wb.doc).cell_styles.retain(|s| !s.name.eq_ignore_ascii_case(&old));
                        let nn = ns.clone();
                        remap_named(wb, &old, &|s| apply_named(s, &nn), fx);
                    }
                    let b = book_mut(&mut wb.doc);
                    match b.cell_styles.iter().position(|s| s.name.eq_ignore_ascii_case(&name)) {
                        Some(i) => b.cell_styles[i] = ns.clone(),
                        None => b.cell_styles.push(ns.clone()),
                    }
                    let resolved = NamedStyle { style: resolve(&ns.style, &theme(&wb.doc)), ..ns };
                    remap_named(wb, &name, &|s| apply_named(s, &resolved), fx);
                }
            }
        }
        "theme" => {
            let th: Option<Theme> = match op.get("theme") {
                Some(Json::Null) | None => None,
                Some(v) => {
                    let t: Theme = serde_json::from_value(v.clone()).map_err(|e| format!("bad theme: {e}"))?;
                    if t.colors.len() != 12 {
                        return Err("invalid: a theme has 12 colours".into());
                    }
                    Some(t)
                }
            };
            book_mut(&mut wb.doc).theme = th;
            let changed = retheme(&mut wb.doc, &mut wb.styles);
            fx.changed.extend(changed);
        }
        "control" => {
            let si = sheet_of(wb, op)?;
            let list = &mut wb.doc.sheet_mut(si).misc.controls;
            upsert_by_id(list, |c: &Control| &c.id, op, "control", |c, id| c.id = id.into())?;
        }
        "camera" => {
            let si = sheet_of(wb, op)?;
            let list = &mut wb.doc.sheet_mut(si).misc.cameras;
            upsert_by_id(list, |c: &Camera| &c.id, op, "camera", |c, id| c.id = id.into())?;
        }
        "query" => {
            let si = sheet_of(wb, op)?;
            let list = &mut wb.doc.sheet_mut(si).misc.queries;
            upsert_by_id(list, |c: &Query| &c.id, op, "query", |c, id| c.id = id.into())?;
        }
        "thread" => {
            let si = sheet_of(wb, op)?;
            let list = &mut wb.doc.sheet_mut(si).misc.threads;
            upsert_by_id(list, |c: &Thread| &c.id, op, "thread", |c, id| c.id = id.into())?;
        }
        "notesToThreads" => {
            let si = sheet_of(wb, op)?;
            let time = text(op, "time").map(String::from).unwrap_or_else(|| now_text(wb));
            let notes: Vec<(u32, u32, crate::model::Note)> =
                wb.doc.sheets[si].cells.iter().filter_map(|(&(r, c), cell)| cell.note.clone().map(|n| (r, c, n))).collect();
            if notes.is_empty() {
                return Err("invalid: there are no notes".into());
            }
            let sheet = wb.doc.sheet_mut(si);
            for (r, c, n) in notes {
                let taken: Vec<String> = sheet.misc.threads.iter().map(|t| t.id.clone()).collect();
                let refs: Vec<&str> = taken.iter().map(|s| s.as_str()).collect();
                let id = new_id("t", &refs);
                match sheet.misc.threads.iter_mut().find(|t| t.r == r && t.c == c) {
                    Some(t) => t.replies.push(Reply { id: format!("{}r{}", t.id, t.replies.len() + 1), author: n.author, time: time.clone(), text: n.text }),
                    None => sheet.misc.threads.push(Thread { id, r, c, author: n.author, time: time.clone(), text: n.text, resolved: false, replies: vec![] }),
                }
                sheet.cell_mut(r, c).note = None;
                sheet.tidy(r, c);
                fx.changed.push((si, r, c));
            }
        }
        "bookProps" => {
            let props = op.get("props").and_then(|v| v.as_object()).cloned().unwrap_or_default();
            for (k, v) in props {
                let val = v.as_str().unwrap_or("").to_string();
                match k.as_str() {
                    "title" => wb.doc.props.title = val,
                    "author" => wb.doc.props.author = val,
                    "subject" | "keywords" | "description" | "category" | "status" | "company" | "manager" => {
                        let b = book_mut(&mut wb.doc);
                        if val.is_empty() {
                            b.props.remove(&k);
                        } else {
                            b.props.insert(k, val);
                        }
                    }
                    other => return Err(format!("unknown property {other}")),
                }
            }
        }
        "inspectRemove" => {
            let what: Vec<String> = op.get("what").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            if what.is_empty() {
                return Err("invalid: nothing to remove".into());
            }
            for w in &what {
                check::remove(wb, w, fx)?;
            }
        }
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

