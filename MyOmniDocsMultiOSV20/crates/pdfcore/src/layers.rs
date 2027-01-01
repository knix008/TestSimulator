//! Layers (optional content): listing them, switching them while looking, and changing them in the file.

use crate::cstream;
use crate::obj::{decode_text, name, text, Dict, Model, Obj};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// The optional-content properties of the catalog, as they are.
fn properties(m: &Model) -> Option<Dict> {
    m.catalog().and_then(|c| c.get("OCProperties")).and_then(|o| m.rdict(o)).cloned()
}

fn put(m: &mut Model, p: Dict) {
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.set("OCProperties", p);
    }
}

fn refs(m: &Model, o: Option<&Obj>) -> Vec<u32> {
    m.rarray(o).map(|a| a.iter().filter_map(|x| x.as_ref_id()).collect()).unwrap_or_default()
}

/// Layer ids in the order of the file, and whether each is shown as the file opens.
fn state(m: &Model) -> Vec<(u32, bool)> {
    let Some(p) = properties(m) else { return Vec::new() };
    let d = p.get("D").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let (on, off) = (refs(m, d.get("ON")), refs(m, d.get("OFF")));
    let base = !d.is_type("BaseState", "OFF");
    refs(m, p.get("OCGs")).into_iter().map(|g| (g, if base { !off.contains(&g) } else { on.contains(&g) })).collect()
}

/// The layers as a list: `id`, `name`, `visible` (as looked at now), `saved` (as the file opens), `level`, `locked`.
pub fn read(m: &Model, switched: &HashMap<u32, bool>) -> Vec<Value> {
    let Some(p) = properties(m) else { return Vec::new() };
    let d = p.get("D").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let locked = refs(m, d.get("Locked"));
    let saved: HashMap<u32, bool> = state(m).into_iter().collect();
    let mut order: Vec<(u32, usize)> = Vec::new();
    fn walk(m: &Model, o: &Obj, level: usize, out: &mut Vec<(u32, usize)>) {
        for x in m.resolve(o).as_array().into_iter().flatten() {
            match x {
                Obj::Ref(r) if m.dict(*r).is_some() => out.push((*r, level)),
                x if level < 16 && m.resolve(x).as_array().is_some() => walk(m, x, level + 1, out),
                _ => {}
            }
        }
    }
    if let Some(o) = d.get("Order") {
        walk(m, o, 0, &mut order);
    }
    for (g, _) in state(m) {
        if !order.iter().any(|o| o.0 == g) {
            order.push((g, 0));
        }
    }
    let mut seen = HashSet::new();
    order
        .into_iter()
        .filter(|(g, _)| saved.contains_key(g) && seen.insert(*g))
        .map(|(g, level)| {
            let nm = m.dict(g).and_then(|d| d.get("Name")).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
            json!({ "id": g, "name": nm, "visible": switched.get(&g).copied().unwrap_or(saved[&g]), "saved": saved[&g], "level": level, "locked": locked.contains(&g) })
        })
        .collect()
}

/// Shows and hides layers in the model.
pub fn show(m: &mut Model, layers: &HashMap<u32, bool>) {
    if layers.is_empty() {
        return;
    }
    let Some(mut p) = properties(m) else { return };
    let (mut on, mut off) = (Vec::new(), Vec::new());
    for (g, v) in state(m) {
        if layers.get(&g).copied().unwrap_or(v) { on.push(Obj::Ref(g)) } else { off.push(Obj::Ref(g)) }
    }
    let mut d = p.get("D").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    d.set("BaseState", name("ON"));
    d.set("ON", on);
    d.set("OFF", off);
    p.set("D", d);
    put(m, p);
}

fn id_of(m: &Model, v: &Value) -> Result<u32, String> {
    let id = v.get("layer").and_then(|x| x.as_u64()).ok_or("layer missing")? as u32;
    if state(m).iter().any(|s| s.0 == id) { Ok(id) } else { Err(format!("no layer {id}")) }
}

