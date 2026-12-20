//! Reads what stands over the cells of a BIFF8 sheet: pictures, shapes, text boxes, lines, groups, decorative text,
//! linked pictures, form controls, cell notes and where the charts are.
//!
//! The shapes are in the sheet's drawing (one stream over its MSODRAWING records); each shape with client data has an
//! OBJ record, in the same order, and a text box its TXO. Objects the programs put there by themselves (the buttons of
//! filters and lists) and hidden objects are left out. Outlines are in `outline.rs`.

use super::outline::outline;
use super::{decode, link_target, Fctx, FontRec, Palette, Rec};
use crate::io::xls_adjust;
use crate::io::xls_draw::Blip;
use crate::io::xls_lite::{u16_at, u32_at};
use crate::io::xls_write::controls::KINDS;
use crate::io::xls_write::shapes::WARPS;
use crate::misc::{Camera, Control};
use crate::model::{Note, Sheet};
use crate::shapes::{self, Axis, Grid, Shape, PT};
use serde_json::json;
use slidecore::model::{Arrow, Conn, Crop, El, Fill, Glue, Line, Para, Run, Shadow, Stop, TextBody};
use slidecore::pptx::side_sites;
use std::collections::HashMap;

/// What the objects are read with.
pub(super) struct ObjCx<'a> {
    pub fx: &'a Fctx<'a>,
    pub fonts: &'a [FontRec],
    pub pal: &'a Palette,
    pub blips: &'a [Blip],
    /// The storages of files, by number.
    pub files: &'a HashMap<u32, Vec<u8>>,
}

/// A chart on the sheet: its place in px, how it follows the cells, its other text and its records.
pub(super) struct ChartAt<'a, 'r> {
    pub at: [f64; 4],
    pub anchor: &'static str,
    pub alt: String,
    pub action: Option<String>,
    pub recs: &'r [Rec<'a>],
}

/// The text of a TXO record and the records after it.
#[derive(Default)]
struct Text<'a> {
    units: Vec<u16>,
    /// The alignment flags and the direction.
    look: u16,
    turn: u16,
    /// From which character on, font.
    runs: Vec<(usize, u16)>,
    /// The font when there is no text.
    empty: u16,
    /// The tokens of the cell it comes from.
    link: &'a [u8],
}

/// An OBJ record with what follows it.
struct Object<'a, 'r> {
    ot: u16,
    id: u16,
    grbit: u16,
    data: &'a [u8],
    chart: Option<&'r [Rec<'a>]>,
    text: Option<Text<'a>>,
}

impl<'a> Object<'a, '_> {
    /// The sub-records after the common one.
    fn parts(&self) -> Vec<(u16, &'a [u8])> {
        let mut out = Vec::new();
        let mut i = 22;
        while i + 4 <= self.data.len() {
            let (ft, cb) = (u16_at(self.data, i), u16_at(self.data, i + 2) as usize);
            if ft == 0 {
                break;
            }
            // The size a list gives is not its length: it goes to the end.
            let end = if ft == 0x13 { self.data.len() } else { (i + 4 + cb).min(self.data.len()) };
            out.push((ft, &self.data[i + 4..end]));
            i = end;
        }
        out
    }
}

/// The tokens of a formula in an object (after its size).
fn tokens(d: &[u8]) -> &[u8] {
    d.get(6..(6 + (u16_at(d, 0) & 0x7FFF) as usize).min(d.len())).unwrap_or(&[])
}

/// Splits a drawing into its records: (type, instance, data).
fn split(b: &[u8]) -> Vec<(u16, u16, &[u8])> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 <= b.len() {
        let end = (i + 8).saturating_add(u32_at(b, i + 4) as usize).min(b.len());
        out.push((u16_at(b, i + 2), u16_at(b, i) >> 4, &b[i + 8..end]));
        i = end;
    }
    out
}

const GROUP: u16 = 0xF003;
const SHAPE: u16 = 0xF004;
/// Groups in groups beyond this many are not entered.
const MAX_DEPTH: usize = 60;

/// The properties of a shape.
#[derive(Default)]
pub(super) struct Props<'b>(HashMap<u16, (u32, &'b [u8])>);

