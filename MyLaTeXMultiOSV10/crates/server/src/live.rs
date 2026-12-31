//! Writing together. The server holds the text of every file that is open somewhere, puts the changes in one
//! order and passes them on; the page works its own changes over those it did not know yet. A change is what the
//! editor calls a change set: `[n, [deleted, "line", "line"], n …]`, counted in UTF-16 units.
use crate::keep::{chance, Role};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tokio::sync::mpsc::UnboundedSender;

pub struct Conn { pub user: String, pub name: String, pub tx: UnboundedSender<String>, pub projects: HashSet<String> }
pub struct Doc { text: Vec<u16>, crlf: bool, epoch: String, /// The number of the first change still kept.
    base: usize, updates: Vec<Value>, subs: HashSet<u64>, dirty: bool }
type Key = (String, String);
#[derive(Default)]
pub struct Live { conns: Mutex<HashMap<u64, Conn>>, docs: Mutex<HashMap<Key, Doc>> }
const KEPT: usize = 4000;

fn units(s: &str) -> Vec<u16> { s.encode_utf16().collect() }
/// The text after a change set.
pub fn apply(text: &[u16], set: &Value) -> Option<Vec<u16>> {
    let (mut out, mut at) = (Vec::with_capacity(text.len() + 16), 0usize);
    for part in set.as_array()? {
        if let Some(n) = part.as_u64() { let to = at.checked_add(n as usize)?; out.extend_from_slice(text.get(at..to)?); at = to; continue }
        let p = part.as_array()?; at = at.checked_add(p.first()?.as_u64()? as usize)?;
        for (i, l) in p[1..].iter().enumerate() { if i > 0 { out.push(10) } let l = l.as_str()?; if l.contains(['\n', '\r']) { return None } out.extend(l.encode_utf16()) }
    }
    (at == text.len()).then_some(out)
}
/// One change set from one text to another.
pub fn between(a: &[u16], b: &[u16]) -> Value {
    let mut i = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    // Never between the halves of a letter.
    if i > 0 && (0xD800..0xDC00).contains(&a[i - 1]) { i -= 1 }
    let mut j = a[i..].iter().rev().zip(b[i..].iter().rev()).take_while(|(x, y)| x == y).count();
    if j > 0 && (0xDC00..0xE000).contains(&a[a.len() - j]) { j -= 1 }
    let mut set = vec![]; if i > 0 { set.push(json!(i)) }
    let mut p = vec![json!(a.len() - i - j)]; let new = String::from_utf16_lossy(&b[i..b.len() - j]);
    if !new.is_empty() { p.extend(new.split('\n').map(|l| json!(l))) }
    set.push(json!(p)); if j > 0 { set.push(json!(j)) }
    json!(set)
}

