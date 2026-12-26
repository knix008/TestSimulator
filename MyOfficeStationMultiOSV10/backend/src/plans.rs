//! Floor plans: a picture and where on it the doors, cameras and zones are.
use crate::db::{self, Db};
use crate::zones::t;
use crate::{fail, params, push, Fail, Station};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};

const MOST: usize = 4 << 20;

impl Station {
    pub(crate) fn plans(&self, c: &Db) -> Result<Value, Fail> {
        let mut all = db::rows(c, "SELECT id, name, spots, CASE WHEN picture IS NULL THEN 0 ELSE 1 END AS picture FROM plans ORDER BY name, id", ())?;
        for p in &mut all { p["spots"] = serde_json::from_str(t(p, "spots")).unwrap_or(json!([])) }
        Ok(json!(all))
    }
    pub(crate) fn plan_picture(&self, c: &Db, id: i64) -> Result<Value, Fail> { Ok(json!(db::blob(c, "SELECT picture FROM plans WHERE id = ?1", [id])?.map(|b| STANDARD.encode(b)))) }
    /// { name, spots: [{ kind, id, x, y }], picture }: places in thousandths; no picture leaves the
    /// one there is, an empty one takes it away.
    pub(crate) fn plan_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let name: String = push::safe(t(b, "name")).chars().take(80).collect();
        if name.is_empty() { return fail(400, "name-missing") }
        let spots: Vec<Value> = b["spots"].as_array().into_iter().flatten().filter(|s| ["door", "camera", "zone"].contains(&t(s, "kind"))).take(500)
            .map(|s| json!({ "kind": t(s, "kind"), "id": s["id"].as_i64().unwrap_or(0), "x": s["x"].as_i64().unwrap_or(500).clamp(0, 1000), "y": s["y"].as_i64().unwrap_or(500).clamp(0, 1000) })).collect();
        let picture = match b["picture"].as_str() {
            Some(p) if !p.is_empty() => Some(Some(STANDARD.decode(p).ok().filter(|b| b.len() <= MOST && (b.starts_with(&[0xff, 0xd8]) || b.starts_with(b"\x89PNG") || (b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP")))).ok_or(Fail(400, "photo".into()))?)),
            Some(_) => Some(None),
            None => None,
        };
        let r = self.work(|c| {
            let id = if id == 0 {
                let id = c.next("plans")?;
                c.execute("INSERT INTO plans (id, name, spots) VALUES (?1, ?2, ?3)", params![id, &name, json!(spots).to_string()])?;
                id
            } else {
                if c.execute("UPDATE plans SET name = ?2, spots = ?3 WHERE id = ?1", params![id, &name, json!(spots).to_string()])? == 0 { return fail(404, "missing") }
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
