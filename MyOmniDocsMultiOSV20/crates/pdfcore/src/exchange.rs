//! Form data and notes as files of their own: FDF, XFDF, CSV, tab separated text and JSON.

use crate::annot;
use crate::content::{color_hex, n, parse_color};
use crate::forms::{self, Field};
use crate::obj::{decode_text, name, nums, text, write_keyed, Dict, Model, Obj};
use crate::xml::{self, esc, Node};
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;

fn value_list(m: &Model, f: &Field) -> Vec<String> {
    match forms::inherited(m, f.obj, "V") {
        Some(Obj::Str(s)) => vec![decode_text(s)],
        Some(Obj::Name(x)) => vec![String::from_utf8_lossy(x).into_owned()],
        Some(Obj::Array(a)) => a.iter().filter_map(|x| m.resolve(x).as_str_bytes().map(decode_text)).collect(),
        _ => vec![if matches!(f.kind, "checkbox" | "radio") { "Off".into() } else { String::new() }],
    }
}

fn with_values(m: &Model) -> Vec<Field> {
    forms::fields(m).into_iter().filter(|f| !matches!(f.kind, "push" | "signature")).collect()
}

/// A file of the FDF kind around the given dictionary.
fn fdf(mut m: Model, body: Dict) -> Vec<u8> {
    let root = m.add(Dict::new().with("FDF", body));
    let mut live: BTreeSet<u32> = BTreeSet::new();
    let mut stack = vec![root];
    while let Some(i) = stack.pop() {
        if live.insert(i) {
            if let Some(o) = m.get(i) {
                crate::obj::collect_refs(o, &mut stack);
            }
        }
    }
    let mut out = b"%FDF-1.2\n%\xE2\xE3\xCF\xD3\n".to_vec();
    for &i in &live {
        out.extend_from_slice(format!("{i} 0 obj\n").as_bytes());
        write_keyed(&mut out, m.get(i).unwrap_or(&Obj::Null), &live);
        out.extend_from_slice(b"\nendobj\n");
    }
    out.extend_from_slice(format!("trailer\n<</Root {root} 0 R>>\n%%EOF\n").as_bytes());
    out
}

fn cell(s: &str, sep: char) -> String {
    if sep == '\t' {
        s.replace(['\t', '\n', '\r'], " ")
    } else if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<xfdf xmlns=\"http://ns.adobe.com/xfdf/\" xml:space=\"preserve\">\n";

/// `pdf.dataExport { what: "fields" | "notes", format, pages?, ids? }`: the file's bytes.
pub fn export(m: &Model, v: &Value, file: &str) -> Result<Vec<u8>, String> {
    let format = v.get("format").and_then(|x| x.as_str()).unwrap_or("xfdf");
    if v.get("what").and_then(|x| x.as_str()) == Some("notes") {
        export_notes(m, v, format, file)
    } else {
        export_fields(m, format, file)
    }
}

fn export_notes(m: &Model, v: &Value, format: &str, file: &str) -> Result<Vec<u8>, String> {
    let only: Option<Vec<&str>> = v.get("ids").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str()).collect());
    let mut list: Vec<(usize, u32, Value)> = Vec::new();
    for p in crate::edit::pages_arg(m, v, "pages")? {
        for a in annot::read(m, p) {
            let id = a["id"].as_str().unwrap_or("");
            if only.as_ref().is_some_and(|o| !o.contains(&id)) || a["type"] == "link" {
                continue;
            }
            if let Some((_, o)) = annot::find(m, id) {
                list.push((p, o, a));
            }
        }
    }
    match format {
        "fdf" => {
            let mut to = Model::default();
            let refs = Obj::Array(list.iter().map(|x| Obj::Ref(x.1)).collect());
            let refs = crate::edit::copy_value(&mut to, m, &refs);
            for (o, (p, _, a)) in refs.as_array().into_iter().flatten().zip(&list) {
                let Some(d) = o.as_ref_id().and_then(|i| to.dict_mut(i)) else { continue };
                for k in ["P", "Parent", "Popup", "StructParent"] {
                    d.remove(k);
                }
                d.set("NM", text(a["id"].as_str().unwrap_or("")));
                d.set("Page", *p as i64);
            }
            Ok(fdf(to, Dict::new().with("F", text(file)).with("Annots", refs)))
        }
        "xfdf" => {
            let mut o = format!("{HEAD}<f href=\"{}\"/>\n<annots>\n", esc(file));
            for (p, obj, a) in &list {
                o += &note_xml(m, *p, *obj, a);
            }
            Ok((o + "</annots>\n</xfdf>\n").into_bytes())
        }
        "json" => Ok(serde_json::to_string_pretty(&list.iter().map(|x| &x.2).collect::<Vec<_>>()).unwrap_or_default().into_bytes()),
        "csv" => {
            let mut o = String::from("\u{feff}page,type,author,modified,state,contents\r\n");
            for (p, _, a) in &list {
                let g = |k: &str| cell(a[k].as_str().unwrap_or(""), ',');
                o += &format!("{},{},{},{},{},{}\r\n", p + 1, g("type"), g("author"), g("modified"), g("state"), g("contents"));
            }
            Ok(o.into_bytes())
        }
        f => Err(format!("unknown format: {f}")),
    }
}

