//! Comparing the text of two documents word by word, and finding tables in a page's text.

use crate::text::{r2, union, Item};
use hayro::vello_cpu::Pixmap;
use serde_json::{json, Value};

/// A word with where it is.
#[derive(Clone, Debug)]
pub struct Word {
    pub text: String,
    pub page: usize,
    pub rect: [f64; 4],
}

/// Split the pages' runs into words.
pub fn words(pages: &[std::sync::Arc<Vec<Item>>]) -> Vec<Word> {
    let mut out = Vec::new();
    for (p, items) in pages.iter().enumerate() {
        for it in items.iter() {
            let mut cur = String::new();
            let mut rects = Vec::new();
            for c in it.chars.iter().chain(std::iter::once(&crate::text::Ch { c: ' ', rect: [0.0; 4] })) {
                if c.c.is_whitespace() {
                    if !cur.is_empty() {
                        out.push(Word { text: std::mem::take(&mut cur), page: p, rect: union(rects.drain(..)) });
                    }
                } else {
                    cur.push(c.c);
                    rects.push(c.rect);
                }
            }
        }
    }
    out
}

/// The shortest edit script between `a` and `b` (Myers): for each step, Equal / Delete(i) / Insert(j).
enum Step {
    Equal(usize, usize),
    Delete(usize),
    Insert(usize),
}

fn diff(a: &[String], b: &[String]) -> Vec<Step> {
    let (n, m) = (a.len() as isize, b.len() as isize);
    let max = (n + m).max(1) as usize;
    let off = max as isize + 1;
    let at = |k: isize| (off + k) as usize;
    let mut v = vec![0isize; 2 * max + 3];
    let mut trace: Vec<Vec<isize>> = Vec::new();
    let mut found = false;
    for d in 0..=max as isize {
        trace.push(v.clone());
        let mut k = -d;
        while k <= d {
            let mut x = if k == -d || (k != d && v[at(k - 1)] < v[at(k + 1)]) { v[at(k + 1)] } else { v[at(k - 1)] + 1 };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[at(k)] = x;
            if x >= n && y >= m {
                found = true;
                break;
            }
            k += 2;
        }
        if found {
            break;
        }
    }
    let mut steps = Vec::new();
    let (mut x, mut y) = (n, m);
    for (d, v) in trace.iter().enumerate().rev() {
        let d = d as isize;
        let k = x - y;
        let prev_k = if k == -d || (k != d && v[at(k - 1)] < v[at(k + 1)]) { k + 1 } else { k - 1 };
        let px = v[at(prev_k)];
        let py = px - prev_k;
        while x > px && y > py && x > 0 && y > 0 {
            x -= 1;
            y -= 1;
            steps.push(Step::Equal(x as usize, y as usize));
        }
        if d > 0 {
            if x == px {
                steps.push(Step::Insert((y - 1) as usize));
            } else {
                steps.push(Step::Delete((x - 1) as usize));
            }
        }
        x = px;
        y = py;
    }
    steps.reverse();
    steps
}

fn rects_by_page(ws: &[&Word]) -> (Option<usize>, Vec<[f64; 4]>) {
    let page = ws.first().map(|w| w.page);
    (page, ws.iter().filter(|w| Some(w.page) == page).map(|w| w.rect.map(r2)).collect())
}

