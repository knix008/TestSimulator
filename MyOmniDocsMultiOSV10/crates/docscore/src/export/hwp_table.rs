//! A table for the HWP family's writers: everything a file says of it as the format's own numbers
//! (import/hwp_table.rs RawTable), worked out once; hwp.rs and hwpx.rs only write them down.

use super::hwp::{ctrl_id, Buf};
use super::hwpplan::{self, unit, FillPr, Plan};
use crate::cellborders::{self, BOTTOM, LEFT, RIGHT, TOP};
use crate::import::hwp_table::{RawCaption, RawCell, RawPlace, RawTable};
use crate::model::*;
use crate::objx::CellX;
use crate::util;

pub struct Laid<'t> {
    pub raw: RawTable,
    /// What each of `raw.cells` holds.
    pub cells: Vec<&'t Cell>,
    pub cols: usize,
    /// The paragraph it stands in.
    pub host: Paragraph,
}

/// The paragraphs of a table's caption.
pub fn caption_blocks(t: &Table) -> Vec<Block> {
    if !t.caption_blocks.is_empty() {
        return t.caption_blocks.clone();
    }
    if t.caption.is_empty() { Vec::new() } else { vec![Block::Paragraph(Paragraph::text("caption", &t.caption))] }
}

/// The kind of a caption's number by its label (import/hwp_table.rs `number_label`).
pub fn number_kind(field: &str) -> Option<(u32, &str)> {
    let mut parts = field.strip_prefix("seq:")?.split(':');
    let kind = match parts.next()? {
        "Figure" | "그림" => 3,
        "Table" | "표" => 4,
        "Equation" | "수식" => 5,
        _ => return None,
    };
    Some((kind, parts.next().unwrap_or("1")))
}

/// Left, right, top, bottom (HWPUNIT) from top, right, bottom, left (pt).
fn room(m: &[f32], usual: [i64; 4]) -> [i64; 4] {
    if m.len() == 4 { [m[3], m[1], m[0], m[2]].map(unit) } else { usual }
}

/// The line a side of a cell has from its table (a side with no line of its own).
fn usual_side(table: &Table, side: usize, at: [usize; 4], rows: usize, cols: usize) -> &'static str {
    const THIN: &str = "0.34pt solid #000000";
    let [r, c, h, w] = at;
    let edge = match side {
        TOP => r == 0,
        BOTTOM => r + h >= rows,
        LEFT => c == 0,
        _ => c + w >= cols,
    };
    match table.borders.as_str() {
        "none" => "none",
        "horizontal" => if side == BOTTOM || (side == TOP && r > 0) { THIN } else { "none" },
        "outer" => if edge { THIN } else { "none" },
        "thick" if edge => "1.42pt solid #000000",
        _ => THIN,
    }
}

impl Plan {
    /// A cell's (or an area's) look as a border fill: sides all given.
    fn look(&mut self, shading: &str, sides: Vec<String>, x: &CellX) -> usize {
        let mut color = util::rgb(&util::normalize_color(shading));
        let mut hatch = None;
        let mut dots = None;
        if !x.pattern.is_empty() {
            let ink = util::rgb(&x.pattern_color).unwrap_or((0, 0, 0));
            match hwpplan::HATCHES.iter().position(|h| *h == x.pattern) {
                Some(kind) => hatch = Some((kind as u8, ink)),
                // Dots have no hatch there: a small picture of them, side by side (and the colour they make from afar).
                None => dots = crate::tablefx::shade_tile(&x.pattern, if x.pattern_color.is_empty() { "#808080" } else { &x.pattern_color }, shading),
            }
            if dots.is_some() {
                color = Some(x.seen_from_afar(color));
            }
        }
        let dots = dots.map(|png| crate::tablefx::CellPicture { src: util::data_url(&png, "a.png"), mode: "tile".into(), ..Default::default() });
        let picture = dots.as_ref().or(x.picture.as_ref()).and_then(|p| Some((self.picture(&Image { src: p.src.clone(), ..Default::default() })?.0, crate::tablefx::CellPicture { src: String::new(), ..p.clone() })));
        let kinds = if x.kinds.iter().any(|k| !k.is_empty()) { x.kinds.clone() } else { Vec::new() };
        self.fill_all(FillPr { color, hatch, sides, diagonals: [x.diagonal_down.clone(), x.diagonal_up.clone()], middles: [x.middle_h.clone(), x.middle_v.clone()], bent: x.bent, kinds, gradient: x.gradient.clone(), picture, ..Default::default() })
    }

