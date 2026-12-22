//! Legacy binary presentations (.ppt): slides with their masters and text styles, text with its
//! formatting (see `ppt_text`), shapes, free-form outlines and tables (`ppt_draw`), pictures
//! (recorded drawings are shown as SVG), embedded files and charts (`embed`), and notes.

use crate::model::*;
use crate::ppt_text::{self, Cf, Pf, Ruler, Styles};
use crate::util::{self, Result};
use crate::{embed, ppt_draw, ppt_show};
use std::collections::HashMap;
use std::io::Read;
use std::rc::Rc;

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
const TEXT_MASTER_STYLE: u16 = 0x0FA3;
const TEXT_CF_DEFAULT: u16 = 0x0FA4;
const TEXT_PF_DEFAULT: u16 = 0x0FA5;
const TEXT_RULER: u16 = 0x0FA6;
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
const EX_OBJ_REF: u16 = 0x0BC1;
const EX_OLE_OBJ: u16 = 0x0FC3;
const EX_OLE_EMBED: u16 = 0x0FCC;
const EX_OLE_STORAGE: u16 = 0x1011;
const PROG_TAGS: u16 = 0x1388;
const PROG_BINARY_TAG: u16 = 0x138A;
const BINARY_TAG_DATA: u16 = 0x138B;
const STYLE_TEXT_PROP9: u16 = 0x0FAC;

const SP_GROUP: u16 = 0xF003;
const SP: u16 = 0xF004;
const FBSE: u16 = 0xF007;
const FSP: u16 = 0xF00A;
const OPT: u16 = 0xF00B;
const TERTIARY_OPT: u16 = 0xF122;
const DGG_CONTAINER: u16 = 0xF000;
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

pub(crate) fn u16le(d: &[u8], i: usize) -> u16 {
    d.get(i..i.saturating_add(2)).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}
pub(crate) fn u32le(d: &[u8], i: usize) -> u32 {
    d.get(i..i.saturating_add(4)).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}
pub(crate) fn i32le(d: &[u8], i: usize) -> i32 {
    u32le(d, i) as i32
}
pub(crate) fn i16le(d: &[u8], i: usize) -> i16 {
    u16le(d, i) as i16
}

fn stream(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut s = cfb.open_stream(name).ok()?;
    let mut data = Vec::new();
    s.read_to_end(&mut data).ok()?;
    Some(data)
}

/// Unpacks a compressed part (up to a size no honest file has).
fn unzlib(d: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::ZlibDecoder::new(d).take(400 << 20).read_to_end(&mut out).ok()?;
    Some(out)
}

/// Master units (1/576 inch) to points.
fn mu(v: f64) -> f64 {
    util::round2(v / 8.0)
}

#[derive(Clone)]
struct Ctx {
    pictures: Rc<Vec<u8>>,
    /// Blip store: picture index (1-based) → data URL.
    blips: Rc<Vec<Option<String>>>,
    fonts: Rc<Vec<String>>,
    scheme: Vec<String>,
    /// Reading a master: its placeholders are skipped.
    master: bool,
    /// Where links go, by their numbers.
    links: Rc<HashMap<u32, String>>,
    /// The text styles of the slide's master, and its placeholders' properties by shape id.
    styles: Rc<Styles>,
    holders: Rc<HashMap<u32, Props>>,
    /// What shapes look like that do not say.
    defaults: Rc<Props>,
    /// Embedded objects by their numbers.
    objects: Rc<HashMap<u32, Object>>,
    /// The slide's size in points.
    size: (f64, f64),
}

/// An embedded object: the program's name for its kind, and its storage.
struct Object {
    prog: String,
    data: Vec<u8>,
}

/// A master of the file: a main master, or a title master (a slide that names its main master).
struct Main {
    id: u32,
    parent: u32,
    ctx: Ctx,
    drawn: Slide,
    with_parent: bool,
}

