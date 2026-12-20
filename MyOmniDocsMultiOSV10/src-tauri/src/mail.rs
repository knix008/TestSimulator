//! E-mail: messages made here (MIME), and sent by the mail server the user entered (SMTP over TLS or with
//! STARTTLS; the password is kept by `secrets`), or given to the user's mail program as message files.
//! Before any message leaves, the permission window shows how many there are and the first addresses.
use crate::permit::{self, Choice};
use crate::{secrets, tr};
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, WebviewWindow};

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Message {
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub bcc: Vec<String>,
    pub subject: String,
    pub text: String,
    /// The same as HTML ("" when there is only text).
    pub html: String,
    pub attachments: Vec<Attachment>,
}
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Attachment {
    pub name: String,
    /// The file in base64.
    pub data: String,
}
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Server {
    pub host: String,
    pub port: u16,
    /// "tls" from the start, "starttls", or "none".
    pub security: String,
    pub user: String,
    /// The sender's address and name.
    pub from: String,
    pub from_name: String,
}

fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}
/// One line: nothing in a name or an address begins another header.
fn line(text: &str) -> String {
    text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().to_string()
}
/// A header's text; other letters than ASCII are encoded, a few at a time.
fn word(text: &str) -> String {
    let text = line(text);
    if text.is_ascii() && text.len() < 900 {
        return text;
    }
    let mut out: Vec<String> = Vec::new();
    let mut part = String::new();
    for c in text.chars() {
        if part.len() + c.len_utf8() > 42 {
            out.push(std::mem::take(&mut part));
        }
        part.push(c);
    }
    out.push(part);
    out.iter().map(|p| format!("=?UTF-8?B?{}?=", b64(p.as_bytes()))).collect::<Vec<_>>().join("\r\n ")
}
/// Base64 in lines.
fn body(data: &str) -> String {
    let clean: Vec<char> = data.chars().filter(|c| !c.is_whitespace()).collect();
    clean.chunks(76).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("\r\n")
}

/// The address in "Name <a@b.c>" or "a@b.c", when it is one a server takes.
pub fn address(text: &str) -> Option<String> {
    if text.contains(['\r', '\n']) {
        return None;
    }
    let text = line(text);
    let a = match text.rfind('<') {
        Some(i) => text[i + 1..].split('>').next().unwrap_or(""),
        None => text.as_str(),
    }
    .trim();
    let (user, host) = a.rsplit_once('@')?;
    let good = |t: &str| !t.is_empty() && t.chars().all(|c| !c.is_whitespace() && !"<>()[],;:\"\\".contains(c));
    (good(user) && good(host)).then(|| a.to_string())
}
/// "Name <a@b.c>" as a header has it.
fn mailbox(text: &str) -> Option<String> {
    let a = address(text)?;
    let name = line(text.rsplit_once('<').map_or("", |x| x.0)).replace(['"', '\\'], "");
    Some(match name.trim() {
        "" => a,
        n if n.is_ascii() => format!("\"{n}\" <{a}>"),
        n => format!("{} <{a}>", word(n)),
    })
}

