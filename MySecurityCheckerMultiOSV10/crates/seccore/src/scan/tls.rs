//! How a server speaks TLS: its certificate, and the old protocols and ciphers it still accepts.
use crate::http::crypto;
use crate::model::Finding;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, DigitallySignedStruct, SignatureScheme};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use x509_parser::prelude::*;

/// Takes any certificate and remembers it, with what the system says about it.
#[derive(Debug, Default)]
pub struct Look {
    chain: Mutex<Vec<Vec<u8>>>,
}
impl ServerCertVerifier for Look {
    fn verify_server_cert(&self, end: &CertificateDer<'_>, more: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        *self.chain.lock().unwrap() = std::iter::once(end).chain(more).map(|c| c.to_vec()).collect();
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        crypto().signature_verification_algorithms.supported_schemes()
    }
}

pub struct Session {
    pub protocol: String,
    pub cipher: String,
    pub chain: Vec<Vec<u8>>,
    stream: rustls::StreamOwned<rustls::ClientConnection, TcpStream>,
}
impl Session {
    /// Sends something and reads the answer (for services behind TLS).
    pub fn ask(&mut self, text: &[u8], most: usize) -> Vec<u8> {
        if self.stream.write_all(text).and_then(|_| self.stream.flush()).is_err() { return vec![] }
        read_some(&mut self.stream, most)
    }
}
pub fn read_some(r: &mut impl Read, most: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut b = [0u8; 4096];
    while out.len() < most {
        match r.read(&mut b) {
            Ok(n) if n > 0 => out.extend(&b[..n]),
            _ => break,
        }
    }
    out
}

pub fn dial(to: SocketAddr, wait: Duration) -> Option<TcpStream> {
    let s = TcpStream::connect_timeout(&to, wait).ok()?;
    let _ = s.set_read_timeout(Some(wait));
    let _ = s.set_write_timeout(Some(wait));
    Some(s)
}

/// A TLS connection that trusts anything.
pub fn open(to: SocketAddr, name: &str, wait: Duration) -> Option<Session> {
    let look = Arc::new(Look::default());
    let config = rustls::ClientConfig::builder_with_provider(crypto()).with_safe_default_protocol_versions().ok()?.dangerous().with_custom_certificate_verifier(look.clone()).with_no_client_auth();
    let server = ServerName::try_from(name.to_string()).unwrap_or(ServerName::IpAddress(to.ip().into()));
    let mut conn = rustls::ClientConnection::new(Arc::new(config), server).ok()?;
    let mut tcp = dial(to, wait)?;
    while conn.is_handshaking() {
        conn.complete_io(&mut tcp).ok()?;
    }
    let chain = look.chain.lock().unwrap().clone();
    Some(Session { protocol: conn.protocol_version().and_then(|p| p.as_str().map(|s| s.replace("TLSv1_", "TLS 1."))).unwrap_or_default(), cipher: conn.negotiated_cipher_suite().and_then(|c| c.suite().as_str().map(String::from)).unwrap_or_default(), chain, stream: rustls::StreamOwned::new(conn, tcp) })
}

/// Everything about TLS at one place. `name`: the host name it should be for, empty for a bare address.
pub fn check(to: SocketAddr, name: &str, place: &str, wait: Duration) -> Vec<Finding> {
    let mut out = Vec::new();
    if let Some(s) = open(to, name, wait) {
        out.extend(certificate(&s.chain, name, place));
    } else if let Some((_, suite)) = hello(to, name, 0x0303, STATIC, wait) {
        // It speaks TLS 1.2, but not with any key exchange that is made anew.
        out.push(Finding::of("tls.no-forward-secrecy", place).evidence(format!("ServerHello: 0x{suite:04X} (RSA key exchange)")));
    }
    let old: Vec<&str> = [(0x0300u16, "SSL 3.0"), (0x0301, "TLS 1.0"), (0x0302, "TLS 1.1")].into_iter().filter(|v| hello(to, name, v.0, OLD, wait).is_some_and(|(got, _)| got == v.0)).map(|v| v.1).collect();
    if !old.is_empty() {
        let mut f = Finding::of("tls.old-protocol", place).param("list", old.join(", ")).evidence(format!("ServerHello: {}", old.join(", ")));
        if old.contains(&"SSL 3.0") { f.severity = crate::model::Severity::High }
        out.push(f);
    }
    // Only weak ones offered: whatever the server picks is weak.
    if let Some((_, suite)) = hello(to, name, 0x0303, WEAK, wait) {
        let label = weak_name(suite);
        out.push(Finding::of("tls.weak-cipher", place).param("name", label).evidence(format!("ServerHello: 0x{suite:04X} {label}")));
    }
    out
}

