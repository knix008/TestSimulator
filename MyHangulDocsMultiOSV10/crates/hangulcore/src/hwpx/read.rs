use super::words::{self as w, at};
use crate::hwp::{id_text, text_id};
use crate::model::*;
use roxmltree::Node;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::sync::Arc;

type Zip<'a> = zip::ZipArchive<Cursor<&'a [u8]>>;
fn part(z: &mut Zip, name: &str) -> Option<Vec<u8>> {
    let mut v = vec![];
    z.by_name(name).ok()?.take(1 << 30).read_to_end(&mut v).ok()?;
    Some(v)
}
fn text_part(z: &mut Zip, name: &str) -> Option<String> {
    Some(String::from_utf8_lossy(&part(z, name)?).trim_start_matches('\u{FEFF}').to_string())
}

/// Short ways to ask an element.
trait El<'a, 'i: 'a>: Copy {
    fn kid(self, name: &str) -> Option<Node<'a, 'i>>;
    fn all(self, name: &'static str) -> Box<dyn Iterator<Item = Node<'a, 'i>> + 'a>;
    fn s(self, name: &str) -> &'a str;
    fn i(self, name: &str) -> i32;
    fn b(self, name: &str) -> bool;
    fn word(self, name: &str, list: &[&str]) -> u32;
    fn color(self, name: &str) -> u32;
}
impl<'a, 'i: 'a> El<'a, 'i> for Node<'a, 'i> {
    fn kid(self, name: &str) -> Option<Node<'a, 'i>> {
        self.children().find(|n| n.tag_name().name() == name)
    }
    fn all(self, name: &'static str) -> Box<dyn Iterator<Item = Node<'a, 'i>> + 'a> {
        Box::new(self.children().filter(move |n| n.tag_name().name() == name))
    }
    fn s(self, name: &str) -> &'a str {
        self.attributes().find(|a| a.name() == name).map_or("", |a| a.value())
    }
    fn i(self, name: &str) -> i32 {
        let s = self.s(name);
        // Negative numbers may be written as large positive ones.
        s.parse::<i64>().map(|v| v as i32).or_else(|_| s.parse::<f64>().map(|v| v as i32)).unwrap_or(0)
    }
    fn b(self, name: &str) -> bool {
        matches!(self.s(name), "1" | "true")
    }
    fn word(self, name: &str, list: &[&str]) -> u32 {
        at(list, self.s(name)).unwrap_or(0)
    }
    fn color(self, name: &str) -> u32 {
        color(self.s(name))
    }
}
fn color(s: &str) -> u32 {
    match s.strip_prefix('#') {
        Some(h) if h.len() == 8 => color_from(&format!("#{}", &h[2..])).unwrap_or(0),
        Some(_) => color_from(s).unwrap_or(0),
        None => NO_COLOR,
    }
}
fn width_mm(s: &str) -> u8 {
    let v: f64 = s.split(' ').next().and_then(|x| x.parse().ok()).unwrap_or(0.1);
    (0..16).min_by(|a, b| (LINE_WIDTHS[*a] - v).abs().total_cmp(&(LINE_WIDTHS[*b] - v).abs())).unwrap_or(0) as u8
}
fn line(n: Node) -> Line {
    Line { kind: n.word("type", &w::LINES) as u8, width: width_mm(n.s("width")), color: match n.color("color") { NO_COLOR => 0, c => c } }
}
fn matrix(n: Node) -> [f64; 6] {
    std::array::from_fn(|i| n.s(["e1", "e2", "e3", "e4", "e5", "e6"][i]).parse().unwrap_or(0.0))
}
fn xy(n: Node) -> (i32, i32) {
    (n.i("x"), n.i("y"))
}
fn pad(n: Option<Node>) -> [i16; 4] {
    n.map_or([0; 4], |n| ["left", "right", "top", "bottom"].map(|k| match n.i(k) { v if (-32768..32768).contains(&v) => v as i16, _ => 0 }))
}

struct Ctx {
    /// Names of embedded files: their numbers.
    bins: HashMap<String, u16>,
    charts: HashMap<String, Chart>,
    memos: Vec<Memo>,
    lines: crate::hwp::Segs,
    /// Numbers of recorded changes: their places in the list + 1.
    changes: HashMap<String, u32>,
}

