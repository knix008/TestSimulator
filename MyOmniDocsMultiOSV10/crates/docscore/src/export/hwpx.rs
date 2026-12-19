//! HWPX (OWPML) documents: mimetype (first, stored), version.xml, META-INF, Contents/content.hpf
//! (the manifest), Contents/header.xml (fonts, shapes, styles), Contents/section0.xml (the text),
//! BinData/ (pictures), settings.xml and a text preview.

use super::hwpplan::{self, bullet_char, column_widths, image_captions, mm_unit, number_format, Head, Plan};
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
    /// How the page numbers of the section being written read.
    page_format: &'static str,
}

/// The columns of a section from here on.
fn columns_xml(page: &PageSetup) -> String {
    let n = page.columns.max(1);
    let line = if page.column_line && n > 1 { r##"<hp:colLine type="SOLID" width="0.12 mm" color="#000000"/>"## } else { "" };
    if page.x.columns.len() == usize::from(n) && n > 1 {
        let each: String = page.x.columns.iter().map(|c| format!(r#"<hp:colSz width="{}" gap="{}"/>"#, mm_unit(c[0]), mm_unit(c[1]))).collect();
        return format!(r#"<hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="{n}" sameSz="0" sameGap="0">{line}{each}</hp:colPr>"#);
    }
    format!(r#"<hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="{n}" sameSz="1" sameGap="{}">{line}</hp:colPr>"#, mm_unit(page.column_gap.max(0.0)))
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut w = Writer { doc, plan: Plan::new(doc), next_id: 1, footnotes: 0, endnotes: 0, sections: 1, page_format: "DIGIT" };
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
    for pic in &w.plan.pictures {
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
    zip.add_text("Contents/content.hpf", &w.content_hpf())?;
    zip.finish()
}

impl Writer<'_> {
    fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    fn para_attrs(&mut self, para: usize, style: usize, page_break: bool) -> String {
        format!(r#"id="{}" paraPrIDRef="{para}" styleIDRef="{style}" pageBreak="{}" columnBreak="0" merged="0""#, self.id() % 2_147_483_647, u8::from(page_break))
    }

    fn empty_para(&mut self, style: &str, page_break: bool) -> Para {
        let para = self.plan.style_para(style);
        let chars = self.plan.style_chars(style);
        let style_index = self.plan.style(style);
        Para { attrs: self.para_attrs(para, style_index, page_break), runs: format!(r#"<hp:run charPrIDRef="{chars}"><hp:t/></hp:run>"#) }
    }

    fn blocks(&mut self, blocks: &[Block]) -> Vec<Para> {
        let mut out = Vec::new();
        let mut page_break = false;
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    let para = self.paragraph(p, page_break || p.page_break_before);
                    out.push(para);
                    page_break = false;
                    for caption in image_captions(p) {
                        out.push(self.paragraph(&Paragraph::text("caption", caption), false));
                    }
                }
                Block::Table(table) => {
                    let xml = self.table(table);
                    let mut para = self.empty_para("p", page_break);
                    let chars = self.plan.style_chars("p");
                    para.runs = format!(r#"<hp:run charPrIDRef="{chars}">{xml}<hp:t/></hp:run>"#);
                    out.push(para);
                    page_break = false;
                    if !table.caption.is_empty() {
                        let caption = Paragraph::text("caption", &table.caption);
                        out.push(self.paragraph(&caption, false));
                    }
                }
                Block::PageBreak | Block::SectionBreak { .. } => page_break = true,
                // No column break in the format's simple paragraphs: the text goes on.
                Block::ColumnBreak | Block::SubDoc(_) | Block::SubDocEnd => {}
                Block::Rule => {
                    out.push(self.empty_para("p", page_break));
                    page_break = false;
                }
                Block::Toc { levels, label } => {
                    for (level, text, _) in super::toc_entries(self.doc, *levels, label) {
                        let mut p = Paragraph::text("p", &text);
                        p.indent_left = 10.0 * f32::from(level.saturating_sub(1));
                        p.space_after = Some(0.0);
                        out.push(self.paragraph(&p, page_break));
                        page_break = false;
                    }
                }
            }
        }
        if page_break {
            out.push(self.empty_para("p", true));
        }
        out
    }

    fn paragraph(&mut self, p: &Paragraph, page_break: bool) -> Para {
        let para = self.plan.para(p);
        let style = self.plan.style(&p.style);
        let attrs = self.para_attrs(para, style, page_break);
        let base_chars = self.plan.style_chars(&p.style);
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
        for (index, inline) in p.inlines.iter().enumerate() {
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
                    if run.marks.del.is_some() {
                        continue;
                    }
                    let chars = self.plan.chars(&run.marks, &p.style);
                    last_chars = chars;
                    if current.as_ref().is_some_and(|(c, _)| *c != chars) {
                        close(&mut runs, &mut current);
                    }
                    let text = &mut current.get_or_insert_with(|| (chars, String::new())).1;
                    for c in run.text.chars() {
                        match c {
                            '\t' => text.push_str(TAB),
                            '\n' | '\u{b}' => text.push_str("<hp:lineBreak/>"),
                            _ => text.push_str(&esc(c.encode_utf8(&mut [0; 4]))),
                        }
                    }
                }
                Inline::Tab => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str(TAB),
                Inline::Break => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str("<hp:lineBreak/>"),
                Inline::Image(image) => {
                    close(&mut runs, &mut current);
                    if let Some(xml) = self.picture(image) {
                        runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}">{xml}<hp:t/></hp:run>"#));
                    }
                }
                Inline::Note { id, endnote } => {
                    close(&mut runs, &mut current);
                    let xml = self.note(id, *endnote);
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}">{xml}</hp:run>"#));
                }
                Inline::Field { field } if field == "page" => {
                    close(&mut runs, &mut current);
                    runs.push_str(&format!(r#"<hp:run charPrIDRef="{last_chars}"><hp:ctrl><hp:autoNum num="1" numType="PAGE"><hp:autoNumFormat type="{}" userChar="" prefixChar="" suffixChar="" supscript="0"/></hp:autoNum></hp:ctrl></hp:run>"#, self.page_format));
                }
                Inline::Field { field } if hwpplan::page_mark(field).is_some() => {
                    close(&mut runs, &mut current);
                    let mark = match hwpplan::page_mark(field) {
                        Some(hwpplan::PageMark::Number(n)) => format!(r#"<hp:newNum num="{n}" numType="PAGE"/>"#),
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
                Inline::Equation { tex, .. } => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str(&esc(tex)),
                Inline::Shape(shape) => current.get_or_insert_with(|| (last_chars, String::new())).1.push_str(&esc(&shape.text)),
            }
        }
        close(&mut runs, &mut current);
        if let Some((_, id)) = field {
            runs.push_str(&field_end(last_chars, id));
        }
        if runs.is_empty() {
            runs = format!(r#"<hp:run charPrIDRef="{base_chars}"><hp:t/></hp:run>"#);
        }
        Para { attrs, runs }
    }

    fn sub_list(&mut self, blocks: &[Block], valign: &str) -> String {
        self.sub_list_in(blocks, valign, &Default::default())
    }

    fn sub_list_in(&mut self, blocks: &[Block], valign: &str, x: &crate::objx::CellX) -> String {
        let mut paras = self.blocks(blocks);
        if paras.is_empty() {
            paras.push(self.empty_para("p", false));
        }
        let mut list = SUB_LIST.to_string();
        match x.direction.as_str() {
            "down" | "up" => list = list.replace("HORIZONTAL", "VERTICAL"),
            "vertical" => list = list.replace("HORIZONTAL", "VERTICALALL"),
            _ => {}
        }
        if x.no_wrap {
            list = list.replace("\"BREAK\"", "\"SQUEEZE\"");
        }
        let mut out = format!(r#"<hp:subList id="" {list} vertAlign="{valign}">"#);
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
        paras[0].runs.insert_str(0, &format!(r#"<hp:run charPrIDRef="{chars}"><hp:ctrl><hp:autoNum num="{number}" numType="{kind}"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t> </hp:t></hp:run>"#));
        let mut list = format!(r#"<hp:subList id="" {SUB_LIST} vertAlign="TOP">"#);
        for p in paras {
            list.push_str(&format!("<hp:p {}>{}</hp:p>", p.attrs, p.runs));
        }
        list.push_str("</hp:subList>");
        let tag = if endnote { "endNote" } else { "footNote" };
        let inst = self.id();
        format!(r#"<hp:ctrl><hp:{tag} number="{number}" suffixChar="41" instId="{inst}">{list}</hp:{tag}></hp:ctrl>"#)
    }

    fn table(&mut self, table: &Table) -> String {
        let grid = table.grid();
        let rows = grid.len();
        let cols = grid.first().map(|r| r.len()).unwrap_or(0);
        let widths = column_widths(table, cols, self.plan.text_width);
        let heights: Vec<i64> = table.rows.iter().map(|r| hwpplan::unit(r.height).max(1000)).collect();
        let total_width: i64 = widths.iter().sum();
        let total_height: i64 = heights.iter().sum();
        let borders = table.borders != "none";
        let table_fill = if borders { 3 } else { 2 };
        let id = self.id();
        let header_rows = table.header_rows.min(1) > 0 && rows > 1;
        let align = match table.align.as_str() {
            "center" => "CENTER",
            "right" => "RIGHT",
            _ => "LEFT",
        };
        let mut out = format!(
            r#"<hp:tbl id="{id}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="{}" repeatHeader="{}" rowCnt="{rows}" colCnt="{cols}" cellSpacing="{}" borderFillIDRef="{table_fill}" noAdjust="0"><hp:sz width="{total_width}" widthRelTo="ABSOLUTE" height="{total_height}" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="{align}" vertOffset="0" horzOffset="0"/><hp:outMargin left="283" right="283" top="283" bottom="283"/>"#,
            if table.x.keep_rows { "TABLE" } else { "CELL" },
            u8::from(header_rows),
            hwpplan::unit(table.x.spacing)
        );
        let ([l, r, t, b], _) = hwpplan::cell_margin(&[], &table.x.margins);
        out.push_str(&format!(r#"<hp:inMargin left="{l}" right="{r}" top="{t}" bottom="{b}"/>"#));
        for (r, line) in grid.iter().enumerate() {
            out.push_str("<hp:tr>");
            for (c, slot) in line.iter().enumerate() {
                let Some(cell) = slot else { continue };
                let colspan = (cell.colspan.max(1) as usize).min(cols - c);
                let rowspan = (cell.rowspan.max(1) as usize).min(rows - r);
                let width: i64 = widths[c..c + colspan].iter().sum();
                let height: i64 = heights.get(r..r + rowspan).map(|h| h.iter().sum()).unwrap_or(1000);
                let diagonals = [cell.x.diagonal_down.clone(), cell.x.diagonal_up.clone()];
                let fill = match hwpplan_rgb(&cell.shading) {
                    color if color.is_some() || cell.borders.iter().chain(&diagonals).any(|b| !b.is_empty()) => self.plan.fill_all(hwpplan::FillPr { borders, color, sides: cell.borders.clone(), diagonals }),
                    _ => table_fill,
                };
                let valign = match cell.valign.as_str() {
                    "middle" => "CENTER",
                    "bottom" => "BOTTOM",
                    _ => "TOP",
                };
                let list = self.sub_list_in(&cell.blocks, valign, &cell.x);
                let ([ml, mr, mt, mb], own) = hwpplan::cell_margin(&cell.x.margins, &table.x.margins);
                let own = u8::from(own);
                let header = u8::from(header_rows && r == 0);
                out.push_str(&format!(
                    r#"<hp:tc name="" header="{header}" hasMargin="{own}" protect="0" editable="0" dirty="0" borderFillIDRef="{fill}">{list}<hp:cellAddr colAddr="{c}" rowAddr="{r}"/><hp:cellSpan colSpan="{colspan}" rowSpan="{rowspan}"/><hp:cellSz width="{width}" height="{height}"/><hp:cellMargin left="{ml}" right="{mr}" top="{mt}" bottom="{mb}"/></hp:tc>"#
                ));
            }
            out.push_str("</hp:tr>");
        }
        out.push_str("</hp:tbl>");
        out
    }

    fn picture(&mut self, image: &Image) -> Option<String> {
        let (bin, w, h) = self.plan.picture(image)?;
        let id = self.id();
        let inst = self.id();
        let (wrap, align) = image.placement();
        let (treat, text_wrap) = match wrap {
            "square" => ("0", "SQUARE"),
            "topBottom" => ("0", "TOP_AND_BOTTOM"),
            "behind" => ("0", "BEHIND_TEXT"),
            "front" => ("0", "IN_FRONT_OF_TEXT"),
            _ => ("1", "TOP_AND_BOTTOM"),
        };
        let horz = match align {
            "center" => "CENTER",
            "right" => "RIGHT",
            _ => "LEFT",
        };
        let (x, y) = if matches!(wrap, "behind" | "front") { (hwpplan::unit(image.x), hwpplan::unit(image.y)) } else { (0, 0) };
        let margin = hwpplan::unit(image.dist);
        let fx = &image.fx;
        let ([dw, dh], [cl, ct, cr, cb]) = hwpplan::clip(fx, w, h);
        let effect = match fx.tone.as_str() {
            "gray" | "sepia" => "GRAY_SCALE",
            "black" => "BLACK_WHITE",
            _ => "REAL_PIC",
        };
        let (sin, cos) = fx.rotate.to_radians().sin_cos();
        let comment = if image.alt.is_empty() { String::new() } else { format!("<hp:shapeComment>{}</hp:shapeComment>", esc(&image.alt)) };
        Some(format!(
            r#"<hp:pic id="{id}" zOrder="{id}" numberingType="PICTURE" textWrap="{text_wrap}" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="{inst}" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="{w}" height="{h}"/><hp:curSz width="{w}" height="{h}"/><hp:flip horizontal="{flip_h}" vertical="{flip_v}"/><hp:rotationInfo angle="{angle}" centerX="{cx}" centerY="{cy}" rotateimage="1"/><hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="{cos}" e2="{minus}" e3="0" e4="{sin}" e5="{cos}" e6="0"/></hp:renderingInfo><hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="{w}" y="0"/><hc:pt2 x="{w}" y="{h}"/><hc:pt3 x="0" y="{h}"/></hp:imgRect><hp:imgClip left="{cl}" right="{cr}" top="{ct}" bottom="{cb}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="{dw}" dimheight="{dh}"/><hc:img binaryItemIDRef="image{bin}" bright="{}" contrast="{}" effect="{effect}" alpha="{}"/><hp:effects/><hp:sz width="{w}" widthRelTo="ABSOLUTE" height="{h}" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="{treat}" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="{horz}" vertOffset="{y}" horzOffset="{x}"/><hp:outMargin left="{margin}" right="{margin}" top="{margin}" bottom="{margin}"/>{comment}</hp:pic>"#,
            fx.brightness.round(),
            fx.contrast.round(),
            fx.transparency.round(),
            flip_h = u8::from(fx.flip_h),
            flip_v = u8::from(fx.flip_v),
            angle = fx.rotate.round(),
            minus = -sin,
            cx = w / 2,
            cy = h / 2
        ))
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
        let hide_first = u8::from(own && part("firstHeader", &doc.first_header));
        let hide_first_footer = u8::from(own && part("firstFooter", &doc.first_footer));
        // The page's border and colour.
        let sides = if x.has_borders() { x.borders.iter().map(|b| if b.is_empty() { "none".to_string() } else { b.clone() }).collect() } else if doc.look.page_border.is_empty() { Vec::new() } else { vec![doc.look.page_border.clone(); 4] };
        let color = hwpplan_rgb(&doc.look.page_color);
        let page_fill = if sides.is_empty() && color.is_none() { 1 } else { self.plan.fill_sides(false, color, &sides) };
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
        let outline = if self.plan.outline.is_empty() { 0 } else { 1 };
        let note_pr = |place: &str, length: i64| {
            format!(r##"<hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="{length}" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="{place}" beneathText="0"/>"##)
        };
        let border_fill = |kind: &str| format!(r#"<hp:pageBorderFill type="{kind}" borderFillIDRef="{page_fill}" textBorder="{}" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="{space}" right="{space}" top="{space}" bottom="{space}"/></hp:pageBorderFill>"#, if x.border_text { "CONTENT" } else { "PAPER" });
        let start = if page.start_number > 1 || (x.restart && !first) { page.start_number.max(1) } else { 0 };
        let mut out = format!(
            r#"<hp:run charPrIDRef="{chars}"><hp:secPr id="" textDirection="{direction}" spaceColumns="{gap}" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="{outline}" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0"><hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="{starts}" page="{start}" pic="0" tbl="0" equation="0"/><hp:visibility hideFirstHeader="{hide_first}" hideFirstFooter="{hide_first_footer}" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="{show_lines}"/>{line_shape}<hp:pagePr landscape="{landscape}" width="{paper_w}" height="{paper_h}" gutterType="{gutter_type}"><hp:margin header="{header}" footer="{footer}" gutter="{gutter}" left="{left}" right="{right}" top="{top}" bottom="{bottom}"/></hp:pagePr><hp:footNotePr>{}</hp:footNotePr><hp:endNotePr>{}</hp:endNotePr>{}{}{}</hp:secPr><hp:ctrl>{columns}</hp:ctrl>"#,
            note_pr("EACH_COLUMN", -1),
            note_pr("END_OF_DOCUMENT", 14692344),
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
            let tag = if footer { "footer" } else { "header" };
            let apply = ["BOTH", "EVEN", "ODD"][apply as usize];
            let list = self.sub_list(blocks, if tag == "header" { "TOP" } else { "BOTTOM" });
            let id = self.id();
            out.push_str(&format!(r#"<hp:ctrl><hp:{tag} id="{id}" applyPageType="{apply}">{list}</hp:{tag}></hp:ctrl>"#));
        }
        out.push_str("</hp:run>");
        out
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
            let line = if fill.borders { "SOLID" } else { "NONE" };
            let side = |name: &str| {
                use crate::cellborders::{parts, BOTTOM, LEFT, RIGHT, TOP};
                let k = match name { "leftBorder" => LEFT, "rightBorder" => RIGHT, "topBorder" => TOP, _ => BOTTOM };
                match fill.sides.get(k).filter(|b| !b.is_empty()) {
                    None => format!(r##"<hh:{name} type="{line}" width="0.12 mm" color="#000000"/>"##),
                    Some(b) => match parts(b) {
                        None => format!(r##"<hh:{name} type="NONE" width="0.12 mm" color="#000000"/>"##),
                        Some((w, style, color)) => format!(r##"<hh:{name} type="{}" width="{} mm" color="{}"/>"##, crate::hwpfields::line_name(style), crate::hwpfields::WIDTHS[crate::hwpfields::width_number(w)], color.to_uppercase()),
                    },
                }
            };
            let brush = match fill.color {
                Some(c) => format!(r##"<hc:fillBrush><hc:winBrush faceColor="{}" hatchColor="#999999" alpha="0"/></hc:fillBrush>"##, hex(c)),
                None if i == 1 => r##"<hc:fillBrush><hc:winBrush faceColor="none" hatchColor="#999999" alpha="0"/></hc:fillBrush>"##.to_string(),
                None => String::new(),
            };
            let [down, up] = fill.diagonals.each_ref().map(|d| crate::cellborders::parts(d));
            let (dw, dstyle, dcolor) = down.clone().or_else(|| up.clone()).unwrap_or((0.3, "solid", "#000000".into()));
            let on = |d: bool| if d { "CENTER" } else { "NONE" };
            out.push_str(&format!(
                r##"<hh:borderFill id="{}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="{}" Crooked="0" isCounter="0"/><hh:backSlash type="{}" Crooked="0" isCounter="0"/>{}{}{}{}<hh:diagonal type="{}" width="{} mm" color="{}"/>{brush}</hh:borderFill>"##,
                i + 1,
                on(up.is_some()),
                on(down.is_some()),
                side("leftBorder"),
                side("rightBorder"),
                side("topBorder"),
                side("bottomBorder"),
                crate::hwpfields::line_name(dstyle),
                crate::hwpfields::WIDTHS[crate::hwpfields::width_number(dw)],
                dcolor.to_uppercase(),
            ));
        }
        out.push_str("</hh:borderFills>");
        out.push_str(&format!(r#"<hh:charProperties itemCnt="{}">"#, plan.chars.len()));
        for (i, c) in plan.chars.iter().enumerate() {
            let all = |v: &str| format!(r#"hangul="{v}" latin="{v}" hanja="{v}" japanese="{v}" other="{v}" symbol="{v}" user="{v}""#);
            let shade = c.shade.map(hex).unwrap_or_else(|| "none".into());
            let underline = if c.underline.is_empty() {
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
                r##"<hh:charPr id="{i}" height="{}" textColor="{}" shadeColor="{shade}" useFontSpace="0" useKerning="0" symMark="{}" borderFillIDRef="{}"><hh:fontRef {}/><hh:ratio {}/><hh:spacing {}/><hh:relSz {}/><hh:offset {}/>{}{}{underline}<hh:strikeout shape="{}" color="#000000"/><hh:outline type="{}"/>{}{}{}</hh:charPr>"##,
                c.height,
                hex(c.color),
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
                if c.sup { "<hh:supscript/>" } else { "" },
                if c.sub { "<hh:subscript/>" } else { "" },
            ));
        }
        out.push_str("</hh:charProperties>");
        out.push_str(r#"<hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>"#);
        if !plan.numberings.is_empty() || !plan.outline.is_empty() {
            out.push_str(&format!(r#"<hh:numberings itemCnt="{}">"#, plan.numberings.len() + usize::from(!plan.outline.is_empty())));
            if !plan.outline.is_empty() {
                out.push_str(r#"<hh:numbering id="1" start="0">"#);
                for k in 0..7 {
                    let l = plan.outline.get(k).cloned().unwrap_or_default();
                    out.push_str(&format!(r#"<hh:paraHead start="{}" level="{}" align="LEFT" useInstWidth="1" autoIndent="1" widthAdjust="0" textOffsetType="PERCENT" textOffset="50" numFormat="{}" charPrIDRef="4294967295" checkable="0">{}</hh:paraHead>"#, l.start.max(1), k + 1, number_format(&l.format), esc(&crate::hwpfields::level_text(&l.text))));
                }
                out.push_str("</hh:numbering>");
            }
            for (i, def) in plan.numberings.iter().enumerate() {
                out.push_str(&format!(r#"<hh:numbering id="{}" start="0">"#, i + 1 + usize::from(!plan.outline.is_empty())));
                for level in 1..=7 {
                    let text = crate::pagex::list_parts(&def.format).1.map_or_else(|| format!("^{level}."), crate::hwpfields::level_text);
                    out.push_str(&format!(r#"<hh:paraHead start="1" level="{level}" align="LEFT" useInstWidth="1" autoIndent="1" widthAdjust="0" textOffsetType="PERCENT" textOffset="50" numFormat="{}" charPrIDRef="4294967295" checkable="0">{}</hh:paraHead>"#, number_format(&def.format), esc(&text)));
                }
                out.push_str("</hh:numbering>");
            }
            out.push_str("</hh:numberings>");
        }
        if !plan.bullets.is_empty() {
            out.push_str(&format!(r#"<hh:bullets itemCnt="{}">"#, plan.bullets.len()));
            for (i, def) in plan.bullets.iter().enumerate() {
                out.push_str(&format!(
                    r#"<hh:bullet id="{}" char="{}" useImage="0"><hh:paraHead level="0" align="LEFT" useInstWidth="0" autoIndent="1" widthAdjust="0" textOffsetType="PERCENT" textOffset="50" numFormat="DIGIT" charPrIDRef="4294967295" checkable="0"/></hh:bullet>"#,
                    i + 1,
                    bullet_char(&def.format)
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
                    if p.fixed { "FIXED" } else if p.at_least { "AT_LEAST" } else { "PERCENT" },
                    if p.fixed || p.at_least { v(p.line) } else { p.line }
                )
            };
            out.push_str(&format!(
                r#"<hh:paraPr id="{i}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="{}" checked="0"><hh:align horizontal="{align}" vertical="{}"/><hh:heading type="{head}" idRef="{id_ref}" level="{level}"/><hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="{}" widowOrphan="{}" keepWithNext="{}" keepLines="{}" pageBreakBefore="0" lineWrap="BREAK"/><hh:autoSpacing eAsianEng="0" eAsianNum="0"/><hp:switch><hp:case hp:required-namespace="{UNIT_CHAR_NS}">{}</hp:case><hp:default>{}</hp:default></hp:switch><hh:border borderFillIDRef="{}" offsetLeft="{pad}" offsetRight="{pad}" offsetTop="{pad}" offsetBottom="{pad}" connect="0" ignoreMargin="0"/></hh:paraPr>"#,
                u8::from(p.no_line_numbers),
                ["BASELINE", "TOP", "CENTER", "BOTTOM"][usize::from(p.valign)],
                if p.letters == Some(true) { "BREAK_WORD" } else { "KEEP_WORD" },
                u8::from(p.widows),
                u8::from(p.keep_with_next),
                u8::from(p.keep_lines),
                margin(2),
                margin(1),
                p.fill,
                pad = p.pad
            ));
        }
        out.push_str("</hh:paraProperties>");
        out.push_str(&format!(r#"<hh:styles itemCnt="{}">"#, plan.styles.len()));
        for (i, s) in plan.styles.iter().enumerate() {
            out.push_str(&format!(r#"<hh:style id="{i}" type="PARA" name="{}" engName="{}" paraPrIDRef="{}" charPrIDRef="{}" nextStyleIDRef="0" langID="1042" lockForm="0"/>"#, esc(s.name), esc(s.eng), s.para, s.chars));
        }
        out.push_str("</hh:styles>");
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
            out.push_str(&format!(r#"<opf:item id="image{id}" href="BinData/image{id}.{}" media-type="{}" isEmbeded="1"/>"#, pic.ext, pic.mime, id = pic.id));
        }
        for i in 0..self.sections {
            out.push_str(&format!(r#"<opf:item id="section{i}" href="Contents/section{i}.xml" media-type="application/xml"/>"#));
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

fn hwpplan_rgb(color: &str) -> Option<(u8, u8, u8)> {
    util::rgb(&util::normalize_color(color))
}
