//! Files put on a sheet as objects: the file is a part of its own (a package, or a storage with the file inside),
//! the sheet's `oleObjects` name it, and a shape of the old drawing format holds its picture and place. The drawing
//! part has a hidden stand-in of each, which says its name, its description and its place in the order.
//!
//! In the model an object is a shape whose element has the type "object", as on a slide.

use super::drawing::{marker, markers};
use super::read::{bool_attr, rel_attr, rels_of, RelMap};
use super::write::{Package, Rels};
use super::NS_XDR;
use crate::model::Sheet;
use crate::shapes::{self, Grid, Shape, MACRO, PT};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node, ZipIn};
use slidecore::embed;
use slidecore::model::El;
use std::fmt::Write;
use std::sync::Arc;

const NS_MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";
/// The newer sheet elements.
const NS_X14: &str = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
/// The newer drawing elements, and the extension that names the old shape a shape stands for.
const NS_A14: &str = "http://schemas.microsoft.com/office/drawing/2010/main";
const STANDS_FOR: &str = "{63B3BB69-23CF-44E3-9099-C40C66FF867C}";

pub(super) fn is(s: &Shape) -> bool {
    s.el.kind == "object"
}

/// Objects out of their groups: in a file a group cannot hold one.
pub(super) fn apart(list: Vec<Shape>) -> Vec<Shape> {
    fn take(el: &mut El, out: &mut Vec<El>) {
        for mut c in std::mem::take(&mut el.children) {
            if c.kind == "object" {
                out.push(c);
            } else {
                let group = c.kind == "group";
                take(&mut c, out);
                if !group || !c.children.is_empty() {
                    el.children.push(c);
                }
            }
        }
    }
    let mut all = Vec::with_capacity(list.len());
    for mut s in list {
        let mut own = Vec::new();
        if s.el.kind == "group" {
            take(&mut s.el, &mut own);
        }
        let like = Shape { el: El::default(), text_link: String::new(), ..s.clone() };
        if own.is_empty() || !s.el.children.is_empty() {
            all.push(s);
        }
        all.extend(own.into_iter().map(|el| Shape { el, ..like.clone() }));
    }
    all
}

/// The objects of a sheet, in the order they are drawn.
pub(super) fn of(sheet: &Sheet) -> Vec<Shape> {
    let mut any = false;
    sheet.shapes.iter().for_each(|s| {
        s.el.walk(&mut |e| any |= e.kind == "object");
    });
    if !any {
        return Vec::new();
    }
    apart(shapes::stack(sheet)).into_iter().filter(is).collect()
}

/// The stand-in of an object in the drawing part; `xml` is a plain shape with its name.
pub(super) fn stand_in(mut xml: String, file: &str, spid: usize) -> String {
    let ext = format!("<a:ext uri=\"{STANDS_FOR}\"><a14:compatExt xmlns:a14=\"{NS_A14}\" spid=\"_x0000_s{spid}\"/></a:ext>");
    let Some(at) = xml.find("<xdr:cNvPr ") else { return xml };
    let Some(end) = xml[at..].find('>').map(|e| at + e) else { return xml };
    if xml[..end].ends_with('/') {
        xml.replace_range(end - 1..=end, &format!("><a:extLst>{ext}</a:extLst></xdr:cNvPr>"));
    } else if let Some(close) = xml[end..].find("</xdr:cNvPr>").map(|e| end + e) {
        match xml[end..close].find("<a:extLst>") {
            Some(list) => xml.insert_str(end + list + "<a:extLst>".len(), &ext),
            None => xml.insert_str(close, &format!("<a:extLst>{ext}</a:extLst>")),
        }
    }
    let title = if xml[at..end].contains(" title=") { String::new() } else { format!(" title=\"{}\"", xml_escape(file)) };
    xml.insert_str(at + "<xdr:cNvPr".len(), &format!(" hidden=\"1\"{title}"));
    xml
}

