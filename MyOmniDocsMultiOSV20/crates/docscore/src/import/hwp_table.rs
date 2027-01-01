//! A table of the HWP family (5.x, 3.0 and the package format) made into the model's: what hwp.rs,
//! hwp3.rs and hwpx.rs read of it is the same here. The columns are worked out from the cells' own
//! widths (rows may divide the table each in its own way), the rows from their heights.

use super::hwpdoc::{Mapper, UNIT_PT};
use crate::cellborders;
use crate::model::*;
use crate::objx::CellX;
use crate::tablefx::{TablePlace, Zone};
use crate::util::round2;
use std::collections::HashMap;

/// Sizes are HWPUNIT, sides stand in the file's order: left, right, top, bottom.
#[derive(Default)]
pub struct RawTable {
    pub rows: usize,
    pub spacing: i64,
    pub pad: [i64; 4],
    /// How it goes over pages: 0 not at all, 1 between cells, 2 between lines.
    pub split: u8,
    pub repeat: bool,
    pub fill: usize,
    pub zones: Vec<([u16; 4], usize)>,
    pub cells: Vec<RawCell>,
    pub place: RawPlace,
    pub caption: Option<RawCaption>,
}

#[derive(Default)]
pub struct RawCell {
    pub row: usize,
    pub col: usize,
    pub rowspan: u32,
    pub colspan: u32,
    pub width: i64,
    pub height: i64,
    /// Its own room (else the table's).
    pub pad: Option<[i64; 4]>,
    pub protect: bool,
    pub heading: bool,
    pub in_form: bool,
    pub name: String,
    /// "" across, down (letters on their side), vertical (upright).
    pub direction: &'static str,
    /// 0 breaks into lines, 1 the letters move together, 2 stays on one line.
    pub wrap: u8,
    /// 0 top, 1 middle, 2 bottom.
    pub valign: u8,
    pub fill: usize,
    pub blocks: Vec<Block>,
}

/// Where an object stands (its numbers as the binary format has them).
#[derive(Default, Clone)]
pub struct RawPlace {
    pub as_char: bool,
    /// 0 paper, 1 page, 2 paragraph; 0 top, 1 centre, 2 bottom, 3 inside, 4 outside.
    pub rel_v: u8,
    pub align_v: u8,
    /// 0 paper, 1 page, 2 column, 3 paragraph; 0 left, 1 centre, 2 right, 3 inside, 4 outside.
    pub rel_h: u8,
    pub align_h: u8,
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
    /// 0 square, 1 above and below, 2 behind, 3 in front.
    pub wrap: u8,
    /// 0 both, 1 left, 2 right, 3 the larger side.
    pub side: u8,
    pub in_text: bool,
    pub overlap: bool,
    pub locked: bool,
    pub fixed: bool,
    pub hold: bool,
    pub leads: bool,
    pub z: i32,
    pub outer: [i64; 4],
    pub alt: String,
}

impl RawPlace {
    /// From the property of a control's head.
    pub fn of(prop: u32) -> RawPlace {
        let bits = |at: u32, mask: u32| ((prop >> at) & mask) as u8;
        RawPlace {
            as_char: prop & 1 != 0,
            rel_v: bits(3, 3),
            align_v: bits(5, 7),
            rel_h: bits(8, 3),
            align_h: bits(10, 7),
            in_text: prop & (1 << 13) != 0,
            overlap: prop & (1 << 14) != 0,
            locked: prop & (1 << 30) != 0,
            fixed: prop & (1 << 20) != 0,
            leads: prop & 4 != 0,
            wrap: bits(21, 7),
            side: bits(24, 3),
            ..Default::default()
        }
    }
}

#[derive(Default)]
pub struct RawCaption {
    /// 0 left, 1 right, 2 above, 3 under.
    pub side: u8,
    pub full: bool,
    pub width: i64,
    pub gap: i64,
    /// 0 top, 1 middle, 2 bottom (beside the table).
    pub valign: u8,
    pub blocks: Vec<Block>,
}

/// The paragraph that holds the table.
#[derive(Default, Clone)]
pub struct Host {
    pub align: String,
    /// pt: the space above and under it, between its lines, and its left edge.
    pub above: f32,
    pub below: f32,
    pub gap: f32,
    pub left: f32,
}

