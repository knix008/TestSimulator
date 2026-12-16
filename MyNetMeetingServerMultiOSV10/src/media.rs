//! What a host's window sends the server as it records the meeting (WebM pieces, POST /media/<sid>):
//!  - a cloud recording: the pieces go to a file in the data folder's recordings/, listed for the
//!    meeting's hosts and downloadable by a link with its own key;
//!  - the live page (/live/<code>): the pieces go on to everyone watching; a new viewer gets the
//!    stream's head and the pieces since the last key frame;
//!  - live streaming to a service: the frames go out as RTMP (rtmp.rs).

use crate::config::now_ms;
use crate::rtmp;
use crate::webm::{Demuxer, Event};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender, SyncSender};

/// A recording kept on the server (recordings.json).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub id: String,
    pub code: String,
    pub title: String,
    /// The meeting's host key: its hosts may list and delete it.
    pub host_key: String,
    /// The passes of those who were still hosts when the meeting ended (model::HostPass).
    #[serde(default)]
    pub passes: Vec<String>,
    /// The download link's key.
    pub key: String,
    pub file: String,
    pub started_at: u64,
    pub ended_at: u64,
    pub bytes: u64,
    pub by: String,
    /// Made by the server itself (a ZIP of each person's files), not sent by a window.
    #[serde(default)]
    pub server: bool,
    /// Its captions and chapters are kept beside it (cues.rs); whether anyone's words are in them.
    #[serde(default)]
    pub cues: bool,
    #[serde(default)]
    pub captions: bool,
}

/// The name of a recording's text file: the media file's name with .txt.
pub fn text_name(file: &str) -> String {
    let stem = file.rsplit_once('.').map(|(a, _)| a).unwrap_or(file);
    format!("{stem}.txt")
}

impl Recording {
    /// Whether this key is of one of the meeting's hosts.
    pub fn opens(&self, key: &str) -> bool {
        !key.is_empty() && (crate::config::same(&self.host_key, key) || self.passes.iter().any(|p| crate::config::same(p, key)))
    }

    pub fn view(&self) -> serde_json::Value {
        let file = |on: bool, ending: &str| on.then(|| format!("/recordings/{}.{ending}?key={}", self.id, self.key));
        serde_json::json!({
            "srtUrl": file(self.captions, "srt"), "vttUrl": file(self.captions, "vtt"), "chaptersUrl": file(self.cues, "chapters.txt"), "chaptersVttUrl": file(self.cues, "chapters.vtt"),
            "id": self.id, "code": self.code, "title": self.title, "startedAt": self.started_at, "endedAt": self.ended_at,
            "bytes": self.bytes, "by": self.by, "url": format!("/recordings/{}?key={}", self.id, self.key),
            "textUrl": format!("/recordings/{}.txt?key={}", self.id, self.key), "live": self.ended_at == 0,
            "server": self.server, "kind": if self.file.ends_with(".zip") { "zip" } else { "webm" },
        })
    }
}

pub struct Session {
    pub sid: String,
    pub code: String,
    pub owner: u64,
    pub record: Option<(String, std::fs::File)>,
    pub live: bool,
    pub rtmp: Option<SyncSender<rtmp::Packet>>,
    /// Kinds, kept after the session ends: a cloud recording (its id), a live stream to a service.
    pub recorded: bool,
    pub rec_id: String,
    pub service: bool,
    demux: Demuxer,
    pub bytes: u64,
    pub started_at: u64,
}

/// A meeting's live page feed.
pub struct Feed {
    pub key: String,
    pub head: Vec<u8>,
    pub mime: String,
    /// The clusters since the last one that starts with a key frame: (starts with a key frame, bytes).
    clusters: Vec<(bool, Vec<u8>)>,
    cluster_open: bool,
    cluster_keyed: Option<bool>,
    pub viewers: Vec<Sender<Vec<u8>>>,
    pub watched: u64,
    pub on: bool,
    pub title: String,
}

#[derive(Default)]
pub struct Media {
    pub sessions: HashMap<String, Session>,
    pub feeds: HashMap<String, Feed>,
    pub recordings: Vec<Recording>,
    pub dir: PathBuf,
}

pub fn new_id() -> String {
    crate::config::new_salt()[..16].to_string()
}

