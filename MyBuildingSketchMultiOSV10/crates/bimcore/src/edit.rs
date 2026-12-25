//! Changing the model. Every change goes through `Session`, which remembers the way back.
use crate::geom::*;
use crate::model::*;
use serde_json::Value;

const KEEP: usize = 200;

/// One way back (or forth again): where it leads and, while others work along, where it starts from.
struct Step {
    to: Doc,
    from: Option<Doc>,
}

#[derive(Default)]
pub struct Session {
    pub doc: Doc,
    undo: Vec<Step>,
    redo: Vec<Step>,
    shared: bool,
}

impl Session {
    pub fn open(doc: Doc) -> Session {
        Session { doc, ..Default::default() }
    }
    /// Runs a change as one step. An error leaves everything as it was.
    pub fn change<T>(&mut self, f: impl FnOnce(&mut Doc) -> Result<T, String>) -> Result<T, String> {
        let before = self.doc.clone();
        match f(&mut self.doc) {
            Ok(v) => {
                // Rules of the project (formulas, locked dimensions) hold after every change.
                if self.doc != before {
                    if let Err(e) = crate::rules::settle(&mut self.doc, Some(&before)) {
                        self.doc = before;
                        return Err(e);
                    }
                    crate::standards::settle(&mut self.doc);
                    crate::roofs::settle(&mut self.doc);
                    self.undo.push(Step { to: before, from: self.shared.then(|| self.doc.clone()) });
                    if self.undo.len() > KEEP {
                        self.undo.remove(0);
                    }
                    self.redo.clear();
                }
                Ok(v)
            }
            Err(e) => {
                self.doc = before;
                Err(e)
            }
        }
    }
    pub fn undo(&mut self) -> bool {
        let Some(s) = self.undo.pop() else { return false };
        let back = self.step(s);
        self.redo.push(back);
        true
    }
    pub fn redo(&mut self) -> bool {
        let Some(s) = self.redo.pop() else { return false };
        let back = self.step(s);
        self.undo.push(back);
        true
    }
    /// Takes a step and answers the one that leads back. What others did in the meantime stays.
    fn step(&mut self, s: Step) -> Step {
        if let Some(from) = s.from {
            if let Ok((d, _)) = crate::merge::merge(&from, &self.doc, &s.to) {
                self.doc = d;
            }
            return Step { to: from, from: Some(s.to) };
        }
        Step { to: std::mem::replace(&mut self.doc, s.to), from: None }
    }
    /// Others work on the same building from now on (or no longer). The way back starts anew.
    pub fn share(&mut self, on: bool) {
        if on != self.shared {
            (self.undo, self.redo) = (vec![], vec![]);
        }
        self.shared = on;
    }
    /// What others changed since `base` comes in without being a step of one's own.
    pub fn absorb(&mut self, base: &Doc, theirs: &Doc) -> Result<Vec<String>, String> {
        let (d, both) = crate::merge::merge(base, &self.doc, theirs)?;
        self.doc = d;
        Ok(both)
    }
    pub fn steps(&self) -> (usize, usize) {
        (self.undo.len(), self.redo.len())
    }
}

/// The groups some elements belong to.
fn groups_of(d: &Doc, ids: &[Id]) -> Vec<Id> {
    let mut g: Vec<Id> = ids.iter().filter_map(|i| d.elems.get(i)?.p.get("group")?.as_u64().map(|g| g as Id)).collect();
    g.sort_unstable();
    g.dedup();
    g
}

/// Every element that shares a group with one of these, and these.
pub fn mates(d: &Doc, ids: &[Id]) -> Vec<Id> {
    let g = groups_of(d, ids);
    d.elems.values().filter(|e| ids.contains(&e.id) || e.p.get("group").and_then(Value::as_u64).is_some_and(|x| g.contains(&(x as Id)))).map(|e| e.id).collect()
}

pub fn group(d: &mut Doc, ids: &[Id]) -> Result<Id, String> {
    if ids.len() < 2 {
        return Err("choose two or more".into());
    }
    let at = bounds(ids.iter().filter_map(|i| d.elems.get(i)).flat_map(|e| e.path.iter().copied())).map_or(p2(0., 0.), |(a, b)| a.lerp(b, 0.5));
    ungroup(d, ids);
    let (id, def) = (d.fresh(), d.fresh());
    d.groups.insert(id, Group { def, at, rot: 0.0 });
    for i in ids {
        if let Some(e) = d.elems.get_mut(i) {
            e.p.insert("group".into(), id.into());
        }
    }
    Ok(id)
}

pub fn ungroup(d: &mut Doc, ids: &[Id]) {
    for g in groups_of(d, ids) {
        d.groups.remove(&g);
        for e in d.elems.values_mut() {
            if e.p.get("group").and_then(Value::as_u64) == Some(g as u64) {
                e.p.remove("group");
            }
        }
    }
}

