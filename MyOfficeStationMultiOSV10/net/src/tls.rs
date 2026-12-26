//! Encrypted connections for our own listeners: a certificate made here, or one of the user's.
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use std::sync::{Arc, RwLock};

/// Certificate and key as PEM.
#[derive(Clone)]
pub struct Identity { pub certificate: String, pub key: String }
impl Identity {
    /// Made here, for this computer's names: good for ten years. Whoever connects has to be told to trust it.
    pub fn make() -> Result<Identity, String> {
        let mut names = vec!["localhost".to_string(), "127.0.0.1".into(), "::1".into()];
        names.extend(crate::http::addresses());
        for k in ["COMPUTERNAME", "HOSTNAME"] { if let Some(n) = std::env::var(k).ok().filter(|n| n.is_ascii() && !n.is_empty()) { names.push(n.to_lowercase()) } }
        let mut p = rcgen::CertificateParams::new(names).map_err(|e| e.to_string())?;
        p.distinguished_name = rcgen::DistinguishedName::new();
        p.distinguished_name.push(rcgen::DnType::CommonName, "MyOfficeStation");
        let year = chrono::Datelike::year(&chrono::Utc::now());
        p.not_before = rcgen::date_time_ymd(year - 1, 1, 1);
        p.not_after = rcgen::date_time_ymd(year + 10, 1, 1);
        let key = rcgen::KeyPair::generate().map_err(|e| e.to_string())?;
        Ok(Identity { certificate: p.self_signed(&key).map_err(|e| e.to_string())?.pem(), key: key.serialize_pem() })
    }
    /// Ready for listening; says when certificate and key do not belong together.
    pub fn config(&self) -> Result<Arc<ServerConfig>, String> {
        let chain = CertificateDer::pem_slice_iter(self.certificate.as_bytes()).collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
        if chain.is_empty() { return Err("no certificate".into()) }
        let key = PrivateKeyDer::from_pem_slice(self.key.as_bytes()).map_err(|e| e.to_string())?;
        // "Deprecated" for want of post-quantum keys; the other provider needs a C toolchain on every system.
        #[allow(deprecated)]
        let c = ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider())).with_safe_default_protocol_versions().map_err(|e| e.to_string())?;
        c.with_no_client_auth().with_single_cert(chain, key).map(Arc::new).map_err(|e| e.to_string())
    }
    /// SHA-256 of the certificate, as browsers show it.
    pub fn fingerprint(&self) -> String {
        use sha2::Digest;
        let Some(Ok(c)) = CertificateDer::pem_slice_iter(self.certificate.as_bytes()).next() else { return String::new() };
        sha2::Sha256::digest(&c).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
    }
}

/// How a listener takes connections; it can change while it listens.
#[derive(Clone, Default)]
pub struct Secure { pub config: Option<Arc<ServerConfig>>, /** What comes unencrypted is sent away. */ pub only: bool, /** Except what comes from this computer. */ pub near: bool }
pub type Shared = Arc<RwLock<Secure>>;
