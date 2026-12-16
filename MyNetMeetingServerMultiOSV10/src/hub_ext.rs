//! The hub's newer duties, beside hub.rs: user accounts (accounts.rs), mail (mail.rs), webhook
//! events (webhook.rs), reminders and invitations, and sending windows to the server of a
//! cluster that holds their meeting (cluster.rs).

use crate::accounts::{domain_ok, valid_email, Account};
use crate::config::{now_ms, Config};
use crate::hub::{b, clean, n, s, Hub, Scheduled, State};
use crate::mail::{compose, Mail};
use crate::model::{new_code, Settings};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::Duration;

/// The next time a scheduled meeting begins at or after `from` (None: a one-time meeting that is
/// over, or a personal room, which has no time).
pub fn next_start(m: &Scheduled, from: u64) -> Option<u64> {
    if m.repeat == "always" {
        return None;
    }
    if m.start >= from {
        return Some(m.start);
    }
    let step: u64 = match m.repeat.as_str() {
        "daily" => 86_400_000,
        "weekly" => 7 * 86_400_000,
        "monthly" => {
            // The same day of the month (calendar months).
            let mut t = m.start;
            for _ in 0..1200 {
                if t >= from {
                    return Some(t);
                }
                t = add_month(t);
            }
            return None;
        }
        _ => return None,
    };
    let k = (from - m.start).div_ceil(step);
    Some(m.start + k * step)
}

