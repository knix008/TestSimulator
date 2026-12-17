//! What a meeting is made of: the people, the settings, polls, questions, breakout rooms,
//! the whiteboard and the record of who attended. hub.rs changes them; the views here are what
//! each person is sent (a host sees more than a participant).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Host,
    Cohost,
    Participant,
    /// Watches and listens (webinar attendee, live stream viewer): no microphone, camera or screen.
    Viewer,
}

impl Role {
    pub fn parse(s: &str) -> Option<Role> {
        match s {
            "host" => Some(Role::Host),
            "cohost" => Some(Role::Cohost),
            "participant" => Some(Role::Participant),
            "viewer" => Some(Role::Viewer),
            _ => None,
        }
    }
    pub fn is_mod(self) -> bool {
        matches!(self, Role::Host | Role::Cohost)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: u64,
    pub name: String,
    pub role: Role,
    pub device: String,
    pub audio: bool,
    pub video: bool,
    pub screen: bool,
    pub screen_stream: String,
    pub camera_stream: String,
    /// The phone bridge's stream: the callers' sound, played into the meeting by this person's window.
    pub phone_stream: String,
    /// Captions are translated into this language for this person ("" = not).
    pub translate: String,
    /// When the hand went up (ms), 0 when down: the order of raised hands.
    pub hand_at: u64,
    /// 0 = the main room, otherwise a breakout room.
    pub room: u32,
    pub waiting: bool,
    /// Joined as a second screen: chat, polls and questions, no sound of its own.
    pub companion: bool,
    pub joined_at: u64,
    pub may_record: bool,
    /// May share the screen also where only the hosts may (a host allowed it, or passed the sharing on).
    pub may_share: bool,
    /// Asked to share next to the others' screens: starting stops nobody's.
    #[serde(skip)]
    pub share_together: bool,
    /// Whose sharing was passed to this person: it stops when theirs starts (0 = nobody's).
    #[serde(skip)]
    pub share_from: u64,
    /// Feedback shown next to the name: yes, no, slower, faster, away …
    pub status: String,
    /// An interpreter speaks into this language channel now ("" = not interpreting).
    pub interp_lang: String,
    #[serde(skip)]
    pub unmute_ok: bool,
    #[serde(skip)]
    pub device_id: String,
    #[serde(skip)]
    pub address: String,
}

/// The meeting's settings, changed by the host (`host set {key, value}`).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub waiting_room: bool,
    pub join_before_host: bool,
    pub mute_on_entry: bool,
    pub video_on_entry: bool,
    /// "all", "hosts" (participants write to the hosts only) or "none".
    pub chat: String,
    pub private_chat: bool,
    pub allow_rename: bool,
    pub allow_unmute: bool,
    pub allow_video: bool,
    /// "all" or "hosts".
    pub share: String,
    /// Several people may share at once; otherwise a new share takes over.
    pub multi_share: bool,
    pub allow_reactions: bool,
    pub allow_annotate: bool,
    /// "all" or "hosts".
    pub whiteboard: String,
    pub notes: String,
    pub qa: bool,
    pub anonymous_qa: bool,
    pub allow_rejoin: bool,
    pub allow_record_request: bool,
    pub captions: bool,
    pub chat_files: bool,
    pub show_join_leave: bool,
    /// Focus mode: participants see only the hosts' video (and their own); their shared screens reach the hosts only.
    pub focus_mode: bool,
    /// Shared screens carry each viewer's own name across them.
    pub watermark: bool,
    /// Registration before joining: "off", "auto" (approved at once) or "manual" (the host approves).
    pub registration: String,
    /// End-to-end encryption: the meeting's key lives only in the people's windows (passed between them
    /// over their own encrypted connections); the server relays what it cannot read and refuses what it
    /// would have to read (captions, polls, Q&A, whiteboard, notes, files, recording on the server, live,
    /// phone, summaries). Chosen when the meeting is made; not changed later.
    pub e2ee: bool,
    /// Immersive view: everyone's video in one scene the host chose ("off" or a scene's name); every
    /// window shows it while it is on.
    pub immersive: String,
    /// How the media goes: "mesh" (window to window), "sfu" (through the server's media router) or
    /// "auto" (the router once the meeting grows to the server's `sfu_from` people). Encrypted
    /// meetings always use the mesh.
    pub media: String,
    /// A webinar: panelists (who came by the panelist link, or were promoted) talk and show video;
    /// attendees watch, raise hands, chat and ask questions, and do not see each other (only how many).
    pub webinar: bool,
    /// The most people in the meeting at once (hosts too), set when it is made or later; 0 = only
    /// the server's own limit. Someone with the host key still comes in.
    pub max_people: u32,
    /// What the people in the waiting room read while they wait (empty: only the usual words).
    pub waiting_message: String,
    /// A webinar's practice session: the hosts and panelists are in and get ready; the attendees
    /// wait until a host starts the webinar (turns this off).
    pub practice: bool,
    /// Only people signed in with the organization's account (single sign-on) come in (phones the
    /// hosts called and people with the host key still do). Needs single sign-on on the server.
    pub signed_in_only: bool,
    /// Alternative hosts: the email addresses (comma-separated) of people who, signed in with single
    /// sign-on, come in as hosts without the host key.
    pub alt_hosts: String,
    /// The survey people get when they leave or the meeting ends (hub_plus.rs survey_form): null, or
    /// { title, questions: [{ id, kind: "choice"|"multi"|"rating"|"text", text, options, required }] }.
    pub survey: Value,
}

