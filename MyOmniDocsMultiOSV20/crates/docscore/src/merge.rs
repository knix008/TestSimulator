//! Mail merge: a document with merge fields and a list of records becomes one copy per record
//! (letters), one envelope per record, or sheets of labels (one label per record).
//!
//! Fields (`Inline::Field`):
//! - `merge:Name` — the record's value of the column `Name`;
//! - `if:<field>:<op>:<value>:<then>:<else>` — conditional text (each part percent-encoded, so a
//!   `:` in it is `%3A`); op is =, <>, <, >, <=, >=, contains, empty, notEmpty;
//! - `mergerec` — the record's number;
//! - `mergenext` — the next record goes on (labels: every label after the first starts with it).

use crate::import::csv;
use crate::model::*;

/// The data of a merge read from a file: the columns and the records.
#[derive(Debug, Clone, PartialEq, serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MergeData {
    pub fields: Vec<String>,
    pub records: Vec<Vec<String>>,
    /// The sheets of a workbook (the first one with data is used).
    pub sheets: Vec<String>,
}

/// Reads a data source: a spreadsheet (xlsx, xls, ods: the first sheet with data, or `sheet`), CSV,
/// TSV or text. The first row names the fields.
pub fn read_data(name: &str, bytes: &[u8], sheet: Option<&str>) -> crate::util::Result<MergeData> {
    let kind = crate::detect(name, bytes);
    let (rows, sheets): (Vec<Vec<String>>, Vec<String>) = match kind {
        crate::Kind::Xlsx | crate::Kind::Xls | crate::Kind::Ods => {
            let all = crate::import::sheet::rows(bytes, kind)?;
            let sheets = all.iter().map(|(n, _)| n.clone()).collect();
            let chosen = sheet
                .and_then(|s| all.iter().find(|(n, _)| n == s))
                .or_else(|| all.iter().find(|(_, rows)| rows.iter().any(|r| r.iter().any(|v| !v.trim().is_empty()))))
                .map(|(_, rows)| rows.clone())
                .unwrap_or_default();
            (chosen, sheets)
        }
        crate::Kind::Csv | crate::Kind::Tsv | crate::Kind::Text => {
            let text = crate::util::decode_text(bytes);
            let separator = if kind == crate::Kind::Tsv { '\t' } else { csv::guess_separator(&text) };
            (csv::parse(&text, separator), Vec::new())
        }
        crate::Kind::Docx | crate::Kind::Odt | crate::Kind::Odocx | crate::Kind::Html | crate::Kind::Rtf | crate::Kind::Doc => {
            // A document: its first table.
            let doc = crate::import(name, bytes)?;
            let table = doc.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t.clone()) } else { None }).ok_or("the document has no table")?;
            let rows = table
                .rows
                .iter()
                .map(|r| {
                    r.cells
                        .iter()
                        .map(|c| {
                            let mut paras = Vec::new();
                            collect_paragraphs(&c.blocks, &mut paras);
                            paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join(" ").trim().to_string()
                        })
                        .collect()
                })
                .collect();
            (rows, Vec::new())
        }
        _ => return Err("this file cannot be a mail merge's data (a spreadsheet, CSV or a document with a table)".into()),
    };
    Ok(from_rows(rows, sheets))
}

/// The first non-empty row names the fields (blank or repeated names get one of their own); empty rows go.
pub fn from_rows(rows: Vec<Vec<String>>, sheets: Vec<String>) -> MergeData {
    let mut rows = rows.into_iter().filter(|r| r.iter().any(|v| !v.trim().is_empty()));
    let header = rows.next().unwrap_or_default();
    let width = header.len();
    let mut fields: Vec<String> = Vec::new();
    for (i, name) in header.iter().enumerate() {
        let mut name = name.trim().replace(':', " ");
        if name.is_empty() {
            name = format!("Field{}", i + 1);
        }
        let base = name.clone();
        let mut n = 2;
        while fields.iter().any(|f| f.eq_ignore_ascii_case(&name)) {
            name = format!("{base}{n}");
            n += 1;
        }
        fields.push(name);
    }
    let records = rows
        .map(|mut r| {
            r.resize(width, String::new());
            r.into_iter().map(|v| v.trim().to_string()).collect()
        })
        .collect();
    MergeData { fields, records, sheets }
}

// ───────────────────────── fields

pub fn enc(part: &str) -> String {
    part.replace('%', "%25").replace(':', "%3A")
}

pub fn dec(part: &str) -> String {
    part.replace("%3A", ":").replace("%3a", ":").replace("%25", "%")
}

/// A conditional field: IF field op value "then" "else".
#[derive(Debug, Clone, PartialEq, Default)]
pub struct IfField {
    pub field: String,
    pub op: String,
    pub value: String,
    pub then: String,
    pub otherwise: String,
}

impl IfField {
    pub fn parse(field: &str) -> Option<IfField> {
        let rest = field.strip_prefix("if:")?;
        let parts: Vec<String> = rest.split(':').map(dec).collect();
        if parts.len() < 5 || parts[0].is_empty() {
            return None;
        }
        Some(IfField { field: parts[0].clone(), op: parts[1].clone(), value: parts[2].clone(), then: parts[3].clone(), otherwise: parts[4].clone() })
    }

