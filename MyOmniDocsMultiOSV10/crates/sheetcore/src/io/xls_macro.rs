//! What a 97-2003 workbook says about its macro project: the modules behind its sheets (CODENAME) and
//! the flag that there is a project (OBPROJ). The project itself is a storage of the compound file that
//! the macro host puts in.

use super::xls_extras;
use super::xls_lite::{cfb_stream, records, u16_at, u32_at, unicode_string};
use std::io::Write;

const CODE_NAME: u16 = 0x01BA;
const OB_PROJ: u16 = 0x00D3;

/// The last CODENAME of a substream's records.
pub(crate) fn code_name(recs: &[(usize, u16, &[u8])]) -> Option<String> {
    recs.iter().rev().find(|r| r.1 == CODE_NAME).map(|r| unicode_string(r.2, 0, true)).filter(|n| !n.is_empty())
}

/// The file with the flag that says it holds a macro project.
pub fn with_project_flag(file: &[u8]) -> Result<Vec<u8>, String> {
    let book = cfb_stream(file, &["Workbook"])?;
    let recs = records(&book);
    let end = recs.iter().position(|r| r.1 == 0x000A).unwrap_or(recs.len());
    if recs[..end].iter().any(|r| r.1 == OB_PROJ) {
        return Ok(file.to_vec());
    }
    // Behind RRTABID; the places the globals name lie four bytes further on then.
    let after = recs[..end].iter().find(|r| r.1 == 0x013D).ok_or("the workbook stream has no place for macros")?;
    let at = after.0 + 4 + after.2.len();
    let mut out = book.clone();
    let mut shift = |pos: usize| {
        let v = u32_at(&book, pos);
        if v as usize >= at {
            out[pos..pos + 4].copy_from_slice(&(v + 4).to_le_bytes());
        }
    };
    for (pos, kind, d) in &recs[..end] {
        match kind {
            0x0085 if d.len() >= 4 => shift(pos + 4),
            0x00FF => (0..(d.len().max(2) - 2) / 8).for_each(|i| shift(pos + 4 + 2 + i * 8)),
            _ => {}
        }
    }
    for (pos, kind, d) in &recs[end..] {
        // INDEX: the column widths and the rows' blocks.
        if *kind == 0x020B && d.len() >= 16 {
            (3..d.len() / 4).for_each(|i| shift(pos + 4 + i * 4));
        }
    }
    out.splice(at..at, [OB_PROJ.to_le_bytes()[0], OB_PROJ.to_le_bytes()[1], 0, 0]);
    let err = |e: std::io::Error| format!("compound file: {e}");
    let mut f = cfb::CompoundFile::open(std::io::Cursor::new(file.to_vec())).map_err(err)?;
    f.create_stream("/Workbook").and_then(|mut s| s.write_all(&out)).map_err(err)?;
    f.flush().map_err(err)?;
    let mut file = f.into_inner().into_inner();
    if let Some(own) = xls_extras::resealed(&file) {
        let mut f = cfb::CompoundFile::open(std::io::Cursor::new(file)).map_err(err)?;
        f.create_stream(format!("/{}", xls_extras::STREAM)).and_then(|mut s| s.write_all(&own)).map_err(err)?;
        f.flush().map_err(err)?;
        file = f.into_inner().into_inner();
    }
    debug_assert_eq!(u16_at(&out, at), OB_PROJ);
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Workbook;
    use std::sync::Arc;

    #[test]
    fn a_flag_moves_the_sheets() {
        let mut wb = Workbook::new("en");
        let ops: Vec<serde_json::Value> = (0..300).map(|r| serde_json::json!({ "op": "set", "sheet": 0, "r": r, "c": 0, "input": format!("text {r}") })).collect();
        crate::ops::apply(&mut wb, &ops).unwrap();
        Arc::make_mut(&mut wb.doc.sheets[0]).misc.code_name = Some("Sheet1".into());
        crate::misc::book_mut(&mut wb.doc).code_name = Some("현재_통합_문서".into());
        // Something only the extra stream can say.
        crate::ops::apply(&mut wb, &[serde_json::json!({ "op": "set", "sheet": 0, "r": 80000, "c": 0, "input": "far" })]).unwrap();
        let plain = super::super::xls_write::write(&wb).unwrap();
        let flagged = with_project_flag(&plain).unwrap();
        assert_ne!(plain, flagged);
        assert_eq!(with_project_flag(&flagged).unwrap(), flagged);
        let back = super::super::xls_read::read(&flagged).unwrap();
        let s = &back.doc.sheets[0];
        assert_eq!(s.misc.code_name.as_deref(), Some("Sheet1"));
        assert_eq!(crate::misc::book(&back.doc).and_then(|b| b.code_name.as_deref()), Some("현재_통합_문서"));
        assert_eq!((s.get(299, 0).map(|c| c.input.as_str()), s.get(80000, 0).map(|c| c.input.as_str())), (Some("text 299"), Some("far")));
    }
}
