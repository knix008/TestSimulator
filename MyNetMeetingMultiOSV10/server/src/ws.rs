//! WebSocket (RFC 6455), server side: the handshake answer and the frames.

use base64::Engine;
use sha1::{Digest, Sha1};

/// Sec-WebSocket-Accept for a Sec-WebSocket-Key.
pub fn accept_key(key: &str) -> String {
    let mut h = Sha1::new();
    h.update(key.trim().as_bytes());
    h.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    base64::engine::general_purpose::STANDARD.encode(h.finalize())
}

/// A server frame (never masked).
pub fn frame(opcode: u8, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 10);
    out.push(0x80 | opcode);
    if data.len() < 126 {
        out.push(data.len() as u8);
    } else if data.len() <= 0xffff {
        out.push(126);
        out.extend_from_slice(&(data.len() as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(data.len() as u64).to_be_bytes());
    }
    out.extend_from_slice(data);
    out
}

pub fn text(data: &str) -> Vec<u8> {
    frame(0x1, data.as_bytes())
}

#[derive(Debug, PartialEq)]
pub enum Message {
    Text(String),
    Binary(Vec<u8>),
    Ping(Vec<u8>),
    Close,
}

/// Messages larger than this close the connection (a chat line or a whiteboard stroke is far smaller).
pub const MAX_MESSAGE: usize = 4 * 1024 * 1024;

/// Reads whole messages out of `buf` (masked client frames, fragments joined in `partial`).
pub fn parse(buf: &mut Vec<u8>, partial: &mut Option<(u8, Vec<u8>)>) -> Result<Vec<Message>, &'static str> {
    let mut out = Vec::new();
    loop {
        if buf.len() < 2 {
            return Ok(out);
        }
        let fin = buf[0] & 0x80 != 0;
        let opcode = buf[0] & 0x0f;
        let masked = buf[1] & 0x80 != 0;
        let mut len = (buf[1] & 0x7f) as usize;
        let mut at = 2;
        if len == 126 {
            if buf.len() < 4 {
                return Ok(out);
            }
            len = u16::from_be_bytes([buf[2], buf[3]]) as usize;
            at = 4;
        } else if len == 127 {
            if buf.len() < 10 {
                return Ok(out);
            }
            len = u64::from_be_bytes(buf[2..10].try_into().unwrap()) as usize;
            at = 10;
        }
        if len > MAX_MESSAGE {
            return Err("message too large");
        }
        let mask_at = at;
        if masked {
            at += 4;
        }
        if buf.len() < at + len {
            return Ok(out);
        }
        let mut data = buf[at..at + len].to_vec();
        if masked {
            let key = [buf[mask_at], buf[mask_at + 1], buf[mask_at + 2], buf[mask_at + 3]];
            for (i, v) in data.iter_mut().enumerate() {
                *v ^= key[i % 4];
            }
        }
        buf.drain(..at + len);
        match opcode {
            0x0 => {
                let Some((kind, mut so_far)) = partial.take() else { return Err("continuation without a start") };
                so_far.extend_from_slice(&data);
                if so_far.len() > MAX_MESSAGE {
                    return Err("message too large");
                }
                if fin {
                    out.push(finish(kind, so_far)?);
                } else {
                    *partial = Some((kind, so_far));
                }
            }
            0x1 | 0x2 => {
                if fin {
                    out.push(finish(opcode, data)?);
                } else {
                    *partial = Some((opcode, data));
                }
            }
            0x8 => out.push(Message::Close),
            0x9 => out.push(Message::Ping(data)),
            _ => {}
        }
    }
}

fn finish(kind: u8, data: Vec<u8>) -> Result<Message, &'static str> {
    if kind == 0x1 {
        String::from_utf8(data).map(Message::Text).map_err(|_| "text is not UTF-8")
    } else {
        Ok(Message::Binary(data))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn masked(opcode: u8, fin: bool, data: &[u8]) -> Vec<u8> {
        let key = [7u8, 1, 9, 3];
        let mut out = vec![if fin { 0x80 } else { 0 } | opcode];
        if data.len() < 126 {
            out.push(0x80 | data.len() as u8);
        } else {
            out.push(0x80 | 126);
            out.extend_from_slice(&(data.len() as u16).to_be_bytes());
        }
        out.extend_from_slice(&key);
        out.extend(data.iter().enumerate().map(|(i, b)| b ^ key[i % 4]));
        out
    }

    #[test]
    fn accept_key_matches_the_rfc_example() {
        assert_eq!(accept_key("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn masked_text_and_fragments() {
        let mut buf = masked(1, true, "안녕 hello".as_bytes());
        buf.extend(masked(1, false, b"ab"));
        buf.extend(masked(0, true, b"cd"));
        let long = "x".repeat(300);
        buf.extend(masked(1, true, long.as_bytes()));
        let mut partial = None;
        let got = parse(&mut buf, &mut partial).unwrap();
        assert_eq!(got, vec![Message::Text("안녕 hello".into()), Message::Text("abcd".into()), Message::Text(long)]);
        assert!(buf.is_empty());
    }

    #[test]
    fn half_frames_wait() {
        let whole = masked(1, true, b"hello");
        let mut buf = whole[..4].to_vec();
        let mut partial = None;
        assert!(parse(&mut buf, &mut partial).unwrap().is_empty());
        buf.extend_from_slice(&whole[4..]);
        assert_eq!(parse(&mut buf, &mut partial).unwrap(), vec![Message::Text("hello".into())]);
    }

    #[test]
    fn server_frames_have_the_right_length_header() {
        assert_eq!(&text("hi")[..2], &[0x81, 2]);
        let f = frame(1, &vec![0u8; 70000]);
        assert_eq!(f[1], 127);
        let f = frame(1, &vec![0u8; 300]);
        assert_eq!((f[1], u16::from_be_bytes([f[2], f[3]])), (126, 300));
    }
}
