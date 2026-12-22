//! odp / fodp input: pages, text frames (lists to levels), custom shapes (draw:type → preset,
//! or the outline itself), rectangles, ellipses, polygons and paths, pictures, tables, charts,
//! lines, groups, backgrounds, notes and transitions. Styles resolve through their parents.

use crate::geom;
use crate::layouts::LAYOUTS;
use crate::model::*;
use crate::util::{self, attr, child, children, descendant, elements, parse_length, Node, Result, ZipIn};
use std::collections::HashMap;

#[derive(Clone, Debug, Default)]
struct StyleDef {
    parent: Option<String>,
    props: HashMap<String, String>,
}

#[derive(Clone, Debug, Default)]
struct ListLevel {
    bullet: Option<Bullet>,
    margin_left: Option<f64>,
    indent: Option<f64>,
}

type PhBox = (String, f64, f64, f64, f64);

#[derive(Default)]
struct Styles {
    /// (family, name) → style.
    styles: HashMap<(String, String), StyleDef>,
    defaults: HashMap<String, StyleDef>,
    /// Named fills and markers: name → (kind, attributes).
    named: HashMap<String, (String, HashMap<String, String>)>,
    lists: HashMap<String, HashMap<u32, ListLevel>>,
    fonts: HashMap<String, String>,
    /// Layout name → its placeholders (kind, x, y, w, h).
    layouts: HashMap<String, Vec<PhBox>>,
    master_bg: HashMap<String, String>,
    /// Paragraph styles' tab stops.
    tabs: HashMap<String, Vec<TabStop>>,
    /// Graphic styles' columns: how many and the room between.
    columns: HashMap<String, (u32, f64)>,
}

fn section(name: &str) -> &'static str {
    match name {
        "graphic-properties" => "g",
        "paragraph-properties" => "p",
        "text-properties" => "t",
        "drawing-page-properties" => "d",
        "table-cell-properties" => "c",
        "table-column-properties" => "col",
        "table-row-properties" => "row",
        "chart-properties" => "ch",
        _ => "x",
    }
}

fn props_of(node: Node) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for p in elements(node) {
        let sec = section(p.tag_name().name());
        for a in p.attributes() {
            m.insert(format!("{sec}:{}", a.name()), a.value().to_string());
        }
    }
    m
}

fn read_styles(st: &mut Styles, root: Node) {
    for n in root.descendants().filter(|n| n.is_element()) {
        match n.tag_name().name() {
            "style" if n.parent().is_some_and(|p| matches!(p.tag_name().name(), "styles" | "automatic-styles")) => {
                let (Some(name), Some(family)) = (attr(n, "name"), attr(n, "family")) else { continue };
                st.styles.insert((family.into(), name.into()), StyleDef { parent: attr(n, "parent-style-name").map(String::from), props: props_of(n) });
                if let Some(t) = descendant(n, "tab-stops") {
                    let stops = children(t, "tab-stop").map(|t| TabStop { pos: attr(t, "position").and_then(parse_length).unwrap_or(0.0), align: match attr(t, "type") { Some("char") => "decimal", Some(v @ ("center" | "right")) => v, _ => "left" }.into() });
                    st.tabs.insert(name.into(), stops.collect());
                }
                if let Some(c) = descendant(n, "columns") {
                    let count = attr(c, "column-count").and_then(|v| v.parse().ok()).unwrap_or(1);
                    st.columns.insert(name.into(), (count, attr(c, "column-gap").and_then(parse_length).map_or(0.0, util::round2)));
                }
            }
            "default-style" => {
                if let Some(family) = attr(n, "family") {
                    st.defaults.insert(family.into(), StyleDef { parent: None, props: props_of(n) });
                }
            }
            "gradient" | "fill-image" | "marker" | "stroke-dash" | "hatch" => {
                if let Some(name) = attr(n, "name") {
                    let a = n.attributes().map(|a| (a.name().to_string(), a.value().to_string())).collect();
                    st.named.insert(name.into(), (n.tag_name().name().into(), a));
                }
            }
            "list-style" => {
                let Some(name) = attr(n, "name") else { continue };
                let mut levels = HashMap::new();
                for l in elements(n) {
                    let level: u32 = attr(l, "level").and_then(|v| v.parse().ok()).unwrap_or(1);
                    let mut ll = ListLevel::default();
                    if let Some(al) = descendant(l, "list-level-label-alignment") {
                        ll.margin_left = attr(al, "margin-left").and_then(parse_length);
                        ll.indent = attr(al, "text-indent").and_then(parse_length);
                    } else if let Some(pr) = child(l, "list-level-properties") {
                        let space = attr(pr, "space-before").and_then(parse_length).unwrap_or(0.0);
                        let min = attr(pr, "min-label-width").and_then(parse_length).unwrap_or(0.0);
                        ll.margin_left = Some(space + min);
                        ll.indent = Some(-min);
                    }
                    let tp = child(l, "text-properties");
                    let color = tp.and_then(|t| attr(t, "color")).map(util::norm_color).filter(|c| !c.is_empty());
                    let size = tp.and_then(|t| attr(t, "font-size")).and_then(|s| s.strip_suffix('%')).and_then(|s| s.parse::<f64>().ok()).map_or(1.0, |v| v / 100.0);
                    match l.tag_name().name() {
                        "list-level-style-bullet" => {
                            ll.bullet = Some(Bullet { char: attr(l, "bullet-char").unwrap_or("•").to_string(), color, size, font: tp.and_then(|t| attr(t, "font-family")).map(|f| f.trim_matches('\'').to_string()), ..Default::default() });
                        }
                        "list-level-style-image" => {
                            // The path for now: the picture is read with the document.
                            let wide = descendant(l, "list-level-properties").and_then(|p| attr(p, "width")).and_then(parse_length).unwrap_or(0.0);
                            ll.bullet = Some(Bullet { kind: "picture".into(), src: attr(l, "href").unwrap_or("").into(), size: if wide > 0.0 { -wide } else { 1.0 }, ..Default::default() });
                        }
                        "list-level-style-number" => {
                            let f = attr(l, "num-format").unwrap_or("");
                            if f.is_empty() {
                                ll.bullet = None;
                            } else {
                                let suffix = attr(l, "num-suffix").unwrap_or("");
                                let prefix = attr(l, "num-prefix").unwrap_or("");
                                let base = match f {
                                    "a" => "alphaLc",
                                    "A" => "alphaUc",
                                    "i" => "romanLc",
                                    "I" => "romanUc",
                                    "①" => "circleNumDb",
                                    "가" => "ea1JpnKor",
                                    _ => "arabic",
                                };
                                let tail = if base == "circleNumDb" {
                                    "Plain"
                                } else if prefix == "(" {
                                    "ParenBoth"
                                } else if suffix == ")" {
                                    "ParenR"
                                } else if suffix.is_empty() {
                                    "Plain"
                                } else {
                                    "Period"
                                };
                                ll.bullet = Some(Bullet { kind: "number".into(), scheme: format!("{base}{tail}"), color, size, start_at: attr(l, "start-value").and_then(|v| v.parse().ok()).unwrap_or(1), ..Default::default() });
                            }
                        }
                        _ => {}
                    }
                    levels.insert(level, ll);
                }
                st.lists.insert(name.into(), levels);
            }
            "font-face" => {
                if let (Some(name), Some(fam)) = (attr(n, "name"), attr(n, "font-family")) {
                    st.fonts.insert(name.into(), fam.trim_matches(|c| c == '\'' || c == '"').to_string());
                }
            }
            "presentation-page-layout" => {
                let Some(name) = attr(n, "name") else { continue };
                let phs = children(n, "placeholder")
                    .map(|p| {
                        let g = |k: &str| attr(p, k).and_then(parse_length).unwrap_or(0.0);
                        (attr(p, "object").unwrap_or("").to_string(), g("x"), g("y"), g("width"), g("height"))
                    })
                    .collect();
                st.layouts.insert(name.into(), phs);
            }
            "master-page" => {
                if let (Some(name), Some(s)) = (attr(n, "name"), attr(n, "style-name")) {
                    st.master_bg.insert(name.into(), s.into());
                }
            }
            _ => {}
        }
    }
}

impl Styles {
    /// A property through the style's parents, then the family's default.
    fn get(&self, family: &str, name: Option<&str>, key: &str) -> Option<String> {
        let mut current = name.map(String::from);
        let mut guard = 0;
        while let Some(n) = current {
            guard += 1;
            if guard > 32 {
                break;
            }
            let Some(s) = self.styles.get(&(family.to_string(), n)) else { break };
            if let Some(v) = s.props.get(key) {
                return Some(v.clone());
            }
            current = s.parent.clone();
        }
        self.defaults.get(family).and_then(|d| d.props.get(key).cloned())
    }

    /// Like `get` but without the family default.
    fn own(&self, family: &str, name: Option<&str>, key: &str) -> Option<String> {
        let mut current = name.map(String::from);
        let mut guard = 0;
        while let Some(n) = current {
            guard += 1;
            if guard > 32 {
                break;
            }
            let s = self.styles.get(&(family.to_string(), n))?;
            if let Some(v) = s.props.get(key) {
                return Some(v.clone());
            }
            current = s.parent.clone();
        }
        None
    }

    fn font(&self, v: &str) -> String {
        let v = v.split(',').next().unwrap_or("").trim().trim_matches(|c| c == '\'' || c == '"');
        self.fonts.get(v).cloned().unwrap_or_else(|| v.to_string())
    }
}

fn len(v: Option<String>) -> Option<f64> {
    v.as_deref().and_then(parse_length)
}

fn percent(v: &str) -> Option<f64> {
    v.trim().strip_suffix('%').and_then(|n| n.trim().parse::<f64>().ok()).map(|v| v / 100.0)
}

struct Ctx<'a> {
    zip: &'a mut ZipIn,
    st: Styles,
    theme: Theme,
    /// Our own properties of objects, by xml:id (see the writer).
    extras: serde_json::Value,
}

// ───────────────────────── text

/// Text properties in effect: the layers from the outermost style to the span.
#[derive(Clone, Default)]
struct TextLayers(Vec<(String, String)>); // (family, style name), lowest first

