//! The data-mashup part of a workbook (a custom XML item with a package in it): queries written in the formula
//! language of other programs. Queries over several files are written as such formulas; those of other programs
//! are read as the file or page they take their data from, and their formulas are kept as they are.

use super::write::{Package, Rels, XML_HEAD};
use crate::misc::{Mashup, Query};
use crate::util::{attr, child, parse_xml, xml_escape, Node, ZipIn, ZipOut};
use base64::Engine;
use serde_json::{json, Value as Json};
use std::fmt::Write as _;

const NS: &str = "http://schemas.microsoft.com/DataMashup";
const XSD: &str = "xmlns:xsd=\"http://www.w3.org/2001/XMLSchema\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"";
const PROVIDER: &str = "Microsoft.Mashup.OleDb.1";

// ───────────────────────── the formula language, as far as needed

/// A text of the language: quotes are doubled, "#(" starts an escape.
fn quoted(t: &str) -> String {
    let mut out = String::from("\"");
    for (i, c) in t.char_indices() {
        match c {
            '"' => out.push_str("\"\""),
            '\t' => out.push_str("#(tab)"),
            '\r' => out.push_str("#(cr)"),
            '\n' => out.push_str("#(lf)"),
            '#' if t[i + 1..].starts_with('(') => out.push_str("#(#)"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The text a quoted one stands for, and what follows it (`t` starts with the quote).
fn unquoted(t: &str) -> Option<(String, &str)> {
    let mut out = String::new();
    let mut rest = t.strip_prefix('"')?;
    loop {
        let c = rest.chars().next()?;
        rest = &rest[c.len_utf8()..];
        match c {
            '"' => match rest.strip_prefix('"') {
                Some(r) => {
                    out.push('"');
                    rest = r;
                }
                None => return Some((out, rest)),
            },
            '#' if rest.starts_with('(') => {
                let end = rest.find(')')?;
                for code in rest[1..end].split(',') {
                    match code.trim() {
                        "tab" => out.push('\t'),
                        "cr" => out.push('\r'),
                        "lf" => out.push('\n'),
                        "#" => out.push('#'),
                        hex => out.extend(u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)),
                    }
                }
                rest = &rest[end + 1..];
            }
            c => out.push(c),
        }
    }
}

/// The length of what stands at the start and is no plain character: a text, a quoted name, a comment.
fn span(t: &str) -> Option<usize> {
    let quote = if t.starts_with('"') { 0 } else if t.starts_with("#\"") { 1 } else { usize::MAX };
    if quote < 2 {
        return Some(unquoted(&t[quote..]).map_or(t.len(), |(_, rest)| t.len() - rest.len()));
    }
    if t.starts_with("//") {
        return Some(t.find('\n').unwrap_or(t.len()));
    }
    t.starts_with("/*").then(|| t.find("*/").map_or(t.len(), |i| i + 2))
}

/// Splits at a character that stands outside of brackets, texts and comments (and of let … in).
fn split(t: &str, at: char) -> Vec<&str> {
    let (mut out, mut from, mut i, mut depth) = (Vec::new(), 0, 0, 0i32);
    while let Some(c) = t[i..].chars().next() {
        if let Some(n) = span(&t[i..]) {
            i += n;
            continue;
        }
        if c.is_alphabetic() {
            let n = t[i..].find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '.')).unwrap_or(t.len() - i);
            match &t[i..i + n] {
                "let" => depth += 1,
                "in" => depth -= 1,
                _ => {}
            }
            i += n;
            continue;
        }
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth -= 1,
            c if c == at && depth <= 0 => {
                out.push(&t[from..i]);
                from = i + c.len_utf8();
            }
            _ => {}
        }
        i += c.len_utf8();
    }
    out.push(&t[from..]);
    out
}

/// `name = expression`: the two sides.
fn sides(t: &str) -> Option<(String, &str)> {
    let t = t.trim();
    if let Some(q) = t.strip_prefix('#') {
        let (name, rest) = unquoted(q)?;
        return Some((name, rest.trim_start().strip_prefix('=')?.trim()));
    }
    let (name, rest) = t.split_once('=')?;
    Some((name.trim().to_string(), rest.trim()))
}