pub fn read(bytes: &[u8]) -> Result<Pres> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(|e| format!("not a legacy presentation: {e}"))?;
    // The record stream is the root stream named "… Document".
    let main = cfb.read_root_storage().filter(|e| e.is_stream() && e.name().ends_with(" Document")).map(|e| e.path().to_string_lossy().replace('\\', "/")).next();
    let doc = main.and_then(|name| stream(&mut cfb, &name)).ok_or("the presentation stream is missing")?;
    if crate::ppt95::is(&doc) {
        let words = stream(&mut cfb, "/Text_Content").unwrap_or_default();
        return crate::ppt95::read(&doc, &words);
    }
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
    let object = |id: u32| persist.get(&id).and_then(|o| rec_at(&doc, *o));
    let mut ctx = Ctx {
        pictures: Rc::new(pictures),
        blips: Rc::default(),
        fonts: Rc::default(),
        scheme: Vec::new(),
        master: false,
        links: Rc::new(read_links(&dkids)),
        styles: Rc::default(),
        holders: Rc::default(),
        defaults: Rc::default(),
        objects: Rc::new(read_objects(&dkids, &object)),
        size: (pres.width, pres.height),
    };
    let mut styles = Styles::default();
    if let Some(env) = find(&dkids, ENVIRONMENT) {
        if let Some(fc) = find(&kids(&env), FONT_COLLECTION) {
            ctx.fonts = Rc::new(kids(&fc).iter().filter(|r| r.kind == FONT_ENTITY).map(|r| utf16z(&r.data[..r.data.len().min(64)])).collect());
        }
        let parts = kids(&env);
        let cf = find(&parts, TEXT_CF_DEFAULT).map(|r| Cf::read(r.data, &mut 0)).unwrap_or_default();
        let pf = find(&parts, TEXT_PF_DEFAULT).map(|r| Pf::read(r.data, &mut 2)).unwrap_or_default();
        styles.set_default(pf, cf);
        for r in parts.iter().filter(|r| r.kind == TEXT_MASTER_STYLE) {
            styles.add(u32::from(r.inst), r.data);
        }
    }
    if let Some(g) = find(&dkids, PP_DRAWING_GROUP) {
        read_blip_store(&mut ctx, &g);
        let opt = find(&kids(&g), DGG_CONTAINER).and_then(|d| find(&kids(&d), OPT));
        ctx.defaults = Rc::new(opt.map(|o| read_opt(&o)).unwrap_or_default());
    }

    // The slide list: persist references plus the outline texts of each slide.
    let mut slide_refs: Vec<(u32, Vec<Outline>)> = Vec::new();
    let mut notes_refs: HashMap<u32, u32> = HashMap::new();
    let mut master_refs: Vec<(u32, u32)> = Vec::new();
    for list in dkids.iter().filter(|r| r.kind == SLIDE_LIST_WITH_TEXT) {
        if list.inst == 0 {
            let mut kind = 4;
            for r in kids(list) {
                match r.kind {
                    SLIDE_PERSIST_ATOM => slide_refs.push((u32le(r.data, 0), Vec::new())),
                    TEXT_HEADER => kind = u32le(r.data, 0),
                    TEXT_CHARS | TEXT_BYTES => {
                        if let Some(s) = slide_refs.last_mut() {
                            s.1.push(Outline { kind, text: atom_text(&r), ..Default::default() });
                        }
                    }
                    STYLE_TEXT_PROP => {
                        if let Some(o) = slide_refs.last_mut().and_then(|s| s.1.last_mut()) {
                            o.style = r.data.to_vec();
                        }
                    }
                    TEXT_RULER => {
                        if let Some(o) = slide_refs.last_mut().and_then(|s| s.1.last_mut()) {
                            o.ruler = r.data.to_vec();
                        }
                    }
                    _ => {}
                }
            }
        } else if list.inst == 1 {
            master_refs.extend(kids(list).iter().filter(|r| r.kind == SLIDE_PERSIST_ATOM).map(|r| (u32le(r.data, 0), u32le(r.data, 12))));
        } else if list.inst == 2 {
            for r in kids(list).iter().filter(|r| r.kind == SLIDE_PERSIST_ATOM) {
                // The notes' slide id sits at offset 12 of the atom.
                notes_refs.insert(u32le(r.data, 12), u32le(r.data, 0));
            }
        }
    }
    // The masters with their colours, text styles and placeholders.
    let mut found: Vec<(u32, Rec)> = master_refs.iter().filter_map(|(p, id)| object(*p).filter(|r| matches!(r.kind, MAIN_MASTER | SLIDE)).map(|r| (*id, r))).collect();
    if !found.iter().any(|f| f.1.kind == MAIN_MASTER) {
        found.extend(top.iter().find(|r| r.kind == MAIN_MASTER).map(|r| (0x8000_0000, *r)));
    }
    found.sort_by_key(|f| f.1.kind != MAIN_MASTER);
    let mut mains: Vec<Main> = Vec::new();
    for (id, r) in &found {
        let parts = kids(r);
        let atom = find(&parts, SLIDE_ATOM);
        let (parent, flags) = atom.map_or((0, 0), |a| (u32le(a.data, 12), u16le(a.data, 20)));
        let up = mains.iter().find(|m| m.id == parent && r.kind == SLIDE).map(|m| m.ctx.clone());
        let mut c = up.clone().unwrap_or_else(|| ctx.clone());
        let scheme = scheme_of(r);
        if !scheme.is_empty() {
            c.scheme = scheme;
        }
        if up.is_none() {
            let mut own = styles.clone();
            for s in parts.iter().filter(|s| s.kind == TEXT_MASTER_STYLE) {
                own.add(u32::from(s.inst), s.data);
            }
            c.styles = Rc::new(own);
        }
        let mut holders = (*c.holders).clone();
        master_holders(r, &mut holders);
        c.holders = Rc::new(holders);
        c.master = true;
        let mut drawn = read_slide(&c, r, &[]);
        if flags & 0x4 != 0 && up.is_some() {
            drawn.background = None;
        }
        c.master = false;
        mains.push(Main { id: *id, parent: if up.is_some() { parent } else { 0 }, ctx: c, drawn, with_parent: flags & 0x1 != 0 });
    }
    if let Some(m) = mains.first() {
        ctx = m.ctx.clone();
    } else {
        ctx.styles = Rc::new(styles);
    }
    theme_colors(&mut pres.theme, &ctx.scheme);
    // The master's background and its own shapes (placeholders aside).
    pres.theme.fonts = fonts_of(&ctx, &pres.theme.fonts);
    if !ctx.scheme.is_empty() {
        pres.theme.background = Fill::solid(&ctx.scheme[0]);
    }
    if let Some(m) = mains.first_mut() {
        if let Some(bg) = m.drawn.background.take() {
            pres.theme.background = bg;
        }
        if !m.drawn.elements.is_empty() {
            pres.master = Some(Master { elements: std::mem::take(&mut m.drawn.elements), ..Default::default() });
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
        let master_id = find(&kids(&r), SLIDE_ATOM).map_or(0, |a| u32le(a.data, 12));
        let main = mains.iter().position(|m| m.id == master_id).unwrap_or(0);
        let mut slide = read_slide(mains.get(main).map_or(&ctx, |m| &m.ctx), &r, outline);
        if main > 0 {
            slide.layout = own_layout(&mut pres, &mains, main, &slide.layout);
        }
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
fn read_links(doc: &[Rec]) -> HashMap<u32, String> {
    let mut links = HashMap::new();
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
        links.insert(id, to);
    }
    links
}

/// The embedded objects of the document (`object` finds a persist object).
fn read_objects<'a>(doc: &[Rec<'a>], object: &dyn Fn(u32) -> Option<Rec<'a>>) -> HashMap<u32, Object> {
    let mut out = HashMap::new();
    for e in find(doc, EX_OBJ_LIST).iter().flat_map(kids).filter(|r| r.kind == EX_OLE_EMBED) {
        let parts = kids(&e);
        let Some(a) = find(&parts, EX_OLE_OBJ) else { continue };
        let Some(store) = object(u32le(a.data, 16)).filter(|r| r.kind == EX_OLE_STORAGE) else { continue };
        let data = if store.inst == 1 { unzlib(store.data.get(4..).unwrap_or(&[])).unwrap_or_default() } else { store.data.to_vec() };
        let prog = parts.iter().find(|r| r.kind == CSTRING && r.inst == 2).map(|r| utf16z(r.data)).unwrap_or_default();
        out.insert(u32le(a.data, 8), Object { prog, data });
    }
    out
}

