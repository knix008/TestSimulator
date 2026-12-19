//! Legacy binary presentations (.ppt): slides, text with basic formatting, basic shapes,
//! PNG/JPEG pictures and notes. Anything else is skipped.

use crate::model::*;
use crate::ppt_show;
use crate::util::{self, Result};
use std::collections::HashMap;
use std::io::Read;

const DOCUMENT: u16 = 0x03E8;
const DOCUMENT_ATOM: u16 = 0x03E9;
const SLIDE: u16 = 0x03EE;
const SLIDE_ATOM: u16 = 0x03EF;
const NOTES: u16 = 0x03F0;
const ENVIRONMENT: u16 = 0x03F2;
const SLIDE_PERSIST_ATOM: u16 = 0x03F3;
const SLIDE_SHOW_INFO: u16 = 0x03F9;
const MAIN_MASTER: u16 = 0x03F8;
const PP_DRAWING_GROUP: u16 = 0x040B;
const PP_DRAWING: u16 = 0x040C;
const COLOR_SCHEME: u16 = 0x07F0;
const FONT_COLLECTION: u16 = 0x07D5;
const PLACEHOLDER_ATOM: u16 = 0x0BC3;
const OUTLINE_TEXT_REF: u16 = 0x0F9E;
const TEXT_HEADER: u16 = 0x0F9F;
const TEXT_CHARS: u16 = 0x0FA0;
const STYLE_TEXT_PROP: u16 = 0x0FA1;
const TEXT_BYTES: u16 = 0x0FA8;
const FONT_ENTITY: u16 = 0x0FB7;
const SLIDE_LIST_WITH_TEXT: u16 = 0x0FF0;
const SHOW_DOC_INFO_ATOM: u16 = 0x0401;
const EX_OBJ_LIST: u16 = 0x0409;
const NAMED_SHOWS: u16 = 0x0410;
const NAMED_SHOW_SLIDES: u16 = 0x0412;
const CSTRING: u16 = 0x0FBA;
const EX_HYPERLINK_ATOM: u16 = 0x0FD3;
const EX_HYPERLINK: u16 = 0x0FD7;
const TEXT_INTERACTIVE_INFO: u16 = 0x0FDF;
const ANIMATION_INFO_ATOM: u16 = 0x0FF1;
const INTERACTIVE_INFO: u16 = 0x0FF2;
const INTERACTIVE_INFO_ATOM: u16 = 0x0FF3;
const ANIMATION_INFO: u16 = 0x1014;
const USER_EDIT: u16 = 0x0FF5;
const PERSIST_DIRECTORY: u16 = 0x1772;

const SP_GROUP: u16 = 0xF003;
const SP: u16 = 0xF004;
const FBSE: u16 = 0xF007;
const FSP: u16 = 0xF00A;
const OPT: u16 = 0xF00B;
const CLIENT_TEXTBOX: u16 = 0xF00D;
const CHILD_ANCHOR: u16 = 0xF00F;
const CLIENT_ANCHOR: u16 = 0xF010;
const CLIENT_DATA: u16 = 0xF011;
const GROUP_SHAPE: u16 = 0xF009;

#[derive(Clone, Copy)]
struct Rec<'a> {
    ver: u16,
    inst: u16,
    kind: u16,
    data: &'a [u8],
}

fn rec_at(data: &[u8], i: usize) -> Option<Rec<'_>> {
    if i.checked_add(8).is_none_or(|end| end > data.len()) {
        return None;
    }
    let head = u16le(data, i);
    let kind = u16le(data, i + 2);
    let len = u32le(data, i + 4) as usize;
    let end = (i + 8).saturating_add(len).min(data.len());
    Some(Rec { ver: head & 0x0F, inst: head >> 4, kind, data: &data[i + 8..end] })
}

fn records(data: &[u8]) -> Vec<Rec<'_>> {
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(r) = rec_at(data, i) {
        i = i + 8 + r.data.len();
        out.push(r);
    }
    out
}

fn kids<'a>(r: &Rec<'a>) -> Vec<Rec<'a>> {
    if r.ver == 0x0F {
        records(r.data)
    } else {
        Vec::new()
    }
}

fn find<'a>(list: &[Rec<'a>], kind: u16) -> Option<Rec<'a>> {
    list.iter().find(|r| r.kind == kind).copied()
}

fn u16le(d: &[u8], i: usize) -> u16 {
    d.get(i..i.saturating_add(2)).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}
fn u32le(d: &[u8], i: usize) -> u32 {
    d.get(i..i.saturating_add(4)).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}
fn i32le(d: &[u8], i: usize) -> i32 {
    u32le(d, i) as i32
}
fn i16le(d: &[u8], i: usize) -> i16 {
    u16le(d, i) as i16
}

fn stream(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut s = cfb.open_stream(name).ok()?;
    let mut data = Vec::new();
    s.read_to_end(&mut data).ok()?;
    Some(data)
}

/// Master units (1/576 inch) to points.
fn mu(v: f64) -> f64 {
    util::round2(v / 8.0)
}

struct Ctx {
    pictures: Vec<u8>,
    /// Blip store: picture index (1-based) → data URL.
    blips: Vec<Option<String>>,
    fonts: Vec<String>,
    scheme: Vec<String>,
    /// Reading the slide master: placeholders are skipped.
    master: bool,
    /// Where links go, by their numbers.
    links: HashMap<u32, String>,
}

