//! The server's settings (data folder / server.json) and its log.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The admin console's first ID and password.
pub const DEFAULT_ADMIN: &str = "admin";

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
    /// The TURN relay (turn.rs) on the meeting port, UDP and TCP: media of windows that cannot reach
    /// each other goes through the server. `turn_address` is the address peers send to (a public
    /// address when the server is behind NAT; empty: `sip_address`, then this computer's address).
    pub turn: bool,
    pub turn_address: String,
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
    /// The admin console's sign-in: an ID and a salted password (admin / admin at first).
    pub admin_user: String,
    pub admin_salt: String,
    pub admin_hash: String,
    /// Which settings changes the program has made to a stored file once (see `migrate`).
    pub settings_version: u32,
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
    /// Days until team chat, the records of meetings, surveys and clips are deleted (0: kept for ever).
    pub keep_team_chat_days: u64,
    pub keep_history_days: u64,
    pub keep_surveys_days: u64,
    pub keep_clips_days: u64,
    /// Clips (clips.rs): on, the largest one, and how much they may take together.
    pub clips: bool,
    pub max_clip_mb: u64,
    pub max_clips_gb: u64,
    /// Documents written together (docs.rs).
    pub docs: bool,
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
    /// User accounts (accounts.rs): "off", "on" (people may sign up and sign in) or "required" (to
    /// start or schedule meetings). `sign_up`: "open", "domains" (only `sign_up_domains`) or "admin"
    /// (only the admin console makes accounts).
    pub accounts: String,
    pub sign_up: String,
    pub sign_up_domains: String,
    /// Two-step sign-in (totp.rs): "off", "optional" (each person may turn it on) or "required" (to
    /// start or schedule meetings). Single sign-on has the provider's own.
    pub two_factor: String,
    /// The console's own second step.
    pub admin_two_factor: crate::totp::TwoFactor,
    /// The organization's directory (ldap.rs): ldap(s)://host[:port] (empty: none), StartTLS on ldap://,
    /// the certificate fingerprint of a server no public authority vouches for, the service sign-in,
    /// where to search, the filter ({login}: what the person typed) and the name and mail attributes.
    pub ldap_url: String,
    pub ldap_starttls: bool,
    pub ldap_fingerprint: String,
    pub ldap_bind_dn: String,
    pub ldap_bind_password: String,
    pub ldap_base: String,
    pub ldap_filter: String,
    pub ldap_name_attr: String,
    pub ldap_mail_attr: String,
    /// The SCIM token's hash (scim.rs; empty: SCIM is off).
    pub scim_hash: String,
    /// Web push to browsers and phones that are closed (push.rs).
    pub push: bool,
    /// Outgoing mail (mail.rs): the SMTP server, its port (0: by `smtp_security`), "starttls", "tls"
    /// or "none", the sign-in and the From address. Empty host: no mail.
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_security: String,
    pub smtp_user: String,
    pub smtp_password: String,
    pub smtp_from: String,
    /// The address people reach this server at, for links in mail and from the REST API
    /// (https://host:port; empty: this computer's address and the meeting port).
    pub public_url: String,
    /// Reminder mails this many minutes before a scheduled meeting (0: none).
    pub reminder_minutes: u64,
    /// Webhooks (webhook.rs): where events are posted, which ones, and the signing secret.
    pub webhooks: Vec<Webhook>,
    /// Keys of the REST API (api.rs): only their hash is kept.
    pub api_keys: Vec<ApiKey>,
    /// Other servers of a cluster (cluster.rs): their address and certificate fingerprint; the
    /// secret every server of the cluster shares; this server's address as the others and the
    /// clients reach it (empty: `public_url`); whether new meetings go to the least busy server.
    pub cluster_peers: Vec<ClusterPeer>,
    pub cluster_secret: String,
    pub cluster_url: String,
    pub cluster_balance: bool,
    /// This server's id in the cluster (made once).
    pub cluster_id: String,
    /// Where the records are kept (db.rs): "sqlite" (a file in the data folder), "mysql", "mariadb",
    /// "postgres" or "mssql"; each engine keeps its own connection settings.
    pub db_kind: String,
    pub db_connections: DbConnections,
}