/// The properties of a master's placeholders by shape id: what their slides' placeholders take over.
fn master_holders(master: &Rec, out: &mut HashMap<u32, Props>) {
    fn walk(r: &Rec, out: &mut HashMap<u32, Props>) {
        for k in kids(r) {
            if k.kind == SP {
                let parts = kids(&k);
                if let (Some(f), Some(o)) = (find(&parts, FSP), find(&parts, OPT)) {
                    out.insert(u32le(f.data, 0), read_opt(&o));
                }
            } else if k.ver == 0x0F {
                walk(&k, out);
            }
        }
    }
    if let Some(d) = find(&kids(master), PP_DRAWING) {
        walk(&d, out);
    }
}

/// A theme's colours from the eight of a scheme.
fn theme_colors(theme: &mut Theme, scheme: &[String]) {
    let c = &mut theme.colors;
    if let (Some(bg), Some(text)) = (scheme.first(), scheme.get(1)) {
        // Background and text: a dark background means a dark theme (text on dk1).
        theme.dark = util::luminance(bg) < util::luminance(text);
        (c.lt1, c.dk1) = if theme.dark { (text.clone(), bg.clone()) } else { (bg.clone(), text.clone()) };
    }
    if scheme.len() >= 8 {
        c.dk2 = scheme[2].clone();
        c.accent1 = scheme[4].clone();
        c.accent2 = scheme[5].clone();
        c.hlink = scheme[6].clone();
        c.fol_hlink = scheme[7].clone();
    }
}