    pub fn table<'t>(&mut self, t: &'t Table) -> Laid<'t> {
        let grid = t.grid();
        let rows = grid.len();
        let cols = grid.first().map_or(0, |r| r.len());
        let widths = hwpplan::column_widths(t, cols, self.text_width);
        let x = &t.x;
        let pad = room(&x.margins, [510, 510, 141, 141]);
        let heights: Vec<i64> = t
            .rows
            .iter()
            .map(|r| {
                if r.height > 0.0 {
                    return unit(r.height).max(1);
                }
                // (No height said: about what its text takes.)
                let lines = r.cells.iter().filter(|c| c.rowspan <= 1).map(|c| c.blocks.iter().filter(|b| matches!(b, Block::Paragraph(_))).count()).max().unwrap_or(1).max(1);
                pad[2] + pad[3] + lines as i64 * 1000 + (lines as i64 - 1) * 600
            })
            .collect();
        let spacing = unit(x.spacing.max(0.0));
        let mut raw = RawTable {
            rows,
            spacing,
            pad,
            split: if x.whole { 0 } else if x.keep_rows { 1 } else { 2 },
            repeat: !x.no_repeat || t.header_rows > 0,
            ..Default::default()
        };
        // The table's own lines: those of the area over all of it, else none of its own say more than the cells'.
        let all = |z: &&crate::tablefx::Zone| z.at == [0, 0, u16::MAX, u16::MAX];
        raw.fill = match x.zones.iter().find(all) {
            Some(z) => self.look(&z.color, z.borders.clone(), &z.x),
            None => if t.borders == "none" { 2 } else { 3 },
        };
        for z in x.zones.iter().filter(|z| !all(z)) {
            let sides = (0..4).map(|s| z.borders.get(s).filter(|b| !b.is_empty()).cloned().unwrap_or_else(|| "none".into())).collect();
            let fill = self.look(&z.color, sides, &z.x);
            raw.zones.push((z.at, fill));
        }
        let mut cells = Vec::new();
        for (r, line) in grid.iter().enumerate() {
            for (c, slot) in line.iter().enumerate() {
                let Some(cell) = slot else { continue };
                let (w, h) = ((cell.colspan.max(1) as usize).min(cols - c), (cell.rowspan.max(1) as usize).min(rows - r));
                let sides = (0..4).map(|s| cell.borders.get(s).filter(|b| !b.is_empty()).cloned().unwrap_or_else(|| usual_side(t, s, [r, c, h, w], rows, cols).into())).collect();
                let cx = &cell.x;
                raw.cells.push(RawCell {
                    row: r,
                    col: c,
                    rowspan: h as u32,
                    colspan: w as u32,
                    width: widths[c..c + w].iter().sum::<i64>() + spacing * (w as i64 - 1),
                    height: heights[r..r + h].iter().sum::<i64>() + spacing * (h as i64 - 1),
                    pad: (cx.margins.len() == 4).then(|| room(&cx.margins, pad)),
                    protect: cx.protect,
                    heading: cx.heading != (r < t.header_rows as usize),
                    in_form: cx.in_form,
                    name: cx.name.clone(),
                    direction: match cx.direction.as_str() {
                        "down" | "up" => "down",
                        "vertical" => "vertical",
                        _ => "",
                    },
                    wrap: if cx.squeeze { 1 } else if cx.no_wrap { 2 } else { 0 },
                    valign: match cell.valign.as_str() {
                        "middle" => 1,
                        "bottom" => 2,
                        _ => 0,
                    },
                    fill: self.look(&cell.shading, sides, cx),
                    blocks: Vec::new(),
                });
                cells.push(*cell);
            }
        }
        raw.place = place(t);
        raw.place.width = widths.iter().sum::<i64>() + if spacing > 0 { spacing * (cols as i64 + 1) } else { 0 };
        raw.place.height = heights.iter().sum::<i64>() + if spacing > 0 { spacing * (rows as i64 + 1) } else { 0 };
        let caption = caption_blocks(t);
        if !caption.is_empty() {
            let side = match x.caption_side.as_str() {
                "left" => 0,
                "right" => 1,
                "bottom" => 3,
                _ => 2,
            };
            let width = if side > 1 { raw.place.width } else if x.caption_width > 0.0 { unit(x.caption_width) } else { 8504 };
            raw.caption = Some(RawCaption { side, full: x.caption_full, width, gap: if x.caption_gap > 0.0 { unit(x.caption_gap) } else if x.place == Default::default() { 850 } else { 0 }, valign: ["", "middle", "bottom"].iter().position(|v| *v == x.caption_valign).unwrap_or(0) as u8, blocks: caption });
        }
        let p = &x.place;
        let mut host = Paragraph::styled("p", Vec::new());
        if p.as_char {
            host.align = if t.align.is_empty() { "justify".into() } else { t.align.clone() };
            (host.space_before, host.space_after) = (Some(p.above), Some(p.below));
            host.indent_left = x.indent;
            if p.lead > 0.0 {
                let marks = crate::model::Marks { size: 10.0, ..Default::default() };
                host.inlines.push(crate::model::Inline::Text(crate::model::TextRun { text: " ".repeat((p.lead / 5.0).round().max(1.0) as usize), marks }));
            }
            if p.gap != 0.0 {
                (host.x.line_rule, host.line_height, host.x.mark_size) = ("em".into(), Some((1.0 + p.gap / 10.0).max(crate::linefit::NONE)), 10.0);
            }
        }
        Laid { raw, cells, cols, host }
    }
}

