//! Team chat outside meetings: channels (open to everyone on the server, or private to their
//! members) and direct messages between two people, kept in teamchat.json; the directory of people
//! who used the server (contacts), with presence (online, in a meeting, busy, away, do not disturb).
//!
//! A person is known by a key: from the single sign-on identity when signed in, otherwise from a
//! secret their window made once and keeps (only a hash of it is the key, so nobody else can speak
//! as them). The meeting connection carries it all as `team` messages.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// Messages kept per channel (the oldest go).
pub const KEEP: usize = 2000;
/// Messages sent when a channel opens (older ones on request).
pub const PAGE: usize = 100;
pub const STATUSES: [&str; 4] = ["available", "busy", "away", "dnd"];

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub key: String,
    pub name: String,
    #[serde(default)]
    pub email: String,
    pub last_seen: u64,
    /// What the person set: available, busy, away, dnd.
    #[serde(default)]
    pub status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: u64,
    pub from: String,
    pub name: String,
    pub text: String,
    pub at: u64,
    /// When it was changed last (0: never).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub edited: u64,
    /// Taken back by its writer: the text, the file and the reactions are gone, its place stays.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub deleted: bool,
    /// The message this one answers (0: none): it shows in that message's thread.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub thread: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<TeamFile>,
    /// Who reacted, by emoji.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub reactions: BTreeMap<String, BTreeSet<String>>,
}

/// A file of a team message: its bytes are in the data folder's teamfiles/<id>.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TeamFile {
    pub id: String,
    pub name: String,
    pub size: u64,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

/// The reactions a message takes (the meeting chat's).
pub const EMOJI: [&str; 8] = ["👍", "❤️", "😂", "😮", "👏", "🎉", "🙏", "👀"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: u64,
    pub name: String,
    /// "channel" or "dm".
    pub kind: String,
    /// Anyone on the server may read and join (channels only).
    pub public: bool,
    pub members: BTreeSet<String>,
    pub created_by: String,
    pub created_at: u64,
    pub messages: Vec<Message>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub users: BTreeMap<String, User>,
    pub channels: Vec<Channel>,
    pub next: u64,
    /// Files whose message is gone: the hub deletes them.
    #[serde(skip)]
    pub gone: Vec<String>,
    /// What a hold keeps (retention.rs): nothing of it is changed or deleted.
    #[serde(skip)]
    pub held_all: bool,
    #[serde(skip)]
    pub held_people: BTreeSet<String>,
    #[serde(skip)]
    pub held_channels: BTreeSet<u64>,
}

/// The key of a window's person: from the identity the provider gave, or from the window's secret.
pub fn key_of(sso_email: Option<&str>, secret: &str) -> Option<String> {
    let (prefix, base) = match sso_email {
        Some(e) if !e.is_empty() => ("s", format!("sso:{}", e.to_lowercase())),
        _ if secret.len() >= 16 => ("u", format!("secret:{secret}")),
        _ => return None,
    };
    let d = Sha256::digest(base.as_bytes());
    Some(format!("{prefix}{}", d.iter().take(10).map(|b| format!("{b:02x}")).collect::<String>()))
}

impl Team {
    pub fn load(path: &std::path::Path) -> Team {
        crate::store::load(path)
    }

    pub fn save(&self, path: &std::path::Path) {
        let _ = crate::store::write(path, &serde_json::to_string(self).unwrap_or_default());
    }

    fn next_id(&mut self) -> u64 {
        self.next += 1;
        self.next
    }

    /// Whether a hold keeps this message.
    pub fn held(&self, channel: u64, from: &str) -> bool {
        self.held_all || self.held_channels.contains(&channel) || self.held_people.contains(from)
    }

    /// The messages the rules delete: (channel, message). A thread goes as a whole, once its last
    /// answer is old enough too and nothing in it is held.
    pub fn due(&self, before: u64) -> BTreeSet<(u64, u64)> {
        let mut out = BTreeSet::new();
        for ch in &self.channels {
            let mut stays: BTreeSet<u64> = BTreeSet::new();
            for m in &ch.messages {
                if m.at >= before || self.held(ch.id, &m.from) {
                    stays.insert(if m.thread == 0 { m.id } else { m.thread });
                }
            }
            out.extend(ch.messages.iter().filter(|m| !stays.contains(if m.thread == 0 { &m.id } else { &m.thread })).map(|m| (ch.id, m.id)));
        }
        out
    }

    /// Deletes them (their files are in `gone` then).
    pub fn expire(&mut self, before: u64) {
        let due = self.due(before);
        for ch in &mut self.channels {
            let id = ch.id;
            for m in ch.messages.iter().filter(|m| due.contains(&(id, m.id))) {
                self.gone.extend(m.file.as_ref().map(|f| f.id.clone()));
            }
            ch.messages.retain(|m| !due.contains(&(id, m.id)));
        }
    }

