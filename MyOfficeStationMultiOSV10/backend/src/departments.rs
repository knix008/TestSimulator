//! Departments: a tree of any depth, as every company has its own. A person carries the whole way to
//! theirs as text ("Head office/Laboratory/Team 1"), so that files, directories and searches work
//! with it as it is; the tree holds the order, the kind of each level and a code.
use crate::api::t;
use crate::db::{self, Db};
use crate::{fail, params, push, Fail, Station};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

const DEEPEST: usize = 12;
const LONGEST: usize = 240;

/// The names of a way, clean: "a / b//c" is a, b, c.
fn parts(path: &str) -> Vec<String> {
    let mut out: Vec<String> = path.split(['/', '\\']).map(|p| push::safe(p).chars().take(60).collect::<String>().trim().to_string()).filter(|p| !p.is_empty()).take(DEEPEST).collect();
    while out.join("/").chars().count() > LONGEST { out.pop(); }
    out
}

/// `path` is that department or below it.
pub(crate) fn under(path: &str, top: &str) -> bool { path.strip_prefix(top).is_some_and(|r| r.is_empty() || r.starts_with('/')) }

struct Tree { by: HashMap<i64, Value> }
impl Tree {
    fn read(c: &Db) -> Result<Tree, Fail> { Ok(Tree { by: db::rows(c, "SELECT id, parent, name, kind, code, place FROM departments ORDER BY place, name, id", ())?.into_iter().map(|d| (d["id"].as_i64().unwrap_or(0), d)).collect() }) }
    fn path(&self, id: i64) -> String {
        let (mut out, mut at) = (vec![], id);
        while let Some(d) = self.by.get(&at) { out.push(t(d, "name")); at = d["parent"].as_i64().unwrap_or(0); if out.len() > DEEPEST { break } }
        out.reverse();
        out.join("/")
    }
    fn child(&self, parent: i64, name: &str) -> Option<i64> { self.by.iter().find(|(_, d)| d["parent"] == parent && t(d, "name") == name).map(|x| *x.0) }
    fn below(&self, id: i64) -> usize { self.by.iter().filter(|(_, d)| d["parent"] == id).map(|(i, _)| 1 + self.below(*i)).max().unwrap_or(0) }
}

impl Station {
    pub(crate) fn departments(&self, c: &Db) -> Result<Value, Fail> {
        let tree = Tree::read(c)?;
        let mut counts: HashMap<String, i64> = HashMap::new();
        for r in db::rows(c, "SELECT department, count(*) AS n FROM people WHERE visitor IS NULL GROUP BY department", ())? { counts.insert(t(&r, "department").into(), r["n"].as_i64().unwrap_or(0)); }
        let mut all: Vec<(Vec<(i64, String)>, Value)> = tree.by.iter().map(|(id, d)| {
            let path = tree.path(*id);
            let total: i64 = counts.iter().filter(|(p, _)| under(p, &path)).map(|x| x.1).sum();
            // In the order they are shown: each below its parent.
            let (mut way, mut at) = (vec![], *id);
            while let Some(x) = tree.by.get(&at) { way.push((x["place"].as_i64().unwrap_or(0), t(x, "name").to_string())); at = x["parent"].as_i64().unwrap_or(0); if way.len() > DEEPEST { break } }
            way.reverse();
            (way, json!({ "id": id, "parent": d["parent"], "name": d["name"], "kind": d["kind"], "code": d["code"], "place": d["place"], "path": path, "people": counts.get(&path).copied().unwrap_or(0), "total": total }))
        }).collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(all.into_iter().map(|x| x.1).collect())
    }

    /// The way as it is kept; what is missing of it is made. `known`: ways seen before in one go.
    pub(crate) fn department(&self, c: &Db, path: &str, known: &mut HashSet<String>) -> Result<String, Fail> {
        let all = parts(path);
        let way = all.join("/");
        if way.is_empty() || known.contains(&way) { return Ok(way) }
        let mut parent = 0;
        for name in &all {
            let found = db::rows(c, "SELECT id, name FROM departments WHERE parent = ?1", [parent])?.iter().find(|d| t(d, "name") == name).and_then(|d| d["id"].as_i64());
            parent = match found {
                Some(id) => id,
                None => { let id = c.next("departments")?; c.execute("INSERT INTO departments (id, parent, name, kind, code, place) VALUES (?1, ?2, ?3, '', '', 0)", params![id, parent, name])?; id }
            };
        }
        known.insert(way.clone());
        Ok(way)
    }
    /// People from before there was a tree, and from a file put beside it.
    pub(crate) fn departments_open(&self, c: &Db) -> Result<(), Fail> {
        let mut known = HashSet::new();
        for r in db::rows(c, "SELECT DISTINCT department FROM people WHERE department <> ''", ())? {
            let (old, new) = (t(&r, "department"), self.department(c, t(&r, "department"), &mut known)?);
            if old != new { c.execute("UPDATE people SET department = ?2 WHERE department = ?1", params![old, new])?; }
        }
        Ok(())
    }