/// The same inside alternate content: programs that do not know the old shapes leave it out.
pub(super) fn alternate(anchor: &str) -> String {
    format!("<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:a14=\"{NS_A14}\" Requires=\"a14\">{anchor}</mc:Choice><mc:Fallback/></mc:AlternateContent>")
}

/// What objects add to a sheet: its `oleObjects`, and their old shapes.
#[derive(Default)]
pub(super) struct Made {
    pub xml: String,
    pub vml: String,
    /// The relationships of the old drawing part.
    pub rels: Rels,
}

/// Writes the parts of the objects. `first`: the number of the first one's shape; `n`: counts the files of the book.
pub(super) fn write(pkg: &mut Package, rels: &mut Rels, sheet: &Sheet, list: &[Shape], first: usize, n: &mut usize) -> Result<Made, String> {
    let mut made = Made::default();
    if list.is_empty() {
        return Ok(made);
    }
    let grid = Grid::of(sheet);
    made.vml.push_str(
        "<v:shapetype id=\"_x0000_t75\" coordsize=\"21600,21600\" o:spt=\"75\" o:preferrelative=\"t\" path=\"m@4@5l@4@11@9@11@9@5xe\" filled=\"f\" stroked=\"f\"><v:stroke joinstyle=\"miter\"/>\
         <v:formulas><v:f eqn=\"if lineDrawn pixelLineWidth 0\"/><v:f eqn=\"sum @0 1 0\"/><v:f eqn=\"sum 0 0 @1\"/><v:f eqn=\"prod @2 1 2\"/><v:f eqn=\"prod @3 21600 pixelWidth\"/>\
         <v:f eqn=\"prod @3 21600 pixelHeight\"/><v:f eqn=\"sum @0 0 1\"/><v:f eqn=\"prod @6 1 2\"/><v:f eqn=\"prod @7 21600 pixelWidth\"/><v:f eqn=\"sum @8 21600 0\"/>\
         <v:f eqn=\"prod @7 21600 pixelHeight\"/><v:f eqn=\"sum @10 21600 0\"/></v:formulas><v:path o:extrusionok=\"f\" gradientshapeok=\"t\" o:connecttype=\"rect\"/><o:lock v:ext=\"edit\" aspectratio=\"t\"/></v:shapetype>",
    );
    for (i, s) in list.iter().enumerate() {
        let Some((data, picture)) = embed::file_and_picture(&s.el) else { continue };
        let Some(part) = embed::part(&s.el.file, &data) else { continue };
        *n += 1;
        let spid = first + i;
        let name = if part.rel == "package" { format!("package{n}.{}", part.ext) } else { format!("oleObject{n}.{}", part.ext) };
        pkg.file(&format!("xl/embeddings/{name}"), part.mime, &part.data)?;
        let rid = rels.add(part.rel, &format!("../embeddings/{name}"), false);
        let mime = slidecore::util::image_mime(&picture, "");
        let ext = slidecore::util::extension_of_mime(mime);
        let shown = format!("object{n}.{ext}");
        pkg.zip.add(&format!("xl/media/{shown}"), &picture, false)?;
        pkg.defaults.insert(ext.to_string(), mime.to_string());
        let target = format!("../media/{shown}");
        let pid = rels.add("image", &target, false);
        let vid = made.rels.add("image", &target, false);
        let (x, y, w, h) = shapes::cell_box(&s.el);
        // How it follows the cells.
        let (moves, sizes) = (s.anchor != "absolute", s.anchor.is_empty());
        let flag = |k: &str, on: bool| if on { format!(" {k}=\"1\"") } else { String::new() };
        let head = format!("progId=\"{}\" dvAspect=\"DVASPECT_ICON\" shapeId=\"{spid}\" r:id=\"{rid}\"", xml_escape(&part.prog));
        let macro_name = s.el.link.as_deref().and_then(|l| l.strip_prefix(MACRO)).map(|m| format!(" macro=\"[0]!{}\"", xml_escape(m))).unwrap_or_default();
        let alt = s.el.alt.as_str();
        let alt = if alt.is_empty() { String::new() } else { format!(" altText=\"{}\"", xml_escape(alt)) };
        let place = markers(&grid, x, y, w, h).replace("<xdr:from>", "<from>").replace("</xdr:from>", "</from>").replace("<xdr:to>", "<to>").replace("</xdr:to>", "</to>");
        let _ = write!(
            made.xml,
            "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice Requires=\"x14\" xmlns:x14=\"{NS_X14}\"><oleObject {head}><objectPr{}{}{macro_name}{alt} defaultSize=\"0\" r:id=\"{pid}\"><anchor{}{} xmlns:xdr=\"{NS_XDR}\">{place}</anchor></objectPr></oleObject></mc:Choice>\
             <mc:Fallback><oleObject {head}/></mc:Fallback></mc:AlternateContent>",
            if s.unlocked { " locked=\"0\"" } else { "" },
            if s.no_print { " print=\"0\"" } else { "" },
            flag("moveWithCells", moves),
            flag("sizeWithCells", sizes),
        );
        let ((c1, o1), (r1, p1), (c2, o2), (r2, p2)) = (grid.cols().locate(x), grid.rows().locate(y), grid.cols().locate(x + w), grid.rows().locate(y + h));
        let pt = |v: f64| (v * PT * 100.0).round() / 100.0;
        let _ = write!(
            made.vml,
            "<v:shape id=\"_x0000_s{spid}\" type=\"#_x0000_t75\" style=\"position:absolute;margin-left:{}pt;margin-top:{}pt;width:{}pt;height:{}pt;z-index:{}\" filled=\"f\" o:insetmode=\"auto\"><v:imagedata o:relid=\"{vid}\" o:title=\"\"/>\
             <x:ClientData ObjectType=\"Pict\">{}{}<x:Anchor>{c1}, {}, {r1}, {}, {c2}, {}, {r2}, {}</x:Anchor>{}{}<x:CF>Pict</x:CF><x:AutoPict/></x:ClientData></v:shape>",
            pt(x),
            pt(y),
            pt(w),
            pt(h),
            spid % 1024,
            if moves { "" } else { "<x:MoveWithCells/>" },
            if sizes { "" } else { "<x:SizeWithCells/>" },
            o1.round(),
            p1.round(),
            o2.round(),
            p2.round(),
            if s.unlocked { "<x:Locked>False</x:Locked>" } else { "" },
            if s.no_print { "<x:PrintObject>False</x:PrintObject>" } else { "" },
        );
    }
    if !made.xml.is_empty() {
        made.xml = format!("<oleObjects>{}</oleObjects>", made.xml);
    }
    Ok(made)
}

