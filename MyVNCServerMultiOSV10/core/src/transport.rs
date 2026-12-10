//! A client connection: TCP, TLS (VeNCrypt, HTTPS) or WebSocket around either, with a read buffer.
//! Reads use a short socket timeout so one thread can both listen to the client and send it updates.

use std::io::{self, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// How long one read waits before the session loop gets the turn again.
pub const POLL: Duration = Duration::from_millis(8);

pub fn is_timeout(e: &io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted)
}

pub struct Conn {
    inner: Option<Box<dyn Stream>>,
    pub buf: Vec<u8>,
    pub peer: SocketAddr,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub encrypted: bool,
    pub websocket: bool,
}

impl Conn {
    pub fn tcp(stream: TcpStream) -> io::Result<Conn> {
        let peer = stream.peer_addr()?;
        stream.set_nodelay(true).ok();
        stream.set_read_timeout(Some(POLL))?;
        stream.set_write_timeout(Some(Duration::from_secs(30)))?;
        Ok(Conn::from_stream(Box::new(stream), peer))
    }

    pub fn from_stream(inner: Box<dyn Stream>, peer: SocketAddr) -> Conn {
        Conn { inner: Some(inner), buf: Vec::new(), peer, bytes_in: 0, bytes_out: 0, encrypted: false, websocket: false }
    }

    fn stream(&mut self) -> &mut Box<dyn Stream> {
        self.inner.as_mut().expect("connection stream")
    }

    /// One read attempt. Ok(true) = got bytes, Ok(false) = nothing yet. Err = closed or broken.
    pub fn fill(&mut self) -> io::Result<bool> {
        let mut chunk = [0u8; 65536];
        match self.stream().read(&mut chunk) {
            Ok(0) => Err(io::Error::new(ErrorKind::UnexpectedEof, "connection closed")),
            Ok(n) => {
                self.buf.extend_from_slice(&chunk[..n]);
                self.bytes_in += n as u64;
                Ok(true)
            }
            Err(e) if is_timeout(&e) => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Waits until `n` bytes are buffered (handshake steps), at most `timeout`.
    pub fn wait_for(&mut self, n: usize, timeout: Duration) -> io::Result<()> {
        let end = Instant::now() + timeout;
        while self.buf.len() < n {
            if Instant::now() > end {
                return Err(io::Error::new(ErrorKind::TimedOut, "the client did not answer in time"));
            }
            self.fill()?;
        }
        Ok(())
    }

    pub fn take(&mut self, n: usize) -> Vec<u8> {
        self.buf.drain(..n).collect()
    }

    /// Reads exactly `n` bytes (handshake), waiting up to `timeout`.
    pub fn read_n(&mut self, n: usize, timeout: Duration) -> io::Result<Vec<u8>> {
        self.wait_for(n, timeout)?;
        Ok(self.take(n))
    }

    pub fn read_u8(&mut self, timeout: Duration) -> io::Result<u8> {
        Ok(self.read_n(1, timeout)?[0])
    }
    pub fn read_u16(&mut self, timeout: Duration) -> io::Result<u16> {
        let b = self.read_n(2, timeout)?;
        Ok(u16::from_be_bytes([b[0], b[1]]))
    }
    pub fn read_u32(&mut self, timeout: Duration) -> io::Result<u32> {
        let b = self.read_n(4, timeout)?;
        Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn send(&mut self, data: &[u8]) -> io::Result<()> {
        let mut rest = data;
        let deadline = Instant::now() + Duration::from_secs(60);
        while !rest.is_empty() {
            match self.stream().write(rest) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "connection closed")),
                Ok(n) => rest = &rest[n..],
                Err(e) if is_timeout(&e) && Instant::now() < deadline => continue,
                Err(e) => return Err(e),
            }
        }
        self.stream().flush()?;
        self.bytes_out += data.len() as u64;
        Ok(())
    }

    /// Runs a TLS server handshake on this connection and goes on encrypted (VeNCrypt X509*).
    pub fn upgrade_tls(&mut self, config: Arc<rustls::ServerConfig>) -> io::Result<()> {
        let mut sock = self.inner.take().expect("stream");
        let mut conn = rustls::ServerConnection::new(config).map_err(io::Error::other)?;
        // Bytes the client already sent belong to the TLS handshake.
        if !self.buf.is_empty() {
            let pending = std::mem::take(&mut self.buf);
            let mut cursor = io::Cursor::new(pending);
            while (cursor.position() as usize) < cursor.get_ref().len() {
                conn.read_tls(&mut cursor)?;
            }
            conn.process_new_packets().map_err(io::Error::other)?;
        }
        let deadline = Instant::now() + Duration::from_secs(20);
        while conn.is_handshaking() {
            match conn.complete_io(&mut sock) {
                Ok(_) => {}
                Err(e) if is_timeout(&e) => {
                    if Instant::now() > deadline {
                        return Err(io::Error::new(ErrorKind::TimedOut, "TLS handshake timed out"));
                    }
                }
                Err(e) => return Err(e),
            }
        }
        self.inner = Some(Box::new(rustls::StreamOwned::new(conn, sock)));
        self.encrypted = true;
        Ok(())
    }

