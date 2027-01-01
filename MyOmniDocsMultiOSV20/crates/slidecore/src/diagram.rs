//! Diagram graphics: an outline of nodes (text and level) laid out as shapes.
//!
//! `layout` turns a `Diagram` into the shapes it shows inside a box (slide coordinates). The page keeps
//! those shapes in the diagram element's `children` (so every view draws them) and asks for them again
//! after each change. Layouts come in eight kinds: list, process, cycle, hierarchy, relationship, matrix,
//! pyramid and picture (`LAYOUTS`, over 100). Many are drawn by another layout's algorithm with another node
//! shape, turned or mirrored (`VARIANTS`); the newer algorithms are in `diagram_more.rs`.

use crate::model::*;
use crate::util;
use std::f64::consts::PI;

#[path = "diagram_more.rs"]
mod more;

/// (id, category) of every layout, in gallery order.
pub const LAYOUTS: &[(&str, &str)] = &[
    ("basicBlockList", "list"),
    ("roundedBlockList", "list"),
    ("circleBlockList", "list"),
    ("hexagonBlockList", "list"),
    ("snipBlockList", "list"),
    ("plaqueBlockList", "list"),
    ("verticalBulletList", "list"),
    ("verticalBoxList", "list"),
    ("stripeList", "list"),
    ("tabList", "list"),
    ("verticalArrowList", "list"),
    ("horizontalBulletList", "list"),
    ("groupedList", "list"),
    ("trapezoidList", "list"),
    ("linedList", "list"),
    ("tableList", "list"),
    ("squareAccentList", "list"),
    ("verticalChevronList", "list"),
    ("bracketList", "list"),
    ("descendingBlockList", "list"),
    ("radialList", "list"),
    ("basicProcess", "process"),
    ("accentProcess", "process"),
    ("circleProcess", "process"),
    ("hexagonProcess", "process"),
    ("tabProcess", "process"),
    ("reverseProcess", "process"),
    ("verticalProcess", "process"),
    ("verticalCircleProcess", "process"),
    ("chevronProcess", "process"),
    ("closedChevronProcess", "process"),
    ("verticalChevronProcess", "process"),
    ("stepUpProcess", "process"),
    ("stepDownProcess", "process"),
    ("bendingProcess", "process"),
    ("verticalBendingProcess", "process"),
    ("alternatingFlow", "process"),
    ("staggeredProcess", "process"),
    ("continuousArrowProcess", "process"),
    ("verticalArrowProcess", "process"),
    ("circleArrowProcess", "process"),
    ("upwardArrow", "process"),
    ("basicTimeline", "process"),
    ("verticalTimeline", "process"),
    ("basicCycle", "cycle"),
    ("blockCycle", "cycle"),
    ("hexagonCycle", "cycle"),
    ("textCycle", "cycle"),
    ("nondirectionalCycle", "cycle"),
    ("multidirectionalCycle", "cycle"),
    ("continuousCycle", "cycle"),
    ("segmentedCycle", "cycle"),
    ("blockArcCycle", "cycle"),
    ("radialCycle", "cycle"),
    ("radialCluster", "cycle"),
    ("divergingRadial", "cycle"),
    ("gear", "cycle"),
    ("orgChart", "hierarchy"),
    ("boxOrgChart", "hierarchy"),
    ("circleOrgChart", "hierarchy"),
    ("tabOrgChart", "hierarchy"),
    ("bottomUpOrgChart", "hierarchy"),
    ("horizontalHierarchy", "hierarchy"),
    ("horizontalBoxHierarchy", "hierarchy"),
    ("hierarchyList", "hierarchy"),
    ("tableHierarchy", "hierarchy"),
    ("architectureLayout", "hierarchy"),
    ("horizontalTableHierarchy", "hierarchy"),
    ("basicVenn", "relationship"),
    ("linearVenn", "relationship"),
    ("stackedVenn", "relationship"),
    ("radialVenn", "relationship"),
    ("basicTarget", "relationship"),
    ("nestedTarget", "relationship"),
    ("convergingRadial", "relationship"),
    ("equation", "relationship"),
    ("verticalEquation", "relationship"),
    ("funnel", "relationship"),
    ("opposingArrows", "relationship"),
    ("divergingArrows", "relationship"),
    ("convergingArrows", "relationship"),
    ("hexagonCluster", "relationship"),
    ("basicMatrix", "matrix"),
    ("titledMatrix", "matrix"),
    ("gridMatrix", "matrix"),
    ("circleMatrix", "matrix"),
    ("snipMatrix", "matrix"),
    ("cycleMatrix", "matrix"),
    ("basicPyramid", "pyramid"),
    ("invertedPyramid", "pyramid"),
    ("pyramidList", "pyramid"),
    ("invertedPyramidList", "pyramid"),
    ("segmentedPyramid", "pyramid"),
    ("steppedPyramid", "pyramid"),
    ("accentedPicture", "picture"),
    ("captionedPictures", "picture"),
    ("pictureGrid", "picture"),
    ("framedPictures", "picture"),
    ("circlePictureList", "picture"),
    ("titlePictureLineup", "picture"),
    ("pictureStrips", "picture"),
    ("snapshotPictureList", "picture"),
    ("circularPictureCallout", "picture"),
    ("bendingPictureCaption", "picture"),
    ("pictureAccentList", "picture"),
    ("hexagonPictures", "picture"),
];

/// Turned a quarter (rows become columns), mirrored left to right, mirrored top to bottom.
const TURN: u8 = 1;
const MIRROR: u8 = 2;
const UPSIDE: u8 = 4;

/// Layouts drawn by another layout's algorithm: (id, base, node shape or "", flags).
const VARIANTS: &[(&str, &str, &str, u8)] = &[
    ("roundedBlockList", "basicBlockList", "roundRect", 0),
    ("circleBlockList", "basicBlockList", "ellipse", 0),
    ("hexagonBlockList", "basicBlockList", "hexagon", 0),
    ("snipBlockList", "basicBlockList", "snip2DiagRect", 0),
    ("plaqueBlockList", "basicBlockList", "plaque", 0),
    ("verticalBoxList", "verticalBulletList", "rect", 0),
    ("stripeList", "verticalBulletList", "round2SameRect", 0),
    ("tabList", "verticalBulletList", "snip1Rect", 0),
    ("verticalArrowList", "verticalBulletList", "homePlate", 0),
    ("groupedList", "horizontalBulletList", "roundRect", 0),
    ("trapezoidList", "horizontalBulletList", "trapezoid", 0),
    ("descendingBlockList", "stepUpProcess", "", MIRROR),
    ("accentProcess", "basicProcess", "rect", 0),
    ("circleProcess", "basicProcess", "ellipse", 0),
    ("hexagonProcess", "basicProcess", "hexagon", 0),
    ("tabProcess", "basicProcess", "snip1Rect", 0),
    ("reverseProcess", "basicProcess", "", MIRROR),
    ("verticalCircleProcess", "verticalProcess", "ellipse", 0),
    ("closedChevronProcess", "chevronProcess", "", 0),
    ("verticalChevronProcess", "chevronProcess", "", TURN),
    ("verticalBendingProcess", "bendingProcess", "", TURN),
    ("staggeredProcess", "alternatingFlow", "", TURN),
    ("verticalArrowProcess", "continuousArrowProcess", "", TURN),
    ("verticalTimeline", "basicTimeline", "", TURN),
    ("blockCycle", "basicCycle", "roundRect", 0),
    ("hexagonCycle", "basicCycle", "hexagon", 0),
    ("nondirectionalCycle", "basicCycle", "", 0),
    ("multidirectionalCycle", "basicCycle", "", 0),
    ("radialCluster", "radialCycle", "roundRect", 0),
    ("boxOrgChart", "orgChart", "rect", 0),
    ("circleOrgChart", "orgChart", "ellipse", 0),
    ("tabOrgChart", "orgChart", "round2SameRect", 0),
    ("bottomUpOrgChart", "orgChart", "", UPSIDE),
    ("horizontalBoxHierarchy", "horizontalHierarchy", "rect", 0),
    ("architectureLayout", "tableHierarchy", "", UPSIDE),
    ("horizontalTableHierarchy", "tableHierarchy", "", TURN),
    ("verticalEquation", "equation", "", TURN),
    ("circleMatrix", "basicMatrix", "ellipse", 0),
    ("snipMatrix", "basicMatrix", "snip2DiagRect", 0),
    ("invertedPyramidList", "pyramidList", "", 0),
];

