//! HWPX (OWPML) documents: mimetype (first, stored), version.xml, META-INF, Contents/content.hpf
//! (the manifest), Contents/header.xml (fonts, shapes, styles), Contents/section0.xml (the text),
//! BinData/ (pictures), settings.xml and a text preview.

/// The drawing objects (elements of a run).
#[path = "hwpx_drawing.rs"]
mod drawing;

use super::{hwp_object, hwp_table};
use super::hwpplan::{self, bullet_char, mm_unit, number_format, Head, Plan};
use crate::model::*;
use crate::util::{self, xml_escape as esc, ZipOut};

/// The OWPML namespaces every part declares (the format's own identifiers).
pub const NS: &str = concat!(
    r#"xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" "#,
    r#"xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" "#,
    r#"xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" "#,
    r#"xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history" xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page" "#,
    r#"xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" "#,
    r#"xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:ooxmlchart="http://www.hancom.co.kr/hwpml/2016/ooxmlchart" "#,
    r#"xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar" xmlns:epub="http://www.idpf.org/2007/ops" "#,
    r#"xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0""#
);
const UNIT_CHAR_NS: &str = "http://www.hancom.co.kr/hwpml/2016/HwpUnitChar";
const XML_HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>"#;
const SUB_LIST: &str = r#"textDirection="HORIZONTAL" lineWrap="BREAK" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0""#;

/// "#RRGGBB" of a colour.
fn hex((r, g, b): (u8, u8, u8)) -> String {
    format!("#{r:02X}{g:02X}{b:02X}")
}

/// One hp:p: its attributes and runs (the first paragraph also gets the section's run).
struct Para {
    attrs: String,
    runs: String,
}

struct Writer<'d> {
    doc: &'d Document,
    plan: Plan,
    next_id: u64,
    footnotes: u32,
    endnotes: u32,
    sections: usize,
    /// The data of its charts, a part of the package each.
    charts: Vec<String>,
    /// The master pages, a part each.
    masters: Vec<String>,
    /// How the page numbers of the section being written read.
    page_format: &'static str,
    /// The next paragraph starts in the next column.
    column_break: bool,
    /// Comments, links and tracked changes (hwpmarks.rs), and the ids of the fields still open.
    around: crate::hwpmarks::Around,
    open: Vec<u64>,
}