// ───────────────────────── reading

/// How the stand-ins are told from other shapes until their files are found: in the element's file name.
const WAITS: char = '\u{1}';

/// The number of the old shape a shape stands for ("_x0000_s1025").
fn number(spid: &str) -> Option<u32> {
    spid.rsplit('s').next()?.parse().ok()
}

/// Makes elements of an anchor that stand for old shapes wait for their files; those in groups go away.
pub(super) fn mark(anchor: Node, els: &mut Vec<El>) {
    let old: Vec<(String, u32, String)> = anchor
        .descendants()
        .filter(|n| n.tag_name().name() == "compatExt")
        .filter_map(|n| {
            let own = n.ancestors().find(|a| a.tag_name().name() == "cNvPr")?;
            Some((attr(own, "name").unwrap_or("").to_string(), attr(n, "spid").and_then(number)?, attr(own, "title").unwrap_or("").to_string()))
        })
        .collect();
    if old.is_empty() {
        return;
    }
    fn clean(el: &mut El, old: &[(String, u32, String)]) {
        el.children.retain_mut(|c| {
            let group = c.kind == "group";
            clean(c, old);
            (!group || !c.children.is_empty()) && !old.iter().any(|o| o.0 == c.name)
        });
    }
    els.retain_mut(|el| {
        if el.kind == "group" {
            clean(el, &old);
            return !el.children.is_empty();
        }
        let Some((_, n, title)) = old.iter().find(|o| o.0 == el.name) else { return true };
        *el = El { name: std::mem::take(&mut el.name), alt: std::mem::take(&mut el.alt), link: el.link.take(), id: std::mem::take(&mut el.id), ..El::new("object", el.x, el.y, el.w, el.h) };
        el.file = format!("{WAITS}{n}{WAITS}{title}");
        true
    });
}

