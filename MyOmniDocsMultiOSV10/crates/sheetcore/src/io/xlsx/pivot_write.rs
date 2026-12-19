//! xlsx writing of pivot tables: the cache definition, its records and the table definition.

use super::features::NS_X14;
use super::*;
use crate::addr::Rect;
use crate::model::{Doc, Pivot, PivotField, PivotTest, Styles};
use crate::pivot::cache::{self, Cache, CacheField, Origin};
use crate::pivot::data::iso;
use crate::pivot::{func_caption, item_text, page_filters};
use crate::util::xml_escape;
use crate::value::{num_text, Value};
use std::fmt::Write as _;

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
/// The extension that keeps a pivot table exactly as this program made it, with what the parts alone say.
pub(super) const PIVOT_EXT: &str = "{6B1E7C52-3D0A-4F7B-9C1E-0D0C5A11B002}";
pub(super) const NS_OMNI: &str = "urn:myomnidocs:xmlns:spreadsheet:1.0";
/// Subtotal functions: ours, the field attribute, the item type. In the order files list them.
pub(super) const SUBTOTALS: [(&str, &str, &str); 11] = [
    ("sum", "sumSubtotal", "sum"),
    ("count", "countASubtotal", "countA"),
    ("average", "avgSubtotal", "avg"),
    ("max", "maxSubtotal", "max"),
    ("min", "minSubtotal", "min"),
    ("product", "productSubtotal", "product"),
    ("countNums", "countSubtotal", "count"),
    ("stdDev", "stdDevSubtotal", "stdDev"),
    ("stdDevp", "stdDevPSubtotal", "stdDevP"),
    ("var", "varSubtotal", "var"),
    ("varp", "varPSubtotal", "varP"),
];
/// Ways to show values: ours, the attribute, the one of the newer extension.
pub(super) const SHOW: [(&str, &str, &str); 14] = [
    ("grand", "percentOfTotal", ""),
    ("row", "percentOfRow", ""),
    ("col", "percentOfCol", ""),
    ("pctOf", "percent", ""),
    ("diff", "difference", ""),
    ("pctDiff", "percentDiff", ""),
    ("running", "runTotal", ""),
    ("index", "index", ""),
    ("parentRow", "", "percentOfParentRow"),
    ("parentCol", "", "percentOfParentCol"),
    ("parent", "", "percentOfParent"),
    ("pctRunning", "", "percentOfRunningTotal"),
    ("rankAsc", "", "rankAscending"),
    ("rankDesc", "", "rankDescending"),
];
/// Conditions: ours, for labels, for values, the operator of the custom filter, text before and after the value.
pub(super) const TESTS: [(&str, &str, &str, &str, &str, &str); 14] = [
    ("equals", "captionEqual", "valueEqual", "equal", "", ""),
    ("notEquals", "captionNotEqual", "valueNotEqual", "notEqual", "", ""),
    ("greater", "captionGreaterThan", "valueGreaterThan", "greaterThan", "", ""),
    ("greaterEqual", "captionGreaterThanOrEqual", "valueGreaterThanOrEqual", "greaterThanOrEqual", "", ""),
    ("less", "captionLessThan", "valueLessThan", "lessThan", "", ""),
    ("lessEqual", "captionLessThanOrEqual", "valueLessThanOrEqual", "lessThanOrEqual", "", ""),
    ("between", "captionBetween", "valueBetween", "", "", ""),
    ("notBetween", "captionNotBetween", "valueNotBetween", "", "", ""),
    ("beginsWith", "captionBeginsWith", "", "equal", "", "*"),
    ("notBeginsWith", "captionNotBeginsWith", "", "notEqual", "", "*"),
    ("endsWith", "captionEndsWith", "", "equal", "*", ""),
    ("notEndsWith", "captionNotEndsWith", "", "notEqual", "*", ""),
    ("contains", "captionContains", "", "equal", "*", "*"),
    ("notContains", "captionNotContains", "", "notEqual", "*", "*"),
];
/// "The item before" and "the item after" as the base item.
pub(super) const PREVIOUS: &str = "1048828";
pub(super) const NEXT: &str = "1048829";

fn bool_attr(v: bool) -> u8 {
    u8::from(v)
}

/// A date as the cache writes it.
pub(super) fn date_text(n: f64) -> String {
    let (h, m, s, _) = crate::dates::hms(n);
    format!("{}T{h:02}:{m:02}:{s:02}", iso(n))
}