impl Ctx<'_> {
    fn text_prop(&self, layers: &TextLayers, key: &str) -> Option<String> {
        for (family, name) in layers.0.iter().rev() {
            if let Some(v) = self.st.own(family, Some(name), key) {
                return Some(v);
            }
        }
        self.st.defaults.get("graphic").and_then(|d| d.props.get(key).cloned())
    }

    fn run(&self, layers: &TextLayers, text: String) -> Run {
        let get = |k: &str| self.text_prop(layers, &format!("t:{k}"));
        let mut size = 18.0;
        // Sizes may be relative to the layer below.
        for (family, name) in &layers.0 {
            if let Some(v) = self.st.own(family, Some(name), "t:font-size") {
                if let Some(p) = percent(&v) {
                    size *= p;
                } else if let Some(l) = parse_length(&v) {
                    size = l;
                }
            }
        }
        if layers.0.is_empty() {
            if let Some(l) = self.st.defaults.get("graphic").and_then(|d| d.props.get("t:font-size")).and_then(|v| parse_length(v)) {
                size = l;
            }
        }
        let font = get("font-family").or_else(|| get("font-name")).map(|f| self.st.font(&f)).unwrap_or_else(|| self.theme.fonts.minor_latin.clone());
        let ea = get("font-family-asian").or_else(|| get("font-name-asian")).map(|f| self.st.font(&f)).unwrap_or_default();
        let pos = get("text-position").unwrap_or_default();
        Run {
            text,
            font_ea: if ea.is_empty() || ea == font { String::new() } else { ea },
            font,
            size: util::round2(size),
            bold: get("font-weight").is_some_and(|w| w == "bold" || w.parse::<u32>().is_ok_and(|n| n >= 600)),
            italic: get("font-style").is_some_and(|s| s == "italic" || s == "oblique"),
            underline: get("text-underline-style").is_some_and(|s| s != "none"),
            strike: get("text-line-through-style").is_some_and(|s| s != "none"),
            double_strike: get("text-line-through-type").is_some_and(|s| s == "double") && get("text-line-through-style").is_some_and(|s| s != "none"),
            small_caps: get("font-variant").is_some_and(|s| s == "small-caps"),
            underline_color: get("text-underline-color").map(|c| util::norm_color(&c)).filter(|c| c.starts_with('#')).unwrap_or_default(),
            underline_kind: {
                let word = |k: &str| get(&format!("text-underline-{k}")).unwrap_or_default();
                match (word("style").as_str(), word("type").as_str(), word("width").as_str()) {
                    ("" | "none", ..) => "",
                    _ if word("mode") == "skip-white-space" => "words",
                    (_, "double", _) => "double",
                    ("dotted", ..) => "dotted",
                    ("dash" | "long-dash", ..) => "dash",
                    ("dot-dash" | "dot-dot-dash", ..) => "dotDash",
                    ("wave", ..) => "wavy",
                    (_, _, "bold" | "thick") => "heavy",
                    _ => "",
                }
                .into()
            },
            color: get("color").map(|c| util::norm_color(&c)).filter(|c| !c.is_empty()).unwrap_or_else(|| crate::themes::text_color(&self.theme)),
            highlight: get("background-color").map(|c| util::norm_color(&c)).filter(|c| !c.is_empty()),
            baseline: if pos.starts_with("super") {
                30.0
            } else if pos.starts_with("sub") || pos.starts_with('-') {
                -25.0
            } else {
                0.0
            },
            caps: get("text-transform").is_some_and(|t| t == "uppercase"),
            spacing: get("letter-spacing").and_then(|v| parse_length(&v)).map_or(0.0, util::round2),
            effect: get("effect").unwrap_or_default(),
            ..Default::default()
        }
    }

    fn inline(&self, node: Node, layers: &TextLayers, link: Option<&str>, out: &mut Vec<Run>) {
        for n in node.children() {
            if n.is_text() {
                let t = collapse(n.text().unwrap_or(""));
                if !t.is_empty() {
                    let mut r = self.run(layers, t);
                    r.link = link.map(String::from);
                    out.push(r);
                }
                continue;
            }
            if !n.is_element() {
                continue;
            }
            let mut push = |text: String, field: Option<&str>| {
                let mut r = self.run(layers, text);
                r.link = link.map(String::from);
                r.field = field.map(String::from);
                out.push(r);
            };
            match n.tag_name().name() {
                "span" => {
                    let mut l = layers.clone();
                    if let Some(s) = attr(n, "style-name") {
                        l.0.push(("text".into(), s.into()));
                    }
                    self.inline(n, &l, link, out);
                }
                "a" => self.inline(n, layers, attr(n, "href").or(link), out),
                "s" => push(" ".repeat(attr(n, "c").and_then(|c| c.parse().ok()).unwrap_or(1)), None),
                "tab" => push("\t".into(), None),
                "line-break" => push("\n".into(), None),
                "page-number" => push(util::all_text(n), Some("slidenum")),
                "date" | "time" => push(util::all_text(n), Some("datetime")),
                _ => self.inline(n, layers, link, out),
            }
        }
    }

    /// Paragraphs of a text container (text:p, text:h, text:list).
    fn paragraphs(&self, node: Node, base: &TextLayers, outline: bool, out: &mut Vec<Para>) {
        self.paragraphs_in(node, base, None, 0, outline, out);
    }

    fn paragraphs_in(&self, node: Node, base: &TextLayers, list: Option<&str>, depth: u32, outline: bool, out: &mut Vec<Para>) {
        for n in elements(node) {
            match n.tag_name().name() {
                "p" | "h" => out.push(self.paragraph(n, base, list, depth, outline)),
                "list" => {
                    let style = attr(n, "style-name").or(list);
                    for item in elements(n).filter(|i| matches!(i.tag_name().name(), "list-item" | "list-header")) {
                        self.paragraphs_in(item, base, style, depth + 1, outline, out);
                    }
                }
                _ => {}
            }
        }
    }

    fn paragraph(&self, p: Node, base: &TextLayers, list: Option<&str>, depth: u32, outline: bool) -> Para {
        let level = depth.saturating_sub(1);
        let mut layers = base.clone();
        // Outline frames: the outline level's presentation style.
        if outline && depth > 1 {
            if let Some((fam, name)) = base.0.last() {
                if fam == "presentation" {
                    if let Some(stem) = name.strip_suffix("outline1") {
                        layers.0.push(("presentation".into(), format!("{stem}outline{}", level + 1)));
                    }
                }
            }
        }
        let pstyle = attr(p, "style-name");
        if let Some(s) = pstyle {
            layers.0.push(("paragraph".into(), s.into()));
        }
        let pget = |k: &str| -> Option<String> {
            for (family, name) in layers.0.iter().rev() {
                if let Some(v) = self.st.own(family, Some(name), &format!("p:{k}")) {
                    return Some(v);
                }
            }
            None
        };
        let mut para = Para {
            level,
            align: match pget("text-align").as_deref() {
                Some("center") => "center",
                Some("end" | "right") => "right",
                Some("justify") if pget("text-align-last").as_deref() == Some("justify") => "distributed",
                Some("justify") => "justify",
                _ => "left",
            }
            .into(),
            ..Default::default()
        };
        para.space_before = len(pget("margin-top")).map_or(0.0, util::round2);
        para.space_after = len(pget("margin-bottom")).map_or(0.0, util::round2);
        para.margin_left = len(pget("margin-left")).map_or(0.0, util::round2);
        para.indent = len(pget("text-indent")).map_or(0.0, util::round2);
        if let Some(lh) = pget("line-height") {
            if let Some(p) = percent(&lh) {
                para.line_spacing = util::round2(p);
            } else if let Some(l) = parse_length(&lh) {
                para.line_exact = util::round2(l);
            }
        }
        if depth > 0 {
            let lvl = list.and_then(|l| self.st.lists.get(l)).and_then(|m| m.get(&depth).or_else(|| m.get(&1)));
            match lvl {
                Some(l) => {
                    para.bullet = l.bullet.clone();
                    if let Some(m) = l.margin_left {
                        para.margin_left = util::round2(m);
                    }
                    if let Some(i) = l.indent {
                        para.indent = util::round2(i);
                    }
                }
                None => para.bullet = Some(Bullet::default()),
            }
        }
        if let Some(stops) = layers.0.iter().rev().find_map(|(_, name)| self.st.tabs.get(name)) {
            para.tabs = stops.iter().map(|t| TabStop { pos: util::round2(t.pos + para.margin_left), align: t.align.clone() }).collect();
        }
        let mut runs = Vec::new();
        self.inline(p, &layers, None, &mut runs);
        // Merge neighbours with the same formatting.
        let mut merged: Vec<Run> = Vec::new();
        for r in runs {
            if let Some(last) = merged.last_mut() {
                if last.field.is_none() && r.field.is_none() && (Run { text: String::new(), ..last.clone() }) == (Run { text: String::new(), ..r.clone() }) {
                    last.text.push_str(&r.text);
                    continue;
                }
            }
            merged.push(r);
        }
        if merged.is_empty() {
            merged.push(self.run(&layers, String::new()));
        }
        para.runs = merged;
        if let Some(b) = para.bullet.as_mut().filter(|b| b.size < 0.0) {
            b.size = util::round2(-b.size / para.runs[0].size.max(1.0));
        }
        para
    }
}

fn collapse(t: &str) -> String {
    let mut out = String::new();
    let mut space = false;
    for c in t.chars() {
        if c == ' ' || c == '\n' || c == '\t' || c == '\r' {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(c);
            space = false;
        }
    }
    out
}

// ───────────────────────── shapes

#[derive(Clone, Copy, Default)]
struct Frame {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rot: f64,
}

fn parse_transform(t: &str) -> (f64, f64, f64) {
    // (rotation radians, tx, ty)
    let (mut rot, mut tx, mut ty) = (0.0, 0.0, 0.0);
    let mut rest = t;
    while let Some(open) = rest.find('(') {
        let name = rest[..open].trim().trim_start_matches(',').trim();
        let Some(close) = rest[open..].find(')') else { break };
        let args: Vec<&str> = rest[open + 1..open + close].split([' ', ',']).filter(|s| !s.is_empty()).collect();
        match name {
            "rotate" => rot = args.first().and_then(|a| a.parse::<f64>().ok()).unwrap_or(0.0),
            "translate" => {
                tx = args.first().and_then(|a| parse_length(a)).unwrap_or(0.0);
                ty = args.get(1).and_then(|a| parse_length(a)).unwrap_or(0.0);
            }
            _ => {}
        }
        rest = &rest[open + close + 1..];
    }
    (rot, tx, ty)
}

fn frame_of(n: Node) -> Frame {
    let g = |k: &str| attr(n, k).and_then(parse_length).unwrap_or(0.0);
    let (w, h) = (g("width"), g("height"));
    if let Some(t) = attr(n, "transform") {
        let (a, tx, ty) = parse_transform(t);
        // rotate(a) then translate: the centre of the box.
        let th = -a;
        let cx = tx + (w / 2.0 * th.cos() - h / 2.0 * th.sin());
        let cy = ty + (w / 2.0 * th.sin() + h / 2.0 * th.cos());
        return Frame { x: cx - w / 2.0, y: cy - h / 2.0, w, h, rot: th.to_degrees().rem_euclid(360.0) };
    }
    Frame { x: g("x"), y: g("y"), w, h, rot: 0.0 }
}

fn place(el: &mut El, f: Frame) {
    el.x = util::round2(f.x);
    el.y = util::round2(f.y);
    el.w = util::round2(f.w);
    el.h = util::round2(f.h);
    let r = util::round2(f.rot);
    el.rot = if (r - 360.0).abs() < 0.01 { 0.0 } else { r };
}

fn marker_kind(name: &str) -> String {
    let n = name.to_ascii_lowercase().replace("_20_", " ");
    if n.is_empty() {
        "none"
    } else if n.contains("circle") || n.contains("oval") {
        "oval"
    } else if n.contains("square") || n.contains("diamond") {
        "diamond"
    } else if n.contains("stealth") {
        "stealth"
    } else if n == "arrow" || n.contains("line arrow") {
        "arrow"
    } else {
        "triangle"
    }
    .to_string()
}

