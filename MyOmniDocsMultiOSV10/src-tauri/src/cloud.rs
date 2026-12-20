//! Cloud drives: any WebDAV server (URL, user, password — the password is kept by `secrets`), services
//! one signs in to (drives.rs, oauth.rs), S3 storage (s3.rs), and local folders that a sync program
//! keeps in step with a server, shown as drives too.
//!
//! Saving sends the ETag the file had when it was opened (`If-Match`); if someone changed it on the
//! server since, the server answers 412 and the page asks whether to overwrite or save a copy.

use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Drive {
    /// The connection's id (the password is kept under `cloud/<id>`).
    pub id: String,
    /// webdav, graph, googleapis, dropboxapi or s3 ("" is webdav).
    pub kind: String,
    /// The server; for a service "" means its usual address.
    pub url: String,
    /// The user name, or the key of an S3 storage.
    pub user: String,
    /// Given when testing a connection before it is saved.
    pub password: Option<String>,
    /// The client id of the app the user registered with the service, and the port its answer comes to (0: the usual one).
    pub client: String,
    pub port: u16,
    /// Other sign-in and token addresses than the service's usual ones.
    pub auth: String,
    pub token: String,
    /// S3: the bucket, its region, and whether the bucket is in the server's name.
    pub bucket: String,
    pub region: String,
    pub in_host: bool,
}

pub const CONFLICT: &str = "conflict";

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .allow_non_standard_methods(true)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_global(Some(Duration::from_secs(300)))
        .build()
        .into()
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

/// Percent-encodes each segment of a path below the drive's URL.
fn url_of(drive: &Drive, path: &str) -> String {
    let base = drive.url.trim().trim_end_matches('/');
    let encoded: Vec<String> = path
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|segment| {
            segment
                .bytes()
                .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
                .collect()
        })
        .collect();
    let trailing = if path.ends_with('/') && !encoded.is_empty() { "/" } else { "" };
    if encoded.is_empty() { format!("{base}/") } else { format!("{base}/{}{trailing}", encoded.join("/")) }
}

pub(crate) fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Some(b) = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A request of any method (PROPFIND, MKCOL …) with the drive's sign-in; `send` gives it its body.
fn request(drive: &Drive, method: &str, path: &str) -> ureq::http::request::Builder {
    let url = url_of(drive, path);
    let method = ureq::http::Method::from_bytes(method.as_bytes()).unwrap_or(ureq::http::Method::GET);
    let mut builder = ureq::http::Request::builder().method(method).uri(url);
    let password = drive.password.clone().or_else(|| crate::secrets::get(&format!("cloud/{}", drive.id))).unwrap_or_default();
    if !drive.user.is_empty() || !password.is_empty() {
        builder = builder.header("Authorization", &format!("Basic {}", b64().encode(format!("{}:{}", drive.user, password))));
    }
    builder
}

/// What a server said.
pub(crate) struct Answer {
    pub status: u16,
    headers: ureq::http::HeaderMap,
    pub body: Vec<u8>,
}
impl Answer {
    pub fn header(&self, name: &str) -> Option<String> {
        self.headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string)
    }
}

pub(crate) fn send(builder: ureq::http::request::Builder, body: Vec<u8>) -> Result<Answer, String> {
    let request = builder.body(body).map_err(|e| e.to_string())?;
    let response = agent().run(request).map_err(|e| crate::tr!("서버에 연결하지 못했습니다: {e}", "Could not reach the server: {e}"))?;
    let (status, headers) = (response.status().as_u16(), response.headers().clone());
    let body = response.into_body().with_config().limit(2 * 1024 * 1024 * 1024).read_to_vec().map_err(|e| e.to_string())?;
    Ok(Answer { status, headers, body })
}