/// Field names with dots as nested elements.
#[derive(Default)]
struct Tree(Vec<(String, Vec<String>, Tree)>);

impl Tree {
    fn put(&self, o: &mut String) {
        for (nm, v, kids) in &self.0 {
            *o += &format!("<field name=\"{}\">", esc(nm));
            for x in v {
                *o += &format!("<value>{}</value>", xml::body(x));
            }
            kids.put(o);
            *o += "</field>\n";
        }
    }
}

fn export_fields(m: &Model, format: &str, file: &str) -> Result<Vec<u8>, String> {
    let fields = with_values(m);
    match format {
        "fdf" => {
            let list: Vec<Obj> = fields
                .iter()
                .map(|f| {
                    let vals = value_list(m, f);
                    let v = match f.kind {
                        "checkbox" | "radio" => name(&vals[0]),
                        _ if vals.len() == 1 => text(&vals[0]),
                        _ => Obj::Array(vals.iter().map(|s| text(s)).collect()),
                    };
                    Obj::Dict(Dict::new().with("T", text(&f.name)).with("V", v))
                })
                .collect();
            Ok(fdf(Model::default(), Dict::new().with("F", text(file)).with("Fields", list)))
        }
        "xfdf" => {
            let mut t = Tree::default();
            for f in &fields {
                let mut at = &mut t;
                let parts: Vec<&str> = f.name.split('.').collect();
                for (i, p) in parts.iter().enumerate() {
                    let k = match at.0.iter().position(|x| x.0 == *p) {
                        Some(k) => k,
                        None => {
                            at.0.push((p.to_string(), Vec::new(), Tree::default()));
                            at.0.len() - 1
                        }
                    };
                    if i + 1 == parts.len() {
                        at.0[k].1 = value_list(m, f);
                    }
                    at = &mut at.0[k].2;
                }
            }
            let mut o = format!("{HEAD}<f href=\"{}\"/>\n<fields>\n", esc(file));
            t.put(&mut o);
            Ok((o + "</fields>\n</xfdf>\n").into_bytes())
        }
        "json" => {
            let one = |f: &Field| {
                let v = value_list(m, f);
                if v.len() == 1 { json!(v[0]) } else { json!(v) }
            };
            let o: Map<String, Value> = fields.iter().map(|f| (f.name.clone(), one(f))).collect();
            Ok(serde_json::to_string_pretty(&o).unwrap_or_default().into_bytes())
        }
        "csv" | "txt" => {
            let sep = if format == "csv" { ',' } else { '\t' };
            let row = |v: Vec<String>| v.iter().map(|s| cell(s, sep)).collect::<Vec<_>>().join(&sep.to_string()) + "\r\n";
            Ok(format!("\u{feff}{}{}", row(fields.iter().map(|f| f.name.clone()).collect()), row(fields.iter().map(|f| value_list(m, f).join(";")).collect())).into_bytes())
        }
        f => Err(format!("unknown format: {f}")),
    }
}

// ───────────────────────── notes as XFDF

