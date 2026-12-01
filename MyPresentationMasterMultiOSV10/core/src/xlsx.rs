//! Minimal SpreadsheetML workbook for chart data (the embedded workbook PowerPoint opens with
//! "Edit Data"), and a reader for the same kind of sheet (first worksheet, shared / inline
//! strings, numbers).

use crate::xml::{self, esc};
use crate::zip::{self, ZipWriter};

pub const CT_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

pub fn col_letter(i: usize) -> String {
    let mut n = i + 1;
    let mut s = String::new();
    while n > 0 {
        let r = (n - 1) % 26;
        s.insert(0, (b'A' + r as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

fn col_index(letters: &str) -> usize {
    let mut n = 0usize;
    for c in letters.bytes() {
        if c.is_ascii_alphabetic() {
            n = n * 26 + (c.to_ascii_uppercase() - b'A' + 1) as usize;
        }
    }
    n.saturating_sub(1)
}

#[derive(Clone, Debug, PartialEq)]
pub enum Cell {
    Empty,
    Text(String),
    Num(f64),
}

fn num_str(v: f64) -> String {
    if v == v.trunc() && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

/// A one-sheet workbook ("Sheet1") from a grid of cells (row major).
pub fn write(rows: &[Vec<Cell>]) -> Result<Vec<u8>, String> {
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
    let mut strings: Vec<String> = Vec::new();
    let mut sheet = String::new();
    let ncol = rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
    let nrow = rows.len().max(1);
    for (ri, row) in rows.iter().enumerate() {
        sheet.push_str(&format!("<row r=\"{}\">", ri + 1));
        for (ci, c) in row.iter().enumerate() {
            let r = format!("{}{}", col_letter(ci), ri + 1);
            match c {
                Cell::Empty => {}
                Cell::Num(v) => sheet.push_str(&format!("<c r=\"{r}\"><v>{}</v></c>", num_str(*v))),
                Cell::Text(t) => {
                    let i = strings.iter().position(|s| s == t).unwrap_or_else(|| {
                        strings.push(t.clone());
                        strings.len() - 1
                    });
                    sheet.push_str(&format!("<c r=\"{r}\" t=\"s\"><v>{i}</v></c>"));
                }
            }
        }
        sheet.push_str("</row>");
    }
    let dim = format!("A1:{}{}", col_letter(ncol - 1), nrow);
    let sheet_xml = format!("{head}<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><dimension ref=\"{dim}\"/><sheetViews><sheetView tabSelected=\"1\" workbookViewId=\"0\"/></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/><sheetData>{sheet}</sheetData><pageMargins left=\"0.7\" right=\"0.7\" top=\"0.75\" bottom=\"0.75\" header=\"0.3\" footer=\"0.3\"/></worksheet>");
    let mut sst = format!("{head}<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" count=\"{n}\" uniqueCount=\"{n}\">", n = strings.len());
    for s in &strings {
        sst.push_str(&format!("<si><t xml:space=\"preserve\">{}</t></si>", esc(s)));
    }
    sst.push_str("</sst>");
    let workbook = format!("{head}<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><bookViews><workbookView xWindow=\"0\" yWindow=\"0\" windowWidth=\"16000\" windowHeight=\"9000\"/></bookViews><sheets><sheet name=\"Sheet1\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
    let styles = format!("{head}<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font></fonts><fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills><borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>");
    let wb_rels = format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"sharedStrings.xml\"/></Relationships>");
    let root_rels = format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
    let ct = format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\"/></Types>");
    let mut z = ZipWriter::new();
    z.add("[Content_Types].xml", ct.as_bytes(), true)?;
    z.add("_rels/.rels", root_rels.as_bytes(), true)?;
    z.add("xl/workbook.xml", workbook.as_bytes(), true)?;
    z.add("xl/_rels/workbook.xml.rels", wb_rels.as_bytes(), true)?;
    z.add("xl/worksheets/sheet1.xml", sheet_xml.as_bytes(), true)?;
    z.add("xl/styles.xml", styles.as_bytes(), true)?;
    z.add("xl/sharedStrings.xml", sst.as_bytes(), true)?;
    z.finish()
}

/// First worksheet → grid of cells.
pub fn read(data: &[u8]) -> Result<Vec<Vec<Cell>>, String> {
    let z = zip::read(data)?;
    let mut strings: Vec<String> = Vec::new();
    if let Some(sst) = z.get("xl/sharedStrings.xml").and_then(|b| xml::parse(b).ok()) {
        for si in sst.elements() {
            let mut ts = Vec::new();
            si.find_all("x:t", &mut ts);
            strings.push(ts.iter().map(|t| t.text()).collect::<String>());
        }
    }
    // first sheet in workbook order
    let mut sheet_path = "xl/worksheets/sheet1.xml".to_string();
    if let (Some(wb), Some(rels)) = (z.get("xl/workbook.xml").and_then(|b| xml::parse(b).ok()), z.get("xl/_rels/workbook.xml.rels").and_then(|b| xml::parse(b).ok())) {
        if let Some(rid) = wb.find("x:sheet").and_then(|s| s.attr("r:id")) {
            if let Some(t) = rels.children_named("Relationship").find(|r| r.attr("Id") == Some(rid)).and_then(|r| r.attr("Target")) {
                sheet_path = if let Some(abs) = t.strip_prefix('/') { abs.to_string() } else { format!("xl/{t}") };
            }
        }
    }
    let sheet = z.get(&sheet_path).ok_or("workbook has no worksheet")?;
    let root = xml::parse(sheet)?;
    let mut grid: Vec<Vec<Cell>> = Vec::new();
    let Some(data) = root.find("x:sheetData") else { return Ok(grid) };
    for (ri, row) in data.children_named("x:row").enumerate() {
        let r = row.attr_f("r").map(|v| v as usize - 1).unwrap_or(ri).min(100_000);
        if grid.len() <= r {
            grid.resize(r + 1, Vec::new());
        }
        for (ci, c) in row.children_named("x:c").enumerate() {
            let col = c.attr("r").map(col_index).unwrap_or(ci).min(16_384);
            let v = c.child("x:v").map(|v| v.text());
            let cell = match (c.attr("t"), v) {
                (Some("s"), Some(v)) => Cell::Text(v.trim().parse::<usize>().ok().and_then(|i| strings.get(i).cloned()).unwrap_or_default()),
                (Some("inlineStr"), _) => {
                    let mut ts = Vec::new();
                    c.find_all("x:t", &mut ts);
                    Cell::Text(ts.iter().map(|t| t.text()).collect())
                }
                (Some("str"), Some(v)) | (Some("e"), Some(v)) => Cell::Text(v),
                (Some("b"), Some(v)) => Cell::Num(v.trim().parse().unwrap_or(0.0)),
                (_, Some(v)) => v.trim().parse::<f64>().map(Cell::Num).unwrap_or(Cell::Text(v)),
                _ => Cell::Empty,
            };
            let row = &mut grid[r];
            if row.len() <= col {
                row.resize(col + 1, Cell::Empty);
            }
            row[col] = cell;
        }
    }
    Ok(grid)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workbook_round_trip() {
        let rows = vec![
            vec![Cell::Empty, Cell::Text("Sales".into()), Cell::Text("Cost & <x>".into())],
            vec![Cell::Text("Q1".into()), Cell::Num(1.5), Cell::Num(2.0)],
            vec![Cell::Text("Q2".into()), Cell::Num(-3.0), Cell::Empty],
        ];
        let b = write(&rows).unwrap();
        let back = read(&b).unwrap();
        assert_eq!(back[0][1], Cell::Text("Sales".into()));
        assert_eq!(back[0][2], Cell::Text("Cost & <x>".into()));
        assert_eq!(back[1][1], Cell::Num(1.5));
        assert_eq!(back[2][1], Cell::Num(-3.0));
        assert_eq!(col_letter(26), "AA");
        assert_eq!(col_index("AA"), 26);
    }
}