impl Media {
    pub fn load(data_dir: &Path) -> Media {
        let dir = data_dir.join("recordings");
        let recordings: Vec<Recording> = crate::store::load(&dir.join("recordings.json"));
        // A recording that was going when the server stopped is kept as it is.
        let recordings = recordings
            .into_iter()
            .filter(|r| {
                let keep = dir.join(&r.file).exists();
                if !keep && r.server {
                    let _ = std::fs::remove_dir_all(dir.join(&r.id));
                }
                keep
            })
            .map(|mut r| {
                if r.ended_at == 0 {
                    r.ended_at = r.started_at;
                }
                r
            })
            .collect();
        Media { recordings, dir, ..Default::default() }
    }

    pub fn save(&self) {
        let _ = std::fs::create_dir_all(&self.dir);
        let _ = crate::store::write(&self.dir.join("recordings.json"), &serde_json::to_string_pretty(&self.recordings).unwrap_or_default());
    }

    pub fn used_bytes(&self) -> u64 {
        self.recordings.iter().map(|r| r.bytes).sum()
    }

    /// Starts a session; the cloud recording's file is made now.
    #[allow(clippy::too_many_arguments)]
    pub fn start(&mut self, code: &str, title: &str, host_key: &str, owner: u64, by: &str, record: bool, live: bool, rtmp: Option<SyncSender<rtmp::Packet>>) -> Result<String, String> {
        let sid = new_id();
        let mut rec = None;
        if record {
            std::fs::create_dir_all(&self.dir).map_err(|e| format!("cloud.disk: {e}"))?;
            let id = new_id();
            let stamp = crate::model::iso(now_ms()).replace([':', '-'], "").replace('T', "-").trim_end_matches('Z').to_string();
            let file = format!("{}_{stamp}_{}.webm", code.replace('-', ""), &id[..6]);
            let f = std::fs::File::create(self.dir.join(&file)).map_err(|e| format!("cloud.disk: {e}"))?;
            self.recordings.push(Recording { id: id.clone(), code: code.into(), title: title.into(), host_key: host_key.into(), passes: Vec::new(), key: crate::config::new_salt(), file, started_at: now_ms(), ended_at: 0, bytes: 0, by: by.into(), server: false, cues: false, captions: false });
            self.save();
            rec = Some((id, f));
        }
        if live {
            let feed = self.feeds.entry(code.to_string()).or_insert_with(|| Feed { key: crate::config::new_salt()[..12].to_string(), head: Vec::new(), mime: String::new(), clusters: Vec::new(), cluster_open: false, cluster_keyed: None, viewers: Vec::new(), watched: 0, on: false, title: title.into() });
            feed.on = true;
            feed.head.clear();
            feed.clusters.clear();
            feed.title = title.into();
        }
        let rec_id = rec.as_ref().map(|(id, _)| id.clone()).unwrap_or_default();
        let service = rtmp.is_some();
        self.sessions.insert(sid.clone(), Session { sid: sid.clone(), code: code.into(), owner, recorded: record, rec_id, service, record: rec, live, rtmp, demux: Demuxer::new(), bytes: 0, started_at: now_ms() });
        Ok(sid)
    }

    /// The next piece of a session.
    pub fn piece(&mut self, sid: &str, data: &[u8]) -> Result<(), String> {
        let s = self.sessions.get_mut(sid).ok_or("media.gone")?;
        s.bytes += data.len() as u64;
        let mut rec_id = None;
        if let Some((id, f)) = &mut s.record {
            f.write_all(data).map_err(|e| format!("cloud.disk: {e}"))?;
            rec_id = Some(id.clone());
        }
        let need_demux = s.live || s.rtmp.is_some();
        let events = if need_demux { s.demux.push(data) } else { Vec::new() };
        let (code, live) = (s.code.clone(), s.live);
        if let Some(tx) = &s.rtmp {
            let mut gone = false;
            for e in &events {
                let p = match e {
                    Event::Tracks(t) => rtmp::Packet::Tracks(t.clone()),
                    Event::Frame { track, ms, key, data } => rtmp::Packet::Frame { track: *track, ms: *ms, key: *key, data: data.clone() },
                    _ => continue,
                };
                // A service slower than the meeting: frames are dropped rather than held.
                if let Err(std::sync::mpsc::TrySendError::Disconnected(_)) = tx.try_send(p) {
                    gone = true;
                }
            }
            if gone {
                s.rtmp = None;
            }
        }
        let video_track = s.demux.tracks.iter().find(|t| t.video).map(|t| t.number);
        let mime = mime_of(&s.demux.tracks);
        if let Some(id) = rec_id {
            if let Some(r) = self.recordings.iter_mut().find(|r| r.id == id) {
                r.bytes += data.len() as u64;
            }
        }
        if live {
            if let Some(feed) = self.feeds.get_mut(&code) {
                feed.take(events, video_track, mime);
            }
        }
        Ok(())
    }

