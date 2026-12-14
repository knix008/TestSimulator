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
}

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
        std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &std::path::Path) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, serde_json::to_string(self).unwrap_or_default());
    }

    fn next_id(&mut self) -> u64 {
        self.next += 1;
        self.next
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
            "createdBy": ch.created_by, "last": ch.messages.last(), "count": ch.messages.len(),
        })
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
        let name = self.users.get(from)?.name.clone();
        let id = self.next_id();
        let ch = self.channels.iter_mut().find(|c| c.id == channel)?;
        if !ch.members.contains(from) {
            if ch.kind == "channel" && ch.public {
                ch.members.insert(from.to_string());
            } else {
                return None;
            }
        }
        let m = Message { id, from: from.to_string(), name, text: text.to_string(), at: now };
        ch.messages.push(m.clone());
        if ch.messages.len() > KEEP {
            let cut = ch.messages.len() - KEEP;
            ch.messages.drain(..cut);
        }
        Some(m)
    }

    /// Messages before `before` (0: the latest), oldest first.
    pub fn history(&self, channel: u64, before: u64) -> Vec<Message> {
        let Some(ch) = self.channel(channel) else { return Vec::new() };
        let list: Vec<&Message> = ch.messages.iter().filter(|m| before == 0 || m.id < before).collect();
        list[list.len().saturating_sub(PAGE)..].iter().map(|m| (*m).clone()).collect()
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
}