/// The columns of a section from here on.
fn columns_xml(page: &PageSetup) -> String {
    let n = page.columns.max(1);
    let x = &page.x;
    let line = if page.column_line && n > 1 {
        let kind = crate::pagex::COLUMN_RULES.iter().find(|k| k.0 == x.column_rule_style).map_or("SOLID", |k| k.2);
        let width = crate::pagex::HWP_LINE_WIDTHS[usize::from(crate::pagex::hwp_width_index(x.column_rule_width))];
        let color = if x.column_rule_color.is_empty() { "#000000".to_string() } else { x.column_rule_color.to_ascii_uppercase() };
        format!(r#"<hp:colLine type="{kind}" width="{width} mm" color="{color}"/>"#)
    } else {
        String::new()
    };
    let kind = crate::pagex::hwpx_column_kind(&x.column_kind);
    if page.x.columns.len() == usize::from(n) && n > 1 {
        let each: String = page.x.columns.iter().map(|c| format!(r#"<hp:colSz width="{}" gap="{}"/>"#, mm_unit(c[0]), mm_unit(c[1]))).collect();
        return format!(r#"<hp:colPr id="" type="{kind}" layout="LEFT" colCount="{n}" sameSz="0" sameGap="0">{line}{each}</hp:colPr>"#);
    }
    format!(r#"<hp:colPr id="" type="{kind}" layout="LEFT" colCount="{n}" sameSz="1" sameGap="{}">{line}</hp:colPr>"#, mm_unit(page.column_gap.max(0.0)))
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut w = Writer { doc, plan: Plan::new(doc), next_id: 1, footnotes: 0, endnotes: 0, sections: 1, charts: Vec::new(), masters: Vec::new(), page_format: "DIGIT", column_break: false, around: Default::default(), open: Vec::new() };
    let mut sections = Vec::new();
    for (index, s) in hwpplan::sections(doc).iter().enumerate() {
        let mut section = format!("{XML_HEAD}<hs:sec {NS}>");
        w.plan.set_width(s.page);
        for (k, (page, blocks)) in s.parts.iter().enumerate() {
            let mut paras = w.blocks(blocks);
            if paras.is_empty() {
                paras.push(w.empty_para("p", false));
            }
            let run = if k == 0 {
                w.section_run(page, index == 0)
            } else {
                format!(r#"<hp:run charPrIDRef="{}"><hp:ctrl>{}</hp:ctrl></hp:run>"#, w.plan.style_chars("p"), columns_xml(page))
            };
            paras[0].runs.insert_str(0, &run);
            for p in &paras {
                section.push_str(&format!("<hp:p {}>{}</hp:p>", p.attrs, p.runs));
            }
        }
        section.push_str("</hs:sec>");
        sections.push(section);
    }
    w.sections = sections.len();
    let header = w.header_xml();

    let mut zip = ZipOut::new();
    zip.add("mimetype", crate::import::hwpx::MIMETYPE.as_bytes(), true)?;
    zip.add_text(
        "version.xml",
        &format!(r#"{XML_HEAD}<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.4" application="MyOmniDocs" appVersion="{}"/>"#, crate::api::VERSION),
    )?;
    zip.add_text("Contents/header.xml", &header)?;
    for (i, section) in sections.iter().enumerate() {
        zip.add_text(&format!("Contents/section{i}.xml"), section)?;
    }
    for (i, master) in w.masters.iter().enumerate() {
        zip.add_text(&format!("Contents/masterpage{i}.xml"), master)?;
    }
    for (i, chart) in w.charts.iter().enumerate() {
        zip.add_text(&format!("Chart/chart{}.xml", i + 1), chart)?;
    }
    for pic in w.plan.pictures.iter().filter(|p| p.link.is_empty()) {
        zip.add(&format!("BinData/image{}.{}", pic.id, pic.ext), &pic.bytes, false)?;
    }
    zip.add_text("settings.xml", &format!(r#"{XML_HEAD}<ha:HWPApplicationSetting xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>"#))?;
    let preview: String = doc.plain_text().chars().take(1024).collect();
    zip.add_text("Preview/PrvText.txt", &preview)?;
    zip.add_text(
        "META-INF/container.xml",
        &format!(r#"{XML_HEAD}<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/></ocf:rootfiles></ocf:container>"#),
    )?;
    zip.add_text("META-INF/manifest.xml", &format!(r#"{XML_HEAD}<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>"#))?;
    let replies = w.around.replies();
    if !replies.is_empty() {
        let each: String = replies.iter().map(|(id, parent)| format!(r#"<he:memo id="{id}" parentId="{parent}"/>"#)).collect();
        zip.add_text("Contents/memoExtended.xml", &format!(r#"{XML_HEAD}<he:memosEx xmlns:he="http://www.hancom.co.kr/hwpml/2021/extended">{each}</he:memosEx>"#))?;
    }
    zip.add_text("Contents/content.hpf", &w.content_hpf())?;
    zip.finish()
}

impl Writer<'_> {
    fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    fn para_attrs(&mut self, para: usize, style: usize, page_break: bool) -> String {
        format!(r#"id="{}" paraPrIDRef="{para}" styleIDRef="{style}" pageBreak="{}" columnBreak="{}" merged="0""#, self.id() % 2_147_483_647, u8::from(page_break), u8::from(std::mem::take(&mut self.column_break) && !page_break))
    }

    fn empty_para(&mut self, style: &str, page_break: bool) -> Para {
        let para = self.plan.style_para(style);
        let chars = self.plan.style_chars(style);
        let style_index = self.plan.style(style);
        Para { attrs: self.para_attrs(para, style_index, page_break), runs: format!(r#"<hp:run charPrIDRef="{chars}"><hp:t/></hp:run>"#) }
    }

    fn blocks(&mut self, blocks: &[Block]) -> Vec<Para> {
        let joined = hwp_object::with_captions(blocks);
        let blocks = joined.as_deref().unwrap_or(blocks);
        let mut out = Vec::new();
        let mut page_break = false;
        // Tables that belong to the paragraph after them, and whether a table's line goes on with what follows.
        let mut waiting = String::new();
        let mut line = false;
        let mut counter = super::ListCounter::default();
        self.around.enter(blocks);
        for block in blocks {
            self.around.next();
            let goes_on = std::mem::take(&mut line);
            if !waiting.is_empty() && !matches!(block, Block::Paragraph(_) | Block::Table(_)) {
                let mut para = self.empty_para("p", std::mem::take(&mut page_break));
                para.runs.insert_str(0, &std::mem::take(&mut waiting));
                out.push(para);
            }
            match block {
                Block::Paragraph(p) => {
                    let head = self.plan.head(&mut counter, p.list.as_ref());
                    let mut para = self.paragraph(p, page_break || p.page_break_before, head);
                    para.runs.insert_str(0, &std::mem::take(&mut waiting));
                    match out.last_mut().filter(|_| goes_on && !page_break && !p.page_break_before) {
                        Some(last) => last.runs.push_str(&para.runs),
                        None => out.push(para),
                    }
                    page_break = false;
                }
                Block::Table(table) => {
                    counter.next(None);
                    let (xml, host) = self.table(table);
                    let chars = self.plan.style_chars("p");
                    let run = format!(r#"<hp:run charPrIDRef="{chars}">{xml}<hp:t/></hp:run>"#);
                    let place = &table.x.place;
                    // (One made here goes with the paragraph under it too: so no empty line comes between them.)
                    if !place.as_char {
                        waiting.push_str(&run);
                        continue;
                    }
                    match out.last_mut().filter(|_| place.beside && !page_break && waiting.is_empty()) {
                        Some(last) => last.runs.push_str(&run),
                        None => {
                            let mut para = if place.as_char { self.paragraph(&host, page_break, Head::None) } else { self.empty_para("p", page_break) };
                            // (The spaces before it stand in its line.)
                            let spaces = if host.inlines.is_empty() { String::new() } else { std::mem::take(&mut para.runs) };
                            para.runs = std::mem::take(&mut waiting) + &spaces + &run;
                            out.push(para);
                        }
                    }
                    line = place.followed;
                    page_break = false;
                }
                Block::PageBreak | Block::SectionBreak { .. } => page_break = true,
                Block::ColumnBreak => self.column_break = true,
                Block::SubDoc(_) | Block::SubDocEnd => {}
                Block::Rule => {
                    out.push(self.empty_para("p", page_break));
                    page_break = false;
                }
                Block::Toc { levels, label, .. } => {
                    for (level, text, _) in super::toc_entries(self.doc, *levels, label) {
                        let mut p = Paragraph::text("p", &text);
                        p.indent_left = 10.0 * f32::from(level.saturating_sub(1));
                        p.space_after = Some(0.0);
                        out.push(self.paragraph(&p, page_break, Head::None));
                        page_break = false;
                    }
                }
            }
        }
        if page_break || !waiting.is_empty() {
            let mut para = self.empty_para("p", page_break);
            para.runs.insert_str(0, &waiting);
            out.push(para);
        }
        self.around.leave();
        out
    }

    /// Fields that begin or end before inline `i`: comments, links, proofreading signs.
    fn fields(&mut self, p: &Paragraph, i: usize, chars: usize) -> String {
        use crate::hwpmarks::{link_command, memo_command, Event};
        let mut out = String::new();
        for event in self.around.step(self.doc, p, i) {
            let end = |id: u64, field: u32| format!(r#"<hp:ctrl><hp:fieldEnd beginIDRef="{id}" fieldid="{field}"/></hp:ctrl>"#);
            let xml = match event {
                Event::Link(link) => {
                    let id = self.id() % 2_147_483_647;
                    self.open.push(id);
                    let inside = link.starts_with('#');
                    format!(
                        r#"<hp:ctrl><hp:fieldBegin id="{id}" type="HYPERLINK" name="" editable="0" dirty="0" zorder="-1" fieldid="627600491" metaTag=""><hp:parameters cnt="6" name=""><hp:integerParam name="Prop">0</hp:integerParam><hp:stringParam name="Command" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="Path" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="Category">{}</hp:stringParam><hp:stringParam name="TargetType">{}</hp:stringParam><hp:stringParam name="DocOpenType">HWPHYPERLINK_JUMP_CURRENTTAB</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl>"#,
                        esc(&link_command(&link)),
                        esc(&if inside { link.replacen('#', "?", 1) } else { link.clone() }),
                        if inside { "HWPHYPERLINK_TYPE_HWP" } else { "HWPHYPERLINK_TYPE_URL" },
                        if inside { "HWPHYPERLINK_TARGET_BOOKMARK" } else { "HWPHYPERLINK_TARGET_DOCUMENT_DONTCARE" },
                    )
                }
                Event::LinkEnd => end(self.open.pop().unwrap_or(0), 627_600_491),
                Event::Memo(m) => {
                    let list = self.sub_list(&m.blocks(), "TOP");
                    let date = crate::hwpmarks::date_parts(&m.date).map(crate::hwpmarks::date_text).unwrap_or_default();
                    format!(
                        r#"<hp:ctrl><hp:fieldBegin id="{}" type="MEMO" name="{}" editable="1" dirty="1" zorder="{n}" fieldid="623209829" metaTag=""><hp:parameters cnt="7" name=""><hp:integerParam name="Prop">0</hp:integerParam><hp:stringParam name="Command" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="ID">memo{n}</hp:stringParam><hp:integerParam name="Number">{n}</hp:integerParam><hp:stringParam name="Author" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="MemoShapeIDRef">65535</hp:stringParam><hp:stringParam name="CreateDateTime">{date}</hp:stringParam></hp:parameters>{list}</hp:fieldBegin></hp:ctrl>"#,
                        m.id,
                        if m.done { "resolved" } else { "" },
                        esc(&memo_command(&m)),
                        esc(&m.author),
                        n = m.number,
                    )
                }
                Event::MemoEnd(_, id) => end(id.into(), 623_209_829),
                Event::Proof(command, name) => {
                    let id = self.id() % 2_147_483_647;
                    self.open.push(id);
                    format!(r#"<hp:ctrl><hp:fieldBegin id="{id}" type="{name}" name="" editable="0" dirty="0" zorder="-1" fieldid="628320615" metaTag=""><hp:parameters cnt="2" name=""><hp:integerParam name="Prop">0</hp:integerParam><hp:stringParam name="Command" xml:space="preserve">{}</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl>"#, esc(&command))
                }
                Event::ProofEnd(_) => end(self.open.pop().unwrap_or(0), 628_320_615),
            };
            out.push_str(&format!(r#"<hp:run charPrIDRef="{chars}">{xml}<hp:t/></hp:run>"#));
        }
        out
    }

    fn paragraph(&mut self, p: &Paragraph, page_break: bool, head: Head) -> Para {
        let para = self.plan.para(p, head);
        let style = self.plan.style(&p.style);
        let attrs = self.para_attrs(para, style, page_break);
        let base_chars = if p.x.has_mark() { self.plan.mark_chars(p) } else { self.plan.style_chars(&p.style) };
        let mut runs = String::new();
        // The run being filled: its character shape and the content of its hp:t.
        let mut current: Option<(usize, String)> = None;
        let close = |runs: &mut String, current: &mut Option<(usize, String)>| {
            if let Some((chars, text)) = current.take() {
                runs.push_str(&format!(r#"<hp:run charPrIDRef="{chars}"><hp:t>{text}</hp:t></hp:run>"#));
            }
        };
        let mut last_chars = base_chars;
        let mut field: Option<(&Control, u64)> = None;
        if !p.bookmark.is_empty() {
            runs.push_str(&format!(r#"<hp:run charPrIDRef="{base_chars}"><hp:ctrl><hp:bookmark name="{}"/></hp:ctrl><hp:t/></hp:run>"#, esc(&p.bookmark)));
        }
        for (index, inline) in p.inlines.iter().enumerate() {
            let fields = self.fields(p, index, last_chars);
            if !fields.is_empty() {
                close(&mut runs, &mut current);
                runs.push_str(&fields);
            }
            let control = super::html::control_at(&p.inlines, index);
            if control != field.map(|(c, _)| c) {
                close(&mut runs, &mut current);
                if let Some((_, id)) = field.take() {
                    runs.push_str(&field_end(last_chars, id));
                }
                if let Some(c) = control {
                    let id = self.id() % 2_147_483_647;
                    runs.push_str(&field_begin(c, last_chars, id));
                    field = Some((c, id));
                }
            }
            // An empty field to fill in shows its prompt itself.
            if control.is_some_and(|c| c.empty) {
                continue;
            }
            match inline {
                Inline::Text(run) if run.marks.del.is_none() && (!run.marks.ruby.is_empty() || !run.marks.enclose.is_empty() || run.marks.stack) => {
                    close(&mut runs, &mut current);
                    let m = &run.marks;
                    last_chars = self.plan.chars(m, &p.style);
                    let object = if !m.ruby.is_empty() {
                        format!(
                            r#"<hp:dutmal posType="{}" szRatio="50" option="0" styleIDRef="0" align="CENTER"><hp:mainText>{}</hp:mainText><hp:subText>{}</hp:subText></hp:dutmal>"#,
                            if m.ruby_under { "BOTTOM" } else { "TOP" },
                            esc(&crate::effects::plain_enclosed(m, &run.text)),
                            esc(&m.ruby)
                        )
                    } else {
                        format!(
                            r#"<hp:compose circleType="{}" charSz="-3" composeType="{}" charPrCnt="10" composeText="{}">{}</hp:compose>"#,
                            crate::hwpfields::circle_name(&m.enclose),
                            if m.stack { "OVERLAP" } else { "SPREAD" },
                            esc(&run.text),
                            r#"<hp:charPr prIDRef="4294967295"/>"#.repeat(10)
                        )
                    };
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}">{object}<hp:t/></hp:run>"#));
                }
                Inline::Text(run) => {
                    let chars = self.plan.chars(&run.marks, &p.style);
                    last_chars = chars;
                    if current.as_ref().is_some_and(|(c, _)| *c != chars) {
                        close(&mut runs, &mut current);
                    }
                    let mut changes = Vec::new();
                    for (inserted, change) in [(true, &run.marks.ins), (false, &run.marks.del)] {
                        if let Some(c) = change {
                            changes.push((if inserted { "insert" } else { "delete" }, self.around.change(inserted, c), self.id() % 2_147_483_647));
                        }
                    }
                    let text = &mut current.get_or_insert_with(|| (chars, String::new())).1;
                    for (tag, id, mark) in &changes {
                        text.push_str(&format!(r#"<hp:{tag}Begin Id="{mark}" TcId="{id}"/>"#));
                    }
                    for c in run.text.chars() {
                        match c {
                            '\t' => text.push_str(TAB),
                            '\n' | '\u{b}' => text.push_str("<hp:lineBreak/>"),
                            _ => text.push_str(&esc(c.encode_utf8(&mut [0; 4]))),
                        }
                    }
                    for (tag, id, mark) in changes.iter().rev() {
                        text.push_str(&format!(r#"<hp:{tag}End Id="{mark}" TcId="{id}" paraend="0"/>"#));
                    }
                }
                Inline::Tab => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str(TAB),
                Inline::Break => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str("<hp:lineBreak/>"),
                Inline::Image(_) | Inline::Equation { .. } | Inline::Shape(_) => match (self.drawn(inline), inline) {
                    (Some(xml), _) => {
                        close(&mut runs, &mut current);
                        runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}">{xml}<hp:t/></hp:run>"#));
                    }
                    (None, Inline::Equation { tex: text, .. } | Inline::Shape(Shape { text, .. })) => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str(&esc(text)),
                    _ => {}
                },
                Inline::Note { id, endnote } => {
                    close(&mut runs, &mut current);
                    let xml = self.note(id, *endnote);
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}">{xml}</hp:run>"#));
                }
                Inline::Field { field } if field == "page" => {
                    close(&mut runs, &mut current);
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}"><hp:ctrl><hp:autoNum num="1" numType="PAGE"><hp:autoNumFormat type="{}" userChar="" prefixChar="" suffixChar="" supscript="0"/></hp:autoNum></hp:ctrl></hp:run>"#, self.page_format));
                }
                Inline::Field { field } if field == "pages" => {
                    close(&mut runs, &mut current);
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}"><hp:ctrl><hp:autoNum num="1" numType="TOTAL_PAGE"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar="" supscript="0"/></hp:autoNum></hp:ctrl></hp:run>"#));
                }
                Inline::Field { field } if hwp_table::number_kind(field).is_some() => {
                    close(&mut runs, &mut current);
                    let (kind, number) = hwp_table::number_kind(field).unwrap_or((4, "1"));
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}"><hp:ctrl><hp:autoNum num="{number}" numType="{}"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar="" supscript="0"/></hp:autoNum></hp:ctrl></hp:run>"#, ["PICTURE", "TABLE", "EQUATION"][kind as usize - 3]));
                }
                Inline::Field { field } if crate::hwpbands::parts(field).is_some() => {
                    close(&mut runs, &mut current);
                    if let Some((footer, apply, blocks)) = crate::hwpbands::blocks(field) {
                        runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}">{}</hp:run>"#, self.band(footer, apply, &blocks)));
                    }
                }
                Inline::Field { field } if hwpplan::page_mark(field).is_some() => {
                    close(&mut runs, &mut current);
                    let mark = match hwpplan::page_mark(field) {
                        Some(hwpplan::PageMark::Number(_, name, n)) => format!(r#"<hp:newNum num="{n}" numType="{name}"/>"#),
                        Some(hwpplan::PageMark::Hide(bits)) => {
                            let on = |bit: u32| u8::from(bits & bit != 0);
                            format!(r#"<hp:pageHiding hideHeader="{}" hideFooter="{}" hideMasterPage="{}" hideBorder="{}" hideFill="{}" hidePageNum="{}"/>"#, on(1), on(2), on(4), on(8), on(16), on(32))
                        }
                        None => String::new(),
                    };
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}"><hp:ctrl>{mark}</hp:ctrl></hp:run>"#));
                }
                Inline::Field { field } if field.starts_with("calc:") => {
                    close(&mut runs, &mut current);
                    let Some((shown, format, _)) = super::calc_parts(field) else { continue };
                    let id = self.id() % 2_147_483_647;
                    runs.push_str(&format!(
                        r#"<hp:run charPrIDRef="{last_chars}"><hp:ctrl><hp:fieldBegin id="{id}" type="FORMULA" name="" editable="0" dirty="0" zorder="-1" fieldid="627469685" metaTag=""><hp:parameters cnt="3" name=""><hp:integerParam name="Prop">8</hp:integerParam><hp:stringParam name="Command" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="NumberFormat" xml:space="preserve">{}</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl><hp:t>{}</hp:t></hp:run><hp:run charPrIDRef="{last_chars}"><hp:ctrl><hp:fieldEnd beginIDRef="{id}" fieldid="627469685"/></hp:ctrl><hp:t/></hp:run>"#,
                        esc(&crate::tablecalc::command(field).unwrap_or_default()),
                        esc(format),
                        esc(shown)
                    ));
                }
                Inline::Field { field } => {
                    let text = hwpplan::field_text(self.doc, field);
                    current.get_or_insert_with(|| (last_chars, String::new())).1.push_str(&esc(&text));
                }
            }
        }
        close(&mut runs, &mut current);
        if let Some((_, id)) = field {
            runs.push_str(&field_end(last_chars, id));
        }
        runs.push_str(&self.fields(p, p.inlines.len(), last_chars));
        if runs.is_empty() {
            runs = format!(r#"<hp:run charPrIDRef="{base_chars}"><hp:t/></hp:run>"#);
        }
        Para { attrs, runs }
    }

    fn sub_list(&mut self, blocks: &[Block], valign: &str) -> String {
        let mut paras = self.blocks(blocks);
        if paras.is_empty() {
            paras.push(self.empty_para("p", false));
        }
        let mut out = format!(r#"<hp:subList id="" {SUB_LIST} vertAlign="{valign}">"#);
        for p in paras {
            out.push_str(&format!("<hp:p {}>{}</hp:p>", p.attrs, p.runs));
        }
        out.push_str("</hp:subList>");
        out
    }

    fn note(&mut self, id: &str, endnote: bool) -> String {
        let notes = if endnote { &self.doc.endnotes } else { &self.doc.footnotes };
        let blocks = notes.iter().find(|n| n.id == id).map(|n| n.blocks.clone()).unwrap_or_default();
        let number = if endnote {
            self.endnotes += 1;
            self.endnotes
        } else {
            self.footnotes += 1;
            self.footnotes
        };
        let mut paras = self.blocks(&blocks);
        if paras.is_empty() {
            paras.push(self.empty_para("p", false));
        }
        let chars = self.plan.style_chars("p");
        let kind = if endnote { "ENDNOTE" } else { "FOOTNOTE" };
        let format = crate::hwpfields::number_name(&self.note_shape(endnote).format);
        paras[0].runs.insert_str(0, &format!(r#"<hp:run charPrIDRef="{chars}"><hp:ctrl><hp:autoNum num="{number}" numType="{kind}"><hp:autoNumFormat type="{format}" userChar="" prefixChar="" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t> </hp:t></hp:run>"#));
        let mut list = format!(r#"<hp:subList id="" {SUB_LIST} vertAlign="TOP">"#);
        for p in paras {
            list.push_str(&format!("<hp:p {}>{}</hp:p>", p.attrs, p.runs));
        }
        list.push_str("</hp:subList>");
        let tag = if endnote { "endNote" } else { "footNote" };
        let inst = self.id();
        format!(r#"<hp:ctrl><hp:{tag} number="{number}" suffixChar="41" instId="{inst}">{list}</hp:{tag}></hp:ctrl>"#)
    }

    fn table(&mut self, table: &Table) -> (String, Paragraph) {
        let laid = self.plan.table(table);
        let raw = &laid.raw;
        let mut out = hwp_table::open_xml(raw, laid.cols, self.id());
        if let Some(c) = &raw.caption {
            let list = self.sub_list(&c.blocks, hwp_table::valign_xml(c.valign));
            out.push_str(&hwp_table::caption_xml(c, raw.place.width, &list));
        }
        out.push_str(&hwp_table::inner_xml(raw));
        let mut cells = raw.cells.iter().zip(&laid.cells).peekable();
        for r in 0..raw.rows {
            out.push_str("<hp:tr>");
            while let Some((c, cell)) = cells.next_if(|(c, _)| c.row == r) {
                let mut list = self.sub_list(&cell.blocks, hwp_table::valign_xml(c.valign));
                // (The list's head says how its text runs.)
                match c.direction {
                    "down" => list = list.replacen("HORIZONTAL", "VERTICAL", 1),
                    "vertical" => list = list.replacen("HORIZONTAL", "VERTICALALL", 1),
                    _ => {}
                }
                if c.wrap > 0 {
                    list = list.replacen("\"BREAK\"", if c.wrap == 1 { "\"SQUEEZE\"" } else { "\"KEEP\"" }, 1);
                }
                out.push_str(&hwp_table::cell_xml(c, raw.pad, &list));
            }
            out.push_str("</hp:tr>");
        }
        out.push_str("</hp:tbl>");
        (out, laid.host)
    }

    /// The run of the first paragraph: section properties, columns, headers and footers.
    fn section_run(&mut self, page: &PageSetup, first: bool) -> String {
        let doc = self.doc;
        let x = &page.x;
        let (paper_w, paper_h) = (mm_unit(page.width.min(page.height)), mm_unit(page.width.max(page.height)));
        let landscape = if page.landscape() { "NARROWLY" } else { "WIDELY" };
        // HWP measures the text's top from the header area: top margin = header distance.
        let split = |margin: f32, distance: f32| {
            let (margin, distance) = (mm_unit(margin), mm_unit(distance));
            if distance > 0 && distance < margin {
                (distance, margin - distance)
            } else {
                (margin, 0)
            }
        };
        let (top, header) = split(page.margin_top, page.header_distance);
        let (bottom, footer) = split(page.margin_bottom, page.footer_distance);
        let (left, right) = (mm_unit(page.margin_left), mm_unit(page.margin_right));
        let own = if first { doc.different_first } else { x.title_page };
        let part = |name: &str, usual: &Vec<Block>| if first { usual.is_empty() } else { x.own.as_deref().and_then(|o| o.get(name)).is_none_or(Vec::is_empty) };
        let first_only = |on: bool| if on { "SHOW_FIRST" } else { "SHOW_ALL" };
        let (show_border, show_fill) = (first_only(page.x.border_pages == "first"), first_only(doc.look.x.background_pages == "first"));
        let hide_first = u8::from(own && part("firstHeader", &doc.first_header));
        let hide_first_footer = u8::from(own && part("firstFooter", &doc.first_footer));
        // The page's border and colour.
        let sides = if x.has_borders() { x.borders.iter().map(|b| if b.is_empty() { "none".to_string() } else { b.clone() }).collect() } else if doc.look.page_border.is_empty() { Vec::new() } else { vec![doc.look.page_border.clone(); 4] };
        let page_fill = self.plan.page_fill(doc, sides.clone());
        let space = if x.border_space > 0.0 { hwpplan::unit(x.border_space) } else if sides.is_empty() { 1417 } else { 2400 };
        let lines = x.lines.clone().or_else(|| doc.look.line_numbers.then(|| crate::pagex::LineNumbers { restart: "page".into(), ..Default::default() }));
        let (show_lines, line_shape) = match &lines {
            Some(l) => (
                1,
                format!(
                    r#"<hp:lineNumberShape restartType="{}" countBy="{}" distance="{}" startNumber="{}"/>"#,
                    match l.restart.as_str() {
                        "page" => 1,
                        "section" => 2,
                        _ => 0,
                    },
                    l.step.max(1),
                    hwpplan::unit(l.distance),
                    l.start.max(1)
                ),
            ),
            None => (0, r#"<hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>"#.to_string()),
        };
        let starts = match x.starts_on.as_str() {
            "odd" => "ODD",
            "even" => "EVEN",
            _ => "BOTH",
        };
        let gutter_type = if x.gutter_top { "TOP_BOTTOM" } else if x.facing { "LEFT_RIGHT" } else { "LEFT_ONLY" };
        let notes = [false, true].map(|endnote| self.note_shape(endnote).xml(self.plan.text_width, endnote));
        // The master pages: a part of the package each.
        let height = (mm_unit(page.height) - mm_unit(page.margin_top) - mm_unit(page.margin_bottom)).max(0);
        let mut masters = String::new();
        let under = crate::hwplook::masters_of(doc, page);
        for (which, html) in &under {
            let list = self.sub_list(&crate::import::html::read(html).blocks, "TOP").replacen(r#"textWidth="0" textHeight="0""#, &format!(r#"textWidth="{}" textHeight="{height}""#, self.plan.text_width), 1);
            let id = self.masters.len();
            self.masters.push(format!(r#"{XML_HEAD}<masterPage {NS} id="masterpage{id}" type="{}" pageNumber="0" pageDuplicate="0" pageFront="0">{list}</masterPage>"#, crate::hwplook::MASTERS[*which].1));
            masters.push_str(&format!(r#"<hp:masterPage idRef="masterpage{id}"/>"#));
        }
        let border_fill = |kind: &str| format!(r#"<hp:pageBorderFill type="{kind}" borderFillIDRef="{page_fill}" textBorder="{}" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="{space}" right="{space}" top="{space}" bottom="{space}"/></hp:pageBorderFill>"#, if x.border_text { "CONTENT" } else { "PAPER" });
        let start = if page.start_number > 1 || (x.restart && !first) { page.start_number.max(1) } else { 0 };
        let mut out = format!(
            r#"<hp:run charPrIDRef="{chars}"><hp:secPr id="" textDirection="{direction}" spaceColumns="{gap}" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="1" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="{}"><hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="{starts}" page="{start}" pic="0" tbl="0" equation="0"/><hp:visibility hideFirstHeader="{hide_first}" hideFirstFooter="{hide_first_footer}" hideFirstMasterPage="0" border="{show_border}" fill="{show_fill}" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="{show_lines}"/>{line_shape}<hp:pagePr landscape="{landscape}" width="{paper_w}" height="{paper_h}" gutterType="{gutter_type}"><hp:margin header="{header}" footer="{footer}" gutter="{gutter}" left="{left}" right="{right}" top="{top}" bottom="{bottom}"/></hp:pagePr><hp:footNotePr>{}</hp:footNotePr><hp:endNotePr>{}</hp:endNotePr>{}{}{}{masters}</hp:secPr><hp:ctrl>{columns}</hp:ctrl>"#,
            under.len(),
            notes[0],
            notes[1],
            border_fill("BOTH"),
            border_fill("EVEN"),
            border_fill("ODD"),
            chars = self.plan.style_chars("p"),
            direction = if page.vertical { "VERTICAL" } else { "HORIZONTAL" },
            gap = mm_unit(page.column_gap.max(0.0)),
            columns = columns_xml(page),
            gutter = mm_unit(x.gutter),
        );
        self.page_format = crate::hwpfields::number_name(&x.number_format);
        for (footer, apply, blocks) in hwpplan::section_bands(doc, page, first) {
            out.push_str(&self.band(footer, apply, blocks));
        }
        out.push_str("</hp:run>");
        out
    }

    /// The control of a header or footer.
    fn band(&mut self, footer: bool, apply: u32, blocks: &[Block]) -> String {
        let tag = if footer { "footer" } else { "header" };
        let apply = ["BOTH", "EVEN", "ODD"][(apply as usize).min(2)];
        let list = self.sub_list(blocks, if footer { "BOTTOM" } else { "TOP" });
        let id = self.id();
        format!(r#"<hp:ctrl><hp:{tag} id="{id}" applyPageType="{apply}">{list}</hp:{tag}></hp:ctrl>"#)
    }

    fn note_shape(&self, endnote: bool) -> crate::hwplook::NoteShape {
        let usual = crate::pagex::NoteLook::default();
        crate::hwplook::NoteShape::of(self.doc.look.x.notes.as_ref().unwrap_or(&usual), endnote)
    }

    fn header_xml(&self) -> String {
        let plan = &self.plan;
        let mut out = format!(r#"{XML_HEAD}<hh:head {NS} version="1.4" secCnt="{}"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>"#, self.sections);
        // Fonts: the same list for every language.
        out.push_str(r#"<hh:fontfaces itemCnt="7">"#);
        for lang in ["HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER"] {
            out.push_str(&format!(r#"<hh:fontface lang="{lang}" fontCnt="{}">"#, plan.fonts.len()));
            for (i, font) in plan.fonts.iter().enumerate() {
                out.push_str(&format!(r#"<hh:font id="{i}" face="{}" type="TTF" isEmbedded="0"/>"#, esc(font)));
            }
            out.push_str("</hh:fontface>");
        }
        out.push_str("</hh:fontfaces>");
        out.push_str(&format!(r#"<hh:borderFills itemCnt="{}">"#, plan.fills.len()));
        for (i, fill) in plan.fills.iter().enumerate() {
            out.push_str(&hwp_table::fill_xml(fill, i + 1, |bin| format!("image{bin}")));
        }
        out.push_str("</hh:borderFills>");
        out.push_str(&format!(r#"<hh:charProperties itemCnt="{}">"#, plan.chars.len()));
        for (i, c) in plan.chars.iter().enumerate() {
            let all = |v: &str| format!(r#"hangul="{v}" latin="{v}" hanja="{v}" japanese="{v}" other="{v}" symbol="{v}" user="{v}""#);
            let shade = c.shade.map(hex).unwrap_or_else(|| "none".into());
            let underline = if c.overline {
                format!(r#"<hh:underline type="TOP" shape="SOLID" color="{}"/>"#, hex(c.line.unwrap_or(c.color)))
            } else if c.underline.is_empty() {
                r##"<hh:underline type="NONE" shape="SOLID" color="#000000"/>"##.to_string()
            } else {
                let shape = match c.underline.as_str() {
                    "double" => "DOUBLE_SLIM",
                    "dotted" => "DOT",
                    "dashed" => "DASH",
                    "wavy" => "WAVE",
                    _ => "SOLID",
                };
                format!(r#"<hh:underline type="BOTTOM" shape="{shape}" color="{}"/>"#, hex(c.line.unwrap_or(c.color)))
            };
            out.push_str(&format!(
                r##"<hh:charPr id="{i}" height="{}" textColor="{}" shadeColor="{shade}" useFontSpace="{}" useKerning="0" symMark="{}" borderFillIDRef="{}"><hh:fontRef {}/><hh:ratio {}/><hh:spacing {}/><hh:relSz {}/><hh:offset {}/>{}{}{underline}<hh:strikeout shape="{}" color="#000000"/><hh:outline type="{}"/>{}{}{}{}</hh:charPr>"##,
                c.height,
                hex(c.color),
                u8::from(plan.font_space),
                crate::hwpfields::MARKS[usize::from(c.mark)],
                c.fill,
                all(&c.font.to_string()).replace(&format!(r#"latin="{}""#, c.font), &format!(r#"latin="{}""#, c.latin)),
                all(&c.scale.to_string()),
                all(&c.spacing.to_string()),
                all("100"),
                all(&c.offset.to_string()),
                if c.italic { "<hh:italic/>" } else { "" },
                if c.bold { "<hh:bold/>" } else { "" },
                if c.double_strike { "DOUBLE_SLIM" } else if c.strike { "SOLID" } else { "NONE" },
                if c.outline { "SOLID" } else { "NONE" },
                match c.shadow {
                    Some((color, x, y)) => format!(r#"<hh:shadow type="DROP" color="{}" offsetX="{x}" offsetY="{y}"/>"#, hex(color)),
                    None => r##"<hh:shadow type="NONE" color="#B2B2B2" offsetX="10" offsetY="10"/>"##.to_string(),
                },
                if c.emboss { "<hh:emboss/>" } else if c.engrave { "<hh:engrave/>" } else { "" },
                if c.sup { "<hh:supscript/>" } else { "" },
                if c.sub { "<hh:subscript/>" } else { "" },
            ));
        }
        out.push_str("</hh:charProperties>");
        out.push_str(&format!(r#"<hh:tabProperties itemCnt="{}">"#, plan.tabs.len()));
        for (i, tabs) in plan.tabs.iter().enumerate() {
            out.push_str(&crate::hwplook::tab_pr(i, tabs, UNIT_CHAR_NS));
        }
        out.push_str(&format!(r#"</hh:tabProperties><hh:numberings itemCnt="{}">"#, plan.numberings.len() + 1));
        let level_xml = |k: usize, format: &str, text: &str, start: u32, chars: Option<usize>| {
            // (A level without a number has no room for one either.)
            let on = u8::from(!text.is_empty());
            format!(r#"<hh:paraHead start="{start}" level="{}" align="LEFT" useInstWidth="{on}" autoIndent="{on}" widthAdjust="0" textOffsetType="PERCENT" textOffset="{}" numFormat="{}" charPrIDRef="{}" checkable="0">{}</hh:paraHead>"#, k + 1, 50 * on, number_format(format), chars.map_or(u32::MAX, |c| c as u32), esc(text))
        };
        out.push_str(r#"<hh:numbering id="1" start="0">"#);
        for k in 0..7 {
            let l = plan.outline.get(k).cloned().unwrap_or_default();
            out.push_str(&level_xml(k, &l.format, &crate::hwpfields::level_text(&l.text), l.start.max(1), None));
        }
        out.push_str("</hh:numbering>");
        for (i, def) in plan.numberings.iter().enumerate() {
            out.push_str(&format!(r#"<hh:numbering id="{}" start="0">"#, i + 2));
            for k in 0..7 {
                let (format, text, start) = def.level(k);
                out.push_str(&level_xml(k, format, &text, start, def.chars[k]));
            }
            out.push_str("</hh:numbering>");
        }
        out.push_str("</hh:numberings>");
        if !plan.bullets.is_empty() {
            out.push_str(&format!(r#"<hh:bullets itemCnt="{}">"#, plan.bullets.len()));
            for (i, def) in plan.bullets.iter().enumerate() {
                out.push_str(&format!(
                    r#"<hh:bullet id="{}" char="{}" useImage="{}">{}<hh:paraHead level="0" align="LEFT" useInstWidth="0" autoIndent="1" widthAdjust="0" textOffsetType="PERCENT" textOffset="50" numFormat="DIGIT" charPrIDRef="4294967295" checkable="0"/></hh:bullet>"#,
                    i + 1,
                    bullet_char(def),
                    u8::from(plan.bullet_pictures[i] > 0),
                    if plan.bullet_pictures[i] > 0 { format!(r#"<hc:img binaryItemIDRef="image{}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>"#, plan.bullet_pictures[i]) } else { String::new() }
                ));
            }
            out.push_str("</hh:bullets>");
        }
        out.push_str(&format!(r#"<hh:paraProperties itemCnt="{}">"#, plan.paras.len()));
        for (i, p) in plan.paras.iter().enumerate() {
            let (head, id_ref, level) = match p.head {
                Head::None => ("NONE", 0, 0),
                Head::Number(id, level) => ("NUMBER", id, level),
                Head::Bullet(id, level) => ("BULLET", id, level),
                Head::Outline(level) => ("OUTLINE", 0, level),
            };
            let align = match p.align {
                "left" => "LEFT",
                "right" => "RIGHT",
                "center" => "CENTER",
                "distribute" => "DISTRIBUTE",
                "divide" => "DISTRIBUTE_SPACE",
                _ => "JUSTIFY",
            };
            // The unit-aware branch holds HWPUNIT; the default branch the doubled legacy values.
            let margin = |scale: i32| {
                let v = |x: i32| x / scale;
                format!(
                    r#"<hh:margin><hc:intent value="{}" unit="HWPUNIT"/><hc:left value="{}" unit="HWPUNIT"/><hc:right value="{}" unit="HWPUNIT"/><hc:prev value="{}" unit="HWPUNIT"/><hc:next value="{}" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="{}" value="{}" unit="HWPUNIT"/>"#,
                    v(p.indent),
                    v(p.left),
                    v(p.right),
                    v(p.prev),
                    v(p.next),
                    if p.fixed { "FIXED" } else if p.between { "BETWEEN_LINES" } else if p.at_least { "AT_LEAST" } else { "PERCENT" },
                    if p.fixed || p.at_least || p.between { v(p.line) } else { p.line }
                )
            };
            out.push_str(&format!(
                r#"<hh:paraPr id="{i}" tabPrIDRef="{}" condense="{}" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="{}" checked="0"><hh:align horizontal="{align}" vertical="{}"/><hh:heading type="{head}" idRef="{id_ref}" level="{level}"/><hh:breakSetting breakLatinWord="{}" breakNonLatinWord="{}" widowOrphan="{}" keepWithNext="{}" keepLines="{}" pageBreakBefore="0" lineWrap="{}"/><hh:autoSpacing eAsianEng="0" eAsianNum="0"/><hp:switch><hp:case hp:required-namespace="{UNIT_CHAR_NS}">{}</hp:case><hp:default>{}</hp:default></hp:switch><hh:border borderFillIDRef="{}" offsetLeft="{pad}" offsetRight="{pad}" offsetTop="{pad}" offsetBottom="{pad}" connect="{}" ignoreMargin="0"/></hh:paraPr>"#,
                p.tab,
                p.tight,
                u8::from(p.no_line_numbers),
                ["BASELINE", "TOP", "CENTER", "BOTTOM"][usize::from(p.valign)],
                if p.letters == Some(true) || (p.letters == Some(false) && p.latin_anywhere) { "BREAK_WORD" } else { "KEEP_WORD" },
                // (The name says the opposite of what it does: between any two Korean letters.)
                if p.letters == Some(false) { "BREAK_WORD" } else { "KEEP_WORD" },
                u8::from(p.widows),
                u8::from(p.keep_with_next),
                u8::from(p.keep_lines),
                if p.one_line { "SQUEEZE" } else { "BREAK" },
                margin(2),
                margin(1),
                p.fill,
                u8::from(p.joined),
                pad = p.pad
            ));
        }
        out.push_str("</hh:paraProperties>");
        out.push_str(&format!(r#"<hh:styles itemCnt="{}">"#, plan.styles.len()));
        for (i, s) in plan.styles.iter().enumerate() {
            out.push_str(&format!(r#"<hh:style id="{i}" type="PARA" name="{}" engName="{}" paraPrIDRef="{}" charPrIDRef="{}" nextStyleIDRef="{}" langID="1042" lockForm="0"/>"#, esc(&s.name), esc(&s.eng), s.para, s.chars, s.next));
        }
        out.push_str("</hh:styles>");
        if !self.around.changes.is_empty() {
            out.push_str(&format!(r#"<hh:trackChanges itemCnt="{}">"#, self.around.changes.len()));
            for (k, (inserted, author, date)) in self.around.changes.iter().enumerate() {
                let date = crate::hwpmarks::date_parts(date).map_or_else(|| "2024-01-01T00:00:00Z".into(), crate::hwpmarks::date_text);
                out.push_str(&format!(r#"<hh:trackChange type="{}" date="{date}" authorID="{}" hide="0" id="{}"/>"#, if *inserted { "Insert" } else { "Delete" }, author + 1, k + 1));
            }
            out.push_str(&format!(r#"</hh:trackChanges><hh:trackChangeAuthors itemCnt="{}">"#, self.around.authors.len()));
            for (k, name) in self.around.authors.iter().enumerate() {
                out.push_str(&format!(r#"<hh:trackChangeAuthor name="{}" mark="1" id="{}"/>"#, esc(name), k + 1));
            }
            out.push_str("</hh:trackChangeAuthors>");
        }
        out.push_str(r#"</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument><hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption><hh:trackchageConfig flags="56"/></hh:head>"#);
        out
    }

    fn content_hpf(&self) -> String {
        let meta = &self.doc.meta;
        let mut out = format!(r#"{XML_HEAD}<opf:package {NS} version="" unique-identifier="" id=""><opf:metadata>"#);
        out.push_str(&format!("<opf:title>{}</opf:title>", esc(&meta.title)));
        out.push_str(&format!("<opf:language>{}</opf:language>", esc(if meta.language.is_empty() { "ko" } else { &meta.language })));
        for (name, value) in [("creator", &meta.author), ("subject", &meta.subject), ("description", &meta.description), ("keyword", &meta.keywords), ("CreatedDate", &meta.created), ("ModifiedDate", &meta.modified)] {
            out.push_str(&format!(r#"<opf:meta name="{name}" content="text">{}</opf:meta>"#, esc(value)));
        }
        out.push_str(r#"</opf:metadata><opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>"#);
        for pic in &self.plan.pictures {
            if !pic.link.is_empty() {
                out.push_str(&format!(r#"<opf:item id="image{}" href="{}" media-type="{}" isEmbeded="0"/>"#, pic.id, esc(&pic.link), pic.mime));
                continue;
            }
            out.push_str(&format!(r#"<opf:item id="image{id}" href="BinData/image{id}.{}" media-type="{}" isEmbeded="1"/>"#, pic.ext, pic.mime, id = pic.id));
        }
        for i in 0..self.masters.len() {
            out.push_str(&format!(r#"<opf:item id="masterpage{i}" href="Contents/masterpage{i}.xml" media-type="application/xml"/>"#));
        }
        for i in 0..self.sections {
            out.push_str(&format!(r#"<opf:item id="section{i}" href="Contents/section{i}.xml" media-type="application/xml"/>"#));
        }
        if self.around.memos.iter().any(|m| m.parent.is_some()) {
            out.push_str(r#"<opf:item id="memoextended" href="Contents/memoExtended.xml" media-type="application/xml"/>"#);
        }
        out.push_str(r#"<opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest><opf:spine><opf:itemref idref="header" linear="yes"/>"#);
        for i in 0..self.sections {
            out.push_str(&format!(r#"<opf:itemref idref="section{i}" linear="yes"/>"#));
        }
        out.push_str("</opf:spine></opf:package>");
        out
    }
}

const TAB: &str = r#"<hp:tab width="4000" leader="0" type="1"/>"#;

/// The start of a field to fill in (click here) with a content control's prompt and name.
fn field_begin(c: &Control, chars: usize, id: u64) -> String {
    use crate::hwpfields::{click_command, click_help};
    format!(
        r#"<hp:run charPrIDRef="{chars}"><hp:ctrl><hp:fieldBegin id="{id}" type="CLICK_HERE" name="{}" editable="{}" dirty="0" zorder="-1" fieldid="627272811" metaTag=""><hp:parameters cnt="4" name=""><hp:integerParam name="Prop">9</hp:integerParam><hp:stringParam name="Command" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="Direction" xml:space="preserve">{}</hp:stringParam><hp:stringParam name="HelpState" xml:space="preserve">{}</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl></hp:run>"#,
        esc(&c.title),
        u8::from(!c.lock_edit),
        esc(&click_command(c)),
        esc(&c.prompt),
        esc(&click_help(c))
    )
}

fn field_end(chars: usize, id: u64) -> String {
    format!(r#"<hp:run charPrIDRef="{chars}"><hp:ctrl><hp:fieldEnd beginIDRef="{id}" fieldid="627272811"/></hp:ctrl><hp:t/></hp:run>"#)
}
