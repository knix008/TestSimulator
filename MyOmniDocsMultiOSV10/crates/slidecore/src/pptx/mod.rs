//! OOXML presentations (pptx, pptm, ppsx, potx).

pub(crate) mod anim;
mod am3d;
mod art;
mod chart;
mod diagram;
mod dml;
mod effects3;
mod modern;
pub(crate) mod ole;
mod read;
mod themefile;
mod trans;
mod write;

pub use themefile::{read_theme_file, write_theme};
pub use read::{read, DrawingReader};
pub(crate) use dml::effect_parts;
pub use write::{side_sites, write, write_drawing, write_with, Drawing};

/// Chart and diagram parts on their own (the word processor writes them into its documents too).
pub mod parts {
    pub use super::chart::{plain as plain_chart, read as read_chart, workbook as chart_workbook, write as write_chart};
    pub use super::diagram::{read_data as read_diagram, write as write_diagram, Parts as DiagramParts, NS_DGM, REL_DRAWING};
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
    Pptx,
    Potx,
    Ppsx,
    /// The same with macros.
    Potm,
    Ppsm,
}

pub(crate) const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
pub(crate) const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub(crate) const NS_P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
pub(crate) const NS_P14: &str = "http://schemas.microsoft.com/office/powerpoint/2010/main";
pub(crate) const NS_C: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub(crate) const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub(crate) const PKG_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

/// Our layouts ↔ OOXML slide layout types.
pub(crate) const LAYOUT_TYPES: [(&str, &str); 9] = [
    ("title", "title"),
    ("titleContent", "obj"),
    ("section", "secHead"),
    ("twoContent", "twoObj"),
    ("comparison", "twoTxTwoObj"),
    ("titleOnly", "titleOnly"),
    ("blank", "blank"),
    ("contentCaption", "objTx"),
    ("pictureCaption", "picTx"),
];

pub(crate) fn layout_from_type(t: &str) -> &'static str {
    match t {
        "title" => "title",
        "obj" | "tx" | "txAndObj" | "objAndTx" | "txAndChart" | "chartAndTx" | "tbl" | "chart" | "dgm" | "media" | "obj1" | "clipArtAndTx" | "txAndClipArt" | "objOnly" | "vertTx" | "txOverObj" | "objOverTx" | "txAndMedia" | "mediaAndTx" => "titleContent",
        "secHead" => "section",
        "twoObj" | "twoColTx" => "twoContent",
        "twoTxTwoObj" | "twoObjAndTx" | "twoObjOverTx" | "fourObj" | "objAndTwoObj" | "twoObjAndObj" => "comparison",
        "titleOnly" => "titleOnly",
        "blank" => "blank",
        "objTx" => "contentCaption",
        "picTx" => "pictureCaption",
        "vertTitleAndTx" | "vertTitleAndTxOverChart" => "titleContent",
        _ => "titleContent",
    }
}
