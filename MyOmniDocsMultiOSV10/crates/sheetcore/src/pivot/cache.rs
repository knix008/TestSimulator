//! The pivot cache as the spreadsheet files keep it: the fields of the source, those made by grouping and those
//! made by formulas, each with its list of items. Pivot tables on the same source share one.

use super::data::{all_items, Data, Limits};
use super::{calc, item_text};
use crate::model::{Doc, Pivot, PivotCalc, PivotGroup};
use crate::value::Value;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Origin {
    /// A column of the source.
    Source(usize),
    /// A group of its own name (its place in `Pivot::groups`).
    Group(usize),
    /// A calculated field (its place in `Pivot::calc`).
    Calc(usize),
}

pub struct CacheItem {
    pub text: String,
    pub value: Value,
    /// The formula of a calculated item.
    pub formula: Option<String>,
}

pub struct CacheField {
    pub name: String,
    pub origin: Origin,
    /// The number or date groups that stand on the field, or its chosen items (the group's place).
    pub group: Option<usize>,
    pub limits: Limits,
    /// The different values of a source column, when some pivot table lists them.
    pub shared: Vec<Value>,
    /// The items a pivot table shows: the shared values, or the groups.
    pub items: Vec<CacheItem>,
    /// The field that is grouped, and a field that groups this one (places in `Cache::fields`).
    pub base: Option<usize>,
    pub parent: Option<usize>,
    /// For chosen items: the group of every item of the base.
    pub discrete: Vec<usize>,
    pub formula: Option<String>,
    pub date: bool,
}

impl CacheField {
    pub fn at(&self, text: &str) -> Option<usize> {
        self.items.iter().position(|i| i.text == text).or_else(|| self.items.iter().position(|i| i.text.eq_ignore_ascii_case(text)))
    }
}

pub struct Cache {
    pub data: Data,
    pub fields: Vec<CacheField>,
    pub groups: Vec<PivotGroup>,
    pub calc: Vec<PivotCalc>,
}

/// Pivot tables with the same key share a cache.
pub fn key(doc: &Doc, home: usize, p: &Pivot) -> Option<String> {
    let (s, r) = super::resolve(doc, home, &p.source)?;
    Some(format!("{s}!{}|{}|{}", r.a1(), serde_json::to_string(&p.groups).ok()?, serde_json::to_string(&p.calc).ok()?))
}