fn pt(v: i64) -> f32 {
    round2(v as f32 / UNIT_PT)
}
/// Left, right, top, bottom → top, right, bottom, left (pt).
fn room([l, r, t, b]: [i64; 4]) -> Vec<f32> {
    // (A room below nothing is written as a number that wraps round.)
    [t, r, b, l].map(|v| pt(i64::from(v as i32).max(0))).to_vec()
}

/// The plain text of a caption, for what keeps no more of it.
pub fn caption_line(blocks: &[Block]) -> String {
    blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain().trim().to_string()) } else { None }).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ")
}

/// The pictures (their ids in the file) its cells and areas are filled with.
pub fn pictures(mapper: &Mapper, raw: &RawTable) -> Vec<String> {
    let mut out: Vec<String> = raw.cells.iter().map(|c| c.fill).chain(raw.zones.iter().map(|z| z.1)).chain([raw.fill]).filter_map(|id| Some(mapper.h.fills.get(&id)?.x.picture.as_ref()?.src.clone())).collect();
    out.sort();
    out.dedup();
    out
}

/// The label a caption's number counts under, by its kind (HWP's number).
pub fn number_label(kind: u32) -> Option<&'static str> {
    [None, None, None, Some("Figure"), Some("Table"), Some("Equation")].get(kind as usize).copied().flatten()
}

/// A small picture of dots side by side is a pattern here (export/hwp_table.rs writes it so).
fn dots(x: &mut crate::objx::CellX, color: &mut String) {
    let Some(src) = x.picture.as_ref().filter(|p| p.mode == "tile").and_then(|p| crate::util::parse_data_url(&p.src)) else { return };
    let Some((name, ink, paper)) = crate::tablefx::dots_of_tile(&src.1) else { return };
    (x.pattern, x.pattern_color, x.picture) = (name.into(), ink, None);
    *color = if paper == "#ffffff" { String::new() } else { paper };
}

