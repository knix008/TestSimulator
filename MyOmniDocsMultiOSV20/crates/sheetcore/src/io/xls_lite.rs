//! A small BIFF8 (.xls) reader with no platform dependencies, used where the full
//! reader cannot be linked (WebAssembly). Reads cell values (formula results as values),
//! number formats, merges, column widths, row heights and hidden rows/columns.

use super::{input_for_value, Loaded};
use crate::addr::Rect;
use crate::model::{Cell, Doc, Props, Sheet, Style, Styles};
use crate::value::{ErrKind, Value};
use std::collections::HashMap;
use std::sync::Arc;

const END: u32 = 0xFFFF_FFFA;

pub(crate) fn u16_at(b: &[u8], i: usize) -> u16 {
    b.get(i..i + 2).map(|x| u16::from_le_bytes([x[0], x[1]])).unwrap_or(0)
}
pub(crate) fn u32_at(b: &[u8], i: usize) -> u32 {
    b.get(i..i + 4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]])).unwrap_or(0)
}
pub(crate) fn f64_at(b: &[u8], i: usize) -> f64 {
    b.get(i..i + 8).map(|x| f64::from_le_bytes(x.try_into().unwrap_or([0; 8]))).unwrap_or(0.0)
}
fn u32s(b: &[u8]) -> Vec<u32> {
    b.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

/// Follows a sector chain in an allocation table.
fn chain(start: u32, table: &[u32]) -> Vec<u32> {
    let mut out = Vec::new();
    let mut s = start;
    while s < END && (s as usize) < table.len() && out.len() <= table.len() {
        out.push(s);
        s = table[s as usize];
    }
    out
}

/// Reads one stream out of a compound file.
pub(crate) fn cfb_stream(data: &[u8], names: &[&str]) -> Result<Vec<u8>, String> {
    if data.len() < 512 || data[..8] != [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
        return Err("not a compound file".into());
    }
    let shift = u16_at(data, 0x1E) as u32;
    if !(7..=16).contains(&shift) {
        return Err("bad sector size".into());
    }
    let ssz = 1usize << shift;
    let sector = |n: u32| -> &[u8] {
        let off = (n as usize + 1) * ssz;
        data.get(off..(off + ssz).min(data.len())).unwrap_or(&[])
    };
    // FAT sector list: 109 in the header, the rest in DIFAT sectors.
    let mut fat_secs: Vec<u32> = (0..109).map(|i| u32_at(data, 0x4C + i * 4)).filter(|&s| s < END).collect();
    let mut difat = u32_at(data, 0x44);
    let mut guard = 0;
    while difat < END && guard < 10_000 {
        let s = sector(difat);
        let per = ssz / 4 - 1;
        fat_secs.extend((0..per).map(|i| u32_at(s, i * 4)).filter(|&x| x < END));
        difat = u32_at(s, per * 4);
        guard += 1;
    }
    let fat: Vec<u32> = fat_secs.iter().flat_map(|&s| u32s(sector(s))).collect();
    let read_chain = |start: u32| -> Vec<u8> { chain(start, &fat).into_iter().flat_map(|s| sector(s).to_vec()).collect() };
    let dir = read_chain(u32_at(data, 0x30));
    let entries: Vec<&[u8]> = dir.chunks_exact(128).collect();
    let root = entries.first().ok_or("no directory")?;
    let cutoff = u32_at(data, 0x38) as usize;
    // The root's own streams first: an embedded workbook has some of the same names.
    let mut own: Vec<u32> = Vec::new();
    let mut todo = vec![u32_at(root, 0x4C)];
    while let Some(i) = todo.pop() {
        if let Some(e) = entries.get(i as usize).filter(|_| !own.contains(&i)) {
            own.push(i);
            todo.extend([u32_at(e, 0x44), u32_at(e, 0x48)]);
        }
    }
    let rest = (0..entries.len() as u32).filter(|i| !own.contains(i)).collect::<Vec<_>>();
    own.sort_unstable();
    for e in own.iter().chain(&rest).filter_map(|i| entries.get(*i as usize)) {
        let len = (u16_at(e, 0x40) as usize).min(64);
        if len < 2 || e[0x42] != 2 {
            continue;
        }
        let units: Vec<u16> = (0..len / 2 - 1).map(|i| u16_at(e, i * 2)).collect();
        let name = String::from_utf16_lossy(&units);
        if !names.iter().any(|n| n.eq_ignore_ascii_case(&name)) {
            continue;
        }
        let (start, size) = (u32_at(e, 0x74), u32_at(e, 0x78) as usize);
        let mut out: Vec<u8> = if size < cutoff {
            let mini = read_chain(u32_at(root, 0x74));
            let minifat = u32s(&read_chain(u32_at(data, 0x3C)));
            let msz = 1usize << u16_at(data, 0x20);
            chain(start, &minifat).into_iter().flat_map(|s| mini.get(s as usize * msz..(s as usize + 1) * msz).unwrap_or(&[]).to_vec()).collect()
        } else {
            read_chain(start)
        };
        out.truncate(size);
        return Ok(out);
    }
    Err("no workbook stream".into())
}

/// Record data split at CONTINUE boundaries, read as one string source.
pub(crate) struct Segs<'a> {
    pub(crate) segs: Vec<&'a [u8]>,
    pub(crate) seg: usize,
    pub(crate) pos: usize,
}

