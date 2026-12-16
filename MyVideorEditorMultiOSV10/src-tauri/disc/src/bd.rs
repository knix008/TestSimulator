//! Blu-ray video: the folders BDMV and CERTIFICATE round H.264 and AC-3 streams. FFmpeg makes the
//! streams; here their packets get the arrival times, clock and tables a player expects, each clip its
//! map of entry points, and the disc its playlists, movie objects and a menu for the remote control.
use crate::dvd::Page;
use crate::menu::{neighbours, Button, Target};
use crate::udf::{self, file, folder, Node, BLOCK};
use crate::{copy_zeros, p16, p32, put, Error, Source, SECTOR};
use std::io::{self, Write};

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// As the disc writes it: 4 = 1080i, 5 = 720p, 6 = 1080p.
    pub format: u8,
    /// 1 = 23.976, 2 = 24, 3 = 25, 4 = 29.97, 6 = 50, 7 = 59.94 pictures a second.
    pub rate: u8,
    pub surround: bool,
    /// A chapter every so many minutes; 0 = one for each video.
    pub chapter_minutes: u32,
    pub repeat: bool,
    /// The menu has music: it plays over and over instead of standing still.
    pub menu_plays: bool,
}

impl Options {
    /// The size of the picture.
    pub fn size(&self) -> (u16, u16) {
        if self.format == 5 { (1280, 720) } else { (1920, 1080) }
    }
    /// One picture in units of 1/90000 s.
    fn frame(&self) -> u64 {
        match self.rate {
            1 => 3754,
            2 => 3750,
            3 => 3600,
            4 => 3003,
            6 => 1800,
            _ => 1502,
        }
    }
}

const PACKET: usize = 192;
/// Packets of one encryption unit (6144 bytes): a stream is a whole number of them.
const UNIT: u32 = 32;
const CLOCK: i64 = 27_000_000;
/// The time one packet takes at the highest rate (48 Mbit/s).
const GAP: i64 = 846;
/// How long before it is decoded a picture arrives.
const LEAD: i64 = CLOCK * 8 / 10;
const PMT: u16 = 0x0100;
const SIT: u16 = 0x001f;
const PCR: u16 = 0x1001;
const VIDEO: u16 = 0x1011;
const AUDIO: u16 = 0x1100;
const GRAPHICS: u16 = 0x1400;

// ───────────────────────── the streams

/// What is known about a clip once its packets went through.
#[derive(Debug, Default)]
struct Clip {
    packets: u32,
    /// Where a picture can be entered: time (90 kHz), packet, packets of that picture.
    entries: Vec<(u64, u32, u32)>,
    first: u64,
    end: u64,
}

fn crc32(data: &[u8]) -> u32 {
    data.iter().fold(u32::MAX, |crc, byte| (0..8).fold(crc ^ u32::from(*byte) << 24, |c, _| if c >> 31 == 0 { c << 1 } else { c << 1 ^ 0x04c1_1db7 }))
}

/// A table in one packet.
fn table(pid: u16, body: &[u8], count: u8) -> [u8; 188] {
    let mut t = [0xffu8; 188];
    put(&mut t, 0, &[0x47, 0x40 | (pid >> 8) as u8, pid as u8, 0x10 | count & 15, 0]);
    put(&mut t, 5, body);
    put(&mut t, 5 + body.len(), &crc32(body).to_be_bytes());
    t
}

fn program_map(o: &Options, graphics: bool) -> Vec<u8> {
    let mut b = vec![0x02, 0xb0, 0, 0, 1, 0xc1, 0, 0, 0xe0 | (PCR >> 8) as u8, PCR as u8, 0xf0, 12];
    b.extend([0x05, 4, b'H', b'D', b'M', b'V', 0x88, 4, 0x0f, 0xff, 0xfc, 0xfc]);
    b.extend([0x1b, 0xe0 | (VIDEO >> 8) as u8, VIDEO as u8, 0xf0, 10, 0x05, 8, b'H', b'D', b'M', b'V', 0xff, 0x1b, o.format << 4 | o.rate, 0x3f]);
    b.extend([0x81, 0xe0 | (AUDIO >> 8) as u8, AUDIO as u8, 0xf0, 6, 0x05, 4, b'A', b'C', b'-', b'3']);
    if graphics {
        b.extend([0x91, 0xe0 | (GRAPHICS >> 8) as u8, GRAPHICS as u8, 0xf0, 0]);
    }
    b[2] = (b.len() + 4 - 3) as u8;
    b
}

const PROGRAMS: [u8; 16] = [0x00, 0xb0, 17, 0, 1, 0xc1, 0, 0, 0, 0, 0xe0, SIT as u8, 0, 1, 0xe1, 0];
const SELECTION: [u8; 24] = [0x7f, 0xf0, 0x19, 0xff, 0xff, 0xc1, 0, 0, 0xf0, 0x0a, 0x63, 0x08, 0xc1, 0x5a, 0xae, 0xff, 0xff, 0, 0, 0, 0, 1, 0x80, 0];

