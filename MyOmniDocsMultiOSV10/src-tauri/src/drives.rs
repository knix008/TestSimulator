//! Drive services one signs in to (oauth.rs), each through its own interface: files by their paths, with
//! the same four calls as a WebDAV drive (cloud.rs). `etag` is what each service has for a file's version.
use crate::cloud::{self, status_error, Answer, Drive, CONFLICT};
use crate::oauth::{self, encode};
use crate::tr;
use serde_json::{json, Value};
use std::time::Duration;

type Done<T> = Result<T, String>;
/// Bytes in one request of a large upload (a multiple of 320 KiB, as one service wants it).
const PIECE: usize = 32 * 320 * 1024;
/// Files up to this go in one request.
const SMALL: usize = 100 * 1024 * 1024;

/// A request with the drive's token; a token the service no longer takes is renewed once.
fn call(drive: &Drive, method: &str, url: &str, headers: &[(&str, &str)], body: &[u8]) -> Done<Answer> {
    let mut renewed = false;
    let mut waited = false;
    loop {
        let token = oauth::access(drive)?;
        let mut request = ureq::http::Request::builder().method(method).uri(url).header("Authorization", format!("Bearer {token}"));
        for (k, v) in headers {
            request = request.header(*k, *v);
        }
        let r = cloud::send(request, body.to_vec())?;
        if r.status == 401 && !renewed {
            renewed = true;
            oauth::forget(&drive.id);
            continue;
        }
        // Too many requests: the service says how long to wait.
        let wait = r.header("retry-after").and_then(|v| v.parse::<u64>().ok()).unwrap_or(1);
        if matches!(r.status, 429 | 503) && !waited && wait <= 20 {
            waited = true;
            std::thread::sleep(Duration::from_secs(wait));
            continue;
        }
        return Ok(r);
    }
}

fn good(r: Answer) -> Done<Answer> {
    if r.status < 300 {
        return Ok(r);
    }
    if matches!(r.status, 404 | 412) {
        return Err(status_error(r.status));
    }
    let v: Value = serde_json::from_slice(&r.body).unwrap_or(Value::Null);
    let why = v["error"]["message"].as_str().or(v["error_summary"].as_str()).or(v["error_description"].as_str()).unwrap_or("");
    Err(if why.is_empty() { status_error(r.status) } else { format!("{}: {why}", tr!("서버 오류 {}", "Server error {}", r.status)) })
}
fn json_of(r: Answer) -> Done<Value> {
    serde_json::from_slice(&good(r)?.body).map_err(|e| e.to_string())
}

const JSON: (&str, &str) = ("Content-Type", "application/json");
const BYTES: (&str, &str) = ("Content-Type", "application/octet-stream");

fn parts(path: &str) -> Vec<&str> {
    path.split('/').filter(|p| !p.is_empty()).collect()
}
/// "/a/b" → ("/a", "b").
fn split(path: &str) -> (String, String) {
    let mut p = parts(path);
    let name = p.pop().unwrap_or("").to_string();
    (format!("/{}", p.join("/")), name)
}
fn entry(folder: &str, name: &str, dir: bool, size: u64, modified: &str, etag: &str) -> Value {
    let path: String = parts(folder).into_iter().chain([name]).flat_map(|p| ["/", p]).collect();
    json!({ "name": name, "path": path, "dir": dir, "size": size, "modified": modified, "etag": etag })
}

/// The address of the service's interface.
fn base(drive: &Drive) -> String {
    let own = drive.url.trim().trim_end_matches('/');
    if !own.is_empty() {
        return own.to_string();
    }
    match drive.kind.as_str() {
        "graph" => "https://graph.microsoft.com/v1.0",
        "googleapis" => "https://www.googleapis.com",
        _ => "https://api.dropboxapi.com",
    }
    .into()
}

pub fn list(drive: &Drive, path: &str) -> Done<Vec<Value>> {
    match drive.kind.as_str() {
        "graph" => graph::list(drive, path),
        "googleapis" => google::list(drive, path),
        _ => dropbox::list(drive, path),
    }
}
pub fn read(drive: &Drive, path: &str) -> Done<(Vec<u8>, String)> {
    match drive.kind.as_str() {
        "graph" => graph::read(drive, path),
        "googleapis" => google::read(drive, path),
        _ => dropbox::read(drive, path),
    }
}
pub fn write(drive: &Drive, path: &str, data: &[u8], etag: &str) -> Done<String> {
    write_in(drive, path, data, etag, SMALL)
}
pub(crate) fn write_in(drive: &Drive, path: &str, data: &[u8], etag: &str, small: usize) -> Done<String> {
    match drive.kind.as_str() {
        "graph" => graph::write(drive, path, data, etag, small),
        "googleapis" => google::write(drive, path, data, etag),
        _ => dropbox::write(drive, path, data, etag, small),
    }
}
pub fn mkdir(drive: &Drive, path: &str) -> Done<()> {
    match drive.kind.as_str() {
        "graph" => graph::mkdir(drive, path),
        "googleapis" => google::mkdir(drive, path),
        _ => dropbox::mkdir(drive, path),
    }
}

