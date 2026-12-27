//! Questions in everyday words. A question becomes a plan: a view, filters, perhaps a count. The
//! plan is made by rules here, or by an AI service of the user's choice; either way it is checked
//! and carried out by this program. The service sees the question and the names of doors, groups
//! and departments. It never sees people, events or pictures, and it cannot change anything.
use crate::db::{self, Db};
use crate::{fail, params, Fail, Station};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

const VIEWS: [&str; 12] = ["monitor", "plans", "people", "visitors", "access", "zones", "devices", "cameras", "events", "attendance", "settings", "help"];
const FILTERS: [&str; 10] = ["text", "person", "department", "door", "class", "from", "to", "hourFrom", "hourTo", "picture"];
const BY: [&str; 6] = ["none", "person", "door", "day", "hour", "class"];

fn day(back: i64) -> String { (chrono::Local::now() - chrono::Duration::days(back)).format("%Y-%m-%d").to_string() }

/// The names a question can mean.
pub struct Words { pub doors: Vec<String>, pub departments: Vec<String>, pub people: Vec<String> }

fn schema() -> Value {
    let text = || json!({ "type": "string" });
    json!({ "type": "object", "additionalProperties": false, "required": ["view", "by", "text", "person", "department", "door", "class", "from", "to", "hourFrom", "hourTo", "picture", "say"], "properties": {
        "view": { "type": "string", "enum": VIEWS }, "by": { "type": "string", "enum": BY }, "class": { "type": "string", "enum": ["", "granted", "denied", "alarm", "info"] },
        "text": text(), "person": text(), "department": text(), "door": text(), "from": text(), "to": text(), "hourFrom": text(), "hourTo": text(), "picture": { "type": "string", "enum": ["", "1"] }, "say": text() } })
}

/// Every level of every department by its own name: nobody asks for "Head office/Technology/Development".
fn levels(paths: &[String]) -> Vec<String> { paths.iter().flat_map(|p| p.split('/')).filter(|n| !n.is_empty()).map(String::from).collect::<std::collections::BTreeSet<_>>().into_iter().collect() }