/// Colour sets and looks the gallery offers.
pub const COLORS: [&str; 9] = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "colorful", "dark", "light"];
pub const STYLES: [&str; 5] = ["flat", "subtle", "intense", "outline", "gradient"];

pub fn category(layout: &str) -> &'static str {
    LAYOUTS.iter().find(|l| l.0 == layout).map_or("list", |l| l.1)
}

/// The algorithm a layout is drawn with, its node shape (if not the algorithm's own) and its flags.
fn variant(layout: &str) -> (&str, Option<&'static str>, u8) {
    match VARIANTS.iter().find(|v| v.0 == layout) {
        Some(v) => (v.1, (!v.2.is_empty()).then_some(v.2), v.3),
        None => (layout, None, 0),
    }
}

/// A node with its children (the outline's levels made a tree).
#[derive(Clone, Debug, Default)]
pub struct Node {
    pub text: String,
    pub children: Vec<Node>,
    /// The picture of the node (picture layouts) and its place in the outline.
    pub pic: Option<String>,
    pub index: usize,
}

/// The outline as a tree: a node's children are the deeper lines that follow it.
pub fn tree(nodes: &[DiagramNode]) -> Vec<Node> {
    fn build(nodes: &[DiagramNode], i: &mut usize, level: u32) -> Vec<Node> {
        let mut out: Vec<Node> = Vec::new();
        while *i < nodes.len() {
            let n = &nodes[*i];
            if n.level < level {
                break;
            }
            if n.level > level && !out.is_empty() {
                let kids = build(nodes, i, level + 1);
                out.last_mut().unwrap().children.extend(kids);
                continue;
            }
            out.push(Node { text: n.text.clone(), children: Vec::new(), pic: n.pic.clone(), index: *i });
            *i += 1;
        }
        out
    }
    let mut i = 0;
    let mut top = Vec::new();
    while i < nodes.len() {
        let before = i;
        let level = nodes[i].level;
        top.extend(build(nodes, &mut i, level));
        if i == before {
            i += 1;
        }
    }
    top
}

/// A starting outline for a new diagram of a layout (in the language asked).
pub fn sample(layout: &str, lang: &str) -> Diagram {
    let ko = lang == "ko";
    let words: Vec<&str> = if ko { vec!["첫째", "둘째", "셋째", "넷째", "다섯째"] } else { vec!["First", "Second", "Third", "Fourth", "Fifth"] };
    let sub = if ko { "세부 내용" } else { "Detail" };
    let mut nodes = Vec::new();
    let n = match category(layout) {
        "matrix" => 4,
        "pyramid" | "relationship" => 3,
        "hierarchy" => 0,
        "picture" => 4,
        _ => 3,
    };
    let n = match layout {
        "gear" | "opposingArrows" | "divergingArrows" | "convergingArrows" => 2.max(n.min(3)) - usize::from(layout != "gear"),
        "segmentedPyramid" => 4,
        "hexagonCluster" | "bendingProcess" | "verticalBendingProcess" | "segmentedCycle" | "blockArcCycle" => 5,
        "funnel" | "radialVenn" | "convergingRadial" | "divergingRadial" | "radialList" | "radialCluster" => 4,
        _ => n,
    };
    let (base, _, _) = variant(layout);
    if category(layout) == "hierarchy" {
        let (root, mgr, staff) = if ko { ("대표", "부서장", "팀원") } else { ("Director", "Manager", "Staff") };
        nodes.push(DiagramNode { text: root.into(), level: 0, pic: None });
        for i in 0..2 {
            nodes.push(DiagramNode { text: format!("{mgr} {}", i + 1), level: 1, pic: None });
            for j in 0..2 {
                nodes.push(DiagramNode { text: format!("{staff} {}", i * 2 + j + 1), level: 2, pic: None });
            }
        }
    } else if layout == "titledMatrix" || layout == "cycleMatrix" {
        nodes.push(DiagramNode { text: if ko { "주제" } else { "Topic" }.into(), level: 0, pic: None });
        for w in words.iter().take(4) {
            nodes.push(DiagramNode { text: (*w).into(), level: 1, pic: None });
        }
    } else {
        for w in words.iter().take(n) {
            nodes.push(DiagramNode { text: (*w).into(), level: 0, pic: None });
            if (category(layout) == "list" && !matches!(base, "basicBlockList" | "stepUpProcess" | "radialList")) || matches!(base, "chevronProcess" | "pyramidList") || matches!(layout, "snapshotPictureList" | "pictureAccentList" | "pictureStrips") {
                nodes.push(DiagramNode { text: sub.into(), level: 1, pic: None });
            }
        }
    }
    Diagram { layout: layout.into(), nodes, ..Default::default() }
}

// ───────────────────────── look

struct Look<'a> {
    theme: &'a Theme,
    colors: &'a str,
    style: &'a str,
    /// The node shape a variant draws instead of the algorithm's own.
    shape: Option<&'a str>,
}

