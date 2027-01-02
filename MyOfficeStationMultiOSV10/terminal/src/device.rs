//! A terminal made of software. It speaks the protocol over a real connection, keeps the people it
//! is sent, and decides by itself who may enter: also while the server is away.
use crate::journal::{self, Entry, Journal};
use crate::words::{self, Fields};
use crate::local_time;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

/// Events that wait for the server; the oldest go when there are more.
const MOST_EVENTS: usize = 5000;

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Memory {
    pub users: BTreeMap<String, Fields>,
    /// pin → schedule → doors
    rights: BTreeMap<String, BTreeMap<String, u32>>,
    schedules: BTreeMap<String, Fields>,
    /// The numbers a face became; empty for a terminal that does not look at pictures.
    pub faces: BTreeMap<String, Vec<f32>>,
    /// Registered here, not by the server.
    pub own: BTreeSet<String>,
    /// Pictures of people registered here, until the server has them (Base64).
    uploads: BTreeMap<String, String>,
    /// Faces the server asked for: they go without a picture.
    offers: BTreeSet<String>,
    events: VecDeque<String>,
    /// A server approved this terminal: from then on its rights count.
    pub joined: bool,
}

impl Memory {
    /// What has a row of its own in the database, in the order of `store::PARTS`; and the rest.
    pub(crate) fn parts(&self) -> (Vec<BTreeMap<String, serde_json::Value>>, serde_json::Value) {
        use serde_json::json;
        let people = self.users.iter().map(|(p, u)| (p.clone(), json!({ "user": u, "rights": self.rights.get(p), "own": self.own.contains(p) }))).collect();
        let faces = self.faces.iter().map(|(p, f)| (p.clone(), json!(words::print_text(f)))).collect();
        let uploads = self.uploads.iter().map(|(p, u)| (p.clone(), json!(u))).collect();
        // By the number at the end of the line: it grows, and tells one from the other.
        let waiting = self.events.iter().map(|l| (l.rsplit_once("\tindex=").map_or("", |x| x.1.trim()).to_string(), json!(l))).collect();
        (vec![people, faces, uploads, waiting], json!({ "schedules": self.schedules, "joined": self.joined, "offers": self.offers }))
    }
    fn renumber(&mut self, from: &str, to: &str) {
        if let Some(mut u) = self.users.remove(from) { u.insert("pin".into(), to.into()); self.users.insert(to.into(), u); }
        if let Some(f) = self.faces.remove(from) { self.faces.insert(to.into(), f); }
        if let Some(u) = self.uploads.remove(from) { self.uploads.insert(to.into(), u); }
        // Rights that came for the number were the other person's.
        self.rights.remove(from);
        if self.own.remove(from) { self.own.insert(to.into()); }
    }
    pub(crate) fn from_parts(parts: Vec<BTreeMap<String, serde_json::Value>>, rest: serde_json::Value) -> Option<Memory> {
        let mut m: Memory = if rest.is_null() { Memory::default() } else { serde_json::from_value(rest).ok()? };
        let [people, faces, uploads, waiting] = <[_; 4]>::try_from(parts).ok()?;
        for (p, mut v) in people {
            if v["own"] == true { m.own.insert(p.clone()); }
            if !v["rights"].is_null() { m.rights.insert(p.clone(), serde_json::from_value(v["rights"].take()).ok()?); }
            m.users.insert(p, serde_json::from_value(v["user"].take()).ok()?);
        }
        for (p, v) in faces { m.faces.insert(p, words::print_of(v.as_str()?).unwrap_or_default()); }
        for (p, v) in uploads { m.uploads.insert(p, v.as_str()?.into()); }
        let mut lines: Vec<(i64, i64, String)> = waiting.into_iter().filter_map(|(n, v)| { let (a, b) = n.split_once('-')?; Some((a.parse().ok()?, b.parse().ok()?, v.as_str()?.to_string())) }).collect();
        lines.sort();
        m.events = lines.into_iter().map(|l| l.2).collect();
        Some(m)
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Link { Alone, Away, Waiting, On }

type Read = Box<dyn Fn(&[u8]) -> Option<Vec<f32>> + Send + Sync>;
type Save = Box<dyn Fn(&Memory) + Send + Sync>;
/// What a terminal that lasts brings along.
#[derive(Default)]
pub struct Keep {
    pub memory: Memory,
    pub save: Option<Save>,
    /// Makes a face's numbers from a JPEG; None: there is no face.
    pub read: Option<Read>,
    /// Whose certificate counts where the server's address begins with https.
    pub trust: net::client::Trust,
    /// Where it writes down what happens; None: nowhere.
    pub journal: Option<Journal>,
}

impl Keep {
    /// With everything in a database: what was learned, and what happens from now on.
    pub fn stored(s: std::sync::Arc<crate::store::Store>) -> Result<Keep, String> {
        let memory = s.load()?;
        let to = s.clone();
        Ok(Keep { memory, save: Some(Box::new(move |m| if let Err(e) = to.save(m) { eprintln!("terminal.db: {e}") })), journal: Some(Journal(s)), ..Keep::default() })
    }
}

pub struct Device {
    pub sn: String,
    model: String,
    server: Option<String>,
    doors: u32,
    me: Weak<Device>,
    memory: Mutex<Memory>,
    save: Option<Save>,
    read: Option<Read>,
    trust: net::client::Trust,
    journal: Option<Journal>,
    /// The server knows how to give and take many people at once.
    bundles: AtomicBool,
    cookie: Mutex<String>,
    link: Mutex<Link>,
    sending: Mutex<()>,
    count: AtomicU64,
    stop: AtomicBool,
    /// The server has the last word at each entry.
    ask_first: AtomicBool,
    doors_now: Mutex<DoorsNow>,
}
/// How the doors stand, as a terminal's contacts would tell.
#[derive(Default)]
struct DoorsNow { open: BTreeMap<u32, u64>, held: BTreeSet<u32>, alarm: BTreeMap<u32, u8>, turn: u64 }

/// How somebody shows who they are, and what they want.
pub struct Coming<'a> { pub pin: &'a str, pub door: u32, pub method: &'a str, pub card: &'a str, pub floor: u32 }

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

impl Device {
    /// `server`: the address of the server's terminal port; None: it works by itself.
    pub fn new(sn: &str, model: &str, server: Option<&str>, doors: u32, keep: Keep) -> Arc<Device> {
        Arc::new_cyclic(|me| Device {
            sn: sn.into(), model: words::safe(model).replace(',', " "), server: server.map(|s| s.trim_end_matches('/').to_string()), doors, me: me.clone(), memory: Mutex::new(keep.memory), save: keep.save, read: keep.read, trust: keep.trust, journal: keep.journal, bundles: AtomicBool::new(false),
            cookie: Mutex::default(), link: Mutex::new(if server.is_some() { Link::Away } else { Link::Alone }), sending: Mutex::default(), count: AtomicU64::new(1), stop: AtomicBool::new(false), ask_first: AtomicBool::new(false), doors_now: Mutex::default(),
        })
    }
    pub fn end(&self) { self.stop.store(true, Ordering::SeqCst) }
    pub fn link(&self) -> Link { *lock(&self.link) }
    pub fn memory(&self) -> MutexGuard<'_, Memory> { lock(&self.memory) }
    fn saved(&self) { if let Some(f) = &self.save { let m = self.memory().clone(); f(&m) } }
    /// Only the server's rights count once it has approved this terminal.
    fn alone(&self, m: &Memory) -> bool { self.server.is_none() || !m.joined }