/// The place (px) an old shape's client data gives.
fn old_place(grid: &Grid, shape: Node) -> Option<[f64; 4]> {
    let data = child(shape, "ClientData")?;
    let v: Vec<f64> = child(data, "Anchor")?.text()?.split(',').filter_map(|x| x.trim().parse().ok()).collect();
    let [c1, o1, r1, p1, c2, o2, r2, p2] = <[f64; 8]>::try_from(v).ok()?;
    let (cols, rows) = (grid.cols(), grid.rows());
    let (x, y) = (cols.start(c1 as u32) + o1, rows.start(r1 as u32) + p1);
    Some([x, y, cols.start(c2 as u32) + o2 - x, rows.start(r2 as u32) + p2 - y])
}

/// The old shapes of a drawing: number, place, its picture's part.
fn old_shapes(zip: &mut ZipIn, part: &str, grid: &Grid) -> Vec<(u32, Option<[f64; 4]>, Option<String>)> {
    let Some(text) = zip.text(part) else { return Vec::new() };
    let rels = rels_of(zip, part);
    // Old shapes are not always well-formed: unclosed <br> lines.
    let text = text.replace("<br>", "<br/>");
    let Ok(xml) = parse_xml(&text) else { return Vec::new() };
    xml.descendants()
        .filter(|n| n.tag_name().name() == "shape")
        .filter_map(|s| {
            // A shape with a name of its own has the number in an attribute for itself.
            let n = attr(s, "spid").and_then(number).or_else(|| attr(s, "id").and_then(number))?;
            let picture = child(s, "imagedata").and_then(|i| attr(i, "relid")).and_then(|id| rels.get(id)).filter(|r| !r.2).map(|r| r.1.clone());
            Some((n, old_place(grid, s), picture))
        })
        .collect()
}

