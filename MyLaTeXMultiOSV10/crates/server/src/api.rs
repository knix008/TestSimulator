//! What a page may ask: its account, its projects, and - for a project it belongs to - what the desk does.
use crate::keep::{self, chance, fits, good, hash, now, Keep, Project, Role, User, R};
use crate::live::Live;
use latexcore::util::Args;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use texbuild::desk::{unzip, Desk};

pub struct App {
    pub data: PathBuf, pub desk: Desk, keep: Mutex<Keep>, pub live: Live,
    /// One person on their own computer: no accounts.
    pub local: bool,
    tries: Mutex<HashMap<String, (u32, Instant)>>,
    pub builds: tokio::sync::Semaphore,
}
/// What an answer does to the cookie.
pub enum Cookie { Keep, Set(String), Clear }
pub type Answer = R<(Value, Vec<u8>, Cookie)>;
const LOCAL: &str = "local";

/// Bringing a project in with one of these changes it.
const EDITS: [&str; 7] = ["write", "mkdir", "rename", "remove", "restore", "unzip", "clean"];
const READS: [&str; 15] = ["fonts", "ps_pdf", "files", "read", "time", "find", "versions", "version", "removed", "zip", "result", "engines", "build", "stop", "package_owner"];
const LISTS: [&str; 5] = ["engines", "packages", "package_search", "package_owner", "typeset"];
const ADMIN: [&str; 8] = ["package_install", "package_again", "package_try", "package_remove", "package_add", "package_refresh", "cache", "cache_clear"];

impl App {
    pub fn new(data: &Path, local: bool) -> R<App> {
        std::fs::create_dir_all(data.join("projects")).map_err(|e| format!("{}: {e}", data.display()))?;
        let mut keep = Keep::load(data)?;
        if local && keep.user(LOCAL).is_none() { keep.users.push(User { id: LOCAL.into(), name: "·".into(), hash: String::new(), admin: true, created: now() }); keep.save()? }
        let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
        Ok(App { data: data.into(), desk: Desk::new(&data.join("work"), true), keep: Mutex::new(keep), live: Live::default(), local, tries: Mutex::default(), builds: tokio::sync::Semaphore::new((cores / 2).max(1)) })
    }
    pub fn keep(&self) -> MutexGuard<'_, Keep> { self.keep.lock().unwrap_or_else(|e| e.into_inner()) }
    pub fn who(&self, cookie: Option<&str>) -> Option<User> { let k = self.keep(); if self.local { k.user(LOCAL).cloned() } else { k.signed_in(cookie?).filter(|u| u.id != LOCAL).cloned() } }
    /// The code asked for with the first account, while there is none.
    pub fn first(&self) -> Option<String> { let k = self.keep(); (!self.local && !k.users.iter().any(|u| u.id != LOCAL)).then(|| k.code.clone()) }
    pub fn folder(&self, project: &str) -> PathBuf { self.data.join("projects").join(project) }
    pub fn role(&self, project: &str, user: &str) -> Option<Role> { self.keep().project(project).and_then(|p| p.role(user)) }
    pub fn write_down(&self, list: Vec<(String, String, String)>) {
        for (p, path, text) in list {
            if !self.folder(&p).is_dir() { continue }
            if let Err(e) = self.desk.call("write", &json!({ "root": self.folder(&p), "path": path }), text.as_bytes(), &|_, _| {}) { eprintln!("could not write {p}/{path}: {e}") }
            if let Some(p) = self.keep().project_mut(&p) { p.changed = now() }
        }
    }
    fn slow(&self, who: &str) -> R<()> { let t = self.tries.lock().unwrap_or_else(|e| e.into_inner()); match t.get(who) { Some((n, until)) if *n >= 5 && *until > Instant::now() => Err("too many tries, wait a little".into()), _ => Ok(()) } }
    fn tried(&self, who: &str, ok: bool) { let mut t = self.tries.lock().unwrap_or_else(|e| e.into_inner()); if ok { t.remove(who); return } if t.len() > 10_000 { t.clear() } let e = t.entry(who.into()).or_insert((0, Instant::now())); e.0 += 1; e.1 = Instant::now() + Duration::from_secs(u64::from(e.0).pow(2).min(900)) }