impl Live {
    pub fn join(&self, id: u64, c: Conn) { self.lock().insert(id, c); }
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, Conn>> { self.conns.lock().unwrap_or_else(|e| e.into_inner()) }
    fn docs(&self) -> std::sync::MutexGuard<'_, HashMap<Key, Doc>> { self.docs.lock().unwrap_or_else(|e| e.into_inner()) }
    pub fn to(&self, id: u64, user: &str, v: &Value) { if let Some(c) = self.lock().get(&id).filter(|c| c.user == user) { let _ = c.tx.send(v.to_string()); } }
    pub fn all(&self, project: &str, v: &Value, but: Option<u64>) { let s = v.to_string(); for (id, c) in self.lock().iter() { if c.projects.contains(project) && Some(*id) != but { let _ = c.tx.send(s.clone()); } } }
    pub fn enter(&self, id: u64, project: &str) { if let Some(c) = self.lock().get_mut(&id) { c.projects.insert(project.into()); } self.people(project) }
    fn people(&self, project: &str) {
        let list: Vec<Value> = self.lock().iter().filter(|c| c.1.projects.contains(project)).map(|(id, c)| json!({ "id": id, "user": c.user, "name": c.name })).collect();
        self.all(project, &json!({ "t": "here", "p": project, "people": list }), None);
    }
    /// → texts nobody has open any more and that must be written: [(project, path, text)]
    pub fn leave(&self, id: u64, project: Option<&str>) -> Vec<(String, String, String)> {
        let gone: Vec<String> = { let mut c = self.lock(); match project { Some(p) => { if let Some(c) = c.get_mut(&id) { c.projects.remove(p); } vec![p.into()] } None => c.remove(&id).map(|c| c.projects.into_iter().collect()).unwrap_or_default() } };
        let mut out = vec![];
        { let mut d = self.docs(); let keys: Vec<Key> = d.keys().filter(|k| gone.contains(&k.0)).cloned().collect(); for k in keys { out.extend(Self::off(&mut d, id, &k)) } }
        for p in &gone { self.all(p, &json!({ "t": "cursor", "p": p, "who": id }), None); self.people(p) }
        out
    }
    fn off(d: &mut HashMap<Key, Doc>, id: u64, k: &Key) -> Option<(String, String, String)> {
        let doc = d.get_mut(k)?; doc.subs.remove(&id);
        if !doc.subs.is_empty() { return None }
        let doc = d.remove(k)?; doc.dirty.then(|| (k.0.clone(), k.1.clone(), doc.out()))
    }
    pub fn close(&self, id: u64, project: &str, path: &str) -> Option<(String, String, String)> { Self::off(&mut self.docs(), id, &(project.into(), path.into())) }
    /// Someone opens a file; `read` brings it in when nobody has. With the state it had before (after a broken
    /// connection) only what is missing is told.
    pub fn open(&self, id: u64, project: &str, path: &str, epoch: &str, version: usize, read: impl FnOnce() -> Option<Vec<u8>>) -> Value {
        let mut d = self.docs(); let k = (project.to_string(), path.to_string());
        if !d.contains_key(&k) {
            let Some(b) = read() else { return json!({ "t": "gone", "p": project, "path": path }) };
            let s = String::from_utf8_lossy(&b); let s = s.strip_prefix('\u{feff}').unwrap_or(&s); let crlf = s.contains("\r\n");
            d.insert(k.clone(), Doc { text: units(&s.replace("\r\n", "\n").replace('\r', "\n")), crlf, epoch: chance(8), base: 0, updates: vec![], subs: HashSet::new(), dirty: false });
        }
        let doc = d.get_mut(&k).expect("just put in"); doc.subs.insert(id);
        if doc.epoch == epoch && version >= doc.base && version <= doc.version() { return doc.news(project, path, version) }
        doc.whole(project, path)
    }
    /// Changes made to version `version`. Old ones are answered with what was missed.
    pub fn push(&self, id: u64, project: &str, path: &str, epoch: &str, version: usize, updates: &[Value]) -> Option<Value> {
        let mut d = self.docs(); let Some(doc) = d.get_mut(&(project.to_string(), path.to_string())).filter(|d| d.subs.contains(&id)) else { return Some(json!({ "t": "again", "p": project, "path": path })) };
        if doc.epoch != epoch || version < doc.base || version > doc.version() { return Some(doc.whole(project, path)) }
        if version != doc.version() { return Some(doc.news(project, path, version)) }
        let mut text = doc.text.clone();
        for u in updates { match apply(&text, &u["changes"]) { Some(t) if t.len() < 8 << 20 => text = t, _ => return Some(doc.whole(project, path)) } }
        doc.text = text; doc.dirty = true; doc.updates.extend(updates.iter().map(|u| json!({ "clientID": u["clientID"], "changes": u["changes"] })));
        let v = doc.news(project, path, version); Self::tell(&self.lock(), doc, &v); doc.trim(); None
    }
    fn tell(conns: &HashMap<u64, Conn>, doc: &Doc, v: &Value) { let s = v.to_string(); for i in &doc.subs { if let Some(c) = conns.get(i) { let _ = c.tx.send(s.clone()); } } }
    /// A file that is open was written by other means: everyone sees it as a change. → whether it is open
    pub fn replace(&self, project: &str, path: &str, bytes: &[u8]) -> bool {
        let mut d = self.docs(); let Some(doc) = d.get_mut(&(project.to_string(), path.to_string())) else { return false };
        let new = units(&String::from_utf8_lossy(bytes).trim_start_matches('\u{feff}').replace("\r\n", "\n")); if new == doc.text { return true }
        let v = doc.version(); doc.updates.push(json!({ "clientID": "server", "changes": between(&doc.text, &new) })); doc.text = new; doc.dirty = true;
        let n = doc.news(project, path, v); Self::tell(&self.lock(), doc, &n); doc.trim(); true
    }
    /// What is not on the disk yet, of one project or of all.
    pub fn unwritten(&self, project: Option<&str>) -> Vec<(String, String, String)> { self.docs().iter_mut().filter(|(k, d)| d.dirty && project.is_none_or(|p| p == k.0)).map(|(k, d)| { d.dirty = false; (k.0.clone(), k.1.clone(), d.out()) }).collect() }
    /// A file or folder has gone or has another name: who has it open is told, and opens it again under that name.
    pub fn moved(&self, project: &str, path: &str, to: Option<&str>) {
        let under = format!("{path}/"); let mut d = self.docs();
        let keys: Vec<Key> = d.keys().filter(|k| k.0 == project && (k.1 == path || k.1.starts_with(&under))).cloned().collect();
        for k in keys { let Some(doc) = d.remove(&k) else { continue }; let v = match to { Some(t) => json!({ "t": "moved", "p": project, "path": k.1, "to": format!("{t}{}", &k.1[path.len()..]) }), None => json!({ "t": "gone", "p": project, "path": k.1 }) }; Self::tell(&self.lock(), &doc, &v) }
    }
    /// Those who may not see a project any more are shown out.
    pub fn recheck(&self, project: &str, role: impl Fn(&str) -> Option<Role>) {
        let out: Vec<u64> = self.lock().iter().filter(|(_, c)| c.projects.contains(project) && role(&c.user).is_none()).map(|(i, _)| *i).collect();
        for i in out { if let Some(c) = self.lock().get(&i) { let _ = c.tx.send(json!({ "t": "out", "p": project }).to_string()); } self.leave(i, Some(project)); }
        self.all(project, &json!({ "t": "share", "p": project }), None);
    }
}
impl Doc {
    fn version(&self) -> usize { self.base + self.updates.len() }
    fn out(&self) -> String { let s = String::from_utf16_lossy(&self.text); if self.crlf { s.replace('\n', "\r\n") } else { s } }
    fn whole(&self, p: &str, path: &str) -> Value { json!({ "t": "doc", "p": p, "path": path, "epoch": self.epoch, "version": self.version(), "text": String::from_utf16_lossy(&self.text) }) }
    fn news(&self, p: &str, path: &str, from: usize) -> Value { json!({ "t": "updates", "p": p, "path": path, "epoch": self.epoch, "from": from, "updates": self.updates[from - self.base..] }) }
    fn trim(&mut self) { if self.updates.len() > KEPT { let n = KEPT / 2; self.updates.drain(..n); self.base += n } }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn conn(l: &Live, id: u64) -> tokio::sync::mpsc::UnboundedReceiver<String> { let (tx, rx) = tokio::sync::mpsc::unbounded_channel(); l.join(id, Conn { user: format!("u{id}"), name: "n".into(), tx, projects: HashSet::new() }); l.enter(id, "p"); rx }
    fn last(rx: &mut tokio::sync::mpsc::UnboundedReceiver<String>) -> Value { let mut v = Value::Null; while let Ok(s) = rx.try_recv() { v = serde_json::from_str(&s).unwrap() } v }
    #[test]
    fn change_sets() {
        let t = units("가나다\nabc"); let u = |v: &[u16]| String::from_utf16_lossy(v);
        assert_eq!(u(&apply(&t, &json!([1, [1, "x", "y"], 5])).unwrap()), "가x\ny다\nabc");
        for bad in [json!([1]), json!([99]), json!([[8]]), json!(3), json!([7, [0, "a\nb"]])] { assert!(apply(&t, &bad).is_none(), "{bad}") }
        for (a, b) in [("abc", "abxc"), ("", "a\nb"), ("aaa", "aa"), ("x😀y", "x😁y"), ("one two", "one two")] { let (a, b) = (units(a), units(b)); assert_eq!(apply(&a, &between(&a, &b)).unwrap(), b) }
    }
    #[test]
    fn two_write_in_one_text() {
        let l = Live::default(); let (mut a, mut b) = (conn(&l, 1), conn(&l, 2));
        let d = l.open(1, "p", "m.tex", "", 0, || Some(b"one\r\ntwo".to_vec())); assert_eq!(d["text"], "one\ntwo"); let e = d["epoch"].as_str().unwrap().to_string();
        l.open(2, "p", "m.tex", "", 0, || panic!("it is open"));
        assert!(l.push(1, "p", "m.tex", &e, 0, &[json!({ "clientID": "a", "changes": [3, [0, "!"], 4] })]).is_none());
        assert_eq!(last(&mut b)["updates"][0]["clientID"], "a"); last(&mut a);
        let late = l.push(2, "p", "m.tex", &e, 0, &[json!({ "clientID": "b", "changes": [[0, "x"], 7] })]).unwrap(); assert_eq!((late["t"].as_str(), late["from"].as_u64()), (Some("updates"), Some(0)));
        assert!(l.push(2, "p", "m.tex", &e, 1, &[json!({ "clientID": "b", "changes": [[0, "x"], 8] })]).is_none());
        assert!(l.replace("p", "m.tex", b"xone!\ntwo three")); assert_eq!(last(&mut a)["updates"][0]["clientID"], "server");
        assert_eq!(l.unwritten(None), vec![("p".into(), "m.tex".into(), "xone!\r\ntwo three".into())]); assert!(l.unwritten(None).is_empty());
        assert_eq!(l.open(1, "p", "m.tex", &e, 2, || None)["updates"].as_array().unwrap().len(), 1);
        l.moved("p", "m.tex", Some("n.tex")); assert_eq!(last(&mut b)["to"], "n.tex");
        assert_eq!(l.push(2, "p", "m.tex", &e, 3, &[]).unwrap()["t"], "again");
    }
}
