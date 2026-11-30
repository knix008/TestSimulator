//! The network engine of the desktop app (HTTP, WebSocket, raw sockets, gRPC transport, mock servers, the capture
//! proxy, OAuth 2.0 browser windows). See dev/ENGINE-API.md for the commands and events the page uses.
//!
//! Every piece works on its own connections (DNS, TCP, TLS timed separately) and reports through a `Sink`, so the
//! tests can run it without a window; the Tauri commands at the end only wrap it.

pub mod body;
pub mod capture;
pub mod cookies;
pub mod decode;
pub mod grpc;
pub mod h1;
pub mod http;
pub mod mock;
pub mod ntlm;
pub mod oauth;
pub mod proxy;
pub mod sock;
pub mod tls;
pub mod transport;
pub mod util;
pub mod ws;

#[cfg(test)]
mod tests;

use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

/// Where events go: `app.emit(name, payload)` in the app, a recorder in the tests.
pub type Sink = Arc<dyn Fn(&str, serde_json::Value) + Send + Sync>;

/// Everything the engine keeps between calls (open sockets, running servers, requests in flight).
#[derive(Default)]
pub struct NetState {
    pub(crate) pool: Mutex<http::Pool>,
    pub(crate) inflight: Mutex<HashMap<String, tokio::task::AbortHandle>>,
    pub(crate) ws: Mutex<HashMap<String, ws::WsHandle>>,
    pub(crate) socks: Mutex<HashMap<String, sock::SockHandle>>,
    pub(crate) grpc: Mutex<HashMap<String, grpc::GrpcHandle>>,
    pub(crate) mocks: Mutex<HashMap<String, mock::MockHandle>>,
    pub(crate) mock_pending: Mutex<HashMap<String, tokio::sync::oneshot::Sender<mock::MockAnswer>>>,
    pub(crate) proxies: Mutex<HashMap<String, capture::ProxyHandle>>,
    pub(crate) live_conns: Arc<AtomicUsize>,
    pub(crate) seq: AtomicU64,
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl NetState {
    pub fn next_seq(&self) -> u64 {
        self.seq.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn stats(&self) -> NetStats {
        NetStats {
            connections: self.live_conns.load(Ordering::SeqCst),
            websockets: lock(&self.ws).len(),
            sockets: lock(&self.socks).len(),
            grpc_calls: lock(&self.grpc).len(),
            mocks: lock(&self.mocks).len(),
            proxies: lock(&self.proxies).len(),
        }
    }
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NetStats {
    pub connections: usize,
    pub websockets: usize,
    pub sockets: usize,
    pub grpc_calls: usize,
    pub mocks: usize,
    pub proxies: usize,
}

fn app_sink(app: &AppHandle) -> Sink {
    let app = app.clone();
    Arc::new(move |name: &str, payload: serde_json::Value| {
        let _ = app.emit(name, payload);
    })
}

type Net<'a> = State<'a, Arc<NetState>>;

// ---- HTTP ----

#[tauri::command]
pub async fn http_send(app: AppHandle, state: Net<'_>, req: http::HttpRequest) -> Result<http::HttpResponse, String> {
    http::send(state.inner().clone(), Some(app_sink(&app)), req).await.map_err(String::from)
}

#[tauri::command]
pub async fn http_cancel(state: Net<'_>, id: String) -> Result<(), String> {
    http::cancel(&state, &id);
    Ok(())
}

// ---- WebSocket ----

#[tauri::command]
pub async fn ws_connect(
    app: AppHandle,
    state: Net<'_>,
    id: String,
    url: String,
    headers: Option<Vec<(String, String)>>,
    protocols: Option<Vec<String>>,
    options: Option<ws::WsOptions>,
) -> Result<ws::WsHandshake, String> {
    ws::connect(state.inner().clone(), app_sink(&app), id, url, headers.unwrap_or_default(), protocols.unwrap_or_default(), options.unwrap_or_default())
        .await
        .map_err(String::from)
}

#[tauri::command]
pub async fn ws_send(state: Net<'_>, id: String, kind: String, data: Option<String>) -> Result<(), String> {
    ws::send(&state, &id, &kind, data.as_deref().unwrap_or("")).await.map_err(String::from)
}

#[tauri::command]
pub async fn ws_close(state: Net<'_>, id: String, code: Option<u16>, reason: Option<String>) -> Result<(), String> {
    ws::close(&state, &id, code, reason).await.map_err(String::from)
}

// ---- Raw sockets ----

#[tauri::command]
pub async fn sock_open(app: AppHandle, state: Net<'_>, id: String, host: String, port: u16, tls: Option<bool>, options: Option<sock::SockOptions>) -> Result<sock::SockOpened, String> {
    sock::open(state.inner().clone(), app_sink(&app), id, host, port, tls.unwrap_or(false), options.unwrap_or_default()).await.map_err(String::from)
}

#[tauri::command]
pub async fn sock_write(state: Net<'_>, id: String, data: String) -> Result<(), String> {
    sock::write(&state, &id, &data).await.map_err(String::from)
}

#[tauri::command]
pub async fn sock_close(state: Net<'_>, id: String) -> Result<(), String> {
    sock::close(&state, &id).await;
    Ok(())
}

// ---- gRPC ----

#[tauri::command]
pub async fn grpc_open(
    app: AppHandle,
    state: Net<'_>,
    id: String,
    url: String,
    path: String,
    metadata: Option<Vec<(String, String)>>,
    options: Option<grpc::GrpcOptions>,
) -> Result<serde_json::Value, String> {
    grpc::open(state.inner().clone(), app_sink(&app), id, url, path, metadata.unwrap_or_default(), options.unwrap_or_default())
        .await
        .map(|_| serde_json::json!({}))
        .map_err(String::from)
}

#[tauri::command]
pub async fn grpc_send(state: Net<'_>, id: String, data: String) -> Result<(), String> {
    grpc::send(&state, &id, &data).await.map_err(String::from)
}

#[tauri::command]
pub async fn grpc_end(state: Net<'_>, id: String) -> Result<(), String> {
    grpc::end(&state, &id).await.map_err(String::from)
}

#[tauri::command]
pub async fn grpc_cancel(state: Net<'_>, id: String) -> Result<(), String> {
    grpc::cancel(&state, &id).await;
    Ok(())
}

// ---- Mock servers ----

#[tauri::command]
pub async fn mock_start(app: AppHandle, state: Net<'_>, id: String, host: Option<String>, port: Option<u16>) -> Result<mock::MockStarted, String> {
    mock::start(state.inner().clone(), app_sink(&app), id, host, port.unwrap_or(0)).await.map_err(String::from)
}

#[tauri::command]
pub async fn mock_stop(state: Net<'_>, id: String) -> Result<(), String> {
    mock::stop(&state, &id);
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mock_respond(
    state: Net<'_>,
    server: String,
    req: String,
    status: u16,
    headers: Option<Vec<(String, String)>>,
    body: Option<String>,
    delay_ms: Option<f64>,
) -> Result<(), String> {
    mock::respond(&state, &server, &req, status, headers.unwrap_or_default(), body.as_deref().unwrap_or(""), delay_ms).map_err(String::from)
}

// ---- Capture proxy ----

#[tauri::command]
pub async fn proxy_start(app: AppHandle, state: Net<'_>, id: String, host: Option<String>, port: Option<u16>) -> Result<serde_json::Value, String> {
    capture::start(state.inner().clone(), app_sink(&app), id, host, port.unwrap_or(0)).await.map(|port| serde_json::json!({ "port": port })).map_err(String::from)
}

#[tauri::command]
pub async fn proxy_stop(state: Net<'_>, id: String) -> Result<(), String> {
    capture::stop(&state, &id);
    Ok(())
}

// ---- OAuth 2.0 ----

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn oauth_window(
    app: AppHandle,
    state: Net<'_>,
    url: String,
    callback_prefix: String,
    title: Option<String>,
    width: Option<f64>,
    height: Option<f64>,
    incognito: Option<bool>,
) -> Result<String, String> {
    oauth::window(app, state.inner().clone(), url, callback_prefix, title, width, height, incognito.unwrap_or(false)).await.map_err(String::from)
}

#[tauri::command]
pub async fn oauth_loopback(app: AppHandle, url: Option<String>, port: Option<u16>, path: Option<String>) -> Result<oauth::LoopbackStarted, String> {
    oauth::loopback(app_sink(&app), url.unwrap_or_default(), port.unwrap_or(0), path.unwrap_or_else(|| "/callback".into()), true).await.map_err(String::from)
}

// ---- Utilities ----

#[tauri::command]
pub async fn file_info(paths: Vec<String>) -> Result<Vec<util::FileInfo>, String> {
    crate::blocking(move || Ok(util::file_info(&paths))).await
}

#[tauri::command]
pub async fn system_proxy() -> Result<proxy::SystemProxy, String> {
    crate::blocking(|| Ok(proxy::system_proxy())).await
}

#[tauri::command]
pub async fn net_stats(state: Net<'_>) -> Result<NetStats, String> {
    Ok(state.stats())
}
