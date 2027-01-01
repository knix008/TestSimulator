//! The built-in table styles: the 74 designs of the presentation file format's preset table styles (no style,
//! themed 1–2, light 1–3, medium 1–4, dark 1–2, each plain and in the six accents) with their style ids.
//!
//! A style id is `family-accentN` (`accent0` = the plain design), or `none` (no style, no grid) and `grid`
//! (no style, table grid). `cell_look` gives what a style paints on one cell (fill, text, bold, the four
//! sides); the page draws the same (`src/slide/tablestyles.js`), pptx names the style by its id (`guid`),
//! odp and ppt get the painted cells.

use crate::model::{Table, Theme};
use crate::{themes, util};
use std::fmt::Write;

/// A theme slot of a style: its accent, the next accent (dark 2's header) or a fixed slot.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Slot {
    A,
    Next,
    S(&'static str),
}

/// How the slot's colour is changed (fractions as DrawingML takes them: tint 0.2 = 20 % of the colour, the rest white).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tone {
    Plain,
    Tint(f64),
    Shade(f64),
    Alpha(f64),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Clr(pub Slot, pub Tone);

/// A border: colour and width (pt).
pub type Bd = Option<(Clr, f64)>;

/// What a part of the table (whole, bands, first row …) paints.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Part {
    pub fill: Option<Clr>,
    pub text: Option<Clr>,
    pub bold: bool,
    pub left: Bd,
    pub right: Bd,
    pub top: Bd,
    pub bottom: Bd,
    pub inside_h: Bd,
    pub inside_v: Bd,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Parts {
    /// The table's background under every cell.
    pub bg: Option<Clr>,
    pub whole: Part,
    pub band1h: Part,
    pub band1v: Part,
    pub band2v: Part,
    pub first_row: Part,
    pub last_row: Part,
    pub first_col: Part,
    pub last_col: Part,
}

const FAMILIES: [(&str, &str); 11] = [
    ("themed1", "Themed Style 1"),
    ("themed2", "Themed Style 2"),
    ("light1", "Light Style 1"),
    ("light2", "Light Style 2"),
    ("light3", "Light Style 3"),
    ("medium1", "Medium Style 1"),
    ("medium2", "Medium Style 2"),
    ("medium3", "Medium Style 3"),
    ("medium4", "Medium Style 4"),
    ("dark1", "Dark Style 1"),
    ("dark2", "Dark Style 2"),
];

