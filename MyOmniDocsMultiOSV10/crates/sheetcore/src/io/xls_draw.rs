//! Drawing objects of BIFF8 workbooks: pictures, cell notes and charts (written as pictures of the chart).
//!
//! Writing: `globals` gives the MSODRAWINGGROUP record(s) of the workbook globals, `sheet_objects` the
//! MSODRAWING / OBJ / TXO records of a sheet (after its cells) and its NOTE records.
//! Reading: `read_blips` collects the pictures of the globals, `read_sheet_objects` puts a sheet's pictures and notes back.
//!
//! The drawing layer is the Office Drawing binary form: records with an 8-byte header (version and instance,
//! type, length); a version of 0xF marks a container. A sheet's drawing is one logical stream split over its
//! MSODRAWING records, one shape each, each followed by the shape's OBJ record (and, for a note, its TXO).

use crate::model::{Doc, Image, Note, Sheet};
use crate::util::{b64, unb64};

/// One record of a BIFF stream: (offset, record type, data).
pub(crate) type Rec<'a> = (usize, u16, &'a [u8]);

/// A picture of a chart made by the page, to be written in its place: (sheet, chart id, data URL).
pub type ChartPicture = (usize, String, String);

/// How a chart is written.
pub(crate) enum ChartForm<'a> {
    /// As a chart: its substream, from BOF to EOF.
    Records(Vec<u8>),
    /// As a picture of it (a data URL).
    Picture(&'a str),
    Nothing,
}

/// The objects of one sheet as records.
#[derive(Default)]
pub(crate) struct SheetObjects {
    /// MSODRAWING / OBJ / TXO (and CONTINUE) records, written after the cell table.
    pub drawing: Vec<u8>,
    /// NOTE records, written after the drawing.
    pub notes: Vec<u8>,
}

const MAX_REC: usize = 8224;
const XLS_ROWS: u32 = 65_536;
const XLS_COLS: u32 = 256;
const MSODRAWINGGROUP: u16 = 0x00EB;
const MSODRAWING: u16 = 0x00EC;
const OBJ: u16 = 0x005D;
const TXO: u16 = 0x01B6;
const CONTINUE: u16 = 0x003C;
const NOTE: u16 = 0x001C;

