//! Pictures and shapes of sheets in OpenDocument spreadsheets: drawn with the presentation core, anchored
//! to their cells. Each also carries our own description, so nothing is lost between our own files.

use super::ods::{quote_sheet, OMNI_NS};
use crate::model::{Image, Sheet};
use crate::shapes::{self, Grid, Shape, PT};
use crate::util::{attr, children, xml_escape, Node, ZipIn};
use crate::Workbook;
use serde_json::Value as Json;
use slidecore::model::{El, Theme};
use slidecore::odp::{DrawingReader, DrawingWriter};
use std::collections::BTreeMap;
use std::fmt::Write as _;

/// Anchors further down than this would make the file huge: those shapes are written on the table itself.
const MAX_ANCHOR_ROW: u32 = 20_000;

/// The drawing of one sheet: by cell, and what is not held by one.
#[derive(Default)]
pub(crate) struct Placed {
    pub cells: BTreeMap<(u32, u32), String>,
    pub table: String,
}

impl Placed {
    /// Rows and columns the table needs so every anchor cell is there.
    pub fn extent(&self) -> (u32, u32) {
        (self.cells.keys().map(|k| k.0 + 1).max().unwrap_or(0), self.cells.keys().map(|k| k.1 + 1).max().unwrap_or(0))
    }
}

/// Calls `f` for every text of a JSON value.
fn each_text(v: &mut Json, f: &mut dyn FnMut(&mut String)) {
    match v {
        Json::String(s) => f(s),
        Json::Array(a) => a.iter_mut().for_each(|x| each_text(x, f)),
        Json::Object(m) => m.values_mut().for_each(|x| each_text(x, f)),
        _ => {}
    }
}

fn inches(px: f64) -> String {
    format!("{}in", (px / 96.0 * 10_000.0).round() / 10_000.0)
}

fn shift(el: &mut El, dx: f64, dy: f64) {
    el.walk_mut(&mut |e| {
        e.x += dx;
        e.y += dy;
    });
}

pub(crate) fn theme(wb: &Workbook) -> Theme {
    shapes::slide_theme(&wb.doc)
}

/// Writes one sheet's pictures and shapes.
pub(crate) fn place(wb: &Workbook, si: usize, sheet: &Sheet, writer: &mut DrawingWriter, theme: &Theme, first_z: usize) -> Placed {
    let list = shapes::stack(sheet);
    let mut out = Placed::default();
    if list.is_empty() {
        return out;
    }
    let grid = Grid::of(sheet);
    let els: Vec<El> = list.iter().map(|s| shapes::with_link_text(wb, si, s)).collect();
    writer.connectors(&els);
    for (i, (s, mut el)) in list.iter().zip(els).enumerate() {
        let (x, y, w, h) = shapes::cell_box(&el);
        let ((c, _), (r, _)) = (grid.cols().locate(x.max(0.0)), grid.rows().locate(y.max(0.0)));
        let on_table = s.anchor == "absolute" || r >= MAX_ANCHOR_ROW;
        if !on_table {
            shift(&mut el, -grid.cols().start(c) * PT, -grid.rows().start(r) * PT);
        }
        let mut xml = writer.element(&el, theme);
        if xml.is_empty() {
            continue;
        }
        let image = sheet.images.iter().find(|im| el.kind == "image" && im.id == el.id);
        let mut own = match image {
            Some(im) => serde_json::to_value(im),
            None => serde_json::to_value(s),
        }
        .unwrap_or_default();
        each_text(&mut own, &mut |t| {
            if t.starts_with("data:image/") {
                if let Some(p) = writer.picture(t) {
                    *t = format!("@{p}");
                }
            }
        });
        let mut a = format!(" draw:z-index=\"{}\" omni:{}=\"{}\"", first_z + i, if image.is_some() { "image" } else { "shape" }, xml_escape(&own.to_string()));
        if !on_table && s.anchor.is_empty() {
            let ((c2, ox), (r2, oy)) = (grid.cols().locate(x + w), grid.rows().locate(y + h));
            let _ = write!(a, " table:end-cell-address=\"{}.{}\" table:end-x=\"{}\" table:end-y=\"{}\"", xml_escape(&quote_sheet(&sheet.name)), crate::addr::cell_name(r2, c2), inches(ox), inches(oy));
        }
        if let Some(at) = xml.find([' ', '>']) {
            xml.insert_str(at, &a);
        }
        if on_table {
            out.table.push_str(&xml);
        } else {
            out.cells.entry((r, c)).or_default().push_str(&xml);
        }
    }
    out
}

const DRAWN: [&str; 14] = ["frame", "custom-shape", "g", "line", "connector", "rect", "ellipse", "circle", "polygon", "polyline", "path", "measure", "regular-polygon", "caption"];

fn drawn(n: Node) -> bool {
    n.is_element() && DRAWN.contains(&n.tag_name().name())
}

