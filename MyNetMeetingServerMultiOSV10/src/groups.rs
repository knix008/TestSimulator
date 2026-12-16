//! Groups of accounts and what their meetings may do: meeting settings the group fixes (no host can
//! change them), features it turns off, and limits. The console makes them, or the organization's
//! directory does over SCIM (scim.rs). Someone in several groups gets the strictest of them.

use crate::model::Settings;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Policy {
    /// Meeting settings fixed for the group's meetings: key → value (as `host set`).
    pub settings: Map<String, Value>,
    pub create: bool,
    pub cloud_record: bool,
    pub server_record: bool,
    pub live: bool,
    pub dial_out: bool,
    /// Recording clips (clips.rs) and writing documents (docs.rs).
    pub clips: bool,
    pub docs: bool,
    /// 0: only the server's own limit.
    pub max_people: u64,
    pub max_minutes: u64,
    /// Two-step sign-in is needed whatever the server's own setting says.
    pub two_factor: bool,
}

impl Default for Policy {
    fn default() -> Self {
        Policy { settings: Map::new(), create: true, cloud_record: true, server_record: true, live: true, dial_out: true, clips: true, docs: true, max_people: 0, max_minutes: 0, two_factor: false }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Group {
    pub id: String,
    pub name: String,
    /// Account ids.
    pub members: Vec<String>,
    pub policy: Policy,
    /// The directory's own id of it (SCIM).
    pub external: String,
    /// Its members are those of the LDAP directory's group of the same name (as they sign in).
    pub follow_ldap: bool,
}

fn strictest(a: u64, b: u64) -> u64 {
    match (a, b) {
        (0, x) | (x, 0) => x,
        (a, b) => a.min(b),
    }
}

impl Policy {
    /// From the console or the API: only settings a meeting has, with values they take.
    pub fn from_value(v: &Value) -> Policy {
        let mut p: Policy = serde_json::from_value(v.clone()).unwrap_or_default();
        let mut try_on = Settings::default();
        p.settings.retain(|k, x| !matches!(k.as_str(), "e2ee" | "webinar" | "practice" | "survey" | "altHosts" | "waitingMessage") && try_on.set(k, x));
        p.max_people = p.max_people.min(crate::model::MAX_PEOPLE);
        p.max_minutes = p.max_minutes.min(24 * 60);
        p
    }

    pub fn join(mut self, other: &Policy) -> Policy {
        for (k, v) in &other.settings {
            self.settings.entry(k.clone()).or_insert_with(|| v.clone());
        }
        self.create &= other.create;
        self.cloud_record &= other.cloud_record;
        self.server_record &= other.server_record;
        self.live &= other.live;
        self.dial_out &= other.dial_out;
        self.clips &= other.clips;
        self.docs &= other.docs;
        self.two_factor |= other.two_factor;
        self.max_people = strictest(self.max_people, other.max_people);
        self.max_minutes = strictest(self.max_minutes, other.max_minutes);
        self
    }

    /// Puts the fixed settings into a meeting's settings.
    pub fn fix(&self, s: &mut Settings) {
        for (k, v) in &self.settings {
            s.set(k, v);
        }
    }
}

/// The policy of an account: its groups' together.
pub fn policy_of(groups: &[Group], account: &str) -> Policy {
    groups.iter().filter(|g| g.members.iter().any(|m| m == account)).fold(Policy::default(), |p, g| p.join(&g.policy))
}

impl Group {
    pub fn view(&self) -> Value {
        json!({ "id": self.id, "name": self.name, "members": self.members, "policy": self.policy, "external": !self.external.is_empty(), "followLdap": self.follow_ldap })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_strictest_of_several_groups() {
        let a = Policy::from_value(&json!({ "settings": { "waitingRoom": true, "chat": "hosts", "nothing": 1, "chat2": "x", "e2ee": true }, "live": false, "maxMinutes": 60 }));
        assert_eq!(a.settings.len(), 2, "only settings a meeting has: {:?}", a.settings);
        let b = Policy::from_value(&json!({ "settings": { "chat": "none", "share": "hosts" }, "maxMinutes": 40, "maxPeople": 99999, "twoFactor": true }));
        let groups = [
            Group { id: "1".into(), members: vec!["x".into(), "y".into()], policy: a, ..Group::default() },
            Group { id: "2".into(), members: vec!["x".into()], policy: b, ..Group::default() },
        ];
        let p = policy_of(&groups, "x");
        assert_eq!((p.max_minutes, p.max_people, p.live, p.create, p.two_factor), (40, crate::model::MAX_PEOPLE, false, true, true));
        let mut s = Settings::default();
        p.fix(&mut s);
        assert!(s.waiting_room && s.chat == "hosts" && s.share == "hosts", "the first group's value stands");
        assert_eq!(policy_of(&groups, "z"), Policy::default());
    }
}
