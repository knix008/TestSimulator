//! The server's settings (data folder / server.json) and its log.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// The name clients see (LAN discovery, the join page).
    pub name: String,
    pub port: u16,
    /// Listen on every address (false: only this computer).
    pub public: bool,
    pub discovery: bool,
    pub stun: bool,
    /// The media router (sfu.rs): large meetings send their media through the server. `media_port`
    /// is its UDP port (0: the meeting port + 2), `sfu_from` how many people make a meeting on
    /// "auto" switch to it.
    pub sfu: bool,
    pub media_port: u16,
    pub sfu_from: u64,
    /// Who may start meetings: "anyone" or "password" (create_password).
    pub create_policy: String,
    pub create_salt: String,
    pub create_hash: String,
    pub admin_salt: String,
    pub admin_hash: String,
    pub max_participants: usize,
    pub max_meetings: usize,
    /// Largest chat file, in MB.
    pub max_file_mb: u64,
    /// A meeting ends after this many minutes (0 = no limit).
    pub max_minutes: u64,
    /// More ICE servers handed to clients (e.g. a TURN relay): [{urls, username, credential}].
    pub ice_servers: Vec<serde_json::Value>,
    pub keep_files_hours: u64,
    /// Cloud recordings older than this many days are deleted.
    pub keep_recordings_days: u64,
    /// No new cloud recording once the recordings take this many GB.
    pub max_recordings_gb: u64,
    /// The AI service for summaries and caption translation (chat completions; empty = built-in summary only).
    pub ai_url: String,
    pub ai_model: String,
    /// The model the service turns speech into text with (captions made on the server; empty: "default").
    pub ai_stt_model: String,
    pub ai_key: String,
    /// Joining by phone: the SIP port (UDP, 0 = off) and the phone number a SIP trunk brings to it (shown in invitations).
    pub sip_port: u16,
    /// H.323 call signalling (TCP) for room systems; 0 = off.
    pub h323_port: u16,
    pub sip_number: String,
    /// The address callers' phones send sound to (a public address when the server is behind NAT;
    /// empty: the address the call came in on).
    pub sip_address: String,
    /// Calling out (the host's "call a phone"): the SIP trunk or PBX that places calls to phone
    /// numbers, host[:port]; empty: only full SIP addresses (number@host) can be called.
    pub sip_trunk: String,
    /// H.323 gatekeeper (RAS), host[:port] (UDP 1719 when none is given); empty: none.
    pub h323_gatekeeper: String,
    /// The aliases the server registers there, comma-separated (digits: dialled digits, anything
    /// else an H.323 ID); empty: the server's name.
    pub h323_alias: String,
    /// Single sign-on (sso.rs): "off", "optional" (people may sign in), "create" (signing in to start
    /// or schedule meetings) or "required" (also to join).
    pub sso_policy: String,
    /// The OpenID provider (issuer URL), this server's client id and secret there, and the email
    /// domains let in (comma-separated; empty: any).
    pub sso_issuer: String,
    pub sso_client_id: String,
    pub sso_client_secret: String,
    pub sso_domains: String,
    /// "oidc" (OpenID Connect, the fields above) or "saml" (SAML 2.0: the provider's sign-in address,
    /// its signing certificate (PEM), its entity ID (checked when set) and this server's entity ID
    /// (empty: its metadata address)).
    pub sso_protocol: String,
    pub saml_idp_url: String,
    pub saml_idp_cert: String,
    pub saml_idp_entity: String,
    pub saml_sp_entity: String,
    /// The UDP ports calls' sound (RTP) may use (0, 0: any free port).
    pub rtp_port_min: u16,
    pub rtp_port_max: u16,
    /// The browser client's folder (its web build), served at / (empty: a page that says how to join).
    pub web_root: String,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            name: host_name(),
            port: 47800,
            public: true,
            discovery: true,
            stun: true,
            sfu: true,
            media_port: 0,
            sfu_from: 5,
            create_policy: "anyone".into(),
            create_salt: String::new(),
            create_hash: String::new(),
            admin_salt: String::new(),
            admin_hash: String::new(),
            max_participants: 50,
            max_meetings: 100,
            max_file_mb: 100,
            max_minutes: 0,
            ice_servers: Vec::new(),
            keep_files_hours: 24,
            keep_recordings_days: 30,
            max_recordings_gb: 20,
            ai_url: String::new(),
            ai_model: String::new(),
            ai_stt_model: String::new(),
            ai_key: String::new(),
            sip_port: 5060,
            h323_port: 1720,
            sip_number: String::new(),
            sip_address: String::new(),
            sip_trunk: String::new(),
            h323_gatekeeper: String::new(),
            h323_alias: String::new(),
            sso_policy: "off".into(),
            sso_issuer: String::new(),
            sso_client_id: String::new(),
            sso_client_secret: String::new(),
            sso_domains: String::new(),
            sso_protocol: "oidc".into(),
            saml_idp_url: String::new(),
            saml_idp_cert: String::new(),
            saml_idp_entity: String::new(),
            saml_sp_entity: String::new(),
            rtp_port_min: 0,
            rtp_port_max: 0,
            web_root: String::new(),
        }
    }
}