    /// The stream and the bytes read but not used yet (to put a WebSocket around them).
    pub fn into_parts(mut self) -> (Box<dyn Stream>, Vec<u8>) {
        (self.inner.take().expect("stream"), std::mem::take(&mut self.buf))
    }

    /// Goes on with encryption by a session cipher (RSA-AES).
    pub fn wrap(&mut self, f: impl FnOnce(Box<dyn Stream>) -> Box<dyn Stream>) {
        let inner = self.inner.take().expect("stream");
        self.inner = Some(f(inner));
    }
}

// ───────────────────────── WebSocket (RFC 6455), server side, binary frames

pub struct WsStream<S: Read + Write> {
    inner: S,
    raw: Vec<u8>,
    payload: Vec<u8>,
    closed: bool,
}

impl<S: Read + Write> WsStream<S> {
    pub fn new(inner: S, already: Vec<u8>) -> Self {
        WsStream { inner, raw: already, payload: Vec::new(), closed: false }
    }

    fn frame(opcode: u8, data: &[u8]) -> Vec<u8> {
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

    /// Decodes whole frames in `raw` into `payload`. Returns false when no complete frame is there.
    fn parse(&mut self) -> io::Result<bool> {
        let mut progressed = false;
        loop {
            let b = &self.raw;
            if b.len() < 2 {
                return Ok(progressed);
            }
            let opcode = b[0] & 0x0f;
            let masked = b[1] & 0x80 != 0;
            let mut len = (b[1] & 0x7f) as usize;
            let mut at = 2;
            if len == 126 {
                if b.len() < 4 {
                    return Ok(progressed);
                }
                len = u16::from_be_bytes([b[2], b[3]]) as usize;
                at = 4;
            } else if len == 127 {
                if b.len() < 10 {
                    return Ok(progressed);
                }
                len = u64::from_be_bytes(b[2..10].try_into().unwrap()) as usize;
                at = 10;
            }
            let mask_at = at;
            if masked {
                at += 4;
            }
            if b.len() < at + len {
                return Ok(progressed);
            }
            let mut data = b[at..at + len].to_vec();
            if masked {
                let key = [b[mask_at], b[mask_at + 1], b[mask_at + 2], b[mask_at + 3]];
                for (i, v) in data.iter_mut().enumerate() {
                    *v ^= key[i % 4];
                }
            }
            self.raw.drain(..at + len);
            progressed = true;
            match opcode {
                0x0 | 0x1 | 0x2 => self.payload.extend_from_slice(&data),
                0x8 => {
                    let _ = self.inner.write_all(&Self::frame(0x8, &[]));
                    self.closed = true;
                }
                0x9 => {
                    let pong = Self::frame(0xA, &data);
                    self.inner.write_all(&pong)?;
                }
                _ => {}
            }
        }
    }
}

impl<S: Read + Write> Read for WsStream<S> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        loop {
            if !self.payload.is_empty() {
                let n = out.len().min(self.payload.len());
                out[..n].copy_from_slice(&self.payload[..n]);
                self.payload.drain(..n);
                return Ok(n);
            }
            if self.closed {
                return Ok(0);
            }
            if self.parse()? && (!self.payload.is_empty() || self.closed) {
                continue;
            }
            let mut chunk = [0u8; 65536];
            let n = self.inner.read(&mut chunk)?;
            if n == 0 {
                return Ok(0);
            }
            self.raw.extend_from_slice(&chunk[..n]);
        }
    }
}

impl<S: Read + Write> Write for WsStream<S> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let frame = Self::frame(0x2, data);
        let mut rest = &frame[..];
        let deadline = Instant::now() + Duration::from_secs(60);
        while !rest.is_empty() {
            match self.inner.write(rest) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "closed")),
                Ok(n) => rest = &rest[n..],
                Err(e) if is_timeout(&e) && Instant::now() < deadline => continue,
                Err(e) => return Err(e),
            }
        }
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

/// Sec-WebSocket-Accept for a Sec-WebSocket-Key.
pub fn websocket_accept(key: &str) -> String {
    use base64::Engine;
    use sha1::{Digest, Sha1};
    let mut h = Sha1::new();
    h.update(key.trim().as_bytes());
    h.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    base64::engine::general_purpose::STANDARD.encode(h.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn websocket_accept_matches_rfc_example() {
        assert_eq!(websocket_accept("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn websocket_frames_unmask() {
        let mut raw = vec![0x82, 0x83, 1, 2, 3, 4];
        raw.extend_from_slice(&[b'a' ^ 1, b'b' ^ 2, b'c' ^ 3]);
        let mut ws = WsStream::new(io::Cursor::new(Vec::new()), raw);
        let mut out = [0u8; 8];
        let n = ws.read(&mut out).unwrap();
        assert_eq!(&out[..n], b"abc");
    }
}
