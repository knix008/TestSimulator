//! The little HTTP the server needs: one GET per connection, no keep-alive,
//! no bodies. Kept apart from the socket so it can be tested on bytes.

use std::collections::HashMap;

#[derive(Debug, PartialEq)]
pub struct Request {
  pub method: String,
  pub path: String,
  pub query: HashMap<String, String>,
  pub headers: HashMap<String, String>,
}

#[derive(Debug, PartialEq)]
pub struct Response {
  pub status: u16,
  pub content_type: &'static str,
  pub body: Vec<u8>,
  pub extra: Vec<(&'static str, String)>,
}

impl Response {
  pub fn new(status: u16, content_type: &'static str, body: impl Into<Vec<u8>>) -> Self {
    Self { status, content_type, body: body.into(), extra: Vec::new() }
  }

  pub fn json(value: &serde_json::Value) -> Self {
    Self::new(200, "application/json; charset=utf-8", value.to_string())
  }

  pub fn text(status: u16, text: &str) -> Self {
    Self::new(status, "text/plain; charset=utf-8", text.as_bytes().to_vec())
  }

  pub fn with(mut self, name: &'static str, value: impl Into<String>) -> Self {
    self.extra.push((name, value.into()));
    self
  }

  /// Status line, headers and body, ready for the socket. HEAD drops the body.
  pub fn to_bytes(&self, head_only: bool) -> Vec<u8> {
    let mut out = format!(
      "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n",
      self.status,
      reason(self.status),
      self.content_type,
      self.body.len()
    );
    for (name, value) in &self.extra {
      out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    let mut bytes = out.into_bytes();
    if !head_only {
      bytes.extend_from_slice(&self.body);
    }
    bytes
  }
}

pub fn reason(status: u16) -> &'static str {
  match status {
    200 => "OK",
    204 => "No Content",
    302 => "Found",
    400 => "Bad Request",
    401 => "Unauthorized",
    404 => "Not Found",
    405 => "Method Not Allowed",
    _ => "Error",
  }
}

/// `%41` and `+` as a browser sends them; a broken escape stays as it was.
pub fn decode(text: &str) -> String {
  let bytes = text.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut at = 0;
  while at < bytes.len() {
    match bytes[at] {
      b'+' => out.push(b' '),
      b'%' if at + 2 < bytes.len() => {
        let hex = std::str::from_utf8(&bytes[at + 1..at + 3]).ok().and_then(|pair| u8::from_str_radix(pair, 16).ok());
        if let Some(byte) = hex {
          out.push(byte);
          at += 3;
          continue;
        }
        out.push(b'%');
      }
      byte => out.push(byte),
    }
    at += 1;
  }
  String::from_utf8_lossy(&out).into_owned()
}

pub fn parse_query(text: &str) -> HashMap<String, String> {
  text
    .split('&')
    .filter(|pair| !pair.is_empty())
    .map(|pair| {
      let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
      (decode(key), decode(value))
    })
    .collect()
}

/// The request head: everything up to the blank line.
pub fn parse_request(head: &str) -> Option<Request> {
  let mut lines = head.split("\r\n");
  let first = lines.next()?;
  let mut parts = first.split_whitespace();
  let method = parts.next()?.to_string();
  let target = parts.next()?;
  if !parts.next()?.starts_with("HTTP/") {
    return None;
  }
  let (path, query) = target.split_once('?').unwrap_or((target, ""));
  let mut headers = HashMap::new();
  for line in lines {
    if line.is_empty() {
      break;
    }
    if let Some((name, value)) = line.split_once(':') {
      headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
    }
  }
  Some(Request { method, path: decode(path), query: parse_query(query), headers })
}

pub fn content_type(path: &str) -> &'static str {
  let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
  match ext.as_str() {
    "html" => "text/html; charset=utf-8",
    "js" | "mjs" => "text/javascript; charset=utf-8",
    "css" => "text/css; charset=utf-8",
    "json" => "application/json; charset=utf-8",
    "png" => "image/png",
    "ico" => "image/x-icon",
    "svg" => "image/svg+xml",
    "woff2" => "font/woff2",
    _ => "application/octet-stream",
  }
}

/// A path that stays inside the served folder.
pub fn is_safe_path(path: &str) -> bool {
  path.starts_with('/') && !path.split('/').any(|part| part == ".." || part.contains('\\') || part.contains(':'))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn parses_a_get() {
    let request = parse_request("GET /api/snapshot?since=12&x=a%20b HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer t\r\n\r\n").unwrap();
    assert_eq!(request.method, "GET");
    assert_eq!(request.path, "/api/snapshot");
    assert_eq!(request.query.get("since").unwrap(), "12");
    assert_eq!(request.query.get("x").unwrap(), "a b");
    assert_eq!(request.headers.get("authorization").unwrap(), "Bearer t");
  }

  #[test]
  fn rejects_garbage() {
    assert_eq!(parse_request(""), None);
    assert_eq!(parse_request("GET /"), None);
    assert_eq!(parse_request("GET / FTP/1\r\n\r\n"), None);
  }

  #[test]
  fn decodes_escapes() {
    assert_eq!(decode("a+b%2Fc"), "a b/c");
    assert_eq!(decode("%zz"), "%zz");
    assert_eq!(decode("100%"), "100%");
    assert_eq!(decode("%ED%95%9C"), "한");
  }

  #[test]
  fn paths_stay_inside() {
    assert!(is_safe_path("/src/index.html"));
    assert!(!is_safe_path("/../secret"));
    assert!(!is_safe_path("/src/..\\x"));
    assert!(!is_safe_path("/C:/x"));
    assert!(!is_safe_path("relative"));
  }

  #[test]
  fn response_bytes() {
    let response = Response::text(404, "no").with("Access-Control-Allow-Origin", "*");
    let text = String::from_utf8(response.to_bytes(false)).unwrap();
    assert!(text.starts_with("HTTP/1.1 404 Not Found\r\n"));
    assert!(text.contains("Content-Length: 2\r\n"));
    assert!(text.contains("Access-Control-Allow-Origin: *\r\n"));
    assert!(text.ends_with("\r\n\r\nno"));
    assert!(String::from_utf8(response.to_bytes(true)).unwrap().ends_with("\r\n\r\n"));
  }

  #[test]
  fn types_by_extension() {
    assert_eq!(content_type("/a/b.JS"), "text/javascript; charset=utf-8");
    assert_eq!(content_type("/x.png"), "image/png");
    assert_eq!(content_type("/x"), "application/octet-stream");
  }
}