/// Every style: (id, style id in files), in gallery order.
pub const STYLES: [(&str, &str); 74] = [
    ("none", "{2D5ABB26-0587-4C30-8999-92F81FD0307C}"),
    ("themed1-accent1", "{3C2FFA5D-87B4-456A-9821-1D502468CF0F}"),
    ("themed1-accent2", "{284E427A-3D55-4303-BF80-6455036E1DE7}"),
    ("themed1-accent3", "{69C7853C-536D-4A76-A0AE-DD22124D55A5}"),
    ("themed1-accent4", "{775DCB02-9BB8-47FD-8907-85C794F793BA}"),
    ("themed1-accent5", "{35758FB7-9AC5-4552-8A53-C91805E547FA}"),
    ("themed1-accent6", "{08FB837D-C827-4EFA-A057-4D05807E0F7C}"),
    ("grid", "{5940675A-B579-460E-94D1-54222C63F5DA}"),
    ("themed2-accent1", "{D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7}"),
    ("themed2-accent2", "{18603FDC-E32A-4AB5-989C-0864C3EAD2B8}"),
    ("themed2-accent3", "{306799F8-075E-4A3A-A7F6-7FBC6576F1A4}"),
    ("themed2-accent4", "{E269D01E-BC32-4049-B463-5C60D7B0CCD2}"),
    ("themed2-accent5", "{327F97BB-C833-4FB7-BDE5-3F7075034690}"),
    ("themed2-accent6", "{638B1855-1B75-4FBE-930C-398BA8C253C6}"),
    ("light1-accent0", "{9D7B26C5-4107-4FEC-AEDC-1716B250A1EF}"),
    ("light1-accent1", "{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}"),
    ("light1-accent2", "{0E3FDE45-AF77-4B5C-9715-49D594BDF05E}"),
    ("light1-accent3", "{C083E6E3-FA7D-4D7B-A595-EF9225AFEA82}"),
    ("light1-accent4", "{D27102A9-8310-4765-A935-A1911B00CA55}"),
    ("light1-accent5", "{5FD0F851-EC5A-4D38-B0AD-8093EC10F338}"),
    ("light1-accent6", "{68D230F3-CF80-4859-8CE7-A43EE81993B5}"),
    ("light2-accent0", "{7E9639D4-E3E2-4D34-9284-5A2195B3D0D7}"),
    ("light2-accent1", "{69012ECD-51FC-41F1-AA8D-1B2483CD663E}"),
    ("light2-accent2", "{72833802-FEF1-4C79-8D5D-14CF1EAF98D9}"),
    ("light2-accent3", "{F2DE63D5-997A-4646-A377-4702673A728D}"),
    ("light2-accent4", "{17292A2E-F333-43FB-9621-5CBBE7FDCDCB}"),
    ("light2-accent5", "{5A111915-BE36-4E01-A7E5-04B1672EAD32}"),
    ("light2-accent6", "{912C8C85-51F0-491E-9774-3900AFEF0FD7}"),
    ("light3-accent0", "{616DA210-FB5B-4158-B5E0-FEB733F419BA}"),
    ("light3-accent1", "{BC89EF96-8CEA-46FF-86C4-4CE0E7609802}"),
    ("light3-accent2", "{5DA37D80-6434-44D0-A028-1B22A696006F}"),
    ("light3-accent3", "{8799B23B-EC83-4686-B30A-512413B5E67A}"),
    ("light3-accent4", "{ED083AE6-46FA-4A59-8FB0-9F97EB10719F}"),
    ("light3-accent5", "{BDBED569-4797-4DF1-A0F4-6AAB3CD982D8}"),
    ("light3-accent6", "{E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3}"),
    ("medium1-accent0", "{793D81CF-94F2-401A-BA57-92F5A7B2D0C5}"),
    ("medium1-accent1", "{B301B821-A1FF-4177-AEE7-76D212191A09}"),
    ("medium1-accent2", "{9DCAF9ED-07DC-4A11-8D7F-57B35C25682E}"),
    ("medium1-accent3", "{1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90}"),
    ("medium1-accent4", "{1E171933-4619-4E11-9A3F-F7608DF75F80}"),
    ("medium1-accent5", "{FABFCF23-3B69-468F-B69F-88F6DE6A72F2}"),
    ("medium1-accent6", "{10A1B5D5-9B99-4C35-A422-299274C87663}"),
    ("medium2-accent0", "{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}"),
    ("medium2-accent1", "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"),
    ("medium2-accent2", "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}"),
    ("medium2-accent3", "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}"),
    ("medium2-accent4", "{00A15C55-8517-42AA-B614-E9B94910E393}"),
    ("medium2-accent5", "{7DF18680-E054-41AD-8BC1-D1AEF772440D}"),
    ("medium2-accent6", "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}"),
    ("medium3-accent0", "{8EC20E35-A176-4012-BC5E-935CFFF8708E}"),
    ("medium3-accent1", "{6E25E649-3F16-4E02-A733-19D2CDBF48F0}"),
    ("medium3-accent2", "{85BE263C-DBD7-4A20-BB59-AAB30ACAA65A}"),
    ("medium3-accent3", "{EB344D84-9AFB-497E-A393-DC336BA19D2E}"),
    ("medium3-accent4", "{EB9631B5-78F2-41C9-869B-9F39066F8104}"),
    ("medium3-accent5", "{74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6}"),
    ("medium3-accent6", "{2A488322-F2BA-4B5B-9748-0D474271808F}"),
    ("medium4-accent0", "{D7AC3CCA-C797-4891-BE02-D94E43425B78}"),
    ("medium4-accent1", "{69CF1AB2-1976-4502-BF36-3FF5EA218861}"),
    ("medium4-accent2", "{8A107856-5554-42FB-B03E-39F5DBC370BA}"),
    ("medium4-accent3", "{0505E3EF-67EA-436B-97B2-0124C06EBD24}"),
    ("medium4-accent4", "{C4B1156A-380E-4F78-BDF5-A606A8083BF9}"),
    ("medium4-accent5", "{22838BEF-8BB2-4498-84A7-C5851F593DF1}"),
    ("medium4-accent6", "{16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4}"),
    ("dark1-accent0", "{E8034E78-7F5D-4C2E-B375-FC64B27BC917}"),
    ("dark1-accent1", "{125E5076-3810-47DD-B79F-674D7AD40C01}"),
    ("dark1-accent2", "{37CE84F3-28C3-443E-9E96-99CF82512B78}"),
    ("dark1-accent3", "{D03447BB-5D67-496B-8E87-E561075AD55C}"),
    ("dark1-accent4", "{E929F9F4-4A8F-4326-A1B4-22849713DDAB}"),
    ("dark1-accent5", "{8FD4443E-F989-4FC4-A0C8-D5A2AF1F390B}"),
    ("dark1-accent6", "{AF606853-7671-496A-8E4F-DF71F8EC918B}"),
    ("dark2-accent0", "{5202B0CA-FC54-4496-8BCA-5EF66A818D29}"),
    ("dark2-accent1", "{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}"),
    ("dark2-accent3", "{91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28}"),
    ("dark2-accent5", "{46F890A9-2807-4EBB-B81D-B2AA78EC7F39}"),
];