fn value_xml(v: &Value, date: bool, formula: bool) -> String {
    let f = if formula { " f=\"1\"" } else { "" };
    match v {
        Value::Empty => "<m/>".into(),
        Value::Num(n) if date && *n >= 1.0 => format!("<d v=\"{}\"/>", date_text(*n)),
        Value::Num(n) => format!("<n v=\"{}\"/>", num_text(*n)),
        Value::Str(s) => format!("<s v=\"{}\"{f}/>", xml_escape(s)),
        Value::Bool(b) => format!("<b v=\"{}\"/>", u8::from(*b)),
        Value::Err(e) => format!("<e v=\"{}\"/>", e.text()),
    }
}

/// What the shared items say about their kinds.
fn kinds(vals: &[&Value], date: bool) -> String {
    let nums: Vec<f64> = vals.iter().filter_map(|v| v.as_num()).collect();
    let text = vals.iter().any(|v| matches!(v, Value::Str(_) | Value::Bool(_) | Value::Err(_)));
    let blank = vals.iter().any(|v| v.is_empty());
    let mut a = String::new();
    if !nums.is_empty() {
        let (mn, mx) = nums.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &x| (a.min(x), b.max(x)));
        if text {
            a.push_str(" containsMixedTypes=\"1\"");
        } else {
            let _ = write!(a, " containsSemiMixedTypes=\"{}\" containsString=\"0\"", u8::from(blank));
        }
        if date {
            if !text {
                a.push_str(" containsNonDate=\"0\"");
            }
            let _ = write!(a, " containsDate=\"1\"");
            if blank {
                a.push_str(" containsBlank=\"1\"");
            }
            let _ = write!(a, " minDate=\"{}\" maxDate=\"{}\"", date_text(mn), date_text(mx.floor() + 1.0));
            return a;
        }
        if blank {
            a.push_str(" containsBlank=\"1\"");
        }
        a.push_str(" containsNumber=\"1\"");
        if nums.iter().all(|n| n.fract() == 0.0) {
            a.push_str(" containsInteger=\"1\"");
        }
        let _ = write!(a, " minValue=\"{}\" maxValue=\"{}\"", num_text(mn), num_text(mx));
    } else if blank {
        a.push_str(" containsBlank=\"1\"");
    }
    a
}

fn group_xml(c: &Cache, f: &CacheField) -> String {
    let Some(g) = f.group else {
        return f.parent.map(|p| format!("<fieldGroup par=\"{p}\"/>")).unwrap_or_default();
    };
    let mut x = String::from("<fieldGroup");
    if let Some(p) = f.parent {
        let _ = write!(x, " par=\"{p}\"");
    }
    if let Some(b) = f.base {
        let _ = write!(x, " base=\"{b}\"");
    }
    x.push('>');
    let by = c.groups[g].by.as_str();
    let l = &f.limits;
    match by {
        "items" => {
            let _ = write!(x, "<discretePr count=\"{}\">", f.discrete.len());
            for d in &f.discrete {
                let _ = write!(x, "<x v=\"{d}\"/>");
            }
            x.push_str("</discretePr>");
        }
        _ => {
            x.push_str("<rangePr");
            if !l.auto_start {
                x.push_str(" autoStart=\"0\"");
            }
            if !l.auto_end {
                x.push_str(" autoEnd=\"0\"");
            }
            if by == "number" {
                let _ = write!(x, " startNum=\"{}\" endNum=\"{}\" groupInterval=\"{}\"/>", num_text(l.start), num_text(l.end), num_text(l.step));
            } else {
                let _ = write!(x, " groupBy=\"{by}\" startDate=\"{}\" endDate=\"{}\"", date_text(l.start), date_text(l.end + 1.0));
                if by == "days" && l.step > 1.0 {
                    let _ = write!(x, " groupInterval=\"{}\"", num_text(l.step));
                }
                x.push_str("/>");
            }
        }
    }
    let _ = write!(x, "<groupItems count=\"{}\">", f.items.len());
    for i in &f.items {
        x.push_str(&value_xml(&i.value, false, i.formula.is_some()));
    }
    x.push_str("</groupItems></fieldGroup>");
    x
}

