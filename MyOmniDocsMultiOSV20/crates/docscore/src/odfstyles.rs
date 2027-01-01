//! Named styles in OpenDocument files: the built-in ones the user changed and the user's own, as common
//! styles of the file, and whole as JSON in an `omd:spec` attribute beside them (see odfx.rs).

use crate::model::*;
use crate::odfx;
use crate::util::{round2, xml_escape as esc, Node};
use std::collections::HashMap;

/// The names the built-in styles have in an OpenDocument file.
pub const NAMES: [(&str, &str); 14] = [
    ("p", "Standard"),
    ("h1", "Heading_20_1"),
    ("h2", "Heading_20_2"),
    ("h3", "Heading_20_3"),
    ("h4", "Heading_20_4"),
    ("h5", "Heading_20_5"),
    ("h6", "Heading_20_6"),
    ("title", "Title"),
    ("subtitle", "Subtitle"),
    ("quote", "Quotations"),
    ("intense", "Intense_20_Quote"),
    ("code", "Preformatted_20_Text"),
    ("caption", "Caption"),
    ("nospacing", "No_20_Spacing"),
];

pub fn name_of(id: &str) -> Option<&'static str> {
    NAMES.iter().find(|n| n.0 == id).map(|n| n.1)
}

/// The space above and below a paragraph of one of the file's styles as it comes.
fn usual_spacing(name: &str) -> (f32, f32) {
    match name {
        s if s.starts_with("Heading") => (12.0, 4.0),
        "Table_20_Contents" | "No_20_Spacing" | "Preformatted_20_Text" => (0.0, 0.0),
        _ => (0.0, 8.0),
    }
}

/// What the writer has to know of the document's named styles.
#[derive(Default)]
pub struct Styles {
    /// The space above and below, by the style's name in the file.
    spacing: HashMap<String, (f32, f32)>,
    own: Vec<String>,
}

impl Styles {
    pub fn of(doc: &Document) -> Styles {
        let mut out = Styles::default();
        for s in &doc.styles {
            let whole = s.with_base(&doc.styles);
            let (file, base) = if s.is_own() { (s.id.clone(), name_of(&root_of(doc, s)).unwrap_or("Standard")) } else { (name_of(&s.id).unwrap_or("Standard").to_string(), name_of(&s.id).unwrap_or("Standard")) };
            let usual = usual_spacing(base);
            out.spacing.insert(file, (whole.space_before.unwrap_or(usual.0), whole.space_after.unwrap_or(usual.1)));
            if s.is_own() {
                out.own.push(s.id.clone());
            }
        }
        out
    }

    /// The style of the file a paragraph or letters of the style `id` have.
    pub fn name(&self, id: &str) -> Option<String> {
        self.own.iter().find(|o| *o == id).cloned().or_else(|| name_of(id).map(String::from))
    }

    pub fn spacing(&self, name: &str) -> (f32, f32) {
        self.spacing.get(name).copied().unwrap_or_else(|| usual_spacing(name))
    }
}

/// The built-in style a style of the user's own builds on in the end.
fn root_of(doc: &Document, s: &StyleSpec) -> String {
    let mut at = s;
    for _ in 0..8 {
        match doc.styles.iter().find(|o| o.id == at.base && o.is_own()) {
            Some(next) => at = next,
            None => break,
        }
    }
    if at.base.is_empty() { "p".into() } else { at.base.clone() }
}