impl Look<'_> {
    fn base(&self, i: usize) -> String {
        let c = &self.theme.colors;
        match self.colors {
            "colorful" => c.slot(&format!("accent{}", i % 6 + 1)).unwrap_or("#4472c4").to_string(),
            "dark" => c.dk2.clone(),
            "light" => c.lt2.clone(),
            s => c.slot(s).unwrap_or(&c.accent1).to_string(),
        }
    }
    fn dark_text(&self) -> String {
        if self.theme.dark { self.theme.colors.lt1.clone() } else { self.theme.colors.dk1.clone() }
    }
    /// Text colour on a filled node.
    fn on_fill(&self, fill: &str) -> String {
        if util::luminance(fill) > 0.6 { self.theme.colors.dk1.clone() } else { "#ffffff".into() }
    }
    /// A main node's shape: fill, line, text colour by the look; `i` picks the colour in "colorful".
    fn node(&self, el: &mut El, i: usize, depth: usize) {
        if let Some(s) = self.shape {
            if el.custom.is_none() && el.text.is_some() && matches!(el.shape.as_deref(), Some("rect" | "roundRect" | "ellipse")) {
                el.shape = Some(s.into());
            }
        }
        let base = self.base(i);
        let c = if depth > 0 { util::mix(&base, "#ffffff", 0.55) } else { base.clone() };
        let bg = self.theme.colors.lt1.clone();
        let (fill, line, text) = match self.style {
            "subtle" => (Fill::solid(&util::mix(&base, "#ffffff", 0.75 - 0.15 * depth.min(1) as f64)), Some(Line::new(&base, 1.0)), self.theme.colors.dk1.clone()),
            "outline" => (Fill::solid(&bg), Some(Line::new(&base, 2.0)), self.dark_text()),
            "gradient" => (Fill::Gradient { stops: vec![Stop::new(0.0, &util::mix(&c, "#ffffff", 0.35)), Stop::new(1.0, &c)], angle: 90.0, radial: false }, Some(Line::new("#ffffff", 1.0)), self.on_fill(&c)),
            "intense" => (Fill::solid(&c), Some(Line::new(&util::mix(&c, "#000000", 0.35), 1.5)), self.on_fill(&c)),
            _ => (Fill::solid(&c), Some(Line::new("#ffffff", 1.0)), self.on_fill(&c)),
        };
        el.fill = Some(fill);
        el.line = line;
        if self.style == "intense" {
            el.shadow = Some(Shadow::default());
        }
        if let Some(t) = &mut el.text {
            for p in &mut t.paragraphs {
                for r in &mut p.runs {
                    r.color = text.clone();
                }
            }
        }
    }
    /// A secondary area (bullet boxes under a header): a light tint with dark text.
    fn soft(&self, el: &mut El, i: usize) {
        let base = self.base(i);
        el.fill = Some(Fill::solid(&util::mix(&base, "#ffffff", if self.style == "outline" { 1.0 } else { 0.82 })));
        el.line = Some(Line::new(&util::mix(&base, "#ffffff", 0.3), 1.0));
        let dk = self.theme.colors.dk1.clone();
        if let Some(t) = &mut el.text {
            for p in &mut t.paragraphs {
                for r in &mut p.runs {
                    r.color = dk.clone();
                }
            }
        }
    }
    fn connector(&self) -> Line {
        Line::new(&util::mix(&self.base(0), &self.theme.colors.lt1, 0.25), 1.5)
    }
}

// ───────────────────────── text

fn char_w(c: char) -> f64 {
    if util::has_cjk(&c.to_string()) {
        1.0
    } else if c.is_ascii_uppercase() || c.is_ascii_digit() {
        0.62
    } else {
        0.52
    }
}

/// The largest size (7 … max pt) at which the lines fit the box (a rough measure: character widths).
fn fit_size(lines: &[String], w: f64, h: f64, max: f64) -> f64 {
    let mut size = max;
    while size > 7.0 {
        let room = (w - 14.0).max(8.0);
        let mut rows = 0.0;
        for l in lines {
            let width: f64 = l.chars().map(char_w).sum::<f64>() * size;
            let longest = l.split_whitespace().map(|word| word.chars().map(char_w).sum::<f64>() * size).fold(0.0, f64::max);
            if longest > room * 1.02 {
                rows = f64::MAX;
                break;
            }
            rows += (width / room).ceil().max(1.0);
        }
        if rows * size * 1.25 <= (h - 7.0).max(6.0) {
            return size;
        }
        size -= 1.0;
    }
    7.0
}

fn run(text: &str, size: f64, bold: bool) -> Run {
    Run { text: text.into(), font: String::new(), size, bold, color: "#000000".into(), ..Default::default() }
}

/// A text body: the title line (centred, bold when there are bullets) and bullet lines.
fn body(title: &str, bullets: &[String], w: f64, h: f64, align: &str, max: f64) -> TextBody {
    let mut lines = vec![title.to_string()];
    lines.extend(bullets.iter().map(|b| format!("• {b}")));
    let size = fit_size(&lines, w, h, max).floor();
    let mut paragraphs = Vec::new();
    if !title.is_empty() || bullets.is_empty() {
        paragraphs.push(Para { align: align.into(), runs: vec![run(title, size, !bullets.is_empty())], ..Default::default() });
    }
    for b in bullets {
        paragraphs.push(Para { align: "left".into(), bullet: Some(Bullet::char("•")), indent: -12.0, margin_left: 12.0, runs: vec![run(b, (size * 0.85).max(7.0).floor(), false)], ..Default::default() });
    }
    TextBody { paragraphs, v_align: "middle".into(), insets: [5.0, 3.0, 5.0, 3.0], autofit: "none".into(), wrap: true, ..Default::default() }
}

fn flatten(n: &Node) -> Vec<String> {
    let mut out = Vec::new();
    for c in &n.children {
        out.push(c.text.clone());
        for g in &c.children {
            out.push(format!("  {}", g.text));
        }
    }
    out
}

struct Out {
    els: Vec<El>,
    ox: f64,
    oy: f64,
}

impl Out {
    fn shape(&mut self, shape: &str, x: f64, y: f64, w: f64, h: f64, text: Option<TextBody>) -> &mut El {
        let mut el = El::new("shape", util::round2(self.ox + x), util::round2(self.oy + y), util::round2(w.max(1.0)), util::round2(h.max(1.0)));
        el.shape = Some(shape.into());
        el.text = text;
        self.els.push(el);
        self.els.last_mut().unwrap()
    }
    fn custom(&mut self, x: f64, y: f64, w: f64, h: f64, path: String, text: Option<TextBody>) -> &mut El {
        let el = self.shape("rect", x, y, w, h, text);
        el.custom = Some(CustomGeom { w: util::round2(w.max(1.0)), h: util::round2(h.max(1.0)), path });
        el
    }
    fn line(&mut self, (x1, y1): (f64, f64), (x2, y2): (f64, f64), style: &Line, arrow: bool) {
        let mut el = El::new("line", util::round2(self.ox + x1.min(x2)), util::round2(self.oy + y1.min(y2)), util::round2((x2 - x1).abs()), util::round2((y2 - y1).abs()));
        el.shape = Some("line".into());
        el.flip_h = x2 < x1;
        el.flip_v = y2 < y1;
        el.line = Some(style.clone());
        if arrow {
            el.arrow = Some(Arrow { head: "triangle".into(), tail: "none".into() });
        }
        self.els.push(el);
    }
}

