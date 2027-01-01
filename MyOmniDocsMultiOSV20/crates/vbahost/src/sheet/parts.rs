//! What belongs to a sheet or a range: validation, conditional formats, notes, links, filters,
//! sorting, page setup, page breaks, the tab and the outline.

use super::range::rect_json;
use super::refs::{address, intersect, moved_formula};
use super::*;
use sheetcore::model::{BorderSide, Rule, Style, Validation};

/// A conditional format or one of its parts.
#[derive(Clone, PartialEq, Debug)]
pub enum CondPart {
    Rule,
    Font,
    Interior,
    /// All sides (0) or one of them.
    Border(i32),
    /// The points of a colour scale.
    Criteria,
    Criterion(usize),
    /// An end of a data bar, a threshold of an icon set.
    Point(usize),
    Color(usize),
}

impl CondPart {
    pub fn type_name(&self) -> &'static str {
        match self {
            CondPart::Rule => "FormatCondition",
            CondPart::Font => "Font",
            CondPart::Interior => "Interior",
            CondPart::Border(_) => "Borders",
            CondPart::Criteria => "ColorScaleCriteria",
            CondPart::Criterion(_) => "ColorScaleCriterion",
            CondPart::Point(_) => "ConditionValue",
            CondPart::Color(_) => "FormatColor",
        }
    }
}

const OPS: [&str; 8] = ["between", "notBetween", "equal", "notEqual", "greater", "less", "greaterOrEqual", "lessOrEqual"];
const VALID: [&str; 8] = ["any", "whole", "decimal", "list", "date", "time", "textLength", "custom"];
const CONDITIONS: &[(i32, &str)] = &[(1, "cellIs"), (2, "expression"), (3, "colorScale"), (4, "dataBar"), (5, "top"), (5, "bottom"), (6, "iconSet"), (8, "unique"), (8, "duplicate"), (9, "textContains"), (10, "blank"), (12, "aboveAverage"), (12, "belowAverage"), (13, "notBlank")];
/// What the numbers of a threshold mean.
const POINTS: [&str; 8] = ["num", "min", "max", "percent", "formula", "percentile", "auto", "auto"];
const SORT_ON: [&str; 4] = ["", "fill", "font", "icon"];
const TEXT_OPS: [&str; 4] = ["contains", "notContains", "beginsWith", "endsWith"];
const ICONS: &[(i64, &str)] = &[
    (1, "3Arrows"), (2, "3ArrowsGray"), (3, "3Flags"), (4, "3TrafficLights1"), (5, "3TrafficLights2"), (6, "3Signs"), (7, "3Symbols"), (8, "3Symbols2"), (9, "4Arrows"), (10, "4ArrowsGray"), (11, "4RedToBlack"), (12, "4Rating"), (13, "4TrafficLights"), (14, "5Arrows"), (15, "5ArrowsGray"), (16, "5Rating"), (17, "5Quarters"), (18, "3Stars"), (19, "3Triangles"), (20, "5Boxes"),
];
/// Paper sizes by the object model's numbers.
const PAPERS: &[(i64, &str)] = &[(9, "A4"), (1, "Letter"), (5, "Legal"), (8, "A3"), (11, "A5"), (12, "B4"), (13, "B5"), (3, "Tabloid")];

/// What is left of `a` when `b` is taken away.
pub fn cut(a: &Rect, b: &Rect) -> Vec<Rect> {
    let Some(x) = intersect(a, b) else { return vec![*a] };
    let mut out = Vec::new();
    if x.r1 > a.r1 {
        out.push(Rect::new(a.r1, a.c1, x.r1 - 1, a.c2));
    }
    if x.c1 > a.c1 {
        out.push(Rect::new(x.r1, a.c1, x.r2, x.c1 - 1));
    }
    if x.c2 < a.c2 {
        out.push(Rect::new(x.r1, x.c2 + 1, x.r2, a.c2));
    }
    if x.r2 < a.r2 {
        out.push(Rect::new(x.r2 + 1, a.c1, a.r2, a.c2));
    }
    out
}

fn minus(a: Rect, r: &Rng) -> Vec<Rect> {
    r.areas.iter().fold(vec![a], |list, x| list.iter().flat_map(|y| cut(y, x)).collect())
}

/// The three sections of a header or footer text.
fn sections(t: &str) -> [String; 3] {
    let mut out = [String::new(), String::new(), String::new()];
    let mut at = 1;
    let mut it = t.chars().peekable();
    while let Some(c) = it.next() {
        if c == '&' {
            match it.peek().map(|c| c.to_ascii_uppercase()) {
                Some('L') => at = 0,
                Some('C') => at = 1,
                Some('R') => at = 2,
                Some(x) => {
                    out[at].push('&');
                    out[at].push(if x == '&' { '&' } else { *it.peek().unwrap_or(&x) });
                }
                None => out[at].push('&'),
            }
            it.next();
        } else {
            out[at].push(c);
        }
    }
    out
}

fn joined(s: &[String; 3]) -> String {
    ["&L", "&C", "&R"].iter().zip(s).filter(|(_, t)| !t.is_empty()).map(|(k, t)| format!("{k}{t}")).collect()
}

/// A filter's criterion text: the operator and what it compares with.
fn criterion(t: &str) -> (&'static str, String) {
    for (p, op) in [("<>", "<>"), (">=", ">="), ("<=", "<="), (">", ">"), ("<", "<"), ("=", "=")] {
        if let Some(rest) = t.strip_prefix(p) {
            return (op, rest.to_string());
        }
    }
    ("=", t.to_string())
}

/// The criterion as the app keeps it; None: only a list of values can say it.
fn simple(op: &'static str, t: &str) -> Option<(&'static str, Json)> {
    if t.is_empty() {
        return Some((if op == "<>" { "notBlank" } else { "blank" }, Json::Null));
    }
    if matches!(op, "=" | "<>") && t.contains(['*', '?', '~']) {
        let inner = t.trim_matches('*');
        if inner.contains(['*', '?', '~']) {
            return None;
        }
        let (a, b) = (t.starts_with('*'), t.ends_with('*'));
        return match (op, a, b) {
            ("=", true, true) => Some(("contains", json!(inner))),
            ("<>", true, true) => Some(("notContains", json!(inner))),
            ("=", false, true) => Some(("beginsWith", json!(inner))),
            ("=", true, false) => Some(("endsWith", json!(inner))),
            _ => None,
        };
    }
    Some((op, json!(t)))
}

impl SheetHost {
    /// A formula a macro gives for a rule, seen from the range's first cell: it is written for the
    /// active cell.
    fn rule_formula(&mut self, uid: u32, v: Option<Value>, home: (u32, u32)) -> Run<Option<String>> {
        let Some(v) = v else { return Ok(None) };
        if let Value::Object(Some(Obj::Host(h))) = &v {
            if let Node::Range(r) = node::<Node>(h)? {
                return Ok(Some(format!("={}", self.full_ref(&r)?)));
            }
        }
        let p = self.plain(v)?;
        let t = self.input_of(&p)?;
        Ok(Some(if t.starts_with('=') && self.active_uid() == uid { moved_formula(&t, self.active_cell, home) } else { t }))
    }

    /// Conditional formats leave these cells.
    pub(super) fn remove_rules(&mut self, si: usize, r: &Rng) -> Run<()> {
        self.guard()?;
        let old = &self.wb.doc.sheets[si].conditional;
        if !old.iter().any(|x| r.areas.iter().any(|a| a.intersects(&x.range))) {
            return Ok(());
        }
        let new: Vec<Rule> = old.iter().flat_map(|x| minus(x.range, r).into_iter().map(|range| Rule { range, ..x.clone() })).collect();
        self.op(json!({ "op": "gridlines", "sheet": si, "show": self.wb.doc.sheets[si].gridlines }))?;
        self.wb.doc.sheet_mut(si).conditional = new;
        Ok(())
    }

    fn rules_at(&self, r: &Rng) -> Run<Vec<usize>> {
        let s = &self.wb.doc.sheets[self.si(r.sheet)?];
        Ok(s.conditional.iter().enumerate().filter(|(_, x)| r.areas.iter().any(|a| a.intersects(&x.range))).map(|(i, _)| i).collect())
    }

    fn add_rule(&mut self, r: &Rc<Rng>, rule: Rule) -> Run<Outcome> {
        let si = self.si(r.sheet)?;
        let at = self.wb.doc.sheets[si].conditional.len();
        let list = r.areas.iter().map(|a| json!({ "op": "conditional", "sheet": si, "index": null, "rule": Rule { range: *a, ..rule.clone() } })).collect();
        self.op_list(list)?;
        give(Node::Condition(r.sheet, at, CondPart::Rule))
    }

    /// Changes a rule, with those made for the other areas of the same range.
    fn edit_rule(&mut self, uid: u32, at: usize, f: &mut dyn FnMut(&mut Rule)) -> Run<()> {
        let si = self.si(uid)?;
        let old = self.wb.doc.sheets[si].conditional.get(at).cloned().ok_or_else(|| RtError::new(424))?;
        let mut list = Vec::new();
        for (i, x) in self.wb.doc.sheets[si].conditional.iter().enumerate().skip(at) {
            if i > at && (Rule { range: old.range, ..x.clone() } != old || x.range == old.range) {
                break;
            }
            let mut new = x.clone();
            f(&mut new);
            list.push(json!({ "op": "conditional", "sheet": si, "index": i, "rule": new }));
        }
        self.op_list(list)
    }

