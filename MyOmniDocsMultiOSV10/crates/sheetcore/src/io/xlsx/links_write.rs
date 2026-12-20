//! xlsx writing of slicers (slicer parts, slicer caches, their drawing frames) and of imported data
//! ranges (connections and query tables).

use super::*;
use crate::misc::Query;
use crate::model::{Doc, Slicer};
use serde_json::{json, Value as Json};

const NS_X14: &str = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const NS_X15: &str = "http://schemas.microsoft.com/office/spreadsheetml/2010/11/main";
const NS_SLE: &str = "http://schemas.microsoft.com/office/drawing/2010/slicer";
const NS_TSLE: &str = "http://schemas.microsoft.com/office/drawing/2012/timeslicer";
const CT_TIMELINE: &str = "application/vnd.ms-excel.timeline+xml";
const CT_TIMELINE_CACHE: &str = "application/vnd.ms-excel.timelineCache+xml";
const REL_TIMELINE: &str = "http://schemas.microsoft.com/office/2011/relationships/timeline";
const REL_TIMELINE_CACHE: &str = "http://schemas.microsoft.com/office/2011/relationships/timelineCache";
/// The extension for connections to pivot tables on other caches, which the cache part has no room for.
pub(super) const MORE_EXT: &str = "{6B1E7C52-3D0A-4F7B-9C1E-0D0C5A11B003}";
const NS_MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const CT_SLICER: &str = "application/vnd.ms-excel.slicer+xml";
const CT_SLICER_CACHE: &str = "application/vnd.ms-excel.slicerCache+xml";
const REL_SLICER: &str = "http://schemas.microsoft.com/office/2007/relationships/slicer";
const REL_SLICER_CACHE: &str = "http://schemas.microsoft.com/office/2007/relationships/slicerCache";
const CT_QUERY: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.queryTable+xml";
const CT_CONNECTIONS: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.connections+xml";
/// The extension that keeps a query exactly as this program made it.
const QUERY_EXT: &str = "{6B1E7C52-3D0A-4F7B-9C1E-0D0C5A11B001}";

enum Source {
    /// Table id and column number (from 1), as the table part has them.
    Table { id: usize, column: usize },
    /// The pivot tables: (sheet, place in its list). The first one's cache is the slicer's.
    Pivot(Vec<(usize, usize)>),
}

/// A slicer ready to be written: its unique name, its cache's name and what it filters.
pub(super) struct Planned<'a> {
    sheet: usize,
    name: String,
    cache: String,
    source: Source,
    slicer: &'a Slicer,
}

fn unique(taken: &mut Vec<String>, want: &str, gap: &str) -> String {
    let mut name = want.to_string();
    let mut n = 1;
    while taken.iter().any(|t| t.eq_ignore_ascii_case(&name)) {
        name = format!("{want}{gap}{n}");
        n += 1;
    }
    taken.push(name.clone());
    name
}

/// Every slicer whose table or pivot table exists (the others have nothing to show).
pub(super) fn plan(doc: &Doc) -> Vec<Planned<'_>> {
    let mut first_id = Vec::new();
    let mut n = 1;
    for s in &doc.sheets {
        first_id.push(n);
        n += s.tables.len();
    }
    let (mut names, mut caches) = (Vec::new(), Vec::new());
    let mut out = Vec::new();
    for (si, sheet) in doc.sheets.iter().enumerate() {
        for s in &sheet.slicers {
            let source = if let Some(tn) = &s.table {
                let Some((tsi, ti)) = crate::tables::find(doc, tn) else { continue };
                let t = &doc.sheets[tsi].tables[ti];
                let Some(c) = t.col_of(&s.field) else { continue };
                Source::Table { id: first_id[tsi] + ti, column: (c - t.range.c1) as usize + 1 }
            } else {
                let list = crate::tables::slicer_pivots(doc, si, s);
                if list.is_empty() {
                    continue;
                }
                Source::Pivot(list)
            };
            let name = unique(&mut names, if s.name.is_empty() { &s.field } else { &s.name }, " ");
            let safe: String = name.chars().map(|c| if c.is_alphanumeric() || c == '_' { c } else { '_' }).collect();
            out.push(Planned { sheet: si, cache: unique(&mut caches, &format!("{}_{safe}", if s.timeline.is_some() { "NativeTimeline" } else { "Slicer" }), ""), name, source, slicer: s });
        }
    }
    out
}