/// The connection settings of one database engine.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DbConn {
    /// SQLite only: the file (empty: mymeet.db in the data folder; a relative path is in the data folder).
    pub file: String,
    pub host: String,
    /// 0: the engine's own (3306, 5432, 1433).
    pub port: u16,
    pub database: String,
    pub user: String,
    pub password: String,
    /// An encrypted connection (TLS).
    pub tls: bool,
    /// Accept the server's certificate without checking it (a self-signed one).
    pub trust_cert: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DbConnections {
    pub sqlite: DbConn,
    pub mysql: DbConn,
    pub mariadb: DbConn,
    pub postgres: DbConn,
    pub mssql: DbConn,
}

impl Default for DbConnections {
    fn default() -> Self {
        let server = |user: &str| DbConn { host: "localhost".into(), database: "mymeet".into(), user: user.into(), ..DbConn::default() };
        DbConnections { sqlite: DbConn::default(), mysql: server("root"), mariadb: server("root"), postgres: server("postgres"), mssql: DbConn { trust_cert: true, ..server("sa") } }
    }
}

impl DbConnections {
    pub fn get(&self, kind: &str) -> &DbConn {
        match kind {
            "mysql" => &self.mysql,
            "mariadb" => &self.mariadb,
            "postgres" => &self.postgres,
            "mssql" => &self.mssql,
            _ => &self.sqlite,
        }
    }