fn add_month(ms: u64) -> u64 {
    let days = (ms / 86_400_000) as i64;
    let rem = ms % 86_400_000;
    let (y, mo, d) = civil(days);
    let (y2, m2) = if mo == 12 { (y + 1, 1) } else { (y, mo + 1) };
    let dim = [31, if (y2 % 4 == 0 && y2 % 100 != 0) || y2 % 400 == 0 { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(m2 - 1) as usize];
    let day = d.min(dim);
    (crate::calendar::days_from_civil(y2, m2, day) as u64) * 86_400_000 + rem
}

fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

impl Hub {
    /// Where people reach this server: the settings' public address, or this computer's address
    /// toward the network and the meeting port.
    pub fn base_url(&self) -> String {
        let cfg = self.cfg();
        if !cfg.public_url.is_empty() {
            return cfg.public_url.trim_end_matches('/').to_string();
        }
        let addr = crate::admin::reachable(cfg.public).into_iter().next().unwrap_or_else(|| "127.0.0.1".into());
        let host = if addr.contains(':') { format!("[{addr}]") } else { addr };
        format!("https://{host}:{}", cfg.port)
    }

    /// A meeting's join link (with the passcode when it is given).
    pub fn join_url(&self, code: &str, passcode: &str) -> String {
        let base = self.base_url();
        if passcode.is_empty() {
            format!("{base}/#{code}")
        } else {
            format!("{base}/#{code}?pwd={}", passcode.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>())
        }
    }

    // ───────── the database (db.rs, store.rs)

    /// Writes every record set again (into a database just chosen).
    pub(crate) fn save_all(&self) {
        let st = self.state.lock().unwrap();
        self.save_scheduled(&st);
        self.save_history(&st);
        self.save_registrants(&st);
        self.save_caldav(&st);
        self.save_team(&st);
        self.save_accounts(&st);
        self.save_boards(&st);
        self.save_surveys(&st);
        self.save_docs(&st);
        self.move_docs(&st);
        self.save_clips(&st);
        self.save_retention(&st);
        // What is drawn on the kept whiteboards moves along.
        for x in &st.boards {
            let path = self.data_dir.join("boards").join(format!("{}.json", x.id));
            if let Some(text) = crate::store::read(&path) {
                let _ = crate::store::write(&path, &text);
            }
        }
        drop(st);
        self.save_push();
        self.media.lock().unwrap().save();
        self.sso.save_now();
    }

    /// Opens the database the settings choose and keeps the records there from now on; the records
    /// there are now are written into it. Returns the engine's name and version.
    pub(crate) fn use_database(&self, cfg: &Config) -> Result<String, String> {
        let mut db = crate::db::open_configured(cfg, &self.data_dir).map_err(|e| format!("db.connect: {e}"))?;
        let version = db.version().unwrap_or_default();
        crate::store::attach(&self.data_dir, &cfg.db_kind, db);
        self.save_all();
        self.log.info(format!("Records are kept in {version}"));
        Ok(version)
    }

    /// What the console shows: the engine in use, its version, the record sets, the last error.
    pub(crate) fn database_status(&self) -> Value {
        let cfg = self.cfg();
        match crate::store::attached(&self.data_dir) {
            Some(a) => {
                let mut db = a.db.lock().unwrap();
                let version = db.version().unwrap_or_else(|e| format!("? ({e})"));
                let names = db.names().unwrap_or_default();
                drop(db);
                let error = a.error.lock().unwrap().clone();
                json!({ "kind": a.kind, "chosen": cfg.db_kind, "version": version, "records": names, "error": error, "on": true, "location": crate::db::location(&a.kind, cfg.db_conn(&a.kind), &self.data_dir) })
            }
            None => json!({ "kind": "files", "chosen": cfg.db_kind, "version": "", "records": [], "error": "", "on": false, "location": self.data_dir.display().to_string() }),
        }
    }

    pub fn save_accounts(&self, st: &State) {
        st.accounts.save(&self.data_dir.join("accounts.json"));
    }

    /// Sends a mail on a thread of its own (tried three times). Nothing when mail is not set up.
    pub fn mail(&self, m: Mail) {
        let cfg = self.cfg();
        if !crate::mail::configured(&cfg) || m.to.is_empty() {
            return;
        }
        let weak = self.this.get().cloned();
        std::thread::spawn(move || {
            let mut last = String::new();
            for wait in [0u64, 15, 60] {
                std::thread::sleep(Duration::from_secs(wait));
                let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) else { return };
                match crate::mail::send(&hub.cfg(), &m) {
                    Ok(()) => {
                        hub.log.info(format!("Mail \"{}\" sent to {}", m.subject, m.to.join(", ")));
                        return;
                    }
                    Err(e) => last = e,
                }
            }
            if let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) {
                hub.log.warn(format!("Mail \"{}\" to {} could not be sent: {last}", m.subject, m.to.join(", ")));
            }
        });
    }

    /// Tells the webhooks that want it (each on its own thread).
    pub fn event(&self, name: &str, data: Value) {
        let cfg = self.cfg();
        for hook in cfg.webhooks.iter().filter(|h| crate::webhook::wants(h, name)) {
            let (hook, server, name, data) = (hook.clone(), cfg.name.clone(), name.to_string(), data.clone());
            let weak = self.this.get().cloned();
            std::thread::spawn(move || {
                let record = crate::webhook::deliver(&hook, &server, &name, &data, &[5, 30]);
                if let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) {
                    if record["ok"] != true {
                        hub.log.warn(format!("Webhook {} ({name}) failed: {}", hook.url, record["error"].as_str().unwrap_or("")));
                    }
                    hub.deliveries.add(record);
                }
            });
        }
    }

    // ───────── accounts

    /// What the account's owner sees of it: with its personal room's host key.
    pub(crate) fn me_view(st: &State, a: &Account) -> Value {
        let mut v = a.view();
        v["pmiHostKey"] = json!(st.scheduled.iter().find(|x| x.code == a.pmi).map(|x| x.host_key.clone()).unwrap_or_default());
        v
    }

    /// The account's personal room: a code of its own that is always there.
    pub(crate) fn make_pmi(&self, st: &mut State, account: &str) {
        let Some(a) = st.accounts.get(account).cloned() else { return };
        if !a.pmi.is_empty() && st.scheduled.iter().any(|x| x.code == a.pmi) {
            return;
        }
        let taken = |c: &str| st.meetings.contains_key(c) || st.scheduled.iter().any(|x| x.code == c) || self.cluster.taken(c);
        let code = new_code(&taken);
        let settings = Settings { waiting_room: true, ..Settings::default() };
        st.scheduled.push(Scheduled {
            code: code.clone(),
            title: format!("{} — personal room", a.name),
            passcode_salt: String::new(),
            passcode_hash: String::new(),
            host_key: crate::config::new_salt(),
            start: now_ms(),
            minutes: 60,
            repeat: "always".into(),
            settings,
            created_at: now_ms(),
            owner: a.name.clone(),
            calendar: String::new(),
            account: account.to_string(),
            invitees: Vec::new(),
        });
        self.save_scheduled(st);
        if let Some(acc) = st.accounts.get_mut(account) {
            acc.pmi = code.clone();
            if !acc.meetings.contains(&code) {
                acc.meetings.push(code);
            }
        }
    }

    /// Signs the connection in to an account: its name, the answer with a session token (none for
    /// a sign-in by single sign-on, whose own token stands).
    pub(crate) fn signed_in(&self, st: &mut State, id: u64, account: &str, token: Option<String>) {
        self.make_pmi(st, account);
        let Some(a) = st.accounts.get(account).cloned() else { return };
        let c = st.clients.get_mut(&id).unwrap();
        c.account = Some(a.id.clone());
        if c.meeting.is_none() {
            c.name = a.name.clone();
        }
        self.save_accounts(st);
        let me = Self::me_view(st, &a);
        Self::send(st, id, &json!({ "t": "account", "op": "signedIn", "token": token, "me": me }));
    }

    /// The account of an email signed in by single sign-on (made at its first sign-in).
    pub(crate) fn link_sso_account(&self, st: &mut State, cfg: &Config, id: u64, who: &crate::sso::Identity) {
        if cfg.accounts == "off" || who.email.is_empty() {
            return;
        }
        let account = match st.accounts.by_email(&who.email) {
            Some(a) if a.disabled => return,
            Some(a) => a.id.clone(),
            None => match st.accounts.create(&who.email, &who.name, "", "user", true) {
                Ok(a) => {
                    self.log.info(format!("Account made for {} by single sign-on", a.email));
                    self.event("account.created", json!({ "id": a.id, "email": a.email, "name": a.name, "sso": true }));
                    a.id
                }
                Err(_) => return,
            },
        };
        self.signed_in(st, id, &account, None);
    }

    /// Whether the connection may sign up with this email (the settings' policy).
    fn sign_up_allowed(cfg: &Config, email: &str) -> Result<(), &'static str> {
        match cfg.sign_up.as_str() {
            "admin" => Err("account.closed"),
            "domains" if !domain_ok(&cfg.sign_up_domains, email) || cfg.sign_up_domains.trim().is_empty() => Err("account.domain"),
            _ => Ok(()),
        }
    }

    /// account {op, …}: sign up, sign in, the session, the account's meetings, the password.
    pub(crate) fn account_msg(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        let op = s(v, "op");
        if cfg.accounts == "off" {
            return Self::error(st, id, "account.off");
        }
        let me = st.clients[&id].account.clone();
        match op.as_str() {
            "signUp" => {
                let email = clean(&s(v, "email"), 120).to_lowercase();
                if let Err(e) = Self::sign_up_allowed(cfg, &email) {
                    return Self::error(st, id, e);
                }
                match st.accounts.create(&email, &clean(&s(v, "name"), 60), &s(v, "password"), "user", false) {
                    Ok(a) => {
                        let device = st.clients[&id].device.clone();
                        let token = st.accounts.new_session(&a.id, &device);
                        self.log.info(format!("{} signed up", a.email));
                        self.event("account.created", json!({ "id": a.id, "email": a.email, "name": a.name, "sso": false }));
                        self.signed_in(st, id, &a.id, Some(token));
                        let base = self.base_url();
                        self.mail(compose(vec![a.email.clone()], &format!("{} — welcome · 가입을 환영합니다", cfg.name), &format!("Welcome, {} · 환영합니다", a.name), &["Your account is ready. You can start and schedule meetings, and your personal room is always there.".into(), "계정이 만들어졌습니다. 회의를 시작하고 예약할 수 있으며, 개인 회의실이 언제나 준비되어 있습니다.".into()], Some(("Open · 열기", &base)), &cfg.name));
                    }
                    Err(e) => Self::error(st, id, e),
                }
            }
            "signIn" => {
                let now = now_ms();
                let (fails, since) = st.clients[&id].login_fails;
                if fails >= 5 && now < since + 60_000 {
                    return Self::error(st, id, "account.tooMany");
                }
                // The ID the console gave, or the email.
                let key = if s(v, "login").trim().is_empty() { s(v, "email") } else { s(v, "login") };
                let code = s(v, "code");
                let result = st.accounts.sign_in(&key, &s(v, "password")).map(|a| a.id.clone());
                match result {
                    Ok(aid) => self.password_ok(st, id, &aid, &code),
                    // Not one kept here: the organization's directory may know them.
                    Err("account.wrong") if crate::ldap::configured(cfg) => self.ldap_sign_in(id, cfg, key, s(v, "password"), code),
                    Err(e) => {
                        self.log.warn(format!("Wrong sign-in for {} from {}", clean(&key, 120), st.clients[&id].address));
                        self.login_failed(st, id, e);
                    }
                }
            }
            "resume" => {
                let aid = st.accounts.session(&s(v, "token")).map(|a| a.id.clone());
                match aid {
                    Some(aid) => self.signed_in(st, id, &aid, None),
                    None => Self::error(st, id, "account.expired"),
                }
            }
            "signOut" => {
                st.accounts.end_session(&s(v, "token"));
                st.clients.get_mut(&id).unwrap().account = None;
                self.save_accounts(st);
                Self::send(st, id, &json!({ "t": "account", "op": "signedOut" }));
            }
            "forgot" => {
                if !crate::mail::configured(cfg) {
                    return Self::error(st, id, "mail.off");
                }
                let email = clean(&s(v, "email"), 120);
                if let Some((a, code)) = st.accounts.start_reset(&email) {
                    self.save_accounts(st);
                    self.mail(compose(
                        vec![a.email.clone()],
                        &format!("{} — password reset code · 비밀번호 재설정 코드", cfg.name),
                        &code.to_string(),
                        &[format!("Your code to set a new password is {code}. It is good for 30 minutes."), format!("새 비밀번호를 정하는 코드는 {code} 입니다. 30분 동안 쓸 수 있습니다."), "If you did not ask for it, you can ignore this mail. · 요청하지 않았다면 이 메일을 무시하세요.".into()],
                        None,
                        &cfg.name,
                    ));
                }
                // The same answer whether or not the address has an account.
                Self::send(st, id, &json!({ "t": "account", "op": "resetSent" }));
            }
            "reset" => match st.accounts.finish_reset(&s(v, "email"), &s(v, "code"), &s(v, "password")) {
                // The second step is not skipped by a new password: they sign in with both.
                Ok(aid) if st.accounts.get(&aid).is_some_and(|a| a.two_factor.on) => {
                    self.save_accounts(st);
                    Self::send(st, id, &json!({ "t": "account", "op": "passwordReset" }));
                }
                Ok(aid) => {
                    let device = st.clients[&id].device.clone();
                    let token = st.accounts.new_session(&aid, &device);
                    self.signed_in(st, id, &aid, Some(token));
                }
                Err(e) => Self::error(st, id, e),
            },
            _ => {
                // The rest is for a signed-in connection.
                let Some(aid) = me else { return Self::error(st, id, "account.signInFirst") };
                self.account_own(st, cfg, id, &aid, &op, v);
            }
        }
    }

    fn account_own(&self, st: &mut State, cfg: &Config, id: u64, aid: &str, op: &str, v: &Value) {
        match op {
            "me" => {
                let Some(a) = st.accounts.get(aid).cloned() else { return };
                let me = Self::me_view(st, &a);
                Self::send(st, id, &json!({ "t": "account", "op": "me", "me": me }));
            }
            "update" => {
                let Some(a) = st.accounts.get_mut(aid) else { return };
                let name = clean(&s(v, "name"), 60);
                if !name.is_empty() {
                    a.name = name;
                }
                if let Some(d) = v.get("defaults").filter(|d| d.is_object()) {
                    a.defaults = serde_json::to_value(Settings::from_value(Some(d))).unwrap_or_default();
                }
                let a = a.clone();
                self.save_accounts(st);
                let me = Self::me_view(st, &a);
                Self::send(st, id, &json!({ "t": "account", "op": "me", "me": me }));
            }
            "password" => {
                let Some(a) = st.accounts.get(aid).cloned() else { return };
                if a.password.is_empty() && !a.external.is_empty() {
                    return Self::error(st, id, "account.directoryPassword");
                }
                if !a.password.is_empty() && !crate::accounts::check_password(&a.password, &s(v, "old")) {
                    return Self::error(st, id, "account.wrong");
                }
                let new = s(v, "new");
                if new.chars().count() < crate::accounts::MIN_PASSWORD {
                    return Self::error(st, id, "account.weakPassword");
                }
                if let Some(acc) = st.accounts.get_mut(aid) {
                    acc.password = crate::accounts::hash_password(&new);
                }
                st.accounts.end_sessions_of(aid, &s(v, "token"));
                self.save_accounts(st);
                Self::send(st, id, &json!({ "t": "account", "op": "passwordChanged" }));
            }
            "meetings" => {
                let Some(a) = st.accounts.get(aid).cloned() else { return };
                let list: Vec<Value> = st
                    .scheduled
                    .iter()
                    .filter(|x| x.account == a.id || a.meetings.contains(&x.code))
                    .map(|x| {
                        json!({
                            "code": x.code, "title": x.title, "start": x.start, "minutes": x.minutes, "repeat": x.repeat, "hostKey": x.host_key,
                            "pmi": x.code == a.pmi, "hasPasscode": !x.passcode_hash.is_empty(), "live": st.meetings.contains_key(&x.code),
                            "next": next_start(x, now_ms().saturating_sub(x.minutes * 60_000)), "invitees": x.invitees,
                            "panelistKey": if x.settings.webinar { json!(crate::model::panelist_key(&x.host_key)) } else { Value::Null },
                        })
                    })
                    .collect();
                let recordings: Vec<Value> = self.media.lock().unwrap().recordings.iter().filter(|r| a.meetings.contains(&r.code)).map(|r| r.view()).collect();
                Self::send(st, id, &json!({ "t": "account", "op": "meetings", "list": list, "recordings": recordings }));
            }
            "delete" => {
                let Some(a) = st.accounts.get(aid).cloned() else { return };
                if !a.password.is_empty() && !crate::accounts::check_password(&a.password, &s(v, "password")) {
                    return Self::error(st, id, "account.wrong");
                }
                self.delete_account(st, aid);
                st.clients.get_mut(&id).unwrap().account = None;
                Self::send(st, id, &json!({ "t": "account", "op": "deleted" }));
            }
            "totpStart" | "totpOn" | "totpOff" | "totpCodes" => self.totp_msg(st, cfg, id, aid, op, v),
            _ => Self::error(st, id, "unknown"),
        }
    }

    /// Removes an account with its personal room (its other meetings stay, with their host keys).
    pub fn delete_account(&self, st: &mut State, aid: &str) {
        if let Some(a) = st.accounts.remove(aid) {
            st.scheduled.retain(|x| x.code != a.pmi);
            for x in st.scheduled.iter_mut().filter(|x| x.account == a.id) {
                x.account.clear();
            }
            for c in st.clients.values_mut().filter(|c| c.account.as_deref() == Some(aid)) {
                c.account = None;
            }
            self.save_scheduled(st);
            self.save_accounts(st);
            self.log.info(format!("Account {} removed", a.email));
        }
    }

    /// Whether the connection's account owns the meeting (it is its host without the host key).
    pub(crate) fn owns(st: &State, id: u64, code: &str) -> bool {
        let Some(aid) = st.clients.get(&id).and_then(|c| c.account.as_ref()) else { return false };
        st.accounts.get(aid).is_some_and(|a| a.meetings.iter().any(|c| c == code)) || st.scheduled.iter().any(|x| x.code == code && x.account == *aid)
    }

    /// Remembers that the connection's account made a meeting.
    pub(crate) fn own_meeting(&self, st: &mut State, id: u64, code: &str) {
        let Some(aid) = st.clients.get(&id).and_then(|c| c.account.clone()) else { return };
        if let Some(a) = st.accounts.get_mut(&aid) {
            if !a.meetings.iter().any(|c| c == code) {
                a.meetings.push(code.to_string());
                let over = a.meetings.len().saturating_sub(500);
                a.meetings.drain(..over);
            }
            self.save_accounts(st);
        }
    }

    /// Starting or scheduling meetings needs a signed-in person when the settings say so.
    pub(crate) fn account_needed(cfg: &Config, st: &State, id: u64) -> bool {
        let c = &st.clients[&id];
        cfg.accounts == "required" && c.account.is_none() && c.sso.is_none() && c.device != "phone"
    }

    // ───────── invitations, registrations, reminders by mail

    /// Invites people by mail to a meeting (live or scheduled): a link and a calendar entry.
    /// `host {action: "invite", emails, message, passcode}` inside, or `invite {code, hostKey, …}` outside.
    pub(crate) fn invite(&self, st: &mut State, cfg: &Config, id: u64, code: &str, v: &Value) {
        if !crate::mail::configured(cfg) {
            return Self::error(st, id, "mail.off");
        }
        let emails: Vec<String> = v.get("emails").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|e| e.as_str()).map(|e| e.trim().to_lowercase()).filter(|e| valid_email(e)).collect::<HashSet<_>>().into_iter().take(100).collect()).unwrap_or_default();
        if emails.is_empty() {
            return Self::error(st, id, "invite.noEmail");
        }
        let passcode = clean(&s(v, "passcode"), 40);
        let message = clean(&s(v, "message"), 1000);
        let from = st.clients[&id].name.clone();
        let (title, start, plan) = match (st.meetings.get(code), st.scheduled.iter().find(|x| x.code == code)) {
            (Some(m), plan) => (m.title.clone(), plan.and_then(|p| next_start(p, now_ms())).unwrap_or(now_ms()), plan.cloned()),
            (None, Some(p)) => (p.title.clone(), next_start(p, now_ms().saturating_sub(p.minutes * 60_000)).unwrap_or(p.start), Some(p.clone())),
            _ => return Self::error(st, id, "meeting.notFound"),
        };
        let link = self.join_url(code, &passcode);
        let mut lines = vec![format!("{from} invites you to \"{title}\". · {from} 님이 \"{title}\" 회의에 초대합니다.")];
        if plan.as_ref().is_some_and(|p| p.repeat != "always") || !st.meetings.contains_key(code) {
            lines.push(format!("When · 일시: {}", crate::mail::when(start)));
        }
        lines.push(format!("Meeting ID · 회의 ID: {code}"));
        if !passcode.is_empty() {
            lines.push(format!("Passcode · 암호: {passcode}"));
        }
        if !message.is_empty() {
            lines.push(String::new());
            lines.push(message);
        }
        let mut mail = compose(emails.clone(), &format!("{title} — invitation · 회의 초대"), &title, &lines, Some(("Join · 참가하기", &link)), &cfg.name);
        if let Some(p) = &plan {
            if p.repeat != "always" {
                mail.ics = crate::calendar::object(p, &self.base_url(), now_ms());
            }
        }
        self.mail(mail);
        if let Some(i) = st.scheduled.iter().position(|x| x.code == code) {
            for e in &emails {
                if !st.scheduled[i].invitees.contains(e) {
                    st.scheduled[i].invitees.push(e.clone());
                }
            }
            self.save_scheduled(st);
        }
        self.log.info(format!("{from} invited {} people to {code}", emails.len()));
        Self::send(st, id, &json!({ "t": "invited", "code": code, "count": emails.len() }));
    }

    /// The registrant hears how their registration stands (and the owner of the meeting of a new one).
    pub(crate) fn registration_mail(&self, st: &State, code: &str, r: &crate::model::Registrant, new: bool) {
        let cfg = self.cfg();
        let title = st.meetings.get(code).map(|m| m.title.clone()).or_else(|| st.scheduled.iter().find(|x| x.code == code).map(|x| x.title.clone())).unwrap_or_default();
        let link = format!("{}/#{code}?tk={}", self.base_url(), r.token);
        let (subject, lines, button): (String, Vec<String>, Option<(&str, &str)>) = match r.status.as_str() {
            "approved" => (
                format!("{title} — registration approved · 등록 승인"),
                vec!["You are registered. Join with your own link (do not share it). · 등록되었습니다. 본인 전용 링크로 참가하세요(공유하지 마세요).".into(), format!("Meeting ID · 회의 ID: {code}")],
                Some(("Join · 참가하기", link.as_str())),
            ),
            "denied" => (format!("{title} — registration declined · 등록 거절"), vec!["The host declined your registration. · 호스트가 등록을 거절했습니다.".into()], None),
            _ => (format!("{title} — registration received · 등록 접수"), vec!["The host will look at it; you will get a mail when they decide. · 호스트가 확인한 뒤 결과를 메일로 알려 드립니다.".into()], None),
        };
        self.mail(compose(vec![r.email.clone()], &subject, &title, &lines, button, &cfg.name));
        if new && r.status == "pending" {
            let owner = st.scheduled.iter().find(|x| x.code == code).map(|x| x.account.clone()).unwrap_or_default();
            if let Some(a) = st.accounts.get(&owner) {
                self.mail(compose(vec![a.email.clone()], &format!("{title} — new registration · 새 등록"), &title, &[format!("{} ({}) registered and waits for your approval. · {} 님이 등록하고 승인을 기다립니다.", r.name, r.email, r.name)], None, &cfg.name));
            }
        }
    }

    /// Once a minute: reminder mails for the meetings that begin within `reminderMinutes`.
    pub(crate) fn reminders(&self) {
        let cfg = self.cfg();
        if cfg.reminder_minutes == 0 {
            return;
        }
        let now = now_ms();
        let window = cfg.reminder_minutes * 60_000;
        let mut st = self.state.lock().unwrap();
        let mut due = Vec::new();
        for p in &st.scheduled {
            let Some(start) = next_start(p, now) else { continue };
            if start > now + window {
                continue;
            }
            let key = format!("{}@{start}", p.code);
            if st.reminded.contains(&key) {
                continue;
            }
            let mut to: Vec<String> = p.invitees.clone();
            to.extend(st.registrants.get(&p.code).into_iter().flatten().filter(|r| r.status == "approved").map(|r| r.email.clone()));
            if let Some(a) = st.accounts.get(&p.account) {
                to.push(a.email.clone());
            }
            to.sort();
            to.dedup();
            due.push((key, p.clone(), start, to));
        }
        for (key, p, start, to) in due {
            st.reminded.insert(key);
            let minutes = start.saturating_sub(now).div_ceil(60_000);
            self.push_account(&p.account, &p.title, &format!("Starts in {minutes} min · {minutes}분 뒤 시작"), &format!("/#{}", p.code));
            if to.is_empty() {
                continue;
            }
            let link = self.join_url(&p.code, "");
            self.mail(compose(
                to,
                &format!("{} — starts in {minutes} min · {minutes}분 뒤 시작", p.title),
                &p.title,
                &[format!("When · 일시: {}", crate::mail::when(start)), format!("Meeting ID · 회의 ID: {}", p.code)],
                Some(("Join · 참가하기", &link)),
                &cfg.name,
            ));
        }
        // Old keys go (a day after).
        st.reminded.retain(|k| k.rsplit_once('@').and_then(|(_, t)| t.parse::<u64>().ok()).is_some_and(|t| t + 86_400_000 > now));
    }

    /// The owners hear that a recording is ready (webhook and mail).
    pub(crate) fn recording_ready_tell(&self, st: &State, r: &crate::media::Recording) {
        let cfg = self.cfg();
        let url = format!("{}/recordings/{}?key={}", self.base_url(), r.id, r.key);
        self.event("recording.completed", json!({ "id": r.id, "code": r.code, "title": r.title, "bytes": r.bytes, "startedAt": r.started_at, "endedAt": r.ended_at, "server": r.server, "url": url }));
        let owners: Vec<String> = st.accounts.list.iter().filter(|a| a.meetings.contains(&r.code)).map(|a| a.email.clone()).collect();
        if !owners.is_empty() {
            self.mail(compose(owners, &format!("{} — recording ready · 녹화 준비됨", r.title), &r.title, &[format!("The recording ({} MB) can be downloaded. · 녹화를 내려받을 수 있습니다.", r.bytes.div_ceil(1_048_576))], Some(("Download · 내려받기", &url)), &cfg.name));
        }
    }

    // ───────── the cluster: windows go to the server that holds their meeting

    /// A join of a code this server does not have but a peer does: `redirect` (true: answered).
    pub(crate) fn redirect_join(&self, st: &State, id: u64, code: &str, v: &Value) -> bool {
        if b(v, "noRedirect") || !crate::cluster::on(&self.cfg()) {
            return false;
        }
        let Some(peer) = self.cluster.holder(code) else { return false };
        self.log.info(format!("Meeting {code} is on {}: the window goes there", peer.url));
        Self::send(st, id, &json!({ "t": "redirect", "reason": "join", "code": code, "url": peer.url, "fingerprint": peer.fingerprint, "server": peer.name }));
        true
    }

    /// A new meeting on a busy server goes to a quieter one of the cluster (clusterBalance).
    pub(crate) fn redirect_create(&self, st: &State, cfg: &Config, id: u64, v: &Value) -> bool {
        if b(v, "noRedirect") || !cfg.cluster_balance || !crate::cluster::on(cfg) {
            return false;
        }
        let people: u64 = st.meetings.values().map(|m| m.people.len() as u64).sum();
        let Some(peer) = self.cluster.quieter(people) else { return false };
        Self::send(st, id, &json!({ "t": "redirect", "reason": "create", "url": peer.url, "fingerprint": peer.fingerprint, "server": peer.name }));
        true
    }

    /// A code is free here and on every other server of the cluster.
    pub(crate) fn code_taken(&self, st: &State, code: &str) -> bool {
        st.meetings.contains_key(code) || st.scheduled.iter().any(|x| x.code == code) || self.cluster.taken(code)
    }

    /// A registration (a window's `register`, or the REST API): once per email; "auto" approves at
    /// once, "manual" waits for the host. The registrant hears by mail; the hosts and webhooks too.
    pub(crate) fn api_register(&self, st: &mut State, code: &str, name: &str, email: &str) -> Result<crate::model::Registrant, String> {
        let (mode, title) = Self::registration_of(st, code);
        if mode == "off" {
            return Err(if title.is_empty() { "meeting.notFound".into() } else { "registration.off".into() });
        }
        let name = clean(name, 60);
        let email = clean(email, 120).to_lowercase();
        if name.is_empty() || !valid_email(&email) {
            return Err("registration.bad".into());
        }
        let list = st.registrants.entry(code.to_string()).or_default();
        let (r, new) = match list.iter_mut().find(|r| r.email == email) {
            Some(r) => {
                r.name = name;
                (r.clone(), false)
            }
            None => {
                if list.len() >= 5000 {
                    return Err("registration.full".into());
                }
                let r = crate::model::Registrant { token: crate::hub::token(), name, email, status: if mode == "auto" { "approved".into() } else { "pending".into() }, at: now_ms() };
                list.push(r.clone());
                (r, true)
            }
        };
        self.save_registrants(st);
        self.log.info(format!("{} registered for {code} ({})", r.name, r.status));
        if new {
            self.registration_mail(st, code, &r, true);
            self.event("registration.created", json!({ "code": code, "name": r.name, "email": r.email, "status": r.status }));
        }
        self.registrants_changed(st, code);
        Ok(r)
    }

    /// A host's decision on a registration: the registrant hears it (their window, a mail).
    pub(crate) fn decide_registration(&self, st: &mut State, code: &str, token: &str, status: &str) -> Option<crate::model::Registrant> {
        let r = {
            let r = st.registrants.get_mut(code).and_then(|l| l.iter_mut().find(|r| r.token == token))?;
            let changed = r.status != status;
            r.status = status.to_string();
            (r.clone(), changed)
        };
        let (r, changed) = r;
        self.save_registrants(st);
        self.log.info(format!("Registration of {} for {code}: {}", r.name, r.status));
        let (_, title) = Self::registration_of(st, code);
        if let Some(&who) = st.reg_watch.get(&r.token) {
            if st.clients.contains_key(&who) {
                Self::send(st, who, &json!({ "t": "registered", "code": code, "title": title, "token": r.token, "status": r.status, "name": r.name }));
            }
        }
        if changed {
            self.registration_mail(st, code, &r, false);
            self.event("registration.decided", json!({ "code": code, "name": r.name, "email": r.email, "status": r.status }));
        }
        self.registrants_changed(st, code);
        Some(r)
    }

    /// A stand-in connection for work the REST API asks for (its answers go nowhere).
    pub(crate) fn api_client(&self, st: &mut State, who: &str) -> u64 {
        st.next_id += 1;
        let id = st.next_id;
        let (tx, _rx) = std::sync::mpsc::channel();
        st.clients.insert(id, crate::hub::Client { id, name: who.to_string(), device: "api".into(), device_id: String::new(), token: String::new(), tx, meeting: None, address: "api".into(), connected_at: now_ms(), hello: true, sso: None, team_key: None, calendar_key: None, account: None, login_fails: (0, 0) });
        id
    }

    /// For the REST API: a meeting scheduled without a window (`owner` names who, `account` may own it).
    pub fn schedule_from(&self, st: &mut State, v: &Value, owner: &str) -> Result<Scheduled, String> {
        let cfg = self.cfg();
        let repeat = s(v, "repeat");
        let repeat = if ["daily", "weekly", "monthly", "always"].contains(&repeat.as_str()) { repeat } else { "none".into() };
        let code = new_code(&|c: &str| self.code_taken(st, c));
        let passcode = clean(&s(v, "passcode"), 40);
        let salt = crate::config::new_salt();
        let mut settings = Settings::from_value(v.get("settings"));
        settings.signed_in_only &= crate::sso::configured(&cfg);
        let account = st.accounts.by_email(&s(v, "ownerEmail")).map(|a| a.id.clone()).unwrap_or_default();
        let title = clean(&s(v, "title"), 100);
        let item = Scheduled {
            code: code.clone(),
            title: if title.is_empty() { format!("{owner}'s meeting") } else { title },
            passcode_hash: if passcode.is_empty() { String::new() } else { crate::config::salted(&salt, &passcode) },
            passcode_salt: salt,
            host_key: crate::config::new_salt(),
            start: if n(v, "start") == 0 { now_ms() } else { n(v, "start") },
            minutes: if v.get("minutes").is_none() { 60 } else { n(v, "minutes").clamp(5, 24 * 60) },
            repeat,
            settings,
            created_at: now_ms(),
            owner: owner.to_string(),
            calendar: { let k = s(v, "calendar"); if crate::calendar::valid_key(&k) { k } else { String::new() } },
            account: account.clone(),
            invitees: Vec::new(),
        };
        st.scheduled.push(item.clone());
        if let Some(a) = st.accounts.get_mut(&account) {
            a.meetings.push(code.clone());
        }
        self.save_scheduled(st);
        self.save_accounts(st);
        let calendar = item.calendar.clone();
        self.caldav_write(st, &calendar, &code);
        self.event("meeting.scheduled", json!({ "code": code, "title": item.title, "start": item.start, "minutes": item.minutes, "repeat": item.repeat, "by": owner }));
        Ok(item)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(start: u64, repeat: &str) -> Scheduled {
        Scheduled { code: "1".into(), title: String::new(), passcode_salt: String::new(), passcode_hash: String::new(), host_key: String::new(), start, minutes: 30, repeat: repeat.into(), settings: Settings::default(), created_at: 0, owner: String::new(), calendar: String::new(), account: String::new(), invitees: Vec::new() }
    }

    #[test]
    fn the_next_time_of_repeating_meetings() {
        let day = 86_400_000;
        assert_eq!(next_start(&plan(10 * day, "none"), day), Some(10 * day));
        assert_eq!(next_start(&plan(day, "none"), 2 * day), None, "a one-time meeting that is over");
        assert_eq!(next_start(&plan(day, "daily"), 3 * day + 5), Some(4 * day));
        assert_eq!(next_start(&plan(day, "weekly"), 2 * day), Some(8 * day));
        assert_eq!(next_start(&plan(0, "always"), 5), None);
        // 2024-01-31 → the 29th of February (a leap year), then the 29th of March.
        let jan31 = crate::calendar::days_from_civil(2024, 1, 31) as u64 * day;
        let feb29 = crate::calendar::days_from_civil(2024, 2, 29) as u64 * day;
        assert_eq!(next_start(&plan(jan31, "monthly"), jan31 + 1), Some(feb29));
    }
}