pub fn read(data: &[u8], password: Option<&str>) -> Result<Document, String> {
    let mut z = zip::ZipArchive::new(Cursor::new(data)).map_err(|e| format!("broken file: {e}"))?;
    if let Some(m) = text_part(&mut z, "META-INF/manifest.xml") {
        if m.contains("encryption-data") {
            return match password {
                Some(p) => read(&crate::crypt::open_package(data, p)?, None),
                None => Err("password".into()),
            };
        }
    }
    let hpf = text_part(&mut z, "Contents/content.hpf").ok_or("not an HWPX document")?;
    let mut doc = Document { version: 0x0501_0100, ..Default::default() };
    let mut ctx = Ctx { bins: HashMap::new(), charts: HashMap::new(), memos: vec![], lines: Default::default(), changes: HashMap::new() };
    let mut items = HashMap::new();
    let mut spine = vec![];
    {
        let x = roxmltree::Document::parse(&hpf).map_err(|e| e.to_string())?;
        let mut bins = vec![];
        for n in x.descendants() {
            match n.tag_name().name() {
                "title" => doc.meta.title = n.text().unwrap_or("").into(),
                "meta" => {
                    let v = n.text().unwrap_or("").to_string();
                    match n.s("name") {
                        "creator" => doc.meta.author = v,
                        "subject" => doc.meta.subject = v,
                        "description" => doc.meta.comments = v,
                        "lastsaveby" => doc.meta.last_author = v,
                        "keyword" => doc.meta.keywords = v,
                        "date" => doc.meta.date = v,
                        "CreatedDate" => doc.meta.created = crate::util::time_of(&v),
                        "ModifiedDate" => doc.meta.modified = crate::util::time_of(&v),
                        _ => {}
                    }
                }
                "item" => {
                    let (id, href) = (n.s("id"), n.s("href"));
                    items.insert(id.to_string(), href.to_string());
                    if href.starts_with("BinData/") || href.starts_with("Contents/BinData") || n.s("isEmbeded") != "" && !href.ends_with(".xml") {
                        let ext = href.rsplit('.').next().unwrap_or("").to_lowercase();
                        let mut b = Bin { ext: if ext == "ole" { "OLE".into() } else { ext }, ..Default::default() };
                        match part(&mut z, href).or_else(|| part(&mut z, &format!("Contents/{href}"))) {
                            Some(d) => b.data = Arc::new(d),
                            None => b.link = Some(n.s("sub-path").to_string()).filter(|s| !s.is_empty()).or(Some(href.into())),
                        }
                        bins.push(b);
                        ctx.bins.insert(id.into(), bins.len() as u16);
                    }
                }
                "itemref" => spine.push(n.s("idref").to_string()),
                _ => {}
            }
        }
        doc.bins = Arc::new(bins);
    }
    let names: Vec<String> = z.file_names().map(String::from).collect();
    for n in names.iter().filter(|n| n.starts_with("Chart/") && n.ends_with(".xml")) {
        if let Some(c) = text_part(&mut z, n).and_then(|t| crate::chart::from_xml(&t)) {
            ctx.charts.insert(n.clone(), c);
        }
    }
    let head = text_part(&mut z, "Contents/header.xml").ok_or("no header.xml")?;
    let x = roxmltree::Document::parse(&head).map_err(|e| e.to_string())?;
    header(x.root_element(), &mut doc, &mut ctx);
    let mut parts: Vec<String> = spine.iter().filter_map(|i| items.get(i)).filter(|h| h.contains("section")).cloned().collect();
    if parts.is_empty() {
        parts = (0..).map(|i| format!("Contents/section{i}.xml")).take_while(|n| names.contains(n)).collect();
    }
    for p in parts {
        let Some(t) = text_part(&mut z, &p) else { continue };
        let x = roxmltree::Document::parse(&t).map_err(|e| format!("{p}: {e}"))?;
        let mut s = Section::default();
        let mut idrefs = vec![];
        for n in x.root_element().all("p") {
            s.paras.push(Arc::new(para(n, &mut ctx, Some((&mut s.def, &mut s.cols, &mut idrefs)))));
        }
        for r in idrefs {
            let path = items.get(&r).cloned().unwrap_or(format!("Contents/{r}.xml"));
            let Some(t) = text_part(&mut z, &path) else { continue };
            let Ok(x) = roxmltree::Document::parse(&t) else { continue };
            let n = x.root_element();
            let Some(l) = n.kid("subList") else { continue };
            s.def.masters.push(Master { apply: n.word("type", &w::MASTER) as u8, page: n.i("pageNumber") as u16, over: n.b("pageDuplicate"), w: l.i("textWidth"), h: l.i("textHeight"), paras: list(l, &mut ctx) });
        }
        s.memos = std::mem::take(&mut ctx.memos);
        if s.paras.is_empty() {
            s.paras.push(Arc::new(Para::new(0, 0)));
        }
        doc.sections.push(s);
    }
    if doc.sections.is_empty() {
        return Err("no text in the file".into());
    }
    let mut extra = vec![];
    for n in names.iter().filter(|n| n.starts_with("Scripts/") && !n.ends_with('/')) {
        if let Some(d) = part(&mut z, n) {
            extra.push((format!("/hwpx/{n}"), d));
        }
    }
    doc.extra = Arc::new(extra);
    doc.lines = std::sync::Arc::new(ctx.lines);
    // The charts of older versions lie within embedded objects.
    let bins = doc.bins.clone();
    if bins.iter().any(|b| b.ext.eq_ignore_ascii_case("ole")) { for s in &mut doc.sections {
        crate::model::walk_mut(&mut s.paras, &mut |p| for c in &mut p.ctrls {
            let Ctrl::Shape(x) = c else { continue };
            if let Geom::Ole { bin, chart: chart @ None, .. } = &mut x.comp.geom { *chart = bins.get((*bin as usize).wrapping_sub(1)).and_then(|b| crate::hwp::read::chart_of(&b.data)).map(Box::new) }
            crate::hwp::read::fill_place(x);
        });
    } }
    Ok(doc)
}

fn fill(n: Option<Node>, ctx: &Ctx) -> Fill {
    let mut f = Fill::default();
    let Some(n) = n else { return f };
    for k in n.children().filter(|k| k.is_element()) {
        match k.tag_name().name() {
            "winBrush" => {
                f.solid = Some(Solid { back: k.color("faceColor"), pattern_color: k.color("hatchColor"), pattern: at(&w::HATCH, k.s("hatchStyle")).map_or(-1, |v| v as i32) });
                f.alpha = alpha(k.s("alpha"));
            }
            "gradation" => {
                f.grad = Some(Grad {
                    kind: k.word("type", &w::GRADS) as u8, angle: k.i("angle"), cx: k.i("centerX"), cy: k.i("centerY"), blur: k.i("step"), center: k.i("stepCenter") as u8,
                    colors: k.all("color").map(|c| c.color("value")).collect(), stops: vec![],
                });
                f.alpha = alpha(k.s("alpha"));
            }
            "imgBrush" => {
                if let Some(m) = k.kid("img") {
                    f.image = Some(ImageFill { mode: k.word("mode", &w::IMAGE_MODES) as u8, bright: m.i("bright") as i8, contrast: m.i("contrast") as i8, effect: m.word("effect", &w::EFFECTS) as u8, bin: ctx.bins.get(m.s("binaryItemIDRef")).copied().unwrap_or(0) });
                    f.alpha = alpha(m.s("alpha"));
                }
            }
            _ => {}
        }
    }
    f
}
/// Transparency is a part of 1 or a byte.
fn alpha(s: &str) -> u8 {
    let v: f64 = s.parse().unwrap_or(0.0);
    if v > 0.0 && v <= 1.0 && s.contains('.') { (v * 255.0) as u8 } else { v as u8 }
}