/// The cache definition and its records.
pub(super) fn cache_parts(c: &Cache, doc: &Doc, cache_id: usize) -> (String, String) {
    let src = &c.data.src;
    let mut def = String::from(HEAD);
    let _ = write!(
        def,
        "<pivotCacheDefinition xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\" r:id=\"rId1\" refreshOnLoad=\"1\" createdVersion=\"6\" refreshedVersion=\"6\" minRefreshableVersion=\"3\" recordCount=\"{}\">\
         <cacheSource type=\"worksheet\"><worksheetSource ref=\"{}\" sheet=\"{}\"/></cacheSource><cacheFields count=\"{}\">",
        src.records.len(),
        src.rect.a1(),
        xml_escape(&doc.sheets[src.sheet].name),
        c.fields.len()
    );
    for f in &c.fields {
        let name = xml_escape(&f.name);
        match f.origin {
            Origin::Source(col) => {
                let vals: Vec<&Value> = src.records.iter().map(|r| &r[col]).collect();
                let a = kinds(&vals, f.date);
                let _ = write!(def, "<cacheField name=\"{name}\" numFmtId=\"{}\">", if f.date { 14 } else { 0 });
                if f.shared.is_empty() {
                    let _ = write!(def, "<sharedItems{a}/>");
                } else {
                    // Calculated items follow the values (those of a grouped field stand among its groups).
                    let made: Vec<&cache::CacheItem> = f.items.iter().filter(|i| i.formula.is_some() && f.group.is_none()).collect();
                    let _ = write!(def, "<sharedItems{a} count=\"{}\">", f.shared.len() + made.len());
                    f.shared.iter().for_each(|v| def.push_str(&value_xml(v, f.date, false)));
                    made.iter().for_each(|i| def.push_str(&value_xml(&i.value, false, true)));
                    def.push_str("</sharedItems>");
                }
                def.push_str(&group_xml(c, f));
            }
            Origin::Group(_) => {
                let _ = write!(def, "<cacheField name=\"{name}\" numFmtId=\"0\" databaseField=\"0\">{}", group_xml(c, f));
            }
            Origin::Calc(_) => {
                let _ = write!(def, "<cacheField name=\"{name}\" numFmtId=\"0\" formula=\"{}\" databaseField=\"0\">", xml_escape(f.formula.as_deref().unwrap_or("")));
            }
        }
        def.push_str("</cacheField>");
    }
    def.push_str("</cacheFields>");
    let made: Vec<(usize, usize, &str)> = c.fields.iter().enumerate().flat_map(|(i, f)| f.items.iter().enumerate().filter_map(move |(k, it)| Some((i, k, it.formula.as_deref()?)))).collect();
    if !made.is_empty() {
        let _ = write!(def, "<calculatedItems count=\"{}\">", made.len());
        for (i, k, formula) in made {
            let _ = write!(
                def,
                "<calculatedItem formula=\"{}\"><pivotArea cacheIndex=\"1\" outline=\"0\" fieldPosition=\"0\"><references count=\"1\"><reference field=\"{i}\" count=\"1\"><x v=\"{k}\"/></reference></references></pivotArea></calculatedItem>",
                xml_escape(formula)
            );
        }
        def.push_str("</calculatedItems>");
    }
    let _ = write!(def, "<extLst><ext uri=\"{{725AE2AE-9491-48be-B2B4-4EB974FC3084}}\" xmlns:x14=\"{NS_X14}\"><x14:pivotCacheDefinition pivotCacheId=\"{cache_id}\"/></ext></extLst></pivotCacheDefinition>");
    let at: Vec<std::collections::HashMap<String, usize>> = c.fields.iter().map(|f| f.shared.iter().enumerate().map(|(i, v)| (item_text(v), i)).collect()).collect();
    let mut rec = String::from(HEAD);
    let _ = write!(rec, "<pivotCacheRecords xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\" count=\"{}\">", src.records.len());
    for r in &src.records {
        rec.push_str("<r>");
        for (i, v) in r.iter().enumerate() {
            if c.fields[i].shared.is_empty() {
                rec.push_str(&value_xml(v, c.fields[i].date, false));
            } else {
                let _ = write!(rec, "<x v=\"{}\"/>", at[i].get(&item_text(v)).copied().unwrap_or(0));
            }
        }
        rec.push_str("</r>");
    }
    rec.push_str("</pivotCacheRecords>");
    (def, rec)
}

