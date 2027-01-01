//! xlsx reading of the misc features (crate::misc): theme, theme colour references, named
//! cell styles, threaded comments, legacy form controls, linked pictures, alt text and
//! extended document properties.

use super::*;
use crate::misc::{self, BookMisc, Camera, Control, NamedStyle, Reply, Theme, Thread};

/// cellStyleXfs index → the named style (None for Normal).
pub(super) fn style_names(root: Node) -> Vec<Option<String>> {
    let n = child(root, "cellStyleXfs").map(|x| children(x, "xf").count()).unwrap_or(0);
    let mut out: Vec<Option<String>> = vec![None; n.max(1)];
    if let Some(cs) = child(root, "cellStyles") {
        for c in children(cs, "cellStyle") {
            let (Some(name), Some(xf)) = (attr(c, "name"), attr(c, "xfId").and_then(|v| v.parse::<usize>().ok())) else { continue };
            if attr(c, "builtinId") == Some("0") || name.eq_ignore_ascii_case("Normal") {
                continue;
            }
            if xf < out.len() {
                out[xf] = Some(name.to_string());
            }
        }
    }
    out
}

fn theme_attr(n: Node) -> Option<String> {
    let t = attr(n, "theme")?;
    t.parse::<usize>().ok().filter(|i| *i < 12)?;
    Some(match attr(n, "tint").and_then(|v| v.parse::<f64>().ok()).filter(|x| *x != 0.0) {
        Some(x) => format!("{t}:{x}"),
        None => t.to_string(),
    })
}

/// The named style and theme references of a cell format.
pub(super) fn xf_refs(s: &mut Style, xf: Node, fonts: &[Node], fills: &[Node], names: &[Option<String>]) {
    let num = |name: &str| attr(xf, name).and_then(|v| v.parse::<usize>().ok());
    if let Some(n) = num("xfId").and_then(|i| names.get(i).cloned().flatten()) {
        s.style_name = Some(n);
    }
    if let Some(f) = num("fontId").and_then(|i| fonts.get(i)) {
        if s.color.is_some() {
            s.color_theme = child(*f, "color").and_then(theme_attr);
        }
        if s.font.is_some() {
            s.font_theme = child(*f, "scheme").and_then(|c| attr(c, "val")).filter(|v| *v == "major" || *v == "minor").map(String::from);
        }
    }
    if s.fill.is_some() {
        if let Some(f) = num("fillId").and_then(|i| fills.get(i)) {
            s.fill_theme = child(*f, "patternFill").and_then(|p| child(p, "fgColor")).and_then(theme_attr);
        }
    }
}

fn read_theme(zip: &mut ZipIn) -> Option<Theme> {
    let text = zip.text("xl/theme/theme1.xml")?;
    let colors = theme_colors(zip);
    let xml = parse_xml(&text).ok()?;
    let root = xml.root_element();
    let face = |tag: &str| -> String {
        root.descendants()
            .find(|n| n.tag_name().name() == tag)
            .and_then(|f| child(f, "latin"))
            .and_then(|l| attr(l, "typeface"))
            .filter(|t| !t.is_empty())
            .unwrap_or("Arial")
            .to_string()
    };
    let name = attr(root, "name").or_else(|| root.descendants().find(|n| n.tag_name().name() == "clrScheme").and_then(|c| attr(c, "name"))).unwrap_or("Theme");
    Some(Theme { name: name.to_string(), colors: colors.iter().map(|c| format!("#{}", c.to_lowercase())).collect(), major: face("majorFont"), minor: face("minorFont") })
}