/// Makes every other copy of a group like this one; answers how many were renewed.
pub fn sync(d: &mut Doc, id: Id) -> Result<usize, String> {
    let from = d.groups.get(&id).cloned().ok_or("this is not a group")?;
    let of = |d: &Doc, g: Id| d.elems.values().filter(|e| e.p.get("group").and_then(Value::as_u64) == Some(g as u64)).map(|e| e.id).collect::<Vec<_>>();
    let lowest = |d: &Doc, ids: &[Id]| ids.iter().filter_map(|i| d.levels.iter().position(|l| Some(l.id) == d.elems.get(i).map(|e| e.level))).min().unwrap_or(0) as i64;
    let mine = of(d, id);
    let others: Vec<(Id, Group)> = d.groups.iter().filter(|g| *g.0 != id && g.1.def == from.def).map(|g| (*g.0, g.1.clone())).collect();
    for (g, to) in &others {
        let old = of(d, *g);
        let by = lowest(d, &old) - lowest(d, &mine);
        d.remove(&old);
        let turn = to.rot - from.rot;
        let made = copy(d, &mine, None, turn, |p| to.at + (p - from.at).rotated(turn.to_radians()));
        // `copy` made a group of its own for them; they belong to the one that was there.
        for n in groups_of(d, &made) {
            d.groups.remove(&n);
        }
        for i in made {
            let level = d.elems.get(&i).and_then(|e| d.levels.iter().position(|l| l.id == e.level)).and_then(|k| d.levels.get((k as i64 + by).max(0) as usize)).map(|l| l.id);
            let e = d.elems.get_mut(&i).unwrap();
            e.level = level.unwrap_or(e.level);
            e.p.insert("group".into(), (*g).into());
        }
        d.groups.insert(*g, to.clone());
    }
    Ok(others.len())
}

/// Moves elements; what hangs in a wall goes along, walls that end at a moved wall's end follow it.
pub fn shift(d: &mut Doc, ids: &[Id], by: P2) {
    let ids = &riders(d, ids)[..];
    for g in groups_of(d, ids) {
        if let Some(g) = d.groups.get_mut(&g) {
            g.at = g.at + by;
        }
    }
    let ends: Vec<(Id, P2)> = ids.iter().filter_map(|i| d.elems.get(i)).filter(|e| e.cat == "wall").flat_map(|e| e.path.iter().map(|p| (e.level, *p)).collect::<Vec<_>>()).collect();
    for (id, e) in &mut d.elems {
        if ids.contains(id) {
            e.path.iter_mut().chain(e.holes.iter_mut().flatten()).for_each(|p| *p = *p + by);
        } else if e.cat == "wall" {
            for p in &mut e.path {
                if ends.iter().any(|(l, q)| *l == e.level && q.dist(*p) < 5.0) {
                    *p = *p + by;
                }
            }
        }
    }
}

/// These elements, and what sits on them with a place of its own (skylights on a roof).
fn riders(d: &Doc, ids: &[Id]) -> Vec<Id> {
    d.elems.values().filter(|e| ids.contains(&e.id) || !e.path.is_empty() && e.host.is_some_and(|h| ids.contains(&h))).map(|e| e.id).collect()
}

/// Copies elements with what sits in them, each point through `place`, to a level (or their own).
/// A copied group is a new copy of the same group.
pub fn copy(d: &mut Doc, ids: &[Id], level: Option<Id>, turn: f64, place: impl Fn(P2) -> P2) -> Vec<Id> {
    let mut made = vec![];
    let o = place(p2(0., 0.));
    let mirrored = (place(p2(1000., 0.)) - o).cross(place(p2(0., 1000.)) - o) < 0.0;
    let mut groups: Vec<(Id, Id)> = vec![];
    for g in groups_of(d, ids) {
        if let (Some(old), false) = (d.groups.get(&g).cloned(), mirrored) {
            let new = d.fresh();
            d.groups.insert(new, Group { def: old.def, at: place(old.at), rot: old.rot + turn });
            groups.push((g, new));
        }
    }
    let regroup = |e: &mut Elem| {
        if let Some(g) = e.p.remove("group").and_then(|g| g.as_u64()).and_then(|g| groups.iter().find(|x| x.0 as u64 == g)) {
            e.p.insert("group".into(), g.1.into());
        }
    };
    for id in ids {
        let Some(mut e) = d.elems.get(id).cloned() else { continue };
        if e.host.is_some_and(|h| ids.contains(&h)) {
            continue;
        }
        e.path.iter_mut().chain(e.holes.iter_mut().flatten()).for_each(|p| *p = place(*p));
        e.p.remove("anchors");
        if let Some(l) = level {
            e.level = l;
        }
        if turn != 0.0 && category(&e.cat).is_some_and(|c| c.3 == "point") {
            let r = d.num(&e, "rot") + turn;
            e.p.insert("rot".into(), r.into());
        }
        if mirrored {
            if let Some(b) = e.p.get("bulge").and_then(Value::as_f64) {
                e.p.insert("bulge".into(), (-b).into());
            }
        }
        regroup(&mut e);
        let kids: Vec<Elem> = d.hosted(*id).cloned().collect();
        let new = d.add(e);
        made.push(new);
        for mut k in kids {
            k.host = Some(new);
            k.path.iter_mut().for_each(|p| *p = place(*p));
            regroup(&mut k);
            made.push(d.add(k));
        }
    }
    made
}