/// The faces of titles and of text, as the master's styles name them.
fn fonts_of(ctx: &Ctx, usual: &ThemeFonts) -> ThemeFonts {
    let face = |kind: u32, ea: bool, or: &str| {
        let c = ctx.styles.level(kind, 0).1;
        (if ea { c.ea } else { c.font }).and_then(|f| ctx.fonts.get(usize::from(f))).filter(|f| !f.is_empty()).cloned().unwrap_or_else(|| or.to_string())
    };
    ThemeFonts { major: face(0, true, &usual.major), minor: face(1, true, &usual.minor), major_latin: face(0, false, &usual.major_latin), minor_latin: face(1, false, &usual.minor_latin) }
}

/// A layout for the slides of a further master (made when the first of them comes).
fn own_layout(pres: &mut Pres, mains: &[Main], at: usize, base: &str) -> String {
    let m = &mains[at];
    let home = if m.parent != 0 { mains.iter().position(|x| x.id == m.parent).unwrap_or(0) } else { at };
    let id = format!("{base}-m{}", at + 1);
    if pres.layouts.iter().any(|l| l.id == id) {
        return id;
    }
    if pres.layouts.is_empty() {
        pres.layouts = crate::deck::built_in(pres.width, pres.height, &pres.theme, "en");
    }
    let master = if home > 0 { format!("master{}", home + 1) } else { String::new() };
    if home > 0 && !pres.masters.iter().any(|x| x.id == master) {
        let h = &mains[home];
        let mut theme = pres.theme.clone();
        theme_colors(&mut theme, &h.ctx.scheme);
        theme.fonts = fonts_of(&h.ctx, &theme.fonts);
        theme.background = h.drawn.background.clone().or_else(|| h.ctx.scheme.first().map(|c| Fill::solid(c))).unwrap_or_default();
        pres.masters.push(Master { id: master.clone(), name: format!("Master {}", pres.masters.len() + 2), theme: Some(theme), elements: h.drawn.elements.clone() });
    }
    let theme = pres.masters.iter().find(|x| x.id == master).and_then(|x| x.theme.clone()).unwrap_or_else(|| pres.theme.clone());
    let mut elements = crate::layouts::placeholders(base, pres.width, pres.height, &theme, "en", true);
    let mut def = LayoutDef { id: id.clone(), name: crate::deck::name_of(base, "en").into(), base: base.into(), master, ..Default::default() };
    if m.parent != 0 {
        // A title master: a layout with a drawing of its own.
        def.name = "Title Master".into();
        def.hide_master = !m.with_parent;
        def.background = m.drawn.background.clone();
        elements.extend(m.drawn.elements.iter().cloned());
    }
    def.elements = elements;
    pres.layouts.push(def);
    id
}

/// What a click (or pointing, when `over`) does.
fn read_action(ctx: &Ctx, list: &[Rec], over: bool) -> Option<String> {
    let info = list.iter().find(|r| r.kind == INTERACTIVE_INFO && (r.inst == 1) == over)?;
    ppt_show::read_action(find(&kids(info), INTERACTIVE_INFO_ATOM)?.data, &ctx.links)
}

/// A slide's outline text (title, body) as the slide list carries it.
#[derive(Default)]
struct Outline {
    kind: u32,
    text: String,
    style: Vec<u8>,
    ruler: Vec<u8>,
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
    fn walk(pictures: &[u8], r: &Rec, out: &mut Vec<Option<String>>) {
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
                    rec_at(pictures, off).and_then(|b| blip_url(&b))
                });
                out.push(blip);
            } else if k.ver == 0x0F {
                walk(pictures, &k, out);
            }
        }
    }
    let mut list = Vec::new();
    walk(&ctx.pictures, group, &mut list);
    ctx.blips = Rc::new(list);
}

fn blip_url(b: &Rec) -> Option<String> {
    picture_url(b.kind, b.inst, b.data)
}

/// A stored picture as a data URL: pixels as they are, recorded drawings as SVG. Spreadsheets keep them alike.
pub fn picture_url(kind: u16, inst: u16, data: &[u8]) -> Option<String> {
    // (A second picture id comes with the odd kinds.)
    let ids = if inst & 1 == 1 { 32 } else { 16 };
    match kind {
        0xF01D | 0xF02A => Some(util::data_url(data.get(ids + 1..)?, "picture.jpg")),
        0xF01E => Some(util::data_url(data.get(ids + 1..)?, "picture.png")),
        0xF01F => Some(util::picture_url(&docscore::picconv::bitmap_file(data.get(ids + 1..)?)?, "picture.bmp")),
        0xF029 => Some(util::picture_url(data.get(ids + 1..)?, "picture.tif")),
        // Recorded drawings, packed as a rule: a 34-byte header comes first. 
        0xF01A..=0xF01C => {
            let head = data.get(ids..ids + 34)?;
            let raw = data.get(ids + 34..)?;
            let plain = if head[32] == 0 { unzlib(raw)? } else { raw.to_vec() };
            match kind {
                0xF01A => Some(util::picture_url(&plain, "picture.emf")),
                0xF01B => Some(util::picture_url(&plain, "picture.wmf")),
                _ => crate::pict::is(&plain).then(|| util::picture_url(&plain, "picture.pct")),
            }
        }
        _ => None,
    }
}