pub fn read(bytes: &[u8]) -> Result<Pres> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(|e| format!("not a legacy presentation: {e}"))?;
    // The record stream is the root stream named "… Document".
    let main = cfb.read_root_storage().filter(|e| e.is_stream() && e.name().ends_with(" Document")).map(|e| e.path().to_string_lossy().replace('\\', "/")).next();
    let doc = main.and_then(|name| stream(&mut cfb, &name)).ok_or("the presentation stream is missing")?;
    let pictures = stream(&mut cfb, "/Pictures").unwrap_or_default();
    let current = stream(&mut cfb, "/Current User").unwrap_or_default();

    // Persist directory: id → offset (older edits first, newer ones override).
    let mut persist: HashMap<u32, usize> = HashMap::new();
    let mut doc_ref = 0u32;
    let mut edits = Vec::new();
    let mut offset = if current.len() >= 20 { u32le(&current, 16) as usize } else { usize::MAX };
    let mut guard = 0;
    while let Some(r) = rec_at(&doc, offset).filter(|r| r.kind == USER_EDIT) {
        if doc_ref == 0 {
            doc_ref = u32le(r.data, 16);
        }
        edits.push(u32le(r.data, 12) as usize);
        let last = u32le(r.data, 8) as usize;
        guard += 1;
        if last == 0 || last == offset || guard > 1000 {
            break;
        }
        offset = last;
    }
    for dir in edits.iter().rev() {
        if let Some(r) = rec_at(&doc, *dir).filter(|r| r.kind == PERSIST_DIRECTORY) {
            let d = r.data;
            let mut i = 0;
            while i + 4 <= d.len() {
                let head = u32le(d, i);
                let (start, count) = (head & 0xFFFFF, (head >> 20) as usize);
                i += 4;
                for k in 0..count {
                    if i + 4 > d.len() {
                        break;
                    }
                    persist.insert(start + k as u32, u32le(d, i) as usize);
                    i += 4;
                }
            }
        }
    }

    let top = records(&doc);
    let document = persist.get(&doc_ref).and_then(|o| rec_at(&doc, *o)).filter(|r| r.kind == DOCUMENT).or_else(|| find(&top, DOCUMENT));
    let Some(document) = document else { return Err("no document record".into()) };
    let dkids = kids(&document);

    let mut pres = Pres::default();
    if let Some(a) = find(&dkids, DOCUMENT_ATOM) {
        let (w, h) = (i32le(a.data, 0) as f64, i32le(a.data, 4) as f64);
        if w > 0.0 && h > 0.0 {
            pres.width = mu(w);
            pres.height = mu(h);
        }
    }
    let mut ctx = Ctx { pictures, blips: Vec::new(), fonts: Vec::new(), scheme: Vec::new(), master: false, links: HashMap::new() };
    read_links(&mut ctx, &dkids);
    if let Some(env) = find(&dkids, ENVIRONMENT) {
        if let Some(fc) = find(&kids(&env), FONT_COLLECTION) {
            ctx.fonts = kids(&fc).iter().filter(|r| r.kind == FONT_ENTITY).map(|r| utf16z(&r.data[..r.data.len().min(64)])).collect();
        }
    }
    if let Some(g) = find(&dkids, PP_DRAWING_GROUP) {
        read_blip_store(&mut ctx, &g);
    }

    // The slide list: persist references plus the outline texts of each slide.
    let mut slide_refs: Vec<(u32, Vec<Outline>)> = Vec::new();
    let mut notes_refs: HashMap<u32, u32> = HashMap::new();
    for list in dkids.iter().filter(|r| r.kind == SLIDE_LIST_WITH_TEXT) {
        if list.inst == 0 {
            let mut kind = 4;
            for r in kids(list) {
                match r.kind {
                    SLIDE_PERSIST_ATOM => slide_refs.push((u32le(r.data, 0), Vec::new())),
                    TEXT_HEADER => kind = u32le(r.data, 0),
                    TEXT_CHARS | TEXT_BYTES => {
                        if let Some(s) = slide_refs.last_mut() {
                            s.1.push(Outline { kind, text: atom_text(&r), style: Vec::new() });
                        }
                    }
                    STYLE_TEXT_PROP => {
                        if let Some(o) = slide_refs.last_mut().and_then(|s| s.1.last_mut()) {
                            o.style = r.data.to_vec();
                        }
                    }
                    _ => {}
                }
            }
        } else if list.inst == 2 {
            for r in kids(list).iter().filter(|r| r.kind == SLIDE_PERSIST_ATOM) {
                // The notes' slide id sits at offset 12 of the atom.
                notes_refs.insert(u32le(r.data, 12), u32le(r.data, 0));
            }
        }
    }
    // Master colour scheme (default for slides that follow the master).
    let master = top.iter().find(|r| r.kind == MAIN_MASTER).copied();
    if let Some(master) = &master {
        ctx.scheme = scheme_of(master);
    }
    if let (Some(bg), Some(text)) = (ctx.scheme.first(), ctx.scheme.get(1)) {
        // Background and text: a dark background means a dark theme (text on dk1).
        let dark = util::luminance(bg) < util::luminance(text);
        let c = &mut pres.theme.colors;
        (c.lt1, c.dk1) = if dark { (text.clone(), bg.clone()) } else { (bg.clone(), text.clone()) };
        pres.theme.dark = dark;
    }
    if ctx.scheme.len() >= 8 {
        let c = &mut pres.theme.colors;
        c.dk2 = ctx.scheme[2].clone();
        c.accent1 = ctx.scheme[4].clone();
        c.accent2 = ctx.scheme[5].clone();
        c.hlink = ctx.scheme[6].clone();
        c.fol_hlink = ctx.scheme[7].clone();
    }
    // The master's background and its own shapes (placeholders aside).
    if let Some(master) = &master {
        ctx.master = true;
        let m = read_slide(&ctx, master, &[]);
        ctx.master = false;
        if let Some(bg) = m.background {
            pres.theme.background = bg;
        }
        if !m.elements.is_empty() {
            pres.master = Some(Master { elements: m.elements, ..Default::default() });
        }
    }
    pres.theme.id = "imported".into();
    pres.theme.name = "Imported".into();

    let mut notes_by_id: HashMap<u32, String> = HashMap::new();
    for (slide_id, pref) in &notes_refs {
        if let Some(n) = persist.get(pref).and_then(|o| rec_at(&doc, *o)).filter(|r| r.kind == NOTES) {
            let text = notes_text(&n);
            if !text.is_empty() {
                notes_by_id.insert(*slide_id, text);
            }
        }
    }

    if slide_refs.is_empty() {
        // No slide list: every slide container in stream order.
        for r in top.iter().filter(|r| r.kind == SLIDE) {
            pres.slides.push(read_slide(&ctx, r, &[]));
        }
    }
    for (pref, outline) in &slide_refs {
        let Some(r) = persist.get(pref).and_then(|o| rec_at(&doc, *o)).filter(|r| r.kind == SLIDE) else { continue };
        let mut slide = read_slide(&ctx, &r, outline);
        // The slide id lives in the persist atom; notes are keyed by it.
        let id = dkids
            .iter()
            .filter(|l| l.kind == SLIDE_LIST_WITH_TEXT && l.inst == 0)
            .flat_map(kids)
            .find(|a| a.kind == SLIDE_PERSIST_ATOM && u32le(a.data, 0) == *pref)
            .map(|a| u32le(a.data, 12));
        if let Some(n) = id.and_then(|id| notes_by_id.get(&id)) {
            slide.notes = n.clone();
        }
        if let Some(id) = id {
            slide.id = format!("p{id}");
        }
        pres.slides.push(slide);
    }
    pres.show = find(&dkids, SHOW_DOC_INFO_ATOM).and_then(|a| ppt_show::read_show_settings(a.data));
    for s in find(&dkids, NAMED_SHOWS).iter().flat_map(kids) {
        let parts = kids(&s);
        let ids = find(&parts, NAMED_SHOW_SLIDES).map(|r| r.data.chunks_exact(4).map(|c| format!("p{}", u32le(c, 0))).collect()).unwrap_or_default();
        pres.custom_shows.push(CustomShow { name: find(&parts, CSTRING).map(|r| utf16z(r.data)).unwrap_or_default(), slides: ids });
    }
    if pres.slides.is_empty() {
        return Err("no slides found".into());
    }
    Ok(pres)
}