impl<'b> Props<'b> {
    /// Adds a list; what an earlier list says stays.
    fn add(&mut self, count: u16, d: &'b [u8]) {
        let mut at = count as usize * 6;
        for k in 0..count as usize {
            let Some(p) = d.get(k * 6..k * 6 + 6) else { break };
            let (id, v) = (u16_at(p, 0), u32_at(p, 2));
            let mut data: &[u8] = &[];
            if id & 0x8000 != 0 {
                let rest = d.get(at..).unwrap_or(&[]);
                let mut size = v as usize;
                if matches!(id & 0x3FFF, 0x0145 | 0x0146 | 0x0197) && size > 0 {
                    // The size an array gives may leave out its head.
                    let one = if u16_at(rest, 4) == 0xFFF0 { 4 } else { u16_at(rest, 4) as usize };
                    let whole = 6 + u16_at(rest, 0) as usize * one;
                    if size + 6 == whole {
                        size = whole;
                    }
                }
                data = &rest[..size.min(rest.len())];
                at = at.saturating_add(size);
            }
            self.0.entry(id & 0x3FFF).or_insert((v, data));
        }
    }
    pub fn get(&self, id: u16) -> Option<u32> {
        self.0.get(&id).map(|v| v.0)
    }
    fn fixed(&self, id: u16) -> Option<f64> {
        self.get(id).map(|v| v as i32 as f64 / 65536.0)
    }
    /// A length in points.
    fn length(&self, id: u16) -> Option<f64> {
        self.get(id).map(|v| v as i32 as f64 / 12700.0)
    }
    pub fn data(&self, id: u16) -> &'b [u8] {
        self.0.get(&id).map_or(&[], |v| v.1)
    }
    fn text(&self, id: u16) -> String {
        let units: Vec<u16> = self.data(id).chunks_exact(2).map(|p| u16_at(p, 0)).take_while(|u| *u != 0).collect();
        String::from_utf16_lossy(&units)
    }
    /// One of the switches packed into a property: the upper half says which are set.
    fn on(&self, id: u16, bit: u32) -> Option<bool> {
        self.get(id).filter(|v| v & (1 << (bit + 16)) != 0).map(|v| v & (1 << bit) != 0)
    }
}

/// A shape's own records.
struct Sp<'b> {
    id: u32,
    spt: u16,
    flags: u32,
    props: Props<'b>,
    /// The anchor over the cells, or the place in the group.
    cells: Option<&'b [u8]>,
    child: Option<[f64; 4]>,
    /// The units of what is in the group.
    units: Option<[f64; 4]>,
    client: bool,
}

fn own_records(d: &[u8]) -> Sp<'_> {
    let four = |d: &[u8]| [0, 4, 8, 12].map(|i| u32_at(d, i) as i32 as f64);
    let mut sp = Sp { id: 0, spt: 0, flags: 0, props: Props::default(), cells: None, child: None, units: None, client: false };
    for (kind, inst, d) in split(d) {
        match kind {
            0xF009 => sp.units = Some(four(d)),
            0xF00A => (sp.id, sp.spt, sp.flags) = (u32_at(d, 0), inst, u32_at(d, 4)),
            0xF00B | 0xF121 | 0xF122 => sp.props.add(inst, d),
            0xF00F if d.len() >= 16 => sp.child = Some(four(d)),
            0xF010 if d.len() >= 18 => sp.cells = Some(d),
            0xF011 => sp.client = true,
            _ => {}
        }
    }
    sp
}

/// An element that was read, its OBJ record and how it follows the cells.
struct Item<'a, 'r> {
    el: El,
    object: Option<Object<'a, 'r>>,
    anchor: &'static str,
}

/// Where the units of a group are, in points.
struct Map {
    units: [f64; 4],
    to: [f64; 4],
    depth: usize,
}

impl Map {
    fn place(&self, at: [f64; 4]) -> [f64; 4] {
        let [l, t, r, b] = self.units;
        let (kx, ky) = (if r != l { self.to[2] / (r - l) } else { 1.0 }, if b != t { self.to[3] / (b - t) } else { 1.0 });
        [self.to[0] + (at[0] - l) * kx, self.to[1] + (at[1] - t) * ky, (at[2] - at[0]) * kx, (at[3] - at[1]) * ky]
    }
}

fn r2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}
fn r4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}

struct Reader<'a, 'r, 'c> {
    cx: &'c ObjCx<'c>,
    grid: Grid,
    objects: std::vec::IntoIter<Object<'a, 'r>>,
    /// Elements by shape id: their ids and their outlines.
    ids: HashMap<u32, (String, String)>,
    shapes: Vec<Shape>,
    charts: Vec<ChartAt<'a, 'r>>,
    cameras: Vec<Camera>,
    controls: Vec<Control>,
    option_group: u32,
}

