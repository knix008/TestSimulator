//! `http_send`: one request with redirects, cookies, NTLM, HTTP/1.1 or HTTP/2, a keep-alive pool and timings.

use super::body::{Body, ReqBody};
use super::cookies::{self, Cookie};
use super::decode::Collector;
use super::h1::{self, Conn, ConnInfo, RespHead};
use super::ntlm;
use super::proxy::{self, ProxyConfig, ProxyOptions};
use super::tls::{TlsInfo, TlsOptions};
use super::transport::{self, ConnGuard, ConnectParams};
use super::util::{b64, err, has_header, header, ms_between, ms_since, now_ms, reason_phrase, unb64, NetError, NetResult, Url};
use super::{NetState, Sink};
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct NtlmOptions {
    pub username: String,
    pub password: String,
    pub domain: Option<String>,
    pub workstation: Option<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HttpOptions {
    pub timeout_ms: Option<f64>,
    pub follow_redirects: Option<bool>,
    pub max_redirects: Option<f64>,
    pub follow_original_method: Option<bool>,
    pub follow_auth_header: Option<bool>,
    pub remove_referer_on_redirect: Option<bool>,
    pub http_version: Option<String>,
    #[serde(flatten)]
    pub tls: TlsOptions,
    pub proxy: Option<ProxyOptions>,
    pub use_system_proxy: Option<bool>,
    pub decompress: Option<bool>,
    pub max_response_bytes: Option<f64>,
    pub cookie_jar: Option<Vec<Cookie>>,
    pub stream: Option<bool>,
    pub ntlm: Option<NtlmOptions>,
    pub keep_alive: Option<bool>,
    pub local_address: Option<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HttpRequest {
    pub id: String,
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<ReqBody>,
    pub options: HttpOptions,
}

#[derive(Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    pub start: f64,
    pub dns: f64,
    pub tcp: f64,
    pub tls: f64,
    pub request: f64,
    pub first_byte: f64,
    pub download: f64,
    pub total: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RedirectHop {
    pub url: String,
    pub method: String,
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub request_headers: Vec<(String, String)>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SentRequest {
    pub method: String,
    pub url: String,
    pub http_version: String,
    pub headers: Vec<(String, String)>,
    pub body_size: u64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub status_text: String,
    pub http_version: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub body_size: u64,
    pub encoded_size: u64,
    pub headers_size: u64,
    pub truncated: bool,
    pub url: String,
    pub remote_address: String,
    pub tls: Option<TlsInfo>,
    pub timings: Timings,
    pub redirects: Vec<RedirectHop>,
    pub request: SentRequest,
    pub cookies: Option<Vec<Cookie>>,
    pub set_cookies: Vec<String>,
}

impl HttpResponse {
    /// The decoded body bytes (tests).
    pub fn body_bytes(&self) -> Vec<u8> {
        unb64(&self.body).unwrap_or_default()
    }
    pub fn header(&self, name: &str) -> Option<&str> {
        header(&self.headers, name)
    }
}

/// Idle connections for keep-alive.
#[derive(Default)]
pub struct Pool {
    h1: std::collections::HashMap<String, Vec<(Conn, Instant)>>,
    h2: std::collections::HashMap<String, H2Pooled>,
}

struct H2Pooled {
    send: h2::client::SendRequest<Bytes>,
    info: ConnInfo,
    alive: Arc<AtomicBool>,
}

const IDLE_SECS: u64 = 60;
const MAX_IDLE_PER_KEY: usize = 6;

impl Pool {
    pub fn idle_count(&self) -> usize {
        self.h1.values().map(|v| v.len()).sum::<usize>() + self.h2.values().filter(|c| c.alive.load(Ordering::SeqCst)).count()
    }
    fn take(&mut self, key: &str) -> Option<Link> {
        if let Some(p) = self.h2.get(key) {
            if p.alive.load(Ordering::SeqCst) {
                return Some(Link::H2(p.send.clone(), p.info.clone()));
            }
            self.h2.remove(key);
        }
        let list = self.h1.get_mut(key)?;
        while let Some((conn, since)) = list.pop() {
            if since.elapsed().as_secs() < IDLE_SECS {
                return Some(Link::H1(conn));
            }
        }
        None
    }
    fn put(&mut self, key: String, conn: Conn) {
        let list = self.h1.entry(key).or_default();
        list.retain(|(_, t)| t.elapsed().as_secs() < IDLE_SECS);
        if list.len() < MAX_IDLE_PER_KEY {
            list.push((conn, Instant::now()));
        }
    }
    pub fn clear(&mut self) {
        self.h1.clear();
        self.h2.clear();
    }
}

enum Link {
    H1(Conn),
    H2(h2::client::SendRequest<Bytes>, ConnInfo),
}

struct Acquired {
    link: Link,
    reused: bool,
    dns: f64,
    tcp: f64,
    tls: f64,
}

struct Ctx<'a> {
    state: &'a Arc<NetState>,
    id: String,
    sink: Option<Sink>,
    opts: &'a HttpOptions,
    stream: bool,
    decompress: bool,
    max: u64,
    keep_alive: bool,
}

impl Ctx<'_> {
    fn phase(&self, phase: &str) {
        if let Some(s) = &self.sink {
            s("http-progress", json!({ "id": self.id, "phase": phase, "received": 0, "total": null }));
        }
    }
    fn version(&self) -> &str {
        self.opts.http_version.as_deref().unwrap_or("auto")
    }
    fn h2c(&self, url: &Url) -> bool {
        self.version() == "http2" && url.scheme == "http" && self.opts.ntlm.is_none()
    }
    fn pool_key(&self, url: &Url, proxy: Option<&ProxyConfig>) -> String {
        format!(
            "{}://{}:{}|{:?}|{}|{}|{}",
            url.scheme,
            url.host,
            url.port,
            proxy,
            serde_json::to_string(&self.opts.tls).unwrap_or_default(),
            if self.opts.ntlm.is_some() { "ntlm" } else { self.version() },
            self.opts.local_address.as_deref().unwrap_or("")
        )
    }
}

struct ExOut {
    head: RespHead,
    body: Vec<u8>,
    encoded: u64,
    truncated: bool,
    reusable: bool,
    request_ms: f64,
    first_byte: f64,
    download: f64,
}

struct HopOut {
    ex: ExOut,
    info: ConnInfo,
    dns: f64,
    tcp: f64,
    tls: f64,
    sent_headers: Vec<(String, String)>,
    sent_version: String,
}

fn h2_error(e: &h2::Error, what: &str) -> NetError {
    if let Some(io) = e.get_io() {
        return super::util::io_err(io, what);
    }
    if let Some(r) = e.reason() {
        return err("EPROTO", format!("{what}: HTTP/2 error {r:?}"));
    }
    err("EPROTO", format!("{what}: {e}"))
}

async fn acquire(ctx: &Ctx<'_>, url: &Url, proxy: Option<&ProxyConfig>, fresh: bool) -> NetResult<Acquired> {
    let key = ctx.pool_key(url, proxy);
    if ctx.keep_alive && !fresh {
        let taken = ctx.state.pool.lock().unwrap_or_else(|p| p.into_inner()).take(&key);
        if let Some(link) = taken {
            return Ok(Acquired { link, reused: true, dns: 0.0, tcp: 0.0, tls: 0.0 });
        }
    }
    ctx.phase("connect");
    let h2c = ctx.h2c(url);
    let alpn: Vec<&str> = if ctx.opts.ntlm.is_some() || ctx.version() == "http1" { vec!["http/1.1"] } else { vec!["h2", "http/1.1"] };
    let c = transport::connect(ConnectParams {
        host: &url.host,
        port: url.port,
        tls: if url.is_tls() { Some((&ctx.opts.tls, alpn)) } else { None },
        proxy,
        forward_http: !h2c,
        local_address: ctx.opts.local_address.as_deref(),
        no_delay: true,
    })
    .await?;
    let info = ConnInfo { remote_address: c.remote_address.clone(), local_address: c.local_address.clone(), tls: c.tls_info.clone(), forward_proxy: c.forward_proxy };
    let guard = ConnGuard::new(&ctx.state.live_conns);
    let (dns, tcp, tls) = (c.dns, c.tcp, c.tls);
    if h2c || c.alpn.as_deref() == Some("h2") {
        let (send, conn) = h2::client::Builder::new()
            .initial_window_size(4 << 20)
            .initial_connection_window_size(8 << 20)
            .handshake::<_, Bytes>(c.io)
            .await
            .map_err(|e| h2_error(&e, "HTTP/2 handshake"))?;
        let alive = Arc::new(AtomicBool::new(true));
        let flag = alive.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let _ = conn.await;
            flag.store(false, Ordering::SeqCst);
        });
        if ctx.keep_alive {
            ctx.state.pool.lock().unwrap_or_else(|p| p.into_inner()).h2.insert(key, H2Pooled { send: send.clone(), info: info.clone(), alive });
        }
        return Ok(Acquired { link: Link::H2(send, info), reused: false, dns, tcp, tls });
    }
    Ok(Acquired { link: Link::H1(Conn::new(c.io, info, Some(guard))), reused: false, dns, tcp, tls })
}

