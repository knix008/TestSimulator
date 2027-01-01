//! The sums behind a pivot table: which records count, which items each place of an axis has and in what order,
//! and the value of every cell.

use super::calc::{self, Compiled};
use super::data::Data;
use super::{func_caption, item_text, Acc};
use crate::model::{Doc, Pivot, PivotCalc, PivotField, PivotTest, Styles};
use crate::value::{ErrKind, Value};
use std::cell::{Cell, RefCell};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// No item chosen for an axis field.
pub const ANY: u32 = u32::MAX;

pub struct Item {
    pub text: String,
    pub value: Value,
    /// A calculated item: its place in `Pivot::calc`.
    pub calc: Option<usize>,
}

/// A field on the row or column axis.
pub struct AxisField {
    pub name: String,
    pub col: usize,
    pub items: Vec<Item>,
    ids: Vec<u32>,
    pub set: PivotField,
    formulas: HashMap<u32, Compiled>,
}

enum What {
    Col(usize),
    Calc(usize),
}

pub struct Val {
    what: What,
    /// The column summed (none for a calculated field).
    pub col: Option<usize>,
    pub func: String,
    pub caption: String,
}

pub struct Engine<'a> {
    doc: &'a Doc,
    pub p: &'a Pivot,
    pub data: Data,
    /// Row fields, then column fields.
    pub axis: Vec<AxisField>,
    pub nrow: usize,
    pub vals: Vec<Val>,
    calcs: Vec<(PivotCalc, Compiled)>,
    used: Vec<usize>,
    /// The records that count.
    pub recs: Vec<usize>,
    dropped: HashSet<Vec<u32>>,
    sums: RefCell<HashMap<u64, Rc<HashMap<Vec<u32>, Vec<Acc>>>>>,
    kids: RefCell<HashMap<u64, Rc<HashMap<Vec<u32>, Vec<u32>>>>>,
    sorted: RefCell<HashMap<(Vec<u32>, usize), Rc<Vec<u32>>>>,
    depth: Cell<u32>,
    styles: Styles,
}

fn num(t: &str) -> Option<f64> {
    let t = t.trim();
    t.parse::<f64>().ok().or_else(|| crate::numfmt::parse_number_text(t, 2000).map(|x| x.0))
}

/// Whether an item passes a label or value condition.
pub fn passes(t: &PivotTest, v: &Value) -> bool {
    let text = item_text(v).to_lowercase();
    let (a, b) = (t.a.to_lowercase(), t.b.to_lowercase());
    let order = |x: &str| -> Ordering {
        match (v, num(x)) {
            (Value::Num(n), Some(m)) => n.partial_cmp(&m).unwrap_or(Ordering::Equal),
            (Value::Num(_), None) => Ordering::Less,
            _ => match (num(&text), num(x)) {
                (Some(n), Some(m)) => n.partial_cmp(&m).unwrap_or(Ordering::Equal),
                _ => text.as_str().cmp(x),
            },
        }
    };
    // `*` and `?` stand for any text in labels.
    let like = |p: &str| if p.contains(['*', '?']) { wild(&text, p) } else { order(p) == Ordering::Equal };
    match t.op.as_str() {
        "equals" => like(&a),
        "notEquals" => !like(&a),
        "greater" => order(&a) == Ordering::Greater,
        "greaterEqual" => order(&a) != Ordering::Less,
        "less" => order(&a) == Ordering::Less,
        "lessEqual" => order(&a) != Ordering::Greater,
        "between" => order(&a) != Ordering::Less && order(&b) != Ordering::Greater,
        "notBetween" => order(&a) == Ordering::Less || order(&b) == Ordering::Greater,
        "beginsWith" => text.starts_with(&a),
        "notBeginsWith" => !text.starts_with(&a),
        "endsWith" => text.ends_with(&a),
        "notEndsWith" => !text.ends_with(&a),
        "contains" => text.contains(&a),
        "notContains" => !text.contains(&a),
        _ => true,
    }
}