/// Reads the objects of a sheet into it; gives its charts back. `recs` are the sheet's records between its BOF and
/// its EOF.
pub(super) fn read<'a, 'r>(recs: &'r [Rec<'a>], cx: &ObjCx, sheet: &mut Sheet) -> Vec<ChartAt<'a, 'r>> {
    let mut stream = Vec::new();
    let mut objects: Vec<Object<'a, 'r>> = Vec::new();
    let mut notes: Vec<(u32, u32, u16, String)> = Vec::new();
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
                if let Some(o) = objects.last_mut().filter(|o| o.ot == 5 && o.chart.is_none()) {
                    o.chart = Some(&recs[start..k]);
                }
                k += 1;
            }
            0x00EC => {
                stream.extend_from_slice(d);
                while k < recs.len() && recs[k].1 == 0x003C {
                    stream.extend_from_slice(recs[k].2);
                    k += 1;
                }
            }
            0x005D => {
                // The first sub-record is the common data: type, then id.
                let ot = if u16_at(d, 0) == 0x15 { u16_at(d, 4) } else { u16::MAX };
                objects.push(Object { ot, id: u16_at(d, 6), grbit: u16_at(d, 8), data: d, chart: None, text: None });
            }
            0x01B6 => {
                let cch = u16_at(d, 10) as usize;
                let link = if u16_at(d, 16) > 0 { tokens(d.get(18..).unwrap_or(&[])) } else { &[] };
                let mut text = Text { look: u16_at(d, 0), turn: u16_at(d, 2), empty: u16_at(d, 14), link, ..Default::default() };
                while text.units.len() < cch && k < recs.len() && recs[k].1 == 0x003C {
                    let c = recs[k].2;
                    k += 1;
                    let Some((&flag, rest)) = c.split_first() else { continue };
                    if flag & 1 != 0 {
                        text.units.extend(rest.chunks_exact(2).map(|p| u16_at(p, 0)));
                    } else {
                        text.units.extend(rest.iter().map(|&b| b as u16));
                    }
                }
                text.units.truncate(cch);
                // The formatting runs; the last one only says where the text ends.
                let mut left = if cch > 0 { u16_at(d, 12) as usize } else { 0 };
                while left > 0 && k < recs.len() && recs[k].1 == 0x003C {
                    let c = recs[k].2;
                    text.runs.extend(c.chunks_exact(8).map(|r| (u16_at(r, 0) as usize, u16_at(r, 2))).filter(|r| r.0 < cch));
                    left = left.saturating_sub(c.len().max(1));
                    k += 1;
                }
                // Some programs go on with the drawing in records that look like more of the text.
                while k < recs.len() && recs[k].1 == 0x003C {
                    stream.extend_from_slice(recs[k].2);
                    k += 1;
                }
                if let Some(o) = objects.last_mut().filter(|o| o.text.is_none()) {
                    o.text = Some(text);
                }
            }
            0x001C => {
                let (r, c, id) = (u16_at(d, 0) as u32, u16_at(d, 2) as u32, u16_at(d, 6));
                let n = u16_at(d, 8) as usize;
                let author = if d.get(10).copied().unwrap_or(0) & 1 != 0 {
                    let units: Vec<u16> = d.get(11..11 + n * 2).unwrap_or(&[]).chunks_exact(2).map(|p| u16_at(p, 0)).collect();
                    String::from_utf16_lossy(&units)
                } else {
                    d.get(11..11 + n).unwrap_or(&[]).iter().map(|&b| b as char).collect()
                };
                notes.push((r, c, id, author));
            }
            _ => {}
        }
    }
    let texts: HashMap<u16, String> = objects.iter().filter_map(|o| Some((o.id, o.text.as_ref().filter(|_| o.ot == 0x19)?))).map(|(id, t)| (id, plain(&t.units))).collect();
    let mut reader = Reader {
        cx,
        grid: Grid::of(sheet),
        objects: objects.into_iter(),
        ids: HashMap::new(),
        shapes: Vec::new(),
        charts: Vec::new(),
        cameras: Vec::new(),
        controls: Vec::new(),
        option_group: 0,
    };
    let mut rules = Vec::new();
    for (_, _, drawing) in split(&stream).into_iter().filter(|x| x.0 == 0xF002) {
        for (kind, _, d) in split(drawing) {
            match kind {
                // The first shape of a group is the group's own: here the sheet's.
                GROUP => split(d).into_iter().skip(1).for_each(|(kind, _, d)| reader.top(kind, d)),
                0xF005 => rules.extend(split(d).into_iter().filter(|x| x.0 == 0xF012 && x.2.len() >= 24).map(|x| [4, 8, 12, 16, 20].map(|i| u32_at(x.2, i)))),
                _ => {}
            }
        }
    }
    reader.connect(&rules);
    shapes::unstack(sheet, reader.shapes);
    sheet.misc.cameras.extend(reader.cameras);
    sheet.misc.controls.extend(reader.controls);
    crate::misc::api::settle_cameras(sheet);
    for (r, c, id, author) in notes {
        let text = texts.get(&id).cloned().unwrap_or_default();
        sheet.cell_mut(r, c).note = Some(Note { author, text });
    }
    reader.charts
}

fn plain(units: &[u16]) -> String {
    String::from_utf16_lossy(units).replace("\r\n", "\n").replace('\r', "\n")
}

fn non_empty(s: String) -> Option<String> {
    Some(s).filter(|s| !s.is_empty())
}