/// The members of a section document: name, expression, and the whole text.
fn members(section: &str) -> Vec<(String, &str, &str)> {
    let mut out = Vec::new();
    for part in split(section, ';') {
        // Comments and attributes may stand before the word.
        let Some(at) = part.find("shared") else { continue };
        if let Some((name, body)) = sides(&part[at + 6..]) {
            out.push((name, body, part));
        }
    }
    out
}

fn named(name: &str) -> String {
    let plain = name.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_') && name.chars().all(|c| c.is_alphanumeric() || c == '_');
    if plain { name.to_string() } else { format!("#{}", quoted(name)) }
}

/// The text without spaces and line ends, to compare two of them.
fn dense(t: &str) -> String {
    t.chars().filter(|c| !c.is_whitespace()).collect()
}

// ───────────────────────── queries over several files

/// The expression that puts the rows of several files under each other, as the page does.
fn files_text(paths: &[String], all: bool, headers: bool, source: bool) -> String {
    let list: Vec<String> = paths.iter().map(|p| quoted(p)).collect();
    let used = if all { "Found" } else { "Table.FirstN(Found, 1)" };
    let table = if headers { "Table.PromoteHeaders(p[Data], [PromoteAllScalars = true])" } else { "p[Data]" };
    let table = if source { format!("Table.AddColumn({table}, \"Source\", each p[Name])") } else { table.to_string() };
    let result = if source { "Table.ReorderColumns(Joined, {\"Source\"} & List.RemoveItems(Table.ColumnNames(Joined), {\"Source\"}))" } else { "Joined" };
    format!(
        "let\r\n    Files = {{{}}},\r\n    Short = (path) => List.Last(Text.Split(Text.Replace(path, \"/\", \"\\\"), \"\\\")),\r\n    \
         Kind = (path) => Text.Lower(List.Last(Text.Split(path, \".\"))),\r\n    \
         Book = (path) => let Found = Table.SelectRows(Excel.Workbook(File.Contents(path), null, true), each [Kind] = \"Sheet\"), Used = {used} in \
         List.Transform(Table.ToRecords(Used), (s) => [Name = if Table.RowCount(Used) > 1 then Short(path) & \" · \" & s[Name] else Short(path), Data = s[Data]]),\r\n    \
         Plain = (path) => {{[Name = Short(path), Data = Csv.Document(File.Contents(path), [Delimiter = if Kind(path) = \"tsv\" then \"#(tab)\" else \",\"])]}},\r\n    \
         Parts = List.Combine(List.Transform(Files, (path) => if List.Contains({{\"csv\", \"tsv\", \"txt\", \"prn\"}}, Kind(path)) then Plain(path) else Book(path))),\r\n    \
         Joined = Table.Combine(List.Transform(Parts, (p) => {table})),\r\n    Result = {result}\r\nin\r\n    Result",
        list.join(", ")
    )
}

fn flag(q: &Query, k: &str) -> bool {
    q.options.get(k).and_then(Json::as_bool) == Some(true)
}

fn files_of(q: &Query) -> String {
    let list = q.options.get("files").and_then(Json::as_array).cloned().unwrap_or_default();
    let text = |f: &Json, k: &str| f.get(k).and_then(Json::as_str).filter(|t| !t.is_empty()).map(str::to_string);
    let paths: Vec<String> = list.iter().filter_map(|f| text(f, "path").or_else(|| text(f, "name"))).collect();
    files_text(&paths, flag(q, "all"), flag(q, "headers"), flag(q, "source"))
}

/// A query over several files from the expression files_text makes.
fn files_query(body: &str) -> Option<Query> {
    let at = body.find("Files = {").or_else(|| body.find("Files={"))?;
    let mut rest = &body[at + body[at..].find('{')? + 1..];
    let mut paths = Vec::new();
    while let Some(i) = rest.find(['"', '}']).filter(|i| rest[*i..].starts_with('"')) {
        let (p, r) = unquoted(&rest[i..])?;
        paths.push(p);
        rest = r;
    }
    let of = |k: u8| (k & 4 != 0, k & 2 != 0, k & 1 != 0);
    let (all, headers, source) = (0..8).map(of).find(|(a, h, s)| dense(&files_text(&paths, *a, *h, *s)) == dense(body))?;
    let files: Vec<Json> = paths.iter().map(|p| json!({ "name": file_name(p), "path": p })).collect();
    let list = paths.iter().map(|p| file_name(p)).collect::<Vec<_>>().join(", ");
    Some(Query { name: list.clone(), kind: "files".into(), source: list, options: json!({ "all": all, "headers": headers, "source": source, "files": files }), ..Default::default() })
}

