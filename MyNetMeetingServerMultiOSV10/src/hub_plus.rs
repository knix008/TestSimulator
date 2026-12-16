//! More of the hub's duties: team chat's files and push messages, whiteboards kept on the server,
//! surveys, questions about the meeting, turning the presenter's slides, a recording's captions and
//! chapters, two-step sign-in and the organization's directory.

use crate::boards::Board;
use crate::config::{now_ms, Config};
use crate::cues::Cues;
use crate::hub::{b, clean, n, s, Hub, State};
use crate::model::{iso, Meeting, Person};
use crate::push::Subscription;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;

/// The answers to one meeting's survey (surveys.json).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SurveyRun {
    pub id: String,
    pub code: String,
    pub title: String,
    pub at: u64,
    /// The questions as they were asked.
    pub form: Value,
    pub host_key: String,
    pub passes: Vec<String>,
    pub answers: Vec<SurveyAnswer>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SurveyAnswer {
    /// Which of the people asked it is (an answer sent again replaces the first).
    pub ticket: String,
    /// Empty: anonymous.
    pub name: String,
    pub at: u64,
    /// Question number → the options chosen, the stars, or the text.
    pub values: serde_json::Map<String, Value>,
}

impl SurveyRun {
    pub fn opens(&self, key: &str) -> bool {
        !key.is_empty() && (crate::config::same(&self.host_key, key) || self.passes.iter().any(|p| crate::config::same(p, key)))
    }

    pub fn view(&self) -> Value {
        json!({
            "id": self.id, "code": self.code, "title": self.title, "at": self.at, "form": self.form,
            "answers": self.answers.iter().map(|a| json!({ "name": a.name, "at": a.at, "values": a.values })).collect::<Vec<_>>(),
        })
    }

    /// A line per person, a column per question.
    pub fn csv(&self) -> String {
        let questions = self.form["questions"].as_array().cloned().unwrap_or_default();
        let mut out = String::from("name,time");
        for q in &questions {
            out.push_str(&format!(",{}", crate::model::csv(q["text"].as_str().unwrap_or(""))));
        }
        out.push('\n');
        for a in &self.answers {
            out.push_str(&format!("{},{}", crate::model::csv(&a.name), iso(a.at)));
            for q in &questions {
                let v = a.values.get(&q["id"].to_string()).cloned().unwrap_or(Value::Null);
                let option = |i: &Value| i.as_u64().and_then(|i| q["options"].get(i as usize)).and_then(|o| o.as_str()).unwrap_or("").to_string();
                let text = match q["kind"].as_str() {
                    Some("choice" | "multi") => v.as_array().map(|a| a.iter().map(option).collect::<Vec<_>>().join("; ")).unwrap_or_default(),
                    Some("rating") => v.as_u64().map(|x| x.to_string()).unwrap_or_default(),
                    _ => v.as_str().unwrap_or("").to_string(),
                };
                out.push_str(&format!(",{}", crate::model::csv(&text)));
            }
            out.push('\n');
        }
        out
    }
}

/// What someone answered, with only what the questions take. None: a question that needs an answer
/// has none, or nothing was answered.
fn survey_values(form: &Value, given: &Value) -> Option<serde_json::Map<String, Value>> {
    let mut out = serde_json::Map::new();
    for q in form["questions"].as_array()? {
        let id = q["id"].to_string();
        let v = given.get(&id).unwrap_or(&Value::Null);
        let options = q["options"].as_array().map(|o| o.len() as u64).unwrap_or(0);
        let value = match q["kind"].as_str()? {
            kind @ ("choice" | "multi") => {
                let mut c: Vec<u64> = v.as_array().map(|a| a.iter().filter_map(|x| x.as_u64()).filter(|x| *x < options).collect()).unwrap_or_default();
                c.sort_unstable();
                c.dedup();
                if kind == "choice" {
                    c.truncate(1);
                }
                (!c.is_empty()).then(|| json!(c))
            }
            "rating" => v.as_u64().filter(|x| (1..=5).contains(x)).map(|x| json!(x)),
            _ => v.as_str().map(|t| clean(t, 2000)).filter(|t| !t.is_empty()).map(|t| json!(t)),
        };
        match value {
            Some(v) => {
                out.insert(id, v);
            }
            None if q["required"] == true => return None,
            None => {}
        }
    }
    (!out.is_empty()).then_some(out)
}

