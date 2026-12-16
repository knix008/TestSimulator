//! A look into a meeting from the server's window (or its web console): while someone there has a
//! meeting's picture open, the window is one more connection of the media router (sfu.rs) that only
//! receives. The meeting goes through the router for that time and back to its windows afterwards;
//! everyone in it is told, and their window shows it. Nothing of an end-to-end encrypted meeting
//! can be seen here.
//!
//! The admin calls carry the signals: `watchStart`, `watchSignal`, `watchPoll` (what the router
//! sent, and who is there), `watchStop`. A window that stops asking is taken for closed.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::hub::{Hub, State};

/// The router's numbers for these windows start here: no connection of a person gets one.
const FIRST: u64 = 1 << 40;
/// A window that has not asked for this long is gone.
const GONE: Duration = Duration::from_secs(10);

struct Watcher {
    code: String,
    out: Vec<Value>,
    seen: Instant,
}

#[derive(Default)]
pub struct Watchers {
    list: Mutex<HashMap<u64, Watcher>>,
    next: AtomicU64,
}

impl Watchers {
    /// A message of the router for one of these windows; false: it is not for one.
    pub fn take(&self, id: u64, v: &Value) -> bool {
        if id < FIRST {
            return false;
        }
        if let Some(w) = self.list.lock().unwrap().get_mut(&id) {
            w.out.push(v.clone());
        }
        true
    }
}

impl Hub {
    pub fn watch_start(&self, code: &str) -> Result<Value, String> {
        let mut st = self.state.lock().unwrap();
        let Some(m) = st.meetings.get(code) else { return Err("meeting.notFound".into()) };
        if m.settings.e2ee {
            return Err("watch.e2ee".into());
        }
        if self.sfu.lock().unwrap().is_none() || !self.cfg().sfu {
            return Err("watch.off".into());
        }
        let id = FIRST + self.watchers.next.fetch_add(1, Ordering::Relaxed);
        self.watchers.list.lock().unwrap().insert(id, Watcher { code: code.to_string(), out: Vec::new(), seen: Instant::now() });
        self.watched(&mut st, code);
        Ok(json!({ "id": id }))
    }

    pub fn watch_signal(&self, id: u64, data: &Value) -> Result<Value, String> {
        let code = self.watchers.list.lock().unwrap().get(&id).map(|w| w.code.clone()).ok_or("watch.gone")?;
        self.sfu_cmd(crate::sfu::Cmd::Signal { person: id, code, data: data.clone() });
        Ok(json!(true))
    }

    pub fn watch_poll(&self, id: u64) -> Result<Value, String> {
        let (code, messages) = {
            let mut list = self.watchers.list.lock().unwrap();
            let w = list.get_mut(&id).ok_or("watch.gone")?;
            w.seen = Instant::now();
            (w.code.clone(), std::mem::take(&mut w.out))
        };
        let st = self.state.lock().unwrap();
        let people: Vec<Value> = st.meetings.get(&code).map_or(Vec::new(), |m| {
            m.present().map(|p| json!({ "id": p.id, "name": p.name, "audio": p.audio, "video": p.video, "screen": p.screen, "camera": p.camera_stream, "share": p.screen_stream })).collect()
        });
        Ok(json!({ "messages": messages, "people": people }))
    }

    pub fn watch_stop(&self, id: u64) {
        let mut st = self.state.lock().unwrap();
        let gone = self.watchers.list.lock().unwrap().remove(&id);
        if let Some(w) = gone {
            self.sfu_cmd(crate::sfu::Cmd::Leave { person: id });
            self.watched(&mut st, &w.code);
        }
    }

    /// The meeting ended, or its media may no longer be seen: every look into it ends.
    pub(crate) fn watch_end(&self, code: &str) {
        self.watchers.list.lock().unwrap().retain(|id, w| {
            if w.code == code {
                self.sfu_cmd(crate::sfu::Cmd::Leave { person: *id });
            }
            w.code != code
        });
    }

    /// Windows that were closed without a word.
    pub(crate) fn watch_expire(&self) {
        let old: Vec<u64> = self.watchers.list.lock().unwrap().iter().filter(|(_, w)| w.seen.elapsed() > GONE).map(|(id, _)| *id).collect();
        for id in old {
            self.watch_stop(id);
        }
    }

    /// How many look at the meeting changed: its people are told of the first and the last.
    fn watched(&self, st: &mut State, code: &str) {
        let n = self.watchers.list.lock().unwrap().values().filter(|w| w.code == code).count();
        let Some(m) = st.meetings.get_mut(code) else { return };
        let before = std::mem::replace(&mut m.watched, n);
        if (before == 0) == (n == 0) {
            return;
        }
        self.update_sfu(st, code);
        let key = if n > 0 { "notice.serverWatchStarted" } else { "notice.serverWatchStopped" };
        let ids: Vec<u64> = st.meetings[code].present().map(|p| p.id).collect();
        for id in ids {
            Self::notice(st, id, key, json!({}));
        }
        Self::meeting_changed(st, code);
    }
}
