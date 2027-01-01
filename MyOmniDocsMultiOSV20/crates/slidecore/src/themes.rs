//! Built-in themes and scheme-colour resolution.

use crate::model::*;
use crate::util;

struct Def {
    id: &'static str,
    en: &'static str,
    ko: &'static str,
    dark: bool,
    /// dk1 lt1 dk2 lt2 accent1..6 hlink folHlink
    colors: [&'static str; 12],
    major_latin: &'static str,
    minor_latin: &'static str,
    /// None: plain bg1; Some((from, to, angle)): a gradient.
    gradient: Option<(&'static str, &'static str, f64)>,
}

const DEFS: &[Def] = &[
    Def {
        id: "default",
        en: "Default",
        ko: "기본",
        dark: false,
        colors: ["#000000", "#ffffff", "#44546a", "#e7e6e6", "#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47", "#0563c1", "#954f72"],
        major_latin: "Calibri Light",
        minor_latin: "Calibri",
        gradient: None,
    },
    Def {
        id: "ocean",
        en: "Ocean",
        ko: "바다",
        dark: false,
        colors: ["#0b2545", "#ffffff", "#13315c", "#eef4fb", "#1d6fb8", "#00a6a6", "#5bc0eb", "#f4a259", "#3d5a80", "#8ac926", "#1d6fb8", "#6a4c93"],
        major_latin: "Segoe UI Semibold",
        minor_latin: "Segoe UI",
        gradient: None,
    },
    Def {
        id: "forest",
        en: "Forest",
        ko: "숲",
        dark: false,
        colors: ["#1b2a1f", "#ffffff", "#2d4a34", "#eef3ea", "#2e7d32", "#81b622", "#c0a062", "#4f772d", "#90a955", "#e07a5f", "#2e7d32", "#6d597a"],
        major_latin: "Georgia",
        minor_latin: "Candara",
        gradient: None,
    },
    Def {
        id: "sunset",
        en: "Sunset",
        ko: "노을",
        dark: false,
        colors: ["#3d1f1a", "#fffaf5", "#6b2d2a", "#fdebd9", "#e4572e", "#f3a712", "#a8201a", "#29335c", "#db7c26", "#669bbc", "#c0392b", "#8e44ad"],
        major_latin: "Trebuchet MS",
        minor_latin: "Trebuchet MS",
        gradient: None,
    },
    Def {
        id: "berry",
        en: "Berry",
        ko: "베리",
        dark: false,
        colors: ["#2b0f2e", "#ffffff", "#5a1846", "#f8edf4", "#b5179e", "#7209b7", "#f72585", "#4361ee", "#4cc9f0", "#ff9e00", "#7209b7", "#b5179e"],
        major_latin: "Century Gothic",
        minor_latin: "Century Gothic",
        gradient: None,
    },
    Def {
        id: "mono",
        en: "Monochrome",
        ko: "흑백",
        dark: false,
        colors: ["#111111", "#ffffff", "#333333", "#f2f2f2", "#404040", "#7f7f7f", "#a6a6a6", "#262626", "#595959", "#bfbfbf", "#262626", "#595959"],
        major_latin: "Arial",
        minor_latin: "Arial",
        gradient: None,
    },
    Def {
        id: "coral",
        en: "Coral",
        ko: "산호",
        dark: false,
        colors: ["#2f2a2a", "#ffffff", "#4a4e69", "#fff1ec", "#ff6f61", "#ffb88c", "#6b5b95", "#88b04b", "#f7cac9", "#92a8d1", "#e15d44", "#6b5b95"],
        major_latin: "Verdana",
        minor_latin: "Verdana",
        gradient: None,
    },
    Def {
        id: "mint",
        en: "Mint",
        ko: "민트",
        dark: false,
        colors: ["#12302b", "#ffffff", "#1f4e46", "#e9f7f2", "#2ec4b6", "#ff9f1c", "#1a936f", "#114b5f", "#88d498", "#f45b69", "#1a936f", "#114b5f"],
        major_latin: "Bahnschrift",
        minor_latin: "Segoe UI",
        gradient: None,
    },
    Def {
        id: "lavender",
        en: "Lavender",
        ko: "라벤더",
        dark: false,
        colors: ["#241b35", "#ffffff", "#3c2f63", "#f4f0fb", "#7b5ea7", "#c38fff", "#5e60ce", "#ffb4a2", "#48bfe3", "#e5989b", "#5e60ce", "#7b5ea7"],
        major_latin: "Candara",
        minor_latin: "Candara",
        gradient: Some(("#ffffff", "#f1ebfa", 90.0)),
    },
    Def {
        id: "paper",
        en: "Paper",
        ko: "종이",
        dark: false,
        colors: ["#2b2622", "#fbf7ef", "#5c4b3b", "#efe6d6", "#a0522d", "#6b8e23", "#c19a6b", "#4682b4", "#8b5e3c", "#cd853f", "#8b4513", "#6b4c3b"],
        major_latin: "Cambria",
        minor_latin: "Georgia",
        gradient: None,
    },
    Def {
        id: "nordic",
        en: "Nordic",
        ko: "노르딕",
        dark: false,
        colors: ["#2e3440", "#ffffff", "#3b4252", "#eceff4", "#5e81ac", "#88c0d0", "#bf616a", "#d08770", "#a3be8c", "#b48ead", "#5e81ac", "#b48ead"],
        major_latin: "Segoe UI Light",
        minor_latin: "Segoe UI",
        gradient: None,
    },
    Def {
        id: "vivid",
        en: "Vivid",
        ko: "선명",
        dark: false,
        colors: ["#1a1a2e", "#ffffff", "#16213e", "#f5f7ff", "#ff006e", "#3a86ff", "#ffbe0b", "#8338ec", "#fb5607", "#06d6a0", "#3a86ff", "#8338ec"],
        major_latin: "Arial Black",
        minor_latin: "Arial",
        gradient: None,
    },
    Def {
        id: "sakura",
        en: "Cherry Blossom",
        ko: "벚꽃",
        dark: false,
        colors: ["#3b2730", "#fffafc", "#6d3b4f", "#fbe9f0", "#e75480", "#f4a6c0", "#8e6c88", "#7fb069", "#c0577c", "#5c80bc", "#c0577c", "#8e6c88"],
        major_latin: "Georgia",
        minor_latin: "Calibri",
        gradient: Some(("#fffafc", "#fde8f0", 90.0)),
    },
    Def {
        id: "midnight",
        en: "Midnight",
        ko: "한밤",
        dark: true,
        colors: ["#0f172a", "#f8fafc", "#1e293b", "#cbd5e1", "#38bdf8", "#a78bfa", "#f472b6", "#facc15", "#34d399", "#fb923c", "#7dd3fc", "#c4b5fd"],
        major_latin: "Segoe UI Semibold",
        minor_latin: "Segoe UI",
        gradient: None,
    },
    Def {
        id: "charcoal",
        en: "Charcoal",
        ko: "차콜",
        dark: true,
        colors: ["#1f1f1f", "#f2f2f2", "#2d2d2d", "#bfbfbf", "#f5a623", "#4a90e2", "#7ed321", "#d0021b", "#9b9b9b", "#50e3c2", "#f5a623", "#bd10e0"],
        major_latin: "Calibri Light",
        minor_latin: "Calibri",
        gradient: None,
    },
    Def {
        id: "aurora",
        en: "Aurora",
        ko: "오로라",
        dark: true,
        colors: ["#0b1026", "#ffffff", "#141b3d", "#c9d4ff", "#00f5d4", "#9b5de5", "#f15bb5", "#fee440", "#00bbf9", "#ff8fab", "#00bbf9", "#9b5de5"],
        major_latin: "Century Gothic",
        minor_latin: "Century Gothic",
        gradient: Some(("#0b1026", "#2a1250", 135.0)),
    },
    Def {
        id: "royal",
        en: "Royal",
        ko: "로열",
        dark: true,
        colors: ["#1b1035", "#fdf8ec", "#2c1a55", "#e6d9b8", "#d4af37", "#8e7cc3", "#c27ba0", "#76a5af", "#e69138", "#93c47d", "#d4af37", "#c27ba0"],
        major_latin: "Cambria",
        minor_latin: "Calibri",
        gradient: Some(("#1b1035", "#341d63", 90.0)),
    },
    Def {
        id: "tech",
        en: "Neon",
        ko: "네온",
        dark: true,
        colors: ["#0a0a0f", "#e8f6ff", "#14141f", "#9fb3c8", "#00e5ff", "#76ff03", "#ff4081", "#ffd740", "#7c4dff", "#ff6e40", "#00e5ff", "#7c4dff"],
        major_latin: "Consolas",
        minor_latin: "Segoe UI",
        gradient: None,
    },
    Def {
        id: "forestNight",
        en: "Deep Forest",
        ko: "깊은 숲",
        dark: true,
        colors: ["#0f1f17", "#f1f7ee", "#1c3326", "#b7cfc0", "#7bd389", "#f9c74f", "#43aa8b", "#f3722c", "#90be6d", "#577590", "#7bd389", "#f9c74f"],
        major_latin: "Georgia",
        minor_latin: "Candara",
        gradient: Some(("#0f1f17", "#1d3a2a", 90.0)),
    },
    Def {
        id: "ember",
        en: "Ember",
        ko: "불씨",
        dark: true,
        colors: ["#1a0f0a", "#fff4e8", "#2b1810", "#e8c9b0", "#ff7b00", "#ffb703", "#e63946", "#2a9d8f", "#f4a261", "#8ecae6", "#ffb703", "#e76f51"],
        major_latin: "Trebuchet MS",
        minor_latin: "Trebuchet MS",
        gradient: Some(("#1a0f0a", "#3a1c10", 120.0)),
    },
];

fn build(d: &Def, lang: &str) -> Theme {
    let mut colors = ThemeColors::default();
    for (slot, value) in ThemeColors::SLOTS.iter().zip(d.colors.iter()) {
        colors.set(slot, value.to_string());
    }
    let bg = if d.dark { d.colors[0] } else { d.colors[1] };
    let background = match d.gradient {
        Some((a, b, angle)) => Fill::Gradient { stops: vec![Stop::new(0.0, a), Stop::new(1.0, b)], angle, radial: false },
        None => Fill::scheme(bg, "bg1"),
    };
    Theme {
        id: d.id.into(),
        name: if lang.starts_with("ko") { d.ko.into() } else { d.en.into() },
        colors,
        fonts: ThemeFonts { major: "Malgun Gothic".into(), minor: "Malgun Gothic".into(), major_latin: d.major_latin.into(), minor_latin: d.minor_latin.into() },
        background,
        dark: d.dark,
    }
}

pub fn default_theme() -> Theme {
    build(&DEFS[0], "en")
}

pub fn all(lang: &str) -> Vec<Theme> {
    DEFS.iter().map(|d| build(d, lang)).collect()
}

pub fn by_id(id: &str, lang: &str) -> Option<Theme> {
    DEFS.iter().find(|d| d.id.eq_ignore_ascii_case(id)).map(|d| build(d, lang))
}

/// Gives an imported theme the id of the built-in theme with the same colours and fonts.
pub fn identify(theme: &mut Theme) {
    let same = |d: &Def| {
        ThemeColors::SLOTS.iter().zip(d.colors.iter()).all(|(slot, c)| theme.colors.slot(slot).is_some_and(|v| v.eq_ignore_ascii_case(c)))
            && theme.fonts.major_latin == d.major_latin
            && theme.fonts.minor_latin == d.minor_latin
            && theme.dark == d.dark
    };
    if let Some(d) = DEFS.iter().find(|d| same(d)) {
        theme.id = d.id.into();
    }
}

/// The colour a scheme reference stands for in a theme ("tx1"/"bg1"/… follow the dark mapping).
pub fn resolve(theme: &Theme, scheme: &str) -> Option<(String, f64)> {
    let (slot, mods) = util::parse_scheme(scheme);
    let mapped = map_slot(theme.dark, &slot);
    let base = theme.colors.slot(mapped)?;
    Some(util::apply_mods(base, &mods))
}

/// tx1/bg1/tx2/bg2 → the dark/light slot they stand for.
pub fn map_slot(dark: bool, slot: &str) -> &str {
    match (slot, dark) {
        ("tx1", false) => "dk1",
        ("bg1", false) => "lt1",
        ("tx2", false) => "dk2",
        ("bg2", false) => "lt2",
        ("tx1", true) => "lt1",
        ("bg1", true) => "dk1",
        ("tx2", true) => "lt2",
        ("bg2", true) => "dk2",
        _ => slot,
    }
}

/// The main text colour of a theme.
pub fn text_color(theme: &Theme) -> String {
    resolve(theme, "tx1").map(|c| c.0).unwrap_or_else(|| "#000000".into())
}

/// Recolours one fill / line / run reference from its scheme.
fn recolor(theme: &Theme, color: &mut String, scheme: &Option<String>) {
    if let Some(s) = scheme {
        if let Some((c, _)) = resolve(theme, s) {
            *color = c;
        }
    }
}

fn recolor_fill(theme: &Theme, fill: &mut Fill) {
    match fill {
        Fill::Solid { color, scheme, .. } => recolor(theme, color, scheme),
        Fill::Gradient { stops, .. } => {
            for s in stops {
                recolor(theme, &mut s.color, &s.scheme);
            }
        }
        _ => {}
    }
}

fn recolor_text(theme: &Theme, body: &mut TextBody, old: &Theme) {
    for p in &mut body.paragraphs {
        for r in &mut p.runs {
            recolor(theme, &mut r.color, &r.color_scheme);
            swap_font(&mut r.font, &old.fonts, &theme.fonts);
            swap_font(&mut r.font_ea, &old.fonts, &theme.fonts);
        }
        if let Some(b) = &mut p.bullet {
            if let Some(c) = &mut b.color {
                // Bullet colours keep their scheme in the text colour; follow the text.
                if let Some(first) = p.runs.first() {
                    if first.color_scheme.is_some() && *c != first.color {
                        *c = first.color.clone();
                    }
                }
            }
        }
    }
}

/// Fonts that were the old theme's follow the new theme's.
fn swap_font(font: &mut String, old: &ThemeFonts, new: &ThemeFonts) {
    if font.is_empty() {
        return;
    }
    if *font == old.major_latin {
        *font = new.major_latin.clone();
    } else if *font == old.minor_latin {
        *font = new.minor_latin.clone();
    } else if *font == old.major {
        *font = new.major.clone();
    } else if *font == old.minor {
        *font = new.minor.clone();
    }
}

/// A plain colour that is one of the old theme's accents belongs to the theme: it follows it from now on.
fn adopt(old: &Theme, color: &str, scheme: &mut Option<String>) {
    if scheme.is_none() {
        let slot = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].into_iter().find(|s| old.colors.slot(s).is_some_and(|c| c.eq_ignore_ascii_case(color)));
        *scheme = slot.map(String::from);
    }
}

