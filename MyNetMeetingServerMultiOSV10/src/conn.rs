//! One client connection: TCP, or TLS around it, with a read buffer. Reads use a short socket
//! timeout so one thread can both listen to the client and send it what others said.

use std::io::{self, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// How long one read waits before the connection's loop gets the turn again.
pub const POLL: Duration = Duration::from_millis(10);

pub fn is_timeout(e: &io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted)
}

pub struct Conn {
    inner: Box<dyn Stream>,
    pub buf: Vec<u8>,
    pub peer: SocketAddr,
    /// The server's own address this connection came in on.
    pub local: Option<std::net::IpAddr>,
    pub encrypted: bool,
}

impl Conn {
    pub fn tcp(stream: TcpStream) -> io::Result<Conn> {
        let peer = stream.peer_addr()?;
        let local = stream.local_addr().ok().map(|a| a.ip());
        stream.set_nodelay(true).ok();
        stream.set_read_timeout(Some(POLL))?;
        stream.set_write_timeout(Some(Duration::from_secs(30)))?;
        Ok(Conn { inner: Box::new(crate::wait::Waiting(stream)), buf: Vec::new(), peer, local, encrypted: false })
    }

    /// One read attempt: Ok(true) got bytes, Ok(false) nothing yet, Err closed or broken.
    pub fn fill(&mut self) -> io::Result<bool> {
        let mut chunk = [0u8; 65536];
        match self.inner.read(&mut chunk) {
            Ok(0) => Err(io::Error::new(ErrorKind::UnexpectedEof, "connection closed")),
            Ok(n) => {
                self.buf.extend_from_slice(&chunk[..n]);
                Ok(true)
            }
            Err(e) if is_timeout(&e) => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Waits until `n` bytes are buffered, at most `timeout`.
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

    pub fn send(&mut self, data: &[u8]) -> io::Result<()> {
        let mut rest = data;
        let deadline = Instant::now() + Duration::from_secs(30);
        while !rest.is_empty() {
            match self.inner.write(rest) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "connection closed")),
                Ok(n) => rest = &rest[n..],
                Err(e) if is_timeout(&e) && Instant::now() < deadline => continue,
                Err(e) => return Err(e),
            }
        }
        self.inner.flush()
    }

    /// Runs the TLS server handshake on this connection and goes on encrypted (HTTPS, WSS).
    pub fn upgrade_tls(self, config: Arc<rustls::ServerConfig>) -> io::Result<Conn> {
        let Conn { inner: mut sock, buf, peer, local, .. } = self;
        let mut tls = rustls::ServerConnection::new(config).map_err(io::Error::other)?;
        // Bytes the client already sent belong to the handshake.
        let mut cursor = io::Cursor::new(buf);
        while (cursor.position() as usize) < cursor.get_ref().len() {
            tls.read_tls(&mut cursor)?;
        }
        tls.process_new_packets().map_err(io::Error::other)?;
        let deadline = Instant::now() + Duration::from_secs(20);
        while tls.is_handshaking() {
            match tls.complete_io(&mut sock) {
                Ok(_) => {}
                Err(e) if is_timeout(&e) => {
                    if Instant::now() > deadline {
                        return Err(io::Error::new(ErrorKind::TimedOut, "TLS handshake timed out"));
                    }
                }
                Err(e) => return Err(e),
            }
        }
        Ok(Conn { inner: Box::new(rustls::StreamOwned::new(tls, sock)), buf: Vec::new(), peer, local, encrypted: true })
    }
}