/// Columns × rows for `n` blocks of aspect `ratio` (w / h) in a w × h box: the arrangement with the biggest blocks.
fn grid(n: usize, w: f64, h: f64, ratio: f64) -> (usize, usize) {
    let mut best = (1, n.max(1), 0.0);
    for cols in 1..=n.max(1) {
        let rows = n.max(1).div_ceil(cols);
        let bw = w / cols as f64;
        let bh = h / rows as f64;
        let size = bw.min(bh * ratio);
        if size > best.2 {
            best = (cols, rows, size);
        }
    }
    (best.0, best.1)
}

/// Lays the diagram out in the box (x, y, w, h): the shapes, in slide coordinates.
pub fn layout(d: &Diagram, x: f64, y: f64, w: f64, h: f64, theme: &Theme) -> Vec<El> {
    let (w, h) = (w.max(20.0), h.max(20.0));
    let (base, shape, flags) = variant(&d.layout);
    let look = Look { theme, colors: if d.colors.is_empty() { "accent1" } else { &d.colors }, style: if d.style.is_empty() { "flat" } else { &d.style }, shape };
    let nodes = tree(&d.nodes);
    if nodes.is_empty() {
        return Vec::new();
    }
    // A turned layout is drawn in the turned box and turned back.
    let (lw, lh) = if flags & TURN != 0 { (h, w) } else { (w, h) };
    let mut out = Out { els: Vec::new(), ox: 0.0, oy: 0.0 };
    if !more::draw(&mut out, &look, base, &d.layout, &nodes, lw, lh) {
        draw(&mut out, &look, base, &d.layout, &nodes, lw, lh);
    }
    let mut els = out.els;
    for e in &mut els {
        if flags & TURN != 0 {
            more::turn(e);
        }
        if flags & MIRROR != 0 {
            more::mirror(e, w, true);
        }
        if flags & UPSIDE != 0 {
            more::mirror(e, h, false);
        }
        e.x = util::round2(e.x + x);
        e.y = util::round2(e.y + y);
    }
    fit(els, x, y, w, h)
}

