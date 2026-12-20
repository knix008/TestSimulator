//! Drawing objects of BIFF8 workbooks: pictures, shapes, form controls, cell notes and charts (the kinds BIFF8 lacks
//! as pictures of the chart).
//!
//! Writing: a `Plan` holds the objects of every sheet (`xls_write/shapes.rs` and `xls_write/controls.rs` make those of
//! shapes and form controls); `globals` gives the MSODRAWINGGROUP record(s) of the workbook globals, `sheet_objects`
//! the MSODRAWING / OBJ / TXO records of a sheet (after its cells) and its NOTE records.
//! Reading: `read_blips` collects the pictures of the globals; `xls_read/objects.rs` reads the sheets' drawings.
//!
//! The drawing layer is the Office Drawing binary form: records with an 8-byte header (version and instance,
//! type, length); a version of 0xF marks a container. A sheet's drawing is one logical stream split over its
//! MSODRAWING records, one shape each, each followed by the shape's OBJ record (and, for a note, its TXO).

use crate::model::{Doc, Note, Sheet};
use crate::shapes::{Axis, Grid};
use std::collections::HashMap;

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

// ───────────────────────── the plan: which objects each sheet has

/// A picture's bytes and its kind.
struct Pic {
    /// What the store calls it, the kind of its record and of that record.
    form: (u8, u16, u16),
    data: Vec<u8>,
}

