//! Signing in with the provider's own page (OAuth 2.0 with PKCE): Google and Microsoft.
//! The provider only answers programs it knows, so the user enters the client ID of an app
//! registration of their own (the guide shows how).
use crate::error::{err, Error, Result};
use crate::util::{now, random_bytes};
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::Digest;

const URL64: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Client {
    /// google or microsoft
    pub provider: String,
    pub client_id: String,
    pub client_secret: String,
    /// Tests: a sign-in server on this computer.
    pub token_url: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Tokens {
    pub access: String,
    pub refresh: String,
    pub expires: i64,
}

/// A sign-in the user has started in the browser.
#[derive(Clone, Debug, Default)]
pub struct Pending {
    pub client: Client,
    pub state: String,
    pub verifier: String,
    pub redirect: String,
}

fn addresses(provider: &str) -> Result<(&'static str, &'static str, &'static str)> {
    match provider {
        "google" => Ok(("https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token", "https://mail.google.com/")),
        "microsoft" => Ok(("https://login.microsoftonline.com/common/oauth2/v2.0/authorize", "https://login.microsoftonline.com/common/oauth2/v2.0/token", "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access")),
        p => err("oauth", format!("unknown provider {p}")),
    }
}

pub fn begin(client: &Client, redirect: &str, hint: &str) -> Result<(String, Pending)> {
    if client.client_id.trim().is_empty() {
        return err("oauth-client", "");
    }
    let (page, _, scope) = addresses(&client.provider)?;
    let verifier = URL64.encode(random_bytes::<48>());
    let challenge = URL64.encode(sha2::Sha256::digest(verifier.as_bytes()));
    let state = URL64.encode(random_bytes::<18>());
    let query = crate::web::form(&[("client_id", client.client_id.trim()), ("response_type", "code"), ("redirect_uri", redirect), ("scope", scope), ("state", &state), ("code_challenge", &challenge), ("code_challenge_method", "S256"), ("access_type", "offline"), ("prompt", "consent"), ("login_hint", hint)]);
    Ok((format!("{page}?{query}"), Pending { client: client.clone(), state, verifier, redirect: redirect.to_string() }))
}

/// `address`: the address the provider sent the browser back to (…?code=…&state=…).
pub fn finish(p: &Pending, address: &str) -> Result<Tokens> {
    let query = address.split_once('?').map(|q| q.1).unwrap_or(address).split('#').next().unwrap_or("");
    let get = |k: &str| query.split('&').find_map(|x| x.split_once('=').filter(|x| x.0 == k).map(|x| crate::web::decode(x.1))).unwrap_or_default();
    if !get("error").is_empty() {
        return err("oauth", format!("{} {}", get("error"), get("error_description")));
    }
    if get("state") != p.state {
        return err("oauth", "this answer belongs to another sign-in");
    }
    tokens(&p.client, &[("grant_type", "authorization_code"), ("code", &get("code")), ("redirect_uri", &p.redirect), ("code_verifier", &p.verifier)], "")
}

pub fn refresh(client: &Client, old: &Tokens) -> Result<Tokens> {
    tokens(client, &[("grant_type", "refresh_token"), ("refresh_token", &old.refresh)], &old.refresh)
}

fn tokens(client: &Client, fields: &[(&str, &str)], old_refresh: &str) -> Result<Tokens> {
    let url = if client.token_url.is_empty() { addresses(&client.provider)?.1 } else { &client.token_url };
    let mut pairs = vec![("client_id", client.client_id.trim())];
    if !client.client_secret.is_empty() {
        pairs.push(("client_secret", client.client_secret.trim()));
    }
    pairs.extend_from_slice(fields);
    let a = crate::web::request("POST", url, None, &[("Content-Type", "application/x-www-form-urlencoded")], &crate::web::form(&pairs))?;
    let v: serde_json::Value = serde_json::from_str(&a.body).map_err(|_| Error::new("oauth", format!("HTTP {}", a.status)))?;
    let access = v["access_token"].as_str().unwrap_or("");
    if a.status >= 400 || access.is_empty() {
        return err("oauth", format!("{} {}", v["error"].as_str().unwrap_or("error"), v["error_description"].as_str().unwrap_or("")));
    }
    Ok(Tokens { access: access.into(), refresh: v["refresh_token"].as_str().filter(|s| !s.is_empty()).unwrap_or(old_refresh).into(), expires: now() + v["expires_in"].as_i64().unwrap_or(3600) * 1000 - 120_000 })
}