/// The fields of a pivot table that slicers show (their items go into the pivot cache).
pub(super) fn pivot_fields(plan: &[Planned], sheet: usize, index: usize) -> Vec<String> {
    plan.iter().filter(|p| matches!(&p.source, Source::Pivot(l) if l.contains(&(sheet, index)))).map(|p| p.slicer.field.clone()).collect()
}

pub(super) fn any(plan: &[Planned], sheet: usize) -> bool {
    plan.iter().any(|p| p.sheet == sheet)
}

/// The drawing frames of a sheet's slicers.
pub(super) fn frames(plan: &[Planned], si: usize, sheet: &Sheet, shape_id: &mut usize) -> String {
    let mut d = String::new();
    for p in plan.iter().filter(|p| p.sheet == si) {
        *shape_id += 1;
        let s = p.slicer;
        let name = xml_escape(&p.name);
        let timeline = s.timeline.is_some();
        let (uri, tag) = if timeline { (NS_TSLE, "timeslicer") } else { (NS_SLE, "slicer") };
        let (ns, req) = match p.source {
            _ if timeline => ("xmlns:tsle=\"http://schemas.microsoft.com/office/drawing/2012/timeslicer\"", "tsle"),
            Source::Table { .. } => ("xmlns:sle15=\"http://schemas.microsoft.com/office/drawing/2012/slicer\"", "sle15"),
            Source::Pivot(_) => ("xmlns:a14=\"http://schemas.microsoft.com/office/drawing/2010/main\"", "a14"),
        };
        let e = |v: f64| (v * EMU_PER_PX).round() as i64;
        let _ = write!(
            d,
            "<xdr:twoCellAnchor editAs=\"oneCell\">{}<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice {ns} Requires=\"{req}\"><xdr:graphicFrame macro=\"\">\
             <xdr:nvGraphicFramePr><xdr:cNvPr id=\"{shape_id}\" name=\"{name}\"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>\
             <xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm><a:graphic><a:graphicData uri=\"{uri}\">\
             <sle:{tag} xmlns:sle=\"{uri}\" name=\"{name}\"/></a:graphicData></a:graphic></xdr:graphicFrame></mc:Choice>\
             <mc:Fallback><xdr:sp macro=\"\" textlink=\"\"><xdr:nvSpPr><xdr:cNvPr id=\"0\" name=\"\"/><xdr:cNvSpPr><a:spLocks noTextEdit=\"1\"/></xdr:cNvSpPr></xdr:nvSpPr>\
             <xdr:spPr><a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>\
             <a:solidFill><a:prstClr val=\"white\"/></a:solidFill><a:ln w=\"1\"><a:solidFill><a:prstClr val=\"green\"/></a:solidFill></a:ln></xdr:spPr>\
             <xdr:txBody><a:bodyPr vertOverflow=\"clip\" horzOverflow=\"clip\"/><a:lstStyle/><a:p><a:r><a:rPr lang=\"en-US\" sz=\"1100\"/><a:t>{name}</a:t></a:r></a:p></xdr:txBody>\
             </xdr:sp></mc:Fallback></mc:AlternateContent><xdr:clientData/></xdr:twoCellAnchor>",
            anchor_xml(sheet, s.x, s.y, s.w.max(20.0), s.h.max(20.0)),
            e(s.x),
            e(s.y),
            e(s.w),
            e(s.h),
        );
    }
    d
}

