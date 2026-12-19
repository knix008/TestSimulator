//! The accessibility checker and the workbook inspector.

use super::*;
use crate::addr::cell_name;
use crate::ops::Effects;
use crate::workbook::Workbook;
use serde_json::json;

const MAX_ISSUES: usize = 300;

fn luminance(hex: &str) -> Option<f64> {
    let h = hex.trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let n = u32::from_str_radix(h, 16).ok()?;
    let ch = |v: u32| {
        let c = v as f64 / 255.0;
        if c <= 0.03928 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    Some(0.2126 * ch(n >> 16 & 255) + 0.7152 * ch(n >> 8 & 255) + 0.0722 * ch(n & 255))
}

/// The contrast ratio of two colours (1‥21).
pub fn contrast(fg: &str, bg: &str) -> Option<f64> {
    let (a, b) = (luminance(fg)?, luminance(bg)?);
    let (hi, lo) = if a > b { (a, b) } else { (b, a) };
    Some((hi + 0.05) / (lo + 0.05))
}

fn default_sheet_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    ["sheet", "시트"].iter().any(|p| lower.strip_prefix(p).is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit())))
}

fn issue(kind: &str, si: usize, sheet: &Sheet, at: Option<String>, detail: Json) -> Json {
    json!({ "kind": kind, "sheet": si, "sheetName": sheet.name, "ref": at, "detail": detail })
}

/// Accessibility issues: [{ kind, sheet, sheetName, ref, detail }].
/// kinds: altText, merged, sheetName, contrast, tableHeader, blankRows.
pub fn accessibility(wb: &Workbook) -> Json {
    let mut out: Vec<Json> = Vec::new();
    for (si, sheet) in wb.doc.sheets.iter().enumerate() {
        let sheet: &Sheet = sheet;
        if default_sheet_name(&sheet.name) {
            out.push(issue("sheetName", si, sheet, None, json!({})));
        }
        let alt_of = |extra: &Map<String, Json>| extra.get("alt").and_then(|v| v.as_str()).is_some_and(|s| !s.trim().is_empty());
        for im in &sheet.images {
            if !alt_of(&im.extra) {
                out.push(issue("altText", si, sheet, None, json!({ "object": "image", "id": im.id })));
            }
        }
        for s in &sheet.shapes {
            let silent = s.el.plain_text().trim().is_empty() && s.text_link.is_empty() && s.el.kind != "line";
            if silent && s.el.alt.trim().is_empty() {
                out.push(issue("altText", si, sheet, None, json!({ "object": "shape", "id": s.el.id, "title": s.el.name })));
            }
        }
        for ch in &sheet.charts {
            if !alt_of(&ch.extra) {
                out.push(issue("altText", si, sheet, None, json!({ "object": "chart", "id": ch.id, "title": ch.title })));
            }
        }
        for cam in &sheet.misc.cameras {
            if cam.alt.as_deref().is_none_or(|a| a.trim().is_empty()) {
                out.push(issue("altText", si, sheet, None, json!({ "object": "camera", "id": cam.id })));
            }
        }
        for c in &sheet.misc.controls {
            if c.alt.as_deref().is_none_or(|a| a.trim().is_empty()) && c.caption.trim().is_empty() {
                out.push(issue("altText", si, sheet, None, json!({ "object": "control", "id": c.id })));
            }
        }
        for m in &sheet.merges {
            out.push(issue("merged", si, sheet, Some(m.a1()), json!({})));
        }
        for t in &sheet.tables {
            if !t.header {
                out.push(issue("tableHeader", si, sheet, Some(t.range.a1()), json!({ "table": t.name })));
            }
        }
        // Hard-to-read text: by style, the first cell with content and how many there are.
        let mut by_style: BTreeMap<u32, (u32, u32, usize)> = BTreeMap::new();
        for (&(r, c), cell) in &sheet.cells {
            if cell.style == 0 || !cell.has_content() {
                continue;
            }
            let e = by_style.entry(cell.style).or_insert((r, c, 0));
            e.2 += 1;
        }
        for (st, (r, c, n)) in by_style {
            let s = wb.styles.get(st);
            if s.color.is_none() && s.fill.is_none() {
                continue;
            }
            let fg = s.color.clone().unwrap_or_else(|| "#000000".into());
            let bg = s.fill.clone().unwrap_or_else(|| "#ffffff".into());
            if let Some(ratio) = contrast(&fg, &bg) {
                if ratio < 4.5 {
                    out.push(issue("contrast", si, sheet, Some(cell_name(r, c)), json!({ "ratio": (ratio * 100.0).round() / 100.0, "color": fg, "fill": bg, "cells": n })));
                }
            }
        }
        // Blank rows between data (used to space things out instead of formatting).
        let content_rows: std::collections::BTreeSet<u32> = sheet.cells.iter().filter(|(_, c)| c.has_content()).map(|(&(r, _), _)| r).collect();
        let rows: Vec<u32> = content_rows.into_iter().collect();
        for w in rows.windows(2) {
            let (a, b) = (w[0], w[1]);
            if b > a + 1 {
                let gap: Vec<u32> = (a + 1..b).filter(|r| !sheet.hidden_rows.contains(r)).collect();
                if !gap.is_empty() && gap.len() <= 3 {
                    let r1 = gap[0];
                    let r2 = *gap.last().unwrap_or(&r1);
                    out.push(issue("blankRows", si, sheet, Some(format!("{}:{}", r1 + 1, r2 + 1)), json!({ "rows": gap.len() })));
                }
            }
        }
        if out.len() >= MAX_ISSUES {
            break;
        }
    }
    out.truncate(MAX_ISSUES);
    json!({ "issues": out })
}

