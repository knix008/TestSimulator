//! Embedded objects of legacy presentations: files with the storage other programs expect, and
//! charts as embedded chart objects. A chart object is a workbook with the chart on a sheet of its
//! own; the spreadsheet core writes and reads those (omnicore installs it here as `Hooks`).

use crate::model::*;
use crate::pptx::ole;
use crate::util;
use std::io::{Cursor, Read, Write};
use std::sync::OnceLock;

/// A chart's workbook (.xls, the chart in front), and the chart of such a workbook.
#[derive(Clone, Copy)]
pub struct Hooks {
    pub chart_file: fn(&Chart, &Theme) -> Option<Vec<u8>>,
    pub read_chart: fn(&[u8]) -> Option<Chart>,
}

static HOOKS: OnceLock<Hooks> = OnceLock::new();

/// Installs the chart object writer and reader (once; later calls are ignored).
pub fn install(hooks: Hooks) {
    let _ = HOOKS.set(hooks);
}

/// An object as it goes into the file: its kind's name and its storage.
pub struct Stored {
    pub prog: &'static str,
    /// What a menu calls it.
    pub title: &'static str,
    pub data: Vec<u8>,
}

/// The kinds of office files: extension, kind's name, its class, the title.
const KINDS: [(&str, &str, &str, &str); 6] = [
    ("xls", "Excel.Sheet.8", "00020820-0000-0000-c000-000000000046", "Worksheet"),
    ("doc", "Word.Document.8", "00020906-0000-0000-c000-000000000046", "Document"),
    ("ppt", "PowerPoint.Show.8", "64818d10-4f9b-11cf-86ea-00aa00b929e8", "Presentation"),
    ("xlsx", "Excel.Sheet.12", "00020830-0000-0000-c000-000000000046", "Worksheet"),
    ("docx", "Word.Document.12", "f4754c9b-64f5-4b40-8af4-679732ac0607", "Document"),
    ("pptx", "PowerPoint.Show.12", "cf4f55f4-8f87-4d47-80bb-5808164bb3f8", "Presentation"),
];
const CHART_CLASS: &str = "00020821-0000-0000-c000-000000000046";

/// Names the class of an object's storage: programs start by it.
fn with_class(data: &[u8], class: &str) -> Option<Vec<u8>> {
    let mut c = cfb::CompoundFile::open(Cursor::new(data.to_vec())).ok()?;
    c.set_storage_clsid("/", cfb_class(class)?).ok()?;
    c.flush().ok()?;
    Some(c.into_inner().into_inner())
}

fn cfb_class(class: &str) -> Option<uuid::Uuid> {
    uuid::Uuid::parse_str(class).ok()
}

/// A chart as an embedded chart object.
pub fn chart_object(chart: &Chart, theme: &Theme) -> Option<Stored> {
    let book = (HOOKS.get()?.chart_file)(chart, theme)?;
    Some(Stored { prog: "Excel.Chart.8", title: "Chart", data: with_class(&book, CHART_CLASS)? })
}

/// A file as an embedded object.
pub fn file_object(name: &str, data: &[u8]) -> Option<Stored> {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if let Some((_, prog, class, title)) = KINDS.iter().find(|k| k.0 == ext) {
        let packed = if ext.len() == 3 {
            with_class(data, class)
        } else {
            let mut c = cfb::CompoundFile::create(Cursor::new(Vec::new())).ok()?;
            c.create_stream("/Package").ok()?.write_all(data).ok()?;
            c.set_storage_clsid("/", cfb_class(class)?).ok()?;
            c.flush().ok()?;
            Some(c.into_inner().into_inner())
        };
        if let Some(data) = packed {
            return Some(Stored { prog, title, data });
        }
    }
    let name = if name.is_empty() { "file" } else { name };
    Some(Stored { prog: "Package", title: "Package", data: ole::wrap(name, data).ok()? })
}

/// Makes a picture frame the object it stands for: a chart, or a file. An object of a kind this
/// program cannot open stays a picture.
pub fn put(el: &mut El, prog: &str, data: &[u8]) {
    if prog.contains("Chart") {
        if let Some(chart) = HOOKS.get().and_then(|h| (h.read_chart)(data)) {
            el.kind = "chart".into();
            el.chart = Some(chart);
            (el.src, el.crop, el.line) = (None, None, None);
            return;
        }
    }
    let Some((file, bytes)) = file_of(prog, data) else { return };
    el.kind = "object".into();
    let poster = el.src.take();
    el.src = Some(format!("data:application/octet-stream;base64,{}", util::b64_encode(&bytes)));
    el.file = file;
    el.media = Some(MediaInfo { kind: "object".into(), poster, ..Default::default() });
}

fn file_of(prog: &str, data: &[u8]) -> Option<(String, Vec<u8>)> {
    if let Some(f) = ole::unwrap(data) {
        return Some(f);
    }
    let mut c = cfb::CompoundFile::open(Cursor::new(data)).ok()?;
    let names: Vec<String> = c.read_root_storage().filter(|e| e.is_stream()).map(|e| e.name().to_string()).collect();
    if names.iter().any(|n| n == "Package") {
        let mut b = Vec::new();
        c.open_stream("/Package").ok()?.read_to_end(&mut b).ok()?;
        let ext = match prog.split('.').next().unwrap_or("") {
            "Word" => "docx",
            "PowerPoint" => "pptx",
            _ => "xlsx",
        };
        return Some((format!("object.{ext}"), b));
    }
    let ext = if names.iter().any(|n| n == "WordDocument") {
        "doc"
    } else if names.iter().any(|n| n == "PowerPoint Document") {
        "ppt"
    } else if names.iter().any(|n| n == "Workbook" || n == "Book") && !prog.starts_with("MSGraph") {
        "xls"
    } else {
        return None;
    };
    Some((format!("object.{ext}"), data.to_vec()))
}
