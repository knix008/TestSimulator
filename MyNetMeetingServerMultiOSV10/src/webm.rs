//! A streaming reader of the WebM/Matroska a browser's recorder makes: bytes come in pieces as they are
//! recorded; out come the stream's head (everything before the first cluster), its tracks, where each
//! cluster begins and every frame with its time. The segment and the clusters of a live recording have
//! no size ("unknown"): they are entered, not skipped.

const EBML: u32 = 0x1A45_DFA3;
const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1F43_B675;
const BLOCK_GROUP: u32 = 0xA0;
const BLOCK: u32 = 0xA1;
const SIMPLE_BLOCK: u32 = 0xA3;
const TIMECODE: u32 = 0xE7;
const INFO: u32 = 0x1549_A966;
const TIMECODE_SCALE: u32 = 0x2A_D7B1;
const TRACKS: u32 = 0x1654_AE6B;
const TRACK_ENTRY: u32 = 0xAE;
const TRACK_NUMBER: u32 = 0xD7;
const TRACK_TYPE: u32 = 0x83;
const CODEC_ID: u32 = 0x86;
const CODEC_PRIVATE: u32 = 0x63A2;
const VIDEO: u32 = 0xE0;
const AUDIO: u32 = 0xE1;
const PIXEL_WIDTH: u32 = 0xB0;
const PIXEL_HEIGHT: u32 = 0xBA;
const SAMPLING_FREQ: u32 = 0xB5;
const CHANNELS: u32 = 0x9F;

#[derive(Clone, Debug, Default)]
pub struct Track {
    pub number: u64,
    pub video: bool,
    pub codec: String,
    pub private: Vec<u8>,
    pub width: u64,
    pub height: u64,
    pub rate: f64,
    pub channels: u64,
}

#[derive(Debug)]
pub enum Event {
    /// The bytes before the first cluster: what a new viewer needs first.
    Head(Vec<u8>),
    Tracks(Vec<Track>),
    /// A cluster starts; its bytes follow as `Bytes`.
    Cluster,
    /// Bytes of the current cluster (in order, every byte once).
    Bytes(Vec<u8>),
    Frame { track: u64, ms: i64, key: bool, data: Vec<u8> },
}

#[derive(Default)]
pub struct Demuxer {
    buf: Vec<u8>,
    head: Vec<u8>,
    in_clusters: bool,
    scale_ns: u64,
    cluster_time: i64,
    pub tracks: Vec<Track>,
    /// A broken stream: everything after is ignored.
    pub broken: bool,
}

/// A variable-length number: (value, length); the size marker bits removed when `strip`.
fn vint(data: &[u8], strip: bool) -> Option<(u64, usize)> {
    let first = *data.first()?;
    if first == 0 {
        return None;
    }
    let len = first.leading_zeros() as usize + 1;
    if data.len() < len {
        return None;
    }
    let mut v = if strip { u64::from(first) & ((1u64 << (8 - len)) - 1) } else { u64::from(first) };
    for b in &data[1..len] {
        v = (v << 8) | u64::from(*b);
    }
    Some((v, len))
}

fn uint(data: &[u8]) -> u64 {
    data.iter().fold(0u64, |acc, b| (acc << 8) | u64::from(*b))
}

fn float(data: &[u8]) -> f64 {
    match data.len() {
        4 => f64::from(f32::from_be_bytes(data.try_into().unwrap_or([0; 4]))),
        8 => f64::from_be_bytes(data.try_into().unwrap_or([0; 8])),
        _ => 0.0,
    }
}

/// The children of a master element whose bytes are all here: (id, data).
pub(crate) fn children(mut data: &[u8]) -> Vec<(u32, &[u8])> {
    let mut out = Vec::new();
    while let Some((id, il)) = vint(data, false) {
        let Some((size, sl)) = vint(&data[il..], true) else { break };
        let start = il + sl;
        let end = (start + size as usize).min(data.len());
        out.push((id as u32, &data[start..end]));
        data = &data[end..];
    }
    out
}

impl Demuxer {
    pub fn new() -> Demuxer {
        Demuxer { scale_ns: 1_000_000, ..Default::default() }
    }