    /// Ends a session: the recording's file is closed (its text beside it), the live page stops.
    pub fn stop(&mut self, sid: &str, text: Option<String>) -> Option<Session> {
        let mut s = self.sessions.remove(sid)?;
        if let Some((id, f)) = s.record.take() {
            drop(f);
            if let Some(r) = self.recordings.iter_mut().find(|r| r.id == id) {
                r.ended_at = now_ms();
                if let Some(t) = &text {
                    let _ = std::fs::write(self.dir.join(text_name(&r.file)), t);
                }
            }
            self.save();
        }
        if s.live {
            if let Some(feed) = self.feeds.get_mut(&s.code) {
                feed.on = false;
                feed.viewers.clear();
            }
        }
        // Dropping the RTMP sender ends the publisher.
        s.rtmp = None;
        Some(s)
    }

    /// Keeps a recording's captions and chapters beside it.
    pub fn keep_cues(&mut self, id: &str, cues: &crate::cues::Cues) {
        let Some(r) = self.recordings.iter_mut().find(|r| r.id == id) else { return };
        cues.save(&crate::cues::path_of(&self.dir, &r.file));
        (r.cues, r.captions) = (true, !cues.cues().is_empty());
        self.save();
    }

    pub fn delete(&mut self, id: &str) -> bool {
        let Some(i) = self.recordings.iter().position(|r| r.id == id) else { return false };
        if self.recordings[i].ended_at == 0 {
            return false;
        }
        let r = self.recordings.remove(i);
        let _ = std::fs::remove_file(self.dir.join(&r.file));
        let _ = std::fs::remove_file(self.dir.join(text_name(&r.file)));
        let _ = std::fs::remove_file(crate::cues::path_of(&self.dir, &r.file));
        let _ = std::fs::remove_dir_all(self.dir.join(&r.id));
        self.save();
        true
    }

    /// A recording the server makes itself: its entry now (the ZIP comes when it ends) and the
    /// folder its parts are written to.
    pub fn start_server(&mut self, code: &str, title: &str, host_key: &str, by: &str) -> Result<(String, PathBuf), String> {
        let id = new_id();
        let dir = self.dir.join(&id);
        std::fs::create_dir_all(&dir).map_err(|e| format!("cloud.disk: {e}"))?;
        let stamp = crate::model::iso(now_ms()).replace([':', '-'], "").replace('T', "-").trim_end_matches('Z').to_string();
        let file = format!("{}_{stamp}_{}.zip", code.replace('-', ""), &id[..6]);
        self.recordings.push(Recording { id: id.clone(), code: code.into(), title: title.into(), host_key: host_key.into(), passes: Vec::new(), key: crate::config::new_salt(), file, started_at: now_ms(), ended_at: 0, bytes: 0, by: by.into(), server: true, cues: false, captions: false });
        self.save();
        Ok((id, dir))
    }

    /// The server's recording is packed: its size and end; nothing recorded removes the entry.
    pub fn finish_server(&mut self, id: &str, bytes: Option<u64>) -> Option<Recording> {
        let i = self.recordings.iter().position(|r| r.id == id)?;
        match bytes {
            Some(b) => {
                let r = &mut self.recordings[i];
                r.bytes = b;
                r.ended_at = now_ms();
                let out = r.clone();
                self.save();
                Some(out)
            }
            None => {
                let r = self.recordings.remove(i);
                let _ = std::fs::remove_dir_all(self.dir.join(&r.id));
                let _ = std::fs::remove_file(self.dir.join(&r.file));
                self.save();
                None
            }
        }
    }

    /// The meeting ended: those who are still its hosts keep its recordings.
    pub fn keep_passes(&mut self, code: &str, host_key: &str, passes: &[String]) {
        if passes.is_empty() {
            return;
        }
        let mut changed = false;
        for r in self.recordings.iter_mut().filter(|r| r.code == code && r.host_key == host_key && r.passes.is_empty()) {
            r.passes = passes.to_vec();
            changed = true;
        }
        if changed {
            self.save();
        }
    }

    /// Recordings older than `days` that no hold keeps.
    pub fn due(&self, days: u64, holds: &crate::retention::Holds) -> Vec<String> {
        // (0 days: for ever.)
        let limit = if days == 0 { 0 } else { now_ms().saturating_sub(days * 86_400_000) };
        self.recordings.iter().filter(|r| r.ended_at != 0 && r.ended_at < limit && !holds.recording(r)).map(|r| r.id.clone()).collect()
    }