/// The addresses and slides that links go to.
fn read_links(ctx: &mut Ctx, doc: &[Rec]) {
    for link in find(doc, EX_OBJ_LIST).iter().flat_map(kids).filter(|r| r.kind == EX_HYPERLINK) {
        let parts = kids(&link);
        let Some(id) = find(&parts, EX_HYPERLINK_ATOM).map(|a| u32le(a.data, 0)) else { continue };
        let part = |inst: u16| parts.iter().find(|r| r.kind == CSTRING && r.inst == inst).map(|r| utf16z(r.data)).filter(|s| !s.is_empty());
        let place = part(3);
        let to = match (part(1), &place) {
            (Some(a), Some(p)) => format!("{a}#{p}"),
            (Some(a), None) => a,
            // "slide id, number, title"
            (None, Some(p)) => format!("#slide=p{}", p.split(',').next().unwrap_or_default().trim()),
            _ => continue,
        };
        ctx.links.insert(id, to);
    }
}

/// What a click (or pointing, when `over`) does.
fn read_action(ctx: &Ctx, list: &[Rec], over: bool) -> Option<String> {
    let info = list.iter().find(|r| r.kind == INTERACTIVE_INFO && (r.inst == 1) == over)?;
    ppt_show::read_action(find(&kids(info), INTERACTIVE_INFO_ATOM)?.data, &ctx.links)
}

/// A slide's outline text (title, body) as the slide list carries it.
struct Outline {
    kind: u32,
    text: String,
    style: Vec<u8>,
}

fn utf16z(d: &[u8]) -> String {
    let units: Vec<u16> = d.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|u| *u != 0).collect();
    String::from_utf16_lossy(&units)
}

fn atom_text(r: &Rec) -> String {
    match r.kind {
        TEXT_CHARS => {
            let units: Vec<u16> = r.data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            String::from_utf16_lossy(&units)
        }
        // Latin-1 bytes (the low byte of each UTF-16 unit).
        _ => r.data.iter().map(|b| char::from(*b)).collect(),
    }
}

/// The eight colours of a slide's or master's scheme (background, text, shadow, title, fill, accents).
fn scheme_of(container: &Rec) -> Vec<String> {
    let list = kids(container);
    let atom = list.iter().find(|r| r.kind == COLOR_SCHEME && r.inst == 1).or_else(|| list.iter().find(|r| r.kind == COLOR_SCHEME));
    atom.map(|r| r.data.chunks_exact(4).take(8).map(|c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])).collect()).unwrap_or_default()
}

/// The blip store: FBSE entries in order define the picture indices.
fn read_blip_store(ctx: &mut Ctx, group: &Rec) {
    fn walk(ctx: &mut Ctx, r: &Rec) {
        for k in kids(r) {
            if k.kind == FBSE {
                let blip = if k.data.len() > 44 {
                    // An embedded blip follows the 36-byte header and the name.
                    let name_len = k.data.get(33).copied().unwrap_or(0) as usize;
                    rec_at(k.data, 36 + name_len).and_then(|b| blip_url(&b))
                } else {
                    None
                };
                let blip = blip.or_else(|| {
                    let off = u32le(k.data, 28) as usize;
                    rec_at(&ctx.pictures, off).and_then(|b| blip_url(&b))
                });
                ctx.blips.push(blip);
            } else if k.ver == 0x0F {
                walk(ctx, &k);
            }
        }
    }
    walk(ctx, group);
}

fn blip_url(b: &Rec) -> Option<String> {
    let (name, two) = match b.kind {
        0xF01D | 0xF02A => ("picture.jpg", matches!(b.inst, 0x46B | 0x6E3 | 0x6E5)),
        0xF01E => ("picture.png", b.inst == 0x6E1),
        _ => return None,
    };
    let skip = if two { 33 } else { 17 };
    let data = b.data.get(skip..)?;
    Some(util::data_url(data, name))
}

#[derive(Default, Clone)]
struct Props {
    map: HashMap<u16, u32>,
}

impl Props {
    fn get(&self, id: u16) -> Option<u32> {
        self.map.get(&id).copied()
    }
    /// A boolean from a packed property: `bit` is the value, `bit + 16` says it is set.
    fn flag(&self, id: u16, bit: u32) -> Option<bool> {
        let v = self.get(id)?;
        if v & (1 << (bit + 16)) != 0 {
            Some(v & (1 << bit) != 0)
        } else {
            None
        }
    }
}

fn read_opt(r: &Rec) -> Props {
    let mut p = Props::default();
    for k in 0..r.inst as usize {
        let i = k * 6;
        if i + 6 > r.data.len() {
            break;
        }
        let id = u16le(r.data, i) & 0x3FFF;
        p.map.insert(id, u32le(r.data, i + 2));
    }
    p
}

