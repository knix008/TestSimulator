//! Page setup, print names, page breaks, shown formulas and ignored errors in the file formats (xlsx, ods, xls).

use crate::addr::{cell_name, Rect};
use crate::audit::IgnoredError;
use crate::model::Sheet;
use crate::pagesetup::{area_ref, paper_code, paper_of_code, titles_ref};
use crate::util::{attr, child, children, xml_escape, Node};
use std::fmt::Write as _;

fn yes(n: Node, k: &str) -> Option<bool> {
    attr(n, k).map(|v| v == "1" || v == "true")
}

fn num(n: Node, k: &str) -> Option<f64> {
    attr(n, k).and_then(|v| v.parse::<f64>().ok())
}

// ───────────────────────── xlsx

/// `<pageSetUpPr>` inside `<sheetPr>` (fit to pages), or nothing.
pub fn xlsx_sheet_pr(sheet: &Sheet) -> &'static str {
    if sheet.page.fit {
        "<pageSetUpPr fitToPage=\"1\"/>"
    } else {
        ""
    }
}

/// `xlsx_page_xml` for a chart sheet, whose form has margins, the page and headers only.
pub fn xlsx_chart_page_xml(sheet: &Sheet) -> String {
    let mut plain = sheet.clone();
    let p = &mut plain.page;
    (p.center_h, p.center_v, p.headings, p.gridlines, p.fit, p.scale) = (false, false, false, false, false, 100);
    (p.page_order, p.notes, p.errors) = Default::default();
    (p.row_breaks, p.col_breaks) = Default::default();
    xlsx_page_xml(&plain)
}

/// The elements from `printOptions` to `ignoredErrors`, in schema order (they replace a bare `pageMargins`).
pub fn xlsx_page_xml(sheet: &Sheet) -> String {
    let p = &sheet.page;
    let mut x = String::new();
    if p.center_h || p.center_v || p.headings || p.gridlines {
        x.push_str("<printOptions");
        for (k, v) in [("horizontalCentered", p.center_h), ("verticalCentered", p.center_v), ("headings", p.headings), ("gridLines", p.gridlines)] {
            if v {
                let _ = write!(x, " {k}=\"1\"");
            }
        }
        x.push_str("/>");
    }
    let m = &p.margins;
    let _ = write!(x, "<pageMargins left=\"{}\" right=\"{}\" top=\"{}\" bottom=\"{}\" header=\"{}\" footer=\"{}\"/>", m.left, m.right, m.top, m.bottom, m.header, m.footer);
    let mut ps = format!("<pageSetup paperSize=\"{}\"", paper_code(&p.paper));
    if p.scale != 100 {
        let _ = write!(ps, " scale=\"{}\"", p.scale);
    }
    if p.first_page.is_some() {
        let _ = write!(ps, " firstPageNumber=\"{}\"", p.first_page.unwrap_or(1));
    }
    if p.fit {
        let _ = write!(ps, " fitToWidth=\"{}\" fitToHeight=\"{}\"", p.fit_width, p.fit_height);
    }
    if p.page_order == "overThenDown" {
        ps.push_str(" pageOrder=\"overThenDown\"");
    }
    let _ = write!(ps, " orientation=\"{}\"", if p.landscape { "landscape" } else { "portrait" });
    if p.black_white {
        ps.push_str(" blackAndWhite=\"1\"");
    }
    if p.draft {
        ps.push_str(" draft=\"1\"");
    }
    if !p.notes.is_empty() {
        let _ = write!(ps, " cellComments=\"{}\"", xml_escape(&p.notes));
    }
    if p.first_page.is_some() {
        ps.push_str(" useFirstPageNumber=\"1\"");
    }
    if !p.errors.is_empty() {
        let _ = write!(ps, " errors=\"{}\"", xml_escape(&p.errors));
    }
    ps.push_str("/>");
    x.push_str(&ps);
    let h = &p.header_footer;
    if !h.is_empty() || h.different_first || h.different_odd_even {
        x.push_str("<headerFooter");
        if h.different_odd_even {
            x.push_str(" differentOddEven=\"1\"");
        }
        if h.different_first {
            x.push_str(" differentFirst=\"1\"");
        }
        if !h.scale_with_doc {
            x.push_str(" scaleWithDoc=\"0\"");
        }
        if !h.align_with_margins {
            x.push_str(" alignWithMargins=\"0\"");
        }
        x.push('>');
        for (k, v) in [("oddHeader", &h.odd_header), ("oddFooter", &h.odd_footer), ("evenHeader", &h.even_header), ("evenFooter", &h.even_footer), ("firstHeader", &h.first_header), ("firstFooter", &h.first_footer)] {
            if !v.is_empty() {
                let _ = write!(x, "<{k}>{}</{k}>", xml_escape(v));
            }
        }
        x.push_str("</headerFooter>");
    }
    for (tag, list, max) in [("rowBreaks", &p.row_breaks, 16383), ("colBreaks", &p.col_breaks, 1_048_575)] {
        if !list.is_empty() {
            let _ = write!(x, "<{tag} count=\"{0}\" manualBreakCount=\"{0}\">", list.len());
            for b in list.iter() {
                let _ = write!(x, "<brk id=\"{b}\" max=\"{max}\" man=\"1\"/>");
            }
            let _ = write!(x, "</{tag}>");
        }
    }
    if !sheet.ignored_errors.is_empty() {
        x.push_str("<ignoredErrors>");
        for e in &sheet.ignored_errors {
            if let Some(a) = xlsx_error_attr(&e.kind) {
                let _ = write!(x, "<ignoredError sqref=\"{}\" {a}=\"1\"/>", cell_name(e.r, e.c));
            }
        }
        x.push_str("</ignoredErrors>");
    }
    x
}