const HOP_BY_HOP: &[&str] = &["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "host"];

/// The page's headers plus what the engine must add (see ENGINE-API.md).
#[allow(clippy::too_many_arguments)]
fn final_headers(ctx: &Ctx<'_>, url: &Url, method: &str, page: &[(String, String)], body: &Body, jar: Option<&Vec<Cookie>>, h2: bool, forward: Option<&ProxyConfig>) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    if !h2 && !has_header(page, "host") {
        out.push(("Host".into(), url.host_header()));
    }
    let jar_cookie = jar.map(|j| cookies::header_for(j, url, now_ms())).filter(|c| !c.is_empty());
    let mut merged = false;
    for (k, v) in page {
        if h2 && (HOP_BY_HOP.contains(&k.to_ascii_lowercase().as_str()) || (k.eq_ignore_ascii_case("te") && !v.eq_ignore_ascii_case("trailers"))) {
            continue;
        }
        if k.eq_ignore_ascii_case("cookie") && !merged {
            if let Some(jc) = &jar_cookie {
                merged = true;
                out.push((k.clone(), if v.trim().is_empty() { jc.clone() } else { format!("{v}; {jc}") }));
                continue;
            }
        }
        out.push((k.clone(), v.clone()));
    }
    if let Some(ct) = &body.content_type {
        if !has_header(page, "content-type") {
            out.push(("Content-Type".into(), ct.clone()));
        }
    }
    let wants_length = !body.is_empty() || ["POST", "PUT", "PATCH"].contains(&method.to_ascii_uppercase().as_str());
    if wants_length && !has_header(page, "content-length") && !has_header(page, "transfer-encoding") {
        out.push(("Content-Length".into(), body.len.to_string()));
    }
    if let (false, Some(jc)) = (merged, jar_cookie) {
        out.push(("Cookie".into(), jc));
    }
    if ctx.decompress && !has_header(page, "accept-encoding") {
        out.push(("Accept-Encoding".into(), "gzip, deflate, br".into()));
    }
    if !h2 && !has_header(page, "connection") {
        out.push(("Connection".into(), if ctx.keep_alive { "keep-alive" } else { "close" }.into()));
    }
    if let Some(p) = forward {
        if let Some(a) = p.basic_auth() {
            if !has_header(page, "proxy-authorization") {
                out.push(("Proxy-Authorization".into(), a));
            }
        }
    }
    if h2 {
        for h in out.iter_mut() {
            h.0 = h.0.to_ascii_lowercase();
        }
    }
    out
}