    pub fn may_read(&self, ch: &Channel, key: &str) -> bool {
        ch.members.contains(key) || (ch.kind == "channel" && ch.public)
    }

    pub fn channel(&self, id: u64) -> Option<&Channel> {
        self.channels.iter().find(|c| c.id == id)
    }

    /// A channel as a window sees it: no messages, the last one and how many.
    pub fn view(ch: &Channel) -> Value {
        json!({
            "id": ch.id, "name": ch.name, "kind": ch.kind, "public": ch.public, "members": ch.members,
            "createdBy": ch.created_by, "last": ch.messages.iter().rev().find(|m| !m.deleted), "count": ch.messages.len(),
        })
    }

    /// A message as the windows get it: with the number of answers in its thread.
    pub fn message_view(ch: &Channel, m: &Message) -> Value {
        let mut v = serde_json::to_value(m).unwrap_or_default();
        if m.thread == 0 {
            let answers = ch.messages.iter().filter(|x| x.thread == m.id && !x.deleted);
            let (n, last) = answers.fold((0u64, 0u64), |(n, _), x| (n + 1, x.at));
            if n > 0 {
                v["replies"] = json!(n);
                v["lastReply"] = json!(last);
            }
        }
        v
    }

    /// The channels a person sees: theirs and the public ones.
    pub fn visible(&self, key: &str) -> Vec<Value> {
        self.channels.iter().filter(|c| self.may_read(c, key)).map(Team::view).collect()
    }

    pub fn create_channel(&mut self, by: &str, name: &str, public: bool, members: &[String], now: u64) -> u64 {
        let id = self.next_id();
        let mut set: BTreeSet<String> = members.iter().filter(|k| self.users.contains_key(*k)).cloned().collect();
        set.insert(by.to_string());
        self.channels.push(Channel { id, name: name.to_string(), kind: "channel".into(), public, members: set, created_by: by.to_string(), created_at: now, messages: Vec::new() });
        id
    }

    /// The direct conversation of two people (made the first time).
    pub fn dm(&mut self, a: &str, b: &str, now: u64) -> Option<u64> {
        if a == b || !self.users.contains_key(b) {
            return None;
        }
        if let Some(c) = self.channels.iter().find(|c| c.kind == "dm" && c.members.contains(a) && c.members.contains(b)) {
            return Some(c.id);
        }
        let id = self.next_id();
        self.channels.push(Channel { id, name: String::new(), kind: "dm".into(), public: false, members: [a.to_string(), b.to_string()].into(), created_by: a.to_string(), created_at: now, messages: Vec::new() });
        Some(id)
    }

    /// Posts a message; a public channel takes in whoever writes in it. None: not allowed.
    pub fn post(&mut self, channel: u64, from: &str, text: &str, now: u64) -> Option<Message> {
        self.post_with(channel, from, text, None, 0, now)
    }

    /// The same, with a file and as an answer in a thread (`thread`: the message it answers).
    pub fn post_with(&mut self, channel: u64, from: &str, text: &str, file: Option<TeamFile>, thread: u64, now: u64) -> Option<Message> {
        let name = self.users.get(from)?.name.clone();
        let id = self.next_id();
        let held_all = self.held_all || self.held_channels.contains(&channel);
        let ch = self.channels.iter_mut().find(|c| c.id == channel)?;
        if !ch.members.contains(from) {
            if ch.kind == "channel" && ch.public {
                ch.members.insert(from.to_string());
            } else {
                return None;
            }
        }
        // An answer to an answer goes in the same thread; the thread's first message must be there.
        let thread = match ch.messages.iter().find(|m| m.id == thread) {
            Some(m) if m.thread != 0 => m.thread,
            Some(m) => m.id,
            None => 0,
        };
        let m = Message { id, from: from.to_string(), name, text: text.to_string(), at: now, edited: 0, deleted: false, thread, file, reactions: BTreeMap::new() };
        ch.messages.push(m.clone());
        if ch.messages.len() > KEEP && !held_all {
            // The oldest go, but for those a hold keeps.
            let mut cut = ch.messages.len() - KEEP;
            let (held, gone) = (&self.held_people, &mut self.gone);
            ch.messages.retain(|old| {
                if cut == 0 || held.contains(&old.from) {
                    return true;
                }
                cut -= 1;
                gone.extend(old.file.as_ref().map(|f| f.id.clone()));
                false
            });
        }
        Some(m)
    }

    fn message_mut(&mut self, channel: u64, id: u64) -> Option<&mut Message> {
        self.channels.iter_mut().find(|c| c.id == channel)?.messages.iter_mut().find(|m| m.id == id && !m.deleted)
    }

