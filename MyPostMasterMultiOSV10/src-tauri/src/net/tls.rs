//! TLS with rustls (ring): trust (webpki roots + the system store + extra CA files), "verify off" that still
//! reports why the certificate would have failed, client certificates (PEM or PKCS#12), version limits, SNI, ALPN,
//! and the certificate summary the page shows.

use super::util::{err, hex_upper, NetError, NetResult};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::WebPkiServerVerifier;
use rustls::crypto::CryptoProvider;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Deserialize, Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ClientCert {
    pub cert_path: Option<String>,
    pub key_path: Option<String>,
    pub pfx_path: Option<String>,
    pub passphrase: Option<String>,
}

#[derive(Deserialize, Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TlsOptions {
    pub verify_tls: Option<bool>,
    pub ca_cert_paths: Option<Vec<String>>,
    pub client_cert: Option<ClientCert>,
    pub tls_min_version: Option<String>,
    pub tls_max_version: Option<String>,
    pub server_name: Option<String>,
    pub alpn: Option<Vec<String>>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PeerCertificate {
    pub subject: String,
    pub issuer: String,
    pub valid_from: String,
    pub valid_to: String,
    pub serial_number: String,
    pub fingerprint256: String,
    pub subject_alt_names: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TlsInfo {
    pub protocol: String,
    pub cipher: String,
    pub alpn: Option<String>,
    pub peer_certificate: Option<PeerCertificate>,
    pub authorized: bool,
    pub authorization_error: Option<String>,
}

fn provider() -> Arc<CryptoProvider> {
    static P: OnceLock<Arc<CryptoProvider>> = OnceLock::new();
    P.get_or_init(|| Arc::new(rustls::crypto::ring::default_provider())).clone()
}

/// The public web roots plus whatever the operating system trusts (corporate CAs).
fn base_roots() -> &'static RootCertStore {
    static ROOTS: OnceLock<RootCertStore> = OnceLock::new();
    ROOTS.get_or_init(|| {
        let mut roots = RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let native = rustls_native_certs::load_native_certs();
        roots.add_parsable_certificates(native.certs);
        roots
    })
}

/// Describes a certificate verification failure for people.
pub fn describe_cert_error(e: &rustls::Error) -> String {
    use rustls::CertificateError as C;
    match e {
        rustls::Error::InvalidCertificate(c) => match c {
            C::UnknownIssuer => "self-signed certificate or unknown issuer (not trusted)".into(),
            C::Expired | C::ExpiredContext { .. } => "certificate has expired".into(),
            C::NotValidYet | C::NotValidYetContext { .. } => "certificate is not yet valid".into(),
            C::Revoked => "certificate has been revoked".into(),
            C::NotValidForName => "certificate is not valid for this host name".into(),
            C::NotValidForNameContext { expected, presented } => {
                format!("certificate is not valid for {expected:?} (it names {})", presented.join(", "))
            }
            C::BadSignature => "certificate signature is invalid".into(),
            C::BadEncoding => "certificate is malformed".into(),
            C::InvalidPurpose | C::InvalidPurposeContext { .. } => "certificate is not for TLS servers".into(),
            other => format!("certificate rejected: {other:?}"),
        },
        other => other.to_string(),
    }
}

/// rustls error → engine error (ECERT for certificate problems, ETLS otherwise).
pub fn tls_error(e: &rustls::Error) -> NetError {
    use rustls::AlertDescription as A;
    match e {
        rustls::Error::InvalidCertificate(_) => err("ECERT", describe_cert_error(e)),
        rustls::Error::AlertReceived(a) => match a {
            A::CertificateRequired => err("ECERT", "the server requires a client certificate"),
            A::BadCertificate | A::UnsupportedCertificate | A::CertificateUnknown | A::UnknownCA | A::CertificateExpired | A::CertificateRevoked => {
                err("ECERT", format!("the server rejected the certificate ({a:?})"))
            }
            A::ProtocolVersion => err("ETLS", "the server does not support the allowed TLS versions"),
            A::HandshakeFailure => err("ETLS", "TLS handshake failure (no common cipher, version or certificate)"),
            other => err("ETLS", format!("TLS alert from the server: {other:?}")),
        },
        rustls::Error::NoCertificatesPresented => err("ECERT", "the server presented no certificate"),
        other => err("ETLS", other.to_string()),
    }
}