/// A picture (or tiled texture) fill from the picture store.
fn picture_fill(ctx: &Ctx, p: &Props) -> Option<Fill> {
    let kind = p.get(0x0180)?;
    if matches!(kind, 4..=7) {
        let stop = |c: u16, a: u16, pos: f64| Some(Stop { pos, color: color(ctx, p.get(c)?), alpha: util::round2(p.get(a).map_or(1.0, |a| f64::from(a) / 65536.0)), ..Default::default() });
        let (mut a, mut b) = (stop(0x0181, 0x0182, 0.0)?, stop(0x0183, 0x0184, 1.0).or_else(|| stop(0x0181, 0x0182, 1.0))?);
        let focus = p.get(0x018C).unwrap_or(0) as i32;
        let angle = (90.0 - f64::from(p.get(0x018B).unwrap_or(0) as i32) / 65536.0).rem_euclid(360.0);
        let radial = matches!(kind, 5 | 6);
        // The focus is where the first colour lies: at the far end, at the near end or between.
        if focus == 0 && !radial {
            std::mem::swap(&mut a.color, &mut b.color);
            std::mem::swap(&mut a.alpha, &mut b.alpha);
        }
        let stops = if (1..100).contains(&focus) && !radial {
            let end = Stop { pos: 1.0, ..a.clone() };
            vec![a, Stop { pos: f64::from(focus) / 100.0, ..b }, end]
        } else {
            vec![a, b]
        };
        return Some(Fill::Gradient { stops, angle: util::round2(angle), radial });
    }
    if !matches!(kind, 2 | 3) {
        return None;
    }
    let url = ctx.blips.get(p.get(0x0186)?.checked_sub(1)? as usize)?.clone()?;
    Some(Fill::Image { src: url, fit: Some(if kind == 2 { "tile" } else { "stretch" }.into()) })
}

fn color(ctx: &Ctx, v: u32) -> String {
    let (r, g, b, flags) = (v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, v >> 24);
    if flags & 0x08 != 0 {
        if let Some(c) = ctx.scheme.get(r as usize) {
            return c.clone();
        }
        return "#808080".into();
    }
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// Shape types of the drawing records and our preset names (the writer uses the same table).
pub const SHAPE_TYPES: &[(u16, &str)] = &[
    (1, "rect"),
    (2, "roundRect"),
    (3, "ellipse"),
    (4, "diamond"),
    (5, "triangle"),
    (6, "rtTriangle"),
    (7, "parallelogram"),
    (8, "trapezoid"),
    (9, "hexagon"),
    (10, "octagon"),
    (11, "plus"),
    (12, "star5"),
    (13, "rightArrow"),
    (15, "homePlate"),
    (16, "cube"),
    (19, "arc"),
    (21, "plaque"),
    (22, "can"),
    (23, "donut"),
    (53, "ribbon"),
    (54, "ribbon2"),
    (55, "chevron"),
    (56, "pentagon"),
    (57, "noSmoking"),
    (58, "star8"),
    (59, "star16"),
    (60, "star32"),
    (61, "wedgeRectCallout"),
    (62, "wedgeRoundRectCallout"),
    (63, "wedgeEllipseCallout"),
    (64, "wave"),
    (65, "foldedCorner"),
    (66, "leftArrow"),
    (67, "downArrow"),
    (68, "upArrow"),
    (69, "leftRightArrow"),
    (70, "upDownArrow"),
    (71, "irregularSeal1"),
    (72, "irregularSeal2"),
    (73, "lightningBolt"),
    (74, "heart"),
    (76, "quadArrow"),
    (84, "bevel"),
    (85, "leftBracket"),
    (86, "rightBracket"),
    (87, "leftBrace"),
    (88, "rightBrace"),
    (89, "leftUpArrow"),
    (90, "bentUpArrow"),
    (91, "bentArrow"),
    (92, "star24"),
    (93, "stripedRightArrow"),
    (94, "notchedRightArrow"),
    (95, "blockArc"),
    (96, "smileyFace"),
    (97, "verticalScroll"),
    (98, "horizontalScroll"),
    (99, "circularArrow"),
    (101, "uturnArrow"),
    (102, "curvedRightArrow"),
    (103, "curvedLeftArrow"),
    (104, "curvedUpArrow"),
    (105, "curvedDownArrow"),
    (106, "cloudCallout"),
    (107, "ellipseRibbon"),
    (108, "ellipseRibbon2"),
    (109, "flowChartProcess"),
    (110, "flowChartDecision"),
    (111, "flowChartInputOutput"),
    (112, "flowChartPredefinedProcess"),
    (113, "flowChartInternalStorage"),
    (114, "flowChartDocument"),
    (115, "flowChartMultidocument"),
    (116, "flowChartTerminator"),
    (117, "flowChartPreparation"),
    (118, "flowChartManualInput"),
    (119, "flowChartManualOperation"),
    (120, "flowChartConnector"),
    (121, "flowChartPunchedCard"),
    (122, "flowChartPunchedTape"),
    (123, "flowChartSummingJunction"),
    (124, "flowChartOr"),
    (125, "flowChartCollate"),
    (126, "flowChartSort"),
    (127, "flowChartExtract"),
    (128, "flowChartMerge"),
    (129, "flowChartOfflineStorage"),
    (130, "flowChartOnlineStorage"),
    (131, "flowChartMagneticTape"),
    (132, "flowChartMagneticDisk"),
    (133, "flowChartMagneticDrum"),
    (134, "flowChartDisplay"),
    (135, "flowChartDelay"),
    (176, "flowChartAlternateProcess"),
    (177, "flowChartOffpageConnector"),
    (183, "sun"),
    (184, "moon"),
    (185, "bracketPair"),
    (186, "bracePair"),
    (187, "star4"),
    (188, "doubleWave"),
];

fn shape_name(spt: u16) -> Option<&'static str> {
    if matches!(spt, 202 | 75) {
        return Some("rect"); // text box, picture frame
    }
    SHAPE_TYPES.iter().find(|s| s.0 == spt).map(|s| s.1)
}

/// The shape type of a preset name (`None` when the drawing records have no such shape).
pub(crate) fn shape_type(name: &str) -> Option<u16> {
    SHAPE_TYPES.iter().find(|s| s.1 == name).map(|s| s.0)
}