fn header(root: Node, doc: &mut Document, ctx: &mut Ctx) {
    let mut authors: HashMap<String, String> = HashMap::new();
    let info = doc.info_mut();
    if let Some(n) = root.kid("beginNum") {
        info.starts = ["page", "footnote", "endnote", "pic", "tbl", "equation"].map(|k| n.i(k) as u16);
    }
    if let Some(c) = root.kid("compatibleDocument") {
        info.compat = match c.s("targetProgram") { "HWP200X" | "HWP70" => 1, "MS_WORD" => 2, _ => 0 };
    }
    let Some(list) = root.kid("refList") else { return };
    let head = |n: Node| {
        let mut a = n.word("align", &["LEFT", "CENTER", "RIGHT"]) | (n.b("useInstWidth") as u32) << 2 | (n.b("autoIndent") as u32) << 3;
        a |= (n.s("textOffsetType") == "HWPUNIT") as u32 * 16 | number_word(n.s("numFormat")) << 5;
        HeadLook { attr: a, width_adjust: n.i("widthAdjust") as i16, distance: n.i("textOffset") as i16, cs: n.s("charPrIDRef").parse().unwrap_or(NO_COLOR) }
    };
    for group in list.children().filter(|n| n.is_element()) {
        for n in group.children().filter(|n| n.is_element()) {
            match n.tag_name().name() {
                "fontface" => {
                    let Some(l) = at(&w::LANGS, n.s("lang")) else { continue };
                    for f in n.all("font") {
                        let mut v = Font { name: f.s("face").into(), kind: if f.s("type") == "HFT" { 2 } else { 1 }, ..Default::default() };
                        v.alt = f.kid("substFont").map_or("", |s| s.s("face")).into();
                        if let Some(t) = f.kid("typeInfo") {
                            let family = at(&["FCAT_UNKNOWN", "FCAT_MYUNGJO", "FCAT_GOTHIC", "FCAT_SSERIF", "FCAT_BRUSHSCRIPT", "FCAT_DECORATIVE", "FCAT_NONRECTMJ", "FCAT_NONRECTGT"], t.s("familyType")).unwrap_or(0);
                            let mut p = [0; 10];
                            p[0] = family as u8;
                            for (i, k) in ["weight", "proportion", "contrast", "strokeVariation", "armStyle", "letterform", "midline", "xHeight"].iter().enumerate() {
                                p[i + 2] = t.i(k) as u8;
                            }
                            v.panose = Some(p);
                        }
                        info.fonts[l as usize].push(v);
                    }
                }
                "borderFill" => {
                    let mut b = BorderFill { attr: n.b("threeD") as u16 | (n.b("shadow") as u16) << 1, ..Default::default() };
                    for (i, k) in ["leftBorder", "rightBorder", "topBorder", "bottomBorder"].iter().enumerate() {
                        b.sides[i] = n.kid(k).map(line).unwrap_or_default();
                    }
                    b.diag = n.kid("diagonal").map(line).unwrap_or_default();
                    let slope = |k: &str| n.kid(k).map_or(0, |s| match s.s("type") { "NONE" | "" => 0, "CENTER" => 2, "CENTER_BELOW" => 3, "CENTER_ABOVE" => 6, _ => 7 });
                    b.attr |= slope("slash") << 2 | slope("backSlash") << 5;
                    b.fill = fill(n.kid("fillBrush"), ctx);
                    info.borders.push(b);
                }
                "charPr" => {
                    let mut c = CharShape { size: n.i("height"), color: n.color("textColor"), shade: n.color("shadeColor"), border: n.i("borderFillIDRef") as u16, ..Default::default() };
                    let seven = |k: &str| n.kid(k).map(|e| w::LANG_ATTRS.map(|l| e.i(l)));
                    c.fonts = seven("fontRef").unwrap_or([0; 7]).map(|v| v as u16);
                    c.ratio = seven("ratio").unwrap_or([100; 7]).map(|v| v as u8);
                    c.spacing = seven("spacing").unwrap_or([0; 7]).map(|v| v as i8);
                    c.rel = seven("relSz").unwrap_or([100; 7]).map(|v| v as u8);
                    c.offset = seven("offset").unwrap_or([0; 7]).map(|v| v as i8);
                    c.set_font_space(n.b("useFontSpace") as u32);
                    c.set_kern(n.b("useKerning") as u32);
                    c.set_emph(n.word("symMark", &w::EMPH));
                    c.strike_color = c.color;
                    for k in n.children().filter(|k| k.is_element()) {
                        match k.tag_name().name() {
                            "italic" => c.set_italic(1),
                            "bold" => c.set_bold(1),
                            "underline" => {
                                c.set_under(match k.s("type") { "BOTTOM" => 1, "TOP" => 3, "CENTER" => 2, _ => 0 });
                                c.set_under_kind(k.word("shape", &w::LINES).saturating_sub(1));
                                c.under_color = k.color("color");
                            }
                            "strikeout" => {
                                // "3D" is how the format writes "none" in some versions.
                                if let Some(v) = at(&w::LINES, k.s("shape")).filter(|v| *v > 0) {
                                    c.set_strike(1);
                                    c.set_strike_kind(v - 1);
                                    c.strike_color = k.color("color");
                                }
                            }
                            "outline" => c.set_outline(k.word("type", &w::OUTLINE)),
                            "shadow" => {
                                c.set_shadow(k.word("type", &w::SHADOW));
                                c.shadow_color = k.color("color");
                                c.shadow_x = k.i("offsetX") as i8;
                                c.shadow_y = k.i("offsetY") as i8;
                            }
                            "emboss" => c.set_emboss(1),
                            "engrave" => c.set_engrave(1),
                            "supscript" => c.set_sup(1),
                            "subscript" => c.set_sub(1),
                            _ => {}
                        }
                    }
                    info.chars.push(c);
                }
                "tabPr" => {
                    let mut t = TabDef { attr: n.b("autoTabLeft") as u32 | (n.b("autoTabRight") as u32) << 1, tabs: vec![] };
                    // New files give each stop twice: in units, and doubled for older programs.
                    let mut add = |n: Node, half: bool| t.tabs.push(TabStop { at: n.i("pos") * if half { 2 } else { 1 }, kind: n.word("type", &w::TABS) as u8, leader: n.word("leader", &w::LINES) as u8 });
                    for k in n.children().filter(|k| k.is_element()) {
                        match k.tag_name().name() {
                            "tabItem" => add(k, false),
                            "switch" => match k.kid("case") {
                                Some(c) => c.all("tabItem").for_each(|i| add(i, true)),
                                None => k.kid("default").into_iter().for_each(|d| d.all("tabItem").for_each(|i| add(i, false))),
                            },
                            _ => {}
                        }
                    }
                    info.tabs.push(t);
                }
                "numbering" => {
                    let mut v = Numbering { start: n.i("start") as u16, levels: vec![] };
                    for h in n.all("paraHead") {
                        v.levels.push(Level { look: head(h), format: h.text().unwrap_or("").into(), start: h.i("start") as u32 });
                    }
                    info.numberings.push(v);
                }
                "bullet" => {
                    let mut b = Bullet { ch: n.s("char").chars().next().map_or(0, |c| c as u32), check: n.s("checkedChar").chars().next().map_or(0, |c| c as u32), ..Default::default() };
                    if let Some(h) = n.kid("paraHead") {
                        b.look = head(h);
                    }
                    if let Some(m) = n.kid("img") {
                        b.image = Some(ImageFill { bin: ctx.bins.get(m.s("binaryItemIDRef")).copied().unwrap_or(0), mode: 5, ..Default::default() });
                    }
                    info.bullets.push(b);
                }
                "paraPr" => info.paras.push(para_shape(n)),
                "trackChange" => {
                    let kind = match n.s("type") { "Insert" => 16, "Delete" => 17, _ => continue };
                    info.changes.push(Change { kind, author: n.s("authorID").into(), date: crate::util::time_of(n.s("date")), raw: vec![] });
                    ctx.changes.insert(n.s("id").into(), info.changes.len() as u32);
                }
                "trackChangeAuthor" => { authors.insert(n.s("id").to_string(), n.s("name").to_string()); }
                "style" => {
                    info.styles.push(Style {
                        name: n.s("name").into(), name_en: n.s("engName").into(), kind: (n.s("type") == "CHAR") as u8, next: n.i("nextStyleIDRef") as u8,
                        lang: n.i("langID") as u16, ps: n.i("paraPrIDRef") as u16, cs: n.i("charPrIDRef") as u16,
                    });
                }
                _ => {}
            }
        }
    }
    for c in &mut info.changes {
        c.author = authors.get(&c.author).cloned().unwrap_or_default();
    }
}
fn number_word(s: &str) -> u32 {
    at(&w::NUMBERS, s).unwrap_or(0)
}