    fn conditions_call(&mut self, r: &Rc<Rng>, name: &str, a: Args) -> Run<Outcome> {
        let f = r.first();
        let home = (f.r1, f.c1);
        match name {
            "count" => long(self.rules_at(r)?.len() as i64),
            "item" | "" => {
                let i = self.plain(a.need(0, "index")?)?.to_i32()?;
                let at = self.rules_at(r)?.get((i - 1).max(0) as usize).copied().ok_or_else(|| RtError::new(9))?;
                give(Node::Condition(r.sheet, at, CondPart::Rule))
            }
            "delete" => {
                let si = self.si(r.sheet)?;
                self.remove_rules(si, r)?;
                nothing()
            }
            "add" => {
                let kind = a.need(0, "type")?.to_i32()?;
                let mut rule = Rule::default();
                match kind {
                    1 | 2 => {
                        rule.kind = if kind == 1 { "cellIs" } else { "expression" }.into();
                        if kind == 1 {
                            let op = a.int(1, "operator")?.ok_or_else(|| RtError::new(5))?;
                            rule.op = Some(OPS.get((op - 1) as usize).ok_or_else(|| RtError::new(5))?.to_string());
                        }
                        for (i, n) in [(2, "formula1"), (3, "formula2")] {
                            if let Some(t) = self.rule_formula(r.sheet, a.get(i, n), home)? {
                                rule.values.push(t);
                            }
                        }
                        if rule.values.is_empty() {
                            return Err(RtError::new(5));
                        }
                    }
                    9 => {
                        let op = a.int(5, "textoperator")?.unwrap_or(0);
                        rule.kind = "textContains".into();
                        rule.values = vec![a.text(4, "string")?.ok_or_else(|| RtError::new(5))?];
                        rule.op = (op != 0).then(|| TEXT_OPS.get(op as usize).map(|s| s.to_string())).flatten();
                    }
                    10 => rule.kind = "blank".into(),
                    13 => rule.kind = "notBlank".into(),
                    16 | 17 => {
                        let cell = address(&Rect::cell(f.r1, f.c1), false, false, false, (0, 0));
                        rule.kind = "expression".into();
                        rule.values = vec![format!("={}", if kind == 16 { format!("ISERROR({cell})") } else { format!("NOT(ISERROR({cell}))") })];
                    }
                    11 => {
                        let c = address(&Rect::cell(f.r1, f.c1), false, false, false, (0, 0));
                        let week = "TODAY()-WEEKDAY(TODAY())+1";
                        let t = match a.int(6, "dateoperator")?.or(a.int(1, "operator")?).unwrap_or(0) {
                            0 => format!("INT({c})=TODAY()"),
                            1 => format!("INT({c})=TODAY()-1"),
                            2 => format!("AND(INT({c})>TODAY()-7,INT({c})<=TODAY())"),
                            3 => format!("AND(INT({c})>={week},INT({c})<{week}+7)"),
                            4 => format!("AND(INT({c})>={week}-7,INT({c})<{week})"),
                            5 => format!("AND(INT({c})>=EDATE(TODAY()-DAY(TODAY())+1,-1),INT({c})<=TODAY()-DAY(TODAY()))"),
                            6 => format!("INT({c})=TODAY()+1"),
                            7 => format!("AND(INT({c})>={week}+7,INT({c})<{week}+14)"),
                            8 => format!("AND(INT({c})>=EDATE(TODAY()-DAY(TODAY())+1,1),INT({c})<EDATE(TODAY()-DAY(TODAY())+1,2))"),
                            _ => format!("AND(MONTH({c})=MONTH(TODAY()),YEAR({c})=YEAR(TODAY()))"),
                        };
                        rule.kind = "expression".into();
                        rule.values = vec![format!("={t}")];
                    }
                    3 => return self.conditions_call(r, "addcolorscale", Args::of(vec![Value::Long(3)])),
                    4 => return self.conditions_call(r, "adddatabar", Args::default()),
                    5 => return self.conditions_call(r, "addtop10", Args::default()),
                    6 => return self.conditions_call(r, "addiconsetcondition", Args::default()),
                    8 => return self.conditions_call(r, "adduniquevalues", Args::default()),
                    12 => return self.conditions_call(r, "addaboveaverage", Args::default()),
                    _ => return Err(RtError::new(5)),
                }
                self.add_rule(r, rule)
            }
            "addcolorscale" => {
                let n = a.int(0, "colorscaletype")?.unwrap_or(2);
                let colors = if n == 3 { vec!["#f8696b", "#ffeb84", "#63be7b"] } else { vec!["#ffef9c", "#63be7b"] };
                self.add_rule(r, Rule { kind: "colorScale".into(), colors: colors.iter().map(|s| s.to_string()).collect(), ..Default::default() })
            }
            "adddatabar" => self.add_rule(r, Rule { kind: "dataBar".into(), colors: vec!["#638ec6".into()], ..Default::default() }),
            "addiconsetcondition" => {
                let mut rule = Rule { kind: "iconSet".into(), ..Default::default() };
                rule.extra.insert("iconSet".into(), json!("3TrafficLights1"));
                self.add_rule(r, rule)
            }
            "addtop10" => self.add_rule(r, Rule { kind: "top".into(), rank: Some(10.0), ..Default::default() }),
            "adduniquevalues" => self.add_rule(r, Rule { kind: "unique".into(), ..Default::default() }),
            "addaboveaverage" => self.add_rule(r, Rule { kind: "aboveAverage".into(), ..Default::default() }),
            _ => Err(RtError::no_member("FormatConditions", name)),
        }
    }

    fn condition_call(&mut self, uid: u32, at: usize, part: &CondPart, name: &str, a: Args) -> Run<Outcome> {
        let si = self.si(uid)?;
        let rule = self.wb.doc.sheets[si].conditional.get(at).cloned().ok_or_else(|| RtError::new(424))?;
        let sub = |p: CondPart| give(Node::Condition(uid, at, p));
        let s = rule.style.clone().unwrap_or_default();
        match part {
            CondPart::Rule => match name {
                "type" => long(CONDITIONS.iter().find(|(_, k)| *k == rule.kind).map_or(0, |(n, _)| *n as i64)),
                "operator" => long(rule.op.as_deref().and_then(|o| OPS.iter().position(|x| *x == o)).map_or(1, |i| i as i64 + 1)),
                "textoperator" => long(rule.op.as_deref().and_then(|o| TEXT_OPS.iter().position(|x| *x == o)).unwrap_or(0) as i64),
                "formula1" | "text" => text(rule.values.first().map_or("", |s| s)),
                "formula2" => text(rule.values.get(1).map_or("", |s| s)),
                "font" => sub(CondPart::Font),
                "interior" => sub(CondPart::Interior),
                "borders" => sub(CondPart::Border(a.int(0, "index")?.unwrap_or(0) as i32)),
                "numberformat" => done(s.num_fmt.map_or(Value::Null, |f| Value::str(&f))),
                "appliesto" => give(Node::Range(Rc::new(Rng { sheet: uid, areas: vec![rule.range], by: By::Cells }))),
                "priority" => long(at as i64 + 1),
                "stopiftrue" => boolean(rule.extra.get("stopIfTrue").and_then(Json::as_bool).unwrap_or(false)),
                "rank" => double(rule.rank.unwrap_or(10.0)),
                "percent" => boolean(rule.percent == Some(true)),
                "topbottom" => long(if rule.kind == "bottom" { 0 } else { 1 }),
                "dupeunique" => long(if rule.kind == "duplicate" { 1 } else { 0 }),
                "abovebelow" => long(if rule.kind == "belowAverage" { 1 } else { 0 }),
                "colorscalecriteria" => match a.int(0, "index")? {
                    Some(i) => sub(CondPart::Criterion((i.max(1) - 1) as usize)),
                    None => sub(CondPart::Criteria),
                },
                "barcolor" => sub(CondPart::Color(0)),
                "delete" => {
                    self.op(json!({ "op": "conditional", "sheet": si, "index": at, "rule": null }))?;
                    nothing()
                }
                "modify" => {
                    let range = Rc::new(Rng { sheet: uid, areas: vec![rule.range], by: By::Cells });
                    self.conditions_call(&range, "add", a)?;
                    // The new rule takes the old one's place and look.
                    let sheet = self.wb.doc.sheet_mut(si);
                    if let Some(mut new) = sheet.conditional.pop() {
                        new.style = rule.style;
                        sheet.conditional[at] = new;
                    }
                    sub(CondPart::Rule)
                }
                "setfirstpriority" | "setlastpriority" => {
                    self.op(json!({ "op": "conditional", "sheet": si, "index": at, "rule": rule }))?;
                    let list = &mut self.wb.doc.sheet_mut(si).conditional;
                    let x = list.remove(at);
                    if name == "setfirstpriority" {
                        list.insert(0, x);
                    } else {
                        list.push(x);
                    }
                    nothing()
                }
                "modifyappliestorange" => {
                    let to = self.range_arg(uid, a.need(0, "range")?)?;
                    self.op(json!({ "op": "conditional", "sheet": si, "index": at, "rule": Rule { range: to.first(), ..rule } }))?;
                    nothing()
                }
                "iconset" => {
                    let set = rule.extra.get("iconSet").and_then(Json::as_str).unwrap_or("3TrafficLights1");
                    give(Node::IconSet(ICONS.iter().find(|x| x.1 == set).map_or(4, |x| x.0)))
                }
                "minpoint" => sub(CondPart::Point(0)),
                "maxpoint" => sub(CondPart::Point(1)),
                "iconcriteria" => match a.int(0, "index")? {
                    Some(i) => sub(CondPart::Point((i.max(1) - 1) as usize)),
                    None => sub(CondPart::Criteria),
                },
                "showicononly" => boolean(rule.extra.get("only") == Some(&json!(true))),
                "showvalue" => boolean(rule.extra.get("only") != Some(&json!(true))),
                "reverseorder" => boolean(rule.extra.get("reverse") == Some(&json!(true))),
                "barfilltype" => long(i64::from(rule.extra.get("solid") != Some(&json!(true)))),
                "direction" => long(-5002),
                "scopetype" => long(0),
                _ => Err(RtError::no_member("FormatCondition", name)),
            },
            CondPart::Font => done(match name {
                "bold" => s.bold.map_or(Value::Null, Value::Bool),
                "italic" => s.italic.map_or(Value::Null, Value::Bool),
                "strikethrough" => s.strike.map_or(Value::Null, Value::Bool),
                "underline" => Value::Long(if s.underline == Some(true) { 2 } else { -4142 }),
                "color" => s.color.as_deref().map_or(Value::Null, |c| Value::int(rgb_number(c))),
                "colorindex" => s.color.as_deref().map_or(Value::Null, |c| Value::int(palette_index(c))),
                _ => return Err(RtError::no_member("Font", name)),
            }),
            CondPart::Interior => done(match name {
                "color" => s.fill.as_deref().map_or(Value::Null, |c| Value::int(rgb_number(c))),
                "colorindex" => s.fill.as_deref().map_or(Value::Null, |c| Value::int(palette_index(c))),
                "pattern" => Value::Long(if s.fill.is_some() { 1 } else { -4142 }),
                _ => return Err(RtError::no_member("Interior", name)),
            }),
            CondPart::Border(_) => match name {
                "item" | "" => sub(CondPart::Border(a.need(0, "index")?.to_i32()?)),
                _ => Err(RtError::no_member("Borders", name)),
            },
            CondPart::Criteria => match name {
                "count" => long(sheetcore::cf::points(&rule).len() as i64),
                "item" | "" if rule.kind == "iconSet" => sub(CondPart::Point((a.need(0, "index")?.to_i32()?.max(1) - 1) as usize)),
                "item" | "" => sub(CondPart::Criterion((a.need(0, "index")?.to_i32()?.max(1) - 1) as usize)),
                _ => Err(RtError::no_member("ColorScaleCriteria", name)),
            },
            CondPart::Point(i) => {
                let p = sheetcore::cf::points(&rule).get(*i).cloned().ok_or_else(|| RtError::new(9))?;
                match name {
                    "type" => long(POINTS.iter().position(|k| *k == p.kind).unwrap_or(3) as i64),
                    "value" | "" => done(p.value.parse::<f64>().map_or_else(|_| Value::str(&p.value), Value::Double)),
                    "operator" => long(if p.gte { 7 } else { 5 }),
                    "index" => long(*i as i64 + 1),
                    "modify" => {
                        let v = a.get(1, "newvalue");
                        self.point_put(uid, at, *i, a.int(0, "newtype")?, v.as_ref(), None)?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("ConditionValue", name)),
                }
            }
            CondPart::Criterion(i) => match name {
                "formatcolor" => sub(CondPart::Color(*i)),
                "index" => long(*i as i64 + 1),
                "type" | "value" => self.condition_call(uid, at, &CondPart::Point(*i), name, a),
                _ => Err(RtError::no_member("ColorScaleCriterion", name)),
            },
            CondPart::Color(i) => match name {
                "color" | "" => long(rule.colors.get(*i).map_or(0, |c| rgb_number(c))),
                "tintandshade" => double(0.0),
                _ => Err(RtError::no_member("FormatColor", name)),
            },
        }
    }