    /// Takes the next bytes and returns what they finished.
    pub fn push(&mut self, data: &[u8]) -> Vec<Event> {
        let mut events = Vec::new();
        if self.broken {
            return events;
        }
        self.buf.extend_from_slice(data);
        let mut pos = 0;
        loop {
            let rest = &self.buf[pos..];
            let Some((id, il)) = vint(rest, false) else {
                if rest.first() == Some(&0) {
                    self.broken = true;
                }
                break;
            };
            let Some((size, sl)) = vint(&rest[il..], true) else { break };
            let id = id as u32;
            let header = il + sl;
            let unknown = size == (1u64 << (7 * sl)) - 1;
            // Entered (their children follow): the segment, clusters, block groups.
            if matches!(id, SEGMENT | CLUSTER | BLOCK_GROUP) {
                if id == CLUSTER {
                    if !self.in_clusters {
                        self.in_clusters = true;
                        events.push(Event::Head(std::mem::take(&mut self.head)));
                    }
                    events.push(Event::Cluster);
                }
                self.keep(&mut events, pos, header);
                pos += header;
                continue;
            }
            if unknown || size > 64 * 1024 * 1024 {
                self.broken = true;
                break;
            }
            let total = header + size as usize;
            if rest.len() < total {
                break;
            }
            let body = &rest[header..total];
            match id {
                EBML => {}
                INFO => {
                    for (cid, d) in children(body) {
                        if cid == TIMECODE_SCALE {
                            self.scale_ns = uint(d).max(1);
                        }
                    }
                }
                TRACKS => {
                    self.tracks = children(body).into_iter().filter(|(c, _)| *c == TRACK_ENTRY).map(|(_, d)| track(d)).collect();
                    events.push(Event::Tracks(self.tracks.clone()));
                }
                TIMECODE => self.cluster_time = uint(body) as i64,
                SIMPLE_BLOCK | BLOCK => {
                    if let Some((track, tl)) = vint(body, true) {
                        if body.len() >= tl + 3 {
                            let rel = i16::from_be_bytes([body[tl], body[tl + 1]]) as i64;
                            let flags = body[tl + 2];
                            let ticks = self.cluster_time + rel;
                            let ms = ticks * self.scale_ns as i64 / 1_000_000;
                            let video = self.tracks.iter().find(|t| t.number == track && t.video);
                            // A Block (in a group, as recorders write the film of a canvas) has no key flag:
                            // its picture says it.
                            let key = if id == SIMPLE_BLOCK { flags & 0x80 != 0 } else { video.is_none_or(|t| key_picture(&t.codec, &body[tl + 3..])) };
                            // Laced blocks (several frames in one) are not made by recorders for video; audio
                            // lacing is passed whole (rare).
                            events.push(Event::Frame { track, ms, key, data: body[tl + 3..].to_vec() });
                        }
                    }
                }
                _ => {}
            }
            self.keep(&mut events, pos, total);
            pos += total;
        }
        self.buf.drain(..pos);
        events
    }

    /// The bytes of an element that was read: into the head (before the clusters) or out as `Bytes`.
    fn keep(&mut self, events: &mut Vec<Event>, pos: usize, len: usize) {
        let bytes = &self.buf[pos..pos + len];
        if self.in_clusters {
            match events.last_mut() {
                Some(Event::Bytes(b)) => b.extend_from_slice(bytes),
                _ => events.push(Event::Bytes(bytes.to_vec())),
            }
        } else {
            self.head.extend_from_slice(bytes);
        }
    }
}

/// Whether a picture can be shown without the ones before it, by its own first bytes.
fn key_picture(codec: &str, data: &[u8]) -> bool {
    let Some(&b) = data.first() else { return false };
    match codec {
        "V_VP8" => b & 1 == 0,
        "V_VP9" => {
            // Frame marker (2 bits), profile (2, and one more for profile 3), shown again, not key.
            let at = if b & 0x30 == 0x30 { 1 } else { 0 };
            b >> 6 == 2 && (b << at) & 0x0C == 0
        }
        _ => false,
    }
}

