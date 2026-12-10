//! File transfer (the Tight protocol's messages): folder lists, downloads and uploads of files and
//! whole folders, new folders, renaming and deleting. The server answers in order, so each kind of
//! request waits in its own queue. Transfers run one after another on their own thread.

use crate::proto::*;
use crate::session::{Event, Session};
use serde::Serialize;
use std::collections::{HashSet, VecDeque};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(30);
/// Pieces of an upload (the message counts its size in 16 bits).
const CHUNK: usize = 32 * 1024;
/// A transfer that hears nothing for this long has failed.
const STALL: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub folder: bool,
    pub size: u64,
    /// Seconds since 1970.
    pub modified: u64,
}

struct Sink {
    file: File,
    done: u64,
    end: Sender<Result<u64, String>>,
    last_data: Instant,
}

#[derive(Clone, Debug)]
pub enum Job {
    Download { remote: String, local: PathBuf, folder: bool, size: u64 },
    Upload { local: PathBuf, remote: String },
}

#[derive(Default)]
pub struct FileState {
    lists: VecDeque<Sender<Result<Vec<Entry>, String>>>,
    actions: VecDeque<Sender<Result<(), String>>>,
    download: Option<Sink>,
    upload_refused: Option<String>,
    next_id: u32,
    jobs: VecDeque<(u32, Job)>,
    worker: bool,
    cancelled: HashSet<u32>,
    current: Option<u32>,
}

#[derive(Default)]
pub struct Files {
    pub(crate) state: Mutex<FileState>,
}

impl Files {
    pub(crate) fn list_done(&self, result: Result<Vec<Entry>, String>) {
        if let Some(tx) = self.state.lock().unwrap().lists.pop_front() {
            let _ = tx.send(result);
        }
    }
    pub(crate) fn action_done(&self, result: Result<(), String>) {
        if let Some(tx) = self.state.lock().unwrap().actions.pop_front() {
            let _ = tx.send(result);
        }
    }
    pub(crate) fn download_data(&self, data: &[u8]) {
        let mut st = self.state.lock().unwrap();
        if let Some(sink) = st.download.as_mut() {
            sink.last_data = Instant::now();
            if let Err(e) = sink.file.write_all(data) {
                let sink = st.download.take().unwrap();
                let _ = sink.end.send(Err(e.to_string()));
                return;
            }
            sink.done += data.len() as u64;
        }
    }
    pub(crate) fn download_end(&self, _mtime: u32) {
        if let Some(sink) = self.state.lock().unwrap().download.take() {
            let _ = sink.end.send(Ok(sink.done));
        }
    }
    pub(crate) fn download_failed(&self, reason: String) {
        if let Some(sink) = self.state.lock().unwrap().download.take() {
            let _ = sink.end.send(Err(reason));
        }
    }
    pub(crate) fn upload_refused(&self, reason: String) {
        self.state.lock().unwrap().upload_refused = Some(reason);
    }
    pub(crate) fn fail_all(&self, reason: &str) {
        let mut st = self.state.lock().unwrap();
        for tx in st.lists.drain(..) {
            let _ = tx.send(Err(reason.into()));
        }
        for tx in st.actions.drain(..) {
            let _ = tx.send(Err(reason.into()));
        }
        if let Some(sink) = st.download.take() {
            let _ = sink.end.send(Err(reason.into()));
        }
        let ids: Vec<u32> = st.jobs.iter().map(|(id, _)| *id).collect();
        st.cancelled.extend(ids);
    }
}

/// "/a/b" + "c" → "/a/b/c".
pub fn join(parent: &str, name: &str) -> String {
    if parent.ends_with('/') {
        format!("{parent}{name}")
    } else {
        format!("{parent}/{name}")
    }
}

pub fn parent_of(path: &str) -> String {
    let t = path.trim_end_matches('/');
    match t.rfind('/') {
        Some(0) | None => "/".into(),
        Some(i) => t[..i].to_string(),
    }
}

fn name_of(path: &str) -> String {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or(path).to_string()
}

fn path_message(kind: u8, path: &str, position: bool) -> Vec<u8> {
    let p = path.as_bytes();
    let mut out = vec![kind, 0];
    out.u16(p.len().min(65535) as u16);
    if position {
        out.u32(0);
    }
    out.extend_from_slice(&p[..p.len().min(65535)]);
    out
}

fn wait<T>(rx: Receiver<Result<T, String>>) -> Result<T, String> {
    match rx.recv_timeout(WAIT) {
        Ok(r) => r,
        Err(RecvTimeoutError::Timeout) => Err("timeout".into()),
        Err(RecvTimeoutError::Disconnected) => Err("closed".into()),
    }
}

impl Session {
    fn require_files(&self) -> Result<(), String> {
        if self.files_available() {
            Ok(())
        } else {
            Err("noFiles".into())
        }
    }

