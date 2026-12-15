//! The REST API (/api/v1/…) for other programs: a calendar, a learning system, a chat bot. A key made
//! in the admin console goes in `Authorization: Bearer <key>`; a "read" key may only read. Answers
//! are JSON; errors are `{"error": "<code>"}` with 400, 401, 403, 404 or 409.
//!
//!   GET    /api/v1/status
//!   GET    /api/v1/meetings                       running meetings (with their people)
//!   GET    /api/v1/meetings/{code}
//!   DELETE /api/v1/meetings/{code}                end it for everyone
//!   GET    /api/v1/meetings/{code}/registrants
//!   POST   /api/v1/meetings/{code}/registrants    {name, email} → approved or pending (the meeting's mode)
//!   PATCH  /api/v1/meetings/{code}/registrants/{token}  {status: approved|denied|pending}
//!   POST   /api/v1/meetings/{code}/invite         {emails, message, passcode} → mail
//!   GET    /api/v1/scheduled
//!   POST   /api/v1/scheduled                      {title, start, minutes, repeat, passcode, settings, ownerEmail}
//!   PATCH  /api/v1/scheduled/{code}               {title, start, minutes, repeat, settings}
//!   DELETE /api/v1/scheduled/{code}
//!   GET    /api/v1/history[?code=]                finished meetings (attendance, summary)
//!   GET    /api/v1/recordings                     DELETE /api/v1/recordings/{id}
//!   GET    /api/v1/surveys[?code=]                what people answered after their meetings
//!   GET    /api/v1/groups                         groups of accounts and their policies
//!   POST   /api/v1/groups {name, members, policy} PATCH, DELETE /api/v1/groups/{id}
//!   GET    /api/v1/users   POST /api/v1/users {email, name, password, role}
//!   PATCH  /api/v1/users/{id} {name, role, disabled, password}   DELETE /api/v1/users/{id}

