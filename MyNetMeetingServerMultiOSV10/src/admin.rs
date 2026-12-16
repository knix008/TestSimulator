//! What the server's window and its web console (/admin) may do: one call per command, the same for
//! both. The web console reaches it through POST /api/admin/<command> after a login (http.rs); the
//! desktop program calls it directly. `who` names the caller in the log.

use crate::hub::Hub;
use crate::config::now_ms;
use serde_json::{json, Value};
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

/// The commands, for the console's checks (an unknown one is an error).
pub const COMMANDS: &[&str] = &[
    "status", "meetings", "clients", "logs", "clearLogs", "config", "setConfig", "start", "stop", "restart", "end", "kick", "scheduled", "unschedule", "history",
    "deleteHistory", "clearHistory", "recordings", "deleteRecording", "summary", "attendance", "certificate", "newCertificate", "importCertificate", "testAi", "addresses",
    "adminAccount", "setAdminAccount", "checkAdmin", "users", "addUser", "setUser", "deleteUser", "createApiKey", "deleteApiKey", "webhookLog", "testWebhook", "testEmail", "cluster", "database", "testDatabase",
    "groups", "saveGroup", "deleteGroup", "createScimToken", "deleteScimToken", "testLdap", "surveys", "deleteSurvey", "polls", "resetTwoFactor", "adminTotpStart", "adminTotpOn", "adminTotpOff",
    "clips", "deleteClip", "docs", "deleteDoc", "retention", "holdTargets", "addHold", "liftHold", "recordMeeting",
    "watchStart", "watchSignal", "watchPoll", "watchStop",
];

/// The console's second step (totp.rs), when it is on: Err says that a code is needed, or is wrong.
pub fn second_step(hub: &Hub, code: &str) -> Result<(), String> {
    let mut c = hub.cfg.lock().unwrap();
    if !c.admin_two_factor.on {
        return Ok(());
    }
    if code.trim().is_empty() {
        return Err("admin.codeNeeded".into());
    }
    if !c.admin_two_factor.check_any(code, now_ms()) {
        drop(c);
        std::thread::sleep(Duration::from_secs(1));
        return Err("admin.wrongCode".into());
    }
    save_config(hub, &c);
    Ok(())
}

fn save_config(hub: &Hub, c: &crate::config::Config) {
    if let Some(path) = &hub.cfg_path {
        let _ = c.save(path);
    }
}

