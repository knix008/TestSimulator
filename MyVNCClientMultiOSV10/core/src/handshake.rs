//! From the first byte to ServerInit: the protocol version, the security type (None, VNC, Tight,
//! VeNCrypt with TLS, RSA-AES), ClientInit and ServerInit.

use crate::knownhosts::Check;
use crate::options::Options;
use crate::proto::*;
use crate::transport::{set_patient, Stream};
use crate::{rsaaes, tls, util, vncauth};
use std::io::{self, ErrorKind, Write};
use std::net::TcpStream;

/// Why a connection did not come about: a code the window translates, and the details.
#[derive(Debug, Clone)]
pub struct Failure {
    pub code: &'static str,
    pub detail: String,
}

impl Failure {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Failure {
        Failure { code, detail: detail.into() }
    }
}

impl From<io::Error> for Failure {
    fn from(e: io::Error) -> Failure {
        match e.kind() {
            ErrorKind::UnexpectedEof | ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted => Failure::new("closedByServer", e.to_string()),
            ErrorKind::TimedOut | ErrorKind::WouldBlock => Failure::new("timeout", e.to_string()),
            ErrorKind::PermissionDenied if e.to_string() == "identity.rejected" => Failure::new("identityRejected", ""),
            _ => Failure::new("protocol", e.to_string()),
        }
    }
}

/// What the handshake asks of the window.
pub trait Ask {
    /// The password (and the user name when `need_user`). None = cancelled.
    fn credentials(&self, need_user: bool, need_password: bool) -> Option<(String, String)>;
    /// The server's TLS certificate or RSA key was not seen before, or changed. true = go on.
    fn identity(&self, kind: &str, fingerprint: &str, check: &Check) -> bool;
    /// Checks the fingerprint against the known servers (and remembers it when accepted).
    fn known(&self, kind: &str, fingerprint: &str) -> Check;
    fn remember(&self, kind: &str, fingerprint: &str);
    /// Progress for the window: "securing", "authenticating".
    fn stage(&self, stage: &str);
}

pub struct ServerInit {
    pub width: u16,
    pub height: u16,
    pub format: PixelFormat,
    pub name: String,
    pub minor: u8,
    pub security: String,
    pub encrypted: bool,
    /// Tight security: the server's lists of message types it understands.
    pub tight_server_msgs: Vec<i32>,
    pub tight_client_msgs: Vec<i32>,
    pub tight: bool,
}

fn rd_u8(s: &mut dyn Stream) -> io::Result<u8> {
    let mut b = [0u8; 1];
    s.read_exact(&mut b)?;
    Ok(b[0])
}
fn rd_u32(s: &mut dyn Stream) -> io::Result<u32> {
    let mut b = [0u8; 4];
    s.read_exact(&mut b)?;
    Ok(u32::from_be_bytes(b))
}
fn rd_n(s: &mut dyn Stream, n: usize) -> io::Result<Vec<u8>> {
    let mut v = vec![0u8; n];
    s.read_exact(&mut v)?;
    Ok(v)
}
fn rd_text(s: &mut dyn Stream) -> io::Result<String> {
    let n = rd_u32(s)? as usize;
    if n > 65536 {
        return Err(io::Error::new(ErrorKind::InvalidData, "message too long"));
    }
    Ok(String::from_utf8_lossy(&rd_n(s, n)?).into_owned())
}

pub fn security_name(sec: u8, sub: u32) -> String {
    match (sec, sub) {
        (SEC_NONE, _) => "None".into(),
        (SEC_VNC, _) => "VNC".into(),
        (SEC_TIGHT, _) => "Tight".into(),
        (SEC_RA2, _) => "RSA-AES".into(),
        (SEC_RA2NE, _) => "RSA-AES (login only)".into(),
        (SEC_RA2_256, _) => "RSA-AES-256".into(),
        (SEC_RA2NE_256, _) => "RSA-AES-256 (login only)".into(),
        (SEC_VENCRYPT, VENCRYPT_PLAIN) => "VeNCrypt Plain".into(),
        (SEC_VENCRYPT, VENCRYPT_TLS_NONE) => "VeNCrypt TLSNone".into(),
        (SEC_VENCRYPT, VENCRYPT_TLS_VNC) => "VeNCrypt TLSVnc".into(),
        (SEC_VENCRYPT, VENCRYPT_TLS_PLAIN) => "VeNCrypt TLSPlain".into(),
        (SEC_VENCRYPT, VENCRYPT_X509_NONE) => "VeNCrypt X509None".into(),
        (SEC_VENCRYPT, VENCRYPT_X509_VNC) => "VeNCrypt X509Vnc".into(),
        (SEC_VENCRYPT, VENCRYPT_X509_PLAIN) => "VeNCrypt X509Plain".into(),
        (s, x) => format!("{s}/{x}"),
    }
}