pub(crate) fn status_error(status: u16) -> String {
    match status {
        401 | 403 => crate::tr!("서버가 로그인을 거절했습니다 ({status}). 사용자 이름과 암호를 확인하세요.", "The server refused the sign-in ({status}). Check the user name and password."),
        404 => crate::tr!("서버에 그 파일이나 폴더가 없습니다 (404).", "The file or folder is not on the server (404)."),
        412 => CONFLICT.to_string(),
        _ => crate::tr!("서버 오류 {status}", "Server error {status}"),
    }
}

/// One entry of a folder listing.
#[derive(Debug, PartialEq)]
pub struct Entry {
    pub href: String,
    pub dir: bool,
    pub size: u64,
    pub modified: String,
    pub etag: String,
}

/// Reads a PROPFIND multistatus answer (any namespace prefix).
pub fn parse_multistatus(xml: &str) -> Vec<Entry> {
    let mut entries = Vec::new();
    let mut current: Option<Entry> = None;
    let mut text = String::new();
    let mut rest = xml;
    while let Some(open) = rest.find('<') {
        text.push_str(&rest[..open]);
        let Some(close) = rest[open..].find('>') else { break };
        let tag = &rest[open + 1..open + close];
        rest = &rest[open + close + 1..];
        if tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        let closing = tag.starts_with('/');
        let empty = tag.ends_with('/');
        let name = tag.trim_start_matches('/').trim_end_matches('/').split_whitespace().next().unwrap_or("");
        let local = name.rsplit(':').next().unwrap_or(name).to_ascii_lowercase();
        if !closing {
            if local == "response" {
                current = Some(Entry { href: String::new(), dir: false, size: 0, modified: String::new(), etag: String::new() });
            }
            if local == "collection" {
                if let Some(entry) = current.as_mut() {
                    entry.dir = true;
                }
            }
            if !empty {
                text.clear();
            }
            continue;
        }
        let value = unescape(text.trim());
        if let Some(entry) = current.as_mut() {
            match local.as_str() {
                "href" => entry.href = value,
                "getcontentlength" => entry.size = value.parse().unwrap_or(0),
                "getlastmodified" => entry.modified = value,
                "getetag" => entry.etag = value,
                "response" => entries.extend(current.take()),
                _ => {}
            }
        }
        text.clear();
    }
    entries
}