/// `setLayer { layer, visible?, name?, locked? }`: how the file opens, and the layer's name.
pub fn set(m: &mut Model, v: &Value) -> Result<(), String> {
    let id = id_of(m, v)?;
    if let Some(on) = v.get("visible").and_then(|x| x.as_bool()) {
        show(m, &HashMap::from([(id, on)]));
    }
    if let Some(nm) = v.get("name").and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(d) = m.dict_mut(id) {
            d.set("Name", text(nm));
        }
    }
    if let Some(lock) = v.get("locked").and_then(|x| x.as_bool()) {
        if let Some(mut p) = properties(m) {
            let mut d = p.get("D").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
            let mut l = refs(m, d.get("Locked"));
            l.retain(|x| *x != id);
            if lock {
                l.push(id);
            }
            d.set("Locked", l.into_iter().map(Obj::Ref).collect::<Vec<_>>());
            p.set("D", d);
            put(m, p);
        }
    }
    Ok(())
}

/// Makes a layer; returns its object number.
pub fn create(m: &mut Model, title: &str) -> u32 {
    let g = m.add(Dict::new().with("Type", name("OCG")).with("Name", text(title)));
    let mut p = properties(m).unwrap_or_default();
    let mut all = m.rarray(p.get("OCGs")).cloned().unwrap_or_default();
    all.push(Obj::Ref(g));
    p.set("OCGs", all);
    let mut d = p.get("D").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let mut order = m.rarray(d.get("Order")).cloned().unwrap_or_default();
    order.push(Obj::Ref(g));
    d.set("Order", order);
    p.set("D", d);
    put(m, p);
    m.version = m.version.max((1, 5));
    g
}

/// Whether what is drawn under a `/OC` entry (a group, or a membership of groups) shows.
fn shown(m: &Model, o: &Obj, vis: &HashMap<u32, bool>) -> bool {
    if let Obj::Ref(r) = o {
        if let Some(v) = vis.get(r) {
            return *v;
        }
    }
    let Some(d) = m.rdict(o).filter(|d| d.is_type("Type", "OCMD")) else { return true };
    let groups: Vec<bool> = match d.get("OCGs") {
        Some(Obj::Ref(r)) if vis.contains_key(r) => vec![vis[r]],
        x => refs(m, x).iter().filter_map(|g| vis.get(g).copied()).collect(),
    };
    if groups.is_empty() {
        return true;
    }
    match d.name("P") {
        Some(b"AllOn") => groups.iter().all(|g| *g),
        Some(b"AnyOff") => groups.iter().any(|g| !*g),
        Some(b"AllOff") => groups.iter().all(|g| !*g),
        _ => groups.iter().any(|g| *g),
    }
}

