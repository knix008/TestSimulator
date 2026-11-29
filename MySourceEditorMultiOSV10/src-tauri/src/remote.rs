//! Remote files (UltraEdit's FTP / SFTP) and the SSH / Telnet console.
//!
//! Connections: FTP (plain), FTPS (explicit `AUTH TLS` or implicit on port 990, rustls with the Mozilla roots or, when
//! the user allows it, any certificate) and SFTP (russh, pure Rust: modern key exchanges, ed25519 / ECDSA / RSA keys).
//! A connection is kept by id; the window lists folders, reads and writes files as bytes (the page decodes and encodes
//! them with the core, so a remote file keeps its encoding), makes folders, renames and deletes.
//!
//! SSH host keys are trusted on first use: an unknown key fails the connection with `HOSTKEY|new|<fingerprint>` (a
//! changed one with `HOSTKEY|changed|…`), the page asks, and connects again with `hostKey` set to the fingerprint it
//! accepted, which is then remembered in `known_hosts.json` in the app's data folder.
//!
//! The console (`term_*`) opens an interactive shell over SSH (a pty) or Telnet and streams its output as
//! `term-output` events ({ id, data }) until `term-exit`.
use crate::tr;
use base64::Engine as _;
use russh::client;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg};
use russh::{ChannelMsg, Disconnect};
use russh_sftp::client::SftpSession;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Cursor;
use std::net::ToSocketAddrs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};
use suppaftp::{FtpStream, Mode, RustlsConnector, RustlsFtpStream};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

#[derive(Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ConnectArgs {
    /// ftp · ftps (explicit TLS) · ftps-implicit · sftp · (console) ssh · telnet
    pub protocol: String,
    pub host: String,
    pub port: Option<u16>,
    pub user: String,
    pub password: Option<String>,
    pub key_file: Option<String>,
    pub passphrase: Option<String>,
    /// FTP: active mode instead of passive
    pub active: bool,
    /// FTPS: accept any certificate (self-signed servers)
    pub insecure: bool,
    /// SSH: the fingerprint the user accepted for this host
    pub host_key: Option<String>,
    pub timeout_ms: Option<u64>,
    /// the folder to start in (else the home folder)
    pub path: Option<String>,
    pub cols: Option<u32>,
    pub rows: Option<u32>,
    /// where known_hosts.json lives (tests); else the app's data folder
    pub data_dir: Option<String>,
}

enum Ftp {
    Plain(FtpStream),
    Tls(RustlsFtpStream),
}

macro_rules! ftp {
    ($s:expr, $f:ident => $body:expr) => {
        match $s {
            Ftp::Plain($f) => $body,
            Ftp::Tls($f) => $body,
        }
    };
}

enum Conn {
    Ftp(Arc<Mutex<Ftp>>),
    Sftp { sftp: Arc<SftpSession>, handle: Arc<client::Handle<Ssh>> },
}

impl Clone for Conn {
    fn clone(&self) -> Self {
        match self {
            Conn::Ftp(f) => Conn::Ftp(f.clone()),
            Conn::Sftp { sftp, handle } => Conn::Sftp { sftp: sftp.clone(), handle: handle.clone() },
        }
    }
}

enum TermCmd {
    Write(Vec<u8>),
    Resize(u32, u32),
    Close,
}

#[derive(Default)]
pub struct RemoteState {
    conns: Mutex<HashMap<u32, (Conn, Value)>>,
    terms: Mutex<HashMap<u32, mpsc::UnboundedSender<TermCmd>>>,
    next: AtomicU32,
}

impl RemoteState {
    fn conn(&self, id: u32) -> Result<Conn, String> {
        self.conns.lock().unwrap_or_else(|p| p.into_inner()).get(&id).map(|(c, _)| c.clone()).ok_or_else(|| tr!("연결이 끊겼습니다", "Not connected"))
    }
    fn id(&self) -> u32 {
        self.next.fetch_add(1, Ordering::Relaxed) + 1
    }
}

fn timeout(args: &ConnectArgs) -> Duration {
    Duration::from_millis(args.timeout_ms.unwrap_or(15000).clamp(1000, 120000))
}