    pub(crate) fn department_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let short = |k: &str, n: usize| push::safe(t(b, k)).chars().take(n).collect::<String>();
        let name = short("name", 60);
        if name.is_empty() || name.contains(['/', '\\']) { return fail(400, "department-name") }
        let r = self.work(|c| {
            let tree = Tree::read(c)?;
            if id > 0 && !tree.by.contains_key(&id) { return fail(404, "missing") }
            let parent = b["parent"].as_i64().unwrap_or_else(|| tree.by.get(&id).and_then(|d| d["parent"].as_i64()).unwrap_or(0));
            if parent != 0 && !tree.by.contains_key(&parent) { return fail(404, "missing") }
            // Not below itself.
            let mut at = parent;
            while at != 0 { if at == id { return fail(409, "department-loop") } at = tree.by.get(&at).and_then(|d| d["parent"].as_i64()).unwrap_or(0); }
            if tree.child(parent, &name).is_some_and(|x| x != id) { return fail(409, "name-taken") }
            let above = tree.path(parent);
            let new = if above.is_empty() { name.clone() } else { format!("{above}/{name}") };
            let depth = new.split('/').count() + if id > 0 { tree.below(id) } else { 0 };
            let longest = if id > 0 { let old = tree.path(id); tree.by.keys().map(|i| tree.path(*i)).filter(|p| under(p, &old)).map(|p| p.chars().count() - old.chars().count()).max().unwrap_or(0) } else { 0 };
            if depth > DEEPEST || new.chars().count() + longest > LONGEST { return fail(400, "department-deep") }
            let place = b["place"].as_i64().unwrap_or_else(|| tree.by.get(&id).and_then(|d| d["place"].as_i64()).unwrap_or(0)).clamp(0, 100_000);
            let id = if id == 0 {
                let id = c.next("departments")?;
                c.execute("INSERT INTO departments (id, parent, name, kind, code, place) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![id, parent, &name, short("kind", 40), short("code", 40), place])?;
                id
            } else {
                self.repath(c, &tree.path(id), &new)?;
                c.execute("UPDATE departments SET parent = ?2, name = ?3, kind = ?4, code = ?5, place = ?6 WHERE id = ?1", params![id, parent, &name, short("kind", 40), short("code", 40), place])?;
                id
            };
            self.note(c, who, "department-saved", &new)?;
            Ok(json!({ "id": id, "path": new }))
        })?;
        self.changed();
        Ok(r)
    }
    /// The people of a department, and of those below it, go along when it moves.
    fn repath(&self, c: &Db, old: &str, new: &str) -> Result<(), Fail> {
        if old == new { return Ok(()) }
        for r in db::rows(c, "SELECT DISTINCT department FROM people WHERE department <> ''", ())? {
            let was = t(&r, "department");
            if under(was, old) { let to = format!("{new}{}", &was[old.len()..]); c.execute("UPDATE people SET department = ?2 WHERE department = ?1", params![was, to.trim_start_matches('/')])?; }
        }
        Ok(())
    }
    /// What it held, departments and people, goes one level up.
    pub(crate) fn department_delete(&self, c: &Db, id: i64, who: &str) -> Result<(), Fail> {
        let tree = Tree::read(c)?;
        let d = tree.by.get(&id).ok_or(Fail(404, "missing".into()))?;
        let parent = d["parent"].as_i64().unwrap_or(0);
        for x in tree.by.values().filter(|x| x["parent"] == id) { if tree.child(parent, t(x, "name")).is_some_and(|o| o != id) { return fail(409, "name-taken") } }
        let path = tree.path(id);
        self.repath(c, &path, &tree.path(parent))?;
        c.execute("UPDATE departments SET parent = ?2 WHERE parent = ?1", params![id, parent])?;
        c.execute("DELETE FROM departments WHERE id = ?1", [id])?;
        self.note(c, who, "department-deleted", &path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ways() {
        assert_eq!(parts(" Head office / Lab//Team 1 /").join("/"), "Head office/Lab/Team 1");
        assert!(under("a/b", "a") && under("a", "a") && !under("ab/c", "a") && !under("a", "a/b"));
        assert_eq!(parts(&"x/".repeat(40)).len(), DEEPEST);
    }
}