fn read_sheet(zip: &mut ZipIn, path: &str, rels: &RelMap, sheet: &mut Sheet) {
    let Some(text) = zip.text(path) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    let Some(list) = child(xml.root_element(), "oleObjects") else { return };
    let grid = Grid::of(sheet);
    let mut old: Option<Vec<(u32, Option<[f64; 4]>, Option<String>)>> = None;
    for n in list.children().filter(|n| n.is_element()) {
        let one = |p: Option<Node<'_, '_>>| p.is_some_and(|p| child(p, "oleObject").is_some());
        let o = match n.tag_name().name() {
            "oleObject" => Some(n),
            "AlternateContent" => [child(n, "Choice"), child(n, "Fallback")].into_iter().find(|p| one(*p)).flatten().and_then(|p| child(p, "oleObject")),
            _ => None,
        };
        let Some(o) = o else { continue };
        // A link to a file elsewhere has no data here: it stays its picture.
        let part = rel_attr(o).and_then(|id| rels.get(id)).filter(|r| !r.2).map(|r| r.1.as_str()).unwrap_or("");
        let data = zip.bytes(part);
        let spid = attr(o, "shapeId").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
        let look = child(o, "objectPr");
        let mut picture = look.and_then(rel_attr).and_then(|id| rels.get(id)).filter(|r| !r.2).and_then(|r| zip.bytes(&r.1));
        let anchor = look.and_then(|l| child(l, "anchor"));
        let mut place = anchor.and_then(|a| {
            let ((x, y), (x2, y2)) = (marker(&grid, child(a, "from")?), marker(&grid, child(a, "to")?));
            Some([x, y, x2 - x, y2 - y])
        });
        if picture.is_none() || place.is_none() {
            let old = old.get_or_insert_with(|| {
                let part = child(xml.root_element(), "legacyDrawing").and_then(rel_attr).and_then(|id| rels.get(id)).map(|r| r.1.clone());
                part.map(|p| old_shapes(zip, &p, &grid)).unwrap_or_default()
            });
            if let Some((_, at, shown)) = old.iter().find(|s| s.0 == spid) {
                place = place.or(*at);
                if picture.is_none() {
                    picture = shown.as_ref().and_then(|p| zip.bytes(p));
                }
            }
        }
        let wait = format!("{WAITS}{spid}{WAITS}");
        let Some(data) = data else {
            if let (Some(p), Some([x, y, w, h])) = (picture, place) {
                let el = El { src: Some(slidecore::util::picture_url(&p, "picture")), ..El::new("image", x * PT, y * PT, w * PT, h * PT) };
                let id = format!("o{spid}");
                sheet.images.push(shapes::image_of(&El { id: id.clone(), name: id.clone(), ..el }, id, ""));
            }
            continue;
        };
        let at = sheet.shapes.iter().position(|s| s.el.file.starts_with(&wait));
        let mut s = match at {
            Some(k) => sheet.shapes[k].clone(),
            None => {
                let [x, y, w, h] = place.unwrap_or([0.0, 0.0, 96.0, 72.0]);
                let mut s = Shape { el: El::new("object", x * PT, y * PT, w.max(1.0) * PT, h.max(1.0) * PT), ..Default::default() };
                let mut k = sheet.shapes.len() + 1;
                while sheet.shapes.iter().any(|x| x.el.id == format!("s{k}")) {
                    k += 1;
                }
                s.el.id = format!("s{k}");
                s.z = sheet.shapes.iter().map(|x| x.z).fold(0.0, f64::max);
                s
            }
        };
        if let Some(a) = anchor {
            s.anchor = match (bool_attr(a, "moveWithCells") == Some(true), bool_attr(a, "sizeWithCells") == Some(true)) {
                (_, true) => "",
                (true, _) => "oneCell",
                _ => "absolute",
            }
            .into();
        }
        if let Some(l) = look {
            s.unlocked = bool_attr(l, "locked") == Some(false);
            s.no_print = bool_attr(l, "print") == Some(false);
            if s.el.alt.is_empty() {
                s.el.alt = attr(l, "altText").unwrap_or("").into();
            }
            if let Some(m) = attr(l, "macro").and_then(super::drawing::macro_name) {
                s.el.link = Some(format!("{MACRO}{m}"));
            }
        }
        let title = s.el.file.strip_prefix(&wait).unwrap_or("").to_string();
        let (file, data) = embed::opened(part.rsplit('.').next().unwrap_or(""), attr(o, "progId").unwrap_or(""), &title, data);
        embed::set_file(&mut s.el, file, &data, picture.as_deref());
        match at {
            Some(k) => sheet.shapes[k] = s,
            None => sheet.shapes.push(s),
        }
    }
}

/// Puts the files into the objects of every sheet; stand-ins of anything else (form controls) go away.
pub(super) fn read_all(zip: &mut ZipIn, wb_root: Node, wb_rels: &RelMap, sheets: &mut [Arc<Sheet>]) {
    let nodes: Vec<Node> = child(wb_root, "sheets").map(|s| children(s, "sheet").collect()).unwrap_or_default();
    for (sheet, node) in sheets.iter_mut().zip(nodes) {
        if let Some((_, path, _)) = rel_attr(node).and_then(|id| wb_rels.get(id)) {
            let rels = rels_of(zip, path);
            if rels.values().any(|r| matches!(r.0.as_str(), "oleObject" | "package")) {
                read_sheet(zip, path, &rels, Arc::make_mut(sheet));
            }
        }
        if sheet.shapes.iter().any(|s| s.el.file.starts_with(WAITS)) {
            Arc::make_mut(sheet).shapes.retain(|s| !s.el.file.starts_with(WAITS));
        }
    }
}