pub fn table(mapper: &Mapper, raw: RawTable, host: &Host, pictures: &HashMap<String, String>) -> Table {
    let look = |fill: usize| {
        let mut x = mapper.h.fills.get(&fill).map(|f| f.x.clone()).unwrap_or_default();
        if let Some(p) = &mut x.picture {
            match pictures.get(&p.src) {
                Some(src) => p.src = src.clone(),
                None => x.picture = None,
            }
        }
        x
    };
    let RawTable { rows, mut cells, place, .. } = raw;
    cells.retain(|c| c.row < 65_536 && c.col < 1024 && c.rowspan < 65_536 && c.colspan <= 1024);
    let widths = columns(&mut cells, place.width, raw.spacing);
    let rows = rows.max(cells.iter().map(|c| c.row + 1).max().unwrap_or(0)).min(65_536);
    let heights = row_heights(&cells, rows, raw.pad);
    cells.sort_by_key(|c| (c.row, c.col));
    cells.dedup_by_key(|c| (c.row, c.col));
    let headings = heading_rows(&cells, rows, raw.repeat);

    let lines = mapper.has_borders(raw.fill) || cells.iter().any(|c| mapper.has_borders(c.fill));
    let mut table = Table { borders: if lines { "grid" } else { "none" }.into(), widths, header_rows: headings as u32, ..Default::default() };
    table.rows = heights.iter().map(|h| Row { height: pt(*h), ..Default::default() }).collect();
    for c in cells {
        let mut x = look(c.fill);
        x.margins = c.pad.map(room).unwrap_or_default();
        x.direction = c.direction.into();
        (x.squeeze, x.no_wrap) = (c.wrap == 1, c.wrap == 2);
        (x.name, x.protect, x.in_form) = (c.name, c.protect, c.in_form);
        x.heading = c.heading != (c.row < headings);
        let mut blocks = c.blocks;
        if blocks.is_empty() {
            blocks.push(Block::para("p", ""));
        }
        table.rows[c.row].cells.push(Cell {
            blocks,
            // (`whole_grid` takes the column out again.)
            colspan: c.colspan.max(1) | (c.col as u32) << 12,
            rowspan: c.rowspan.max(1),
            shading: mapper.cell_color(c.fill),
            valign: ["", "middle", "bottom", ""][usize::from(c.valign & 3)].into(),
            borders: mapper.sides(c.fill),
            x,
        });
    }
    table.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| dots(&mut c.x, &mut c.shading));
    whole_grid(&mut table);
    meet(&mut table);

    let x = &mut table.x;
    x.plain_heads = headings > 0;
    x.no_repeat = !raw.repeat;
    x.tight = true;
    x.margins = room(raw.pad);
    x.spacing = pt(raw.spacing);
    (x.whole, x.keep_rows) = (raw.split == 0, raw.split == 1);
    x.outer = room(place.outer);
    (x.locked, x.fixed) = (place.locked, place.fixed);
    x.alt = place.alt.clone();
    x.zones = raw
        .zones
        .iter()
        .map(|(at, fill)| Zone { at: *at, borders: mapper.sides(*fill), color: mapper.fill_color(*fill), x: look(*fill) })
        .collect();
    // (The lines of the table itself: the outer edge of its cells repeats them, unless the cells have a space between them.)
    if raw.spacing > 0 && mapper.has_borders(raw.fill) {
        x.zones.insert(0, Zone { at: [0, 0, u16::MAX, u16::MAX], borders: mapper.sides(raw.fill), color: mapper.cell_color(raw.fill), x: look(raw.fill) });
    }
    // (Its own fill lies under those of its cells, white too.)
    else if !mapper.cell_color(raw.fill).is_empty() || !look(raw.fill).fill_images().is_empty() {
        x.zones.insert(0, Zone { at: [0, 0, u16::MAX, u16::MAX], borders: Vec::new(), color: mapper.cell_color(raw.fill), x: look(raw.fill) });
    }
    x.zones.iter_mut().for_each(|z| dots(&mut z.x, &mut z.color));
    if let Some(c) = raw.caption {
        x.caption_side = ["left", "right", "", "bottom"][usize::from(c.side & 3)].into();
        (x.caption_gap, x.caption_full) = (pt(c.gap), c.full);
        if c.side < 2 {
            x.caption_width = pt(c.width);
            x.caption_valign = ["", "middle", "bottom", ""][usize::from(c.valign & 3)].into();
        }
        table.caption = caption_line(&c.blocks);
        table.caption_blocks = c.blocks;
    }
    let sides = ["", "center", "right", "inside", "outside"];
    let side = |n: u8| sides.get(usize::from(n)).copied().unwrap_or("").to_string();
    let p = &mut table.x.place;
    *p = TablePlace { as_char: place.as_char, z: place.z, hold: place.hold, leads: place.leads, ..Default::default() };
    if place.as_char {
        (p.above, p.below, p.gap) = (round2(host.above.max(0.0)), round2(host.below.max(0.0)), round2(host.gap));
        p.y = pt(place.y);
        table.align = if matches!(host.align.as_str(), "center" | "right") { host.align.clone() } else { String::new() };
        table.x.indent = round2(host.left.max(0.0));
    } else {
        p.anchored = true;
        p.rel_h = ["paper", "page", "column", "para"][usize::from(place.rel_h & 3)].into();
        p.rel_v = ["paper", "page", "para", "para"][usize::from(place.rel_v & 3)].into();
        p.align_h = side(place.align_h);
        p.align_v = side(place.align_v).replace("right", "bottom");
        (p.x, p.y) = (pt(place.x), pt(place.y));
        p.side = ["", "left", "right", "largest"][usize::from(place.side & 3)].into();
        (p.free, p.overlap) = (!place.in_text, place.overlap);
        table.wrap = ["square", "", "behind", "front"].get(usize::from(place.wrap)).copied().unwrap_or("").into();
        table.align = match place.align_h {
            1 => "center".into(),
            2 | 4 => "right".into(),
            _ => String::new(),
        };
    }
    table
}

/// How many rows at the top are headings that repeat: those with heading cells.
fn heading_rows(cells: &[RawCell], rows: usize, repeat: bool) -> usize {
    if !repeat || rows < 2 {
        return 0;
    }
    let mut n = 0;
    while n < rows {
        let row: Vec<&RawCell> = cells.iter().filter(|c| c.row <= n && n < c.row + c.rowspan.max(1) as usize).collect();
        if row.is_empty() || !row.iter().any(|c| c.heading) {
            break;
        }
        n = row.iter().filter(|c| c.heading).map(|c| c.row + c.rowspan.max(1) as usize).max().unwrap_or(n + 1).max(n + 1);
    }
    n.min(rows - 1)
}

