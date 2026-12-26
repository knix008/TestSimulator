//! Cameras: found, described and looked at by ONVIF. A picture is taken when something happens at
//! a door with a camera, and kept encrypted with the event.
use crate::{db, fail, params, Fail, Station};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::time::Duration;

/// Server and port of an address.
fn host(url: &str) -> &str {
    let r = url.split_once("://").map_or(url, |x| x.1);
    let r = r.split('/').next().unwrap_or("");
    r.rsplit_once(':').map_or(r, |x| x.0)
}

impl Station {
    pub(crate) fn camera_save(&self, id: i64, b: &Value) -> Result<Value, Fail> {
        let t = |k: &str| b[k].as_str().unwrap_or("").trim().to_string();
        let (address, login) = (t("address"), t("login"));
        // An empty password means: as before.
        let password = match b["password"].as_str().filter(|p| !p.is_empty()) { Some(p) => p.to_string(), None => {
                // It must not follow a changed address to another server.
                let was = self.work(|c| Ok(db::row(c, "SELECT address FROM cameras WHERE id = ?1", [id])?))?;
                if was.is_some_and(|w| host(w["address"].as_str().unwrap_or("")) != host(&address)) { return fail(400, "password-again") }
                self.camera_secret(id)?
            } };
        let d = net::onvif::describe(&address, &login, &password).map_err(|e| Fail(502, e))?;
        // The password must not go to another server than the one that was entered.
        if host(&d.snapshot) != host(&address) { return fail(502, "the camera names a picture on another server") }
        let name = if t("name").is_empty() { d.model.clone() } else { t("name") };
        self.work(|c| {
            let record = db::row(c, "SELECT record FROM cameras WHERE id = ?1", [id])?.and_then(|r| r["record"].as_str().map(String::from));
            let id = if id == 0 { c.next("cameras")? } else { id };
            c.execute("DELETE FROM cameras WHERE id = ?1", [id])?;
            c.execute("INSERT INTO cameras (id, name, address, login, password, snapshot, stream, model, record) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)", params![id, name.clone(), address.clone(), login.clone(), self.vault.lock(password.as_bytes()), d.snapshot.clone(), d.stream.clone(), d.model.clone(), record])?;
            Ok(json!({ "id": id }))
        })
    }
    fn camera_secret(&self, id: i64) -> Result<String, Fail> {
        let b = self.work(|c| Ok(db::blob(c, "SELECT password FROM cameras WHERE id = ?1", [id])?))?;
        Ok(b.and_then(|b| self.vault.unlock(&b)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default())
    }
    pub(crate) fn frame(&self, id: i64) -> Result<Vec<u8>, Fail> {
        let c = self.work(|c| db::row(c, "SELECT login, snapshot FROM cameras WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into())))?;
        let r = net::client::get_signed(c["snapshot"].as_str().unwrap_or(""), c["login"].as_str().unwrap_or(""), &self.camera_secret(id)?, Duration::from_secs(14)).map_err(|_| Fail(502, "camera-offline".into()))?;
        match r.status {
            200 if r.body.starts_with(&[0xff, 0xd8]) => Ok(r.body),
            401 | 403 => fail(502, "camera-refused"),
            _ => fail(502, "camera-offline"),
        }
    }
    pub(crate) fn take_picture(&self, event: i64, camera: i64) {
        if self.taking.fetch_add(1, Ordering::SeqCst) >= 8 { self.taking.fetch_sub(1, Ordering::SeqCst); return }
        let me = self.me.clone();
        std::thread::spawn(move || {
            let Some(s) = me.upgrade() else { return };
            match s.frame(camera) {
                Ok(b) => {
                    let _ = s.work(|c| Ok(c.execute("UPDATE events SET picture = ?2 WHERE id = ?1", params![event, s.vault.lock(&b)])?));
                    s.changed();
                }
                Err(Fail(_, e)) => eprintln!("picture of event {event}: {e}"),
            }
            s.taking.fetch_sub(1, Ordering::SeqCst);
        });
    }
}
