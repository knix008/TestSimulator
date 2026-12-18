//! The AI assistant's connection: requests go from here (not from the page), so a key never has to
//! live in the page and the server does not have to allow requests from other origins.
//!
//! Two kinds of server:
//!   * "local"      — a model server on this computer or the local network with its native chat API
//!                    (`GET /api/tags`, `POST /api/chat`, newline-delimited JSON stream).
//!   * "compatible" — any server with the common chat-completions HTTP API
//!                    (`GET /v1/models`, `POST /v1/chat/completions`, server-sent events stream).
//!
//! The answer streams to the page as `ai-chunk { id, text }` events; `ai_cancel` stops it.

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug, Deserialize)]
pub struct Provider {
    pub kind: String,
    pub url: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub model: String,
}

static CANCELLED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn cancelled(id: &str) -> bool {
    CANCELLED.lock().map(|set| set.as_ref().is_some_and(|s| s.contains(id))).unwrap_or(false)
}

fn agent(timeout: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_global(Some(Duration::from_secs(timeout)))
        .build()
        .into()
}

fn base(url: &str) -> String {
    let url = url.trim().trim_end_matches('/');
    // "…/v1" given for a compatible server: the paths below add it again.
    url.strip_suffix("/v1").unwrap_or(url).to_string()
}

fn failure(status: u16, body: &str) -> String {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.pointer("/error/message").or_else(|| v.get("error")).and_then(Value::as_str).map(str::to_string))
        .unwrap_or_else(|| body.chars().take(200).collect());
    crate::tr!("AI 서버 오류 {status}: {detail}", "AI server error {status}: {detail}")
}

fn unreachable(e: impl std::fmt::Display) -> String {
    crate::tr!("AI 서버에 연결하지 못했습니다: {e}", "Could not reach the AI server: {e}")
}

/// The models the server offers.
pub fn models(provider: &Provider) -> Result<Vec<String>, String> {
    let local = provider.kind == "local";
    let url = format!("{}{}", base(&provider.url), if local { "/api/tags" } else { "/v1/models" });
    let mut request = agent(15).get(&url);
    if !provider.key.is_empty() {
        request = request.header("Authorization", &format!("Bearer {}", provider.key));
    }
    let response = request.call().map_err(unreachable)?;
    let status = response.status().as_u16();
    let body = response.into_body().read_to_string().map_err(unreachable)?;
    if status >= 400 {
        return Err(failure(status, &body));
    }
    let value: Value = serde_json::from_str(&body).map_err(|e| unreachable(format!("{e}")))?;
    let list = if local { value.get("models") } else { value.get("data") };
    let mut names: Vec<String> = list
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| m.get("name").or_else(|| m.get("id")).or_else(|| m.get("model")).and_then(Value::as_str).map(str::to_string))
        .collect();
    names.sort();
    names.dedup();
    Ok(names)
}

/// Sends the conversation and streams the answer to `on_text`; returns the whole answer.
pub fn chat(provider: &Provider, messages: &Value, id: &str, mut on_text: impl FnMut(&str)) -> Result<String, String> {
    let local = provider.kind == "local";
    if provider.model.trim().is_empty() {
        return Err(crate::tr!("AI 모델을 고르지 않았습니다.", "No AI model is chosen."));
    }
    let url = format!("{}{}", base(&provider.url), if local { "/api/chat" } else { "/v1/chat/completions" });
    let body = json!({ "model": provider.model, "messages": messages, "stream": true });
    let mut request = agent(600).post(&url).header("Content-Type", "application/json");
    if !provider.key.is_empty() {
        request = request.header("Authorization", &format!("Bearer {}", provider.key));
    }
    let response = request.send(body.to_string()).map_err(unreachable)?;
    let status = response.status().as_u16();
    let mut reader = BufReader::new(response.into_body().into_reader());
    if status >= 400 {
        let mut text = String::new();
        let _ = reader.read_to_string(&mut text);
        return Err(failure(status, &text));
    }
    let mut answer = String::new();
    let mut line = String::new();
    loop {
        if cancelled(id) {
            break;
        }
        line.clear();
        if reader.read_line(&mut line).map_err(unreachable)? == 0 {
            break;
        }
        let text = line.trim();
        let data = if local { text } else { text.strip_prefix("data:").map(str::trim).unwrap_or("") };
        if data.is_empty() {
            continue;
        }
        if data == "[DONE]" {
            break;
        }
        let Ok(value) = serde_json::from_str::<Value>(data) else { continue };
        if let Some(error) = value.get("error") {
            let message = error.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| error.to_string());
            return Err(failure(status, &message));
        }
        let piece = if local { value.pointer("/message/content") } else { value.pointer("/choices/0/delta/content").or_else(|| value.pointer("/choices/0/message/content")) };
        if let Some(piece) = piece.and_then(Value::as_str).filter(|p| !p.is_empty()) {
            answer.push_str(piece);
            on_text(piece);
        }
        if local && value.get("done").and_then(Value::as_bool) == Some(true) {
            break;
        }
    }
    Ok(answer)
}

