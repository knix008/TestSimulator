//! xlsx reading of slicers and of imported data ranges (see links_write.rs).

use super::*;
use crate::io::xlsx::mashup::{encoding, file_name, Formulas};
use crate::misc::Query;
use crate::model::Slicer;

/// One slicer cache: the table and column ids, or the pivot table.
struct Cache {
    field: String,
    table: Option<(String, String)>,
    /// The connected pivot tables: (sheet id, name).
    pivots: Vec<(String, String)>,
}

fn parts_of(rels: &RelMap, kind: &str) -> Vec<String> {
    let mut v: Vec<String> = rels.values().filter(|(k, _, e)| k == kind && !*e).map(|(_, t, _)| t.clone()).collect();
    v.sort_by_key(|p| (p.len(), p.clone()));
    v
}

fn find<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.descendants().find(|x| x.is_element() && x.tag_name().name() == name)
}

/// The boxes of the slicer frames in a drawing, by slicer name.
fn frames(zip: &mut ZipIn, path: &str, sheet: &Sheet) -> Vec<(String, (f64, f64, f64, f64))> {
    let Some(text) = zip.text(path) else { return Vec::new() };
    let Ok(xml) = parse_xml(&text) else { return Vec::new() };
    let list = xml.root_element().children().filter(|a| a.is_element()).filter_map(|a| Some((attr(find(a, "slicer").or_else(|| find(a, "timeslicer"))?, "name")?.to_string(), anchor_box(sheet, a)))).collect();
    list
}

pub(super) fn read_links(zip: &mut ZipIn, wb_root: Node, wb_rels: &RelMap, sheets: &mut [Arc<Sheet>]) {
    // (sheet id, part) of every sheet, in order.
    let nodes: Vec<(String, String)> = child(wb_root, "sheets")
        .map(|s| children(s, "sheet").map(|n| (attr(n, "sheetId").unwrap_or("").to_string(), rel_attr(n).and_then(|id| wb_rels.get(id)).map(|t| t.1.clone()).unwrap_or_default())).collect())
        .unwrap_or_default();
    let rels: Vec<RelMap> = nodes.iter().take(sheets.len()).map(|(_, p)| rels_of(zip, p)).collect();
    read_slicers(zip, wb_rels, &nodes, &rels, sheets);
    read_queries(zip, wb_root, wb_rels, &rels, sheets);
}

