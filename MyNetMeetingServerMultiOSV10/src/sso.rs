//! Single sign-on: people sign in with the organization's identity provider (OpenID Connect,
//! authorization code with PKCE). The server is the OpenID client:
//!
//! 1. the app opens `GET /sso/start?state=S` in a browser; the server sends it on to the provider's
//!    sign-in page (found through the issuer's `/.well-known/openid-configuration`);
//! 2. the provider sends the browser back to `GET /sso/callback?code&state`; the server trades the code
//!    for an ID token at the provider's token endpoint, checks its signature with the provider's
//!    published keys (`jwks_uri`; HS* with the client secret) and its issuer, audience, expiry and
//!    nonce;
//! 3. the app asks (`ssoPoll {state}`) and gets a session token for its next connections
//!    (`hello {ssoToken}`), with the person's name and email.
//!
//! An issuer over plain http is accepted only on this computer (a test provider).
//!
//! With SAML 2.0 instead (saml.rs), step 1 sends the browser with an AuthnRequest and step 2 is the
//! provider posting a signed response to `POST /sso/saml/acs` (RelayState = the state).

use crate::config::{now_ms, Config};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const B64URL: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;
/// A sign-in left half-way is forgotten after this long.
const PENDING_FOR: Duration = Duration::from_secs(600);
/// A session lasts this long (days).
const SESSION_DAYS: u64 = 30;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub sub: String,
    pub name: String,
    pub email: String,
    /// When the session began (ms).
    pub at: u64,
}

struct Pending {
    verifier: String,
    nonce: String,
    redirect_uri: String,
    created: Instant,
    /// The session token and who signed in, or the reason it failed.
    result: Option<Result<(String, Identity), String>>,
}

#[derive(Clone)]
struct Discovery {
    issuer: String,
    authorization: String,
    token: String,
    jwks_uri: String,
    /// The provider's signing keys (a JWK set), fetched with the discovery.
    keys: Value,
    at: Instant,
}

pub struct Sso {
    pending: Mutex<HashMap<String, Pending>>,
    sessions: Mutex<HashMap<String, Identity>>,
    discovery: Mutex<Option<Discovery>>,
    path: PathBuf,
}

/// Whether single sign-on is set up (OpenID: an issuer and a client id; SAML: the provider's
/// sign-in address and certificate).
pub fn configured(cfg: &Config) -> bool {
    cfg.sso_policy != "off"
        && if saml(cfg) { !cfg.saml_idp_url.is_empty() && !cfg.saml_idp_cert.is_empty() } else { !cfg.sso_issuer.is_empty() && !cfg.sso_client_id.is_empty() }
}

pub fn saml(cfg: &Config) -> bool {
    cfg.sso_protocol == "saml"
}

/// Whether the email is in one of the organization's domains (none set: any).
fn domain_ok(cfg: &Config, email: &str) -> bool {
    let domains: Vec<String> = cfg.sso_domains.split([',', ' ', ';']).map(|d| d.trim().trim_start_matches('@').to_ascii_lowercase()).filter(|d| !d.is_empty()).collect();
    domains.is_empty() || domains.iter().any(|d| email.rsplit_once('@').is_some_and(|(_, dom)| dom == d))
}

/// An issuer the server may talk to: https, or http on this computer only.
pub fn issuer_ok(url: &str) -> bool {
    match crate::outnet::parse_url(url) {
        Some(u) if u.scheme == "https" => true,
        Some(u) if u.scheme == "http" => matches!(u.host.as_str(), "127.0.0.1" | "localhost" | "::1"),
        _ => false,
    }
}