impl Ctx<'_> {
    fn gprop(&self, style: Option<&str>, key: &str) -> Option<String> {
        self.st.get("graphic", style, &format!("g:{key}")).or_else(|| self.st.get("presentation", style, &format!("g:{key}")))
    }

    fn named_attr(&self, name: &str, key: &str) -> Option<String> {
        self.st.named.get(name).and_then(|(_, a)| a.get(key).cloned())
    }

    fn picture_src(&mut self, href: &str) -> Option<String> {
        let path = href.trim_start_matches("./");
        let bytes = self.zip.bytes(path)?;
        Some(util::picture_url(&bytes, path))
    }

    /// Fill from properties (graphic, drawing-page or table-cell); `shape`: default when unset.
    fn fill(&mut self, props: &HashMap<String, String>, shape: bool) -> Option<Fill> {
        let get = |k: &str| props.get(k).cloned();
        let kind = get("fill").unwrap_or_else(|| if shape && get("fill-color").is_some() { "solid".into() } else { "none".into() });
        let alpha = get("opacity").and_then(|o| percent(&o)).unwrap_or(1.0);
        match kind.as_str() {
            "solid" => Some(Fill::Solid { color: get("fill-color").map(|c| util::norm_color(&c)).filter(|c| !c.is_empty()).unwrap_or_else(|| "#729fcf".into()), alpha: util::round2(alpha), scheme: None }),
            "gradient" => {
                let name = get("fill-gradient-name").unwrap_or_default();
                let a = |k: &str| self.named_attr(&name, k);
                let start = a("start-color").map(|c| util::norm_color(&c)).unwrap_or_else(|| "#ffffff".into());
                let end = a("end-color").map(|c| util::norm_color(&c)).unwrap_or_else(|| "#000000".into());
                let style = a("style").unwrap_or_else(|| "linear".into());
                let odf_angle = a("angle").map(|v| parse_angle(&v)).unwrap_or(0.0);
                let angle = util::round2((90.0 - odf_angle).rem_euclid(360.0));
                let stops = if style == "axial" { vec![Stop::new(0.0, &end), Stop::new(0.5, &start), Stop::new(1.0, &end)] } else { vec![Stop::new(0.0, &start), Stop::new(1.0, &end)] };
                Some(Fill::Gradient { stops, angle, radial: matches!(style.as_str(), "radial" | "ellipsoid" | "square" | "rectangular") })
            }
            "bitmap" => {
                let name = get("fill-image-name").unwrap_or_default();
                let href = self.named_attr(&name, "href")?;
                let src = self.picture_src(&href)?;
                let tile = get("repeat").is_some_and(|r| r == "repeat");
                Some(Fill::Image { src, fit: Some(if tile { "tile" } else { "stretch" }.into()) })
            }
            "hatch" => {
                let name = get("fill-hatch-name").unwrap_or_default();
                Some(Fill::solid(&self.named_attr(&name, "color").map(|c| util::norm_color(&c)).unwrap_or_else(|| "#000000".into())))
            }
            _ => None,
        }
    }

    fn stroke(&self, style: Option<&str>, shape: bool) -> Option<Line> {
        let kind = self.gprop(style, "stroke").unwrap_or_else(|| if shape { "solid".into() } else { "none".into() });
        if kind == "none" {
            return None;
        }
        let dash = if kind == "dash" {
            let name = self.gprop(style, "stroke-dash").unwrap_or_default();
            let l = |k: &str| self.named_attr(&name, k).and_then(|v| percent(&v).or_else(|| parse_length(&v)));
            let dots2 = self.named_attr(&name, "dots2").is_some();
            match (l("dots1-length").unwrap_or(1.0), dots2) {
                (d, true) if d >= 4.0 => "longDashDot",
                (_, true) => "dashDot",
                (d, false) if d >= 4.0 => "longDash",
                (d, false) if d <= 1.0 => "dot",
                _ => "dash",
            }
        } else {
            "solid"
        };
        Some(Line {
            color: self.gprop(style, "stroke-color").map(|c| util::norm_color(&c)).filter(|c| !c.is_empty()).unwrap_or_else(|| "#3465a4".into()),
            width: util::round2(len(self.gprop(style, "stroke-width")).unwrap_or(0.0).max(0.75)),
            dash: dash.into(),
            alpha: self.gprop(style, "stroke-opacity").and_then(|o| percent(&o)).map_or(1.0, util::round2),
            scheme: None,
        })
    }

    fn shadow(&self, style: Option<&str>) -> Option<Shadow> {
        if self.gprop(style, "shadow").as_deref() != Some("visible") {
            return None;
        }
        Some(Shadow {
            color: self.gprop(style, "shadow-color").map(|c| util::norm_color(&c)).unwrap_or_else(|| "#808080".into()),
            dx: len(self.gprop(style, "shadow-offset-x")).map_or(2.0, util::round2),
            dy: len(self.gprop(style, "shadow-offset-y")).map_or(2.0, util::round2),
            alpha: self.gprop(style, "shadow-opacity").and_then(|o| percent(&o)).map_or(1.0, util::round2),
            blur: len(self.gprop(style, "shadow-blur")).map_or(0.0, util::round2),
        })
    }

    fn text_body(&self, node: Node, style: Option<&str>, pres_style: Option<&str>, outline: bool) -> TextBody {
        let mut base = TextLayers::default();
        if let Some(p) = pres_style {
            base.0.push(("presentation".into(), p.into()));
        }
        if let Some(s) = style {
            base.0.push(("graphic".into(), s.into()));
        }
        let get = |k: &str| self.gprop(style, k).or_else(|| pres_style.and_then(|p| self.st.get("presentation", Some(p), &format!("g:{k}"))));
        let mut tb = TextBody {
            v_align: match get("textarea-vertical-align").as_deref() {
                Some("middle") => "middle",
                Some("bottom") => "bottom",
                _ => "top",
            }
            .into(),
            insets: [len(get("padding-left")).unwrap_or(7.2), len(get("padding-top")).unwrap_or(3.6), len(get("padding-right")).unwrap_or(7.2), len(get("padding-bottom")).unwrap_or(3.6)].map(util::round2),
            wrap: get("wrap-option").is_none_or(|w| w != "no-wrap"),
            ..Default::default()
        };
        if get("shrink-to-fit").as_deref() == Some("true") || get("fit-to-size").as_deref() == Some("shrink-to-fit") {
            tb.autofit = "shrink".into();
        } else if get("auto-grow-height").as_deref() == Some("true") {
            tb.autofit = "resize".into();
        }
        match self.st.get("graphic", style, "p:writing-mode").as_deref() {
            Some(w) if w.starts_with("tb") => tb.vertical = true,
            Some("bt-lr") => {
                tb.vertical = true;
                tb.turn = "270".into();
            }
            _ => {}
        }
        if let Some((n, gap)) = style.and_then(|s| self.st.columns.get(s)) {
            (tb.columns, tb.column_gap) = ((*n).max(1), *gap);
        }
        self.paragraphs(node, &base, outline, &mut tb.paragraphs);
        tb
    }

    fn base_el(&self, n: Node, kind: &str) -> (El, Option<String>) {
        let mut el = El::new(kind, 0.0, 0.0, 0.0, 0.0);
        place(&mut el, frame_of(n));
        // Only while the page is read: connectors name their shapes by it.
        if let Some(id) = n.attributes().find(|a| a.name() == "id" && a.namespace().is_some_and(|ns| ns.contains("drawing"))).map(|a| a.value()).or_else(|| attr(n, "id")) {
            el.id = format!("#{id}");
        }
        el.name = attr(n, "name").unwrap_or("").to_string();
        el.invisible = attr(n, "display") == Some("none");
        el.decorative = attr(n, "decorative") == Some("true");
        el.alt = child(n, "desc").map(util::all_text).unwrap_or_default();
        el.link = descendant(n, "event-listener").and_then(|e| {
            Some(
                match attr(e, "action") {
                    Some("next-page") => "#next".to_string(),
                    Some("previous-page") => "#prev".to_string(),
                    Some("first-page") => "#first".to_string(),
                    Some("last-page") => "#last".to_string(),
                    Some("stop") => "#end".to_string(),
                    _ => {
                        let href = attr(e, "href")?;
                        match href.strip_prefix('#') {
                            Some(page) => format!("#page={page}"),
                            None => href.to_string(),
                        }
                    }
                },
            )
        });
        el.placeholder = attr(n, "class").and_then(|c| {
            Some(match c {
                "title" => "title",
                "subtitle" => "subtitle",
                "outline" | "text" | "object" | "chart" | "table" | "orgchart" => "body",
                "graphic" => "picture",
                "footer" => "footer",
                "page-number" => "slideNumber",
                "date-time" => "date",
                _ => return None,
            })
        })
        .map(String::from);
        (el, attr(n, "style-name").map(String::from))
    }

    fn shape_common(&mut self, el: &mut El, style: Option<&str>, shape: bool) {
        let props = collect(&|k: &str| self.gprop(style, k));
        el.fill = self.fill(&props, shape).filter(|f| !f.is_none());
        el.line = self.stroke(style, shape);
        el.shadow = self.shadow(style);
        el.effects = self.effects(style);
    }

    fn effects(&self, style: Option<&str>) -> Option<Effects> {
        let mut fx = Effects { soft: len(self.gprop(style, "softedge-radius")).map_or(0.0, util::round2), ..Default::default() };
        if let Some(r) = len(self.gprop(style, "glow-radius")).filter(|r| *r > 0.0) {
            fx.glow = Some(Glow {
                radius: util::round2(r),
                color: self.gprop(style, "glow-color").map_or_else(|| "#ffc000".into(), |c| util::norm_color(&c)),
                alpha: self.gprop(style, "glow-transparency").and_then(|t| percent(&t)).map_or(1.0, |t| util::round2(1.0 - t)),
            });
        }
        fx.recolor = match self.gprop(style, "color-mode").as_deref() {
            Some("greyscale") => "gray".into(),
            Some("mono") => "bw:0.5".into(),
            _ => String::new(),
        };
        (fx != Effects::default()).then_some(fx)
    }

    fn element(&mut self, n: Node, out: &mut Vec<El>) {
        let before = out.len();
        self.element_inner(n, out);
        let Some(x) = n.attributes().filter(|a| a.name() == "id").find_map(|a| self.extras.get("objects").and_then(|o| o.get(a.value()))).cloned() else { return };
        let Some(el) = out.get_mut(before) else { return };
        if let Some(d) = x.get("diagram").and_then(|d| serde_json::from_value::<Diagram>(d.clone()).ok()) {
            if el.kind == "group" {
                el.kind = "diagram".into();
                el.diagram = Some(d);
            }
        }
        if let Some(m) = x.get("model3d") {
            let mut model: Model3d = serde_json::from_value(m.clone()).unwrap_or_default();
            model.poster = el.src.take().filter(|_| el.kind == "image");
            if let Some(bytes) = x.get("file").and_then(|f| f.as_str()).and_then(|f| self.zip.bytes(f)) {
                el.src = Some(format!("data:model/gltf-binary;base64,{}", util::b64_encode(&bytes)));
            }
            el.kind = "model3d".into();
            el.model3d = Some(model);
        }
        if x.get("zoom").is_some() {
            if let Some(target) = el.link.take() {
                el.kind = "zoom".into();
                el.zoom = Some(target);
                el.text = None;
            }
        }
        if let (Some(m), Some(info)) = (x.get("media"), el.media.as_mut()) {
            info.autoplay = m.get("autoplay").and_then(|v| v.as_bool()).unwrap_or(false);
            info.looping = m.get("loop").and_then(|v| v.as_bool()).unwrap_or(info.looping);
            if let Some(k) = m.get("kind").and_then(|v| v.as_str()).filter(|k| !k.is_empty()) {
                info.kind = k.to_string();
            }
            let num = |k: &str| m.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
            (info.trim_start, info.trim_end, info.duration) = (num("trimStart"), num("trimEnd"), num("duration"));
            (info.volume, info.fade_in, info.fade_out) = (m.get("volume").and_then(|v| v.as_f64()).unwrap_or(1.0), num("fadeIn"), num("fadeOut"));
            info.across = num("across") as u32;
            let yes = |k: &str| m.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
            (info.hide, info.rewind, info.full_screen, info.narration) = (yes("hide"), yes("rewind"), yes("fullScreen"), yes("narration"));
            info.bookmarks = m.get("bookmarks").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
            info.captions = m.get("captions").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
        }
        el.locked = x.get("locked").is_some();
        if let (Some(a), Some(t)) = (x.get("art"), &el.text) {
            let mut a = a.clone();
            a["text"] = t.paragraphs.iter().map(Para::plain).collect::<Vec<_>>().join("\n").into();
            el.kind = "wordart".into();
            el.art = Some(a);
            el.text = None;
            el.shape = None;
            (el.fill, el.line, el.custom, el.adj) = (None, None, None, None);
        }
        if let (Some(ink), Some(was)) = (x.get("ink").and_then(|v| serde_json::from_value(v.clone()).ok()), x.get("box").and_then(|b| serde_json::from_value(b.clone()).ok())) {
            *el = crate::ink::restore(el, ink, was);
        }
        if let (Some(m), Some(math)) = (x.get("math"), el.math.as_mut()) {
            if let Some(v) = m.get("size").and_then(|v| v.as_f64()) {
                math.size = v;
            }
            math.color = m.get("color").and_then(|v| v.as_str()).unwrap_or("").to_string();
        }
    }

    fn element_inner(&mut self, n: Node, out: &mut Vec<El>) {
        match n.tag_name().name() {
            "frame" => {
                if let Some(e) = self.frame(n) {
                    out.push(e);
                }
            }
            "custom-shape" => out.push(self.custom_shape(n)),
            "rect" | "ellipse" | "circle" => {
                let (mut el, style) = self.base_el(n, "shape");
                el.shape = Some(if n.tag_name().name() == "rect" {
                    if attr(n, "corner-radius").and_then(parse_length).unwrap_or(0.0) > 0.0 {
                        "roundRect"
                    } else {
                        "rect"
                    }
                } else {
                    "ellipse"
                }
                .into());
                self.shape_common(&mut el, style.as_deref(), true);
                if elements(n).any(|c| matches!(c.tag_name().name(), "p" | "list")) {
                    el.text = Some(self.text_body(n, style.as_deref(), attr(n, "presentation-style-name"), false));
                }
                out.push(el);
            }
            "polygon" | "polyline" | "path" => {
                let (mut el, style) = self.base_el(n, "shape");
                let vb: Vec<f64> = attr(n, "viewBox").unwrap_or("0 0 1 1").split_whitespace().filter_map(|v| v.parse().ok()).collect();
                let (vw, vh) = (vb.get(2).copied().unwrap_or(1.0).max(1e-9), vb.get(3).copied().unwrap_or(1.0).max(1e-9));
                let (vx, vy) = (vb.first().copied().unwrap_or(0.0), vb.get(1).copied().unwrap_or(0.0));
                let path = if n.tag_name().name() == "path" {
                    absolute_path(attr(n, "d").unwrap_or(""), vx, vy)
                } else {
                    let pts: Vec<f64> = attr(n, "points").unwrap_or("").split([' ', ',']).filter_map(|v| v.parse().ok()).collect();
                    let mut d = String::new();
                    for (i, p) in pts.chunks(2).filter(|c| c.len() == 2).enumerate() {
                        d.push_str(&format!("{}{} {} ", if i == 0 { "M" } else { "L" }, util::fmt(p[0] - vx), util::fmt(p[1] - vy)));
                    }
                    if n.tag_name().name() == "polygon" {
                        d.push('Z');
                    }
                    d.trim().to_string()
                };
                el.shape = Some("rect".into());
                el.custom = Some(CustomGeom { w: vw, h: vh, path });
                let closed = n.tag_name().name() != "polyline";
                self.shape_common(&mut el, style.as_deref(), closed);
                if !closed {
                    el.fill = None;
                }
                out.push(el);
            }
            "line" | "connector" => {
                let (mut el, style) = self.base_el(n, "line");
                let g = |k: &str| attr(n, k).and_then(parse_length).unwrap_or(0.0);
                let (x1, y1, x2, y2) = (g("x1"), g("y1"), g("x2"), g("y2"));
                el.x = util::round2(x1.min(x2));
                el.y = util::round2(y1.min(y2));
                el.w = util::round2((x2 - x1).abs());
                el.h = util::round2((y2 - y1).abs());
                el.flip_h = x2 < x1;
                el.flip_v = y2 < y1;
                el.shape = Some(match (n.tag_name().name(), attr(n, "type")) {
                    ("connector", Some("curve")) => "curvedConnector3",
                    ("connector", Some("standard") | None) => "bentConnector3",
                    _ => "line",
                }
                .into());
                el.line = Some(self.stroke(style.as_deref(), true).unwrap_or_default());
                let head = marker_kind(&self.gprop(style.as_deref(), "marker-end").unwrap_or_default());
                let tail = marker_kind(&self.gprop(style.as_deref(), "marker-start").unwrap_or_default());
                let glue = |k: &str| Some(Glue { id: format!("#{}", attr(n, &format!("{k}-shape"))?), site: attr(n, &format!("{k}-glue-point")).and_then(|v| v.parse::<usize>().ok()).and_then(|v| [0, 3, 2, 1].get(v).copied()).unwrap_or(0) });
                let conn = Conn { start: glue("start"), end: glue("end") };
                if conn.start.is_some() || conn.end.is_some() {
                    el.conn = Some(conn);
                }
                if head != "none" || tail != "none" {
                    el.arrow = Some(Arrow { head, tail });
                }
                out.push(el);
            }
            "g" => {
                let mut kids = Vec::new();
                for c in elements(n) {
                    self.element(c, &mut kids);
                }
                if kids.is_empty() {
                    return;
                }
                let mut g = El::new("group", 0.0, 0.0, 0.0, 0.0);
                g.name = attr(n, "name").unwrap_or("").to_string();
                let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
                for k in &kids {
                    x0 = x0.min(k.x);
                    y0 = y0.min(k.y);
                    x1 = x1.max(k.x + k.w);
                    y1 = y1.max(k.y + k.h);
                }
                g.x = util::round2(x0);
                g.y = util::round2(y0);
                g.w = util::round2(x1 - x0);
                g.h = util::round2(y1 - y0);
                g.children = kids;
                out.push(g);
            }
            _ => {}
        }
    }

    fn custom_shape(&mut self, n: Node) -> El {
        let (mut el, style) = self.base_el(n, "shape");
        let geo = child(n, "enhanced-geometry");
        let draw_type = geo.and_then(|g| attr(g, "type")).unwrap_or("rectangle");
        if geo.is_some_and(|g| attr(g, "text-path") == Some("true")) {
            // Bent text of another program (ours gets its own look back afterwards).
            self.shape_common(&mut el, style.as_deref(), true);
            let tb = self.text_body(n, style.as_deref(), None, false);
            let run = tb.paragraphs.first().and_then(|p| p.runs.first()).cloned().unwrap_or_default();
            let fill = match &el.fill {
                Some(Fill::Gradient { stops, angle, .. }) => serde_json::json!({ "type": "gradient", "angle": angle, "color": stops[0].color, "stops": stops.iter().map(|s| serde_json::json!({ "pos": s.pos, "color": s.color })).collect::<Vec<_>>() }),
                f => serde_json::json!({ "type": "solid", "color": f.as_ref().and_then(|f| f.main_color()).unwrap_or(&run.color) }),
            };
            el.art = Some(serde_json::json!({
                "text": tb.plain(), "font": run.font, "size": run.size, "bold": run.bold, "italic": run.italic, "align": "center",
                "fill": fill, "outline": el.line.as_ref().map(|l| serde_json::json!({ "color": l.color, "width": l.width })),
                "warp": super::fontwork::warp_of(draw_type), "bend": 1.0,
            }));
            el.kind = "wordart".into();
            el.text = Some(tb);
            (el.fill, el.line, el.shape) = (None, None, None);
            return el;
        }
        match super::preset_of(draw_type) {
            Some(p) => {
                // Our own modifiers come back as adjust values.
                if let Some(m) = geo.and_then(|g| attr(g, "modifiers")) {
                    let defaults = geom::adjust_defaults(&p);
                    let vals: Vec<f64> = m.split_whitespace().filter_map(|v| v.parse().ok()).collect();
                    if draw_type.starts_with("ooxml-") && vals.len() == defaults.len() {
                        let adj: std::collections::BTreeMap<String, f64> = defaults.iter().zip(vals).filter(|((_, d), v)| (d - v).abs() > 0.5).map(|((k, _), v)| (k.clone(), v)).collect();
                        if !adj.is_empty() {
                            el.adj = Some(adj);
                        }
                    }
                }
                el.shape = Some(p);
            }
            None => {
                el.shape = Some("rect".into());
                // A plain outline (numbers only) is kept as it is.
                if let Some(g) = geo {
                    let path = attr(g, "enhanced-path").unwrap_or("");
                    if !path.is_empty() && !path.contains('?') && !path.contains('$') {
                        let vb: Vec<f64> = attr(g, "viewBox").unwrap_or("0 0 21600 21600").split_whitespace().filter_map(|v| v.parse().ok()).collect();
                        let d = enhanced_to_svg(path);
                        if !d.is_empty() {
                            el.custom = Some(CustomGeom { w: vb.get(2).copied().unwrap_or(21600.0), h: vb.get(3).copied().unwrap_or(21600.0), path: d });
                        }
                    }
                }
            }
        }
        if let Some(g) = geo {
            el.flip_h = attr(g, "mirror-horizontal") == Some("true");
            el.flip_v = attr(g, "mirror-vertical") == Some("true");
        }
        self.shape_common(&mut el, style.as_deref(), true);
        if elements(n).any(|c| matches!(c.tag_name().name(), "p" | "list" | "h")) {
            let tb = self.text_body(n, style.as_deref(), attr(n, "presentation-style-name"), false);
            if tb.paragraphs.iter().any(|p| p.runs.iter().any(|r| !r.text.is_empty())) {
                el.text = Some(tb);
            }
        }
        el
    }

    fn frame(&mut self, n: Node) -> Option<El> {
        let (mut el, style) = self.base_el(n, "text");
        let pres_style = attr(n, "presentation-style-name").map(String::from);
        if let Some(tb) = child(n, "text-box") {
            let outline = el.placeholder.as_deref() == Some("body");
            el.shape = Some("rect".into());
            el.text = Some(self.text_body(tb, style.as_deref(), pres_style.as_deref(), outline));
            if attr(n, "placeholder") == Some("true") {
                el.text.as_mut().unwrap().paragraphs.retain(|p| p.runs.iter().any(|r| !r.text.is_empty()));
            }
            if let Some(t) = &mut el.text {
                if t.paragraphs.is_empty() {
                    t.paragraphs.push(Para { runs: vec![self.run(&TextLayers::default(), String::new())], ..Default::default() });
                }
            }
            self.shape_common(&mut el, style.as_deref(), false);
            return Some(el);
        }
        if let Some(t) = child(n, "table") {
            el.kind = "table".into();
            el.placeholder = None;
            el.table = Some(self.table(t));
            return Some(el);
        }
        if let Some(pl) = child(n, "plugin") {
            let href = attr(pl, "href").unwrap_or("").trim_start_matches("./").to_string();
            if let Some(bytes) = self.zip.bytes(&href) {
                let param = |k: &str| children(pl, "param").find(|p| attr(*p, "name") == Some(k)).and_then(|p| attr(p, "value")).map(String::from);
                let mime = attr(pl, "mime-type").map(String::from).or_else(|| param("MediaMimeType")).unwrap_or_else(|| "video/mp4".into());
                let poster = children(n, "image").next().and_then(|i| attr(i, "href")).and_then(|h| self.picture_src(h));
                el.kind = "media".into();
                el.placeholder = None;
                el.text = None;
                el.src = Some(format!("data:{mime};base64,{}", util::b64_encode(&bytes)));
                el.media = Some(MediaInfo { kind: if mime.starts_with("audio") { "audio".into() } else { "video".into() }, mime, autoplay: false, looping: param("Loop").is_some_and(|v| v == "true"), poster, ..Default::default() });
                return Some(el);
            }
        }
        if let Some((name, data)) = child(n, "object-ole").and_then(|o| attr(o, "href")).and_then(|h| self.zip.bytes(h.trim_start_matches("./"))).and_then(|b| crate::pptx::ole::unwrap(&b)) {
            el.kind = "object".into();
            el.placeholder = None;
            el.text = None;
            el.src = Some(util::picture_url(&data, &name));
            el.file = name;
            el.media = Some(MediaInfo { kind: "object".into(), poster: children(n, "image").next().and_then(|i| attr(i, "href")).and_then(|h| self.picture_src(h)), ..Default::default() });
            return Some(el);
        }
        if let Some(o) = child(n, "object") {
            let href = attr(o, "href").unwrap_or("").trim_start_matches("./").to_string();
            let inline = child(o, "math");
            if let Some(m) = inline {
                let latex = docscore::math::mathml_to_tex(m);
                el.kind = "math".into();
                el.placeholder = None;
                el.math = Some(MathObj { mathml: docscore::math::to_mathml(&latex, true), latex, size: 28.0, color: String::new() });
                return Some(el);
            }
            if let Some(xml) = self.zip.text(&format!("{href}/content.xml")) {
                if let Ok(doc) = util::parse_xml(&xml) {
                    if doc.root_element().tag_name().name() == "math" {
                        let latex = docscore::math::mathml_to_tex(doc.root_element());
                        el.kind = "math".into();
                        el.placeholder = None;
                        el.math = Some(MathObj { mathml: docscore::math::to_mathml(&latex, true), latex, size: 28.0, color: String::new() });
                        return Some(el);
                    }
                }
                if let Some(c) = read_chart(&xml) {
                    el.kind = "chart".into();
                    el.placeholder = None;
                    el.chart = Some(c);
                    return Some(el);
                }
            }
        }
        // Pictures (also an object's replacement picture).
        let image = children(n, "image").next()?;
        let href = attr(image, "href")?;
        let src = self.picture_src(href)?;
        el.kind = "image".into();
        if let Some(clip) = self.gprop(style.as_deref(), "clip") {
            if let Some((_, bytes)) = util::parse_data_url(&src) {
                if let Some((w, h)) = super::write::image_size(&bytes) {
                    let (w, h) = (f64::from(w) * 0.75, f64::from(h) * 0.75);
                    let v: Vec<f64> = clip.trim_start_matches("rect(").trim_end_matches(')').split([',', ' ']).filter(|s| !s.is_empty()).filter_map(parse_length).collect();
                    if v.len() == 4 && w > 0.0 && h > 0.0 {
                        let c = Crop { t: util::round2(v[0] / h), r: util::round2(v[1] / w), b: util::round2(v[2] / h), l: util::round2(v[3] / w) };
                        if c != Crop::default() {
                            el.crop = Some(c);
                        }
                    }
                }
            }
        }
        el.src = Some(src);
        el.line = self.stroke(style.as_deref(), false);
        el.shadow = self.shadow(style.as_deref());
        el.effects = self.effects(style.as_deref());
        let part = |k: &str| self.gprop(style.as_deref(), k).and_then(|v| percent(&v)).map(util::round2);
        (el.bright, el.contrast, el.opacity) = (part("luminance").unwrap_or(0.0), part("contrast").unwrap_or(0.0), part("image-opacity").unwrap_or(1.0));
        let mirror = self.gprop(style.as_deref(), "mirror").unwrap_or_default();
        (el.flip_h, el.flip_v) = (mirror.contains("horizontal"), mirror.contains("vertical"));
        Some(el)
    }

    fn table(&mut self, t: Node) -> Table {
        let mut table = Table::default();
        let theme = self.theme.clone();
        let template = attr(t, "template-name").unwrap_or("");
        let ours = crate::tablestyles::STYLES.iter().any(|s| s.0 == template);
        table.first_row = attr(t, "use-first-row-styles") == Some("true");
        table.band_rows = attr(t, "use-banding-rows-styles") == Some("true");
        table.style = if ours { template.to_string() } else { "none".into() };
        for c in t.descendants().filter(|c| c.tag_name().name() == "table-column") {
            let w = len(self.st.get("table-column", attr(c, "style-name"), "col:column-width")).unwrap_or(72.0);
            let rep: usize = attr(c, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
            for _ in 0..rep.min(256) {
                table.col_widths.push(util::round2(w));
            }
        }
        let rows: Vec<Node> = t.descendants().filter(|r| r.tag_name().name() == "table-row").collect();
        let ncols = table.col_widths.len().max(rows.iter().map(|r| elements(*r).count()).max().unwrap_or(0));
        // Which origin covers each covered cell: (row, col) → horizontal or vertical.
        let mut covered: HashMap<(usize, usize), (bool, bool)> = HashMap::new();
        for (ri, r) in rows.iter().enumerate() {
            table.row_heights.push(len(self.st.get("table-row", attr(*r, "style-name"), "row:row-height")).map_or(30.0, util::round2));
            let mut row = Vec::new();
            let mut ci = 0;
            for c in elements(*r) {
                let rep: usize = attr(c, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1).min(256);
                for _ in 0..rep {
                    if ci >= ncols.max(1) * 2 {
                        break;
                    }
                    let mut cell = Cell::default();
                    if c.tag_name().name() == "covered-table-cell" {
                        let (h, v) = covered.get(&(ri, ci)).copied().unwrap_or((true, false));
                        cell.h_merge = h;
                        cell.v_merge = v;
                        cell.text.paragraphs.push(Para { runs: vec![self.run(&TextLayers::default(), String::new())], ..Default::default() });
                    } else {
                        cell.grid_span = attr(c, "number-columns-spanned").and_then(|v| v.parse().ok()).unwrap_or(1);
                        cell.row_span = attr(c, "number-rows-spanned").and_then(|v| v.parse().ok()).unwrap_or(1);
                        for dr in 0..cell.row_span as usize {
                            for dc in 0..cell.grid_span as usize {
                                if dr > 0 || dc > 0 {
                                    covered.insert((ri + dr, ci + dc), (dc > 0, dr > 0));
                                }
                            }
                        }
                        let style = attr(c, "style-name").map(String::from);
                        let get_g = |k: &str| self.st.get("table-cell", style.as_deref(), &format!("g:{k}")).or_else(|| if k == "fill-color" { self.st.get("table-cell", style.as_deref(), "c:background-color").filter(|v| v != "transparent") } else { None });
                        let props = collect(&get_g);
                        let fill = self.fill(&props, false).or_else(|| self.st.get("table-cell", style.as_deref(), "c:background-color").filter(|v| v != "transparent").map(|c| Fill::solid(&util::norm_color(&c))));
                        let mut base = TextLayers::default();
                        if let Some(s) = &style {
                            base.0.push(("table-cell".into(), s.clone()));
                        }
                        self.paragraphs(c, &base, false, &mut cell.text.paragraphs);
                        if cell.text.paragraphs.is_empty() {
                            cell.text.paragraphs.push(Para { runs: vec![self.run(&base, String::new())], ..Default::default() });
                        }
                        let pad = |k: &str, d: f64| len(self.st.get("table-cell", style.as_deref(), &format!("g:padding-{k}")).or_else(|| self.st.get("table-cell", style.as_deref(), &format!("c:padding-{k}")))).map_or(d, util::round2);
                        cell.text.insets = [pad("left", 7.2), pad("top", 3.6), pad("right", 7.2), pad("bottom", 3.6)];
                        cell.text.v_align = match self.st.get("table-cell", style.as_deref(), "g:textarea-vertical-align").or_else(|| self.st.get("table-cell", style.as_deref(), "c:vertical-align")).as_deref() {
                            Some("middle") => "middle",
                            Some("bottom") => "bottom",
                            _ => "top",
                        }
                        .into();
                        // Fills that are just our table style's are the style's.
                        let style_color = if ours { super::write::style_fill(&table, &theme, ri, ci, rows.len(), ncols) } else { None };
                        cell.fill = match (fill, style_color) {
                            (Some(Fill::Solid { color, .. }), Some(sc)) if color == sc => None,
                            (Some(Fill::None), _) => None,
                            (f, _) => f,
                        };
                        // Borders written per side.
                        let side = |k: &str| self.st.get("table-cell", style.as_deref(), &format!("c:border-{k}")).or_else(|| self.st.get("table-cell", style.as_deref(), "c:border"));
                        if !ours {
                            let mut b = Borders::default();
                            let mut any = false;
                            for (k, slot) in [("left", &mut b.l), ("top", &mut b.t), ("right", &mut b.r), ("bottom", &mut b.b)] {
                                if let Some(v) = side(k).filter(|v| v != "none") {
                                    any = true;
                                    *slot = parse_border(&v);
                                }
                            }
                            for (k, slot) in [("tl-br", &mut b.down), ("bl-tr", &mut b.up)] {
                                if let Some(v) = self.st.get("table-cell", style.as_deref(), &format!("c:diagonal-{k}")).filter(|v| v != "none") {
                                    any = true;
                                    *slot = parse_border(&v);
                                }
                            }
                            if any {
                                cell.borders = Some(b);
                            }
                        }
                    }
                    row.push(cell);
                    ci += 1;
                }
            }
            table.rows.push(row);
        }
        table
    }
}

