//! XML maps: the elements of a schema (an XSD file, or a sample XML file whose shape is taken as the schema)
//! tied to cells. Data files of that schema are read into the mapped cells and the cells are written out as
//! such a file again. A map lives in the workbook (`BookMisc::xml_maps`).
//!
//! Paths are written `/root/item/name`, an attribute `/root/item/@id`. An element that may occur more than
//! once is `repeating`; a link to an element inside a repeating one is a list: its cell is the heading and the
//! records go into the rows below it.

use crate::model::Doc;
use crate::ops::Effects;
use crate::util::{attr, parse_xml, xml_escape, Node};
use crate::value::Value;
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::fmt::Write as _;

type Res<T> = Result<T, String>;

/// One element (or attribute) of a map's schema, in document order.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlElem {
    pub path: String,
    pub name: String,
    #[serde(default)]
    pub depth: u32,
    /// May occur more than once under its parent.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repeating: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub attribute: bool,
    /// Holds text (no child elements).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub leaf: bool,
    /// string | number | date | boolean
    #[serde(rename = "type", default)]
    pub kind: String,
}

/// An element tied to a cell.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlLink {
    pub path: String,
    /// The sheet's name.
    pub sheet: String,
    pub r: u32,
    pub c: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlMap {
    pub name: String,
    pub root: String,
    #[serde(default)]
    pub elements: Vec<XmlElem>,
    #[serde(default)]
    pub links: Vec<XmlLink>,
    /// The namespace of the root element, written back on export.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub namespace: String,
}

impl XmlMap {
    fn elem(&self, path: &str) -> Option<&XmlElem> {
        self.elements.iter().find(|e| e.path == path)
    }
    /// The innermost repeating element that is `path` or holds it.
    pub fn record_of(&self, path: &str) -> Option<String> {
        let mut best: Option<&str> = None;
        for e in self.elements.iter().filter(|e| e.repeating) {
            if (path == e.path || path.starts_with(&format!("{}/", e.path))) && best.is_none_or(|b| e.path.len() > b.len()) {
                best = Some(&e.path);
            }
        }
        best.map(String::from)
    }
    fn order(&self, path: &str) -> usize {
        self.elements.iter().position(|e| e.path == path).unwrap_or(usize::MAX)
    }
}

// ───────────────────────── reading a schema

fn is_xsd(n: Node, name: &str) -> bool {
    n.is_element() && n.tag_name().name() == name
}

fn strip_prefix(s: &str) -> &str {
    s.rsplit(':').next().unwrap_or(s)
}

fn simple_kind(t: &str) -> &'static str {
    match strip_prefix(t) {
        "int" | "integer" | "decimal" | "double" | "float" | "long" | "short" | "byte" | "positiveInteger" | "nonNegativeInteger" | "negativeInteger" | "nonPositiveInteger" | "unsignedInt" | "unsignedLong" | "unsignedShort" | "unsignedByte" => "number",
        "date" | "dateTime" | "time" => "date",
        "boolean" => "boolean",
        _ => "string",
    }
}

struct Xsd<'a, 'i> {
    elements: Vec<Node<'a, 'i>>,
    types: Vec<Node<'a, 'i>>,
    out: Vec<XmlElem>,
}

impl<'a, 'i> Xsd<'a, 'i> {
    fn named(list: &[Node<'a, 'i>], name: &str) -> Option<Node<'a, 'i>> {
        list.iter().copied().find(|n| attr(*n, "name") == Some(strip_prefix(name)))
    }

    /// An element declaration (maybe a `ref`) at `parent`/name.
    fn element(&mut self, decl: Node<'a, 'i>, parent: &str, depth: u32, many: bool) {
        if depth > 24 {
            return;
        }
        let decl = match attr(decl, "ref") {
            Some(r) => match Self::named(&self.elements, r) {
                Some(d) => d,
                None => return,
            },
            None => decl,
        };
        let Some(name) = attr(decl, "name") else { return };
        let path = format!("{parent}/{name}");
        let repeating = many || attr(decl, "maxOccurs").is_some_and(|m| m == "unbounded" || m.parse::<u32>().is_ok_and(|n| n > 1));
        let complex = decl.children().find(|c| is_xsd(*c, "complexType")).or_else(|| attr(decl, "type").and_then(|t| Self::named(&self.types, t)));
        let at = self.out.len();
        self.out.push(XmlElem { path: path.clone(), name: name.into(), depth, repeating, attribute: false, leaf: complex.is_none(), kind: simple_kind(attr(decl, "type").unwrap_or("string")).into() });
        if let Some(ct) = complex {
            let before = self.out.len();
            self.complex(ct, &path, depth + 1);
            // A type with text content and attributes only.
            if self.out[before..].iter().all(|e| e.attribute) {
                self.out[at].leaf = true;
            }
        }
    }

