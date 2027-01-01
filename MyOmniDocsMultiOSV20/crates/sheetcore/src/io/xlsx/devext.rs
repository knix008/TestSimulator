//! What the developer tools add to a workbook and the format has no part of ours for: XML maps (xmlmap.rs) and
//! the controls with properties and events (`Control::kind` "ax…"), kept as JSON in our own extension of the
//! workbook. Other programs skip the extension; the controls are not written as form controls.

use crate::model::Doc;
use crate::util::{child, children, xml_escape, Node};
use serde_json::{json, Value as Json};
use std::sync::Arc;

const DEV_EXT: &str = "{2E6C3B8D-7A41-4F0E-9C55-4D4556544F4F}";

pub(super) fn ext(doc: &Doc) -> String {
    let maps = crate::misc::book(doc).map_or(&[][..], |b| &b.xml_maps);
    let controls: Vec<Json> = doc
        .sheets
        .iter()
        .enumerate()
        .filter_map(|(si, s)| {
            let list: Vec<&crate::misc::Control> = s.misc.controls.iter().filter(|c| crate::misc::is_activex(&c.kind)).collect();
            (!list.is_empty()).then(|| json!([si, list]))
        })
        .collect();
    if maps.is_empty() && controls.is_empty() {
        return String::new();
    }
    let j = json!({ "xmlMaps": maps, "controls": controls });
    format!("<ext uri=\"{DEV_EXT}\" xmlns:omni=\"{}\"><omni:dev>{}</omni:dev></ext>", super::pivot_write::NS_OMNI, xml_escape(&j.to_string()))
}

pub(super) fn read(root: Node, doc: &mut Doc) {
    let Some(j) = child(root, "extLst")
        .into_iter()
        .flat_map(|x| children(x, "ext"))
        .find_map(|x| child(x, "dev").and_then(|v| v.text()).and_then(|t| serde_json::from_str::<Json>(t).ok()))
    else {
        return;
    };
    if let Ok(maps) = serde_json::from_value::<Vec<crate::xmlmap::XmlMap>>(j["xmlMaps"].clone()) {
        if !maps.is_empty() && !doc.sheets.is_empty() {
            crate::misc::book_mut(doc).xml_maps = maps;
        }
    }
    for pair in j["controls"].as_array().into_iter().flatten() {
        let (Some(si), Ok(list)) = (pair[0].as_u64().map(|v| v as usize), serde_json::from_value::<Vec<crate::misc::Control>>(pair[1].clone())) else { continue };
        if let Some(s) = doc.sheets.get_mut(si) {
            let s = Arc::make_mut(s);
            for c in list {
                if crate::misc::is_activex(&c.kind) && !s.misc.controls.iter().any(|x| x.id == c.id) {
                    s.misc.controls.push(c);
                }
            }
        }
    }
}
