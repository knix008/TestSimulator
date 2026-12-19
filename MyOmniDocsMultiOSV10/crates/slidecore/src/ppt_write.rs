//! Legacy binary presentations (.ppt) written: the record stream of the 97–2003 binary format
//! (with its drawing records) inside a compound file, the "Current User" stream and the
//! "Pictures" stream.
//!
//! Written: the slide size, one main master (colour scheme, text styles, title and body
//! placeholders, the master's own shapes, the theme background), every slide (layout,
//! background, placeholders, text with paragraph and character formatting, preset shapes with
//! fill, line, rotation, flips and shadow, lines with arrowheads, PNG and JPEG pictures with crop,
//! groups), two-colour gradients, patterns (as tiled pictures), hidden slides, transitions with
//! automatic advance, the first entrance effect of each element, links and actions (clicked and
//! pointed at), custom shows, how the show runs, and speaker notes (with the notes master the
//! format expects). The presentation's own layouts and further masters are drawn on the slides.
//!
//! Lowered to simple shapes: tables (a group of cell rectangles with their text), diagrams (their
//! laid-out shapes), equations (a text box with the LaTeX source), sound and video (the poster
//! picture, else a labelled box) and slide zooms (a labelled box). Charts are not written in this
//! format: a box with the chart's title stands in for each chart.
//!
//! Not written: further effects, comments, free-form outlines (written as rectangles), numbered
//! bullets (written as character bullets), strike-through and pictures other than PNG and JPEG
//! (an empty frame stands in). `crate::keep` carries all of it beside the records.

use crate::model::*;
use crate::ppt::shape_type;
use crate::ppt_show::{self, Target};
use crate::util::{self, Result};
use std::collections::HashMap;
use std::io::Write;

// Record types of the presentation stream.
const DOCUMENT: u16 = 0x03E8;
const DOCUMENT_ATOM: u16 = 0x03E9;
const END_DOCUMENT: u16 = 0x03EA;
const SLIDE: u16 = 0x03EE;
const SLIDE_ATOM: u16 = 0x03EF;
const NOTES: u16 = 0x03F0;
const NOTES_ATOM: u16 = 0x03F1;
const ENVIRONMENT: u16 = 0x03F2;
const SLIDE_PERSIST_ATOM: u16 = 0x03F3;
const MAIN_MASTER: u16 = 0x03F8;
const SLIDE_SHOW_INFO: u16 = 0x03F9;
const PP_DRAWING_GROUP: u16 = 0x040B;
const PP_DRAWING: u16 = 0x040C;
const COLOR_SCHEME: u16 = 0x07F0;
const FONT_COLLECTION: u16 = 0x07D5;
const PLACEHOLDER_ATOM: u16 = 0x0BC3;
const TEXT_HEADER: u16 = 0x0F9F;
const TEXT_CHARS: u16 = 0x0FA0;
const STYLE_TEXT_PROP: u16 = 0x0FA1;
const TEXT_MASTER_STYLE: u16 = 0x0FA3;
const TEXT_CF_EXCEPTION: u16 = 0x0FA4;
const TEXT_PF_EXCEPTION: u16 = 0x0FA5;
const TEXT_SI_EXCEPTION: u16 = 0x0FA9;
const FONT_ENTITY: u16 = 0x0FB7;
const SLIDE_LIST_WITH_TEXT: u16 = 0x0FF0;
const SHOW_DOC_INFO_ATOM: u16 = 0x0401;
const EX_OBJ_LIST: u16 = 0x0409;
const EX_OBJ_LIST_ATOM: u16 = 0x040A;
const NAMED_SHOWS: u16 = 0x0410;
const NAMED_SHOW: u16 = 0x0411;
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
const CURRENT_USER: u16 = 0x0FF6;
const PERSIST_DIRECTORY: u16 = 0x1772;

// Drawing records.
const DGG_CONTAINER: u16 = 0xF000;
const BSTORE: u16 = 0xF001;
const DG_CONTAINER: u16 = 0xF002;
const SP_GROUP: u16 = 0xF003;
const SP: u16 = 0xF004;
const FDGG: u16 = 0xF006;
const FBSE: u16 = 0xF007;
const FDG: u16 = 0xF008;
const GROUP_SHAPE: u16 = 0xF009;
const FSP: u16 = 0xF00A;
const OPT: u16 = 0xF00B;
const CLIENT_TEXTBOX: u16 = 0xF00D;
const CHILD_ANCHOR: u16 = 0xF00F;
const CLIENT_ANCHOR: u16 = 0xF010;
const CLIENT_DATA: u16 = 0xF011;
const SPLIT_MENU_COLORS: u16 = 0xF11E;

// Shape flags (FSP).
const F_GROUP: u32 = 0x001;
const F_CHILD: u32 = 0x002;
const F_PATRIARCH: u32 = 0x004;
const F_FLIP_H: u32 = 0x040;
const F_FLIP_V: u32 = 0x080;
const F_HAVE_ANCHOR: u32 = 0x200;
const F_BACKGROUND: u32 = 0x400;
const F_HAVE_SPT: u32 = 0x800;

// Text types (TextHeaderAtom, TextMasterStyleAtom instance).
const TX_TITLE: u32 = 0;
const TX_BODY: u32 = 1;
const TX_NOTES: u32 = 2;
const TX_OTHER: u32 = 4;
const TX_CENTER_BODY: u32 = 5;
const TX_CENTER_TITLE: u32 = 6;
const TX_HALF_BODY: u32 = 7;
const TX_QUARTER_BODY: u32 = 8;

/// The first slide id; master ids start at 0x80000000.
const FIRST_SLIDE_ID: u32 = 256;
const MASTER_ID: u32 = 0x8000_0000;
/// Persist ids of the fixed objects; slides and notes follow.
const PERSIST_DOCUMENT: u32 = 1;
const PERSIST_MASTER: u32 = 2;
const PERSIST_NOTES_MASTER: u32 = 3;
/// The notes page in master units (7.5 × 10 inches).
const NOTES_W: i32 = 4320;
const NOTES_H: i32 = 5760;

// ───────────────────────── bytes and records

#[derive(Default)]
struct Buf(Vec<u8>);

