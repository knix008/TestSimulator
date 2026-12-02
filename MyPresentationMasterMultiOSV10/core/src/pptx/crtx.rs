//! Chart templates (package charts): a chart model ⇄ Office chart template (.crtx) — an OPC
//! package whose main part is the chart (`chart/chart.xml`, or `chart/chartEx.xml` for Office 2016
//! kinds) with its chart style and colour parts, as Office writes to Templates\Charts. The app's
//! own template fields (formatting with no OOXML form) ride in an extension of the chart part
//! (`c:extLst` / `cx:extLst`, uri EXT_URI) that Office ignores.

use super::chart::{chart_from_xml, chart_xml};
use super::chartex;
use crate::xml;
use crate::zip::{self, ZipWriter};
use serde_json::Value;

pub const CT_CRTX_CHART: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const EXT_URI: &str = "{6F7A1B52-3D9C-4E21-9A55-4D5953504546}";
const EXT_NS: &str = "urn:myspeechmaster:charttemplate:1";
const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

fn clr(c: &str) -> String {
    if let Some(t) = c.strip_prefix("theme:") {
        let v = match t {
            "text" | "dk1" => "tx1",
            "bg" | "lt1" => "bg1",
            x if x.starts_with("accent") => x,
            _ => "accent1",
        };
        return format!("<a:schemeClr val=\"{v}\"/>");
    }
    let h: String = c.trim_start_matches('#').chars().take(6).collect();
    let h = if h.len() == 3 { h.chars().flat_map(|x| [x, x]).collect() } else { h };
    let h = if h.len() == 6 && h.chars().all(|x| x.is_ascii_hexdigit()) { h.to_uppercase() } else { "000000".into() };
    format!("<a:srgbClr val=\"{h}\"/>")
}
fn color_of(n: &xml::Node) -> Option<String> {
    let e = n.elements().next()?;
    match e.name.as_str() {
        "a:srgbClr" => Some(format!("#{}", e.attr("val")?.to_lowercase())),
        "a:schemeClr" => Some(format!("theme:{}", e.attr("val")?)),
        _ => None,
    }
}

/// A .crtx package for a chart. `extra` (the app's full template JSON) is stored in the extension.
pub fn write(chart: &Value, extra: Option<&Value>) -> Result<Vec<u8>, String> {
    let kind = chart.get("kind").and_then(|k| k.as_str()).unwrap_or("column");
    let ex = chartex::is_chartex(kind);
    let (name, ct, mut body) = if ex {
        ("chartEx.xml", chartex::CT_CHARTEX, chartex::chartex_xml(chart, &clr, None))
    } else {
        ("chart.xml", CT_CRTX_CHART, chart_xml(chart, &clr, None))
    };
    if let Some(x) = extra {
        let j = xml::esc(&serde_json::to_string(x).map_err(|e| e.to_string())?);
        let (pre, close) = if ex { ("cx", "</cx:chartSpace>") } else { ("c", "</c:chartSpace>") };
        let ext = format!("<{pre}:extLst><{pre}:ext uri=\"{EXT_URI}\"><msct:template xmlns:msct=\"{EXT_NS}\">{j}</msct:template></{pre}:ext></{pre}:extLst>{close}");
        body = body.replacen(close, &ext, 1);
    }
    let ct_xml = format!("{HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/chart/{name}\" ContentType=\"{ct}\"/><Override PartName=\"/chart/style1.xml\" ContentType=\"{}\"/><Override PartName=\"/chart/colors1.xml\" ContentType=\"{}\"/></Types>", chartex::CT_STYLE, chartex::CT_COLORS);
    let root_rels = format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"chart/{name}\"/></Relationships>");
    let chart_rels = format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{}\" Target=\"style1.xml\"/><Relationship Id=\"rId2\" Type=\"{}\" Target=\"colors1.xml\"/></Relationships>", chartex::RT_STYLE, chartex::RT_COLORS);
    let mut z = ZipWriter::new();
    z.add("[Content_Types].xml", ct_xml.as_bytes(), true)?;
    z.add("_rels/.rels", root_rels.as_bytes(), true)?;
    z.add(&format!("chart/{name}"), body.as_bytes(), true)?;
    z.add(&format!("chart/_rels/{name}.rels"), chart_rels.as_bytes(), true)?;
    z.add("chart/style1.xml", chartex::style_xml().as_bytes(), true)?;
    z.add("chart/colors1.xml", chartex::colors_xml().as_bytes(), true)?;
    z.finish()
}

/// A .crtx package → `{ chart, template }`: the chart read natively and, when this app wrote
/// the file, its template JSON.
pub fn read(bytes: &[u8]) -> Result<Value, String> {
    let z = zip::read(bytes)?;
    let rels = z.get("_rels/.rels").ok_or("not a chart template (no _rels/.rels)")?;
    let rels = xml::parse(rels)?;
    let target = rels
        .children_named("Relationship")
        .find(|r| r.attr("Type").map(|t| t.ends_with("/officeDocument")).unwrap_or(false))
        .and_then(|r| r.attr("Target"))
        .ok_or("not a chart template (no main part)")?
        .trim_start_matches('/')
        .to_string();
    let part = z.get(&target).ok_or("chart part missing")?;
    let root = xml::parse(part)?;
    let chart = if root.name == "cx:chartSpace" || root.child("cx:chart").is_some() {
        chartex::chartex_from_xml(&root, &color_of, None)
    } else {
        chart_from_xml(&root, &color_of, None)
    }
    .ok_or("no chart in the template")?;
    let mut tpl = Value::Null;
    let mut found = Vec::new();
    root.find_all("msct:template", &mut found);
    if let Some(n) = found.first() {
        tpl = serde_json::from_str(&n.text()).unwrap_or(Value::Null);
    }
    Ok(serde_json::json!({ "chart": chart, "template": tpl }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn crtx_round_trip_classic_and_chartex() {
        let c = json!({ "kind": "column", "grouping": "stacked", "title": "T", "legend": "right", "categories": ["a", "b"], "series": [{ "name": "s", "values": [1, 2], "color": "#ff0000" }], "axes": { "y": { "logBase": 10, "majorGrid": true } } });
        let tpl = json!({ "name": "Mine", "chart": { "kind": "column", "style": 7, "colors": "mono3" } });
        let b = write(&c, Some(&tpl)).unwrap();
        let z = zip::read(&b).unwrap();
        for p in ["[Content_Types].xml", "_rels/.rels", "chart/chart.xml", "chart/_rels/chart.xml.rels", "chart/style1.xml", "chart/colors1.xml"] {
            assert!(z.get(p).is_some(), "{p}");
            xml::parse(z.get(p).unwrap()).unwrap_or_else(|e| panic!("{p}: {e}"));
        }
        let r = read(&b).unwrap();
        assert_eq!(r["chart"]["kind"], json!("column"));
        assert_eq!(r["chart"]["grouping"], json!("stacked"));
        assert_eq!(r["chart"]["series"][0]["color"], json!("#ff0000"));
        assert_eq!(r["chart"]["axes"]["y"]["logBase"], json!(10.0));
        assert_eq!(r["template"], tpl);
        let w = json!({ "kind": "waterfall", "categories": ["a", "b"], "series": [{ "name": "w", "values": [1, 2] }], "waterfall": { "totals": [1] } });
        let r = read(&write(&w, None).unwrap()).unwrap();
        assert_eq!((r["chart"]["kind"].as_str(), r["template"].is_null()), (Some("waterfall"), true));
        assert_eq!(r["chart"]["waterfall"]["totals"], json!([1]));
        assert!(read(b"not a zip").is_err());
    }
}