fn addr(args: &ConnectArgs, default_port: u16) -> Result<std::net::SocketAddr, String> {
    let port = args.port.filter(|p| *p > 0).unwrap_or(default_port);
    let host = args.host.trim();
    if host.is_empty() {
        return Err(tr!("서버 주소가 없습니다", "No server address"));
    }
    (host, port).to_socket_addrs().map_err(|e| tr!("주소를 찾을 수 없습니다 ({host}): {e}", "Could not resolve {host}: {e}"))?.next().ok_or_else(|| tr!("주소를 찾을 수 없습니다 ({host})", "Could not resolve {host}"))
}

// ───────────────────────── FTP

#[derive(Debug)]
struct AnyCert(Arc<rustls::crypto::CryptoProvider>);

use suppaftp::rustls;

impl rustls::client::danger::ServerCertVerifier for AnyCert {
    fn verify_server_cert(
        &self,
        _end: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _name: &rustls::pki_types::ServerName<'_>,
        _ocsp: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>, dss: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>, dss: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

fn tls_connector(insecure: bool) -> Result<RustlsConnector, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let builder = rustls::ClientConfig::builder_with_provider(provider.clone()).with_safe_default_protocol_versions().map_err(|e| e.to_string())?;
    let config = if insecure {
        builder.dangerous().with_custom_certificate_verifier(Arc::new(AnyCert(provider))).with_no_client_auth()
    } else {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        builder.with_root_certificates(roots).with_no_client_auth()
    };
    Ok(RustlsConnector::from(Arc::new(config)))
}

fn ftp_err(e: suppaftp::FtpError) -> String {
    e.to_string().trim().to_string()
}

fn ftp_connect(args: &ConnectArgs) -> Result<Ftp, String> {
    let implicit = args.protocol == "ftps-implicit";
    let tls = args.protocol == "ftps" || implicit;
    let sa = addr(args, if implicit { 990 } else { 21 })?;
    let wait = timeout(args);
    let tcp = std::net::TcpStream::connect_timeout(&sa, wait).map_err(|e| tr!("연결할 수 없습니다 ({sa}): {e}", "Could not connect to {sa}: {e}"))?;
    let _ = tcp.set_read_timeout(Some(wait));
    let _ = tcp.set_write_timeout(Some(wait));
    let host = args.host.trim().to_string();
    let ftp = if implicit {
        Ftp::Tls(RustlsFtpStream::connect_secure_implicit_with_stream(tcp, tls_connector(args.insecure)?, &host).map_err(ftp_err)?)
    } else if tls {
        let plain = RustlsFtpStream::connect_with_stream(tcp).map_err(ftp_err)?;
        Ftp::Tls(plain.into_secure(tls_connector(args.insecure)?, &host).map_err(|e| tr!("TLS 연결 실패: {}", "TLS failed: {}", ftp_err(e)))?)
    } else {
        Ftp::Plain(FtpStream::connect_with_stream(tcp).map_err(ftp_err)?)
    };
    Ok(ftp)
}

fn ftp_setup<T: suppaftp::TlsStream>(mut s: suppaftp::ImplFtpStream<T>, args: &ConnectArgs) -> Result<(suppaftp::ImplFtpStream<T>, String), String> {
    let user = if args.user.trim().is_empty() { "anonymous".to_string() } else { args.user.trim().to_string() };
    let password = args.password.clone().unwrap_or_default();
    s.login(user.as_str(), password.as_str()).map_err(|e| tr!("로그인 실패: {}", "Login failed: {}", ftp_err(e)))?;
    let mut s = if args.active { s.active_mode(timeout(args)) } else { s };
    if !args.active {
        s.set_mode(Mode::Passive);
    }
    let _ = s.transfer_type(suppaftp::types::FileType::Binary);
    let home = s.pwd().unwrap_or_else(|_| "/".into());
    Ok((s, home))
}

fn ftp_open(args: &ConnectArgs) -> Result<(Ftp, String), String> {
    Ok(match ftp_connect(args)? {
        Ftp::Plain(s) => {
            let (s, home) = ftp_setup(s, args)?;
            (Ftp::Plain(s), home)
        }
        Ftp::Tls(s) => {
            let (s, home) = ftp_setup(s, args)?;
            (Ftp::Tls(s), home)
        }
    })
}

fn ftp_list(s: &mut Ftp, path: &str) -> Result<Vec<Value>, String> {
    let join = |name: &str| if path.ends_with('/') { format!("{path}{name}") } else { format!("{path}/{name}") };
    let entry = |f: &suppaftp::list::File| {
        let mtime = f.modified().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        json!({ "name": f.name(), "path": join(f.name()), "dir": f.is_directory(), "link": f.is_symlink(), "size": f.size(), "mtime": mtime })
    };
    // MLSD gives exact facts; old servers only have LIST (Unix or DOS lines)
    let mlsd = ftp!(s, f => f.mlsd(Some(path)));
    let mut out = Vec::new();
    match mlsd {
        Ok(lines) => {
            for line in lines {
                if let Ok(f) = suppaftp::list::ListParser::parse_mlsd(&line) {
                    if f.name() != "." && f.name() != ".." {
                        out.push(entry(&f));
                    }
                }
            }
        }
        Err(_) => {
            let lines = ftp!(s, f => f.list(Some(path))).map_err(ftp_err)?;
            for line in lines {
                if let Ok(f) = line.parse::<suppaftp::list::File>() {
                    if f.name() != "." && f.name() != ".." {
                        out.push(entry(&f));
                    }
                }
            }
        }
    }
    Ok(out)
}

// ───────────────────────── SSH

pub struct Ssh {
    key: String,
    accepted: Option<String>,
    known: PathBuf,
    verdict: Arc<Mutex<Option<String>>>,
}

fn known_hosts(path: &PathBuf) -> serde_json::Map<String, Value> {
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

impl client::Handler for Ssh {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &russh::keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let public = match key {
            russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            russh::keys::PublicKeyOrCertificate::Certificate(cert) => cert.public_key().clone().into(),
        };
        let fp = public.fingerprint(HashAlg::Sha256).to_string();
        let mut known = known_hosts(&self.known);
        let stored = known.get(&self.key).and_then(|v| v.as_str()).map(str::to_string);
        if stored.as_deref() == Some(fp.as_str()) {
            return Ok(true);
        }
        if self.accepted.as_deref() == Some(fp.as_str()) {
            known.insert(self.key.clone(), json!(fp));
            if let Some(dir) = self.known.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(&self.known, serde_json::to_string_pretty(&Value::Object(known)).unwrap_or_default());
            return Ok(true);
        }
        *self.verdict.lock().unwrap_or_else(|p| p.into_inner()) = Some(format!("HOSTKEY|{}|{fp}", if stored.is_some() { "changed" } else { "new" }));
        Ok(false)
    }
}

fn known_path(app: Option<&AppHandle>, args: &ConnectArgs) -> PathBuf {
    if let Some(dir) = args.data_dir.as_ref().filter(|d| !d.is_empty()) {
        return PathBuf::from(dir).join("known_hosts.json");
    }
    app.and_then(|a| crate::data_dir(a).ok()).unwrap_or_else(std::env::temp_dir).join("known_hosts.json")
}

pub async fn ssh_connect(app: Option<&AppHandle>, args: &ConnectArgs) -> Result<client::Handle<Ssh>, String> {
    let sa = addr(args, 22)?;
    let verdict = Arc::new(Mutex::new(None));
    let handler = Ssh { key: format!("{}:{}", args.host.trim(), sa.port()), accepted: args.host_key.clone(), known: known_path(app, args), verdict: verdict.clone() };
    let config = Arc::new(client::Config { inactivity_timeout: None, keepalive_interval: Some(Duration::from_secs(30)), ..Default::default() });
    let connecting = client::connect(config, sa, handler);
    let mut handle = match tokio::time::timeout(timeout(args), connecting).await {
        Err(_) => return Err(tr!("연결 시간이 지났습니다 ({sa})", "Connection timed out ({sa})")),
        Ok(Err(e)) => {
            if let Some(v) = verdict.lock().unwrap_or_else(|p| p.into_inner()).take() {
                return Err(v);
            }
            return Err(tr!("연결할 수 없습니다 ({sa}): {e}", "Could not connect to {sa}: {e}"));
        }
        Ok(Ok(h)) => h,
    };
    let user = args.user.trim().to_string();
    if user.is_empty() {
        return Err(tr!("사용자 이름이 없습니다", "No user name"));
    }
    let mut ok = false;
    if let Some(file) = args.key_file.as_ref().filter(|f| !f.trim().is_empty()) {
        let key = russh::keys::load_secret_key(file.trim(), args.passphrase.as_deref().filter(|p| !p.is_empty())).map_err(|e| tr!("개인 키를 읽을 수 없습니다: {e}", "Could not read the private key: {e}"))?;
        let hash = handle.best_supported_rsa_hash().await.map_err(|e| e.to_string())?.flatten();
        ok = handle.authenticate_publickey(user.clone(), PrivateKeyWithHashAlg::new(Arc::new(key), hash)).await.map_err(|e| e.to_string())?.success();
    }
    if !ok {
        if let Some(pw) = args.password.as_ref().filter(|p| !p.is_empty()) {
            ok = handle.authenticate_password(user.clone(), pw.clone()).await.map_err(|e| e.to_string())?.success();
            if !ok {
                // servers that only take keyboard-interactive: answer every prompt with the password
                if let Ok(mut reply) = handle.authenticate_keyboard_interactive_start(user.clone(), None::<String>).await {
                    for _ in 0..4 {
                        match reply {
                            client::KeyboardInteractiveAuthResponse::Success => {
                                ok = true;
                                break;
                            }
                            client::KeyboardInteractiveAuthResponse::Failure { .. } => break,
                            client::KeyboardInteractiveAuthResponse::InfoRequest { ref prompts, .. } => {
                                let answers = prompts.iter().map(|_| pw.clone()).collect();
                                match handle.authenticate_keyboard_interactive_respond(answers).await {
                                    Ok(r) => reply = r,
                                    Err(_) => break,
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if !ok {
        return Err(tr!("로그인 실패: 사용자 이름, 암호 또는 키를 확인하세요", "Login failed: check the user name, password or key"));
    }
    Ok(handle)
}

async fn sftp_open(app: Option<&AppHandle>, args: &ConnectArgs) -> Result<(SftpSession, client::Handle<Ssh>, String), String> {
    let handle = ssh_connect(app, args).await?;
    let channel = handle.channel_open_session().await.map_err(|e| e.to_string())?;
    channel.request_subsystem(true, "sftp").await.map_err(|e| e.to_string())?;
    let sftp = SftpSession::new(channel.into_stream()).await.map_err(|e| tr!("SFTP를 시작할 수 없습니다: {e}", "Could not start SFTP: {e}"))?;
    let home = sftp.canonicalize(".").await.map(|p| p.to_string()).unwrap_or_else(|_| "/".into());
    Ok((sftp, handle, home))
}

fn sftp_err(e: russh_sftp::client::error::Error) -> String {
    e.to_string()
}

// ───────────────────────── the remote file commands

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Connects; returns { id, home, protocol }. Errors starting with HOSTKEY| ask the user to trust the host's key.
pub async fn connect(state: &RemoteState, app: Option<&AppHandle>, args: ConnectArgs) -> Result<Value, String> {
    let protocol = args.protocol.to_lowercase();
    let label = json!({ "protocol": protocol, "host": args.host.trim(), "port": args.port, "user": args.user.trim() });
    let (conn, home) = match protocol.as_str() {
        "ftp" | "ftps" | "ftps-implicit" => {
            let a = args.clone();
            let (ftp, home) = blocking(move || ftp_open(&a)).await?;
            (Conn::Ftp(Arc::new(Mutex::new(ftp))), home)
        }
        "sftp" => {
            let (sftp, handle, home) = sftp_open(app, &args).await?;
            (Conn::Sftp { sftp: Arc::new(sftp), handle: Arc::new(handle) }, home)
        }
        other => return Err(tr!("알 수 없는 프로토콜: {other}", "Unknown protocol: {other}")),
    };
    let id = state.id();
    state.conns.lock().unwrap_or_else(|p| p.into_inner()).insert(id, (conn, label.clone()));
    let start = args.path.filter(|p| !p.trim().is_empty()).unwrap_or(home.clone());
    Ok(json!({ "id": id, "home": home, "path": start, "info": label }))
}

pub async fn list(state: &RemoteState, id: u32, path: String) -> Result<Value, String> {
    let mut items = match state.conn(id)? {
        Conn::Ftp(f) => blocking(move || ftp_list(&mut f.lock().unwrap_or_else(|p| p.into_inner()), &path)).await?,
        Conn::Sftp { sftp, .. } => {
            let dir = sftp.read_dir(path.clone()).await.map_err(sftp_err)?;
            let mut out = Vec::new();
            for e in dir {
                let name = e.file_name().to_string();
                if name == "." || name == ".." {
                    continue;
                }
                let m = e.metadata();
                let full = if path.ends_with('/') { format!("{path}{name}") } else { format!("{path}/{name}") };
                let mut is_dir = m.is_dir();
                if m.is_symlink() {
                    is_dir = sftp.metadata(full.clone()).await.map(|t| t.is_dir()).unwrap_or(false);
                }
                out.push(json!({ "name": name, "path": full, "dir": is_dir, "link": m.is_symlink(), "size": m.size.unwrap_or(0), "mtime": m.mtime.unwrap_or(0) as u64 * 1000, "perms": m.permissions }));
            }
            out
        }
    };
    items.sort_by(|a, b| b["dir"].as_bool().cmp(&a["dir"].as_bool()).then_with(|| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase())));
    Ok(Value::Array(items))
}

pub async fn read(state: &RemoteState, id: u32, path: String) -> Result<Value, String> {
    let bytes = match state.conn(id)? {
        Conn::Ftp(f) => blocking(move || ftp!(&mut *f.lock().unwrap_or_else(|p| p.into_inner()), s => s.retr_as_buffer(&path).map(Cursor::into_inner).map_err(ftp_err))).await?,
        Conn::Sftp { sftp, .. } => sftp.read(path).await.map_err(sftp_err)?,
    };
    Ok(json!({ "data": B64.encode(&bytes), "size": bytes.len() }))
}

/// Writes the bytes: SFTP through a temporary name and a rename (the old file stays whole if the upload breaks).
pub async fn write(state: &RemoteState, id: u32, path: String, data: String) -> Result<Value, String> {
    let bytes = B64.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    let size = bytes.len();
    match state.conn(id)? {
        Conn::Ftp(f) => blocking(move || ftp!(&mut *f.lock().unwrap_or_else(|p| p.into_inner()), s => s.put_file(&path, &mut Cursor::new(bytes)).map(|_| ()).map_err(ftp_err))).await?,
        Conn::Sftp { sftp, .. } => {
            let tmp = format!("{path}.mysrc-upload");
            let mut file = sftp.create(tmp.clone()).await.map_err(sftp_err)?;
            file.write_all(&bytes).await.map_err(|e| e.to_string())?;
            file.shutdown().await.map_err(|e| e.to_string())?;
            let renamed = match sftp.posix_rename(tmp.clone(), path.clone()).await {
                Ok(true) => true,
                _ => {
                    let _ = sftp.remove_file(path.clone()).await;
                    sftp.rename(tmp.clone(), path.clone()).await.is_ok()
                }
            };
            if !renamed {
                let _ = sftp.remove_file(tmp).await;
                return Err(tr!("서버에 저장할 수 없습니다: {path}", "Could not save on the server: {path}"));
            }
        }
    }
    Ok(json!({ "size": size }))
}

pub async fn stat(state: &RemoteState, id: u32, path: String) -> Result<Value, String> {
    match state.conn(id)? {
        Conn::Ftp(f) => {
            blocking(move || {
                let mut g = f.lock().unwrap_or_else(|p| p.into_inner());
                let size = ftp!(&mut *g, s => s.size(&path)).ok();
                let mtime = ftp!(&mut *g, s => s.mdtm(&path)).ok().map(|d| d.to_string());
                Ok(json!({ "exists": size.is_some(), "size": size, "mtime": mtime }))
            })
            .await
        }
        Conn::Sftp { sftp, .. } => match sftp.metadata(path).await {
            Ok(m) => Ok(json!({ "exists": true, "size": m.size, "mtime": m.mtime, "dir": m.is_dir() })),
            Err(_) => Ok(json!({ "exists": false })),
        },
    }
}

/// op: mkdir · delete · rmdir · rename (to)
pub async fn file_op(state: &RemoteState, id: u32, op: String, path: String, to: Option<String>) -> Result<Value, String> {
    match state.conn(id)? {
        Conn::Ftp(f) => {
            blocking(move || {
                let mut g = f.lock().unwrap_or_else(|p| p.into_inner());
                ftp!(&mut *g, s => match op.as_str() {
                    "mkdir" => s.mkdir(&path),
                    "delete" => s.rm(&path),
                    "rmdir" => s.rmdir(&path),
                    "rename" => s.rename(path.as_str(), to.as_deref().unwrap_or("")),
                    _ => return Err(format!("unknown op {op}")),
                })
                .map_err(ftp_err)
            })
            .await?
        }
        Conn::Sftp { sftp, .. } => match op.as_str() {
            "mkdir" => sftp.create_dir(path).await.map_err(sftp_err)?,
            "delete" => sftp.remove_file(path).await.map_err(sftp_err)?,
            "rmdir" => sftp.remove_dir(path).await.map_err(sftp_err)?,
            "rename" => sftp.rename(path, to.unwrap_or_default()).await.map_err(sftp_err)?,
            _ => return Err(format!("unknown op {op}")),
        },
    }
    Ok(json!(true))
}

pub async fn disconnect(state: &RemoteState, id: u32) -> Result<Value, String> {
    let conn = state.conns.lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
    match conn {
        Some((Conn::Ftp(f), _)) => {
            let _ = blocking(move || {
                let _ = ftp!(&mut *f.lock().unwrap_or_else(|p| p.into_inner()), s => s.quit());
                Ok(())
            })
            .await;
        }
        Some((Conn::Sftp { sftp, handle }, _)) => {
            let _ = sftp.close().await;
            let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        }
        None => {}
    }
    Ok(json!(true))
}

// ───────────────────────── the console

/// Keeps a partial UTF-8 character for the next chunk.
#[derive(Default)]
pub struct Utf8Carry(Vec<u8>);

impl Utf8Carry {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.0.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.0) {
                Ok(s) => {
                    out.push_str(s);
                    self.0.clear();
                    return out;
                }
                Err(e) => {
                    let good = e.valid_up_to();
                    out.push_str(std::str::from_utf8(&self.0[..good]).unwrap_or(""));
                    match e.error_len() {
                        Some(bad) => {
                            out.push('\u{fffd}');
                            self.0.drain(..good + bad);
                        }
                        None => {
                            self.0.drain(..good);
                            return out;
                        }
                    }
                }
            }
        }
    }
}

/// Telnet: answers option negotiation (we take ECHO and SUPPRESS-GO-AHEAD from the server and offer the window
/// size), strips commands, and returns the data bytes and the replies to send.
#[derive(Default)]
pub struct Telnet {
    state: u8,
    cmd: u8,
    pub cols: u16,
    pub rows: u16,
}

pub const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;
const NAWS: u8 = 31;

impl Telnet {
    pub fn naws(&self) -> Vec<u8> {
        let mut v = vec![IAC, SB, NAWS];
        for b in [self.cols.to_be_bytes(), self.rows.to_be_bytes()].concat() {
            v.push(b);
            if b == IAC {
                v.push(IAC);
            }
        }
        v.extend([IAC, SE]);
        v
    }
    pub fn feed(&mut self, input: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let (mut data, mut reply) = (Vec::new(), Vec::new());
        for &b in input {
            match self.state {
                0 => {
                    if b == IAC {
                        self.state = 1;
                    } else {
                        data.push(b);
                    }
                }
                1 => match b {
                    IAC => {
                        data.push(IAC);
                        self.state = 0;
                    }
                    DO | DONT | WILL | WONT => {
                        self.cmd = b;
                        self.state = 2;
                    }
                    SB => self.state = 3,
                    _ => self.state = 0,
                },
                2 => {
                    match (self.cmd, b) {
                        (DO, NAWS) => {
                            reply.extend([IAC, WILL, NAWS]);
                            reply.extend(self.naws());
                        }
                        (DO, opt) => reply.extend([IAC, WONT, opt]),
                        (WILL, 1) | (WILL, 3) => reply.extend([IAC, DO, b]),
                        (WILL, opt) => reply.extend([IAC, DONT, opt]),
                        _ => {}
                    }
                    self.state = 0;
                }
                3 => {
                    if b == IAC {
                        self.state = 4;
                    }
                }
                _ => self.state = if b == SE { 0 } else { 3 },
            }
        }
        (data, reply)
    }
}

pub fn escape_iac(bytes: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(bytes.len());
    for &b in bytes {
        v.push(b);
        if b == IAC {
            v.push(IAC);
        }
    }
    v
}

/// The sink of console output: events in the app, a channel in tests.
pub type Sink = Arc<dyn Fn(u32, Option<String>) + Send + Sync>;

pub async fn term_open(state: &RemoteState, app: Option<&AppHandle>, args: ConnectArgs, sink: Sink) -> Result<Value, String> {
    let id = state.id();
    let (tx, mut rx) = mpsc::unbounded_channel::<TermCmd>();
    let cols = args.cols.unwrap_or(120).clamp(20, 500);
    let rows = args.rows.unwrap_or(30).clamp(5, 200);
    match args.protocol.to_lowercase().as_str() {
        "ssh" => {
            let handle = ssh_connect(app, &args).await?;
            let mut channel = handle.channel_open_session().await.map_err(|e| e.to_string())?;
            channel.request_pty(false, "xterm-256color", cols, rows, 0, 0, &[]).await.map_err(|e| e.to_string())?;
            channel.request_shell(false).await.map_err(|e| e.to_string())?;
            tauri::async_runtime::spawn(async move {
                let mut carry = Utf8Carry::default();
                loop {
                    tokio::select! {
                        msg = channel.wait() => match msg {
                            Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                                let s = carry.push(&data);
                                if !s.is_empty() { sink(id, Some(s)); }
                            }
                            Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                            Some(ChannelMsg::ExitStatus { .. }) => {}
                            _ => {}
                        },
                        cmd = rx.recv() => match cmd {
                            Some(TermCmd::Write(bytes)) => { if channel.data(&bytes[..]).await.is_err() { break; } }
                            Some(TermCmd::Resize(c, r)) => { let _ = channel.window_change(c, r, 0, 0).await; }
                            Some(TermCmd::Close) | None => { let _ = channel.close().await; break; }
                        },
                    }
                }
                let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
                sink(id, None);
            });
        }
        "telnet" => {
            let sa = addr(&args, 23)?;
            let stream = tokio::time::timeout(timeout(&args), tokio::net::TcpStream::connect(sa)).await.map_err(|_| tr!("연결 시간이 지났습니다 ({sa})", "Connection timed out ({sa})"))?.map_err(|e| tr!("연결할 수 없습니다 ({sa}): {e}", "Could not connect to {sa}: {e}"))?;
            let (mut reader, mut writer) = stream.into_split();
            tauri::async_runtime::spawn(async move {
                let mut telnet = Telnet { cols: cols as u16, rows: rows as u16, ..Default::default() };
                let mut carry = Utf8Carry::default();
                let mut buf = vec![0u8; 8192];
                loop {
                    tokio::select! {
                        n = reader.read(&mut buf) => match n {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                let (data, reply) = telnet.feed(&buf[..n]);
                                if !reply.is_empty() && writer.write_all(&reply).await.is_err() { break; }
                                let s = carry.push(&data);
                                if !s.is_empty() { sink(id, Some(s)); }
                            }
                        },
                        cmd = rx.recv() => match cmd {
                            Some(TermCmd::Write(bytes)) => { if writer.write_all(&escape_iac(&bytes)).await.is_err() { break; } }
                            Some(TermCmd::Resize(c, r)) => { telnet.cols = c as u16; telnet.rows = r as u16; let _ = writer.write_all(&telnet.naws()).await; }
                            Some(TermCmd::Close) | None => break,
                        },
                    }
                }
                sink(id, None);
            });
        }
        other => return Err(tr!("알 수 없는 콘솔 종류: {other}", "Unknown console kind: {other}")),
    }
    state.terms.lock().unwrap_or_else(|p| p.into_inner()).insert(id, tx);
    Ok(json!({ "id": id }))
}

fn term_send(state: &RemoteState, id: u32, cmd: TermCmd) -> Result<Value, String> {
    let terms = state.terms.lock().unwrap_or_else(|p| p.into_inner());
    let tx = terms.get(&id).ok_or_else(|| tr!("콘솔이 닫혔습니다", "The console is closed"))?;
    tx.send(cmd).map_err(|_| tr!("콘솔이 닫혔습니다", "The console is closed"))?;
    Ok(json!(true))
}

// ───────────────────────── Tauri commands

fn event_sink(app: &AppHandle) -> Sink {
    let app = app.clone();
    Arc::new(move |id, data| {
        let _ = match data {
            Some(d) => app.emit("term-output", json!({ "id": id, "data": d })),
            None => app.emit("term-exit", json!({ "id": id })),
        };
    })
}

#[tauri::command]
pub async fn remote_connect(app: AppHandle, state: State<'_, Arc<RemoteState>>, args: ConnectArgs) -> Result<Value, String> {
    connect(&state, Some(&app), args).await
}

#[tauri::command]
pub async fn remote_list(state: State<'_, Arc<RemoteState>>, id: u32, path: String) -> Result<Value, String> {
    list(&state, id, path).await
}

#[tauri::command]
pub async fn remote_read(state: State<'_, Arc<RemoteState>>, id: u32, path: String) -> Result<Value, String> {
    read(&state, id, path).await
}

#[tauri::command]
pub async fn remote_write(state: State<'_, Arc<RemoteState>>, id: u32, path: String, data: String) -> Result<Value, String> {
    write(&state, id, path, data).await
}

#[tauri::command]
pub async fn remote_stat(state: State<'_, Arc<RemoteState>>, id: u32, path: String) -> Result<Value, String> {
    stat(&state, id, path).await
}

#[tauri::command]
pub async fn remote_op(state: State<'_, Arc<RemoteState>>, id: u32, op: String, path: String, to: Option<String>) -> Result<Value, String> {
    file_op(&state, id, op, path, to).await
}

#[tauri::command]
pub async fn remote_disconnect(state: State<'_, Arc<RemoteState>>, id: u32) -> Result<Value, String> {
    disconnect(&state, id).await
}

#[tauri::command]
pub fn remote_connections(state: State<'_, Arc<RemoteState>>) -> Value {
    let conns = state.conns.lock().unwrap_or_else(|p| p.into_inner());
    Value::Array(conns.iter().map(|(id, (_, info))| json!({ "id": id, "info": info })).collect())
}

#[tauri::command]
pub async fn term_open_cmd(app: AppHandle, state: State<'_, Arc<RemoteState>>, args: ConnectArgs) -> Result<Value, String> {
    term_open(&state, Some(&app), args, event_sink(&app)).await
}

#[tauri::command]
pub fn term_write(state: State<'_, Arc<RemoteState>>, id: u32, data: String) -> Result<Value, String> {
    term_send(&state, id, TermCmd::Write(data.into_bytes()))
}

#[tauri::command]
pub fn term_resize(state: State<'_, Arc<RemoteState>>, id: u32, cols: u32, rows: u32) -> Result<Value, String> {
    term_send(&state, id, TermCmd::Resize(cols.clamp(20, 500), rows.clamp(5, 200)))
}

#[tauri::command]
pub fn term_close(state: State<'_, Arc<RemoteState>>, id: u32) -> Result<Value, String> {
    let _ = term_send(&state, id, TermCmd::Close);
    state.terms.lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
    Ok(json!(true))
}

#[cfg(any(test, feature = "test-servers"))]
pub mod testsrv;

#[cfg(test)]
mod tests;
