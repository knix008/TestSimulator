//! Tables: rows, columns, cells, sizes, borders, sums, sorting.
use super::format::*;
use super::*;

/// The cells of an area as a table of their own.
pub fn part(t: &Table, a: [u16; 4]) -> Table {
    let mut n = Table { rows: a[1] - a[0] + 1, cols: a[3] - a[2] + 1, caption: None, zones: vec![], ..t.clone() };
    n.cells.retain(|c| c.row >= a[0] && c.row <= a[1] && c.col >= a[2] && c.col <= a[3]);
    for c in &mut n.cells {
        c.row -= a[0];
        c.col -= a[2];
    }
    fit(&mut n);
    n
}
/// The table's size from its cells.
pub fn fit(t: &mut Table) {
    t.common.w = t.col_widths().iter().sum();
    t.common.h = t.row_heights().iter().sum();
}
fn empty_like(c: &Cell) -> Vec<Arc<Para>> {
    let p = c.paras.first();
    vec![Arc::new(Para { ps: p.map_or(0, |p| p.ps), style: p.map_or(0, |p| p.style), ..Para::new(0, p.map_or(0, |p| p.cs_at(0))) })]
}
pub fn new_cell(row: u16, col: u16, w: i32, h: i32, border: u16, ps: u16, cs: u32) -> Cell {
    let mut c = Cell { row, col, rs: 1, cs: 1, w, h, pad: [510, 510, 141, 141], border, paras: vec![Arc::new(Para::new(ps, cs))], ..Default::default() };
    c.set_valign(1);
    c
}
/// Sets the widths of all cells from the columns' widths.
fn set_widths(t: &mut Table, w: &[i32]) {
    for c in &mut t.cells {
        c.w = w[c.col as usize..((c.col + c.cs) as usize).min(w.len())].iter().sum();
    }
    t.common.w = w.iter().sum();
}
fn set_heights(t: &mut Table, h: &[i32]) {
    for c in &mut t.cells {
        c.h = h[c.row as usize..((c.row + c.rs) as usize).min(h.len())].iter().sum();
    }
    t.common.h = h.iter().sum();
}

/// Sizes in the proportions they have, together `total`, none below its least.
fn share(old: &[i32], least: &[i32], total: i32) -> Vec<i32> {
    let mut out = old.to_vec();
    let mut fixed = vec![false; old.len()];
    loop {
        let open: Vec<usize> = (0..old.len()).filter(|i| !fixed[*i]).collect();
        if open.is_empty() { return out }
        let room = (total - (0..old.len()).filter(|i| fixed[*i]).map(|i| out[i]).sum::<i32>()).max(0) as i64;
        let sum = open.iter().map(|i| old[*i].max(1) as i64).sum::<i64>();
        let (mut run, mut given, mut again) = (0i64, 0i64, false);
        for i in &open {
            run += old[*i].max(1) as i64;
            let upto = room * run / sum;
            out[*i] = (upto - given) as i32;
            given = upto;
        }
        for i in open { if out[i] < least[i] { (out[i], fixed[i], again) = (least[i], true, true) } }
        if !again { return out }
    }
}
/// The sizes after the line behind `n` went by `d`. Lines `a..=b` are chosen together: when the line is one of theirs they
/// all grow or shrink in proportion and the line stays under the pointer. `keep`: what follows gives or takes the difference.
fn moved(old: &[i32], least: &[i32], (a, b): (usize, usize), n: usize, d: i32, keep: bool) -> Vec<i32> {
    let mut w = old.to_vec();
    let last = old.len() - 1;
    let sum = |v: &[i32]| v.iter().sum::<i32>();
    if a < b && n >= a && n <= b {
        let (all, before) = (sum(&old[a..=b]), sum(&old[a..=n]).max(1));
        let mut total = (all as i64 * (before + d).max(1) as i64 / before as i64) as i32;
        total = total.max(sum(&least[a..=b]));
        if keep && b < last {
            total = total.min(all + sum(&old[b + 1..]) - sum(&least[b + 1..]));
            w[b + 1..].copy_from_slice(&share(&old[b + 1..], &least[b + 1..], sum(&old[b + 1..]) + all - total));
        }
        w[a..=b].copy_from_slice(&share(&old[a..=b], &least[a..=b], total));
    } else if keep && a < b && n + 1 == a {
        let all = sum(&old[a..=b]);
        let d = d.max(least[n] - old[n]).min(all - sum(&least[a..=b]));
        w[n] += d;
        w[a..=b].copy_from_slice(&share(&old[a..=b], &least[a..=b], all - d));
    } else {
        let mut d = d.max(least[n] - old[n]);
        if keep && n < last { d = d.min(old[n + 1] - least[n + 1]); w[n + 1] -= d }
        w[n] += d;
    }
    w
}
/// New widths of columns; cells with places of their own keep the difference to them.
fn change_widths(t: &mut Table, new: &[i32]) {
    let old = t.col_widths();
    for c in &mut t.cells {
        let r = c.col as usize..((c.col + c.cs) as usize).min(new.len());
        c.w = (c.w + new[r.clone()].iter().sum::<i32>() - old[r].iter().sum::<i32>()).max(100);
    }
    t.common.w += new.iter().sum::<i32>() - old.iter().sum::<i32>();
}