/// A condition on the labels or values of a field, as a pivot filter.
fn test_xml(fld: usize, t: &PivotTest, value: bool) -> Option<String> {
    let &(_, label, number, op, before, after) = TESTS.iter().find(|x| x.0 == t.op)?;
    let ty = if value { number } else { label };
    if ty.is_empty() {
        return None;
    }
    let (a, b) = (xml_escape(&t.a), xml_escape(&t.b));
    let custom = match t.op.as_str() {
        "between" => format!("<customFilters and=\"1\"><customFilter operator=\"greaterThanOrEqual\" val=\"{a}\"/><customFilter operator=\"lessThanOrEqual\" val=\"{b}\"/></customFilters>"),
        "notBetween" => format!("<customFilters><customFilter operator=\"lessThan\" val=\"{a}\"/><customFilter operator=\"greaterThan\" val=\"{b}\"/></customFilters>"),
        _ => format!("<customFilters><customFilter{} val=\"{before}{a}{after}\"/></customFilters>", if op == "equal" { String::new() } else { format!(" operator=\"{op}\"") }),
    };
    let mut x = format!("fld=\"{fld}\" type=\"{ty}\" evalOrder=\"-1\"");
    if value {
        let _ = write!(x, " iMeasureFld=\"{}\"", t.by);
    } else {
        let _ = write!(x, " stringValue1=\"{a}\"");
        if !b.is_empty() {
            let _ = write!(x, " stringValue2=\"{b}\"");
        }
    }
    Some(format!("{x}|<autoFilter ref=\"A1\"><filterColumn colId=\"0\">{custom}</filterColumn></autoFilter>"))
}

fn filters_xml(c: &Cache, p: &Pivot) -> (String, bool) {
    let mut list: Vec<(usize, String)> = Vec::new();
    for f in p.fields.iter().filter(|f| p.rows.iter().chain(&p.cols).any(|n| n.eq_ignore_ascii_case(&f.field))) {
        let Some(fld) = c.find(&f.field) else { continue };
        list.extend(f.label.as_ref().and_then(|t| test_xml(fld, t, false)).map(|x| (fld, x)));
        list.extend(f.value.as_ref().and_then(|t| test_xml(fld, t, true)).map(|x| (fld, x)));
        if let Some(t) = &f.top {
            let ty = if matches!(t.kind.as_str(), "percent" | "sum") { t.kind.as_str() } else { "count" };
            let n = num_text(t.n);
            let top = if t.bottom { " top=\"0\"" } else { "" };
            let pct = if ty == "percent" { " percent=\"1\"" } else { "" };
            list.push((fld, format!("fld=\"{fld}\" type=\"{ty}\" evalOrder=\"-1\" iMeasureFld=\"{}\"|<autoFilter ref=\"A1\"><filterColumn colId=\"0\"><top10{top}{pct} val=\"{n}\" filterVal=\"{n}\"/></filterColumn></autoFilter>", t.by)));
        }
    }
    for f in &p.filters {
        if let (Some(ty), Some(fld)) = (&f.period, c.find(&f.field)) {
            let days = f.days.map(|[a, b]| format!(" val=\"{}\" maxVal=\"{}\"", num_text(a), num_text(b + 1.0))).unwrap_or_default();
            list.push((fld, format!("fld=\"{fld}\" type=\"{0}\" evalOrder=\"-1\"|<autoFilter ref=\"A1\"><filterColumn colId=\"0\"><dynamicFilter type=\"{0}\"{days}/></filterColumn></autoFilter>", xml_escape(ty))));
            continue;
        }
        if let (Some([a, b]), Some(fld)) = (f.days, c.find(&f.field)) {
            list.push((
                fld,
                format!(
                    "fld=\"{fld}\" type=\"dateBetween\" evalOrder=\"-1\" name=\"{}\"|<autoFilter ref=\"A1\"><filterColumn colId=\"0\"><customFilters and=\"1\"><customFilter operator=\"greaterThanOrEqual\" val=\"{}\"/><customFilter operator=\"lessThanOrEqual\" val=\"{}\"/></customFilters></filterColumn></autoFilter>\
                     <extLst><ext uri=\"{{0605FD5F-26C8-4aeb-8148-2DB25E43C511}}\" xmlns:x15=\"http://schemas.microsoft.com/office/spreadsheetml/2010/11/main\"><x15:pivotFilter useWholeDay=\"1\"/></ext></extLst>",
                    xml_escape(&f.field),
                    num_text(a),
                    num_text(b)
                ),
            ));
        }
    }
    if list.is_empty() {
        return (String::new(), false);
    }
    let item_filter = |fld: usize| p.filters.iter().any(|f| f.items.is_some() && c.find(&f.field) == Some(fld));
    let several = list.iter().enumerate().any(|(i, (f, _))| item_filter(*f) || list[..i].iter().any(|(g, _)| g == f));
    let mut x = format!("<filters count=\"{}\">", list.len());
    for (i, (_, t)) in list.iter().enumerate() {
        let (head, body) = t.split_once('|').unwrap_or((t, ""));
        let _ = write!(x, "<filter {head} id=\"{}\">{body}</filter>", i + 1);
    }
    x.push_str("</filters>");
    (x, several)
}

