//! CSV / TSV: one table (RFC 4180 quoting; the separator is guessed when not given).

use crate::model::*;

pub fn read(text: &str, separator: Option<char>) -> Document {
    let separator = separator.unwrap_or_else(|| guess_separator(text));
    let rows = parse(text, separator);
    let mut doc = Document::new();
    if rows.is_empty() {
        doc.blocks.push(Block::para("p", ""));
        return doc;
    }
    let columns = rows.iter().map(Vec::len).max().unwrap_or(1);
    if columns > 7 {
        // A wide table reads better across the page.
        let (w, h) = (doc.page.width, doc.page.height);
        doc.page.width = h.max(w);
        doc.page.height = h.min(w);
    }
    doc.blocks.push(Block::Table(table(&rows, columns, true)));
    doc
}

pub fn table(rows: &[Vec<String>], columns: usize, header: bool) -> Table {
    let mut table = Table { borders: "grid".into(), style: if header { "header".into() } else { String::new() }, header_rows: u32::from(header), ..Default::default() };
    for (index, values) in rows.iter().enumerate() {
        let mut row = Row::default();
        for column in 0..columns {
            let value = values.get(column).map(String::as_str).unwrap_or("");
            let mut p = Paragraph::text("p", value);
            if header && index == 0 {
                if let Some(Inline::Text(run)) = p.inlines.first_mut() {
                    run.marks.bold = true;
                }
            } else if is_number(value) {
                p.align = "right".into();
            }
            row.cells.push(Cell { blocks: vec![Block::Paragraph(p)], ..Default::default() });
        }
        table.rows.push(row);
    }
    table
}

pub fn is_number(value: &str) -> bool {
    let v = value.trim().trim_start_matches(['-', '+', '$', '₩', '€', '£']).trim_end_matches('%').replace(',', "");
    !v.is_empty() && v.parse::<f64>().is_ok()
}

pub fn guess_separator(text: &str) -> char {
    let sample: String = text.lines().take(10).collect::<Vec<_>>().join("\n");
    [',', '\t', ';', '|']
        .into_iter()
        .max_by_key(|c| {
            let counts: Vec<usize> = sample.lines().map(|l| l.matches(*c).count()).collect();
            let consistent = counts.windows(2).all(|w| w[0] == w[1]);
            counts.first().copied().unwrap_or(0) * if consistent { 2 } else { 1 }
        })
        .unwrap_or(',')
}

pub fn parse(text: &str, separator: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    let mut any = false;
    while let Some(c) = chars.next() {
        any = true;
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' && field.is_empty() {
            quoted = true;
        } else if c == separator {
            row.push(std::mem::take(&mut field));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
            any = false;
        } else {
            field.push(c);
        }
    }
    if any {
        row.push(field);
        rows.push(row);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_and_separators() {
        let rows = parse("a,\"b,c\",\"d \"\"e\"\"\"\n1,2,3\n", ',');
        assert_eq!(rows, vec![vec!["a", "b,c", "d \"e\""], vec!["1", "2", "3"]]);
        assert_eq!(guess_separator("a;b;c\n1;2;3"), ';');
        assert_eq!(guess_separator("a\tb\n1\t2"), '\t');
    }
}