pub(super) fn file_name(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_string()
}

/// The name of a code page.
pub(super) fn encoding(page: &str) -> &'static str {
    match page {
        "949" | "51949" => "euc-kr",
        "1200" => "utf-16le",
        "1201" => "utf-16be",
        "932" => "shift_jis",
        "936" | "54936" => "gbk",
        "950" => "big5",
        "1252" => "windows-1252",
        "28591" => "iso-8859-1",
        "65001" => "utf-8",
        _ => "auto",
    }
}

// ───────────────────────── queries of other programs

/// The text argument of a call like `File.Contents("…")` somewhere in an expression.
fn argument(t: &str, call: &str) -> Option<String> {
    let at = t.find(call)? + call.len();
    Some(unquoted(t[at..].trim_start().strip_prefix('(')?.trim_start())?.0)
}

/// What a field of a record says: `[Delimiter = ","]`.
fn field<'a>(t: &'a str, name: &str) -> Option<&'a str> {
    let inner = &t[t.rfind('[')? + 1..];
    split(inner.split(']').next()?, ',').into_iter().find_map(|f| f.split_once('=').filter(|(k, _)| k.trim() == name).map(|x| x.1.trim()))
}

/// The file or page a query takes its data from, when that and the headings are all there is to it.
fn plain_query(body: &str) -> Option<Query> {
    let inner = body.trim().strip_prefix("let")?;
    let parts = split(inner, ',');
    let mut q: Option<Query> = None;
    let mut headings = false;
    let mut last = String::new();
    for (i, step) in parts.iter().enumerate() {
        let (step, end) = match i + 1 == parts.len() {
            // The last one ends with `in` and the name of the result.
            true => {
                let at = step.rmatch_indices("in").find(|(i, _)| step[..*i].ends_with(char::is_whitespace) && step[i + 2..].starts_with(char::is_whitespace))?.0;
                (&step[..at], Some(step[at + 2..].trim()))
            }
            false => (*step, None),
        };
        let (name, e) = sides(step)?;
        let e = e.trim();
        let tight = dense(e);
        if let Some(q) = &mut q {
            if let Some(t) = tight.strip_prefix(&format!("{}{{", dense(&named(&last)))).and_then(|t| t.strip_suffix("}[Data]")) {
                match t.parse::<u32>() {
                    Ok(n) if q.kind == "web" => q.options["index"] = json!(n),
                    Ok(n) => q.options["sheet"] = json!(n),
                    _ if q.kind == "workbook" && tight.contains("Kind=\"Sheet\"") => {
                        let at = e.find("Item")? + 4;
                        q.options["sheet"] = json!(unquoted(e[at..].trim_start().strip_prefix('=')?.trim_start())?.0);
                    }
                    _ => return None,
                }
            } else if tight.starts_with("Table.PromoteHeaders(") && !headings {
                headings = true;
            } else if !tight.starts_with("Table.TransformColumnTypes(") {
                return None;
            }
        } else if tight.starts_with("Csv.Document(File.Contents(") {
            let path = argument(e, "File.Contents")?;
            let delimiter = match field(e, "Delimiter") {
                Some(d) => unquoted(d)?.0,
                None => ",".into(),
            };
            let page = field(e, "Encoding").unwrap_or("65001");
            q = Some(Query {
                kind: "text".into(),
                source: file_name(&path),
                options: json!({ "encoding": encoding(page), "mode": "delimited", "delimiters": delimiter, "qualifier": "\"", "merge": false, "breaks": [], "startRow": 1, "types": [], "path": path }),
                ..Default::default()
            });
        } else if tight.starts_with("Excel.Workbook(File.Contents(") {
            let path = argument(e, "File.Contents")?;
            q = Some(Query { kind: "workbook".into(), source: file_name(&path), options: json!({ "sheet": 0, "range": "", "path": path }), ..Default::default() });
        } else if tight.starts_with("Web.Page(Web.Contents(") {
            q = Some(Query { kind: "web".into(), source: argument(e, "Web.Contents")?, options: json!({ "index": 0 }), ..Default::default() });
        } else {
            return None;
        }
        if end.is_some_and(|r| r != named(&name)) {
            return None;
        }
        last = name;
    }
    q.filter(|_| headings)
}