/// The rectangle of an object in px, from the sheet's top-left corner.
#[derive(Clone, Copy, Default)]
pub(crate) struct Area {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// How an object follows the cells (the first field of its anchor).
pub(crate) fn hold_of(anchor: &str) -> u16 {
    match anchor {
        "" => 0,
        "absolute" => 3,
        _ => 2,
    }
}

/// Properties of a shape: simple values, and longer ones whose data follows the list.
#[derive(Default, Clone)]
pub(crate) struct Props(Vec<(u16, u32, Vec<u8>)>);

impl Props {
    pub fn of(list: &[(u16, u32)]) -> Props {
        Props(list.iter().map(|&(id, v)| (id, v, Vec::new())).collect())
    }
    pub fn set(&mut self, id: u16, v: u32) {
        self.0.retain(|p| p.0 & 0x3FFF != id & 0x3FFF);
        self.0.push((id, v, Vec::new()));
    }
    pub fn data(&mut self, id: u16, d: Vec<u8>) {
        self.0.retain(|p| p.0 & 0x3FFF != id & 0x3FFF);
        self.0.push((id | 0xC000, d.len() as u32, d));
    }
    pub fn text(&mut self, id: u16, s: &str) {
        if !s.is_empty() {
            self.data(id, s.encode_utf16().chain([0]).flat_map(|u| u.to_le_bytes()).collect());
        }
    }
    fn write(&self, out: &mut Vec<u8>) {
        let mut list: Vec<_> = self.0.iter().collect();
        list.sort_by_key(|p| p.0 & 0x3FFF);
        art(out, 3, list.len() as u16, 0xF00B, list.iter().map(|p| 6 + p.2.len()).sum());
        for (id, v, _) in &list {
            w16(out, *id);
            w32(out, *v);
        }
        for (_, _, d) in list {
            out.extend_from_slice(d);
        }
    }
}

/// Where an object stands.
pub(crate) enum Place {
    /// Over the cells; the number says how it follows them (`hold_of`).
    Cells(Area, u16),
    /// In a group, in the group's own units: left, top, right, bottom.
    Group([i32; 4]),
}

/// An object of a sheet: its shape and the records that belong to it.
pub(crate) struct Object {
    pub spt: u16,
    /// Shape flags beyond those every shape has (mirrored).
    pub flags: u32,
    pub props: Props,
    pub place: Place,
    /// The object type and the flags of its OBJ record.
    pub ot: u16,
    pub grbit: u16,
    pub id: u16,
    /// The OBJ record after its common part.
    pub data: Vec<u8>,
    /// The tokens of the macro a press runs.
    pub action: Vec<u8>,
    /// TXO and its CONTINUE records.
    pub text: Option<Vec<u8>>,
    /// A chart's substream.
    pub after: Vec<u8>,
    /// The NOTE record's cell and author.
    pub note: Option<(u16, u16, String)>,
    /// A group's units and what is in it.
    pub group: Option<([i32; 4], Vec<Object>)>,
    /// The id connectors know it by, and what it connects: (id, side) at its start and end.
    pub key: String,
    /// The places on its outline that stand for its top, left, bottom and right.
    pub sites: [u32; 4],
    pub conn: [Option<(String, u32)>; 2],
}

/// The usual OBJ flags: locked, printed and two the programs always set.
pub(crate) const OBJ_USUAL: u16 = 0x6011;
/// The end of an OBJ record.
pub(crate) const OBJ_END: [u8; 4] = [0; 4];

impl Object {
    pub fn new(spt: u16, ot: u16, id: u16, place: Place) -> Object {
        Object {
            spt,
            flags: 0,
            props: Props::default(),
            place,
            ot,
            grbit: OBJ_USUAL,
            id,
            data: OBJ_END.to_vec(),
            action: Vec::new(),
            text: None,
            after: Vec::new(),
            note: None,
            group: None,
            key: String::new(),
            sites: [0, 1, 2, 3],
            conn: [None, None],
        }
    }
    /// A picture: `pib` is its place in the workbook's picture store.
    pub fn picture(pib: u32, id: u16, place: Place) -> Object {
        let mut o = Object::new(75, 8, id, place);
        o.props = Props::of(&[(0x4104, pib), (0x00BF, 0x0001_0000), (0x03BF, 0x0008_0000)]);
        // Its clipboard format (unspecified) and flags.
        o.data = picture_data(1, None);
        o
    }
    pub fn chart(records: Vec<u8>, id: u16, place: Place) -> Object {
        let mut o = Object::new(201, 5, id, place);
        o.props = Props::of(&[
            (0x007F, 0x0104_0104), // no rotation, locked against grouping
            (0x00BF, 0x0008_0008),
            (0x0181, 0x0800_004E),
            (0x0183, 0x0800_004D),
            (0x01BF, 0x0011_0010),
            (0x01C0, 0x0800_004D),
            (0x01FF, 0x0008_0008),
            (0x023F, 0x0002_0000),
            (0x03BF, 0x0008_0000),
        ]);
        o.after = records;
        o
    }
    fn note(r: u32, c: u32, note: &Note, id: u16, area: Area) -> Object {
        let mut o = Object::new(202, 0x19, id, Place::Cells(area, 2));
        o.grbit = 0x4011;
        o.props = Props::of(&[
            (0x0080, 0),
            (0x008B, 2),
            (0x00BF, 0x0008_0008),
            (0x0158, 0),
            (0x0181, 0x0800_0050),
            (0x0183, 0x0800_0050),
            (0x01BF, 0x0010_0010),
            (0x023F, 0x0003_0003),
            (0x03BF, 0x0002_0002), // hidden until the cell is pointed at
        ]);
        let mut d = Vec::new();
        w16(&mut d, 0x0D); // note data
        w16(&mut d, 0x16);
        d.extend_from_slice(&uid(format!("{r}:{c}:{}", note.text).as_bytes()));
        w16(&mut d, 0);
        w32(&mut d, 0);
        w32(&mut d, 0);
        o.data = d;
        o.text = Some(txo(&note.text, &[(0, 0)], 0x0212, 0, 0, None));
        o.note = Some((r as u16, c as u16, note.author.clone()));
        o
    }
    /// How many shapes it is.
    pub fn count(&self) -> usize {
        1 + self.group.as_ref().map_or(0, |g| g.1.iter().map(Object::count).sum())
    }
}

/// The OBJ sub-records of a picture; `source` (tokens) is the range a linked picture shows.
pub(crate) fn picture_data(flags: u16, source: Option<&[u8]>) -> Vec<u8> {
    let mut d = Vec::new();
    for v in [0x07, 2, 0xFFFF, 0x08, 2, flags] {
        w16(&mut d, v);
    }
    if let Some(t) = source {
        let f = obj_formula(t);
        w16(&mut d, 0x09);
        w16(&mut d, f.len() as u16);
        d.extend_from_slice(&f);
    }
    d.extend_from_slice(&OBJ_END);
    d
}

/// The same for a file put on the sheet: the name of its kind and the number of its storage.
pub(crate) fn file_data(prog: &str, storage: u32) -> Vec<u8> {
    let mut f = Vec::new();
    // "The data is in a table", then what the object is.
    w16(&mut f, 5);
    w32(&mut f, 0);
    f.extend_from_slice(&[0x02, 0, 0, 0, 0, 0x03]);
    let prog: Vec<u16> = prog.encode_utf16().take(39).collect();
    f.push(prog.len() as u8);
    f.push(0);
    // Letters of one byte.
    f.push(0);
    f.extend(prog.iter().map(|u| u8::try_from(*u).unwrap_or(b'_')));
    if f.len() % 2 == 1 {
        f.push(0);
    }
    let mut d = Vec::new();
    for v in [0x07, 2, 2, 0x08, 2, 0x0009, 0x09, f.len() as u16 + 6, f.len() as u16] {
        w16(&mut d, v);
    }
    d.extend_from_slice(&f);
    w32(&mut d, storage);
    d.extend_from_slice(&OBJ_END);
    d
}

/// What a picture's formula says of a file: the name of its kind and the number of its storage.
pub(crate) fn file_of_data(d: &[u8]) -> Option<(String, u32)> {
    let size = u16_at(d, 0) as usize;
    let f = d.get(2..2 + size)?;
    let tokens = (u16_at(f, 0) & 0x7FFF) as usize;
    if f.get(6).map(|b| b & 0x7F) != Some(0x02) {
        return None;
    }
    let info = f.get(6 + tokens..).unwrap_or(&[]);
    let mut prog = String::new();
    if info.first() == Some(&0x03) {
        let n = info.get(1).copied().unwrap_or(0) as usize;
        let wide = info.get(3).copied().unwrap_or(0) & 1 != 0;
        let units: Vec<u16> = if wide { info.get(4..4 + n * 2)?.chunks_exact(2).map(|p| u16_at(p, 0)).collect() } else { info.get(4..4 + n)?.iter().map(|b| *b as u16).collect() };
        prog = if n > 0 { String::from_utf16_lossy(&units) } else { prog };
    }
    let at = 2 + size;
    d.get(at..at + 4).map(|_| (prog, u32_at(d, at)))
}

/// The storages of files in a workbook file, by number, each as a compound file of its own.
pub(crate) fn files_in(file: &[u8]) -> HashMap<u32, Vec<u8>> {
    let mut out = HashMap::new();
    let Ok(mut c) = cfb::CompoundFile::open(std::io::Cursor::new(file)) else { return out };
    let found: Vec<(u32, String)> = c.read_root_storage().filter(|e| e.is_storage()).filter_map(|e| Some((u32::from_str_radix(e.name().strip_prefix("MBD")?, 16).ok()?, e.name().to_string()))).collect();
    for (n, name) in found {
        if let Ok(data) = copied(&mut c, &format!("/{name}"), None, "") {
            out.insert(n, data);
        }
    }
    out
}

type Compound<T> = cfb::CompoundFile<std::io::Cursor<T>>;

/// Copies what is in the storage `from`: into the storage `at` of `to`, or (None) into a file of its own.
fn copied<T: AsRef<[u8]>>(c: &mut Compound<T>, from: &str, to: Option<&mut Compound<Vec<u8>>>, at: &str) -> std::io::Result<Vec<u8>> {
    use std::io::{Cursor, Read, Write};
    let mut own = None;
    let to = match to {
        Some(t) => t,
        None => own.insert(cfb::CompoundFile::create(Cursor::new(Vec::new()))?),
    };
    let list: Vec<_> = c.walk_storage(if from.is_empty() { "/" } else { from })?.map(|e| (e.path().to_string_lossy().replace('\\', "/"), e.is_stream(), *e.clsid())).collect();
    for (path, stream, class) in list {
        let target = format!("{at}{}", &path[from.len()..]);
        let target = if target.is_empty() { "/" } else { &target };
        if stream {
            let mut b = Vec::new();
            c.open_stream(&path)?.read_to_end(&mut b)?;
            to.create_stream(target)?.write_all(&b)?;
        } else {
            if !matches!(target, "/") {
                to.create_storage(target)?;
            }
            to.set_storage_clsid(target, class)?;
        }
    }
    to.flush()?;
    Ok(own.map(|o| o.into_inner().into_inner()).unwrap_or_default())
}

/// A workbook file with the storages of the files put on its sheets.
pub(crate) fn with_files(book: Vec<u8>, files: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    if files.is_empty() {
        return Ok(book);
    }
    let add = || -> std::io::Result<Vec<u8>> {
        let mut out = cfb::CompoundFile::open(std::io::Cursor::new(book.clone()))?;
        for (i, f) in files.iter().enumerate() {
            let mut c = cfb::CompoundFile::open(std::io::Cursor::new(&f[..]))?;
            copied(&mut c, "", Some(&mut out), &format!("/MBD{:08X}", i + 1))?;
        }
        out.flush()?;
        Ok(out.into_inner().into_inner())
    };
    add().map_err(|e| format!("the files on the sheets: {e}"))
}

/// A formula in an OBJ or TXO record: its size, then the tokens, filled up to an even length.
pub(crate) fn obj_formula(tokens: &[u8]) -> Vec<u8> {
    let mut d = Vec::new();
    w16(&mut d, (6 + tokens.len()).next_multiple_of(2) as u16);
    w16(&mut d, tokens.len() as u16);
    w32(&mut d, 0);
    d.extend_from_slice(tokens);
    if d.len() % 2 == 1 {
        d.push(0);
    }
    d
}

/// The parts of an OBJ record with that of its macro, which stands before the linked cell and the state.
fn with_action(data: &[u8], action: &[u8]) -> Vec<u8> {
    let mut d = data.to_vec();
    if !action.is_empty() {
        let word = |i: usize| data.get(i..i + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]));
        let mut at = 0;
        while matches!(word(at), 0x06..=0x08 | 0x0A..=0x0D) {
            at += 4 + word(at + 2) as usize;
        }
        let mut part = vec![0x04, 0];
        part.extend(obj_formula(action));
        d.splice(at..at, part);
    }
    d
}