#[derive(Default)]
struct Text {
    kind: u32,
    text: String,
    paras: Vec<(u32, u16, Vec<u8>)>,
    chars: Vec<(u32, Vec<u8>)>,
}

fn read_slide(ctx: &Ctx, slide: &Rec, outline: &[Outline]) -> Slide {
    let mut out = Slide { layout: "blank".into(), ..Default::default() };
    let sk = kids(slide);
    let scheme = scheme_of(slide);
    let local;
    let ctx = if scheme.is_empty() {
        ctx
    } else {
        local = Ctx { pictures: Vec::new(), blips: ctx.blips.clone(), fonts: ctx.fonts.clone(), scheme, master: ctx.master, links: ctx.links.clone() };
        &local
    };
    let mut follow_background = false;
    if let Some(atom) = find(&sk, SLIDE_ATOM) {
        // Slide flags: the master's objects and background.
        if atom.data.len() >= 22 {
            let flags = u16le(atom.data, 20);
            out.hide_master = flags & 0x1 == 0;
            follow_background = flags & 0x4 != 0;
        }
        // Layout geometry → our layouts.
        out.layout = match u32le(atom.data, 0) {
            0 => "title",
            1 => "titleContent",
            7 => "titleOnly",
            8 | 9 => "twoContent",
            16 => "blank",
            _ => "titleContent",
        }
        .into();
    }
    if let Some(d) = find(&sk, PP_DRAWING) {
        for dg in kids(&d) {
            for g in kids(&dg).iter().filter(|r| r.kind == SP_GROUP) {
                read_group(ctx, g, outline, None, &mut out.elements);
            }
            // The background shape (unless the slide follows the master's).
            if let Some(bg) = kids(&dg).iter().find(|r| r.kind == SP).filter(|_| !follow_background) {
                if let Some(o) = find(&kids(bg), OPT) {
                    let p = read_opt(&o);
                    if p.flag(0x01BF, 4) != Some(false) {
                        if let Some(f) = picture_fill(ctx, &p) {
                            out.background = Some(f);
                        } else if let Some(c) = p.get(0x0181) {
                            out.background = Some(Fill::solid(&color(ctx, c)));
                        }
                    }
                }
            }
        }
    }
    if let Some(info) = find(&sk, SLIDE_SHOW_INFO) {
        ppt_show::read_slide_info(info.data, &mut out);
    }
    let has = |k: &str| out.elements.iter().any(|e| e.placeholder.as_deref() == Some(k));
    if out.layout == "blank" && has("title") {
        out.layout = if has("body") { "titleContent" } else { "titleOnly" }.into();
    }
    out
}

/// Reads the shapes of a group; `map` scales child coordinates into the parent.
fn read_group(ctx: &Ctx, group: &Rec, outline: &[Outline], map: Option<[f64; 8]>, out: &mut Vec<El>) {
    let list = kids(group);
    let mut child_map = map;
    for (n, r) in list.iter().enumerate() {
        match r.kind {
            SP if n == 0 => {
                // The group's own shape: its coordinate system.
                let sk = kids(r);
                let own = find(&sk, GROUP_SHAPE).map(|g| [i32le(g.data, 0) as f64, i32le(g.data, 4) as f64, i32le(g.data, 8) as f64, i32le(g.data, 12) as f64]);
                let rot = find(&sk, OPT).and_then(|o| read_opt(&o).get(0x0004)).map_or(0.0, |r| (r as i32) as f64 / 65536.0);
                let anchor = anchor_of(&sk, map).map(|a| unturn(a.0, a.1, a.2, a.3, rot));
                if let (Some(o), Some(a)) = (own, anchor) {
                    child_map = Some([o[0], o[1], o[2] - o[0], o[3] - o[1], a.0, a.1, a.2, a.3]);
                }
            }
            SP => {
                if let Some(e) = read_shape(ctx, r, outline, child_map) {
                    out.push(e);
                }
            }
            SP_GROUP => {
                let mut children = Vec::new();
                let own = kids(r).first().map(kids).unwrap_or_default();
                let data = find(&own, CLIENT_DATA).map(|c| kids(&c)).unwrap_or_default();
                read_group(ctx, r, outline, child_map, &mut children);
                if !children.is_empty() {
                    let mut g = El::new("group", 0.0, 0.0, 0.0, 0.0);
                    let (x0, y0) = children.iter().fold((f64::MAX, f64::MAX), |a, c| (a.0.min(c.x), a.1.min(c.y)));
                    let (x1, y1) = children.iter().fold((f64::MIN, f64::MIN), |a, c| (a.0.max(c.x + c.w), a.1.max(c.y + c.h)));
                    (g.x, g.y, g.w, g.h) = (x0, y0, x1 - x0, y1 - y0);
                    g.children = children;
                    read_client(ctx, &data, &mut g);
                    out.push(g);
                }
            }
            _ => {}
        }
    }
}

/// Between 45° and 135° (and 225°–315°) the anchor holds the box turned by 90° about its centre:
/// the box before rotation.
fn unturn(x: f64, y: f64, w: f64, h: f64, rot: f64) -> (f64, f64, f64, f64) {
    let r = rot.rem_euclid(360.0);
    if (45.0..135.0).contains(&r) || (225.0..315.0).contains(&r) {
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        (util::round2(cx - h / 2.0), util::round2(cy - w / 2.0), h, w)
    } else {
        (x, y, w, h)
    }
}

/// The shape's box in points: client anchor (master units) or child anchor mapped by the group.
fn anchor_of(sk: &[Rec], map: Option<[f64; 8]>) -> Option<(f64, f64, f64, f64)> {
    if let (Some(c), Some(m)) = (find(sk, CHILD_ANCHOR), map) {
        let (l, t, r, b) = (i32le(c.data, 0) as f64, i32le(c.data, 4) as f64, i32le(c.data, 8) as f64, i32le(c.data, 12) as f64);
        let sx = if m[2] != 0.0 { m[6] / m[2] } else { 1.0 };
        let sy = if m[3] != 0.0 { m[7] / m[3] } else { 1.0 };
        return Some((util::round2(m[4] + (l - m[0]) * sx), util::round2(m[5] + (t - m[1]) * sy), util::round2((r - l) * sx), util::round2((b - t) * sy)));
    }
    let a = find(sk, CLIENT_ANCHOR)?;
    let (t, l, r, b) = if a.data.len() >= 16 {
        (i32le(a.data, 0) as f64, i32le(a.data, 4) as f64, i32le(a.data, 8) as f64, i32le(a.data, 12) as f64)
    } else {
        (i16le(a.data, 0) as f64, i16le(a.data, 2) as f64, i16le(a.data, 4) as f64, i16le(a.data, 6) as f64)
    };
    Some((mu(l), mu(t), mu(r - l), mu(b - t)))
}