    pub fn code(&self) -> String {
        format!("if:{}:{}:{}:{}:{}", enc(&self.field), enc(&self.op), enc(&self.value), enc(&self.then), enc(&self.otherwise))
    }

    /// The text for a record (`value` gives a field's value).
    pub fn eval(&self, value: &dyn Fn(&str) -> String) -> String {
        if test(&value(&self.field), &self.op, &self.value) { self.then.clone() } else { self.otherwise.clone() }
    }

    /// The field instruction a word processor keeps: IF { MERGEFIELD f } = "v" "then" "else".
    pub fn word_parts(&self) -> (String, String) {
        let op = match self.op.as_str() {
            "contains" | "" => "=",
            "empty" | "notEmpty" => if self.op == "empty" { "=" } else { "<>" },
            other => other,
        };
        let value = match self.op.as_str() {
            "contains" => format!("*{}*", self.value),
            "empty" | "notEmpty" => String::new(),
            _ => self.value.clone(),
        };
        (op.to_string(), value)
    }
}

/// Whether `left op right` holds (numbers compare as numbers, text without case).
pub fn test(left: &str, op: &str, right: &str) -> bool {
    let num = |s: &str| s.trim().replace(',', "").parse::<f64>().ok();
    let ordering = match (num(left), num(right)) {
        (Some(a), Some(b)) => a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal),
        _ => left.trim().to_lowercase().cmp(&right.trim().to_lowercase()),
    };
    match op {
        "<>" | "!=" => ordering != std::cmp::Ordering::Equal,
        "<" => ordering == std::cmp::Ordering::Less,
        ">" => ordering == std::cmp::Ordering::Greater,
        "<=" => ordering != std::cmp::Ordering::Greater,
        ">=" => ordering != std::cmp::Ordering::Less,
        "contains" => left.to_lowercase().contains(&right.to_lowercase()),
        "empty" => left.trim().is_empty(),
        "notEmpty" => !left.trim().is_empty(),
        _ => {
            // = with a word processor's wildcards (* and ?).
            if right.contains(['*', '?']) {
                wildcard(&left.to_lowercase(), &right.to_lowercase())
            } else {
                ordering == std::cmp::Ordering::Equal
            }
        }
    }
}

fn wildcard(text: &str, pattern: &str) -> bool {
    let t: Vec<char> = text.chars().collect();
    let p: Vec<char> = pattern.chars().collect();
    let (mut ti, mut pi, mut star, mut mark) = (0, 0, None, 0);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            ti += 1;
            pi += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// What a merge field shows when no record is previewed: «Name».
pub fn field_label(field: &str) -> Option<String> {
    if let Some(name) = field.strip_prefix("merge:") {
        return Some(format!("«{name}»"));
    }
    if field == "mergerec" {
        return Some("«#»".into());
    }
    if field == "mergenext" {
        return Some("«Next»".into());
    }
    let f = IfField::parse(field)?;
    let shown = match f.op.as_str() {
        "empty" | "notEmpty" => format!("{{IF «{}» {}}}", f.field, f.op),
        _ => format!("{{IF «{}» {} \"{}\"}}", f.field, if f.op.is_empty() { "=" } else { &f.op }, f.value),
    };
    Some(shown)
}

pub fn is_merge_field(field: &str) -> bool {
    field.starts_with("merge:") || field.starts_with("if:") || field == "mergerec" || field == "mergenext"
}

// ───────────────────────── records

/// The records that take part: not excluded, and passing every filter rule (indices into `records`),
/// in the order of the sort keys (numbers as numbers).
pub fn active_records(mm: &MailMerge) -> Vec<usize> {
    let mut list: Vec<usize> = (0..mm.records.len()).filter(|i| !mm.excluded.contains(i) && passes(mm, *i)).collect();
    if !mm.sort.is_empty() {
        list.sort_by(|a, b| {
            for key in mm.sort.iter().filter(|k| !k.field.is_empty()) {
                let (x, y) = (value_of(mm, *a, &key.field), value_of(mm, *b, &key.field));
                let order = match (x.trim().parse::<f64>(), y.trim().parse::<f64>()) {
                    (Ok(p), Ok(q)) => p.total_cmp(&q),
                    _ => x.to_lowercase().cmp(&y.to_lowercase()),
                };
                let order = if key.descending { order.reverse() } else { order };
                if order != std::cmp::Ordering::Equal {
                    return order;
                }
            }
            std::cmp::Ordering::Equal
        });
    }
    list
}

// ───────────────────────── address fields, the address block and the greeting line

/// The address fields a merge can match with its columns, and the column names that stand for them
/// unless matched by hand.
pub const ADDRESS_FIELDS: [(&str, &[&str]); 12] = [
    ("Courtesy Title", &["title", "courtesy title", "호칭", "직함"]),
    ("First Name", &["first name", "firstname", "given name", "이름"]),
    ("Last Name", &["last name", "lastname", "surname", "family name", "성"]),
    ("Full Name", &["full name", "name", "성명", "이름 전체"]),
    ("Company", &["company", "company name", "organization", "회사", "회사명"]),
    ("Address 1", &["address", "address 1", "address1", "street", "주소", "주소 1"]),
    ("Address 2", &["address 2", "address2", "주소 2", "상세 주소"]),
    ("City", &["city", "town", "시", "도시"]),
    ("State", &["state", "province", "region", "도", "시도"]),
    ("Postal Code", &["postal code", "zip", "zip code", "postcode", "우편번호"]),
    ("Country", &["country", "country or region", "국가"]),
    ("Email", &["email", "e-mail", "e-mail address", "email address", "전자 메일", "이메일"]),
];

/// The column that stands for an address field: matched by hand, else by its name or a usual one.
pub fn matched_column(mm: &MailMerge, field: &str) -> Option<String> {
    if let Some(m) = mm.matched.iter().find(|m| m[0].eq_ignore_ascii_case(field)) {
        return (!m[1].is_empty()).then(|| m[1].clone());
    }
    let names = ADDRESS_FIELDS.iter().find(|(f, _)| f.eq_ignore_ascii_case(field)).map(|(_, n)| *n).unwrap_or(&[]);
    mm.fields.iter().find(|c| c.eq_ignore_ascii_case(field) || names.iter().any(|n| c.trim().eq_ignore_ascii_case(n))).cloned()
}

fn address_value(mm: &MailMerge, index: usize, field: &str) -> String {
    matched_column(mm, field).map(|c| value_of(mm, index, &c)).unwrap_or_default()
}

/// The lines of the address block of a record (empty lines left out).
pub fn address_block(mm: &MailMerge, index: usize, code: &crate::fieldcode::Code) -> Vec<String> {
    let v = |f: &str| address_value(mm, index, f).trim().to_string();
    let mut name = [v("Courtesy Title"), v("First Name"), v("Last Name")].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        name = v("Full Name");
    }
    let company = if code.switch("c").is_some_and(|c| c == "0") { String::new() } else { v("Company") };
    let place = [v("City"), v("State"), v("Postal Code")].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" ");
    let country = if code.switch("e").is_some() || code.switch("d").is_some_and(|d| d == "0") { String::new() } else { v("Country") };
    [name, company, v("Address 1"), v("Address 2"), place, country].into_iter().filter(|s| !s.is_empty()).collect()
}