    fn complex(&mut self, ct: Node<'a, 'i>, path: &str, depth: u32) {
        for c in ct.children().filter(Node::is_element) {
            match c.tag_name().name() {
                "sequence" | "choice" | "all" => self.group(c, path, depth, false),
                "attribute" => self.attribute(c, path, depth),
                "simpleContent" | "complexContent" => {
                    for x in c.children().filter(|x| is_xsd(*x, "extension") || is_xsd(*x, "restriction")) {
                        if let Some(base) = attr(x, "base").and_then(|b| Self::named(&self.types, b)) {
                            self.complex(base, path, depth);
                        }
                        self.complex(x, path, depth);
                    }
                }
                _ => {}
            }
        }
    }

    fn group(&mut self, g: Node<'a, 'i>, path: &str, depth: u32, many: bool) {
        let many = many || attr(g, "maxOccurs").is_some_and(|m| m == "unbounded" || m.parse::<u32>().is_ok_and(|n| n > 1));
        for c in g.children().filter(Node::is_element) {
            match c.tag_name().name() {
                "element" => self.element(c, path, depth, many),
                "sequence" | "choice" | "all" => self.group(c, path, depth, many),
                _ => {}
            }
        }
    }

    fn attribute(&mut self, a: Node<'a, 'i>, path: &str, depth: u32) {
        let Some(name) = attr(a, "name").or_else(|| attr(a, "ref").map(strip_prefix)) else { return };
        self.out.push(XmlElem { path: format!("{path}/@{name}"), name: name.into(), depth, repeating: false, attribute: true, leaf: true, kind: simple_kind(attr(a, "type").unwrap_or("string")).into() });
    }
}

/// The shape of a sample file: an element seen twice under one parent repeats.
fn sample(n: Node, path: &str, depth: u32, out: &mut Vec<XmlElem>) {
    let mut names: Vec<(&str, usize)> = Vec::new();
    for c in n.children().filter(Node::is_element) {
        let name = c.tag_name().name();
        match names.iter_mut().find(|x| x.0 == name) {
            Some(x) => x.1 += 1,
            None => names.push((name, 1)),
        }
    }
    for a in n.attributes() {
        let p = format!("{path}/@{}", a.name());
        if !out.iter().any(|e| e.path == p) {
            out.push(XmlElem { path: p, name: a.name().into(), depth, repeating: false, attribute: true, leaf: true, kind: guess(a.value()).into() });
        }
    }
    for c in n.children().filter(Node::is_element) {
        let name = c.tag_name().name();
        let p = format!("{path}/{name}");
        let count = names.iter().find(|x| x.0 == name).map_or(1, |x| x.1);
        let leaf = !c.children().any(|x| x.is_element());
        let text = c.text().unwrap_or("").trim();
        match out.iter().position(|e| e.path == p) {
            Some(i) => {
                let e = &mut out[i];
                e.repeating |= count > 1;
                e.leaf &= leaf;
                if leaf && e.kind == "number" && guess(text) != "number" && !text.is_empty() {
                    e.kind = "string".into();
                }
            }
            None => out.push(XmlElem { path: p.clone(), name: name.into(), depth, repeating: count > 1, attribute: false, leaf, kind: if leaf { guess(text) } else { "string" }.into() }),
        }
        sample(c, &p, depth + 1, out);
    }
}

fn guess(text: &str) -> &'static str {
    let t = text.trim();
    if !t.is_empty() && t.parse::<f64>().is_ok() {
        "number"
    } else if t == "true" || t == "false" {
        "boolean"
    } else {
        "string"
    }
}

