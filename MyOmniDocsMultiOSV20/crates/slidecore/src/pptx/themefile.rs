//! A theme as a file of its own (.thmx): colours, fonts and the background, without slides. Reads the theme of
//! any presentation file as well.

use super::write::{theme_xml, OWN_EXT};
use crate::model::{Fill, Theme};
use crate::util::{self, attr, descendant, esc, Result, ZipIn, ZipOut};

const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// The theme file's bytes. What the format keeps with slide masters (the background, light text on dark) goes
/// into an extension of the theme.
pub fn write_theme(theme: &Theme) -> Result<Vec<u8>> {
    let own = serde_json::to_string(theme).map_err(|e| e.to_string())?;
    let xml = theme_xml(theme).replace("</a:theme>", &format!(r#"<a:extLst><a:ext uri="{OWN_EXT}"><my:theme xmlns:my="{OWN_EXT}" json="{}"/></a:ext></a:extLst></a:theme>"#, esc(&own)));
    let mut zip = ZipOut::new();
    zip.text("[Content_Types].xml", &format!(r#"{HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/theme/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/theme/theme/themeManager.xml" ContentType="application/vnd.openxmlformats-officedocument.themeManager+xml"/></Types>"#))?;
    zip.text("_rels/.rels", &format!(r#"{HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="theme/theme/themeManager.xml"/></Relationships>"#))?;
    zip.text("theme/theme/themeManager.xml", &format!(r#"{HEAD}<a:themeManager xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>"#))?;
    zip.text("theme/theme/_rels/themeManager.xml.rels", &format!(r#"{HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/theme" Target="theme1.xml"/></Relationships>"#))?;
    zip.text("theme/theme/theme1.xml", &xml)?;
    zip.finish()
}

/// The theme of a theme file or of a presentation.
pub fn read_theme_file(name: &str, bytes: &[u8]) -> Result<Theme> {
    if bytes.starts_with(b"PK") {
        let mut zip = ZipIn::open(bytes)?;
        if let Some(xml) = zip.text("theme/theme/theme1.xml").filter(|_| !zip.has("ppt/presentation.xml")) {
            if let Ok(doc) = util::parse_xml(&xml) {
                if let Some(json) = descendant(doc.root_element(), "ext").and_then(|e| descendant(e, "theme")).and_then(|n| attr(n, "json")) {
                    if let Ok(theme) = serde_json::from_str(json) {
                        return Ok(theme);
                    }
                }
            }
            let mut theme = super::read::read_theme(&xml).theme;
            theme.id = "imported".into();
            theme.dark = zip.text("theme/slideMasters/slideMaster1.xml").is_some_and(|m| m.contains(r#"bg1="dk1""#));
            let paper = if theme.dark { &theme.colors.dk1 } else { &theme.colors.lt1 };
            theme.background = Fill::Solid { color: paper.clone(), alpha: 1.0, scheme: Some("bg1".into()) };
            return Ok(theme);
        }
    }
    crate::import(name, bytes).map(|p| p.theme)
}
