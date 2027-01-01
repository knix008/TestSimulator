//! How a drawn shape looks on a page (HTML export, printing; the editor draws the same with
//! src/editor/shapes.js): its outline as a picture behind the text, so the line goes all the way
//! round the shape (a CSS border clipped to the shape loses it) and the text is not cut off.

/// Outlines in a 21600 × 21600 box (the units of the ODF presets): M, L, C and Z, the numbers
/// in pairs. Rectangles, rounded rectangles, ellipses, lines and text boxes are CSS boxes.
/// The same table is in src/editor/shapes.js (a test keeps them equal).
pub const OUTLINES: &[(&str, &str)] = &[
    ("triangle", "M 10800 0 L 21600 21600 L 0 21600 Z"),
    ("diamond", "M 10800 0 L 21600 10800 L 10800 21600 L 0 10800 Z"),
    ("arrow", "M 0 6480 L 14040 6480 L 14040 0 L 21600 10800 L 14040 21600 L 14040 15120 L 0 15120 Z"),
    ("star", "M 10797 0 L 13321 8256 L 21600 8256 L 14878 13405 L 17401 21600 L 10797 16580 L 4198 21600 L 6722 13405 L 0 8256 L 8278 8256 Z"),
    ("callout", "M 0 0 L 21600 0 L 21600 16200 L 8640 16200 L 4752 21600 L 5400 16200 L 0 16200 Z"),
    ("hexagon", "M 5400 0 L 16200 0 L 21600 10800 L 16200 21600 L 5400 21600 L 0 10800 Z"),
    ("heart", "M 10800 5400 C 15300 -7200 32850 5400 10800 21600 C -11250 5400 6300 -7200 10800 5400 Z"),
    ("cloud", "M 3216 8300 C -137 5617 3116 1549 6470 4232 C 5337 572 9268 -643 10401 3015 C 11513 -1390 15761 -318 14649 4087 C 17778 1255 21004 4820 17875 7652 C 22247 7274 22720 12752 18349 13130 C 22309 15719 19528 19974 15567 17384 C 16878 21369 11712 23068 10401 19083 C 8909 23132 4298 21432 5789 17384 C 2833 19506 260 15921 3216 13799 C -805 13799 -805 8300 3216 8300 Z"),
    ("snip", "M 0 0 L 17280 0 L 21600 4320 L 21600 21600 L 0 21600 Z"),
    ("rtriangle", "M 0 0 L 21600 21600 L 0 21600 Z"),
    ("parallelogram", "M 5400 0 L 21600 0 L 16200 21600 L 0 21600 Z"),
    ("trapezoid", "M 5400 0 L 16200 0 L 21600 21600 L 0 21600 Z"),
    ("pentagon", "M 10800 0 L 21600 8250 L 17475 21600 L 4125 21600 L 0 8250 Z"),
    ("octagon", "M 6326 0 L 15274 0 L 21600 6326 L 21600 15274 L 15274 21600 L 6326 21600 L 0 15274 L 0 6326 Z"),
    ("cross", "M 7200 0 L 14400 0 L 14400 7200 L 21600 7200 L 21600 14400 L 14400 14400 L 14400 21600 L 7200 21600 L 7200 14400 L 0 14400 L 0 7200 L 7200 7200 Z"),
    ("can", "M 0 3600 C 0 1612 4835 0 10800 0 C 16765 0 21600 1612 21600 3600 L 21600 18000 C 21600 19988 16765 21600 10800 21600 C 4835 21600 0 19988 0 18000 Z M 0 3600 C 0 5588 4835 7200 10800 7200 C 16765 7200 21600 5588 21600 3600 C 21600 5588 16765 7200 10800 7200 C 4835 7200 0 5588 0 3600 Z"),
    ("cube", "M 0 5400 L 5400 0 L 21600 0 L 21600 16200 L 16200 21600 L 0 21600 Z M 0 5400 L 16200 5400 L 21600 0 L 16200 5400 L 16200 21600 L 16200 5400 Z"),
    ("teardrop", "M 0 10800 C 0 4835 4835 0 10800 0 L 21600 0 L 21600 10800 C 21600 16765 16765 21600 10800 21600 C 4835 21600 0 16765 0 10800 Z"),
    ("moon", "M 21600 0 C 9670 0 0 4835 0 10800 C 0 16765 9670 21600 21600 21600 C 14400 18600 10800 15000 10800 10800 C 10800 6600 14400 3000 21600 0 Z"),
    ("lightning", "M 8458 0 L 0 3923 L 7564 8416 L 4993 9720 L 12197 13904 L 9987 14934 L 21600 21600 L 14768 12911 L 16558 12016 L 11030 6840 L 12831 6120 Z"),
    ("sun", "M 16200 10800 C 16200 13782 13782 16200 10800 16200 C 7818 16200 5400 13782 5400 10800 C 5400 7818 7818 5400 10800 5400 C 13782 5400 16200 7818 16200 10800 Z M 21600 10800 L 17671 12136 L 17671 9464 Z M 18437 18437 L 14714 16603 L 16603 14714 Z M 10800 21600 L 9464 17671 L 12136 17671 Z M 3163 18437 L 4997 14714 L 6886 16603 Z M 0 10800 L 3929 9464 L 3929 12136 Z M 3163 3163 L 6886 4997 L 4997 6886 Z M 10800 0 L 12136 3929 L 9464 3929 Z M 18437 3163 L 16603 6886 L 14714 4997 Z"),
    ("wave", "M 0 2700 C 7200 -2700 14400 8100 21600 2700 L 21600 18900 C 14400 24300 7200 13500 0 18900 Z"),
    ("leftarrow", "M 21600 6480 L 7560 6480 L 7560 0 L 0 10800 L 7560 21600 L 7560 15120 L 21600 15120 Z"),
    ("uparrow", "M 6480 21600 L 6480 7560 L 0 7560 L 10800 0 L 21600 7560 L 15120 7560 L 15120 21600 Z"),
    ("downarrow", "M 6480 0 L 15120 0 L 15120 14040 L 21600 14040 L 10800 21600 L 0 14040 L 6480 14040 Z"),
    ("leftrightarrow", "M 0 10800 L 5400 0 L 5400 6480 L 16200 6480 L 16200 0 L 21600 10800 L 16200 21600 L 16200 15120 L 5400 15120 L 5400 21600 Z"),
    ("chevron", "M 0 0 L 16200 0 L 21600 10800 L 16200 21600 L 0 21600 L 5400 10800 Z"),
    ("homeplate", "M 0 0 L 16200 0 L 21600 10800 L 16200 21600 L 0 21600 Z"),
    ("star4", "M 0 10800 L 8100 8100 L 10800 0 L 13500 8100 L 21600 10800 L 13500 13500 L 10800 21600 L 8100 13500 Z"),
    ("star6", "M 10800 0 L 14400 5400 L 21600 5400 L 18000 10800 L 21600 16200 L 14400 16200 L 10800 21600 L 7200 16200 L 0 16200 L 3600 10800 L 0 5400 L 7200 5400 Z"),
    ("star8", "M 10800 0 L 13693 3815 L 18437 3163 L 17785 7907 L 21600 10800 L 17785 13693 L 18437 18437 L 13693 17785 L 10800 21600 L 7907 17785 L 3163 18437 L 3815 13693 L 0 10800 L 3815 7907 L 3163 3163 L 7907 3815 Z"),
    ("ovalcallout", "M 4605 14735 C 92 12365 -1319 7827 1331 4204 C 3981 581 9843 -965 14933 617 C 20023 2198 22710 6399 21169 10367 C 19627 14334 14351 16794 8925 16077 L 4752 21600 Z"),
    ("terminator", "M 3600 0 L 18000 0 C 19988 0 21600 4835 21600 10800 C 21600 16765 19988 21600 18000 21600 L 3600 21600 C 1612 21600 0 16765 0 10800 C 0 4835 1612 0 3600 0 Z"),
    ("document", "M 0 0 L 21600 0 L 21600 17322 C 10800 17322 10800 23922 0 20172 Z"),
    ("delay", "M 0 0 L 10800 0 C 16765 0 21600 4835 21600 10800 C 21600 16765 16765 21600 10800 21600 L 0 21600 Z"),
    ("updownarrow", "M 10800 0 L 21600 5400 L 15120 5400 L 15120 16200 L 21600 16200 L 10800 21600 L 0 16200 L 6480 16200 L 6480 5400 L 0 5400 Z"),
    ("quadarrow", "M 10800 0 L 14400 3600 L 12000 3600 L 12000 9600 L 18000 9600 L 18000 7200 L 21600 10800 L 18000 14400 L 18000 12000 L 12000 12000 L 12000 18000 L 14400 18000 L 10800 21600 L 7200 18000 L 9600 18000 L 9600 12000 L 3600 12000 L 3600 14400 L 0 10800 L 3600 7200 L 3600 9600 L 9600 9600 L 9600 3600 L 7200 3600 Z"),
    ("notchedarrow", "M 0 6480 L 14040 6480 L 14040 0 L 21600 10800 L 14040 21600 L 14040 15120 L 0 15120 L 4320 10800 Z"),
    ("stripedarrow", "M 0 6480 L 1350 6480 L 1350 15120 L 0 15120 Z M 2700 6480 L 4050 6480 L 4050 15120 L 2700 15120 Z M 5400 6480 L 14040 6480 L 14040 0 L 21600 10800 L 14040 21600 L 14040 15120 L 5400 15120 Z"),
    ("bentuparrow", "M 0 16200 L 13500 16200 L 13500 5400 L 10800 5400 L 16200 0 L 21600 5400 L 18900 5400 L 18900 21600 L 0 21600 Z"),
    ("star7", "M 10800 0 L 13377 5448 L 19244 4066 L 16591 9478 L 21329 13203 L 15444 14504 L 15486 20530 L 10800 16740 L 6114 20530 L 6156 14504 L 271 13203 L 5009 9478 L 2356 4066 L 8223 5448 Z"),
    ("star12", "M 10800 0 L 12896 2976 L 16200 1447 L 16528 5072 L 20153 5400 L 18624 8704 L 21600 10800 L 18624 12896 L 20153 16200 L 16528 16528 L 16200 20153 L 12896 18624 L 10800 21600 L 8704 18624 L 5400 20153 L 5072 16528 L 1447 16200 L 2976 12896 L 0 10800 L 2976 8704 L 1447 5400 L 5072 5072 L 5400 1447 L 8704 2976 Z"),
    ("rightcallout", "M 0 0 L 12960 0 L 12960 7020 L 16200 7020 L 16200 3780 L 21600 10800 L 16200 17820 L 16200 14580 L 12960 14580 L 12960 21600 L 0 21600 Z"),
    ("leftcallout", "M 21600 0 L 8640 0 L 8640 7020 L 5400 7020 L 5400 3780 L 0 10800 L 5400 17820 L 5400 14580 L 8640 14580 L 8640 21600 L 21600 21600 Z"),
    ("downcallout", "M 0 0 L 0 12960 L 7020 12960 L 7020 16200 L 3780 16200 L 10800 21600 L 17820 16200 L 14580 16200 L 14580 12960 L 21600 12960 L 21600 0 Z"),
    ("upcallout", "M 0 21600 L 0 8640 L 7020 8640 L 7020 5400 L 3780 5400 L 10800 0 L 17820 5400 L 14580 5400 L 14580 8640 L 21600 8640 L 21600 21600 Z"),
    ("manualinput", "M 0 4320 L 21600 0 L 21600 21600 L 0 21600 Z"),
    ("manualop", "M 0 0 L 21600 0 L 17280 21600 L 4320 21600 Z"),
    ("merge", "M 0 0 L 21600 0 L 10800 21600 Z"),
];

