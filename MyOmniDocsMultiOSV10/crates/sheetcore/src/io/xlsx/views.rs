//! Views in .xlsx: the attributes of `<sheetView>`, the sheet's background picture, the ranges that may be edited
//! on a protected sheet, and named views (in our own extension of the workbook).

use super::features::{password_attrs, read_password};
use super::read::{rel_attr, RelMap};
use crate::addr::Rect;
use crate::util::{attr, child, children, data_url, xml_escape, Node, ZipIn};
use crate::view::{NamedView, OpenRange, SheetView};
use std::fmt::Write as _;

const VIEWS_EXT: &str = "{5B0C9A2E-4F35-4C0B-9D0F-6D1E7A1F3C21}";

pub(super) fn sheet_attrs(v: &SheetView) -> String {
    let mut x = String::new();
    for (k, on) in [("showRowColHeaders=\"0\"", !v.headings), ("showZeros=\"0\"", !v.zeros), ("rightToLeft=\"1\"", v.rtl)] {
        if on {
            let _ = write!(x, " {k}");
        }
    }
    x
}

pub(super) fn open_ranges(v: &SheetView) -> String {
    if v.open_ranges.is_empty() {
        return String::new();
    }
    let mut x = String::from("<protectedRanges>");
    for q in &v.open_ranges {
        let at: Vec<String> = q.ranges.iter().map(Rect::a1).collect();
        let _ = write!(x, "<protectedRange{} sqref=\"{}\" name=\"{}\"/>", password_attrs(&q.password, "password", ""), at.join(" "), xml_escape(&q.name));
    }
    x.push_str("</protectedRanges>");
    x
}

pub(super) fn read_sheet(zip: &mut ZipIn, ws: Node, rels: &RelMap, v: &mut SheetView) {
    if let Some(n) = child(ws, "sheetViews").and_then(|x| child(x, "sheetView")) {
        let on = |k: &str| attr(n, k).map(|s| s == "1" || s == "true");
        v.headings = on("showRowColHeaders") != Some(false);
        v.zeros = on("showZeros") != Some(false);
        v.rtl = on("rightToLeft") == Some(true);
    }
    for n in child(ws, "protectedRanges").into_iter().flat_map(|x| children(x, "protectedRange")) {
        let ranges: Vec<Rect> = attr(n, "sqref").unwrap_or("").split_whitespace().filter_map(Rect::parse).collect();
        if !ranges.is_empty() {
            v.open_ranges.push(OpenRange { name: attr(n, "name").unwrap_or("").to_string(), ranges, password: read_password(n, "password", ""), open: false });
        }
    }
    let part = child(ws, "picture").and_then(rel_attr).and_then(|id| rels.get(id)).filter(|x| !x.2).map(|x| x.1.clone());
    v.background = part.and_then(|p| zip.bytes(&p)).map(|b| data_url(&b));
}

pub(super) fn named_ext(list: &[NamedView]) -> String {
    if list.is_empty() {
        return String::new();
    }
    let j = serde_json::to_string(list).unwrap_or_default();
    format!("<ext uri=\"{VIEWS_EXT}\" xmlns:omni=\"{}\"><omni:views>{}</omni:views></ext>", super::pivot_write::NS_OMNI, xml_escape(&j))
}

pub(super) fn read_named(root: Node) -> Vec<NamedView> {
    child(root, "extLst")
        .into_iter()
        .flat_map(|x| children(x, "ext"))
        .filter_map(|x| child(x, "views").and_then(|v| v.text()).and_then(|t| serde_json::from_str(t).ok()))
        .next()
        .unwrap_or_default()
}