/// The alternative hosts' addresses of a setting (lower case, no blanks).
pub fn alt_hosts(list: &str) -> Vec<String> {
    list.split([',', ';', ' ', '\n']).map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty()).collect()
}

impl Settings {
    /// Whether this signed-in address is one of the alternative hosts.
    pub fn is_alt_host(&self, email: &str) -> bool {
        !email.is_empty() && alt_hosts(&self.alt_hosts).iter().any(|e| e.eq_ignore_ascii_case(email))
    }
}

/// The largest per-meeting limit (the server's own limit applies as well).
pub const MAX_PEOPLE: u64 = 1000;

/// The panelists' key of a meeting: in the panelist link; made from the host key, so a scheduled
/// meeting has the same one each time it starts.
pub fn panelist_key(host_key: &str) -> String {
    use sha2::{Digest, Sha256};
    let d = Sha256::digest(format!("panelist:{host_key}").as_bytes());
    d.iter().take(12).map(|b| format!("{b:02x}")).collect()
}

/// The scenes of the immersive view.
pub const IMMERSIVE_SCENES: [&str; 5] = ["classroom", "lounge", "boardroom", "auditorium", "cafe"];

impl Default for Settings {
    fn default() -> Self {
        Settings {
            waiting_room: false,
            join_before_host: true,
            mute_on_entry: false,
            video_on_entry: true,
            chat: "all".into(),
            private_chat: true,
            allow_rename: true,
            allow_unmute: true,
            allow_video: true,
            share: "all".into(),
            multi_share: false,
            allow_reactions: true,
            allow_annotate: true,
            whiteboard: "all".into(),
            notes: "all".into(),
            qa: true,
            anonymous_qa: true,
            allow_rejoin: true,
            allow_record_request: true,
            captions: true,
            chat_files: true,
            show_join_leave: true,
            focus_mode: false,
            watermark: false,
            registration: "off".into(),
            e2ee: false,
            immersive: "off".into(),
            media: "auto".into(),
            webinar: false,
            max_people: 0,
            waiting_message: String::new(),
            practice: false,
            signed_in_only: false,
            alt_hosts: String::new(),
            survey: Value::Null,
        }
    }
}

