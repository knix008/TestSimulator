//! Built-in cell styles and document themes.

use super::{theme_color, NamedStyle, Theme};
use crate::model::{BorderSide, Borders, Style};

fn theme(name: &str, colors: [&str; 12], major: &str, minor: &str) -> Theme {
    Theme { name: name.into(), colors: colors.iter().map(|c| format!("#{}", c.to_lowercase())).collect(), major: major.into(), minor: minor.into() }
}

pub fn default_theme() -> Theme {
    let c = crate::io::xlsx::DEFAULT_THEME;
    theme("Default", c, "Arial", "Arial")
}

/// The theme gallery.
pub fn themes() -> Vec<Theme> {
    vec![
        default_theme(),
        theme("Ocean", ["FFFFFF", "000000", "DEEBF7", "1F3864", "0F6FC6", "009DD9", "0BD0D9", "10CF9B", "7CCA62", "A5C249", "0070C0", "7030A0"], "Verdana", "Verdana"),
        theme("Forest", ["FFFFFF", "000000", "E8EDDF", "2E3B2A", "4E7D3A", "8AA83F", "C2A03B", "6F8F72", "A0522D", "3B6E8F", "2F6F3E", "6B4E71"], "Trebuchet MS", "Trebuchet MS"),
        theme("Sunset", ["FFFFFF", "000000", "FBEEE6", "4A2C2A", "E2583E", "F09415", "F0C419", "C0504D", "8E3E5C", "5B4E7C", "C0392B", "7D3C98"], "Georgia", "Arial"),
        theme("Grayscale", ["FFFFFF", "000000", "F2F2F2", "000000", "DDDDDD", "B2B2B2", "969696", "808080", "5F5F5F", "4D4D4D", "5F5F5F", "919191"], "Arial", "Arial"),
        theme("Violet", ["FFFFFF", "000000", "F1EAF7", "3B1F4F", "7030A0", "9B57D3", "C48AE8", "5B2C6F", "3E5BA9", "D86ECC", "6B3FA0", "A15CA8"], "Tahoma", "Tahoma"),
        theme("Paper", ["FFFFFF", "000000", "F4EFE6", "4A3F35", "9E3611", "C0814A", "7F6A4E", "4E6B5D", "3C5A84", "8B8B5C", "9E3611", "6E5A4B"], "Georgia", "Georgia"),
        theme("Slate", ["FFFFFF", "000000", "E7EBEF", "323F4F", "4A6274", "7D9BB0", "A3B9C9", "D07F41", "6E8B3D", "8C6A9E", "2E75B6", "7F6084"], "Verdana", "Tahoma"),
    ]
}

fn side(style: &str, color: &str) -> Option<BorderSide> {
    Some(BorderSide { style: style.into(), color: Some(color.into()) })
}

fn all(style: &str, color: &str) -> Borders {
    Borders { top: side(style, color), right: side(style, color), bottom: side(style, color), left: side(style, color), ..Default::default() }
}

fn ns(name: &str, builtin: u32, category: &str, parts: &[&str], style: Style) -> NamedStyle {
    NamedStyle {
        name: name.into(),
        builtin: Some(builtin),
        style,
        parts: parts.iter().map(|s| s.to_string()).collect(),
        category: Some(category.into()),
    }
}

fn hex(c: &str) -> Option<String> {
    Some(c.into())
}

