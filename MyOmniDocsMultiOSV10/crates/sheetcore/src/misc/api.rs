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

/// xlsx with the linked pictures the page drew (`cameraPictures`: [{ sheet, id, src }]),
/// written as pictures named "LinkedPicture <source>" so the link reads back.
pub fn xlsx_with_cameras(wb: &Workbook, args: &Json) -> Result<Vec<u8>, String> {
    let pics: Vec<(usize, String, String)> = args
        .get("cameraPictures")
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(|p| Some((p.get("sheet")?.as_u64()? as usize, p.get("id")?.as_str()?.to_string(), p.get("src")?.as_str()?.to_string()))).collect())
        .unwrap_or_default();
    if pics.is_empty() || wb.doc.sheets.iter().all(|s| s.misc.cameras.is_empty()) {
        return crate::io::xlsx::write(wb);
    }
    let mut doc = wb.doc.clone();
    for (si, id, src) in pics {
        let Some(cam) = doc.sheets.get(si).and_then(|s| s.misc.cameras.iter().find(|c| c.id == id)).cloned() else { continue };
        let mut extra = Map::new();
        if let Some(a) = &cam.alt {
            extra.insert("alt".into(), json!(a));
        }
        doc.sheet_mut(si).images.push(crate::model::Image { id: format!("LinkedPicture {}", cam.source), x: cam.x, y: cam.y, w: cam.w, h: cam.h, src, extra });
    }
    let tmp = Workbook::from_doc(doc, wb.styles.clone(), &wb.lang);
    crate::io::xlsx::write(&tmp)
}