// ───────────────────────── the part

/// Reads the blocks of the part one after the other.
fn block(d: &mut &[u8]) -> Option<Vec<u8>> {
    let n = u32::from_le_bytes(d.get(..4)?.try_into().ok()?) as usize;
    let out = d.get(4..4usize.checked_add(n)?)?.to_vec();
    *d = &d[4 + n..];
    Some(out)
}

fn unpack(data: &[u8]) -> Option<Mashup> {
    let mut d = data.get(4..)?;
    let section = ZipIn::open(&block(&mut d)?).ok()?.text("Formulas/Section1.m")?;
    let permissions = crate::util::decode_text(&block(&mut d).unwrap_or_default());
    let metadata = block(&mut d).unwrap_or_default();
    let metadata = metadata.get(4..).and_then(|mut m| block(&mut m)).map(|m| crate::util::decode_text(&m)).unwrap_or_default();
    Some(Mashup { section, permissions, metadata })
}

fn put(out: &mut Vec<u8>, d: &[u8]) {
    out.extend((d.len() as u32).to_le_bytes());
    out.extend(d);
}

fn pack(m: &Mashup) -> Result<Vec<u8>, String> {
    let mut zip = ZipOut::new();
    zip.add_text("Config/Package.xml", &format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><Package {XSD} xmlns=\"{NS}\"><Version>2.72.0.0</Version><MinVersion>1.5.3296.0</MinVersion><Culture>en-US</Culture></Package>"))?;
    zip.add_text("[Content_Types].xml", "<?xml version=\"1.0\" encoding=\"utf-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"xml\" ContentType=\"text/xml\"/><Default Extension=\"m\" ContentType=\"application/x-ms-m\"/></Types>")?;
    zip.add_text("Formulas/Section1.m", &m.section)?;
    let mut out = vec![0; 4];
    put(&mut out, &zip.finish()?);
    put(&mut out, m.permissions.as_bytes());
    // The metadata: its version, its XML, and its content (none).
    let mut meta = vec![0; 4];
    put(&mut meta, m.metadata.as_bytes());
    put(&mut meta, &[]);
    put(&mut out, &meta);
    // What ties the permissions to a user of the machine: none, so that they count as not given.
    put(&mut out, &[]);
    Ok(out)
}

/// The formulas of a workbook, read; the members this program makes are taken out of what is kept.
#[derive(Default)]
pub(super) struct Formulas {
    kept: Option<Mashup>,
    list: Vec<(String, String)>,
}

impl Formulas {
    pub(super) fn read(zip: &mut ZipIn, items: Vec<String>) -> Formulas {
        for item in items {
            let Some(text) = zip.text(&item) else { continue };
            let Ok(x) = parse_xml(&text) else { continue };
            if x.root_element().tag_name().name() != "DataMashup" {
                continue;
            }
            let b64: String = x.root_element().text().unwrap_or("").split_whitespace().collect();
            let Some(mut m) = base64::engine::general_purpose::STANDARD.decode(b64).ok().and_then(|d| unpack(&d)) else { continue };
            let all = members(&m.section);
            let list = all.iter().map(|x| (x.0.clone(), x.1.to_string())).collect();
            let ours: Vec<String> = all.iter().filter(|x| files_query(x.1).is_some()).map(|x| format!("{};", x.2)).collect();
            let left = all.len() > ours.len();
            for t in ours {
                m.section = m.section.replacen(&t, "", 1);
            }
            return Formulas { kept: Some(m).filter(|_| left), list };
        }
        Formulas::default()
    }

