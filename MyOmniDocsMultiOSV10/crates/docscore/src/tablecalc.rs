//! The formulas in a table's cells (`calc:<what it shows>|<number format>|<formula>`, see
//! export::calc_parts) in the files' own words: `table:formula` of OpenDocument, whose references stand
//! in angle brackets and whose ranges are cells' names (no "above"), and the formula field of the two
//! Korean formats, which is written as =SUM(ABOVE) but has number formats of its own.

use crate::export::calc_parts;
use crate::model::{Block, Cell, Inline};
use crate::util::{attr, Node};

/// The functions both write, as each names them.
const NAMES: [(&str, &str); 6] = [("SUM", "sum"), ("AVERAGE", "mean"), ("MIN", "min"), ("MAX", "max"), ("PRODUCT", "product"), ("COUNT", "count")];

fn column(index: usize) -> String {
    let (mut n, mut out) = (index + 1, String::new());
    while n > 0 {
        out.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    out
}

/// The formula a cell holds and nothing else.
fn only_formula(cell: &Cell) -> Option<(&str, &str)> {
    let [Block::Paragraph(p)] = &cell.blocks[..] else { return None };
    let mut found = None;
    for i in &p.inlines {
        match i {
            Inline::Field { field } if found.is_none() => found = Some(calc_parts(field)?),
            Inline::Text(run) if run.text.trim().is_empty() => {}
            _ => return None,
        }
    }
    found.map(|(shown, _, formula)| (shown, formula))
}

/// The value and formula attributes of an OpenDocument cell that holds a formula only; `row` and `column`:
/// its place, `size`: the table's.
pub fn odf_attrs(cell: &Cell, place: (usize, usize), size: (usize, usize)) -> Option<String> {
    let (shown, formula) = only_formula(cell)?;
    let value: String = shown.chars().filter(|c| c.is_ascii_digit() || matches!(c, '.' | '-')).collect();
    let mut value: f64 = value.parse().ok()?;
    if shown.contains('%') {
        value /= 100.0;
    }
    let formula = to_odf(formula, place, size)?;
    Some(format!(r#" office:value-type="float" office:value="{value}" table:formula="{}""#, crate::util::html_escape(&formula)))
}

/// "=SUM(ABOVE)*2" → "ooow:sum(<C1:C3>)*2"; None: it has something the other cannot say.
fn to_odf(formula: &str, (row, col): (usize, usize), (rows, cols): (usize, usize)) -> Option<String> {
    let chars: Vec<char> = formula.trim().trim_start_matches('=').chars().collect();
    let mut out = String::from("ooow:");
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii_alphabetic() || c == '$' {
            let from = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || matches!(chars[i], '$' | ':')) {
                i += 1;
            }
            let word: String = chars[from..i].iter().filter(|c| **c != '$').collect::<String>().to_ascii_uppercase();
            if chars.get(i) == Some(&'(') {
                out.push_str(NAMES.iter().find(|(n, _)| *n == word)?.1);
                continue;
            }
            let range = match word.as_str() {
                "ABOVE" if row > 0 => format!("{0}1:{0}{row}", column(col)),
                "BELOW" if row + 1 < rows => format!("{0}{1}:{0}{rows}", column(col), row + 2),
                "LEFT" if col > 0 => format!("A{0}:{1}{0}", row + 1, column(col - 1)),
                "RIGHT" if col + 1 < cols => format!("{1}{0}:{2}{0}", row + 1, column(col + 1), column(cols - 1)),
                w if w.split(':').all(|r| r.len() > 1 && r.starts_with(|c: char| c.is_ascii_alphabetic()) && r.ends_with(|c: char| c.is_ascii_digit())) => w.to_string(),
                _ => return None,
            };
            out.push_str(&format!("<{range}>"));
            continue;
        }
        match c {
            ',' | ';' => out.push('|'),
            '^' => out.push_str(" pow "),
            '0'..='9' | '.' | '+' | '-' | '*' | '/' | '(' | ')' | ' ' => out.push(c),
            _ => return None,
        }
        i += 1;
    }
    Some(out)
}

/// The formula of an OpenDocument cell: "ooow:sum <A1:A3>" → "=SUM(A1:A3)".
pub fn from_odf(cell: Node) -> Option<String> {
    let formula = attr(cell, "formula")?;
    let src = formula.split_once(':').filter(|(p, _)| p.chars().all(|c| c.is_ascii_lowercase())).map_or(formula, |(_, f)| f);
    let mut out = String::from("=");
    let mut word = String::new();
    // (A function without brackets takes the one range after it.)
    let mut bare = false;
    let mut chars = src.trim_start_matches('=').chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_ascii_alphabetic() {
            word.push(c);
            if chars.peek().is_some_and(|n| n.is_ascii_alphabetic()) {
                continue;
            }
            let name = std::mem::take(&mut word).to_ascii_lowercase();
            if name == "pow" {
                out.push('^');
                continue;
            }
            out.push_str(NAMES.iter().find(|(_, n)| *n == name)?.0);
            while chars.peek() == Some(&' ') {
                chars.next();
            }
            if chars.peek() != Some(&'(') {
                out.push('(');
                bare = true;
            }
            continue;
        }
        match c {
            '<' => {
                let range: String = chars.by_ref().take_while(|c| *c != '>').collect();
                // (Of another table, or through the table's name: "Table1.A1".)
                out.push_str(&range.split(':').map(|r| r.rsplit('.').next().unwrap_or(r).replace('$', "")).collect::<Vec<_>>().join(":"));
                if std::mem::take(&mut bare) {
                    out.push(')');
                }
            }
            '|' => out.push(','),
            ' ' => {}
            '0'..='9' | '.' | '+' | '-' | '*' | '/' | '(' | ')' => out.push(c),
            _ => return None,
        }
    }
    Some(out)
}

