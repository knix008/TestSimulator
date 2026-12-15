//! Web push: a message to a phone or a browser that has the client installed (or allowed its
//! notifications) while it is closed. Each window's subscription names its browser's push service; the
//! server signs its request (VAPID, RFC 8292) and seals the text so only that browser can read it
//! (RFC 8291, aes128gcm). Kept in push.json with the server's own key.

use base64::Engine;
use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};
use ring::{aead, agreement, hmac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;
/// Subscriptions kept per person (the oldest go).
const PER_PERSON: usize = 10;

/// One browser of one person.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Subscription {
    /// Who it is in team chat (teamchat.rs key_of).
    pub who: String,
    /// The account signed in when it was made (empty: none).
    pub account: String,
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    /// "ko" or "en".
    pub lang: String,
    pub at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Push {
    /// The server's signing key (PKCS#8, base64url), made the first time it is needed.
    pub key: String,
    pub subs: Vec<Subscription>,
}

fn unb64(s: &str) -> Option<Vec<u8>> {
    B64.decode(s.trim().trim_end_matches('=')).ok()
}

/// Whether a push service's address may be called: https, a name in a domain (a window must not make
/// the server call addresses of its own network).
pub fn endpoint_ok(url: &str) -> bool {
    url.len() < 1000
        && crate::outnet::parse_url(url).is_some_and(|u| {
            u.scheme == "https" && u.port == 443 && u.host.contains('.') && u.host.parse::<std::net::IpAddr>().is_err() && !u.host.ends_with(".local") && !u.host.ends_with(".internal") && u.host.chars().all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
        })
}

impl Push {
    pub fn load(path: &std::path::Path) -> Push {
        crate::store::load(path)
    }

    pub fn save(&self, path: &std::path::Path) {
        let _ = crate::store::write(path, &serde_json::to_string(self).unwrap_or_default());
    }

    /// Makes the server's key when there is none; true when it was made now.
    pub fn ensure_key(&mut self) -> bool {
        if pair(&self.key).is_some() {
            return false;
        }
        if let Ok(doc) = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()) {
            self.key = B64.encode(doc.as_ref());
        }
        true
    }

    /// The public key the browsers subscribe with (base64url of the 65-byte point).
    pub fn public(&self) -> String {
        pair(&self.key).map(|k| B64.encode(k.public_key().as_ref())).unwrap_or_default()
    }

    /// Takes a browser's subscription (the same browser again replaces its old one).
    pub fn subscribe(&mut self, s: Subscription) -> bool {
        if unb64(&s.p256dh).is_none_or(|k| k.len() != 65) || unb64(&s.auth).is_none_or(|a| a.len() != 16) {
            return false;
        }
        self.subs.retain(|x| x.endpoint != s.endpoint);
        self.subs.push(s);
        let who = self.subs.last().map(|s| s.who.clone()).unwrap_or_default();
        let over = self.subs.iter().filter(|x| x.who == who).count().saturating_sub(PER_PERSON);
        let mut k = 0;
        self.subs.retain(|x| {
            let go = x.who == who && k < over;
            k += usize::from(x.who == who);
            !go
        });
        true
    }

    pub fn drop_endpoint(&mut self, endpoint: &str) -> bool {
        let n = self.subs.len();
        self.subs.retain(|x| x.endpoint != endpoint);
        n != self.subs.len()
    }
}

fn pair(key: &str) -> Option<EcdsaKeyPair> {
    EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &unb64(key).filter(|k| !k.is_empty())?, &SystemRandom::new()).ok()
}

fn mac(key: &[u8], parts: &[&[u8]]) -> Vec<u8> {
    let mut c = hmac::Context::with_key(&hmac::Key::new(hmac::HMAC_SHA256, key));
    for p in parts {
        c.update(p);
    }
    c.sign().as_ref().to_vec()
}