const FILL_KEYS: [&str; 7] = ["fill", "fill-color", "opacity", "fill-gradient-name", "fill-image-name", "repeat", "fill-hatch-name"];

/// The fill properties a getter gives.
fn collect(get: &dyn Fn(&str) -> Option<String>) -> HashMap<String, String> {
    FILL_KEYS.iter().filter_map(|k| get(k).map(|v| (k.to_string(), v))).collect()
}

fn parse_border(v: &str) -> Option<Line> {
    let mut width = 0.75;
    let mut color = "#000000".to_string();
    for part in v.split_whitespace() {
        if part.starts_with('#') {
            color = util::norm_color(part);
        } else if let Some(l) = parse_length(part) {
            width = l;
        }
    }
    Some(Line { color, width: util::round2(width), ..Default::default() })
}

fn parse_angle(v: &str) -> f64 {
    let v = v.trim();
    if let Some(d) = v.strip_suffix("deg") {
        return d.parse().unwrap_or(0.0);
    }
    if let Some(r) = v.strip_suffix("rad") {
        return r.parse::<f64>().unwrap_or(0.0).to_degrees();
    }
    v.parse::<f64>().unwrap_or(0.0) / 10.0
}

/// An SVG path with relative commands, arcs and shorthands made absolute (M L C Q Z).
fn absolute_path(d: &str, ox: f64, oy: f64) -> String {
    let cmds = geom::parse_svg_path(d);
    let mut out = String::new();
    let (mut cx, mut cy, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
    let p = |x: f64, y: f64| format!("{} {}", util::fmt(x - ox), util::fmt(y - oy));
    for (c, v) in cmds {
        let rel = c.is_ascii_lowercase();
        match c.to_ascii_uppercase() {
            'M' | 'L' => {
                for (i, pair) in v.chunks(2).filter(|c| c.len() == 2).enumerate() {
                    let (x, y) = if rel { (cx + pair[0], cy + pair[1]) } else { (pair[0], pair[1]) };
                    let cmd = if c.eq_ignore_ascii_case(&'M') && i == 0 { 'M' } else { 'L' };
                    out.push_str(&format!("{cmd}{} ", p(x, y)));
                    if cmd == 'M' {
                        sx = x;
                        sy = y;
                    }
                    cx = x;
                    cy = y;
                }
            }
            'H' => {
                for x in &v {
                    cx = if rel { cx + x } else { *x };
                    out.push_str(&format!("L{} ", p(cx, cy)));
                }
            }
            'V' => {
                for y in &v {
                    cy = if rel { cy + y } else { *y };
                    out.push_str(&format!("L{} ", p(cx, cy)));
                }
            }
            'C' => {
                for s in v.chunks(6).filter(|c| c.len() == 6) {
                    let a: Vec<f64> = (0..6).map(|i| if rel { if i % 2 == 0 { cx + s[i] } else { cy + s[i] } } else { s[i] }).collect();
                    out.push_str(&format!("C{} {} {} ", p(a[0], a[1]), p(a[2], a[3]), p(a[4], a[5])));
                    cx = a[4];
                    cy = a[5];
                }
            }
            'Q' => {
                for s in v.chunks(4).filter(|c| c.len() == 4) {
                    let a: Vec<f64> = (0..4).map(|i| if rel { if i % 2 == 0 { cx + s[i] } else { cy + s[i] } } else { s[i] }).collect();
                    out.push_str(&format!("Q{} {} ", p(a[0], a[1]), p(a[2], a[3])));
                    cx = a[2];
                    cy = a[3];
                }
            }
            'Z' => {
                out.push_str("Z ");
                cx = sx;
                cy = sy;
            }
            // Arcs and smooth curves: straight to their end point.
            'A' => {
                for s in v.chunks(7).filter(|c| c.len() == 7) {
                    let (x, y) = if rel { (cx + s[5], cy + s[6]) } else { (s[5], s[6]) };
                    out.push_str(&format!("L{} ", p(x, y)));
                    cx = x;
                    cy = y;
                }
            }
            'S' | 'T' => {
                let n = if c.eq_ignore_ascii_case(&'S') { 4 } else { 2 };
                for s in v.chunks(n).filter(|c| c.len() == n) {
                    let (x, y) = if rel { (cx + s[n - 2], cy + s[n - 1]) } else { (s[n - 2], s[n - 1]) };
                    out.push_str(&format!("L{} ", p(x, y)));
                    cx = x;
                    cy = y;
                }
            }
            _ => {}
        }
    }
    out.trim().to_string()
}

/// An enhanced path of plain numbers (M L C Q Z N F S) as SVG.
fn enhanced_to_svg(path: &str) -> String {
    let mut out = Vec::new();
    let mut cmd = ' ';
    let mut nums: Vec<String> = Vec::new();
    let flush = |cmd: char, nums: &mut Vec<String>, out: &mut Vec<String>| {
        if matches!(cmd, 'M' | 'L' | 'C' | 'Q') && !nums.is_empty() {
            out.push(format!("{cmd}{}", nums.join(" ")));
        }
        nums.clear();
    };
    for tok in path.split_whitespace() {
        if tok.len() == 1 && tok.chars().all(|c| c.is_ascii_alphabetic()) {
            flush(cmd, &mut nums, &mut out);
            cmd = tok.chars().next().unwrap_or(' ');
            if cmd == 'Z' {
                out.push("Z".into());
            }
        } else if tok.parse::<f64>().is_ok() {
            nums.push(tok.into());
        } else {
            return String::new();
        }
    }
    flush(cmd, &mut nums, &mut out);
    out.join(" ")
}

/// What a series of a chart object says beyond its values (`class`: its type in a mixed chart).
fn series_options(s: Node, styles: &HashMap<String, HashMap<String, String>>, class: &str) -> serde_json::Value {
    let mut o = serde_json::Map::new();
    let of = |n: Node, k: &str| attr(n, "style-name").and_then(|st| styles.get(st)).and_then(|st| st.get(&format!("ch:{k}"))).cloned();
    let num = |n: Node, k: &str| of(n, k).and_then(|v| v.parse::<f64>().ok());
    let mut put = |k: &str, v: serde_json::Value| {
        o.insert(k.into(), v);
    };
    match class {
        "chart:line" => put("type", "line".into()),
        "chart:area" => put("type", "area".into()),
        "chart:bar" => put("type", "column".into()),
        _ => {}
    }
    if attr(s, "attached-axis") == Some("secondary-y") {
        put("secondary", true.into());
    }
    if of(s, "interpolation").is_some_and(|v| v != "none") {
        put("smooth", true.into());
    }
    if let Some(v) = of(s, "symbol-type") {
        put("marker", (v != "none").into());
    }
    if let Some(r) = child(s, "regression-curve") {
        let ty = match of(r, "regression-type").as_deref() {
            Some("exponential") => "exponential",
            Some("logarithmic") => "logarithmic",
            Some("polynomial") => "polynomial",
            Some("power") => "power",
            Some("moving-average") => "movingAverage",
            _ => "linear",
        };
        let mut m = serde_json::json!({ "type": ty });
        for (k, from, only) in [("order", "regression-max-degree", "polynomial"), ("period", "regression-period", "movingAverage"), ("forward", "regression-extrapolate-forward", ""), ("backward", "regression-extrapolate-backward", "")] {
            if let Some(v) = num(r, from).filter(|v| *v > 0.0 && (only.is_empty() || only == ty)) {
                m[k] = v.into();
            }
        }
        for (k, from) in [("showEquation", "display-equation"), ("showR2", "display-r-square")] {
            if child(r, "equation").and_then(|e| attr(e, from)) == Some("true") {
                m[k] = true.into();
            }
        }
        put("trendline", m);
    }
    if let Some(e) = child(s, "error-indicator") {
        let kind = match of(e, "error-category").as_deref() {
            Some("percentage") => Some(("percent", num(e, "error-percentage"))),
            Some("standard-deviation") => Some(("stdDev", num(e, "error-margin"))),
            Some("standard-error") => Some(("stdErr", None)),
            Some("constant") => Some(("fixed", num(e, "error-upper-limit"))),
            _ => None,
        };
        if let Some((ty, v)) = kind {
            let mut m = serde_json::json!({ "type": ty });
            if let Some(v) = v {
                m["value"] = v.into();
            }
            let off = |k: &str| of(e, k).as_deref() == Some("false");
            if off("error-lower-indicator") {
                m["direction"] = "plus".into();
            } else if off("error-upper-indicator") {
                m["direction"] = "minus".into();
            }
            put("errorBars", m);
        }
    }
    o.into()
}

/// A chart from the content.xml of an OpenDocument chart object.
pub fn read_chart(xml: &str) -> Option<Chart> {
    let doc = util::parse_xml(xml).ok()?;
    let ch = doc.descendants().find(|n| n.tag_name().name() == "chart" && n.tag_name().namespace().is_some_and(|ns| ns.contains("chart")) && attr(*n, "class").is_some())?;
    let mut chart = Chart::default();
    let class = attr(ch, "class").unwrap_or("chart:bar");
    // Plot-area properties.
    let styles: HashMap<String, HashMap<String, String>> = doc.descendants().filter(|n| n.tag_name().name() == "style").filter_map(|s| Some((attr(s, "name")?.to_string(), props_of(s)))).collect();
    let plot = descendant(ch, "plot-area");
    let pp = plot.and_then(|p| attr(p, "style-name")).and_then(|s| styles.get(s)).cloned().unwrap_or_default();
    let vertical = pp.get("ch:vertical").is_some_and(|v| v == "true");
    chart.kind = match class.trim_start_matches("chart:") {
        "line" => "line",
        "area" => "area",
        "circle" => "pie",
        "ring" => "doughnut",
        "scatter" | "bubble" => "scatter",
        "radar" => "radar",
        "filled-radar" => "radarFilled",
        _ => {
            if vertical {
                "bar"
            } else {
                "column"
            }
        }
    }
    .into();
    chart.percent = pp.get("ch:percentage").is_some_and(|v| v == "true");
    chart.stacked = chart.percent || pp.get("ch:stacked").is_some_and(|v| v == "true");
    chart.data_labels = pp.get("ch:data-label-number").is_some_and(|v| v != "none");
    chart.title = child(ch, "title").map(util::all_text).unwrap_or_default();
    for axis in plot.into_iter().flat_map(|p| children(p, "axis")) {
        let title = child(axis, "title").map(util::all_text).unwrap_or_default();
        if attr(axis, "dimension") == Some("x") {
            chart.x_title = title;
        } else if attr(axis, "dimension") == Some("y") && attr(axis, "name") != Some("secondary-y") {
            chart.y_title = title;
            chart.no_grid = child(axis, "grid").is_none();
            let limit = |k: &str| attr(axis, "style-name").and_then(|s| styles.get(s)).and_then(|s| s.get(&format!("ch:{k}"))).and_then(|v| v.parse::<f64>().ok());
            (chart.y_min, chart.y_max) = (limit("minimum"), limit("maximum"));
        }
        let key = match (attr(axis, "dimension"), attr(axis, "name")) {
            (Some("x"), _) => "category",
            (_, Some("secondary-y")) => "secondary",
            _ => "value",
        };
        let st = attr(axis, "style-name").and_then(|s| styles.get(s));
        let get = |k: &str| st.and_then(|s| s.get(&format!("ch:{k}")));
        let num = |k: &str| get(k).and_then(|v| v.parse::<f64>().ok());
        let mut m = serde_json::Map::new();
        if get("logarithmic").is_some_and(|v| v == "true") {
            m.insert("log".into(), 10.into());
        }
        if get("reverse-direction").is_some_and(|v| v == "true") {
            m.insert("reverse".into(), true.into());
        }
        if let Some(v) = num("interval-major").filter(|_| key != "category") {
            m.insert("major".into(), v.into());
        }
        if key == "secondary" {
            for (k, from) in [("min", "minimum"), ("max", "maximum")] {
                if let Some(v) = num(from) {
                    m.insert(k.into(), v.into());
                }
            }
            if let Some(t) = child(axis, "title").map(util::all_text).filter(|t| !t.is_empty()) {
                m.insert("title".into(), t.into());
            }
        }
        if !m.is_empty() {
            let axes = chart.more.entry("axes").or_insert_with(|| serde_json::json!({}));
            axes[key] = m.into();
        }
    }
    chart.legend = match child(ch, "legend").map(|l| attr(l, "legend-position").unwrap_or("end")) {
        Some("end") => "right",
        Some("start") => "left",
        Some("top") => "top",
        Some(_) => "bottom",
        None => "none",
    }
    .into();
    // The local table: rows of cells.
    let table = descendant(ch, "table")?;
    let mut rows: Vec<Vec<(String, Option<f64>)>> = Vec::new();
    for r in table.descendants().filter(|n| n.tag_name().name() == "table-row") {
        let mut row = Vec::new();
        for c in elements(r) {
            let rep: usize = attr(c, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1).min(64);
            let v = attr(c, "value").and_then(|v| v.parse().ok());
            let t = util::all_text(c);
            for _ in 0..rep {
                row.push((t.clone(), v));
            }
        }
        rows.push(row);
    }
    if rows.is_empty() {
        return Some(chart);
    }
    let col_of = |addr: &str| -> Option<usize> {
        // "local-table.$B$2:.$B$5" → 1
        let part = addr.split('.').nth(1)?.trim_start_matches('$');
        let letters: String = part.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
        let mut n = 0usize;
        for ch in letters.chars() {
            n = n * 26 + (ch.to_ascii_uppercase() as usize - 'A' as usize + 1);
        }
        n.checked_sub(1)
    };
    let header = &rows[0];
    let data = &rows[1..];
    chart.categories = data.iter().map(|r| r.first().map(|c| c.0.clone()).unwrap_or_default()).collect();
    let mut options: Vec<serde_json::Value> = Vec::new();
    let classes: Vec<&str> = plot.into_iter().flat_map(|p| children(p, "series")).map(|s| attr(s, "class").unwrap_or(class)).collect();
    let mixed = classes.iter().any(|c| *c != classes[0]) && classes.iter().all(|c| matches!(*c, "chart:bar" | "chart:line" | "chart:area"));
    if mixed {
        chart.kind = "combo".into();
    }
    for s in plot.into_iter().flat_map(|p| children(p, "series")) {
        let Some(col) = attr(s, "values-cell-range-address").and_then(col_of) else { continue };
        let mut series = Series { name: header.get(col).map(|c| c.0.clone()).unwrap_or_default(), values: data.iter().map(|r| r.get(col).and_then(|c| c.1).unwrap_or(0.0)).collect(), ..Default::default() };
        if let Some(st) = attr(s, "style-name").and_then(|n| styles.get(n)) {
            if !matches!(chart.kind.as_str(), "pie" | "doughnut") {
                series.color = st.get("g:fill-color").map(|c| util::norm_color(c));
            }
        }
        if chart.kind == "scatter" {
            if let Some(xc) = child(s, "domain").and_then(|d| attr(d, "cell-range-address")).and_then(col_of) {
                series.x_values = data.iter().map(|r| r.get(xc).and_then(|c| c.1).unwrap_or(0.0)).collect();
            }
        }
        chart.series.push(series);
        options.push(series_options(s, &styles, if mixed { attr(s, "class").unwrap_or(class) } else { "" }));
    }
    let marks = |o: &serde_json::Value| o.get("marker").and_then(serde_json::Value::as_bool);
    let usual = chart.kind == "scatter" || (chart.kind == "line" && options.iter().filter(|o| marks(o) == Some(true)).count() * 2 > options.len());
    if usual && chart.kind == "line" {
        chart.more.insert("markers".into(), true.into());
    }
    for o in &mut options {
        if marks(o) == Some(usual) {
            o.as_object_mut().and_then(|o| o.remove("marker"));
        }
    }
    if options.iter().any(|o| o.as_object().is_some_and(|o| !o.is_empty())) {
        chart.more.insert("seriesOptions".into(), options.into());
    }
    if chart.kind == "scatter" {
        chart.categories.clear();
    }
    Some(chart)
}

fn transition(ctx: &Ctx, page: Node, dp: Option<&str>) -> Option<Transition> {
    let get = |k: &str| ctx.st.get("drawing-page", dp, &format!("d:{k}"));
    let filter = super::smil::page_filter(page);
    let ty = filter.and_then(|f| attr(f, "type").map(String::from)).or_else(|| get("type"));
    let sub = filter.and_then(|f| attr(f, "subtype").map(String::from)).or_else(|| get("subtype")).unwrap_or_default();
    let reverse = filter.and_then(|f| attr(f, "direction").map(String::from)).or_else(|| get("direction")).is_some_and(|d| d == "reverse");
    let advance = get("transition-type");
    let after = get("duration").and_then(|d| parse_duration(&d));
    if ty.is_none() && after.is_none() {
        return None;
    }
    let mut t = Transition { kind: "none".into(), duration: 0.75, advance_on_click: advance.as_deref() != Some("automatic"), advance_after: if advance.as_deref() == Some("manual") { None } else { after }, ..Default::default() };
    t.duration = match get("transition-speed").as_deref() {
        Some("fast") => 0.5,
        Some("slow") => 1.0,
        _ => 0.75,
    };
    if let Some(d) = filter.and_then(|f| attr(f, "dur")).and_then(parse_duration) {
        t.duration = util::round2(d);
    }
    let (kind, dir, option) = match ty.as_deref().unwrap_or("") {
        "" => ("none", String::new(), String::new()),
        ty => super::smil::from_smil(ty, &sub, reverse),
    };
    t.kind = kind.into();
    (t.dir, t.option) = (dir, option);
    Some(t)
}

/// The sound that comes with a page.
fn page_sound(ctx: &mut Ctx, page: Node) -> Option<Sound> {
    let start = children(page, "par").next().and_then(|r| children(r, "par").find(|p| attr(*p, "begin").is_some_and(|b| b.ends_with(".begin"))))?;
    if let Some(a) = children(start, "audio").next() {
        let path = attr(a, "href")?.trim_start_matches("./");
        let bytes = ctx.zip.bytes(path)?;
        let mime = if bytes.starts_with(b"RIFF") { "audio/wav" } else if bytes.starts_with(b"OggS") { "audio/ogg" } else { "audio/mpeg" };
        let name = a.attributes().find(|a| a.name() == "name").map(|a| a.value()).unwrap_or_else(|| path.rsplit('/').next().unwrap_or(""));
        return Some(Sound { name: name.into(), src: format!("data:{mime};base64,{}", util::b64_encode(&bytes)), looping: attr(a, "repeatCount") == Some("indefinite"), stop: false });
    }
    children(start, "command").any(|c| attr(c, "command") == Some("stop-audio")).then(|| Sound { stop: true, ..Default::default() })
}

fn parse_duration(d: &str) -> Option<f64> {
    let d = d.trim();
    if let Some(rest) = d.strip_prefix("PT") {
        // PT1H2M3.5S
        let mut total = 0.0;
        let mut num = String::new();
        for c in rest.chars() {
            match c {
                'H' => {
                    total += num.parse::<f64>().ok()? * 3600.0;
                    num.clear();
                }
                'M' => {
                    total += num.parse::<f64>().ok()? * 60.0;
                    num.clear();
                }
                'S' => {
                    total += num.parse::<f64>().ok()?;
                    num.clear();
                }
                _ => num.push(c),
            }
        }
        return Some(total);
    }
    d.trim_end_matches('s').parse().ok()
}

fn layout_of(st: &Styles, name: Option<&str>, els: &[El]) -> String {
    if let Some(n) = name {
        if LAYOUTS.contains(&n) {
            return n.to_string();
        }
    }
    let classes: Vec<String> = match name.and_then(|n| st.layouts.get(n)) {
        Some(phs) => phs.iter().map(|p| p.0.clone()).collect(),
        None => els.iter().filter_map(|e| e.placeholder.clone()).map(|p| if p == "body" { "outline".into() } else { p }).collect(),
    };
    let count = |c: &str| classes.iter().filter(|x| x.as_str() == c).count();
    let (title, sub, outline, graphic) = (count("title"), count("subtitle"), count("outline") + count("text") + count("object"), count("graphic"));
    match (title, sub, outline, graphic) {
        (_, s, _, _) if s > 0 => "title",
        (0, 0, 0, 0) => "blank",
        (_, _, 0, g) if g > 0 => "pictureCaption",
        (1, 0, 0, _) => "titleOnly",
        (_, _, 1, _) => "titleContent",
        (_, _, 2, _) => "twoContent",
        (_, _, n, _) if n >= 3 => "comparison",
        _ => "titleContent",
    }
    .to_string()
}

/// Reads the document properties; true when the file carried our theme.
fn read_meta(xml: &str, pres: &mut Pres, extras: &mut serde_json::Value) -> bool {
    let mut themed = false;
    let Ok(doc) = util::parse_xml(xml) else { return false };
    for n in doc.descendants().filter(|n| n.is_element()) {
        let v = util::all_text(n).trim().to_string();
        match n.tag_name().name() {
            "title" => pres.meta.title = v,
            "subject" => pres.meta.subject = v,
            "initial-creator" => pres.meta.author = v,
            "creator" if pres.meta.author.is_empty() => pres.meta.author = v,
            "keyword" => pres.meta.keywords = v,
            "creation-date" => pres.meta.created = v,
            "date" => pres.meta.modified = v,
            "description" => pres.meta.comments = v,
            "user-defined" => match attr(n, "name") {
                Some("MyOmniDocs.theme") => {
                    if let Ok(t) = serde_json::from_str::<Theme>(&v) {
                        pres.theme = t;
                        themed = true;
                    }
                }
                Some("MyOmniDocs.extras") => {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&v) {
                        *extras = v;
                    }
                }
                Some("MyOmniDocs.sections") => {
                    if let Ok(s) = serde_json::from_str::<Vec<Section>>(&v) {
                        pres.sections = s;
                    }
                }
                Some("Category") => pres.meta.category = v,
                Some("Status") => pres.meta.status = v,
                Some("Company") => pres.meta.company = v,
                Some("Manager") => pres.meta.manager = v,
                Some(name) if !name.starts_with("MyOmniDocs.") => {
                    let kind = match attr(n, "value-type") {
                        Some("float") => "number",
                        Some("date") => "date",
                        Some("boolean") => "yes",
                        _ => "",
                    };
                    pres.meta.custom.push(Property { name: name.into(), kind: kind.into(), value: v });
                }
                _ => {}
            },
            _ => {}
        }
    }
    themed
}