    /// Something the administrator did, or that happened to the terminal.
    pub fn record(&self, kind: &str, what: &str, pin: &str, detail: &str) {
        let Some(j) = &self.journal else { return };
        let name = self.memory().users.get(pin).and_then(|u| u.get("name")).cloned().unwrap_or_default();
        j.add(Entry { kind: kind.into(), what: what.into(), pin: pin.into(), name, detail: words::safe(detail).chars().take(200).collect(), ..Entry::default() });
    }
    pub fn journal(&self) -> Option<&Journal> { self.journal.as_ref() }

    fn ask(&self, method: &str, what: &str, body: &str) -> Result<(u16, String), String> { self.ask_for(Duration::from_secs(10), method, what, body) }
    fn ask_for(&self, wait: Duration, method: &str, what: &str, body: &str) -> Result<(u16, String), String> {
        let server = self.server.as_deref().ok_or("no server")?;
        let cookie = format!("token={}", lock(&self.cookie));
        let r = net::client::ask_trusting(method, &format!("{server}/iclock/{what}"), &[("Cookie", &cookie)], body.as_bytes(), wait, &self.trust)?;
        Ok((r.status, r.text()))
    }

    /// Introduces itself; true once the server has approved it.
    pub fn connect(&self) -> Result<bool, String> {
        let sn = &self.sn;
        let hello = || self.ask("GET", &format!("cdata?SN={sn}&options=all&pushver=3.1.2&DeviceType=acc&Bundle=1"), "").map(|x| x.1);
        if !hello()?.starts_with("registry=ok") {
            let (status, _) = self.ask("POST", &format!("registry?SN={sn}"), &format!("DeviceType=acc,~DeviceName={},FirmVer={},PushVersion=3.1.2,LockCount={}", self.model, env!("CARGO_PKG_VERSION"), self.doors))?;
            if status != 200 { return Ok(false) }
        }
        let hello = hello()?;
        let f = hello.lines().filter_map(|l| l.split_once('=')).collect::<BTreeMap<_, _>>();
        let (Some(code), Some(session)) = (f.get("RegistryCode"), f.get("SessionID")) else { return Ok(false) };
        *lock(&self.cookie) = words::token(code, sn, session);
        self.bundles.store(f.get("Bundle") == Some(&"1"), Ordering::SeqCst);
        self.ask_first.store(f.get("AutoServerMode") == Some(&"1"), Ordering::SeqCst);
        Ok(true)
    }

