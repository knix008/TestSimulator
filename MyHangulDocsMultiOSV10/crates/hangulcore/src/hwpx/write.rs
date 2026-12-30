use super::words::{self as w, of};
use crate::hwp::text_id;
use crate::hwp::Segs;
use crate::model::*;
use crate::util::{esc, time_text};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::{Cursor, Write};
use std::sync::Arc;

const NS: &str = r#"xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history" xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:ooxmlchart="http://www.hancom.co.kr/hwpml/2016/ooxmlchart" xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0""#;
const XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>"#;
macro_rules! p { ($o:expr, $($t:tt)*) => { { let _ = write!($o, $($t)*); } } }


struct Ctx<'a> {
    doc: &'a Document,
    segs: &'a Segs,
    names: Vec<String>,
    charts: Vec<String>,
    masters: Vec<String>,
    memos: Vec<Memo>,
    fields: HashMap<u32, u32>,
}

fn color(c: u32) -> String {
    if c == NO_COLOR { "none".into() } else { color_hex(c).to_uppercase() }
}
fn mm_text(i: u8) -> String {
    format!("{} mm", LINE_WIDTHS[(i as usize).min(15)])
}
fn media(ext: &str) -> String {
    match ext { "jpg" | "jpeg" => "image/jpg".into(), "OLE" | "ole" => "application/ole".into(), "svg" => "image/svg+xml".into(), e => format!("image/{e}") }
}
fn wchar(v: u16) -> String {
    if v == 0 { String::new() } else { char::from_u32(v as u32).map_or(String::new(), |c| esc(&c.to_string())) }
}