    /// Everything but typesetting that must wait its turn; see main.rs.
    pub fn call(&self, user: Option<&User>, cookie: Option<&str>, method: &str, v: &Value, bytes: &[u8]) -> Answer {
        let val = |v: Value| Ok((v, vec![], Cookie::Keep));
        match method {
            "me" => {
                let first = self.first().is_some();
                return val(json!({ "user": user.map(|u| json!({ "id": u.id, "name": u.name, "admin": u.admin })), "local": self.local, "first": first, "open": self.keep().open, "version": env!("CARGO_PKG_VERSION") }));
            }
            "login" if !self.local => {
                let name = v.s("name").trim().to_lowercase(); self.slow(&name)?;
                let u = self.keep().named(&name).filter(|u| u.id != LOCAL).cloned();
                // As long for a name nobody has.
                let ok = match &u { Some(u) => fits(v.s("password"), &u.hash), None => { let _ = hash(v.s("password")); false } };
                self.tried(&name, ok);
                let Some(u) = u.filter(|_| ok) else { return Err("wrong name or password".into()) };
                let c = self.keep().sign_in(&u.id)?; return Ok((json!({ "id": u.id, "name": u.name, "admin": u.admin }), vec![], Cookie::Set(c)));
            }
            "register" if !self.local => {
                let first = self.first();
                if let Some(code) = &first { self.slow("the code")?; let ok = v.s("code").trim() == code; self.tried("the code", ok); if !ok { return Err("wrong code".into()) } } else if !self.keep().open { return Err("accounts are made by the administrator".into()) }
                let mut k = self.keep(); let u = k.add_user(v.s("name"), v.s("password"), first.is_some())?; let c = k.sign_in(&u.id)?;
                return Ok((json!({ "id": u.id, "name": u.name, "admin": u.admin }), vec![], Cookie::Set(c)));
            }
            _ => {}
        }
        let user = user.ok_or("sign in first")?; let id = v.s("root");
        if ADMIN.contains(&method) { if !user.admin { return Err("only the administrator may do this".into()) } return self.desk_call(user, method, v.clone(), bytes) }
        // A PostScript file of no project comes whole.
        if LISTS.contains(&method) || method == "ps_pdf" && id.is_empty() && !bytes.is_empty() { return self.desk_call(user, method, v.clone(), bytes) }
        if method == "build_stop" || method == "stop" { let mut v = v.clone(); v["op"] = json!(format!("{}.{}", user.id, v.s("op"))); return self.desk_call(user, "stop", v, bytes) }
        let role = |least: Role| -> R<()> { if self.role(id, &user.id).is_some_and(|r| r >= least) { Ok(()) } else if self.role(id, &user.id).is_some() { Err("you may only read this project".into()) } else { Err("there is no such project".into()) } };
        match method {
            "logout" => { if let Some(c) = cookie { let mut k = self.keep(); k.sessions.remove(&keep::digest(c)); k.save()?; } Ok((json!(true), vec![], Cookie::Clear)) }
            "password" => {
                self.slow(&user.id)?; let ok = fits(v.s("old"), &user.hash); self.tried(&user.id, ok); if !ok { return Err("wrong name or password".into()) }
                good(v.s("new"))?; let h = hash(v.s("new"))?; let mut k = self.keep(); if let Some(u) = k.users.iter_mut().find(|u| u.id == user.id) { u.hash = h }
                // Signed in anew everywhere else.
                let mine = cookie.map(keep::digest); k.sessions.retain(|c, s| s.user != user.id || Some(c) == mine.as_ref()); k.save()?; val(json!(true))
            }
            // --- projects
            "projects" => {
                let k = self.keep(); let mut l: Vec<&Project> = k.projects.iter().filter(|p| p.role(&user.id).is_some()).collect(); l.sort_by_key(|p| std::cmp::Reverse(p.changed));
                val(json!(l.iter().map(|p| json!({ "root": p.id, "name": p.name, "role": p.role(&user.id), "owner": k.user(&p.owner).map(|u| &u.name), "changed": p.changed, "people": p.members.len() + 1 })).collect::<Vec<_>>()))
            }
            "project_new" => {
                let name = title(v.s("name"))?; let pid = chance(12); let f = self.folder(&pid); std::fs::create_dir_all(&f).map_err(|e| e.to_string())?;
                if !bytes.is_empty() { if let Err(e) = unzip(bytes, &f, 300 << 20) { let _ = std::fs::remove_dir_all(&f); return Err(e) } }
                self.enter(&pid, &name, &user.id)?; val(json!({ "root": pid, "name": name }))
            }
            "project_copy" => {
                role(Role::View)?; self.write_down(self.live.unwritten(Some(id)));
                let name = title(v.s("name"))?; let pid = chance(12); let z = self.desk.call("zip", &json!({ "root": self.folder(id) }), &[], &|_, _| {})?.1; let to = self.folder(&pid);
                std::fs::create_dir_all(&to).map_err(|e| e.to_string())?; unzip(&z, &to, 300 << 20)?; self.enter(&pid, &name, &user.id)?; val(json!({ "root": pid, "name": name }))
            }
            "project_rename" => { role(Role::Edit)?; let n = title(v.s("name"))?; { let mut k = self.keep(); if let Some(p) = k.project_mut(id) { p.name = n.clone() } k.save()? } self.recheck(id); val(json!(n)) }
            // Its files are put aside, not destroyed: the administrator can bring them back.
            "project_delete" => {
                role(Role::Owner)?; self.write_down(self.live.unwritten(Some(id)));
                { let mut k = self.keep(); k.projects.retain(|p| p.id != id); k.save()? } self.recheck(id);
                let to = self.data.join("deleted"); std::fs::create_dir_all(&to).map_err(|e| e.to_string())?; std::fs::rename(self.folder(id), to.join(format!("{id}-{}", now()))).map_err(|e| e.to_string())?; val(json!(true))
            }
            "project_leave" => { { let mut k = self.keep(); if let Some(p) = k.project_mut(id) { p.members.remove(&user.id); } k.save()? } self.recheck(id); val(json!(true)) }
            "share" => {
                role(Role::View)?; let k = self.keep(); let p = k.project(id).ok_or("there is no such project")?; let edit = p.role(&user.id) >= Some(Role::Edit);
                let mut m = vec![json!({ "id": p.owner, "name": k.user(&p.owner).map(|u| &u.name), "role": "owner" })]; m.extend(p.members.iter().map(|(u, r)| json!({ "id": u, "name": k.user(u).map(|u| &u.name), "role": r })));
                val(json!({ "name": p.name, "role": p.role(&user.id), "members": m, "view": p.view.as_ref().filter(|_| edit), "edit": p.edit.as_ref().filter(|_| edit) }))
            }
            // A link that is made anew no longer lets in who has the old one.
            "share_link" => { role(Role::Owner)?; { let mut k = self.keep(); if let Some(p) = k.project_mut(id) { let t = v.b("on").then(|| chance(24)); if v.s("role") == "edit" { p.edit = t } else { p.view = t } } k.save()? } val(json!(true)) }
            "share_member" => {
                role(Role::Owner)?;
                { let mut k = self.keep(); let who = if v.s("id").is_empty() { k.named(v.s("name")).filter(|u| u.id != LOCAL).map(|u| u.id.clone()).ok_or("nobody has this name")? } else { v.s("id").into() };
                    if who == user.id { return Err("that is you".into()) }
                    if let Some(p) = k.project_mut(id) { match v.s("role") { "edit" => { p.members.insert(who, Role::Edit); } "view" => { p.members.insert(who, Role::View); } _ => { p.members.remove(&who); } } } k.save()? }
                self.recheck(id); val(json!(true))
            }
            "join" => {
                let t = v.s("token"); if t.len() < 20 { return Err("this link is no longer good".into()) }
                let mut k = self.keep(); let p = k.projects.iter_mut().find(|p| p.edit.as_deref() == Some(t) || p.view.as_deref() == Some(t)).ok_or("this link is no longer good")?;
                let r = if p.edit.as_deref() == Some(t) { Role::Edit } else { Role::View };
                if p.role(&user.id).is_none_or(|h| h < r) { p.members.insert(user.id.clone(), r); } let out = json!({ "root": p.id, "name": p.name }); let pid = p.id.clone(); k.save()?; drop(k); self.recheck(&pid); val(out)
            }
            // --- the server
            "users" | "user_add" | "user_remove" | "user_password" | "user_admin" | "server_open" if !user.admin || self.local => Err("only the administrator may do this".into()),
            "users" => { let k = self.keep(); val(json!({ "open": k.open, "users": k.users.iter().filter(|u| u.id != LOCAL).map(|u| json!({ "id": u.id, "name": u.name, "admin": u.admin, "created": u.created, "projects": k.projects.iter().filter(|p| p.owner == u.id).count() })).collect::<Vec<_>>() })) }
            "user_add" => { let u = self.keep().add_user(v.s("name"), v.s("password"), v.b("admin"))?; val(json!(u.id)) }
            "user_password" => { good(v.s("password"))?; let h = hash(v.s("password"))?; let mut k = self.keep(); k.users.iter_mut().find(|u| u.id == v.s("id")).ok_or("nobody has this name")?.hash = h; k.sessions.retain(|_, s| s.user != v.s("id")); k.save()?; val(json!(true)) }
            "user_admin" => { if v.s("id") == user.id { return Err("that is you".into()) } let mut k = self.keep(); if let Some(u) = k.users.iter_mut().find(|u| u.id == v.s("id")) { u.admin = v.b("on") } k.save()?; val(json!(true)) }
            // Their projects go to who removes them, so that nobody's work is lost with an account.
            "user_remove" => {
                let who = v.s("id"); if who == user.id { return Err("that is you".into()) }
                let touched: Vec<String> = { let mut k = self.keep(); let mut t = vec![]; for p in &mut k.projects { if p.role(who).is_some() { t.push(p.id.clone()) } p.members.remove(who); if p.owner == who { p.members.remove(&user.id); p.owner = user.id.clone() } } k.users.retain(|u| u.id != who); k.sessions.retain(|_, s| s.user != who); k.save()?; t };
                for p in touched { self.recheck(&p) } val(json!(true))
            }
            "server_open" => { let mut k = self.keep(); k.open = v.b("on"); k.save()?; val(json!(true)) }
            // --- a project
            m if EDITS.contains(&m) || READS.contains(&m) => { role(if EDITS.contains(&m) { Role::Edit } else { Role::View })?; self.work(user, m, v, bytes) }
            _ => Err(format!("unknown method: {method}")),
        }
    }
    fn work(&self, user: &User, method: &str, v: &Value, bytes: &[u8]) -> Answer {
        let id = v.s("root").to_string(); let path = latexcore::util::tidy(v.s("path"));
        self.write_down(self.live.unwritten(Some(&id)));
        let mut a = v.clone(); a["root"] = json!(self.folder(&id)); if !v.s("op").is_empty() { a["op"] = json!(format!("{}.{}", user.id, v.s("op"))) }
        let told = self.live_tell(user, v);
        let r = self.desk.call(method, &a, bytes, &told)?;
        match method {
            "write" => { self.live.replace(&id, &path, bytes); }
            "rename" => self.live.moved(&id, &path, Some(&latexcore::util::tidy(v.s("to")))),
            "remove" => self.live.moved(&id, &path, None),
            _ => {}
        }
        if method == "build" { self.live.all(&id, &json!({ "t": "built", "p": id, "main": v.s("main"), "by": v.i("live") }), None) }
        if EDITS.contains(&method) && method != "clean" { if let Some(p) = self.keep().project_mut(&id) { p.changed = now() } self.live.all(&id, &json!({ "t": "files", "p": id, "by": v.i("live"), "path": path }), None) }
        Ok((r.0, r.1, Cookie::Keep))
    }
    fn desk_call(&self, user: &User, method: &str, v: Value, bytes: &[u8]) -> Answer { let told = self.live_tell(user, &v); let r = self.desk.call(method, &v, bytes, &told)?; Ok((r.0, r.1, Cookie::Keep)) }
    /// How far long work is goes to the page that asked for it.
    fn live_tell<'a>(&'a self, user: &'a User, v: &Value) -> impl Fn(&str, &str) + Sync + 'a { let (to, op) = (v.i("live").unwrap_or(0) as u64, v.s("op").to_string()); move |_, text| self.live.to(to, &user.id, &json!({ "t": "tell", "op": op, "text": text })) }
    fn enter(&self, pid: &str, name: &str, owner: &str) -> R<()> { let mut k = self.keep(); k.projects.push(Project { id: pid.into(), name: name.into(), owner: owner.into(), created: now(), changed: now(), members: Default::default(), view: None, edit: None }); k.save() }
    fn recheck(&self, id: &str) { self.live.recheck(id, |u| self.role(id, u)) }

