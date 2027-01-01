//! Signing in to a drive service (OAuth 2.0): the authorization code with PKCE, the answer taken on this
//! computer (a loopback address), in the user's own browser. The program never sees the password.
//!
//! The refresh token is kept by `secrets` (`cloudtoken/<id>`); access tokens stay in memory.
use crate::cloud::{self, Drive};
use crate::{secrets, tr};
use base64::Engine;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The port the answer comes to when the drive names none: some services want the whole address registered.
pub const PORT: u16 = 47831;

struct Service {
    auth: &'static str,
    token: &'static str,
    /// Where a token is given back ("" when the service has no such address).
    revoke: &'static str,
    scope: &'static str,
    /// More for the sign-in address.
    more: &'static [(&'static str, &'static str)],
}

fn service(kind: &str) -> Option<Service> {
    Some(match kind {
        "graph" => Service {
            auth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            revoke: "",
            scope: "Files.ReadWrite offline_access",
            more: &[("prompt", "select_account")],
        },
        "googleapis" => Service {
            auth: "https://accounts.google.com/o/oauth2/v2/auth",
            token: "https://oauth2.googleapis.com/token",
            revoke: "https://oauth2.googleapis.com/revoke",
            scope: "https://www.googleapis.com/auth/drive",
            more: &[("access_type", "offline"), ("prompt", "consent")],
        },
        "dropboxapi" => Service {
            auth: "https://www.dropbox.com/oauth2/authorize",
            token: "https://api.dropboxapi.com/oauth2/token",
            revoke: "https://api.dropboxapi.com/2/auth/token/revoke",
            scope: "files.metadata.read files.content.read files.content.write",
            more: &[("token_access_type", "offline")],
        },
        _ => return None,
    })
}

fn known(drive: &Drive) -> Result<Service, String> {
    service(&drive.kind).ok_or_else(|| format!("unknown service: {}", drive.kind))
}
fn or<'a>(own: &'a str, usual: &'a str) -> &'a str {
    if own.is_empty() { usual } else { own }
}

type Tokens = HashMap<String, (String, Instant)>;
/// Access tokens by drive, and when they end.
static TOKENS: Mutex<Option<Tokens>> = Mutex::new(None);
/// The sign-in that waits: a newer one, or Cancel, ends the older.
static TURN: AtomicU64 = AtomicU64::new(0);

fn tokens<T>(f: impl FnOnce(&mut Tokens) -> T) -> T {
    f(TOKENS.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new))
}
/// The access token the server refused is not used again.
pub fn forget(id: &str) {
    tokens(|t| t.remove(id));
}

fn random() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

pub fn encode(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}
fn form(fields: &[(&str, &str)]) -> String {
    fields.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect::<Vec<_>>().join("&")
}

fn sign_in_again() -> String {
    tr!("이 드라이브에 로그인되어 있지 않습니다. 설정 > 클라우드 드라이브에서 로그인하세요.", "You are not signed in to this drive. Sign in under Settings > Cloud drives.")
}

/// A request to the token address; the new access token is kept, a new refresh token too.
fn ask_token(drive: &Drive, fields: &[(&str, &str)]) -> Result<String, String> {
    let s = known(drive)?;
    let secret = secrets::get(&format!("cloudsecret/{}", drive.id)).unwrap_or_default();
    let mut all = vec![("client_id", drive.client.trim())];
    if !secret.is_empty() {
        all.push(("client_secret", &secret));
    }
    all.extend_from_slice(fields);
    let request = ureq::http::Request::builder().method("POST").uri(or(&drive.token, s.token)).header("Content-Type", "application/x-www-form-urlencoded").header("Accept", "application/json");
    let r = cloud::send(request, form(&all).into_bytes())?;
    let answer: Value = serde_json::from_slice(&r.body).unwrap_or(Value::Null);
    let Some(access) = answer["access_token"].as_str().filter(|_| r.status < 300) else {
        if answer["error"] == "invalid_grant" && fields.iter().any(|f| f.0 == "refresh_token") {
            secrets::remove(&format!("cloudtoken/{}", drive.id));
            return Err(sign_in_again());
        }
        let why = answer["error_description"].as_str().or(answer["error"].as_str()).unwrap_or("").lines().next().unwrap_or("").to_string();
        return Err(tr!("로그인 서버가 거절했습니다 ({}): {why}", "The sign-in server refused ({}): {why}", r.status));
    };
    let seconds = answer["expires_in"].as_u64().or_else(|| answer["expires_in"].as_str()?.parse().ok()).unwrap_or(3600);
    // A little early: a request may take a moment.
    tokens(|t| t.insert(drive.id.clone(), (access.to_string(), Instant::now() + Duration::from_secs(seconds.saturating_sub(60)))));
    if let Some(refresh) = answer["refresh_token"].as_str() {
        secrets::set(&format!("cloudtoken/{}", drive.id), refresh)?;
    }
    Ok(access.to_string())
}