/// Every TLS rule was looked at.
pub fn looked(job: &super::Job) {
    crate::catalog::all().order.iter().filter(|r| r.starts_with("tls.")).for_each(|r| job.looked(r));
}

fn days(at: i64) -> String {
    chrono::DateTime::from_timestamp(at, 0).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}

pub fn certificate(chain: &[Vec<u8>], name: &str, place: &str) -> Vec<Finding> {
    let mut out = Vec::new();
    let Some(Ok((_, cert))) = chain.first().map(|c| X509Certificate::from_der(c)) else { return out };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let (from, to) = (cert.validity().not_before.timestamp(), cert.validity().not_after.timestamp());
    let about = format!("subject: {}\nissuer: {}\n{} ~ {}", cert.subject(), cert.issuer(), days(from), days(to));
    let mut add = |f: Finding| out.push(f.evidence(about.clone()));
    if to < now {
        add(Finding::of("tls.expired", place).param("date", days(to)));
    } else if from > now {
        add(Finding::of("tls.not-yet", place).param("date", days(from)));
    } else if to - now < 21 * 86400 {
        add(Finding::of("tls.soon", place).param("date", days(to)).param("days", (to - now) / 86400));
    }
    let names: Vec<String> = cert.subject_alternative_name().ok().flatten().map(|s| s.value.general_names.iter().filter_map(|n| match n {
        GeneralName::DNSName(d) => Some(d.to_lowercase()),
        GeneralName::IPAddress(b) if b.len() == 4 => Some(format!("{}.{}.{}.{}", b[0], b[1], b[2], b[3])),
        GeneralName::IPAddress(b) => <[u8; 16]>::try_from(*b).ok().map(|b| std::net::Ipv6Addr::from(b).to_string()),
        _ => None,
    }).collect()).unwrap_or_default();
    if !name.is_empty() && !names.iter().any(|n| covers(n, &name.to_lowercase())) {
        add(Finding::of("tls.name", place).param("names", if names.is_empty() { "-".into() } else { names.iter().take(6).cloned().collect::<Vec<_>>().join(", ") }));
    }
    if cert.subject() == cert.issuer() {
        add(Finding::of("tls.self-signed", place));
    } else if untrusted(chain, names.first().map(String::as_str).unwrap_or(name)) {
        add(Finding::of("tls.untrusted", place));
    } else if (to - from) / 86400 > 398 {
        add(Finding::of("tls.long-life", place).param("days", (to - from) / 86400));
    }
    if let Ok(x509_parser::public_key::PublicKey::RSA(k)) = cert.public_key().parsed() {
        if k.key_size() < 2048 { add(Finding::of("tls.weak-key", place).param("bits", k.key_size())) }
    }
    let signed = match cert.signature_algorithm.algorithm.to_id_string().as_str() {
        "1.2.840.113549.1.1.4" => "MD5",
        "1.2.840.113549.1.1.5" | "1.2.840.10045.4.1" | "1.2.840.10040.4.3" => "SHA-1",
        _ => "",
    };
    if !signed.is_empty() { add(Finding::of("tls.weak-signature", place).param("name", signed)) }
    out
}
fn covers(pattern: &str, name: &str) -> bool {
    pattern == name || pattern.strip_prefix("*.").is_some_and(|p| name.split_once('.').is_some_and(|n| n.1 == p))
}
/// Whether this computer does not know who issued it. Other faults are reported on their own.
fn untrusted(chain: &[Vec<u8>], name: &str) -> bool {
    use rustls_platform_verifier::Verifier;
    let Ok(v) = Verifier::new(crypto()) else { return false };
    let Ok(server) = ServerName::try_from(name.replacen("*.", "www.", 1)) else { return false };
    let certs: Vec<CertificateDer> = chain.iter().map(|c| CertificateDer::from(c.clone())).collect();
    matches!(v.verify_server_cert(&certs[0], &certs[1..], &server, &[], UnixTime::now()), Err(rustls::Error::InvalidCertificate(CertificateError::UnknownIssuer)))
}

