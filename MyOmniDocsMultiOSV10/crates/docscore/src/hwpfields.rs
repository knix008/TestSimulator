//! What the two Korean word processor formats (HWP 5.0 and HWPX) share for fields to fill in (click
//! here), letters in a shape, and line kinds of cell borders.

use crate::model::{Control, Marks};
use crate::util;

/// The command of a click-here field: its prompt and its help (here: the title and the kind, so
/// that a drop-down comes back as one).
pub fn click_command(c: &Control) -> String {
    let help = click_help(c);
    let n = |s: &str| s.encode_utf16().count();
    let prompt = if c.prompt.is_empty() { " " } else { &c.prompt };
    let rest = format!("Direction:wstring:{}:{prompt} HelpState:wstring:{}:{help} ", n(prompt), n(&help));
    format!("Clickhere:set:{}:{rest}", n(&rest))
}

pub fn click_help(c: &Control) -> String {
    let kind = match c.kind.as_str() {
        "dropdown" | "combo" => format!("[{}: {}]", c.kind, c.items.join(" / ")),
        "date" => format!("[date: {}]", if c.format.is_empty() { "yyyy-MM-dd" } else { &c.format }),
        "checkbox" | "rich" => format!("[{}]", c.kind),
        _ => String::new(),
    };
    format!("{} {kind}", c.title).trim().to_string()
}

/// A wstring value of a field command: "…Direction:wstring:6:이름 입력 HelpState…".
fn wide(command: &str, name: &str) -> String {
    let Some(at) = command.find(&format!("{name}:wstring:")) else { return String::new() };
    let rest = &command[at + name.len() + 9..];
    let Some((len, value)) = rest.split_once(':') else { return String::new() };
    let len: usize = len.trim().parse().unwrap_or(0);
    String::from_utf16_lossy(&value.encode_utf16().take(len).collect::<Vec<_>>()).trim().to_string()
}

/// The control of a click-here field's command (and its name, where the file has one).
pub fn read_click(command: &str, name: &str) -> Control {
    let help = wide(command, "HelpState");
    let mut c = Control { kind: "text".into(), prompt: wide(command, "Direction"), title: name.to_string(), ..Default::default() };
    let mut title = help.clone();
    if let (Some(a), true) = (help.rfind('['), help.ends_with(']')) {
        let inner = &help[a + 1..help.len() - 1];
        let (kind, more) = inner.split_once(": ").unwrap_or((inner, ""));
        if matches!(kind, "dropdown" | "combo" | "date" | "checkbox" | "rich") {
            c.kind = kind.into();
            match kind {
                "dropdown" | "combo" => c.items = more.split(" / ").filter(|i| !i.is_empty()).map(String::from).collect(),
                "date" => c.format = more.into(),
                _ => {}
            }
            title = help[..a].trim().to_string();
        }
    }
    if c.title.is_empty() {
        c.title = title;
    }
    c
}

/// The shapes round overlapped letters, in the order of their numbers in the binary format.
const CIRCLES: [(&str, &str); 10] = [
    ("", "CHAR"),
    ("circle", "SHAPE_CIRCLE"),
    ("circleFill", "SHAPE_REVERSAL_CIRCLE"),
    ("square", "SHAPE_RECTANGLE"),
    ("squareFill", "SHAPE_REVERSAL_RECTANGLE"),
    ("triangle", "SHAPE_TRIANGLE"),
    ("triangleFill", "SHAPE_REVERSAL_TIRANGLE"),
    ("", "SHAPE_LIGHT"),
    ("diamond", "SHAPE_RHOMBUS"),
    ("diamondFill", "SHAPE_REVERSAL_RHOMBUS"),
];

pub fn circle_number(shape: &str) -> u8 {
    CIRCLES.iter().position(|(id, _)| *id == shape).unwrap_or(0) as u8
}
pub fn circle_name(shape: &str) -> &'static str {
    CIRCLES[circle_number(shape) as usize].1
}
pub fn circle_of_number(n: u8) -> &'static str {
    CIRCLES.get(n as usize).map_or("circle", |c| c.0)
}
pub fn circle_of_name(name: &str) -> &'static str {
    if name.contains("ROUNDED") {
        return "square";
    }
    CIRCLES.iter().find(|(_, n)| *n == name || n.replace("TIRANGLE", "TRIANGLE") == name).map_or("", |c| c.0)
}

/// The marks of overlapped letters read from a file.
pub fn overlapped(shape: &str, spread: bool, letters: &str, marks: Marks) -> Marks {
    Marks { enclose: shape.to_string(), stack: shape.is_empty() || (!spread && letters.chars().count() > 1), ..marks }
}

