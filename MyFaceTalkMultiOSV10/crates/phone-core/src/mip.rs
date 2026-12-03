//! MIP/1.0 — the call-control protocol two MyFaceTalk apps speak to each other over TCP.
//!
//! It is shaped like RTSP (RFC 2326): a text start line, `Name: value` headers, a blank line and an
//! optional body sized by `Content-Length`. Every request carries a `CSeq` and its response echoes it;
//! a call's messages share a `Session` id. Unlike RTSP, either side of a call connection may send
//! requests (RTSP 2.0 allows this too), because the callee answers or hangs up on its own.
//!
//! ```text
//! RING mip://192.168.0.20:47554/call MIP/1.0      caller → callee: "may I call you?" (profile in body)
//! ACCEPT / REJECT                                  callee → caller: the user picked up or declined
//! SETUP  (application/sdp offer → sdp answer)      caller → callee: media description, like RTSP SETUP
//! SET_PARAMETER (application/json)                 either way: mic/camera state during the call
//! TEARDOWN                                         either way: hang up / cancel
//! OPTIONS, DESCRIBE, MESSAGE                       one-off requests: presence, profile card, chat text
//! ```
//!
//! The media itself never passes through here: it is RTP (SRTP) sent straight between the two devices.

use std::io;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt};

pub const VERSION: &str = "MIP/1.0";
/// Longest accepted start line or header line, and the most headers per message.
const MAX_LINE: usize = 8 * 1024;
const MAX_HEADERS: usize = 64;
/// Largest body: a profile with a photo (data URL, resized to 256 px by the UI) fits easily.
pub const MAX_BODY: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Start {
    Request { method: String, uri: String },
    Response { code: u16, reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub start: Start,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Message {
    pub fn request(method: &str, uri: &str) -> Self {
        Message { start: Start::Request { method: method.to_string(), uri: uri.to_string() }, headers: Vec::new(), body: Vec::new() }
    }

    pub fn response(code: u16) -> Self {
        Message { start: Start::Response { code, reason: reason(code).to_string() }, headers: Vec::new(), body: Vec::new() }
    }

    pub fn header(mut self, name: &str, value: impl ToString) -> Self {
        self.set(name, value);
        self
    }

    pub fn set(&mut self, name: &str, value: impl ToString) {
        let value = value.to_string().replace(['\r', '\n'], " ");
        if let Some(slot) = self.headers.iter_mut().find(|(n, _)| n.eq_ignore_ascii_case(name)) {
            slot.1 = value;
        } else {
            self.headers.push((name.to_string(), value));
        }
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    pub fn body(mut self, content_type: &str, body: impl Into<Vec<u8>>) -> Self {
        self.body = body.into();
        self.set("Content-Type", content_type);
        self
    }

    pub fn json(self, value: &serde_json::Value) -> Self {
        self.body("application/json", serde_json::to_vec(value).unwrap_or_default())
    }

    pub fn body_json(&self) -> Option<serde_json::Value> {
        if self.body.is_empty() {
            return None;
        }
        serde_json::from_slice(&self.body).ok()
    }

    pub fn body_text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    pub fn cseq(&self) -> Option<u32> {
        self.get("CSeq").and_then(|v| v.trim().parse().ok())
    }

    pub fn method(&self) -> Option<&str> {
        match &self.start {
            Start::Request { method, .. } => Some(method),
            Start::Response { .. } => None,
        }
    }

    pub fn code(&self) -> Option<u16> {
        match &self.start {
            Start::Response { code, .. } => Some(*code),
            Start::Request { .. } => None,
        }
    }

    /// The bytes on the wire. `Content-Length` is always written from the body itself.
    pub fn encode(&self) -> Vec<u8> {
        let mut out = String::new();
        match &self.start {
            Start::Request { method, uri } => out.push_str(&format!("{method} {uri} {VERSION}\r\n")),
            Start::Response { code, reason } => out.push_str(&format!("{VERSION} {code} {reason}\r\n")),
        }
        for (name, value) in &self.headers {
            if name.eq_ignore_ascii_case("Content-Length") {
                continue;
            }
            out.push_str(&format!("{name}: {value}\r\n"));
        }
        if !self.body.is_empty() {
            out.push_str(&format!("Content-Length: {}\r\n", self.body.len()));
        }
        out.push_str("\r\n");
        let mut bytes = out.into_bytes();
        bytes.extend_from_slice(&self.body);
        bytes
    }
}

pub fn reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        454 => "Session Not Found",
        455 => "Method Not Valid In This State",
        486 => "Busy Here",
        500 => "Internal Server Error",
        505 => "MIP Version Not Supported",
        _ => "Unknown",
    }
}

fn bad(text: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, text.to_string())
}

/// Reads one line without its CR LF. `Ok(None)` at a clean end of stream before any byte.
async fn read_line<R: AsyncBufRead + Unpin>(reader: &mut R) -> io::Result<Option<String>> {
    let mut buf = Vec::new();
    let read = (&mut *reader).take(MAX_LINE as u64 + 2).read_until(b'\n', &mut buf).await?;
    if read == 0 {
        return Ok(None);
    }
    if buf.last() != Some(&b'\n') {
        return Err(if buf.len() > MAX_LINE { bad("line too long") } else { io::Error::from(io::ErrorKind::UnexpectedEof) });
    }
    buf.pop();
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    String::from_utf8(buf).map(Some).map_err(|_| bad("line is not UTF-8"))
}