/// The kinds written as their own outline in OpenDocument and DOCX files, with the name each
/// program knows that shape by (draw:type, a:prstGeom prst): a file keeps the outline MyOmniDocs draws,
/// and a shape of that name read from another program's file becomes the kind.
pub const PRESETS: &[(&str, &str, &str)] = &[
    ("snip", "ooxml-snip1Rect", "snip1Rect"),
    ("rtriangle", "right-triangle", "rtTriangle"),
    ("parallelogram", "parallelogram", "parallelogram"),
    ("trapezoid", "trapezoid", "trapezoid"),
    ("pentagon", "pentagon", "pentagon"),
    ("octagon", "octagon", "octagon"),
    ("cross", "cross", "plus"),
    ("can", "can", "can"),
    ("cube", "cube", "cube"),
    ("teardrop", "ooxml-teardrop", "teardrop"),
    ("moon", "moon", "moon"),
    ("lightning", "lightning", "lightningBolt"),
    ("sun", "sun", "sun"),
    ("wave", "wave", "wave"),
    ("leftarrow", "left-arrow", "leftArrow"),
    ("uparrow", "up-arrow", "upArrow"),
    ("downarrow", "down-arrow", "downArrow"),
    ("leftrightarrow", "left-right-arrow", "leftRightArrow"),
    ("chevron", "chevron", "chevron"),
    ("homeplate", "pentagon-right", "homePlate"),
    ("star4", "star4", "star4"),
    ("star6", "ooxml-star6", "star6"),
    ("star8", "star8", "star8"),
    ("ovalcallout", "round-callout", "wedgeEllipseCallout"),
    ("terminator", "flowchart-terminator", "flowChartTerminator"),
    ("document", "flowchart-document", "flowChartDocument"),
    ("delay", "flowchart-delay", "flowChartDelay"),
    ("updownarrow", "up-down-arrow", "upDownArrow"),
    ("quadarrow", "quad-arrow", "quadArrow"),
    ("notchedarrow", "notched-right-arrow", "notchedRightArrow"),
    ("stripedarrow", "striped-right-arrow", "stripedRightArrow"),
    ("bentuparrow", "ooxml-bentUpArrow", "bentUpArrow"),
    ("star7", "ooxml-star7", "star7"),
    ("star12", "ooxml-star12", "star12"),
    ("rightcallout", "right-arrow-callout", "rightArrowCallout"),
    ("leftcallout", "left-arrow-callout", "leftArrowCallout"),
    ("downcallout", "down-arrow-callout", "downArrowCallout"),
    ("upcallout", "up-arrow-callout", "upArrowCallout"),
    ("manualinput", "flowchart-manual-input", "flowChartManualInput"),
    ("manualop", "flowchart-manual-operation", "flowChartManualOperation"),
    ("merge", "flowchart-merge", "flowChartMerge"),
];