impl Buf {
    fn u8(&mut self, v: u8) -> &mut Self {
        self.0.push(v);
        self
    }
    fn u16(&mut self, v: u16) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn i16(&mut self, v: i16) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn u32(&mut self, v: u32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn i32(&mut self, v: i32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn bytes(&mut self, v: &[u8]) -> &mut Self {
        self.0.extend_from_slice(v);
        self
    }
}

/// A record: 8-byte header (version, instance, type, length) and its data.
fn atom(ver: u16, inst: u16, kind: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + data.len());
    out.extend_from_slice(&((ver & 0x0F) | (inst << 4)).to_le_bytes());
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    out
}

/// A container record holding other records.
fn container(kind: u16, inst: u16, parts: &[Vec<u8>]) -> Vec<u8> {
    atom(0x0F, inst, kind, &parts.concat())
}

fn utf16(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}

/// Points to master units (1/576 inch).
fn mu(pt: f64) -> i32 {
    (pt * 8.0).round().clamp(-2.0e9, 2.0e9) as i32
}

/// Points to EMU.
fn emu(pt: f64) -> u32 {
    util::pt_to_emu(pt.max(0.0)).min(i32::MAX as i64) as u32
}

/// A 16.16 fixed-point value.
fn fixed(v: f64) -> u32 {
    (v * 65536.0).round().clamp(-2.0e9, 2.0e9) as i32 as u32
}

/// An RGB colour as the drawing records store it (red in the low byte).
fn colorref(c: &str) -> Option<u32> {
    util::rgb(c).map(|(r, g, b)| u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16)
}

/// A text colour (ColorIndexStruct): index 0xFE says "use the RGB value".
fn color_index(c: u32) -> u32 {
    c | 0xFE << 24
}

/// A scheme colour slot as a text colour.
fn scheme_index(slot: u32) -> u32 {
    slot << 24
}

/// The rotation as stored: with exactly one flip the format turns the other way.
fn stored_rotation(el: &El) -> u32 {
    fixed(if el.flip_h != el.flip_v { -el.rot } else { el.rot })
}

/// A deterministic 64-bit hash (FNV-1a) for picture ids.
fn fnv(data: &[u8], seed: u64) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ seed;
    for b in data {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// The shape's box as the anchor stores it: between 45° and 135° (and 225°–315°) the format
/// keeps the box turned by 90° about its centre.
fn anchor_box(x: f64, y: f64, w: f64, h: f64, rot: f64) -> (f64, f64, f64, f64) {
    let r = rot.rem_euclid(360.0);
    if (45.0..135.0).contains(&r) || (225.0..315.0).contains(&r) {
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        (cx - h / 2.0, cy - w / 2.0, h, w)
    } else {
        (x, y, w, h)
    }
}

/// Shape properties (OPT): simple values plus complex ones (strings) whose data follows.
#[derive(Default)]
struct Opt(Vec<(u16, u32, Option<Vec<u8>>)>);

impl Opt {
    fn set(&mut self, id: u16, v: u32) {
        self.0.retain(|p| p.0 & 0x3FFF != id & 0x3FFF);
        self.0.push((id, v, None));
    }
    fn text(&mut self, id: u16, s: &str) {
        if s.is_empty() {
            return;
        }
        let mut d = utf16(s);
        d.extend_from_slice(&[0, 0]);
        self.0.retain(|p| p.0 & 0x3FFF != id & 0x3FFF);
        self.0.push((id | 0x8000, d.len() as u32, Some(d)));
    }
    fn record(mut self) -> Vec<u8> {
        self.0.sort_by_key(|p| p.0 & 0x3FFF);
        let mut b = Buf::default();
        for (id, v, _) in &self.0 {
            b.u16(*id).u32(*v);
        }
        for (_, _, d) in &self.0 {
            if let Some(d) = d {
                b.bytes(d);
            }
        }
        atom(3, self.0.len() as u16, OPT, &b.0)
    }
}

/// Where a shape sits: directly on the slide (client anchor) or inside a group (child anchor).
#[derive(Clone, Copy, PartialEq)]
enum Place {
    Top,
    Child,
}

/// A placeholder: its type (PlaceholderEnum), text type, size and position index.
#[derive(Clone, Copy)]
struct Ph {
    kind: u8,
    text: u32,
    size: u8,
    position: i32,
}

/// One drawing's shape ids.
struct Dg {
    id: u32,
    count: u32,
    last: u32,
    patriarch: u32,
}

struct Blip {
    bt: u8,
    uid: [u8; 16],
    size: u32,
    offset: u32,
    refs: u32,
}

struct Writer<'a> {
    pres: &'a Pres,
    fonts: Vec<String>,
    blips: Vec<Blip>,
    blip_ids: HashMap<[u8; 16], usize>,
    pictures: Vec<u8>,
    /// Shape id clusters: (drawing id, ids used).
    clusters: Vec<(u32, u32)>,
    spid_max: u32,
    shapes_saved: u32,
    drawings: u32,
    /// Addresses and slides the links go to; a link's number is its place plus one.
    links: Vec<Target>,
    /// Background, text, shadow, title, fill, accent, hyperlink, followed hyperlink.
    scheme: [String; 8],
}

/// Writes a legacy binary presentation (97–2003 format).
pub fn write(pres: &Pres) -> Result<Vec<u8>> {
    let pres = &crate::deck::flatten(pres);
    let mut w = Writer::new(pres);
    let slide_count = pres.slides.len() as u32;
    let with_notes: Vec<usize> = pres.slides.iter().enumerate().filter(|(_, s)| !s.notes.trim().is_empty()).map(|(i, _)| i).collect();
    let slide_persist = |i: usize| PERSIST_NOTES_MASTER + 1 + i as u32;
    let notes_persist: HashMap<usize, u32> = with_notes.iter().enumerate().map(|(k, i)| (*i, PERSIST_NOTES_MASTER + 1 + slide_count + k as u32)).collect();

    let master = w.main_master();
    let notes_master = w.notes_master();
    let mut slides = Vec::new();
    for (i, slide) in pres.slides.iter().enumerate() {
        let notes_id = if notes_persist.contains_key(&i) { FIRST_SLIDE_ID + i as u32 } else { 0 };
        slides.push(w.slide(slide, notes_id));
    }
    let mut notes = Vec::new();
    for i in &with_notes {
        notes.push(w.notes(&pres.slides[*i].notes, FIRST_SLIDE_ID + *i as u32));
    }

    // The document container: lists of masters, slides and notes by persist id.
    let master_list = container(SLIDE_LIST_WITH_TEXT, 1, &[persist_atom(PERSIST_MASTER, MASTER_ID)]);
    let slide_list: Vec<Vec<u8>> = (0..pres.slides.len()).map(|i| persist_atom(slide_persist(i), FIRST_SLIDE_ID + i as u32)).collect();
    let notes_list: Vec<Vec<u8>> = with_notes.iter().map(|i| persist_atom(notes_persist[i], FIRST_SLIDE_ID + *i as u32)).collect();
    let mut doc_parts = vec![w.document_atom(), w.link_list(), w.environment(), w.drawing_group(), master_list];
    if !slide_list.is_empty() {
        doc_parts.push(container(SLIDE_LIST_WITH_TEXT, 0, &slide_list));
    }
    if !notes_list.is_empty() {
        doc_parts.push(container(SLIDE_LIST_WITH_TEXT, 2, &notes_list));
    }
    doc_parts.extend(w.shows());
    doc_parts.push(atom(0, 0, END_DOCUMENT, &[]));
    let document = container(DOCUMENT, 0, &doc_parts);

    // The stream: every persist object, then the persist directory and the user edit.
    let mut stream = Vec::new();
    let mut offsets = Vec::new();
    for object in [document, master, notes_master].into_iter().chain(slides).chain(notes) {
        offsets.push(stream.len() as u32);
        stream.extend(object);
    }
    let dir_at = stream.len() as u32;
    let mut dir = Buf::default();
    for (k, chunk) in offsets.chunks(4095).enumerate() {
        dir.u32((1 + k as u32 * 4095) | (chunk.len() as u32) << 20);
        for o in chunk {
            dir.u32(*o);
        }
    }
    stream.extend(atom(0, 0, PERSIST_DIRECTORY, &dir.0));
    let edit_at = stream.len() as u32;
    let mut edit = Buf::default();
    edit.u32(FIRST_SLIDE_ID) // last slide viewed
        .u16(0)
        .u8(0)
        .u8(3)
        .u32(0) // no earlier edit
        .u32(dir_at)
        .u32(PERSIST_DOCUMENT)
        .u32(offsets.len() as u32) // persist id seed: the highest id in use
        .u16(1) // slide view
        .u16(0);
    stream.extend(atom(0, 0, USER_EDIT, &edit.0));

    let current = current_user(&pres.meta.author, edit_at);

    let mut cfb = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    let put = |cfb: &mut cfb::CompoundFile<std::io::Cursor<Vec<u8>>>, path: &str, data: &[u8]| -> Result<()> {
        let mut s = cfb.create_stream(path).map_err(|e| e.to_string())?;
        s.write_all(data).map_err(|e| e.to_string())
    };
    // The stream name the format requires.
    put(&mut cfb, "/PowerPoint Document", &stream)?;
    put(&mut cfb, "/Current User", &current)?;
    put(&mut cfb, "/Pictures", &w.pictures)?;
    cfb.flush().map_err(|e| e.to_string())?;
    Ok(cfb.into_inner().into_inner())
}

/// A SlidePersistAtom: persist id, flags (non-outline data), no outline texts, slide id.
fn persist_atom(persist: u32, id: u32) -> Vec<u8> {
    let mut b = Buf::default();
    b.u32(persist).u32(0x04).i32(0).u32(id).u32(0);
    atom(0, 0, SLIDE_PERSIST_ATOM, &b.0)
}

/// The "Current User" stream: where the last edit is and who made it.
fn current_user(author: &str, edit_at: u32) -> Vec<u8> {
    let name: String = author.chars().filter(|c| c.is_ascii_graphic() || *c == ' ').take(64).collect();
    let name = if name.trim().is_empty() { "User".to_string() } else { name };
    let mut b = Buf::default();
    b.u32(0x14).u32(0xE391_C05F).u32(edit_at).u16(name.len() as u16).u16(0x03F4).u8(3).u8(0).u16(0);
    b.bytes(name.as_bytes()).u32(8).bytes(&utf16(&name));
    atom(0, 0, CURRENT_USER, &b.0)
}

/// SlideAtom: layout geometry, its placeholder types, master and notes ids, flags.
fn slide_atom(geom: u32, placeholders: [u8; 8], master: u32, notes: u32, flags: u16) -> Vec<u8> {
    let mut b = Buf::default();
    b.u32(geom).bytes(&placeholders).u32(master).u32(notes).u16(flags).u16(0);
    atom(2, 0, SLIDE_ATOM, &b.0)
}

/// The anchor record: client anchor (top level; small rectangle when it fits) or child anchor.
fn anchor_record(place: Place, l: i32, t: i32, r: i32, b: i32) -> Vec<u8> {
    let mut d = Buf::default();
    if place == Place::Child {
        d.i32(l).i32(t).i32(r).i32(b);
        return atom(0, 0, CHILD_ANCHOR, &d.0);
    }
    let small = [l, t, r, b].iter().all(|v| i16::try_from(*v).is_ok());
    if small {
        d.i16(t as i16).i16(l as i16).i16(r as i16).i16(b as i16);
    } else {
        d.i32(t).i32(l).i32(r).i32(b);
    }
    atom(0, 0, CLIENT_ANCHOR, &d.0)
}

fn fsp(spt: u16, spid: u32, flags: u32) -> Vec<u8> {
    let mut b = Buf::default();
    b.u32(spid).u32(flags);
    atom(2, spt, FSP, &b.0)
}


fn placeholder_atom(ph: Ph) -> Vec<u8> {
    let mut b = Buf::default();
    b.i32(ph.position).u8(ph.kind).u8(ph.size).u16(0);
    atom(0, 0, PLACEHOLDER_ATOM, &b.0)
}

fn placeholder_data(ph: Ph) -> Vec<u8> {
    container(CLIENT_DATA, 0, &[placeholder_atom(ph)])
}

/// Slide placeholders: (PlaceholderEnum, text type).
fn placeholder_kind(name: &str, title_layout: bool) -> Option<(u8, u32)> {
    Some(match name {
        "title" if title_layout => (15, TX_CENTER_TITLE),
        "title" => (13, TX_TITLE),
        "subtitle" => (16, TX_CENTER_BODY),
        "body" | "picture" => (14, TX_BODY),
        _ => return None,
    })
}

/// Layout geometry (SlideLayoutType) and the placeholder types it lists.
fn layout_geom(layout: &str) -> (u32, [u8; 8]) {
    match layout {
        "title" => (0, [15, 16, 0, 0, 0, 0, 0, 0]),
        "titleOnly" => (7, [13, 0, 0, 0, 0, 0, 0, 0]),
        "twoContent" | "comparison" => (8, [13, 14, 14, 0, 0, 0, 0, 0]),
        "blank" => (16, [0; 8]),
        _ => (1, [13, 14, 0, 0, 0, 0, 0, 0]),
    }
}

impl<'a> Writer<'a> {
    fn new(pres: &'a Pres) -> Self {
        let t = &pres.theme;
        let c = &t.colors;
        let (bg, text) = if t.dark { (&c.dk1, &c.lt1) } else { (&c.lt1, &c.dk1) };
        let scheme = [bg, text, &c.dk2, text, &c.accent1, &c.accent2, &c.hlink, &c.fol_hlink].map(|s| {
            let n = util::norm_color(s);
            if n.is_empty() {
                "#000000".to_string()
            } else {
                n
            }
        });
        let mut w = Writer {
            pres,
            fonts: Vec::new(),
            blips: Vec::new(),
            blip_ids: HashMap::new(),
            pictures: Vec::new(),
            clusters: Vec::new(),
            spid_max: 1024,
            shapes_saved: 0,
            drawings: 0,
            links: Vec::new(),
            scheme,
        };
        // Font 0 is the body face, 1 the heading face, then their East Asian faces.
        for f in [&t.fonts.minor_latin, &t.fonts.major_latin, &t.fonts.minor, &t.fonts.major] {
            w.font_ref(f);
        }
        w
    }

