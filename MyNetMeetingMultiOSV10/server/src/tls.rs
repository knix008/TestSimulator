//! The server's certificate: made once (self-signed) and kept in the data folder, or one the
//! administrator imported (cert.pem and key.pem, e.g. from a certificate authority). Clients pin it by
//! its SHA-256 fingerprint, which the server prints and its window shows.

use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::Arc;

pub struct Identity {
    pub config: Arc<rustls::ServerConfig>,
    /// "AB:CD:…" (32 bytes).
    pub fingerprint: String,
}

pub fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

fn make(chain: Vec<CertificateDer<'static>>, key: PrivateKeyDer<'static>) -> Result<Identity, String> {
    let first = chain.first().ok_or("cert.none")?;
    let fp = fingerprint(first.as_ref());
    // The ring provider (no post-quantum key exchange): small, and what every client here speaks.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .map_err(|e| format!("cert.mismatch: {e}"))?;
    Ok(Identity { config: Arc::new(config), fingerprint: fp })
}

/// An imported certificate is in use (not the one the server made).
pub fn is_custom(dir: &Path) -> bool {
    dir.join("cert.pem").exists() && dir.join("key.pem").exists()
}

fn from_pem(cert: &[u8], key: &[u8]) -> Result<Identity, String> {
    let chain: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(cert).collect::<Result<_, _>>().map_err(|_| "cert.badCertificate".to_string())?;
    if chain.is_empty() {
        return Err("cert.badCertificate".into());
    }
    let key = PrivateKeyDer::from_pem_slice(key).map_err(|_| "cert.badKey".to_string())?;
    make(chain, key)
}

/// The imported certificate, or cert.der and key.der from `dir`, or new ones made now.
pub fn load_or_create(dir: &Path, host_name: &str) -> Result<Identity, String> {
    if is_custom(dir) {
        if let (Ok(c), Ok(k)) = (std::fs::read(dir.join("cert.pem")), std::fs::read(dir.join("key.pem"))) {
            if let Ok(id) = from_pem(&c, &k) {
                return Ok(id);
            }
        }
    }
    let cert_path = dir.join("cert.der");
    let key_path = dir.join("key.der");
    let (cert, key) = match (std::fs::read(&cert_path), std::fs::read(&key_path)) {
        (Ok(c), Ok(k)) if !c.is_empty() && !k.is_empty() => (c, k),
        _ => {
            let mut names = vec!["localhost".to_string()];
            if !host_name.is_empty() && host_name != "localhost" {
                names.push(host_name.to_string());
            }
            let made = rcgen::generate_simple_self_signed(names).map_err(|e| e.to_string())?;
            let cert = made.cert.der().to_vec();
            let key = made.key_pair.serialize_der();
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            std::fs::write(&cert_path, &cert).map_err(|e| e.to_string())?;
            std::fs::write(&key_path, &key).map_err(|e| e.to_string())?;
            (cert, key)
        }
    };
    make(vec![CertificateDer::from(cert)], PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)))
}

/// A new self-signed certificate (an imported one is dropped). Clients must accept the new fingerprint.
pub fn regenerate(dir: &Path, host_name: &str) -> Result<Identity, String> {
    for f in ["cert.der", "key.der", "cert.pem", "key.pem"] {
        let _ = std::fs::remove_file(dir.join(f));
    }
    load_or_create(dir, host_name)
}

/// A certificate (with its chain) and its private key in PEM: checked, then kept for every start.
pub fn import(dir: &Path, cert_pem: &str, key_pem: &str) -> Result<Identity, String> {
    let id = from_pem(cert_pem.as_bytes(), key_pem.as_bytes())?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("cert.pem"), cert_pem).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("key.pem"), key_pem).map_err(|e| e.to_string())?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn made_once_and_kept() {
        let dir = std::env::temp_dir().join(format!("mymeet-tls-{}", std::process::id()));
        let a = load_or_create(&dir, "test-host").unwrap();
        let b = load_or_create(&dir, "test-host").unwrap();
        assert_eq!(a.fingerprint, b.fingerprint);
        assert_eq!(a.fingerprint.len(), 32 * 3 - 1);
        let c = regenerate(&dir, "test-host").unwrap();
        assert_ne!(a.fingerprint, c.fingerprint);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_imported_certificate_is_used_and_a_wrong_key_refused() {
        let dir = std::env::temp_dir().join(format!("mymeet-tls-import-{}", std::process::id()));
        let made = rcgen::generate_simple_self_signed(vec!["meet.example.org".to_string()]).unwrap();
        let other = rcgen::generate_simple_self_signed(vec!["other".to_string()]).unwrap();
        assert!(import(&dir, &made.cert.pem(), &other.key_pair.serialize_pem()).is_err(), "a key of another certificate");
        assert!(import(&dir, "not a certificate", &made.key_pair.serialize_pem()).is_err());
        let id = import(&dir, &made.cert.pem(), &made.key_pair.serialize_pem()).unwrap();
        assert_eq!(id.fingerprint, fingerprint(made.cert.der()));
        assert!(is_custom(&dir));
        assert_eq!(load_or_create(&dir, "x").unwrap().fingerprint, id.fingerprint);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