/// Ids other writers used for the same styles (an older id of medium 2 accent 2 is common).
const ALIASES: [(&str, &str); 1] = [("medium2-accent2", "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}")];

/// (family, accent) of a style id; unknown ids are medium 2 accent 1, empty is the default.
pub fn parse(id: &str) -> (&'static str, usize) {
    match id {
        "none" | "nogrid" | "themed1-accent0" | "themed1" => return ("none", 0),
        "grid" | "themed2-accent0" | "themed2" => return ("grid", 0),
        _ => {}
    }
    let (family, accent) = id.split_once("-accent").unwrap_or((id, "0"));
    let n: usize = accent.parse().unwrap_or(0).min(6);
    match FAMILIES.iter().find(|f| f.0 == family) {
        // Dark 2 comes in pairs: accent 1/2, 3/4, 5/6.
        Some(f) if f.0 == "dark2" => (f.0, if n == 0 { 0 } else { (n - 1) / 2 * 2 + 1 }),
        Some(f) => (f.0, n),
        None => ("medium2", 1),
    }
}

/// The id a style is kept under (aliases and pairs made one).
pub fn normalize(id: &str) -> String {
    match parse(if id.is_empty() { "medium2-accent1" } else { id }) {
        ("none", _) => "none".into(),
        ("grid", _) => "grid".into(),
        (f, n) => format!("{f}-accent{n}"),
    }
}

/// The style id the file format knows the style by.
pub fn guid(id: &str) -> &'static str {
    let id = normalize(id);
    STYLES.iter().find(|s| s.0 == id).map_or(STYLES[43].1, |s| s.1)
}

/// The style of a style id from a file (None: not a built-in one).
pub fn from_guid(guid: &str) -> Option<String> {
    let g = guid.trim();
    STYLES.iter().chain(ALIASES.iter()).find(|s| s.1.eq_ignore_ascii_case(g)).map(|s| s.0.to_string())
}

/// The English name files use ("Medium Style 2 - Accent 1", "No Style, Table Grid").
pub fn english_name(id: &str) -> String {
    match parse(id) {
        ("none", _) => "No Style, No Grid".into(),
        ("grid", _) => "No Style, Table Grid".into(),
        ("dark2", n) if n > 0 => format!("Dark Style 2 - Accent {n}/Accent {}", n + 1),
        (f, n) => {
            let name = FAMILIES.iter().find(|x| x.0 == f).map_or("Medium Style 2", |x| x.1);
            if n == 0 { name.to_string() } else { format!("{name} - Accent {n}") }
        }
    }
}

/// A style by its English name (a style defined in a file that we know by name).
pub fn from_name(name: &str) -> Option<String> {
    let lower = name.trim().to_ascii_lowercase();
    if lower.starts_with("no style") {
        return Some(if lower.contains("grid") && !lower.contains("no grid") { "grid".into() } else { "none".into() });
    }
    let (fam, rest) = lower.split_once(" - accent ").unwrap_or((&lower, "0"));
    let n: usize = rest.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0);
    let f = FAMILIES.iter().find(|x| x.1.eq_ignore_ascii_case(fam.trim()))?;
    Some(normalize(&format!("{}-accent{n}", f.0)))
}