/// The linked parts of a shape's text: from, to (UTF-16 units) and where the link goes.
fn text_links(ctx: &Ctx, sk: &[Rec]) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut link = None;
    for r in find(sk, CLIENT_TEXTBOX).iter().flat_map(kids) {
        match r.kind {
            INTERACTIVE_INFO => link = read_action(ctx, &[r], false),
            TEXT_INTERACTIVE_INFO => out.extend(link.take().map(|l| (u32le(r.data, 0) as usize, u32le(r.data, 4) as usize, l))),
            _ => {}
        }
    }
    out
}

/// Puts a link on part of a text, splitting runs at its ends.
fn link_text(body: &mut TextBody, from: usize, to: usize, link: &str) {
    let mut at = 0;
    for p in &mut body.paragraphs {
        for r in std::mem::take(&mut p.runs) {
            let len = r.text.encode_utf16().count();
            let (a, b) = (from.saturating_sub(at).min(len), to.saturating_sub(at).min(len));
            at += len;
            let units: Vec<u16> = r.text.encode_utf16().collect();
            for (part, on) in [(&units[..a], false), (&units[a..b.max(a)], true), (&units[b.max(a)..], false)] {
                if part.is_empty() && !(units.is_empty() && !on) {
                    continue;
                }
                let mut piece = r.clone();
                piece.text = String::from_utf16_lossy(part);
                if on {
                    piece.link = Some(link.into());
                }
                p.runs.push(piece);
                if units.is_empty() {
                    break;
                }
            }
        }
        at += 1;
    }
}

/// A shape's effect and links.
fn read_client(ctx: &Ctx, parts: &[Rec], el: &mut El) {
    el.link = read_action(ctx, parts, false);
    el.hover = read_action(ctx, parts, true);
    let info = find(parts, ANIMATION_INFO).and_then(|a| find(&kids(&a), ANIMATION_INFO_ATOM)).filter(|_| !ctx.master);
    el.anim.extend(info.and_then(|a| ppt_show::read_effect(a.data)));
}

fn read_shape(ctx: &Ctx, sp: &Rec, outline: &[Outline], map: Option<[f64; 8]>) -> Option<El> {
    let sk = kids(sp);
    let fsp = find(&sk, FSP)?;
    let flags = u32le(fsp.data, 4);
    if flags & 0x08 != 0 || flags & 0x400 != 0 {
        return None; // deleted / background
    }
    let spt = fsp.inst;
    let (x, y, w, h) = anchor_of(&sk, map)?;
    let props = find(&sk, OPT).map(|o| read_opt(&o)).unwrap_or_default();
    let mut el = El::new("shape", x, y, w, h);
    el.flip_h = flags & 0x40 != 0;
    el.flip_v = flags & 0x80 != 0;
    if let Some(r) = props.get(0x0004) {
        // With exactly one flip the stored angle turns the other way.
        let rot = (r as i32) as f64 / 65536.0;
        el.rot = util::round2(if el.flip_h != el.flip_v { (-rot).rem_euclid(360.0) } else { rot });
    }
    (el.x, el.y, el.w, el.h) = unturn(el.x, el.y, el.w, el.h, el.rot);
    // Placeholders.
    let mut ph_type = None;
    if let Some(cd) = find(&sk, CLIENT_DATA) {
        let parts = kids(&cd);
        if let Some(p) = find(&parts, PLACEHOLDER_ATOM) {
            ph_type = Some(p.data.get(4).copied().unwrap_or(0));
        }
        read_client(ctx, &parts, &mut el);
    }
    if ctx.master && ph_type.is_some() {
        return None;
    }
    // Text.
    let mut text = None;
    if let Some(tb) = find(&sk, CLIENT_TEXTBOX) {
        let mut t = Text { kind: 4, ..Default::default() };
        for r in kids(&tb) {
            match r.kind {
                TEXT_HEADER => t.kind = u32le(r.data, 0),
                TEXT_CHARS | TEXT_BYTES => t.text = atom_text(&r),
                OUTLINE_TEXT_REF => {
                    if let Some(o) = outline.get(u32le(r.data, 0) as usize) {
                        t.kind = o.kind;
                        t.text = o.text.clone();
                        parse_style(&o.style, &mut t);
                    }
                }
                STYLE_TEXT_PROP => parse_style(r.data, &mut t),
                _ => {}
            }
        }
        text = Some(t);
    }
    // Pictures.
    if let Some(pib) = props.get(0x0104) {
        if let Some(Some(url)) = ctx.blips.get(pib.saturating_sub(1) as usize) {
            el.kind = "image".into();
            el.src = Some(url.clone());
            let crop = |id: u16| props.get(id).map(|v| (v as i32) as f64 / 65536.0).unwrap_or(0.0);
            let c = Crop { t: crop(0x0100), b: crop(0x0101), l: crop(0x0102), r: crop(0x0103) };
            if c != Crop::default() {
                el.crop = Some(c);
            }
            return Some(el);
        }
    }
    // Geometry.
    let is_line = matches!(spt, 20 | 32 | 33 | 34 | 37 | 38);
    if is_line {
        el.kind = "line".into();
        el.shape = Some("line".into());
    } else {
        el.shape = Some(shape_name(spt).unwrap_or("rect").into());
        if spt == 2 {
            if let Some(a) = props.get(0x0147) {
                el.adj = Some([("adj".to_string(), (a as f64 / 21600.0 * 100000.0).round())].into_iter().collect());
            }
        }
    }
    // Fill.
    let filled = props.flag(0x01BF, 4).unwrap_or(!is_line && spt != 202 && ph_type.is_none() && text.is_none());
    if !is_line {
        el.fill = Some(if let Some(f) = picture_fill(ctx, &props).filter(|_| filled) {
            f
        } else if filled {
            let c = props.get(0x0181).map(|c| color(ctx, c)).unwrap_or_else(|| ctx.scheme.get(4).cloned().unwrap_or_else(|| "#4472c4".into()));
            let alpha = props.get(0x0182).map(|a| a as f64 / 65536.0).unwrap_or(1.0);
            Fill::Solid { color: c, alpha: util::round2(alpha), scheme: None }
        } else {
            Fill::None
        });
    }
    // Line.
    let lined = props.flag(0x01FF, 3).unwrap_or(is_line || (spt != 202 && ph_type.is_none() && text.is_none()));
    if lined {
        let c = props.get(0x01C0).map(|c| color(ctx, c)).unwrap_or_else(|| ctx.scheme.get(1).cloned().unwrap_or_else(|| "#000000".into()));
        let width = props.get(0x01CB).map(|w| util::round2(w as f64 / 12700.0)).unwrap_or(0.75);
        let dash = match props.get(0x01CE).unwrap_or(0) {
            1 | 6 => "dash",
            2 | 5 => "dot",
            3 | 4 | 8 => "dashDot",
            7 | 9 | 10 => "longDash",
            _ => "solid",
        };
        el.line = Some(Line { color: c, width, dash: dash.into(), ..Default::default() });
        let head = |id: u16| match props.get(id).unwrap_or(0) {
            1 => "triangle",
            2 => "stealth",
            3 => "diamond",
            4 => "oval",
            5 => "arrow",
            _ => "none",
        };
        let (start, end) = (head(0x01D0), head(0x01D1));
        if start != "none" || end != "none" {
            el.arrow = Some(Arrow { head: end.into(), tail: start.into() });
        }
    }
    if let Some(t) = text {
        let mut body = text_body(ctx, &t, &props);
        for (from, to, link) in text_links(ctx, &sk) {
            link_text(&mut body, from, to, &link);
        }
        if !body.paragraphs.iter().all(|p| p.plain().trim().is_empty()) || ph_type.is_some() {
            el.text = Some(body);
        }
        if el.kind == "shape" && !filled && !lined {
            el.kind = "text".into();
        }
        el.placeholder = match (ph_type, t.kind) {
            (Some(13 | 15 | 17), _) | (Some(_), 0 | 6) => Some("title".into()),
            (Some(16), _) => Some("subtitle".into()),
            (Some(14 | 18 | 19 | 20 | 21 | 22 | 23), _) | (Some(_), 1 | 5 | 7 | 8) => Some("body".into()),
            _ => None,
        };
        if el.placeholder.as_deref() == Some("title") && t.kind == 5 {
            el.placeholder = Some("subtitle".into());
        }
    }
    if el.kind == "shape" && el.text.is_none() && matches!(el.fill, Some(Fill::None)) && el.line.is_none() {
        return None; // invisible
    }
    Some(el)
}