/// A token for a request: the one in memory, or a new one for the refresh token.
pub fn access(drive: &Drive) -> Result<String, String> {
    if let Some((token, _)) = tokens(|t| t.get(&drive.id).filter(|x| x.1 > Instant::now()).cloned()) {
        return Ok(token);
    }
    let refresh = secrets::get(&format!("cloudtoken/{}", drive.id)).ok_or_else(sign_in_again)?;
    ask_token(drive, &[("grant_type", "refresh_token"), ("refresh_token", &refresh)])
}

pub fn signed_in(id: &str) -> bool {
    secrets::get(&format!("cloudtoken/{id}")).is_some()
}

/// Gives the tokens back where the service takes them, and forgets them here in any case.
pub fn sign_out(drive: &Drive) {
    let refresh = secrets::get(&format!("cloudtoken/{}", drive.id));
    let mut access = tokens(|t| t.remove(&drive.id)).map(|x| x.0);
    let Ok(s) = known(drive) else { return };
    if access.is_none() && drive.kind == "dropboxapi" {
        access = refresh.as_deref().and_then(|r| ask_token(drive, &[("grant_type", "refresh_token"), ("refresh_token", r)]).ok());
        forget(&drive.id);
    }
    secrets::remove(&format!("cloudtoken/{}", drive.id));
    // (A drive with its own token address has its own address for this too.)
    let revoke = if drive.token.is_empty() || s.revoke.is_empty() { s.revoke.to_string() } else { drive.token.replace("/token", "/revoke") };
    if revoke.is_empty() {
        return;
    }
    let mut request = ureq::http::Request::builder().method("POST").uri(revoke);
    let mut body = String::new();
    if drive.kind == "dropboxapi" {
        let Some(access) = access else { return };
        request = request.header("Authorization", format!("Bearer {access}"));
    } else {
        let Some(token) = refresh.or(access) else { return };
        request = request.header("Content-Type", "application/x-www-form-urlencoded");
        body = form(&[("token", &token)]);
    }
    let _ = cloud::send(request, body.into_bytes());
}

/// Ends a sign-in that waits for the browser.
pub fn cancel() {
    TURN.fetch_add(1, Ordering::SeqCst);
}

/// The whole sign-in: opens the browser (`open`), waits for its answer on this computer, gets the tokens.
pub fn sign_in(drive: &Drive, wait: Duration, open: impl FnOnce(&str) -> Result<(), String>) -> Result<(), String> {
    let s = known(drive)?;
    if drive.client.trim().is_empty() {
        return Err(tr!("클라이언트 ID 가 없습니다.", "There is no client id."));
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let port = if drive.port == 0 { PORT } else { drive.port };
    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| tr!("이 컴퓨터의 포트 {port} 을(를) 쓸 수 없습니다: {e}", "Port {port} of this computer cannot be used: {e}"))?;
    // Some browsers go to the IPv6 address of "localhost" first.
    let second = TcpListener::bind(("::1", port)).ok();
    for l in [Some(&listener), second.as_ref()].into_iter().flatten() {
        l.set_nonblocking(true).map_err(|e| e.to_string())?;
    }
    let redirect = format!("http://localhost:{port}/");
    let (state, verifier) = (random()?, random()?);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut fields = vec![("client_id", drive.client.trim()), ("response_type", "code"), ("redirect_uri", &redirect), ("scope", s.scope), ("state", &state), ("code_challenge", &challenge), ("code_challenge_method", "S256")];
    fields.extend_from_slice(s.more);
    open(&format!("{}?{}", or(&drive.auth, s.auth), form(&fields)))?;
    let end = Instant::now() + wait;
    let code = loop {
        if TURN.load(Ordering::SeqCst) != turn {
            return Err(tr!("로그인을 취소했습니다.", "The sign-in was cancelled."));
        }
        if Instant::now() > end {
            return Err(tr!("브라우저에서 로그인이 끝나지 않았습니다.", "The sign-in in the browser was not finished."));
        }
        let Some(stream) = [Some(&listener), second.as_ref()].into_iter().flatten().find_map(|l| l.accept().ok()).map(|x| x.0) else {
            std::thread::sleep(Duration::from_millis(50));
            continue;
        };
        if let Some(answer) = take_answer(stream, &state) {
            break answer?;
        }
    };
    ask_token(drive, &[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect), ("code_verifier", &verifier)])?;
    if !signed_in(&drive.id) {
        return Err(tr!("서비스가 계속 쓸 수 있는 토큰을 주지 않았습니다.", "The service gave no token for later use."));
    }
    Ok(())
}

