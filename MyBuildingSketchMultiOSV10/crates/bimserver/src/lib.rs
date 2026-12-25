//! Several people on one building. The server keeps the present state of each room and brings
//! together what comes in: every change is sent with the state it started from, so that work on
//! different things never gets in each other's way. Nothing is sent anywhere else.
//!
//! `POST /live/{room}/open|push|wait` with JSON; `wait` answers when something is new (or after a while).
pub mod http;
use bimcore::{merge, model::Doc};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// How many past states are kept for people who lag behind.
const PAST: usize = 40;
const GONE: Duration = Duration::from_secs(60);

struct Person {
    name: String,
    /// What they look at: the level and the chosen elements.
    at: Value,
    seen: Instant,
}

struct Room {
    key: String,
    rev: u64,
    doc: Arc<Doc>,
    text: Arc<String>,
    past: VecDeque<(u64, Arc<Doc>)>,
    people: BTreeMap<String, Person>,
    /// Counts changes of who is there and what they look at.
    stir: u64,
}

#[derive(Default)]
pub struct Hub {
    rooms: Mutex<HashMap<String, Room>>,
    bell: Condvar,
    /// Where rooms are kept between runs; none: only in memory.
    pub folder: Option<PathBuf>,
}

pub type Answer = Result<Value, (u16, String)>;
fn no(code: u16, why: &str) -> (u16, String) {
    (code, why.into())
}

impl Hub {
    pub fn new(folder: Option<PathBuf>) -> Hub {
        Hub { folder, ..Default::default() }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Room>> {
        self.rooms.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn file(&self, room: &str) -> Option<PathBuf> {
        self.folder.as_ref().map(|f| f.join(format!("{room}.json")))
    }

    /// Room names are file names: letters, digits, - and _.
    pub fn call(&self, room: &str, what: &str, q: &Value) -> Answer {
        if room.is_empty() || room.len() > 64 || !room.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(no(400, "a room has letters and digits"));
        }
        let text = |k: &str| q[k].as_str().unwrap_or("");
        let (key, who) = (text("key"), text("id"));
        if key.len() < 4 || who.is_empty() || who.len() > 64 {
            return Err(no(400, "a key of four letters or more is needed"));
        }
        match what {
            "open" => self.open(room, key, who, q),
            "push" => self.push(room, key, who, q),
            "wait" => self.wait(room, key, who, q),
            "leave" => {
                let mut all = self.lock();
                let r = enter(&mut all, room, key)?;
                r.people.remove(who);
                r.stir += 1;
                drop(all);
                self.bell.notify_all();
                Ok(json!({}))
            }
            _ => Err(no(404, "unknown call")),
        }
    }

    fn open(&self, room: &str, key: &str, who: &str, q: &Value) -> Answer {
        let mut all = self.lock();
        // Somebody who starts a room with a building must not land in another one.
        if q["new"] == true && (all.contains_key(room) || self.file(room).is_some_and(|f| f.exists())) {
            return Err(no(403, "there is a room of this name already"));
        }
        if !all.contains_key(room) {
            // Kept from an earlier run, or new with the building that was sent.
            let kept = self.file(room).and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str::<Value>(&t).ok());
            let (k, rev, text) = match &kept {
                Some(v) => (v["key"].as_str().unwrap_or("").to_string(), v["rev"].as_u64().unwrap_or(1), v["text"].as_str().unwrap_or("").to_string()),
                None => (key.to_string(), 1, q["text"].as_str().ok_or_else(|| no(404, "there is no such room"))?.to_string()),
            };
            let doc = Arc::new(Doc::parse(&text).map_err(|e| no(400, &e))?);
            let text = Arc::new(doc.to_json());
            all.insert(room.into(), Room { key: k, rev, doc: doc.clone(), text, past: VecDeque::from([(rev, doc)]), people: BTreeMap::new(), stir: 0 });
        }
        let r = enter(&mut all, room, key)?;
        meet(r, who, q);
        let out = json!({ "rev": r.rev, "text": *r.text, "stir": r.stir, "people": people(r, who) });
        self.keep(room, r);
        drop(all);
        self.bell.notify_all();
        Ok(out)
    }

