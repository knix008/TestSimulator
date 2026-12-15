//! User accounts (accounts.json): people sign up with an email and a password (or come in by single
//! sign-on), and stay signed in on each device with a session token. An account owns the meetings it
//! schedules — it is their host from any device without the host key — and has a personal meeting
//! room (a code of its own that is always there). The admin console lists, adds, changes and
//! removes accounts. Passwords are kept as PBKDF2-HMAC-SHA256.

use crate::config::{new_salt, now_ms, same};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::num::NonZeroU32;
use std::path::Path;

const ITERATIONS: u32 = 60_000;
const SESSION_DAYS: u64 = 30;
pub const MIN_PASSWORD: usize = 8;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    /// The ID the person signs in with (made by the admin console); empty: the email is the ID.
    #[serde(default)]
    pub login: String,
    /// May be empty for an account the admin console made with an ID only.
    pub email: String,
    pub name: String,
    /// "pbkdf2$<iterations>$<salt hex>$<hash hex>"; empty: signs in by single sign-on only.
    #[serde(default)]
    pub password: String,
    /// "admin" or "user" (an admin's account may also use the console's commands later).
    pub role: String,
    #[serde(default)]
    pub disabled: bool,
    pub created_at: u64,
    #[serde(default)]
    pub last_login: u64,
    /// The personal meeting room's code (a scheduled meeting that is always there).
    #[serde(default)]
    pub pmi: String,
    /// Codes of the meetings this account scheduled: it is their host from any device.
    #[serde(default)]
    pub meetings: Vec<String>,
    /// Made by single sign-on (the provider vouches for the email).
    #[serde(default)]
    pub sso: bool,
    /// The meeting settings this person starts meetings with.
    #[serde(default)]
    pub defaults: Value,
    /// A password reset under way: salted code and when it stops being good.
    #[serde(default)]
    pub reset: Option<(String, String, u64)>,
    /// Two-step sign-in (totp.rs).
    #[serde(default)]
    pub two_factor: crate::totp::TwoFactor,
    /// The directory's own id of it (SCIM, or the entry's name in LDAP).
    #[serde(default)]
    pub external: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub token: String,
    pub account: String,
    pub expires: u64,
    #[serde(default)]
    pub device: String,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Accounts {
    pub list: Vec<Account>,
    pub sessions: Vec<Session>,
    #[serde(default)]
    pub groups: Vec<crate::groups::Group>,
}

pub fn hash_password(password: &str) -> String {
    let salt = new_salt();
    let mut out = [0u8; 32];
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, NonZeroU32::new(ITERATIONS).unwrap(), salt.as_bytes(), password.as_bytes(), &mut out);
    format!("pbkdf2${ITERATIONS}${salt}${}", out.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

pub fn check_password(stored: &str, password: &str) -> bool {
    let parts: Vec<&str> = stored.split('$').collect();
    if parts.len() != 4 || parts[0] != "pbkdf2" {
        return false;
    }
    let Some(iter) = parts[1].parse::<u32>().ok().and_then(NonZeroU32::new) else { return false };
    let want: Vec<u8> = (0..parts[3].len() / 2).filter_map(|i| u8::from_str_radix(&parts[3][i * 2..i * 2 + 2], 16).ok()).collect();
    ring::pbkdf2::verify(ring::pbkdf2::PBKDF2_HMAC_SHA256, iter, parts[2].as_bytes(), password.as_bytes(), &want).is_ok()
}

pub fn valid_email(email: &str) -> bool {
    let Some((user, domain)) = email.split_once('@') else { return false };
    !user.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.') && !email.contains(char::is_whitespace) && email.len() <= 120
}

/// Whether `email` is in a comma-separated list of domains (empty: any).
/// A sign-in ID: 3–32 of a–z, 0–9, '.', '_' and '-' (kept in lower case).
pub fn valid_login(login: &str) -> bool {
    let n = login.chars().count();
    (3..=32).contains(&n) && login.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || ".-_".contains(c))
}

pub fn domain_ok(domains: &str, email: &str) -> bool {
    let list: Vec<String> = domains.split(',').map(|d| d.trim().trim_start_matches('@').to_lowercase()).filter(|d| !d.is_empty()).collect();
    list.is_empty() || email.rsplit_once('@').is_some_and(|(_, d)| list.iter().any(|x| *x == d.to_lowercase()))
}

impl Accounts {
    pub fn load(path: &Path) -> Accounts {
        let mut a: Accounts = crate::store::load(path);
        let now = now_ms();
        a.sessions.retain(|s| s.expires > now);
        a
    }