    /// Fetches commands and carries them out; how many there were.
    pub fn poll(&self) -> Result<usize, String> {
        let (status, body) = self.ask("GET", &format!("getrequest?SN={}", self.sn), "")?;
        if status != 200 { return Err(format!("status {status}")) }
        let (mut answer, mut n) = (String::new(), 0);
        for l in body.lines() {
            let Some((id, text)) = l.strip_prefix("C:").and_then(|r| r.split_once(':')) else { continue };
            let ret = self.obey(text);
            answer += &format!("ID={id}&Return={ret}&CMD={}\n", text.split(' ').take(2).collect::<Vec<_>>().join(" "));
            n += 1;
        }
        if n > 0 {
            self.saved();
            self.ask("POST", &format!("devicecmd?SN={}", self.sn), &answer)?;
        }
        Ok(n)
    }

    fn obey(&self, text: &str) -> i32 {
        if let Some(code) = text.strip_prefix("CONTROL DEVICE ") {
            let b = |i: usize| code.get(i * 2..i * 2 + 2).and_then(|h| u32::from_str_radix(h, 16).ok()).unwrap_or(0);
            let door = b(1);
            match (b(0), b(3)) {
                (1, 0xff) => { lock(&self.doors_now).held.insert(door); self.log("0", door, 8, "200"); let _ = self.state(); }
                (1, 0) => if lock(&self.doors_now).held.remove(&door) { self.log("0", door, 9, "200"); let _ = self.state(); },
                (1, _) => { self.log("0", door, 8, "200"); let _ = self.pass(door); }
                (2, _) => { let mut d = lock(&self.doors_now); d.alarm.remove(&door); d.open.remove(&door); drop(d); let _ = self.state(); }
                _ => {}
            }
            return 0;
        }
        if let Some(v) = text.strip_prefix("SET OPTIONS AutoServerMode=") {
            self.ask_first.store(v.trim() == "1", Ordering::SeqCst);
            return 0;
        }
        match text {
            "MOF FETCH" => return self.fetch().map_or(-1, |n| n as i32),
            "MOF SEND" => return self.offer() as i32,
            _ => {}
        }
        let mut parts = text.splitn(4, ' ');
        let (Some("DATA"), Some(verb), Some(table), Some(rest)) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return -1 };
        let f = words::fields(rest, '\t');
        let g = |k: &str| f.get(k).cloned().unwrap_or_default();
        let pin = g("pin");
        // Looking at a picture takes a moment: before the memory is held.
        let face = if (verb, table) == ("UPDATE", "biophoto") {
            if g("content").len().to_string() != g("size") { return -1 }
            match &self.read {
                None => vec![],
                Some(read) => {
                    use base64::Engine;
                    let Some(p) = base64::engine::general_purpose::STANDARD.decode(g("content")).ok().and_then(|b| read(&b)) else { return -2 };
                    p
                }
            }
        } else if (verb, table) == ("UPDATE", "faceprint") {
            let Some(p) = Some(g("content")).filter(|c| c.len().to_string() == g("size")).and_then(|c| words::print_of(&c)) else { return -1 };
            p
        } else { vec![] };
        let mut m = self.memory();
        match (verb, table) {
            ("UPDATE", "user") => drop(m.users.insert(pin, f)),
            ("UPDATE", "userauthorize") => drop(m.rights.entry(pin).or_default().insert(g("authorizetimezoneid"), g("authorizedoorid").parse().unwrap_or(0))),
            ("UPDATE", "timezone") => drop(m.schedules.insert(g("timezoneid"), f)),
            // Several looks at the living face are better than its photo: kept while it is the same face.
            ("UPDATE", "biophoto") => if !m.faces.get(&pin).is_some_and(|old| same_face(old, &face)) { m.faces.insert(pin, face); },
            // From the server's own look at the photo, or from another of our terminals.
            ("UPDATE", "faceprint") => drop(m.faces.insert(pin, if self.read.is_some() { face } else { vec![] })),
            ("DELETE", "user") => { m.users.remove(&pin); m.own.remove(&pin); m.uploads.remove(&pin); }
            ("DELETE", "userauthorize") => drop(m.rights.remove(&pin)),
            ("DELETE", "biophoto") => drop(m.faces.remove(&pin)),
            _ => return -1,
        }
        0
    }