fn custom_styles(zip: &mut ZipIn, colors: &Colors) -> Vec<NamedStyle> {
    let mut out = Vec::new();
    let Some(text) = zip.text("xl/styles.xml") else { return out };
    let Ok(xml) = parse_xml(&text) else { return out };
    let root = xml.root_element();
    let mut fmts: HashMap<u32, String> = HashMap::new();
    if let Some(nf) = child(root, "numFmts") {
        for f in children(nf, "numFmt") {
            if let (Some(id), Some(code)) = (attr(f, "numFmtId").and_then(|v| v.parse().ok()), attr(f, "formatCode")) {
                fmts.insert(id, code.to_string());
            }
        }
    }
    let fonts: Vec<Node> = child(root, "fonts").map(|f| children(f, "font").collect()).unwrap_or_default();
    let fills: Vec<Node> = child(root, "fills").map(|f| children(f, "fill").collect()).unwrap_or_default();
    let borders: Vec<Node> = child(root, "borders").map(|f| children(f, "border").collect()).unwrap_or_default();
    let xfs: Vec<Node> = child(root, "cellStyleXfs").map(|f| children(f, "xf").collect()).unwrap_or_default();
    let Some(cs) = child(root, "cellStyles") else { return out };
    for c in children(cs, "cellStyle") {
        let Some(name) = attr(c, "name") else { continue };
        let builtin = attr(c, "builtinId").and_then(|v| v.parse::<u32>().ok());
        let custom_builtin = bool_attr(c, "customBuiltin") == Some(true);
        if name.eq_ignore_ascii_case("Normal") || builtin.is_some() && !custom_builtin {
            continue;
        }
        let Some(xf) = attr(c, "xfId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| xfs.get(i)).copied() else { continue };
        let num = |n: &str| attr(xf, n).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
        let mut s = Style::default();
        let id = num("numFmtId") as u32;
        let code = fmts.get(&id).cloned().or_else(|| builtin_format(id).map(String::from)).unwrap_or_else(|| "General".into());
        if code != "General" {
            s.num_fmt = Some(code);
        }
        if let Some(f) = fonts.get(num("fontId")) {
            font_into(&mut s, *f, fonts.first().copied(), colors);
        }
        if let Some(f) = fills.get(num("fillId")) {
            fill_into(&mut s, *f, colors);
        }
        if let Some(b) = borders.get(num("borderId")) {
            s.border = border_of(*b, colors);
        }
        if let Some(a) = child(xf, "alignment") {
            s.h_align = attr(a, "horizontal").filter(|h| matches!(*h, "left" | "center" | "right" | "justify" | "fill")).map(String::from);
            s.v_align = attr(a, "vertical").and_then(|v| match v {
                "top" => Some("top".to_string()),
                "center" => Some("middle".to_string()),
                _ => None,
            });
            if bool_attr(a, "wrapText") == Some(true) {
                s.wrap = Some(true);
            }
        }
        xf_refs(&mut s, xf, &fonts, &fills, &[]);
        let parts: Vec<String> = [("number", "applyNumberFormat"), ("alignment", "applyAlignment"), ("font", "applyFont"), ("border", "applyBorder"), ("fill", "applyFill"), ("protection", "applyProtection")]
            .iter()
            .filter(|(_, a)| bool_attr(xf, a) != Some(false))
            .map(|(p, _)| p.to_string())
            .collect();
        out.push(NamedStyle { name: name.to_string(), builtin, style: s, parts, category: None });
    }
    out
}

fn props(zip: &mut ZipIn) -> std::collections::BTreeMap<String, String> {
    let mut out = std::collections::BTreeMap::new();
    for (part, map) in [
        ("docProps/core.xml", &[("subject", "subject"), ("keywords", "keywords"), ("description", "description"), ("category", "category"), ("contentStatus", "status")][..]),
        ("docProps/app.xml", &[("Company", "company"), ("Manager", "manager")][..]),
    ] {
        let Some(text) = zip.text(part) else { continue };
        let Ok(xml) = parse_xml(&text) else { continue };
        for n in xml.root_element().children().filter(|n| n.is_element()) {
            if let Some((_, key)) = map.iter().find(|(tag, _)| *tag == n.tag_name().name()) {
                let v = n.text().unwrap_or("").trim();
                if !v.is_empty() {
                    out.insert(key.to_string(), v.to_string());
                }
            }
        }
    }
    out
}

fn persons(zip: &mut ZipIn, wb_rels: &RelMap) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for (kind, target, ext) in wb_rels.values() {
        if kind != "person" || *ext {
            continue;
        }
        let Some(text) = zip.text(target) else { continue };
        let Ok(xml) = parse_xml(&text) else { continue };
        for p in xml.descendants().filter(|n| n.tag_name().name() == "person") {
            if let (Some(id), Some(name)) = (attr(p, "id"), attr(p, "displayName")) {
                out.insert(id.to_string(), name.to_string());
            }
        }
    }
    out
}

