//! Views in .xlsx: the attributes of `<sheetView>`, the sheet's background picture, the ranges that may be edited
//! on a protected sheet, and named views (in our own extension of the workbook).

use super::features::{password_attrs, read_password};
use super::read::{rel_attr, RelMap};
use super::write::{Package, Rels};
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
    read_pictures(zip, ws, rels, v);
    v.background = part.and_then(|p| zip.bytes(&p)).map(|b| data_url(&b));
}

/// The pictures of headers and footers: shapes of an own VML part, named after their place.
fn read_pictures(zip: &mut ZipIn, ws: Node, rels: &RelMap, v: &mut SheetView) {
    let Some(part) = child(ws, "legacyDrawingHF").and_then(rel_attr).and_then(|id| rels.get(id)).filter(|x| !x.2).map(|x| x.1.clone()) else { return };
    let pictures = super::read::rels_of(zip, &part);
    let Some(text) = zip.text(&part) else { return };
    let Ok(xml) = crate::util::parse_xml(&text) else { return };
    for n in xml.descendants().filter(|n| n.tag_name().name() == "shape") {
        let key = attr(n, "id").unwrap_or("").to_string();
        if !crate::hfpics::is_key(&key) {
            continue;
        }
        let size = |k: &str| {
            let t = attr(n, "style")?.split(';').filter_map(|p| p.split_once(':')).find(|(a, _)| a.trim() == k)?.1.trim().to_lowercase();
            let (num, unit) = t.split_at(t.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(t.len()));
            let x: f64 = num.trim().parse().ok()?;
            Some(match unit {
                "in" => x * 72.0,
                "cm" => x * 72.0 / 2.54,
                "mm" => x * 72.0 / 25.4,
                "px" => x * 0.75,
                _ => x,
            })
        };
        let id = child(n, "imagedata").and_then(|i| i.attributes().find(|a| a.name() == "relid" || a.name() == "id").map(|a| a.value().to_string()));
        let Some(bytes) = id.and_then(|id| pictures.get(&id)).filter(|x| !x.2).map(|x| x.1.clone()).and_then(|p| zip.bytes(&p)) else { continue };
        let (Some(w), Some(h)) = (size("width"), size("height")) else { continue };
        v.header_pics.insert(key, crate::hfpics::HeaderPic { src: data_url(&bytes), w, h });
    }
}

/// Writes them; gives the element that names their part.
pub(super) fn write_pictures(pkg: &mut Package, rels: &mut Rels, v: &SheetView, n: usize) -> Result<String, String> {
    if v.header_pics.is_empty() {
        return Ok(String::new());
    }
    // Namespace URIs fixed by the format.
    let mut x = String::from(
        "<xml xmlns:v=\"urn:schemas-microsoft-com:vml\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:x=\"urn:schemas-microsoft-com:office:excel\">\
         <v:shapetype id=\"_x0000_t75\" coordsize=\"21600,21600\" o:spt=\"75\" o:preferrelative=\"t\" path=\"m@4@5l@4@11@9@11@9@5xe\" filled=\"f\" stroked=\"f\">\
         <v:stroke joinstyle=\"miter\"/><v:path o:extrusionok=\"f\" gradientshapeok=\"t\" o:connecttype=\"rect\"/><o:lock v:ext=\"edit\" aspectratio=\"t\"/></v:shapetype>",
    );
    let mut own = Rels::default();
    for (i, (key, p)) in v.header_pics.iter().enumerate() {
        let Some((mime, bytes)) = crate::util::parse_data_url(&p.src) else { continue };
        let e = crate::util::extension_of_mime(&mime);
        pkg.zip.add(&format!("xl/media/header{n}_{}.{e}", i + 1), &bytes, false)?;
        pkg.defaults.insert(e.to_string(), mime.clone());
        let id = own.add("image", &format!("../media/header{n}_{}.{e}", i + 1), false);
        let _ = write!(
            x,
            "<v:shape id=\"{key}\" o:spid=\"_x0000_s{}\" type=\"#_x0000_t75\" style=\"position:absolute;margin-left:0;margin-top:0;width:{}pt;height:{}pt;z-index:{}\">\
             <v:imagedata o:relid=\"{id}\" o:title=\"\"/><o:lock v:ext=\"edit\" rotation=\"t\"/></v:shape>",
            60_000 + n * 1000 + i,
            p.w,
            p.h,
            i + 1
        );
    }
    x.push_str("</xml>");
    let part = format!("vmlDrawingHF{n}.vml");
    pkg.defaults.insert("vml".into(), "application/vnd.openxmlformats-officedocument.vmlDrawing".into());
    pkg.zip.add_text(&format!("xl/drawings/{part}"), &x)?;
    pkg.zip.add_text(&format!("xl/drawings/_rels/{part}.rels"), &own.xml())?;
    Ok(format!("<legacyDrawingHF r:id=\"{}\"/>", rels.add("vmlDrawing", &format!("../drawings/{part}"), false)))
}

pub(super) fn named_ext(list: &[NamedView]) -> String {
    if list.is_empty() {
        return String::new();
    }
    let j = serde_json::to_string(list).unwrap_or_default();
    format!("<ext uri=\"{VIEWS_EXT}\" xmlns:omni=\"{}\"><omni:views>{}</omni:views></ext>", super::pivot_write::NS_OMNI, xml_escape(&j))
}

const CHANGES_EXT: &str = "{6B1F2C70-5D3A-4E7B-9A60-6F6D6E69636E}";

/// Recorded changes (changes.rs) with what the journal of the format (revisions.rs) cannot say; `digest`: the journal
/// they go with.
pub(super) fn changes_ext(changes: Option<&crate::changes::Changes>, digest: Option<&str>) -> String {
    let Some(j) = changes.and_then(|c| serde_json::to_string(c).ok()) else { return String::new() };
    format!("<ext uri=\"{CHANGES_EXT}\" xmlns:omni=\"{}\"><omni:changes{}>{}</omni:changes></ext>", super::pivot_write::NS_OMNI, digest.map(|d| format!(" journal=\"{d}\"")).unwrap_or_default(), xml_escape(&j))
}

/// They and the digest of their journal.
pub(super) fn read_changes(root: Node) -> Option<(crate::changes::Changes, Option<String>)> {
    let list = child(root, "extLst")?;
    let own = children(list, "ext").find_map(|x| child(x, "changes"))?;
    Some((serde_json::from_str(own.text()?).ok()?, attr(own, "journal").map(String::from)))
}

pub(super) fn read_named(root: Node) -> Vec<NamedView> {
    child(root, "extLst")
        .into_iter()
        .flat_map(|x| children(x, "ext"))
        .filter_map(|x| child(x, "views").and_then(|v| v.text()).and_then(|t| serde_json::from_str(t).ok()))
        .next()
        .unwrap_or_default()
}