fn track(data: &[u8]) -> Track {
    let mut t = Track::default();
    for (id, d) in children(data) {
        match id {
            TRACK_NUMBER => t.number = uint(d),
            TRACK_TYPE => t.video = uint(d) == 1,
            CODEC_ID => t.codec = String::from_utf8_lossy(d).into_owned(),
            CODEC_PRIVATE => t.private = d.to_vec(),
            VIDEO => {
                t.video = true;
                for (vid, vd) in children(d) {
                    match vid {
                        PIXEL_WIDTH => t.width = uint(vd),
                        PIXEL_HEIGHT => t.height = uint(vd),
                        _ => {}
                    }
                }
            }
            AUDIO => {
                for (aid, ad) in children(d) {
                    match aid {
                        SAMPLING_FREQ => t.rate = float(ad),
                        CHANNELS => t.channels = uint(ad),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    t
}

#[cfg(test)]
pub mod tests {
    use super::*;

    fn el(id: u32, body: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        let idb = id.to_be_bytes();
        let skip = idb.iter().position(|b| *b != 0).unwrap_or(3);
        out.extend_from_slice(&idb[skip..]);
        let len = body.len() as u64;
        out.extend_from_slice(&(len | (1u64 << 56)).to_be_bytes()); // 8-byte size
        out.extend_from_slice(body);
        out
    }

    fn unknown(id: u32) -> Vec<u8> {
        let mut out = id.to_be_bytes().to_vec();
        out.extend_from_slice(&[0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
        out
    }

    fn block(track: u8, rel: i16, key: bool, data: &[u8]) -> Vec<u8> {
        let mut b = vec![0x80 | track];
        b.extend_from_slice(&rel.to_be_bytes());
        b.push(if key { 0x80 } else { 0 });
        b.extend_from_slice(data);
        el(SIMPLE_BLOCK, &b)
    }

    /// A small live-style recording: head, two clusters (the second starting with a key frame).
    pub fn sample() -> Vec<u8> {
        let mut v = el(EBML, &el(0x4282, b"webm"));
        v.extend(unknown(SEGMENT));
        v.extend(el(INFO, &el(TIMECODE_SCALE, &[0x0F, 0x42, 0x40])));
        let mut video = el(TRACK_NUMBER, &[1]);
        video.extend(el(TRACK_TYPE, &[1]));
        video.extend(el(CODEC_ID, b"V_VP8"));
        video.extend(el(VIDEO, &[el(PIXEL_WIDTH, &[0x05, 0x00]), el(PIXEL_HEIGHT, &[0x02, 0xD0])].concat()));
        let mut audio = el(TRACK_NUMBER, &[2]);
        audio.extend(el(TRACK_TYPE, &[2]));
        audio.extend(el(CODEC_ID, b"A_OPUS"));
        audio.extend(el(CODEC_PRIVATE, b"OpusHead\x01\x01\x38\x01\x80\xBB\x00\x00\x00\x00\x00"));
        audio.extend(el(AUDIO, &[el(SAMPLING_FREQ, &48000f32.to_be_bytes()), el(CHANNELS, &[1])].concat()));
        v.extend(el(TRACKS, &[el(TRACK_ENTRY, &video), el(TRACK_ENTRY, &audio)].concat()));
        for (t0, key) in [(0u8, true), (40u8, false)] {
            v.extend(unknown(CLUSTER));
            v.extend(el(TIMECODE, &[t0]));
            v.extend(block(1, 0, key, b"vframe"));
            v.extend(block(2, 5, true, b"aframe"));
            v.extend(block(1, 20, false, b"vframe2"));
        }
        v
    }

    /// As a recorder writes the film of a canvas: pictures in groups, the sound first.
    pub fn canvas_sample() -> Vec<u8> {
        let mut v = sample();
        v.truncate(v.windows(4).position(|w| w == CLUSTER.to_be_bytes()).unwrap());
        v.extend(unknown(CLUSTER));
        v.extend(el(TIMECODE, &[10]));
        v.extend(block(2, 0, true, b"aframe"));
        for (rel, first) in [(4i16, 0x10u8), (30, 0x11), (60, 0x50)] {
            let mut b = vec![0x81];
            b.extend_from_slice(&rel.to_be_bytes());
            b.extend_from_slice(&[0, first, 1, 2, 3]);
            v.extend(el(BLOCK_GROUP, &el(BLOCK, &b)));
        }
        v
    }

    #[test]
    fn whole_pictures_are_known_without_a_flag() {
        let mut d = Demuxer::new();
        let keys: Vec<(i64, bool)> = d.push(&canvas_sample()).iter().filter_map(|e| if let Event::Frame { track: 1, ms, key, .. } = e { Some((*ms, *key)) } else { None }).collect();
        assert_eq!(keys, [(14, true), (40, false), (70, true)]);
        for (b, key) in [(0x82u8, true), (0x86, false), (0x8A, false), (0xB0, true), (0xB2, false), (0x02, false)] {
            assert_eq!(key_picture("V_VP9", &[b, 0]), key, "{b:02x}");
        }
    }

    #[test]
    fn reads_a_live_recording_in_any_pieces() {
        let data = sample();
        for piece in [1usize, 3, 7, 64, data.len()] {
            let mut d = Demuxer::new();
            let mut events = Vec::new();
            for c in data.chunks(piece) {
                events.extend(d.push(c));
            }
            let heads: Vec<&Vec<u8>> = events.iter().filter_map(|e| if let Event::Head(h) = e { Some(h) } else { None }).collect();
            assert_eq!(heads.len(), 1);
            assert!(heads[0].starts_with(&[0x1A, 0x45, 0xDF, 0xA3]));
            assert_eq!(d.tracks.len(), 2);
            assert_eq!((d.tracks[0].codec.as_str(), d.tracks[0].width, d.tracks[0].height), ("V_VP8", 1280, 720));
            assert_eq!((d.tracks[1].rate as u32, d.tracks[1].channels), (48000, 1));
            let frames: Vec<(u64, i64, bool)> = events.iter().filter_map(|e| if let Event::Frame { track, ms, key, .. } = e { Some((*track, *ms, *key)) } else { None }).collect();
            assert_eq!(frames, vec![(1, 0, true), (2, 5, true), (1, 20, false), (1, 40, false), (2, 45, true), (1, 60, false)], "piece {piece}");
            assert_eq!(events.iter().filter(|e| matches!(e, Event::Cluster)).count(), 2);
            // Every byte comes out once: head + cluster bytes = the input.
            let mut again = heads[0].clone();
            for e in &events {
                if let Event::Bytes(b) = e {
                    again.extend_from_slice(b);
                }
            }
            assert_eq!(again, data, "piece {piece}");
        }
    }
}