    /// Everybody and everything from the server in one go: it takes the place of what was known.
    pub fn fetch(&self) -> Result<usize, String> {
        use serde_json::Value;
        let (mut users, mut rights, mut schedules, mut faces) = (BTreeMap::new(), BTreeMap::<String, BTreeMap<String, u32>>::new(), BTreeMap::new(), BTreeMap::new());
        let mut after = 0;
        loop {
            let (status, body) = self.ask_for(Duration::from_secs(60), "GET", &format!("bundle?SN={}&after={after}", self.sn), "")?;
            if status != 200 { return Err(format!("status {status}")) }
            let v: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
            let of = |t: &Value| t.as_str().and_then(|t| t.splitn(4, ' ').nth(3)).map(|l| words::fields(l, '\t')).unwrap_or_default();
            for s in v["schedules"].as_array().into_iter().flatten() { let f = of(s); schedules.insert(f.get("timezoneid").cloned().unwrap_or_default(), f); }
            for p in v["people"].as_array().into_iter().flatten() {
                let user = of(&p["user"]);
                let Some(pin) = user.get("pin").filter(|p| words::pin_ok(p)).cloned() else { continue };
                for r in p["rights"].as_array().into_iter().flatten() { let f = of(r); rights.entry(pin.clone()).or_default().insert(f.get("authorizetimezoneid").cloned().unwrap_or_default(), f.get("authorizedoorid").and_then(|d| d.parse().ok()).unwrap_or(0)); }
                let photo = || { use base64::Engine; base64::engine::general_purpose::STANDARD.decode(p["photo"].as_str()?).ok() };
                let face = match (&self.read, p["print"].as_str().and_then(words::print_of)) {
                    (None, print) => (print.is_some() || p["photo"].is_string()).then(Vec::new),
                    (Some(_), Some(print)) => Some(print),
                    (Some(read), None) => photo().and_then(|b| read(&b)),
                };
                if let Some(f) = face { faces.insert(pin.clone(), (f, p["print"].is_string())); }
                users.insert(pin, user);
            }
            after = v["next"].as_i64().unwrap_or(0);
            if after == 0 { break }
        }
        let n = users.len();
        {
            let mut m = self.memory();
            // Who was registered here and is not known there yet stays.
            for (pin, u) in &m.users { if m.own.contains(pin) && !users.contains_key(pin) { users.insert(pin.clone(), u.clone()); } }
            let mut now: BTreeMap<String, Vec<f32>> = m.faces.iter().filter(|(p, _)| m.own.contains(*p) || m.uploads.contains_key(*p)).map(|(p, f)| (p.clone(), f.clone())).collect();
            for (pin, (face, sure)) in faces {
                let old = m.faces.get(&pin).filter(|old| !sure && same_face(old, &face)).cloned();
                now.insert(pin, old.unwrap_or(face));
            }
            m.faces = now; m.users = users; m.rights = rights; m.schedules = schedules;
        }
        self.record(journal::SYSTEM, "people-received", "", &n.to_string());
        self.saved();
        Ok(n)
    }
    /// Everybody whose face is known here goes to the server; how many.
    pub fn offer(&self) -> usize {
        let n = { let mut m = self.memory(); m.offers = m.faces.iter().filter(|(_, f)| !f.is_empty()).map(|(p, _)| p.clone()).collect(); m.offers.len() };
        self.saved();
        n
    }
    /// The log goes to the server; visits that went as events do not go twice.
    fn send_journal(&self) -> Result<(), String> {
        let Some(j) = self.journal.as_ref().filter(|_| self.bundles.load(Ordering::SeqCst)) else { return Ok(()) };
        loop {
            let (some, last) = j.untold(200);
            if last == 0 { return Ok(()) }
            if !some.is_empty() {
                let body: String = some.iter().map(|e| format!("terminallog n={}\tat={}\tkind={}\twhat={}\tpin={}\tname={}\tdetail={}\r\n", e.n, e.at, e.kind, e.what, e.pin, words::safe(&e.name), words::safe(&e.detail))).collect();
                let (status, _) = self.ask("POST", &format!("cdata?SN={}&table=tabledata&tablename=terminallog&count={}", self.sn, some.len()), &body)?;
                if status != 200 { return Err(format!("status {status}")) }
            }
            j.told(last);
        }
    }