/// Whether an item passes a label condition. Months, quarters and days have a name in every language of the
/// program: they compare by their place in the year, and their text is looked for in all of the names.
fn label_passes(t: &PivotTest, by: &str, it: &Item) -> bool {
    use super::data::{place, shown};
    if by.is_empty() || it.calc.is_some() {
        return passes(t, &it.value);
    }
    let two = t.op.ends_with("etween");
    if let (Some(n), Some(a), b) = (place(by, &it.text), place(by, &t.a), place(by, &t.b)) {
        if !t.op.contains("ith") && !t.op.contains("ontains") && (b.is_some() || !two) {
            return passes(&PivotTest { a: a.to_string(), b: b.unwrap_or(0).to_string(), ..t.clone() }, &Value::Num(n as f64));
        }
    }
    let there = Value::Str(shown(by, &it.text, true));
    if t.op.starts_with("not") { passes(t, &it.value) && passes(t, &there) } else { passes(t, &it.value) || passes(t, &there) }
}

fn wild(t: &str, p: &str) -> bool {
    let (t, p): (Vec<char>, Vec<char>) = (t.chars().collect(), p.chars().collect());
    let (mut i, mut j, mut star, mut mark) = (0, 0, None, 0);
    while i < t.len() {
        if j < p.len() && (p[j] == '?' || p[j] == t[i]) && p[j] != '*' {
            i += 1;
            j += 1;
        } else if j < p.len() && p[j] == '*' {
            star = Some(j);
            mark = i;
            j += 1;
        } else if let Some(s) = star {
            j = s + 1;
            mark += 1;
            i = mark;
        } else {
            return false;
        }
    }
    p[j..].iter().all(|c| *c == '*')
}

fn field_of(p: &Pivot, name: &str) -> PivotField {
    p.fields.iter().find(|f| f.field.eq_ignore_ascii_case(name)).cloned().unwrap_or_default()
}

