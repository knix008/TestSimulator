//! pptx / potx / ppsx output: one master with the nine layouts, the theme, slides with their
//! shapes, pictures, tables, charts, lines, groups, notes, transitions and animations.

use super::dml::{self, Media, Rels, TextCtx};
use super::{anim, art, chart, diagram, Variant, NS_A, NS_P, NS_R};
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

struct Package {
    media: Media,
    charts: Vec<String>,
    table_styles: BTreeMap<String, String>,
    diagrams: Vec<diagram::Parts>,
    /// Sound and video clips (ppt/media/mediaN.ext).
    clips: Vec<(String, Vec<u8>)>,
    /// Comment parts and the people who wrote them (name, initials).
    comments: Vec<String>,
    authors: Vec<(String, String)>,
    /// Slide ids in order (links to slides).
    slide_ids: Vec<String>,
}

/// A 1×1 dark picture: the poster frame of a clip without one.
const BLANK_POSTER: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const NS_P14: &str = "http://schemas.microsoft.com/office/powerpoint/2010/main";
const OWN_EXT: &str = "urn:myomnidocs:slide";

/// The show action of a link inside the presentation ("#next", "#slide=ID", …).
fn internal_jump(link: &str, out: &mut SlideOut, pkg: &Package) -> Option<String> {
    let jump = |j: &str| Some(format!(r#"<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump={j}"/>"#));
    match link {
        "#next" => jump("nextslide"),
        "#prev" => jump("previousslide"),
        "#first" => jump("firstslide"),
        "#last" => jump("lastslide"),
        "#end" => jump("endshow"),
        _ => {
            let id = link.strip_prefix("#slide=")?;
            let n = pkg.slide_ids.iter().position(|s| s == id)? + 1;
            let rid = out.rels.add("slide", &format!("../slides/slide{n}.xml"), false);
            Some(format!(r#"<a:hlinkClick r:id="{rid}" action="ppaction://hlinksldjump"/>"#))
        }
    }
}

struct SlideOut<'a> {
    pres: &'a Pres,
    rels: Rels,
    next_id: u32,
    fields: u32,
    spids: Vec<(String, u32, usize, bool)>, // element id, shape id, paragraphs, has text
}

impl SlideOut<'_> {
    fn id(&mut self) -> u32 {
        self.next_id += 1;
        self.next_id
    }
}

fn nv_props(id: u32, el: &El, default_name: &str, out: &mut SlideOut, pkg: &Package) -> String {
    let name = if el.name.is_empty() { format!("{default_name} {}", id - 1) } else { el.name.clone() };
    let mut s = format!(r#"<p:cNvPr id="{id}" name="{}""#, esc(&name));
    if !el.alt.is_empty() {
        let _ = write!(s, r#" descr="{}""#, esc(&el.alt));
    }
    let link = el.zoom.as_ref().map(|z| format!("#slide={z}")).or_else(|| el.link.clone());
    match link.as_deref().filter(|l| !l.is_empty()) {
        Some(link) if link.starts_with('#') => match internal_jump(link, out, pkg) {
            Some(h) => {
                let _ = write!(s, ">{h}</p:cNvPr>");
            }
            None => s.push_str("/>"),
        },
        Some(link) => {
            let rid = out.rels.add("hyperlink", link, true);
            let _ = write!(s, r#"><a:hlinkClick r:id="{rid}"/></p:cNvPr>"#);
        }
        None => s.push_str("/>"),
    }
    // What the format has no element for, in our own extension.
    let own = own_data(el);
    if !own.is_empty() {
        let ext = format!(r#"<a:extLst><a:ext uri="{OWN_EXT}"><o:data xmlns:o="{OWN_EXT}">{}</o:data></a:ext></a:extLst></p:cNvPr>"#, esc(&serde_json::Value::Object(own).to_string()));
        if s.ends_with("</p:cNvPr>") {
            s.truncate(s.len() - "</p:cNvPr>".len());
        } else {
            s.truncate(s.len() - 2);
            s.push('>');
        }
        s.push_str(&ext);
    }
    s
}

/// Our own properties of an element: ink strokes, decorative text, the lock.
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
pub(super) fn side_sites(shape: &str) -> [u32; 4] {
    match shape {
        "ellipse" | "flowChartConnector" => [0, 2, 4, 6],
        "triangle" | "flowChartExtract" => [0, 1, 3, 5],
        "parallelogram" | "flowChartInputOutput" => [1, 2, 4, 5],
        "hexagon" => [5, 3, 1, 0],
        _ => [0, 1, 2, 3],
    }
}

/// Puts the shape ids of glued connector ends in place (an end whose shape is gone comes off).
fn glue(mut xml: String, els: &[El], spids: &[(String, u32, usize, bool)]) -> String {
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
    out.spids.push((el.id.clone(), id, el.text.as_ref().map_or(0, |t| t.paragraphs.len()), el.text.is_some()));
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
        Some(f) => s.push_str(&dml::fill_with_rels(f, &mut out.rels, &mut pkg.media)),
        None => s.push_str("<a:noFill/>"),
    }
    s.push_str(&dml::line(el.line.as_ref(), None));
    if let Some(sh) = &el.shadow {
        s.push_str(&dml::shadow(sh));
    }
    s.push_str("</p:spPr>");
    let body = el.text.clone().unwrap_or_else(|| TextBody { v_align: "middle".into(), ..Default::default() });
    let mut ctx = TextCtx { rels: &mut out.rels, field_n: &mut out.fields };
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
    out.spids.push((el.id.clone(), id, 0, false));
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
    if let Some(sh) = &el.shadow {
        s.push_str(&dml::shadow(sh));
    }
    s.push_str("</p:spPr></p:pic>");
    s
}

/// The picture reference with its adjustments.
fn blip_xml(el: &El, rid: &str) -> String {
    let mut inner = String::new();
    if el.opacity < 0.999 {
        let _ = write!(inner, r#"<a:alphaModFix amt="{}"/>"#, (el.opacity.clamp(0.0, 1.0) * 100_000.0).round() as i64);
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

fn line_xml(el: &El, out: &mut SlideOut, pkg: &Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, 0, false));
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
    let line = el.line.clone().unwrap_or_default();
    s.push_str(&dml::line(Some(&line), Some(&el.arrow.clone().unwrap_or_default())));
    if let Some(sh) = &el.shadow {
        s.push_str(&dml::shadow(sh));
    }
    s.push_str("</p:spPr></p:cxnSp>");
    s
}

fn frame_head(el: &El, id: u32, default_name: &str, out: &mut SlideOut, pkg: &Package) -> String {
    let mut s = String::from("<p:graphicFrame><p:nvGraphicFramePr>");
    s.push_str(&nv_props(id, el, default_name, out, pkg));
    s.push_str(r#"<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>"#);
    let _ = write!(s, r#"<p:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></p:xfrm>"#, pt_to_emu(el.x), pt_to_emu(el.y), pt_to_emu(el.w), pt_to_emu(el.h));
    s
}

fn chart_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, 0, false));
    let c = el.chart.clone().unwrap_or_default();
    pkg.charts.push(chart::write(&c, &out.pres.theme));
    let n = pkg.charts.len();
    let rid = out.rels.add("chart", &format!("../charts/chart{n}.xml"), false);
    let mut s = frame_head(el, id, "Chart", out, pkg);
    let _ = write!(s, r#"<a:graphic><a:graphicData uri="{}"><c:chart xmlns:c="{}" r:id="{rid}"/></a:graphicData></a:graphic></p:graphicFrame>"#, super::NS_C, super::NS_C);
    s
}

/// Table style ids: the well-known ids for the medium styles, ours for the rest.
fn table_style_id(name: &str) -> (String, String) {
    let (family, accent) = name.split_once('-').unwrap_or((name, "accent1"));
    let n: usize = accent.trim_start_matches("accent").parse().unwrap_or(0);
    let medium = ["{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}", "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}", "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}", "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}", "{00A15C55-8517-42AA-B614-E9B94910E393}", "{7DF18680-E054-41AD-8BC1-D1AEF772440D}", "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}"];
    match family {
        "none" => ("{2D5ABB26-0587-4C30-8999-92F81FD0307C}".into(), "none".into()),
        "light1" => (format!("{{9D7B26C5-4107-4FEC-AEDC-1716B250EE5{}}}", n.min(6)), format!("light1-accent{}", n.min(6))),
        _ => (medium[n.min(6)].to_string(), format!("medium2-accent{}", n.min(6))),
    }
}

fn table_style_def(id: &str, name: &str) -> String {
    let accent = name.rsplit("accent").next().and_then(|n| n.parse::<usize>().ok()).unwrap_or(1);
    let slot = if accent == 0 { "dk1".to_string() } else { format!("accent{accent}") };
    let ln = |w: u32, c: &str| format!(r#"<a:ln w="{w}" cmpd="sng"><a:solidFill><a:schemeClr val="{c}"/></a:solidFill></a:ln>"#);
    let tx = |bold: bool, c: &str| format!(r#"<a:tcTxStyle{}><a:fontRef idx="minor"><a:prstClr val="black"/></a:fontRef><a:schemeClr val="{c}"/></a:tcTxStyle>"#, if bold { r#" b="on""# } else { "" });
    let fill = |c: &str, tint: Option<u32>| match tint {
        Some(t) => format!(r#"<a:fill><a:solidFill><a:schemeClr val="{c}"><a:tint val="{t}"/></a:schemeClr></a:solidFill></a:fill>"#),
        None => format!(r#"<a:fill><a:solidFill><a:schemeClr val="{c}"/></a:solidFill></a:fill>"#),
    };
    if name == "none" {
        return format!(r#"<a:tblStyle styleId="{id}" styleName="No Style, No Grid"><a:wholeTbl>{}<a:tcStyle><a:tcBdr/><a:fill><a:noFill/></a:fill></a:tcStyle></a:wholeTbl></a:tblStyle>"#, tx(false, "tx1"));
    }
    if name.starts_with("light1") {
        let edge = ln(12700, &slot);
        return format!(
            r#"<a:tblStyle styleId="{id}" styleName="Light Style 1 - Accent {accent}"><a:wholeTbl>{}<a:tcStyle><a:tcBdr><a:top>{edge}</a:top><a:bottom>{edge}</a:bottom></a:tcBdr><a:fill><a:noFill/></a:fill></a:tcStyle></a:wholeTbl><a:band1H><a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:band1H><a:band2H><a:tcStyle><a:tcBdr/></a:tcStyle></a:band2H><a:band1V><a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:band1V><a:band2V><a:tcStyle><a:tcBdr/></a:tcStyle></a:band2V><a:lastCol>{}<a:tcStyle><a:tcBdr/></a:tcStyle></a:lastCol><a:firstCol>{}<a:tcStyle><a:tcBdr/></a:tcStyle></a:firstCol><a:lastRow>{}<a:tcStyle><a:tcBdr><a:top>{edge}</a:top></a:tcBdr><a:fill><a:noFill/></a:fill></a:tcStyle></a:lastRow><a:firstRow>{}<a:tcStyle><a:tcBdr><a:bottom>{edge}</a:bottom></a:tcBdr><a:fill><a:noFill/></a:fill></a:tcStyle></a:firstRow></a:tblStyle>"#,
            tx(false, "tx1"),
            fill(&slot, Some(20000)),
            fill(&slot, Some(20000)),
            tx(true, "tx1"),
            tx(true, "tx1"),
            tx(true, "tx1"),
            tx(true, "tx1"),
        );
    }
    let inner = ln(12700, "lt1");
    let all = format!("<a:left>{inner}</a:left><a:right>{inner}</a:right><a:top>{inner}</a:top><a:bottom>{inner}</a:bottom><a:insideH>{inner}</a:insideH><a:insideV>{inner}</a:insideV>");
    let accent_name = if accent == 0 { String::new() } else { format!(" - Accent {accent}") };
    format!(
        r#"<a:tblStyle styleId="{id}" styleName="Medium Style 2{accent_name}"><a:wholeTbl>{}<a:tcStyle><a:tcBdr>{all}</a:tcBdr>{}</a:tcStyle></a:wholeTbl><a:band1H><a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:band1H><a:band2H><a:tcStyle><a:tcBdr/></a:tcStyle></a:band2H><a:band1V><a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:band1V><a:band2V><a:tcStyle><a:tcBdr/></a:tcStyle></a:band2V><a:lastCol>{}<a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:lastCol><a:firstCol>{}<a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:firstCol><a:lastRow>{}<a:tcStyle><a:tcBdr><a:top>{}</a:top></a:tcBdr>{}</a:tcStyle></a:lastRow><a:firstRow>{}<a:tcStyle><a:tcBdr><a:bottom>{}</a:bottom></a:tcBdr>{}</a:tcStyle></a:firstRow></a:tblStyle>"#,
        tx(false, "dk1"),
        fill(&slot, Some(20000)),
        fill(&slot, Some(40000)),
        fill(&slot, Some(40000)),
        tx(true, "lt1"),
        fill(&slot, None),
        tx(true, "lt1"),
        fill(&slot, None),
        tx(true, "lt1"),
        ln(38100, "lt1"),
        fill(&slot, None),
        tx(true, "lt1"),
        ln(38100, "lt1"),
        fill(&slot, None),
    )
}

fn table_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let id = out.id();
    out.spids.push((el.id.clone(), id, 0, false));
    let t = el.table.clone().unwrap_or_default();
    // Covered cells are listed (hMerge), so a row has one cell per grid column.
    let cols = t.rows.iter().map(|r| r.len()).max().unwrap_or(1).max(t.col_widths.len()).max(1);
    let mut widths = t.col_widths.clone();
    if widths.len() < cols {
        let rest = (el.w - widths.iter().sum::<f64>()).max(10.0 * (cols - widths.len()) as f64);
        let each = rest / (cols - widths.len()) as f64;
        widths.resize(cols, each);
    }
    let (style_id, style_name) = table_style_id(if t.style.is_empty() { "medium2-accent1" } else { &t.style });
    pkg.table_styles.entry(style_id.clone()).or_insert_with(|| table_style_def(&style_id, &style_name));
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
            let mut ctx = TextCtx { rels: &mut out.rels, field_n: &mut out.fields };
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
                for (tag, l) in [("a:lnL", &b.l), ("a:lnR", &b.r), ("a:lnT", &b.t), ("a:lnB", &b.b)] {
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
    out.spids.push((el.id.clone(), id, 0, false));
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
    out.spids.push((el.id.clone(), id, 0, false));
    let n = pkg.diagrams.len() + 1;
    let dm = out.rels.add("diagramData", &format!("../diagrams/data{n}.xml"), false);
    let lo = out.rels.add("diagramLayout", &format!("../diagrams/layout{n}.xml"), false);
    let qs = out.rels.add("diagramQuickStyle", &format!("../diagrams/quickStyle{n}.xml"), false);
    let cs = out.rels.add("diagramColors", &format!("../diagrams/colors{n}.xml"), false);
    let dr = out.rels.add(diagram::REL_DRAWING, &format!("../diagrams/drawing{n}.xml"), false);
    pkg.diagrams.push(diagram::write(el, &out.pres.theme, &dr, n as u32 * 16));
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
    out.spids.push((el.id.clone(), id, 0, false));
    let mut s = String::from("<p:pic><p:nvPicPr>");
    let mut named = el.clone();
    named.link = None;
    let nv = nv_props(id, &named, if kind == "audio" { "Audio" } else { "Video" }, out, pkg);
    // The cut ends, in milliseconds; the end counts from the clip's own end, so it needs the length.
    let cut_end = if info.trim_end > 0.0 && info.duration > info.trim_end { info.duration - info.trim_end } else { 0.0 };
    let trim = if info.trim_start > 0.0 || cut_end > 0.0 {
        format!(r#"><p14:trim st="{}" end="{}"/></p14:media>"#, fmt_ms(info.trim_start), fmt_ms(cut_end))
    } else {
        "/>".to_string()
    };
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
        r#"<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:{kind}File r:link="{link}"/><p:extLst><p:ext uri="{{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}}"><p14:media xmlns:p14="{NS_P14}" r:embed="{embed}"{}</p:ext><p:ext uri="{OWN_EXT}"><o:media xmlns:o="{OWN_EXT}" mime="{}" autoplay="{}" loop="{}" start="{}" end="{}">{tracks}</o:media></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>"#,
        trim,
        esc(&mime),
        info.autoplay as u8,
        info.looping as u8,
        info.trim_start,
        info.trim_end
    );
    s.push_str(&dml::xfrm("a:xfrm", el));
    s.push_str(r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#);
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

/// A zoom: a framed box that goes to its slide in the show.
fn zoom_xml(el: &El, out: &mut SlideOut, pkg: &mut Package) -> String {
    let target = el.zoom.clone().unwrap_or_default();
    let n = pkg.slide_ids.iter().position(|s| *s == target).map_or(0, |i| i + 1);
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
    let s = shape_xml(&z, None, out, pkg);
    s.replacen("<p:nvPr/>", &format!(r#"<p:nvPr><p:extLst><p:ext uri="{OWN_EXT}"><o:zoom xmlns:o="{OWN_EXT}"/></p:ext></p:extLst></p:nvPr>"#), 1)
}

fn element_xml(el: &El, ph: Option<(Option<&str>, u32)>, out: &mut SlideOut, pkg: &mut Package) -> String {
    match el.kind.as_str() {
        "diagram" => diagram_xml(el, out, pkg),
        "media" => media_xml(el, out, pkg),
        "math" => math_xml(el, out, pkg),
        "zoom" => zoom_xml(el, out, pkg),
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

fn transition_xml(t: &Transition) -> String {
    if t.kind.is_empty() || t.kind == "none" && t.advance_after.is_none() && t.advance_on_click {
        return String::new();
    }
    if t.kind == "morph" {
        // Morph for readers that know it, a fade for the rest.
        let fade = transition_xml(&Transition { kind: "fade".into(), ..t.clone() });
        let morph = fade.replace("<p:fade/>", r#"<p159:morph option="byObject"/>"#);
        return format!(r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">{morph}</mc:Choice><mc:Fallback>{fade}</mc:Fallback></mc:AlternateContent>"#);
    }
    let spd = if t.duration <= 0.5 {
        "fast"
    } else if t.duration <= 0.9 {
        "med"
    } else {
        "slow"
    };
    let mut s = format!(r#"<p:transition spd="{spd}""#);
    if !t.advance_on_click {
        s.push_str(r#" advClick="0""#);
    }
    if let Some(after) = t.advance_after {
        let _ = write!(s, r#" advTm="{}""#, (after.max(0.0) * 1000.0).round() as i64);
    }
    s.push('>');
    let dir4 = |d: &str| match d {
        "r" => "r",
        "u" => "u",
        "d" => "d",
        _ => "l",
    };
    // OOXML names the side the motion goes toward for push / cover / pull / wipe.
    let toward = |d: &str| match d {
        "l" => "r",
        "r" => "l",
        "u" => "d",
        "d" => "u",
        _ => "l",
    };
    match t.kind.as_str() {
        "none" => {}
        "fade" | "reveal" => s.push_str("<p:fade/>"),
        "push" => {
            let _ = write!(s, r#"<p:push dir="{}"/>"#, toward(&t.dir));
        }
        "wipe" => {
            let _ = write!(s, r#"<p:wipe dir="{}"/>"#, toward(&t.dir));
        }
        "split" => {
            let orient = if matches!(t.dir.as_str(), "u" | "d") { "horz" } else { "vert" };
            let _ = write!(s, r#"<p:split orient="{orient}" dir="out"/>"#);
        }
        "cover" => {
            let _ = write!(s, r#"<p:cover dir="{}"/>"#, toward(&t.dir));
        }
        "uncover" => {
            let _ = write!(s, r#"<p:pull dir="{}"/>"#, dir4(&t.dir));
        }
        "zoom" | "flip" | "cube" => s.push_str(r#"<p:zoom dir="in"/>"#),
        "dissolve" => s.push_str("<p:dissolve/>"),
        "cut" => s.push_str("<p:cut/>"),
        _ => s.push_str("<p:fade/>"),
    }
    s.push_str("</p:transition>");
    s
}

fn slide_xml(pres: &Pres, slide: &Slide, layout_index: usize, notes_n: Option<usize>, pkg: &mut Package) -> (String, String) {
    let mut out = SlideOut { pres, rels: Rels::default(), next_id: 1, fields: 0, spids: Vec::new() };
    out.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{}.xml", layout_index + 1), false);
    let mut s = format!(r#"{XML_HEAD}<p:sld {}{}{}><p:cSld>"#, ns(), if slide.hidden { r#" show="0""# } else { "" }, if slide.hide_master { r#" showMasterSp="0""# } else { "" });
    if let Some(bg) = &slide.background {
        s.push_str(&background_xml(bg, &mut out.rels, &mut pkg.media));
    }
    s.push_str("<p:spTree>");
    s.push_str(tree_head());
    let phs = layout_phs(&slide.layout);
    let mut used: Vec<bool> = vec![false; phs.len()];
    for el in &slide.elements {
        let ph = el.placeholder.as_deref().and_then(|kind| {
            let i = phs.iter().enumerate().position(|(i, p)| p.0 == kind && !used[i])?;
            used[i] = true;
            Some((phs[i].1, phs[i].2))
        });
        s.push_str(&element_xml(el, ph, &mut out, pkg));
    }
    s.push_str("</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>");
    s = glue(s, &slide.elements, &out.spids);
    if let Some(t) = &slide.transition {
        s.push_str(&transition_xml(t));
    }
    // Animations.
    let mut targets = Vec::new();
    for el in &slide.elements {
        el.walk(&mut |e| {
            if let Some((_, spid, paras, has_text)) = out.spids.iter().find(|s| s.0 == e.id) {
                for a in &e.anim {
                    targets.push(anim::Target { spid: *spid, anim: a, paragraphs: *paras, has_text: *has_text, slide: (pres.width, pres.height) });
                }
            }
        });
    }
    s.push_str(&anim::write(&targets));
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
    for (i, c) in list.iter().enumerate() {
        let initials = if c.initials.is_empty() { c.author.chars().filter(|c| !c.is_whitespace()).take(2).collect() } else { c.initials.clone() };
        let a = match authors.iter().position(|a| a.0 == c.author) {
            Some(a) => a,
            None => {
                authors.push((c.author.clone(), initials));
                authors.len() - 1
            }
        };
        let dt = if c.date.len() >= 19 { c.date[..19].to_string() } else { "2000-01-01T00:00:00".into() };
        let _ = write!(s, r#"<p:cm authorId="{a}" dt="{}" idx="{}"><p:pos x="{}" y="{}"/><p:text>{}</p:text></p:cm>"#, esc(&dt), i + 1, (c.x * 8.0).round() as i64, (c.y * 8.0).round() as i64, esc(&c.text));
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

fn master_xml(pres: &Pres, pkg: &mut Package) -> (String, String) {
    let theme = &pres.theme;
    let mut out = SlideOut { pres, rels: Rels::default(), next_id: 20, fields: 0, spids: Vec::new() };
    for i in 0..9 {
        out.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{}.xml", i + 1), false);
    }
    out.rels.add("theme", "../theme/theme1.xml", false);
    let mut s = format!(r#"{XML_HEAD}<p:sldMaster {}><p:cSld>"#, ns());
    s.push_str(&background_xml(&theme.background, &mut out.rels, &mut pkg.media));
    s.push_str("<p:spTree>");
    s.push_str(tree_head());
    let phs = layouts::placeholders("titleContent", pres.width, pres.height, theme, "en", true);
    s.push_str(&ph_shape(2, "Title Placeholder 1", (Some("title"), 0), &phs[0], "Click to edit the title style"));
    s.push_str(&ph_shape(3, "Text Placeholder 2", (Some("body"), 1), &phs[1], "Click to edit the text styles"));
    s.push_str(&footer_shapes(pres, 4));
    // The master's own drawing, behind every slide that shows it.
    for el in pres.master.iter().flat_map(|m| m.elements.iter()) {
        s.push_str(&element_xml(el, None, &mut out, pkg));
    }
    s.push_str("</p:spTree></p:cSld>");
    if let Some(m) = &pres.master {
        s = glue(s, &m.elements, &out.spids);
    }
    s.push_str(clr_map(theme.dark));
    s.push_str("<p:sldLayoutIdLst>");
    for i in 0..9 {
        let _ = write!(s, r#"<p:sldLayoutId id="{}" r:id="rId{}"/>"#, 2147483649u64 + i as u64, i + 1);
    }
    s.push_str("</p:sldLayoutIdLst><p:txStyles><p:titleStyle>");
    s.push_str(&level_style(1, 44.0, false, true));
    s.push_str("</p:titleStyle><p:bodyStyle>");
    for n in 1..=9 {
        s.push_str(&level_style(n, layouts::body_size(n - 1), true, false));
    }
    s.push_str("</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang=\"en-US\"/></a:defPPr>");
    s.push_str(&default_levels(18.0));
    s.push_str("</p:otherStyle></p:txStyles></p:sldMaster>");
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

fn notes_master_xml(pres: &Pres) -> String {
    let _ = pres;
    format!(
        r#"{XML_HEAD}<p:notesMaster {}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>{}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Click to edit the notes</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>{}<p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>"#,
        ns(),
        tree_head(),
        clr_map(false)
    )
}

fn notes_xml(text: &str) -> String {
    let mut paras = String::new();
    for line in text.split('\n') {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            paras.push_str(r#"<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>"#);
        } else {
            let lang = if util::has_hangul(line) { "ko-KR" } else { "en-US" };
            let _ = write!(paras, r#"<a:p><a:r><a:rPr lang="{lang}" altLang="en-US" dirty="0"/><a:t>{}</a:t></a:r></a:p>"#, esc(line));
        }
    }
    format!(
        r#"{XML_HEAD}<p:notes {}><p:cSld><p:spTree>{}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"#,
        ns(),
        tree_head()
    )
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
        r#"{XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><TotalTime>0</TotalTime><Words>0</Words><Application>MyOmniDocs</Application><PresentationFormat>{format}</PresentationFormat><Paragraphs>0</Paragraphs><Slides>{}</Slides><Notes>{notes}</Notes><HiddenSlides>{hidden}</HiddenSlides><MMClips>0</MMClips><ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0000</AppVersion></Properties>"#,
        pres.slides.len()
    )
}

fn presentation_xml(pres: &Pres, has_notes: bool, slide_rel_start: usize, notes_rel: usize) -> String {
    let mut s = format!(r#"{XML_HEAD}<p:presentation {} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>"#, ns());
    if has_notes {
        let _ = write!(s, r#"<p:notesMasterIdLst><p:notesMasterId r:id="rId{notes_rel}"/></p:notesMasterIdLst>"#);
    }
    if !pres.slides.is_empty() {
        s.push_str("<p:sldIdLst>");
        for i in 0..pres.slides.len() {
            let _ = write!(s, r#"<p:sldId id="{}" r:id="rId{}"/>"#, 256 + i, slide_rel_start + i);
        }
        s.push_str("</p:sldIdLst>");
    }
    let _ = write!(s, r#"<p:sldSz cx="{}" cy="{}"/><p:notesSz cx="6858000" cy="9144000"/>"#, pt_to_emu(pres.width.max(72.0)), pt_to_emu(pres.height.max(72.0)));
    s.push_str(r#"<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>"#);
    s.push_str(&default_levels(18.0));
    s.push_str("</p:defaultTextStyle>");
    // Sections.
    let mut secs: Vec<&Section> = pres.sections.iter().filter(|x| x.start < pres.slides.len()).collect();
    secs.sort_by_key(|x| x.start);
    secs.dedup_by_key(|x| x.start);
    if !secs.is_empty() {
        let _ = write!(s, r#"<p:extLst><p:ext uri="{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}"><p14:sectionLst xmlns:p14="{NS_P14}">"#);
        // Slides before the first section belong to an unnamed one.
        let mut list: Vec<(String, usize)> = secs.iter().map(|x| (x.name.clone(), x.start)).collect();
        if list[0].1 > 0 {
            list.insert(0, (String::new(), 0));
        }
        for (k, (name, start)) in list.iter().enumerate() {
            let end = list.get(k + 1).map_or(pres.slides.len(), |n| n.1);
            let _ = write!(s, r#"<p14:section name="{}" id="{{5EC71000-0000-4000-8000-{:012X}}}"><p14:sldIdLst>"#, esc(name), k + 1);
            for i in *start..end {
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
    match &pres.show {
        Some(show) => format!(
            r#"{XML_HEAD}<p:presentationPr {}><p:showPr{}{}><p:present/><p:sldAll/></p:showPr></p:presentationPr>"#,
            ns(),
            if show.looping { r#" loop="1""# } else { "" },
            if show.use_timings { "" } else { r#" useTimings="0""# }
        ),
        None => format!(r#"{XML_HEAD}<p:presentationPr {}/>"#, ns()),
    }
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
        table_styles: BTreeMap::new(),
        diagrams: vec![],
        clips: vec![],
        comments: vec![],
        authors: vec![],
        slide_ids: vec![],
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

pub fn write(pres: &Pres, variant: Variant) -> Result<Vec<u8>> {
    let mut pkg = Package {
        media: Media::default(),
        charts: Vec::new(),
        table_styles: BTreeMap::new(),
        diagrams: Vec::new(),
        clips: Vec::new(),
        comments: Vec::new(),
        authors: Vec::new(),
        slide_ids: pres.slides.iter().map(|s| s.id.clone()).collect(),
    };
    let mut zip = ZipOut::new();
    let n = pres.slides.len();
    let has_notes = pres.slides.iter().any(|s| !s.notes.trim().is_empty());

    // Slides.
    let mut slides_xml = Vec::new();
    let mut notes_parts = Vec::new();
    for (i, slide) in pres.slides.iter().enumerate() {
        let li = super::LAYOUT_TYPES.iter().position(|l| l.0 == slide.layout).unwrap_or(1);
        let notes_n = if slide.notes.trim().is_empty() {
            None
        } else {
            notes_parts.push((i + 1, notes_xml(&slide.notes)));
            Some(notes_parts.len())
        };
        slides_xml.push(slide_xml(pres, slide, li, notes_n, &mut pkg));
    }

    // Master and layouts.
    let (master, master_rels) = master_xml(pres, &mut pkg);

    // presentation.xml.rels: master, slides, notes master, props, theme, table styles.
    let mut pres_rels = Rels::default();
    pres_rels.add("slideMaster", "slideMasters/slideMaster1.xml", false);
    let slide_rel_start = 2;
    for i in 0..n {
        pres_rels.add("slide", &format!("slides/slide{}.xml", i + 1), false);
    }
    let notes_rel = if has_notes {
        pres_rels.add("notesMaster", "notesMasters/notesMaster1.xml", false);
        pres_rels.items.len()
    } else {
        0
    };
    pres_rels.add("presProps", "presProps.xml", false);
    pres_rels.add("viewProps", "viewProps.xml", false);
    pres_rels.add("theme", "theme/theme1.xml", false);
    pres_rels.add("tableStyles", "tableStyles.xml", false);
    if !pkg.authors.is_empty() {
        pres_rels.add("commentAuthors", "commentAuthors.xml", false);
    }

    // Content types.
    let main = match variant {
        Variant::Pptx => "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
        Variant::Potx => "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml",
        Variant::Ppsx => "application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml",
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
    over(&mut ct, "ppt/slideMasters/slideMaster1.xml", &format!("{pml}.slideMaster+xml"));
    for i in 0..9 {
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
        over(&mut ct, "ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml");
    }
    over(&mut ct, "ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml");
    over(&mut ct, "ppt/presProps.xml", &format!("{pml}.presProps+xml"));
    over(&mut ct, "ppt/viewProps.xml", &format!("{pml}.viewProps+xml"));
    over(&mut ct, "ppt/tableStyles.xml", &format!("{pml}.tableStyles+xml"));
    for i in 0..pkg.charts.len() {
        over(&mut ct, &format!("ppt/charts/chart{}.xml", i + 1), "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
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
    over(&mut ct, "docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml");
    over(&mut ct, "docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml");
    ct.push_str("</Types>");

    zip.text("[Content_Types].xml", &ct)?;
    zip.text(
        "_rels/.rels",
        &format!(
            r#"{XML_HEAD}<Relationships xmlns="{}"><Relationship Id="rId1" Type="{}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="{}/extended-properties" Target="docProps/app.xml"/></Relationships>"#,
            super::PKG_REL,
            super::REL,
            super::REL
        ),
    )?;
    zip.text("docProps/core.xml", &core_xml(&pres.meta))?;
    zip.text("docProps/app.xml", &app_xml(pres))?;
    zip.text("ppt/presentation.xml", &presentation_xml(pres, has_notes, slide_rel_start, notes_rel))?;
    zip.text("ppt/_rels/presentation.xml.rels", &pres_rels.xml())?;
    zip.text("ppt/presProps.xml", &pres_props_xml(pres))?;
    zip.text("ppt/viewProps.xml", &view_props_xml(pres))?;
    let mut ts = format!(r#"{XML_HEAD}<a:tblStyleLst xmlns:a="{NS_A}" def="{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}">"#);
    for def in pkg.table_styles.values() {
        ts.push_str(def);
    }
    ts.push_str("</a:tblStyleLst>");
    zip.text("ppt/tableStyles.xml", &ts)?;
    zip.text("ppt/theme/theme1.xml", &theme_xml(&pres.theme))?;
    zip.text("ppt/slideMasters/slideMaster1.xml", &master)?;
    zip.text("ppt/slideMasters/_rels/slideMaster1.xml.rels", &master_rels)?;
    for (i, (layout, t)) in super::LAYOUT_TYPES.iter().enumerate() {
        zip.text(&format!("ppt/slideLayouts/slideLayout{}.xml", i + 1), &layout_xml(pres, layout, t))?;
        let mut r = Rels::default();
        r.add("slideMaster", "../slideMasters/slideMaster1.xml", false);
        zip.text(&format!("ppt/slideLayouts/_rels/slideLayout{}.xml.rels", i + 1), &r.xml())?;
    }
    for (i, (xml, rels)) in slides_xml.iter().enumerate() {
        zip.text(&format!("ppt/slides/slide{}.xml", i + 1), xml)?;
        zip.text(&format!("ppt/slides/_rels/slide{}.xml.rels", i + 1), rels)?;
    }
    if has_notes {
        zip.text("ppt/notesMasters/notesMaster1.xml", &notes_master_xml(pres))?;
        let mut r = Rels::default();
        r.add("theme", "../theme/theme2.xml", false);
        zip.text("ppt/notesMasters/_rels/notesMaster1.xml.rels", &r.xml())?;
        let mut light = pres.theme.clone();
        light.dark = false;
        zip.text("ppt/theme/theme2.xml", &theme_xml(&light))?;
        for (i, (slide_n, xml)) in notes_parts.iter().enumerate() {
            zip.text(&format!("ppt/notesSlides/notesSlide{}.xml", i + 1), xml)?;
            let mut r = Rels::default();
            r.add("notesMaster", "../notesMasters/notesMaster1.xml", false);
            r.add("slide", &format!("../slides/slide{slide_n}.xml"), false);
            zip.text(&format!("ppt/notesSlides/_rels/notesSlide{}.xml.rels", i + 1), &r.xml())?;
        }
    }
    for (i, c) in pkg.charts.iter().enumerate() {
        zip.text(&format!("ppt/charts/chart{}.xml", i + 1), c)?;
    }
    for (i, d) in pkg.diagrams.iter().enumerate() {
        let n = i + 1;
        zip.text(&format!("ppt/diagrams/data{n}.xml"), &d.data)?;
        zip.text(&format!("ppt/diagrams/layout{n}.xml"), &d.layout)?;
        zip.text(&format!("ppt/diagrams/quickStyle{n}.xml"), &d.style)?;
        zip.text(&format!("ppt/diagrams/colors{n}.xml"), &d.colors)?;
        zip.text(&format!("ppt/diagrams/drawing{n}.xml"), &d.drawing)?;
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
    for (name, bytes) in pkg.media.files.iter().chain(pkg.clips.iter()) {
        zip.add(name, bytes, true)?;
    }
    zip.finish()
}