    fn log(&self, pin: &str, door: u32, event: u32, method: &str) { self.note(&Coming { pin, door, method, card: "", floor: 0 }, event) }
    /// One line of what happened. `floor` only at lifts of ours.
    fn line(&self, c: &Coming, event: u32) -> String {
        let n = self.count.fetch_add(1, Ordering::SeqCst);
        let floor = if c.floor > 0 { format!("\tfloor={}", c.floor) } else { String::new() };
        format!("time={}\tpin={}\tcardno={}\teventaddr={}\tevent={event}\tinoutstatus=0\tverifytype={}{floor}\tindex={}-{n}\r\n", local_time(), c.pin, c.card, c.door, c.method, chrono::Utc::now().timestamp_millis())
    }
    fn note(&self, c: &Coming, event: u32) {
        let line = self.line(c, event);
        {
            let mut m = self.memory();
            let alone = self.server.is_none() || (!m.joined && self.save.is_some());
            if let Some(j) = &self.journal {
                let name = m.users.get(c.pin).and_then(|u| u.get("name")).cloned().unwrap_or_default();
                j.add(Entry { kind: journal::VISIT.into(), what: event.to_string(), pin: c.pin.into(), name, detail: words::method(c.method).join(","), event: !alone, ..Entry::default() });
            }
            // Working alone: nobody waits for it now. A server that comes later gets the log.
            if alone { return }
            m.events.push_back(line);
            while m.events.len() > MOST_EVENTS { m.events.pop_front(); }
        }
        if self.send_events().is_err() { self.saved() }
    }
    /// In order, each until the server has it.
    fn send_events(&self) -> Result<(), String> {
        let _one = lock(&self.sending);
        loop {
            let some: Vec<String> = self.memory().events.iter().take(50).cloned().collect();
            if some.is_empty() { return Ok(()) }
            let (status, _) = self.ask("POST", &format!("cdata?SN={}&table=rtlog", self.sn), &some.concat())?;
            if status != 200 { return Err(format!("status {status}")) }
            self.memory().events.drain(..some.len());
        }
    }
    /// People registered here go to the server, which then gives them their rights.
    fn send_people(&self) -> Result<(), String> {
        while self.bundles.load(Ordering::SeqCst) {
            // So many at a time that pictures and numbers stay below what a server takes at once.
            let some: Vec<serde_json::Value> = {
                let m = self.memory();
                let pins: BTreeSet<&String> = m.uploads.keys().take(100).chain(m.offers.iter().take(400)).collect();
                pins.into_iter().map(|p| serde_json::json!({ "pin": p, "name": m.users.get(p).and_then(|u| u.get("name")), "photo": m.uploads.get(p), "print": m.faces.get(p).filter(|f| !f.is_empty()).map(|f| words::print_text(f)) })).collect()
            };
            if some.is_empty() { return Ok(()) }
            let (status, body) = self.ask_for(Duration::from_secs(60), "POST", &format!("bundle?SN={}", self.sn), &serde_json::json!({ "people": some }).to_string())?;
            if status != 200 { return Err(format!("status {status}")) }
            let mut m = self.memory();
            for p in some.iter().filter_map(|p| p["pin"].as_str()) {
                // Registered anew meanwhile: that picture is still to be sent.
                if some.iter().any(|s| s["pin"] == p && s["photo"].as_str() == m.uploads.get(p).map(String::as_str)) { m.uploads.remove(p); }
                m.offers.remove(p);
            }
            // A number that was somebody else's at the server: here it changes too.
            let moved: Vec<(String, String)> = body.lines().filter_map(|l| l.strip_prefix("PIN=")?.split_once(" TO=")).map(|(a, b)| (a.to_string(), b.trim().to_string())).filter(|(_, b)| words::pin_ok(b)).collect();
            for (a, b) in &moved { m.renumber(a, b); }
            drop(m);
            for (a, b) in &moved { self.record(journal::SYSTEM, "person-renumbered", b, a); }
            self.record(journal::SYSTEM, "people-sent", "", &some.len().to_string());
            self.saved();
        }
        loop {
            let Some((pin, name, photo)) = ({ let m = self.memory(); m.uploads.iter().next().map(|(p, j)| (p.clone(), m.users.get(p).and_then(|u| u.get("name")).cloned().unwrap_or_default(), j.clone())) }) else { return Ok(()) };
            for (table, line) in [("user", format!("user pin={pin}\tname={name}\tconsent=1\tenrolled=1")), ("biophoto", format!("biophoto pin={pin}\tname={name}\ttype=9\tsize={}\tcontent={photo}", photo.len()))] {
                let (status, _) = self.ask("POST", &format!("cdata?SN={}&table=tabledata&tablename={table}&count=1", self.sn), &line)?;
                if status != 200 { return Err(format!("status {status}")) }
            }
            self.memory().uploads.remove(&pin);
            self.saved();
        }
    }