/// Every drawing of a table with the cell it is in.
fn drawings<'a, 'i>(table: Node<'a, 'i>) -> Vec<(Node<'a, 'i>, Option<(u32, u32)>)> {
    fn rows<'a, 'i>(n: Node<'a, 'i>, r: &mut u32, out: &mut Vec<(Node<'a, 'i>, Option<(u32, u32)>)>) {
        for c in n.children().filter(|c| c.is_element()) {
            match c.tag_name().name() {
                "table-row" => {
                    let mut col = 0u32;
                    for cell in c.children().filter(|c| matches!(c.tag_name().name(), "table-cell" | "covered-table-cell")) {
                        out.extend(cell.children().filter(|n| drawn(*n)).map(|n| (n, Some((*r, col)))));
                        col = col.saturating_add(attr(cell, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1));
                    }
                    *r = r.saturating_add(attr(c, "number-rows-repeated").and_then(|v| v.parse().ok()).unwrap_or(1));
                }
                "table-row-group" | "table-rows" | "table-header-rows" => rows(c, r, out),
                _ => {}
            }
        }
    }
    let mut out: Vec<_> = children(table, "shapes").flat_map(|s| s.children().filter(|n| drawn(*n))).map(|n| (n, None)).collect();
    rows(table, &mut 0, &mut out);
    out
}

/// Reads the pictures, shapes and charts of a table into its sheet.
pub(crate) fn read(zip: &mut ZipIn, reader: &mut Option<DrawingReader>, table: Node, sheet: &mut Sheet) {
    let grid = Grid::of(sheet);
    // (z-index, shape, our own picture)
    let mut list: Vec<(i64, Shape, Option<Image>)> = Vec::new();
    let mut foreign = false;
    for (n, cell) in drawings(table) {
        let origin = cell.map(|(r, c)| (grid.cols().start(c), grid.rows().start(r))).unwrap_or((0.0, 0.0));
        let z = attr(n, "z-index").and_then(|v| v.parse().ok()).unwrap_or(i64::MAX);
        let ours = n.attributes().any(|a| a.name() == "shape" && a.namespace() == Some(OMNI_NS));
        if !ours && n.tag_name().name() == "frame" && super::ods_charts::read_frame(zip, n, sheet, origin) {
            continue;
        }
        let Some(reader) = reader.as_mut() else { continue };
        let mut own = |name: &str| {
            let text = n.attributes().find(|a| a.name() == name && a.namespace() == Some(OMNI_NS))?.value();
            let mut v: Json = serde_json::from_str(text).ok()?;
            each_text(&mut v, &mut |t| {
                if let Some(u) = t.strip_prefix('@').filter(|p| p.starts_with("Pictures/")).and_then(|p| reader.data_url(p)) {
                    *t = u;
                }
            });
            Some(v)
        };
        if let Some(im) = own("image").and_then(|v| serde_json::from_value::<Image>(v).ok()) {
            list.push((z, Shape::default(), Some(im)));
            continue;
        }
        if let Some(s) = own("shape").and_then(|v| serde_json::from_value::<Shape>(v).ok()) {
            list.push((z, s, None));
            continue;
        }
        let anchor = match (cell, attr(n, "end-cell-address")) {
            (None, _) => "absolute",
            (_, None) => "oneCell",
            _ => "",
        };
        for mut el in reader.read(n) {
            foreign = true;
            shift(&mut el, origin.0 * PT, origin.1 * PT);
            list.push((z, Shape { el, anchor: anchor.into(), ..Default::default() }, None));
        }
    }
    list.sort_by_key(|x| x.0);
    if !foreign {
        // Our own file: as it was.
        for (_, s, im) in list {
            match im {
                Some(im) => sheet.images.push(im),
                None => sheet.shapes.push(s),
            }
        }
        return;
    }
    let mut mixed: Vec<Shape> = Vec::new();
    for (_, s, im) in list {
        match im {
            Some(im) => mixed.push(Shape { el: shapes::image_el(&im), anchor: shapes::image_anchor(&im).into(), ..Default::default() }),
            None => mixed.push(s),
        }
    }
    let mut els: Vec<El> = mixed.iter_mut().map(|s| std::mem::take(&mut s.el)).collect();
    DrawingReader::settle(&mut els, "o");
    for (s, el) in mixed.iter_mut().zip(els) {
        s.el = el;
    }
    shapes::unstack(sheet, mixed);
}

/// Manifest lines of the pictures and objects.
pub(crate) fn manifest(parts: &slidecore::odp::DrawingParts) -> String {
    let mut x = String::new();
    for (p, b) in &parts.pictures {
        let _ = write!(x, "<manifest:file-entry manifest:full-path=\"{}\" manifest:media-type=\"{}\"/>", xml_escape(p), crate::util::image_mime(b));
    }
    for (n, media, _) in &parts.objects {
        let _ = write!(x, "<manifest:file-entry manifest:full-path=\"Object {n}/\" manifest:version=\"1.3\" manifest:media-type=\"{media}\"/><manifest:file-entry manifest:full-path=\"Object {n}/content.xml\" manifest:media-type=\"text/xml\"/>");
    }
    x
}