/// The page never holds the key: an empty one means the one kept by `secrets` (Settings → AI connection).
fn with_key(mut provider: Provider) -> Provider {
    if provider.key.is_empty() {
        provider.key = crate::secrets::get("ai/key").unwrap_or_default();
    }
    provider
}

#[tauri::command]
pub async fn ai_models(provider: Provider) -> Result<Vec<String>, String> {
    let provider = with_key(provider);
    crate::blocking(move || models(&provider)).await
}

#[tauri::command]
pub async fn ai_chat(app: AppHandle, id: String, provider: Provider, messages: Value) -> Result<String, String> {
    if let Ok(mut set) = CANCELLED.lock() {
        set.get_or_insert_with(HashSet::new).remove(&id);
    }
    let provider = with_key(provider);
    crate::blocking(move || {
        let events = app.clone();
        let result = chat(&provider, &messages, &id, |text| {
            let _ = events.emit("ai-chunk", json!({ "id": id, "text": text }));
        });
        if let Ok(mut set) = CANCELLED.lock() {
            set.get_or_insert_with(HashSet::new).remove(&id);
        }
        result
    })
    .await
}

#[tauri::command]
pub fn ai_cancel(id: String) {
    if let Ok(mut set) = CANCELLED.lock() {
        set.get_or_insert_with(HashSet::new).insert(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    /// A pretend AI server on 127.0.0.1 that answers one request per connection.
    fn fake_server(reply: impl Fn(&str) -> (u16, &'static str, String) + Send + 'static) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut stream = stream;
                let mut head = Vec::new();
                let mut byte = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap_or(0) == 1 {
                    head.push(byte[0]);
                }
                let head = String::from_utf8_lossy(&head).to_string();
                let length = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                let mut body = vec![0u8; length];
                let _ = stream.read_exact(&mut body);
                let first = head.lines().next().unwrap_or("").to_string();
                let (status, kind, text) = reply(&format!("{first}\n{}", String::from_utf8_lossy(&body)));
                let _ = write!(stream, "HTTP/1.1 {status} X\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
            }
        });
        url
    }

    #[test]
    fn a_local_model_server_lists_models_and_streams_an_answer() {
        let url = fake_server(|request| {
            if request.starts_with("GET /api/tags") {
                (200, "application/json", r#"{"models":[{"name":"small:1b"},{"name":"big:7b"}]}"#.into())
            } else {
                assert!(request.contains("\"stream\":true") && request.contains("small:1b"), "{request}");
                (200, "application/x-ndjson", "{\"message\":{\"content\":\"Hel\"}}\n{\"message\":{\"content\":\"lo\"}}\n{\"done\":true}\n".into())
            }
        });
        let provider = Provider { kind: "local".into(), url: url.clone(), key: String::new(), model: "small:1b".into() };
        assert_eq!(models(&provider).unwrap(), vec!["big:7b", "small:1b"]);
        let mut pieces = Vec::new();
        let answer = chat(&provider, &json!([{ "role": "user", "content": "hi" }]), "t1", |p| pieces.push(p.to_string())).unwrap();
        assert_eq!(answer, "Hello");
        assert_eq!(pieces, vec!["Hel", "lo"]);
    }

    #[test]
    fn a_compatible_server_streams_events_and_reports_errors() {
        let url = fake_server(|request| {
            if request.starts_with("GET /v1/models") {
                (200, "application/json", r#"{"data":[{"id":"model-a"}]}"#.into())
            } else if request.contains("bad-model") {
                (404, "application/json", r#"{"error":{"message":"no such model"}}"#.into())
            } else {
                (200, "text/event-stream", "data: {\"choices\":[{\"delta\":{\"content\":\"A\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"B\"}}]}\n\ndata: [DONE]\n\n".into())
            }
        });
        let mut provider = Provider { kind: "compatible".into(), url: format!("{url}/v1/"), key: "secret".into(), model: "model-a".into() };
        assert_eq!(models(&provider).unwrap(), vec!["model-a"]);
        assert_eq!(chat(&provider, &json!([]), "t2", |_| {}).unwrap(), "AB");
        provider.model = "bad-model".into();
        let error = chat(&provider, &json!([]), "t3", |_| {}).unwrap_err();
        assert!(error.contains("404") && error.contains("no such model"), "{error}");
    }

    #[test]
    fn nothing_listening_is_a_clear_error() {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let provider = Provider { kind: "local".into(), url: format!("http://127.0.0.1:{port}"), key: String::new(), model: "m".into() };
        assert!(models(&provider).is_err());
    }
}
