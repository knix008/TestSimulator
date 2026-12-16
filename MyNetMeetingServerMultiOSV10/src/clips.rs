//! Clips: short videos someone records of the screen or the camera and shows to others without a
//! meeting. clips.json lists them; the video is clips/<id>.webm, its picture clips/<id>.jpg.
//!
//! A browser's recorder writes a film without its length and without an index, so a player cannot
//! go to a place in it. `tidy` writes it again with both (the frames stay as they are).

use crate::srec::{element, float, id_bytes, text, uint};
use crate::webm::{children, Demuxer, Event};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

pub const PER_PERSON: usize = 500;
pub const MAX_COMMENTS: usize = 500;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Comment {
    pub id: u64,
    pub from: String,
    pub name: String,
    pub text: String,
    pub at: u64,
    /// The place in the video it is about (ms).
    pub ms: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Clip {
    pub id: String,
    pub title: String,
    /// Who made it (a person of team chat, teamchat.rs).
    pub owner: String,
    pub owner_name: String,
    pub at: u64,
    pub bytes: u64,
    pub ms: u64,
    /// Everyone on the server may watch it.
    pub everyone: bool,
    /// Single people who may watch it.
    pub members: BTreeSet<String>,
    /// Anyone with the link may watch it (the link carries the key).
    pub link: bool,
    pub key: String,
    pub views: u64,
    pub poster: bool,
    pub comments: Vec<Comment>,
    pub next: u64,
}

impl Clip {
    pub fn opens(&self, who: &str) -> bool {
        self.owner == who || self.everyone || self.members.contains(who)
    }

    pub fn view(&self, who: &str) -> Value {
        let mine = self.owner == who;
        let mut v = json!({
            "id": self.id, "title": self.title, "by": self.owner_name, "mine": mine, "at": self.at, "bytes": self.bytes, "ms": self.ms,
            "everyone": self.everyone, "link": self.link, "views": self.views, "poster": self.poster,
            "comments": self.comments.iter().map(|c| json!({ "id": c.id, "name": c.name, "text": c.text, "at": c.at, "ms": c.ms, "mine": c.from == who })).collect::<Vec<_>>(),
        });
        if mine {
            v["members"] = json!(self.members);
            v["url"] = if self.link { json!(format!("/clip/{}?k={}", self.id, self.key)) } else { Value::Null };
        }
        v
    }
}

/// A film written again with its length and an index of its key frames: returns its length in ms.
pub fn tidy(from: &Path, to: &Path) -> Result<u64, String> {
    let disk = |e: std::io::Error| format!("files.disk: {e}");
    let mut input = std::fs::File::open(from).map_err(disk)?;
    let mut film = Film { out: BufWriter::with_capacity(256 * 1024, std::fs::File::create(to).map_err(disk)?), at: 0, segment: 0, start: None, last: 0, step: 0, cluster: None, cues: Vec::new(), holes: [0; 3], video: None, audio: false };
    let mut demux = Demuxer::new();
    let mut chunk = vec![0u8; 256 * 1024];
    loop {
        let n = input.read(&mut chunk).map_err(disk)?;
        if n == 0 {
            break;
        }
        for e in demux.push(&chunk[..n]) {
            match e {
                Event::Head(head) => film.head(&head, &demux).map_err(disk)?,
                Event::Frame { track, ms, key, data } => film.frame(track, ms, key, &data).map_err(disk)?,
                _ => {}
            }
        }
        if demux.broken {
            return Err("clip.badVideo".into());
        }
    }
    if film.start.is_none() || film.video.is_none() {
        return Err("clip.badVideo".into());
    }
    film.finish().map_err(disk)
}

struct Film {
    out: BufWriter<std::fs::File>,
    at: u64,
    /// Where the segment's content starts (the index counts from there).
    segment: u64,
    start: Option<i64>,
    last: i64,
    step: i64,
    /// The cluster being made: its time, its blocks.
    cluster: Option<(i64, Vec<u8>)>,
    /// Key frames: (time, the cluster's place).
    cues: Vec<(u64, u64)>,
    /// What is known only at the end: the segment's size, the index's place, the length.
    holes: [u64; 3],
    video: Option<u64>,
    audio: bool,
}

impl Film {
    fn put(&mut self, b: &[u8]) -> std::io::Result<()> {
        self.at += b.len() as u64;
        self.out.write_all(b)
    }

    fn head(&mut self, head: &[u8], demux: &Demuxer) -> std::io::Result<()> {
        self.video = demux.tracks.iter().find(|t| t.video).map(|t| t.number);
        self.audio = demux.tracks.iter().any(|t| !t.video);
        self.put(&element(0x1A45_DFA3, &[uint(0x4286, 1), uint(0x42F7, 1), uint(0x42F2, 4), uint(0x42F3, 8), text(0x4282, "webm"), uint(0x4287, 4), uint(0x4285, 2)].concat()))?;
        self.put(&id_bytes(0x1853_8067))?;
        self.holes[0] = self.at;
        self.put(&[0x01, 0, 0, 0, 0, 0, 0, 0])?;
        self.segment = self.at;
        // Where the index is (its place is eight bytes, filled in at the end).
        let seek = element(0x114D_9B74, &element(0x4DBB, &[element(0x53AB, &id_bytes(0x1C53_BB6B)), element(0x53AC, &[0; 8])].concat()));
        self.put(&seek)?;
        self.holes[1] = self.at - 8;
        let info = element(0x1549_A966, &[uint(0x2A_D7B1, 1_000_000), text(0x4D80, "MyNetMeetingServer"), text(0x5741, "MyNetMeetingServer"), float(0x4489, 0.0)].concat());
        self.put(&info)?;
        self.holes[2] = self.at - 8;
        // The tracks as the recorder described them: they are in its segment.
        let segment = head.windows(4).position(|w| w == [0x18, 0x53, 0x80, 0x67]).map(|p| p + 4).unwrap_or(0);
        let size = head.get(segment).map_or(0, |b| b.leading_zeros() as usize + 1);
        let tracks = children(head.get(segment + size..).unwrap_or(&[])).into_iter().find(|(id, _)| *id == 0x1654_AE6B).map(|(_, d)| d.to_vec()).unwrap_or_default();
        self.put(&element(0x1654_AE6B, &tracks))
    }

    fn frame(&mut self, track: u64, ms: i64, key: bool, data: &[u8]) -> std::io::Result<()> {
        if track == 0 || track > 126 {
            return Ok(());
        }
        let start = *self.start.get_or_insert(ms);
        let ms = (ms - start).max(0);
        let video = self.video == Some(track);
        let new = match &self.cluster {
            None => true,
            Some((t, b)) => (video && key && ms > *t) || ms - t > 30_000 || b.len() > 32 * 1024 * 1024,
        };
        if new {
            self.close()?;
            self.cluster = Some((ms, Vec::new()));
            // The first one is always in it: a player without a place for the beginning does not start.
            if self.cues.is_empty() || (key && (video || !self.audio)) {
                self.cues.push((ms as u64, self.at - self.segment));
            }
        }
        if video && ms > self.last {
            self.step = (ms - self.last).min(1000);
        }
        self.last = self.last.max(ms);
        let Some((t, blocks)) = &mut self.cluster else { return Ok(()) };
        let mut block = vec![0x80 | track as u8];
        block.extend_from_slice(&((ms - *t).clamp(-32_768, 32_767) as i16).to_be_bytes());
        block.push(if key { 0x80 } else { 0 });
        block.extend_from_slice(data);
        blocks.extend(element(0xA3, &block));
        Ok(())
    }

    fn close(&mut self) -> std::io::Result<()> {
        let Some((t, blocks)) = self.cluster.take() else { return Ok(()) };
        self.put(&element(0x1F43_B675, &[uint(0xE7, t as u64), blocks].concat()))
    }

    fn finish(mut self) -> std::io::Result<u64> {
        self.close()?;
        let index = self.at - self.segment;
        let track = self.video.unwrap_or(1);
        let points: Vec<u8> = self.cues.iter().flat_map(|(ms, place)| element(0xBB, &[uint(0xB3, *ms), element(0xB7, &[uint(0xF7, track), uint(0xF1, *place)].concat())].concat())).collect();
        self.put(&element(0x1C53_BB6B, &points))?;
        let length = (self.last + self.step).max(1) as u64;
        let size = self.at - self.segment;
        let mut fill = |at: u64, bytes: &[u8]| -> std::io::Result<()> {
            self.out.seek(SeekFrom::Start(at))?;
            self.out.write_all(bytes)
        };
        fill(self.holes[0] + 1, &size.to_be_bytes()[1..])?;
        fill(self.holes[1], &index.to_be_bytes())?;
        fill(self.holes[2], &(length as f64).to_be_bytes())?;
        self.out.flush()?;
        Ok(length)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recorders_film_gets_its_length_and_an_index() {
        let dir = std::env::temp_dir().join(format!("mymeet-clip-{}", rand::random::<u32>()));
        std::fs::create_dir_all(&dir).unwrap();
        let (raw, out) = (dir.join("raw"), dir.join("out"));
        std::fs::write(&raw, crate::webm::tests::sample()).unwrap();
        let frames = |p: &Path| {
            let mut d = Demuxer::new();
            let all = d.push(&std::fs::read(p).unwrap());
            assert!(!d.broken);
            all.into_iter().filter_map(|e| if let Event::Frame { track, ms, key, data } = e { Some((track, ms, key, data)) } else { None }).collect::<Vec<_>>()
        };
        let ms = tidy(&raw, &out).unwrap();
        let (a, b) = (frames(&raw), frames(&out));
        let first = a[0].1;
        assert_eq!(a.iter().map(|f| (f.0, f.1 - first, f.2, f.3.clone())).collect::<Vec<_>>(), b, "every frame, as it was");
        assert!(ms as i64 >= b.last().unwrap().1, "{ms}");
        // The index names the clusters' places.
        let bytes = std::fs::read(&out).unwrap();
        let seg = bytes.windows(4).position(|w| w == [0x18, 0x53, 0x80, 0x67]).unwrap() + 4;
        let size = u64::from_be_bytes([0, bytes[seg + 1], bytes[seg + 2], bytes[seg + 3], bytes[seg + 4], bytes[seg + 5], bytes[seg + 6], bytes[seg + 7]]);
        assert_eq!(size as usize, bytes.len() - seg - 8);
        let body = &bytes[seg + 8..];
        let parts = children(body);
        assert_eq!(parts.iter().map(|p| p.0).collect::<Vec<_>>().first(), Some(&0x114D_9B74));
        let cues = children(parts.last().unwrap().1);
        assert_eq!(parts.last().unwrap().0, 0x1C53_BB6B);
        assert!(!cues.is_empty());
        for (_, c) in cues {
            let place = children(children(c)[1].1)[1].1.iter().fold(0usize, |a, b| (a << 8) | *b as usize);
            assert_eq!(body[place..place + 4], [0x1F, 0x43, 0xB6, 0x75]);
        }
        // A film of a canvas: its pictures do not say which are whole, and the sound begins first.
        std::fs::write(&raw, crate::webm::tests::canvas_sample()).unwrap();
        tidy(&raw, &out).unwrap();
        let bytes = std::fs::read(&out).unwrap();
        let body = &bytes[bytes.windows(4).position(|w| w == [0x18, 0x53, 0x80, 0x67]).unwrap() + 12..];
        let times: Vec<u8> = children(children(body).last().unwrap().1).into_iter().map(|(_, c)| children(c)[0].1.last().copied().unwrap()).collect();
        assert_eq!(times, [0, 4, 60], "the beginning and each whole picture");
        std::fs::write(&raw, b"not a film").unwrap();
        assert!(tidy(&raw, &out).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