    fn state(&self) -> Result<(), String> {
        if self.server.is_none() { return Ok(()) }
        let (mut sensor, mut alarm) = ([0u8; 8], vec![0u8; self.doors.max(8) as usize]);
        {
            let now = lock(&self.doors_now);
            for d in 1..=self.doors.min(32) {
                let i = (d - 1) as usize;
                sensor[i / 4] |= (if now.open.contains_key(&d) || now.held.contains(&d) { 2 } else { 1 }) << (i % 4 * 2);
                alarm[i] = now.alarm.get(&d).copied().unwrap_or(0);
            }
        }
        self.ask("POST", &format!("cdata?SN={}&table=rtstate", self.sn), &format!("time={}\tsensor={}\trelay=00\talarm={}\r\n", local_time(), net::hex(&sensor), net::hex(&alarm))).map(|_| ())
    }
    /// The door opens and falls shut again.
    fn pass(&self, door: u32) -> Result<(), String> {
        let turn = { let mut d = lock(&self.doors_now); d.turn += 1; let t = d.turn; d.open.insert(door, t); t };
        if let Some(me) = self.me.upgrade() {
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                let shut = { let mut d = lock(&me.doors_now); if d.open.get(&door) == Some(&turn) { d.open.remove(&door).is_some() } else { false } };
                if shut { let _ = me.state(); }
            });
        }
        self.state()
    }
    /// The lock of a door is open now.
    pub fn is_open(&self, door: u32) -> bool { let d = lock(&self.doors_now); d.open.contains_key(&door) || d.held.contains(&door) }
    /// What may happen at a door besides somebody coming: for trying alarms and inputs. False: no such thing.
    pub fn happen(&self, what: &str, door: u32, pin: &str) -> bool {
        let forever = |alarm: u8| { let mut d = lock(&self.doors_now); d.turn += 1; let t = d.turn; d.open.insert(door, t); d.alarm.insert(door, alarm); };
        let event = match what {
            "forced" => { forever(2); 102 }
            "held" => { forever(1); 28 }
            "tamper" => { lock(&self.doors_now).alarm.insert(door, 4); 100 }
            "duress" => { lock(&self.doors_now).alarm.insert(door, 8); 101 }
            "exit" => { self.log("0", door, 202, "200"); let _ = self.pass(door); return true }
            "closed" => { let mut d = lock(&self.doors_now); d.open.remove(&door); d.alarm.remove(&door); 201 }
            "input" => 221,
            "input-off" => 220,
            _ => return false,
        };
        self.log(if what == "duress" { pin } else { "0" }, door, event, "200");
        let _ = self.state();
        true
    }

    /// May this person enter now? The answer is the number of the event.
    pub fn decide(&self, pin: &str, door: u32) -> u32 {
        use chrono::{Datelike, Timelike};
        let t = chrono::Local::now();
        let (day, time) = (words::DAYS[t.weekday().num_days_from_sunday() as usize].to_ascii_lowercase(), t.hour() * 100 + t.minute());
        let today = t.format("%Y%m%d").to_string();
        let m = self.memory();
        let Some(user) = m.users.get(pin) else { return 27 };
        let date = |k: &str| user.get(k).filter(|v| v.as_str() != "0" && !v.is_empty());
        if date("starttime").is_some_and(|d| today < *d) || date("endtime").is_some_and(|d| today > *d) { return 29 }
        if self.alone(&m) && m.own.contains(pin) { return 0 }
        let mine: Vec<&String> = m.rights.get(pin).into_iter().flatten().filter(|(_, d)| door >= 1 && **d >> (door - 1) & 1 == 1).map(|(s, _)| s).collect();
        if mine.is_empty() { return 23 }
        let now = mine.iter().any(|s| (1..=3).any(|i| m.schedules.get(*s).and_then(|f| f.get(&format!("{day}time{i}"))).and_then(|v| v.parse::<u32>().ok()).is_some_and(|r| r != 0 && (r >> 16..=r & 0xffff).contains(&time))));
        if now { 0 } else { 22 }
    }
    /// Somebody was recognized and still not let in, for a reason of the reader's own.
    pub fn refused(&self, pin: &str, door: u32, method: &str, event: u32) { self.note(&Coming { pin, door, method, card: "", floor: 0 }, event) }
    /// Somebody stands before the door. Answers the event it became.
    pub fn show(&self, pin: &str, door: u32) -> u32 {
        let method = if self.memory().faces.contains_key(pin) { "15" } else { "4" };
        self.seen(pin, door, method)
    }
    /// At a lift: also which floor.
    pub fn show_at(&self, pin: &str, door: u32, floor: u32) -> u32 {
        let method = if self.memory().faces.contains_key(pin) { "15" } else { "4" };
        self.come(&Coming { pin, door, method, card: "", floor })
    }
    /// The text of a QR code. Only the server knows such passes and what they are good for: away
    /// from it none counts. Answers the event, and whose pass it was.
    pub fn qr(&self, text: &str, door: u32, floor: u32) -> (u32, String) {
        let mut c = Coming { pin: "0", door, method: "900", card: "", floor };
        let text: String = words::safe(text).chars().take(200).collect();
        let ask = format!("{}\tqr={text}\r\n", self.line(&c, 0).trim_end());
        let (event, pin) = match self.server.as_ref().map(|_| self.ask("POST", &format!("cdata?SN={}&AuthType=device", self.sn), &ask)) {
            Some(Ok((200, t))) => {
                let get = |k: &str| t.lines().find_map(|l| l.trim().strip_prefix(k).map(String::from));
                if t.contains("AUTH=SUCCESS") { (0, get("pin=").unwrap_or_default()) } else { (get("event=").and_then(|e| e.parse().ok()).unwrap_or(904), get("pin=").unwrap_or_default()) }
            }
            _ => (904, String::new()),
        };
        if words::pin_ok(&pin) { c.pin = &pin }
        self.note(&c, event);
        if event == 0 { let _ = self.pass(door); }
        (event, pin)
    }
    /// The server wants to be asked at every entry.
    pub fn asks(&self) -> bool { self.ask_first.load(Ordering::SeqCst) && self.memory().joined }
    /// A card without knowing whose it is; 0 as the number of nobody.
    pub fn card(&self, card: &str, door: u32) -> u32 {
        let pin = self.memory().users.iter().find(|(_, u)| u.get("cardno").is_some_and(|c| c == card)).map_or("0".to_string(), |(p, _)| p.clone());
        self.come(&Coming { pin: &pin, door, method: "4", card, floor: 0 })
    }
    /// The same, when it is known how they showed who they are.
    pub fn seen(&self, pin: &str, door: u32, method: &str) -> u32 {
        self.come(&Coming { pin, door, method, card: "", floor: 0 })
    }
    pub fn come(&self, c: &Coming) -> u32 {
        let mut event = self.decide(c.pin, c.door);
        if event == 0 { event = self.agreed(c) }
        self.note(c, event);
        if event == 0 { let _ = self.pass(c.door); }
        event
    }
    /// The server's last word, where it wants one. Without an answer the terminal's own rules count:
    /// a door must not fail because a network does. Floors are known to the server alone.
    fn agreed(&self, c: &Coming) -> u32 {
        if !self.memory().joined || (!self.ask_first.load(Ordering::SeqCst) && c.floor == 0) { return 0 }
        let without = if c.floor > 0 { 23 } else { 0 };
        match self.ask("POST", &format!("cdata?SN={}&AuthType=device", self.sn), &self.line(c, 0)) {
            Ok((200, t)) if t.contains("AUTH=SUCCESS") => 0,
            Ok((200, t)) if t.contains("AUTH=FAILED") => t.lines().find_map(|l| l.trim().strip_prefix("event=")?.parse().ok()).unwrap_or(23),
            _ => without,
        }
    }

    /// Somebody is registered at the terminal itself, with their consent.
    pub fn register(&self, pin: &str, name: &str, face: Vec<f32>, jpeg: &[u8]) {
        use base64::Engine;
        {
            let mut m = self.memory();
            if !m.users.contains_key(pin) {
                m.users.insert(pin.into(), [("pin", pin), ("name", &words::safe(name))].into_iter().map(|(k, v)| (k.to_string(), v.to_string())).collect());
                m.own.insert(pin.into());
            }
            m.faces.insert(pin.into(), face);
            m.uploads.insert(pin.into(), base64::engine::general_purpose::STANDARD.encode(jpeg));
        }
        self.saved();
    }
    /// Takes the face away; somebody registered here is forgotten altogether.
    pub fn forget(&self, pin: &str) {
        {
            let mut m = self.memory();
            m.faces.remove(pin);
            m.uploads.remove(pin);
            m.offers.remove(pin);
            if m.own.remove(pin) { m.users.remove(pin); m.rights.remove(pin); }
        }
        self.saved();
    }

    /// Talks with the server until it is ended.
    pub fn run(self: Arc<Self>) {
        if self.server.is_none() { return }
        std::thread::spawn(move || {
            let mut on = false;
            while !self.stop.load(Ordering::SeqCst) {
                let link = if !on {
                    match self.connect() {
                        Ok(true) if self.state().is_ok() => {
                            on = true;
                            if !std::mem::replace(&mut self.memory().joined, true) { self.saved() }
                            Link::On
                        }
                        Ok(_) => Link::Waiting,
                        Err(_) => Link::Away,
                    }
                } else if self.send_events().and_then(|()| self.send_people()).and_then(|()| self.send_journal()).and_then(|()| self.poll()).is_err() { on = false; Link::Away } else { Link::On };
                let was = std::mem::replace(&mut *lock(&self.link), link);
                if was != link { self.record(journal::SYSTEM, match link { Link::On => "server-on", Link::Waiting => "server-waiting", _ => "server-away" }, "", "") }
                std::thread::sleep(Duration::from_millis(700));
            }
        });
    }
}

