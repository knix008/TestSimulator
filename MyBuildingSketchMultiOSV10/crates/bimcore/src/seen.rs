//! What a view shows: phases, design options, worksets, filters and view templates.
use crate::model::*;
use crate::views::Shape;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Look {
    /// The number of the phase looked at; without it everything is there at once.
    pub phase: Option<u64>,
    pub worksets_off: Vec<String>,
    pub hide: Vec<String>,
    pub filters: Vec<Filter>,
    /// Shows the layers of walls.
    pub fine: bool,
    /// Shows elements that were taken apart as their parts.
    pub parts: bool,
    /// Only what belongs to this assembly.
    pub assembly: String,
}

/// Elements for which `key` `op` `value` holds get a colour, or go away if there is none.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Filter {
    pub cat: String,
    pub key: String,
    pub op: String,
    pub value: Value,
    pub color: String,
}

impl Filter {
    pub fn fits(&self, d: &Doc, e: &Elem) -> bool {
        if !self.cat.is_empty() && self.cat != e.cat {
            return false;
        }
        let text = match self.key.as_str() {
            "" => return true,
            "type" => d.ty(&e.ty).map_or(e.ty.clone(), |t| t.name.clone()),
            "level" => d.level(e.level).map_or(String::new(), |l| l.name.clone()),
            k => match d.val(e, k) {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Bool(b)) => b.to_string(),
                _ => d.num(e, k).to_string(),
            },
        };
        let want = self.value.as_str().map_or_else(|| self.value.to_string(), String::from);
        let (a, b) = (text.parse::<f64>(), want.parse::<f64>());
        match (self.op.as_str(), a, b) {
            ("<", Ok(a), Ok(b)) => a < b,
            (">", Ok(a), Ok(b)) => a > b,
            ("=", Ok(a), Ok(b)) => (a - b).abs() < 1e-6,
            ("!=", Ok(a), Ok(b)) => (a - b).abs() >= 1e-6,
            ("=", ..) => text == want,
            ("!=", ..) => text != want,
            ("has", ..) => text.contains(&want),
            _ => false,
        }
    }
}

/// The option of every set that is shown: `info.options` = [{set, names, now}].
fn chosen(d: &Doc, option: &str) -> bool {
    let Some((set, name)) = option.split_once('/') else { return true };
    d.info.get("options").and_then(Value::as_array).into_iter().flatten().find(|o| o["set"] == set).is_none_or(|o| o["now"] == name)
}

fn there(d: &Doc, e: &Elem, look: &Look) -> bool {
    let phase = look.phase.is_none_or(|n| d.num(e, "phase") as u64 <= n && e.p.get("gone").and_then(Value::as_u64).is_none_or(|g| g >= n));
    phase
        && (look.assembly.is_empty() || e.p.get("assembly").and_then(Value::as_str) == Some(&look.assembly) || e.host.and_then(|h| d.elems.get(&h)).is_some_and(|h| h.p.get("assembly").and_then(Value::as_str) == Some(&look.assembly)))
        && !look.hide.contains(&e.cat)
        && e.p.get("option").and_then(Value::as_str).is_none_or(|o| chosen(d, o))
        && e.p.get("workset").and_then(Value::as_str).is_none_or(|w| !look.worksets_off.iter().any(|o| o == w))
        && !look.filters.iter().any(|f| f.color.is_empty() && f.fits(d, e))
}

/// The model as a view sees it.
pub fn seen<'a>(d: &'a Doc, look: &Look) -> Cow<'a, Doc> {
    let ok = |e: &Elem| there(d, e, look) && e.host.and_then(|h| d.elems.get(&h)).is_none_or(|h| there(d, h, look));
    if d.elems.values().all(ok) {
        return Cow::Borrowed(d);
    }
    let mut v = d.clone();
    v.elems.retain(|_, e| ok(e));
    Cow::Owned(v)
}

/// The colour an element gets from the filters, or from being taken down in the phase shown.
pub fn color(d: &Doc, e: &Elem, look: &Look) -> Option<String> {
    if look.phase.is_some() && e.p.get("gone").and_then(Value::as_u64) == look.phase {
        return Some("#d2463c".into());
    }
    look.filters.iter().rev().find(|f| !f.color.is_empty() && f.fits(d, e)).map(|f| f.color.clone())
}

pub fn dress(d: &Doc, shapes: &mut [Shape], look: &Look) {
    if look.phase.is_none() && look.filters.iter().all(|f| f.color.is_empty()) {
        return;
    }
    for s in shapes {
        if let Some(c) = d.elems.get(&s.id).and_then(|e| color(d, e, look)) {
            s.color = c;
        }
    }
}

/// Makes the shown option of a set the only one: the others go, the marks come off.
pub fn accept(d: &mut Doc, set: &str) -> Result<usize, String> {
    let list = d.info.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let now = list.iter().find(|o| o["set"] == set).ok_or("no such option set")?["now"].as_str().unwrap_or("").to_string();
    let mine = |e: &Elem| e.p.get("option").and_then(Value::as_str).and_then(|o| o.split_once('/')).filter(|o| o.0 == set).map(|o| o.1 == now);
    let gone: Vec<Id> = d.elems.values().filter(|e| mine(e) == Some(false)).map(|e| e.id).collect();
    let n = d.remove(&gone);
    for e in d.elems.values_mut() {
        if mine(e).is_some() {
            e.p.remove("option");
        }
    }
    d.info.insert("options".into(), list.into_iter().filter(|o| o["set"] != set).collect());
    Ok(n)
}