fn read_document(zip: &mut ZipIn, content: &str, styles: Option<&str>, meta: Option<&str>) -> Result<Pres> {
    let content_doc = util::parse_xml(content)?;
    let styles_doc = match styles {
        Some(s) => Some(util::parse_xml(s)?),
        None => None,
    };
    let mut st = Styles::default();
    if let Some(d) = &styles_doc {
        read_styles(&mut st, d.root_element());
    }
    read_styles(&mut st, content_doc.root_element());
    for l in st.lists.values_mut().flat_map(|l| l.values_mut()) {
        if let Some(b) = l.bullet.as_mut().filter(|b| b.kind == "picture") {
            let path = b.src.trim_start_matches("./").to_string();
            match zip.bytes(&path) {
                Some(bytes) => b.src = util::picture_url(&bytes, &path),
                None => *b = Bullet::default(),
            }
        }
    }
    let mut pres = Pres::default();
    let mut themed = false;
    let mut extras = serde_json::Value::Null;
    if let Some(m) = meta {
        themed = read_meta(m, &mut pres, &mut extras);
    }
    // Inline metadata of a flat document.
    if meta.is_none() {
        if let Some(m) = content_doc.descendants().find(|n| n.tag_name().name() == "meta" && n.parent().is_some_and(|p| p.is_root() || p.tag_name().name() == "document")) {
            let _ = m;
            themed = read_meta(content, &mut pres, &mut extras);
        }
    }
    if !themed {
        // Theme fonts from the default text.
        if let Some(d) = st.defaults.get("graphic") {
            if let Some(f) = d.props.get("t:font-family").or_else(|| d.props.get("t:font-name")) {
                let f = st.font(f);
                pres.theme.fonts.minor_latin = f.clone();
                pres.theme.fonts.major_latin = f;
            }
        }
        pres.theme.id = "imported".into();
        pres.theme.name = "Imported".into();
    }
    // Page size.
    let page_layout = st.styles.keys().find(|(f, _)| f == "page-layout").cloned();
    let _ = page_layout;
    let pl = [&styles_doc, &None].into_iter().flatten().chain(std::iter::once(&content_doc)).find_map(|d| d.descendants().find(|n| n.tag_name().name() == "page-layout-properties"));
    if let Some(p) = pl {
        if let (Some(w), Some(h)) = (attr(p, "page-width").and_then(parse_length), attr(p, "page-height").and_then(parse_length)) {
            pres.width = util::round2(w);
            pres.height = util::round2(h);
        }
    }
    let mut ctx = Ctx { zip, st, theme: pres.theme.clone(), extras };
    // The master's background is the theme's.
    let master_dp = ctx.st.master_bg.values().next().cloned();
    if !themed {
        if let Some(dp) = &master_dp {
            let st_name = dp.clone();
            let props = collect(&|k: &str| ctx.st.get("drawing-page", Some(&st_name), &format!("d:{k}")));
            if let Some(f) = ctx.fill(&props, false) {
                pres.theme.background = f;
            }
        }
    }
    let body = content_doc.descendants().find(|n| n.tag_name().name() == "presentation" && n.parent().is_some_and(|p| p.tag_name().name() == "body")).ok_or("no presentation body")?;
    let mut page_names: Vec<String> = Vec::new();
    for page in children(body, "page") {
        let mut slide = Slide::default();
        let dp = attr(page, "style-name");
        slide.name = attr(page, "name").filter(|n| !n.starts_with("page")).unwrap_or("").to_string();
        let props = collect(&|k: &str| ctx.st.own("drawing-page", dp, &format!("d:{k}")));
        slide.hidden = matches!(ctx.st.own("drawing-page", dp, "d:visibility").as_deref(), Some("hidden"));
        if props.contains_key("fill") {
            slide.background = ctx.fill(&props, false);
        }
        slide.transition = transition(&ctx, page, dp);
        if let Some(snd) = page_sound(&mut ctx, page) {
            slide.transition.get_or_insert_with(|| Transition { kind: "none".into(), advance_on_click: true, ..Default::default() }).sound = Some(snd);
        }
        slide.hide_master = matches!(ctx.st.own("drawing-page", dp, "d:background-objects-visible").as_deref(), Some("false"));
        let index = pres.slides.len();
        if ctx.extras.get("morph").and_then(|m| m.as_array()).is_some_and(|m| m.iter().any(|v| v.as_u64() == Some(index as u64))) {
            if let Some(t) = &mut slide.transition {
                t.kind = "morph".into();
            }
        }
        for n in elements(page) {
            if n.tag_name().name() == "annotation" {
                let f = frame_of(n);
                let reply = attr(n, "reply") == Some("true");
                let list = match slide.comments.last_mut() {
                    Some(c) if reply => &mut c.replies,
                    _ => &mut slide.comments,
                };
                list.push(Comment {
                    id: format!("c{}{}", if reply { "r" } else { "" }, list.len() + 1),
                    resolved: attr(n, "resolved") == Some("true"),
                    author: child(n, "creator").map(util::all_text).unwrap_or_default(),
                    initials: String::new(),
                    text: children(n, "p").map(util::all_text).collect::<Vec<_>>().join("\n"),
                    date: child(n, "date").map(util::all_text).unwrap_or_default(),
                    x: util::round2(f.x),
                    y: util::round2(f.y),
                    ..Default::default()
                });
                continue;
            }
            if n.tag_name().name() == "notes" {
                if let Some(f) = n.descendants().find(|f| f.tag_name().name() == "frame" && attr(*f, "class") == Some("notes")) {
                    let mut paras = Vec::new();
                    if let Some(tb) = child(f, "text-box") {
                        ctx.paragraphs(tb, &TextLayers::default(), false, &mut paras);
                    }
                    slide.notes = paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n").trim_end().to_string();
                }
                continue;
            }
            ctx.element(n, &mut slide.elements);
        }
        // Effects go to their shapes while these still have the file's ids.
        let mut owner = HashMap::new();
        for n in page.descendants().filter(|n| matches!(n.tag_name().name(), "frame" | "custom-shape" | "rect" | "ellipse")) {
            let Some(id) = n.attributes().find(|a| a.name() == "id" && a.namespace().is_some_and(|ns| ns.contains("drawing"))).map(|a| a.value()).or_else(|| attr(n, "id")) else { continue };
            for (i, p) in n.descendants().filter(|n| matches!(n.tag_name().name(), "p" | "h")).enumerate() {
                for a in p.attributes().filter(|a| a.name() == "id") {
                    owner.insert(a.value().to_string(), (id.to_string(), i as u32));
                }
            }
        }
        let mut lines: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
        for e in &slide.elements {
            e.walk(&mut |e| {
                if let Some(t) = &e.text {
                    lines.insert(e.id.trim_start_matches('#').to_string(), crate::builds::lines(t));
                }
            });
        }
        for (id, mut a) in super::anim::read(page, (pres.width, pres.height), &owner, &|id| lines.get(id).cloned().unwrap_or_default()) {
            if !a.on_click.is_empty() {
                a.on_click = format!("#{}", a.on_click);
            }
            let mut a = Some(a);
            for e in &mut slide.elements {
                e.walk_mut(&mut |e| {
                    if e.id.strip_prefix('#') == Some(id.as_str()) {
                        e.anim.extend(a.take());
                    }
                });
            }
        }
        settle_ids(&mut slide.elements, &format!("s{}", pres.slides.len() + 1));
        slide.layout = layout_of(&ctx.st, attr(page, "presentation-page-layout-name"), &slide.elements);
        page_names.push(attr(page, "name").unwrap_or("").to_string());
        pres.slides.push(slide);
    }
    // The master page's own drawing.
    if let Some(mp) = styles_doc.as_ref().unwrap_or(&content_doc).descendants().find(|n| n.tag_name().name() == "master-page") {
        let mut els = Vec::new();
        for n in elements(mp) {
            if !matches!(n.tag_name().name(), "notes") && attr(n, "class").is_none() {
                ctx.element(n, &mut els);
            }
        }
        settle_ids(&mut els, "m");
        if !els.is_empty() {
            pres.master = Some(Master { elements: els, ..Default::default() });
        }
    }
    // How the show runs; the guides.
    if let Some(set) = children(body, "settings").next() {
        let from = attr(set, "start-page").and_then(|p| page_names.iter().position(|n| n == p)).map_or(0, |i| i as u32 + 1);
        let show = ShowSettings {
            looping: attr(set, "endless") == Some("true"),
            use_timings: attr(set, "force-manual") != Some("true"),
            kind: if attr(set, "full-screen") == Some("false") { "window".into() } else { String::new() },
            no_animation: attr(set, "animations") == Some("disabled"),
            custom: attr(set, "show").unwrap_or("").into(),
            from,
            to: if from > 0 { page_names.len() as u32 } else { 0 },
            ..Default::default()
        };
        if show != ShowSettings::default() {
            pres.show = Some(show);
        }
    }
    if let Some(g) = ctx.extras.get("guides").and_then(|g| serde_json::from_value::<Vec<Guide>>(g.clone()).ok()) {
        pres.guides = g;
    }
    pres.theme = if themed { pres.theme } else { Theme { ..pres.theme } };
    pres.assign_ids();
    // Links to pages: by their names to the slides' ids.
    if let Some(set) = children(body, "settings").next() {
        for s in children(set, "show") {
            let slides = attr(s, "pages").unwrap_or("").split(',').filter_map(|p| page_names.iter().position(|n| n == p.trim())).map(|i| pres.slides[i].id.clone()).collect();
            pres.custom_shows.push(CustomShow { name: attr(s, "name").unwrap_or("").into(), slides });
        }
    }
    let ids: HashMap<String, String> = page_names.iter().cloned().zip(pres.slides.iter().map(|s| s.id.clone())).collect();
    let mut fix = |e: &mut El| {
        for v in [&mut e.link, &mut e.zoom] {
            if let Some(name) = v.as_deref().and_then(|l| l.strip_prefix("#page=")) {
                *v = ids.get(name).map(|id| format!("#slide={id}"));
            }
        }
        if let Some(z) = e.zoom.take() {
            e.zoom = z.strip_prefix("#slide=").map(String::from);
        }
        if e.kind == "zoom" && e.zoom.is_none() {
            e.kind = "shape".into();
        }
    };
    for s in &mut pres.slides {
        for e in &mut s.elements {
            e.walk_mut(&mut fix);
        }
    }
    if let Some(m) = &mut pres.master {
        for e in &mut m.elements {
            e.walk_mut(&mut fix);
        }
    }
    Ok(pres)
}

