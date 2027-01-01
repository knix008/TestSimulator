//! Cryptography for digital signatures: random numbers, X.509 certificates,
//! PKCS#12 identities and CMS signatures. Pure Rust; builds for the web
//! without any JS glue (randomness comes from caller-supplied seed bytes).

pub mod der;
mod cms;
mod envelope;
mod keys;
mod pkcs12;
pub mod revocation;
mod rng;
mod tsp;
mod x509;

pub use cms::{cms_build, cms_verify};
#[cfg(test)]
pub use cms::cms_sign;
pub use pkcs12::{p12_read, p12_write};
pub use envelope::{can_seal, seal, unseal};
pub use keys::PrivKey;
pub use rng::Rng;
pub use tsp::{certs_from_file, check_chain, ts_check, ts_request, ts_respond, ts_token, ChainCheck};
pub use x509::{cert_info, create_cert_typed, CertInfo};
#[cfg(test)]
pub use x509::create_self_signed;
#[cfg(test)]
pub use x509::cert_signed_by;

use rsa::{BigUint, Pkcs1v15Sign, Pss, RsaPublicKey};
use sha1::Sha1;
use sha2::{Digest, Sha224, Sha256, Sha384, Sha512};

/// A signer's certificate, its chain (issuers, nearest first) and private key.
#[derive(Clone)]
pub struct Identity {
    /// Signer certificate, DER.
    pub cert: Vec<u8>,
    /// Other certificates, DER.
    pub chain: Vec<Vec<u8>>,
    pub key: PrivKey,
}

impl std::fmt::Debug for Identity {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Identity").field("cert_len", &self.cert.len()).field("chain", &self.chain.len()).finish()
    }
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

pub fn sha1(data: &[u8]) -> [u8; 20] {
    Sha1::digest(data).into()
}

// ---------------------------------------------------------------- OIDs

pub(crate) mod oids {
    pub const RSA: &str = "1.2.840.113549.1.1.1";
    pub const RSA_PSS: &str = "1.2.840.113549.1.1.10";
    pub const MGF1: &str = "1.2.840.113549.1.1.8";
    pub const SHA1_RSA: &str = "1.2.840.113549.1.1.5";
    pub const SHA256_RSA: &str = "1.2.840.113549.1.1.11";
    pub const SHA384_RSA: &str = "1.2.840.113549.1.1.12";
    pub const SHA512_RSA: &str = "1.2.840.113549.1.1.13";
    pub const SHA224_RSA: &str = "1.2.840.113549.1.1.14";
    pub const SHA1: &str = "1.3.14.3.2.26";
    pub const SHA256: &str = "2.16.840.1.101.3.4.2.1";
    pub const SHA384: &str = "2.16.840.1.101.3.4.2.2";
    pub const SHA512: &str = "2.16.840.1.101.3.4.2.3";
    pub const SHA224: &str = "2.16.840.1.101.3.4.2.4";
    pub const EC_PUBLIC_KEY: &str = "1.2.840.10045.2.1";

    pub const DATA: &str = "1.2.840.113549.1.7.1";
    pub const SIGNED_DATA: &str = "1.2.840.113549.1.7.2";
    pub const ENCRYPTED_DATA: &str = "1.2.840.113549.1.7.6";

    pub const CN: &str = "2.5.4.3";
    pub const O: &str = "2.5.4.10";
    pub const OU: &str = "2.5.4.11";
    pub const EMAIL: &str = "1.2.840.113549.1.9.1";
}

// ---------------------------------------------------------------- hashes

/// Digest algorithms understood when verifying.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Hash {
    Sha1,
    Sha224,
    Sha256,
    Sha384,
    Sha512,
}

