//! The admin API: one JSON command set for the desktop window (through the app's host) and the
//! browser admin console (through the web port). Secrets never leave the server: the settings are
//! sent without passwords, and passwords are set with their own commands.

use crate::config::{hash_password, new_salt, Config};
use crate::server::{Cmd, Server};
use base64::Engine;
use serde_json::{json, Value};
use std::time::Duration;

fn arg_str<'a>(args: &'a Value, key: &str) -> &'a str {
    args.get(key).and_then(|v| v.as_str()).unwrap_or("")
}
fn arg_u64(args: &Value, key: &str) -> u64 {
    args.get(key).and_then(|v| v.as_u64()).unwrap_or(0)
}
fn arg_bool(args: &Value, key: &str) -> bool {
    args.get(key).and_then(|v| v.as_bool()).unwrap_or(false)
}

/// The settings as the windows see them: no stored passwords or hashes.
pub fn public_config(cfg: &Config) -> Value {
    let mut c = cfg.clone();
    c.password.clear();
    c.view_password.clear();
    c.admin_salt.clear();
    c.admin_hash.clear();
    for u in &mut c.users {
        u.salt.clear();
        u.hash.clear();
    }
    serde_json::to_value(c).unwrap_or_default()
}

/// Settings from a window, with the stored secrets put back.
/// Objects merge key by key (what `incoming` leaves out stays as it is); other values are replaced.
fn overlay(base: &mut Value, patch: Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                match b.get_mut(&k) {
                    Some(slot) => overlay(slot, v),
                    None => {
                        b.insert(k, v);
                    }
                }
            }
        }
        (slot, v) => *slot = v,
    }
}

/// The settings with `incoming` laid over them: a whole configuration, or only the values to change.
fn merge_config(current: &Config, incoming: Value) -> Result<Config, String> {
    let mut merged = serde_json::to_value(current).map_err(|e| e.to_string())?;
    overlay(&mut merged, incoming);
    let mut c: Config = serde_json::from_value(merged).map_err(|e| format!("settings: {e}"))?;
    c.password = current.password.clone();
    c.view_password = current.view_password.clone();
    c.admin_salt = current.admin_salt.clone();
    c.admin_hash = current.admin_hash.clone();
    for u in &mut c.users {
        if u.hash.is_empty() {
            if let Some(old) = current.users.iter().find(|o| o.name == u.name) {
                u.hash = old.hash.clone();
                u.salt = old.salt.clone();
            }
        }
    }
    for r in &c.access_rules {
        if !crate::acl::valid_pattern(&r.pattern) {
            return Err(format!("access rule \"{}\" cannot be read", r.pattern));
        }
    }
    Ok(c)
}