fn xlsx_error_attr(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "error" => "evalError",
        "inconsistent" => "formula",
        "omitsAdjacent" => "formulaRange",
        "numberText" => "numberStoredAsText",
        "unlockedFormula" => "unlockedFormula",
        _ => return None,
    })
}

/// The `_xlnm.Print_Area` and `_xlnm.Print_Titles` names of a sheet.
pub fn xlsx_names(si: usize, sheet: &Sheet) -> String {
    let mut x = String::new();
    if !sheet.page.print_area.is_empty() {
        let refs: Vec<String> = sheet.page.print_area.iter().map(|r| area_ref(&sheet.name, r)).collect();
        let _ = write!(x, "<definedName name=\"_xlnm.Print_Area\" localSheetId=\"{si}\">{}</definedName>", xml_escape(&refs.join(",")));
    }
    if let Some(t) = titles_ref(&sheet.name, &sheet.page) {
        let _ = write!(x, "<definedName name=\"_xlnm.Print_Titles\" localSheetId=\"{si}\">{}</definedName>", xml_escape(&t));
    }
    x
}

/// Reads the page setup, breaks, shown formulas and ignored errors of a worksheet.
pub fn xlsx_read(ws: Node, sheet: &mut Sheet) {
    let p = &mut sheet.page;
    if let Some(sp) = child(ws, "sheetPr").and_then(|x| child(x, "pageSetUpPr")) {
        p.fit = yes(sp, "fitToPage") == Some(true);
    }
    if let Some(v) = child(ws, "sheetViews").and_then(|v| child(v, "sheetView")) {
        sheet.show_formulas = yes(v, "showFormulas") == Some(true);
    }
    if let Some(o) = child(ws, "printOptions") {
        p.center_h = yes(o, "horizontalCentered") == Some(true);
        p.center_v = yes(o, "verticalCentered") == Some(true);
        p.headings = yes(o, "headings") == Some(true);
        p.gridlines = yes(o, "gridLines") == Some(true);
    }
    if let Some(m) = child(ws, "pageMargins") {
        let g = |k: &str, d: f64| num(m, k).filter(|v| (0.0..=20.0).contains(v)).unwrap_or(d);
        p.margins.left = g("left", 0.7);
        p.margins.right = g("right", 0.7);
        p.margins.top = g("top", 0.75);
        p.margins.bottom = g("bottom", 0.75);
        p.margins.header = g("header", 0.3);
        p.margins.footer = g("footer", 0.3);
    }
    if let Some(s) = child(ws, "pageSetup") {
        p.paper = paper_of_code(num(s, "paperSize").unwrap_or(9.0) as u32).to_string();
        p.scale = (num(s, "scale").unwrap_or(100.0) as u32).clamp(10, 400);
        p.fit_width = num(s, "fitToWidth").unwrap_or(1.0) as u32;
        p.fit_height = num(s, "fitToHeight").unwrap_or(1.0) as u32;
        p.page_order = if attr(s, "pageOrder") == Some("overThenDown") { "overThenDown" } else { "downThenOver" }.into();
        p.landscape = attr(s, "orientation") == Some("landscape");
        p.black_white = yes(s, "blackAndWhite") == Some(true);
        p.draft = yes(s, "draft") == Some(true);
        p.notes = attr(s, "cellComments").filter(|v| matches!(*v, "atEnd" | "asDisplayed")).unwrap_or("").into();
        p.errors = attr(s, "errors").filter(|v| matches!(*v, "blank" | "dash" | "NA")).unwrap_or("").into();
        if yes(s, "useFirstPageNumber") == Some(true) {
            p.first_page = Some(num(s, "firstPageNumber").unwrap_or(1.0).max(0.0) as u32);
        }
    }
    if let Some(h) = child(ws, "headerFooter") {
        let hf = &mut p.header_footer;
        hf.different_odd_even = yes(h, "differentOddEven") == Some(true);
        hf.different_first = yes(h, "differentFirst") == Some(true);
        hf.scale_with_doc = yes(h, "scaleWithDoc") != Some(false);
        hf.align_with_margins = yes(h, "alignWithMargins") != Some(false);
        let t = |k: &str| child(h, k).and_then(|n| n.text()).unwrap_or("").to_string();
        hf.odd_header = t("oddHeader");
        hf.odd_footer = t("oddFooter");
        hf.even_header = t("evenHeader");
        hf.even_footer = t("evenFooter");
        hf.first_header = t("firstHeader");
        hf.first_footer = t("firstFooter");
    }
    let breaks = |tag: &str| -> Vec<u32> {
        let mut v: Vec<u32> = child(ws, tag).map(|b| children(b, "brk").filter_map(|k| num(k, "id")).map(|x| x as u32).filter(|&x| x > 0).collect()).unwrap_or_default();
        v.sort_unstable();
        v.dedup();
        v
    };
    p.row_breaks = breaks("rowBreaks");
    p.col_breaks = breaks("colBreaks");
    if let Some(ie) = child(ws, "ignoredErrors") {
        for e in children(ie, "ignoredError") {
            let Some(sqref) = attr(e, "sqref") else { continue };
            for kind in ["error", "inconsistent", "omitsAdjacent", "numberText", "unlockedFormula"] {
                if xlsx_error_attr(kind).is_some_and(|a| yes(e, a) == Some(true)) {
                    for part in sqref.split_whitespace() {
                        if let Some(r) = Rect::parse(part).filter(|r| r.area() <= 10_000) {
                            for rr in r.r1..=r.r2 {
                                for cc in r.c1..=r.c2 {
                                    sheet.ignored_errors.push(IgnoredError { r: rr, c: cc, kind: kind.into() });
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

// ───────────────────────── ods

/// Page style properties (`style:page-layout-properties` attributes and children) for a sheet's page style.
/// Returns (page-layout element, master-page element) for the names `Mpm<n>` / `Mp<n>`.
pub fn ods_page_style(n: usize, sheet: &Sheet) -> (String, String) {
    let p = &sheet.page;
    let (w, h) = p.paper_mm();
    let m = &p.margins;
    let cm = |inch: f64| format!("{:.3}cm", inch * 2.54);
    let mut print = Vec::new();
    if p.gridlines {
        print.push("grid");
    }
    if p.headings {
        print.push("headers");
    }
    print.extend(["charts", "drawings", "objects", "zero-values"]);
    let scale = if p.fit {
        if p.fit_height == 0 || p.fit_width == 0 {
            format!(" style:scale-to-X=\"{}\" style:scale-to-Y=\"{}\"", p.fit_width.max(1), p.fit_height.max(1))
        } else {
            format!(" style:scale-to-X=\"{}\" style:scale-to-Y=\"{}\"", p.fit_width, p.fit_height)
        }
    } else {
        format!(" style:scale-to=\"{}%\"", p.scale)
    };
    let center = match (p.center_h, p.center_v) {
        (true, true) => " style:table-centering=\"both\"",
        (true, false) => " style:table-centering=\"horizontal\"",
        (false, true) => " style:table-centering=\"vertical\"",
        _ => "",
    };
    let layout = format!(
        "<style:page-layout style:name=\"Mpm{n}\"><style:page-layout-properties fo:page-width=\"{w:.1}mm\" fo:page-height=\"{h:.1}mm\" style:print-orientation=\"{}\" \
         fo:margin-top=\"{}\" fo:margin-bottom=\"{}\" fo:margin-left=\"{}\" fo:margin-right=\"{}\" style:print=\"{}\" style:print-page-order=\"{}\"{scale}{center}{}/>\
         <style:header-style><style:header-footer-properties fo:min-height=\"0cm\" fo:margin-bottom=\"{}\"/></style:header-style>\
         <style:footer-style><style:header-footer-properties fo:min-height=\"0cm\" fo:margin-top=\"{}\"/></style:footer-style></style:page-layout>",
        if p.landscape { "landscape" } else { "portrait" },
        cm(m.header),
        cm(m.footer),
        cm(m.left),
        cm(m.right),
        print.join(" "),
        if p.page_order == "overThenDown" { "ltr" } else { "ttb" },
        p.first_page.map(|f| format!(" style:first-page-number=\"{f}\"")).unwrap_or_default(),
        cm((m.top - m.header).max(0.0)),
        cm((m.bottom - m.footer).max(0.0)),
    );
    let hf = &p.header_footer;
    let region = |text: &str| -> String {
        if text.is_empty() {
            return String::new();
        }
        let s = split_sections(text);
        let mut x = String::new();
        for (tag, t) in [("style:region-left", &s[0]), ("style:region-center", &s[1]), ("style:region-right", &s[2])] {
            if !t.is_empty() {
                let _ = write!(x, "<{tag}><text:p>{}</text:p></{tag}>", ods_fields(t));
            }
        }
        x
    };
    let mut master = format!("<style:master-page style:name=\"Mp{n}\" style:page-layout-name=\"Mpm{n}\">");
    let header = region(&hf.odd_header);
    let footer = region(&hf.odd_footer);
    if !header.is_empty() || !hf.even_header.is_empty() || !hf.first_header.is_empty() {
        let _ = write!(master, "<style:header>{header}</style:header>");
        if hf.different_odd_even {
            let _ = write!(master, "<style:header-left>{}</style:header-left>", region(&hf.even_header));
        }
        if hf.different_first {
            let _ = write!(master, "<style:header-first>{}</style:header-first>", region(&hf.first_header));
        }
    }
    if !footer.is_empty() || !hf.even_footer.is_empty() || !hf.first_footer.is_empty() {
        let _ = write!(master, "<style:footer>{footer}</style:footer>");
        if hf.different_odd_even {
            let _ = write!(master, "<style:footer-left>{}</style:footer-left>", region(&hf.even_footer));
        }
        if hf.different_first {
            let _ = write!(master, "<style:footer-first>{}</style:footer-first>", region(&hf.first_footer));
        }
    }
    master.push_str("</style:master-page>");
    (layout, master)
}

/// `&L…&C…&R…` → the three section texts (codes kept).
pub fn split_sections(text: &str) -> [String; 3] {
    let mut out: [String; 3] = Default::default();
    let mut sec = 1;
    let mut it = text.chars().peekable();
    while let Some(ch) = it.next() {
        if ch == '&' {
            match it.peek().copied() {
                Some('L') => {
                    sec = 0;
                    it.next();
                    continue;
                }
                Some('C') => {
                    sec = 1;
                    it.next();
                    continue;
                }
                Some('R') => {
                    sec = 2;
                    it.next();
                    continue;
                }
                _ => {}
            }
        }
        out[sec].push(ch);
    }
    out
}

/// A section's codes as ods text fields.
fn ods_fields(t: &str) -> String {
    let mut x = String::new();
    let mut it = t.chars().peekable();
    while let Some(ch) = it.next() {
        if ch != '&' {
            x.push_str(&xml_escape(&ch.to_string()));
            continue;
        }
        match it.next() {
            Some('P') => x.push_str("<text:page-number>1</text:page-number>"),
            Some('N') => x.push_str("<text:page-count>1</text:page-count>"),
            Some('D') => x.push_str("<text:date/>"),
            Some('T') => x.push_str("<text:time/>"),
            Some('F') => x.push_str("<text:file-name text:display=\"name-and-extension\"/>"),
            Some('A') => x.push_str("<text:sheet-name/>"),
            Some('&') => x.push_str("&amp;"),
            Some('"') => {
                for c in it.by_ref() {
                    if c == '"' {
                        break;
                    }
                }
            }
            Some(c) if c.is_ascii_digit() => {
                while it.peek().is_some_and(|c| c.is_ascii_digit()) {
                    it.next();
                }
            }
            // A colour: the format has no place for it here.
            Some('K') => {
                it.by_ref().take(6).for_each(drop);
            }
            _ => {}
        }
    }
    x
}

/// The ods text of a header/footer region back into codes.
fn codes_of_region(n: Node) -> String {
    let mut s = String::new();
    fn walk(n: Node, s: &mut String, first: &mut bool) {
        for c in n.children() {
            if c.is_text() {
                s.push_str(&c.text().unwrap_or("").replace('&', "&&"));
            } else if c.is_element() {
                match c.tag_name().name() {
                    "page-number" => s.push_str("&P"),
                    "page-count" => s.push_str("&N"),
                    "date" => s.push_str("&D"),
                    "time" => s.push_str("&T"),
                    "file-name" => s.push_str("&F"),
                    "sheet-name" => s.push_str("&A"),
                    "p" => {
                        if !*first {
                            s.push('\n');
                        }
                        *first = false;
                        walk(c, s, first);
                    }
                    _ => walk(c, s, first),
                }
            }
        }
    }
    let mut first = true;
    walk(n, &mut s, &mut first);
    s
}

fn hf_of(n: Option<Node>) -> String {
    let Some(n) = n else { return String::new() };
    let mut out = String::new();
    let mut any = false;
    for (tag, code) in [("region-left", "&L"), ("region-center", "&C"), ("region-right", "&R")] {
        if let Some(r) = child(n, tag) {
            let t = codes_of_region(r);
            if !t.is_empty() {
                out.push_str(code);
                out.push_str(&t);
            }
            any = true;
        }
    }
    if !any {
        let t = codes_of_region(n);
        if !t.is_empty() {
            out = format!("&C{t}");
        }
    }
    out
}

fn shown<'a, 'i>(n: Option<Node<'a, 'i>>) -> Option<Node<'a, 'i>> {
    n.filter(|x| attr(*x, "display") != Some("false"))
}

fn length_inch(v: &str) -> Option<f64> {
    let v = v.trim();
    let (n, unit) = v.split_at(v.find(|c: char| c.is_ascii_alphabetic() || c == '%').unwrap_or(v.len()));
    let n: f64 = n.parse().ok()?;
    Some(match unit {
        "cm" => n / 2.54,
        "mm" => n / 25.4,
        "in" | "inch" => n,
        "pt" => n / 72.0,
        "pc" => n / 6.0,
        _ => return None,
    })
}

/// Reads a sheet's page style (the page layout and master page the table's style names).
pub fn ods_read_page(layout: Option<Node>, master: Option<Node>, sheet: &mut Sheet) {
    let p = &mut sheet.page;
    if let Some(pl) = layout.and_then(|l| child(l, "page-layout-properties")) {
        let a = |k: &str| attr(pl, k);
        let (w, h) = (a("page-width").and_then(length_inch).unwrap_or(0.0) * 25.4, a("page-height").and_then(length_inch).unwrap_or(0.0) * 25.4);
        p.landscape = a("print-orientation") == Some("landscape") || (w > h + 1.0);
        let (pw, ph) = if w > h { (h, w) } else { (w, h) };
        for name in ["A4", "A3", "A5", "B4", "B5", "Letter", "Legal", "Tabloid"] {
            let (x, y) = crate::pagesetup::paper_size(name);
            if (x - pw).abs() < 2.0 && (y - ph).abs() < 2.0 {
                p.paper = name.into();
            }
        }
        let print = a("print").unwrap_or("");
        p.gridlines = print.split_whitespace().any(|x| x == "grid");
        p.headings = print.split_whitespace().any(|x| x == "headers");
        p.page_order = if a("print-page-order") == Some("ltr") { "overThenDown" } else { "downThenOver" }.into();
        if let Some(s) = a("scale-to").and_then(|s| s.trim_end_matches('%').parse::<f64>().ok()) {
            p.scale = (s.round() as u32).clamp(10, 400);
        }
        let (sx, sy) = (a("scale-to-X").and_then(|v| v.parse::<u32>().ok()), a("scale-to-Y").and_then(|v| v.parse::<u32>().ok()));
        if sx.is_some() || sy.is_some() {
            p.fit = true;
            p.fit_width = sx.unwrap_or(0);
            p.fit_height = sy.unwrap_or(0);
        }
        if let Some(n) = a("scale-to-pages").and_then(|v| v.parse::<u32>().ok()) {
            p.fit = true;
            p.fit_width = n;
            p.fit_height = n;
        }
        match a("table-centering") {
            Some("both") => (p.center_h, p.center_v) = (true, true),
            Some("horizontal") => p.center_h = true,
            Some("vertical") => p.center_v = true,
            _ => {}
        }
        p.first_page = a("first-page-number").and_then(|v| v.parse().ok());
        let m = &mut p.margins;
        let (mt, mb) = (a("margin-top").and_then(length_inch), a("margin-bottom").and_then(length_inch));
        if let Some(v) = a("margin-left").and_then(length_inch) {
            m.left = v;
        }
        if let Some(v) = a("margin-right").and_then(length_inch) {
            m.right = v;
        }
        let gap = |tag: &str, k: &str| layout.and_then(|l| child(l, tag)).and_then(|s| child(s, "header-footer-properties")).and_then(|x| attr(x, k)).and_then(length_inch);
        if let Some(v) = mt {
            m.header = v;
            m.top = v + gap("header-style", "margin-bottom").unwrap_or(0.45);
        }
        if let Some(v) = mb {
            m.footer = v;
            m.bottom = v + gap("footer-style", "margin-top").unwrap_or(0.45);
        }
    }
    if let Some(mp) = master {
        let hf = &mut p.header_footer;
        hf.odd_header = hf_of(shown(child(mp, "header")));
        hf.odd_footer = hf_of(shown(child(mp, "footer")));
        if let Some(l) = shown(child(mp, "header-left")) {
            hf.even_header = hf_of(Some(l));
            hf.different_odd_even = true;
        }
        if let Some(l) = shown(child(mp, "footer-left")) {
            hf.even_footer = hf_of(Some(l));
            hf.different_odd_even = true;
        }
        if let Some(l) = shown(child(mp, "header-first")) {
            hf.first_header = hf_of(Some(l));
            hf.different_first = true;
        }
        if let Some(l) = shown(child(mp, "footer-first")) {
            hf.first_footer = hf_of(Some(l));
            hf.different_first = true;
        }
    }
}

/// `table:print-ranges` of a table (`Sheet1.A1:D20 Sheet1.F1:G5`).
pub fn ods_print_ranges(sheet: &Sheet) -> Option<String> {
    if sheet.page.print_area.is_empty() {
        return None;
    }
    let q = ods_sheet(&sheet.name);
    Some(sheet.page.print_area.iter().map(|r| format!("{q}.{}:{q}.{}", cell_name(r.r1, r.c1), cell_name(r.r2, r.c2))).collect::<Vec<_>>().join(" "))
}

fn ods_sheet(name: &str) -> String {
    if name.chars().all(|c| c.is_alphanumeric() || c == '_') {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

/// Reads `table:print-ranges`.
pub fn ods_read_print_ranges(text: &str, sheet: &mut Sheet) {
    for part in text.split_whitespace() {
        let cells: Vec<String> = part.split(':').map(|x| x.rsplit_once('.').map(|(_, c)| c).unwrap_or(x).replace('$', "")).collect();
        let r = match cells.as_slice() {
            [a] => Rect::parse(a),
            [a, b] => Rect::parse(&format!("{a}:{b}")),
            _ => None,
        };
        if let Some(r) = r {
            sheet.page.print_area.push(r);
        }
    }
}

/// Reads a table's print ranges, its page style (through the table style's master page) and its manual
/// page breaks (rows and columns whose style breaks before them).
pub fn ods_read_table(t: Node, docs: &[&roxmltree::Document], sheet: &mut Sheet) {
    if let Some(pr) = attr(t, "print-ranges") {
        ods_read_print_ranges(pr, sheet);
    }
    let styles: Vec<Node> = docs.iter().flat_map(|d| d.descendants()).filter(|n| n.is_element() && matches!(n.tag_name().name(), "style" | "master-page" | "page-layout")).collect();
    let find = |tag: &str, name: &str| styles.iter().copied().find(|n| n.tag_name().name() == tag && attr(*n, "name") == Some(name));
    let master = attr(t, "style-name").and_then(|s| find("style", s)).and_then(|s| attr(s, "master-page-name")).and_then(|m| find("master-page", m));
    if let Some(mp) = master {
        let layout = attr(mp, "page-layout-name").and_then(|l| find("page-layout", l));
        ods_read_page(layout, Some(mp), sheet);
    }
    let breaks = |family: &str, prop: &str| -> std::collections::HashSet<String> {
        styles
            .iter()
            .filter(|n| n.tag_name().name() == "style" && attr(**n, "family") == Some(family))
            .filter(|n| child(**n, prop).and_then(|p| attr(p, "break-before")) == Some("page"))
            .filter_map(|n| attr(*n, "name").map(String::from))
            .collect()
    };
    let (row_brk, col_brk) = (breaks("table-row", "table-row-properties"), breaks("table-column", "table-column-properties"));
    if row_brk.is_empty() && col_brk.is_empty() {
        return;
    }
    let own = |n: &Node| n.ancestors().skip(1).find(|a| a.tag_name().name() == "table") == Some(t);
    for (tag, rep, set, out) in [("table-row", "number-rows-repeated", &row_brk, &mut sheet.page.row_breaks), ("table-column", "number-columns-repeated", &col_brk, &mut sheet.page.col_breaks)] {
        let mut i = 0u32;
        for n in t.descendants().filter(|n| n.is_element() && n.tag_name().name() == tag && own(n)) {
            let k = attr(n, rep).and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).max(1);
            if i > 0 && attr(n, "style-name").is_some_and(|s| set.contains(s)) {
                out.push(i);
            }
            i = i.saturating_add(k);
            if i > 1_048_576 {
                break;
            }
        }
    }
}

// ───────────────────────── xls

/// BIFF8 record ids used here.
pub mod biff {
    pub const HEADER: u16 = 0x0014;
    pub const FOOTER: u16 = 0x0015;
    pub const VCENTER: u16 = 0x0084;
    pub const HCENTER: u16 = 0x0083;
    pub const LEFTMARGIN: u16 = 0x0026;
    pub const RIGHTMARGIN: u16 = 0x0027;
    pub const TOPMARGIN: u16 = 0x0028;
    pub const BOTTOMMARGIN: u16 = 0x0029;
    pub const PRINTHEADERS: u16 = 0x002A;
    pub const PRINTGRIDLINES: u16 = 0x002B;
    pub const HORIZONTALPAGEBREAKS: u16 = 0x001B;
    pub const VERTICALPAGEBREAKS: u16 = 0x001A;
    pub const SETUP: u16 = 0x00A1;
    pub const WSBOOL: u16 = 0x0081;
}

fn xls_string(s: &str) -> Vec<u8> {
    let units: Vec<u16> = s.encode_utf16().take(255).collect();
    let mut b = (units.len() as u16).to_le_bytes().to_vec();
    if units.iter().all(|&u| u < 256) {
        b.push(0);
        b.extend(units.iter().map(|&u| u as u8));
    } else {
        b.push(1);
        for u in units {
            b.extend(u.to_le_bytes());
        }
    }
    b
}

/// The page records a chart sheet has: headers, centering, margins and setup, but no breaks.
pub fn xls_chart_records(sheet: &Sheet) -> Vec<(u16, Vec<u8>)> {
    xls_records(sheet).into_iter().skip(2).filter(|r| ![biff::HORIZONTALPAGEBREAKS, biff::VERTICALPAGEBREAKS].contains(&r.0)).collect()
}

/// The page records of a worksheet substream (id, body), in the order they go after the default row height /
/// before the dimensions: breaks, headers, centering, margins, setup.
pub fn xls_records(sheet: &Sheet) -> Vec<(u16, Vec<u8>)> {
    let p = &sheet.page;
    let mut out = Vec::new();
    out.push((biff::PRINTHEADERS, u16::from(p.headings).to_le_bytes().to_vec()));
    out.push((biff::PRINTGRIDLINES, u16::from(p.gridlines).to_le_bytes().to_vec()));
    if !p.row_breaks.is_empty() {
        let mut b = (p.row_breaks.len() as u16).to_le_bytes().to_vec();
        for &r in &p.row_breaks {
            b.extend((r.min(65535) as u16).to_le_bytes());
            b.extend(0u16.to_le_bytes());
            b.extend(255u16.to_le_bytes());
        }
        out.push((biff::HORIZONTALPAGEBREAKS, b));
    }
    if !p.col_breaks.is_empty() {
        let mut b = (p.col_breaks.len() as u16).to_le_bytes().to_vec();
        for &c in &p.col_breaks {
            b.extend((c.min(255) as u16).to_le_bytes());
            b.extend(0u16.to_le_bytes());
            b.extend(65535u16.to_le_bytes());
        }
        out.push((biff::VERTICALPAGEBREAKS, b));
    }
    let hf = &p.header_footer;
    out.push((biff::HEADER, if hf.odd_header.is_empty() { vec![] } else { xls_string(&hf.odd_header) }));
    out.push((biff::FOOTER, if hf.odd_footer.is_empty() { vec![] } else { xls_string(&hf.odd_footer) }));
    out.push((biff::HCENTER, u16::from(p.center_h).to_le_bytes().to_vec()));
    out.push((biff::VCENTER, u16::from(p.center_v).to_le_bytes().to_vec()));
    let m = &p.margins;
    for (id, v) in [(biff::LEFTMARGIN, m.left), (biff::RIGHTMARGIN, m.right), (biff::TOPMARGIN, m.top), (biff::BOTTOMMARGIN, m.bottom)] {
        out.push((id, v.to_le_bytes().to_vec()));
    }
    // SETUP: paper, scale, first page, fit width / height, flags, resolutions, header / footer margins, copies.
    let mut b = Vec::new();
    b.extend((paper_code(&p.paper) as u16).to_le_bytes());
    b.extend((p.scale as u16).to_le_bytes());
    b.extend((p.first_page.unwrap_or(1).min(32767) as u16).to_le_bytes());
    b.extend((p.fit_width.min(32767) as u16).to_le_bytes());
    b.extend((p.fit_height.min(32767) as u16).to_le_bytes());
    let mut flags: u16 = 0;
    if p.page_order == "overThenDown" {
        flags |= 1;
    }
    if !p.landscape {
        flags |= 2;
    }
    if p.black_white {
        flags |= 8;
    }
    if p.draft {
        flags |= 16;
    }
    if p.first_page.is_some() {
        flags |= 128;
    }
    flags |= match p.notes.as_str() {
        "atEnd" => 0x0220,
        "asDisplayed" => 0x0020,
        _ => 0,
    };
    flags |= match p.errors.as_str() {
        "blank" => 1,
        "dash" => 2,
        "NA" => 3,
        _ => 0,
    } << 10;
    b.extend(flags.to_le_bytes());
    b.extend(600u16.to_le_bytes());
    b.extend(600u16.to_le_bytes());
    b.extend(m.header.to_le_bytes());
    b.extend(m.footer.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    out.push((biff::SETUP, b));
    out
}

/// The WSBOOL fit-to-page bit (0x0100).
pub fn xls_fit_flag(sheet: &Sheet) -> u16 {
    if sheet.page.fit {
        0x0100
    } else {
        0
    }
}

/// The built-in Print_Area (0x06) and Print_Titles (0x07) names of a sheet as (code, rgce); `ixti`: the sheet's
/// EXTERNSHEET index.
pub fn xls_print_names(sheet: &Sheet, ixti: u16) -> Vec<(u16, Vec<u8>)> {
    let area3d = |r: Rect| {
        let mut b = vec![0x3B];
        b.extend(ixti.to_le_bytes());
        b.extend((r.r1.min(65535) as u16).to_le_bytes());
        b.extend((r.r2.min(65535) as u16).to_le_bytes());
        b.extend((r.c1.min(255) as u16).to_le_bytes());
        b.extend((r.c2.min(255) as u16).to_le_bytes());
        b
    };
    let union = |areas: Vec<Rect>| -> Vec<u8> {
        if areas.len() == 1 {
            return area3d(areas[0]);
        }
        let mut body = Vec::new();
        for (i, r) in areas.iter().enumerate() {
            body.extend(area3d(*r));
            if i > 0 {
                body.push(0x10);
            }
        }
        let mut b = vec![0x29];
        b.extend((body.len() as u16).to_le_bytes());
        b.extend(body);
        b
    };
    let p = &sheet.page;
    let mut out = Vec::new();
    let areas: Vec<Rect> = p.print_area.iter().copied().filter(|r| r.r1 < 65536 && r.c1 < 256).collect();
    if !areas.is_empty() {
        out.push((0x06, union(areas)));
    }
    let mut titles = Vec::new();
    if let Some((a, b)) = p.title_cols {
        titles.push(Rect::new(0, a, 65535, b));
    }
    if let Some((a, b)) = p.title_rows {
        titles.push(Rect::new(a, 0, b, 255));
    }
    if !titles.is_empty() {
        out.push((0x07, union(titles)));
    }
    out
}

fn read_xls_string(b: &[u8]) -> String {
    if b.len() < 3 {
        return String::new();
    }
    let n = u16::from_le_bytes([b[0], b[1]]) as usize;
    if b[2] & 1 == 1 {
        let units: Vec<u16> = b[3..].chunks_exact(2).take(n).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&units)
    } else {
        b[3..].iter().take(n).map(|&x| x as char).collect()
    }
}

/// Reads one page record of a worksheet substream; false when `id` is not one of them.
pub fn xls_read_record(id: u16, b: &[u8], sheet: &mut Sheet) -> bool {
    let p = &mut sheet.page;
    let u16_at = |i: usize| b.get(i..i + 2).map(|x| u16::from_le_bytes([x[0], x[1]])).unwrap_or(0);
    let f64_at = |i: usize| b.get(i..i + 8).map(|x| f64::from_le_bytes(x.try_into().unwrap_or([0; 8]))).unwrap_or(0.0);
    match id {
        biff::PRINTHEADERS => p.headings = u16_at(0) != 0,
        biff::PRINTGRIDLINES => p.gridlines = u16_at(0) != 0,
        biff::HORIZONTALPAGEBREAKS | biff::VERTICALPAGEBREAKS => {
            let n = u16_at(0) as usize;
            let list: Vec<u32> = (0..n).map(|i| u16_at(2 + i * 6) as u32).filter(|&x| x > 0).collect();
            if id == biff::HORIZONTALPAGEBREAKS {
                p.row_breaks = list;
            } else {
                p.col_breaks = list;
            }
        }
        biff::HEADER => p.header_footer.odd_header = read_xls_string(b),
        biff::FOOTER => p.header_footer.odd_footer = read_xls_string(b),
        biff::HCENTER => p.center_h = u16_at(0) != 0,
        biff::VCENTER => p.center_v = u16_at(0) != 0,
        biff::LEFTMARGIN => p.margins.left = f64_at(0),
        biff::RIGHTMARGIN => p.margins.right = f64_at(0),
        biff::TOPMARGIN => p.margins.top = f64_at(0),
        biff::BOTTOMMARGIN => p.margins.bottom = f64_at(0),
        biff::SETUP if b.len() >= 34 => {
            let flags = u16_at(10);
            let no_values = flags & 4 != 0;
            if !no_values {
                p.paper = paper_of_code(u16_at(0) as u32).into();
                p.scale = (u16_at(2) as u32).clamp(10, 400);
                p.landscape = flags & 2 == 0;
            }
            p.fit_width = u16_at(6) as u32;
            p.fit_height = u16_at(8) as u32;
            p.page_order = if flags & 1 != 0 { "overThenDown" } else { "downThenOver" }.into();
            p.black_white = flags & 8 != 0;
            p.draft = flags & 16 != 0;
            p.notes = if flags & 0x20 == 0 { "" } else if flags & 0x200 != 0 { "atEnd" } else { "asDisplayed" }.into();
            p.errors = ["", "blank", "dash", "NA"][(flags >> 10 & 3) as usize].into();
            p.first_page = (flags & 128 != 0).then(|| u16_at(4) as u32);
            p.margins.header = f64_at(16);
            p.margins.footer = f64_at(24);
        }
        biff::WSBOOL => p.fit = u16_at(0) & 0x0100 != 0,
        _ => return false,
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Sheet {
        let mut s = Sheet::new("Data");
        let p = &mut s.page;
        p.landscape = true;
        p.paper = "A3".into();
        p.fit = true;
        p.fit_width = 1;
        p.fit_height = 0;
        p.center_h = true;
        p.gridlines = true;
        p.headings = true;
        p.black_white = true;
        p.page_order = "overThenDown".into();
        p.margins.left = 0.5;
        p.header_footer.odd_header = "&LLeft&C&A&RPage &P of &N".into();
        p.header_footer.different_first = true;
        p.header_footer.first_footer = "&CFirst".into();
        p.row_breaks = vec![10, 20];
        p.col_breaks = vec![4];
        p.print_area = vec![Rect::new(0, 0, 30, 5)];
        p.title_rows = Some((0, 1));
        s.show_formulas = true;
        s.ignored_errors.push(IgnoredError { r: 2, c: 1, kind: "numberText".into() });
        s
    }

    #[test]
    fn xlsx_round_trip_of_the_page_parts() {
        let s = sample();
        let xml = format!(
            "<worksheet xmlns=\"x\"><sheetPr>{}</sheetPr><sheetViews><sheetView showFormulas=\"1\"/></sheetViews>{}</worksheet>",
            xlsx_sheet_pr(&s),
            xlsx_page_xml(&s)
        );
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let mut back = Sheet::new("Data");
        xlsx_read(doc.root_element(), &mut back);
        let names = xlsx_names(0, &s);
        assert!(names.contains("Data!$A$1:$F$31") && names.contains("Data!$1:$2"), "{names}");
        let mut sheets = vec![std::sync::Arc::new(back)];
        assert!(crate::pagesetup::apply_name(&mut sheets, Some(0), "_xlnm.Print_Area", "Data!$A$1:$F$31"));
        assert!(crate::pagesetup::apply_name(&mut sheets, Some(0), "_xlnm.Print_Titles", "Data!$1:$2"));
        let back = &sheets[0];
        assert_eq!(back.page, s.page);
        assert!(back.show_formulas);
        assert_eq!(back.ignored_errors, s.ignored_errors);
    }

    #[test]
    fn ods_page_style_round_trip() {
        let s = sample();
        let (layout, master) = ods_page_style(1, &s);
        let xml = format!(
            "<r xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\" xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\" xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\">{layout}{master}</r>"
        );
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let mut back = Sheet::new("Data");
        let mut els = doc.root_element().children().filter(|n| n.is_element());
        ods_read_page(els.next(), els.next(), &mut back);
        ods_read_print_ranges(&ods_print_ranges(&s).unwrap(), &mut back);
        let (p, q) = (&back.page, &s.page);
        assert_eq!((p.landscape, &p.paper, p.fit, p.fit_width, p.center_h, p.gridlines, p.headings, &p.page_order), (true, &q.paper, true, 1, true, true, true, &q.page_order));
        assert!((p.margins.left - 0.5).abs() < 0.01);
        assert_eq!(p.header_footer.odd_header, "&LLeft&C&A&RPage &P of &N");
        assert_eq!(p.header_footer.first_footer, "&CFirst");
        assert_eq!(p.print_area, q.print_area);
    }

    #[test]
    fn xls_records_round_trip() {
        let s = sample();
        let mut back = Sheet::new("Data");
        for (id, b) in xls_records(&s) {
            assert!(xls_read_record(id, &b, &mut back));
        }
        xls_read_record(biff::WSBOOL, &(0x04C1u16 | xls_fit_flag(&s)).to_le_bytes(), &mut back);
        let (p, q) = (&back.page, &s.page);
        assert_eq!((p.landscape, &p.paper, p.fit, p.center_h, p.black_white, &p.row_breaks, &p.col_breaks), (true, &q.paper, true, true, true, &q.row_breaks, &q.col_breaks));
        assert_eq!(p.header_footer.odd_header, q.header_footer.odd_header);
        assert!((p.margins.left - 0.5).abs() < 1e-9);
    }

    #[test]
    fn files_keep_the_page_setup() {
        let mut wb = crate::Workbook::new("en");
        for r in 0..40 {
            wb.set_input(0, r, 0, &format!("{r}")).unwrap();
        }
        *wb.doc.sheet_mut(0) = {
            let mut s = sample();
            s.cells = wb.doc.sheets[0].cells.clone();
            s.name = wb.doc.sheets[0].name.clone();
            s
        };
        wb.recalc_all();
        let want = wb.doc.sheets[0].page.clone();
        let xlsx = crate::io::xlsx::read(&crate::io::xlsx::write(&wb).unwrap()).unwrap();
        assert_eq!(xlsx.doc.sheets[0].page, want, "xlsx");
        assert!(xlsx.doc.sheets[0].show_formulas);
        assert_eq!(xlsx.doc.sheets[0].ignored_errors, wb.doc.sheets[0].ignored_errors);
        let json = crate::json::load(&crate::json::save(&wb), "en").unwrap();
        assert_eq!(json.doc.sheets[0].page, want, "json");
        let ods = crate::io::ods::read(&crate::io::ods::write(&wb).unwrap()).unwrap();
        let p = &ods.doc.sheets[0].page;
        assert_eq!((p.landscape, &p.paper, &p.row_breaks, &p.col_breaks, &p.print_area), (true, &want.paper, &want.row_breaks, &want.col_breaks, &want.print_area), "ods");
        assert_eq!(p.header_footer.odd_header, want.header_footer.odd_header);
        let xls = crate::io::read_xls(&crate::io::xls_write::write_with(&wb, &[]).unwrap()).unwrap();
        let p = &xls.doc.sheets[0].page;
        assert_eq!((p.landscape, &p.paper, p.fit, &p.row_breaks, &p.col_breaks, &p.print_area, p.title_rows), (true, &want.paper, true, &want.row_breaks, &want.col_breaks, &want.print_area, want.title_rows), "xls");
        assert_eq!(p.header_footer.odd_header, want.header_footer.odd_header);
    }
}