impl Hash {
    pub fn from_oid(oid: &str) -> Option<Hash> {
        Some(match oid {
            oids::SHA1 | oids::SHA1_RSA => Hash::Sha1,
            oids::SHA224 | oids::SHA224_RSA => Hash::Sha224,
            oids::SHA256 | oids::SHA256_RSA => Hash::Sha256,
            oids::SHA384 | oids::SHA384_RSA => Hash::Sha384,
            oids::SHA512 | oids::SHA512_RSA => Hash::Sha512,
            _ => return None,
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Hash::Sha1 => "SHA-1",
            Hash::Sha224 => "SHA-224",
            Hash::Sha256 => "SHA-256",
            Hash::Sha384 => "SHA-384",
            Hash::Sha512 => "SHA-512",
        }
    }

    pub fn digest(self, parts: &[&[u8]]) -> Vec<u8> {
        fn run<D: Digest>(parts: &[&[u8]]) -> Vec<u8> {
            let mut d = D::new();
            for p in parts {
                d.update(p);
            }
            d.finalize().to_vec()
        }
        match self {
            Hash::Sha1 => run::<Sha1>(parts),
            Hash::Sha224 => run::<Sha224>(parts),
            Hash::Sha256 => run::<Sha256>(parts),
            Hash::Sha384 => run::<Sha384>(parts),
            Hash::Sha512 => run::<Sha512>(parts),
        }
    }

    fn pkcs1(self) -> Pkcs1v15Sign {
        match self {
            Hash::Sha1 => Pkcs1v15Sign::new::<Sha1>(),
            Hash::Sha224 => Pkcs1v15Sign::new::<Sha224>(),
            Hash::Sha256 => Pkcs1v15Sign::new::<Sha256>(),
            Hash::Sha384 => Pkcs1v15Sign::new::<Sha384>(),
            Hash::Sha512 => Pkcs1v15Sign::new::<Sha512>(),
        }
    }

    fn pss(self, salt: usize) -> Pss {
        match self {
            Hash::Sha1 => Pss::new_with_salt::<Sha1>(salt),
            Hash::Sha224 => Pss::new_with_salt::<Sha224>(salt),
            Hash::Sha256 => Pss::new_with_salt::<Sha256>(salt),
            Hash::Sha384 => Pss::new_with_salt::<Sha384>(salt),
            Hash::Sha512 => Pss::new_with_salt::<Sha512>(salt),
        }
    }
}

// ---------------------------------------------------------------- keys and signatures

/// RSA public key from a SubjectPublicKeyInfo element. `Err` names a non-RSA key.
pub(crate) fn spki_rsa(spki: &der::Tlv) -> Result<RsaPublicKey, String> {
    let mut r = spki.reader();
    let alg = r.expect(der::SEQUENCE)?;
    let alg_oid = alg.reader().expect(der::OID)?.oid()?;
    if alg_oid != oids::RSA && alg_oid != oids::RSA_PSS {
        return Err("unsupported algorithm".into());
    }
    let bits = r.expect(der::BIT_STRING)?.bits()?;
    let key = der::parse_one(bits)?.expect(der::SEQUENCE)?;
    let mut k = key.reader();
    let n = k.expect(der::INTEGER)?.uint_bytes()?;
    let e = k.expect(der::INTEGER)?.uint_bytes()?;
    RsaPublicKey::new(BigUint::from_bytes_be(n), BigUint::from_bytes_be(e)).map_err(|e| format!("RSA key: {e}"))
}

/// Key size in bits of a SubjectPublicKeyInfo (RSA modulus or a known EC curve).
pub(crate) fn spki_bits(spki: &der::Tlv) -> usize {
    use rsa::traits::PublicKeyParts;
    if let Ok(k) = spki_rsa(spki) {
        return k.n().bits();
    }
    let mut r = spki.reader();
    let Ok(alg) = r.expect(der::SEQUENCE) else { return 0 };
    let mut a = alg.reader();
    let Ok(Ok(oid)) = a.next().map(|t| t.oid()) else { return 0 };
    if oid == oids::EC_PUBLIC_KEY {
        return match a.next().and_then(|t| t.oid()).as_deref() {
            Ok("1.2.840.10045.3.1.7") => 256,
            Ok("1.3.132.0.34") => 384,
            Ok("1.3.132.0.35") => 521,
            Ok("1.3.132.0.10") => 256,
            _ => 0,
        };
    }
    0
}

/// Verifies `sig` over data whose digest (with `digest_hash`) is `hashed`.
/// `sig_alg` is the signature AlgorithmIdentifier; for plain rsaEncryption the
/// digest algorithm comes from `digest_hash`.
pub(crate) fn verify_signature(
    key: &RsaPublicKey,
    sig_alg: &der::Tlv,
    digest_hash: Hash,
    data: &[&[u8]],
    sig: &[u8],
) -> Result<bool, String> {
    let mut r = sig_alg.reader();
    let oid = r.expect(der::OID)?.oid()?;
    match oid.as_str() {
        oids::RSA => {
            let hashed = digest_hash.digest(data);
            Ok(key.verify(digest_hash.pkcs1(), &hashed, sig).is_ok())
        }
        oids::RSA_PSS => {
            let (h, salt) = pss_params(r.next().ok())?;
            let hashed = h.digest(data);
            Ok(key.verify(h.pss(salt), &hashed, sig).is_ok())
        }
        o => match Hash::from_oid(o) {
            Some(h) if o.starts_with("1.2.840.113549.1.1.") => {
                let hashed = h.digest(data);
                Ok(key.verify(h.pkcs1(), &hashed, sig).is_ok())
            }
            _ => Err("unsupported algorithm".into()),
        },
    }
}

/// Hash and salt length of RSASSA-PSS parameters (defaults: SHA-1, salt 20).
fn pss_params(params: Option<der::Tlv>) -> Result<(Hash, usize), String> {
    let mut hash = Hash::Sha1;
    let mut salt = 20usize;
    if let Some(p) = params.filter(|p| p.tag == der::SEQUENCE) {
        let mut r = p.reader();
        while !r.is_empty() {
            let f = r.next()?;
            match f.tag {
                0xA0 => {
                    let alg = f.reader().expect(der::SEQUENCE)?;
                    let o = alg.reader().expect(der::OID)?.oid()?;
                    hash = Hash::from_oid(&o).ok_or("unsupported algorithm")?;
                }
                0xA1 => {
                    let alg = f.reader().expect(der::SEQUENCE)?;
                    let mut ar = alg.reader();
                    if ar.expect(der::OID)?.oid()? != oids::MGF1 {
                        return Err("unsupported algorithm".into());
                    }
                    let inner = ar.expect(der::SEQUENCE)?;
                    let o = inner.reader().expect(der::OID)?.oid()?;
                    if Hash::from_oid(&o) != Some(hash) {
                        return Err("unsupported algorithm".into());
                    }
                }
                0xA2 => salt = f.reader().expect(der::INTEGER)?.small_uint()? as usize,
                _ => {}
            }
        }
    }
    Ok((hash, salt))
}

/// A public key that can check signatures.
pub(crate) enum PubKey {
    Rsa(RsaPublicKey),
    P256(p256::ecdsa::VerifyingKey),
    P384(p384::ecdsa::VerifyingKey),
}

impl PubKey {
    /// The modulus, or the point of the curve.
    pub(crate) fn bytes(&self) -> Vec<u8> {
        use rsa::traits::PublicKeyParts;
        match self {
            PubKey::Rsa(k) => k.n().to_bytes_be(),
            PubKey::P256(k) => k.to_encoded_point(false).as_bytes().to_vec(),
            PubKey::P384(k) => k.to_encoded_point(false).as_bytes().to_vec(),
        }
    }
}

const ECDSA_SHA1: &str = "1.2.840.10045.4.1";
const ECDSA_SHA224: &str = "1.2.840.10045.4.3.1";
const ECDSA_SHA256: &str = "1.2.840.10045.4.3.2";
const ECDSA_SHA384: &str = "1.2.840.10045.4.3.3";
const ECDSA_SHA512: &str = "1.2.840.10045.4.3.4";

/// The key of a SubjectPublicKeyInfo (RSA, or EC on P-256 / P-384).
pub(crate) fn spki_key(spki: &der::Tlv) -> Result<PubKey, String> {
    if let Ok(k) = spki_rsa(spki) {
        return Ok(PubKey::Rsa(k));
    }
    let mut r = spki.reader();
    let alg = r.expect(der::SEQUENCE)?;
    let mut a = alg.reader();
    if a.expect(der::OID)?.oid()? != oids::EC_PUBLIC_KEY {
        return Err("unsupported algorithm".into());
    }
    let curve = a.expect(der::OID)?.oid()?;
    let point = r.expect(der::BIT_STRING)?.bits()?;
    match curve.as_str() {
        "1.2.840.10045.3.1.7" => p256::ecdsa::VerifyingKey::from_sec1_bytes(point).map(PubKey::P256).map_err(|e| e.to_string()),
        "1.3.132.0.34" => p384::ecdsa::VerifyingKey::from_sec1_bytes(point).map(PubKey::P384).map_err(|e| e.to_string()),
        _ => Err("unsupported curve".into()),
    }
}

/// Checks `sig` over `data` with any supported key. For plain key algorithm identifiers (RSA, EC) the
/// digest is `digest_hash`.
pub(crate) fn verify_any(key: &PubKey, sig_alg: &der::Tlv, digest_hash: Hash, data: &[&[u8]], sig: &[u8]) -> Result<bool, String> {
    use p256::ecdsa::signature::hazmat::PrehashVerifier;
    match key {
        PubKey::Rsa(k) => verify_signature(k, sig_alg, digest_hash, data, sig),
        _ => {
            let oid = sig_alg.reader().expect(der::OID)?.oid()?;
            let h = match oid.as_str() {
                ECDSA_SHA1 => Hash::Sha1,
                ECDSA_SHA224 => Hash::Sha224,
                ECDSA_SHA256 => Hash::Sha256,
                ECDSA_SHA384 => Hash::Sha384,
                ECDSA_SHA512 => Hash::Sha512,
                oids::EC_PUBLIC_KEY => digest_hash,
                _ => return Err("unsupported algorithm".into()),
            };
            let hashed = h.digest(data);
            Ok(match key {
                PubKey::P256(k) => p256::ecdsa::Signature::from_der(sig).is_ok_and(|s| k.verify_prehash(&hashed, &s).is_ok()),
                PubKey::P384(k) => p384::ecdsa::Signature::from_der(sig).is_ok_and(|s| k.verify_prehash(&hashed, &s).is_ok()),
                PubKey::Rsa(_) => false,
            })
        }
    }
}

/// Upper-case hex of bytes.
pub(crate) fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{:02X}", x)).collect()
}

#[cfg(test)]
mod tests;