/// What the browser brings: None for anything that is not the answer of this sign-in (a picture for the tab…).
fn take_answer(mut stream: TcpStream, state: &str) -> Option<Result<String, String>> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut first = String::new();
    let mut reader = BufReader::new(stream.try_clone().ok()?.take(64 * 1024));
    reader.read_line(&mut first).ok()?;
    let mut line = String::new();
    while reader.read_line(&mut line).unwrap_or(0) > 2 {
        line.clear();
    }
    let query = first.split(' ').nth(1)?.split_once('?').map_or("", |x| x.1);
    let field = |name: &str| query.split('&').filter_map(|p| p.split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| cloud::decode(&v.replace('+', " ")));
    let mine = field("state").as_deref() == Some(state);
    let result = match (mine, field("code"), field("error")) {
        (true, Some(code), _) => Some(Ok(code)),
        (true, None, Some(e)) => Some(Err(tr!("로그인하지 않았습니다: {}", "You did not sign in: {}", field("error_description").unwrap_or(e)))),
        _ => None,
    };
    let (status, text) = match &result {
        Some(Ok(_)) => ("200 OK", tr!("로그인했습니다. 이 탭을 닫고 프로그램으로 돌아가세요.", "You are signed in. Close this tab and go back to the program.")),
        Some(Err(_)) => ("200 OK", tr!("로그인하지 않았습니다. 이 탭을 닫아도 됩니다.", "You are not signed in. You can close this tab.")),
        None => ("404 Not Found", String::new()),
    };
    let page = format!("<!doctype html><meta charset=\"utf-8\"><title>MyOmniDocs</title><p style=\"font:16px sans-serif;margin:3em\">{text}</p>");
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}", page.len());
    result
}

// ───────────────────────── commands

/// Opens the sign-in page. The tests' own server on this computer is asked directly: no browser starts.
fn show(url: &str) -> Result<(), String> {
    if std::env::var_os("MYOMNIDOCS_CONFIG_DIR").is_some() {
        if !url.starts_with("http://127.0.0.1:") {
            return Err("tests start no browser".into());
        }
        let request = ureq::http::Request::builder().method("GET").uri(url);
        std::thread::spawn(move || cloud::send(request, Vec::new()));
        return Ok(());
    }
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err(format!("not a web address: {url}"));
    }
    // (Not through the file manager: it takes commas in an address for its own.)
    #[cfg(windows)]
    {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let code = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) }.0 as isize;
        if code > 32 { Ok(()) } else { Err(format!("ShellExecute {code}")) }
    }
    #[cfg(not(windows))]
    crate::files::open_with_system(std::path::Path::new(url))
}

#[tauri::command]
pub async fn cloud_sign_in(drive: Drive) -> Result<(), String> {
    crate::blocking(move || sign_in(&drive, Duration::from_secs(300), show)).await
}

#[tauri::command]
pub fn cloud_sign_in_cancel() {
    cancel();
}

#[tauri::command]
pub async fn cloud_sign_out(drive: Drive) -> Result<(), String> {
    crate::blocking(move || {
        sign_out(&drive);
        Ok(())
    })
    .await
}

/// Which of these drives are signed in.
#[tauri::command]
pub fn cloud_signed_in(ids: Vec<String>) -> HashMap<String, bool> {
    ids.into_iter().map(|id| (id.clone(), signed_in(&id))).collect()
}