pub fn insert_row(t: &mut Table, at: u16, like: u16) {
    let heights = t.row_heights();
    let mut new = vec![];
    for c in &mut t.cells {
        if c.row < at && c.row + c.rs > at {
            c.rs += 1;
            c.h += heights[like as usize];
            continue;
        }
        if c.row <= like && like < c.row + c.rs {
            new.push(Cell { row: at, rs: 1, h: heights[like as usize], paras: empty_like(c), name: String::new(), attr: c.attr & !(1 << 18), ..c.clone() });
        }
    }
    // A cell that grew covers its place already.
    let grown: Vec<(u16, u16)> = t.cells.iter().filter(|c| c.row < at && c.row + c.rs > at).map(|c| (c.col, c.col + c.cs)).collect();
    for c in &mut t.cells {
        if c.row >= at {
            c.row += 1;
        }
    }
    new.retain(|c| !grown.iter().any(|g| g.0 <= c.col && c.col < g.1));
    t.cells.extend(new);
    for z in &mut t.zones {
        if z.r0 >= at { z.r0 += 1 }
        if z.r1 >= at { z.r1 += 1 }
    }
    t.rows += 1;
    t.sort_cells();
    fit(t);
}
pub fn insert_col(t: &mut Table, at: u16, like: u16, keep_width: bool) {
    let mut widths = t.col_widths();
    let total: i32 = widths.iter().sum();
    let mut new = vec![];
    for c in &mut t.cells {
        if c.col < at && c.col + c.cs > at {
            c.cs += 1;
            continue;
        }
        if c.col <= like && like < c.col + c.cs {
            new.push(Cell { col: at, cs: 1, paras: empty_like(c), name: String::new(), ..c.clone() });
        }
    }
    let grown: Vec<(u16, u16)> = t.cells.iter().filter(|c| c.col < at && c.col + c.cs > at).map(|c| (c.row, c.row + c.rs)).collect();
    for c in &mut t.cells {
        if c.col >= at {
            c.col += 1;
        }
    }
    new.retain(|c| !grown.iter().any(|g| g.0 <= c.row && c.row < g.1));
    t.cells.extend(new);
    for z in &mut t.zones {
        if z.c0 >= at { z.c0 += 1 }
        if z.c1 >= at { z.c1 += 1 }
    }
    let w = widths[like as usize];
    widths.insert(at as usize, w);
    if keep_width {
        let sum: i64 = widths.iter().map(|w| *w as i64).sum();
        widths.iter_mut().for_each(|w| *w = (*w as i64 * total as i64 / sum.max(1)) as i32);
    }
    t.cols += 1;
    t.sort_cells();
    set_widths(t, &widths);
}
pub fn delete_rows(t: &mut Table, a: u16, b: u16) {
    let n = b - a + 1;
    let heights = t.row_heights();
    t.cells.retain_mut(|c| {
        let (r0, r1) = (c.row, c.row + c.rs);
        let cut = r1.min(b + 1).saturating_sub(r0.max(a));
        if cut == c.rs {
            return false;
        }
        c.rs -= cut;
        if r0 >= a { c.row = if r0 > b { r0 - n } else { a } }
        true
    });
    t.rows -= n;
    let h: Vec<i32> = heights.iter().enumerate().filter(|(i, _)| (*i as u16) < a || *i as u16 > b).map(|(_, h)| *h).collect();
    t.zones.clear();
    t.sort_cells();
    set_heights(t, &h);
}
pub fn delete_cols(t: &mut Table, a: u16, b: u16) {
    let n = b - a + 1;
    let widths = t.col_widths();
    t.cells.retain_mut(|c| {
        let (r0, r1) = (c.col, c.col + c.cs);
        let cut = r1.min(b + 1).saturating_sub(r0.max(a));
        if cut == c.cs {
            return false;
        }
        c.cs -= cut;
        if r0 >= a { c.col = if r0 > b { r0 - n } else { a } }
        true
    });
    t.cols -= n;
    let w: Vec<i32> = widths.iter().enumerate().filter(|(i, _)| (*i as u16) < a || *i as u16 > b).map(|(_, h)| *h).collect();
    t.zones.clear();
    t.sort_cells();
    set_widths(t, &w);
}
/// Rows and columns no cell begins in go away.
fn squeeze(t: &mut Table) {
    let mut r = t.rows;
    while r > 1 {
        r -= 1;
        if !t.cells.iter().any(|c| c.row == r) {
            let (h, k) = (t.row_heights(), r as usize);
            let extra = h[k];
            for c in &mut t.cells {
                if c.row < r && c.row + c.rs > r { c.rs -= 1 } else if c.row > r { c.row -= 1 }
            }
            t.rows -= 1;
            let mut h2 = h.clone();
            h2.remove(k);
            h2[k - 1] += extra;
            set_heights(t, &h2);
        }
    }
    let mut r = t.cols;
    while r > 1 {
        r -= 1;
        if !t.cells.iter().any(|c| c.col == r) {
            let (h, k) = (t.col_widths(), r as usize);
            let extra = h[k];
            for c in &mut t.cells {
                if c.col < r && c.col + c.cs > r { c.cs -= 1 } else if c.col > r { c.col -= 1 }
            }
            t.cols -= 1;
            let mut h2 = h.clone();
            h2.remove(k);
            h2[k - 1] += extra;
            set_widths(t, &h2);
        }
    }
}
fn split_cell(t: &mut Table, n: usize, rows: u16, cols: u16) {
    // First the grid gets as many lines as are missing, then the cell is cut along them.
    let c = t.cells[n].clone();
    let (rows, cols) = (rows.max(1), cols.max(1));
    if cols > 1 {
        let widths = t.col_widths();
        let edges: Vec<i32> = widths.iter().scan(0, |s, w| { let v = *s; *s += w; Some(v) }).chain([widths.iter().sum()]).collect();
        let x0 = edges[c.col as usize];
        let want: Vec<i32> = (0..=cols as i32).map(|i| x0 + c.w * i / cols as i32).collect();
        let mut all = edges.clone();
        for w in &want[1..cols as usize] {
            if !all.iter().any(|e| (e - w).abs() < 60) { all.push(*w) }
        }
        all.sort();
        let at = |x: i32| all.iter().enumerate().min_by_key(|(_, e)| (*e - x).abs()).unwrap().0 as u16;
        for q in &mut t.cells {
            let (a, b) = (at(edges[q.col as usize]), at(edges[(q.col + q.cs) as usize]));
            (q.col, q.cs) = (a, b - a);
        }
        t.cols = all.len() as u16 - 1;
        let marks: Vec<u16> = want.iter().map(|w| at(*w)).collect();
        let w: Vec<i32> = all.windows(2).map(|w| w[1] - w[0]).collect();
        let base = t.cells[n].clone();
        for i in 1..cols as usize {
            t.cells.push(Cell { col: marks[i], cs: marks[i + 1] - marks[i], paras: empty_like(&base), name: String::new(), ..base.clone() });
        }
        t.cells[n].cs = marks[1] - marks[0];
        set_widths(t, &w);
    }
    if rows > 1 {
        let heights = t.row_heights();
        let edges: Vec<i32> = heights.iter().scan(0, |s, w| { let v = *s; *s += w; Some(v) }).chain([heights.iter().sum()]).collect();
        let c0 = t.cells[n].clone();
        let y0 = edges[c0.row as usize];
        let want: Vec<i32> = (0..=rows as i32).map(|i| y0 + c0.h * i / rows as i32).collect();
        let mut all = edges.clone();
        for w in &want[1..rows as usize] {
            if !all.iter().any(|e| (e - w).abs() < 30) { all.push(*w) }
        }
        all.sort();
        let at = |x: i32| all.iter().enumerate().min_by_key(|(_, e)| (*e - x).abs()).unwrap().0 as u16;
        for q in &mut t.cells {
            let (a, b) = (at(edges[q.row as usize]), at(edges[(q.row + q.rs) as usize]));
            (q.row, q.rs) = (a, b - a);
        }
        t.rows = all.len() as u16 - 1;
        let marks: Vec<u16> = want.iter().map(|w| at(*w)).collect();
        let h: Vec<i32> = all.windows(2).map(|w| w[1] - w[0]).collect();
        let (r0, r1, x0, x1) = (c0.row, c0.rs, c.col, 0);
        let _ = (r0, r1, x0, x1);
        // Every piece of the cut cell gets its rows.
        let first = t.cells[n].clone();
        let pieces: Vec<usize> = (0..t.cells.len()).filter(|i| *i == n || cols > 1 && *i >= t.cells.len() - (cols as usize - 1)).collect();
        for p in pieces {
            let base = t.cells[p].clone();
            for i in 1..rows as usize {
                t.cells.push(Cell { row: marks[i], rs: marks[i + 1] - marks[i], paras: empty_like(&first), name: String::new(), ..base.clone() });
            }
            t.cells[p].rs = marks[1] - marks[0];
        }
        set_heights(t, &h);
    }
    t.sort_cells();
}
/// Letters of a column: A, B, … AA.
pub fn col_name(mut n: usize) -> String {
    let mut s = String::new();
    loop {
        s.insert(0, (b'A' + (n % 26) as u8) as char);
        if n < 26 { return s }
        n = n / 26 - 1;
    }
}
pub fn number_in(s: &str) -> Option<f64> {
    let t: String = s.chars().filter(|c| !matches!(c, ',' | ' ' | '₩' | '￦' | '$' | '원' | '%')).collect();
    let t = t.trim();
    if let Some(x) = t.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
        return x.parse::<f64>().ok().map(|n| -n);
    }
    t.parse().ok()
}
pub fn show_number(v: f64, commas: bool, digits: Option<usize>) -> String {
    let s = match digits {
        Some(d) => format!("{v:.d$}"),
        None => { let s = format!("{v:.6}"); s.trim_end_matches('0').trim_end_matches('.').to_string() }
    };
    if !commas {
        return s;
    }
    let (sign, s) = s.strip_prefix('-').map_or(("", s.as_str()), |r| ("-", r));
    let (a, b) = s.split_once('.').map_or((s, String::new()), |(a, b)| (a, format!(".{b}")));
    let a: Vec<char> = a.chars().collect();
    let mut o = String::from(sign);
    for (i, c) in a.iter().enumerate() {
        if i > 0 && (a.len() - i) % 3 == 0 { o.push(',') }
        o.push(*c);
    }
    o + &b
}