/// One request/response on an HTTP/1 connection. Err((e, true)) = failed before any response byte (retryable).
async fn h1_exchange(ctx: &Ctx<'_>, conn: &mut Conn, method: &str, target: &str, headers: &[(String, String)], body: &Body) -> Result<ExOut, (NetError, bool)> {
    let chunked = h1::request_framing(headers) == h1::Framing::Chunked;
    let t0 = Instant::now();
    ctx.phase("send");
    let head = h1::head_bytes(&format!("{method} {target} HTTP/1.1"), headers);
    conn.write_all(&head).await.map_err(|e| (e, true))?;
    let mut reader = body.reader();
    while let Some(chunk) = reader.next_chunk().await.map_err(|e| (e, false))? {
        if chunked {
            conn.write_all(format!("{:x}\r\n", chunk.len()).as_bytes()).await.map_err(|e| (e, true))?;
            conn.write_all(&chunk).await.map_err(|e| (e, true))?;
            conn.write_all(b"\r\n").await.map_err(|e| (e, true))?;
        } else {
            conn.write_all(&chunk).await.map_err(|e| (e, true))?;
        }
    }
    if chunked {
        conn.write_all(b"0\r\n\r\n").await.map_err(|e| (e, true))?;
    }
    conn.flush().await.map_err(|e| (e, true))?;
    let written = Instant::now();
    let request_ms = ms_between(t0, written);
    ctx.phase("wait");
    let (head, first) = loop {
        let Some((raw, first)) = conn.read_head().await.map_err(|e| (e, true))? else {
            return Err((err("ECONNRESET", "the server closed the connection without answering"), true));
        };
        let head = h1::parse_response_head(&raw).map_err(|e| (e, false))?;
        if (100..200).contains(&head.status) && head.status != 101 {
            continue;
        }
        break (head, first);
    };
    let first_byte = ms_between(written, first);
    let framing = h1::response_framing(method, head.status, &head.headers);
    let total = match framing {
        h1::Framing::Length(n) => Some(n),
        _ => None,
    };
    let mut col = Collector::new(&ctx.id, ctx.sink.clone(), ctx.stream, ctx.decompress, header(&head.headers, "content-encoding"), ctx.max, total);
    let complete = conn.read_body(framing, |d| col.push(d)).await.map_err(|e| (e, false))?;
    col.finish();
    let download = ms_since(first);
    let reusable = complete
        && !col.truncated
        && framing != h1::Framing::UntilClose
        && head.status != 101
        && h1::keep_alive(head.version, &head.headers)
        && h1::keep_alive("HTTP/1.1", headers);
    Ok(ExOut { encoded: col.encoded, truncated: col.truncated, body: col.body, head, reusable, request_ms, first_byte, download })
}

