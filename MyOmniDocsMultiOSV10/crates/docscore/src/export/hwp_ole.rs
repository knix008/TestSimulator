//! Embedded objects of the HWP family: the compound file of a chart made or changed here.

use crate::model::Graphic;
use std::io::{Cursor, Read, Write};

/// An object's file: as it was, with a changed chart's data put in, or a new one around a chart.
pub fn object_file(kept: Option<&[u8]>, graphic: Option<&Graphic>, xml: &str) -> Option<Vec<u8>> {
    let chart = graphic.filter(|g| g.kind == "chart" && !xml.is_empty());
    let Some(old) = kept.and_then(crate::import::hwp_ole::compound) else {
        return chart.and_then(|_| made(xml).ok());
    };
    let Some(chart) = chart else { return Some(old.to_vec()) };
    // (The same chart: the file stays as it is.)
    if crate::import::hwp_ole::look(old).chart.as_ref() == Some(chart) {
        return Some(old.to_vec());
    }
    changed(old, xml).or_else(|| made(xml).ok())
}

fn made(xml: &str) -> std::io::Result<Vec<u8>> {
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new()))?;
    file.create_stream("/OOXMLChartContents")?.write_all(xml.as_bytes())?;
    file.flush()?;
    Ok(file.into_inner().into_inner())
}

/// The same file with other chart data, and without the picture of the old chart.
fn changed(old: &[u8], xml: &str) -> Option<Vec<u8>> {
    let mut from = cfb::CompoundFile::open(Cursor::new(old)).ok()?;
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).ok()?;
    file.set_storage_clsid("/", *from.root_entry().clsid()).ok()?;
    let entries: Vec<(std::path::PathBuf, bool)> = from.walk().filter(|e| !e.is_root()).map(|e| (e.path().to_path_buf(), e.is_stream())).collect();
    for (path, stream) in entries {
        let name = path.file_name()?.to_string_lossy().into_owned();
        if !stream {
            file.create_storage(&path).ok()?;
        } else if name != "OOXMLChartContents" && !name.starts_with("\u{2}OlePres") {
            let mut data = Vec::new();
            from.open_stream(&path).ok()?.read_to_end(&mut data).ok()?;
            file.create_stream(&path).ok()?.write_all(&data).ok()?;
        }
    }
    file.create_stream("/OOXMLChartContents").ok()?.write_all(xml.as_bytes()).ok()?;
    file.flush().ok()?;
    Some(file.into_inner().into_inner())
}