/// The cache of `p`; `listed` are the fields whose items some pivot table or slicer shows.
pub fn build(doc: &Doc, styles: &crate::model::Styles, home: usize, p: &Pivot, listed: &[String]) -> Result<Cache, String> {
    let data = Data::new(doc, home, p)?;
    let w = data.width();
    let on = |n: &str| listed.iter().any(|l| l.eq_ignore_ascii_case(n));
    let of_value = |v: Value| CacheItem { text: item_text(&v), value: v, formula: None };
    let texts = |by: &str, l: &Limits, col: usize| -> Vec<CacheItem> {
        let mut v: Vec<CacheItem> = all_items(by, l).into_iter().map(|t| of_value(Value::Str(t))).collect();
        // Blanks and texts among the numbers stay items of their own.
        for x in data.items(col) {
            if !v.iter().any(|i| i.text == item_text(&x)) {
                v.push(of_value(x));
            }
        }
        v
    };
    let mut fields: Vec<CacheField> = Vec::new();
    for c in 0..w {
        let name = data.src.fields[c].clone();
        let shadow = data.groups.iter().position(|g| g.name.eq_ignore_ascii_case(&name));
        let based = data.groups.iter().any(|g| g.root == c);
        let sheet = &doc.sheets[data.src.sheet];
        let format = (data.src.rect.r1 + 1..=data.src.rect.r2).find_map(|r| sheet.get(r, data.src.rect.c1 + c as u32).filter(|x| matches!(x.value, Value::Num(_))).map(|x| crate::numfmt::is_date_format(styles.num_fmt(x.style)))).unwrap_or(false);
        let shared = if on(&name) || based { data.items(c) } else { Vec::new() };
        let mut f = CacheField {
            origin: Origin::Source(c),
            group: None,
            limits: Limits::default(),
            items: shared.iter().cloned().map(of_value).collect(),
            shared,
            base: None,
            parent: None,
            discrete: Vec::new(),
            formula: None,
            date: format || data.groups.iter().any(|g| g.root == c && g.by != "number" && g.by != "items"),
            name,
        };
        if let Some(g) = shadow {
            f.group = Some(g);
            f.limits = data.groups[g].limits;
            f.base = Some(c);
            if data.groups[g].by == "items" {
                f.items = data.items(g + w).into_iter().map(of_value).collect();
            } else {
                f.items = texts(&data.groups[g].by, &f.limits, g + w);
            }
        }
        fields.push(f);
    }
    // Where a column of `data` stands among the fields.
    let place = |fields: &[CacheField], col: usize| -> Option<usize> { fields.iter().position(|f| f.origin == Origin::Source(col) || (col >= w && (f.origin == Origin::Group(col - w) || f.group == Some(col - w)))) };
    for (g, group) in data.groups.iter().enumerate() {
        if data.raw(&group.name).is_some() {
            continue;
        }
        let base = place(&fields, group.base);
        let mut f = CacheField {
            name: group.name.clone(),
            origin: Origin::Group(g),
            group: Some(g),
            limits: group.limits,
            shared: Vec::new(),
            items: if group.by == "items" { data.items(g + w).into_iter().map(of_value).collect() } else { texts(&group.by, &group.limits, g + w) },
            base,
            parent: None,
            discrete: Vec::new(),
            formula: None,
            date: false,
        };
        if let (Some(b), "items") = (base, group.by.as_str()) {
            let of = |t: &str| p.groups[g].groups.iter().find(|x| x.items.iter().any(|i| i == t)).map_or(t.to_string(), |x| x.name.clone());
            f.discrete = fields[b].items.iter().map(|i| f.at(&of(&i.text)).unwrap_or(0)).collect();
        }
        if let Some(b) = base {
            fields[b].parent = Some(fields.len());
        }
        fields.push(f);
    }
    let mut names = data.src.fields.clone();
    names.extend(p.calc.iter().filter(|c| c.field.is_empty()).map(|c| c.name.clone()));
    for (i, c) in p.calc.iter().enumerate() {
        if c.field.is_empty() {
            let formula = calc::compile(&c.formula, &names, None)?.text;
            fields.push(CacheField { name: c.name.clone(), origin: Origin::Calc(i), group: None, limits: Limits::default(), shared: Vec::new(), items: Vec::new(), base: None, parent: None, discrete: Vec::new(), formula: Some(formula), date: false });
        } else if let Some(f) = fields.iter_mut().find(|f| f.name.eq_ignore_ascii_case(&c.field)) {
            f.items.push(CacheItem { text: c.name.clone(), value: Value::Str(c.name.clone()), formula: Some(String::new()) });
        }
    }
    for f in &mut fields {
        let names: Vec<String> = f.items.iter().map(|i| i.text.clone()).collect();
        for i in f.items.iter_mut().filter(|i| i.formula.is_some()) {
            let c = p.calc.iter().find(|c| c.field.eq_ignore_ascii_case(&f.name) && c.name == i.text);
            i.formula = c.and_then(|c| calc::compile(&c.formula, &names, Some(&f.name)).ok()).map(|c| c.text);
        }
    }
    Ok(Cache { data, fields, groups: p.groups.clone(), calc: p.calc.clone() })
}

impl Cache {
    /// The place of a field by its name: groups and calculated fields count too.
    pub fn find(&self, name: &str) -> Option<usize> {
        self.fields.iter().position(|f| f.name == name).or_else(|| self.fields.iter().position(|f| f.name.eq_ignore_ascii_case(name)))
    }
    /// The unit of the groups on a field.
    pub fn by(&self, f: &CacheField) -> &str {
        f.group.map_or("", |g| self.groups[g].by.as_str())
    }
}

/// The fields a pivot table lists the items of.
pub fn listed(p: &Pivot) -> Vec<String> {
    p.rows.iter().chain(&p.cols).chain(p.filters.iter().map(|f| &f.field)).chain(p.calc.iter().map(|c| &c.field).filter(|f| !f.is_empty())).cloned().collect()
}
