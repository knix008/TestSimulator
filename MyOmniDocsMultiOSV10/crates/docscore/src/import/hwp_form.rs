//! Form fields (buttons, boxes to tick, lists, fields to fill in) and decorative text of the HWP
//! family as things the page shows.

use super::hwp_object::RawLine;
use crate::drawx::{r2, ArtX, FormX, GeoX, ObjX};
use crate::model::*;
use crate::objx::ImageX;
use crate::util::html_escape;
use serde_json::{Map, Value};

/// The words a form field shows.
pub fn words(form: &FormX) -> String {
    match form.kind.as_str() {
        "check" => format!("{} {}", if form.on { '☑' } else { '☐' }, form.label),
        "radio" => format!("{} {}", if form.on { '◉' } else { '○' }, form.label),
        "combo" => format!("{} ▾", form.text),
        // A list box: its items a line each, those chosen marked.
        "list" => {
            let chosen: Vec<&str> = form.text.lines().collect();
            form.items.iter().map(|i| format!("{} {i}", if chosen.contains(&i.as_str()) { '▸' } else { '▹' })).collect::<Vec<_>>().join("\n")
        }
        "edit" => form.text.clone(),
        _ => form.label.clone(),
    }
    .trim()
    .to_string()
}

/// A form field as a shape.
pub fn shape(form: FormX, (w, h): (f64, f64), mut fx: ImageX, mut obj: ObjX) -> Shape {
    let boxed = !matches!(form.kind.as_str(), "check" | "radio");
    let size = (h * 0.62).clamp(6.0, 10.0);
    let mut marks = form.letters.clone().unwrap_or_else(|| Marks { size: r2(size) as f32, ..Default::default() });
    marks.color = if form.ink == "#000000" { String::new() } else { form.ink.clone() };
    let mut p = Paragraph { align: if form.kind == "button" { "center" } else { "" }.into(), space_before: Some(0.0), space_after: Some(0.0), line_height: Some(1.0), ..Default::default() };
    p.style = "p".into();
    let text = words(&form);
    for (i, line) in text.split('\n').enumerate().filter(|_| !text.is_empty()) {
        if i > 0 {
            p.inlines.push(Inline::Break);
        }
        p.inlines.push(Inline::Text(TextRun { text: line.to_string(), marks: marks.clone() }));
    }
    (obj.pad, obj.valign) = (vec![0.0, 2.0, 0.0, 2.0], if form.kind == "list" { "top" } else { "middle" }.into());
    obj.geo = Some(GeoX { kind: "rect".into(), ..Default::default() });
    let fill = if !form.paper.is_empty() {
        form.paper.clone()
    } else if form.kind == "button" {
        "#e6e6e6".into()
    } else {
        String::new()
    };
    obj.form = Some(form);
    fx.obj = Some(Box::new(obj));
    Shape {
        kind: "textbox".into(),
        width: w as f32,
        height: h as f32,
        fill,
        stroke: if boxed { "#808080".into() } else { String::new() },
        stroke_width: if boxed { 0.5 } else { 0.0 },
        text,
        fx,
        blocks: vec![Block::Paragraph(p)],
        ..Default::default()
    }
}

/// The binary format's property line ("Name:type:length:value …", a set's value holding more of them) as data.
pub fn properties(text: &str) -> Value {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Map::new();
    let mut i = 0;
    let until = |from: usize, sign: char| (from..chars.len()).find(|k| chars[*k] == sign);
    while i < chars.len() {
        if chars[i] == ' ' {
            i += 1;
            continue;
        }
        let Some(a) = until(i, ':') else { break };
        let Some(b) = until(a + 1, ':') else { break };
        let name: String = chars[i..a].iter().collect();
        let kind: String = chars[a + 1..b].iter().collect();
        // (A set and a text say how long they are.)
        if kind == "set" || kind == "wstring" {
            let Some(c) = until(b + 1, ':') else { break };
            let len: usize = chars[b + 1..c].iter().collect::<String>().parse().unwrap_or(0);
            let end = (c + 1 + len).min(chars.len());
            let value: String = chars[c + 1..end].iter().collect();
            out.insert(name, if kind == "set" { properties(&value) } else { Value::String(value) });
            i = end;
        } else {
            let end = until(b + 1, ' ').unwrap_or(chars.len());
            let value: String = chars[b + 1..end].iter().collect();
            out.insert(name, match kind.as_str() {
                "int" => value.parse::<i64>().map(Value::from).unwrap_or(Value::String(value)),
                "bool" => Value::Bool(value != "0"),
                _ => Value::String(value),
            });
            i = end;
        }
    }
    Value::Object(out)
}

