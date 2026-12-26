//! Terminals made of software inside the server, for trying things out: a face terminal, or a
//! controller with OSDP card readers on it. They connect like real ones, over the network. Also here:
//! the certificate, as they are the first to use it.
use crate::db;
use crate::{fail, params, secret, Fail, Station};
use net::client::Trust;
use net::tls::{Identity, Secure};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use terminal::device::{Device, Keep};
use terminal::{osdp, wiegand};

pub struct Virtual { pub device: Arc<Device>, rig: Option<(osdp::Panel, Vec<osdp::Reader>)> }
impl Virtual {
    pub fn end(&self) { self.device.end(); if let Some((p, _)) = &self.rig { p.end() } }
    /// How the OSDP readers look at this moment.
    pub fn readers(&self) -> Value {
        let Some((p, all)) = &self.rig else { return json!([]) };
        let troubles = p.troubles();
        all.iter().enumerate().map(|(i, r)| { let f = r.face(); json!({ "door": i + 1, "secure": f.secure, "green": f.colour == 2, "relay": f.relay, "problem": troubles.iter().find(|t| t.0 == i as u32 + 1).map_or("", |t| t.1.as_str()) }) }).collect()
    }
}

impl Station {
    pub(crate) fn virtual_one(&self, sn: &str) -> Result<Arc<Virtual>, Fail> { self.virtuals.lock().unwrap_or_else(|e| e.into_inner()).get(sn).cloned().ok_or(Fail(404, "missing".into())) }
    pub(crate) fn start_virtuals(&self) -> Result<(), Fail> {
        for d in self.work(|c| Ok(db::rows(c, "SELECT sn, doors, config FROM devices WHERE simulated = 1", ())?))? {
            let config: Value = serde_json::from_str(d["config"].as_str().unwrap_or("")).unwrap_or_default();
            // It begins with an empty memory, as it keeps nothing on a disk.
            self.work(|c| self.sync_device(c, d["sn"].as_str().unwrap_or("")))?;
            self.start_virtual(d["sn"].as_str().unwrap_or(""), d["doors"].as_u64().unwrap_or(1) as u32, config["osdp"] == true)?;
        }
        Ok(())
    }
    fn start_virtual(&self, sn: &str, doors: u32, with_readers: bool) -> Result<(), Fail> {
        let Some(port) = self.terminal_port() else { return Ok(()) };
        // With a certificate they use it, and believe this one alone.
        let (scheme, trust) = match self.identity().filter(|_| self.secure.0.read().unwrap_or_else(|e| e.into_inner()).config.is_some()) { Some(i) => ("https", Trust::Only(i.certificate)), None => ("http", Trust::System) };
        let device = Device::new(sn, if with_readers { "Virtual OSDP controller" } else { "Virtual terminal" }, Some(&format!("{scheme}://127.0.0.1:{port}")), doors, Keep { trust, ..Keep::default() });
        let mut rig = None;
        if with_readers {
            let bad = |e: std::io::Error| Fail(500, e.to_string());
            let readers = (0..doors).map(|_| osdp::Reader::start(0, Some(osdp::DEFAULT_KEY))).collect::<Result<Vec<_>, _>>().map_err(bad)?;
            let places = readers.iter().zip(1..).map(|(r, n)| osdp::Place { line: format!("127.0.0.1:{}", r.port), address: 0, key: Some(osdp::DEFAULT_KEY), door: n }).collect();
            rig = Some((osdp::Panel::start(device.clone(), places), readers));
        }
        let v = Arc::new(Virtual { device: device.clone(), rig });
        if let Some(old) = self.virtuals.lock().unwrap_or_else(|e| e.into_inner()).insert(sn.into(), v) { old.end() }
        device.run();
        Ok(())
    }
    pub(crate) fn add_virtual(&self, sn: &str, name: &str, doors: i64, osdp: bool, who: &str) -> Result<(), Fail> {
        self.work(|c| {
            c.execute("INSERT INTO devices (sn, name, model, firmware, kind, ip, new_ip, approved, simulated, registry, session, doors, seen, config) VALUES (?1, ?2, ?6, '1.0', 'acc', '127.0.0.1', '', 1, 1, ?3, ?4, ?5, 0, ?7)", params![sn, name, &secret::token()[..32], &secret::token()[..32], doors, if osdp { "Virtual OSDP controller" } else { "Virtual terminal" }, json!({ "osdp": osdp }).to_string()])?;
            self.make_doors(c, sn)?;
            self.sync_device(c, sn)?;
            self.note(c, who, "device-added", sn)
        })?;
        self.start_virtual(sn, doors as u32, osdp)?;
        self.changed();
        Ok(())
    }
    /// Somebody shows who they are at a virtual terminal; the event it became. At a card reader
    /// that is their card: its bits travel through reader, line and controller.
    /// { sn, pin, door, floor, way, card, qr }: `way` is how; a card or a QR text goes as it is.
    pub(crate) fn tap(&self, b: &Value) -> Result<u32, Fail> {
        let t = |k: &str| b[k].as_str().unwrap_or("").trim();
        let (pin, door, floor) = (t("pin"), b["door"].as_u64().unwrap_or(1) as u32, b["floor"].as_u64().unwrap_or(0) as u32);
        let v = self.virtual_one(t("sn"))?;
        if !t("qr").is_empty() || t("way") == "qr" { return Ok(v.device.qr(&if t("qr").is_empty() { self.pass_for(pin) } else { t("qr").into() }, door, floor).0) }
        let Some((panel, readers)) = &v.rig else {
            if !t("card").is_empty() { return Ok(v.device.card(t("card"), door)) }
            let method = match t("way") { "face" => "15", "card" => "4", "password" => "3", "finger" => "1", "palm" => "25", _ => return Ok(if floor > 0 { v.device.show_at(pin, door, floor) } else { v.device.show(pin, door) }) };
            return Ok(v.device.come(&terminal::device::Coming { pin, door, method, card: "", floor }));
        };
        let reader = readers.get(door.max(1) as usize - 1).ok_or(Fail(404, "missing".into()))?;
        let card = if t("card").is_empty() { self.work(|c| Ok(db::row(c, "SELECT card FROM people WHERE pin = ?1", [pin])?))?.and_then(|p| p["card"].as_str().map(String::from)).unwrap_or_default() } else { t("card").into() };
        let bits = card.parse().ok().and_then(wiegand::fitting).ok_or(Fail(409, "no-card".into()))?;
        reader.present(bits);
        panel.next(door, Duration::from_secs(8)).ok_or(Fail(502, "reader-silent".into()))
    }