/// Goes over the packets and gives each its time; what becomes of them is the caller's matter.
struct Sender<'a> {
    to: &'a mut dyn FnMut(&[u8; PACKET]) -> io::Result<()>,
    tables: [(u16, Vec<u8>); 3],
    start: i64,
    next: i64,
    next_clock: i64,
    next_tables: i64,
    count: u8,
    packets: u32,
}

impl Sender<'_> {
    fn put(&mut self, packet: &[u8]) -> io::Result<()> {
        let mut p = [0u8; PACKET];
        put(&mut p, 0, &(((self.next - self.start) as u32) & 0x3fff_ffff).to_be_bytes());
        put(&mut p, 4, packet);
        (self.to)(&p)?;
        self.next += GAP;
        self.packets += 1;
        Ok(())
    }

    /// Sends a packet at `due`, or as soon as there is room; the clock and the tables go in between.
    fn send(&mut self, packet: &[u8], due: i64) -> io::Result<()> {
        loop {
            let at = self.next.max(due);
            if self.next_tables <= at {
                self.next = self.next.max(self.next_tables);
                self.next_tables = self.next + CLOCK / 10;
                for (pid, body) in self.tables.clone() {
                    self.put(&table(pid, &body, self.count))?;
                }
                self.count = (self.count + 1) & 15;
            } else if self.next_clock <= at {
                self.next = self.next.max(self.next_clock);
                self.next_clock = self.next + CLOCK / 25;
                let mut t = [0xffu8; 188];
                put(&mut t, 0, &[0x47, (PCR >> 8) as u8, PCR as u8, 0x20, 183, 0x10]);
                let (base, rest) = (self.next / 300, self.next % 300);
                put(&mut t, 6, &((base as u64) << 15 | 0x7e00 | rest as u64).to_be_bytes()[2..]);
                self.put(&t)?;
            } else {
                self.next = at;
                return self.put(packet);
            }
        }
    }
}

fn time_at(b: &[u8]) -> u64 {
    u64::from(b[0] >> 1 & 7) << 30 | u64::from(b[1]) << 22 | u64::from(b[2] >> 1) << 15 | u64::from(b[3]) << 7 | u64::from(b[4] >> 1)
}

/// The place of the payload in a packet (none: there is none).
fn payload(t: &[u8]) -> Option<usize> {
    let at = match t[3] >> 4 & 3 {
        1 => 4,
        3 => 5 + usize::from(t[4]),
        _ => return None,
    };
    (at < 188).then_some(at)
}

/// Presentation and decoding time of the piece of stream that starts in this packet.
fn times(t: &[u8]) -> Option<(u64, u64)> {
    if t[1] & 0x40 == 0 {
        return None;
    }
    let p = t.get(payload(t)?..)?;
    if p.len() < 19 || p[..3] != [0, 0, 1] || p[7] & 0x80 == 0 {
        return None;
    }
    let shown = time_at(&p[9..]);
    Some((shown, if p[7] & 0x40 != 0 { time_at(&p[14..]) } else { shown }))
}

const PIECE: usize = PACKET * 4096;

/// Sends a stream of FFmpeg on with everything a player needs, the buttons of a menu first.
fn remux(source: &mut dyn Source, o: &Options, buttons: Option<&[u8]>, to: &mut dyn FnMut(&[u8; PACKET]) -> io::Result<()>) -> io::Result<Option<Clip>> {
    let size = source.size();
    let mut piece = Vec::new();
    let mut at = 0u64;
    let mut clip = Clip::default();
    let mut sender: Option<Sender> = None;
    let mut to = Some(to);
    let mut due = 0i64;
    let mut open = false;
    while at + PACKET as u64 <= size {
        let take = ((size - at) as usize).min(PIECE) / PACKET * PACKET;
        piece.resize(take, 0);
        source.read_at(at, &mut piece)?;
        at += take as u64;
        for packet in piece.chunks_exact_mut(PACKET) {
            let t = &mut packet[4..];
            if t[0] != 0x47 {
                return Ok(None);
            }
            let pid = u16::from(t[1] & 31) << 8 | u16::from(t[2]);
            if pid != VIDEO && pid != AUDIO {
                continue;
            }
            let time = times(t);
            if let Some((_, decoded)) = time {
                due = due.max(decoded as i64 * 300 - LEAD);
            }
            if sender.is_none() {
                let Some((shown, _)) = time.filter(|_| pid == VIDEO) else { continue };
                let graphics = buttons.map(|b| graphics_packets(b, shown)).unwrap_or_default();
                let start = due - (graphics.len() as i64 + 12) * GAP;
                let Some(to) = to.take() else { return Ok(None) };
                let mut s = Sender {
                    to,
                    tables: [(0, PROGRAMS.to_vec()), (PMT, program_map(o, buttons.is_some())), (SIT, SELECTION.to_vec())],
                    start,
                    next: start,
                    next_clock: start,
                    next_tables: start,
                    count: 0,
                    packets: 0,
                };
                for packet in &graphics {
                    s.send(packet, start)?;
                }
                clip.first = shown;
                sender = Some(s);
            }
            let Some(s) = sender.as_mut() else { continue };
            // The clock has packets of its own.
            let entry = t[3] & 0x20 != 0 && t[4] > 0 && t[5] & 0x40 != 0;
            if t[3] & 0x20 != 0 && t[4] >= 7 && t[5] & 0x10 != 0 {
                t[5] &= !0x10;
                t[6..12].fill(0xff);
            }
            s.send(t, due)?;
            let here = s.packets - 1;
            if let (Some((shown, _)), VIDEO) = (time, pid) {
                if open {
                    if let Some(last) = clip.entries.last_mut() {
                        last.2 = here - last.1;
                    }
                }
                open = entry;
                if entry {
                    clip.entries.push((shown, here, 1));
                }
                clip.first = clip.first.min(shown);
                clip.end = clip.end.max(shown + o.frame());
            }
        }
    }
    let Some(mut s) = sender else { return Ok(None) };
    let mut empty = [0xffu8; 188];
    put(&mut empty, 0, &[0x47, 0x1f, 0xff, 0x10]);
    while s.packets % UNIT != 0 {
        s.put(&empty)?;
    }
    clip.packets = s.packets;
    Ok((!clip.entries.is_empty()).then_some(clip))
}

