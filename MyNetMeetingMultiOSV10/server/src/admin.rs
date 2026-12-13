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
];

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
                .map(|f| json!({ "code": f.code, "title": f.title, "startedAt": f.started_at, "endedAt": f.ended_at, "people": f.people, "hasSummary": !f.summary.is_empty() }))
                .collect::<Vec<_>>()))
        }
        "deleteHistory" => {
            let mut st = hub.state.lock().unwrap();
            let (code, at) = (str_arg("code"), num_arg("startedAt"));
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
            st.history.clear();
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
            if hub.media.lock().unwrap().delete(&id) {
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
    Ok(hub.cfg().public_view())
}

fn use_identity(hub: &Arc<Hub>, id: crate::tls::Identity, who: &str, what: &str) -> Result<Value, String> {
    crate::set_tls_config(id.config.clone());
    *hub.fingerprint.lock().unwrap() = id.fingerprint.clone();
    hub.log.info(format!("{who} {what}: fingerprint {}", id.fingerprint));
    Ok(json!({ "fingerprint": id.fingerprint, "custom": crate::tls::is_custom(&hub.data_dir) }))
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