#[derive(Default)]
pub(crate) struct Plan {
    /// The pictures of the whole workbook, in store order.
    pics: Vec<Pic>,
    /// Per sheet, its objects.
    sheets: Vec<Vec<Object>>,
    /// Files put on sheets: the storage of each, in the order of their numbers (from 1).
    pub files: Vec<Vec<u8>>,
}

/// Shapes beyond this many per sheet are left out (the shape ids of a drawing stay in a few clusters).
const MAX_SHAPES: usize = 8000;

/// Whether the format has a form for a picture (data URL).
pub(crate) fn can_hold(src: &str) -> bool {
    Plan::default().picture(src).is_some()
}

impl Plan {
    /// Puts a PNG or JPEG data URL into the picture store; gives its 1-based place. The same picture is kept once.
    pub fn picture(&mut self, src: &str) -> Option<u32> {
        // A drawing the page shows as SVG carries its own file along.
        let file = slidecore::util::picture_file(src)?.1;
        let file = match slidecore::util::image_mime(&file, "") {
            "image/bmp" | "image/tiff" => slidecore::util::dots(&file)?,
            _ => file,
        };
        let (form, data) = match slidecore::util::image_mime(&file, "") {
            "image/png" => ((6, 0xF01E, 0x6E0), [&[0xFF], &file[..]].concat()),
            "image/jpeg" => ((5, 0xF01D, 0x46A), [&[0xFF], &file[..]].concat()),
            _ => slidecore::ppt_write::recorded(&file).map(|(bt, kind, inst, data)| ((bt, kind, inst), data))?,
        };
        if let Some(i) = self.pics.iter().position(|p| p.data == data) {
            return Some(i as u32 + 1);
        }
        self.pics.push(Pic { form, data });
        Some(self.pics.len() as u32)
    }