/// The greeting line of a record: `\f "<<_BEFORE_ Dear >><<_TITLE0_ >><<_FIRST0_ >><<_LAST0_>><<_AFTER_ ,>>"`;
/// `\e` the greeting for a record without a name.
pub fn greeting(mm: &MailMerge, index: usize, code: &crate::fieldcode::Code) -> String {
    let v = |f: &str| address_value(mm, index, f).trim().to_string();
    let format = code.switch("f").unwrap_or("<<_BEFORE_ Dear >><<_TITLE0_ >><<_LAST0_>><<_AFTER_ ,>>");
    let (title, first, last) = (v("Courtesy Title"), v("First Name"), v("Last Name"));
    if title.is_empty() && first.is_empty() && last.is_empty() {
        return code.switch("e").unwrap_or("").to_string();
    }
    let mut out = String::new();
    for part in format.split("<<").filter(|p| !p.is_empty()) {
        let part = part.trim_end_matches(">>");
        // The tag (_TITLE0_ …) with the text before and after it; one space after _BEFORE_ / _AFTER_ only parts.
        let (pre, tag, post) = match part.find('_').and_then(|s| part[s + 1..].find('_').map(|e| (s, s + e + 2))) {
            Some((s, e)) => (&part[..s], &part[s..e], &part[e..]),
            None => ("", "", part),
        };
        let around = |value: &str| if value.is_empty() { String::new() } else { format!("{pre}{value}{post}") };
        let value = match tag {
            "_BEFORE_" | "_AFTER_" => post.strip_prefix(' ').unwrap_or(post).to_string(),
            "_TITLE0_" => around(&title),
            "_FIRST0_" => around(&first),
            "_LAST0_" => around(&last),
            _ => String::new(),
        };
        out.push_str(&value);
    }
    out
}

/// What a merge rule (a kept field: fieldcode.rs) does for a record.
#[derive(Debug, Default, PartialEq)]
pub enum Rule {
    /// Shows this text.
    #[default]
    Text,
    /// The next record goes on (NEXTIF that holds).
    Next,
    /// This copy is left out (SKIPIF that holds).
    Skip,
}

/// The state of the rules while one copy is filled.
#[derive(Debug, Default)]
pub struct Rules {
    pub vars: std::collections::HashMap<String, String>,
    pub skip: bool,
    /// The number of the copy being merged (MERGESEQ).
    pub seq: usize,
}