    /// `text` started from revision `rev`. The answer holds the whole building if it is not what was sent.
    fn push(&self, room: &str, key: &str, who: &str, q: &Value) -> Answer {
        let mine = Doc::parse(q["text"].as_str().unwrap_or("")).map_err(|e| no(400, &e))?;
        let from = q["rev"].as_u64().unwrap_or(0);
        let mut all = self.lock();
        let r = enter(&mut all, room, key)?;
        meet(r, who, q);
        let base = r.past.iter().find(|p| p.0 == from).map(|p| p.1.clone()).ok_or_else(|| no(409, "too far behind: open the room again"))?;
        let (doc, both) = if from == r.rev { (mine, vec![]) } else { merge::merge(&base, &mine, &r.doc).map_err(|e| no(400, &e))? };
        let same = from == r.rev;
        if doc != *r.doc {
            r.rev += 1;
            r.doc = Arc::new(doc);
            r.text = Arc::new(r.doc.to_json());
            r.past.push_back((r.rev, r.doc.clone()));
            if r.past.len() > PAST {
                r.past.pop_front();
            }
            self.keep(room, r);
        }
        let out = json!({ "rev": r.rev, "text": if same { Value::Null } else { json!(*r.text) }, "both": both, "stir": r.stir });
        drop(all);
        self.bell.notify_all();
        Ok(out)
    }

    fn wait(&self, room: &str, key: &str, who: &str, q: &Value) -> Answer {
        let (rev, stir) = (q["rev"].as_u64().unwrap_or(0), q["stir"].as_u64().unwrap_or(0));
        let end = Instant::now() + Duration::from_millis(q["most"].as_u64().unwrap_or(20_000).min(25_000));
        let mut all = self.lock();
        meet(enter(&mut all, room, key)?, who, q);
        self.bell.notify_all();
        loop {
            let r = enter(&mut all, room, key)?;
            let old = r.people.len();
            r.people.retain(|_, p| p.seen.elapsed() < GONE);
            r.stir += u64::from(r.people.len() != old);
            // Those one was told about already are not news: `stir` counts what others did.
            let left = end.saturating_duration_since(Instant::now());
            if r.rev != rev || r.stir != stir && news(r, who, q) || left.is_zero() {
                return Ok(json!({ "rev": r.rev, "text": if r.rev != rev { json!(*r.text) } else { Value::Null }, "stir": r.stir, "people": people(r, who) }));
            }
            all = self.bell.wait_timeout(all, left).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    fn keep(&self, room: &str, r: &Room) {
        let Some(f) = self.file(room) else { return };
        let part = f.with_extension("part");
        // Written beside and then renamed: a crash leaves the old state.
        let done = std::fs::write(&part, json!({ "key": r.key, "rev": r.rev, "text": *r.text }).to_string()).and_then(|_| std::fs::rename(&part, &f));
        if let Err(e) = done {
            eprintln!("{}: {e}", f.display());
        }
    }
}

fn enter<'a>(all: &'a mut HashMap<String, Room>, room: &str, key: &str) -> Result<&'a mut Room, (u16, String)> {
    let r = all.get_mut(room).ok_or_else(|| no(404, "there is no such room"))?;
    // Every byte is looked at, so that the time says nothing about the key.
    let same = r.key.len() == key.len() && r.key.bytes().zip(key.bytes()).fold(0, |d, (a, b)| d | (a ^ b)) == 0;
    if same { Ok(r) } else { Err(no(403, "the key is wrong")) }
}