#[derive(Default, Clone)]
struct Props {
    map: HashMap<u16, u32>,
    data: HashMap<u16, Vec<u8>>,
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
    /// These properties, and where they say nothing, the others (the packed booleans one by one).
    fn over(mut self, base: &Props) -> Props {
        for (id, v) in &base.map {
            let at = self.map.entry(*id).or_insert(*v);
            if id & 0x3F == 0x3F {
                let missing = (*v >> 16) & !(*at >> 16);
                *at |= missing << 16 | (*v & missing);
            }
        }
        for (id, d) in &base.data {
            self.data.entry(*id).or_insert_with(|| d.clone());
        }
        self
    }
    fn text(&self, id: u16) -> String {
        self.data.get(&id).map(|d| utf16z(d)).unwrap_or_default()
    }
}

fn read_opt(r: &Rec) -> Props {
    let mut p = Props::default();
    let mut tail = r.inst as usize * 6;
    for k in 0..r.inst as usize {
        let i = k * 6;
        if i + 6 > r.data.len() {
            break;
        }
        let (id, v) = (u16le(r.data, i), u32le(r.data, i + 2));
        if id & 0x8000 != 0 && v > 0 {
            let rest = r.data.get(tail..).unwrap_or(&[]);
            let mut len = v as usize;
            // Some arrays do not count their own 6-byte header.
            if matches!(id & 0x3FFF, 0x0145 | 0x0146) && rest.len() >= 6 {
                let size = if u16le(rest, 4) == 0xFFF0 { 4 } else { usize::from(u16le(rest, 4)) };
                if usize::from(u16le(rest, 0)) * size == len {
                    len += 6;
                }
            }
            p.data.insert(id & 0x3FFF, rest[..len.min(rest.len())].to_vec());
            tail += len;
        }
        p.map.insert(id & 0x3FFF, v);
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

/// A text as its records say it: the characters, and the formatting of paragraphs and runs.
#[derive(Default)]
struct Text {
    kind: u32,
    text: String,
    paras: Vec<(u32, u16, Pf)>,
    chars: Vec<(u32, Cf)>,
    ruler: Ruler,
    numbers: Vec<Option<ppt_text::Number>>,
}

fn read_slide(ctx: &Ctx, slide: &Rec, outline: &[Outline]) -> Slide {
    let mut out = Slide { layout: "blank".into(), ..Default::default() };
    let sk = kids(slide);
    let scheme = scheme_of(slide);
    let local;
    let ctx = if scheme.is_empty() {
        ctx
    } else {
        local = Ctx { scheme, ..ctx.clone() };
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
    read_timeline(ctx, &sk, &mut out);
    let has = |k: &str| out.elements.iter().any(|e| e.placeholder.as_deref() == Some(k));
    if out.layout == "blank" && has("title") {
        out.layout = if has("body") { "titleContent" } else { "titleOnly" }.into();
    }
    out
}

/// The slide's timeline (in the tag of the version that brought it): every effect with its timing, in place
/// of the one entrance effect each shape's own record says. Then the shape ids go, but for the shapes whose
/// click starts an effect.
fn read_timeline(ctx: &Ctx, sk: &[Rec], out: &mut Slide) {
    let mut blob = None;
    for tags in sk.iter().filter(|r| r.kind == PROG_TAGS) {
        for tag in kids(tags).iter().filter(|r| r.kind == PROG_BINARY_TAG) {
            let parts = kids(tag);
            if find(&parts, CSTRING).is_some_and(|n| utf16z(n.data) == "___PPT10") {
                blob = find(&parts, BINARY_TAG_DATA).map(|b| b.data);
            }
        }
    }
    let mut spans: HashMap<u32, Vec<(u32, u32)>> = HashMap::new();
    let mut lines: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    for e in &out.elements {
        e.walk(&mut |e| {
            if let (Some(t), Some(id)) = (&e.text, e.id.strip_prefix("sp")) {
                spans.extend(id.parse().ok().map(|n| (n, crate::ppt_time::spans(t))));
                lines.insert(id.to_string(), crate::builds::lines(t));
            }
        });
    }
    let xml = blob.filter(|_| !ctx.master).and_then(|b| crate::ppt_time::read(b, &|spid| spans.get(&spid).cloned().unwrap_or_default()));
    let doc = xml.as_deref().and_then(|x| roxmltree::Document::parse(x).ok());
    if let Some(doc) = &doc {
        let t = crate::pptx::anim::read(doc.root_element(), ctx.size, &|id| lines.get(id).cloned().unwrap_or_default(), &mut |_| None);
        if !t.anims.is_empty() {
            for e in &mut out.elements {
                e.walk_mut(&mut |e| {
                    e.anim = t.anims.iter().filter(|a| e.id.strip_prefix("sp") == Some(a.0.as_str())).map(|a| a.1.clone()).collect();
                });
            }
        }
    }
    let mut clicked = std::collections::HashSet::new();
    for e in &out.elements {
        e.walk(&mut |e| clicked.extend(e.anim.iter().map(|a| a.on_click.clone()).filter(|c| !c.is_empty())));
    }
    for e in &mut out.elements {
        e.walk_mut(&mut |e| {
            if !clicked.contains(&e.id) {
                e.id.clear();
            }
        });
    }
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
                    let more = find(&own, TERTIARY_OPT).map(|o| read_opt(&o)).unwrap_or_default();
                    let table = more.get(0x039F).filter(|v| v & 3 != 0).and_then(|_| ppt_draw::table_of(&children));
                    let mut g = El::new(if table.is_some() { "table" } else { "group" }, 0.0, 0.0, 0.0, 0.0);
                    let (x0, y0) = children.iter().fold((f64::MAX, f64::MAX), |a, c| (a.0.min(c.x), a.1.min(c.y)));
                    let (x1, y1) = children.iter().fold((f64::MIN, f64::MIN), |a, c| (a.0.max(c.x + c.w), a.1.max(c.y + c.h)));
                    (g.x, g.y, g.w, g.h) = (x0, y0, x1 - x0, y1 - y0);
                    if table.is_some() {
                        g.table = table;
                    } else {
                        g.children = children;
                    }
                    let props = find(&own, OPT).map(|o| read_opt(&o)).unwrap_or_default();
                    (g.name, g.alt) = (props.text(0x0380), props.text(0x0381));
                    if let Some(f) = find(&own, FSP) {
                        g.id = format!("sp{}", u32le(f.data, 0));
                    }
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

fn line_of(ctx: &Ctx, props: &Props) -> Option<Line> {
    let c = props.get(0x01C0).map(|c| color(ctx, c)).unwrap_or_else(|| ctx.scheme.get(1).cloned().unwrap_or_else(|| "#000000".into()));
    let width = props.get(0x01CB).map(|w| util::round2(w as f64 / 12700.0)).unwrap_or(0.75);
    let dash = match props.get(0x01CE).unwrap_or(0) {
        1 | 6 => "dash",
        2 | 5 => "dot",
        3 | 4 | 8 => "dashDot",
        7 | 9 | 10 => "longDash",
        _ => "solid",
    };
    let alpha = props.get(0x01C1).map_or(1.0, |a| util::round2(f64::from(a) / 65536.0));
    Some(Line { color: c, width, alpha, dash: dash.into(), ..Default::default() })
}

fn shadow_of(ctx: &Ctx, props: &Props) -> Option<Shadow> {
    if props.flag(0x023F, 1) != Some(true) {
        return None;
    }
    let far = |id: u16| util::round2(f64::from(props.get(id).map_or(25400, |v| v as i32)) / 12700.0);
    let alpha = util::round2(props.get(0x0204).map_or(1.0, |a| f64::from(a) / 65536.0));
    Some(Shadow { color: props.get(0x0201).map_or_else(|| "#808080".into(), |c| color(ctx, c)), blur: 0.0, dx: far(0x0205), dy: far(0x0206), alpha })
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
    let mut props = find(&sk, OPT).map(|o| read_opt(&o)).unwrap_or_default();
    // A placeholder looks like the master's one; what other shapes do not say, the file's defaults do.
    let held = props.get(0x0301).filter(|_| flags & 0x20 != 0).and_then(|id| ctx.holders.get(&id));
    if let Some(base) = held {
        props = props.over(base);
    }
    let own = props.clone();
    props = props.over(&ctx.defaults);
    let mut el = El::new("shape", x, y, w, h);
    el.id = format!("sp{}", u32le(fsp.data, 0));
    (el.name, el.alt) = (own.text(0x0380), own.text(0x0381));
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
    let object = find(&sk, CLIENT_DATA).and_then(|cd| find(&kids(&cd), EX_OBJ_REF)).and_then(|r| ctx.objects.get(&u32le(r.data, 0)));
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
                        if !o.ruler.is_empty() {
                            t.ruler = Ruler::read(&o.ruler);
                        }
                    }
                }
                STYLE_TEXT_PROP => parse_style(r.data, &mut t),
                TEXT_RULER => t.ruler = Ruler::read(r.data),
                _ => {}
            }
        }
        // Automatic numbers: in the shape's tag of the version that brought them.
        for tags in find(&sk, CLIENT_DATA).iter().flat_map(kids).filter(|r| r.kind == PROG_TAGS) {
            for tag in kids(&tags).iter().filter(|r| r.kind == PROG_BINARY_TAG) {
                let parts = kids(tag);
                if find(&parts, CSTRING).is_some_and(|n| utf16z(n.data) == "___PPT9") {
                    let blob = find(&parts, BINARY_TAG_DATA).map(|b| records(b.data)).unwrap_or_default();
                    if let Some(s) = find(&blob, STYLE_TEXT_PROP9) {
                        t.numbers = ppt_text::numbers(s.data);
                    }
                }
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
            if props.flag(0x01FF, 3) == Some(true) {
                el.line = line_of(ctx, &props);
            }
            el.shadow = shadow_of(ctx, &props);
            if let Some(c) = props.get(0x0108).map(|c| f64::from(c as i32) / 65536.0).filter(|c| *c != 1.0) {
                el.contrast = util::round2(if c < 1.0 { c - 1.0 } else { 1.0 - 1.0 / c });
            }
            el.bright = util::round2(props.get(0x0109).map_or(0.0, |b| f64::from(b as i32) / 32768.0));
            if let Some(o) = object {
                embed::put(&mut el, &o.prog, &o.data);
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
        // A free-form outline (also of shapes this program has no name for).
        if let Some(v) = own.data.get(&0x0145).filter(|_| spt == 0 || shape_name(spt).is_none()) {
            let side = |id: u16, d: i32| f64::from(own.get(id).map_or(d, |v| v as i32));
            el.custom = ppt_draw::outline(v, own.data.get(&0x0146), [side(0x0140, 0), side(0x0141, 0), side(0x0142, 21600), side(0x0143, 21600)]);
        }
        if spt == 2 {
            if let Some(a) = props.get(0x0147) {
                el.adj = Some([("adj".to_string(), (a as f64 / 21600.0 * 100000.0).round())].into_iter().collect());
            }
        }
    }
    // Fill.
    let filled = props.flag(0x01BF, 4).unwrap_or(!is_line && spt != 202 && ph_type.is_none() && text.is_none()) && (spt != 0 || el.custom.as_ref().is_none_or(|c| c.path.contains('Z')));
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
        el.line = line_of(ctx, &props);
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
    el.shadow = shadow_of(ctx, &props);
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

/// Splits a text's style record into the runs of its paragraphs and characters.
fn parse_style(d: &[u8], t: &mut Text) {
    t.paras.clear();
    t.chars.clear();
    let total = t.text.encode_utf16().count() as u32 + 1;
    let (mut i, mut seen) = (0, 0u32);
    while seen < total && i + 10 <= d.len() {
        let count = u32le(d, i);
        // (Damaged files name levels that do not exist.)
        let level = u16le(d, i + 4).min(8);
        i += 6;
        t.paras.push((count, level, Pf::read(d, &mut i)));
        seen = seen.saturating_add(count.max(1));
    }
    let mut seen = 0u32;
    while seen < total && i + 8 <= d.len() {
        let count = u32le(d, i);
        i += 4;
        t.chars.push((count, Cf::read(d, &mut i)));
        seen = seen.saturating_add(count.max(1));
    }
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

fn text_body(ctx: &Ctx, t: &Text, props: &Props) -> TextBody {
    let units: Vec<u16> = t.text.encode_utf16().collect();
    let title = matches!(t.kind, 0 | 6);
    let mut body = TextBody { v_align: if title { "middle" } else { "top" }.into(), ..Default::default() };
    let inset = |id: u16, d: f64| props.get(id).map(|v| util::round2(v as i32 as f64 / 12700.0)).unwrap_or(d);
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
    body.vertical = matches!(props.get(0x0088), Some(1 | 2 | 3 | 5));
    if props.get(0x0088) == Some(2) {
        body.turn = "270".into();
    }
    if props.flag(0x00BF, 1) == Some(true) {
        body.autofit = "resize".into();
    }
    // Character offsets of the style runs.
    let mut char_runs = Vec::new();
    let mut pos = 0u32;
    for (count, c) in &t.chars {
        char_runs.push((pos as usize, pos.saturating_add(*count) as usize, c));
        pos = pos.saturating_add(*count);
    }
    let mut para_runs = Vec::new();
    let mut pos = 0u32;
    for (count, level, p) in &t.paras {
        para_runs.push((pos as usize, pos.saturating_add(*count) as usize, *level, p));
        pos = pos.saturating_add(*count);
    }
    let body_text = matches!(t.kind, 1 | 5 | 7 | 8);
    let default_size = if title { 44.0 } else if body_text { 28.0 } else { 18.0 };
    let face = |f: Option<u16>| f.and_then(|f| ctx.fonts.get(usize::from(f))).cloned().unwrap_or_default();
    let mut start = 0usize;
    let mut paras = Vec::new();
    for (k, u) in units.iter().chain(std::iter::once(&0x0D)).enumerate() {
        if *u != 0x0D || k > units.len() {
            continue;
        }
        let end = k.min(units.len());
        let ps = para_runs.iter().find(|p| p.0 <= start && start < p.1);
        let level = ps.map_or(0, |p| p.2);
        let (base_pf, base_cf) = ctx.styles.level(t.kind, level);
        let pf = ps.map(|p| p.3.clone()).unwrap_or_default().over(&t.ruler.at(level)).over(&base_pf);
        let cf_at = |i: usize| char_runs.iter().find(|c| c.0 <= i && i < c.1).map(|c| c.2);
        let first = cf_at(start).cloned().unwrap_or_default();
        let size = first.size.or(base_cf.size).map_or(default_size, f64::from);
        let mut para = Para { level: u32::from(level), ..Default::default() };
        para.align = match pf.align {
            Some(1) => "center",
            Some(2) => "right",
            Some(3) => "justify",
            Some(4 | 5) => "distributed",
            None if matches!(t.kind, 5 | 6) => "center",
            _ => "left",
        }
        .into();
        match pf.line {
            Some(v) if v >= 0 => para.line_spacing = util::round2(f64::from(v) / 100.0),
            Some(v) => para.line_exact = mu(-f64::from(v)),
            None => {}
        }
        let space = |v: Option<i16>| match v {
            // (A part of a line, or a distance.)
            Some(v) if v >= 0 => util::round2(f64::from(v) / 100.0 * size * 1.2),
            Some(v) => mu(-f64::from(v)),
            None => 0.0,
        };
        (para.space_before, para.space_after) = (space(pf.before), space(pf.after));
        let bulleted = pf.bullet.unwrap_or(matches!(t.kind, 1 | 7 | 8) && pf.margin.is_none());
        match (pf.margin, pf.indent) {
            (None, None) if bulleted => (para.indent, para.margin_left) = (-18.0, 18.0 + 36.0 * f64::from(level)),
            (m, i) => {
                let margin = mu(f64::from(m.unwrap_or(0)));
                (para.margin_left, para.indent) = (margin, util::round2(i.map_or(margin, |i| mu(f64::from(i))) - margin));
            }
        }
        for (at, kind) in pf.tabs.iter().flatten() {
            let align = ["left", "center", "right", "decimal"].get(usize::from(*kind)).unwrap_or(&"left");
            para.tabs.push(TabStop { pos: mu(f64::from(*at)), align: (*align).into() });
        }
        if bulleted {
            let mut b = match first.more().and_then(|m| t.numbers.get(m).copied().flatten()) {
                Some((scheme, from)) => Bullet { start_at: u32::from(from.max(1)), ..Bullet::number(ppt_text::SCHEMES.get(usize::from(scheme)).unwrap_or(&"arabicPeriod")) },
                None => {
                    let c = pf.ch.filter(|c| *c > 0x20).and_then(|c| char::from_u32(u32::from(c))).unwrap_or('•');
                    Bullet { font: pf.font.filter(|_| pf.has_font != Some(false)).map(|f| face(Some(f))).filter(|f| !f.is_empty()), ..Bullet::char(&c.to_string()) }
                }
            };
            b.color = pf.color.filter(|_| pf.has_color != Some(false)).map(|c| index_color(ctx, c));
            if let Some(v) = pf.size.filter(|v| pf.has_size != Some(false) && *v != 0) {
                b.size = util::round2(if v > 0 { f64::from(v) / 100.0 } else { -f64::from(v) / size });
            }
            para.bullet = Some(b);
        }
        // Split the paragraph by style runs.
        let mut i = start;
        while i < end || (i == start && start == end) {
            let run = char_runs.iter().find(|c| c.0 <= i && i < c.1);
            let stop = run.map_or(end, |c| c.1.min(end)).max(i);
            let text = String::from_utf16_lossy(&units[i..stop]).replace('\u{b}', "\n");
            let cf = run.map(|c| c.2.clone()).unwrap_or_default().over(&base_cf);
            if !text.is_empty() || para.runs.is_empty() {
                let (font, ea) = (face(cf.font), face(cf.ea));
                para.runs.push(Run {
                    text,
                    font_ea: if ea == font { String::new() } else { ea },
                    font,
                    size: cf.size.map_or(default_size, f64::from),
                    bold: cf.on(1),
                    italic: cf.on(2),
                    underline: cf.on(4),
                    baseline: cf.position.map_or(0.0, f64::from),
                    effect: if cf.on(0x10) { "shadow:#808080:1:1:0".into() } else { String::new() },
                    color: cf.color.map_or_else(|| ctx.scheme.get(if title { 3 } else { 1 }).cloned().unwrap_or_else(|| "#000000".into()), |c| index_color(ctx, c)),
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