/// A rule or field kept whole, for record `index`: (its text, what it does).
pub fn rule(mm: &MailMerge, index: usize, field: &str, rules: &mut Rules) -> Option<(String, Rule)> {
    let (instr, result) = crate::fieldcode::split(field)?;
    // Nested merge fields by their values (IF { MERGEFIELD x } = "y" …).
    let mut flat = String::new();
    let mut inner = String::new();
    let mut depth = 0;
    for c in instr.chars() {
        match c {
            '\u{2}' => depth += 1,
            '\u{3}' if depth > 0 => {
                depth -= 1;
                if depth == 0 {
                    let word = inner.split_whitespace().collect::<Vec<_>>();
                    let v = match word.first().map(|w| w.to_ascii_uppercase()).as_deref() {
                        Some("MERGEFIELD") => value_of(mm, index, word.get(1).map(|w| w.trim_matches('"')).unwrap_or("")),
                        Some("REF") => rules.vars.get(word.get(1).copied().unwrap_or("")).cloned().unwrap_or_default(),
                        _ => String::new(),
                    };
                    flat.push_str(&format!("\"{}\"", v.replace('"', "'")));
                    inner.clear();
                }
            }
            _ if depth > 0 => inner.push(c),
            _ => flat.push(c),
        }
    }
    let code = crate::fieldcode::parse(&flat);
    let arg = |i: usize| code.args.get(i).cloned().unwrap_or_default();
    let cond = |rules: &Rules| {
        let mut probe = code.clone();
        probe.args.extend(["1".to_string(), String::new()]);
        crate::fieldcode::if_result(&probe, &rules.vars) == "1"
    };
    Some(match code.name.as_str() {
        "ADDRESSBLOCK" => (address_block(mm, index, &code).join("\n"), Rule::Text),
        "GREETINGLINE" => (greeting(mm, index, &code), Rule::Text),
        "MERGESEQ" => (rules.seq.to_string(), Rule::Text),
        "SET" => {
            rules.vars.insert(arg(0), arg(1));
            (String::new(), Rule::Text)
        }
        "ASK" => {
            rules.vars.insert(arg(0), code.switch("d").unwrap_or("").to_string());
            (String::new(), Rule::Text)
        }
        "FILLIN" => (code.switch("d").map(String::from).unwrap_or_else(|| result.to_string()), Rule::Text),
        "REF" => (rules.vars.get(&arg(0)).cloned().unwrap_or_else(|| result.to_string()), Rule::Text),
        "IF" => (crate::fieldcode::if_result(&code, &rules.vars), Rule::Text),
        "NEXTIF" => (String::new(), if cond(rules) { Rule::Next } else { Rule::Text }),
        "SKIPIF" => {
            if cond(rules) {
                rules.skip = true;
            }
            (String::new(), if rules.skip { Rule::Skip } else { Rule::Text })
        }
        _ => return None,
    })
}

fn passes(mm: &MailMerge, index: usize) -> bool {
    // Groups of And rules, any group holding (an Or starts a new group).
    let mut groups: Vec<bool> = Vec::new();
    for f in mm.filters.iter().filter(|f| !f.field.is_empty()) {
        let holds = test(&value_of(mm, index, &f.field), &f.op, &f.value);
        match groups.last_mut() {
            Some(last) if !f.or => *last &= holds,
            _ => groups.push(holds),
        }
    }
    groups.is_empty() || groups.iter().any(|g| *g)
}

/// What a merge field shows for record `index` (preview); other fields: "".
pub fn preview(mm: &MailMerge, index: usize, field: &str) -> String {
    if let Some((text, _)) = rule(mm, index, field, &mut Rules { seq: index + 1, ..Default::default() }) {
        return text;
    }
    if let Some(name) = field.strip_prefix("merge:") {
        return value_of(mm, index, name);
    }
    if field == "mergerec" {
        return (index + 1).to_string();
    }
    if field == "mergenext" {
        return String::new();
    }
    IfField::parse(field).map(|f| f.eval(&|name: &str| value_of(mm, index, name))).unwrap_or_default()
}

pub fn value_of(mm: &MailMerge, index: usize, field: &str) -> String {
    let Some(column) = mm.fields.iter().position(|f| f == field).or_else(|| mm.fields.iter().position(|f| f.eq_ignore_ascii_case(field))) else { return String::new() };
    mm.records.get(index).and_then(|r| r.get(column)).cloned().unwrap_or_default()
}

// ───────────────────────── merging

/// Fills a list of blocks with records from `order`, starting at `*cursor` (each `mergenext` takes the next).
fn fill_blocks(blocks: &[Block], mm: &MailMerge, order: &[usize], cursor: &mut usize, rules: &mut Rules) -> Vec<Block> {
    blocks.iter().map(|b| fill_block(b, mm, order, cursor, rules)).collect()
}

fn fill_block(block: &Block, mm: &MailMerge, order: &[usize], cursor: &mut usize, rules: &mut Rules) -> Block {
    match block {
        Block::Paragraph(p) => Block::Paragraph(fill_paragraph(p, mm, order, cursor, rules)),
        Block::Table(t) => {
            let mut t = t.clone();
            for row in &mut t.rows {
                for cell in &mut row.cells {
                    cell.blocks = fill_blocks(&cell.blocks, mm, order, cursor, rules);
                }
            }
            Block::Table(t)
        }
        other => other.clone(),
    }
}