/// The table definition. `fmt` gives the number format ids of the workbook.
pub(super) fn table_xml(c: &Cache, p: &Pivot, cache_id: usize, name: &str, ko: bool, fmt: &mut dyn FnMut(&str) -> u32) -> String {
    let find = |n: &String| c.find(n);
    let rows: Vec<usize> = p.rows.iter().filter_map(find).collect();
    let cols: Vec<usize> = p.cols.iter().filter_map(find).collect();
    let pages: Vec<(usize, Option<&Vec<String>>)> = page_filters(p).into_iter().filter_map(|i| Some((find(&p.filters[i].field)?, p.filters[i].items.as_ref()))).collect();
    let shown = |i: usize| p.filters.iter().filter(|f| find(&f.field) == Some(i)).find_map(|f| f.items.as_ref());
    // A value sums the source column, also when a group stands in for it on an axis.
    let data: Vec<(usize, &crate::model::PivotValue)> = p.values.iter().filter_map(|v| find(&v.field).map(|i| (i, v))).collect();
    let set_of = |i: usize| -> PivotField { p.fields.iter().find(|f| find(&f.field) == Some(i)).cloned().unwrap_or_default() };
    let compact = p.form == "compact";
    let tabular = p.form.is_empty();
    let range = p.range.unwrap_or(Rect::cell(p.r, p.c));
    let pr = super::features::page_rows(pages.len());
    let loc = if range.r2 >= range.r1 + pr { Rect::new(range.r1 + pr, range.c1, range.r2, range.c2) } else { Rect::cell(range.r1 + pr, range.c1) };
    let (filters, several) = filters_xml(c, p);
    let mut t = String::from(HEAD);
    let _ = write!(t, "<pivotTableDefinition xmlns=\"{NS_MAIN}\" name=\"{}\" cacheId=\"{cache_id}\"", xml_escape(name));
    let many = data.len() > 1;
    if many && p.values_on_rows {
        t.push_str(" dataOnRows=\"1\"");
    }
    if let Some(at) = p.values_at.filter(|_| many) {
        let _ = write!(t, " dataPosition=\"{at}\"");
    }
    let _ = write!(t, " applyNumberFormats=\"0\" applyBorderFormats=\"0\" applyFontFormats=\"0\" applyPatternFormats=\"0\" applyAlignmentFormats=\"0\" applyWidthHeightFormats=\"1\" dataCaption=\"{}\"", if ko { "값" } else { "Values" });
    if !p.error_text.is_empty() {
        let _ = write!(t, " errorCaption=\"{}\" showError=\"1\"", xml_escape(&p.error_text));
    }
    if !p.empty_text.is_empty() {
        let _ = write!(t, " missingCaption=\"{}\"", xml_escape(&p.empty_text));
    }
    t.push_str(" updatedVersion=\"6\" minRefreshableVersion=\"3\" createdVersion=\"6\" useAutoFormatting=\"1\" itemPrintTitles=\"1\" indent=\"0\"");
    if !p.row_totals {
        t.push_str(" rowGrandTotals=\"0\"");
    }
    if !p.col_totals {
        t.push_str(" colGrandTotals=\"0\"");
    }
    if !tabular {
        t.push_str(" outline=\"1\" outlineData=\"1\"");
    }
    if !compact {
        t.push_str(" compact=\"0\" compactData=\"0\"");
    }
    let _ = write!(t, " multipleFieldFilters=\"{}\">", bool_attr(several));
    let header_rows = if cols.is_empty() && data.len() <= 1 { 1 } else { 2 };
    let _ = write!(
        t,
        "<location ref=\"{}\" firstHeaderRow=\"1\" firstDataRow=\"{header_rows}\" firstDataCol=\"{}\"{}/>",
        loc.a1(),
        if compact { 1 } else { (rows.len() + usize::from(many && p.values_on_rows)).max(1) },
        if pages.is_empty() { String::new() } else { format!(" rowPageCount=\"{}\" colPageCount=\"1\"", pages.len()) }
    );
    // The fields; the places of the items in each, for references from elsewhere.
    let _ = write!(t, "<pivotFields count=\"{}\">", c.fields.len());
    let mut order: Vec<Vec<usize>> = Vec::new();
    for (i, f) in c.fields.iter().enumerate() {
        let set = set_of(i);
        let (on_row, on_col, on_page) = (rows.contains(&i), cols.contains(&i), pages.iter().any(|x| x.0 == i));
        let mut a = String::new();
        if !set.caption.is_empty() {
            let _ = write!(a, " name=\"{}\"", xml_escape(&set.caption));
        }
        if on_row || on_col || on_page {
            let _ = write!(a, " axis=\"{}\"", if on_row { "axisRow" } else if on_col { "axisCol" } else { "axisPage" });
        }
        if data.iter().any(|(d, _)| *d == i) {
            a.push_str(" dataField=\"1\"");
        }
        if f.date {
            a.push_str(" numFmtId=\"14\"");
        }
        if matches!(f.origin, Origin::Calc(_)) {
            a.push_str(" dragToRow=\"0\" dragToCol=\"0\" dragToPage=\"0\"");
        }
        if !compact {
            a.push_str(" compact=\"0\"");
        }
        if tabular {
            a.push_str(" outline=\"0\"");
        } else if !p.subtotals_top {
            a.push_str(" subtotalTop=\"0\"");
        }
        if p.blank_rows {
            a.push_str(" insertBlankRow=\"1\"");
        }
        a.push_str(" showAll=\"0\"");
        let funcs: Vec<&(&str, &str, &str)> = set.subtotals.iter().flatten().filter_map(|x| SUBTOTALS.iter().find(|s| s.0 == x)).collect();
        let auto = match &set.subtotals {
            Some(l) => l.iter().any(|x| x == "auto"),
            None => p.subtotals,
        };
        if !auto {
            a.push_str(" defaultSubtotal=\"0\"");
        }
        for s in SUBTOTALS.iter().filter(|s| funcs.iter().any(|x| x.0 == s.0)) {
            let _ = write!(a, " {}=\"1\"", s.1);
        }
        let sorted = matches!(set.sort.as_str(), "asc" | "desc") || (set.sort_by.is_some() && set.sort != "manual");
        if sorted {
            let _ = write!(a, " sortType=\"{}\"", if set.sort == "desc" { "descending" } else { "ascending" });
        }
        let fill = if p.repeat_labels && !compact && on_row { format!("<extLst><ext uri=\"{{2946ED86-A175-432a-8AC1-64E0C546D7DE}}\" xmlns:x14=\"{NS_X14}\"><x14:pivotField fillDownLabels=\"1\"/></ext></extLst>") } else { String::new() };
        let mut places: Vec<usize> = (0..f.items.len()).collect();
        if set.sort == "manual" {
            places.sort_by_key(|k| set.order.iter().position(|o| *o == f.items[*k].text).unwrap_or(usize::MAX));
        }
        if f.items.is_empty() {
            let _ = write!(t, "<pivotField{a}/>");
            order.push(places);
            continue;
        }
        let visible = shown(i);
        if on_page && visible.is_some_and(|s| s.len() > 1) {
            a.push_str(" multipleItemSelectionAllowed=\"1\"");
        }
        let _ = write!(t, "<pivotField{a}><items count=\"{}\">", places.len() + usize::from(auto) + funcs.len());
        for &k in &places {
            let it = &f.items[k];
            t.push_str("<item");
            if visible.is_some_and(|s| !s.contains(&it.text)) {
                t.push_str(" h=\"1\"");
            }
            if it.formula.is_some() {
                t.push_str(" f=\"1\"");
            }
            if set.collapsed.contains(&it.text) {
                t.push_str(" sd=\"0\"");
            }
            let _ = write!(t, " x=\"{k}\"/>");
        }
        if auto {
            t.push_str("<item t=\"default\"/>");
        }
        for s in SUBTOTALS.iter().filter(|s| funcs.iter().any(|x| x.0 == s.0)) {
            let _ = write!(t, "<item t=\"{}\"/>", s.2);
        }
        t.push_str("</items>");
        if let Some(by) = set.sort_by.filter(|_| sorted) {
            let mut at = String::new();
            let mut n = 1;
            for s in &set.sort_at {
                if let Some((f, k)) = find(&s.field).and_then(|f| Some((f, c.fields[f].items.iter().position(|x| x.text == s.item)?))) {
                    n += 1;
                    let _ = write!(at, "<reference field=\"{f}\" count=\"1\" selected=\"0\"><x v=\"{k}\"/></reference>");
                }
            }
            let _ = write!(t, "<autoSortScope><pivotArea dataOnly=\"0\" outline=\"0\" fieldPosition=\"0\"><references count=\"{n}\"><reference field=\"4294967294\" count=\"1\" selected=\"0\"><x v=\"{by}\"/></reference>{at}</references></pivotArea></autoSortScope>");
        }
        t.push_str(&fill);
        t.push_str("</pivotField>");
        order.push(places);
    }
    t.push_str("</pivotFields>");
    for (tag, list, on_rows) in [("rowFields", &rows, true), ("colFields", &cols, false)] {
        let mut l: Vec<i64> = list.iter().map(|&i| i as i64).collect();
        if many && p.values_on_rows == on_rows {
            l.insert(p.values_at.unwrap_or(l.len()).min(l.len()), -2);
        }
        if !l.is_empty() {
            let _ = write!(t, "<{tag} count=\"{}\">", l.len());
            l.iter().for_each(|i| {
                let _ = write!(t, "<field x=\"{i}\"/>");
            });
            let _ = write!(t, "</{tag}>");
        }
    }
    let place = |i: usize, text: &str| c.fields[i].at(text).and_then(|k| order[i].iter().position(|x| *x == k));
    if !pages.is_empty() {
        let _ = write!(t, "<pageFields count=\"{}\">", pages.len());
        for (i, items) in &pages {
            let one = items.filter(|s| s.len() == 1).and_then(|s| place(*i, &s[0]));
            let _ = write!(t, "<pageField fld=\"{i}\"{} hier=\"-1\"/>", one.map(|j| format!(" item=\"{j}\"")).unwrap_or_default());
        }
        t.push_str("</pageFields>");
    }
    if !data.is_empty() {
        let _ = write!(t, "<dataFields count=\"{}\">", data.len());
        let mut names: Vec<String> = Vec::new();
        for (i, v) in &data {
            // Captions are unique, and not a field's name.
            let stem = if v.name.is_empty() { func_caption(&v.func, &c.fields[*i].name, ko) } else { v.name.clone() };
            let mut caption = stem.clone();
            let mut n = 2;
            while names.iter().any(|x| x.eq_ignore_ascii_case(&caption)) {
                caption = format!("{stem}{n}");
                n += 1;
            }
            names.push(caption.clone());
            if c.find(&caption).is_some() {
                caption.push(' ');
            }
            let show = SHOW.iter().find(|s| s.0 == v.show_as);
            let _ = write!(t, "<dataField name=\"{}\" fld=\"{i}\" subtotal=\"{}\"", xml_escape(&caption), v.func);
            if let Some(s) = show.filter(|s| !s.1.is_empty()) {
                let _ = write!(t, " showDataAs=\"{}\"", s.1);
            }
            let base = c.find(&v.base_field).filter(|_| !v.base_field.is_empty());
            let item = match v.base_item.as_str() {
                "@previous" => PREVIOUS.to_string(),
                "@next" => NEXT.to_string(),
                "" if matches!(v.show_as.as_str(), "diff" | "pctDiff" | "pctOf") => PREVIOUS.to_string(),
                text => base.and_then(|b| place(b, text)).unwrap_or(0).to_string(),
            };
            let _ = write!(t, " baseField=\"{}\" baseItem=\"{item}\"", base.unwrap_or(0));
            let percent = !matches!(v.show_as.as_str(), "" | "diff" | "running" | "rankAsc" | "rankDesc" | "index");
            let format = if v.num_fmt.is_empty() && percent { "0.00%" } else { v.num_fmt.as_str() };
            if !format.is_empty() && format != "General" {
                let _ = write!(t, " numFmtId=\"{}\"", fmt(format));
            }
            match show.filter(|s| !s.2.is_empty()) {
                Some(s) => {
                    let _ = write!(t, "><extLst><ext uri=\"{{E15A36E0-9728-4e99-A89B-3F7291B0FE68}}\" xmlns:x14=\"{NS_X14}\"><x14:dataField pivotShowAs=\"{}\"/></ext></extLst></dataField>", s.2);
                }
                None => t.push_str("/>"),
            }
        }
        t.push_str("</dataFields>");
    }
    let s = p.style.clone().unwrap_or(crate::model::PivotStyle { name: "PivotStyleLight16".into(), ..Default::default() });
    let _ = write!(
        t,
        "<pivotTableStyleInfo{} showRowHeaders=\"{}\" showColHeaders=\"{}\" showRowStripes=\"{}\" showColStripes=\"{}\" showLastColumn=\"1\"/>",
        if s.name.is_empty() || s.name == "None" { String::new() } else { format!(" name=\"{}\"", xml_escape(&s.name)) },
        bool_attr(s.row_headers),
        bool_attr(s.col_headers),
        bool_attr(s.row_stripes),
        bool_attr(s.col_stripes)
    );
    t.push_str(&filters);
    t.push_str("</pivotTableDefinition>");
    t
}