/// The key and the nonce of a message (RFC 8291 §3.4) from the shared secret.
fn keys(secret: &[u8], auth: &[u8], ua: &[u8], server: &[u8], salt: &[u8]) -> (Vec<u8>, Vec<u8>) {
    let prk = mac(auth, &[secret]);
    let ikm = mac(&prk, &[b"WebPush: info\0", ua, server, &[1]]);
    let prk = mac(salt, &[&ikm]);
    let mut key = mac(&prk, &[b"Content-Encoding: aes128gcm\0", &[1]]);
    let mut nonce = mac(&prk, &[b"Content-Encoding: nonce\0", &[1]]);
    key.truncate(16);
    nonce.truncate(12);
    (key, nonce)
}

/// The sealed body of a push message.
pub fn seal(text: &[u8], p256dh: &str, auth: &str) -> Result<Vec<u8>, String> {
    let ua = unb64(p256dh).ok_or("push.badKey")?;
    let auth = unb64(auth).ok_or("push.badKey")?;
    let rng = SystemRandom::new();
    let mine = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).map_err(|_| "push.key")?;
    let public = mine.compute_public_key().map_err(|_| "push.key")?.as_ref().to_vec();
    let salt: [u8; 16] = rand::random();
    let (key, nonce) = agreement::agree_ephemeral(mine, &agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, &ua), |secret| keys(secret, &auth, &ua, &public, &salt)).map_err(|_| "push.badKey")?;
    let mut data = text.to_vec();
    data.push(2);
    let k = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &key).map_err(|_| "push.key")?);
    k.seal_in_place_append_tag(aead::Nonce::try_assume_unique_for_key(&nonce).map_err(|_| "push.key")?, aead::Aad::empty(), &mut data).map_err(|_| "push.seal")?;
    let mut out = salt.to_vec();
    out.extend_from_slice(&4096u32.to_be_bytes());
    out.push(public.len() as u8);
    out.extend_from_slice(&public);
    out.extend_from_slice(&data);
    Ok(out)
}

/// The signed token for a push service (12 hours).
fn token(key: &EcdsaKeyPair, endpoint: &str, subject: &str, now: u64) -> Result<String, String> {
    let u = crate::outnet::parse_url(endpoint).ok_or("push.badEndpoint")?;
    let default = if u.scheme == "https" { 443 } else { 80 };
    let aud = if u.port == default { format!("{}://{}", u.scheme, u.host) } else { format!("{}://{}:{}", u.scheme, u.host, u.port) };
    let head = B64.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
    let body = B64.encode(json!({ "aud": aud, "exp": now / 1000 + 12 * 3600, "sub": subject }).to_string());
    let signed = format!("{head}.{body}");
    let sig = key.sign(&SystemRandom::new(), signed.as_bytes()).map_err(|_| "push.sign")?;
    Ok(format!("{signed}.{}", B64.encode(sig.as_ref())))
}

/// Sends one message. Ok(false): the subscription is gone (it is to be dropped).
pub fn send(key: &str, sub: &Subscription, payload: &Value, subject: &str) -> Result<bool, String> {
    let k = pair(key).ok_or("push.noKey")?;
    let body = seal(payload.to_string().as_bytes(), &sub.p256dh, &sub.auth)?;
    let jwt = token(&k, &sub.endpoint, subject, crate::config::now_ms())?;
    let headers = format!("Authorization: vapid t={jwt}, k={}\r\nContent-Encoding: aes128gcm\r\nTTL: 86400\r\nUrgency: high\r\n", B64.encode(k.public_key().as_ref()));
    let r = crate::outnet::request_with("POST", &sub.endpoint, &headers, "application/octet-stream", &body, Duration::from_secs(20))?;
    match r.status {
        200..=299 => Ok(true),
        404 | 410 => Ok(false),
        s => Err(format!("push.http {s}: {}", String::from_utf8_lossy(&r.body).chars().take(120).collect::<String>())),
    }
}

/// A browser's side, for the tests: its keys, and reading a sealed message.
pub mod browser {
    use super::*;

    pub struct Keys {
        private: agreement::EphemeralPrivateKey,
        public: Vec<u8>,
        auth: [u8; 16],
    }

    impl Keys {
        #[allow(clippy::new_without_default)]
        pub fn new() -> Keys {
            let private = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &SystemRandom::new()).expect("a key");
            let public = private.compute_public_key().expect("its public half").as_ref().to_vec();
            Keys { private, public, auth: rand::random() }
        }