pub(crate) fn unescape(text: &str) -> String {
    text.replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

const PROPFIND: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>"#;

/// The folder's files and folders: [{ name, path, dir, size, modified, etag }].
pub fn list(drive: &Drive, path: &str) -> Result<Value, String> {
    let mut items = match drive.kind.as_str() {
        "s3" => crate::s3::list(drive, path)?,
        "graph" | "googleapis" | "dropboxapi" => crate::drives::list(drive, path)?,
        _ => dav_list(drive, path)?,
    };
    items.sort_by(|a, b| (!a["dir"].as_bool().unwrap_or(false), a["name"].as_str().unwrap_or("").to_lowercase()).cmp(&(!b["dir"].as_bool().unwrap_or(false), b["name"].as_str().unwrap_or("").to_lowercase())));
    Ok(Value::Array(items))
}

fn dav_list(drive: &Drive, path: &str) -> Result<Vec<Value>, String> {
    let folder = format!("{}/", path.trim_end_matches('/'));
    let builder = request(drive, "PROPFIND", &folder).header("Depth", "1").header("Content-Type", "application/xml; charset=utf-8");
    let Answer { status, body, .. } = send(builder, PROPFIND.as_bytes().to_vec())?;
    if status != 207 && status != 200 {
        return Err(status_error(status));
    }
    let base_path = url_path(&url_of(drive, &folder));
    let mut items = Vec::new();
    for entry in parse_multistatus(&String::from_utf8_lossy(&body)) {
        let href = decode(&url_path(&entry.href));
        let href_trimmed = href.trim_end_matches('/');
        if href_trimmed == decode(&base_path).trim_end_matches('/') {
            continue; // the folder itself
        }
        let name = href_trimmed.rsplit('/').next().unwrap_or("").to_string();
        if name.is_empty() {
            continue;
        }
        let child = format!("{}{}", folder.trim_start_matches('/'), name);
        items.push(json!({ "name": name, "path": format!("/{child}"), "dir": entry.dir, "size": entry.size, "modified": entry.modified, "etag": entry.etag }));
    }
    Ok(items)
}

/// The path part of a URL ("http://h:1/dav/a%20b" → "/dav/a%20b").
fn url_path(url: &str) -> String {
    match url.find("://") {
        Some(scheme) => url[scheme + 3..].find('/').map(|slash| url[scheme + 3 + slash..].to_string()).unwrap_or_else(|| "/".into()),
        None => url.to_string(),
    }
}

/// The file's bytes and ETag.
pub fn read(drive: &Drive, path: &str) -> Result<(Vec<u8>, String), String> {
    match drive.kind.as_str() {
        "s3" => return crate::s3::read(drive, path),
        "graph" | "googleapis" | "dropboxapi" => return crate::drives::read(drive, path),
        _ => {}
    }
    let r = send(request(drive, "GET", path), Vec::new())?;
    if r.status >= 300 {
        return Err(status_error(r.status));
    }
    let etag = r.header("etag").unwrap_or_default();
    Ok((r.body, etag))
}

/// Writes the file; with `etag`, only if the server still has that version. Returns the new ETag.
pub fn write(drive: &Drive, path: &str, data: Vec<u8>, etag: Option<&str>) -> Result<String, String> {
    match drive.kind.as_str() {
        "s3" => return crate::s3::write(drive, path, &data, etag.unwrap_or("")),
        "graph" | "googleapis" | "dropboxapi" => return crate::drives::write(drive, path, &data, etag.unwrap_or("")),
        _ => {}
    }
    let mut builder = request(drive, "PUT", path).header("Content-Type", "application/octet-stream");
    if let Some(etag) = etag.filter(|e| !e.is_empty()) {
        builder = builder.header("If-Match", etag);
    }
    let r = send(builder, data)?;
    if r.status >= 300 {
        return Err(status_error(r.status));
    }
    match r.header("etag") {
        Some(tag) => Ok(tag),
        None => Ok(head_etag(drive, path).unwrap_or_default()),
    }
}

fn head_etag(drive: &Drive, path: &str) -> Option<String> {
    let builder = request(drive, "PROPFIND", path).header("Depth", "0").header("Content-Type", "application/xml; charset=utf-8");
    let Answer { status, body, .. } = send(builder, PROPFIND.as_bytes().to_vec()).ok()?;
    (status == 207).then(|| parse_multistatus(&String::from_utf8_lossy(&body)).into_iter().next().map(|e| e.etag)).flatten()
}

pub fn mkdir(drive: &Drive, path: &str) -> Result<(), String> {
    match drive.kind.as_str() {
        "s3" => return crate::s3::mkdir(drive, path),
        "graph" | "googleapis" | "dropboxapi" => return crate::drives::mkdir(drive, path),
        _ => {}
    }
    let Answer { status, .. } = send(request(drive, "MKCOL", &format!("{}/", path.trim_end_matches('/'))), Vec::new())?;
    if status >= 300 && status != 405 {
        return Err(status_error(status));
    }
    Ok(())
}

// ───────────────────────── commands

#[tauri::command]
pub async fn cloud_list(drive: Drive, path: String) -> Result<Value, String> {
    crate::blocking(move || list(&drive, &path)).await
}

#[tauri::command]
pub async fn cloud_read(drive: Drive, path: String) -> Result<Value, String> {
    crate::blocking(move || read(&drive, &path).map(|(data, etag)| json!({ "data": b64().encode(data), "etag": etag }))).await
}

#[tauri::command]
pub async fn cloud_write(drive: Drive, path: String, data: String, etag: Option<String>) -> Result<String, String> {
    crate::blocking(move || {
        let bytes = b64().decode(data.as_bytes()).map_err(|e| e.to_string())?;
        write(&drive, &path, bytes, etag.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn cloud_mkdir(drive: Drive, path: String) -> Result<(), String> {
    crate::blocking(move || mkdir(&drive, &path)).await
}

/// Tries the connection (a listing of the top folder).
#[tauri::command]
pub async fn cloud_test(drive: Drive) -> Result<usize, String> {
    crate::blocking(move || list(&drive, "/").map(|items| items.as_array().map_or(0, Vec::len))).await
}

/// A local (synced) folder's files and folders, in the same shape as `cloud_list`.
#[tauri::command]
pub fn cloud_local_list(path: String) -> Result<Value, String> {
    let mut items = Vec::new();
    for entry in std::fs::read_dir(&path).map_err(|e| e.to_string())?.flatten() {
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        items.push(json!({ "name": name, "path": entry.path(), "dir": meta.is_dir(), "size": meta.len(), "modified": modified, "etag": "" }));
    }
    items.sort_by(|a, b| (!a["dir"].as_bool().unwrap_or(false), a["name"].as_str().unwrap_or("").to_lowercase()).cmp(&(!b["dir"].as_bool().unwrap_or(false), b["name"].as_str().unwrap_or("").to_lowercase())));
    Ok(Value::Array(items))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// A minimal WebDAV server on 127.0.0.1 (PROPFIND, GET, PUT with If-Match, MKCOL), user "u" / "p".
    pub fn fake_dav() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/dav", listener.local_addr().unwrap());
        let files: Arc<Mutex<HashMap<String, (Vec<u8>, u32)>>> = Arc::new(Mutex::new(HashMap::new()));
        files.lock().unwrap().insert("/dav/Docs/".into(), (Vec::new(), 0));
        files.lock().unwrap().insert("/dav/a b.txt".into(), (b"hello".to_vec(), 1));
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut head = Vec::new();
                let mut byte = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap_or(0) == 1 {
                    head.push(byte[0]);
                }
                let head = String::from_utf8_lossy(&head).to_string();
                let header = |name: &str| head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_string()));
                let length = header("content-length").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
                let mut body = vec![0u8; length];
                let _ = stream.read_exact(&mut body);
                let mut first = head.lines().next().unwrap_or("").split(' ');
                let (method, path) = (first.next().unwrap_or("").to_string(), decode(first.next().unwrap_or("")));
                let reply = |stream: &mut std::net::TcpStream, status: &str, extra: &str, body: &[u8]| {
                    let _ = write!(stream, "HTTP/1.1 {status}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    let _ = stream.write_all(body);
                };
                if header("authorization").as_deref() != Some(&format!("Basic {}", b64().encode("u:p"))) {
                    reply(&mut stream, "401 No", "", b"");
                    continue;
                }
                let mut files = files.lock().unwrap();
                match method.as_str() {
                    "PROPFIND" => {
                        let mut xml = String::from("<?xml version=\"1.0\"?><D:multistatus xmlns:D=\"DAV:\">");
                        let prefix = path.clone();
                        let mut names: Vec<_> = files.keys().cloned().collect();
                        names.sort();
                        let mut add = |name: &str, (data, version): &(Vec<u8>, u32)| {
                            let dir = name.ends_with('/');
                            let href = name.replace(' ', "%20");
                            xml.push_str(&format!("<D:response><D:href>{href}</D:href><D:propstat><D:prop><D:resourcetype>{}</D:resourcetype><D:getcontentlength>{}</D:getcontentlength><D:getetag>&quot;v{version}&quot;</D:getetag></D:prop></D:propstat></D:response>", if dir { "<D:collection/>" } else { "" }, data.len()));
                        };
                        if header("depth").as_deref() == Some("0") {
                            match files.get(&path) {
                                Some(entry) => add(&path, entry),
                                None => {
                                    reply(&mut stream, "404 No", "", b"");
                                    continue;
                                }
                            }
                        } else {
                            add(&prefix, &(Vec::new(), 0));
                            for name in names.iter().filter(|n| n.starts_with(&prefix) && **n != prefix && !n[prefix.len()..].trim_end_matches('/').contains('/')) {
                                add(name, &files[name]);
                            }
                        }
                        xml.push_str("</D:multistatus>");
                        reply(&mut stream, "207 Multi-Status", "Content-Type: application/xml\r\n", xml.as_bytes());
                    }
                    "GET" => match files.get(&path) {
                        Some((data, version)) => reply(&mut stream, "200 OK", &format!("ETag: \"v{version}\"\r\n"), data),
                        None => reply(&mut stream, "404 No", "", b""),
                    },
                    "PUT" => {
                        let current = files.get(&path).map(|(_, v)| *v);
                        if let Some(wanted) = header("if-match") {
                            if current.map(|v| format!("\"v{v}\"")) != Some(wanted) {
                                reply(&mut stream, "412 Precondition Failed", "", b"");
                                continue;
                            }
                        }
                        let version = current.unwrap_or(0) + 1;
                        files.insert(path.clone(), (body, version));
                        reply(&mut stream, "201 Created", &format!("ETag: \"v{version}\"\r\n"), b"");
                    }
                    "MKCOL" => {
                        files.insert(path.clone(), (Vec::new(), 0));
                        reply(&mut stream, "201 Created", "", b"");
                    }
                    _ => reply(&mut stream, "405 No", "", b""),
                }
            }
        });
        url
    }

    #[test]
    fn a_webdav_drive_lists_reads_writes_and_detects_conflicts() {
        let url = fake_dav();
        let drive = Drive { id: "t".into(), url, user: "u".into(), password: Some("p".into()), ..Default::default() };
        let items = list(&drive, "/").unwrap();
        let names: Vec<_> = items.as_array().unwrap().iter().map(|i| (i["name"].as_str().unwrap().to_string(), i["dir"].as_bool().unwrap())).collect();
        assert_eq!(names, vec![("Docs".to_string(), true), ("a b.txt".to_string(), false)]);
        let (data, etag) = read(&drive, "/a b.txt").unwrap();
        assert_eq!((data.as_slice(), etag.as_str()), (&b"hello"[..], "\"v1\""));
        let next = write(&drive, "/a b.txt", b"hello again".to_vec(), Some(&etag)).unwrap();
        assert_eq!(next, "\"v2\"");
        // Someone else saved in between: the old ETag no longer matches.
        assert_eq!(write(&drive, "/a b.txt", b"mine".to_vec(), Some(&etag)).unwrap_err(), CONFLICT);
        mkdir(&drive, "/New").unwrap();
        write(&drive, "/New/x.odocx", vec![1, 2, 3], None).unwrap();
        let inside = list(&drive, "/New").unwrap();
        assert_eq!(inside[0]["path"], "/New/x.odocx");
        let wrong = Drive { password: Some("bad".into()), ..drive };
        assert!(list(&wrong, "/").unwrap_err().contains("401"));
    }

    #[test]
    fn multistatus_with_other_prefixes() {
        let xml = r#"<a:multistatus xmlns:a="DAV:"><a:response><a:href>/x/</a:href><a:propstat><a:prop><a:resourcetype><a:collection/></a:resourcetype></a:prop></a:propstat></a:response><a:response><a:href>/x/f%C3%A4.docx</a:href><a:propstat><a:prop><a:resourcetype/><a:getcontentlength>12</a:getcontentlength><a:getetag>"e"</a:getetag></a:prop></a:propstat></a:response></a:multistatus>"#;
        let entries = parse_multistatus(xml);
        assert_eq!(entries.len(), 2);
        assert!(entries[0].dir && !entries[1].dir);
        assert_eq!((entries[1].size, entries[1].etag.as_str(), decode(&entries[1].href).as_str()), (12, "\"e\"", "/x/fä.docx"));
    }
}