/// What a cell of one row is at least as high as, whatever height it was given: its room and a line of each of its paragraphs.
fn least(c: &RawCell, pad: [i64; 4]) -> i64 {
    let [_, _, top, bottom] = c.pad.unwrap_or(pad).map(|v| i64::from(v as i32).max(0));
    let mut text = 0.0f32;
    let mut under = 0.0f32;
    for b in &c.blocks {
        let Block::Paragraph(p) = b else { return 0 };
        let runs = p.inlines.iter().filter_map(|i| if let Inline::Text(r) = i { Some(r.marks.size) } else { None }).fold(0.0f32, f32::max);
        // (A size that comes from its style is not known here: a small one.)
        let size = [runs, p.x.mark_size, 9.0].into_iter().find(|s| *s > 0.0).unwrap_or(9.0);
        let line = if p.x.line_rule == "em" { p.line_height.unwrap_or(1.0).max(1.0) * size } else { size };
        text += line;
        under = line - size;
    }
    // (The space of the last line is no part of the cell.)
    top + bottom + ((text - under) * 100.0) as i64
}

/// The height of every row: that of its cells; what a cell over several rows needs more goes to its last.
/// (The rows grow with their text: what such a cell needs more is counted from the heights they really have.)
fn row_heights(cells: &[RawCell], rows: usize, pad: [i64; 4]) -> Vec<i64> {
    let mut heights = vec![0i64; rows];
    let mut grown = vec![0i64; rows];
    // (Some files have a height with the sign bit set: none.)
    let of = |c: &RawCell| if (0..0x4000_0000).contains(&c.height) { c.height } else { 0 };
    for c in cells.iter().filter(|c| c.rowspan <= 1 && c.row < rows) {
        heights[c.row] = heights[c.row].max(of(c));
        grown[c.row] = grown[c.row].max(of(c)).max(least(c, pad));
    }
    let mut tall: Vec<&RawCell> = cells.iter().filter(|c| c.rowspan > 1 && c.row < rows).collect();
    tall.sort_by_key(|c| (c.rowspan, c.row));
    for c in tall {
        let end = (c.row + c.rowspan as usize).min(rows);
        let now: i64 = grown[c.row..end].iter().sum();
        let more = of(c) - now;
        if more <= 0 {
            continue;
        }
        // Rows nothing says the height of share it.
        let empty: Vec<usize> = (c.row..end).filter(|r| heights[*r] == 0).collect();
        if empty.is_empty() {
            // (The last one has the height it grew to already.)
            heights[end - 1] = heights[end - 1].max(grown[end - 1]) + more;
            grown[end - 1] = heights[end - 1];
        } else {
            let each = more / empty.len() as i64;
            for r in &empty {
                heights[*r] = grown[*r] + each;
                grown[*r] = heights[*r];
            }
            heights[empty[0]] += more - each * empty.len() as i64;
            grown[empty[0]] = heights[empty[0]];
        }
    }
    heights
}

/// The columns' widths (pt) from the cells'. Where rows divide the table each in its own way, the columns
/// become as many as there are edges, and the cells' places and spans go with them.
fn columns(cells: &mut [RawCell], total: i64, spacing: i64) -> Vec<f32> {
    let n = cells.iter().map(|c| c.col + c.colspan.max(1) as usize).max().unwrap_or(0);
    if n == 0 {
        return Vec::new();
    }
    let widths = solve(cells, n, total);
    if spacing == 0 {
        if let Some((edges, places)) = own_edges(cells, &widths) {
            for (c, (from, to)) in cells.iter_mut().zip(places) {
                c.col = from;
                c.colspan = (to - from) as u32;
            }
            return edges.windows(2).map(|e| pt(e[1] - e[0])).collect();
        }
    }
    widths.iter().map(|w| pt((*w).max(1))).collect()
}