/// And back.
pub fn property_line(value: &Value) -> String {
    let Value::Object(map) = value else { return String::new() };
    map.iter()
        .map(|(k, v)| match v {
            Value::Object(_) => {
                let inner = property_line(v);
                format!("{k}:set:{}:{inner}", inner.chars().count())
            }
            Value::Bool(b) => format!("{k}:bool:{}", i32::from(*b)),
            Value::Number(n) => format!("{k}:int:{n}"),
            Value::String(s) => format!("{k}:wstring:{}:{s}", s.chars().count()),
            _ => String::new(),
        })
        .map(|s| s + " ")
        .collect()
}

/// A property in both formats: the package's attribute, the binary format's set and name, the package's words
/// for its numbers (none: a number; "01": on or off; "\"": a text), what it is where nothing is said.
type Same = (&'static str, &'static str, &'static str, &'static [&'static str], &'static str);
const ON: &[&str] = &["01"];
const TEXT: &[&str] = &["\""];
pub const COMMON: &[Same] = &[
    ("groupName", "CommonSet", "GroupName", TEXT, ""),
    ("tabStop", "CommonSet", "TabStop", ON, "1"),
    ("editable", "CommonSet", "Editable", ON, "1"),
    ("tabOrder", "CommonSet", "TabOrder", &[], "0"),
    ("borderTypeIDRef", "CommonSet", "BorderType", &[], ""),
    ("drawFrame", "CommonSet", "DrawFrame", ON, "1"),
    ("printable", "CommonSet", "Printable", ON, "1"),
    ("command", "CommonSet", "Command", TEXT, ""),
];
pub const LETTERS: &[Same] = &[("followContext", "CharShapeSet", "FollowContext", ON, "0"), ("autoSz", "CharShapeSet", "AutoSize", ON, "0"), ("wordWrap", "CharShapeSet", "WordWrap", ON, "0")];

/// The properties only this kind of field has.
pub fn same_of(kind: &str) -> &'static [Same] {
    match kind {
        "button" | "check" | "radio" => &[
            ("radioGroupName", "ButtonSet", "RadioGroupName", TEXT, ""),
            ("triState", "ButtonSet", "TriState", ON, "0"),
            ("backStyle", "ButtonSet", "BackStyle", &["TRANSPARENT", "OPAQUE"], "OPAQUE"),
        ],
        "combo" => &[("listBoxRows", "ComboBoxSet", "ListBoxRows", &[], "4"), ("listBoxWidth", "ComboBoxSet", "ListBoxWidth", &[], "0"), ("editEnable", "ComboBoxSet", "EditEnable", ON, "1")],
        "list" => &[("itemHeight", "ListBoxSet", "ItemHeight", &[], "0"), ("topIdx", "ListBoxSet", "TopIdx", &[], "0")],
        _ => &[
            ("multiLine", "EditSet", "MultiLine", ON, "0"),
            ("passwordChar", "EditSet", "PasswordChar", TEXT, ""),
            ("maxLength", "EditSet", "MaxLength", &[], "2147483647"),
            ("scrollBars", "EditSet", "ScrollBars", &["NONE", "VERTICAL", "HORIZONTAL", "BOTH"], "NONE"),
            ("tabKeyBehavior", "EditSet", "TabKeyBehavior", &["NEXT_OBJECT", "INSERT_TAB"], "NEXT_OBJECT"),
            ("numOnly", "EditSet", "Number", ON, "0"),
            ("readOnly", "EditSet", "ReadOnly", ON, "0"),
            ("alignText", "EditSet", "AlignText", &["LEFT", "CENTER", "RIGHT"], "LEFT"),
        ],
    }
}

/// A property's value as the binary format has it, from the package's word for it.
pub fn value_of((.., words, usual): &Same, said: Option<&str>) -> Value {
    let said = said.unwrap_or(usual);
    match words {
        [] => Value::from(said.parse::<i64>().unwrap_or(0)),
        ["01"] => Value::Bool(said == "1" || said == "true"),
        ["\""] => Value::from(said),
        list => Value::from(list.iter().position(|w| *w == said).unwrap_or(0) as i64),
    }
}