pub fn call(server: &Server, cmd: &str, args: Value) -> Result<Value, String> {
    let shared = &server.shared;
    match cmd {
        "status" => Ok(server.status()),
        "start" => server.start().map(|b| json!(b)),
        "stop" => {
            server.stop();
            Ok(Value::Null)
        }
        "restart" => server.restart().map(|b| json!(b)),
        "getConfig" => Ok(public_config(&shared.cfg())),
        "defaults" => Ok(public_config(&Config::default())),
        "setConfig" => {
            let cfg = merge_config(&shared.cfg(), args.get("config").cloned().unwrap_or(args.clone()))?;
            server.apply_config(cfg)?;
            Ok(public_config(&shared.cfg()))
        }
        "setPassword" => {
            let mut cfg = shared.cfg();
            let password = arg_str(&args, "password");
            match arg_str(&args, "kind") {
                "full" => cfg.password = crate::security::vncauth::obscure(password),
                "view" => cfg.view_password = crate::security::vncauth::obscure(password),
                "admin" => cfg.set_admin_password(password),
                other => return Err(format!("unknown password kind {other}")),
            }
            server.apply_config(cfg)?;
            Ok(server.status())
        }
        "setUserPassword" => {
            let mut cfg = shared.cfg();
            let name = arg_str(&args, "name");
            let user = cfg.users.iter_mut().find(|u| u.name == name).ok_or_else(|| format!("no user {name}"))?;
            user.salt = new_salt();
            user.hash = hash_password(&user.salt, arg_str(&args, "password"));
            server.apply_config(cfg)?;
            Ok(Value::Null)
        }
        "serviceStatus" => Ok(json!(crate::service::status())),
        "checkAdmin" => {
            let cfg = shared.cfg();
            Ok(json!(!cfg.has_admin_password() || cfg.check_admin(arg_str(&args, "password"))))
        }
        "clients" => Ok(json!(shared.client_list())),
        "disconnect" => Ok(json!(shared.send(arg_u64(&args, "id"), Cmd::Disconnect("disconnected by the server's user".into())))),
        "disconnectAll" => {
            shared.broadcast(Cmd::Disconnect("disconnected by the server's user".into()));
            Ok(Value::Null)
        }
        "setViewOnly" => Ok(json!(shared.send(arg_u64(&args, "id"), Cmd::SetViewOnly(arg_bool(&args, "viewOnly"))))),
        "chat" => {
            let text = arg_str(&args, "text").to_string();
            match arg_u64(&args, "id") {
                0 => shared.broadcast(Cmd::Chat(text)),
                id => {
                    shared.send(id, Cmd::Chat(text));
                }
            }
            Ok(Value::Null)
        }
        "chatOpen" => Ok(json!(shared.send(arg_u64(&args, "id"), Cmd::ChatOpen))),
        "chatClose" => Ok(json!(shared.send(arg_u64(&args, "id"), Cmd::ChatClose))),
        "answer" => Ok(json!(shared.answer(arg_u64(&args, "id"), arg_bool(&args, "accept"), arg_bool(&args, "viewOnly")))),
        "reverse" => {
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(5500) as u16;
            server.connect_reverse(arg_str(&args, "host"), port, arg_bool(&args, "viewOnly"))?;
            Ok(Value::Null)
        }
        "displays" => Ok(json!(crate::platform::displays())),
        "preview" => {
            let width = args.get("width").and_then(|v| v.as_u64()).unwrap_or(480).clamp(64, 1920) as u32;
            let hub = shared.hub(None);
            let frame = hub.frame(Duration::from_millis(shared.cfg().poll_ms.max(100) as u64)).ok_or("the screen cannot be captured")?;
            let thumb = frame.thumbnail(width);
            let jpeg = crate::encode::tight::frame_jpeg(&thumb, 70).ok_or("preview failed")?;
            Ok(json!({ "width": frame.width, "height": frame.height, "jpeg": base64::engine::general_purpose::STANDARD.encode(jpeg) }))
        }
        "logs" => Ok(json!(shared.events.entries(arg_u64(&args, "after")))),
        "clearLogs" => {
            shared.events.clear();
            Ok(Value::Null)
        }
        "blocklist" => Ok(json!(shared.blocklist.lock().unwrap().list().into_iter().map(|(ip, s)| json!({ "address": ip.to_string(), "seconds": s })).collect::<Vec<_>>())),
        "clearBlocklist" => {
            shared.blocklist.lock().unwrap().clear();
            Ok(Value::Null)
        }
        "validRule" => Ok(json!(crate::acl::valid_pattern(arg_str(&args, "pattern")))),
        "setAutostart" => {
            let exe = shared.executable.lock().unwrap().clone();
            crate::system::set_autostart(arg_bool(&args, "enabled"), &exe)?;
            Ok(json!(crate::system::autostart_enabled()))
        }
        "addresses" => Ok(json!(crate::system::addresses())),
        other => Err(format!("unknown command {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_config_with_only_some_values_keeps_the_rest() {
        let mut current = Config { port: 15999, capture: "test".into(), loopback_only: true, password: "x".into(), ..Config::default() };
        current.region.width = 640;
        let merged = merge_config(&current, json!({ "maxFps": 24, "region": { "enabled": true } })).unwrap();
        assert_eq!(merged.max_fps, 24);
        assert_eq!(merged.port, 15999);
        assert_eq!(merged.capture, "test");
        assert!(merged.loopback_only);
        assert!(merged.region.enabled);
        assert_eq!(merged.region.width, 640);
        assert_eq!(merged.password, "x");
        assert!(merge_config(&current, json!({ "accessRules": [{ "pattern": "not an address", "action": "deny" }] })).is_err());
    }
}
