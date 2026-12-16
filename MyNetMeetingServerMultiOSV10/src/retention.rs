//! How long the server keeps what people leave on it, and what must stay whatever the rules say.
//!
//! Rules (the settings keep…Days; 0: for ever) delete cloud recordings, team chat, meeting records,
//! surveys and clips once they are old enough. A hold (holds.json) keeps a person's, a channel's, a
//! meeting's … things: no rule deletes them, nor does anyone by hand, until the hold is lifted.
//! What the rules deleted, and who made or lifted a hold, is in retention.json.

use crate::config::{now_ms, Config};
use crate::hub::{Hub, State};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub const KINDS: [&str; 7] = ["all", "person", "channel", "meeting", "recording", "clip", "doc"];
const DAY: u64 = 86_400_000;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hold {
    pub id: String,
    pub kind: String,
    /// The person's key, the channel's number, the meeting's code, the recording's, clip's or document's id ("all": empty).
    pub target: String,
    /// What it was called when it was held.
    pub name: String,
    pub reason: String,
    pub by: String,
    pub at: u64,
}

/// A line of the record: what was deleted or held, how much, and by whom ("": the rules).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    pub at: u64,
    pub what: String,
    pub count: usize,
    pub by: String,
    pub name: String,
}

#[derive(Clone, Debug, Default)]
pub struct Holds(pub Vec<Hold>);

impl Holds {
    pub fn all(&self) -> bool {
        self.0.iter().any(|h| h.kind == "all")
    }
    pub fn on(&self, kind: &str, target: &str) -> bool {
        self.0.iter().any(|h| h.kind == "all" || (h.kind == kind && h.target == target))
    }
    pub fn recording(&self, r: &crate::media::Recording) -> bool {
        self.on("recording", &r.id) || self.on("meeting", &r.code)
    }
    pub fn clip(&self, c: &crate::clips::Clip) -> bool {
        self.on("clip", &c.id) || self.on("person", &c.owner)
    }
    pub fn doc(&self, d: &crate::docs::Doc) -> bool {
        self.on("doc", &d.id) || self.on("person", &d.owner)
    }
    pub fn targets(&self, kind: &str) -> BTreeSet<String> {
        self.0.iter().filter(|h| h.kind == kind).map(|h| h.target.clone()).collect()
    }
}

/// How much the rules would delete now.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Due {
    pub recordings: usize,
    pub messages: usize,
    pub history: usize,
    pub surveys: usize,
    pub clips: usize,
}

/// Everything older than this goes (0 days: nothing does).
fn limit(days: u64, now: u64) -> u64 {
    if days == 0 { 0 } else { now.saturating_sub(days * DAY) }
}