/// The slicer parts of a sheet; returns the worksheet extensions that list them.
pub(super) fn sheet_parts(pkg: &mut Package, rels: &mut Rels, plan: &[Planned], si: usize, n_part: &mut usize) -> Result<String, String> {
    let mut ext = String::new();
    for (pivot, uri) in [(true, "{A8765BA9-456A-4dab-B4F3-ACF838C121DE}"), (false, "{3A4CF648-6AED-40f4-86FF-DC5316D8AED3}")] {
        let list: Vec<&Planned> = plan.iter().filter(|p| p.sheet == si && p.slicer.timeline.is_none() && matches!(p.source, Source::Pivot(_)) == pivot).collect();
        if list.is_empty() {
            continue;
        }
        *n_part += 1;
        let mut x = format!("{XML_HEAD}<slicers xmlns=\"{NS_X14}\" xmlns:mc=\"{NS_MC}\" xmlns:x=\"{NS_MAIN}\" mc:Ignorable=\"x\">");
        for p in list {
            let s = p.slicer;
            let _ = write!(x, "<slicer name=\"{}\" cache=\"{}\" caption=\"{}\"", xml_escape(&p.name), xml_escape(&p.cache), xml_escape(if s.caption.is_empty() { &s.field } else { &s.caption }));
            if s.columns > 1 {
                let _ = write!(x, " columnCount=\"{}\"", s.columns);
            }
            if !s.style.is_empty() {
                let _ = write!(x, " style=\"{}\"", xml_escape(&s.style));
            }
            x.push_str(" rowHeight=\"241300\"/>");
        }
        x.push_str("</slicers>");
        pkg.part(&format!("xl/slicers/slicer{n_part}.xml"), Some(CT_SLICER), &x)?;
        let id = rels.add(REL_SLICER, &format!("../slicers/slicer{n_part}.xml"), false);
        let _ = write!(ext, "<ext uri=\"{uri}\" xmlns:x14=\"{NS_X14}\"><x14:slicerList><x14:slicer r:id=\"{id}\"/></x14:slicerList></ext>");
    }
    let list: Vec<&Planned> = plan.iter().filter(|p| p.sheet == si && p.slicer.timeline.is_some()).collect();
    if !list.is_empty() {
        let mut x = format!("{XML_HEAD}<timelines xmlns=\"{NS_X15}\" xmlns:mc=\"{NS_MC}\" xmlns:x=\"{NS_MAIN}\" mc:Ignorable=\"x\">");
        for p in list {
            let s = p.slicer;
            let level = match s.timeline.as_ref().map(|t| t.level.as_str()) {
                Some("years") => 0,
                Some("quarters") => 1,
                Some("days") => 3,
                _ => 2,
            };
            let _ = write!(x, "<timeline name=\"{}\" cache=\"{}\" caption=\"{}\" level=\"{level}\" selectionLevel=\"{level}\"", xml_escape(&p.name), xml_escape(&p.cache), xml_escape(if s.caption.is_empty() { &s.field } else { &s.caption }));
            if !s.style.is_empty() {
                let _ = write!(x, " style=\"{}\"", xml_escape(&s.style.replace("SlicerStyle", "TimeSlicerStyle")));
            }
            x.push_str("/>");
        }
        x.push_str("</timelines>");
        // One part per sheet, numbered by the sheet.
        let n = si + 1;
        pkg.part(&format!("xl/timelines/timeline{n}.xml"), Some(CT_TIMELINE), &x)?;
        let id = rels.add(REL_TIMELINE, &format!("../timelines/timeline{n}.xml"), false);
        let _ = write!(ext, "<ext uri=\"{{7E03D99C-DC04-49d9-9315-930204A7B6E9}}\" xmlns:x15=\"{NS_X15}\"><x15:timelineRefs><x15:timelineRef r:id=\"{id}\"/></x15:timelineRefs></ext>");
    }
    Ok(ext)
}