    /// The writer's new words for a message.
    pub fn edit(&mut self, channel: u64, id: u64, who: &str, text: &str, now: u64) -> Result<(), &'static str> {
        if self.held(channel, who) {
            return Err("hold.kept");
        }
        let m = self.message_mut(channel, id).ok_or("chat.noMessage")?;
        if m.from != who {
            return Err("chat.notYours");
        }
        m.text = text.to_string();
        m.edited = now;
        Ok(())
    }

    /// Takes a message back: its writer, or whoever made the channel.
    pub fn delete(&mut self, channel: u64, id: u64, who: &str) -> Result<(), &'static str> {
        let maker = self.channel(channel).is_some_and(|c| c.kind == "channel" && c.created_by == who);
        let m = self.message_mut(channel, id).ok_or("chat.noMessage")?;
        if m.from != who && !maker {
            return Err("chat.notYours");
        }
        let from = m.from.clone();
        if self.held(channel, &from) {
            return Err("hold.kept");
        }
        let m = self.message_mut(channel, id).ok_or("chat.noMessage")?;
        m.deleted = true;
        m.text.clear();
        m.reactions.clear();
        let file = m.file.take();
        self.gone.extend(file.map(|f| f.id));
        Ok(())
    }

    /// A reaction on (or off, when it was there).
    pub fn react(&mut self, channel: u64, id: u64, who: &str, emoji: &str) -> Result<(), &'static str> {
        if !EMOJI.contains(&emoji) {
            return Err("bad");
        }
        let m = self.message_mut(channel, id).ok_or("chat.noMessage")?;
        let set = m.reactions.entry(emoji.to_string()).or_default();
        if !set.remove(who) {
            set.insert(who.to_string());
        }
        m.reactions.retain(|_, s| !s.is_empty());
        Ok(())
    }

    /// The message a file belongs to, when this person may read it.
    pub fn file(&self, key: &str, id: &str) -> Option<TeamFile> {
        self.channels.iter().filter(|c| self.may_read(c, key)).flat_map(|c| c.messages.iter()).filter_map(|m| m.file.as_ref()).find(|f| f.id == id).cloned()
    }

    /// The ids of every file a message still names.
    pub fn file_ids(&self) -> BTreeSet<String> {
        self.channels.iter().flat_map(|c| c.messages.iter()).filter_map(|m| m.file.as_ref().map(|f| f.id.clone())).collect()
    }

    /// Messages before `before` (0: the latest), oldest first; the answers are in their threads.
    pub fn history(&self, channel: u64, before: u64) -> Vec<Message> {
        let Some(ch) = self.channel(channel) else { return Vec::new() };
        let list: Vec<&Message> = ch.messages.iter().filter(|m| m.thread == 0 && (before == 0 || m.id < before)).collect();
        list[list.len().saturating_sub(PAGE)..].iter().map(|m| (*m).clone()).collect()
    }

    /// A thread: the message it began with, then the answers.
    pub fn thread(&self, channel: u64, root: u64) -> Vec<Message> {
        let Some(ch) = self.channel(channel) else { return Vec::new() };
        ch.messages.iter().filter(|m| m.id == root || m.thread == root).cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn team() -> Team {
        let mut t = Team::default();
        for (k, n) in [("ua", "Ann"), ("ub", "Ben"), ("uc", "Cy")] {
            t.users.insert(k.into(), User { key: k.into(), name: n.into(), ..User::default() });
        }
        t
    }

    #[test]
    fn old_messages_go_with_their_thread_but_held_ones_stay() {
        let mut t = team();
        let c = t.create_channel("ua", "x", true, &["ub".into()], 1);
        let d = t.create_channel("ua", "y", true, &["ub".into()], 1);
        let file = TeamFile { id: "f1".into(), name: "a".into(), size: 1 };
        let old = t.post_with(c, "ua", "old", Some(file), 0, 10).unwrap().id;
        t.post_with(c, "ub", "late answer", None, old, 90).unwrap();
        let plain = t.post(c, "ub", "old too", 20).unwrap().id;
        let other = t.post(d, "ua", "elsewhere", 20).unwrap().id;
        assert_eq!(t.due(50), [(c, plain), (d, other)].into(), "a thread still answered stays");
        assert!(t.due(0).is_empty(), "for ever");
        t.held_channels.insert(d);
        assert_eq!(t.delete(d, other, "ua"), Err("hold.kept"));
        assert_eq!(t.edit(d, other, "ua", "changed", 99), Err("hold.kept"));
        t.held_people.insert("ub".into());
        assert!(t.due(100).is_empty(), "the thread has an answer of someone held");
        t.held_people.clear();
        t.expire(100);
        assert!(t.channel(c).unwrap().messages.is_empty());
        assert_eq!((t.gone.as_slice(), t.channel(d).unwrap().messages.len()), (["f1".to_string()].as_slice(), 1));
        for i in 0..KEEP + 5 {
            t.post(d, "ua", "m", 200 + i as u64).unwrap();
        }
        assert_eq!(t.channel(d).unwrap().messages.len(), KEEP + 6, "no limit for a held channel");
    }

    #[test]
    fn keys_come_from_the_identity_or_a_long_secret() {
        let a = key_of(None, "0123456789abcdef0123").unwrap();
        assert!(a.starts_with('u') && a.len() == 21);
        assert_eq!(key_of(None, "0123456789abcdef0123"), Some(a.clone()), "the same secret, the same person");
        assert_eq!(key_of(None, "short"), None);
        let s = key_of(Some("Sun@Corp.example"), "").unwrap();
        assert_eq!(key_of(Some("sun@corp.example"), "anything-at-all-here"), Some(s.clone()));
        assert!(s.starts_with('s') && s != a);
    }

    #[test]
    fn channels_dms_and_who_may_read() {
        let mut t = team();
        let open = t.create_channel("ua", "general", true, &[], 1);
        let closed = t.create_channel("ua", "plans", false, &["ub".into(), "nobody".into()], 1);
        assert_eq!(t.channel(closed).unwrap().members.len(), 2, "only known people are members");
        assert!(t.post(closed, "uc", "hi", 2).is_none(), "not a member of a private channel");
        assert!(t.post(open, "uc", "hi all", 2).is_some(), "a public channel takes anyone in");
        assert!(t.channel(open).unwrap().members.contains("uc"));
        assert_eq!(t.visible("uc").len(), 1);
        let d = t.dm("ua", "ub", 3).unwrap();
        assert_eq!(t.dm("ub", "ua", 4), Some(d), "one conversation for two people");
        assert_eq!(t.dm("ua", "ua", 4), None);
        assert!(t.post(d, "uc", "sneak", 5).is_none());
        assert!(!t.may_read(t.channel(d).unwrap(), "uc"));
        for i in 0..150 {
            t.post(d, "ua", &format!("m{i}"), 10 + i);
        }
        let last = t.history(d, 0);
        assert_eq!(last.len(), PAGE);
        assert_eq!(last.last().unwrap().text, "m149");
        let older = t.history(d, last[0].id);
        assert_eq!(older.len(), 50);
        assert_eq!(older[0].text, "m0");
    }

    #[test]
    fn threads_edits_reactions_and_files() {
        let mut t = team();
        let c = t.create_channel("ua", "general", false, &["ub".into()], 1);
        let f = TeamFile { id: "f1".into(), name: "plan.pdf".into(), size: 9 };
        let root = t.post_with(c, "ub", "see", Some(f.clone()), 0, 2).unwrap().id;
        let a = t.post_with(c, "ua", "good", None, root, 3).unwrap();
        assert_eq!(a.thread, root);
        assert_eq!(t.post_with(c, "ub", "thanks", None, a.id, 4).unwrap().thread, root, "an answer to an answer is in the same thread");
        assert_eq!(t.post_with(c, "ub", "x", None, 999, 5).unwrap().thread, 0, "no such message: an ordinary one");
        assert_eq!(t.history(c, 0).len(), 2, "answers are not in the channel's own list");
        assert_eq!(t.thread(c, root).len(), 3);
        let ch = t.channel(c).unwrap();
        assert_eq!(Team::message_view(ch, &ch.messages[0])["replies"], 2);
        assert_eq!(t.edit(c, root, "ua", "no", 6), Err("chat.notYours"));
        t.edit(c, root, "ub", "see this", 6).unwrap();
        t.react(c, root, "ua", "👍").unwrap();
        t.react(c, root, "ub", "👍").unwrap();
        t.react(c, root, "ua", "👍").unwrap();
        assert_eq!(t.react(c, root, "ua", "x"), Err("bad"));
        let m = &t.channel(c).unwrap().messages[0];
        assert_eq!((m.text.as_str(), m.edited, m.reactions["👍"].len()), ("see this", 6, 1));
        assert_eq!(t.file("ua", "f1"), Some(f));
        assert_eq!(t.file("uc", "f1"), None, "not a member: no file");
        assert_eq!(t.delete(c, a.id, "ub"), Err("chat.notYours"));
        t.delete(c, root, "ua").unwrap();
        assert_eq!(t.gone, ["f1"], "the maker of the channel takes it back, and its file goes");
        assert_eq!(t.delete(c, root, "ua"), Err("chat.noMessage"));
        let m = &t.channel(c).unwrap().messages[0];
        assert!(m.deleted && m.text.is_empty() && m.file.is_none());
    }
}