fn parse_style(d: &[u8], t: &mut Text) {
    t.paras.clear();
    t.chars.clear();
    let total = t.text.encode_utf16().count() as u32 + 1;
    let mut i = 0;
    let mut seen = 0;
    while seen < total && i + 10 <= d.len() {
        let count = u32le(d, i);
        // (Damaged files name levels that do not exist.)
        let level = u16le(d, i + 4).min(8);
        let start = i + 6;
        let end = pf_end(d, start);
        t.paras.push((count, level, d.get(start..end).unwrap_or(&[]).to_vec()));
        i = end;
        seen += count.max(1);
    }
    let mut seen = 0;
    while seen < total && i + 8 <= d.len() {
        let count = u32le(d, i);
        let start = i + 4;
        let end = cf_end(d, start);
        t.chars.push((count, d.get(start..end).unwrap_or(&[]).to_vec()));
        i = end;
        seen += count.max(1);
    }
}

fn pf_end(d: &[u8], mut i: usize) -> usize {
    let m = u32le(d, i);
    i += 4;
    if m & 0x0F != 0 {
        i += 2;
    }
    for (bit, size) in [(0x80, 2), (0x10, 2), (0x40, 2), (0x20, 4), (0x800, 2), (0x1000, 2), (0x2000, 2), (0x4000, 2), (0x100, 2), (0x400, 2), (0x8000, 2)] {
        if m & bit != 0 {
            i += size;
        }
    }
    if m & 0x100000 != 0 {
        let n = u16le(d, i) as usize;
        i += 2 + n * 4;
    }
    if m & 0x10000 != 0 {
        i += 2;
    }
    if m & 0xE0000 != 0 {
        i += 2;
    }
    if m & 0x200000 != 0 {
        i += 2;
    }
    i.min(d.len())
}

fn cf_end(d: &[u8], mut i: usize) -> usize {
    let m = u32le(d, i);
    i += 4;
    if m & 0xFFFF != 0 && m & (0x1 | 0x2 | 0x4 | 0x10 | 0x20 | 0x80 | 0x200 | 0x3C00) != 0 {
        i += 2;
    }
    for (bit, size) in [(0x10000, 2), (0x200000, 2), (0x400000, 2), (0x800000, 2), (0x20000, 2), (0x40000, 4), (0x80000, 2)] {
        if m & bit != 0 {
            i += size;
        }
    }
    i.min(d.len())
}

#[derive(Default, Clone)]
struct CharStyle {
    bold: bool,
    italic: bool,
    underline: bool,
    font: Option<String>,
    size: Option<f64>,
    color: Option<String>,
}

