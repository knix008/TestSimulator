//! An embedded object's file in the HWP family: the picture it shows and, of a chart, its data.

use crate::model::Graphic;
use std::io::{Cursor, Read};

#[derive(Default)]
pub struct Look {
    /// Its preview: the bytes and a file name.
    pub picture: Option<(Vec<u8>, String)>,
    pub chart: Option<Graphic>,
}

/// The compound file in an object's bytes (some have their length before it).
pub fn compound(bytes: &[u8]) -> Option<&[u8]> {
    const MAGIC: [u8; 4] = [0xD0, 0xCF, 0x11, 0xE0];
    [0, 4].into_iter().find(|at| bytes.get(*at..at + 4) == Some(&MAGIC[..])).map(|at| &bytes[at..])
}

pub fn look(bytes: &[u8]) -> Look {
    let mut out = Look::default();
    let Some(data) = compound(bytes) else { return out };
    let Ok(mut file) = cfb::CompoundFile::open(Cursor::new(data)) else { return out };
    let names: Vec<std::path::PathBuf> = file.walk().filter(|e| e.is_stream()).map(|e| e.path().to_path_buf()).collect();
    let mut read = |name: &std::path::Path| {
        let mut v = Vec::new();
        file.open_stream(name).ok()?.read_to_end(&mut v).ok()?;
        Some(v)
    };
    for path in &names {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if name == "OOXMLChartContents" {
            let xml = read(path).map(|v| String::from_utf8_lossy(&v).trim_start_matches('\u{feff}').to_string()).unwrap_or_default();
            out.chart = crate::graphics::chart_from_xml(&xml);
        } else if name.starts_with("\u{2}OlePres") && out.picture.is_none() {
            out.picture = read(path).and_then(|v| presentation(&v));
        }
    }
    out
}

/// A presentation stream: its head, then a metafile or a bitmap.
fn presentation(v: &[u8]) -> Option<(Vec<u8>, String)> {
    let n = |at: usize| v.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let (mut at, format) = match n(0)? {
        0xFFFF_FFFF | 0xFFFF_FFFE => (8, n(4)?),
        0 => return None,
        // (A format with a name.)
        len => (4 + len as usize, 0),
    };
    // The device it was made for.
    at += (n(at)? as usize).max(4);
    // Aspect, index, flags, compression, width, height, length.
    let size = n(at + 24)? as usize;
    let data = v.get(at + 28..).map(|d| &d[..size.min(d.len())]).filter(|d| d.len() > 18)?;
    match format {
        3 => Some((data.to_vec(), "preview.wmf".into())),
        14 => Some((data.to_vec(), "preview.emf".into())),
        8 => Some((crate::picconv::bitmap_file(data)?, "preview.bmp".into())),
        _ => None,
    }
}