fn solve(cells: &[RawCell], n: usize, total: i64) -> Vec<i64> {
    let mut widths = vec![0i64; n];
    // Cells of one column say it: the width most of them have.
    for (c, w) in widths.iter_mut().enumerate() {
        let mut seen: Vec<(i64, usize)> = Vec::new();
        for cell in cells.iter().filter(|x| x.col == c && x.colspan <= 1 && x.width > 0) {
            match seen.iter_mut().find(|(v, _)| (*v - cell.width).abs() <= 8) {
                Some(s) => s.1 += 1,
                None => seen.push((cell.width, 1)),
            }
        }
        *w = seen.iter().max_by_key(|(v, k)| (*k, *v)).map_or(0, |s| s.0);
    }
    // Then those over several: what is left for the columns not known yet, the surest first.
    loop {
        let mut best: Option<(usize, usize, i64, Vec<usize>)> = None;
        for c in cells.iter().filter(|c| c.colspan > 1 && c.width > 0) {
            let span = c.col..(c.col + c.colspan as usize).min(n);
            let open: Vec<usize> = span.clone().filter(|k| widths[*k] == 0).collect();
            if open.is_empty() {
                continue;
            }
            let left = c.width - span.map(|k| widths[k]).sum::<i64>();
            let rank = (open.len(), usize::from(left <= 0));
            if best.as_ref().is_none_or(|b| rank < (b.0, b.1)) {
                best = Some((rank.0, rank.1, left, open));
            }
        }
        let Some((_, _, left, open)) = best else { break };
        let each = (left / open.len() as i64).max(100);
        for k in open {
            widths[k] = each;
        }
    }
    let open = widths.iter().filter(|w| **w == 0).count() as i64;
    if open > 0 {
        let left = ((total - widths.iter().sum::<i64>()) / open).max(1000);
        widths.iter_mut().filter(|w| **w == 0).for_each(|w| *w = left);
    }
    widths
}

/// Edges nearer than this (HWPUNIT) are one.
const NEAR: i64 = 60;

/// The edges of the cells as every row's own widths place them, and each cell's first and last one; None
/// where the plain columns say the same, or where the rows do not fit together.
#[allow(clippy::type_complexity)]
fn own_edges(cells: &[RawCell], widths: &[i64]) -> Option<(Vec<i64>, Vec<(usize, usize)>)> {
    let plain: Vec<i64> = std::iter::once(0).chain(widths.iter().scan(0, |x, w| { *x += w; Some(*x) })).collect();
    let end = *plain.last()?;
    let rows = cells.iter().map(|c| c.row + c.rowspan.max(1) as usize).max()?;
    let mut order: Vec<usize> = (0..cells.len()).collect();
    order.sort_by_key(|i| (cells[*i].row, cells[*i].col));
    let mut at: Vec<Option<(i64, i64)>> = vec![None; cells.len()];
    let mut wrong = false;
    for r in 0..rows {
        let mut row: Vec<usize> = order.iter().copied().filter(|i| cells[*i].row <= r && r < cells[*i].row + cells[*i].rowspan.max(1) as usize).collect();
        row.sort_by_key(|i| cells[*i].col);
        let (mut x, mut col) = (0i64, 0usize);
        let mut mine = Vec::new();
        for i in row {
            let c = &cells[i];
            if c.col != col {
                return None;
            }
            col += c.colspan.max(1) as usize;
            let (from, to) = at[i].unwrap_or((x, x + c.width));
            // (A cell from the rows above stands where they put it.)
            if (from - x).abs() > NEAR {
                return None;
            }
            mine.push((i, from, to));
            x = to;
        }
        // A row that does not reach the table's edge is not drawn by its own widths.
        if col != widths.len() || (x - end).abs() > NEAR * 2 {
            return None;
        }
        for (i, from, to) in mine {
            let c = &cells[i];
            wrong |= (plain[c.col] - from).abs() > NEAR || (plain[c.col + c.colspan.max(1) as usize] - to).abs() > NEAR;
            at[i] = Some((from, to));
        }
    }
    if !wrong {
        return None;
    }
    let mut all: Vec<i64> = at.iter().flatten().flat_map(|(a, b)| [*a, *b]).collect();
    all.sort_unstable();
    let mut edges: Vec<i64> = Vec::new();
    for v in all {
        if edges.last().is_none_or(|e| v - e > NEAR) {
            edges.push(v);
        }
    }
    let index = |v: i64| (0..edges.len()).min_by_key(|k| (edges[*k] - v).abs()).unwrap_or(0);
    let places: Vec<(usize, usize)> = at.iter().map(|p| p.map_or((0, 1), |(a, b)| (index(a), index(b)))).collect();
    if places.iter().any(|(a, b)| b <= a) || edges.len() > 1024 {
        return None;
    }
    Some((edges, places))
}