// ───────────────────────── the buttons of the menu (interactive graphics)

const FRAME: usize = 8;

/// A frame of one colour round nothing, as run lengths.
fn frame_picture(w: usize, h: usize, colour: u8) -> Vec<u8> {
    let run = |b: &mut Vec<u8>, colour: u8, count: usize| {
        let mut left = count;
        while left > 0 {
            let n = left.min(0x3fff);
            let flag = if colour == 0 { 0 } else { 0x80 };
            if n < 64 {
                b.extend([0, flag | n as u8]);
            } else {
                b.extend([0, flag | 0x40 | (n >> 8) as u8, n as u8]);
            }
            if colour != 0 {
                b.push(colour);
            }
            left -= n;
        }
    };
    let mut b = Vec::new();
    for y in 0..h {
        if colour == 0 || y < FRAME || y + FRAME >= h || w <= FRAME * 2 {
            run(&mut b, colour, w);
        } else {
            run(&mut b, colour, FRAME);
            run(&mut b, 0, w - FRAME * 2);
            run(&mut b, colour, FRAME);
        }
        b.extend([0, 0]);
    }
    b
}

/// A command of a movie object or a button: what, and its two numbers.
type Command = [u8; 12];
fn command(what: [u8; 4], first: u32, second: u32) -> Command {
    let mut c = [0u8; 12];
    put(&mut c, 0, &what);
    p32(&mut c, 4, first);
    p32(&mut c, 8, second);
    c
}
const SET: [u8; 4] = [0x50, 0x40, 0, 1]; // register = number
const KEEP: [u8; 4] = [0x50, 0, 0, 1]; // register = register
const TITLE: [u8; 4] = [0x21, 0x81, 0, 0];
const OBJECT: [u8; 4] = [0x21, 0x80, 0, 0];
const PLAY: [u8; 4] = [0x22, 0x80, 0, 0];
const PLAY_FROM: [u8; 4] = [0x42, 0x82, 0, 0]; // playlist, the mark in a register

