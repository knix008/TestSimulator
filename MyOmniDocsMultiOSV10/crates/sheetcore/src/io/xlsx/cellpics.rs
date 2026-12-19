//! Pictures placed in cells: rich values of the workbook (xl/metadata.xml and xl/richData).

use super::write::{Package, Rels, XML_HEAD};
use crate::util::{attr, child, children, extension_of_mime, parse_data_url, parse_xml, xml_escape, ZipIn};
use crate::value::ImageParts;
use std::collections::HashMap;
use std::fmt::Write as _;

const RICH: &str = "http://schemas.microsoft.com/office/spreadsheetml/2017/richdata";
const RVB_URI: &str = "{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}";

/// The pictures written so far.
#[derive(Default)]
pub(super) struct CellPics {
    /// Media file names, and where each source is.
    media: Vec<(String, Vec<u8>)>,
    by_src: HashMap<String, usize>,
    /// (media, alternative text) of each value.
    values: Vec<(usize, String)>,
}

impl CellPics {
    /// The `vm` number of a picture value, or None when the picture is not in the file itself.
    pub fn add(&mut self, p: &ImageParts) -> Option<usize> {
        let m = match self.by_src.get(&p.src) {
            Some(m) => *m,
            None => {
                let (mime, bytes) = parse_data_url(&p.src)?;
                let m = self.media.len();
                self.media.push((format!("cellImage{}.{}", m + 1, extension_of_mime(&mime)), bytes));
                self.by_src.insert(p.src.clone(), m);
                m
            }
        };
        let i = self.values.iter().position(|v| v.0 == m && v.1 == p.alt).unwrap_or_else(|| {
            self.values.push((m, p.alt.clone()));
            self.values.len() - 1
        });
        Some(i + 1)
    }

