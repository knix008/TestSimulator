//! package master: `doc.masters` → one `p:sldMaster` per master (its theme, background, shapes and
//! placeholders, `p:txStyles` from `textStyles`, `p:hf`), every layout as a `p:sldLayout` (name, type,
//! preserve, showMasterSp, placeholders with type / idx / custom prompts, `a:lstStyle` from the
//! placeholder's levels), and the notes / handout masters from `doc.notesMaster` / `doc.handoutMaster`.

use super::*;

/// What the presentation part needs from the masters.
pub(super) struct MastersOut {
    /// (part path relative to `ppt/`, sldMasterId id)
    pub masters: Vec<(String, u64)>,
    /// "<master id>|<layout id>" → slideLayout number (1-based)
    pub layout_no: HashMap<String, usize>,
    /// layout number of the first master's layout per type (slides of older documents)
    pub by_type: HashMap<String, usize>,
    pub first_master: String,
    pub themes: usize,
}

impl MastersOut {
    /// The slideLayout number a slide uses (its master / layout ids, else by layout type, else blank).
    pub fn layout_for(&self, slide: &Value) -> usize {
        let mid = s(slide, "master").unwrap_or(&self.first_master);
        let lid = sd(slide, "layout", "blank");
        if let Some(n) = self.layout_no.get(&format!("{mid}|{lid}")).or_else(|| self.layout_no.get(&format!("{}|{lid}", self.first_master))) {
            return *n;
        }
        let ty = builtin_type(lid);
        self.by_type.get(ty).or_else(|| self.by_type.get("blank")).copied().unwrap_or(1)
    }
}

/// OOXML layout type of the built-in layout ids (core/masters.js BUILTIN_TYPE).
fn builtin_type(id: &str) -> &'static str {
    match id {
        "title" => "title",
        "title-content" | "agenda" => "obj",
        "two-content" => "twoObj",
        "comparison" => "twoTxTwoObj",
        "section" => "secHead",
        "title-only" => "titleOnly",
        "blank" => "blank",
        "picture-caption" => "picTx",
        _ => "cust",
    }
}

const LAYOUT_TYPES: [&str; 36] = [
    "title", "tx", "twoColTx", "tbl", "txAndChart", "chartAndTx", "dgm", "chart", "txAndClipArt", "clipArtAndTx", "titleOnly", "blank", "txAndObj", "objAndTx", "objOnly", "obj", "txAndMedia", "mediaAndTx",
    "objOverTx", "txOverObj", "txAndTwoObj", "twoObjAndTx", "twoObjOverTx", "fourObj", "vertTx", "clipArtAndVertTx", "vertTitleAndTx", "vertTitleAndTxOverChart", "twoObj", "objAndTwoObj", "twoObjAndObj", "cust", "secHead", "twoTxTwoObj", "objTx", "picTx",
];
const PH_TYPES: [&str; 16] = ["title", "body", "ctrTitle", "subTitle", "dt", "sldNum", "ftr", "hdr", "obj", "chart", "tbl", "clipArt", "dgm", "media", "sldImg", "pic"];

impl<'a> Ex<'a> {
    /// `<p:ph>` from an element's `phType` / `phIdx` (vertical text → orient="vert"; a layout
    /// placeholder with its own text → hasCustomPrompt).
    pub(super) fn ph_dyn(el: &Value, tpl: bool) -> Option<String> {
        let t = s(el, "phType").filter(|t| PH_TYPES.contains(t))?;
        let mut a = String::new();
        if t != "obj" {
            let _ = write!(a, " type=\"{t}\"");
        }
        if el.pointer("/text/dir").and_then(|d| d.as_str()).map(|d| d.starts_with("vert") || d == "eaVert").unwrap_or(false) {
            a.push_str(" orient=\"vert\"");
        }
        match t {
            "dt" => a.push_str(" sz=\"half\""),
            "ftr" | "sldNum" => a.push_str(" sz=\"quarter\""),
            _ => {}
        }
        let idx = el.get("phIdx").and_then(|v| v.as_f64()).map(|v| v.round() as i64);
        if let Some(i) = idx.filter(|i| *i > 0 || !matches!(t, "title" | "ctrTitle")) {
            let _ = write!(a, " idx=\"{i}\"");
        }
        if tpl && !matches!(t, "dt" | "ftr" | "sldNum" | "hdr") {
            let typed = arr(el.get("text").unwrap_or(&Value::Null), "paragraphs").iter().any(|p| arr(p, "runs").iter().any(|r| !sd(r, "text", "").trim().is_empty()));
            if typed {
                a.push_str(" hasCustomPrompt=\"1\"");
            }
        }
        Some(format!("<p:ph{a}/>"))
    }