pub fn call(hub: &Arc<Hub>, cmd: &str, args: &Value, who: &str) -> Result<Value, String> {
    let str_arg = |k: &str| args.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let num_arg = |k: &str| args.get(k).and_then(|x| x.as_u64()).unwrap_or(0);
    match cmd {
        "status" => {
            let mut v = hub.status();
            v["addresses"] = json!(addresses());
            v["customCertificate"] = json!(crate::tls::is_custom(&hub.data_dir));
            Ok(v)
        }
        "meetings" => Ok(hub.meetings()),
        "clients" => {
            let st = hub.state.lock().unwrap();
            let mut list: Vec<Value> = st
                .clients
                .values()
                .filter(|c| c.hello)
                .map(|c| json!({ "id": c.id, "name": c.name, "device": c.device, "address": c.address, "connectedAt": c.connected_at, "meeting": c.meeting }))
                .collect();
            list.sort_by_key(|c| c["connectedAt"].as_u64().unwrap_or(0));
            Ok(Value::Array(list))
        }
        "logs" => Ok(json!(hub.log.after(num_arg("after")))),
        "clearLogs" => {
            hub.log.clear();
            Ok(json!(true))
        }
        "config" => Ok(hub.cfg().public_view()),
        "users" => {
            let st = hub.state.lock().unwrap();
            let mut list: Vec<Value> = st.accounts.list.iter().map(|a| a.view()).collect();
            list.sort_by(|a, b| a["email"].as_str().cmp(&b["email"].as_str()));
            Ok(Value::Array(list))
        }
        "addUser" => add_user(hub, args, who),
        "database" => Ok(hub.database_status()),
        // Connects with the settings given (the kept password when none is given) and tells the version.
        "testDatabase" => {
            let mut c = hub.cfg();
            c.apply_db(args);
            let mut db = crate::db::open_configured(&c, &hub.data_dir).map_err(|e| format!("db.connect: {e}"))?;
            let version = db.version()?;
            Ok(json!({ "kind": c.db_kind, "version": version }))
        }
        "adminAccount" => {
            let c = hub.cfg();
            Ok(json!({ "user": c.admin_user, "default": c.admin_is_default() }))
        }
        // The desktop window's sign-in (the browser's goes through /api/admin/login).
        "checkAdmin" => {
            let c = hub.cfg();
            if c.check_admin_login(&str_arg("user"), &str_arg("password")) {
                second_step(hub, &str_arg("code"))?;
                Ok(json!({ "user": c.admin_user, "default": c.admin_is_default() }))
            } else {
                std::thread::sleep(std::time::Duration::from_secs(1));
                Err("admin.wrongPassword".into())
            }
        }
        // A new ID and/or password for the console; the present password proves who asks.
        "setAdminAccount" => {
            let user = str_arg("user").trim().to_lowercase();
            let password = str_arg("password");
            if !crate::accounts::valid_login(&user) {
                return Err("admin.badUser".into());
            }
            if !password.is_empty() && password.chars().count() < 4 {
                return Err("admin.shortPassword".into());
            }
            let mut c = hub.cfg.lock().unwrap();
            if !c.check_admin(&str_arg("current")) {
                return Err("admin.wrongPassword".into());
            }
            c.admin_user = user.clone();
            if !password.is_empty() {
                c.set_admin_password(&password);
            }
            if let Some(path) = &hub.cfg_path {
                let _ = c.save(path);
            }
            let default = c.admin_is_default();
            drop(c);
            hub.log.info(format!("{who} changed the admin console's sign-in (ID {user})"));
            Ok(json!({ "user": user, "default": default }))
        }
        // The console's own second step: a secret for the authenticator app, then a code of it.
        "adminTotpStart" => {
            let mut c = hub.cfg.lock().unwrap();
            if c.admin_two_factor.on {
                return Err("admin.twoFactorIsOn".into());
            }
            c.admin_two_factor = crate::totp::TwoFactor::start();
            let secret = c.admin_two_factor.secret.clone();
            save_config(hub, &c);
            Ok(json!({ "secret": secret, "uri": crate::totp::uri(&secret, &c.name, &c.admin_user) }))
        }
        "adminTotpOn" | "adminTotpOff" => {
            let mut c = hub.cfg.lock().unwrap();
            let on = cmd == "adminTotpOn";
            let right = if on { c.admin_two_factor.check(&str_arg("code"), now_ms()) } else { c.admin_two_factor.check_any(&str_arg("code"), now_ms()) };
            if !right {
                return Err("admin.wrongCode".into());
            }
            let codes = if on {
                c.admin_two_factor.on = true;
                c.admin_two_factor.new_recovery()
            } else {
                c.admin_two_factor = Default::default();
                Vec::new()
            };
            save_config(hub, &c);
            drop(c);
            hub.log.info(format!("{who} turned the console's two-step sign-in {}", if on { "on" } else { "off" }));
            Ok(json!({ "on": on, "recovery": codes }))
        }
        // Someone lost their phone and the recovery codes: their account signs in with the password alone.
        "resetTwoFactor" => {
            let mut st = hub.state.lock().unwrap();
            let a = st.accounts.get_mut(&str_arg("id")).ok_or("account.notFound")?;
            a.two_factor = Default::default();
            let view = a.view();
            hub.save_accounts(&st);
            drop(st);
            hub.log.warn(format!("{who} turned an account's two-step sign-in off"));
            Ok(view)
        }
        "groups" => {
            let st = hub.state.lock().unwrap();
            Ok(json!(st.accounts.groups.iter().map(|g| g.view()).collect::<Vec<_>>()))
        }
        "saveGroup" => save_group(hub, args, who),
        "deleteGroup" => {
            let mut st = hub.state.lock().unwrap();
            let before = st.accounts.groups.len();
            st.accounts.groups.retain(|g| g.id != str_arg("id"));
            if st.accounts.groups.len() == before {
                return Err("group.notFound".into());
            }
            hub.save_accounts(&st);
            hub.log.info(format!("{who} removed a group"));
            Ok(json!(true))
        }
        // The organization's identity service signs in with this token (shown once; a new one replaces it).
        "createScimToken" => {
            let token = format!("scim_{}{}", crate::config::new_salt(), crate::config::new_salt());
            let mut c = hub.cfg.lock().unwrap();
            c.scim_hash = crate::api::key_hash(&token);
            save_config(hub, &c);
            drop(c);
            hub.log.info(format!("{who} made a token for account provisioning (SCIM)"));
            Ok(json!({ "token": token, "url": format!("{}/scim/v2", hub.base_url()) }))
        }
        "deleteScimToken" => {
            let mut c = hub.cfg.lock().unwrap();
            c.scim_hash.clear();
            save_config(hub, &c);
            drop(c);
            hub.log.info(format!("{who} turned account provisioning (SCIM) off"));
            Ok(json!(true))
        }
        // The directory with the settings as typed (the kept password when none is given).
        "testLdap" => {
            let mut c = hub.cfg();
            let kept = c.ldap_bind_password.clone();
            c.apply(args);
            if str_arg("ldapBindPassword").is_empty() {
                c.ldap_bind_password = kept;
            }
            if !crate::ldap::configured(&c) {
                return Err("ldap.off".into());
            }
            let found = crate::ldap::test(&c, &str_arg("login"))?;
            Ok(json!({ "found": found.map(|p| json!({ "dn": p.dn, "login": p.login, "name": p.name, "email": p.email, "groups": p.groups })) }))
        }
        "surveys" => {
            let st = hub.state.lock().unwrap();
            Ok(json!(st.surveys.iter().rev().map(|r| { let mut v = r.view(); v["csv"] = json!(r.csv()); v }).collect::<Vec<_>>()))
        }
        "deleteSurvey" => {
            let mut st = hub.state.lock().unwrap();
            if st.surveys.iter().any(|r| r.id == str_arg("id") && st.holds.on("meeting", &r.code)) {
                return Err("hold.kept".into());
            }
            let before = st.surveys.len();
            st.surveys.retain(|r| r.id != str_arg("id"));
            if st.surveys.len() == before {
                return Err("survey.notFound".into());
            }
            hub.save_surveys(&st);
            Ok(json!(true))
        }
        // A meeting's polls as a table file (live or finished).
        "polls" => {
            let st = hub.state.lock().unwrap();
            let (code, at) = (str_arg("code"), num_arg("startedAt"));
            let live = st.meetings.get(&code).filter(|m| m.started_at == at || at == 0).map(|m| crate::model::polls_csv(&m.polls));
            live.or_else(|| st.history.iter().find(|f| f.code == code && (f.started_at == at || at == 0)).map(|f| f.polls_csv.clone())).map(Value::String).ok_or_else(|| "meeting.notFound".to_string())
        }
        // Clips and documents: who made them, how much there is; the console does not show what is in them.
        "clips" => {
            let st = hub.state.lock().unwrap();
            Ok(json!(st.clips.iter().rev().map(|c| json!({ "id": c.id, "title": c.title, "by": c.owner_name, "at": c.at, "bytes": c.bytes, "ms": c.ms, "everyone": c.everyone, "link": c.link, "people": c.members.len(), "views": c.views, "held": st.holds.clip(c) })).collect::<Vec<_>>()))
        }
        "docs" => {
            let st = hub.state.lock().unwrap();
            Ok(json!(st.docs.iter().rev().map(|d| json!({ "id": d.id, "title": d.title, "by": d.owner_name, "at": d.at, "changedBy": d.by, "chars": d.chars, "everyone": d.everyone, "people": d.members.len(), "held": st.holds.doc(d) })).collect::<Vec<_>>()))
        }
        "deleteClip" => {
            let mut st = hub.state.lock().unwrap();
            let c = st.clips.iter().find(|c| c.id == str_arg("id")).cloned().ok_or("clip.notFound")?;
            if st.holds.clip(&c) {
                return Err("hold.kept".into());
            }
            hub.clip_remove(&mut st, &c.id);
            hub.log.info(format!("{who} deleted the clip \"{}\"", c.title));
            Ok(json!(true))
        }
        "deleteDoc" => {
            let mut st = hub.state.lock().unwrap();
            let d = st.docs.iter().find(|d| d.id == str_arg("id")).cloned().ok_or("doc.notFound")?;
            if st.holds.doc(&d) {
                return Err("hold.kept".into());
            }
            hub.doc_remove(&mut st, &d.id);
            hub.log.info(format!("{who} deleted the document \"{}\"", d.title));
            Ok(json!(true))
        }
        "retention" => Ok(hub.retention_view(args)),
        "holdTargets" => Ok(hub.hold_targets()),
        "addHold" => hub.add_hold(args, who),
        "liftHold" => hub.lift_hold(&str_arg("id"), who),
        "setUser" => set_user(hub, args, who),
        "deleteUser" => {
            let mut st = hub.state.lock().unwrap();
            let id = str_arg("id");
            if st.accounts.get(&id).is_none() {
                return Err("account.notFound".into());
            }
            hub.delete_account(&mut st, &id);
            hub.log.info(format!("{who} removed an account"));
            Ok(json!(true))
        }
        "createApiKey" => {
            let name = str_arg("name");
            if name.trim().is_empty() {
                return Err("api.noName".into());
            }
            let (key, entry) = crate::api::new_key(&name, &str_arg("scope"));
            let mut c = hub.cfg.lock().unwrap();
            if c.api_keys.len() >= 50 {
                return Err("api.tooMany".into());
            }
            c.api_keys.push(entry.clone());
            if let Some(path) = &hub.cfg_path {
                let _ = c.save(path);
            }
            drop(c);
            hub.log.info(format!("{who} made the API key \"{}\" ({})", entry.name, entry.scope));
            // The key itself is shown this once.
            Ok(json!({ "id": entry.id, "name": entry.name, "scope": entry.scope, "prefix": entry.prefix, "key": key }))
        }
        "deleteApiKey" => {
            let id = str_arg("id");
            let mut c = hub.cfg.lock().unwrap();
            let before = c.api_keys.len();
            c.api_keys.retain(|k| k.id != id);
            if c.api_keys.len() == before {
                return Err("api.notFound".into());
            }
            if let Some(path) = &hub.cfg_path {
                let _ = c.save(path);
            }
            drop(c);
            hub.log.info(format!("{who} removed an API key"));
            Ok(json!(true))
        }
        "webhookLog" => Ok(json!(hub.deliveries.recent())),
        "testWebhook" => {
            let cfg = hub.cfg();
            let hook = cfg.webhooks.iter().find(|h| h.id == str_arg("id")).cloned().ok_or("webhook.notFound")?;
            let record = crate::webhook::deliver(&hook, &cfg.name, "test", &json!({ "by": who }), &[]);
            hub.deliveries.add(record.clone());
            if record["ok"] == true {
                Ok(record)
            } else {
                Err(format!("webhook.failed: {}", record["error"].as_str().unwrap_or("")))
            }
        }
        "testEmail" => {
            let to = str_arg("to");
            if !crate::accounts::valid_email(&to) {
                return Err("mail.noRecipient".into());
            }
            let cfg = hub.cfg();
            let m = crate::mail::compose(vec![to.clone()], &format!("{} — test mail · 시험 메일", cfg.name), "It works · 메일이 잘 갑니다", &["This mail came from the meeting server's settings. · 회의 서버의 설정으로 보낸 메일입니다.".into()], None, &cfg.name);
            crate::mail::send(&cfg, &m)?;
            hub.log.info(format!("{who} sent a test mail to {to}"));
            Ok(json!(true))
        }
        "cluster" => {
            let cfg = hub.cfg();
            Ok(json!({ "on": crate::cluster::on(&cfg), "id": cfg.cluster_id, "url": crate::cluster::own_url(hub, &cfg), "fingerprint": hub.fingerprint(), "peers": hub.cluster.view() }))
        }
        "setConfig" => set_config(hub, args, who),
        "start" => {
            if hub.listening.load(Ordering::SeqCst) {
                return Ok(hub.status());
            }
            crate::bind(hub).map_err(|e| format!("server.bind: {e}"))?;
            hub.log.info(format!("{who} started the server"));
            Ok(hub.status())
        }
        "stop" => {
            if hub.listening.load(Ordering::SeqCst) {
                hub.log.info(format!("{who} stopped the server"));
                crate::unbind(hub);
            }
            Ok(hub.status())
        }
        "restart" => {
            hub.log.info(format!("{who} restarted the server"));
            crate::unbind(hub);
            crate::bind(hub).map_err(|e| format!("server.bind: {e}"))?;
            Ok(hub.status())
        }
        "end" => {
            let mut st = hub.state.lock().unwrap();
            let code = str_arg("code");
            if st.meetings.contains_key(&code) {
                hub.end_meeting(&mut st, &code, "endedByServer");
                hub.log.info(format!("{who} ended meeting {code}"));
                Ok(json!(true))
            } else {
                Err("meeting.notFound".into())
            }
        }
        "recordMeeting" => {
            let on = args.get("on").and_then(|x| x.as_bool()).unwrap_or(false);
            hub.record_from_server(&str_arg("code"), on)?;
            hub.log.info(format!("{who} {} the recording of {}", if on { "started" } else { "ended" }, str_arg("code")));
            Ok(json!(true))
        }
        "watchStart" => {
            let r = hub.watch_start(&str_arg("code"))?;
            hub.log.info(format!("{who} opened the picture of meeting {}", str_arg("code")));
            Ok(r)
        }
        "watchSignal" => hub.watch_signal(num_arg("id"), args.get("data").unwrap_or(&Value::Null)),
        "watchPoll" => hub.watch_poll(num_arg("id")),
        "watchStop" => {
            hub.watch_stop(num_arg("id"));
            Ok(json!(true))
        }
        "kick" => {
            let id = num_arg("id");
            let tx = hub.state.lock().unwrap().clients.get(&id).map(|c| c.tx.clone());
            match tx {
                Some(tx) => {
                    let _ = tx.send(json!({ "t": "forced", "action": "removedByServer" }).to_string());
                    hub.message(id, &json!({ "t": "leave" }).to_string());
                    hub.log.info(format!("{who} removed connection {id}"));
                    Ok(json!(true))
                }
                None => Err("client.gone".into()),
            }
        }
        "scheduled" => {
            let st = hub.state.lock().unwrap();
            Ok(json!(st
                .scheduled
                .iter()
                .map(|x| json!({ "code": x.code, "title": x.title, "start": x.start, "minutes": x.minutes, "repeat": x.repeat, "owner": x.owner, "hasPasscode": !x.passcode_hash.is_empty() }))
                .collect::<Vec<_>>()))
        }
        "unschedule" => {
            let mut st = hub.state.lock().unwrap();
            let code = str_arg("code");
            let before = st.scheduled.len();
            st.scheduled.retain(|x| x.code != code);
            if st.scheduled.len() == before {
                return Err("meeting.notFound".into());
            }
            hub.save_scheduled(&st);
            hub.log.info(format!("{who} cancelled the scheduled meeting {code}"));
            Ok(json!(true))
        }
        "history" => {
            let st = hub.state.lock().unwrap();
            Ok(json!(st
                .history
                .iter()
                .rev()
                .take(500)
                .map(|f| json!({ "code": f.code, "title": f.title, "startedAt": f.started_at, "endedAt": f.ended_at, "people": f.people, "hasSummary": !f.summary.is_empty(), "hasPolls": !f.polls_csv.is_empty() }))
                .collect::<Vec<_>>()))
        }
        "deleteHistory" => {
            let mut st = hub.state.lock().unwrap();
            let (code, at) = (str_arg("code"), num_arg("startedAt"));
            if st.holds.on("meeting", &code) {
                return Err("hold.kept".into());
            }
            let before = st.history.len();
            st.history.retain(|f| !(f.code == code && f.started_at == at));
            if st.history.len() == before {
                return Err("meeting.notFound".into());
            }
            hub.save_history(&st);
            Ok(json!(true))
        }
        "clearHistory" => {
            let mut st = hub.state.lock().unwrap();
            let holds = st.holds.clone();
            st.history.retain(|f| holds.on("meeting", &f.code));
            hub.save_history(&st);
            hub.log.info(format!("{who} cleared the meeting history"));
            Ok(json!(true))
        }
        "recordings" => {
            // With the files' paths: the server's window opens them and their folder.
            let media = hub.media.lock().unwrap();
            Ok(json!(media
                .recordings
                .iter()
                .rev()
                .map(|r| {
                    let mut v = r.view();
                    v["file"] = json!(media.dir.join(&r.file).to_string_lossy());
                    v["folder"] = json!(media.dir.to_string_lossy());
                    v
                })
                .collect::<Vec<_>>()))
        }
        "deleteRecording" => {
            let id = str_arg("id");
            let st = hub.state.lock().unwrap();
            let mut media = hub.media.lock().unwrap();
            if media.recordings.iter().any(|r| r.id == id && st.holds.recording(r)) {
                return Err("hold.kept".into());
            }
            if media.delete(&id) {
                hub.log.info(format!("{who} deleted cloud recording {id}"));
                Ok(json!(true))
            } else {
                Err("cloud.notFound".into())
            }
        }
        "summary" => {
            let st = hub.state.lock().unwrap();
            let (code, at) = (str_arg("code"), num_arg("startedAt"));
            st.history.iter().find(|f| f.code == code && (f.started_at == at || at == 0)).map(|f| Value::String(f.summary.clone())).ok_or_else(|| "meeting.notFound".to_string())
        }
        "attendance" => {
            let st = hub.state.lock().unwrap();
            let (code, at) = (str_arg("code"), num_arg("startedAt"));
            let live = st.meetings.get(&code).filter(|m| m.started_at == at || at == 0).map(|m| m.attendance_csv());
            live.or_else(|| st.history.iter().find(|f| f.code == code && (f.started_at == at || at == 0)).map(|f| f.attendance_csv.clone()))
                .map(Value::String)
                .ok_or_else(|| "meeting.notFound".to_string())
        }
        "certificate" => Ok(json!({ "fingerprint": hub.fingerprint(), "custom": crate::tls::is_custom(&hub.data_dir), "dataDir": hub.data_dir.to_string_lossy() })),
        "newCertificate" => {
            let id = crate::tls::regenerate(&hub.data_dir, &crate::config::host_name())?;
            use_identity(hub, id, who, "made a new certificate")
        }
        "importCertificate" => {
            let id = crate::tls::import(&hub.data_dir, &str_arg("cert"), &str_arg("key"))?;
            use_identity(hub, id, who, "imported a certificate")
        }
        "testAi" => {
            let mut cfg = hub.cfg();
            // The fields as typed (not yet saved) may be tried.
            if args.get("aiUrl").is_some() {
                let key = cfg.ai_key.clone();
                cfg.apply(args);
                if args.get("aiKey").and_then(|k| k.as_str()).is_none_or(|k| k.is_empty()) {
                    cfg.ai_key = key;
                }
            }
            if !crate::ai::configured(&cfg) {
                return Err("ai.off".into());
            }
            let started = now_ms();
            let text = crate::ai::complete(&cfg, "Answer with one short word.", "Say OK.", Duration::from_secs(30))?;
            Ok(json!({ "text": text.chars().take(200).collect::<String>(), "ms": now_ms().saturating_sub(started) }))
        }
        "addresses" => Ok(json!(addresses())),
        _ => Err("unknown".into()),
    }
}