fn random(n: usize) -> String {
    B64URL.encode((0..n).map(|_| rand::random::<u8>()).collect::<Vec<u8>>())
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// The claims of a JSON web token (its middle part), without checking its signature.
pub fn jwt_claims(token: &str) -> Option<Value> {
    let middle = token.split('.').nth(1)?;
    serde_json::from_slice(&B64URL.decode(middle.trim_end_matches('=')).ok()?).ok()
}

impl Sso {
    pub fn load(data_dir: &std::path::Path) -> Sso {
        let path = data_dir.join("sso-sessions.json");
        let sessions: HashMap<String, Identity> = crate::store::load(&path);
        let fresh = sessions.into_iter().filter(|(_, i)| now_ms().saturating_sub(i.at) < SESSION_DAYS * 86_400_000).collect();
        Sso { pending: Mutex::new(HashMap::new()), sessions: Mutex::new(fresh), discovery: Mutex::new(None), path }
    }

    /// Keeps the sessions there are now (after the store moved to another database).
    pub fn save_now(&self) {
        let sessions = self.sessions.lock().unwrap().clone();
        self.save(&sessions);
    }

    fn save(&self, sessions: &HashMap<String, Identity>) {
        if let Ok(text) = serde_json::to_string(sessions) {
            let _ = crate::store::write(&self.path, &text);
        }
    }

    /// The provider's endpoints (cached for an hour).
    fn discover(&self, cfg: &Config) -> Result<Discovery, String> {
        if let Some(d) = self.discovery.lock().unwrap().clone().filter(|d| d.issuer == cfg.sso_issuer && d.at.elapsed() < Duration::from_secs(3600)) {
            return Ok(d);
        }
        if !issuer_ok(&cfg.sso_issuer) {
            return Err("sso.badIssuer".into());
        }
        let url = format!("{}/.well-known/openid-configuration", cfg.sso_issuer.trim_end_matches('/'));
        let r = crate::outnet::request("GET", &url, "", b"", "", Duration::from_secs(15)).map_err(|_| "sso.unreachable".to_string())?;
        let v: Value = serde_json::from_slice(&r.body).map_err(|_| "sso.badProvider".to_string())?;
        let get = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let mut d = Discovery { issuer: cfg.sso_issuer.clone(), authorization: get("authorization_endpoint"), token: get("token_endpoint"), jwks_uri: get("jwks_uri"), keys: Value::Null, at: Instant::now() };
        // The endpoints must be as trustworthy as the issuer.
        if r.status != 200 || !issuer_ok(&d.authorization) || !issuer_ok(&d.token) || (!d.jwks_uri.is_empty() && !issuer_ok(&d.jwks_uri)) {
            return Err("sso.badProvider".into());
        }
        d.keys = Self::fetch_keys(&d.jwks_uri);
        *self.discovery.lock().unwrap() = Some(d.clone());
        Ok(d)
    }

    fn fetch_keys(uri: &str) -> Value {
        if uri.is_empty() {
            return Value::Null;
        }
        crate::outnet::request("GET", uri, "", b"", "", Duration::from_secs(15)).ok().filter(|r| r.status == 200).and_then(|r| serde_json::from_slice(&r.body).ok()).unwrap_or(Value::Null)
    }

    /// The token's claims once its signature holds (the keys fetched again once, for a key the
    /// provider has just rolled over to).
    fn verified_claims(&self, cfg: &Config, d: &Discovery, token: &str) -> Result<Value, String> {
        match crate::jose::verify(token, &d.keys, &cfg.sso_client_secret) {
            Ok((_, claims)) => Ok(claims),
            Err(e) if e == "jwt.unknownKey" && !d.jwks_uri.is_empty() => {
                let keys = Self::fetch_keys(&d.jwks_uri);
                if let Some(cached) = self.discovery.lock().unwrap().as_mut() {
                    cached.keys = keys.clone();
                }
                crate::jose::verify(token, &keys, &cfg.sso_client_secret).map(|(_, c)| c).map_err(|e| format!("sso.badSignature ({e})"))
            }
            Err(e) => Err(format!("sso.badSignature ({e})")),
        }
    }

    /// Begins a sign-in: the address of the provider's sign-in page for this `state`.
    pub fn start(&self, cfg: &Config, state: &str, redirect_uri: &str) -> Result<String, String> {
        if !configured(cfg) {
            return Err("sso.off".into());
        }
        if state.len() < 16 || state.len() > 128 || !state.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err("sso.badState".into());
        }
        if saml(cfg) {
            // The sign-in's request ID is what the response must answer; `redirect_uri` keeps this
            // server's address (the ACS and the entity ID are made from it).
            let base = redirect_uri.trim_end_matches("/sso/callback").to_string();
            let mut pending = self.pending.lock().unwrap();
            pending.retain(|_, p| p.created.elapsed() < PENDING_FOR);
            if pending.len() > 10_000 {
                return Err("sso.busy".into());
            }
            let (id, url) = crate::saml::authn_request(cfg, &base, state);
            pending.insert(state.to_string(), Pending { verifier: String::new(), nonce: id, redirect_uri: base, created: Instant::now(), result: None });
            return Ok(url);
        }
        let d = self.discover(cfg)?;
        let verifier = random(48);
        let challenge = B64URL.encode(Sha256::digest(verifier.as_bytes()));
        let nonce = random(18);
        let mut pending = self.pending.lock().unwrap();
        pending.retain(|_, p| p.created.elapsed() < PENDING_FOR);
        if pending.len() > 10_000 {
            return Err("sso.busy".into());
        }
        let url = format!(
            "{}{}response_type=code&client_id={}&redirect_uri={}&scope={}&state={}&nonce={}&code_challenge={}&code_challenge_method=S256",
            d.authorization,
            if d.authorization.contains('?') { "&" } else { "?" },
            enc(&cfg.sso_client_id),
            enc(redirect_uri),
            enc("openid email profile"),
            enc(state),
            enc(&nonce),
            challenge
        );
        pending.insert(state.to_string(), Pending { verifier, nonce, redirect_uri: redirect_uri.to_string(), created: Instant::now(), result: None });
        Ok(url)
    }

    /// The provider sent the browser back: trade the code for the ID token and check it.
    pub fn callback(&self, cfg: &Config, state: &str, code: &str, error: &str) -> Result<Identity, String> {
        let (verifier, nonce, redirect_uri) = {
            let pending = self.pending.lock().unwrap();
            let p = pending.get(state).filter(|p| p.result.is_none() && p.created.elapsed() < PENDING_FOR).ok_or("sso.unknownState")?;
            (p.verifier.clone(), p.nonce.clone(), p.redirect_uri.clone())
        };
        let result = if !error.is_empty() || code.is_empty() { Err("sso.refused".to_string()) } else { self.redeem(cfg, code, &verifier, &nonce, &redirect_uri) };
        self.finish(state, result)
    }

    /// The SAML provider posted its response (RelayState = the state).
    pub fn saml_callback(&self, cfg: &Config, state: &str, response: &str) -> Result<Identity, String> {
        let (request_id, base) = {
            let pending = self.pending.lock().unwrap();
            let p = pending.get(state).filter(|p| p.result.is_none() && p.created.elapsed() < PENDING_FOR).ok_or("sso.unknownState")?;
            (p.nonce.clone(), p.redirect_uri.clone())
        };
        let result = if !saml(cfg) {
            Err("sso.off".to_string())
        } else {
            crate::saml::check_response(cfg, response, &base, &request_id, now_ms()).and_then(|who| {
                if !domain_ok(cfg, &who.email) {
                    return Err("sso.domain".to_string());
                }
                let name = [who.name.clone(), who.email.clone(), who.name_id.clone()].into_iter().find(|x| !x.trim().is_empty()).unwrap_or_default();
                Ok(Identity { sub: who.name_id, name: name.chars().take(60).collect(), email: who.email, at: now_ms() })
            })
        };
        self.finish(state, result)
    }

    /// Ends a sign-in: a session for whoever it was, or the reason it failed, for `poll`.
    fn finish(&self, state: &str, result: Result<Identity, String>) -> Result<Identity, String> {
        let mut pending = self.pending.lock().unwrap();
        let Some(p) = pending.get_mut(state) else { return Err("sso.unknownState".into()) };
        match result {
            Ok(identity) => {
                let token = random(32);
                let mut sessions = self.sessions.lock().unwrap();
                sessions.insert(token.clone(), identity.clone());
                self.save(&sessions);
                p.result = Some(Ok((token, identity.clone())));
                Ok(identity)
            }
            Err(e) => {
                p.result = Some(Err(e.clone()));
                Err(e)
            }
        }
    }

    fn redeem(&self, cfg: &Config, code: &str, verifier: &str, nonce: &str, redirect_uri: &str) -> Result<Identity, String> {
        let d = self.discover(cfg)?;
        let form = format!(
            "grant_type=authorization_code&code={}&redirect_uri={}&client_id={}&client_secret={}&code_verifier={}",
            enc(code),
            enc(redirect_uri),
            enc(&cfg.sso_client_id),
            enc(&cfg.sso_client_secret),
            enc(verifier)
        );
        let r = crate::outnet::request("POST", &d.token, "application/x-www-form-urlencoded", form.as_bytes(), "", Duration::from_secs(15)).map_err(|_| "sso.unreachable".to_string())?;
        if r.status != 200 {
            return Err("sso.tokenRefused".into());
        }
        let v: Value = serde_json::from_slice(&r.body).map_err(|_| "sso.badProvider".to_string())?;
        let token = v.get("id_token").and_then(Value::as_str).ok_or("sso.noIdToken")?;
        let claims = self.verified_claims(cfg, &d, token)?;
        check_claims(cfg, &claims, nonce, now_ms() / 1000)
    }

    /// The answer for `ssoPoll`: None while the person is still signing in (or for an unknown state).
    pub fn poll(&self, state: &str) -> Option<Result<(String, Identity), String>> {
        let mut pending = self.pending.lock().unwrap();
        pending.get(state)?.result.as_ref()?;
        pending.remove(state).and_then(|p| p.result)
    }

    pub fn session(&self, token: &str) -> Option<Identity> {
        if token.is_empty() {
            return None;
        }
        let sessions = self.sessions.lock().unwrap();
        sessions.get(token).filter(|i| now_ms().saturating_sub(i.at) < SESSION_DAYS * 86_400_000).cloned()
    }

    pub fn sign_out(&self, token: &str) {
        let mut sessions = self.sessions.lock().unwrap();
        if sessions.remove(token).is_some() {
            self.save(&sessions);
        }
    }
}