fn para_shape(n: Node) -> ParaShape {
    let mut p = ParaShape { attr1: 0, tab: n.i("tabPrIDRef") as u16, ..Default::default() };
    p.set_squeeze(n.i("condense") as u32);
    p.set_font_height(n.b("fontLineHeight") as u32);
    p.set_grid(n.b("snapToGrid") as u32);
    let body = |p: &mut ParaShape, n: Node, twice: i32| {
        if let Some(m) = n.kid("margin") {
            // Values in letters: a letter is ten points wide.
            let get = |k: &str| m.kid(k).map_or(0, |v| if v.s("unit") == "CHAR" { v.i("value") * 500 * twice } else { v.i("value") * twice });
            p.indent = get("intent");
            p.left = get("left");
            p.right = get("right");
            p.before = get("prev");
            p.after = get("next");
        }
        if let Some(l) = n.kid("lineSpacing") {
            p.set_spacing_kind(l.word("type", &w::SPACING));
            p.spacing = l.i("value") * if p.spacing_kind() == 0 { 1 } else { twice };
        }
    };
    body(&mut p, n, 1);
    for k in n.children().filter(|k| k.is_element()) {
        match k.tag_name().name() {
            "align" => {
                p.set_align(k.word("horizontal", &w::ALIGN));
                p.set_valign(k.word("vertical", &w::VALIGN_TEXT));
            }
            "heading" => {
                p.set_head(k.word("type", &w::HEAD));
                p.numbering = k.i("idRef") as u16;
                p.set_level(k.i("level").clamp(0, 6) as u32);
            }
            "breakSetting" => {
                p.set_latin_break(k.word("breakLatinWord", &w::LATIN_BREAK));
                // KEEP_WORD keeps an eojeol together.
                p.set_hangul_break((k.s("breakNonLatinWord") == "BREAK_WORD") as u32);
                p.set_widow(k.b("widowOrphan") as u32);
                p.set_keep_next(k.b("keepWithNext") as u32);
                p.set_keep_lines(k.b("keepLines") as u32);
                p.set_page_before(k.b("pageBreakBefore") as u32);
                p.set_one_line((k.s("lineWrap") == "SQUEEZE") as u32);
            }
            "autoSpacing" => {
                p.set_auto_latin(k.b("eAsianEng") as u32);
                p.set_auto_digit(k.b("eAsianNum") as u32);
            }
            "switch" => match k.kid("case") {
                Some(c) => body(&mut p, c, 2),
                None => k.kid("default").into_iter().for_each(|d| body(&mut p, d, 1)),
            },
            "border" => {
                p.border = k.i("borderFillIDRef") as u16;
                p.pad = ["offsetLeft", "offsetRight", "offsetTop", "offsetBottom"].map(|a| k.i(a) as i16);
                p.set_join_border(k.b("connect") as u32);
                p.set_border_margin(k.b("ignoreMargin") as u32);
            }
            _ => {}
        }
    }
    p
}

// ---------------------------------------------------------------------------------------------------------------

fn list(n: Node, ctx: &mut Ctx) -> Vec<Arc<Para>> {
    let v: Vec<_> = n.all("p").collect::<Vec<_>>().into_iter().map(|p| Arc::new(para(p, ctx, None))).collect();
    if v.is_empty() { vec![Arc::new(Para::new(0, 0))] } else { v }
}
fn sub(n: Node, ctx: &mut Ctx) -> Vec<Arc<Para>> {
    n.kid("subList").map(|l| list(l, ctx)).unwrap_or_else(|| vec![Arc::new(Para::new(0, 0))])
}

type SecRefs<'a> = Option<(&'a mut SectionDef, &'a mut ColumnDef, &'a mut Vec<String>)>;

