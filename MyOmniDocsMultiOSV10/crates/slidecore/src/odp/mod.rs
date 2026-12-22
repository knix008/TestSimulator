//! OpenDocument presentations (odp, and flat fodp on input).

mod anim;
mod flat;
mod fontwork;
mod read;
mod smil;
mod write;

pub use read::{read, read_chart, read_flat, DrawingReader};
pub(crate) use write::plain_art;
pub(crate) use write::{style_fill, styled_text};
pub use write::{chart_object, image_size, write, write_flat, write_template, DrawingParts, DrawingWriter};

pub(crate) const NS: &str = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" xmlns:anim="urn:oasis:names:tc:opendocument:xmlns:animation:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" xmlns:omni="urn:myomnidocs:odf""#;

/// OOXML preset names ↔ the ODF enhanced-geometry types that draw the same shape.
pub(crate) const TYPES: &[(&str, &str)] = &[
    ("rect", "rectangle"),
    ("roundRect", "round-rectangle"),
    ("ellipse", "ellipse"),
    ("triangle", "isosceles-triangle"),
    ("rtTriangle", "right-triangle"),
    ("diamond", "diamond"),
    ("parallelogram", "parallelogram"),
    ("trapezoid", "trapezoid"),
    ("pentagon", "pentagon"),
    ("hexagon", "hexagon"),
    ("octagon", "octagon"),
    ("plus", "cross"),
    ("donut", "ring"),
    ("blockArc", "block-arc"),
    ("can", "can"),
    ("cube", "cube"),
    ("foldedCorner", "paper"),
    ("smileyFace", "smiley"),
    ("sun", "sun"),
    ("moon", "moon"),
    ("heart", "heart"),
    ("noSmoking", "forbidden"),
    ("lightningBolt", "lightning"),
    ("star4", "star4"),
    ("star5", "star5"),
    ("star8", "star8"),
    ("star12", "star12"),
    ("star24", "star24"),
    ("irregularSeal1", "bang"),
    ("rightArrow", "right-arrow"),
    ("leftArrow", "left-arrow"),
    ("upArrow", "up-arrow"),
    ("downArrow", "down-arrow"),
    ("leftRightArrow", "left-right-arrow"),
    ("upDownArrow", "up-down-arrow"),
    ("quadArrow", "quad-arrow"),
    ("notchedRightArrow", "notched-right-arrow"),
    ("stripedRightArrow", "striped-right-arrow"),
    ("chevron", "chevron"),
    ("homePlate", "pentagon-right"),
    ("circularArrow", "circular-arrow"),
    ("wedgeRectCallout", "rectangular-callout"),
    ("wedgeRoundRectCallout", "round-rectangular-callout"),
    ("wedgeEllipseCallout", "round-callout"),
    ("cloudCallout", "cloud-callout"),
    ("cloud", "cloud"),
    ("frame", "frame"),
    ("wave", "wave"),
    ("doubleWave", "double-wave"),
    ("horizontalScroll", "horizontal-scroll"),
    ("verticalScroll", "vertical-scroll"),
    ("flowChartProcess", "flowchart-process"),
    ("flowChartAlternateProcess", "flowchart-alternate-process"),
    ("flowChartDecision", "flowchart-decision"),
    ("flowChartInputOutput", "flowchart-data"),
    ("flowChartPredefinedProcess", "flowchart-predefined-process"),
    ("flowChartInternalStorage", "flowchart-internal-storage"),
    ("flowChartDocument", "flowchart-document"),
    ("flowChartMultidocument", "flowchart-multidocument"),
    ("flowChartTerminator", "flowchart-terminator"),
    ("flowChartPreparation", "flowchart-preparation"),
    ("flowChartManualInput", "flowchart-manual-input"),
    ("flowChartManualOperation", "flowchart-manual-operation"),
    ("flowChartConnector", "flowchart-connector"),
    ("flowChartOffpageConnector", "flowchart-off-page-connector"),
    ("flowChartPunchedCard", "flowchart-card"),
    ("flowChartPunchedTape", "flowchart-punched-tape"),
    ("flowChartSummingJunction", "flowchart-summing-junction"),
    ("flowChartOr", "flowchart-or"),
    ("flowChartCollate", "flowchart-collate"),
    ("flowChartSort", "flowchart-sort"),
    ("flowChartExtract", "flowchart-extract"),
    ("flowChartMerge", "flowchart-merge"),
    ("flowChartOnlineStorage", "flowchart-stored-data"),
    ("flowChartDelay", "flowchart-delay"),
    ("flowChartMagneticTape", "flowchart-sequential-access"),
    ("flowChartMagneticDisk", "flowchart-magnetic-disk"),
    ("flowChartMagneticDrum", "flowchart-direct-access-storage"),
    ("flowChartDisplay", "flowchart-display"),
];

pub(crate) fn odf_type(prst: &str) -> String {
    TYPES.iter().find(|t| t.0 == prst).map(|t| t.1.to_string()).unwrap_or_else(|| format!("ooxml-{prst}"))
}

pub(crate) fn preset_of(draw_type: &str) -> Option<String> {
    if let Some(p) = draw_type.strip_prefix("ooxml-") {
        return crate::geom::exists(p).then(|| p.to_string());
    }
    if let Some(t) = TYPES.iter().find(|t| t.1 == draw_type) {
        return Some(t.0.to_string());
    }
    Some(
        match draw_type {
            "circle" => "ellipse",
            "square" => "rect",
            "round-square" => "roundRect",
            "octagon-bevel" | "quad-bevel" => "bevel",
            "circle-pie" | "mso-spt100" => "pie",
            "flowchart-alternate" => "flowChartAlternateProcess",
            "star6" => "star6",
            "vertical-scroll" => "verticalScroll",
            "line-callout-1" | "line-callout-2" | "line-callout-3" => "borderCallout1",
            "left-right-arrow-callout" => "leftRightArrowCallout",
            "right-arrow-callout" => "rightArrowCallout",
            "left-arrow-callout" => "leftArrowCallout",
            "up-arrow-callout" => "upArrowCallout",
            "down-arrow-callout" => "downArrowCallout",
            "up-down-arrow-callout" => "upDownArrowCallout",
            "quad-arrow-callout" => "quadArrowCallout",
            "mso-spt89" => "leftUpArrow",
            "corner-right-arrow" => "bentArrow",
            "split-round-arrow" | "split-arrow" => "leftRightArrow",
            "concave-star6" => "star6",
            "signet" => "star16",
            "puzzle" => "rect",
            _ => return None,
        }
        .to_string(),
    )
}
