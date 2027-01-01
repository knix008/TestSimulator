//! Private keys (RSA, and elliptic curves P-256 and P-384): signing, and opening what was sealed for them.

use super::{der, oids, Rng};
use p256::ecdsa::signature::hazmat::PrehashSigner;
use p256::elliptic_curve::sec1::ToEncodedPoint;
use rsa::{Pkcs1v15Sign, RsaPrivateKey};

pub(crate) const P256: &str = "1.2.840.10045.3.1.7";
pub(crate) const P384: &str = "1.3.132.0.34";
const ECDSA_SHA256: &str = "1.2.840.10045.4.3.2";

#[derive(Clone)]
pub enum PrivKey {
    Rsa(Box<RsaPrivateKey>),
    P256(p256::SecretKey),
    P384(p384::SecretKey),
    /// A key that never leaves where it is kept (the system's certificate store, the keychain, a token):
    /// the host signs with it.
    External(Box<External>),
}

/// Where an outside key is kept and what it is.
#[derive(Clone)]
pub struct External {
    pub store: String,
    pub handle: String,
    pub pin: String,
    pub rsa: bool,
    pub public: Vec<u8>,
}

impl PrivKey {
    /// The key of a certificate kept outside, by its store and handle.
    pub fn external(cert: &[u8], store: String, handle: String, pin: String) -> Result<PrivKey, String> {
        let c = super::x509::parse_cert(cert)?;
        let k = super::spki_key(&c.spki)?;
        Ok(PrivKey::External(Box::new(External { store, handle, pin, rsa: matches!(k, super::PubKey::Rsa(_)), public: k.bytes() })))
    }

    /// An elliptic-curve key from its number.
    pub(crate) fn ec(curve: &str, d: &[u8]) -> Result<PrivKey, String> {
        match curve {
            P256 => p256::SecretKey::from_slice(d).map(PrivKey::P256).map_err(|e| format!("EC key: {e}")),
            P384 => p384::SecretKey::from_slice(d).map(PrivKey::P384).map_err(|e| format!("EC key: {e}")),
            _ => Err("unsupported key".into()),
        }
    }

    /// A new key on a curve.
    pub(crate) fn new_ec(curve: &str, rng: &mut Rng) -> Result<PrivKey, String> {
        match curve {
            P256 => Ok(PrivKey::P256(p256::SecretKey::random(rng))),
            P384 => Ok(PrivKey::P384(p384::SecretKey::random(rng))),
            _ => Err("unsupported key".into()),
        }
    }

    /// The bytes of the public key as a certificate has them: the modulus, or the point.
    pub(crate) fn public(&self) -> Vec<u8> {
        use rsa::traits::PublicKeyParts;
        match self {
            PrivKey::Rsa(k) => k.n().to_bytes_be(),
            PrivKey::P256(k) => k.public_key().to_encoded_point(false).as_bytes().to_vec(),
            PrivKey::P384(k) => k.public_key().to_encoded_point(false).as_bytes().to_vec(),
            PrivKey::External(e) => e.public.clone(),
        }
    }

    /// Signature over `data` with SHA-256.
    pub(crate) fn sign(&self, data: &[u8]) -> Result<Vec<u8>, String> {
        let hash = super::sha256(data);
        match self {
            PrivKey::Rsa(k) => k.sign(Pkcs1v15Sign::new::<sha2::Sha256>(), &hash).map_err(|e| format!("RSA signature: {e}")),
            PrivKey::P256(k) => {
                let s: p256::ecdsa::Signature = p256::ecdsa::SigningKey::from(k).sign_prehash(&hash).map_err(|e| format!("EC signature: {e}"))?;
                Ok(s.to_der().as_bytes().to_vec())
            }
            PrivKey::P384(k) => {
                // The curve wants at least half its length: 32 bytes are enough.
                let s: p384::ecdsa::Signature = p384::ecdsa::SigningKey::from(k).sign_prehash(&hash).map_err(|e| format!("EC signature: {e}"))?;
                Ok(s.to_der().as_bytes().to_vec())
            }
            PrivKey::External(e) => {
                let sign = crate::host::key_store().ok_or("signing with this key needs the desktop app")?;
                let sig = (sign.sign)(&e.store, &e.handle, &e.pin, &hash, e.rsa)?;
                // Stores answer an elliptic-curve signature as r and s side by side: written as DER here.
                Ok(if e.rsa || sig.first() == Some(&0x30) { sig } else { ec_der(&sig) })
            }
        }
    }

    /// The name of such a signature (an AlgorithmIdentifier); `signer_info`: as a CMS signer writes it.
    pub(crate) fn sig_alg(&self, signer_info: bool) -> Vec<u8> {
        match self {
            PrivKey::Rsa(_) => der::alg(if signer_info { oids::RSA } else { oids::SHA256_RSA }, Some(&der::null())),
            PrivKey::External(e) if e.rsa => der::alg(if signer_info { oids::RSA } else { oids::SHA256_RSA }, Some(&der::null())),
            _ => der::alg(ECDSA_SHA256, None),
        }
    }

    /// The secret shared with the holder of the key of `point`.
    pub(crate) fn agree(&self, point: &[u8]) -> Result<Vec<u8>, String> {
        let bad = "the file's key cannot be read".to_string();
        match self {
            PrivKey::Rsa(_) | PrivKey::External(_) => Err("another certificate opens this file".into()),
            PrivKey::P256(k) => {
                let p = p256::PublicKey::from_sec1_bytes(point).map_err(|_| bad)?;
                Ok(p256::ecdh::diffie_hellman(k.to_nonzero_scalar(), p.as_affine()).raw_secret_bytes().to_vec())
            }
            PrivKey::P384(k) => {
                let p = p384::PublicKey::from_sec1_bytes(point).map_err(|_| bad)?;
                Ok(p384::ecdh::diffie_hellman(k.to_nonzero_scalar(), p.as_affine()).raw_secret_bytes().to_vec())
            }
        }
    }

    /// PrivateKeyInfo (PKCS #8).
    pub(crate) fn pkcs8(&self) -> Vec<u8> {
        let ec = |curve: &str, d: &[u8]| {
            let key = der::seq(&[&der::small_int(1), &der::octets(d), &der::tlv(der::ctx(1), &der::bit_string(&self.public()))]);
            der::seq(&[&der::small_int(0), &der::alg(oids::EC_PUBLIC_KEY, Some(&der::oid(curve))), &der::octets(&key)])
        };
        match self {
            PrivKey::Rsa(k) => super::pkcs12::pkcs8(k),
            PrivKey::P256(k) => ec(P256, &k.to_bytes()),
            PrivKey::P384(k) => ec(P384, &k.to_bytes()),
            // Such a key cannot be taken out of where it is kept.
            PrivKey::External(_) => Vec::new(),
        }
    }
}

/// An ECDSA signature `r ‖ s` as a DER sequence of two integers.
pub fn ec_der(raw: &[u8]) -> Vec<u8> {
    let (r, s) = raw.split_at(raw.len() / 2);
    der::seq(&[&der::uint(r), &der::uint(s)])
}
