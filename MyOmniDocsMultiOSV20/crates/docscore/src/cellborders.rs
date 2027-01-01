//! A table cell's own borders (model Cell::borders): "0.5pt solid #000000", "none" or "" (the table's).

use crate::model::Table;
use crate::util;

pub const TOP: usize = 0;
pub const RIGHT: usize = 1;
pub const BOTTOM: usize = 2;
pub const LEFT: usize = 3;

/// Width (pt), style (solid, dashed, dotted, double) and colour of a line; None for "" and "none".
pub fn parts(border: &str) -> Option<(f32, &'static str, String)> {
    if border.is_empty() || border == "none" {
        return None;
    }
    let mut out = (0.5, "solid", "#000000".to_string());
    for part in border.split_whitespace() {
        match part {
            "solid" => out.1 = "solid",
            "dashed" => out.1 = "dashed",
            "dotted" => out.1 = "dotted",
            "double" => out.1 = "double",
            _ => {
                if let Some(w) = util::parse_length(part) {
                    out.0 = w;
                } else {
                    let c = util::normalize_color(part);
                    if !c.is_empty() {
                        out.2 = c;
                    }
                }
            }
        }
    }
    // (A width of nothing: no line, though the neighbours' shows.)
    (out.0 > 0.0).then_some(out)
}

/// The line a side of a cell is drawn with, its table's where it has none of its own ("none": no line).
/// at: its row and column, how many it covers; rows, cols: the table's.
pub fn drawn(table: &Table, cell: &crate::model::Cell, side: usize, at: [usize; 4], rows: usize, cols: usize) -> String {
    if let Some(own) = cell.borders.get(side).filter(|b| !b.is_empty()) {
        return own.clone();
    }
    let [r, c, h, w] = at;
    let edge = [r == 0, c + w >= cols, r + h >= rows, c == 0][side];
    let on = match table.borders.as_str() {
        "none" => false,
        "horizontal" => side == BOTTOM || (side == TOP && r > 0),
        "outer" => edge,
        _ => true,
    };
    if on { "0.5pt solid #000000".into() } else { "none".into() }
}

pub fn line(width: f32, style: &str, color: &str) -> String {
    let c = util::normalize_color(color);
    format!("{}pt {style} {}", util::round2(width), if c.is_empty() { "#000000" } else { &c })
}

/// For formats that give every side of every cell: the one line most sides have is the table's own,
/// no line anywhere is a table without borders.
pub fn from_cells(table: &mut Table) {
    let mut sides = std::collections::BTreeMap::<String, usize>::new();
    for b in table.rows.iter().flat_map(|r| &r.cells).flat_map(|c| &c.borders) {
        *sides.entry(b.clone()).or_default() += 1;
    }
    if sides.len() == 1 && sides.contains_key("none") {
        table.borders = "none".into();
    }
    let usual = sides.iter().filter(|(b, _)| !b.is_empty() && *b != "none").max_by_key(|(_, n)| **n).map(|(b, _)| b.clone()).unwrap_or_default();
    for cell in table.rows.iter_mut().flat_map(|r| &mut r.cells) {
        for b in &mut cell.borders {
            if *b == usual {
                b.clear();
            }
        }
    }
    settle(table);
}

