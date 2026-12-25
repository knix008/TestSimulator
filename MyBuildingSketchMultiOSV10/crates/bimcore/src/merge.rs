//! Working together: brings two versions of a building with a common past into one.
use crate::model::*;
use serde_json::{Map, Value};

/// The merged building and the places changed on both sides, where `mine` was kept.
pub fn merge(base: &Doc, mine: &Doc, theirs: &Doc) -> Result<(Doc, Vec<String>), String> {
    let mut mine = mine.clone();
    // New elements of both sides may have got the same numbers: mine take new ones.
    let mut next = mine.next.max(theirs.next);
    let twice: Vec<Id> = mine.elems.keys().filter(|i| !base.elems.contains_key(i) && theirs.elems.contains_key(i) && mine.elems.get(i) != theirs.elems.get(i)).copied().collect();
    for old in twice {
        let mut e = mine.elems.remove(&old).unwrap();
        e.id = next;
        mine.elems.insert(next, e);
        for o in mine.elems.values_mut().filter(|o| o.host == Some(old)) {
            o.host = Some(next);
        }
        next += 1;
    }
    let to = |d: &Doc| {
        let mut v = serde_json::to_value(d).map_err(|e| e.to_string())?;
        v.as_object_mut().unwrap().remove("next");
        Ok::<_, String>(v)
    };
    let mut both = vec![];
    let mut v = join(&to(base)?, &to(&mine)?, &to(theirs)?, "", &mut both).unwrap_or(Value::Null);
    v["next"] = next.into();
    let mut d = Doc::parse(&v.to_string())?;
    // One side changed what hangs in an element that the other took away.
    let lost: Vec<Id> = d.elems.values().filter(|e| e.host.is_some_and(|h| !d.elems.contains_key(&h))).map(|e| e.id).collect();
    d.remove(&lost);
    Ok((d, both))
}

fn keyed(v: &Value) -> Option<Map<String, Value>> {
    let a = v.as_array()?;
    a.iter().map(|x| Some((x.get("id")?.to_string(), x.clone()))).collect()
}

/// None: the thing is gone.
fn join(base: &Value, mine: &Value, theirs: &Value, path: &str, both: &mut Vec<String>) -> Option<Value> {
    if mine == theirs || theirs == base {
        return Some(mine.clone());
    }
    if mine == base {
        return Some(theirs.clone());
    }
    if let (Some(b), Some(m), Some(t)) = (keyed(base), keyed(mine), keyed(theirs)) {
        // Lists of things with ids, in the order of mine, then what is new in theirs.
        return Some(Value::Array(fields(&b, &m, &t, path, both).into_iter().map(|x| x.1).collect()));
    }
    if let (Some(m), Some(t)) = (mine.as_object(), theirs.as_object()) {
        let empty = Map::new();
        return Some(Value::Object(fields(base.as_object().unwrap_or(&empty), m, t, path, both).into_iter().collect()));
    }
    both.push(path.trim_start_matches('/').into());
    Some(mine.clone())
}

fn fields(b: &Map<String, Value>, m: &Map<String, Value>, t: &Map<String, Value>, path: &str, both: &mut Vec<String>) -> Vec<(String, Value)> {
    let mut out = vec![];
    for k in m.keys().chain(t.keys().filter(|k| !m.contains_key(*k))) {
        let here = format!("{path}/{}", k.trim_matches('"'));
        let v = match (b.get(k), m.get(k), t.get(k)) {
            (b, Some(m), Some(t)) => join(b.unwrap_or(&Value::Null), m, t, &here, both),
            // Taken away on one side: that counts, unless the other side changed it.
            (Some(b), Some(x), None) | (Some(b), None, Some(x)) if b == x => None,
            (Some(_), Some(x), None) | (Some(_), None, Some(x)) => {
                both.push(here.trim_start_matches('/').into());
                Some(x.clone())
            }
            (None, Some(x), None) | (None, None, Some(x)) => Some(x.clone()),
            _ => None,
        };
        out.extend(v.map(|v| (k.clone(), v)));
    }
    out
}