/// The elements of an XSD or of a sample XML text: (root name, namespace, elements in document order).
pub fn schema(text: &str, want_root: Option<&str>) -> Res<(String, String, Vec<XmlElem>)> {
    let doc = parse_xml(text.trim_start_matches('\u{feff}')).map_err(|e| format!("invalid: not XML ({e})"))?;
    let root = doc.root_element();
    if root.tag_name().name() == "schema" && root.tag_name().namespace() == Some("http://www.w3.org/2001/XMLSchema") {
        let elements: Vec<Node> = root.children().filter(|c| is_xsd(*c, "element")).collect();
        let types: Vec<Node> = root.children().filter(|c| is_xsd(*c, "complexType")).collect();
        let top = match want_root {
            Some(n) => Xsd::named(&elements, n),
            // The global element no other one refers to.
            None => elements.iter().copied().find(|e| {
                let name = attr(*e, "name").unwrap_or("");
                !root.descendants().any(|d| is_xsd(d, "element") && attr(d, "ref").map(strip_prefix) == Some(name))
            }).or_else(|| elements.first().copied()),
        }
        .ok_or("invalid: the schema declares no element")?;
        let ns = attr(root, "targetNamespace").unwrap_or("").to_string();
        let mut x = Xsd { elements: elements.clone(), types, out: Vec::new() };
        x.element(top, "", 0, false);
        let name = x.out.first().map(|e| e.name.clone()).unwrap_or_default();
        if let Some(first) = x.out.first_mut() {
            first.repeating = false;
        }
        return Ok((name, ns, x.out));
    }
    let name = root.tag_name().name().to_string();
    let p = format!("/{name}");
    let mut out = vec![XmlElem { path: p.clone(), name: name.clone(), depth: 0, repeating: false, attribute: false, leaf: !root.children().any(|x| x.is_element()), kind: "string".into() }];
    sample(root, &p, 1, &mut out);
    Ok((name, root.tag_name().namespace().unwrap_or("").to_string(), out))
}

// ───────────────────────── the maps of a workbook

fn maps(doc: &Doc) -> &[XmlMap] {
    crate::misc::book(doc).map_or(&[][..], |b| &b.xml_maps)
}

pub fn find<'a>(doc: &'a Doc, name: &str) -> Res<&'a XmlMap> {
    maps(doc).iter().find(|m| m.name.eq_ignore_ascii_case(name)).ok_or_else(|| format!("invalid: no XML map {name}"))
}

pub fn handles(kind: &str) -> bool {
    kind == "xmlMap"
}

/// `xmlMap { name, map | null }`: adds, replaces (by name) or deletes a map.
pub fn apply_op(wb: &mut Workbook, _kind: &str, op: &Json, _fx: &mut Effects) -> Res<()> {
    let name = op.get("name").and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).ok_or("invalid: the map needs a name")?.to_string();
    let list = &mut crate::misc::book_mut(&mut wb.doc).xml_maps;
    let at = list.iter().position(|m| m.name.eq_ignore_ascii_case(&name));
    match op.get("map") {
        None | Some(Json::Null) => {
            list.remove(at.ok_or("invalid: no such map")?);
        }
        Some(v) => {
            let mut m: XmlMap = serde_json::from_value(v.clone()).map_err(|e| format!("invalid: {e}"))?;
            if m.name.trim().is_empty() {
                m.name = name;
            }
            if m.elements.is_empty() {
                return Err("invalid: the map has no elements".into());
            }
            // One cell holds one element, an element goes to one cell.
            let mut seen = std::collections::HashSet::new();
            m.links.retain(|l| m.elements.iter().any(|e| e.path == l.path && e.leaf) && seen.insert(l.path.clone()));
            match at {
                Some(i) => list[i] = m,
                None => list.push(m),
            }
        }
    }
    Ok(())
}

// ───────────────────────── importing a data file

/// The nodes (elements, or attribute values as text) at an absolute path.
fn at_path<'a>(root: Node<'a, 'a>, path: &str) -> Vec<String> {
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    if parts.first() != Some(&root.tag_name().name()) {
        return Vec::new();
    }
    values_under(root, &parts[1..])
}