impl Segs<'_> {
    fn left(&self) -> usize {
        self.segs.get(self.seg).map(|s| s.len() - self.pos).unwrap_or(0)
    }
    fn next_seg(&mut self) -> bool {
        if self.seg + 1 < self.segs.len() {
            self.seg += 1;
            self.pos = 0;
            true
        } else {
            false
        }
    }
    pub(crate) fn at_end(&self) -> bool {
        self.left() == 0 && self.seg + 1 >= self.segs.len()
    }
    pub(crate) fn bytes(&mut self, mut n: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(n);
        while n > 0 {
            if self.left() == 0 && !self.next_seg() {
                break;
            }
            let take = n.min(self.left());
            out.extend_from_slice(&self.segs[self.seg][self.pos..self.pos + take]);
            self.pos += take;
            n -= take;
        }
        out
    }
    fn u16(&mut self) -> u16 {
        u16_at(&self.bytes(2), 0)
    }
    /// An XLUnicodeRichExtendedString; character data that runs into the next segment
    /// starts there with a fresh flags byte.
    pub(crate) fn string(&mut self) -> String {
        self.rich_string().0
    }

    /// A string and its format runs: (from this character, font index).
    pub(crate) fn rich_string(&mut self) -> (String, Vec<(u16, u16)>) {
        let cch = self.u16() as usize;
        let flags = self.bytes(1).first().copied().unwrap_or(0);
        let runs = if flags & 8 != 0 { self.u16() as usize } else { 0 };
        let ext = if flags & 4 != 0 { u32_at(&self.bytes(4), 0) as usize } else { 0 };
        let mut wide = flags & 1 != 0;
        let mut units: Vec<u16> = Vec::with_capacity(cch);
        while units.len() < cch {
            if self.left() == 0 {
                if !self.next_seg() {
                    break;
                }
                wide = self.bytes(1).first().copied().unwrap_or(0) & 1 != 0;
            }
            if wide {
                let n = ((cch - units.len()) * 2).min(self.left()) / 2;
                if n == 0 {
                    break;
                }
                let b = self.bytes(n * 2);
                units.extend(b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])));
            } else {
                let n = (cch - units.len()).min(self.left());
                units.extend(self.bytes(n).into_iter().map(u16::from));
            }
        }
        let all = self.bytes(runs * 4 + ext);
        let runs = all.chunks_exact(4).take(runs).map(|c| (u16_at(c, 0), u16_at(c, 2))).collect();
        (String::from_utf16_lossy(&units), runs)
    }
}

/// An XLUnicodeString inside one record (`long`: 16-bit length).
pub(crate) fn unicode_string(b: &[u8], at: usize, long: bool) -> String {
    let (cch, mut i) = if long { (u16_at(b, at) as usize, at + 2) } else { (b.get(at).copied().unwrap_or(0) as usize, at + 1) };
    let flags = b.get(i).copied().unwrap_or(0);
    i += 1;
    if flags & 1 != 0 {
        let units: Vec<u16> = (0..cch).map(|k| u16_at(b, i + k * 2)).collect();
        String::from_utf16_lossy(&units)
    } else {
        b.get(i..(i + cch).min(b.len())).unwrap_or(&[]).iter().map(|&x| x as char).collect()
    }
}

pub(crate) fn rk(v: u32) -> f64 {
    let n = if v & 2 != 0 { ((v as i32) >> 2) as f64 } else { f64::from_bits(((v & 0xFFFF_FFFC) as u64) << 32) };
    if v & 1 != 0 {
        n / 100.0
    } else {
        n
    }
}

pub(crate) fn err_of(code: u8) -> ErrKind {
    match code {
        0x00 => ErrKind::Null,
        0x07 => ErrKind::Div0,
        0x17 => ErrKind::Ref,
        0x1D => ErrKind::Name,
        0x24 => ErrKind::Num,
        0x2A => ErrKind::NA,
        _ => ErrKind::Value,
    }
}