/// The differences between this document's words (`a`) and the other's (`b`).
pub fn compare(a: &[Word], b: &[Word]) -> Value {
    let at: Vec<String> = a.iter().map(|w| w.text.clone()).collect();
    let bt: Vec<String> = b.iter().map(|w| w.text.clone()).collect();
    let steps = if a.len() + b.len() <= 20_000 {
        diff(&at, &bt)
    } else {
        // Long documents: page against page, so the work stays bounded.
        let pages = a.iter().chain(b).map(|w| w.page + 1).max().unwrap_or(0);
        let mut steps = Vec::new();
        let (mut ia, mut ib) = (0, 0);
        for p in 0..pages {
            let ea = ia + a[ia..].iter().take_while(|w| w.page == p).count();
            let eb = ib + b[ib..].iter().take_while(|w| w.page == p).count();
            for s in diff(&at[ia..ea], &bt[ib..eb]) {
                steps.push(match s {
                    Step::Equal(i, j) => Step::Equal(i + ia, j + ib),
                    Step::Delete(i) => Step::Delete(i + ia),
                    Step::Insert(j) => Step::Insert(j + ib),
                });
            }
            ia = ea;
            ib = eb;
        }
        steps
    };
    let mut changes = Vec::new();
    let mut dels: Vec<&Word> = Vec::new();
    let mut ins: Vec<&Word> = Vec::new();
    let mut last_a: Option<&Word> = None;
    let flush = |dels: &mut Vec<&Word>, ins: &mut Vec<&Word>, last_a: Option<&Word>, changes: &mut Vec<Value>| {
        if dels.is_empty() && ins.is_empty() {
            return;
        }
        let kind = if dels.is_empty() { "added" } else if ins.is_empty() { "removed" } else { "changed" };
        let (page, rects) = rects_by_page(dels);
        let (other_page, other_rects) = rects_by_page(ins);
        // An insertion is shown where it would go in this document: after the last common word.
        let page = page.or(last_a.map(|w| w.page)).unwrap_or(0);
        let rects = if rects.is_empty() { last_a.map(|w| vec![[r2(w.rect[0] + w.rect[2]), r2(w.rect[1]), 4.0, r2(w.rect[3])]]).unwrap_or_default() } else { rects };
        changes.push(json!({
            "kind": kind, "page": page, "rects": rects,
            "text": dels.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" "),
            "otherPage": other_page, "otherRects": other_rects,
            "otherText": ins.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" "),
        }));
        dels.clear();
        ins.clear();
    };
    for s in &steps {
        match s {
            Step::Equal(i, _) => {
                flush(&mut dels, &mut ins, last_a, &mut changes);
                last_a = Some(&a[*i]);
            }
            Step::Delete(i) => dels.push(&a[*i]),
            Step::Insert(j) => ins.push(&b[*j]),
        }
    }
    flush(&mut dels, &mut ins, last_a, &mut changes);
    json!({ "same": changes.is_empty(), "words": a.len(), "otherWords": b.len(), "changes": changes })
}

/// A page's text as rows and columns: runs split at wide gaps into cells, cells lined up by their
/// left edges.
pub fn table(items: &[Item]) -> Vec<Vec<String>> {
    struct Cell {
        text: String,
        x: f64,
        y: f64,
        size: f64,
    }
    let mut cells: Vec<Cell> = Vec::new();
    for it in items.iter().filter(|i| !i.vertical) {
        let mut cur = String::new();
        let mut rects: Vec<[f64; 4]> = Vec::new();
        let gap = it.size * 0.9;
        let mut push = |cur: &mut String, rects: &mut Vec<[f64; 4]>| {
            let t = cur.trim().to_string();
            if !t.is_empty() {
                let b = union(rects.iter().copied());
                cells.push(Cell { text: t, x: b[0], y: b[1] + b[3] * 0.8, size: it.size });
            }
            cur.clear();
            rects.clear();
        };
        for c in &it.chars {
            if c.c == ' ' && c.rect[2] > gap {
                push(&mut cur, &mut rects);
                continue;
            }
            cur.push(c.c);
            if !c.c.is_whitespace() {
                rects.push(c.rect);
            }
        }
        push(&mut cur, &mut rects);
    }
    if cells.is_empty() {
        return Vec::new();
    }
    // Rows: cells whose baselines agree.
    cells.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)));
    let mut rows: Vec<Vec<usize>> = Vec::new();
    for (i, c) in cells.iter().enumerate() {
        match rows.last_mut() {
            Some(r) if (cells[r[0]].y - c.y).abs() < c.size.min(cells[r[0]].size) * 0.5 => r.push(i),
            _ => rows.push(vec![i]),
        }
    }
    // Columns: left edges clustered.
    let mut xs: Vec<f64> = cells.iter().map(|c| c.x).collect();
    xs.sort_by(f64::total_cmp);
    let tol = cells.iter().map(|c| c.size).sum::<f64>() / cells.len() as f64 * 0.9;
    let mut cols: Vec<f64> = Vec::new();
    for x in xs {
        match cols.last() {
            Some(&l) if x - l < tol => {}
            _ => cols.push(x),
        }
    }
    let col_of = |x: f64| cols.iter().rposition(|&c| c <= x + tol * 0.5).unwrap_or(0);
    rows.iter()
        .map(|r| {
            let mut out: Vec<String> = Vec::new();
            let mut r = r.clone();
            r.sort_by(|a, b| cells[*a].x.total_cmp(&cells[*b].x));
            for i in r {
                let mut k = col_of(cells[i].x);
                if !out.is_empty() && k + 1 < out.len() {
                    k = out.len() - 1;
                }
                while out.len() <= k {
                    out.push(String::new());
                }
                if out[k].is_empty() {
                    out[k] = cells[i].text.clone();
                } else {
                    out[k] = format!("{} {}", out[k], cells[i].text);
                }
            }
            out
        })
        .collect()
}

