//! Charts: model `chart` ⇄ DrawingML chart part. Data is cached in the chart XML and also
//! written to an embedded workbook (`chart_grid` → crate::xlsx) so PowerPoint's "Edit Data" works;
//! import reads the caches and falls back to the embedded workbook through the `c:f` formulas.

use crate::json::*;
use crate::xlsx::Cell;
use crate::xml::{esc, Node};
use serde_json::{json, Value};

/// Sheet1 layout of a chart: A1 empty, B1.. series names, A2.. categories (x values for
/// scatter), the values below each series name.
pub fn chart_grid(chart: &Value) -> Vec<Vec<Cell>> {
    let kind = sd(chart, "kind", "column");
    let cats: Vec<String> = arr(chart, "categories").iter().map(|c| match c { Value::String(s) => s.clone(), Value::Null => String::new(), o => o.to_string() }).collect();
    let series = arr(chart, "series");
    let ncat = cats.len().max(series.iter().map(|s| arr(s, "values").len()).max().unwrap_or(0));
    let mut rows = vec![vec![Cell::Empty]];
    for se in series {
        rows[0].push(Cell::Text(sd(se, "name", "").to_string()));
    }
    for k in 0..ncat {
        let c = cats.get(k).cloned().unwrap_or_default();
        let first = if kind == "scatter" {
            Cell::Num(c.trim().parse::<f64>().unwrap_or((k + 1) as f64))
        } else if c.is_empty() {
            Cell::Empty
        } else {
            Cell::Text(c)
        };
        let mut row = vec![first];
        for se in series {
            row.push(arr(se, "values").get(k).and_then(value_of).map(Cell::Num).unwrap_or(Cell::Empty));
        }
        rows.push(row);
    }
    rows
}

/// "Sheet1!$B$2:$B$5" → cells of the grid in reading order.
fn cells_of_ref(f: &str, grid: &[Vec<Cell>]) -> Vec<Cell> {
    let r = f.rsplit('!').next().unwrap_or(f).replace('$', "");
    let parse = |a: &str| -> Option<(usize, usize)> {
        let letters: String = a.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
        let digits: String = a.chars().skip(letters.len()).collect();
        let mut col = 0usize;
        for ch in letters.bytes() {
            col = col * 26 + (ch.to_ascii_uppercase() - b'A' + 1) as usize;
        }
        Some((col.checked_sub(1)?, digits.parse::<usize>().ok()?.checked_sub(1)?))
    };
    let mut it = r.split(':');
    let Some(a) = it.next().and_then(parse) else { return vec![] };
    let b = it.next().and_then(parse).unwrap_or(a);
    let mut out = Vec::new();
    for row in a.1.min(b.1)..=a.1.max(b.1).min(a.1.min(b.1) + 100_000) {
        for col in a.0.min(b.0)..=a.0.max(b.0).min(a.0.min(b.0) + 16_384) {
            out.push(grid.get(row).and_then(|r| r.get(col)).cloned().unwrap_or(Cell::Empty));
        }
    }
    out
}

fn cell_text(c: &Cell) -> String {
    match c {
        Cell::Empty => String::new(),
        Cell::Text(t) => t.clone(),
        Cell::Num(v) => num_str(*v),
    }
}