    /// The entries of a server folder ("/" is the top: drives or the shared folder).
    pub fn list_files(&self, path: &str) -> Result<Vec<Entry>, String> {
        self.require_files()?;
        let (tx, rx) = channel();
        {
            let mut st = self.file_state().lock().unwrap();
            st.lists.push_back(tx);
            self.outbox.send(&path_message(C_FILE_LIST_REQUEST, path, false));
        }
        let mut list = wait(rx)?;
        list.sort_by(|a, b| b.folder.cmp(&a.folder).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(list)
    }

    fn action(&self, message: Vec<u8>) -> Result<(), String> {
        self.require_files()?;
        if !self.info_json()["fileChanges"].as_bool().unwrap_or(false) {
            return Err("noChanges".into());
        }
        let (tx, rx) = channel();
        {
            let mut st = self.file_state().lock().unwrap();
            st.actions.push_back(tx);
            self.outbox.send(&message);
        }
        wait(rx)
    }

    pub fn make_folder(&self, path: &str) -> Result<(), String> {
        self.action(path_message(C_FILE_CREATE_DIR, path, false))
    }

    pub fn delete_file(&self, path: &str) -> Result<(), String> {
        self.action(path_message(C_FILE_DELETE, path, false))
    }

    pub fn rename_file(&self, from: &str, to: &str) -> Result<(), String> {
        let (a, b) = (from.as_bytes(), to.as_bytes());
        let mut out = vec![C_FILE_RENAME, 0];
        out.u16(a.len() as u16);
        out.u16(b.len() as u16);
        out.u16(0);
        out.extend_from_slice(a);
        out.extend_from_slice(b);
        self.action(out)
    }

    /// Queues a transfer; returns its number (the Transfer events carry it).
    pub fn queue_transfer(self: &Arc<Self>, job: Job) -> Result<u32, String> {
        self.require_files()?;
        let mut st = self.file_state().lock().unwrap();
        st.next_id += 1;
        let id = st.next_id;
        st.jobs.push_back((id, job));
        if !st.worker {
            st.worker = true;
            let me = self.clone();
            std::thread::Builder::new().name(format!("vnc-files-{}", self.id)).spawn(move || me.transfer_worker()).map_err(|e| e.to_string())?;
        }
        Ok(id)
    }

    pub fn cancel_transfer(&self, id: u32) {
        self.file_state().lock().unwrap().cancelled.insert(id);
    }

    fn is_cancelled(&self, id: u32) -> bool {
        self.is_closed() || self.file_state().lock().unwrap().cancelled.contains(&id)
    }

    fn transfer_worker(self: Arc<Self>) {
        loop {
            let next = {
                let mut st = self.file_state().lock().unwrap();
                match st.jobs.pop_front() {
                    Some(j) => {
                        st.current = Some(j.0);
                        j
                    }
                    None => {
                        st.worker = false;
                        st.current = None;
                        return;
                    }
                }
            };
            let (id, job) = next;
            let (name, upload) = match &job {
                Job::Download { remote, .. } => (name_of(remote), false),
                Job::Upload { local, .. } => (local.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), true),
            };
            let mut progress = Progress { id, name: name.clone(), upload, done: 0, total: 0, last: Instant::now() };
            let result = if self.is_cancelled(id) {
                Err("cancelled".to_string())
            } else {
                match job {
                    Job::Download { remote, local, folder, size } => {
                        progress.total = size;
                        if folder {
                            self.download_folder(id, &remote, &local, &mut progress)
                        } else {
                            self.download_file(id, &remote, &local, &mut progress)
                        }
                    }
                    Job::Upload { local, remote } => {
                        progress.total = local_size(&local);
                        if local.is_dir() {
                            self.upload_folder(id, &local, &remote, &mut progress)
                        } else {
                            self.upload_file(id, &local, &remote, &mut progress)
                        }
                    }
                }
            };
            let error = result.err().unwrap_or_default();
            self.transfer_event(Event::Transfer { id, name, upload, done: progress.done, total: progress.total.max(progress.done), finished: true, error });
            self.file_state().lock().unwrap().cancelled.remove(&id);
        }
    }

    fn download_folder(&self, id: u32, remote: &str, local: &Path, p: &mut Progress) -> Result<(), String> {
        std::fs::create_dir_all(local).map_err(|e| e.to_string())?;
        for e in self.list_files(remote)? {
            if self.is_cancelled(id) {
                return Err("cancelled".into());
            }
            let r = join(remote, &e.name);
            let l = local.join(safe_name(&e.name));
            if e.folder {
                self.download_folder(id, &r, &l, p)?;
            } else {
                p.total += e.size;
                self.download_file(id, &r, &l, p)?;
            }
        }
        Ok(())
    }