impl Settings {
    /// Sets one setting from the host's message; false when the key or value is not one.
    pub fn set(&mut self, key: &str, value: &Value) -> bool {
        let mut v = serde_json::to_value(&*self).unwrap_or_default();
        let Some(old) = v.get(key) else { return false };
        if key == "survey" {
            if value.is_null() {
                self.survey = Value::Null;
                return true;
            }
            return match survey_form(value) {
                Some(f) => {
                    self.survey = f;
                    true
                }
                None => false,
            };
        }
        let ok = match old {
            Value::Bool(_) => value.is_boolean(),
            Value::String(_) => {
                let s = value.as_str().unwrap_or("");
                match key {
                    "chat" => ["all", "hosts", "none"].contains(&s),
                    "share" | "whiteboard" | "notes" => ["all", "hosts"].contains(&s),
                    "registration" => ["off", "auto", "manual"].contains(&s),
                    "immersive" => s == "off" || IMMERSIVE_SCENES.contains(&s),
                    "media" => ["auto", "mesh", "sfu"].contains(&s),
                    "waitingMessage" => value.is_string() && s.chars().count() <= 500,
                    "altHosts" => value.is_string() && s.len() <= 2000 && alt_hosts(s).iter().all(|e| e.len() <= 120 && e.contains('@')) && alt_hosts(s).len() <= 20,
                    _ => false,
                }
            }
            Value::Number(_) => key == "maxPeople" && value.as_u64().is_some_and(|n| n <= MAX_PEOPLE),
            _ => false,
        };
        if !ok {
            return false;
        }
        v[key] = value.clone();
        match serde_json::from_value(v) {
            Ok(next) => {
                *self = next;
                true
            }
            Err(_) => false,
        }
    }

    /// Takes the known settings of a JSON object (create, schedule); everything else stays default.
    pub fn from_value(v: Option<&Value>) -> Settings {
        let mut s = Settings::default();
        if let Some(Value::Object(map)) = v {
            for (k, value) in map {
                s.set(k, value);
            }
        }
        s
    }
}

/// A survey as the meeting keeps it: only known kinds, texts of a sensible length, the questions
/// numbered 1…; None when it has no question.
pub fn survey_form(v: &Value) -> Option<Value> {
    let text = |v: &Value, k: &str, max: usize| v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().chars().filter(|c| !c.is_control()).take(max).collect::<String>();
    let mut questions = Vec::new();
    for q in v.get("questions").and_then(|x| x.as_array())?.iter().take(20) {
        let kind = text(q, "kind", 10);
        let words = text(q, "text", 300);
        let options: Vec<String> = q.get("options").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|o| o.as_str()).map(|o| o.trim().chars().filter(|c| !c.is_control()).take(200).collect::<String>()).filter(|o| !o.is_empty()).take(10).collect()).unwrap_or_default();
        let choose = kind == "choice" || kind == "multi";
        if words.is_empty() || !(choose || kind == "rating" || kind == "text") || (choose && options.len() < 2) {
            continue;
        }
        questions.push(json!({ "id": questions.len() + 1, "kind": kind, "text": words, "options": if choose { options } else { Vec::new() }, "required": q.get("required").and_then(|x| x.as_bool()).unwrap_or(false) }));
    }
    (!questions.is_empty()).then(|| json!({ "title": text(v, "title", 200), "questions": questions }))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Poll {
    pub id: u64,
    pub question: String,
    pub options: Vec<String>,
    pub multi: bool,
    pub anonymous: bool,
    /// Right answers (a quiz), may be empty.
    pub correct: Vec<usize>,
    /// "draft", "open" or "closed".
    pub state: String,
    /// The results are shown to everyone.
    pub shared: bool,
    #[serde(skip)]
    pub votes: BTreeMap<u64, (String, Vec<usize>)>,
}

impl Poll {
    pub fn counts(&self) -> Vec<usize> {
        let mut c = vec![0; self.options.len()];
        for (_, choices) in self.votes.values() {
            for &i in choices {
                if i < c.len() {
                    c[i] += 1;
                }
            }
        }
        c
    }

    pub fn view(&self, viewer: &Person) -> Option<Value> {
        let moderator = viewer.role.is_mod();
        if !moderator && self.state == "draft" {
            return None;
        }
        let mine = self.votes.get(&viewer.id).map(|(_, c)| c.clone());
        let mut v = json!({
            "id": self.id, "question": self.question, "options": self.options, "multi": self.multi,
            "anonymous": self.anonymous, "state": self.state, "shared": self.shared,
            "voters": self.votes.len(), "mine": mine,
        });
        if moderator || self.shared {
            v["counts"] = json!(self.counts());
            v["correct"] = json!(self.correct);
        }
        if moderator && !self.anonymous {
            v["names"] = Value::Array(self.votes.values().map(|(name, c)| json!({ "name": name, "choices": c })).collect());
        }
        Some(v)
    }
}

#[derive(Clone, Debug)]
pub struct Answer {
    pub name: String,
    pub text: String,
    pub at: u64,
}