/// A file may leave out cells: the grid needs something there.
fn whole_grid(table: &mut Table) {
    let columns = table.widths.len();
    let mut until = vec![0usize; columns];
    for r in 0..table.rows.len() {
        let mut at = 0;
        let cells = std::mem::take(&mut table.rows[r].cells);
        let mut out: Vec<Cell> = Vec::with_capacity(cells.len());
        let empty = || Cell { blocks: vec![Block::para("p", "")], borders: vec!["none".into(); 4], ..Default::default() };
        for c in cells {
            // (The column it stands in comes in its span's high part.)
            let (from, span) = ((c.colspan >> 12) as usize, (c.colspan & 0xFFF) as usize);
            while at < from {
                if until.get(at).is_none_or(|u| *u <= r) {
                    out.push(empty());
                }
                at += 1;
            }
            for k in from..(from + span).min(columns) {
                until[k] = r + c.rowspan as usize;
            }
            at = from + span;
            out.push(Cell { colspan: span as u32, ..c });
        }
        while at < columns {
            if until[at] <= r {
                out.push(empty());
            }
            at += 1;
        }
        table.rows[r].cells = out;
    }
}

/// A side without a line that lets the neighbours' lines show.
const OPEN: &str = "0pt solid #000000";

/// Where two cells meet, the line either of them has is drawn: both sides say it.
fn meet(table: &mut Table) {
    let mut at = std::collections::HashMap::new();
    for (r, row) in table.rows.iter().enumerate() {
        for (c, cell) in row.cells.iter().enumerate() {
            at.insert(std::ptr::from_ref(cell) as usize, (r, c));
        }
    }
    let cover = covered(table, &at);
    let side = |p: (usize, usize), s: usize| {
        let cell = &table.rows[p.0].cells[p.1];
        (cell.borders.get(s).cloned().unwrap_or_default(), cell.x.kinds.get(s).cloned().unwrap_or_default())
    };
    let heavy = |(b, k): &(String, String)| cellborders::parts(b).map_or(0.0, |(w, style, _)| w + if style == "double" || !k.is_empty() { 0.05 } else { 0.0 });
    // What is drawn along every side, neighbour by neighbour.
    let mut drawn: HashMap<((usize, usize), usize), Vec<(String, String)>> = HashMap::new();
    for (r, line) in cover.iter().enumerate() {
        for (c, me) in line.iter().enumerate() {
            let Some(me) = me else { continue };
            for (s, other) in [(cellborders::RIGHT, line.get(c + 1)), (cellborders::BOTTOM, cover.get(r + 1).and_then(|l| l.get(c)))] {
                let Some(Some(other)) = other else { continue };
                if other == me {
                    continue;
                }
                let back = (s + 2) % 4;
                let (mine, theirs) = (side(*me, s), side(*other, back));
                let line = if heavy(&theirs) > heavy(&mine) + 0.01 { theirs } else { mine };
                drawn.entry((*me, s)).or_default().push(line.clone());
                drawn.entry((*other, back)).or_default().push(line);
            }
        }
    }
    for (((r, c), s), lines) in drawn {
        let cell = &mut table.rows[r].cells[c];
        if cell.borders.len() < 4 {
            continue;
        }
        if lines.windows(2).any(|w| w[0] != w[1]) {
            // (No line of its own, but it leaves theirs to the neighbours.)
            if cellborders::parts(&cell.borders[s]).is_none() {
                cell.borders[s] = OPEN.into();
            }
            continue;
        }
        let Some((border, kind)) = lines.into_iter().next() else { continue };
        cell.borders[s] = border;
        if !kind.is_empty() || cell.x.kinds.len() > s {
            cell.x.kinds.resize(5, String::new());
            cell.x.kinds[s] = kind;
            if cell.x.kinds.iter().all(String::is_empty) {
                cell.x.kinds.clear();
            }
        }
    }
}