type Props = Vec<(&'static str, String)>;

fn text_props(s: &StyleSpec) -> Props {
    let mut out: Props = Vec::new();
    for (on, names, yes) in [(s.bold, ["fo:font-weight", "style:font-weight-asian"], "bold"), (s.italic, ["fo:font-style", "style:font-style-asian"], "italic")] {
        if let Some(on) = on {
            out.extend(names.map(|n| (n, if on { yes } else { "normal" }.to_string())));
        }
    }
    match s.underline {
        Some(true) => out.extend([("style:text-underline-style", "solid".into()), ("style:text-underline-type", "single".into()), ("style:text-underline-width", "auto".into()), ("style:text-underline-color", "font-color".into())]),
        Some(false) => out.push(("style:text-underline-style", "none".into())),
        None => {}
    }
    if !s.color.is_empty() {
        out.push(("fo:color", s.color.clone()));
    }
    if !s.font.is_empty() {
        out.extend([("style:font-name", esc(&s.font)), ("fo:font-family", format!("'{}'", esc(&s.font))), ("style:font-family-asian", format!("'{}'", esc(&s.font)))]);
    }
    if s.size > 0.0 {
        out.extend(["fo:font-size", "style:font-size-asian"].map(|n| (n, format!("{}pt", round2(s.size)))));
    }
    if s.kind == "char" {
        if !s.shading.is_empty() {
            out.push(("fo:background-color", s.shading.clone()));
        }
        if !s.border.is_empty() {
            out.extend([("fo:border", esc(&s.border)), ("fo:padding", "1pt".into())]);
        }
    }
    out
}

fn para_props(s: &StyleSpec, spacing: (f32, f32)) -> Props {
    let mut out: Props = Vec::new();
    if s.kind == "char" {
        return out;
    }
    match s.align.as_str() {
        "" => {}
        "left" => out.push(("fo:text-align", "start".into())),
        "right" => out.push(("fo:text-align", "end".into())),
        "distribute" | "divide" => out.extend([("fo:text-align", "justify".into()), ("fo:text-align-last", "justify".into())]),
        other => out.push(("fo:text-align", other.into())),
    }
    if s.space_before.is_some() || s.space_after.is_some() {
        out.extend([("fo:margin-top", format!("{}pt", round2(spacing.0))), ("fo:margin-bottom", format!("{}pt", round2(spacing.1)))]);
    }
    if let Some(v) = s.line_height {
        out.push(("fo:line-height", format!("{}%", (v * 100.0).round())));
    }
    if let Some(v) = s.indent_left {
        out.push(("fo:margin-left", format!("{}pt", round2(v))));
    }
    if let Some(v) = s.indent_first {
        out.push(("fo:text-indent", format!("{}pt", round2(v))));
    }
    if !s.shading.is_empty() {
        out.push(("fo:background-color", s.shading.clone()));
    }
    if !s.border.is_empty() {
        out.extend([("fo:border", esc(&s.border)), ("fo:padding", "3pt".into())]);
    }
    out
}

fn attrs(props: &Props) -> String {
    props.iter().map(|(k, v)| format!(r#" {k}="{v}""#)).collect()
}

/// The attributes of the first `<name …/>` in `xml`, as they stand there.
fn attrs_in<'a>(xml: &'a str, name: &str) -> &'a str {
    let Some(at) = xml.find(&format!("<{name}")) else { return "" };
    let rest = &xml[at + name.len() + 1..];
    rest[..rest.find('>').unwrap_or(0)].trim_end_matches('/')
}

/// `old` without the attributes `props` gives anew, and those after them.
fn merged(old: &str, props: &Props) -> String {
    let mut old = old.to_string();
    for (k, _) in props {
        let gone: &[&str] = if *k == "fo:border" { &["fo:border-top", "fo:border-right", "fo:border-bottom", "fo:border-left", "fo:border"] } else { &[*k] };
        for k in gone {
            if let Some(at) = old.find(&format!(" {k}=\"")) {
                let value = at + k.len() + 3;
                if let Some(end) = old[value..].find('"') {
                    old.replace_range(at..value + end + 1, "");
                }
            }
        }
    }
    old + &attrs(props)
}

/// The built-in styles come from Standard here, in the model they do not: what the changed one of the
/// body text (`p`) says is said otherwise in each that has nothing of its own.
fn shield(p: &StyleSpec, styles: &mut String) {
    for name in ["Heading", "Title", "Subtitle", "Quotations", "Intense_20_Quote", "Caption", "Preformatted_20_Text", "No_20_Spacing"] {
        let Some((start, head, end)) = element(styles, name) else { continue };
        let old = &styles[start..end];
        let (para, text) = (attrs_in(old, "style:paragraph-properties"), attrs_in(old, "style:text-properties"));
        let mut add: Props = Vec::new();
        let has = |k: &str| para.contains(&format!(" {k}=\""));
        if !p.align.is_empty() && !has("fo:text-align") {
            add.push(("fo:text-align", "start".into()));
        }
        if p.line_height.is_some() {
            add.push(("fo:line-height", "115%".into()));
        }
        if p.indent_left.is_some() && !has("fo:margin-left") {
            add.push(("fo:margin-left", "0pt".into()));
        }
        if p.indent_first.is_some() {
            add.push(("fo:text-indent", "0pt".into()));
        }
        if !p.shading.is_empty() && !has("fo:background-color") {
            add.push(("fo:background-color", "transparent".into()));
        }
        if p.space_before.is_some() || p.space_after.is_some() {
            let usual = usual_spacing(name);
            add.extend([("fo:margin-top", format!("{}pt", usual.0)), ("fo:margin-bottom", format!("{}pt", usual.1))]);
        }
        let text = if text.is_empty() { String::new() } else { format!("<style:text-properties{text}/>") };
        let new = format!("{}><style:paragraph-properties{}/>{text}</style:style>", styles[start..head].trim_end_matches('/'), merged(para, &add));
        styles.replace_range(start..end, &new);
    }
}

/// Where the style `name` stands in `styles`: its start, the end of its first tag, its end.
fn element(styles: &str, name: &str) -> Option<(usize, usize, usize)> {
    let start = styles.find(&format!(r#"<style:style style:name="{name}""#))?;
    let head = start + styles[start..].find('>')?;
    let end = if styles[..head].ends_with('/') { head + 1 } else { head + styles[head..].find("</style:style>")? + "</style:style>".len() };
    Some((start, head, end))
}

/// The document's styles put into those every file has (`styles`: the contents of `<office:styles>`).
pub fn write(doc: &Document, styles: &mut String) {
    let known = Styles::of(doc);
    if let Some(p) = doc.styles.iter().find(|s| s.id == "p") {
        shield(p, styles);
    }
    for s in doc.styles.iter().filter(|s| !s.is_empty()) {
        let rider = odfx::spec_rider(s);
        let file = match known.name(&s.id) {
            Some(name) => name,
            None => continue,
        };
        let spacing = known.spacing(&file);
        let (para, text) = (para_props(s, spacing), text_props(s));
        if s.is_own() {
            let char = s.kind == "char";
            let link = |what: &str, id: &str| known.name(id).filter(|_| !char).map(|n| format!(r#" style:{what}-style-name="{}""#, esc(&n))).unwrap_or_default();
            let parent = link("parent", if s.base.is_empty() { "p" } else { &s.base });
            let next = link("next", &s.next);
            styles.push_str(&format!(r#"<style:style style:name="{}" style:display-name="{}" style:family="{}"{parent}{next}{rider}>"#, esc(&file), esc(&s.name), if char { "text" } else { "paragraph" }));
            if !char {
                styles.push_str(&format!("<style:paragraph-properties{}/>", attrs(&para)));
            }
            styles.push_str(&format!("<style:text-properties{}/></style:style>", attrs(&text)));
            continue;
        }
        let Some((start, head, end)) = element(styles, &file) else { continue };
        let old = &styles[start..end];
        let new = format!(
            "{}{rider}><style:paragraph-properties{}/><style:text-properties{}/></style:style>",
            styles[start..head].trim_end_matches('/'),
            merged(attrs_in(old, "style:paragraph-properties"), &para),
            merged(attrs_in(old, "style:text-properties"), &text)
        );
        styles.replace_range(start..end, &new);
    }
}

/// The id of a style that stands by itself in the model: a built-in one's, or that of a user's own (None:
/// one of the many the programs bring along, whose look goes onto the text).
pub fn id_of(style: Node, display: &str, mapped: Option<&'static str>) -> Option<String> {
    let attr = |name: &str| crate::util::attr(style, name);
    let common = style.parent().is_some_and(|p| p.tag_name().name() == "styles");
    if !common || !matches!(attr("family"), Some("paragraph" | "text")) {
        return None;
    }
    let text = attr("family") == Some("text");
    if let Some(s) = odfx::ridden_spec(style) {
        return Some(s.id);
    }
    if !text {
        if matches!(attr("name"), Some("Standard" | "Normal")) {
            return Some("p".into());
        }
        if let Some(id) = mapped {
            return Some(id.into());
        }
    }
    // (What programs bring says its class, letters their well-known names.)
    let compact: String = display.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect();
    let brought = ["internetlink", "visitedinternetlink", "footnotesymbol", "endnotesymbol", "footnoteanchor", "endnoteanchor", "footnotereference", "endnotereference", "numberingsymbols", "bulletsymbols", "linenumbering", "linenumber", "pagenumber", "indexlink", "placeholder", "rubies", "maincindexentry", "mainindexentry", "captioncharacters", "dropcaps", "verticalnumberingsymbols", "defaultparagraphfont", "hyperlink", "followedhyperlink", "header", "footer", "heading", "index", "footnotetext", "endnotetext", "annotationtext", "annotationreference", "textbody"];
    if attr("class").is_some() || brought.contains(&compact.as_str()) || compact.is_empty() {
        return None;
    }
    Some(StyleSpec::own_id(display))
}