/// Saves the settings; when the sockets depend on what changed (port, this computer only, SIP), opens
/// them again. A port that cannot be opened puts those settings back and says why.
/// A new account from the console (or the REST API): any sign-up policy, any role.
pub fn add_user(hub: &Arc<Hub>, args: &Value, who: &str) -> Result<Value, String> {
    let s = |k: &str| args.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let mut st = hub.state.lock().unwrap();
    let a = st.accounts.create_user(&s("login"), &s("email"), &s("name"), &s("password"), &s("role")).map_err(str::to_string)?;
    hub.make_pmi(&mut st, &a.id);
    hub.save_accounts(&st);
    let view = st.accounts.get(&a.id).map(|a| a.view()).unwrap_or_default();
    drop(st);
    hub.log.info(format!("{who} added the account {}", if a.login.is_empty() { &a.email } else { &a.login }));
    hub.event("account.created", json!({ "id": a.id, "login": a.login, "email": a.email, "name": a.name, "sso": false }));
    Ok(view)
}

/// A group of accounts and its policy (groups.rs): a new one without `id`.
pub fn save_group(hub: &Arc<Hub>, args: &Value, who: &str) -> Result<Value, String> {
    let name: String = args.get("name").and_then(|x| x.as_str()).unwrap_or("").trim().chars().take(80).collect();
    let id = args.get("id").and_then(|x| x.as_str()).unwrap_or("");
    let mut st = hub.state.lock().unwrap();
    if !name.is_empty() && st.accounts.groups.iter().any(|g| g.id != id && g.name.eq_ignore_ascii_case(&name)) {
        return Err("group.exists".into());
    }
    let i = if id.is_empty() {
        if name.is_empty() {
            return Err("group.noName".into());
        }
        st.accounts.groups.push(crate::groups::Group { id: crate::media::new_id(), ..Default::default() });
        st.accounts.groups.len() - 1
    } else {
        st.accounts.groups.iter().position(|g| g.id == id).ok_or("group.notFound")?
    };
    let members: Option<Vec<String>> = args.get("members").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|m| m.as_str()).filter(|m| st.accounts.get(m).is_some()).map(String::from).collect());
    let g = &mut st.accounts.groups[i];
    if !name.is_empty() {
        g.name = name;
    }
    if let Some(m) = members {
        g.members = m;
    }
    if let Some(p) = args.get("policy").filter(|p| p.is_object()) {
        g.policy = crate::groups::Policy::from_value(p);
    }
    if let Some(f) = args.get("followLdap").and_then(|x| x.as_bool()) {
        g.follow_ldap = f;
    }
    let view = g.view();
    hub.save_accounts(&st);
    drop(st);
    hub.log.info(format!("{who} changed the group {}", view["name"].as_str().unwrap_or("")));
    Ok(view)
}

