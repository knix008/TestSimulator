//! Floor plans: a picture, walls, and where the doors, terminals, cameras and zones are. The page
//! makes a building of them. An "item" is furniture, a window or a door that nobody watches.
use crate::db::{self, Db};
use crate::zones::t;
use crate::{fail, params, push, Fail, Station};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};

const MOST: usize = 4 << 20;

/// What the column "spots" holds: the spots alone in plans of before, else everything but name and picture.
fn layout(text: &str) -> Value {
    let v: Value = serde_json::from_str(text).unwrap_or_default();
    let (spots, v) = if v.is_array() { (v, Value::Null) } else { (v["spots"].clone(), v) };
    json!({ "spots": if spots.is_array() { spots } else { json!([]) }, "walls": v["walls"], "level": v["level"].as_i64().unwrap_or(1), "width": v["width"].as_i64().unwrap_or(20) })
}

impl Station {
    pub(crate) fn plans(&self, c: &Db) -> Result<Value, Fail> {
        let mut all = db::rows(c, "SELECT id, name, spots, CASE WHEN picture IS NULL THEN 0 ELSE 1 END AS picture FROM plans ORDER BY name, id", ())?;
        for p in &mut all { let l = layout(t(p, "spots")); for k in ["spots", "walls", "level", "width"] { p[k] = l[k].clone() } }
        // The lowest floor first.
        all.sort_by_key(|p| p["level"].as_i64());
        Ok(json!(all))
    }
    pub(crate) fn plan_picture(&self, c: &Db, id: i64) -> Result<Value, Fail> { Ok(json!(db::blob(c, "SELECT picture FROM plans WHERE id = ?1", [id])?.map(|b| STANDARD.encode(b)))) }
    /// { name, level, width, walls, spots: [{ kind, id, x, y, z, turn, model }], picture }: places in
    /// thousandths, `z` in centimetres, `turn` in degrees, `size` in percent, `width` in metres. No picture leaves the one
    /// there is, an empty one takes it away; `level`, `width` and `walls` stay as they are without a new value.
    pub(crate) fn plan_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let name: String = push::safe(t(b, "name")).chars().take(80).collect();
        if name.is_empty() { return fail(400, "name-missing") }
        let spots: Vec<Value> = b["spots"].as_array().into_iter().flatten().filter(|s| ["door", "camera", "zone", "device", "item"].contains(&t(s, "kind"))).take(1000)
            .map(|s| {
                let mut v = json!({ "kind": t(s, "kind"), "id": s["id"].as_i64().unwrap_or(0), "x": s["x"].as_i64().unwrap_or(500).clamp(0, 1000), "y": s["y"].as_i64().unwrap_or(500).clamp(0, 1000) });
                if let Some(n) = s["z"].as_i64() { v["z"] = json!(n.clamp(0, 600)) }
                if let Some(n) = s["turn"].as_i64() { v["turn"] = json!(n.rem_euclid(360)) }
                if let Some(n) = s["size"].as_i64() { v["size"] = json!(n.clamp(30, 400)) }
                if let Some(m) = s["model"].as_str().filter(|m| !m.is_empty() && m.len() <= 20 && m.bytes().all(|b| b.is_ascii_lowercase())) { v["model"] = json!(m) }
                // A terminal is known by its serial number; at which of its doors this reader is.
                if v["kind"] == "device" { v["sn"] = json!(push::safe(t(s, "sn")).chars().take(60).collect::<String>()); v["door"] = json!(s["door"].as_i64().unwrap_or(0).clamp(0, 99)) }
                v
            }).collect();
        let walls = b["walls"].as_array().map(|w| w.iter().filter_map(|w| { let p: Vec<i64> = w.as_array()?.iter().filter_map(Value::as_i64).map(|n| n.clamp(0, 1000)).collect(); (p.len() == 4 && p[..2] != p[2..]).then_some(p) }).take(1000).collect::<Vec<_>>());
        let picture = match b["picture"].as_str() {
            Some(p) if !p.is_empty() => Some(Some(STANDARD.decode(p).ok().filter(|b| b.len() <= MOST && (b.starts_with(&[0xff, 0xd8]) || b.starts_with(b"\x89PNG") || (b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP")))).ok_or(Fail(400, "photo".into()))?)),
            Some(_) => Some(None),
            None => None,
        };
        let r = self.work(|c| {
            let mut l = layout(&if id == 0 { String::new() } else { db::row(c, "SELECT spots FROM plans WHERE id = ?1", [id])?.map(|r| t(&r, "spots").to_string()).ok_or(Fail(404, "missing".into()))? });
            l["spots"] = json!(spots);
            if let Some(w) = &walls { l["walls"] = json!(w) } else if b["walls"].is_null() && b.get("walls").is_some() { l["walls"] = Value::Null }
            if let Some(n) = b["level"].as_i64() { l["level"] = json!(n.clamp(-20, 200)) }
            if let Some(n) = b["width"].as_f64() { let n = (n.clamp(3.0, 500.0) * 100.0).round() / 100.0; l["width"] = if n.fract() == 0.0 { json!(n as i64) } else { json!(n) } }
            let id = if id == 0 {
                let id = c.next("plans")?;
                c.execute("INSERT INTO plans (id, name, spots) VALUES (?1, ?2, ?3)", params![id, &name, l.to_string()])?;
                id
            } else {
                c.execute("UPDATE plans SET name = ?2, spots = ?3 WHERE id = ?1", params![id, &name, l.to_string()])?;
                id
            };
            if let Some(p) = &picture { c.execute("UPDATE plans SET picture = ?2 WHERE id = ?1", params![id, p.clone()])?; }
            self.note(c, who, "plan-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
    pub(crate) fn plan_delete(&self, c: &Db, id: i64, who: &str) -> Result<(), Fail> {
        let p = db::row(c, "SELECT name FROM plans WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        c.execute("DELETE FROM plans WHERE id = ?1", [id])?;
        self.note(c, who, "plan-deleted", t(&p, "name"))
    }
}