fn fill_paragraph(p: &Paragraph, mm: &MailMerge, order: &[usize], cursor: &mut usize, rules: &mut Rules) -> Paragraph {
    let mut out = p.clone();
    out.inlines.clear();
    for inline in &p.inlines {
        let Inline::Field { field } = inline else {
            out.inlines.push(inline.clone());
            continue;
        };
        if field == "mergenext" {
            *cursor += 1;
            continue;
        }
        let record = order.get(*cursor).copied();
        if let Some((text, what)) = record.and_then(|r| rule(mm, r, field, rules)) {
            if what == Rule::Next {
                *cursor += 1;
            }
            let marks = out.inlines.iter().rev().find_map(|i| if let Inline::Text(run) = i { Some(run.marks.clone()) } else { None }).unwrap_or_default();
            // The address block's lines are lines of the paragraph.
            for (i, line) in text.split('\n').enumerate() {
                if i > 0 {
                    out.inlines.push(Inline::Break);
                }
                crate::import::push_text(&mut out.inlines, line, &Marks { comment: String::new(), ins: None, del: None, ..marks.clone() });
            }
            continue;
        }
        let text = if let Some(name) = field.strip_prefix("merge:") {
            record.map(|r| value_of(mm, r, name)).unwrap_or_default()
        } else if field == "mergerec" {
            record.map(|r| (r + 1).to_string()).unwrap_or_default()
        } else if let Some(f) = IfField::parse(field) {
            record.map(|r| f.eval(&|name: &str| value_of(mm, r, name))).unwrap_or_default()
        } else {
            out.inlines.push(inline.clone());
            continue;
        };
        // The value takes the look of the text before it.
        let marks = out.inlines.iter().rev().find_map(|i| if let Inline::Text(run) = i { Some(run.marks.clone()) } else { None }).unwrap_or_default();
        crate::import::push_text(&mut out.inlines, &text, &Marks { comment: String::new(), ins: None, del: None, ..marks });
    }
    // A paragraph whose fields were all empty and holds nothing else goes (blank address lines).
    out
}

fn drop_blank_lines(blocks: Vec<Block>, template: &[Block]) -> Vec<Block> {
    blocks
        .into_iter()
        .zip(template.iter())
        .filter(|(b, t)| {
            let had_fields = matches!(t, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field.starts_with("merge:"))));
            !(had_fields && matches!(b, Block::Paragraph(p) if p.plain().trim().is_empty()))
        })
        .map(|(b, _)| b)
        .collect()
}

/// The merged document: one copy of the body per record (a new page each), with headers and footers
/// filled from the first record. Labels and directories use `mergenext` to take several records a page.
pub fn merge(doc: &Document) -> crate::util::Result<Document> {
    let parts = merge_each(doc)?;
    let mut out = doc.clone();
    out.mail_merge = None;
    out.blocks.clear();
    out.footnotes.clear();
    out.endnotes.clear();
    for (i, part) in parts.into_iter().enumerate() {
        if i > 0 {
            out.blocks.push(if doc.mail_merge.as_ref().is_some_and(|m| m.kind == "directory") { Block::para("p", "") } else { Block::SectionBreak { page: doc.page.clone() } });
        }
        let prefix = format!("r{}-", i + 1);
        let mut blocks = part.blocks;
        // Note ids stay unique across the copies.
        rename_notes(&mut blocks, &prefix);
        out.blocks.extend(blocks);
        out.footnotes.extend(part.footnotes.into_iter().map(|mut n| {
            n.id = format!("{prefix}{}", n.id);
            n
        }));
        out.endnotes.extend(part.endnotes.into_iter().map(|mut n| {
            n.id = format!("{prefix}{}", n.id);
            n
        }));
    }
    if out.blocks.is_empty() {
        out.blocks.push(Block::para("p", ""));
    }
    Ok(out)
}

fn rename_notes(blocks: &mut [Block], prefix: &str) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => {
                for inline in &mut p.inlines {
                    if let Inline::Note { id, .. } = inline {
                        *id = format!("{prefix}{id}");
                    }
                }
            }
            Block::Table(t) => {
                for row in &mut t.rows {
                    for cell in &mut row.cells {
                        rename_notes(&mut cell.blocks, prefix);
                    }
                }
            }
            _ => {}
        }
    }
}

/// One document per record (or per page of labels): the merge to separate files.
pub fn merge_each(doc: &Document) -> crate::util::Result<Vec<Document>> {
    let mm = doc.mail_merge.as_ref().ok_or("the document has no mail merge data")?;
    let order = active_records(mm);
    if order.is_empty() {
        return Err("no records to merge".into());
    }
    let mut out = Vec::new();
    let mut cursor = 0;
    while cursor < order.len() {
        let start = cursor;
        let mut copy = doc.clone();
        copy.mail_merge = None;
        let mut rules = Rules { seq: out.len() + 1, ..Default::default() };
        let blocks = fill_blocks(&doc.blocks, mm, &order, &mut cursor, &mut rules);
        copy.blocks = drop_blank_lines(blocks, &doc.blocks);
        let mut first = start;
        for part in [&mut copy.header, &mut copy.footer, &mut copy.first_header, &mut copy.first_footer, &mut copy.even_header, &mut copy.even_footer] {
            *part = fill_blocks(part, mm, &order, &mut first, &mut Rules { seq: rules.seq, vars: rules.vars.clone(), ..Default::default() });
            first = start;
        }
        for note in copy.footnotes.iter_mut().chain(copy.endnotes.iter_mut()) {
            note.blocks = fill_blocks(&note.blocks, mm, &order, &mut first, &mut Rules { seq: rules.seq, vars: rules.vars.clone(), ..Default::default() });
            first = start;
        }
        cursor += 1;
        // SKIPIF: this record's copy is left out.
        if !rules.skip {
            out.push(copy);
        }
    }
    Ok(out)
}