/// Where the table stands, in the format's numbers.
fn place(t: &Table) -> RawPlace {
    let x = &t.x;
    let p = &x.place;
    let index = |list: &[&str], v: &str, usual: u8| list.iter().position(|l| *l == v).map_or(usual, |i| i as u8);
    let mut out = RawPlace { outer: room(&x.outer, [283; 4]), locked: x.locked, fixed: x.fixed, alt: x.alt.clone(), z: p.z, overlap: p.overlap, hold: p.hold, leads: p.leads, in_text: !p.free, ..Default::default() };
    (out.rel_v, out.rel_h) = (index(&["paper", "page", "para"], &p.rel_v, 2), index(&["paper", "page", "column", "para"], &p.rel_h, 2));
    out.y = unit(p.y);
    out.wrap = match t.wrap.as_str() {
        "square" => 0,
        "behind" => 2,
        "front" => 3,
        _ => 1,
    };
    out.side = index(&["", "left", "right", "largest"], &p.side, 0);
    if p.as_char {
        out.as_char = true;
        return out;
    }
    out.x = unit(p.x);
    let spots = ["left", "center", "right", "inside", "outside"];
    if p.rel_h.is_empty() && p.align_h.is_empty() {
        // One made here: by its side, or as far in as it is.
        out.align_h = index(&spots, &t.align, 0);
        if out.align_h == 0 {
            out.x = unit(x.indent);
        }
        if t.wrap == "square" && x.outer.is_empty() {
            out.outer = [unit(t.dist); 4];
        }
    } else {
        out.align_h = index(&spots, &p.align_h, 0);
        out.align_v = index(&["top", "center", "bottom", "inside", "outside"], &p.align_v, 0);
    }
    out
}

/// The head of the table's control (CTRL_HEADER).
pub fn control(raw: &RawTable, instance: u32) -> Vec<u8> {
    let p = &raw.place;
    let bit = |on: bool, at: u32| u32::from(on) << at;
    let prop = bit(p.as_char, 0) | bit(p.leads, 2) | u32::from(p.rel_v) << 3 | u32::from(p.align_v) << 5 | u32::from(p.rel_h) << 8 | u32::from(p.align_h) << 10 | bit(p.in_text, 13) | bit(p.overlap, 14)
        // (Width and height are what they say, and it counts as a table.)
        | 4 << 15 | 2 << 18 | 2 << 26
        | bit(p.fixed, 20) | u32::from(p.wrap) << 21 | u32::from(p.side) << 24 | bit(raw.caption.is_some(), 29) | bit(p.locked, 30);
    let mut b = Buf::default();
    b.u32(ctrl_id(b"tbl ")).u32(prop).i32(p.y as i32).i32(p.x as i32).u32(p.width as u32).u32(p.height as u32).i32(p.z);
    for m in p.outer {
        b.u16(m as i16 as u16);
    }
    b.u32(instance).i32(i32::from(p.hold)).string(&p.alt);
    b.take()
}

