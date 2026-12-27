//! What administrators did, here and at our own terminals: searched, and exported as files.
use crate::api::t;
use crate::db::{self, Db, Val};
use crate::{params, Fail, Station};
use serde_json::{json, Value};
use std::collections::HashMap;

type Q = HashMap<String, String>;
/// Lines of one export.
const MOST: usize = 200_000;

struct Kind { table: &'static str, columns: &'static str, who: &'static str, what: &'static str, text: &'static [&'static str] }
const AUDIT: Kind = Kind { table: "audit", columns: "a.id, a.at, a.operator, a.action, a.detail", who: "operator", what: "action", text: &["operator", "action", "detail"] };
const LOGS: Kind = Kind { table: "device_logs", columns: "a.id, a.at, a.sn, a.kind, a.what, a.pin, a.name, a.detail, COALESCE((SELECT d.name FROM devices d WHERE d.sn = a.sn), a.sn) AS device", who: "sn", what: "kind", text: &["what", "pin", "name", "detail"] };

fn find(k: &Kind, q: &Q) -> (String, Vec<Val>) {
    let (mut w, mut p): (Vec<String>, Vec<Val>) = (vec!["1 = 1".into()], vec![]);
    let g = |x: &str| q.get(x).map(|v| v.trim()).filter(|v| !v.is_empty());
    let mut add = |sql: String, v: Val| { p.push(v); w.push(sql.replace('#', &format!("?{}", p.len()))) };
    if let Some(v) = g("from") { add("a.at >= #".into(), v.into()) }
    if let Some(v) = g("to") { add("a.at <= #".into(), if v.len() == 10 { format!("{v} 23:59:59").into() } else { v.into() }) }
    if let Some(v) = g("who") { add(format!("a.{} = #", k.who), v.into()) }
    if let Some(v) = g("what") { add(format!("a.{} = #", k.what), v.into()) }
    if let Some(v) = g("text") { add(format!("({})", k.text.iter().map(|c| format!("a.{c} LIKE #")).collect::<Vec<_>>().join(" OR ")), format!("%{v}%").into()) }
    if let Some(v) = g("before").and_then(|v| v.parse::<i64>().ok()) { add("a.id < #".into(), v.into()) }
    (w.join(" AND "), p)
}
fn list(c: &Db, k: &Kind, q: &Q, most: usize) -> Result<Vec<Value>, Fail> {
    let (w, p) = find(k, q);
    Ok(db::rows(c, &format!("SELECT {} FROM {} a WHERE {w} ORDER BY a.id DESC LIMIT {most}", k.columns, k.table), p)?)
}

impl Station {
    /// `what`: "audit" or "logs". Filters: from, to, who, what, text, before (a number), most.
    pub(crate) fn log_list(&self, what: &str, q: &Q) -> Result<Value, Fail> {
        let k = if what == "audit" { AUDIT } else { LOGS };
        let most = q.get("most").and_then(|m| m.parse::<usize>().ok()).unwrap_or(300).clamp(1, 1000);
        self.work(|c| Ok(json!(list(c, &k, q, most)?)))
    }
    /// How many there are, by whom, and what they can be: for the filters.
    pub(crate) fn log_about(&self, what: &str, q: &Q) -> Result<Value, Fail> {
        let k = if what == "audit" { AUDIT } else { LOGS };
        self.work(|c| {
            let (w, p) = find(&k, q);
            let each = |column: &str| -> Result<Vec<Value>, Fail> { Ok(db::rows(c, &format!("SELECT DISTINCT {column} AS x FROM {} ORDER BY {column}", k.table), ())?.into_iter().map(|r| r["x"].clone()).collect()) };
            Ok(json!({ "total": db::number(c, &format!("SELECT count(*) FROM {} a WHERE {w}", k.table), p)?, "who": each(k.who)?, "what": each(k.what)? }))
        })
    }
    /// All of them that the filters let through, the oldest first. That somebody took them along is written down too.
    pub(crate) fn log_export(&self, what: &str, b: &Value, who: &str) -> Result<Value, Fail> {
        let k = if what == "audit" { AUDIT } else { LOGS };
        let q: Q = b.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect();
        self.work(|c| {
            let mut all = list(c, &k, &q, MOST)?;
            all.reverse();
            self.note(c, who, if what == "audit" { "audit-exported" } else { "logs-exported" }, &format!("{} ({})", all.len(), [t(b, "from"), t(b, "to")].join(" ~ ")))?;
            Ok(json!(all))
        })
    }
    pub(crate) fn tidy_logs(&self, c: &Db) -> Result<(), Fail> {
        for (setting, table) in [("auditDays", "audit"), ("logDays", "device_logs")] {
            let n = db::setting(c, setting)?.parse::<i64>().unwrap_or(0);
            if n <= 0 { continue }
            let day = (chrono::Local::now() - chrono::Duration::days(n)).format("%Y-%m-%d").to_string();
            // The newest line of each terminal stays: it tells what has come already.
            let keep = if table == "audit" { "" } else { " AND id NOT IN (SELECT x.m FROM (SELECT max(id) AS m FROM device_logs GROUP BY sn) x)" };
            let gone = c.execute(&format!("DELETE FROM {table} WHERE at < ?1{keep}"), params![&day])?;
            if gone > 0 && table == "audit" { self.note(c, "-", "audit-expired", &format!("{gone} < {day}"))? }
        }
        Ok(())
    }
}
