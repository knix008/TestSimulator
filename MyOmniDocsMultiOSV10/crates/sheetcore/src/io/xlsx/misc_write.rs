//! xlsx writing of the misc features (crate::misc): the theme part, theme colour references,
//! named cell styles, threaded comments with persons, legacy form controls (VML), extended
//! document properties and alt text.

use super::*;
use crate::misc::{self, Control, Theme};
use crate::model::Note;

pub(super) const CT_THEME: &str = "application/vnd.openxmlformats-officedocument.theme+xml";
const CT_THREADED: &str = "application/vnd.ms-excel.threadedcomments+xml";
const CT_PERSON: &str = "application/vnd.ms-excel.person+xml";
const REL_THREADED: &str = "http://schemas.microsoft.com/office/2017/10/relationships/threadedComment";
const REL_PERSON: &str = "http://schemas.microsoft.com/office/2017/10/relationships/person";
pub(super) const NS_THREADED: &str = "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";

/// `theme="4" tint="0.8"` for a theme reference ("4:0.8").
pub(super) fn color_attrs(r: &str) -> Option<String> {
    let (i, t) = misc::theme_ref(r)?;
    Some(if t != 0.0 { format!("theme=\"{i}\" tint=\"{t}\"") } else { format!("theme=\"{i}\"") })
}

/// `<scheme val="minor"/>` for a font that follows the theme.
pub(super) fn font_scheme(s: &Style) -> &'static str {
    match s.font_theme.as_deref() {
        Some("major") => "<scheme val=\"major\"/>",
        Some("minor") => "<scheme val=\"minor\"/>",
        _ => "",
    }
}

/// The fill's foreground colour element.
pub(super) fn fill_fg(s: &Style, rgb: &str) -> String {
    match s.fill_theme.as_deref().and_then(color_attrs) {
        Some(a) => format!("<fgColor {a}/>"),
        None => format!("<fgColor rgb=\"{rgb}\"/>"),
    }
}

/// xl/theme/theme1.xml.
pub(super) fn theme_xml(th: &Theme) -> String {
    let hex = |i: usize| th.colors.get(i).map(|c| c.trim_start_matches('#').to_uppercase()).unwrap_or_else(|| "000000".into());
    let mut clr = String::new();
    for (tag, i) in [("dk1", 1), ("lt1", 0), ("dk2", 3), ("lt2", 2), ("accent1", 4), ("accent2", 5), ("accent3", 6), ("accent4", 7), ("accent5", 8), ("accent6", 9), ("hlink", 10), ("folHlink", 11)] {
        let _ = write!(clr, "<a:{tag}><a:srgbClr val=\"{}\"/></a:{tag}>", hex(i));
    }
    let font = |f: &str| format!("<a:latin typeface=\"{}\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/>", xml_escape(f));
    let fill = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill>";
    let line = |w: u32| format!("<a:ln w=\"{w}\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/><a:miter lim=\"800000\"/></a:ln>");
    let name = xml_escape(&th.name);
    format!(
        "{XML_HEAD}<a:theme xmlns:a=\"{NS_A}\" name=\"{name}\"><a:themeElements><a:clrScheme name=\"{name}\">{clr}</a:clrScheme>\
         <a:fontScheme name=\"{name}\"><a:majorFont>{}</a:majorFont><a:minorFont>{}</a:minorFont></a:fontScheme>\
         <a:fmtScheme name=\"{name}\"><a:fillStyleLst>{fill}{fill}{fill}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst>\
         <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>\
         <a:bgFillStyleLst>{fill}{fill}{fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>",
        font(&th.major),
        font(&th.minor),
        line(6350),
        line(12700),
        line(19050)
    )
}