/// After reading a file: a side counts as "no line" only where the cell beside it has none there either
/// (files draw a line when either cell has one; on the page here "none" wins), and sides that only
/// repeat the table's plain grid are left out.
pub fn settle(table: &mut Table) {
    let plain = |b: &str| table.borders == "grid" && b == "0.5pt solid #000000";
    for row in &mut table.rows {
        for cell in &mut row.cells {
            cell.borders.resize(4, String::new());
        }
    }
    // The cell (row, index) at each place of the grid.
    let mut place: Vec<Vec<Option<(usize, usize)>>> = Vec::new();
    let mut index = std::collections::HashMap::new();
    for (r, row) in table.rows.iter().enumerate() {
        for (c, cell) in row.cells.iter().enumerate() {
            index.insert(cell as *const _ as usize, (r, c));
        }
    }
    for line in table.grid() {
        place.push(line.iter().map(|s| s.and_then(|c| index.get(&(c as *const _ as usize)).copied())).collect());
    }
    // Merged cells cover their places.
    let starts: Vec<(usize, usize, (usize, usize))> = place.iter().enumerate().flat_map(|(r, l)| l.iter().enumerate().filter_map(move |(c, p)| p.map(|p| (r, c, p)))).collect();
    let mut spans = Vec::new();
    for (r, c, (ri, ci)) in starts {
        let cell = &table.rows[ri].cells[ci];
        let (h, w) = (cell.rowspan.max(1) as usize, cell.colspan.max(1) as usize);
        for line in place.iter_mut().skip(r).take(h) {
            for slot in line.iter_mut().skip(c).take(w) {
                *slot = Some((ri, ci));
            }
        }
        spans.push((r, c, h, w, (ri, ci)));
    }
    let side = |p: (usize, usize), s: usize| table.rows[p.0].cells[p.1].borders[s].clone();
    let mut changes = Vec::new();
    for &(r, c, h, w, me) in &spans {
        for s in [TOP, RIGHT, BOTTOM, LEFT] {
            let own = side(me, s);
            if own != "none" {
                continue;
            }
            let beside = match s {
                TOP => r.checked_sub(1).map(|y| (y, c)),
                BOTTOM => Some((r + h, c)),
                LEFT => c.checked_sub(1).map(|x| (r, x)),
                _ => Some((r, c + w)),
            }
            .and_then(|(y, x)| place.get(y)?.get(x).copied().flatten());
            if beside.is_some_and(|b| side(b, (s + 2) % 4) != "none") {
                changes.push((me, s));
            }
        }
    }
    for ((r, c), s) in changes {
        table.rows[r].cells[c].borders[s].clear();
    }
    let borderless = table.borders == "none";
    let mut plains = Vec::new();
    for (r, row) in table.rows.iter().enumerate() {
        for (c, cell) in row.cells.iter().enumerate() {
            let list: Vec<String> = cell.borders.iter().map(|b| if plain(b) || (borderless && b == "none") { String::new() } else { b.clone() }).collect();
            plains.push((r, c, if list.iter().all(String::is_empty) { Vec::new() } else { list }));
        }
    }
    for (r, c, list) in plains {
        table.rows[r].cells[c].borders = list;
    }
    // Where the cells' lines together are what one kind of table draws, they are the table's.
    let (rows, cols) = (place.len(), place.first().map_or(0, Vec::len));
    if table.rows.iter().flat_map(|r| &r.cells).all(|c| c.borders.is_empty()) {
        return;
    }
    let kind = ["horizontal", "outer", "none"].into_iter().find(|kind| {
        let like = Table { borders: (*kind).into(), ..Default::default() };
        let bare = crate::model::Cell::default();
        spans.iter().all(|&(r, c, h, w, me)| (0..4).all(|s| drawn(table, &table.rows[me.0].cells[me.1], s, [r, c, h, w], rows, cols) == drawn(&like, &bare, s, [r, c, h, w], rows, cols)))
    });
    if let Some(kind) = kind {
        table.borders = kind.into();
        table.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| c.borders.clear());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Cell, Row};

    #[test]
    fn a_missing_line_needs_both_cells() {
        let cell = |b: [&str; 4]| Cell { borders: b.map(String::from).to_vec(), ..Default::default() };
        let mut t = Table {
            borders: "grid".into(),
            rows: vec![Row { cells: vec![cell(["none", "none", "", ""]), cell(["", "none", "0.5pt solid #000000", "none"]), cell(["", "", "", "1pt dashed #ff0000"])], ..Default::default() }],
            ..Default::default()
        };
        settle(&mut t);
        let b: Vec<Vec<String>> = t.rows[0].cells.iter().map(|c| c.borders.clone()).collect();
        assert_eq!(b, [vec!["none", "none", "", ""], vec!["", "", "", "none"], vec!["", "", "", "1pt dashed #ff0000"]]);
        assert_eq!(parts("1pt dashed #ff0000"), Some((1.0, "dashed", "#ff0000".into())));
    }
}