async fn h2_exchange(ctx: &Ctx<'_>, send: h2::client::SendRequest<Bytes>, url: &Url, method: &str, page: &[(String, String)], headers: &[(String, String)], body: &Body) -> Result<ExOut, (NetError, bool)> {
    let t0 = Instant::now();
    let mut send = send.ready().await.map_err(|e| (h2_error(&e, "HTTP/2 connection"), true))?;
    ctx.phase("send");
    let authority = header(page, "host").map(str::to_string).unwrap_or_else(|| url.host_header());
    let uri = format!("{}://{}{}", url.scheme, authority, url.path_query);
    let mut builder = http::Request::builder()
        .method(http::Method::from_bytes(method.as_bytes()).map_err(|_| (err("EINVAL", format!("invalid method {method}")), false))?)
        .uri(uri.as_str())
        .version(http::Version::HTTP_2);
    for (k, v) in headers {
        let name = http::HeaderName::from_bytes(k.as_bytes()).map_err(|_| (err("EINVAL", format!("invalid header name {k}")), false))?;
        let value = http::HeaderValue::from_bytes(v.as_bytes()).map_err(|_| (err("EINVAL", format!("invalid value for header {k}")), false))?;
        builder = builder.header(name, value);
    }
    let req = builder.body(()).map_err(|e| (err("EINVAL", format!("invalid request for {uri}: {e}")), false))?;
    let (resp_fut, mut stream) = send.send_request(req, body.is_empty()).map_err(|e| (h2_error(&e, "sending the request"), true))?;
    if !body.is_empty() {
        let mut reader = body.reader();
        while let Some(mut chunk) = reader.next_chunk().await.map_err(|e| (e, false))? {
            while !chunk.is_empty() {
                stream.reserve_capacity(chunk.len());
                let cap = std::future::poll_fn(|cx| stream.poll_capacity(cx)).await;
                let n = match cap {
                    Some(Ok(n)) if n > 0 => n.min(chunk.len()),
                    Some(Ok(_)) => continue,
                    Some(Err(e)) => return Err((h2_error(&e, "sending the body"), false)),
                    None => return Err((err("ECONNRESET", "the HTTP/2 stream closed while sending the body"), false)),
                };
                let part = chunk.split_to(n);
                stream.send_data(part, false).map_err(|e| (h2_error(&e, "sending the body"), false))?;
            }
        }
        stream.send_data(Bytes::new(), true).map_err(|e| (h2_error(&e, "sending the body"), false))?;
    }
    let written = Instant::now();
    let request_ms = ms_between(t0, written);
    ctx.phase("wait");
    let resp = resp_fut.await.map_err(|e| (h2_error(&e, "waiting for the response"), true))?;
    let first = Instant::now();
    let first_byte = ms_between(written, first);
    let status = resp.status().as_u16();
    let resp_headers: Vec<(String, String)> = resp.headers().iter().map(|(k, v)| (k.as_str().to_string(), h1::latin1_or_utf8(v.as_bytes()))).collect();
    let size = 9 + 4 + resp_headers.iter().map(|(k, v)| k.len() + v.len() + 4).sum::<usize>();
    let total = header(&resp_headers, "content-length").and_then(|v| v.parse().ok());
    let mut col = Collector::new(&ctx.id, ctx.sink.clone(), ctx.stream, ctx.decompress, header(&resp_headers, "content-encoding"), ctx.max, total);
    let mut recv = resp.into_body();
    let method_head = method.eq_ignore_ascii_case("HEAD");
    while !method_head {
        let Some(chunk) = recv.data().await else { break };
        let chunk = chunk.map_err(|e| (h2_error(&e, "reading the body"), false))?;
        let _ = recv.flow_control().release_capacity(chunk.len());
        if !col.push(&chunk) {
            break;
        }
    }
    col.finish();
    let download = ms_since(first);
    let head = RespHead { status, reason: reason_phrase(status).to_string(), version: "HTTP/2", headers: resp_headers, size };
    Ok(ExOut { encoded: col.encoded, truncated: col.truncated, body: col.body, head, reusable: true, request_ms, first_byte, download })
}

