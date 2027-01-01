//! Stand-ins the GUI and desktop checks talk to instead of real services (only on 127.0.0.1, only
//! while a test runs): an AI model server under /__fake/ai/ (the local model server's API and the
//! common chat-completions API, both streaming) and a WebDAV drive under /__fake/dav/ (user "u",
//! password "p", kept in memory). The answer of the AI server depends on the `[task:…]` marker the
//! app writes into its system message, so each action gets an answer it can insert. Under /__fake/keep/
//! a check puts bytes of its own (POST set/<name>) that any request to get/<name> is answered with:
//! a file to download, a certificate authority's answer.
use std::collections::BTreeMap;
use std::sync::Mutex;

/// One answer: status line, content type, extra headers, body.
pub struct Answer {
    pub status: &'static str,
    pub kind: &'static str,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

fn answer(status: &'static str, kind: &'static str, body: impl Into<Vec<u8>>) -> Answer {
    Answer { status, kind, headers: Vec::new(), body: body.into() }
}

/// The answer to a request under /__fake/, or None when the path is not a fake's.
pub fn handle(method: &str, path: &str, headers: &[(String, String)], body: &[u8]) -> Option<Answer> {
    if let Some(rest) = path.strip_prefix("__fake/ai/") {
        return Some(ai(method, rest, body));
    }
    if path == "__fake/dav" || path.starts_with("__fake/dav/") {
        let rest = path.strip_prefix("__fake/dav").unwrap_or("");
        return Some(dav(method, if rest.is_empty() { "/" } else { rest }, headers, body));
    }
    path.strip_prefix("__fake/keep/").map(|rest| keep(method, rest, body))
}

/// Bytes a check left (`set/<name>`) and takes again (`get/<name>`, by any method).
fn keep(method: &str, path: &str, body: &[u8]) -> Answer {
    static KEPT: Mutex<BTreeMap<String, Vec<u8>>> = Mutex::new(BTreeMap::new());
    let mut kept = KEPT.lock().unwrap_or_else(|p| p.into_inner());
    let Some((what, name)) = path.split_once('/') else { return answer("404 Not Found", "text/plain", "missing") };
    // A request that goes on after the name (an address with the question in it) gets the same answer.
    let name = name.split('/').next().unwrap_or(name);
    match what {
        "set" if method == "POST" => {
            kept.insert(name.into(), body.to_vec());
            answer("200 OK", "text/plain", "kept")
        }
        "get" => kept.get(name).map_or_else(|| answer("404 Not Found", "text/plain", "missing"), |b| answer("200 OK", "application/octet-stream", b.clone())),
        _ => answer("404 Not Found", "text/plain", "missing"),
    }
}

// ───────────────────────── the AI model server

fn reply_for(body: &[u8]) -> &'static str {
    let text = String::from_utf8_lossy(body);
    let task = text.split("[task:").nth(1).and_then(|r| r.split(']').next()).unwrap_or("");
    match task {
        "writeFormula" => "=SUM(A1:A3)",
        "explainFormula" => "The formula adds the three cells above.",
        "fillByExample" => "filled 1\nfilled 2\nfilled 3",
        "analyzeRange" => "The values rise steadily. Suggested chart: column.",
        "tableFromText" => "| Name | Value |\n|---|---|\n| alpha | 1 |\n| beta | 2 |",
        "slides" => "# Fake slide one\n- point a\n- point b\n# Fake slide two\n- point c",
        "diagram" => "kind: org\nFake CEO\n  Fake CTO\n  Fake CFO",
        "generateDoc" => "# Fake document\n\nA generated paragraph.\n\n- item one\n- item two",
        "pdfAsk" => "The answer is on the first page [p. 1].",
        "rewriteSlide" => "Rewritten slide text",
        "speakerNotes" => "Fake speaker notes.",
        "summarize" => "A fake summary.",
        "translate" => "Translated text.",
        "write" => " Fake continued text.",
        _ => "Fake rewritten text.",
    }
}

/// A document's numbered lines ("3| text") with "EN " in front of each text, the run marks kept.
fn translated(body: &[u8]) -> Option<String> {
    let asked: serde_json::Value = serde_json::from_slice(body).ok()?;
    let messages = asked["messages"].as_array()?;
    if !messages.iter().any(|m| m["content"].as_str().is_some_and(|c| c.contains("[task:translateDoc]"))) {
        return None;
    }
    let lines = messages.last()?["content"].as_str()?.lines().filter_map(|line| {
        let (number, text) = line.split_once("| ")?;
        Some(text.strip_prefix("<0>").map_or_else(|| format!("{number}| EN {text}"), |rest| format!("{number}| <0>EN {rest}")))
    });
    Some(lines.collect::<Vec<_>>().join("\n"))
}