/// The security types this viewer takes, best first, for the encryption setting.
pub fn preference(encryption: &str) -> Vec<u8> {
    let encrypted = [SEC_RA2_256, SEC_RA2, SEC_VENCRYPT];
    // RSA-AES "login only" keeps the password from being read; Tight brings file transfer.
    let plain = [SEC_RA2NE_256, SEC_RA2NE, SEC_TIGHT, SEC_VNC, SEC_NONE];
    match encryption {
        "always" => encrypted.to_vec(),
        "preferOff" => plain.iter().chain(encrypted.iter()).copied().collect(),
        _ => encrypted.iter().chain(plain.iter()).copied().collect(),
    }
}

/// Picks the security type from the server's list.
pub fn choose(offered: &[u8], encryption: &str) -> Option<u8> {
    if encryption == "server" {
        return offered.iter().copied().find(|t| preference("prefer").contains(t));
    }
    preference(encryption).into_iter().find(|t| offered.contains(t))
}

/// VeNCrypt sub-types this viewer takes, best first. The anonymous TLS ones need a cipher suite
/// without certificates, which the TLS library refuses, so they are not taken.
fn choose_sub(offered: &[u32], encryption: &str) -> Option<u32> {
    let encrypted = [VENCRYPT_X509_PLAIN, VENCRYPT_X509_VNC, VENCRYPT_X509_NONE];
    let list: Vec<u32> = if encryption == "always" { encrypted.to_vec() } else if encryption == "preferOff" { [VENCRYPT_PLAIN].iter().chain(encrypted.iter()).copied().collect() } else { encrypted.iter().copied().chain([VENCRYPT_PLAIN]).collect() };
    list.into_iter().find(|s| offered.contains(s))
}

fn security_result(s: &mut dyn Stream, minor: u8) -> Result<(), Failure> {
    let r = rd_u32(s)?;
    if r == 0 {
        return Ok(());
    }
    let reason = if minor >= 8 { rd_text(s).unwrap_or_default() } else { String::new() };
    Err(Failure::new(if r == 2 { "tooManyAttempts" } else { "authFailed" }, reason))
}

fn password_for(opts: &Options, ask: &dyn Ask, need_user: bool) -> Result<(String, String), Failure> {
    if !opts.password.is_empty() && (!need_user || !opts.username.is_empty()) {
        return Ok((opts.username.clone(), opts.password.clone()));
    }
    ask.credentials(need_user, true).ok_or_else(|| Failure::new("cancelled", ""))
}

fn vnc_auth(s: &mut dyn Stream, opts: &Options, ask: &dyn Ask) -> Result<(), Failure> {
    let challenge: [u8; 16] = rd_n(s, 16)?.try_into().expect("16");
    let (_, password) = password_for(opts, ask, false)?;
    s.write_all(&vncauth::response(&password, &challenge))?;
    Ok(())
}