/// By rules, without any service: Korean and English.
pub fn rules(q: &str, w: &Words) -> Value {
    let l = q.to_lowercase();
    let has = |all: &[&str]| all.iter().any(|x| l.contains(x));
    let mut f = json!({});
    let longest = |all: &[String]| all.iter().filter(|n| n.chars().count() > 1 && l.contains(&n.to_lowercase())).max_by_key(|n| n.chars().count()).cloned();
    if let Some(d) = longest(&w.doors) { f["door"] = json!(d) }
    if let Some(d) = longest(&w.departments) { f["department"] = json!(d) }
    if let Some(p) = longest(&w.people) { f["person"] = json!(p) }
    if has(&["거부", "실패", "차단", "거절", "denied", "refused", "rejected"]) { f["class"] = json!("denied") }
    else if has(&["경보", "알람", "강제", "alarm", "forced"]) { f["class"] = json!("alarm") }
    else if has(&["출입한", "들어온", "승인", "출근", "통과", "granted", "entered", "came in"]) { f["class"] = json!("granted") }
    let mut span = |a: String, b: String| { f["from"] = json!(a); f["to"] = json!(b) };
    let weekday = i64::from(chrono::Datelike::weekday(&chrono::Local::now()).num_days_from_monday());
    if has(&["그저께", "그제"]) { span(day(2), day(2)) } else if has(&["어제", "yesterday"]) { span(day(1), day(1)) } else if has(&["오늘", "today"]) { span(day(0), day(0)) }
    else if has(&["지난주", "지난 주", "last week"]) { span(day(weekday + 7), day(weekday + 1)) } else if has(&["이번주", "이번 주", "this week"]) { span(day(weekday), day(0)) }
    else if has(&["이번달", "이번 달", "this month"]) { span(format!("{}-01", &day(0)[..7]), day(0)) }
    else if let Some(n) = number_before(&l, &["일간", "일 동안", " days", " day"]) { span(day(n.clamp(1, 3650) - 1), day(0)) }
    // "18시 이후", "after 18:00", "9시 이전", "before 9"
    for (words, key) in [(["시 이후", "시 넘"], "hourFrom"), (["시 이전", "시 전"], "hourTo")] { if let Some(n) = number_before(&l, &words) { f[key] = json!(format!("{:02}:00", n.clamp(0, 23))) } }
    for (word, key) in [("after ", "hourFrom"), ("before ", "hourTo")] { if let Some(n) = l.split_once(word).and_then(|x| x.1.split(|c: char| !c.is_ascii_digit()).next()?.parse::<i64>().ok()) { f[key] = json!(format!("{:02}:00", n.clamp(0, 23))) } }
    if has(&["야간", "밤에", "at night"]) && f["hourFrom"].is_null() { f["hourFrom"] = json!("22:00") }
    if has(&["사진", "picture", "photo"]) { f["picture"] = json!("1") }
    let by = if has(&["문별", "출입문별", "per door", "by door", "어느 문", "which door"]) { "door" } else if has(&["사람별", "누가 가장", "누가 제일", "per person", "by person", "who "]) { "person" } else if has(&["날짜별", "일별", "per day", "by day"]) { "day" } else if has(&["시간대", "시간별", "per hour", "by hour", "busiest"]) { "hour" } else if has(&["종류별", "by kind"]) { "class" } else { "none" };
    let about = by != "none" || ["class", "from", "hourFrom", "hourTo", "door", "person", "picture"].iter().any(|k| !f[*k].is_null());
    let view = if has(&["도움말", "사용법", "how do i", "help"]) { "help" }
        else if has(&["방문", "손님", "visit", "guest"]) { "visitors" }
        else if has(&["안에 있는", "안에 누가", "경비", "침입", "guard", "intrusion", "재실", "구역", "인터록", "엘리베이터", "화재", "대피", "inside", "zone", "interlock", "lift", "elevator", "fire", "evacuat"]) { "zones" }
        else if has(&["지각", "조퇴", "결근", "근태", "근무", "연장", "휴가", "야근", "late", "overtime", "working time", "working hours", "absent", "attendance"]) { "attendance" }
        else if has(&["카메라", "영상", "camera", "video"]) && f["class"].is_null() { "cameras" }
        else if has(&["단말", "장비", "기기", "terminal", "device"]) { "devices" }
        else if has(&["그룹", "권한", "일정", "group", "schedule", "permission"]) { "access" }
        else if has(&["설정", "백업", "데이터베이스", "이중화", "setting", "database"]) { "settings" }
        else if has(&["기록", "이벤트", "로그", "이력", "event", "log", "history"]) || (about && !has(&["직원 목록", "사용자 목록", "명단", "list of people"]) && (by != "none" || !f["class"].is_null() || !f["from"].is_null() || !f["door"].is_null() || !f["hourFrom"].is_null() || !f["hourTo"].is_null())) { "events" }
        else if has(&["사용자", "직원", "사람", "명단", "people", "person", "employee", "user"]) || !f["person"].is_null() || !f["department"].is_null() { "people" }
        else if has(&["모니터", "현황", "출입문", "monitor", "status", "door"]) { "monitor" }
        else { f["text"] = json!(q.trim()); "events" };
    json!({ "view": view, "by": by, "filters": f, "say": "" })
}
fn number_before(l: &str, words: &[&str]) -> Option<i64> {
    words.iter().find_map(|w| {
        let head = &l[..l.find(w)?];
        let digits: String = head.chars().rev().take_while(char::is_ascii_digit).collect::<Vec<_>>().into_iter().rev().collect();
        digits.parse().ok()
    })
}

/// Only what is known stays: whatever made the plan, nothing else gets through.
pub fn check(v: &Value) -> Value {
    let pick = |k: &str, all: &[&str], other: &str| v[k].as_str().filter(|x| all.contains(x)).unwrap_or(other).to_string();
    let from = if v["filters"].is_object() { &v["filters"] } else { v };
    let mut f = json!({});
    for k in FILTERS {
        let Some(x) = from[k].as_str().map(str::trim).filter(|x| !x.is_empty() && x.len() <= 100) else { continue };
        let good = match k {
            "from" | "to" => x.len() == 10 && chrono::NaiveDate::parse_from_str(x, "%Y-%m-%d").is_ok(),
            "hourFrom" | "hourTo" => x.len() == 5 && chrono::NaiveTime::parse_from_str(x, "%H:%M").is_ok(),
            "class" => ["granted", "denied", "alarm", "info"].contains(&x),
            _ => true,
        };
        if good { f[k] = json!(x) }
    }
    json!({ "view": pick("view", &VIEWS, "events"), "by": pick("by", &BY, "none"), "filters": f, "say": v["say"].as_str().unwrap_or("").chars().take(400).collect::<String>() })
}