/// And the package's word for what a field says.
pub fn word_of((_, set, name, words, usual): &Same, more: &Value) -> String {
    let v = more.get(set).and_then(|s| s.get(name));
    let number = || v.and_then(|v| v.as_i64().or_else(|| v.as_bool().map(i64::from)));
    match words {
        ["01"] => number().map(|n| if n != 0 { "1" } else { "0" }.into()),
        ["\""] => v.and_then(Value::as_str).map(String::from),
        [] => number().map(|n| n.to_string()),
        list => number().and_then(|n| list.get(n as usize)).map(|w| w.to_string()),
    }
    .unwrap_or_else(|| usual.to_string())
}

/// The properties of a field of the package format by the binary format's names. `said`: its attributes,
/// `letters`: those of its character properties.
pub fn sets<'a>(kind: &str, said: &dyn Fn(&str) -> Option<&'a str>, letters: &dyn Fn(&str) -> Option<&'a str>) -> Value {
    let mut out = Map::new();
    for (list, from) in [(COMMON, said), (same_of(kind), said), (LETTERS, letters)] {
        for one in list.iter().filter(|one| from(one.0).is_some()) {
            if let Some(set) = out.entry(one.1).or_insert_with(|| Value::Object(Map::new())).as_object_mut() {
                set.insert(one.2.into(), value_of(one, from(one.0)));
            }
        }
    }
    Value::Object(out)
}

/// A field from its kind ("tbp+" …) and its properties.
pub fn field(id: &str, more: Value) -> FormX {
    let mut f = FormX { kind: match id { "tbp+" => "button", "tbc+" => "check", "tbr+" => "radio", "boc+" => "combo", _ => "edit" }.into(), ..Default::default() };
    let find = |name: &str| more.as_object().into_iter().flat_map(|m| m.values()).find_map(|set| set.get(name));
    let text = |name: &str| find(name).and_then(Value::as_str).unwrap_or("").to_string();
    let color = |name: &str| find(name).and_then(Value::as_i64).filter(|c| (0..=0xFF_FFFF).contains(c)).map(|c| super::hwpdoc::colorref(c as u32)).unwrap_or_default();
    (f.name, f.label, f.text) = (text("Name"), text("Caption"), text("Text"));
    f.on = find("Value").and_then(Value::as_i64) == Some(1);
    f.off = find("Enabled").and_then(Value::as_bool) == Some(false);
    (f.ink, f.paper) = (color("ForeColor"), color("BackColor"));
    // (What the model says itself; its letters by their number, which is the file's own: the reader takes them.)
    f.more = more;
    for set in f.more.as_object_mut().into_iter().flat_map(|m| m.values_mut()).filter_map(Value::as_object_mut) {
        for name in ["Name", "Caption", "Text", "Value", "Enabled", "ForeColor", "BackColor"] {
            set.remove(name);
        }
    }
    f
}

/// Takes the number of a field's letters out of its properties.
pub fn letters_of(form: &mut FormX) -> Option<usize> {
    form.more.get_mut("CharShapeSet")?.as_object_mut()?.remove("CharShapeID")?.as_u64().map(|n| n as usize)
}

/// The binary format fills its lists from the document's script: `name.InsertString("item", 0);` a line.
pub fn lists_from(doc: &mut Document, script: &str) {
    let items = |name: &str| -> Vec<String> {
        let lead = format!("{name}.InsertString(");
        let mut found: Vec<(usize, String)> = script
            .lines()
            .filter_map(|l| {
                let (word, rest) = l.trim().strip_prefix(&lead)?.trim_start().strip_prefix('"')?.split_once('"')?;
                let at: String = rest.trim_start().strip_prefix(',')?.trim_start().chars().take_while(char::is_ascii_digit).collect();
                Some((at.parse().unwrap_or(0), word.to_string()))
            })
            .collect();
        found.sort_by_key(|(at, _)| *at);
        found.into_iter().map(|(_, word)| word).collect()
    };
    doc.for_each_inline_mut(&mut |i| {
        let Inline::Shape(s) = i else { return };
        let Some(form) = s.fx.obj.as_mut().and_then(|o| o.form.as_mut()) else { return };
        if form.kind == "combo" && form.items.is_empty() && !form.name.is_empty() {
            form.items = items(&form.name);
        }
    });
}

