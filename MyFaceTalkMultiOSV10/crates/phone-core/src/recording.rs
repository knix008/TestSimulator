//! Call recordings. The page records the connected call (both pictures and both voices, WebM) and
//! streams it here while it records: `rec.start` opens `<data>/recordings/<id>.webm`, every binary
//! WebSocket message (`<id: 32 bytes><data>`) is appended to it, and `rec.stop` files it under the call
//! in phone.json. A crash keeps everything up to the last chunk. The UI port serves the file back
//! (`/rec/<id>.webm`, with byte ranges so the player can seek).
//!
//! A recording lives as long as its call's history entry: deleting the entry, clearing the history or
//! the call dropping out of the newest MAX_HISTORY removes the file as well.

use crate::link::lock;
use crate::store::{self, Recording};
use crate::Shared;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;

/// Recording ids are 32 hex characters (store::new_id), which also keeps them safe in a file name.
pub const ID_LEN: usize = 32;
/// One recording may not grow past this (about 6 hours of HD video at the recorder's bit rate).
const MAX_FILE: u64 = 4 << 30;

/// A recording being written.
pub struct Active {
    /// The page connection that records it (its recordings end with it).
    owner: u64,
    file: std::fs::File,
    rec: Recording,
    written: u64,
}

#[derive(Default)]
pub struct Recorder {
    active: HashMap<String, Active>,
}

pub fn valid_id(id: &str) -> bool {
    id.len() == ID_LEN && id.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Shared {
    fn recordings_json(&self) -> Value {
        json!(lock(&self.store).data.recordings)
    }

    pub(crate) fn emit_recordings(&self) {
        self.emit(json!({ "ev": "recordings", "recordings": self.recordings_json() }));
    }

    /// The file of a finished recording (for the UI port), if there is one.
    pub fn recording_file(&self, id: &str) -> Option<PathBuf> {
        if !valid_id(id) {
            return None;
        }
        let store = lock(&self.store);
        store.data.recordings.iter().any(|r| r.id == id).then(|| store.recordings_dir().join(format!("{id}.webm")))
    }

    /// `rec.start { call, video }` from page connection `owner`: opens a file for the current call.
    /// Returns `{ id }`.
    pub(crate) fn rec_start(&self, a: &Value, owner: u64) -> Result<Value, String> {
        let call_id = a["call"].as_str().unwrap_or("").to_string();
        let call = self.call_json();
        if call_id.is_empty() || call["id"].as_str() != Some(call_id.as_str()) {
            return Err("no-call".into());
        }
        let mut recorder = lock(&self.recorder);
        if recorder.active.values().any(|r| r.rec.call == call_id) {
            return Err("already-recording".into());
        }
        let dir = lock(&self.store).recordings_dir();
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let id = store::new_id();
        let file = std::fs::File::create(dir.join(format!("{id}.webm"))).map_err(|e| e.to_string())?;
        let rec = Recording {
            id: id.clone(),
            call: call_id,
            host: call["host"].as_str().unwrap_or("").to_string(),
            port: call["port"].as_u64().unwrap_or(0) as u16,
            name: call["name"].as_str().unwrap_or("").to_string(),
            video: a["video"].as_bool().unwrap_or(false),
            at: store::now_ms(),
            duration: 0,
            size: 0,
        };
        recorder.active.insert(id.clone(), Active { owner, file, rec, written: 0 });
        Ok(json!({ "id": id }))
    }

    /// One binary message from the page: the recording's id, then the next piece of the file.
    pub(crate) fn rec_chunk(&self, data: &[u8]) {
        if data.len() <= ID_LEN {
            return;
        }
        let Ok(id) = std::str::from_utf8(&data[..ID_LEN]) else { return };
        let mut recorder = lock(&self.recorder);
        let Some(active) = recorder.active.get_mut(id) else { return };
        let chunk = &data[ID_LEN..];
        if active.written + chunk.len() as u64 > MAX_FILE {
            return;
        }
        if active.file.write_all(chunk).is_ok() {
            active.written += chunk.len() as u64;
        }
    }

    /// `rec.stop { id, duration }`: closes the file and lists it under its call. An empty one is dropped.
    pub(crate) fn rec_stop(&self, a: &Value) -> Result<Value, String> {
        let id = a["id"].as_str().unwrap_or("");
        let Some(mut active) = lock(&self.recorder).active.remove(id) else { return Err("unknown-recording".into()) };
        let _ = active.file.flush();
        drop(active.file);
        let path = lock(&self.store).recordings_dir().join(format!("{id}.webm"));
        if active.written == 0 {
            let _ = std::fs::remove_file(&path);
            return Ok(Value::Null);
        }
        active.rec.size = active.written;
        active.rec.duration = a["duration"].as_u64().unwrap_or_else(|| store::now_ms().saturating_sub(active.rec.at) / 1000);
        let rec = active.rec;
        {
            let mut store = lock(&self.store);
            store.data.recordings.insert(0, rec.clone());
            store.save().map_err(|e| e.to_string())?;
        }
        // The call may have dropped out of the history meanwhile (deleted while it was being recorded).
        self.prune_recordings();
        self.emit_recordings();
        Ok(json!(rec))
    }

    /// `rec.delete { id }`: one recording (the history entry stays).
    pub(crate) fn rec_delete(&self, a: &Value) -> Result<Value, String> {
        let id = a["id"].as_str().unwrap_or("").to_string();
        let path = {
            let mut store = lock(&self.store);
            let before = store.data.recordings.len();
            store.data.recordings.retain(|r| r.id != id);
            if before == store.data.recordings.len() {
                return Err("unknown-recording".into());
            }
            store.save().map_err(|e| e.to_string())?;
            store.recordings_dir().join(format!("{id}.webm"))
        };
        let _ = std::fs::remove_file(path);
        self.emit_recordings();
        Ok(Value::Null)
    }

    /// Removes the recordings (and files) whose call left the history. Emits when something went.
    pub(crate) fn prune_recordings(&self) {
        // Calls still being recorded, and the current call (its history entry comes when it ends).
        let mut recording: Vec<String> = lock(&self.recorder).active.values().map(|r| r.rec.call.clone()).collect();
        let call = self.call_json();
        if let (Some(id), false) = (call["id"].as_str(), call["state"] == "ended") {
            recording.push(id.to_string());
        }
        let (gone, dir) = {
            let mut store = lock(&self.store);
            let gone = store.drop_orphan_recordings(&recording);
            if !gone.is_empty() {
                let _ = store.save();
            }
            (gone, store.recordings_dir())
        };
        for rec in &gone {
            let _ = std::fs::remove_file(dir.join(format!("{}.webm", rec.id)));
        }
        if !gone.is_empty() {
            self.emit_recordings();
        }
    }

    /// Ends the recordings of a page connection that closed (the page was reloaded or crashed):
    /// keeps what arrived.
    pub(crate) fn rec_abandon(&self, owner: u64) {
        let ids: Vec<String> = lock(&self.recorder).active.iter().filter(|(_, r)| r.owner == owner).map(|(id, _)| id.clone()).collect();
        for id in ids {
            let _ = self.rec_stop(&json!({ "id": id }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::valid_id;

    #[test]
    fn recording_ids_are_32_hex_characters() {
        assert!(valid_id(&crate::store::new_id()));
        assert!(!valid_id("../../etc/passwd"));
        assert!(!valid_id("0123456789abcdef0123456789abcdeg"));
        assert!(!valid_id("abc"));
    }
}