pub fn rotate(d: &mut Doc, ids: &[Id], c: P2, degrees: f64) {
    let ids = &riders(d, ids)[..];
    let turned = |p: P2| c + (p - c).rotated(degrees.to_radians());
    for g in groups_of(d, ids) {
        if let Some(g) = d.groups.get_mut(&g) {
            (g.at, g.rot) = (turned(g.at), g.rot + degrees);
        }
    }
    for id in ids {
        let Some(e) = d.elems.get(id) else { continue };
        let r = d.num(e, "rot") + degrees;
        let point = category(&e.cat).is_some_and(|c| c.3 == "point");
        let e = d.elems.get_mut(id).unwrap();
        e.path.iter_mut().chain(e.holes.iter_mut().flatten()).for_each(|p| *p = turned(*p));
        if point {
            e.p.insert("rot".into(), r.rem_euclid(360.0).into());
        }
    }
}

/// Storeys, floors, a skin and a roof from a mass. `skin`: a wall or curtain wall type.
pub fn from_mass(d: &mut Doc, id: Id, storey: f64, skin: &str) -> Result<usize, String> {
    let m = d.elems.get(&id).filter(|e| e.cat == "mass" && e.path.len() > 2).cloned().ok_or("choose a mass")?;
    let cat = d.ty(skin).filter(|t| matches!(t.cat.as_str(), "wall" | "curtain")).ok_or("the skin has to be a wall")?.cat.clone();
    let (base, h) = (d.base(&m), d.num(&m, "height"));
    let n = (h / storey.clamp(2000.0, 12000.0)).round().max(1.0) as usize;
    let each = h / n as f64;
    let ring = ccw(&m.path);
    let before = d.elems.len();
    let put = |d: &mut Doc, cat: &str, ty: &str, level: Id, path: Vec<P2>, p: Value| d.add(Elem { cat: cat.into(), ty: ty.into(), level, path, p: p.as_object().cloned().unwrap_or_default(), ..Default::default() });
    for i in 0..n {
        let z = base + each * i as f64;
        let level = match d.levels.iter().find(|l| (l.z - z).abs() < 300.0) {
            Some(l) => l.id,
            None => {
                let id = d.fresh();
                let mut name = format!("{}F", i + 1);
                if d.levels.iter().any(|l| l.name == name) {
                    name = format!("{name} +{:.1}", z / 1000.0);
                }
                d.levels.push(Level { id, name, z });
                d.sort_levels();
                id
            }
        };
        let off = z - d.level_z(level);
        put(d, "floor", "f-conc", level, ring.clone(), serde_json::json!({ "offset": off }));
        for k in 0..ring.len() {
            // The outside of a wall lies to the right of a counter-clockwise ring.
            put(d, &cat, skin, level, vec![ring[k], ring[(k + 1) % ring.len()]], serde_json::json!({ "offset": off, "height": each, "flip": true }));
        }
        if i + 1 == n {
            put(d, "roof", "r-flat", level, ring.clone(), serde_json::json!({ "offset": off + each }));
        }
    }
    d.remove(&[id]);
    Ok(d.elems.len() + 1 - before)
}

/// Sets a parameter of elements; null takes it away, so that the type's value shows again.
pub fn set(d: &mut Doc, ids: &[Id], key: &str, value: &Value) -> Result<(), String> {
    if value.as_f64().is_some_and(|v| v.abs() > 1e8) {
        return Err("too big".into());
    }
    if key == "ty" {
        let ty = value.as_str().unwrap_or("");
        for id in ids {
            let e = d.elems.get(id).ok_or("no such element")?;
            let fits = d.ty(ty).is_some_and(|t| t.cat == e.cat) || e.cat == "asset" && (crate::assets::find(ty).is_some() || d.components.iter().any(|c| c.id == ty));
            if !fits {
                return Err(format!("type {ty} does not fit"));
            }
        }
    }
    for id in ids {
        let e = d.elems.get_mut(id).ok_or("no such element")?;
        match (key, value) {
            ("ty", v) => e.ty = v.as_str().unwrap_or("").into(),
            ("level", v) => e.level = v.as_u64().ok_or("not a level")? as Id,
            (k, Value::Null) => {
                e.p.remove(k);
            }
            (k, v) => {
                e.p.insert(k.into(), v.clone());
            }
        }
    }
    Ok(())
}