/// Applies a theme: theme colours, fonts and the background follow it.
pub fn apply(pres: &mut Pres, theme: Theme) {
    let old = pres.theme.clone();
    for slide in &mut pres.slides {
        for e in &mut slide.elements {
            e.walk_mut(&mut |e| {
                if let Some(Fill::Solid { color, scheme, .. }) = &mut e.fill {
                    adopt(&old, color, scheme);
                }
                if let Some(l) = &mut e.line {
                    adopt(&old, &l.color, &mut l.scheme);
                }
            });
        }
    }
    for slide in &mut pres.slides {
        if let Some(bg) = &mut slide.background {
            recolor_fill(&theme, bg);
        }
        for e in &mut slide.elements {
            e.walk_mut(&mut |e| {
                if let Some(f) = &mut e.fill {
                    recolor_fill(&theme, f);
                }
                if let Some(l) = &mut e.line {
                    recolor(&theme, &mut l.color, &l.scheme);
                }
                if let Some(t) = &mut e.text {
                    recolor_text(&theme, t, &old);
                }
                if let Some(table) = &mut e.table {
                    for row in &mut table.rows {
                        for cell in row {
                            if let Some(f) = &mut cell.fill {
                                recolor_fill(&theme, f);
                            }
                            recolor_text(&theme, &mut cell.text, &old);
                            if let Some(b) = &mut cell.borders {
                                for l in [&mut b.l, &mut b.t, &mut b.r, &mut b.b].into_iter().flatten() {
                                    recolor(&theme, &mut l.color, &l.scheme);
                                }
                            }
                        }
                    }
                }
                if let Some(chart) = &mut e.chart {
                    // Series colours that were the old accents follow the new ones.
                    for (i, s) in chart.series.iter_mut().enumerate() {
                        let slot = format!("accent{}", i % 6 + 1);
                        if let (Some(c), Some(old_c)) = (&s.color, old.colors.slot(&slot)) {
                            if c.eq_ignore_ascii_case(old_c) {
                                s.color = theme.colors.slot(&slot).map(String::from);
                            }
                        }
                    }
                }
            });
        }
    }
    pres.theme = theme;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sixteen_or_more_light_and_dark() {
        let all = all("ko");
        assert!(all.len() >= 16);
        assert!(all.iter().any(|t| t.dark) && all.iter().any(|t| !t.dark));
        let mut ids: Vec<&str> = all.iter().map(|t| t.id.as_str()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), all.len());
        for t in &all {
            // Text stands out from the background.
            let bg = match &t.background {
                Fill::Solid { color, .. } => color.clone(),
                Fill::Gradient { stops, .. } => stops[0].color.clone(),
                _ => unreachable!(),
            };
            let d = (util::luminance(&bg) - util::luminance(&text_color(t))).abs();
            assert!(d > 0.6, "{}: {d}", t.id);
            assert_eq!(t.fonts.major, "Malgun Gothic");
        }
    }

    #[test]
    fn dark_mapping() {
        let t = by_id("midnight", "en").unwrap();
        assert_eq!(resolve(&t, "tx1").unwrap().0, t.colors.lt1);
        assert_eq!(resolve(&t, "bg1").unwrap().0, t.colors.dk1);
        let l = by_id("default", "en").unwrap();
        assert_eq!(resolve(&l, "tx1").unwrap().0, "#000000");
    }
}