    pub fn save(&self, path: &Path) {
        let _ = crate::store::write(path, &serde_json::to_string_pretty(self).unwrap_or_default());
    }

    pub fn by_email(&self, email: &str) -> Option<&Account> {
        let e = email.trim().to_lowercase();
        if e.is_empty() {
            return None;
        }
        self.list.iter().find(|a| a.email == e)
    }

    /// The account of a sign-in name: its ID, or its email.
    pub fn by_login(&self, key: &str) -> Option<&Account> {
        let k = key.trim().to_lowercase();
        if k.is_empty() {
            return None;
        }
        self.list.iter().find(|a| a.login == k).or_else(|| self.by_email(&k))
    }

    /// An ID or an email that another account (not `except`) already signs in with.
    pub fn login_taken(&self, key: &str, except: &str) -> bool {
        let k = key.trim().to_lowercase();
        !k.is_empty() && self.list.iter().any(|a| a.id != except && (a.login == k || a.email == k))
    }

    /// An account the admin console makes: an ID, perhaps an email, a password and a role.
    pub fn create_user(&mut self, login: &str, email: &str, name: &str, password: &str, role: &str) -> Result<Account, &'static str> {
        let login = login.trim().to_lowercase();
        let email = email.trim().to_lowercase();
        if login.is_empty() {
            return self.create(&email, name, password, role, false);
        }
        if !valid_login(&login) {
            return Err("account.badLogin");
        }
        if !email.is_empty() && !valid_email(&email) {
            return Err("account.badEmail");
        }
        if password.chars().count() < MIN_PASSWORD {
            return Err("account.weakPassword");
        }
        if self.login_taken(&login, "") || self.login_taken(&email, "") {
            return Err("account.exists");
        }
        let name: String = name.trim().chars().filter(|c| !c.is_control()).take(60).collect();
        let a = Account {
            id: new_salt()[..16].to_string(),
            name: if name.is_empty() { login.clone() } else { name },
            login,
            email,
            password: hash_password(password),
            role: if role == "admin" { "admin".into() } else { "user".into() },
            disabled: false,
            created_at: now_ms(),
            last_login: 0,
            pmi: String::new(),
            meetings: Vec::new(),
            sso: false,
            defaults: Value::Null,
            reset: None,
            two_factor: Default::default(),
            external: String::new(),
        };
        self.list.push(a.clone());
        Ok(a)
    }

    /// An account the organization's directory gives (SCIM, LDAP): an ID, an email or both; signing in
    /// is the directory's matter unless it sends a password too.
    pub fn provision(&mut self, login: &str, email: &str, name: &str, external: &str, password: Option<&str>) -> Result<Account, &'static str> {
        let email = email.trim().to_lowercase();
        let login = login.trim().to_lowercase();
        // An ID this server would not take: the email serves as one.
        let login = if !login.is_empty() && !valid_login(&login) && valid_email(&email) { String::new() } else { login };
        if !login.is_empty() && !valid_login(&login) {
            return Err("account.badLogin");
        }
        if (login.is_empty() || !email.is_empty()) && !valid_email(&email) {
            return Err("account.badEmail");
        }
        if password.is_some_and(|p| p.chars().count() < MIN_PASSWORD) {
            return Err("account.weakPassword");
        }
        if self.login_taken(&login, "") || self.login_taken(&email, "") {
            return Err("account.exists");
        }
        let name: String = name.trim().chars().filter(|c| !c.is_control()).take(60).collect();
        let a = Account {
            id: new_salt()[..16].to_string(),
            name: if !name.is_empty() { name } else if login.is_empty() { email.split('@').next().unwrap_or("").to_string() } else { login.clone() },
            login,
            email,
            password: password.map(hash_password).unwrap_or_default(),
            role: "user".into(),
            disabled: false,
            created_at: now_ms(),
            last_login: 0,
            pmi: String::new(),
            meetings: Vec::new(),
            sso: true,
            defaults: Value::Null,
            reset: None,
            two_factor: Default::default(),
            external: external.chars().take(400).collect(),
        };
        self.list.push(a.clone());
        Ok(a)
    }

    /// What this account's groups fix and allow.
    pub fn policy(&self, account: &str) -> crate::groups::Policy {
        crate::groups::policy_of(&self.groups, account)
    }

    pub fn get(&self, id: &str) -> Option<&Account> {
        self.list.iter().find(|a| a.id == id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut Account> {
        self.list.iter_mut().find(|a| a.id == id)
    }

    /// A new account (the caller checked the policy). `password` empty: single sign-on only.
    pub fn create(&mut self, email: &str, name: &str, password: &str, role: &str, sso: bool) -> Result<Account, &'static str> {
        let email = email.trim().to_lowercase();
        if !valid_email(&email) {
            return Err("account.badEmail");
        }
        if !sso && password.chars().count() < MIN_PASSWORD {
            return Err("account.weakPassword");
        }
        if self.login_taken(&email, "") {
            return Err("account.exists");
        }
        let name: String = name.trim().chars().filter(|c| !c.is_control()).take(60).collect();
        let a = Account {
            id: new_salt()[..16].to_string(),
            name: if name.is_empty() { email.split('@').next().unwrap_or("").to_string() } else { name },
            login: String::new(),
            email,
            password: if password.is_empty() { String::new() } else { hash_password(password) },
            role: if role == "admin" { "admin".into() } else { "user".into() },
            disabled: false,
            created_at: now_ms(),
            last_login: 0,
            pmi: String::new(),
            meetings: Vec::new(),
            sso,
            defaults: Value::Null,
            reset: None,
            two_factor: Default::default(),
            external: String::new(),
        };
        self.list.push(a.clone());
        Ok(a)
    }

    /// The account of a session token that is still good.
    pub fn session(&self, token: &str) -> Option<&Account> {
        if token.is_empty() {
            return None;
        }
        let now = now_ms();
        let s = self.sessions.iter().find(|s| same(&s.token, token) && s.expires > now)?;
        self.get(&s.account).filter(|a| !a.disabled)
    }

    pub fn new_session(&mut self, account: &str, device: &str) -> String {
        let token = format!("{}{}", new_salt(), new_salt());
        self.sessions.push(Session { token: token.clone(), account: account.into(), expires: now_ms() + SESSION_DAYS * 86_400_000, device: device.chars().take(40).collect() });
        // At most 20 devices per account: the oldest go.
        let mine: Vec<usize> = self.sessions.iter().enumerate().filter(|(_, s)| s.account == account).map(|(i, _)| i).collect();
        if mine.len() > 20 {
            let drop_n = mine.len() - 20;
            let mut k = 0;
            self.sessions.retain(|s| {
                if s.account == account && k < drop_n {
                    k += 1;
                    return false;
                }
                true
            });
        }
        if let Some(a) = self.get_mut(account) {
            a.last_login = now_ms();
        }
        token
    }

    pub fn end_session(&mut self, token: &str) {
        self.sessions.retain(|s| !same(&s.token, token));
    }

    /// Ends every session of an account but `keep`.
    pub fn end_sessions_of(&mut self, account: &str, keep: &str) {
        self.sessions.retain(|s| s.account != account || (!keep.is_empty() && same(&s.token, keep)));
    }

    /// The email and password check: the account, or why not.
    /// Signs in with an ID or an email.
    pub fn sign_in(&self, login: &str, password: &str) -> Result<&Account, &'static str> {
        let a = self.by_login(login).ok_or("account.wrong")?;
        if a.password.is_empty() || !check_password(&a.password, password) {
            return Err("account.wrong");
        }
        if a.disabled {
            return Err("account.disabled");
        }
        Ok(a)
    }

    /// A six-digit code to reset the password with (good for 30 minutes); the code itself goes by mail.
    pub fn start_reset(&mut self, email: &str) -> Option<(Account, String)> {
        // (Not for an account that signs in with the organization's directory.)
        let a = self.list.iter_mut().find(|a| a.email == email.trim().to_lowercase() && !a.disabled && (a.external.is_empty() || !a.password.is_empty()))?;
        let code = format!("{:06}", rand::random::<u32>() % 1_000_000);
        let salt = new_salt();
        a.reset = Some((salt.clone(), crate::config::salted(&salt, &code), now_ms() + 30 * 60_000));
        Some((a.clone(), code))
    }

    pub fn finish_reset(&mut self, email: &str, code: &str, password: &str) -> Result<String, &'static str> {
        if password.chars().count() < MIN_PASSWORD {
            return Err("account.weakPassword");
        }
        let a = self.list.iter_mut().find(|a| a.email == email.trim().to_lowercase()).ok_or("account.badCode")?;
        let ok = a.reset.as_ref().is_some_and(|(salt, hash, until)| *until > now_ms() && same(&crate::config::salted(salt, code.trim()), hash));
        if !ok {
            return Err("account.badCode");
        }
        a.reset = None;
        a.password = hash_password(password);
        let id = a.id.clone();
        self.end_sessions_of(&id, "");
        Ok(id)
    }

    pub fn remove(&mut self, id: &str) -> Option<Account> {
        let i = self.list.iter().position(|a| a.id == id)?;
        self.sessions.retain(|s| s.account != id);
        for g in self.groups.iter_mut() {
            g.members.retain(|m| m != id);
        }
        Some(self.list.remove(i))
    }
}

