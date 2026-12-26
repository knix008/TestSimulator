//! A terminal made of software. It speaks the protocol over a real connection, keeps the people it
//! is sent, and decides by itself who may enter: also while the server is away.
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
    events: VecDeque<String>,
    /// A server approved this terminal: from then on its rights count.
    pub joined: bool,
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
    cookie: Mutex<String>,
    link: Mutex<Link>,
    sending: Mutex<()>,
    count: AtomicU64,
    stop: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

impl Device {
    /// `server`: the address of the server's terminal port; None: it works by itself.
    pub fn new(sn: &str, model: &str, server: Option<&str>, doors: u32, keep: Keep) -> Arc<Device> {
        Arc::new_cyclic(|me| Device {
            sn: sn.into(), model: words::safe(model).replace(',', " "), server: server.map(|s| s.trim_end_matches('/').to_string()), doors, me: me.clone(), memory: Mutex::new(keep.memory), save: keep.save, read: keep.read,
            cookie: Mutex::default(), link: Mutex::new(if server.is_some() { Link::Away } else { Link::Alone }), sending: Mutex::default(), count: AtomicU64::new(1), stop: AtomicBool::new(false),
        })
    }
    pub fn end(&self) { self.stop.store(true, Ordering::SeqCst) }
    pub fn link(&self) -> Link { *lock(&self.link) }
    pub fn memory(&self) -> MutexGuard<'_, Memory> { lock(&self.memory) }
    fn saved(&self) { if let Some(f) = &self.save { let m = self.memory().clone(); f(&m) } }
    /// Only the server's rights count once it has approved this terminal.
    fn alone(&self, m: &Memory) -> bool { self.server.is_none() || !m.joined }

    fn ask(&self, method: &str, what: &str, body: &str) -> Result<(u16, String), String> {
        let server = self.server.as_deref().ok_or("no server")?;
        let cookie = format!("token={}", lock(&self.cookie));
        let r = net::client::ask(method, &format!("{server}/iclock/{what}"), &[("Cookie", &cookie)], body.as_bytes(), Duration::from_secs(10), false)?;
        Ok((r.status, r.text()))
    }

    /// Introduces itself; true once the server has approved it.
    pub fn connect(&self) -> Result<bool, String> {
        let sn = &self.sn;
        let hello = || self.ask("GET", &format!("cdata?SN={sn}&options=all&pushver=3.1.2&DeviceType=acc"), "").map(|x| x.1);
        if !hello()?.starts_with("registry=ok") {
            let (status, _) = self.ask("POST", &format!("registry?SN={sn}"), &format!("DeviceType=acc,~DeviceName={},FirmVer={},PushVersion=3.1.2,LockCount={}", self.model, env!("CARGO_PKG_VERSION"), self.doors))?;
            if status != 200 { return Ok(false) }
        }
        let hello = hello()?;
        let f = hello.lines().filter_map(|l| l.split_once('=')).collect::<BTreeMap<_, _>>();
        let (Some(code), Some(session)) = (f.get("RegistryCode"), f.get("SessionID")) else { return Ok(false) };
        *lock(&self.cookie) = words::token(code, sn, session);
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
            if b(0) == 1 {
                self.log("0", b(1), 8, "200");
                let _ = self.pass(b(1));
            }
            return 0;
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
        } else { vec![] };
        let mut m = self.memory();
        match (verb, table) {
            ("UPDATE", "user") => drop(m.users.insert(pin, f)),
            ("UPDATE", "userauthorize") => drop(m.rights.entry(pin).or_default().insert(g("authorizetimezoneid"), g("authorizedoorid").parse().unwrap_or(0))),
            ("UPDATE", "timezone") => drop(m.schedules.insert(g("timezoneid"), f)),
            // Several looks at the living face are better than its photo: kept while it is the same face.
            ("UPDATE", "biophoto") => if !m.faces.get(&pin).is_some_and(|old| !face.is_empty() && old.len() == face.len() && old.iter().zip(&face).map(|(a, b)| a * b).sum::<f32>() > 0.55) { m.faces.insert(pin, face); },
            ("DELETE", "user") => { m.users.remove(&pin); m.own.remove(&pin); m.uploads.remove(&pin); }
            ("DELETE", "userauthorize") => drop(m.rights.remove(&pin)),
            ("DELETE", "biophoto") => drop(m.faces.remove(&pin)),
            _ => return -1,
        }
        0
    }

    fn log(&self, pin: &str, door: u32, event: u32, method: &str) {
        let n = self.count.fetch_add(1, Ordering::SeqCst);
        let line = format!("time={}\tpin={pin}\tcardno=\teventaddr={door}\tevent={event}\tinoutstatus=0\tverifytype={method}\tindex={}-{n}\r\n", local_time(), chrono::Utc::now().timestamp_millis());
        {
            let mut m = self.memory();
            // Working alone: nobody waits for it.
            if self.server.is_none() || (!m.joined && self.save.is_some()) { return }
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

    fn state(&self, open: Option<u32>) -> Result<(), String> {
        if self.server.is_none() { return Ok(()) }
        let mut sensor = [0u8; 8];
        for d in 1..=self.doors.min(32) {
            let i = (d - 1) as usize;
            sensor[i / 4] |= (if open == Some(d) { 2 } else { 1 }) << (i % 4 * 2);
        }
        self.ask("POST", &format!("cdata?SN={}&table=rtstate", self.sn), &format!("time={}\tsensor={}\trelay=00\talarm={}\r\n", local_time(), net::hex(&sensor), "00".repeat(self.doors.max(8) as usize))).map(|_| ())
    }
    /// The door opens and falls shut again.
    fn pass(&self, door: u32) -> Result<(), String> {
        self.state(Some(door))?;
        if let Some(me) = self.me.upgrade() {
            std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(3)); let _ = me.state(None); });
        }
        Ok(())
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
    /// Somebody stands before the door. Answers the event it became.
    pub fn show(&self, pin: &str, door: u32) -> u32 {
        let method = if self.memory().faces.contains_key(pin) { "15" } else { "4" };
        self.seen(pin, door, method)
    }
    /// The same, when it is known how they showed who they are.
    pub fn seen(&self, pin: &str, door: u32, method: &str) -> u32 {
        let event = self.decide(pin, door);
        self.log(pin, door, event, method);
        if event == 0 { let _ = self.pass(door); }
        event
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
                        Ok(true) if self.state(None).is_ok() => {
                            on = true;
                            if !std::mem::replace(&mut self.memory().joined, true) { self.saved() }
                            Link::On
                        }
                        Ok(_) => Link::Waiting,
                        Err(_) => Link::Away,
                    }
                } else if self.send_events().and_then(|()| self.send_people()).and_then(|()| self.poll()).is_err() { on = false; Link::Away } else { Link::On };
                *lock(&self.link) = link;
                std::thread::sleep(Duration::from_millis(700));
            }
        });
    }
}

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
    }
}
