//! Recording on the server (no window needed): the media router (sfu.rs) hands every frame of a
//! recorded meeting here. Each person's stream (camera with its microphone, a shared screen) becomes
//! its own WebM file (Matroska when the video is H.264), all on the meeting's one timeline: the
//! manifest says where each file starts. When the recording ends the files, the manifest and the
//! meeting's text go into one ZIP file, which is the cloud recording people download.
//!
//! Nothing is decoded: the frames are written as they came (Opus, VP8, VP9, H.264, AV1).

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

// ───────── Matroska / WebM writing

fn vint_size(n: u64) -> Vec<u8> {
    // Always eight bytes: simple, and any size fits.
    let mut v = vec![0x01];
    v.extend_from_slice(&n.to_be_bytes()[1..]);
    v
}

pub(crate) fn id_bytes(id: u32) -> Vec<u8> {
    let b = id.to_be_bytes();
    let skip = b.iter().position(|x| *x != 0).unwrap_or(3);
    b[skip..].to_vec()
}

pub(crate) fn element(id: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = id_bytes(id);
    out.extend(vint_size(payload.len() as u64));
    out.extend_from_slice(payload);
    out
}

pub(crate) fn uint(id: u32, v: u64) -> Vec<u8> {
    let b = v.to_be_bytes();
    let skip = b.iter().position(|x| *x != 0).unwrap_or(7);
    element(id, &b[skip..])
}

pub(crate) fn float(id: u32, v: f64) -> Vec<u8> {
    element(id, &v.to_be_bytes())
}

pub(crate) fn text(id: u32, v: &str) -> Vec<u8> {
    element(id, v.as_bytes())
}

/// The codecs the router may hand over.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Codec {
    Opus,
    Vp8,
    Vp9,
    H264,
    Av1,
}

impl Codec {
    pub fn from_str0m(c: str0m::format::Codec) -> Option<Codec> {
        use str0m::format::Codec as C;
        Some(match c {
            C::Opus => Codec::Opus,
            C::Vp8 => Codec::Vp8,
            C::Vp9 => Codec::Vp9,
            C::H264 => Codec::H264,
            C::Av1 => Codec::Av1,
            _ => return None,
        })
    }

    fn video(self) -> bool {
        self != Codec::Opus
    }

    fn id(self) -> &'static str {
        match self {
            Codec::Opus => "A_OPUS",
            Codec::Vp8 => "V_VP8",
            Codec::Vp9 => "V_VP9",
            Codec::H264 => "V_MPEG4/ISO/AVC",
            Codec::Av1 => "V_AV1",
        }
    }
}

/// One track of a file: its codec and what its header needs.
#[derive(Clone, Debug)]
pub struct TrackDef {
    pub number: u64,
    pub codec: Codec,
    pub width: u32,
    pub height: u32,
    /// H.264: the AVC configuration (SPS, PPS) from the first key frame.
    pub private: Vec<u8>,
}

/// A picture's width and height, always eight bytes (they are written again when they grow).
fn size_bytes(width: u32, height: u32) -> Vec<u8> {
    let two = |n: u32| (n.clamp(16, 65_535) as u16).to_be_bytes();
    let (w, h) = (two(width), two(height));
    vec![0xB0, 0x82, w[0], w[1], 0xBA, 0x82, h[0], h[1]]
}

/// A Matroska file written as frames come (unknown sizes, like a browser's recorder makes).
pub struct MkvWriter {
    out: BufWriter<File>,
    cluster: Option<u64>,
    last_key_cluster: u64,
    pub bytes: u64,
    pub last_ms: u64,
    /// Where each video track's width and height stand in the file, and the largest seen.
    sizes: Vec<(u64, u64, u32, u32, bool)>,
}

