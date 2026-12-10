//! TLS for VeNCrypt. VNC servers mostly use certificates they made themselves, which no authority
//! signed, so the certificate is checked the way known servers are: its fingerprint is shown the
//! first time and remembered; a different one later is a warning. The handshake's signatures are
//! still checked against the certificate, so the fingerprint really is the server's.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};

#[derive(Debug)]
pub struct Remember {
    provider: Arc<CryptoProvider>,
    pub seen: Mutex<Option<Vec<u8>>>,
}

impl ServerCertVerifier for Remember {
    fn verify_server_cert(&self, end_entity: &CertificateDer<'_>, _intermediates: &[CertificateDer<'_>], _server_name: &ServerName<'_>, _ocsp: &[u8], _now: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        *self.seen.lock().unwrap() = Some(Sha256::digest(end_entity.as_ref()).to_vec());
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// A client configuration and the slot the server certificate's SHA-256 lands in.
pub fn client_config() -> (Arc<ClientConfig>, Arc<Remember>) {
    // The ring provider: no C toolchain extras needed on any OS (post-quantum key exchange is not needed here).
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let remember = Arc::new(Remember { provider: provider.clone(), seen: Mutex::new(None) });
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("TLS versions")
        .dangerous()
        .with_custom_certificate_verifier(remember.clone())
        .with_no_client_auth();
    (Arc::new(config), remember)
}

/// The name TLS is told: the host, or "localhost" for addresses (servers rarely name theirs).
pub fn server_name(host: &str) -> ServerName<'static> {
    ServerName::try_from(host.trim_matches(['[', ']']).to_string()).unwrap_or_else(|_| ServerName::try_from("localhost".to_string()).expect("name"))
}