/// The kind of a shape another program names `name` (a draw:type or a prst), if it is one of PRESETS.
pub fn kind_of_preset(name: &str) -> Option<&'static str> {
    PRESETS.iter().find(|(_, odf, ooxml)| *odf == name || *ooxml == name).map(|(kind, _, _)| *kind)
}

/// The OpenDocument draw:enhanced-geometry of one of PRESETS: its name and MyOmniDocs's outline, the
/// text over the whole shape.
pub fn odf_geometry(kind: &str) -> Option<String> {
    let (_, odf, _) = PRESETS.iter().find(|(k, _, _)| *k == kind)?;
    let path = outline(kind)?;
    Some(format!(r#"<draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:text-areas="0 0 21600 21600" draw:type="{odf}" draw:enhanced-path="{path} N"/>"#))
}

/// The outline of a shape kind (None for the box shapes).
pub fn outline(kind: &str) -> Option<&'static str> {
    OUTLINES.iter().find(|(k, _)| *k == kind).map(|(_, path)| *path)
}

/// The outline as an SVG path for a `w` × `h` (pt) shape whose line is `sw` pt wide: the line
/// stays inside the box.
pub fn svg_path(path: &str, w: f32, h: f32, sw: f32) -> String {
    let inset = sw.max(0.0) / 2.0;
    let (iw, ih) = ((w - 2.0 * inset).max(0.0), (h - 2.0 * inset).max(0.0));
    let mut out = String::new();
    let mut x_next = true;
    for token in path.split_whitespace() {
        match token.parse::<f32>() {
            Ok(n) => {
                let v = if x_next { inset + n / 21600.0 * iw } else { inset + n / 21600.0 * ih };
                out.push_str(&format!("{} ", (v * 100.0).round() / 100.0));
                x_next = !x_next;
            }
            Err(_) => {
                out.push_str(token);
                out.push(' ');
                x_next = true;
            }
        }
    }
    out.trim_end().to_string()
}

/// The shape's outline and fill as a CSS background (a data: URL of an SVG picture), or None for
/// the box shapes.
pub fn background(kind: &str, w: f32, h: f32, fill: &str, stroke: &str, sw: f32) -> Option<String> {
    let path = outline(kind)?;
    let (w, h) = (w.max(1.0), h.max(1.0));
    let d = svg_path(path, w, h, sw);
    let fill = if fill.is_empty() { "none" } else { fill };
    let line = if stroke.is_empty() || sw <= 0.0 { String::from(" stroke='none'") } else { format!(" stroke='{stroke}' stroke-width='{sw}' stroke-linejoin='round'") };
    let svg = format!("<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}' viewBox='0 0 {w} {h}' preserveAspectRatio='none'><path d='{d}' fill='{fill}'{line}/></svg>");
    // Quoted for a style="…" attribute: no double quotes, and the single ones escaped.
    let url = svg.replace('%', "%25").replace('#', "%23").replace('<', "%3C").replace('>', "%3E").replace('"', "%22").replace('\'', "%27");
    Some(format!("url('data:image/svg+xml,{url}') 0 0 / 100% 100% no-repeat border-box"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outlines_are_the_editors() {
        let js = include_str!("../../../src/editor/shapes.js");
        let table = js.split("export const OUTLINES = {").nth(1).and_then(|rest| rest.split("};").next()).expect("OUTLINES in shapes.js");
        let mut theirs: Vec<(String, String)> = table
            .lines()
            .filter_map(|line| line.trim().trim_end_matches(',').split_once(':'))
            .map(|(name, value)| (name.trim().trim_matches('\'').to_string(), value.trim().trim_matches('\'').to_string()))
            .collect();
        let mut ours: Vec<(String, String)> = OUTLINES.iter().map(|(k, p)| (k.to_string(), p.to_string())).collect();
        theirs.sort();
        ours.sort();
        assert_eq!(ours, theirs);
    }

    #[test]
    fn the_line_stays_inside_the_box() {
        assert_eq!(svg_path(outline("triangle").unwrap(), 100.0, 50.0, 2.0), "M 50 1 L 99 49 L 1 49 Z");
        let bg = background("star", 40.0, 40.0, "#ffd43b", "#2f5496", 1.0).unwrap();
        assert!(bg.contains("fill=%27%23ffd43b%27") && bg.contains("stroke=%27%232f5496%27"), "{bg}");
        assert!(!bg.contains('"') && bg.matches('\'').count() == 2, "{bg}");
        assert!(background("rect", 40.0, 40.0, "#fff", "#000", 1.0).is_none());
    }
}