    /// The index of a face in the font collection (added on first use).
    fn font_ref(&mut self, name: &str) -> u16 {
        let name = name.trim();
        if name.is_empty() {
            return 0;
        }
        let name: String = name.chars().take(31).collect();
        if let Some(i) = self.fonts.iter().position(|f| f.eq_ignore_ascii_case(&name)) {
            return i as u16;
        }
        if self.fonts.len() >= 0xFFFF {
            return 0;
        }
        self.fonts.push(name);
        (self.fonts.len() - 1) as u16
    }

    /// The 1-based picture index of a PNG or JPEG data URL (stored once in the Pictures stream).
    fn blip(&mut self, src: &str) -> Option<u32> {
        let (_, bytes) = util::parse_data_url(src)?;
        let (bt, kind, inst) = match util::image_mime(&bytes, "") {
            "image/png" => (6u8, 0xF01Eu16, 0x6E0u16),
            "image/jpeg" => (5, 0xF01D, 0x46A),
            _ => return None,
        };
        let mut uid = [0u8; 16];
        uid[..8].copy_from_slice(&fnv(&bytes, 0).to_le_bytes());
        uid[8..].copy_from_slice(&fnv(&bytes, 0x9E37_79B9_7F4A_7C15).to_le_bytes());
        if let Some(i) = self.blip_ids.get(&uid) {
            self.blips[*i].refs += 1;
            return Some(*i as u32 + 1);
        }
        let mut data = Vec::with_capacity(17 + bytes.len());
        data.extend_from_slice(&uid);
        data.push(0xFF);
        data.extend_from_slice(&bytes);
        let rec = atom(0, inst, kind, &data);
        let blip = Blip { bt, uid, size: rec.len() as u32, offset: self.pictures.len() as u32, refs: 1 };
        self.pictures.extend(rec);
        self.blips.push(blip);
        self.blip_ids.insert(uid, self.blips.len() - 1);
        Some(self.blips.len() as u32)
    }

    // ───────────────────────── shape ids

    fn begin_dg(&mut self) -> Dg {
        self.drawings += 1;
        let mut dg = Dg { id: self.drawings, count: 0, last: 0, patriarch: 0 };
        dg.patriarch = self.new_spid(&mut dg);
        dg
    }

    fn new_spid(&mut self, dg: &mut Dg) -> u32 {
        let k = match self.clusters.iter().rposition(|c| c.0 == dg.id && c.1 < 1024) {
            Some(k) => k,
            None => {
                self.clusters.push((dg.id, 0));
                self.clusters.len() - 1
            }
        };
        let spid = 1024 * (k as u32 + 1) + self.clusters[k].1;
        self.clusters[k].1 += 1;
        dg.count += 1;
        dg.last = spid;
        self.spid_max = self.spid_max.max(spid + 1);
        spid
    }

    /// PPDrawing: the drawing record, the patriarch group with the shapes, the background shape.
    fn finish_dg(&mut self, dg: Dg, shapes: Vec<Vec<u8>>, background: Option<Vec<u8>>) -> Vec<u8> {
        let mut gb = Buf::default();
        gb.i32(0).i32(0).i32(0).i32(0);
        let patriarch = container(SP, 0, &[atom(1, 0, GROUP_SHAPE, &gb.0), fsp(0, dg.patriarch, F_GROUP | F_PATRIARCH)]);
        let mut group = vec![patriarch];
        group.extend(shapes);
        self.shapes_saved += dg.count;
        let mut fdg = Buf::default();
        fdg.u32(dg.count).u32(dg.last);
        let mut parts = vec![atom(0, dg.id as u16, FDG, &fdg.0), container(SP_GROUP, 0, &group)];
        parts.extend(background);
        container(PP_DRAWING, 0, &[container(DG_CONTAINER, 0, &parts)])
    }

    // ───────────────────────── document-level records

    fn document_atom(&self) -> Vec<u8> {
        let p = self.pres;
        let (w, h) = (mu(p.width.max(1.0)), mu(p.height.max(1.0)));
        let size_type = if (p.width - 720.0).abs() < 0.5 && (p.height - 540.0).abs() < 0.5 { 0 } else { 6 };
        let mut b = Buf::default();
        b.i32(w).i32(h).i32(NOTES_W).i32(NOTES_H);
        b.i32(1).i32(2); // server zoom
        b.u32(PERSIST_NOTES_MASTER).u32(0); // notes master, no handout master
        b.u16(1).u16(size_type);
        b.u8(0).u8(0).u8(0).u8(1);
        atom(1, 0, DOCUMENT_ATOM, &b.0)
    }

    /// The text environment: fonts and the default text styles.
    fn environment(&mut self) -> Vec<u8> {
        let other = self.master_style(TX_OTHER);
        let cf = {
            let mut b = Buf::default();
            b.u32(0x10000 | 0x20000 | 0x40000).u16(0).u16(18).u32(scheme_index(1));
            b.0
        };
        let pf = {
            let mut b = Buf::default();
            b.u16(0).u32(0x1 | 0x800).u16(0).u16(0);
            b.0
        };
        let fonts: Vec<Vec<u8>> = self
            .fonts
            .iter()
            .enumerate()
            .map(|(i, f)| {
                let mut d = utf16(f);
                d.resize(64, 0);
                let charset = if f.is_ascii() { 0 } else { 1 };
                d.extend_from_slice(&[charset, 0, 4, 0x22]);
                atom(0, i as u16, FONT_ENTITY, &d)
            })
            .collect();
        container(
            ENVIRONMENT,
            0,
            &[container(FONT_COLLECTION, 0, &fonts), atom(0, 0, TEXT_CF_EXCEPTION, &cf), atom(0, 0, TEXT_PF_EXCEPTION, &pf), atom(0, 0, TEXT_SI_EXCEPTION, &[0, 0, 0, 0]), other],
        )
    }