/// The segments of a page's buttons, one after the other: kind, length, body. The times follow in
/// `graphics_packets`.
fn interactive(page: usize, buttons: &[Button], o: &Options, object_of: impl Fn(u8) -> u32) -> Vec<u8> {
    let (width, height) = o.size();
    let mut sizes: Vec<(u16, u16)> = Vec::new();
    for b in buttons {
        if !sizes.contains(&(b.w, b.h)) {
            sizes.push((b.w, b.h));
        }
    }
    let id = |n: usize| ((page + 1) * 32 + n) as u16;
    let mut c = Vec::new();
    let be = |b: &mut Vec<u8>, v: u16| b.extend(v.to_be_bytes());
    be(&mut c, width);
    be(&mut c, height);
    c.push(o.rate << 4);
    be(&mut c, 0); // composition number
    c.push(0x80); // a new epoch
    c.push(0xc0); // the first and the last piece
    let mut i = vec![0u8]; // part of the stream, always shown
    i.extend([0; 10]); // no time-outs
    i.extend([0; 3]);
    i.push(1); // one page
    i.extend([0, 0]); // its number and version
    i.extend([0; 8]); // everything the viewer may do stays allowed
    i.extend([0, 0, 0, 0]); // no effects coming and going
    i.push(0);
    be(&mut i, 0xffff); // the button chosen last, else the first
    be(&mut i, 0xffff);
    i.push(0); // palette
    i.push(buttons.len() as u8);
    let near = neighbours(buttons);
    for (n, b) in buttons.iter().enumerate() {
        be(&mut i, id(n));
        i.push(1);
        be(&mut i, id(n));
        be(&mut i, n as u16 + 1);
        i.push(0);
        be(&mut i, b.x);
        be(&mut i, b.y);
        for to in near[n] {
            be(&mut i, id(usize::from(to) - 1));
        }
        let look = sizes.iter().position(|s| *s == (b.w, b.h)).unwrap_or(0) as u16 * 3;
        be(&mut i, look);
        be(&mut i, look);
        i.push(0);
        i.push(0xff); // silent
        be(&mut i, look + 1);
        be(&mut i, look + 1);
        i.push(0);
        i.push(0xff);
        be(&mut i, look + 2);
        be(&mut i, look + 2);
        let commands = match b.to {
            Target::Title(title, chapter) => vec![command(SET, 0, u32::from(chapter.max(1)) - 1), command(TITLE, u32::from(title), 0)],
            Target::Page(page) => vec![command(OBJECT, object_of(page), 0)],
        };
        be(&mut i, commands.len() as u16);
        i.extend(commands.concat());
    }
    c.extend(&(i.len() as u32).to_be_bytes()[1..]);
    c.extend(i);

    let mut out = Vec::new();
    let segment = |out: &mut Vec<u8>, kind: u8, body: &[u8]| {
        out.push(kind);
        out.extend((body.len() as u16).to_be_bytes());
        out.extend(body);
    };
    segment(&mut out, 0x18, &c);
    // Nothing, the frame of the chosen button, the frame while it is pressed.
    segment(&mut out, 0x14, &[0, 0, 0, 16, 128, 128, 0, 1, 187, 159, 48, 255, 2, 235, 128, 128, 255]);
    for (n, (w, h)) in sizes.iter().enumerate() {
        for colour in 0..3u8 {
            let picture = frame_picture(usize::from(*w), usize::from(*h), colour);
            let mut b = Vec::new();
            be(&mut b, n as u16 * 3 + u16::from(colour));
            b.extend([0, 0xc0]);
            b.extend(&(picture.len() as u32 + 4).to_be_bytes()[1..]);
            be(&mut b, *w);
            be(&mut b, *h);
            b.extend(picture);
            segment(&mut out, 0x15, &b);
        }
    }
    segment(&mut out, 0x80, &[]);
    out
}

/// The segments in packets: shown at `shown`, decoded as long before as a player takes for them.
fn graphics_packets(segments: &[u8], shown: u64) -> Vec<[u8; 188]> {
    let mut parts = Vec::new();
    let mut at = 0;
    while at + 3 <= segments.len() {
        let end = at + 3 + usize::from(u16::from_be_bytes([segments[at + 1], segments[at + 2]]));
        parts.push(&segments[at..end]);
        at = end;
    }
    // 128 million bits of picture a second; the planes are cleared first.
    let pixels = |p: &[u8]| if p[0] == 0x15 { u64::from(u16::from_be_bytes([p[10], p[11]])) * u64::from(u16::from_be_bytes([p[12], p[13]])) } else { 0 };
    let ticks = |n: u64| (n * 8 * 90_000).div_ceil(128_000_000);
    let begin = shown - ticks(1920 * 1080).max(parts.iter().map(|p| ticks(pixels(p))).sum::<u64>()) - 90;
    let stamp = |mark: u8, t: u64| [mark | (t >> 29 & 14) as u8 | 1, (t >> 22) as u8, (t >> 14) as u8 | 1, (t >> 7) as u8, (t << 1) as u8 | 1];
    let mut out = Vec::new();
    let mut count = 0u8;
    let mut now = begin;
    for part in parts {
        let from = now;
        now += ticks(pixels(part));
        let (present, decode) = match part[0] {
            0x18 => (shown, begin),
            0x15 => (now, from),
            _ => (now, now),
        };
        let mut pes = vec![0, 0, 1, 0xbd];
        pes.extend((part.len() as u16 + 13).to_be_bytes());
        pes.extend([0x81, 0xc0, 10]);
        pes.extend(stamp(0x30, present));
        pes.extend(stamp(0x10, decode));
        pes.extend(part);
        for (n, body) in pes.chunks(184).enumerate() {
            let mut t = [0xffu8; 188];
            let first = if n == 0 { 0x40 } else { 0 };
            put(&mut t, 0, &[0x47, first | (GRAPHICS >> 8) as u8, GRAPHICS as u8, 0x10 | count]);
            count = (count + 1) & 15;
            if body.len() < 184 {
                t[3] |= 0x20;
                t[4] = (183 - body.len()) as u8;
                if t[4] > 0 {
                    t[5] = 0;
                }
            }
            put(&mut t, 188 - body.len(), body);
            out.push(t);
        }
    }
    out
}

// ───────────────────────── the files that describe the streams