use crate::config::{now_ms, ApiKey};
use crate::hub::{clean, n, s, Hub};
use crate::model::{normalize_code, Settings};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub fn key_hash(key: &str) -> String {
    Sha256::digest(key.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// A new key: the key itself (shown once) and what the settings keep.
pub fn new_key(name: &str, scope: &str) -> (String, ApiKey) {
    let key = format!("mmk_{}{}", crate::config::new_salt(), &crate::config::new_salt()[..8]);
    let entry = ApiKey {
        id: crate::config::new_salt()[..12].to_string(),
        name: name.trim().chars().take(60).collect(),
        prefix: key[..10].to_string(),
        hash: key_hash(&key),
        scope: if scope == "read" { "read".into() } else { "write".into() },
        created_at: now_ms(),
    };
    (key, entry)
}

pub struct Answer {
    pub status: u16,
    pub body: Value,
}

fn ok(body: Value) -> Answer {
    Answer { status: 200, body }
}

fn err(status: u16, code: &str) -> Answer {
    Answer { status, body: json!({ "error": code }) }
}

/// One API request: the key is checked, then the route.
pub fn handle(hub: &Arc<Hub>, method: &str, path: &str, query: &std::collections::HashMap<String, String>, auth: &str, body: &[u8]) -> Answer {
    let cfg = hub.cfg();
    let key = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")).unwrap_or("").trim();
    let hash = key_hash(key);
    let Some(k) = cfg.api_keys.iter().find(|k| !key.is_empty() && crate::config::same(&k.hash, &hash)) else {
        return err(401, "api.key");
    };
    let write = method != "GET" && method != "HEAD";
    if write && k.scope != "write" {
        return err(403, "api.readOnly");
    }
    let args: Value = if body.is_empty() { json!({}) } else {
        match serde_json::from_slice(body) {
            Ok(v) => v,
            Err(_) => return err(400, "api.badJson"),
        }
    };
    let parts: Vec<&str> = path.trim_start_matches("/api/v1/").trim_end_matches('/').split('/').filter(|p| !p.is_empty()).collect();
    let who = format!("API key \"{}\"", k.name);
    let answer = route(hub, method, &parts, query, &args, &who);
    if write && answer.status < 300 {
        hub.log.info(format!("{who}: {method} {path}"));
    }
    answer
}

fn route(hub: &Arc<Hub>, method: &str, p: &[&str], query: &std::collections::HashMap<String, String>, args: &Value, who: &str) -> Answer {
    match (method, p) {
        ("GET", ["status"]) => {
            let st = hub.status();
            ok(json!({ "name": st["name"], "version": st["version"], "meetings": st["meetings"], "people": st["people"], "scheduled": st["scheduled"], "recordings": st["recordings"], "startedAt": st["startedAt"] }))
        }
        ("GET", ["meetings"]) => ok(json!({ "meetings": hub.meetings() })),
        ("GET", ["meetings", code]) => {
            let code = normalize_code(code).unwrap_or_default();
            match hub.meetings().as_array().and_then(|a| a.iter().find(|m| m["code"] == code).cloned()) {
                Some(m) => ok(m),
                None => err(404, "meeting.notFound"),
            }
        }
        ("DELETE", ["meetings", code]) => {
            let code = normalize_code(code).unwrap_or_default();
            let mut st = hub.state.lock().unwrap();
            if !st.meetings.contains_key(&code) {
                return err(404, "meeting.notFound");
            }
            hub.end_meeting(&mut st, &code, "endedByServer");
            hub.log.info(format!("{who} ended meeting {code}"));
            ok(json!({ "ended": code }))
        }
        ("GET", ["meetings", code, "registrants"]) => {
            let code = normalize_code(code).unwrap_or_default();
            let st = hub.state.lock().unwrap();
            ok(json!({ "registrants": st.registrants.get(&code).cloned().unwrap_or_default() }))
        }
        ("POST", ["meetings", code, "registrants"]) => {
            let code = normalize_code(code).unwrap_or_default();
            let mut st = hub.state.lock().unwrap();
            match hub.api_register(&mut st, &code, &s(args, "name"), &s(args, "email")) {
                Ok(r) => ok(json!({ "registrant": r, "joinUrl": format!("{}/#{code}?tk={}", hub.base_url(), r.token) })),
                Err(e) => err(if e == "meeting.notFound" { 404 } else { 400 }, &e),
            }
        }
        ("PATCH", ["meetings", code, "registrants", token]) => {
            let code = normalize_code(code).unwrap_or_default();
            let status = s(args, "status");
            if !["approved", "denied", "pending"].contains(&status.as_str()) {
                return err(400, "registration.badStatus");
            }
            let mut st = hub.state.lock().unwrap();
            match hub.decide_registration(&mut st, &code, token, &status) {
                Some(r) => ok(json!({ "registrant": r })),
                None => err(404, "registration.unknown"),
            }
        }
        ("POST", ["meetings", code, "invite"]) => {
            let code = normalize_code(code).unwrap_or_default();
            let cfg = hub.cfg();
            if !crate::mail::configured(&cfg) {
                return err(409, "mail.off");
            }
            let mut st = hub.state.lock().unwrap();
            if !st.meetings.contains_key(&code) && !st.scheduled.iter().any(|x| x.code == code) {
                return err(404, "meeting.notFound");
            }
            // The invitation goes as the server (no connection asked for it).
            let fake = hub.api_client(&mut st, who);
            hub.invite(&mut st, &cfg, fake, &code, args);
            st.clients.remove(&fake);
            ok(json!({ "invited": args.get("emails").and_then(|x| x.as_array()).map(|a| a.len()).unwrap_or(0) }))
        }
        ("GET", ["scheduled"]) => {
            let st = hub.state.lock().unwrap();
            let list: Vec<Value> = st.scheduled.iter().map(|x| scheduled_view(hub, x)).collect();
            ok(json!({ "scheduled": list }))
        }
        ("POST", ["scheduled"]) => {
            let mut st = hub.state.lock().unwrap();
            let owner = clean(&s(args, "owner"), 60);
            match hub.schedule_from(&mut st, args, if owner.is_empty() { "API" } else { &owner }) {
                Ok(item) => Answer { status: 201, body: scheduled_view(hub, &item) },
                Err(e) => err(400, &e),
            }
        }
        ("PATCH", ["scheduled", code]) => {
            let code = normalize_code(code).unwrap_or_default();
            let mut st = hub.state.lock().unwrap();
            let Some(i) = st.scheduled.iter().position(|x| x.code == code) else { return err(404, "meeting.notFound") };
            {
                let x = &mut st.scheduled[i];
                let t = clean(&s(args, "title"), 100);
                if !t.is_empty() {
                    x.title = t;
                }
                if n(args, "start") > 0 {
                    x.start = n(args, "start");
                }
                if n(args, "minutes") > 0 {
                    x.minutes = n(args, "minutes").clamp(5, 24 * 60);
                }
                let r = s(args, "repeat");
                if ["none", "daily", "weekly", "monthly", "always"].contains(&r.as_str()) {
                    x.repeat = r;
                }
                if let Some(set) = args.get("settings").filter(|v| v.is_object()) {
                    let mut merged = serde_json::to_value(&x.settings).unwrap_or_default();
                    if let (Some(m), Some(o)) = (merged.as_object_mut(), set.as_object()) {
                        for (k, v) in o {
                            if k != "e2ee" {
                                m.insert(k.clone(), v.clone());
                            }
                        }
                    }
                    x.settings = Settings::from_value(Some(&merged));
                }
            }
            hub.save_scheduled(&st);
            let calendar = st.scheduled[i].calendar.clone();
            hub.caldav_write(&mut st, &calendar, &code);
            ok(scheduled_view(hub, &st.scheduled[i]))
        }
        ("DELETE", ["scheduled", code]) => {
            let code = normalize_code(code).unwrap_or_default();
            let mut st = hub.state.lock().unwrap();
            let Some(i) = st.scheduled.iter().position(|x| x.code == code) else { return err(404, "meeting.notFound") };
            let x = st.scheduled.remove(i);
            hub.save_scheduled(&st);
            hub.caldav_write(&mut st, &x.calendar, &code);
            hub.event("meeting.unscheduled", json!({ "code": code, "title": x.title }));
            ok(json!({ "deleted": code }))
        }
        ("GET", ["history"]) => {
            let st = hub.state.lock().unwrap();
            let code = query.get("code").and_then(|c| normalize_code(c));
            let list: Vec<Value> = st.history.iter().rev().filter(|h| code.as_ref().is_none_or(|c| *c == h.code)).take(500).map(|h| json!(h)).collect();
            ok(json!({ "history": list }))
        }
        ("GET", ["recordings"]) => {
            let base = hub.base_url();
            let media = hub.media.lock().unwrap();
            let list: Vec<Value> = media.recordings.iter().map(|r| {
                let mut v = r.view();
                v["url"] = json!(format!("{base}{}", v["url"].as_str().unwrap_or("")));
                for k in ["textUrl", "srtUrl", "vttUrl", "chaptersUrl", "chaptersVttUrl"] {
                    if let Some(u) = v[k].as_str().map(|u| format!("{base}{u}")) {
                        v[k] = json!(u);
                    }
                }
                v
            }).collect();
            ok(json!({ "recordings": list }))
        }
        ("DELETE", ["recordings", id]) => {
            if hub.media.lock().unwrap().delete(id) {
                ok(json!({ "deleted": id }))
            } else {
                err(404, "cloud.notFound")
            }
        }
        ("GET", ["surveys"]) => {
            let st = hub.state.lock().unwrap();
            let code = query.get("code").and_then(|c| normalize_code(c));
            ok(json!({ "surveys": st.surveys.iter().rev().filter(|r| code.as_ref().is_none_or(|c| *c == r.code)).map(|r| r.view()).collect::<Vec<_>>() }))
        }
        ("GET", ["groups"]) => {
            let st = hub.state.lock().unwrap();
            ok(json!({ "groups": st.accounts.groups.iter().map(|g| g.view()).collect::<Vec<_>>() }))
        }
        ("POST", ["groups"]) | ("PATCH", ["groups", _]) => {
            let mut a = args.clone();
            a["id"] = json!(p.get(1).copied().unwrap_or(""));
            match crate::admin::save_group(hub, &a, who) {
                Ok(v) => Answer { status: if method == "POST" { 201 } else { 200 }, body: v },
                Err(e) => err(match e.as_str() { "group.notFound" => 404, "group.exists" => 409, _ => 400 }, &e),
            }
        }
        ("DELETE", ["groups", id]) => match crate::admin::call(hub, "deleteGroup", &json!({ "id": id }), who) {
            Ok(_) => ok(json!({ "deleted": id })),
            Err(e) => err(404, &e),
        },
        ("GET", ["users"]) => {
            let st = hub.state.lock().unwrap();
            ok(json!({ "users": st.accounts.list.iter().map(|a| a.view()).collect::<Vec<_>>() }))
        }
        ("POST", ["users"]) => match crate::admin::add_user(hub, args, who) {
            Ok(v) => Answer { status: 201, body: v },
            Err(e) => err(if e == "account.exists" { 409 } else { 400 }, e.as_str()),
        },
        ("PATCH", ["users", id]) => match crate::admin::set_user(hub, &json!({ "id": id, "name": args.get("name"), "role": args.get("role"), "disabled": args.get("disabled"), "password": args.get("password") }), who) {
            Ok(v) => ok(v),
            Err(e) => err(if e == "account.notFound" { 404 } else { 400 }, e.as_str()),
        },
        ("DELETE", ["users", id]) => {
            let mut st = hub.state.lock().unwrap();
            if st.accounts.get(id).is_none() {
                return err(404, "account.notFound");
            }
            hub.delete_account(&mut st, id);
            ok(json!({ "deleted": id }))
        }
        _ => err(404, "api.notFound"),
    }
}

fn scheduled_view(hub: &Hub, x: &crate::hub::Scheduled) -> Value {
    json!({
        "code": x.code, "title": x.title, "start": x.start, "minutes": x.minutes, "repeat": x.repeat, "hostKey": x.host_key,
        "hasPasscode": !x.passcode_hash.is_empty(), "settings": x.settings, "owner": x.owner, "account": x.account, "invitees": x.invitees,
        "joinUrl": hub.join_url(&x.code, ""), "calendar": x.calendar,
        "panelistKey": if x.settings.webinar { json!(crate::model::panelist_key(&x.host_key)) } else { Value::Null },
    })
}