/// Sums and other formulas: "=SUM(A1:B3)", "=A1*2+left", with SUM AVERAGE PRODUCT MIN MAX COUNT ROUND ABS SQRT INT IF.
pub struct Calc<'a> {
    pub s: Vec<char>,
    pub i: usize,
    /// Value of a cell: row, column.
    pub cell: &'a dyn Fn(usize, usize) -> Option<f64>,
    pub here: (usize, usize),
    pub size: (usize, usize),
}
impl Calc<'_> {
    pub fn run(mut self) -> Result<f64, String> {
        let v = self.compare()?;
        self.skip();
        if self.i < self.s.len() { return fail("the formula has a mistake") }
        if v.is_finite() { Ok(v) } else { fail("division by zero") }
    }
    fn skip(&mut self) {
        while self.s.get(self.i).is_some_and(|c| c.is_whitespace()) { self.i += 1 }
    }
    fn eat(&mut self, c: char) -> bool {
        self.skip();
        let y = self.s.get(self.i) == Some(&c);
        self.i += y as usize;
        y
    }
    fn compare(&mut self) -> Result<f64, String> {
        let a = self.sum()?;
        self.skip();
        let op: String = self.s[self.i..].iter().take(2).take_while(|c| "<>=".contains(**c)).collect();
        if op.is_empty() { return Ok(a) }
        self.i += op.len();
        let b = self.sum()?;
        Ok(match op.as_str() { "<" => a < b, ">" => a > b, "<=" => a <= b, ">=" => a >= b, "<>" => a != b, _ => a == b } as u8 as f64)
    }
    fn sum(&mut self) -> Result<f64, String> {
        let mut v = self.product()?;
        loop {
            if self.eat('+') { v += self.product()? } else if self.eat('-') { v -= self.product()? } else { return Ok(v) }
        }
    }
    fn product(&mut self) -> Result<f64, String> {
        let mut v = self.power()?;
        loop {
            if self.eat('*') || self.eat('×') { v *= self.power()? } else if self.eat('/') || self.eat('÷') { v /= self.power()? } else { return Ok(v) }
        }
    }
    fn power(&mut self) -> Result<f64, String> {
        let v = self.atom()?;
        if self.eat('^') { let e = self.power()?; return Ok(v.powf(e)) }
        if self.eat('%') { return Ok(v / 100.0) }
        Ok(v)
    }
    fn atom(&mut self) -> Result<f64, String> {
        if self.eat('-') { return Ok(-self.atom()?) }
        if self.eat('+') { return self.atom() }
        if self.eat('(') {
            let v = self.compare()?;
            return if self.eat(')') { Ok(v) } else { fail("a bracket is missing") };
        }
        self.skip();
        let from = self.i;
        while self.s.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == '.') { self.i += 1 }
        if self.i > from {
            return self.s[from..self.i].iter().collect::<String>().parse().map_err(|_| "the formula has a mistake".into());
        }
        while self.s.get(self.i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == '?') { self.i += 1 }
        let w: String = self.s[from..self.i].iter().collect::<String>().to_uppercase();
        if w.is_empty() { return fail("the formula has a mistake") }
        if self.eat('(') {
            let mut v = vec![];
            while !self.eat(')') {
                v.extend(self.arg()?);
                if !self.eat(',') && !self.eat(';') {
                    if self.eat(')') { break }
                    return fail("a bracket is missing");
                }
            }
            let n = v.len() as f64;
            let one = v.first().copied().unwrap_or(0.0);
            return Ok(match w.as_str() {
                "SUM" => v.iter().sum(),
                "AVERAGE" | "AVG" => if v.is_empty() { 0.0 } else { v.iter().sum::<f64>() / n },
                "PRODUCT" => v.iter().product(),
                "MIN" => v.iter().copied().reduce(f64::min).unwrap_or(0.0),
                "MAX" => v.iter().copied().reduce(f64::max).unwrap_or(0.0),
                "COUNT" => n,
                "ABS" => one.abs(),
                "SQRT" => one.sqrt(),
                "INT" => one.floor(),
                "SIGN" => if one == 0.0 { 0.0 } else { one.signum() },
                "MOD" => one.rem_euclid(*v.get(1).unwrap_or(&1.0)),
                "ROUND" => { let k = 10f64.powf(v.get(1).copied().unwrap_or(0.0)); (one * k).round() / k }
                "CEILING" => one.ceil(),
                "SIN" => one.sin(), "COS" => one.cos(), "TAN" => one.tan(), "LN" => one.ln(), "LOG" => one.log10(), "EXP" => one.exp(),
                "DEGTORAD" => one.to_radians(), "RADTODEG" => one.to_degrees(),
                "STDEVP" | "STDEV" => { let m = v.iter().sum::<f64>() / n; let d = if w == "STDEV" { n - 1.0 } else { n }; (v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / d.max(1.0)).sqrt() }
                "IF" => if one != 0.0 { *v.get(1).unwrap_or(&1.0) } else { *v.get(2).unwrap_or(&0.0) },
                "PI" => std::f64::consts::PI,
                _ => return fail("unknown function"),
            });
        }
        let (r, c) = self.place(&w)?;
        Ok((self.cell)(r, c).unwrap_or(0.0))
    }
    /// A cell name; "?" is this row or column.
    fn place(&self, w: &str) -> Result<(usize, usize), String> {
        let letters: String = w.chars().take_while(|c| c.is_ascii_alphabetic() || *c == '?').collect();
        let digits = &w[letters.len()..];
        let c = if letters.starts_with('?') { self.here.1 } else { letters.bytes().fold(0usize, |v, b| v * 26 + (b - b'A') as usize + 1).wrapping_sub(1) };
        let r = if digits.is_empty() && w.contains('?') { self.here.0 } else { digits.parse::<usize>().map_err(|_| "unknown name in the formula")?.wrapping_sub(1) };
        if letters.is_empty() || r >= self.size.0 || c >= self.size.1 { return fail("the formula names a cell that is not there") }
        Ok((r, c))
    }
    fn arg(&mut self) -> Result<Vec<f64>, String> {
        self.skip();
        let from = self.i;
        let mut j = from;
        while self.s.get(j).is_some_and(|c| c.is_ascii_alphanumeric() || *c == '?' || *c == ':') { j += 1 }
        let w: String = self.s[from..j].iter().collect::<String>().to_uppercase();
        let (hr, hc) = self.here;
        let area = match w.as_str() {
            "LEFT" => Some(((hr, 0), (hr, hc.wrapping_sub(1)))).filter(|_| hc > 0),
            "RIGHT" => Some(((hr, hc + 1), (hr, self.size.1 - 1))),
            "ABOVE" => Some(((0, hc), (hr.wrapping_sub(1), hc))).filter(|_| hr > 0),
            "BELOW" => Some(((hr + 1, hc), (self.size.0 - 1, hc))),
            w if w.contains(':') => { let (a, b) = w.split_once(':').unwrap(); Some((self.place(a)?, self.place(b)?)) }
            _ => return Ok(vec![self.compare()?]),
        };
        self.i = j;
        let mut v = vec![];
        if let Some((a, b)) = area {
            for r in a.0.min(b.0)..=a.0.max(b.0) {
                for c in a.1.min(b.1)..=a.1.max(b.1) {
                    v.extend((self.cell)(r, c));
                }
            }
        }
        Ok(v)
    }
}

