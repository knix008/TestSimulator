//! pptx / potx / ppsx output: one master with the nine layouts, the theme, slides with their
//! shapes, pictures, tables, charts, lines, groups, notes, transitions and animations.

use super::dml::{self, Media, Rels, TextCtx};
use super::{am3d, anim, art, chart, diagram, effects3, modern, ole, trans, Variant, NS_A, NS_P, NS_P14, NS_R};
use crate::deck;
use crate::layouts;
use crate::model::*;
use crate::util::{self, esc, pt_to_emu, Result, ZipOut};
use std::collections::BTreeMap;
use std::fmt::Write;

const XML_HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;

fn ns() -> String {
    format!(r#"xmlns:a="{NS_A}" xmlns:r="{NS_R}" xmlns:p="{NS_P}""#)
}

/// Placeholders of each layout: (our kind, OOXML type, idx).
pub(crate) fn layout_phs(layout: &str) -> Vec<(&'static str, Option<&'static str>, u32)> {
    let title = ("title", Some("title"), 0);
    let mut v = match layout {
        "title" => vec![("title", Some("ctrTitle"), 0), ("subtitle", Some("subTitle"), 1)],
        "titleContent" => vec![title, ("body", None, 1)],
        "section" => vec![title, ("body", Some("body"), 1)],
        "twoContent" => vec![title, ("body", None, 1), ("body", None, 2)],
        "comparison" => vec![title, ("body", Some("body"), 1), ("body", None, 2), ("body", Some("body"), 3), ("body", None, 4)],
        "titleOnly" => vec![title],
        "blank" => vec![],
        "contentCaption" => vec![title, ("body", None, 1), ("body", Some("body"), 2)],
        "pictureCaption" => vec![title, ("picture", Some("pic"), 1), ("body", Some("body"), 2)],
        _ => vec![title, ("body", None, 1)],
    };
    v.extend([("date", Some("dt"), 10), ("footer", Some("ftr"), 11), ("slideNumber", Some("sldNum"), 12)]);
    v
}

fn ph_xml(kind: Option<&str>, idx: u32, extra: &str) -> String {
    let mut s = String::from("<p:ph");
    if let Some(t) = kind {
        let _ = write!(s, r#" type="{t}""#);
    }
    if idx > 0 {
        let _ = write!(s, r#" idx="{idx}""#);
    }
    s.push_str(extra);
    s.push_str("/>");
    s
}

/// The placeholders of one of the presentation's own layouts, in order.
fn def_phs(def: &LayoutDef) -> Vec<(&'static str, Option<&'static str>, u32)> {
    let mut n = 0;
    def.elements
        .iter()
        .filter_map(|e| Some((e, e.placeholder.as_deref()?)))
        .map(|(e, kind)| match kind {
            "title" => ("title", Some(if def.base == "title" { "ctrTitle" } else { "title" }), 0),
            "date" => ("date", Some("dt"), 10),
            "footer" => ("footer", Some("ftr"), 11),
            "slideNumber" => ("slideNumber", Some("sldNum"), 12),
            kind => {
                n += 1;
                if n == 10 {
                    n = 13;
                }
                match kind {
                    "subtitle" => ("subtitle", Some("subTitle"), n),
                    "picture" => ("picture", Some("pic"), n),
                    _ => {
                        let plain = e.text.as_ref().and_then(|t| t.paragraphs.first()).is_some_and(|p| p.bullet.is_none());
                        ("body", plain.then_some("body"), n)
                    }
                }
            }
        })
        .collect()
}

struct Package {
    media: Media,
    charts: Vec<String>,
    /// The workbooks with the charts' data (ppt/embeddings), one a chart part; None: the parts hold their values
    /// (drawings inside another program's file).
    books: Option<Vec<String>>,
    /// Charts of the newer kinds (ppt/charts/chartEx{n}.xml) and their workbooks.
    newer: Vec<(String, String)>,
    table_styles: BTreeMap<String, String>,
    diagrams: Vec<diagram::Parts>,
    /// Sound and video clips (ppt/media/mediaN.ext).
    clips: Vec<(String, Vec<u8>)>,
    /// Comment parts and the people who wrote them (name, initials).
    comments: Vec<String>,
    authors: Vec<(String, String)>,
    /// Slide ids in order (links to slides).
    slide_ids: Vec<String>,
    /// Files put on slides (ppt/embeddings): name, bytes, content type.
    objects: Vec<(String, Vec<u8>, &'static str)>,
    /// Tag lists (ppt/tags/tagN.xml).
    tags: Vec<String>,
    /// Pictures the page made of elements (zooms: the slide they show), by element id.
    pictures: std::collections::HashMap<String, String>,
    /// Threaded comment parts (file name, XML) and their authors.
    modern: Vec<(String, String)>,
    modern_authors: Vec<(String, String)>,
    /// Sections: (GUID, first slide, slide after the last).
    sections: Vec<(String, usize, usize)>,
}

impl Package {
    /// The list of tags as a part of its own; the element that names it. Nothing for drawings inside another program's file.
    fn tags(&mut self, tags: &[[String; 2]], place: &str, rels: &mut Rels) -> String {
        if tags.is_empty() || self.books.is_none() {
            return String::new();
        }
        let list: String = tags.iter().map(|[n, v]| format!(r#"<p:tag name="{}" val="{}"/>"#, esc(n), esc(v).replace('\r', "&#13;").replace('\n', "&#10;").replace('\t', "&#9;"))).collect();
        self.tags.push(format!("{XML_HEAD}<p:tagLst {}>{list}</p:tagLst>", ns()));
        let rid = rels.add("tags", &format!("{place}tags/tag{}.xml", self.tags.len()), false);
        format!(r#"<p:custDataLst><p:tags r:id="{rid}"/></p:custDataLst>"#)
    }
    /// A sound's part, related to the slide.
    fn sound(&mut self, s: &Sound, rels: &mut Rels) -> Option<String> {
        let (mime, bytes) = util::parse_data_url(&s.src)?;
        let at = self.clips.iter().position(|c| c.1 == bytes).unwrap_or_else(|| {
            self.clips.push((format!("ppt/media/media{}.{}", self.clips.len() + 1, clip_extension(&mime, "audio")), bytes));
            self.clips.len() - 1
        });
        let file = self.clips[at].0.rsplit('/').next().unwrap_or("").to_string();
        Some(rels.add("audio", &format!("../media/{file}"), false))
    }
}

/// A 1×1 dark picture: the poster frame of a clip without one.
const BLANK_POSTER: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
pub(super) const OWN_EXT: &str = "urn:myomnidocs:slide";

struct SlideOut<'a> {
    pres: &'a Pres,
    rels: Rels,
    next_id: u32,
    fields: u32,
    spids: Vec<(String, u32, bool)>, // element id, shape id, has text
}

impl SlideOut<'_> {
    fn id(&mut self) -> u32 {
        self.next_id += 1;
        self.next_id
    }
}

/// A link element of a shape: what a click on it, or pointing at it, does.
fn link_xml(tag: &str, link: &str, tip: &str, sound: Option<&Sound>, out: &mut SlideOut, pkg: &mut Package) -> String {
    let mut more = String::new();
    if !tip.is_empty() {
        let _ = write!(more, r#" tooltip="{}""#, esc(tip));
    }
    match sound.and_then(|s| pkg.sound(s, &mut out.rels).map(|rid| (s, rid))) {
        Some((s, rid)) => {
            let _ = write!(more, r#"><a:snd r:embed="{rid}" name="{}"/></a:{tag}>"#, esc(&s.name));
        }
        None => more.push_str("/>"),
    }
    if link.starts_with('#') {
        return dml::jump_xml(tag, link, &more, &mut out.rels, &pkg.slide_ids).unwrap_or_default();
    }
    if link.is_empty() {
        return if sound.is_some() { format!(r#"<a:{tag} r:id="" action="ppaction://noaction"{more}"#) } else { String::new() };
    }
    let rid = out.rels.add("hyperlink", link, true);
    format!(r#"<a:{tag} r:id="{rid}"{more}"#)
}

fn nv_props(id: u32, el: &El, default_name: &str, out: &mut SlideOut, pkg: &mut Package) -> String {
    let name = if el.name.is_empty() { format!("{default_name} {}", id - 1) } else { el.name.clone() };
    let mut s = format!(r#"<p:cNvPr id="{id}" name="{}""#, esc(&name));
    if !el.alt.is_empty() {
        let _ = write!(s, r#" descr="{}""#, esc(&el.alt).replace('\n', "&#10;"));
    }
    if el.invisible {
        s.push_str(r#" hidden="1""#);
    }
    let link = el.zoom.as_ref().map(|z| format!("#slide={z}")).or_else(|| el.link.clone()).unwrap_or_default();
    let mut inner = link_xml("hlinkClick", &link, &el.link_tip, el.click_sound.as_ref(), out, pkg);
    if let Some(h) = &el.hover {
        inner.push_str(&link_xml("hlinkHover", h, "", None, out, pkg));
    }
    // What the format has no element for, in our own extension.
    let own = own_data(el);
    if !own.is_empty() || el.decorative {
        inner.push_str("<a:extLst>");
        if el.decorative {
            inner.push_str(r#"<a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext>"#);
        }
        if !own.is_empty() {
            let _ = write!(inner, r#"<a:ext uri="{OWN_EXT}"><o:data xmlns:o="{OWN_EXT}">{}</o:data></a:ext>"#, esc(&serde_json::Value::Object(own).to_string()));
        }
        inner.push_str("</a:extLst>");
    }
    if inner.is_empty() {
        s.push_str("/>");
    } else {
        let _ = write!(s, ">{inner}</p:cNvPr>");
    }
    s
}

/// Our own properties of an element: ink strokes, decorative text, the lock, how a zoom comes back.
fn own_data(el: &El) -> serde_json::Map<String, serde_json::Value> {
    let mut m = serde_json::Map::new();
    if let Some(v) = el.ink.as_ref().and_then(|i| serde_json::to_value(i).ok()) {
        m.insert("ink".into(), v);
        m.insert("box".into(), serde_json::json!([el.x, el.y, el.w, el.h]));
    }
    if let Some(v) = &el.art {
        m.insert("art".into(), v.clone());
    }
    if el.locked {
        m.insert("locked".into(), true.into());
    }
    if el.zoom_back {
        m.insert("zoomBack".into(), true.into());
    }
    if let Some(v) = &el.zoom_end {
        m.insert("zoomEnd".into(), v.clone().into());
    }
    if el.kind == "diagram" && el.anim.iter().any(|a| a.build == "node") {
        m.insert("build".into(), "node".into());
    }
    m
}

/// The connection ends of a connector; the shapes' ids go in when the slide is complete (`glue`).
fn conn_xml(el: &El) -> String {
    let Some(c) = &el.conn else { return "<p:cNvCxnSpPr/>".into() };
    let mut s = String::from("<p:cNvCxnSpPr>");
    for (tag, g) in [("stCxn", &c.start), ("endCxn", &c.end)] {
        if let Some(g) = g {
            let _ = write!(s, r#"<a:{tag} id="@{}@" idx="{}"/>"#, esc(&g.id), g.site);
        }
    }
    s.push_str("</p:cNvCxnSpPr>");
    s
}

/// Connection sites by our sides (top, left, bottom, right) for outlines with more than four sites.
pub fn side_sites(shape: &str) -> [u32; 4] {
    match shape {
        "ellipse" | "flowChartConnector" => [0, 2, 4, 6],
        "triangle" | "flowChartExtract" => [0, 1, 3, 5],
        "parallelogram" | "flowChartInputOutput" => [1, 2, 4, 5],
        "hexagon" => [5, 3, 1, 0],
        _ => [0, 1, 2, 3],
    }
}

/// Puts the shape ids of glued connector ends in place (an end whose shape is gone comes off).
fn glue(mut xml: String, els: &[El], spids: &[(String, u32, bool)]) -> String {
    while let Some(a) = xml.find(r#"Cxn id="@"#) {
        let start = xml[..a].rfind('<').unwrap_or(a);
        let Some(len) = xml[start..].find("/>") else { break };
        let end = start + len + 2;
        let tag = xml[start..end].to_string();
        let mut it = tag.split('"');
        let id = it.nth(1).unwrap_or("").trim_matches('@').to_string();
        let site: usize = it.nth(1).and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut shape = String::new();
        for e in els {
            e.walk(&mut |e| {
                if esc(&e.id) == id {
                    shape = e.shape.clone().unwrap_or_default();
                }
            });
        }
        let name = if tag.starts_with("<a:st") { "stCxn" } else { "endCxn" };
        let with = spids.iter().find(|s| esc(&s.0) == id).map(|s| format!(r#"<a:{name} id="{}" idx="{}"/>"#, s.1, side_sites(&shape)[site.min(3)])).unwrap_or_default();
        xml.replace_range(start..end, &with);
    }
    xml
}

fn shape_xml(el: &El, ph: Option<(Option<&str>, u32)>, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, el.text.is_some()));
    let mut s = String::from("<p:sp><p:nvSpPr>");
    s.push_str(&nv_props(id, el, if el.kind == "text" { "TextBox" } else { "Shape" }, out, pkg));
    let txbox = el.kind == "text" && ph.is_none();
    s.push_str(if txbox { r#"<p:cNvSpPr txBox="1"/>"# } else if ph.is_some() { r#"<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>"# } else { "<p:cNvSpPr/>" });
    match ph {
        Some((t, idx)) => {
            let _ = write!(s, "<p:nvPr>{}</p:nvPr>", ph_xml(t, idx, ""));
        }
        None => s.push_str("<p:nvPr/>"),
    }
    s.push_str("</p:nvSpPr><p:spPr>");
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(&dml::geometry(el, "rect"));
    match &el.fill {
        Some(f) => {
            let mut x = dml::fill_with_rels(f, &mut out.rels, &mut pkg.media);
            if let (Some(a), Some(at)) = (el.effects.as_ref().and_then(|e| e.fill_alpha).filter(|a| *a < 0.999), x.find("/><a:srcRect/>")) {
                x.replace_range(at..at + 2, &format!(r#"><a:alphaModFix amt="{}"/></a:blip>"#, (a.clamp(0.0, 1.0) * 100_000.0).round() as i64));
            }
            s.push_str(&x);
        }
        None => s.push_str("<a:noFill/>"),
    }
    s.push_str(&dml::line(el.line.as_ref(), el.arrow.as_ref()));
    s.push_str(&effects3::write(el));
    s.push_str("</p:spPr>");
    let body = el.text.clone().unwrap_or_else(|| TextBody { v_align: "middle".into(), ..Default::default() });
    let mut ctx = TextCtx { rels: &mut out.rels, field_n: &mut out.fields, media: Some(&mut pkg.media), slides: &pkg.slide_ids };
    s.push_str(&dml::text_body("p:txBody", &body, &mut ctx));
    s.push_str("</p:sp>");
    s
}

fn picture_xml(el: &El, ph: Option<(Option<&str>, u32)>, out: &mut SlideOut, pkg: &mut Package) -> String {
    let Some(part) = el.src.as_deref().and_then(|src| pkg.media.add(src)) else {
        // No usable picture: keep the frame as an empty shape.
        return shape_xml(&El { kind: "shape".into(), src: None, ..el.clone() }, ph, out, pkg);
    };
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let rid = out.rels.add("image", &format!("../media/{}", part.rsplit('/').next().unwrap_or("")), false);
    let mut s = String::from("<p:pic><p:nvPicPr>");
    s.push_str(&nv_props(id, el, "Picture", out, pkg));
    s.push_str(r#"<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>"#);
    match ph {
        Some((t, idx)) => {
            let _ = write!(s, "<p:nvPr>{}</p:nvPr>", ph_xml(t, idx, ""));
        }
        None => s.push_str("<p:nvPr/>"),
    }
    let _ = write!(s, r#"</p:nvPicPr><p:blipFill>{}"#, blip_xml(el, &rid));
    if let Some(c) = &el.crop {
        let f = |v: f64| (v * 100_000.0).round() as i64;
        let _ = write!(s, r#"<a:srcRect l="{}" t="{}" r="{}" b="{}"/>"#, f(c.l), f(c.t), f(c.r), f(c.b));
    }
    s.push_str("<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>");
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(&dml::geometry(el, "rect"));
    if let Some(f) = &el.fill {
        if !f.is_none() {
            s.push_str(&dml::fill_with_rels(f, &mut out.rels, &mut pkg.media));
        }
    }
    if el.line.is_some() {
        s.push_str(&dml::line(el.line.as_ref(), None));
    }
    s.push_str(&effects3::write(el));
    s.push_str("</p:spPr></p:pic>");
    s
}

/// The picture reference with its adjustments.
fn blip_xml(el: &El, rid: &str) -> String {
    let mut inner = String::new();
    if el.opacity < 0.999 {
        let _ = write!(inner, r#"<a:alphaModFix amt="{}"/>"#, (el.opacity.clamp(0.0, 1.0) * 100_000.0).round() as i64);
    }
    if let Some(e) = &el.effects {
        inner.push_str(&effects3::recolor(&e.recolor));
    }
    if el.bright != 0.0 || el.contrast != 0.0 {
        let v = |x: f64| (x.clamp(-1.0, 1.0) * 100_000.0).round() as i64;
        let _ = write!(inner, r#"<a:lum bright="{}" contrast="{}"/>"#, v(el.bright), v(el.contrast));
    }
    if inner.is_empty() {
        format!(r#"<a:blip r:embed="{rid}"/>"#)
    } else {
        format!(r#"<a:blip r:embed="{rid}">{inner}</a:blip>"#)
    }
}

/// Ink: the strokes as a group of freeform lines, with the strokes themselves in our extension.
fn ink_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let group = El { kind: "group".into(), children: crate::ink::shapes(el), ..el.clone() };
    let before = out.spids.len();
    let xml = group_xml(&group, out, pkg);
    // Only the group is known by the element's id.
    out.spids.truncate(before + usize::from(!xml.is_empty()));
    xml
}

/// Decorative text: real text with the look and the warp.
fn wordart_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let xml = shape_xml(&El { kind: "text".into(), fill: None, line: None, text: Some(TextBody::default()), ..el.clone() }, None, out, pkg);
    match (xml.find("<p:txBody>"), xml.rfind("</p:txBody>")) {
        (Some(a), Some(b)) => format!("{}{}{}", &xml[..a], art::body("p:txBody", el.art.as_ref().unwrap_or(&serde_json::Value::Null)), &xml[b + "</p:txBody>".len()..]),
        _ => xml,
    }
}

fn line_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let mut s = String::from("<p:cxnSp><p:nvCxnSpPr>");
    s.push_str(&nv_props(id, el, "Connector", out, pkg));
    s.push_str(&conn_xml(el));
    s.push_str("<p:nvPr/></p:nvCxnSpPr><p:spPr>");
    s.push_str(&dml::xfrm("a:xfrm", el));
    let shape = el.shape.as_deref().filter(|s| s.contains("Connector") || *s == "line").unwrap_or("line");
    let mut geo_el = el.clone();
    geo_el.shape = Some(shape.into());
    geo_el.custom = None;
    s.push_str(&dml::geometry(&geo_el, "line"));
    s.push_str(&dml::line(el.line.as_ref(), Some(&el.arrow.clone().unwrap_or_default())));
    s.push_str(&effects3::write(el));
    s.push_str("</p:spPr></p:cxnSp>");
    s
}

fn frame_head(el: &El, id: u32, default_name: &str, out: &mut SlideOut, pkg: &mut Package) -> String {
    let mut s = String::from("<p:graphicFrame><p:nvGraphicFramePr>");
    s.push_str(&nv_props(id, el, default_name, out, pkg));
    s.push_str(r#"<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>"#);
    let _ = write!(s, r#"<p:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></p:xfrm>"#, pt_to_emu(el.x), pt_to_emu(el.y), pt_to_emu(el.w), pt_to_emu(el.h));
    s
}

fn chart_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let c = el.chart.clone().unwrap_or_default();
    let mut book = None;
    if let (Some(books), Some(bytes)) = (&mut pkg.books, chart::workbook(&c)) {
        let name = format!("ppt/embeddings/chartData{}.xlsx", books.len() + 1);
        books.push(name.clone());
        pkg.objects.push((name.clone(), bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
        book = Some(name);
    }
    pkg.charts.push(if book.is_some() { chart::write_linked(&c, &out.pres.theme) } else { chart::write(&c, &out.pres.theme) });
    let n = pkg.charts.len();
    let rid = out.rels.add("chart", &format!("../charts/chart{n}.xml"), false);
    let head = frame_head(el, id, "Chart", out, pkg);
    let frame = |part: String| format!(r#"{head}<a:graphic>{part}</a:graphic></p:graphicFrame>"#);
    let classic = frame(format!(r#"<a:graphicData uri="{}"><c:chart xmlns:c="{}" r:id="{rid}"/></a:graphicData>"#, super::NS_C, super::NS_C));
    let Some(book) = book.filter(|_| chart::is_newer(&c)) else { return classic };
    // A newer kind: its own part, with the classic one for programs that do not know it.
    pkg.newer.push((chart::write_newer(&c, &out.pres.theme), book));
    let rid = out.rels.add(chart::REL_CX, &format!("../charts/chartEx{}.xml", pkg.newer.len()), false);
    let (ns, uri) = if c.kind == "funnel" { ("cx2", "http://schemas.microsoft.com/office/drawing/2015/10/21/chartex") } else { ("cx1", "http://schemas.microsoft.com/office/drawing/2015/9/8/chartex") };
    let choice = frame(format!(r#"<a:graphicData uri="{0}"><cx:chart xmlns:cx="{0}" r:id="{rid}"/></a:graphicData>"#, chart::NS_CX));
    format!(r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:{ns}="{uri}" Requires="{ns}">{choice}</mc:Choice><mc:Fallback>{classic}</mc:Fallback></mc:AlternateContent>"#)
}


fn table_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let t = el.table.clone().unwrap_or_default();
    // Covered cells are listed (hMerge), so a row has one cell per grid column.
    let cols = t.rows.iter().map(|r| r.len()).max().unwrap_or(1).max(t.col_widths.len()).max(1);
    let mut widths = t.col_widths.clone();
    if widths.len() < cols {
        let rest = (el.w - widths.iter().sum::<f64>()).max(10.0 * (cols - widths.len()) as f64);
        let each = rest / (cols - widths.len()) as f64;
        widths.resize(cols, each);
    }
    let style_id = crate::tablestyles::guid(&t.style).to_string();
    pkg.table_styles.entry(style_id.clone()).or_insert_with(|| crate::tablestyles::def_xml(&t.style));
    let mut s = frame_head(el, id, "Table", out, pkg);
    let flag = |b: bool, n: &str| if b { format!(r#" {n}="1""#) } else { String::new() };
    let _ = write!(
        s,
        r#"<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr{}{}{}{}{}{}><a:tableStyleId>{style_id}</a:tableStyleId></a:tblPr><a:tblGrid>"#,
        flag(t.first_row, "firstRow"),
        flag(t.first_col, "firstCol"),
        flag(t.last_row, "lastRow"),
        flag(t.last_col, "lastCol"),
        flag(t.band_rows, "bandRow"),
        flag(t.band_cols, "bandCol")
    );
    for w in &widths {
        let _ = write!(s, r#"<a:gridCol w="{}"/>"#, pt_to_emu(*w));
    }
    s.push_str("</a:tblGrid>");
    let default_h = if t.rows.is_empty() { el.h } else { el.h / t.rows.len() as f64 };
    for (ri, row) in t.rows.iter().enumerate() {
        let h = t.row_heights.get(ri).copied().unwrap_or(default_h);
        let _ = write!(s, r#"<a:tr h="{}">"#, pt_to_emu(h));
        let mut cells: Vec<Cell> = row.clone();
        // Every row covers the grid.
        if cells.len() < cols {
            cells.extend((0..cols - cells.len()).map(|_| Cell::default()));
        }
        for cell in &cells {
            let mut a = String::from("<a:tc");
            if cell.grid_span > 1 {
                let _ = write!(a, r#" gridSpan="{}""#, cell.grid_span);
            }
            if cell.row_span > 1 {
                let _ = write!(a, r#" rowSpan="{}""#, cell.row_span);
            }
            if cell.h_merge {
                a.push_str(r#" hMerge="1""#);
            }
            if cell.v_merge {
                a.push_str(r#" vMerge="1""#);
            }
            a.push('>');
            let mut body = cell.text.clone();
            body.insets = [0.0; 4];
            let mut ctx = TextCtx { rels: &mut out.rels, field_n: &mut out.fields, media: Some(&mut pkg.media), slides: &pkg.slide_ids };
            let tb = dml::text_body("a:txBody", &body, &mut ctx);
            // Cell text bodies take no insets (the cell margins hold them).
            let tb = tb.replacen(&tb[tb.find("<a:bodyPr").unwrap_or(0)..tb.find("</a:bodyPr>").map(|i| i + 11).unwrap_or(0)], "<a:bodyPr/>", 1);
            a.push_str(&tb);
            let anchor = match cell.text.v_align.as_str() {
                "middle" | "center" => "ctr",
                "bottom" => "b",
                _ => "t",
            };
            let ins = cell.text.insets;
            let _ = write!(a, r#"<a:tcPr marL="{}" marR="{}" marT="{}" marB="{}" anchor="{anchor}">"#, pt_to_emu(ins[0]), pt_to_emu(ins[2]), pt_to_emu(ins[1]), pt_to_emu(ins[3]));
            if let Some(b) = &cell.borders {
                for (tag, l) in [("a:lnL", &b.l), ("a:lnR", &b.r), ("a:lnT", &b.t), ("a:lnB", &b.b), ("a:lnTlToBr", &b.down), ("a:lnBlToTr", &b.up)] {
                    if let Some(l) = l {
                        let x = dml::line(Some(l), None);
                        a.push_str(&x.replacen("<a:ln", &format!("<{tag}"), 1).replace("</a:ln>", &format!("</{tag}>")));
                    }
                }
            }
            if let Some(f) = &cell.fill {
                a.push_str(&dml::fill_with_rels(f, &mut out.rels, &mut pkg.media));
            }
            a.push_str("</a:tcPr></a:tc>");
            s.push_str(&a);
        }
        s.push_str("</a:tr>");
    }
    s.push_str("</a:tbl></a:graphicData></a:graphic></p:graphicFrame>");
    s
}

fn group_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    if el.children.is_empty() {
        return String::new();
    }
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    // Children are in slide coordinates: the group's child space is its own box.
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for c in &el.children {
        x0 = x0.min(c.x);
        y0 = y0.min(c.y);
        x1 = x1.max(c.x + c.w);
        y1 = y1.max(c.y + c.h);
    }
    let mut s = String::from("<p:grpSp><p:nvGrpSpPr>");
    s.push_str(&nv_props(id, el, "Group", out, pkg));
    let (ox, oy, cx, cy) = (pt_to_emu(x0), pt_to_emu(y0), pt_to_emu(x1 - x0), pt_to_emu(y1 - y0));
    let _ = write!(s, r#"<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="{ox}" y="{oy}"/><a:ext cx="{cx}" cy="{cy}"/><a:chOff x="{ox}" y="{oy}"/><a:chExt cx="{cx}" cy="{cy}"/></a:xfrm></p:grpSpPr>"#);
    for c in &el.children {
        s.push_str(&element_xml(c, None, out, pkg));
    }
    s.push_str("</p:grpSp>");
    s
}

/// A diagram: a frame pointing at its data, layout, style, colour and drawing parts.
fn diagram_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    if el.diagram.is_none() {
        return group_xml(el, out, pkg);
    }
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let n = pkg.diagrams.len() + 1;
    let dm = out.rels.add("diagramData", &format!("../diagrams/data{n}.xml"), false);
    let lo = out.rels.add("diagramLayout", &format!("../diagrams/layout{n}.xml"), false);
    let qs = out.rels.add("diagramQuickStyle", &format!("../diagrams/quickStyle{n}.xml"), false);
    let cs = out.rels.add("diagramColors", &format!("../diagrams/colors{n}.xml"), false);
    let dr = out.rels.add(diagram::REL_DRAWING, &format!("../diagrams/drawing{n}.xml"), false);
    let media = pkg.books.is_some().then_some(&mut pkg.media);
    let parts = diagram::write(el, &out.pres.theme, &dr, n as u32 * 16, media);
    pkg.diagrams.push(parts);
    let mut s = frame_head(el, id, "Diagram", out, pkg);
    let _ = write!(s, r#"<a:graphic><a:graphicData uri="{}"><dgm:relIds xmlns:dgm="{}" r:dm="{dm}" r:lo="{lo}" r:qs="{qs}" r:cs="{cs}"/></a:graphicData></a:graphic></p:graphicFrame>"#, diagram::NS_DGM, diagram::NS_DGM);
    s
}

/// The file extension of a clip's type.
fn clip_extension(mime: &str, kind: &str) -> &'static str {
    match mime {
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/ogg" => "ogv",
        "video/quicktime" => "mov",
        "video/x-msvideo" => "avi",
        "video/x-ms-wmv" => "wmv",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/ogg" => "ogg",
        "audio/mp4" | "audio/x-m4a" | "audio/aac" => "m4a",
        "audio/webm" => "weba",
        "audio/flac" => "flac",
        "audio/x-ms-wma" => "wma",
        _ if kind == "audio" => "mp3",
        _ => "mp4",
    }
}

fn fmt_ms(seconds: f64) -> String {
    util::fmt((seconds * 1000.0).round())
}

/// Sound or video: a picture (the poster) that plays its clip.
fn media_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let info = el.media.clone().unwrap_or_default();
    if let Some(url) = el.src.as_deref().filter(|s| s.starts_with("https://") || s.starts_with("http://")) {
        return online_xml(el, url, &info, out, pkg);
    }
    let Some((mime, bytes)) = el.src.as_deref().and_then(util::parse_data_url) else {
        return shape_xml(&El { kind: "shape".into(), src: None, media: None, ..el.clone() }, None, out, pkg);
    };
    let kind = if info.kind == "audio" || mime.starts_with("audio/") { "audio" } else { "video" };
    let mime = if info.mime.is_empty() { mime } else { info.mime.clone() };
    let name = format!("ppt/media/media{}.{}", pkg.clips.len() + 1, clip_extension(&mime, kind));
    let file = name.rsplit('/').next().unwrap_or("").to_string();
    pkg.clips.push((name, bytes));
    let link = out.rels.add(kind, &format!("../media/{file}"), false);
    let embed = out.rels.add("http://schemas.microsoft.com/office/2007/relationships/media", &format!("../media/{file}"), false);
    let poster = info.poster.clone().unwrap_or_else(|| BLANK_POSTER.to_string());
    let part = pkg.media.add(&poster).or_else(|| pkg.media.add(BLANK_POSTER)).unwrap_or_default();
    let rid = out.rels.add("image", &format!("../media/{}", part.rsplit('/').next().unwrap_or("")), false);
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let mut s = String::from("<p:pic><p:nvPicPr>");
    let named = El { link: None, link_tip: String::new(), hover: None, click_sound: None, ..el.clone() };
    let nv = nv_props(id, &named, if kind == "audio" { "Audio" } else { "Video" }, out, pkg);
    // The cut ends, in milliseconds; the end counts from the clip's own end, so it needs the length.
    let cut_end = if info.trim_end > 0.0 && info.duration > info.trim_end { info.duration - info.trim_end } else { 0.0 };
    let mut trim = if info.trim_start > 0.0 || cut_end > 0.0 { format!(r#"<p14:trim st="{}" end="{}"/>"#, fmt_ms(info.trim_start), fmt_ms(cut_end)) } else { String::new() };
    if info.fade_in > 0.0 || info.fade_out > 0.0 {
        let _ = write!(trim, r#"<p14:fade in="{}" out="{}"/>"#, fmt_ms(info.fade_in), fmt_ms(info.fade_out));
    }
    if !info.bookmarks.is_empty() {
        trim.push_str("<p14:bmkLst>");
        for b in &info.bookmarks {
            let _ = write!(trim, r#"<p14:bmk name="{}" time="{}"/>"#, esc(&b.name), fmt_ms(b.time));
        }
        trim.push_str("</p14:bmkLst>");
    }
    let trim = if trim.is_empty() { "/>".to_string() } else { format!(">{trim}</p14:media>") };
    let tracks: String = info.captions.iter().map(|c| format!(r#"<o:track label="{}" lang="{}">{}</o:track>"#, esc(&c.label), esc(&c.lang), esc(&c.vtt))).collect();
    // Clicking the picture plays the clip.
    let play = r#"<a:hlinkClick r:id="" action="ppaction://media"/>"#;
    match nv.find("<a:extLst>") {
        Some(i) => {
            s.push_str(&nv[..i]);
            s.push_str(play);
            s.push_str(&nv[i..]);
        }
        None => s.push_str(&nv.replacen("/>", &format!(">{play}</p:cNvPr>"), 1)),
    }
    let _ = write!(
        s,
        r#"<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:{kind}File r:link="{link}"/><p:extLst><p:ext uri="{{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}}"><p14:media xmlns:p14="{NS_P14}" r:embed="{embed}"{}</p:ext><p:ext uri="{OWN_EXT}"><o:media xmlns:o="{OWN_EXT}" mime="{}" autoplay="{}" loop="{}" start="{}" end="{}" length="{}">{tracks}</o:media></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>"#,
        trim,
        esc(&mime),
        info.autoplay as u8,
        info.looping as u8,
        info.trim_start,
        info.trim_end,
        info.duration
    );
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#);
    s
}

/// A video somewhere on the web: its picture, linked to the address.
fn online_xml(el: &El, url: &str, info: &MediaInfo, out: &mut SlideOut, pkg: &mut Package) -> String {
    let link = out.rels.add("video", url, true);
    let poster = info.poster.clone().unwrap_or_else(|| BLANK_POSTER.to_string());
    let part = pkg.media.add(&poster).or_else(|| pkg.media.add(BLANK_POSTER)).unwrap_or_default();
    let rid = out.rels.add("image", &format!("../media/{}", part.rsplit('/').next().unwrap_or("")), false);
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let mut s = String::from("<p:pic><p:nvPicPr>");
    s.push_str(&nv_props(id, el, "Video", out, pkg));
    let _ = write!(s, r#"<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:videoFile r:link="{link}"/></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>"#);
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#);
    s
}

/// A file put on the slide: its icon, opened with the file's own program.
fn object_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let packed = el.src.as_deref().and_then(util::parse_data_url).and_then(|(_, bytes)| match ole::office_part(&el.file) {
        Some((mime, prog)) => Some((format!("ppt/embeddings/object{}.{}", pkg.objects.len() + 1, el.file.rsplit('.').next().unwrap_or("bin").to_ascii_lowercase()), bytes, mime, prog, "package")),
        None => ole::wrap(&el.file, &bytes).ok().map(|b| (format!("ppt/embeddings/oleObject{}.bin", pkg.objects.len() + 1), b, "application/vnd.openxmlformats-officedocument.oleObject", "Package", "oleObject")),
    });
    let Some((name, bytes, mime, prog, rel)) = packed else {
        return shape_xml(&El { kind: "shape".into(), src: None, ..el.clone() }, None, out, pkg);
    };
    let rid = out.rels.add(rel, &format!("../embeddings/{}", name.rsplit('/').next().unwrap_or("")), false);
    pkg.objects.push((name, bytes, mime));
    let poster = el.media.as_ref().and_then(|m| m.poster.clone()).unwrap_or_else(|| BLANK_POSTER.to_string());
    let part = pkg.media.add(&poster).or_else(|| pkg.media.add(BLANK_POSTER)).unwrap_or_default();
    let img = out.rels.add("image", &format!("../media/{}", part.rsplit('/').next().unwrap_or("")), false);
    let id = out.id();
    out.spids.push((el.id.clone(), id, false));
    let mut s = frame_head(el, id, "Object", out, pkg);
    let _ = write!(
        s,
        r#"<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj name="{}" showAsIcon="1" r:id="{rid}" imgW="{}" imgH="{}" progId="{prog}"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id="0" name=""/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{img}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{}</p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame>"#,
        esc(&el.file),
        pt_to_emu(el.w),
        pt_to_emu(el.h),
        dml::xfrm("a:xfrm", el),
        el.line.as_ref().map(|l| dml::line(Some(l), None)).unwrap_or_default()
    );
    s
}

/// An equation: the formula (other programs edit it) with its TeX as plain text for older readers.
fn math_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let m = el.math.clone().unwrap_or_default();
    let size = if m.size > 0.0 { m.size } else { 28.0 };
    let color = if m.color.is_empty() { out.pres.theme.colors.dk1.clone() } else { m.color.clone() };
    let mut plain = el.clone();
    plain.kind = "text".into();
    plain.math = None;
    let mut p = layouts::plain_para(&out.pres.theme, &m.latex, size, false, "center");
    if let Some(r) = p.runs.first_mut() {
        r.color = color.clone();
    }
    plain.text = Some(TextBody { v_align: "middle".into(), paragraphs: vec![p], ..Default::default() });
    let fallback = shape_xml(&plain, None, out, pkg);
    // The formula's runs carry the slide's text properties.
    let mut omml = docscore::math::to_omml(&m.latex);
    let props = format!(r#"<a:rPr lang="en-US" i="1" sz="{}"><a:solidFill><a:srgbClr val="{}"/></a:solidFill></a:rPr>"#, (size * 100.0).round() as i64, util::ooxml_color(&color));
    while let Some(a) = omml.find("<w:rPr>") {
        let Some(b) = omml[a..].find("</w:rPr>") else { break };
        omml.replace_range(a..a + b + "</w:rPr>".len(), &props);
    }
    let para = format!(r#"<a:p><a:pPr algn="ctr"/><a14:m><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMathParaPr><m:jc m:val="centerGroup"/></m:oMathParaPr><m:oMath>{omml}</m:oMath></m:oMathPara></a14:m><a:endParaRPr lang="en-US"/></a:p>"#);
    // The rich branch: the same shape with the formula as its paragraph.
    let choice = match (fallback.find("<p:txBody>"), fallback.rfind("</p:txBody>")) {
        (Some(a), Some(b)) => {
            let head = &fallback[a..b];
            let body_start = head.find("<a:p>").or_else(|| head.find("<a:p ")).map(|i| a + i).unwrap_or(b);
            format!("{}{para}{}", &fallback[..body_start], &fallback[b..])
        }
        _ => fallback.clone(),
    };
    format!(
        r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">{choice}</mc:Choice><mc:Fallback>{fallback}</mc:Fallback></mc:AlternateContent>"#
    )
}

/// A zoom kept as a framed box with the slide's number (when the slide it shows is gone).
fn plain_zoom(el: &El, n: usize, out: &mut SlideOut, pkg: &mut Package) -> String {
    let mut z = el.clone();
    z.kind = "shape".into();
    if z.shape.is_none() {
        z.shape = Some("rect".into());
    }
    if z.fill.is_none() {
        z.fill = Some(Fill::solid(&out.pres.theme.colors.lt2));
    }
    if z.line.is_none() {
        z.line = Some(Line { color: out.pres.theme.colors.accent1.clone(), width: 1.5, ..Default::default() });
    }
    let mut p = layouts::plain_para(&out.pres.theme, &format!("{n}"), 20.0, false, "center");
    if let Some(r) = p.runs.first_mut() {
        r.color = out.pres.theme.colors.dk2.clone();
    }
    z.text = Some(TextBody { v_align: "middle".into(), paragraphs: vec![p], ..Default::default() });
    shape_xml(&z, None, out, pkg)
}

/// The picture a zoom shows (made by the page), else a plain one.
fn zoom_picture(el: &El, pkg: &Package) -> String {
    pkg.pictures.get(&el.id).cloned().or_else(|| el.src.clone().filter(|s| s.starts_with("data:image/"))).unwrap_or_else(|| BLANK_POSTER.to_string())
}

/// What a zoom goes to: `sldId="…"` or, for a section zoom that starts a section, `sectionId="…"`; and the kind.
fn zoom_target(el: &El, pkg: &Package) -> Option<(String, &'static str)> {
    let n = pkg.slide_ids.iter().position(|s| Some(s) == el.zoom.as_ref())?;
    let section = (el.zoom_end.is_some() || el.zoom_summary).then(|| pkg.sections.iter().find(|s| s.1 == n)).flatten();
    Some(match section {
        Some(s) => (format!(r#"sectionId="{}""#, s.0), "section"),
        None => (format!(r#"sldId="{}" cId="0""#, 256 + n), "slide"),
    })
}

fn zoom_frame(id: u32, name_el: &El, kind: &str, graphic: &str, out: &mut SlideOut, pkg: &mut Package) -> String {
    let mut bare = name_el.clone();
    bare.zoom = None;
    bare.link = None;
    let nv = nv_props(id, &bare, "Zoom", out, pkg);
    let (req, ns) = modern::zoom_requires(kind);
    format!(
        r#"<mc:Choice xmlns:{req}="{ns}" Requires="{req}"><p:graphicFrame><p:nvGraphicFramePr>{nv}<p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></p:xfrm>{graphic}</p:graphicFrame></mc:Choice>"#,
        pt_to_emu(name_el.x),
        pt_to_emu(name_el.y),
        pt_to_emu(name_el.w),
        pt_to_emu(name_el.h)
    )
}

const MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";

/// A zoom: a slide zoom or section zoom frame that shows the slide (other programs: a picture that links to it).
fn zoom_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let Some((target, kind)) = zoom_target(el, pkg) else {
        return plain_zoom(el, 0, out, pkg);
    };
    let mut pic = el.clone();
    pic.kind = "image".into();
    pic.src = Some(zoom_picture(el, pkg));
    pic.fill = None;
    let fallback = picture_xml(&pic, None, out, pkg);
    let id = out.next_id;
    let rid = fallback.split(r#"r:embed=""#).nth(1).and_then(|v| v.split('"').next()).unwrap_or("").to_string();
    let obj = modern::ZoomObj { target, picture_rid: rid, x: 0, y: 0, w: pt_to_emu(el.w), h: pt_to_emu(el.h), back: el.zoom_back, line: dml::line(el.line.as_ref(), None), seed: format!("zoom|{}", el.id) };
    let choice = zoom_frame(id, el, kind, &modern::zoom_graphic(kind, &[obj]), out, pkg);
    format!(r#"<mc:AlternateContent xmlns:mc="{MC}">{choice}<mc:Fallback>{fallback}</mc:Fallback></mc:AlternateContent>"#)
}

/// A 3D model: a model frame (other programs: its picture).
fn model3d_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let m = el.model3d.clone().unwrap_or_default();
    let mut pic = el.clone();
    pic.kind = "image".into();
    pic.model3d = None;
    pic.src = Some(m.poster.clone().unwrap_or_else(|| BLANK_POSTER.to_string()));
    let fallback = picture_xml(&pic, None, out, pkg);
    let Some((_, bytes)) = el.src.as_deref().and_then(util::parse_data_url) else { return fallback };
    let poster = fallback.split(r#"r:embed=""#).nth(1).and_then(|v| v.split('"').next()).unwrap_or("").to_string();
    let file = format!("model3d{}.glb", pkg.clips.len() + 1);
    pkg.clips.push((format!("ppt/media/{file}"), bytes));
    let rid = out.rels.add(am3d::REL_MODEL, &format!("../media/{file}"), false);
    let id = out.next_id;
    let mut bare = el.clone();
    bare.link = None;
    let nv = nv_props(id, &bare, "3D Model", out, pkg);
    let (w, h) = (pt_to_emu(el.w), pt_to_emu(el.h));
    let rot = if el.rot != 0.0 { format!(r#" rot="{}""#, (el.rot * 60_000.0).round() as i64) } else { String::new() };
    format!(
        r#"<mc:AlternateContent xmlns:mc="{MC}"><mc:Choice xmlns:am3d="{}" Requires="am3d"><p:graphicFrame><p:nvGraphicFramePr>{nv}<p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm{rot}><a:off x="{}" y="{}"/><a:ext cx="{w}" cy="{h}"/></p:xfrm>{}</p:graphicFrame></mc:Choice><mc:Fallback>{fallback}</mc:Fallback></mc:AlternateContent>"#,
        am3d::NS_AM3D,
        pt_to_emu(el.x),
        pt_to_emu(el.y),
        am3d::graphic(&m, &rid, &poster, w, h)
    )
}

/// The zooms of a summary as one frame of section objects (other programs: a group of pictures that link).
fn summary_xml(els: &[&El], out: &mut SlideOut, pkg: &mut Package) -> String {
    let (x0, y0) = (els.iter().map(|e| e.x).fold(f64::MAX, f64::min), els.iter().map(|e| e.y).fold(f64::MAX, f64::min));
    let (x1, y1) = (els.iter().map(|e| e.x + e.w).fold(f64::MIN, f64::max), els.iter().map(|e| e.y + e.h).fold(f64::MIN, f64::max));
    let id = out.id();
    let mut pics = String::new();
    let mut objs = Vec::new();
    for e in els {
        let mut pic = (*e).clone();
        pic.kind = "image".into();
        pic.src = Some(zoom_picture(e, pkg));
        pic.fill = None;
        let x = picture_xml(&pic, None, out, pkg);
        let rid = x.split(r#"r:embed=""#).nth(1).and_then(|v| v.split('"').next()).unwrap_or("").to_string();
        let target = zoom_target(e, pkg).map(|t| t.0).unwrap_or_default();
        objs.push(modern::ZoomObj { target, picture_rid: rid, x: pt_to_emu(e.x - x0), y: pt_to_emu(e.y - y0), w: pt_to_emu(e.w), h: pt_to_emu(e.h), back: e.zoom_back, line: dml::line(e.line.as_ref(), None), seed: format!("zoom|{}", e.id) });
        pics.push_str(&x);
    }
    let frame = El { name: "Summary Zoom".into(), ..El::new("zoom", x0, y0, x1 - x0, y1 - y0) };
    let choice = zoom_frame(id, &frame, "summary", &modern::zoom_graphic("summary", &objs), out, pkg);
    let (off, ext) = (format!(r#"x="{}" y="{}""#, pt_to_emu(x0), pt_to_emu(y0)), format!(r#"cx="{}" cy="{}""#, pt_to_emu(x1 - x0), pt_to_emu(y1 - y0)));
    let group = format!(r#"<p:grpSp><p:nvGrpSpPr><p:cNvPr id="{id}" name="Summary Zoom"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off {off}/><a:ext {ext}/><a:chOff {off}/><a:chExt {ext}/></a:xfrm></p:grpSpPr>{pics}</p:grpSp>"#);
    format!(r#"<mc:AlternateContent xmlns:mc="{MC}">{choice}<mc:Fallback>{group}</mc:Fallback></mc:AlternateContent>"#)
}

fn element_xml(el: &El, ph: Option<(Option<&str>, u32)>, out: &mut SlideOut, pkg: &mut Package) -> String {
    let mut s = bare_xml(el, ph, out, pkg);
    let tags = pkg.tags(&el.tags, "../", &mut out.rels);
    if !tags.is_empty() {
        if let Some(at) = s.find("<p:nvPr") {
            if s[at..].starts_with("<p:nvPr/>") {
                s.replace_range(at..at + 9, &format!("<p:nvPr>{tags}</p:nvPr>"));
            } else if let Some(end) = s[at..].find("</p:nvPr>") {
                let end = s[at..at + end].find("<p:extLst>").unwrap_or(end);
                s.insert_str(at + end, &tags);
            }
        }
    }
    s
}

fn bare_xml(el: &El, ph: Option<(Option<&str>, u32)>, out: &mut SlideOut, pkg: &mut Package) -> String {
    match el.kind.as_str() {
        "diagram" => diagram_xml(el, out, pkg),
        "media" => media_xml(el, out, pkg),
        "object" => object_xml(el, out, pkg),
        "math" => math_xml(el, out, pkg),
        "zoom" => zoom_xml(el, out, pkg),
        "model3d" => model3d_xml(el, out, pkg),
        "ink" => ink_xml(el, out, pkg),
        "wordart" => wordart_xml(el, out, pkg),
        "image" => picture_xml(el, ph, out, pkg),
        "table" => table_xml(el, out, pkg),
        "chart" => chart_xml(el, out, pkg),
        "line" => line_xml(el, out, pkg),
        "group" => group_xml(el, out, pkg),
        _ => shape_xml(el, ph, out, pkg),
    }
}

fn background_xml(bg: &Fill, rels: &mut Rels, media: &mut Media) -> String {
    format!("<p:bg><p:bgPr>{}<a:effectLst/></p:bgPr></p:bg>", dml::fill_with_rels(bg, rels, media))
}

fn tree_head() -> &'static str {
    r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#
}

fn slide_xml(pres: &Pres, slide: &Slide, layout_index: usize, notes_n: Option<usize>, pkg: &mut Package) -> (String, String) {
    let mut out = SlideOut { pres, rels: Rels::default(), next_id: 1, fields: 0, spids: Vec::new() };
    out.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{}.xml", layout_index + 1), false);
    let mut s = format!(r#"{XML_HEAD}<p:sld {}{}{}><p:cSld{}>"#, ns(), if slide.hidden { r#" show="0""# } else { "" }, if slide.hide_master { r#" showMasterSp="0""# } else { "" }, if slide.name.is_empty() { String::new() } else { format!(r#" name="{}""#, esc(&slide.name)) });
    if let Some(bg) = &slide.background {
        s.push_str(&background_xml(bg, &mut out.rels, &mut pkg.media));
    }
    s.push_str("<p:spTree>");
    s.push_str(tree_head());
    let phs = deck::find(pres, &slide.layout).map_or_else(|| layout_phs(&slide.layout), def_phs);
    let mut used: Vec<bool> = vec![false; phs.len()];
    let mut extra = 0;
    let mut titled = phs.iter().any(|p| p.0 == "title");
    // A summary zoom: its zooms (each starting a section) are one frame, written where the first one is.
    let summary: Vec<&El> = slide.elements.iter().filter(|e| e.kind == "zoom" && e.zoom_summary && zoom_target(e, pkg).is_some_and(|t| t.1 == "section")).collect();
    let summary = if summary.len() > 1 { summary } else { Vec::new() };
    for el in &slide.elements {
        if summary.iter().any(|z| z.id == el.id) {
            if summary[0].id == el.id {
                s.push_str(&summary_xml(&summary, &mut out, pkg));
            }
            continue;
        }
        let ph = el.placeholder.as_deref().and_then(|kind| {
            let i = phs.iter().enumerate().position(|(i, p)| p.0 == kind && !used[i])?;
            used[i] = true;
            Some((phs[i].1, phs[i].2))
        });
        // A title on a layout without one is a title still.
        let ph = ph.or_else(|| (el.placeholder.as_deref() == Some("title") && !std::mem::replace(&mut titled, true)).then_some((Some("title"), 0)));
        // So does any other text the layout has no place for.
        let ph = ph.or_else(|| {
            let kind = match el.placeholder.as_deref()? {
                "body" => Some("body"),
                "subtitle" => Some("subTitle"),
                _ => return None,
            };
            extra += 1;
            Some((kind, 100 + extra))
        });
        s.push_str(&element_xml(el, ph, &mut out, pkg));
    }
    s.push_str("</p:spTree>");
    s.push_str(&pkg.tags(&slide.tags, "../", &mut out.rels));
    s.push_str("</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>");
    s = glue(s, &slide.elements, &out.spids);
    if let Some(t) = &slide.transition {
        let rid = t.sound.as_ref().and_then(|x| pkg.sound(x, &mut out.rels));
        s.push_str(&trans::write(t, rid));
    }
    // Animations and how the clips play.
    let mut all: Vec<&El> = Vec::new();
    for el in &slide.elements {
        el.walk(&mut |e| all.push(e));
    }
    let mut targets = Vec::new();
    let mut clips = Vec::new();
    let spid_of = |out: &SlideOut, id: &str| out.spids.iter().find(|s| s.0 == id).map(|s| (s.1, s.2));
    for e in all {
        let Some((spid, has_text)) = spid_of(&out, &e.id) else { continue };
        for a in &e.anim {
            let sound = a.sound.as_ref().and_then(|x| Some((pkg.sound(x, &mut out.rels)?, x.name.clone())));
            let chart = e.chart.as_ref().map(|c| (c.series.len(), c.categories.len()));
            let on_click = if a.on_click.is_empty() { None } else { spid_of(&out, &a.on_click).map(|s| s.0) };
            targets.push(anim::Target { spid, anim: a, lines: e.text.as_ref().map(crate::builds::lines).unwrap_or_default(), has_text, slide: (pres.width, pres.height), chart, sound, on_click });
        }
        if let (Some(info), "media") = (&e.media, e.kind.as_str()) {
            clips.push(anim::Clip { spid, video: info.kind == "video", info });
        }
    }
    s.push_str(&anim::write(&targets, &clips));
    // Threaded comments: a part of their own, named in the slide's extension list (the older list is written too).
    if !slide.comments.is_empty() {
        let n = pkg.slide_ids.iter().position(|x| *x == slide.id).unwrap_or(pkg.modern.len());
        let name = format!("modernComment_{:X}_{}.xml", 256 + n, &modern::guid(&slide.id)[1..9]);
        let xml = modern::comments_xml(&slide.comments, &slide.id, 256 + n as u32, &mut pkg.modern_authors);
        pkg.modern.push((name.clone(), xml));
        let rid = out.rels.add(modern::REL_COMMENTS, &format!("../comments/{name}"), false);
        let _ = write!(s, r#"<p:extLst><p:ext uri="{}"><p188:commentRelId xmlns:p188="{}" r:id="{rid}"/></p:ext></p:extLst>"#, modern::EXT_COMMENT_REL, modern::NS_P188);
    }
    s.push_str("</p:sld>");
    if let Some(n) = notes_n {
        out.rels.add("notesSlide", &format!("../notesSlides/notesSlide{n}.xml"), false);
    }
    if !slide.comments.is_empty() {
        pkg.comments.push(comments_xml(&slide.comments, &mut pkg.authors));
        out.rels.add("comments", &format!("../comments/comment{}.xml", pkg.comments.len()), false);
    }
    (s, out.rels.xml())
}

/// A slide's comments (positions in eighths of a point) and their authors' entries.
fn comments_xml(list: &[Comment], authors: &mut Vec<(String, String)>) -> String {
    let mut s = format!(r#"{XML_HEAD}<p:cmLst {}>"#, ns());
    let mut n = 0;
    let mut one = |c: &Comment, at: &Comment, parent: Option<(usize, usize)>| {
        n += 1;
        let initials = if c.initials.is_empty() { c.author.chars().filter(|c| !c.is_whitespace()).take(2).collect() } else { c.initials.clone() };
        let a = match authors.iter().position(|a| a.0 == c.author) {
            Some(a) => a,
            None => {
                authors.push((c.author.clone(), initials));
                authors.len() - 1
            }
        };
        let dt = if c.date.len() >= 19 { c.date[..19].to_string() } else { "2000-01-01T00:00:00".into() };
        let _ = write!(s, r#"<p:cm authorId="{a}" dt="{}" idx="{n}"><p:pos x="{}" y="{}"/><p:text>{}</p:text>"#, esc(&dt), (at.x * 8.0).round() as i64, (at.y * 8.0).round() as i64, esc(&c.text));
        if parent.is_some() || c.resolved {
            s.push_str("<p:extLst>");
            if let Some((a, i)) = parent {
                let _ = write!(s, r#"<p:ext uri="{{C676402C-5697-4E1C-873F-D02D1690AC5C}}"><p15:threadingInfo xmlns:p15="http://schemas.microsoft.com/office/powerpoint/2012/main" timeZoneBias="0"><p15:parentCm authorId="{a}" idx="{i}"/></p15:threadingInfo></p:ext>"#);
            }
            if c.resolved {
                let _ = write!(s, r#"<p:ext uri="{OWN_EXT}"><o:resolved xmlns:o="{OWN_EXT}"/></p:ext>"#);
            }
            s.push_str("</p:extLst>");
        }
        s.push_str("</p:cm>");
        (a, n)
    };
    for c in list {
        let first = one(c, c, None);
        for r in &c.replies {
            one(r, c, Some(first));
        }
    }
    s.push_str("</p:cmLst>");
    s
}

// ───────────────────────── theme, master, layouts

pub(crate) fn theme_xml(theme: &Theme) -> String {
    let c = &theme.colors;
    let mut s = format!(r#"{XML_HEAD}<a:theme xmlns:a="{NS_A}" name="{}"><a:themeElements><a:clrScheme name="{}">"#, esc(&theme.name), esc(&theme.name));
    for slot in ThemeColors::SLOTS {
        let _ = write!(s, r#"<a:{slot}><a:srgbClr val="{}"/></a:{slot}>"#, util::ooxml_color(c.slot(slot).unwrap_or("#000000")));
    }
    let f = &theme.fonts;
    let _ = write!(
        s,
        r#"</a:clrScheme><a:fontScheme name="{}"><a:majorFont><a:latin typeface="{}"/><a:ea typeface="{}"/><a:cs typeface=""/><a:font script="Hang" typeface="{}"/></a:majorFont><a:minorFont><a:latin typeface="{}"/><a:ea typeface="{}"/><a:cs typeface=""/><a:font script="Hang" typeface="{}"/></a:minorFont></a:fontScheme>"#,
        esc(&theme.name),
        esc(&f.major_latin),
        esc(&f.major),
        esc(&f.major),
        esc(&f.minor_latin),
        esc(&f.minor),
        esc(&f.minor)
    );
    let grad = |a: &str, b: &str, c: &str| {
        format!(r#"<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr">{a}</a:schemeClr></a:gs><a:gs pos="50000"><a:schemeClr val="phClr">{b}</a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr">{c}</a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>"#)
    };
    let g1 = grad(r#"<a:lumMod val="110000"/><a:satMod val="105000"/><a:tint val="67000"/>"#, r#"<a:lumMod val="105000"/><a:satMod val="103000"/><a:tint val="73000"/>"#, r#"<a:lumMod val="105000"/><a:satMod val="109000"/><a:tint val="81000"/>"#);
    let g2 = grad(r#"<a:satMod val="103000"/><a:lumMod val="102000"/><a:tint val="94000"/>"#, r#"<a:satMod val="110000"/><a:lumMod val="100000"/><a:shade val="100000"/>"#, r#"<a:lumMod val="99000"/><a:satMod val="120000"/><a:shade val="78000"/>"#);
    let ln = |w: u32| format!(r#"<a:ln w="{w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>"#);
    let _ = write!(
        s,
        r#"<a:fmtScheme name="{}"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>{g1}{g2}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="57150" dist="19050" dir="5400000" algn="ctr" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="63000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill>{g2}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"#,
        esc(&theme.name),
        ln(6350),
        ln(12700),
        ln(19050)
    );
    s
}

fn clr_map(dark: bool) -> &'static str {
    if dark {
        r#"<p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>"#
    } else {
        r#"<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>"#
    }
}

fn level_style(n: u32, size: f64, bullet: bool, major: bool) -> String {
    let marl = if bullet { 228600 + 457200 * (n as i64 - 1) } else { 457200 * (n as i64 - 1) };
    let indent = if bullet { -228600 } else { 0 };
    let bu = if bullet { r#"<a:buFont typeface="Arial"/><a:buChar char="•"/>"# } else { "<a:buNone/>" };
    let face = if major { "mj" } else { "mn" };
    format!(
        r#"<a:lvl{n}pPr marL="{marl}" indent="{indent}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="{}"/></a:spcBef>{bu}<a:defRPr sz="{}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+{face}-lt"/><a:ea typeface="+{face}-ea"/><a:cs typeface="+{face}-cs"/></a:defRPr></a:lvl{n}pPr>"#,
        if n == 1 { 1000 } else { 500 },
        (size * 100.0) as i64
    )
}

fn default_levels(size: f64) -> String {
    let mut s = String::new();
    for n in 1..=9 {
        let marl = 457200 * (n as i64 - 1);
        let _ = write!(s, r#"<a:lvl{n}pPr marL="{marl}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="{}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl{n}pPr>"#, (size * 100.0) as i64);
    }
    s
}

/// A placeholder shape on the master or a layout (formatting from the placeholder's El).
fn ph_shape(id: u32, name: &str, ph: (Option<&str>, u32), el: &El, prompt: &str) -> String {
    let mut s = format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr>"#, esc(name), ph_xml(ph.0, ph.1, ""));
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>"#);
    let body = el.text.clone().unwrap_or_default();
    let mut bp = dml::body_pr(&body);
    // Layout placeholders keep the theme's fonts by reference.
    let para = body.paragraphs.first().cloned().unwrap_or_default();
    let run = para.runs.first().cloned().unwrap_or_default();
    let algn = match para.align.as_str() {
        "center" => "ctr",
        "right" => "r",
        _ => "l",
    };
    let bullet = if para.bullet.is_some() { "" } else { "<a:buNone/>" };
    let lvl = format!(
        r#"<a:lstStyle><a:lvl1pPr marL="{}" indent="{}" algn="{algn}">{bullet}<a:defRPr sz="{}"{}>{}</a:defRPr></a:lvl1pPr></a:lstStyle>"#,
        pt_to_emu(para.margin_left),
        pt_to_emu(para.indent),
        (run.size * 100.0).round() as i64,
        if run.bold { r#" b="1""# } else { "" },
        run.color_scheme.as_deref().map(|sc| dml::solid(&run.color, Some(sc), 1.0)).unwrap_or_default()
    );
    if ph.0 == Some("pic") {
        bp = bp.replace("<a:normAutofit/>", "<a:noAutofit/>");
    }
    let _ = write!(s, r#"<p:txBody>{bp}{lvl}<a:p><a:r><a:rPr lang="en-US"/><a:t>{}</a:t></a:r></a:p></p:txBody></p:sp>"#, esc(prompt));
    s
}

fn footer_shapes(pres: &Pres, start_id: u32) -> String {
    let (w, h) = (pres.width, pres.height);
    let theme = &pres.theme;
    let mut s = String::new();
    let items = [("dt", 10, "Date Placeholder", 0.06875, "left", ""), ("ftr", 11, "Footer Placeholder", 0.33125, "center", ""), ("sldNum", 12, "Slide Number Placeholder", 0.70625, "right", "‹#›")];
    for (i, (t, idx, name, fx, align, text)) in items.iter().enumerate() {
        let fw = if *t == "ftr" { 0.3375 } else { 0.225 };
        let mut el = El::new("text", fx * w, 0.9268 * h, fw * w, 0.0532 * h);
        let mut p = layouts::plain_para(theme, "", 12.0, false, align);
        p.runs[0].color_scheme = Some("tx1 tint 75000".into());
        el.text = Some(TextBody { v_align: "middle".into(), paragraphs: vec![p], ..Default::default() });
        let body = ph_shape(start_id + i as u32, &format!("{name} {}", i + 1), (Some(t), *idx), &el, "");
        let body = if *t == "sldNum" {
            body.replace(r#"<a:p><a:r><a:rPr lang="en-US"/><a:t></a:t></a:r></a:p>"#, &format!(r#"<a:p><a:fld id="{{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}}" type="slidenum"><a:rPr lang="en-US"/><a:t>{text}</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>"#))
        } else {
            body.replace(r#"<a:r><a:rPr lang="en-US"/><a:t></a:t></a:r>"#, r#"<a:endParaRPr lang="en-US"/>"#)
        };
        s.push_str(&body);
    }
    s
}

/// The text style of one level, from a paragraph that has it.
fn style_level(p: &Para, theme: &Theme, major: bool, ctx: &mut dml::TextCtx) -> String {
    let n = p.level.min(8) + 1;
    let r = p.runs.first().cloned().unwrap_or_default();
    let algn = match p.align.as_str() {
        "center" => "ctr",
        "right" => "r",
        "justify" => "just",
        "distributed" => "dist",
        _ => "l",
    };
    let face = |name: &str, own: &str, role: &str| if name == own { format!("+{}-{role}", if major { "mj" } else { "mn" }) } else { esc(name) };
    let f = &theme.fonts;
    let (lt, ea) = if major { (&f.major_latin, &f.major) } else { (&f.minor_latin, &f.minor) };
    let ea_name = if r.font_ea.is_empty() { &r.font } else { &r.font_ea };
    let spc = if p.line_exact > 0.0 { format!(r#"<a:spcPts val="{}"/>"#, (p.line_exact * 100.0).round()) } else { format!(r#"<a:spcPct val="{}"/>"#, (p.line_spacing * 100_000.0).round()) };
    // What the letters have besides size, weight, colour and face.
    let mut more = dml::run_props("x", &Run { link: None, field: None, text: String::new(), ..r.clone() }, ctx);
    let part = |from: &str, to: &str| more.find(from).and_then(|i| more[i..].find(to).map(|k| more[i..i + k + to.len()].to_string())).unwrap_or_default();
    let effects = part("<a:effectLst>", "</a:effectLst>");
    let under = part("<a:uFill>", "</a:uFill>");
    let outline = part("<a:ln ", "</a:ln>");
    more.truncate(more.find('>').unwrap_or(0));
    let more: String = [" u=\"", " strike=\"", " baseline=\"", " cap=\"", " spc=\""].iter().filter_map(|k| more.find(k).and_then(|i| more[i + k.len()..].find('"').map(|e| more[i..i + k.len() + e + 1].to_string()))).collect();
    format!(
        r#"<a:lvl{n}pPr marL="{}" indent="{}" algn="{algn}" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc>{spc}</a:lnSpc><a:spcBef><a:spcPts val="{}"/></a:spcBef><a:spcAft><a:spcPts val="{}"/></a:spcAft>{}<a:defRPr sz="{}" b="{}" i="{}" kern="1200"{more}>{outline}{}{effects}{under}<a:latin typeface="{}"/><a:ea typeface="{}"/><a:cs typeface="+{}-cs"/></a:defRPr></a:lvl{n}pPr>"#,
        pt_to_emu(p.margin_left.max(0.0)),
        pt_to_emu(p.indent),
        (p.space_before.max(0.0) * 100.0).round(),
        (p.space_after.max(0.0) * 100.0).round(),
        dml::bullets_and_tabs(p, ctx),
        (r.size.max(1.0) * 100.0).round(),
        r.bold as u8,
        r.italic as u8,
        dml::solid(&r.color, r.color_scheme.as_deref(), 1.0),
        face(&r.font, lt, "lt"),
        face(ea_name, ea, "ea"),
        if major { "mj" } else { "mn" }
    )
}

/// The first paragraph of each level of a placeholder's text.
fn level_paras(t: &TextBody) -> Vec<&Para> {
    let mut out: Vec<&Para> = Vec::new();
    for p in &t.paragraphs {
        if !out.iter().any(|o| o.level == p.level) {
            out.push(p);
        }
    }
    out.sort_by_key(|p| p.level);
    out
}

/// A placeholder of the presentation's own masters and layouts: place, look, level styles and prompt.
fn own_placeholder(el: &El, ph: (Option<&str>, u32), theme: &Theme, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    let mut s = format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr>"#, esc(&el.name), ph_xml(ph.0, ph.1, ""));
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(&dml::geometry(el, "rect"));
    if let Some(f) = &el.fill {
        s.push_str(&dml::fill_with_rels(f, &mut out.rels, &mut pkg.media));
    }
    if el.line.is_some() {
        s.push_str(&dml::line(el.line.as_ref(), None));
    }
    s.push_str(&effects3::write(el));
    s.push_str("</p:spPr>");
    let body = el.text.clone().unwrap_or_default();
    let mut ctx = TextCtx { rels: &mut out.rels, field_n: &mut out.fields, media: Some(&mut pkg.media), slides: &pkg.slide_ids };
    let major = el.placeholder.as_deref() == Some("title");
    let _ = write!(s, "<p:txBody>{}<a:lstStyle>", dml::body_pr(&body));
    for p in level_paras(&body) {
        s.push_str(&style_level(p, theme, major, &mut ctx));
    }
    s.push_str("</a:lstStyle>");
    let fields = body.paragraphs.iter().any(|p| p.runs.iter().any(|r| r.field.is_some()));
    for p in &body.paragraphs {
        let _ = write!(s, r#"<a:p><a:pPr lvl="{}"/>"#, p.level.min(8));
        // The first run has the look of its level; the others say how they differ.
        let first = level_paras(&body).iter().find(|q| q.level == p.level).and_then(|q| q.runs.first().cloned());
        for r in p.runs.iter().filter(|r| !r.text.is_empty() || r.field.is_some()) {
            let alike = first.as_ref().is_some_and(|f| Run { text: String::new(), field: None, link: None, ..f.clone() } == Run { text: String::new(), field: None, link: None, ..r.clone() });
            if fields || !alike {
                let x = dml::run_xml(r, &mut ctx);
                // (Looks that are the level's own are not said again: they follow the master when it changes.)
                s.push_str(&if alike { plain_props(&x) } else { x });
                continue;
            }
            let lang = if util::has_hangul(&r.text) { "ko-KR" } else { "en-US" };
            if el.placeholder.as_deref() == Some("slideNumber") {
                s.push_str(r#"<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld>"#);
            } else {
                let _ = write!(s, r#"<a:r><a:rPr lang="{lang}"/><a:t>{}</a:t></a:r>"#, esc(&r.text));
            }
        }
        s.push_str(r#"<a:endParaRPr lang="en-US"/></a:p>"#);
    }
    if body.paragraphs.is_empty() {
        s.push_str(r#"<a:p><a:endParaRPr lang="en-US"/></a:p>"#);
    }
    s.push_str("</p:txBody></p:sp>");
    s
}

/// A run without the looks it says itself.
fn plain_props(run: &str) -> String {
    let (Some(a), Some(b)) = (run.find("<a:rPr "), run.find("</a:rPr>")) else { return run.to_string() };
    format!(r#"{}<a:rPr lang="en-US"/>{}"#, &run[..a], &run[b + 8..])
}

/// Where a master is in the package: its theme's number, its first layout's number and how many it has.
#[derive(Clone, Copy)]
struct Place {
    theme: usize,
    first_layout: usize,
    layouts: usize,
    /// The number its layouts' ids go on from.
    id: u64,
}

fn master_xml(pres: &Pres, master: Option<&Master>, theme: &Theme, at: Place, pkg: &mut Package) -> (String, String) {
    let mut out = SlideOut { pres, rels: Rels::default(), next_id: 20, fields: 0, spids: Vec::new() };
    for i in 0..at.layouts {
        out.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{}.xml", at.first_layout + i), false);
    }
    out.rels.add("theme", &format!("../theme/theme{}.xml", at.theme), false);
    let mut s = format!(r#"{XML_HEAD}<p:sldMaster {}{}><p:cSld{}>"#, ns(), if at.theme > 1 { r#" preserve="1""# } else { "" }, master.filter(|m| !m.name.is_empty()).map(|m| format!(r#" name="{}""#, esc(&m.name))).unwrap_or_default());
    s.push_str(&background_xml(&theme.background, &mut out.rels, &mut pkg.media));
    s.push_str("<p:spTree>");
    s.push_str(tree_head());
    let els: &[El] = master.map_or(&[], |m| &m.elements);
    let own = |kind: &str| els.iter().find(|e| e.placeholder.as_deref() == Some(kind));
    let title = own("title");
    let body = own("body");
    if title.is_none() && body.is_none() {
        let phs = layouts::placeholders("titleContent", pres.width, pres.height, theme, "en", true);
        s.push_str(&ph_shape(2, "Title Placeholder 1", (Some("title"), 0), &phs[0], "Click to edit the title style"));
        s.push_str(&ph_shape(3, "Text Placeholder 2", (Some("body"), 1), &phs[1], "Click to edit the text styles"));
        if ["date", "footer", "slideNumber"].iter().all(|k| own(k).is_none()) {
            s.push_str(&footer_shapes(pres, 4));
        }
    }
    // The master's placeholders and its own drawing (behind every slide that shows it), in their order.
    let known = [("title", "title", 0), ("body", "body", 1), ("date", "dt", 2), ("footer", "ftr", 3), ("slideNumber", "sldNum", 4)];
    let mut used = [false; 5];
    for el in els {
        let at = el.placeholder.as_deref().and_then(|k| known.iter().position(|p| p.0 == k)).filter(|i| !std::mem::replace(&mut used[*i], true));
        match at {
            Some(i) => s.push_str(&own_placeholder(el, (Some(known[i].1), known[i].2), theme, &mut out, pkg)),
            None => s.push_str(&element_xml(el, None, &mut out, pkg)),
        }
    }
    s.push_str("</p:spTree></p:cSld>");
    s = glue(s, els, &out.spids);
    s.push_str(clr_map(theme.dark));
    s.push_str("<p:sldLayoutIdLst>");
    for i in 0..at.layouts {
        let _ = write!(s, r#"<p:sldLayoutId id="{}" r:id="rId{}"/>"#, at.id + i as u64, i + 1);
    }
    s.push_str("</p:sldLayoutIdLst><p:txStyles><p:titleStyle>");
    let mut ctx = TextCtx { rels: &mut out.rels, field_n: &mut out.fields, media: Some(&mut pkg.media), slides: &pkg.slide_ids };
    match title.and_then(|e| e.text.as_ref()).and_then(|t| t.paragraphs.first()) {
        Some(p) => s.push_str(&style_level(p, theme, true, &mut ctx)),
        None => s.push_str(&level_style(1, 44.0, false, true)),
    }
    s.push_str("</p:titleStyle><p:bodyStyle>");
    let levels = body.and_then(|e| e.text.as_ref()).map(level_paras).unwrap_or_default();
    for n in 1..=9 {
        match levels.iter().find(|p| p.level + 1 == n) {
            Some(p) => s.push_str(&style_level(p, theme, false, &mut ctx)),
            None => s.push_str(&level_style(n, layouts::body_size(n - 1), true, false)),
        }
    }
    s.push_str("</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang=\"en-US\"/></a:defPPr>");
    s.push_str(&default_levels(18.0));
    s.push_str("</p:otherStyle></p:txStyles></p:sldMaster>");
    (s, out.rels.xml())
}

/// One of the presentation's own layouts.
fn own_layout_xml(pres: &Pres, def: &LayoutDef, theme: &Theme, master_no: usize, pkg: &mut Package) -> (String, String) {
    let mut out = SlideOut { pres, rels: Rels::default(), next_id: 1, fields: 0, spids: Vec::new() };
    out.rels.add("slideMaster", &format!("../slideMasters/slideMaster{master_no}.xml"), false);
    let kind = super::LAYOUT_TYPES.iter().find(|t| t.0 == def.base && t.0 == def.id).map(|t| format!(r#" type="{}""#, t.1)).unwrap_or_else(|| r#" userDrawn="1""#.into());
    let mut s = format!(r#"{XML_HEAD}<p:sldLayout {}{kind} preserve="1"{}><p:cSld name="{}">"#, ns(), if def.hide_master { r#" showMasterSp="0""# } else { "" }, esc(&def.name));
    if let Some(bg) = &def.background {
        s.push_str(&background_xml(bg, &mut out.rels, &mut pkg.media));
    }
    s.push_str("<p:spTree>");
    s.push_str(tree_head());
    let mut phs = def_phs(def).into_iter();
    for el in &def.elements {
        match el.placeholder.as_ref().and_then(|_| phs.next()) {
            Some(ph) => s.push_str(&own_placeholder(el, (ph.1, ph.2), theme, &mut out, pkg)),
            None => s.push_str(&element_xml(el, None, &mut out, pkg)),
        }
    }
    s.push_str(r#"</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#);
    s = glue(s, &def.elements, &out.spids);
    (s, out.rels.xml())
}

fn layout_xml(pres: &Pres, layout: &str, ooxml_type: &str) -> String {
    let names = [
        ("title", "Title Slide"),
        ("titleContent", "Title and Content"),
        ("section", "Section Header"),
        ("twoContent", "Two Content"),
        ("comparison", "Comparison"),
        ("titleOnly", "Title Only"),
        ("blank", "Blank"),
        ("contentCaption", "Content with Caption"),
        ("pictureCaption", "Picture with Caption"),
    ];
    let name = names.iter().find(|n| n.0 == layout).map_or("Layout", |n| n.1);
    let mut s = format!(r#"{XML_HEAD}<p:sldLayout {} type="{ooxml_type}" preserve="1"><p:cSld name="{name}"><p:spTree>"#, ns());
    s.push_str(tree_head());
    let els = layouts::placeholders(layout, pres.width, pres.height, &pres.theme, "en", true);
    let phs = layout_phs(layout);
    let mut id = 2;
    for (el, ph) in els.iter().zip(phs.iter()) {
        let prompt = match ph.0 {
            "title" => "Click to edit the title style",
            "subtitle" => "Click to edit the subtitle style",
            "picture" => "Click to add a picture",
            _ => "Click to edit the text styles",
        };
        s.push_str(&ph_shape(id, &el.name, (ph.1, ph.2), el, prompt));
        id += 1;
    }
    s.push_str(&footer_shapes(pres, id));
    s.push_str(r#"</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#);
    s
}

/// The header, date, footer and number of notes pages and handouts, where they are set.
fn page_fields(m: &PageMaster, w: i64, h: i64, first: u32) -> String {
    let mut s = String::new();
    let (bw, bh) = (w * 43 / 100, h / 20);
    let items = [
        ("hdr", "Header Placeholder", 0, 0, "l", m.header.clone(), !m.header.is_empty()),
        ("dt", "Date Placeholder", w - bw, 0, "r", m.date_text.clone(), m.date),
        ("ftr", "Footer Placeholder", 0, h - bh, "l", m.footer.clone(), !m.footer.is_empty()),
        ("sldNum", "Slide Number Placeholder", w - bw, h - bh, "r", "‹#›".to_string(), m.number),
    ];
    for (i, (kind, name, x, y, algn, text, on)) in items.into_iter().enumerate() {
        if !on {
            continue;
        }
        let run = match kind {
            "sldNum" => r#"<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2C}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld>"#.to_string(),
            "dt" if text.is_empty() => r#"<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2D}" type="datetime1"><a:rPr lang="en-US"/><a:t></a:t></a:fld>"#.to_string(),
            _ => format!(r#"<a:r><a:rPr lang="{}"/><a:t>{}</a:t></a:r>"#, if util::has_hangul(&text) { "ko-KR" } else { "en-US" }, esc(&text)),
        };
        let _ = write!(
            s,
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{}" name="{name} {}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="{kind}" sz="quarter" idx="{}"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{bw}" cy="{bh}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="{}"/><a:lstStyle><a:lvl1pPr algn="{algn}"><a:defRPr sz="1200"/></a:lvl1pPr></a:lstStyle><a:p>{run}<a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>"#,
            first + i as u32,
            first + i as u32 - 1,
            10 + i,
            if y == 0 { "t" } else { "b" }
        );
    }
    s
}

fn page_size(m: Option<&PageMaster>) -> (i64, i64) {
    if m.is_some_and(|m| m.landscape) {
        (9_144_000, 6_858_000)
    } else {
        (6_858_000, 9_144_000)
    }
}

/// The notes master, or (`handout`) the handout master.
fn page_master_xml(pres: &Pres, handout: bool, theme_no: usize, pkg: &mut Package) -> (String, String) {
    let m = if handout { &pres.handout_master } else { &pres.notes_master };
    let (w, h) = page_size(pres.notes_master.as_ref());
    let mut out = SlideOut { pres, rels: Rels::default(), next_id: 20, fields: 0, spids: Vec::new() };
    out.rels.add("theme", &format!("../theme/theme{theme_no}.xml"), false);
    let tag = if handout { "handoutMaster" } else { "notesMaster" };
    let mut s = format!(r#"{XML_HEAD}<p:{tag} {}><p:cSld>"#, ns());
    match m.as_ref().and_then(|m| m.background.as_ref()) {
        // (Its colour as it is: notes pages had a theme of their own, which is the slides' here.)
        Some(Fill::Solid { color, alpha, .. }) => s.push_str(&background_xml(&Fill::Solid { color: color.clone(), alpha: *alpha, scheme: None }, &mut out.rels, &mut pkg.media)),
        Some(bg) => s.push_str(&background_xml(bg, &mut out.rels, &mut pkg.media)),
        None => s.push_str(r#"<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>"#),
    }
    let _ = write!(s, "<p:spTree>{}", tree_head());
    if let Some(m) = m {
        s.push_str(&page_fields(m, w, h, 4));
    }
    if !handout {
        let iw = w * 8 / 10;
        let ih = (iw as f64 * pres.height / pres.width) as i64;
        let ih = ih.min(h * 45 / 100);
        let iw = (ih as f64 * pres.width / pres.height) as i64;
        let top = h / 8;
        let _ = write!(
            s,
            r#"<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="{}" y="{top}"/><a:ext cx="{iw}" cy="{ih}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Click to edit the notes</a:t></a:r></a:p></p:txBody></p:sp>"#,
            (w - iw) / 2,
            w / 10,
            top + ih + h / 40,
            w * 8 / 10,
            h - top - ih - h / 40 - h / 12
        );
    }
    if let Some(m) = m {
        for el in &m.elements {
            s.push_str(&element_xml(el, None, &mut out, pkg));
        }
    }
    let _ = write!(s, "</p:spTree></p:cSld>{}", clr_map(false));
    if let Some(m) = m {
        let off = |on: bool, k: &str| if on { String::new() } else { format!(r#" {k}="0""#) };
        let _ = write!(s, "<p:hf{}{}{}{}/>", off(m.number, "sldNum"), off(!m.header.is_empty(), "hdr"), off(!m.footer.is_empty(), "ftr"), off(m.date, "dt"));
    }
    if !handout {
        s.push_str("<p:notesStyle>");
        for n in 0..5 {
            let _ = write!(s, r#"<a:lvl{}pPr marL="{}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl{}pPr>"#, n + 1, n * 457_200, n + 1);
        }
        s.push_str("</p:notesStyle>");
    }
    let _ = write!(s, "</p:{tag}>");
    (s, out.rels.xml())
}

/// A slide's notes page (its relationships start with the notes master and the slide).
fn notes_xml(pres: &Pres, slide: &Slide, slide_n: usize, pkg: &mut Package) -> (String, String) {
    let mut rels = Rels::default();
    rels.add("notesMaster", "../notesMasters/notesMaster1.xml", false);
    rels.add("slide", &format!("../slides/slide{slide_n}.xml"), false);
    let mut paras = String::new();
    match slide.notes_body.as_ref().filter(|b| b.plain() == slide.notes) {
        Some(body) => {
            let mut n = 0;
            let mut ctx = TextCtx { rels: &mut rels, field_n: &mut n, media: Some(&mut pkg.media), slides: &pkg.slide_ids };
            for p in &body.paragraphs {
                paras.push_str(&dml::paragraph(p, &mut ctx));
            }
        }
        None => {
            for line in slide.notes.split('\n') {
                let line = line.trim_end_matches('\r');
                if line.is_empty() {
                    paras.push_str(r#"<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>"#);
                } else {
                    let lang = if util::has_hangul(line) { "ko-KR" } else { "en-US" };
                    let _ = write!(paras, r#"<a:p><a:r><a:rPr lang="{lang}" altLang="en-US" dirty="0"/><a:t>{}</a:t></a:r></a:p>"#, esc(line));
                }
            }
        }
    }
    let (w, h) = page_size(pres.notes_master.as_ref());
    let fields = pres.notes_master.as_ref().map(|m| page_fields(m, w, h, 4)).unwrap_or_default();
    let xml = format!(
        r#"{XML_HEAD}<p:notes {}><p:cSld><p:spTree>{}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp>{fields}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"#,
        ns(),
        tree_head()
    );
    (xml, rels.xml())
}

fn core_xml(meta: &Meta) -> String {
    let mut s = format!(r#"{XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">"#);
    if !meta.title.is_empty() {
        let _ = write!(s, "<dc:title>{}</dc:title>", esc(&meta.title));
    }
    if !meta.subject.is_empty() {
        let _ = write!(s, "<dc:subject>{}</dc:subject>", esc(&meta.subject));
    }
    if !meta.author.is_empty() {
        let _ = write!(s, "<dc:creator>{}</dc:creator><cp:lastModifiedBy>{}</cp:lastModifiedBy>", esc(&meta.author), esc(&meta.author));
    }
    if !meta.keywords.is_empty() {
        let _ = write!(s, "<cp:keywords>{}</cp:keywords>", esc(&meta.keywords));
    }
    for (tag, v) in [("dc:description", &meta.comments), ("cp:category", &meta.category), ("cp:contentStatus", &meta.status)] {
        if !v.is_empty() {
            let _ = write!(s, "<{tag}>{}</{tag}>", esc(v));
        }
    }
    for (tag, v) in [("created", &meta.created), ("modified", &meta.modified)] {
        if is_w3c_date(v) {
            let _ = write!(s, r#"<dcterms:{tag} xsi:type="dcterms:W3CDTF">{}</dcterms:{tag}>"#, esc(v));
        }
    }
    s.push_str("</cp:coreProperties>");
    s
}

fn is_w3c_date(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() >= 10 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-' && b[7] == b'-'
}

/// The author's own properties, and that the presentation is finished.
fn custom_xml(pres: &Pres) -> Option<String> {
    let mut s = format!(r#"{XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">"#);
    let mut pid = 1;
    let mut add = |name: &str, value: String| {
        pid += 1;
        let _ = write!(s, r#"<property fmtid="{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}" pid="{pid}" name="{}">{value}</property>"#, esc(name));
    };
    if pres.finished {
        add("_MarkAsFinal", "<vt:bool>true</vt:bool>".into());
    }
    for p in pres.meta.custom.iter().filter(|p| !p.name.is_empty()) {
        let v = p.value.trim();
        let value = match p.kind.as_str() {
            "number" if v.parse::<f64>().is_ok() => format!("<vt:r8>{v}</vt:r8>"),
            "yes" => format!("<vt:bool>{}</vt:bool>", matches!(v, "true" | "1" | "yes")),
            "date" if is_w3c_date(v) => format!("<vt:filetime>{}</vt:filetime>", if v.len() == 10 { format!("{v}T00:00:00Z") } else { esc(v) }),
            _ => format!("<vt:lpwstr>{}</vt:lpwstr>", esc(v)),
        };
        add(&p.name, value);
    }
    s.push_str("</Properties>");
    (pid > 1).then_some(s)
}

fn app_xml(pres: &Pres) -> String {
    let notes = pres.slides.iter().filter(|s| !s.notes.trim().is_empty()).count();
    let hidden = pres.slides.iter().filter(|s| s.hidden).count();
    let ratio = pres.width / pres.height;
    let format = if (ratio - 16.0 / 9.0).abs() < 0.02 {
        "Widescreen"
    } else if (ratio - 4.0 / 3.0).abs() < 0.02 {
        "On-screen Show (4:3)"
    } else if (ratio - 1.6).abs() < 0.02 {
        "On-screen Show (16:10)"
    } else {
        "Custom"
    };
    format!(
        r#"{XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><TotalTime>0</TotalTime><Words>0</Words><Application>MyOmniDocs</Application><PresentationFormat>{format}</PresentationFormat><Paragraphs>0</Paragraphs><Slides>{}</Slides><Notes>{notes}</Notes><HiddenSlides>{hidden}</HiddenSlides><MMClips>0</MMClips><ScaleCrop>false</ScaleCrop>{}{}<LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0000</AppVersion></Properties>"#,
        pres.slides.len(),
        if pres.meta.manager.is_empty() { String::new() } else { format!("<Manager>{}</Manager>", esc(&pres.meta.manager)) },
        if pres.meta.company.is_empty() { String::new() } else { format!("<Company>{}</Company>", esc(&pres.meta.company)) }
    )
}

fn presentation_xml(pres: &Pres, masters: &[Place], slide_rel_start: usize, notes_rel: usize, handout_rel: usize, tags: &str, fonts: &str) -> String {
    let embed = if fonts.is_empty() { "" } else { r#" embedTrueTypeFonts="1""# };
    let mut s = format!(r#"{XML_HEAD}<p:presentation {} saveSubsetFonts="1"{embed}><p:sldMasterIdLst>"#, ns());
    for (i, m) in masters.iter().enumerate() {
        let _ = write!(s, r#"<p:sldMasterId id="{}" r:id="rId{}"/>"#, m.id - 1, i + 1);
    }
    s.push_str("</p:sldMasterIdLst>");
    if notes_rel > 0 {
        let _ = write!(s, r#"<p:notesMasterIdLst><p:notesMasterId r:id="rId{notes_rel}"/></p:notesMasterIdLst>"#);
    }
    if handout_rel > 0 {
        let _ = write!(s, r#"<p:handoutMasterIdLst><p:handoutMasterId r:id="rId{handout_rel}"/></p:handoutMasterIdLst>"#);
    }
    if !pres.slides.is_empty() {
        s.push_str("<p:sldIdLst>");
        for i in 0..pres.slides.len() {
            let _ = write!(s, r#"<p:sldId id="{}" r:id="rId{}"/>"#, 256 + i, slide_rel_start + i);
        }
        s.push_str("</p:sldIdLst>");
    }
    let _ = write!(s, r#"<p:sldSz cx="{}" cy="{}"/><p:notesSz cx="{}" cy="{}"/>"#, pt_to_emu(pres.width.max(72.0)), pt_to_emu(pres.height.max(72.0)), page_size(pres.notes_master.as_ref()).0, page_size(pres.notes_master.as_ref()).1);
    s.push_str(fonts);
    if !pres.custom_shows.is_empty() {
        s.push_str("<p:custShowLst>");
        for (i, c) in pres.custom_shows.iter().enumerate() {
            let _ = write!(s, r#"<p:custShow name="{}" id="{i}"><p:sldLst>"#, esc(&c.name));
            for n in c.slides.iter().filter_map(|id| pres.slides.iter().position(|s| s.id == *id)) {
                let _ = write!(s, r#"<p:sld r:id="rId{}"/>"#, slide_rel_start + n);
            }
            s.push_str("</p:sldLst></p:custShow>");
        }
        s.push_str("</p:custShowLst>");
    }
    s.push_str(tags);
    s.push_str(r#"<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>"#);
    s.push_str(&default_levels(18.0));
    s.push_str("</p:defaultTextStyle>");
    // Sections.
    let mut secs: Vec<&Section> = pres.sections.iter().filter(|x| x.start < pres.slides.len()).collect();
    secs.sort_by_key(|x| x.start);
    secs.dedup_by_key(|x| x.start);
    if !secs.is_empty() {
        let _ = write!(s, r#"<p:extLst><p:ext uri="{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}"><p14:sectionLst xmlns:p14="{NS_P14}">"#);
        for (name, start, end, guid) in section_list(pres) {
            let _ = write!(s, r#"<p14:section name="{}" id="{guid}"><p14:sldIdLst>"#, esc(&name));
            for i in start..end {
                let _ = write!(s, r#"<p14:sldId id="{}"/>"#, 256 + i);
            }
            s.push_str("</p14:sldIdLst></p14:section>");
        }
        s.push_str("</p14:sectionLst></p:ext></p:extLst>");
    }
    s.push_str("</p:presentation>");
    s
}

/// How the show runs.
fn pres_props_xml(pres: &Pres) -> String {
    let mut s = format!(r#"{XML_HEAD}<p:presentationPr {}>"#, ns());
    if let Some(per) = pres.handout_master.as_ref().map(|m| m.per).filter(|n| matches!(n, 1 | 2 | 3 | 4 | 6 | 9)) {
        let _ = write!(s, r#"<p:prnPr prnWhat="handouts{per}"/>"#);
    }
    if let Some(show) = &pres.show {
        let flag = |on: bool, k: &str, v: u8| if on { format!(r#" {k}="{v}""#) } else { String::new() };
        let _ = write!(s, "<p:showPr{}{}{}{}>", flag(show.looping, "loop", 1), flag(show.no_narration, "showNarration", 0), flag(show.no_animation, "showAnimation", 0), flag(!show.use_timings, "useTimings", 0));
        s.push_str(match show.kind.as_str() {
            "window" => "<p:browse/>",
            "kiosk" => "<p:kiosk/>",
            _ => "<p:present/>",
        });
        match pres.custom_shows.iter().position(|c| !show.custom.is_empty() && c.name == show.custom) {
            Some(i) => {
                let _ = write!(s, r#"<p:custShow id="{i}"/>"#);
            }
            None if show.from > 0 => {
                let _ = write!(s, r#"<p:sldRg st="{}" end="{}"/>"#, show.from, show.to.max(show.from));
            }
            None => s.push_str("<p:sldAll/>"),
        }
        if !util::norm_color(&show.pen_color).is_empty() {
            let _ = write!(s, "<p:penClr>{}</p:penClr>", dml::color(&show.pen_color, None, 1.0));
        }
        let laser = !util::norm_color(&show.laser_color).is_empty();
        if laser || !show.media_controls {
            s.push_str("<p:extLst>");
            if laser {
                let _ = write!(s, r#"<p:ext uri="{{EC167BDD-8182-4AB7-AECC-EB403E3ABB37}}"><p14:laserClr xmlns:p14="{NS_P14}">{}</p14:laserClr></p:ext>"#, dml::color(&show.laser_color, None, 1.0));
            }
            if !show.media_controls {
                let _ = write!(s, r#"<p:ext uri="{{2FDB2607-1784-4EEB-B798-7EB5836EED8A}}"><p14:showMediaCtrls xmlns:p14="{NS_P14}" val="0"/></p:ext>"#);
            }
            s.push_str("</p:extLst>");
        }
        s.push_str("</p:showPr>");
    }
    s.push_str("</p:presentationPr>");
    s
}

/// The editor's view: the drawing guides (in eighths of a point).
fn view_props_xml(pres: &Pres) -> String {
    let mut guides = String::new();
    if !pres.guides.is_empty() {
        guides.push_str(r#"<p:slideViewPr><p:cSldViewPr><p:cViewPr varScale="1"><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:guideLst>"#);
        for g in &pres.guides {
            let _ = write!(guides, r#"<p:guide{} pos="{}"/>"#, if g.dir == "h" { r#" orient="horz""# } else { "" }, (g.pos * 8.0).round() as i64);
        }
        guides.push_str("</p:guideLst></p:cSldViewPr></p:slideViewPr>");
    }
    format!(r#"{XML_HEAD}<p:viewPr {}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr>{guides}<p:gridSpacing cx="76200" cy="76200"/></p:viewPr>"#, ns())
}

/// Elements written for the drawing part of a spreadsheet (xdr: names), with what they need beside them.
#[derive(Default)]
pub struct Drawing {
    /// One piece a shape, in order (empty: nothing to write).
    pub xml: Vec<String>,
    /// The drawing part's relationships: id, type (a name or a whole URI), target, external.
    pub rels: Vec<(String, String, String, bool)>,
    /// Pictures: part name under xl/media, bytes.
    pub media: Vec<(String, Vec<u8>)>,
    /// Chart parts, named xl/charts/chart{prefix}{n}.xml.
    pub charts: Vec<String>,
    /// Diagram parts, named xl/diagrams/{data|layout|quickStyle|colors|drawing}{prefix}{n}.xml.
    pub diagrams: Vec<diagram::Parts>,
    /// The last shape id used.
    pub last_id: u32,
}

/// Writes elements as spreadsheet drawing shapes. `prefix` tells the names of the parts of one sheet
/// from another's; shape ids go on from `last_id`.
pub fn write_drawing(els: &[El], theme: &Theme, prefix: &str, last_id: u32) -> Drawing {
    let pres = Pres { theme: theme.clone(), ..Default::default() };
    let mut pkg = Package {
        media: Media::named(prefix),
        charts: vec![],
        books: None,
        newer: vec![],
        table_styles: BTreeMap::new(),
        diagrams: vec![],
        clips: vec![],
        comments: vec![],
        authors: vec![],
        slide_ids: vec![],
        objects: vec![],
        tags: vec![],
        pictures: Default::default(),
        modern: vec![],
        modern_authors: vec![],
        sections: vec![],
    };
    let mut out = SlideOut { pres: &pres, rels: Rels::named("S"), next_id: last_id, fields: 0, spids: Vec::new() };
    let pieces: Vec<String> = els.iter().map(|el| element_xml(el, None, &mut out, &mut pkg)).collect();
    let xml = pieces
        .into_iter()
        .map(|p| {
            glue(p, els, &out.spids)
                .replace("<p:nvPr/>", "")
                .replace("<p:sp>", r#"<xdr:sp macro="" textlink="">"#)
                .replace("<p:pic>", r#"<xdr:pic macro="">"#)
                .replace("<p:cxnSp>", r#"<xdr:cxnSp macro="">"#)
                .replace("<p:graphicFrame>", r#"<xdr:graphicFrame macro="">"#)
                .replace("<p:", "<xdr:")
                .replace("</p:", "</xdr:")
        })
        .collect();
    let name = |t: &str| ["diagrams/data", "diagrams/layout", "diagrams/quickStyle", "diagrams/colors", "diagrams/drawing", "charts/chart"].iter().find_map(|k| t.strip_prefix(&format!("../{k}")).map(|n| format!("../{k}{prefix}{n}"))).unwrap_or_else(|| t.to_string());
    let rels = out.rels.items.iter().map(|(id, kind, target, ext)| (id.clone(), kind.clone(), if *ext { target.clone() } else { name(target) }, *ext)).collect();
    Drawing {
        xml,
        rels,
        media: pkg.media.files.into_iter().map(|(n, b)| (n.rsplit('/').next().unwrap_or("").to_string(), b)).collect(),
        charts: pkg.charts,
        diagrams: pkg.diagrams,
        last_id: out.next_id,
    }
}

/// Links to custom shows by number, as the file has them.
fn number_shows(pres: &Pres) -> Pres {
    let mut p = pres.clone();
    let names: Vec<String> = pres.custom_shows.iter().map(|c| format!("#show={}", c.name)).collect();
    let fix = |v: &mut Option<String>| {
        if v.as_deref().is_some_and(|l| l.starts_with("#show=")) {
            *v = names.iter().position(|n| Some(n) == v.as_ref()).map(|i| format!("#show={i}"));
        }
    };
    for e in p.slides.iter_mut().flat_map(|s| &mut s.elements) {
        e.walk_mut(&mut |e| {
            fix(&mut e.link);
            fix(&mut e.hover);
            for r in e.text.iter_mut().flat_map(|t| &mut t.paragraphs).flat_map(|p| &mut p.runs) {
                fix(&mut r.link);
            }
        });
    }
    p
}

pub fn write(pres: &Pres, variant: Variant) -> Result<Vec<u8>> {
    write_with(pres, variant, &Default::default())
}

/// Sections as presentation.xml lists them: (name, first slide, slide after the last, GUID); slides before the
/// first section belong to an unnamed one.
fn section_list(pres: &Pres) -> Vec<(String, usize, usize, String)> {
    let mut secs: Vec<&Section> = pres.sections.iter().filter(|x| x.start < pres.slides.len()).collect();
    secs.sort_by_key(|x| x.start);
    secs.dedup_by_key(|x| x.start);
    if secs.is_empty() {
        return Vec::new();
    }
    let mut list: Vec<(String, usize)> = secs.iter().map(|x| (x.name.clone(), x.start)).collect();
    if list[0].1 > 0 {
        list.insert(0, (String::new(), 0));
    }
    (0..list.len()).map(|k| (list[k].0.clone(), list[k].1, list.get(k + 1).map_or(pres.slides.len(), |n| n.1), format!("{{5EC71000-0000-4000-8000-{:012X}}}", k + 1))).collect()
}

/// The same with pictures the page made (element id → PNG data URL): what zooms show.
pub fn write_with(pres: &Pres, variant: Variant, pictures: &std::collections::HashMap<String, String>) -> Result<Vec<u8>> {
    let own = number_shows(pres);
    let pres = &own;
    let mut pkg = Package {
        media: Media::default(),
        charts: Vec::new(),
        books: Some(Vec::new()),
        newer: Vec::new(),
        table_styles: BTreeMap::new(),
        diagrams: Vec::new(),
        clips: Vec::new(),
        comments: Vec::new(),
        authors: Vec::new(),
        slide_ids: pres.slides.iter().map(|s| s.id.clone()).collect(),
        objects: Vec::new(),
        tags: Vec::new(),
        pictures: pictures.clone(),
        modern: Vec::new(),
        modern_authors: Vec::new(),
        sections: section_list(pres).into_iter().map(|(_, a, b, g)| (g, a, b)).collect(),
    };
    let mut zip = ZipOut::new();
    let n = pres.slides.len();
    let has_notes = pres.notes_master.is_some() || pres.slides.iter().any(|s| !s.notes.trim().is_empty());

    // The masters with their layouts: the first one, then the further ones.
    let mut masters: Vec<(Option<&Master>, &Theme)> = vec![(pres.master.as_ref(), &pres.theme)];
    let mut groups: Vec<Vec<&LayoutDef>> = vec![pres.layouts.iter().filter(|l| deck::master(pres, &l.master).is_none()).collect()];
    for m in &pres.masters {
        let own: Vec<&LayoutDef> = pres.layouts.iter().filter(|l| l.master == m.id).collect();
        if !own.is_empty() {
            masters.push((Some(m), m.theme.as_ref().unwrap_or(&pres.theme)));
            groups.push(own);
        }
    }
    let order: Vec<&str> = if pres.layouts.is_empty() { super::LAYOUT_TYPES.iter().map(|l| l.0).collect() } else { groups.iter().flatten().map(|l| l.id.as_str()).collect() };
    let mut places: Vec<Place> = Vec::new();
    let mut id = 2_147_483_649u64;
    let mut first_layout = 1;
    for (i, g) in groups.iter().enumerate() {
        let layouts = if pres.layouts.is_empty() { 9 } else { g.len() };
        // (Themes 1… belong to the masters; the notes' and handouts' come after.)
        places.push(Place { theme: i + 1, first_layout, layouts, id });
        id += layouts as u64 + 1;
        first_layout += layouts;
    }
    let layout_n = first_layout - 1;

    // Slides.
    let mut slides_xml = Vec::new();
    let mut notes_parts = Vec::new();
    for (i, slide) in pres.slides.iter().enumerate() {
        let li = order.iter().position(|l| *l == slide.layout).or_else(|| order.iter().position(|l| *l == deck::base_of(pres, &slide.layout))).unwrap_or(1.min(order.len().saturating_sub(1)));
        let notes_n = if slide.notes.trim().is_empty() {
            None
        } else {
            notes_parts.push(notes_xml(pres, slide, i + 1, &mut pkg));
            Some(notes_parts.len())
        };
        slides_xml.push(slide_xml(pres, slide, li, notes_n, &mut pkg));
    }

    // Masters and layouts.
    let masters_xml: Vec<(String, String)> = masters.iter().zip(&places).map(|((m, theme), at)| master_xml(pres, *m, theme, *at, &mut pkg)).collect();
    let mut layouts_xml: Vec<(String, String)> = Vec::new();
    if pres.layouts.is_empty() {
        for (layout, t) in &super::LAYOUT_TYPES {
            let mut r = Rels::default();
            r.add("slideMaster", "../slideMasters/slideMaster1.xml", false);
            layouts_xml.push((layout_xml(pres, layout, t), r.xml()));
        }
    } else {
        for (i, g) in groups.iter().enumerate() {
            for def in g {
                layouts_xml.push(own_layout_xml(pres, def, masters[i].1, i + 1, &mut pkg));
            }
        }
    }
    let notes_theme = masters.len() + 1;
    let handout_theme = notes_theme + usize::from(has_notes);
    let notes_master = has_notes.then(|| page_master_xml(pres, false, notes_theme, &mut pkg));
    let handout_master = pres.handout_master.is_some().then(|| page_master_xml(pres, true, handout_theme, &mut pkg));

    // presentation.xml.rels: masters, slides, notes and handout masters, props, theme, table styles.
    let mut pres_rels = Rels::default();
    for i in 0..masters.len() {
        pres_rels.add("slideMaster", &format!("slideMasters/slideMaster{}.xml", i + 1), false);
    }
    let slide_rel_start = masters.len() + 1;
    for i in 0..n {
        pres_rels.add("slide", &format!("slides/slide{}.xml", i + 1), false);
    }
    let mut notes_rel = 0;
    if has_notes {
        pres_rels.add("notesMaster", "notesMasters/notesMaster1.xml", false);
        notes_rel = pres_rels.items.len();
    }
    let mut handout_rel = 0;
    if handout_master.is_some() {
        pres_rels.add("handoutMaster", "handoutMasters/handoutMaster1.xml", false);
        handout_rel = pres_rels.items.len();
    }
    pres_rels.add("presProps", "presProps.xml", false);
    pres_rels.add("viewProps", "viewProps.xml", false);
    pres_rels.add("theme", "theme/theme1.xml", false);
    pres_rels.add("tableStyles", "tableStyles.xml", false);
    if !pkg.authors.is_empty() {
        pres_rels.add("commentAuthors", "commentAuthors.xml", false);
    }
    if !pkg.modern_authors.is_empty() {
        pres_rels.add(modern::REL_AUTHORS, "authors.xml", false);
    }
    let tags = pkg.tags(&pres.tags, "", &mut pres_rels);
    let (fonts_xml, font_files) = embedded_fonts(pres, &mut pres_rels);

    // Content types.
    let main = match variant {
        Variant::Pptx => "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
        Variant::Potx => "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml",
        Variant::Ppsx => "application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml",
        Variant::Potm => "application/vnd.ms-powerpoint.template.macroEnabled.main+xml",
        Variant::Ppsm => "application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml",
    };
    let mut ct = format!(r#"{XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>"#);
    let mut exts: Vec<&str> = pkg.media.files.iter().chain(pkg.clips.iter()).map(|(name, _)| name.rsplit('.').next().unwrap_or("bin")).collect();
    exts.sort_unstable();
    exts.dedup();
    for ext in exts {
        let mime = match ext {
            "png" => "image/png",
            "jpeg" | "jpg" => "image/jpeg",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "tiff" => "image/tiff",
            "wmf" => "image/x-wmf",
            "emf" => "image/x-emf",
            "pct" => "image/x-pict",
            "glb" => am3d::CT_GLB,
            "mp4" => "video/mp4",
            "webm" => "video/webm",
            "ogv" => "video/ogg",
            "mov" => "video/quicktime",
            "avi" => "video/x-msvideo",
            "wmv" => "video/x-ms-wmv",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "ogg" => "audio/ogg",
            "m4a" => "audio/mp4",
            "weba" => "audio/webm",
            "flac" => "audio/flac",
            "wma" => "audio/x-ms-wma",
            _ => "application/octet-stream",
        };
        let _ = write!(ct, r#"<Default Extension="{ext}" ContentType="{mime}"/>"#);
    }
    let over = |ct: &mut String, part: &str, t: &str| {
        let _ = write!(ct, r#"<Override PartName="/{part}" ContentType="{t}"/>"#);
    };
    let pml = "application/vnd.openxmlformats-officedocument.presentationml";
    over(&mut ct, "ppt/presentation.xml", main);
    for i in 1..=masters.len() {
        over(&mut ct, &format!("ppt/slideMasters/slideMaster{i}.xml"), &format!("{pml}.slideMaster+xml"));
    }
    for i in 0..layout_n {
        over(&mut ct, &format!("ppt/slideLayouts/slideLayout{}.xml", i + 1), &format!("{pml}.slideLayout+xml"));
    }
    for i in 0..n {
        over(&mut ct, &format!("ppt/slides/slide{}.xml", i + 1), &format!("{pml}.slide+xml"));
    }
    for i in 0..notes_parts.len() {
        over(&mut ct, &format!("ppt/notesSlides/notesSlide{}.xml", i + 1), &format!("{pml}.notesSlide+xml"));
    }
    if has_notes {
        over(&mut ct, "ppt/notesMasters/notesMaster1.xml", &format!("{pml}.notesMaster+xml"));
    }
    if handout_master.is_some() {
        over(&mut ct, "ppt/handoutMasters/handoutMaster1.xml", &format!("{pml}.handoutMaster+xml"));
    }
    let theme_n = handout_theme - usize::from(handout_master.is_none());
    for i in 1..=theme_n {
        over(&mut ct, &format!("ppt/theme/theme{i}.xml"), "application/vnd.openxmlformats-officedocument.theme+xml");
    }
    for (name, _, mime) in &pkg.objects {
        over(&mut ct, name, mime);
    }
    let custom = custom_xml(pres);
    if custom.is_some() {
        over(&mut ct, "docProps/custom.xml", "application/vnd.openxmlformats-officedocument.custom-properties+xml");
    }
    over(&mut ct, "ppt/presProps.xml", &format!("{pml}.presProps+xml"));
    over(&mut ct, "ppt/viewProps.xml", &format!("{pml}.viewProps+xml"));
    over(&mut ct, "ppt/tableStyles.xml", &format!("{pml}.tableStyles+xml"));
    for i in 0..pkg.tags.len() {
        over(&mut ct, &format!("ppt/tags/tag{}.xml", i + 1), &format!("{pml}.tags+xml"));
    }
    for i in 0..pkg.charts.len() {
        over(&mut ct, &format!("ppt/charts/chart{}.xml", i + 1), "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
    }
    for i in 0..pkg.newer.len() {
        over(&mut ct, &format!("ppt/charts/chartEx{}.xml", i + 1), chart::CT_CX);
    }
    let dml_ct = "application/vnd.openxmlformats-officedocument.drawingml";
    for i in 1..=pkg.diagrams.len() {
        over(&mut ct, &format!("ppt/diagrams/data{i}.xml"), &format!("{dml_ct}.diagramData+xml"));
        over(&mut ct, &format!("ppt/diagrams/layout{i}.xml"), &format!("{dml_ct}.diagramLayout+xml"));
        over(&mut ct, &format!("ppt/diagrams/quickStyle{i}.xml"), &format!("{dml_ct}.diagramStyle+xml"));
        over(&mut ct, &format!("ppt/diagrams/colors{i}.xml"), &format!("{dml_ct}.diagramColors+xml"));
        over(&mut ct, &format!("ppt/diagrams/drawing{i}.xml"), "application/vnd.ms-office.drawingml.diagramDrawing+xml");
    }
    for i in 1..=pkg.comments.len() {
        over(&mut ct, &format!("ppt/comments/comment{i}.xml"), &format!("{pml}.comments+xml"));
    }
    if !pkg.authors.is_empty() {
        over(&mut ct, "ppt/commentAuthors.xml", &format!("{pml}.commentAuthors+xml"));
    }
    for (name, _) in &pkg.modern {
        over(&mut ct, &format!("ppt/comments/{name}"), modern::CT_COMMENTS);
    }
    if !font_files.is_empty() {
        ct = ct.replacen(r#"<Default Extension="xml""#, r#"<Default Extension="fntdata" ContentType="application/x-fontdata"/><Default Extension="xml""#, 1);
    }
    if !pkg.modern_authors.is_empty() {
        over(&mut ct, "ppt/authors.xml", modern::CT_AUTHORS);
    }
    over(&mut ct, "docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml");
    over(&mut ct, "docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml");
    ct.push_str("</Types>");

    zip.text("[Content_Types].xml", &ct)?;
    zip.text(
        "_rels/.rels",
        &format!(
            r#"{XML_HEAD}<Relationships xmlns="{}"><Relationship Id="rId1" Type="{}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="{}/extended-properties" Target="docProps/app.xml"/>{}</Relationships>"#,
            super::PKG_REL,
            super::REL,
            super::REL,
            if custom.is_some() { format!(r#"<Relationship Id="rId4" Type="{}/custom-properties" Target="docProps/custom.xml"/>"#, super::REL) } else { String::new() }
        ),
    )?;
    zip.text("docProps/core.xml", &core_xml(&pres.meta))?;
    zip.text("docProps/app.xml", &app_xml(pres))?;
    if let Some(c) = &custom {
        zip.text("docProps/custom.xml", c)?;
    }
    zip.text("ppt/presentation.xml", &presentation_xml(pres, &places, slide_rel_start, notes_rel, handout_rel, &tags, &fonts_xml))?;
    zip.text("ppt/_rels/presentation.xml.rels", &pres_rels.xml())?;
    zip.text("ppt/presProps.xml", &pres_props_xml(pres))?;
    zip.text("ppt/viewProps.xml", &view_props_xml(pres))?;
    let mut ts = format!(r#"{XML_HEAD}<a:tblStyleLst xmlns:a="{NS_A}" def="{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}">"#);
    for def in pkg.table_styles.values() {
        ts.push_str(def);
    }
    ts.push_str("</a:tblStyleLst>");
    zip.text("ppt/tableStyles.xml", &ts)?;
    for (i, ((_, theme), (xml, rels))) in masters.iter().zip(&masters_xml).enumerate() {
        zip.text(&format!("ppt/theme/theme{}.xml", i + 1), &theme_xml(theme))?;
        zip.text(&format!("ppt/slideMasters/slideMaster{}.xml", i + 1), xml)?;
        zip.text(&format!("ppt/slideMasters/_rels/slideMaster{}.xml.rels", i + 1), rels)?;
    }
    for (i, (xml, rels)) in layouts_xml.iter().enumerate() {
        zip.text(&format!("ppt/slideLayouts/slideLayout{}.xml", i + 1), xml)?;
        zip.text(&format!("ppt/slideLayouts/_rels/slideLayout{}.xml.rels", i + 1), rels)?;
    }
    for (i, (xml, rels)) in slides_xml.iter().enumerate() {
        zip.text(&format!("ppt/slides/slide{}.xml", i + 1), xml)?;
        zip.text(&format!("ppt/slides/_rels/slide{}.xml.rels", i + 1), rels)?;
    }
    let mut light = pres.theme.clone();
    light.dark = false;
    for (m, kind, theme_no) in [(&notes_master, "notes", notes_theme), (&handout_master, "handout", handout_theme)] {
        if let Some((xml, rels)) = m {
            zip.text(&format!("ppt/{kind}Masters/{kind}Master1.xml"), xml)?;
            zip.text(&format!("ppt/{kind}Masters/_rels/{kind}Master1.xml.rels"), rels)?;
            zip.text(&format!("ppt/theme/theme{theme_no}.xml"), &theme_xml(&light))?;
        }
    }
    for (i, (xml, rels)) in notes_parts.iter().enumerate() {
        zip.text(&format!("ppt/notesSlides/notesSlide{}.xml", i + 1), xml)?;
        zip.text(&format!("ppt/notesSlides/_rels/notesSlide{}.xml.rels", i + 1), rels)?;
    }
    for (name, bytes, _) in &pkg.objects {
        zip.add(name, bytes, true)?;
    }
    let books = pkg.books.as_deref().unwrap_or_default();
    let classic = pkg.charts.iter().enumerate().map(|(i, c)| (format!("chart{}.xml", i + 1), c, books.get(i)));
    let newer = pkg.newer.iter().enumerate().map(|(i, c)| (format!("chartEx{}.xml", i + 1), &c.0, Some(&c.1)));
    for (name, xml, book) in classic.chain(newer) {
        zip.text(&format!("ppt/charts/{name}"), xml)?;
        if let Some(b) = book {
            let mut rels = Rels::default();
            rels.add("package", &b.replacen("ppt/", "../", 1), false);
            zip.text(&format!("ppt/charts/_rels/{name}.rels"), &rels.xml())?;
        }
    }
    for (i, d) in pkg.diagrams.iter().enumerate() {
        let n = i + 1;
        zip.text(&format!("ppt/diagrams/data{n}.xml"), &d.data)?;
        zip.text(&format!("ppt/diagrams/layout{n}.xml"), &d.layout)?;
        zip.text(&format!("ppt/diagrams/quickStyle{n}.xml"), &d.style)?;
        zip.text(&format!("ppt/diagrams/colors{n}.xml"), &d.colors)?;
        zip.text(&format!("ppt/diagrams/drawing{n}.xml"), &d.drawing)?;
        if let Some(rels) = &d.rels {
            zip.text(&format!("ppt/diagrams/_rels/drawing{n}.xml.rels"), rels)?;
        }
    }
    for (i, t) in pkg.tags.iter().enumerate() {
        zip.text(&format!("ppt/tags/tag{}.xml", i + 1), t)?;
    }
    for (i, c) in pkg.comments.iter().enumerate() {
        zip.text(&format!("ppt/comments/comment{}.xml", i + 1), c)?;
    }
    if !pkg.authors.is_empty() {
        let mut a = format!(r#"{XML_HEAD}<p:cmAuthorLst {}>"#, ns());
        for (i, (name, initials)) in pkg.authors.iter().enumerate() {
            let last = pkg.comments.len();
            let _ = write!(a, r#"<p:cmAuthor id="{i}" name="{}" initials="{}" lastIdx="{last}" clrIdx="{}"/>"#, esc(name), esc(initials), i % 8);
        }
        a.push_str("</p:cmAuthorLst>");
        zip.text("ppt/commentAuthors.xml", &a)?;
    }
    for (name, xml) in &pkg.modern {
        zip.text(&format!("ppt/comments/{name}"), xml)?;
    }
    if !pkg.modern_authors.is_empty() {
        zip.text("ppt/authors.xml", &modern::authors_xml(&pkg.modern_authors))?;
    }
    for (name, bytes) in pkg.media.files.iter().chain(pkg.clips.iter()) {
        zip.add(name, bytes, true)?;
    }
    for (i, bytes) in font_files.iter().enumerate() {
        zip.add(&format!("ppt/fonts/font{}.fntdata", i + 1), bytes, false)?;
    }
    zip.finish()
}

/// The fonts kept in the file: the list presentation.xml names them in, and their files (relations added).
fn embedded_fonts(pres: &Pres, rels: &mut Rels) -> (String, Vec<Vec<u8>>) {
    if pres.embed_fonts.is_empty() {
        return (String::new(), Vec::new());
    }
    let mut files = Vec::new();
    let mut families: Vec<(String, [Option<String>; 4])> = Vec::new();
    for f in &pres.fonts {
        let Some(bytes) = crate::fonts::file_data(f) else { continue };
        let slot = usize::from(f.bold) + 2 * usize::from(f.italic);
        let at = families.iter().position(|x| x.0 == f.name).unwrap_or_else(|| {
            families.push((f.name.clone(), Default::default()));
            families.len() - 1
        });
        if families[at].1[slot].is_some() {
            continue;
        }
        files.push(bytes);
        families[at].1[slot] = Some(rels.add("font", &format!("fonts/font{}.fntdata", files.len()), false));
    }
    if files.is_empty() {
        return (String::new(), files);
    }
    let mut s = String::from("<p:embeddedFontLst>");
    for (name, ids) in &families {
        let _ = write!(s, r#"<p:embeddedFont><p:font typeface="{}"/>"#, esc(name));
        for (id, tag) in ids.iter().zip(["regular", "bold", "italic", "boldItalic"]) {
            if let Some(id) = id {
                let _ = write!(s, r#"<p:{tag} r:id="{id}"/>"#);
            }
        }
        s.push_str("</p:embeddedFont>");
    }
    s.push_str("</p:embeddedFontLst>");
    (s, files)
}