    /// The query a connection of another program runs.
    pub(super) fn query(&self, connection: Node) -> Option<Query> {
        let text = attr(child(connection, "dbPr")?, "connection")?;
        if !text.contains("Microsoft.Mashup.OleDb") {
            return None;
        }
        let name = text.split(';').find_map(|p| p.trim().strip_prefix("Location="))?.trim_matches('"').to_string();
        let body = &self.list.iter().find(|m| m.0 == name)?.1;
        if let Some(q) = files_query(body) {
            return Some(q);
        }
        let mut q = plain_query(body).unwrap_or_else(|| Query { kind: "mashup".into(), source: name.clone(), options: json!({}), ..Default::default() });
        q.name = name.clone();
        q.options["mashup"] = json!(name);
        Some(q)
    }

    pub(super) fn keep(self) -> Option<Mashup> {
        self.kept
    }
}

/// The formulas to be written: the kept ones and those of the queries over several files.
#[derive(Default)]
pub(super) struct Writer {
    m: Mashup,
    names: Vec<String>,
}

impl Writer {
    pub(super) fn new(doc: &crate::model::Doc) -> Writer {
        let m = crate::misc::book(doc).and_then(|b| b.mashup.clone()).unwrap_or_default();
        let names = members(&m.section).into_iter().map(|x| x.0).collect();
        Writer { m, names }
    }

    /// The name of the formula a query runs (None: the query is written as a connection of the older kind).
    pub(super) fn name(&mut self, q: &Query) -> Option<String> {
        if let Some(n) = q.options.get("mashup").and_then(Json::as_str) {
            return self.names.iter().find(|x| *x == n).cloned();
        }
        if q.kind != "files" {
            return None;
        }
        let name = (1..).map(|n| if n == 1 { "Files".to_string() } else { format!("Files{n}") }).find(|n| !self.names.iter().any(|x| x.eq_ignore_ascii_case(n)))?;
        if self.m.section.trim().is_empty() {
            self.m.section = "section Section1;\r\n".into();
        }
        let _ = write!(self.m.section, "\r\nshared {name} = {};\r\n", files_of(q));
        self.names.push(name.clone());
        Some(name)
    }

    pub(super) fn connection(name: &str) -> String {
        let place = if name.chars().all(char::is_alphanumeric) { name.to_string() } else { format!("\"{name}\"") };
        let text = format!("Provider={PROVIDER};Data Source=$Workbook$;Location={place};Extended Properties=\"\"");
        format!("<dbPr connection=\"{}\" command=\"{}\"/>", xml_escape(&text), xml_escape(&format!("SELECT * FROM [{name}]")))
    }

