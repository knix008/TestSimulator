//! 3D models in the newer files: a graphic frame whose data names the model part (binary glTF) and says how
//! it is turned and sized, with a picture of it for programs that do not show models.

use crate::model::Model3d;
use crate::util::{attr, Node};
use std::fmt::Write;

pub const NS_AM3D: &str = "http://schemas.microsoft.com/office/drawing/2017/model3d";
pub const REL_MODEL: &str = "http://schemas.microsoft.com/office/2017/06/relationships/model3d";
pub const CT_GLB: &str = "model/gltf-binary";

/// Degrees in the file's sixty-thousandths.
fn angle(d: f64) -> i64 {
    (d * 60_000.0).round() as i64
}

/// The graphic of a model frame (`w`, `h` in EMU).
pub fn graphic(m: &Model3d, model_rid: &str, poster_rid: &str, w: i64, h: i64) -> String {
    let k = ((if m.zoom > 0.0 { m.zoom } else { 1.0 }) * 1_000_000.0).round() as i64;
    let mut s = format!(
        r#"<a:graphic><a:graphicData uri="{NS_AM3D}"><am3d:model3d xmlns:am3d="{NS_AM3D}" r:embed="{model_rid}"><am3d:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></am3d:spPr><am3d:camera><am3d:pos x="0" y="0" z="{}"/><am3d:up dx="0" dy="36000000" dz="0"/><am3d:lookAt x="0" y="0" z="0"/><am3d:perspective fov="2700000"/></am3d:camera><am3d:trans><am3d:meterPerModelUnit n="1" d="1"/><am3d:preTrans dx="0" dy="0" dz="0"/><am3d:scale><am3d:sx n="{k}" d="1000000"/><am3d:sy n="{k}" d="1000000"/><am3d:sz n="{k}" d="1000000"/></am3d:scale><am3d:rot ax="{}" ay="{}" az="{}"/><am3d:postTrans dx="0" dy="0" dz="0"/></am3d:trans>"#,
        w.max(h) * 2,
        angle(m.rx),
        angle(m.ry),
        angle(m.rz)
    );
    if !poster_rid.is_empty() {
        let _ = write!(s, r#"<am3d:raster rName="MyOmniDocs" rVer="1"><am3d:blip r:embed="{poster_rid}"/></am3d:raster>"#);
    }
    let _ = write!(s, r#"<am3d:objViewport viewportSz="{}"/><am3d:ambientLight><am3d:clr><a:scrgbClr r="50000" g="50000" b="50000"/></am3d:clr><am3d:illuminance n="500000" d="1000000"/></am3d:ambientLight>"#, w.max(h));
    if !m.view.is_empty() {
        // The view last picked (ours: other programs keep the turn).
        let _ = write!(s, r#"<am3d:extLst><a:ext uri="{}"><o:view xmlns:o="{}" name="{}"/></a:ext></am3d:extLst>"#, super::write::OWN_EXT, super::write::OWN_EXT, crate::util::esc(&m.view));
    }
    s.push_str("</am3d:model3d></a:graphicData></a:graphic>");
    s
}

/// A model frame's turn, size, model and picture relations (None when the node is no model).
pub fn read(frame: Node) -> Option<(Model3d, String, Option<String>)> {
    let m = frame.descendants().find(|n| n.tag_name().name() == "model3d" && n.tag_name().namespace() == Some(NS_AM3D))?;
    let rid = m.attributes().find(|a| a.name() == "embed").map(|a| a.value().to_string())?;
    let mut out = Model3d::default();
    let find = |name: &str| m.descendants().find(|n| n.tag_name().name() == name);
    if let Some(r) = find("rot") {
        let a = |k: &str| attr(r, k).and_then(|v| v.parse::<f64>().ok()).map_or(0.0, |v| crate::util::round2(v / 60_000.0));
        (out.rx, out.ry, out.rz) = (a("ax"), a("ay"), a("az"));
    }
    if let Some(sx) = find("sx") {
        let (n, d) = (attr(sx, "n").and_then(|v| v.parse::<f64>().ok()).unwrap_or(1.0), attr(sx, "d").and_then(|v| v.parse::<f64>().ok()).unwrap_or(1.0));
        if d != 0.0 && n > 0.0 {
            out.zoom = crate::util::round2(n / d);
        }
    }
    if let Some(v) = find("view") {
        out.view = attr(v, "name").unwrap_or("").to_string();
    }
    let poster = find("blip").and_then(|b| b.attributes().find(|a| a.name() == "embed").map(|a| a.value().to_string()));
    Some((out, rid, poster))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_frame_says_its_turn() {
        let m = Model3d { rx: 15.0, ry: -30.5, rz: 2.0, zoom: 1.25, view: "front".into(), ..Default::default() };
        let xml = format!(r#"<p:graphicFrame xmlns:p="{}" xmlns:a="{}" xmlns:r="{}">{}</p:graphicFrame>"#, super::super::NS_P, super::super::NS_A, super::super::NS_R, graphic(&m, "rId4", "rId3", 100, 50));
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let (back, rid, poster) = read(doc.root_element()).unwrap();
        assert_eq!((back.rx, back.ry, back.rz, back.zoom, back.view.as_str()), (15.0, -30.5, 2.0, 1.25, "front"));
        assert_eq!((rid.as_str(), poster.as_deref()), ("rId4", Some("rId3")));
    }
}