/// The text a record's file is named after: the first field's value (else its number).
pub fn record_names(doc: &Document) -> Vec<String> {
    let Some(mm) = &doc.mail_merge else { return Vec::new() };
    let per_copy = 1 + count_next(&doc.blocks);
    active_records(mm)
        .chunks(per_copy)
        .map(|chunk| {
            let r = chunk[0];
            let name = mm.records[r].iter().find(|v| !v.trim().is_empty()).cloned().unwrap_or_default();
            let clean: String = name.chars().filter(|c| !r#"\/:*?"<>|"#.contains(*c) && !c.is_control()).take(40).collect();
            if clean.trim().is_empty() { format!("{}", r + 1) } else { format!("{} {}", r + 1, clean.trim()) }
        })
        .collect()
}

fn count_next(blocks: &[Block]) -> usize {
    let mut n = 0;
    let mut paras = Vec::new();
    collect_paragraphs(blocks, &mut paras);
    for p in paras {
        n += p.inlines.iter().filter(|i| matches!(i, Inline::Field { field } if field == "mergenext")).count();
    }
    n
}

// ───────────────────────── envelopes and labels

/// Envelope sizes: id, width × height (mm, landscape as fed).
pub const ENVELOPES: [(&str, f32, f32); 7] = [
    ("dl", 220.0, 110.0),
    ("c5", 229.0, 162.0),
    ("c6", 162.0, 114.0),
    ("c4", 324.0, 229.0),
    ("no10", 241.3, 104.8),
    ("monarch", 190.5, 98.4),
    ("korean", 220.0, 105.0),
];

/// A label sheet: id, paper (w, h mm), columns, rows, label (w, h mm), top and left margin (mm),
/// horizontal and vertical pitch (mm, the distance from one label's start to the next).
pub struct LabelSheet {
    pub id: &'static str,
    pub paper: (f32, f32),
    pub columns: usize,
    pub rows: usize,
    pub label: (f32, f32),
    pub margin: (f32, f32),
    pub pitch: (f32, f32),
}

pub const LABEL_SHEETS: [LabelSheet; 8] = [
    LabelSheet { id: "a4-3x7", paper: (210.0, 297.0), columns: 3, rows: 7, label: (63.5, 38.1), margin: (15.15, 7.2), pitch: (66.0, 38.1) },
    LabelSheet { id: "a4-3x8", paper: (210.0, 297.0), columns: 3, rows: 8, label: (70.0, 36.0), margin: (4.5, 0.0), pitch: (70.0, 36.0) },
    LabelSheet { id: "a4-2x7", paper: (210.0, 297.0), columns: 2, rows: 7, label: (99.1, 38.1), margin: (15.15, 4.65), pitch: (101.6, 38.1) },
    LabelSheet { id: "a4-2x4", paper: (210.0, 297.0), columns: 2, rows: 4, label: (99.1, 67.7), margin: (13.0, 4.65), pitch: (101.6, 67.7) },
    LabelSheet { id: "a4-4x10", paper: (210.0, 297.0), columns: 4, rows: 10, label: (48.5, 25.4), margin: (21.5, 8.0), pitch: (48.5, 25.4) },
    LabelSheet { id: "letter-3x10", paper: (215.9, 279.4), columns: 3, rows: 10, label: (66.7, 25.4), margin: (12.7, 4.8), pitch: (69.85, 25.4) },
    LabelSheet { id: "letter-2x10", paper: (215.9, 279.4), columns: 2, rows: 10, label: (101.6, 25.4), margin: (12.7, 4.2), pitch: (103.2, 25.4) },
    LabelSheet { id: "letter-2x5", paper: (215.9, 279.4), columns: 2, rows: 5, label: (101.6, 50.8), margin: (12.7, 4.2), pitch: (103.2, 50.8) },
];

pub fn label_sheet(id: &str) -> &'static LabelSheet {
    LABEL_SHEETS.iter().find(|s| s.id == id).unwrap_or(&LABEL_SHEETS[0])
}

/// The address block's paragraphs: one line per field list ("Name", "Street", "City Zip").
fn address_lines(lines: &[Vec<String>], align: &str, size: f32) -> Vec<Block> {
    lines
        .iter()
        .filter(|line| !line.is_empty())
        .map(|line| {
            let mut p = Paragraph { style: "nospacing".into(), align: align.into(), ..Default::default() };
            for (i, part) in line.iter().enumerate() {
                if i > 0 {
                    p.inlines.push(Inline::Text(TextRun { text: " ".into(), marks: Marks { size, ..Default::default() } }));
                }
                if let Some(name) = part.strip_prefix('=') {
                    // Fixed text.
                    p.inlines.push(Inline::Text(TextRun { text: name.into(), marks: Marks { size, ..Default::default() } }));
                } else {
                    p.inlines.push(Inline::Text(TextRun { text: String::new(), marks: Marks { size, ..Default::default() } }));
                    p.inlines.push(Inline::Field { field: format!("merge:{part}") });
                }
            }
            p.inlines.retain(|i| !matches!(i, Inline::Text(run) if run.text.is_empty()));
            Block::Paragraph(p)
        })
        .collect()
}