impl<'a> Engine<'a> {
    pub fn doc(&self) -> &'a Doc {
        self.doc
    }

    pub fn new(doc: &'a Doc, home: usize, p: &'a Pivot, ko: bool) -> Result<Engine<'a>, String> {
        let data = Data::new(doc, home, p)?;
        if p.rows.len() + p.cols.len() > 60 {
            return Err("invalid: a pivot table has at most 60 row and column fields".into());
        }
        let mut axis = Vec::new();
        for name in p.rows.iter().chain(&p.cols) {
            let col = data.find(name)?;
            let mut items: Vec<Item> = data.items(col).into_iter().map(|v| Item { text: item_text(&v), value: v, calc: None }).collect();
            let at: HashMap<String, u32> = items.iter().enumerate().map(|(i, x)| (x.text.clone(), i as u32)).collect();
            let ids: Vec<u32> = (0..data.src.records.len()).map(|r| at[&item_text(data.at(r, col))]).collect();
            for (i, c) in p.calc.iter().enumerate().filter(|(_, c)| c.field.eq_ignore_ascii_case(name)) {
                items.push(Item { text: c.name.clone(), value: Value::Str(c.name.clone()), calc: Some(i) });
            }
            let names: Vec<String> = items.iter().map(|x| x.text.clone()).collect();
            let mut formulas = HashMap::new();
            for (i, it) in items.iter().enumerate() {
                if let Some(c) = it.calc {
                    // An item that is gone from the source makes the calculated item an error, not the whole table.
                    if let Ok(f) = calc::compile(&p.calc[c].formula, &names, Some(name)) {
                        formulas.insert(i as u32, f);
                    }
                }
            }
            axis.push(AxisField { name: data.name(col).to_string(), col, items, ids, set: field_of(p, name), formulas });
        }
        // Calculated fields sum the source columns (and each other).
        let mut names: Vec<String> = data.src.fields.clone();
        let own: Vec<PivotCalc> = p.calc.iter().filter(|c| c.field.is_empty()).cloned().collect();
        names.extend(own.iter().map(|c| c.name.clone()));
        let calcs: Vec<(PivotCalc, Compiled)> = own.into_iter().map(|c| calc::compile(&c.formula, &names, None).map(|f| (c, f))).collect::<Result<_, _>>()?;
        let mut used: Vec<usize> = Vec::new();
        let mut vals = Vec::new();
        for v in &p.values {
            let calc_at = calcs.iter().position(|(c, _)| c.name.eq_ignore_ascii_case(&v.field));
            let (what, col, name) = match (data.raw(&v.field), calc_at) {
                (Some(c), _) => (What::Col(c), Some(c), data.src.fields[c].clone()),
                (None, Some(k)) => (What::Calc(k), None, calcs[k].0.name.clone()),
                _ => {
                    let c = data.find(&v.field)?;
                    (What::Col(c), Some(c), data.name(c).to_string())
                }
            };
            used.extend(col);
            let caption = if v.name.trim().is_empty() { func_caption(&v.func, &name, ko) } else { v.name.clone() };
            vals.push(Val { what, col, func: v.func.clone(), caption });
        }
        used.extend(calcs.iter().flat_map(|(_, f)| f.used.iter().copied()).filter(|i| *i < data.width()));
        used.sort_unstable();
        used.dedup();
        let mut e = Engine {
            doc,
            p,
            recs: (0..data.src.records.len()).collect(),
            data,
            axis,
            nrow: p.rows.len(),
            vals,
            calcs,
            used,
            dropped: HashSet::new(),
            sums: RefCell::default(),
            kids: RefCell::default(),
            sorted: RefCell::default(),
            depth: Cell::new(0),
            styles: Styles::default(),
        };
        e.filter()?;
        Ok(e)
    }

    /// Takes away the records that the filters hide.
    fn filter(&mut self) -> Result<(), String> {
        for f in &self.p.filters {
            let col = self.data.find(&f.field)?;
            if let Some(items) = &f.items {
                let list: HashSet<&str> = items.iter().map(String::as_str).collect();
                let data = &self.data;
                self.recs.retain(|r| list.contains(item_text(data.at(*r, col)).as_str()));
                for a in 0..self.axis.len() {
                    if self.axis[a].col == col {
                        self.drop_items(a, |it| it.calc.is_none() || list.contains(it.text.as_str()));
                    }
                }
            }
            if let Some(part) = f.period.as_deref().filter(|p| p.starts_with(['M', 'Q'])) {
                let (root, data) = (self.data.root(col), &self.data);
                let n: i64 = part[1..].parse().unwrap_or(0);
                self.recs.retain(|r| {
                    let Value::Num(d) = data.src.records[*r][root] else { return false };
                    let m = crate::dates::ymd(d).1;
                    n == if part.starts_with('M') { m } else { (m + 2) / 3 }
                });
            } else if let Some([from, to]) = f.days {
                let root = self.data.root(col);
                let data = &self.data;
                self.recs.retain(|r| matches!(data.src.records[*r][root], Value::Num(n) if n.floor() >= from && n.floor() <= to));
            }
        }
        for a in 0..self.axis.len() {
            if let Some(t) = self.axis[a].set.label.clone() {
                let col = self.axis[a].col;
                let by = self.data.group(col).map(|g| g.by.clone()).unwrap_or_default();
                let ok = |it: &Item| label_passes(&t, &by, it);
                self.drop_items(a, ok);
                let ax = &self.axis[a];
                let keep: Vec<bool> = ax.items.iter().map(ok).collect();
                let ids = &ax.ids;
                self.recs.retain(|r| keep[ids[*r] as usize]);
            }
        }
        for a in 0..self.axis.len() {
            let (value, top) = (self.axis[a].set.value.clone(), self.axis[a].set.top.clone());
            for step in 0..2 {
                if if step == 0 { value.is_none() } else { top.is_none() } {
                    continue;
                }
                let first = if a < self.nrow { 0 } else { self.nrow };
                let mut parents: Vec<Vec<u32>> = vec![vec![ANY; self.axis.len()]];
                for outer in first..a {
                    parents = parents.iter().flat_map(|q| self.ordered(q, outer).iter().map(|i| with(q, outer, *i)).collect::<Vec<_>>()).collect();
                }
                let mut gone: HashSet<Vec<u32>> = HashSet::new();
                for q in &parents {
                    let list = self.ordered(q, a);
                    let by = if step == 0 { value.as_ref().map_or(0, |t| t.by) } else { top.as_ref().map_or(0, |t| t.by) };
                    if by >= self.vals.len() {
                        continue;
                    }
                    let nums: Vec<(u32, f64)> = list.iter().map(|i| (*i, self.number(&with(q, a, *i), by))).collect();
                    let keep: HashSet<u32> = match (step, &value, &top) {
                        (0, Some(t), _) => nums.iter().filter(|(_, n)| passes(t, &Value::Num(*n))).map(|x| x.0).collect(),
                        (_, _, Some(t)) => {
                            let mut s = nums.clone();
                            s.sort_by(|x, y| if t.bottom { x.1.total_cmp(&y.1) } else { y.1.total_cmp(&x.1) });
                            if t.kind == "percent" || t.kind == "sum" {
                                let all: f64 = s.iter().map(|x| x.1).sum();
                                let want = if t.kind == "percent" { all * t.n / 100.0 } else { t.n };
                                let mut so_far = 0.0;
                                s.iter()
                                    .take_while(|x| {
                                        let go = so_far < want - 1e-9;
                                        so_far += x.1;
                                        go
                                    })
                                    .map(|x| x.0)
                                    .collect()
                            } else {
                                // Items that tie with the last one stay.
                                let last = s.get((t.n.max(1.0) as usize).min(s.len()).saturating_sub(1)).map(|x| x.1);
                                s.iter().filter(|x| last.is_some_and(|l| if t.bottom { x.1 <= l } else { x.1 >= l })).map(|x| x.0).collect()
                            }
                        }
                        _ => continue,
                    };
                    gone.extend(list.iter().filter(|i| !keep.contains(i)).map(|i| with(q, a, *i)));
                }
                if gone.is_empty() {
                    continue;
                }
                let axis = &self.axis;
                self.recs.retain(|r| {
                    let mut key = vec![ANY; axis.len()];
                    for f in first..=a {
                        key[f] = axis[f].ids[*r];
                    }
                    !gone.contains(&key)
                });
                self.dropped.extend(gone);
                self.sums.borrow_mut().clear();
                self.kids.borrow_mut().clear();
                self.sorted.borrow_mut().clear();
            }
        }
        Ok(())
    }

    /// Calculated items that a filter hides everywhere.
    fn drop_items(&mut self, a: usize, keep: impl Fn(&Item) -> bool) {
        let gone: Vec<u32> = self.axis[a].items.iter().enumerate().filter(|(_, it)| it.calc.is_some() && !keep(it)).map(|(i, _)| i as u32).collect();
        for i in gone {
            self.dropped.insert(with(&vec![ANY; self.axis.len()], a, i));
        }
    }

    fn table(&self, mask: u64) -> Rc<HashMap<Vec<u32>, Vec<Acc>>> {
        if let Some(t) = self.sums.borrow().get(&mask) {
            return t.clone();
        }
        let on: Vec<usize> = (0..self.axis.len()).filter(|f| mask >> f & 1 == 1).collect();
        let mut t: HashMap<Vec<u32>, Vec<Acc>> = HashMap::new();
        let mut key = vec![0u32; on.len()];
        for &r in &self.recs {
            for (k, f) in on.iter().enumerate() {
                key[k] = self.axis[*f].ids[r];
            }
            if !t.contains_key(&key) {
                t.insert(key.clone(), vec![Acc::default(); self.used.len()]);
            }
            let acc = t.get_mut(&key).expect("inserted above");
            for (j, c) in self.used.iter().enumerate() {
                acc[j].add(self.data.at(r, *c));
            }
        }
        let t = Rc::new(t);
        self.sums.borrow_mut().insert(mask, t.clone());
        t
    }

    fn acc(&self, a: &[u32], col: usize) -> Option<Acc> {
        let mask = (0..a.len()).filter(|f| a[*f] != ANY).fold(0u64, |m, f| m | 1 << f);
        let key: Vec<u32> = a.iter().copied().filter(|i| *i != ANY).collect();
        let j = self.used.binary_search(&col).ok()?;
        self.table(mask).get(&key).map(|v| v[j])
    }

    /// The items of axis field `f` under the outer items of `a`, in their order.
    pub fn ordered(&self, a: &[u32], f: usize) -> Rc<Vec<u32>> {
        let first = if f < self.nrow { 0 } else { self.nrow };
        let mut path = vec![ANY; self.axis.len()];
        path[first..f].copy_from_slice(&a[first..f]);
        if let Some(v) = self.sorted.borrow().get(&(path.clone(), f)) {
            return v.clone();
        }
        let real: Vec<usize> = (first..f).filter(|x| path[*x] != ANY && self.axis[*x].items[path[*x] as usize].calc.is_none()).collect();
        let mask = real.iter().fold(1u64 << f, |m, x| m | 1 << x);
        let table = {
            let have = self.kids.borrow().get(&mask).cloned();
            have.unwrap_or_else(|| {
                let mut t: HashMap<Vec<u32>, Vec<u32>> = HashMap::new();
                let mut seen: HashSet<Vec<u32>> = HashSet::new();
                for &r in &self.recs {
                    let key: Vec<u32> = real.iter().map(|x| self.axis[*x].ids[r]).collect();
                    let id = self.axis[f].ids[r];
                    let mut whole = key.clone();
                    whole.push(id);
                    if seen.insert(whole) {
                        t.entry(key).or_default().push(id);
                    }
                }
                let t = Rc::new(t);
                self.kids.borrow_mut().insert(mask, t.clone());
                t
            })
        };
        let key: Vec<u32> = real.iter().map(|x| path[*x]).collect();
        let mut list = table.get(&key).cloned().unwrap_or_default();
        let ax = &self.axis[f];
        if !list.is_empty() {
            list.extend((0..ax.items.len() as u32).filter(|i| ax.items[*i as usize].calc.is_some()));
        }
        let everywhere = vec![ANY; self.axis.len()];
        list.retain(|i| !self.dropped.contains(&with(&path, f, *i)) && !self.dropped.contains(&with(&everywhere, f, *i)));
        self.order(&path, f, &mut list);
        let list = Rc::new(list);
        self.sorted.borrow_mut().insert((path, f), list.clone());
        list
    }

    fn order(&self, path: &[u32], f: usize, list: &mut [u32]) {
        let ax = &self.axis[f];
        let blank = |i: u32| ax.items[i as usize].value.is_empty();
        let down = ax.set.sort == "desc";
        if let Some(by) = ax.set.sort_by.filter(|b| *b < self.vals.len() && ax.set.sort != "manual") {
            // One column (or row) of the table says the order, or its total.
            let mut path = path.to_vec();
            for at in &ax.set.sort_at {
                let other = if f < self.nrow { self.nrow..self.axis.len() } else { 0..self.nrow };
                let Some(g) = other.clone().find(|g| self.axis[*g].name.eq_ignore_ascii_case(&at.field)) else { continue };
                // An item that is gone has no values.
                path[g] = self.axis[g].items.iter().position(|x| x.text == at.item).map_or(ANY, |i| i as u32);
            }
            let keys: HashMap<u32, Option<f64>> = list.iter().map(|i| (*i, self.agg(&with(&path, f, *i), by, None).as_num())).collect();
            list.sort_unstable();
            list.sort_by(|a, b| match (keys[a], keys[b]) {
                (Some(x), Some(y)) => if down { y.total_cmp(&x) } else { x.total_cmp(&y) },
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                _ => Ordering::Equal,
            });
            return;
        }
        // The natural order: items as they are numbered, calculated ones after them.
        list.sort_unstable();
        match ax.set.sort.as_str() {
            "manual" => {
                let at: HashMap<&str, usize> = ax.set.order.iter().enumerate().map(|(i, t)| (t.as_str(), i)).collect();
                list.sort_by_key(|i| at.get(ax.items[*i as usize].text.as_str()).copied().unwrap_or(usize::MAX));
            }
            "asc" | "desc" => {
                let cmp = |a: &u32, b: &u32| self.data.cmp(ax.col, &ax.items[*a as usize].value, &ax.items[*b as usize].value);
                list.sort_by(|a, b| blank(*a).cmp(&blank(*b)).then_with(|| if down { cmp(b, a) } else { cmp(a, b) }));
            }
            _ => {}
        }
    }

    fn number(&self, a: &[u32], j: usize) -> f64 {
        self.agg(a, j, None).as_num().unwrap_or(0.0)
    }

    /// The value of value field `j` for the items of `a`, before it is shown as something else.
    pub fn agg(&self, a: &[u32], j: usize, func: Option<&str>) -> Value {
        let v = &self.vals[j];
        self.raw(a, &v.what, func.unwrap_or(&v.func), 0)
    }

    fn raw(&self, a: &[u32], what: &What, func: &str, skip: u64) -> Value {
        if self.depth.get() > 60 {
            return Value::Err(ErrKind::Ref);
        }
        self.depth.set(self.depth.get() + 1);
        let v = self.raw_in(a, what, func, skip);
        self.depth.set(self.depth.get() - 1);
        v
    }

    fn raw_in(&self, a: &[u32], what: &What, func: &str, skip: u64) -> Value {
        // A calculated item: its formula over the same cell of the other items. The last one made counts first.
        let fixed = (0..a.len()).filter(|f| a[*f] != ANY).filter_map(|f| self.axis[f].items[a[f] as usize].calc.map(|c| (c, f))).max();
        if let Some((_, f)) = fixed {
            let Some(c) = self.axis[f].formulas.get(&a[f]) else { return Value::Err(ErrKind::Name) };
            let vals: Vec<Value> = c.used.iter().map(|i| self.raw(&with(a, f, *i as u32), what, func, skip)).collect();
            if vals.iter().all(Value::is_empty) && !vals.is_empty() {
                return Value::Empty;
            }
            return calc::run(self.doc, &self.styles, c, &vals.into_iter().map(zero).collect::<Vec<_>>());
        }
        let col = match what {
            What::Calc(k) => {
                let c = &self.calcs[*k].1;
                let w = self.data.width();
                let vals: Vec<Value> = c.used.iter().map(|i| self.raw(a, &if *i < w { What::Col(*i) } else { What::Calc(*i - w) }, "sum", skip)).collect();
                if !vals.is_empty() && vals.iter().all(Value::is_empty) {
                    return Value::Empty;
                }
                return calc::run(self.doc, &self.styles, c, &vals.into_iter().map(zero).collect::<Vec<_>>());
            }
            What::Col(c) => *c,
        };
        // Totals count the calculated items too.
        if matches!(func, "sum" | "count" | "countNums") {
            let open = (0..a.len()).find(|f| a[*f] == ANY && skip >> f & 1 == 0 && !self.axis[*f].formulas.is_empty());
            if let Some(f) = open {
                let plain = self.raw(a, what, func, skip | 1 << f);
                let everywhere = vec![ANY; a.len()];
                let mut sum = plain.as_num();
                for i in self.axis[f].formulas.keys() {
                    if self.dropped.contains(&with(&everywhere, f, *i)) {
                        continue;
                    }
                    match self.raw(&with(a, f, *i), what, func, skip) {
                        Value::Num(n) => sum = Some(sum.unwrap_or(0.0) + n),
                        Value::Err(e) => return Value::Err(e),
                        _ => {}
                    }
                }
                return sum.map_or(plain, Value::Num);
            }
        }
        self.acc(a, col).map_or(Value::Empty, |x| x.result(func))
    }

    /// The value of a cell as the table shows it.
    pub fn shown(&self, a: &[u32], j: usize, func: Option<&str>) -> Value {
        let spec = &self.p.values[j];
        if spec.show_as.is_empty() {
            return self.agg(a, j, func);
        }
        let v = |a: &[u32]| self.agg(a, j, func);
        let only = |rows: bool, cols: bool| -> Vec<u32> { (0..a.len()).map(|f| if if f < self.nrow { rows } else { cols } { a[f] } else { ANY }).collect() };
        let parent = |rows: bool| -> Vec<u32> {
            let mut b = a.to_vec();
            let r = if rows { 0..self.nrow } else { self.nrow..a.len() };
            if let Some(f) = r.rev().find(|f| b[*f] != ANY) {
                b[f] = ANY;
            }
            b
        };
        let share = |x: Value, of: Value| match (&x, &of) {
            (Value::Err(_), _) | (Value::Empty, _) => x,
            (_, Value::Err(_)) => of,
            (Value::Num(n), Value::Num(m)) if *m != 0.0 => Value::Num(n / m),
            _ => Value::Err(ErrKind::Div0),
        };
        match spec.show_as.as_str() {
            "grand" => return share(v(a), v(&only(false, false))),
            "row" => return share(v(a), v(&only(true, false))),
            "col" => return share(v(a), v(&only(false, true))),
            "parentRow" => return share(v(a), v(&parent(true))),
            "parentCol" => return share(v(a), v(&parent(false))),
            "index" => {
                let (x, g, r, c) = (v(a), v(&only(false, false)), v(&only(true, false)), v(&only(false, true)));
                return match (x.as_num(), g.as_num(), r.as_num(), c.as_num()) {
                    (Some(x), Some(g), Some(r), Some(c)) if r * c != 0.0 => Value::Num(x * g / (r * c)),
                    _ if x.is_empty() => x,
                    _ => Value::Err(ErrKind::Div0),
                };
            }
            _ => {}
        }
        // Along a base field.
        let Some(f) = self.axis.iter().position(|x| x.name.eq_ignore_ascii_case(&spec.base_field)) else { return Value::Err(ErrKind::NA) };
        if a[f] == ANY {
            return Value::Empty;
        }
        let peers = self.ordered(a, f);
        let here = peers.iter().position(|i| *i == a[f]);
        let at = |i: u32| v(&with(a, f, i));
        match spec.show_as.as_str() {
            "parent" => {
                let end = if f < self.nrow { self.nrow } else { a.len() };
                let mut b = a.to_vec();
                b[f + 1..end].fill(ANY);
                share(v(a), v(&b))
            }
            "running" | "pctRunning" => {
                let mut sum = 0.0;
                for i in peers.iter().take(here.map_or(0, |h| h + 1)) {
                    match at(*i) {
                        Value::Num(n) => sum += n,
                        Value::Err(e) => return Value::Err(e),
                        _ => {}
                    }
                }
                if spec.show_as == "running" {
                    Value::Num(sum)
                } else {
                    share(Value::Num(sum), v(&with(a, f, ANY)))
                }
            }
            "rankAsc" | "rankDesc" => {
                let Some(x) = v(a).as_num() else { return Value::Empty };
                let mut all: Vec<f64> = peers.iter().filter_map(|i| at(*i).as_num()).collect();
                all.sort_by(f64::total_cmp);
                all.dedup();
                let n = if spec.show_as == "rankAsc" { all.iter().filter(|y| **y < x).count() } else { all.iter().filter(|y| **y > x).count() };
                Value::Num(n as f64 + 1.0)
            }
            kind => {
                let base = match spec.base_item.as_str() {
                    "@previous" | "" => here.and_then(|h| h.checked_sub(1)).map(|h| peers[h]),
                    "@next" => here.and_then(|h| peers.get(h + 1)).copied(),
                    t => match self.axis[f].items.iter().position(|x| x.text == t) {
                        Some(i) => Some(i as u32),
                        None => return Value::Err(ErrKind::NA),
                    },
                };
                let x = v(a);
                let near = matches!(spec.base_item.as_str(), "@previous" | "@next" | "");
                match (kind, base) {
                    ("pctOf", None) if near => if x.is_empty() { x } else { Value::Num(1.0) },
                    ("pctOf", Some(b)) => share(x, at(b)),
                    (_, None) => Value::Empty,
                    (_, Some(b)) if b == a[f] => Value::Empty,
                    (_, Some(b)) => {
                        let y = at(b);
                        match (x.as_num().or(x.is_empty().then_some(0.0)), y.as_num().or(y.is_empty().then_some(0.0))) {
                            (Some(x), Some(y)) if kind == "diff" => Value::Num(x - y),
                            (Some(x), Some(y)) if y != 0.0 => Value::Num((x - y) / y),
                            (Some(_), Some(_)) => Value::Err(ErrKind::Div0),
                            (None, _) => x,
                            _ => y,
                        }
                    }
                }
            }
        }
    }

    /// The records behind a cell (a calculated item has none of its own).
    pub fn records(&self, a: &[u32]) -> Vec<usize> {
        self.recs.iter().copied().filter(|r| (0..a.len()).all(|f| a[f] == ANY || self.axis[f].items[a[f] as usize].calc.is_some() || self.axis[f].ids[*r] == a[f])).collect()
    }

    /// The calculated fields' names and formulas.
    pub fn calculated(&self) -> impl Iterator<Item = &PivotCalc> {
        self.calcs.iter().map(|c| &c.0)
    }
}

fn zero(v: Value) -> Value {
    if v.is_empty() {
        Value::Num(0.0)
    } else {
        v
    }
}

pub fn with(a: &[u32], f: usize, i: u32) -> Vec<u32> {
    let mut b = a.to_vec();
    b[f] = i;
    b
}
