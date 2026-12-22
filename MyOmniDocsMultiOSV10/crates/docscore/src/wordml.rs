//! WordprocessingML of what a run can carry beside its plain marks (effects.rs): ruby, enclosed and
//! stacked letters, text effects, content controls; and decorative text (src/ui/wordart.js) as a text
//! box with a warp. Written for export/docx.rs and read back for import/docx.rs, also from files of
//! other programs.

use crate::effects::{self, Effect};
use crate::model::*;
use crate::util::{self, attr, child, child_val, children, descendant, xml_escape as esc, Node};
use serde_json::{json, Value};
use std::fmt::Write;

// ───────────────────────── text effects (w14)

fn num(v: &Value, k: &str, d: f64) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(d)
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn part<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.get(k).filter(|p| p.is_object())
}
fn emu(pt: f64) -> i64 {
    (pt * 12700.0).round() as i64
}

/// A colour; w14:alpha is how much shows through (not how much covers, as a:alpha is).
fn color(c: &str, opacity: f64) -> String {
    let c = util::ooxml_color(&util::normalize_color(c));
    if opacity >= 0.995 {
        format!(r#"<w14:srgbClr w14:val="{c}"/>"#)
    } else {
        format!(r#"<w14:srgbClr w14:val="{c}"><w14:alpha w14:val="{}"/></w14:srgbClr>"#, ((1.0 - opacity) * 100000.0).round())
    }
}

/// The run properties of a look { glow, shadow, reflection, outline, fill } (wordart.js's names), in
/// the order the DOCX layout asks for: they go last in w:rPr.
pub fn look_rpr(look: &Value) -> String {
    let mut out = String::new();
    if let Some(g) = part(look, "glow") {
        let _ = write!(out, r#"<w14:glow w14:rad="{}">{}</w14:glow>"#, emu(num(g, "radius", 4.0)), color(text(g, "color"), num(g, "opacity", 1.0)));
    }
    if let Some(s) = part(look, "shadow") {
        let (dx, dy) = (num(s, "dx", 1.0), num(s, "dy", 1.0));
        let dir = (dy.atan2(dx).to_degrees().rem_euclid(360.0) * 60000.0).round();
        let _ = write!(
            out,
            r#"<w14:shadow w14:blurRad="{}" w14:dist="{}" w14:dir="{dir}" w14:sx="100000" w14:sy="100000" w14:kx="0" w14:ky="0" w14:algn="tl">{}</w14:shadow>"#,
            emu(num(s, "blur", 2.0)),
            emu(dx.hypot(dy)),
            color(text(s, "color"), num(s, "opacity", 1.0))
        );
    }
    if let Some(r) = part(look, "reflection") {
        let _ = write!(
            out,
            r#"<w14:reflection w14:blurRad="6350" w14:stA="{}" w14:stPos="0" w14:endA="300" w14:endPos="{}" w14:dist="{}" w14:dir="5400000" w14:fadeDir="5400000" w14:sx="100000" w14:sy="-100000" w14:kx="0" w14:ky="0" w14:algn="bl"/>"#,
            (num(r, "opacity", 0.4) * 100000.0).round(),
            (num(r, "size", 0.5) * 100000.0).round(),
            emu(num(r, "gap", 1.0))
        );
    }
    if let Some(o) = part(look, "outline") {
        let _ = write!(
            out,
            r#"<w14:textOutline w14:w="{}" w14:cap="flat" w14:cmpd="sng" w14:algn="ctr"><w14:solidFill>{}</w14:solidFill><w14:prstDash w14:val="solid"/><w14:round/></w14:textOutline>"#,
            emu(num(o, "width", 0.75)),
            color(text(o, "color"), 1.0)
        );
    }
    if let Some(f) = part(look, "fill") {
        match text(f, "kind") {
            "none" => out.push_str("<w14:textFill><w14:noFill/></w14:textFill>"),
            "gradient" => {
                let _ = write!(
                    out,
                    r#"<w14:textFill><w14:gradFill><w14:gsLst><w14:gs w14:pos="0">{}</w14:gs><w14:gs w14:pos="100000">{}</w14:gs></w14:gsLst><w14:lin w14:ang="{}" w14:scaled="0"/></w14:gradFill></w14:textFill>"#,
                    color(text(f, "color"), 1.0),
                    color(text(f, "color2"), 1.0),
                    (num(f, "angle", 90.0).rem_euclid(360.0) * 60000.0).round()
                );
            }
            _ => {}
        }
    }
    out
}

/// The same read back. None: the run has none of them.
pub fn read_look(rpr: Node) -> Option<Value> {
    let own = |name: &str| rpr.children().find(|c| c.is_element() && c.tag_name().name() == name && c.tag_name().namespace().is_some_and(|ns| ns.ends_with("/word/2010/wordml")));
    let v = |n: Node, name: &str, d: f64| attr(n, name).and_then(|v| v.parse::<f64>().ok()).unwrap_or(d);
    let pt = |v: f64| (v / 12700.0 * 100.0).round() / 100.0;
    let rgb = |n: Node| -> (String, f64) {
        let alpha = descendant(n, "alpha").map_or(1.0, |a| 1.0 - v(a, "val", 0.0) / 100000.0);
        let c = descendant(n, "srgbClr").and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_default();
        // (A theme colour: the usual one of its name.)
        let c = if c.is_empty() {
            match descendant(n, "schemeClr").and_then(|c| attr(c, "val")).unwrap_or("") {
                "accent1" => "#4472c4",
                "accent2" => "#ed7d31",
                "accent3" => "#a5a5a5",
                "accent4" => "#ffc000",
                "accent5" => "#5b9bd5",
                "accent6" => "#70ad47",
                "bg1" | "lt1" => "#ffffff",
                _ => "#000000",
            }
            .to_string()
        } else {
            c
        };
        (c, (alpha * 100.0).round() / 100.0)
    };
    let mut out = serde_json::Map::new();
    if let Some(g) = own("glow").filter(|g| v(*g, "rad", 0.0) > 0.0) {
        let (c, o) = rgb(g);
        out.insert("glow".into(), json!({ "color": c, "radius": pt(v(g, "rad", 0.0)), "opacity": o }));
    }
    if let Some(s) = own("shadow").filter(|s| s.children().any(|c| c.is_element())) {
        let (c, o) = rgb(s);
        let (dist, dir) = (pt(v(s, "dist", 0.0)), (v(s, "dir", 0.0) / 60000.0).to_radians());
        let r = |x: f64| (x * 100.0).round() / 100.0;
        out.insert("shadow".into(), json!({ "color": c, "opacity": o, "dx": r(dist * dir.cos()), "dy": r(dist * dir.sin()), "blur": pt(v(s, "blurRad", 0.0)) }));
    }
    if let Some(r) = own("reflection") {
        out.insert("reflection".into(), json!({ "opacity": v(r, "stA", 40000.0) / 100000.0, "size": v(r, "endPos", 50000.0) / 100000.0, "gap": pt(v(r, "dist", 0.0)) }));
    }
    if let Some(o) = own("textOutline").filter(|o| child(*o, "noFill").is_none() && v(*o, "w", 9525.0) > 0.0) {
        out.insert("outline".into(), json!({ "color": rgb(o).0, "width": pt(v(o, "w", 9525.0)) }));
    }
    if let Some(f) = own("textFill") {
        if child(f, "noFill").is_some() {
            out.insert("fill".into(), json!({ "kind": "none" }));
        } else if let Some(grad) = child(f, "gradFill") {
            let mut stops: Vec<(f64, String)> = grad.descendants().filter(|n| n.tag_name().name() == "gs").map(|s| (v(s, "pos", 0.0), rgb(s).0)).collect();
            stops.sort_by(|a, b| a.0.total_cmp(&b.0));
            if let (Some(a), Some(z)) = (stops.first(), stops.last()) {
                out.insert("fill".into(), json!({ "kind": "gradient", "color": a.1, "color2": z.1, "angle": child(grad, "lin").map_or(90.0, |l| v(l, "ang", 5400000.0) / 60000.0) }));
            }
        } else if let Some(solid) = child(f, "solidFill") {
            out.insert("fill".into(), json!({ "kind": "solid", "color": rgb(solid).0 }));
        }
    }
    if out.is_empty() { None } else { Some(Value::Object(out)) }
}

/// A run's effects (Marks::effect) as run properties.
pub fn effect_rpr(effect: &str) -> String {
    let e = Effect::parse(effect);
    let mut look = serde_json::Map::new();
    if let Some((c, w)) = e.outline {
        look.insert("outline".into(), json!({ "color": c, "width": w }));
    }
    if let Some((c, x, y, b)) = e.shadow {
        look.insert("shadow".into(), json!({ "color": c, "dx": x, "dy": y, "blur": b }));
    }
    if let Some((c, r)) = e.glow {
        look.insert("glow".into(), json!({ "color": c, "radius": r }));
    }
    look_rpr(&Value::Object(look))
}

/// Raised or cut-in letters as the run's old switches ("" none).
pub fn relief_rpr(effect: &str) -> &'static str {
    if effect.is_empty() {
        return "";
    }
    match Effect::parse(effect).relief.as_str() {
        "emboss" => "<w:emboss/>",
        "engrave" => "<w:imprint/>",
        _ => "",
    }
}

pub fn read_effect(rpr: Node) -> String {
    let mut e = Effect::default();
    if let Some(look) = read_look(rpr) {
        let r = |v: f64| util::round2(v as f32);
        e.outline = part(&look, "outline").map(|o| (text(o, "color").to_string(), r(num(o, "width", 0.75))));
        e.shadow = part(&look, "shadow").map(|s| (text(s, "color").to_string(), r(num(s, "dx", 1.0)), r(num(s, "dy", 1.0)), r(num(s, "blur", 2.0))));
        e.glow = part(&look, "glow").map(|g| (text(g, "color").to_string(), r(num(g, "radius", 4.0))));
    }
    // The older switches: outline letters, a shadow.
    let old = |name: &str| rpr.children().any(|c| c.tag_name().name() == name && !c.tag_name().namespace().is_some_and(|ns| ns.ends_with("/wordml")) && !matches!(attr(c, "val"), Some("0" | "false" | "off")));
    if e.outline.is_none() && old("outline") {
        e.outline = Some(("#000000".into(), 0.5));
    }
    if e.shadow.is_none() && old("shadow") {
        e.shadow = Some(("#808080".into(), 1.0, 1.0, 0.0));
    }
    if old("emboss") {
        e.relief = "emboss".into();
    } else if old("imprint") {
        e.relief = "engrave".into();
    }
    e.text()
}

// ───────────────────────── ruby, enclosed and stacked letters

/// The run with its ruby: `run` is its w:r, `rpr` its properties, `size` the letters' (pt).
pub fn ruby(m: &Marks, run: &str, rpr: &str, size: f32) -> String {
    let half = (size * 2.0).round().max(2.0);
    let small = (half / 2.0).round().max(2.0);
    // (the DOCX layout has ruby above only. A w:dirty that is off says nothing to it and keeps "below" for us.)
    let under = if m.ruby_under { r#"<w:dirty w:val="0"/>"# } else { "" };
    format!(
        r#"<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val="center"/><w:hps w:val="{small}"/><w:hpsRaise w:val="{}"/><w:hpsBaseText w:val="{half}"/><w:lid w:val="ko-KR"/>{under}</w:rubyPr><w:rt><w:r><w:rPr>{}<w:sz w:val="{small}"/><w:szCs w:val="{small}"/></w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:rt><w:rubyBase>{run}</w:rubyBase></w:ruby></w:r>"#,
        (half * 0.9).round(),
        only_font(rpr),
        esc(&m.ruby)
    )
}

/// Only the font of run properties (the ruby has a size of its own).
fn only_font(rpr: &str) -> &str {
    rpr.find("<w:rFonts").and_then(|a| rpr[a..].find("/>").map(|z| &rpr[a..a + z + 2])).unwrap_or("")
}

/// Enclosed or stacked letters: an EQ field (its instruction draws them).
pub fn enclosed(m: &Marks, letters: &str, rpr: &str) -> String {
    let pr = if rpr.is_empty() { String::new() } else { format!("<w:rPr>{rpr}</w:rPr>") };
    let mut items: Vec<String> = shape_sign(&m.enclose).map(|c| c.to_string()).into_iter().collect();
    if m.stack {
        items.extend(letters.chars().filter(|c| !c.is_whitespace()).map(|c| c.to_string()));
    } else {
        items.push(letters.to_string());
    }
    let list = items.iter().map(|i| i.replace('\\', r"\\").replace(',', r"\,").replace('(', r"\(").replace(')', r"\)")).collect::<Vec<_>>().join(",");
    format!(
        r#"<w:r>{pr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>{pr}<w:instrText xml:space="preserve"> eq \o{}({}) </w:instrText></w:r><w:r>{pr}<w:fldChar w:fldCharType="end"/></w:r>"#,
        if m.enclose.is_empty() { "" } else { r"\ac" },
        esc(&list)
    )
}

const SIGNS: [(&str, char); 8] = [("circle", '○'), ("square", '□'), ("triangle", '△'), ("diamond", '◇'), ("circleFill", '●'), ("squareFill", '■'), ("triangleFill", '▲'), ("diamondFill", '◆')];

/// The sign that stands for a shape.
pub fn shape_sign(shape: &str) -> Option<char> {
    SIGNS.iter().find(|(id, _)| *id == shape).map(|(_, c)| *c)
}

pub fn shape_of_sign(sign: char) -> Option<&'static str> {
    let same = match sign {
        '〇' | '◯' => '○',
        '◻' | '▢' => '□',
        '⬤' => '●',
        other => other,
    };
    SIGNS.iter().find(|(_, c)| *c == same).map(|(id, _)| *id)
}

/// An EQ \o field's letters: (the shape or "", stacked, the letters). None: another instruction.
pub fn read_enclosed(instr: &str) -> Option<(String, bool, String)> {
    let instr = instr.trim().trim_start_matches('\u{1}').trim();
    let rest = instr.strip_prefix("eq").or_else(|| instr.strip_prefix("EQ"))?.trim_start();
    if !rest.to_ascii_lowercase().starts_with(r"\o") {
        return None;
    }
    let open = rest.find('(')?;
    let close = rest.rfind(')')?;
    let mut items = vec![String::new()];
    let mut chars = rest.get(open + 1..close)?.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => items.last_mut()?.extend(chars.next()),
            ',' | ';' => items.push(String::new()),
            '\u{2}' | '\u{3}' => return None,
            _ => items.last_mut()?.push(c),
        }
    }
    let mut items: Vec<String> = items.into_iter().map(|i| i.trim().to_string()).filter(|i| !i.is_empty()).collect();
    if items.len() < 2 {
        return None;
    }
    let sign = |i: &String| {
        let mut c = i.chars();
        c.next().filter(|_| c.next().is_none()).and_then(shape_of_sign)
    };
    let shape = match sign(&items[0]) {
        Some(s) => {
            items.remove(0);
            s
        }
        None => match sign(items.last()?) {
            Some(s) => {
                items.pop();
                s
            }
            None => "",
        },
    };
    let stack = items.len() > 1 || shape.is_empty();
    Some((shape.to_string(), stack, items.concat()))
}