impl Hub {
    // ───────── team chat: files, push

    /// The person of an upload for a team channel, when they may write there.
    pub fn team_writer(&self, token: &str, channel: u64) -> Option<String> {
        let st = self.state.lock().unwrap();
        let key = st.clients.values().find(|c| crate::config::same(&c.token, token))?.team_key.clone()?;
        st.team.channel(channel).filter(|c| st.team.may_read(c, &key))?;
        Some(key)
    }

    /// A team file this window's person may read: its name and where it is.
    pub fn team_file(&self, token: &str, id: &str) -> Option<(String, PathBuf)> {
        let st = self.state.lock().unwrap();
        let key = st.clients.values().find(|c| crate::config::same(&c.token, token))?.team_key.as_deref()?;
        let f = st.team.file(key, id)?;
        Some((f.name, self.data_dir.join("teamfiles").join(f.id)))
    }

    /// Files nobody sent in the end (uploaded an hour ago and more), and those of lost messages.
    pub(crate) fn sweep_team_files(&self, st: &mut State) {
        let named = st.team.file_ids();
        let Ok(dir) = std::fs::read_dir(self.data_dir.join("teamfiles")) else { return };
        for f in dir.flatten() {
            let id = f.file_name().to_string_lossy().into_owned();
            let old = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|e| e.as_secs() > 3600);
            if old && !named.contains(&id) {
                st.team_uploads.remove(&id);
                let _ = std::fs::remove_file(f.path());
            }
        }
    }

    /// The policy of the connection's account (its groups; none: everything goes).
    pub(crate) fn policy_for(st: &State, id: u64) -> crate::groups::Policy {
        st.clients.get(&id).and_then(|c| c.account.as_deref()).map(|a| st.accounts.policy(a)).unwrap_or_default()
    }

    /// The accounts whose meeting this is.
    pub(crate) fn owners_of(st: &State, code: &str) -> Vec<String> {
        st.accounts.list.iter().filter(|a| a.meetings.iter().any(|c| c == code) || st.scheduled.iter().any(|x| x.code == code && x.account == a.id)).map(|a| a.id.clone()).collect()
    }

    pub(crate) fn save_push(&self) {
        self.push.lock().unwrap().save(&self.data_dir.join("push.json"));
    }

    /// Sends a push message to these browsers, each on a thread of its own.
    fn push_to(&self, subs: Vec<Subscription>, title: &str, body: &str, open: &str) {
        let cfg = self.cfg();
        if !cfg.push || subs.is_empty() {
            return;
        }
        let key = self.push.lock().unwrap().key.clone();
        let from = crate::mail::address_of(&cfg.smtp_from);
        let subject = if !from.is_empty() {
            format!("mailto:{from}")
        } else if cfg.public_url.starts_with("https://") {
            cfg.public_url.clone()
        } else {
            "mailto:admin@example.com".to_string()
        };
        let body: String = body.chars().take(300).collect();
        let payload = json!({ "title": title, "body": body, "open": open, "at": now_ms() });
        for sub in subs {
            let (key, payload, subject) = (key.clone(), payload.clone(), subject.clone());
            let weak = self.this.get().cloned();
            std::thread::spawn(move || {
                let result = crate::push::send(&key, &sub, &payload, &subject);
                let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) else { return };
                match result {
                    Ok(true) => {}
                    Ok(false) => {
                        // The browser took its permission back (or is gone).
                        let gone = hub.push.lock().unwrap().drop_endpoint(&sub.endpoint);
                        if gone {
                            hub.save_push();
                        }
                    }
                    Err(e) => hub.log.warn(format!("Push message failed: {e}")),
                }
            });
        }
    }

    /// The members of a channel who are not here now hear of a new message.
    pub(crate) fn push_team(&self, st: &State, channel: u64, m: &crate::teamchat::Message) {
        let Some(ch) = st.team.channel(channel) else { return };
        let here: std::collections::HashSet<&str> = st.clients.values().filter_map(|c| c.team_key.as_deref()).collect();
        let quiet = |k: &str| st.team.users.get(k).is_some_and(|u| u.status == "dnd");
        let subs: Vec<Subscription> = self.push.lock().unwrap().subs.iter().filter(|x| x.who != m.from && ch.members.contains(&x.who) && !here.contains(x.who.as_str()) && !quiet(&x.who)).cloned().collect();
        let title = if ch.kind == "dm" { m.name.clone() } else { format!("{} · #{}", m.name, ch.name) };
        let body = if m.text.is_empty() { m.file.as_ref().map(|f| format!("📎 {}", f.name)).unwrap_or_default() } else { m.text.clone() };
        self.push_to(subs, &title, &body, &format!("/?team={channel}"));
    }

    /// A push message to the devices of an account (a meeting starts soon, someone waits).
    pub(crate) fn push_account(&self, account: &str, title: &str, body: &str, open: &str) {
        if account.is_empty() {
            return;
        }
        let subs: Vec<Subscription> = self.push.lock().unwrap().subs.iter().filter(|x| x.account == account).cloned().collect();
        self.push_to(subs, title, body, open);
    }

    /// push {op: key | subscribe | unsubscribe | test}
    pub(crate) fn push_msg(&self, st: &State, id: u64, v: &Value) {
        let cfg = self.cfg();
        if !cfg.push {
            return Self::error(st, id, "push.off");
        }
        let mut p = self.push.lock().unwrap();
        match s(v, "op").as_str() {
            "key" => {
                let new = p.ensure_key();
                let key = p.public();
                drop(p);
                if new {
                    self.save_push();
                }
                Self::send(st, id, &json!({ "t": "push", "op": "key", "key": key }));
            }
            "subscribe" => {
                let Some(who) = st.clients[&id].team_key.clone() else { return Self::error(st, id, "team.notOpen") };
                let sub = v.get("subscription").cloned().unwrap_or(Value::Null);
                let x = Subscription {
                    who,
                    account: st.clients[&id].account.clone().unwrap_or_default(),
                    endpoint: s(&sub, "endpoint"),
                    p256dh: sub.pointer("/keys/p256dh").and_then(|x| x.as_str()).unwrap_or("").into(),
                    auth: sub.pointer("/keys/auth").and_then(|x| x.as_str()).unwrap_or("").into(),
                    lang: if s(v, "lang") == "ko" { "ko".into() } else { "en".into() },
                    at: now_ms(),
                };
                let reachable = crate::push::endpoint_ok(&x.endpoint) || self.push_anywhere.load(std::sync::atomic::Ordering::Relaxed);
                if !reachable || !p.subscribe(x) {
                    return Self::error(st, id, "push.badSubscription");
                }
                drop(p);
                self.save_push();
                Self::send(st, id, &json!({ "t": "push", "op": "on" }));
            }
            "unsubscribe" => {
                let gone = p.drop_endpoint(&s(v, "endpoint"));
                drop(p);
                if gone {
                    self.save_push();
                }
                Self::send(st, id, &json!({ "t": "push", "op": "offNow" }));
            }
            "test" => {
                let Some(who) = st.clients[&id].team_key.clone() else { return Self::error(st, id, "team.notOpen") };
                let subs: Vec<Subscription> = p.subs.iter().filter(|x| x.who == who).cloned().collect();
                drop(p);
                let count = subs.len();
                self.push_to(subs, &cfg.name, "Notifications work. · 알림이 잘 옵니다.", "/");
                Self::send(st, id, &json!({ "t": "push", "op": "tested", "count": count }));
            }
            _ => Self::error(st, id, "bad"),
        }
    }

    // ───────── whiteboards kept on the server (boards.rs)

    pub(crate) fn save_boards(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("boards.json"), &serde_json::to_string(&st.boards).unwrap_or_default());
    }

    fn board_path(&self, id: &str) -> PathBuf {
        self.data_dir.join("boards").join(format!("{id}.json"))
    }

    /// board {op: list | save | open | rename | share | delete}. Saving and opening happen in a
    /// meeting, by whoever may draw there.
    pub(crate) fn board_msg(&self, st: &mut State, id: u64, v: &Value) {
        let Some(me) = st.clients[&id].team_key.clone() else { return Self::error(st, id, "team.notOpen") };
        let op = s(v, "op");
        let bid = s(v, "id");
        let list = |st: &State| Self::send(st, id, &json!({ "t": "board", "op": "list", "boards": st.boards.iter().filter(|x| x.opens(&me)).map(|x| x.view(&me)).collect::<Vec<_>>() }));
        match op.as_str() {
            "list" => list(st),
            "save" | "open" => {
                let Some(code) = st.clients[&id].meeting.clone() else { return Self::error(st, id, "meeting.notIn") };
                let Some(m) = st.meetings.get(&code) else { return };
                let Some(p) = m.people.get(&id).filter(|p| !p.waiting).cloned() else { return Self::error(st, id, "meeting.waiting") };
                if m.settings.e2ee {
                    return Self::error(st, id, "e2ee.off");
                }
                if op == "open" {
                    if m.settings.whiteboard == "hosts" && !p.role.is_mod() {
                        return Self::error(st, id, "wb.hostsOnly");
                    }
                    return self.board_open(st, id, &code, &me, &bid, s(v, "mode") == "add");
                }
                self.board_save(st, id, &code, &me, &p, v);
                list(st);
            }
            "rename" | "share" | "delete" => {
                let Some(i) = st.boards.iter().position(|x| x.id == bid && x.owner == me) else { return Self::error(st, id, "board.notYours") };
                match op.as_str() {
                    "rename" => {
                        let name = clean(&s(v, "name"), 80);
                        if !name.is_empty() {
                            st.boards[i].name = name;
                        }
                    }
                    "share" => st.boards[i].shared = b(v, "on"),
                    _ => {
                        st.boards.remove(i);
                        crate::store::remove(&self.board_path(&bid));
                    }
                }
                self.save_boards(st);
                list(st);
            }
            _ => Self::error(st, id, "bad"),
        }
    }

    fn board_save(&self, st: &mut State, id: u64, code: &str, me: &str, p: &Person, v: &Value) {
        let m = &st.meetings[code];
        let (pages, items, title) = (m.wb_pages.len(), m.whiteboard.len(), m.title.clone());
        if items == 0 {
            return Self::error(st, id, "board.empty");
        }
        let text = json!({ "pages": m.wb_pages, "ops": m.whiteboard }).to_string();
        if text.len() > 50 * 1_048_576 {
            return Self::error(st, id, "board.tooBig");
        }
        let name = match clean(&s(v, "name"), 80) {
            x if x.is_empty() => title,
            x => x,
        };
        // Over one's own board again, or a new one.
        let old = st.boards.iter().position(|x| x.id == s(v, "id") && x.owner == me);
        if old.is_none() && st.boards.iter().filter(|x| x.owner == me).count() >= crate::boards::PER_PERSON {
            return Self::error(st, id, "board.tooMany");
        }
        let now = now_ms();
        let bid = old.map(|i| st.boards[i].id.clone()).unwrap_or_else(crate::media::new_id);
        if crate::store::write(&self.board_path(&bid), &text).is_err() {
            return Self::error(st, id, "files.disk");
        }
        match old {
            Some(i) => {
                let x = &mut st.boards[i];
                (x.name, x.pages, x.items, x.at) = (name.clone(), pages, items, now);
            }
            None => st.boards.push(Board { id: bid.clone(), name: name.clone(), owner: me.to_string(), owner_name: p.name.clone(), pages, items, created_at: now, at: now, shared: b(v, "shared") }),
        }
        self.save_boards(st);
        self.log.info(format!("{} saved the whiteboard \"{name}\"", p.name));
        Self::send(st, id, &json!({ "t": "board", "op": "saved", "id": bid, "name": name }));
    }

    fn board_open(&self, st: &mut State, id: u64, code: &str, me: &str, bid: &str, add: bool) {
        if !st.boards.iter().any(|x| x.id == bid && x.opens(me)) {
            return Self::error(st, id, "board.notFound");
        }
        let content: Value = crate::store::read(&self.board_path(bid)).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
        let (Some(pages), Some(ops)) = (content["pages"].as_array(), content["ops"].as_array()) else { return Self::error(st, id, "board.notFound") };
        let m = st.meetings.get_mut(code).unwrap();
        let (had_ops, had_pages) = if add { (m.whiteboard.len(), m.wb_pages.len()) } else { (0, 0) };
        if had_ops + ops.len() > 20_000 || had_pages + pages.len() > crate::boards::MAX_PAGES {
            return Self::error(st, id, "wb.full");
        }
        if !add {
            m.whiteboard.clear();
            m.wb_pages.clear();
        }
        // New numbers, so nothing meets what is drawn here already.
        let mut first = 0;
        let mut to = std::collections::HashMap::new();
        for p in pages {
            let page = m.item_id();
            if first == 0 {
                first = page;
            }
            to.insert(p[0].as_u64().unwrap_or(1), page);
            m.wb_pages.push((page, clean(p[1].as_str().unwrap_or(""), 60)));
        }
        for o in ops {
            let mut o = o.clone();
            o["id"] = json!(m.item_id());
            o["by"] = json!(0);
            o["page"] = json!(to.get(&o["page"].as_u64().unwrap_or(1)).copied().unwrap_or(first));
            m.whiteboard.push(o);
        }
        let msg = json!({ "t": "wbAll", "ops": m.whiteboard, "page": first, "from": id });
        // The pages first, then what is on them.
        Self::meeting_changed(st, code);
        Self::broadcast(st, code, &msg, |_| true);
    }

    // ───────── surveys

    pub(crate) fn save_surveys(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("surveys.json"), &serde_json::to_string(&st.surveys).unwrap_or_default());
    }

    /// The survey for someone who leaves (None: the meeting has none, or they are one of its hosts).
    pub(crate) fn survey_for(&self, st: &mut State, code: &str, id: u64) -> Option<Value> {
        let m = st.meetings.get_mut(code)?;
        let p = m.people.get(&id)?;
        if m.settings.survey.is_null() || m.settings.e2ee || p.waiting || p.role.is_mod() || p.device == "phone" {
            return None;
        }
        let name = p.name.clone();
        let (form, title) = (m.settings.survey.clone(), m.title.clone());
        if m.survey_run.is_empty() {
            m.survey_run = crate::media::new_id();
            let passes = m.passes.iter().map(|p| p.key.clone()).collect();
            let run = SurveyRun { id: m.survey_run.clone(), code: code.to_string(), title: title.clone(), at: m.started_at, form: form.clone(), host_key: m.host_key.clone(), passes, answers: Vec::new() };
            st.surveys.push(run);
            let mut over = st.surveys.len().saturating_sub(300);
            let holds = &st.holds;
            st.surveys.retain(|r| {
                let goes = over > 0 && !holds.on("meeting", &r.code);
                over -= usize::from(goes);
                !goes
            });
        }
        let ticket = crate::config::new_salt();
        st.survey_tickets.insert(ticket.clone(), (st.meetings[code].survey_run.clone(), name, now_ms()));
        Some(json!({ "t": "survey", "ticket": ticket, "code": code, "title": title, "form": form }))
    }

    /// surveyAnswer {ticket, values, anonymous}
    pub(crate) fn survey_answer(&self, st: &mut State, id: u64, v: &Value) {
        let ticket = s(v, "ticket");
        let Some((run, name, _)) = st.survey_tickets.get(&ticket).cloned() else { return Self::error(st, id, "survey.over") };
        let Some(i) = st.surveys.iter().position(|r| r.id == run) else { return Self::error(st, id, "survey.over") };
        let Some(values) = survey_values(&st.surveys[i].form, v.get("values").unwrap_or(&Value::Null)) else { return Self::error(st, id, "survey.incomplete") };
        let answer = SurveyAnswer { ticket: ticket.clone(), name: if b(v, "anonymous") { String::new() } else { name }, at: now_ms(), values };
        let r = &mut st.surveys[i];
        r.answers.retain(|a| a.ticket != ticket);
        if r.answers.len() >= 5000 {
            return Self::error(st, id, "survey.over");
        }
        r.answers.push(answer);
        self.save_surveys(st);
        Self::send(st, id, &json!({ "t": "surveyThanks" }));
    }

    /// surveyResults {code, hostKey, delete}: for the meeting's hosts.
    pub(crate) fn survey_results(&self, st: &mut State, id: u64, v: &Value) {
        let code = crate::model::normalize_code(&s(v, "code")).unwrap_or_default();
        let key = s(v, "hostKey");
        let mine = Self::opens(st, &code, &key) || Self::owns(st, id, &code) || st.meetings.get(&code).and_then(|m| m.people.get(&id)).is_some_and(|p| p.role.is_mod());
        let del = s(v, "delete");
        if !del.is_empty() {
            if st.holds.on("meeting", &code) {
                return Self::error(st, id, "hold.kept");
            }
            let before = st.surveys.len();
            st.surveys.retain(|r| !(r.id == del && r.code == code && (mine || r.opens(&key))));
            if st.surveys.len() != before {
                self.save_surveys(st);
            }
        }
        let runs: Vec<Value> = st
            .surveys
            .iter()
            .rev()
            .filter(|r| r.code == code && (mine || r.opens(&key)))
            .map(|r| {
                let mut x = r.view();
                x["csv"] = json!(r.csv());
                x
            })
            .collect();
        if runs.is_empty() && !mine && del.is_empty() {
            return Self::error(st, id, "host.only");
        }
        Self::send(st, id, &json!({ "t": "surveyResults", "code": code, "runs": runs }));
    }

    // ───────── questions about the meeting

    /// ask {text, lang}: what was said so far, answered to the one who asks only.
    pub(crate) fn ask(&self, st: &State, cfg: &Config, code: &str, me: &Person, v: &Value) {
        let question = clean(&s(v, "text"), 500);
        if question.is_empty() {
            return;
        }
        let Some(tx) = st.clients.get(&me.id).map(|c| c.tx.clone()) else { return };
        let material = Self::material(&st.meetings[code], Some(me), if s(v, "lang") == "ko" { "ko" } else { "en" });
        let number = n(v, "n");
        let reply = move |text: String, engine: &str, error: Option<String>| {
            let _ = tx.send(json!({ "t": "answer", "n": number, "text": text, "engine": engine, "error": error }).to_string());
        };
        if !crate::ai::configured(cfg) {
            return reply(crate::ai::builtin_answer(&material, &question), "builtin", None);
        }
        let (cfg, log) = (cfg.clone(), self.log.clone());
        std::thread::spawn(move || match crate::ai::ai_answer(&cfg, &material, &question) {
            Ok(text) => reply(text, "ai", None),
            Err(e) => {
                log.warn(format!("AI answer failed: {e}"));
                reply(crate::ai::builtin_answer(&material, &question), "builtin", Some(e));
            }
        });
    }

    // ───────── turning the presenter's slides

    /// slides {op, to}: someone asks the presenter (request), who lets them (grant) or not (deny);
    /// then next and prev go to the presenter's window, which turns the slide; revoke and stop end it.
    pub(crate) fn slides(&self, st: &mut State, code: &str, me: &Person, v: &Value) {
        let (id, to, op) = (me.id, n(v, "to"), s(v, "op"));
        let m = st.meetings.get_mut(code).unwrap();
        let Some(other) = m.people.get(&to).filter(|p| !p.waiting && p.id != id) else { return Self::error(st, id, "rc.gone") };
        let changed = match op.as_str() {
            "request" if other.screen => false,
            "request" => return Self::error(st, id, "slides.noShare"),
            "deny" => false,
            "grant" if me.screen => m.slides.insert((id, to)),
            "revoke" | "stop" => {
                let a = m.slides.remove(&(id, to));
                m.slides.remove(&(to, id)) || a
            }
            "next" | "prev" | "first" | "last" if m.slides.contains(&(to, id)) => false,
            _ => return Self::error(st, id, "slides.notAllowed"),
        };
        Self::send(st, to, &json!({ "t": "slides", "op": op, "from": id, "name": me.name }));
        if changed {
            Self::meeting_changed(st, code);
        }
    }

    // ───────── captions and chapters of a recording

    /// Something happened that a recording's chapter begins with.
    pub(crate) fn chapter(m: &mut Meeting, title: String) {
        let now = now_ms();
        match m.chapters.last_mut() {
            // Two things at once: one chapter.
            Some(l) if now.saturating_sub(l.0) < 3000 => l.1 = title,
            _ => m.chapters.push((now, title)),
        }
        let over = m.chapters.len().saturating_sub(300);
        m.chapters.drain(..over);
    }

    pub(crate) fn cues_of(m: &Meeting, start: u64) -> Cues {
        Cues { start, end: now_ms(), lines: m.transcript.iter().map(|c| (n(c, "at"), s(c, "name"), s(c, "text"))).collect(), chapters: m.chapters.clone() }
    }

    // ───────── signing in: the directory, the second step

    /// The ID and password are right: the code next when the account has a second step, then a session.
    pub(crate) fn password_ok(&self, st: &mut State, id: u64, account: &str, code: &str) {
        let Some(a) = st.accounts.get_mut(account) else { return Self::error(st, id, "account.wrong") };
        if a.disabled {
            return Self::error(st, id, "account.disabled");
        }
        if a.two_factor.on {
            if code.trim().is_empty() {
                return Self::error(st, id, "account.codeNeeded");
            }
            if !a.two_factor.check_any(code, now_ms()) {
                return self.login_failed(st, id, "account.wrongCode");
            }
        }
        let name = if a.login.is_empty() { a.email.clone() } else { a.login.clone() };
        st.clients.get_mut(&id).unwrap().login_fails = (0, 0);
        let device = st.clients[&id].device.clone();
        let token = st.accounts.new_session(account, &device);
        self.log.info(format!("{name} signed in"));
        self.signed_in(st, id, account, Some(token));
    }

    /// Counts a wrong sign-in on this connection (five, and it waits a minute) and says why.
    pub(crate) fn login_failed(&self, st: &mut State, id: u64, why: &str) {
        let now = now_ms();
        if let Some(c) = st.clients.get_mut(&id) {
            let (fails, since) = c.login_fails;
            c.login_fails = if now > since + 60_000 { (1, now) } else { (fails + 1, since) };
        }
        Self::error(st, id, why);
    }

    /// Asks the directory on a thread of its own; the answer goes on as a sign-in.
    pub(crate) fn ldap_sign_in(&self, id: u64, cfg: &Config, login: String, password: String, code: String) {
        let (cfg, weak) = (cfg.clone(), self.this.get().cloned());
        std::thread::spawn(move || {
            let result = crate::ldap::sign_in(&cfg, &login, &password);
            let Some(hub) = weak.as_ref().and_then(|w| w.upgrade()) else { return };
            let mut st = hub.state.lock().unwrap();
            if !st.clients.contains_key(&id) {
                return;
            }
            match result {
                Ok(Some(p)) => match hub.ldap_account(&mut st, &p) {
                    Ok(aid) => hub.password_ok(&mut st, id, &aid, &code),
                    Err(e) => Self::error(&st, id, e),
                },
                Ok(None) => {
                    hub.log.warn(format!("Wrong sign-in for {} (directory)", clean(&login, 120)));
                    hub.login_failed(&mut st, id, "account.wrong");
                }
                Err(e) => {
                    hub.log.warn(format!("The directory could not be asked: {e}"));
                    Self::error(&st, id, "account.directory");
                }
            }
        });
    }

    /// The account of someone the directory knows (made at their first sign-in), in the groups that
    /// follow the directory's.
    fn ldap_account(&self, st: &mut State, p: &crate::ldap::Person) -> Result<String, &'static str> {
        let found = st
            .accounts
            .list
            .iter()
            .find(|a| !a.external.is_empty() && a.external.eq_ignore_ascii_case(&p.dn))
            .or_else(|| st.accounts.by_email(&p.email))
            // (An ID someone keeps with a password of its own here is not taken over.)
            .or_else(|| st.accounts.by_login(&p.login).filter(|a| a.password.is_empty()))
            .map(|a| a.id.clone());
        let id = match found {
            Some(id) => {
                let a = st.accounts.get_mut(&id).unwrap();
                if !p.name.is_empty() {
                    a.name = clean(&p.name, 60);
                }
                a.external.clone_from(&p.dn);
                if !a.password.is_empty() {
                    // Anyone could have signed up with this address before: from now on the
                    // directory alone says who it is.
                    a.password.clear();
                    st.accounts.end_sessions_of(&id, "");
                    self.log.info(format!("The account of {} signs in with the directory from now on", p.email));
                }
                id
            }
            None => {
                let a = st.accounts.provision(&p.login, &p.email, &p.name, &p.dn, None)?;
                self.log.info(format!("Account made for {} from the directory", if a.login.is_empty() { &a.email } else { &a.login }));
                self.event("account.created", json!({ "id": a.id, "login": a.login, "email": a.email, "name": a.name, "sso": true }));
                a.id
            }
        };
        for g in st.accounts.groups.iter_mut().filter(|g| g.follow_ldap) {
            let is = p.groups.iter().any(|x| x.eq_ignore_ascii_case(&g.name));
            let was = g.members.contains(&id);
            if is && !was {
                g.members.push(id.clone());
            } else if !is && was {
                g.members.retain(|m| *m != id);
            }
        }
        self.save_accounts(st);
        Ok(id)
    }

    /// Whether this account should turn its second step on before it makes meetings.
    pub(crate) fn two_factor_missing(cfg: &Config, st: &State, id: u64) -> bool {
        let Some(c) = st.clients.get(&id) else { return false };
        let Some(a) = c.account.as_ref().and_then(|a| st.accounts.get(a)) else { return false };
        !a.two_factor.on && cfg.two_factor != "off" && (cfg.two_factor == "required" || st.accounts.policy(&a.id).two_factor)
    }

    /// account {op: totpStart | totpOn | totpOff | totpCodes}, signed in.
    pub(crate) fn totp_msg(&self, st: &mut State, cfg: &Config, id: u64, aid: &str, op: &str, v: &Value) {
        if cfg.two_factor == "off" && op != "totpOff" {
            return Self::error(st, id, "account.twoFactorOff");
        }
        let Some(a) = st.accounts.get_mut(aid) else { return };
        let who = if a.email.is_empty() { a.login.clone() } else { a.email.clone() };
        match op {
            "totpStart" => {
                if a.two_factor.on {
                    return Self::error(st, id, "account.twoFactorIsOn");
                }
                a.two_factor = crate::totp::TwoFactor::start();
                let secret = a.two_factor.secret.clone();
                self.save_accounts(st);
                Self::send(st, id, &json!({ "t": "account", "op": "totp", "secret": secret, "uri": crate::totp::uri(&secret, &cfg.name, &who) }));
            }
            "totpOn" | "totpCodes" => {
                if op == "totpCodes" && !a.two_factor.on {
                    return Self::error(st, id, "account.twoFactorOff");
                }
                if !a.two_factor.check(&s(v, "code"), now_ms()) {
                    return self.login_failed(st, id, "account.wrongCode");
                }
                a.two_factor.on = true;
                let codes = a.two_factor.new_recovery();
                self.save_accounts(st);
                self.log.info(format!("{who} {}", if op == "totpCodes" { "made new recovery codes" } else { "turned two-step sign-in on" }));
                Self::send(st, id, &json!({ "t": "account", "op": "totpOn", "recovery": codes }));
                self.signed_in(st, id, aid, None);
            }
            _ => {
                if a.two_factor.on && !a.two_factor.check_any(&s(v, "code"), now_ms()) {
                    return self.login_failed(st, id, "account.wrongCode");
                }
                a.two_factor = Default::default();
                self.save_accounts(st);
                self.log.info(format!("{who} turned two-step sign-in off"));
                Self::send(st, id, &json!({ "t": "account", "op": "totpOff" }));
                self.signed_in(st, id, aid, None);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn survey_answers_are_checked_and_listed() {
        let form = crate::model::survey_form(&json!({ "title": "", "questions": [
            { "kind": "choice", "text": "Again?", "options": ["Yes", "No"], "required": true }, { "kind": "multi", "text": "Liked", "options": ["a", "b", "c"] },
            { "kind": "rating", "text": "Stars" }, { "kind": "text", "text": "More, please" } ] })).unwrap();
        assert!(survey_values(&form, &json!({ "3": 5 })).is_none(), "the first one needs an answer");
        let v = survey_values(&form, &json!({ "1": [1, 0], "2": [2, 2, 0, 9], "3": 9, "4": " good " })).unwrap();
        assert_eq!(Value::Object(v.clone()), json!({ "1": [0], "2": [0, 2], "4": "good" }));
        let r = SurveyRun { form, host_key: "k".into(), answers: vec![SurveyAnswer { name: "Kim".into(), values: v, ..SurveyAnswer::default() }], ..SurveyRun::default() };
        assert_eq!(r.csv(), "name,time,Again?,Liked,Stars,\"More, please\"\nKim,1970-01-01T00:00:00Z,Yes,a; c,,good\n");
        assert!(r.opens("k") && !r.opens("") && !r.opens("x"));
        assert!(!r.view().to_string().contains("ticket"));
    }
}