fn external_formula(input: &str) -> bool {
    if !input.starts_with('=') {
        return false;
    }
    // [Book.xlsx]Sheet1!A1, 'C:\dir\[Book.xlsx]Sheet1'!A1
    let mut rest = input;
    while let Some(i) = rest.find('[') {
        let after = &rest[i + 1..];
        let Some(j) = after.find(']') else { return false };
        let inner = &after[..j];
        let tail = &after[j + 1..];
        let structured = inner.starts_with('#') || inner.starts_with('@') || inner.is_empty();
        if !structured && tail.split(['!', ',', ')', '(']).next().is_some_and(|_| tail.contains('!')) && (inner.contains('.') || inner.chars().all(|c| c.is_ascii_digit())) {
            return true;
        }
        rest = tail;
    }
    false
}

fn external_link(url: &str) -> bool {
    let l = url.to_lowercase();
    l.starts_with("file:") || l.contains(".xls") || l.contains(".ods")
}

fn item(id: &str, items: Vec<String>) -> Json {
    json!({ "id": id, "count": items.len(), "items": items.into_iter().take(50).collect::<Vec<_>>() })
}

/// What the workbook holds that its author may not want to share.
/// sections: comments, hiddenRowsCols, hiddenSheets, props, hiddenNames, externalLinks, controls, personal.
pub fn inspect(wb: &Workbook) -> Json {
    let mut notes = Vec::new();
    let mut hidden_rc = Vec::new();
    let mut hidden_sheets = Vec::new();
    let mut external = Vec::new();
    let mut controls = Vec::new();
    let mut authors: Vec<String> = Vec::new();
    let add_author = |a: &str, authors: &mut Vec<String>| {
        if !a.trim().is_empty() && !authors.iter().any(|x| x == a) {
            authors.push(a.to_string());
        }
    };
    for sheet in &wb.doc.sheets {
        let n = &sheet.name;
        if sheet.hidden {
            hidden_sheets.push(n.clone());
        }
        for (&(r, c), cell) in &sheet.cells {
            if let Some(note) = &cell.note {
                notes.push(format!("{n}!{}", cell_name(r, c)));
                add_author(&note.author, &mut authors);
            }
            if external_formula(&cell.input) {
                external.push(format!("{n}!{}", cell_name(r, c)));
            }
            if cell.link.as_deref().is_some_and(external_link) {
                external.push(format!("{n}!{} → {}", cell_name(r, c), cell.link.as_deref().unwrap_or("")));
            }
        }
        for t in &sheet.misc.threads {
            notes.push(format!("{n}!{}", cell_name(t.r, t.c)));
            add_author(&t.author, &mut authors);
            for rp in &t.replies {
                add_author(&rp.author, &mut authors);
            }
        }
        let user_hidden: Vec<u32> = sheet.hidden_rows.iter().copied().filter(|r| !sheet.filtered_rows.contains(r)).collect();
        if !user_hidden.is_empty() {
            hidden_rc.push(format!("{n}: {} rows", user_hidden.len()));
        }
        if !sheet.hidden_cols.is_empty() {
            hidden_rc.push(format!("{n}: {} columns", sheet.hidden_cols.len()));
        }
        for q in &sheet.misc.queries {
            external.push(format!("{n}: {}", if q.source.is_empty() { &q.name } else { &q.source }));
        }
        for c in &sheet.misc.controls {
            controls.push(format!("{n}: {} {}", c.kind, c.caption));
        }
    }
    let mut props = Vec::new();
    if !wb.doc.props.title.is_empty() {
        props.push(format!("title: {}", wb.doc.props.title));
    }
    if !wb.doc.props.author.is_empty() {
        props.push(format!("author: {}", wb.doc.props.author));
        add_author(&wb.doc.props.author.clone(), &mut authors);
    }
    if let Some(b) = book(&wb.doc) {
        for (k, v) in &b.props {
            props.push(format!("{k}: {v}"));
        }
    }
    let hidden_names: Vec<String> = wb.doc.names.iter().filter(|n| n.name.starts_with('_')).map(|n| n.name.clone()).collect();
    json!({ "sections": [
        item("comments", notes),
        item("hiddenRowsCols", hidden_rc),
        item("hiddenSheets", hidden_sheets),
        item("props", props),
        item("hiddenNames", hidden_names),
        item("externalLinks", external),
        item("controls", controls),
        item("personal", authors),
    ] })
}