/// graph.microsoft.com: items by their paths, versions as eTags the server compares.
mod graph {
    use super::*;

    /// The address of an item, with what follows ("children", "content").
    fn item(drive: &Drive, path: &str, what: &str) -> String {
        let p: Vec<String> = parts(path).into_iter().map(encode).collect();
        let what = if what.is_empty() { String::new() } else { format!("/{what}") };
        if p.is_empty() { format!("{}/me/drive/root{what}", base(drive)) } else { format!("{}/me/drive/root:/{}:{what}", base(drive), p.join("/")) }
    }
    fn tag(v: &Value) -> String {
        v["eTag"].as_str().unwrap_or("").to_string()
    }

    pub fn list(drive: &Drive, path: &str) -> Done<Vec<Value>> {
        let mut url = format!("{}?$top=200&$select=name,size,folder,eTag,lastModifiedDateTime", item(drive, path, "children"));
        let mut out = Vec::new();
        for _ in 0..500 {
            let v = json_of(call(drive, "GET", &url, &[], &[])?)?;
            for i in v["value"].as_array().into_iter().flatten() {
                out.push(entry(path, i["name"].as_str().unwrap_or(""), i["folder"].is_object(), i["size"].as_u64().unwrap_or(0), i["lastModifiedDateTime"].as_str().unwrap_or(""), &tag(i)));
            }
            match v["@odata.nextLink"].as_str() {
                // (The token goes to the service alone.)
                Some(next) if next.starts_with(&base(drive)) => url = next.to_string(),
                _ => break,
            }
        }
        Ok(out)
    }

    pub fn read(drive: &Drive, path: &str) -> Done<(Vec<u8>, String)> {
        let before = tag(&json_of(call(drive, "GET", &item(drive, path, ""), &[], &[])?)?);
        // The answer sends on to another address, which needs no token.
        let r = good(call(drive, "GET", &item(drive, path, "content"), &[], &[])?)?;
        Ok((r.body, before))
    }

    pub fn write(drive: &Drive, path: &str, data: &[u8], etag: &str, small: usize) -> Done<String> {
        let mut headers = Vec::new();
        if !etag.is_empty() {
            headers.push(("If-Match", etag));
        }
        if data.len() <= small {
            headers.push(BYTES);
            return Ok(tag(&json_of(call(drive, "PUT", &item(drive, path, "content"), &headers, data)?)?));
        }
        headers.push(JSON);
        let start = json_of(call(drive, "POST", &item(drive, path, "createUploadSession"), &headers, json!({ "item": { "@microsoft.graph.conflictBehavior": "replace" } }).to_string().as_bytes())?)?;
        let url = start["uploadUrl"].as_str().ok_or("no uploadUrl")?;
        let mut last = Value::Null;
        for (i, piece) in data.chunks(PIECE).enumerate() {
            let from = i * PIECE;
            let range = format!("bytes {from}-{}/{}", from + piece.len() - 1, data.len());
            // (This address is its own key: no token.)
            let request = ureq::http::Request::builder().method("PUT").uri(url).header("Content-Range", range);
            let r = good(cloud::send(request, piece.to_vec())?)?;
            last = serde_json::from_slice(&r.body).unwrap_or(Value::Null);
        }
        Ok(tag(&last))
    }

    pub fn mkdir(drive: &Drive, path: &str) -> Done<()> {
        let (folder, name) = split(path);
        let r = call(drive, "POST", &item(drive, &folder, "children"), &[JSON], json!({ "name": name, "folder": {}, "@microsoft.graph.conflictBehavior": "fail" }).to_string().as_bytes())?;
        // 409: it is there already.
        if r.status == 409 { Ok(()) } else { good(r).map(|_| ()) }
    }
}

/// googleapis.com: files have ids and folders as parents; a path is followed name by name. Documents of the
/// service's own editors are given as files of the open formats.
mod google {
    use super::*;

