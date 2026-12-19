//! A pptx written by hand (not by our writer): master → layout → slide inheritance, theme
//! colours with transforms, style references, groups, backgrounds, notes, sections.
use slidecore::model::*;
use std::io::Write;

const P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PR: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const RT: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

fn rels(list: &[(&str, &str, &str)]) -> String {
    let mut s = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{PR}">"#);
    for (id, kind, target) in list {
        s += &format!(r#"<Relationship Id="{id}" Type="{RT}/{kind}" Target="{target}"/>"#);
    }
    s + "</Relationships>"
}

fn xfrm(x: i64, y: i64, w: i64, h: i64) -> String {
    format!(r#"<a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm>"#, x * 12700, y * 12700, w * 12700, h * 12700)
}

fn build() -> Vec<u8> {
    let ct = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>"#;
    let presentation = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>
        <p:extLst><p:ext uri="{{TEST}}"><t:sectionLst xmlns:t="urn:test:sections"><t:section name="Opening" id="{{A}}"><t:sldIdLst><t:sldId id="256"/></t:sldIdLst></t:section><t:section name="Appendix" id="{{B}}"><t:sldIdLst><t:sldId id="257"/></t:sldIdLst></t:section></t:sectionLst></p:ext></p:extLst></p:presentation>"#
    );
    let theme = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="{A}" name="Fixture"><a:themeElements><a:clrScheme name="Fixture">
        <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2>
        <a:accent1><a:srgbClr val="FF0000"/></a:accent1><a:accent2><a:srgbClr val="00AA00"/></a:accent2><a:accent3><a:srgbClr val="0000FF"/></a:accent3><a:accent4><a:srgbClr val="FFAA00"/></a:accent4><a:accent5><a:srgbClr val="00AAAA"/></a:accent5><a:accent6><a:srgbClr val="AA00AA"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
        <a:fontScheme name="Fixture"><a:majorFont><a:latin typeface="Georgia"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hang" typeface="맑은 고딕"/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
        <a:fmtScheme name="Fixture"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="50000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
        <a:lnStyleLst><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
        <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
        <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="50000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#
    );
    let master = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg2"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>{}</p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Master title</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>{}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Master body</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="4" name="Band"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></p:spPr></p:sp>
        </p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
        <p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4000" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr></a:lvl1pPr></p:titleStyle>
        <p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr><a:lvl2pPr marL="685800" indent="-228600"><a:buChar char="–"/><a:defRPr sz="2000"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl2pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>"#,
        xfrm(36, 20, 648, 80),
        xfrm(36, 120, 648, 360),
        xfrm(0, 520, 720, 20)
    );
    let layout = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}" type="obj"><p:cSld name="Title and Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Layout title</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr>{}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Layout body</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#,
        xfrm(50, 130, 620, 340)
    );
    let slide1 = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Inherited</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="3" name="Content 2"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit fontScale="90000"/></a:bodyPr><a:lstStyle/><a:p><a:r><a:t>First</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:rPr i="1"/><a:t>Second</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="4" name="Styled"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 25000"/></a:avLst></a:prstGeom></p:spPr><p:style><a:lnRef idx="2"><a:schemeClr val="accent3"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:t>Styled</a:t></a:r></a:p></p:txBody></p:sp>
        <p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/><a:chOff x="0" y="0"/><a:chExt cx="{}" cy="{}"/></a:xfrm></p:grpSpPr>
        <p:sp><p:nvSpPr><p:cNvPr id="6" name="Child"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="123456"><a:alpha val="50000"/></a:srgbClr></a:solidFill></p:spPr></p:sp></p:grpSp>
        <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="7" name="Connector"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm flipH="1">{}</a:xfrm><a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom><a:ln w="25400"><a:solidFill><a:schemeClr val="accent4"/></a:solidFill><a:prstDash val="sysDash"/><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
        </p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr><p:transition spd="med"><p:push dir="u"/></p:transition></p:sld>"#,
        xfrm(400, 300, 200, 100),
        50 * 12700,
        400 * 12700,
        200 * 12700,
        100 * 12700,
        100 * 12700,
        50 * 12700,
        xfrm(10, 10, 20, 20),
        // The connector's offset and size alone (inside the flipped xfrm).
        r#"<a:off x="1270000" y="1270000"/><a:ext cx="635000" cy="0"/>"#
    );
    let slide2 = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}" show="0"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FAFAFA"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR" altLang="en-US"/><a:t>숨긴 슬라이드</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="3" name="Unknown"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12700" cy="12700"/></a:xfrm><a:prstGeom prst="noSuchShape"/></p:spPr><p:extLst><p:ext uri="{{X}}"><x:thing xmlns:x="urn:x"/></p:ext></p:extLst></p:sp>
        </p:spTree></p:cSld></p:sld>"#
    );
    let notes = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Image"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>
        <p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Remember the demo</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:notes>"#
    );

    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    let mut put = |name: &str, body: &str| {
        z.start_file(name, opts).unwrap();
        z.write_all(body.as_bytes()).unwrap();
    };
    put("[Content_Types].xml", ct);
    put("_rels/.rels", &rels(&[("rId1", "officeDocument", "ppt/presentation.xml")]));
    put("ppt/presentation.xml", &presentation);
    put("ppt/_rels/presentation.xml.rels", &rels(&[("rId1", "slideMaster", "slideMasters/slideMaster1.xml"), ("rId2", "slide", "slides/slide1.xml"), ("rId3", "slide", "slides/slide2.xml"), ("rId9", "theme", "theme/theme1.xml")]));
    put("ppt/theme/theme1.xml", &theme);
    put("ppt/slideMasters/slideMaster1.xml", &master);
    put("ppt/slideMasters/_rels/slideMaster1.xml.rels", &rels(&[("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), ("rId2", "theme", "../theme/theme1.xml")]));
    put("ppt/slideLayouts/slideLayout1.xml", &layout);
    put("ppt/slideLayouts/_rels/slideLayout1.xml.rels", &rels(&[("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")]));
    put("ppt/slides/slide1.xml", &slide1);
    put("ppt/slides/_rels/slide1.xml.rels", &rels(&[("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), ("rId2", "notesSlide", "../notesSlides/notesSlide1.xml")]));
    put("ppt/slides/slide2.xml", &slide2);
    put("ppt/slides/_rels/slide2.xml.rels", &rels(&[("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml")]));
    put("ppt/notesSlides/notesSlide1.xml", &notes);
    put("ppt/notesSlides/_rels/notesSlide1.xml.rels", &rels(&[("rId1", "slide", "../slides/slide1.xml")]));
    z.finish().unwrap().into_inner()
}

fn own(s: &Slide) -> Vec<&El> {
    s.elements.iter().filter(|e| !e.master).collect()
}

#[test]
fn hand_written_pptx_inherits_from_layout_and_master() {
    let p = slidecore::import("fixture.pptx", &build()).unwrap();
    assert_eq!((p.width, p.height), (720.0, 540.0));
    assert_eq!(p.slides.len(), 2);
    // Theme.
    assert_eq!(p.theme.colors.dk2, "#1f2937");
    assert_eq!(p.theme.colors.accent1, "#ff0000");
    assert_eq!(p.theme.fonts.major_latin, "Georgia");
    assert_eq!(p.theme.fonts.minor_latin, "Verdana");
    assert_eq!(p.theme.fonts.major, "Malgun Gothic");

    let s = &p.slides[0];
    assert_eq!(s.layout, "titleContent");
    assert!(!s.hidden);
    assert_eq!(s.notes, "Remember the demo");
    let t = s.transition.as_ref().unwrap();
    // OOXML names the direction of travel; the model names the side the new slide enters from.
    assert_eq!((t.kind.as_str(), t.dir.as_str()), ("push", "d"));
    // The master's background (bgRef with bg2 → lt2) becomes the theme's; the slide follows it.
    assert_eq!(p.theme.background.main_color(), Some("#eeeeee"));
    assert!(s.background.is_none());

    // Title: master position, master title style.
    let title = own(s).into_iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!((title.x, title.y, title.w, title.h), (36.0, 20.0, 648.0, 80.0));
    let tp = &title.text.as_ref().unwrap().paragraphs[0];
    assert_eq!(tp.align, "center");
    let tr = &tp.runs[0];
    assert_eq!(tr.text, "Inherited");
    assert_eq!(tr.size, 40.0);
    assert!(tr.bold);
    assert_eq!(tr.color, "#1f2937");
    assert_eq!(tr.font, "Georgia");
    assert_eq!(title.text.as_ref().unwrap().v_align, "middle");

    // Body: layout position, master body levels, bullets.
    let body = own(s).into_iter().find(|e| e.placeholder.as_deref() == Some("body")).unwrap();
    assert_eq!((body.x, body.y, body.w, body.h), (50.0, 130.0, 620.0, 340.0));
    let bt = body.text.as_ref().unwrap();
    assert_eq!(bt.autofit, "shrink");
    assert_eq!(bt.font_scale, 0.9);
    let (p0, p1) = (&bt.paragraphs[0], &bt.paragraphs[1]);
    assert_eq!((p0.runs[0].size, p1.runs[0].size), (28.0, 20.0));
    assert_eq!(p0.bullet.as_ref().unwrap().char, "•");
    assert_eq!(p1.bullet.as_ref().unwrap().char, "–");
    assert_eq!(p1.level, 1);
    assert!(p1.runs[0].italic);
    assert_eq!(p0.runs[0].font, "Verdana");
    assert_eq!((p0.margin_left, p0.indent), (18.0, -18.0));

    // Style references: fill accent1 at 50 % luminance, line accent3 2 pt, text lt1.
    let styled = own(s).into_iter().find(|e| e.name == "Styled").unwrap();
    match styled.fill.as_ref().unwrap() {
        Fill::Solid { color, scheme, .. } => {
            assert_eq!(color, "#800000");
            assert_eq!(scheme.as_deref(), Some("accent1 lumMod 50000"));
        }
        f => panic!("{f:?}"),
    }
    let l = styled.line.as_ref().unwrap();
    assert_eq!((l.color.as_str(), l.width), ("#0000ff", 2.0));
    assert_eq!(styled.adj.as_ref().unwrap()["adj"], 25000.0);
    assert_eq!(styled.text.as_ref().unwrap().paragraphs[0].runs[0].color, "#ffffff");

    // Group: child scaled by 2 × 2 and offset.
    let group = own(s).into_iter().find(|e| e.kind == "group").unwrap();
    let child = &group.children[0];
    assert_eq!((child.x, child.y, child.w, child.h), (70.0, 420.0, 40.0, 40.0));
    assert_eq!(child.fill, Some(Fill::Solid { color: "#123456".into(), alpha: 0.5, scheme: None }));

    // Connector: flipped, dashed, arrow at the end.
    let cx = own(s).into_iter().find(|e| e.kind == "line").unwrap();
    assert!(cx.flip_h);
    assert_eq!((cx.x, cx.y, cx.w, cx.h), (100.0, 100.0, 50.0, 0.0));
    assert_eq!(cx.line.as_ref().unwrap().dash, "dash");
    assert_eq!(cx.arrow.as_ref().unwrap().head, "triangle");

    // The master's decoration: the presentation's master drawing, not copied onto the slides.
    let band = p.master.as_ref().unwrap().elements.iter().find(|e| e.placeholder.is_none()).unwrap();
    assert_eq!(band.fill.as_ref().and_then(|f| f.main_color()), Some("#00aa00"));
    assert!(p.master.as_ref().unwrap().elements.iter().all(|e| !e.master));
    assert!(!s.hide_master);

    // Slide 2: hidden, own background, unknown geometry still a shape.
    let s2 = &p.slides[1];
    assert!(s2.hidden);
    assert_eq!(s2.background.as_ref().and_then(|b| b.main_color()), Some("#fafafa"));
    assert_eq!(own(s2)[0].plain_text(), "숨긴 슬라이드");

    // Sections by slide id.
    assert_eq!(p.sections.iter().map(|s| (s.name.as_str(), s.start)).collect::<Vec<_>>(), vec![("Opening", 0), ("Appendix", 1)]);

    // Writing it back keeps what was read.
    let again = slidecore::import("again.pptx", &slidecore::export(&p, "pptx").unwrap()).unwrap();
    let title2 = own(&again.slides[0]).into_iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!(title2.text.as_ref().unwrap().paragraphs[0].runs[0].color, "#1f2937");
    assert!(again.slides[1].hidden);
}