impl MkvWriter {
    pub fn create(path: &Path, tracks: &[TrackDef]) -> std::io::Result<MkvWriter> {
        let matroska = tracks.iter().any(|t| t.codec == Codec::H264);
        let mut head = element(
            0x1A45_DFA3,
            &[uint(0x4286, 1), uint(0x42F7, 1), uint(0x42F2, 4), uint(0x42F3, 8), text(0x4282, if matroska { "matroska" } else { "webm" }), uint(0x4287, 4), uint(0x4285, 2)].concat(),
        );
        head.extend(id_bytes(0x1853_8067));
        head.extend_from_slice(&[0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
        head.extend(element(0x1549_A966, &[uint(0x2A_D7B1, 1_000_000), text(0x4D80, "MyNetMeetingServer"), text(0x5741, "MyNetMeetingServer")].concat()));
        let mut entries: Vec<Vec<u8>> = Vec::new();
        let mut size_at = Vec::new();
        for t in tracks {
            let mut e = vec![uint(0xD7, t.number), uint(0x73C5, t.number), uint(0x83, if t.codec.video() { 1 } else { 2 }), text(0x86, t.codec.id())];
            match t.codec {
                Codec::Opus => {
                    // OpusHead: version 1, two channels, pre-skip 312, 48 kHz, gain 0, mapping 0.
                    let mut head = b"OpusHead".to_vec();
                    head.extend_from_slice(&[1, 2]);
                    head.extend_from_slice(&312u16.to_le_bytes());
                    head.extend_from_slice(&48_000u32.to_le_bytes());
                    head.extend_from_slice(&[0, 0, 0]);
                    e.push(element(0x63A2, &head));
                    e.push(uint(0x56AA, 6_500_000));
                    e.push(uint(0x56BB, 80_000_000));
                    e.push(element(0xE1, &[float(0xB5, 48_000.0), uint(0x9F, 2)].concat()));
                }
                _ => {
                    if !t.private.is_empty() {
                        e.push(element(0x63A2, &t.private));
                    }
                    e.push(element(0xE0, &size_bytes(t.width, t.height)));
                }
            }
            entries.push(element(0xAE, &e.concat()));
            if t.codec.video() {
                // The size is the last thing in the entry.
                size_at.push((t, entries.iter().map(Vec::len).sum::<usize>() - 8));
            }
        }
        let entries = entries.concat();
        head.extend(element(0x1654_AE6B, &entries));
        let base = head.len() - entries.len();
        let sizes = size_at.iter().map(|(t, at)| (t.number, (base + at) as u64, t.width, t.height, false)).collect();
        let mut out = BufWriter::with_capacity(256 * 1024, File::create(path)?);
        out.write_all(&head)?;
        Ok(MkvWriter { out, cluster: None, last_key_cluster: 0, bytes: head.len() as u64, last_ms: 0, sizes })
    }

    /// A video track's picture got this large (a camera starts small and grows): the header, written
    /// with the first size, gets the largest one when the file ends.
    pub fn picture(&mut self, track: u64, width: u32, height: u32) {
        if let Some(s) = self.sizes.iter_mut().find(|s| s.0 == track) {
            if u64::from(width) * u64::from(height) > u64::from(s.2) * u64::from(s.3) {
                (s.2, s.3, s.4) = (width, height, true);
            }
        }
    }

    /// One frame at `ms` (from the file's start). A new cluster starts at a video key frame (at most
    /// once a second) and before the block's offset would no longer fit.
    pub fn frame(&mut self, track: u64, ms: u64, key: bool, video: bool, data: &[u8]) -> std::io::Result<()> {
        let start_new = match self.cluster {
            None => true,
            Some(c) => ms >= c + 30_000 || (video && key && ms >= self.last_key_cluster + 1_000 && ms > c) || ms + 30_000 < c,
        };
        if start_new {
            let mut c = id_bytes(0x1F43_B675);
            c.extend_from_slice(&[0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
            c.extend(uint(0xE7, ms));
            self.out.write_all(&c)?;
            self.bytes += c.len() as u64;
            self.cluster = Some(ms);
            if video && key {
                self.last_key_cluster = ms;
            }
        }
        let rel = (ms as i64 - self.cluster.unwrap_or(0) as i64).clamp(i64::from(i16::MIN), i64::from(i16::MAX)) as i16;
        let mut block = vec![0x80 | track as u8];
        block.extend_from_slice(&rel.to_be_bytes());
        block.push(if key { 0x80 } else { 0 });
        block.extend_from_slice(data);
        let e = element(0xA3, &block);
        self.out.write_all(&e)?;
        self.bytes += e.len() as u64;
        self.last_ms = self.last_ms.max(ms);
        Ok(())
    }

    pub fn finish(mut self) -> std::io::Result<u64> {
        for (_, at, w, h, _) in self.sizes.iter().filter(|s| s.4) {
            self.out.seek(std::io::SeekFrom::Start(*at))?;
            self.out.write_all(&size_bytes(*w, *h))?;
        }
        self.out.flush()?;
        Ok(self.bytes)
    }
}

// ───────── what the frames say about themselves

/// Whether a VP9 frame is a key frame (its uncompressed header).
pub fn vp9_key(d: &[u8]) -> bool {
    let Some(&b) = d.first() else { return false };
    if b >> 6 != 2 {
        return false;
    }
    let profile = ((b >> 5) & 1) | (((b >> 4) & 1) << 1);
    let mut bit = 4;
    if profile == 3 {
        bit += 1;
    }
    let get = |i: usize| (b >> (7 - i)) & 1;
    if bit > 7 || get(bit) == 1 {
        return false; // show_existing_frame
    }
    bit += 1;
    bit <= 7 && get(bit) == 0
}

/// A VP8 key frame and its size.
pub fn vp8_key(d: &[u8]) -> Option<(u32, u32)> {
    if d.len() < 10 || d[0] & 1 != 0 || d[3..6] != [0x9D, 0x01, 0x2A] {
        return None;
    }
    let w = u32::from(u16::from_le_bytes([d[6], d[7]]) & 0x3FFF);
    let h = u32::from(u16::from_le_bytes([d[8], d[9]]) & 0x3FFF);
    Some((w, h))
}

// ───────── one recorded meeting

/// A file a recording made, for the manifest.
#[derive(Clone, Debug)]
pub struct FileInfo {
    pub file: String,
    pub person: u64,
    pub stream: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub audio: bool,
    pub video: bool,
    pub bytes: u64,
}

struct Frame {
    mid: String,
    ms: u64,
    key: bool,
    data: Vec<u8>,
}

struct TrackState {
    mid: String,
    codec: Codec,
    /// RTP media time (seconds) and timeline ms of this track's first frame.
    base: Option<(f64, u64)>,
    keyed: bool,
    width: u32,
    height: u32,
    private: Vec<u8>,
    /// Its number in the file being written (0: not in it).
    number: u64,
}

struct StreamRec {
    person: u64,
    stream: String,
    since: Instant,
    tracks: Vec<TrackState>,
    pending: Vec<Frame>,
    writer: Option<(MkvWriter, String, u64)>,
    info: Option<FileInfo>,
}

/// What runs when every file of a recording is closed (the hub lists them).
pub type OnClose = Box<dyn FnOnce(Vec<FileInfo>) + Send>;

pub struct MeetingRec {
    pub dir: PathBuf,
    start: Instant,
    streams: Vec<StreamRec>,
    pub files: Vec<FileInfo>,
    seq: u32,
    pub on_close: Option<OnClose>,
}

/// What the router knows of a frame.
pub struct In<'a> {
    pub person: u64,
    pub stream: &'a str,
    pub mid: &'a str,
    pub codec: Codec,
    /// The RTP time in seconds (the track's own clock).
    pub rtp_secs: f64,
    pub arrived: Instant,
    pub key: Option<bool>,
    pub data: &'a [u8],
}

impl MeetingRec {
    pub fn new(dir: PathBuf, on_close: Box<dyn FnOnce(Vec<FileInfo>) + Send>) -> MeetingRec {
        let _ = std::fs::create_dir_all(&dir);
        MeetingRec { dir, start: Instant::now(), streams: Vec::new(), files: Vec::new(), seq: 0, on_close: Some(on_close) }
    }

    /// Takes a frame; true when the stream's video needs a key frame to begin with.
    pub fn frame(&mut self, f: In) -> bool {
        let now_ms = f.arrived.saturating_duration_since(self.start).as_millis() as u64;
        let si = match self.streams.iter().position(|s| s.person == f.person && s.stream == f.stream) {
            Some(i) => i,
            None => {
                self.streams.push(StreamRec { person: f.person, stream: f.stream.to_string(), since: Instant::now(), tracks: Vec::new(), pending: Vec::new(), writer: None, info: None });
                self.streams.len() - 1
            }
        };
        // A track that changed its codec is a new track.
        let changed = self.streams[si].tracks.iter().any(|t| t.mid == f.mid && t.codec != f.codec);
        if changed {
            self.rotate(si);
            self.streams[si].tracks.retain(|t| t.mid != f.mid);
        }
        if !self.streams[si].tracks.iter().any(|t| t.mid == f.mid) {
            self.streams[si].tracks.push(TrackState { mid: f.mid.to_string(), codec: f.codec, base: None, keyed: false, width: 0, height: 0, private: Vec::new(), number: 0 });
        }
        let ti = self.streams[si].tracks.iter().position(|t| t.mid == f.mid).unwrap_or(0);
        let (key, mut data) = match f.codec {
            Codec::Opus => (true, f.data.to_vec()),
            Codec::Vp8 => {
                let k = vp8_key(f.data);
                if let Some((w, h)) = k {
                    let t = &mut self.streams[si].tracks[ti];
                    t.width = w;
                    t.height = h;
                }
                (k.is_some(), f.data.to_vec())
            }
            Codec::Vp9 => (f.key.unwrap_or_else(|| vp9_key(f.data)), f.data.to_vec()),
            Codec::Av1 => (f.key.unwrap_or(false), f.data.to_vec()),
            Codec::H264 => {
                let key = f.key.unwrap_or(false);
                if key {
                    if let Some(c) = crate::rtmp::avc_config(f.data) {
                        if self.streams[si].tracks[ti].private != c {
                            // Another picture size has another configuration: a new file part.
                            if self.streams[si].tracks[ti].number != 0 {
                                self.rotate(si);
                            }
                            self.streams[si].tracks[ti].private = c;
                        }
                    }
                }
                (key, crate::rtmp::to_avcc(f.data))
            }
        };
        {
            let t = &mut self.streams[si].tracks[ti];
            if f.codec.video() && !t.keyed {
                if !key || (f.codec == Codec::H264 && t.private.is_empty()) {
                    return true;
                }
                t.keyed = true;
                if f.codec == Codec::Av1 && t.private.is_empty() {
                    t.private = vec![0x81, 0x08, 0x0C, 0x00];
                }
            }
        }
        let ms = {
            let t = &mut self.streams[si].tracks[ti];
            let (base_rtp, base_ms) = *t.base.get_or_insert((f.rtp_secs, now_ms));
            let d = ((f.rtp_secs - base_rtp) * 1000.0).round();
            // A jump of the RTP clock (a new source): start counting from here.
            if !(-5_000.0..=36_000_000.0).contains(&d) {
                t.base = Some((f.rtp_secs, now_ms));
                now_ms
            } else {
                (base_ms as i64 + d as i64).max(0) as u64
            }
        };
        let s = &mut self.streams[si];
        let in_file = s.tracks[ti].number != 0;
        if s.writer.is_some() && !in_file {
            // A track the file has no place for: a new file part.
            self.rotate(si);
        }
        let s = &mut self.streams[si];
        if s.writer.is_none() {
            s.pending.push(Frame { mid: f.mid.to_string(), ms, key, data: std::mem::take(&mut data) });
            if s.pending.len() > 1500 {
                s.pending.remove(0);
            }
            self.maybe_open(si);
            return false;
        }
        self.write(si, ti, ms, key, &data);
        false
    }

    /// Opens a stream's file once every video track has its key frame (or after three seconds).
    fn maybe_open(&mut self, si: usize) {
        let s = &self.streams[si];
        let videos_ready = s.tracks.iter().filter(|t| t.codec.video()).all(|t| t.keyed);
        let any = !s.pending.is_empty();
        let waited = s.since.elapsed().as_millis();
        if !any || (!(videos_ready && waited >= 400) && waited < 3_000) {
            return;
        }
        self.seq += 1;
        let seq = self.seq;
        let s = &mut self.streams[si];
        let ready: Vec<usize> = s.tracks.iter().enumerate().filter(|(_, t)| !t.codec.video() || t.keyed).map(|(i, _)| i).collect();
        let mut defs = Vec::new();
        for (n, &i) in ready.iter().enumerate() {
            let t = &mut s.tracks[i];
            t.number = n as u64 + 1;
            defs.push(TrackDef { number: t.number, codec: t.codec, width: t.width, height: t.height, private: t.private.clone() });
        }
        let ext = if defs.iter().any(|d| d.codec == Codec::H264) { "mkv" } else { "webm" };
        let short: String = s.stream.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect();
        let name = format!("{seq:02}-person{}-{}.{ext}", s.person, if short.is_empty() { "stream".into() } else { short });
        let mut pending = std::mem::take(&mut s.pending);
        pending.sort_by_key(|p| p.ms);
        let start = pending.first().map(|p| p.ms).unwrap_or(0);
        let Ok(w) = MkvWriter::create(&self.dir.join(&name), &defs) else { return };
        s.info = Some(FileInfo { file: name.clone(), person: s.person, stream: s.stream.clone(), start_ms: start, end_ms: start, audio: defs.iter().any(|d| !d.codec.video()), video: defs.iter().any(|d| d.codec.video()), bytes: 0 });
        s.writer = Some((w, name, start));
        for p in pending {
            if let Some(ti) = self.streams[si].tracks.iter().position(|t| t.mid == p.mid && t.number != 0) {
                self.write(si, ti, p.ms, p.key, &p.data);
            }
        }
    }

    fn write(&mut self, si: usize, ti: usize, ms: u64, key: bool, data: &[u8]) {
        let s = &mut self.streams[si];
        let (number, video) = (s.tracks[ti].number, s.tracks[ti].codec.video());
        if let Some((w, _, start)) = &mut s.writer {
            let rel = ms.saturating_sub(*start);
            if video && key {
                w.picture(number, s.tracks[ti].width, s.tracks[ti].height);
            }
            if w.frame(number, rel, key, video, data).is_err() {
                s.writer = None;
                return;
            }
            if let Some(i) = &mut s.info {
                i.end_ms = i.end_ms.max(ms);
            }
        }
    }

    /// Closes a stream's file (a new one starts with the next frames).
    fn rotate(&mut self, si: usize) {
        let s = &mut self.streams[si];
        if let Some((w, _, _)) = s.writer.take() {
            let bytes = w.finish().unwrap_or(0);
            if let Some(mut i) = s.info.take() {
                i.bytes = bytes;
                self.files.push(i);
            }
        }
        for t in &mut s.tracks {
            t.number = 0;
        }
        s.since = Instant::now();
    }

    /// The recording ends: every file is closed; streams still waiting write what they have.
    pub fn close(mut self) -> (Vec<FileInfo>, Option<OnClose>) {
        for si in 0..self.streams.len() {
            if self.streams[si].writer.is_none() && !self.streams[si].pending.is_empty() {
                self.streams[si].since = Instant::now() - std::time::Duration::from_secs(10);
                self.maybe_open(si);
            }
            self.rotate(si);
        }
        let cb = self.on_close.take();
        (std::mem::take(&mut self.files), cb)
    }
}

// ───────── the ZIP the recording is downloaded as

struct Crc {
    table: [u32; 256],
}

impl Crc {
    fn new() -> Crc {
        let mut table = [0u32; 256];
        for (i, t) in table.iter_mut().enumerate() {
            let mut c = i as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            }
            *t = c;
        }
        Crc { table }
    }

    fn update(&self, crc: u32, data: &[u8]) -> u32 {
        let mut c = !crc;
        for &b in data {
            c = self.table[((c ^ u32::from(b)) & 0xFF) as usize] ^ (c >> 8);
        }
        !c
    }
}

/// What goes into the ZIP: a file on disk or bytes.
pub enum Entry {
    Path(String, PathBuf),
    Bytes(String, Vec<u8>),
}

/// Writes a ZIP (stored, no compression: the media is compressed already) with ZIP64 records for
/// files or archives over 4 GB. Returns its size.
pub fn zip(out_path: &Path, entries: &[Entry]) -> std::io::Result<u64> {
    let crc = Crc::new();
    let mut out = BufWriter::with_capacity(1 << 20, File::create(out_path)?);
    let mut central = Vec::new();
    let mut offset: u64 = 0;
    let (time, date) = dos_now();
    for e in entries {
        let (name, size, sum) = match e {
            Entry::Path(n, p) => {
                let mut f = File::open(p)?;
                let mut sum = 0u32;
                let mut buf = vec![0u8; 1 << 20];
                let mut size = 0u64;
                loop {
                    let k = f.read(&mut buf)?;
                    if k == 0 {
                        break;
                    }
                    sum = crc.update(sum, &buf[..k]);
                    size += k as u64;
                }
                (n.clone(), size, sum)
            }
            Entry::Bytes(n, b) => (n.clone(), b.len() as u64, crc.update(0, b)),
        };
        let big = size >= 0xFFFF_FFFF || offset >= 0xFFFF_FFFF;
        let mut local = Vec::new();
        local.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        local.extend_from_slice(&(if big { 45u16 } else { 20u16 }).to_le_bytes());
        local.extend_from_slice(&0x0800u16.to_le_bytes());
        local.extend_from_slice(&0u16.to_le_bytes());
        local.extend_from_slice(&time.to_le_bytes());
        local.extend_from_slice(&date.to_le_bytes());
        local.extend_from_slice(&sum.to_le_bytes());
        let small = if big { 0xFFFF_FFFFu32 } else { size as u32 };
        local.extend_from_slice(&small.to_le_bytes());
        local.extend_from_slice(&small.to_le_bytes());
        local.extend_from_slice(&(name.len() as u16).to_le_bytes());
        let extra_local = if big { [&0x0001u16.to_le_bytes()[..], &16u16.to_le_bytes(), &size.to_le_bytes(), &size.to_le_bytes()].concat() } else { Vec::new() };
        local.extend_from_slice(&(extra_local.len() as u16).to_le_bytes());
        local.extend_from_slice(name.as_bytes());
        local.extend_from_slice(&extra_local);
        out.write_all(&local)?;
        match e {
            Entry::Path(_, p) => {
                let mut f = File::open(p)?;
                std::io::copy(&mut f, &mut out)?;
            }
            Entry::Bytes(_, b) => out.write_all(b)?,
        }
        let mut c = Vec::new();
        c.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        c.extend_from_slice(&(if big { 45u16 } else { 20u16 }).to_le_bytes());
        c.extend_from_slice(&(if big { 45u16 } else { 20u16 }).to_le_bytes());
        c.extend_from_slice(&0x0800u16.to_le_bytes());
        c.extend_from_slice(&0u16.to_le_bytes());
        c.extend_from_slice(&time.to_le_bytes());
        c.extend_from_slice(&date.to_le_bytes());
        c.extend_from_slice(&sum.to_le_bytes());
        c.extend_from_slice(&small.to_le_bytes());
        c.extend_from_slice(&small.to_le_bytes());
        c.extend_from_slice(&(name.len() as u16).to_le_bytes());
        let extra = if big { [&0x0001u16.to_le_bytes()[..], &24u16.to_le_bytes(), &size.to_le_bytes(), &size.to_le_bytes(), &offset.to_le_bytes()].concat() } else { Vec::new() };
        c.extend_from_slice(&(extra.len() as u16).to_le_bytes());
        // Comment length, disk, inner and outer attributes.
        c.extend_from_slice(&[0; 10]);
        c.extend_from_slice(&(if big { 0xFFFF_FFFFu32 } else { offset as u32 }).to_le_bytes());
        c.extend_from_slice(name.as_bytes());
        c.extend_from_slice(&extra);
        central.extend(c);
        offset += local.len() as u64 + size;
    }
    let cd_start = offset;
    out.write_all(&central)?;
    let count = entries.len() as u64;
    let zip64 = cd_start >= 0xFFFF_FFFF || count >= 0xFFFF;
    if zip64 {
        let z64 = cd_start + central.len() as u64;
        let mut r = Vec::new();
        r.extend_from_slice(&0x0606_4b50u32.to_le_bytes());
        r.extend_from_slice(&44u64.to_le_bytes());
        r.extend_from_slice(&45u16.to_le_bytes());
        r.extend_from_slice(&45u16.to_le_bytes());
        r.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]);
        r.extend_from_slice(&count.to_le_bytes());
        r.extend_from_slice(&count.to_le_bytes());
        r.extend_from_slice(&(central.len() as u64).to_le_bytes());
        r.extend_from_slice(&cd_start.to_le_bytes());
        r.extend_from_slice(&0x0706_4b50u32.to_le_bytes());
        r.extend_from_slice(&0u32.to_le_bytes());
        r.extend_from_slice(&z64.to_le_bytes());
        r.extend_from_slice(&1u32.to_le_bytes());
        out.write_all(&r)?;
    }
    let mut end = Vec::new();
    end.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    end.extend_from_slice(&[0, 0, 0, 0]);
    let n16 = if zip64 { 0xFFFF } else { count as u16 };
    end.extend_from_slice(&n16.to_le_bytes());
    end.extend_from_slice(&n16.to_le_bytes());
    end.extend_from_slice(&(if zip64 { 0xFFFF_FFFF } else { central.len() as u32 }).to_le_bytes());
    end.extend_from_slice(&(if zip64 { 0xFFFF_FFFF } else { cd_start as u32 }).to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    out.write_all(&end)?;
    out.flush()?;
    let mut f = out.into_inner().map_err(|e| e.into_error())?;
    f.seek(std::io::SeekFrom::End(0))
}

fn dos_now() -> (u16, u16) {
    let secs = crate::config::now_ms() / 1000;
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Days since 1970 → civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let time = (((rem / 3600) << 11) | (((rem % 3600) / 60) << 5) | ((rem % 60) / 2)) as u16;
    let date = (((y - 1980).max(0) as u64) << 9 | (m as u64) << 5 | d as u64) as u16;
    (time, date)
}

/// The recording's folder of parts becomes one ZIP beside it (with the manifest and the text); the
/// folder goes. Returns the ZIP's size.
pub fn pack(dir: &Path, zip_path: &Path, files: &[FileInfo], names: &HashMap<u64, String>, title: &str, text: &str, more: &[(&str, String)]) -> std::io::Result<u64> {
    let manifest = serde_json::json!({
        "title": title,
        "files": files.iter().map(|f| serde_json::json!({
            "file": f.file, "person": names.get(&f.person).cloned().unwrap_or_else(|| format!("#{}", f.person)),
            "stream": f.stream, "startMs": f.start_ms, "endMs": f.end_ms, "audio": f.audio, "video": f.video, "bytes": f.bytes,
        })).collect::<Vec<_>>(),
        "note": "Every file starts at startMs on the meeting's timeline (0 = when the recording began).",
    });
    let mut entries = vec![Entry::Bytes("manifest.json".into(), serde_json::to_vec_pretty(&manifest).unwrap_or_default())];
    if !text.is_empty() {
        entries.push(Entry::Bytes("meeting.txt".into(), text.as_bytes().to_vec()));
    }
    for (name, body) in more.iter().filter(|(_, b)| !b.is_empty()) {
        entries.push(Entry::Bytes((*name).into(), body.as_bytes().to_vec()));
    }
    for f in files {
        entries.push(Entry::Path(f.file.clone(), dir.join(&f.file)));
    }
    let size = zip(zip_path, &entries)?;
    let _ = std::fs::remove_dir_all(dir);
    Ok(size)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mymeet-srec-{name}-{}-{}", std::process::id(), rand::random::<u32>()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn vp8_frame(key: bool) -> Vec<u8> {
        if key {
            vec![0x10, 0x02, 0x00, 0x9D, 0x01, 0x2A, 0x80, 0x02, 0xE0, 0x01, 1, 2, 3]
        } else {
            vec![0x11, 0x02, 0x00, 9, 9, 9]
        }
    }