fn para(n: Node, ctx: &mut Ctx, mut sec: SecRefs) -> Para {
    let mut p = Para { ps: n.i("paraPrIDRef") as u16, style: n.i("styleIDRef") as u8, rev: next_rev(), ..Default::default() };
    p.brk = (n.b("pageBreak") as u8) << 2 | (n.b("columnBreak") as u8) << 3;
    let mut open: Option<(usize, u32)> = None;
    let mut changed: Vec<Mark> = vec![];
    let mut has_sec = false;
    // The columns of a section stand beside it, before or after.
    let mut has_cols = false;
    for run in n.all("run") {
        let cs = run.i("charPrIDRef") as u32;
        p.end_cs = cs;
        for k in run.children().filter(|k| k.is_element()) {
            match k.tag_name().name() {
                "t" => {
                    for c in k.children() {
                        if let Some(t) = c.text().filter(|_| c.is_text()) {
                            p.push_str(&t.replace(['\n', '\t'], ""), cs);
                            continue;
                        }
                        let one = match c.tag_name().name() {
                            "tab" => TAB,
                            "lineBreak" => LINE,
                            "hypen" | "hyphen" => HYPHEN,
                            "nbSpace" => NBSP,
                            "fwSpace" => FWSP,
                            "markpenBegin" => {
                                open = Some((p.len(), c.color("color")));
                                continue;
                            }
                            "markpenEnd" => {
                                if let Some((from, color)) = open.take() {
                                    p.marks.push(Mark { from, to: p.len(), kind: 2, data: color });
                                }
                                continue;
                            }
                            name @ ("insertBegin" | "deleteBegin") => {
                                changed.push(Mark { from: p.len(), to: 0, kind: if name == "insertBegin" { 16 } else { 17 }, data: ctx.changes.get(c.s("TcId")).copied().unwrap_or(0) });
                                continue;
                            }
                            name @ ("insertEnd" | "deleteEnd") => {
                                let (kind, data) = (if name == "insertEnd" { 16 } else { 17 }, ctx.changes.get(c.s("TcId")).copied().unwrap_or(0));
                                if let Some(i) = changed.iter().rposition(|m| m.kind == kind && m.data == data) {
                                    let m = changed.remove(i);
                                    p.marks.push(Mark { to: p.len(), ..m });
                                }
                                continue;
                            }
                            _ => continue,
                        };
                        p.text.push(Unit { c: one, cs });
                    }
                }
                "secPr" => {
                    if let Some((def, _, refs)) = &mut sec {
                        section_def(k, def, refs);
                        has_sec = true;
                    }
                }
                "ctrl" => {
                    for c in k.children().filter(|c| c.is_element()) {
                        if c.tag_name().name() == "colPr" && !has_cols && p.text.is_empty() {
                            if let Some((_, cols, _)) = &mut sec {
                                **cols = columns(c);
                                has_cols = true;
                                continue;
                            }
                        }
                        if let Some(v) = control(c, ctx) {
                            p.push_ctrl(v, cs);
                        }
                    }
                }
                "switch" => {
                    let chart = k.kid("case").and_then(|c| c.kid("chart"));
                    let o = chart.or_else(|| k.kid("default").and_then(|d| d.children().find(|c| c.is_element())));
                    if let Some(v) = o.and_then(|o| object(o, ctx)) {
                        p.push_ctrl(v, cs);
                    }
                }
                _ => {
                    if let Some(v) = object(k, ctx) {
                        p.push_ctrl(v, cs);
                    }
                }
            }
        }
    }
    let end = p.len();
    p.marks.extend(changed.into_iter().filter(|m| m.from < end).map(|m| Mark { to: end, ..m }));
    if let Some(l) = n.kid("linesegarray") {
        // Positions count 16-bit units, a control being eight of them.
        let mut starts = vec![if has_sec { 16 } else { 0 }];
        p.text.iter().for_each(|u| starts.push(starts.last().unwrap() + if u.c == OBJ || u.c == TAB { 8 } else { u.c.len_utf16() as i32 }));
        let v: Vec<[i32; 9]> = l.all("lineseg").map(|s| {
            let at = s.i("textpos");
            [starts.partition_point(|x| *x < at) as i32, s.i("vertpos"), s.i("vertsize"), s.i("textheight"), s.i("baseline"), s.i("spacing"), s.i("horzpos"), s.i("horzsize"), s.i("flags")]
        }).collect();
        if !v.is_empty() {
            ctx.lines.insert(p.rev, v);
        }
    }
    p
}

fn columns(n: Node) -> ColumnDef {
    let mut c = ColumnDef { attr: 0, gap: n.i("sameGap") as i16, ..Default::default() };
    c.set_kind(n.word("type", &w::COLUMN_KINDS));
    c.set_dir(n.word("layout", &w::COLUMN_DIR));
    c.set_count(n.i("colCount").max(1) as u32);
    c.set_same(n.b("sameSz") as u32);
    c.widths = n.all("colSz").map(|s| (s.i("width") as u16, s.i("gap") as u16)).collect();
    if let Some(l) = n.kid("colLine") {
        c.line = line(l);
    }
    c
}

fn section_def(n: Node, s: &mut SectionDef, refs: &mut Vec<String>) {
    s.col_gap = n.i("spaceColumns") as i16;
    s.tab = n.i("tabStop");
    s.numbering = n.i("outlineShapeIDRef") as u16;
    s.attr = 0;
    if n.s("textDirection").starts_with("VERTICAL") {
        s.attr |= 1 << 16;
    }
    let note = |n: Node| {
        let mut v = NoteShape::default();
        if let Some(f) = n.kid("autoNumFormat") {
            v.attr = number_word(f.s("type")) | (f.b("supscript") as u32) << 12;
            let one = |k: &str| f.s(k).encode_utf16().next().unwrap_or(0);
            (v.user, v.before, v.after) = (one("userChar"), one("prefixChar"), one("suffixChar"));
        }
        if let Some(l) = n.kid("noteLine") {
            v.line_len = l.i("length");
            v.line = line(l);
        }
        if let Some(g) = n.kid("noteSpacing") {
            (v.gap_between, v.gap_below, v.gap_above) = (g.i("betweenNotes") as u16, g.i("belowLine") as u16, g.i("aboveLine") as u16);
        }
        if let Some(g) = n.kid("numbering") {
            v.attr |= g.word("type", &["CONTINUOUS", "ON_SECTION", "ON_PAGE"]) << 10;
            v.start = g.i("newNum") as u16;
        }
        if let Some(g) = n.kid("placement") {
            let place = match g.s("place") { "MERGED_COLUMN" | "END_OF_SECTION" => 1, "RIGHT_MOST_COLUMN" => 2, _ => 0 };
            v.attr |= place << 8 | (g.b("beneathText") as u32) << 13;
        }
        v
    };
    let mut borders = 0;
    for k in n.children().filter(|k| k.is_element()) {
        match k.tag_name().name() {
            "grid" => (s.grid_v, s.grid_h) = (k.i("lineGrid") as u16, k.i("charGrid") as u16),
            "startNum" => {
                s.starts = ["page", "pic", "tbl", "equation"].map(|a| k.i(a) as u16);
                s.attr |= k.word("pageStartsOn", &w::APPLY) << 20;
            }
            "visibility" => {
                for (i, a) in ["hideFirstHeader", "hideFirstFooter", "hideFirstMasterPage"].iter().enumerate() {
                    s.attr |= (k.b(a) as u32) << i;
                }
                s.attr |= (k.b("hideFirstPageNum") as u32) << 5 | (k.b("hideFirstEmptyLine") as u32) << 19;
                for (a, first, hide) in [("border", 8, 3), ("fill", 9, 4)] {
                    match k.s(a) { "SHOW_FIRST" => s.attr |= 1 << first, "HIDE_FIRST" => s.attr |= 1 << hide, _ => {} }
                }
            }
            "pagePr" => {
                let m = k.kid("margin");
                let g = |a: &str| m.map_or(0, |m| m.i(a));
                s.page = PageDef {
                    w: k.i("width"), h: k.i("height"), left: g("left"), right: g("right"), top: g("top"), bottom: g("bottom"), header: g("header"), footer: g("footer"), gutter: g("gutter"),
                    attr: (k.s("landscape") == "NARROWLY") as u32 | k.word("gutterType", &["LEFT_ONLY", "LEFT_RIGHT", "TOP_BOTTOM"]) << 1,
                };
            }
            "footNotePr" => s.footnote = note(k),
            "endNotePr" => s.endnote = note(k),
            "pageBorderFill" if borders < 3 => {
                let at = k.word("type", &w::APPLY) as usize;
                let mut b = PageBorder { border: k.i("borderFillIDRef") as u16, gap: pad(k.kid("offset")), attr: 0 };
                b.attr = (k.s("textBorder") != "PAPER") as u32 | (k.b("headerInside") as u32) << 1 | (k.b("footerInside") as u32) << 2 | k.word("fillArea", &["PAPER", "PAGE", "BORDER"]) << 3;
                s.borders[at] = b;
                borders += 1;
            }
            "masterPage" => refs.push(k.s("idRef").into()),
            _ => {}
        }
    }
}

