//! The server's identity: a self-signed TLS certificate (VeNCrypt, HTTPS) and an RSA key (RSA-AES),
//! made once and kept in the configuration folder, with fingerprints and a catchphrase a viewer's
//! user can compare to know they reached this computer.

use rsa::pkcs8::{DecodePrivateKey, EncodePrivateKey, LineEnding};
use rsa::traits::PublicKeyParts;
use rsa::RsaPrivateKey;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::Arc;

pub struct Identity {
    pub tls: Arc<rustls::ServerConfig>,
    pub cert_der: Vec<u8>,
    pub rsa: RsaPrivateKey,
}

const WORDS: [&str; 64] = [
    "amber", "apple", "arrow", "aspen", "basil", "beach", "berry", "birch", "bloom", "brook", "cedar", "cliff", "cloud", "coral", "crane", "delta",
    "dune", "eagle", "ember", "fern", "field", "flint", "frost", "grove", "harbor", "hazel", "heron", "honey", "iris", "ivory", "jade", "lake",
    "lemon", "lotus", "maple", "meadow", "mint", "moon", "moss", "night", "ocean", "olive", "orbit", "pearl", "pine", "plum", "polar", "quartz",
    "raven", "reef", "river", "robin", "sage", "shore", "sky", "slate", "solar", "spruce", "stone", "storm", "tide", "tulip", "velvet", "willow",
];

/// Six words from a fingerprint: easier to compare by phone than hexadecimal.
pub fn catchphrase(digest: &[u8]) -> String {
    digest.iter().take(6).map(|b| WORDS[(*b as usize) % 64]).collect::<Vec<_>>().join(" ")
}

pub fn colon_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

impl Identity {
    pub fn load_or_create(dir: &Path) -> Result<Identity, String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let cert_path = dir.join("server-cert.pem");
        let key_path = dir.join("server-key.pem");
        let rsa_path = dir.join("server-rsa.pem");
        if !cert_path.exists() || !key_path.exists() {
            let host = crate::system::host_name();
            let mut names = vec!["localhost".to_string()];
            if !host.is_empty() {
                names.push(host);
            }
            let made = rcgen::generate_simple_self_signed(names).map_err(|e| e.to_string())?;
            std::fs::write(&cert_path, made.cert.pem()).map_err(|e| e.to_string())?;
            std::fs::write(&key_path, made.key_pair.serialize_pem()).map_err(|e| e.to_string())?;
        }
        let rsa = match std::fs::read_to_string(&rsa_path).ok().and_then(|pem| RsaPrivateKey::from_pkcs8_pem(&pem).ok()) {
            Some(key) => key,
            None => {
                let key = RsaPrivateKey::new(&mut rand::thread_rng(), 2048).map_err(|e| e.to_string())?;
                let pem = key.to_pkcs8_pem(LineEnding::LF).map_err(|e| e.to_string())?;
                std::fs::write(&rsa_path, pem.as_bytes()).map_err(|e| e.to_string())?;
                key
            }
        };
        let (tls, cert_der) = tls_config(&std::fs::read(&cert_path).map_err(|e| e.to_string())?, &std::fs::read(&key_path).map_err(|e| e.to_string())?)?;
        Ok(Identity { tls, cert_der, rsa })
    }

    /// A throw-away identity (tests): a fresh certificate and a small RSA key, nothing written.
    pub fn ephemeral() -> Identity {
        let made = rcgen::generate_simple_self_signed(vec!["localhost".to_string()]).expect("certificate");
        let (tls, cert_der) = tls_config(made.cert.pem().as_bytes(), made.key_pair.serialize_pem().as_bytes()).expect("tls");
        let rsa = RsaPrivateKey::new(&mut rand::thread_rng(), 1024).expect("rsa");
        Identity { tls, cert_der, rsa }
    }

    pub fn cert_fingerprint(&self) -> String {
        colon_hex(&Sha256::digest(&self.cert_der))
    }
    pub fn rsa_digest(&self) -> Vec<u8> {
        let mut h = Sha256::new();
        h.update(self.rsa.n().to_bytes_be());
        h.update(self.rsa.e().to_bytes_be());
        h.finalize().to_vec()
    }
    pub fn rsa_fingerprint(&self) -> String {
        colon_hex(&self.rsa_digest()[..16])
    }
    pub fn catchphrase(&self) -> String {
        catchphrase(&self.rsa_digest())
    }
}

pub fn tls_config(cert_pem: &[u8], key_pem: &[u8]) -> Result<(Arc<rustls::ServerConfig>, Vec<u8>), String> {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(cert_pem).collect::<Result<_, _>>().map_err(|e| format!("{e:?}"))?;
    let key = PrivateKeyDer::from_pem_slice(key_pem).map_err(|e| format!("{e:?}"))?;
    let der = certs.first().map(|c| c.as_ref().to_vec()).unwrap_or_default();
    // The ring provider: no C toolchain extras needed on any OS (post-quantum key exchange is not needed here).
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| e.to_string())?;
    Ok((Arc::new(config), der))
}