/// A file of the disc: its mark, the places of its parts (from byte 8 on), and the parts.
fn parts(kind: &[u8; 8], head: &[u8], parts: &[Vec<u8>]) -> Vec<u8> {
    let mut b = vec![0u8; 40];
    put(&mut b, 0, kind);
    b.extend(head);
    for (n, part) in parts.iter().enumerate() {
        let at = b.len() as u32;
        p32(&mut b, 8 + n * 4, at);
        b.extend(part);
    }
    b
}

fn sized(body: Vec<u8>) -> Vec<u8> {
    let mut b = (body.len() as u32).to_be_bytes().to_vec();
    b.extend(body);
    b
}

const LANGUAGE: &[u8; 3] = b"und";

/// What kind of stream each is: (packet number, its description).
fn streams(o: &Options, graphics: bool) -> Vec<(u16, Vec<u8>)> {
    let sound = if o.surround { 6 } else { 3 };
    let mut list = vec![(VIDEO, vec![0x1b, o.format << 4 | o.rate, 0x30, 0, 0]), (AUDIO, vec![0x81, sound << 4 | 1, LANGUAGE[0], LANGUAGE[1], LANGUAGE[2]])];
    if graphics {
        list.push((GRAPHICS, vec![0x91, LANGUAGE[0], LANGUAGE[1], LANGUAGE[2], 0]));
    }
    list
}

/// The map of the entry points: coarse ones every few seconds, fine ones between them.
fn entry_map(clip: &Clip) -> Vec<u8> {
    let (mut coarse, mut fine) = (Vec::<u8>::new(), Vec::<u8>::new());
    let mut last = None;
    let mut coarse_count = 0u64;
    for (n, (time, packet, size)) in clip.entries.iter().enumerate() {
        let here = (time >> 19, packet >> 17);
        if last != Some(here) {
            last = Some(here);
            coarse_count += 1;
            coarse.extend(((n as u32) << 14 | (time >> 19) as u32 & 0x3fff).to_be_bytes());
            coarse.extend(packet.to_be_bytes());
        }
        let bytes = size * PACKET as u32;
        let end = [131_072, 262_144, 393_216, 589_824, 917_504, 1_310_720].iter().position(|limit| bytes < *limit).unwrap_or(6) as u32 + 1;
        fine.extend((end << 28 | (time >> 9 & 0x7ff) as u32 * (1 << 17) | packet & 0x1ffff).to_be_bytes());
    }
    let mut b = vec![0u8, 1]; // one stream
    b.extend(VIDEO.to_be_bytes());
    let counts = 1u64 << 34 | coarse_count << 18 | clip.entries.len() as u64;
    b.extend(&counts.to_be_bytes()[2..]);
    b.extend(14u32.to_be_bytes());
    b.extend((4 + coarse.len() as u32).to_be_bytes());
    b.extend(coarse);
    b.extend(fine);
    let mut body = vec![0, 1]; // an entry point map
    body.extend(b);
    sized(body)
}

fn clip_info(clip: &Clip, o: &Options, graphics: bool) -> Vec<u8> {
    let mut info = vec![0, 0, 1, 1, 0, 0, 0, 0];
    info.extend(6_000_000u32.to_be_bytes());
    info.extend(clip.packets.to_be_bytes());
    info.extend([0; 128]);
    info.extend([0, 30, 0x80]);
    info.extend(b"HDMV");
    info.extend([0; 25]);
    let info = sized(info);

    let mut sequence = vec![0, 1]; // one run of arrival times, with one run of clock
    sequence.extend([0, 0, 0, 0, 1, 0]);
    sequence.extend(PCR.to_be_bytes());
    sequence.extend(0u32.to_be_bytes());
    sequence.extend(((clip.first / 2) as u32).to_be_bytes());
    sequence.extend(((clip.end / 2) as u32).to_be_bytes());

    let list = streams(o, graphics);
    let mut program = vec![0, 1, 0, 0, 0, 0];
    program.extend(PMT.to_be_bytes());
    program.extend([list.len() as u8, 0]);
    for (pid, what) in list {
        program.extend(pid.to_be_bytes());
        program.push(21);
        program.extend(&what);
        program.extend([0; 16]);
    }
    parts(b"HDMV0200", &info, &[sized(sequence), sized(program), entry_map(clip), sized(Vec::new())])
}

/// One clip of a playlist: its number and what is in it.
struct Item<'a> {
    number: usize,
    clip: &'a Clip,
    graphics: bool,
    still: bool,
}

/// The chapters of a clip: every so many minutes, none in the last five seconds.
fn chapters(clip: &Clip, minutes: u32) -> Vec<u64> {
    let length = clip.end - clip.first;
    let step = u64::from(minutes) * 60 * 90_000;
    let mut list = vec![clip.first];
    while step > 0 && list.len() as u64 * step + 5 * 90_000 < length {
        list.push(clip.first + list.len() as u64 * step);
    }
    list
}