fn control(n: Node, ctx: &mut Ctx) -> Option<Ctrl> {
    let one = |n: Node, k: &str| n.s(k).encode_utf16().next().unwrap_or(0);
    Some(match n.tag_name().name() {
        "colPr" => Ctrl::Columns(columns(n)),
        "header" | "footer" => Ctrl::Header { foot: n.tag_name().name() == "footer", apply: n.word("applyPageType", &w::APPLY) as u8, paras: sub(n, ctx) },
        "footNote" | "endNote" => Ctrl::Note { end: n.tag_name().name() == "endNote", num: n.i("number") as u16, paras: sub(n, ctx) },
        "hiddenComment" => Ctrl::Hidden(sub(n, ctx)),
        "autoNum" => {
            let f = n.kid("autoNumFormat");
            let g = |k: &str| f.map_or(0, |f| one(f, k));
            Ctrl::AutoNum { kind: n.word("numType", &w::NUM_KINDS) as u8, fmt: f.map_or(0, |f| number_word(f.s("type"))) as u8, sup: f.is_some_and(|f| f.b("supscript")), num: n.i("num") as u16, before: g("prefixChar"), after: g("suffixChar") }
        }
        "newNum" => Ctrl::NewNum { kind: n.word("numType", &w::NUM_KINDS) as u8, num: n.i("num") as u16 },
        "pageHiding" => Ctrl::PageHide(["hideHeader", "hideFooter", "hideMasterPage", "hideBorder", "hideFill", "hidePageNum"].iter().enumerate().map(|(i, k)| (n.b(k) as u32) << i).sum()),
        "pageNum" => Ctrl::PageNum { fmt: number_word(n.s("formatType")) as u8, pos: n.word("pos", &w::PAGE_POS) as u8, user: 0, before: 0, after: 0, dash: one(n, "sideChar") },
        "pageNumCtrl" => Ctrl::PageOdd(n.word("pageStartsOn", &w::APPLY)),
        "bookmark" => Ctrl::Bookmark(n.s("name").into()),
        "indexmark" => Ctrl::IndexMark(n.kid("firstKey").and_then(|k| k.text()).unwrap_or("").into(), n.kid("secondKey").and_then(|k| k.text()).unwrap_or("").into()),
        "fieldBegin" => {
            let kind = w::FIELDS.iter().find(|f| f.1 == n.s("type")).map(|f| f.0.to_string()).unwrap_or_else(|| id_text(n.s("fieldid").parse().unwrap_or(text_id("%unk"))));
            let mut f = Field { kind, id: n.s("id").parse().unwrap_or(0), name: n.s("name").into(), attr: n.b("editable") as u32 | (n.b("dirty") as u32) << 15, ..Default::default() };
            let mut number = 0;
            let mut memo = Memo::default();
            for p in n.kid("parameters").into_iter().flat_map(|p| p.children()) {
                let v = p.text().unwrap_or("").to_string();
                match p.s("name") {
                    "Command" => f.command = v,
                    "Prop" => f.attr |= v.parse::<u32>().unwrap_or(0),
                    "Number" => number = v.parse().unwrap_or(0),
                    "Author" => memo.author = v,
                    "CreateDateTime" => memo.date = v,
                    _ => {}
                }
            }
            if f.kind == "%%me" {
                memo.id = if number > 0 { number } else { ctx.memos.len() as u32 + 1 };
                f.memo = memo.id;
                memo.paras = sub(n, ctx);
                if f.command.is_empty() {
                    f.command = format!("MEMO/65534/{}/{}/0/{}/", memo.id, memo.author, memo.date);
                }
                ctx.memos.push(memo);
            }
            Ctrl::Field(f)
        }
        "fieldEnd" => Ctrl::FieldEnd(n.s("beginIDRef").parse().unwrap_or(0)),
        _ => return None,
    })
}

fn common(n: Node) -> ObjCommon {
    let mut c = ObjCommon { id: n.s("id").parse().unwrap_or(0), z: n.i("zOrder"), ..Default::default() };
    c.set_number(n.word("numberingType", &w::NUMBERING));
    c.set_wrap(n.word("textWrap", &w::WRAP));
    c.set_side(n.word("textFlow", &w::SIDE));
    if let Some(s) = n.kid("sz") {
        (c.w, c.h) = (s.i("width"), s.i("height"));
        c.set_wcrit(at(&w::WREL, s.s("widthRelTo")).unwrap_or(4));
        c.set_hcrit(at(&w::HEIGHT_REL, s.s("heightRelTo")).unwrap_or(2));
        c.set_protect(s.b("protect") as u32);
    }
    if let Some(p) = n.kid("pos") {
        c.set_inline(p.b("treatAsChar") as u32);
        c.set_affects_line(p.b("affectLSpacing") as u32);
        c.set_inside(p.b("flowWithText") as u32);
        c.set_overlap(p.b("allowOverlap") as u32);
        c.no_split = p.i("holdAnchorAndSO");
        c.set_vrel(p.word("vertRelTo", &w::VREL));
        c.set_hrel(p.word("horzRelTo", &w::HREL));
        c.set_valign(p.word("vertAlign", &w::VALIGN));
        c.set_halign(p.word("horzAlign", &w::HALIGN));
        (c.x, c.y) = (p.i("horzOffset"), p.i("vertOffset"));
    }
    c.margin = pad(n.kid("outMargin"));
    c.desc = n.kid("shapeComment").and_then(|s| s.text()).unwrap_or("").into();
    c
}
fn caption(n: Node, ctx: &mut Ctx) -> Option<Caption> {
    let c = n.kid("caption")?;
    Some(Caption { side: c.word("side", &w::CAPTION) as u8, full: c.b("fullSz"), width: c.i("width"), gap: c.i("gap") as i16, max: c.i("lastWidth"), paras: sub(c, ctx) })
}

