//! Complete DrawingML diagram definitions (ECMA-376 Part 1 §21.4) for the SmartArt kinds the
//! app exports: layout definitions (layout nodes, algorithms, constraints, rules, iteration), the
//! quick style and the colour definition. They use the standard uniqueIds of the matching
//! built-in layouts, so PowerPoint lays the diagram out again when nodes are added or removed.

const NS: &str = "xmlns:dgm=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";
const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

/// (uniqueId suffix, category) of a kind.
pub fn layout_id(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "process" => ("process1", "process"),
        "cycle" => ("cycle1", "cycle"),
        "hierarchy" => ("hierarchy1", "hierarchy"),
        _ => ("default", "list"),
    }
}

fn shape(ty: &str) -> String {
    if ty.is_empty() {
        "<dgm:shape r:blip=\"\"><dgm:adjLst/></dgm:shape>".into()
    } else {
        format!("<dgm:shape type=\"{ty}\" r:blip=\"\"><dgm:adjLst/></dgm:shape>")
    }
}

/// A text node: `tx` algorithm, the shape, its text from the data point, margins from the font size.
fn text_node(name: &str, ty: &str, style: &str) -> String {
    format!(
        "<dgm:layoutNode name=\"{name}\" styleLbl=\"{style}\"><dgm:varLst><dgm:bulletEnabled val=\"1\"/></dgm:varLst><dgm:alg type=\"tx\"/>{}<dgm:presOf axis=\"desOrSelf\" ptType=\"node\"/><dgm:constrLst><dgm:constr type=\"tMarg\" refType=\"primFontSz\" fact=\"0.3\"/><dgm:constr type=\"bMarg\" refType=\"primFontSz\" fact=\"0.3\"/><dgm:constr type=\"lMarg\" refType=\"primFontSz\" fact=\"0.3\"/><dgm:constr type=\"rMarg\" refType=\"primFontSz\" fact=\"0.3\"/></dgm:constrLst><dgm:ruleLst><dgm:rule type=\"primFontSz\" val=\"5\" fact=\"NaN\" max=\"NaN\"/></dgm:ruleLst></dgm:layoutNode>",
        shape(ty)
    )
}