/// The slicer and timeline caches; returns (defined names, workbook extensions).
pub(super) fn cache_parts(pkg: &mut Package, wb_rels: &mut Rels, doc: &Doc, plan: &[Planned], tables: &[super::pivot_write::PlannedPivot], caches: &[crate::pivot::cache::Cache]) -> Result<(String, String), String> {
    let (mut names, mut table_refs, mut pivot_refs, mut time_refs) = (String::new(), String::new(), String::new(), String::new());
    let (mut n, mut n_time) = (0, 0);
    for p in plan {
        let timeline = p.slicer.timeline.is_some();
        let head = format!("xmlns:mc=\"{NS_MC}\" xmlns:x=\"{NS_MAIN}\" mc:Ignorable=\"x\" name=\"{}\" sourceName=\"{}\"", xml_escape(&p.cache), xml_escape(&p.slicer.field));
        // The connected pivot tables: those on the first one's cache, and the others in an extension.
        let (mut views, mut more, mut cache) = (String::new(), String::new(), None);
        if let Source::Pivot(list) = &p.source {
            let mut others = Vec::new();
            for (sheet, index) in list {
                let Some(t) = tables.iter().find(|t| (t.sheet, t.index) == (*sheet, *index)) else { continue };
                if *cache.get_or_insert(t.cache) == t.cache {
                    let _ = write!(views, "<pivotTable tabId=\"{}\" name=\"{}\"/>", sheet + 1, xml_escape(&t.name));
                } else {
                    others.push(json!([sheet + 1, t.name]));
                }
            }
            if !others.is_empty() {
                more = format!("<x:ext uri=\"{MORE_EXT}\" xmlns:omni=\"{}\"><omni:more>{}</omni:more></x:ext>", super::pivot_write::NS_OMNI, xml_escape(&Json::Array(others).to_string()));
            }
        }
        if timeline {
            let Some(c) = cache else { continue };
            let Source::Pivot(list) = &p.source else { continue };
            let pv = &doc.sheets[list[0].0].pivots[list[0].1];
            let day = |n: f64| format!("{}T00:00:00", crate::pivot::data::iso(n));
            let bounds = crate::tables::days_of(doc, list[0].0, pv, &p.slicer.field).unwrap_or((1.0, 1.0));
            let chosen = pv.filters.iter().find(|f| f.field.eq_ignore_ascii_case(&p.slicer.field)).and_then(|f| f.days);
            let year = |n: f64| crate::dates::ymd(n).0;
            let at = |y: i64| crate::dates::serial(y, 1, 1).unwrap_or(1.0);
            let mut x = format!("{XML_HEAD}<timelineCacheDefinition xmlns=\"{NS_X15}\" {head}><pivotTables>{views}</pivotTables><state minimalRefreshVersion=\"6\" lastRefreshVersion=\"6\" pivotCacheId=\"{c}\" filterType=\"{}\">", if chosen.is_some() { "dateBetween" } else { "unknown" });
            if let Some([a, b]) = chosen {
                let _ = write!(x, "<selection startDate=\"{}\" endDate=\"{}\"/>", day(a), day(b));
            }
            let _ = write!(x, "<bounds startDate=\"{}\" endDate=\"{}\"/></state>", day(at(year(bounds.0))), day(at(year(bounds.1) + 1)));
            if !more.is_empty() {
                let _ = write!(x, "<extLst>{more}</extLst>");
            }
            x.push_str("</timelineCacheDefinition>");
            n_time += 1;
            pkg.part(&format!("xl/timelineCaches/timelineCache{n_time}.xml"), Some(CT_TIMELINE_CACHE), &x)?;
            let id = wb_rels.add(REL_TIMELINE_CACHE, &format!("timelineCaches/timelineCache{n_time}.xml"), false);
            let _ = write!(time_refs, "<x15:timelineCacheRef r:id=\"{id}\"/>");
            let _ = write!(names, "<definedName name=\"{}\">#N/A</definedName>", xml_escape(&p.cache));
            continue;
        }
        let mut x = format!("{XML_HEAD}<slicerCacheDefinition xmlns=\"{NS_X14}\" {head}>");
        match &p.source {
            Source::Table { id, column } => {
                let _ = write!(
                    x,
                    "<extLst><x:ext uri=\"{{2F2917AC-EB37-4324-AD4E-5DD8C200BD13}}\" xmlns:x15=\"{NS_X15}\"><x15:tableSlicerCache tableId=\"{id}\" column=\"{column}\"/></x:ext></extLst>"
                );
            }
            Source::Pivot(list) => {
                if let Some(c) = cache {
                    let pv = &doc.sheets[list[0].0].pivots[list[0].1];
                    let shown = pv.filters.iter().find(|f| f.field.eq_ignore_ascii_case(&p.slicer.field)).and_then(|f| f.items.as_ref());
                    let field = caches[c - 1].find(&p.slicer.field).map(|f| &caches[c - 1].fields[f]);
                    let items = field.map(|f| f.items.as_slice()).unwrap_or_default();
                    let _ = write!(x, "<pivotTables>{views}</pivotTables><data><tabular pivotCacheId=\"{c}\"><items count=\"{}\">", items.len());
                    for (k, i) in items.iter().enumerate() {
                        let _ = write!(x, "<i x=\"{k}\"{}/>", if shown.is_none_or(|l| l.contains(&i.text)) { " s=\"1\"" } else { "" });
                    }
                    x.push_str("</items></tabular></data>");
                }
                if !more.is_empty() {
                    let _ = write!(x, "<extLst>{more}</extLst>");
                }
            }
        }
        x.push_str("</slicerCacheDefinition>");
        n += 1;
        pkg.part(&format!("xl/slicerCaches/slicerCache{n}.xml"), Some(CT_SLICER_CACHE), &x)?;
        let id = wb_rels.add(REL_SLICER_CACHE, &format!("slicerCaches/slicerCache{n}.xml"), false);
        let refs = if matches!(p.source, Source::Table { .. }) { &mut table_refs } else { &mut pivot_refs };
        let _ = write!(refs, "<x14:slicerCache r:id=\"{id}\"/>");
        let _ = write!(names, "<definedName name=\"{}\">#N/A</definedName>", xml_escape(&p.cache));
    }
    let mut ext = String::new();
    if !pivot_refs.is_empty() {
        let _ = write!(ext, "<ext uri=\"{{BBE1A952-AA13-448e-AADC-164F8A28A991}}\" xmlns:x14=\"{NS_X14}\"><x14:slicerCaches>{pivot_refs}</x14:slicerCaches></ext>");
    }
    if !table_refs.is_empty() {
        let _ = write!(ext, "<ext uri=\"{{46BE6895-7355-4a93-B00E-2C351335B9C9}}\" xmlns:x15=\"{NS_X15}\"><x15:slicerCaches xmlns:x14=\"{NS_X14}\">{table_refs}</x15:slicerCaches></ext>");
    }
    if !time_refs.is_empty() {
        let _ = write!(ext, "<ext uri=\"{{D0CA8CA8-9F24-4464-BF8E-62219DCF47F9}}\" xmlns:x15=\"{NS_X15}\"><x15:timelineCacheRefs>{time_refs}</x15:timelineCacheRefs></ext>");
    }
    Ok((names, ext))
}