/// Removes one inspector section.
pub fn remove(wb: &mut Workbook, what: &str, fx: &mut Effects) -> Result<(), String> {
    match what {
        "comments" => {
            for si in 0..wb.doc.sheets.len() {
                let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells.iter().filter(|(_, c)| c.note.is_some()).map(|(k, _)| *k).collect();
                if keys.is_empty() && wb.doc.sheets[si].misc.threads.is_empty() {
                    continue;
                }
                let sheet = wb.doc.sheet_mut(si);
                sheet.misc.threads.clear();
                for (r, c) in keys {
                    sheet.cell_mut(r, c).note = None;
                    sheet.tidy(r, c);
                    fx.changed.push((si, r, c));
                }
            }
        }
        "hiddenRowsCols" => {
            for si in 0..wb.doc.sheets.len() {
                let sheet = &wb.doc.sheets[si];
                let mut rows: Vec<u32> = sheet.hidden_rows.iter().copied().filter(|r| !sheet.filtered_rows.contains(r)).collect();
                let mut cols: Vec<u32> = sheet.hidden_cols.iter().copied().collect();
                rows.sort_unstable_by(|a, b| b.cmp(a));
                cols.sort_unstable_by(|a, b| b.cmp(a));
                for r in rows {
                    crate::ops::apply_op(wb, &json!({ "op": "deleteRows", "sheet": si, "at": r, "count": 1 }), fx)?;
                }
                for c in cols {
                    crate::ops::apply_op(wb, &json!({ "op": "deleteCols", "sheet": si, "at": c, "count": 1 }), fx)?;
                }
            }
        }
        "hiddenSheets" => {
            if wb.doc.sheets.iter().all(|s| s.hidden) {
                return Err("invalid: a workbook keeps at least one visible sheet".into());
            }
            for si in (0..wb.doc.sheets.len()).rev() {
                if wb.doc.sheets[si].hidden {
                    let saved = book(&wb.doc).cloned();
                    crate::ops::apply_op(wb, &json!({ "op": "deleteSheet", "sheet": si }), fx)?;
                    keep_book_on_first(&mut wb.doc, saved);
                }
            }
        }
        "props" => {
            wb.doc.props.title.clear();
            wb.doc.props.author.clear();
            if book(&wb.doc).is_some_and(|b| !b.props.is_empty()) {
                book_mut(&mut wb.doc).props.clear();
            }
        }
        "hiddenNames" => {
            wb.doc.names.retain(|n| !n.name.starts_with('_'));
            fx.full = true;
        }
        "externalLinks" => {
            for si in 0..wb.doc.sheets.len() {
                let cells: Vec<(u32, u32)> = wb.doc.sheets[si].cells.iter().filter(|(_, c)| external_formula(&c.input)).map(|(k, _)| *k).collect();
                for (r, c) in cells {
                    let v = wb.doc.sheets[si].value(r, c).clone();
                    let text = match &v {
                        crate::value::Value::Num(n) => crate::value::num_json(*n).to_string(),
                        crate::value::Value::Bool(b) => if *b { "TRUE".into() } else { "FALSE".into() },
                        crate::value::Value::Str(s) => s.to_string(),
                        _ => String::new(),
                    };
                    wb.set_input(si, r, c, &text)?;
                    fx.changed.push((si, r, c));
                }
                let links: Vec<(u32, u32)> = wb.doc.sheets[si].cells.iter().filter(|(_, c)| c.link.as_deref().is_some_and(external_link)).map(|(k, _)| *k).collect();
                let has_q = !wb.doc.sheets[si].misc.queries.is_empty();
                if links.is_empty() && !has_q {
                    continue;
                }
                let sheet = wb.doc.sheet_mut(si);
                sheet.misc.queries.clear();
                for (r, c) in links {
                    sheet.cell_mut(r, c).link = None;
                    sheet.tidy(r, c);
                    fx.changed.push((si, r, c));
                }
            }
        }
        "controls" => {
            for si in 0..wb.doc.sheets.len() {
                if !wb.doc.sheets[si].misc.controls.is_empty() {
                    wb.doc.sheet_mut(si).misc.controls.clear();
                }
            }
        }
        "personal" => {
            wb.doc.props.author.clear();
            for si in 0..wb.doc.sheets.len() {
                let has = wb.doc.sheets[si].cells.values().any(|c| c.note.as_ref().is_some_and(|n| !n.author.is_empty()))
                    || wb.doc.sheets[si].misc.threads.iter().any(|t| !t.author.is_empty() || t.replies.iter().any(|r| !r.author.is_empty()));
                if !has {
                    continue;
                }
                let sheet = wb.doc.sheet_mut(si);
                for cell in sheet.cells.values_mut() {
                    if let Some(n) = &mut cell.note {
                        n.author.clear();
                    }
                }
                for t in &mut sheet.misc.threads {
                    t.author.clear();
                    for r in &mut t.replies {
                        r.author.clear();
                    }
                }
            }
            if book(&wb.doc).is_some_and(|b| b.props.contains_key("manager") || b.props.contains_key("company")) {
                let b = book_mut(&mut wb.doc);
                b.props.remove("manager");
                b.props.remove("company");
            }
            fx.full = true;
        }
        other => return Err(format!("unknown section {other}")),
    }
    Ok(())
}