impl Account {
    /// What its owner (and the admin console) sees: no password, no reset code.
    pub fn view(&self) -> Value {
        json!({
            "id": self.id, "login": self.login, "email": self.email, "name": self.name, "role": self.role, "disabled": self.disabled,
            "createdAt": self.created_at, "lastLogin": self.last_login, "pmi": self.pmi, "sso": self.sso,
            "hasPassword": !self.password.is_empty(), "defaults": self.defaults, "meetings": self.meetings.len(),
            "twoFactor": self.two_factor.on, "recoveryLeft": self.two_factor.recovery.len(), "directory": !self.external.is_empty(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_made_by_the_console() {
        let mut a = Accounts::default();
        assert_eq!(a.create_user("A", "", "Lee", "longenough", "user").unwrap_err(), "account.badLogin");
        let lee = a.create_user(" Lee.Kim ", "", "Lee", "longenough", "user").unwrap();
        assert_eq!(lee.login, "lee.kim");
        assert_eq!(a.create_user("lee.kim", "", "Again", "longenough", "user").unwrap_err(), "account.exists");
        assert!(a.sign_in("LEE.KIM", "longenough").is_ok(), "the ID signs in, in any case");
        assert_eq!(a.sign_in("lee.kim", "wrong one").unwrap_err(), "account.wrong");
        let park = a.create_user("park", "park@example.com", "", "longenough", "admin").unwrap();
        assert_eq!((park.name.as_str(), park.role.as_str()), ("park", "admin"));
        assert!(a.sign_in("park@example.com", "longenough").is_ok(), "the email signs in too");
        assert!(a.login_taken("PARK", ""));
        assert!(!a.login_taken("park", &park.id), "its own ID is not taken from itself");
    }

    #[test]
    fn passwords_sessions_and_resets() {
        let mut a = Accounts::default();
        assert_eq!(a.create("bad", "X", "longenough", "user", false).unwrap_err(), "account.badEmail");
        assert_eq!(a.create("kim@example.com", "Kim", "short", "user", false).unwrap_err(), "account.weakPassword");
        let kim = a.create(" Kim@Example.com ", "Kim", "correct horse", "user", false).unwrap();
        assert_eq!(kim.email, "kim@example.com");
        assert_eq!(a.create("kim@example.com", "Kim2", "correct horse", "user", false).unwrap_err(), "account.exists");
        assert!(!kim.password.contains("correct"), "only the hash is kept");
        assert_eq!(a.sign_in("kim@example.com", "wrong one").unwrap_err(), "account.wrong");
        assert_eq!(a.sign_in("KIM@example.com", "correct horse").unwrap().id, kim.id);
        let t = a.new_session(&kim.id, "app");
        assert_eq!(a.session(&t).unwrap().id, kim.id);
        assert!(a.session("nope").is_none());
        let (_, code) = a.start_reset("kim@example.com").unwrap();
        assert_eq!(a.finish_reset("kim@example.com", "000000x", "new password!").unwrap_err(), "account.badCode");
        a.finish_reset("kim@example.com", &code, "new password!").unwrap();
        assert!(a.session(&t).is_none(), "a reset ends the sessions");
        assert!(a.sign_in("kim@example.com", "new password!").is_ok());
        a.get_mut(&kim.id).unwrap().disabled = true;
        assert_eq!(a.sign_in("kim@example.com", "new password!").unwrap_err(), "account.disabled");
        let sso = a.create("lee@corp.example", "Lee", "", "user", true).unwrap();
        assert_eq!(a.sign_in("lee@corp.example", "").unwrap_err(), "account.wrong", "single sign-on accounts have no password");
        assert!(a.remove(&sso.id).is_some() && a.by_email("lee@corp.example").is_none());
        assert!(!a.get(&kim.id).unwrap().view().to_string().contains("pbkdf2"));
    }

    #[test]
    fn email_and_domains() {
        assert!(valid_email("a@b.co") && !valid_email("a@b") && !valid_email("@b.co") && !valid_email("a b@c.de"));
        assert!(domain_ok("", "x@y.z") && domain_ok("corp.example, @other.org", "a@other.org") && !domain_ok("corp.example", "a@evil.example"));
    }
}