/// Two drawn pages side by side: the boxes (in points) where they look different, and how much of the page
/// that is. A point counts when its colour is outside what stands around it in the other picture, so letters
/// drawn a hair further do not.
pub fn look(a: &Pixmap, b: &Pixmap, size: (f32, f32), other: (f32, f32), tolerance: u8) -> Result<Value, String> {
    const CELL: usize = 8;
    let (aw, ah, bw, bh) = (a.width() as usize, a.height() as usize, b.width() as usize, b.height() as usize);
    let (da, db) = (a.data_as_u8_slice(), b.data_as_u8_slice());
    let (w, h) = (aw.max(bw), ah.max(bh));
    let at = |d: &[u8], dw: usize, dh: usize, x: usize, y: usize| -> [u8; 3] {
        if x < dw && y < dh {
            let i = (y * dw + x) * 4;
            [d[i], d[i + 1], d[i + 2]]
        } else {
            [255; 3]
        }
    };
    let near = |p: [u8; 3], q: [u8; 3]| p.iter().zip(q).all(|(x, y)| x.abs_diff(y) <= tolerance);
    let lone = |p: [u8; 3], d: &[u8], dw: usize, dh: usize, x: usize, y: usize| {
        let (mut lo, mut hi) = ([255u8; 3], [0u8; 3]);
        for q in (y.saturating_sub(1)..=y + 1).flat_map(|v| (x.saturating_sub(1)..=x + 1).map(move |u| (u, v))).map(|(u, v)| at(d, dw, dh, u, v)) {
            for k in 0..3 {
                lo[k] = lo[k].min(q[k]);
                hi[k] = hi[k].max(q[k]);
            }
        }
        (0..3).any(|k| p[k] < lo[k].saturating_sub(tolerance) || p[k] > hi[k].saturating_add(tolerance))
    };
    let (cw, ch) = (w.div_ceil(CELL), h.div_ceil(CELL));
    let mut cells = vec![0u32; cw * ch];
    let mut count = 0usize;
    for y in 0..h {
        for x in 0..w {
            let (p, q) = (at(da, aw, ah, x, y), at(db, bw, bh, x, y));
            if !near(p, q) && (lone(p, db, bw, bh, x, y) || lone(q, da, aw, ah, x, y)) {
                cells[y / CELL * cw + x / CELL] += 1;
                count += 1;
            }
        }
    }
    // Cells that touch, or stand one cell apart, are one place.
    let on = |x: usize, y: usize| cells[y * cw + x] > 1;
    let mut seen = vec![false; cw * ch];
    let mut boxes: Vec<[usize; 4]> = Vec::new();
    for start in 0..cw * ch {
        if seen[start] || !on(start % cw, start / cw) {
            continue;
        }
        seen[start] = true;
        let mut todo = vec![start];
        let mut r = [cw, ch, 0, 0];
        while let Some(i) = todo.pop() {
            let (x, y) = (i % cw, i / cw);
            r = [r[0].min(x), r[1].min(y), r[2].max(x + 1), r[3].max(y + 1)];
            for v in y.saturating_sub(1)..(y + 2).min(ch) {
                for u in x.saturating_sub(2)..(x + 3).min(cw) {
                    if !seen[v * cw + u] && on(u, v) {
                        seen[v * cw + u] = true;
                        todo.push(v * cw + u);
                    }
                }
            }
        }
        boxes.push(r);
    }
    // Boxes that overlap become one.
    let mut i = 0;
    while i < boxes.len() && boxes.len() < 4000 {
        let a = boxes[i];
        match (0..boxes.len()).find(|&j| j != i && boxes[j][0] < a[2] && a[0] < boxes[j][2] && boxes[j][1] < a[3] && a[1] < boxes[j][3]) {
            Some(j) => {
                let b = boxes[j];
                boxes[i] = [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])];
                boxes.swap_remove(j);
                i = 0;
            }
            None => i += 1,
        }
    }
    boxes.sort_by_key(|b| (b[1], b[0]));
    let k = f64::from(size.0) / aw.max(1) as f64 * CELL as f64;
    let rects: Vec<[f64; 4]> = boxes.iter().take(400).map(|b| [b[0] as f64 * k, b[1] as f64 * k, (b[2] - b[0]) as f64 * k, (b[3] - b[1]) as f64 * k].map(r2)).collect();
    let mut out = json!({ "rects": rects, "share": r2(count as f64 * 100.0 / (w * h).max(1) as f64) });
    if (size.0 - other.0).abs() > 1.0 || (size.1 - other.1).abs() > 1.0 {
        out["sizes"] = json!([[size.0, size.1], [other.0, other.1]]);
    }
    Ok(out)
}