#[derive(Debug)]
struct Verifier {
    inner: Arc<WebPkiServerVerifier>,
    verify: bool,
    error: Arc<Mutex<Option<String>>>,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for Verifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        match self.inner.verify_server_cert(end_entity, intermediates, server_name, ocsp, now) {
            Ok(v) => Ok(v),
            Err(e) => {
                if let Ok(mut slot) = self.error.lock() {
                    *slot = Some(describe_cert_error(&e));
                }
                if self.verify {
                    Err(e)
                } else {
                    Ok(ServerCertVerified::assertion())
                }
            }
        }
    }

    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// A client configuration for one connection plus where its verification result lands.
pub struct TlsSetup {
    pub config: Arc<ClientConfig>,
    pub server_name: ServerName<'static>,
    pub auth_error: Arc<Mutex<Option<String>>>,
}

fn read_file(path: &str, what: &str) -> NetResult<Vec<u8>> {
    std::fs::read(path).map_err(|e| err("EIO", format!("cannot read {what} {path}: {e}")))
}

fn load_certs_pem(path: &str, what: &str) -> NetResult<Vec<CertificateDer<'static>>> {
    let data = read_file(path, what)?;
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(&data).filter_map(|c| c.ok()).collect();
    if !certs.is_empty() {
        return Ok(certs);
    }
    // A DER file (.cer/.crt exported from Windows).
    if data.first() == Some(&0x30) {
        return Ok(vec![CertificateDer::from(data)]);
    }
    Err(err("ECERT", format!("no certificate found in {what} {path}")))
}

fn version_rank(v: &Option<String>) -> Option<u8> {
    v.as_deref().map(|s| match s.trim() {
        "1.3" | "TLSv1.3" => 3,
        _ => 2, // '1.0' / '1.1' are not supported by rustls: treated as 1.2.
    })
}

fn client_identity(cc: &ClientCert) -> NetResult<Option<(Vec<CertificateDer<'static>>, PrivateKeyDer<'static>)>> {
    if let Some(pfx) = cc.pfx_path.as_deref().filter(|p| !p.is_empty()) {
        let data = read_file(pfx, "PKCS#12 file")?;
        let store = p12_keystore::KeyStore::from_pkcs12(&data, cc.passphrase.as_deref().unwrap_or(""))
            .map_err(|e| err("ECERT", format!("cannot open PKCS#12 file {pfx} (wrong passphrase?): {e}")))?;
        let (_, chain) = store.private_key_chain().ok_or_else(|| err("ECERT", format!("no private key in {pfx}")))?;
        let certs: Vec<CertificateDer<'static>> = chain.chain().iter().map(|c| CertificateDer::from(c.as_der().to_vec())).collect();
        if certs.is_empty() {
            return Err(err("ECERT", format!("no certificate in {pfx}")));
        }
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(chain.key().to_vec()));
        return Ok(Some((certs, key)));
    }
    let (Some(cert), Some(key)) = (cc.cert_path.as_deref().filter(|p| !p.is_empty()), cc.key_path.as_deref().filter(|p| !p.is_empty())) else {
        return Ok(None);
    };
    let certs = load_certs_pem(cert, "client certificate")?;
    let key_data = read_file(key, "private key")?;
    let key = PrivateKeyDer::from_pem_slice(&key_data)
        .or_else(|e| if key_data.first() == Some(&0x30) { Ok(PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key_data.clone()))) } else { Err(e) })
        .map_err(|e| err("ECERT", format!("no usable private key in {key} (PKCS#8, PKCS#1 or SEC1 PEM; encrypted keys are not supported): {e:?}")))?;
    Ok(Some((certs, key)))
}