/// The checks of OpenID Connect Core 3.1.3.7 for a token that came straight from the token endpoint,
/// and the organization's email domains.
pub fn check_claims(cfg: &Config, c: &Value, nonce: &str, now_s: u64) -> Result<Identity, String> {
    let s = |k: &str| c.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    if s("iss").trim_end_matches('/') != cfg.sso_issuer.trim_end_matches('/') {
        return Err("sso.wrongIssuer".into());
    }
    let aud_ok = match c.get("aud") {
        Some(Value::String(a)) => *a == cfg.sso_client_id,
        Some(Value::Array(list)) => list.iter().any(|a| a.as_str() == Some(cfg.sso_client_id.as_str())),
        _ => false,
    };
    if !aud_ok {
        return Err("sso.wrongAudience".into());
    }
    if c.get("exp").and_then(Value::as_u64).is_none_or(|exp| exp + 60 < now_s) {
        return Err("sso.expired".into());
    }
    if s("nonce") != nonce {
        return Err("sso.badNonce".into());
    }
    let email = s("email").to_ascii_lowercase();
    if !domain_ok(cfg, &email) {
        return Err("sso.domain".into());
    }
    let name = [s("name"), s("preferred_username"), email.clone(), s("sub")].into_iter().find(|x| !x.trim().is_empty()).unwrap_or_default();
    Ok(Identity { sub: s("sub"), name: name.chars().take(60).collect(), email, at: now_ms() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cfg() -> Config {
        Config { sso_policy: "optional".into(), sso_issuer: "https://id.example.org".into(), sso_client_id: "meet".into(), ..Config::default() }
    }

    #[test]
    fn the_id_token_is_checked() {
        let c = cfg();
        let good = json!({ "iss": "https://id.example.org/", "aud": ["other", "meet"], "exp": 2000, "nonce": "n1", "sub": "42", "email": "Ann@Corp.example", "name": "Ann Lee" });
        let id = check_claims(&c, &good, "n1", 1000).unwrap();
        assert_eq!((id.name.as_str(), id.email.as_str(), id.sub.as_str()), ("Ann Lee", "ann@corp.example", "42"));
        let with = |k: &str, v: Value| { let mut x = good.clone(); x[k] = v; x };
        assert_eq!(check_claims(&c, &with("iss", json!("https://evil.example")), "n1", 1000).unwrap_err(), "sso.wrongIssuer");
        assert_eq!(check_claims(&c, &with("aud", json!("other")), "n1", 1000).unwrap_err(), "sso.wrongAudience");
        assert_eq!(check_claims(&c, &with("exp", json!(10)), "n1", 1000).unwrap_err(), "sso.expired");
        assert_eq!(check_claims(&c, &good, "n2", 1000).unwrap_err(), "sso.badNonce");
        let only = Config { sso_domains: "corp.example, @other.example".into(), ..cfg() };
        assert!(check_claims(&only, &good, "n1", 1000).is_ok());
        assert_eq!(check_claims(&only, &with("email", json!("x@elsewhere.example")), "n1", 1000).unwrap_err(), "sso.domain");
        // No name: the email.
        let mut bare = good.clone();
        bare.as_object_mut().unwrap().remove("name");
        assert_eq!(check_claims(&c, &bare, "n1", 1000).unwrap().name, "ann@corp.example");
    }

    /// A provider on this computer: discovery and a token endpoint that hands out an ID token with
    /// the nonce of the sign-in (the test sets it) after checking the PKCE verifier.
    fn fake_provider(nonce: std::sync::Arc<Mutex<(String, String)>>) -> String {
        use std::io::{Read, Write};
        let (jwks, sign) = crate::jose::tests::es256_signer("idp-key");
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let issuer = base.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(8) {
                let mut s = stream.unwrap();
                let mut buf = vec![0u8; 8192];
                let mut n = 0;
                loop {
                    let k = s.read(&mut buf[n..]).unwrap_or(0);
                    n += k;
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let len = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        if n >= end + 4 + len || k == 0 {
                            break;
                        }
                    }
                    if k == 0 {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                let body = if text.starts_with("GET /.well-known/openid-configuration") {
                    json!({ "issuer": issuer, "authorization_endpoint": format!("{issuer}/authorize"), "token_endpoint": format!("{issuer}/token"), "jwks_uri": format!("{issuer}/jwks") }).to_string()
                } else if text.starts_with("GET /jwks") {
                    jwks.to_string()
                } else {
                    let (want_nonce, challenge) = nonce.lock().unwrap().clone();
                    let verifier = text.split("code_verifier=").nth(1).unwrap_or("").split('&').next().unwrap_or("").to_string();
                    let ok = B64URL.encode(Sha256::digest(verifier.as_bytes())) == challenge && text.contains("code=the-code");
                    let claims = json!({ "iss": issuer, "aud": "meet", "exp": now_ms() / 1000 + 300, "nonce": want_nonce, "sub": "u1", "email": "kim@corp.example", "name": "Kim" });
                    // The second sign-in gets a token with a signature that does not hold.
                    let token = if text.contains("code=the-code-forged") { format!("{}x", sign(&claims)) } else { sign(&claims) };
                    if ok { json!({ "id_token": token }).to_string() } else { "{}".into() }
                };
                let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        base
    }

    #[test]
    fn a_sign_in_from_start_to_session() {
        let shared = std::sync::Arc::new(Mutex::new((String::new(), String::new())));
        let issuer = fake_provider(shared.clone());
        let cfg = Config { sso_policy: "optional".into(), sso_issuer: issuer.clone(), sso_client_id: "meet".into(), sso_client_secret: "s3cret".into(), ..Config::default() };
        let dir = std::env::temp_dir().join(format!("mymeet-sso-{}", rand::random::<u32>()));
        let sso = Sso::load(&dir);
        let state = "state-0123456789abcdef";
        let url = sso.start(&cfg, state, "http://127.0.0.1:1/sso/callback").unwrap();
        assert!(url.starts_with(&format!("{issuer}/authorize?response_type=code&client_id=meet")), "{url}");
        let param = |k: &str| url.split(&format!("{k}=")).nth(1).unwrap().split('&').next().unwrap().to_string();
        *shared.lock().unwrap() = (param("nonce"), param("code_challenge"));
        assert!(sso.poll(state).is_none(), "still signing in");
        let who = sso.callback(&cfg, state, "the-code", "").unwrap();
        assert_eq!((who.name.as_str(), who.email.as_str()), ("Kim", "kim@corp.example"));
        let (token, again) = sso.poll(state).unwrap().unwrap();
        assert_eq!(again, who);
        assert_eq!(sso.session(&token).unwrap().email, "kim@corp.example");
        assert!(sso.poll(state).is_none(), "told once");
        // The sessions outlive a restart; signing out ends one.
        assert_eq!(Sso::load(&dir).session(&token).unwrap().name, "Kim");
        sso.sign_out(&token);
        assert!(sso.session(&token).is_none() && Sso::load(&dir).session(&token).is_none());
        assert_eq!(sso.callback(&cfg, "never-started-state-xyz", "c", "").unwrap_err(), "sso.unknownState");
        // A token whose signature does not hold is refused.
        let state2 = "state-forged-0123456789";
        let url = sso.start(&cfg, state2, "http://127.0.0.1:1/sso/callback").unwrap();
        let param = |k: &str| url.split(&format!("{k}=")).nth(1).unwrap().split('&').next().unwrap().to_string();
        *shared.lock().unwrap() = (param("nonce"), param("code_challenge"));
        assert!(sso.callback(&cfg, state2, "the-code-forged", "").unwrap_err().starts_with("sso.badSignature"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn issuers_and_tokens() {
        assert!(issuer_ok("https://id.example.org"));
        assert!(issuer_ok("http://127.0.0.1:9999"));
        assert!(!issuer_ok("http://id.example.org"));
        assert!(!issuer_ok("ftp://id.example.org"));
        let token = format!("x.{}.y", B64URL.encode(br#"{"sub":"7"}"#));
        assert_eq!(jwt_claims(&token).unwrap()["sub"], "7");
        assert!(jwt_claims("nope").is_none());
    }
}
