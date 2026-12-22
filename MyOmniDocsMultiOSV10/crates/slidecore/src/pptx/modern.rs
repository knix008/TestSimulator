//! Parts of the newer presentation files: threaded comments with their authors (`ppt/comments/modernComment_*.xml`,
//! `ppt/authors.xml`) and the zooms (slide, section and summary zoom frames).

use crate::model::*;
use crate::util::esc;
use std::fmt::Write;

pub const NS_P188: &str = "http://schemas.microsoft.com/office/powerpoint/2018/8/main";
pub const NS_PC: &str = "http://schemas.microsoft.com/office/powerpoint/2013/main/command";
pub const REL_COMMENTS: &str = "http://schemas.microsoft.com/office/2018/10/relationships/comments";
pub const REL_AUTHORS: &str = "http://schemas.microsoft.com/office/2018/10/relationships/authors";
pub const CT_COMMENTS: &str = "application/vnd.ms-powerpoint.comments+xml";
pub const CT_AUTHORS: &str = "application/vnd.ms-powerpoint.authors+xml";
/// The slide's extension that names its comment part.
pub const EXT_COMMENT_REL: &str = "{6950BFC3-D8DA-4A85-94F7-54DA5524770B}";
pub const NS_SLIDE_ZOOM: &str = "http://schemas.microsoft.com/office/powerpoint/2016/slidezoom";
pub const NS_SECTION_ZOOM: &str = "http://schemas.microsoft.com/office/powerpoint/2016/sectionzoom";
pub const NS_SUMMARY_ZOOM: &str = "http://schemas.microsoft.com/office/powerpoint/2016/summaryzoom";
pub const NS_P166: &str = "http://schemas.microsoft.com/office/powerpoint/2016/6/main";

/// A GUID that is always the same for the same text (FNV-1a over the text, twice).
pub fn guid(seed: &str) -> String {
    let hash = |salt: u64| {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325 ^ salt;
        for b in seed.bytes() {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x0100_0000_01b3);
        }
        h
    };
    let (a, b) = (hash(1), hash(0x9e37_79b9_7f4a_7c15));
    format!("{{{:08X}-{:04X}-4{:03X}-8{:03X}-{:012X}}}", a >> 32, (a >> 16) & 0xffff, a & 0xfff, (b >> 48) & 0xfff, b & 0xffff_ffff_ffff)
}

/// The author list: (name, initials) in order; their ids are GUIDs made from the name.
pub fn author_id(name: &str) -> String {
    guid(&format!("author|{name}"))
}