fn playlist(items: &[Item], minutes: u32, o: &Options) -> Vec<u8> {
    let mut app = vec![0, 1, 0, 0];
    app.extend([0; 10]);
    let app = sized(app);

    let mut list = vec![0, 0];
    list.extend((items.len() as u16).to_be_bytes());
    list.extend([0, 0]);
    let mut marks = Vec::new();
    for (n, item) in items.iter().enumerate() {
        let mut b = format!("{:05}M2TS", item.number).into_bytes();
        b.extend([0, 1, 0]); // joined without a claim to be seamless
        b.extend(((item.clip.first / 2) as u32).to_be_bytes());
        b.extend(((item.clip.end / 2) as u32).to_be_bytes());
        b.extend([0; 8]);
        b.push(0);
        b.extend([if item.still { 2 } else { 0 }, 0, 0]);
        let streams = streams(o, item.graphics);
        let mut table = vec![0, 0, 1, 1, 0, u8::from(item.graphics), 0, 0, 0];
        table.extend([0; 5]);
        for (pid, what) in streams {
            table.extend([9, 1]);
            table.extend(pid.to_be_bytes());
            table.extend([0; 6]);
            table.push(what.len() as u8);
            table.extend(what);
        }
        b.extend((table.len() as u16).to_be_bytes());
        b.extend(table);
        list.extend((b.len() as u16).to_be_bytes());
        list.extend(b);
        for time in chapters(item.clip, minutes) {
            marks.extend([0, 1]);
            marks.extend((n as u16).to_be_bytes());
            marks.extend(((time / 2) as u32).to_be_bytes());
            marks.extend([0xff, 0xff, 0, 0, 0, 0]);
        }
    }
    let mut b = ((marks.len() / 14) as u16).to_be_bytes().to_vec();
    b.extend(marks);
    parts(b"MPLS0200", &app, &[sized(list), sized(b)])
}

/// `objects`: the commands of each.
fn movie_objects(objects: &[Vec<Command>]) -> Vec<u8> {
    let mut b = vec![0u8; 4];
    b.extend((objects.len() as u16).to_be_bytes());
    for commands in objects {
        b.extend([0x80, 0]); // what plays can be taken up again
        b.extend((commands.len() as u16).to_be_bytes());
        b.extend(commands.concat());
    }
    parts(b"MOBJ0200", &sized(b), &[])
}

/// `first` starts the disc, `top` is its menu, then one object for each title.
fn index(first: u16, top: u16, titles: std::ops::Range<u16>, o: &Options) -> Vec<u8> {
    let mut app = vec![0, o.format << 4 | o.rate];
    app.extend([0; 32]);
    let entry = |object: u16, title: bool| {
        let mut b = [0u8; 12];
        b[0] = 0x40;
        b[4] = if title { 0 } else { 0x40 };
        p16(&mut b, 6, object);
        b
    };
    let mut list = Vec::new();
    list.extend(entry(first, true));
    list.extend(entry(top, false));
    list.extend((titles.len() as u16).to_be_bytes());
    for object in titles {
        list.extend(entry(object, true));
    }
    parts(b"INDX0200", &sized(app), &[sized(list)])
}

// ───────────────────────── the disc

