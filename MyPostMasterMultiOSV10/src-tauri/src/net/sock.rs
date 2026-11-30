//! Raw TCP / TLS sockets (MQTT, the TCP tool): bytes in, bytes out.

use super::proxy::{self, ProxyOptions};
use super::tls::{TlsInfo, TlsOptions};
use super::transport::{self, BoxIo, ConnectParams};
use super::util::{b64, err, io_err, unb64, NetResult, Url};
use super::{lock, NetState, Sink};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt, WriteHalf};

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SockOptions {
    #[serde(flatten)]
    pub tls: TlsOptions,
    pub timeout_ms: Option<f64>,
    pub proxy: Option<ProxyOptions>,
    pub no_delay: Option<bool>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SockOpened {
    pub remote_address: String,
    pub local_address: String,
    pub tls: Option<TlsInfo>,
}

pub struct SockHandle {
    writer: Arc<tokio::sync::Mutex<WriteHalf<BoxIo>>>,
    reader: tokio::task::AbortHandle,
    closed: Arc<AtomicBool>,
    closing: Arc<AtomicBool>,
    sink: Sink,
    generation: u64,
}

fn emit_close_once(closed: &AtomicBool, sink: &Sink, id: &str) {
    if !closed.swap(true, Ordering::SeqCst) {
        sink("sock-event", json!({ "id": id, "type": "close" }));
    }
}

pub async fn open(state: Arc<NetState>, sink: Sink, id: String, host: String, port: u16, use_tls: bool, opts: SockOptions) -> NetResult<SockOpened> {
    if host.trim().is_empty() || port == 0 {
        return Err(err("EINVAL", "host and port are required"));
    }
    close(&state, &id).await;
    let target = Url {
        scheme: if use_tls { "tls".into() } else { "tcp".into() },
        userinfo: None,
        host: host.trim().trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase(),
        port,
        explicit_port: true,
        path_query: "/".into(),
        fragment: None,
    };
    let proxy = proxy::resolve(opts.proxy.as_ref(), false, &target)?;
    let alpn: Vec<&str> = opts.tls.alpn.iter().flatten().map(|s| s.as_str()).collect();
    let work = transport::connect(ConnectParams {
        host: &target.host,
        port,
        tls: if use_tls { Some((&opts.tls, alpn)) } else { None },
        proxy: proxy.as_ref(),
        forward_http: false,
        local_address: None,
        no_delay: opts.no_delay.unwrap_or(true),
    });
    let c = match opts.timeout_ms.filter(|t| *t > 0.0) {
        Some(ms) => tokio::time::timeout(std::time::Duration::from_secs_f64(ms / 1000.0), work)
            .await
            .map_err(|_| err("ETIMEDOUT", format!("could not connect within {ms} ms")))??,
        None => work.await?,
    };
    let opened = SockOpened { remote_address: c.remote_address.clone(), local_address: c.local_address.clone(), tls: c.tls_info.clone() };
    let (mut rd, wr) = tokio::io::split(c.io);
    let closed = Arc::new(AtomicBool::new(false));
    let closing = Arc::new(AtomicBool::new(false));
    let generation = state.next_seq();
    let (st, sk, cl, quiet, rid) = (state.clone(), sink.clone(), closed.clone(), closing.clone(), id.clone());
    let guard = transport::ConnGuard::new(&state.live_conns);
    // Registered before the reader runs, so a fast peer's data finds the socket open.
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<()>();
    let reader = tokio::spawn(async move {
        let _guard = guard;
        let _ = ready_rx.await;
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match rd.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => sk("sock-event", json!({ "id": rid, "type": "data", "data": b64(&buf[..n]) })),
                Err(e) => {
                    if !quiet.load(Ordering::SeqCst) {
                        sk("sock-event", json!({ "id": rid, "type": "error", "error": io_err(&e, "socket").to_string() }));
                    }
                    break;
                }
            }
        }
        {
            let mut map = lock(&st.socks);
            if map.get(&rid).map(|h| h.generation == generation).unwrap_or(false) {
                map.remove(&rid);
            }
        }
        emit_close_once(&cl, &sk, &rid);
    });
    lock(&state.socks).insert(id, SockHandle { writer: Arc::new(tokio::sync::Mutex::new(wr)), reader: reader.abort_handle(), closed, closing, sink, generation });
    let _ = ready_tx.send(());
    Ok(opened)
}

pub async fn write(state: &NetState, id: &str, data: &str) -> NetResult<()> {
    let bytes = unb64(data)?;
    let writer = lock(&state.socks).get(id).map(|h| h.writer.clone()).ok_or_else(|| err("EINVAL", format!("socket {id} is not open")))?;
    let mut w = writer.lock().await;
    w.write_all(&bytes).await.map_err(|e| io_err(&e, "writing to the socket"))?;
    w.flush().await.map_err(|e| io_err(&e, "writing to the socket"))
}

pub async fn close(state: &NetState, id: &str) {
    let Some(h) = lock(&state.socks).remove(id) else { return };
    h.closing.store(true, Ordering::SeqCst);
    {
        let mut w = h.writer.lock().await;
        let _ = tokio::time::timeout(std::time::Duration::from_secs(1), w.shutdown()).await;
    }
    h.reader.abort();
    emit_close_once(&h.closed, &h.sink, id);
}
