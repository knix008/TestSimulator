//! The face terminal: webcam, networks and terminal put together. What it knows about people is
//! encrypted in terminal.dat; the key is beside it in terminal.key.
use camera::settings::Settings;
use camera::source::Source;
use face::reader::{of_photo, Care, Reader};
use net::vault::Vault;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use terminal::device::{Device, Keep, Link, Memory};
use terminal::words;

/// How alike a face must be; strangers reach about 0.3, one person mostly 0.6 and more.
const LEVEL: f32 = 0.45;
const STRICT: f32 = 0.55;

pub struct Gate { pub source: Arc<Source>, pub device: Arc<Device>, pub reader: Arc<Reader>, recent: Arc<Mutex<VecDeque<Value>>> }

impl Gate {
    pub fn open(folder: &Path, s: &Settings, engine: Arc<face::Engine>, tell: impl Fn(&str, Value) + Send + Sync + 'static) -> Result<Gate, String> {
        std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        let vault = Arc::new(Vault::open(&folder.join("terminal.key")).map_err(|e| e.to_string())?);
        let file = folder.join("terminal.dat");
        let memory = match std::fs::read(&file) {
            Ok(b) => vault.unlock(&b).and_then(|b| serde_json::from_slice::<Memory>(&b).ok()).ok_or("terminal-damaged")?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Memory::default(),
            Err(e) => return Err(e.to_string()),
        };
        let save = {
            let one = Mutex::new(());
            Box::new(move |m: &Memory| {
                let _one = one.lock();
                // First beside, then in place: never half a file.
                let new = file.with_extension("new");
                if let Err(e) = std::fs::write(&new, vault.lock(&serde_json::to_vec(m).unwrap_or_default())).and_then(|()| std::fs::rename(&new, &file)) { eprintln!("{}: {e}", file.display()) }
            })
        };
        let eyes = engine.clone();
        let device = Device::new(&s.sn, "MyOfficeStation Face", s.join.then_some(s.server.as_str()), 1, Keep { memory, save: Some(save), read: Some(Box::new(move |j| of_photo(&eyes, j))), trust: if s.certificate.is_empty() { net::client::Trust::System } else { net::client::Trust::Only(s.certificate.clone()) } });
        let source = Source::new(&s.source, s.size());
        let recent = Arc::new(Mutex::new(VecDeque::new()));
        let (eye, list) = (source.clone(), recent.clone());
        let reader = Reader::start(engine, device.clone(), Care { level: if s.strict { STRICT } else { LEVEL }, alive: s.liveness }, Box::new(move |n| eye.next(n)), Box::new(move |k, v| {
            if k == "visit" { let mut l = list.lock().unwrap_or_else(|e| e.into_inner()); l.push_front(v.clone()); l.truncate(30); }
            tell(k, v);
        }));
        device.clone().run();
        Ok(Gate { source, device, reader, recent })
    }

    pub fn state(&self) -> Value {
        let m = self.device.memory();
        json!({
            "link": match self.device.link() { Link::Alone => "alone", Link::Away => "away", Link::Waiting => "waiting", Link::On => "on" },
            "joined": m.joined, "faces": m.faces.len(), "people": m.users.len(), "recent": *self.recent.lock().unwrap_or_else(|e| e.into_inner()),
        })
    }
    pub fn people(&self) -> Value {
        let m = self.device.memory();
        let mut all: Vec<Value> = m.users.iter().map(|(p, u)| json!({ "pin": p, "name": u.get("name"), "face": m.faces.contains_key(p), "own": m.own.contains(p) })).collect();
        all.sort_by_key(|p| p["pin"].as_str().and_then(|p| p.parse::<u64>().ok()));
        let next = m.users.keys().filter_map(|p| p.parse::<u64>().ok()).max().unwrap_or(0).max(5000) + 1;
        json!({ "people": all, "next": next.to_string() })
    }
    pub fn register(&self, pin: &str, name: &str, consent: bool) -> Result<(), String> {
        if !consent { return Err("consent".into()) }
        if !words::pin_ok(pin) { return Err("pin".into()) }
        let name = words::safe(name).chars().take(80).collect::<String>();
        if name.is_empty() { return Err("name-missing".into()) }
        if self.device.memory().users.get(pin).and_then(|u| u.get("name")).is_some_and(|n| *n != name) { return Err("pin-taken".into()) }
        self.reader.register(pin, &name, Duration::from_secs(40));
        Ok(())
    }
}
impl Drop for Gate {
    fn drop(&mut self) {
        self.reader.stop();
        self.device.end();
        self.source.stop();
    }
}
