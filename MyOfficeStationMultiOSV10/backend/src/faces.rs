//! Faces at the server: is there one in a photo, whose is it, and the numbers that our own terminals
//! recognize it by. The networks are loaded when a photo comes and let go when none came for a while.
use crate::api::t;
use crate::db::{self, Db};
use crate::{fail, params, Fail, Station};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use face::reader::{open_picture, who, wrong};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Looking { engine: Option<Arc<face::Engine>>, used: Option<Instant>, broken: bool }
/// As careful as the terminals are by default.
const LEVEL: f32 = 0.45;

impl Station {
    fn face_engine(&self) -> Result<Arc<face::Engine>, Fail> {
        let mut l = self.looking.lock().unwrap_or_else(|e| e.into_inner());
        l.used = Some(Instant::now());
        if let Some(e) = &l.engine { return Ok(e.clone()) }
        if l.broken { return fail(500, "face-engine") }
        match face::Engine::new() {
            Ok(e) => Ok(l.engine.insert(Arc::new(e)).clone()),
            Err(e) => { l.broken = true; eprintln!("faces: {e}"); fail(500, "face-engine") }
        }
    }
    pub(crate) fn print(&self, c: &Db, id: i64) -> Result<Option<Vec<f32>>, Fail> {
        Ok(db::blob(c, "SELECT features FROM people WHERE id = ?1", [id])?.and_then(|b| self.vault.unlock(&b)).filter(|b| !b.is_empty()).map(|b| b.chunks_exact(4).map(|x| f32::from_le_bytes([x[0], x[1], x[2], x[3]])).collect()))
    }
    pub(crate) fn keep_print(&self, c: &Db, id: i64, p: &[f32]) -> Result<(), Fail> {
        c.execute("UPDATE people SET features = ?2, face_state = ?3 WHERE id = ?1", params![id, self.vault.lock(&p.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()), if p.is_empty() { "none" } else { "ok" }])?;
        Ok(())
    }

    /// Photos nobody has looked at yet become numbers, a few at a time; then they go to our terminals.
    pub(crate) fn faces_tick(&self) {
        let waiting = self.work(|c| {
            let mut out = vec![];
            for p in db::rows(c, "SELECT id FROM people WHERE photo IS NOT NULL AND features IS NULL ORDER BY id LIMIT 10", ())? {
                let id = p["id"].as_i64().unwrap_or(0);
                if let Some(b) = db::blob(c, "SELECT photo FROM people WHERE id = ?1", [id])? { out.push((id, b)) }
            }
            Ok(out)
        }).unwrap_or_default();
        if waiting.is_empty() {
            let mut l = self.looking.lock().unwrap_or_else(|e| e.into_inner());
            if l.used.is_some_and(|u| u.elapsed() > Duration::from_secs(300)) { l.engine = None; l.used = None }
            return;
        }
        for (id, sealed) in waiting {
            let picture = self.vault.unlock(&sealed).and_then(|j| open_picture(&j));
            let print = match picture {
                None => vec![],
                Some(p) => {
                    let Ok(e) = self.face_engine() else { return };
                    e.faces(&p).ok().and_then(|f| e.print(&p, f.first()?).ok()).unwrap_or_default()
                }
            };
            let r = self.work(|c| {
                // Another photo came meanwhile, or none is left: that one is looked at next time.
                if db::blob(c, "SELECT photo FROM people WHERE id = ?1", [id])?.as_ref() != Some(&sealed) { return Ok(()) }
                self.keep_print(c, id, &print)?;
                if print.is_empty() { return Ok(()) }
                let pin = db::row(c, "SELECT pin FROM people WHERE id = ?1", [id])?.unwrap_or_default();
                for d in db::rows(c, "SELECT d.sn FROM devices d JOIN device_people p ON p.sn = d.sn WHERE d.approved = 1 AND d.fast = 1 AND p.pin = ?1", [t(&pin, "pin")])? { self.queue(c, t(&d, "sn"), &format!("user:{}", t(&pin, "pin")), &format!("@print:{id}"))?; }
                Ok(())
            });
            if let Err(Fail(_, e)) = r { eprintln!("faces: {e}"); return }
            self.changed();
        }
    }

    /// Before a photo is kept: is it good for recognizing somebody, and is this somebody else already?
    pub(crate) fn face_check(&self, b: &Value) -> Result<Value, Fail> {
        let j = STANDARD.decode(t(b, "photo")).ok().filter(|j| j.starts_with(&[0xff, 0xd8]) && j.len() < 2_000_000).ok_or(Fail(400, "photo".into()))?;
        let p = open_picture(&j).ok_or(Fail(400, "photo".into()))?;
        let e = self.face_engine()?;
        let faces = e.faces(&p).map_err(|e| Fail(500, e))?;
        let Some(f) = faces.first() else { return Ok(json!({ "faces": 0 })) };
        let print = e.print(&p, f).map_err(|e| Fail(500, e))?;
        let me = b["id"].as_i64().unwrap_or(0);
        let (all, names) = self.work(|c| {
            let (mut all, mut names) = (vec![], std::collections::HashMap::new());
            for u in db::rows(c, "SELECT id, pin, name FROM people WHERE face_state = 'ok' AND id <> ?1", [me])? {
                if let Some(x) = self.print(c, u["id"].as_i64().unwrap_or(0))? { all.push((t(&u, "pin").to_string(), x)); names.insert(t(&u, "pin").to_string(), t(&u, "name").to_string()); }
            }
            Ok((all, names))
        })?;
        let same = who(&print, all.iter().map(|x| (&x.0, &x.1)), LEVEL).0;
        Ok(json!({ "faces": faces.len(), "hint": wrong(&p, f, 0.12), "same": same.map(|p| json!({ "name": names.get(&p), "pin": p })) }))
    }
}