        pub fn p256dh(&self) -> String {
            B64.encode(&self.public)
        }

        pub fn auth(&self) -> String {
            B64.encode(self.auth)
        }

        /// The text of a message sealed for these keys (they open one).
        pub fn open(self, body: &[u8]) -> Option<String> {
            let (salt, rest) = body.split_at_checked(16)?;
            let (_size, rest) = rest.split_at_checked(4)?;
            let n = *rest.first()? as usize;
            let (server, sealed) = rest[1..].split_at_checked(n)?;
            let (key, nonce) = agreement::agree_ephemeral(self.private, &agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, server), |s| keys(s, &self.auth, &self.public, server, salt)).ok()?;
            let k = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &key).ok()?);
            let mut data = sealed.to_vec();
            let text = k.open_in_place(aead::Nonce::try_assume_unique_for_key(&nonce).ok()?, aead::Aad::empty(), &mut data).ok()?;
            let end = text.iter().rposition(|b| *b == 2)?;
            String::from_utf8(text[..end].to_vec()).ok()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_only_the_browser_reads() {
        let b = browser::Keys::new();
        let body = seal("안녕 hello".as_bytes(), &b.p256dh(), &b.auth()).unwrap();
        assert!(!body.windows(5).any(|w| w == b"hello"));
        assert_eq!(b.open(&body).as_deref(), Some("안녕 hello"));
        let (a, other) = (browser::Keys::new(), browser::Keys::new());
        let body = seal(b"x", &a.p256dh(), &a.auth()).unwrap();
        assert_eq!(other.open(&body), None, "another browser cannot");
    }

    #[test]
    fn the_standards_example_key_derivation() {
        // RFC 8291, appendix A.
        let d = |s: &str| unb64(s).unwrap();
        let secret = d("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs");
        let (key, nonce) = keys(&secret, &d("BTBZMqHH6r4Tts7J_aSIgg"), &d("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"), &d("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"), &d("DGv6ra1nlYgDCS1FRnbzlw"));
        assert_eq!((B64.encode(key), B64.encode(nonce)), ("oIhVW04MRdy2XN9CiKLxTg".to_string(), "4h_95klXJ5E_qnoN".to_string()));
    }

    #[test]
    fn subscriptions_and_the_signed_request() {
        let mut p = Push::default();
        assert!(p.ensure_key() && !p.ensure_key());
        assert_eq!(unb64(&p.public()).unwrap().len(), 65);
        let b = browser::Keys::new();
        let sub = |i: usize| Subscription { who: "u1".into(), endpoint: format!("https://push.example.org/{i}"), p256dh: b.p256dh(), auth: b.auth(), ..Subscription::default() };
        for i in 0..12 {
            assert!(p.subscribe(sub(i)));
        }
        assert!(p.subscribe(sub(11)));
        assert_eq!((p.subs.len(), p.subs[0].endpoint.as_str()), (PER_PERSON, "https://push.example.org/2"));
        assert!(!p.subscribe(Subscription { p256dh: "AAAA".into(), ..sub(1) }));
        assert!(p.drop_endpoint("https://push.example.org/5") && !p.drop_endpoint("https://push.example.org/5"));
        let t = token(&pair(&p.key).unwrap(), "https://push.example.org/5", "mailto:a@b.c", 0).unwrap();
        let point = unb64(&p.public()).unwrap();
        let jwk = json!({ "keys": [{ "kty": "EC", "crv": "P-256", "x": B64.encode(&point[1..33]), "y": B64.encode(&point[33..]) }] });
        let (_, claims) = crate::jose::verify(&t, &jwk, "").unwrap();
        assert_eq!(claims["aud"], "https://push.example.org");
        assert!(endpoint_ok("https://fcm.googleapis.com/fcm/send/x") && !endpoint_ok("http://fcm.googleapis.com/x") && !endpoint_ok("https://127.0.0.1/x") && !endpoint_ok("https://localhost/x") && !endpoint_ok("https://a.b:8443/x"));
    }
}