pub fn layout_def(kind: &str) -> String {
    let (id, cat) = layout_id(kind);
    let body = match kind {
        "process" => format!(
            "<dgm:layoutNode name=\"Name0\"><dgm:varLst><dgm:dir/><dgm:resizeHandles val=\"exact\"/></dgm:varLst><dgm:alg type=\"lin\"><dgm:param type=\"linDir\" val=\"fromL\"/><dgm:param type=\"nodeVertAlign\" val=\"mid\"/></dgm:alg>{}<dgm:presOf/><dgm:constrLst><dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.6\"/><dgm:constr type=\"w\" for=\"ch\" forName=\"sibTrans\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.4\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"sibTrans\" refType=\"h\" refFor=\"ch\" refForName=\"node\" fact=\"0.4\"/><dgm:constr type=\"primFontSz\" for=\"ch\" forName=\"node\" op=\"equ\" val=\"65\"/></dgm:constrLst><dgm:ruleLst/><dgm:forEach name=\"Name1\" axis=\"ch\" ptType=\"node\">{}<dgm:forEach name=\"Name2\" axis=\"followSib\" ptType=\"sibTrans\" cnt=\"1\"><dgm:layoutNode name=\"sibTrans\" styleLbl=\"sibTrans2D1\"><dgm:alg type=\"tx\"/>{}<dgm:presOf axis=\"self\"/><dgm:constrLst/><dgm:ruleLst/></dgm:layoutNode></dgm:forEach></dgm:forEach></dgm:layoutNode>",
            shape(""),
            text_node("node", "roundRect", "node1"),
            shape("rightArrow")
        ),
        "cycle" => format!(
            "<dgm:layoutNode name=\"Name0\"><dgm:varLst><dgm:dir/><dgm:resizeHandles val=\"exact\"/></dgm:varLst><dgm:alg type=\"cycle\"><dgm:param type=\"stAng\" val=\"0\"/><dgm:param type=\"spanAng\" val=\"360\"/></dgm:alg>{}<dgm:presOf/><dgm:constrLst><dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.6\"/><dgm:constr type=\"w\" for=\"ch\" forName=\"sibTrans\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.25\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"sibTrans\" refType=\"w\" refFor=\"ch\" refForName=\"sibTrans\"/><dgm:constr type=\"sp\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.2\"/><dgm:constr type=\"primFontSz\" for=\"ch\" forName=\"node\" op=\"equ\" val=\"65\"/></dgm:constrLst><dgm:ruleLst/><dgm:forEach name=\"Name1\" axis=\"ch\" ptType=\"node\">{}<dgm:forEach name=\"Name2\" axis=\"followSib\" ptType=\"sibTrans\" cnt=\"1\"><dgm:layoutNode name=\"sibTrans\" styleLbl=\"sibTrans2D1\"><dgm:alg type=\"tx\"/>{}<dgm:presOf axis=\"self\"/><dgm:constrLst/><dgm:ruleLst/></dgm:layoutNode></dgm:forEach></dgm:forEach></dgm:layoutNode>",
            shape(""),
            text_node("node", "ellipse", "node1"),
            shape("rightArrow")
        ),
        "hierarchy" => format!(
            "<dgm:layoutNode name=\"hierChild1\"><dgm:varLst><dgm:chPref val=\"1\"/><dgm:dir/><dgm:animOne val=\"branch\"/><dgm:animLvl val=\"lvl\"/><dgm:resizeHandles/></dgm:varLst><dgm:alg type=\"hierChild\"><dgm:param type=\"linDir\" val=\"fromL\"/></dgm:alg>{s}<dgm:presOf/><dgm:constrLst><dgm:constr type=\"primFontSz\" for=\"des\" ptType=\"node\" op=\"equ\" val=\"65\"/><dgm:constr type=\"w\" for=\"des\" forName=\"node1\" refType=\"w\"/><dgm:constr type=\"h\" for=\"des\" forName=\"node1\" refType=\"w\" refFor=\"des\" refForName=\"node1\" fact=\"0.6\"/><dgm:constr type=\"w\" for=\"des\" forName=\"node2\" refType=\"w\" refFor=\"des\" refForName=\"node1\"/><dgm:constr type=\"h\" for=\"des\" forName=\"node2\" refType=\"h\" refFor=\"des\" refForName=\"node1\"/><dgm:constr type=\"sibSp\" refType=\"w\" refFor=\"des\" refForName=\"node1\" fact=\"0.1\"/><dgm:constr type=\"sibSp\" for=\"des\" forName=\"hierChild2\" refType=\"sibSp\"/><dgm:constr type=\"sibSp\" for=\"des\" forName=\"hierChild3\" refType=\"sibSp\"/><dgm:constr type=\"sp\" for=\"des\" forName=\"hierRoot1\" refType=\"h\" refFor=\"des\" refForName=\"node1\" fact=\"0.5\"/><dgm:constr type=\"sp\" for=\"des\" forName=\"hierRoot2\" refType=\"sp\" refFor=\"des\" refForName=\"hierRoot1\"/></dgm:constrLst><dgm:ruleLst/><dgm:forEach name=\"Name0\" axis=\"ch\"><dgm:forEach name=\"Name1\" axis=\"self\" ptType=\"node\"><dgm:layoutNode name=\"hierRoot1\"><dgm:alg type=\"hierRoot\"/>{s}<dgm:presOf/><dgm:constrLst><dgm:constr type=\"bendDist\" for=\"des\" ptType=\"parTrans\" refType=\"sp\" fact=\"0.5\"/></dgm:constrLst><dgm:ruleLst/>{n1}<dgm:layoutNode name=\"hierChild2\"><dgm:alg type=\"hierChild\"><dgm:param type=\"linDir\" val=\"fromL\"/></dgm:alg>{s}<dgm:presOf/><dgm:constrLst/><dgm:ruleLst/><dgm:forEach name=\"Name2\" axis=\"ch\"><dgm:forEach name=\"Name3\" axis=\"self\" ptType=\"parTrans\" cnt=\"1\"><dgm:layoutNode name=\"conn\"><dgm:alg type=\"conn\"><dgm:param type=\"dim\" val=\"1D\"/><dgm:param type=\"endSty\" val=\"noArr\"/><dgm:param type=\"connRout\" val=\"bend\"/><dgm:param type=\"begPts\" val=\"bCtr\"/><dgm:param type=\"endPts\" val=\"tCtr\"/></dgm:alg><dgm:shape type=\"conn\" r:blip=\"\"><dgm:adjLst/></dgm:shape><dgm:presOf axis=\"self\"/><dgm:constrLst><dgm:constr type=\"h\" refType=\"w\" fact=\"0.05\"/><dgm:constr type=\"begPad\"/><dgm:constr type=\"endPad\"/></dgm:constrLst><dgm:ruleLst/></dgm:layoutNode></dgm:forEach><dgm:forEach name=\"Name4\" axis=\"self\" ptType=\"node\"><dgm:layoutNode name=\"hierRoot2\"><dgm:alg type=\"hierRoot\"/>{s}<dgm:presOf/><dgm:constrLst/><dgm:ruleLst/>{n2}<dgm:layoutNode name=\"hierChild3\"><dgm:alg type=\"hierChild\"><dgm:param type=\"linDir\" val=\"fromL\"/></dgm:alg>{s}<dgm:presOf/><dgm:constrLst/><dgm:ruleLst/><dgm:forEach name=\"Name5\" ref=\"Name2\"/></dgm:layoutNode></dgm:layoutNode></dgm:forEach></dgm:forEach></dgm:layoutNode></dgm:layoutNode></dgm:forEach></dgm:forEach></dgm:layoutNode>",
            s = shape(""),
            n1 = text_node("node1", "roundRect", "node0").replace("axis=\"desOrSelf\"", "axis=\"self\""),
            n2 = text_node("node2", "roundRect", "node1").replace("axis=\"desOrSelf\"", "axis=\"self\"")
        ),
        _ => format!(
            "<dgm:layoutNode name=\"diagram\"><dgm:varLst><dgm:dir/><dgm:resizeHandles val=\"exact\"/></dgm:varLst><dgm:choose name=\"Name0\"><dgm:if name=\"Name1\" func=\"var\" arg=\"dir\" op=\"equ\" val=\"norm\"><dgm:alg type=\"snake\"><dgm:param type=\"grDir\" val=\"tL\"/><dgm:param type=\"flowDir\" val=\"row\"/><dgm:param type=\"contDir\" val=\"sameDir\"/><dgm:param type=\"off\" val=\"ctr\"/></dgm:alg></dgm:if><dgm:else name=\"Name2\"><dgm:alg type=\"snake\"><dgm:param type=\"grDir\" val=\"tR\"/><dgm:param type=\"flowDir\" val=\"row\"/><dgm:param type=\"contDir\" val=\"sameDir\"/><dgm:param type=\"off\" val=\"ctr\"/></dgm:alg></dgm:else></dgm:choose>{}<dgm:presOf/><dgm:constrLst><dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.6\"/><dgm:constr type=\"w\" for=\"ch\" forName=\"sibTrans\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.1\"/><dgm:constr type=\"sp\" refType=\"w\" refFor=\"ch\" refForName=\"sibTrans\"/><dgm:constr type=\"primFontSz\" for=\"ch\" forName=\"node\" op=\"equ\" val=\"65\"/></dgm:constrLst><dgm:ruleLst/><dgm:forEach name=\"Name3\" axis=\"ch\" ptType=\"node\">{}<dgm:forEach name=\"Name4\" axis=\"followSib\" ptType=\"sibTrans\" cnt=\"1\"><dgm:layoutNode name=\"sibTrans\"><dgm:alg type=\"sp\"/>{}<dgm:presOf/><dgm:constrLst/><dgm:ruleLst/></dgm:layoutNode></dgm:forEach></dgm:forEach></dgm:layoutNode>",
            shape(""),
            text_node("node", "rect", "node1"),
            shape("")
        ),
    };
    format!("{HEAD}<dgm:layoutDef {NS} uniqueId=\"urn:microsoft.com/office/officeart/2005/8/layout/{id}\"><dgm:title val=\"\"/><dgm:desc val=\"\"/><dgm:catLst><dgm:cat type=\"{cat}\" pri=\"1000\"/></dgm:catLst>{body}</dgm:layoutDef>")
}