    fn condition_put(&mut self, uid: u32, at: usize, part: &CondPart, name: &str, v: Value) -> Run<()> {
        let color = |v: &Value| -> Run<Option<String>> { Ok(Some(hex_color(v.to_whole(i64::MIN, i64::MAX)?))) };
        let index = |v: &Value| -> Run<Option<String>> {
            match v.to_i32()? as i64 {
                n @ 1..=56 => Ok(Some(palette_hex(n)?)),
                _ => Ok(None),
            }
        };
        let no = |t: &str| Err(RtError::no_member(t, name));
        let style: Box<dyn Fn(&mut Style)>;
        match part {
            CondPart::Rule => match name {
                "showicononly" | "showvalue" | "reverseorder" | "barfilltype" => {
                    let (k, on) = match name {
                        "showicononly" => ("only", v.to_bool()?),
                        "showvalue" => ("only", !v.to_bool()?),
                        "reverseorder" => ("reverse", v.to_bool()?),
                        _ => ("solid", v.to_i32()? == 0),
                    };
                    return self.edit_rule(uid, at, &mut |r| {
                        r.extra.insert(k.into(), json!(on));
                    });
                }
                "direction" => return Ok(()),
                "stopiftrue" => {
                    let on = v.to_bool()?;
                    return self.edit_rule(uid, at, &mut |r| {
                        r.extra.insert("stopIfTrue".into(), json!(on));
                    });
                }
                "numberformat" => {
                    let t = v.to_text()?.to_string();
                    style = Box::new(move |s| s.num_fmt = Some(t.clone()));
                }
                "rank" => {
                    let n = v.to_whole(1, 1000)? as f64;
                    return self.edit_rule(uid, at, &mut |r| r.rank = Some(n));
                }
                "percent" => {
                    let on = v.to_bool()?;
                    return self.edit_rule(uid, at, &mut |r| r.percent = on.then_some(true));
                }
                "topbottom" | "dupeunique" | "abovebelow" => {
                    let n = v.to_i32()?;
                    let kind = match (name, n) {
                        ("topbottom", 0) => "bottom",
                        ("topbottom", _) => "top",
                        ("dupeunique", 0) => "unique",
                        ("dupeunique", _) => "duplicate",
                        // xlAboveAverage 0, xlBelowAverage 1
                        (_, 1 | 3 | 5) => "belowAverage",
                        _ => "aboveAverage",
                    };
                    return self.edit_rule(uid, at, &mut |r| r.kind = kind.into());
                }
                "iconset" => {
                    let n = match &v {
                        Value::Object(Some(Obj::Host(h))) => match node::<Node>(h)? {
                            Node::IconSet(n) => n,
                            _ => return Err(RtError::new(13)),
                        },
                        v => v.to_i32()? as i64,
                    };
                    let set = ICONS.iter().find(|x| x.0 == n).map(|x| x.1).ok_or_else(|| RtError::new(380))?;
                    return self.edit_rule(uid, at, &mut |r| {
                        r.extra.insert("iconSet".into(), json!(set));
                    });
                }
                "priority" => {
                    let si = self.si(uid)?;
                    self.guard()?;
                    let to = v.to_whole(1, 10_000)? as usize - 1;
                    let list = &mut self.wb.doc.sheet_mut(si).conditional;
                    if at < list.len() {
                        let x = list.remove(at);
                        list.insert(to.min(list.len()), x);
                    }
                    return Ok(());
                }
                "scopetype" | "percentilevalue" => return Ok(()),
                _ => return no("FormatCondition"),
            },
            CondPart::Font => {
                let on = || Ok::<_, RtError>(v.to_f64()? != 0.0 && v.to_f64()? != -4142.0);
                style = match name {
                    "bold" => {
                        let x = on()?;
                        Box::new(move |s| s.bold = Some(x))
                    }
                    "italic" => {
                        let x = on()?;
                        Box::new(move |s| s.italic = Some(x))
                    }
                    "underline" => {
                        let x = on()?;
                        Box::new(move |s| s.underline = Some(x))
                    }
                    "strikethrough" => {
                        let x = on()?;
                        Box::new(move |s| s.strike = Some(x))
                    }
                    "color" | "colorindex" | "themecolor" => {
                        let c = match name {
                            "color" => color(&v)?,
                            "colorindex" => index(&v)?,
                            _ => Some(self.theme_color(v.to_i32()? as i64, 0.0)?.0),
                        };
                        Box::new(move |s| s.color = c.clone())
                    }
                    "tintandshade" => return Ok(()),
                    _ => return no("Font"),
                };
            }
            CondPart::Interior => {
                style = match name {
                    "color" | "colorindex" | "themecolor" => {
                        let c = match name {
                            "color" => color(&v)?,
                            "colorindex" => index(&v)?,
                            _ => Some(self.theme_color(v.to_i32()? as i64, 0.0)?.0),
                        };
                        Box::new(move |s| s.fill = c.clone())
                    }
                    "pattern" | "patterncolor" | "patterncolorindex" | "tintandshade" => return Ok(()),
                    _ => return no("Interior"),
                };
            }
            CondPart::Border(side) => {
                let side = *side;
                let edit: Box<dyn Fn(&mut Option<BorderSide>)> = match name {
                    "linestyle" | "" | "weight" => {
                        let n = v.to_i32()? as i64;
                        let st = if name == "weight" { format::border_style(1, n) } else { format::border_style(n, 2) };
                        let off = name != "weight" && (n == -4142 || n == 0);
                        Box::new(move |b| *b = if off { None } else { Some(BorderSide { style: st.into(), color: b.take().and_then(|b| b.color) }) })
                    }
                    "color" | "colorindex" => {
                        let c = if name == "color" { color(&v)? } else { index(&v)? };
                        Box::new(move |b| b.get_or_insert_with(|| BorderSide { style: "thin".into(), color: None }).color = c.clone())
                    }
                    "tintandshade" => return Ok(()),
                    _ => return no("Border"),
                };
                style = Box::new(move |s| {
                    let mut b = s.border.clone().unwrap_or_default();
                    for (n, x) in [(7, &mut b.left), (8, &mut b.top), (9, &mut b.bottom), (10, &mut b.right)] {
                        if side == 0 || side == n || matches!((side, n), (-4131 | 1, 7) | (-4160 | 3, 8) | (-4107 | 4, 9) | (-4152 | 2, 10)) {
                            edit(x);
                        }
                    }
                    s.border = if b.is_empty() { None } else { Some(b) };
                });
            }
            CondPart::Criterion(i) | CondPart::Point(i) if matches!(name, "type" | "value" | "" | "operator") => {
                return match name {
                    "type" => self.point_put(uid, at, *i, Some(v.to_i32()? as i64), None, None),
                    "operator" => self.point_put(uid, at, *i, None, None, Some(v.to_i32()? == 7)),
                    _ => self.point_put(uid, at, *i, None, Some(&v), None),
                };
            }
            CondPart::Color(i) if matches!(name, "color" | "" | "themecolor") => {
                let c = if name == "themecolor" { self.theme_color(v.to_i32()? as i64, 0.0)?.0 } else { color(&v)?.unwrap_or_default() };
                return self.edit_rule(uid, at, &mut |r| {
                    if let Some(x) = r.colors.get_mut(*i) {
                        *x = c.clone();
                    }
                });
            }
            CondPart::Color(_) if name == "tintandshade" => return Ok(()),
            _ => return no(part.type_name()),
        }
        self.edit_rule(uid, at, &mut |r| style(r.style.get_or_insert_with(Style::default)))
    }

    // ───────────────────────── validation