/// The first 27 layouts (the others are drawn by `more`): the shapes in a w × h box at 0, 0.
fn draw(out: &mut Out, look: &Look, base: &str, id: &str, nodes: &[Node], w: f64, h: f64) {
    let theme = look.theme;
    let n = nodes.len();
    let gap = (w.min(h) * 0.04).clamp(3.0, 18.0);
    let d = Diagram { layout: base.into(), ..Default::default() };
    let nodes = nodes.to_vec();
    match d.layout.as_str() {
        "verticalBulletList" => {
            let weights: Vec<f64> = nodes.iter().map(|t| 1.0 + 0.55 * t.children.len() as f64).collect();
            let total: f64 = weights.iter().sum();
            let room = h - gap * (n as f64 - 1.0);
            let mut yy = 0.0;
            for (i, t) in nodes.iter().enumerate() {
                let hh = room * weights[i] / total;
                let head = if t.children.is_empty() { hh } else { (hh / (1.0 + 0.55 * t.children.len() as f64)).max(hh * 0.35) };
                let el = out.shape("roundRect", 0.0, yy, w, head, Some(body(&t.text, &[], w, head, "left", 28.0)));
                look.node(el, i, 0);
                if !t.children.is_empty() {
                    let el = out.shape("rect", w * 0.03, yy + head, w * 0.97, hh - head, Some(body("", &flatten(t), w * 0.97, hh - head, "left", 20.0)));
                    look.soft(el, i);
                }
                yy += hh + gap;
            }
        }
        "horizontalBulletList" | "tableList" | "hierarchyList" => {
            let mut top = 0.0;
            let mut cols = nodes.clone();
            if d.layout == "tableList" && n > 0 {
                let head_h = h * 0.22;
                let first = cols.remove(0);
                let mut kids = first.children.clone();
                // The header's own children become the columns when there are no other nodes.
                if cols.is_empty() {
                    cols = std::mem::take(&mut kids);
                }
                let el = out.shape("rect", 0.0, 0.0, w, head_h, Some(body(&first.text, &kids.iter().map(|k| k.text.clone()).collect::<Vec<_>>(), w, head_h, "center", 32.0)));
                look.node(el, 0, 0);
                top = head_h + gap;
            }
            let m = cols.len().max(1);
            let cw = (w - gap * (m as f64 - 1.0)) / m as f64;
            for (i, t) in cols.iter().enumerate() {
                let cx = i as f64 * (cw + gap);
                let rest = h - top;
                if d.layout == "hierarchyList" {
                    let head = rest * 0.2;
                    let el = out.shape("roundRect", cx, top, cw, head, Some(body(&t.text, &[], cw, head, "center", 24.0)));
                    look.node(el, i, 0);
                    let k = t.children.len().max(1);
                    let ih = (rest - head - gap * k as f64) / k as f64;
                    for (j, c) in t.children.iter().enumerate() {
                        let yy = top + head + gap + j as f64 * (ih + gap);
                        let el = out.shape("roundRect", cx + cw * 0.12, yy, cw * 0.88, ih.min(head * 1.2), Some(body(&c.text, &c.children.iter().map(|g| g.text.clone()).collect::<Vec<_>>(), cw * 0.88, ih.min(head * 1.2), "center", 20.0)));
                        look.node(el, i, 1);
                        let stroke = look.connector();
                        out.line((cx + cw * 0.06, top + head), (cx + cw * 0.06, yy + ih.min(head * 1.2) / 2.0), &stroke, false);
                        out.line((cx + cw * 0.06, yy + ih.min(head * 1.2) / 2.0), (cx + cw * 0.12, yy + ih.min(head * 1.2) / 2.0), &stroke, false);
                    }
                } else if t.children.is_empty() || d.layout == "tableList" {
                    let el = out.shape("rect", cx, top, cw, rest, Some(body(&t.text, &flatten(t), cw, rest, "center", 24.0)));
                    look.node(el, i, if d.layout == "tableList" { 1 } else { 0 });
                } else {
                    let head = rest * 0.28;
                    let el = out.shape("rect", cx, top, cw, head, Some(body(&t.text, &[], cw, head, "center", 24.0)));
                    look.node(el, i, 0);
                    let el = out.shape("rect", cx, top + head, cw, rest - head, Some(body("", &flatten(t), cw, rest - head, "left", 18.0)));
                    look.soft(el, i);
                    if let Some(t) = &mut el.text {
                        t.v_align = "top".into();
                    }
                }
            }
        }
        "linedList" => {
            let rh = h / n as f64;
            let stroke = Line::new(&look.base(0), 1.5);
            for (i, t) in nodes.iter().enumerate() {
                let yy = i as f64 * rh;
                out.line((0.0, yy), (w, yy), &stroke, false);
                let el = out.shape("rect", 0.0, yy, w * 0.32, rh, Some(body(&t.text, &[], w * 0.32, rh, "left", 28.0)));
                el.fill = Some(Fill::None);
                let c = look.base(i);
                if let Some(tb) = &mut el.text {
                    tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| {
                        r.color = c.clone();
                        r.bold = true;
                    });
                }
                if !t.children.is_empty() {
                    let el = out.shape("rect", w * 0.34, yy, w * 0.66, rh, Some(body("", &flatten(t), w * 0.66, rh, "left", 20.0)));
                    el.fill = Some(Fill::None);
                    let dk = look.dark_text();
                    if let Some(tb) = &mut el.text {
                        tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = dk.clone());
                    }
                }
            }
        }
        "basicProcess" | "verticalProcess" => {
            let vertical = d.layout == "verticalProcess";
            let len = if vertical { h } else { w };
            let arrow = len * 0.06;
            let size = (len - (n as f64 - 1.0) * (arrow + 2.0 * gap)) / n as f64;
            for (i, t) in nodes.iter().enumerate() {
                let p = i as f64 * (size + arrow + 2.0 * gap);
                let (bx, by, bw, bh) = if vertical { (w * 0.15, p, w * 0.7, size) } else { (p, h * 0.2, size, h * 0.6) };
                let el = out.shape("roundRect", bx, by, bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 28.0)));
                look.node(el, i, 0);
                if i + 1 < n {
                    let a = if vertical { out.shape("downArrow", w / 2.0 - arrow * 0.6, p + size + gap, arrow * 1.2, arrow, None) } else { out.shape("rightArrow", p + size + gap, h / 2.0 - arrow * 0.6, arrow, arrow * 1.2, None) };
                    look.soft(a, i);
                    a.fill = Some(Fill::solid(&util::mix(&look.base(i), "#ffffff", 0.4)));
                    a.line = None;
                }
            }
        }
        "chevronProcess" => {
            let cw = (w + gap * 0.5 * (n as f64 - 1.0)) / n as f64;
            let has_kids = nodes.iter().any(|t| !t.children.is_empty());
            let ch = if has_kids { (h * 0.3).min(cw * 0.6) } else { (h * 0.6).min(cw * 0.6) };
            let cy = if has_kids { 0.0 } else { (h - ch) / 2.0 };
            for (i, t) in nodes.iter().enumerate() {
                let cx = i as f64 * (cw - gap * 0.5);
                let el = out.shape(if i == 0 && id != "closedChevronProcess" { "homePlate" } else { "chevron" }, cx, cy, cw, ch, Some(body(&t.text, &[], cw * 0.75, ch, "center", 24.0)));
                look.node(el, i, 0);
                if has_kids {
                    let el = out.shape("rect", cx + ch * 0.25, ch + gap, cw - ch * 0.5, h - ch - gap, Some(body("", &flatten(t), cw - ch * 0.5, h - ch - gap, "left", 18.0)));
                    el.fill = Some(Fill::None);
                    let dk = look.dark_text();
                    if let Some(tb) = &mut el.text {
                        tb.v_align = "top".into();
                        tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = dk.clone());
                    }
                }
            }
        }
        "stepUpProcess" => {
            let sw = (w - gap * (n as f64 - 1.0)) / n as f64;
            let step = h / (n as f64 + 1.0);
            for (i, t) in nodes.iter().enumerate() {
                let bh = step * (i as f64 + 2.0);
                let el = out.shape("rect", i as f64 * (sw + gap), h - bh, sw, bh, Some(body(&t.text, &flatten(t), sw, bh, "center", 24.0)));
                look.node(el, i, 0);
                if let Some(tb) = &mut el.text {
                    tb.v_align = "top".into();
                }
            }
        }
        "basicTimeline" => {
            let mid = h / 2.0;
            let mut stroke = Line::new(&look.base(0), (h * 0.02).clamp(2.0, 6.0));
            stroke.color = util::mix(&look.base(0), "#ffffff", 0.3);
            out.line((0.0, mid), (w, mid), &stroke, true);
            let step = w / n as f64;
            let r = (h * 0.06).clamp(5.0, 14.0);
            for (i, t) in nodes.iter().enumerate() {
                let cx = step * (i as f64 + 0.5);
                let dot = out.shape("ellipse", cx - r, mid - r, r * 2.0, r * 2.0, None);
                look.node(dot, i, 0);
                let up = i % 2 == 0;
                let bh = mid - r * 2.0 - gap;
                let by = if up { 0.0 } else { mid + r * 2.0 + gap };
                let bw = (step * 1.2).min(w);
                let bx = (cx - bw / 2.0).clamp(0.0, w - bw);
                let el = out.shape("rect", bx, by, bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 22.0)));
                el.fill = Some(Fill::None);
                let dk = look.dark_text();
                if let Some(tb) = &mut el.text {
                    tb.v_align = if up { "bottom" } else { "top" }.into();
                    tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = dk.clone());
                }
            }
        }
        "basicCycle" | "textCycle" | "continuousCycle" => {
            let (cx, cy) = (w / 2.0, h / 2.0);
            let ring = (w.min(h) / 2.0) * if d.layout == "textCycle" { 0.72 } else { 0.68 };
            let node = (2.0 * ring * (PI / n as f64).sin() * 0.72).min(w.min(h) * 0.36).max(24.0);
            if d.layout == "continuousCycle" {
                let el = out.shape("donut", cx - ring, cy - ring, ring * 2.0, ring * 2.0, None);
                el.adj = Some([("adj".to_string(), 9000.0)].into_iter().collect());
                look.soft(el, 0);
                el.line = None;
            }
            let pos = |i: usize| {
                let a = -PI / 2.0 + 2.0 * PI * i as f64 / n as f64;
                (cx + ring * a.cos(), cy + ring * a.sin())
            };
            for (i, t) in nodes.iter().enumerate() {
                let (px, py) = pos(i);
                let (bw, bh) = if d.layout == "basicCycle" { (node, node) } else { (node * 1.4, node * 0.8) };
                let el = out.shape(if d.layout == "basicCycle" { "ellipse" } else { "roundRect" }, px - bw / 2.0, py - bh / 2.0, bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 22.0)));
                if d.layout == "textCycle" {
                    el.fill = Some(Fill::None);
                    el.line = None;
                    let dk = look.dark_text();
                    if let Some(tb) = &mut el.text {
                        tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = dk.clone());
                    }
                } else {
                    look.node(el, i, 0);
                }
            }
            if d.layout != "continuousCycle" && id != "nondirectionalCycle" && n > 1 {
                let stroke = Line::new(&util::mix(&look.base(0), "#ffffff", 0.35), 2.0);
                for i in 0..n {
                    let a0 = -PI / 2.0 + 2.0 * PI * (i as f64 + 0.32) / n as f64;
                    let a1 = -PI / 2.0 + 2.0 * PI * (i as f64 + 0.68) / n as f64;
                    let p0 = (cx + ring * a0.cos(), cy + ring * a0.sin());
                    let p1 = (cx + ring * a1.cos(), cy + ring * a1.sin());
                    out.line(p0, p1, &stroke, true);
                    if id == "multidirectionalCycle" {
                        if let Some(Arrow { tail, .. }) = &mut out.els.last_mut().unwrap().arrow {
                            *tail = "triangle".into();
                        }
                    }
                }
            }
        }
        "radialCycle" => {
            let (cx, cy) = (w / 2.0, h / 2.0);
            let center = nodes[0].clone();
            let around: Vec<Node> = if n > 1 { nodes[1..].to_vec() } else { center.children.clone() };
            let m = around.len().max(1);
            let ring = w.min(h) / 2.0 * 0.68;
            let big = w.min(h) * 0.34;
            let small = (2.0 * ring * (PI / m as f64).sin() * 0.7).min(w.min(h) * 0.28).max(22.0);
            let stroke = look.connector();
            for (i, _) in around.iter().enumerate() {
                let a = -PI / 2.0 + 2.0 * PI * i as f64 / m as f64;
                out.line((cx + big / 2.0 * a.cos(), cy + big / 2.0 * a.sin()), (cx + (ring - small / 2.0) * a.cos(), cy + (ring - small / 2.0) * a.sin()), &stroke, false);
            }
            let el = out.shape("ellipse", cx - big / 2.0, cy - big / 2.0, big, big, Some(body(&center.text, &[], big, big, "center", 28.0)));
            look.node(el, 0, 0);
            for (i, t) in around.iter().enumerate() {
                let a = -PI / 2.0 + 2.0 * PI * i as f64 / m as f64;
                let (px, py) = (cx + ring * a.cos(), cy + ring * a.sin());
                let el = out.shape("ellipse", px - small / 2.0, py - small / 2.0, small, small, Some(body(&t.text, &flatten(t), small, small, "center", 20.0)));
                look.node(el, i + 1, 1);
            }
        }
        "orgChart" | "horizontalHierarchy" => {
            let horizontal = d.layout == "horizontalHierarchy";
            // Leaves get one slot each across; depth gives the rows.
            fn leaves(n: &Node) -> usize {
                if n.children.is_empty() { 1 } else { n.children.iter().map(leaves).sum() }
            }
            fn depth(n: &Node) -> usize {
                1 + n.children.iter().map(depth).max().unwrap_or(0)
            }
            let total: usize = nodes.iter().map(leaves).sum();
            let levels = nodes.iter().map(depth).max().unwrap_or(1);
            let (across, down) = if horizontal { (h, w) } else { (w, h) };
            let slot = across / total.max(1) as f64;
            let row = down / levels as f64;
            let bw = (slot * 0.84).min(across * 0.4);
            let bh = row * 0.62;
            let stroke = look.connector();
            #[allow(clippy::too_many_arguments)]
            fn place(out: &mut Out, look: &Look, n: &Node, start: f64, lvl: usize, slot: f64, row: f64, bw: f64, bh: f64, horizontal: bool, stroke: &Line, i: usize) -> (f64, f64) {
                let span = leaves(n) as f64 * slot;
                let c = start + span / 2.0;
                let d0 = lvl as f64 * row + (row - bh) / 2.0;
                let (x, y, w, h) = if horizontal { (d0, c - bw / 2.0, bh, bw) } else { (c - bw / 2.0, d0, bw, bh) };
                let el = out.shape("roundRect", x, y, w, h, Some(body(&n.text, &[], w, h, "center", 22.0)));
                look.node(el, if look.colors == "colorful" { lvl } else { i }, lvl.min(1));
                let mut at = start;
                let mut kids = Vec::new();
                for k in &n.children {
                    let span = leaves(k) as f64 * slot;
                    kids.push(place(out, look, k, at, lvl + 1, slot, row, bw, bh, horizontal, stroke, i));
                    at += span;
                }
                if !kids.is_empty() {
                    let bus = d0 + bh + (row - bh) / 2.0;
                    let from = (c, d0 + bh);
                    let pt = |a: f64, b: f64| if horizontal { (b, a) } else { (a, b) };
                    out.line(pt(from.0, from.1), pt(c, bus), stroke, false);
                    let lo = kids.iter().map(|k| k.0).fold(f64::MAX, f64::min).min(c);
                    let hi = kids.iter().map(|k| k.0).fold(f64::MIN, f64::max).max(c);
                    if hi - lo > 0.5 {
                        out.line(pt(lo, bus), pt(hi, bus), stroke, false);
                    }
                    for k in &kids {
                        out.line(pt(k.0, bus), pt(k.0, k.1), stroke, false);
                    }
                }
                (c, d0)
            }
            let mut at = 0.0;
            for (i, t) in nodes.iter().enumerate() {
                place(out, look, t, at, 0, slot, row, bw, bh, horizontal, &stroke, i);
                at += leaves(t) as f64 * slot;
            }
        }
        "basicVenn" | "linearVenn" => {
            let linear = d.layout == "linearVenn";
            let (cx, cy) = (w / 2.0, h / 2.0);
            let r = if linear { (w / (n as f64 * 0.75 + 0.25) / 2.0).min(h / 2.0) } else if n == 1 { w.min(h) / 2.0 } else { w.min(h) / 2.0 / (1.0 + 0.55 * (n as f64 / 3.0).min(1.4)) };
            let spread = if linear { 0.0 } else { r * 0.62 };
            for (i, t) in nodes.iter().enumerate() {
                let (px, py) = if linear {
                    let total = 2.0 * r + (n as f64 - 1.0) * 1.5 * r;
                    ((w - total) / 2.0 + r + i as f64 * 1.5 * r, cy)
                } else if n == 1 {
                    (cx, cy)
                } else {
                    let a = -PI / 2.0 + 2.0 * PI * i as f64 / n as f64;
                    (cx + spread * a.cos(), cy + spread * a.sin())
                };
                let el = out.shape("ellipse", px - r, py - r, r * 2.0, r * 2.0, Some(body(&t.text, &flatten(t), r * 1.2, r * 1.2, "center", 24.0)));
                let mut l = Look { theme, colors: if look.colors.starts_with("accent") && n > 1 { "colorful" } else { look.colors }, style: look.style, shape: look.shape };
                if look.colors.starts_with("accent") {
                    l.colors = look.colors;
                }
                l.node(el, i, 0);
                if let Some(Fill::Solid { alpha, .. }) = &mut el.fill {
                    *alpha = 0.65;
                }
                if !linear && n > 1 {
                    // The text sits in the part of the circle away from the others.
                    let a = -PI / 2.0 + 2.0 * PI * i as f64 / n as f64;
                    let tx = r * 0.32 * a.cos();
                    let ty = r * 0.32 * a.sin();
                    if let Some(tb) = &mut el.text {
                        tb.insets = [(5.0 + tx * 2.0).max(3.0), (3.0 + ty * 2.0).max(3.0), (5.0 - tx * 2.0).max(3.0), (3.0 - ty * 2.0).max(3.0)];
                    }
                }
            }
        }
        "basicTarget" => {
            let side = h.min(w * 0.55);
            let stroke = look.connector();
            for (i, t) in nodes.iter().enumerate() {
                let k = 1.0 - i as f64 / n as f64;
                let d = side * k;
                let el = out.shape("ellipse", (side - d) / 2.0, (h - d) / 2.0, d, d, None);
                look.node(el, i, 0);
                let ty = (h - side) / 2.0 + side * (i as f64 + 0.5) / (n as f64) / 2.0 + side * 0.02;
                let lx = side / 2.0 + (d / 2.0) * 0.5;
                let label = out.shape("rect", side + gap * 2.0, ty - side / n as f64 / 4.0, w - side - gap * 2.0, side / n as f64 / 2.0, Some(body(&t.text, &flatten(t), w - side - gap * 2.0, side / n as f64 / 2.0, "left", 22.0)));
                label.fill = Some(Fill::None);
                let dk = look.dark_text();
                if let Some(tb) = &mut label.text {
                    tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = dk.clone());
                }
                out.line((lx, ty), (side + gap * 2.0, ty), &stroke, false);
            }
        }
        "equation" => {
            let parts = n.max(2);
            let signs = parts - 1;
            let sign = (w / (parts as f64 * 3.0 + signs as f64)).min(h * 0.3);
            let d = ((w - signs as f64 * (sign + gap * 2.0)) / parts as f64).min(h);
            let mut xx = (w - (parts as f64 * d + signs as f64 * (sign + gap * 2.0))) / 2.0;
            for (i, t) in nodes.iter().enumerate() {
                let el = out.shape("ellipse", xx, (h - d) / 2.0, d, d, Some(body(&t.text, &flatten(t), d * 0.8, d * 0.8, "center", 24.0)));
                look.node(el, i, 0);
                xx += d;
                if i + 1 < n {
                    let s = out.shape(if i + 2 == n { "mathEqual" } else { "mathPlus" }, xx + gap, (h - sign) / 2.0, sign, sign, None);
                    s.fill = Some(Fill::solid(&util::mix(&look.base(i), "#ffffff", 0.4)));
                    s.line = None;
                    xx += sign + gap * 2.0;
                }
            }
        }
        "basicMatrix" | "gridMatrix" | "titledMatrix" => {
            let (title, cells): (Option<&Node>, Vec<Node>) = if d.layout == "titledMatrix" {
                let t = &nodes[0];
                let cells = if n > 1 { nodes[1..].to_vec() } else { t.children.clone() };
                (Some(t), cells)
            } else {
                (None, nodes.clone())
            };
            let side = w.min(h);
            let (ox, oy) = ((w - side) / 2.0, (h - side) / 2.0);
            let cs = (side - gap) / 2.0;
            for (i, t) in cells.iter().take(4).enumerate() {
                let (cx, cy) = (ox + (i % 2) as f64 * (cs + gap), oy + (i / 2) as f64 * (cs + gap));
                let el = out.shape(if d.layout == "gridMatrix" { "rect" } else { "roundRect" }, cx, cy, cs, cs, Some(body(&t.text, &flatten(t), cs * 0.9, cs * 0.6, "center", 24.0)));
                look.node(el, i, 0);
                if d.layout == "titledMatrix" {
                    if let Some(tb) = &mut el.text {
                        tb.v_align = if i < 2 { "top" } else { "bottom" }.into();
                    }
                }
            }
            if let Some(t) = title {
                let c = side * 0.36;
                let el = out.shape("roundRect", ox + (side - c) / 2.0, oy + (side - c * 0.62) / 2.0, c, c * 0.62, Some(body(&t.text, &[], c, c * 0.62, "center", 24.0)));
                look.soft(el, 0);
            }
            if d.layout == "gridMatrix" {
                let stroke = Line::new(&look.theme.colors.lt1, 3.0);
                out.line((ox + side / 2.0, oy - gap), (ox + side / 2.0, oy + side + gap), &stroke, false);
                out.line((ox - gap, oy + side / 2.0), (ox + side + gap, oy + side / 2.0), &stroke, false);
            }
        }
        "basicPyramid" | "invertedPyramid" | "pyramidList" => {
            let inverted = d.layout == "invertedPyramid";
            let list = d.layout == "pyramidList";
            let pw = if list { (h * 1.15).min(w * 0.6) } else { w.min(h * 1.3) };
            let px = if list { 0.0 } else { (w - pw) / 2.0 };
            let sh = h / n as f64;
            if list {
                let el = out.shape("triangle", px, 0.0, pw, h, None);
                el.flip_v = id == "invertedPyramidList";
                look.soft(el, 0);
            }
            for (i, t) in nodes.iter().enumerate() {
                let y0 = i as f64 * sh;
                if list {
                    let bw = w - pw * 0.5 - gap;
                    let bh = sh * 0.72;
                    let el = out.shape("roundRect", pw * 0.5, y0 + (sh - bh) / 2.0, bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 22.0)));
                    look.node(el, i, 0);
                    continue;
                }
                // The band's two widths: the pyramid's width at its top and bottom.
                let (ft, fb) = if inverted { (1.0 - i as f64 / n as f64, 1.0 - (i as f64 + 1.0) / n as f64) } else { (i as f64 / n as f64, (i as f64 + 1.0) / n as f64) };
                let bh = sh - gap * 0.5;
                let (tw, bw) = (pw * ft, pw * fb);
                let (l, r) = ((pw - tw) / 2.0, (pw + tw) / 2.0);
                let (bl, br) = ((pw - bw) / 2.0, (pw + bw) / 2.0);
                let path = format!("M{} 0 L{} 0 L{} {} L{} {} Z", util::fmt(l), util::fmt(r), util::fmt(br), util::fmt(bh), util::fmt(bl), util::fmt(bh));
                let tw_room = tw.max(bw) * 0.6;
                let el = out.custom(px, y0, pw, bh, path, Some(body(&t.text, &flatten(t), tw_room, bh, "center", 24.0)));
                look.node(el, i, 0);
            }
        }
        // basicBlockList and anything unknown.
        _ => {
            let (cols, rows) = grid(n, w + gap, h + gap, 1.6);
            let bw = (w - gap * (cols as f64 - 1.0)) / cols as f64;
            let bh = ((h - gap * (rows as f64 - 1.0)) / rows as f64).min(bw / 1.2);
            let top = (h - (bh * rows as f64 + gap * (rows as f64 - 1.0))) / 2.0;
            for (i, t) in nodes.iter().enumerate() {
                let (c, r) = (i % cols, i / cols);
                // The last row is centred.
                let in_row = if r == rows - 1 { n - cols * (rows - 1) } else { cols };
                let off = (w - (in_row as f64 * bw + (in_row as f64 - 1.0) * gap)) / 2.0;
                let el = out.shape("rect", off + c as f64 * (bw + gap), top + r as f64 * (bh + gap), bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 32.0)));
                look.node(el, i, 0);
            }
        }
    }
}

