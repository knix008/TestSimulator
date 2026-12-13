//! Signed tokens of an identity provider: a JSON web token (JWS compact form) checked against the
//! provider's published keys (a JWK set). RS256/384/512, PS256/384/512, ES256/384, EdDSA, and HS256/
//! 384/512 with the client secret. "none" and anything else is refused.

use base64::Engine;
use ring::signature::{self, RsaPublicKeyComponents, UnparsedPublicKey};
use serde_json::Value;

const B64URL: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;

fn b64(s: &str) -> Result<Vec<u8>, String> {
    B64URL.decode(s.trim_end_matches('=')).map_err(|_| "jwt.badEncoding".to_string())
}

/// The header and the claims of a token, once its signature is checked with one of `keys`
/// (a JWK set: `{ "keys": [...] }`) or, for HS*, with `secret`.
pub fn verify(token: &str, keys: &Value, secret: &str) -> Result<(Value, Value), String> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return Err("jwt.malformed".into());
    }
    let header: Value = serde_json::from_slice(&b64(parts[0])?).map_err(|_| "jwt.malformed".to_string())?;
    let claims: Value = serde_json::from_slice(&b64(parts[1])?).map_err(|_| "jwt.malformed".to_string())?;
    let sig = b64(parts[2])?;
    let signed = format!("{}.{}", parts[0], parts[1]);
    let alg = header.get("alg").and_then(Value::as_str).unwrap_or("");
    let kid = header.get("kid").and_then(Value::as_str);
    if let Some(bits) = alg.strip_prefix("HS") {
        if secret.is_empty() {
            return Err("jwt.noKey".into());
        }
        let a = match bits {
            "256" => ring::hmac::HMAC_SHA256,
            "384" => ring::hmac::HMAC_SHA384,
            "512" => ring::hmac::HMAC_SHA512,
            _ => return Err("jwt.badAlg".into()),
        };
        return ring::hmac::verify(&ring::hmac::Key::new(a, secret.as_bytes()), signed.as_bytes(), &sig).map(|_| (header, claims)).map_err(|_| "jwt.badSignature".into());
    }
    let list = keys.get("keys").and_then(Value::as_array).cloned().unwrap_or_default();
    let kty_of = |a: &str| if a.starts_with("RS") || a.starts_with("PS") { "RSA" } else if a.starts_with("ES") { "EC" } else if a == "EdDSA" { "OKP" } else { "" };
    let want = kty_of(alg);
    if want.is_empty() {
        return Err("jwt.badAlg".into());
    }
    // The key named by kid; without kid, every key of the right type is tried.
    let candidates: Vec<&Value> = list
        .iter()
        .filter(|k| k.get("kty").and_then(Value::as_str) == Some(want))
        .filter(|k| kid.is_none_or(|id| k.get("kid").and_then(Value::as_str) == Some(id)))
        .filter(|k| k.get("use").and_then(Value::as_str).is_none_or(|u| u == "sig"))
        .collect();
    if candidates.is_empty() {
        return Err("jwt.unknownKey".into());
    }
    for k in candidates {
        let f = |n: &str| k.get(n).and_then(Value::as_str).map(b64).transpose();
        let ok = match want {
            "RSA" => {
                let (Some(n), Some(e)) = (f("n")?, f("e")?) else { continue };
                let params: &signature::RsaParameters = match alg {
                    "RS256" => &signature::RSA_PKCS1_2048_8192_SHA256,
                    "RS384" => &signature::RSA_PKCS1_2048_8192_SHA384,
                    "RS512" => &signature::RSA_PKCS1_2048_8192_SHA512,
                    "PS256" => &signature::RSA_PSS_2048_8192_SHA256,
                    "PS384" => &signature::RSA_PSS_2048_8192_SHA384,
                    "PS512" => &signature::RSA_PSS_2048_8192_SHA512,
                    _ => return Err("jwt.badAlg".into()),
                };
                RsaPublicKeyComponents { n: &n, e: &e }.verify(params, signed.as_bytes(), &sig).is_ok()
            }
            "EC" => {
                let (Some(x), Some(y)) = (f("x")?, f("y")?) else { continue };
                let (crv, a): (&str, &dyn signature::VerificationAlgorithm) = match alg {
                    "ES256" => ("P-256", &signature::ECDSA_P256_SHA256_FIXED),
                    "ES384" => ("P-384", &signature::ECDSA_P384_SHA384_FIXED),
                    _ => return Err("jwt.badAlg".into()),
                };
                if k.get("crv").and_then(Value::as_str) != Some(crv) {
                    continue;
                }
                let mut point = vec![4u8];
                point.extend_from_slice(&x);
                point.extend_from_slice(&y);
                UnparsedPublicKey::new(a, &point).verify(signed.as_bytes(), &sig).is_ok()
            }
            _ => {
                let Some(x) = f("x")? else { continue };
                k.get("crv").and_then(Value::as_str) == Some("Ed25519") && UnparsedPublicKey::new(&signature::ED25519, &x).verify(signed.as_bytes(), &sig).is_ok()
            }
        };
        if ok {
            return Ok((header, claims));
        }
    }
    Err("jwt.badSignature".into())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    /// A P-256 key for tests: its JWK set and a signer of ES256 tokens.
    pub fn es256_signer(kid: &str) -> (Value, impl Fn(&Value) -> String) {
        let kp = rcgen::KeyPair::generate().unwrap();
        let raw = kp.public_key_raw().to_vec();
        let jwks = json!({ "keys": [{ "kty": "EC", "crv": "P-256", "kid": kid, "use": "sig", "x": B64URL.encode(&raw[1..33]), "y": B64URL.encode(&raw[33..65]) }] });
        let der = kp.serialize_der();
        let rng = ring::rand::SystemRandom::new();
        let key = signature::EcdsaKeyPair::from_pkcs8(&signature::ECDSA_P256_SHA256_FIXED_SIGNING, &der, &rng).unwrap();
        let kid = kid.to_string();
        let sign = move |claims: &Value| {
            let head = B64URL.encode(json!({ "alg": "ES256", "typ": "JWT", "kid": kid }).to_string());
            let body = B64URL.encode(claims.to_string());
            let input = format!("{head}.{body}");
            let sig = key.sign(&ring::rand::SystemRandom::new(), input.as_bytes()).unwrap();
            format!("{input}.{}", B64URL.encode(sig.as_ref()))
        };
        (jwks, sign)
    }

    #[test]
    fn signatures_are_checked() {
        let (jwks, sign) = es256_signer("k1");
        let token = sign(&json!({ "sub": "7" }));
        assert_eq!(verify(&token, &jwks, "").unwrap().1["sub"], "7");
        // Changed claims, another key, an unknown kid, "none": refused.
        let parts: Vec<&str> = token.split('.').collect();
        let forged = format!("{}.{}.{}", parts[0], B64URL.encode(br#"{"sub":"8"}"#), parts[2]);
        assert_eq!(verify(&forged, &jwks, "").unwrap_err(), "jwt.badSignature");
        let (other, _) = es256_signer("k1");
        assert_eq!(verify(&token, &other, "").unwrap_err(), "jwt.badSignature");
        let (_, sign2) = es256_signer("k2");
        assert_eq!(verify(&sign2(&json!({})), &jwks, "").unwrap_err(), "jwt.unknownKey");
        let none = format!("{}.{}.", B64URL.encode(br#"{"alg":"none"}"#), parts[1]);
        assert_eq!(verify(&none, &jwks, "").unwrap_err(), "jwt.badAlg");
        // HS256 with the client secret.
        let head = B64URL.encode(br#"{"alg":"HS256"}"#);
        let input = format!("{head}.{}", parts[1]);
        let tag = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, b"s3cret"), input.as_bytes());
        let hs = format!("{input}.{}", B64URL.encode(tag.as_ref()));
        assert!(verify(&hs, &jwks, "s3cret").is_ok());
        assert_eq!(verify(&hs, &jwks, "other").unwrap_err(), "jwt.badSignature");
        assert_eq!(verify(&hs, &jwks, "").unwrap_err(), "jwt.noKey");
    }
}