/// Adds the pivot table exactly as it is, when the definition alone would be read as something else.
pub(super) fn with_own(table: String, def: &str, n: usize, p: &Pivot, fmt: &dyn Fn(u32) -> Option<String>) -> String {
    let plain = super::pivot_read::read_with(&table, def, n, fmt);
    let own = own_json(p);
    if plain.as_ref().is_some_and(|x| own_json(x) == own) {
        return table;
    }
    let mark = plain.map(|x| super::pivot_read::seen(&x)).unwrap_or_default();
    let ext = format!("<extLst><ext uri=\"{PIVOT_EXT}\" xmlns:omni=\"{NS_OMNI}\"><omni:pivot seen=\"{mark}\">{}</omni:pivot></ext></extLst></pivotTableDefinition>", xml_escape(&own));
    table.replace("</pivotTableDefinition>", &ext)
}

/// A pivot table without its place on the sheet.
pub(crate) fn own_json(p: &Pivot) -> String {
    serde_json::to_string(&Pivot { r: 0, c: 0, range: None, ..p.clone() }).unwrap_or_default()
}

/// A short number for a text, to see whether it changed.
pub(crate) fn sign(t: &str) -> String {
    format!("{:016x}", t.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)))
}

/// One pivot table of the workbook and the cache it stands on.
pub(crate) struct PlannedPivot {
    pub sheet: usize,
    pub index: usize,
    /// The cache's number (from 1) and the table's unique name.
    pub cache: usize,
    pub name: String,
}