/// Named styles: cellStyleXfs + cellStyles, and each cell format's xfId.
pub(super) fn named_styles(st: &mut StyleTable, wb: &Workbook) {
    let mut names: Vec<String> = Vec::new();
    let push = |n: &str, names: &mut Vec<String>| {
        if !n.eq_ignore_ascii_case("Normal") && !names.iter().any(|x| x.eq_ignore_ascii_case(n)) {
            names.push(n.to_string());
        }
    };
    for s in &wb.styles.list {
        if let Some(n) = &s.style_name {
            push(n, &mut names);
        }
    }
    let own: Vec<String> = misc::book(&wb.doc).map(|b| b.cell_styles.iter().map(|s| s.name.clone()).collect()).unwrap_or_default();
    for n in &own {
        push(n, &mut names);
    }
    let mut index: HashMap<String, usize> = HashMap::new();
    for name in names {
        let Some(ns) = misc::named_style(&wb.doc, &name) else { continue };
        st.add_xf(&misc::clean_style(&ns.style));
        let Some(xf) = st.xfs.pop() else { continue };
        // A style format: no xfId; apply* says which parts the style sets.
        let mut x = xf.replacen(" xfId=\"0\"", "", 1);
        for a in ["applyNumberFormat", "applyFont", "applyFill", "applyBorder", "applyAlignment", "applyProtection"] {
            x = x.replace(&format!(" {a}=\"1\""), "");
        }
        let has = |p: &str| ns.parts.iter().any(|q| q == p);
        let flags = format!(
            " applyNumberFormat=\"{}\" applyFont=\"{}\" applyFill=\"{}\" applyBorder=\"{}\" applyAlignment=\"{}\" applyProtection=\"{}\"",
            u8::from(has("number")),
            u8::from(has("font")),
            u8::from(has("fill")),
            u8::from(has("border")),
            u8::from(has("alignment")),
            u8::from(has("protection"))
        );
        let end = x.find('>').unwrap_or(x.len());
        let at = if x[..end].ends_with('/') { end - 1 } else { end };
        x.insert_str(at, &flags);
        st.style_xfs.push(x);
        let k = st.style_xfs.len();
        let mut cs = format!("<cellStyle name=\"{}\" xfId=\"{k}\"", xml_escape(&ns.name));
        if let Some(b) = ns.builtin {
            let _ = write!(cs, " builtinId=\"{b}\"");
            if own.iter().any(|o| o.eq_ignore_ascii_case(&ns.name)) {
                cs.push_str(" customBuiltin=\"1\"");
            }
        }
        cs.push_str("/>");
        st.cell_styles.push(cs);
        index.insert(ns.name.to_lowercase(), k);
    }
    for (i, s) in wb.styles.list.iter().enumerate() {
        let Some(k) = s.style_name.as_ref().and_then(|n| index.get(&n.to_lowercase())) else { continue };
        if let Some(xf) = st.xfs.get_mut(i) {
            *xf = xf.replacen(" xfId=\"0\"", &format!(" xfId=\"{k}\""), 1);
        }
    }
}

/// A stable GUID-shaped id for an id that is not one already.
fn guid(seed: &str) -> String {
    if seed.starts_with('{') && seed.ends_with('}') && seed.len() == 38 {
        return seed.to_string();
    }
    let mut h: u64 = 0xcbf29ce484222325;
    for b in seed.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let h2 = h.rotate_left(29) ^ 0x9e3779b97f4a7c15;
    format!("{{{:08X}-{:04X}-4{:03X}-8{:03X}-{:012X}}}", h >> 32, h & 0xffff, (h2 >> 52) & 0xfff, (h2 >> 40) & 0xfff, h2 & 0xffff_ffff_ffff)
}

fn person_id(author: &str) -> String {
    guid(&format!("person:{author}"))
}

