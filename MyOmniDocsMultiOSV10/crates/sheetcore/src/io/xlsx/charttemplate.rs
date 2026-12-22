//! Chart templates (.crtx): a package with one classic chart part. The part shows the chart a template was saved
//! from (its values written in the part) and carries the chart's own JSON, so this program gets the look back
//! exactly; from other programs' templates the kind and what the classic part says are read.

use super::{chartx, Series};
use crate::addr::Rect;
use crate::model::Chart;
use crate::util::{parse_xml, ZipIn, ZipOut};
use serde_json::{json, Map, Value as Json};

const CT_CHART: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const REL_CHART: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart";

/// What a template does not keep: the data and the place of one chart.
const SKIP: &[&str] = &["id", "data", "seriesRefs", "pivot", "computed", "categories", "series", "x", "y", "w", "h", "title", "seriesInRows", "headers", "readRefs", "hidden"];

/// The look of a chart (the keys a template keeps).
pub(crate) fn look_of(chart: &Chart) -> Json {
    let mut v = serde_json::to_value(chart).unwrap_or_default();
    if let Some(m) = v.as_object_mut() {
        m.retain(|k, x| !SKIP.contains(&k.as_str()) && !x.is_null());
        if m.get("legend").and_then(Json::as_str) == Some("") {
            m.remove("legend");
        }
        if m.get("colors").is_some_and(Json::is_null) {
            m.remove("colors");
        }
        // Axis titles are words of one chart.
        if let Some(axes) = m.get_mut("axes").and_then(Json::as_object_mut) {
            for a in axes.values_mut() {
                if let Some(a) = a.as_object_mut() {
                    a.remove("title");
                }
            }
        }
    }
    v
}

/// The .crtx package of a look (`look`: the chart's keys as the page has them), shown with `categories` and
/// `series` ([{ name, values }]).
pub(crate) fn write(look: &Json, title: &str, categories: &[String], series: &[(String, Vec<Option<f64>>)]) -> Result<Vec<u8>, String> {
    let mut m: Map<String, Json> = look.as_object().cloned().unwrap_or_default();
    m.retain(|k, _| !SKIP.contains(&k.as_str()));
    m.insert("id".into(), json!("template"));
    m.insert("title".into(), json!(title));
    if !m.contains_key("type") {
        m.insert("type".into(), json!("column"));
    }
    let chart: Chart = serde_json::from_value(Json::Object(m)).map_err(|e| format!("not a chart: {e}"))?;
    let n = categories.len().max(series.iter().map(|s| s.1.len()).max().unwrap_or(0)).max(1);
    let list: Vec<Series> = series
        .iter()
        .enumerate()
        .map(|(i, (name, vals))| {
            let mut vals = vals.clone();
            vals.resize(n, None);
            Series {
                name: name.clone(),
                name_ref: None,
                cat_ref: None,
                cats: (0..n).map(|k| categories.get(k).cloned().unwrap_or_else(|| (k + 1).to_string())).collect(),
                cat_nums: None,
                val_ref: Rect::new(1, i as u32 + 1, n as u32, i as u32 + 1),
                vals,
                homes: Default::default(),
                literal: true,
            }
        })
        .collect();
    let wb = crate::workbook::Workbook::new("en");
    let sheet = &wb.doc.sheets[0];
    let xml = chartx::classic_xml(sheet, &wb.styles, &chart, &list, &sheet.name);
    let mut zip = ZipOut::new();
    zip.add_text(
        "[Content_Types].xml",
        &format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/chart/chart.xml\" ContentType=\"{CT_CHART}\"/></Types>"),
    )?;
    zip.add_text(
        "_rels/.rels",
        &format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{REL_CHART}\" Target=\"chart/chart.xml\"/></Relationships>"),
    )?;
    zip.add_text("chart/chart.xml", &xml)?;
    zip.finish()
}