    const FOLDER: &str = "application/vnd.google-apps.folder";
    /// The service's own kinds: what they are exported as, and that format's extension.
    const OWN: [(&str, &str, &str); 3] = [
        ("application/vnd.google-apps.document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
        ("application/vnd.google-apps.spreadsheet", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
        ("application/vnd.google-apps.presentation", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"),
    ];
    const FIELDS: &str = "id,name,mimeType,size,modifiedTime,headRevisionId";

    fn quoted(name: &str) -> String {
        name.replace('\\', "\\\\").replace('\'', "\\'")
    }
    fn query(drive: &Drive, q: &str) -> Done<Vec<Value>> {
        let mut out = Vec::new();
        let mut page = String::new();
        for _ in 0..500 {
            let more = if page.is_empty() { String::new() } else { format!("&pageToken={}", encode(&page)) };
            let url = format!("{}/drive/v3/files?pageSize=1000&orderBy=name&fields={}&q={}{more}", base(drive), encode(&format!("nextPageToken,files({FIELDS})")), encode(q));
            let v = json_of(call(drive, "GET", &url, &[], &[])?)?;
            out.extend(v["files"].as_array().into_iter().flatten().cloned());
            page = v["nextPageToken"].as_str().unwrap_or("").to_string();
            if page.is_empty() {
                break;
            }
        }
        Ok(out)
    }
    fn own(f: &Value) -> Option<&'static (&'static str, &'static str, &'static str)> {
        OWN.iter().find(|o| f["mimeType"] == o.0)
    }
    fn id(f: &Value) -> String {
        f["id"].as_str().unwrap_or("").to_string()
    }
    fn child(drive: &Drive, parent: &str, name: &str, folder: bool) -> Done<Vec<Value>> {
        let kind = if folder { "=" } else { "!=" };
        query(drive, &format!("'{}' in parents and name='{}' and mimeType{kind}'{FOLDER}' and trashed=false", quoted(parent), quoted(name)))
    }
    fn folder(drive: &Drive, path: &str) -> Done<String> {
        let mut at = "root".to_string();
        for name in parts(path) {
            at = id(child(drive, &at, name, true)?.first().ok_or_else(|| status_error(404))?);
        }
        Ok(at)
    }
    /// The folder of a path and its file, also one of the service's own under the name it is shown with.
    fn file(drive: &Drive, path: &str) -> Done<(String, Option<Value>)> {
        let (dir, name) = split(path);
        let parent = folder(drive, &dir)?;
        if let Some(f) = child(drive, &parent, &name, false)?.into_iter().find(|f| own(f).is_none()) {
            return Ok((parent, Some(f)));
        }
        for o in &OWN {
            if let Some(stem) = name.strip_suffix(&format!(".{}", o.2)) {
                let there = child(drive, &parent, stem, false)?.into_iter().find(|f| f["mimeType"] == o.0);
                return Ok((parent, there));
            }
        }
        Ok((parent, None))
    }

    pub fn list(drive: &Drive, path: &str) -> Done<Vec<Value>> {
        let at = folder(drive, path)?;
        let all = query(drive, &format!("'{}' in parents and trashed=false", quoted(&at)))?;
        // (Names with a slash cannot be a step of a path.)
        let named = all.iter().filter(|f| !f["name"].as_str().unwrap_or("/").contains('/'));
        Ok(named
            .map(|f| {
                let name = f["name"].as_str().unwrap_or("");
                let name = own(f).map_or(name.to_string(), |o| format!("{name}.{}", o.2));
                let size = f["size"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0);
                entry(path, &name, f["mimeType"] == FOLDER, size, f["modifiedTime"].as_str().unwrap_or(""), f["headRevisionId"].as_str().unwrap_or(""))
            })
            .collect())
    }

    pub fn read(drive: &Drive, path: &str) -> Done<(Vec<u8>, String)> {
        let f = file(drive, path)?.1.ok_or_else(|| status_error(404))?;
        let at = format!("{}/drive/v3/files/{}", base(drive), encode(&id(&f)));
        if let Some(o) = own(&f) {
            let r = good(call(drive, "GET", &format!("{at}/export?mimeType={}", encode(o.1)), &[], &[])?)?;
            return Ok((r.body, String::new()));
        }
        let r = good(call(drive, "GET", &format!("{at}?alt=media"), &[], &[])?)?;
        Ok((r.body, f["headRevisionId"].as_str().unwrap_or("").to_string()))
    }

    /// The service compares no versions itself: the file's version is looked at right before it is replaced.
    pub fn write(drive: &Drive, path: &str, data: &[u8], etag: &str) -> Done<String> {
        let (parent, there) = file(drive, path)?;
        // A document of the service's own stays; the file goes beside it.
        let there = there.filter(|f| own(f).is_none());
        if !etag.is_empty() && there.as_ref().and_then(|f| f["headRevisionId"].as_str()) != Some(etag) {
            return Err(CONFLICT.into());
        }
        let (method, at, about) = match &there {
            Some(f) => ("PATCH", format!("/{}", encode(&id(f))), json!({})),
            None => ("POST", String::new(), json!({ "name": split(path).1, "parents": [parent] })),
        };
        let url = format!("{}/upload/drive/v3/files{at}?uploadType=resumable&fields={}", base(drive), encode(FIELDS));
        let start = good(call(drive, method, &url, &[JSON], about.to_string().as_bytes())?)?;
        let to = start.header("location").ok_or("no upload address")?;
        let v = json_of(call(drive, "PUT", &to, &[BYTES], data)?)?;
        Ok(v["headRevisionId"].as_str().unwrap_or("").to_string())
    }

    pub fn mkdir(drive: &Drive, path: &str) -> Done<()> {
        let (dir, name) = split(path);
        let parent = folder(drive, &dir)?;
        if !child(drive, &parent, &name, true)?.is_empty() {
            return Ok(());
        }
        let about = json!({ "name": name, "mimeType": FOLDER, "parents": [parent] });
        good(call(drive, "POST", &format!("{}/drive/v3/files", base(drive)), &[JSON], about.to_string().as_bytes())?).map(|_| ())
    }
}

/// dropboxapi.com: calls with JSON, the bytes at an address of their own; versions are `rev`s the server compares.
mod dropbox {
    use super::*;

    /// Files come and go at the "content" address.
    fn content(drive: &Drive) -> String {
        base(drive).replace("//api.", "//content.")
    }
    fn at(path: &str) -> String {
        parts(path).into_iter().flat_map(|p| ["/", p]).collect()
    }
    /// JSON for a header: ASCII only.
    fn header(v: &Value) -> String {
        v.to_string().encode_utf16().map(|u| if (0x20..0x7f).contains(&u) { char::from(u as u8).to_string() } else { format!("\\u{u:04x}") }).collect()
    }
    fn api(drive: &Drive, what: &str, body: &Value) -> Done<Answer> {
        call(drive, "POST", &format!("{}/2/files/{what}", base(drive)), &[JSON], body.to_string().as_bytes())
    }
    /// 409 says what is the matter.
    fn checked(r: Answer) -> Done<Answer> {
        if r.status != 409 {
            return good(r);
        }
        let v: Value = serde_json::from_slice(&r.body).unwrap_or(Value::Null);
        let why = v["error_summary"].as_str().unwrap_or("").to_string();
        Err(if why.contains("conflict") { CONFLICT.into() } else if why.contains("not_found") { status_error(404) } else { why })
    }

    pub fn list(drive: &Drive, path: &str) -> Done<Vec<Value>> {
        let mut v = json_of(checked(api(drive, "list_folder", &json!({ "path": at(path), "limit": 2000 }))?)?)?;
        let mut out = Vec::new();
        for _ in 0..500 {
            for i in v["entries"].as_array().into_iter().flatten() {
                out.push(entry(path, i["name"].as_str().unwrap_or(""), i[".tag"] == "folder", i["size"].as_u64().unwrap_or(0), i["server_modified"].as_str().unwrap_or(""), i["rev"].as_str().unwrap_or("")));
            }
            if v["has_more"] != true {
                break;
            }
            v = json_of(checked(api(drive, "list_folder/continue", &json!({ "cursor": v["cursor"] }))?)?)?;
        }
        Ok(out)
    }

    pub fn read(drive: &Drive, path: &str) -> Done<(Vec<u8>, String)> {
        let r = checked(call(drive, "POST", &format!("{}/2/files/download", content(drive)), &[("Dropbox-API-Arg", &header(&json!({ "path": at(path) })))], &[])?)?;
        let about: Value = r.header("dropbox-api-result").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
        Ok((r.body, about["rev"].as_str().unwrap_or("").to_string()))
    }

    pub fn write(drive: &Drive, path: &str, data: &[u8], etag: &str, small: usize) -> Done<String> {
        let mode = if etag.is_empty() { json!("overwrite") } else { json!({ ".tag": "update", "update": etag }) };
        let commit = json!({ "path": at(path), "mode": mode, "autorename": false, "mute": true });
        let send = |what: &str, arg: &Value, body: &[u8]| checked(call(drive, "POST", &format!("{}/2/files/{what}", content(drive)), &[BYTES, ("Dropbox-API-Arg", &header(arg))], body)?);
        let r = if data.len() <= small {
            send("upload", &commit, data)?
        } else {
            let start = json_of(send("upload_session/start", &json!({ "close": false }), &[])?)?;
            for (i, piece) in data.chunks(PIECE).enumerate() {
                send("upload_session/append_v2", &json!({ "cursor": { "session_id": start["session_id"], "offset": i * PIECE }, "close": false }), piece)?;
            }
            send("upload_session/finish", &json!({ "cursor": { "session_id": start["session_id"], "offset": data.len() }, "commit": commit }), &[])?
        };
        Ok(json_of(r)?["rev"].as_str().unwrap_or("").to_string())
    }

    pub fn mkdir(drive: &Drive, path: &str) -> Done<()> {
        match checked(api(drive, "create_folder_v2", &json!({ "path": at(path), "autorename": false }))?) {
            Err(e) if e == CONFLICT => Ok(()), // it is there already
            r => r.map(|_| ()),
        }
    }
}