/// Runs everything up to and including ServerInit. `stream` may be replaced (TLS, AES).
pub fn run(mut stream: Box<dyn Stream>, tcp: &TcpStream, opts: &Options, ask: &dyn Ask) -> Result<(Box<dyn Stream>, ServerInit), Failure> {
    set_patient(tcp);
    let version = rd_n(stream.as_mut(), 12)?;
    let text = String::from_utf8_lossy(&version).into_owned();
    if !text.starts_with("RFB ") || version[11] != b'\n' {
        return Err(Failure::new("notVnc", text.trim().to_string()));
    }
    let major: u32 = text[4..7].parse().unwrap_or(0);
    let server_minor: u32 = text[8..11].parse().unwrap_or(0);
    if major != 3 {
        return Err(Failure::new("protocol", format!("protocol version {major}.{server_minor}")));
    }
    // 3.8 and later (3.889 too) speak 3.8; 3.7 is 3.7; anything else is 3.3.
    let minor: u8 = if server_minor >= 8 { 8 } else if server_minor == 7 { 7 } else { 3 };
    stream.write_all(match minor {
        8 => VERSION_38,
        7 => VERSION_37,
        _ => VERSION_33,
    })?;
    ask.stage("securing");

    let sec = if minor >= 7 {
        let n = rd_u8(stream.as_mut())? as usize;
        if n == 0 {
            return Err(Failure::new("refused", rd_text(stream.as_mut()).unwrap_or_default()));
        }
        let offered = rd_n(stream.as_mut(), n)?;
        let Some(chosen) = choose(&offered, &opts.encryption) else {
            let names: Vec<String> = offered.iter().map(|t| security_name(*t, 0)).collect();
            return Err(Failure::new(if opts.encryption == "always" { "noEncryption" } else { "noSecurity" }, names.join(", ")));
        };
        stream.write_all(&[chosen])?;
        chosen
    } else {
        let t = rd_u32(stream.as_mut())?;
        if t == 0 {
            return Err(Failure::new("refused", rd_text(stream.as_mut()).unwrap_or_default()));
        }
        if opts.encryption == "always" {
            return Err(Failure::new("noEncryption", security_name(t as u8, 0)));
        }
        t as u8
    };

    let mut sub = 0u32;
    let mut encrypted = false;
    let mut tight = false;
    // Whether a SecurityResult follows (always on 3.8; on older versions only after a password).
    let mut result_due = minor >= 8;
    match sec {
        SEC_NONE => {}
        SEC_VNC => {
            ask.stage("authenticating");
            vnc_auth(stream.as_mut(), opts, ask)?;
            result_due = true;
        }
        SEC_TIGHT => {
            tight = true;
            let tunnels = rd_u32(stream.as_mut())? as usize;
            if tunnels > 0 {
                let _ = rd_n(stream.as_mut(), tunnels.min(256) * 16)?;
                stream.write_all(&0u32.to_be_bytes())?;
            }
            let auths = rd_u32(stream.as_mut())? as usize;
            if auths > 0 {
                let caps = rd_n(stream.as_mut(), auths.min(256) * 16)?;
                let codes: Vec<i32> = caps.chunks_exact(16).map(|c| be32(c) as i32).collect();
                let code = if codes.contains(&2) { 2 } else if codes.contains(&1) { 1 } else { return Err(Failure::new("noSecurity", format!("Tight {codes:?}"))) };
                stream.write_all(&(code as u32).to_be_bytes())?;
                if code == 2 {
                    ask.stage("authenticating");
                    vnc_auth(stream.as_mut(), opts, ask)?;
                    result_due = true;
                }
            }
        }
        SEC_VENCRYPT => {
            let v = rd_n(stream.as_mut(), 2)?;
            if v[0] == 0 && v[1] < 2 {
                return Err(Failure::new("protocol", format!("VeNCrypt {}.{}", v[0], v[1])));
            }
            stream.write_all(&[0, 2])?;
            if rd_u8(stream.as_mut())? != 0 {
                return Err(Failure::new("protocol", "VeNCrypt version refused"));
            }
            let n = rd_u8(stream.as_mut())? as usize;
            let subs: Vec<u32> = rd_n(stream.as_mut(), n * 4)?.chunks_exact(4).map(be32).collect();
            let Some(chosen) = choose_sub(&subs, &opts.encryption) else {
                let names: Vec<String> = subs.iter().map(|s| security_name(SEC_VENCRYPT, *s)).collect();
                return Err(Failure::new("noSecurity", names.join(", ")));
            };
            sub = chosen;
            stream.write_all(&chosen.to_be_bytes())?;
            if chosen != VENCRYPT_PLAIN {
                if rd_u8(stream.as_mut())? != 1 {
                    return Err(Failure::new("refused", "the server refused the TLS sub-type"));
                }
                let (config, remember) = tls::client_config();
                let conn = rustls::ClientConnection::new(config, tls::server_name(&opts.host)).map_err(|e| Failure::new("tls", e.to_string()))?;
                let mut tls_stream = rustls::StreamOwned::new(conn, stream);
                while tls_stream.conn.is_handshaking() {
                    tls_stream.conn.complete_io(&mut tls_stream.sock).map_err(|e| Failure::new("tls", e.to_string()))?;
                }
                let seen = remember.seen.lock().unwrap().clone().unwrap_or_default();
                check_identity(ask, "tls", &util::fingerprint(&seen))?;
                stream = Box::new(tls_stream);
                encrypted = true;
            }
            ask.stage("authenticating");
            match chosen {
                VENCRYPT_X509_NONE => {}
                VENCRYPT_X509_VNC => vnc_auth(stream.as_mut(), opts, ask)?,
                _ => {
                    let (user, password) = password_for(opts, ask, true)?;
                    let mut out = Vec::new();
                    out.u32(user.len() as u32);
                    out.u32(password.len() as u32);
                    out.extend_from_slice(user.as_bytes());
                    out.extend_from_slice(password.as_bytes());
                    stream.write_all(&out)?;
                }
            }
            result_due = true;
        }
        SEC_RA2 | SEC_RA2NE | SEC_RA2_256 | SEC_RA2NE_256 => {
            let bits256 = matches!(sec, SEC_RA2_256 | SEC_RA2NE_256);
            let all = matches!(sec, SEC_RA2 | SEC_RA2_256);
            let mut verdict: Option<Failure> = None;
            let mut check = |key: &rsaaes::ServerKey| match check_identity(ask, "rsa", &util::fingerprint(&key.fingerprint)) {
                Ok(()) => true,
                Err(f) => {
                    verdict = Some(f);
                    false
                }
            };
            let (mut send, mut recv) = match rsaaes::handshake(&mut stream, bits256, &mut check) {
                Ok(d) => d,
                Err(e) => return Err(verdict.unwrap_or_else(|| e.into())),
            };
            ask.stage("authenticating");
            let subtype = rsaaes::subtype(&mut stream, &mut recv)?;
            let (user, password) = password_for(opts, ask, subtype == rsaaes::SUBTYPE_USER_PASS)?;
            let user = if subtype == rsaaes::SUBTYPE_USER_PASS { user } else { String::new() };
            rsaaes::send_credentials(&mut stream, &mut send, &user, &password)?;
            if all {
                stream = Box::new(rsaaes::AesStream::new(stream, send, recv));
                encrypted = true;
            }
            result_due = true;
        }
        other => return Err(Failure::new("noSecurity", security_name(other, 0))),
    }
    if result_due {
        security_result(stream.as_mut(), minor)?;
    }

    // ClientInit, ServerInit.
    stream.write_all(&[opts.shared as u8])?;
    let head = rd_n(stream.as_mut(), 20)?;
    let width = be16(&head);
    let height = be16(&head[2..]);
    let format = PixelFormat::parse(&head[4..20]);
    let name = rd_text(stream.as_mut())?;
    let mut init = ServerInit { width, height, format, name, minor, security: security_name(sec, sub), encrypted, tight_server_msgs: Vec::new(), tight_client_msgs: Vec::new(), tight };
    if tight {
        let counts = rd_n(stream.as_mut(), 8)?;
        let (ns, nc, ne) = (be16(&counts) as usize, be16(&counts[2..]) as usize, be16(&counts[4..]) as usize);
        let caps = rd_n(stream.as_mut(), (ns + nc + ne) * 16)?;
        let codes: Vec<i32> = caps.chunks_exact(16).map(|c| be32(c) as i32).collect();
        init.tight_server_msgs = codes[..ns].to_vec();
        init.tight_client_msgs = codes[ns..ns + nc].to_vec();
    }
    Ok((stream, init))
}