const KINDS: [(&str, &str); 14] = [
    ("highlight", "Highlight"),
    ("underline", "Underline"),
    ("strikeout", "StrikeOut"),
    ("squiggly", "Squiggly"),
    ("text", "Text"),
    ("freetext", "FreeText"),
    ("ink", "Ink"),
    ("square", "Square"),
    ("circle", "Circle"),
    ("line", "Line"),
    ("stamp", "Stamp"),
    ("polygon", "Polygon"),
    ("polyline", "PolyLine"),
    ("caret", "Caret"),
];
const FLAGS: [(i64, &str); 8] = [(1, "invisible"), (2, "hidden"), (4, "print"), (8, "nozoom"), (16, "norotate"), (32, "noview"), (64, "readonly"), (128, "locked")];

fn pairs(v: &[f64], sep: &str) -> String {
    v.chunks(2).map(|p| p.iter().map(|x| n(*x)).collect::<Vec<_>>().join(",")).collect::<Vec<_>>().join(sep)
}

fn joined(v: &[f64]) -> String {
    v.iter().map(|x| n(*x)).collect::<Vec<_>>().join(",")
}

fn note_xml(m: &Model, page: usize, obj: u32, a: &Value) -> String {
    let Some(d) = m.dict(obj) else { return String::new() };
    let sub = d.name("Subtype").map(|s| String::from_utf8_lossy(s).into_owned()).unwrap_or_default();
    let Some((tag, _)) = KINDS.iter().find(|l| l.1 == sub) else { return String::new() };
    let list = |k: &str| -> Vec<f64> { m.rarray(d.get(k)).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default() };
    let s = |k: &str| d.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
    let rgb = |k: &str| {
        let v = list(k);
        match v.len() {
            1 => color_hex([v[0]; 3]),
            3 => color_hex([v[0], v[1], v[2]]),
            _ => String::new(),
        }
    };
    let mut at: Vec<(&str, String)> = vec![
        ("rect", joined(&list("Rect"))),
        ("color", rgb("C")),
        ("interior-color", rgb("IC")),
        ("name", a["id"].as_str().unwrap_or("").into()),
        ("title", s("T")),
        ("subject", s("Subj")),
        ("date", s("M")),
        ("creationdate", s("CreationDate")),
        ("state", s("State")),
        ("statemodel", s("StateModel")),
        ("coords", joined(&list("QuadPoints"))),
        ("icon", d.name("Name").map(|x| String::from_utf8_lossy(x).into_owned()).unwrap_or_default()),
        ("callout", joined(&list("CL"))),
    ];
    if let Some(v) = m.rnum(d.get("CA")).filter(|v| *v < 1.0) {
        at.push(("opacity", n(v)));
    }
    let fl = m.rnum(d.get("F")).unwrap_or(4.0) as i64;
    at.push(("flags", FLAGS.iter().filter(|f| fl & f.0 != 0).map(|f| f.1).collect::<Vec<_>>().join(",")));
    if let Some(r) = a["replyTo"].as_str() {
        at.push(("inreplyto", r.into()));
        at.push(("replyType", if a["group"] == true { "group".into() } else { "reply".into() }));
    }
    if let Some(w) = a["width"].as_f64() {
        at.push(("width", n(w)));
    }
    if a["cloud"] == true {
        at.push(("style", "cloudy".into()));
    } else if let Some(x) = a["dash"].as_array() {
        at.push(("style", "dash".into()));
        at.push(("dashes", joined(&x.iter().filter_map(|x| x.as_f64()).collect::<Vec<_>>())));
    }
    if let Some(e) = a["ends"].as_array() {
        at.push(("head", e[0].as_str().unwrap_or("None").into()));
        at.push(("tail", e[1].as_str().unwrap_or("None").into()));
    }
    let l = list("L");
    if l.len() == 4 {
        at.push(("start", joined(&l[..2])));
        at.push(("end", joined(&l[2..])));
    }
    if let Some(q) = m.rnum(d.get("Q")).filter(|q| *q > 0.0) {
        at.push(("justification", if q == 1.0 { "centered".into() } else { "right".into() }));
    }
    let mut o = format!("<{tag} page=\"{page}\"");
    for (k, v) in at.iter().filter(|x| !x.1.is_empty()) {
        o += &format!(" {k}=\"{}\"", esc(v));
    }
    o += ">";
    let c = s("Contents");
    if !c.is_empty() {
        o += &format!("<contents>{}</contents>", xml::body(&c));
    }
    let da = s("DA");
    if !da.is_empty() {
        o += &format!("<defaultappearance>{}</defaultappearance>", xml::body(&da));
    }
    let v = list("Vertices");
    if !v.is_empty() {
        o += &format!("<vertices>{}</vertices>", pairs(&v, ";"));
    }
    if let Some(ink) = m.rarray(d.get("InkList")) {
        o += "<inklist>";
        for g in ink {
            let p: Vec<f64> = m.rarray(Some(g)).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default();
            o += &format!("<gesture>{}</gesture>", pairs(&p, ";"));
        }
        o += "</inklist>";
    }
    // A stamp is its picture: without it other programs show an empty frame.
    if sub == "Stamp" {
        o += &crate::looks::write(m, d);
    }
    o + &format!("</{tag}>\n")
}