fn style_lbl(name: &str, ln: u32, fill: u32, font: &str) -> String {
    format!(
        "<dgm:styleLbl name=\"{name}\"><dgm:scene3d><a:camera prst=\"orthographicFront\"/><a:lightRig rig=\"threePt\" dir=\"t\"/></dgm:scene3d><dgm:sp3d/><dgm:txPr/><dgm:style><a:lnRef idx=\"{ln}\"><a:scrgbClr r=\"0\" g=\"0\" b=\"0\"/></a:lnRef><a:fillRef idx=\"{fill}\"><a:scrgbClr r=\"0\" g=\"0\" b=\"0\"/></a:fillRef><a:effectRef idx=\"0\"><a:scrgbClr r=\"0\" g=\"0\" b=\"0\"/></a:effectRef><a:fontRef idx=\"minor\"><a:schemeClr val=\"{font}\"/></a:fontRef></dgm:style></dgm:styleLbl>"
    )
}

pub fn style_def() -> String {
    let lbls: String = [("node0", 2, 1, "lt1"), ("node1", 2, 1, "lt1"), ("lnNode1", 2, 1, "lt1"), ("vennNode1", 2, 1, "tx1"), ("parChTrans1D1", 2, 0, "tx1"), ("parChTrans1D2", 2, 0, "tx1"), ("sibTrans1D1", 1, 0, "tx1"), ("sibTrans2D1", 0, 1, "lt1"), ("bgShp", 0, 1, "tx1"), ("trBgShp", 0, 1, "lt1"), ("revTx", 0, 0, "tx1"), ("fgAcc1", 2, 1, "tx1"), ("alignNode1", 2, 1, "lt1")]
        .iter()
        .map(|(n, l, f, c)| style_lbl(n, *l, *f, c))
        .collect();
    format!("{HEAD}<dgm:styleDef {NS} uniqueId=\"urn:microsoft.com/office/officeart/2005/8/quickstyle/simple1\"><dgm:title val=\"\"/><dgm:desc val=\"\"/><dgm:catLst><dgm:cat type=\"simple\" pri=\"10100\"/></dgm:catLst><dgm:scene3d><a:camera prst=\"orthographicFront\"/><a:lightRig rig=\"threePt\" dir=\"t\"/></dgm:scene3d>{lbls}</dgm:styleDef>")
}