fn char_style(ctx: &Ctx, d: &[u8]) -> CharStyle {
    let mut s = CharStyle::default();
    let m = u32le(d, 0);
    let mut i = 4;
    if m & (0x1 | 0x2 | 0x4 | 0x10 | 0x20 | 0x80 | 0x200 | 0x3C00) != 0 {
        let st = u16le(d, i);
        s.bold = m & 1 != 0 && st & 1 != 0;
        s.italic = m & 2 != 0 && st & 2 != 0;
        s.underline = m & 4 != 0 && st & 4 != 0;
        i += 2;
    }
    if m & 0x10000 != 0 {
        s.font = ctx.fonts.get(u16le(d, i) as usize).cloned();
        i += 2;
    }
    for bit in [0x200000, 0x400000, 0x800000] {
        if m & bit != 0 {
            i += 2;
        }
    }
    if m & 0x20000 != 0 {
        s.size = Some(u16le(d, i) as f64);
        i += 2;
    }
    if m & 0x40000 != 0 {
        s.color = Some(index_color(ctx, u32le(d, i)));
    }
    s
}

/// A text colour (ColorIndexStruct): index 0xFE means the RGB value, 0–7 a scheme slot.
fn index_color(ctx: &Ctx, v: u32) -> String {
    let index = (v >> 24) as usize;
    if index < 8 {
        return ctx.scheme.get(index).cloned().unwrap_or_else(|| "#000000".into());
    }
    let (r, g, b) = (v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF);
    format!("#{r:02x}{g:02x}{b:02x}")
}

struct ParaStyle {
    bullet: Option<bool>,
    align: Option<&'static str>,
}

fn para_style(d: &[u8]) -> ParaStyle {
    let m = u32le(d, 0);
    let mut i = 4;
    let mut s = ParaStyle { bullet: None, align: None };
    if m & 0x0F != 0 {
        let f = u16le(d, i);
        if m & 1 != 0 {
            s.bullet = Some(f & 1 != 0);
        }
        i += 2;
    }
    for (bit, size) in [(0x80, 2), (0x10, 2), (0x40, 2), (0x20, 4)] {
        if m & bit != 0 {
            i += size;
        }
    }
    if m & 0x800 != 0 {
        s.align = Some(match u16le(d, i) {
            1 => "center",
            2 => "right",
            3 => "justify",
            4 => "distributed",
            _ => "left",
        });
    }
    s
}

fn text_body(ctx: &Ctx, t: &Text, props: &Props) -> TextBody {
    let units: Vec<u16> = t.text.encode_utf16().collect();
    let title = matches!(t.kind, 0 | 6);
    let mut body = TextBody { v_align: if title { "middle" } else { "top" }.into(), ..Default::default() };
    let inset = |id: u16, d: f64| props.get(id).map(|v| util::round2(v as f64 / 12700.0)).unwrap_or(d);
    body.insets = [inset(0x0081, 7.2), inset(0x0082, 3.6), inset(0x0083, 7.2), inset(0x0084, 3.6)];
    if let Some(anchor) = props.get(0x0087) {
        body.v_align = match anchor {
            1 | 4 | 7 => "middle",
            2 | 5 | 8 => "bottom",
            _ => "top",
        }
        .into();
    }
    if props.get(0x0085) == Some(2) {
        body.wrap = false;
    }
    // Character offsets of the style runs.
    let mut char_runs = Vec::new();
    let mut pos = 0u32;
    for (count, d) in &t.chars {
        char_runs.push((pos, pos + count, char_style(ctx, d)));
        pos += count;
    }
    let mut para_runs = Vec::new();
    let mut pos = 0u32;
    for (count, level, d) in &t.paras {
        para_runs.push((pos, pos + count, *level, para_style(d)));
        pos += count;
    }
    let default_size = if title { 44.0 } else if matches!(t.kind, 1 | 5 | 7 | 8) { 28.0 } else { 18.0 };
    let mut start = 0usize;
    let mut paras = Vec::new();
    for (k, u) in units.iter().chain(std::iter::once(&0x0D)).enumerate() {
        if *u != 0x0D || k > units.len() {
            continue;
        }
        let end = k.min(units.len());
        let ps = para_runs.iter().find(|p| (p.0 as usize) <= start && start < p.1 as usize);
        let level = ps.map_or(0, |p| u32::from(p.2));
        let mut para = Para { level, ..Default::default() };
        if let Some(a) = ps.and_then(|p| p.3.align) {
            para.align = a.into();
        } else if t.kind == 5 || t.kind == 6 {
            para.align = "center".into();
        }
        let bulleted = ps.and_then(|p| p.3.bullet).unwrap_or(matches!(t.kind, 1 | 7 | 8));
        if bulleted {
            para.bullet = Some(Bullet::char("•"));
            para.indent = -18.0;
            para.margin_left = 18.0 + 36.0 * f64::from(level);
        }
        // Split the paragraph by style runs.
        let mut i = start;
        while i < end || (i == start && start == end) {
            let cs = char_runs.iter().find(|c| (c.0 as usize) <= i && i < c.1 as usize);
            let stop = cs.map_or(end, |c| (c.1 as usize).min(end)).max(i);
            let text = String::from_utf16_lossy(&units[i..stop]).replace('\u{b}', "\n");
            let style = cs.map(|c| c.2.clone()).unwrap_or_default();
            if !text.is_empty() || para.runs.is_empty() {
                para.runs.push(Run {
                    text,
                    font: style.font.unwrap_or_default(),
                    size: style.size.unwrap_or(default_size),
                    bold: style.bold,
                    italic: style.italic,
                    underline: style.underline,
                    color: style.color.unwrap_or_else(|| ctx.scheme.get(if title { 3 } else { 1 }).cloned().unwrap_or_else(|| "#000000".into())),
                    ..Default::default()
                });
            }
            if stop == i {
                break;
            }
            i = stop;
        }
        para.runs.retain(|r| !r.text.is_empty());
        paras.push(para);
        start = k + 1;
    }
    body.paragraphs = paras;
    body
}

fn notes_text(notes: &Rec) -> String {
    let mut out = Vec::new();
    fn walk(r: &Rec, out: &mut Vec<String>, kind: &mut u32) {
        for k in kids(r) {
            match k.kind {
                TEXT_HEADER => *kind = u32le(k.data, 0),
                TEXT_CHARS | TEXT_BYTES if *kind == 2 => out.push(atom_text(&k)),
                _ if k.ver == 0x0F => walk(&k, out, kind),
                _ => {}
            }
        }
    }
    let mut kind = 4;
    walk(notes, &mut out, &mut kind);
    out.join("\n").replace(['\r', '\u{b}'], "\n").trim().to_string()
}