const fn c(slot: Slot, tone: Tone) -> Clr {
    Clr(slot, tone)
}
const A: Clr = c(Slot::A, Tone::Plain);
const LT1: Clr = c(Slot::S("lt1"), Tone::Plain);
const DK1: Clr = c(Slot::S("dk1"), Tone::Plain);
const TX1: Clr = c(Slot::S("tx1"), Tone::Plain);
const BG1: Clr = c(Slot::S("bg1"), Tone::Plain);
const fn b(clr: Clr) -> Bd {
    Some((clr, 1.0))
}
const fn bw(clr: Clr, w: f64) -> Bd {
    Some((clr, w))
}

/// The parts of a style.
pub fn parts(id: &str) -> Parts {
    let (family, n) = parse(id);
    let tint = |k: f64| c(Slot::A, Tone::Tint(k));
    let alpha = |k: f64| c(Slot::A, Tone::Alpha(k));
    let head = |p: Part| Part { bold: true, ..p };
    let mut p = Parts::default();
    match family {
        "none" => p.whole.text = Some(TX1),
        "grid" => {
            p.whole = Part { text: Some(TX1), left: b(TX1), right: b(TX1), top: b(TX1), bottom: b(TX1), inside_h: b(TX1), inside_v: b(TX1), ..Default::default() };
        }
        "themed1" => {
            p.whole = Part { text: Some(DK1), left: b(A), right: b(A), top: b(A), bottom: b(A), inside_h: b(A), inside_v: b(A), ..Default::default() };
            p.first_row = head(Part { fill: Some(A), text: Some(LT1), left: b(A), right: b(A), top: b(A), bottom: b(LT1), ..Default::default() });
            p.last_row = head(Part { left: b(A), right: b(A), top: b(A), bottom: b(A), ..Default::default() });
            p.first_col = head(Part { left: b(A), right: b(A), top: b(A), bottom: b(A), inside_h: b(A), ..Default::default() });
            p.last_col = p.first_col;
            p.band1h.fill = Some(alpha(0.4));
            p.band1v.fill = Some(alpha(0.4));
        }
        "themed2" => {
            let edge = b(c(Slot::A, Tone::Tint(0.5)));
            p.bg = Some(A);
            p.whole = Part { text: Some(LT1), left: edge, right: edge, top: edge, bottom: edge, ..Default::default() };
            p.first_row = head(Part { text: Some(LT1), bottom: b(LT1), ..Default::default() });
            p.last_row = head(Part { top: b(LT1), ..Default::default() });
            p.first_col = head(Part { right: b(LT1), ..Default::default() });
            p.last_col = head(Part { left: b(LT1), ..Default::default() });
            p.band1h.fill = Some(c(Slot::S("lt1"), Tone::Alpha(0.2)));
            p.band1v.fill = p.band1h.fill;
        }
        "light1" => {
            p.whole = Part { text: Some(TX1), top: b(A), bottom: b(A), ..Default::default() };
            p.first_row = head(Part { text: Some(TX1), bottom: b(A), ..Default::default() });
            p.last_row = head(Part { top: b(A), ..Default::default() });
            p.first_col = head(Part::default());
            p.last_col = head(Part::default());
            p.band1h.fill = Some(alpha(0.2));
            p.band1v.fill = Some(alpha(0.2));
        }
        "light2" => {
            p.whole = Part { text: Some(TX1), left: b(A), right: b(A), top: b(A), bottom: b(A), ..Default::default() };
            p.first_row = head(Part { fill: Some(A), text: Some(BG1), ..Default::default() });
            p.last_row = head(Part { top: bw(A, 2.0), ..Default::default() });
            p.first_col = head(Part::default());
            p.last_col = head(Part::default());
            p.band1h = Part { top: b(A), bottom: b(A), ..Default::default() };
            p.band1v = Part { left: b(A), right: b(A), ..Default::default() };
            p.band2v = p.band1v;
        }
        "light3" => {
            p.whole = Part { text: Some(TX1), left: b(A), right: b(A), top: b(A), bottom: b(A), inside_h: b(A), inside_v: b(A), ..Default::default() };
            p.first_row = head(Part { text: Some(A), bottom: bw(A, 2.0), ..Default::default() });
            p.last_row = head(Part { top: bw(A, 2.0), ..Default::default() });
            p.first_col = head(Part::default());
            p.last_col = head(Part::default());
            p.band1h.fill = Some(alpha(0.2));
            p.band1v.fill = Some(alpha(0.2));
        }
        "medium1" => {
            p.whole = Part { fill: Some(LT1), text: Some(DK1), left: b(A), right: b(A), top: b(A), bottom: b(A), inside_h: b(A), ..Default::default() };
            p.first_row = head(Part { fill: Some(A), text: Some(LT1), ..Default::default() });
            p.last_row = head(Part { fill: Some(LT1), top: bw(A, 3.0), ..Default::default() });
            p.first_col = head(Part::default());
            p.last_col = head(Part::default());
            p.band1h.fill = Some(tint(0.2));
            p.band1v.fill = Some(tint(0.2));
        }
        "medium3" => {
            let rule = bw(DK1, 2.0);
            p.whole = Part { fill: Some(LT1), text: Some(DK1), top: rule, bottom: rule, ..Default::default() };
            p.first_row = head(Part { fill: Some(A), text: Some(LT1), bottom: rule, ..Default::default() });
            p.last_row = head(Part { fill: Some(LT1), top: rule, ..Default::default() });
            p.first_col = head(Part { fill: Some(A), text: Some(LT1), ..Default::default() });
            p.last_col = p.first_col;
            p.band1h.fill = Some(c(Slot::S("dk1"), Tone::Tint(0.2)));
            p.band1v.fill = p.band1h.fill;
        }
        "medium4" => {
            p.whole = Part { fill: Some(tint(0.2)), text: Some(DK1), left: b(A), right: b(A), top: b(A), bottom: b(A), inside_h: b(A), inside_v: b(A), ..Default::default() };
            p.first_row = head(Part { fill: Some(tint(0.2)), text: Some(A), ..Default::default() });
            p.last_row = head(Part { fill: Some(c(Slot::S("dk1"), Tone::Tint(0.2))), top: bw(DK1, 2.0), ..Default::default() });
            p.first_col = head(Part::default());
            p.last_col = head(Part::default());
            p.band1h.fill = Some(tint(0.4));
            p.band1v.fill = Some(tint(0.4));
        }
        "dark1" => {
            // Plain: greys from black (tints); with an accent: the accent darkened (shades).
            let tone = |k: f64| if n == 0 { c(Slot::A, Tone::Tint(1.0 - k * 0.5)) } else { c(Slot::A, Tone::Shade(k)) };
            let rule = bw(LT1, 2.0);
            p.whole = Part { fill: Some(tone(0.2)), text: Some(LT1), ..Default::default() };
            p.first_row = head(Part { fill: Some(DK1), text: Some(LT1), bottom: rule, ..Default::default() });
            p.last_row = head(Part { fill: Some(tone(0.2)), text: Some(LT1), top: rule, ..Default::default() });
            p.first_col = head(Part { fill: Some(tone(0.6)), text: Some(LT1), right: rule, ..Default::default() });
            p.last_col = head(Part { fill: Some(tone(0.6)), text: Some(LT1), left: rule, ..Default::default() });
            p.band1h.fill = Some(tone(0.4));
            p.band1v.fill = Some(tone(0.4));
        }
        "dark2" => {
            p.whole = Part { fill: Some(tint(0.2)), text: Some(DK1), ..Default::default() };
            p.first_row = head(Part { fill: Some(if n == 0 { DK1 } else { c(Slot::Next, Tone::Plain) }), text: Some(LT1), ..Default::default() });
            p.last_row = head(Part { fill: Some(tint(0.2)), top: bw(DK1, 2.0), ..Default::default() });
            p.first_col = head(Part::default());
            p.last_col = head(Part::default());
            p.band1h.fill = Some(tint(0.4));
            p.band1v.fill = Some(tint(0.4));
        }
        // medium2
        _ => {
            p.whole = Part { fill: Some(tint(0.2)), text: Some(DK1), left: b(LT1), right: b(LT1), top: b(LT1), bottom: b(LT1), inside_h: b(LT1), inside_v: b(LT1), ..Default::default() };
            p.first_row = head(Part { fill: Some(A), text: Some(LT1), bottom: bw(LT1, 3.0), ..Default::default() });
            p.last_row = head(Part { fill: Some(A), text: Some(LT1), top: bw(LT1, 3.0), ..Default::default() });
            p.first_col = head(Part { fill: Some(A), text: Some(LT1), ..Default::default() });
            p.last_col = p.first_col;
            p.band1h.fill = Some(tint(0.4));
            p.band1v.fill = Some(tint(0.4));
        }
    }
    p
}