/// Notes that somebody is there and what they look at.
fn meet(r: &mut Room, who: &str, q: &Value) {
    let name: String = q["name"].as_str().unwrap_or("").chars().take(40).collect();
    let at = q["at"].clone();
    let same = r.people.get(who).is_some_and(|p| p.name == name && p.at == at);
    r.stir += u64::from(!same);
    r.people.insert(who.into(), Person { name, at, seen: Instant::now() });
}
fn people(r: &Room, but: &str) -> Value {
    r.people.iter().filter(|p| p.0 != but).map(|(id, p)| json!({ "id": id, "name": p.name, "at": p.at })).collect()
}
fn news(r: &Room, who: &str, q: &Value) -> bool {
    q["people"] != people(r, who)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bimcore::{edit::Session, geom::p2, model::Elem};

    fn wall(y: f64) -> Elem {
        Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(0., y), p2(5000., y)], ..Default::default() }
    }

    #[test]
    fn two_people_change_one_building() {
        let hub = Arc::new(Hub::default());
        let mut a = Session::open(Doc::default());
        a.change(|d| Ok(d.add(wall(0.)))).unwrap();
        let ask = |who: &str, what: &str, mut q: Value| { q["key"] = "secret".into(); q["id"] = who.into(); q["name"] = who.into(); hub.call("r1", what, &q) };
        assert_eq!(ask("a", "open", json!({})).unwrap_err().0, 404);
        let base = a.doc.to_json();
        let one = ask("a", "open", json!({ "text": base })).unwrap();
        let two = ask("b", "open", json!({})).unwrap();
        assert_eq!((&two["rev"], &two["people"][0]["name"]), (&one["rev"], &json!("a")));
        assert_eq!(hub.call("r1", "open", &json!({"key": "wrong!", "id": "c"})).unwrap_err().0, 403);
        assert_eq!(hub.call("../x", "open", &json!({"key": "secret", "id": "c"})).unwrap_err().0, 400);
        // Both add a wall with the same number; both stay.
        let mut b = Session::open(Doc::parse(two["text"].as_str().unwrap()).unwrap());
        a.change(|d| Ok(d.add(wall(2000.)))).unwrap();
        b.change(|d| Ok(d.add(wall(4000.)))).unwrap();
        let waiting = { let hub = hub.clone(); let q = json!({"key": "secret", "id": "a", "name": "a", "rev": 1, "stir": one["stir"], "people": [], "most": 5000}); std::thread::spawn(move || hub.call("r1", "wait", &q).unwrap()) };
        let p = ask("a", "push", json!({ "rev": 1, "text": a.doc.to_json() })).unwrap();
        assert!(p["text"].is_null() && p["rev"] == 2);
        waiting.join().unwrap();
        let p = ask("b", "push", json!({ "rev": 1, "text": b.doc.to_json() })).unwrap();
        let all = Doc::parse(p["text"].as_str().unwrap()).unwrap();
        assert_eq!((all.elems.len(), &p["rev"]), (3, &json!(3)));
        // The other one hears of it.
        let w = ask("a", "wait", json!({ "rev": 2, "stir": 0, "most": 5000 })).unwrap();
        assert_eq!(Doc::parse(w["text"].as_str().unwrap()).unwrap().elems.len(), 3);
        // Nothing new: it waits, then answers without the building.
        let w = ask("a", "wait", json!({ "rev": 3, "stir": w["stir"], "people": w["people"], "most": 60 })).unwrap();
        assert!(w["text"].is_null());
        ask("b", "leave", json!({})).unwrap();
        assert_eq!(ask("a", "wait", json!({ "rev": 3, "stir": 0, "people": w["people"], "most": 5000 })).unwrap()["people"], json!([]));
    }

    #[test]
    fn rooms_outlive_the_server() {
        let folder = std::env::temp_dir().join(format!("bimserver-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let q = json!({ "key": "secret", "id": "a", "name": "a", "text": Doc::default().to_json() });
        Hub::new(Some(folder.clone())).call("kept", "open", &q).unwrap();
        let again = Hub::new(Some(folder.clone()));
        assert_eq!(again.call("kept", "open", &json!({ "key": "other", "id": "a" })).unwrap_err().0, 403);
        assert_eq!(again.call("kept", "open", &json!({ "key": "secret", "id": "a" })).unwrap()["rev"], 1);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