/// The caches of a workbook's pivot tables. Tables on the same source with the same groups share one.
pub(crate) fn plan(doc: &Doc, styles: &Styles, slicer_fields: &dyn Fn(usize, usize) -> Vec<String>) -> (Vec<PlannedPivot>, Vec<Cache>) {
    let mut keys: Vec<(String, (usize, usize), Vec<String>)> = Vec::new();
    let mut tables: Vec<(usize, usize, usize)> = Vec::new();
    for (si, sheet) in doc.sheets.iter().enumerate() {
        for (pi, p) in sheet.pivots.iter().enumerate() {
            let Some(key) = cache::key(doc, si, p) else { continue };
            let mut listed = cache::listed(p);
            listed.extend(slicer_fields(si, pi));
            let k = keys.iter().position(|x| x.0 == key).unwrap_or_else(|| {
                keys.push((key, (si, pi), Vec::new()));
                keys.len() - 1
            });
            keys[k].2.extend(listed);
            tables.push((si, pi, k));
        }
    }
    let mut caches = Vec::new();
    let mut number: Vec<Option<usize>> = Vec::new();
    for (_, (si, pi), listed) in &keys {
        match cache::build(doc, styles, *si, &doc.sheets[*si].pivots[*pi], listed) {
            Ok(c) => {
                caches.push(c);
                number.push(Some(caches.len()));
            }
            Err(_) => number.push(None),
        }
    }
    let planned = tables
        .into_iter()
        .filter_map(|(sheet, index, k)| {
            let p = &doc.sheets[sheet].pivots[index];
            let cache = number[k]?;
            Some(PlannedPivot { sheet, index, cache, name: if p.name.is_empty() { format!("PivotTable{cache}") } else { p.name.clone() } })
        })
        .collect();
    (planned, caches)
}