/// A note of a file: page, dictionary, the note it answers.
type Note = (usize, Dict, Option<String>);

fn note_dict(x: &Node, from: &mut Model) -> Option<Note> {
    let sub = KINDS.iter().find(|l| x.tag.eq_ignore_ascii_case(l.0))?.1;
    let list = |s: &str| -> Vec<f64> { s.split([',', ';', ' ', '\n', '\t']).filter_map(|t| t.trim().parse().ok()).collect() };
    let rect = list(x.attr("rect")?);
    if rect.len() != 4 {
        return None;
    }
    let mut d = Dict::new().with("Type", name("Annot")).with("Subtype", name(sub)).with("Rect", nums(&rect));
    if let Some(ap) = crate::looks::read(from, x, [rect[0], rect[1], rect[2], rect[3]]) {
        d.set("AP", ap);
    }
    for (k, key) in [("color", "C"), ("interior-color", "IC")] {
        if let Some(c) = x.attr(k).and_then(parse_color) {
            d.set(key, nums(&c));
        }
    }
    for (k, key) in [("title", "T"), ("subject", "Subj"), ("name", "NM"), ("state", "State"), ("statemodel", "StateModel"), ("date", "M"), ("creationdate", "CreationDate")] {
        if let Some(t) = x.attr(k).filter(|t| !t.is_empty()) {
            d.set(key, text(t));
        }
    }
    if let Some(v) = x.num("opacity") {
        d.set("CA", v.clamp(0.0, 1.0));
    }
    let fl = x.attr("flags").map_or(4, |f| f.split(',').filter_map(|t| FLAGS.iter().find(|x| x.1 == t.trim())).map(|x| x.0).sum::<i64>());
    d.set("F", fl);
    if let Some(i) = x.attr("icon").filter(|i| !i.is_empty()) {
        d.set("Name", name(i));
    }
    if let Some(c) = x.attr("coords") {
        d.set("QuadPoints", nums(&list(c)));
    }
    let mut bs = Dict::new();
    if let Some(w) = x.num("width") {
        bs.set("W", w.clamp(0.0, 100.0));
    }
    match x.attr("style") {
        Some("dash") => {
            bs.set("S", name("D"));
            bs.set("D", nums(&x.attr("dashes").map(list).filter(|l| !l.is_empty()).unwrap_or_else(|| vec![3.0])));
        }
        Some("cloudy") => d.set("BE", Dict::new().with("S", name("C")).with("I", 1)),
        _ => {}
    }
    if !bs.0.is_empty() {
        d.set("BS", bs);
    }
    if x.attr("head").is_some() || x.attr("tail").is_some() {
        d.set("LE", Obj::Array(vec![name(x.attr("head").unwrap_or("None")), name(x.attr("tail").unwrap_or("None"))]));
    }
    if let (Some(a), Some(b)) = (x.attr("start"), x.attr("end")) {
        let mut l = list(a);
        l.extend(list(b));
        if l.len() == 4 {
            d.set("L", nums(&l));
        }
    }
    match x.attr("justification") {
        Some("centered") => d.set("Q", 1),
        Some("right") => d.set("Q", 2),
        _ => {}
    }
    if let Some(c) = x.attr("callout") {
        d.set("CL", nums(&list(c)));
    }
    let said = x.kid("contents").map(|c| c.all()).filter(|t| !t.is_empty()).or_else(|| x.kid("contents-richtext").map(|c| c.all().trim().to_string()));
    if let Some(t) = said {
        d.set("Contents", text(&t));
    }
    if let Some(t) = x.kid("defaultappearance") {
        d.set("DA", Obj::Str(t.all().into_bytes()));
    }
    if let Some(t) = x.kid("vertices") {
        d.set("Vertices", nums(&list(&t.all())));
    }
    if let Some(t) = x.kid("inklist") {
        d.set("InkList", Obj::Array(t.kids.iter().map(|g| nums(&list(&g.all()))).collect()));
    }
    if x.attr("replyType") == Some("group") {
        d.set("RT", name("Group"));
    }
    Some((x.num("page").unwrap_or(0.0).max(0.0) as usize, d, x.attr("inreplyto").map(String::from)))
}