/// Changes an account: its name, role, whether it is disabled, a new password.
pub fn set_user(hub: &Arc<Hub>, args: &Value, who: &str) -> Result<Value, String> {
    let id = args.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let mut st = hub.state.lock().unwrap();
    let password = args.get("password").and_then(|x| x.as_str()).unwrap_or("").to_string();
    if !password.is_empty() && password.chars().count() < crate::accounts::MIN_PASSWORD {
        return Err("account.weakPassword".into());
    }
    if st.accounts.get(&id).is_none() {
        return Err("account.notFound".into());
    }
    let login = args.get("login").and_then(|x| x.as_str()).map(|x| x.trim().to_lowercase());
    if let Some(l) = login.as_deref().filter(|l| !l.is_empty()) {
        if !crate::accounts::valid_login(l) {
            return Err("account.badLogin".into());
        }
        if st.accounts.login_taken(l, &id) {
            return Err("account.exists".into());
        }
    }
    let email = args.get("email").and_then(|x| x.as_str()).map(|x| x.trim().to_lowercase());
    if let Some(e) = email.as_deref().filter(|e| !e.is_empty()) {
        if !crate::accounts::valid_email(e) {
            return Err("account.badEmail".into());
        }
        if st.accounts.login_taken(e, &id) {
            return Err("account.exists".into());
        }
    }
    let a = st.accounts.get_mut(&id).ok_or("account.notFound")?;
    if let Some(l) = login.filter(|l| !l.is_empty()) {
        a.login = l;
    }
    if let Some(e) = email {
        if !e.is_empty() || !a.login.is_empty() {
            a.email = e;
        }
    }
    if let Some(n) = args.get("name").and_then(|x| x.as_str()).map(str::trim).filter(|n| !n.is_empty()) {
        a.name = n.chars().take(60).collect();
    }
    if let Some(r) = args.get("role").and_then(|x| x.as_str()).filter(|r| *r == "admin" || *r == "user") {
        a.role = r.to_string();
    }
    let disabled = args.get("disabled").and_then(|x| x.as_bool());
    if let Some(d) = disabled {
        a.disabled = d;
    }
    if !password.is_empty() {
        a.password = crate::accounts::hash_password(&password);
    }
    let view = a.view();
    if disabled == Some(true) || !password.is_empty() {
        st.accounts.end_sessions_of(&id, "");
        for c in st.clients.values_mut().filter(|c| c.account.as_deref() == Some(id.as_str())) {
            c.account = None;
        }
    }
    hub.save_accounts(&st);
    drop(st);
    hub.log.info(format!("{who} changed an account"));
    Ok(view)
}

