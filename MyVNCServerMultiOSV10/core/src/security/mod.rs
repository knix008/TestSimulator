//! Security negotiation: which types the server offers (by the authentication mode and the
//! encryption policy), and running the one the viewer picks: None, VNC password (full or
//! view-only), Tight (with its capability lists), VeNCrypt (X.509 TLS; VNC password or user name
//! and password; plain) and RSA-AES (128/256 bit, all encrypted or only the login).

pub mod rsaaes;
pub mod vncauth;

use crate::config::{Config, Permissions};
use crate::identity::Identity;
use crate::proto::*;
use crate::transport::Conn;
use std::io;
use std::time::Duration;

const T: Duration = Duration::from_secs(30);

#[derive(Debug)]
pub enum AuthError {
    /// Wrong password or user: counts toward the block list.
    Failed(String),
    /// The server will not let this client in (no password set, type not offered …).
    Refused(String),
    Io(io::Error),
}

impl From<io::Error> for AuthError {
    fn from(e: io::Error) -> Self {
        AuthError::Io(e)
    }
}

impl std::fmt::Display for AuthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuthError::Failed(s) | AuthError::Refused(s) => write!(f, "{s}"),
            AuthError::Io(e) => write!(f, "{e}"),
        }
    }
}

#[derive(Clone, Debug)]
pub struct AuthResult {
    /// What these credentials allow (the server settings narrow it further).
    pub permissions: Permissions,
    pub user: String,
    pub method: String,
    /// Tight security was used: ServerInit is followed by the capability lists.
    pub tight: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    None,
    Vnc,
    Users,
}

fn kind(cfg: &Config) -> Kind {
    match cfg.auth.as_str() {
        "none" => Kind::None,
        "users" => Kind::Users,
        _ => Kind::Vnc,
    }
}

/// VeNCrypt sub-types offered, best first.
pub fn vencrypt_subtypes(cfg: &Config) -> Vec<u32> {
    let mut encrypted = Vec::new();
    let mut plain = Vec::new();
    match kind(cfg) {
        Kind::None => {
            encrypted.push(VENCRYPT_X509_NONE);
        }
        Kind::Vnc => {
            encrypted.push(VENCRYPT_X509_VNC);
        }
        Kind::Users => {
            encrypted.push(VENCRYPT_X509_PLAIN);
            plain.push(VENCRYPT_PLAIN);
        }
    }
    order(cfg, encrypted, plain)
}

fn order<T>(cfg: &Config, mut encrypted: Vec<T>, plain: Vec<T>) -> Vec<T> {
    match cfg.encryption.as_str() {
        "always" => encrypted,
        "preferOff" => {
            let mut v = plain;
            v.extend(encrypted);
            v
        }
        _ => {
            encrypted.extend(plain);
            encrypted
        }
    }
}

/// Security types offered to RFB 3.7 / 3.8 viewers, best first.
pub fn offered(cfg: &Config) -> Vec<u8> {
    let mut encrypted = Vec::new();
    let mut plain = Vec::new();
    let k = kind(cfg);
    if cfg.sec_vencrypt && !vencrypt_subtypes(cfg).is_empty() {
        encrypted.push(SEC_VENCRYPT);
    }
    if cfg.sec_rsa_aes && k != Kind::None {
        encrypted.extend([SEC_RA2_256, SEC_RA2]);
        plain.extend([SEC_RA2NE_256, SEC_RA2NE]);
    }
    match k {
        Kind::None => {
            if cfg.sec_tight {
                plain.push(SEC_TIGHT);
            }
            plain.push(SEC_NONE);
        }
        Kind::Vnc => {
            if cfg.sec_tight {
                plain.push(SEC_TIGHT);
            }
            if cfg.sec_vnc {
                plain.push(SEC_VNC);
            }
        }
        Kind::Users => {}
    }
    let mut list = order(cfg, encrypted, plain);
    list.dedup();
    list
}