/// Reads the next message. `Ok(None)` when the peer closed the connection between messages.
pub async fn read_message<R: AsyncBufRead + Unpin>(reader: &mut R) -> io::Result<Option<Message>> {
    // Blank lines between messages are allowed (RTSP keep-alives send them).
    let first = loop {
        match read_line(reader).await? {
            None => return Ok(None),
            Some(line) if line.trim().is_empty() => continue,
            Some(line) => break line,
        }
    };
    let start = parse_start(&first)?;
    let mut headers = Vec::new();
    loop {
        let line = read_line(reader).await?.ok_or_else(|| io::Error::from(io::ErrorKind::UnexpectedEof))?;
        if line.is_empty() {
            break;
        }
        if headers.len() >= MAX_HEADERS {
            return Err(bad("too many headers"));
        }
        let (name, value) = line.split_once(':').ok_or_else(|| bad("header without ':'"))?;
        let name = name.trim();
        if name.is_empty() || name.contains(' ') {
            return Err(bad("bad header name"));
        }
        headers.push((name.to_string(), value.trim().to_string()));
    }
    let length = match headers.iter().find(|(n, _)| n.eq_ignore_ascii_case("Content-Length")) {
        Some((_, v)) => v.parse::<usize>().map_err(|_| bad("bad Content-Length"))?,
        None => 0,
    };
    if length > MAX_BODY {
        return Err(bad("body too large"));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).await?;
    Ok(Some(Message { start, headers, body }))
}

fn parse_start(line: &str) -> io::Result<Start> {
    let mut parts = line.splitn(3, ' ');
    let a = parts.next().unwrap_or("");
    let b = parts.next().unwrap_or("");
    let c = parts.next().unwrap_or("");
    if a.starts_with("MIP/") {
        if a != VERSION {
            return Err(bad("unsupported version"));
        }
        let code = b.parse::<u16>().map_err(|_| bad("bad status code"))?;
        if !(100..=699).contains(&code) {
            return Err(bad("bad status code"));
        }
        return Ok(Start::Response { code, reason: c.to_string() });
    }
    if c != VERSION {
        return Err(bad("unsupported version"));
    }
    if a.is_empty() || !a.bytes().all(|x| x.is_ascii_uppercase() || x == b'_') || b.is_empty() {
        return Err(bad("bad request line"));
    }
    Ok(Start::Request { method: a.to_string(), uri: b.to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn roundtrip(message: &Message) -> Message {
        let bytes = message.encode();
        let mut reader = tokio::io::BufReader::new(&bytes[..]);
        read_message(&mut reader).await.unwrap().unwrap()
    }

    #[tokio::test]
    async fn request_with_body_round_trips() {
        let message = Message::request("RING", "mip://192.168.0.5:47554/call")
            .header("CSeq", 1)
            .header("Session", "abc")
            .json(&serde_json::json!({ "name": "홍길동", "video": true }));
        let back = roundtrip(&message).await;
        assert_eq!(back.method(), Some("RING"));
        assert_eq!(back.cseq(), Some(1));
        assert_eq!(back.get("session"), Some("abc"));
        assert_eq!(back.body_json().unwrap()["name"], "홍길동");
        assert_eq!(back.get("Content-Length"), Some(back.body.len().to_string().as_str()));
    }

    #[tokio::test]
    async fn response_round_trips() {
        let back = roundtrip(&Message::response(486).header("CSeq", 7)).await;
        assert_eq!(back.code(), Some(486));
        assert_eq!(back.cseq(), Some(7));
        assert!(back.body.is_empty());
    }

    #[tokio::test]
    async fn two_messages_in_one_stream() {
        let mut bytes = Message::request("OPTIONS", "*").header("CSeq", 1).encode();
        bytes.extend(b"\r\n");
        bytes.extend(Message::request("TEARDOWN", "*").header("CSeq", 2).encode());
        let mut reader = tokio::io::BufReader::new(&bytes[..]);
        assert_eq!(read_message(&mut reader).await.unwrap().unwrap().method(), Some("OPTIONS"));
        assert_eq!(read_message(&mut reader).await.unwrap().unwrap().method(), Some("TEARDOWN"));
        assert!(read_message(&mut reader).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn header_values_cannot_inject_lines() {
        let message = Message::request("MESSAGE", "*").header("X-Name", "a\r\nCSeq: 99");
        let back = roundtrip(&message).await;
        assert_eq!(back.cseq(), None);
        assert_eq!(back.headers.len(), 1);
    }

    #[tokio::test]
    async fn rejects_bad_input() {
        for raw in [
            &b"GET / HTTP/1.1\r\n\r\n"[..],
            b"RING x MIP/2.0\r\n\r\n",
            b"MIP/1.0 abc OK\r\n\r\n",
            b"ring x MIP/1.0\r\n\r\n",
            b"RING x MIP/1.0\r\nBad Header\r\n\r\n",
            b"RING x MIP/1.0\r\nContent-Length: 99999999\r\n\r\n",
            b"RING x MIP/1.0\r\nContent-Length: 10\r\n\r\nshort",
        ] {
            let mut reader = tokio::io::BufReader::new(raw);
            assert!(read_message(&mut reader).await.is_err(), "{}", String::from_utf8_lossy(raw));
        }
    }
}