/// The script of a document's lists as the stream holds it ("": no list has an item).
pub fn list_script(doc: &Document) -> Option<Vec<u8>> {
    let mut lines = String::new();
    doc.clone().for_each_inline_mut(&mut |i| {
        let Inline::Shape(s) = i else { return };
        let Some(form) = s.fx.obj.as_ref().and_then(|o| o.form.as_ref()) else { return };
        let named = form.name.chars().all(|c| c.is_alphanumeric() || c == '_') && !form.name.starts_with(|c: char| c.is_ascii_digit());
        if (form.kind == "combo" || form.kind == "list") && named && !form.name.is_empty() {
            for (n, item) in form.items.iter().enumerate() {
                lines.push_str(&format!("\t{}.InsertString(\"{}\", {n});\r\n", form.name, item.replace(['"', '\\', '\r', '\n'], " ")));
            }
        }
    });
    if lines.is_empty() {
        return None;
    }
    let source = format!("function OnDocument_Open()\r\n{{\r\n{lines}}}\r\n");
    let mut out = Vec::new();
    for part in ["", &source, "", ""] {
        let units: Vec<u16> = part.encode_utf16().collect();
        out.extend((units.len() as u32).to_le_bytes());
        out.extend(units.iter().flat_map(|u| u.to_le_bytes()));
    }
    out.extend(u32::MAX.to_le_bytes());
    Some(out)
}

/// The words of such a stream.
pub fn script_words(data: &[u8]) -> String {
    let mut out = String::new();
    let mut at = 0;
    for _ in 0..2 {
        let Some(n) = data.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize) else { break };
        let Some(text) = n.checked_mul(2).and_then(|n| data.get(at + 4..(at + 4).checked_add(n)?)) else { break };
        out.push_str(&String::from_utf16_lossy(&text.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<u16>>()));
        out.push('\n');
        at += 4 + n * 2;
    }
    out
}

/// Decorative text drawn as a picture: its lines stretched over the box.
pub fn art_picture(art: &ArtX, (w, h): (f64, f64), fill: &str, line: &RawLine) -> String {
    let (w, h) = (w.max(4.0), h.max(4.0));
    let lines: Vec<&str> = art.text.lines().filter(|l| !l.trim().is_empty()).collect();
    let each = h / lines.len().max(1) as f64;
    let fill = if fill.is_empty() { "#000000" } else { fill };
    let edge = if line.width > 0.0 && line.look.kind != "none" { format!(" stroke=\"{}\" stroke-width=\"{}\"", line.color, r2(line.width / 100.0)) } else { String::new() };
    let body: String = lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            format!(
                "<text transform=\"translate(0 {}) scale(1 {})\" font-size=\"{}\" textLength=\"{}\" lengthAdjust=\"spacingAndGlyphs\">{}</text>",
                r2(each * (i as f64 + 0.82)),
                1,
                r2(each * 0.98),
                r2(w),
                html_escape(l.trim())
            )
        })
        .collect();
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{0}pt\" height=\"{1}pt\" viewBox=\"0 0 {0} {1}\" preserveAspectRatio=\"none\"><g font-family=\"{2}, sans-serif\" font-weight=\"{3}\" font-style=\"{4}\" fill=\"{fill}\"{edge}>{body}</g></svg>",
        r2(w),
        r2(h),
        html_escape(&art.font),
        if art.bold { "bold" } else { "normal" },
        if art.italic { "italic" } else { "normal" }
    );
    crate::util::data_url(svg.as_bytes(), "text.svg")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn property_lines_are_read_and_written() {
        let line = "CommonSet:set:52:Name:wstring:3:A B ForeColor:int:255 Enabled:bool:1  ButtonSet:set:33:Caption:wstring:2:확인 Value:int:1 ";
        let v = properties(line);
        assert_eq!(v["CommonSet"]["Name"], "A B");
        assert_eq!(v["ButtonSet"]["Caption"], "확인");
        assert_eq!(properties(&property_line(&v)), v);
        let f = field("tbc+", v);
        assert!(f.on && f.name == "A B" && f.ink == "#ff0000");
        assert_eq!(words(&f), "☑ 확인");
    }
}