/// The theme slot a style colour stands for (accent0 = the family's plain colour).
pub fn slot_name(id: &str, clr: Clr) -> String {
    let (family, n) = parse(id);
    match clr.0 {
        Slot::S(s) => s.into(),
        Slot::Next => format!("accent{}", (n + 1).min(6)),
        Slot::A if n > 0 => format!("accent{n}"),
        Slot::A => if family.starts_with("light") || family == "grid" || family == "none" { "tx1" } else { "dk1" }.into(),
    }
}

/// A style colour in a theme: (#rrggbb, alpha).
pub fn resolve(id: &str, clr: Clr, theme: &Theme) -> (String, f64) {
    let slot = slot_name(id, clr);
    let base = themes::resolve(theme, &slot).map(|c| c.0).unwrap_or_else(|| theme.colors.accent1.clone());
    match clr.1 {
        Tone::Plain => (base, 1.0),
        Tone::Tint(k) => (util::apply_mods(&base, &[("tint".into(), k * 100_000.0)]).0, 1.0),
        Tone::Shade(k) => (util::apply_mods(&base, &[("shade".into(), k * 100_000.0)]).0, 1.0),
        Tone::Alpha(k) => (base, k),
    }
}

/// What a style paints on one cell.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Look {
    /// Fill (#rrggbb, alpha); alpha < 1 lets the slide show through.
    pub fill: Option<(String, f64)>,
    pub text: Option<String>,
    /// The theme slot of the text colour ("dk1", "lt1", "accent2" …).
    pub text_slot: Option<String>,
    pub bold: bool,
    /// Left, top, right, bottom: (#rrggbb, width pt).
    pub borders: [Option<(String, f64)>; 4],
}