    /// The drawing group: shape id clusters and the picture store.
    fn drawing_group(&self) -> Vec<u8> {
        let mut d = Buf::default();
        d.u32(self.spid_max).u32(self.clusters.len() as u32 + 1).u32(self.shapes_saved).u32(self.drawings);
        for (dg, used) in &self.clusters {
            d.u32(*dg).u32(*used);
        }
        let mut parts = vec![atom(0, 0, FDGG, &d.0)];
        if !self.blips.is_empty() {
            let entries: Vec<Vec<u8>> = self
                .blips
                .iter()
                .map(|b| {
                    let mut e = Buf::default();
                    e.u8(b.bt).u8(b.bt).bytes(&b.uid).u16(0xFF).u32(b.size).u32(b.refs).u32(b.offset).u32(0);
                    atom(2, u16::from(b.bt), FBSE, &e.0)
                })
                .collect();
            parts.push(container(BSTORE, entries.len() as u16, &entries));
        }
        let mut split = Buf::default();
        split.u32(0x0800_000D).u32(0x0800_000C).u32(0x0800_0017).u32(0x1000_00F7);
        parts.push(atom(0, 4, SPLIT_MENU_COLORS, &split.0));
        container(PP_DRAWING_GROUP, 0, &[container(DGG_CONTAINER, 0, &parts)])
    }

    fn color_scheme(&self, inst: u16) -> Vec<u8> {
        let mut b = Buf::default();
        for c in &self.scheme {
            let (r, g, bl) = util::rgb(c).unwrap_or((0, 0, 0));
            b.u8(r).u8(g).u8(bl).u8(0);
        }
        atom(0, inst, COLOR_SCHEME, &b.0)
    }

    /// The default style of a text type: per level paragraph and character formatting.
    fn master_style(&mut self, inst: u32) -> Vec<u8> {
        let sizes: &[u16] = match inst {
            TX_TITLE | TX_CENTER_TITLE => &[44],
            TX_BODY => &[28, 24, 20, 18, 18],
            TX_NOTES => &[12, 12, 12, 12, 12],
            TX_CENTER_BODY => &[28],
            TX_HALF_BODY => &[24],
            TX_QUARTER_BODY => &[20],
            _ => &[18, 18, 18, 18, 18],
        };
        let title = matches!(inst, TX_TITLE | TX_CENTER_TITLE);
        let bullets = matches!(inst, TX_BODY | TX_HALF_BODY | TX_QUARTER_BODY);
        let center = matches!(inst, TX_CENTER_TITLE | TX_CENTER_BODY);
        let t = &self.pres.theme.fonts;
        let (latin, ea) = if title { (t.major_latin.clone(), t.major.clone()) } else { (t.minor_latin.clone(), t.minor.clone()) };
        let (latin, ea) = (self.font_ref(&latin), self.font_ref(&ea));
        let mut b = Buf::default();
        b.u16(sizes.len() as u16);
        for (n, size) in sizes.iter().enumerate() {
            if inst >= TX_CENTER_BODY {
                b.u16(n as u16);
            }
            // Paragraph: every field (bullet, alignment, spacing, margins, tabs, font alignment,
            // wrapping, direction), as presentation programs write master styles.
            b.u32(0x003F_FDFF);
            b.u16(u16::from(bullets)).u16(0x2022).u16(latin).i16(100).u32(0xFF00_0000);
            b.u16(u16::from(center)).i16(if title { 90 } else { 100 }).i16(if bullets { 20 } else { 0 }).i16(0);
            let (margin, indent) = if bullets { ((18 + 36 * n as i32) * 8, 36 * n as i32 * 8) } else { (0, 0) };
            b.i16(margin as i16).i16(indent as i16).u16(576);
            b.u16(0).u16(0).u16(0x0005).u16(0); // no tab stops, font alignment, wrap flags, direction
            // Characters: style, faces (latin, East Asian, ANSI, no symbol face), size, colour, position.
            b.u32(0x00EF_FFFF).u16(0).u16(latin).u16(ea).u16(latin).u16(0xFFFF).u16(*size).u32(scheme_index(if title { 3 } else { 1 })).i16(0);
        }
        atom(0, inst as u16, TEXT_MASTER_STYLE, &b.0)
    }

    // ───────────────────────── links, effects, shows

    fn link(&mut self, link: &str, over: bool) -> Option<Vec<u8>> {
        let links = &mut self.links;
        let mut number = |t: Target| {
            let at = links.iter().position(|x| *x == t).unwrap_or_else(|| {
                links.push(t);
                links.len() - 1
            });
            at as u32 + 1
        };
        let data = ppt_show::action(link, &self.pres.slides, &mut number)?;
        Some(container(INTERACTIVE_INFO, u16::from(over), &[atom(0, 0, INTERACTIVE_INFO_ATOM, &data)]))
    }

    /// What belongs to the program in a shape: its effect, links and placeholder.
    fn client_data(&mut self, el: &El, ph: Option<Ph>) -> Vec<u8> {
        let mut parts = Vec::new();
        if let Some(d) = ppt_show::effect_info(el) {
            parts.push(container(ANIMATION_INFO, 0, &[atom(1, 0, ANIMATION_INFO_ATOM, &d)]));
        }
        parts.extend(el.link.as_deref().and_then(|l| self.link(l, false)));
        parts.extend(el.hover.as_deref().and_then(|l| self.link(l, true)));
        parts.extend(ph.map(placeholder_atom));
        if parts.is_empty() {
            Vec::new()
        } else {
            container(CLIENT_DATA, 0, &parts)
        }
    }

    /// The list of addresses and slides that links go to.
    fn link_list(&self) -> Vec<u8> {
        if self.links.is_empty() {
            return Vec::new();
        }
        let mut parts = vec![atom(0, 0, EX_OBJ_LIST_ATOM, &(self.links.len() as u32).to_le_bytes())];
        for (i, t) in self.links.iter().enumerate() {
            let mut link = vec![atom(0, 0, EX_HYPERLINK_ATOM, &(i as u32 + 1).to_le_bytes())];
            match t {
                Target::Address(a) => {
                    link.push(atom(0, 0, CSTRING, &utf16(a)));
                    link.push(atom(0, 1, CSTRING, &utf16(a)));
                }
                Target::Slide(n) => {
                    let name = format!("Slide {}", n + 1);
                    link.push(atom(0, 0, CSTRING, &utf16(&name)));
                    link.push(atom(0, 3, CSTRING, &utf16(&format!("{},{},{name}", FIRST_SLIDE_ID + *n as u32, n + 1))));
                }
            }
            parts.push(container(EX_HYPERLINK, 0, &link));
        }
        container(EX_OBJ_LIST, 0, &parts)
    }

    /// How the show runs, and the custom shows.
    fn shows(&self) -> Vec<Vec<u8>> {
        let p = self.pres;
        let mut out: Vec<Vec<u8>> = p.show.iter().map(|s| atom(1, 0, SHOW_DOC_INFO_ATOM, &ppt_show::show_settings(s))).collect();
        let shows: Vec<Vec<u8>> = p
            .custom_shows
            .iter()
            .map(|s| {
                let ids: Vec<u8> = s.slides.iter().filter_map(|id| p.slides.iter().position(|x| x.id == *id)).flat_map(|i| (FIRST_SLIDE_ID + i as u32).to_le_bytes()).collect();
                container(NAMED_SHOW, 0, &[atom(0, 0, CSTRING, &utf16(&s.name)), atom(0, 0, NAMED_SHOW_SLIDES, &ids)])
            })
            .collect();
        if !shows.is_empty() {
            out.push(container(NAMED_SHOWS, 0, &shows));
        }
        out
    }

    // ───────────────────────── masters, slides, notes

    fn theme_background(&self) -> Fill {
        match &self.pres.theme.background {
            f if f.main_color().is_none() && !matches!(f, Fill::Image { .. }) => Fill::solid(&self.scheme[0]),
            f => f.clone(),
        }
    }