// ───────────────────────── imported data ranges

fn code_page(encoding: &str) -> u32 {
    match encoding {
        "euc-kr" => 949,
        "utf-16le" => 1200,
        "utf-16be" => 1201,
        "shift_jis" => 932,
        "gbk" => 936,
        "big5" => 950,
        "windows-1252" => 1252,
        "iso-8859-1" => 28591,
        _ => 65001,
    }
}

fn text_pr(q: &Query, file: &str) -> String {
    let o = |k: &str| q.options.get(k);
    let s = |k: &str| o(k).and_then(Json::as_str).unwrap_or("");
    let fixed = s("mode") == "fixed";
    let delims = if s("delimiters").is_empty() { "," } else { s("delimiters") };
    let mut x = format!("<textPr codePage=\"{}\" sourceFile=\"{}\"", code_page(s("encoding")), xml_escape(file));
    if let Some(n) = o("startRow").and_then(Json::as_u64).filter(|n| *n > 1) {
        let _ = write!(x, " firstRow=\"{n}\"");
    }
    if fixed {
        x.push_str(" delimited=\"0\"");
    } else {
        for (ch, name, default) in [('\t', "tab", true), (' ', "space", false), (',', "comma", false), (';', "semicolon", false)] {
            let on = delims.contains(ch);
            if on != default {
                let _ = write!(x, " {name}=\"{}\"", u8::from(on));
            }
        }
        if o("merge").and_then(Json::as_bool) == Some(true) {
            x.push_str(" consecutive=\"1\"");
        }
        if let Some(ch) = delims.chars().find(|c| !"\t ,;".contains(*c)) {
            let _ = write!(x, " delimiter=\"{}\"", xml_escape(&ch.to_string()));
        }
    }
    match o("qualifier").and_then(Json::as_str) {
        Some("'") => x.push_str(" qualifier=\"singleQuote\""),
        Some("") => x.push_str(" qualifier=\"none\""),
        _ => {}
    }
    let types: Vec<&str> = o("types").and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_str).collect()).unwrap_or_default();
    let breaks: Vec<u64> = o("breaks").and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_u64).collect()).unwrap_or_default();
    let n = types.len().max(if fixed { breaks.len() + 1 } else { 0 }).max(1);
    let _ = write!(x, "><textFields count=\"{n}\">");
    for i in 0..n {
        let ty = match types.get(i).copied().unwrap_or("general") {
            "text" => " type=\"text\"",
            "date:YMD" => " type=\"YMD\"",
            "date:DMY" => " type=\"DMY\"",
            "date:MDY" => " type=\"MDY\"",
            "skip" => " type=\"skip\"",
            _ => "",
        };
        let pos = if fixed && i > 0 { format!(" position=\"{}\"", breaks.get(i - 1).copied().unwrap_or(0)) } else { String::new() };
        let _ = write!(x, "<textField{ty}{pos}/>");
    }
    x.push_str("</textFields></textPr>");
    x
}