/// After a page: the glued connectors and their shapes get ids of the page's own (`prefix`); the file's go.
fn settle_ids(els: &mut [El], prefix: &str) {
    let mut wanted = std::collections::HashSet::new();
    let mut there = std::collections::HashSet::new();
    for e in els.iter() {
        e.walk(&mut |e| {
            there.insert(e.id.clone());
            wanted.extend(e.anim.iter().filter(|a| !a.on_click.is_empty()).map(|a| a.on_click.clone()));
            wanted.extend(e.conn.iter().flat_map(|c| [&c.start, &c.end]).flatten().map(|g| g.id.clone()));
        });
    }
    let own = |id: &str| format!("{prefix}{}", id.trim_start_matches('#'));
    for e in els.iter_mut() {
        e.walk_mut(&mut |e| {
            e.id = if wanted.contains(&e.id) { own(&e.id) } else { String::new() };
            for a in e.anim.iter_mut().filter(|a| !a.on_click.is_empty()) {
                a.on_click = if there.contains(&a.on_click) { own(&a.on_click) } else { String::new() };
            }
            let Some(c) = &mut e.conn else { return };
            for g in [&mut c.start, &mut c.end] {
                *g = g.take().filter(|g| there.contains(&g.id)).map(|g| Glue { id: own(&g.id), site: g.site });
            }
            if c.start.is_none() && c.end.is_none() {
                e.conn = None;
            }
        });
    }
}

