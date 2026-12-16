//! WebSocket frames (RFC 6455), the server's end, and base64.
use std::io::{Error, ErrorKind, Read, Result, Write};

/// Nothing a page sends is longer (a copied picture is the longest).
const MAX: u64 = 64 << 20;

pub fn base64(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    s
}

pub fn unbase64(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    let (mut n, mut bits) = (0u32, 0);
    for c in s.bytes().take_while(|c| *c != b'=') {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        (n, bits) = (n << 6 | v as u32, bits + 6);
        if bits >= 8 {
            bits -= 8;
            out.push((n >> bits) as u8);
        }
    }
    Some(out)
}

/// The answer to a page's `Sec-WebSocket-Key`.
pub fn accept(key: &str) -> String {
    let d = ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11").as_bytes());
    base64(d.as_ref())
}

fn frame(w: &mut impl Write, kind: u8, b: &[u8]) -> Result<()> {
    let mut h = vec![0x80 | kind];
    match b.len() {
        n @ 0..=125 => h.push(n as u8),
        n @ 126..=65535 => {
            h.push(126);
            h.extend((n as u16).to_be_bytes());
        }
        n => {
            h.push(127);
            h.extend((n as u64).to_be_bytes());
        }
    }
    w.write_all(&h)?;
    w.write_all(b)
}
pub fn text(w: &mut impl Write, s: &str) -> Result<()> {
    frame(w, 1, s.as_bytes())
}
pub fn binary(w: &mut impl Write, b: &[u8]) -> Result<()> {
    frame(w, 2, b)
}
pub fn close(w: &mut impl Write) -> Result<()> {
    frame(w, 8, &[])
}

pub enum Message {
    Text(String),
    Close,
}

/// The next message of the page; pieces are joined.
pub fn read(r: &mut impl Read, whole: &mut Vec<u8>) -> Result<Message> {
    loop {
        let mut h = [0u8; 2];
        r.read_exact(&mut h)?;
        let (last, kind, masked) = (h[0] & 0x80 != 0, h[0] & 15, h[1] & 0x80 != 0);
        let len = match h[1] & 127 {
            126 => {
                let mut b = [0; 2];
                r.read_exact(&mut b)?;
                u16::from_be_bytes(b) as u64
            }
            127 => {
                let mut b = [0; 8];
                r.read_exact(&mut b)?;
                u64::from_be_bytes(b)
            }
            n => n as u64,
        };
        // A page's frames are always masked.
        if !masked || len + whole.len() as u64 > MAX {
            return Err(ErrorKind::InvalidData.into());
        }
        let mut mask = [0; 4];
        r.read_exact(&mut mask)?;
        let mut b = vec![0; len as usize];
        r.read_exact(&mut b)?;
        b.iter_mut().enumerate().for_each(|(i, v)| *v ^= mask[i & 3]);
        match kind {
            0 | 1 => {
                whole.extend(b);
                if last {
                    return String::from_utf8(std::mem::take(whole)).map(Message::Text).map_err(|e| Error::new(ErrorKind::InvalidData, e));
                }
            }
            8 => return Ok(Message::Close),
            // Pages cannot ask for a sign of life themselves, and ours need no answer.
            9 | 10 => {}
            _ => return Err(ErrorKind::InvalidData.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_there_and_back() {
        for (b, s) in [(&b""[..], ""), (b"f", "Zg=="), (b"fo", "Zm8="), (b"foo", "Zm9v"), (b"foob", "Zm9vYg==")] {
            assert_eq!(base64(b), s);
            assert_eq!(unbase64(s).unwrap(), b);
        }
    }

    #[test]
    fn the_handshake_of_the_standard() {
        assert_eq!(accept("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn pieces_are_joined() {
        // "Hel" and "lo", masked with 1 2 3 4, and a ping in between.
        let m = |b: &[u8]| b.iter().enumerate().map(|(i, v)| v ^ [1, 2, 3, 4][i & 3]).collect::<Vec<u8>>();
        let all = [&[0x01, 0x83, 1, 2, 3, 4][..], &m(b"Hel"), &[0x89, 0x80, 1, 2, 3, 4], &[0x80, 0x82, 1, 2, 3, 4], &m(b"lo")].concat();
        let (mut r, mut whole) = (&all[..], vec![]);
        assert!(matches!(read(&mut r, &mut whole), Ok(Message::Text(t)) if t == "Hello"));
        let mut out = vec![];
        binary(&mut out, &[0; 300]).unwrap();
        assert_eq!(out[..4], [0x82, 126, 1, 44]);
    }
}