pub fn host_name() -> String {
    std::env::var("MYMEET_HOST_NAME")
        .or_else(|_| std::env::var("COMPUTERNAME"))
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "MyNetMeetingServer".into())
}

/// The data folder: MYMEET_DATA_DIR, or the user's data folder / MyNetMeetingServer.
pub fn default_data_dir() -> PathBuf {
    std::env::var_os("MYMEET_DATA_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("MyNetMeetingServer"))
}

pub fn salted(salt: &str, secret: &str) -> String {
    let mut h = Sha256::new();
    h.update(salt.as_bytes());
    h.update(b"\0");
    h.update(secret.as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn new_salt() -> String {
    use rand::Rng;
    let bytes: [u8; 16] = rand::thread_rng().gen();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Compares two strings in time that does not depend on where they differ.
pub fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

impl Config {
    pub fn load(path: &Path) -> Config {
        std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(path, serde_json::to_string_pretty(self).unwrap_or_default())
    }

    pub fn set_admin_password(&mut self, password: &str) {
        if password.is_empty() {
            self.admin_salt.clear();
            self.admin_hash.clear();
        } else {
            self.admin_salt = new_salt();
            self.admin_hash = salted(&self.admin_salt, password);
        }
    }

    pub fn check_admin(&self, password: &str) -> bool {
        !self.admin_hash.is_empty() && same(&salted(&self.admin_salt, password), &self.admin_hash)
    }

    pub fn set_create_password(&mut self, password: &str) {
        if password.is_empty() {
            self.create_salt.clear();
            self.create_hash.clear();
        } else {
            self.create_salt = new_salt();
            self.create_hash = salted(&self.create_salt, password);
        }
    }

    pub fn may_create(&self, password: &str) -> bool {
        self.create_policy != "password" || (!self.create_hash.is_empty() && same(&salted(&self.create_salt, password), &self.create_hash))
    }

    /// What the admin console shows and may change (no password hashes).
    pub fn public_view(&self) -> serde_json::Value {
        let mut v = serde_json::to_value(self).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            for k in ["createSalt", "createHash", "adminSalt", "adminHash", "aiKey", "ssoClientSecret"] {
                o.remove(k);
            }
            o.insert("ssoSecretSet".into(), (!self.sso_client_secret.is_empty()).into());
            o.insert("aiKeySet".into(), (!self.ai_key.is_empty()).into());
            o.insert("createPasswordSet".into(), (!self.create_hash.is_empty()).into());
            o.insert("adminPasswordSet".into(), (!self.admin_hash.is_empty()).into());
        }
        v
    }

    /// What the sockets depend on (lib.rs bind): when it changes, the server opens them again.
    pub fn network(&self) -> (u16, bool, u16, bool, u16, u16) {
        (self.port, self.public, self.sip_port, self.sfu, self.media_port, self.h323_port)
    }

    /// Takes the fields the admin console may change.
    pub fn apply(&mut self, v: &serde_json::Value) {
        let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
        let b = |k: &str| v.get(k).and_then(|x| x.as_bool());
        let n = |k: &str| v.get(k).and_then(|x| x.as_u64());
        if let Some(x) = s("name").filter(|x| !x.trim().is_empty()) {
            self.name = x.trim().chars().take(60).collect();
        }
        if let Some(x) = n("port").filter(|p| (1..=65535).contains(p)) {
            self.port = x as u16;
        }
        if let Some(x) = b("public") {
            self.public = x;
        }
        if let Some(x) = b("discovery") {
            self.discovery = x;
        }
        if let Some(x) = b("sfu") {
            self.sfu = x;
        }
        if let Some(x) = n("mediaPort").filter(|p| *p <= 65535) {
            self.media_port = x as u16;
        }
        if let Some(x) = n("sfuFrom") {
            self.sfu_from = x.clamp(2, 1000);
        }
        if let Some(x) = b("stun") {
            self.stun = x;
        }
        if let Some(x) = s("createPolicy").filter(|x| x == "anyone" || x == "password") {
            self.create_policy = x;
        }
        if let Some(x) = n("maxParticipants") {
            self.max_participants = x.clamp(2, 500) as usize;
        }
        if let Some(x) = n("maxMeetings") {
            self.max_meetings = x.clamp(1, 10_000) as usize;
        }
        if let Some(x) = n("maxFileMb") {
            self.max_file_mb = x.clamp(1, 4096);
        }
        if let Some(x) = n("maxMinutes") {
            self.max_minutes = x.min(24 * 60);
        }
        if let Some(x) = n("keepFilesHours") {
            self.keep_files_hours = x.clamp(1, 24 * 30);
        }
        if let Some(x) = n("keepRecordingsDays") {
            self.keep_recordings_days = x.clamp(1, 3650);
        }
        if let Some(x) = n("maxRecordingsGb") {
            self.max_recordings_gb = x.clamp(1, 100_000);
        }
        if let Some(x) = s("aiUrl") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::outnet::parse_url(&x).is_some_and(|u| u.scheme == "http" || u.scheme == "https") {
                self.ai_url = x;
            }
        }
        if let Some(x) = s("aiSttModel") {
            self.ai_stt_model = x.trim().chars().take(120).collect();
        }
        if let Some(x) = s("aiModel") {
            self.ai_model = x.trim().chars().take(120).collect();
        }
        if let Some(x) = s("aiKey") {
            self.ai_key = x.trim().to_string();
        }
        if let Some(x) = n("sipPort").filter(|p| *p <= 65535) {
            self.sip_port = x as u16;
        }
        if let Some(x) = n("h323Port").filter(|p| *p <= 65535) {
            self.h323_port = x as u16;
        }
        if let Some(x) = s("sipNumber") {
            self.sip_number = x.trim().chars().take(40).collect();
        }
        if let Some(x) = s("ssoPolicy").filter(|x| ["off", "optional", "create", "required"].contains(&x.as_str())) {
            self.sso_policy = x;
        }
        if let Some(x) = s("ssoIssuer") {
            let x = x.trim().trim_end_matches('/').to_string();
            if x.is_empty() || crate::sso::issuer_ok(&x) {
                self.sso_issuer = x;
            }
        }
        if let Some(x) = s("ssoClientId") {
            self.sso_client_id = x.trim().chars().take(200).collect();
        }
        if let Some(x) = s("ssoClientSecret") {
            self.sso_client_secret = x.trim().chars().take(400).collect();
        }
        if let Some(x) = s("ssoDomains") {
            self.sso_domains = x.trim().chars().take(400).collect();
        }
        if let Some(x) = s("ssoProtocol").filter(|x| x == "oidc" || x == "saml") {
            self.sso_protocol = x;
        }
        if let Some(x) = s("samlIdpUrl") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::outnet::parse_url(&x).is_some_and(|u| u.scheme == "https" || u.scheme == "http") {
                self.saml_idp_url = x;
            }
        }
        if let Some(x) = s("samlIdpCert") {
            let x = x.trim().to_string();
            let x = if x.is_empty() || x.contains("-----BEGIN") { x } else { format!("-----BEGIN CERTIFICATE-----\n{x}\n-----END CERTIFICATE-----") };
            if x.is_empty() || crate::xmlsig::cert_key(&x).is_ok() {
                self.saml_idp_cert = x;
            }
        }
        if let Some(x) = s("samlIdpEntity") {
            self.saml_idp_entity = x.trim().chars().take(400).collect();
        }
        if let Some(x) = s("samlSpEntity") {
            self.saml_sp_entity = x.trim().chars().take(400).collect();
        }
        if let Some(x) = s("sipTrunk") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::sip::valid_host_port(&x) {
                self.sip_trunk = x;
            }
        }
        if let Some(x) = s("h323Gatekeeper") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::sip::valid_host_port(&x) {
                self.h323_gatekeeper = x;
            }
        }
        if let Some(x) = s("h323Alias") {
            self.h323_alias = x.split(',').map(|a| a.trim().chars().filter(|c| !c.is_control()).take(64).collect::<String>()).filter(|a| !a.is_empty()).take(8).collect::<Vec<_>>().join(", ");
        }
        if let Some(x) = s("sipAddress") {
            let x = x.trim().to_string();
            if x.is_empty() || x.parse::<std::net::IpAddr>().is_ok() {
                self.sip_address = x;
            }
        }
        if let (Some(a), Some(b)) = (n("rtpPortMin"), n("rtpPortMax")) {
            if (a == 0 && b == 0) || (1024..=65535).contains(&a) && (a..=65535).contains(&b) && b - a >= 1 {
                self.rtp_port_min = a as u16;
                self.rtp_port_max = b as u16;
            }
        }
        if let Some(x) = s("webRoot") {
            self.web_root = x.trim().to_string();
        }
        if let Some(list) = v.get("iceServers").and_then(|x| x.as_array()) {
            self.ice_servers = list.iter().filter(|e| e.get("urls").is_some()).cloned().collect();
        }
    }
}