// ───────────────────────── reading

/// What a data file holds.
#[derive(Default)]
pub struct Data {
    values: Vec<(String, Value)>,
    notes: Vec<Note>,
    /// The objects the notes refer to.
    from: Model,
    /// Rows of a table of values (one form each).
    rows: usize,
}

fn table(s: &str, sep: char) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let (mut row, mut cell, mut q) = (Vec::new(), String::new(), false);
    let mut c = s.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(x) = c.next() {
        match x {
            '"' if q && c.peek() == Some(&'"') => {
                c.next();
                cell.push('"');
            }
            '"' if q => q = false,
            '"' if cell.is_empty() => q = true,
            x if x == sep && !q => row.push(std::mem::take(&mut cell)),
            '\r' if !q => {}
            '\n' if !q => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            x => cell.push(x),
        }
    }
    row.push(cell);
    rows.push(row);
    rows.retain(|r| r.len() > 1 || !r[0].is_empty());
    rows
}

fn fdf_fields(m: &Model, list: Option<&Obj>, pre: &str, out: &mut Vec<(String, Value)>, depth: u32) {
    for f in m.rarray(list).into_iter().flatten().filter_map(|o| m.rdict(o)) {
        let t = f.get("T").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
        let nm = if pre.is_empty() { t } else { format!("{pre}.{t}") };
        match f.get("V").map(|o| m.resolve(o)) {
            Some(Obj::Str(s)) => out.push((nm.clone(), json!(decode_text(s)))),
            Some(Obj::Name(s)) => out.push((nm.clone(), json!(String::from_utf8_lossy(s)))),
            Some(Obj::Array(a)) => out.push((nm.clone(), json!(a.iter().filter_map(|x| m.resolve(x).as_str_bytes().map(decode_text)).collect::<Vec<_>>()))),
            _ => {}
        }
        if depth < 24 {
            fdf_fields(m, f.get("Kids"), &nm, out, depth + 1);
        }
    }
}

fn xml_fields(x: &Node, pre: &str, out: &mut Vec<(String, Value)>) {
    for f in x.kids.iter().filter(|k| k.tag.eq_ignore_ascii_case("field")) {
        let t = f.attr("name").unwrap_or("");
        let nm = if pre.is_empty() { t.to_string() } else { format!("{pre}.{t}") };
        let v: Vec<String> = f.kids.iter().filter(|k| matches!(k.tag.as_str(), "value" | "value-richtext")).map(|k| k.all()).collect();
        match v.len() {
            0 => {}
            1 => out.push((nm.clone(), json!(v[0]))),
            _ => out.push((nm.clone(), json!(v))),
        }
        xml_fields(f, &nm, out);
    }
}