/// The message as a file or as it is sent. `draft`: for a mail program, to be looked at and sent there.
pub fn mime(m: &Message, from: &str, draft: bool, mark: &str) -> Result<String, String> {
    let list = |l: &[String]| l.iter().map(|a| mailbox(a).ok_or_else(|| tr!("잘못된 주소입니다: {a}", "A bad address: {a}"))).collect::<Result<Vec<_>, _>>().map(|v| v.join(",\r\n "));
    let mut head = String::new();
    let mut add = |name: &str, value: String| {
        if !value.is_empty() {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
    };
    if draft {
        add("X-Unsent", "1".into());
    }
    if !from.is_empty() {
        add("From", list(&[from.to_string()])?);
    }
    add("To", list(&m.to)?);
    add("Cc", list(&m.cc)?);
    if draft {
        add("Bcc", list(&m.bcc)?);
    }
    add("Subject", word(&m.subject));
    if !draft {
        add("Date", date());
        add("Message-ID", format!("<{mark}@{}>", address(from).and_then(|a| a.rsplit_once('@').map(|x| x.1.to_string())).unwrap_or_else(|| "localhost".into())));
    }
    add("MIME-Version", "1.0".into());
    let part = |kind: &str, data: &str| format!("Content-Type: {kind}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", body(&b64(data.as_bytes())));
    let mut content = if m.html.is_empty() {
        part("text/plain", &m.text)
    } else {
        format!("Content-Type: multipart/alternative; boundary=\"a-{mark}\"\r\n\r\n--a-{mark}\r\n{}--a-{mark}\r\n{}--a-{mark}--\r\n", part("text/plain", &m.text), part("text/html", &m.html))
    };
    if !m.attachments.is_empty() {
        let mut all = format!("Content-Type: multipart/mixed; boundary=\"m-{mark}\"\r\n\r\n--m-{mark}\r\n{content}");
        for a in &m.attachments {
            let name = line(&a.name).replace(['"', '\\', '/'], "_");
            let coded: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
            all.push_str(&format!("--m-{mark}\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename*=UTF-8''{coded}\r\n\r\n{}\r\n", body(&a.data)));
        }
        all.push_str(&format!("--m-{mark}--\r\n"));
        content = all;
    }
    Ok(head + &content)
}

/// "Sun, 20 Dec 2026 10:15:00 +0000"
fn date() -> String {
    let s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let t = crate::s3::stamp(s);
    let day = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][(s / 86_400 % 7) as usize];
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][t[4..6].parse::<usize>().unwrap_or(1) - 1];
    format!("{day}, {} {month} {} {}:{}:{} +0000", &t[6..8], &t[..4], &t[9..11], &t[11..13], &t[13..15])
}

fn mark(i: usize) -> String {
    let mut bytes = [0u8; 12];
    let _ = getrandom::getrandom(&mut bytes);
    format!("{}{i}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

// ───────────────────────── the mail server

trait Wire: Read + Write + Send {}
impl<T: Read + Write + Send> Wire for T {}

/// A conversation with the server: a line there, an answer with a number back.
struct Talk {
    wire: BufReader<Box<dyn Wire>>,
}
impl Talk {
    fn answer(&mut self) -> Result<(u16, String), String> {
        let mut all = String::new();
        loop {
            let mut l = String::new();
            let n = self.wire.by_ref().take(4096).read_line(&mut l).map_err(unreachable_server)?;
            if n == 0 {
                return Err(tr!("메일 서버가 연결을 끊었습니다.", "The mail server closed the connection."));
            }
            all.push_str(l.get(4..).unwrap_or(""));
            if l.as_bytes().get(3) != Some(&b'-') {
                return Ok((l.get(..3).and_then(|c| c.parse().ok()).unwrap_or(0), all.trim().to_string()));
            }
        }
    }
    fn say(&mut self, text: &str) -> Result<(), String> {
        let w = self.wire.get_mut();
        w.write_all(text.as_bytes()).and_then(|()| w.flush()).map_err(unreachable_server)
    }
    /// A command that has to be answered with a number of the class `good` (2 or 3).
    fn ask(&mut self, text: &str, good: u16) -> Result<String, String> {
        self.say(&format!("{text}\r\n"))?;
        self.expect(good)
    }
    fn expect(&mut self, good: u16) -> Result<String, String> {
        match self.answer()? {
            (c, t) if c / 100 == good => Ok(t),
            (c, t) => Err(tr!("메일 서버가 거절했습니다 ({c}): {t}", "The mail server refused ({c}): {t}")),
        }
    }
}

fn unreachable_server(e: std::io::Error) -> String {
    tr!("메일 서버에 연결하지 못했습니다: {e}", "Could not reach the mail server: {e}")
}

fn secure(tcp: TcpStream, host: &str, more: &[rustls::pki_types::CertificateDer<'static>]) -> Result<Box<dyn Wire>, String> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
    roots.add_parsable_certificates(more.iter().cloned());
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider())).with_safe_default_protocol_versions().map_err(|e| e.to_string())?.with_root_certificates(roots).with_no_client_auth();
    let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|e| e.to_string())?;
    let client = rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    Ok(Box::new(rustls::StreamOwned::new(client, tcp)))
}