    /// One text style level (`a:lvlNpPr` with `a:defRPr`) from a flat level (textStyles / notes).
    fn lvl_ppr(&self, n: usize, lv: &Value) -> String {
        let mut a = String::new();
        if let Some(m) = f(lv, "marL") {
            let _ = write!(a, " marL=\"{}\"", emu(m.max(0.0)));
        }
        if let Some(i) = f(lv, "indent") {
            let _ = write!(a, " indent=\"{}\"", emu(i));
        }
        let algn = match sd(lv, "align", "left") {
            "center" => "ctr",
            "right" => "r",
            "justify" => "just",
            _ => "l",
        };
        let _ = write!(a, " algn=\"{algn}\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"");
        let mut c = String::new();
        if let Some(lh) = f(lv, "lineHeight").filter(|v| *v > 0.0) {
            let _ = write!(c, "<a:lnSpc><a:spcPct val=\"{}\"/></a:lnSpc>", ((lh / 1.2) * 100000.0).round() as i64);
        }
        if let Some(v) = f(lv, "spaceBefore") {
            let _ = write!(c, "<a:spcBef><a:spcPts val=\"{}\"/></a:spcBef>", (v.max(0.0) * 100.0).round() as i64);
        }
        if let Some(v) = f(lv, "spaceAfter") {
            let _ = write!(c, "<a:spcAft><a:spcPts val=\"{}\"/></a:spcAft>", (v.max(0.0) * 100.0).round() as i64);
        }
        match lv.get("bullet") {
            Some(Value::Null) => c.push_str("<a:buNone/>"),
            Some(b) if b.is_object() => {
                if sd(b, "type", "char") == "num" {
                    let ty = match sd(b, "style", "1.") {
                        "1)" => "arabicParenR",
                        "(1)" => "arabicParenBoth",
                        "a." => "alphaLcPeriod",
                        "A." => "alphaUcPeriod",
                        "i." => "romanLcPeriod",
                        "I." => "romanUcPeriod",
                        _ => "arabicPeriod",
                    };
                    let _ = write!(c, "<a:buFont typeface=\"+mj-lt\"/><a:buAutoNum type=\"{ty}\"/>");
                } else {
                    let ch: String = s(b, "char").filter(|x| !x.is_empty()).unwrap_or("•").chars().take(1).collect();
                    let _ = write!(c, "<a:buFont typeface=\"Arial\"/><a:buChar char=\"{}\"/>", esc(&ch));
                }
            }
            _ => {}
        }
        let mut r = String::new();
        if let Some(sz) = f(lv, "size") {
            let _ = write!(r, " sz=\"{}\"", (sz * 100.0).round() as i64);
        }
        if let Some(b_) = lv.get("b").and_then(|v| v.as_bool()) {
            let _ = write!(r, " b=\"{}\"", if b_ { 1 } else { 0 });
        }
        if let Some(i) = lv.get("i").and_then(|v| v.as_bool()) {
            let _ = write!(r, " i=\"{}\"", if i { 1 } else { 0 });
        }
        let mut rc = String::new();
        if let Some(col) = s(lv, "color") {
            let _ = write!(rc, "<a:solidFill>{}</a:solidFill>", self.clr(col, 1.0));
        }
        if let Some(font) = s(lv, "font").filter(|f| !f.is_empty()) {
            rc.push_str(&Self::font_xml(font));
        }
        format!("<a:lvl{n}pPr{a}>{c}<a:defRPr{r} kern=\"1200\">{rc}</a:defRPr></a:lvl{n}pPr>")
    }

    fn tx_styles(&self, ts: &Value) -> String {
        let title = ts.get("title").cloned().unwrap_or(Value::Null);
        let body: String = arr(ts, "body").iter().take(9).enumerate().map(|(i, l)| self.lvl_ppr(i + 1, l)).collect();
        let other = ts.get("other").cloned().unwrap_or(Value::Null);
        format!(
            "<p:txStyles><p:titleStyle>{}</p:titleStyle><p:bodyStyle>{body}</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang=\"en-US\"/></a:defPPr>{}</p:otherStyle></p:txStyles>",
            self.lvl_ppr(1, &title),
            self.lvl_ppr(1, &other)
        )
    }

    /// `a:lstStyle` of a master / layout placeholder: one level per paragraph level it has.
    pub(super) fn lst_style_of(&self, tb: &Value) -> String {
        let mut seen = [false; 9];
        let mut out = String::new();
        for para in arr(tb, "paragraphs") {
            let l = (fd(para, "level", 0.0).clamp(0.0, 8.0)) as usize;
            if seen[l] {
                continue;
            }
            seen[l] = true;
            let r0 = arr(para, "runs").first().cloned().unwrap_or(Value::Null);
            let mut lv = serde_json::Map::new();
            for k in ["align", "bullet", "lineHeight", "spaceBefore", "spaceAfter", "marL", "indent"] {
                if let Some(v) = para.get(k) {
                    lv.insert(k.into(), v.clone());
                }
            }
            for k in ["font", "size", "color", "b", "i"] {
                if let Some(v) = r0.get(k) {
                    lv.insert(k.into(), v.clone());
                }
            }
            if para.get("bullet").is_none() {
                lv.remove("bullet");
            }
            out.push_str(&self.lvl_ppr(l + 1, &Value::Object(lv)));
        }
        if out.is_empty() {
            "<a:lstStyle/>".into()
        } else {
            format!("<a:lstStyle>{out}</a:lstStyle>")
        }
    }

    /// A theme part from a theme object (the document's or a master's own).
    fn theme_xml_of(&self, th: &Value) -> String {
        let colors = th.get("colors").cloned().unwrap_or(Value::Null);
        let c = |k: &str, d: &str| s(&colors, k).and_then(parse_hex_color).map(|(h, _)| h).unwrap_or_else(|| d.to_string());
        let fonts = th.get("fonts").cloned().unwrap_or(Value::Null);
        let face = |k: &str, d: &str| -> String {
            let f = sd(&fonts, k, d);
            let first = f.split(',').next().unwrap_or(d).trim().trim_matches(|c| c == '"' || c == '\'').to_string();
            if first.is_empty() || first.starts_with("theme:") {
                d.to_string()
            } else {
                first
            }
        };
        let name = sd(th, "name", "MySpeechMaster");
        let (bg, text, title) = (c("bg", "FFFFFF"), c("text", "000000"), c("title", "1F2937"));
        let link = c("link", "0563C1");
        let mut clr = String::new();
        for (tag, v) in [
            ("dk1", text.clone()),
            ("lt1", bg.clone()),
            ("dk2", title),
            ("lt2", c("bg2", &bg)),
            ("accent1", c("accent1", "4472C4")),
            ("accent2", c("accent2", "ED7D31")),
            ("accent3", c("accent3", "A5A5A5")),
            ("accent4", c("accent4", "FFC000")),
            ("accent5", c("accent5", "5B9BD5")),
            ("accent6", c("accent6", "70AD47")),
            ("hlink", link.clone()),
            ("folHlink", c("folLink", &link)),
        ] {
            let _ = write!(clr, "<a:{tag}><a:srgbClr val=\"{v}\"/></a:{tag}>");
        }
        // package designfile: East Asian faces, theme effect styles and scheme names (export.rs df_theme_bits)
        let (df_fonts, df_fx, df_cn, df_fname) = self.df_theme_bits(th, name, &face("heading", "Calibri Light"), &face("body", "Calibri"));
        let (df_cn, df_fname) = (esc(&df_cn), esc(&df_fname));
        let ln = |w: i64| format!("<a:ln w=\"{w}\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/><a:miter lim=\"800000\"/></a:ln>");
        let fills = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"><a:tint val=\"50000\"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"><a:shade val=\"80000\"/></a:schemeClr></a:solidFill>";
        format!(
            "{XML_HEAD}<a:theme xmlns:a=\"{NS_A}\" name=\"{n}\"><a:themeElements><a:clrScheme name=\"{df_cn}\">{clr}</a:clrScheme><a:fontScheme name=\"{df_fname}\">{df_fonts}</a:fontScheme><a:fmtScheme name=\"MySpeechMaster\"><a:fillStyleLst>{fills}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst><a:effectStyleLst>{df_fx}</a:effectStyleLst><a:bgFillStyleLst>{fills}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>",
            ln(6350),
            ln(12700),
            ln(19050),
            n = esc(name)
        )
    }

    /// Masters, layouts and their themes (theme1 … themeN). Older documents without `masters` keep
    /// the fixed six layouts of one master.
    pub(super) fn write_masters(&mut self) -> MastersOut {
        let masters = arr(self.doc, "masters").clone();
        let mut out = MastersOut { masters: Vec::new(), layout_no: HashMap::new(), by_type: HashMap::new(), first_master: String::new(), themes: 0 };
        let doc_theme = self.doc.get("theme").cloned().unwrap_or(Value::Null);
        if masters.is_empty() {
            let theme_name = sd(&doc_theme, "name", "MySpeechMaster").to_string();
            self.add("ppt/theme/theme1.xml", self.theme_xml(&theme_name).into_bytes(), Some(CT_THEME));
            let mut mp = Part::new(0);
            let mx = self.master_xml(&mut mp);
            self.add("ppt/slideMasters/slideMaster1.xml", mx.into_bytes(), Some(CT_MASTER));
            self.add("ppt/slideMasters/_rels/slideMaster1.xml.rels", mp.rels.xml().into_bytes(), None);
            for i in 0..LAYOUTS.len() {
                let lx = self.layout_xml(i);
                self.add(&format!("ppt/slideLayouts/slideLayout{}.xml", i + 1), lx.into_bytes(), Some(CT_LAYOUT));
                let mut r = Rels::default();
                r.add("slideMaster", "../slideMasters/slideMaster1.xml", false);
                self.add(&format!("ppt/slideLayouts/_rels/slideLayout{}.xml.rels", i + 1), r.xml().into_bytes(), None);
                out.by_type.entry(LAYOUTS[i].0.to_string()).or_insert(i + 1);
            }
            out.masters.push(("slideMasters/slideMaster1.xml".into(), 2147483648));
            out.themes = 1;
            return out;
        }
        out.first_master = sd(&masters[0], "id", "").to_string();
        let mut next_id: u64 = 2147483648;
        let mut lno = 0usize;
        for (mi, m) in masters.iter().enumerate() {
            let mno = mi + 1;
            let mid = sd(m, "id", "").to_string();
            let master_sid = next_id;
            next_id += 1;
            let th = m.get("theme").filter(|t| t.is_object()).cloned().unwrap_or_else(|| doc_theme.clone());
            self.add(&format!("ppt/theme/theme{mno}.xml"), self.theme_xml_of(&th).into_bytes(), Some(CT_THEME));
            let mut mp = Part::new(0);
            mp.tpl = true;
            let mut ids = String::new();
            let theme_bg = th.get("background").cloned().unwrap_or(Value::Null);
            for l in arr(m, "layouts") {
                lno += 1;
                let lsid = next_id;
                next_id += 1;
                let rid = mp.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{lno}.xml"), false);
                let _ = write!(ids, "<p:sldLayoutId id=\"{lsid}\" r:id=\"{rid}\"/>");
                out.layout_no.insert(format!("{mid}|{}", sd(l, "id", "")), lno);
                let ty = s(l, "type").filter(|t| LAYOUT_TYPES.contains(t)).unwrap_or("cust");
                if mi == 0 {
                    out.by_type.entry(ty.to_string()).or_insert(lno);
                }
                let mut lp = Part::new(0);
                lp.tpl = true;
                lp.rels.add("slideMaster", &format!("../slideMasters/slideMaster{mno}.xml"), false);
                let lels = arr(l, "elements").clone();
                lp.assign(&lels);
                let bg = match obj(l, "background") {
                    Some(f) if sd(f, "type", "none") != "none" => self.bg(&mut lp, f),
                    _ => String::new(),
                };
                let tree = self.sp_tree(&mut lp, "", &lels);
                let name = s(l, "name").filter(|n| !n.is_empty()).map(|n| n.to_string()).unwrap_or_else(|| builtin_name(sd(l, "id", "")).to_string());
                let mut attrs = format!(" type=\"{ty}\" preserve=\"1\"");
                if ty == "cust" {
                    attrs.push_str(" userDrawn=\"1\"");
                }
                if b(l, "hideMasterShapes") {
                    attrs.push_str(" showMasterSp=\"0\"");
                }
                let x = format!(
                    "{XML_HEAD}<p:sldLayout xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"{attrs}><p:cSld name=\"{}\">{bg}{tree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
                    esc(&name)
                );
                self.add(&format!("ppt/slideLayouts/slideLayout{lno}.xml"), x.into_bytes(), Some(CT_LAYOUT));
                self.add(&format!("ppt/slideLayouts/_rels/slideLayout{lno}.xml.rels"), lp.rels.xml().into_bytes(), None);
            }
            mp.rels.add("theme", &format!("../theme/theme{mno}.xml"), false);
            let els = arr(m, "elements").clone();
            mp.assign(&els);
            let fill = obj(m, "background").filter(|f| sd(f, "type", "none") != "none").cloned().unwrap_or(theme_bg);
            let bg = if fill.is_object() { self.bg(&mut mp, &fill) } else { String::new() };
            let tree = self.sp_tree(&mut mp, "", &els);
            let ts = m.get("textStyles").cloned().unwrap_or(Value::Null);
            let x = format!(
                "{XML_HEAD}<p:sldMaster xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"{}><p:cSld{}>{bg}{tree}</p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:sldLayoutIdLst>{ids}</p:sldLayoutIdLst>{}{}</p:sldMaster>",
                if b(m, "preserve") { " preserve=\"1\"" } else { "" },
                s(m, "name").filter(|n| !n.is_empty()).map(|n| format!(" name=\"{}\"", esc(n))).unwrap_or_default(),
                self.hf_xml(),
                self.tx_styles(&ts)
            );
            self.add(&format!("ppt/slideMasters/slideMaster{mno}.xml"), x.into_bytes(), Some(CT_MASTER));
            self.add(&format!("ppt/slideMasters/_rels/slideMaster{mno}.xml.rels"), mp.rels.xml().into_bytes(), None);
            out.masters.push((format!("slideMasters/slideMaster{mno}.xml"), master_sid));
        }
        out.themes = masters.len();
        out
    }

    /// A placeholder `p:sp` of a notes / handout master from its element (position, text style).
    fn page_ph(&self, el: &Value, id: u32, ty: &str, idx: u32) -> String {
        let (x, y, w, h) = (fd(el, "x", 0.0), fd(el, "y", 0.0), fd(el, "w", 100.0), fd(el, "h", 40.0));
        let name = match ty {
            "hdr" => "Header Placeholder",
            "dt" => "Date Placeholder",
            "sldImg" => "Slide Image Placeholder",
            "body" => "Notes Placeholder",
            "ftr" => "Footer Placeholder",
            _ => "Slide Number Placeholder",
        };
        let xf = format!("<a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm>", emu(x), emu(y), emu(w.max(1.0)), emu(h.max(1.0)));
        if ty == "sldImg" {
            return format!("<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{name} {}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\" noRot=\"1\" noChangeAspect=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"sldImg\" idx=\"{idx}\"/></p:nvPr></p:nvSpPr><p:spPr>{xf}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/><a:ln w=\"12700\"><a:solidFill><a:prstClr val=\"black\"/></a:solidFill></a:ln></p:spPr></p:sp>", id - 1);
        }
        let p0 = el.pointer("/text/paragraphs/0").cloned().unwrap_or(Value::Null);
        let algn = match sd(&p0, "align", "left") {
            "center" => "ctr",
            "right" => "r",
            _ => "l",
        };
        let anchor = match el.pointer("/text/vAlign").and_then(|v| v.as_str()).unwrap_or("top") {
            "middle" => "ctr",
            "bottom" => "b",
            _ => "t",
        };
        let sz = if ty == "body" { String::new() } else { format!(" sz=\"{}\"", (el.pointer("/text/paragraphs/0/runs/0/size").and_then(|v| v.as_f64()).unwrap_or(12.0) * 100.0).round() as i64) };
        let text = match ty {
            "sldNum" => format!("<a:fld id=\"{}\" type=\"slidenum\"><a:rPr lang=\"en-US\"/><a:t>‹#›</a:t></a:fld>", Self::guid("page-slidenum")),
            "dt" => format!("<a:fld id=\"{}\" type=\"datetimeFigureOut\"><a:rPr lang=\"en-US\"/><a:t>1/1/2026</a:t></a:fld>", Self::guid("page-date")),
            "body" => "<a:r><a:rPr lang=\"en-US\"/><a:t>Click to edit Master text styles</a:t></a:r>".into(),
            _ => String::new(),
        };
        let sz_attr = match ty {
            "hdr" | "dt" | "ftr" | "sldNum" => " sz=\"quarter\"",
            "body" => " sz=\"quarter\"",
            _ => "",
        };
        format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{name} {}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"{ty}\"{sz_attr} idx=\"{idx}\"/></p:nvPr></p:nvSpPr><p:spPr>{xf}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert=\"horz\" lIns=\"91440\" tIns=\"45720\" rIns=\"91440\" bIns=\"45720\" rtlCol=\"0\" anchor=\"{anchor}\"/><a:lstStyle><a:lvl1pPr algn=\"{algn}\"><a:defRPr{sz}/></a:lvl1pPr></a:lstStyle><a:p>{text}<a:endParaRPr lang=\"en-US\"/></a:p></p:txBody></p:sp>",
            id - 1
        )
    }