/// The look a .crtx package keeps.
pub(crate) fn read(data: &[u8]) -> Result<Json, String> {
    let mut zip = ZipIn::open(data)?;
    // The part the package's relationships name, else any chart part in it.
    let named = zip.text("_rels/.rels").and_then(|t| {
        let x = parse_xml(&t).ok()?;
        let r = x.root_element().children().find(|n| n.attribute("Type").is_some_and(|t| t.ends_with("/chart")))?;
        Some(r.attribute("Target")?.trim_start_matches('/').to_string())
    });
    let mut names: Vec<String> = named.into_iter().collect();
    names.extend(zip.names().into_iter().filter(|n| n.ends_with(".xml") && !n.contains("_rels") && !n.contains("Content_Types")));
    for name in names {
        let Some(text) = zip.text(&name) else { continue };
        if !text.contains("chartSpace") {
            continue;
        }
        if let Ok(x) = parse_xml(&text) {
            if let Some(own) = chartx::own_json(x.root_element()) {
                return Ok(look_of(&own));
            }
        }
        if let Some(c) = super::read::read_chart_text(&text, "template".into(), (0.0, 0.0, 0.0, 0.0)) {
            return Ok(look_of(&c));
        }
    }
    Err("no chart in this template".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows() -> (Vec<String>, Vec<(String, Vec<Option<f64>>)>) {
        (vec!["A".into(), "B".into(), "C".into()], vec![("One".into(), vec![Some(1.0), Some(2.0), Some(3.0)]), ("Two".into(), vec![Some(3.0), None, Some(1.0)])])
    }

    #[test]
    fn template_keeps_the_look_and_not_the_data() {
        let (cats, series) = rows();
        let look = json!({ "type": "column3D", "legend": "bottom", "colors": ["#112233", "#445566"], "view3d": { "rotX": 25, "rotY": 40 }, "shape": "cylinder", "style": 7, "fill": "#404040", "data": "A1:C4", "axes": { "value": { "title": "Sales", "gridColor": "#595959" } } });
        let bytes = write(&look, "Revenue", &cats, &series).unwrap();
        let mut zip = ZipIn::open(&bytes).unwrap();
        let xml = zip.text("chart/chart.xml").unwrap();
        assert!(xml.contains("<c:bar3DChart>") && xml.contains("<c:shape val=\"cylinder\"/>") && xml.contains("<c:style val=\"7\"/>"));
        assert!(zip.text("[Content_Types].xml").unwrap().contains("drawingml.chart+xml"));
        let back = read(&bytes).unwrap();
        assert_eq!(back["type"], "column3D");
        assert_eq!(back["shape"], "cylinder");
        assert_eq!(back["view3d"], json!({ "rotX": 25, "rotY": 40 }));
        assert_eq!(back["colors"], json!(["#112233", "#445566"]));
        assert_eq!(back["axes"], json!({ "value": { "gridColor": "#595959" } }));
        assert!(back.get("data").is_none() && back.get("title").is_none());
    }

    #[test]
    fn template_of_another_program_gives_its_kind() {
        let (cats, series) = rows();
        let bytes = write(&json!({ "type": "barOfPie", "ofPie": { "split": "percent", "value": 20, "second": 60 } }), "", &cats, &series).unwrap();
        let mut zip = ZipIn::open(&bytes).unwrap();
        let xml = zip.text("chart/chart.xml").unwrap();
        // Without our copy: what the part itself says.
        let at = xml.find("<c:extLst><c:ext uri=\"{7D3F5A21").unwrap();
        let plain = format!("{}</c:chartSpace>", &xml[..at]);
        let mut out = ZipOut::new();
        out.add_text("chart/chart.xml", &plain).unwrap();
        let back = read(&out.finish().unwrap()).unwrap();
        assert_eq!(back["type"], "barOfPie");
        assert_eq!(back["ofPie"], json!({ "split": "percent", "value": 20.0, "second": 60.0 }));
        assert!(read(b"not a zip").is_err());
    }
}