pub fn write(doc: &Document, segs: &Segs, password: Option<&str>) -> Result<Vec<u8>, String> {
    let data = write_open(doc, segs)?;
    match password.filter(|p| !p.is_empty()) {
        Some(p) => crate::crypt::lock_package(&data, p),
        None => Ok(data),
    }
}
fn write_open(doc: &Document, segs: &Segs) -> Result<Vec<u8>, String> {
    let names = doc.bins.iter().enumerate().map(|(i, b)| format!("{}{}", if b.ext == "OLE" { "ole" } else { "image" }, i + 1)).collect();
    let mut cx = Ctx { doc, segs, names, charts: vec![], masters: vec![], memos: vec![], fields: HashMap::new() };
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    let plain = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let packed = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut put = |name: &str, data: &[u8], o| z.start_file(name, o).map_err(|e| e.to_string()).and_then(|_| z.write_all(data).map_err(|e| e.to_string()));
    // The type comes first and unpacked, so that programs can recognise the file.
    put("mimetype", b"application/hwp+zip", plain)?;
    put("version.xml", format!(r#"{XML}<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="10" xmlVersion="1.5" application="MyHangulDocs" appVersion="1, 0, 0, 0"/>"#).as_bytes(), packed)?;
    put("Contents/header.xml", header(doc, &cx).as_bytes(), packed)?;
    let mut items = String::from(r#"<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>"#);
    let mut spine = String::from(r#"<opf:itemref idref="header" linear="yes"/>"#);
    let mut rdf = String::new();
    for (i, s) in doc.sections.iter().enumerate() {
        cx.memos = s.memos.clone();
        let mut o = format!("{XML}<hs:sec {NS}>");
        for (k, q) in s.paras.iter().enumerate() {
            para(&mut o, q, &mut cx, (k == 0).then_some(s));
        }
        o += "</hs:sec>";
        put(&format!("Contents/section{i}.xml"), o.as_bytes(), packed)?;
        p!(items, r#"<opf:item id="section{i}" href="Contents/section{i}.xml" media-type="application/xml"/>"#);
        p!(spine, r#"<opf:itemref idref="section{i}" linear="yes"/>"#);
        p!(rdf, r#"<rdf:Description rdf:about=""><ns0:hasPart xmlns:ns0="http://www.hancom.co.kr/hwpml/2016/meta/pkg#" rdf:resource="Contents/section{i}.xml"/></rdf:Description><rdf:Description rdf:about="Contents/section{i}.xml"><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#SectionFile"/></rdf:Description>"#);
    }
    for (i, m) in cx.masters.iter().enumerate() {
        put(&format!("Contents/masterpage{i}.xml"), m.as_bytes(), packed)?;
        p!(items, r#"<opf:item id="masterpage{i}" href="Contents/masterpage{i}.xml" media-type="application/xml"/>"#);
    }
    for (i, c) in cx.charts.iter().enumerate() {
        put(&format!("Chart/chart{}.xml", i + 1), c.as_bytes(), packed)?;
    }
    for (i, (b, name)) in doc.bins.iter().zip(&cx.names).enumerate() {
        crate::util::progress(crate::util::Stage::Pictures, i, doc.bins.len());
        let href = format!("BinData/{name}.{}", b.ext);
        match &b.link {
            Some(l) => p!(items, r#"<opf:item id="{name}" href="{}" media-type="{}" isEmbeded="0" sub-path="{}"/>"#, esc(l), media(&b.ext), esc(l)),
            None => {
                put(&href, &b.data, packed)?;
                p!(items, r#"<opf:item id="{name}" href="{href}" media-type="{}" isEmbeded="1"/>"#, media(&b.ext));
            }
        }
    }
    for (i, (path, d)) in doc.extra.iter().filter_map(|e| Some((e.0.strip_prefix("/hwpx/")?, &e.1))).enumerate() {
        put(path, d, packed)?;
        p!(items, r#"<opf:item id="script{i}" href="{path}" media-type="application/x-javascript ;charset=utf-16"/>"#);
    }
    items += r#"<opf:item id="settings" href="settings.xml" media-type="application/xml"/>"#;
    put("settings.xml", format!(r#"{XML}<ha:HWPApplicationSetting xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>"#).as_bytes(), packed)?;
    let m = &doc.meta;
    let meta = |n: &str, v: &str| if v.is_empty() { format!(r#"<opf:meta name="{n}" content="text"/>"#) } else { format!(r#"<opf:meta name="{n}" content="text">{}</opf:meta>"#, esc(v)) };
    let all = [("creator", m.author.clone()), ("subject", m.subject.clone()), ("description", m.comments.clone()), ("lastsaveby", m.last_author.clone()), ("CreatedDate", time_text(m.created)), ("ModifiedDate", time_text(m.modified)), ("date", m.date.clone()), ("keyword", m.keywords.clone())];
    let metas: String = all.iter().map(|(n, v)| meta(n, v)).collect();
    put("Contents/content.hpf", format!(r#"{XML}<opf:package {NS} version="" unique-identifier="" id=""><opf:metadata><opf:title>{}</opf:title><opf:language>ko</opf:language>{metas}</opf:metadata><opf:manifest>{items}</opf:manifest><opf:spine>{spine}</opf:spine></opf:package>"#, esc(&m.title)).as_bytes(), packed)?;
    let text: String = doc.sections.iter().flat_map(|s| &s.paras).take(60).map(|q| q.plain() + "\r\n").collect();
    put("Preview/PrvText.txt", text.chars().take(1000).collect::<String>().as_bytes(), packed)?;
    put("META-INF/container.rdf", format!(r#"{XML}<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""><ns0:hasPart xmlns:ns0="http://www.hancom.co.kr/hwpml/2016/meta/pkg#" rdf:resource="Contents/header.xml"/></rdf:Description><rdf:Description rdf:about="Contents/header.xml"><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#HeaderFile"/></rdf:Description>{rdf}<rdf:Description rdf:about=""><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#Document"/></rdf:Description></rdf:RDF>"#).as_bytes(), packed)?;
    put("META-INF/container.xml", format!(r#"{XML}<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/><ocf:rootfile full-path="META-INF/container.rdf" media-type="application/rdf+xml"/></ocf:rootfiles></ocf:container>"#).as_bytes(), packed)?;
    put("META-INF/manifest.xml", format!(r#"{XML}<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>"#).as_bytes(), packed)?;
    Ok(z.finish().map_err(|e| e.to_string())?.into_inner())
}

fn fill(o: &mut String, f: &Fill, cx: &Ctx) {
    if f.is_none() {
        return;
    }
    let a = f.alpha;
    *o += "<hc:fillBrush>";
    if let Some(s) = &f.solid {
        let hatch = if s.pattern >= 0 { format!(r#" hatchStyle="{}""#, of(&w::HATCH, s.pattern as u32)) } else { String::new() };
        p!(o, r#"<hc:winBrush faceColor="{}" hatchColor="{}"{hatch} alpha="{a}"/>"#, color(s.back), color(s.pattern_color));
    }
    if let Some(g) = &f.grad {
        p!(o, r#"<hc:gradation type="{}" angle="{}" centerX="{}" centerY="{}" step="{}" colorNum="{}" stepCenter="{}" alpha="{a}">"#, of(&w::GRADS, g.kind as u32), g.angle, g.cx, g.cy, g.blur, g.colors.len(), g.center);
        g.colors.iter().for_each(|c| p!(o, r#"<hc:color value="{}"/>"#, color(*c)));
        *o += "</hc:gradation>";
    }
    if let Some(m) = &f.image {
        p!(o, r#"<hc:imgBrush mode="{}"><hc:img binaryItemIDRef="{}" bright="{}" contrast="{}" effect="{}" alpha="{a}"/></hc:imgBrush>"#, of(&w::IMAGE_MODES, m.mode as u32), bin(cx, m.bin), m.bright, m.contrast, of(&w::EFFECTS, m.effect as u32));
    }
    *o += "</hc:fillBrush>";
}
fn bin(cx: &Ctx, id: u16) -> String {
    (id as usize).checked_sub(1).and_then(|i| cx.names.get(i)).cloned().unwrap_or_default()
}
fn line(o: &mut String, tag: &str, l: &Line) {
    p!(o, r#"<{tag} type="{}" width="{}" color="{}"/>"#, of(&w::LINES, l.kind as u32), mm_text(l.width), color(l.color));
}

fn header(doc: &Document, cx: &Ctx) -> String {
    let i = &doc.info;
    let mut o = format!(r#"{XML}<hh:head {NS} version="1.5" secCnt="{}">"#, doc.sections.len());
    let s = i.starts.map(|v| v.max(1));
    p!(o, r#"<hh:beginNum page="{}" footnote="{}" endnote="{}" pic="{}" tbl="{}" equation="{}"/><hh:refList><hh:fontfaces itemCnt="7">"#, s[0], s[1], s[2], s[3], s[4], s[5]);
    for (l, list) in i.fonts.iter().enumerate() {
        p!(o, r#"<hh:fontface lang="{}" fontCnt="{}">"#, w::LANGS[l], list.len());
        for (n, f) in list.iter().enumerate() {
            p!(o, r#"<hh:font id="{n}" face="{}" type="{}" isEmbedded="0">"#, esc(&f.name), if f.kind == 2 { "HFT" } else { "TTF" });
            if !f.alt.is_empty() {
                p!(o, r#"<hh:substFont face="{}" type="TTF" isEmbedded="0" binaryItemIDRef=""/>"#, esc(&f.alt));
            }
            if let Some(q) = f.panose {
                let fam = ["FCAT_UNKNOWN", "FCAT_MYUNGJO", "FCAT_GOTHIC", "FCAT_SSERIF", "FCAT_BRUSHSCRIPT", "FCAT_DECORATIVE", "FCAT_NONRECTMJ", "FCAT_NONRECTGT"];
                p!(o, r#"<hh:typeInfo familyType="{}" weight="{}" proportion="{}" contrast="{}" strokeVariation="{}" armStyle="{}" letterform="{}" midline="{}" xHeight="{}"/>"#, of(&fam, q[0] as u32), q[2], q[3], q[4], q[5], q[6], q[7], q[8], q[9]);
            }
            o += "</hh:font>";
        }
        o += "</hh:fontface>";
    }
    p!(o, r#"</hh:fontfaces><hh:borderFills itemCnt="{}">"#, i.borders.len());
    for (n, b) in i.borders.iter().enumerate() {
        let slope = |v: u16| match v & 7 { 0 => "NONE", 3 => "CENTER_BELOW", 6 => "CENTER_ABOVE", 7 => "ALL", _ => "CENTER" };
        p!(o, r#"<hh:borderFill id="{}" threeD="{}" shadow="{}" centerLine="NONE" breakCellSeparateLine="0">"#, n + 1, b.attr & 1, b.attr >> 1 & 1);
        p!(o, r#"<hh:slash type="{}" Crooked="0" isCounter="0"/><hh:backSlash type="{}" Crooked="0" isCounter="0"/>"#, slope(b.attr >> 2), slope(b.attr >> 5));
        for (k, t) in ["hh:leftBorder", "hh:rightBorder", "hh:topBorder", "hh:bottomBorder"].iter().enumerate() {
            line(&mut o, t, &b.sides[k]);
        }
        line(&mut o, "hh:diagonal", &b.diag);
        fill(&mut o, &b.fill, cx);
        o += "</hh:borderFill>";
    }
    p!(o, r#"</hh:borderFills><hh:charProperties itemCnt="{}">"#, i.chars.len());
    for (n, c) in i.chars.iter().enumerate() {
        p!(o, r#"<hh:charPr id="{n}" height="{}" textColor="{}" shadeColor="{}" useFontSpace="{}" useKerning="{}" symMark="{}" borderFillIDRef="{}">"#, c.size, color(c.color), color(c.shade), c.font_space(), c.kern(), of(&w::EMPH, c.emph()), c.border);
        let mut seven = |t: &str, v: [i32; 7]| {
            p!(o, "<hh:{t}");
            for (k, a) in w::LANG_ATTRS.iter().enumerate() {
                p!(o, r#" {a}="{}""#, v[k]);
            }
            o += "/>";
        };
        seven("fontRef", c.fonts.map(|v| v as i32));
        seven("ratio", c.ratio.map(|v| v as i32));
        seven("spacing", c.spacing.map(|v| v as i32));
        seven("relSz", c.rel.map(|v| v as i32));
        seven("offset", c.offset.map(|v| v as i32));
        if c.italic() == 1 {
            o += "<hh:italic/>";
        }
        if c.bold() == 1 {
            o += "<hh:bold/>";
        }
        p!(o, r#"<hh:underline type="{}" shape="{}" color="{}"/>"#, ["NONE", "BOTTOM", "CENTER", "TOP"][c.under() as usize], of(&w::LINES, c.under_kind() + 1), color(c.under_color));
        p!(o, r#"<hh:strikeout shape="{}" color="{}"/>"#, if c.strike() > 0 { of(&w::LINES, c.strike_kind() + 1) } else { "NONE" }, color(c.strike_color));
        p!(o, r#"<hh:outline type="{}"/><hh:shadow type="{}" color="{}" offsetX="{}" offsetY="{}"/>"#, of(&w::OUTLINE, c.outline()), of(&w::SHADOW, c.shadow()), color(c.shadow_color), c.shadow_x, c.shadow_y);
        for (on, t) in [(c.emboss(), "emboss"), (c.engrave(), "engrave"), (c.sup(), "supscript"), (c.sub(), "subscript")] {
            if on == 1 {
                p!(o, "<hh:{t}/>");
            }
        }
        o += "</hh:charPr>";
    }
    p!(o, r#"</hh:charProperties><hh:tabProperties itemCnt="{}">"#, i.tabs.len());
    for (n, t) in i.tabs.iter().enumerate() {
        p!(o, r#"<hh:tabPr id="{n}" autoTabLeft="{}" autoTabRight="{}">"#, t.attr & 1, t.attr >> 1 & 1);
        for s in &t.tabs {
            let item = |at: i32, unit: &str| format!(r#"<hh:tabItem pos="{at}" type="{}" leader="{}"{unit}/>"#, of(&w::TABS, s.kind as u32), of(&w::LINES, s.leader as u32));
            p!(o, r#"<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">{}</hp:case><hp:default>{}</hp:default></hp:switch>"#, item(s.at / 2, r#" unit="HWPUNIT""#), item(s.at, ""));
        }
        o += "</hh:tabPr>";
    }
    o += "</hh:tabProperties>";
    let head = |l: &HeadLook, level: usize, start: u32, text: &str| {
        format!(
            r#"<hh:paraHead start="{start}" level="{level}" align="{}" useInstWidth="{}" autoIndent="{}" widthAdjust="{}" textOffsetType="{}" textOffset="{}" numFormat="{}" charPrIDRef="{}" checkable="0">{}</hh:paraHead>"#,
            of(&["LEFT", "CENTER", "RIGHT"], l.attr & 3), l.attr >> 2 & 1, l.attr >> 3 & 1, l.width_adjust, if l.attr & 16 != 0 { "HWPUNIT" } else { "PERCENT" }, l.distance, of(&w::NUMBERS, l.attr >> 5 & 31), l.cs, esc(text)
        )
    };
    if !i.numberings.is_empty() {
        p!(o, r#"<hh:numberings itemCnt="{}">"#, i.numberings.len());
        for (n, v) in i.numberings.iter().enumerate() {
            p!(o, r#"<hh:numbering id="{}" start="{}">"#, n + 1, v.start);
            for (k, l) in v.levels.iter().enumerate() {
                o += &head(&l.look, k + 1, l.start.max(1), &l.format);
            }
            o += "</hh:numbering>";
        }
        o += "</hh:numberings>";
    }
    if !i.bullets.is_empty() {
        p!(o, r#"<hh:bullets itemCnt="{}">"#, i.bullets.len());
        for (n, b) in i.bullets.iter().enumerate() {
            p!(o, r#"<hh:bullet id="{}" char="{}" useImage="{}">"#, n + 1, wchar(b.ch as u16), b.image.is_some() as u8);
            if let Some(m) = &b.image {
                p!(o, r#"<hc:img binaryItemIDRef="{}" bright="{}" contrast="{}" effect="REAL_PIC" alpha="0"/>"#, bin(cx, m.bin), m.bright, m.contrast);
            }
            o += &head(&b.look, 0, 0, "").replace(" start=\"0\"", "");
            o += "</hh:bullet>";
        }
        o += "</hh:bullets>";
    }
    p!(o, r#"<hh:paraProperties itemCnt="{}">"#, i.paras.len());
    for (n, q) in i.paras.iter().enumerate() {
        p!(o, r#"<hh:paraPr id="{n}" tabPrIDRef="{}" condense="{}" fontLineHeight="{}" snapToGrid="{}" suppressLineNumbers="0" checked="0">"#, q.tab, q.squeeze(), q.font_height(), q.grid());
        p!(o, r#"<hh:align horizontal="{}" vertical="{}"/><hh:heading type="{}" idRef="{}" level="{}"/>"#, of(&w::ALIGN, q.align()), of(&w::VALIGN_TEXT, q.valign()), of(&w::HEAD, q.head()), q.numbering, q.level());
        p!(o, r#"<hh:breakSetting breakLatinWord="{}" breakNonLatinWord="{}" widowOrphan="{}" keepWithNext="{}" keepLines="{}" pageBreakBefore="{}" lineWrap="{}"/>"#,
            of(&w::LATIN_BREAK, q.latin_break()), if q.hangul_break() == 1 { "BREAK_WORD" } else { "KEEP_WORD" }, q.widow(), q.keep_next(), q.keep_lines(), q.page_before(), if q.one_line() > 0 { "SQUEEZE" } else { "BREAK" });
        p!(o, r#"<hh:autoSpacing eAsianEng="{}" eAsianNum="{}"/>"#, q.auto_latin(), q.auto_digit());
        let body = |d: i32| {
            let u = |t: &str, v: i32| format!(r#"<hc:{t} value="{}" unit="HWPUNIT"/>"#, v / d);
            format!(r#"<hh:margin>{}{}{}{}{}</hh:margin><hh:lineSpacing type="{}" value="{}" unit="HWPUNIT"/>"#, u("intent", q.indent), u("left", q.left), u("right", q.right), u("prev", q.before), u("next", q.after),
                of(&w::SPACING, q.spacing_kind()), if q.spacing_kind() == 0 { q.spacing } else { q.spacing / d })
        };
        p!(o, r#"<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">{}</hp:case><hp:default>{}</hp:default></hp:switch>"#, body(2), body(1));
        p!(o, r#"<hh:border borderFillIDRef="{}" offsetLeft="{}" offsetRight="{}" offsetTop="{}" offsetBottom="{}" connect="{}" ignoreMargin="{}"/></hh:paraPr>"#, q.border, q.pad[0], q.pad[1], q.pad[2], q.pad[3], q.join_border(), q.border_margin());
    }
    p!(o, r#"</hh:paraProperties><hh:styles itemCnt="{}">"#, i.styles.len());
    for (n, s) in i.styles.iter().enumerate() {
        p!(o, r#"<hh:style id="{n}" type="{}" name="{}" engName="{}" paraPrIDRef="{}" charPrIDRef="{}" nextStyleIDRef="{}" langID="{}" lockForm="0"/>"#, if s.kind == 1 { "CHAR" } else { "PARA" }, esc(&s.name), esc(&s.name_en), s.ps, s.cs, s.next, s.lang);
    }
    let compat = ["HWP201X", "HWP200X", "MS_WORD"][(i.compat as usize).min(2)];
    o += "</hh:styles>";
    let known = || i.changes.iter().enumerate().filter(|(_, c)| c.kind == 16 || c.kind == 17);
    if known().next().is_some() {
        let authors = i.change_authors();
        p!(o, r#"<hh:trackChanges itemCnt="{}">"#, known().count());
        for (n, c) in known() {
            p!(o, r#"<hh:trackChange type="{}" date="{}" authorID="{}" hide="0" id="{}"/>"#, if c.kind == 16 { "Insert" } else { "Delete" }, crate::util::time_text(c.date), authors.iter().position(|a| *a == c.author).unwrap_or(0) + 1, n + 1);
        }
        p!(o, r#"</hh:trackChanges><hh:trackChangeAuthors itemCnt="{}">"#, authors.len());
        for (n, a) in authors.iter().enumerate() {
            p!(o, r##"<hh:trackChangeAuthor name="{}" mark="1" color="#FF0000" id="{}"/>"##, esc(a), n + 1);
        }
        o += "</hh:trackChangeAuthors>";
    }
    p!(o, r#"</hh:refList><hh:compatibleDocument targetProgram="{compat}"><hh:layoutCompatibility/></hh:compatibleDocument><hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption><hh:trackchageConfig flags="56"/></hh:head>"#);
    o
}

// ---------------------------------------------------------------------------------------------------------------

fn sub(o: &mut String, paras: &[Arc<Para>], attr: u32, size: (i32, i32), cx: &mut Ctx) {
    p!(o, r#"<hp:subList id="" textDirection="{}" lineWrap="{}" vertAlign="{}" linkListIDRef="0" linkListNextIDRef="0" textWidth="{}" textHeight="{}" hasTextRef="0" hasNumRef="0">"#,
        ["HORIZONTAL", "VERTICAL", "VERTICALALL"][(attr as usize & 7).min(2)], of(&["BREAK", "SQUEEZE", "KEEP"], attr >> 3 & 3), of(&w::VALIGN, attr >> 5 & 3), size.0, size.1);
    paras.iter().for_each(|q| para(o, q, cx, None));
    *o += "</hp:subList>";
}

fn para(o: &mut String, q: &Para, cx: &mut Ctx, sec: Option<&Section>) {
    p!(o, r#"<hp:p id="0" paraPrIDRef="{}" styleIDRef="{}" pageBreak="{}" columnBreak="{}" merged="0">"#, q.ps, q.style, q.brk >> 2 & 1, q.brk >> 3 & 1);
    if let Some(s) = sec {
        p!(o, r#"<hp:run charPrIDRef="{}">"#, q.cs_at(0));
        section_def(o, s, cx);
        *o += "<hp:ctrl>";
        columns(o, &s.cols);
        *o += "</hp:ctrl></hp:run>";
    }
    let mut run: Option<u32> = None;
    let mut text = false;
    let mut n = 0;
    let pens: Vec<&Mark> = q.marks.iter().filter(|m| m.kind == 2 && m.to > m.from).collect();
    let known: Vec<&Mark> = q.marks.iter().filter(|m| (m.kind == 16 || m.kind == 17) && m.to > m.from && m.data > 0).collect();
    let word = |m: &Mark| if m.kind == 16 { "insert" } else { "delete" };
    let end_text = |o: &mut String, text: &mut bool| {
        if std::mem::take(text) {
            *o += "</hp:t>";
        }
    };
    let begin_text = |o: &mut String, text: &mut bool| {
        if !std::mem::replace(text, true) {
            *o += "<hp:t>";
        }
    };
    for (i, u) in q.text.iter().enumerate() {
        if run != Some(u.cs) {
            end_text(o, &mut text);
            if run.is_some() {
                *o += "</hp:run>";
            }
            p!(o, r#"<hp:run charPrIDRef="{}">"#, u.cs);
            run = Some(u.cs);
        }
        for m in known.iter().rev().filter(|m| m.to == i) {
            begin_text(o, &mut text);
            p!(o, r#"<hp:{}End Id="{}" TcId="{}" paraend="0"/>"#, word(m), m.data, m.data);
        }
        for m in known.iter().filter(|m| m.from == i) {
            begin_text(o, &mut text);
            p!(o, r#"<hp:{}Begin Id="{}" TcId="{}"/>"#, word(m), m.data, m.data);
        }
        for m in &pens {
            if m.to == i {
                begin_text(o, &mut text);
                *o += "<hp:markpenEnd/>";
            }
            if m.from == i {
                begin_text(o, &mut text);
                p!(o, r#"<hp:markpenBegin color="{}"/>"#, color(m.data));
            }
        }
        if u.c == OBJ {
            end_text(o, &mut text);
            if let Some(c) = q.ctrls.get(n) {
                ctrl(o, c, cx);
            }
            n += 1;
            continue;
        }
        begin_text(o, &mut text);
        match u.c {
            TAB => *o += r#"<hp:tab width="4000" leader="0" type="1"/>"#,
            LINE => *o += "<hp:lineBreak/>",
            HYPHEN => *o += "<hp:hypen/>",
            NBSP => *o += "<hp:nbSpace/>",
            FWSP => *o += "<hp:fwSpace/>",
            '&' => *o += "&amp;",
            '<' => *o += "&lt;",
            '>' => *o += "&gt;",
            c if (c as u32) < 32 || c == '\u{FFFE}' || c == '\u{FFFF}' => {}
            c => o.push(c),
        }
    }
    for m in known.iter().rev().filter(|m| m.to >= q.text.len()) {
        begin_text(o, &mut text);
        p!(o, r#"<hp:{}End Id="{}" TcId="{}" paraend="0"/>"#, word(m), m.data, m.data);
    }
    if pens.iter().any(|m| m.to >= q.text.len()) {
        begin_text(o, &mut text);
        *o += "<hp:markpenEnd/>";
    }
    end_text(o, &mut text);
    if run.is_some() {
        *o += "</hp:run>";
    }
    if run.is_none() || q.text.last().is_some_and(|u| u.cs != q.end_cs) {
        p!(o, r#"<hp:run charPrIDRef="{}"/>"#, q.end_cs);
    }
    if let Some(s) = cx.segs.get(&q.rev).filter(|s| !s.is_empty()) {
        // Positions count 16-bit units here too, a control being eight of them.
        let mut at = vec![0usize];
        let first = if sec.is_some() { 16 } else { 0 };
        q.text.iter().for_each(|u| at.push(at.last().unwrap() + if u.c == OBJ || u.c == TAB { 8 } else { u.c.len_utf16() }));
        *o += "<hp:linesegarray>";
        for g in s {
            let pos = if g[0] == 0 { 0 } else { first + at.get(g[0] as usize).copied().unwrap_or(0) };
            p!(o, r#"<hp:lineseg textpos="{pos}" vertpos="{}" vertsize="{}" textheight="{}" baseline="{}" spacing="{}" horzpos="{}" horzsize="{}" flags="{}"/>"#, g[1], g[2], g[3], g[4], g[5], g[6], g[7], g[8]);
        }
        *o += "</hp:linesegarray>";
    }
    *o += "</hp:p>";
}

fn columns(o: &mut String, c: &ColumnDef) {
    p!(o, r#"<hp:colPr id="" type="{}" layout="{}" colCount="{}" sameSz="{}" sameGap="{}">"#, of(&w::COLUMN_KINDS, c.kind()), of(&w::COLUMN_DIR, c.dir()), c.count().max(1), c.same(), c.gap);
    if c.line.kind > 0 {
        line(o, "hp:colLine", &c.line);
    }
    if c.same() == 0 {
        c.widths.iter().for_each(|s| p!(o, r#"<hp:colSz width="{}" gap="{}"/>"#, s.0, s.1));
    }
    *o += "</hp:colPr>";
}

fn section_def(o: &mut String, s: &Section, cx: &mut Ctx) {
    let d = &s.def;
    let a = |bit: u32| d.attr >> bit & 1;
    p!(o, r#"<hp:secPr id="" textDirection="{}" spaceColumns="{}" tabStop="{}" tabStopVal="{}" tabStopUnit="HWPUNIT" outlineShapeIDRef="{}" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="{}">"#, if a(16) == 1 { "VERTICAL" } else { "HORIZONTAL" }, d.col_gap, d.tab, d.tab / 2, d.numbering, d.masters.len());
    p!(o, r#"<hp:grid lineGrid="{}" charGrid="{}" wonggojiFormat="0"/><hp:startNum pageStartsOn="{}" page="{}" pic="{}" tbl="{}" equation="{}"/>"#, d.grid_v, d.grid_h, of(&w::APPLY, d.attr >> 20 & 3), d.starts[0], d.starts[1], d.starts[2], d.starts[3]);
    let show = |first: u32, hide: u32| if a(first) == 1 { "SHOW_FIRST" } else if a(hide) == 1 { "HIDE_FIRST" } else { "SHOW_ALL" };
    p!(o, r#"<hp:visibility hideFirstHeader="{}" hideFirstFooter="{}" hideFirstMasterPage="{}" border="{}" fill="{}" hideFirstPageNum="{}" hideFirstEmptyLine="{}" showLineNumber="0"/><hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>"#, a(0), a(1), a(2), show(8, 3), show(9, 4), a(5), a(19));
    let g = &d.page;
    p!(o, r#"<hp:pagePr landscape="{}" width="{}" height="{}" gutterType="{}"><hp:margin header="{}" footer="{}" gutter="{}" left="{}" right="{}" top="{}" bottom="{}"/></hp:pagePr>"#, if g.attr & 1 == 1 { "NARROWLY" } else { "WIDELY" }, g.w, g.h, of(&["LEFT_ONLY", "LEFT_RIGHT", "TOP_BOTTOM"], g.attr >> 1 & 3), g.header, g.footer, g.gutter, g.left, g.right, g.top, g.bottom);
    for (tag, n, places) in [("footNotePr", &d.footnote, ["EACH_COLUMN", "MERGED_COLUMN", "RIGHT_MOST_COLUMN"]), ("endNotePr", &d.endnote, ["END_OF_DOCUMENT", "END_OF_SECTION", "END_OF_DOCUMENT"])] {
        p!(o, r#"<hp:{tag}><hp:autoNumFormat type="{}" userChar="{}" prefixChar="{}" suffixChar="{}" supscript="{}"/>"#, of(&w::NUMBERS, n.attr & 255), wchar(n.user), wchar(n.before), wchar(n.after), n.attr >> 12 & 1);
        p!(o, r#"<hp:noteLine length="{}" type="{}" width="{}" color="{}"/>"#, n.line_len, of(&w::LINES, n.line.kind as u32), mm_text(n.line.width), color(n.line.color));
        p!(o, r#"<hp:noteSpacing betweenNotes="{}" belowLine="{}" aboveLine="{}"/><hp:numbering type="{}" newNum="{}"/><hp:placement place="{}" beneathText="{}"/></hp:{tag}>"#, n.gap_between, n.gap_below, n.gap_above, of(&["CONTINUOUS", "ON_SECTION", "ON_PAGE"], n.attr >> 10 & 3), n.start.max(1), places[(n.attr as usize >> 8 & 3).min(2)], n.attr >> 13 & 1);
    }
    for (b, t) in d.borders.iter().zip(w::APPLY) {
        p!(o, r#"<hp:pageBorderFill type="{t}" borderFillIDRef="{}" textBorder="{}" headerInside="{}" footerInside="{}" fillArea="{}"><hp:offset left="{}" right="{}" top="{}" bottom="{}"/></hp:pageBorderFill>"#, b.border.max(1), if b.attr & 1 == 1 { "CONTENT" } else { "PAPER" }, b.attr >> 1 & 1, b.attr >> 2 & 1, of(&["PAPER", "PAGE", "BORDER"], b.attr >> 3 & 3), b.gap[0], b.gap[1], b.gap[2], b.gap[3]);
    }
    for m in &d.masters {
        let n = cx.masters.len();
        cx.masters.push(String::new());
        let mut x = format!(r#"{XML}<masterPage {NS} id="masterpage{n}" type="{}" pageNumber="{}" pageDuplicate="{}" pageFront="0">"#, of(&w::MASTER, m.apply as u32), m.page, m.over as u8);
        sub(&mut x, &m.paras, 0, (m.w, m.h), cx);
        x += "</masterPage>";
        cx.masters[n] = x;
        p!(o, r#"<hp:masterPage idRef="masterpage{n}"/>"#);
    }
    *o += "</hp:secPr>";
}

fn ctrl(o: &mut String, c: &Ctrl, cx: &mut Ctx) {
    let num = |kind: u8| of(&w::NUM_KINDS, kind as u32);
    match c {
        Ctrl::Table(t) => return table(o, t, cx),
        Ctrl::Shape(s) => return comp(o, &s.comp, Some(s), cx),
        Ctrl::Equation(e) => {
            p!(o, r#"<hp:equation {} version="{}" baseLine="{}" textColor="{}" baseUnit="{}" lineMode="{}" font="{}">"#, object_attrs(&e.common), esc(if e.version.is_empty() { "Equation Version 60" } else { &e.version }), e.baseline, color(e.color), e.size, if e.attr & 1 == 1 { "LINE" } else { "CHAR" }, esc(if e.font.is_empty() { "HancomEQN" } else { &e.font }));
            place(o, &e.common);
            caption(o, &e.caption, cx);
            p!(o, "<hp:script xml:space=\"preserve\">{}</hp:script></hp:equation>", esc(&e.script));
            return;
        }
        Ctrl::Form(f) => return form(o, f),
        Ctrl::Overlap { text, frame, size, spread, css } => {
            p!(o, r#"<hp:compose circleType="{}" charSz="{size}" composeType="{}" charPrCnt="{}" composeText="{}">"#, of(&w::COMPOSE, *frame as u32), if *spread == 1 { "OVERLAP" } else { "SPREAD" }, css.len(), esc(text));
            css.iter().for_each(|c| p!(o, r#"<hp:charPr prIDRef="{c}"/>"#));
            *o += "</hp:compose>";
            return;
        }
        Ctrl::Ruby { base, note, pos, ratio, style, align } => {
            p!(o, r#"<hp:dutmal posType="{}" szRatio="{ratio}" option="0" styleIDRef="{style}" align="{}"><hp:mainText>{}</hp:mainText><hp:subText>{}</hp:subText></hp:dutmal>"#, of(&["TOP", "BOTTOM", "CENTER"], *pos as u32), of(&w::ALIGN, *align as u32), esc(base), esc(note));
            return;
        }
        _ => {}
    }
    *o += "<hp:ctrl>";
    match c {
        Ctrl::Columns(c) => columns(o, c),
        Ctrl::Header { foot, apply, paras } => {
            let t = if *foot { "footer" } else { "header" };
            p!(o, r#"<hp:{t} id="{}" applyPageType="{}">"#, next_rev(), of(&w::APPLY, *apply as u32));
            sub(o, paras, if *foot { 2 << 5 } else { 0 }, (42520, 4252), cx);
            p!(o, "</hp:{t}>");
        }
        Ctrl::Note { end, num, paras } => {
            let t = if *end { "endNote" } else { "footNote" };
            p!(o, r#"<hp:{t} number="{num}" suffixChar="41" instId="{}">"#, next_rev());
            sub(o, paras, 0, (0, 0), cx);
            p!(o, "</hp:{t}>");
        }
        Ctrl::Hidden(paras) => {
            *o += "<hp:hiddenComment>";
            sub(o, paras, 0, (0, 0), cx);
            *o += "</hp:hiddenComment>";
        }
        Ctrl::AutoNum { kind, fmt, sup, num: n, before, after } => p!(o, r#"<hp:autoNum num="{n}" numType="{}"><hp:autoNumFormat type="{}" userChar="" prefixChar="{}" suffixChar="{}" supscript="{}"/></hp:autoNum>"#, num(*kind), of(&w::NUMBERS, *fmt as u32), wchar(*before), wchar(*after), *sup as u8),
        Ctrl::NewNum { kind, num: n } => p!(o, r#"<hp:newNum num="{n}" numType="{}"/>"#, num(*kind)),
        Ctrl::PageHide(v) => {
            *o += "<hp:pageHiding";
            for (i, k) in ["hideHeader", "hideFooter", "hideMasterPage", "hideBorder", "hideFill", "hidePageNum"].iter().enumerate() {
                p!(o, r#" {k}="{}""#, v >> i & 1);
            }
            *o += "/>";
        }
        Ctrl::PageNum { fmt, pos, dash, .. } => p!(o, r#"<hp:pageNum pos="{}" formatType="{}" sideChar="{}"/>"#, of(&w::PAGE_POS, *pos as u32), of(&w::NUMBERS, *fmt as u32), wchar(*dash)),
        Ctrl::PageOdd(v) => p!(o, r#"<hp:pageNumCtrl pageStartsOn="{}"/>"#, of(&w::APPLY, *v)),
        Ctrl::Bookmark(n) => p!(o, r#"<hp:bookmark name="{}"/>"#, esc(n)),
        Ctrl::IndexMark(a, b) => p!(o, "<hp:indexmark><hp:firstKey>{}</hp:firstKey><hp:secondKey>{}</hp:secondKey></hp:indexmark>", esc(a), esc(b)),
        Ctrl::Field(f) => {
            let ty = w::FIELDS.iter().find(|k| k.0 == f.kind).map_or("CROSSREF", |k| k.1);
            let kind = text_id(&f.kind);
            cx.fields.insert(f.id, kind);
            p!(o, r#"<hp:fieldBegin id="{}" type="{ty}" name="{}" editable="{}" dirty="0" zorder="-1" fieldid="{kind}">"#, f.id, esc(&f.name), f.attr & 1);
            let memo = cx.memos.iter().find(|m| f.kind == "%%me" && m.id == f.memo).cloned();
            let mut list = vec![format!(r#"<hp:integerParam name="Prop">{}</hp:integerParam>"#, f.attr)];
            if !f.command.is_empty() {
                list.push(format!(r#"<hp:stringParam name="Command" xml:space="preserve">{}</hp:stringParam>"#, esc(&f.command)));
            }
            if let Some(m) = &memo {
                list.push(format!(r#"<hp:integerParam name="Number">{}</hp:integerParam>"#, m.id));
                list.push(format!(r#"<hp:stringParam name="Author">{}</hp:stringParam>"#, esc(&m.author)));
                list.push(format!(r#"<hp:stringParam name="CreateDateTime">{}</hp:stringParam>"#, esc(&m.date)));
            }
            p!(o, r#"<hp:parameters cnt="{}" name="">{}</hp:parameters>"#, list.len(), list.concat());
            if let Some(m) = memo {
                sub(o, &m.paras, 0, (0, 0), cx);
            }
            *o += "</hp:fieldBegin>";
        }
        Ctrl::FieldEnd(id) => {
            let kind = cx.fields.get(id).copied().unwrap_or(0);
            p!(o, r#"<hp:fieldEnd beginIDRef="{id}" fieldid="{kind}"/>"#);
        }
        _ => {}
    }
    *o += "</hp:ctrl>";
}

fn object_attrs(c: &ObjCommon) -> String {
    format!(r#"id="{}" zOrder="{}" numberingType="{}" textWrap="{}" textFlow="{}" lock="0" dropcapstyle="None""#, c.id, c.z, of(&w::NUMBERING, c.number()), of(&w::WRAP, c.wrap()), of(&w::SIDE, c.side()))
}
fn place(o: &mut String, c: &ObjCommon) {
    p!(o, r#"<hp:sz width="{}" widthRelTo="{}" height="{}" heightRelTo="{}" protect="{}"/>"#, c.w, of(&w::WREL, c.wcrit().min(4)), c.h, of(&w::HEIGHT_REL, c.hcrit().min(2)), c.protect());
    p!(o, r#"<hp:pos treatAsChar="{}" affectLSpacing="{}" flowWithText="{}" allowOverlap="{}" holdAnchorAndSO="{}" vertRelTo="{}" horzRelTo="{}" vertAlign="{}" horzAlign="{}" vertOffset="{}" horzOffset="{}"/>"#,
        c.inline(), c.affects_line(), c.inside(), c.overlap(), (c.no_split != 0) as u8, of(&w::VREL, c.vrel()), of(&w::HREL, c.hrel()), of(&w::VALIGN, c.valign()), of(&w::HALIGN, c.halign()), c.y, c.x);
    p!(o, r#"<hp:outMargin left="{}" right="{}" top="{}" bottom="{}"/>"#, c.margin[0], c.margin[1], c.margin[2], c.margin[3]);
}
fn caption(o: &mut String, c: &Option<Caption>, cx: &mut Ctx) {
    if let Some(c) = c {
        p!(o, r#"<hp:caption side="{}" fullSz="{}" width="{}" gap="{}" lastWidth="{}">"#, of(&w::CAPTION, c.side as u32), c.full as u8, c.width, c.gap, c.max);
        sub(o, &c.paras, 0, (0, 0), cx);
        *o += "</hp:caption>";
    }
}

fn table(o: &mut String, t: &Table, cx: &mut Ctx) {
    p!(o, r#"<hp:tbl {} pageBreak="{}" repeatHeader="{}" rowCnt="{}" colCnt="{}" cellSpacing="{}" borderFillIDRef="{}" noAdjust="0">"#, object_attrs(&t.common), of(&w::TABLE_SPLIT, t.split()), t.repeat() as u8, t.rows, t.cols, t.gap, t.border.max(1));
    place(o, &t.common);
    caption(o, &t.caption, cx);
    if !t.common.desc.is_empty() {
        p!(o, "<hp:shapeComment>{}</hp:shapeComment>", esc(&t.common.desc));
    }
    p!(o, r#"<hp:inMargin left="{}" right="{}" top="{}" bottom="{}"/>"#, t.pad[0], t.pad[1], t.pad[2], t.pad[3]);
    if !t.zones.is_empty() {
        *o += "<hp:cellzoneList>";
        t.zones.iter().for_each(|z| p!(o, r#"<hp:cellzone startRowAddr="{}" startColAddr="{}" endRowAddr="{}" endColAddr="{}" borderFillIDRef="{}"/>"#, z.r0, z.c0, z.r1, z.c1, z.border));
        *o += "</hp:cellzoneList>";
    }
    for r in 0..t.rows {
        *o += "<hp:tr>";
        for c in t.cells.iter().filter(|c| c.row == r) {
            p!(o, r#"<hp:tc name="{}" header="{}" hasMargin="{}" protect="{}" editable="{}" dirty="0" borderFillIDRef="{}">"#, esc(&c.name), c.title(), c.own_pad(), c.protect(), c.editable(), c.border.max(1));
            sub(o, &c.paras, c.attr, (0, 0), cx);
            p!(o, r#"<hp:cellAddr colAddr="{}" rowAddr="{}"/><hp:cellSpan colSpan="{}" rowSpan="{}"/><hp:cellSz width="{}" height="{}"/><hp:cellMargin left="{}" right="{}" top="{}" bottom="{}"/></hp:tc>"#, c.col, c.row, c.cs, c.rs, c.w, c.h, c.pad[0], c.pad[1], c.pad[2], c.pad[3]);
        }
        *o += "</hp:tr>";
    }
    *o += "</hp:tbl>";
}

fn form(o: &mut String, f: &Form) {
    let tag = w::FORMS.iter().find(|k| k.0 == f.kind).map_or("edit", |k| k.1);
    p!(o, "<hp:{tag} {}", object_attrs(&f.common));
    for (bin, xml, ty) in w::FORM_PROPS {
        let Some(v) = f.props.iter().find(|q| q.0 == bin).map(|q| &q.2) else { continue };
        let v = match (bin, ty) {
            ("Value", _) => if v == "1" { "CHECKED".into() } else { "UNCHECKED".into() },
            ("Text", _) if f.kind != "cbx" => continue,
            ("ForeColor" | "BackColor", _) => color(v.parse::<i64>().unwrap_or(0) as u32 & 0xFF_FFFF),
            _ => esc(v),
        };
        p!(o, r#" {xml}="{v}""#);
    }
    *o += "><hp:formCharPr charPrIDRef=\"0\" followContext=\"0\" autoSz=\"0\" wordWrap=\"0\"/>";
    if f.kind == "edt" {
        p!(o, "<hp:text>{}</hp:text>", esc(f.get("Text")));
    }
    for i in f.props.iter().filter(|q| q.0 == "Item") {
        p!(o, r#"<hp:listItem displayText="{0}" value="{0}"/>"#, esc(&i.2));
    }
    place(o, &f.common);
    p!(o, "</hp:{tag}>");
}

fn matrix(o: &mut String, tag: &str, m: &[f64; 6]) {
    p!(o, r#"<hc:{tag} e1="{}" e2="{}" e3="{}" e4="{}" e5="{}" e6="{}"/>"#, m[0], m[1], m[2], m[3], m[4], m[5]);
}

fn comp(o: &mut String, c: &Comp, top: Option<&Shape>, cx: &mut Ctx) {
    let blank = ObjCommon::default();
    let common = top.map_or(&blank, |s| &s.common);
    if let Geom::Ole { chart: Some(ch), .. } = &c.geom {
        // A chart is an object of its own; inside a group it becomes shapes.
        if top.is_none() {
            return comp(o, &crate::chart::shapes(ch, c.w, c.h, cx.doc), None, cx);
        }
        cx.charts.push(crate::chart::to_xml(ch));
        p!(o, r#"<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/ooxmlchart"><hp:chart {} chartIDRef="Chart/chart{}.xml">"#, object_attrs(common), cx.charts.len());
        place(o, common);
        caption(o, &top.and_then(|s| s.caption.clone()), cx);
        *o += "</hp:chart></hp:case><hp:default>";
        comp(o, &crate::chart::shapes(ch, c.w, c.h, cx.doc), top, cx);
        *o += "</hp:default></hp:switch>";
        return;
    }
    let tag = match &c.geom {
        Geom::Line { .. } => "line",
        Geom::Rect { .. } => "rect",
        Geom::Ellipse { .. } => "ellipse",
        Geom::Arc { .. } => "arc",
        Geom::Polygon(_) => "polygon",
        Geom::Curve(..) => "curve",
        Geom::Picture(_) => "pic",
        Geom::Ole { .. } => "ole",
        Geom::Group(_) => "container",
        Geom::TextArt(_) => "textart",
        Geom::Unknown { .. } => return,
    };
    p!(o, r#"<hp:{tag} {} href="{}" groupLevel="{}" instid="{}""#, object_attrs(common), esc(c.link.as_deref().unwrap_or("")), c.level, next_rev());
    match &c.geom {
        Geom::Line { attr, .. } => p!(o, r#" isReverseHV="{attr}""#),
        Geom::Rect { round, .. } => p!(o, r#" ratio="{round}""#),
        Geom::Ellipse { attr, .. } => p!(o, r#" intervalDirty="{}" hasArcPr="{}" arcType="{}""#, attr & 1, attr >> 1 & 1, of(&w::ARC, attr >> 2 & 255)),
        Geom::Arc { kind, .. } => p!(o, r#" type="{}""#, of(&w::ARC, *kind as u32)),
        Geom::Picture(_) => *o += r#" reverse="0""#,
        Geom::Ole { bin: b, .. } => p!(o, r#" objectType="UNKNOWN" binaryItemIDRef="{}" hasMoniker="0" drawAspect="CONTENT" eqBaseLine="0""#, bin(cx, *b)),
        Geom::TextArt(t) => p!(o, r#" text="{}""#, esc(&t.text)),
        _ => {}
    }
    p!(o, r#"><hp:offset x="{}" y="{}"/><hp:orgSz width="{}" height="{}"/><hp:curSz width="{}" height="{}"/>"#, c.x, c.y, c.ow, c.oh, c.w, c.h);
    p!(o, r#"<hp:flip horizontal="{}" vertical="{}"/><hp:rotationInfo angle="{}" centerX="{}" centerY="{}" rotateimage="1"/><hp:renderingInfo>"#, c.flip & 1, c.flip >> 1 & 1, c.angle, c.cx, c.cy);
    matrix(o, "transMatrix", if c.trans == [0.0; 6] { &IDENTITY } else { &c.trans });
    if c.mats.is_empty() {
        matrix(o, "scaMatrix", &[c.w as f64 / c.ow.max(1) as f64, 0.0, 0.0, 0.0, c.h as f64 / c.oh.max(1) as f64, 0.0]);
        matrix(o, "rotMatrix", &IDENTITY);
    }
    for (s, r) in &c.mats {
        matrix(o, "scaMatrix", s);
        matrix(o, "rotMatrix", r);
    }
    *o += "</hp:renderingInfo>";
    if !matches!(c.geom, Geom::Group(_)) {
        let l = &c.line;
        let arrow = |v: u32| (match v { 7 => "EMPTY_DIAMOND", 8 => "EMPTY_CIRCLE", 9 => "EMPTY_BOX", v => of(&w::ARROWS, v) }, (v >= 7) as u8);
        let ((hs, hf), (ts, tf)) = (arrow(l.start()), arrow(l.end()));
        p!(o, r#"<hp:lineShape color="{}" width="{}" style="{}" endCap="{}" headStyle="{hs}" tailStyle="{ts}" headfill="{hf}" tailfill="{tf}" headSz="{}" tailSz="{}" outlineStyle="{}" alpha="0"/>"#,
            color(l.color), l.width, of(&w::LINES, l.kind()), if l.attr & 64 != 0 { "FLAT" } else { "ROUND" }, of(&w::SIZES, l.start_size()), of(&w::SIZES, l.end_size()), of(&["NORMAL", "OUTER", "INNER"], l.outline as u32));
        if !matches!(c.geom, Geom::Picture(_) | Geom::Ole { .. }) {
            fill(o, &c.fill, cx);
            let kinds = ["NONE", "PARELLEL_LEFTTOP", "PARELLEL_RIGHTTOP", "PARELLEL_LEFTBOTTOM", "PARELLEL_RIGHTBOTTOM"];
            p!(o, r#"<hp:shadow type="{}" color="{}" offsetX="{}" offsetY="{}" alpha="{}"/>"#, of(&kinds, c.shadow.kind), color(c.shadow.color), c.shadow.x, c.shadow.y, c.shadow.alpha);
        }
    }
    if let Some(t) = &c.text {
        p!(o, r#"<hp:drawText lastWidth="{}" name="{}" editable="0">"#, t.max, esc(&t.name));
        sub(o, &t.paras, t.attr, (0, 0), cx);
        p!(o, r#"<hp:textMargin left="{}" right="{}" top="{}" bottom="{}"/></hp:drawText>"#, t.pad[0], t.pad[1], t.pad[2], t.pad[3]);
    }
    let pt = |o: &mut String, tag: &str, v: (i32, i32)| p!(o, r#"<hc:{tag} x="{}" y="{}"/>"#, v.0, v.1);
    match &c.geom {
        Geom::Line { a, b, .. } => {
            pt(o, "startPt", *a);
            pt(o, "endPt", *b);
        }
        Geom::Rect { pts, .. } => pts.iter().zip(["pt0", "pt1", "pt2", "pt3"]).for_each(|(v, t)| pt(o, t, *v)),
        Geom::Ellipse { c, a, b, s, e, s2, e2, .. } => [("center", c), ("ax1", a), ("ax2", b), ("start1", s), ("end1", e), ("start2", s2), ("end2", e2)].iter().for_each(|(t, v)| pt(o, t, **v)),
        Geom::Arc { c, a, b, .. } => [("center", c), ("ax1", a), ("ax2", b)].iter().for_each(|(t, v)| pt(o, t, **v)),
        Geom::Polygon(v) => v.iter().for_each(|v| pt(o, "pt", *v)),
        Geom::Curve(v, k) => v.windows(2).enumerate().for_each(|(i, s)| p!(o, r#"<hp:seg type="{}" x1="{}" y1="{}" x2="{}" y2="{}"/>"#, if k.get(i) == Some(&0) { "LINE" } else { "CURVE" }, s[0].0, s[0].1, s[1].0, s[1].1)),
        Geom::Picture(q) => {
            *o += "<hp:imgRect>";
            q.pts.iter().zip(["pt0", "pt1", "pt2", "pt3"]).for_each(|(v, t)| pt(o, t, *v));
            p!(o, r#"</hp:imgRect><hp:imgClip left="{}" right="{}" top="{}" bottom="{}"/><hp:inMargin left="{}" right="{}" top="{}" bottom="{}"/><hp:imgDim dimwidth="{}" dimheight="{}"/>"#, q.crop[0], q.crop[2], q.crop[1], q.crop[3], q.pad[0], q.pad[1], q.pad[2], q.pad[3], q.size.0, q.size.1);
            p!(o, r#"<hc:img binaryItemIDRef="{}" bright="{}" contrast="{}" effect="{}" alpha="{}"/><hp:effects/>"#, bin(cx, q.bin), q.bright, q.contrast, of(&w::EFFECTS, q.effect as u32), q.alpha);
        }
        Geom::Ole { w, h, .. } => p!(o, r#"<hc:extent x="{w}" y="{h}"/>"#),
        Geom::Group(g) => g.iter().for_each(|q| comp(o, q, None, cx)),
        Geom::TextArt(t) => {
            for (tag, v) in ["pt0", "pt1", "pt2", "pt3"].iter().zip([(0, 0), (c.ow, 0), (c.ow, c.oh), (0, c.oh)]) {
                pt(o, tag, v);
            }
            p!(o, r#"<hp:textartPr fontName="{}" fontStyle="{}" fontType="TTF" textShape="{}" lineSpacing="{}" charSpacing="{}" align="{}"><hp:shadow type="NONE" color="none" offsetX="0" offsetY="0" alpha="0"/></hp:textartPr>"#, esc(&t.font), esc(if t.style.is_empty() { "보통" } else { &t.style }), crate::textart::name_of(t.shape), t.line_space, t.char_space, of(&["LEFT", "RIGHT", "CENTER", "FULL", "TABLE"], t.align));
        }
        Geom::Unknown { .. } => {}
    }
    if let Some(s) = top {
        place(o, &s.common);
        caption(o, &s.caption, cx);
        p!(o, "<hp:shapeComment>{}</hp:shapeComment>", esc(&s.common.desc));
    }
    p!(o, "</hp:{tag}>");
}