    fn validation_at(&self, r: &Rng) -> Run<Option<usize>> {
        let f = r.first();
        Ok(self.wb.doc.sheets[self.si(r.sheet)?].validation.iter().position(|v| v.range.contains(f.r1, f.c1)))
    }

    fn validation_call(&mut self, r: &Rc<Rng>, name: &str, a: Args) -> Run<Outcome> {
        let si = self.si(r.sheet)?;
        let f = r.first();
        let at = self.validation_at(r)?;
        match name {
            "delete" | "add" | "modify" => {
                let mut new = None;
                if name != "delete" {
                    if name == "add" && at.is_some() {
                        return Err(RtError::say(1004, "The cells already have a validation rule; delete it first.", "셀에 이미 유효성 규칙이 있습니다. 먼저 삭제하세요."));
                    }
                    let old = at.map(|i| self.wb.doc.sheets[si].validation[i].clone()).unwrap_or_else(|| Validation { allow_blank: true, ..Default::default() });
                    let kind = match a.int(0, "type")? {
                        Some(k) => VALID.get(k as usize).ok_or_else(|| RtError::new(5))?.to_string(),
                        None => old.kind.clone(),
                    };
                    let mut v = Validation { range: f, kind: kind.clone(), list: Vec::new(), values: Vec::new(), ..old.clone() };
                    for (i, n) in [(3, "formula1"), (4, "formula2")] {
                        if let Some(t) = self.rule_formula(r.sheet, a.get(i, n), (f.r1, f.c1))? {
                            v.values.push(t);
                        }
                    }
                    if v.values.is_empty() {
                        v.values = old.values;
                        v.list = old.list;
                        if v.values.is_empty() && v.list.is_empty() && kind != "any" {
                            return Err(RtError::new(1004));
                        }
                    } else if kind == "list" && !v.values[0].starts_with('=') {
                        let sep = if v.values[0].contains(',') || !v.values[0].contains(';') { ',' } else { ';' };
                        v.list = v.values[0].split(sep).map(|s| s.trim().to_string()).collect();
                        v.values.clear();
                    }
                    v.op = match a.int(2, "operator")? {
                        Some(o) => Some(OPS.get((o - 1) as usize).ok_or_else(|| RtError::new(5))?.to_string()),
                        None => old.op.or(Some("between".into())),
                    };
                    if let Some(s) = a.int(1, "alertstyle")? {
                        v.extra.insert("alertStyle".into(), json!(s));
                    }
                    new = Some(v);
                }
                // The cells leave the rules they had.
                let keep: Vec<Validation> = self.wb.doc.sheets[si].validation.iter().flat_map(|x| minus(x.range, r).into_iter().map(|range| Validation { range, ..x.clone() })).collect();
                self.op(json!({ "op": "gridlines", "sheet": si, "show": self.wb.doc.sheets[si].gridlines }))?;
                self.wb.doc.sheet_mut(si).validation = keep;
                if let Some(v) = new {
                    let list = r.areas.iter().map(|x| json!({ "op": "validation", "sheet": si, "index": null, "rule": Validation { range: *x, ..v.clone() } })).collect();
                    self.op_list(list)?;
                }
                nothing()
            }
            "value" => {
                let c = self.wb.doc.sheets[si].get(f.r1, f.c1).map_or(String::new(), |c| c.input.clone());
                let t = if c.is_empty() { self.wb.display(si, f.r1, f.c1) } else { c };
                if at.is_none() {
                    return boolean(true);
                }
                // Typed once more on a copy: the rule says yes or no.
                let before = self.wb.doc.clone();
                let ok = ops::apply(&mut self.wb, &[json!({ "op": "set", "sheet": si, "r": f.r1, "c": f.c1, "input": t })]).is_ok();
                self.wb.doc = before;
                boolean(ok)
            }
            _ => {
                let Some(v) = at.map(|i| self.wb.doc.sheets[si].validation[i].clone()) else {
                    return Err(RtError::say(1004, "The cells have no validation rule.", "셀에 유효성 규칙이 없습니다."));
                };
                let more = |k: &str| v.extra.get(k).and_then(Json::as_str).unwrap_or("").to_string();
                match name {
                    "type" => long(VALID.iter().position(|k| *k == v.kind).unwrap_or(0) as i64),
                    "operator" => long(v.op.as_deref().and_then(|o| OPS.iter().position(|x| *x == o)).unwrap_or(0) as i64 + 1),
                    "formula1" => text(&if v.list.is_empty() { v.values.first().cloned().unwrap_or_default() } else { v.list.join(",") }),
                    "formula2" => text(v.values.get(1).map_or("", |s| s)),
                    "ignoreblank" => boolean(v.allow_blank),
                    "incelldropdown" | "showinput" | "showerror" => boolean(true),
                    "inputmessage" => text(&v.prompt),
                    "errormessage" => text(&v.error),
                    "inputtitle" => text(&more("promptTitle")),
                    "errortitle" => text(&more("errorTitle")),
                    "alertstyle" => long(v.extra.get("alertStyle").and_then(Json::as_i64).unwrap_or(1)),
                    _ => Err(RtError::no_member("Validation", name)),
                }
            }
        }
    }

    fn validation_put(&mut self, r: &Rc<Rng>, name: &str, v: Value) -> Run<()> {
        let si = self.si(r.sheet)?;
        let mut list = Vec::new();
        for (i, x) in self.wb.doc.sheets[si].validation.iter().enumerate() {
            if !r.areas.iter().any(|a| a.intersects(&x.range)) {
                continue;
            }
            let mut x = x.clone();
            match name {
                "ignoreblank" => x.allow_blank = v.to_bool()?,
                "inputmessage" => x.prompt = v.to_text()?.to_string(),
                "errormessage" => x.error = v.to_text()?.to_string(),
                "inputtitle" => drop(x.extra.insert("promptTitle".into(), json!(v.to_text()?.to_string()))),
                "errortitle" => drop(x.extra.insert("errorTitle".into(), json!(v.to_text()?.to_string()))),
                "incelldropdown" | "showinput" | "showerror" | "imemode" => {}
                _ => return Err(RtError::no_member("Validation", name)),
            }
            list.push(json!({ "op": "validation", "sheet": si, "index": i, "rule": x }));
        }
        if list.is_empty() {
            return Err(RtError::say(1004, "The cells have no validation rule.", "셀에 유효성 규칙이 없습니다."));
        }
        self.op_list(list)
    }

    // ───────────────────────── sorting and filtering

    /// What a one-cell range means for sorting and filtering: the table around it.
    fn block(&mut self, r: &Rng) -> Run<Rect> {
        let si = self.si(r.sheet)?;
        let f = r.first();
        Ok(if f.area() == 1 { self.region(si, f.r1, f.c1) } else { ops::clip_to_used(&self.wb.doc.sheets[si], f) })
    }

    /// A threshold of a colour scale, a data bar or an icon set.
    fn point_put(&mut self, uid: u32, at: usize, i: usize, kind: Option<i64>, value: Option<&Value>, gte: Option<bool>) -> Run<()> {
        let kind = match kind {
            Some(n) => Some(*POINTS.get(usize::try_from(n).unwrap_or(99)).ok_or_else(|| RtError::new(5))?),
            None => None,
        };
        let value = match value {
            Some(v) => Some(v.to_text()?.to_string()),
            None => None,
        };
        self.edit_rule(uid, at, &mut |r| {
            let mut l = sheetcore::cf::points(r);
            if let Some(p) = l.get_mut(i) {
                if let Some(k) = kind {
                    p.kind = k.into();
                }
                if let Some(v) = &value {
                    p.value.clone_from(v);
                }
                if let Some(g) = gte {
                    p.gte = g;
                }
            }
            r.extra.insert("points".into(), json!(l));
        })
    }

    fn sort_now(&mut self, uid: u32, area: Rect, keys: &[(Rect, bool, Vec<String>, Json)], header: i64, case: bool, across: bool) -> Run<()> {
        let si = self.si(uid)?;
        self.settle();
        let header = match header {
            1 => true,
            0 => self.looks_like_header(si, &area),
            _ => false,
        };
        let list: Vec<Json> = keys
            .iter()
            .map(|(k, asc, custom, look)| {
                let mut o = json!({ if across { "row" } else { "col" }: if across { k.r1 } else { k.c1 }, "asc": asc, "custom": custom });
                if look.is_object() {
                    (o["on"], o["look"]) = (look["on"].clone(), look["look"].clone());
                }
                o
            })
            .collect();
        self.op(json!({ "op": "sort", "sheet": si, "range": rect_json(&area), "keys": list, "header": header, "caseSensitive": case, "across": across }))?;
        self.changed(&Rc::new(Rng { sheet: uid, areas: vec![area], by: By::Cells }));
        Ok(())
    }

    pub(super) fn range_sort(&mut self, r: &Rc<Rng>, a: &Args) -> Run<()> {
        let area = self.block(r)?;
        let across = a.int(10, "orientation")?.unwrap_or(1) == 2;
        let mut keys = Vec::new();
        for (i, o, k, on) in [(0, 1, "key1", "order1"), (2, 4, "key2", "order2"), (5, 6, "key3", "order3")] {
            if let Some(v) = a.get(i, k) {
                let key = self.range_arg(r.sheet, v)?;
                keys.push((key.first(), a.int(o, on)?.unwrap_or(1) != 2, Vec::new(), Json::Null));
            }
        }
        if keys.is_empty() {
            keys.push((Rect::cell(area.r1, area.c1), a.int(1, "order1")?.unwrap_or(1) != 2, Vec::new(), Json::Null));
        }
        self.sort_now(r.sheet, area, &keys, a.int(7, "header")?.unwrap_or(2), a.flag(9, "matchcase")?.unwrap_or(false), across)
    }

    /// The texts of a column that a test lets through, as a filter's value list.
    fn values_where(&self, si: usize, body: &Rect, col: u32, ok: &dyn Fn(&Cell, &str) -> bool) -> Json {
        let mut list: Vec<String> = Vec::new();
        for r in body.r1..=body.r2 {
            let t = self.wb.display(si, r, col);
            if ok(self.wb.doc.sheets[si].value(r, col), &t) && !list.contains(&t) {
                list.push(t);
            }
        }
        json!({ "values": list })
    }