fn read_slicers(zip: &mut ZipIn, wb_rels: &RelMap, nodes: &[(String, String)], rels: &[RelMap], sheets: &mut [Arc<Sheet>]) {
    let mut caches: HashMap<String, Cache> = HashMap::new();
    for part in parts_of(wb_rels, "slicerCache").into_iter().chain(parts_of(wb_rels, "timelineCache")) {
        let Some(text) = zip.text(&part) else { continue };
        let Ok(xml) = parse_xml(&text) else { continue };
        let root = xml.root_element();
        let pair = |n: Node, a: &str, b: &str| Some((attr(n, a)?.to_string(), attr(n, b)?.to_string()));
        let Some(name) = attr(root, "name") else { continue };
        let cache = Cache {
            field: attr(root, "sourceName").unwrap_or("").to_string(),
            table: find(root, "tableSlicerCache").and_then(|n| pair(n, "tableId", "column")),
            pivots: {
                let mut v: Vec<(String, String)> = root.descendants().filter(|n| n.is_element() && n.tag_name().name() == "pivotTable").filter_map(|n| pair(n, "tabId", "name")).collect();
                // Connections to tables on other caches.
                let more: Vec<(u64, String)> = find(root, "more").and_then(|n| n.text()).and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
                v.extend(more.into_iter().map(|(tab, name)| (tab.to_string(), name)));
                v
            },
        };
        caches.insert(name.to_string(), cache);
    }
    if caches.is_empty() {
        return;
    }
    // Table id → (name, column id → column name).
    let mut tables: HashMap<String, (String, HashMap<String, String>)> = HashMap::new();
    for r in rels {
        for part in parts_of(r, "table") {
            let Some(text) = zip.text(&part) else { continue };
            let Ok(xml) = parse_xml(&text) else { continue };
            let root = xml.root_element();
            let (Some(id), Some(name)) = (attr(root, "id"), attr(root, "displayName").or(attr(root, "name"))) else { continue };
            let cols = child(root, "tableColumns").map(|c| children(c, "tableColumn").filter_map(|c| Some((attr(c, "id")?.to_string(), attr(c, "name")?.to_string()))).collect()).unwrap_or_default();
            tables.insert(id.to_string(), (name.to_string(), cols));
        }
    }
    let mut n = 0;
    for (si, r) in rels.iter().enumerate() {
        let mut boxes = Vec::new();
        for d in parts_of(r, "drawing") {
            boxes.extend(frames(zip, &d, &sheets[si]));
        }
        for part in parts_of(r, "slicer").into_iter().chain(parts_of(r, "timeline")) {
            let Some(text) = zip.text(&part) else { continue };
            let Ok(xml) = parse_xml(&text) else { continue };
            for s in children(xml.root_element(), "slicer").chain(children(xml.root_element(), "timeline")) {
                let Some(name) = attr(s, "name") else { continue };
                let Some(cache) = attr(s, "cache").and_then(|c| caches.get(c)) else { continue };
                let mut out = Slicer { name: name.to_string(), field: cache.field.clone(), ..Default::default() };
                if let Some((id, col)) = &cache.table {
                    let Some((tn, cols)) = tables.get(id) else { continue };
                    out.table = Some(tn.clone());
                    if let Some(c) = cols.get(col) {
                        out.field = c.clone();
                    }
                } else {
                    let id_of = |(tab, pname): &(String, String)| {
                        let home = nodes.iter().position(|(id, _)| id == tab).and_then(|i| sheets.get(i))?;
                        home.pivots.iter().find(|p| &p.name == pname).map(|p| p.id.clone())
                    };
                    let mut ids = cache.pivots.iter().filter_map(id_of);
                    let Some(pid) = ids.next() else { continue };
                    out.pivot = Some(pid);
                    out.more = ids.collect();
                }
                n += 1;
                out.id = format!("slicer{n}");
                out.caption = attr(s, "caption").unwrap_or("").to_string();
                out.columns = attr(s, "columnCount").and_then(|v| v.parse().ok()).unwrap_or(1);
                out.style = attr(s, "style").unwrap_or("").replace("TimeSlicerStyle", "SlicerStyle");
                if s.tag_name().name() == "timeline" {
                    let level = match attr(s, "level") {
                        Some("0") => "years",
                        Some("1") => "quarters",
                        Some("3") => "days",
                        _ => "months",
                    };
                    out.timeline = Some(crate::model::Timeline { level: level.into() });
                }
                (out.x, out.y, out.w, out.h) = boxes.iter().find(|(b, _)| b == name).map(|b| b.1).unwrap_or((20.0, 20.0, 160.0, 220.0));
                Arc::make_mut(&mut sheets[si]).slicers.push(out);
            }
        }
    }
}

/// A connection another program made, as a query (None: a kind that has no file or page to read).
fn foreign(c: Node) -> Option<Query> {
    let name = attr(c, "name").unwrap_or("").to_string();
    let on = |n: Node, k: &str, d: bool| attr(n, k).map(|v| v == "1" || v == "true").unwrap_or(d);
    if let Some(t) = child(c, "textPr") {
        let path = attr(t, "sourceFile")?.to_string();
        let mut delims = String::new();
        for (k, ch, d) in [("tab", '\t', true), ("comma", ',', false), ("semicolon", ';', false), ("space", ' ', false)] {
            if on(t, k, d) {
                delims.push(ch);
            }
        }
        delims.push_str(attr(t, "delimiter").unwrap_or(""));
        let fields: Vec<Node> = child(t, "textFields").map(|f| children(f, "textField").collect()).unwrap_or_default();
        let types: Vec<&str> = fields
            .iter()
            .map(|f| match attr(*f, "type").unwrap_or("general") {
                "text" => "text",
                "YMD" => "date:YMD",
                "DMY" => "date:DMY",
                "MDY" => "date:MDY",
                "skip" => "skip",
                _ => "general",
            })
            .collect();
        let breaks: Vec<u64> = fields.iter().filter_map(|f| attr(*f, "position")?.parse().ok()).filter(|n| *n > 0).collect();
        let options = json!({
            "encoding": encoding(attr(t, "codePage").unwrap_or("")),
            "mode": if on(t, "delimited", true) { "delimited" } else { "fixed" },
            "delimiters": delims,
            "qualifier": match attr(t, "qualifier") { Some("singleQuote") => "'", Some("none") => "", _ => "\"" },
            "merge": on(t, "consecutive", false),
            "breaks": breaks,
            "startRow": attr(t, "firstRow").and_then(|v| v.parse::<u32>().ok()).unwrap_or(1),
            "types": types,
            "path": path,
        });
        return Some(Query { name, kind: "text".into(), source: file_name(&path), options, ..Default::default() });
    }
    if let Some(w) = child(c, "webPr") {
        let index = find(w, "x").and_then(|x| attr(x, "v")).and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).max(1) - 1;
        return Some(Query { name, kind: "web".into(), source: attr(w, "url")?.to_string(), options: json!({ "index": index }), ..Default::default() });
    }
    let d = child(c, "dbPr")?;
    let path = attr(d, "connection")?.split(';').find_map(|p| p.trim().strip_prefix("Data Source="))?.to_string();
    if !matches!(path.rsplit('.').next().unwrap_or("").to_lowercase().as_str(), "xlsx" | "xlsm" | "xls" | "ods") {
        return None;
    }
    let command = attr(d, "command").unwrap_or("").trim_matches(['\'', '[', ']']).to_string();
    let (sheet, range) = command.rsplit_once('$').unwrap_or((command.as_str(), ""));
    Some(Query { name, kind: "workbook".into(), source: file_name(&path), options: json!({ "sheet": sheet, "range": range, "path": path }), ..Default::default() })
}