// ───────── the log

#[derive(Clone, Debug, Serialize)]
pub struct LogEntry {
    pub id: u64,
    pub at: u64,
    pub level: &'static str,
    pub text: String,
}

pub struct Log {
    entries: Mutex<(u64, VecDeque<LogEntry>)>,
    pub quiet: bool,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Log {
    pub fn new(quiet: bool) -> Log {
        Log { entries: Mutex::new((0, VecDeque::new())), quiet }
    }

    pub fn add(&self, level: &'static str, text: impl Into<String>) {
        let text = text.into();
        if !self.quiet {
            println!("[{level}] {text}");
        }
        let mut e = self.entries.lock().unwrap();
        e.0 += 1;
        let id = e.0;
        e.1.push_back(LogEntry { id, at: now_ms(), level, text });
        if e.1.len() > 2000 {
            e.1.pop_front();
        }
    }

    pub fn info(&self, text: impl Into<String>) {
        self.add("info", text);
    }
    pub fn warn(&self, text: impl Into<String>) {
        self.add("warn", text);
    }
    pub fn error(&self, text: impl Into<String>) {
        self.add("error", text);
    }

    pub fn after(&self, id: u64) -> Vec<LogEntry> {
        self.entries.lock().unwrap().1.iter().filter(|e| e.id > id).cloned().collect()
    }

    pub fn clear(&self) {
        self.entries.lock().unwrap().1.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_are_salted_and_checked() {
        let mut c = Config::default();
        assert!(!c.check_admin("x"), "no admin password: nobody gets in");
        c.set_admin_password("secret");
        assert!(c.check_admin("secret") && !c.check_admin("Secret"));
        assert!(!c.public_view().to_string().contains(&c.admin_hash));
        assert!(c.may_create(""));
        c.create_policy = "password".into();
        assert!(!c.may_create(""));
        c.set_create_password("go");
        assert!(c.may_create("go") && !c.may_create("no"));
    }

    #[test]
    fn apply_keeps_limits() {
        let mut c = Config::default();
        c.apply(&serde_json::json!({ "maxParticipants": 1, "port": 0, "name": "  ", "createPolicy": "x", "maxFileMb": 99999 }));
        assert_eq!(c.max_participants, 2);
        assert_eq!(c.port, 47800);
        assert!(!c.name.trim().is_empty());
        assert_eq!(c.create_policy, "anyone");
        assert_eq!(c.max_file_mb, 4096);
        c.apply(&serde_json::json!({ "aiUrl": "ftp://x", "aiKey": "secret", "sipPort": 5070 }));
        assert_eq!((c.ai_url.as_str(), c.sip_port), ("", 5070), "only http(s) AI services");
        c.apply(&serde_json::json!({ "aiUrl": "http://127.0.0.1:11434/v1" }));
        assert_eq!(c.ai_url, "http://127.0.0.1:11434/v1");
        let v = c.public_view();
        assert!(v.get("aiKey").is_none() && v["aiKeySet"] == true, "the key is not shown");
    }
}