/// Puts a cell's formula in the place of its text.
pub fn into_cell(blocks: &mut [Block], formula: &str) {
    let has = |p: &crate::model::Paragraph| p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field.starts_with("calc:")));
    let Some(Block::Paragraph(p)) = blocks.iter_mut().find(|b| matches!(b, Block::Paragraph(_))) else { return };
    if !has(p) {
        p.inlines = vec![Inline::Field { field: format!("calc:{}||{formula}", p.plain().trim().replace('|', "")) }];
    }
}

// ───────────────────────── the Korean formats

/// The command of a formula field: "=SUM(ABOVE)??%g,;;1,200".
pub fn command(field: &str) -> Option<String> {
    let (shown, format, formula) = calc_parts(field)?;
    let decimals = format.split('.').nth(1).map_or(0, |d| d.chars().take_while(|c| matches!(c, '0' | '#')).count());
    let number = if format.is_empty() || decimals == 0 { "%g".to_string() } else { format!("%.{decimals}f") };
    Some(format!("{formula}??{number}{};;{shown}", if format.contains(',') { "," } else { "" }))
}

/// A formula field's command back as a field; `format`: our own number format, where the file keeps it.
pub fn from_command(command: &str, format: Option<&str>) -> String {
    let (formula, rest) = command.split_once("??").unwrap_or((command, ""));
    let (number, shown) = rest.split_once(";;").unwrap_or((rest, ""));
    let decimals = number.split_once('.').and_then(|(_, d)| d.trim_end_matches([',', 'f']).parse::<usize>().ok()).unwrap_or(0);
    let format = format.map(String::from).unwrap_or_else(|| match (number.ends_with(','), decimals) {
        (false, 0) => String::new(),
        (comma, n) => format!("{}{}", if comma { "#,##0" } else { "0" }, if n > 0 { format!(".{}", "0".repeat(n)) } else { String::new() }),
    });
    let formula = formula.trim();
    format!("calc:{}|{format}|{}{formula}", shown.replace('|', ""), if formula.starts_with('=') { "" } else { "=" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formulas_in_the_words_of_other_files() {
        assert_eq!(to_odf("=SUM(ABOVE)", (3, 2), (4, 3)).as_deref(), Some("ooow:sum(<C1:C3>)"));
        assert_eq!(to_odf("=AVERAGE(LEFT)*2+A1", (1, 2), (2, 4)).as_deref(), Some("ooow:mean(<A2:B2>)*2+<A1>"));
        assert_eq!(to_odf("=SUM(A1:B2;C1)", (3, 0), (4, 3)).as_deref(), Some("ooow:sum(<A1:B2>|<C1>)"));
        assert_eq!(to_odf("=IF(A1>2;1;0)", (3, 0), (4, 3)), None);
        let xml = |f: &str| format!(r#"<t:c xmlns:t="t" t:formula="{f}"/>"#);
        let read = |f: &str| from_odf(roxmltree::Document::parse(&xml(f)).unwrap().root_element());
        assert_eq!(read("ooow:sum &lt;A1:A3&gt;").as_deref(), Some("=SUM(A1:A3)"));
        assert_eq!(read("ooow:(&lt;A1&gt;+&lt;Table1.B2&gt;)*2").as_deref(), Some("=(A1+B2)*2"));
        assert_eq!(read("ooow:mean(&lt;A1:A3&gt;|&lt;B1&gt;)").as_deref(), Some("=AVERAGE(A1:A3,B1)"));
    }

    #[test]
    fn formulas_in_a_field_command() {
        let field = "calc:9,700|#,##0|=SUM(ABOVE)";
        let c = command(field).unwrap();
        assert_eq!(c, "=SUM(ABOVE)??%g,;;9,700");
        assert_eq!(from_command(&c, None), field);
        assert_eq!(command("calc:2.50|0.00|=A1/B1").map(|c| from_command(&c, None)).as_deref(), Some("calc:2.50|0.00|=A1/B1"));
        assert_eq!(command("calc:7||=A1").as_deref(), Some("=A1??%g;;7"));
    }
}
