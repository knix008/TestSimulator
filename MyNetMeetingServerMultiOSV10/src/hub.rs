//! The server's memory: who is connected, the meetings and what happens in them. Every message of
//! a client comes here (`message`), is checked against the person's role and the meeting's settings,
//! changes the state and goes on to the people it concerns. Sending is a channel per client
//! (session.rs writes it to the socket), so this is plain code that tests can drive directly.

use crate::config::{now_ms, Config, Log};
use crate::media::Media;
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::net::{TcpListener, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, OnceLock, Weak};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Sent down a client's channel: its connection closes (the server stops).
pub const CLOSE: &str = "\u{0}close";
pub const PROTOCOL: u32 = 1;

pub struct Client {
    pub id: u64,
    pub name: String,
    pub device: String,
    pub device_id: String,
    pub token: String,
    pub tx: Sender<String>,
    pub meeting: Option<String>,
    pub address: String,
    pub connected_at: u64,
    pub hello: bool,
    /// Who signed in with single sign-on on this connection (sso.rs).
    pub sso: Option<crate::sso::Identity>,
    /// The person in team chat (teamchat.rs), once the window opened it.
    pub team_key: Option<String>,
    /// The calendar key the app told (caldav status): it hears of the calendar's changes.
    pub calendar_key: Option<String>,
    /// The user account signed in on this connection (accounts.rs).
    pub account: Option<String>,
    /// Wrong passwords on this connection lately (count, since): signing in waits after five.
    pub login_fails: (u32, u64),
}

/// A meeting reserved for later (kept in scheduled.json).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scheduled {
    pub code: String,
    pub title: String,
    pub passcode_salt: String,
    pub passcode_hash: String,
    pub host_key: String,
    pub start: u64,
    pub minutes: u64,
    /// "none", "daily", "weekly", "monthly" or "always" (a personal room).
    pub repeat: String,
    pub settings: Settings,
    pub created_at: u64,
    pub owner: String,
    /// The scheduler's calendar feed key (calendar.rs): the meeting shows in that feed.
    #[serde(default)]
    pub calendar: String,
    /// The account that scheduled it (it is the host from any device).
    #[serde(default)]
    pub account: String,
    /// The email addresses invited (they get the reminder too).
    #[serde(default)]
    pub invitees: Vec<String>,
}

/// A finished meeting (history.json): for the admin console's report.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub code: String,
    pub title: String,
    pub started_at: u64,
    pub ended_at: u64,
    pub people: usize,
    pub attendance_csv: String,
    /// The built-in summary of what was said and decided.
    #[serde(default)]
    pub summary: String,
    /// The polls and what people answered (empty: there were none).
    #[serde(default)]
    pub polls_csv: String,
}

pub struct FileEntry {
    pub meeting: String,
    pub name: String,
    pub size: u64,
    pub path: PathBuf,
    pub at: u64,
    pub from: u64,
}

#[derive(Default)]
pub struct State {
    pub next_id: u64,
    pub clients: HashMap<u64, Client>,
    pub meetings: HashMap<String, Meeting>,
    pub scheduled: Vec<Scheduled>,
    pub history: Vec<Finished>,
    pub files: HashMap<String, FileEntry>,
    pub admin_tokens: Vec<(String, u64)>,
    /// Registrations by meeting code (kept in registrants.json).
    pub registrants: HashMap<String, Vec<crate::model::Registrant>>,
    /// Who registered with a token on this run: told at once when the host decides.
    pub reg_watch: HashMap<String, u64>,
    /// Calls the hosts placed (dial key → meeting code, name): the line answered comes straight in.
    pub dial_keys: HashMap<String, (String, String)>,
    /// Team chat: channels, direct messages, the directory (teamchat.json).
    pub team: crate::teamchat::Team,
    /// Files uploaded for a team channel and not sent yet: id → (who, channel, the file).
    pub team_uploads: HashMap<String, (String, u64, crate::teamchat::TeamFile)>,
    /// Two-way calendar sync accounts by calendar key (caldav.rs; caldav.json).
    pub caldav: HashMap<String, crate::caldav::Account>,
    /// User accounts and their sessions (accounts.json).
    pub accounts: crate::accounts::Accounts,
    /// Reminders already mailed: "<code>@<start>".
    pub reminded: HashSet<String>,
    /// Whiteboards kept on the server (boards.json; what is drawn: boards/<id>.json).
    pub boards: Vec<crate::boards::Board>,
    /// Surveys and their answers (surveys.json).
    pub surveys: Vec<crate::hub_plus::SurveyRun>,
    /// Who may still answer: ticket → (survey, name, since).
    pub survey_tickets: HashMap<String, (String, String, u64)>,
    /// Documents written together (docs.json), and those open now with their text.
    pub docs: Vec<crate::docs::Doc>,
    pub open_docs: HashMap<String, crate::docs::Open>,
    /// Clips (clips.json; the videos: clips/<id>.webm).
    pub clips: Vec<crate::clips::Clip>,
    /// What no rule and nobody deletes (holds.json), and what was deleted (retention.json).
    pub holds: crate::retention::Holds,
    pub retention_log: Vec<crate::retention::Entry>,
}

/// The open sockets of the meeting port (TCP; UDP for STUN) and of SIP, with where they listen.
pub struct Bound {
    pub addr: &'static str,
    pub port: u16,
    pub tcp: TcpListener,
    pub udp: Option<UdpSocket>,
    pub sip_port: u16,
    pub sip: Option<UdpSocket>,
    pub h323_port: u16,
    pub h323: Option<TcpListener>,
}

/// A server recording that ended: (title, transcript text, names by connection, captions and chapters).
pub type SrecPending = (String, String, HashMap<u64, String>, crate::cues::Cues);

pub struct Hub {
    pub state: Mutex<State>,
    pub cfg: Mutex<Config>,
    pub cfg_path: Option<PathBuf>,
    pub data_dir: PathBuf,
    pub log: Arc<Log>,
    /// The certificate's SHA-256 fingerprint (it changes when a new certificate is made or imported).
    pub fingerprint: Mutex<String>,
    pub started_at: u64,
    /// The browser client's folder given on the command line (otherwise the settings' webRoot).
    pub web_root_override: Option<PathBuf>,
    /// Which set of sockets serves (lib.rs bind): older listening threads stop.
    pub generation: AtomicU64,
    /// The server takes connections (false after "stop server").
    pub listening: AtomicBool,
    /// Cloud recordings, live page feeds, live streams (media.rs).
    pub media: Mutex<Media>,
    /// The SIP port in use (0: joining by phone is off).
    pub sip_port: AtomicU16,
    /// Where H.323 calls come in (0: not listening).
    pub h323_port: AtomicU16,
    /// The meeting port was picked by the system (port 0): the media router's is too.
    pub auto_port: AtomicBool,
    /// When the calendars were last read back (caldav.rs).
    pub caldav_at: AtomicU64,
    /// Calls to place, for the SIP thread (sip.rs run_sip).
    pub sip_dial: Mutex<Option<std::sync::mpsc::Sender<crate::sip::Dial>>>,
    /// Calls to room systems the hosts asked for (h323.rs places them).
    pub h323_dial: Mutex<Option<std::sync::mpsc::Sender<crate::sip::Dial>>>,
    /// The H.323 gatekeeper registration, when the settings name one.
    pub ras: Mutex<Option<Arc<crate::h323ras::Ras>>>,
    /// Single sign-on: sign-ins under way and sessions.
    pub sso: crate::sso::Sso,
    /// The media router for large meetings (sfu.rs; None: its port is not open).
    pub sfu: Mutex<Option<crate::sfu::Router>>,
    /// The sockets serving now (lib.rs bind): kept so a new bind on the same address reuses them.
    pub sockets: Mutex<Option<Bound>>,
    /// Server recordings that ended, waiting for the router to close their files: id → (title, text, names).
    pub srec_pending: Mutex<HashMap<String, SrecPending>>,
    /// The server's windows that show a meeting now (watch.rs).
    pub watchers: crate::watch::Watchers,
    /// The other servers of the cluster (cluster.rs).
    pub cluster: crate::cluster::Cluster,
    /// The last webhook deliveries (the admin console shows them).
    pub deliveries: crate::webhook::Deliveries,
    /// Web push: the server's key and the browsers that asked for messages (push.rs; push.json).
    pub push: Mutex<crate::push::Push>,
    /// Push services at any address are fine (the tests' own one on this computer).
    pub push_anywhere: AtomicBool,
    /// The TURN relay (turn.rs): allocations of the windows that send media through the server.
    pub turn: crate::turn::Turn,
    /// The hub itself, for work that finishes later on its own thread (AI answers, live stream state).
    pub this: OnceLock<Weak<Hub>>,
}

pub(crate) fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string()
}
pub(crate) fn b(v: &Value, k: &str) -> bool {
    v.get(k).and_then(|x| x.as_bool()).unwrap_or(false)
}
pub(crate) fn n(v: &Value, k: &str) -> u64 {
    v.get(k).and_then(|x| x.as_u64()).unwrap_or(0)
}
/// Text from a client, trimmed and cut to `max` characters.
pub(crate) fn clean(text: &str, max: usize) -> String {
    text.trim().chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect()
}

pub(crate) fn token() -> String {
    format!("{}{}", crate::config::new_salt(), crate::config::new_salt())
}

impl Hub {
    pub fn new(cfg: Config, cfg_path: Option<PathBuf>, data_dir: PathBuf, log: Arc<Log>, fingerprint: String, web_root: Option<PathBuf>) -> Hub {
        let scheduled = crate::store::load(&data_dir.join("scheduled.json"));
        let history = crate::store::load(&data_dir.join("history.json"));
        let registrants = crate::store::load(&data_dir.join("registrants.json"));
        let media = Mutex::new(Media::load(&data_dir));
        let sso = crate::sso::Sso::load(&data_dir);
        let team = crate::teamchat::Team::load(&data_dir.join("teamchat.json"));
        let caldav = crate::store::load(&data_dir.join("caldav.json"));
        let accounts = crate::accounts::Accounts::load(&data_dir.join("accounts.json"));
        let boards = crate::store::load(&data_dir.join("boards.json"));
        let surveys = crate::store::load(&data_dir.join("surveys.json"));
        let push = Mutex::new(crate::push::Push::load(&data_dir.join("push.json")));
        let docs = crate::store::load(&data_dir.join("docs.json"));
        let clips = crate::store::load(&data_dir.join("clips.json"));
        // Uploads that were cut off when the server stopped.
        for f in std::fs::read_dir(data_dir.join("clips")).into_iter().flatten().flatten() {
            if f.path().extension().is_some_and(|e| e == "part") {
                let _ = std::fs::remove_file(f.path());
            }
        }
        let holds = crate::retention::Holds(crate::store::load(&data_dir.join("holds.json")));
        let retention_log = crate::store::load(&data_dir.join("retention.json"));
        let mut state = State { scheduled, history, registrants, team, caldav, accounts, boards, surveys, docs, clips, holds, retention_log, ..State::default() };
        Hub::mind_holds(&mut state);
        Hub {
            state: Mutex::new(state),
            push,
            push_anywhere: AtomicBool::new(false),
            cfg: Mutex::new(cfg),
            cfg_path,
            data_dir,
            log,
            fingerprint: Mutex::new(fingerprint),
            started_at: now_ms(),
            media,
            web_root_override: web_root,
            generation: AtomicU64::new(0),
            listening: AtomicBool::new(false),
            sip_port: AtomicU16::new(0),
            h323_port: AtomicU16::new(0),
            auto_port: AtomicBool::new(false),
            caldav_at: AtomicU64::new(now_ms()),
            sip_dial: Mutex::new(None),
            h323_dial: Mutex::new(None),
            ras: Mutex::new(None),
            sso,
            sfu: Mutex::new(None),
            sockets: Mutex::new(None),
            turn: crate::turn::Turn::new(),
            srec_pending: Mutex::new(HashMap::new()),
            watchers: Default::default(),
            cluster: crate::cluster::Cluster::default(),
            deliveries: crate::webhook::Deliveries::default(),
            this: OnceLock::new(),
        }
    }

    pub fn cfg(&self) -> Config {
        self.cfg.lock().unwrap().clone()
    }

    pub fn fingerprint(&self) -> String {
        self.fingerprint.lock().unwrap().clone()
    }

    /// The browser client's folder: the command line's, otherwise the settings'.
    pub fn web_root(&self) -> Option<PathBuf> {
        self.web_root_override.clone().or_else(|| Some(self.cfg().web_root).filter(|r| !r.trim().is_empty()).map(PathBuf::from))
    }

    /// Ends every meeting and closes every connection (the server stops).
    pub fn close_everything(&self) {
        let mut st = self.state.lock().unwrap();
        let codes: Vec<String> = st.meetings.keys().cloned().collect();
        for code in codes {
            self.end_meeting(&mut st, &code, "endedByServer");
        }
        for c in st.clients.values() {
            let _ = c.tx.send(CLOSE.to_string());
        }
    }

    pub fn connect(&self, address: String, tx: Sender<String>) -> u64 {
        let mut st = self.state.lock().unwrap();
        st.next_id += 1;
        let id = st.next_id;
        st.clients.insert(id, Client { id, name: String::new(), device: String::new(), device_id: String::new(), token: token(), tx, meeting: None, address, connected_at: now_ms(), hello: false, sso: None, team_key: None, calendar_key: None, account: None, login_fails: (0, 0) });
        id
    }

    pub fn disconnect(&self, id: u64) {
        let mut st = self.state.lock().unwrap();
        self.leave(&mut st, id, false);
        let gone = st.clients.remove(&id);
        Self::doc_leave(&mut st, id, "");
        if let Some(c) = gone {
            if c.hello {
                self.log.info(format!("{} ({}) left the server", c.name, c.address));
            }
            if let Some(key) = c.team_key {
                if let Some(u) = st.team.users.get_mut(&key) {
                    u.last_seen = now_ms();
                }
                Self::team_presence(&st, &key);
            }
        }
    }

    // ───────── team chat (teamchat.rs)

    /// offline, meeting (in one now), or what the person set (available by default).
    fn presence(st: &State, key: &str) -> String {
        let mut online = st.clients.values().filter(|c| c.team_key.as_deref() == Some(key)).peekable();
        if online.peek().is_none() {
            return "offline".into();
        }
        if online.any(|c| c.meeting.is_some()) {
            return "meeting".into();
        }
        let s = st.team.users.get(key).map(|u| u.status.clone()).unwrap_or_default();
        if s.is_empty() { "available".into() } else { s }
    }

    fn user_view(st: &State, u: &crate::teamchat::User) -> Value {
        json!({ "key": u.key, "name": u.name, "email": u.email, "presence": Self::presence(st, &u.key), "lastSeen": u.last_seen })
    }

    /// Everyone in team chat hears how a person is now.
    fn team_presence(st: &State, key: &str) {
        let Some(u) = st.team.users.get(key) else { return };
        let msg = json!({ "t": "team", "op": "user", "user": Self::user_view(st, u) });
        for c in st.clients.values().filter(|c| c.team_key.is_some()) {
            Self::send(st, c.id, &msg);
        }
    }

    fn team_presence_of(st: &State, id: u64) {
        if let Some(key) = st.clients.get(&id).and_then(|c| c.team_key.clone()) {
            Self::team_presence(st, &key);
        }
    }

    /// To every open window that may read the channel.
    fn team_to_readers(st: &State, channel: u64, msg: &Value) {
        let Some(ch) = st.team.channel(channel) else { return };
        for c in st.clients.values() {
            if c.team_key.as_ref().is_some_and(|k| st.team.may_read(ch, k)) {
                Self::send(st, c.id, msg);
            }
        }
    }

    /// A message of a channel as it is now (changed words, reactions, answers), to everyone who reads it.
    fn team_changed(st: &State, channel: u64, item: u64) {
        let Some(ch) = st.team.channel(channel) else { return };
        let Some(m) = ch.messages.iter().find(|m| m.id == item) else { return };
        Self::team_to_readers(st, channel, &json!({ "t": "team", "op": "changed", "channel": channel, "msg": crate::teamchat::Team::message_view(ch, m), "last": ch.messages.iter().rev().find(|m| !m.deleted) }));
    }

    /// Deletes the files whose team messages are gone.
    pub(crate) fn drop_team_files(&self, st: &mut State) {
        for f in std::mem::take(&mut st.team.gone) {
            let _ = std::fs::remove_file(self.data_dir.join("teamfiles").join(f));
        }
    }

    pub(crate) fn save_team(&self, st: &State) {
        st.team.save(&self.data_dir.join("teamchat.json"));
    }

    fn team(&self, st: &mut State, id: u64, v: &Value) {
        let op = s(v, "op");
        let now = now_ms();
        if op == "open" {
            let ident = st.clients[&id].sso.clone();
            let Some(key) = crate::teamchat::key_of(ident.as_ref().map(|w| w.email.as_str()), &s(v, "secret")) else { return Self::error(st, id, "team.noKey") };
            let name = ident.as_ref().map(|w| w.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| { let n = clean(&s(v, "name"), 60); if n.is_empty() { st.clients[&id].name.clone() } else { n } });
            let email = ident.map(|w| w.email).unwrap_or_default();
            let u = st.team.users.entry(key.clone()).or_insert_with(|| crate::teamchat::User { key: key.clone(), ..Default::default() });
            u.name = name;
            if !email.is_empty() {
                u.email = email;
            }
            u.last_seen = now;
            st.clients.get_mut(&id).unwrap().team_key = Some(key.clone());
            self.save_team(st);
            let users: Vec<Value> = st.team.users.values().map(|u| Self::user_view(st, u)).collect();
            Self::send(st, id, &json!({ "t": "team", "op": "state", "me": key, "users": users, "channels": st.team.visible(&key), "status": st.team.users[&key].status }));
            Self::team_presence(st, &key);
            return;
        }
        let Some(me) = st.clients[&id].team_key.clone() else { return Self::error(st, id, "team.notOpen") };
        let channel = n(v, "channel");
        match op.as_str() {
            "status" => {
                let x = s(v, "status");
                if !crate::teamchat::STATUSES.contains(&x.as_str()) {
                    return Self::error(st, id, "bad");
                }
                st.team.users.get_mut(&me).unwrap().status = if x == "available" { String::new() } else { x };
                self.save_team(st);
                Self::team_presence(st, &me);
            }
            "create" => {
                let name = clean(&s(v, "name"), 60);
                if name.is_empty() {
                    return Self::error(st, id, "team.noName");
                }
                let members: Vec<String> = v.get("members").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default();
                let cid = st.team.create_channel(&me, &name, b(v, "public"), &members, now);
                self.save_team(st);
                let view = crate::teamchat::Team::view(st.team.channel(cid).unwrap());
                Self::team_to_readers(st, cid, &json!({ "t": "team", "op": "channel", "channel": view, "by": id }));
            }
            "dm" => {
                let Some(cid) = st.team.dm(&me, &s(v, "to"), now) else { return Self::error(st, id, "team.noSuchPerson") };
                self.save_team(st);
                let view = crate::teamchat::Team::view(st.team.channel(cid).unwrap());
                Self::team_to_readers(st, cid, &json!({ "t": "team", "op": "channel", "channel": view, "by": id }));
            }
            "history" => {
                let Some(ch) = st.team.channel(channel) else { return Self::error(st, id, "team.noChannel") };
                if !st.team.may_read(ch, &me) {
                    return Self::error(st, id, "team.notMember");
                }
                Self::send(st, id, &json!({ "t": "team", "op": "history", "channel": channel, "before": n(v, "before"), "messages": st.team.history(channel, n(v, "before")).iter().map(|m| crate::teamchat::Team::message_view(ch, m)).collect::<Vec<_>>() }));
            }
            "thread" => {
                let Some(ch) = st.team.channel(channel).filter(|c| st.team.may_read(c, &me)) else { return Self::error(st, id, "team.notMember") };
                let root = n(v, "id");
                Self::send(st, id, &json!({ "t": "team", "op": "thread", "channel": channel, "id": root, "messages": st.team.thread(channel, root).iter().map(|m| crate::teamchat::Team::message_view(ch, m)).collect::<Vec<_>>() }));
            }
            "edit" | "delete" | "react" => {
                if !st.team.channel(channel).is_some_and(|c| st.team.may_read(c, &me)) {
                    return Self::error(st, id, "team.notMember");
                }
                let item = n(v, "id");
                let text = clean(&s(v, "text"), 4000);
                if op == "edit" && text.is_empty() {
                    return Self::error(st, id, "bad");
                }
                let done = match op.as_str() {
                    "edit" => st.team.edit(channel, item, &me, &text, now),
                    "delete" => st.team.delete(channel, item, &me),
                    _ => st.team.react(channel, item, &me, &s(v, "emoji")),
                };
                if let Err(e) = done {
                    return Self::error(st, id, e);
                }
                self.save_team(st);
                self.drop_team_files(st);
                Self::team_changed(st, channel, item);
            }
            "send" => {
                let text = clean(&s(v, "text"), 4000);
                // A file this window has just uploaded for the channel (POST /files, X-Team-Channel).
                let file = v.get("file").map(|f| s(f, "id")).filter(|f| !f.is_empty()).and_then(|f| st.team_uploads.get(&f).filter(|(k, c, _)| *k == me && *c == channel).map(|(_, _, f)| f.clone()));
                if text.is_empty() && file.is_none() {
                    return;
                }
                let was_member = st.team.channel(channel).is_some_and(|c| c.members.contains(&me));
                let taken = file.as_ref().map(|f| f.id.clone());
                let Some(m) = st.team.post_with(channel, &me, &text, file, n(v, "thread"), now) else { return Self::error(st, id, "team.notMember") };
                if let Some(f) = taken {
                    st.team_uploads.remove(&f);
                }
                self.save_team(st);
                self.drop_team_files(st);
                if !was_member {
                    let view = crate::teamchat::Team::view(st.team.channel(channel).unwrap());
                    Self::team_to_readers(st, channel, &json!({ "t": "team", "op": "channel", "channel": view }));
                }
                Self::team_to_readers(st, channel, &json!({ "t": "team", "op": "msg", "channel": channel, "msg": m }));
                if m.thread != 0 {
                    // The message it answers has one more answer.
                    Self::team_changed(st, channel, m.thread);
                }
                self.push_team(st, channel, &m);
            }
            "leaveChannel" => {
                let Some(ch) = st.team.channels.iter_mut().find(|c| c.id == channel && c.kind == "channel") else { return Self::error(st, id, "team.noChannel") };
                ch.members.remove(&me);
                let view = crate::teamchat::Team::view(ch);
                // A private channel nobody is in any more goes (unless a hold keeps something in it).
                let team = &st.team;
                let held = team.channel(channel).is_some_and(|c| team.held(channel, "") || c.messages.iter().any(|m| team.held(channel, &m.from)));
                st.team.channels.retain(|c| held || !(c.id == channel && !c.public && c.members.is_empty()));
                self.save_team(st);
                Self::send(st, id, &json!({ "t": "team", "op": "channel", "channel": view, "left": true }));
                Self::team_to_readers(st, channel, &json!({ "t": "team", "op": "channel", "channel": view }));
            }
            "add" => {
                let who = s(v, "key");
                let known = st.team.users.contains_key(&who);
                let Some(ch) = st.team.channels.iter_mut().find(|c| c.id == channel && c.kind == "channel" && c.members.contains(&me)) else { return Self::error(st, id, "team.notMember") };
                if !known {
                    return Self::error(st, id, "team.noSuchPerson");
                }
                ch.members.insert(who);
                let view = crate::teamchat::Team::view(ch);
                self.save_team(st);
                Self::team_to_readers(st, channel, &json!({ "t": "team", "op": "channel", "channel": view }));
            }
            _ => Self::error(st, id, "bad"),
        }
    }

    /// The client of an upload/download token, with its meeting.
    pub fn by_token(&self, token: &str) -> Option<(u64, Option<String>)> {
        let st = self.state.lock().unwrap();
        st.clients.values().find(|c| crate::config::same(&c.token, token)).map(|c| (c.id, c.meeting.clone()))
    }