/// An envelope document: the return address at the top left, the delivery address (merge fields,
/// one line per entry of `lines`) a little right of the middle.
pub fn envelope(id: &str, return_address: &str, lines: &[Vec<String>], mm: MailMerge) -> Document {
    let (_, w, h) = ENVELOPES.iter().find(|(e, ..)| *e == id).copied().unwrap_or(ENVELOPES[0]);
    let mut doc = Document::new();
    doc.page = PageSetup { width: w, height: h, margin_top: 10.0, margin_bottom: 10.0, margin_left: 12.0, margin_right: 12.0, header_distance: 5.0, footer_distance: 5.0, columns: 1, column_gap: 12.7, column_line: false, start_number: 1, continuous: false, ..Default::default() };
    for line in return_address.lines() {
        doc.blocks.push(Block::Paragraph(Paragraph { style: "nospacing".into(), inlines: vec![Inline::Text(TextRun { text: line.into(), marks: Marks { size: 9.0, ..Default::default() } })], ..Default::default() }));
    }
    // The delivery address starts near the middle of the envelope.
    let used = return_address.lines().count() as f32 * 11.0;
    let top = (crate::util::mm_to_pt(h) / 2.0 - crate::util::mm_to_pt(10.0) - used - 14.0).max(12.0);
    let mut address = address_lines(lines, "", 12.0);
    for (i, block) in address.iter_mut().enumerate() {
        if let Block::Paragraph(p) = block {
            p.indent_left = crate::util::mm_to_pt(w * 0.42);
            if i == 0 {
                p.space_before = Some(top);
            }
        }
    }
    doc.blocks.extend(address);
    doc.mail_merge = Some(MailMerge { kind: "envelopes".into(), layout: id.into(), ..mm });
    doc
}