/// Shapes that reach outside the box are shrunk (all alike) and centred in it.
fn fit(mut els: Vec<El>, x: f64, y: f64, w: f64, h: f64) -> Vec<El> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for e in &els {
        x0 = x0.min(e.x);
        y0 = y0.min(e.y);
        x1 = x1.max(e.x + e.w);
        y1 = y1.max(e.y + e.h);
    }
    if els.is_empty() || (x0 >= x - 0.5 && y0 >= y - 0.5 && x1 <= x + w + 0.5 && y1 <= y + h + 0.5) {
        return els;
    }
    let k = (w / (x1 - x0).max(1.0)).min(h / (y1 - y0).max(1.0)).min(1.0);
    let (nx, ny) = (x + (w - (x1 - x0) * k) / 2.0, y + (h - (y1 - y0) * k) / 2.0);
    for e in &mut els {
        e.x = util::round2(nx + (e.x - x0) * k);
        e.y = util::round2(ny + (e.y - y0) * k);
        e.w = util::round2(e.w * k);
        e.h = util::round2(e.h * k);
    }
    els
}

/// The outline as plain text (one node a line, a tab per level): the text pane and outline export.
pub fn to_text(d: &Diagram) -> String {
    d.nodes.iter().map(|n| format!("{}{}", "\t".repeat(n.level as usize), n.text)).collect::<Vec<_>>().join("\n")
}