/// Which cell (row, index) lies over every place of the grid.
fn covered(table: &Table, at: &std::collections::HashMap<usize, (usize, usize)>) -> Vec<Vec<Option<(usize, usize)>>> {
    let mut place: Vec<Vec<Option<(usize, usize)>>> = table.grid().iter().map(|l| l.iter().map(|s| s.and_then(|c| at.get(&(std::ptr::from_ref(c) as usize)).copied())).collect()).collect();
    let starts: Vec<(usize, usize, (usize, usize))> = place.iter().enumerate().flat_map(|(r, l)| l.iter().enumerate().filter_map(move |(c, p)| p.map(|p| (r, c, p)))).collect();
    for (r, c, (ri, ci)) in starts {
        let cell = &table.rows[ri].cells[ci];
        for line in place.iter_mut().skip(r).take(cell.rowspan.max(1) as usize) {
            for slot in line.iter_mut().skip(c).take(cell.colspan.max(1) as usize) {
                *slot = Some((ri, ci));
            }
        }
    }
    place
}

/// A border fill's finer parts (hwpdoc.rs Fill::x) from its property's bits and the one line its corner and middle lines have.
pub fn cross(prop: u16, line: &str) -> CellX {
    let mut x = CellX::default();
    if line.is_empty() {
        return x;
    }
    if (prop >> 5) & 7 != 0 {
        x.diagonal_down = line.into();
    }
    if (prop >> 2) & 7 != 0 {
        x.diagonal_up = line.into();
    }
    x.bent = (prop >> 8) & 7 != 0 && (prop >> 2) & 0x3F != 0;
    if prop & (1 << 13) != 0 {
        let (across, upright) = (prop & (1 << 8) != 0, prop & (1 << 10) != 0);
        if across || !upright {
            x.middle_h = line.into();
        }
        if upright || !across {
            x.middle_v = line.into();
        }
    }
    x
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cell(row: usize, col: usize, rowspan: u32, colspan: u32, width: i64, height: i64) -> RawCell {
        RawCell { row, col, rowspan, colspan, width, height, ..Default::default() }
    }

    #[test]
    fn widths_come_from_whatever_cells_say_them() {
        // No cell of one column in the middle: known from the cells over it.
        let mut cells = vec![cell(0, 0, 1, 2, 3000, 500), cell(0, 2, 1, 1, 2000, 500), cell(1, 0, 1, 1, 1000, 500), cell(1, 1, 1, 2, 4000, 500)];
        assert_eq!(columns(&mut cells, 5000, 0), [10.0, 20.0, 20.0]);
    }

    #[test]
    fn rows_divided_each_in_its_own_way() {
        let mut cells = vec![cell(0, 0, 1, 1, 1000, 1), cell(0, 1, 1, 1, 5000, 1), cell(1, 0, 1, 1, 4000, 1), cell(1, 1, 1, 1, 2000, 1), cell(2, 0, 1, 1, 1000, 1), cell(2, 1, 1, 1, 5000, 1)];
        assert_eq!(columns(&mut cells, 6000, 0), [10.0, 30.0, 20.0]);
        assert_eq!(cells.iter().map(|c| (c.col, c.colspan)).collect::<Vec<_>>(), [(0, 1), (1, 2), (0, 2), (2, 1), (0, 1), (1, 2)]);
    }

    #[test]
    fn heights_with_a_cell_over_two_rows() {
        let cells = vec![cell(0, 0, 2, 1, 1, 3000), cell(0, 1, 1, 1, 1, 1000), cell(1, 1, 1, 1, 1, 1500)];
        assert_eq!(row_heights(&cells, 2, [0; 4]), [1000, 2000]);
        assert_eq!(row_heights(&cells[..2], 2, [0; 4]), [1000, 2000]);
        // The first row is higher than it says: a line of 10 points in a room of 5 above and below.
        let mut cells = cells;
        cells[1].blocks = vec![Block::para("p", "a")];
        if let Block::Paragraph(p) = &mut cells[1].blocks[0] {
            p.x.mark_size = 10.0;
        }
        assert_eq!(row_heights(&cells, 2, [0, 0, 500, 500]), [1000, 1500]);
    }
}