pub fn method_name(sec: u8, sub: u32) -> String {
    match (sec, sub) {
        (SEC_NONE, _) => "None".into(),
        (SEC_VNC, _) => "VNC".into(),
        (SEC_TIGHT, _) => "Tight".into(),
        (SEC_RA2, _) => "RSA-AES".into(),
        (SEC_RA2NE, _) => "RSA-AES (login only)".into(),
        (SEC_RA2_256, _) => "RSA-AES-256".into(),
        (SEC_RA2NE_256, _) => "RSA-AES-256 (login only)".into(),
        (SEC_VENCRYPT, VENCRYPT_PLAIN) => "VeNCrypt Plain".into(),
        (SEC_VENCRYPT, VENCRYPT_X509_NONE) => "VeNCrypt X509None".into(),
        (SEC_VENCRYPT, VENCRYPT_X509_VNC) => "VeNCrypt X509Vnc".into(),
        (SEC_VENCRYPT, VENCRYPT_X509_PLAIN) => "VeNCrypt X509Plain".into(),
        (s, x) => format!("{s}/{x}"),
    }
}

/// Full or view-only access for a VNC password answer.
fn check_vnc_password(conn: &mut Conn, cfg: &Config) -> Result<Permissions, AuthError> {
    let full = cfg.vnc_password();
    let view = cfg.view_only_password();
    if full.is_empty() && view.is_empty() {
        return Err(AuthError::Refused("no password is set on the server".into()));
    }
    let challenge = vncauth::challenge();
    conn.send(&challenge)?;
    let answer = conn.read_n(16, T)?;
    if !full.is_empty() && vncauth::same(&answer, &vncauth::response(&full, &challenge)) {
        return Ok(Permissions::default());
    }
    if !view.is_empty() && vncauth::same(&answer, &vncauth::response(&view, &challenge)) {
        return Ok(Permissions::view_only());
    }
    Err(AuthError::Failed("wrong password".into()))
}

fn check_user(cfg: &Config, user: &str, password: &str) -> Result<Permissions, AuthError> {
    cfg.check_user(user, password).ok_or_else(|| AuthError::Failed(format!("wrong user name or password ({user})")))
}

fn read_plain_credentials(conn: &mut Conn) -> Result<(String, String), AuthError> {
    let ulen = conn.read_u32(T)? as usize;
    let plen = conn.read_u32(T)? as usize;
    if ulen > 4096 || plen > 4096 {
        return Err(AuthError::Refused("credentials too long".into()));
    }
    let u = conn.read_n(ulen, T)?;
    let p = conn.read_n(plen, T)?;
    Ok((String::from_utf8_lossy(&u).into_owned(), String::from_utf8_lossy(&p).into_owned()))
}

pub fn send_result(conn: &mut Conn, minor: u8, error: Option<&str>) -> io::Result<()> {
    let mut out = Vec::new();
    match error {
        None => out.u32(0),
        Some(reason) => {
            out.u32(1);
            if minor >= 8 {
                out.u32(reason.len() as u32);
                out.extend_from_slice(reason.as_bytes());
            }
        }
    }
    conn.send(&out)
}

fn capability(out: &mut Vec<u8>, code: i32, vendor: &[u8; 4], name: &[u8; 8]) {
    out.i32(code);
    out.extend_from_slice(vendor);
    out.extend_from_slice(name);
}

/// Runs the security handshake after the version exchange. On failure SecurityResult is sent here;
/// on success it is due when the second value is true (the caller may still refuse the client).
pub fn negotiate(conn: &mut Conn, minor: u8, cfg: &Config, id: &Identity) -> Result<(AuthResult, bool), AuthError> {
    match run(conn, minor, cfg, id) {
        Ok((result, needs_result)) => Ok((result, needs_result || minor >= 8)),
        Err(AuthError::Io(e)) => Err(AuthError::Io(e)),
        Err(e) => {
            let _ = send_result(conn, minor, Some(&e.to_string()));
            Err(e)
        }
    }
}