#[derive(Clone, Debug)]
pub struct Question {
    pub id: u64,
    pub from: u64,
    pub name: String,
    pub anonymous: bool,
    pub text: String,
    pub at: u64,
    pub votes: HashSet<u64>,
    pub answers: Vec<Answer>,
    pub dismissed: bool,
    pub answered: bool,
}

impl Question {
    pub fn view(&self, viewer: &Person) -> Option<Value> {
        if self.dismissed && !viewer.role.is_mod() && viewer.id != self.from {
            return None;
        }
        Some(json!({
            "id": self.id, "name": if self.anonymous { "" } else { self.name.as_str() }, "anonymous": self.anonymous,
            "mine": self.from == viewer.id, "text": self.text, "at": self.at, "votes": self.votes.len(),
            "voted": self.votes.contains(&viewer.id), "dismissed": self.dismissed, "answered": self.answered,
            "answers": self.answers.iter().map(|a| json!({ "name": a.name, "text": a.text, "at": a.at })).collect::<Vec<_>>(),
        }))
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct RoomDef {
    pub id: u32,
    pub name: String,
}

#[derive(Clone, Debug, Default)]
pub struct Breakout {
    pub rooms: Vec<RoomDef>,
    /// Person → room, before and while the rooms are open.
    pub assign: BTreeMap<u64, u32>,
    pub open: bool,
    pub allow_choose: bool,
    pub allow_return: bool,
    /// The rooms close (everyone comes back) at this time (ms), when set.
    pub closing_at: u64,
    /// The rooms close by themselves this many minutes after opening (0 = not).
    pub minutes: u64,
    pub opened_at: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Attendance {
    /// The person (their connection): a rename and the leaving find their line by it.
    pub id: u64,
    pub name: String,
    pub role: Role,
    pub joined: u64,
    pub left: u64,
    pub address: String,
}

/// The key of someone who was made host (or came as an alternative host): for this meeting only, and
/// good until a host takes the role away. The meeting's own host key is never handed on, as it
/// could not be taken back.
pub struct HostPass {
    pub key: String,
    /// Everyone who holds it: its person, and the same window after a lost connection.
    pub people: Vec<u64>,
}

pub struct Meeting {
    pub code: String,
    pub title: String,
    pub passcode_salt: String,
    pub passcode_hash: String,
    pub host_key: String,
    /// Keys of those who were made host here (see `HostPass`).
    pub passes: Vec<HostPass>,
    /// The people here who came with the meeting's own host key (or as the account that owns it).
    pub key_holders: std::collections::HashSet<u64>,
    pub created_at: u64,
    pub started_at: u64,
    pub scheduled: bool,
    pub settings: Settings,
    pub locked: bool,
    pub spotlight: Vec<u64>,
    /// The order of the video tiles the hosts set for everyone (person ids; empty: each window's own).
    pub video_order: Vec<u64>,
    pub recording: BTreeSet<u64>,
    pub people: BTreeMap<u64, Person>,
    pub chat: Vec<Value>,
    pub polls: Vec<Poll>,
    pub questions: Vec<Question>,
    pub breakout: Breakout,
    /// What is drawn; an op's `page` says on which page (none: the first).
    pub whiteboard: Vec<Value>,
    /// The whiteboard's pages in order: (id, name). There is always one.
    pub wb_pages: Vec<(u64, String)>,
    /// When the owner was last told (a push message) that someone waits for them.
    pub owner_told: u64,
    pub whiteboard_open: bool,
    pub notes: String,
    pub notes_version: u64,
    pub transcript: Vec<Value>,
    pub captioner: u64,
    pub attendance: Vec<Attendance>,
    pub banned: HashSet<String>,
    /// (owner, controller): the owner lets the controller use its mouse and keyboard.
    pub remote: HashSet<(u64, u64)>,
    pub next_item: u64,
    /// The window that carries the callers' sound (0 = none, or no callers).
    pub bridge: u64,
    pub live: Live,
    pub interp: Interpretation,
    /// The media goes through the server's router now (sfu.rs).
    pub sfu: bool,
    /// It grew to the size that goes through the router (and stays there when people leave).
    pub grown: bool,
    /// How many windows of the server show the meeting now (watch.rs).
    pub watched: usize,
    /// The server records the meeting itself (srec.rs), whoever is in it.
    pub server_rec: Option<ServerRec>,
    /// The sign-language interpreters: every window may show them in a view of their own.
    pub sign: Vec<u64>,
    /// (presenter, controller): the controller may turn the presenter's slides.
    pub slides: BTreeSet<(u64, u64)>,
    /// What happened when, for the recordings' chapters: (time ms, title).
    pub chapters: Vec<(u64, String)>,
    /// What the maker's groups fix and allow (groups.rs).
    pub policy: crate::groups::Policy,
    /// This meeting's survey answers are kept under this id (made when the first person leaves).
    pub survey_run: String,
}

/// A recording the server makes of a meeting (no window needed).
#[derive(Clone, Debug)]
pub struct ServerRec {
    pub id: String,
    pub by: String,
    pub since: u64,
}

/// Simultaneous interpretation: language channels, and who interprets between which two of them.
/// Everyone hears everyone (the media goes between the people); each listener's window plays the
/// channel chosen (its interpreter loud, the floor quiet), so the server only keeps who is what.
#[derive(Clone, Debug, Default)]
pub struct Interpretation {
    pub on: bool,
    pub languages: Vec<String>,
    /// person → (language a, language b)
    pub interpreters: BTreeMap<u64, (String, String)>,
}

/// Someone who registered for a meeting (registrants.json, by meeting code).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Registrant {
    /// Their own key: the personal join link carries it.
    pub token: String,
    pub name: String,
    pub email: String,
    /// "pending", "approved" or "denied".
    pub status: String,
    pub at: u64,
}

/// The languages a meeting can have channels for.
pub const INTERP_LANGS: [&str; 7] = ["ko", "en", "ja", "zh", "es", "fr", "de"];

impl Interpretation {
    pub fn view(&self) -> Value {
        json!({
            "on": self.on,
            "languages": self.languages,
            "interpreters": self.interpreters.iter().map(|(id, (a, b))| json!({ "id": id, "a": a, "b": b })).collect::<Vec<_>>(),
        })
    }

    /// From the host's message: unknown languages, an interpreter between a language and itself or a
    /// language not among the channels are left out.
    pub fn from_value(v: &Value) -> Interpretation {
        let mut languages: Vec<String> = Vec::new();
        for l in v.get("languages").and_then(|x| x.as_array()).into_iter().flatten().filter_map(|x| x.as_str()) {
            if INTERP_LANGS.contains(&l) && !languages.iter().any(|x| x == l) {
                languages.push(l.to_string());
            }
        }
        let mut interpreters = BTreeMap::new();
        for it in v.get("interpreters").and_then(|x| x.as_array()).into_iter().flatten() {
            let id = it.get("id").and_then(|x| x.as_u64()).unwrap_or(0);
            let a = it.get("a").and_then(|x| x.as_str()).unwrap_or("");
            let b = it.get("b").and_then(|x| x.as_str()).unwrap_or("");
            if id != 0 && a != b && languages.iter().any(|x| x == a) && languages.iter().any(|x| x == b) {
                interpreters.insert(id, (a.to_string(), b.to_string()));
            }
        }
        Interpretation { on: v.get("on").and_then(|x| x.as_bool()).unwrap_or(false) && !languages.is_empty(), languages, interpreters }
    }
}

/// The meeting goes out live: on the server's live page and/or to a streaming service.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    pub on: bool,
    pub page: bool,
    /// The streaming service: "", "connecting", "live", "error", "ended".
    pub rtmp: String,
    pub rtmp_error: String,
    pub by: u64,
    #[serde(skip)]
    pub sids: Vec<String>,
    /// The live page's address (for the hosts).
    #[serde(skip)]
    pub url: String,
}

impl Meeting {
    /// The pass of a person here (the one they have, or a new one).
    pub fn host_pass(&mut self, person: u64) -> String {
        if let Some(p) = self.passes.iter().find(|p| p.people.contains(&person)) {
            return p.key.clone();
        }
        let key = crate::config::new_salt();
        self.passes.push(HostPass { key: key.clone(), people: vec![person] });
        key
    }