/// Mixes a colour with alpha over another: the colour seen.
fn over(top: &(String, f64), under: &str) -> String {
    if top.1 >= 0.999 {
        return top.0.clone();
    }
    util::mix(under, &top.0, top.1)
}

/// The look of the cell at rows ri..=re, columns ci..=ce of a table of rows × cols.
#[allow(clippy::too_many_arguments)]
pub fn cell_look(t: &Table, theme: &Theme, ri: usize, ci: usize, re: usize, ce: usize, rows: usize, cols: usize) -> Look {
    let id = if t.style.is_empty() { "medium2-accent1" } else { t.style.as_str() };
    let p = parts(id);
    let last_r = rows.saturating_sub(1);
    let last_c = cols.saturating_sub(1);
    let first_row = t.first_row && ri == 0;
    let last_row = t.last_row && re == last_r && rows > 1;
    let first_col = t.first_col && ci == 0;
    let last_col = t.last_col && ce == last_c && cols > 1;
    let body_r = ri as isize - isize::from(t.first_row);
    let body_c = ci as isize - isize::from(t.first_col);
    let band_r = t.band_rows && !first_row && !last_row && body_r >= 0 && body_r % 2 == 0;
    let band_c1 = t.band_cols && !first_col && !last_col && body_c >= 0 && body_c % 2 == 0;
    let band_c2 = t.band_cols && !first_col && !last_col && body_c >= 0 && body_c % 2 == 1;
    // Later parts paint over earlier ones; each with the region it covers.
    let all = (0, 0, last_r, last_c);
    let mut layers: Vec<(&Part, (usize, usize, usize, usize))> = vec![(&p.whole, all)];
    if band_c1 {
        layers.push((&p.band1v, (0, ci, last_r, ce)));
    }
    if band_c2 {
        layers.push((&p.band2v, (0, ci, last_r, ce)));
    }
    if band_r {
        layers.push((&p.band1h, (ri, 0, re, last_c)));
    }
    if last_col {
        layers.push((&p.last_col, (0, last_c, last_r, last_c)));
    }
    if first_col {
        layers.push((&p.first_col, (0, 0, last_r, 0)));
    }
    if last_row {
        layers.push((&p.last_row, (last_r, 0, last_r, last_c)));
    }
    if first_row {
        layers.push((&p.first_row, (0, 0, 0, last_c)));
    }
    let mut look = Look::default();
    let mut under = p.bg.map(|bg| resolve(id, bg, theme).0);
    let mut fill: Option<(String, f64)> = under.clone().map(|c| (c, 1.0));
    let mut sides: [Bd; 4] = [None; 4];
    for (part, (r0, c0, r1, c1)) in &layers {
        if let Some(f) = part.fill {
            let got = resolve(id, f, theme);
            fill = Some(match &under {
                Some(u) => (over(&got, u), 1.0),
                None => got,
            });
            if let Some((c, a)) = &fill {
                if *a >= 0.999 {
                    under = Some(c.clone());
                }
            }
        }
        if let Some(tx) = part.text {
            look.text = Some(resolve(id, tx, theme).0);
            look.text_slot = Some(slot_name(id, tx));
        }
        look.bold |= part.bold;
        let edge = [
            if ci == *c0 { part.left } else { part.inside_v },
            if ri == *r0 { part.top } else { part.inside_h },
            if ce == *c1 { part.right } else { part.inside_v },
            if re == *r1 { part.bottom } else { part.inside_h },
        ];
        for (k, e) in edge.into_iter().enumerate() {
            if e.is_some() {
                sides[k] = e;
            }
        }
    }
    look.fill = fill;
    look.borders = sides.map(|s| s.map(|(clr, w)| (resolve(id, clr, theme).0, w)));
    look
}