    /// Adds the next sheet: its objects, then the notes of its cells.
    pub fn sheet(&mut self, sheet: &Sheet, mut objects: Vec<Object>, mut next_id: u16) {
        let mut left = MAX_SHAPES;
        objects.retain(|o| {
            let n = o.count();
            let fits = n <= left;
            left -= if fits { n } else { 0 };
            fits
        });
        for (&(r, c), cell) in &sheet.cells {
            let Some(note) = &cell.note else { continue };
            if r >= XLS_ROWS || c >= XLS_COLS || left == 0 {
                continue;
            }
            left -= 1;
            // The box stands right of the cell, a little above it, like the spreadsheet programs put it.
            let x = col_left(sheet, c + 1) + 15.0;
            let y = (row_top(sheet, r) - 10.0).max(0.0);
            objects.push(Object::note(r, c, note, next_id, Area { x, y, w: 144.0, h: 79.0 }));
            next_id = next_id.wrapping_add(1);
        }
        self.sheets.push(objects);
    }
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

/// The cell and the offset in it (column offset in 1/1024 of the column, row offset in 1/256 of the row) at px (x, y).
fn anchor_point(grid: &Grid, x: f64, y: f64) -> [u16; 4] {
    let at = |axis: &Axis, px: f64, last: u32, parts: f64| {
        let (mut i, mut off) = axis.locate(px.max(0.0));
        if i > last {
            (i, off) = (last, f64::MAX);
        }
        (i as u16, (off / axis.size(i).max(1.0) * parts).round().clamp(0.0, parts - 1.0) as u16)
    };
    let ((c, dx), (r, dy)) = (at(grid.cols(), x, XLS_COLS - 1, 1024.0), at(grid.rows(), y, XLS_ROWS - 1, 256.0));
    [c, dx, r, dy]
}

fn client_anchor(out: &mut Vec<u8>, grid: &Grid, a: &Area, hold: u16) {
    art(out, 0, 0, 0xF010, 18);
    w16(out, hold);
    for v in anchor_point(grid, a.x, a.y).into_iter().chain(anchor_point(grid, a.x + a.w.max(0.0), a.y + a.h.max(0.0))) {
        w16(out, v);
    }
}

// ───────────────────────── writing

/// The shape ids of the drawings: clusters of 1024, numbered after the earlier drawings.
struct Ids {
    /// (drawing id, first shape id, shape count with the group shape).
    drawings: Vec<(u32, u32, u32)>,
}

fn ids(plan: &Plan) -> Ids {
    let mut drawings = Vec::new();
    let mut cluster = 1u32;
    let mut dg = 0u32;
    for objects in &plan.sheets {
        if objects.is_empty() {
            continue;
        }
        dg += 1;
        let count = objects.iter().map(Object::count).sum::<usize>() as u32 + 1;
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
        let (bt, kind, inst) = p.form;
        art(&mut blip, 0, inst, kind, 16 + p.data.len());
        blip.extend_from_slice(&id);
        blip.extend_from_slice(&p.data);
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

/// Drawing records with the places where other records come between them: (offset, records).
#[derive(Default)]
struct Art {
    bytes: Vec<u8>,
    cuts: Vec<(usize, Vec<u8>)>,
}

impl Art {
    /// What is inside becomes a container record.
    fn wrapped(self, kind: u16, inst: u16) -> Art {
        let mut out = Art::default();
        art(&mut out.bytes, 0xF, inst, kind, self.bytes.len());
        out.add(self);
        out
    }
    fn add(&mut self, other: Art) {
        let at = self.bytes.len();
        self.bytes.extend_from_slice(&other.bytes);
        self.cuts.extend(other.cuts.into_iter().map(|(i, r)| (at + i, r)));
    }
}

/// What is given out while the objects of a sheet are written.
struct Out<'a> {
    grid: Grid,
    next: u32,
    ids: HashMap<&'a str, (u32, [u32; 4])>,
    /// Connectors: shape id and what is at its ends.
    conns: Vec<(u32, &'a [Option<(String, u32)>; 2])>,
    notes: Vec<u8>,
}

fn group_units(out: &mut Vec<u8>, units: &[i32; 4]) {
    art(out, 1, 0, 0xF009, 16);
    for v in units {
        w32(out, *v as u32);
    }
}

/// An object's shape (a group with everything in it).
fn object<'a>(o: &'a Object, cx: &mut Out<'a>) -> Art {
    let spid = cx.next;
    cx.next += 1;
    if !o.key.is_empty() {
        cx.ids.insert(&o.key, (spid, o.sites));
    }
    if o.conn.iter().any(Option::is_some) {
        cx.conns.push((spid, &o.conn));
    }
    let mut sp = Art::default();
    let b = &mut sp.bytes;
    if let Some((units, _)) = &o.group {
        group_units(b, units);
    }
    art(b, 2, o.spt, 0xF00A, 8);
    w32(b, spid);
    w32(b, o.flags | 0x200 | if o.group.is_some() { 1 } else { 0x800 } | if matches!(o.place, Place::Group(_)) { 2 } else { 0 });
    o.props.write(b);
    match &o.place {
        Place::Cells(area, hold) => client_anchor(b, &cx.grid, area, *hold),
        Place::Group(at) => {
            art(b, 0, 0, 0xF00F, 16);
            for v in at {
                w32(b, *v as u32);
            }
        }
    }
    art(b, 0, 0, 0xF011, 0);
    let mut obj = Vec::new();
    for v in [0x15, 0x12, o.ot, o.id, o.grbit] {
        w16(&mut obj, v);
    }
    obj.extend_from_slice(&[0; 12]);
    obj.extend_from_slice(&with_action(&o.data, &o.action));
    let mut records = Vec::new();
    rec(&mut records, OBJ, &obj);
    records.extend_from_slice(&o.after);
    sp.cuts.push((sp.bytes.len(), records));
    if let Some(t) = &o.text {
        art(&mut sp.bytes, 0, 0, 0xF00D, 0);
        sp.cuts.push((sp.bytes.len(), t.clone()));
    }
    if let Some((r, c, author)) = &o.note {
        let mut d = Vec::new();
        for v in [*r, *c, 0, o.id] {
            w16(&mut d, v);
        }
        let author: Vec<u16> = author.encode_utf16().take(255).collect();
        w16(&mut d, author.len() as u16);
        d.push(1);
        for u in author {
            w16(&mut d, u);
        }
        d.push(0);
        rec(&mut cx.notes, NOTE, &d);
    }
    let sp = sp.wrapped(0xF004, 0);
    let Some((_, inside)) = &o.group else { return sp };
    let mut all = sp;
    for c in inside {
        all.add(object(c, cx));
    }
    all.wrapped(0xF003, 0)
}

/// The drawing and note records of sheet `si`.
pub(crate) fn sheet_objects(doc: &Doc, si: usize, plan: &Plan) -> SheetObjects {
    let Some(objects) = plan.sheets.get(si).filter(|s| !s.is_empty()) else { return SheetObjects::default() };
    let dg_index = plan.sheets[..si].iter().filter(|s| !s.is_empty()).count();
    let (dg, first, count) = ids(plan).drawings[dg_index];
    let mut cx = Out { grid: Grid::of(&doc.sheets[si]), next: first + 1, ids: HashMap::new(), conns: Vec::new(), notes: Vec::new() };
    // The sheet's own group with everything in it.
    let mut own = Art::default();
    group_units(&mut own.bytes, &[0; 4]);
    art(&mut own.bytes, 2, 0, 0xF00A, 8);
    w32(&mut own.bytes, first);
    w32(&mut own.bytes, 0x0005);
    let mut all = own.wrapped(0xF004, 0);
    for o in objects {
        all.add(object(o, &mut cx));
    }
    let mut dgc = Art::default();
    art(&mut dgc.bytes, 0, dg as u16, 0xF008, 8);
    w32(&mut dgc.bytes, count);
    w32(&mut dgc.bytes, first + count - 1);
    dgc.add(all.wrapped(0xF003, 0));
    // What the connectors hold on to.
    let mut rules = Art::default();
    let mut n = 0u16;
    for (spid, ends) in &cx.conns {
        let end = |e: &Option<(String, u32)>| e.as_ref().and_then(|(id, side)| cx.ids.get(id.as_str()).map(|s| (s.0, s.1[*side as usize & 3])));
        let (a, b) = (end(&ends[0]), end(&ends[1]));
        if a.is_none() && b.is_none() {
            continue;
        }
        n += 1;
        art(&mut rules.bytes, 1, 0, 0xF012, 24);
        for v in [n as u32 * 2, a.map_or(0, |x| x.0), b.map_or(0, |x| x.0), *spid, a.map_or(u32::MAX, |x| x.1), b.map_or(u32::MAX, |x| x.1)] {
            w32(&mut rules.bytes, v);
        }
    }
    if n > 0 {
        dgc.add(rules.wrapped(0xF005, n));
    }
    let Art { bytes, cuts } = dgc.wrapped(0xF002, 0);
    let mut drawing = Vec::new();
    let mut at = 0;
    for (to, records) in cuts {
        rec(&mut drawing, MSODRAWING, &bytes[at..to]);
        drawing.extend_from_slice(&records);
        at = to;
    }
    if at < bytes.len() {
        rec(&mut drawing, MSODRAWING, &bytes[at..]);
    }
    SheetObjects { drawing, notes: cx.notes }
}

/// A TXO record with its text and formatting runs (from which character on, font) in CONTINUE records. `look` holds
/// the alignment flags, `turn` the direction of the text, `empty` the font when there is none; `link` are the tokens
/// of the cell the text comes from.
pub(crate) fn txo(text: &str, runs: &[(usize, u16)], look: u16, turn: u16, empty: u16, link: Option<&[u8]>) -> Vec<u8> {
    let units: Vec<u16> = text.replace("\r\n", "\n").encode_utf16().take(32767).collect();
    let mut f = Vec::new();
    if !units.is_empty() {
        for &(ich, font) in runs.iter().filter(|r| r.0 < units.len()).take(1020) {
            w16(&mut f, ich as u16);
            w16(&mut f, font);
            w32(&mut f, 0);
        }
        w16(&mut f, units.len() as u16);
        f.extend_from_slice(&[0; 6]);
    }
    let mut d = Vec::new();
    w16(&mut d, look);
    w16(&mut d, turn);
    d.extend_from_slice(&[0; 6]);
    w16(&mut d, units.len() as u16);
    w16(&mut d, f.len() as u16);
    w16(&mut d, empty);
    match link {
        Some(t) => d.extend_from_slice(&obj_formula(t)),
        None => w16(&mut d, 0),
    }
    let mut out = Vec::new();
    rec(&mut out, TXO, &d);
    if units.is_empty() {
        return out;
    }
    // Each text CONTINUE starts with its own flag byte: 1 = 16-bit characters.
    for chunk in units.chunks((MAX_REC - 1) / 2) {
        let mut c = vec![1u8];
        for u in chunk {
            w16(&mut c, *u);
        }
        rec(&mut out, CONTINUE, &c);
    }
    rec(&mut out, CONTINUE, &f);
    out
}

// ───────────────────────── reading

/// The pictures stored in the workbook's drawing group, in BLIP store order, as data URLs (empty: none that can be shown).
pub(crate) type Blip = String;

/// Walks the Office Drawing records of `b`, calling `f(kind, inst, body)` for each atom (containers are entered).
pub(crate) fn walk(b: &[u8], f: &mut dyn FnMut(u16, u16, &[u8])) {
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
            blip = slidecore::ppt::picture_url(bkind, inst, data).unwrap_or_default();
        }
        out.push(blip);
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::unb64;
    use crate::model::Image;
    use crate::util::b64;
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

    fn read_back(bytes: &[u8]) -> Vec<Arc<Sheet>> {
        crate::io::xls_read::read_plain(bytes).unwrap().doc.sheets
    }

    /// A picture the format has no form for: others see the PNG version, this program the original.
    #[test]
    fn other_pictures_have_a_plain_version() {
        let mut wb = book(false);
        let gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
        wb.doc.sheet_mut(0).images[0].src = gif.into();
        let plain = url(&png(7, 7));
        // The version for a picture that needs none is not used.
        let bytes = crate::io::xls_write::write_drawn(&wb, &[], &[], &[(0, "i1".into(), plain.clone()), (1, "i1".into(), plain.clone())]).unwrap();
        let others = read_back(&bytes);
        assert_eq!(others[0].images[0].src, plain);
        assert_eq!(others[1].images[0].src, wb.doc.sheets[1].images[0].src);
        assert_eq!(crate::io::xls_read::read(&bytes).unwrap().doc.sheets[0].images[0].src, gif);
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
        let mut p = Plan::default();
        p.sheet(&wb.doc.sheets[0], Vec::new(), 1);
        assert!(globals(&p).is_empty());
        let o = sheet_objects(&wb.doc, 0, &p);
        assert!(o.drawing.is_empty() && o.notes.is_empty());
    }
}