    /// The key to give a person who is host: the meeting's own to those who came with it, else a pass.
    pub fn key_for(&mut self, person: u64) -> String {
        if self.key_holders.contains(&person) { self.host_key.clone() } else { self.host_pass(person) }
    }

    /// A host took the role away (or removed the person): their pass opens nothing any more.
    pub fn revoke_pass(&mut self, person: u64) {
        self.passes.retain(|p| !p.people.contains(&person));
    }

    pub fn is_pass(&self, key: &str) -> bool {
        !key.is_empty() && self.passes.iter().any(|p| crate::config::same(&p.key, key))
    }

    pub fn new(code: String, title: String, passcode: &str, settings: Settings) -> Meeting {
        let salt = crate::config::new_salt();
        let hash = if passcode.is_empty() { String::new() } else { crate::config::salted(&salt, passcode) };
        Meeting {
            code,
            title,
            passcode_salt: salt,
            passcode_hash: hash,
            host_key: crate::config::new_salt(),
            passes: Vec::new(),
            key_holders: Default::default(),
            created_at: crate::config::now_ms(),
            started_at: 0,
            scheduled: false,
            settings,
            locked: false,
            spotlight: Vec::new(),
            video_order: Vec::new(),
            recording: BTreeSet::new(),
            people: BTreeMap::new(),
            chat: Vec::new(),
            polls: Vec::new(),
            questions: Vec::new(),
            breakout: Breakout::default(),
            whiteboard: Vec::new(),
            wb_pages: vec![(1, String::new())],
            owner_told: 0,
            whiteboard_open: false,
            notes: String::new(),
            notes_version: 0,
            transcript: Vec::new(),
            captioner: 0,
            attendance: Vec::new(),
            banned: HashSet::new(),
            remote: HashSet::new(),
            next_item: 1,
            bridge: 0,
            live: Live::default(),
            interp: Interpretation::default(),
            sfu: false,
            grown: false,
            watched: 0,
            server_rec: None,
            sign: Vec::new(),
            slides: BTreeSet::new(),
            chapters: Vec::new(),
            policy: Default::default(),
            survey_run: String::new(),
        }
    }