/// Two looks at one person. Several looks at the living face are better than one at a photo.
fn same_face(a: &[f32], b: &[f32]) -> bool { !b.is_empty() && a.len() == b.len() && a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>() > 0.55 }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alone_it_lets_in_whom_it_registered() {
        let d = Device::new("T1", "Face", None, 1, Keep::default());
        assert_eq!(d.show("7", 1), 27);
        d.register("7", "A\tpin=1", vec![1.0], b"x");
        assert_eq!((d.show("7", 1), d.link()), (0, Link::Alone));
        assert_eq!(d.memory().users["7"]["name"], "A pin=1");
        d.forget("7");
        assert_eq!(d.show("7", 1), 27);
    }

    #[test]
    fn with_a_server_its_rights_count() {
        // Nobody answers there: what was learned earlier still counts.
        let d = Device::new("T1", "Face", Some("http://127.0.0.1:9"), 1, Keep::default());
        d.register("7", "A", vec![1.0], b"x");
        assert_eq!(d.decide("7", 1), 0, "not approved yet: by itself");
        d.memory().joined = true;
        assert_eq!(d.decide("7", 1), 23);
        let day = vec![("00:00".to_string(), "23:59".to_string())];
        assert_eq!(d.obey(&words::timezone(1, &vec![day; 7])), 0);
        assert_eq!(d.obey(&words::authorize("7", 1, 1)), 0);
        assert_eq!((d.show("7", 1), d.memory().events.len()), (0, 1));
        let kept: Memory = serde_json::from_str(&serde_json::to_string(&*d.memory()).unwrap()).unwrap();
        assert_eq!((kept.joined, kept.events.len(), kept.faces.len()), (true, 1, 1));
    }

    #[test]
    fn a_photo_without_a_face_is_refused_and_a_better_print_stays() {
        let read: Read = Box::new(|b| (b == b"face").then(|| vec![0.8, 0.6]));
        let d = Device::new("T1", "Face", None, 1, Keep { read: Some(read), ..Keep::default() });
        use base64::Engine;
        let photo = |b: &[u8]| words::photo("acc", "7", &base64::engine::general_purpose::STANDARD.encode(b));
        assert_eq!(d.obey(&photo(b"wall")), -2);
        d.memory().faces.insert("7".into(), vec![1.0, 0.0]);
        assert_eq!((d.obey(&photo(b"face")), d.memory().faces["7"][0]), (0, 1.0));
        d.memory().faces.insert("7".into(), vec![-1.0, 0.0]);
        assert_eq!((d.obey(&photo(b"face")), d.memory().faces["7"][0]), (0, 0.8));
        // Numbers made elsewhere are taken as they are.
        assert_eq!((d.obey(&words::face_print("7", &words::print_text(&[0.0, 1.0]))), d.memory().faces["7"].clone()), (0, vec![0.0, 1.0]));
        assert_eq!(d.obey("DATA UPDATE faceprint PIN=7\tSize=3\tContent=AAAA"), -1);
    }

    #[test]
    fn alone_it_writes_down_who_came() {
        let d = Device::new("T1", "Face", None, 1, Keep { journal: Some(Journal::default()), ..Keep::default() });
        d.register("7", "A", vec![1.0], b"x");
        d.show("7", 1);
        d.record(journal::ADMIN, "registered", "7", "");
        let all = d.journal().unwrap().read("", "", 9);
        assert_eq!(all.iter().map(|e| (e.kind.as_str(), e.what.as_str(), e.name.as_str(), e.event)).collect::<Vec<_>>(), [("admin", "registered", "A", false), ("visit", "0", "A", false)]);
    }
}
