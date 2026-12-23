//! A line-oriented connection to a mail server: plain, TLS from the start, or upgraded by STARTTLS.
use crate::error::{err, Error, Result};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, ClientConnection, StreamOwned};
use serde::{Deserialize, Serialize};
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Security {
    #[default]
    Tls,
    StartTls,
    None,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub security: Security,
    /// The certificate is not checked (a private server with its own certificate; the user's choice).
    pub any_certificate: bool,
}

enum Stream {
    Plain(TcpStream),
    Tls(Box<StreamOwned<ClientConnection, TcpStream>>),
    Gone,
}

pub struct Conn {
    stream: Stream,
    buf: Vec<u8>,
    at: usize,
    host: String,
    any_certificate: bool,
}

/// Longest line and literal a server may send: a broken or hostile one cannot fill the memory.
const MAX_LINE: usize = 1 << 20;
pub const MAX_LITERAL: usize = 200 << 20;

#[derive(Debug)]
struct AnyCertificate(Arc<rustls::crypto::CryptoProvider>);
impl rustls::client::danger::ServerCertVerifier for AnyCertificate {
    fn verify_server_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> std::result::Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &rustls::DigitallySignedStruct) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &rustls::DigitallySignedStruct) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// ring: builds everywhere without a C toolchain of its own.
#[allow(deprecated)]
pub fn crypto() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn tls_config(any: bool) -> Result<Arc<ClientConfig>> {
    use rustls_platform_verifier::BuilderVerifierExt;
    let provider = crypto();
    let builder = ClientConfig::builder_with_provider(provider.clone()).with_safe_default_protocol_versions().map_err(|e| Error::new("tls", e))?;
    let config = if any {
        builder.dangerous().with_custom_certificate_verifier(Arc::new(AnyCertificate(provider))).with_no_client_auth()
    } else {
        builder.with_platform_verifier().map_err(|e| Error::new("tls", e))?.with_no_client_auth()
    };
    Ok(Arc::new(config))
}

impl Conn {
    pub fn open(server: &Server, timeout: Duration) -> Result<Conn> {
        if server.host.trim().is_empty() {
            return err("no-server", "");
        }
        let host = server.host.trim().to_string();
        let addrs: Vec<_> = (host.as_str(), server.port).to_socket_addrs().map_err(|e| Error::new("dns", format!("{host}: {e}")))?.collect();
        let mut last = Error::new("dns", &host);
        for addr in addrs {
            match TcpStream::connect_timeout(&addr, timeout.min(Duration::from_secs(15))) {
                Ok(tcp) => {
                    tcp.set_nodelay(true)?;
                    tcp.set_read_timeout(Some(timeout))?;
                    tcp.set_write_timeout(Some(timeout))?;
                    let mut conn = Conn { stream: Stream::Plain(tcp), buf: Vec::new(), at: 0, host, any_certificate: server.any_certificate };
                    if server.security == Security::Tls {
                        conn.start_tls()?;
                    }
                    return Ok(conn);
                }
                Err(e) => last = Error::new("connect", format!("{host}:{} — {e}", server.port)),
            }
        }
        Err(last)
    }

    /// Turns the plain connection into a TLS one. Anything received before that is thrown away:
    /// it was not protected (the "STARTTLS injection" attack).
    pub fn start_tls(&mut self) -> Result<()> {
        self.buf.clear();
        self.at = 0;
        let Stream::Plain(mut tcp) = std::mem::replace(&mut self.stream, Stream::Gone) else { return err("tls", "already encrypted") };
        let name = ServerName::try_from(self.host.clone()).map_err(|e| Error::new("tls", e))?;
        let mut client = ClientConnection::new(tls_config(self.any_certificate)?, name).map_err(|e| Error::new("tls", e))?;
        while client.is_handshaking() {
            client.complete_io(&mut tcp)?;
        }
        self.stream = Stream::Tls(Box::new(StreamOwned::new(client, tcp)));
        Ok(())
    }

    pub fn is_tls(&self) -> bool {
        matches!(self.stream, Stream::Tls(_))
    }

    pub fn set_read_timeout(&mut self, d: Duration) -> Result<()> {
        match &self.stream {
            Stream::Plain(s) => s.set_read_timeout(Some(d))?,
            Stream::Tls(s) => s.sock.set_read_timeout(Some(d))?,
            Stream::Gone => {}
        }
        Ok(())
    }

    fn fill(&mut self) -> Result<()> {
        if self.at > 0 {
            self.buf.drain(..self.at);
            self.at = 0;
        }
        let mut chunk = [0u8; 16384];
        let n = loop {
            let r = match &mut self.stream {
                Stream::Plain(s) => s.read(&mut chunk),
                Stream::Tls(s) => s.read(&mut chunk),
                Stream::Gone => return err("closed", ""),
            };
            match r {
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                r => break r?,
            }
        };
        if n == 0 {
            return err("closed", "the server closed the connection");
        }
        self.buf.extend_from_slice(&chunk[..n]);
        Ok(())
    }

    /// One line without its line end. A timeout keeps what has arrived for the next call.
    pub fn read_line(&mut self) -> Result<Vec<u8>> {
        let mut from = self.at;
        loop {
            if let Some(i) = self.buf[from..].iter().position(|&b| b == b'\n') {
                let end = from + i;
                let mut line = self.buf[self.at..end].to_vec();
                if line.last() == Some(&b'\r') {
                    line.pop();
                }
                self.at = end + 1;
                return Ok(line);
            }
            if self.buf.len() - self.at > MAX_LINE {
                return err("protocol", "line too long");
            }
            from = self.buf.len() - self.at;
            self.fill()?;
        }
    }

    pub fn read_exact(&mut self, n: usize) -> Result<Vec<u8>> {
        if n > MAX_LITERAL {
            return err("too-big", n);
        }
        while self.buf.len() - self.at < n {
            self.fill()?;
        }
        let out = self.buf[self.at..self.at + n].to_vec();
        self.at += n;
        Ok(out)
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<()> {
        match &mut self.stream {
            Stream::Plain(s) => s.write_all(bytes).and_then(|_| s.flush())?,
            Stream::Tls(s) => s.write_all(bytes).and_then(|_| s.flush())?,
            Stream::Gone => return err("closed", ""),
        }
        Ok(())
    }
}

/// How the user signs in: with a password, or with an OAuth 2.0 access token.
#[derive(Clone)]
pub enum Login {
    Password(String),
    Token(String),
}

pub fn xoauth2(user: &str, token: &str) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(format!("user={user}\x01auth=Bearer {token}\x01\x01"))
}