/// Reads the shapes of an OpenDocument spreadsheet's sheets.
pub struct DrawingReader {
    zip: ZipIn,
    st: Option<Styles>,
}

impl DrawingReader {
    pub fn new(bytes: &[u8], content: Node, styles: Option<Node>) -> Result<DrawingReader> {
        let mut st = Styles::default();
        if let Some(s) = styles {
            read_styles(&mut st, s);
        }
        read_styles(&mut st, content);
        Ok(DrawingReader { zip: ZipIn::open(bytes)?, st: Some(st) })
    }
    /// The elements of one drawing node (draw:frame, draw:custom-shape, draw:g …).
    pub fn read(&mut self, node: Node) -> Vec<El> {
        let mut ctx = Ctx { zip: &mut self.zip, st: self.st.take().unwrap_or_default(), theme: crate::themes::default_theme(), extras: serde_json::Value::Null };
        let mut out = Vec::new();
        ctx.element(node, &mut out);
        self.st = Some(ctx.st);
        out
    }
    /// After a sheet: ids (see `settle_ids`).
    pub fn settle(els: &mut [El], prefix: &str) {
        settle_ids(els, prefix);
    }
    /// A file of the package as a data URL.
    pub fn data_url(&mut self, path: &str) -> Option<String> {
        let bytes = self.zip.bytes(path)?;
        Some(util::picture_url(&bytes, path))
    }
}