    /// A line from a page's open connection. → what it alone is answered
    pub fn heard(&self, conn: u64, user: &User, m: &Value) -> Option<Value> {
        let (p, path) = (m.s("p"), m.s("path")); let role = self.role(p, &user.id);
        let Some(role) = role else { return Some(json!({ "t": "out", "p": p })) };
        let place = || { let t = latexcore::util::tidy(path); (!t.is_empty() && t == path && !t.contains(':')).then_some(t) };
        match m.s("t") {
            "enter" => { self.live.enter(conn, p); None }
            "leave" => { self.write_down(self.live.leave(conn, Some(p))); None }
            "open" => { let path = place()?; Some(self.live.open(conn, p, &path, m.s("epoch"), m.i("version").unwrap_or(0).max(0) as usize, || self.desk.call("read", &json!({ "root": self.folder(p), "path": path }), &[], &|_, _| {}).ok().map(|r| r.1))) }
            "close" => { if let Some(w) = self.live.close(conn, p, path) { self.write_down(vec![w]) } None }
            "push" => {
                if role < Role::Edit { return Some(json!({ "t": "readonly", "p": p, "path": path })) }
                self.live.push(conn, p, path, m.s("epoch"), m.i("version").unwrap_or(-1).try_into().unwrap_or(usize::MAX), m["updates"].as_array()?)
            }
            "cursor" => { self.live.all(p, &json!({ "t": "cursor", "p": p, "path": path, "who": conn, "name": user.name, "at": m.i("at"), "head": m.i("head") }), Some(conn)); None }
            _ => None,
        }
    }
}
fn title(s: &str) -> R<String> { let t = s.trim(); if t.is_empty() || t.chars().count() > 120 || t.chars().any(char::is_control) { Err("bad name".into()) } else { Ok(t.into()) } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn who_may_do_what() {
        let d = tempfile::tempdir().unwrap(); let a = App::new(d.path(), false).unwrap();
        let call = |u: Option<&User>, m: &str, v: Value, b: &[u8]| a.call(u, None, m, &v, b).map(|r| r.0);
        assert!(call(None, "register", json!({ "name": "a", "password": "password1", "code": "x" }), b"").is_err());
        let code = a.first().unwrap(); call(None, "register", json!({ "name": "a", "password": "password1", "code": code }), b"").unwrap();
        let ua = a.keep().named("A").unwrap().clone(); assert!(ua.admin);
        assert!(call(None, "register", json!({ "name": "b", "password": "password1" }), b"").is_err(), "closed");
        call(Some(&ua), "server_open", json!({ "on": true }), b"").unwrap(); call(None, "register", json!({ "name": "b", "password": "password1" }), b"").unwrap();
        let ub = a.keep().named("b").unwrap().clone(); assert!(!ub.admin);
        assert!(call(None, "login", json!({ "name": "b", "password": "nope" }), b"").is_err()); call(None, "login", json!({ "name": "b", "password": "password1" }), b"").unwrap();
        for m in ["projects", "files", "users", "package_install"] { assert!(call(None, m, json!({}), b"").is_err(), "{m}") }
        let p = call(Some(&ua), "project_new", json!({ "name": "논문" }), b"").unwrap()["root"].as_str().unwrap().to_string();
        call(Some(&ua), "write", json!({ "root": p, "path": "m.tex" }), b"hello").unwrap();
        for m in ["files", "read", "write", "zip", "share", "project_delete", "project_copy"] { assert!(call(Some(&ub), m, json!({ "root": p, "path": "m.tex", "name": "x" }), b"").is_err(), "{m}") }
        assert!(call(Some(&ub), "users", json!({}), b"").is_err()); assert!(call(Some(&ub), "package_install", json!({ "name": "x" }), b"").is_err());
        call(Some(&ua), "share_link", json!({ "root": p, "role": "view", "on": true }), b"").unwrap();
        let t = call(Some(&ua), "share", json!({ "root": p }), b"").unwrap()["view"].clone(); call(Some(&ub), "join", json!({ "token": t }), b"").unwrap();
        call(Some(&ub), "read", json!({ "root": p, "path": "m.tex" }), b"").unwrap(); assert!(call(Some(&ub), "write", json!({ "root": p, "path": "m.tex" }), b"x").is_err());
        assert!(call(Some(&ub), "share", json!({ "root": p }), b"").unwrap()["view"].is_null(), "readers do not pass the link on");
        assert_eq!(a.heard(1, &ub, &json!({ "t": "push", "p": p, "path": "m.tex", "updates": [] })).unwrap()["t"], "readonly");
        call(Some(&ua), "share_member", json!({ "root": p, "name": "b", "role": "edit" }), b"").unwrap(); call(Some(&ub), "write", json!({ "root": p, "path": "m.tex" }), b"x").unwrap();
        assert!(call(Some(&ub), "write", json!({ "root": p, "path": "../../server.json" }), b"x").is_err()); assert!(call(Some(&ub), "read", json!({ "root": "../work", "path": "x" }), b"").is_err());
        call(Some(&ua), "share_member", json!({ "root": p, "id": ub.id, "role": "" }), b"").unwrap(); assert!(call(Some(&ub), "read", json!({ "root": p, "path": "m.tex" }), b"").is_err());
        let ps = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 20 20\n0 0 20 20 rectfill showpage\n"; assert!(call(Some(&ub), "ps_pdf", json!({}), ps).is_ok()); assert!(call(Some(&ub), "ps_pdf", json!({ "path": "m.tex" }), b"").is_err()); assert!(call(None, "ps_pdf", json!({}), ps).is_err());
        call(Some(&ua), "project_delete", json!({ "root": p }), b"").unwrap(); assert!(call(Some(&ua), "files", json!({ "root": p }), b"").is_err());
        for _ in 0..5 { let _ = call(None, "login", json!({ "name": "a", "password": "nope" }), b""); } assert!(call(None, "login", json!({ "name": "a", "password": "password1" }), b"").unwrap_err().contains("too many"));
    }
    /// Every method of the server and every word of its open line: one that is added without a line in these tests fails.
    #[test]
    fn accounts_projects_and_the_open_line() {
        let d = tempfile::tempdir().unwrap(); let a = App::new(d.path(), false).unwrap();
        let call = |u: Option<&User>, m: &str, v: Value| a.call(u, None, m, &v, b"").map(|r| r.0); let user = |n: &str| a.keep().named(n).unwrap().clone();
        assert_eq!(call(None, "me", json!({})).unwrap()["first"], true); let code = a.first().unwrap(); call(None, "register", json!({ "name": "boss", "password": "password1", "code": code })).unwrap(); let boss = user("boss");
        assert_eq!(call(Some(&boss), "me", json!({})).unwrap()["user"]["name"], "boss");
        call(Some(&boss), "user_add", json!({ "name": "kim", "password": "password2" })).unwrap(); let kim = user("kim"); assert_eq!(call(Some(&boss), "users", json!({})).unwrap()["users"].as_array().unwrap().len(), 2);
        assert!(call(Some(&kim), "password", json!({ "old": "wrong", "new": "password3" })).is_err()); call(Some(&kim), "password", json!({ "old": "password2", "new": "password3" })).unwrap(); call(None, "login", json!({ "name": "kim", "password": "password3" })).unwrap();
        call(Some(&boss), "user_password", json!({ "id": kim.id, "password": "password4" })).unwrap(); assert!(call(None, "login", json!({ "name": "kim", "password": "password3" })).is_err());
        call(Some(&boss), "user_admin", json!({ "id": kim.id, "on": true })).unwrap(); assert!(user("kim").admin); assert!(call(Some(&boss), "user_admin", json!({ "id": boss.id, "on": false })).is_err()); call(Some(&boss), "user_admin", json!({ "id": kim.id, "on": false })).unwrap(); let kim = user("kim");
        let c = match a.call(None, None, "login", &json!({ "name": "boss", "password": "password1" }), b"").unwrap().2 { Cookie::Set(c) => c, _ => panic!("no cookie") }; let n = a.keep().sessions.len();
        assert!(matches!(a.call(Some(&boss), Some(&c), "logout", &json!({}), b"").unwrap().2, Cookie::Clear)); assert_eq!(a.keep().sessions.len(), n - 1);
        // projects
        let new = |u: &User, n: &str| call(Some(u), "project_new", json!({ "name": n })).unwrap()["root"].as_str().unwrap().to_string(); let p = new(&kim, "Paper"); let own = new(&boss, "Book");
        call(Some(&kim), "project_rename", json!({ "root": p, "name": "Thesis" })).unwrap(); let q = call(Some(&kim), "project_copy", json!({ "root": p, "name": "Copy" })).unwrap()["root"].clone();
        let l = call(Some(&kim), "projects", json!({})).unwrap().to_string(); assert!(l.contains("Thesis") && l.contains("Copy") && !l.contains("Book"), "{l}"); call(Some(&kim), "project_delete", json!({ "root": q })).unwrap();
        call(Some(&boss), "share_member", json!({ "root": own, "name": "kim", "role": "view" })).unwrap(); assert!(call(Some(&kim), "files", json!({ "root": own })).is_ok()); call(Some(&kim), "project_leave", json!({ "root": own })).unwrap(); assert!(call(Some(&kim), "files", json!({ "root": own })).is_err());
        // the open line
        let join = |id: u64, u: &User| { let (tx, rx) = tokio::sync::mpsc::unbounded_channel(); a.live.join(id, crate::live::Conn { user: u.id.clone(), name: u.name.clone(), tx, projects: Default::default() }); rx };
        call(Some(&kim), "share_member", json!({ "root": p, "name": "boss", "role": "edit" })).unwrap(); let (_one, mut two) = (join(1, &kim), join(2, &boss)); let say = |id: u64, u: &User, mut m: Value| { m["p"] = json!(p); m["path"] = json!("m.tex"); a.heard(id, u, &m) };
        a.call(Some(&kim), None, "write", &json!({ "root": p, "path": "m.tex" }), b"one").unwrap(); say(1, &kim, json!({ "t": "enter" })); say(2, &boss, json!({ "t": "enter" }));
        let o = say(1, &kim, json!({ "t": "open" })).unwrap(); assert_eq!(o["text"], "one"); say(2, &boss, json!({ "t": "open" })).unwrap(); while two.try_recv().is_ok() {}
        say(1, &kim, json!({ "t": "cursor", "at": 2, "head": 2 })); assert!(two.try_recv().unwrap().contains("\"cursor\"")); say(1, &kim, json!({ "t": "push", "epoch": o["epoch"], "version": 0, "updates": [{ "clientID": "k", "changes": [3, [0, "!"]] }] })); assert!(two.try_recv().unwrap().contains("updates"));
        a.call(Some(&kim), None, "write", &json!({ "root": p, "path": "n.tex" }), b"n").unwrap(); call(Some(&kim), "rename", json!({ "root": p, "path": "n.tex", "to": "o.tex" })).unwrap(); call(Some(&kim), "remove", json!({ "root": p, "path": "o.tex" })).unwrap(); let mut heard = String::new(); while let Ok(x) = two.try_recv() { heard += &x } assert!(heard.contains("\"files\""), "{heard}");
        say(1, &kim, json!({ "t": "close" })); say(2, &boss, json!({ "t": "leave" })); assert_eq!(a.call(Some(&boss), None, "read", &json!({ "root": p, "path": "m.tex" }), b"").unwrap().1, b"one!");
        // Who goes leaves their projects to who sent them away.
        call(Some(&boss), "user_remove", json!({ "id": kim.id })).unwrap(); assert_eq!(call(Some(&boss), "share", json!({ "root": p })).unwrap()["role"], "owner");
        let (src, tests) = include_str!("api.rs").split_once("#[cfg(test)]").unwrap(); let mut n = 0;
        for l in src.lines().map(str::trim).filter(|l| l.starts_with('"') && l.contains("=>")) { let name = l[1..].split('"').next().unwrap(); n += 1; assert!(tests.contains(&format!("\"{name}\"")), "no test calls {name}") } assert!(n > 25, "{n}");
    }
}