fn values_under(n: Node, rest: &[&str]) -> Vec<String> {
    match rest.split_first() {
        None => vec![n.text().unwrap_or("").trim().to_string()],
        Some((a, _)) if a.starts_with('@') => attr(n, &a[1..]).map(|v| vec![v.to_string()]).unwrap_or_default(),
        Some((first, more)) => n.children().filter(|c| c.is_element() && c.tag_name().name() == *first).flat_map(|c| values_under(c, more)).collect(),
    }
}

/// The record nodes at an absolute path.
fn nodes_at<'a, 'i>(root: Node<'a, 'i>, path: &str) -> Vec<Node<'a, 'i>> {
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    if parts.first() != Some(&root.tag_name().name()) {
        return Vec::new();
    }
    let mut now = vec![root];
    for p in &parts[1..] {
        now = now.iter().flat_map(|n| n.children().filter(|c| c.is_element() && c.tag_name().name() == *p).collect::<Vec<_>>()).collect();
    }
    now
}

fn cell_text(wb: &Workbook, si: usize, r: u32, c: u32) -> String {
    match wb.doc.sheets[si].get(r, c).map(|x| &x.value) {
        Some(Value::Num(n)) => crate::value::num_text(*n),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Str(s)) => s.clone(),
        Some(Value::Err(e)) => e.text().to_string(),
        _ => String::new(),
    }
}

/// The input for a cell from an element's text (numbers stay numbers, text that looks like one keeps being text).
fn input_of(e: Option<&XmlElem>, text: &str) -> String {
    let numeric = text.trim().parse::<f64>().is_ok();
    if text.starts_with('=') || (numeric && e.is_some_and(|e| e.kind == "string")) {
        format!("'{text}")
    } else {
        text.to_string()
    }
}

/// The `set` ops that put a data file into the mapped cells (the rows of lists that held more records are emptied).
pub fn import(wb: &Workbook, map: &XmlMap, text: &str) -> Res<Vec<Json>> {
    let doc = parse_xml(text.trim_start_matches('\u{feff}')).map_err(|e| format!("invalid: not XML ({e})"))?;
    let root = doc.root_element();
    if root.tag_name().name() != map.root {
        return Err(format!("invalid: the file's root is <{}>, the map's <{}>", root.tag_name().name(), map.root));
    }
    let mut ops = Vec::new();
    for l in &map.links {
        let Some(si) = wb.doc.sheet_index(&l.sheet) else { continue };
        let e = map.elem(&l.path);
        match map.record_of(&l.path) {
            None => {
                let v = at_path(root, &l.path).into_iter().next().unwrap_or_default();
                ops.push(json!({ "op": "set", "sheet": si, "r": l.r, "c": l.c, "input": input_of(e, &v) }));
            }
            Some(rec) => {
                let rest: Vec<&str> = l.path[rec.len()..].trim_start_matches('/').split('/').filter(|s| !s.is_empty()).collect();
                let records = nodes_at(root, &rec);
                for (i, n) in records.iter().enumerate() {
                    let v = values_under(*n, &rest).into_iter().next().unwrap_or_default();
                    ops.push(json!({ "op": "set", "sheet": si, "r": l.r + 1 + i as u32, "c": l.c, "input": input_of(e, &v) }));
                }
                // What an earlier, longer import left below.
                let mut r = l.r + 1 + records.len() as u32;
                let s = &wb.doc.sheets[si];
                while r < crate::addr::MAX_ROWS && s.get(r, l.c).is_some_and(|c| !c.input.is_empty()) {
                    ops.push(json!({ "op": "set", "sheet": si, "r": r, "c": l.c, "input": "" }));
                    r += 1;
                }
            }
        }
    }
    Ok(ops)
}

// ───────────────────────── exporting

#[derive(Default)]
struct Out {
    name: String,
    attrs: Vec<(String, String)>,
    text: Option<String>,
    kids: Vec<Out>,
}