// ───────────────────────── content controls

/// A control's number for w:id (its own id when it is one).
fn control_number(c: &Control) -> i64 {
    c.id.parse::<i64>().ok().filter(|n| i32::try_from(*n).is_ok()).unwrap_or_else(|| {
        let mut h: u32 = 2166136261;
        for b in c.id.bytes() {
            h = (h ^ b as u32).wrapping_mul(16777619);
        }
        (h & 0x3FFF_FFFF) as i64 + 1
    })
}

/// The name of a control's prompt in the glossary part.
pub fn prompt_name(prompt: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in prompt.bytes() {
        h = (h ^ b as u64).wrapping_mul(0x100000001b3);
    }
    format!("{h:016X}")
}

/// The start of a content control up to its contents; the end is CONTROL_END. `value`: its text.
pub fn control_start(c: &Control, value: &str) -> String {
    let mut pr = String::new();
    if !c.title.is_empty() {
        let _ = write!(pr, r#"<w:alias w:val="{}"/>"#, esc(&c.title));
    }
    if !c.tag.is_empty() {
        let _ = write!(pr, r#"<w:tag w:val="{}"/>"#, esc(&c.tag));
    }
    let _ = write!(pr, r#"<w:id w:val="{}"/>"#, control_number(c));
    match (c.lock_delete, c.lock_edit) {
        (true, true) => pr.push_str(r#"<w:lock w:val="sdtContentLocked"/>"#),
        (true, false) => pr.push_str(r#"<w:lock w:val="sdtLocked"/>"#),
        (false, true) => pr.push_str(r#"<w:lock w:val="contentLocked"/>"#),
        _ => {}
    }
    if !c.prompt.is_empty() && c.kind != "checkbox" {
        let _ = write!(pr, r#"<w:placeholder><w:docPart w:val="{}"/></w:placeholder>"#, prompt_name(&c.prompt));
    }
    if c.empty {
        pr.push_str("<w:showingPlcHdr/>");
    }
    let items = || c.items.iter().map(|i| format!(r#"<w:listItem w:displayText="{0}" w:value="{0}"/>"#, esc(i))).collect::<String>();
    match c.kind.as_str() {
        "checkbox" => {
            let _ = write!(
                pr,
                r#"<w14:checkbox><w14:checked w14:val="{}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox>"#,
                c.checked as u8
            );
        }
        "dropdown" => {
            let _ = write!(pr, "<w:dropDownList>{}</w:dropDownList>", items());
        }
        "combo" => {
            let _ = write!(pr, "<w:comboBox>{}</w:comboBox>", items());
        }
        "date" => {
            let full = iso_date(value).filter(|_| !c.empty).map(|d| format!(r#" w:fullDate="{d}T00:00:00Z""#)).unwrap_or_default();
            let format = if c.format.is_empty() { "yyyy-MM-dd" } else { &c.format };
            let _ = write!(pr, r#"<w:date{full}><w:dateFormat w:val="{}"/><w:lid w:val="ko-KR"/><w:storeMappedDataAs w:val="dateTime"/><w:calendar w:val="gregorian"/></w:date>"#, esc(format));
        }
        "rich" => {}
        _ => pr.push_str("<w:text/>"),
    }
    format!("<w:sdt><w:sdtPr>{pr}</w:sdtPr><w:sdtContent>")
}

pub const CONTROL_END: &str = "</w:sdtContent></w:sdt>";

/// The start of an older form field up to its result (FORMTEXT, FORMCHECKBOX, FORMDROPDOWN); the end is
/// FORM_END. `value`: its text. A check box has no result: its runs are left out.
pub fn form_field_start(c: &Control, value: &str) -> String {
    let mut ff = String::new();
    let name: String = c.title.chars().filter(|ch| !ch.is_whitespace()).take(20).collect();
    let _ = write!(ff, r#"<w:name w:val="{}"/><w:enabled/><w:calcOnExit w:val="0"/>"#, esc(&name));
    if !c.prompt.is_empty() {
        let _ = write!(ff, r#"<w:helpText w:type="text" w:val="{}"/>"#, esc(&c.prompt));
    }
    let instr = match c.kind.as_str() {
        "checkbox" => {
            let size = if c.size > 0.0 { format!(r#"<w:size w:val="{}"/>"#, (c.size * 2.0).round() as u32) } else { "<w:sizeAuto/>".into() };
            let _ = write!(ff, r#"<w:checkBox>{size}<w:default w:val="{}"/><w:checked w:val="{}"/></w:checkBox>"#, u8::from(c.default_checked), u8::from(c.checked));
            "FORMCHECKBOX"
        }
        "dropdown" | "combo" => {
            let at = c.items.iter().position(|i| i == value).unwrap_or(0);
            let entries: String = c.items.iter().take(25).map(|i| format!(r#"<w:listEntry w:val="{}"/>"#, esc(i))).collect();
            let _ = write!(ff, r#"<w:ddList><w:result w:val="{at}"/><w:default w:val="0"/>{entries}</w:ddList>"#);
            "FORMDROPDOWN"
        }
        _ => {
            let kind = if c.kind == "date" { "date" } else if c.text_type.is_empty() { "regular" } else { c.text_type.as_str() };
            let mut input = format!(r#"<w:type w:val="{kind}"/>"#);
            if !c.default_text.is_empty() {
                let _ = write!(input, r#"<w:default w:val="{}"/>"#, esc(&c.default_text));
            }
            if c.max_len > 0 {
                let _ = write!(input, r#"<w:maxLength w:val="{}"/>"#, c.max_len);
            }
            if !c.format.is_empty() {
                let _ = write!(input, r#"<w:format w:val="{}"/>"#, esc(&c.format));
            }
            let _ = write!(ff, "<w:textInput>{input}</w:textInput>");
            "FORMTEXT"
        }
    };
    let result = if c.kind == "checkbox" { String::new() } else { r#"<w:r><w:fldChar w:fldCharType="separate"/></w:r>"#.to_string() };
    format!(r#"<w:r><w:fldChar w:fldCharType="begin"><w:ffData>{ff}</w:ffData></w:fldChar></w:r><w:r><w:instrText xml:space="preserve"> {instr} </w:instrText></w:r>{result}"#)
}

pub const FORM_END: &str = r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#;

/// The date in text with year, month and day as numbers in that order ("2026-12-19", "2026년 12월 19일").
pub fn iso_date(value: &str) -> Option<String> {
    let n: Vec<u32> = value.split(|c: char| !c.is_ascii_digit()).filter_map(|p| p.parse().ok()).collect();
    match n.as_slice() {
        [y, m, d, ..] if *y > 999 && (1..=12).contains(m) && (1..=31).contains(d) => Some(format!("{y:04}-{m:02}-{d:02}")),
        _ => None,
    }
}

/// The glossary part with the controls' prompts (the DOCX layout shows them again when a control is emptied).
pub fn glossary_xml(prompts: &[String], ns: &str) -> String {
    let mut parts = String::new();
    for p in prompts {
        let name = prompt_name(p);
        let _ = write!(
            parts,
            r#"<w:docPart><w:docPartPr><w:name w:val="{name}"/><w:category><w:name w:val="General"/><w:gallery w:val="placeholder"/></w:category><w:types><w:type w:val="bbPlcHdr"/></w:types><w:behaviors><w:behavior w:val="content"/></w:behaviors><w:guid w:val="{{{}-{}-4{}-8{}-{}}}"/></w:docPartPr><w:docPartBody><w:p><w:r><w:rPr><w:color w:val="808080"/></w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:p></w:docPartBody></w:docPart>"#,
            &name[..8],
            &name[8..12],
            &name[12..15],
            &name[..3],
            &name[4..],
            esc(p)
        );
    }
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:glossaryDocument {ns}><w:docParts>{parts}</w:docParts></w:glossaryDocument>"#)
}

/// The prompts by name of a glossary part.
pub fn read_glossary(xml: &str) -> Vec<(String, String)> {
    let Ok(xml) = util::parse_xml(xml) else { return Vec::new() };
    xml.descendants()
        .filter(|n| n.tag_name().name() == "docPart" && child(*n, "docPartBody").is_some())
        .filter_map(|p| {
            let name = child(p, "docPartPr").and_then(|pr| child_val(pr, "name"))?.to_string();
            let body = child(p, "docPartBody")?;
            Some((name, body.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect::<String>()))
        })
        .collect()
}

/// The control a w:sdtPr describes. None: not one to fill in (a gallery, a picture, a group …).
pub fn read_control(pr: Node, prompts: &[(String, String)]) -> Option<Control> {
    if ["docPartObj", "docPartList", "picture", "citation", "bibliography", "equation", "group"].iter().any(|n| child(pr, n).is_some()) {
        return None;
    }
    let mut c = Control { id: child_val(pr, "id").unwrap_or("").to_string(), title: child_val(pr, "alias").unwrap_or("").into(), tag: child_val(pr, "tag").unwrap_or("").into(), ..Default::default() };
    let lock = child_val(pr, "lock").unwrap_or("");
    c.lock_delete = matches!(lock, "sdtLocked" | "sdtContentLocked");
    c.lock_edit = matches!(lock, "contentLocked" | "sdtContentLocked");
    c.empty = util::on_off(pr, "showingPlcHdr") == Some(true);
    if let Some(name) = child(pr, "placeholder").and_then(|p| child_val(p, "docPart")) {
        c.prompt = prompts.iter().find(|(n, _)| n == name).map(|(_, p)| p.clone()).unwrap_or_default();
    }
    let items = |n: Node| children(n, "listItem").filter_map(|i| attr(i, "displayText").or_else(|| attr(i, "value"))).map(String::from).collect::<Vec<_>>();
    if let Some(n) = child(pr, "checkbox") {
        c.kind = "checkbox".into();
        c.checked = matches!(child_val(n, "checked"), Some("1" | "true" | "on"));
        c.empty = false;
    } else if let Some(n) = child(pr, "dropDownList") {
        c.kind = "dropdown".into();
        c.items = items(n);
    } else if let Some(n) = child(pr, "comboBox") {
        c.kind = "combo".into();
        c.items = items(n);
    } else if let Some(n) = child(pr, "date") {
        c.kind = "date".into();
        c.format = child_val(n, "dateFormat").unwrap_or("").into();
    } else if child(pr, "text").is_some() {
        c.kind = "text".into();
    } else {
        c.kind = "rich".into();
        // A plain wrapper with nothing to say (some programs wrap runs of text in one): not a field.
        if c.title.is_empty() && c.tag.is_empty() && c.prompt.is_empty() && !c.empty && lock.is_empty() && child(pr, "richText").is_none() {
            return None;
        }
    }
    Some(c)
}

/// The control of an older form field (w:ffData): text, check box or drop-down.
pub fn read_form_field(ff: Node) -> Control {
    let title = child_val(ff, "name").unwrap_or("").to_string();
    let mut c = Control { title, prompt: child_val(ff, "helpText").or_else(|| child_val(ff, "statusText")).unwrap_or("").into(), legacy: true, ..Default::default() };
    if let Some(b) = child(ff, "checkBox") {
        c.kind = "checkbox".into();
        c.default_checked = util::on_off(b, "default").unwrap_or(false);
        c.checked = util::on_off(b, "checked").unwrap_or(c.default_checked);
        // (Half points.)
        c.size = child_val(b, "size").and_then(|v| v.parse::<f32>().ok()).map_or(0.0, |v| v / 2.0);
    } else if let Some(d) = child(ff, "ddList") {
        c.kind = "dropdown".into();
        c.items = children(d, "listEntry").filter_map(|e| attr(e, "val")).map(String::from).collect();
    } else {
        let input = child(ff, "textInput");
        let kind = input.and_then(|i| child_val(i, "type")).unwrap_or("regular");
        c.kind = if kind == "date" { "date".into() } else { "text".into() };
        c.format = input.and_then(|i| child_val(i, "format")).unwrap_or("").into();
        c.text_type = if matches!(kind, "number" | "currentDate" | "currentTime" | "calculated") { kind.into() } else { String::new() };
        c.max_len = input.and_then(|i| child_val(i, "maxLength")).and_then(|v| v.parse().ok()).unwrap_or(0);
        c.default_text = input.and_then(|i| child_val(i, "default")).unwrap_or("").into();
    }
    c
}

/// The entry a drop-down form field shows (its result is not in the text).
pub fn form_choice(ff: Node) -> String {
    let Some(d) = child(ff, "ddList") else { return String::new() };
    let at = child_val(d, "result").or_else(|| child_val(d, "default")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
    children(d, "listEntry").nth(at).and_then(|e| attr(e, "val")).unwrap_or("").to_string()
}

/// Puts the control on the text read into `list` from `from` on; a control without text shows its prompt.
pub fn apply_control(mut c: Control, list: &mut Vec<Inline>, from: usize, seen: &mut Vec<String>, marks: &Marks) {
    close(list, from);
    let from = from.min(list.len());
    let mut n = 1000 + seen.len();
    while c.id.is_empty() || seen.contains(&c.id) {
        n += 1;
        c.id = n.to_string();
    }
    seen.push(c.id.clone());
    let run = |text: String, c: Control| Inline::Text(TextRun { text, marks: Marks { control: Some(Box::new(c)), ..marks.clone() } });
    let shown: String = list[from..].iter().filter_map(|i| if let Inline::Text(t) = i { Some(t.text.as_str()) } else { None }).collect();
    if c.kind == "checkbox" {
        c.checked |= shown.contains(['☒', '☑', '✓', '✔']);
        list.truncate(from);
        list.push(run(effects::check_mark(c.checked).to_string(), c));
        return;
    }
    if shown.trim().is_empty() {
        list.truncate(from);
        c.empty = true;
        if c.prompt.is_empty() {
            c.prompt = "□□□□".into();
        }
        list.push(run(c.prompt.clone(), c));
        return;
    }
    if c.empty && c.prompt.is_empty() {
        c.prompt = shown;
    }
    for i in &mut list[from..] {
        if let Inline::Text(t) = i {
            // (The grey of a prompt is the control's, not the text's.)
            if c.empty {
                t.marks.color = String::new();
            }
            t.marks.control = Some(Box::new(c.clone()));
        }
    }
}

/// A run of no text that text read next is not joined with: where a control or a ruby's word starts.
fn fence() -> Inline {
    Inline::Text(TextRun { text: String::new(), marks: Marks { spacing: 0.0001, ..Default::default() } })
}

/// Starts a range (a control, the word under a ruby): where it starts. `close` or `apply_control` ends it.
pub fn open(list: &mut Vec<Inline>) -> usize {
    list.push(fence());
    list.len() - 1
}

pub fn close(list: &mut Vec<Inline>, from: usize) {
    if list.get(from) == Some(&fence()) {
        list.remove(from);
    }
}

// ───────────────────────── decorative text

/// Our warps and the preset text warps of DrawingML.
pub const WARPS: [(&str, &str); 28] = [
    ("none", "textNoShape"),
    ("archUp", "textArchUp"),
    ("archDown", "textArchDown"),
    ("circle", "textCircle"),
    ("curveUp", "textCurveUp"),
    ("curveDown", "textCurveDown"),
    ("wave1", "textWave1"),
    ("wave2", "textWave2"),
    ("doubleWave", "textDoubleWave1"),
    ("inflate", "textInflate"),
    ("deflate", "textDeflate"),
    ("inflateTop", "textInflateTop"),
    ("inflateBottom", "textInflateBottom"),
    ("deflateTop", "textDeflateTop"),
    ("deflateBottom", "textDeflateBottom"),
    ("triangle", "textTriangle"),
    ("triangleInverted", "textTriangleInverted"),
    ("chevron", "textChevron"),
    ("chevronInverted", "textChevronInverted"),
    ("slantUp", "textSlantUp"),
    ("slantDown", "textSlantDown"),
    ("fadeRight", "textFadeRight"),
    ("fadeLeft", "textFadeLeft"),
    ("fadeUp", "textFadeUp"),
    ("fadeDown", "textFadeDown"),
    ("stop", "textStop"),
    ("canUp", "textCanUp"),
    ("canDown", "textCanDown"),
];

pub const URI_SHAPE: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
const KEEP: &str = "myomnidocs-art:";

/// The art as a text box with a warp, `w` × `h` EMU (its exact data rides along in a comment).
pub fn art_docx(art: &Value, w: i64, h: i64) -> String {
    use base64::Engine;
    let keep = base64::engine::general_purpose::STANDARD.encode(art.to_string());
    let warp = WARPS.iter().find(|w| w.0 == text(art, "warp")).map_or("textNoShape", |w| w.1);
    let jc = match text(art, "align") {
        "left" => "left",
        "right" => "right",
        _ => "center",
    };
    let on = |k: &str, d: bool| art.get(k).and_then(Value::as_bool).unwrap_or(d);
    let mut rpr = String::new();
    if !text(art, "font").is_empty() {
        let _ = write!(rpr, r#"<w:rFonts w:ascii="{f}" w:hAnsi="{f}" w:eastAsia="{f}" w:cs="{f}"/>"#, f = esc(text(art, "font")));
    }
    if on("bold", true) {
        rpr.push_str("<w:b/><w:bCs/>");
    }
    if on("italic", false) {
        rpr.push_str("<w:i/><w:iCs/>");
    }
    let solid = part(art, "fill").map(|f| text(f, "color")).filter(|c| !c.is_empty()).unwrap_or("#2f5496");
    let _ = write!(rpr, r#"<w:color w:val="{}"/>"#, util::ooxml_color(solid));
    let spacing = num(art, "spacing", 0.0);
    if spacing != 0.0 {
        let _ = write!(rpr, r#"<w:spacing w:val="{}"/>"#, (spacing * 20.0).round());
    }
    let half = (num(art, "size", 40.0) * 2.0).round();
    let _ = write!(rpr, r#"<w:sz w:val="{half}"/><w:szCs w:val="{half}"/>{}"#, look_rpr(art));
    let lines: String = text(art, "text")
        .split('\n')
        .map(|l| format!(r#"<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="{jc}"/></w:pPr><w:r><w:rPr>{rpr}</w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#, esc(l)))
        .collect();
    format!(
        r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="{URI_SHAPE}"><wps:wsp><!--{KEEP}{keep}--><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent>{lines}</w:txbxContent></wps:txbx><wps:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:prstTxWarp prst="{warp}"><a:avLst/></a:prstTxWarp><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>"#
    )
}

/// A text box with a warp, or whose letters have a fill or reflection of this kind, as decorative text.
pub fn read_art(data: Node) -> Option<Value> {
    use base64::Engine;
    if let Some(kept) = data.descendants().filter(|n| n.is_comment()).find_map(|n| n.text()?.strip_prefix(KEEP)) {
        let bytes = base64::engine::general_purpose::STANDARD.decode(kept.trim()).ok()?;
        return serde_json::from_slice(&bytes).ok();
    }
    let sp = descendant(data, "wsp")?;
    let content = descendant(sp, "txbxContent")?;
    let preset = descendant(sp, "prstTxWarp").and_then(|w| attr(w, "prst")).unwrap_or("textNoShape");
    let warp = WARPS.iter().find(|w| w.1 == preset).map_or("wave1", |w| w.0);
    let first = content.descendants().find(|n| n.tag_name().name() == "r" && child(*n, "t").is_some());
    let rpr = first.and_then(|r| child(r, "rPr"));
    let look = rpr.and_then(read_look);
    if warp == "none" && look.as_ref().and_then(|l| part(l, "fill").or_else(|| part(l, "reflection"))).is_none() {
        return None;
    }
    let lines: Vec<String> = children(content, "p").map(|p| p.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect::<String>()).collect();
    let mut art = look.unwrap_or_else(|| json!({}));
    let o = art.as_object_mut()?;
    for k in ["outline", "shadow", "glow", "reflection"] {
        o.entry(k).or_insert(Value::Null);
    }
    let plain = rpr.and_then(|r| child_val(r, "color")).map(util::normalize_color).filter(|c| !c.is_empty()).unwrap_or_else(|| "#000000".into());
    o.entry("fill").or_insert_with(|| json!({ "kind": "solid", "color": plain }));
    o.insert("text".into(), json!(lines.join("\n").trim_end()));
    o.insert("warp".into(), json!(warp));
    o.insert("font".into(), json!(rpr.and_then(|r| child(r, "rFonts")).and_then(|f| attr(f, "ascii").or_else(|| attr(f, "eastAsia"))).unwrap_or("")));
    o.insert("size".into(), json!(rpr.and_then(|r| child_val(r, "sz")).and_then(|v| v.parse::<f64>().ok()).map_or(36.0, |v| v / 2.0)));
    o.insert("bold".into(), json!(rpr.and_then(|r| util::on_off(r, "b")).unwrap_or(false)));
    o.insert("italic".into(), json!(rpr.and_then(|r| util::on_off(r, "i")).unwrap_or(false)));
    let align = children(content, "p").next().and_then(|p| child(p, "pPr")).and_then(|p| child_val(p, "jc")).unwrap_or("center");
    o.insert("align".into(), json!(match align { "left" | "start" => "left", "right" | "end" => "right", _ => "center" }));
    Some(art)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eq_fields_read_back() {
        let m = Marks { enclose: "circle".into(), ..Default::default() };
        let xml = enclosed(&m, "주", "");
        assert!(xml.contains(r"eq \o\ac(○,주)"), "{xml}");
        assert_eq!(read_enclosed(r" eq \o\ac(○,주) "), Some(("circle".into(), false, "주".into())));
        assert_eq!(read_enclosed(r"EQ \o(가,나)"), Some(("".into(), true, "가나".into())));
        assert_eq!(read_enclosed(r" eq \f(1,2)"), None);
    }

    #[test]
    fn dates_are_found_in_text() {
        assert_eq!(iso_date("2026년 2월 3일").as_deref(), Some("2026-02-03"));
        assert_eq!(iso_date("soon"), None);
    }
}
