//! Plain text and tables of values.
use super::*;
use crate::edit::table::new_cell;

/// Text of unknown encoding: UTF-8, UTF-16, or the Korean code page.
pub fn decode(d: &[u8]) -> String {
    if d.starts_with(&[0xEF, 0xBB, 0xBF]) { return String::from_utf8_lossy(&d[3..]).into() }
    if d.starts_with(&[0xFF, 0xFE]) { return encoding_rs::UTF_16LE.decode(d).0.into() }
    if d.starts_with(&[0xFE, 0xFF]) { return encoding_rs::UTF_16BE.decode(d).0.into() }
    match std::str::from_utf8(d) { Ok(s) => s.into(), Err(_) => encoding_rs::EUC_KR.decode(d).0.into() }
}
pub fn read(s: &str) -> Document {
    let mut b = Build::new();
    for (i, page) in s.replace("\r\n", "\n").replace('\r', "\n").split('\u{C}').enumerate() {
        for (k, l) in page.trim_end_matches('\n').split('\n').enumerate() {
            b.open(0, &Value::Null);
            if i > 0 && k == 0 { b.para().brk = 4 }
            b.words(l, &Value::Null);
        }
    }
    b.done()
}
pub fn write(doc: &Document) -> String {
    let c = crate::count::count(doc);
    let mut o = String::new();
    fn list(l: &[Arc<Para>], c: &crate::text::Counted, o: &mut String) {
        for p in l {
            if let Some(h) = c.heads.get(&p.rev) { *o += &h.text; o.push(' ') }
            for (i, u) in p.text.iter().enumerate() {
                match u.c {
                    OBJ => { let n = p.ctrl_index(i); match &p.ctrls[n] {
                        Ctrl::AutoNum { .. } => *o += c.autos.get(&(p.rev, n)).map_or("", |s| s),
                        Ctrl::Note { paras, .. } => { let mut s = String::new(); list(paras, c, &mut s); *o += &format!(" [{}]", s.trim()) }
                        k => *o += &crate::edit::review::ctrl_text(k),
                    } }
                    HYPHEN => o.push('-'), NBSP | FWSP => o.push(' '), c => o.push(c),
                }
            }
            *o += "\r\n";
        }
    }
    for s in &doc.sections { list(&s.paras, &c, &mut o) }
    o
}
pub fn parse_csv(s: &str, sep: char) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut cell, mut quoted) = (vec![], vec![], String::new(), false);
    let mut it = s.trim_end_matches(['\r', '\n']).chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted => if it.peek() == Some(&'"') { it.next(); cell.push('"') } else { quoted = false },
            '"' if cell.is_empty() => quoted = true,
            '\r' if !quoted => {}
            '\n' if !quoted => { row.push(std::mem::take(&mut cell)); rows.push(std::mem::take(&mut row)) }
            c if c == sep && !quoted => row.push(std::mem::take(&mut cell)),
            c => cell.push(c),
        }
    }
    row.push(cell);
    rows.push(row);
    rows
}
pub fn read_csv(s: &str, sep: char) -> Document {
    let rows = parse_csv(s, sep);
    let mut b = Build::new();
    let w = b.width;
    let line = json!({ "all": { "kind": "solid", "width": 0.12, "color": "#808080" } });
    let plain = b.border(&line);
    let mut h = line.clone();
    h["fill"] = json!({ "color": "#e8eef7" });
    let head = b.border(&h);
    let bold = b.cs(0, &json!({ "bold": true }));
    let (right, mid) = (b.ps(0, &json!({ "align": "right" })), b.ps(0, &json!({ "align": "center" })));
    let mut cells = vec![];
    for (r, row) in rows.iter().take(1000).enumerate() {
        for (c, v) in row.iter().take(63).enumerate() {
            let num = crate::edit::table::number_in(v).is_some();
            let mut q = new_cell(r as u16, c as u16, 0, 0, if r == 0 { head } else { plain }, 0, 0);
            let (ps, cs) = if r == 0 { (mid, bold) } else { (if num { right } else { 0 }, 0) };
            q.paras = v.split('\n').map(|l| Arc::new(Para::with(l, ps, cs))).collect();
            if r == 0 { q.set_title(1) }
            cells.push(q);
        }
    }
    b.table(cells, vec![], w);
    b.done()
}
pub fn write_csv(doc: &Document) -> Result<String, String> {
    let mut o = String::from("\u{FEFF}");
    let mut n = 0;
    doc.walk(&mut |p| for c in &p.ctrls {
        if let Ctrl::Table(t) = c {
            if n > 0 { o += "\r\n" }
            n += 1;
            for r in 0..t.rows {
                let v: Vec<String> = (0..t.cols).map(|k| t.at(r, k).filter(|n| t.cells[*n].row == r && t.cells[*n].col == k).map_or(String::new(), |n| {
                    let s = t.cells[n].paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n");
                    if s.contains([',', '"', '\n']) { format!("\"{}\"", s.replace('"', "\"\"")) } else { s }
                })).collect();
                o += &(v.join(",") + "\r\n");
            }
        }
    });
    if n == 0 { return Err("the document has no table".into()) }
    Ok(o)
}