/// The TABLE record.
pub fn record(raw: &RawTable, cols: usize) -> Vec<u8> {
    let mut b = Buf::default();
    b.u32(0x0400_0000 | u32::from(raw.split) | u32::from(raw.repeat) << 2).u16(raw.rows as u16).u16(cols as u16).u16(raw.spacing as u16);
    for m in raw.pad {
        b.u16(m as i16 as u16);
    }
    for r in 0..raw.rows {
        b.u16(raw.cells.iter().filter(|c| c.row == r).count() as u16);
    }
    b.u16(raw.fill as u16).u16(raw.zones.len() as u16);
    for (at, fill) in &raw.zones {
        for v in at {
            b.u16(*v);
        }
        b.u16(*fill as u16);
    }
    b.take()
}

/// The list head of a cell; the number of its paragraphs goes into the first two bytes.
pub fn cell(c: &RawCell, pad: [i64; 4]) -> Vec<u8> {
    let flag = |on: bool, at: u32| u32::from(on) << at;
    let direction = match c.direction {
        "down" => 1u32,
        "vertical" => 2,
        _ => 0,
    };
    let mut b = Buf::default();
    // (0x0400 over the flags: what the format's own writer sets for every cell.)
    b.u16(1).u16(0).u32(direction | u32::from(c.wrap) << 3 | u32::from(c.valign) << 5 | flag(c.pad.is_some(), 16) | flag(c.protect, 17) | flag(c.heading, 18) | flag(c.in_form, 19) | 0x0400_0000);
    b.u16(c.col as u16).u16(c.row as u16).u16(c.colspan as u16).u16(c.rowspan as u16).u32(c.width as u32).u32(c.height as u32);
    for m in c.pad.unwrap_or(pad) {
        b.u16(m as i16 as u16);
    }
    b.u16(c.fill as u16).u32(c.width as u32);
    if c.name.is_empty() {
        b.zeros(9);
    } else {
        for v in [0xFF, 0x1B, 0x02, 0x01, 0, 0, 0, 0, 0x40, 0x01, 0] {
            b.u8(v);
        }
        b.string(&c.name).zeros(8);
    }
    b.take()
}

/// The list head of a caption.
pub fn caption(c: &RawCaption, width: i64) -> Vec<u8> {
    let mut b = Buf::default();
    b.u16(1).u16(0).u32(u32::from(c.valign) << 5).u32(u32::from(c.side) | u32::from(c.full) << 2).u32(c.width as u32).u16(c.gap as i16 as u16).u32(width as u32).zeros(8);
    b.take()
}