fn check_identity(ask: &dyn Ask, kind: &str, fingerprint: &str) -> Result<(), Failure> {
    let check = ask.known(kind, fingerprint);
    if check == Check::Known {
        return Ok(());
    }
    if ask.identity(kind, fingerprint, &check) {
        ask.remember(kind, fingerprint);
        Ok(())
    } else {
        Err(Failure::new("identityRejected", fingerprint.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choosing() {
        assert_eq!(choose(&[SEC_VNC, SEC_RA2_256, SEC_TIGHT], "prefer"), Some(SEC_RA2_256));
        assert_eq!(choose(&[SEC_VNC, SEC_TIGHT], "prefer"), Some(SEC_TIGHT));
        assert_eq!(choose(&[SEC_VNC, SEC_TIGHT], "always"), None);
        assert_eq!(choose(&[SEC_VNC, SEC_RA2_256], "preferOff"), Some(SEC_VNC));
        assert_eq!(choose(&[SEC_VNC, SEC_RA2_256], "server"), Some(SEC_VNC));
        assert_eq!(choose(&[99], "prefer"), None);
        assert_eq!(choose_sub(&[VENCRYPT_PLAIN, VENCRYPT_X509_PLAIN], "prefer"), Some(VENCRYPT_X509_PLAIN));
        assert_eq!(choose_sub(&[VENCRYPT_PLAIN], "always"), None);
        assert_eq!(choose_sub(&[VENCRYPT_TLS_VNC], "prefer"), None);
    }
}