pub fn read(bytes: &[u8], row: usize) -> Result<Data, String> {
    const NONE: &str = "the file holds no data";
    let mut out = Data::default();
    if bytes.windows(5).take(1024).any(|w| w == b"%FDF-") {
        let (m, trailer) = crate::raw::model(bytes);
        let root = trailer.get("Root").and_then(|r| m.rdict(r)).or_else(|| m.objs.values().filter_map(|o| o.as_dict()).find(|d| d.contains("FDF"))).ok_or(NONE)?;
        let f = root.get("FDF").and_then(|o| m.rdict(o)).ok_or(NONE)?;
        fdf_fields(&m, f.get("Fields"), "", &mut out.values, 0);
        for o in m.rarray(f.get("Annots")).into_iter().flatten() {
            let Some(d) = m.rdict(o) else { continue };
            let reply = d.get("IRT").map(|o| m.resolve(o)).and_then(|o| match o {
                Obj::Str(s) => Some(decode_text(s)),
                o => o.as_dict()?.get("NM").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text),
            });
            let mut d = d.clone();
            let page = d.get("Page").and_then(|o| o.as_f64()).unwrap_or(0.0).max(0.0) as usize;
            for k in ["Page", "IRT", "Popup", "P", "Parent"] {
                d.remove(k);
            }
            out.notes.push((page, d, reply));
        }
        out.from = m;
        return Ok(out);
    }
    let s = match bytes {
        [0xff, 0xfe, r @ ..] => String::from_utf16_lossy(&r.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()),
        b => String::from_utf8_lossy(b).into_owned(),
    };
    let head = s.trim_start_matches('\u{feff}').trim_start();
    if head.starts_with('<') {
        let x = xml::read(head)?;
        if let Some(f) = x.kid("fields") {
            xml_fields(f, "", &mut out.values);
        } else if !x.tag.eq_ignore_ascii_case("xfdf") {
            // Plain XML: elements named as the fields.
            out.values = x.kids.iter().filter(|k| k.kids.is_empty()).map(|k| (k.tag.clone(), json!(k.text))).collect();
        }
        if let Some(a) = x.kid("annots") {
            out.notes = a.kids.iter().filter_map(|k| note_dict(k, &mut out.from)).collect();
        }
        return Ok(out);
    }
    if head.starts_with('{') {
        let v: Map<String, Value> = serde_json::from_str(head).map_err(|_| "the file cannot be read")?;
        out.values = v.into_iter().collect();
        return Ok(out);
    }
    let sep = if head.lines().next().is_some_and(|l| l.contains('\t')) { '\t' } else { ',' };
    let rows = table(&s, sep);
    if rows.len() < 2 {
        return Err(NONE.into());
    }
    out.rows = rows.len() - 1;
    let r = &rows[row.min(out.rows - 1) + 1];
    out.values = rows[0].iter().cloned().zip(r.iter().map(|x| json!(x))).collect();
    Ok(out)
}

/// The value as field `f` takes it: lists from one text, names of states as they are called here.
fn fitted(m: &Model, f: &Field, v: &Value) -> Value {
    let s = v.as_str().unwrap_or("");
    match f.kind {
        "list" if s.contains(';') => json!(s.split(';').collect::<Vec<_>>()),
        "checkbox" => {
            let on = f.widgets.first().and_then(|&w| forms::on_state(m, w)).unwrap_or_else(|| "Yes".into());
            json!(v.as_bool().unwrap_or(s == on || matches!(s.to_ascii_lowercase().as_str(), "yes" | "on" | "true" | "1" | "x")))
        }
        "text" | "combo" if v.is_array() => json!(v[0].as_str().unwrap_or("")),
        _ => v.clone(),
    }
}

/// What a data file would change: `{ values, unknown, notes, elsewhere, rows }`.
pub fn preview(m: &Model, d: &Data) -> Value {
    let names: std::collections::HashSet<String> = with_values(m).into_iter().map(|f| f.name).collect();
    let (hit, miss): (Vec<_>, Vec<_>) = d.values.iter().partition(|v| names.contains(&v.0));
    json!({
        "values": hit.into_iter().cloned().collect::<Map<String, Value>>(),
        "unknown": miss.into_iter().map(|v| &v.0).collect::<Vec<_>>(),
        "notes": d.notes.iter().filter(|x| x.0 < m.pages.len()).count(),
        "elsewhere": d.notes.iter().filter(|x| x.0 >= m.pages.len()).count(),
        "rows": d.rows,
    })
}