/// Legacy notes standing in for threaded comments (older readers show these).
pub(super) fn thread_notes(sheet: &Sheet) -> Vec<(u32, u32, Note)> {
    sheet
        .misc
        .threads
        .iter()
        .filter(|t| sheet.get(t.r, t.c).is_none_or(|c| c.note.is_none()))
        .map(|t| {
            let mut text = format!("[Threaded comment]\n\n{}", t.text);
            for r in &t.replies {
                let _ = write!(text, "\nReply: {}", r.text);
            }
            (t.r, t.c, Note { author: format!("tc={}", guid(&format!("{}:{}", sheet.name, t.id))), text })
        })
        .collect()
}

fn dt(time: &str) -> String {
    if time.is_empty() {
        "2026-01-01T00:00:00.00".into()
    } else if time.len() == 19 {
        format!("{time}.00")
    } else {
        time.to_string()
    }
}

/// The threaded comments part of a sheet.
pub(super) fn threaded_part(pkg: &mut Package, rels: &mut Rels, sheet: &Sheet, n: usize) -> Result<(), String> {
    if sheet.misc.threads.is_empty() {
        return Ok(());
    }
    let mut x = format!("{XML_HEAD}<ThreadedComments xmlns=\"{NS_THREADED}\" xmlns:x=\"{NS_MAIN}\">");
    for t in &sheet.misc.threads {
        let id = guid(&format!("{}:{}", sheet.name, t.id));
        let _ = write!(
            x,
            "<threadedComment ref=\"{}\" dT=\"{}\" personId=\"{}\" id=\"{id}\"{}><text>{}</text></threadedComment>",
            cell_name(t.r, t.c),
            xml_escape(&dt(&t.time)),
            person_id(&t.author),
            if t.resolved { " done=\"1\"" } else { "" },
            xml_escape(&t.text)
        );
        for r in &t.replies {
            let _ = write!(
                x,
                "<threadedComment ref=\"{}\" dT=\"{}\" personId=\"{}\" id=\"{}\" parentId=\"{id}\"><text>{}</text></threadedComment>",
                cell_name(t.r, t.c),
                xml_escape(&dt(&r.time)),
                person_id(&r.author),
                guid(&format!("{}:{}:{}", sheet.name, t.id, r.id)),
                xml_escape(&r.text)
            );
        }
    }
    x.push_str("</ThreadedComments>");
    pkg.part(&format!("xl/threadedComments/threadedComment{n}.xml"), Some(CT_THREADED), &x)?;
    rels.add(REL_THREADED, &format!("../threadedComments/threadedComment{n}.xml"), false);
    Ok(())
}

/// The persons part (authors of threaded comments), linked from the workbook.
pub(super) fn persons_part(pkg: &mut Package, wb_rels: &mut Rels, wb: &Workbook) -> Result<(), String> {
    let mut authors: Vec<String> = Vec::new();
    for s in &wb.doc.sheets {
        for t in &s.misc.threads {
            for a in std::iter::once(&t.author).chain(t.replies.iter().map(|r| &r.author)) {
                if !authors.contains(a) {
                    authors.push(a.clone());
                }
            }
        }
    }
    if authors.is_empty() {
        return Ok(());
    }
    let mut x = format!("{XML_HEAD}<personList xmlns=\"{NS_THREADED}\" xmlns:x=\"{NS_MAIN}\">");
    for a in &authors {
        let _ = write!(x, "<person displayName=\"{0}\" id=\"{1}\" userId=\"{0}\" providerId=\"None\"/>", xml_escape(a), person_id(a));
    }
    x.push_str("</personList>");
    pkg.part("xl/persons/person.xml", Some(CT_PERSON), &x)?;
    wb_rels.add(REL_PERSON, "persons/person.xml", false);
    Ok(())
}

/// Whether the sheet has form controls (the controls with properties and events go into devext.rs).
pub(super) fn form_controls(sheet: &Sheet) -> bool {
    sheet.misc.controls.iter().any(|c| !crate::misc::is_activex(&c.kind))
}