impl Editor {
    /// The table and the cells a table command works on.
    fn cells_here(&self) -> Result<(Obj, Vec<usize>, [u16; 4]), String> {
        let (o, n) = self.table_here().ok_or("put the caret in a table first")?;
        if let Some(c) = &self.sel.cells {
            return Ok((o, c.list.clone(), c.area));
        }
        let t = self.table(&o)?;
        if !self.sel.objs.is_empty() {
            return Ok((o, (0..t.cells.len()).collect(), [0, t.rows - 1, 0, t.cols - 1]));
        }
        let c = t.cells.get(n).ok_or("put the caret in a table first")?;
        Ok((o, vec![n], [c.row, c.row + c.rs - 1, c.col, c.col + c.cs - 1]))
    }
    pub fn cell_pos(&self, o: &Obj, n: usize) -> Pos {
        Pos::new(o.sec, &o.steps, 0, 0).inner(o.para, o.ctrl, n)
    }
    fn goto_cell(&mut self, o: &Obj, row: u16, col: u16) {
        let Ok(t) = self.table(o) else { return };
        let n = t.at(row.min(t.rows - 1), col.min(t.cols - 1)).unwrap_or(0);
        let p = self.cell_pos(o, n);
        self.caret_to(p);
    }
    pub fn new_table(&mut self, rows: u16, cols: u16, v: &Value) -> Result<Obj, String> {
        if rows == 0 || cols == 0 || rows > 1000 || cols > 63 {
            return fail("a table has 1 to 1000 rows and 1 to 63 columns");
        }
        self.delete_selection()?;
        let room = self.room_width();
        let w = v.mm("width").unwrap_or(room).min(room.max(1000));
        let h = v.mm("row_height").unwrap_or(1282);
        let mut b = BorderFill { sides: [Line::solid(1, 0); 4], ..Default::default() };
        if let Some(x) = v.get("border") {
            border_apply(&mut self.doc, &mut b, x);
        }
        let border = self.doc.border_id(b);
        let widths: Vec<i32> = match v.get("widths").and_then(|a| a.as_array()) {
            Some(a) if a.len() == cols as usize => a.iter().map(|x| (x.as_f64().unwrap_or(20.0) * MM) as i32).collect(),
            _ => (0..cols as i32).map(|i| w * (i + 1) / cols as i32 - w * i / cols as i32).collect(),
        };
        let cs = self.typing_cs();
        let ps = {
            let p = self.doc.para(&self.sel.head).map_or(0, |p| p.ps);
            let mut s = self.doc.info.ps(p).clone();
            (s.left, s.right, s.indent, s.before, s.after) = (0, 0, 0, 0, 0);
            s.set_head(0);
            s.numbering = 0;
            self.doc.ps_id(s)
        };
        let mut t = Table { common: ObjCommon::inline_of(widths.iter().sum(), h * rows as i32), attr: 2 | 4, rows, cols, pad: [510, 510, 141, 141], border, ..Default::default() };
        t.common.margin = [283, 283, 283, 283];
        if v.b("inline") != Some(true) {
            t.common.set_inline(0);
        }
        for r in 0..rows {
            for c in 0..cols {
                t.cells.push(new_cell(r, c, widths[c as usize], h, border, ps, cs));
            }
        }
        if let Some(a) = v.get("data").and_then(|a| a.as_array()) {
            for (r, row) in a.iter().enumerate() {
                for (c, x) in row.as_array().into_iter().flatten().enumerate() {
                    if let Some(q) = t.cells.iter_mut().find(|q| q.row as usize == r && q.col as usize == c) {
                        let s = x.as_str().map(String::from).unwrap_or_else(|| x.to_string());
                        q.paras = s.split('\n').map(|l| Arc::new(Para::with(l, ps, cs))).collect();
                    }
                }
            }
        }
        if v.b("header") == Some(true) {
            let id = {
                let mut b = self.doc.info.border(border).cloned().unwrap_or_default();
                b.fill = Fill::color(v.color("header_color").unwrap_or(rgb(0xE8, 0xEE, 0xF7)));
                self.doc.border_id(b)
            };
            let mut c = self.doc.info.cs(cs).clone();
            c.set_bold(1);
            let cs = self.doc.cs_id(c);
            let mut s = self.doc.info.ps(ps).clone();
            s.set_align(3);
            let ps = self.doc.ps_id(s);
            for q in t.cells.iter_mut().filter(|q| q.row == 0) {
                q.border = id;
                q.set_title(1);
                for p in &mut q.paras {
                    let p = Arc::make_mut(p);
                    p.ps = ps;
                    p.end_cs = cs;
                    p.text.iter_mut().for_each(|u| u.cs = cs);
                }
            }
        }
        // The caret's paragraph takes the table; text around it stays in paragraphs of its own.
        let h = self.sel.head.clone();
        let p = self.doc.para(&h).ok_or("no text here")?;
        if t.common.inline() == 0 && !p.is_empty() {
            if h.off > 0 {
                self.enter()?;
            }
            if !self.doc.para(&self.sel.head).is_some_and(|p| p.is_empty()) {
                self.enter()?;
                let q = self.sel.head.clone();
                self.caret_to(q.at(q.para - 1, 0));
            }
        }
        let o = self.put_ctrl(Ctrl::Table(Box::new(t)))?;
        // There is always a line to go on below.
        let list = self.doc.list_mut(o.sec, &o.steps).unwrap();
        if o.para + 1 == list.len() {
            let mut q = Para { ps: list[o.para].ps, style: list[o.para].style, ..Para::new(0, cs) };
            q.rev = next_rev();
            list.push(Arc::new(q));
        }
        let p = self.cell_pos(&o, 0);
        self.caret_to(p);
        Ok(o)
    }
    /// The width of the text around the caret.
    pub fn room_width(&self) -> i32 {
        let h = &self.sel.head;
        if let Some(s) = h.steps.last().filter(|s| s.0 < MEMO) {
            if let Some(c) = self.doc.ctrl(h.sec, &h.steps[..h.steps.len() - 1], s.0 as usize, s.1 as usize) {
                match c {
                    Ctrl::Table(t) => if let Some(c) = t.cells.get(s.2 as usize) { let p = t.pad_of(c); return c.w - p[0] - p[1]; },
                    Ctrl::Shape(s) => return (s.common.w - 600).max(1000),
                    _ => {}
                }
            }
        }
        let g = &self.doc.sections[h.sec].def.page;
        let w = g.size().0 - g.left - g.right - g.gutter;
        let c = self.columns_at(h);
        let n = c.count().max(1) as i32;
        (w - c.gap as i32 * (n - 1)) / n
    }

    /// Heights of the rows as shown, and the least their contents need.
    pub fn row_sizes(&self, o: &Obj) -> Result<(Vec<i32>, Vec<i32>), String> {
        let p = self.doc.list(o.sec, &o.steps).and_then(|l| l.get(o.para)).ok_or("no such table")?;
        Ok(crate::layout::table_rows(&self.doc, &self.cache, p, o.ctrl, self.table(o)?))
    }
    /// Sizes of the columns (rows) before and after the line behind `n` goes by `d`; the chosen cells of the table say
    /// which change together.
    fn line_moved(&self, o: &Obj, col: bool, n: usize, d: i32, keep: bool) -> Result<(Vec<i32>, Vec<i32>), String> {
        let (old, least) = if col { let w = self.table(o)?.col_widths(); let l = w.iter().map(|w| (*w).min(850)).collect(); (w, l) } else { self.row_sizes(o)? };
        if n >= old.len() { return Err("no such line".into()) }
        let mine = self.sel.cells.as_ref().filter(|c| c.sec == o.sec && c.steps == o.steps && c.para == o.para && c.ctrl == o.ctrl);
        let part = mine.map_or((n, n), |c| if col { (c.area[2] as usize, c.area[3] as usize) } else { (c.area[0] as usize, c.area[1] as usize) });
        let new = moved(&old, &least, part, n, d, keep);
        Ok((old, new))
    }
    /// Where a table's columns and rows are on the pages `from..=to`; with `index` and `by`, also the sizes after that move.
    pub fn table_lines(&mut self, v: &Value) -> Res {
        let o = v.get("obj").and_then(Obj::from).ok_or("which table?")?;
        let gap = self.table(&o)?.gap as i32;
        let widths = self.table(&o)?.col_widths();
        if let Some(n) = v.i("index") {
            let col = v.b("col").unwrap_or(false);
            let (a, b) = self.line_moved(&o, col, n as usize, v.mm("by").unwrap_or(0), v.b("keep").unwrap_or(col))?;
            return Ok(json!({ "old": a, "new": b }));
        }
        let (from, to) = (v.i("from").unwrap_or(0) as usize, v.i("to").unwrap_or(0) as usize);
        self.layout();
        let l = self.layout();
        let mut pages = vec![];
        for i in from..=to.min(l.pages.len().saturating_sub(1)) {
            for p in super::view::page_places(&l.pages[i]) {
                if p.sec == o.sec && p.steps == o.steps && p.para == o.para && p.ctrl == o.ctrl && p.m[1].abs() < 1e-6 && p.m[0] > 0.0 { pages.push((i, p)) }
            }
        }
        let t = self.table(&o)?;
        let mut parts: Vec<Value> = vec![];
        let mut k = 0;
        while k < pages.len() {
            let (page, whole) = &pages[k];
            k += 1;
            if whole.list.is_some() { continue }
            // Rows from the cells of this part: the shortest that begins at a height names its row.
            let mut rows: Vec<(i64, u16, u16, f64)> = vec![];
            while let Some((_, q)) = pages.get(k).filter(|(i, q)| i == page && q.list.is_some()) {
                k += 1;
                let Some(c) = t.cells.get(q.list.unwrap()) else { continue };
                let y = q.m[5].round() as i64;
                match rows.iter_mut().find(|r| (r.0 - y).abs() < 3) {
                    Some(r) => if c.rs < r.2 { *r = (y, c.row, c.rs, q.h) },
                    None => rows.push((y, c.row, c.rs, q.h)),
                }
            }
            rows.sort_by_key(|r| r.0);
            parts.push(json!({ "page": page, "x": whole.m[2], "y": whole.m[5], "w": whole.w, "h": whole.h, "rows": rows.iter().map(|r| json!([r.1, r.2, r.0, r.0 as f64 + r.3])).collect::<Vec<_>>() }));
        }
        Ok(json!({ "cols": widths.iter().map(|w| w + gap).collect::<Vec<_>>(), "rows": t.rows, "parts": parts }))
    }

