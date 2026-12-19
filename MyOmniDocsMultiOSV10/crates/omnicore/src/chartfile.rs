//! Charts of legacy presentations: a chart object there is a workbook with the chart on a sheet of
//! its own. The presentation core writes the chart, the spreadsheet core the workbook around it,
//! and the other way round (installed into slidecore as its hooks).

use slidecore::model::{Chart, Theme};
use slidecore::pptx::parts;
use slidecore::util::{ZipIn, ZipOut};

pub fn install() {
    slidecore::embed::install(slidecore::embed::Hooks { chart_file, read_chart });
}

const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

/// The chart's data (Sheet1) with the chart on a chart sheet in front of it.
fn package(chart: &Chart, theme: &Theme) -> Option<Vec<u8>> {
    let data = parts::chart_workbook(chart)?;
    let sheet = ZipIn::open(&data).ok()?.text("xl/worksheets/sheet1.xml")?;
    let chart_xml = parts::write_chart(chart, theme);
    let ct = "application/vnd.openxmlformats-officedocument";
    let rels = |body: &str| format!(r#"{HEAD}<Relationships xmlns="{PKG}">{body}</Relationships>"#);
    let one = |kind: &str, target: &str| rels(&format!(r#"<Relationship Id="rId1" Type="{REL}/{kind}" Target="{target}"/>"#));
    let mut zip = ZipOut::new();
    let parts = [
        (
            "[Content_Types].xml",
            format!(
                r#"{HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{ct}.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="{ct}.spreadsheetml.worksheet+xml"/><Override PartName="/xl/chartsheets/sheet1.xml" ContentType="{ct}.spreadsheetml.chartsheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="{ct}.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="{ct}.drawingml.chart+xml"/></Types>"#
            ),
        ),
        ("_rels/.rels", one("officeDocument", "xl/workbook.xml")),
        (
            "xl/workbook.xml",
            format!(r#"{HEAD}<workbook xmlns="{MAIN}" xmlns:r="{REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Chart1" sheetId="2" r:id="rId2"/><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>"#),
        ),
        (
            "xl/_rels/workbook.xml.rels",
            rels(&format!(
                r#"<Relationship Id="rId1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="{REL}/chartsheet" Target="chartsheets/sheet1.xml"/>"#
            )),
        ),
        ("xl/worksheets/sheet1.xml", sheet),
        (
            "xl/chartsheets/sheet1.xml",
            format!(r#"{HEAD}<chartsheet xmlns="{MAIN}" xmlns:r="{REL}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>"#),
        ),
        ("xl/chartsheets/_rels/sheet1.xml.rels", one("drawing", "../drawings/drawing1.xml")),
        (
            "xl/drawings/drawing1.xml",
            format!(
                r#"{HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="9144000" cy="5715000"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="{REL}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>"#
            ),
        ),
        ("xl/drawings/_rels/drawing1.xml.rels", one("chart", "../charts/chart1.xml")),
        ("xl/charts/chart1.xml", chart_xml),
    ];
    for (name, text) in parts {
        zip.text(name, &text).ok()?;
    }
    zip.finish().ok()
}

fn chart_file(chart: &Chart, theme: &Theme) -> Option<Vec<u8>> {
    let mut wb = sheetcore::io::xlsx::read(&package(chart, theme)?).ok()?.into_workbook("en");
    // (A kind the older format has no word for has no chart there: it stays a picture.)
    if wb.doc.sheets.first().is_none_or(|s| s.charts.is_empty()) {
        return None;
    }
    wb.doc.active = 0;
    sheetcore::io::xls_write::write(&wb).ok()
}

/// The chart of a chart object's workbook: the one on the sheet in front, else the first.
fn read_chart(bytes: &[u8]) -> Option<Chart> {
    let mut wb = sheetcore::io::read_xls(bytes).ok()?.into_workbook("en");
    let front = Some(wb.doc.active).filter(|i| wb.doc.sheets.get(*i).is_some_and(|s| !s.charts.is_empty()));
    let at = front.or_else(|| wb.doc.sheets.iter().position(|s| !s.charts.is_empty()))?;
    for i in 0..wb.doc.sheets.len() {
        let s = wb.doc.sheet_mut(i);
        s.charts.truncate(usize::from(i == at));
    }
    let package = sheetcore::io::xlsx::write(&wb).ok()?;
    let mut zip = ZipIn::open(&package).ok()?;
    let xml = zip.text("xl/charts/chart1.xml")?;
    let color = |n: roxmltree::Node| n.descendants().find(|d| d.tag_name().name() == "srgbClr").and_then(|c| c.attribute("val")).map(|v| format!("#{}", v.to_ascii_lowercase()));
    let chart = parts::read_chart(&xml, &color)?;
    (!chart.series.is_empty()).then_some(chart)
}

#[cfg(test)]
mod tests {
    use super::*;
    use slidecore::model::Series;

    #[test]
    fn a_chart_object_is_a_workbook_with_the_chart_in_front() {
        for kind in ["column", "line", "pie", "bar", "area", "doughnut"] {
            let series = vec![Series { name: "North".into(), values: vec![1.0, 2.5, 4.0], ..Default::default() }, Series { name: "South".into(), values: vec![3.0, 1.0, 2.0], ..Default::default() }];
            let chart = Chart { kind: kind.into(), title: "Sales".into(), categories: vec!["Q1".into(), "Q2".into(), "Q3".into()], series: if kind == "pie" { series[..1].to_vec() } else { series }, ..Default::default() };
            let book = chart_file(&chart, &slidecore::themes::default_theme()).expect(kind);
            assert_eq!(&book[..4], &[0xD0, 0xCF, 0x11, 0xE0]);
            let back = read_chart(&book).expect(kind);
            assert_eq!((back.kind.as_str(), back.title.as_str(), &back.categories), (kind, "Sales", &chart.categories));
            assert_eq!(back.series.iter().map(|s| (s.name.clone(), s.values.clone())).collect::<Vec<_>>(), chart.series.iter().map(|s| (s.name.clone(), s.values.clone())).collect::<Vec<_>>());
        }
    }
}