    pub fn passcode_ok(&self, passcode: &str) -> bool {
        self.passcode_hash.is_empty() || crate::config::same(&crate::config::salted(&self.passcode_salt, passcode), &self.passcode_hash)
    }

    pub fn item_id(&mut self) -> u64 {
        self.next_item += 1;
        self.next_item
    }

    pub fn host(&self) -> Option<&Person> {
        self.people.values().find(|p| p.role == Role::Host && !p.waiting)
    }

    /// People in the meeting (not in the waiting room).
    pub fn present(&self) -> impl Iterator<Item = &Person> {
        self.people.values().filter(|p| !p.waiting)
    }

    /// A webinar's attendee: the other attendees and the panelists do not see them (the hosts do).
    pub fn hidden(&self, p: &Person) -> bool {
        self.settings.webinar && p.role == Role::Viewer
    }

    /// Whether `to` sees `p` in the list of people.
    pub fn sees(&self, to: &Person, p: &Person) -> bool {
        to.id == p.id || to.role.is_mod() || !self.hidden(p)
    }

    pub fn view(&self, viewer: &Person) -> Value {
        let b = &self.breakout;
        json!({
            "code": self.code,
            "title": self.title,
            "hasPasscode": !self.passcode_hash.is_empty(),
            "startedAt": self.started_at,
            "settings": self.settings,
            "locked": self.locked,
            "spotlight": self.spotlight,
            "videoOrder": self.video_order,
            "interpretation": self.interp.view(),
            "sfu": self.sfu,
            "attendees": if self.settings.webinar { self.present().filter(|p| p.role == Role::Viewer).count() } else { 0 },
            "panelistKey": if self.settings.webinar && viewer.role.is_mod() { json!(panelist_key(&self.host_key)) } else { Value::Null },
            "recording": self.recording.iter().collect::<Vec<_>>(),
            "serverRecording": self.server_rec.as_ref().map(|r| json!({ "on": true, "by": r.by, "since": r.since })).unwrap_or(json!({ "on": false })),
            "serverWatching": self.watched > 0,
            "whiteboardOpen": self.whiteboard_open,
            "wbPages": self.wb_pages.iter().map(|(id, name)| json!({ "id": id, "name": name })).collect::<Vec<_>>(),
            "sign": self.sign,
            "slides": self.slides,
            "chapters": self.chapters,
            "policy": { "locked": self.policy.settings.keys().collect::<Vec<_>>(), "cloudRecord": self.policy.cloud_record, "serverRecord": self.policy.server_record, "live": self.policy.live, "dialOut": self.policy.dial_out, "maxMinutes": self.policy.max_minutes },
            "notes": self.notes,
            "notesVersion": self.notes_version,
            "captioner": self.captioner,
            "polls": self.polls.iter().filter_map(|p| p.view(viewer)).collect::<Vec<_>>(),
            "questions": self.questions.iter().filter_map(|q| q.view(viewer)).collect::<Vec<_>>(),
            "breakout": {
                "rooms": b.rooms,
                "open": b.open,
                "allowChoose": b.allow_choose,
                "allowReturn": b.allow_return,
                "closingAt": b.closing_at,
                "minutes": b.minutes,
                "openedAt": b.opened_at,
                "assign": if viewer.role.is_mod() { json!(b.assign) } else { json!(b.assign.get(&viewer.id).map(|r| json!({ viewer.id.to_string(): r })).unwrap_or(json!({}))) },
            },
            "live": self.live,
            "liveUrl": if viewer.role.is_mod() { self.live.url.as_str() } else { "" },
            "bridge": self.bridge,
            "remote": self.remote.iter().filter(|(o, c)| *o == viewer.id || *c == viewer.id).map(|(o, c)| json!([o, c])).collect::<Vec<_>>(),
        })
    }