/// A sheet of labels: a table of `columns × rows` cells the size of the labels; every label after the
/// first starts with `mergenext`, so each takes the next record.
pub fn labels(id: &str, lines: &[Vec<String>], mm: MailMerge) -> Document {
    let sheet = label_sheet(id);
    let mut doc = Document::new();
    let gap = (sheet.pitch.0 - sheet.label.0).max(0.0);
    doc.page = PageSetup {
        width: sheet.paper.0,
        height: sheet.paper.1,
        margin_top: sheet.margin.0,
        margin_bottom: 0.0,
        margin_left: sheet.margin.1,
        margin_right: 0.0,
        header_distance: 0.0,
        footer_distance: 0.0,
        columns: 1,
        column_gap: 12.7,
        column_line: false,
        start_number: 1,
        continuous: false,
        ..Default::default()
    };
    let mut table = Table { borders: "none".into(), ..Default::default() };
    for c in 0..sheet.columns {
        table.widths.push(crate::util::mm_to_pt(sheet.label.0));
        if gap > 0.0 && c + 1 < sheet.columns {
            table.widths.push(crate::util::mm_to_pt(gap));
        }
    }
    let mut first = true;
    for _ in 0..sheet.rows {
        let mut row = Row { height: crate::util::mm_to_pt(sheet.pitch.1), ..Default::default() };
        for c in 0..sheet.columns {
            let mut blocks = address_lines(lines, "", 10.0);
            if blocks.is_empty() {
                blocks.push(Block::para("nospacing", ""));
            }
            if !first {
                if let Some(Block::Paragraph(p)) = blocks.first_mut() {
                    p.inlines.insert(0, Inline::Field { field: "mergenext".into() });
                }
            }
            first = false;
            for b in &mut blocks {
                if let Block::Paragraph(p) = b {
                    p.indent_left = 4.0;
                }
            }
            row.cells.push(Cell { blocks, valign: "middle".into(), ..Default::default() });
            if gap > 0.0 && c + 1 < sheet.columns {
                row.cells.push(Cell { blocks: vec![Block::para("nospacing", "")], ..Default::default() });
            }
        }
        table.rows.push(row);
    }
    doc.blocks.push(Block::Table(table));
    doc.mail_merge = Some(MailMerge { kind: "labels".into(), layout: id.into(), ..mm });
    doc
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data() -> MailMerge {
        MailMerge {
            kind: "letters".into(),
            fields: vec!["Name".into(), "City".into(), "Amount".into()],
            records: vec![vec!["Kim".into(), "Seoul".into(), "120".into()], vec!["Lee".into(), "Busan".into(), "80".into()], vec!["Park".into(), "".into(), "300".into()]],
            ..Default::default()
        }
    }

    fn letter() -> Document {
        let mut doc = Document::new();
        let mut p = Paragraph::text("p", "Dear ");
        p.inlines.push(Inline::Field { field: "merge:Name".into() });
        p.inlines.push(Inline::text(", "));
        p.inlines.push(Inline::Field { field: IfField { field: "Amount".into(), op: ">".into(), value: "100".into(), then: "thank you: a gold member".into(), otherwise: "thank you".into() }.code() });
        doc.blocks.push(Block::Paragraph(p));
        let mut city = Paragraph::default();
        city.inlines.push(Inline::Field { field: "merge:City".into() });
        doc.blocks.push(Block::Paragraph(city));
        doc.mail_merge = Some(data());
        doc
    }

    #[test]
    fn rules_address_blocks_and_sorting() {
        let mut doc = Document::new();
        let mm = MailMerge {
            kind: "letters".into(),
            fields: vec!["First Name".into(), "Surname".into(), "City".into(), "Amount".into()],
            records: vec![vec!["Ann".into(), "Kim".into(), "Seoul".into(), "30".into()], vec!["Bo".into(), "Lee".into(), "Busan".into(), "5".into()], vec!["Cy".into(), "Park".into(), "Seoul".into(), "100".into()]],
            sort: vec![MergeSort { field: "Amount".into(), descending: true }],
            ..Default::default()
        };
        let f = |code: &str| Inline::Field { field: crate::fieldcode::make(code, "") };
        let mut p = Paragraph::text("p", "");
        p.inlines = vec![f("SKIPIF \u{2}MERGEFIELD City\u{3} = \"Busan\""), f(r#"GREETINGLINE \f "<<_BEFORE_ Dear >><<_FIRST0_ >><<_LAST0_>><<_AFTER_ ,>>""#), Inline::text(" #"), f("MERGESEQ"), Inline::Break, f("ADDRESSBLOCK")];
        doc.blocks = vec![Block::Paragraph(p)];
        doc.mail_merge = Some(mm.clone());
        assert_eq!(active_records(&mm), vec![2, 0, 1]);
        let copies = merge_each(&doc).unwrap();
        let text: Vec<String> = copies.iter().map(|d| d.paragraphs()[0].plain()).collect();
        assert_eq!(copies.len(), 2, "{text:?}");
        assert!(text[0].starts_with("Dear Cy Park, #1"), "{text:?}");
        assert!(text[1].starts_with("Dear Ann Kim, #2"), "{text:?}");
        assert!(copies[0].paragraphs()[0].inlines.iter().filter(|i| matches!(i, Inline::Break)).count() >= 2);
        assert_eq!(matched_column(&mm, "Last Name").as_deref(), Some("Surname"));
        let mut either = mm.clone();
        either.filters = vec![
            MergeFilter { field: "City".into(), op: "=".into(), value: "Busan".into(), ..Default::default() },
            MergeFilter { field: "Amount".into(), op: ">=".into(), value: "100".into(), or: true },
        ];
        assert_eq!(active_records(&either), vec![2, 1]);
    }

    #[test]
    fn merges_one_copy_per_record_with_conditions() {
        let out = merge(&letter()).unwrap();
        let text = out.plain_text();
        assert!(text.contains("Dear Kim, thank you: a gold member"), "{text}");
        assert!(text.contains("Dear Lee, thank you\n"), "{text}");
        assert!(text.contains("Dear Park, thank you: a gold member"), "{text}");
        // Park has no city: the blank address line goes.
        assert_eq!(out.blocks.iter().filter(|b| matches!(b, Block::SectionBreak { .. })).count(), 2);
        assert_eq!(text.matches("Seoul").count(), 1);
        assert!(out.mail_merge.is_none());
    }

    #[test]
    fn filters_and_exclusions_choose_the_records() {
        let mut doc = letter();
        let mm = doc.mail_merge.as_mut().unwrap();
        mm.filters.push(MergeFilter { field: "Amount".into(), op: ">=".into(), value: "100".into(), ..Default::default() });
        assert_eq!(active_records(mm), vec![0, 2]);
        mm.excluded.push(2);
        assert_eq!(active_records(mm), vec![0]);
        let parts = merge_each(&doc).unwrap();
        assert_eq!(parts.len(), 1);
        assert_eq!(record_names(&doc), vec!["1 Kim".to_string()]);
    }

    #[test]
    fn if_fields_round_trip_their_code() {
        let f = IfField { field: "Name".into(), op: "contains".into(), value: "a:b".into(), then: "yes".into(), otherwise: "no".into() };
        assert_eq!(IfField::parse(&f.code()), Some(f));
        assert!(test("Kim", "=", "k*"));
        assert!(test("10", "<", "9.5") == false);
        assert!(test("", "empty", ""));
    }

    #[test]
    fn labels_take_one_record_each() {
        let mut mm = data();
        mm.records.extend((0..30).map(|i| vec![format!("N{i}"), "X".into(), "1".into()]));
        let doc = labels("a4-3x7", &[vec!["Name".into()], vec!["City".into()]], mm);
        let out = merge_each(&doc).unwrap();
        // 33 records on sheets of 21.
        assert_eq!(out.len(), 2);
        let first = out[0].plain_text();
        assert!(first.contains("Kim") && first.contains("Lee") && first.contains("N17"), "{first}");
        assert!(!first.contains("N18"));
        assert!(out[1].plain_text().contains("N29"));
        let env = envelope("dl", "Me\nMy street", &[vec!["Name".into()], vec!["City".into()]], data());
        assert_eq!(env.page.width, 220.0);
        assert_eq!(merge_each(&env).unwrap().len(), 3);
    }

    #[test]
    fn reads_csv_and_spreadsheet_rows() {
        let d = read_data("people.csv", "Name,City\nKim,Seoul\n\nLee,Busan\n".as_bytes(), None).unwrap();
        assert_eq!(d.fields, vec!["Name", "City"]);
        assert_eq!(d.records.len(), 2);
        let d = from_rows(vec![vec!["A".into(), "".into(), "A".into()], vec!["1".into()]], vec![]);
        assert_eq!(d.fields, vec!["A", "Field2", "A2"]);
        assert_eq!(d.records[0], vec!["1", "", ""]);
    }
}