    /// Notes master (`kind` "notes") / handout master ("handout") from the document, or None for the defaults.
    pub(super) fn page_master_xml(&mut self, kind: &str, p: &mut Part) -> Option<String> {
        let pm = self.doc.get(if kind == "notes" { "notesMaster" } else { "handoutMaster" }).filter(|v| v.is_object())?.clone();
        let els = arr(&pm, "elements").clone();
        let mut pre = String::new();
        let mut id = 2u32;
        let mut idx = 1u32;
        for e in els.iter() {
            let Some(ty) = s(e, "phType").filter(|t| matches!(*t, "hdr" | "dt" | "sldImg" | "body" | "ftr" | "sldNum")) else { continue };
            if kind == "handout" && matches!(ty, "sldImg" | "body") {
                continue;
            }
            pre.push_str(&self.page_ph(e, id, ty, idx));
            id += 1;
            idx += 1;
        }
        let decor: Vec<Value> = els.into_iter().filter(|e| e.get("placeholder").is_none()).collect();
        p.next_id = id;
        p.assign(&decor);
        let tree = self.sp_tree(p, &pre, &decor);
        let bg = match obj(&pm, "background") {
            Some(f) if sd(f, "type", "none") != "none" => {
                let x = self.bg(p, f);
                x
            }
            _ => "<p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg>".to_string(),
        };
        let clr_map = "<p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>";
        let hf = self.doc.pointer("/headerFooter/notes").filter(|v| v.is_object()).map(|n| {
            let flag = |k: &str| if b(n, k) { "1" } else { "0" };
            format!("<p:hf sldNum=\"{}\" hdr=\"{}\" ftr=\"{}\" dt=\"{}\"/>", flag("number"), flag("header"), flag("footer"), flag("date"))
        });
        Some(if kind == "notes" {
            let ts = pm.get("textStyle").cloned().unwrap_or(Value::Null);
            let mut lv = ts.clone();
            if !lv.is_object() {
                lv = serde_json::json!({});
            }
            let notes_style = self.lvl_ppr(1, &lv);
            format!("{XML_HEAD}<p:notesMaster xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:cSld>{bg}{tree}</p:cSld>{clr_map}{}<p:notesStyle>{notes_style}</p:notesStyle></p:notesMaster>", hf.unwrap_or_default())
        } else {
            format!("{XML_HEAD}<p:handoutMaster xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:cSld>{bg}{tree}</p:cSld>{clr_map}{}</p:handoutMaster>", hf.unwrap_or_default())
        })
    }
}

/// English names of the built-in layouts (a layout without its own name).
fn builtin_name(id: &str) -> &'static str {
    match id {
        "title" => "Title Slide",
        "title-content" => "Title and Content",
        "two-content" => "Two Content",
        "comparison" => "Comparison",
        "section" => "Section Header",
        "title-only" => "Title Only",
        "blank" => "Blank",
        "picture-caption" => "Picture with Caption",
        "quote" => "Quote",
        "big-number" => "Big Number",
        "agenda" => "Agenda",
        "photo-3" => "Three Photos",
        _ => "Custom Layout",
    }
}