    fn main_master(&mut self) -> Vec<u8> {
        let pres = self.pres;
        let mut parts = vec![slide_atom(1, [1, 2, 0, 0, 0, 0, 0, 0], 0, 0, 0), self.color_scheme(6)];
        for inst in [TX_TITLE, TX_BODY, TX_NOTES, TX_OTHER, TX_CENTER_BODY, TX_CENTER_TITLE, TX_HALF_BODY, TX_QUARTER_BODY] {
            parts.push(self.master_style(inst));
        }
        let mut dg = self.begin_dg();
        let mut shapes = Vec::new();
        if let Some(m) = &pres.master {
            for el in &m.elements {
                shapes.extend(self.element(&mut dg, el, Place::Top, None));
            }
        }
        let holders = crate::layouts::placeholders("titleContent", pres.width, pres.height, &pres.theme, "en", true);
        for (n, el) in holders.iter().enumerate() {
            let (kind, text) = if el.placeholder.as_deref() == Some("title") { (1, TX_TITLE) } else { (2, TX_BODY) };
            let ph = Ph { kind, text, size: 0, position: n as i32 };
            shapes.extend(self.element(&mut dg, el, Place::Top, Some(ph)));
        }
        let bg = self.theme_background();
        let bg = self.background(&mut dg, &bg);
        parts.push(self.finish_dg(dg, shapes, Some(bg)));
        parts.push(self.color_scheme(1));
        container(MAIN_MASTER, 0, &parts)
    }

    /// The notes page boxes (slide image, notes text) in master units.
    fn notes_boxes(&self) -> ([i32; 4], [i32; 4]) {
        let iw = NOTES_W - 2 * 432;
        let ih = (f64::from(iw) * self.pres.height.max(1.0) / self.pres.width.max(1.0)).round() as i32;
        let ih = ih.clamp(1, NOTES_H / 2);
        let image = [432, 432, 432 + iw, 432 + ih];
        let top = 432 + ih + 288;
        (image, [576, top, NOTES_W - 576, (NOTES_H - 576).max(top + 1)])
    }

    fn notes_shapes(&mut self, dg: &mut Dg, image_ph: u8, body_ph: u8, text: &str) -> Vec<Vec<u8>> {
        let (image, body) = self.notes_boxes();
        let mut opt = Opt::default();
        opt.set(0x01BF, 0x0010_0000);
        opt.set(0x01C0, 0);
        opt.set(0x01FF, 0x0008_0008);
        let spid = self.new_spid(dg);
        let img = container(
            SP,
            0,
            &[fsp(1, spid, F_HAVE_ANCHOR | F_HAVE_SPT), opt.record(), anchor_record(Place::Top, image[0], image[1], image[2], image[3]), placeholder_data(Ph { kind: image_ph, text: 0, size: 0, position: 0 })],
        );
        let mut opt = Opt::default();
        opt.set(0x01BF, 0x0010_0000);
        opt.set(0x01FF, 0x0008_0000);
        let paras: Vec<Para> = text
            .replace("\r\n", "\n")
            .split('\n')
            .map(|line| {
                let run = Run::new(line, &self.pres.theme.fonts.minor_latin, 12.0, &self.scheme[1]);
                Para { runs: vec![run], ..Default::default() }
            })
            .collect();
        let tb = TextBody { paragraphs: paras, ..Default::default() };
        let spid = self.new_spid(dg);
        let textbox = self.text_box(&tb, TX_NOTES);
        let body = container(
            SP,
            0,
            &[fsp(1, spid, F_HAVE_ANCHOR | F_HAVE_SPT), opt.record(), anchor_record(Place::Top, body[0], body[1], body[2], body[3]), placeholder_data(Ph { kind: body_ph, text: TX_NOTES, size: 2, position: 1 }), textbox],
        );
        vec![img, body]
    }

    fn notes_master(&mut self) -> Vec<u8> {
        let mut atom_data = Buf::default();
        atom_data.u32(0).u16(0).u16(0);
        let mut dg = self.begin_dg();
        let shapes = self.notes_shapes(&mut dg, 5, 6, "");
        let bg = self.background(&mut dg, &Fill::solid("#ffffff"));
        let drawing = self.finish_dg(dg, shapes, Some(bg));
        container(NOTES, 0, &[atom(1, 0, NOTES_ATOM, &atom_data.0), drawing, self.color_scheme(1)])
    }

    fn notes(&mut self, text: &str, slide_id: u32) -> Vec<u8> {
        let mut atom_data = Buf::default();
        atom_data.u32(slide_id).u16(0x7).u16(0);
        let mut dg = self.begin_dg();
        let shapes = self.notes_shapes(&mut dg, 11, 12, text.trim());
        let bg = self.background(&mut dg, &Fill::solid("#ffffff"));
        let drawing = self.finish_dg(dg, shapes, Some(bg));
        container(NOTES, 0, &[atom(1, 0, NOTES_ATOM, &atom_data.0), drawing, self.color_scheme(1)])
    }

    fn slide(&mut self, slide: &Slide, notes_id: u32) -> Vec<u8> {
        let (geom, holders) = layout_geom(&slide.layout);
        let own_bg = slide.background.as_ref().filter(|b| !matches!(b, Fill::Unknown));
        let mut flags = 0x2u16; // the master's colour scheme
        if !slide.hide_master {
            flags |= 0x1;
        }
        if own_bg.is_none() {
            flags |= 0x4;
        }
        let mut parts = vec![slide_atom(geom, holders, MASTER_ID, notes_id, flags)];
        parts.extend(ppt_show::slide_info(slide).map(|d| atom(0, 0, SLIDE_SHOW_INFO, &d)));
        let title_layout = slide.layout == "title";
        let half = matches!(slide.layout.as_str(), "twoContent" | "comparison");
        let mut dg = self.begin_dg();
        let mut shapes = Vec::new();
        let mut position = 0;
        for el in &slide.elements {
            let ph = el.placeholder.as_deref().filter(|_| el.kind != "image").and_then(|p| placeholder_kind(p, title_layout)).map(|(kind, text)| {
                let ph = Ph { kind, text, size: if half && kind == 14 { 1 } else { 0 }, position };
                position += 1;
                ph
            });
            shapes.extend(self.element(&mut dg, el, Place::Top, ph));
        }
        let bg = match own_bg {
            Some(Fill::None) => Fill::solid("#ffffff"),
            Some(f) => f.clone(),
            None => self.theme_background(),
        };
        let bg = self.background(&mut dg, &bg);
        parts.push(self.finish_dg(dg, shapes, Some(bg)));
        parts.push(self.color_scheme(1));
        container(SLIDE, 0, &parts)
    }

    /// The background shape: a solid colour or a stretched (or tiled) picture.
    fn background(&mut self, dg: &mut Dg, fill: &Fill) -> Vec<u8> {
        let p = self.pres;
        let mut opt = Opt::default();
        let pattern = crate::patterns::as_picture(fill);
        let fill = pattern.as_ref().unwrap_or(fill);
        let picture = match fill {
            Fill::Image { src, fit } => self.blip(src).map(|pib| (pib, fit.as_deref() == Some("tile"))),
            _ => None,
        };
        if let Some((pib, tile)) = picture {
            opt.set(0x0180, if tile { 2 } else { 3 });
            opt.set(0x4186, pib);
        } else if gradient(&mut opt, fill) {
        } else {
            let c = fill.main_color().and_then(colorref).or_else(|| colorref(&self.scheme[0])).unwrap_or(0xFFFFFF);
            opt.set(0x0180, 0);
            opt.set(0x0181, c);
        }
        opt.set(0x0193, emu(p.width));
        opt.set(0x0194, emu(p.height));
        opt.set(0x01BF, 0x0010_0010);
        opt.set(0x01FF, 0x0008_0000);
        let spid = self.new_spid(dg);
        container(SP, 0, &[fsp(1, spid, F_BACKGROUND | F_HAVE_SPT), opt.record()])
    }

    // ───────────────────────── elements

    /// One element as a shape (SpContainer) or group (SpgrContainer); `None` when nothing is drawn.
    fn element(&mut self, dg: &mut Dg, el: &El, place: Place, ph: Option<Ph>) -> Option<Vec<u8>> {
        match el.kind.as_str() {
            "group" => Some(self.group(dg, el, &el.children, place)),
            "diagram" if !el.children.is_empty() => Some(self.group(dg, el, &el.children, place)),
            "table" | "chart" | "media" | "math" | "zoom" | "diagram" | "ink" | "wordart" | "object" => {
                let low = self.lower(el);
                self.element(dg, &low, place, ph)
            }
            "image" => Some(self.picture(dg, el, place)),
            _ => Some(self.shape(dg, el, place, ph)),
        }
    }