fn answer_for(body: &[u8]) -> String {
    translated(body).unwrap_or_else(|| reply_for(body).to_string())
}

fn halves(text: &str) -> (String, String) {
    let mid = text.char_indices().nth(text.chars().count() / 2).map(|(i, _)| i).unwrap_or(0);
    (text[..mid].to_string(), text[mid..].to_string())
}

fn ai(method: &str, rest: &str, body: &[u8]) -> Answer {
    match (method, rest.trim_end_matches('/')) {
        ("GET", "api/tags") => answer("200 OK", "application/json", r#"{"models":[{"name":"fake-model"},{"name":"fake-model-2"}]}"#),
        ("GET", "v1/models") => answer("200 OK", "application/json", r#"{"object":"list","data":[{"id":"fake-compatible"}]}"#),
        ("POST", "api/chat") => {
            let (a, b) = halves(&answer_for(body));
            let line = |content: &str, done: bool| format!("{}\n", serde_json::json!({ "message": { "role": "assistant", "content": content }, "done": done }));
            answer("200 OK", "application/x-ndjson", format!("{}{}{}", line(&a, false), line(&b, false), line("", true)))
        }
        ("POST", "v1/chat/completions") => {
            let (a, b) = halves(&answer_for(body));
            let event = |content: &str| format!("data: {}\n\n", serde_json::json!({ "choices": [{ "index": 0, "delta": { "content": content } }] }));
            answer("200 OK", "text/event-stream", format!("{}{}data: [DONE]\n\n", event(&a), event(&b)))
        }
        _ => answer("404 Not Found", "application/json", r#"{"error":"not found"}"#),
    }
}

// ───────────────────────── the WebDAV drive

struct Item {
    data: Vec<u8>,
    etag: u64,
}

struct Drive {
    files: BTreeMap<String, Item>,
    dirs: Vec<String>,
    next: u64,
}

static DRIVE: Mutex<Option<Drive>> = Mutex::new(None);

fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

fn norm(path: &str) -> String {
    let p = format!("/{}", path.trim_matches('/'));
    if p == "/" { p } else { p.trim_end_matches('/').to_string() }
}

fn dav(method: &str, path: &str, headers: &[(String, String)], body: &[u8]) -> Answer {
    // "u:p" in base64.
    // POST is the checks' own "someone else changed the file" (no sign-in needed).
    if header(headers, "Authorization") != Some("Basic dTpw") && method != "OPTIONS" && method != "POST" {
        let mut a = answer("401 Unauthorized", "text/plain", "sign in");
        // Like many servers: a page's request (X-Requested-With) gets no challenge, so no sign-in window.
        if header(headers, "X-Requested-With").is_none() {
            a.headers.push(("WWW-Authenticate".into(), "Basic realm=\"fake\"".into()));
        }
        return a;
    }
    let mut guard = DRIVE.lock().unwrap_or_else(|p| p.into_inner());
    let drive = guard.get_or_insert_with(|| {
        let mut files = BTreeMap::new();
        files.insert("/Docs/hello.odocx".to_string(), Item { data: Vec::new(), etag: 1 });
        Drive { files, dirs: vec!["/".into(), "/Docs".into()], next: 2 }
    });
    let path = norm(path);
    let etag = |n: u64| format!("\"e{n}\"");
    match method {
        "OPTIONS" => {
            let mut a = answer("200 OK", "text/plain", "");
            a.headers.push(("DAV".into(), "1".into()));
            a
        }
        "PROPFIND" => {
            let depth = header(headers, "Depth").unwrap_or("1");
            let entry = |href: &str, dir: bool, size: usize, tag: &str| {
                let kind = if dir { "<D:resourcetype><D:collection/></D:resourcetype>".to_string() } else { format!("<D:resourcetype/><D:getcontentlength>{size}</D:getcontentlength><D:getetag>{tag}</D:getetag>") };
                format!("<D:response><D:href>/__fake/dav{href}</D:href><D:propstat><D:prop>{kind}<D:getlastmodified>Wed, 16 Dec 2026 10:00:00 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>")
            };
            let mut out = String::from("<?xml version=\"1.0\" encoding=\"utf-8\"?><D:multistatus xmlns:D=\"DAV:\">");
            if let Some(item) = drive.files.get(&path) {
                out.push_str(&entry(&path, false, item.data.len(), &etag(item.etag)));
            } else if drive.dirs.contains(&path) {
                let slash = if path == "/" { "/".to_string() } else { format!("{path}/") };
                out.push_str(&entry(&slash, true, 0, ""));
                if depth != "0" {
                    let child = |p: &str| p.starts_with(&slash) && p.len() > slash.len() && !p[slash.len()..].contains('/');
                    for d in drive.dirs.iter().filter(|d| child(d)) {
                        out.push_str(&entry(&format!("{d}/"), true, 0, ""));
                    }
                    for (p, item) in drive.files.iter().filter(|(p, _)| child(p)) {
                        out.push_str(&entry(p, false, item.data.len(), &etag(item.etag)));
                    }
                }
            } else {
                return answer("404 Not Found", "text/plain", "missing");
            }
            out.push_str("</D:multistatus>");
            answer("207 Multi-Status", "application/xml; charset=utf-8", out)
        }
        "GET" | "HEAD" => match drive.files.get(&path) {
            Some(item) => {
                let mut a = answer("200 OK", "application/octet-stream", item.data.clone());
                a.headers.push(("ETag".into(), etag(item.etag)));
                a
            }
            None => answer("404 Not Found", "text/plain", "missing"),
        },
        "PUT" => {
            let parent = norm(path.rsplit_once('/').map(|(p, _)| p).unwrap_or("/"));
            if !drive.dirs.contains(&parent) {
                return answer("409 Conflict", "text/plain", "no parent");
            }
            if let Some(want) = header(headers, "If-Match") {
                let now = drive.files.get(&path).map(|i| etag(i.etag));
                if now.as_deref() != Some(want) {
                    return answer("412 Precondition Failed", "text/plain", "changed");
                }
            }
            let n = drive.next;
            drive.next += 1;
            let created = !drive.files.contains_key(&path);
            drive.files.insert(path, Item { data: body.to_vec(), etag: n });
            let mut a = answer(if created { "201 Created" } else { "204 No Content" }, "text/plain", "");
            a.headers.push(("ETag".into(), etag(n)));
            a
        }
        "MKCOL" => {
            if drive.dirs.contains(&path) || drive.files.contains_key(&path) {
                return answer("405 Method Not Allowed", "text/plain", "exists");
            }
            drive.dirs.push(path);
            answer("201 Created", "text/plain", "")
        }
        // The checks change a file behind the app's back (a conflict): POST /__fake/dav/<path> bumps its ETag.
        "POST" => match drive.files.get_mut(&path) {
            Some(item) => {
                item.etag += 1000;
                answer("200 OK", "text/plain", "bumped")
            }
            None => answer("404 Not Found", "text/plain", "missing"),
        },
        _ => answer("405 Method Not Allowed", "text/plain", "method"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kept_bytes_come_back() {
        assert!(handle("GET", "__fake/keep/get/a", &[], b"").unwrap().status.starts_with("404"));
        assert!(handle("POST", "__fake/keep/set/a", &[], b"xyz").unwrap().status.starts_with("200"));
        assert_eq!(handle("POST", "__fake/keep/get/a/more", &[], b"").unwrap().body, b"xyz");
    }

    fn auth() -> Vec<(String, String)> {
        vec![("Authorization".into(), "Basic dTpw".into())]
    }

    #[test]
    fn the_fake_drive_keeps_files_and_detects_conflicts() {
        assert_eq!(handle("PROPFIND", "__fake/dav/", &[], b"").unwrap().status, "401 Unauthorized");
        let put = handle("PUT", "__fake/dav/Docs/t.txt", &auth(), b"one").unwrap();
        let tag = put.headers[0].1.clone();
        let mut h = auth();
        h.push(("If-Match".into(), "\"e0\"".into()));
        assert_eq!(handle("PUT", "__fake/dav/Docs/t.txt", &h, b"two").unwrap().status, "412 Precondition Failed");
        h[1].1 = tag;
        assert!(handle("PUT", "__fake/dav/Docs/t.txt", &h, b"two").unwrap().status.starts_with("204"));
        let list = String::from_utf8(handle("PROPFIND", "__fake/dav/Docs", &auth(), b"").unwrap().body).unwrap();
        assert!(list.contains("/__fake/dav/Docs/t.txt"));
        assert_eq!(handle("GET", "__fake/dav/Docs/t.txt", &auth(), b"").unwrap().body, b"two");
    }

    #[test]
    fn the_fake_model_server_answers_by_task() {
        let a = handle("POST", "__fake/ai/v1/chat/completions", &[], br#"{"messages":[{"content":"[task:writeFormula] x"}]}"#).unwrap();
        let text = String::from_utf8(a.body).unwrap();
        assert!(text.contains("=SUM(") && text.contains("A1:A3)") && text.ends_with("data: [DONE]\n\n"));
        assert!(handle("GET", "__fake/ai/api/tags", &[], b"").unwrap().body.starts_with(b"{\"models\""));
    }
}