/// Builds the client configuration. `host` is the URL host (SNI unless overridden), `alpn` the protocols to offer.
pub fn setup(opts: &TlsOptions, host: &str, alpn: &[&str]) -> NetResult<TlsSetup> {
    let provider = provider();
    let min = version_rank(&opts.tls_min_version).unwrap_or(2);
    let max = version_rank(&opts.tls_max_version).unwrap_or(3);
    if min > max {
        return Err(err("EINVAL", "TLS minimum version is above the maximum"));
    }
    let mut versions: Vec<&'static rustls::SupportedProtocolVersion> = Vec::new();
    if min <= 2 {
        versions.push(&rustls::version::TLS12);
    }
    if max >= 3 {
        versions.push(&rustls::version::TLS13);
    }
    let mut roots = base_roots().clone();
    for path in opts.ca_cert_paths.iter().flatten().filter(|p| !p.is_empty()) {
        for cert in load_certs_pem(path, "CA certificate")? {
            roots.add(cert).map_err(|e| err("ECERT", format!("bad CA certificate in {path}: {e}")))?;
        }
    }
    let inner = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider.clone())
        .build()
        .map_err(|e| err("ETLS", format!("cannot build the certificate verifier: {e}")))?;
    let verify = opts.verify_tls.unwrap_or(true);
    let auth_error = Arc::new(Mutex::new(None));
    let verifier = Arc::new(Verifier { inner, verify, error: auth_error.clone(), provider: provider.clone() });
    let builder = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&versions)
        .map_err(|e| err("ETLS", e.to_string()))?
        .dangerous()
        .with_custom_certificate_verifier(verifier);
    let mut config = match opts.client_cert.as_ref().map(client_identity).transpose()?.flatten() {
        Some((certs, key)) => builder.with_client_auth_cert(certs, key).map_err(|e| err("ECERT", format!("client certificate: {e}")))?,
        None => builder.with_no_client_auth(),
    };
    config.alpn_protocols = alpn.iter().map(|p| p.as_bytes().to_vec()).collect();
    let name = opts.server_name.as_deref().filter(|s| !s.is_empty()).unwrap_or(host).trim_start_matches('[').trim_end_matches(']').to_string();
    let server_name = match ServerName::try_from(name.clone()) {
        Ok(n) => n,
        Err(_) if !verify => ServerName::try_from("localhost".to_string()).map_err(|_| err("EINVAL", "bad server name"))?,
        Err(_) => return Err(err("EINVAL", format!("not a valid TLS server name: {name}"))),
    };
    Ok(TlsSetup { config: Arc::new(config), server_name, auth_error })
}

/// The handshake summary for the page.
pub fn info(conn: &rustls::ClientConnection, auth_error: &Arc<Mutex<Option<String>>>) -> TlsInfo {
    let protocol = match conn.protocol_version() {
        Some(rustls::ProtocolVersion::TLSv1_3) => "TLSv1.3".to_string(),
        Some(rustls::ProtocolVersion::TLSv1_2) => "TLSv1.2".to_string(),
        Some(other) => format!("{other:?}"),
        None => String::new(),
    };
    let cipher = conn.negotiated_cipher_suite().map(|s| format!("{:?}", s.suite())).unwrap_or_default();
    let alpn = conn.alpn_protocol().map(|p| String::from_utf8_lossy(p).into_owned());
    let peer_certificate = conn.peer_certificates().and_then(|c| c.first()).and_then(|c| cert_summary(c.as_ref()));
    let authorization_error = auth_error.lock().ok().and_then(|e| e.clone());
    TlsInfo { protocol, cipher, alpn, peer_certificate, authorized: authorization_error.is_none(), authorization_error }
}

/// Subject, issuer, validity, serial, SHA-256 fingerprint and alternative names of a DER certificate.
pub fn cert_summary(der: &[u8]) -> Option<PeerCertificate> {
    use x509_parser::prelude::*;
    let (_, cert) = X509Certificate::from_der(der).ok()?;
    let fmt_time = |t: &ASN1Time| t.to_rfc2822().unwrap_or_else(|_| t.to_string());
    let mut sans = Vec::new();
    if let Ok(Some(ext)) = cert.subject_alternative_name() {
        for name in &ext.value.general_names {
            match name {
                GeneralName::DNSName(d) => sans.push(format!("DNS:{d}")),
                GeneralName::IPAddress(b) => {
                    let ip = match b.len() {
                        4 => std::net::IpAddr::from(<[u8; 4]>::try_from(*b).ok()?).to_string(),
                        16 => std::net::IpAddr::from(<[u8; 16]>::try_from(*b).ok()?).to_string(),
                        _ => hex_upper(b, ":"),
                    };
                    sans.push(format!("IP Address:{ip}"));
                }
                GeneralName::RFC822Name(m) => sans.push(format!("email:{m}")),
                GeneralName::URI(u) => sans.push(format!("URI:{u}")),
                _ => {}
            }
        }
    }
    let digest = ring::digest::digest(&ring::digest::SHA256, der);
    Some(PeerCertificate {
        subject: cert.subject().to_string(),
        issuer: cert.issuer().to_string(),
        valid_from: fmt_time(&cert.validity().not_before),
        valid_to: fmt_time(&cert.validity().not_after),
        serial_number: hex_upper(cert.raw_serial(), ""),
        fingerprint256: hex_upper(digest.as_ref(), ":"),
        subject_alt_names: sans,
    })
}