    fn group(&mut self, dg: &mut Dg, el: &El, children: &[El], place: Place) -> Vec<u8> {
        // The group's box; child anchors use master units of the slide, so they equal slide positions.
        let (mut x, mut y, mut w, mut h) = (el.x, el.y, el.w, el.h);
        if (w <= 0.0 || h <= 0.0) && !children.is_empty() {
            let (x0, y0) = children.iter().fold((f64::MAX, f64::MAX), |a, c| (a.0.min(c.x), a.1.min(c.y)));
            let (x1, y1) = children.iter().fold((f64::MIN, f64::MIN), |a, c| (a.0.max(c.x + c.w), a.1.max(c.y + c.h)));
            (x, y, w, h) = (x0, y0, x1 - x0, y1 - y0);
        }
        let (l, t) = (mu(x), mu(y));
        let (r, b) = (mu(x + w).max(l + 1), mu(y + h).max(t + 1));
        let mut own = Buf::default();
        own.i32(l).i32(t).i32(r).i32(b);
        let spid = self.new_spid(dg);
        let mut flags = F_GROUP | F_HAVE_ANCHOR;
        if place == Place::Child {
            flags |= F_CHILD;
        }
        if el.flip_h {
            flags |= F_FLIP_H;
        }
        if el.flip_v {
            flags |= F_FLIP_V;
        }
        let mut opt = Opt::default();
        if el.rot != 0.0 {
            opt.set(0x0004, stored_rotation(el));
        }
        opt.text(0x0380, &el.name);
        opt.text(0x0381, &el.alt);
        let (ax, ay, aw, ah) = anchor_box(f64::from(l) / 8.0, f64::from(t) / 8.0, f64::from(r - l) / 8.0, f64::from(b - t) / 8.0, el.rot);
        let data = self.client_data(el, None);
        let first = container(SP, 0, &[atom(1, 0, GROUP_SHAPE, &own.0), fsp(0, spid, flags), opt.record(), anchor_record(place, mu(ax), mu(ay), mu(ax + aw), mu(ay + ah)), data]);
        let mut parts = vec![first];
        for c in children {
            parts.extend(self.element(dg, c, Place::Child, None));
        }
        container(SP_GROUP, 0, &parts)
    }

    fn base_flags(el: &El, place: Place) -> u32 {
        let mut flags = F_HAVE_ANCHOR | F_HAVE_SPT;
        if place == Place::Child {
            flags |= F_CHILD;
        }
        if el.flip_h {
            flags |= F_FLIP_H;
        }
        if el.flip_v {
            flags |= F_FLIP_V;
        }
        flags
    }

    fn anchor(el: &El, place: Place) -> Vec<u8> {
        let (x, y, w, h) = anchor_box(el.x, el.y, el.w.max(0.0), el.h.max(0.0), el.rot);
        anchor_record(place, mu(x), mu(y), mu(x + w), mu(y + h))
    }

    fn picture(&mut self, dg: &mut Dg, el: &El, place: Place) -> Vec<u8> {
        let Some(pib) = el.src.as_deref().and_then(|s| self.blip(s)) else {
            // Not a picture this format holds: an empty frame keeps its place.
            let mut frame = el.clone();
            frame.kind = "shape".into();
            frame.shape = Some("rect".into());
            frame.fill = Some(Fill::None);
            frame.line = Some(el.line.clone().unwrap_or_else(|| Line::new("#a6a6a6", 0.75)));
            frame.src = None;
            return self.shape(dg, &frame, place, None);
        };
        let mut opt = Opt::default();
        if el.rot != 0.0 {
            opt.set(0x0004, stored_rotation(el));
        }
        if let Some(c) = &el.crop {
            for (id, v) in [(0x0100, c.t), (0x0101, c.b), (0x0102, c.l), (0x0103, c.r)] {
                if v != 0.0 {
                    opt.set(id, fixed(v));
                }
            }
        }
        opt.set(0x4104, pib);
        self.line_props(&mut opt, el.line.as_ref(), false);
        self.shadow_props(&mut opt, el.shadow.as_ref());
        opt.text(0x0380, &el.name);
        opt.text(0x0381, &el.alt);
        let spid = self.new_spid(dg);
        let data = self.client_data(el, None);
        container(SP, 0, &[fsp(75, spid, Self::base_flags(el, place)), opt.record(), Self::anchor(el, place), data])
    }

    fn shape(&mut self, dg: &mut Dg, el: &El, place: Place, ph: Option<Ph>) -> Vec<u8> {
        let name = el.shape.as_deref().unwrap_or("rect");
        let is_line = el.kind == "line" || name == "line" || name.contains("Connector");
        let spt = if is_line {
            match name {
                n if n.starts_with("straightConnector") => 32,
                n if n.starts_with("bentConnector") => 34,
                n if n.starts_with("curvedConnector") => 38,
                _ => 20,
            }
        } else if ph.is_none() && el.kind == "text" && name == "rect" && el.fill.as_ref().is_none_or(Fill::is_none) && el.line.is_none() {
            202 // text box
        } else {
            shape_type(name).unwrap_or(1)
        };
        let mut opt = Opt::default();
        if el.rot != 0.0 {
            opt.set(0x0004, stored_rotation(el));
        }
        if spt == 2 {
            if let Some(a) = el.adj.as_ref().and_then(|a| a.get("adj")) {
                opt.set(0x0147, (a / 100_000.0 * 21600.0).round().clamp(0.0, 10800.0) as u32);
            }
        }
        if is_line {
            opt.set(0x01BF, 0x0010_0000);
            let line = el.line.clone().unwrap_or_else(|| Line::new(&self.scheme[1], 0.75));
            self.line_props(&mut opt, Some(&line), true);
            if let Some(a) = &el.arrow {
                opt.set(0x01D0, arrowhead(&a.tail));
                opt.set(0x01D1, arrowhead(&a.head));
            }
        } else {
            self.fill_props(&mut opt, el.fill.as_ref());
            self.line_props(&mut opt, el.line.as_ref(), false);
        }
        self.shadow_props(&mut opt, el.shadow.as_ref());
        let text_type = ph.map(|p| p.text).unwrap_or(TX_OTHER);
        let has_text = el.text.is_some() || ph.is_some();
        if let Some(t) = &el.text {
            let ins = |v: f64| emu(v);
            opt.set(0x0081, ins(t.insets[0]));
            opt.set(0x0082, ins(t.insets[1]));
            opt.set(0x0083, ins(t.insets[2]));
            opt.set(0x0084, ins(t.insets[3]));
            opt.set(0x0085, if t.wrap { 0 } else { 2 });
            opt.set(
                0x0087,
                match t.v_align.as_str() {
                    "middle" | "center" | "ctr" => 1,
                    "bottom" | "b" => 2,
                    _ => 0,
                },
            );
            if t.vertical {
                opt.set(0x0088, 1);
            }
            if t.autofit == "resize" {
                opt.set(0x00BF, 0x0002_0002);
            }
        }
        opt.text(0x0380, &el.name);
        opt.text(0x0381, &el.alt);
        let spid = self.new_spid(dg);
        let mut parts = vec![fsp(spt, spid, Self::base_flags(el, place)), opt.record(), Self::anchor(el, place)];
        parts.push(self.client_data(el, ph));
        if has_text {
            let empty = TextBody::default();
            parts.push(self.text_box(el.text.as_ref().unwrap_or(&empty), text_type));
        }
        container(SP, 0, &parts)
    }

    fn fill_props(&mut self, opt: &mut Opt, fill: Option<&Fill>) {
        let pattern = fill.and_then(crate::patterns::as_picture);
        let fill = pattern.as_ref().or(fill);
        match fill {
            Some(Fill::Image { src, fit }) => {
                if let Some(pib) = self.blip(src) {
                    opt.set(0x0180, if fit.as_deref() == Some("tile") { 2 } else { 3 });
                    opt.set(0x4186, pib);
                    opt.set(0x01BF, 0x0010_0010);
                } else {
                    opt.set(0x01BF, 0x0010_0000);
                }
            }
            Some(f) if gradient(opt, f) => opt.set(0x01BF, 0x0010_0010),
            Some(f) if !f.is_none() => {
                let c = f.main_color().and_then(colorref).unwrap_or(0xFFFFFF);
                opt.set(0x0180, 0);
                opt.set(0x0181, c);
                let alpha = match f {
                    Fill::Solid { alpha, .. } => *alpha,
                    _ => 1.0,
                };
                if alpha < 1.0 {
                    opt.set(0x0182, fixed(alpha.clamp(0.0, 1.0)));
                }
                opt.set(0x01BF, 0x0010_0010);
            }
            _ => opt.set(0x01BF, 0x0010_0000),
        }
    }