fn offers_ntlm(headers: &[(String, String)]) -> bool {
    headers
        .iter()
        .filter(|(k, _)| k.eq_ignore_ascii_case("www-authenticate"))
        .flat_map(|(_, v)| v.split(','))
        .any(|v| v.trim().to_ascii_uppercase().starts_with("NTLM"))
}

fn ntlm_challenge(headers: &[(String, String)]) -> Option<ntlm::Challenge> {
    headers
        .iter()
        .filter(|(k, _)| k.eq_ignore_ascii_case("www-authenticate"))
        .flat_map(|(_, v)| v.split(','))
        .find_map(|v| {
            let v = v.trim();
            let rest = v.strip_prefix("NTLM ").or_else(|| v.strip_prefix("ntlm "))?;
            ntlm::parse_challenge(&unb64(rest.trim()).ok()?)
        })
}

fn with_authorization(headers: &[(String, String)], value: String) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = headers.iter().filter(|(k, _)| !k.eq_ignore_ascii_case("authorization")).cloned().collect();
    // Keep Authorization before the body headers, like a client would.
    out.push(("Authorization".into(), value));
    out
}

pub fn ntlm_credentials(n: &NtlmOptions) -> ntlm::Credentials {
    let (mut domain, mut user) = (n.domain.clone().unwrap_or_default(), n.username.clone());
    if domain.is_empty() {
        if let Some((d, u)) = n.username.split_once('\\') {
            domain = d.to_string();
            user = u.to_string();
        }
    }
    let workstation = n
        .workstation
        .clone()
        .filter(|w| !w.is_empty())
        .or_else(|| std::env::var("COMPUTERNAME").ok())
        .or_else(|| std::env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "WORKSTATION".into())
        .to_uppercase();
    ntlm::Credentials { username: user, password: n.password.clone(), domain, workstation }
}