    /// They go.
    pub fn expire(&mut self, days: u64, holds: &crate::retention::Holds) {
        for id in self.due(days, holds) {
            self.delete(&id);
        }
    }

    /// A new viewer of a meeting's live page: the stream so far from the last key frame, then what comes.
    pub fn watch(&mut self, code: &str, key: &str) -> Option<(Vec<u8>, Receiver<Vec<u8>>)> {
        let feed = self.feeds.get_mut(code)?;
        if !crate::config::same(&feed.key, key) || !feed.on || feed.head.is_empty() {
            return None;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let mut first = feed.head.clone();
        for (_, c) in &feed.clusters {
            first.extend_from_slice(c);
        }
        feed.viewers.push(tx);
        feed.watched += 1;
        Some((first, rx))
    }
}

fn mime_of(tracks: &[crate::webm::Track]) -> String {
    let mut codecs = Vec::new();
    for t in tracks {
        codecs.push(match t.codec.as_str() {
            "V_VP8" => "vp8",
            "V_VP9" => "vp9",
            "V_AV1" => "av01.0.04M.08",
            "A_OPUS" => "opus",
            "A_VORBIS" => "vorbis",
            _ => continue,
        });
    }
    format!("video/webm; codecs=\"{}\"", codecs.join(","))
}

impl Feed {
    fn take(&mut self, events: Vec<Event>, video_track: Option<u64>, mime: String) {
        for e in events {
            match e {
                Event::Head(h) => {
                    self.head = h;
                    self.mime.clone_from(&mime);
                }
                Event::Tracks(_) => self.mime.clone_from(&mime),
                Event::Cluster => {
                    self.cluster_open = true;
                    self.cluster_keyed = None;
                    self.clusters.push((false, Vec::new()));
                }
                Event::Frame { track, key, .. } => {
                    if Some(track) == video_track && self.cluster_keyed.is_none() {
                        self.cluster_keyed = Some(key);
                        if key {
                            // A new start for late viewers: the clusters before it are no longer needed.
                            let last = self.clusters.pop();
                            self.clusters.clear();
                            if let Some((_, b)) = last {
                                self.clusters.push((true, b));
                            }
                        }
                    }
                }
                Event::Bytes(b) => {
                    if let Some((_, c)) = self.clusters.last_mut() {
                        c.extend_from_slice(&b);
                    }
                    // Too much without a key frame: keep the newest part only.
                    let total: usize = self.clusters.iter().map(|(_, c)| c.len()).sum();
                    if total > 24 * 1024 * 1024 && self.clusters.len() > 1 {
                        self.clusters.remove(0);
                    }
                    self.viewers.retain(|v| v.send(b.clone()).is_ok());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cloud_recording_and_a_live_viewer() {
        let dir = std::env::temp_dir().join(format!("mymeet-media-{}-{}", std::process::id(), rand::random::<u32>()));
        let mut m = Media::load(&dir);
        let sid = m.start("123-4567-890", "Plan", "HK", 1, "Kim", true, true, None).unwrap();
        let data = crate::webm::tests::sample();
        let split = data.windows(4).position(|w| w == [0x1F, 0x43, 0xB6, 0x75]).unwrap() + 20;
        m.piece(&sid, &data[..split]).unwrap();
        // A viewer who comes in the middle gets the head and the clusters from the last key frame.
        let (first, rx) = m.watch("123-4567-890", &m.feeds["123-4567-890"].key.clone()).unwrap();
        assert!(first.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]));
        assert!(m.watch("123-4567-890", "wrong").is_none());
        m.piece(&sid, &data[split..]).unwrap();
        let mut seen = first;
        while let Ok(b) = rx.try_recv() {
            seen.extend_from_slice(&b);
        }
        assert_eq!(seen, data, "the viewer came in during the first (key) cluster: everything");
        assert_eq!(m.feeds["123-4567-890"].mime, "video/webm; codecs=\"vp8,opus\"");
        m.stop(&sid, Some("chat".into())).unwrap();
        let r = m.recordings[0].clone();
        assert_eq!(r.bytes, data.len() as u64);
        assert!(r.ended_at > 0);
        assert_eq!(std::fs::read(dir.join("recordings").join(&r.file)).unwrap(), data);
        assert_eq!(Media::load(&dir).recordings.len(), 1, "kept in recordings.json");
        assert!(m.delete(&r.id));
        assert!(m.recordings.is_empty() && !dir.join("recordings").join(&r.file).exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