pub(crate) fn records(stream: &[u8]) -> Vec<(usize, u16, &[u8])> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 4 <= stream.len() {
        let (t, n) = (u16_at(stream, i), u16_at(stream, i + 2) as usize);
        let end = (i + 4 + n).min(stream.len());
        out.push((i, t, &stream[i + 4..end]));
        i = end;
    }
    out
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let stream = cfb_stream(bytes, &["Workbook", "Book"]).map_err(|e| format!("not a readable xls file: {e}"))?;
    let recs = records(&stream);
    if recs.first().map(|r| r.1) != Some(0x0809) {
        return Err("not a readable xls file: no BIFF8 header".into());
    }
    let mut formats: HashMap<u16, String> = HashMap::new();
    let mut xf_fmt: Vec<u16> = Vec::new();
    let mut sst: Vec<String> = Vec::new();
    let mut sheets_meta: Vec<(usize, bool, String)> = Vec::new();
    let mut date1904 = false;
    // Globals run up to the first EOF.
    let mut k = 1;
    while k < recs.len() {
        let (_, t, d) = recs[k];
        match t {
            0x000A => break,
            0x0022 => date1904 = u16_at(d, 0) == 1,
            0x041E => {
                formats.insert(u16_at(d, 0), unicode_string(d, 2, true));
            }
            0x00E0 => xf_fmt.push(u16_at(d, 2)),
            0x0085 => {
                if d.get(5).copied() == Some(0) {
                    sheets_meta.push((u32_at(d, 0) as usize, d.get(4).copied().unwrap_or(0) & 3 != 0, unicode_string(d, 6, false)));
                }
            }
            0x00FC => {
                let mut segs = vec![d];
                let mut j = k + 1;
                while j < recs.len() && recs[j].1 == 0x003C {
                    segs.push(recs[j].2);
                    j += 1;
                }
                let count = u32_at(d, 4) as usize;
                let mut s = Segs { segs, seg: 0, pos: 8.min(d.len()) };
                for _ in 0..count {
                    if s.at_end() {
                        break;
                    }
                    sst.push(s.string());
                }
                k = j - 1;
            }
            _ => {}
        }
        k += 1;
    }
    let mut styles = Styles::default();
    let mut xf_style: HashMap<u16, u32> = HashMap::new();
    let mut style_of = |styles: &mut Styles, ixfe: u16| -> u32 {
        *xf_style.entry(ixfe).or_insert_with(|| {
            let id = xf_fmt.get(ixfe as usize).copied().unwrap_or(0);
            let code = formats.get(&id).cloned().or_else(|| crate::io::xlsx::builtin_format(id as u32).map(str::to_string));
            match code {
                Some(c) if c != "General" => styles.add(Style { num_fmt: Some(c), ..Default::default() }),
                _ => 0,
            }
        })
    };
    let shift = if date1904 { 1462.0 } else { 0.0 };
    let mut sheets = Vec::new();
    for (pos, hidden, name) in sheets_meta {
        let mut sheet = Sheet::new(&name);
        sheet.hidden = hidden;
        let Ok(start) = recs.binary_search_by_key(&pos, |r| r.0) else {
            sheets.push(Arc::new(sheet));
            continue;
        };
        let mut put = |sheet: &mut Sheet, styles: &mut Styles, r: u16, c: u16, ixfe: u16, v: Value| {
            let style = style_of(styles, ixfe);
            let v = match v {
                Value::Num(n) if shift != 0.0 && crate::numfmt::is_date_format(styles.num_fmt(style)) => Value::Num(n + shift),
                v => v,
            };
            let input = input_for_value(&v, styles.num_fmt(style));
            sheet.cells.insert((r as u32, c as u32), Cell { input, value: v, style, ..Default::default() });
        };
        let mut pending: Option<(u16, u16, u16)> = None;
        // A chart in the sheet has its own BOF … EOF, with numbers that are not cells.
        let mut inside = 0;
        for &(_, t, d) in &recs[start + 1..] {
            let (r, c, x) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4));
            match t {
                0x0809 => inside += 1,
                0x000A if inside > 0 => inside -= 1,
                0x000A => break,
                _ if inside > 0 => {}
                0x0203 => put(&mut sheet, &mut styles, r, c, x, Value::Num(f64_at(d, 6))),
                0x027E => put(&mut sheet, &mut styles, r, c, x, Value::Num(rk(u32_at(d, 6)))),
                0x00BD => {
                    let n = d.len().saturating_sub(6) / 6;
                    for i in 0..n {
                        let at = 4 + i * 6;
                        put(&mut sheet, &mut styles, r, c + i as u16, u16_at(d, at), Value::Num(rk(u32_at(d, at + 2))));
                    }
                }
                0x00FD => {
                    let s = sst.get(u32_at(d, 6) as usize).cloned().unwrap_or_default();
                    put(&mut sheet, &mut styles, r, c, x, Value::Str(s));
                }
                0x0204 => put(&mut sheet, &mut styles, r, c, x, Value::Str(unicode_string(d, 6, true))),
                0x0205 => {
                    let v = if d.get(7).copied() == Some(1) { Value::Err(err_of(d[6])) } else { Value::Bool(d.get(6).copied() == Some(1)) };
                    put(&mut sheet, &mut styles, r, c, x, v);
                }
                0x0006 => {
                    if u16_at(d, 12) == 0xFFFF {
                        match d.get(6).copied() {
                            Some(0) => pending = Some((r, c, x)),
                            Some(1) => put(&mut sheet, &mut styles, r, c, x, Value::Bool(d.get(8).copied() == Some(1))),
                            Some(2) => put(&mut sheet, &mut styles, r, c, x, Value::Err(err_of(d.get(8).copied().unwrap_or(0)))),
                            _ => {}
                        }
                    } else {
                        put(&mut sheet, &mut styles, r, c, x, Value::Num(f64_at(d, 6)));
                    }
                }
                0x0207 => {
                    if let Some((r, c, x)) = pending.take() {
                        put(&mut sheet, &mut styles, r, c, x, Value::Str(unicode_string(d, 0, true)));
                    }
                }
                0x00E5 => {
                    for i in 0..u16_at(d, 0) as usize {
                        let at = 2 + i * 8;
                        sheet.merges.push(Rect::new(u16_at(d, at) as u32, u16_at(d, at + 4) as u32, u16_at(d, at + 2) as u32, u16_at(d, at + 6) as u32));
                    }
                }
                0x007D => {
                    let (first, last, width, flags) = (u16_at(d, 0), u16_at(d, 2).min(255), u16_at(d, 4), u16_at(d, 8));
                    for col in first..=last {
                        if flags & 1 != 0 {
                            sheet.hidden_cols.insert(col as u32);
                        }
                        sheet.col_widths.insert(col as u32, (width as f64 / 256.0 * 7.0 + 5.0).round());
                    }
                }
                0x0208 => {
                    let flags = u16_at(d, 12);
                    if flags & 0x20 != 0 {
                        sheet.hidden_rows.insert(r as u32);
                    }
                    if flags & 0x40 != 0 {
                        sheet.row_heights.insert(r as u32, ((u16_at(d, 6) & 0x7FFF) as f64 / 15.0).round());
                    }
                }
                _ => {}
            }
        }
        sheets.push(Arc::new(sheet));
    }
    if sheets.is_empty() {
        sheets.push(Arc::new(Sheet::new("Sheet1")));
    }
    Ok(Loaded { doc: Doc { sheets, names: vec![], props: Props::default(), active: 0, protection: None }, styles })
}

