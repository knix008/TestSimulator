//! Free-form outlines and tables of the drawing records of legacy presentations, read and written.

use crate::model::*;
use crate::ppt::{i16le, i32le, u16le};
use crate::util::round2;
use std::fmt::Write;

/// The length of an array property's elements, and the elements (a 6-byte header comes first).
fn array(d: &[u8]) -> (usize, &[u8]) {
    let size = match u16le(d, 4) {
        0xFFF0 => 4,
        n => usize::from(n).max(1),
    };
    (size, d.get(6..).unwrap_or(&[]))
}

fn points(d: &[u8], left: f64, top: f64) -> Vec<(f64, f64)> {
    let (size, data) = array(d);
    data.chunks_exact(size)
        .map(|c| if size >= 8 { (f64::from(i32le(c, 0)), f64::from(i32le(c, 4))) } else { (f64::from(i16le(c, 0)), f64::from(i16le(c, 2))) })
        .map(|p| (p.0 - left, p.1 - top))
        .collect()
}

/// The outline of a free-form shape, from its corner points and its path segments; `frame` is the
/// box they are measured in (left, top, right, bottom).
pub fn outline(vertices: &[u8], segments: Option<&Vec<u8>>, frame: [f64; 4]) -> Option<CustomGeom> {
    let pts = points(vertices, frame[0], frame[1]);
    if pts.len() < 2 {
        return None;
    }
    let segments: Vec<u16> = match segments {
        Some(s) => {
            let (size, data) = array(s);
            data.chunks_exact(size.max(2)).map(|c| u16le(c, 0)).collect()
        }
        // Without segments: one line through all points.
        None => vec![0x4000, (pts.len() - 1).min(0x1FFF) as u16, 0x8000],
    };
    let mut path = String::new();
    let mut rest = pts.into_iter();
    let mut now = (0.0, 0.0);
    let mut open = false;
    let put = |c: char, list: &[(f64, f64)], path: &mut String| {
        if !path.is_empty() {
            path.push(' ');
        }
        path.push(c);
        for (k, p) in list.iter().enumerate() {
            let _ = write!(path, "{}{} {}", if k > 0 { " " } else { "" }, round2(p.0), round2(p.1));
        }
    };
    for s in segments {
        let count = usize::from(s & 0x1FFF);
        match s >> 13 {
            0 | 1 => {
                let curve = s >> 13 == 1;
                for _ in 0..count.max(1) {
                    let list: Vec<(f64, f64)> = rest.by_ref().take(if curve { 3 } else { 1 }).collect();
                    if list.len() < if curve { 3 } else { 1 } {
                        break;
                    }
                    if !open {
                        put('M', &[now], &mut path);
                        open = true;
                    }
                    now = list[list.len() - 1];
                    put(if curve { 'C' } else { 'L' }, &list, &mut path);
                }
            }
            2 => {
                for p in rest.by_ref().take(count.max(1)) {
                    now = p;
                    put('M', &[p], &mut path);
                    open = true;
                }
            }
            3 => {
                if open {
                    put('Z', &[], &mut path);
                    open = false;
                }
            }
            4 => open = false,
            _ => {
                // Escapes: quarter ellipses as curves, other arcs as lines through their points.
                let (code, n) = ((s >> 8) & 0x1F, usize::from(s & 0xFF));
                match code {
                    7 | 8 => {
                        for (k, p) in rest.by_ref().take(n).enumerate() {
                            let f = 0.5523;
                            let (dx, dy) = (p.0 - now.0, p.1 - now.1);
                            let across = (code == 7) == (k % 2 == 0);
                            let (a, b) = if across { ((now.0 + dx * f, now.1), (p.0, p.1 - dy * f)) } else { ((now.0, now.1 + dy * f), (p.0 - dx * f, p.1)) };
                            put('C', &[a, b, p], &mut path);
                            now = p;
                        }
                    }
                    1..=6 => {
                        for p in rest.by_ref().take(n) {
                            now = p;
                            put(if open { 'L' } else { 'M' }, &[p], &mut path);
                            open = true;
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    path.contains(['L', 'C']).then_some(CustomGeom { w: round2((frame[2] - frame[0]).abs()).max(1.0), h: round2((frame[3] - frame[1]).abs()).max(1.0), path })
}

fn pack(count: usize, size: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(6 + data.len());
    for v in [count as u16, count as u16, size] {
        out.extend(v.to_le_bytes());
    }
    out.extend(data);
    out
}

/// An array of 4-byte numbers as a property.
pub fn pack_numbers(v: &[i32]) -> Vec<u8> {
    pack(v.len(), 4, &v.iter().flat_map(|n| n.to_le_bytes()).collect::<Vec<u8>>())
}

/// A free-form outline as corner points and segments, with the size of the box they are measured in.
pub fn pack_outline(g: &CustomGeom) -> Option<(Vec<u8>, Vec<u8>, [i32; 2])> {
    let (w, h) = (g.w.max(1.0), g.h.max(1.0));
    // Fine enough units for small boxes.
    let k = (21600.0 / w.max(h)).max(1.0);
    let (mut pts, mut segs): (Vec<(f64, f64)>, Vec<u16>) = (Vec::new(), Vec::new());
    let mut now = (0.0, 0.0);
    for (c, v) in crate::geom::parse_svg_path(&g.path) {
        let p: Vec<(f64, f64)> = v.chunks_exact(2).map(|c| (c[0], c[1])).collect();
        match c {
            'M' => {
                for (n, p) in p.into_iter().enumerate() {
                    segs.push(if n == 0 { 0x4000 } else { 1 });
                    pts.push(p);
                    now = p;
                }
            }
            'L' => {
                for p in p {
                    segs.push(1);
                    pts.push(p);
                    now = p;
                }
            }
            'C' => {
                for c in p.chunks_exact(3) {
                    segs.push(0x2001);
                    pts.extend(c);
                    now = c[2];
                }
            }
            'Q' => {
                for c in p.chunks_exact(2) {
                    let third = |a: (f64, f64), b: (f64, f64)| (a.0 + (b.0 - a.0) * 2.0 / 3.0, a.1 + (b.1 - a.1) * 2.0 / 3.0);
                    segs.push(0x2001);
                    pts.extend([third(now, c[0]), third(c[1], c[0]), c[1]]);
                    now = c[1];
                }
            }
            'Z' | 'z' => segs.extend([0x6001, 0x8000]),
            _ => {}
        }
    }
    if pts.len() < 2 || pts.len() > 0xFFFF || segs.len() >= 0xFFFF {
        return None;
    }
    if segs.last() != Some(&0x8000) {
        segs.push(0x8000);
    }
    let at = |v: f64| (v * k).round().clamp(-2.0e9, 2.0e9) as i32;
    let p: Vec<u8> = pts.iter().flat_map(|p| [at(p.0), at(p.1)]).flat_map(i32::to_le_bytes).collect();
    let s: Vec<u8> = segs.iter().flat_map(|s| s.to_le_bytes()).collect();
    Some((pack(pts.len(), 8, &p), pack(segs.len(), 2, &s), [at(w), at(h)]))
}

// ───────────────────────── tables

const NEAR: f64 = 0.6;

/// Adds a place to an ordered list of places, unless one is (nearly) there.
fn edge(list: &mut Vec<f64>, v: f64) {
    if !list.iter().any(|x| (x - v).abs() < NEAR) {
        list.push(v);
    }
}
fn at(list: &[f64], v: f64) -> Option<usize> {
    list.iter().position(|x| (x - v).abs() < NEAR)
}

/// A table out of the shapes of a table group: a box for each cell, and lines for the borders.
pub fn table_of(shapes: &[El]) -> Option<Table> {
    let cells: Vec<&El> = shapes.iter().filter(|e| e.kind != "line" && e.w > 0.0 && e.h > 0.0).collect();
    let (mut xs, mut ys) = (Vec::new(), Vec::new());
    for c in &cells {
        edge(&mut xs, c.x);
        edge(&mut ys, c.y);
    }
    xs.sort_by(f64::total_cmp);
    ys.sort_by(f64::total_cmp);
    if cells.is_empty() || xs.len() * ys.len() > 20_000 {
        return None;
    }
    let (right, bottom) = cells.iter().fold((f64::MIN, f64::MIN), |a, c| (a.0.max(c.x + c.w), a.1.max(c.y + c.h)));
    let (cols, rows) = (xs.len(), ys.len());
    xs.push(right);
    ys.push(bottom);
    let plain = |e: f64, list: &[f64]| at(list, e);
    let mut t = Table {
        rows: vec![vec![Cell::default(); cols]; rows],
        col_widths: xs.windows(2).map(|w| round2(w[1] - w[0])).collect(),
        row_heights: ys.windows(2).map(|w| round2(w[1] - w[0])).collect(),
        first_row: false,
        band_rows: false,
        style: "none".into(),
        ..Default::default()
    };
    for c in cells {
        let (Some(ci), Some(ri)) = (plain(c.x, &xs[..cols]), plain(c.y, &ys[..rows])) else { continue };
        let ce = plain(c.x + c.w, &xs).unwrap_or(ci + 1).max(ci + 1);
        let re = plain(c.y + c.h, &ys).unwrap_or(ri + 1).max(ri + 1);
        for (r, row) in t.rows.iter_mut().enumerate().take(re).skip(ri) {
            for (k, cell) in row.iter_mut().enumerate().take(ce).skip(ci) {
                cell.h_merge = k > ci;
                cell.v_merge = r > ri;
            }
        }
        let cell = &mut t.rows[ri][ci];
        cell.grid_span = (ce - ci) as u32;
        cell.row_span = (re - ri) as u32;
        cell.fill = c.fill.clone();
        if let Some(text) = &c.text {
            cell.text = text.clone();
        }
        if let Some(l) = &c.line {
            cell.borders = Some(Borders { l: Some(l.clone()), t: Some(l.clone()), r: Some(l.clone()), b: Some(l.clone()), ..Default::default() });
        }
    }
    for l in shapes.iter().filter(|e| e.kind == "line") {
        let Some(look) = &l.line else { continue };
        let (x0, x1, y0, y1) = (l.x, l.x + l.w, l.y, l.y + l.h);
        let across = l.w > NEAR && l.h > NEAR;
        for ri in 0..rows {
            for ci in 0..cols {
                let (span_c, span_r) = (t.rows[ri][ci].grid_span.max(1) as usize, t.rows[ri][ci].row_span.max(1) as usize);
                if t.rows[ri][ci].h_merge || t.rows[ri][ci].v_merge {
                    continue;
                }
                let (cx0, cx1, cy0, cy1) = (xs[ci], xs[(ci + span_c).min(cols)], ys[ri], ys[(ri + span_r).min(rows)]);
                let near = |a: f64, b: f64| (a - b).abs() < NEAR;
                let b = &mut t.rows[ri][ci].borders;
                if across {
                    if near(x0, cx0) && near(x1, cx1) && near(y0, cy0) && near(y1, cy1) {
                        let b = b.get_or_insert_default();
                        *(if l.flip_h != l.flip_v { &mut b.up } else { &mut b.down }) = Some(look.clone());
                    }
                    continue;
                }
                if l.h <= NEAR && x0 < cx0 + NEAR && x1 > cx1 - NEAR {
                    if near(y0, cy0) {
                        b.get_or_insert_default().t = Some(look.clone());
                    } else if near(y0, cy1) {
                        b.get_or_insert_default().b = Some(look.clone());
                    }
                } else if l.w <= NEAR && y0 < cy0 + NEAR && y1 > cy1 - NEAR {
                    if near(x0, cx0) {
                        b.get_or_insert_default().l = Some(look.clone());
                    } else if near(x0, cx1) {
                        b.get_or_insert_default().r = Some(look.clone());
                    }
                }
            }
        }
    }
    Some(t)
}

/// The sizes of a table's columns or rows: its own, scaled to nothing else, or equal parts.
fn sizes(own: &[f64], n: usize, whole: f64) -> Vec<f64> {
    if own.len() >= n && own.iter().any(|w| *w > 0.0) {
        own[..n].to_vec()
    } else {
        vec![whole / n as f64; n]
    }
}

/// A table as the shapes of a table group: a box for each cell with the fill and the letters its
/// style gives it, then the borders as lines. Also the row heights.
pub fn shapes_of(el: &El, t: &Table, theme: &Theme) -> (Vec<El>, Vec<f64>) {
    let rows = t.rows.len();
    let cols = t.rows.iter().map(Vec::len).max().unwrap_or(0);
    if rows == 0 || cols == 0 {
        return (Vec::new(), Vec::new());
    }
    let (widths, heights) = (sizes(&t.col_widths, cols, el.w), sizes(&t.row_heights, rows, el.h));
    let sum = |v: &[f64], start: f64| {
        let mut at = start;
        let mut out = vec![at];
        for w in v {
            at += w;
            out.push(at);
        }
        out
    };
    let (xs, ys) = (sum(&widths, el.x), sum(&heights, el.y));
    let (family, accent) = t.style.split_once('-').unwrap_or((t.style.as_str(), "accent1"));
    let accent = theme.colors.slot(if accent == "accent0" { "dk1" } else { accent }).unwrap_or(&theme.colors.accent1).to_string();
    let paper = theme.colors.lt1.clone();
    let mut out = Vec::new();
    // The borders by the place of their edge; a later cell's own border wins over a style's.
    let mut across: Vec<Vec<(Option<Line>, bool)>> = vec![vec![(None, false); cols]; rows + 1];
    let mut down: Vec<Vec<(Option<Line>, bool)>> = vec![vec![(None, false); cols + 1]; rows];
    let mut slants = Vec::new();
    for (ri, row) in t.rows.iter().enumerate() {
        for (ci, cell) in row.iter().enumerate() {
            if cell.h_merge || cell.v_merge {
                continue;
            }
            let (ce, re) = ((ci + cell.grid_span.max(1) as usize).min(cols), (ri + cell.row_span.max(1) as usize).min(rows));
            let mut e = El::new("shape", xs[ci], ys[ri], xs[ce] - xs[ci], ys[re] - ys[ri]);
            e.shape = Some("rect".into());
            e.fill = cell.fill.clone().or_else(|| crate::odp::style_fill(t, theme, ri, ci, rows, cols).map(|c| Fill::solid(&c)));
            let strong = family != "none" && ((t.first_row && ri == 0) || (t.last_row && ri + 1 == rows) || (t.first_col && ci == 0) || (t.last_col && ci + 1 == cols));
            let mut text = cell.text.clone();
            if strong {
                for r in text.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()) {
                    r.bold = true;
                    if family != "light1" && (r.color.is_empty() || r.color == theme.colors.dk1) && cell.fill.is_none() {
                        r.color = paper.clone();
                    }
                }
            }
            e.text = Some(text);
            out.push(e);
            // The four sides: the cell's own, else the style's.
            let styled = |side: char| -> Option<Line> {
                match family {
                    "none" => None,
                    "light1" => ((side == 't' && ri == 0) || (side == 'b' && (re == rows || (t.first_row && ri == 0)))).then(|| Line::new(&accent, 1.0)),
                    _ => Some(Line::new(&paper, if side == 'b' && t.first_row && ri == 0 { 3.0 } else { 1.0 })),
                }
            };
            let own = cell.borders.clone().unwrap_or_default();
            let set = |slot: &mut (Option<Line>, bool), own: &Option<Line>, side: char| match own {
                Some(l) => *slot = (Some(l.clone()).filter(|l| l.width > 0.0), true),
                None if !slot.1 => {
                    if let Some(l) = styled(side).filter(|l| slot.0.as_ref().is_none_or(|old| old.width < l.width)) {
                        slot.0 = Some(l);
                    }
                }
                None => {}
            };
            for k in ci..ce {
                set(&mut across[ri][k], &own.t, 't');
                set(&mut across[re][k], &own.b, 'b');
            }
            for r in down.iter_mut().take(re).skip(ri) {
                set(&mut r[ci], &own.l, 'l');
                set(&mut r[ce], &own.r, 'r');
            }
            for (l, up) in [(&own.down, false), (&own.up, true)] {
                if let Some(l) = l {
                    let mut e = El::new("line", xs[ci], ys[ri], xs[ce] - xs[ci], ys[re] - ys[ri]);
                    (e.line, e.flip_v) = (Some(l.clone()), up);
                    slants.push(e);
                }
            }
        }
    }
    let mut line = |x: f64, y: f64, w: f64, h: f64, look: &Line| {
        let mut e = El::new("line", x, y, w, h);
        e.line = Some(look.clone());
        out.push(e);
    };
    // Equal neighbours along an edge are one line.
    for (ri, edge) in across.iter().enumerate() {
        let mut ci = 0;
        while ci < cols {
            let start = ci;
            let Some(look) = &edge[ci].0 else {
                ci += 1;
                continue;
            };
            while ci < cols && edge[ci].0.as_ref() == Some(look) {
                ci += 1;
            }
            line(xs[start], ys[ri], xs[ci] - xs[start], 0.0, look);
        }
    }
    for ci in 0..=cols {
        let mut ri = 0;
        while ri < rows {
            let start = ri;
            let Some(look) = &down[ri][ci].0 else {
                ri += 1;
                continue;
            };
            while ri < rows && down[ri][ci].0.as_ref() == Some(look) {
                ri += 1;
            }
            line(xs[ci], ys[start], 0.0, ys[ri] - ys[start], look);
        }
    }
    out.extend(slants);
    (out, heights)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outlines_come_back() {
        let g = CustomGeom { w: 21600.0, h: 10800.0, path: "M0 0 L21600 0 C21600 5000 20000 10800 10800 10800 Z M100 100 L200 300".into() };
        let (v, s, size) = pack_outline(&g).unwrap();
        let back = outline(&v, Some(&s), [0.0, 0.0, f64::from(size[0]), f64::from(size[1])]).unwrap();
        assert_eq!(back, g);
        assert_eq!(outline(&v, None, [0.0, 0.0, 1.0, 1.0]).unwrap().path.matches('L').count(), 6);
    }

    #[test]
    fn a_table_comes_back_from_its_shapes() {
        let mut t = Table { rows: vec![vec![Cell::default(); 3]; 3], col_widths: vec![50.0, 100.0, 30.0], row_heights: vec![20.0, 25.0, 30.0], first_row: false, band_rows: false, style: "none".into(), ..Default::default() };
        t.rows[0][0].grid_span = 2;
        t.rows[0][1].h_merge = true;
        t.rows[1][2].row_span = 2;
        t.rows[2][2].v_merge = true;
        t.rows[1][1].fill = Some(Fill::solid("#ff0000"));
        t.rows[1][1].borders = Some(Borders { b: Some(Line::new("#00ff00", 2.0)), up: Some(Line::new("#0000ff", 1.0)), ..Default::default() });
        let el = El::new("table", 10.0, 20.0, 180.0, 75.0);
        let (shapes, heights) = shapes_of(&el, &t, &Theme::default());
        assert_eq!(heights, t.row_heights);
        let mut back = table_of(&shapes).unwrap();
        assert_eq!((&back.col_widths, &back.row_heights), (&t.col_widths, &t.row_heights));
        // (The line under the cell is the top line of the one below it, too.)
        assert_eq!(back.rows[2][1].borders.take().unwrap().t, Some(Line::new("#00ff00", 2.0)));
        assert_eq!(back.rows, t.rows);
    }
}
