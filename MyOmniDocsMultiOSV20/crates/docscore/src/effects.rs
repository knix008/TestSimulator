//! What a run of text can carry beside its plain marks, and how it looks in HTML: ruby text, letters
//! enclosed in a shape or over one another, text effects (outline, shadow, glow) and content controls
//! (form fields). The page's side of each is src/wordplus.css, with the same rules as `CSS` here.

use crate::model::{Control, Document, Inline, Marks};
use crate::util::{self, html_escape};

pub const CSS: &str = r#"
.ruby { display: inline-block; text-align: center; text-indent: 0; line-height: 1.15; }
.ruby::before { content: attr(data-ruby); display: block; font-size: .5em; line-height: 1.15; letter-spacing: 0; white-space: nowrap; }
.ruby[data-under] { display: inline-grid; justify-items: center; }
.ruby[data-under]::before { content: none; }
.ruby[data-under]::after { content: attr(data-ruby); font-size: .5em; line-height: 1.15; letter-spacing: 0; white-space: nowrap; }
.enclose { display: inline-flex; align-items: center; justify-content: center; position: relative; box-sizing: border-box; width: 1.3em; height: 1.3em; vertical-align: middle; top: -.1em; text-indent: 0; letter-spacing: 0; line-height: 1; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.enclose > .ov { font-size: .78em; position: relative; z-index: 1; }
.enclose[data-n="2"] > .ov { font-size: .58em; } .enclose[data-n="3"] > .ov { font-size: .42em; } .enclose[data-n="4"] > .ov { font-size: .32em; }
.enclose[data-enclose^="circle"] { border: .05em solid currentColor; border-radius: 50%; }
.enclose[data-enclose^="square"] { border: .05em solid currentColor; }
.enclose[data-enclose^="diamond"]::before { content: ''; position: absolute; inset: 15%; border: .05em solid currentColor; transform: rotate(45deg); }
.enclose[data-enclose^="triangle"]::before { content: ''; position: absolute; inset: 0; background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M50 7L96 92H4z' fill='none' stroke='%23000' stroke-width='4'/%3E%3C/svg%3E") center / 100% 100% no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M50 7L96 92H4z' fill='none' stroke='%23000' stroke-width='4'/%3E%3C/svg%3E") center / 100% 100% no-repeat; }
.enclose[data-enclose="triangleFill"]::before { -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M50 7L96 92H4z' fill='%23000' stroke='%23000' stroke-width='4'/%3E%3C/svg%3E"); mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M50 7L96 92H4z' fill='%23000' stroke='%23000' stroke-width='4'/%3E%3C/svg%3E"); }
.enclose[data-enclose^="triangle"] > .ov { transform: translateY(.2em) scale(.8); }
.enclose[data-enclose^="diamond"] > .ov { transform: scale(.85); }
.enclose[data-enclose="circleFill"], .enclose[data-enclose="squareFill"], .enclose[data-enclose="diamondFill"]::before { background: currentColor; }
.enclose[data-enclose$="Fill"] > .ov { -webkit-text-fill-color: #fff; }
.enclose[data-stack] > .ov { font-size: 1em; width: 1em; height: 1em; }
.enclose[data-stack]:not([data-enclose=""]) > .ov { font-size: .78em; }
.enclose[data-stack] > .ov > .ov { position: absolute; inset: 0; display: grid; place-items: center; }
.ctl[data-empty] { color: #808080; }
.ctl[data-empty][data-ctl*='"tag":"cover-'] { color: inherit; opacity: .8; }
img[data-wrap="behind"][style*="width"], img[data-wrap="front"][style*="width"] { max-width: none; }
"#;

/// The enclosing shapes (Marks::enclose).
pub const SHAPES: [&str; 8] = ["circle", "square", "triangle", "diamond", "circleFill", "squareFill", "triangleFill", "diamondFill"];

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Effect {
    /// Colour, width (pt).
    pub outline: Option<(String, f32)>,
    /// Colour, dx, dy, blur (pt).
    pub shadow: Option<(String, f32, f32, f32)>,
    /// Colour, radius (pt).
    pub glow: Option<(String, f32)>,
    /// Letters raised from the page ("emboss") or cut into it ("engrave"); "" none.
    pub relief: String,
}

impl Effect {
    pub fn parse(text: &str) -> Effect {
        let mut out = Effect::default();
        for part in text.split(';') {
            let bits: Vec<&str> = part.trim().split(':').collect();
            if matches!(bits[0], "emboss" | "engrave") {
                out.relief = bits[0].to_string();
                continue;
            }
            let color = bits.get(1).map(|c| util::normalize_color(c)).unwrap_or_default();
            if color.is_empty() {
                continue;
            }
            let n = |i: usize, d: f32| bits.get(i).and_then(|v| v.parse::<f32>().ok()).filter(|v| v.is_finite()).unwrap_or(d);
            match bits[0] {
                "outline" => out.outline = Some((color, n(2, 0.75).clamp(0.1, 20.0))),
                "shadow" => out.shadow = Some((color, n(2, 1.0), n(3, 1.0), n(4, 2.0).max(0.0))),
                "glow" => out.glow = Some((color, n(2, 4.0).clamp(0.1, 100.0))),
                _ => {}
            }
        }
        out
    }

    pub fn text(&self) -> String {
        let r = util::round2;
        let mut out = Vec::new();
        if let Some((c, w)) = &self.outline {
            out.push(format!("outline:{c}:{}", r(*w)));
        }
        if let Some((c, x, y, b)) = &self.shadow {
            out.push(format!("shadow:{c}:{}:{}:{}", r(*x), r(*y), r(*b)));
        }
        if let Some((c, g)) = &self.glow {
            out.push(format!("glow:{c}:{}", r(*g)));
        }
        if !self.relief.is_empty() {
            out.push(self.relief.clone());
        }
        out.join(";")
    }

    /// CSS declarations (src/ui/wordart.js textEffectCss gives the same).
    pub fn css(&self) -> String {
        let mut out = String::new();
        if let Some((c, w)) = &self.outline {
            out.push_str(&format!("-webkit-text-stroke:{w}pt {c};paint-order:stroke fill;"));
        }
        let mut shadows = Vec::new();
        if let Some((c, x, y, b)) = &self.shadow {
            shadows.push(format!("{x}pt {y}pt {b}pt {c}"));
        }
        if let Some((c, r)) = &self.glow {
            shadows.push(format!("0 0 {r}pt {c}"));
            shadows.push(format!("0 0 {}pt {c}", r / 2.0));
        }
        // Raised letters are lit from the top left; cut ones are the other way round.
        match self.relief.as_str() {
            "emboss" => shadows.push("-0.05em -0.05em 0 rgba(255,255,255,.95), 0.05em 0.05em 0 rgba(0,0,0,.45)".into()),
            "engrave" => shadows.push("0.05em 0.05em 0 rgba(255,255,255,.95), -0.05em -0.05em 0 rgba(0,0,0,.45)".into()),
            _ => {}
        }
        if !shadows.is_empty() {
            out.push_str(&format!("text-shadow:{};", shadows.join(", ")));
        }
        out
    }
}

/// The run's text (already HTML) with its enclosure and ruby round it. `plain`: the text itself.
pub fn wrap(m: &Marks, html: String, plain: &str) -> String {
    let mut out = html;
    if !m.enclose.is_empty() || m.stack {
        let letters: Vec<String> = plain.chars().filter(|c| !c.is_whitespace()).map(|c| html_escape(&c.to_string())).collect();
        let inner = if m.stack { letters.iter().map(|c| format!("<span class=\"ov\">{c}</span>")).collect::<String>() } else { out };
        let n = if m.stack { 1 } else { letters.len().clamp(1, 4) };
        out = format!("<span class=\"enclose\" data-enclose=\"{}\" data-n=\"{n}\"{}><span class=\"ov\">{inner}</span></span>", html_escape(&m.enclose), if m.stack { " data-stack=\"1\"" } else { "" });
    }
    if !m.ruby.is_empty() {
        out = format!("<span class=\"ruby\" data-ruby=\"{}\"{}><span class=\"rb\">{out}</span></span>", html_escape(&m.ruby), if m.ruby_under { " data-under=\"1\"" } else { "" });
    }
    out
}

/// The start tag of a content control.
pub fn control_open(c: &Control) -> String {
    format!(
        "<span class=\"ctl\" data-ctl=\"{}\" data-kind=\"{}\"{}{}>",
        html_escape(&serde_json::to_string(c).unwrap_or_default()),
        html_escape(&c.kind),
        if c.empty { " data-empty=\"1\"" } else { "" },
        if c.title.is_empty() { String::new() } else { format!(" title=\"{}\"", html_escape(&c.title)) }
    )
}

/// The letters as the one Unicode character that is them enclosed (①, ㉮, Ⓐ, ㊊ …), if there is one.
pub fn unicode_enclosed(text: &str, shape: &str) -> Option<char> {
    let at = |base: u32, i: u32| char::from_u32(base + i);
    if let Ok(n) = text.parse::<u32>() {
        return match (shape, n) {
            ("circle", 0) => Some('⓪'),
            ("circle", 1..=20) => at(0x2460, n - 1),
            ("circle", 21..=35) => at(0x3251, n - 21),
            ("circle", 36..=50) => at(0x32B1, n - 36),
            ("circleFill", 1..=10) => at(0x2776, n - 1),
            ("circleFill", 11..=20) => at(0x24EB, n - 11),
            _ => None,
        };
    }
    let mut chars = text.chars();
    let (c, None) = (chars.next()?, chars.next()) else { return None };
    const SYLLABLES: &str = "가나다라마바사아자차카타파하";
    const JAMO: &str = "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ";
    if shape == "circle" {
        if let Some(i) = SYLLABLES.chars().position(|s| s == c) {
            return at(0x326E, i as u32);
        }
        if let Some(i) = JAMO.chars().position(|s| s == c) {
            return at(0x3260, i as u32);
        }
    }
    match (shape, c) {
        ("circle", 'A'..='Z') => at(0x24B6, c as u32 - 'A' as u32),
        ("circle", 'a'..='z') => at(0x24D0, c as u32 - 'a' as u32),
        ("circleFill", 'A'..='Z') => at(0x1F150, c as u32 - 'A' as u32),
        ("square", 'A'..='Z') => at(0x1F130, c as u32 - 'A' as u32),
        ("squareFill", 'A'..='Z') => at(0x1F170, c as u32 - 'A' as u32),
        _ => None,
    }
}

/// Enclosed letters for formats without them: the character that is them, a letter with a combining
/// shape over it, or the letters in brackets. Other text unchanged.
pub fn plain_enclosed(m: &Marks, text: &str) -> String {
    if m.enclose.is_empty() || m.stack {
        return text.to_string();
    }
    if let Some(c) = unicode_enclosed(text, &m.enclose) {
        return c.to_string();
    }
    let combining = match m.enclose.trim_end_matches("Fill") {
        "circle" => '\u{20DD}',
        "square" => '\u{20DE}',
        "diamond" => '\u{20DF}',
        _ => '\u{20E4}',
    };
    if text.chars().count() == 1 { format!("{text}{combining}") } else { format!("({text})") }
}

/// Two effects' texts as one.
pub fn joined(a: &str, b: &str) -> String {
    if a.is_empty() { b.to_string() } else { format!("{a};{b}") }
}

/// For formats without notes over words or letters in a shape: their words with the note behind
/// them, "漢字(한자)", and the one character (or "(…)") that stands for enclosed letters.
pub fn in_plain_text(doc: &Document) -> Option<Document> {
    let has = |m: &Marks| !m.ruby.is_empty() || !m.enclose.is_empty() || m.stack;
    let mut out = doc.clone();
    let mut changed = false;
    out.for_each_inline_mut(&mut |i| {
        if let Inline::Text(t) = i {
            if has(&t.marks) {
                changed = true;
                t.text = plain_enclosed(&t.marks, &t.text);
                let ruby = std::mem::take(&mut t.marks.ruby);
                if !ruby.is_empty() {
                    t.text = format!("{}({ruby})", t.text);
                }
                t.marks.enclose.clear();
                t.marks.ruby_under = false;
                t.marks.stack = false;
            }
        }
    });
    changed.then_some(out)
}

/// What a content control shows for its value: a check box's mark.
pub fn check_mark(checked: bool) -> &'static str {
    if checked { "☒" } else { "☐" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn effects_read_and_write() {
        let text = "outline:#c00000:0.75;shadow:#808080:1:1:2;glow:#ffc000:4";
        let e = Effect::parse(text);
        assert_eq!(e.text(), text);
        assert!(e.css().contains("-webkit-text-stroke:0.75pt #c00000") && e.css().contains("0 0 4pt #ffc000"), "{}", e.css());
        assert_eq!(Effect::parse("outline:nonsense;x"), Effect::default());
        let raised = Effect::parse("shadow:#808080:1:1:2;emboss");
        assert_eq!((raised.relief.as_str(), raised.text().as_str()), ("emboss", "shadow:#808080:1:1:2;emboss"));
        assert!(Effect::parse("engrave").css().contains("-0.05em -0.05em 0 rgba(0,0,0,.45)"));
    }

    #[test]
    fn marks_survive_the_editor() {
        let html = concat!(
            "<p>a<span class=\"ruby\" data-ruby=\"한자\"><span class=\"rb\">漢字</span></span><ruby>東<rt>동</rt></ruby>",
            "<span class=\"enclose\" data-enclose=\"circle\" data-n=\"2\"><span class=\"ov\">12</span></span><span class=\"enclose\" data-enclose=\"circle\"><span class=\"ov\">3</span></span>",
            "<span data-fx=\"glow:#ffc000:4\" style=\"color:#c00000\">glow</span> ",
            "<span class=\"ctl\" data-ctl='{\"id\":\"c1\",\"kind\":\"dropdown\",\"items\":[\"A\",\"B\"],\"empty\":true,\"prompt\":\"Pick\"}'>Pi<b>ck</b></span></p>"
        );
        let doc = crate::from_html(html);
        let again = crate::from_html(&crate::to_html(&doc));
        assert_eq!(doc.blocks, again.blocks);
        let json = serde_json::to_string(&doc.blocks).unwrap();
        for needle in ["\"ruby\":\"한자\"", "\"ruby\":\"동\"", "\"text\":\"12\",\"enclose\":\"circle\"", "\"text\":\"3\",\"enclose\":\"circle\"", "\"effect\":\"glow:#ffc000:4\"", "\"items\":[\"A\",\"B\"]"] {
            assert!(json.contains(needle), "{needle} in {json}");
        }
        assert!(!json.contains("東동"), "the ruby text is not in the line: {json}");
        // One control, though its text is two runs.
        assert_eq!(crate::to_html(&doc).matches("data-ctl=").count(), 1);
    }

    #[test]
    fn a_stack_keeps_its_letters() {
        let m = Marks { stack: true, ..Default::default() };
        let html = wrap(&m, "가나".into(), "가나");
        assert_eq!(html.matches("class=\"ov\"").count(), 3);
        let doc = crate::from_html(&format!("<p>{html}</p>"));
        assert_eq!(doc.paragraphs()[0].plain(), "가나");
        assert!(serde_json::to_string(&doc).unwrap().contains("\"stack\":true"));
    }

    #[test]
    fn enclosed_characters_have_unicode_forms() {
        assert_eq!(unicode_enclosed("12", "circle"), Some('⑫'));
        assert_eq!(unicode_enclosed("가", "circle"), Some('㉮'));
        assert_eq!(unicode_enclosed("B", "circleFill"), Some('🅑'));
        assert_eq!(unicode_enclosed("주", "circle"), None);
    }
}