/// The number formats: ours, the package format's name; the binary format's number is the place in the list.
const NUMBERS: [(&str, &str); 17] = [
    ("decimal", "DIGIT"),
    ("circled", "CIRCLED_DIGIT"),
    ("upper-roman", "ROMAN_CAPITAL"),
    ("lower-roman", "ROMAN_SMALL"),
    ("upper-alpha", "LATIN_CAPITAL"),
    ("lower-alpha", "LATIN_SMALL"),
    ("circled-alpha", "CIRCLED_LATIN_CAPITAL"),
    ("circled-alpha", "CIRCLED_LATIN_SMALL"),
    ("hangul", "HANGUL_SYLLABLE"),
    ("circled-hangul", "CIRCLED_HANGUL_SYLLABLE"),
    ("hangul-jamo", "HANGUL_JAMO"),
    ("circled-hangul", "CIRCLED_HANGUL_JAMO"),
    ("korean-digital", "HANGUL_PHONETIC"),
    ("hanja", "IDEOGRAPH"),
    ("hanja", "CIRCLED_IDEOGRAPH"),
    ("heavenly-stem", "DECAGON_CIRCLE"),
    ("heavenly-stem-hanja", "DECAGON_CIRCLE_HANJA"),
];

pub fn number_code(format: &str) -> u32 {
    let format = match format {
        "circled-alpha" => return 7,
        "korean-hangul-formal" => "hangul",
        "korean-hanja" | "cjk-ideographic" => "hanja",
        other => other,
    };
    NUMBERS.iter().position(|(own, _)| *own == format).unwrap_or(0) as u32
}
pub fn number_name(format: &str) -> &'static str {
    NUMBERS[number_code(format) as usize].1
}
pub fn number_of_code(code: u32) -> &'static str {
    NUMBERS.get(code as usize).map_or("decimal", |(own, _)| *own)
}
pub fn number_of_name(name: &str) -> &'static str {
    NUMBERS.iter().find(|(_, n)| *n == name).map_or("decimal", |(own, _)| *own)
}

/// A level's text in these formats ("^1.^2)") and ours ("%1.%2)").
pub fn level_text(text: &str) -> String {
    text.replace('^', "").replace('%', "^")
}
/// A level read from a file: its format with the text round the number where that is not the usual one.
pub fn level_format(format: &str, text: &str, level: usize) -> String {
    let text = text.replace('%', "").replace('^', "%");
    let n = level + 1;
    if text.is_empty() || text == format!("%{n}.") || text == format!("%{n}") { format.to_string() } else { format!("{format}:{text}") }
}

/// The marks over letters: the binary format's numbers and the package format's names.
pub fn mark_number(emphasis: &str) -> u8 {
    match emphasis {
        "" => 0,
        "open-dot" | "open-circle" => 2,
        "sesame" => 5,
        _ => 1,
    }
}
pub const MARKS: [&str; 7] = ["NONE", "DOT_ABOVE", "RING_ABOVE", "CARON", "TILDE", "DOT_MIDDLE", "COLON"];
pub fn mark_of_number(n: u8) -> &'static str {
    match n {
        0 => "",
        2 => "open-circle",
        5 => "sesame",
        _ => "dot",
    }
}

/// Border widths (mm) by number.
pub const WIDTHS: [f32; 16] = [0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0];

/// The number of the width nearest to `pt`.
pub fn width_number(pt: f32) -> usize {
    let mm = util::pt_to_mm(pt);
    (0..WIDTHS.len()).min_by(|a, b| (WIDTHS[*a] - mm).abs().total_cmp(&(WIDTHS[*b] - mm).abs())).unwrap_or(1)
}

/// Line kinds: ours, the binary format's number, the package format's name.
// (The package format calls the dashes DOT and the dots DASH.)
const LINES: [(&str, u8, &str); 8] = [("solid", 1, "SOLID"), ("dashed", 2, "DOT"), ("dotted", 3, "DASH"), ("double", 8, "DOUBLE_SLIM"), ("dashed", 4, "DASH_DOT"), ("dashed", 5, "DASH_DOT_DOT"), ("dashed", 6, "LONG_DASH"), ("dotted", 7, "CIRCLE")];

pub fn line_number(style: &str) -> u8 {
    LINES.iter().find(|l| l.0 == style).map_or(1, |l| l.1)
}
pub fn line_name(style: &str) -> &'static str {
    LINES.iter().find(|l| l.0 == style).map_or("SOLID", |l| l.2)
}
pub fn line_of_number(n: u8) -> &'static str {
    LINES.iter().find(|l| l.1 == n).map_or("solid", |l| l.0)
}
pub fn line_of_name(name: &str) -> &'static str {
    LINES.iter().find(|l| l.2 == name).map_or(if name.starts_with("DOUBLE") { "double" } else { "solid" }, |l| l.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_here_commands_read_back() {
        let c = Control { kind: "dropdown".into(), title: "부서".into(), prompt: "고르세요".into(), items: vec!["개발".into(), "영업".into()], ..Default::default() };
        let command = click_command(&c);
        assert!(command.starts_with("Clickhere:set:") && command.contains("Direction:wstring:4:고르세요 HelpState"), "{command}");
        assert_eq!(read_click(&command, ""), c);
        let plain = read_click("Clickhere:set:43:Direction:wstring:5:이름 입력 HelpState:wstring:0:  ", "이름");
        assert_eq!((plain.kind.as_str(), plain.prompt.as_str(), plain.title.as_str()), ("text", "이름 입력", "이름"));
    }
}