    pub fn get_mut(&mut self, kind: &str) -> &mut DbConn {
        match kind {
            "mysql" => &mut self.mysql,
            "mariadb" => &mut self.mariadb,
            "postgres" => &mut self.postgres,
            "mssql" => &mut self.mssql,
            _ => &mut self.sqlite,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Webhook {
    pub id: String,
    pub url: String,
    /// Event names, or "*" for all.
    pub events: Vec<String>,
    pub secret: String,
    pub on: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ApiKey {
    pub id: String,
    pub name: String,
    /// The first characters of the key, to tell keys apart in the console.
    pub prefix: String,
    pub hash: String,
    /// "read" or "write".
    pub scope: String,
    pub created_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ClusterPeer {
    /// https://host:port
    pub url: String,
    pub fingerprint: String,
}

/// Every event a webhook can be told of.
pub const WEBHOOK_EVENTS: &[&str] = &[
    "meeting.started", "meeting.ended", "meeting.scheduled", "meeting.unscheduled", "participant.joined", "participant.left",
    "recording.completed", "registration.created", "registration.decided", "account.created", "chat.message",
];

impl Default for Config {
    fn default() -> Self {
        Config {
            name: host_name(),
            port: 47800,
            public: true,
            discovery: true,
            stun: true,
            turn: true,
            turn_address: String::new(),
            sfu: true,
            media_port: 0,
            sfu_from: 5,
            create_policy: "anyone".into(),
            create_salt: String::new(),
            create_hash: String::new(),
            admin_user: DEFAULT_ADMIN.into(),
            admin_salt: String::new(),
            admin_hash: String::new(),
            settings_version: 0,
            max_participants: 50,
            max_meetings: 100,
            max_file_mb: 100,
            max_minutes: 0,
            ice_servers: Vec::new(),
            keep_files_hours: 24,
            keep_recordings_days: 30,
            max_recordings_gb: 20,
            keep_team_chat_days: 0,
            keep_history_days: 0,
            keep_surveys_days: 0,
            keep_clips_days: 0,
            clips: true,
            max_clip_mb: 300,
            max_clips_gb: 20,
            docs: true,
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
            accounts: "on".into(),
            sign_up: "open".into(),
            sign_up_domains: String::new(),
            two_factor: "optional".into(),
            admin_two_factor: Default::default(),
            ldap_url: String::new(),
            ldap_starttls: true,
            ldap_fingerprint: String::new(),
            ldap_bind_dn: String::new(),
            ldap_bind_password: String::new(),
            ldap_base: String::new(),
            ldap_filter: String::new(),
            ldap_name_attr: String::new(),
            ldap_mail_attr: String::new(),
            scim_hash: String::new(),
            push: true,
            smtp_host: String::new(),
            smtp_port: 0,
            smtp_security: "starttls".into(),
            smtp_user: String::new(),
            smtp_password: String::new(),
            smtp_from: String::new(),
            public_url: String::new(),
            reminder_minutes: 15,
            webhooks: Vec::new(),
            api_keys: Vec::new(),
            cluster_peers: Vec::new(),
            cluster_secret: String::new(),
            cluster_url: String::new(),
            cluster_balance: true,
            cluster_id: String::new(),
            db_kind: "sqlite".into(),
            db_connections: DbConnections::default(),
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
    same_bytes(a.as_bytes(), b.as_bytes())
}

pub fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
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

    /// The connection settings of an engine.
    pub fn db_conn(&self, kind: &str) -> &DbConn {
        self.db_connections.get(kind)
    }

    /// Takes database settings: `dbKind`, and `dbConnections` { <kind>: { host, port, database, user,
    /// password, tls, trustCert, file } } (a password is changed only when one is given, cleared with
    /// `clearPassword`).
    pub fn apply_db(&mut self, v: &serde_json::Value) {
        if let Some(k) = v.get("dbKind").and_then(|x| x.as_str()).filter(|k| crate::db::KINDS.contains(k)) {
            self.db_kind = k.to_string();
        }
        let Some(all) = v.get("dbConnections").and_then(|x| x.as_object()) else { return };
        for kind in crate::db::KINDS {
            let Some(c) = all.get(kind).and_then(|x| x.as_object()) else { continue };
            let d = self.db_connections.get_mut(kind);
            let text = |k: &str, max: usize| c.get(k).and_then(|x| x.as_str()).map(|x| x.trim().chars().take(max).collect::<String>());
            if let Some(x) = text("file", 400) {
                d.file = x;
            }
            if let Some(x) = text("host", 200) {
                d.host = x;
            }
            if let Some(x) = c.get("port").and_then(|x| x.as_u64()).filter(|p| *p <= 65535) {
                d.port = x as u16;
            }
            if let Some(x) = text("database", 64) {
                d.database = x;
            }
            if let Some(x) = text("user", 128) {
                d.user = x;
            }
            if let Some(x) = c.get("password").and_then(|x| x.as_str()).filter(|x| !x.is_empty()) {
                d.password = x.chars().take(256).collect();
            }
            if c.get("clearPassword").and_then(|x| x.as_bool()) == Some(true) {
                d.password.clear();
            }
            if let Some(x) = c.get("tls").and_then(|x| x.as_bool()) {
                d.tls = x;
            }
            if let Some(x) = c.get("trustCert").and_then(|x| x.as_bool()) {
                d.trust_cert = x;
            }
        }
    }

    /// The console's ID (any case) and password.
    pub fn check_admin_login(&self, user: &str, password: &str) -> bool {
        let id_ok = same(&user.trim().to_lowercase(), &self.admin_user.to_lowercase());
        // The password is checked either way (the time taken tells nothing).
        self.check_admin(password) && id_ok
    }

    /// The console still has its first sign-in (admin / admin): the GUI asks to change it.
    pub fn admin_is_default(&self) -> bool {
        self.admin_user == DEFAULT_ADMIN && self.check_admin(DEFAULT_ADMIN)
    }

    /// Changes a stored settings file once, when the program's defaults changed:
    /// 1 — the console gets the ID and password admin / admin when it had none;
    /// 2 — only accounts made in the admin console start or schedule meetings.
    pub fn migrate(&mut self) -> bool {
        let before = self.settings_version;
        if self.settings_version < 1 {
            if self.admin_user.trim().is_empty() {
                self.admin_user = DEFAULT_ADMIN.into();
            }
            if self.admin_hash.is_empty() {
                self.set_admin_password(DEFAULT_ADMIN);
            }
            self.settings_version = 1;
        }
        if self.settings_version < 2 {
            self.accounts = "required".into();
            self.sign_up = "admin".into();
            self.settings_version = 2;
        }
        before != self.settings_version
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
            for k in ["createSalt", "createHash", "adminSalt", "adminHash", "aiKey", "ssoClientSecret", "smtpPassword", "clusterSecret", "adminTwoFactor", "ldapBindPassword", "scimHash"] {
                o.remove(k);
            }
            o.insert("smtpPasswordSet".into(), (!self.smtp_password.is_empty()).into());
            o.insert("clusterSecretSet".into(), (!self.cluster_secret.is_empty()).into());
            o.insert("adminTwoFactorOn".into(), self.admin_two_factor.on.into());
            o.insert("ldapPasswordSet".into(), (!self.ldap_bind_password.is_empty()).into());
            o.insert("scimOn".into(), (!self.scim_hash.is_empty()).into());
            // API keys: their names and beginnings, never the hash.
            o.insert("apiKeys".into(), serde_json::Value::Array(self.api_keys.iter().map(|k| serde_json::json!({ "id": k.id, "name": k.name, "prefix": k.prefix, "scope": k.scope, "createdAt": k.created_at })).collect()));
            o.insert("ssoSecretSet".into(), (!self.sso_client_secret.is_empty()).into());
            o.insert("aiKeySet".into(), (!self.ai_key.is_empty()).into());
            o.insert("createPasswordSet".into(), (!self.create_hash.is_empty()).into());
            o.insert("adminPasswordSet".into(), (!self.admin_hash.is_empty()).into());
            o.insert("adminDefault".into(), self.admin_is_default().into());
            // Database passwords: only whether one is kept.
            if let Some(all) = o.get_mut("dbConnections").and_then(|x| x.as_object_mut()) {
                for (_, c) in all.iter_mut() {
                    if let Some(c) = c.as_object_mut() {
                        let set = c.get("password").and_then(|p| p.as_str()).is_some_and(|p| !p.is_empty());
                        c.remove("password");
                        c.insert("passwordSet".into(), set.into());
                    }
                }
            }
        }
        v
    }

    /// What the sockets depend on (lib.rs bind): when it changes, the server opens them again.
    pub fn network(&self) -> (u16, bool, u16, bool, u16, u16) {
        (self.port, self.public, self.sip_port, self.sfu, self.media_port, self.h323_port)
    }

    /// Takes the fields the admin console may change.
    pub fn apply(&mut self, v: &serde_json::Value) {
        self.apply_db(v);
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
        if let Some(x) = b("turn") {
            self.turn = x;
        }
        if let Some(x) = s("turnAddress") {
            let x = x.trim().to_string();
            if x.is_empty() || x.parse::<std::net::IpAddr>().is_ok() {
                self.turn_address = x;
            }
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
            self.keep_recordings_days = x.min(3650);
        }
        if let Some(x) = n("maxRecordingsGb") {
            self.max_recordings_gb = x.clamp(1, 100_000);
        }
        for (k, to) in [("keepTeamChatDays", &mut self.keep_team_chat_days), ("keepHistoryDays", &mut self.keep_history_days), ("keepSurveysDays", &mut self.keep_surveys_days), ("keepClipsDays", &mut self.keep_clips_days)] {
            if let Some(x) = n(k) {
                *to = x.min(36_500);
            }
        }
        if let Some(x) = n("maxClipMb") {
            self.max_clip_mb = x.clamp(1, 4096);
        }
        if let Some(x) = n("maxClipsGb") {
            self.max_clips_gb = x.clamp(1, 100_000);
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
        if let Some(x) = s("accounts").filter(|x| ["off", "on", "required"].contains(&x.as_str())) {
            self.accounts = x;
        }
        if let Some(x) = s("signUp").filter(|x| ["open", "domains", "admin"].contains(&x.as_str())) {
            self.sign_up = x;
        }
        if let Some(x) = s("signUpDomains") {
            self.sign_up_domains = x.trim().chars().take(400).collect();
        }
        if let Some(x) = s("twoFactor").filter(|x| ["off", "optional", "required"].contains(&x.as_str())) {
            self.two_factor = x;
        }
        if let Some(x) = b("clips") {
            self.clips = x;
        }
        if let Some(x) = b("docs") {
            self.docs = x;
        }
        if let Some(x) = b("push") {
            self.push = x;
        }
        if let Some(x) = s("ldapUrl") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::ldap::parse_url(&x).is_some() {
                self.ldap_url = x;
            }
        }
        if let Some(x) = b("ldapStarttls") {
            self.ldap_starttls = x;
        }
        if let Some(x) = s("ldapFilter") {
            let x = x.trim().to_string();
            if x.is_empty() || (x.contains("{login}") && crate::ldap::filter(&x.replace("{login}", "x")).is_some()) {
                self.ldap_filter = x.chars().take(1000).collect();
            }
        }
        let text = |k: &str, to: &mut String, max: usize| {
            if let Some(x) = s(k) {
                *to = x.trim().chars().take(max).collect();
            }
        };
        text("ldapFingerprint", &mut self.ldap_fingerprint, 120);
        text("ldapBindDn", &mut self.ldap_bind_dn, 400);
        text("ldapBase", &mut self.ldap_base, 400);
        text("ldapNameAttr", &mut self.ldap_name_attr, 60);
        text("ldapMailAttr", &mut self.ldap_mail_attr, 60);
        if let Some(x) = s("ldapBindPassword") {
            self.ldap_bind_password = x.chars().take(400).collect();
        }
        if let Some(x) = s("smtpHost") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::sip::valid_host_port(&x) {
                self.smtp_host = x;
            }
        }
        if let Some(x) = n("smtpPort").filter(|p| *p <= 65535) {
            self.smtp_port = x as u16;
        }
        if let Some(x) = s("smtpSecurity").filter(|x| ["starttls", "tls", "none"].contains(&x.as_str())) {
            self.smtp_security = x;
        }
        if let Some(x) = s("smtpUser") {
            self.smtp_user = x.trim().chars().take(200).collect();
        }
        if let Some(x) = s("smtpPassword") {
            self.smtp_password = x.chars().take(400).collect();
        }
        if let Some(x) = s("smtpFrom") {
            let x = x.trim().to_string();
            if x.is_empty() || crate::accounts::valid_email(&crate::mail::address_of(&x)) {
                self.smtp_from = x.chars().take(200).collect();
            }
        }
        if let Some(x) = s("publicUrl") {
            let x = x.trim().trim_end_matches('/').to_string();
            if x.is_empty() || crate::outnet::parse_url(&x).is_some_and(|u| u.scheme == "https" || u.scheme == "http") {
                self.public_url = x;
            }
        }
        if let Some(x) = n("reminderMinutes") {
            self.reminder_minutes = x.min(7 * 24 * 60);
        }
        if let Some(list) = v.get("webhooks").and_then(|x| x.as_array()) {
            let old = std::mem::take(&mut self.webhooks);
            for w in list.iter().take(20) {
                let url = w.get("url").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                if !crate::outnet::parse_url(&url).is_some_and(|u| u.scheme == "https" || u.scheme == "http") {
                    continue;
                }
                let id = w.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let kept = old.iter().find(|o| !id.is_empty() && o.id == id);
                let events: Vec<String> = w.get("events").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|e| e.as_str()).filter(|e| *e == "*" || WEBHOOK_EVENTS.contains(e)).map(str::to_string).collect()).unwrap_or_default();
                self.webhooks.push(Webhook {
                    id: kept.map(|k| k.id.clone()).unwrap_or_else(|| new_salt()[..12].to_string()),
                    url,
                    events: if events.is_empty() { vec!["*".into()] } else { events },
                    secret: kept.map(|k| k.secret.clone()).unwrap_or_else(|| format!("whsec_{}", new_salt())),
                    on: w.get("on").and_then(|x| x.as_bool()).unwrap_or(true),
                });
            }
        }
        if let Some(list) = v.get("clusterPeers").and_then(|x| x.as_array()) {
            self.cluster_peers = list
                .iter()
                .take(32)
                .filter_map(|p| {
                    let url = p.get("url").and_then(|x| x.as_str())?.trim().trim_end_matches('/').to_string();
                    let fingerprint = p.get("fingerprint").and_then(|x| x.as_str()).unwrap_or("").trim().to_ascii_uppercase();
                    (crate::outnet::parse_url(&url).is_some_and(|u| u.scheme == "https") && fingerprint.len() == 95).then_some(ClusterPeer { url, fingerprint })
                })
                .collect();
        }
        if let Some(x) = s("clusterSecret") {
            self.cluster_secret = x.trim().chars().take(200).collect();
        }
        if let Some(x) = s("clusterUrl") {
            let x = x.trim().trim_end_matches('/').to_string();
            if x.is_empty() || crate::outnet::parse_url(&x).is_some_and(|u| u.scheme == "https") {
                self.cluster_url = x;
            }
        }
        if let Some(x) = b("clusterBalance") {
            self.cluster_balance = x;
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