pub fn read(bytes: &[u8]) -> Result<Pres> {
    let mut zip = ZipIn::open(bytes)?;
    let content = zip.text("content.xml").ok_or("content.xml is missing")?;
    let styles = zip.text("styles.xml");
    let meta = zip.text("meta.xml");
    let mut pres = read_document(&mut zip, &content, styles.as_deref(), meta.as_deref())?;
    // Fonts kept in the package: the font faces that name a file of it.
    for xml in [Some(content.as_str()), styles.as_deref()].into_iter().flatten() {
        let Ok(doc) = util::parse_xml(xml) else { continue };
        for face in doc.descendants().filter(|n| n.tag_name().name() == "font-face" && n.parent().is_some_and(|p| p.tag_name().name() == "font-face-decls")) {
            let family = attr(face, "font-family").or_else(|| attr(face, "name")).unwrap_or("").trim_matches(['\'', '"']).to_string();
            for uri in face.descendants().filter(|n| n.tag_name().name() == "font-face-uri") {
                let Some(href) = attr(uri, "href").filter(|h| !h.contains("://")) else { continue };
                let Some(data) = zip.bytes(href.trim_start_matches("./")) else { continue };
                if let Some(mut font) = crate::fonts::unwrap(&data).filter(|f| !f.packed) {
                    if !family.is_empty() {
                        font.name = family.clone();
                    }
                    if !pres.fonts.iter().any(|f| f.name == font.name && f.bold == font.bold && f.italic == font.italic) {
                        pres.fonts.push(font);
                    }
                }
            }
        }
    }
    if !pres.fonts.is_empty() {
        pres.embed_fonts = "used".into();
    }
    Ok(pres)
}

/// A flat (single XML) presentation.
pub fn read_flat(text: &str) -> Result<Pres> {
    read(&super::flat::unpack(text)?)
}