fn read_queries(zip: &mut ZipIn, wb_root: Node, wb_rels: &RelMap, rels: &[RelMap], sheets: &mut [Arc<Sheet>]) {
    let formulas = Formulas::read(zip, parts_of(wb_rels, "customXml"));
    read_connections(zip, wb_root, wb_rels, rels, sheets, &formulas);
    if let (Some(m), Some(first)) = (formulas.keep(), sheets.first_mut()) {
        Arc::make_mut(first).misc.book.get_or_insert_with(Default::default).mashup = Some(m);
    }
}

fn read_connections(zip: &mut ZipIn, wb_root: Node, wb_rels: &RelMap, rels: &[RelMap], sheets: &mut [Arc<Sheet>], formulas: &Formulas) {
    let Some(text) = parts_of(wb_rels, "connections").first().and_then(|p| zip.text(p)) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    let mut found: HashMap<String, Query> = HashMap::new();
    for c in children(xml.root_element(), "connection") {
        let Some(id) = attr(c, "id") else { continue };
        let own = find(c, "query").and_then(|n| n.text()).and_then(|t| serde_json::from_str::<Query>(t).ok());
        if let Some(q) = own.or_else(|| formulas.query(c)).or_else(|| foreign(c)) {
            found.insert(id.to_string(), q);
        }
    }
    // Where the data is: a defined name on the sheet with the query table's name.
    let names: Vec<(Option<usize>, String, String)> = child(wb_root, "definedNames")
        .map(|d| children(d, "definedName").filter_map(|n| Some((attr(n, "localSheetId").and_then(|v| v.parse().ok()), attr(n, "name")?.to_string(), n.text()?.to_string()))).collect())
        .unwrap_or_default();
    for (si, r) in rels.iter().enumerate() {
        // Query tables hang on the sheet, or on a formatted table of it.
        let mut parts: Vec<(String, Option<Rect>)> = parts_of(r, "queryTable").into_iter().map(|p| (p, None)).collect();
        for t in parts_of(r, "table") {
            let range = zip.text(&t).and_then(|x| parse_xml(&x).ok().and_then(|d| attr(d.root_element(), "ref").and_then(Rect::parse)));
            parts.extend(parts_of(&rels_of(zip, &t), "queryTable").into_iter().map(|p| (p, range)));
        }
        for (part, table) in parts {
            let Some(text) = zip.text(&part) else { continue };
            let Ok(qx) = parse_xml(&text) else { continue };
            let root = qx.root_element();
            let Some(mut q) = attr(root, "connectionId").and_then(|i| found.get(i)).cloned() else { continue };
            let want = attr(root, "name").unwrap_or("");
            let named = names.iter().find(|(s, n, _)| *s == Some(si) && n.eq_ignore_ascii_case(want)).and_then(|(_, _, t)| Rect::parse(&t.rsplit('!').next().unwrap_or("").replace('$', "")));
            match table.or(named) {
                Some(b) => (q.r, q.c, q.rows, q.cols) = (b.r1, b.c1, b.rows(), b.cols()),
                None if q.rows == 0 => continue,
                None => {}
            }
            let list = &mut Arc::make_mut(&mut sheets[si]).misc.queries;
            let taken: Vec<String> = list.iter().map(|x| x.id.clone()).collect();
            if q.id.is_empty() || taken.contains(&q.id) {
                q.id = crate::misc::new_id("q", &taken.iter().map(String::as_str).collect::<Vec<_>>());
            }
            list.push(q);
        }
    }
}