fn col_letter(i: usize) -> String {
    let mut n = i + 1;
    let mut s = String::new();
    while n > 0 {
        let r = (n - 1) % 26;
        s.insert(0, (b'A' + r as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

fn num_str(v: f64) -> String {
    if v == v.trunc() && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

fn value_of(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn str_cache(f: &str, items: &[String]) -> String {
    let mut s = format!("<c:strRef><c:f>{}</c:f><c:strCache><c:ptCount val=\"{}\"/>", esc(f), items.len());
    for (i, t) in items.iter().enumerate() {
        s.push_str(&format!("<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", esc(t)));
    }
    s.push_str("</c:strCache></c:strRef>");
    s
}

fn num_cache(f: &str, items: &[Option<f64>]) -> String {
    let mut s = format!("<c:numRef><c:f>{}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>", esc(f), items.len());
    for (i, v) in items.iter().enumerate() {
        if let Some(v) = v {
            s.push_str(&format!("<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", num_str(*v)));
        }
    }
    s.push_str("</c:numCache></c:numRef>");
    s
}

/// Chart part XML. `color_xml` turns a model color into a DrawingML color element.
pub fn chart_xml(chart: &Value, color_xml: &dyn Fn(&str) -> String, workbook_rid: Option<&str>) -> String {
    let kind = sd(chart, "kind", "column");
    let cats: Vec<String> = arr(chart, "categories")
        .iter()
        .map(|c| match c {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        })
        .collect();
    let series = arr(chart, "series");
    let stacked = b(chart, "stacked");
    let labels = b(chart, "labels");
    let gridlines = chart.get("gridlines").map(|v| v.as_bool().unwrap_or(true)).unwrap_or(true);
    let title = s(chart, "title").unwrap_or("");
    let legend = sd(chart, "legend", "bottom");
    let ncat = cats.len().max(series.iter().map(|s| arr(s, "values").len()).max().unwrap_or(0));
    let cat_ref = format!("Sheet1!$A$2:$A${}", ncat + 1);

    let mut sers = String::new();
    for (i, se) in series.iter().enumerate() {
        let col = col_letter(i + 1);
        let name = s(se, "name").unwrap_or("").to_string();
        let vals: Vec<Option<f64>> = arr(se, "values").iter().map(value_of).collect();
        let color = s(se, "color").map(|c| c.to_string()).unwrap_or_else(|| format!("theme:accent{}", i % 6 + 1));
        let cx = color_xml(&color);
        let sppr = match kind {
            "line" | "scatter" | "radar" => format!(
                "<c:spPr><a:ln w=\"28575\" cap=\"rnd\"><a:solidFill>{cx}</a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val=\"circle\"/><c:size val=\"5\"/><c:spPr><a:solidFill>{cx}</a:solidFill></c:spPr></c:marker>"
            ),
            "pie" | "doughnut" => String::new(),
            _ => format!("<c:spPr><a:solidFill>{cx}</a:solidFill></c:spPr>"),
        };
        let mut s = format!(
            "<c:ser><c:idx val=\"{i}\"/><c:order val=\"{i}\"/><c:tx>{}</c:tx>{sppr}",
            str_cache(&format!("Sheet1!${col}$1"), &[name])
        );
        if matches!(kind, "column" | "bar") {
            s.push_str("<c:invertIfNegative val=\"0\"/>");
        }
        if matches!(kind, "pie" | "doughnut") {
            // vary colors by point: accent colors in order
            for p in 0..ncat {
                s.push_str(&format!(
                    "<c:dPt><c:idx val=\"{p}\"/><c:bubble3D val=\"0\"/><c:spPr><a:solidFill>{}</a:solidFill><a:ln w=\"12700\"><a:solidFill><a:schemeClr val=\"bg1\"/></a:solidFill></a:ln></c:spPr></c:dPt>",
                    color_xml(&format!("theme:accent{}", p % 6 + 1))
                ));
            }
        }
        let val_ref = format!("Sheet1!${col}$2:${col}${}", ncat + 1);
        if kind == "scatter" {
            let xs: Vec<Option<f64>> = (0..ncat)
                .map(|k| cats.get(k).and_then(|c| c.trim().parse::<f64>().ok()).or(Some((k + 1) as f64)))
                .collect();
            s.push_str(&format!("<c:xVal>{}</c:xVal><c:yVal>{}</c:yVal><c:smooth val=\"0\"/>", num_cache(&cat_ref, &xs), num_cache(&val_ref, &vals)));
        } else {
            let mut cpad = cats.clone();
            cpad.resize(ncat, String::new());
            s.push_str(&format!("<c:cat>{}</c:cat><c:val>{}</c:val>", str_cache(&cat_ref, &cpad), num_cache(&val_ref, &vals)));
            if kind == "line" {
                s.push_str("<c:smooth val=\"0\"/>");
            }
        }
        s.push_str("</c:ser>");
        sers.push_str(&s);
    }
    let dlbls = if labels {
        "<c:dLbls><c:showLegendKey val=\"0\"/><c:showVal val=\"1\"/><c:showCatName val=\"0\"/><c:showSerName val=\"0\"/><c:showPercent val=\"0\"/><c:showBubbleSize val=\"0\"/></c:dLbls>"
    } else {
        ""
    };
    let grouping = if stacked { "stacked" } else { "standard" };
    let ax = "<c:axId val=\"50010001\"/><c:axId val=\"50010002\"/>";
    let plot = match kind {
        "bar" | "column" => format!(
            "<c:barChart><c:barDir val=\"{}\"/><c:grouping val=\"{}\"/><c:varyColors val=\"0\"/>{sers}{dlbls}<c:gapWidth val=\"150\"/>{}{ax}</c:barChart>",
            if kind == "bar" { "bar" } else { "col" },
            if stacked { "stacked" } else { "clustered" },
            if stacked { "<c:overlap val=\"100\"/>" } else { "" }
        ),
        "line" => format!("<c:lineChart><c:grouping val=\"{grouping}\"/><c:varyColors val=\"0\"/>{sers}{dlbls}<c:marker val=\"1\"/>{ax}</c:lineChart>"),
        "area" => format!("<c:areaChart><c:grouping val=\"{grouping}\"/><c:varyColors val=\"0\"/>{sers}{dlbls}{ax}</c:areaChart>"),
        "pie" => format!("<c:pieChart><c:varyColors val=\"1\"/>{sers}{dlbls}<c:firstSliceAng val=\"0\"/></c:pieChart>"),
        "doughnut" => format!("<c:doughnutChart><c:varyColors val=\"1\"/>{sers}{dlbls}<c:firstSliceAng val=\"0\"/><c:holeSize val=\"50\"/></c:doughnutChart>"),
        "scatter" => format!("<c:scatterChart><c:scatterStyle val=\"lineMarker\"/><c:varyColors val=\"0\"/>{sers}{dlbls}{ax}</c:scatterChart>"),
        "radar" => format!("<c:radarChart><c:radarStyle val=\"marker\"/><c:varyColors val=\"0\"/>{sers}{dlbls}{ax}</c:radarChart>"),
        _ => format!("<c:barChart><c:barDir val=\"col\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>{sers}{dlbls}<c:gapWidth val=\"150\"/>{ax}</c:barChart>"),
    };
    let grid = if gridlines {
        "<c:majorGridlines><c:spPr><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"D9D9D9\"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>"
    } else {
        ""
    };
    let axis_tx = "<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr>";
    let axes = match kind {
        "pie" | "doughnut" => String::new(),
        "scatter" => format!(
            "<c:valAx><c:axId val=\"50010001\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:numFmt formatCode=\"General\" sourceLinked=\"1\"/><c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>{axis_tx}<c:crossAx val=\"50010002\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"midCat\"/></c:valAx>\
<c:valAx><c:axId val=\"50010002\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/>{grid}<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/><c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>{axis_tx}<c:crossAx val=\"50010001\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"midCat\"/></c:valAx>"
        ),
        _ => {
            let (cpos, vpos) = if kind == "bar" { ("l", "b") } else { ("b", "l") };
            let between = if matches!(kind, "line" | "area" | "radar") { "midCat" } else { "between" };
            format!(
                "<c:catAx><c:axId val=\"50010001\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{cpos}\"/><c:numFmt formatCode=\"General\" sourceLinked=\"1\"/><c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>{axis_tx}<c:crossAx val=\"50010002\"/><c:crosses val=\"autoZero\"/><c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/></c:catAx>\
<c:valAx><c:axId val=\"50010002\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{vpos}\"/>{grid}<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/><c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>{axis_tx}<c:crossAx val=\"50010001\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"{between}\"/></c:valAx>"
            )
        }
    };
    let title_xml = if title.is_empty() {
        "<c:autoTitleDeleted val=\"1\"/>".to_string()
    } else {
        format!(
            "<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1800\" b=\"0\"/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"1800\" b=\"0\"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title><c:autoTitleDeleted val=\"0\"/>",
            esc(title)
        )
    };
    let legend_xml = match legend {
        "none" => String::new(),
        l => format!(
            "<c:legend><c:legendPos val=\"{}\"/><c:overlay val=\"0\"/>{axis_tx}</c:legend>",
            match l {
                "right" => "r",
                "top" => "t",
                "left" => "l",
                _ => "b",
            }
        ),
    };
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<c:chartSpace xmlns:c=\"{}\" xmlns:a=\"{}\" xmlns:r=\"{}\"><c:date1904 val=\"0\"/><c:lang val=\"en-US\"/><c:roundedCorners val=\"0\"/><c:chart>{title_xml}<c:plotArea><c:layout/>{plot}{axes}</c:plotArea>{legend_xml}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1200\"/></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr>{}</c:chartSpace>",
        super::NS_C,
        super::NS_A,
        super::NS_R,
        workbook_rid.map(|r| format!("<c:externalData r:id=\"{r}\"><c:autoUpdate val=\"0\"/></c:externalData>")).unwrap_or_default()
    )
}

fn cache_points_wb(n: Option<&Node>, grid: Option<&[Vec<Cell>]>) -> Vec<(usize, String)> {
    let pts = cache_points(n);
    if !pts.is_empty() {
        return pts;
    }
    let (Some(n), Some(g)) = (n, grid) else { return pts };
    let Some(f) = n.find("c:f").map(|f| f.text()) else { return pts };
    cells_of_ref(&f, g).iter().enumerate().map(|(i, c)| (i, cell_text(c))).collect()
}

fn cache_points(n: Option<&Node>) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    let Some(n) = n else { return out };
    let cache = n.find("c:strCache").or_else(|| n.find("c:numCache")).or_else(|| n.find("c:strLit")).or_else(|| n.find("c:numLit"));
    let Some(cache) = cache else { return out };
    for pt in cache.children_named("c:pt") {
        let idx = pt.attr_f("idx").unwrap_or(0.0) as usize;
        let v = pt.child("c:v").map(|v| v.text()).unwrap_or_default();
        out.push((idx, v));
    }
    out
}

fn cache_len(n: Option<&Node>) -> usize {
    n.and_then(|n| n.find("c:ptCount")).and_then(|p| p.attr_f("val")).unwrap_or(0.0) as usize
}

/// Chart part → model `chart` (from cached values). `color` resolves a color-holding element.
pub fn chart_from_xml(root: &Node, color: &dyn Fn(&Node) -> Option<String>, grid: Option<&[Vec<Cell>]>) -> Option<Value> {
    let ch = root.child("c:chart")?;
    let plot = ch.child("c:plotArea")?;
    let kinds = ["c:barChart", "c:bar3DChart", "c:lineChart", "c:line3DChart", "c:pieChart", "c:pie3DChart", "c:doughnutChart", "c:areaChart", "c:area3DChart", "c:scatterChart", "c:radarChart", "c:bubbleChart", "c:ofPieChart", "c:stockChart"];
    let pc = plot.elements().find(|e| kinds.contains(&e.name.as_str()))?;
    let kind = match pc.name.as_str() {
        "c:barChart" | "c:bar3DChart" => {
            if pc.child("c:barDir").and_then(|d| d.attr("val")) == Some("bar") {
                "bar"
            } else {
                "column"
            }
        }
        "c:lineChart" | "c:line3DChart" | "c:stockChart" => "line",
        "c:pieChart" | "c:pie3DChart" | "c:ofPieChart" => "pie",
        "c:doughnutChart" => "doughnut",
        "c:areaChart" | "c:area3DChart" => "area",
        "c:scatterChart" | "c:bubbleChart" => "scatter",
        "c:radarChart" => "radar",
        _ => "column",
    };
    let stacked = pc.child("c:grouping").and_then(|g| g.attr("val")).map(|v| v.contains("tacked")).unwrap_or(false);
    let mut categories: Vec<String> = Vec::new();
    let mut series = Vec::new();
    for ser in pc.children_named("c:ser") {
        let cat_node = ser.child("c:cat").or_else(|| ser.child("c:xVal"));
        let val_node = ser.child("c:val").or_else(|| ser.child("c:yVal"));
        if categories.is_empty() {
            let pts = cache_points_wb(cat_node, grid);
            let n = cache_len(cat_node).max(pts.iter().map(|p| p.0 + 1).max().unwrap_or(0));
            categories = vec![String::new(); n.min(100000)];
            for (i, v) in pts {
                if i < categories.len() {
                    categories[i] = v;
                }
            }
        }
        let pts = cache_points_wb(val_node, grid);
        let n = cache_len(val_node).max(pts.iter().map(|p| p.0 + 1).max().unwrap_or(0)).min(100000);
        let mut values = vec![Value::Null; n];
        for (i, v) in pts {
            if i < n {
                values[i] = v.trim().parse::<f64>().ok().map(|x| json!(x)).unwrap_or(Value::Null);
            }
        }
        let name = ser.child("c:tx").map(|t| cache_points_wb(Some(t), grid).into_iter().next().map(|p| p.1).unwrap_or_else(|| t.find("c:v").map(|v| v.text()).unwrap_or_default())).unwrap_or_default();
        let col = ser
            .child("c:spPr")
            .and_then(|sp| sp.child("a:solidFill").or_else(|| sp.child("a:ln").and_then(|l| l.child("a:solidFill"))))
            .and_then(|f| color(f));
        let mut so = json!({ "name": name, "values": values });
        if let Some(c) = col {
            so["color"] = json!(c);
        }
        series.push(so);
    }
    if categories.is_empty() {
        let n = series.iter().map(|s| arr(s, "values").len()).max().unwrap_or(0);
        categories = (1..=n).map(|i| i.to_string()).collect();
    }
    let title = ch
        .child("c:title")
        .map(|t| {
            let mut runs = Vec::new();
            t.find_all("a:t", &mut runs);
            if runs.is_empty() {
                cache_points(t.child("c:tx")).into_iter().map(|p| p.1).collect::<Vec<_>>().join("")
            } else {
                runs.iter().map(|r| r.text()).collect::<Vec<_>>().join("")
            }
        })
        .unwrap_or_default();
    let legend = match ch.child("c:legend") {
        None => "none",
        Some(l) => match l.child("c:legendPos").and_then(|p| p.attr("val")) {
            Some("r") | Some("tr") => "right",
            Some("t") => "top",
            Some("l") => "left",
            _ => "bottom",
        },
    };
    let labels = pc
        .child("c:dLbls")
        .or_else(|| pc.child("c:ser").and_then(|s| s.child("c:dLbls")))
        .and_then(|d| d.child("c:showVal").or_else(|| d.child("c:showPercent")))
        .and_then(|v| v.attr("val"))
        .map(|v| v == "1" || v == "true")
        .unwrap_or(false);
    let gridlines = plot.children_named("c:valAx").any(|a| a.child("c:majorGridlines").is_some());
    Some(json!({
        "kind": kind, "categories": categories, "series": series, "title": title,
        "legend": legend, "labels": labels, "stacked": stacked, "gridlines": gridlines
    }))
}