fn set_config(hub: &Arc<Hub>, args: &Value, who: &str) -> Result<Value, String> {
    // What apply() would leave out is refused as a whole, so the GUI never shows a change that was not made.
    let n = |k: &str| args.get(k).and_then(|x| x.as_u64());
    if args.get("rtpPortMin").is_some() || args.get("rtpPortMax").is_some() {
        let (a, b) = (n("rtpPortMin").unwrap_or(u64::MAX), n("rtpPortMax").unwrap_or(u64::MAX));
        if !((a == 0 && b == 0) || ((1024..=65535).contains(&a) && b <= 65535 && b > a)) {
            return Err("config.rtpRange".into());
        }
    }
    if let Some(x) = args.get("ssoIssuer").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !crate::sso::issuer_ok(x) {
            return Err("config.ssoIssuer".into());
        }
    }
    if let Some(x) = args.get("samlIdpUrl").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !crate::outnet::parse_url(x).is_some_and(|u| u.scheme == "https" || u.scheme == "http") {
            return Err("config.samlIdpUrl".into());
        }
    }
    if let Some(x) = args.get("samlIdpCert").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && crate::xmlsig::cert_key(x).is_err() {
            return Err("config.samlIdpCert".into());
        }
    }
    if let Some(x) = args.get("sipTrunk").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !crate::sip::valid_host_port(x) {
            return Err("config.sipTrunk".into());
        }
    }
    if let Some(x) = args.get("h323Gatekeeper").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !crate::sip::valid_host_port(x) {
            return Err("config.h323Gatekeeper".into());
        }
    }
    if let Some(x) = args.get("sipAddress").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && x.parse::<std::net::IpAddr>().is_err() {
            return Err("config.sipAddress".into());
        }
    }
    if let Some(x) = args.get("turnAddress").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && x.parse::<std::net::IpAddr>().is_err() {
            return Err("config.turnAddress".into());
        }
    }
    if let Some(x) = args.get("ldapUrl").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && crate::ldap::parse_url(x).is_none() {
            return Err("config.ldapUrl".into());
        }
    }
    if let Some(x) = args.get("ldapFilter").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !(x.contains("{login}") && crate::ldap::filter(&x.replace("{login}", "x")).is_some()) {
            return Err("config.ldapFilter".into());
        }
    }
    if let Some(x) = args.get("smtpHost").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !crate::sip::valid_host_port(x) {
            return Err("config.smtpHost".into());
        }
    }
    if let Some(x) = args.get("smtpFrom").and_then(|x| x.as_str()).map(str::trim) {
        if !x.is_empty() && !crate::accounts::valid_email(&crate::mail::address_of(x)) {
            return Err("config.smtpFrom".into());
        }
    }
    for k in ["publicUrl", "clusterUrl"] {
        if let Some(x) = args.get(k).and_then(|x| x.as_str()).map(str::trim) {
            let https_only = k == "clusterUrl";
            if !x.is_empty() && !crate::outnet::parse_url(x).is_some_and(|u| u.scheme == "https" || (!https_only && u.scheme == "http")) {
                return Err(format!("config.{k}"));
            }
        }
    }
    if let Some(list) = args.get("webhooks").and_then(|x| x.as_array()) {
        if list.iter().any(|w| !w.get("url").and_then(|x| x.as_str()).and_then(|u| crate::outnet::parse_url(u.trim())).is_some_and(|u| u.scheme == "https" || u.scheme == "http")) {
            return Err("config.webhookUrl".into());
        }
    }
    if let Some(list) = args.get("clusterPeers").and_then(|x| x.as_array()) {
        let ok = |p: &Value| p.get("url").and_then(|x| x.as_str()).and_then(|u| crate::outnet::parse_url(u.trim())).is_some_and(|u| u.scheme == "https") && p.get("fingerprint").and_then(|x| x.as_str()).is_some_and(|f| f.trim().len() == 95);
        if !list.iter().all(ok) {
            return Err("config.clusterPeer".into());
        }
    }
    let (before, after) = {
        let mut c = hub.cfg.lock().unwrap();
        let before = c.clone();
        c.apply(args);
        if let Some(p) = args.get("adminPassword").and_then(|x| x.as_str()).filter(|p| !p.is_empty()) {
            c.set_admin_password(p);
        }
        if args.get("clearAdminPassword").and_then(|x| x.as_bool()) == Some(true) {
            c.set_admin_password("");
        }
        if let Some(p) = args.get("createPassword").and_then(|x| x.as_str()) {
            c.set_create_password(p);
        }
        if let Some(path) = &hub.cfg_path {
            let _ = c.save(path);
        }
        (before, c.clone())
    };
    hub.log.info(format!("{who} changed the settings"));
    if before.network() != after.network() && hub.listening.load(Ordering::SeqCst) {
        if let Err(e) = crate::bind(hub) {
            let mut c = hub.cfg.lock().unwrap();
            c.port = before.port;
            c.public = before.public;
            c.sip_port = before.sip_port;
            c.h323_port = before.h323_port;
            if let Some(path) = &hub.cfg_path {
                let _ = c.save(path);
            }
            hub.log.warn(format!("The new network settings could not be used: {e}"));
            return Err(format!("server.bind: {e}"));
        }
    } else if (before.h323_gatekeeper != after.h323_gatekeeper || before.h323_alias != after.h323_alias || before.name != after.name) && hub.listening.load(Ordering::SeqCst) {
        // Register with the new gatekeeper (or under the new aliases); the sockets stay.
        crate::h323ras::start(hub, hub.generation.load(Ordering::SeqCst));
    }
    // Another database (or other connection settings): the records move there; one that cannot be
    // opened leaves everything as it was.
    let db_changed = before.db_kind != after.db_kind || before.db_conn(&before.db_kind) != after.db_conn(&after.db_kind);
    if db_changed && hub.cfg_path.is_some() {
        if let Err(e) = hub.use_database(&after) {
            let mut c = hub.cfg.lock().unwrap();
            c.db_kind = before.db_kind.clone();
            c.db_connections = before.db_connections.clone();
            if let Some(path) = &hub.cfg_path {
                let _ = c.save(path);
            }
            drop(c);
            hub.log.warn(format!("The database could not be used: {e}"));
            return Err(e);
        }
        hub.log.info(format!("{who} moved the records to {}", after.db_kind));
    }
    Ok(hub.cfg().public_view())
}