/// VML shapes of the sheet's form controls (shape ids continue after `first`).
pub(super) fn control_shapes(sheet: &Sheet, n: usize, first: usize) -> String {
    if !form_controls(sheet) {
        return String::new();
    }
    let mut x = String::from(
        "<v:shapetype id=\"_x0000_t201\" coordsize=\"21600,21600\" o:spt=\"201\" path=\"m,l,21600r21600,l21600,xe\"><v:stroke joinstyle=\"miter\"/>\
         <v:path shadowok=\"f\" o:extrusionok=\"f\" strokeok=\"f\" fillok=\"f\" o:connecttype=\"rect\"/><o:lock v:ext=\"edit\" shapetype=\"t\"/></v:shapetype>",
    );
    let grid = crate::shapes::Grid::of(sheet);
    let mut groups: Vec<String> = Vec::new();
    for (i, c) in sheet.misc.controls.iter().enumerate().filter(|(_, c)| !crate::misc::is_activex(&c.kind)) {
        let (c1, o1) = grid.cols().locate(c.x);
        let (r1, p1) = grid.rows().locate(c.y);
        let (c2, o2) = grid.cols().locate(c.x + c.w.max(8.0));
        let (r2, p2) = grid.rows().locate(c.y + c.h.max(8.0));
        let pt = |v: f64| num((v * 0.75 * 100.0).round() / 100.0);
        let _ = write!(
            x,
            "<v:shape id=\"{}_x0000_s{}\" type=\"#_x0000_t201\" style=\"position:absolute;margin-left:{}pt;margin-top:{}pt;width:{}pt;height:{}pt;z-index:{}{}\" filled=\"f\" stroked=\"f\" o:insetmode=\"auto\"",
            // A name of its own comes first, the number then has an attribute for itself.
            c.extra.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| format!("{}\" o:spid=\"", vml_name(s))).unwrap_or_default(),
            1024 * n + first + i + 1,
            pt(c.x),
            pt(c.y),
            pt(c.w),
            pt(c.h),
            first + i + 1,
            if c.extra.get("invisible").and_then(|v| v.as_bool()) == Some(true) { ";visibility:hidden" } else { "" }
        );
        if let Some(a) = &c.alt {
            let _ = write!(x, " alt=\"{}\"", xml_escape(a));
        }
        x.push('>');
        if !c.caption.is_empty() {
            let _ = write!(x, "<v:textbox style=\"mso-direction-alt:auto\" o:singleclick=\"f\"><div style=\"text-align:left\"><font face=\"Arial\" size=\"160\" color=\"auto\">{}</font></div></v:textbox>", xml_escape(&c.caption));
        }
        let _ = write!(x, "<x:ClientData ObjectType=\"{}\"><x:Anchor>{c1}, {}, {r1}, {}, {c2}, {}, {r2}, {}</x:Anchor>", object_type(&c.kind), o1.round(), p1.round(), o2.round(), p2.round());
        x.push_str("<x:AutoFill>False</x:AutoFill><x:AutoLine>False</x:AutoLine>");
        client_data(&mut x, c, &mut groups);
        x.push_str("</x:ClientData></v:shape>");
    }
    x
}

/// A name as an id of the old drawing format: what is no letter or digit is written out.
fn vml_name(s: &str) -> String {
    s.encode_utf16().map(|u| char::from_u32(u as u32).filter(|c| c.is_alphanumeric()).map_or_else(|| format!("_x{u:04x}_"), String::from)).collect()
}

fn object_type(kind: &str) -> &'static str {
    match kind {
        "checkbox" => "Checkbox",
        "option" => "Radio",
        "dropdown" => "Drop",
        "listbox" => "List",
        "spin" => "Spin",
        "scroll" => "Scroll",
        "label" => "Label",
        "group" => "GBox",
        _ => "Button",
    }
}