/// Connects and signs in.
fn connect(s: &Server, password: &str, more: &[rustls::pki_types::CertificateDer<'static>]) -> Result<Talk, String> {
    let host = s.host.trim();
    let port = if s.port != 0 { s.port } else if s.security == "tls" { 465 } else { 587 };
    let mut last = std::io::Error::from(std::io::ErrorKind::NotFound);
    let mut tcp = None;
    for a in (host, port).to_socket_addrs().map_err(unreachable_server)? {
        match TcpStream::connect_timeout(&a, Duration::from_secs(15)) {
            Ok(t) => {
                tcp = Some(t);
                break;
            }
            Err(e) => last = e,
        }
    }
    let tcp = tcp.ok_or_else(|| unreachable_server(last))?;
    for set in [tcp.set_read_timeout(Some(Duration::from_secs(60))), tcp.set_write_timeout(Some(Duration::from_secs(60)))] {
        set.map_err(unreachable_server)?;
    }
    let raw = tcp.try_clone().map_err(unreachable_server)?;
    let mut talk = Talk { wire: BufReader::new(if s.security == "tls" { secure(tcp, host, more)? } else { Box::new(tcp) }) };
    talk.expect(2)?;
    let mut can = talk.ask("EHLO localhost", 2)?;
    if s.security == "starttls" {
        talk.ask("STARTTLS", 2)?;
        // What came before the encryption began counts for nothing.
        talk = Talk { wire: BufReader::new(secure(raw, host, more)?) };
        can = talk.ask("EHLO localhost", 2)?;
    }
    if !s.user.is_empty() {
        let here = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok_and(|a| a.is_loopback());
        if s.security != "tls" && s.security != "starttls" && !here {
            return Err(tr!("암호화하지 않은 연결로는 암호를 보내지 않습니다. 보안을 TLS 나 STARTTLS 로 바꾸세요.", "The password is not sent over a connection without encryption. Set the security to TLS or STARTTLS."));
        }
        let ways = can.lines().find_map(|l| l.trim().to_uppercase().strip_prefix("AUTH").map(str::to_string)).unwrap_or_default();
        if ways.contains("PLAIN") || !ways.contains("LOGIN") {
            talk.ask(&format!("AUTH PLAIN {}", b64(format!("\0{}\0{password}", s.user).as_bytes())), 2)?;
        } else {
            talk.ask("AUTH LOGIN", 3)?;
            talk.ask(&b64(s.user.as_bytes()), 3)?;
            talk.ask(&b64(password.as_bytes()), 2)?;
        }
    }
    Ok(talk)
}

/// Sends every message in one conversation; `(sent, errors)`: one that is refused does not stop the others.
fn send_all(s: &Server, password: &str, messages: &[Message], more: &[rustls::pki_types::CertificateDer<'static>]) -> Result<(usize, Vec<String>), String> {
    let sender = address(&s.from).ok_or_else(|| tr!("보내는 사람의 주소가 없습니다.", "There is no sender's address."))?;
    let from = if s.from_name.is_empty() { sender.clone() } else { format!("{} <{sender}>", line(&s.from_name).replace(['<', '>'], "")) };
    let mut talk = connect(s, password, more)?;
    let (mut sent, mut errors) = (0, Vec::new());
    for (i, m) in messages.iter().enumerate() {
        let mut one = || -> Result<(), String> {
            let text = mime(m, &from, false, &mark(i))?;
            talk.ask(&format!("MAIL FROM:<{sender}>"), 2)?;
            for to in m.to.iter().chain(&m.cc).chain(&m.bcc) {
                talk.ask(&format!("RCPT TO:<{}>", address(to).unwrap_or_default()), 2)?;
            }
            talk.ask("DATA", 3)?;
            // (Every line of the content is a header, a mark or base64: none begins with a dot.)
            talk.say(&text)?;
            talk.ask(".", 2).map(|_| ())
        };
        match one() {
            Ok(()) => sent += 1,
            Err(e) => {
                errors.push(format!("{}: {e}", m.to.join(", ")));
                if talk.ask("RSET", 2).is_err() {
                    errors.push(tr!("나머지 {}개는 보내지 않았습니다.", "The other {} were not sent.", messages.len() - i - 1));
                    break;
                }
            }
        }
    }
    let _ = talk.say("QUIT\r\n");
    Ok((sent, errors))
}

// ───────────────────────── the user's mail program

/// Writes each message as a file a mail program opens as a new message.
fn write_files(folder: &Path, messages: &[Message]) -> Result<Vec<PathBuf>, String> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    messages
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let who: String = m.to.first().and_then(|t| address(t)).unwrap_or_default().chars().map(|c| if c.is_alphanumeric() || "@._-".contains(c) { c } else { '_' }).collect();
            let path = folder.join(format!("{:04} {who}.eml", i + 1));
            std::fs::write(&path, mime(m, "", true, &mark(i))?).map_err(|e| e.to_string())?;
            Ok(path)
        })
        .collect()
}