impl Station {
    pub(crate) fn ai_settings(&self, c: &Db) -> Result<Value, Fail> {
        let mut v: Value = serde_json::from_str(&db::setting(c, "ai")?).unwrap_or(json!({ "kind": "none", "url": "", "model": "" }));
        v["hasKey"] = json!(!db::setting(c, "aiKey")?.is_empty());
        Ok(v)
    }
    pub(crate) fn ai_save(&self, c: &Db, b: &Value) -> Result<(), Fail> {
        let g = |k: &str| b[k].as_str().unwrap_or("").trim().trim_end_matches('/');
        if !["none", "local", "openai", "anthropic"].contains(&g("kind")) || (g("kind") != "none" && !g("url").starts_with("http")) { return fail(400, "bad-address") }
        // A key belongs to its address: with a new address the old key is not sent along.
        let was = self.ai_settings(c)?;
        if was["url"].as_str() != Some(g("url")) { crate::set(c, "aiKey", "")? }
        if !g("key").is_empty() { self.seal(c, "aiKey", g("key"))? }
        crate::set(c, "ai", &json!({ "kind": g("kind"), "url": g("url"), "model": g("model") }).to_string())
    }

    fn ask_ai(&self, ai: &Value, key: &str, q: &str, before: &Value, w: &Words) -> Result<Value, String> {
        let g = |k: &str| ai[k].as_str().unwrap_or("");
        let system = format!("You turn questions about a building's access control system into one search plan. Today is {} ({}). Views: monitor (doors now), plans (floor plans), people, access (groups and schedules), devices (terminals), cameras, visitors, zones (areas and who is inside now, interlocks, fire alarm and muster list, lifts, guarded areas), attendance (working time: late, absent, overtime, leave; use from and to), events (the history of entries), settings, help. Use view \"events\" for anything about who went where or when, with filters; use \"by\" to count events per person, door, day, hour or class. Dates are YYYY-MM-DD, times HH:MM, unused texts are empty. \"say\" is one short sentence in the language of the question that says what is being shown; never state results, you do not know them. Doors: {}. Departments: {}. If a question continues the one before, keep its filters.",
            day(0), chrono::Local::now().format("%A"), w.doors.join("; "), w.departments.join("; "));
        let ask = if before.is_object() { format!("Previous plan: {before}\nQuestion: {q}") } else { q.to_string() };
        let wait = Duration::from_secs(90);
        let send = |url: String, headers: &[(&str, &str)], body: Value| -> Result<Value, String> {
            let mut h = vec![("Content-Type", "application/json")];
            h.extend_from_slice(headers);
            let r = net::client::ask("POST", &url, &h, body.to_string().as_bytes(), wait, false)?;
            let v: Value = serde_json::from_slice(&r.body).unwrap_or_default();
            if r.status == 200 { Ok(v) } else { Err(format!("HTTP {} {}", r.status, v["error"]["message"].as_str().or(v["error"].as_str()).unwrap_or(""))) }
        };
        let text = if g("kind") == "anthropic" {
            let model = if g("model").is_empty() { "claude-opus-5-6" } else { g("model") };
            let v = send(format!("{}/v1/messages", g("url").trim_end_matches("/v1")), &[("x-api-key", key), ("anthropic-version", "2026-10-21"), ("anthropic-beta", "server-side-fallback-2026-07-01")],
                json!({ "model": model, "max_tokens": 8000, "fallbacks": "default", "system": system, "output_config": { "effort": "low", "format": { "type": "json_schema", "schema": schema() } }, "messages": [{ "role": "user", "content": ask }] }))?;
            if v["stop_reason"] != "end_turn" { return Err(format!("no answer ({})", v["stop_reason"].as_str().unwrap_or("?"))) }
            v["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<String>()
        } else {
            let auth = format!("Bearer {key}");
            let headers: Vec<(&str, &str)> = if key.is_empty() { vec![] } else { vec![("Authorization", &auth)] };
            let v = send(format!("{}/chat/completions", g("url")), &headers, json!({ "model": g("model"), "messages": [{ "role": "system", "content": system }, { "role": "user", "content": ask }], "response_format": { "type": "json_schema", "json_schema": { "name": "plan", "strict": true, "schema": schema() } } }))?;
            v["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string()
        };
        serde_json::from_str(&text).map_err(|_| "the answer was not a plan".to_string())
    }

    /// { question, before } → the plan, what was found, and which way it was made.
    pub(crate) fn assist(&self, b: &Value) -> Result<Value, Fail> {
        let q: String = b["question"].as_str().unwrap_or("").trim().chars().take(500).collect();
        if q.is_empty() { return fail(400, "question") }
        let (w, ai, key) = self.work(|c| {
            let names = |sql: &str| -> Result<Vec<String>, Fail> { Ok(db::rows(c, sql, ())?.iter().filter_map(|r| r["name"].as_str().map(String::from)).filter(|n| !n.is_empty()).collect()) };
            Ok((Words { doors: names("SELECT name FROM doors")?, departments: levels(&names("SELECT DISTINCT department AS name FROM people WHERE visitor IS NULL")?), people: names("SELECT name FROM people WHERE visitor IS NULL")? }, self.ai_settings(c)?, self.sealed(c, "aiKey")?))
        })?;
        let (mut source, mut problem) = ("rules", String::new());
        let plan = if ai["kind"] == "none" { rules(&q, &w) } else {
            match self.ask_ai(&ai, &key, &q, &b["before"], &w) { Ok(p) => { source = "ai"; p } Err(e) => { problem = e; rules(&q, &w) } }
        };
        let plan = check(&plan);
        let found = self.work(|c| found(c, &plan))?;
        Ok(json!({ "plan": plan, "found": found, "source": source, "problem": problem }))
    }
}

fn found(c: &Db, plan: &Value) -> Result<Value, Fail> {
    let f: HashMap<String, String> = plan["filters"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect();
    match plan["view"].as_str().unwrap_or("") {
        "events" => {
            let (w, p) = crate::api::event_filter(&f);
            let total = db::number(c, &format!("SELECT count(*) FROM events e WHERE {w}"), p.clone())?;
            let column = match plan["by"].as_str() { Some("person") => "e.name", Some("door") => "e.door", Some("day") => "substring(e.at, 1, 10)", Some("hour") => "substring(e.at, 12, 2)", Some("class") => "e.class", _ => return Ok(json!({ "total": total, "rows": crate::api::events(c, &f, 8)? })) };
            let order = if matches!(plan["by"].as_str(), Some("day" | "hour")) { "x" } else { "n DESC" };
            let by = db::rows(c, &format!("SELECT {column} AS x, count(*) AS n FROM events e WHERE {w} AND {column} <> '' GROUP BY {column} ORDER BY {order} LIMIT 31"), p)?;
            Ok(json!({ "total": total, "by": by }))
        }
        "people" => {
            let like = |k: &str| format!("%{}%", f.get(k).map_or("", String::as_str));
            let p = params![like("person"), like("department"), like("text")];
            let w = "visitor IS NULL AND name LIKE ?1 AND department LIKE ?2 AND (name LIKE ?3 OR pin LIKE ?3 OR card LIKE ?3)";
            Ok(json!({ "total": db::number(c, &format!("SELECT count(*) FROM people WHERE {w}"), p.clone())?, "rows": db::rows(c, &format!("SELECT id, pin, name, department, active FROM people WHERE {w} ORDER BY name LIMIT 8"), p)? }))
        }
        "visitors" => Ok(json!({ "total": db::number(c, "SELECT count(*) FROM visitors", ())?, "here": db::number(c, "SELECT count(*) FROM visitors WHERE state = 'in'", ())? })),
        "zones" => Ok(json!({ "total": db::number(c, "SELECT count(*) FROM zones", ())?, "inside": db::number(c, "SELECT count(DISTINCT pin) FROM presence WHERE inside = 1", ())? })),
        "devices" => Ok(json!({ "total": db::number(c, "SELECT count(*) FROM devices", ())?, "offline": db::number(c, "SELECT count(*) FROM devices WHERE seen < ?1", [crate::now() - crate::OFFLINE_AFTER])? })),
        "cameras" => Ok(json!({ "total": db::number(c, "SELECT count(*) FROM cameras", ())? })),
        _ => Ok(json!({})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn w() -> Words { Words { doors: vec!["정문".into(), "Server room".into()], departments: vec!["개발팀".into()], people: vec!["김하늘".into()] } }

    #[test]
    fn questions_become_plans() {
        let p = rules("어제 18시 이후 정문에서 거부된 기록", &w());
        assert_eq!((p["view"].as_str(), p["filters"]["class"].as_str(), p["filters"]["door"].as_str(), p["filters"]["hourFrom"].as_str(), p["filters"]["from"].as_str()), (Some("events"), Some("denied"), Some("정문"), Some("18:00"), Some(day(1).as_str())));
        assert_eq!(rules("최근 7일간 문별 출입 횟수", &w())["by"], "door");
        assert_eq!(rules("개발팀 직원 보여줘", &w())["view"], "people");
        assert_eq!(rules("김하늘 오늘 들어온 시간", &w())["filters"]["person"], "김하늘");
        assert_eq!(rules("denied entries at the server room today", &w())["filters"]["door"], "Server room");
        assert_eq!(rules("카메라 보여줘", &w())["view"], "cameras");
        assert_eq!(["지금 안에 있는 사람", "이번 달 지각한 사람", "오늘 온 방문자", "who is inside now"].map(|q| rules(q, &w())["view"].as_str().unwrap().to_string()), ["zones", "attendance", "visitors", "zones"]);
    }
    #[test]
    fn plans_are_checked() {
        let p = check(&json!({ "view": "drop table", "by": "x", "from": "2026-99-01", "class": "' OR 1", "door": "정문", "sql": "DELETE" }));
        assert_eq!(p, json!({ "view": "events", "by": "none", "filters": { "door": "정문" }, "say": "" }));
    }
}