fn clr_xml(id: &str, clr: Clr) -> String {
    let slot = slot_name(id, clr);
    let m = match clr.1 {
        Tone::Plain => String::new(),
        Tone::Tint(k) => format!(r#"<a:tint val="{}"/>"#, (k * 100_000.0).round() as i64),
        Tone::Shade(k) => format!(r#"<a:shade val="{}"/>"#, (k * 100_000.0).round() as i64),
        Tone::Alpha(k) => format!(r#"<a:alpha val="{}"/>"#, (k * 100_000.0).round() as i64),
    };
    if m.is_empty() { format!(r#"<a:schemeClr val="{slot}"/>"#) } else { format!(r#"<a:schemeClr val="{slot}">{m}</a:schemeClr>"#) }
}

fn part_xml(id: &str, tag: &str, part: &Part) -> String {
    let mut s = format!("<a:{tag}>");
    if part.text.is_some() || part.bold {
        let color = part.text.map(|t| clr_xml(id, t)).unwrap_or_else(|| r#"<a:schemeClr val="tx1"/>"#.into());
        let _ = write!(s, r#"<a:tcTxStyle{}><a:fontRef idx="minor"><a:prstClr val="black"/></a:fontRef>{color}</a:tcTxStyle>"#, if part.bold { r#" b="on""# } else { "" });
    }
    s.push_str("<a:tcStyle><a:tcBdr>");
    for (k, bd) in [("left", part.left), ("right", part.right), ("top", part.top), ("bottom", part.bottom), ("insideH", part.inside_h), ("insideV", part.inside_v)] {
        if let Some((clr, w)) = bd {
            let _ = write!(s, r#"<a:{k}><a:ln w="{}" cmpd="sng"><a:solidFill>{}</a:solidFill></a:ln></a:{k}>"#, (w * 12700.0).round() as i64, clr_xml(id, clr));
        }
    }
    s.push_str("</a:tcBdr>");
    if let Some(f) = part.fill {
        let _ = write!(s, "<a:fill><a:solidFill>{}</a:solidFill></a:fill>", clr_xml(id, f));
    }
    let _ = write!(s, "</a:tcStyle></a:{tag}>");
    s
}

/// The style's definition for a package's `tableStyles.xml`.
pub fn def_xml(id: &str) -> String {
    let p = parts(id);
    let mut s = format!(r#"<a:tblStyle styleId="{}" styleName="{}">"#, guid(id), english_name(id));
    if let Some(bg) = p.bg {
        let _ = write!(s, "<a:tblBg><a:solidFill>{}</a:solidFill></a:tblBg>", clr_xml(id, bg));
    }
    for (tag, part) in [("wholeTbl", &p.whole), ("band1H", &p.band1h), ("band2H", &Part::default()), ("band1V", &p.band1v), ("band2V", &p.band2v), ("lastCol", &p.last_col), ("firstCol", &p.first_col), ("lastRow", &p.last_row), ("firstRow", &p.first_row)] {
        s.push_str(&part_xml(id, tag, part));
    }
    s.push_str("</a:tblStyle>");
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_style_has_its_own_id() {
        let mut ids: Vec<&str> = STYLES.iter().map(|s| s.1).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), 74);
        for (id, g) in STYLES {
            assert_eq!(guid(id), g, "{id}");
            assert_eq!(from_guid(g).as_deref(), Some(id));
            assert_eq!(normalize(id), id);
            assert_eq!(from_name(&english_name(id)).as_deref(), Some(id), "{id}");
        }
        assert_eq!(guid("medium2-accent1"), "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}");
        assert_eq!(from_guid("{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}").as_deref(), Some("medium2-accent2"));
        assert_eq!(normalize("dark2-accent2"), "dark2-accent1");
        assert_eq!(normalize("themed2-accent0"), "grid");
        assert_eq!(normalize(""), "medium2-accent1");
    }

    #[test]
    fn looks_of_cells() {
        let theme = Theme::default();
        let mut t = Table { style: "medium2-accent1".into(), ..Default::default() };
        let head = cell_look(&t, &theme, 0, 0, 0, 0, 3, 3);
        assert_eq!(head.fill.as_ref().unwrap().0, theme.colors.accent1);
        assert!(head.bold);
        assert_eq!(head.text_slot.as_deref(), Some("lt1"));
        assert_eq!(head.borders[3].as_ref().unwrap().1, 3.0);
        let band = cell_look(&t, &theme, 1, 1, 1, 1, 3, 3);
        let plain = cell_look(&t, &theme, 2, 1, 2, 1, 3, 3);
        assert_ne!(band.fill, plain.fill);
        t.style = "light1-accent2".into();
        let head = cell_look(&t, &theme, 0, 1, 0, 1, 3, 3);
        assert!(head.fill.is_none() && head.bold);
        assert_eq!(head.borders[3].as_ref().unwrap().0, theme.colors.accent2);
        assert!(cell_look(&t, &theme, 1, 1, 1, 1, 3, 3).fill.unwrap().1 < 1.0);
        t.style = "grid".into();
        let mid = cell_look(&t, &theme, 1, 1, 1, 1, 3, 3);
        assert!(mid.borders.iter().all(|b| b.is_some()) && !mid.bold);
        t.style = "none".into();
        assert!(cell_look(&t, &theme, 1, 1, 1, 1, 3, 3).borders.iter().all(|b| b.is_none()));
        t.style = "dark2-accent3".into();
        assert_eq!(cell_look(&t, &theme, 0, 0, 0, 0, 3, 3).fill.unwrap().0, theme.colors.accent4);
        t.style = "themed2-accent1".into();
        assert_eq!(cell_look(&t, &theme, 2, 1, 2, 1, 3, 3).fill.unwrap().0, theme.colors.accent1);
        assert!(def_xml("themed2-accent1").contains("<a:tblBg>"));
    }

    #[test]
    fn styles_come_back_from_files() {
        let styles = ["themed1-accent2", "grid", "light2-accent0", "light3-accent6", "medium1-accent3", "medium2-accent2", "medium4-accent1", "dark1-accent2", "dark2-accent5", "none"];
        let mut pres = crate::api::call("slide.new", &serde_json::json!({ "lang": "en" })).unwrap();
        let els: Vec<serde_json::Value> = styles
            .iter()
            .enumerate()
            .map(|(i, s)| serde_json::json!({ "id": format!("t{i}"), "type": "table", "x": 10.0 + i as f64 * 20.0, "y": 10.0, "w": 200.0, "h": 80.0, "table": { "style": s, "colWidths": [100.0, 100.0], "rowHeights": [40.0, 40.0], "rows": [[{ "text": { "paragraphs": [{ "runs": [{ "text": "a" }] }] } }, { "text": { "paragraphs": [] } }], [{ "text": { "paragraphs": [] } }, { "text": { "paragraphs": [] } }]] } }))
            .collect();
        pres["slides"][0]["elements"] = serde_json::Value::Array(els);
        for format in ["pptx", "odp", "ppt"] {
            let data = crate::api::call("slide.export", &serde_json::json!({ "pres": pres, "format": format })).unwrap();
            let back = crate::api::call("slide.import", &serde_json::json!({ "name": format!("t.{format}"), "data": data })).unwrap();
            let got: Vec<String> = back["slides"][0]["elements"].as_array().unwrap().iter().filter(|e| e["type"] == "table").map(|e| e["table"]["style"].as_str().unwrap_or("").to_string()).collect();
            assert_eq!(got, styles, "{format}");
            if format == "pptx" {
                let zip = crate::util::b64_decode(data.as_str().unwrap()).unwrap();
                let text = String::from_utf8_lossy(&zip).to_string();
                assert!(!text.contains("{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}"));
            }
        }
    }
}