    /// The attendance as CSV (name, role, joined, left, minutes, address); times are UTC.
    pub fn attendance_csv(&self) -> String {
        attendance_csv(&self.attendance)
    }
}

pub fn attendance_csv(list: &[Attendance]) -> String {
    let mut out = String::from("name,role,joined,left,minutes,address\n");
    for a in list {
        let minutes = if a.left > a.joined { (a.left - a.joined) as f64 / 60_000.0 } else { 0.0 };
        let role = serde_json::to_value(a.role).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
        out.push_str(&format!("{},{},{},{},{:.1},{}\n", csv(&a.name), role, iso(a.joined), if a.left == 0 { String::new() } else { iso(a.left) }, minutes, csv(&a.address)));
    }
    out
}

/// The polls as CSV: every option with its votes, then who chose what (not of anonymous polls).
pub fn polls_csv(polls: &[Poll]) -> String {
    let mut out = String::from("poll,question,option,votes,percent,correct\n");
    let asked: Vec<&Poll> = polls.iter().filter(|p| p.state != "draft").collect();
    for (i, p) in asked.iter().enumerate() {
        for (k, (o, c)) in p.options.iter().zip(p.counts()).enumerate() {
            let percent = if p.votes.is_empty() { 0.0 } else { c as f64 * 100.0 / p.votes.len() as f64 };
            out.push_str(&format!("{},{},{},{c},{percent:.0},{}\n", i + 1, csv(&p.question), csv(o), if p.correct.is_empty() { "" } else if p.correct.contains(&k) { "yes" } else { "no" }));
        }
    }
    out.push_str("\npoll,name,choice\n");
    for (i, p) in asked.iter().enumerate().filter(|(_, p)| !p.anonymous) {
        for (name, choices) in p.votes.values() {
            for o in choices.iter().filter_map(|&k| p.options.get(k)) {
                out.push_str(&format!("{},{},{}\n", i + 1, csv(name), csv(o)));
            }
        }
    }
    out
}

/// One field of a CSV line. (A text a spreadsheet would take for a formula gets an apostrophe.)
pub(crate) fn csv(s: &str) -> String {
    if s.starts_with(['=', '+', '-', '@', '\t']) && s.parse::<f64>().is_err() {
        return csv_quote(&format!("'{s}"));
    }
    csv_quote(s)
}

fn csv_quote(s: &str) -> String {
    if s.contains([',', '"', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// yyyy-mm-ddThh:mm:ssZ of a time in ms.
pub fn iso(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86_400) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let t = secs % 86_400;
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", t / 3600, t / 60 % 60, t % 60)
}

/// A new meeting code: ten digits, xxx-xxxx-xxx.
pub fn new_code(taken: &dyn Fn(&str) -> bool) -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    loop {
        let n: u64 = rng.gen_range(1_000_000_000..10_000_000_000);
        let d = n.to_string();
        let code = format!("{}-{}-{}", &d[..3], &d[3..7], &d[7..]);
        if !taken(&code) {
            return code;
        }
    }
}

/// The code as typed (spaces, no dashes, a link) → xxx-xxxx-xxx, or None.
pub fn normalize_code(input: &str) -> Option<String> {
    let tail = input.rsplit(['/', '=', '#']).next().unwrap_or(input);
    let digits: String = tail.chars().filter(|c| c.is_ascii_digit()).collect();
    (digits.len() == 10).then(|| format!("{}-{}-{}", &digits[..3], &digits[3..7], &digits[7..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes() {
        let c = new_code(&|_| false);
        assert_eq!(c.len(), 12);
        assert_eq!(normalize_code(&c.replace('-', " ")), Some(c.clone()));
        assert_eq!(normalize_code("https://host:47800/#123-4567-890"), Some("123-4567-890".into()));
        assert_eq!(normalize_code("12345"), None);
    }

    #[test]
    fn settings_accept_only_known_values() {
        let mut s = Settings::default();
        assert!(s.set("waitingRoom", &json!(true)) && s.waiting_room);
        assert!(!s.set("waitingRoom", &json!("yes")));
        assert!(s.set("chat", &json!("hosts")) && s.chat == "hosts");
        assert!(!s.set("chat", &json!("anyone")));
        assert!(!s.set("nothing", &json!(true)));
        let t = Settings::from_value(Some(&json!({ "muteOnEntry": true, "share": "hosts", "x": 1 })));
        assert!(t.mute_on_entry && t.share == "hosts");
    }

    #[test]
    fn polls_and_surveys() {
        let mut p = Poll { id: 1, question: "Lunch, where?".into(), options: vec!["A".into(), "=B".into()], multi: false, anonymous: false, correct: vec![0], state: "closed".into(), shared: false, votes: BTreeMap::new() };
        p.votes.insert(1, ("Kim".into(), vec![1]));
        let t = polls_csv(&[p.clone(), Poll { state: "draft".into(), ..p.clone() }]);
        assert!(t.contains("1,\"Lunch, where?\",A,0,0,yes\n1,\"Lunch, where?\",'=B,1,100,no\n"), "{t}");
        assert!(t.ends_with("poll,name,choice\n1,Kim,'=B\n"), "{t}");
        p.anonymous = true;
        assert!(!polls_csv(&[p]).contains("Kim"));
        let mut s = Settings::default();
        assert!(!s.set("survey", &json!({ "questions": [{ "kind": "choice", "text": "x", "options": ["only one"] }] })));
        assert!(s.set("survey", &json!({ "title": " After ", "questions": [{ "kind": "nothing", "text": "x" }, { "kind": "rating", "text": "How was it?", "required": true }, { "kind": "multi", "text": "Which?", "options": ["a", "b"] }] })));
        assert_eq!((s.survey["title"].as_str(), s.survey["questions"].as_array().unwrap().len(), s.survey["questions"][1]["id"].as_u64()), (Some("After"), 2, Some(2)));
        assert!(s.set("survey", &Value::Null) && s.survey.is_null());
    }

    #[test]
    fn iso_and_csv() {
        assert_eq!(iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso(1_796_860_800_000 + 3_723_000), "2026-12-10T01:02:03Z");
        let csv = attendance_csv(&[Attendance { id: 1, name: "Kim, \"J\"".into(), role: Role::Host, joined: 0, left: 90_000, address: "1.2.3.4".into() }]);
        assert!(csv.contains("\"Kim, \"\"J\"\"\",host,1970-01-01T00:00:00Z,1970-01-01T00:01:30Z,1.5,1.2.3.4"), "{csv}");
    }
}

#[cfg(test)]
mod settings_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn immersive_takes_a_known_scene_or_off() {
        let mut s = Settings::default();
        assert_eq!(s.immersive, "off");
        assert!(s.set("immersive", &json!("lounge")));
        assert_eq!(s.immersive, "lounge");
        assert!(!s.set("immersive", &json!("moon base")));
        assert!(!s.set("immersive", &json!(true)));
        assert_eq!(s.immersive, "lounge");
        assert!(s.set("immersive", &json!("off")));
        assert_eq!(Settings::from_value(Some(&json!({ "immersive": "cafe" }))).immersive, "cafe");
    }
}