    pub(super) fn finish(mut self, pkg: &mut Package, wb_rels: &mut Rels) -> Result<(), String> {
        if self.names.is_empty() {
            return Ok(());
        }
        if self.m.permissions.is_empty() {
            self.m.permissions = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><PermissionList {XSD}><CanEvaluateFuturePackages>false</CanEvaluateFuturePackages><FirewallEnabled>true</FirewallEnabled></PermissionList>");
        }
        if !self.m.metadata.contains("</Items>") {
            self.m.metadata = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><LocalPackageMetadataFile {XSD}><Items><Item><ItemLocation><ItemType>AllFormulas</ItemType><ItemPath/></ItemLocation><StableEntries/></Item></Items></LocalPackageMetadataFile>");
        }
        for n in &self.names {
            // Names stand in paths there: as in an address.
            let path: String = n.bytes().map(|b| if b.is_ascii_alphanumeric() || b == b'_' { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
            let path = format!("<ItemPath>Section1/{path}</ItemPath>");
            if !self.m.metadata.contains(&path) {
                let item = format!("<Item><ItemLocation><ItemType>Formula</ItemType>{path}</ItemLocation><StableEntries><Entry Type=\"IsPrivate\" Value=\"l0\"/></StableEntries></Item></Items>");
                self.m.metadata = self.m.metadata.replacen("</Items>", &item, 1);
            }
        }
        let data = base64::engine::general_purpose::STANDARD.encode(pack(&self.m)?);
        pkg.part("customXml/item1.xml", None, &format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><DataMashup xmlns=\"{NS}\">{data}</DataMashup>"))?;
        pkg.part(
            "customXml/itemProps1.xml",
            Some("application/vnd.openxmlformats-officedocument.customXmlProperties+xml"),
            &format!("{XML_HEAD}<ds:datastoreItem ds:itemID=\"{{6B1E7C52-3D0A-4F7B-9C1E-0D0C5A11B010}}\" xmlns:ds=\"http://schemas.openxmlformats.org/officeDocument/2006/customXml\"><ds:schemaRefs><ds:schemaRef ds:uri=\"{NS}\"/></ds:schemaRefs></ds:datastoreItem>"),
        )?;
        let mut rels = Rels::default();
        rels.add("customXmlProps", "itemProps1.xml", false);
        pkg.part("customXml/_rels/item1.xml.rels", None, &rels.xml())?;
        wb_rels.add("customXml", "../customXml/item1.xml", false);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expressions_of_other_programs() {
        let section = "section Section1;\r\n\r\nshared #\"Sales; all\" = let\r\n    Source = Csv.Document(File.Contents(\"C:\\in\\a,b.csv\"),[Delimiter=\";\", Columns=3, Encoding=949, QuoteStyle=QuoteStyle.None]),\r\n    #\"Promoted Headers\" = Table.PromoteHeaders(Source, [PromoteAllScalars=true]),\r\n    #\"Changed Type\" = Table.TransformColumnTypes(#\"Promoted Headers\",{{\"A\", Int64.Type}})\r\nin\r\n    #\"Changed Type\";\r\n\r\n// a note; with a mark\r\nshared Book = let Source = Excel.Workbook(File.Contents(\"C:\\in\\b.xlsx\"), null, true), Data_Sheet = Source{[Item=\"Data 1\",Kind=\"Sheet\"]}[Data], H = Table.PromoteHeaders(Data_Sheet) in H;\r\n\r\nshared Page = let Source = Web.Page(Web.Contents(\"https://example.com/a\")), Data2 = Source{2}[Data], H = Table.PromoteHeaders(Data2) in H;\r\nshared Hard = let Source = Sql.Database(\"a\", \"b\") in Source;\r\nshared Less = let Source = Csv.Document(File.Contents(\"a.csv\")), H = Table.PromoteHeaders(Source), F = Table.SelectRows(H, each [a] > 1) in F;";
        let m = members(section);
        assert_eq!(m.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["Sales; all", "Book", "Page", "Hard", "Less"]);
        let q = plain_query(m[0].1).unwrap();
        assert_eq!((q.kind.as_str(), q.source.as_str(), &q.options["delimiters"], &q.options["encoding"]), ("text", "a,b.csv", &json!(";"), &json!("euc-kr")));
        let q = plain_query(m[1].1).unwrap();
        assert_eq!((q.kind.as_str(), &q.options["sheet"], &q.options["path"]), ("workbook", &json!("Data 1"), &json!("C:\\in\\b.xlsx")));
        let q = plain_query(m[2].1).unwrap();
        assert_eq!((q.kind.as_str(), q.source.as_str(), &q.options["index"]), ("web", "https://example.com/a", &json!(2)));
        assert!(plain_query(m[3].1).is_none() && plain_query(m[4].1).is_none());
    }

    #[test]
    fn texts_and_several_files() {
        for t in ["a\"b", "x#(tab)y", "\t\r\n", "C:\\a\\#1.csv", "가,나}"] {
            assert_eq!(unquoted(&quoted(t)), Some((t.to_string(), "")), "{t}");
        }
        let paths = ["C:\\in\\가}.xlsx".to_string(), "/home/a, \"b\".csv".to_string()];
        for k in 0..8 {
            let q = files_query(&files_text(&paths, k & 4 != 0, k & 2 != 0, k & 1 != 0)).unwrap();
            assert_eq!((flag(&q, "all"), flag(&q, "headers"), flag(&q, "source")), (k & 4 != 0, k & 2 != 0, k & 1 != 0));
            assert_eq!((q.options["files"][0]["path"].as_str(), q.options["files"][1]["name"].as_str()), (Some(paths[0].as_str()), Some("a, \"b\".csv")));
        }
        assert!(files_query("let Files = {\"a\"} in Files").is_none());
    }
}