    fn line_props(&self, opt: &mut Opt, line: Option<&Line>, arrows: bool) {
        let Some(l) = line.filter(|l| l.width > 0.0 && colorref(&l.color).is_some()) else {
            opt.set(0x01FF, 0x0008_0000);
            return;
        };
        opt.set(0x01C0, colorref(&l.color).unwrap_or(0));
        if l.alpha < 1.0 {
            opt.set(0x01C1, fixed(l.alpha.clamp(0.0, 1.0)));
        }
        opt.set(0x01CB, emu(l.width));
        let d = l.dash.to_ascii_lowercase();
        let dash = if d.is_empty() || d == "solid" {
            0
        } else if d.contains("dashdot") {
            8
        } else if d.contains("lg") || d.contains("long") {
            7
        } else if d.contains("dash") {
            6
        } else if d.contains("dot") {
            5
        } else {
            0
        };
        if dash != 0 {
            opt.set(0x01CE, dash);
        }
        opt.set(0x01FF, if arrows { 0x0018_0018 } else { 0x0008_0008 });
    }

    fn shadow_props(&self, opt: &mut Opt, shadow: Option<&Shadow>) {
        let Some(s) = shadow else { return };
        opt.set(0x0201, colorref(&s.color).unwrap_or(0));
        opt.set(0x0204, fixed(s.alpha.clamp(0.0, 1.0)));
        opt.set(0x0205, util::pt_to_emu(s.dx) as i32 as u32);
        opt.set(0x0206, util::pt_to_emu(s.dy) as i32 as u32);
        opt.set(0x023F, 0x0002_0002);
    }

    // ───────────────────────── text

    /// The face, size and colour a text type uses when a run does not say.
    fn default_run(&self, text_type: u32) -> Run {
        let t = &self.pres.theme.fonts;
        let title = matches!(text_type, TX_TITLE | TX_CENTER_TITLE);
        let size = match text_type {
            TX_TITLE | TX_CENTER_TITLE => 44.0,
            TX_BODY | TX_CENTER_BODY => 28.0,
            TX_NOTES => 12.0,
            _ => 18.0,
        };
        let mut run = Run::new("", if title { &t.major_latin } else { &t.minor_latin }, size, &self.scheme[if title { 3 } else { 1 }]);
        run.font_ea = if title { t.major.clone() } else { t.minor.clone() };
        run
    }

    /// ClientTextbox: text header, the characters and their paragraph and character runs.
    fn text_box(&mut self, body: &TextBody, text_type: u32) -> Vec<u8> {
        let fallback = self.default_run(text_type);
        let empty = [Para::default()];
        let paras: &[Para] = if body.paragraphs.is_empty() { &empty } else { &body.paragraphs };
        let mut units: Vec<u16> = Vec::new();
        let mut pf: Vec<(u32, u16, Vec<u8>)> = Vec::new();
        let mut cf: Vec<(u32, Vec<u8>)> = Vec::new();
        let mut last_run: Option<Run> = None;
        let mut links: Vec<(String, usize, usize)> = Vec::new();
        for (i, p) in paras.iter().enumerate() {
            let start = units.len();
            let mut has_run = false;
            for r in &p.runs {
                let text: Vec<u16> = r.text.replace("\r\n", "\n").replace(['\n', '\r'], "\u{b}").encode_utf16().collect();
                if text.is_empty() {
                    continue;
                }
                if let Some(l) = &r.link {
                    links.push((l.clone(), units.len(), units.len() + text.len()));
                }
                units.extend_from_slice(&text);
                cf.push((text.len() as u32, self.char_props(r, &fallback)));
                last_run = Some(r.clone());
                has_run = true;
            }
            if i + 1 < paras.len() {
                units.push(0x0D);
            }
            // The paragraph mark (or the final one) belongs to the paragraph's last run.
            if has_run {
                if let Some(c) = cf.last_mut() {
                    c.0 += 1;
                }
            } else {
                let r = p.runs.first().cloned().or_else(|| last_run.clone()).unwrap_or_else(|| fallback.clone());
                cf.push((1, self.char_props(&r, &fallback)));
            }
            let count = (units.len() - start) as u32 + u32::from(i + 1 == paras.len());
            pf.push((count, p.level.min(4) as u16, self.para_props(p)));
        }
        let mut style = Buf::default();
        for (count, level, d) in &pf {
            style.u32(*count).u16(*level).bytes(d);
        }
        for (count, d) in &cf {
            style.u32(*count).bytes(d);
        }
        let mut header = Buf::default();
        header.u32(text_type);
        let chars: Vec<u8> = units.iter().flat_map(|u| u.to_le_bytes()).collect();
        let mut parts = vec![atom(0, 0, TEXT_HEADER, &header.0), atom(0, 0, TEXT_CHARS, &chars), atom(0, 0, STYLE_TEXT_PROP, &style.0)];
        for (link, from, to) in links {
            if let Some(info) = self.link(&link, false) {
                parts.push(info);
                let mut b = Buf::default();
                b.u32(from as u32).u32(to as u32);
                parts.push(atom(0, 0, TEXT_INTERACTIVE_INFO, &b.0));
            }
        }
        container(CLIENT_TEXTBOX, 0, &parts)
    }

    /// A paragraph's formatting (TextPFException).
    fn para_props(&mut self, p: &Para) -> Vec<u8> {
        let mut mask = 0x1 | 0x800 | 0x1000 | 0x2000 | 0x4000 | 0x100 | 0x400;
        let mut flags = 0u16;
        let (mut ch, mut font, mut size, mut color) = (None, None, None, None);
        if let Some(b) = p.bullet.as_ref().filter(|b| b.kind != "none") {
            flags |= 1;
            mask |= 0x80;
            ch = Some(if b.kind == "char" { b.char.encode_utf16().next().unwrap_or(0x2022) } else { 0x2022 });
            if let Some(f) = b.font.as_deref().filter(|f| !f.trim().is_empty()) {
                mask |= 0x2 | 0x10;
                flags |= 2;
                font = Some(self.font_ref(f));
            }
            if let Some(c) = b.color.as_deref().and_then(colorref) {
                mask |= 0x4 | 0x20;
                flags |= 4;
                color = Some(color_index(c));
            }
            if b.size > 0.0 && (b.size - 1.0).abs() > 0.001 {
                mask |= 0x8 | 0x40;
                flags |= 8;
                size = Some((b.size * 100.0).round().clamp(25.0, 400.0) as i16);
            }
        }
        let mut d = Buf::default();
        d.u32(mask).u16(flags);
        if let Some(c) = ch {
            d.u16(c);
        }
        if let Some(f) = font {
            d.u16(f);
        }
        if let Some(s) = size {
            d.i16(s);
        }
        if let Some(c) = color {
            d.u32(c);
        }
        let align = match p.align.as_str() {
            "center" | "ctr" => 1,
            "right" | "r" => 2,
            "justify" | "just" => 3,
            "distributed" => 4,
            _ => 0,
        };
        let spacing = if p.line_spacing > 0.0 { (p.line_spacing * 100.0).round().clamp(0.0, 13200.0) as i16 } else { 100 };
        let space = |v: f64| if v > 0.0 { -(mu(v).min(i32::from(i16::MAX)) as i16) } else { 0 };
        let clamp_mu = |v: f64| mu(v).clamp(0, 4032) as i16;
        d.u16(align).i16(spacing).i16(space(p.space_before)).i16(space(p.space_after));
        d.i16(clamp_mu(p.margin_left)).i16(clamp_mu(p.margin_left + p.indent));
        d.0
    }

    /// A run's formatting (TextCFException).
    fn char_props(&mut self, r: &Run, fallback: &Run) -> Vec<u8> {
        let mut mask = 0x10000 | 0x20000 | 0x40000;
        let style = u16::from(r.bold) | u16::from(r.italic) << 1 | u16::from(r.underline) << 2;
        mask |= u32::from(style);
        let face = if r.font.trim().is_empty() { fallback.font.clone() } else { r.font.clone() };
        let font = self.font_ref(&face);
        let ea = if r.font_ea.trim().is_empty() { fallback.font_ea.clone() } else { r.font_ea.clone() };
        let ea = (!ea.trim().is_empty()).then(|| self.font_ref(&ea));
        if ea.is_some() {
            mask |= 0x200000;
        }
        let size = if r.size > 0.0 { r.size } else { fallback.size };
        let color = colorref(&r.color).or_else(|| colorref(&fallback.color)).unwrap_or(0);
        let position = r.baseline.round().clamp(-100.0, 100.0) as i16;
        if position != 0 {
            mask |= 0x80000;
        }
        let mut d = Buf::default();
        d.u32(mask);
        if style != 0 {
            d.u16(style);
        }
        d.u16(font);
        if let Some(ea) = ea {
            d.u16(ea);
        }
        d.u16(size.round().clamp(1.0, 4000.0) as u16).u32(color_index(color));
        if position != 0 {
            d.i16(position);
        }
        d.0
    }

    // ───────────────────────── objects this format has no record for