/// `importData { data, row?, fields?, notes? }`: values into the fields with their names, notes onto
/// their pages; a note that is here already (the same name) is replaced.
pub fn import(m: &mut Model, v: &Value) -> Result<(), String> {
    let bytes = crate::api::decode_b64(v.get("data").and_then(|x| x.as_str()).ok_or("importData.data missing")?)?;
    let data = read(&bytes, v.get("row").and_then(|x| x.as_u64()).unwrap_or(0) as usize)?;
    let on = |k: &str| v.get(k).and_then(|x| x.as_bool()).unwrap_or(true);
    if on("fields") {
        let mut vals = Map::new();
        for f in with_values(m) {
            if let Some(x) = data.values.iter().find(|x| x.0 == f.name) {
                vals.insert(f.name.clone(), fitted(m, &f, &x.1));
            }
        }
        if !vals.is_empty() {
            forms::set_fields(m, &json!({ "values": vals }))?;
        }
    }
    if !on("notes") {
        return Ok(());
    }
    let mut replies = Vec::new();
    for (p, d, reply) in data.notes {
        let Some(&page) = m.pages.get(p) else { continue };
        let Obj::Dict(mut d) = crate::edit::copy_value(m, &data.from, &Obj::Dict(d)) else { continue };
        d.set("P", Obj::Ref(page));
        let id = d.get("NM").and_then(|o| o.as_str_bytes()).map(decode_text).filter(|s| !s.is_empty());
        let obj = match id.as_deref().and_then(|i| annot::find(m, i)) {
            Some((op, o)) => {
                if op != p {
                    annot::detach(m, op, o);
                    forms::attach_widget(m, p, o);
                }
                m.objs.insert(o, Obj::Dict(d));
                o
            }
            None => {
                let o = m.alloc();
                if id.is_none() {
                    d.set("NM", text(&format!("annot-{o}")));
                }
                m.objs.insert(o, Obj::Dict(d));
                forms::attach_widget(m, p, o);
                o
            }
        };
        if let Some(r) = reply {
            replies.push((obj, r));
        } else if m.dict(obj).is_some_and(|d| !d.contains("AP")) {
            // No look came with it: it gets ours.
            let mine = annot::read(m, p).into_iter().find(|a| annot::find(m, a["id"].as_str().unwrap_or("")).is_some_and(|f| f.1 == obj));
            if let Some(a) = mine {
                annot::update(m, &a)?;
            }
        }
    }
    for (o, r) in replies {
        if let Some((_, to)) = annot::find(m, &r) {
            if let Some(d) = m.dict_mut(o) {
                d.set("IRT", Obj::Ref(to));
            }
        }
    }
    Ok(())
}

/// `pdf.dataCollect { files: [{ name, data }] }`: the data files of many filled forms (or the forms
/// themselves) as one table, a row each.
pub fn collect(v: &Value) -> Result<Value, String> {
    let mut heads: Vec<String> = Vec::new();
    let mut rows: Vec<(String, Vec<(String, String)>)> = Vec::new();
    for f in v.get("files").and_then(|f| f.as_array()).ok_or("files missing")? {
        let nm = f["name"].as_str().unwrap_or("").to_string();
        let bytes = crate::api::decode_b64(f["data"].as_str().unwrap_or(""))?;
        let vals: Vec<(String, Value)> = if bytes.windows(5).take(1024).any(|w| w == b"%PDF-") {
            let m = crate::api::load_model(&bytes).map_err(|e| format!("{nm}: {e}"))?;
            with_values(&m).iter().map(|f| (f.name.clone(), json!(value_list(&m, f)))).collect()
        } else {
            read(&bytes, 0).map_err(|e| format!("{nm}: {e}"))?.values
        };
        let flat = |v: &Value| match v {
            Value::String(s) => s.clone(),
            Value::Array(a) => a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(";"),
            Value::Null => String::new(),
            o => o.to_string(),
        };
        let vals: Vec<(String, String)> = vals.iter().map(|(k, v)| (k.clone(), flat(v))).collect();
        for (k, _) in &vals {
            if !heads.contains(k) {
                heads.push(k.clone());
            }
        }
        rows.push((nm, vals));
    }
    let mut out = String::from("\u{feff}file");
    for h in &heads {
        out.push(',');
        out += &cell(h, ',');
    }
    out += "\r\n";
    for (nm, vals) in &rows {
        out += &cell(nm, ',');
        for h in &heads {
            out.push(',');
            out += &vals.iter().find(|v| v.0 == *h).map(|v| cell(&v.1, ',')).unwrap_or_default();
        }
        out += "\r\n";
    }
    Ok(json!({ "csv": out, "rows": rows.len(), "fields": heads.len() }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn tables_of_values() {
        assert_eq!(super::table("a,\"b \"\"q\"\"\nx\"\r\n1,2\r\n", ','), vec![vec!["a", "b \"q\"\nx"], vec!["1", "2"]]);
    }
}