impl<'a, 'r> Reader<'a, 'r, '_> {
    /// The box of a client anchor in points.
    fn cells(&self, d: &[u8]) -> [f64; 4] {
        let at = |axis: &Axis, i: usize, parts: f64| axis.start(u16_at(d, i) as u32) + axis.size(u16_at(d, i) as u32) * (u16_at(d, i + 2) as f64 / parts).min(1.0);
        let (cols, rows) = (self.grid.cols(), self.grid.rows());
        let (x1, y1, x2, y2) = (at(cols, 2, 1024.0), at(rows, 6, 256.0), at(cols, 10, 1024.0), at(rows, 14, 256.0));
        [x1 * PT, y1 * PT, (x2 - x1).max(0.0) * PT, (y2 - y1).max(0.0) * PT]
    }

    /// A shape that stands on the sheet itself.
    fn top(&mut self, kind: u16, d: &[u8]) {
        let Some(Item { el, object, anchor }) = self.item(kind, d, None) else { return };
        let grbit = object.as_ref().map_or(0x11, |o| o.grbit);
        let mut s = Shape { el, anchor: anchor.into(), unlocked: grbit & 0x01 == 0, no_print: grbit & 0x10 == 0, ..Default::default() };
        let link = object.and_then(|o| o.text).map_or(&[][..], |t| t.link);
        if let Some(r) = self.reference(link).filter(|_| s.el.text.is_some()) {
            s.text_link = format!("={r}");
        }
        self.shapes.push(s);
    }

    /// Cells (or the name of some) as text; None when the tokens are anything else.
    fn reference(&self, tokens: &[u8]) -> Option<String> {
        // A name, a cell, an area; a cell or an area with its sheet.
        let size = match tokens.first()? & 0x1F {
            0x03 | 0x04 => 5,
            0x05 => 9,
            0x1A => 7,
            0x1B => 11,
            _ => return None,
        };
        if tokens.len() != size || tokens[0] & 0x60 == 0 {
            return None;
        }
        decode(tokens, &[], (0, 0), self.cx.fx).filter(|t| !t.is_empty() && !t.contains('#'))
    }

    /// A shape or a group as an element. Charts, controls and linked pictures go to their lists.
    fn item(&mut self, kind: u16, d: &[u8], map: Option<&Map>) -> Option<Item<'a, 'r>> {
        let depth = map.map_or(0, |m| m.depth + 1);
        let parts = if kind == GROUP && depth < MAX_DEPTH { split(d) } else { Vec::new() };
        let sp = match kind {
            GROUP => own_records(parts.first().filter(|p| p.0 == SHAPE)?.2),
            SHAPE => own_records(d),
            _ => return None,
        };
        let object = if sp.client { self.objects.next() } else { None };
        let mut at = match (map, sp.child, sp.cells) {
            (Some(m), Some(c), _) => m.place(c),
            (_, _, Some(c)) => self.cells(c),
            _ => [0.0; 4],
        };
        let anchor = ["", "", "oneCell", "absolute"][sp.cells.map_or(0, |c| u16_at(c, 0) & 3) as usize];
        let (flip_h, flip_v) = (sp.flags & 0x40 != 0, sp.flags & 0x80 != 0);
        // With exactly one flip the format turns the other way.
        let turn = sp.props.fixed(0x0004).unwrap_or(0.0);
        let rot = r2((if flip_h != flip_v { -turn } else { turn }).rem_euclid(360.0));
        if (45.0..135.0).contains(&rot.rem_euclid(180.0)) {
            // Turned on its side, the place is that of the box turned a quarter.
            let [x, y, w, h] = at;
            at = [x + w / 2.0 - h / 2.0, y + h / 2.0 - w / 2.0, h, w];
        }
        // What is in a group is read in any case: its records are counted.
        let (charts, controls, cameras) = (self.charts.len(), self.controls.len(), self.cameras.len());
        let mut children = Vec::new();
        if kind == GROUP {
            let m = Map { units: sp.units.unwrap_or([0.0, 0.0, at[2], at[3]]), to: at, depth };
            for (kind, _, d) in parts.into_iter().skip(1) {
                children.extend(self.item(kind, d, Some(&m)).map(|i| i.el));
            }
        }
        let gone = sp.flags & 0x08 != 0 || (sp.cells.is_none() && sp.child.is_none());
        if gone || (sp.props.on(0x03BF, 1) == Some(true) && object.as_ref().is_none_or(|o| o.ot != 5)) {
            self.charts.truncate(charts);
            self.controls.truncate(controls);
            self.cameras.truncate(cameras);
            return None;
        }
        let mut el = if kind == GROUP {
            if children.is_empty() {
                return None;
            }
            El { children, ..El::new("group", 0.0, 0.0, 0.0, 0.0) }
        } else {
            self.single(&sp, object.as_ref(), at, anchor)?
        };
        [el.x, el.y, el.w, el.h] = at.map(r2);
        // The records' trapezoid stands on its head.
        (el.rot, el.flip_h, el.flip_v) = (rot, flip_h, flip_v != (sp.spt == 8 && kind == SHAPE));
        (el.name, el.alt) = (sp.props.text(0x0380), sp.props.text(0x0381));
        el.link = link_target(sp.props.data(0x0382)).or_else(|| object.as_ref().and_then(|o| self.action(o)).map(|m| format!("{}{m}", crate::shapes::MACRO)));
        el.id = format!("s{}", self.ids.len() + 1);
        self.ids.insert(sp.id, (el.id.clone(), el.shape.clone().unwrap_or_default()));
        Some(Item { el, object, anchor })
    }

    /// One shape, without its place.
    fn single(&mut self, sp: &Sp, object: Option<&Object<'a, 'r>>, at: [f64; 4], anchor: &'static str) -> Option<El> {
        let p = &sp.props;
        let px = at.map(|v| r2(v / PT));
        let alt = p.text(0x0381);
        if let Some(o) = object {
            match o.ot {
                5 => {
                    self.charts.push(ChartAt { at: px, anchor, alt, action: self.action(o), recs: o.chart? });
                    return None;
                }
                // Notes are read by their cells; dialog boxes and edit fields have nothing to show here.
                0x19 | 0x0D | 0x0F => return None,
                // A button of a filter or of a list of allowed values belongs to the program.
                _ if o.grbit & 0x0100 != 0 => return None,
                8 if self.stored(o).is_some() => {
                    // A file put on the sheet, with its picture.
                    let (prog, data) = self.stored(o)?;
                    let shown = p.get(0x0104).filter(|pib| *pib > 0).and_then(|pib| self.picture(p, pib));
                    let picture = shown.as_ref().and_then(|e| slidecore::util::picture_file(e.src.as_deref()?)).map(|f| f.1);
                    let mut el = shown.unwrap_or_else(|| El::new("object", 0.0, 0.0, 0.0, 0.0));
                    let (file, bytes) = slidecore::embed::opened("", &prog, "", data.clone());
                    slidecore::embed::set_file(&mut el, file, &bytes, picture.as_deref());
                    return Some(el);
                }
                8 => {
                    let formula = o.parts().into_iter().find(|x| x.0 == 0x09).map_or(&[][..], |x| tokens(x.1.get(2..).unwrap_or(&[])));
                    if let Some(source) = self.reference(formula) {
                        let id = format!("m{}", self.cameras.len() + 1);
                        self.cameras.push(Camera { id, source: source.replace('$', ""), x: px[0], y: px[1], w: px[2], h: px[3], alt: non_empty(alt) });
                        return None;
                    }
                }
                ot => {
                    if let Some(k) = KINDS.iter().find(|k| k.0 == ot) {
                        self.control(k.1, o, px, alt);
                        return None;
                    }
                }
            }
        }
        if let Some(pib) = p.get(0x0104).filter(|pib| *pib > 0) {
            return self.picture(p, pib);
        }
        if object.is_some_and(|o| o.ot == 8) {
            return None; // there is no picture to show
        }
        if (136..=175).contains(&sp.spt) && !p.data(0x00C0).is_empty() {
            return Some(self.art(sp));
        }
        let connector = match sp.spt {
            20 => Some("line".to_string()),
            32 => Some("straightConnector1".into()),
            33..=36 => Some(format!("bentConnector{}", sp.spt - 31)),
            37..=40 => Some(format!("curvedConnector{}", sp.spt - 35)),
            _ => None,
        };
        let is_line = connector.is_some();
        let kind = match sp.spt {
            _ if is_line => "line",
            202 => "text",
            _ => "shape",
        };
        let mut el = El::new(kind, 0.0, 0.0, 0.0, 0.0);
        let name = connector.unwrap_or_else(|| slidecore::ppt::SHAPE_TYPES.iter().find(|s| s.0 == sp.spt).map_or("rect", |s| s.1).into());
        el.custom = if is_line { None } else { outline(p) };
        if el.custom.is_none() {
            el.adj = xls_adjust::ours(sp.spt, &name, &|i| p.get(0x0147 + i as u16).map(|v| v as i32), at[2].max(0.01), at[3].max(0.01));
        }
        el.shape = Some(name);
        el.line = self.line(p, true);
        el.shadow = self.shadow(p);
        if is_line {
            let head = |id: u16| ["none", "triangle", "stealth", "diamond", "oval", "arrow"].get(p.get(id).unwrap_or(0) as usize).copied().unwrap_or("none").to_string();
            let a = Arrow { tail: head(0x01D0), head: head(0x01D1) };
            el.arrow = (a != Arrow::default()).then_some(a);
        } else {
            el.fill = Some(self.fill(p));
            el.text = object.and_then(|o| o.text.as_ref()).filter(|t| sp.spt == 202 || !t.units.is_empty()).map(|t| self.text(p, t));
        }
        Some(el)
    }

    /// The file an object record names: the name of its kind, its storage.
    fn stored(&self, o: &Object) -> Option<(String, &Vec<u8>)> {
        let (prog, n) = o.parts().into_iter().find(|x| x.0 == 0x09).and_then(|x| crate::io::xls_draw::file_of_data(x.1))?;
        self.cx.files.get(&n).map(|d| (prog, d))
    }

    fn picture(&self, p: &Props, pib: u32) -> Option<El> {
        let mut el = El::new("image", 0.0, 0.0, 0.0, 0.0);
        el.src = Some(self.blip(pib)?);
        let part = |id| r4(p.fixed(id).unwrap_or(0.0));
        let crop = Crop { l: part(0x0102), t: part(0x0100), r: part(0x0103), b: part(0x0101) };
        el.crop = (crop != Crop::default()).then_some(crop);
        let c = p.fixed(0x0108).unwrap_or(1.0);
        el.contrast = r2(if c > 1.0 { 1.0 - 1.0 / c } else { c - 1.0 });
        el.bright = r2(p.get(0x0109).map_or(0.0, |v| v as i32 as f64 / 32768.0));
        el.line = self.line(p, false);
        el.shadow = self.shadow(p);
        Some(el)
    }

    /// A picture of the workbook's store as a data URL.
    fn blip(&self, pib: u32) -> Option<String> {
        self.cx.blips.get((pib as usize).checked_sub(1)?).filter(|b| !b.is_empty()).cloned()
    }

    /// A colour of the drawing records: its own, one of the palette, or one made from the fill's or line's colour.
    fn color(&self, p: &Props, v: u32) -> String {
        match v >> 24 {
            0x08 => match v & 0xFF {
                0x41 | 0x4E => "#ffffff".into(),
                0x50 => "#ffffe1".into(),
                i => self.cx.pal.hex(i as u16).unwrap_or_else(|| "#000000".into()),
            },
            0x10 => {
                let base = match v & 0xFF {
                    0xF0 | 0xF3 => p.get(0x0181).unwrap_or(0xFF_FFFF),
                    0xF1 | 0xF2 | 0xF4 => p.get(0x01C0).unwrap_or(0),
                    // The system's own colours: window, the face of buttons; the rest are its text.
                    0x05 => 0xFF_FFFF,
                    0x0F => 0xC0_C0C0,
                    _ => 0,
                };
                let base = if base >> 24 == 0x10 { "#000000".into() } else { self.color(p, base) };
                let (r, g, b) = slidecore::util::rgb(&base).unwrap_or_default();
                let part = ((v >> 16) & 0xFF) as f64 / 255.0;
                let turn = |c: u8| match (v >> 8) & 0xF {
                    1 => (c as f64 * part).round() as u8,
                    2 => (255.0 - (255.0 - c as f64) * part).round() as u8,
                    _ => c,
                };
                format!("#{:02x}{:02x}{:02x}", turn(r), turn(g), turn(b))
            }
            _ => format!("#{:02x}{:02x}{:02x}", v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF),
        }
    }

    fn fill(&self, p: &Props) -> Fill {
        if p.on(0x01BF, 4) == Some(false) {
            return Fill::None;
        }
        let white = 0xFF_FFFF;
        let alpha = |id| p.fixed(id).map_or(1.0, |a| r2(a.clamp(0.0, 1.0)));
        let solid = || Fill::Solid { color: self.color(p, p.get(0x0181).unwrap_or(white)), scheme: None, alpha: alpha(0x0182) };
        let kind = p.get(0x0180).unwrap_or(0);
        match kind {
            2 | 3 => p.get(0x0186).and_then(|pib| self.blip(pib)).map_or_else(solid, |src| Fill::Image { src, fit: (kind == 2).then(|| "tile".to_string()) }),
            4..=8 => {
                let a = |pos| Stop { alpha: alpha(0x0182), ..Stop::new(pos, &self.color(p, p.get(0x0181).unwrap_or(white))) };
                let b = |pos| Stop { alpha: alpha(0x0184), ..Stop::new(pos, &self.color(p, p.get(0x0183).unwrap_or(white))) };
                let focus = p.get(0x018C).unwrap_or(0) as i32;
                let mut stops: Vec<Stop> = p.data(0x0197).get(6..).unwrap_or(&[]).chunks_exact(8).map(|s| Stop::new(r4(u32_at(s, 4) as f64 / 65536.0), &self.color(p, u32_at(s, 0)))).collect();
                if stops.len() < 2 {
                    stops = match focus {
                        -99..=-1 => vec![a(0.0), b(r2(1.0 + focus as f64 / 100.0)), a(1.0)],
                        1..=99 => vec![b(0.0), a(r2(focus as f64 / 100.0)), b(1.0)],
                        0 => vec![b(0.0), a(1.0)],
                        _ => vec![a(0.0), b(1.0)],
                    };
                } else if focus == 0 {
                    stops = stops.into_iter().rev().map(|s| Stop { pos: r4(1.0 - s.pos), ..s }).collect();
                }
                // The records count from "top to bottom", the other way round.
                let angle = r2((p.fixed(0x018B).unwrap_or(0.0) + 90.0).rem_euclid(360.0));
                Fill::Gradient { stops, angle, radial: matches!(kind, 5 | 6) }
            }
            _ => solid(),
        }
    }

    /// The outline; `usual` says whether there is one when the records say nothing.
    fn line(&self, p: &Props, usual: bool) -> Option<Line> {
        if !p.on(0x01FF, 3).unwrap_or(usual) {
            return None;
        }
        let dashes = ["solid", "dash", "dot", "dashDot", "dashDot", "dot", "dash", "longDash", "dashDot", "longDashDot", "dashDot"];
        Some(Line {
            color: self.color(p, p.get(0x01C0).unwrap_or(0)),
            width: r2(p.length(0x01CB).unwrap_or(0.75)),
            dash: dashes.get(p.get(0x01CE).unwrap_or(0) as usize).copied().unwrap_or("solid").into(),
            alpha: p.fixed(0x01C1).map_or(1.0, |a| r2(a.clamp(0.0, 1.0))),
            scheme: None,
        })
    }

    fn shadow(&self, p: &Props) -> Option<Shadow> {
        (p.on(0x023F, 1) == Some(true)).then(|| Shadow {
            color: self.color(p, p.get(0x0201).unwrap_or(0x80_8080)),
            alpha: r2(p.fixed(0x0204).unwrap_or(1.0)),
            dx: r2(p.length(0x0205).unwrap_or(2.0)),
            dy: r2(p.length(0x0206).unwrap_or(2.0)),
            blur: r2(p.length(0x021C).unwrap_or(0.0)),
        })
    }

    /// A run in a font of the workbook.
    fn run(&self, font: u16, text: &str) -> Run {
        let text = text.to_string();
        // Font index 4 does not exist in the format.
        let Some(f) = self.cx.fonts.get(if font >= 4 { font as usize - 1 } else { font as usize }) else { return Run { text, size: 11.0, ..Default::default() } };
        let color = self.cx.pal.hex(f.color).unwrap_or_else(|| "#000000".into());
        Run { text, font: f.name.clone(), size: f.twips as f64 / 20.0, bold: f.bold, italic: f.italic, underline: f.underline != 0, strike: f.strike, color, ..Default::default() }
    }

    fn text(&self, p: &Props, t: &Text) -> TextBody {
        let align = ["left", "left", "center", "right", "justify", "left", "left", "justify"][(t.look >> 1 & 7) as usize];
        let para = || Para { align: align.into(), ..Default::default() };
        let mut paragraphs = vec![para()];
        let first = t.runs.first().map_or(t.empty, |r| r.1);
        let mut from = vec![(0, first)];
        from.extend(t.runs.iter().copied().filter(|r| r.0 > 0));
        for (i, &(start, font)) in from.iter().enumerate() {
            let end = from.get(i + 1).map_or(t.units.len(), |r| r.0).clamp(start, t.units.len());
            for (k, line) in plain(&t.units[start..end]).split('\n').enumerate() {
                if k > 0 {
                    paragraphs.push(para());
                }
                if let (false, Some(p)) = (line.is_empty(), paragraphs.last_mut()) {
                    p.runs.push(self.run(font, line));
                }
            }
        }
        for p in paragraphs.iter_mut().filter(|p| p.runs.is_empty()) {
            // An empty line keeps the size of its text.
            p.runs.push(self.run(first, ""));
        }
        let inset = |id, usual| r2(p.length(id).unwrap_or(usual));
        TextBody {
            paragraphs,
            v_align: ["top", "top", "middle", "bottom", "middle", "top", "top", "middle"][(t.look >> 4 & 7) as usize].into(),
            insets: [inset(0x0081, 7.2), inset(0x0082, 3.6), inset(0x0083, 7.2), inset(0x0084, 3.6)],
            autofit: if p.on(0x00BF, 1) == Some(true) { "resize" } else { "none" }.into(),
            wrap: p.get(0x0085) != Some(2),
            vertical: t.turn != 0,
            ..Default::default()
        }
    }

    /// Decorative text.
    fn art(&self, sp: &Sp) -> El {
        let p = &sp.props;
        let mut el = El::new("wordart", 0.0, 0.0, 0.0, 0.0);
        let font = p.text(0x00C5);
        let mut a = json!({
            "text": p.text(0x00C0).replace("\r\n", "\n").replace('\r', "\n"),
            "font": if font.is_empty() { "Arial" } else { &font },
            "size": r2(p.fixed(0x00C3).unwrap_or(36.0)),
            "bold": p.on(0x00FF, 5) == Some(true),
            "italic": p.on(0x00FF, 4) == Some(true),
            "align": match p.get(0x00C2) { Some(2) => "left", Some(3) => "right", _ => "center" },
            "warp": WARPS.iter().find(|w| w.0 == sp.spt).map_or("none", |w| w.1),
        });
        a["fill"] = match self.fill(p) {
            Fill::None => json!({ "kind": "none" }),
            Fill::Solid { color, .. } => json!({ "kind": "solid", "color": color }),
            Fill::Gradient { stops, angle, .. } => json!({ "kind": "gradient", "color": stops[0].color, "color2": stops[stops.len() - 1].color, "angle": angle }),
            _ => json!({ "kind": "solid", "color": self.color(p, p.get(0x0181).unwrap_or(0)) }),
        };
        if let Some(l) = self.line(p, true) {
            a["outline"] = json!({ "color": l.color, "width": l.width });
        }
        if let Some(s) = self.shadow(p) {
            a["shadow"] = json!({ "color": s.color, "opacity": s.alpha, "dx": s.dx, "dy": s.dy, "blur": s.blur });
        }
        el.art = Some(a);
        el
    }

    /// The macro a press on the object runs.
    fn action(&self, o: &Object) -> Option<String> {
        let d = o.parts().into_iter().find(|p| p.0 == 0x04)?.1;
        let name = decode(tokens(d), &[], (0, 0), self.cx.fx)?;
        let name = name.rsplit('!').next()?.trim_matches('\'').to_string();
        (!name.is_empty() && !name.contains('#')).then_some(name)
    }

    /// A form control.
    fn control(&mut self, kind: &str, o: &Object, at: [f64; 4], alt: String) {
        let caption = o.text.as_ref().map(|t| plain(&t.units)).unwrap_or_default();
        let mut c = Control { id: format!("k{}", self.controls.len() + 1), kind: kind.into(), caption, alt: non_empty(alt), ..Default::default() };
        [c.x, c.y, c.w, c.h] = at;
        for (ft, d) in o.parts() {
            let n = |at: usize| u16_at(d, at) as i16 as f64;
            match ft {
                0x04 => c.macro_name = self.action(o),
                0x0C if matches!(kind, "spin" | "scroll") => {
                    (c.value, c.min, c.max, c.step) = (Some(n(4)), Some(n(6)), Some(n(8)), Some(n(10)));
                    if kind == "scroll" {
                        (c.page, c.horizontal) = (Some(n(12)), Some(n(14) != 0.0));
                    }
                }
                0x0E | 0x14 => c.link = self.reference(tokens(d)),
                0x12 => c.value = Some(n(0)),
                0x11 => {
                    if n(2) != 0.0 || self.option_group == 0 {
                        self.option_group += 1;
                    }
                    c.group = Some(format!("g{}", self.option_group));
                }
                0x13 => {
                    let cb = u16_at(d, 0) as usize;
                    c.range = self.reference(tokens(d.get(2..).filter(|_| cb > 0).unwrap_or(&[])));
                    c.value = Some(n(cb + 4));
                    if kind == "dropdown" {
                        c.lines = Some(u16_at(d, cb + 12) as u32).filter(|v| *v > 0);
                    }
                }
                _ => {}
            }
        }
        self.controls.push(c);
    }

    /// Ties the connectors to what they hold on to: (start, end, connector, side at the start, side at the end).
    fn connect(&mut self, rules: &[[u32; 5]]) {
        let mut ends: HashMap<String, Conn> = HashMap::new();
        for [a, b, line, sa, sb] in rules {
            let glue = |id: &u32, site: &u32| {
                let (id, shape) = self.ids.get(id)?;
                // An outline may have more places than its four sides.
                let side = side_sites(shape).iter().position(|s| s == site).map_or((*site).min(3), |i| i as u32);
                Some(Glue { id: id.clone(), site: side })
            };
            let conn = Conn { start: glue(a, sa), end: glue(b, sb) };
            if let (Some((id, _)), true) = (self.ids.get(line), conn.start.is_some() || conn.end.is_some()) {
                ends.insert(id.clone(), conn);
            }
        }
        for s in &mut self.shapes {
            s.el.walk_mut(&mut |e| {
                if e.kind == "line" {
                    e.conn = ends.remove(&e.id);
                }
            });
        }
    }
}

#[cfg(test)]
#[path = "objects_tests.rs"]
mod tests;