fn w16(v: &mut Vec<u8>, x: u16) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn w32(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn u16_at(b: &[u8], i: usize) -> u16 {
    b.get(i..i + 2).map_or(0, |s| u16::from_le_bytes([s[0], s[1]]))
}
fn u32_at(b: &[u8], i: usize) -> u32 {
    b.get(i..i + 4).map_or(0, |s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

/// A BIFF record; data longer than a record can hold goes on in CONTINUE records.
fn rec(out: &mut Vec<u8>, kind: u16, data: &[u8]) {
    let mut chunks = data.chunks(MAX_REC);
    let first = chunks.next().unwrap_or(&[]);
    w16(out, kind);
    w16(out, first.len() as u16);
    out.extend_from_slice(first);
    for c in chunks {
        w16(out, CONTINUE);
        w16(out, c.len() as u16);
        out.extend_from_slice(c);
    }
}

/// An Office Drawing record header.
fn art(out: &mut Vec<u8>, ver: u16, inst: u16, kind: u16, len: usize) {
    w16(out, ver | (inst << 4));
    w16(out, kind);
    w32(out, len as u32);
}

// ───────────────────────── the plan: which shapes each sheet has

/// A picture's bytes and its kind.
struct Pic {
    png: bool,
    data: Vec<u8>,
}

/// The rectangle of a shape in px, from the sheet's top-left corner.
#[derive(Clone, Copy)]
struct Area {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

enum Shape {
    /// A chart: its substream follows the shape's OBJ record.
    Chart { records: Vec<u8>, area: Area },
    /// A picture: its 1-based index in the drawing group's picture store.
    Picture { pib: u32, area: Area },
    Note { r: u32, c: u32, note: Note, area: Area },
}

pub(crate) struct Plan {
    /// The pictures of the whole workbook, in store order.
    pics: Vec<Pic>,
    /// Per sheet, its shapes.
    sheets: Vec<Vec<Shape>>,
}

fn picture_of(src: &str) -> Option<Pic> {
    let head = src.get(..40).unwrap_or(src).to_ascii_lowercase();
    let png = if head.starts_with("data:image/png") {
        true
    } else if head.starts_with("data:image/jpeg") || head.starts_with("data:image/jpg") {
        false
    } else {
        return None;
    };
    let data = unb64(src).ok()?;
    (!data.is_empty()).then_some(Pic { png, data })
}

/// Shapes beyond this many per sheet are left out (the shape ids of a drawing stay in a few clusters).
const MAX_SHAPES: usize = 8000;

/// The shapes of every sheet; `charts` says how each chart of each sheet is written.
pub(crate) fn plan(doc: &Doc, charts: &[Vec<ChartForm>]) -> Plan {
    let mut pics = Vec::new();
    let mut sheets = Vec::new();
    for (si, sheet) in doc.sheets.iter().enumerate() {
        let mut shapes = Vec::new();
        let mut add_picture = |shapes: &mut Vec<Shape>, src: &str, area: Area| {
            if let Some(p) = picture_of(src) {
                pics.push(p);
                shapes.push(Shape::Picture { pib: pics.len() as u32, area });
            }
        };
        for img in &sheet.images {
            add_picture(&mut shapes, &img.src, Area { x: img.x, y: img.y, w: img.w, h: img.h });
        }
        for (chart, form) in sheet.charts.iter().zip(charts.get(si).map_or(&[][..], |v| v)) {
            let area = Area { x: chart.x, y: chart.y, w: chart.w, h: chart.h };
            match form {
                ChartForm::Records(r) => shapes.push(Shape::Chart { records: r.clone(), area }),
                ChartForm::Picture(src) => add_picture(&mut shapes, src, area),
                ChartForm::Nothing => {}
            }
        }
        for (&(r, c), cell) in &sheet.cells {
            let Some(note) = &cell.note else { continue };
            if r >= XLS_ROWS || c >= XLS_COLS {
                continue;
            }
            // The box stands right of the cell, a little above it, like the spreadsheet programs put it.
            let x = col_left(sheet, c + 1) + 15.0;
            let y = (row_top(sheet, r) - 10.0).max(0.0);
            shapes.push(Shape::Note { r, c, note: note.clone(), area: Area { x, y, w: 144.0, h: 79.0 } });
        }
        shapes.truncate(MAX_SHAPES);
        sheets.push(shapes);
    }
    Plan { pics, sheets }
}

fn col_left(sheet: &Sheet, c: u32) -> f64 {
    (0..c).map(|i| sheet.col_width(i)).sum()
}
fn row_top(sheet: &Sheet, r: u32) -> f64 {
    // Sum the explicit heights and count the rest at the default height (rows can be many).
    let explicit: f64 = sheet.row_heights.range(..r).map(|(_, h)| *h).sum();
    let count = sheet.row_heights.range(..r).count() as f64;
    explicit + (r as f64 - count) * sheet.default_row_height
}

/// The cell and the offset in it (col offset in 1/1024 of the column, row offset in 1/256 of the row) at px (x, y).
fn anchor_point(sheet: &Sheet, x: f64, y: f64) -> (u16, u16, u16, u16) {
    let mut c = 0u32;
    let mut left = 0.0;
    while c < XLS_COLS - 1 && left + sheet.col_width(c) <= x {
        left += sheet.col_width(c);
        c += 1;
    }
    let cw = sheet.col_width(c).max(1.0);
    let dx = (((x - left) / cw) * 1024.0).round().clamp(0.0, 1023.0) as u16;
    let mut r = 0u32;
    let mut top = 0.0;
    while r < XLS_ROWS - 1 && top + sheet.row_height(r) <= y {
        top += sheet.row_height(r);
        r += 1;
    }
    let rh = sheet.row_height(r).max(1.0);
    let dy = (((y - top) / rh) * 256.0).round().clamp(0.0, 255.0) as u16;
    (c as u16, dx, r as u16, dy)
}

fn client_anchor(out: &mut Vec<u8>, sheet: &Sheet, a: Area) {
    let (c1, dx1, r1, dy1) = anchor_point(sheet, a.x.max(0.0), a.y.max(0.0));
    let (c2, dx2, r2, dy2) = anchor_point(sheet, (a.x + a.w.max(1.0)).max(0.0), (a.y + a.h.max(1.0)).max(0.0));
    art(out, 0, 0, 0xF010, 18);
    w16(out, 2); // moves with the cells, keeps its size
    for v in [c1, dx1, r1, dy1, c2, dx2, r2, dy2] {
        w16(out, v);
    }
}

// ───────────────────────── writing

/// The shape ids of drawing `dg` (1-based): one cluster of 1024 per 1024 shapes, numbered after the earlier drawings.
struct Ids {
    /// (drawing id, first shape id, shape count with the group shape).
    drawings: Vec<(u32, u32, u32)>,
}

fn ids(plan: &Plan) -> Ids {
    let mut drawings = Vec::new();
    let mut cluster = 1u32;
    let mut dg = 0u32;
    for shapes in &plan.sheets {
        if shapes.is_empty() {
            continue;
        }
        dg += 1;
        let count = shapes.len() as u32 + 1;
        drawings.push((dg, cluster * 1024, count));
        cluster += count.div_ceil(1024);
    }
    Ids { drawings }
}

/// A 16-byte id for a picture (a simple hash of its bytes).
fn uid(data: &[u8]) -> [u8; 16] {
    let mut h: [u64; 2] = [0xcbf2_9ce4_8422_2325, 0x8422_2325_cbf2_9ce4];
    for (i, &b) in data.iter().enumerate() {
        let k = i & 1;
        h[k] ^= b as u64;
        h[k] = h[k].wrapping_mul(0x0000_0100_0000_01B3);
    }
    let mut out = [0u8; 16];
    out[..8].copy_from_slice(&h[0].to_le_bytes());
    out[8..].copy_from_slice(&(h[1] ^ data.len() as u64).to_le_bytes());
    out
}

/// MSODRAWINGGROUP record(s) for the workbook globals (empty when no sheet has a drawing).
pub(crate) fn globals(plan: &Plan) -> Vec<u8> {
    let ids = ids(plan);
    if ids.drawings.is_empty() {
        return Vec::new();
    }
    // FDGG and one FIDCL per cluster.
    let mut clusters: Vec<(u32, u32)> = Vec::new();
    let mut spid_max = 0;
    let mut saved = 0;
    for &(dg, first, count) in &ids.drawings {
        let mut left = count;
        while left > 0 {
            let used = left.min(1024);
            clusters.push((dg, used));
            left -= used;
        }
        spid_max = spid_max.max(first + count);
        saved += count;
    }
    let mut fdgg = Vec::new();
    w32(&mut fdgg, spid_max);
    w32(&mut fdgg, clusters.len() as u32 + 1);
    w32(&mut fdgg, saved);
    w32(&mut fdgg, ids.drawings.len() as u32);
    for (dg, used) in &clusters {
        w32(&mut fdgg, *dg);
        w32(&mut fdgg, *used);
    }
    // The picture store.
    let mut store = Vec::new();
    for p in &plan.pics {
        let id = uid(&p.data);
        let mut blip = Vec::new();
        let blip_len = 17 + p.data.len();
        art(&mut blip, 0, if p.png { 0x6E0 } else { 0x46A }, if p.png { 0xF01E } else { 0xF01D }, blip_len);
        blip.extend_from_slice(&id);
        blip.push(0xFF);
        blip.extend_from_slice(&p.data);
        let bt = if p.png { 6u8 } else { 5u8 };
        art(&mut store, 2, bt as u16, 0xF007, 36 + blip.len());
        store.push(bt);
        store.push(bt);
        store.extend_from_slice(&id);
        w16(&mut store, 0xFF);
        w32(&mut store, blip.len() as u32);
        w32(&mut store, 1); // references
        w32(&mut store, 0); // offset in a delay stream: none, the picture follows
        store.extend_from_slice(&[0, 0, 0, 0]);
        store.extend_from_slice(&blip);
    }
    // Default shape properties: fill and line colours of new shapes.
    let mut opt = Vec::new();
    for (id, v) in [(0x00BFu16, 0x0008_0008u32), (0x0181, 0x0800_0041), (0x01C0, 0x0800_0040)] {
        w16(&mut opt, id);
        w32(&mut opt, v);
    }
    let mut inner = Vec::new();
    art(&mut inner, 0, 0, 0xF006, fdgg.len());
    inner.extend_from_slice(&fdgg);
    if !plan.pics.is_empty() {
        art(&mut inner, 0xF, plan.pics.len() as u16, 0xF001, store.len());
        inner.extend_from_slice(&store);
    }
    art(&mut inner, 3, 3, 0xF00B, opt.len());
    inner.extend_from_slice(&opt);
    let mut dgg = Vec::new();
    art(&mut dgg, 0xF, 0, 0xF000, inner.len());
    dgg.extend_from_slice(&inner);
    let mut out = Vec::new();
    rec(&mut out, MSODRAWINGGROUP, &dgg);
    out
}

fn fopt(props: &[(u16, u32)]) -> Vec<u8> {
    let mut out = Vec::new();
    art(&mut out, 3, props.len() as u16, 0xF00B, props.len() * 6);
    for (id, v) in props {
        w16(&mut out, *id);
        w32(&mut out, *v);
    }
    out
}

/// The drawing and note records of sheet `si`.
pub(crate) fn sheet_objects(doc: &Doc, si: usize, plan: &Plan) -> SheetObjects {
    let ids = ids(plan);
    let mut objects = SheetObjects::default();
    let Some(shapes) = plan.sheets.get(si).filter(|s| !s.is_empty()) else { return objects };
    let sheet = &doc.sheets[si];
    let dg_index = plan.sheets[..si].iter().filter(|s| !s.is_empty()).count();
    let (dg, first, count) = ids.drawings[dg_index];
    // Each shape: the part of the stream before its OBJ, and (for notes) the text box part after it.
    struct Part {
        main: Vec<u8>,
        textbox: bool,
    }
    let mut parts = Vec::new();
    for (k, shape) in shapes.iter().enumerate() {
        let spid = first + 1 + k as u32;
        let mut body = Vec::new();
        let textbox;
        match shape {
            Shape::Picture { pib, area } => {
                textbox = false;
                art(&mut body, 2, 75, 0xF00A, 8);
                w32(&mut body, spid);
                w32(&mut body, 0x0A00);
                body.extend_from_slice(&fopt(&[(0x4104, *pib), (0x00BF, 0x0001_0000), (0x03BF, 0x0008_0000)]));
                client_anchor(&mut body, sheet, *area);
            }
            Shape::Chart { area, .. } => {
                textbox = false;
                art(&mut body, 2, 201, 0xF00A, 8);
                w32(&mut body, spid);
                w32(&mut body, 0x0A00);
                body.extend_from_slice(&fopt(&[
                    (0x007F, 0x0104_0104), // no rotation, locked against grouping
                    (0x00BF, 0x0008_0008),
                    (0x0181, 0x0800_004E),
                    (0x0183, 0x0800_004D),
                    (0x01BF, 0x0011_0010),
                    (0x01C0, 0x0800_004D),
                    (0x01FF, 0x0008_0008),
                    (0x023F, 0x0002_0000),
                    (0x03BF, 0x0008_0000),
                ]));
                client_anchor(&mut body, sheet, *area);
            }
            Shape::Note { area, .. } => {
                textbox = true;
                art(&mut body, 2, 202, 0xF00A, 8);
                w32(&mut body, spid);
                w32(&mut body, 0x0A00);
                body.extend_from_slice(&fopt(&[
                    (0x0080, 0),
                    (0x008B, 2),
                    (0x00BF, 0x0008_0008),
                    (0x0158, 0),
                    (0x0181, 0x0800_0050),
                    (0x0183, 0x0800_0050),
                    (0x01BF, 0x0010_0010),
                    (0x023F, 0x0003_0003),
                    (0x03BF, 0x0002_0002), // hidden until the cell is pointed at
                ]));
                client_anchor(&mut body, sheet, *area);
            }
        }
        art(&mut body, 0, 0, 0xF011, 0);
        let sp_len = body.len() + if textbox { 8 } else { 0 };
        let mut main = Vec::new();
        art(&mut main, 0xF, 0, 0xF004, sp_len);
        main.extend_from_slice(&body);
        parts.push(Part { main, textbox });
    }
    // The group shape and the containers around everything.
    let mut group = Vec::new();
    let mut gbody = Vec::new();
    art(&mut gbody, 1, 0, 0xF009, 16);
    gbody.extend_from_slice(&[0; 16]);
    art(&mut gbody, 2, 0, 0xF00A, 8);
    w32(&mut gbody, first);
    w32(&mut gbody, 0x0005);
    art(&mut group, 0xF, 0, 0xF004, gbody.len());
    group.extend_from_slice(&gbody);
    let spgr_len = group.len() + parts.iter().map(|p| p.main.len() + if p.textbox { 8 } else { 0 }).sum::<usize>();
    let mut head = Vec::new();
    art(&mut head, 0xF, 0, 0xF002, 16 + 8 + spgr_len);
    art(&mut head, 0, dg as u16, 0xF008, 8);
    w32(&mut head, count);
    w32(&mut head, first + count - 1);
    art(&mut head, 0xF, 0, 0xF003, spgr_len);
    head.extend_from_slice(&group);
    let out = &mut objects.drawing;
    for (k, (shape, part)) in shapes.iter().zip(parts).enumerate() {
        let obj_id = (k + 1) as u16;
        let mut data = if k == 0 { std::mem::take(&mut head) } else { Vec::new() };
        data.extend_from_slice(&part.main);
        rec(out, MSODRAWING, &data);
        let mut obj = Vec::new();
        match shape {
            Shape::Picture { .. } => {
                w16(&mut obj, 0x15);
                w16(&mut obj, 0x12);
                w16(&mut obj, 8);
                w16(&mut obj, obj_id);
                w16(&mut obj, 0x6011);
                obj.extend_from_slice(&[0; 12]);
                w16(&mut obj, 0x07); // clipboard format: unspecified
                w16(&mut obj, 2);
                w16(&mut obj, 0xFFFF);
                w16(&mut obj, 0x08); // picture flags: automatic
                w16(&mut obj, 2);
                w16(&mut obj, 0x0001);
                w32(&mut obj, 0);
                rec(out, OBJ, &obj);
            }
            Shape::Chart { records, .. } => {
                w16(&mut obj, 0x15);
                w16(&mut obj, 0x12);
                w16(&mut obj, 5);
                w16(&mut obj, obj_id);
                w16(&mut obj, 0x6011);
                obj.extend_from_slice(&[0; 12]);
                w32(&mut obj, 0);
                rec(out, OBJ, &obj);
                out.extend_from_slice(records);
            }
            Shape::Note { r, c, note, .. } => {
                w16(&mut obj, 0x15);
                w16(&mut obj, 0x12);
                w16(&mut obj, 0x19);
                w16(&mut obj, obj_id);
                w16(&mut obj, 0x4011);
                obj.extend_from_slice(&[0; 12]);
                w16(&mut obj, 0x0D); // note data
                w16(&mut obj, 0x16);
                obj.extend_from_slice(&uid(format!("{r}:{c}:{}", note.text).as_bytes()));
                w16(&mut obj, 0);
                w32(&mut obj, 0);
                w32(&mut obj, 0);
                rec(out, OBJ, &obj);
                // The text box part of the shape, then the text.
                let mut tb = Vec::new();
                art(&mut tb, 0, 0, 0xF00D, 0);
                rec(out, MSODRAWING, &tb);
                write_txo(out, &note.text);
                // NOTE record.
                let n = &mut objects.notes;
                let mut d = Vec::new();
                w16(&mut d, *r as u16);
                w16(&mut d, *c as u16);
                w16(&mut d, 0);
                w16(&mut d, obj_id);
                let author: Vec<u16> = note.author.encode_utf16().take(255).collect();
                w16(&mut d, author.len() as u16);
                d.push(1);
                for u in &author {
                    w16(&mut d, *u);
                }
                d.push(0);
                rec(n, NOTE, &d);
            }
        }
    }
    objects
}

/// A TXO record and its text and formatting runs in CONTINUE records.
fn write_txo(out: &mut Vec<u8>, text: &str) {
    let units: Vec<u16> = text.replace("\r\n", "\n").encode_utf16().take(32767).collect();
    let mut d = Vec::new();
    w16(&mut d, 0x0212); // left, top, locked text
    w16(&mut d, 0);
    d.extend_from_slice(&[0; 6]);
    w16(&mut d, units.len() as u16);
    w16(&mut d, if units.is_empty() { 0 } else { 16 });
    w32(&mut d, 0);
    w16(out, TXO);
    w16(out, d.len() as u16);
    out.extend_from_slice(&d);
    if units.is_empty() {
        return;
    }
    // Each text CONTINUE starts with its own flag byte: 1 = 16-bit characters.
    for chunk in units.chunks((MAX_REC - 1) / 2) {
        let mut c = vec![1u8];
        for u in chunk {
            w16(&mut c, *u);
        }
        w16(out, CONTINUE);
        w16(out, c.len() as u16);
        out.extend_from_slice(&c);
    }
    let mut runs = Vec::new();
    for ich in [0u16, units.len() as u16] {
        w16(&mut runs, ich);
        w16(&mut runs, 0);
        w32(&mut runs, 0);
    }
    w16(out, CONTINUE);
    w16(out, runs.len() as u16);
    out.extend_from_slice(&runs);
}

// ───────────────────────── reading

/// A picture stored in the workbook's drawing group, in BLIP store order.
#[derive(Clone, Debug, Default)]
pub(crate) struct Blip {
    pub mime: &'static str,
    pub data: Vec<u8>,
}

/// Walks the Office Drawing records of `b`, calling `f(kind, inst, body)` for each atom (containers are entered).
fn walk(b: &[u8], f: &mut dyn FnMut(u16, u16, &[u8])) {
    let mut i = 0;
    while i + 8 <= b.len() {
        let vi = u16_at(b, i);
        let kind = u16_at(b, i + 2);
        let len = u32_at(b, i + 4) as usize;
        let end = (i + 8).saturating_add(len).min(b.len());
        let body = &b[i + 8..end];
        if vi & 0xF == 0xF {
            f(kind, vi >> 4, &[]);
            walk(body, f);
        } else {
            f(kind, vi >> 4, body);
        }
        i = end;
    }
}

/// The pictures of the globals' MSODRAWINGGROUP records.
pub(crate) fn read_blips(globals: &[Rec]) -> Vec<Blip> {
    let mut stream = Vec::new();
    let mut in_group = false;
    for &(_, t, d) in globals {
        match t {
            MSODRAWINGGROUP => {
                in_group = true;
                stream.extend_from_slice(d);
            }
            CONTINUE if in_group => stream.extend_from_slice(d),
            _ => in_group = false,
        }
    }
    let mut out = Vec::new();
    // Each FBSE is an atom (version 2), with its picture inside the 36-byte header's tail.
    walk(&stream, &mut |kind, _inst, body| {
        if kind != 0xF007 {
            return;
        }
        let mut blip = Blip::default();
        if body.len() > 36 + 8 {
            let b = &body[36..];
            let inst = u16_at(b, 0) >> 4;
            let bkind = u16_at(b, 2);
            let len = (u32_at(b, 4) as usize).min(b.len() - 8);
            let data = &b[8..8 + len];
            let two_uids = matches!(inst, 0x6E1 | 0x46B | 0x6E3 | 0x6E5);
            let skip = if two_uids { 33 } else { 17 };
            match bkind {
                0xF01E if data.len() > skip => blip = Blip { mime: "image/png", data: data[skip..].to_vec() },
                0xF01D | 0xF02A if data.len() > skip => blip = Blip { mime: "image/jpeg", data: data[skip..].to_vec() },
                _ => {}
            }
        }
        out.push(blip);
    });
    out
}

/// One shape of a sheet drawing as read.
#[derive(Default)]
struct ReadShape {
    group: bool,
    /// Has an OBJ record.
    client: bool,
    pib: u32,
    anchor: Option<[u16; 8]>,
}

fn anchor_px(sheet: &Sheet, a: [u16; 8]) -> (f64, f64, f64, f64) {
    let x_of = |c: u16, dx: u16| col_left(sheet, c as u32) + sheet.col_width(c as u32) * (dx.min(1024) as f64 / 1024.0);
    let y_of = |r: u16, dy: u16| row_top(sheet, r as u32) + sheet.row_height(r as u32) * (dy.min(256) as f64 / 256.0);
    let (x1, y1, x2, y2) = (x_of(a[0], a[1]), y_of(a[2], a[3]), x_of(a[4], a[5]), y_of(a[6], a[7]));
    (x1.round(), y1.round(), (x2 - x1).max(1.0).round(), (y2 - y1).max(1.0).round())
}

/// Reads the pictures and notes of a sheet into `sheet`; gives the charts back: their place in px and the records
/// of their substreams. `recs` are the sheet's records between its BOF and its EOF.
pub(crate) fn read_sheet_objects<'a, 'r>(recs: &'r [Rec<'a>], blips: &[Blip], sheet: &mut Sheet) -> Vec<([f64; 4], &'r [Rec<'a>])> {
    let mut stream = Vec::new();
    let mut texts: std::collections::HashMap<u16, String> = std::collections::HashMap::new();
    let mut notes: Vec<(u32, u32, u16, String)> = Vec::new();
    let mut last_obj: Option<u16> = None;
    // The OBJ records in order: whether each is a chart, and the records of the chart.
    let mut objects: Vec<(bool, Option<&'r [Rec<'a>]>)> = Vec::new();
    let mut k = 0;
    while k < recs.len() {
        let (_, t, d) = recs[k];
        k += 1;
        match t {
            0x0809 => {
                // A chart in the sheet has its own records up to its EOF.
                let start = k;
                while k < recs.len() && recs[k].1 != 0x000A {
                    k += 1;
                }
                if let Some(o) = objects.last_mut().filter(|o| o.0 && o.1.is_none()) {
                    o.1 = Some(&recs[start..k]);
                }
                k += 1;
            }
            MSODRAWING => {
                stream.extend_from_slice(d);
                while k < recs.len() && recs[k].1 == CONTINUE {
                    stream.extend_from_slice(recs[k].2);
                    k += 1;
                }
            }
            OBJ => {
                // The first sub-record is the common data: type, then id.
                last_obj = (u16_at(d, 0) == 0x15).then(|| u16_at(d, 6));
                objects.push((u16_at(d, 0) == 0x15 && u16_at(d, 4) == 5, None));
            }
            TXO => {
                let cch = u16_at(d, 10) as usize;
                let mut units: Vec<u16> = Vec::with_capacity(cch);
                while units.len() < cch && k < recs.len() && recs[k].1 == CONTINUE {
                    let c = recs[k].2;
                    k += 1;
                    let Some((&flag, rest)) = c.split_first() else { continue };
                    if flag & 1 != 0 {
                        units.extend(rest.chunks_exact(2).map(|p| u16::from_le_bytes([p[0], p[1]])));
                    } else {
                        units.extend(rest.iter().map(|&b| b as u16));
                    }
                }
                units.truncate(cch);
                // The formatting runs.
                while k < recs.len() && recs[k].1 == CONTINUE {
                    k += 1;
                }
                if let Some(id) = last_obj {
                    texts.insert(id, String::from_utf16_lossy(&units).replace('\r', ""));
                }
            }
            NOTE => {
                let (r, c, id) = (u16_at(d, 0) as u32, u16_at(d, 2) as u32, u16_at(d, 6));
                let n = u16_at(d, 8) as usize;
                let author = if d.get(10).copied().unwrap_or(0) & 1 != 0 {
                    let units: Vec<u16> = d.get(11..11 + n * 2).unwrap_or(&[]).chunks_exact(2).map(|p| u16::from_le_bytes([p[0], p[1]])).collect();
                    String::from_utf16_lossy(&units)
                } else {
                    d.get(11..11 + n).unwrap_or(&[]).iter().map(|&b| b as char).collect()
                };
                notes.push((r, c, id, author));
            }
            _ => {}
        }
    }
    // Pictures: every shape with a picture reference and an anchor.
    let mut shapes: Vec<ReadShape> = Vec::new();
    walk(&stream, &mut |kind, _inst, body| match kind {
        0xF004 => shapes.push(ReadShape::default()),
        0xF00A => {
            if let Some(s) = shapes.last_mut() {
                s.group = u32_at(body, 4) & 0x1 != 0;
            }
        }
        0xF00B => {
            if let Some(s) = shapes.last_mut() {
                for p in body.chunks_exact(6) {
                    if u16_at(p, 0) & 0x3FFF == 0x0104 {
                        s.pib = u32_at(p, 2);
                    }
                }
            }
        }
        0xF011 => {
            if let Some(s) = shapes.last_mut() {
                s.client = true;
            }
        }
        0xF010 if body.len() >= 18 => {
            if let Some(s) = shapes.last_mut() {
                let mut a = [0u16; 8];
                for (i, v) in a.iter_mut().enumerate() {
                    *v = u16_at(body, 2 + i * 2);
                }
                s.anchor = Some(a);
            }
        }
        _ => {}
    });
    let mut n = sheet.images.len();
    let mut objects = objects.into_iter();
    let mut charts = Vec::new();
    for s in shapes {
        let object = if s.client { objects.next() } else { None };
        if let (Some((true, Some(recs))), Some(a)) = (object, s.anchor) {
            let (x, y, w, h) = anchor_px(sheet, a);
            charts.push(([x, y, w, h], recs));
            continue;
        }
        let (Some(a), false) = (s.anchor, s.group) else { continue };
        let Some(blip) = (s.pib as usize).checked_sub(1).and_then(|i| blips.get(i)) else { continue };
        if blip.mime.is_empty() {
            continue;
        }
        let (x, y, w, h) = anchor_px(sheet, a);
        n += 1;
        sheet.images.push(Image { id: format!("i{n}"), x, y, w, h, src: format!("data:{};base64,{}", blip.mime, b64(&blip.data)), extra: Default::default() });
    }
    for (r, c, id, author) in notes {
        let text = texts.get(&id).cloned().unwrap_or_default();
        sheet.cell_mut(r, c).note = Some(Note { author, text });
    }
    charts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbook::Workbook;
    use std::sync::Arc;

    /// A valid PNG of w × h pixels (stored, not compressed: its size grows with the area).
    fn png(w: u32, h: u32) -> Vec<u8> {
        fn crc(data: &[u8]) -> u32 {
            let mut c = 0xFFFF_FFFFu32;
            for &b in data {
                c ^= b as u32;
                for _ in 0..8 {
                    c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
                }
            }
            !c
        }
        fn chunk(out: &mut Vec<u8>, kind: &[u8], data: &[u8]) {
            out.extend_from_slice(&(data.len() as u32).to_be_bytes());
            let mut body = kind.to_vec();
            body.extend_from_slice(data);
            out.extend_from_slice(&body);
            out.extend_from_slice(&crc(&body).to_be_bytes());
        }
        let mut raw = Vec::new();
        for y in 0..h {
            raw.push(0);
            for x in 0..w {
                raw.extend_from_slice(&[(x * 7) as u8, (y * 3) as u8, (x ^ y) as u8]);
            }
        }
        let mut z = vec![0x78, 0x01];
        let blocks: Vec<&[u8]> = raw.chunks(65535).collect();
        for (i, b) in blocks.iter().enumerate() {
            z.push((i + 1 == blocks.len()) as u8);
            z.extend_from_slice(&(b.len() as u16).to_le_bytes());
            z.extend_from_slice(&(!(b.len() as u16)).to_le_bytes());
            z.extend_from_slice(b);
        }
        let (mut a, mut b) = (1u32, 0u32);
        for &x in &raw {
            a = (a + x as u32) % 65521;
            b = (b + a) % 65521;
        }
        z.extend_from_slice(&((b << 16) | a).to_be_bytes());
        let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&w.to_be_bytes());
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
        chunk(&mut out, b"IHDR", &ihdr);
        chunk(&mut out, b"IDAT", &z);
        chunk(&mut out, b"IEND", &[]);
        out
    }

    fn url(bytes: &[u8]) -> String {
        format!("data:image/png;base64,{}", b64(bytes))
    }

    fn book(big: bool) -> Workbook {
        let mut wb = Workbook::new("en");
        wb.doc.sheets.push(Arc::new(Sheet::new("Sheet2")));
        wb.set_input(0, 0, 0, "1").unwrap();
        wb.set_input(1, 0, 0, "2").unwrap();
        {
            let s = wb.doc.sheet_mut(0);
            s.col_widths.insert(1, 120.0);
            s.images.push(Image { id: "i1".into(), x: 100.0, y: 50.0, w: 64.0, h: 32.0, src: url(&png(4, 3)), extra: Default::default() });
            s.cell_mut(1, 1).note = Some(Note { author: "Kim".into(), text: "첫 메모\n두 번째 줄".into() });
            s.cell_mut(4, 2).note = Some(Note { author: "검토자".into(), text: "check this".into() });
        }
        {
            let s = wb.doc.sheet_mut(1);
            let (w, h) = if big { (120, 60) } else { (2, 2) };
            s.images.push(Image { id: "i1".into(), x: 0.0, y: 0.0, w: 200.0, h: 100.0, src: url(&png(w, h)), extra: Default::default() });
            s.cell_mut(0, 0).note = Some(Note { author: String::new(), text: "B".repeat(5000) });
            s.charts.push(crate::model::Chart { id: "c1".into(), x: 300.0, y: 20.0, w: 160.0, h: 90.0, ..Default::default() });
        }
        wb
    }

    fn read_back(bytes: &[u8]) -> Vec<Sheet> {
        let stream = crate::io::xls_lite::cfb_stream(bytes, &["Workbook", "Book"]).unwrap();
        let recs = crate::io::xls_lite::records(&stream);
        let eof = recs.iter().position(|r| r.1 == 0x000A).unwrap();
        let blips = read_blips(&recs[..=eof]);
        let mut out = Vec::new();
        let mut i = eof + 1;
        while i < recs.len() {
            assert_eq!(recs[i].1, 0x0809);
            let start = i + 1;
            let mut depth = 0;
            loop {
                i += 1;
                match recs[i].1 {
                    0x0809 => depth += 1,
                    0x000A if depth == 0 => break,
                    0x000A => depth -= 1,
                    _ => {}
                }
            }
            let mut sheet = Sheet::new("x");
            if out.is_empty() {
                sheet.col_widths.insert(1, 120.0);
            }
            read_sheet_objects(&recs[start..i], &blips, &mut sheet);
            out.push(sheet);
            i += 1;
        }
        out
    }

    #[test]
    fn pictures_and_notes_round_trip() {
        let wb = book(false);
        let chart_png = url(&png(5, 5));
        let bytes = crate::io::xls_write::write_with(&wb, &[(1, "c1".into(), chart_png.clone())]).unwrap();
        let sheets = read_back(&bytes);
        assert_eq!(sheets.len(), 2);
        let a = &sheets[0];
        assert_eq!(a.images.len(), 1);
        let img = &a.images[0];
        assert_eq!(img.src, wb.doc.sheets[0].images[0].src);
        assert!((img.x - 100.0).abs() <= 1.0 && (img.y - 50.0).abs() <= 1.0, "{img:?}");
        assert!((img.w - 64.0).abs() <= 1.0 && (img.h - 32.0).abs() <= 1.0, "{img:?}");
        assert_eq!(a.cells[&(1, 1)].note, Some(Note { author: "Kim".into(), text: "첫 메모\n두 번째 줄".into() }));
        assert_eq!(a.cells[&(4, 2)].note.as_ref().unwrap().author, "검토자");
        let b = &sheets[1];
        assert_eq!(b.images.len(), 2, "the picture and the chart's picture");
        assert_eq!(b.images[1].src, chart_png);
        assert!((b.images[1].x - 300.0).abs() <= 1.0 && (b.images[1].w - 160.0).abs() <= 1.0);
        assert_eq!(b.cells[&(0, 0)].note.as_ref().unwrap().text, "B".repeat(5000));
        // The other readers still read the file.
        assert!(crate::io::xls_lite::read(&bytes).is_ok());
        #[cfg(not(target_arch = "wasm32"))]
        {
            let back = crate::io::xls::read(&bytes).unwrap();
            assert_eq!(back.doc.sheets.len(), 2);
            assert_eq!(back.doc.sheets[0].value(0, 0), &crate::value::Value::Num(1.0));
        }
    }

    #[test]
    fn a_large_picture_goes_on_in_continue_records() {
        let wb = book(true);
        let src = wb.doc.sheets[1].images[0].src.clone();
        assert!(unb64(&src).unwrap().len() > MAX_REC * 2);
        let bytes = crate::io::xls_write::write(&wb).unwrap();
        let stream = crate::io::xls_lite::cfb_stream(&bytes, &["Workbook"]).unwrap();
        let recs = crate::io::xls_lite::records(&stream);
        let g = recs.iter().position(|r| r.1 == MSODRAWINGGROUP).unwrap();
        assert_eq!(recs[g + 1].1, CONTINUE);
        let sheets = read_back(&bytes);
        assert_eq!(sheets[1].images[0].src, src);
        assert!(crate::io::xls_lite::read(&bytes).is_ok());
        #[cfg(not(target_arch = "wasm32"))]
        assert!(crate::io::xls::read(&bytes).is_ok());
    }

    #[test]
    fn no_objects_no_records() {
        let wb = Workbook::new("en");
        let p = plan(&wb.doc, &[]);
        assert!(globals(&p).is_empty());
        let o = sheet_objects(&wb.doc, 0, &p);
        assert!(o.drawing.is_empty() && o.notes.is_empty());
    }
}