/// What servers of the SSL 3.0 to TLS 1.1 time would choose from.
const OLD: &[u16] = &[0xC014, 0xC013, 0xC00A, 0xC009, 0x0035, 0x002F, 0x0039, 0x0033, 0xC012, 0x000A, 0x0005, 0x0004, 0x0016, 0x0009];
/// AES with the server's own RSA key for every session.
const STATIC: &[u16] = &[0x009D, 0x009C, 0x003D, 0x003C, 0x0035, 0x002F];
/// RC4, DES, 3DES, export, no encryption, no authentication.
const WEAK: &[u16] = &[0x0005, 0x0004, 0xC011, 0xC007, 0x000A, 0xC012, 0xC008, 0x0016, 0x0013, 0x0009, 0x0015, 0x0003, 0x0006, 0x0008, 0x0014, 0x0001, 0x0002, 0x003B, 0x0018, 0x001B, 0x0034, 0x003A, 0xC018, 0xC019];
fn weak_name(suite: u16) -> &'static str {
    match suite {
        0x0005 | 0x0004 | 0xC011 | 0xC007 | 0x0018 | 0x0003 => "RC4",
        0x000A | 0xC012 | 0xC008 | 0x0016 | 0x0013 | 0x001B => "3DES",
        0x0009 | 0x0015 => "DES",
        0x0006 | 0x0008 | 0x0014 => "EXPORT",
        0x0001 | 0x0002 | 0x003B => "NULL",
        _ => "anonymous DH",
    }
}

/// A hand-made ClientHello: rustls does not speak these. The version and cipher the server chose.
fn hello(to: SocketAddr, name: &str, version: u16, suites: &[u16], wait: Duration) -> Option<(u16, u16)> {
    let mut s = dial(to, wait)?;
    s.write_all(&client_hello(name, version, suites)).ok()?;
    let mut head = [0u8; 5];
    s.read_exact(&mut head).ok()?;
    if head[0] != 22 { return None }
    let mut body = vec![0u8; (u16::from_be_bytes([head[3], head[4]]) as usize).min(16384)];
    s.read_exact(&mut body).ok()?;
    server_hello(&body)
}
fn client_hello(name: &str, version: u16, suites: &[u16]) -> Vec<u8> {
    let mut b = version.to_be_bytes().to_vec();
    b.extend(crate::util::random_bytes::<32>());
    b.push(0);
    b.extend((suites.len() as u16 * 2).to_be_bytes());
    suites.iter().for_each(|c| b.extend(c.to_be_bytes()));
    b.extend([1, 0]);
    if version > 0x0300 {
        let mut e: Vec<u8> = Vec::new();
        let mut ext = |kind: u16, data: Vec<u8>| {
            e.extend(kind.to_be_bytes());
            e.extend((data.len() as u16).to_be_bytes());
            e.extend(data);
        };
        if !name.is_empty() && name.parse::<std::net::IpAddr>().is_err() {
            let n = name.as_bytes();
            let mut d = ((n.len() + 3) as u16).to_be_bytes().to_vec();
            d.push(0);
            d.extend((n.len() as u16).to_be_bytes());
            d.extend(n);
            ext(0, d);
        }
        ext(10, vec![0, 6, 0, 23, 0, 24, 0, 25]);
        ext(11, vec![1, 0]);
        if version == 0x0303 { ext(13, vec![0, 10, 4, 1, 4, 3, 5, 1, 2, 1, 2, 3]) }
        ext(0xff01, vec![0]);
        b.extend((e.len() as u16).to_be_bytes());
        b.extend(e);
    }
    let mut out = vec![22];
    out.extend(version.min(0x0301).to_be_bytes());
    out.extend((b.len() as u16 + 4).to_be_bytes());
    out.extend([1, 0]);
    out.extend((b.len() as u16).to_be_bytes());
    out.extend(b);
    out
}
fn server_hello(b: &[u8]) -> Option<(u16, u16)> {
    if *b.first()? != 2 { return None }
    let session = *b.get(38)? as usize;
    Some((u16::from_be_bytes([b[4], b[5]]), u16::from_be_bytes([*b.get(39 + session)?, *b.get(40 + session)?])))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hello_is_well_formed() {
        let h = client_hello("a.example", 0x0303, WEAK);
        assert_eq!(h[0], 22);
        assert_eq!(u16::from_be_bytes([h[3], h[4]]) as usize, h.len() - 5);
        assert_eq!(u16::from_be_bytes([h[7], h[8]]) as usize, h.len() - 9);
        let mut s = vec![2, 0, 0, 40, 3, 1];
        s.extend([0; 32]);
        s.extend([1, 9, 0, 0x2f, 0]);
        assert_eq!(server_hello(&s), Some((0x0301, 0x002f)));
        assert_eq!(server_hello(&[21]), None);
    }
    #[test]
    fn names() {
        assert!(covers("*.a.com", "x.a.com") && covers("a.com", "a.com"));
        assert!(!covers("*.a.com", "a.com") && !covers("*.a.com", "x.y.a.com"));
    }
}