    /// The calendar feed of key `key` (calendar.rs), or None for a key no meeting has.
    pub fn calendar_feed(&self, key: &str, base: &str) -> Option<String> {
        if !crate::calendar::valid_key(key) {
            return None;
        }
        let st = self.state.lock().unwrap();
        let items: Vec<&Scheduled> = st.scheduled.iter().filter(|m| crate::config::same(&m.calendar, key)).collect();
        if items.is_empty() {
            return None;
        }
        Some(crate::calendar::feed(&items, base, &self.cfg().name, now_ms()))
    }

    // ───────── two-way calendar sync (caldav.rs)

    pub(crate) fn save_caldav(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("caldav.json"), &serde_json::to_string_pretty(&st.caldav).unwrap_or_default());
    }

    /// How a key's sync stands, and its meetings as the server has them now (for the app's list).
    fn caldav_view(st: &State, key: &str) -> Value {
        let items: Vec<Value> = st.scheduled.iter().filter(|m| m.calendar == key).map(|m| json!({ "code": m.code, "title": m.title, "start": m.start, "minutes": m.minutes, "repeat": m.repeat })).collect();
        match st.caldav.get(key) {
            Some(a) => json!({ "t": "caldav", "on": true, "url": a.url, "user": a.user, "last": a.last, "error": a.error, "items": items, "removed": a.removed }),
            None => json!({ "t": "caldav", "on": false, "items": items, "removed": [] }),
        }
    }

    /// Tells the apps that follow this calendar key how it stands.
    fn caldav_tell(st: &State, key: &str) {
        let view = Self::caldav_view(st, key);
        for c in st.clients.values().filter(|c| c.calendar_key.as_deref() == Some(key)) {
            Self::send(st, c.id, &view);
        }
    }

    /// `caldav`: op "set" (url, user, password, base; an empty url turns it off), "status" (and
    /// follow the key's changes), "sync" (read the calendar now).
    fn caldav(&self, st: &mut State, id: u64, v: &Value) {
        let key = s(v, "calendar");
        if !crate::calendar::valid_key(&key) {
            return Self::error(st, id, "caldav.badKey");
        }
        if let Some(c) = st.clients.get_mut(&id) {
            c.calendar_key = Some(key.clone());
        }
        match s(v, "op").as_str() {
            "status" => Self::send(st, id, &Self::caldav_view(st, &key)),
            "sync" => {
                if !st.caldav.contains_key(&key) {
                    return Self::error(st, id, "caldav.off");
                }
                self.caldav_spawn(key);
            }
            "set" => {
                let url = s(v, "url").trim().to_string();
                if url.is_empty() {
                    if st.caldav.remove(&key).is_some() {
                        self.save_caldav(st);
                        self.log.info("Calendar sync turned off for a calendar");
                    }
                    return Self::send(st, id, &Self::caldav_view(st, &key));
                }
                if !crate::outnet::parse_url(&url).is_some_and(|u| u.scheme == "https" || u.scheme == "http") {
                    return Self::error(st, id, "caldav.badUrl");
                }
                let old = st.caldav.get(&key).cloned().unwrap_or_default();
                let password = { let p = s(v, "password"); if p.is_empty() && old.url == url { old.password.clone() } else { p } };
                let acc = crate::caldav::Account { url, user: clean(&s(v, "user"), 200), password, base: clean(&s(v, "base"), 300), ..Default::default() };
                let Some(hub) = self.this.get().and_then(|w| w.upgrade()) else { return };
                std::thread::spawn(move || {
                    let checked = crate::caldav::check(&acc);
                    let mut st = hub.state.lock().unwrap();
                    match checked {
                        Ok(()) => {
                            st.caldav.insert(key.clone(), acc);
                            hub.save_caldav(&st);
                            hub.log.info("Calendar sync turned on for a calendar");
                            Self::send(&st, id, &Self::caldav_view(&st, &key));
                            drop(st);
                            hub.caldav_spawn(key);
                        }
                        Err(e) => Self::error(&st, id, &e),
                    }
                });
            }
            _ => Self::error(st, id, "unknown"),
        }
    }

    /// A meeting of this key was scheduled, changed or removed: the calendar hears of it at once.
    pub(crate) fn caldav_write(&self, st: &mut State, key: &str, code: &str) {
        let Some(a) = st.caldav.get_mut(key) else { return };
        a.written.insert(code.to_string(), now_ms());
        let acc = a.clone();
        let item = st.scheduled.iter().find(|m| m.code == code).cloned();
        let Some(hub) = self.this.get().and_then(|w| w.upgrade()) else { return };
        let (key, code) = (key.to_string(), code.to_string());
        std::thread::spawn(move || {
            let result = match &item {
                Some(m) if m.repeat != "always" && m.start > 0 => crate::caldav::put(&acc, m, now_ms()),
                _ => crate::caldav::delete(&acc, &code),
            };
            let mut st = hub.state.lock().unwrap();
            let Some(a) = st.caldav.get_mut(&key) else { return };
            a.written.insert(code.clone(), now_ms());
            match result {
                Ok(()) => {
                    a.synced.retain(|c| *c != code);
                    if item.as_ref().is_some_and(|m| m.repeat != "always" && m.start > 0) {
                        a.synced.push(code);
                    }
                    a.error.clear();
                }
                Err(e) => a.error = e,
            }
            hub.save_caldav(&st);
            Self::caldav_tell(&st, &key);
        });
    }

    fn caldav_sync_all(&self) {
        let keys: Vec<String> = self.state.lock().unwrap().caldav.keys().cloned().collect();
        for key in keys {
            self.caldav_spawn(key);
        }
    }

    fn caldav_spawn(&self, key: String) {
        if let Some(hub) = self.this.get().and_then(|w| w.upgrade()) {
            std::thread::spawn(move || hub.caldav_sync(&key));
        }
    }

    /// Reads one calendar back and takes its changes; writes the meetings it does not have yet.
    pub fn caldav_sync(&self, key: &str) {
        let Some(acc) = self.state.lock().unwrap().caldav.get(key).cloned() else { return };
        let started = now_ms();
        let listed = crate::caldav::list(&acc);
        let mut written = Vec::new();
        let mut error = String::new();
        if let Ok(events) = &listed {
            let missing: Vec<Scheduled> = {
                let st = self.state.lock().unwrap();
                st.scheduled.iter().filter(|m| m.calendar == key && m.repeat != "always" && m.start > 0 && !acc.synced.contains(&m.code) && !events.iter().any(|e| e.uid == crate::calendar::uid(&m.code))).cloned().collect()
            };
            for m in missing {
                match crate::caldav::put(&acc, &m, now_ms()) {
                    Ok(()) => written.push(m.code.clone()),
                    Err(e) => error = e,
                }
            }
        }
        let mut st = self.state.lock().unwrap();
        let st = &mut *st;
        let Some(a) = st.caldav.get_mut(key) else { return };
        a.last = now_ms();
        match listed {
            Err(e) => a.error = e,
            Ok(events) => {
                a.error = error;
                let items: Vec<&Scheduled> = st.scheduled.iter().filter(|m| m.calendar == key).collect();
                let fresh = |code: &str| a.written.get(code).is_some_and(|t| *t >= started);
                let changes: Vec<_> = crate::caldav::changes(&items, &a.synced, &events).into_iter().filter(|c| match c {
                    crate::caldav::Change::Moved { code, .. } | crate::caldav::Change::Removed { code } => !fresh(code),
                }).collect();
                a.written.retain(|_, t| *t + 3_600_000 > started);
                // Those just written were not in the listing: not "deleted there".
                a.synced.extend(written);
                let mut changed = false;
                for c in changes {
                    match c {
                        crate::caldav::Change::Moved { code, start, minutes, title } => {
                            if let Some(m) = st.scheduled.iter_mut().find(|m| m.code == code) {
                                m.start = start;
                                m.minutes = minutes;
                                m.title = title;
                                changed = true;
                                self.log.info(format!("Meeting {code} changed in its calendar"));
                            }
                        }
                        crate::caldav::Change::Removed { code } => {
                            st.scheduled.retain(|m| m.code != code);
                            a.synced.retain(|x| *x != code);
                            a.removed.push(code.clone());
                            let drop_from = a.removed.len().saturating_sub(200);
                            a.removed.drain(..drop_from);
                            changed = true;
                            self.log.info(format!("Meeting {code} deleted in its calendar"));
                        }
                    }
                }
                if changed {
                    self.save_scheduled(st);
                }
            }
        }
        self.save_caldav(st);
        Self::caldav_tell(st, key);
    }

    pub fn save_scheduled(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("scheduled.json"), &serde_json::to_string_pretty(&st.scheduled).unwrap_or_default());
    }

    /// Whether a meeting is end-to-end encrypted (chat files are refused there).
    /// How a call the host placed goes: calling, ringing, answered, busy, declined, noAnswer, failed.
    pub fn dial_state(&self, by: u64, number: &str, state: &str, reason: &str, key: &str) {
        let mut st = self.state.lock().unwrap();
        if !matches!(state, "calling" | "ringing" | "answered") {
            st.dial_keys.remove(key);
        }
        if st.clients.contains_key(&by) {
            Self::send(&st, by, &json!({ "t": "dial", "number": number, "state": state, "reason": reason }));
        }
        drop(st);
        self.log.info(format!("Call to {number}: {state}{}", if reason.is_empty() { String::new() } else { format!(" ({reason})") }));
    }

    pub fn meeting_e2ee(&self, code: &str) -> bool {
        self.state.lock().unwrap().meetings.get(code).is_some_and(|m| m.settings.e2ee)
    }

    pub fn save_registrants(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("registrants.json"), &serde_json::to_string_pretty(&st.registrants).unwrap_or_default());
    }

    /// The meeting's registration mode and title, live or scheduled ("off" when there is no such meeting).
    pub(crate) fn registration_of(st: &State, code: &str) -> (String, String) {
        if let Some(m) = st.meetings.get(code) {
            return (m.settings.registration.clone(), m.title.clone());
        }
        st.scheduled.iter().find(|x| x.code == code).map(|x| (x.settings.registration.clone(), x.title.clone())).unwrap_or_else(|| ("off".into(), String::new()))
    }

    pub(crate) fn host_key_of(st: &State, code: &str) -> Option<String> {
        st.meetings.get(code).map(|m| m.host_key.clone()).or_else(|| st.scheduled.iter().find(|x| x.code == code).map(|x| x.host_key.clone()))
    }

    /// Whether `key` opens the meeting's hosts' side: its own host key, or a pass still good.
    pub(crate) fn opens(st: &State, code: &str, key: &str) -> bool {
        !key.is_empty() && (Self::host_key_of(st, code).is_some_and(|k| crate::config::same(&k, key)) || st.meetings.get(code).is_some_and(|m| m.is_pass(key)))
    }

    /// register {code, name, email}: once per email; "auto" approves at once, "manual" waits for the host.
    fn register(&self, st: &mut State, id: u64, v: &Value) {
        let Some(code) = normalize_code(&s(v, "code")) else { return Self::error(st, id, "meeting.badCode") };
        match self.api_register(st, &code, &s(v, "name"), &s(v, "email")) {
            Ok(r) => {
                st.reg_watch.insert(r.token.clone(), id);
                let (_, title) = Self::registration_of(st, &code);
                Self::send(st, id, &json!({ "t": "registered", "code": code, "title": title, "token": r.token, "status": r.status, "name": r.name }));
            }
            Err(e) => Self::error(st, id, &e),
        }
    }

    /// The hosts in the live meeting see the list change at once.
    pub(crate) fn registrants_changed(&self, st: &State, code: &str) {
        let Some(m) = st.meetings.get(code) else { return };
        let list = st.registrants.get(code).cloned().unwrap_or_default();
        for p in m.present().filter(|p| p.role.is_mod()) {
            Self::send(st, p.id, &json!({ "t": "registrants", "code": code, "list": list }));
        }
    }

    /// registrants {code, hostKey?, token?, status?}: the list (and a decision) for the meeting's host
    /// (by its host key) or for a host or co-host in the live meeting.
    fn registrants(&self, st: &mut State, id: u64, v: &Value) {
        let Some(code) = normalize_code(&s(v, "code")) else { return Self::error(st, id, "meeting.badCode") };
        let key = s(v, "hostKey");
        let by_key = Self::opens(st, &code, &key);
        let in_meeting_mod = st.clients[&id].meeting.as_deref() == Some(code.as_str()) && st.meetings.get(&code).and_then(|m| m.people.get(&id)).is_some_and(|p| p.role.is_mod());
        if !by_key && !in_meeting_mod && !Self::owns(st, id, &code) {
            return Self::error(st, id, "host.only");
        }
        let token = s(v, "token");
        let status = s(v, "status");
        if !token.is_empty() && ["approved", "denied", "pending"].contains(&status.as_str()) {
            self.decide_registration(st, &code, &token, &status);
        } else if b(v, "removeAll") {
            st.registrants.remove(&code);
            self.save_registrants(st);
        }
        let list = st.registrants.get(&code).cloned().unwrap_or_default();
        Self::send(st, id, &json!({ "t": "registrants", "code": code, "list": list }));
    }

    pub fn save_history(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("history.json"), &serde_json::to_string(&st.history).unwrap_or_default());
    }

    // ───────── sending

    pub(crate) fn send(st: &State, id: u64, v: &Value) {
        if let Some(c) = st.clients.get(&id) {
            let _ = c.tx.send(v.to_string());
        }
    }

    /// Sends to one connection from another thread (the media router).
    pub fn send_to(&self, id: u64, v: &Value) {
        if self.watchers.take(id, v) {
            return;
        }
        let st = self.state.lock().unwrap();
        Self::send(&st, id, v);
    }

    pub(crate) fn sfu_cmd(&self, cmd: crate::sfu::Cmd) {
        if let Some(r) = self.sfu.lock().unwrap().as_ref() {
            r.send(cmd);
        }
    }

    /// Whether the meeting's media goes through the router: its setting, its size and whether the
    /// router is there. Everyone's window follows the meeting's `sfu` (and connects anew).
    pub(crate) fn update_sfu(&self, st: &mut State, code: &str) {
        let cfg = self.cfg();
        let router = self.sfu.lock().unwrap().is_some();
        let Some(m) = st.meetings.get_mut(code) else { return };
        let present = m.people.values().filter(|p| !p.waiting && p.device != "phone").count() as u64;
        m.grown |= present >= cfg.sfu_from;
        let want = router
            && cfg.sfu
            && !m.settings.e2ee
            && match m.settings.media.as_str() {
                "sfu" => true,
                "mesh" => false,
                // A webinar's attendees are hidden from the panelists: the router reaches them all.
                _ => m.settings.webinar || m.grown,
            }
            // Only while the server records the meeting or shows it in its window.
            || (router && !m.settings.e2ee && (m.server_rec.is_some() || m.watched > 0));
        if want == m.sfu {
            return;
        }
        m.sfu = want;
        if !want {
            m.watched = 0;
            self.watch_end(code);
            let ids: Vec<u64> = m.people.keys().copied().collect();
            for person in ids {
                self.sfu_cmd(crate::sfu::Cmd::Leave { person });
            }
        }
        self.log.info(format!("Meeting {code}: media {}", if want { "through the server (router)" } else { "between the windows (mesh)" }));
        Self::meeting_changed(st, code);
    }

    pub(crate) fn error(st: &State, id: u64, code: &str) {
        Self::send(st, id, &json!({ "t": "error", "code": code }));
    }

    pub(crate) fn notice(st: &State, id: u64, key: &str, args: Value) {
        Self::send(st, id, &json!({ "t": "notice", "key": key, "args": args }));
    }

    /// To everyone in the meeting (not the waiting room), or only those `filter` lets through.
    pub(crate) fn broadcast(st: &State, code: &str, v: &Value, filter: impl Fn(&Person) -> bool) {
        if let Some(m) = st.meetings.get(code) {
            let text = v.to_string();
            for p in m.present().filter(|p| filter(p)) {
                if let Some(c) = st.clients.get(&p.id) {
                    let _ = c.tx.send(text.clone());
                }
            }
        }
    }

    /// The meeting's state to everyone present, each with their own view.
    pub(crate) fn meeting_changed(st: &State, code: &str) {
        if let Some(m) = st.meetings.get(code) {
            for p in m.present() {
                Self::send(st, p.id, &json!({ "t": "meeting", "m": m.view(p) }));
            }
        }
    }

    /// A person changed: to everyone present; people in the waiting room are seen by the hosts only.
    /// Someone tells the hosts about a person (what they did and, if they like, a few words): the
    /// hosts and co-hosts get it at once, and the server's log keeps it.
    fn report(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let target = v.get("id").and_then(Value::as_u64).unwrap_or(0);
        let reason = s(v, "reason");
        if !["inappropriate", "harassment", "spam", "disruption", "other"].contains(&reason.as_str()) {
            return Self::error(st, me.id, "bad");
        }
        // (A webinar's attendees do not see one another, so they cannot name one another either.)
        let seen = |p: &&Person| p.id != me.id && !p.waiting && !(me.role == Role::Viewer && p.role == Role::Viewer && st.meetings[code].settings.webinar);
        let Some(who) = st.meetings[code].people.get(&target).filter(seen).map(|p| p.name.clone()) else {
            return Self::error(st, me.id, "report.noOne");
        };
        let text = clean(&s(v, "text"), 500);
        let msg = json!({ "t": "report", "from": me.id, "fromName": me.name, "id": target, "name": who, "reason": reason, "text": text, "at": now_ms() });
        Self::broadcast(st, code, &msg, |p| p.role.is_mod() && p.id != target);
        Self::notice(st, me.id, "notice.reported", json!({ "name": who }));
        self.log.warn(format!("{} reported {who} in {code}: {reason}{}", me.name, if text.is_empty() { String::new() } else { format!(" — {text}") }));
    }

    fn person_changed(st: &State, code: &str, pid: u64) {
        let Some(m) = st.meetings.get(code) else { return };
        let Some(p) = m.people.get(&pid) else { return };
        let msg = json!({ "t": "participant", "p": p });
        Self::broadcast(st, code, &msg, |to| (!p.waiting || to.role.is_mod()) && m.sees(to, p));
        if m.hidden(p) && !p.waiting {
            // Made an attendee: gone from the others' lists.
            Self::broadcast(st, code, &json!({ "t": "left", "id": pid, "hidden": true }), |to| !m.sees(to, p));
        }
    }

    // ───────── messages

    pub fn message(&self, id: u64, text: &str) {
        let Ok(v) = serde_json::from_str::<Value>(text) else { return };
        let kind = s(&v, "t");
        let cfg = self.cfg();
        let mut st = self.state.lock().unwrap();
        if !st.clients.contains_key(&id) {
            return;
        }
        if kind == "hello" {
            return self.hello(&mut st, &cfg, id, &v);
        }
        if kind == "ping" {
            return Self::send(&st, id, &json!({ "t": "pong", "at": now_ms() }));
        }
        if !st.clients[&id].hello {
            return Self::error(&st, id, "hello.first");
        }
        match kind.as_str() {
            "ssoPoll" => {
                // The sign-in this app opened in a browser: done yet?
                match self.sso.poll(&s(&v, "state")) {
                    None => Self::send(&st, id, &json!({ "t": "sso", "state": s(&v, "state"), "done": false })),
                    Some(Err(e)) => Self::send(&st, id, &json!({ "t": "sso", "state": s(&v, "state"), "done": true, "error": e })),
                    Some(Ok((token, who))) => {
                        let c = st.clients.get_mut(&id).unwrap();
                        c.name = who.name.clone();
                        c.sso = Some(who.clone());
                        self.log.info(format!("{} signed in ({})", who.name, who.email));
                        Self::send(&st, id, &json!({ "t": "sso", "state": s(&v, "state"), "done": true, "token": token, "name": who.name, "email": who.email, "view": Self::sso_view(&cfg, Some(&who)) }));
                        self.link_sso_account(&mut st, &cfg, id, &who);
                    }
                }
            }
            "ssoSignOut" => {
                self.sso.sign_out(&s(&v, "token"));
                st.clients.get_mut(&id).unwrap().sso = None;
                Self::send(&st, id, &json!({ "t": "sso", "done": true, "signedOut": true, "view": Self::sso_view(&cfg, None) }));
            }
            "create" | "schedule" if Self::sso_needed(&cfg, &st.clients[&id], "create") => Self::error(&st, id, "sso.required"),
            "create" | "schedule" if Self::account_needed(&cfg, &st, id) => Self::error(&st, id, "account.required"),
            "create" | "schedule" if Self::two_factor_missing(&cfg, &st, id) => Self::error(&st, id, "account.twoFactorNeeded"),
            "create" | "schedule" if !Self::policy_for(&st, id).create => Self::error(&st, id, "policy.off"),
            "push" => self.push_msg(&st, id, &v),
            "board" => self.board_msg(&mut st, id, &v),
            "doc" => self.doc_msg(&mut st, &cfg, id, &v),
            "clip" => self.clip_msg(&mut st, &cfg, id, &v),
            "surveyAnswer" => self.survey_answer(&mut st, id, &v),
            "surveyResults" => self.survey_results(&mut st, id, &v),
            "account" => self.account_msg(&mut st, &cfg, id, &v),
            "invite" => {
                // Outside a meeting: by its host key, or as the account that owns it.
                let code = normalize_code(&s(&v, "code")).unwrap_or_default();
                let key = s(&v, "hostKey");
                let mine = Self::opens(&st, &code, &key) || Self::owns(&st, id, &code);
                if !mine {
                    return Self::error(&st, id, "host.only");
                }
                self.invite(&mut st, &cfg, id, &code, &v);
            }
            "join" if Self::sso_needed(&cfg, &st.clients[&id], "join") => Self::error(&st, id, "sso.required"),
            "create" => self.create(&mut st, &cfg, id, &v),
            "schedule" => self.schedule(&mut st, &cfg, id, &v),
            "register" => self.register(&mut st, id, &v),
            "registrants" => self.registrants(&mut st, id, &v),
            "registration" => {
                // Asking again how one's registration stands (the personal link opened later).
                let code = normalize_code(&s(&v, "code")).unwrap_or_default();
                let tok = s(&v, "token");
                let (_, title) = Self::registration_of(&st, &code);
                match st.registrants.get(&code).and_then(|l| l.iter().find(|r| r.token == tok)).cloned() {
                    Some(r) => {
                        st.reg_watch.insert(r.token.clone(), id);
                        Self::send(&st, id, &json!({ "t": "registered", "code": code, "title": title, "token": r.token, "status": r.status, "name": r.name }));
                    }
                    None => Self::error(&st, id, "registration.unknown"),
                }
            }
            "unschedule" => {
                let code = s(&v, "code");
                let key = s(&v, "hostKey");
                let before = st.scheduled.len();
                let owned = Self::owns(&st, id, &code);
                let pmi = st.clients[&id].account.as_ref().and_then(|a| st.accounts.get(a)).is_some_and(|a| a.pmi == code);
                let mine = |x: &Scheduled| x.code == code && (crate::config::same(&x.host_key, &key) || (owned && !pmi));
                let calendar = st.scheduled.iter().find(|x| mine(x)).map(|x| x.calendar.clone());
                st.scheduled.retain(|x| !mine(x));
                if st.scheduled.len() != before {
                    self.save_scheduled(&st);
                    if let Some(k) = calendar {
                        self.caldav_write(&mut st, &k, &code);
                    }
                    self.event("meeting.unscheduled", json!({ "code": code }));
                    Self::send(&st, id, &json!({ "t": "unscheduled", "code": code }));
                } else {
                    Self::error(&st, id, "meeting.notFound");
                }
            }
            "team" => self.team(&mut st, id, &v),
            "caldav" => self.caldav(&mut st, id, &v),
            "lookup" => {
                let code = normalize_code(&s(&v, "code")).unwrap_or_default();
                let live = st.meetings.get(&code).map(|m| json!({ "title": m.title, "hasPasscode": !m.passcode_hash.is_empty(), "live": true, "waitingRoom": m.settings.waiting_room, "people": m.present().count() }));
                let later = st.scheduled.iter().find(|x| x.code == code).map(|x| json!({ "title": x.title, "hasPasscode": !x.passcode_hash.is_empty(), "live": false, "waitingRoom": x.settings.waiting_room, "start": x.start }));
                let found = live.or(later);
                // Another server of the cluster may hold it: the window is told where.
                let elsewhere = if found.is_none() { self.cluster.holder(&code).map(|p| json!({ "url": p.url, "fingerprint": p.fingerprint, "server": p.name })) } else { None };
                Self::send(&st, id, &json!({ "t": "lookup", "code": code, "found": found, "redirect": elsewhere }));
            }
            "join" => self.join(&mut st, &cfg, id, &v),
            "cloudList" => {
                // The recordings of the meetings whose host key the window knows.
                let keys: Vec<(String, String)> = v.get("meetings").and_then(|x| x.as_array()).map(|a| a.iter().map(|k| (s(k, "code"), s(k, "hostKey"))).filter(|(c, k)| !c.is_empty() && !k.is_empty()).collect()).unwrap_or_default();
                let media = self.media.lock().unwrap();
                let items: Vec<Value> = media.recordings.iter().filter(|r| keys.iter().any(|(c, k)| *c == r.code && (r.opens(k) || Self::opens(&st, c, k)))).map(|r| r.view()).collect();
                drop(media);
                Self::send(&st, id, &json!({ "t": "cloudList", "items": items }));
            }
            "cloudDelete" => {
                let rid = s(&v, "id");
                let mut media = self.media.lock().unwrap();
                let key = s(&v, "hostKey");
                let mine = media.recordings.iter().any(|r| r.id == rid && (r.opens(&key) || Self::opens(&st, &r.code, &key)));
                if mine && media.recordings.iter().any(|r| r.id == rid && st.holds.recording(r)) {
                    drop(media);
                    return Self::error(&st, id, "hold.kept");
                }
                let ok = mine && media.delete(&rid);
                drop(media);
                if ok {
                    self.log.info(format!("Cloud recording {rid} deleted"));
                    Self::send(&st, id, &json!({ "t": "cloudDeleted", "id": rid }));
                } else {
                    Self::error(&st, id, "cloud.notFound");
                }
            }
            "leave" => {
                self.leave(&mut st, id, false);
                Self::send(&st, id, &json!({ "t": "left", "id": id, "self": true }));
            }
            "end" => self.end(&mut st, id),
            _ => self.in_meeting(&mut st, &cfg, id, &kind, &v),
        }
    }

    /// What a client learns about single sign-on: the policy and who it is signed in as.
    fn sso_view(cfg: &Config, who: Option<&crate::sso::Identity>) -> Value {
        if !crate::sso::configured(cfg) {
            return json!({ "policy": "off" });
        }
        json!({ "policy": cfg.sso_policy, "signedIn": who.is_some(), "name": who.map(|w| w.name.clone()), "email": who.map(|w| w.email.clone()) })
    }

    /// Whether this connection must sign in first for `what` ("create" or "join").
    fn sso_needed(cfg: &Config, c: &Client, what: &str) -> bool {
        crate::sso::configured(cfg) && c.sso.is_none() && c.device != "phone" && (cfg.sso_policy == "required" || (what == "create" && cfg.sso_policy == "create"))
    }

    fn hello(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        let name = clean(&s(v, "name"), 60);
        let c = st.clients.get_mut(&id).unwrap();
        c.name = if name.is_empty() { "Guest".into() } else { name };
        c.device = match s(v, "device").as_str() {
            "web" => "web".into(),
            "phone" => "phone".into(),
            _ => "app".into(),
        };
        c.device_id = clean(&s(v, "deviceId"), 80);
        if crate::sso::configured(cfg) {
            if let Some(who) = self.sso.session(&s(v, "ssoToken")) {
                c.name = who.name.clone();
                c.sso = Some(who);
            }
        }
        // Signed in to an account on this device before: still so (and named by it).
        if cfg.accounts != "off" {
            if let Some(a) = st.accounts.session(&s(v, "accountToken")) {
                let (aid, aname) = (a.id.clone(), a.name.clone());
                let c = st.clients.get_mut(&id).unwrap();
                c.account = Some(aid);
                c.name = aname;
            } else if let Some(email) = st.clients[&id].sso.as_ref().map(|w| w.email.clone()) {
                if let Some(a) = st.accounts.by_email(&email).filter(|a| !a.disabled) {
                    let aid = a.id.clone();
                    st.clients.get_mut(&id).unwrap().account = Some(aid);
                }
            }
        }
        let c = st.clients.get_mut(&id).unwrap();
        let first = !c.hello;
        c.hello = true;
        let (cname, caddr, ctoken) = (c.name.clone(), c.address.clone(), c.token.clone());
        if first {
            self.log.info(format!("{cname} connected from {caddr}"));
        }
        Self::send(st, id, &json!({
            "t": "welcome", "id": id, "token": ctoken, "server": cfg.name, "version": VERSION, "protocol": PROTOCOL,
            "fingerprint": self.fingerprint(), "stun": cfg.stun, "ice": cfg.ice_servers, "createPolicy": cfg.create_policy,
            // The relay on the meeting port (UDP and TCP): user name and password for this connection, a day long.
            "turn": if cfg.turn { let (u, p) = self.turn.credentials(id, 86_400); json!({ "username": u, "credential": p, "ttl": 86_400 }) } else { Value::Null },
            "maxFileMb": cfg.max_file_mb, "maxParticipants": cfg.max_participants,
            "ai": crate::ai::configured(cfg), "cloud": true,
            // The router takes a camera in layers (simulcast) and picks one per viewer.
            "sfuLayers": true,
            "sip": { "port": self.sip_port.load(Ordering::Relaxed), "number": cfg.sip_number, "h323": self.h323_port.load(Ordering::Relaxed) },
            // Where others reach this server (an invitation link must not say "localhost").
            "addresses": crate::admin::reachable(cfg.public),
            "sso": Self::sso_view(cfg, st.clients[&id].sso.as_ref()),
            // Accounts: the policy, and who this connection is signed in as.
            "accounts": { "policy": cfg.accounts, "signUp": cfg.sign_up, "minPassword": crate::accounts::MIN_PASSWORD, "twoFactor": cfg.two_factor, "directory": crate::ldap::configured(cfg) },
            "push": cfg.push,
            "clips": { "on": cfg.clips, "maxMb": cfg.max_clip_mb },
            "docs": cfg.docs,
            "account": st.clients[&id].account.as_ref().and_then(|a| st.accounts.get(a)).map(|a| Self::me_view(st, a)),
            "mail": crate::mail::configured(cfg),
            "cluster": if crate::cluster::on(cfg) { json!({ "id": cfg.cluster_id, "servers": 1 + self.cluster.peers.lock().unwrap().len() }) } else { Value::Null },
            "serverRecord": self.sfu.lock().unwrap().is_some() && cfg.sfu,
        }));
    }

    fn create(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        if !cfg.may_create(&s(v, "createPassword")) {
            return Self::error(st, id, "create.denied");
        }
        if self.redirect_create(st, cfg, id, v) {
            return;
        }
        if st.meetings.len() >= cfg.max_meetings {
            return Self::error(st, id, "server.full");
        }
        let code = new_code(&|c: &str| self.code_taken(st, c));
        let title = clean(&s(v, "title"), 100);
        // The name the creator gives now (it may have changed since the connection said hello).
        let name = { let n = clean(&s(v, "name"), 60); if n.is_empty() { st.clients[&id].name.clone() } else { n } };
        let title = if title.is_empty() { format!("{name}'s meeting") } else { title };
        let mut settings = Settings::from_value(v.get("settings"));
        // Only signed-in people would shut everyone out of a server without single sign-on.
        settings.signed_in_only &= crate::sso::configured(cfg);
        let policy = Self::policy_for(st, id);
        policy.fix(&mut settings);
        let mut m = Meeting::new(code.clone(), title.clone(), &clean(&s(v, "passcode"), 40), settings);
        m.policy = policy;
        let host_key = m.host_key.clone();
        st.meetings.insert(code.clone(), m);
        self.own_meeting(st, id, &code);
        self.log.info(format!("{name} started meeting {code} ({title})"));
        Self::send(st, id, &json!({ "t": "created", "code": code, "hostKey": host_key, "title": title }));
        let join = json!({ "code": code, "passcode": s(v, "passcode"), "hostKey": host_key, "name": name, "audio": b(v, "audio"), "video": b(v, "video"), "cameraStream": s(v, "cameraStream") });
        self.join(st, cfg, id, &join);
    }

    fn schedule(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        if !cfg.may_create(&s(v, "createPassword")) {
            return Self::error(st, id, "create.denied");
        }
        let repeat = s(v, "repeat");
        let repeat = if ["daily", "weekly", "monthly", "always"].contains(&repeat.as_str()) { repeat } else { "none".into() };
        // Changing a meeting already scheduled (its host key proves it is theirs).
        let existing = normalize_code(&s(v, "code")).and_then(|code| st.scheduled.iter().position(|x| x.code == code && crate::config::same(&x.host_key, &s(v, "hostKey"))));
        let code = existing.map(|i| st.scheduled[i].code.clone()).unwrap_or_else(|| new_code(&|c: &str| self.code_taken(st, c)));
        let salt = crate::config::new_salt();
        let passcode = clean(&s(v, "passcode"), 40);
        let item = Scheduled {
            code: code.clone(),
            title: { let t = clean(&s(v, "title"), 100); if t.is_empty() { format!("{}'s meeting", st.clients[&id].name) } else { t } },
            passcode_hash: if passcode.is_empty() { String::new() } else { crate::config::salted(&salt, &passcode) },
            passcode_salt: salt,
            host_key: existing.map(|i| st.scheduled[i].host_key.clone()).unwrap_or_else(crate::config::new_salt),
            start: n(v, "start"),
            minutes: n(v, "minutes").clamp(5, 24 * 60),
            repeat,
            settings: { let mut x = Settings::from_value(v.get("settings")); x.signed_in_only &= crate::sso::configured(cfg); Self::policy_for(st, id).fix(&mut x); x },
            created_at: now_ms(),
            owner: st.clients[&id].name.clone(),
            calendar: { let k = s(v, "calendar"); if crate::calendar::valid_key(&k) { k } else { existing.map(|i| st.scheduled[i].calendar.clone()).unwrap_or_default() } },
            account: existing.map(|i| st.scheduled[i].account.clone()).filter(|a| !a.is_empty()).or_else(|| st.clients[&id].account.clone()).unwrap_or_default(),
            invitees: existing.map(|i| st.scheduled[i].invitees.clone()).unwrap_or_default(),
        };
        let reply = json!({ "t": "scheduled", "code": code, "hostKey": item.host_key, "panelistKey": if item.settings.webinar { json!(crate::model::panelist_key(&item.host_key)) } else { Value::Null }, "title": item.title, "start": item.start, "minutes": item.minutes, "repeat": item.repeat });
        match existing {
            Some(i) => st.scheduled[i] = item,
            None => st.scheduled.push(item),
        }
        self.save_scheduled(st);
        self.own_meeting(st, id, &code);
        self.log.info(format!("Meeting {code} scheduled"));
        self.event("meeting.scheduled", json!({ "code": code, "title": reply["title"], "start": reply["start"], "minutes": reply["minutes"], "repeat": reply["repeat"], "by": st.clients[&id].name }));
        Self::send(st, id, &reply);
        if let Some(m) = st.scheduled.iter().find(|x| x.code == code) {
            let calendar = m.calendar.clone();
            self.caldav_write(st, &calendar, &code);
        }
    }

    fn join(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        let Some(code) = normalize_code(&s(v, "code")) else { return Self::error(st, id, "meeting.badCode") };
        if st.clients[&id].meeting.is_some() {
            self.leave(st, id, false);
        }
        // A scheduled meeting begins when the first person comes.
        if !st.meetings.contains_key(&code) {
            if !st.scheduled.iter().any(|x| x.code == code) && self.redirect_join(st, id, &code, v) {
                return;
            }
            let Some(plan) = st.scheduled.iter().find(|x| x.code == code).cloned() else { return Self::error(st, id, "meeting.notFound") };
            let mut m = Meeting::new(code.clone(), plan.title.clone(), "", plan.settings.clone());
            m.passcode_salt = plan.passcode_salt;
            m.passcode_hash = plan.passcode_hash;
            m.host_key = plan.host_key;
            m.scheduled = true;
            m.policy = st.accounts.policy(&plan.account);
            m.policy.clone().fix(&mut m.settings);
            st.meetings.insert(code.clone(), m);
        }
        let client = &st.clients[&id];
        let (cname, cdevice, cdevice_id, caddr) = (client.name.clone(), client.device.clone(), client.device_id.clone(), client.address.clone());
        let m = st.meetings.get(&code).unwrap();
        // The host key, or signed in as one of the alternative hosts.
        let email = client.sso.as_ref().map(|w| w.email.clone()).unwrap_or_default();
        let key = s(v, "hostKey");
        let own_key = Self::owns(st, id, &code) || (!key.is_empty() && crate::config::same(&key, &m.host_key));
        let by_pass = m.is_pass(&key);
        let is_host = own_key || by_pass || m.settings.is_alt_host(&email);
        let panelist = m.settings.webinar && crate::config::same(&s(v, "panelistKey"), &crate::model::panelist_key(&m.host_key));
        // A phone the host called: no passcode, no lock, no waiting room (the host asked for them).
        let dial_key = s(v, "dialKey");
        let invited = cdevice == "phone" && !dial_key.is_empty() && st.dial_keys.get(&dial_key).is_some_and(|(c, _)| *c == code);
        if m.settings.signed_in_only && !is_host && !invited && client.sso.is_none() && cdevice != "phone" && crate::sso::configured(cfg) {
            return Self::error(st, id, "meeting.signInNeeded");
        }
        if !is_host && !invited && !m.passcode_ok(&s(v, "passcode")) {
            return Self::error(st, id, if s(v, "passcode").is_empty() { "meeting.passcodeNeeded" } else { "meeting.wrongPasscode" });
        }
        if !is_host && !invited && m.locked {
            return Self::error(st, id, "meeting.locked");
        }
        // A phone line goes through the server's bridge: not in an end-to-end encrypted meeting.
        if m.settings.e2ee && cdevice == "phone" {
            return Self::error(st, id, "meeting.e2ee");
        }
        // Registration: only people the host approved come in (by their own key); their registered name is used.
        let mut reg_name = String::new();
        if !is_host && m.settings.registration != "off" && cdevice != "phone" {
            let tok = s(v, "regToken");
            let found = st.registrants.get(&code).and_then(|l| l.iter().find(|r| !tok.is_empty() && r.token == tok)).cloned();
            match found {
                Some(r) if r.status == "approved" => reg_name = r.name,
                Some(r) if r.status == "pending" => return Self::error(st, id, "registration.pending"),
                Some(_) => return Self::error(st, id, "registration.denied"),
                None => return Self::error(st, id, "registration.required"),
            }
        }
        if !is_host && !cdevice_id.is_empty() && m.banned.contains(&cdevice_id) {
            return Self::error(st, id, "meeting.removed");
        }
        if m.people.len() >= cfg.max_participants || (m.policy.max_people > 0 && m.people.len() >= m.policy.max_people as usize) || (!is_host && m.settings.max_people > 0 && m.people.len() >= m.settings.max_people as usize) {
            return Self::error(st, id, "meeting.full");
        }
        let host_here = m.host().is_some();
        let viewer = b(v, "viewer");
        // Signed in with single sign-on: the name the organization knows.
        let sso_name = st.clients[&id].sso.as_ref().map(|w| w.name.clone()).unwrap_or_default();
        let name = if !reg_name.is_empty() { reg_name } else if !sso_name.is_empty() { sso_name } else { let n = clean(&s(v, "name"), 60); if n.is_empty() { cname } else { n } };
        let role = if is_host {
            if host_here { Role::Cohost } else { Role::Host }
        } else if viewer || (m.settings.webinar && !panelist) {
            // A webinar's attendee (the panelist link makes a panelist).
            Role::Viewer
        } else {
            Role::Participant
        };
        let practice = role == Role::Viewer && m.settings.webinar && m.settings.practice;
        let waiting = !role.is_mod() && !invited && (practice || m.settings.waiting_room || (!host_here && !m.settings.join_before_host && m.scheduled));
        let settings = m.settings.clone();
        let now = now_ms();
        let phone = cdevice == "phone";
        let person = Person {
            id,
            name: name.clone(),
            role,
            device: cdevice,
            audio: b(v, "audio") && !settings.mute_on_entry && role != Role::Viewer && !b(v, "companion"),
            // A room system's camera (a SIP line with H.264) is on from the start, as a room's is.
            video: b(v, "video") && (settings.video_on_entry || phone) && settings.allow_video && role != Role::Viewer && !b(v, "companion"),
            screen: false,
            screen_stream: String::new(),
            camera_stream: clean(&s(v, "cameraStream"), 80),
            phone_stream: String::new(),
            translate: String::new(),
            hand_at: 0,
            room: 0,
            waiting,
            companion: b(v, "companion"),
            joined_at: now,
            may_record: false,
            may_share: false,
            share_together: false,
            share_from: 0,
            status: String::new(),
            interp_lang: String::new(),
            unmute_ok: false,
            device_id: cdevice_id,
            address: caddr,
        };
        if invited {
            st.dial_keys.remove(&dial_key);
        }
        let m = st.meetings.get_mut(&code).unwrap();
        if m.started_at == 0 {
            m.started_at = now;
            let (title, scheduled) = (m.title.clone(), m.scheduled);
            self.event("meeting.started", json!({ "code": code, "title": title, "scheduled": scheduled, "at": now }));
        }
        m.people.insert(id, person);
        if own_key {
            m.key_holders.insert(id);
        } else if by_pass {
            // The same window again: its pass goes when this person's role does.
            if let Some(p) = m.passes.iter_mut().find(|p| crate::config::same(&p.key, &key)) {
                p.people.push(id);
            }
        }
        st.clients.get_mut(&id).unwrap().meeting = Some(code.clone());
        if waiting {
            let reason = if practice { "practice" } else if !host_here && !settings.join_before_host && st.meetings[&code].scheduled { "host" } else { "room" };
            let (title, message) = (st.meetings[&code].title.clone(), st.meetings[&code].settings.waiting_message.clone());
            Self::send(st, id, &json!({ "t": "waiting", "code": code, "title": title, "reason": reason, "message": message }));
            Self::person_changed(st, &code, id);
            // (Attendees who wait for a practice session to end are not announced one by one.)
            let mods: Vec<u64> = if practice { Vec::new() } else { st.meetings[&code].present().filter(|p| p.role.is_mod()).map(|p| p.id).collect() };
            if mods.is_empty() && !practice {
                // No host is here: the meeting's owner hears of it on their devices (a minute apart).
                let last = &mut st.meetings.get_mut(&code).unwrap().owner_told;
                if now.saturating_sub(*last) >= 60_000 {
                    *last = now;
                    for a in Self::owners_of(st, &code) {
                        self.push_account(&a, &title, &format!("{name} is waiting for you · {name} 님이 기다립니다"), &format!("/#{code}"));
                    }
                }
            }
            for to in mods {
                Self::notice(st, to, "notice.waiting", json!({ "name": name }));
            }
            self.log.info(format!("{name} waits to join {code}"));
            return;
        }
        self.admitted(st, &code, id, is_host);
        // The host has come: people waiting for the host may come in (the waiting room still holds them if it is on).
        if role == Role::Host && !settings.waiting_room {
            let waiting: Vec<u64> = st.meetings[&code].people.values().filter(|p| p.waiting).map(|p| p.id).collect();
            for w in waiting {
                st.meetings.get_mut(&code).unwrap().people.get_mut(&w).unwrap().waiting = false;
                self.admitted(st, &code, w, false);
            }
        }
    }

    /// In the meeting: the person gets everything, everyone else gets the person.
    fn admitted(&self, st: &mut State, code: &str, id: u64, with_key: bool) {
        let m = st.meetings.get_mut(code).unwrap();
        let p = m.people.get(&id).unwrap().clone();
        m.attendance.push(Attendance { id: p.id, name: p.name.clone(), role: p.role, joined: now_ms(), left: 0, address: p.address.clone() });
        let key = if with_key || p.role == Role::Host { json!(m.key_for(id)) } else { Value::Null };
        let m = &st.meetings[code];
        let people: Vec<&Person> = m.people.values().filter(|x| (!x.waiting || p.role.is_mod()) && m.sees(&p, x)).collect();
        let chat: Vec<&Value> = m.chat.iter().filter(|c| { let to = n(c, "to"); let from = n(c, "from"); to == 0 || to == id || from == id || (to == u64::MAX && p.role.is_mod()) }).collect();
        let reply = json!({
            "t": "joined", "self": p, "meeting": m.view(&p), "people": people, "chat": chat,
            "whiteboard": m.whiteboard, "transcript": m.transcript, "hostKey": key,
        });
        Self::send(st, id, &reply);
        Self::person_changed(st, code, id);
        self.event("participant.joined", json!({ "code": code, "id": p.id, "name": p.name, "role": p.role, "device": p.device, "email": st.clients.get(&id).and_then(|c| c.account.as_ref()).and_then(|a| st.accounts.get(a)).map(|a| a.email.clone()) }));
        if m.settings.show_join_leave {
            self.log.info(format!("{} joined {code}", p.name));
        }
        Self::pick_bridge(st, code);
        self.update_sfu(st, code);
        Self::team_presence_of(st, id);
        if st.meetings[code].settings.webinar {
            Self::meeting_changed(st, code);
        }
    }

    pub(crate) fn leave(&self, st: &mut State, id: u64, removed: bool) {
        self.sfu_cmd(crate::sfu::Cmd::Leave { person: id });
        if let Some(code) = st.clients.get(&id).and_then(|c| c.meeting.clone()) {
            let owned: Vec<String> = self.media.lock().unwrap().sessions.values().filter(|x| x.owner == id).map(|x| x.sid.clone()).collect();
            for sid in owned {
                self.stop_media(st, &code, &sid);
            }
        }
        let Some(code) = st.clients.get_mut(&id).and_then(|c| c.meeting.take()) else { return };
        if !removed {
            if let Some(survey) = self.survey_for(st, &code, id) {
                Self::send(st, id, &survey);
            }
        }
        Self::team_presence_of(st, id);
        let Some(m) = st.meetings.get_mut(&code) else { return };
        let Some(p) = m.people.remove(&id) else { return };
        if let Some(a) = m.attendance.iter_mut().rev().find(|a| a.id == p.id && a.left == 0) {
            a.left = now_ms();
        }
        m.recording.remove(&id);
        m.spotlight.retain(|x| *x != id);
        m.breakout.assign.remove(&id);
        m.remote.retain(|(o, c)| *o != id && *c != id);
        let turned = m.slides.len() + m.sign.len();
        m.slides.retain(|(o, c)| *o != id && *c != id);
        m.sign.retain(|x| *x != id);
        let changed = turned != m.slides.len() + m.sign.len();
        if m.captioner == id {
            m.captioner = 0;
        }
        if removed && !m.settings.allow_rejoin && !p.device_id.is_empty() {
            m.banned.insert(p.device_id.clone());
        }
        if removed {
            m.revoke_pass(id);
        }
        let empty = m.people.is_empty();
        let mut new_host = None;
        if p.role == Role::Host && !empty {
            // The host's role passes on: a co-host first, then whoever came first (not a viewer).
            let next = m.present().filter(|x| x.role == Role::Cohost).min_by_key(|x| x.joined_at).or_else(|| m.present().filter(|x| x.role == Role::Participant).min_by_key(|x| x.joined_at)).map(|x| x.id);
            if let Some(next) = next {
                m.people.get_mut(&next).unwrap().role = Role::Host;
                new_host = Some(next);
            }
        }
        let msg = json!({ "t": "left", "id": id, "name": p.name });
        let hidden = st.meetings[&code].hidden(&p);
        Self::broadcast(st, &code, &msg, |to| !hidden || to.role.is_mod());
        if changed || st.meetings[&code].settings.webinar {
            Self::meeting_changed(st, &code);
        }
        if let Some(h) = new_host {
            Self::person_changed(st, &code, h);
            Self::meeting_changed(st, &code);
            let key = st.meetings.get_mut(&code).unwrap().key_for(h);
            Self::send(st, h, &json!({ "t": "hostKey", "hostKey": key }));
            Self::notice(st, h, "notice.youAreHost", json!({}));
        }
        self.log.info(format!("{} left {code}", p.name));
        if !p.waiting {
            self.event("participant.left", json!({ "code": code, "id": p.id, "name": p.name, "minutes": (now_ms().saturating_sub(p.joined_at)) / 60_000 }));
        }
        if empty {
            self.finish(st, &code);
        } else {
            Self::pick_bridge(st, &code);
        }
    }

    /// The meeting is over: its attendance goes to the history; a scheduled meeting keeps its code.
    fn finish(&self, st: &mut State, code: &str) {
        self.stop_server_rec(st, code, "");
        self.watch_end(code);
        let sids: Vec<String> = self.media.lock().unwrap().sessions.values().filter(|x| x.code == code).map(|x| x.sid.clone()).collect();
        for sid in sids {
            self.stop_media(st, code, &sid);
        }
        let Some(m) = st.meetings.remove(code) else { return };
        let passes: Vec<String> = m.passes.iter().map(|p| p.key.clone()).collect();
        self.media.lock().unwrap().keep_passes(code, &m.host_key, &passes);
        let people = m.attendance.iter().map(|a| a.name.clone()).collect::<std::collections::HashSet<_>>().len();
        if m.started_at > 0 {
            let summary = crate::ai::builtin_summary(&Self::material(&m, None, "en"));
            self.event("meeting.ended", json!({ "code": m.code, "title": m.title, "startedAt": m.started_at, "endedAt": now_ms(), "people": people, "attendanceCsv": m.attendance_csv() }));
            st.history.push(Finished { code: m.code.clone(), title: m.title.clone(), started_at: m.started_at, ended_at: now_ms(), people, attendance_csv: m.attendance_csv(), summary, polls_csv: if m.polls.iter().any(|p| p.state != "draft") { crate::model::polls_csv(&m.polls) } else { String::new() } });
            let mut over = st.history.len().saturating_sub(500);
            let holds = &st.holds;
            st.history.retain(|f| {
                let goes = over > 0 && !holds.on("meeting", &f.code);
                over -= usize::from(goes);
                !goes
            });
            self.save_history(st);
        }
        let ids: Vec<String> = st.files.iter().filter(|(_, f)| f.meeting == code).map(|(k, _)| k.clone()).collect();
        for k in ids {
            if let Some(f) = st.files.remove(&k) {
                let _ = std::fs::remove_file(&f.path);
            }
        }
        // A one-time scheduled meeting is used up once its time has passed.
        st.scheduled.retain(|x| !(x.code == code && x.repeat == "none" && x.start + x.minutes * 60_000 < now_ms()));
        self.save_scheduled(st);
        self.log.info(format!("Meeting {code} ended"));
    }

    fn end(&self, st: &mut State, id: u64) {
        let Some(code) = st.clients.get(&id).and_then(|c| c.meeting.clone()) else { return };
        let is_host = st.meetings.get(&code).and_then(|m| m.people.get(&id)).map(|p| p.role == Role::Host).unwrap_or(false);
        if !is_host {
            return Self::error(st, id, "host.only");
        }
        self.end_meeting(st, &code, "ended");
    }

    pub fn end_meeting(&self, st: &mut State, code: &str, why: &str) {
        let Some(m) = st.meetings.get(code) else { return };
        let ids: Vec<u64> = m.people.keys().copied().collect();
        for to in &ids {
            let survey = self.survey_for(st, code, *to);
            Self::send(st, *to, &json!({ "t": "forced", "action": why }));
            if let Some(survey) = survey {
                Self::send(st, *to, &survey);
            }
        }
        if let Some(m) = st.meetings.get_mut(code) {
            let now = now_ms();
            for a in m.attendance.iter_mut().filter(|a| a.left == 0) {
                a.left = now;
            }
        }
        for to in ids {
            self.sfu_cmd(crate::sfu::Cmd::Leave { person: to });
            if let Some(c) = st.clients.get_mut(&to) {
                c.meeting = None;
            }
            Self::team_presence_of(st, to);
        }
        if let Some(m) = st.meetings.get_mut(code) {
            m.people.clear();
        }
        self.finish(st, code);
    }

    // ───────── inside a meeting

    fn in_meeting(&self, st: &mut State, cfg: &Config, id: u64, kind: &str, v: &Value) {
        let Some(code) = st.clients[&id].meeting.clone() else { return Self::error(st, id, "meeting.notIn") };
        let Some(me) = st.meetings.get(&code).and_then(|m| m.people.get(&id)).cloned() else { return };
        if me.waiting {
            return Self::error(st, id, "meeting.waiting");
        }
        // An end-to-end encrypted meeting: nothing the server would have to read.
        if st.meetings[&code].settings.e2ee && matches!(kind, "caption" | "transcribe" | "poll" | "qa" | "wb" | "notes" | "media" | "phoneAudio" | "summary" | "ask") {
            return Self::error(st, id, "e2ee.off");
        }
        match kind {
            "signal" => {
                let to = n(v, "to");
                let ok = st.meetings[&code].people.get(&to).map(|p| !p.waiting).unwrap_or(false);
                if ok {
                    Self::send(st, to, &json!({ "t": "signal", "from": id, "data": v.get("data").cloned().unwrap_or(Value::Null) }));
                }
            }
            "sfu" => {
                if !st.meetings[&code].sfu {
                    return Self::error(st, id, "sfu.off");
                }
                self.sfu_cmd(crate::sfu::Cmd::Signal { person: id, code: code.clone(), data: v.get("data").cloned().unwrap_or(Value::Null) });
            }
            "state" => self.state_change(st, &code, &me, v),
            "chat" => self.chat(st, cfg, &code, &me, v),
            "chatReact" | "chatEdit" => self.chat_change(st, &code, &me, v),
            "react" => {
                let emoji = clean(&s(v, "emoji"), 16);
                if emoji.is_empty() || (!st.meetings[&code].settings.allow_reactions && !me.role.is_mod()) {
                    return;
                }
                let room = me.room;
                Self::broadcast(st, &code, &json!({ "t": "react", "from": id, "name": me.name, "emoji": emoji }), |p| p.room == room);
            }
            "caption" => {
                let m = &st.meetings[&code];
                if !m.settings.captions || (m.captioner != 0 && m.captioner != id && !b(v, "own")) {
                    return;
                }
                let text = clean(&s(v, "text"), 600);
                if text.is_empty() {
                    return;
                }
                let line = json!({ "t": "caption", "from": id, "name": me.name, "text": text, "final": b(v, "final"), "lang": clean(&s(v, "lang"), 12), "at": now_ms() });
                if b(v, "final") {
                    let m = st.meetings.get_mut(&code).unwrap();
                    m.transcript.push(line.clone());
                    let over = m.transcript.len().saturating_sub(3000);
                    m.transcript.drain(..over);
                }
                let room = me.room;
                Self::broadcast(st, &code, &line, |p| p.room == room && p.id != id);
                // Made on the server from the person's sound: the speaker sees it too.
                if b(v, "echo") {
                    Self::send(st, id, &line);
                }
                if b(v, "final") {
                    self.translate_caption(st, cfg, &code, &me, &line);
                }
            }
            "transcribe" => {
                // A few seconds of the person's microphone: the AI service writes it out, and it goes
                // on as that person's caption (captions in any browser, without its own recognition).
                if !st.meetings[&code].settings.captions {
                    return Self::error(st, id, "captions.off");
                }
                if !crate::ai::configured(cfg) {
                    return Self::error(st, id, "ai.off");
                }
                use base64::Engine;
                let Ok(audio) = base64::engine::general_purpose::STANDARD.decode(s(v, "audio")) else { return Self::error(st, id, "bad") };
                if audio.is_empty() || audio.len() > 2_000_000 {
                    return;
                }
                let mime = { let m = s(v, "mime"); if m.starts_with("audio/") && m.len() < 60 { m } else { "audio/webm".into() } };
                let tag = clean(&s(v, "lang"), 12);
                let (cfg, log, hub) = (cfg.clone(), self.log.clone(), self.this.get().cloned());
                std::thread::spawn(move || match crate::ai::transcribe(&cfg, &audio, &mime, &crate::ai::lang_of(&tag), std::time::Duration::from_secs(60)) {
                    Ok(text) if !text.is_empty() => {
                        if let Some(h) = hub.and_then(|w| w.upgrade()) {
                            h.message(id, &json!({ "t": "caption", "text": text, "final": true, "lang": tag, "own": true, "echo": true }).to_string());
                        }
                    }
                    Ok(_) => {}
                    Err(e) => log.warn(format!("Speech to text failed: {e}")),
                });
            }
            "host" => self.host_action(st, &code, &me, v),
            "report" => self.report(st, &code, &me, v),
            "poll" => self.poll(st, &code, &me, v),
            "qa" => self.qa(st, &code, &me, v),
            "bo" => self.breakout(st, &code, &me, v),
            "wb" => self.whiteboard(st, &code, &me, v),
            "annotate" => {
                if !st.meetings[&code].settings.allow_annotate && !me.role.is_mod() {
                    return;
                }
                let room = me.room;
                Self::broadcast(st, &code, &json!({ "t": "annotate", "from": id, "name": me.name, "op": v.get("op").cloned().unwrap_or(Value::Null) }), |p| p.room == room && p.id != id);
            }
            "notes" => {
                let m = st.meetings.get_mut(&code).unwrap();
                if m.settings.notes == "hosts" && !me.role.is_mod() {
                    return Self::error(st, id, "notes.hostsOnly");
                }
                if n(v, "base") != m.notes_version {
                    let msg = json!({ "t": "notesConflict", "notes": m.notes, "version": m.notes_version });
                    return Self::send(st, id, &msg);
                }
                m.notes = s(v, "text").chars().take(100_000).collect();
                m.notes_version += 1;
                let msg = json!({ "t": "notes", "notes": m.notes, "version": m.notes_version, "by": me.name, "from": id });
                Self::broadcast(st, &code, &msg, |_| true);
            }
            "rc" => self.remote(st, &code, &me, v),
            "slides" => self.slides(st, &code, &me, v),
            "ask" => self.ask(st, cfg, &code, &me, v),
            "media" => self.media_message(st, cfg, &code, &me, v),
            "phoneAudio" => {
                // The bridge's mix of the meeting, for one caller.
                if st.meetings[&code].bridge != id {
                    return;
                }
                let to = n(v, "id");
                let is_phone = st.meetings[&code].people.get(&to).is_some_and(|p| p.device == "phone");
                if is_phone {
                    Self::send(st, to, &json!({ "t": "phoneOut", "d": s(v, "d") }));
                }
            }
            "phoneVideoOut" => {
                // The bridge's picture of the meeting, for a room system.
                if st.meetings[&code].bridge != id {
                    return;
                }
                let to = n(v, "id");
                if st.meetings[&code].people.get(&to).is_some_and(|p| p.device == "phone" && p.video) {
                    Self::send(st, to, &json!({ "t": "phoneVideoOut", "d": s(v, "d"), "key": b(v, "key") }));
                }
            }
            "phoneKeyframe" => {
                // A window starts showing a room system: a key frame from it.
                let to = n(v, "id");
                if st.meetings[&code].people.get(&to).is_some_and(|p| p.device == "phone") {
                    Self::send(st, to, &json!({ "t": "phoneKeyframe" }));
                }
            }
            "phoneWantsKey" => {
                // The room system asks for a key frame of what it sees: the bridge makes one.
                let bridge = st.meetings[&code].bridge;
                if me.device == "phone" && bridge != 0 {
                    Self::send(st, bridge, &json!({ "t": "phoneVideoKey", "id": id }));
                }
            }
            "summary" => {
                let lang = if s(v, "lang") == "ko" { "ko" } else { "en" };
                let material = Self::material(&st.meetings[&code], Some(&me), lang);
                let engine = s(v, "engine");
                if engine == "ai" && !crate::ai::configured(cfg) {
                    return Self::error(st, id, "ai.off");
                }
                let Some(tx) = st.clients.get(&id).map(|c| c.tx.clone()) else { return };
                if engine != "builtin" && crate::ai::configured(cfg) {
                    let cfg = cfg.clone();
                    let log = self.log.clone();
                    std::thread::spawn(move || match crate::ai::ai_summary(&cfg, &material) {
                        Ok(text) => {
                            let _ = tx.send(json!({ "t": "summary", "text": text, "engine": "ai" }).to_string());
                        }
                        Err(e) => {
                            log.warn(format!("AI summary failed: {e}"));
                            let _ = tx.send(json!({ "t": "summary", "text": crate::ai::builtin_summary(&material), "engine": "builtin", "error": e }).to_string());
                        }
                    });
                } else {
                    let _ = tx.send(json!({ "t": "summary", "text": crate::ai::builtin_summary(&material), "engine": "builtin" }).to_string());
                }
            }
            "attendance" => {
                if !me.role.is_mod() {
                    return Self::error(st, id, "host.only");
                }
                let csv = st.meetings.get(&code).map(|m| m.attendance_csv()).unwrap_or_default();
                Self::send(st, id, &json!({ "t": "attendance", "csv": csv }));
            }
            _ => Self::error(st, id, "unknown"),
        }
    }

    /// The attendance report names a person by the name they have now.
    fn attendance_name(st: &mut State, code: &str, id: u64) {
        let Some(m) = st.meetings.get_mut(code) else { return };
        let Some(name) = m.people.get(&id).map(|p| p.name.clone()) else { return };
        for a in m.attendance.iter_mut().filter(|a| a.id == id && a.left == 0) {
            a.name.clone_from(&name);
        }
    }

    fn state_change(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let m = st.meetings.get_mut(code).unwrap();
        let settings = m.settings.clone();
        let sharing_others: Vec<u64> = m.present().filter(|p| p.screen && p.id != id).map(|p| p.id).collect();
        let my_pair = m.interp.interpreters.get(&id).cloned();
        let p = m.people.get_mut(&id).unwrap();
        let mut refused = None;
        let mut stop_others = Vec::new();
        let (mut began, mut stopped) = (false, false);
        if let Some(a) = v.get("audio").and_then(|x| x.as_bool()) {
            if a && (p.role == Role::Viewer || p.companion) {
                refused = Some("audio.notAllowed");
            } else if a && !p.audio && !settings.allow_unmute && !p.role.is_mod() && !p.unmute_ok {
                refused = Some("audio.hostMuted");
            } else {
                p.audio = a;
                if a {
                    p.unmute_ok = false;
                }
            }
        }
        if let Some(x) = v.get("video").and_then(|x| x.as_bool()) {
            if x && (p.role == Role::Viewer || (!settings.allow_video && !p.role.is_mod())) {
                refused = Some("video.notAllowed");
            } else {
                p.video = x;
            }
        }
        if let Some(x) = v.get("screen").and_then(|x| x.as_bool()) {
            if x && (p.role == Role::Viewer || (settings.share == "hosts" && !p.role.is_mod() && !p.may_share)) {
                refused = Some("share.hostsOnly");
            } else {
                began = x && !p.screen;
                stopped = !x && p.screen;
                p.screen = x;
                // (Only a share that begins: one told again, as after a change of it, stops nobody's.)
                if began {
                    if p.share_together {
                        stop_others.clear();
                    } else if !settings.multi_share {
                        stop_others = sharing_others;
                    } else if sharing_others.contains(&p.share_from) {
                        stop_others = vec![p.share_from];
                    }
                    p.share_together = false;
                    p.share_from = 0;
                }
            }
        }
        if let Some(x) = v.get("screenStream").and_then(|x| x.as_str()) {
            p.screen_stream = clean(x, 80);
        }
        if let Some(x) = v.get("cameraStream").and_then(|x| x.as_str()) {
            p.camera_stream = clean(x, 80);
        }
        if let Some(x) = v.get("phoneStream").and_then(|x| x.as_str()) {
            p.phone_stream = clean(x, 80);
        }
        if let Some(x) = v.get("translate").and_then(|x| x.as_str()) {
            let x = crate::ai::lang_of(x);
            p.translate = if crate::ai::LANGS.iter().any(|(c, _)| *c == x) { x } else { String::new() };
        }
        // An interpreter changes which of their two channels they speak into.
        if let Some(x) = v.get("interpLang").and_then(|x| x.as_str()) {
            if let Some((a, b)) = &my_pair {
                if x == a || x == b {
                    p.interp_lang = x.to_string();
                }
            }
        }
        if let Some(x) = v.get("hand").and_then(|x| x.as_bool()) {
            p.hand_at = if x { if p.hand_at == 0 { now_ms() } else { p.hand_at } } else { 0 };
        }
        if let Some(x) = v.get("status").and_then(|x| x.as_str()) {
            let x = clean(x, 16);
            if ["", "yes", "no", "slower", "faster", "away", "coffee"].contains(&x.as_str()) {
                p.status = x;
            }
        }
        if let Some(x) = v.get("name").and_then(|x| x.as_str()) {
            let x = clean(x, 60);
            if !x.is_empty() {
                if settings.allow_rename || p.role.is_mod() {
                    p.name = x;
                } else {
                    refused = Some("rename.notAllowed");
                }
            }
        }
        // Who is speaking goes straight through (it changes many times a second and is not kept).
        if let Some(x) = v.get("speaking").and_then(|x| x.as_bool()) {
            let room = me.room;
            Self::broadcast(st, code, &json!({ "t": "speaking", "id": id, "on": x, "level": v.get("level").cloned().unwrap_or(json!(0)) }), |q| q.room == room && q.id != id);
            if v.as_object().map(|o| o.len() <= 4).unwrap_or(true) {
                return;
            }
        }
        Self::attendance_name(st, code, id);
        if began || stopped || !stop_others.is_empty() {
            let m = st.meetings.get_mut(code).unwrap();
            if began {
                Self::chapter(m, format!("화면 공유 · Screen share — {}", me.name));
            }
            let before = m.slides.len();
            m.slides.retain(|(o, _)| !(stop_others.contains(o) || stopped && *o == id));
            if m.slides.len() != before {
                Self::meeting_changed(st, code);
            }
        }
        if let Some(why) = refused {
            Self::error(st, id, why);
        }
        for other in stop_others {
            Self::send(st, other, &json!({ "t": "forced", "action": "stopShare", "by": me.name }));
            if let Some(o) = st.meetings.get_mut(code).and_then(|m| m.people.get_mut(&other)) {
                o.screen = false;
            }
            Self::person_changed(st, code, other);
        }
        Self::person_changed(st, code, id);
    }

    fn chat(&self, st: &mut State, cfg: &Config, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let m = st.meetings.get_mut(code).unwrap();
        // "hosts" (or u64::MAX) writes to the hosts and co-hosts only.
        let mut to = if s(v, "to") == "hosts" { u64::MAX } else { n(v, "to") };
        // An encrypted message (e2ee:<base64>) is longer than the 4000 characters it holds.
        let raw = s(v, "text");
        let text = clean(&raw, if raw.starts_with("e2ee:") { 24000 } else { 4000 });
        let file = v.get("file").filter(|f| f.is_object()).cloned();
        if text.is_empty() && file.is_none() {
            return;
        }
        if file.is_some() && !m.settings.chat_files && !me.role.is_mod() {
            return Self::error(st, id, "chat.noFiles");
        }
        let moderator = me.role.is_mod();
        if !moderator {
            match m.settings.chat.as_str() {
                "none" => return Self::error(st, id, "chat.off"),
                // Participants may write to the hosts only: everyone-messages go to the hosts.
                "hosts" if to == 0 || m.people.get(&to).map(|p| !p.role.is_mod()).unwrap_or(true) => to = u64::MAX,
                _ => {}
            }
            if to != 0 && to != u64::MAX && !m.settings.private_chat && !m.people.get(&to).map(|p| p.role.is_mod()).unwrap_or(false) {
                return Self::error(st, id, "chat.noPrivate");
            }
        }
        if to != 0 && to != u64::MAX && !m.people.contains_key(&to) {
            return Self::error(st, id, "chat.gone");
        }
        let item_id = m.item_id();
        let to_name = if to == u64::MAX { String::new() } else { m.people.get(&to).map(|p| p.name.clone()).unwrap_or_default() };
        let msg = json!({
            "t": "chat", "id": item_id, "from": id, "name": me.name, "to": to, "toName": to_name, "text": text,
            "file": file.map(|f| json!({ "id": s(&f, "id"), "name": clean(&s(&f, "name"), 200), "size": n(&f, "size").min(cfg.max_file_mb * 1_048_576) })),
            "room": me.room, "at": now_ms(), "reply": v.get("reply").and_then(|x| x.as_u64()),
        });
        m.chat.push(msg.clone());
        let over = m.chat.len().saturating_sub(2000);
        m.chat.drain(..over);
        let room = me.room;
        Self::broadcast(st, code, &msg, |p| match to {
            0 => p.room == room || p.role.is_mod(),
            u64::MAX => p.role.is_mod() || p.id == id,
            t => p.id == t || p.id == id,
        });
        // Webhooks hear messages to everyone (not private ones, not sealed ones).
        if to == 0 && !text.starts_with("e2ee:") {
            self.event("chat.message", json!({ "code": code, "from": me.name, "text": text, "at": msg["at"] }));
        }
    }

    /// A reaction on a chat message (on, or off when it was there), or the writer's own new words
    /// for it; everyone who got the message gets the change.
    fn chat_change(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        const EMOJI: [&str; 8] = ["👍", "❤️", "😂", "😮", "👏", "🎉", "🙏", "👀"];
        let item = n(v, "id");
        let m = st.meetings.get_mut(code).unwrap();
        let (e2ee, chat_off) = (m.settings.e2ee, m.settings.chat == "none" && !me.role.is_mod());
        let Some(c) = m.chat.iter_mut().find(|c| n(c, "id") == item) else { return Self::error(st, me.id, "chat.noMessage") };
        let (from, to, room) = (n(c, "from"), n(c, "to"), n(c, "room") as u32);
        let sees = |p: &Person| match to {
            0 => p.room == room || p.role.is_mod(),
            u64::MAX => p.role.is_mod() || p.id == from,
            t => p.id == t || p.id == from,
        };
        if !sees(me) {
            return Self::error(st, me.id, "chat.noMessage");
        }
        if s(v, "t") == "chatReact" {
            let emoji = s(v, "emoji");
            if !EMOJI.contains(&emoji.as_str()) || chat_off {
                return Self::error(st, me.id, if chat_off { "chat.off" } else { "bad" });
            }
            let all = c.as_object_mut().unwrap().entry("reactions").or_insert_with(|| json!({}));
            let list = all.as_object_mut().unwrap().entry(emoji.clone()).or_insert_with(|| json!([]));
            let ids = list.as_array_mut().unwrap();
            if let Some(i) = ids.iter().position(|x| x.as_u64() == Some(me.id)) {
                ids.remove(i);
            } else {
                ids.push(json!(me.id));
            }
            all.as_object_mut().unwrap().retain(|_, l| l.as_array().is_some_and(|a| !a.is_empty()));
        } else {
            if from != me.id {
                return Self::error(st, me.id, "chat.notYours");
            }
            if e2ee {
                return Self::error(st, me.id, "e2ee.off");
            }
            let text = clean(&s(v, "text"), 4000);
            if text.is_empty() || chat_off {
                return Self::error(st, me.id, if chat_off { "chat.off" } else { "bad" });
            }
            c["text"] = json!(text);
            c["edited"] = json!(true);
        }
        let msg = json!({ "t": "chatUpdate", "id": item, "text": c["text"], "edited": c.get("edited").cloned().unwrap_or(json!(false)), "reactions": c.get("reactions").cloned().unwrap_or(json!({})) });
        Self::broadcast(st, code, &msg, sees);
    }

    fn host_action(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let action = s(v, "action");
        let target = n(v, "id");
        // Asking the host to let one record is for everyone; the rest is for hosts and co-hosts.
        if action == "record" {
            let m = st.meetings.get_mut(code).unwrap();
            let on = b(v, "on");
            if on && !me.role.is_mod() && !m.people[&id].may_record {
                if !m.settings.allow_record_request {
                    return Self::error(st, id, "record.notAllowed");
                }
                let mods: Vec<u64> = m.present().filter(|p| p.role.is_mod()).map(|p| p.id).collect();
                for to in mods {
                    Self::send(st, to, &json!({ "t": "recordAsk", "id": id, "name": me.name }));
                }
                return Self::notice(st, id, "notice.recordAsked", json!({}));
            }
            if on {
                m.recording.insert(id);
            } else {
                m.recording.remove(&id);
            }
            return Self::meeting_changed(st, code);
        }
        // "Call me": anyone but an attendee has the server call their own phone for the sound.
        let call_me = action == "callMe";
        if call_me && me.role == Role::Viewer {
            return Self::error(st, id, "host.only");
        }
        // Whoever shares passes the sharing on, or asks someone to share along, also without being a host.
        let pass_share = action == "passShare" && me.screen;
        if !me.role.is_mod() && !call_me && !pass_share {
            return Self::error(st, id, "host.only");
        }
        let exists = st.meetings[code].people.contains_key(&target);
        let target_role = st.meetings[code].people.get(&target).map(|p| p.role);
        // A co-host cannot act on the host.
        if me.role == Role::Cohost && target_role == Some(Role::Host) && action != "pin" && action != "passShare" {
            return Self::error(st, id, "host.only");
        }
        match action.as_str() {
            "serverRecord" => self.server_record(st, code, me, b(v, "on")),
            "invite" => {
                let cfg = self.cfg();
                self.invite(st, &cfg, id, code, v);
            }
            "admit" | "admitAll" => {
                let list: Vec<u64> = st.meetings[code].people.values().filter(|p| p.waiting && (action == "admitAll" || p.id == target)).map(|p| p.id).collect();
                for w in list {
                    st.meetings.get_mut(code).unwrap().people.get_mut(&w).unwrap().waiting = false;
                    self.admitted(st, code, w, false);
                }
            }
            "deny" | "remove" if exists => {
                let name = st.meetings[code].people[&target].name.clone();
                Self::send(st, target, &json!({ "t": "forced", "action": if action == "deny" { "denied" } else { "removed" }, "by": me.name }));
                self.leave(st, target, action == "remove");
                self.log.info(format!("{} {} {name} from {code}", me.name, if action == "deny" { "turned away" } else { "removed" }));
            }
            "toWaiting" if exists => {
                let m = st.meetings.get_mut(code).unwrap();
                m.people.get_mut(&target).unwrap().waiting = true;
                let (title, message) = (m.title.clone(), m.settings.waiting_message.clone());
                Self::send(st, target, &json!({ "t": "forced", "action": "toWaiting" }));
                Self::send(st, target, &json!({ "t": "waiting", "code": code, "title": title, "reason": "room", "message": message }));
                Self::broadcast(st, code, &json!({ "t": "left", "id": target, "toWaiting": true }), |p| !p.role.is_mod());
                Self::person_changed(st, code, target);
            }
            "mute" | "stopVideo" | "askUnmute" | "askVideo" | "stopShare" if exists => {
                let p = st.meetings.get_mut(code).unwrap().people.get_mut(&target).unwrap();
                match action.as_str() {
                    "mute" => p.audio = false,
                    "stopVideo" => p.video = false,
                    "stopShare" => p.screen = false,
                    "askUnmute" => p.unmute_ok = true,
                    _ => {}
                }
                Self::send(st, target, &json!({ "t": "forced", "action": action, "by": me.name }));
                Self::person_changed(st, code, target);
            }
            "muteAll" => {
                let ids: Vec<u64> = st.meetings[code].present().filter(|p| p.id != id && p.role != Role::Host).map(|p| p.id).collect();
                for t in ids {
                    st.meetings.get_mut(code).unwrap().people.get_mut(&t).unwrap().audio = false;
                    Self::send(st, t, &json!({ "t": "forced", "action": "mute", "by": me.name }));
                    Self::person_changed(st, code, t);
                }
            }
            "suspend" => {
                // Everything participants do stops at once: sound, video, shares, chat, renaming,
                // reactions, drawing; the meeting locks. The hosts turn things back on one by one.
                let m = st.meetings.get_mut(code).unwrap();
                m.locked = true;
                let t = &mut m.settings;
                (t.allow_unmute, t.allow_video, t.allow_rename, t.allow_reactions, t.allow_annotate, t.allow_record_request) = (false, false, false, false, false, false);
                t.chat = "none".into();
                t.share = "hosts".into();
                t.whiteboard = "hosts".into();
                t.notes = "hosts".into();
                let ids: Vec<u64> = m.present().filter(|p| !p.role.is_mod()).map(|p| p.id).collect();
                for t in ids {
                    let p = st.meetings.get_mut(code).unwrap().people.get_mut(&t).unwrap();
                    let (audio, video, screen) = (p.audio, p.video, p.screen);
                    (p.audio, p.video, p.screen, p.unmute_ok, p.hand_at) = (false, false, false, false, 0);
                    for (on, action) in [(audio, "mute"), (video, "stopVideo"), (screen, "stopShare")] {
                        if on {
                            Self::send(st, t, &json!({ "t": "forced", "action": action, "by": me.name }));
                        }
                    }
                    Self::person_changed(st, code, t);
                }
                Self::meeting_changed(st, code);
                Self::broadcast(st, code, &json!({ "t": "notice", "key": "notice.suspended", "args": { "by": me.name } }), |_| true);
                self.log.warn(format!("{} suspended the participants' activities in {code}", me.name));
            }
            "waitingChat" => {
                // A message from the hosts to everyone in the waiting room (the hosts see it too).
                let text = clean(&s(v, "text"), 500);
                if text.is_empty() {
                    return Self::error(st, id, "bad");
                }
                let msg = json!({ "t": "waitingChat", "from": id, "name": me.name, "text": text, "at": now_ms() });
                let to: Vec<u64> = st.meetings[code].people.values().filter(|p| p.waiting || p.role.is_mod()).map(|p| p.id).collect();
                for t in to {
                    Self::send(st, t, &msg);
                }
            }
            "lowerHands" => {
                let ids: Vec<u64> = st.meetings[code].present().filter(|p| p.hand_at != 0).map(|p| p.id).collect();
                for t in ids {
                    st.meetings.get_mut(code).unwrap().people.get_mut(&t).unwrap().hand_at = 0;
                    Self::person_changed(st, code, t);
                }
            }
            "role" if exists => {
                let Some(role) = Role::parse(&s(v, "role")) else { return Self::error(st, id, "bad") };
                if role == Role::Host && me.role != Role::Host {
                    return Self::error(st, id, "host.only");
                }
                let m = st.meetings.get_mut(code).unwrap();
                if role == Role::Host {
                    m.people.get_mut(&id).unwrap().role = Role::Cohost;
                    let key = m.key_for(target);
                    Self::send(st, target, &json!({ "t": "hostKey", "hostKey": key }));
                    Self::person_changed(st, code, id);
                }
                let m = st.meetings.get_mut(code).unwrap();
                let p = m.people.get_mut(&target).unwrap();
                p.role = role;
                if role == Role::Viewer {
                    p.audio = false;
                    p.video = false;
                    p.screen = false;
                }
                if !role.is_mod() {
                    m.revoke_pass(target);
                }
                Self::person_changed(st, code, target);
                Self::meeting_changed(st, code);
                Self::notice(st, target, &format!("notice.role.{}", s(v, "role")), json!({ "by": me.name }));
                Self::pick_bridge(st, code);
            }
            "rename" if exists => {
                let name = clean(&s(v, "name"), 60);
                if !name.is_empty() {
                    st.meetings.get_mut(code).unwrap().people.get_mut(&target).unwrap().name = name;
                    Self::attendance_name(st, code, target);
                    Self::person_changed(st, code, target);
                }
            }
            "lock" => {
                st.meetings.get_mut(code).unwrap().locked = b(v, "on");
                Self::meeting_changed(st, code);
            }
            "set" => {
                let key = s(v, "key");
                let value = v.get("value").cloned().unwrap_or(Value::Null);
                // Encryption is the meeting's from its start: never switched during it.
                if key == "e2ee" {
                    return Self::error(st, id, "e2ee.fixed");
                }
                if st.meetings[code].policy.settings.contains_key(&key) {
                    return Self::error(st, id, "policy.locked");
                }
                if key == "signedInOnly" && value == json!(true) && !crate::sso::configured(&self.cfg()) {
                    return Self::error(st, id, "sso.off");
                }
                if !st.meetings.get_mut(code).unwrap().settings.set(&key, &value) {
                    return Self::error(st, id, "setting.bad");
                }
                Self::meeting_changed(st, code);
                if key == "media" {
                    self.update_sfu(st, code);
                }
                if key == "practice" && !st.meetings[code].settings.practice {
                    // The webinar starts: the attendees who waited for it come in (or, with the
                    // waiting room on, wait for a host to let them in, as usual).
                    let m = &st.meetings[code];
                    let (room, title, message) = (m.settings.waiting_room, m.title.clone(), m.settings.waiting_message.clone());
                    let list: Vec<u64> = m.people.values().filter(|p| p.waiting && p.role == Role::Viewer).map(|p| p.id).collect();
                    for w in list {
                        if room {
                            Self::send(st, w, &json!({ "t": "waiting", "code": code, "title": title, "reason": "room", "message": message }));
                        } else {
                            st.meetings.get_mut(code).unwrap().people.get_mut(&w).unwrap().waiting = false;
                            self.admitted(st, code, w, false);
                        }
                    }
                    self.log.info(format!("{} started the webinar {code}", me.name));
                }
                if key == "waitingMessage" {
                    // The people waiting do not get the meeting's state: they get the new words.
                    let message = st.meetings[code].settings.waiting_message.clone();
                    let to: Vec<u64> = st.meetings[code].people.values().filter(|p| p.waiting).map(|p| p.id).collect();
                    for t in to {
                        Self::send(st, t, &json!({ "t": "waitingInfo", "message": message }));
                    }
                }
            }
            "title" => {
                let title = clean(&s(v, "title"), 100);
                if !title.is_empty() {
                    st.meetings.get_mut(code).unwrap().title = title;
                    Self::meeting_changed(st, code);
                }
            }
            "dialOut" | "callMe" => {
                // Call a phone into the meeting (the SIP thread places the call); "call me": the
                // asker's own phone, which comes in under the asker's name.
                let number = clean(&s(v, "number"), 120);
                if !st.meetings[code].policy.dial_out {
                    return Self::error(st, id, "policy.off");
                }
                let name = if call_me { me.name.clone() } else { let n = clean(&s(v, "name"), 60); if n.is_empty() { number.clone() } else { n } };
                if st.meetings[code].settings.e2ee {
                    return Self::error(st, id, "meeting.e2ee");
                }
                if number.get(..5).is_some_and(|p| p.eq_ignore_ascii_case("h323:")) && call_me {
                    return Self::error(st, id, "dial.badNumber");
                }
                if number.get(..5).is_some_and(|p| p.eq_ignore_ascii_case("h323:")) {
                    // A room system (h323.rs places the call).
                    if self.h323_port.load(Ordering::Relaxed) == 0 {
                        return Self::error(st, id, "dial.off");
                    }
                    let Some((_, host)) = crate::h323::dial_target(&number) else { return Self::error(st, id, "dial.badNumber") };
                    if host.is_none() && self.ras.lock().unwrap().as_ref().and_then(|r| r.registered()).is_none() {
                        return Self::error(st, id, "dial.noGatekeeper");
                    }
                    let Some(tx) = self.h323_dial.lock().unwrap().clone() else { return Self::error(st, id, "dial.off") };
                    let key = token();
                    st.dial_keys.insert(key.clone(), (code.to_string(), name.clone()));
                    self.log.info(format!("Calling {number} into {code}"));
                    if tx.send(crate::sip::Dial { number: number.clone(), name, code: code.to_string(), key, by: id }).is_err() {
                        return Self::error(st, id, "dial.off");
                    }
                    Self::send(st, id, &json!({ "t": "dial", "number": number, "state": "calling" }));
                    return;
                }
                if self.sip_port.load(Ordering::Relaxed) == 0 {
                    return Self::error(st, id, "dial.off");
                }
                let trunk = self.cfg().sip_trunk;
                if crate::sip::dial_target(&number, &trunk).is_none() {
                    return Self::error(st, id, if trunk.is_empty() && !number.contains('@') { "dial.noTrunk" } else { "dial.badNumber" });
                }
                let Some(tx) = self.sip_dial.lock().unwrap().clone() else { return Self::error(st, id, "dial.off") };
                let key = token();
                st.dial_keys.insert(key.clone(), (code.to_string(), name.clone()));
                self.log.info(format!("Calling {number} into {code}{}", if call_me { format!(" for {}", me.name) } else { String::new() }));
                if tx.send(crate::sip::Dial { number: number.clone(), name, code: code.to_string(), key, by: id }).is_err() {
                    return Self::error(st, id, "dial.off");
                }
                Self::send(st, id, &json!({ "t": "dial", "number": number, "state": "calling" }));
            }
            "interpretation" => {
                let mut next = crate::model::Interpretation::from_value(v);
                let m = st.meetings.get_mut(code).unwrap();
                next.interpreters.retain(|pid, _| m.people.contains_key(pid));
                // Interpreters speak into their first language until they choose; the others stop interpreting.
                let ids: Vec<u64> = m.people.keys().copied().collect();
                let mut changed = Vec::new();
                for pid in ids {
                    let want = match next.interpreters.get(&pid) {
                        Some((a, b)) if next.on => {
                            let cur = &m.people[&pid].interp_lang;
                            if cur == a || cur == b { cur.clone() } else { a.clone() }
                        }
                        _ => String::new(),
                    };
                    let p = m.people.get_mut(&pid).unwrap();
                    if p.interp_lang != want {
                        p.interp_lang = want;
                        changed.push(pid);
                    }
                }
                m.interp = next;
                self.log.info(format!("{} set interpretation in {code}: {} languages, {} interpreters", me.name, m.interp.languages.len(), m.interp.interpreters.len()));
                for pid in changed {
                    Self::person_changed(st, code, pid);
                }
                Self::meeting_changed(st, code);
            }
            "videoOrder" => {
                // The hosts' order of the video tiles for everyone ([] lets each window order its own).
                let m = st.meetings.get_mut(code).unwrap();
                let mut ids: Vec<u64> = v.get("ids").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_u64).filter(|i| m.people.contains_key(i)).collect()).unwrap_or_default();
                let mut seen = HashSet::new();
                ids.retain(|i| seen.insert(*i));
                ids.truncate(1000);
                m.video_order = ids;
                Self::meeting_changed(st, code);
            }
            "spotlight" => {
                let m = st.meetings.get_mut(code).unwrap();
                if target == 0 {
                    m.spotlight.clear();
                } else if exists {
                    if b(v, "add") {
                        if !m.spotlight.contains(&target) && m.spotlight.len() < 9 {
                            m.spotlight.push(target);
                        }
                    } else if m.spotlight == [target] {
                        m.spotlight.clear();
                    } else {
                        m.spotlight = vec![target];
                    }
                }
                Self::meeting_changed(st, code);
            }
            "allowShare" if exists => {
                let on = b(v, "on");
                let m = st.meetings.get_mut(code).unwrap();
                let hosts_only = m.settings.share == "hosts";
                let p = m.people.get_mut(&target).unwrap();
                p.may_share = on;
                let stop = !on && hosts_only && p.screen && !p.role.is_mod();
                if stop {
                    p.screen = false;
                    Self::send(st, target, &json!({ "t": "forced", "action": "stopShare", "by": me.name }));
                }
                Self::person_changed(st, code, target);
                Self::notice(st, target, if on { "notice.shareAllowed" } else { "notice.shareDenied" }, json!({ "by": me.name }));
            }
            // The other one is asked (a browser shares a screen only when its own person says so); when
            // they start, this one's sharing stops, or goes on next to theirs (together).
            "passShare" if exists && target != id => {
                let m = st.meetings.get_mut(code).unwrap();
                let hosts_only = m.settings.share == "hosts";
                let p = m.people.get_mut(&target).unwrap();
                if p.waiting || p.role == Role::Viewer || p.device == "phone" {
                    return Self::error(st, id, "share.cannot");
                }
                if hosts_only && !p.role.is_mod() && !p.may_share {
                    if !me.role.is_mod() {
                        return Self::error(st, id, "share.hostsOnly");
                    }
                    p.may_share = true;
                }
                p.share_together = b(v, "together");
                p.share_from = if p.share_together || !me.screen { 0 } else { id };
                let together = p.share_together;
                Self::send(st, target, &json!({ "t": "forced", "action": "askShare", "by": me.name, "together": together }));
                Self::person_changed(st, code, target);
            }
            "allowRecord" if exists => {
                let on = b(v, "on");
                st.meetings.get_mut(code).unwrap().people.get_mut(&target).unwrap().may_record = on;
                Self::person_changed(st, code, target);
                Self::notice(st, target, if on { "notice.recordAllowed" } else { "notice.recordDenied" }, json!({ "by": me.name }));
            }
            "stopRecord" if exists => {
                st.meetings.get_mut(code).unwrap().recording.remove(&target);
                Self::send(st, target, &json!({ "t": "forced", "action": "stopRecord", "by": me.name }));
                Self::meeting_changed(st, code);
            }
            "captioner" => {
                st.meetings.get_mut(code).unwrap().captioner = if exists { target } else { 0 };
                Self::meeting_changed(st, code);
                if exists {
                    Self::notice(st, target, "notice.captioner", json!({ "by": me.name }));
                }
            }
            "deleteChat" => {
                let item = n(v, "item");
                st.meetings.get_mut(code).unwrap().chat.retain(|c| n(c, "id") != item);
                Self::broadcast(st, code, &json!({ "t": "chatDeleted", "id": item }), |_| true);
            }
            // Who interprets into sign language: their video stays large in everyone's window.
            "sign" => {
                let m = st.meetings.get_mut(code).unwrap();
                let ids: Vec<u64> = v.get("ids").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_u64()).filter(|x| m.people.get(x).is_some_and(|p| !p.waiting && p.role != Role::Viewer)).take(4).collect()).unwrap_or_default();
                let new: Vec<u64> = ids.iter().filter(|x| !m.sign.contains(x)).copied().collect();
                m.sign = ids;
                Self::meeting_changed(st, code);
                for to in new {
                    Self::notice(st, to, "notice.signInterpreter", json!({ "by": me.name }));
                }
            }
            "chapter" => {
                let title = clean(&s(v, "title"), 100).replace('\n', " ");
                if title.is_empty() {
                    return Self::error(st, id, "bad");
                }
                Self::chapter(st.meetings.get_mut(code).unwrap(), title);
                Self::meeting_changed(st, code);
            }
            "whiteboard" => {
                st.meetings.get_mut(code).unwrap().whiteboard_open = b(v, "on");
                Self::meeting_changed(st, code);
            }
            _ => Self::error(st, id, "host.badAction"),
        }
    }

    fn poll(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let action = s(v, "action");
        let m = st.meetings.get_mut(code).unwrap();
        let poll_id = n(v, "id");
        if action == "vote" {
            let Some(p) = m.polls.iter_mut().find(|p| p.id == poll_id) else { return };
            if p.state != "open" {
                return Self::error(st, id, "poll.closed");
            }
            let mut choices: Vec<usize> = v.get("choices").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|c| c.as_u64().map(|c| c as usize)).filter(|&c| c < p.options.len()).collect()).unwrap_or_default();
            choices.sort_unstable();
            choices.dedup();
            if choices.is_empty() || (!p.multi && choices.len() > 1) {
                return Self::error(st, id, "poll.badChoice");
            }
            p.votes.insert(id, (me.name.clone(), choices));
            return Self::meeting_changed(st, code);
        }
        if !me.role.is_mod() {
            return Self::error(st, id, "host.only");
        }
        match action.as_str() {
            "export" => {
                let csv = crate::model::polls_csv(&m.polls);
                return Self::send(st, id, &json!({ "t": "pollCsv", "csv": csv }));
            }
            "create" | "edit" => {
                let options: Vec<String> = v.get("options").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|o| o.as_str()).map(|o| clean(o, 200)).filter(|o| !o.is_empty()).take(10).collect()).unwrap_or_default();
                let question = clean(&s(v, "question"), 300);
                if question.is_empty() || options.len() < 2 {
                    return Self::error(st, id, "poll.incomplete");
                }
                let correct: Vec<usize> = v.get("correct").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|c| c.as_u64().map(|c| c as usize)).filter(|&c| c < options.len()).collect()).unwrap_or_default();
                if action == "edit" {
                    let Some(p) = m.polls.iter_mut().find(|p| p.id == poll_id && p.state == "draft") else { return };
                    p.question = question;
                    p.options = options;
                    p.multi = b(v, "multi");
                    p.anonymous = b(v, "anonymous");
                    p.correct = correct;
                } else {
                    let new_id = m.item_id();
                    m.polls.push(Poll { id: new_id, question, options, multi: b(v, "multi"), anonymous: b(v, "anonymous"), correct, state: "draft".into(), shared: false, votes: Default::default() });
                    if b(v, "launch") {
                        m.polls.last_mut().unwrap().state = "open".into();
                        let q = m.polls.last().unwrap().question.clone();
                        Self::chapter(m, format!("투표 · Poll — {q}"));
                    }
                }
            }
            "launch" | "end" | "share" | "unshare" | "relaunch" => {
                let Some(p) = m.polls.iter_mut().find(|p| p.id == poll_id) else { return };
                match action.as_str() {
                    "launch" => p.state = "open".into(),
                    "end" => p.state = "closed".into(),
                    "share" => p.shared = true,
                    "unshare" => p.shared = false,
                    _ => {
                        p.votes.clear();
                        p.shared = false;
                        p.state = "open".into();
                    }
                }
                if action == "launch" {
                    let q = p.question.clone();
                    Self::chapter(m, format!("투표 · Poll — {q}"));
                    Self::broadcast(st, code, &json!({ "t": "notice", "key": "notice.poll", "args": { "question": q } }), |x| x.id != id);
                }
            }
            "delete" => m.polls.retain(|p| p.id != poll_id),
            _ => return Self::error(st, id, "bad"),
        }
        Self::meeting_changed(st, code);
    }

    fn qa(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let action = s(v, "action");
        let m = st.meetings.get_mut(code).unwrap();
        if !m.settings.qa && !me.role.is_mod() {
            return Self::error(st, id, "qa.off");
        }
        let qid = n(v, "id");
        match action.as_str() {
            "ask" => {
                let text = clean(&s(v, "text"), 1000);
                if text.is_empty() {
                    return;
                }
                let anonymous = b(v, "anonymous") && m.settings.anonymous_qa;
                let new_id = m.item_id();
                m.questions.push(Question { id: new_id, from: id, name: me.name.clone(), anonymous, text, at: now_ms(), votes: Default::default(), answers: Vec::new(), dismissed: false, answered: false });
            }
            "vote" => {
                let Some(q) = m.questions.iter_mut().find(|q| q.id == qid) else { return };
                if !q.votes.remove(&id) {
                    q.votes.insert(id);
                }
            }
            "delete" => {
                let mine = m.questions.iter().any(|q| q.id == qid && q.from == id);
                if !mine && !me.role.is_mod() {
                    return Self::error(st, id, "host.only");
                }
                m.questions.retain(|q| q.id != qid);
            }
            "answer" | "dismiss" | "reopen" | "done" => {
                if !me.role.is_mod() {
                    return Self::error(st, id, "host.only");
                }
                let Some(q) = m.questions.iter_mut().find(|q| q.id == qid) else { return };
                match action.as_str() {
                    "answer" => {
                        let text = clean(&s(v, "text"), 2000);
                        if !text.is_empty() {
                            q.answers.push(Answer { name: me.name.clone(), text, at: now_ms() });
                            q.answered = true;
                        }
                    }
                    "dismiss" => q.dismissed = true,
                    "done" => q.answered = true,
                    _ => {
                        q.dismissed = false;
                        q.answered = false;
                    }
                }
            }
            _ => return Self::error(st, id, "bad"),
        }
        Self::meeting_changed(st, code);
    }

    fn breakout(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let action = s(v, "action");
        let m = st.meetings.get_mut(code).unwrap();
        let room = n(v, "room") as u32;
        let room_ok = |m: &Meeting, r: u32| r == 0 || m.breakout.rooms.iter().any(|x| x.id == r);
        // What a participant may do: choose a room, come back, ask for help.
        match action.as_str() {
            "join" => {
                if !m.breakout.open || !room_ok(m, room) {
                    return Self::error(st, id, "bo.closed");
                }
                let allowed = me.role.is_mod() || (room == 0 && m.breakout.allow_return) || (room != 0 && m.breakout.allow_choose);
                if !allowed {
                    return Self::error(st, id, "bo.notAllowed");
                }
                m.people.get_mut(&id).unwrap().room = room;
                m.breakout.assign.insert(id, room);
                Self::person_changed(st, code, id);
                return Self::meeting_changed(st, code);
            }
            "help" => {
                let room_name = m.breakout.rooms.iter().find(|r| r.id == me.room).map(|r| r.name.clone()).unwrap_or_default();
                let mods: Vec<u64> = m.present().filter(|p| p.role.is_mod()).map(|p| p.id).collect();
                for to in mods {
                    Self::send(st, to, &json!({ "t": "boHelp", "id": id, "name": me.name, "room": me.room, "roomName": room_name }));
                }
                return Self::notice(st, id, "notice.helpAsked", json!({}));
            }
            _ => {}
        }
        if !me.role.is_mod() {
            return Self::error(st, id, "host.only");
        }
        match action.as_str() {
            "setup" => {
                if m.breakout.open {
                    return Self::error(st, id, "bo.open");
                }
                let count = n(v, "count").clamp(1, 50) as u32;
                let names: Vec<String> = v.get("names").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).map(|x| clean(x, 40)).collect()).unwrap_or_default();
                m.breakout.rooms = (1..=count).map(|i| RoomDef { id: i, name: names.get(i as usize - 1).filter(|x| !x.is_empty()).cloned().unwrap_or_else(|| format!("{i}")) }).collect();
                m.breakout.assign.clear();
                m.breakout.allow_choose = b(v, "allowChoose");
                m.breakout.allow_return = v.get("allowReturn").and_then(|x| x.as_bool()).unwrap_or(true);
                m.breakout.minutes = n(v, "minutes").min(24 * 60);
                if s(v, "mode") == "auto" {
                    use rand::seq::SliceRandom;
                    let mut ids: Vec<u64> = m.present().filter(|p| !p.role.is_mod()).map(|p| p.id).collect();
                    ids.shuffle(&mut rand::thread_rng());
                    for (i, pid) in ids.into_iter().enumerate() {
                        m.breakout.assign.insert(pid, (i as u32 % count) + 1);
                    }
                }
            }
            "options" => {
                if let Some(x) = v.get("allowChoose").and_then(|x| x.as_bool()) {
                    m.breakout.allow_choose = x;
                }
                if let Some(x) = v.get("allowReturn").and_then(|x| x.as_bool()) {
                    m.breakout.allow_return = x;
                }
                if let Some(x) = v.get("minutes").and_then(|x| x.as_u64()) {
                    m.breakout.minutes = x.min(24 * 60);
                }
            }
            "assign" => {
                let target = n(v, "id");
                if !m.people.contains_key(&target) || !room_ok(m, room) {
                    return Self::error(st, id, "bad");
                }
                m.breakout.assign.insert(target, room);
                if m.breakout.open {
                    m.people.get_mut(&target).unwrap().room = room;
                    Self::person_changed(st, code, target);
                }
            }
            "rename" => {
                let name = clean(&s(v, "name"), 40);
                if let Some(r) = m.breakout.rooms.iter_mut().find(|r| r.id == room) {
                    if !name.is_empty() {
                        r.name = name;
                    }
                }
            }
            "add" => {
                let next = m.breakout.rooms.iter().map(|r| r.id).max().unwrap_or(0) + 1;
                if next <= 50 {
                    m.breakout.rooms.push(RoomDef { id: next, name: format!("{next}") });
                }
            }
            "delete" => {
                if m.breakout.open {
                    return Self::error(st, id, "bo.open");
                }
                m.breakout.rooms.retain(|r| r.id != room);
                m.breakout.assign.retain(|_, r| *r != room);
            }
            "open" => {
                if m.breakout.rooms.is_empty() {
                    return Self::error(st, id, "bo.noRooms");
                }
                m.breakout.open = true;
                m.breakout.closing_at = 0;
                m.breakout.opened_at = now_ms();
                Self::chapter(m, "소회의실 · Breakout rooms".into());
                let moves: Vec<(u64, u32)> = m.breakout.assign.iter().map(|(p, r)| (*p, *r)).collect();
                for (pid, r) in &moves {
                    if let Some(p) = m.people.get_mut(pid) {
                        p.room = *r;
                    }
                }
                for (pid, _) in moves {
                    Self::person_changed(st, code, pid);
                }
            }
            "close" => {
                let seconds = n(v, "seconds").min(600);
                m.breakout.closing_at = now_ms() + seconds * 1000;
                if seconds == 0 {
                    self.close_rooms(st, code);
                    return;
                }
            }
            "broadcast" => {
                let text = clean(&s(v, "text"), 500);
                if !text.is_empty() {
                    let name = me.name.clone();
                    Self::broadcast(st, code, &json!({ "t": "boBroadcast", "name": name, "text": text }), |_| true);
                }
                return;
            }
            _ => return Self::error(st, id, "bad"),
        }
        Self::meeting_changed(st, code);
    }

    fn close_rooms(&self, st: &mut State, code: &str) {
        let Some(m) = st.meetings.get_mut(code) else { return };
        m.breakout.open = false;
        m.breakout.closing_at = 0;
        let moved: Vec<u64> = m.people.values_mut().filter(|p| p.room != 0).map(|p| { p.room = 0; p.id }).collect();
        for pid in moved {
            Self::person_changed(st, code, pid);
        }
        Self::meeting_changed(st, code);
    }

    fn whiteboard(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let m = st.meetings.get_mut(code).unwrap();
        if m.settings.whiteboard == "hosts" && !me.role.is_mod() {
            return Self::error(st, id, "wb.hostsOnly");
        }
        let Some(mut op) = v.get("op").filter(|o| o.is_object()).cloned() else { return };
        let kind = s(&op, "k");
        // The page the op is about (an op without one, or of a page that is gone: the first).
        let first = m.wb_pages.first().map(|p| p.0).unwrap_or(1);
        let asked = n(&op, "page");
        let page = if m.wb_pages.iter().any(|p| p.0 == asked) { asked } else { first };
        let on = |o: &Value| { let p = n(o, "page"); (if p == 0 { first } else { p }) == page };
        match kind.as_str() {
            "addPage" => {
                if m.wb_pages.len() >= crate::boards::MAX_PAGES {
                    return Self::error(st, id, "wb.full");
                }
                let new = m.item_id();
                let name = clean(&s(&op, "name"), 60);
                let at = m.wb_pages.iter().position(|p| p.0 == asked).map(|i| i + 1).unwrap_or(m.wb_pages.len());
                m.wb_pages.insert(at, (new, name));
                Self::meeting_changed(st, code);
                op = json!({ "k": "go", "page": new, "own": true });
            }
            "renamePage" => {
                let name = clean(&s(&op, "name"), 60);
                if let Some(p) = m.wb_pages.iter_mut().find(|p| p.0 == asked) {
                    p.1 = name;
                }
                return Self::meeting_changed(st, code);
            }
            "removePage" => {
                if asked != page {
                    return;
                }
                m.whiteboard.retain(|o| !on(o));
                if m.wb_pages.len() > 1 {
                    m.wb_pages.retain(|p| p.0 != page);
                    let left = m.wb_pages[0].0;
                    // What had no page was on the first one: it goes with it.
                    Self::meeting_changed(st, code);
                    op = json!({ "k": "pageGone", "page": page, "next": left });
                } else {
                    op = json!({ "k": "clear", "page": page });
                }
            }
            // A host takes everyone to a page.
            "go" => {
                if !me.role.is_mod() || asked != page {
                    return;
                }
                op = json!({ "k": "go", "page": page });
            }
            "clear" => {
                if asked == 0 {
                    m.whiteboard.clear();
                } else {
                    m.whiteboard.retain(|o| !on(o));
                    op = json!({ "k": "clear", "page": page });
                }
            }
            "undo" => {
                let Some(pos) = m.whiteboard.iter().rposition(|o| n(o, "by") == id && (asked == 0 || on(o))) else { return };
                let gone = m.whiteboard.remove(pos);
                op = json!({ "k": "remove", "id": n(&gone, "id") });
            }
            "remove" => {
                let target = n(&op, "id");
                m.whiteboard.retain(|o| n(o, "id") != target);
            }
            "stroke" | "line" | "rect" | "ellipse" | "arrow" | "text" | "sticky" | "image" => {
                let item_id = m.item_id();
                op["id"] = json!(item_id);
                op["by"] = json!(id);
                op["page"] = json!(page);
                if m.whiteboard.len() >= 20_000 {
                    return Self::error(st, id, "wb.full");
                }
                m.whiteboard.push(op.clone());
            }
            "cursor" => op["page"] = json!(page),
            _ => return,
        }
        Self::broadcast(st, code, &json!({ "t": "wb", "from": id, "op": op }), |_| true);
    }

    fn remote(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        let action = s(v, "action");
        let to = n(v, "to");
        let m = st.meetings.get_mut(code).unwrap();
        if !m.people.contains_key(&to) || to == id {
            return Self::error(st, id, "rc.gone");
        }
        match action.as_str() {
            // The controller asks the one sharing; the owner grants, refuses or takes it back.
            "request" | "deny" => {}
            "grant" => {
                m.remote.insert((id, to));
            }
            "revoke" | "stop" => {
                m.remote.remove(&(id, to));
                m.remote.remove(&(to, id));
            }
            "input" => {
                if !m.remote.contains(&(to, id)) {
                    return;
                }
                return Self::send(st, to, &json!({ "t": "rc", "action": "input", "from": id, "ev": v.get("ev").cloned().unwrap_or(Value::Null) }));
            }
            _ => return,
        }
        Self::send(st, to, &json!({ "t": "rc", "action": action, "from": id, "name": me.name }));
        Self::meeting_changed(st, code);
    }

    // ───────── phones, media, summaries, translation

    /// The window that carries the callers' sound: a host's or co-host's first, then whoever came first
    /// (not a viewer, a companion device or a caller). None when nobody calls in.
    fn pick_bridge(st: &mut State, code: &str) {
        let Some(m) = st.meetings.get_mut(code) else { return };
        let ok = |p: &Person| !p.waiting && p.device != "phone" && p.role != Role::Viewer && !p.companion && p.room == 0;
        let phones = m.present().any(|p| p.device == "phone");
        let current_ok = m.people.get(&m.bridge).is_some_and(ok);
        let next = if !phones {
            0
        } else if current_ok {
            m.bridge
        } else {
            m.present().filter(|p| ok(p)).min_by_key(|p| (!p.role.is_mod(), p.joined_at)).map(|p| p.id).unwrap_or(0)
        };
        if next == m.bridge {
            return;
        }
        let old = std::mem::replace(&mut m.bridge, next);
        if old != 0 {
            Self::send(st, old, &json!({ "t": "phoneBridge", "on": false }));
        }
        if next != 0 {
            Self::send(st, next, &json!({ "t": "phoneBridge", "on": true }));
        }
        Self::meeting_changed(st, code);
    }

    /// A caller's sound (µ-law, base64) to the meeting's phone bridge.
    pub fn phone_audio(&self, id: u64, data: &str) {
        let st = self.state.lock().unwrap();
        let Some(code) = st.clients.get(&id).and_then(|c| c.meeting.clone()) else { return };
        let Some(m) = st.meetings.get(&code) else { return };
        let Some(p) = m.people.get(&id) else { return };
        if p.waiting || !p.audio || m.bridge == 0 {
            return;
        }
        Self::send(&st, m.bridge, &json!({ "t": "phoneAudio", "id": id, "d": data }));
    }

    /// A room system's camera frame (H.264 Annex B, base64) to everyone in its meeting (sipvideo.rs).
    pub fn phone_video(&self, id: u64, data: &str, key: bool) {
        let st = self.state.lock().unwrap();
        let Some(code) = st.clients.get(&id).and_then(|c| c.meeting.clone()) else { return };
        let Some(m) = st.meetings.get(&code) else { return };
        let Some(p) = m.people.get(&id) else { return };
        if p.waiting || !p.video {
            return;
        }
        let msg = json!({ "t": "phoneVideo", "id": id, "d": data, "key": key });
        Self::broadcast(&st, &code, &msg, |q| q.id != id && q.device != "phone" && !q.waiting);
    }

    /// What a summary is made of, as `viewer` saw it (None: everything public, for the history).
    pub(crate) fn material(m: &Meeting, viewer: Option<&Person>, lang: &str) -> crate::ai::Material {
        let room = viewer.map(|p| p.room).unwrap_or(0);
        let mut lines: Vec<(u64, String, String)> = m.transcript.iter().map(|c| (n(c, "at"), s(c, "name"), s(c, "text"))).collect();
        for c in &m.chat {
            if n(c, "to") == 0 && n(c, "room") as u32 == room && !s(c, "text").is_empty() {
                lines.push((n(c, "at"), s(c, "name"), s(c, "text")));
            }
        }
        lines.sort_by_key(|l| l.0);
        let moderator = viewer.map(|p| p.role.is_mod()).unwrap_or(true);
        crate::ai::Material {
            title: m.title.clone(),
            started_at: m.started_at,
            now: now_ms(),
            people: {
                let mut names: Vec<String> = Vec::new();
                for a in &m.attendance {
                    if !names.contains(&a.name) {
                        names.push(a.name.clone());
                    }
                }
                names
            },
            lines,
            questions: m.questions.iter().filter(|q| !q.dismissed).map(|q| (q.text.clone(), q.answers.iter().map(|a| a.text.clone()).collect())).collect(),
            polls: m.polls.iter().filter(|p| p.state != "draft" && (moderator || p.shared)).map(|p| (p.question.clone(), p.options.iter().cloned().zip(p.counts()).collect())).collect(),
            notes: m.notes.clone(),
            lang: lang.into(),
        }
    }

    /// A final caption, translated by the AI service for everyone who asked for another language.
    fn translate_caption(&self, st: &State, cfg: &Config, code: &str, me: &Person, line: &Value) {
        if !crate::ai::configured(cfg) {
            return;
        }
        let Some(m) = st.meetings.get(code) else { return };
        let source = crate::ai::lang_of(&s(line, "lang"));
        let mut wanted: HashMap<String, Vec<Sender<String>>> = HashMap::new();
        for p in m.present().filter(|p| p.room == me.room && !p.translate.is_empty() && p.translate != source) {
            if let Some(c) = st.clients.get(&p.id) {
                wanted.entry(p.translate.clone()).or_default().push(c.tx.clone());
            }
        }
        for (lang, txs) in wanted {
            let (cfg, line, log) = (cfg.clone(), line.clone(), self.log.clone());
            std::thread::spawn(move || match crate::ai::translate(&cfg, &s(&line, "text"), &lang) {
                Ok(text) => {
                    let msg = json!({ "t": "captionTr", "from": line["from"], "name": line["name"], "at": line["at"], "lang": lang, "text": text, "source": line["text"] }).to_string();
                    for tx in txs {
                        let _ = tx.send(msg.clone());
                    }
                }
                Err(e) => log.warn(format!("Caption translation into {lang} failed: {e}")),
            });
        }
    }

    /// Chat and captions of a meeting as text (beside a cloud recording).
    fn meeting_text(m: &Meeting) -> String {
        let mut out = format!("{} ({})\n\n", m.title, m.code);
        let mut lines: Vec<(u64, String)> = Vec::new();
        for c in &m.chat {
            if n(c, "to") == 0 && !s(c, "text").is_empty() {
                lines.push((n(c, "at"), format!("[chat] {}: {}", s(c, "name"), s(c, "text"))));
            }
        }
        for c in &m.transcript {
            lines.push((n(c, "at"), format!("{}: {}", s(c, "name"), s(c, "text"))));
        }
        lines.sort_by_key(|l| l.0);
        for (at, text) in lines {
            out.push_str(&format!("{} {text}\n", iso(at)));
        }
        out
    }

    fn media_message(&self, st: &mut State, cfg: &Config, code: &str, me: &Person, v: &Value) {
        let id = me.id;
        match s(v, "action").as_str() {
            "start" => {
                let record = b(v, "record");
                let page = b(v, "live");
                let url = v.pointer("/rtmp/url").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                let key = v.pointer("/rtmp/key").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                let service = !url.is_empty();
                if (page || service) && !me.role.is_mod() {
                    return Self::error(st, id, "host.only");
                }
                if record && !me.role.is_mod() && !me.may_record {
                    return Self::error(st, id, "record.notAllowed");
                }
                if !record && !page && !service {
                    return;
                }
                let policy = &st.meetings[code].policy;
                if (record && !policy.cloud_record) || ((page || service) && !policy.live) {
                    return Self::error(st, id, "policy.off");
                }
                if service && crate::rtmp::split_target(&url, &key).is_none() {
                    return Self::error(st, id, "live.badUrl");
                }
                let live = st.meetings[code].live.clone();
                if (page && live.page) || (service && matches!(live.rtmp.as_str(), "connecting" | "live")) {
                    return Self::error(st, id, "live.already");
                }
                if record && self.media.lock().unwrap().used_bytes() >= cfg.max_recordings_gb * 1_073_741_824 {
                    return Self::error(st, id, "cloud.full");
                }
                let (title, host_key) = (st.meetings[code].title.clone(), st.meetings[code].host_key.clone());
                let (tx, rx) = std::sync::mpsc::sync_channel::<crate::rtmp::Packet>(600);
                let started = self.media.lock().unwrap().start(code, &title, &host_key, id, &me.name, record, page, service.then(|| tx.clone()));
                drop(tx);
                let sid = match started {
                    Ok(sid) => sid,
                    Err(e) => {
                        self.log.warn(format!("Cloud recording could not start: {e}"));
                        return Self::error(st, id, "cloud.disk");
                    }
                };
                if service {
                    let weak = self.this.get().cloned();
                    let (code2, sid2) = (code.to_string(), sid.clone());
                    std::thread::spawn(move || {
                        crate::rtmp::publish(&url, &key, rx, &|status| {
                            if let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) {
                                hub.service_status(&code2, &sid2, status);
                            }
                        })
                    });
                }
                let m = st.meetings.get_mut(code).unwrap();
                if record {
                    m.recording.insert(id);
                }
                let page_key = if page { self.media.lock().unwrap().feeds.get(code).map(|f| f.key.clone()).unwrap_or_default() } else { String::new() };
                if page || service {
                    m.live.on = true;
                    m.live.by = id;
                    m.live.sids.push(sid.clone());
                    if page {
                        m.live.page = true;
                        m.live.url = format!("/live/{code}?k={page_key}");
                    }
                    if service {
                        m.live.rtmp = "connecting".into();
                        m.live.rtmp_error.clear();
                    }
                }
                let url_out = m.live.url.clone();
                Self::send(st, id, &json!({ "t": "media", "action": "started", "sid": sid, "record": record, "live": page, "service": service, "liveUrl": if page { url_out } else { String::new() } }));
                if page || service {
                    let ids: Vec<u64> = st.meetings[code].present().map(|p| p.id).collect();
                    for to in ids {
                        Self::notice(st, to, "notice.liveStarted", json!({ "by": me.name }));
                    }
                    self.log.info(format!("{} started a live stream of {code}", me.name));
                }
                if record {
                    self.log.info(format!("{} started a cloud recording of {code}", me.name));
                }
                Self::meeting_changed(st, code);
            }
            "stop" => {
                let sid = s(v, "sid");
                let owner = self.media.lock().unwrap().sessions.get(&sid).map(|x| (x.owner, x.code.clone()));
                match owner {
                    Some((o, c)) if c == code && (o == id || me.role.is_mod()) => self.stop_media(st, code, &sid),
                    _ => Self::error(st, id, "media.gone"),
                }
            }
            _ => Self::error(st, id, "unknown"),
        }
    }

    /// host {action: "serverRecord", on}: the server records the meeting itself (through the router),
    /// whether or not any window stays. Hosts and co-hosts; not end-to-end encrypted meetings.
    fn server_record(&self, st: &mut State, code: &str, me: &Person, on: bool) {
        if !on {
            return self.stop_server_rec(st, code, &me.name);
        }
        let policy = st.meetings[code].policy.server_record;
        let done = if policy || st.meetings[code].server_rec.is_some() { self.start_server_rec(st, code, &me.name) } else { Err("policy.off") };
        if let Err(e) = done {
            Self::error(st, me.id, e);
        }
    }

    /// The server's own window or console starts or ends a meeting's recording; everyone is told, with the server's name.
    pub fn record_from_server(&self, code: &str, on: bool) -> Result<(), String> {
        let mut st = self.state.lock().unwrap();
        if !st.meetings.contains_key(code) {
            return Err("meeting.notFound".into());
        }
        let by = self.cfg().name;
        if on {
            return self.start_server_rec(&mut st, code, &by).map_err(String::from);
        }
        self.stop_server_rec(&mut st, code, if by.is_empty() { "MyNetMeetingServer" } else { &by });
        Ok(())
    }

    fn start_server_rec(&self, st: &mut State, code: &str, by: &str) -> Result<(), &'static str> {
        let cfg = self.cfg();
        if st.meetings[code].server_rec.is_some() {
            return Err("record.already");
        }
        if st.meetings[code].settings.e2ee {
            return Err("e2ee.off");
        }
        if self.sfu.lock().unwrap().is_none() || !cfg.sfu {
            return Err("record.serverOff");
        }
        if self.media.lock().unwrap().used_bytes() >= cfg.max_recordings_gb * 1_073_741_824 {
            return Err("cloud.full");
        }
        let (title, host_key) = (st.meetings[code].title.clone(), st.meetings[code].host_key.clone());
        let started = self.media.lock().unwrap().start_server(code, &title, &host_key, by);
        let (rec_id, dir) = match started {
            Ok(x) => x,
            Err(e) => {
                self.log.warn(format!("Server recording could not start: {e}"));
                return Err("cloud.disk");
            }
        };
        let weak = self.this.get().cloned();
        let rid = rec_id.clone();
        let done: Box<dyn FnOnce(Vec<crate::srec::FileInfo>) + Send> = Box::new(move |files| {
            if let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) {
                hub.server_recording_closed(&rid, files);
            }
        });
        self.sfu_cmd(crate::sfu::Cmd::RecordStart { code: code.to_string(), dir, done });
        st.meetings.get_mut(code).unwrap().server_rec = Some(ServerRec { id: rec_id, by: by.to_string(), since: now_ms() });
        self.update_sfu(st, code);
        let ids: Vec<u64> = st.meetings[code].present().map(|p| p.id).collect();
        for to in ids {
            Self::notice(st, to, "notice.serverRecordingStarted", json!({ "by": by }));
        }
        self.log.info(format!("{by} started a server recording of {code}"));
        Self::meeting_changed(st, code);
        Ok(())
    }

    /// Ends the meeting's server recording: the meeting's text and names are kept for the ZIP.
    fn stop_server_rec(&self, st: &mut State, code: &str, by: &str) {
        let Some(m) = st.meetings.get_mut(code) else { return };
        let Some(rec) = m.server_rec.take() else { return };
        let mut names: HashMap<u64, String> = m.attendance.iter().map(|a| (a.id, a.name.clone())).collect();
        for p in m.people.values() {
            names.insert(p.id, p.name.clone());
        }
        let text = Self::meeting_text(m);
        let cues = Self::cues_of(m, rec.since);
        self.srec_pending.lock().unwrap().insert(rec.id.clone(), (m.title.clone(), text, names, cues));
        let router = self.sfu.lock().unwrap().is_some();
        if router {
            self.sfu_cmd(crate::sfu::Cmd::RecordStop { code: code.to_string() });
        } else {
            // No router (the server stopped): what was written is packed as it is.
            self.server_recording_closed(&rec.id, Vec::new());
        }
        if !by.is_empty() {
            let ids: Vec<u64> = st.meetings[code].present().map(|p| p.id).collect();
            for to in ids {
                Self::notice(st, to, "notice.serverRecordingStopped", json!({ "by": by }));
            }
            self.update_sfu(st, code);
            Self::meeting_changed(st, code);
        }
        self.log.info(format!("Server recording of {code} ended"));
    }

    /// The router closed a server recording's files: they are packed into its ZIP on a thread of
    /// their own; the hosts who look find it in the meeting's recordings.
    pub fn server_recording_closed(&self, rec_id: &str, files: Vec<crate::srec::FileInfo>) {
        let (title, text, names, cues) = self.srec_pending.lock().unwrap().remove(rec_id).unwrap_or_default();
        let (dir, zip) = {
            let media = self.media.lock().unwrap();
            let Some(r) = media.recordings.iter().find(|r| r.id == rec_id) else { return };
            (media.dir.join(&r.id), media.dir.join(&r.file))
        };
        let weak = self.this.get().cloned();
        let rid = rec_id.to_string();
        std::thread::spawn(move || {
            let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) else { return };
            if files.is_empty() {
                hub.media.lock().unwrap().finish_server(&rid, None);
                hub.log.info("Server recording: nothing was recorded (no one sent media)");
                return;
            }
            // Captions only when someone's words were written down.
            let spoken = !cues.cues().is_empty();
            let more = [("captions.srt", if spoken { cues.srt() } else { String::new() }), ("captions.vtt", if spoken { cues.vtt() } else { String::new() }), ("chapters.vtt", cues.chapters_vtt()), ("chapters.txt", cues.chapters_txt())];
            match crate::srec::pack(&dir, &zip, &files, &names, &title, &text, &more) {
                Ok(bytes) => {
                    let mut media = hub.media.lock().unwrap();
                    if let Some(r) = media.recordings.iter().find(|r| r.id == rid) {
                        let _ = std::fs::write(media.dir.join(crate::media::text_name(&r.file)), &text);
                    }
                    media.keep_cues(&rid, &cues);
                    let rec = media.finish_server(&rid, Some(bytes));
                    drop(media);
                    hub.log.info(format!("Server recording {rid} saved ({} files, {bytes} bytes)", files.len()));
                    if let Some(r) = rec {
                        let st = hub.state.lock().unwrap();
                        hub.recording_ready(&st, &r);
                    }
                }
                Err(e) => {
                    hub.log.error(format!("Server recording {rid} could not be packed: {e}"));
                    hub.media.lock().unwrap().finish_server(&rid, None);
                }
            }
        });
    }

    /// A recording is ready (the server's, or a window's that ended): later the webhooks and mail hear of it.
    /// `st` is the state the caller holds (the owners' addresses come from it).
    pub fn recording_ready(&self, st: &State, r: &crate::media::Recording) {
        self.recording_ready_tell(st, r);
    }

    /// Ends a media session: the cloud recording is kept (with the meeting's text), the live stream stops.
    fn stop_media(&self, st: &mut State, code: &str, sid: &str) {
        let text = st.meetings.get(code).map(Self::meeting_text);
        let Some(sess) = self.media.lock().unwrap().stop(sid, text) else { return };
        let Some(m) = st.meetings.get_mut(code) else { return };
        if sess.recorded {
            let cues = Self::cues_of(m, sess.started_at);
            self.media.lock().unwrap().keep_cues(&sess.rec_id, &cues);
        }
        if sess.recorded {
            m.recording.remove(&sess.owner);
        }
        if m.live.sids.iter().any(|x| x == sid) {
            m.live.sids.retain(|x| x != sid);
            if sess.live {
                m.live.page = false;
                m.live.url.clear();
            }
            if sess.service {
                m.live.rtmp = "ended".into();
            }
            m.live.on = m.live.page || matches!(m.live.rtmp.as_str(), "connecting" | "live");
            if !m.live.on {
                let ids: Vec<u64> = m.present().map(|p| p.id).collect();
                for to in ids {
                    Self::notice(st, to, "notice.liveEnded", json!({}));
                }
            }
        }
        let finished = if sess.recorded { self.media.lock().unwrap().recordings.iter().find(|r| r.id == sess.rec_id).cloned() } else { None };
        let rec = finished.as_ref().map(|r| r.view());
        if let Some(r) = &finished {
            if r.bytes > 0 {
                self.recording_ready(st, r);
            }
        }
        Self::send(st, sess.owner, &json!({ "t": "media", "action": "stopped", "sid": sid, "recording": rec }));
        Self::meeting_changed(st, code);
    }

    /// How the live stream to a service goes (from its own thread).
    pub fn service_status(&self, code: &str, sid: &str, status: crate::rtmp::Status) {
        let mut st = self.state.lock().unwrap();
        let Some(m) = st.meetings.get_mut(code) else { return };
        if !m.live.sids.iter().any(|x| x == sid) {
            return;
        }
        let changed = m.live.rtmp != status.state;
        m.live.rtmp = status.state.into();
        m.live.rtmp_error.clone_from(&status.error);
        if status.state == "error" {
            self.log.warn(format!("Live stream of {code} failed: {}", status.error));
            m.live.on = m.live.page;
        } else if changed {
            self.log.info(format!("Live stream of {code}: {}", status.state));
        }
        if changed {
            Self::meeting_changed(&st, code);
        }
        if status.state == "error" {
            // The window stops sending (the session ends).
            self.stop_media(&mut st, code, sid);
        }
    }

    /// Once a second: breakout rooms closing, the meeting time limit, old chat files.
    pub fn tick(&self) {
        let cfg = self.cfg();
        let now = now_ms();
        // The calendars are read back every minute.
        if now.saturating_sub(self.caldav_at.load(Ordering::Relaxed)) >= 60_000 {
            self.caldav_at.store(now, Ordering::Relaxed);
            self.caldav_sync_all();
        }
        let mut st = self.state.lock().unwrap();
        let closing: Vec<String> = st.meetings.values().filter(|m| m.breakout.open && ((m.breakout.closing_at != 0 && m.breakout.closing_at <= now) || (m.breakout.minutes > 0 && m.breakout.closing_at == 0 && m.breakout.opened_at + m.breakout.minutes * 60_000 <= now))).map(|m| m.code.clone()).collect();
        for code in closing {
            let m = st.meetings.get_mut(&code).unwrap();
            if m.breakout.closing_at == 0 {
                // Time is up: a minute's warning first.
                m.breakout.closing_at = now + 60_000;
                Self::meeting_changed(&st, &code);
            } else {
                self.close_rooms(&mut st, &code);
            }
        }
        // The server's time limit, and that of the owner's group.
        let limit = |m: &Meeting| match (cfg.max_minutes, m.policy.max_minutes) {
            (0, x) | (x, 0) => x,
            (a, b) => a.min(b),
        };
        let over: Vec<String> = st.meetings.values().filter(|m| m.started_at > 0 && limit(m) > 0 && m.started_at + limit(m) * 60_000 <= now).map(|m| m.code.clone()).collect();
        for code in over {
            self.log.warn(format!("Meeting {code} reached the time limit"));
            self.end_meeting(&mut st, &code, "timeUp");
        }
        let keep = cfg.keep_files_hours * 3_600_000;
        let old: Vec<String> = st.files.iter().filter(|(_, f)| f.at + keep < now).map(|(k, _)| k.clone()).collect();
        for k in old {
            if let Some(f) = st.files.remove(&k) {
                let _ = std::fs::remove_file(f.path);
            }
        }
        st.admin_tokens.retain(|(_, at)| at + 12 * 3_600_000 > now);
        st.survey_tickets.retain(|_, (_, _, at)| *at + 24 * 3_600_000 > now);
        if (now / 1000).is_multiple_of(3600) {
            self.sweep_team_files(&mut st);
        }
        self.flush_docs(&mut st);
        if (now / 1000).is_multiple_of(60) {
            self.retain(&mut st, &cfg);
        }
        drop(st);
        self.watch_expire();
        self.turn.expire();
        // Once a minute: reminders go out.
        if (now / 1000).is_multiple_of(60) {
            self.reminders();
        }
    }

    // ───────── for the admin console

    pub fn status(&self) -> Value {
        let cfg = self.cfg();
        let st = self.state.lock().unwrap();
        json!({
            "name": cfg.name, "version": VERSION, "port": cfg.port, "fingerprint": self.fingerprint(), "startedAt": self.started_at,
            "listening": self.listening.load(Ordering::SeqCst), "public": cfg.public, "dataDir": self.data_dir.to_string_lossy(),
            "clients": st.clients.values().filter(|c| c.hello).count(), "meetings": st.meetings.len(),
            "people": st.meetings.values().map(|m| m.people.len()).sum::<usize>(), "scheduled": st.scheduled.len(),
            "webClient": self.web_root().map(|p| p.join("index.html").exists()).unwrap_or(false),
            "recordings": self.media.lock().unwrap().recordings.len(), "recordingBytes": self.media.lock().unwrap().used_bytes(),
            "clips": st.clips.len(), "clipBytes": Self::clip_bytes(&st), "docs": st.docs.len(), "holds": st.holds.0.len(),
            "sipPort": self.sip_port.load(Ordering::Relaxed), "h323Port": self.h323_port.load(Ordering::Relaxed),
            "turn": { "on": cfg.turn, "allocations": self.turn.allocations(), "bytes": self.turn.relayed_bytes() },
            "h323Ras": self.ras.lock().unwrap().as_ref().map(|r| { let s = r.state.lock().unwrap(); json!({ "status": s.status, "endpointId": s.endpoint_id, "reason": s.reason }) }), "ai": crate::ai::configured(&cfg),
        })
    }

    pub fn meetings(&self) -> Value {
        let st = self.state.lock().unwrap();
        let mut list: Vec<Value> = st.meetings.values().map(|m| json!({
            "code": m.code, "title": m.title, "startedAt": m.started_at, "locked": m.locked, "hasPasscode": !m.passcode_hash.is_empty(),
            "recording": !m.recording.is_empty() || m.server_rec.is_some(), "serverRecording": m.server_rec.as_ref().map_or(0, |r| r.since), "e2ee": m.settings.e2ee, "breakout": m.breakout.open, "scheduled": m.scheduled, "live": m.live.on,
            "people": m.people.values().map(|p| json!({ "id": p.id, "name": p.name, "role": p.role, "address": p.address, "device": p.device, "audio": p.audio, "video": p.video, "screen": p.screen, "waiting": p.waiting, "room": p.room, "joinedAt": p.joined_at })).collect::<Vec<_>>(),
        })).collect();
        list.sort_by_key(|m| n(m, "startedAt"));
        Value::Array(list)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};

    struct T {
        hub: Hub,
        rx: HashMap<u64, Receiver<String>>,
    }

    impl T {
        fn new() -> T {
            let dir = std::env::temp_dir().join(format!("mymeet-hub-{}-{}", std::process::id(), rand::random::<u32>()));
            T { hub: Hub::new(Config::default(), None, dir, Arc::new(Log::new(true)), "FP".into(), None), rx: HashMap::new() }
        }
        fn client(&mut self, name: &str) -> u64 {
            let (tx, rx) = channel();
            let id = self.hub.connect("127.0.0.1".into(), tx);
            self.rx.insert(id, rx);
            self.send(id, json!({ "t": "hello", "name": name, "deviceId": format!("dev-{name}") }));
            self.take(id);
            id
        }
        fn send(&self, id: u64, v: Value) {
            self.hub.message(id, &v.to_string());
        }
        fn take(&self, id: u64) -> Vec<Value> {
            self.rx[&id].try_iter().map(|t| serde_json::from_str(&t).unwrap()).collect()
        }
        fn last(&self, id: u64, kind: &str) -> Value {
            self.take(id).into_iter().rev().find(|m| m["t"] == kind).unwrap_or_else(|| panic!("no {kind} for {id}"))
        }
        /// A host with a new meeting and a participant in it.
        fn pair(&mut self) -> (u64, u64, String) {
            let h = self.client("Host");
            self.send(h, json!({ "t": "create", "title": "Daily", "audio": true, "video": true }));
            let code = self.last(h, "created")["code"].as_str().unwrap().to_string();
            let p = self.client("Pat");
            self.send(p, json!({ "t": "join", "code": code, "audio": true }));
            assert_eq!(self.last(p, "joined")["self"]["role"], "participant");
            self.take(h);
            (h, p, code)
        }
    }

    #[test]
    fn create_join_signal_and_leave() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        t.send(p, json!({ "t": "signal", "to": h, "data": { "sdp": "x" } }));
        let sig = t.last(h, "signal");
        assert_eq!((sig["from"].as_u64(), sig["data"]["sdp"].as_str()), (Some(p), Some("x")));
        t.send(p, json!({ "t": "leave" }));
        assert_eq!(t.last(h, "left")["id"].as_u64(), Some(p));
        t.send(h, json!({ "t": "leave" }));
        assert!(!t.hub.state.lock().unwrap().meetings.contains_key(&code), "an empty meeting ends");
        assert_eq!(t.hub.state.lock().unwrap().history.len(), 1);
    }

    #[test]
    fn passcode_lock_and_waiting_room() {
        let mut t = T::new();
        let h = t.client("Host");
        t.send(h, json!({ "t": "create", "passcode": "1234", "settings": { "waitingRoom": true } }));
        let code = t.last(h, "created")["code"].as_str().unwrap().to_string();
        let p = t.client("Pat");
        t.send(p, json!({ "t": "join", "code": code }));
        assert_eq!(t.last(p, "error")["code"], "meeting.passcodeNeeded");
        t.send(p, json!({ "t": "join", "code": code, "passcode": "0000" }));
        assert_eq!(t.last(p, "error")["code"], "meeting.wrongPasscode");
        t.send(p, json!({ "t": "join", "code": code, "passcode": "1234" }));
        assert_eq!(t.last(p, "waiting")["reason"], "room");
        let seen = t.take(h);
        assert!(seen.iter().any(|m| m["t"] == "participant" && m["p"]["waiting"] == true));
        // Waiting people cannot signal or chat.
        t.send(p, json!({ "t": "chat", "text": "hi" }));
        assert_eq!(t.last(p, "error")["code"], "meeting.waiting");
        t.send(h, json!({ "t": "host", "action": "admit", "id": p }));
        assert_eq!(t.last(p, "joined")["self"]["waiting"], false);
        t.send(h, json!({ "t": "host", "action": "lock", "on": true }));
        let q = t.client("Late");
        t.send(q, json!({ "t": "join", "code": code, "passcode": "1234" }));
        assert_eq!(t.last(q, "error")["code"], "meeting.locked");
    }

    #[test]
    fn host_controls() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        t.send(p, json!({ "t": "host", "action": "muteAll" }));
        assert_eq!(t.last(p, "error")["code"], "host.only");
        t.send(h, json!({ "t": "host", "action": "muteAll" }));
        assert_eq!(t.last(p, "forced")["action"], "mute");
        t.send(h, json!({ "t": "host", "action": "set", "key": "allowUnmute", "value": false }));
        t.take(p);
        t.send(p, json!({ "t": "state", "audio": true }));
        assert_eq!(t.last(p, "error")["code"], "audio.hostMuted");
        t.send(h, json!({ "t": "host", "action": "askUnmute", "id": p }));
        t.send(p, json!({ "t": "state", "audio": true }));
        assert_eq!(t.last(h, "participant")["p"]["audio"], true);
        t.send(h, json!({ "t": "host", "action": "role", "id": p, "role": "cohost" }));
        assert_eq!(t.last(p, "participant")["p"]["role"], "cohost");
        t.send(h, json!({ "t": "host", "action": "role", "id": p, "role": "host" }));
        assert!(t.take(p).iter().any(|m| m["t"] == "hostKey"));
        let st = t.hub.state.lock().unwrap();
        assert_eq!(st.meetings[&code].people[&p].role, Role::Host);
        assert_eq!(st.meetings[&code].people[&h].role, Role::Cohost);
    }

    /// The role given and taken back: what the person was given opens nothing any more, while a host
    /// who lost the connection comes back as one, and the meeting's own key is never handed on.
    #[test]
    fn a_host_pass_goes_with_the_role() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        let real = t.hub.state.lock().unwrap().meetings[&code].host_key.clone();
        t.take(p);
        t.send(h, json!({ "t": "host", "action": "role", "id": p, "role": "host" }));
        let pass = t.take(p).iter().find(|m| m["t"] == "hostKey").unwrap()["hostKey"].as_str().unwrap().to_string();
        assert_ne!(pass, real, "a pass, not the meeting's own key");
        // A lost connection: the same window is a host again, with the same pass.
        t.hub.disconnect(p);
        let p2 = t.client("P");
        t.send(p2, json!({ "t": "join", "code": code, "hostKey": pass }));
        let joined = t.last(p2, "joined");
        assert_eq!((joined["self"]["role"].as_str(), joined["hostKey"].as_str()), (Some("cohost"), Some(pass.as_str())));
        // Made a participant: the pass is worth nothing, in the meeting and outside it.
        t.send(h, json!({ "t": "host", "action": "role", "id": p2, "role": "participant" }));
        t.hub.disconnect(p2);
        let p3 = t.client("P");
        t.send(p3, json!({ "t": "registrants", "code": code, "hostKey": pass }));
        assert_eq!(t.last(p3, "error")["code"], "host.only");
        t.send(p3, json!({ "t": "join", "code": code, "hostKey": pass }));
        let joined = t.last(p3, "joined");
        assert_eq!((joined["self"]["role"].as_str(), joined["hostKey"].is_null()), (Some("participant"), true));
        // The one who started the meeting keeps its own key: given the role back, that key comes again.
        t.send(h, json!({ "t": "host", "action": "role", "id": p3, "role": "host" }));
        t.take(h);
        t.send(p3, json!({ "t": "host", "action": "role", "id": h, "role": "host" }));
        assert_eq!(t.last(h, "hostKey")["hostKey"], real);
        // Removed from the meeting as a co-host: the pass goes too.
        let pass = t.hub.state.lock().unwrap().meetings.get_mut(&code).unwrap().host_pass(p3);
        t.send(h, json!({ "t": "host", "action": "remove", "id": p3 }));
        assert!(!t.hub.state.lock().unwrap().meetings[&code].is_pass(&pass));
    }

    #[test]
    fn host_leaving_passes_the_role_and_removed_cannot_return() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        t.send(h, json!({ "t": "host", "action": "set", "key": "allowRejoin", "value": false }));
        let q = t.client("Q");
        t.send(q, json!({ "t": "join", "code": code }));
        t.send(h, json!({ "t": "host", "action": "remove", "id": q }));
        assert_eq!(t.last(q, "forced")["action"], "removed");
        t.send(q, json!({ "t": "join", "code": code }));
        assert_eq!(t.last(q, "error")["code"], "meeting.removed");
        t.hub.disconnect(h);
        assert!(t.take(p).iter().any(|m| m["t"] == "hostKey"));
        assert_eq!(t.hub.state.lock().unwrap().meetings[&code].people[&p].role, Role::Host);
    }

    #[test]
    fn chat_rules() {
        let mut t = T::new();
        let (h, p, _) = t.pair();
        let q = t.client("Q");
        let code = t.hub.state.lock().unwrap().clients[&h].meeting.clone().unwrap();
        t.send(q, json!({ "t": "join", "code": code }));
        t.take(p);
        t.take(h);
        t.send(p, json!({ "t": "chat", "text": "hello all" }));
        assert_eq!(t.last(q, "chat")["text"], "hello all");
        t.send(p, json!({ "t": "chat", "to": q, "text": "psst" }));
        assert_eq!(t.last(q, "chat")["to"].as_u64(), Some(q));
        assert!(t.take(h).iter().all(|m| m["text"] != "psst"), "a private message stays private");
        t.send(h, json!({ "t": "host", "action": "set", "key": "chat", "value": "hosts" }));
        t.take(q);
        t.send(p, json!({ "t": "chat", "text": "to hosts" }));
        assert_eq!(t.last(h, "chat")["text"], "to hosts");
        assert!(t.take(q).iter().all(|m| m["t"] != "chat"));
        t.send(h, json!({ "t": "host", "action": "set", "key": "chat", "value": "none" }));
        t.send(p, json!({ "t": "chat", "text": "x" }));
        assert_eq!(t.last(p, "error")["code"], "chat.off");
    }

    #[test]
    fn polls_questions_and_reactions() {
        let mut t = T::new();
        let (h, p, _) = t.pair();
        t.send(h, json!({ "t": "poll", "action": "create", "question": "Lunch?", "options": ["Rice", "Noodles", ""], "launch": true }));
        let poll = &t.last(p, "meeting")["m"]["polls"][0];
        assert_eq!(poll["options"].as_array().unwrap().len(), 2);
        assert!(poll.get("counts").is_none(), "results are hidden until shared");
        let pid = poll["id"].as_u64().unwrap();
        t.send(p, json!({ "t": "poll", "action": "vote", "id": pid, "choices": [0, 1] }));
        assert_eq!(t.last(p, "error")["code"], "poll.badChoice");
        t.send(p, json!({ "t": "poll", "action": "vote", "id": pid, "choices": [1] }));
        assert_eq!(t.last(h, "meeting")["m"]["polls"][0]["counts"], json!([0, 1]));
        t.send(h, json!({ "t": "poll", "action": "share", "id": pid }));
        assert_eq!(t.last(p, "meeting")["m"]["polls"][0]["counts"], json!([0, 1]));
        t.send(p, json!({ "t": "qa", "action": "ask", "text": "When?", "anonymous": true }));
        let q = &t.last(h, "meeting")["m"]["questions"][0];
        assert_eq!((q["name"].as_str(), q["anonymous"].as_bool()), (Some(""), Some(true)));
        let qid = q["id"].as_u64().unwrap();
        t.send(h, json!({ "t": "qa", "action": "vote", "id": qid }));
        t.send(h, json!({ "t": "qa", "action": "answer", "id": qid, "text": "Now" }));
        let q = &t.last(p, "meeting")["m"]["questions"][0];
        assert_eq!((q["votes"].as_u64(), q["answers"][0]["text"].as_str()), (Some(1), Some("Now")));
        t.send(p, json!({ "t": "react", "emoji": "👍" }));
        assert_eq!(t.last(h, "react")["emoji"], "👍");
        t.send(p, json!({ "t": "state", "hand": true }));
        assert!(t.last(h, "participant")["p"]["handAt"].as_u64().unwrap() > 0);
        t.send(h, json!({ "t": "host", "action": "lowerHands" }));
        assert_eq!(t.last(p, "participant")["p"]["handAt"], 0);
    }

    #[test]
    fn breakout_rooms() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        t.send(h, json!({ "t": "bo", "action": "setup", "count": 2, "mode": "auto" }));
        t.send(h, json!({ "t": "bo", "action": "open" }));
        let room = t.hub.state.lock().unwrap().meetings[&code].people[&p].room;
        assert!(room == 1 || room == 2);
        t.send(p, json!({ "t": "bo", "action": "join", "room": 3 - room }));
        assert_eq!(t.last(p, "error")["code"], "bo.notAllowed");
        t.send(p, json!({ "t": "bo", "action": "join", "room": 0 }));
        assert_eq!(t.hub.state.lock().unwrap().meetings[&code].people[&p].room, 0, "coming back is allowed by default");
        t.send(h, json!({ "t": "bo", "action": "assign", "id": p, "room": 2 }));
        assert_eq!(t.hub.state.lock().unwrap().meetings[&code].people[&p].room, 2);
        // Chat stays in the room; the host sees every room.
        let q = t.client("Q");
        t.send(q, json!({ "t": "join", "code": code }));
        t.take(q);
        t.send(p, json!({ "t": "chat", "text": "in room 2" }));
        assert!(t.take(q).iter().all(|m| m["t"] != "chat"));
        assert_eq!(t.last(h, "chat")["text"], "in room 2");
        t.send(h, json!({ "t": "bo", "action": "close", "seconds": 0 }));
        assert_eq!(t.hub.state.lock().unwrap().meetings[&code].people[&p].room, 0);
    }

    #[test]
    fn whiteboard_undo_and_notes() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        t.send(p, json!({ "t": "wb", "op": { "k": "stroke", "pts": [1, 2, 3, 4] } }));
        t.send(p, json!({ "t": "wb", "op": { "k": "rect", "x": 1 } }));
        t.send(p, json!({ "t": "wb", "op": { "k": "undo" } }));
        assert_eq!(t.last(h, "wb")["op"]["k"], "remove");
        assert_eq!(t.hub.state.lock().unwrap().meetings[&code].whiteboard.len(), 1);
        t.send(p, json!({ "t": "notes", "text": "agenda", "base": 0 }));
        assert_eq!(t.last(h, "notes")["version"], 1);
        t.send(h, json!({ "t": "notes", "text": "old", "base": 0 }));
        assert_eq!(t.last(h, "notesConflict")["notes"], "agenda");
    }

    /// Sharing passed on: the giver's stops when the other's starts, or both go on together; a host
    /// opens it for one person where only hosts share, and takes it back.
    #[test]
    fn sharing_is_passed_on_or_done_together() {
        let mut t = T::new();
        let (h, p, _) = t.pair();
        t.send(p, json!({ "t": "host", "action": "passShare", "id": h }));
        assert_eq!(t.last(p, "error")["code"], "host.only", "nothing to pass on");
        t.send(h, json!({ "t": "host", "action": "set", "key": "share", "value": "hosts" }));
        t.send(p, json!({ "t": "state", "screen": true }));
        assert_eq!(t.last(p, "error")["code"], "share.hostsOnly");
        // Together: both screens stay, also when one of them is told again.
        t.send(h, json!({ "t": "state", "screen": true }));
        t.send(h, json!({ "t": "host", "action": "passShare", "id": p, "together": true }));
        let ask = t.last(p, "forced");
        assert_eq!((ask["action"].as_str(), ask["together"].as_bool()), (Some("askShare"), Some(true)));
        t.take(h);
        t.send(p, json!({ "t": "state", "screen": true }));
        t.send(p, json!({ "t": "state", "screen": true }));
        assert!(t.take(h).iter().all(|m| m["t"] != "forced"), "the giver's goes on");
        // Passed on by someone who is no host, to the host: theirs stops.
        t.send(h, json!({ "t": "state", "screen": false }));
        t.send(p, json!({ "t": "host", "action": "passShare", "id": h }));
        assert_eq!(t.last(h, "forced")["action"], "askShare");
        t.take(p);
        t.send(h, json!({ "t": "state", "screen": true }));
        assert_eq!(t.last(p, "forced")["action"], "stopShare");
        // Taken back.
        t.send(h, json!({ "t": "host", "action": "allowShare", "id": p, "on": false }));
        t.take(p);
        t.send(p, json!({ "t": "state", "screen": true }));
        assert_eq!(t.last(p, "error")["code"], "share.hostsOnly");
    }

    #[test]
    fn screen_share_takes_over_and_remote_control_needs_a_grant() {
        let mut t = T::new();
        let (h, p, _) = t.pair();
        t.send(h, json!({ "t": "state", "screen": true }));
        t.send(p, json!({ "t": "state", "screen": true }));
        assert_eq!(t.last(h, "forced")["action"], "stopShare");
        t.send(h, json!({ "t": "rc", "action": "input", "to": p, "ev": { "k": "move" } }));
        assert!(t.take(p).iter().all(|m| m["t"] != "rc"), "no input before a grant");
        t.send(p, json!({ "t": "rc", "action": "grant", "to": h }));
        t.send(h, json!({ "t": "rc", "action": "input", "to": p, "ev": { "k": "move" } }));
        assert_eq!(t.last(p, "rc")["action"], "input");
    }

    #[test]
    fn scheduled_meetings_wait_for_the_host() {
        let mut t = T::new();
        let h = t.client("Host");
        t.send(h, json!({ "t": "schedule", "title": "Weekly", "start": 1, "minutes": 30, "repeat": "weekly", "settings": { "joinBeforeHost": false } }));
        let s = t.last(h, "scheduled");
        let (code, key) = (s["code"].as_str().unwrap().to_string(), s["hostKey"].as_str().unwrap().to_string());
        let p = t.client("Pat");
        t.send(p, json!({ "t": "join", "code": code }));
        assert_eq!(t.last(p, "waiting")["reason"], "host");
        t.send(h, json!({ "t": "join", "code": code, "hostKey": key }));
        assert_eq!(t.last(h, "joined")["self"]["role"], "host");
        assert!(t.take(p).iter().any(|m| m["t"] == "joined"), "the host came: in they come");
        t.send(h, json!({ "t": "end" }));
        assert_eq!(t.last(p, "forced")["action"], "ended");
        assert_eq!(t.hub.state.lock().unwrap().scheduled.len(), 1, "a weekly meeting keeps its code");
    }

    #[test]
    fn registration_lets_in_only_the_approved() {
        let mut t = T::new();
        let h = t.client("Host");
        t.send(h, json!({ "t": "schedule", "title": "Webinar", "start": 1, "minutes": 60, "settings": { "registration": "manual" } }));
        let s = t.last(h, "scheduled");
        let (code, key) = (s["code"].as_str().unwrap().to_string(), s["hostKey"].as_str().unwrap().to_string());
        let g = t.client("Guest");
        // Without registering, or with a bad email: refused.
        t.send(g, json!({ "t": "join", "code": code }));
        assert_eq!(t.last(g, "error")["code"], "registration.required");
        t.send(g, json!({ "t": "register", "code": code, "name": "Gil", "email": "nope" }));
        assert_eq!(t.last(g, "error")["code"], "registration.bad");
        t.send(g, json!({ "t": "register", "code": code, "name": "Gil Dong", "email": "Gil@Example.org" }));
        let r = t.last(g, "registered");
        assert_eq!(r["status"], "pending");
        assert_eq!(r["title"], "Webinar");
        let tok = r["token"].as_str().unwrap().to_string();
        // The same email again: the same registration.
        t.send(g, json!({ "t": "register", "code": code, "name": "Gil Dong", "email": "gil@example.org" }));
        assert_eq!(t.last(g, "registered")["token"], tok.as_str());
        t.send(g, json!({ "t": "join", "code": code, "regToken": tok }));
        assert_eq!(t.last(g, "error")["code"], "registration.pending");
        // Only the host (by the host key) sees and decides; the guest is told at once.
        t.send(g, json!({ "t": "registrants", "code": code }));
        assert_eq!(t.last(g, "error")["code"], "host.only");
        t.send(h, json!({ "t": "registrants", "code": code, "hostKey": key }));
        let list = t.last(h, "registrants")["list"].clone();
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["email"], "gil@example.org");
        t.send(h, json!({ "t": "registrants", "code": code, "hostKey": key, "token": tok, "status": "approved" }));
        assert_eq!(t.last(g, "registered")["status"], "approved");
        t.send(h, json!({ "t": "join", "code": code, "hostKey": key }));
        t.send(g, json!({ "t": "join", "code": code, "regToken": tok, "name": "Someone else" }));
        assert_eq!(t.last(g, "joined")["self"]["name"], "Gil Dong", "the registered name");
        // Kept on disk.
        assert!(std::fs::read_to_string(t.hub.data_dir.join("registrants.json")).unwrap().contains("gil@example.org"));
        // A denied registration is refused.
        let o = t.client("Other");
        t.send(o, json!({ "t": "register", "code": code, "name": "Oh", "email": "oh@example.org" }));
        let otok = t.last(o, "registered")["token"].as_str().unwrap().to_string();
        t.send(h, json!({ "t": "registrants", "code": code, "token": otok, "status": "denied" }));
        t.send(o, json!({ "t": "join", "code": code, "regToken": otok }));
        assert_eq!(t.last(o, "error")["code"], "registration.denied");
    }

    #[test]
    fn end_to_end_encrypted_meetings_refuse_what_the_server_would_read() {
        let mut t = T::new();
        let h = t.client("Host");
        t.send(h, json!({ "t": "create", "title": "Secret", "settings": { "e2ee": true } }));
        let code = t.last(h, "joined")["meeting"]["code"].as_str().unwrap().to_string();
        assert!(t.hub.state.lock().unwrap().meetings[&code].settings.e2ee);
        for (kind, extra) in [("caption", json!({ "text": "hi" })), ("poll", json!({ "action": "create" })), ("qa", json!({ "action": "ask", "text": "?" })), ("wb", json!({ "op": {} })), ("notes", json!({ "text": "x" })), ("media", json!({ "action": "start", "record": true })), ("summary", json!({}))] {
            let mut m = extra.clone();
            m["t"] = json!(kind);
            t.send(h, m);
            assert_eq!(t.last(h, "error")["code"], "e2ee.off", "{kind}");
        }
        // Never switched off during the meeting.
        t.send(h, json!({ "t": "host", "action": "set", "key": "e2ee", "value": false }));
        assert_eq!(t.last(h, "error")["code"], "e2ee.fixed");
        // Chat goes through as it came (the server cannot read it).
        let p = t.client("Pat");
        t.send(p, json!({ "t": "join", "code": code }));
        t.take(p);
        let sealed = format!("e2ee:{}", "A".repeat(6000));
        t.send(p, json!({ "t": "chat", "to": 0, "text": sealed }));
        assert_eq!(t.last(h, "chat")["text"].as_str().map(str::len), Some(sealed.len()));
        // A phone line is turned away.
        let phone = t.client("Phone");
        t.hub.state.lock().unwrap().clients.get_mut(&phone).unwrap().device = "phone".into();
        t.send(phone, json!({ "t": "join", "code": code }));
        assert_eq!(t.last(phone, "error")["code"], "meeting.e2ee");
    }

    #[test]
    fn a_caller_joins_through_the_bridge() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        // A phone line: a connection of kind "phone".
        let (tx, rx) = channel();
        let phone = t.hub.connect("10.0.0.9".into(), tx);
        t.send(phone, json!({ "t": "hello", "name": "Phone ···5678", "device": "phone" }));
        t.send(phone, json!({ "t": "join", "code": code, "name": "Phone ···5678", "audio": true, "video": true }));
        let joined: Vec<Value> = rx.try_iter().map(|x| serde_json::from_str(&x).unwrap()).collect();
        let me = joined.iter().find(|m| m["t"] == "joined").unwrap();
        // A line that brings video (a video phone, sipvideo.rs) shows it, though the meeting starts others' video off.
        assert_eq!((me["self"]["device"].as_str(), me["self"]["video"].as_bool()), (Some("phone"), Some(true)));
        // The host's window carries the callers' sound.
        let to_host = t.take(h);
        assert!(to_host.iter().any(|m| m["t"] == "phoneBridge" && m["on"] == true));
        assert!(!t.take(p).iter().any(|m| m["t"] == "phoneBridge"));
        t.hub.phone_audio(phone, "AAAA");
        let a = t.last(h, "phoneAudio");
        assert_eq!((a["id"].as_u64(), a["d"].as_str()), (Some(phone), Some("AAAA")));
        // Only the bridge may send the meeting's sound to the caller.
        t.send(p, json!({ "t": "phoneAudio", "id": phone, "d": "BBBB" }));
        t.send(h, json!({ "t": "phoneAudio", "id": phone, "d": "CCCC" }));
        let out: Vec<Value> = rx.try_iter().map(|x| serde_json::from_str(&x).unwrap()).filter(|m: &Value| m["t"] == "phoneOut").collect();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["d"], "CCCC");
        // Muted by the host: the caller's sound stops at the server.
        t.send(h, json!({ "t": "host", "action": "mute", "id": phone }));
        t.take(h);
        t.hub.phone_audio(phone, "DDDD");
        assert!(!t.take(h).iter().any(|m| m["t"] == "phoneAudio"));
        // The host leaves: the participant becomes the bridge.
        t.send(h, json!({ "t": "leave" }));
        assert!(t.take(p).iter().any(|m| m["t"] == "phoneBridge" && m["on"] == true));
        t.hub.disconnect(phone);
        assert!(t.take(p).iter().any(|m| m["t"] == "phoneBridge" && m["on"] == false), "no callers: no bridge");
    }

    #[test]
    fn cloud_recording_live_and_summary() {
        let mut t = T::new();
        let (h, p, code) = t.pair();
        t.send(p, json!({ "t": "media", "action": "start", "live": true }));
        assert_eq!(t.last(p, "error")["code"], "host.only");
        t.send(p, json!({ "t": "media", "action": "start", "record": true }));
        assert_eq!(t.last(p, "error")["code"], "record.notAllowed");
        t.send(h, json!({ "t": "media", "action": "start", "rtmp": { "url": "http://x/live", "key": "k" } }));
        assert_eq!(t.last(h, "error")["code"], "live.badUrl");
        t.send(h, json!({ "t": "media", "action": "start", "record": true, "live": true }));
        let started = t.last(h, "media");
        let sid = started["sid"].as_str().unwrap().to_string();
        assert!(started["liveUrl"].as_str().unwrap().starts_with(&format!("/live/{code}?k=")));
        let m = t.last(p, "meeting");
        assert_eq!((m["m"]["live"]["on"].as_bool(), m["m"]["liveUrl"].as_str()), (Some(true), Some("")), "the page's address is for the hosts");
        assert!(m["m"]["recording"].as_array().unwrap().contains(&json!(h)));
        t.hub.media.lock().unwrap().piece(&sid, &crate::webm::tests::sample()).unwrap();
        t.send(p, json!({ "t": "chat", "to": 0, "text": "We decided to ship on Friday." }));
        t.send(h, json!({ "t": "media", "action": "stop", "sid": sid }));
        let stopped = t.last(h, "media");
        assert_eq!(stopped["action"], "stopped");
        assert!(stopped["recording"]["bytes"].as_u64().unwrap() > 100);
        // The hosts list the meeting's recordings with its host key; others cannot.
        let key = t.hub.state.lock().unwrap().meetings[&code].host_key.clone();
        t.send(p, json!({ "t": "cloudList", "meetings": [{ "code": code, "hostKey": "wrong" }] }));
        assert!(t.last(p, "cloudList")["items"].as_array().unwrap().is_empty());
        t.send(p, json!({ "t": "cloudList", "meetings": [{ "code": code, "hostKey": key }] }));
        let items = t.last(p, "cloudList")["items"].as_array().unwrap().clone();
        assert_eq!(items.len(), 1);
        let rec = t.hub.media.lock().unwrap().recordings[0].clone();
        let text = std::fs::read_to_string(t.hub.media.lock().unwrap().dir.join(rec.file.replace(".webm", ".txt"))).unwrap();
        assert!(text.contains("[chat] Pat: We decided to ship on Friday."), "{text}");
        // The built-in summary (no AI service here).
        t.send(p, json!({ "t": "summary", "lang": "en" }));
        let sum = t.last(p, "summary");
        assert_eq!(sum["engine"], "builtin");
        assert!(sum["text"].as_str().unwrap().contains("### Decisions\n- We decided to ship on Friday. (Pat)"), "{sum}");
        t.send(p, json!({ "t": "summary", "engine": "ai" }));
        assert_eq!(t.last(p, "error")["code"], "ai.off");
        t.send(p, json!({ "t": "cloudDelete", "id": rec.id, "hostKey": key }));
        assert_eq!(t.last(p, "cloudDeleted")["id"], rec.id.as_str());
        // The history keeps a summary of the meeting.
        t.send(p, json!({ "t": "leave" }));
        t.send(h, json!({ "t": "leave" }));
        assert!(t.hub.state.lock().unwrap().history.last().unwrap().summary.contains("ship on Friday"));
    }

    #[test]
    fn captions_ask_for_a_language() {
        let mut t = T::new();
        let (h, p, _) = t.pair();
        t.send(p, json!({ "t": "state", "translate": "en-US" }));
        assert_eq!(t.last(h, "participant")["p"]["translate"], "en");
        t.send(p, json!({ "t": "state", "translate": "xx" }));
        assert_eq!(t.last(h, "participant")["p"]["translate"], "");
    }

    #[test]
    fn interpretation_channels_and_interpreters() {
        let mut t = T::new();
        let (h, p, _) = t.pair();
        // A participant cannot set it up; unknown languages and a pair outside the channels are left out.
        t.send(p, json!({ "t": "host", "action": "interpretation", "on": true, "languages": ["ko", "en"] }));
        assert_eq!(t.last(p, "error")["code"], "host.only");
        t.send(h, json!({ "t": "host", "action": "interpretation", "on": true, "languages": ["ko", "en", "xx", "ko"],
            "interpreters": [{ "id": p, "a": "ko", "b": "en" }, { "id": h, "a": "ko", "b": "ja" }, { "id": 999, "a": "ko", "b": "en" }] }));
        let m = t.last(p, "meeting")["m"]["interpretation"].clone();
        assert_eq!(m["on"], true);
        assert_eq!(m["languages"], json!(["ko", "en"]));
        assert_eq!(m["interpreters"], json!([{ "id": p, "a": "ko", "b": "en" }]));
        // The interpreter starts in the first language and switches to the other; not to a third.
        assert_eq!(t.hub.state.lock().unwrap().meetings.values().next().unwrap().people[&p].interp_lang, "ko");
        t.send(p, json!({ "t": "state", "interpLang": "en" }));
        assert_eq!(t.last(h, "participant")["p"]["interpLang"], "en");
        t.send(p, json!({ "t": "state", "interpLang": "ja" }));
        assert_eq!(t.hub.state.lock().unwrap().meetings.values().next().unwrap().people[&p].interp_lang, "en");
        // Someone not interpreting cannot claim a channel.
        t.send(h, json!({ "t": "state", "interpLang": "ko" }));
        assert_eq!(t.hub.state.lock().unwrap().meetings.values().next().unwrap().people[&h].interp_lang, "");
        // Turned off: nobody interprets any more.
        t.send(h, json!({ "t": "host", "action": "interpretation", "on": false, "languages": ["ko", "en"], "interpreters": [{ "id": p, "a": "ko", "b": "en" }] }));
        let got = t.take(h);
        assert_eq!(got.iter().rev().find(|m| m["t"] == "participant").unwrap()["p"]["interpLang"], "");
        assert_eq!(got.iter().rev().find(|m| m["t"] == "meeting").unwrap()["m"]["interpretation"]["on"], false);
    }

    #[test]
    fn team_chat_channels_direct_messages_and_presence() {
        let mut t = T::new();
        let a = t.client("Ann");
        let b = t.client("Ben");
        let c = t.client("Cy");
        t.send(a, json!({ "t": "team", "op": "send", "channel": 1, "text": "x" }));
        assert_eq!(t.last(a, "error")["code"], "team.notOpen");
        let mut keys = Vec::new();
        for (id, secret) in [(a, "secret-of-ann-0001"), (b, "secret-of-ben-0002"), (c, "secret-of-cy-00003")] {
            t.send(id, json!({ "t": "team", "op": "open", "secret": secret }));
            keys.push(t.take(id).into_iter().find(|m| m["op"] == "state").unwrap()["me"].as_str().unwrap().to_string());
        }
        // Ann sees Ben online; Ben's status reaches everyone.
        t.send(b, json!({ "t": "team", "op": "status", "status": "busy" }));
        let u = t.take(a).into_iter().rev().find(|m| m["op"] == "user").unwrap();
        assert_eq!((u["user"]["name"].as_str(), u["user"]["presence"].as_str()), (Some("Ben"), Some("busy")));
        // A direct message: Ann and Ben read it, Cy does not.
        t.send(a, json!({ "t": "team", "op": "dm", "to": keys[1] }));
        let ch = t.take(a).into_iter().find(|m| m["op"] == "channel").unwrap()["channel"]["id"].as_u64().unwrap();
        t.take(c);
        t.send(a, json!({ "t": "team", "op": "send", "channel": ch, "text": "lunch?" }));
        assert_eq!(t.take(b).into_iter().find(|m| m["op"] == "msg").unwrap()["msg"]["text"], "lunch?");
        assert!(!t.take(c).iter().any(|m| m["op"] == "msg"));
        t.send(c, json!({ "t": "team", "op": "history", "channel": ch }));
        assert_eq!(t.last(c, "error")["code"], "team.notMember");
        // In a meeting: "meeting"; gone: "offline".
        t.send(b, json!({ "t": "create", "title": "Sync" }));
        let p = t.take(a).into_iter().rev().find(|m| m["op"] == "user" && m["user"]["key"] == keys[1].as_str()).unwrap();
        assert_eq!(p["user"]["presence"], "meeting");
        t.hub.disconnect(b);
        let p = t.take(a).into_iter().rev().find(|m| m["op"] == "user" && m["user"]["key"] == keys[1].as_str()).unwrap();
        assert_eq!(p["user"]["presence"], "offline");
        // The same secret on another connection is the same person, with the conversation.
        let b2 = t.client("Ben again");
        t.send(b2, json!({ "t": "team", "op": "open", "secret": "secret-of-ben-0002" }));
        let st = t.take(b2).into_iter().find(|m| m["op"] == "state").unwrap();
        assert_eq!(st["me"], keys[1].as_str());
        assert!(st["channels"].as_array().unwrap().iter().any(|x| x["id"] == ch && x["last"]["text"] == "lunch?"));
    }

    #[test]
    fn a_webinar_keeps_attendees_apart_and_panelists_on_stage() {
        let mut t = T::new();
        let h = t.client("Host");
        t.send(h, json!({ "t": "create", "title": "Launch", "settings": { "webinar": true } }));
        let code = t.last(h, "created")["code"].as_str().unwrap().to_string();
        let (view, host_key) = {
            let st = t.hub.state.lock().unwrap();
            let m = &st.meetings[&code];
            (m.view(&m.people[&h]), m.host_key.clone())
        };
        let pk = view["panelistKey"].as_str().unwrap().to_string();
        assert_eq!(pk, crate::model::panelist_key(&host_key));
        // The panelist link: a panelist, who talks. Without it: an attendee.
        let pan = t.client("Pia");
        t.send(pan, json!({ "t": "join", "code": code, "panelistKey": pk, "audio": true }));
        assert_eq!(t.last(pan, "joined")["self"]["role"], "participant");
        let a1 = t.client("Ann");
        t.send(a1, json!({ "t": "join", "code": code, "audio": true, "panelistKey": "wrong" }));
        let j = t.last(a1, "joined");
        assert_eq!(j["self"]["role"], "viewer");
        assert_eq!(j["self"]["audio"], false, "an attendee does not talk");
        let a2 = t.client("Abe");
        t.send(a2, json!({ "t": "join", "code": code }));
        let j2 = t.last(a2, "joined");
        let names: Vec<String> = j2["people"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap().to_string()).collect();
        assert!(names.contains(&"Host".to_string()) && names.contains(&"Pia".to_string()) && !names.contains(&"Ann".to_string()), "attendees do not see each other: {names:?}");
        assert_eq!(j2["meeting"]["attendees"], 2);
        assert!(j2["meeting"]["panelistKey"].is_null(), "only the hosts get the panelist key");
        // Nobody but the hosts heard of Abe; the host did.
        assert!(!t.take(a1).iter().any(|m| m["t"] == "participant" && m["p"]["name"] == "Abe"));
        assert!(!t.take(pan).iter().any(|m| m["t"] == "participant" && m["p"]["name"] == "Abe"));
        assert!(t.take(h).iter().any(|m| m["t"] == "participant" && m["p"]["name"] == "Abe"));
        // Promoted: everyone sees Ann now. Demoted again: gone from the others' lists.
        t.send(h, json!({ "t": "host", "action": "role", "id": a1, "role": "participant" }));
        assert!(t.take(a2).iter().any(|m| m["t"] == "participant" && m["p"]["name"] == "Ann"));
        t.send(h, json!({ "t": "host", "action": "role", "id": a1, "role": "viewer" }));
        assert!(t.take(a2).iter().any(|m| m["t"] == "left" && m["id"] == a1 && m["hidden"] == true));
        // An attendee leaving is not announced to the other attendees.
        t.take(pan);
        t.send(a2, json!({ "t": "leave" }));
        let got = t.take(pan);
        assert!(!got.iter().any(|m| m["t"] == "left"), "{got:?}");
        assert_eq!(got.iter().rev().find(|m| m["t"] == "meeting").unwrap()["m"]["attendees"], 1);
    }
}