/// Direction and vertical place of a list.
fn list_attr(n: Option<Node>) -> u32 {
    n.map_or(0, |l| {
        let dir = match l.s("textDirection") { "VERTICAL" => 1, "VERTICALALL" => 2, _ => 0 };
        dir | l.word("lineWrap", &["BREAK", "SQUEEZE", "KEEP"]) << 3 | l.word("vertAlign", &w::VALIGN) << 5
    })
}

fn object(n: Node, ctx: &mut Ctx) -> Option<Ctrl> {
    let name = n.tag_name().name();
    Some(match name {
        "tbl" => {
            let mut t = Table { common: common(n), rows: n.i("rowCnt") as u16, cols: n.i("colCnt") as u16, gap: n.i("cellSpacing") as i16, border: n.i("borderFillIDRef") as u16, pad: pad(n.kid("inMargin")), ..Default::default() };
            t.attr = n.word("pageBreak", &w::TABLE_SPLIT) | (n.b("repeatHeader") as u32) << 2 | (n.b("noAdjust") as u32) << 3;
            t.caption = caption(n, ctx);
            if let Some(z) = n.kid("cellzoneList") {
                t.zones = z.all("cellzone").map(|z| Zone { c0: z.i("startColAddr") as u16, r0: z.i("startRowAddr") as u16, c1: z.i("endColAddr") as u16, r1: z.i("endRowAddr") as u16, border: z.i("borderFillIDRef") as u16 }).collect();
            }
            for c in n.all("tr").flat_map(|r| r.all("tc")).collect::<Vec<_>>() {
                let g = |k: &str, a: &str| c.kid(k).map_or(0, |e| e.i(a));
                let mut v = Cell {
                    col: g("cellAddr", "colAddr") as u16, row: g("cellAddr", "rowAddr") as u16, cs: g("cellSpan", "colSpan").max(1) as u16, rs: g("cellSpan", "rowSpan").max(1) as u16,
                    w: g("cellSz", "width"), h: g("cellSz", "height"), pad: pad(c.kid("cellMargin")), border: c.i("borderFillIDRef") as u16, name: c.s("name").into(), attr: list_attr(c.kid("subList")), paras: sub(c, ctx),
                };
                v.set_title(c.b("header") as u32);
                v.set_own_pad(c.b("hasMargin") as u32);
                v.set_protect(c.b("protect") as u32);
                v.set_editable(c.b("editable") as u32);
                if v.row < t.rows && v.col < t.cols {
                    t.cells.push(v);
                }
            }
            t.sort_cells();
            Ctrl::Table(Box::new(t))
        }
        "equation" => Ctrl::Equation(Box::new(Equation {
            common: common(n), attr: (n.s("lineMode") == "LINE") as u32, script: n.kid("script").and_then(|s| s.text()).unwrap_or("").into(), size: n.i("baseUnit"),
            color: n.color("textColor"), baseline: n.i("baseLine") as i16, version: n.s("version").into(), font: n.s("font").into(), caption: caption(n, ctx),
        })),
        "compose" => Ctrl::Overlap {
            text: n.s("composeText").into(), frame: n.word("circleType", &w::COMPOSE) as u8, size: n.i("charSz") as i8, spread: (n.s("composeType") == "OVERLAP") as u8,
            css: n.all("charPr").filter_map(|c| c.s("prIDRef").parse().ok()).collect(),
        },
        "dutmal" => Ctrl::Ruby {
            base: n.kid("mainText").and_then(|s| s.text()).unwrap_or("").into(), note: n.kid("subText").and_then(|s| s.text()).unwrap_or("").into(),
            pos: n.word("posType", &["TOP", "BOTTOM", "CENTER"]) as u8, ratio: n.i("szRatio") as u8, style: n.i("styleIDRef") as u16, align: n.word("align", &w::ALIGN) as u8,
        },
        "btn" | "checkBtn" | "radioBtn" | "comboBox" | "edit" => {
            let mut f = Form { common: common(n), kind: w::FORMS.iter().find(|k| k.1 == name)?.0.into(), props: vec![] };
            for (bin, xml, ty) in w::FORM_PROPS {
                if n.has_attribute(xml) {
                    let v = n.s(xml);
                    let v = match (bin, ty) {
                        ("Value", _) => (v == "CHECKED") as u32 as i64,
                        (_, "int") if v.starts_with('#') => n.color(xml) as i64,
                        _ => {
                            f.set(bin, ty, v);
                            continue;
                        }
                    };
                    f.set(bin, ty, &v.to_string());
                }
            }
            if let Some(t) = n.kid("text").and_then(|t| t.text()) {
                f.set("Text", "wstring", t);
            }
            for i in n.all("listItem") {
                f.props.push(("Item".into(), "wstring".into(), if i.s("displayText").is_empty() { i.s("value") } else { i.s("displayText") }.into()));
            }
            Ctrl::Form(Box::new(f))
        }
        "pic" | "ole" | "container" | "line" | "rect" | "ellipse" | "arc" | "polygon" | "curve" | "connectLine" | "textart" | "chart" | "video" => {
            Ctrl::Shape(Box::new(Shape { common: common(n), comp: comp(n, ctx), caption: caption(n, ctx) }))
        }
        _ => return None,
    })
}