/// Ok((result, a SecurityResult is due even on RFB 3.7)).
fn run(conn: &mut Conn, minor: u8, cfg: &Config, id: &Identity) -> Result<(AuthResult, bool), AuthError> {
    let k = kind(cfg);
    if minor < 7 {
        // RFB 3.3: the server decides; only None and the VNC password exist there.
        let sec = match k {
            Kind::None if cfg.encryption != "always" => SEC_NONE,
            Kind::Vnc if cfg.encryption != "always" && cfg.sec_vnc => SEC_VNC,
            _ => {
                let reason = "this viewer is too old for the server's security settings";
                let mut out = Vec::new();
                out.u32(0);
                out.u32(reason.len() as u32);
                out.extend_from_slice(reason.as_bytes());
                conn.send(&out)?;
                return Err(AuthError::Io(io::Error::other(reason)));
            }
        };
        let mut out = Vec::new();
        out.u32(sec as u32);
        conn.send(&out)?;
        let permissions = if sec == SEC_VNC { check_vnc_password(conn, cfg)? } else { Permissions::default() };
        return Ok((AuthResult { permissions, user: String::new(), method: method_name(sec, 0), tight: false }, sec == SEC_VNC));
    }
    let types = offered(cfg);
    if types.is_empty() {
        let reason = "no security type is enabled on the server";
        let mut out = vec![0u8];
        out.u32(reason.len() as u32);
        out.extend_from_slice(reason.as_bytes());
        conn.send(&out)?;
        return Err(AuthError::Io(io::Error::other(reason)));
    }
    let mut out = vec![types.len() as u8];
    out.extend_from_slice(&types);
    conn.send(&out)?;
    let chosen = conn.read_u8(T)?;
    if !types.contains(&chosen) {
        return Err(AuthError::Refused(format!("security type {chosen} is not offered")));
    }
    let user_mode = k == Kind::Users;
    match chosen {
        SEC_NONE => Ok((AuthResult { permissions: Permissions::default(), user: String::new(), method: method_name(chosen, 0), tight: false }, false)),
        SEC_VNC => {
            let permissions = check_vnc_password(conn, cfg)?;
            Ok((AuthResult { permissions, user: String::new(), method: method_name(chosen, 0), tight: false }, true))
        }
        SEC_TIGHT => {
            // No tunnels; one authentication capability (or none).
            let mut out = Vec::new();
            out.u32(0);
            if k == Kind::None {
                out.u32(0);
                conn.send(&out)?;
                return Ok((AuthResult { permissions: Permissions::default(), user: String::new(), method: method_name(chosen, 0), tight: true }, false));
            }
            out.u32(1);
            capability(&mut out, 2, b"STDV", b"VNCAUTH_");
            conn.send(&out)?;
            let code = conn.read_u32(T)?;
            if code != 2 {
                return Err(AuthError::Refused(format!("Tight authentication {code} is not offered")));
            }
            let permissions = check_vnc_password(conn, cfg)?;
            Ok((AuthResult { permissions, user: String::new(), method: method_name(chosen, 0), tight: true }, true))
        }
        SEC_VENCRYPT => {
            conn.send(&[0, 2])?;
            let v = conn.read_n(2, T)?;
            if v != [0, 2] {
                conn.send(&[255])?;
                return Err(AuthError::Refused("VeNCrypt version 0.2 is required".into()));
            }
            conn.send(&[0])?;
            let subs = vencrypt_subtypes(cfg);
            let mut out = vec![subs.len() as u8];
            for s in &subs {
                out.u32(*s);
            }
            conn.send(&out)?;
            let sub = conn.read_u32(T)?;
            if !subs.contains(&sub) {
                return Err(AuthError::Refused(format!("VeNCrypt sub-type {sub} is not offered")));
            }
            if matches!(sub, VENCRYPT_X509_NONE | VENCRYPT_X509_VNC | VENCRYPT_X509_PLAIN) {
                conn.send(&[1])?;
                conn.upgrade_tls(id.tls.clone())?;
            }
            let method = method_name(chosen, sub);
            match sub {
                VENCRYPT_X509_NONE => Ok((AuthResult { permissions: Permissions::default(), user: String::new(), method, tight: false }, true)),
                VENCRYPT_X509_VNC => {
                    let permissions = check_vnc_password(conn, cfg)?;
                    Ok((AuthResult { permissions, user: String::new(), method, tight: false }, true))
                }
                _ => {
                    let (user, password) = read_plain_credentials(conn)?;
                    let permissions = check_user(cfg, &user, &password)?;
                    Ok((AuthResult { permissions, user, method, tight: false }, true))
                }
            }
        }
        SEC_RA2 | SEC_RA2NE | SEC_RA2_256 | SEC_RA2NE_256 => {
            let bits256 = matches!(chosen, SEC_RA2_256 | SEC_RA2NE_256);
            let all = matches!(chosen, SEC_RA2 | SEC_RA2_256);
            let (creds, finish) = rsaaes::handshake(conn, &id.rsa, bits256, all, user_mode)?;
            // From here on the session (and the SecurityResult) is encrypted for the "all" types.
            finish(conn);
            let permissions = if user_mode {
                check_user(cfg, &creds.username, &creds.password)?
            } else {
                let full = cfg.vnc_password();
                let view = cfg.view_only_password();
                if full.is_empty() && view.is_empty() {
                    return Err(AuthError::Refused("no password is set on the server".into()));
                }
                // As with the VNC password, only the first 8 characters count.
                let cut = |s: &str| s.chars().take(8).collect::<String>();
                if !full.is_empty() && cut(&creds.password) == full {
                    Permissions::default()
                } else if !view.is_empty() && cut(&creds.password) == view {
                    Permissions::view_only()
                } else {
                    return Err(AuthError::Failed("wrong password".into()));
                }
            };
            Ok((AuthResult { permissions, user: if user_mode { creds.username } else { String::new() }, method: method_name(chosen, 0), tight: false }, true))
        }
        _ => Err(AuthError::Refused("unknown security type".into())),
    }
}

