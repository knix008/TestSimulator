//! Fixed-layout pages (.xps, the open XML paper format): each page of the laid-out document as a picture
//! of the page in a fixed page of its own size. The page makes the pictures (it lays the document out and
//! renders it); this writes the package: the document sequence, the document, the pages, their pictures
//! and the core properties.

use crate::util::{self, xml_escape};

/// One page: its picture (PNG or JPEG bytes) and its size in points.
pub struct Page {
    pub picture: Vec<u8>,
    pub width: f32,
    pub height: f32,
}

/// The package of the pages.
pub fn write(pages: &[Page], title: &str) -> util::Result<Vec<u8>> {
    if pages.is_empty() {
        return Err("no pages".into());
    }
    let mut z = util::ZipOut::new();
    z.add_text("[Content_Types].xml", r#"<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="fdseq" ContentType="application/vnd.ms-package.xps-fixeddocumentsequence+xml"/><Default Extension="fdoc" ContentType="application/vnd.ms-package.xps-fixeddocument+xml"/><Default Extension="fpage" ContentType="application/vnd.ms-package.xps-fixedpage+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>"#)?;
    z.add_text("_rels/.rels", r#"<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R0" Type="http://schemas.microsoft.com/xps/2005/06/fixedrepresentation" Target="/FixedDocumentSequence.fdseq"/><Relationship Id="R1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="/docProps/core.xml"/></Relationships>"#)?;
    z.add_text("docProps/core.xml", &format!(r#"<?xml version="1.0" encoding="utf-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{}</dc:title><dc:creator>MyOmniDocs</dc:creator></cp:coreProperties>"#, xml_escape(title)))?;
    z.add_text("FixedDocumentSequence.fdseq", r#"<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="/Documents/1/FixedDocument.fdoc"/></FixedDocumentSequence>"#)?;
    let refs: String = (1..=pages.len()).map(|n| format!(r#"<PageContent Source="/Documents/1/Pages/{n}.fpage"/>"#)).collect();
    z.add_text("Documents/1/FixedDocument.fdoc", &format!(r#"<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06">{refs}</FixedDocument>"#))?;
    for (i, p) in pages.iter().enumerate() {
        let n = i + 1;
        let jpeg = p.picture.starts_with(&[0xFF, 0xD8]);
        let ext = if jpeg { "jpg" } else { "png" };
        let (pw, ph) = util::image_size(&p.picture).unwrap_or((1, 1));
        // Units of 1/96 inch.
        let (w, h) = ((p.width / 72.0 * 96.0 * 100.0).round() / 100.0, (p.height / 72.0 * 96.0 * 100.0).round() / 100.0);
        let image = format!("/Documents/1/Resources/Images/{n}.{ext}");
        z.add_text(&format!("Documents/1/Pages/{n}.fpage"), &format!(
            r#"<FixedPage xmlns="http://schemas.microsoft.com/xps/2005/06" Width="{w}" Height="{h}" xml:lang="und"><Path Data="M 0,0 L {w},0 {w},{h} 0,{h} Z"><Path.Fill><ImageBrush ImageSource="{image}" Viewbox="0,0,{pw},{ph}" ViewboxUnits="Absolute" Viewport="0,0,{w},{h}" ViewportUnits="Absolute" TileMode="None"/></Path.Fill></Path></FixedPage>"#
        ))?;
        z.add_text(&format!("Documents/1/Pages/_rels/{n}.fpage.rels"), &format!(r#"<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="I{n}" Type="http://schemas.microsoft.com/xps/2005/06/required-resource" Target="{image}"/></Relationships>"#))?;
        z.add(&image[1..], &p.picture, true)?;
    }
    z.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    #[test]
    fn pages_become_a_package() {
        let png = base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==").unwrap();
        let bytes = write(&[Page { picture: png.clone(), width: 595.0, height: 842.0 }, Page { picture: png, width: 842.0, height: 595.0 }], "T").unwrap();
        let mut z = util::ZipIn::open(&bytes).unwrap();
        let page = z.text("Documents/1/Pages/2.fpage").unwrap();
        assert!(page.contains(r#"Width="1122.67" Height="793.33""#), "{page}");
        assert!(z.text("Documents/1/FixedDocument.fdoc").unwrap().contains("Pages/2.fpage"));
        assert!(z.bytes("Documents/1/Resources/Images/1.png").is_some());
    }
}