fn read_threads(zip: &mut ZipIn, path: &str, sheet: &mut Sheet, persons: &HashMap<String, String>) {
    let Some(text) = zip.text(path) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    let mut threads: Vec<Thread> = Vec::new();
    let mut replies: Vec<(String, Reply)> = Vec::new();
    for t in xml.descendants().filter(|n| n.tag_name().name() == "threadedComment") {
        let Some((r, c)) = attr(t, "ref").and_then(parse_cell) else { continue };
        let id = attr(t, "id").unwrap_or("").to_string();
        let author = attr(t, "personId").and_then(|p| persons.get(p)).cloned().unwrap_or_default();
        let time: String = attr(t, "dT").unwrap_or("").chars().take(19).collect();
        let body = child(t, "text").and_then(|x| x.text()).unwrap_or("").to_string();
        match attr(t, "parentId") {
            Some(p) => replies.push((p.to_string(), Reply { id, author, time, text: body })),
            None => threads.push(Thread { id, r, c, author, time, text: body, resolved: bool_attr(t, "done") == Some(true), replies: vec![] }),
        }
    }
    for (p, rep) in replies {
        if let Some(t) = threads.iter_mut().find(|t| t.id == p) {
            t.replies.push(rep);
        }
    }
    // The legacy notes that stood in for them.
    for t in &threads {
        if sheet.get(t.r, t.c).and_then(|c| c.note.as_ref()).is_some_and(|n| n.author.starts_with("tc=") || n.text.starts_with("[Threaded comment]")) {
            sheet.cell_mut(t.r, t.c).note = None;
            sheet.tidy(t.r, t.c);
        }
    }
    sheet.misc.threads.extend(threads);
}

fn kind_of(object_type: &str) -> Option<&'static str> {
    Some(match object_type {
        "Checkbox" => "checkbox",
        "Radio" => "option",
        "Drop" => "dropdown",
        "List" => "listbox",
        "Spin" => "spin",
        "Scroll" => "scroll",
        "Button" => "button",
        "Label" => "label",
        "GBox" => "group",
        _ => return None,
    })
}