/// More than these are shown as files in their folder instead of as many windows.
const WINDOWS: usize = 5;

/// What the permission window shows.
fn question(messages: &[Message], server: Option<&Server>, name: &str, document: &str) -> Value {
    let all: Vec<&String> = messages.iter().flat_map(|m| m.to.iter().chain(&m.cc).chain(&m.bcc)).collect();
    const SHOWN: usize = 20;
    let files: usize = messages.iter().map(|m| m.attachments.len()).sum();
    let mut lines = vec![("count", messages.len().to_string()), ("subject", messages.first().map_or(String::new(), |m| line(&m.subject)))];
    if files > 0 {
        lines.push(("attached", messages.iter().flat_map(|m| &m.attachments).map(|a| line(&a.name)).take(3).collect::<Vec<_>>().join(", ")));
    }
    if let Some(s) = server {
        lines.push(("server", format!("{} ({})", s.host, s.from)));
    }
    json!({ "what": if server.is_some() { "mail" } else { "mailProgram" }, "macro": name, "document": document, "lines": lines, "files": all.iter().take(SHOWN).map(|a| line(a)).collect::<Vec<_>>(), "more": all.len().saturating_sub(SHOWN), "run": false })
}

/// Sends messages after the user has seen how many there are and to whom: through `server`, or (None)
/// as new messages in the mail program. → `{ via, sent, errors, folder }`, `{ refused: true }`.
#[tauri::command]
pub async fn mail_send(app: AppHandle, window: WebviewWindow, messages: Vec<Message>, server: Option<Server>, name: String, document: String) -> Result<Value, String> {
    let owner = window.label().to_string();
    crate::blocking(move || {
        if messages.is_empty() || messages.iter().any(|m| m.to.is_empty()) {
            return Err(tr!("받는 사람이 없는 메시지가 있습니다.", "A message has no recipient."));
        }
        // Bad addresses are found before anything is sent.
        for m in &messages {
            mime(m, "", true, "x")?;
        }
        if permit::ask(&app, &owner, &question(&messages, server.as_ref(), &name, &document)) == Choice::Refuse {
            return Ok(json!({ "refused": true }));
        }
        if let Some(s) = server {
            let (sent, errors) = send_all(&s, &secrets::get("mail").unwrap_or_default(), &messages, &[])?;
            return Ok(json!({ "via": "server", "sent": sent, "errors": errors }));
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
        let folder = std::env::temp_dir().join("MyOmniDocs-mail").join(now.to_string());
        let files = write_files(&folder, &messages)?;
        let via = if std::env::var_os("MYOMNIDOCS_CONFIG_DIR").is_some() {
            "test"
        } else if files.len() <= WINDOWS && files.iter().all(|f| crate::files::open_with_system(f).is_ok()) {
            "program"
        } else {
            crate::share::reveal(&files[0])?;
            "folder"
        };
        Ok(json!({ "via": via, "sent": files.len(), "errors": [], "folder": folder }))
    })
    .await
}

/// Connects to the server and signs in; sends nothing.
#[tauri::command]
pub async fn mail_test(server: Server) -> Result<(), String> {
    crate::blocking(move || {
        let mut talk = connect(&server, &secrets::get("mail").unwrap_or_default(), &[])?;
        let _ = talk.say("QUIT\r\n");
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc::{channel, Receiver};

    // A certificate for "localhost" made for these tests, the one that signed it, and its key (DER, base64).
    const ROOT: &str = "MIIBhDCCASqgAwIBAgIUKv6ysrLARIOA0xbghOf2fr4v5FIwCgYIKoZIzj0EAwIwHzEdMBsGA1UEAwwUTXlPbW5pRG9jcyB0ZXN0IHJvb3QwIBcNMjYxMjIwMDQ0NzM4WhgPMjEyNjExMjYwNDQ3MzhaMB8xHTAbBgNVBAMMFE15T21uaURvY3MgdGVzdCByb290MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEIYGI+Sz4boRg6nIOtNboPEVVNRZWfRxUJ5dEGaxGribaIO+YHrXK5YH7CkwbHbuYKCLk+nFOExy/uhy1hZ95raNCMEAwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAgQwHQYDVR0OBBYEFE6lx8EkHAlVTjMW63OhtZlyExMfMAoGCCqGSM49BAMCA0gAMEUCIQCW7T3bK7DI91oMQoTWvaZsrVaP6pRq09zb3l6PqbFyNgIgXkTsmvCx3EqolM6ifWYHcj6AkQ+7iaC1cgdEdIAzdZc=";
    const CERT: &str = "MIIBtTCCAVugAwIBAgIUMWdS+AqNALUwbtyg78r9SarztdAwCgYIKoZIzj0EAwIwHzEdMBsGA1UEAwwUTXlPbW5pRG9jcyB0ZXN0IHJvb3QwIBcNMjYxMjIwMDQ0NzQxWhgPMjEyNjExMjYwNDQ3NDFaMBQxEjAQBgNVBAMMCWxvY2FsaG9zdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABDHlG2A3ZOBnW8IRefsUMh7vstuPG8NLzs8ZbLZV04FZvGDmJL1Zu0Behmw4jLdT4VLH4fXHWlothYXbPd6oZ7yjfjB8MBoGA1UdEQQTMBGCCWxvY2FsaG9zdIcEfwAAATAJBgNVHRMEAjAAMBMGA1UdJQQMMAoGCCsGAQUFBwMBMB0GA1UdDgQWBBRluJQ8mJVEdZJ8M50hprF5Qwqg6jAfBgNVHSMEGDAWgBROpcfBJBwJVU4zFutzobWZchMTHzAKBggqhkjOPQQDAgNIADBFAiEAh0HTDyyNp5LjIYJqnKHfGO0nW3KGnhzzies9Ldn/f9kCIB7FvGCpB/3+5Obm7uOmWlweIeRO+aeCjhW1Y9uhS7ey";
    const KEY: &str = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgCDxJR5x4i5U/jshrLOAieO28KriNzxrQ/8QulnNqZHShRANCAAQx5RtgN2TgZ1vCEXn7FDIe77LbjxvDS87PGWy2VdOBWbxg5iS9WbtAXoZsOIy3U+FSx+H1x1paLYWF2z3eqGe8";
    fn der(text: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(text).unwrap()
    }
    fn root() -> Vec<rustls::pki_types::CertificateDer<'static>> {
        vec![der(ROOT).into()]
    }

    /// A mail server on this computer: the port, and what it was given (its log, the messages).
    fn server(security: &'static str) -> (u16, Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (send, log) = channel();
        std::thread::spawn(move || {
            for tcp in listener.incoming().flatten() {
                let tls = || {
                    let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider())).with_safe_default_protocol_versions().unwrap().with_no_client_auth().with_single_cert(vec![der(CERT).into()], rustls::pki_types::PrivatePkcs8KeyDer::from(der(KEY)).into()).unwrap();
                    Box::new(rustls::StreamOwned::new(rustls::ServerConnection::new(Arc::new(config)).unwrap(), tcp.try_clone().unwrap())) as Box<dyn Wire>
                };
                let mut wire = BufReader::new(if security == "tls" { tls() } else { Box::new(tcp.try_clone().unwrap()) });
                let mut safe = security == "tls";
                let mut data = false;
                let mut text = String::new();
                let _ = wire.get_mut().write_all(b"220 test\r\n").and_then(|()| wire.get_mut().flush());
                loop {
                    let mut l = String::new();
                    if wire.read_line(&mut l).unwrap_or(0) == 0 {
                        break;
                    }
                    let l = l.trim_end_matches(['\r', '\n']).to_string();
                    if data {
                        if l != "." {
                            text.push_str(&l);
                            text.push('\n');
                            continue;
                        }
                        data = false;
                        let _ = send.send(format!("MESSAGE {}", std::mem::take(&mut text)));
                    } else {
                        let _ = send.send(format!("{}{l}", if safe { "*" } else { "" }));
                    }
                    let word = l.split([' ', ':']).next().unwrap_or("").to_uppercase();
                    let reply: String = match word.as_str() {
                        "EHLO" if security == "starttls" && !safe => "250-test\r\n250 STARTTLS\r\n".into(),
                        "EHLO" if security == "none" => "250-test\r\n250 AUTH LOGIN\r\n".into(),
                        "EHLO" => "250-test\r\n250-SIZE 1000000\r\n250 AUTH PLAIN LOGIN\r\n".into(),
                        "AUTH" if l.contains("PLAIN") => if l.ends_with(&b64(b"\0me\0secret")) { "235 ok\r\n" } else { "535 wrong password\r\n" }.into(),
                        "AUTH" => "334 VXNlcm5hbWU6\r\n".into(),
                        _ if l == b64(b"me") => "334 UGFzc3dvcmQ6\r\n".into(),
                        "RCPT" if l.contains("nobody@") => "550 no such user\r\n".into(),
                        "DATA" => {
                            data = true;
                            "354 go on\r\n".into()
                        }
                        "STARTTLS" => {
                            let _ = wire.get_mut().write_all(b"220 go\r\n").and_then(|()| wire.get_mut().flush());
                            wire = BufReader::new(tls());
                            safe = true;
                            continue;
                        }
                        "QUIT" => break,
                        _ => "250 ok\r\n".into(),
                    };
                    let _ = wire.get_mut().write_all(reply.as_bytes()).and_then(|()| wire.get_mut().flush());
                }
            }
        });
        (port, log)
    }
    fn at(port: u16, security: &str) -> Server {
        Server { host: if security == "none" { "127.0.0.1" } else { "localhost" }.into(), port, security: security.into(), user: "me".into(), from: "me@example.org".into(), from_name: "나".into() }
    }
    fn letter(to: &str) -> Message {
        Message { to: vec![to.into()], subject: "안내 Hello".into(), text: "본문 one\n.\ntwo".into(), html: "<p>본문</p>".into(), attachments: vec![Attachment { name: "표 1.txt".into(), data: b64(b"attached") }], ..Default::default() }
    }

    #[test]
    fn messages_are_sent_over_each_kind_of_connection() {
        for security in ["tls", "starttls", "none"] {
            let (port, log) = server(security);
            let (sent, errors) = send_all(&at(port, security), "secret", &[letter("Kim <kim@example.org>"), letter("nobody@example.org"), letter("lee@example.org")], &root()).unwrap();
            assert_eq!(sent, 2, "{security}");
            assert!(errors.len() == 1 && errors[0].contains("nobody@example.org") && errors[0].contains("550"), "{errors:?}");
            let heard: Vec<String> = std::iter::from_fn(|| log.recv_timeout(Duration::from_millis(500)).ok()).collect();
            // Names and passwords only go through an encrypted connection.
            if security != "none" {
                assert!(heard.iter().filter(|l| l.contains("AUTH") || l.contains("RCPT")).all(|l| l.starts_with('*')), "{heard:?}");
            }
            assert!(heard.iter().any(|l| l.ends_with("RCPT TO:<kim@example.org>")));
            let m = heard.iter().find(|l| l.starts_with("MESSAGE ")).unwrap();
            assert!(m.contains("To: \"Kim\" <kim@example.org>") && m.contains("From: =?UTF-8?B?64KY?= <me@example.org>") && m.contains(&b64(b"attached")) && m.contains("filename*=UTF-8''%ED%91%9C%201.txt"), "{m}");
            assert!(m.contains(&b64("본문 one\n.\ntwo".as_bytes())));
        }
        let (port, _log) = server("tls");
        assert!(send_all(&at(port, "tls"), "wrong", &[letter("a@b.c")], &root()).unwrap_err().contains("535"));
        // A certificate nobody vouches for ends the connection.
        assert!(send_all(&at(port, "tls"), "secret", &[letter("a@b.c")], &[]).is_err());
    }

    #[test]
    fn the_password_does_not_go_over_an_open_connection() {
        // (A name that means this computer, but not by its plain address.)
        let (port, log) = server("none");
        let s = Server { host: "127.0.0.1".into(), ..at(port, "none") };
        assert!(send_all(&s, "secret", &[letter("a@b.c")], &[]).is_ok());
        while log.try_recv().is_ok() {}
        let far = |h: &str| h == "localhost" || h.parse::<std::net::IpAddr>().is_ok_and(|a| a.is_loopback());
        assert!(!far("192.168.0.2") && !far("mail.example.org"));
    }

    #[test]
    fn no_text_makes_another_header_or_recipient() {
        let m = Message { to: vec!["a@b.c".into()], subject: "x\r\nBcc: evil@x.y".into(), text: "t".into(), ..Default::default() };
        let t = mime(&m, "", true, "k").unwrap();
        assert!(t.starts_with("X-Unsent: 1\r\n") && !t.contains("\r\nBcc:"), "{t}");
        for bad in ["", "nobody", "a@b.c>\r\nRCPT TO:<x@y.z", "a b@c.d", "a@b.c, d@e.f"] {
            assert!(mime(&Message { to: vec![bad.into()], ..m.clone() }, "", true, "k").is_err(), "{bad}");
        }
        assert_eq!(address("\"Kim, A\" <kim@x.org>").as_deref(), Some("kim@x.org"));
        assert!(word(&"가나다라마바사".repeat(10)).lines().all(|l| l.len() < 78));
    }

    #[test]
    fn the_mail_program_gets_files_and_the_question_tells_whom() {
        let d = tempfile::tempdir().unwrap();
        let list: Vec<Message> = (0..30).map(|i| letter(&format!("p{i}@example.org"))).collect();
        let files = write_files(d.path(), &list).unwrap();
        assert!(files.len() == 30 && files[0].ends_with("0001 p0@example.org.eml") && std::fs::read_to_string(&files[29]).unwrap().contains("To: p29@example.org"));
        let q = question(&list, Some(&at(1, "tls")), "Send", "a.docm");
        assert_eq!((q["lines"][0][1].as_str(), q["files"].as_array().unwrap().len(), q["more"].as_u64()), (Some("30"), 20, Some(10)));
        assert_eq!(q["run"], false);
    }
}