impl Hub {
    fn save_holds(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("holds.json"), &serde_json::to_string(&st.holds.0).unwrap_or_default());
    }

    pub(crate) fn save_retention(&self, st: &State) {
        self.save_holds(st);
        let _ = crate::store::write(&self.data_dir.join("retention.json"), &serde_json::to_string(&st.retention_log).unwrap_or_default());
    }

    fn note(&self, st: &mut State, what: &str, count: usize, by: &str, name: &str) {
        st.retention_log.push(Entry { at: now_ms(), what: what.into(), count, by: by.into(), name: name.into() });
        let over = st.retention_log.len().saturating_sub(500);
        st.retention_log.drain(..over);
        let who = if by.is_empty() { "The retention rules" } else { by };
        self.log.info(format!("{who}: {what} {count} {name}").trim_end().to_string());
    }

    /// The holds that team chat must mind by itself (teamchat.rs).
    pub(crate) fn mind_holds(st: &mut State) {
        st.team.held_all = st.holds.all();
        st.team.held_people = st.holds.targets("person");
        st.team.held_channels = st.holds.targets("channel").iter().filter_map(|c| c.parse().ok()).collect();
    }

    /// What the rules would delete now, with these settings.
    pub(crate) fn due(&self, st: &State, cfg: &Config) -> Due {
        let now = now_ms();
        let media = self.media.lock().unwrap();
        Due {
            recordings: media.due(cfg.keep_recordings_days, &st.holds).len(),
            messages: st.team.due(limit(cfg.keep_team_chat_days, now)).len(),
            history: st.history.iter().filter(|f| f.ended_at < limit(cfg.keep_history_days, now) && !st.holds.on("meeting", &f.code)).count(),
            surveys: st.surveys.iter().filter(|r| r.at < limit(cfg.keep_surveys_days, now) && !st.holds.on("meeting", &r.code)).count(),
            clips: st.clips.iter().filter(|c| c.at < limit(cfg.keep_clips_days, now) && !st.holds.clip(c)).count(),
        }
    }

    /// Deletes what is old enough. Once a minute.
    pub(crate) fn retain(&self, st: &mut State, cfg: &Config) {
        let due = self.due(st, cfg);
        if due == Due::default() {
            return;
        }
        let now = now_ms();
        if due.recordings > 0 {
            self.media.lock().unwrap().expire(cfg.keep_recordings_days, &st.holds);
            self.note(st, "recordings", due.recordings, "", "");
        }
        if due.messages > 0 {
            st.team.expire(limit(cfg.keep_team_chat_days, now));
            self.save_team(st);
            self.drop_team_files(st);
            self.note(st, "messages", due.messages, "", "");
            // The windows read team chat again: what they show is gone.
            for c in st.clients.values() {
                if let Some(key) = &c.team_key {
                    Self::send(st, c.id, &json!({ "t": "team", "op": "expired", "channels": st.team.visible(key) }));
                }
            }
        }
        if due.history > 0 {
            let old = limit(cfg.keep_history_days, now);
            let holds = st.holds.clone();
            st.history.retain(|f| f.ended_at >= old || holds.on("meeting", &f.code));
            self.save_history(st);
            self.note(st, "history", due.history, "", "");
        }
        if due.surveys > 0 {
            let old = limit(cfg.keep_surveys_days, now);
            let holds = st.holds.clone();
            st.surveys.retain(|r| r.at >= old || holds.on("meeting", &r.code));
            self.save_surveys(st);
            self.note(st, "surveys", due.surveys, "", "");
        }
        if due.clips > 0 {
            let old = limit(cfg.keep_clips_days, now);
            let gone: Vec<String> = st.clips.iter().filter(|c| c.at < old && !st.holds.clip(c)).map(|c| c.id.clone()).collect();
            for id in gone {
                self.clip_remove(st, &id);
            }
            self.note(st, "clips", due.clips, "", "");
        }
        self.save_retention(st);
    }

    // ───────── for the admin console

    pub(crate) fn retention_view(&self, args: &Value) -> Value {
        let mut cfg = self.cfg();
        // The days as typed (not yet applied) may be tried.
        cfg.apply(args);
        let st = self.state.lock().unwrap();
        let due = self.due(&st, &cfg);
        let media = self.media.lock().unwrap();
        let messages = st.team.channels.iter().map(|c| c.messages.len()).sum::<usize>();
        let holds: Vec<Value> = st.holds.0.iter().rev().map(|h| json!(h)).collect();
        json!({
            "holds": holds,
            "log": st.retention_log.iter().rev().take(200).collect::<Vec<_>>(),
            "due": { "recordings": due.recordings, "messages": due.messages, "history": due.history, "surveys": due.surveys, "clips": due.clips },
            "kept": { "recordings": media.recordings.len(), "messages": messages, "history": st.history.len(), "surveys": st.surveys.len(), "clips": st.clips.len() },
        })
    }

    /// What a hold may be put on: people, channels, meetings, recordings, clips, documents.
    pub(crate) fn hold_targets(&self) -> Value {
        let st = self.state.lock().unwrap();
        let mut codes: Vec<(String, String)> = st.history.iter().rev().map(|f| (f.code.clone(), f.title.clone())).collect();
        codes.extend(st.meetings.values().map(|m| (m.code.clone(), m.title.clone())));
        let media = self.media.lock().unwrap();
        codes.extend(media.recordings.iter().map(|r| (r.code.clone(), r.title.clone())));
        let mut seen = BTreeSet::new();
        codes.retain(|(c, _)| seen.insert(c.clone()));
        let one = |id: &str, name: String| json!({ "id": id, "name": name });
        let channel = |c: &crate::teamchat::Channel| {
            if c.kind == "dm" { c.members.iter().filter_map(|k| st.team.users.get(k)).map(|u| u.name.clone()).collect::<Vec<_>>().join(" · ") } else { format!("#{}", c.name) }
        };
        json!({
            "person": st.team.users.values().map(|u| one(&u.key, if u.email.is_empty() { u.name.clone() } else { format!("{} ({})", u.name, u.email) })).collect::<Vec<_>>(),
            "channel": st.team.channels.iter().map(|c| one(&c.id.to_string(), channel(c))).collect::<Vec<_>>(),
            "meeting": codes.iter().map(|(c, t)| one(c, format!("{t} ({c})"))).collect::<Vec<_>>(),
            "recording": media.recordings.iter().rev().map(|r| one(&r.id, format!("{} · {}", r.title, crate::model::iso(r.started_at)))).collect::<Vec<_>>(),
            "clip": st.clips.iter().rev().map(|c| one(&c.id, format!("{} · {}", c.title, c.owner_name))).collect::<Vec<_>>(),
            "doc": st.docs.iter().map(|d| one(&d.id, format!("{} · {}", d.title, d.owner_name))).collect::<Vec<_>>(),
        })
    }

    pub(crate) fn add_hold(&self, args: &Value, who: &str) -> Result<Value, String> {
        let text = |k: &str, max: usize| crate::hub::clean(&crate::hub::s(args, k), max);
        let (kind, target, reason) = (text("kind", 20), text("target", 80), text("reason", 300));
        if !KINDS.contains(&kind.as_str()) {
            return Err("bad".into());
        }
        let name = if kind == "all" {
            String::new()
        } else {
            let all = self.hold_targets();
            let found = all[&kind].as_array().and_then(|l| l.iter().find(|x| x["id"] == target.as_str())).and_then(|x| x["name"].as_str()).map(String::from);
            found.ok_or("hold.noTarget")?
        };
        let mut st = self.state.lock().unwrap();
        if st.holds.0.iter().any(|h| h.kind == kind && h.target == target) {
            return Err("hold.exists".into());
        }
        let hold = Hold { id: crate::media::new_id(), kind, target, name: name.clone(), reason, by: who.into(), at: now_ms() };
        let view = json!(hold);
        st.holds.0.push(hold);
        Self::mind_holds(&mut st);
        self.note(&mut st, "holdAdded", 1, who, &name);
        self.save_retention(&st);
        Ok(view)
    }

    pub(crate) fn lift_hold(&self, id: &str, who: &str) -> Result<Value, String> {
        let mut st = self.state.lock().unwrap();
        let i = st.holds.0.iter().position(|h| h.id == id).ok_or("hold.notFound")?;
        let h = st.holds.0.remove(i);
        Self::mind_holds(&mut st);
        self.note(&mut st, "holdLifted", 1, who, &h.name);
        self.save_retention(&st);
        Ok(json!(true))
    }
}