    fn download_file(&self, id: u32, remote: &str, local: &Path, p: &mut Progress) -> Result<(), String> {
        let tmp = local.with_extension(format!("{}part", local.extension().map(|e| format!("{}.", e.to_string_lossy())).unwrap_or_default()));
        if let Some(dir) = local.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let file = File::create(&tmp).map_err(|e| e.to_string())?;
        let (tx, rx) = channel();
        {
            let mut st = self.file_state().lock().unwrap();
            if st.download.is_some() {
                return Err("busy".into());
            }
            st.download = Some(Sink { file, done: 0, end: tx, last_data: Instant::now() });
            self.outbox.send(&path_message(C_FILE_DOWNLOAD_REQUEST, remote, true));
        }
        let start = p.done;
        let result = loop {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(r) => break r,
                Err(RecvTimeoutError::Disconnected) => break Err("closed".into()),
                Err(RecvTimeoutError::Timeout) => {}
            }
            let (done, stalled) = {
                let st = self.file_state().lock().unwrap();
                st.download.as_ref().map(|s| (s.done, s.last_data.elapsed() > STALL)).unwrap_or((0, false))
            };
            p.done = start + done;
            p.tick(self);
            if self.is_cancelled(id) || stalled {
                let mut st = self.file_state().lock().unwrap();
                st.download = None;
                drop(st);
                self.outbox.send(&[C_FILE_DOWNLOAD_CANCEL, 0, 0, 0]);
                break Err(if stalled { "timeout".into() } else { "cancelled".into() });
            }
        };
        match result {
            Ok(n) => {
                p.done = start + n;
                if local.exists() {
                    let _ = std::fs::remove_file(local);
                }
                std::fs::rename(&tmp, local).map_err(|e| e.to_string())?;
                p.tick(self);
                Ok(())
            }
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                Err(e)
            }
        }
    }

    fn upload_folder(&self, id: u32, local: &Path, remote: &str, p: &mut Progress) -> Result<(), String> {
        // An existing folder is fine.
        let _ = self.make_folder(remote);
        let mut entries: Vec<_> = std::fs::read_dir(local).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            if self.is_cancelled(id) {
                return Err("cancelled".into());
            }
            let path = e.path();
            let r = join(remote, &e.file_name().to_string_lossy());
            if path.is_dir() {
                self.upload_folder(id, &path, &r, p)?;
            } else {
                self.upload_file(id, &path, &r, p)?;
            }
        }
        Ok(())
    }

    fn upload_file(&self, id: u32, local: &Path, remote: &str, p: &mut Progress) -> Result<(), String> {
        let mut file = File::open(local).map_err(|e| e.to_string())?;
        let mtime = file.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as u32).unwrap_or_else(crate::util::now_secs);
        self.file_state().lock().unwrap().upload_refused = None;
        self.outbox.send(&path_message(C_FILE_UPLOAD_REQUEST, remote, true));
        let mut buf = vec![0u8; CHUNK];
        loop {
            if let Some(reason) = self.file_state().lock().unwrap().upload_refused.take() {
                return Err(reason);
            }
            if self.is_cancelled(id) {
                let reason = b"cancelled";
                let mut out = vec![C_FILE_UPLOAD_FAILED, 0];
                out.u16(reason.len() as u16);
                out.extend_from_slice(reason);
                self.outbox.send(&out);
                return Err("cancelled".into());
            }
            let n = file.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            let mut out = vec![C_FILE_UPLOAD_DATA, 0];
            out.u16(n as u16);
            out.u16(n as u16);
            out.extend_from_slice(&buf[..n]);
            self.outbox.send_paced(&out).map_err(|_| "closed".to_string())?;
            p.done += n as u64;
            p.tick(self);
        }
        let mut end = vec![C_FILE_UPLOAD_DATA, 0, 0, 0, 0, 0];
        end.u32(mtime);
        self.outbox.send(&end);
        // The server answers in order: a list after the upload comes back after any refusal of it.
        let _ = self.list_files(&parent_of(remote));
        if let Some(reason) = self.file_state().lock().unwrap().upload_refused.take() {
            return Err(reason);
        }
        Ok(())
    }
}

fn local_size(path: &Path) -> u64 {
    if path.is_dir() {
        std::fs::read_dir(path).map(|d| d.filter_map(|e| e.ok()).map(|e| local_size(&e.path())).sum()).unwrap_or(0)
    } else {
        std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
    }
}

/// A server's file name as a local one: no folder separators or reserved characters.
pub fn safe_name(name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '_' } else { c }).collect();
    let trimmed = cleaned.trim_matches([' ', '.']);
    if trimmed.is_empty() {
        "_".into()
    } else {
        trimmed.to_string()
    }
}

struct Progress {
    id: u32,
    name: String,
    upload: bool,
    done: u64,
    total: u64,
    last: Instant,
}

impl Progress {
    fn tick(&mut self, s: &Session) {
        if self.last.elapsed() >= Duration::from_millis(150) {
            self.last = Instant::now();
            s.transfer_event(Event::Transfer { id: self.id, name: self.name.clone(), upload: self.upload, done: self.done, total: self.total.max(self.done), finished: false, error: String::new() });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert_eq!(join("/", "a"), "/a");
        assert_eq!(join("/a", "b"), "/a/b");
        assert_eq!(parent_of("/a/b"), "/a");
        assert_eq!(parent_of("/a"), "/");
        assert_eq!(parent_of("/a/b/"), "/a");
        assert_eq!(name_of("/a/b.txt"), "b.txt");
        assert_eq!(safe_name("a/b:c"), "a_b_c");
        assert_eq!(safe_name(".."), "_");
    }
}
