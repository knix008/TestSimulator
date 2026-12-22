//! The document's theme: twelve colours, the heading and body fonts and a set of effects, as the theme
//! part of a .docx package (word/theme/theme1.xml) and a theme file (.thmx) hold them. The colours and
//! fonts have the same names as the presentation's theme (slidecore `Theme`), so the page can offer the
//! same themes in every editor and hand a theme file from one to another.
//!
//! Runs and styles that name a theme font (`w:rFonts w:asciiTheme="minorHAnsi"`) or a theme colour
//! (`w:color w:themeColor="accent1"`) are read with this document's theme, not with fixed defaults.

use crate::util::{self, attr, child, descendant, xml_escape};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::BTreeMap;

/// The colour slots in the order of the file.
pub const SLOTS: [&str; 12] = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
/// The sets of effects there are (shadows and glows of shapes drawn with the theme's styles).
pub const EFFECTS: [&str; 5] = ["standard", "subtle", "moderate", "intense", "glow"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ThemeFonts {
    /// Headings and body: East Asian (Korean) faces, and Latin ones.
    pub major: String,
    pub minor: String,
    pub major_latin: String,
    pub minor_latin: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DocTheme {
    pub name: String,
    /// Slot (dk1 … folHlink) → #rrggbb.
    pub colors: BTreeMap<String, String>,
    pub fonts: ThemeFonts,
    /// One of EFFECTS ("" = standard).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub effects: String,
}

impl DocTheme {
    /// The theme new documents of other programs have (the usual colours and faces).
    pub fn standard() -> DocTheme {
        let colors = ["#000000", "#ffffff", "#44546a", "#e7e6e6", "#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47", "#0563c1", "#954f72"];
        DocTheme {
            name: "Standard".into(),
            colors: SLOTS.iter().zip(colors).map(|(s, c)| (s.to_string(), c.to_string())).collect(),
            fonts: ThemeFonts { major: "Malgun Gothic".into(), minor: "Malgun Gothic".into(), major_latin: "Calibri Light".into(), minor_latin: "Calibri".into() },
            effects: String::new(),
        }
    }

    /// A slot's colour; tx1, bg1, tx2, bg2 and the names of w:themeColor are the slots they map to.
    pub fn color(&self, name: &str) -> Option<&str> {
        let slot = match name {
            "dark1" | "tx1" | "text1" | "dk1" => "dk1",
            "light1" | "bg1" | "background1" | "lt1" => "lt1",
            "dark2" | "tx2" | "text2" | "dk2" => "dk2",
            "light2" | "bg2" | "background2" | "lt2" => "lt2",
            "hyperlink" | "hlink" => "hlink",
            "followedHyperlink" | "folHlink" => "folHlink",
            other => other,
        };
        self.colors.get(slot).map(String::as_str).or_else(|| standard_color(slot))
    }

    /// The face a theme font name stands for (w:asciiTheme / w:eastAsiaTheme …): "" none.
    pub fn font(&self, name: &str) -> &str {
        let f = &self.fonts;
        match name {
            "majorHAnsi" | "majorAscii" | "majorBidi" => &f.major_latin,
            "minorHAnsi" | "minorAscii" | "minorBidi" => &f.minor_latin,
            "majorEastAsia" => &f.major,
            "minorEastAsia" => &f.minor,
            _ => "",
        }
    }

    /// The theme as the theme part of a package.
    pub fn xml(&self) -> String {
        let c = |slot: &str| self.color(slot).unwrap_or("#000000").trim_start_matches('#').to_uppercase();
        let clr = |slot: &str| match slot {
            "dk1" => format!(r#"<a:sysClr val="windowText" lastClr="{}"/>"#, c(slot)),
            "lt1" => format!(r#"<a:sysClr val="window" lastClr="{}"/>"#, c(slot)),
            _ => format!(r#"<a:srgbClr val="{}"/>"#, c(slot)),
        };
        let scheme: String = SLOTS.iter().map(|s| format!("<a:{s}>{}</a:{s}>", clr(s))).collect();
        let f = &self.fonts;
        let face = |latin: &str, ea: &str| format!(r#"<a:latin typeface="{}"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hang" typeface="{}"/>"#, xml_escape(latin), xml_escape(ea));
        let effects = match self.effects.as_str() {
            "subtle" => r#"<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="38100" dist="12700" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>"#,
            "moderate" => r#"<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="63500" dist="38100" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="45000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>"#,
            "intense" => r#"<a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="20000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="38000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="76200" dist="50800" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="60000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>"#,
            "glow" => r#"<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst><a:glow rad="63500"><a:schemeClr val="phClr"><a:alpha val="40000"/></a:schemeClr></a:glow></a:effectLst></a:effectStyle><a:effectStyle><a:effectLst><a:glow rad="101600"><a:schemeClr val="phClr"><a:alpha val="60000"/></a:schemeClr></a:glow></a:effectLst></a:effectStyle>"#,
            _ => r#"<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="57150" dist="19050" dir="5400000" algn="ctr" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="63000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>"#,
        };
        let fill = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#;
        let tinted = r#"<a:solidFill><a:schemeClr val="phClr"><a:tint val="50000"/></a:schemeClr></a:solidFill>"#;
        let line = |w: u32| format!(r#"<a:ln w="{w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>"#);
        format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="{name}"><a:themeElements><a:clrScheme name="{name}">{scheme}</a:clrScheme><a:fontScheme name="{name}"><a:majorFont>{major}</a:majorFont><a:minorFont>{minor}</a:minorFont></a:fontScheme><a:fmtScheme name="{fx}"><a:fillStyleLst>{fill}{tinted}{tinted}</a:fillStyleLst><a:lnStyleLst>{l1}{l2}{l3}</a:lnStyleLst><a:effectStyleLst>{effects}</a:effectStyleLst><a:bgFillStyleLst>{fill}{tinted}{tinted}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"#,
            name = xml_escape(if self.name.is_empty() { "Standard" } else { &self.name }),
            major = face(&f.major_latin, &f.major),
            minor = face(&f.minor_latin, &f.minor),
            fx = if self.effects.is_empty() { "standard" } else { &self.effects },
            l1 = line(6350),
            l2 = line(12700),
            l3 = line(19050),
        )
    }

    /// A theme part read (None: it is no theme).
    pub fn parse(xml: &str) -> Option<DocTheme> {
        let doc = util::parse_xml(xml).ok()?;
        let root = doc.root_element();
        if root.tag_name().name() != "theme" {
            return None;
        }
        let mut out = DocTheme { name: attr(root, "name").unwrap_or("").to_string(), ..Default::default() };
        if let Some(scheme) = descendant(root, "clrScheme") {
            for slot in SLOTS {
                let Some(node) = child(scheme, slot) else { continue };
                let value = node.children().find(|n| n.is_element()).and_then(|c| match c.tag_name().name() {
                    "srgbClr" => attr(c, "val"),
                    "sysClr" => attr(c, "lastClr").or_else(|| attr(c, "val").map(|v| if v == "window" { "FFFFFF" } else { "000000" })),
                    _ => None,
                });
                if let Some(v) = value {
                    out.colors.insert(slot.to_string(), format!("#{}", v.to_lowercase()));
                }
            }
        }
        if let Some(fonts) = descendant(root, "fontScheme") {
            let read = |name: &str| -> (String, String) {
                let Some(f) = child(fonts, name) else { return Default::default() };
                let latin = child(f, "latin").and_then(|l| attr(l, "typeface")).unwrap_or("").to_string();
                let ea = child(f, "ea").and_then(|l| attr(l, "typeface")).filter(|v| !v.is_empty());
                let hang = f.children().find(|c| c.tag_name().name() == "font" && attr(*c, "script") == Some("Hang")).and_then(|c| attr(c, "typeface"));
                (latin, hang.or(ea).unwrap_or("").to_string())
            };
            (out.fonts.major_latin, out.fonts.major) = read("majorFont");
            (out.fonts.minor_latin, out.fonts.minor) = read("minorFont");
        }
        let fx = descendant(root, "fmtScheme").and_then(|f| attr(f, "name")).unwrap_or("");
        out.effects = if EFFECTS.contains(&fx) && fx != "standard" { fx.to_string() } else { String::new() };
        Some(out)
    }

    /// The theme as a theme file (.thmx): a package with the theme part alone.
    pub fn thmx(&self) -> util::Result<Vec<u8>> {
        let mut z = util::ZipOut::new();
        z.add_text("[Content_Types].xml", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/theme/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>"#)?;
        z.add_text("_rels/.rels", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme/theme1.xml"/></Relationships>"#)?;
        z.add_text("theme/theme/theme1.xml", &self.xml())?;
        z.finish()
    }

    /// The theme of a theme file or of any package with a theme part (.thmx, .docx, .pptx, .xlsx …).
    pub fn from_package(bytes: &[u8]) -> Option<DocTheme> {
        let mut zip = util::ZipIn::open(bytes).ok()?;
        let mut names: Vec<String> = zip.names().into_iter().filter(|n| n.contains("theme/theme") && n.ends_with(".xml") && !n.contains("_rels")).collect();
        names.sort();
        names.into_iter().find_map(|n| DocTheme::parse(&zip.text(&n)?))
    }
}

fn standard_color(slot: &str) -> Option<&'static str> {
    let i = SLOTS.iter().position(|s| *s == slot)?;
    Some(["#000000", "#ffffff", "#44546a", "#e7e6e6", "#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47", "#0563c1", "#954f72"][i])
}

/// A colour made lighter (tint, 0–255: how much of it stays) or darker (shade), as w:themeTint and
/// w:themeShade give them (hexadecimal bytes).
pub fn tinted(color: &str, tint: Option<&str>, shade: Option<&str>) -> String {
    let Some((r, g, b)) = util::rgb(color) else { return color.to_string() };
    let byte = |v: Option<&str>| v.and_then(|v| u8::from_str_radix(v, 16).ok()).map(|v| f32::from(v) / 255.0);
    let apply = |c: u8| -> u8 {
        let mut x = f32::from(c);
        if let Some(t) = byte(tint) {
            x = x * t + 255.0 * (1.0 - t);
        }
        if let Some(s) = byte(shade) {
            x *= s;
        }
        x.round().clamp(0.0, 255.0) as u8
    };
    format!("#{:02x}{:02x}{:02x}", apply(r), apply(g), apply(b))
}

thread_local! {
    /// The theme of the document being read (import/docx.rs sets it for the run of a reading).
    static READING: RefCell<Option<DocTheme>> = const { RefCell::new(None) };
}

/// Sets the theme the readers resolve names with (None: the standard one).
pub fn set_reading(theme: Option<DocTheme>) {
    READING.with(|r| *r.borrow_mut() = theme);
}

/// A theme font name resolved with the theme being read ("" none).
pub fn reading_font(name: &str) -> String {
    READING.with(|r| match r.borrow().as_ref() {
        Some(t) => t.font(name).to_string(),
        None => DocTheme::standard().font(name).to_string(),
    })
}

/// A theme colour resolved with the theme being read.
pub fn reading_color(name: &str, tint: Option<&str>, shade: Option<&str>) -> Option<String> {
    let base = READING.with(|r| match r.borrow().as_ref() {
        Some(t) => t.color(name).map(str::to_string),
        None => DocTheme::standard().color(name).map(str::to_string),
    })?;
    Some(tinted(&base, tint, shade))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_theme_goes_through_its_part_and_a_file() {
        let mut t = DocTheme::standard();
        t.name = "Sea & sky".into();
        t.colors.insert("accent1".into(), "#0b4f6c".into());
        t.fonts.major_latin = "Georgia".into();
        t.fonts.minor = "Nanum Gothic".into();
        t.effects = "intense".into();
        assert_eq!(DocTheme::parse(&t.xml()).unwrap(), t);
        assert_eq!(DocTheme::from_package(&t.thmx().unwrap()).unwrap(), t);
        assert_eq!(t.font("majorHAnsi"), "Georgia");
        assert_eq!(t.font("minorEastAsia"), "Nanum Gothic");
        assert_eq!(t.color("text2"), Some("#44546a"));
        assert_eq!(tinted("#4472c4", Some("99"), None), "#8faadc");
        assert_eq!(tinted("#4472c4", None, Some("BF")), "#335593");
    }
}