fn client_data(x: &mut String, c: &Control, groups: &mut Vec<String>) {
    let tag = |x: &mut String, t: &str, v: &str| {
        let _ = write!(x, "<x:{t}>{}</x:{t}>", xml_escape(v));
    };
    if let Some(l) = &c.link {
        tag(x, "FmlaLink", l);
    }
    if let Some(r) = &c.range {
        tag(x, "FmlaRange", r);
    }
    if let Some(m) = &c.macro_name {
        tag(x, "FmlaMacro", &if m.contains('!') { m.clone() } else { format!("[0]!{m}") });
    }
    let v = c.value.unwrap_or(0.0);
    match c.kind.as_str() {
        "checkbox" => {
            if v != 0.0 {
                tag(x, "Checked", &num(v));
            }
            x.push_str("<x:NoThreeD/>");
        }
        "option" => {
            let g = c.group.clone().unwrap_or_default();
            if !groups.contains(&g) {
                groups.push(g);
                x.push_str("<x:FirstButton/>");
            }
            if v != 0.0 {
                x.push_str("<x:Checked>1</x:Checked>");
            }
            x.push_str("<x:NoThreeD/>");
        }
        "dropdown" | "listbox" => {
            tag(x, "Sel", &num(v));
            if c.kind == "dropdown" {
                tag(x, "DropLines", &c.lines.unwrap_or(8).to_string());
                x.push_str("<x:DropStyle>Combo</x:DropStyle>");
            } else {
                x.push_str("<x:SelType>Single</x:SelType>");
            }
            x.push_str("<x:NoThreeD/>");
        }
        "spin" | "scroll" => {
            tag(x, "Val", &num(v));
            tag(x, "Min", &num(c.min.unwrap_or(0.0)));
            tag(x, "Max", &num(c.max.unwrap_or(100.0)));
            tag(x, "Inc", &num(c.step.unwrap_or(1.0)));
            if c.kind == "scroll" {
                tag(x, "Page", &num(c.page.unwrap_or(10.0)));
                if c.horizontal == Some(true) {
                    x.push_str("<x:Horiz/>");
                }
            }
        }
        "button" => x.push_str("<x:TextHAlign>Center</x:TextHAlign><x:TextVAlign>Center</x:TextVAlign>"),
        _ => {}
    }
}

/// Extra core properties (subject, keywords, description, category, status).
pub(super) fn core_extra(wb: &Workbook) -> String {
    let Some(b) = misc::book(&wb.doc) else { return String::new() };
    let mut x = String::new();
    for (k, tag) in [("subject", "dc:subject"), ("keywords", "cp:keywords"), ("description", "dc:description"), ("category", "cp:category"), ("status", "cp:contentStatus")] {
        if let Some(v) = b.props.get(k) {
            let _ = write!(x, "<{tag}>{}</{tag}>", xml_escape(v));
        }
    }
    x
}

/// Extra application properties (manager, company).
pub(super) fn app_extra(wb: &Workbook) -> String {
    let Some(b) = misc::book(&wb.doc) else { return String::new() };
    let mut x = String::new();
    for (k, tag) in [("manager", "Manager"), ("company", "Company")] {
        if let Some(v) = b.props.get(k) {
            let _ = write!(x, "<{tag}>{}</{tag}>", xml_escape(v));
        }
    }
    x
}

/// ` descr="…"` for an object with alt text.
pub(super) fn descr(extra: &serde_json::Map<String, serde_json::Value>) -> String {
    let mut x = match extra.get("alt").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        Some(a) => format!(" descr=\"{}\"", xml_escape(a)),
        None => String::new(),
    };
    if extra.get("invisible").and_then(|v| v.as_bool()) == Some(true) {
        x.push_str(" hidden=\"1\"");
    }
    x
}

/// The macro of a chart's frame.
pub(super) fn frame_macro(extra: &serde_json::Map<String, serde_json::Value>) -> String {
    extra.get("macro").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|m| xml_escape(&format!("[0]!{m}"))).unwrap_or_default()
}
