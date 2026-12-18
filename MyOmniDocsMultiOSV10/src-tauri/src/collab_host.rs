//! Co-editing on the local network: the desktop program hosts the session (crates/collab's server)
//! for the document that is open, and serves the web build so a browser on the same network can
//! join without installing anything.
//!
//! The server listens only between `collab_start` and `collab_stop`, only on the interface the user
//! picked (this computer only, or one local network address), and lets nobody in without the session
//! code. Closing the app ends the session.

use collab::server::{Config, Session, StaticFiles};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

fn session() -> std::sync::MutexGuard<'static, Option<Session>> {
    SESSION.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// This computer's address on the local network (the one the system would use to reach other
/// computers; nothing is sent).
pub fn lan_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(10, 255, 255, 255), 9)).ok()?;
    let ip = socket.local_addr().ok()?.ip();
    match ip {
        IpAddr::V4(v4) if v4.is_private() || v4.is_link_local() => Some(ip),
        _ => None,
    }
}

/// The interfaces a session can listen on: this computer only, and the local network address if there is one.
#[tauri::command]
pub fn collab_interfaces() -> Value {
    let mut list = vec![json!({ "id": "local", "address": "127.0.0.1" })];
    if let Some(ip) = lan_address() {
        list.push(json!({ "id": "lan", "address": ip.to_string() }));
    }
    Value::Array(list)
}

fn web_files(app: &AppHandle) -> StaticFiles {
    let resolver = app.asset_resolver();
    let resolver = Arc::new(Mutex::new(resolver));
    Arc::new(move |path: &str| {
        let resolver = resolver.lock().ok()?;
        let asset = resolver.get(path.to_string())?;
        Some((asset.bytes, asset.mime_type))
    })
}

/// Starts a session. `interface` is "local" or "lan"; `port` 0 picks a free one.
#[tauri::command]
pub fn collab_start(app: AppHandle, interface: String, port: u16, code: String, kind: String, name: String, snapshot: Value) -> Result<Value, String> {
    let mut slot = session();
    if slot.as_ref().is_some_and(Session::is_running) {
        return Err(crate::tr!("공동 편집 세션이 이미 열려 있습니다.", "A co-editing session is already running."));
    }
    let bind = match interface.as_str() {
        "lan" => lan_address().ok_or_else(|| crate::tr!("로컬 네트워크 주소를 찾지 못했습니다.", "No local network address was found."))?,
        _ => IpAddr::V4(Ipv4Addr::LOCALHOST),
    };
    let started = Session::start(Config { bind, port, code: code.clone(), kind, name, snapshot, files: Some(web_files(&app)) })
        .map_err(|e| crate::tr!("세션을 시작하지 못했습니다: {e}", "The session could not start: {e}"))?;
    let address = format!("{}:{}", bind, started.port());
    let result = json!({ "address": address, "port": started.port(), "token": started.owner_token(), "code": code, "link": format!("http://{address}/?join={code}") });
    *slot = Some(started);
    Ok(result)
}

#[tauri::command]
pub fn collab_status() -> Value {
    match session().as_ref() {
        Some(running) if running.is_running() => running.info(),
        _ => json!({ "running": false }),
    }
}

#[tauri::command]
pub fn collab_stop() {
    if let Some(running) = session().take() {
        running.stop();
    }
}
