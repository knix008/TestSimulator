//! Video from the cameras, as pictures several times a second, each encrypted: all the time, or
//! only around events with the seconds before them. A recording is one file in the data folder:
//! for each picture its time (8 bytes), its length (4 bytes) and the sealed JPEG.
use crate::db::{self, Db};
use crate::{fail, now, params, Fail, Station};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const PAUSE: Duration = Duration::from_millis(330);
/// Of an event: so much before it and after it.
const BEFORE: i64 = 5_000;
const AFTER: i64 = 10_000;
/// Recording all the time makes files of this length.
const LONGEST: i64 = 5 * 60_000;

const PIECE: usize = 12 << 20;

fn t<'a>(b: &'a Value, k: &str) -> &'a str { b[k].as_str().unwrap_or("").trim() }
fn stamp(at: i64) -> String { chrono::DateTime::from_timestamp_millis(at).map_or(String::new(), |d| d.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M:%S").to_string()) }

/// What each camera's recorder knows: how it records and the event it was told of.
#[derive(Default)]
pub struct Recorders { running: HashMap<i64, Arc<Mutex<Job>>> }
#[derive(Default)]
struct Job { mode: String, until: i64, event: i64, stop: bool }

struct Open { file: File, path: String, from: i64, last: i64, frames: i64, size: i64, event: i64, reason: &'static str }

impl Station {
    fn recordings_folder(&self) -> PathBuf { self.folder.join("recordings") }

    /// Starts and ends recorders as the cameras' settings say; called again and again.
    pub(crate) fn recorders(&self) {
        let Ok(all) = self.work(|c| Ok(db::rows(c, "SELECT id, record FROM cameras", ())?)) else { return };
        let mut r = self.recording.lock().unwrap_or_else(|e| e.into_inner());
        r.running.retain(|id, job| {
            let keep = all.iter().any(|c| c["id"] == *id && ["always", "event"].contains(&t(c, "record")));
            if !keep { job.lock().unwrap_or_else(|e| e.into_inner()).stop = true }
            keep
        });
        for c in all.iter().filter(|c| ["always", "event"].contains(&t(c, "record"))) {
            let id = c["id"].as_i64().unwrap_or(0);
            match r.running.get(&id) {
                Some(j) => j.lock().unwrap_or_else(|e| e.into_inner()).mode = t(c, "record").into(),
                None => {
                    let job = Arc::new(Mutex::new(Job { mode: t(c, "record").into(), ..Job::default() }));
                    r.running.insert(id, job.clone());
                    let me = self.me.clone();
                    std::thread::spawn(move || record(&me, id, &job));
                }
            }
        }
    }
    /// Something happened before this camera.
    pub(crate) fn record_event(&self, camera: i64, event: i64) {
        let r = self.recording.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(j) = r.running.get(&camera) { let mut j = j.lock().unwrap_or_else(|e| e.into_inner()); if now() > j.until { j.event = event } j.until = now() + AFTER; }
    }

    pub(crate) fn recordings(&self, c: &Db, q: &HashMap<String, String>) -> Result<Value, Fail> {
        let n = |k: &str| q.get(k).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
        let day = q.get("day").map_or("", String::as_str);
        let (a, z) = if day.is_empty() { (String::new(), "9".into()) } else { (format!("{day} 00:00:00"), format!("{day} 23:59:59")) };
        // Of an event: what its door's camera saw at that time, whichever event the recording began with.
        let (camera, a, z) = if n("event") == 0 { (n("camera"), a, z) } else {
            let e = db::row(c, "SELECT e.at, d.camera FROM events e JOIN doors d ON d.sn = e.sn AND d.name = e.door WHERE e.id = ?1 AND d.camera IS NOT NULL", [n("event")])?;
            match e.as_ref().and_then(|e| Some((e["camera"].as_i64()?, t(e, "at").to_string()))) { Some((k, at)) => (k, at.clone(), at), None => (-1, String::new(), String::new()) }
        };
        let rows = db::rows(c, "SELECT r.id, r.camera, k.name, r.starts, r.ends, r.reason, r.event, r.frames, r.size FROM recordings r LEFT JOIN cameras k ON k.id = r.camera WHERE (?1 = 0 OR r.camera = ?1) AND r.ends >= ?2 AND r.starts <= ?3 ORDER BY r.starts DESC, r.id DESC LIMIT 300", params![camera, a, z])?;
        Ok(json!({ "rows": rows, "size": db::number(c, "SELECT CAST(sum(size) AS BIGINT) FROM recordings", ()).or_else(|_| db::number(c, "SELECT CAST(sum(size) AS SIGNED) FROM recordings", ()))? }))
    }
    fn recording_file(&self, id: i64) -> Result<PathBuf, Fail> {
        let r = self.work(|c| db::row(c, "SELECT path FROM recordings WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into())))?;
        let name = t(&r, "path");
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') { return fail(404, "missing") }
        Ok(self.recordings_folder().join(name))
    }
    /// Some pictures from number `from` on: { at, picture } and how many there are.
    pub(crate) fn recording_frames(&self, id: i64, from: i64, most: usize) -> Result<Value, Fail> {
        use base64::Engine;
        let path = self.recording_file(id)?;
        let mut f = File::open(&path).map_err(|_| Fail(404, "recording-gone".into()))?;
        let places = index(&mut f);
        let mut out = vec![];
        for (at, place, size) in places.iter().skip(from.max(0) as usize).take(most.clamp(1, 60)) {
            let mut b = vec![0; *size];
            let ok = f.seek(SeekFrom::Start(*place)).and_then(|_| f.read_exact(&mut b)).is_ok();
            if let Some(j) = ok.then(|| self.vault.unlock(&b)).flatten() { out.push(json!({ "at": stamp(*at), "ms": at, "picture": base64::engine::general_purpose::STANDARD.encode(j) })) }
        }
        Ok(json!({ "total": places.len(), "frames": out }))
    }
    /// The whole recording as an AVI file (Motion JPEG), which every player knows.
    /// In pieces, as an answer has a largest size: { size, piece }.
    pub(crate) fn recording_avi(&self, id: i64, from: usize) -> Result<Value, Fail> {
        use base64::Engine;
        let mut f = File::open(self.recording_file(id)?).map_err(|_| Fail(404, "recording-gone".into()))?;
        let places = index(&mut f);
        let mut all = vec![];
        for (at, place, size) in places {
            let mut b = vec![0; size];
            if f.seek(SeekFrom::Start(place)).and_then(|_| f.read_exact(&mut b)).is_ok() { if let Some(j) = self.vault.unlock(&b) { all.push((at, j)) } }
        }
        if all.is_empty() { return fail(404, "recording-gone") }
        let b = avi(&all);
        let piece = &b[from.min(b.len())..(from + PIECE).min(b.len())];
        Ok(json!({ "size": b.len(), "piece": base64::engine::general_purpose::STANDARD.encode(piece) }))
    }
    pub(crate) fn recording_delete(&self, id: i64, who: &str) -> Result<(), Fail> {
        let path = self.recording_file(id)?;
        self.work(|c| { c.execute("DELETE FROM recordings WHERE id = ?1", [id])?; self.note(c, who, "recording-deleted", &id.to_string()) })?;
        let _ = std::fs::remove_file(path);
        Ok(())
    }
    /// Too old, or more than there is room for: the oldest go first.
    pub(crate) fn tidy_recordings(&self) -> Result<(), Fail> {
        let gone = self.work(|c| {
            let n = |k: &str, d: i64| -> Result<i64, Fail> { Ok(db::setting(c, k)?.parse().unwrap_or(d)) };
            let (days, room) = (n("recordDays", 14)?, n("recordGb", 20)? << 30);
            let oldest = if days > 0 { (chrono::Local::now() - chrono::Duration::days(days)).format("%Y-%m-%d").to_string() } else { String::new() };
            let (mut sum, mut out) = (0, vec![]);
            for r in db::rows(c, "SELECT id, ends, size, path FROM recordings ORDER BY starts DESC, id DESC", ())? {
                sum += r["size"].as_i64().unwrap_or(0);
                if t(&r, "ends") < oldest.as_str() || (room > 0 && sum > room) { c.execute("DELETE FROM recordings WHERE id = ?1", [r["id"].as_i64()])?; out.push(t(&r, "path").to_string()) }
            }
            Ok(out)
        })?;
        for g in gone { let _ = std::fs::remove_file(self.recordings_folder().join(g)); }
        Ok(())
    }
}

/// Where the pictures are: (time, place, length). A file cut short ends at its last whole picture.
fn index(f: &mut File) -> Vec<(i64, u64, usize)> {
    let end = f.metadata().map_or(0, |m| m.len());
    let (mut at, mut out, mut head) = (0u64, vec![], [0u8; 12]);
    while f.seek(SeekFrom::Start(at)).and_then(|_| f.read_exact(&mut head)).is_ok() {
        let size = u64::from(u32::from_le_bytes(head[8..].try_into().unwrap()));
        if at + 12 + size > end { break }
        out.push((i64::from_le_bytes(head[..8].try_into().unwrap()), at + 12, size as usize));
        at += 12 + size;
    }
    out
}

fn record(me: &std::sync::Weak<Station>, camera: i64, job: &Mutex<Job>) {
    let (mut before, mut open): (VecDeque<(i64, Vec<u8>)>, Option<Open>) = (VecDeque::new(), None);
    let mut quiet = Duration::ZERO;
    loop {
        let began = Instant::now();
        let Some(s) = me.upgrade() else { return };
        let (mode, until, event, stop) = { let j = job.lock().unwrap_or_else(|e| e.into_inner()); (j.mode.clone(), j.until, j.event, j.stop) };
        if stop { if let Some(o) = open { close(&s, camera, o) } return }
        let picture = s.frame(camera).ok();
        let at = now();
        let wanted = mode == "always" || at < until;
        // Ended for its length, its mode, or because nothing was wanted any more.
        if open.as_ref().is_some_and(|o| !wanted || at - o.from > LONGEST || at - o.last > 15_000 || (o.reason == "always") != (mode == "always")) { if let Some(o) = open.take() { close(&s, camera, o) } }
        match picture {
            Some(j) => {
                quiet = Duration::ZERO;
                if wanted {
                    let mut o = match open.take() { Some(o) => o, None => match start(&s, camera, before.front().map_or(at, |b| b.0), if mode == "always" { "always" } else { "event" }, if mode == "always" { 0 } else { event }) { Ok(o) => o, Err(e) => { eprintln!("recording: {e}"); std::thread::sleep(Duration::from_secs(5)); continue } } };
                    let mut all: Vec<(i64, Vec<u8>)> = before.drain(..).collect();
                    all.push((at, j));
                    let mut ok = true;
                    for (at, j) in all { ok &= put(&s, &mut o, at, &j).is_ok() }
                    if ok { open = Some(o) } else { eprintln!("recording: the disk takes nothing"); close(&s, camera, o); std::thread::sleep(Duration::from_secs(5)) }
                } else {
                    before.push_back((at, j));
                    while before.front().is_some_and(|b| at - b.0 > BEFORE) { before.pop_front(); }
                }
            }
            // A camera that is away is asked less and less often.
            None => quiet = (quiet + Duration::from_secs(1)).min(Duration::from_secs(10)),
        }
        drop(s);
        std::thread::sleep(PAUSE.saturating_sub(began.elapsed()).max(Duration::from_millis(20)) + quiet);
    }
}
fn start(s: &Station, camera: i64, from: i64, reason: &'static str, event: i64) -> std::io::Result<Open> {
    std::fs::create_dir_all(s.recordings_folder())?;
    let path = format!("{camera}-{from}.rec");
    Ok(Open { file: File::create(s.recordings_folder().join(&path))?, path, from, last: from, frames: 0, size: 0, event, reason })
}
fn put(s: &Station, o: &mut Open, at: i64, jpeg: &[u8]) -> std::io::Result<()> {
    let sealed = s.vault.lock(jpeg);
    let mut b = at.to_le_bytes().to_vec();
    b.extend((sealed.len() as u32).to_le_bytes());
    b.extend(sealed);
    o.file.write_all(&b)?;
    o.last = at; o.frames += 1; o.size += b.len() as i64;
    Ok(())
}
fn close(s: &Station, camera: i64, o: Open) {
    let r = s.work(|c| {
        c.execute("INSERT INTO recordings (id, camera, starts, ends, reason, event, frames, size, path) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)", params![c.next("recordings")?, camera, stamp(o.from), stamp(o.last), o.reason, o.event, o.frames, o.size, &o.path])?;
        Ok(())
    });
    if let Err(Fail(_, e)) = r { eprintln!("recording {}: {e}", o.path) }
    s.changed();
}

/// Width and height from a JPEG's frame header.
fn size_of(j: &[u8]) -> (u32, u32) {
    let mut i = 2;
    while i + 9 < j.len() && j[i] == 0xff {
        if (0xc0..=0xc3).contains(&j[i + 1]) { return (u32::from(j[i + 7]) << 8 | u32::from(j[i + 8]), u32::from(j[i + 5]) << 8 | u32::from(j[i + 6])) }
        i += 2 + (usize::from(j[i + 2]) << 8 | usize::from(j[i + 3]));
    }
    (0, 0)
}
/// Motion JPEG in AVI, at the mean speed the pictures were taken with.
fn avi(all: &[(i64, Vec<u8>)]) -> Vec<u8> {
    let (w, h) = size_of(&all[0].1);
    let n = all.len() as u32;
    let each = if n > 1 { ((all[n as usize - 1].0 - all[0].0).max(1) * 1000 / i64::from(n - 1)) as u32 } else { 333_000 };
    let most = all.iter().map(|f| f.1.len()).max().unwrap_or(0) as u32 + 8;
    let words = |v: &[u32]| v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let chunk = |id: &[u8; 4], b: &[u8]| { let mut o = id.to_vec(); o.extend((b.len() as u32).to_le_bytes()); o.extend(b); if b.len() % 2 == 1 { o.push(0) } o };
    let list = |id: &[u8; 4], parts: &[Vec<u8>]| { let mut b = id.to_vec(); for p in parts { b.extend(p) } chunk(b"LIST", &b) };
    let main = words(&[each, 0, 0, 0x10, n, 0, 1, most, w, h, 0, 0, 0, 0]);
    let mut stream = b"vidsMJPG".to_vec();
    stream.extend(words(&[0, 0, 0, each, 1_000_000, 0, n, most, u32::MAX, 0, 0, h << 16 | w]));
    let mut format = words(&[40, w, h, 24 << 16 | 1]);
    format.extend(b"MJPG");
    format.extend(words(&[w * h * 3, 0, 0, 0, 0]));
    let head = list(b"hdrl", &[chunk(b"avih", &main), list(b"strl", &[chunk(b"strh", &stream), chunk(b"strf", &format)])]);
    let (mut movie, mut places, mut at) = (vec![], vec![], 4u32);
    for (_, j) in all { let c = chunk(b"00dc", j); places.extend(b"00dc"); places.extend(words(&[0x10, at, j.len() as u32])); at += c.len() as u32; movie.push(c) }
    let mut b = b"AVI ".to_vec();
    b.extend(head); b.extend(list(b"movi", &movie)); b.extend(chunk(b"idx1", &places));
    chunk(b"RIFF", &b)
}

#[cfg(test)]
#[test]
fn an_avi_holds_every_picture() {
    let j = [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 48, 0, 64, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9, 1];
    assert_eq!(size_of(&j), (64, 48));
    let b = avi(&[(0, j.to_vec()), (500, j.to_vec()), (1000, j.to_vec())]);
    assert_eq!((&b[..4], &b[8..12], u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize), (&b"RIFF"[..], &b"AVI "[..], b.len() - 8));
    assert_eq!(b.windows(4).filter(|w| *w == b"00dc").count(), 6);
}