/// The built-in cell styles, with colours from `theme`.
pub fn builtin_styles(th: &Theme) -> Vec<NamedStyle> {
    let tc = |r: &str| theme_color(th, r);
    let accent1 = tc("4").unwrap_or_else(|| "#4472c4".into());
    let accent1_50 = tc("4:0.5").unwrap_or_else(|| accent1.clone());
    let accent1_40 = tc("4:0.4").unwrap_or_else(|| accent1.clone());
    const FFB: [&str; 3] = ["font", "fill", "border"];
    const FF: [&str; 2] = ["font", "fill"];
    let mut v = vec![
        ns("Normal", 0, "good", &super::PARTS, Style::default()),
        ns("Bad", 27, "good", &FF, Style { color: hex("#9c0006"), fill: hex("#ffc7ce"), ..Default::default() }),
        ns("Good", 26, "good", &FF, Style { color: hex("#006100"), fill: hex("#c6efce"), ..Default::default() }),
        ns("Neutral", 28, "good", &FF, Style { color: hex("#9c5700"), fill: hex("#ffeb9c"), ..Default::default() }),
        ns(
            "Calculation",
            22,
            "data",
            &FFB,
            Style { bold: Some(true), color: hex("#fa7d00"), fill: hex("#f2f2f2"), border: Some(all("thin", "#7f7f7f")), ..Default::default() },
        ),
        ns(
            "Check Cell",
            23,
            "data",
            &FFB,
            Style {
                bold: Some(true),
                color: tc("0"),
                color_theme: Some("0".into()),
                fill: hex("#a5a5a5"),
                border: Some(all("double", "#3f3f3f")),
                ..Default::default()
            },
        ),
        ns("Explanatory Text", 53, "data", &["font"], Style { italic: Some(true), color: hex("#7f7f7f"), ..Default::default() }),
        ns("Input", 20, "data", &FFB, Style { color: hex("#3f3f76"), fill: hex("#ffcc99"), border: Some(all("thin", "#7f7f7f")), ..Default::default() }),
        ns(
            "Linked Cell",
            24,
            "data",
            &["font", "border"],
            Style { color: hex("#fa7d00"), border: Some(Borders { bottom: side("double", "#ff8001"), ..Default::default() }), ..Default::default() },
        ),
        ns("Note", 10, "data", &["fill", "border"], Style { fill: hex("#ffffcc"), border: Some(all("thin", "#b2b2b2")), ..Default::default() }),
        ns(
            "Output",
            21,
            "data",
            &FFB,
            Style { bold: Some(true), color: hex("#3f3f3f"), fill: hex("#f2f2f2"), border: Some(all("thin", "#3f3f3f")), ..Default::default() },
        ),
        ns("Warning Text", 11, "data", &["font"], Style { color: hex("#ff0000"), ..Default::default() }),
        ns(
            "Heading 1",
            16,
            "titles",
            &["font", "border"],
            Style {
                bold: Some(true),
                size: Some(15.0),
                color: tc("3"),
                color_theme: Some("3".into()),
                border: Some(Borders { bottom: side("thick", &accent1), ..Default::default() }),
                ..Default::default()
            },
        ),
        ns(
            "Heading 2",
            17,
            "titles",
            &["font", "border"],
            Style {
                bold: Some(true),
                size: Some(13.0),
                color: tc("3"),
                color_theme: Some("3".into()),
                border: Some(Borders { bottom: side("thick", &accent1_50), ..Default::default() }),
                ..Default::default()
            },
        ),
        ns(
            "Heading 3",
            18,
            "titles",
            &["font", "border"],
            Style {
                bold: Some(true),
                color: tc("3"),
                color_theme: Some("3".into()),
                border: Some(Borders { bottom: side("medium", &accent1_40), ..Default::default() }),
                ..Default::default()
            },
        ),
        ns("Heading 4", 19, "titles", &["font"], Style { bold: Some(true), color: tc("3"), color_theme: Some("3".into()), ..Default::default() }),
        ns(
            "Title",
            15,
            "titles",
            &["font"],
            Style { size: Some(18.0), color: tc("3"), color_theme: Some("3".into()), font: Some(th.major.clone()), font_theme: Some("major".into()), ..Default::default() },
        ),
        ns(
            "Total",
            25,
            "titles",
            &["font", "border"],
            Style {
                bold: Some(true),
                border: Some(Borders { top: side("thin", &accent1), bottom: side("double", &accent1), ..Default::default() }),
                ..Default::default()
            },
        ),
    ];
    for n in 1..=6u32 {
        let idx = 3 + n;
        let base = 29 + (n - 1) * 4;
        for (k, (label, tint, white)) in [("20% - Accent", Some(0.8), false), ("40% - Accent", Some(0.6), false), ("60% - Accent", Some(0.4), true), ("Accent", None, true)]
            .into_iter()
            .enumerate()
        {
            let fill_ref = match tint {
                Some(t) => format!("{idx}:{t}"),
                None => idx.to_string(),
            };
            let color_ref = if white { "0" } else { "1" };
            let id = if k == 3 { base } else { base + 1 + k as u32 };
            let style = Style { color: tc(color_ref), color_theme: Some(color_ref.into()), fill: tc(&fill_ref), fill_theme: Some(fill_ref), ..Default::default() };
            v.push(ns(&format!("{label}{n}"), id, "themed", &FF, style));
        }
    }
    let num = |name: &str, id: u32, code: &str| ns(name, id, "number", &["number"], Style { num_fmt: Some(code.into()), ..Default::default() });
    v.push(num("Comma", 3, "#,##0.00"));
    v.push(num("Comma [0]", 6, "#,##0"));
    v.push(num("Currency", 4, "\"$\"#,##0.00"));
    v.push(num("Currency [0]", 7, "\"$\"#,##0"));
    v.push(num("Percent", 5, "0%"));
    v
}