fn comp(n: Node, ctx: &mut Ctx) -> Comp {
    let two = |k: &str, a: &str, b: &str| n.kid(k).map_or((0, 0), |e| (e.i(a), e.i(b)));
    let mut c = Comp { level: n.i("groupLevel") as u16, ver: 1, ..Default::default() };
    (c.x, c.y) = two("offset", "x", "y");
    (c.ow, c.oh) = two("orgSz", "width", "height");
    (c.w, c.h) = two("curSz", "width", "height");
    if c.w == 0 && c.h == 0 {
        (c.w, c.h) = (c.ow, c.oh);
    }
    if c.w == 0 && c.h == 0 {
        (c.w, c.h) = two("sz", "width", "height");
        (c.ow, c.oh) = (c.w, c.h);
    }
    if let Some(f) = n.kid("flip") {
        c.flip = f.b("horizontal") as u32 | (f.b("vertical") as u32) << 1;
    }
    if let Some(r) = n.kid("rotationInfo") {
        (c.angle, c.cx, c.cy) = (r.i("angle") as i16, r.i("centerX"), r.i("centerY"));
    }
    if let Some(r) = n.kid("renderingInfo") {
        c.trans = r.kid("transMatrix").map_or(IDENTITY, matrix);
        c.mats = r.all("scaMatrix").map(matrix).zip(r.all("rotMatrix").map(matrix)).collect();
    }
    c.link = Some(n.s("href").to_string()).filter(|s| !s.is_empty());
    if let Some(l) = n.kid("lineShape") {
        c.line = DrawLine { color: l.color("color"), width: l.i("width"), attr: 0, outline: l.word("outlineStyle", &["NORMAL", "OUTER", "INNER"]) as u8 };
        c.line.set_kind(l.word("style", &w::LINES));
        c.line.attr |= (l.s("endCap") == "FLAT") as u32 * 64;
        let arrow = |k: &str, filled: bool| match l.s(k) {
            "EMPTY_DIAMOND" if filled => 7,
            "EMPTY_CIRCLE" if filled => 8,
            "EMPTY_BOX" if filled => 9,
            s => at(&w::ARROWS, s).unwrap_or(0),
        };
        c.line.set_start(arrow("headStyle", l.b("headfill")));
        c.line.set_end(arrow("tailStyle", l.b("tailfill")));
        c.line.set_start_size(l.word("headSz", &w::SIZES));
        c.line.set_end_size(l.word("tailSz", &w::SIZES));
    }
    c.fill = fill(n.kid("fillBrush"), ctx);
    if let Some(s) = n.kid("shadow") {
        let kind = match s.s("type") { "" | "NONE" => 0, "PARELLEL_LEFTTOP" => 1, "PARELLEL_RIGHTTOP" => 2, "PARELLEL_LEFTBOTTOM" => 3, _ => 4 };
        c.shadow = Shadow { kind, color: s.color("color"), x: s.i("offsetX"), y: s.i("offsetY"), alpha: alpha(s.s("alpha")) };
    }
    if let Some(d) = n.kid("drawText") {
        c.text = Some(Box::new(TextBox { attr: list_attr(d.kid("subList")), pad: pad(d.kid("textMargin")), max: d.i("lastWidth"), name: d.s("name").into(), paras: sub(d, ctx) }));
    }
    let pt = |k: &str| n.kid(k).map_or((0, 0), xy);
    let pts = || n.all("pt").map(xy).collect::<Vec<_>>();
    let bin = |k: &str| ctx.bins.get(k).copied().unwrap_or(0);
    c.geom = match n.tag_name().name() {
        "line" | "connectLine" => Geom::Line { a: pt("startPt"), b: pt("endPt"), attr: n.b("isReverseHV") as u16 },
        "rect" => Geom::Rect { round: n.i("ratio") as u8, pts: ["pt0", "pt1", "pt2", "pt3"].map(pt) },
        "ellipse" => Geom::Ellipse {
            attr: n.b("intervalDirty") as u32 | (n.b("hasArcPr") as u32) << 1 | n.word("arcType", &w::ARC) << 2,
            c: pt("center"), a: pt("ax1"), b: pt("ax2"), s: pt("start1"), e: pt("end1"), s2: pt("start2"), e2: pt("end2"),
        },
        "arc" => Geom::Arc { kind: n.word("type", &w::ARC) as u8, c: pt("center"), a: pt("ax1"), b: pt("ax2") },
        "polygon" => Geom::Polygon(pts()),
        "curve" => {
            let segs: Vec<Node> = n.all("seg").collect();
            let mut p: Vec<(i32, i32)> = segs.first().map(|s| (s.i("x1"), s.i("y1"))).into_iter().collect();
            p.extend(segs.iter().map(|s| (s.i("x2"), s.i("y2"))));
            Geom::Curve(p, segs.iter().map(|s| (s.s("type") == "CURVE") as u8).collect())
        }
        "container" => Geom::Group(n.children().filter(|k| ["pic", "ole", "container", "line", "rect", "ellipse", "arc", "polygon", "curve", "connectLine", "textart"].contains(&k.tag_name().name())).collect::<Vec<_>>().into_iter().map(|k| comp(k, ctx)).collect()),
        "textart" => {
            let q = n.kid("textartPr");
            let g = |k: &str| q.map_or("", |q| q.s(k)).to_string();
            Geom::TextArt(Box::new(TextArt {
                text: n.s("text").into(), font: g("fontName"), style: g("fontStyle"), shape: crate::textart::shape_of(&g("textShape")),
                line_space: q.map_or(120, |q| q.i("lineSpacing")), char_space: q.map_or(100, |q| q.i("charSpacing")), align: q.map_or(0, |q| q.word("align", &["LEFT", "RIGHT", "CENTER", "FULL", "TABLE"])),
            }))
        }
        "chart" => Geom::Ole { bin: 0, w: c.w, h: c.h, attr: 1, line: DrawLine::default(), chart: ctx.charts.get(n.s("chartIDRef")).cloned().map(Box::new) },
        "ole" | "video" => Geom::Ole { bin: bin(n.s("binaryItemIDRef")), w: n.kid("extent").map_or(c.w, |e| e.i("x")), h: n.kid("extent").map_or(c.h, |e| e.i("y")), attr: 1, line: c.line, chart: None },
        _ => {
            let mut p = Picture { pts: n.kid("imgRect").map_or([(0, 0); 4], |r| ["pt0", "pt1", "pt2", "pt3"].map(|k| r.kid(k).map_or((0, 0), xy))), pad: pad(n.kid("inMargin")), ..Default::default() };
            p.crop = n.kid("imgClip").map_or([0; 4], |r| ["left", "top", "right", "bottom"].map(|k| r.i(k)));
            p.size = two("imgDim", "dimwidth", "dimheight");
            (p.line_color, p.line_width, p.line_attr) = (c.line.color, c.line.width, c.line.attr);
            if let Some(m) = n.kid("img") {
                p.bin = bin(m.s("binaryItemIDRef"));
                p.bright = m.i("bright") as i8;
                p.contrast = m.i("contrast") as i8;
                p.effect = m.word("effect", &w::EFFECTS) as u8;
                p.alpha = alpha(m.s("alpha"));
            }
            Geom::Picture(Box::new(p))
        }
    };
    c
}