/// Merges the layers into the pages: what is hidden is taken out, what shows stays for good. With `only`
/// the given hidden layers go and everything else stays as it is.
pub fn flatten(m: &mut Model, only: Option<u32>) -> Result<(), String> {
    let mut vis: HashMap<u32, bool> = state(m).into_iter().collect();
    if vis.is_empty() {
        return Ok(());
    }
    if let Some(one) = only {
        vis.iter_mut().for_each(|(g, v)| *v = *g != one);
    }
    // Pages and the forms they draw.
    for p in m.pages.clone() {
        let res = m.dict(p).and_then(|d| d.get("Resources")).and_then(|r| m.rdict(r)).cloned().unwrap_or_default();
        let data = cstream::page_content(m, p)?;
        if let Some(new) = strip(m, &data, &res, &vis, only.is_none()) {
            cstream::set_page_content(m, p, &new);
        }
    }
    let ids: Vec<u32> = m.objs.keys().copied().collect();
    let mut hidden_objs = HashSet::new();
    for id in ids {
        let Some(d) = m.dict(id).cloned() else { continue };
        if let Some(oc) = d.get("OC") {
            if !shown(m, oc, &vis) {
                hidden_objs.insert(id);
            } else if only.is_none() {
                if let Some(d) = m.dict_mut(id) {
                    d.remove("OC");
                }
            }
        }
        if d.is_type("Subtype", "Form") && !hidden_objs.contains(&id) {
            let Some(Obj::Stream(s)) = m.get(id).cloned() else { continue };
            let res = d.get("Resources").and_then(|r| m.rdict(r)).cloned().unwrap_or_default();
            if let Some(new) = crate::filters::decode(m, &s).and_then(|data| strip(m, &data, &res, &vis, only.is_none())) {
                let mut nd = s.dict.clone();
                nd.remove("Filter");
                nd.remove("DecodeParms");
                nd.remove("Length");
                m.objs.insert(id, Obj::Stream(crate::obj::flate_stream(nd, &new)));
            }
        }
    }
    for id in hidden_objs {
        // Forms and pictures on a hidden layer draw nothing; annotations go.
        let is_form = m.dict(id).is_some_and(|d| d.contains("BBox") || d.is_type("Subtype", "Image"));
        if is_form {
            m.objs.insert(id, Obj::Stream(crate::obj::flate_stream(Dict::new().with("Type", name("XObject")).with("Subtype", name("Form")).with("BBox", crate::obj::nums(&[0.0, 0.0, 1.0, 1.0])), b"")));
        } else {
            for p in m.pages.clone() {
                let Some(list) = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).cloned() else { continue };
                if list.contains(&Obj::Ref(id)) {
                    if let Some(d) = m.dict_mut(p) {
                        d.set("Annots", list.into_iter().filter(|x| *x != Obj::Ref(id)).collect::<Vec<_>>());
                    }
                }
            }
        }
    }
    let root = m.root;
    match only {
        None => {
            if let Some(c) = m.dict_mut(root) {
                c.remove("OCProperties");
            }
        }
        Some(one) => {
            fn without(o: &Obj, one: u32) -> Obj {
                match o {
                    Obj::Array(a) => Obj::Array(a.iter().filter(|x| **x != Obj::Ref(one)).map(|x| without(x, one)).collect()),
                    Obj::Dict(d) => Obj::Dict(Dict(d.0.iter().map(|(k, v)| (k.clone(), without(v, one))).collect())),
                    o => o.clone(),
                }
            }
            if let Some(mut p) = properties(m) {
                let mut d = p.get("D").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
                for k in ["Order", "ON", "OFF", "Locked", "RBGroups", "AS"] {
                    if let Some(x) = d.get(k).map(|o| m.resolve(o).clone()) {
                        d.set(k, without(&x, one));
                    }
                }
                let all = m.rarray(p.get("OCGs")).cloned().unwrap_or_default();
                p.set("OCGs", all.into_iter().filter(|x| *x != Obj::Ref(one)).collect::<Vec<_>>());
                p.set("D", d);
                put(m, p);
            }
        }
    }
    Ok(())
}

/// Page content without what hidden layers draw; `None` when nothing changes. What must keep its effect on
/// the rest (graphics state, text position) stays; only painting is taken out.
fn strip(m: &Model, data: &[u8], res: &Dict, vis: &HashMap<u32, bool>, unmark: bool) -> Option<Vec<u8>> {
    if !data.windows(3).any(|w| w == b"/OC") {
        return None;
    }
    let props = res.get("Properties").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let mut out = Vec::new();
    // For every open marked part: (is a layer, hidden).
    let mut open: Vec<(bool, bool)> = Vec::new();
    for mut i in cstream::parse(data) {
        let hidden = open.iter().any(|o| o.1);
        match i.op.as_str() {
            "BDC" | "BMC" => {
                let layer = matches!(i.args.first(), Some(Obj::Name(n)) if n == b"OC");
                let hide = layer
                    && match i.args.get(1) {
                        Some(Obj::Name(n)) => props.0.iter().find(|(k, _)| k == n).is_some_and(|(_, o)| !shown(m, o, vis)),
                        _ => false,
                    };
                open.push((layer, hide));
                if layer && (unmark || hide) {
                    continue;
                }
            }
            "EMC" => {
                if let Some((layer, hide)) = open.pop() {
                    if layer && (unmark || hide) {
                        continue;
                    }
                }
            }
            "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" if hidden => {
                i.args.clear();
                i.op = "n".into();
            }
            "Do" | "sh" | "BI" if hidden => continue,
            "Tj" | "TJ" | "'" | "\"" if hidden => continue,
            _ => {}
        }
        out.push(i);
    }
    Some(cstream::serialize(&out))
}