    pub fn table_op(&mut self, op: &str, v: &Value) -> Res {
        let (o, list, a) = match v.get("obj").and_then(Obj::from).filter(|_| op.starts_with("move_") || op == "grow") { Some(o) => { self.table(&o)?; (o, vec![], [0; 4]) } None => self.cells_here()? };
        let count = v.i("count").unwrap_or(1).clamp(1, 200) as u16;
        match op {
            "insert_row_above" | "insert_row_below" => {
                let below = op.ends_with("below");
                let (at, like) = if below { (a[1] + 1, a[1]) } else { (a[0], a[0]) };
                let t = self.table_mut(&o)?;
                for i in 0..count { insert_row(t, at, if below { like } else { like + i }) }
                self.goto_cell(&o, at, a[2]);
            }
            "insert_col_left" | "insert_col_right" => {
                let right = op.ends_with("right");
                let (at, like) = if right { (a[3] + 1, a[3]) } else { (a[2], a[2]) };
                let keep = v.b("keep_width").unwrap_or(true);
                let t = self.table_mut(&o)?;
                if t.cols + count > 63 { return fail("a table has at most 63 columns") }
                for i in 0..count { insert_col(t, at, if right { like } else { like + i }, keep) }
                self.goto_cell(&o, a[0], at);
            }
            "delete_row" | "delete_col" => {
                let row = op == "delete_row";
                let t = self.table_mut(&o)?;
                let all = if row { a[1] - a[0] + 1 >= t.rows } else { a[3] - a[2] + 1 >= t.cols };
                if all { return self.delete_table(&o) }
                if row { delete_rows(t, a[0], a[1]) } else { delete_cols(t, a[2], a[3]) }
                squeeze(t);
                self.goto_cell(&o, a[0], a[2]);
            }
            "delete_table" => return self.delete_table(&o),
            "merge" => {
                if list.len() < 2 { return fail("select several cells first") }
                let t = self.table_mut(&o)?;
                let mut paras = vec![];
                for n in &list {
                    let c = &t.cells[*n];
                    if c.paras.iter().any(|p| !p.is_empty()) { paras.extend(c.paras.iter().cloned()) }
                }
                let (w, h) = (t.col_widths()[a[2] as usize..=a[3] as usize].iter().sum(), t.row_heights()[a[0] as usize..=a[1] as usize].iter().sum());
                let first = list[0];
                let last_border = t.cells[*list.last().unwrap()].border;
                let c = &mut t.cells[first];
                (c.row, c.rs, c.col, c.cs, c.w, c.h) = (a[0], a[1] - a[0] + 1, a[2], a[3] - a[2] + 1, w, h);
                if !paras.is_empty() { c.paras = paras }
                let mut i = 0;
                t.cells.retain(|_| { let keep = i == first || !list.contains(&i); i += 1; keep });
                squeeze(t);
                // The far sides come from the last cell.
                let mine = self.table(&o)?.at(a[0], a[2]).unwrap_or(0);
                let (b0, b1) = (self.table(&o)?.cells[mine].border, last_border);
                if b0 != b1 {
                    if let (Some(x), Some(y)) = (self.doc.info.border(b0).cloned(), self.doc.info.border(b1).cloned()) {
                        let id = self.doc.border_id(BorderFill { sides: [x.sides[0], y.sides[1], x.sides[2], y.sides[3]], ..x });
                        self.table_mut(&o)?.cells[mine].border = id;
                    }
                }
                self.goto_cell(&o, a[0], a[2]);
            }
            "split" => {
                let (r, c) = (v.i("rows").unwrap_or(1).clamp(1, 100) as u16, v.i("cols").unwrap_or(2).clamp(1, 60) as u16);
                let t = self.table_mut(&o)?;
                if t.cols + c > 64 { return fail("a table has at most 63 columns") }
                if v.b("merge_first") == Some(true) && list.len() > 1 {
                    self.table_op("merge", &Value::Null)?;
                    return self.table_op("split", &json!({ "rows": r, "cols": c }));
                }
                let marks: Vec<(u16, u16)> = list.iter().map(|n| (t.cells[*n].row, t.cells[*n].col)).collect();
                if marks.len() == 1 { split_cell(t, list[0], r, c) } else {
                    // From the last to the first the numbers of the others stay.
                    let ids: Vec<u64> = list.iter().map(|n| t.cells[*n].paras[0].rev).collect();
                    for id in ids {
                        if let Some(n) = t.cells.iter().position(|c| c.paras[0].rev == id) { split_cell(t, n, r, c) }
                    }
                }
                self.goto_cell(&o, a[0], a[2]);
            }
            "same_width" | "same_height" => {
                let (shown, least) = self.row_sizes(&o)?;
                let t = self.table_mut(&o)?;
                let whole = list.len() == 1;
                if op == "same_width" {
                    let r = if whole { 0..t.cols as usize } else { a[2] as usize..a[3] as usize + 1 };
                    let mut w = t.col_widths();
                    let sum: i32 = w[r.clone()].iter().sum();
                    let n = r.len() as i32;
                    for (k, i) in r.enumerate() { w[i] = sum * (k as i32 + 1) / n - sum * k as i32 / n }
                    set_widths(t, &w);
                } else {
                    let r = if whole { 0..t.rows as usize } else { a[0] as usize..a[1] as usize + 1 };
                    let mut w = t.row_heights();
                    // From the heights that are seen; none lower than the fullest row needs.
                    let each = (shown[r.clone()].iter().sum::<i32>() / r.len() as i32).max(least[r.clone()].iter().copied().max().unwrap_or(0));
                    for i in r { w[i] = each }
                    set_heights(t, &w);
                }
            }
            // Moves the edge behind a column (or row) by mm; `keep` leaves the table as wide as it is.
            "move_col" | "move_row" => {
                let d = v.mm("by").unwrap_or(0);
                let keep = v.b("keep").unwrap_or(op == "move_col");
                let col = op == "move_col";
                let n = v.i("index").map(|i| i as usize).unwrap_or(if col { a[3] } else { a[1] } as usize);
                let (old, new) = self.line_moved(&o, col, n, d, keep)?;
                let t = self.table_mut(&o)?;
                if col { change_widths(t, &new) } else {
                    // Rows nobody touched keep the least height they had.
                    let mut h = t.row_heights();
                    for i in 0..h.len() { if new[i] != old[i] { h[i] = new[i] } }
                    set_heights(t, &h);
                }
            }
            // The whole table wider and higher by mm, in the proportions it has.
            "grow" => {
                let (shown, least) = self.row_sizes(&o)?;
                let (dw, dh) = (v.mm("dw").unwrap_or(0), v.mm("dh").unwrap_or(0));
                let t = self.table_mut(&o)?;
                if dw != 0 {
                    let w = t.col_widths();
                    let l: Vec<i32> = w.iter().map(|w| (*w).min(850)).collect();
                    let total = (w.iter().sum::<i32>() + dw).max(l.iter().sum());
                    change_widths(t, &share(&w, &l, total));
                }
                if dh != 0 {
                    let total = (shown.iter().sum::<i32>() + dh).max(least.iter().sum());
                    set_heights(t, &share(&shown, &least, total));
                }
            }
            "transpose" => {
                let t = self.table_mut(&o)?;
                let (w, h) = (t.common.w, t.row_heights());
                for c in &mut t.cells {
                    (c.row, c.col) = (c.col, c.row);
                    (c.rs, c.cs) = (c.cs, c.rs);
                }
                (t.rows, t.cols) = (t.cols, t.rows);
                t.sort_cells();
                let n = t.cols as i32;
                let each: Vec<i32> = (0..n).map(|i| w * (i + 1) / n - w * i / n).collect();
                let k = h.iter().copied().min().unwrap_or(1282).max(300);
                set_widths(t, &each);
                let rows = t.rows as usize;
                set_heights(t, &vec![k; rows]);
                self.goto_cell(&o, 0, 0);
            }
            // The table in two, the caret's row first in the new one.
            "split_table" => {
                if a[0] == 0 { return fail("put the caret in a lower row") }
                let t = self.table_mut(&o)?;
                if t.cells.iter().any(|c| c.row < a[0] && c.row + c.rs > a[0]) { return fail("a merged cell is in the way") }
                let mut low = part(t, [a[0], t.rows - 1, 0, t.cols - 1]);
                low.common.id = next_rev() as u32 | 0x4000_0000;
                delete_rows(t, a[0], t.rows - 1);
                let p = self.doc.para(&Pos::new(o.sec, &o.steps, o.para, 0)).unwrap();
                let mut q = Para { ps: p.ps, style: p.style, ..Para::new(0, p.end_cs) };
                let cs = p.end_cs;
                let gap = Arc::new(Para { rev: next_rev(), ..q.clone() });
                q.push_ctrl(Ctrl::Table(Box::new(low)), cs);
                let l = self.doc.list_mut(o.sec, &o.steps).unwrap();
                l.insert(o.para + 1, gap);
                l.insert(o.para + 2, Arc::new(q));
                self.caret_to(Pos::new(o.sec, &o.steps, o.para + 1, 0));
            }
            "join_table" => {
                let l = self.doc.list(o.sec, &o.steps).unwrap();
                let next = l.iter().enumerate().skip(o.para + 1).find_map(|(i, p)| p.ctrls.iter().position(|c| matches!(c, Ctrl::Table(_))).map(|c| (i, c)));
                let Some((i, c)) = next.filter(|(i, _)| l[o.para + 1..*i].iter().all(|p| p.is_empty())) else { return fail("no table follows this one") };
                let Ctrl::Table(b) = l[i].ctrls[c].clone() else { unreachable!() };
                let t = self.table_mut(&o)?;
                if b.cols != t.cols { return fail("the tables have different numbers of columns") }
                let n = t.rows;
                t.cells.extend(b.cells.into_iter().map(|c| Cell { row: c.row + n, ..c }));
                t.rows += b.rows;
                let w = t.col_widths();
                t.sort_cells();
                set_widths(t, &w);
                fit(t);
                let l = self.doc.list_mut(o.sec, &o.steps).unwrap();
                l.drain(o.para + 1..=i);
            }
            "to_text" => {
                let sep = if v.s("separator").is_empty() { "\t" } else { v.s("separator") }.to_string();
                let t = self.table(&o)?.clone();
                let mut lines: Vec<Para> = vec![];
                for r in 0..t.rows {
                    let mut line = Para::new(0, 0);
                    let mut first = true;
                    for c in t.cells.iter().filter(|c| c.row == r) {
                        if !first { let cs = line.text.last().map_or(0, |u| u.cs); line.push_str(&sep, cs) }
                        for (i, p) in c.paras.iter().enumerate() {
                            if i > 0 { let cs = p.cs_at(0); line.push_str(" ", cs) }
                            line.join(p);
                        }
                        first = false;
                    }
                    lines.push(line);
                }
                let l = self.doc.list_mut(o.sec, &o.steps).unwrap();
                let p = Arc::make_mut(&mut l[o.para]);
                let (ps, st) = (p.ps, p.style);
                let at = p.ctrl_pos(o.ctrl);
                p.remove(at, at + 1);
                p.rev = next_rev();
                let empty = p.is_empty();
                let n = lines.len();
                for (i, mut q) in lines.into_iter().enumerate() {
                    (q.ps, q.style) = (ps, st);
                    l.insert(o.para + 1 + i, Arc::new(q));
                }
                if empty { l.remove(o.para); }
                self.touch();
                let to = Pos::new(o.sec, &o.steps, o.para + n - empty as usize, usize::MAX);
                self.caret_to(to);
            }
            "clear" => {
                for n in &list {
                    let r = self.whole(o.sec, self.cell_pos(&o, *n).steps).unwrap();
                    self.cut_range(&r)?;
                }
            }
            "formula" => return self.formula(&o, &list, a, v),
            "sort" => {
                let key = v.i("col").map_or(a[2], |c| c as u16);
                let down = v.b("descending") == Some(true);
                let whole = list.len() == 1;
                let from = if whole { v.b("header").unwrap_or(true) as u16 } else { a[0] };
                let t = self.table(&o)?;
                let to = if whole { t.rows } else { a[1] + 1 };
                if t.cells.iter().any(|c| c.rs > 1 && c.row + c.rs > from && c.row < to) { return fail("merged cells cannot be sorted") }
                let mut rows: Vec<(u16, String)> = (from..to).map(|r| (r, t.at(r, key).map_or(String::new(), |n| t.cells[n].paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join(" ")))).collect();
                rows.sort_by(|a, b| {
                    let c = match (number_in(&a.1), number_in(&b.1)) { (Some(x), Some(y)) => x.total_cmp(&y), (Some(_), None) => std::cmp::Ordering::Less, (None, Some(_)) => std::cmp::Ordering::Greater, _ => a.1.cmp(&b.1) };
                    if down { c.reverse() } else { c }
                });
                let map: HashMap<u16, u16> = rows.iter().enumerate().map(|(i, r)| (r.0, from + i as u16)).collect();
                let t = self.table_mut(&o)?;
                for c in &mut t.cells { if let Some(r) = map.get(&c.row) { c.row = *r } }
                t.sort_cells();
                let h = t.row_heights();
                set_heights(t, &h);
            }
            // Goes on as the first cells begin: numbers, days, months, letters.
            "fill_series" => {
                let t = self.table(&o)?;
                let text = |n: usize| t.cells[n].paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n");
                let down = a[1] > a[0];
                let mut lines: Vec<Vec<usize>> = vec![];
                if down { for c in a[2]..=a[3] { lines.push((a[0]..=a[1]).filter_map(|r| t.at(r, c)).collect()) } } else { for r in a[0]..=a[1] { lines.push((a[2]..=a[3]).filter_map(|c| t.at(r, c)).collect()) } }
                let mut set = vec![];
                for l in lines {
                    let known: Vec<String> = l.iter().map(|n| text(*n)).take_while(|s| !s.is_empty()).collect();
                    for (i, n) in l.iter().enumerate().skip(known.len()) {
                        if let Some(s) = series(&known, i) { set.push((*n, s)) }
                    }
                }
                for (n, s) in set { self.set_cell(&o, n, &s)? }
            }
            "style" => return self.table_style(&o, v),
            _ => return fail("unknown table command"),
        }
        self.touch();
        ok()
    }
    pub fn delete_table(&mut self, o: &Obj) -> Res {
        let at = Pos::new(o.sec, &o.steps, o.para, 0);
        let off = self.doc.para(&at).ok_or("no table here")?.ctrl_pos(o.ctrl);
        let p = self.doc.para_mut(&at).unwrap();
        p.remove(off, off + 1);
        self.touch();
        self.caret_to(at.at(o.para, off));
        ok()
    }
    /// Replaces the words of a cell and keeps its look.
    pub fn set_cell(&mut self, o: &Obj, n: usize, s: &str) -> Result<(), String> {
        let t = self.table_mut(o)?;
        let c = t.cells.get_mut(n).ok_or("no such cell")?;
        let p = c.paras[0].clone();
        c.paras = s.split('\n').map(|l| Arc::new(Para { style: p.style, ..Para::with(l, p.ps, p.cs_at(0)) })).collect();
        Ok(())
    }
    pub fn cell_text(&self, o: &Obj, n: usize) -> String {
        self.table(o).ok().and_then(|t| t.cells.get(n)).map_or(String::new(), |c| c.paras.iter().map(|p| {
            let mut s = p.plain();
            // Formula fields and numbers count as their text.
            if s.is_empty() { s = String::new() }
            s
        }).collect::<Vec<_>>().join("\n"))
    }
    fn formula(&mut self, o: &Obj, list: &[usize], a: [u16; 4], v: &Value) -> Res {
        let kind = v.s("kind");
        let commas = v.b("commas").unwrap_or(true);
        let digits = v.i("digits").map(|d| d.clamp(0, 10) as usize);
        let t = self.table(o)?;
        let grid = |r: usize, c: usize| t.at(r as u16, c as u16).filter(|n| t.cells[*n].row as usize == r && t.cells[*n].col as usize == c).and_then(|n| number_in(&self.cell_text(o, n)));
        let mut set = vec![];
        if !v.s("formula").is_empty() || list.len() == 1 {
            let c = &t.cells[list[0]];
            let here = (c.row as usize, c.col as usize);
            let f = if !v.s("formula").is_empty() { v.s("formula").to_string() } else {
                // Without a block: the numbers above, or those at the left.
                let name = match kind { "average" => "AVERAGE", "product" => "PRODUCT", _ => "SUM" };
                let up = here.0 > 0 && grid(here.0 - 1, here.1).is_some();
                format!("={name}({})", if up { "ABOVE" } else { "LEFT" })
            };
            for n in list {
                let c = &t.cells[*n];
                let calc = Calc { s: f.trim().trim_start_matches(['=', '@']).chars().collect(), i: 0, cell: &grid, here: (c.row as usize, c.col as usize), size: (t.rows as usize, t.cols as usize) };
                set.push((*n, show_number(calc.run()?, commas, digits), f.clone()));
            }
        } else {
            // A block: the last cell of each row or column takes the result.
            let down = kind.ends_with("_row") || a[1] == a[0];
            let name = if kind.starts_with("average") { "AVERAGE" } else if kind.starts_with("product") { "PRODUCT" } else { "SUM" };
            let make = |vals: Vec<f64>| match name { "AVERAGE" => if vals.is_empty() { 0.0 } else { vals.iter().sum::<f64>() / vals.len() as f64 }, "PRODUCT" => vals.iter().product(), _ => vals.iter().sum() };
            if down {
                for r in a[0]..=a[1] {
                    let v: Vec<f64> = (a[2]..a[3]).filter_map(|c| grid(r as usize, c as usize)).collect();
                    if let Some(n) = t.at(r, a[3]) { if !v.is_empty() { set.push((n, show_number(make(v), commas, digits), format!("={name}(LEFT)"))) } }
                }
            } else {
                for c in a[2]..=a[3] {
                    let v: Vec<f64> = (a[0]..a[1]).filter_map(|r| grid(r as usize, c as usize)).collect();
                    if let Some(n) = t.at(a[1], c) { if !v.is_empty() { set.push((n, show_number(make(v), commas, digits), format!("={name}(ABOVE)"))) } }
                }
            }
        }
        let values: Vec<String> = set.iter().map(|s| s.1.clone()).collect();
        for (n, s, f) in set {
            self.set_cell(o, n, &s)?;
            // The formula stays with its result, so that it can be worked out again.
            let id = self.doc.fresh_id();
            let at = self.cell_pos(o, n);
            let len = s.chars().count();
            let p = self.doc.para_mut(&at).unwrap();
            let cs = p.cs_at(0);
            p.insert_ctrl(len, Ctrl::FieldEnd(id), cs);
            p.insert_ctrl(0, Ctrl::Field(Field { kind: "%fmu".into(), command: format!("{f}??%g,;;{s}"), id, ..Default::default() }), cs);
        }
        self.touch();
        Ok(json!({ "values": values }))
    }
    /// Works out all formulas of the document again.
    pub fn recalc(&mut self) -> Res {
        let mut found: Vec<(Obj, usize, String)> = vec![];
        fn look(list: &[Arc<Para>], sec: usize, steps: &[Step], out: &mut Vec<(Obj, usize, String)>) {
            for (i, p) in list.iter().enumerate() {
                for (k, c) in p.ctrls.iter().enumerate() {
                    if let Ctrl::Table(t) = c {
                        for (n, cell) in t.cells.iter().enumerate() {
                            for q in &cell.paras {
                                for f in &q.ctrls {
                                    if let Ctrl::Field(f) = f {
                                        if f.kind == "%fmu" { out.push((Obj { sec, steps: steps.to_vec(), para: i, ctrl: k }, n, f.command.split("??").next().unwrap_or("").into())) }
                                    }
                                }
                            }
                            let mut s = steps.to_vec();
                            s.push((i as u32, k as u32, n as u32));
                            look(&cell.paras, sec, &s, out);
                        }
                    }
                }
            }
        }
        for (i, s) in self.doc.sections.iter().enumerate() { look(&s.paras, i, &[], &mut found) }
        let n = found.len();
        for (o, c, f) in found {
            let _ = self.formula(&o, &[c], [0; 4], &json!({ "formula": f }));
        }
        Ok(json!({ "count": n }))
    }
    /// Pastes cells into the table around the caret, or as a new table.
    pub fn paste_cells(&mut self, mut t: Table) -> Res {
        for c in &mut t.cells { c.paras.iter_mut().for_each(|p| renew(Arc::make_mut(p))) }
        if let Some((o, n)) = self.table_here() {
            let d = self.table_mut(&o)?;
            let (r0, c0) = (d.cells[n].row, d.cells[n].col);
            while d.rows < r0 + t.rows { let n = d.rows; insert_row(d, n, n - 1) }
            for c in &t.cells {
                if let Some(k) = d.at(r0 + c.row, (c0 + c.col).min(d.cols - 1)).filter(|_| c0 + c.col < d.cols) {
                    d.cells[k].paras = c.paras.clone();
                    d.cells[k].border = c.border;
                }
            }
            self.touch();
            self.goto_cell(&o, r0, c0);
            return ok();
        }
        self.delete_selection()?;
        t.common = ObjCommon { id: next_rev() as u32 | 0x4000_0000, ..t.common };
        fit(&mut t);
        self.put_ctrl(Ctrl::Table(Box::new(t)))?;
        ok()
    }