    #[test]
    fn frames_make_a_webm_that_the_demuxer_reads_back() {
        let dir = tmp("webm");
        let mut rec = MeetingRec::new(dir.clone(), Box::new(|_| {}));
        let t0 = Instant::now();
        // Video before its key frame is dropped and asks for one.
        assert!(rec.frame(In { person: 3, stream: "cam", mid: "1", codec: Codec::Vp8, rtp_secs: 0.0, arrived: t0, key: None, data: &vp8_frame(false) }));
        for i in 0..50u32 {
            let at = t0 + std::time::Duration::from_millis(u64::from(i) * 20);
            rec.frame(In { person: 3, stream: "cam", mid: "0", codec: Codec::Opus, rtp_secs: f64::from(i) * 0.02, arrived: at, key: None, data: &[0xFC, i as u8] });
            if i % 5 == 0 {
                rec.frame(In { person: 3, stream: "cam", mid: "1", codec: Codec::Vp8, rtp_secs: f64::from(i) * 0.02, arrived: at, key: None, data: &vp8_frame(i == 0) });
            }
        }
        let (files, cb) = rec.close();
        assert!(cb.is_some());
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert!(f.audio && f.video && f.file.ends_with(".webm"), "{f:?}");
        let bytes = std::fs::read(dir.join(&f.file)).unwrap();
        let mut demux = crate::webm::Demuxer::new();
        let events = demux.push(&bytes);
        assert_eq!(demux.tracks.len(), 2, "audio and video in one file");
        assert!(demux.tracks.iter().any(|t| t.codec == "V_VP8") && demux.tracks.iter().any(|t| t.codec == "A_OPUS"));
        let frames = events.iter().filter(|e| matches!(e, crate::webm::Event::Frame { .. })).count();
        assert_eq!(frames, 50 + 10, "every frame from the key frame on");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_picture_that_grows_gets_its_largest_size_in_the_header() {
        let dir = std::env::temp_dir().join(format!("mymeet-size-{:x}", rand::random::<u32>()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.webm");
        let defs = [TrackDef { number: 1, codec: Codec::Opus, width: 0, height: 0, private: vec![] }, TrackDef { number: 2, codec: Codec::Vp8, width: 320, height: 180, private: vec![] }];
        let mut w = MkvWriter::create(&path, &defs).unwrap();
        w.picture(2, 1280, 720);
        w.picture(2, 640, 360);
        w.frame(2, 0, true, true, &[1, 2, 3]).unwrap();
        let bytes = w.finish().unwrap();
        let data = std::fs::read(&path).unwrap();
        assert_eq!(data.len() as u64, bytes, "the size is written in place");
        let want = size_bytes(1280, 720);
        assert_eq!(data.windows(8).filter(|x| *x == want).count(), 1);
        assert!(!data.windows(8).any(|x| x == size_bytes(320, 180)));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_zip_lists_its_files_with_crcs() {
        let dir = tmp("zip");
        std::fs::write(dir.join("a.webm"), b"abcdef").unwrap();
        let path = dir.join("out.zip");
        let size = zip(&path, &[Entry::Bytes("manifest.json".into(), b"{}".to_vec()), Entry::Path("a.webm".into(), dir.join("a.webm"))]).unwrap();
        let z = std::fs::read(&path).unwrap();
        assert_eq!(z.len() as u64, size);
        assert_eq!(&z[..4], &[0x50, 0x4B, 0x03, 0x04]);
        let end = z.len() - 22;
        assert_eq!(&z[end..end + 4], &[0x50, 0x4B, 0x05, 0x06]);
        assert_eq!(u16::from_le_bytes([z[end + 10], z[end + 11]]), 2);
        // The list at the end, read as any ZIP program reads it: each entry leads to its file.
        let u16_at = |i: usize| usize::from(u16::from_le_bytes([z[i], z[i + 1]]));
        let u32_at = |i: usize| u32::from_le_bytes([z[i], z[i + 1], z[i + 2], z[i + 3]]) as usize;
        let mut at = u32_at(end + 16);
        assert_eq!(at + u32_at(end + 12), end, "the list ends where the end record starts");
        for (name, body) in [("manifest.json", &b"{}"[..]), ("a.webm", b"abcdef")] {
            assert_eq!(&z[at..at + 4], &[0x50, 0x4B, 0x01, 0x02], "{name}");
            let n = u16_at(at + 28);
            assert_eq!(&z[at + 46..at + 46 + n], name.as_bytes());
            let local = u32_at(at + 42);
            assert_eq!(&z[local..local + 4], &[0x50, 0x4B, 0x03, 0x04]);
            assert_eq!(&z[local + 30 + n..local + 30 + n + body.len()], body);
            at += 46 + n + u16_at(at + 30) + u16_at(at + 32);
        }
        assert_eq!(at, end);
        // CRC of "abcdef" in its local header.
        let second = z.windows(4).enumerate().filter(|(_, w)| *w == [0x50, 0x4B, 0x03, 0x04]).nth(1).unwrap().0;
        assert_eq!(u32::from_le_bytes([z[second + 14], z[second + 15], z[second + 16], z[second + 17]]), crate::turn::crc32(b"abcdef"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn key_frames_are_told_apart() {
        assert_eq!(vp8_key(&vp8_frame(true)), Some((640, 480)));
        assert!(vp8_key(&vp8_frame(false)).is_none());
        assert!(vp9_key(&[0b1000_0000]), "profile 0, shown, key frame");
        assert!(!vp9_key(&[0b1000_0100]), "an inter frame");
        assert!(!vp9_key(&[0b1000_1000]), "show_existing_frame");
    }
}