/// Writes the image. `streams` are M2TS files of FFmpeg, `pages` the menu (none: the disc starts by
/// itself); several videos get a title of their own each, after one that plays them all.
pub fn make_image(videos: &mut [Box<dyn Source>], pages: &mut [Page], label: &str, o: &Options, out: &mut dyn Write, clock: i64, mut progress: impl FnMut(f64)) -> Result<(), Error> {
    if videos.is_empty() {
        return Err(Error::Empty);
    }
    let (count, page_count) = (videos.len(), pages.len());
    // Objects: 0 starts the disc, then the pages of the menu (or one that plays title 1), then the titles.
    let tops = page_count.max(1);
    let menus: Vec<Vec<u8>> = pages.iter().enumerate().map(|(n, page)| interactive(n, &page.buttons, o, |to| u32::from(to))).collect();
    let mut clips = Vec::new();
    for (n, source) in videos.iter_mut().enumerate() {
        clips.push(remux(&mut **source, o, None, &mut |_| Ok(()))?.ok_or(Error::Unfit(n))?);
        progress((n + 1) as f64 / count as f64 * 0.35);
    }
    for (n, page) in pages.iter_mut().enumerate() {
        clips.push(remux(&mut *page.stream, o, Some(&menus[n]), &mut |_| Ok(()))?.ok_or(Error::Unfit(count + n))?);
    }

    let video = |n: usize| Item { number: n, clip: &clips[n], graphics: false, still: false };
    let mut lists = vec![playlist(&(0..count).map(video).collect::<Vec<_>>(), o.chapter_minutes, o)];
    if count > 1 {
        lists.extend((0..count).map(|n| playlist(&[video(n)], o.chapter_minutes, o)));
    }
    let titles = lists.len();
    lists.extend((0..page_count).map(|n| playlist(&[Item { number: count + n, clip: &clips[count + n], graphics: true, still: !o.menu_plays }], 0, o)));

    let mut objects = vec![vec![command(SET, 0, 0), command(TITLE, u32::from(page_count == 0), 0)]];
    if page_count == 0 {
        objects.push(vec![command(TITLE, 1, 0)]);
    }
    for n in 0..page_count {
        objects.push(vec![command(SET, 0, 0), command(PLAY, (titles + n) as u32, 0), command(OBJECT, n as u32 + 1, 0)]);
    }
    for n in 0..titles {
        // The button said in register 0 which chapter to start from.
        let mut list = vec![command(KEEP, 1, 0), command(SET, 0, 0), command(PLAY_FROM, n as u32, 1)];
        if page_count > 0 {
            list.push(command(TITLE, 0, 0));
        } else if o.repeat {
            list.push(command(TITLE, 1, 0));
        }
        objects.push(list);
    }

    let first_title = 1 + tops as u16;
    let mut files: Vec<Vec<u8>> = vec![index(0, 1, first_title..first_title + titles as u16, o), movie_objects(&objects)];
    files.extend(lists);
    files.extend(clips.iter().enumerate().map(|(n, clip)| clip_info(clip, o, n >= count)));
    let small = files.len();
    // Each small file is on the disc twice; the streams come last.
    let mut sizes: Vec<u64> = files.iter().chain(&files).map(|f| f.len() as u64).collect();
    sizes.extend(clips.iter().map(|c| u64::from(c.packets) * PACKET as u64));
    let half = |copy: bool| -> Vec<Node> {
        let shift = if copy { small } else { 0 };
        let one = |name: String, n: usize| file(&name, n + shift, files[n].len() as u64);
        let mut nodes = vec![
            one("index.bdmv".into(), 0),
            one("MovieObject.bdmv".into(), 1),
            folder("PLAYLIST", (0..titles + page_count).map(|n| one(format!("{n:05}.mpls"), 2 + n)).collect()),
            folder("CLIPINF", (0..clips.len()).map(|n| one(format!("{n:05}.clpi"), 2 + titles + page_count + n)).collect()),
            folder("BDJO", Vec::new()),
            folder("JAR", Vec::new()),
        ];
        if !copy {
            nodes.push(folder("STREAM", (0..clips.len()).map(|n| file(&format!("{n:05}.m2ts"), small * 2 + n, sizes[small * 2 + n])).collect()));
            nodes.extend([folder("AUXDATA", Vec::new()), folder("META", Vec::new())]);
        }
        nodes
    };
    let mut bdmv = half(false);
    bdmv.push(folder("BACKUP", half(true)));
    let root = [folder("BDMV", bdmv), folder("CERTIFICATE", vec![folder("BACKUP", Vec::new())])];
    let system = udf::lay_out(&root, &sizes, label, clock);

    let fill = |out: &mut dyn Write, size: u64| copy_zeros(out, u64::from(udf::sectors(size)) * SECTOR as u64 - size);
    out.write_all(&system.head)?;
    for f in files.iter().chain(&files) {
        out.write_all(f)?;
        fill(out, f.len() as u64)?;
    }
    let all: u64 = clips.iter().map(|c| u64::from(c.packets)).sum();
    let mut done = 0u64;
    let mut held = Vec::with_capacity(PIECE);
    for n in 0..clips.len() {
        let (source, buttons): (&mut dyn Source, _) = if n < count { (&mut *videos[n], None) } else { (&mut *pages[n - count].stream, Some(menus[n - count].as_slice())) };
        remux(source, o, buttons, &mut |packet| {
            held.extend(packet);
            if held.len() >= PIECE {
                out.write_all(&held)?;
                done += (held.len() / PACKET) as u64;
                held.clear();
                progress(0.35 + 0.65 * done as f64 / all as f64);
            }
            Ok(())
        })?;
        out.write_all(&held)?;
        held.clear();
        fill(out, u64::from(clips[n].packets) * PACKET as u64)?;
    }
    out.write_all(&system.tail)?;
    out.flush()?;
    debug_assert_eq!(BLOCK, 32);
    progress(1.0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::menu::Target;
    use crate::FileSource;
    use std::path::{Path, PathBuf};

    /// A short video as FFmpeg makes it for the disc; none without FFmpeg on the PATH.
    fn video(dir: &Path, name: &str, picture: &str, seconds: &str, more: &str) -> Option<PathBuf> {
        let out = dir.join(name);
        let params = format!("bluray-compat=1:nal-hrd=vbr:slices=4:open-gop=0:aud=1{more}");
        let done = std::process::Command::new("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", picture, "-f", "lavfi", "-i", "sine=440:d=200:r=48000", "-t", seconds, "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "4M", "-maxrate", "30M", "-bufsize", "30M", "-level", "4.1", "-g", "24"])
            .args(["-x264-params", &params, "-pix_fmt", "yuv420p", "-c:a", "ac3", "-ac", "2", "-b:a", "448k", "-f", "mpegts", "-mpegts_m2ts_mode", "1"])
            .arg(&out)
            .status();
        if done.is_ok_and(|s| s.success()) {
            Some(out)
        } else {
            eprintln!("skipped: no FFmpeg");
            None
        }
    }

    fn open(path: &Path) -> Box<dyn Source> {
        Box::new(FileSource::open(path).unwrap())
    }

    fn count(image: &[u8], mark: &[u8]) -> usize {
        image.chunks(SECTOR).filter(|s| s.starts_with(mark)).count()
    }

    const OPTIONS: Options = Options { format: 6, rate: 1, surround: false, chapter_minutes: 0, repeat: false, menu_plays: false };

    /// Two videos behind a menu of two pages: every list is there twice, the streams are whole.
    #[test]
    fn a_disc_with_a_menu_is_made() {
        let dir = tempfile::tempdir().unwrap();
        let Some(a) = video(dir.path(), "a.m2ts", "testsrc2=s=1920x1080:r=24000/1001", "6", "") else { return };
        let Some(b) = video(dir.path(), "b.m2ts", "mandelbrot=s=1920x1080:r=24000/1001", "3", "") else { return };
        let Some(m) = video(dir.path(), "m.m2ts", "color=navy:s=1920x1080:r=24000/1001", "1", "") else { return };
        let button = |x, to| Button { x, y: 300, w: 400, h: 200, to };
        let mut pages = [
            Page { stream: open(&m), buttons: vec![button(100, Target::Title(2, 1)), button(700, Target::Title(3, 1)), button(1300, Target::Page(2))] },
            Page { stream: open(&m), buttons: vec![button(100, Target::Page(1))] },
        ];
        let mut image = Vec::new();
        make_image(&mut [open(&a), open(&b)], &mut pages, "가족 영상", &OPTIONS, &mut image, 1_766_000_000, |_| {}).unwrap();
        if let Some(out) = std::env::var_os("MYVIDEOEDITOR_BD_OUT") {
            std::fs::write(out, &image).unwrap();
        }
        assert_eq!((count(&image, b"INDX0200"), count(&image, b"MOBJ0200")), (2, 2));
        assert_eq!((count(&image, b"MPLS0200"), count(&image, b"HDMV0200")), (10, 8), "all, two titles, two pages; four clips");
        // The streams: packets in whole units of 32, every one with its sync byte.
        let starts: Vec<usize> = (0..image.len() / SECTOR).map(|n| n * SECTOR).filter(|&at| image[at + 4] == 0x47 && image[at + PACKET + 4] == 0x47 && image[at - 3 * SECTOR + 4] != 0x47).collect();
        assert_eq!(starts.len(), 4);
        let mut last = None;
        for packet in image[starts[0]..].chunks(PACKET).take_while(|p| p.len() == PACKET && p[4] == 0x47) {
            let time = u32::from_be_bytes(packet[..4].try_into().unwrap()) & 0x3fff_ffff;
            assert!(last.is_none_or(|l| time > l), "the packets come one after the other");
            last = Some(time);
        }
        assert_eq!(image.len() % (BLOCK as usize * SECTOR), 0);
    }

    /// Pictures of two fields and small ones also fit, and chapters are cut by the clock.
    #[test]
    fn other_pictures_and_chapters_fit() {
        let dir = tempfile::tempdir().unwrap();
        let Some(tv) = video(dir.path(), "tv.m2ts", "testsrc2=s=1920x1080:r=25", "2", ":fake-interlaced=1:tff=1") else { return };
        let Some(film) = video(dir.path(), "hd.m2ts", "color=gray:s=1280x720:r=50", "130", "") else { return };
        let mut image = Vec::new();
        make_image(&mut [open(&tv)], &mut [], "TV", &Options { format: 4, rate: 3, ..OPTIONS }, &mut image, 1_766_000_000, |_| {}).unwrap();
        assert_eq!(count(&image, b"MPLS0200"), 2);
        let mut image = Vec::new();
        make_image(&mut [open(&film)], &mut [], "HD", &Options { format: 5, rate: 6, chapter_minutes: 1, repeat: true, ..OPTIONS }, &mut image, 1_766_000_000, |_| {}).unwrap();
        let list = image.chunks(SECTOR).find(|s| s.starts_with(b"MPLS0200")).unwrap();
        let marks = u32::from_be_bytes(list[12..16].try_into().unwrap()) as usize;
        assert_eq!(list[marks + 4..marks + 6], [0, 3], "three chapters");
        let time = |n: usize| u32::from_be_bytes(list[marks + 6 + n * 14 + 4..marks + 6 + n * 14 + 8].try_into().unwrap());
        assert_eq!(time(1) - time(0), 60 * 45_000);
    }

    #[test]
    fn a_file_without_a_picture_is_told() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("no.m2ts");
        std::fs::write(&path, vec![0u8; PACKET * 64]).unwrap();
        assert!(matches!(make_image(&mut [open(&path)], &mut [], "X", &OPTIONS, &mut Vec::new(), 0, |_| {}), Err(Error::Unfit(0))));
    }
}
