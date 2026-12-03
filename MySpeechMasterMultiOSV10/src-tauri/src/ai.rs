// AI connections (Settings › AI): HTTP requests to a local AI server or an OpenAI-compatible
// server, made here so the page is not stopped by CORS. The response comes back line by line over a
// channel (the local AI server streams NDJSON, OpenAI-compatible servers stream SSE "data:" lines); a request can
// be cancelled by its id.

use std::collections::HashSet;
use std::io::{BufRead, BufReader};
use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;

static CANCELLED: Mutex<Option<HashSet<u64>>> = Mutex::new(None);

fn cancelled(id: u64) -> bool {
    CANCELLED.lock().map(|set| set.as_ref().is_some_and(|s| s.contains(&id))).unwrap_or(false)
}

fn forget(id: u64) {
    if let Ok(mut set) = CANCELLED.lock() {
        if let Some(s) = set.as_mut() {
            s.remove(&id);
        }
    }
}

/// Only plain http(s) URLs are allowed.
pub fn check_url(url: &str) -> Result<(), String> {
    let lower = url.trim().to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        Ok(())
    } else {
        Err(format!("not an http(s) address: {url}"))
    }
}

fn request(
    id: u64,
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: Option<&str>,
    on_line: &dyn Fn(String),
) -> Result<u16, String> {
    check_url(url)?;
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(600))
        .build();
    let mut req = agent.request(&method.to_ascii_uppercase(), url.trim());
    for (name, value) in headers {
        req = req.set(name, value);
    }
    let result = match body {
        Some(text) => req.send_string(text),
        None => req.call(),
    };
    let response = match result {
        Ok(response) => response,
        Err(ureq::Error::Status(code, response)) => {
            let text = response.into_string().unwrap_or_default();
            return Err(format!("HTTP {code}: {}", text.trim()));
        }
        Err(ureq::Error::Transport(error)) => return Err(error.to_string()),
    };
    let status = response.status();
    let reader = BufReader::new(response.into_reader());
    for line in reader.lines() {
        if cancelled(id) {
            return Err("aborted".into());
        }
        let line = line.map_err(|e| e.to_string())?;
        on_line(line);
    }
    Ok(status)
}

/// One request; every line of the response goes to `on_line`. Resolves to the HTTP status.
#[tauri::command]
pub async fn ai_http(
    id: u64,
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    on_line: Channel<String>,
) -> Result<u16, String> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let send = |line: String| {
            let _ = on_line.send(line);
        };
        request(id, &url, &method, &headers, body.as_deref(), &send)
    })
    .await
    .map_err(|e| e.to_string())?;
    forget(id);
    result
}

/// Stops a running request at its next line.
#[tauri::command]
pub fn ai_cancel(id: u64) {
    if let Ok(mut set) = CANCELLED.lock() {
        set.get_or_insert_with(HashSet::new).insert(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn only_http_urls() {
        assert!(check_url("http://localhost:11434").is_ok());
        assert!(check_url("https://api.example.com/v1").is_ok());
        assert!(check_url("file:///c:/x").is_err());
        assert!(check_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn streams_lines_and_reports_errors() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for (i, stream) in listener.incoming().take(2).enumerate() {
                let mut stream = stream.unwrap();
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                let reply = if i == 0 {
                    "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nContent-Length: 20\r\nConnection: close\r\n\r\n{\"a\":1}\n{\"b\":2}\nlast"
                } else {
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 15\r\nConnection: close\r\n\r\nmodel not found"
                };
                stream.write_all(reply.as_bytes()).unwrap();
                // Read what is left of the request before closing, or Windows resets the connection.
                let _ = stream.shutdown(std::net::Shutdown::Write);
                stream.set_read_timeout(Some(Duration::from_millis(300))).ok();
                let _ = stream.read(&mut buf);
            }
        });
        let url = format!("http://127.0.0.1:{port}/api/chat");
        let lines = Mutex::new(Vec::new());
        let push = |l: String| lines.lock().unwrap().push(l);
        let status = request(1, &url, "post", &[("Content-Type".into(), "application/json".into())], Some("{}"), &push).unwrap();
        assert_eq!(status, 200);
        assert_eq!(*lines.lock().unwrap(), vec!["{\"a\":1}", "{\"b\":2}", "last"]);
        let error = request(2, &url, "get", &[], None, &|_| {}).unwrap_err();
        assert!(error.contains("404") && error.contains("model not found"), "{error}");
    }
}