    /// A text body of plain lines (text, level).
    fn plain_text(&self, lines: &[(String, u32)], size: f64, color: &str, align: &str, bullets: bool) -> TextBody {
        let font = &self.pres.theme.fonts.minor_latin;
        let paragraphs = lines
            .iter()
            .map(|(text, level)| {
                let mut p = Para { align: align.into(), level: *level, runs: vec![Run::new(text, font, size, color)], ..Default::default() };
                if bullets {
                    p.bullet = Some(Bullet::char("•"));
                    p.indent = -18.0;
                    p.margin_left = 18.0 + 36.0 * f64::from(*level);
                }
                p
            })
            .collect();
        TextBody { paragraphs, v_align: "middle".into(), ..Default::default() }
    }

    /// Tables, charts, diagrams without shapes, equations, media and zooms as plain shapes.
    fn lower(&self, el: &El) -> El {
        let c = &self.pres.theme.colors;
        let text = self.scheme[1].clone();
        let mut out = El { id: el.id.clone(), x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot, flip_h: el.flip_h, flip_v: el.flip_v, name: el.name.clone(), alt: el.alt.clone(), link: el.link.clone(), hover: el.hover.clone(), anim: el.anim.clone(), ..Default::default() };
        out.shape = Some("rect".into());
        match el.kind.as_str() {
            "table" => {
                out.kind = "group".into();
                out.children = el.table.as_ref().map(|t| self.table_cells(el, t)).unwrap_or_default();
            }
            "chart" => {
                let title = el.chart.as_ref().map(|c| if c.title.trim().is_empty() { "Chart".to_string() } else { c.title.clone() }).unwrap_or_else(|| "Chart".into());
                out.fill = Some(Fill::solid(&c.lt1));
                out.line = Some(Line::new("#bfbfbf", 0.75));
                out.text = Some(self.plain_text(&[(title, 0)], 18.0, &text, "center", false));
            }
            "object" => {
                let poster = el.media.as_ref().and_then(|m| m.poster.clone());
                if let Some(p) = poster.filter(|p| util::parse_data_url(p).is_some_and(|(_, b)| matches!(util::image_mime(&b, ""), "image/png" | "image/jpeg"))) {
                    out.kind = "image".into();
                    out.src = Some(p);
                } else {
                    out.line = Some(Line::new("#7f7f7f", 0.75));
                    out.text = Some(self.plain_text(&[(el.file.clone(), 0)], 14.0, &text, "center", false));
                }
            }
            "media" => {
                let info = el.media.clone().unwrap_or_default();
                let poster = info.poster.as_deref().filter(|p| util::parse_data_url(p).is_some_and(|(_, b)| matches!(util::image_mime(&b, ""), "image/png" | "image/jpeg")));
                if let Some(p) = poster {
                    out.kind = "image".into();
                    out.src = Some(p.to_string());
                } else {
                    let label = if info.kind == "audio" { "Audio" } else { "Video" };
                    out.fill = Some(Fill::solid(if info.kind == "audio" { &c.lt2 } else { "#000000" }));
                    out.line = Some(Line::new("#7f7f7f", 0.75));
                    let color = if info.kind == "audio" { text.clone() } else { "#ffffff".into() };
                    out.text = Some(self.plain_text(&[(format!("▶ {label}"), 0)], 18.0, &color, "center", false));
                }
            }
            "ink" => {
                out.kind = "group".into();
                out.ink = None;
                out.children = crate::ink::shapes(el);
            }
            "wordart" => return crate::odp::plain_art(el),
            "math" => {
                let m = el.math.clone().unwrap_or_default();
                out.kind = "text".into();
                let size = if m.size > 0.0 { m.size } else { 18.0 };
                let color = if util::rgb(&m.color).is_some() { m.color.clone() } else { text.clone() };
                out.text = Some(self.plain_text(&[(m.latex, 0)], size, &color, "center", false));
            }
            "zoom" => {
                let target = el.zoom.as_deref().and_then(|id| self.pres.slides.iter().position(|s| s.id == id));
                let label = target.map(|i| format!("Slide {}", i + 1)).unwrap_or_else(|| "Slide".into());
                out.fill = Some(Fill::solid(&c.lt2));
                out.line = Some(Line::new(&c.accent1, 1.5));
                out.text = Some(self.plain_text(&[(label, 0)], 18.0, &text, "center", false));
            }
            _ => {
                // A diagram without laid-out shapes: its outline as a bulleted list.
                out.kind = "text".into();
                let lines: Vec<(String, u32)> = el.diagram.as_ref().map(|d| d.nodes.iter().map(|n| (n.text.clone(), n.level.min(4))).collect()).unwrap_or_default();
                let lines = if lines.is_empty() { vec![(String::new(), 0)] } else { lines };
                out.text = Some(self.plain_text(&lines, 18.0, &text, "left", true));
            }
        }
        out
    }

    /// A table's cells as rectangles with their text (merged cells cover their span).
    fn table_cells(&self, el: &El, t: &Table) -> Vec<El> {
        let rows = t.rows.len();
        let cols = t.rows.iter().map(|r| r.len()).max().unwrap_or(0);
        if rows == 0 || cols == 0 {
            return Vec::new();
        }
        let widths: Vec<f64> = if t.col_widths.len() >= cols && t.col_widths.iter().any(|w| *w > 0.0) { t.col_widths.clone() } else { vec![el.w / cols as f64; cols] };
        let heights: Vec<f64> = if t.row_heights.len() >= rows && t.row_heights.iter().any(|h| *h > 0.0) { t.row_heights.clone() } else { vec![el.h / rows as f64; rows] };
        let c = &self.pres.theme.colors;
        let styled = t.style != "none";
        let mut out = Vec::new();
        let mut y = el.y;
        for (ri, row) in t.rows.iter().enumerate() {
            let mut x = el.x;
            for (ci, cell) in row.iter().enumerate() {
                let w: f64 = widths.iter().skip(ci).take(cell.grid_span.max(1) as usize).sum();
                let h: f64 = heights.iter().skip(ri).take(cell.row_span.max(1) as usize).sum();
                let cx = x;
                x += widths.get(ci).copied().unwrap_or(0.0);
                if cell.h_merge || cell.v_merge {
                    continue;
                }
                let header = t.first_row && ri == 0 && styled;
                let mut box_el = El::new("shape", cx, y, w, h);
                box_el.shape = Some("rect".into());
                box_el.fill = cell.fill.clone().or_else(|| {
                    if !styled {
                        None
                    } else if header {
                        Some(Fill::solid(&c.accent1))
                    } else if t.band_rows && (ri + usize::from(!t.first_row)) % 2 == 1 {
                        Some(Fill::solid(&util::mix(&c.accent1, "#ffffff", 0.8)))
                    } else {
                        Some(Fill::solid(&util::mix(&c.accent1, "#ffffff", 0.9)))
                    }
                });
                let border = cell.borders.as_ref().and_then(|b| b.t.clone().or_else(|| b.l.clone()).or_else(|| b.b.clone()).or_else(|| b.r.clone()));
                box_el.line = Some(border.unwrap_or_else(|| if styled { Line::new("#ffffff", 1.0) } else { Line::new("#000000", 0.75) }));
                let mut text = cell.text.clone();
                if header && cell.fill.is_none() {
                    for r in text.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()) {
                        r.color = "#ffffff".into();
                    }
                }
                box_el.text = Some(text);
                out.push(box_el);
            }
            y += heights.get(ri).copied().unwrap_or(0.0);
        }
        out
    }
}

/// A linear gradient between its first and last colour; false when the fill is none.
fn gradient(opt: &mut Opt, fill: &Fill) -> bool {
    let Fill::Gradient { stops, angle, radial } = fill else { return false };
    let (Some(a), Some(b)) = (stops.first(), stops.last()) else { return false };
    let (Some(ca), Some(cb)) = (colorref(&a.color), colorref(&b.color)) else { return false };
    if *radial {
        // From the centre outwards.
        opt.set(0x0180, 6);
        for id in [0x018D, 0x018E, 0x018F, 0x0190] {
            opt.set(id, fixed(0.5));
        }
    } else {
        opt.set(0x0180, 7);
        opt.set(0x018B, fixed(90.0 - angle));
    }
    opt.set(0x018C, 100);
    opt.set(0x0181, ca);
    opt.set(0x0183, cb);
    for (id, v) in [(0x0182, a.alpha), (0x0184, b.alpha)] {
        if v < 1.0 {
            opt.set(id, fixed(v.clamp(0.0, 1.0)));
        }
    }
    true
}

fn arrowhead(kind: &str) -> u32 {
    match kind {
        "triangle" => 1,
        "stealth" => 2,
        "diamond" => 3,
        "oval" => 4,
        "arrow" => 5,
        _ => 0,
    }
}