#[allow(clippy::too_many_arguments)]
async fn do_hop(ctx: &Ctx<'_>, url: &Url, method: &str, page: &[(String, String)], body: &Body, proxy: Option<&ProxyConfig>, jar: Option<&Vec<Cookie>>) -> NetResult<HopOut> {
    let key = ctx.pool_key(url, proxy);
    let mut attempt = 0;
    loop {
        let acq = acquire(ctx, url, proxy, attempt > 0).await?;
        let (reused, dns, tcp, tls) = (acq.reused, acq.dns, acq.tcp, acq.tls);
        match acq.link {
            Link::H2(send, info) => {
                let headers = final_headers(ctx, url, method, page, body, jar, true, None);
                match h2_exchange(ctx, send, url, method, page, &headers, body).await {
                    Ok(ex) => return Ok(HopOut { ex, info, dns, tcp, tls, sent_headers: headers, sent_version: "HTTP/2".into() }),
                    Err((e, retry)) => {
                        ctx.state.pool.lock().unwrap_or_else(|p| p.into_inner()).h2.remove(&key);
                        if reused && retry && attempt == 0 {
                            attempt += 1;
                            continue;
                        }
                        return Err(e);
                    }
                }
            }
            Link::H1(mut conn) => {
                let forward = if conn.info.forward_proxy { proxy } else { None };
                let headers = final_headers(ctx, url, method, page, body, jar, false, forward);
                h1::check_headers(&headers)?;
                let target = if conn.info.forward_proxy { url.without_fragment() } else { url.path_query.clone() };
                let ex = match h1_exchange(ctx, &mut conn, method, &target, &headers, body).await {
                    Ok(ex) => ex,
                    Err((e, retry)) => {
                        if reused && retry && attempt == 0 {
                            attempt += 1;
                            continue;
                        }
                        return Err(e);
                    }
                };
                let mut out = HopOut { ex, info: conn.info.clone(), dns, tcp, tls, sent_headers: headers, sent_version: "HTTP/1.1".into() };
                if let Some(n) = ctx.opts.ntlm.as_ref() {
                    let already = header(&out.sent_headers, "authorization").map(|a| a.to_ascii_uppercase().starts_with("NTLM")).unwrap_or(false);
                    if out.ex.head.status == 401 && offers_ntlm(&out.ex.head.headers) && !already {
                        if !out.ex.reusable {
                            match acquire(ctx, url, proxy, true).await?.link {
                                Link::H1(c) => conn = c,
                                Link::H2(..) => return Err(err("EPROTO", "NTLM needs HTTP/1.1")),
                            }
                        }
                        let creds = ntlm_credentials(n);
                        let h1_headers = with_authorization(&out.sent_headers, format!("NTLM {}", b64(&ntlm::negotiate_message())));
                        let ex2 = h1_exchange(ctx, &mut conn, method, &target, &h1_headers, body).await.map_err(|(e, _)| e)?;
                        out.sent_headers = h1_headers;
                        out.ex = ex2;
                        if out.ex.head.status == 401 {
                            if let Some(ch) = ntlm_challenge(&out.ex.head.headers) {
                                if !out.ex.reusable {
                                    return Err(err("EPROTO", "the server closed the connection during the NTLM handshake"));
                                }
                                let cc: [u8; 8] = super::util::random_bytes(8).try_into().unwrap_or([0u8; 8]);
                                let t3 = ntlm::authenticate_message(&creds, &ch, cc, None);
                                let h3 = with_authorization(&out.sent_headers, format!("NTLM {}", b64(&t3)));
                                out.ex = h1_exchange(ctx, &mut conn, method, &target, &h3, body).await.map_err(|(e, _)| e)?;
                                out.sent_headers = h3;
                            }
                        }
                    }
                }
                if out.ex.reusable && ctx.keep_alive {
                    ctx.state.pool.lock().unwrap_or_else(|p| p.into_inner()).put(key, conn);
                }
                return Ok(out);
            }
        }
    }
}