/// Plain text (tabs or two spaces a level, "- " or "• " markers dropped) as nodes.
pub fn from_text(text: &str) -> Vec<DiagramNode> {
    text.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let mut level = 0;
            let mut rest = l;
            loop {
                if let Some(r) = rest.strip_prefix('\t') {
                    level += 1;
                    rest = r;
                } else if let Some(r) = rest.strip_prefix("  ") {
                    level += 1;
                    rest = r;
                } else {
                    break;
                }
            }
            let t = rest.trim().trim_start_matches(['-', '•', '*']).trim();
            DiagramNode { text: t.into(), level, pic: None }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_from_levels() {
        let nodes = from_text("A\n\ta1\n\ta2\n\t\tx\nB\nC\n\tc1");
        let t = tree(&nodes);
        assert_eq!(t.len(), 3);
        assert_eq!(t[0].children.len(), 2);
        assert_eq!(t[0].children[1].children[0].text, "x");
        assert_eq!(t[2].children[0].text, "c1");
        assert_eq!(to_text(&Diagram { nodes, ..Default::default() }), "A\n\ta1\n\ta2\n\t\tx\nB\nC\n\tc1");
    }

    #[test]
    fn the_catalogue_is_large_and_whole() {
        assert!(LAYOUTS.len() >= 100, "{} layouts", LAYOUTS.len());
        let cats = ["list", "process", "cycle", "hierarchy", "relationship", "matrix", "pyramid", "picture"];
        for c in cats {
            assert!(LAYOUTS.iter().filter(|l| l.1 == c).count() >= 6, "few in {c}");
        }
        let mut ids: Vec<&str> = LAYOUTS.iter().map(|l| l.0).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), LAYOUTS.len(), "an id twice");
        // Every variant names a layout of the list and an algorithm that is not itself a variant.
        for v in VARIANTS {
            assert!(LAYOUTS.iter().any(|l| l.0 == v.0), "{} not listed", v.0);
            assert!(!VARIANTS.iter().any(|w| w.0 == v.1), "{} draws with a variant", v.0);
        }
    }

    #[test]
    fn every_layout_lays_out_inside_its_box_without_nan() {
        let theme = crate::themes::default_theme();
        for (id, _) in LAYOUTS {
            for n in [1usize, 2, 5, 9] {
                let mut d = sample(id, "en");
                // More or fewer top-level items than the sample.
                let tops: Vec<usize> = d.nodes.iter().enumerate().filter(|(_, x)| x.level == 0).map(|(i, _)| i).collect();
                if n < tops.len() {
                    d.nodes.truncate(tops[n]);
                } else {
                    for k in tops.len()..n {
                        d.nodes.push(DiagramNode { text: format!("Item {k}"), level: 0, pic: None });
                    }
                }
                let (x, y, w, h) = (30.0, 20.0, 640.0, 360.0);
                let els = layout(&d, x, y, w, h, &theme);
                assert!(!els.is_empty(), "{id} × {n}: nothing");
                for e in &els {
                    for v in [e.x, e.y, e.w, e.h, e.rot] {
                        assert!(v.is_finite(), "{id} × {n}: {} has {v}", e.kind);
                    }
                    // A turned shape is measured by the box it shows.
                    let (bw, bh) = if (e.rot - 90.0).abs() < 1.0 || (e.rot - 270.0).abs() < 1.0 { (e.h, e.w) } else { (e.w, e.h) };
                    let (cx, cy) = (e.x + e.w / 2.0, e.y + e.h / 2.0);
                    assert!(cx - bw / 2.0 >= x - 1.5 && cy - bh / 2.0 >= y - 1.5 && cx + bw / 2.0 <= x + w + 1.5 && cy + bh / 2.0 <= y + h + 1.5, "{id} × {n}: {} at {},{} {}×{} is outside", e.kind, e.x, e.y, e.w, e.h);
                    if let Some(c) = &e.custom {
                        assert!(!c.path.contains("NaN") && c.path.starts_with('M'), "{id}: path {}", c.path);
                    }
                }
            }
        }
    }

    #[test]
    fn picture_layouts_show_node_pictures() {
        let theme = crate::themes::default_theme();
        let pic = "data:image/png;base64,iVBORw0KGgo=";
        for (id, cat) in LAYOUTS.iter().filter(|l| l.1 == "picture") {
            let mut d = sample(id, "en");
            let empty = layout(&d, 0.0, 0.0, 600.0, 400.0, &theme);
            assert!(empty.iter().all(|e| e.kind != "image"), "{id}: a picture without one");
            assert!(empty.iter().any(|e| e.name == "node:0"), "{id}: no frame for the first picture");
            for n in d.nodes.iter_mut().filter(|n| n.level == 0) {
                n.pic = Some(pic.into());
            }
            let els = layout(&d, 0.0, 0.0, 600.0, 400.0, &theme);
            let pics: Vec<&El> = els.iter().filter(|e| e.kind == "image").collect();
            assert_eq!(pics.len(), d.nodes.iter().filter(|n| n.level == 0).count(), "{id} ({cat})");
            assert!(pics.iter().all(|e| e.src.as_deref() == Some(pic) && e.name.starts_with("node:")));
        }
    }

    #[test]
    fn variants_turn_and_mirror() {
        let theme = crate::themes::default_theme();
        let flat = layout(&sample("basicProcess", "en"), 0.0, 0.0, 600.0, 300.0, &theme);
        let back = layout(&sample("reverseProcess", "en"), 0.0, 0.0, 600.0, 300.0, &theme);
        let first = |els: &[El]| els.iter().find(|e| e.text.as_ref().is_some_and(|t| t.paragraphs.iter().any(|p| p.runs.iter().any(|r| r.text == "First")))).map(|e| e.x).unwrap();
        assert!(first(&flat) < 100.0 && first(&back) > 400.0);
        assert!(back.iter().any(|e| e.shape.as_deref() == Some("leftArrow")));
        let down = layout(&sample("verticalChevronProcess", "en"), 0.0, 0.0, 300.0, 600.0, &theme);
        assert!(down.iter().any(|e| e.shape.as_deref() == Some("chevron") && (e.rot - 90.0).abs() < 0.1));
        let circles = layout(&sample("circleProcess", "en"), 0.0, 0.0, 600.0, 300.0, &theme);
        assert!(circles.iter().filter(|e| e.shape.as_deref() == Some("ellipse")).count() == 3);
    }
}
