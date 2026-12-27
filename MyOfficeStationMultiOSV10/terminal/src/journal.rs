//! What a terminal writes down of its own doing: visits, what its administrator did, what happened
//! to it. It is kept in the terminal's database without a server too; what a server has not heard
//! yet is sent when there is one.
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub const VISIT: &str = "visit";
pub const ADMIN: &str = "admin";
pub const SYSTEM: &str = "system";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Entry {
    /// Grows, also over a restart: milliseconds, or one more than the entry before.
    pub n: i64,
    pub at: String,
    pub kind: String,
    /// An event's number for a visit, else a word such as "registered".
    pub what: String,
    pub pin: String,
    pub name: String,
    pub detail: String,
    /// The server hears of it in another way: as an event.
    pub event: bool,
}

#[derive(Clone)]
pub struct Journal(pub Arc<Store>);
impl Default for Journal { fn default() -> Self { Journal(Arc::new(Store::passing())) } }

impl Journal {
    pub fn add(&self, mut e: Entry) {
        e.at = crate::local_time();
        if let Err(e) = self.0.log_add(e) { eprintln!("log: {e}") }
    }
    /// The newest first: of one kind, and with a text in them.
    pub fn read(&self, kind: &str, text: &str, most: usize) -> Vec<Entry> { self.0.log_read(kind, text, "", "", most) }
    /// What the server has not heard, the oldest first; and up to which number that is.
    pub fn untold(&self, most: usize) -> (Vec<Entry>, i64) {
        let some = self.0.log_after(self.0.marked("told"), most);
        let last = some.last().map_or(0, |e| e.n);
        (some.into_iter().filter(|e| !e.event).collect(), last)
    }
    pub fn told(&self, n: i64) { if let Err(e) = self.0.set_mark("told", n) { eprintln!("log: {e}") } }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn one(kind: &str, what: &str) -> Entry { Entry { kind: kind.into(), what: what.into(), name: "김하늘".into(), ..Entry::default() } }

    #[test]
    fn the_server_hears_each_thing_once() {
        let j = Journal::default();
        for w in ["registered", "forgotten"] { j.add(one(ADMIN, w)) }
        j.add(Entry { event: true, ..one(VISIT, "0") });
        let (some, n) = j.untold(10);
        assert_eq!((some.len(), j.read(ADMIN, "", 9).len(), j.read("", "하늘", 9).len()), (2, 2, 3));
        j.told(n);
        assert_eq!(j.untold(10), (vec![], 0));
        j.add(one(SYSTEM, "started"));
        assert_eq!((j.untold(10).0[0].what.as_str(), j.read("", "", 1)[0].what.as_str(), j.0.log_count()), ("started", "started", 4));
    }
}