async fn send_inner(state: Arc<NetState>, sink: Option<Sink>, req: HttpRequest) -> NetResult<HttpResponse> {
    let started = Instant::now();
    let start = now_ms();
    let opts = &req.options;
    let ctx = Ctx {
        state: &state,
        id: req.id.clone(),
        sink,
        opts,
        stream: opts.stream.unwrap_or(false),
        decompress: opts.decompress.unwrap_or(true),
        max: opts.max_response_bytes.filter(|m| *m > 0.0).map(|m| m as u64).unwrap_or(50 * 1024 * 1024),
        keep_alive: opts.keep_alive.unwrap_or(true),
    };
    let mut url = Url::parse(&req.url)?;
    if url.scheme != "http" && url.scheme != "https" {
        return Err(err("EINVAL", format!("unsupported scheme {}:// (http or https)", url.scheme)));
    }
    let method_ok = !req.method.is_empty() && req.method.bytes().all(|b| b.is_ascii_graphic() && !b"()<>@,;:\\\"/[]?={}".contains(&b));
    if !method_ok {
        return Err(err("EINVAL", format!("invalid method {:?}", req.method)));
    }
    let mut method = req.method.clone();
    let mut page = req.headers.clone();
    let mut body = Body::build(req.body.clone())?;
    let mut jar = opts.cookie_jar.clone();
    let mut set_cookies = Vec::new();
    let mut redirects = Vec::new();
    let follow = opts.follow_redirects.unwrap_or(true);
    let max_redirects = opts.max_redirects.map(|m| m.max(0.0) as usize).unwrap_or(10);
    loop {
        let proxy = proxy::resolve(opts.proxy.as_ref(), opts.use_system_proxy.unwrap_or(false), &url)?;
        let hop = do_hop(&ctx, &url, &method, &page, &body, proxy.as_ref(), jar.as_ref()).await?;
        for (k, v) in &hop.ex.head.headers {
            if k.eq_ignore_ascii_case("set-cookie") {
                set_cookies.push(v.clone());
                if let Some(j) = jar.as_mut() {
                    if let Some(c) = cookies::parse_set_cookie(v, &url, now_ms()) {
                        cookies::store(j, c, now_ms());
                    }
                }
            }
        }
        let status = hop.ex.head.status;
        let location = header(&hop.ex.head.headers, "location").map(str::to_string);
        if follow && matches!(status, 301 | 302 | 303 | 307 | 308) {
            if let Some(next) = location.as_deref().and_then(|l| url.join(l).ok()).filter(|n| n.scheme == "http" || n.scheme == "https") {
                if redirects.len() >= max_redirects {
                    return Err(err("EPROTO", format!("too many redirects (more than {max_redirects})")));
                }
                redirects.push(RedirectHop { url: url.full(), method: method.clone(), status, headers: hop.ex.head.headers.clone(), request_headers: hop.sent_headers.clone() });
                let keep_method = matches!(status, 307 | 308) || opts.follow_original_method.unwrap_or(false);
                if !keep_method && !method.eq_ignore_ascii_case("HEAD") {
                    method = "GET".into();
                    body = Body::default();
                    page.retain(|(k, _)| !["content-type", "content-length", "transfer-encoding"].contains(&k.to_ascii_lowercase().as_str()));
                }
                if next.host != url.host && !opts.follow_auth_header.unwrap_or(false) {
                    page.retain(|(k, _)| !k.eq_ignore_ascii_case("authorization"));
                }
                page.retain(|(k, _)| !k.eq_ignore_ascii_case("host"));
                if !opts.remove_referer_on_redirect.unwrap_or(false) {
                    page.retain(|(k, _)| !k.eq_ignore_ascii_case("referer"));
                    page.push(("Referer".into(), url.without_fragment()));
                }
                url = next;
                continue;
            }
        }
        if let Some(j) = jar.as_mut() {
            cookies::prune(j, now_ms());
        }
        let ex = hop.ex;
        return Ok(HttpResponse {
            status,
            status_text: ex.head.reason.clone(),
            http_version: ex.head.version.to_string(),
            headers_size: ex.head.size as u64,
            body_size: ex.body.len() as u64,
            body: b64(&ex.body),
            encoded_size: ex.encoded,
            truncated: ex.truncated,
            headers: ex.head.headers,
            url: url.full(),
            remote_address: hop.info.remote_address.clone(),
            tls: hop.info.tls.clone(),
            timings: Timings {
                start,
                dns: hop.dns,
                tcp: hop.tcp,
                tls: hop.tls,
                request: ex.request_ms,
                first_byte: ex.first_byte,
                download: ex.download,
                total: ms_since(started),
            },
            redirects,
            request: SentRequest { method, url: url.full(), http_version: hop.sent_version, headers: hop.sent_headers, body_size: body.len },
            cookies: jar,
            set_cookies,
        });
    }
}

/// Sends a request (cancellable with `cancel` by id, limited by timeoutMs).
pub async fn send(state: Arc<NetState>, sink: Option<Sink>, req: HttpRequest) -> NetResult<HttpResponse> {
    let id = req.id.clone();
    let timeout = req.options.timeout_ms.filter(|t| *t > 0.0);
    let st = state.clone();
    let task = tokio::spawn(async move {
        let work = send_inner(st, sink, req);
        match timeout {
            Some(ms) => match tokio::time::timeout(std::time::Duration::from_secs_f64(ms / 1000.0), work).await {
                Ok(r) => r,
                Err(_) => Err(err("ETIMEDOUT", format!("no complete response within {ms} ms"))),
            },
            None => work.await,
        }
    });
    if !id.is_empty() {
        state.inflight.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone(), task.abort_handle());
    }
    let result = task.await;
    if !id.is_empty() {
        let mut map = state.inflight.lock().unwrap_or_else(|p| p.into_inner());
        if map.get(&id).map(|h| h.is_finished()).unwrap_or(false) {
            map.remove(&id);
        }
    }
    match result {
        Ok(r) => r,
        Err(e) if e.is_cancelled() => Err(err("ECANCELLED", "the request was cancelled")),
        Err(e) => Err(err("EUNKNOWN", format!("the request task failed: {e}"))),
    }
}

pub fn cancel(state: &NetState, id: &str) {
    if let Some(h) = state.inflight.lock().unwrap_or_else(|p| p.into_inner()).remove(id) {
        h.abort();
    }
}