fn color_lbl(name: &str, fill: &str, line: &str, text: &str) -> String {
    format!(
        "<dgm:styleLbl name=\"{name}\"><dgm:fillClrLst meth=\"repeat\">{fill}</dgm:fillClrLst><dgm:linClrLst meth=\"repeat\">{line}</dgm:linClrLst><dgm:effectClrLst/><dgm:txLinClrLst/><dgm:txFillClrLst meth=\"repeat\">{text}</dgm:txFillClrLst><dgm:txEffectClrLst/></dgm:styleLbl>"
    )
}

pub fn colors_def() -> String {
    let acc = "<a:schemeClr val=\"accent1\"/>";
    let lt = "<a:schemeClr val=\"lt1\"/>";
    let dk = "<a:schemeClr val=\"dk1\"/>";
    let tint = "<a:schemeClr val=\"accent1\"><a:tint val=\"60000\"/></a:schemeClr>";
    let lbls: String = [
        ("node0", acc, lt, lt),
        ("node1", acc, lt, lt),
        ("lnNode1", acc, lt, lt),
        ("alignNode1", acc, acc, lt),
        ("vennNode1", "<a:schemeClr val=\"accent1\"><a:alpha val=\"50000\"/></a:schemeClr>", lt, dk),
        ("parChTrans1D1", acc, "<a:schemeClr val=\"accent1\"><a:shade val=\"60000\"/></a:schemeClr>", dk),
        ("parChTrans1D2", acc, "<a:schemeClr val=\"accent1\"><a:shade val=\"60000\"/></a:schemeClr>", dk),
        ("sibTrans1D1", acc, acc, dk),
        ("sibTrans2D1", tint, tint, lt),
        ("bgShp", "<a:schemeClr val=\"accent1\"><a:tint val=\"40000\"/></a:schemeClr>", acc, dk),
        ("trBgShp", "<a:schemeClr val=\"accent1\"><a:tint val=\"50000\"/><a:alpha val=\"40000\"/></a:schemeClr>", acc, lt),
        ("revTx", "<a:schemeClr val=\"lt1\"><a:alpha val=\"0\"/></a:schemeClr>", "<a:schemeClr val=\"dk1\"><a:alpha val=\"0\"/></a:schemeClr>", dk),
        ("fgAcc1", "<a:schemeClr val=\"lt1\"><a:alpha val=\"90000\"/></a:schemeClr>", acc, dk),
    ]
    .iter()
    .map(|(n, f, l, t)| color_lbl(n, f, l, t))
    .collect();
    format!("{HEAD}<dgm:colorsDef {NS} uniqueId=\"urn:microsoft.com/office/officeart/2005/8/colors/accent1_2\"><dgm:title val=\"\"/><dgm:desc val=\"\"/><dgm:catLst><dgm:cat type=\"accent1\" pri=\"11200\"/></dgm:catLst>{lbls}</dgm:colorsDef>")
}