fn read_controls(zip: &mut ZipIn, path: &str, sheet: &mut Sheet) {
    let Some(text) = zip.text(path) else { return };
    // Old shapes are not always well-formed: unclosed <br> lines.
    let text = text.replace("<br>", "<br/>");
    let Ok(xml) = parse_xml(&text) else { return };
    let mut group = 0;
    let grid = crate::shapes::Grid::of(sheet);
    for shape in xml.descendants().filter(|n| n.tag_name().name() == "shape") {
        let Some(cd) = shape.children().find(|n| n.tag_name().name() == "ClientData") else { continue };
        let Some(kind) = attr(cd, "ObjectType").and_then(kind_of) else { continue };
        let get = |t: &str| cd.children().find(|n| n.tag_name().name() == t).map(|n| n.text().unwrap_or("").trim().to_string());
        let has = |t: &str| cd.children().any(|n| n.tag_name().name() == t);
        let f = |t: &str| get(t).and_then(|v| v.parse::<f64>().ok());
        let anchor: Vec<f64> = get("Anchor").map(|a| a.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default();
        let (x, y, w, h) = if anchor.len() == 8 {
            let x1 = grid.cols().start(anchor[0] as u32) + anchor[1];
            let y1 = grid.rows().start(anchor[2] as u32) + anchor[3];
            let x2 = grid.cols().start(anchor[4] as u32) + anchor[5];
            let y2 = grid.rows().start(anchor[6] as u32) + anchor[7];
            (x1, y1, (x2 - x1).max(8.0), (y2 - y1).max(8.0))
        } else {
            (0.0, 0.0, 80.0, 22.0)
        };
        let caption: String = shape.descendants().find(|n| n.tag_name().name() == "textbox").map(|t| t.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect::<String>()).unwrap_or_default();
        if kind == "option" && (has("FirstButton") || group == 0) {
            group += 1;
        }
        let taken: Vec<String> = sheet.misc.controls.iter().map(|c| c.id.clone()).collect();
        let refs: Vec<&str> = taken.iter().map(|s| s.as_str()).collect();
        let value = match kind {
            "checkbox" | "option" => f("Checked"),
            "dropdown" | "listbox" => f("Sel"),
            "spin" | "scroll" => f("Val"),
            _ => None,
        };
        let mut extra = serde_json::Map::new();
        if let Some(n) = attr(shape, "id").filter(|n| !n.is_empty() && !n.starts_with("_x0000_s")) {
            extra.insert("name".into(), json!(from_vml_name(n)));
        }
        if attr(shape, "style").is_some_and(|s| s.replace(' ', "").contains("visibility:hidden")) {
            extra.insert("invisible".into(), json!(true));
        }
        sheet.misc.controls.push(Control {
            id: misc::new_id("k", &refs),
            kind: kind.into(),
            x: (x * 100.0).round() / 100.0,
            y: (y * 100.0).round() / 100.0,
            w: (w * 100.0).round() / 100.0,
            h: (h * 100.0).round() / 100.0,
            caption: caption.trim().to_string(),
            link: get("FmlaLink").filter(|s| !s.is_empty()),
            range: get("FmlaRange").filter(|s| !s.is_empty()),
            group: (kind == "option").then(|| format!("g{group}")),
            min: f("Min"),
            max: f("Max"),
            step: f("Inc"),
            page: f("Page"),
            lines: f("DropLines").map(|v| v as u32),
            horizontal: has("Horiz").then_some(true),
            value,
            macro_name: get("FmlaMacro").and_then(|s| super::super::drawing::macro_name(&s)),
            alt: attr(shape, "alt").map(String::from),
            extra,
        });
    }
}

/// The name behind an id of the old drawing format ("Button_x0020_1").
fn from_vml_name(id: &str) -> String {
    let mut units: Vec<u16> = Vec::new();
    let mut rest = id;
    while !rest.is_empty() {
        let code = rest.strip_prefix("_x").filter(|r| r.as_bytes().get(4) == Some(&b'_')).and_then(|r| r.get(..4)).and_then(|h| u16::from_str_radix(h, 16).ok());
        if let Some(u) = code {
            units.push(u);
            rest = &rest[7..];
        } else if let Some(c) = rest.chars().next() {
            units.extend(c.encode_utf16(&mut [0; 2]).iter());
            rest = &rest[c.len_utf8()..];
        }
    }
    String::from_utf16_lossy(&units)
}

fn drawing_extras(zip: &mut ZipIn, path: &str, sheet: &mut Sheet) {
    // Linked pictures are written as pictures with a telling name.
    for im in std::mem::take(&mut sheet.images) {
        let text = |k: &str| im.extra.get(k).and_then(|v| v.as_str()).map(String::from);
        match text("name").and_then(|n| n.strip_prefix("LinkedPicture ").map(String::from)) {
            Some(source) => {
                let taken: Vec<String> = sheet.misc.cameras.iter().map(|c| c.id.clone()).collect();
                let refs: Vec<&str> = taken.iter().map(|s| s.as_str()).collect();
                sheet.misc.cameras.push(Camera { id: misc::new_id("m", &refs), source, x: im.x, y: im.y, w: im.w, h: im.h, alt: text("alt") });
            }
            None => sheet.images.push(im),
        }
    }
    let Some(text) = zip.text(path) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    for (ch, (descr, run, hidden)) in sheet.charts.iter_mut().zip(super::drawing::chart_frames(xml.root_element())) {
        if let Some(m) = run {
            ch.extra.insert("macro".into(), json!(m));
        }
        if hidden {
            ch.extra.insert("invisible".into(), json!(true));
        }
        if let Some(d) = descr {
            ch.extra.insert("alt".into(), json!(d));
        }
    }
}

/// Everything above, after the sheets were read.
pub(super) fn extras(zip: &mut ZipIn, wb_root: Node, wb_rels: &RelMap, colors: &Colors, sheets: &mut [Arc<Sheet>]) {
    let mut book = BookMisc::default();
    if let Some(th) = read_theme(zip) {
        let d = misc::gallery::default_theme();
        if th.colors != d.colors || th.major != d.major || th.minor != d.minor {
            book.theme = Some(th);
        }
    }
    book.cell_styles = custom_styles(zip, colors);
    book.props = props(zip);
    let people = persons(zip, wb_rels);
    let nodes: Vec<Node> = child(wb_root, "sheets").map(|s| children(s, "sheet").collect()).unwrap_or_default();
    for (i, sn) in nodes.iter().enumerate() {
        let Some(sheet) = sheets.get_mut(i) else { break };
        let Some(path) = rel_attr(*sn).and_then(|id| wb_rels.get(id)).map(|(_, t, _)| t.clone()) else { continue };
        let rels = rels_of(zip, &path);
        let mut parts: Vec<(String, String)> = rels.values().filter(|(_, _, e)| !*e).map(|(k, t, _)| (k.clone(), t.clone())).collect();
        parts.sort();
        let sh = Arc::make_mut(sheet);
        for (kind, target) in parts {
            match kind.as_str() {
                "threadedComment" => read_threads(zip, &target, sh, &people),
                "vmlDrawing" => read_controls(zip, &target, sh),
                "drawing" => drawing_extras(zip, &target, sh),
                _ => {}
            }
        }
    }
    if !book.is_empty() {
        if let Some(first) = sheets.first_mut() {
            Arc::make_mut(first).misc.book = Some(book);
        }
    }
}