    // --- Properties ------------------------------------------------------------------------------------------------

    pub fn table_json(&self) -> Value {
        let Ok((o, list, a)) = self.cells_here() else { return Value::Null };
        let Ok(t) = self.table(&o) else { return Value::Null };
        let c = &t.cells[list[0]];
        let i = &self.doc.info;
        json!({
            "obj": o.json(), "rows": t.rows, "cols": t.cols, "area": a, "cells": list.len(), "row": c.row, "col": c.col, "name": format!("{}{}", col_name(c.col as usize), c.row + 1),
            "split": (["none", "row", "cell"][t.split().min(2) as usize]), "repeat_title": t.repeat(), "gap": to_mm(t.gap as i32), "pad": t.pad.map(|v| to_mm(v as i32)), "border": i.border(t.border).map(border_json),
            "col_widths": t.col_widths().iter().map(|w| to_mm(*w)).collect::<Vec<_>>(), "row_heights": t.row_heights().iter().map(|w| to_mm(*w)).collect::<Vec<_>>(),
            "cell": { "width": to_mm(c.w), "height": to_mm(c.h), "valign": (["top", "center", "bottom"][c.valign().min(2) as usize]), "vertical": c.vertical() != 0, "one_line": c.wrap() == 1, "own_pad": c.own_pad() == 1, "pad": c.pad.map(|v| to_mm(v as i32)),
                "protect": c.protect() == 1, "title": c.title() == 1, "editable": c.editable() == 1, "name": c.name, "border": i.border(c.border).map(border_json) },
        })
    }
    pub fn set_table(&mut self, v: &Value) -> Res {
        let (o, _, _) = self.cells_here()?;
        let border = match v.get("border") {
            Some(b) => {
                let mut x = self.doc.info.border(self.table(&o)?.border).cloned().unwrap_or_default();
                border_apply(&mut self.doc, &mut x, b);
                Some(self.doc.border_id(x))
            }
            None => None,
        };
        let t = self.table_mut(&o)?;
        if let Some(b) = border { t.border = b }
        if let Some(n) = v.get("split").and_then(|s| index(&["none", "row", "cell"], s)) { set_bits(&mut t.attr, 0, 2, n) }
        if let Some(b) = v.b("repeat_title") { set_bits(&mut t.attr, 2, 1, b as u32) }
        if let Some(g) = v.mm("gap") { t.gap = g as i16 }
        if let Some(a) = v.get("pad").and_then(|a| a.as_array()) { for i in 0..4 { t.pad[i] = (a.get(i).and_then(|x| x.as_f64()).unwrap_or(1.8) * MM) as i16 } }
        if let Some(a) = v.get("col_widths").and_then(|a| a.as_array()).filter(|a| a.len() == t.cols as usize) {
            let w: Vec<i32> = a.iter().map(|x| ((x.as_f64().unwrap_or(10.0) * MM) as i32).max(200)).collect();
            set_widths(t, &w);
        }
        if let Some(a) = v.get("row_heights").and_then(|a| a.as_array()).filter(|a| a.len() == t.rows as usize) {
            let w: Vec<i32> = a.iter().map(|x| ((x.as_f64().unwrap_or(5.0) * MM) as i32).max(100)).collect();
            set_heights(t, &w);
        }
        if let Some(w) = v.mm("width") {
            let old: i64 = t.col_widths().iter().map(|w| *w as i64).sum();
            let n: Vec<i32> = t.col_widths().iter().map(|c| (*c as i64 * w as i64 / old.max(1)) as i32).collect();
            set_widths(t, &n);
        }
        ok()
    }
    /// Looks of the selected cells. `border.where`: each, outside, inside, all.
    pub fn set_cells(&mut self, v: &Value) -> Res {
        let (o, list, a) = self.cells_here()?;
        let how = v.s("where").to_string();
        for n in &list {
            let c = self.table(&o)?.cells[*n].clone();
            let mut border = None;
            if v.get("border").is_some() || v.get("fill").is_some() {
                let mut b = self.doc.info.border(c.border).cloned().unwrap_or_default();
                let mut x = v.get("border").cloned().unwrap_or(json!({}));
                if let Some(f) = v.get("fill") { x["fill"] = f.clone() }
                if how == "outside" || how == "inside" {
                    let edge = [c.col == a[2], c.col + c.cs - 1 == a[3], c.row == a[0], c.row + c.rs - 1 == a[1]];
                    let all = x.as_object_mut().and_then(|m| m.remove("all"));
                    for (i, k) in ["left", "right", "top", "bottom"].iter().enumerate() {
                        if let Some(all) = &all { x[*k] = all.clone() }
                        if edge[i] != (how == "outside") { x.as_object_mut().map(|m| m.remove(*k)); }
                    }
                }
                border_apply(&mut self.doc, &mut b, &x);
                border = Some(self.doc.border_id(b));
            }
            let t = self.table_mut(&o)?;
            let c = &mut t.cells[*n];
            if let Some(b) = border { c.border = b }
            if let Some(n) = v.get("valign").and_then(|s| index(&["top", "center", "bottom"], s)) { c.set_valign(n) }
            if let Some(b) = v.b("vertical") { c.set_vertical(b as u32) }
            if let Some(b) = v.b("one_line") { c.set_wrap(b as u32) }
            if let Some(b) = v.b("protect") { c.set_protect(b as u32) }
            if let Some(b) = v.b("title") { c.set_title(b as u32) }
            if let Some(b) = v.b("editable") { c.set_editable(b as u32) }
            if v.get("name").is_some() { c.name = v.s("name").into() }
            if let Some(b) = v.b("own_pad") { c.set_own_pad(b as u32) }
            if let Some(a) = v.get("pad").and_then(|a| a.as_array()) {
                c.set_own_pad(1);
                for i in 0..4 { c.pad[i] = (a.get(i).and_then(|x| x.as_f64()).unwrap_or(1.8) * MM) as i16 }
            }
        }
        // Lines two cells share are drawn alike on both sides.
        if v.get("border").is_some() { self.share_lines(&o, &list)? }
        let t = self.table_mut(&o)?;
        if let Some(w) = v.mm("width") {
            let mut x = t.col_widths();
            let n = (a[3] - a[2] + 1) as i32;
            for c in a[2]..=a[3] { x[c as usize] = if list.len() == 1 { w / n } else { w }.max(200) }
            set_widths(t, &x);
        }
        if let Some(w) = v.mm("height") {
            let mut x = t.row_heights();
            let n = (a[1] - a[0] + 1) as i32;
            for c in a[0]..=a[1] { x[c as usize] = if list.len() == 1 { w / n } else { w }.max(100) }
            set_heights(t, &x);
        }
        ok()
    }
    fn share_lines(&mut self, o: &Obj, list: &[usize]) -> Result<(), String> {
        let t = self.table(o)?.clone();
        let mut set: Vec<(usize, usize, Line)> = vec![];
        for n in list {
            let c = &t.cells[*n];
            let Some(b) = self.doc.info.border(c.border).cloned() else { continue };
            for (i, d) in t.cells.iter().enumerate() {
                if list.contains(&i) { continue }
                let rows = d.row < c.row + c.rs && c.row < d.row + d.rs;
                let cols = d.col < c.col + c.cs && c.col < d.col + d.cs;
                if rows && d.col + d.cs == c.col { set.push((i, 1, b.sides[0])) }
                if rows && c.col + c.cs == d.col { set.push((i, 0, b.sides[1])) }
                if cols && d.row + d.rs == c.row { set.push((i, 3, b.sides[2])) }
                if cols && c.row + c.rs == d.row { set.push((i, 2, b.sides[3])) }
            }
        }
        for (i, side, line) in set {
            let mut b = self.doc.info.border(self.table(o)?.cells[i].border).cloned().unwrap_or_default();
            if b.sides[side] == line { continue }
            b.sides[side] = line;
            let id = self.doc.border_id(b);
            self.table_mut(o)?.cells[i].border = id;
        }
        Ok(())
    }
    /// A ready-made look: colours for the title row, the bands and the lines.
    fn table_style(&mut self, o: &Obj, v: &Value) -> Res {
        let t = self.table(o)?.clone();
        let head = v.color("head");
        let head_text = v.color("head_text");
        let band = v.color("band");
        let line = Line { kind: v.get("line_kind").and_then(|k| index(&LINES, k)).unwrap_or(1) as u8, width: 1, color: v.color("line").unwrap_or(rgb(0xA0, 0xA8, 0xB4)) };
        let open = v.b("open_sides") == Some(true);
        let total = v.b("total") == Some(true);
        for (n, c) in t.cells.iter().enumerate() {
            let mut b = BorderFill { sides: [line; 4], ..Default::default() };
            if open {
                if c.col == 0 { b.sides[0] = Line::default() }
                if c.col + c.cs == t.cols { b.sides[1] = Line::default() }
                if c.row == 0 { b.sides[2] = Line { width: 6, ..line } }
                if c.row + c.rs == t.rows { b.sides[3] = Line { width: 6, ..line } }
            }
            let is_head = c.row == 0 || total && c.row + c.rs == t.rows && t.rows > 2;
            if let Some(f) = if c.row == 0 { head } else if c.row % 2 == 0 { band } else { None }.filter(|f| *f != NO_COLOR) { b.fill = Fill::color(f) }
            let id = self.doc.border_id(b);
            self.table_mut(o)?.cells[n].border = id;
            let r = self.whole(o.sec, self.cell_pos(o, n).steps).unwrap();
            self.map_chars(&[r], &mut |_, x| {
                x.set_bold(is_head as u32);
                x.color = if c.row == 0 { head_text.filter(|c| *c != NO_COLOR).unwrap_or(0) } else { 0 };
            });
        }
        self.touch();
        ok()
    }
    /// Lines of text become a table; tabs, commas or another mark part the columns.
    pub fn text_to_table(&mut self, v: &Value) -> Res {
        let r = self.para_ranges().into_iter().next().ok_or("select text first")?;
        let list = self.doc.list(r.sec, &r.steps).ok_or("select text first")?;
        let last = if r.b.1 == 0 && r.b.0 > r.a.0 { r.b.0 - 1 } else { r.b.0 };
        let lines: Vec<String> = list[r.a.0..=last].iter().map(|p| p.plain()).collect();
        let sep = if v.s("separator").is_empty() { if lines.iter().any(|l| l.contains('\t')) { "\t" } else { "," } } else { v.s("separator") }.to_string();
        let data: Vec<Vec<String>> = lines.iter().map(|l| l.split(&sep).map(|s| s.trim().to_string()).collect()).collect();
        let cols = data.iter().map(|d| d.len()).max().unwrap_or(1).min(63);
        let end = list[last].len();
        self.cut_range(&Range { a: (r.a.0, 0), b: (last, end), ..r.clone() })?;
        self.caret_to(Pos::new(r.sec, &r.steps, r.a.0, 0));
        self.new_table(data.len() as u16, cols as u16, &json!({ "data": data, "header": v.b("header").unwrap_or(false) }))?;
        ok()
    }
}
/// What comes at place `i` of a row that begins with the known words.
fn series(known: &[String], i: usize) -> Option<String> {
    let last = known.last()?;
    let lists: [&[&str]; 7] = [
        &["월", "화", "수", "목", "금", "토", "일"], &["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"],
        &["갑", "을", "병", "정", "무", "기", "경", "신", "임", "계"], &["자", "축", "인", "묘", "진", "사", "오", "미", "신", "유", "술", "해"],
        &["가", "나", "다", "라", "마", "바", "사", "아", "자", "차", "카", "타", "파", "하"],
        &["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], &["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    ];
    let more = i + 1 - known.len();
    for l in lists {
        if let Some(k) = l.iter().position(|x| x == last) {
            if known.iter().all(|w| l.contains(&w.as_str())) { return Some(l[(k + more) % l.len()].into()) }
        }
    }
    // A number somewhere in the words goes on by the same step.
    let split = |s: &str| -> Option<(String, f64, String)> {
        let a = s.find(|c: char| c.is_ascii_digit())?;
        let b = s[a..].find(|c: char| !c.is_ascii_digit() && c != '.').map_or(s.len(), |n| a + n);
        Some((s[..a].into(), s[a..b].parse().ok()?, s[b..].into()))
    };
    let (p, n, q) = split(last)?;
    let step = known.len().checked_sub(2).and_then(|k| split(&known[k])).map_or(1.0, |x| n - x.1);
    Some(format!("{p}{}{q}", show_number(n + step * more as f64, false, None)))
}