#[cfg(test)]
mod tests {
    #[test]
    fn garbage_is_an_error() {
        assert!(super::read(b"not a workbook").is_err());
        assert!(super::read(&[0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]).is_err());
    }

    /// The small reader agrees with the full reader on cell values.
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn matches_full_reader() {
        for f in ["tests/fixtures/book.xls", "tests/fixtures/sample.xls"] {
            let Ok(bytes) = std::fs::read(f) else { continue };
            let a = super::read(&bytes).unwrap();
            let b = super::super::xls::read(&bytes).unwrap();
            assert_eq!(a.doc.sheets.len(), b.doc.sheets.len(), "{f}");
            for (sa, sb) in a.doc.sheets.iter().zip(&b.doc.sheets) {
                assert_eq!(sa.name, sb.name);
                assert!(!sb.cells.is_empty() || sa.cells.is_empty());
                for (k, cb) in &sb.cells {
                    if cb.value == crate::value::Value::Str(String::new()) && cb.formula.is_some() {
                        continue; // a formula without a stored result
                    }
                    let Some(ca) = sa.cells.get(k) else { panic!("{f} {} missing {k:?}: {:?}", sa.name, cb) };
                    match (&ca.value, &cb.value) {
                        (crate::value::Value::Num(x), crate::value::Value::Num(y)) => assert!((x - y).abs() < 1e-9, "{f} {k:?}"),
                        (x, y) => assert_eq!(x, y, "{f} {k:?}"),
                    }
                }
                assert_eq!(sa.merges.len(), sb.merges.len());
            }
        }
    }
}