impl Out {
    /// The child named so (made when missing); `fresh` always makes one.
    fn child(&mut self, name: &str, fresh: bool) -> &mut Out {
        let at = if fresh { None } else { self.kids.iter().position(|k| k.name == name) };
        let i = at.unwrap_or_else(|| {
            self.kids.push(Out { name: name.into(), ..Out::default() });
            self.kids.len() - 1
        });
        &mut self.kids[i]
    }
    /// Puts a value at a relative path below this element.
    fn put(&mut self, rest: &[&str], value: String) {
        match rest.split_first() {
            None => self.text = Some(value),
            Some((a, _)) if a.starts_with('@') => self.attrs.push((a[1..].to_string(), value)),
            Some((first, more)) => self.child(first, false).put(more, value),
        }
    }
    fn write(&self, x: &mut String, ns: Option<&str>) {
        let _ = write!(x, "<{}", self.name);
        if let Some(ns) = ns.filter(|n| !n.is_empty()) {
            let _ = write!(x, " xmlns=\"{}\"", xml_escape(ns));
        }
        for (k, v) in &self.attrs {
            let _ = write!(x, " {k}=\"{}\"", xml_escape(v));
        }
        if self.kids.is_empty() && self.text.as_deref().unwrap_or("").is_empty() {
            x.push_str("/>");
            return;
        }
        x.push('>');
        if let Some(t) = &self.text {
            x.push_str(&xml_escape(t));
        }
        for k in &self.kids {
            k.write(x, None);
        }
        let _ = write!(x, "</{}>", self.name);
    }
}

/// The mapped cells as a data file of the map's schema.
pub fn export(wb: &Workbook, map: &XmlMap) -> Res<String> {
    let mut root = Out { name: map.root.clone(), ..Out::default() };
    let mut links: Vec<&XmlLink> = map.links.iter().collect();
    links.sort_by_key(|l| map.order(&l.path));
    let rel = |path: &str, from: &str| -> Vec<String> { path[from.len()..].trim_start_matches('/').split('/').filter(|s| !s.is_empty()).map(String::from).collect() };
    let top = format!("/{}", map.root);
    // Single cells first, in the schema's order.
    for l in links.iter().filter(|l| map.record_of(&l.path).is_none()) {
        let Some(si) = wb.doc.sheet_index(&l.sheet) else { continue };
        let parts = rel(&l.path, &top);
        let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
        root.put(&parts, cell_text(wb, si, l.r, l.c));
    }
    // Then each list: one record per row until a row is empty in all its columns.
    let mut records: Vec<String> = links.iter().filter_map(|l| map.record_of(&l.path)).collect();
    records.sort_by_key(|p| map.order(p));
    records.dedup();
    for rec in records {
        let cols: Vec<(&XmlLink, usize)> = links.iter().filter(|l| map.record_of(&l.path).as_deref() == Some(rec.as_str())).filter_map(|l| Some((*l, wb.doc.sheet_index(&l.sheet)?))).collect();
        let parent_parts = rel(&rec, &top);
        let Some((name, parent)) = parent_parts.split_last() else { continue };
        let mut i = 1u32;
        loop {
            let row: Vec<String> = cols.iter().map(|(l, si)| cell_text(wb, *si, l.r + i, l.c)).collect();
            if row.iter().all(String::is_empty) || i > 1_000_000 {
                break;
            }
            let mut holder = &mut root;
            for p in parent {
                holder = holder.child(p, false);
            }
            let node = holder.child(name, true);
            for ((l, _), v) in cols.iter().zip(row) {
                let parts = rel(&l.path, &rec);
                let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
                node.put(&parts, v);
            }
            i += 1;
        }
    }
    let mut x = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n");
    root.write(&mut x, Some(&map.namespace));
    Ok(x)
}

// ───────────────────────── methods

pub const BOOK_METHODS: &[&str] = &["sheet.xmlImport", "sheet.xmlExport"];
pub const FREE_METHODS: &[&str] = &["sheet.xmlSchema"];

pub fn call_free(m: &str, args: &Json) -> Res<Json> {
    match m {
        "sheet.xmlSchema" => {
            let text = args.get("data").and_then(Json::as_str).ok_or("missing data")?;
            let (root, namespace, elements) = schema(text, args.get("root").and_then(Json::as_str))?;
            Ok(json!({ "root": root, "namespace": namespace, "elements": elements }))
        }
        _ => Err(format!("unknown method: {m}")),
    }
}