/// `<hp:tbl …>` up to the caption, what stands between that and the rows, and one cell around its list.
pub fn open_xml(raw: &RawTable, cols: usize, id: u64) -> String {
    let p = &raw.place;
    let on = |v: bool| u8::from(v);
    let name = |list: &[&'static str], k: u8| list.get(usize::from(k)).copied().unwrap_or(list[0]);
    let spots = ["LEFT", "CENTER", "RIGHT", "INSIDE", "OUTSIDE"];
    format!(
        r#"<hp:tbl id="{id}" zOrder="{}" numberingType="TABLE" textWrap="{}" textFlow="{}" lock="{}" dropcapstyle="None" pageBreak="{}" repeatHeader="{}" rowCnt="{}" colCnt="{cols}" cellSpacing="{}" borderFillIDRef="{}" noAdjust="0"><hp:sz width="{}" widthRelTo="ABSOLUTE" height="{}" heightRelTo="ABSOLUTE" protect="{}"/><hp:pos treatAsChar="{}" affectLSpacing="{}" flowWithText="{}" allowOverlap="{}" holdAnchorAndSO="{}" vertRelTo="{}" horzRelTo="{}" vertAlign="{}" horzAlign="{}" vertOffset="{}" horzOffset="{}"/><hp:outMargin {}/>"#,
        p.z,
        name(&["SQUARE", "TOP_AND_BOTTOM", "BEHIND_TEXT", "IN_FRONT_OF_TEXT"], p.wrap),
        name(&["BOTH_SIDES", "LEFT_ONLY", "RIGHT_ONLY", "LARGEST_ONLY"], p.side),
        on(p.locked),
        name(&["NONE", "TABLE", "CELL"], raw.split),
        on(raw.repeat),
        raw.rows,
        raw.spacing,
        raw.fill,
        p.width,
        p.height,
        on(p.fixed),
        on(p.as_char),
        on(p.leads),
        on(p.in_text),
        on(p.overlap),
        on(p.hold),
        name(&["PAPER", "PAGE", "PARA"], p.rel_v),
        name(&["PAPER", "PAGE", "COLUMN", "PARA"], p.rel_h),
        name(&["TOP", "CENTER", "BOTTOM", "INSIDE", "OUTSIDE"], p.align_v),
        name(&spots, p.align_h),
        p.y,
        p.x,
        sides_xml(p.outer),
    )
}

fn sides_xml([l, r, t, b]: [i64; 4]) -> String {
    format!(r#"left="{l}" right="{r}" top="{t}" bottom="{b}""#)
}

pub fn caption_xml(c: &RawCaption, width: i64, list: &str) -> String {
    format!(r#"<hp:caption side="{}" fullSz="{}" width="{}" gap="{}" lastWidth="{width}">{list}</hp:caption>"#, ["LEFT", "RIGHT", "TOP", "BOTTOM"][usize::from(c.side & 3)], u8::from(c.full), c.width, c.gap)
}

/// The vertical place of a list's text.
pub fn valign_xml(v: u8) -> &'static str {
    ["TOP", "CENTER", "BOTTOM"].get(usize::from(v)).copied().unwrap_or("TOP")
}

pub fn inner_xml(raw: &RawTable) -> String {
    let mut out = String::new();
    if !raw.place.alt.is_empty() {
        out.push_str(&format!("<hp:shapeComment>{}</hp:shapeComment>", util::xml_escape(&raw.place.alt)));
    }
    out.push_str(&format!("<hp:inMargin {}/>", sides_xml(raw.pad)));
    if !raw.zones.is_empty() {
        out.push_str("<hp:cellzoneList>");
        for ([r0, c0, r1, c1], fill) in &raw.zones {
            out.push_str(&format!(r#"<hp:cellzone startRowAddr="{r0}" startColAddr="{c0}" endRowAddr="{r1}" endColAddr="{c1}" borderFillIDRef="{fill}"/>"#));
        }
        out.push_str("</hp:cellzoneList>");
    }
    out
}

pub fn cell_xml(c: &RawCell, pad: [i64; 4], list: &str) -> String {
    let on = |v: bool| u8::from(v);
    format!(
        r#"<hp:tc name="{}" header="{}" hasMargin="{}" protect="{}" editable="{}" dirty="0" borderFillIDRef="{}">{list}<hp:cellAddr colAddr="{}" rowAddr="{}"/><hp:cellSpan colSpan="{}" rowSpan="{}"/><hp:cellSz width="{}" height="{}"/><hp:cellMargin {}/></hp:tc>"#,
        util::xml_escape(&c.name),
        on(c.heading),
        on(c.pad.is_some()),
        on(c.protect),
        on(c.in_form),
        c.fill,
        c.col,
        c.row,
        c.colspan,
        c.rowspan,
        c.width,
        c.height,
        sides_xml(c.pad.unwrap_or(pad))
    )
}

/// A border fill: the BORDER_FILL record.
pub fn fill_record(fill: &FillPr) -> Vec<u8> {
    let mut b = Buf::default();
    let cross = cross_of(fill);
    b.u16(cross.prop);
    let line = |b: &mut Buf, border: &str, kind: &str, none: u8| match cellborders::parts(border) {
        None => {
            b.u8(none).u8(u8::from(none == 0)).u32(0);
        }
        Some((w, style, color)) => {
            b.u8(crate::tablefx::number_of(kind, style)).u8(crate::hwpfields::width_number(w) as u8).u32(util::rgb(&color).map_or(0, colorref));
        }
    };
    for side in [LEFT, RIGHT, TOP, BOTTOM] {
        line(&mut b, side_of(fill, side), kind_of(fill, side), 0);
    }
    line(&mut b, &cross.line, kind_of(fill, 4), 1);
    let solid = fill.color.is_some() || fill.hatch.is_some();
    let gradient = fill.gradient.as_ref().filter(|g| !g.colors.is_empty());
    b.u32(u32::from(solid) | u32::from(fill.picture.is_some()) << 1 | u32::from(gradient.is_some()) << 2);
    if solid {
        b.u32(fill.color.map_or(0xFFFF_FFFF, colorref));
        match fill.hatch {
            Some((kind, ink)) => b.u32(colorref(ink)).i32(i32::from(kind)),
            None => b.u32(0x0099_9999).i32(-1),
        };
    }
    if let Some(g) = gradient {
        let kind = match g.kind.as_str() {
            "radial" => 2,
            "cone" => 3,
            "square" => 4,
            _ => 1,
        };
        b.u8(kind).i32(g.angle.round() as i32).i32(g.cx.round() as i32).i32(g.cy.round() as i32).i32(g.steps.round() as i32);
        let mut colors = g.colors.clone();
        if colors.len() == 1 {
            colors.push(colors[0].clone());
        }
        b.u32(colors.len() as u32);
        if colors.len() > 2 {
            for k in 0..colors.len() {
                b.i32((g.stops.get(k).copied().unwrap_or(k as f32 / (colors.len() - 1) as f32 * 100.0) * 2.55).round() as i32);
            }
        }
        for c in &colors {
            b.u32(util::rgb(c).map_or(0, colorref));
        }
    }
    if let Some((id, p)) = &fill.picture {
        let mode = crate::tablefx::PICTURE_MODES.iter().find(|m| m.0 == p.mode).map_or(5, |m| m.2);
        b.u8(mode).u8(p.contrast.round() as i8 as u8).u8(p.brightness.round() as i8 as u8).u8(p.effect).u16(*id as u16);
    }
    match gradient {
        Some(g) => {
            b.u32(1).u8(if g.middle > 0.0 { g.middle.round() as u8 } else { 50 });
        }
        None => {
            b.u32(0);
        }
    }
    // (How much of each shows through: nothing.)
    if solid {
        b.u8(0);
    }
    if gradient.is_some() {
        b.u8(0);
    }
    if fill.picture.is_some() {
        b.u8(0);
    }
    b.take()
}

fn colorref((r, g, b): (u8, u8, u8)) -> u32 {
    u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16
}

fn side_of(fill: &FillPr, side: usize) -> &str {
    match fill.sides.get(side).filter(|s| !s.is_empty()) {
        Some(s) => s,
        None => if fill.borders { "0.34pt solid #000000" } else { "none" },
    }
}
fn kind_of(fill: &FillPr, side: usize) -> &str {
    fill.kinds.get(side).map_or("", String::as_str)
}

/// The lines through a cell: which there are (the property's bits) and the one look they share.
struct Cross {
    prop: u16,
    line: String,
}
fn cross_of(fill: &FillPr) -> Cross {
    let [down, up] = &fill.diagonals;
    let [across, upright] = &fill.middles;
    let on = |line: &str| cellborders::parts(line).is_some();
    let line = [down, up, across, upright].into_iter().find(|l| on(l)).cloned().unwrap_or_default();
    // (The shapes of the two diagonals: 2 is a line through the middle.)
    let mut prop = if on(up) { 2 << 2 } else { 0 } | if on(down) { 2 << 5 } else { 0 };
    if fill.bent {
        prop |= if on(up) { 1 << 8 } else { 0 } | if on(down) { 1 << 10 } else { 0 };
    }
    // (A line across the cell alone has the first two bits of the one shape, one down the cell the other's.)
    match (on(across), on(upright)) {
        (true, true) => prop |= 1 << 13 | 3 << 8 | 1 << 10,
        (true, false) => prop |= 1 << 13 | 3 << 8,
        (false, true) => prop |= 1 << 13 | 1 << 10,
        _ => {}
    }
    Cross { prop, line }
}

/// A border fill: `<hh:borderFill>`.
pub fn fill_xml(fill: &FillPr, id: usize, item: impl Fn(usize) -> String) -> String {
    use crate::hwpfields::{width_number, WIDTHS};
    let hex = |(r, g, b): (u8, u8, u8)| format!("#{r:02X}{g:02X}{b:02X}");
    let line = |name: &str, border: &str, kind: &str, none: &str| match cellborders::parts(border) {
        None => format!(r##"<hh:{name} type="{none}" width="0.1 mm" color="#000000"/>"##),
        Some((w, style, color)) => format!(r##"<hh:{name} type="{}" width="{} mm" color="{}"/>"##, crate::tablefx::name_of(kind, style), WIDTHS[width_number(w)], color.to_uppercase()),
    };
    let side = |name: &str, k: usize| line(name, side_of(fill, k), kind_of(fill, k), "NONE");
    let on = |l: &str| cellborders::parts(l).is_some();
    let shape = |l: &str| if on(l) { "CENTER" } else { "NONE" };
    let bent = |l: &str| u8::from(fill.bent && on(l));
    let [down, up] = &fill.diagonals;
    let middle = match fill.middles.each_ref().map(|m| on(m)) {
        [true, true] => "CROSS",
        // (The file's names say the side the line goes over.)
        [true, false] => "VERTICAL",
        [false, true] => "HORIZONTAL",
        _ => "NONE",
    };
    let mut brush = String::new();
    if fill.color.is_some() || fill.hatch.is_some() {
        let (hatch, ink) = match fill.hatch {
            Some((k, ink)) => (format!(r#" hatchStyle="{}""#, hwpplan::HATCH_STYLES[usize::from(k).min(5)]), hex(ink)),
            None => (String::new(), "#999999".into()),
        };
        brush = format!(r#"<hc:winBrush faceColor="{}" hatchColor="{ink}"{hatch} alpha="0"/>"#, fill.color.map(hex).unwrap_or_else(|| "none".into()));
    } else if id == 2 {
        brush = r##"<hc:winBrush faceColor="none" hatchColor="#999999" alpha="0"/>"##.into();
    }
    if let Some(g) = fill.gradient.as_ref().filter(|g| !g.colors.is_empty()) {
        let kind = match g.kind.as_str() {
            "radial" => "RADIAL",
            "cone" => "CONICAL",
            "square" => "SQUARE",
            _ => "LINEAR",
        };
        let colors: String = g.colors.iter().map(|c| format!(r#"<hc:color value="{}"/>"#, c.to_uppercase())).collect();
        brush.push_str(&format!(r#"<hc:gradation type="{kind}" angle="{}" centerX="{}" centerY="{}" step="{}" colorNum="{}" stepCenter="{}" alpha="0">{colors}</hc:gradation>"#, g.angle.round(), g.cx.round(), g.cy.round(), g.steps.round(), g.colors.len(), if g.middle > 0.0 { g.middle.round() } else { 50.0 }));
    }
    if let Some((bin, p)) = &fill.picture {
        let mode = crate::tablefx::PICTURE_MODES.iter().find(|m| m.0 == p.mode).map_or("TOTAL", |m| m.1);
        let effect = ["REAL_PIC", "GRAY_SCALE", "BLACK_WHITE"].get(usize::from(p.effect)).copied().unwrap_or("REAL_PIC");
        brush.push_str(&format!(r#"<hc:imgBrush mode="{mode}"><hc:img binaryItemIDRef="{}" bright="{}" contrast="{}" effect="{effect}" alpha="0"/></hc:imgBrush>"#, item(*bin), p.brightness.round(), p.contrast.round()));
    }
    if !brush.is_empty() {
        brush = format!("<hc:fillBrush>{brush}</hc:fillBrush>");
    }
    format!(
        r#"<hh:borderFill id="{id}" threeD="0" shadow="0" centerLine="{middle}" breakCellSeparateLine="0"><hh:slash type="{}" Crooked="{}" isCounter="0"/><hh:backSlash type="{}" Crooked="{}" isCounter="0"/>{}{}{}{}{}{brush}</hh:borderFill>"#,
        shape(up),
        bent(up),
        shape(down),
        bent(down),
        side("leftBorder", LEFT),
        side("rightBorder", RIGHT),
        side("topBorder", TOP),
        side("bottomBorder", BOTTOM),
        line("diagonal", &cross_of(fill).line, kind_of(fill, 4), "SOLID"),
    )
}
