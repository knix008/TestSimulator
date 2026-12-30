//! The connection to AI services. The page asks through here: a server on this computer need not know
//! the page's origin, and keys stay in the system's credential store. They are never handed back to
//! the page, which writes `{{key}}` where one belongs.
use crate::{blocking, say, test_folder, R};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read};
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;

const MARK: &str = "{{key}}";
static STOPPED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
fn stopped<T>(f: impl FnOnce(&mut HashSet<String>) -> T) -> T {
    f(STOPPED.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashSet::new))
}

/// Keys go by the service they belong to: nothing else can be looked up.
fn entry(model: &str) -> R<keyring::Entry> {
    if model.is_empty() || model.len() > 40 || !model.chars().all(|c| c.is_ascii_alphanumeric()) { return Err("bad model id".into()) }
    // Tests keep theirs away from the user's.
    let service = if test_folder().is_some() { "MyHangulDocs tests" } else { "MyHangulDocs" };
    keyring::Entry::new(service, &format!("ai-{model}")).map_err(say)
}
/// Keeps a key; an empty one deletes it.
#[tauri::command]
pub async fn ai_key(model: String, key: String) -> R<()> {
    blocking(move || {
        let e = entry(&model)?;
        match if key.trim().is_empty() { e.delete_credential() } else { e.set_password(key.trim()) } {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(say(e)),
        }
    })
    .await
}

/// Whether a key is kept, not which.
#[tauri::command]
pub async fn ai_has_key(model: String) -> R<bool> {
    blocking(move || match entry(&model)?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(say(e)),
    })
    .await
}

#[derive(Deserialize)]
pub struct Question {
    /// Whose key goes with it; `key`: one that was typed and is not kept yet.
    model: String,
    key: Option<String>,
    /// The name by which it can be stopped.
    op: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    stream: bool,
}
#[derive(Serialize)]
pub struct Answer {
    status: u16,
    text: String,
    /// How many lines went ahead: they come by another way, and the page waits for the last.
    lines: u32,
}

/// A key goes over TLS, or to this computer, and nowhere else.
fn may_carry_key(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else { return url.starts_with("https://") };
    let place = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = match place.strip_prefix('[') { Some(six) => six.split(']').next().unwrap_or(""), None => place.split(':').next().unwrap_or("") };
    !place.contains('@') && matches!(host, "localhost" | "127.0.0.1" | "::1")
}
fn headers(q: &Question, kept: impl FnOnce() -> Option<String>) -> R<Vec<(String, String)>> {
    let mut out = q.headers.clone();
    if !out.iter().any(|h| h.1.contains(MARK)) { return Ok(out) }
    match q.key.clone().filter(|k| !k.trim().is_empty()).or_else(kept) {
        Some(k) if may_carry_key(&q.url) => out.iter_mut().for_each(|h| h.1 = h.1.replace(MARK, k.trim())),
        Some(_) => return Err("key-needs-https".into()),
        None => out.retain(|h| !h.1.contains(MARK)),
    }
    Ok(out)
}
/// Asks, and hands over the answer line by line when it is to be streamed. Redirects are not followed.
fn ask(q: &Question, headers: Vec<(String, String)>, mut line: impl FnMut(String)) -> R<Answer> {
    if !(q.url.starts_with("https://") || q.url.starts_with("http://")) { return Err("the address starts with http:// or https://".into()) }
    let tls = ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
    // A model on this computer may take minutes to load before its first word.
    let agent: ureq::Agent = ureq::Agent::config_builder().tls_config(tls).http_status_as_error(false).max_redirects(0).timeout_connect(Some(Duration::from_secs(15))).timeout_recv_response(Some(Duration::from_secs(900))).build().into();
    let r = match &q.body {
        Some(b) => headers.iter().fold(agent.post(&q.url), |r, (k, v)| r.header(k, v)).send(b),
        None => headers.iter().fold(agent.get(&q.url), |r, (k, v)| r.header(k, v)).call(),
    };
    let r = r.map_err(|e| format!("cannot be reached: {e}"))?;
    let status = r.status().as_u16();
    let mut reader = BufReader::new(r.into_body().into_reader());
    if !q.stream || status >= 300 {
        let mut b = vec![];
        reader.take(64 << 20).read_to_end(&mut b).map_err(say)?;
        return Ok(Answer { status, text: String::from_utf8_lossy(&b).into_owned(), lines: 0 });
    }
    // Whole lines: a letter of several bytes is never cut in two.
    let mut b = vec![];
    let mut lines = 0;
    while reader.read_until(b'\n', &mut b).map_err(say)? > 0 {
        if stopped(|s| s.contains(&q.op)) { break }
        line(String::from_utf8_lossy(&b).trim_end().to_string());
        lines += 1;
        b.clear();
    }
    Ok(Answer { status, text: String::new(), lines })
}
#[tauri::command]
pub async fn ai_ask(question: Question, lines: Channel<String>) -> R<Answer> {
    blocking(move || {
        let h = headers(&question, || entry(&question.model).ok()?.get_password().ok())?;
        let r = ask(&question, h, |l| { let _ = lines.send(l); });
        stopped(|s| s.remove(&question.op));
        r
    })
    .await
}
#[tauri::command]
pub fn ai_stop(op: String) {
    stopped(|s| s.insert(op));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn question(url: String) -> Question {
        Question { model: "m1".into(), key: None, op: "t".into(), url, headers: vec![("x-api-key".into(), MARK.into()), ("x-other".into(), "1".into())], body: Some("{}".into()), stream: true }
    }
    #[test]
    fn an_answer_arrives_line_by_line_with_the_key() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/x", l.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut b = [0; 4096];
            let mut heard = String::new();
            while !heard.contains("\r\n\r\n{}") { let n = c.read(&mut b).unwrap(); heard += &String::from_utf8_lossy(&b[..n]) }
            c.write_all("HTTP/1.1 200 OK\r\nconnection: close\r\n\r\ndata: 가나\n\ndata: 다".as_bytes()).unwrap();
            heard
        });
        let q = question(url);
        let mut got = vec![];
        let r = ask(&q, headers(&q, || Some(" secret\n".into())).unwrap(), |l| got.push(l)).unwrap();
        assert_eq!((r.status, r.lines, got), (200, 3, vec!["data: 가나".to_string(), String::new(), "data: 다".into()]));
        let heard = server.join().unwrap();
        assert!(heard.contains("x-api-key: secret\r\n") && heard.starts_with("POST /v1/x "), "{heard}");
    }
    #[test]
    fn keys_go_over_tls_or_stay_here() {
        for (url, may) in [("https://a.example/v1", true), ("http://127.0.0.1:11434/x", true), ("http://localhost/x", true), ("http://[::1]:80/x", true), ("http://a.example", false), ("http://localhost@a.example/", false), ("http://localhost.a.example/", false), ("file:///x", false)] {
            assert_eq!(headers(&question(url.into()), || Some("k".into())).is_ok(), may, "{url}");
        }
        // Without a key its header is left out, and the rest goes anywhere.
        assert_eq!(headers(&question("http://a.example".into()), || None).unwrap().len(), 1);
        assert!(entry("../other").is_err());
    }
}