pub fn call_book(m: &str, wb: &mut Workbook, args: &Json) -> Res<Json> {
    let name = args.get("map").and_then(Json::as_str).ok_or("missing map")?;
    let map = find(&wb.doc, name)?.clone();
    match m {
        "sheet.xmlImport" => Ok(json!({ "ops": import(wb, &map, args.get("data").and_then(Json::as_str).ok_or("missing data")?)? })),
        "sheet.xmlExport" => Ok(json!({ "xml": export(wb, &map)? })),
        _ => Err(format!("unknown method: {m}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;

    const XSD: &str = r#"<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:orders">
  <xs:element name="orders">
    <xs:complexType><xs:sequence>
      <xs:element name="customer" type="xs:string"/>
      <xs:element name="order" maxOccurs="unbounded" type="Order"/>
    </xs:sequence></xs:complexType>
  </xs:element>
  <xs:complexType name="Order">
    <xs:sequence>
      <xs:element name="item" type="xs:string"/>
      <xs:element name="qty" type="xs:integer"/>
    </xs:sequence>
    <xs:attribute name="id" type="xs:string"/>
  </xs:complexType>
</xs:schema>"#;

    #[test]
    fn controls_with_properties_stay_in_the_files() {
        let id = book();
        let ax = json!({ "id": "ax1", "kind": "axButton", "name": "SaveButton", "x": 10, "y": 10, "w": 90, "h": 26, "caption": "Save", "backColor": "#ffcc00", "enabled": false });
        let form = json!({ "id": "k1", "kind": "checkbox", "x": 10, "y": 50, "w": 90, "h": 20, "caption": "On", "link": "$B$2" });
        call("sheet.apply", &json!({ "id": id, "label": "c", "ops": [{ "op": "control", "sheet": 0, "id": "ax1", "control": ax }, { "op": "control", "sheet": 0, "id": "k1", "control": form }] })).unwrap();
        for f in ["xlsx", "ods", "xls", "json"] {
            let data = call("sheet.save", &json!({ "id": id, "format": f })).unwrap();
            let back = call("sheet.open", &json!({ "name": format!("x.{f}"), "data": data })).unwrap();
            let list = back["sheets"][0]["controls"].as_array().cloned().unwrap_or_default();
            let b = list.iter().find(|c| c["kind"] == "axButton").unwrap_or_else(|| panic!("{f}: {list:?}"));
            assert_eq!((b["name"].as_str(), b["backColor"].as_str(), b["enabled"].as_bool()), (Some("SaveButton"), Some("#ffcc00"), Some(false)), "{f}");
            assert!(list.iter().any(|c| c["kind"] == "checkbox"), "{f}: the form control");
            assert_eq!(list.len(), 2, "{f}: {list:?}");
        }
        // A sheet with nothing but such controls has no drawing of form controls.
        call("sheet.apply", &json!({ "id": id, "label": "c", "ops": [{ "op": "control", "sheet": 0, "id": "k1", "control": null }] })).unwrap();
        let data = call("sheet.save", &json!({ "id": id, "format": "xlsx" })).unwrap();
        let mut zip = crate::util::ZipIn::open(&crate::util::unb64(data.as_str().unwrap()).unwrap()).unwrap();
        assert!(!zip.names().iter().any(|n| n.ends_with(".vml")), "{:?}", zip.names());
        assert!(zip.text("xl/workbook.xml").unwrap().contains("omni:dev"));
    }

    #[test]
    fn a_schema_gives_its_elements() {
        let (root, ns, list) = schema(XSD, None).unwrap();
        assert_eq!((root.as_str(), ns.as_str()), ("orders", "urn:orders"));
        let paths: Vec<&str> = list.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, ["/orders", "/orders/customer", "/orders/order", "/orders/order/item", "/orders/order/qty", "/orders/order/@id"]);
        let order = &list[2];
        assert!(order.repeating && !order.leaf);
        assert_eq!(list[4].kind, "number");
        assert!(list[5].attribute && list[5].leaf);
    }

    #[test]
    fn a_sample_file_gives_its_shape() {
        let (root, _, list) = schema("<a><b x=\"1\">t</b><c><d>1</d></c><c><d>2</d><e/></c></a>", None).unwrap();
        assert_eq!(root, "a");
        let c = list.iter().find(|e| e.path == "/a/c").unwrap();
        assert!(c.repeating && !c.leaf);
        assert!(list.iter().any(|e| e.path == "/a/b/@x" && e.attribute));
        assert!(list.iter().any(|e| e.path == "/a/c/e"));
        assert_eq!(list.iter().find(|e| e.path == "/a/c/d").unwrap().kind, "number");
    }

    fn book() -> u64 {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        b["id"].as_u64().unwrap()
    }

    #[test]
    fn data_goes_in_and_comes_out() {
        let id = book();
        let (root, namespace, elements) = schema(XSD, None).unwrap();
        let links = json!([
            { "path": "/orders/customer", "sheet": "Sheet1", "r": 0, "c": 1 },
            { "path": "/orders/order/@id", "sheet": "Sheet1", "r": 2, "c": 0 },
            { "path": "/orders/order/item", "sheet": "Sheet1", "r": 2, "c": 1 },
            { "path": "/orders/order/qty", "sheet": "Sheet1", "r": 2, "c": 2 },
        ]);
        let map = json!({ "name": "orders_Map", "root": root, "namespace": namespace, "elements": elements, "links": links });
        call("sheet.apply", &json!({ "id": id, "label": "map", "ops": [{ "op": "xmlMap", "name": "orders_Map", "map": map }] })).unwrap();
        let data = r#"<orders xmlns="urn:orders"><customer>Kim &amp; Co</customer><order id="7"><item>Pen</item><qty>3</qty></order><order id="8"><item>Ink</item><qty>12</qty></order></orders>"#;
        let ops = call("sheet.xmlImport", &json!({ "id": id, "map": "orders_Map", "data": data })).unwrap();
        call("sheet.apply", &json!({ "id": id, "label": "import", "ops": ops["ops"] })).unwrap();
        let book = call("sheet.snapshot", &json!({ "id": id })).unwrap();
        let cell = |r: u64, c: u64| book["sheets"][0]["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).map(|x| x["d"].as_str().unwrap_or("").to_string()).unwrap_or_default();
        assert_eq!(cell(0, 1), "Kim & Co");
        assert_eq!((cell(3, 0), cell(3, 1), cell(3, 2)), ("7".into(), "Pen".into(), "3".into()));
        assert_eq!(cell(4, 2), "12");
        // The id is text in the schema: it stays text.
        assert_eq!(book["sheets"][0]["cells"].as_array().unwrap().iter().find(|x| x["r"] == 3 && x["c"] == 0).unwrap()["k"], "s");
        let out = call("sheet.xmlExport", &json!({ "id": id, "map": "orders_Map" })).unwrap();
        let xml = out["xml"].as_str().unwrap();
        assert!(xml.contains("<orders xmlns=\"urn:orders\"><customer>Kim &amp; Co</customer><order id=\"7\"><item>Pen</item><qty>3</qty></order><order id=\"8\"><item>Ink</item><qty>12</qty></order></orders>"), "{xml}");
        // A shorter file empties the rows the longer one filled.
        let ops = call("sheet.xmlImport", &json!({ "id": id, "map": "orders_Map", "data": "<orders><order id=\"1\"><item>A</item><qty>1</qty></order></orders>" })).unwrap();
        call("sheet.apply", &json!({ "id": id, "label": "import", "ops": ops["ops"] })).unwrap();
        let out = call("sheet.xmlExport", &json!({ "id": id, "map": "orders_Map" })).unwrap();
        assert_eq!(out["xml"].as_str().unwrap().matches("<order ").count(), 1);
        // A file of another schema is refused.
        assert!(call("sheet.xmlImport", &json!({ "id": id, "map": "orders_Map", "data": "<other/>" })).unwrap_err().starts_with("invalid:"));
        // The map stays in the files.
        for f in ["xlsx", "ods", "xls", "json"] {
            let data = call("sheet.save", &json!({ "id": id, "format": f })).unwrap();
            let back = call("sheet.open", &json!({ "name": format!("x.{f}"), "data": data })).unwrap();
            let maps = &back["sheets"][0]["bookMisc"]["xmlMaps"];
            assert_eq!(maps[0]["name"], "orders_Map", "{f}");
            assert_eq!(maps[0]["links"].as_array().map(Vec::len), Some(4), "{f}");
        }
        call("sheet.apply", &json!({ "id": id, "label": "x", "ops": [{ "op": "xmlMap", "name": "orders_Map", "map": null }] })).unwrap();
        let book = call("sheet.snapshot", &json!({ "id": id })).unwrap();
        assert!(book["sheets"][0]["bookMisc"]["xmlMaps"].is_null());
    }
}
