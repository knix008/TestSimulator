//! Diagram graphics in pptx: the data model (the outline), a layout definition, a quick style, a colour
//! definition and the drawing (the laid-out shapes, which other programs show as they are).

use super::dml::{self, Media, Rels, TextCtx};
use crate::model::*;
use crate::util::{self, attr, child, children, esc};
use std::fmt::Write;

pub const NS_DGM: &str = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
pub const NS_DSP: &str = "http://schemas.microsoft.com/office/drawing/2008/diagram";
/// The relationship type of the drawing part (outside the standard set).
pub const REL_DRAWING: &str = "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing";
const ID_PREFIX: &str = "urn:myomnidocs:diagram";

pub struct Parts {
    pub data: String,
    pub layout: String,
    pub style: String,
    pub colors: String,
    pub drawing: String,
    /// The drawing's relationships (pictures, links), when it has some.
    pub rels: Option<String>,
}

fn guid(n: usize, salt: u32) -> String {
    format!("{{{:08X}-{:04X}-4{:03X}-8{:03X}-{:012X}}}", 0x5A1D_0000u32 + salt, n & 0xFFFF, n & 0xFFF, salt & 0xFFF, n as u64 * 7919 + salt as u64)
}

fn text_xml(tag: &str, text: &str) -> String {
    let lang = if util::has_hangul(text) { "ko-KR" } else { "en-US" };
    if text.is_empty() {
        return format!(r#"<{tag}><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="{lang}"/></a:p></{tag}>"#);
    }
    format!(r#"<{tag}><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="{lang}" altLang="en-US"/><a:t>{}</a:t></a:r></a:p></{tag}>"#, esc(text))
}

fn alg(category: &str) -> &'static str {
    match category {
        "process" => r#"<dgm:alg type="lin"/>"#,
        "cycle" => r#"<dgm:alg type="cycle"/>"#,
        "pyramid" => r#"<dgm:alg type="pyra"/>"#,
        _ => r#"<dgm:alg type="snake"><dgm:param type="grDir" val="tL"/><dgm:param type="flowDir" val="row"/></dgm:alg>"#,
    }
}

/// The parts of a diagram element (`rel_drawing` = the slide's relationship id of the drawing part).
/// Without `media` (a drawing inside another program's file) pictures and links are left out.
pub fn write(el: &El, theme: &Theme, rel_drawing: &str, salt: u32, mut media: Option<&mut Media>) -> Parts {
    let d = el.diagram.clone().unwrap_or_default();
    let layout = if d.layout.is_empty() { "basicBlockList".to_string() } else { d.layout.clone() };
    let cat = crate::diagram::category(&layout);
    let ns = format!(r#"xmlns:dgm="{NS_DGM}" xmlns:a="{}" xmlns:r="{}""#, super::NS_A, super::NS_R);
    let head = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;

    // Data: the document point, one point per node, and parent-of connections (with their transition points).
    let doc = guid(0, salt);
    let mut pts = format!(
        r#"<dgm:pt modelId="{doc}" type="doc"><dgm:prSet loTypeId="{ID_PREFIX}/layout/{layout}" loCatId="{cat}" qsTypeId="{ID_PREFIX}/style/{}" qsCatId="simple" csTypeId="{ID_PREFIX}/colors/{}" csCatId="{}" phldr="0"/><dgm:spPr/>{}</dgm:pt>"#,
        esc(&d.style),
        esc(&d.colors),
        if d.colors == "colorful" { "colorful" } else { "accent1" },
        text_xml("dgm:t", "")
    );
    let mut cxns = String::new();
    let mut parents: Vec<(u32, String)> = vec![];
    let mut order: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for (i, n) in d.nodes.iter().enumerate() {
        let id = guid(i + 1, salt);
        while parents.last().is_some_and(|p| p.0 >= n.level) {
            parents.pop();
        }
        let parent = parents.last().map(|p| p.1.clone()).unwrap_or_else(|| doc.clone());
        let ord = order.entry(parent.clone()).or_insert(0);
        let (par, sib, cx) = (guid(i + 1, salt + 1), guid(i + 1, salt + 2), guid(i + 1, salt + 3));
        let _ = write!(pts, r#"<dgm:pt modelId="{id}"><dgm:prSet phldrT="[Text]"/><dgm:spPr/>{}</dgm:pt>"#, text_xml("dgm:t", &n.text));
        let _ = write!(pts, r#"<dgm:pt modelId="{par}" type="parTrans" cxnId="{cx}"><dgm:prSet/><dgm:spPr/>{}</dgm:pt><dgm:pt modelId="{sib}" type="sibTrans" cxnId="{cx}"><dgm:prSet/><dgm:spPr/>{}</dgm:pt>"#, text_xml("dgm:t", ""), text_xml("dgm:t", ""));
        let _ = write!(cxns, r#"<dgm:cxn modelId="{cx}" srcId="{parent}" destId="{id}" srcOrd="{}" destOrd="0" parTransId="{par}" sibTransId="{sib}"/>"#, *ord);
        *ord += 1;
        parents.push((n.level, id));
    }
    let data = format!(
        r#"{head}<dgm:dataModel {ns}><dgm:ptLst>{pts}</dgm:ptLst><dgm:cxnLst>{cxns}</dgm:cxnLst><dgm:bg/><dgm:whole/><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="{NS_DSP}" relId="{rel_drawing}" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst></dgm:dataModel>"#
    );

    // A layout definition other programs can lay the outline out with again (rows of boxes, a line or a ring).
    let layout_def = format!(
        r#"{head}<dgm:layoutDef {ns} uniqueId="{ID_PREFIX}/layout/{layout}"><dgm:title val="{layout}"/><dgm:desc val=""/><dgm:catLst><dgm:cat type="{cat}" pri="1000"/></dgm:catLst><dgm:layoutNode name="diagram">{}<dgm:shape xmlns:r="{}" r:blip=""><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst><dgm:constr type="w" for="ch" forName="node" refType="w"/><dgm:constr type="h" for="ch" forName="node" refType="w" refFor="ch" refForName="node" fact="0.6"/><dgm:constr type="w" for="ch" forName="sibTrans" refType="w" refFor="ch" refForName="node" fact="0.1"/><dgm:constr type="primFontSz" for="ch" forName="node" op="equ" val="65"/></dgm:constrLst><dgm:ruleLst/><dgm:forEach name="Name0" axis="ch" ptType="node"><dgm:layoutNode name="node"><dgm:varLst><dgm:bulletEnabled val="1"/></dgm:varLst><dgm:alg type="tx"/><dgm:shape xmlns:r="{}" type="{}" r:blip=""><dgm:adjLst/></dgm:shape><dgm:presOf axis="desOrSelf" ptType="node"/><dgm:constrLst><dgm:constr type="tMarg" refType="primFontSz" fact="0.3"/><dgm:constr type="bMarg" refType="primFontSz" fact="0.3"/><dgm:constr type="lMarg" refType="primFontSz" fact="0.3"/><dgm:constr type="rMarg" refType="primFontSz" fact="0.3"/></dgm:constrLst><dgm:ruleLst><dgm:rule type="primFontSz" val="5" fact="NaN" max="NaN"/></dgm:ruleLst></dgm:layoutNode><dgm:forEach name="Name1" axis="followSib" ptType="sibTrans" cnt="1"><dgm:layoutNode name="sibTrans"><dgm:alg type="sp"/><dgm:shape xmlns:r="{}" r:blip=""><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst/><dgm:ruleLst/></dgm:layoutNode></dgm:forEach></dgm:forEach></dgm:layoutNode></dgm:layoutDef>"#,
        alg(cat),
        super::NS_R,
        super::NS_R,
        if cat == "cycle" || cat == "relationship" { "ellipse" } else { "rect" },
        super::NS_R
    );
    let style = format!(
        r#"{head}<dgm:styleDef {ns} uniqueId="{ID_PREFIX}/style/{}"><dgm:title val=""/><dgm:desc val=""/><dgm:catLst><dgm:cat type="simple" pri="10100"/></dgm:catLst><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:styleLbl name="node1"><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:sp3d/><dgm:txPr/><dgm:style><a:lnRef idx="2"><a:scrgbClr r="0" g="0" b="0"/></a:lnRef><a:fillRef idx="1"><a:scrgbClr r="0" g="0" b="0"/></a:fillRef><a:effectRef idx="0"><a:scrgbClr r="0" g="0" b="0"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dgm:style></dgm:styleLbl></dgm:styleDef>"#,
        esc(&d.style)
    );
    let accent = if d.colors.starts_with("accent") { d.colors.clone() } else { "accent1".into() };
    let colors = format!(
        r#"{head}<dgm:colorsDef {ns} uniqueId="{ID_PREFIX}/colors/{}"><dgm:title val=""/><dgm:desc val=""/><dgm:catLst><dgm:cat type="accent1" pri="11200"/></dgm:catLst><dgm:styleLbl name="node1"><dgm:fillClrLst meth="{}"><a:schemeClr val="{accent}"/></dgm:fillClrLst><dgm:linClrLst meth="repeat"><a:schemeClr val="lt1"/></dgm:linClrLst><dgm:effectClrLst/><dgm:txLinClrLst/><dgm:txFillClrLst meth="repeat"><a:schemeClr val="lt1"/></dgm:txFillClrLst><dgm:txEffectClrLst/></dgm:styleLbl></dgm:colorsDef>"#,
        esc(&d.colors),
        if d.colors == "colorful" { "cycle" } else { "repeat" }
    );

    // The drawing: the shapes as laid out, relative to the frame.
    let mut shapes = String::new();
    let mut rels = Rels::default();
    let mut fields = 0;
    let mut k = 0;
    let mut add = |c: &El, shapes: &mut String| {
        k += 1;
        let mut e = c.clone();
        e.x -= el.x;
        e.y -= el.y;
        // A node's picture: a shape filled with it, named after its node (read back into the outline).
        if e.kind == "image" {
            e.fill = e.src.take().map(|src| Fill::Image { src, fit: None });
            e.shape = e.shape.or_else(|| Some("rect".into()));
        }
        let _ = write!(shapes, r#"<dsp:sp modelId="{}"><dsp:nvSpPr><dsp:cNvPr id="0" name="{}"/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>"#, guid(k, salt + 7), esc(&e.name));
        shapes.push_str(&dml::xfrm("a:xfrm", &e));
        if e.kind == "line" {
            shapes.push_str(r#"<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:noFill/>"#);
        } else {
            shapes.push_str(&dml::geometry(&e, "rect"));
            match &e.fill {
                Some(f) => shapes.push_str(&match media.as_deref_mut() {
                    Some(m) => dml::fill_with_rels(f, &mut rels, m),
                    None => dml::fill(f, None),
                }),
                None => shapes.push_str("<a:noFill/>"),
            }
        }
        shapes.push_str(&dml::line(e.line.as_ref(), e.arrow.as_ref()));
        shapes.push_str(&super::effects3::write(&e));
        shapes.push_str("</dsp:spPr>");
        if media.is_none() {
            e.text.iter_mut().flat_map(|t| &mut t.paragraphs).flat_map(|p| &mut p.runs).for_each(|r| r.link = None);
        }
        if let Some(t) = &e.text {
            let mut ctx = TextCtx { rels: &mut rels, field_n: &mut fields, media: media.as_deref_mut(), slides: &[] };
            shapes.push_str(&dml::text_body("dsp:txBody", t, &mut ctx));
            shapes.push_str(&dml::xfrm("dsp:txXfrm", &e));
        }
        shapes.push_str("</dsp:sp>");
    };
    for c in &el.children {
        c.walk(&mut |c| {
            if c.kind != "group" {
                add(c, &mut shapes);
            }
        });
    }
    let drawing = format!(
        r#"{head}<dsp:drawing xmlns:dgm="{NS_DGM}" xmlns:dsp="{NS_DSP}" xmlns:a="{}" xmlns:r="{}"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>{shapes}</dsp:spTree></dsp:drawing>"#,
        super::NS_A,
        super::NS_R
    );
    let _ = theme;
    Parts { data, layout: layout_def, style, colors, drawing, rels: (!rels.items.is_empty()).then(|| rels.xml()) }
}

/// The outline and look from a data part (and the layout's id from its document point).
pub fn read_data(xml: &str) -> Option<Diagram> {
    let doc = util::parse_xml(xml).ok()?;
    let root = doc.root_element();
    let pts = child(root, "ptLst")?;
    let mut texts: Vec<(String, String)> = Vec::new();
    let mut doc_id = String::new();
    let mut layout = String::new();
    let mut colors = String::new();
    let mut style = String::new();
    for pt in children(pts, "pt") {
        let id = attr(pt, "modelId").unwrap_or("").to_string();
        match attr(pt, "type").unwrap_or("node") {
            "doc" => {
                doc_id = id;
                if let Some(pr) = child(pt, "prSet") {
                    layout = attr(pr, "loTypeId").unwrap_or("").to_string();
                    colors = attr(pr, "csTypeId").unwrap_or("").to_string();
                    style = attr(pr, "qsTypeId").unwrap_or("").to_string();
                }
            }
            "node" => {
                let text = child(pt, "t").map(|t| children(t, "p").map(|p| p.descendants().filter(|n| n.tag_name().name() == "t").map(util::all_text).collect::<String>()).collect::<Vec<_>>().join("\n")).unwrap_or_default();
                texts.push((id, text));
            }
            _ => {}
        }
    }
    // parOf connections (the default type): parent → [(order, child)].
    let mut kids: std::collections::HashMap<String, Vec<(u32, String)>> = std::collections::HashMap::new();
    if let Some(list) = child(root, "cxnLst") {
        for c in children(list, "cxn") {
            if attr(c, "type").is_some_and(|t| t != "parOf") {
                continue;
            }
            let (Some(src), Some(dst)) = (attr(c, "srcId"), attr(c, "destId")) else { continue };
            kids.entry(src.to_string()).or_default().push((attr(c, "srcOrd").and_then(|v| v.parse().ok()).unwrap_or(0), dst.to_string()));
        }
    }
    let mut nodes = Vec::new();
    fn visit(id: &str, level: u32, kids: &std::collections::HashMap<String, Vec<(u32, String)>>, texts: &[(String, String)], out: &mut Vec<DiagramNode>, guard: &mut usize) {
        let Some(list) = kids.get(id) else { return };
        let mut list = list.clone();
        list.sort();
        for (_, c) in list {
            *guard += 1;
            if *guard > 10_000 {
                return;
            }
            if let Some((_, t)) = texts.iter().find(|(tid, _)| *tid == c) {
                out.push(DiagramNode { text: t.clone(), level, pic: None });
                visit(&c, level + 1, kids, texts, out, guard);
            }
        }
    }
    let mut guard = 0;
    visit(&doc_id, 0, &kids, &texts, &mut nodes, &mut guard);
    if nodes.is_empty() {
        nodes = texts.into_iter().map(|(_, t)| DiagramNode { text: t, level: 0, pic: None }).collect();
    }
    let tail = |v: &str| v.rsplit('/').next().unwrap_or("").to_string();
    let ours = layout.starts_with(ID_PREFIX);
    let lname = tail(&layout);
    let layout = if ours && crate::diagram::LAYOUTS.iter().any(|l| l.0 == lname) { lname } else { known_layout(&lname).to_string() };
    let colors = if colors.starts_with(ID_PREFIX) {
        tail(&colors)
    } else {
        let t = tail(&colors);
        if t.starts_with("colorful") {
            "colorful".into()
        } else if let Some(n) = t.strip_prefix("accent").and_then(|r| r.chars().next()).filter(|c| ('1'..='6').contains(c)) {
            format!("accent{n}")
        } else {
            "accent1".into()
        }
    };
    let style = if style.starts_with(ID_PREFIX) { tail(&style) } else { "flat".into() };
    Some(Diagram { layout, colors, style, nodes })
}

/// The nearest of our layouts for another program's layout name (by its name, else its family).
fn known_layout(name: &str) -> &'static str {
    // Our own ids, in any case.
    if let Some(l) = crate::diagram::LAYOUTS.iter().find(|l| l.0.eq_ignore_ascii_case(name)) {
        return l.0;
    }
    let n = name.to_ascii_lowercase();
    let has = |k: &str| n.contains(k);
    // Names other programs use, nearest first.
    const NAMED: &[(&str, &str)] = &[
        ("bendingpicture", "bendingPictureCaption"),
        ("accentedpicture", "accentedPicture"),
        ("circularpicture", "circularPictureCallout"),
        ("picturegrid", "pictureGrid"),
        ("picturestrip", "pictureStrips"),
        ("pictureaccent", "pictureAccentList"),
        ("titledpicture", "titlePictureLineup"),
        ("pictureline", "titlePictureLineup"),
        ("snapshot", "snapshotPictureList"),
        ("framed", "framedPictures"),
        ("hexagonpicture", "hexagonPictures"),
        ("plist", "captionedPictures"),
        ("picture", "captionedPictures"),
        ("bprocess", "bendingProcess"),
        ("bending", "bendingProcess"),
        ("alternatingflow", "alternatingFlow"),
        ("staggered", "staggeredProcess"),
        ("stepdown", "stepDownProcess"),
        ("stepup", "stepUpProcess"),
        ("upwardarrow", "upwardArrow"),
        ("arrow2", "upwardArrow"),
        ("circlearrow", "circleArrowProcess"),
        ("continuousarrow", "continuousArrowProcess"),
        ("hprocess", "continuousArrowProcess"),
        ("funnel", "funnel"),
        ("gear", "gear"),
        ("hexagon", "hexagonCluster"),
        ("segmentedpyramid", "segmentedPyramid"),
        ("pyramid4", "segmentedPyramid"),
        ("stackedvenn", "stackedVenn"),
        ("venn3", "stackedVenn"),
        ("radialvenn", "radialVenn"),
        ("radial5", "radialVenn"),
        ("radiallist", "radialList"),
        ("convergingradial", "convergingRadial"),
        ("radial3", "convergingRadial"),
        ("divergingradial", "divergingRadial"),
        ("radial6", "divergingRadial"),
        ("radialcluster", "radialCluster"),
        ("cycle5", "segmentedCycle"),
        ("segmentedcycle", "segmentedCycle"),
        ("blockarc", "blockArcCycle"),
        ("cycle4", "cycleMatrix"),
        ("cyclematrix", "cycleMatrix"),
        ("nestedtarget", "nestedTarget"),
        ("target2", "nestedTarget"),
        ("opposing", "opposingArrows"),
        ("diverging", "divergingArrows"),
        ("converging", "convergingArrows"),
        ("arrow5", "divergingArrows"),
        ("arrow3", "opposingArrows"),
        ("tablehierarchy", "tableHierarchy"),
        ("hierarchy3", "hierarchyList"),
        ("architecture", "architectureLayout"),
        ("squareaccent", "squareAccentList"),
        ("vchevron", "verticalChevronList"),
        ("chevron2", "verticalChevronList"),
        ("bracket", "bracketList"),
        ("lineddlist", "linedList"),
        ("lined", "linedList"),
        ("tablelist", "tableList"),
        ("trapezoid", "trapezoidList"),
        ("equation", "equation"),
        ("timeline", "basicTimeline"),
    ];
    if let Some((_, id)) = NAMED.iter().find(|(k, _)| has(k)) {
        return id;
    }
    if has("org") || has("hierarchy") {
        if has("horizontal") { "horizontalHierarchy" } else { "orgChart" }
    } else if has("cycle") {
        if has("radial") { "radialCycle" } else { "basicCycle" }
    } else if has("venn") {
        "basicVenn"
    } else if has("target") {
        "basicTarget"
    } else if has("matrix") {
        "basicMatrix"
    } else if has("pyramid") {
        if has("invert") { "invertedPyramid" } else if has("list") { "pyramidList" } else { "basicPyramid" }
    } else if has("chevron") {
        if has("v") && !has("hchevron") { "verticalChevronProcess" } else { "chevronProcess" }
    } else if has("process") || has("arrow") {
        if has("vprocess") || has("vertical") { "verticalProcess" } else { "basicProcess" }
    } else if has("vlist") || has("vertical") {
        "verticalBulletList"
    } else if has("hlist") {
        "horizontalBulletList"
    } else {
        "basicBlockList"
    }
}