    pub fn finish(self, pkg: &mut Package, wb_rels: &mut Rels) -> Result<(), String> {
        if self.values.is_empty() {
            return Ok(());
        }
        let n = self.values.len();
        let mut meta = format!(
            "{XML_HEAD}<metadata xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:xlrd=\"{RICH}\"><metadataTypes count=\"1\"><metadataType name=\"XLRICHVALUE\" minSupportedVersion=\"120000\" copy=\"1\" pasteAll=\"1\" pasteValues=\"1\" merge=\"1\" splitFirst=\"1\" rowColShift=\"1\" clearFormats=\"1\" clearComments=\"1\" assign=\"1\" coerce=\"1\"/></metadataTypes><futureMetadata name=\"XLRICHVALUE\" count=\"{n}\">"
        );
        for i in 0..n {
            let _ = write!(meta, "<bk><extLst><ext uri=\"{RVB_URI}\"><xlrd:rvb i=\"{i}\"/></ext></extLst></bk>");
        }
        let _ = write!(meta, "</futureMetadata><valueMetadata count=\"{n}\">");
        for i in 0..n {
            let _ = write!(meta, "<bk><rc t=\"1\" v=\"{i}\"/></bk>");
        }
        meta.push_str("</valueMetadata></metadata>");

        // Two layouts: with and without an alternative text.
        let structure = format!(
            "{XML_HEAD}<rvStructures xmlns=\"{RICH}\" count=\"2\"><s t=\"_localImage\"><k n=\"_rvRel:LocalImageIdentifier\" t=\"i\"/><k n=\"CalcOrigin\" t=\"i\"/></s><s t=\"_localImage\"><k n=\"_rvRel:LocalImageIdentifier\" t=\"i\"/><k n=\"CalcOrigin\" t=\"i\"/><k n=\"Text\" t=\"s\"/></s></rvStructures>"
        );
        let mut data = format!("{XML_HEAD}<rvData xmlns=\"{RICH}\" count=\"{n}\">");
        for (m, alt) in &self.values {
            if alt.is_empty() {
                let _ = write!(data, "<rv s=\"0\"><v>{m}</v><v>5</v></rv>");
            } else {
                let _ = write!(data, "<rv s=\"1\"><v>{m}</v><v>5</v><v>{}</v></rv>", xml_escape(alt));
            }
        }
        data.push_str("</rvData>");
        let types = format!(
            "{XML_HEAD}<rvTypesInfo xmlns=\"http://schemas.microsoft.com/office/spreadsheetml/2017/richdata2\"><global><keyFlags><key name=\"_Self\"><flag name=\"ExcludeFromFile\" value=\"1\"/><flag name=\"ExcludeFromCalcComparison\" value=\"1\"/></key></keyFlags></global></rvTypesInfo>"
        );
        let mut rel_list = format!(
            "{XML_HEAD}<richValueRels xmlns=\"http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">"
        );
        let mut rels = Rels::default();
        for (name, bytes) in &self.media {
            let id = rels.add("image", &format!("../media/{name}"), false);
            let _ = write!(rel_list, "<rel r:id=\"{id}\"/>");
            pkg.zip.add(&format!("xl/media/{name}"), bytes, false)?;
            let ext = name.rsplit('.').next().unwrap_or("png");
            let mime = match ext {
                "svg" => "image/svg+xml".to_string(),
                _ => crate::util::image_mime(bytes).to_string(),
            };
            pkg.defaults.insert(ext.to_string(), mime);
        }
        rel_list.push_str("</richValueRels>");

        let ct = |k: &str| format!("application/vnd.ms-excel.{k}+xml");
        pkg.part("xl/metadata.xml", Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"), &meta)?;
        pkg.part("xl/richData/rdrichvalue.xml", Some(&ct("rdrichvalue")), &data)?;
        pkg.part("xl/richData/rdrichvaluestructure.xml", Some(&ct("rdrichvaluestructure")), &structure)?;
        pkg.part("xl/richData/rdRichValueTypes.xml", Some(&ct("rdrichvaluetypes")), &types)?;
        pkg.part("xl/richData/richValueRel.xml", Some(&ct("richvaluerel")), &rel_list)?;
        pkg.part("xl/richData/_rels/richValueRel.xml.rels", None, &rels.xml())?;
        const MS: &str = "http://schemas.microsoft.com/office";
        wb_rels.add("sheetMetadata", "metadata.xml", false);
        wb_rels.add(&format!("{MS}/2022/10/relationships/richValueRel"), "richData/richValueRel.xml", false);
        wb_rels.add(&format!("{MS}/2017/06/relationships/rdRichValue"), "richData/rdrichvalue.xml", false);
        wb_rels.add(&format!("{MS}/2017/06/relationships/rdRichValueStructure"), "richData/rdrichvaluestructure.xml", false);
        wb_rels.add(&format!("{MS}/2017/06/relationships/rdRichValueTypes"), "richData/rdRichValueTypes.xml", false);
        Ok(())
    }
}

/// The picture text of every `vm` number of a workbook (number − 1 → text).
pub(super) fn read(zip: &mut ZipIn, rels: &super::read::RelMap) -> HashMap<usize, String> {
    read_inner(zip, rels).unwrap_or_default()
}

fn read_inner(zip: &mut ZipIn, rels: &super::read::RelMap) -> Option<HashMap<usize, String>> {
    let path = |kind: &str| rels.values().find(|r| r.0.eq_ignore_ascii_case(kind)).map(|r| r.1.clone());
    let meta_text = zip.text(&path("sheetMetadata")?)?;
    let rel_path = path("richValueRel")?;
    let (value_text, structure_text, rel_text) = (zip.text(&path("rdRichValue")?)?, zip.text(&path("rdRichValueStructure")?)?, zip.text(&rel_path)?);
    let (meta, values, structures, rel_xml) = (parse_xml(&meta_text).ok()?, parse_xml(&value_text).ok()?, parse_xml(&structure_text).ok()?, parse_xml(&rel_text).ok()?);

    let targets = super::read::rels_of(zip, &rel_path);
    let pictures: Vec<Option<String>> = children(rel_xml.root_element(), "rel")
        .map(|r| {
            let (_, target, external) = targets.get(super::read::rel_attr(r)?)?;
            if *external {
                return Some(target.clone());
            }
            let bytes = zip.bytes(target)?;
            Some(match target.ends_with(".svg") {
                true => format!("data:image/svg+xml;base64,{}", crate::util::b64(&bytes)),
                false => crate::util::data_url(&bytes),
            })
        })
        .collect();
    let keys: Vec<(String, Vec<String>)> =
        children(structures.root_element(), "s").map(|s| (attr(s, "t").unwrap_or("").to_string(), children(s, "k").map(|k| attr(k, "n").unwrap_or("").to_string()).collect())).collect();
    let rich: Vec<Option<String>> = children(values.root_element(), "rv")
        .map(|rv| {
            let (kind, names) = keys.get(attr(rv, "s")?.parse::<usize>().ok()?)?;
            if kind != "_localImage" {
                return None;
            }
            let field = |n: &str| names.iter().position(|k| k == n).and_then(|i| children(rv, "v").nth(i)).and_then(|v| v.text());
            let src = pictures.get(field("_rvRel:LocalImageIdentifier")?.trim().parse::<usize>().ok()?)?.clone()?;
            Some(crate::value::image_value(&src, field("Text").unwrap_or(""), 0, None, None))
        })
        .collect();

    let root = meta.root_element();
    let kind = child(root, "metadataTypes").and_then(|t| children(t, "metadataType").position(|t| attr(t, "name") == Some("XLRICHVALUE")))? + 1;
    let future: Vec<Option<usize>> = children(root, "futureMetadata")
        .find(|f| attr(*f, "name") == Some("XLRICHVALUE"))
        .map(|f| children(f, "bk").map(|bk| bk.descendants().find(|n| n.tag_name().name() == "rvb").and_then(|n| attr(n, "i")?.parse().ok())).collect())
        .unwrap_or_default();
    let mut out = HashMap::new();
    for (i, bk) in children(child(root, "valueMetadata")?, "bk").enumerate() {
        let text = children(bk, "rc").find(|rc| attr(*rc, "t").and_then(|t| t.parse::<usize>().ok()) == Some(kind)).and_then(|rc| {
            let v = attr(rc, "v")?.parse::<usize>().ok()?;
            rich.get((*future.get(v)?)?)?.clone()
        });
        if let Some(t) = text {
            out.insert(i, t);
        }
    }
    Some(out)
}