/// The Tight capability lists sent after ServerInit when Tight security was used.
pub fn tight_interaction_caps(file_transfer: bool) -> Vec<u8> {
    let server: Vec<(i32, &[u8; 4], &[u8; 8])> = if file_transfer {
        vec![
            (S_FILE_LIST_DATA as i32, b"TGHT", b"FTS_LSDT"),
            (S_FILE_DOWNLOAD_DATA as i32, b"TGHT", b"FTS_DNDT"),
            (S_FILE_UPLOAD_CANCEL as i32, b"TGHT", b"FTS_UPCN"),
            (S_FILE_DOWNLOAD_FAILED as i32, b"TGHT", b"FTS_DNFL"),
            (S_FILE_ACTION_RESULT as i32, b"MYVN", b"FTS_ACRS"),
        ]
    } else {
        Vec::new()
    };
    let client: Vec<(i32, &[u8; 4], &[u8; 8])> = if file_transfer {
        vec![
            (C_FILE_LIST_REQUEST as i32, b"TGHT", b"FTC_LSRQ"),
            (C_FILE_DOWNLOAD_REQUEST as i32, b"TGHT", b"FTC_DNRQ"),
            (C_FILE_UPLOAD_REQUEST as i32, b"TGHT", b"FTC_UPRQ"),
            (C_FILE_UPLOAD_DATA as i32, b"TGHT", b"FTC_UPDT"),
            (C_FILE_DOWNLOAD_CANCEL as i32, b"TGHT", b"FTC_DNCN"),
            (C_FILE_UPLOAD_FAILED as i32, b"TGHT", b"FTC_UPFL"),
            (C_FILE_CREATE_DIR as i32, b"TGHT", b"FTC_FCDR"),
            (C_FILE_RENAME as i32, b"MYVN", b"FTC_RNRQ"),
            (C_FILE_DELETE as i32, b"MYVN", b"FTC_DLRQ"),
        ]
    } else {
        Vec::new()
    };
    let encodings: Vec<(i32, &[u8; 4], &[u8; 8])> = vec![
        (ENC_COPYRECT, b"STDV", b"COPYRECT"),
        (ENC_RRE, b"STDV", b"RRE_____"),
        (ENC_CORRE, b"STDV", b"CORRE___"),
        (ENC_HEXTILE, b"STDV", b"HEXTILE_"),
        (ENC_ZLIB, b"TRDV", b"ZLIB____"),
        (ENC_ZRLE, b"TRDV", b"ZRLE____"),
        (ENC_TIGHT, b"TGHT", b"TIGHT___"),
        (ENC_COMPRESS_LEVEL_0, b"TGHT", b"COMPRLVL"),
        (ENC_QUALITY_LEVEL_0, b"TGHT", b"JPEGQLVL"),
        (ENC_X_CURSOR, b"TGHT", b"X11CURSR"),
        (ENC_RICH_CURSOR, b"TGHT", b"RCHCURSR"),
        (ENC_POINTER_POS, b"TGHT", b"POINTPOS"),
        (ENC_LAST_RECT, b"TGHT", b"LASTRECT"),
        (ENC_DESKTOP_SIZE, b"TGHT", b"NEWFBSIZ"),
    ];
    let mut out = Vec::new();
    out.u16(server.len() as u16);
    out.u16(client.len() as u16);
    out.u16(encodings.len() as u16);
    out.u16(0);
    for (code, vendor, name) in server.iter().chain(client.iter()).chain(encodings.iter()) {
        capability(&mut out, *code, vendor, name);
    }
    out
}