/// `formula`: the name of the formula it runs, if it does.
fn connection_xml(q: &Query, id: usize, name: &str, formula: Option<&str>) -> String {
    let file = q.options.get("path").and_then(Json::as_str).filter(|p| !p.is_empty()).unwrap_or(&q.source);
    let (ty, body) = match q.kind.as_str() {
        _ if formula.is_some() => (5, mashup::Writer::connection(formula.unwrap_or_default())),
        "mashup" => (5, mashup::Writer::connection(&q.source)),
        "web" => (
            4,
            format!(
                "<webPr sourceData=\"1\" parsePre=\"1\" consecutive=\"1\" xl2000=\"1\" url=\"{}\" htmlTables=\"1\"><tables count=\"1\"><x v=\"{}\"/></tables></webPr>",
                xml_escape(&q.source),
                q.options.get("index").and_then(Json::as_u64).unwrap_or(0) + 1
            ),
        ),
        "workbook" => {
            let sheet = match q.options.get("sheet") {
                Some(Json::String(s)) => s.clone(),
                Some(n) => format!("Sheet{}", n.as_u64().unwrap_or(0) + 1),
                None => "Sheet1".into(),
            };
            let range = q.options.get("range").and_then(Json::as_str).unwrap_or("");
            (
                5,
                format!(
                    "<dbPr connection=\"{}\" command=\"{}\" commandType=\"3\"/>",
                    xml_escape(&format!("Provider=Microsoft.ACE.OLEDB.12.0;Data Source={file};Mode=Read;Extended Properties=\"HDR=NO;\"")),
                    xml_escape(&format!("{sheet}${range}"))
                ),
            )
        }
        _ => (6, text_pr(q, file)),
    };
    let own = serde_json::to_string(q).unwrap_or_default();
    format!(
        "<connection id=\"{id}\" name=\"{}\" type=\"{ty}\" refreshedVersion=\"6\" background=\"1\" saveData=\"1\">{body}<extLst><ext uri=\"{QUERY_EXT}\" xmlns:omni=\"urn:myomnidocs:xmlns:spreadsheet:1.0\"><omni:query>{}</omni:query></ext></extLst></connection>",
        xml_escape(name),
        xml_escape(&own)
    )
}

/// Connections collected while the sheets are written.
#[derive(Default)]
pub(super) struct Connections {
    xml: String,
    names: Vec<String>,
    count: usize,
    formulas: mashup::Writer,
}

impl Connections {
    pub(super) fn new(doc: &Doc) -> Connections {
        Connections { formulas: mashup::Writer::new(doc), ..Default::default() }
    }

    /// The query tables of a sheet; returns the defined names that say where their data is.
    pub(super) fn sheet(&mut self, pkg: &mut Package, rels: &mut Rels, si: usize, sheet: &Sheet) -> Result<String, String> {
        let mut defined = String::new();
        for q in &sheet.misc.queries {
            self.count += 1;
            let n = self.count;
            let name = unique(&mut self.names, if q.name.is_empty() { &q.source } else { &q.name }, " ");
            let formula = self.formulas.name(q);
            self.xml.push_str(&connection_xml(q, n, &name, formula.as_deref()));
            let headers = if q.kind == "files" && q.options.get("headers").and_then(Json::as_bool) != Some(true) { " headers=\"0\"" } else { "" };
            let range_name = format!("ExternalData_{n}");
            let x = format!(
                "{XML_HEAD}<queryTable xmlns=\"{NS_MAIN}\" name=\"{range_name}\"{headers} connectionId=\"{n}\" autoFormatId=\"16\" applyNumberFormats=\"0\" applyBorderFormats=\"0\" applyFontFormats=\"0\" applyPatternFormats=\"0\" applyAlignmentFormats=\"0\" applyWidthHeightFormats=\"0\"/>"
            );
            pkg.part(&format!("xl/queryTables/queryTable{n}.xml"), Some(CT_QUERY), &x)?;
            rels.add("queryTable", &format!("../queryTables/queryTable{n}.xml"), false);
            let r = Rect::new(q.r, q.c, q.r + q.rows.max(1) - 1, q.c + q.cols.max(1) - 1);
            let _ = write!(defined, "<definedName name=\"{range_name}\" localSheetId=\"{si}\" hidden=\"1\">{}</definedName>", xml_escape(&abs_ref(&sheet.name, &r)));
        }
        Ok(defined)
    }

    pub(super) fn finish(self, pkg: &mut Package, wb_rels: &mut Rels) -> Result<(), String> {
        self.formulas.finish(pkg, wb_rels)?;
        if self.count == 0 {
            return Ok(());
        }
        pkg.part("xl/connections.xml", Some(CT_CONNECTIONS), &format!("{XML_HEAD}<connections xmlns=\"{NS_MAIN}\">{}</connections>", self.xml))?;
        wb_rels.add("connections", "connections.xml", false);
        Ok(())
    }
}