fn use_identity(hub: &Arc<Hub>, id: crate::tls::Identity, who: &str, what: &str) -> Result<Value, String> {
    crate::set_tls_config(id.config.clone());
    *hub.fingerprint.lock().unwrap() = id.fingerprint.clone();
    hub.log.info(format!("{who} {what}: fingerprint {}", id.fingerprint));
    Ok(json!({ "fingerprint": id.fingerprint, "custom": crate::tls::is_custom(&hub.data_dir) }))
}

/// The addresses an invitation may name: a server for this computer only is not reached by its network address.
pub fn reachable(public: bool) -> Vec<String> {
    if public {
        addresses()
    } else {
        vec!["127.0.0.1".into()]
    }
}

/// This computer's addresses people can reach it at: the one toward the network, then the loopback.
/// Every welcome names them, so they are found at most once a minute (a probe can be slow).
pub fn addresses() -> Vec<String> {
    static CACHE: std::sync::Mutex<Option<(std::time::Instant, Vec<String>)>> = std::sync::Mutex::new(None);
    let mut cache = CACHE.lock().unwrap();
    if let Some((at, list)) = cache.as_ref() {
        if at.elapsed() < std::time::Duration::from_secs(60) {
            return list.clone();
        }
    }
    let list = probe_addresses();
    *cache = Some((std::time::Instant::now(), list.clone()));
    list
}

fn probe_addresses() -> Vec<String> {
    let mut out = Vec::new();
    // No packet is sent: connecting a UDP socket only picks the route (and so the address).
    for probe in ["192.0.2.1:9", "[2001:db8::1]:9"] {
        let Ok(target) = probe.parse::<SocketAddr>() else { continue };
        let any: SocketAddr = if target.is_ipv4() { "0.0.0.0:0".parse().unwrap() } else { "[::]:0".parse().unwrap() };
        if let Ok(ip) = UdpSocket::bind(any).and_then(|s| s.connect(target).and_then(|_| s.local_addr())).map(|a| a.ip()) {
            if !ip.is_unspecified() && !ip.is_loopback() && !out.contains(&ip.to_string()) {
                out.push(ip.to_string());
            }
        }
    }
    out.push(IpAddr::from([127, 0, 0, 1]).to_string());
    out
}