    // ───────────── the certificate, encrypted in its own file: each server has its own

    fn certificate_file(&self) -> std::path::PathBuf { self.folder.join("certificate.dat") }
    fn certificate_read(&self) -> Option<Value> { std::fs::read(self.certificate_file()).ok().and_then(|b| self.vault.unlock(&b)).and_then(|b| serde_json::from_slice(&b).ok()) }
    fn identity(&self) -> Option<Identity> { self.certificate_read().map(|v| Identity { certificate: v["certificate"].as_str().unwrap_or("").into(), key: v["key"].as_str().unwrap_or("").into() }) }
    pub(crate) fn certificate_open(&self) -> Result<(), String> {
        let Some(v) = self.certificate_read() else { return Ok(()) };
        self.certificate_use(&v).map_err(|e| e.1)
    }
    fn certificate_use(&self, v: &Value) -> Result<(), Fail> {
        let i = Identity { certificate: v["certificate"].as_str().unwrap_or("").into(), key: v["key"].as_str().unwrap_or("").into() };
        let config = if v["on"] == true { Some(i.config().map_err(|e| Fail(400, format!("bad-certificate: {e}")))?) } else { None };
        let only = config.is_some() && v["only"] == true;
        // The programs on this computer may talk to the server as before.
        for (place, near) in [(&self.secure.0, false), (&self.secure.1, true)] { *place.write().unwrap_or_else(|e| e.into_inner()) = Secure { config: config.clone(), only, near } }
        Ok(())
    }
    /// Never the key.
    pub(crate) fn certificate(&self) -> Value {
        let v = self.certificate_read().unwrap_or_default();
        json!({ "on": v["on"] == true, "only": v["only"] == true, "own": v["own"] == true, "certificate": v["certificate"], "fingerprint": self.identity().map(|i| i.fingerprint()) })
    }
    /// { on, only, make } or { on, only, certificate, key }.
    pub(crate) fn certificate_save(&self, b: &Value) -> Result<Value, Fail> {
        let mut v = self.certificate_read().unwrap_or(json!({}));
        let given = |k: &str| b[k].as_str().map(str::trim).filter(|x| !x.is_empty());
        if let Some(c) = given("certificate") {
            let Some(k) = given("key") else { return fail(400, "bad-certificate") };
            let i = Identity { certificate: format!("{c}\n"), key: format!("{k}\n") };
            if i.config().is_err() { return fail(400, "bad-certificate") }
            v = json!({ "certificate": i.certificate, "key": i.key, "own": false });
        } else if b["make"] == true || (b["on"] == true && v["certificate"].is_null()) {
            let i = Identity::make().map_err(|e| Fail(500, e))?;
            v = json!({ "certificate": i.certificate, "key": i.key, "own": true });
        }
        v["on"] = json!(b["on"] == true);
        v["only"] = json!(b["on"] == true && b["only"] == true);
        self.certificate_use(&v)?;
        std::fs::write(self.certificate_file(), self.vault.lock(v.to_string().as_bytes())).map_err(|e| Fail(500, e.to_string()))?;
        self.start_virtuals()?;
        Ok(self.certificate())
    }
}