fn body(text: &str) -> String {
    let mut s = String::from("<p188:txBody><a:bodyPr/><a:lstStyle/>");
    for line in text.split('\n') {
        if line.is_empty() {
            s.push_str("<a:p><a:endParaRPr lang=\"en-US\"/></a:p>");
        } else {
            let _ = write!(s, r#"<a:p><a:r><a:rPr lang="en-US"/><a:t>{}</a:t></a:r></a:p>"#, esc(line));
        }
    }
    s.push_str("</p188:txBody>");
    s
}

fn date(d: &str) -> String {
    if d.len() >= 19 {
        format!("{}.000", &d[..19])
    } else {
        "2000-01-01T00:00:00.000".into()
    }
}

/// One slide's threaded comments. `sld_id`: the slide's number in the presentation's slide list. Positions in EMU.
pub fn comments_xml(list: &[Comment], slide_key: &str, sld_id: u32, authors: &mut Vec<(String, String)>) -> String {
    let mut who = |c: &Comment| {
        let initials = if c.initials.is_empty() { c.author.chars().filter(|c| !c.is_whitespace()).take(2).collect() } else { c.initials.clone() };
        if !authors.iter().any(|a| a.0 == c.author) {
            authors.push((c.author.clone(), initials));
        }
        author_id(&c.author)
    };
    let mut s = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p188:cmLst xmlns:a="{}" xmlns:r="{}" xmlns:p188="{NS_P188}">"#, super::NS_A, super::NS_R);
    for (i, c) in list.iter().enumerate() {
        let id = guid(&format!("{slide_key}|{}|{i}", c.id));
        let _ = write!(s, r#"<p188:cm id="{id}" authorId="{}"{} created="{}">"#, who(c), if c.resolved { r#" status="resolved""# } else { "" }, date(&c.date));
        let _ = write!(s, r#"<pc:sldMkLst xmlns:pc="{NS_PC}"><pc:docMk/><pc:sldMk cId="0" sldId="{sld_id}"/></pc:sldMkLst>"#);
        let _ = write!(s, r#"<p188:pos x="{}" y="{}"/>"#, crate::util::pt_to_emu(c.x), crate::util::pt_to_emu(c.y));
        if !c.replies.is_empty() {
            s.push_str("<p188:replyLst>");
            for (k, r) in c.replies.iter().enumerate() {
                let _ = write!(s, r#"<p188:reply id="{}" authorId="{}" created="{}">{}</p188:reply>"#, guid(&format!("{id}|{k}")), who(r), date(&r.date), body(&r.text));
            }
            s.push_str("</p188:replyLst>");
        }
        s.push_str(&body(&c.text));
        s.push_str("</p188:cm>");
    }
    s.push_str("</p188:cmLst>");
    s
}

pub fn authors_xml(authors: &[(String, String)]) -> String {
    let mut s = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p188:authorLst xmlns:a="{}" xmlns:r="{}" xmlns:p188="{NS_P188}">"#, super::NS_A, super::NS_R);
    for (name, initials) in authors {
        let _ = write!(s, r#"<p188:author id="{}" name="{}" initials="{}" userId="{}" providerId="None"/>"#, author_id(name), esc(name), esc(initials), esc(name));
    }
    s.push_str("</p188:authorLst>");
    s
}

/// One zoom object of a frame: which slide or section, the picture, where it sits in the frame (EMU) and whether the show comes back.
pub struct ZoomObj {
    /// `sldId="…"` or `sectionId="…"`.
    pub target: String,
    pub picture_rid: String,
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    pub back: bool,
    pub line: String,
    pub seed: String,
}

fn zoom_props(o: &ZoomObj, prefix: &str) -> String {
    format!(
        r#"<{prefix}:zmPr id="{}" returnToParent="{}" transitionDur="1000"><p166:blipFill xmlns:p166="{NS_P166}"><a:blip r:embed="{}"/><a:stretch><a:fillRect/></a:stretch></p166:blipFill><p166:spPr xmlns:p166="{NS_P166}"><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{}</p166:spPr></{prefix}:zmPr>"#,
        guid(&o.seed),
        u8::from(o.back),
        o.picture_rid,
        o.x,
        o.y,
        o.w,
        o.h,
        o.line
    )
}

/// The graphic of a zoom frame: "slide", "section" or "summary" (several section objects).
pub fn zoom_graphic(kind: &str, objs: &[ZoomObj]) -> String {
    let (uri, prefix, list, obj) = match kind {
        "section" => (NS_SECTION_ZOOM, "psez", "sectionZm", "sectionZmObj"),
        "summary" => (NS_SUMMARY_ZOOM, "psuz", "summaryZm", "summaryZmObj"),
        _ => (NS_SLIDE_ZOOM, "pslz", "sldZm", "sldZmObj"),
    };
    let mut s = format!(r#"<a:graphic><a:graphicData uri="{uri}"><{prefix}:{list} xmlns:{prefix}="{uri}">"#);
    for o in objs {
        let _ = write!(s, r#"<{prefix}:{obj} {}>{}</{prefix}:{obj}>"#, o.target, zoom_props(o, prefix));
    }
    let _ = write!(s, "</{prefix}:{list}></a:graphicData></a:graphic>");
    s
}

/// The `Requires` name and namespace declaration of a zoom kind's branch.
pub fn zoom_requires(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "section" => ("psez", NS_SECTION_ZOOM),
        "summary" => ("psuz", NS_SUMMARY_ZOOM),
        _ => ("pslz", NS_SLIDE_ZOOM),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guids_are_stable_and_well_formed() {
        let a = guid("x");
        assert_eq!(a, guid("x"));
        assert_ne!(a, guid("y"));
        assert_eq!(a.len(), 38);
        assert_eq!(&a[15..16], "4");
    }

    #[test]
    fn comment_part_has_replies_and_state() {
        let mut authors = Vec::new();
        let c = Comment { id: "c1".into(), author: "Kim".into(), text: "Hi\nthere".into(), date: "2026-12-18T10:00:00".into(), resolved: true, replies: vec![Comment { author: "Lee".into(), text: "Yes".into(), ..Default::default() }], ..Default::default() };
        let x = comments_xml(&[c], "s1", 256, &mut authors);
        assert!(x.contains(r#"status="resolved""#) && x.contains("<p188:reply ") && x.contains(r#"sldId="256""#));
        assert_eq!(authors.len(), 2);
        assert!(authors_xml(&authors).contains(r#"name="Lee""#));
        assert!(crate::util::parse_xml(&x).is_ok());
    }
}