    /// An icon object as the filter and the sort know it: the set and the place in it.
    fn icon_arg(&self, a: &Args, i: usize, name: &str) -> Run<Json> {
        match a.need(i, name)? {
            Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? {
                Node::Icon(set, k) => {
                    let set = ICONS.iter().find(|x| x.0 == set).ok_or_else(|| RtError::new(5))?.1;
                    Ok(json!([set, k - 1]))
                }
                _ => Err(RtError::new(13)),
            },
            _ => Err(RtError::new(13)),
        }
    }

    fn criteria(&mut self, si: usize, body: &Rect, col: u32, a: &Args) -> Run<Json> {
        self.settle();
        let op = a.int(2, "operator")?.unwrap_or(1);
        let one = a.get(1, "criteria1");
        let texts = |host: &mut SheetHost, v: Value| -> Run<Vec<String>> {
            Ok(match host.plain(v)? {
                Value::Array(x) => x.data.iter().map(|v| v.to_text().map(|t| t.to_string())).collect::<Run<_>>()?,
                Value::Date(d) => vec![num_input(d)],
                v => vec![v.to_text()?.to_string()],
            })
        };
        let numbers = |host: &SheetHost| -> Vec<f64> {
            let mut n: Vec<f64> = (body.r1..=body.r2).filter_map(|r| if let Cell::Num(n) = host.wb.doc.sheets[si].value(r, col) { Some(*n) } else { None }).collect();
            n.sort_by(f64::total_cmp);
            n
        };
        match op {
            1 | 2 => {
                let Some(one) = one else { return Ok(Json::Null) };
                let list = texts(self, one)?;
                if list.len() > 1 {
                    return Ok(json!({ "values": list.iter().map(|t| t.trim_start_matches('=').to_string()).collect::<Vec<_>>() }));
                }
                let first = criterion(list.first().map_or("", |s| s));
                let second = match a.get(3, "criteria2") {
                    Some(v) => texts(self, v)?.first().map(|t| criterion(t)),
                    None => None,
                };
                let held: Vec<(&'static str, String)> = [Some(first), second].into_iter().flatten().collect();
                let simple: Option<Vec<_>> = held.iter().map(|(o, t)| simple(o, t)).collect();
                if let Some(s) = simple {
                    let mut out = json!({ "op": s[0].0, "value": s[0].1 });
                    if let Some(x) = s.get(1) {
                        out["op2"] = json!(x.0);
                        out["value2"] = x.1.clone();
                        out["or"] = json!(op == 2);
                    }
                    return Ok(out);
                }
                // Patterns the filter has no word for become the list of what fits.
                let fits = |(o, t): &(&'static str, String), shown: &str| {
                    let chars = |s: &str| s.to_lowercase().chars().collect::<Vec<_>>();
                    let hit = wild(&chars(t), &chars(shown));
                    if *o == "<>" {
                        !hit
                    } else {
                        hit
                    }
                };
                Ok(self.values_where(si, body, col, &|_, shown| if op == 2 { held.iter().any(|h| fits(h, shown)) } else { held.iter().all(|h| fits(h, shown)) }))
            }
            3..=6 => {
                let list = numbers(self);
                let t = match one {
                    Some(v) => self.plain(v)?.to_f64()?,
                    None => 10.0,
                };
                let n = if op >= 5 { (list.len() as f64 * t / 100.0).floor().max(1.0) } else { t } as usize;
                if list.is_empty() {
                    return Ok(json!({ "values": [] }));
                }
                let n = n.clamp(1, list.len());
                Ok(if op == 3 || op == 5 { json!({ "op": ">=", "value": list[list.len() - n] }) } else { json!({ "op": "<=", "value": list[n - 1] }) })
            }
            7 => {
                let list = match one {
                    Some(v) => texts(self, v)?,
                    None => Vec::new(),
                };
                Ok(json!({ "values": list.iter().map(|t| t.strip_prefix('=').unwrap_or(t).to_string()).collect::<Vec<_>>() }))
            }
            11 => {
                let kind = match one {
                    Some(v) => self.plain(v)?.to_i32()?,
                    None => return Err(RtError::new(5)),
                };
                if matches!(kind, 33 | 34) {
                    let list = numbers(self);
                    let mean = list.iter().sum::<f64>() / list.len().max(1) as f64;
                    return Ok(json!({ "op": if kind == 33 { ">" } else { "<" }, "value": mean }));
                }
                let now = self.wb.now().floor();
                let (y, m) = (self.wb.this_year() as i32, vba::run::format::format(&Value::Date(now), "m", "en", 1, 1).ok().and_then(|t| t.parse::<i32>().ok()).unwrap_or(1));
                let first = |y: i32, m: i32| vba::run::dates::serial(y as i64 + (m - 1).div_euclid(12) as i64, (m - 1).rem_euclid(12) as i64 + 1, 1);
                let week = now - (now - 1.0).rem_euclid(7.0);
                let q = (m - 1) / 3 * 3 + 1;
                let (from, to) = match kind {
                    1 => (now, now + 1.0),
                    2 => (now - 1.0, now),
                    3 => (now + 1.0, now + 2.0),
                    4 => (week, week + 7.0),
                    5 => (week - 7.0, week),
                    6 => (week + 7.0, week + 14.0),
                    7 => (first(y, m), first(y, m + 1)),
                    8 => (first(y, m - 1), first(y, m)),
                    9 => (first(y, m + 1), first(y, m + 2)),
                    10 => (first(y, q), first(y, q + 3)),
                    11 => (first(y, q - 3), first(y, q)),
                    12 => (first(y, q + 3), first(y, q + 6)),
                    13 => (first(y, 1), first(y + 1, 1)),
                    14 => (first(y - 1, 1), first(y, 1)),
                    15 => (first(y + 1, 1), first(y + 2, 1)),
                    16 => (first(y, 1), now + 1.0),
                    17..=32 => {
                        // A quarter (17‥20) or a month (21‥32) of any year.
                        return Ok(self.values_where(si, body, col, &|v, _| {
                            let Cell::Num(n) = v else { return false };
                            let m = vba::run::format::format(&Value::Date(*n), "m", "en", 1, 1).ok().and_then(|t| t.parse::<i32>().ok()).unwrap_or(0);
                            if kind <= 20 {
                                (m - 1) / 3 == kind - 17
                            } else {
                                m == kind - 20
                            }
                        }));
                    }
                    _ => return Err(RtError::new(5)),
                };
                Ok(json!({ "op": ">=", "value": from, "op2": "<", "value2": to, "or": false }))
            }
            8 | 9 => {
                let c = match one {
                    Some(v) => json!(hex_color(self.plain(v)?.to_whole(i64::MIN, i64::MAX)?)),
                    None => Json::Null,
                };
                // Black letters are letters without a colour.
                Ok(if op == 8 { json!({ "fill": c }) } else { json!({ "font": if c == "#000000" { Json::Null } else { c } }) })
            }
            10 => Ok(json!({ "icon": self.icon_arg(a, 1, "criteria1")? })),
            12 => Ok(json!({ "fill": null })),
            13 => Ok(json!({ "font": null })),
            14 => Ok(json!({ "icon": null })),
            _ => Err(RtError::new(5)),
        }
    }

    pub(super) fn auto_filter(&mut self, r: &Rc<Rng>, a: &Args) -> Run<()> {
        let si = self.si(r.sheet)?;
        let f = r.first();
        let field = match a.get(0, "field") {
            Some(v) => Some(self.plain(v)?.to_whole(1, MAX_COLS as i64)? as u32 - 1),
            None => None,
        };
        if let Some(t) = self.wb.doc.sheets[si].tables.iter().find(|t| t.range.contains(f.r1, f.c1)).cloned() {
            let Some(i) = field else {
                return self.op(json!({ "op": "tableUpdate", "sheet": si, "table": t.name, "patch": { "filterButton": !t.filter_button } }));
            };
            let body = t.data().unwrap_or(t.range);
            let crit = self.criteria(si, &body, t.range.c1 + i, a)?;
            return self.op(json!({ "op": "tableFilter", "sheet": si, "table": t.name, "col": t.range.c1 + i, "criteria": crit }));
        }
        let had = self.wb.doc.sheets[si].filter.clone();
        let Some(i) = field else {
            let range = if had.is_some() { Json::Null } else { rect_json(&self.block(r)?) };
            return self.op(json!({ "op": "filter", "sheet": si, "range": range }));
        };
        let range = match had {
            Some(h) => h.range,
            None => {
                let b = self.block(r)?;
                self.op(json!({ "op": "filter", "sheet": si, "range": rect_json(&b) }))?;
                b
            }
        };
        if i >= range.cols() {
            return Err(RtError::new(1004));
        }
        let body = Rect::new((range.r1 + 1).min(range.r2), range.c1, range.r2, range.c2);
        let crit = self.criteria(si, &body, range.c1 + i, a)?;
        self.op(json!({ "op": "filterColumn", "sheet": si, "col": range.c1 + i, "criteria": crit }))
    }

    fn sort_call(&mut self, uid: u32, table: &Option<String>, name: &str, a: Args) -> Run<Outcome> {
        let key = (uid, table.clone());
        match name {
            "sortfields" => {
                let list = Node::SortFields(uid, table.clone());
                self.or_item(list, a)
            }
            "setrange" => {
                let r = self.range_arg(uid, a.need(0, "rng")?)?;
                self.sorts.entry(key).or_default().range = Some(r);
                nothing()
            }
            "rng" => match self.sorts.get(&key).and_then(|s| s.range.clone()) {
                Some(r) => give(Node::Range(Rc::new(r))),
                None => done(Value::Object(None)),
            },
            "header" => long(self.sorts.get(&key).map_or(2, |s| s.header)),
            "matchcase" => boolean(self.sorts.get(&key).is_some_and(|s| s.case)),
            "orientation" => long(if self.sorts.get(&key).is_some_and(|s| s.across) { 2 } else { 1 }),
            "apply" => {
                let spec = self.sorts.get(&key).cloned().unwrap_or_default();
                let si = self.si(uid)?;
                let (area, header) = match table.as_ref().and_then(|t| self.wb.doc.sheets[si].tables.iter().find(|x| x.name == *t)) {
                    Some(t) => (t.data().ok_or_else(|| RtError::new(1004))?, 2),
                    None => match &spec.range {
                        Some(r) => (r.first(), spec.header),
                        None => (self.wb.doc.sheets[si].filter.as_ref().map(|f| f.range).ok_or_else(|| RtError::new(1004))?, 1),
                    },
                };
                if spec.keys.is_empty() {
                    return Err(RtError::new(1004));
                }
                let area = ops::clip_to_used(&self.wb.doc.sheets[si], area);
                let keys: Vec<_> = spec.keys.iter().map(|(k, asc, c, l)| (k.first(), *asc, c.clone(), l.clone())).collect();
                self.sort_now(uid, area, &keys, header, spec.case, spec.across)?;
                nothing()
            }
            "parent" => give(Node::Sheet(uid)),
            _ => Err(RtError::no_member("Sort", name)),
        }
    }

    // ───────────────────────── the page

    fn page_call(&mut self, uid: u32, name: &str) -> Run<Outcome> {
        let p = self.wb.doc.sheets[self.si(uid)?].page.clone();
        let hf = |t: &str, i: usize| text(&sections(t)[i]);
        let lines = |l: Option<(u32, u32)>, cols: bool| match l {
            Some((a, b)) if cols => text(&format!("${}:${}", sheetcore::addr::col_name(a), sheetcore::addr::col_name(b))),
            Some((a, b)) => text(&format!("${}:${}", a + 1, b + 1)),
            None => text(""),
        };
        match name {
            "orientation" => long(if p.landscape { 2 } else { 1 }),
            "papersize" => long(PAPERS.iter().find(|(_, n)| *n == p.paper).map_or(9, |x| x.0)),
            "leftmargin" => double(p.margins.left * 72.0),
            "rightmargin" => double(p.margins.right * 72.0),
            "topmargin" => double(p.margins.top * 72.0),
            "bottommargin" => double(p.margins.bottom * 72.0),
            "headermargin" => double(p.margins.header * 72.0),
            "footermargin" => double(p.margins.footer * 72.0),
            "centerhorizontally" => boolean(p.center_h),
            "centervertically" => boolean(p.center_v),
            "zoom" => done(if p.fit { Value::Bool(false) } else { Value::int(p.scale as i64) }),
            "fittopageswide" => done(if p.fit_width == 0 { Value::Bool(false) } else { Value::int(p.fit_width as i64) }),
            "fittopagestall" => done(if p.fit_height == 0 { Value::Bool(false) } else { Value::int(p.fit_height as i64) }),
            "printarea" => text(&p.print_area.iter().map(|r| address(r, true, true, false, (0, 0))).collect::<Vec<_>>().join(",")),
            "printtitlerows" => lines(p.title_rows, false),
            "printtitlecolumns" => lines(p.title_cols, true),
            "leftheader" => hf(&p.header_footer.odd_header, 0),
            "centerheader" => hf(&p.header_footer.odd_header, 1),
            "rightheader" => hf(&p.header_footer.odd_header, 2),
            "leftfooter" => hf(&p.header_footer.odd_footer, 0),
            "centerfooter" => hf(&p.header_footer.odd_footer, 1),
            "rightfooter" => hf(&p.header_footer.odd_footer, 2),
            "printgridlines" => boolean(p.gridlines),
            "printheadings" => boolean(p.headings),
            "blackandwhite" => boolean(p.black_white),
            "draft" => boolean(p.draft),
            "order" => long(if p.page_order == "overThenDown" { 2 } else { 1 }),
            "firstpagenumber" => long(p.first_page.map_or(-4105, |n| n as i64)),
            "oddandevenpagesheaderfooter" => boolean(p.header_footer.different_odd_even),
            "differentfirstpageheaderfooter" => boolean(p.header_footer.different_first),
            "scalewithdocheaderfooter" => boolean(p.header_footer.scale_with_doc),
            "alignmarginsheaderfooter" => boolean(p.header_footer.align_with_margins),
            "printquality" => long(600),
            "printcomments" => long(-4142),
            "printerrors" => long(0),
            "pages" | "firstpage" | "evenpage" => Err(not_here(&format!("PageSetup.{name}"))),
            _ => Err(RtError::no_member("PageSetup", name)),
        }
    }

    fn page_put(&mut self, uid: u32, name: &str, v: Value) -> Run<()> {
        let si = self.si(uid)?;
        let p = self.wb.doc.sheets[si].page.clone();
        let inches = || Ok::<_, RtError>(v.to_f64()?.max(0.0) / 72.0);
        let pages = || Ok::<_, RtError>(if matches!(v, Value::Bool(false)) { 0 } else { v.to_whole(0, 32767)? });
        let setup = match name {
            "orientation" => json!({ "landscape": v.to_i32()? == 2 }),
            "papersize" => {
                let n = v.to_i32()? as i64;
                let paper = PAPERS.iter().find(|x| x.0 == n).ok_or_else(|| RtError::say(1004, "This paper size is not available.", "쓸 수 없는 용지 크기입니다."))?.1;
                json!({ "paper": paper })
            }
            "leftmargin" => json!({ "margins": { "left": inches()? } }),
            "rightmargin" => json!({ "margins": { "right": inches()? } }),
            "topmargin" => json!({ "margins": { "top": inches()? } }),
            "bottommargin" => json!({ "margins": { "bottom": inches()? } }),
            "headermargin" => json!({ "margins": { "header": inches()? } }),
            "footermargin" => json!({ "margins": { "footer": inches()? } }),
            "centerhorizontally" => json!({ "centerH": v.to_bool()? }),
            "centervertically" => json!({ "centerV": v.to_bool()? }),
            "zoom" => match &v {
                Value::Bool(false) => json!({ "fit": true, "fitWidth": p.fit_width.max(1), "fitHeight": if p.fit { p.fit_height } else { p.fit_height.max(1) } }),
                v => json!({ "fit": false, "scale": v.to_whole(10, 400)? }),
            },
            "fittopageswide" => json!({ "fitWidth": pages()? }),
            "fittopagestall" => json!({ "fitHeight": pages()? }),
            "printarea" => {
                let t = v.to_text()?.to_string();
                if t.is_empty() {
                    return self.op(json!({ "op": "printArea", "sheet": si, "mode": "clear" }));
                }
                let r = self.parse_ref(uid, &t)?;
                return self.op(json!({ "op": "printArea", "sheet": si, "mode": "set", "ranges": r.ranges() }));
            }
            "printtitlerows" | "printtitlecolumns" => {
                let t = v.to_text()?.to_string();
                let rows = name == "printtitlerows";
                let r = if t.is_empty() { None } else { Some(self.parse_ref(uid, &t)?.first()) };
                let now = |l: Option<(u32, u32)>| l.map_or(Json::Null, |(a, b)| json!([a, b]));
                let new = r.map_or(Json::Null, |r| if rows { json!([r.r1, r.r2]) } else { json!([r.c1, r.c2]) });
                return self.op(json!({ "op": "printTitles", "sheet": si, "rows": if rows { new.clone() } else { now(p.title_rows) }, "cols": if rows { now(p.title_cols) } else { new } }));
            }
            "leftheader" | "centerheader" | "rightheader" | "leftfooter" | "centerfooter" | "rightfooter" => {
                let head = name.ends_with("header");
                let mut s = sections(if head { &p.header_footer.odd_header } else { &p.header_footer.odd_footer });
                s[if name.starts_with("left") { 0 } else if name.starts_with("center") { 1 } else { 2 }] = v.to_text()?.to_string();
                json!({ "headerFooter": { if head { "oddHeader" } else { "oddFooter" }: joined(&s) } })
            }
            "printgridlines" => json!({ "gridlines": v.to_bool()? }),
            "printheadings" => json!({ "headings": v.to_bool()? }),
            "blackandwhite" => json!({ "blackWhite": v.to_bool()? }),
            "draft" => json!({ "draft": v.to_bool()? }),
            "order" => json!({ "pageOrder": if v.to_i32()? == 2 { "overThenDown" } else { "downThenOver" } }),
            "firstpagenumber" => json!({ "firstPage": match v.to_i32()? { -4105 => Json::Null, n => json!(n.max(0)) } }),
            "oddandevenpagesheaderfooter" => json!({ "headerFooter": { "differentOddEven": v.to_bool()? } }),
            "differentfirstpageheaderfooter" => json!({ "headerFooter": { "differentFirst": v.to_bool()? } }),
            "scalewithdocheaderfooter" => json!({ "headerFooter": { "scaleWithDoc": v.to_bool()? } }),
            "alignmarginsheaderfooter" => json!({ "headerFooter": { "alignWithMargins": v.to_bool()? } }),
            "printquality" | "printcomments" | "printerrors" => return Ok(()),
            _ => return Err(RtError::no_member("PageSetup", name)),
        };
        self.op(json!({ "op": "pageSetup", "sheet": si, "setup": setup }))
    }

    // ───────────────────────── notes and links

    fn notes(&self, si: usize) -> Vec<(u32, u32)> {
        self.wb.doc.sheets[si].cells.iter().filter(|(_, c)| c.note.is_some()).map(|(k, _)| *k).collect()
    }
    fn links(&self, si: usize, r: &Option<Rc<Rng>>) -> Vec<(u32, u32)> {
        self.wb.doc.sheets[si].cells.iter().filter(|((a, b), c)| c.link.is_some() && r.as_ref().is_none_or(|r| r.areas.iter().any(|x| x.contains(*a, *b)))).map(|(k, _)| *k).collect()
    }

    pub(super) fn part_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Validation(r) => self.validation_call(r, name, a),
            Node::Conditions(r) => self.conditions_call(r, name, a),
            Node::Condition(u, i, p) => self.condition_call(*u, *i, p, name, a),
            Node::Comments(u) => {
                let list = self.notes(self.si(*u)?);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = self.plain(a.need(0, "index")?)?.to_i32()?;
                        let (r, c) = list.get((i - 1).max(0) as usize).copied().ok_or_else(|| RtError::new(9))?;
                        give(Node::Comment(*u, r, c))
                    }
                    "parent" => give(Node::Sheet(*u)),
                    _ => Err(RtError::no_member("Comments", name)),
                }
            }
            Node::Comment(u, r, c) => {
                let si = self.si(*u)?;
                let note = self.wb.doc.sheets[si].get(*r, *c).and_then(|x| x.note.clone()).ok_or_else(|| RtError::new(424))?;
                let list = self.notes(si);
                let at = list.iter().position(|x| x == &(*r, *c)).unwrap_or(0);
                let other = |i: Option<usize>| done(i.and_then(|i| list.get(i)).map_or(Value::Object(None), |(r, c)| wrap(Node::Comment(*u, *r, *c))));
                match name {
                    "text" | "" => {
                        let Some(t) = a.text(0, "text")? else { return text(&note.text) };
                        let new = match a.int(1, "start")? {
                            Some(s) => {
                                let old: Vec<char> = note.text.chars().collect();
                                let s = (s.max(1) as usize - 1).min(old.len());
                                let rest = if a.flag(2, "overwrite")?.unwrap_or(true) { (s + t.chars().count()).min(old.len()) } else { s };
                                old[..s].iter().collect::<String>() + &t + &old[rest..].iter().collect::<String>()
                            }
                            None => t,
                        };
                        self.put_note(si, *r, *c, Some(&new))?;
                        text(&new)
                    }
                    "author" => text(&note.author),
                    "visible" => boolean(false),
                    "parent" => done(self.cell_at(*u, *r, *c)),
                    "delete" => {
                        self.put_note(si, *r, *c, None)?;
                        nothing()
                    }
                    "next" => other(Some(at + 1)),
                    "previous" => other(at.checked_sub(1)),
                    "shape" => Err(not_here("Comment.Shape")),
                    _ => Err(RtError::no_member("Comment", name)),
                }
            }
            Node::Links(u, r) => {
                let si = self.si(*u)?;
                let list = self.links(si, r);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = self.plain(a.need(0, "index")?)?.to_i32()?;
                        let (r, c) = list.get((i - 1).max(0) as usize).copied().ok_or_else(|| RtError::new(9))?;
                        give(Node::Link(*u, r, c))
                    }
                    "add" => {
                        let to = self.range_arg(*u, a.need(0, "anchor")?)?;
                        let (addr, sub) = (a.text(1, "address")?.unwrap_or_default(), a.text(2, "subaddress")?.unwrap_or_default());
                        let url = if sub.is_empty() { addr.clone() } else { format!("{addr}#{sub}") };
                        let si = self.si(to.sheet)?;
                        let f = to.first();
                        if to.count() > 10_000 {
                            return Err(RtError::new(1004));
                        }
                        let shown = a.text(4, "texttodisplay")?;
                        if shown.is_some() || self.wb.doc.sheets[si].value(f.r1, f.c1).is_empty() {
                            let t = shown.unwrap_or_else(|| if addr.is_empty() { sub } else { addr });
                            self.write_cell(si, f.r1, f.c1, &t)?;
                        }
                        let list = to.areas.iter().flat_map(|x| (x.r1..=x.r2).flat_map(move |r| (x.c1..=x.c2).map(move |c| (r, c)))).map(|(r, c)| json!({ "op": "link", "sheet": si, "r": r, "c": c, "url": url })).collect();
                        self.op_list(list)?;
                        self.restyle(&to, &mut |s| {
                            s.color = Some("#0563c1".into());
                            s.underline = Some(true);
                        })?;
                        give(Node::Link(to.sheet, f.r1, f.c1))
                    }
                    "delete" => {
                        let list = list.iter().map(|(r, c)| json!({ "op": "link", "sheet": si, "r": r, "c": c, "url": null })).collect();
                        self.op_list(list)?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Hyperlinks", name)),
                }
            }
            Node::Link(u, r, c) => {
                let si = self.si(*u)?;
                let url = self.wb.doc.sheets[si].get(*r, *c).and_then(|x| x.link.clone()).ok_or_else(|| RtError::new(424))?;
                let (addr, sub) = url.split_once('#').unwrap_or((&url, ""));
                match name {
                    "address" | "name" | "" => text(addr),
                    "subaddress" => text(sub),
                    "screentip" | "emailsubject" => text(""),
                    "texttodisplay" => text(&self.wb.display(si, *r, *c)),
                    "range" | "parent" => done(self.cell_at(*u, *r, *c)),
                    "type" => long(0),
                    "delete" => {
                        self.op(json!({ "op": "link", "sheet": si, "r": r, "c": c, "url": null }))?;
                        nothing()
                    }
                    "follow" => {
                        if addr.is_empty() {
                            let to = Rc::new(self.parse_ref(*u, sub)?);
                            let at = self.si(to.sheet)?;
                            self.activate_sheet(at);
                            self.select_range(&to, None)?;
                            return nothing();
                        }
                        self.ask(json!({ "kind": "link", "url": url }), Pending::Nothing)
                    }
                    _ => Err(RtError::no_member("Hyperlink", name)),
                }
            }
            Node::AutoFilter(u) => {
                let si = self.si(*u)?;
                let f = self.wb.doc.sheets[si].filter.clone().ok_or_else(|| RtError::new(91))?;
                match name {
                    "range" => give(Node::Range(Rc::new(Rng { sheet: *u, areas: vec![f.range], by: By::Cells }))),
                    "filters" => self.or_item(Node::Filters(*u), a),
                    "filtermode" => boolean(!f.columns.is_empty()),
                    "sort" => give(Node::Sort(*u, None)),
                    "showalldata" => self.member(&Node::Sheet(*u), "showalldata", a, Access::Call),
                    "applyfilter" => {
                        // The same criteria once more: the hidden rows are worked out again.
                        let list = f.columns.iter().filter_map(|(k, v)| Some(json!({ "op": "filterColumn", "sheet": si, "col": k.parse::<u32>().ok()?, "criteria": v }))).collect::<Vec<_>>();
                        self.op_list(list)?;
                        nothing()
                    }
                    "parent" => give(Node::Sheet(*u)),
                    _ => Err(RtError::no_member("AutoFilter", name)),
                }
            }
            Node::Filters(u) => {
                let f = self.wb.doc.sheets[self.si(*u)?].filter.clone().ok_or_else(|| RtError::new(91))?;
                match name {
                    "count" => long(f.range.cols() as i64),
                    "item" | "" => give(Node::Filter(*u, self.plain(a.need(0, "index")?)?.to_whole(1, f.range.cols() as i64).map_err(|_| RtError::new(9))? as usize - 1)),
                    _ => Err(RtError::no_member("Filters", name)),
                }
            }
            Node::Filter(u, i) => {
                let f = self.wb.doc.sheets[self.si(*u)?].filter.clone().ok_or_else(|| RtError::new(91))?;
                let crit = f.columns.get(&(f.range.c1 + *i as u32).to_string()).cloned();
                if name == "on" {
                    return boolean(crit.is_some());
                }
                let crit = crit.ok_or_else(|| RtError::new(1004))?;
                let say = |op: &str, v: &str| -> Value {
                    let t = crit[v].as_str().map_or_else(|| crit[v].to_string(), String::from);
                    Value::str(&match crit[op].as_str().unwrap_or("=") {
                        "contains" => format!("=*{t}*"),
                        "notContains" => format!("<>*{t}*"),
                        "beginsWith" => format!("={t}*"),
                        "endsWith" => format!("=*{t}"),
                        "blank" => "=".into(),
                        "notBlank" => "<>".into(),
                        o => format!("{o}{t}"),
                    })
                };
                match name {
                    "criteria1" => done(match crit["values"].as_array() {
                        Some(l) => Value::Array(Rc::new(Array::list(l.iter().map(|x| Value::str(&format!("={}", x.as_str().map_or_else(|| x.to_string(), String::from)))).collect()))),
                        None => say("op", "value"),
                    }),
                    "criteria2" if crit["op2"].is_string() => done(say("op2", "value2")),
                    "criteria2" => Err(RtError::new(1004)),
                    "operator" => long(if crit["values"].is_array() {
                        7
                    } else if crit["op2"].is_string() {
                        if crit["or"].as_bool() == Some(true) { 2 } else { 1 }
                    } else {
                        0
                    }),
                    "count" => long(crit["values"].as_array().map_or(if crit["op2"].is_string() { 2 } else { 1 }, |l| l.len() as i64)),
                    _ => Err(RtError::no_member("Filter", name)),
                }
            }
            Node::IconSets => match name {
                "count" => long(ICONS.len() as i64),
                "item" | "" => {
                    let n = self.plain(a.need(0, "index")?)?.to_i32()? as i64;
                    ICONS.iter().find(|x| x.0 == n).ok_or_else(|| RtError::new(9))?;
                    give(Node::IconSet(n))
                }
                _ => Err(RtError::no_member("IconSets", name)),
            },
            Node::IconSet(n) => {
                // The name of a set begins with how many it has.
                let count = ICONS.iter().find(|x| x.0 == *n).and_then(|x| x.1.chars().next()?.to_digit(10)).unwrap_or(3) as i64;
                match name {
                    "count" => long(count),
                    "id" => long(*n),
                    "" if a.is_empty() => long(*n),
                    "item" | "" => give(Node::Icon(*n, self.plain(a.need(0, "index")?)?.to_whole(1, count).map_err(|_| RtError::new(9))? as usize)),
                    _ => Err(RtError::no_member("IconSet", name)),
                }
            }
            Node::Icon(n, i) => match name {
                "index" | "" => long(*i as i64),
                "parent" => give(Node::IconSet(*n)),
                _ => Err(RtError::no_member("Icon", name)),
            },
            Node::Sort(u, t) => self.sort_call(*u, t, name, a),
            Node::SortFields(u, t) => {
                let key = (*u, t.clone());
                match name {
                    "clear" => {
                        self.sorts.entry(key).or_default().keys.clear();
                        nothing()
                    }
                    "count" => long(self.sorts.get(&key).map_or(0, |s| s.keys.len() as i64)),
                    "item" | "" => give(Node::SortField(*u, t.clone(), self.plain(a.need(0, "index")?)?.to_whole(1, self.sorts.get(&key).map_or(0, |s| s.keys.len() as i64)).map_err(|_| RtError::new(9))? as usize - 1)),
                    "add" | "add2" => {
                        let k = self.range_arg(*u, a.need(0, "key")?)?;
                        // Which colour or icon comes with SortOnValue.Color or SetIcon.
                        let look = match a.int(1, "sorton")?.unwrap_or(0) {
                            0 => Json::Null,
                            n => json!({ "on": SORT_ON.get(n as usize).ok_or_else(|| RtError::new(5))?, "look": null }),
                        };
                        let asc = a.int(2, "order")?.unwrap_or(1) != 2;
                        let custom = match a.get(3, "customorder") {
                            Some(Value::Str(s)) => s.split(',').map(|x| x.trim().to_string()).collect(),
                            _ => Vec::new(),
                        };
                        let s = self.sorts.entry(key).or_default();
                        s.keys.push((k, asc, custom, look));
                        let i = s.keys.len() - 1;
                        give(Node::SortField(*u, t.clone(), i))
                    }
                    _ => Err(RtError::no_member("SortFields", name)),
                }
            }
            Node::SortField(u, t, i) => {
                let s = self.sorts.entry((*u, t.clone())).or_default();
                let k = s.keys.get(*i).cloned().ok_or_else(|| RtError::new(424))?;
                match name {
                    "key" => give(Node::Range(Rc::new(k.0))),
                    "order" => long(if k.1 { 1 } else { 2 }),
                    "customorder" => text(&k.2.join(",")),
                    "priority" => long(*i as i64 + 1),
                    "dataoption" => long(0),
                    "sorton" => long(SORT_ON.iter().position(|x| k.3["on"] == *x).unwrap_or(0) as i64),
                    // Its colour is the field's.
                    "sortonvalue" | "" => give(Node::SortField(*u, t.clone(), *i)),
                    "color" => long(k.3["look"].as_str().map_or(0xFFFFFF, rgb_number)),
                    "seticon" => {
                        let icon = self.icon_arg(&a, 0, "icon")?;
                        if let Some(k) = self.sorts.entry((*u, t.clone())).or_default().keys.get_mut(*i) {
                            k.3 = json!({ "on": "icon", "look": icon });
                        }
                        nothing()
                    }
                    "delete" => {
                        s.keys.remove(*i);
                        nothing()
                    }
                    _ => Err(RtError::no_member("SortField", name)),
                }
            }
            Node::PageSetup(u) => self.page_call(*u, name),
            Node::Breaks(u, rows) => {
                let si = self.si(*u)?;
                let p = &self.wb.doc.sheets[si].page;
                let list = if *rows { &p.row_breaks } else { &p.col_breaks };
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let at = list.get((a.need(0, "index")?.to_i32()? - 1).max(0) as usize).copied().ok_or_else(|| RtError::new(9))?;
                        give(Node::Break(*u, *rows, at))
                    }
                    "add" => {
                        let to = self.range_arg(*u, a.need(0, "before")?)?.first();
                        let at = if *rows { to.r1 } else { to.c1 };
                        self.op(json!({ "op": "pageBreak", "sheet": si, "mode": "insert", "r": if *rows { at } else { 0 }, "c": if *rows { 0 } else { at } }))?;
                        give(Node::Break(*u, *rows, at))
                    }
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Break(u, rows, at) => match name {
                "location" => done(if *rows { self.cell_at(*u, *at, 0) } else { self.cell_at(*u, 0, *at) }),
                "type" => long(-4135),
                "delete" => {
                    let si = self.si(*u)?;
                    self.op(json!({ "op": "pageBreak", "sheet": si, "mode": "remove", if *rows { "r" } else { "c" }: at }))?;
                    nothing()
                }
                _ => Err(RtError::no_member("PageBreak", name)),
            },
            Node::Tab(u) => {
                let c = self.wb.doc.sheets[self.si(*u)?].color.clone();
                match name {
                    "color" => done(c.map_or(Value::Bool(false), |c| Value::int(rgb_number(&c)))),
                    "colorindex" => long(c.map_or(-4142, |c| palette_index(&c))),
                    "tintandshade" => double(0.0),
                    _ => Err(RtError::no_member("Tab", name)),
                }
            }
            Node::Outline(u) => {
                let si = self.si(*u)?;
                let s = &self.wb.doc.sheets[si];
                match name {
                    "summaryrow" => long(i64::from(s.summary_below)),
                    "summarycolumn" => long(if s.summary_right { -4152 } else { -4131 }),
                    "automaticstyles" => boolean(false),
                    "showlevels" => {
                        for (i, n, axis) in [(0, "rowlevels", "rows"), (1, "columnlevels", "cols")] {
                            if let Some(l) = a.int(i, n)?.filter(|l| *l > 0) {
                                self.op(json!({ "op": "outlineLevel", "sheet": si, "axis": axis, "level": l.min(8) }))?;
                            }
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("Outline", name)),
                }
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    pub(super) fn part_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let v = if matches!(n, Node::SortField(..)) { v } else { self.plain(v)? };
        match n {
            Node::Validation(r) => self.validation_put(r, name, v),
            Node::Condition(u, i, p) => self.condition_put(*u, *i, p, name, v),
            Node::PageSetup(u) => self.page_put(*u, name, v),
            Node::Comment(u, r, c) => {
                self.si(*u)?;
                let _ = (r, c);
                match name {
                    "visible" => Ok(()),
                    _ => Err(RtError::no_member("Comment", name)),
                }
            }
            Node::Link(u, r, c) => {
                let si = self.si(*u)?;
                let url = self.wb.doc.sheets[si].get(*r, *c).and_then(|x| x.link.clone()).unwrap_or_default();
                let (addr, sub) = url.split_once('#').unwrap_or((&url, ""));
                let t = v.to_text()?.to_string();
                let url = match name {
                    "address" | "" => format!("{t}{}", if sub.is_empty() { String::new() } else { format!("#{sub}") }),
                    "subaddress" => format!("{addr}{}", if t.is_empty() { String::new() } else { format!("#{t}") }),
                    "texttodisplay" => return self.write_cell(si, *r, *c, &t),
                    "screentip" => return Ok(()),
                    _ => return Err(RtError::no_member("Hyperlink", name)),
                };
                self.op(json!({ "op": "link", "sheet": si, "r": r, "c": c, "url": url }))
            }
            Node::Sort(u, t) => {
                let s = self.sorts.entry((*u, t.clone())).or_default();
                match name {
                    "header" => s.header = v.to_i32()? as i64,
                    "matchcase" => s.case = v.to_bool()?,
                    "orientation" => s.across = v.to_i32()? == 2,
                    "sortmethod" => {}
                    _ => return Err(RtError::no_member("Sort", name)),
                }
                Ok(())
            }
            Node::SortField(u, t, i) => {
                let key = if name == "key" { Some(self.range_arg(*u, v.clone())?) } else { None };
                let s = self.sorts.entry((*u, t.clone())).or_default();
                let k = s.keys.get_mut(*i).ok_or_else(|| RtError::new(424))?;
                match (name, key) {
                    ("key", Some(r)) => k.0 = r,
                    ("order", _) => k.1 = v.to_i32()? != 2,
                    ("customorder", _) => k.2 = v.to_text()?.split(',').map(|x| x.trim().to_string()).collect(),
                    ("sorton", _) => k.3 = match v.to_whole(0, 3)? as usize {
                        0 => Json::Null,
                        n => json!({ "on": SORT_ON[n], "look": k.3["look"] }),
                    },
                    ("color", _) if k.3.is_object() => k.3["look"] = json!(hex_color(v.to_whole(i64::MIN, i64::MAX)?)),
                    ("dataoption" | "priority", _) => {}
                    _ => return Err(RtError::no_member("SortField", name)),
                }
                Ok(())
            }
            Node::Tab(u) => {
                let si = self.si(*u)?;
                let c = match name {
                    "color" if matches!(v, Value::Bool(false)) => Json::Null,
                    "color" => json!(hex_color(v.to_whole(i64::MIN, i64::MAX)?)),
                    "colorindex" => match v.to_i32()? as i64 {
                        n @ 1..=56 => json!(palette_hex(n)?),
                        _ => Json::Null,
                    },
                    "themecolor" => json!(self.theme_color(v.to_i32()? as i64, 0.0)?.0),
                    "tintandshade" => return Ok(()),
                    _ => return Err(RtError::no_member("Tab", name)),
                };
                self.op(json!({ "op": "sheetColor", "sheet": si, "color": c }))
            }
            Node::Outline(u) => {
                let si = self.si(*u)?;
                match name {
                    "summaryrow" => self.op(json!({ "op": "outlineSettings", "sheet": si, "summaryBelow": v.to_i32()? != 0 })),
                    "summarycolumn" => self.op(json!({ "op": "outlineSettings", "sheet": si, "summaryRight": v.to_i32()? != -4131 })),
                    "automaticstyles" => Ok(()),
                    _ => Err(RtError::no_member("Outline", name)),
                }
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cells_taken_out_of_a_range() {
        let a = Rect::new(0, 0, 4, 4);
        let parts = cut(&a, &Rect::new(1, 1, 2, 2));
        assert_eq!(parts.iter().map(|r| r.area()).sum::<u64>(), 21);
        assert!(cut(&a, &a).is_empty());
        assert_eq!(cut(&a, &Rect::new(9, 9, 9, 9)), vec![a]);
    }

    #[test]
    fn header_sections() {
        let s = sections("&LLeft&CPage &P of &N&R&D");
        assert_eq!(s, ["Left".to_string(), "Page &P of &N".into(), "&D".into()]);
        assert_eq!(joined(&s), "&LLeft&CPage &P of &N&R&D");
        assert_eq!(sections("A && B")[1], "A && B");
    }
}
