//! The misc methods of `call` (API.md "Cell styles, themes, controls, comments, data").

use super::*;
use crate::workbook::Workbook;
use serde_json::json;

/// Methods that work on an open workbook (`id`).
pub fn is_book_method(m: &str) -> bool {
    matches!(m, "sheet.cellStyles" | "sheet.themes" | "sheet.accessibility" | "sheet.inspect")
}

/// Methods that need no workbook.
pub fn is_free_method(m: &str) -> bool {
    matches!(m, "sheet.parseText" | "sheet.peekWorkbook" | "sheet.readRange" | "sheet.htmlTables")
}

pub fn call_book(m: &str, wb: &mut Workbook, _args: &Json) -> Result<Json, String> {
    match m {
        "sheet.cellStyles" => {
            let own: Vec<String> = book(&wb.doc).map(|b| b.cell_styles.iter().map(|s| s.name.to_lowercase()).collect()).unwrap_or_default();
            let list: Vec<Json> = all_styles(&wb.doc)
                .into_iter()
                .map(|s| {
                    let modified = s.builtin.is_some() && own.contains(&s.name.to_lowercase());
                    let mut v = serde_json::to_value(&s).unwrap_or(Json::Null);
                    if let Json::Object(o) = &mut v {
                        o.insert("modified".into(), json!(modified));
                    }
                    v
                })
                .collect();
            Ok(json!({ "styles": list }))
        }
        "sheet.themes" => Ok(json!({ "themes": gallery::themes(), "current": theme(&wb.doc), "custom": book(&wb.doc).is_some_and(|b| b.theme.is_some()) })),
        "sheet.accessibility" => Ok(check::accessibility(wb)),
        "sheet.inspect" => Ok(check::inspect(wb)),
        _ => Err(format!("unknown method: {m}")),
    }
}

pub fn call_free(m: &str, args: &Json) -> Result<Json, String> {
    match m {
        "sheet.parseText" => import::parse_text(args),
        "sheet.peekWorkbook" => import::peek_workbook(args),
        "sheet.readRange" => import::read_range(args),
        "sheet.htmlTables" => import::html_tables(args),
        _ => Err(format!("unknown method: {m}")),
    }
}

/// What the pictures that stand for linked pictures are called, before the range: so the link reads back.
pub const LINKED_PICTURE: &str = "LinkedPicture ";

/// The pictures the page drew of the linked ranges (`cameraPictures`: [{ sheet, id, src }]).
pub fn camera_pictures(args: &Json) -> Vec<(usize, String, String)> {
    drawn(args, "cameraPictures")
}

/// Pictures the page drew for saving: [{ sheet, id, src }].
pub fn drawn(args: &Json, key: &str) -> Vec<(usize, String, String)> {
    args.get(key)
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(|p| Some((p.get("sheet")?.as_u64()? as usize, p.get("id")?.as_str()?.to_string(), p.get("src")?.as_str()?.to_string()))).collect())
        .unwrap_or_default()
}

/// A copy of the workbook where those pictures are ordinary pictures called "LinkedPicture <source>" (None: there
/// are none).
fn with_camera_pictures(wb: &Workbook, args: &Json) -> Option<Workbook> {
    let pics = camera_pictures(args);
    if pics.is_empty() || wb.doc.sheets.iter().all(|s| s.misc.cameras.is_empty()) {
        return None;
    }
    let mut doc = wb.doc.clone();
    for (si, id, src) in pics {
        let Some(cam) = doc.sheets.get(si).and_then(|s| s.misc.cameras.iter().find(|c| c.id == id)).cloned() else { continue };
        let mut extra = Map::new();
        if let Some(a) = &cam.alt {
            extra.insert("alt".into(), json!(a));
        }
        doc.sheet_mut(si).images.push(crate::model::Image { id: format!("{LINKED_PICTURE}{}", cam.source), x: cam.x, y: cam.y, w: cam.w, h: cam.h, src, extra });
    }
    Some(Workbook::from_doc(doc, wb.styles.clone(), &wb.lang))
}

/// xlsx with the linked pictures the page drew.
pub fn xlsx_with_cameras(wb: &Workbook, args: &Json) -> Result<Vec<u8>, String> {
    crate::io::xlsx::write(with_camera_pictures(wb, args).as_ref().unwrap_or(wb))
}

/// ods with the linked pictures the page drew.
pub fn ods_with_cameras(wb: &Workbook, args: &Json) -> Result<Vec<u8>, String> {
    crate::io::ods::write(with_camera_pictures(wb, args).as_ref().unwrap_or(wb))
}

/// Pictures read from a file that stand for linked pictures: those the sheet has (by its own description) are
/// dropped, the others become linked pictures again.
pub(crate) fn settle_cameras(sheet: &mut Sheet) {
    let known = sheet.misc.cameras.len();
    for im in std::mem::take(&mut sheet.images) {
        let text = |k: &str| im.extra.get(k).and_then(Json::as_str).map(String::from);
        let source = text("name").into_iter().chain([im.id.clone()]).find_map(|n| n.strip_prefix(LINKED_PICTURE).map(String::from));
        let Some(source) = source else {
            sheet.images.push(im);
            continue;
        };
        if sheet.misc.cameras[..known].iter().any(|c| c.source == source) {
            continue;
        }
        let taken: Vec<String> = sheet.misc.cameras.iter().map(|c| c.id.clone()).collect();
        let refs: Vec<&str> = taken.iter().map(|s| s.as_str()).collect();
        sheet.misc.cameras.push(Camera { id: new_id("m", &refs), source, x: im.x, y: im.y, w: im.w, h: im.h, alt: text("alt") });
    }
}
