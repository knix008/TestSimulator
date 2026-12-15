//! Makes the image of a DVD-Video disc, ready to be written or kept: every video is a program stream
//! FFmpeg made (`-f dvd`); here its navigation packs are filled in, the IFO files are written, and all
//! of it goes into one ISO 9660 + UDF 1.02 image with the files in the order players expect.
//! The disc has one title without a menu; each video starts a chapter.
use crate::tr;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

const SECTOR: usize = 2048;
/// A VOB file holds less than 1 GB.
const VOB_SECTORS: u32 = 524_272;
const NONE: u32 = 0x3fff_ffff;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// 25 pictures a second and 576 lines; otherwise 29.97 and 480.
    pub pal: bool,
    pub wide: bool,
    /// A chapter every so many minutes (0 = one for each video).
    pub chapter_minutes: u32,
    /// Starts over at the end.
    pub repeat: bool,
}

#[derive(Clone, Debug, Default)]
struct Vobu {
    /// Sector in the whole title.
    start: u32,
    sectors: u32,
    start_ptm: u32,
    end_ptm: u32,
    /// Where the first, second and third reference pictures end (sectors after the navigation pack).
    refs: [u32; 3],
    audio: u16,
    vob: u16,
    cell: u16,
}

#[derive(Clone, Debug)]
struct Cell {
    vob: u16,
    id: u8,
    first: usize,
    last: usize,
}

fn put(b: &mut [u8], at: usize, bytes: &[u8]) {
    b[at..at + bytes.len()].copy_from_slice(bytes);
}
fn p16(b: &mut [u8], at: usize, v: u16) {
    put(b, at, &v.to_be_bytes());
}
fn p32(b: &mut [u8], at: usize, v: u32) {
    put(b, at, &v.to_be_bytes());
}

fn is_nav(s: &[u8]) -> bool {
    s[0x26..0x2c] == [0, 0, 1, 0xbf, 3, 0xd4] && s[0x400..0x406] == [0, 0, 1, 0xbf, 3, 0xfa]
}

/// The 33-bit time of a PES header, cut to 32 bits.
fn pes_time(b: &[u8]) -> u32 {
    ((u64::from(b[0] >> 1 & 7) << 30) | (u64::from(b[1]) << 22) | (u64::from(b[2] >> 1) << 15) | (u64::from(b[3]) << 7) | u64::from(b[4] >> 1)) as u32
}

/// The clock reference (90 kHz) of a pack header.
fn pack_time(b: &[u8]) -> u32 {
    ((u64::from(b[4] >> 3 & 7) << 30) | (u64::from(b[4] & 3) << 28) | (u64::from(b[5]) << 20) | (u64::from(b[6] >> 3) << 15) | (u64::from(b[6] & 3) << 13) | (u64::from(b[7]) << 5) | u64::from(b[8] >> 3)) as u32
}

/// Finds the video object units of one program stream.
fn scan(path: &Path, offset: u32, vob: u16, frame: u32) -> Result<Vec<Vobu>, String> {
    let bad = || tr!("DVD로 만들 수 없는 파일입니다: {}", "This file cannot go on a DVD: {}", path.display());
    let mut input = BufReader::with_capacity(1 << 20, File::open(path).map_err(|e| e.to_string())?);
    let mut s = [0u8; SECTOR];
    let mut out: Vec<Vobu> = Vec::new();
    let mut at = offset;
    let mut window = 0xffff_ffffu32;
    let mut pictures = 0u32;
    let mut references = 0usize;
    // The kind of the picture being read: its end gives a reference's last sector.
    let mut open_reference = false;
    let mut want_type = 0u8;
    while input.read_exact(&mut s).is_ok() {
        if s[..4] != [0, 0, 1, 0xba] {
            return Err(bad());
        }
        if is_nav(&s) {
            if let Some(v) = out.last_mut() {
                v.sectors = at - v.start;
                v.end_ptm = v.start_ptm.wrapping_add(pictures * frame);
            }
            out.push(Vobu { start: at, vob, start_ptm: u32::MAX, ..Default::default() });
            (pictures, references, open_reference, want_type, window) = (0, 0, false, 0, 0xffff_ffff);
            at += 1;
            continue;
        }
        let Some(v) = out.last_mut() else { return Err(bad()) };
        // The packets of one pack.
        let mut p = 14 + usize::from(s[13] & 7);
        while p + 9 < SECTOR && s[p..p + 3] == [0, 0, 1] {
            let id = s[p + 3];
            let len = usize::from(u16::from_be_bytes([s[p + 4], s[p + 5]]));
            let end = (p + 6 + len).min(SECTOR);
            if id == 0xe0 || id == 0xbd {
                let time = (s[p + 7] & 0x80 != 0).then(|| pes_time(&s[p + 9..p + 14]));
                let body = p + 9 + usize::from(s[p + 8]);
                if id == 0xe0 {
                    if let (Some(time), u32::MAX) = (time, v.start_ptm) {
                        v.start_ptm = time;
                    }
                    for &byte in &s[body.min(end)..end] {
                        if want_type > 0 {
                            want_type -= 1;
                            if want_type == 0 {
                                open_reference = matches!(byte >> 3 & 7, 1 | 2);
                            }
                        }
                        window = window << 8 | u32::from(byte);
                        if window == 0x100 {
                            if open_reference && references < 3 {
                                v.refs[references] = at - v.start;
                                references += 1;
                            }
                            open_reference = false;
                            pictures += 1;
                            want_type = 2;
                        }
                    }
                } else if v.audio == 0 && s.get(body) == Some(&0x80) && time.is_some_and(|t| v.start_ptm == u32::MAX || t.wrapping_add(2880) >= v.start_ptm) {
                    v.audio = (at - v.start).min(0x3ffe) as u16;
                }
            }
            p = end;
        }
        at += 1;
    }
    let Some(v) = out.last_mut() else { return Err(bad()) };
    v.sectors = at - v.start;
    v.end_ptm = v.start_ptm.wrapping_add(pictures * frame);
    for v in &mut out {
        let end = v.sectors - 1;
        for i in 0..3 {
            if v.refs[i] == 0 {
                v.refs[i] = if i == 0 { end } else { v.refs[i - 1] };
            }
        }
    }
    Ok(out)
}

/// 90 kHz → hours, minutes, seconds, pictures in BCD; the top bits of the last byte name the rate.
fn bcd_time(ticks: u64, pal: bool) -> [u8; 4] {
    let rate = if pal { 25 } else { 30 };
    let frames = if pal { ticks / 3600 } else { ticks / 3003 };
    let bcd = |n: u64| ((n / 10 % 10) << 4 | n % 10) as u8;
    let s = frames / rate;
    [bcd(s / 3600), bcd(s / 60 % 60), bcd(s % 60), bcd(frames % rate) | if pal { 0x40 } else { 0xc0 }]
}

const fn ticks(v: &Vobu) -> u64 {
    v.end_ptm.wrapping_sub(v.start_ptm) as u64
}

/// Cells: one for each chapter, at most 99.
fn cells_of(units: &mut [Vobu], o: &Options) -> Vec<Cell> {
    let total: u64 = units.iter().map(ticks).sum();
    let mut step = u64::from(o.chapter_minutes) * 60 * 90_000;
    let vobs = units.last().map_or(1, |v| v.vob as u64);
    while step > 0 && total / step + vobs > 98 {
        step += 60 * 90_000;
    }
    let mut cells: Vec<Cell> = Vec::new();
    let mut length = 0;
    for i in 0..units.len() {
        let new_vob = i == 0 || units[i].vob != units[i - 1].vob;
        if new_vob || (step > 0 && length >= step) {
            let id = if new_vob { 1 } else { cells.last().map_or(1, |c| c.id + 1) };
            cells.push(Cell { vob: units[i].vob, id, first: i, last: i });
            length = 0;
        }
        length += ticks(&units[i]);
        units[i].cell = cells.len() as u16 - 1;
        if let Some(cell) = cells.last_mut() {
            cell.last = i;
        }
    }
    cells
}

/// Fills in the navigation pack of unit `i`.
fn fill_nav(s: &mut [u8; SECTOR], units: &[Vobu], cells: &[Cell], i: usize, elapsed: u64, vob_times: (u32, u32), pal: bool) {
    let v = &units[i];
    let cell = &cells[usize::from(v.cell)];
    let time = bcd_time(elapsed, pal);
    s[0x2d..0x400].fill(0);
    p32(s, 0x2d, v.start);
    p32(s, 0x39, v.start_ptm);
    p32(s, 0x3d, v.end_ptm);
    put(s, 0x45, &time);
    let scr = pack_time(s);
    s[0x407..0x800].fill(0);
    p32(s, 0x407, scr);
    p32(s, 0x40b, v.start);
    p32(s, 0x40f, v.sectors - 1);
    for (k, r) in v.refs.iter().enumerate() {
        p32(s, 0x413 + k * 4, *r);
    }
    p16(s, 0x41f, v.vob);
    s[0x422] = cell.id;
    put(s, 0x423, &time);
    p32(s, 0x433, vob_times.0);
    p32(s, 0x437, vob_times.1);
    // Where to jump when searching: units about n half seconds away, inside this cell.
    const STEPS: [u32; 19] = [240, 120, 60, 20, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    let find = |half: u32, forward: bool| {
        let wanted = u64::from(half) * 45_000;
        let mut passed = 0;
        let mut k = i;
        while passed < wanted {
            if if forward { k >= cell.last } else { k <= cell.first } {
                return None;
            }
            passed += if forward { ticks(&units[k]) } else { ticks(&units[k - 1]) };
            k = if forward { k + 1 } else { k - 1 };
        }
        Some(k)
    };
    let entry = |k: Option<usize>| k.map_or(NONE, |k| 0x8000_0000 | if k.abs_diff(i) > 1 { 0x4000_0000 } else { 0 } | units[k].start.abs_diff(v.start));
    let next = (i < cell.last).then_some(i + 1);
    let before = (i > cell.first).then(|| i - 1);
    let sri = 0x4f1;
    p32(s, sri, entry(next));
    for (n, half) in STEPS.iter().enumerate() {
        p32(s, sri + 4 + n * 4, entry(find(*half, true)));
        p32(s, sri + 88 + (18 - n) * 4, entry(find(*half, false)));
    }
    p32(s, sri + 80, entry(next));
    p32(s, sri + 84, entry(before));
    p32(s, sri + 164, entry(before));
    p16(s, 0x599, v.audio);
}

/// The attributes of the picture and the sound (AC-3, stereo), as both IFO files hold them.
fn attributes(b: &mut [u8], at: usize, o: &Options) {
    b[at] = 0x40 | if o.pal { 0x10 } else { 0 } | if o.wide { 0x0c | 0x02 } else { 0x03 };
    p16(b, at + 2, 1);
    b[at + 5] = 0xc1;
}

fn sectors_of(bytes: usize) -> u32 {
    bytes.div_ceil(SECTOR) as u32
}

/// Puts tables one after another, each on a sector of its own; answers the first sector of each.
fn append(b: &mut Vec<u8>, table: &[u8]) -> u32 {
    let at = sectors_of(b.len());
    b.resize(at as usize * SECTOR, 0);
    b.extend_from_slice(table);
    b.resize(sectors_of(b.len()) as usize * SECTOR, 0);
    at
}

fn program_chain(units: &[Vobu], cells: &[Cell], o: &Options) -> Vec<u8> {
    let mut b = vec![0u8; 0xec];
    let time = |from: usize, to: usize| bcd_time(units[from..=to].iter().map(ticks).sum(), o.pal);
    b[2] = cells.len() as u8;
    b[3] = cells.len() as u8;
    put(&mut b, 4, &time(0, units.len() - 1));
    p16(&mut b, 0x0c, 0x8000);
    // At the end: start over, or stop.
    let commands = b.len();
    let end: [u8; 8] = if o.repeat { [0x20, 1, 0, 0, 0, 0, 0, 9] } else { [0x30, 1, 0, 0, 0, 0, 0, 0] };
    b.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 15]);
    b.extend_from_slice(&end);
    let map = b.len();
    b.extend(1..=cells.len() as u8);
    if b.len() % 2 == 1 {
        b.push(0);
    }
    let playback = b.len();
    for c in cells {
        let mut e = [0u8; 24];
        e[0] = if c.id == 1 { 0x02 } else { 0x08 };
        put(&mut e, 4, &time(c.first, c.last));
        let (first, last) = (&units[c.first], &units[c.last]);
        p32(&mut e, 8, first.start);
        p32(&mut e, 16, last.start);
        p32(&mut e, 20, last.start + last.sectors - 1);
        b.extend_from_slice(&e);
    }
    let position = b.len();
    for c in cells {
        b.extend_from_slice(&[(c.vob >> 8) as u8, c.vob as u8, 0, c.id]);
    }
    for (at, value) in [(0xe4, commands), (0xe6, map), (0xe8, playback), (0xea, position)] {
        p16(&mut b, at, value as u16);
    }
    b
}

/// A table whose header is a count and the address of its last byte.
fn counted(count: usize, body: &[u8]) -> Vec<u8> {
    let mut b = vec![0u8; 8];
    p16(&mut b, 0, count as u16);
    p32(&mut b, 4, (8 + body.len() - 1) as u32);
    b.extend_from_slice(body);
    b
}

fn title_set_info(units: &[Vobu], cells: &[Cell], o: &Options) -> Vec<u8> {
    let mut b = vec![0u8; SECTOR];
    put(&mut b, 0, b"DVDVIDEO-VTS");
    p16(&mut b, 0x20, 0x0011);
    p32(&mut b, 0x80, 0x3d7);
    attributes(&mut b, 0x200, o);

    let mut chapters = 12u32.to_be_bytes().to_vec();
    for n in 1..=cells.len() as u16 {
        chapters.extend_from_slice(&[0, 1, (n >> 8) as u8, n as u8]);
    }
    let ptt = append(&mut b, &counted(1, &chapters));

    let mut chains = vec![0x81, 0, 0, 0, 0, 0, 0, 16];
    chains.extend(program_chain(units, cells, o));
    let pgci = append(&mut b, &counted(1, &chains));

    // The time map: the unit playing at every n-th second.
    let total: u64 = units.iter().map(ticks).sum();
    let unit = (total / 90_000 / 2000 + 1).min(255) as u8;
    let mut entries = Vec::new();
    let (mut passed, mut vob) = (0u64, 1);
    for v in units {
        while passed + ticks(v) > (entries.len() as u64 + 1) * u64::from(unit) * 90_000 {
            entries.push(v.start | if v.vob == vob { 0 } else { 0x8000_0000 });
            vob = v.vob;
        }
        passed += ticks(v);
    }
    let mut map = 12u32.to_be_bytes().to_vec();
    map.extend_from_slice(&[unit, 0, (entries.len() >> 8) as u8, entries.len() as u8]);
    map.extend(entries.iter().flat_map(|e| e.to_be_bytes()));
    let tmap = append(&mut b, &counted(1, &map));

    let mut addresses = Vec::new();
    for c in cells {
        let last = &units[c.last];
        addresses.extend_from_slice(&[(c.vob >> 8) as u8, c.vob as u8, c.id, 0]);
        addresses.extend_from_slice(&units[c.first].start.to_be_bytes());
        addresses.extend_from_slice(&(last.start + last.sectors - 1).to_be_bytes());
    }
    let c_adt = append(&mut b, &counted(usize::from(cells.last().map_or(1, |c| c.vob)), &addresses));

    let mut admap = ((4 + units.len() * 4 - 1) as u32).to_be_bytes().to_vec();
    admap.extend(units.iter().flat_map(|v| v.start.to_be_bytes()));
    let vobu = append(&mut b, &admap);

    let size = sectors_of(b.len());
    let title: u32 = units.iter().map(|v| v.sectors).sum();
    for (at, value) in [(0x0c, size * 2 + title - 1), (0x1c, size - 1), (0xc4, size), (0xc8, ptt), (0xcc, pgci), (0xd4, tmap), (0xe0, c_adt), (0xe4, vobu)] {
        p32(&mut b, at, value);
    }
    b
}

/// VIDEO_TS.IFO. `sectors`: the size of the whole manager with its backup (the title set follows).
fn manager_info(chapters: usize, title_set: &[u8], sectors: u32, repeat_first: &[u8; 8]) -> Vec<u8> {
    let mut b = vec![0u8; SECTOR];
    put(&mut b, 0, b"DVDVIDEO-VMG");
    p16(&mut b, 0x20, 0x0011);
    p16(&mut b, 0x26, 1);
    p16(&mut b, 0x28, 1);
    b[0x2a] = 1;
    p16(&mut b, 0x3e, 1);
    put(&mut b, 0x40, b"MYVIDEOEDITOR");
    // What plays first: a chain with nothing but the jump to the title.
    p32(&mut b, 0x84, 0x400);
    p16(&mut b, 0x400 + 0xe4, 0xec);
    put(&mut b, 0x4ec, &[0, 1, 0, 0, 0, 0, 0, 15]);
    put(&mut b, 0x4f4, repeat_first);
    p32(&mut b, 0x80, 0x4fb);
    let mut title = vec![0, 1, (chapters >> 8) as u8, chapters as u8, 0, 0, 1, 1];
    title.extend_from_slice(&sectors.to_be_bytes());
    let titles = append(&mut b, &counted(1, &title));
    let mut atrt = 12u32.to_be_bytes().to_vec();
    atrt.extend_from_slice(&0x307u32.to_be_bytes());
    atrt.extend_from_slice(&title_set[0x22..0x26]);
    atrt.extend_from_slice(&title_set[0x100..0x400]);
    let attributes = append(&mut b, &counted(1, &atrt));
    let size = sectors_of(b.len());
    for (at, value) in [(0x0c, sectors - 1), (0x1c, size - 1), (0xc4, titles), (0xd0, attributes)] {
        p32(&mut b, at, value);
    }
    b
}

/// Writes the image. `progress` hears the share that is done.
pub fn make_image(vobs: &[PathBuf], label: &str, o: &Options, out: &Path, mut progress: impl FnMut(f64)) -> Result<(), String> {
    if vobs.is_empty() {
        return Err(tr!("구울 파일이 없습니다.", "There are no files to burn."));
    }
    let frame = if o.pal { 3600 } else { 3003 };
    let mut units = Vec::new();
    let mut sectors = 0;
    for (n, path) in vobs.iter().enumerate() {
        let part = scan(path, sectors, n as u16 + 1, frame)?;
        sectors += part.iter().map(|v| v.sectors).sum::<u32>();
        units.extend(part);
        progress((n + 1) as f64 / vobs.len() as f64 * 0.3);
    }
    let cells = cells_of(&mut units, o);
    let vts = title_set_info(&units, &cells, o);
    let vts_size = sectors_of(vts.len());
    // The copy of the manager starts on another error correction block (16 sectors) than the original.
    let vmg_size = sectors_of(manager_info(1, &vts, 1, &[0; 8]).len());
    let vmg_total = 16 + vmg_size;
    let jump = [0x30, 2, 0, 0, 0, 1, 0, 0];
    let vmg = manager_info(cells.len(), &vts, vmg_total, &jump);

    let mut files = vec![Entry::new("VIDEO_TS.IFO", 0, vmg.len() as u64), Entry::new("VIDEO_TS.BUP", 16, vmg.len() as u64), Entry::new("VTS_01_0.IFO", vmg_total, vts.len() as u64)];
    let title = vmg_total + vts_size;
    for (n, from) in (0..sectors).step_by(VOB_SECTORS as usize).enumerate() {
        files.push(Entry::new(&format!("VTS_01_{}.VOB", n + 1), title + from, u64::from(VOB_SECTORS.min(sectors - from)) * SECTOR as u64));
    }
    if files.len() > 12 {
        return Err(tr!("동영상이 DVD 한 장에 담기에 너무 깁니다.", "The videos are too long for one DVD."));
    }
    files.push(Entry::new("VTS_01_0.BUP", title + sectors, vts.len() as u64));
    let total = title + sectors + vts_size;

    let io = |e: std::io::Error| e.to_string();
    let mut image = BufWriter::with_capacity(1 << 20, File::create(out).map_err(io)?);
    let (head, tail) = file_system(&files, total, label);
    image.write_all(&head).map_err(io)?;
    image.write_all(&vmg).map_err(io)?;
    image.write_all(&vec![0; (16 - vmg_size as usize) * SECTOR]).map_err(io)?;
    image.write_all(&vmg).map_err(io)?;
    image.write_all(&vts).map_err(io)?;

    let mut vob_times = Vec::new();
    for n in 1..=vobs.len() as u16 {
        let mut of = units.iter().filter(|v| v.vob == n);
        let first = of.next().map_or(0, |v| v.start_ptm);
        vob_times.push((first, units.iter().rfind(|v| v.vob == n).map_or(0, |v| v.end_ptm)));
    }
    let mut s = [0u8; SECTOR];
    let (mut i, mut elapsed, mut done) = (0, 0u64, 0u32);
    for path in vobs {
        let mut input = BufReader::with_capacity(1 << 20, File::open(path).map_err(io)?);
        while input.read_exact(&mut s).is_ok() {
            if is_nav(&s) {
                if i == cells[usize::from(units[i].cell)].first {
                    elapsed = 0;
                }
                fill_nav(&mut s, &units, &cells, i, elapsed, vob_times[usize::from(units[i].vob) - 1], o.pal);
                elapsed += ticks(&units[i]);
                i += 1;
            }
            image.write_all(&s).map_err(io)?;
            done += 1;
            if done % 8192 == 0 {
                progress(0.3 + 0.7 * f64::from(done) / f64::from(sectors));
            }
        }
    }
    image.write_all(&vts).map_err(io)?;
    image.write_all(&tail).map_err(io)?;
    image.flush().map_err(io)?;
    progress(1.0);
    Ok(())
}

// ───────────────────────── the file system: ISO 9660 and UDF 1.02 over the same files

struct Entry {
    name: String,
    /// Sector after the first file's.
    at: u32,
    size: u64,
}

impl Entry {
    fn new(name: &str, at: u32, size: u64) -> Self {
        Self { name: name.into(), at, size }
    }
}

fn crc16(data: &[u8]) -> u16 {
    data.iter().fold(0u16, |crc, byte| (0..8).fold(crc ^ u16::from(*byte) << 8, |c, _| if c & 0x8000 == 0 { c << 1 } else { c << 1 ^ 0x1021 }))
}

fn l16(b: &mut [u8], at: usize, v: u16) {
    put(b, at, &v.to_le_bytes());
}
fn l32(b: &mut [u8], at: usize, v: u32) {
    put(b, at, &v.to_le_bytes());
}
fn l64(b: &mut [u8], at: usize, v: u64) {
    put(b, at, &v.to_le_bytes());
}
/// ISO 9660 keeps its numbers in both byte orders.
fn both32(b: &mut [u8], at: usize, v: u32) {
    l32(b, at, v);
    p32(b, at + 4, v);
}
fn both16(b: &mut [u8], at: usize, v: u16) {
    l16(b, at, v);
    p16(b, at + 2, v);
}

/// Writes the tag of a UDF descriptor: its kind, place and check sums.
fn tag(b: &mut [u8], kind: u16, place: u32, length: usize) {
    l16(b, 0, kind);
    l16(b, 2, 2);
    l16(b, 8, crc16(&b[16..length]));
    l16(b, 10, (length - 16) as u16);
    l32(b, 12, place);
    b[4] = 0;
    b[4] = b[..16].iter().fold(0u8, |sum, x| sum.wrapping_add(*x));
}

/// Text in a UDF field of `size` bytes: 8 or 16 bits a character, its length in the last byte.
fn dstring(text: &str, size: usize) -> Vec<u8> {
    let mut b = vec![0u8; size];
    let code = cs0(text, size - 1);
    if code.len() > 1 {
        put(&mut b, 0, &code);
        b[size - 1] = code.len() as u8;
    }
    b
}

fn cs0(text: &str, room: usize) -> Vec<u8> {
    let narrow = text.chars().all(|c| (c as u32) < 256);
    let mut b = vec![if narrow { 8 } else { 16 }];
    for unit in text.encode_utf16() {
        let bytes = if narrow { vec![unit as u8] } else { unit.to_be_bytes().to_vec() };
        if b.len() + bytes.len() > room {
            break;
        }
        b.extend(bytes);
    }
    b
}

fn regid(b: &mut [u8], at: usize, name: &str, suffix: &[u8]) {
    put(b, at + 1, name.as_bytes());
    put(b, at + 24, suffix);
}

fn charspec(b: &mut [u8], at: usize) {
    put(b, at + 1, b"OSTA Compressed Unicode");
}

/// Today, as UDF writes it (12 bytes).
fn udf_time() -> [u8; 12] {
    let (y, m, d, h, min, s) = now();
    let mut b = [0u8; 12];
    l16(&mut b, 0, 0x1000);
    l16(&mut b, 2, y);
    put(&mut b, 4, &[m, d, h, min, s]);
    b
}

/// The date and time (UTC) from the system clock.
fn now() -> (u16, u8, u8, u8, u8, u8) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
    let (days, rest) = (secs.div_euclid(86_400) + 719_468, secs.rem_euclid(86_400));
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    ((yoe + era * 400 + i64::from(month <= 2)) as u16, month as u8, (doy - (153 * mp + 2) / 5 + 1) as u8, (rest / 3600) as u8, (rest / 60 % 60) as u8, (rest % 60) as u8)
}

const PARTITION: u32 = 257;
const UDF_SUFFIX: [u8; 8] = [0x02, 0x01, 0, 0, 0, 0, 0, 0];

/// Everything before the files and everything after them. The files start on a fresh 16-sector block.
fn file_system(files: &[Entry], total: u32, label: &str) -> (Vec<u8>, Vec<u8>) {
    // In the partition: 0 file set, 1 its end, 2 root, 3 root's list, 4 VIDEO_TS, 5-6 its list,
    // 7 AUDIO_TS, 8 its list, 9… one entry for each file.
    let first = (PARTITION + 9 + files.len() as u32).div_ceil(16) * 16;
    let end = first + total;
    // The image ends on a 16-sector block, its last sector pointing at the descriptors.
    let size = (end + 1).div_ceil(16) * 16;
    let length = size - PARTITION - 1;
    let mut b = vec![0u8; first as usize * SECTOR];
    let set = |b: &mut Vec<u8>, sector: u32, bytes: &[u8]| put(b, sector as usize * SECTOR, bytes);
    let stamp = udf_time();

    // ── ISO 9660
    let (y, m, d, h, min, s) = now();
    let record = |name: &[u8], at: u32, size: u32, folder: bool| {
        let len = 33 + name.len() + usize::from(name.len() % 2 == 0);
        let mut r = vec![0u8; len];
        r[0] = len as u8;
        both32(&mut r, 2, at);
        both32(&mut r, 10, size);
        put(&mut r, 18, &[(y - 1900) as u8, m, d, h, min, s, 0]);
        r[25] = if folder { 2 } else { 0 };
        both16(&mut r, 28, 1);
        r[32] = name.len() as u8;
        put(&mut r, 33, name);
        r
    };
    const ROOT: u32 = 24;
    const VIDEO: u32 = 25;
    const AUDIO: u32 = 26;
    let folder = |own: u32, rest: &[Vec<u8>]| {
        let mut b = record(&[0], own, SECTOR as u32, true);
        b.extend(record(&[1], ROOT, SECTOR as u32, true));
        b.extend(rest.concat());
        b
    };
    let mut sorted: Vec<&Entry> = files.iter().collect();
    sorted.sort_by(|a, b| a.name.cmp(&b.name));
    set(&mut b, ROOT, &folder(ROOT, &[record(b"AUDIO_TS", AUDIO, SECTOR as u32, true), record(b"VIDEO_TS", VIDEO, SECTOR as u32, true)]));
    set(&mut b, VIDEO, &folder(VIDEO, &sorted.iter().map(|f| record(format!("{};1", f.name).as_bytes(), first + f.at, f.size as u32, false)).collect::<Vec<_>>()));
    set(&mut b, AUDIO, &folder(AUDIO, &[]));
    let paths = |big: bool| {
        let mut t = Vec::new();
        for (name, at) in [(&[0u8][..], ROOT), (b"AUDIO_TS", AUDIO), (b"VIDEO_TS", VIDEO)] {
            t.extend_from_slice(&[name.len() as u8, 0]);
            t.extend_from_slice(&if big { at.to_be_bytes() } else { at.to_le_bytes() });
            t.extend_from_slice(&if big { [0, 1] } else { [1, 0] });
            t.extend_from_slice(name);
            if name.len() % 2 == 1 {
                t.push(0);
            }
        }
        t
    };
    set(&mut b, 22, &paths(false));
    set(&mut b, 23, &paths(true));
    let mut v = [0u8; SECTOR];
    v[0] = 1;
    put(&mut v, 1, b"CD001\x01");
    v[8..72].fill(b' ');
    let plain: String = label.to_uppercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).take(32).collect();
    put(&mut v, 40, plain.as_bytes());
    both32(&mut v, 80, size);
    both16(&mut v, 120, 1);
    both16(&mut v, 124, 1);
    both16(&mut v, 128, SECTOR as u16);
    both32(&mut v, 132, paths(false).len() as u32);
    l32(&mut v, 140, 22);
    p32(&mut v, 148, 23);
    put(&mut v, 156, &record(&[0], ROOT, SECTOR as u32, true));
    v[190..813].fill(b' ');
    put(&mut v, 574, b"MYVIDEOEDITOR");
    let date = format!("{y:04}{m:02}{d:02}{h:02}{min:02}{s:02}00");
    for at in [813, 830] {
        put(&mut v, at, date.as_bytes());
    }
    for at in [847, 864] {
        v[at..at + 16].fill(b'0');
    }
    v[881] = 1;
    set(&mut b, 16, &v);
    set(&mut b, 17, b"\xffCD001\x01");

    // ── UDF: first what kind of disc this is
    for (n, id) in [b"BEA01", b"NSR02", b"TEA01"].iter().enumerate() {
        let mut v = [0u8; 8];
        put(&mut v, 1, *id);
        v[6] = 1;
        set(&mut b, 18 + n as u32, &v);
    }
    for base in [32u32, 48] {
        let mut d = [0u8; 512]; // primary volume
        put(&mut d, 24, &dstring(label, 32));
        l16(&mut d, 56, 1);
        l16(&mut d, 58, 1);
        l16(&mut d, 60, 2);
        l16(&mut d, 62, 3);
        l32(&mut d, 64, 1);
        l32(&mut d, 68, 1);
        put(&mut d, 72, &dstring(&format!("{:08X}{plain:.20}", crc16(date.as_bytes())), 128));
        charspec(&mut d, 200);
        charspec(&mut d, 264);
        put(&mut d, 376, &stamp);
        regid(&mut d, 388, "*MyVideoEditor", &[]);
        tag(&mut d, 1, base, 512);
        set(&mut b, base, &d);

        let mut d = [0u8; 512]; // implementation use
        l32(&mut d, 16, 1);
        regid(&mut d, 20, "*UDF LV Info", &UDF_SUFFIX);
        charspec(&mut d, 52);
        put(&mut d, 116, &dstring(label, 128));
        regid(&mut d, 352, "*MyVideoEditor", &[]);
        tag(&mut d, 4, base + 1, 512);
        set(&mut b, base + 1, &d);

        let mut d = [0u8; 512]; // partition
        l32(&mut d, 16, 2);
        l16(&mut d, 20, 1);
        put(&mut d, 25, b"+NSR02");
        l32(&mut d, 184, 1); // read only
        l32(&mut d, 188, PARTITION);
        l32(&mut d, 192, length);
        regid(&mut d, 196, "*MyVideoEditor", &[]);
        tag(&mut d, 5, base + 2, 512);
        set(&mut b, base + 2, &d);

        let mut d = [0u8; 446]; // logical volume
        l32(&mut d, 16, 3);
        charspec(&mut d, 20);
        put(&mut d, 84, &dstring(label, 128));
        l32(&mut d, 212, SECTOR as u32);
        regid(&mut d, 216, "*OSTA UDF Compliant", &UDF_SUFFIX);
        l32(&mut d, 248, 2 * SECTOR as u32); // where the file set is
        l32(&mut d, 264, 6);
        l32(&mut d, 268, 1);
        regid(&mut d, 272, "*MyVideoEditor", &[]);
        l32(&mut d, 432, 2 * SECTOR as u32);
        l32(&mut d, 436, 64);
        put(&mut d, 440, &[1, 6, 1, 0, 0, 0]);
        tag(&mut d, 6, base + 3, 446);
        set(&mut b, base + 3, &d);

        let mut d = [0u8; 512]; // no space left over
        l32(&mut d, 16, 4);
        tag(&mut d, 7, base + 4, 24);
        set(&mut b, base + 4, &d);
        let mut d = [0u8; 512];
        tag(&mut d, 8, base + 5, 512);
        set(&mut b, base + 5, &d);
    }
    let mut d = [0u8; 134]; // the volume is closed properly
    put(&mut d, 16, &stamp);
    l32(&mut d, 28, 1);
    l64(&mut d, 40, 16 + files.len() as u64);
    l32(&mut d, 72, 1);
    l32(&mut d, 76, 46);
    l32(&mut d, 84, length);
    regid(&mut d, 88, "*MyVideoEditor", &[]);
    l32(&mut d, 120, files.len() as u32);
    l32(&mut d, 124, 3);
    l16(&mut d, 128, 0x0102);
    l16(&mut d, 130, 0x0102);
    l16(&mut d, 132, 0x0102);
    tag(&mut d, 9, 64, 134);
    set(&mut b, 64, &d);
    let mut d = [0u8; 512];
    tag(&mut d, 8, 65, 512);
    set(&mut b, 65, &d);

    let anchor = |place: u32| {
        let mut d = [0u8; 512];
        for (at, sector) in [(16, 32), (24, 48)] {
            l32(&mut d, at, 16 * SECTOR as u32);
            l32(&mut d, at + 4, sector);
        }
        tag(&mut d, 2, place, 512);
        d
    };
    set(&mut b, 256, &anchor(256));

    // ── the file set and the files
    let part = |n: u32| PARTITION + n;
    let mut d = [0u8; 512];
    put(&mut d, 16, &stamp);
    l16(&mut d, 28, 3);
    l16(&mut d, 30, 3);
    l32(&mut d, 32, 1);
    l32(&mut d, 36, 1);
    charspec(&mut d, 48);
    put(&mut d, 112, &dstring(label, 128));
    charspec(&mut d, 240);
    put(&mut d, 304, &dstring(label, 32));
    l32(&mut d, 400, SECTOR as u32);
    l32(&mut d, 404, 2);
    regid(&mut d, 416, "*OSTA UDF Compliant", &UDF_SUFFIX);
    tag(&mut d, 256, 0, 512);
    set(&mut b, part(0), &d);
    let mut d = [0u8; 512];
    tag(&mut d, 8, 1, 512);
    set(&mut b, part(1), &d);

    let file_entry = |place: u32, folder: bool, links: u16, id: u64, data: u32, size: u64| {
        let mut d = [0u8; 184];
        l16(&mut d, 20, 4); // strategy 4, one entry
        l16(&mut d, 24, 1);
        d[27] = if folder { 4 } else { 5 };
        l16(&mut d, 34, 0); // short allocation descriptors
        l32(&mut d, 36, u32::MAX);
        l32(&mut d, 40, u32::MAX);
        l32(&mut d, 44, 0x14a5); // all may read
        l16(&mut d, 48, links);
        l64(&mut d, 56, size);
        l64(&mut d, 64, size.div_ceil(SECTOR as u64));
        for at in [72, 84, 96] {
            put(&mut d, at, &stamp);
        }
        l32(&mut d, 108, 1);
        regid(&mut d, 128, "*MyVideoEditor", &[]);
        l64(&mut d, 160, id);
        l32(&mut d, 172, 8);
        l32(&mut d, 176, size as u32);
        l32(&mut d, 180, data);
        tag(&mut d, 261, place, 184);
        d
    };
    // A folder's list: the folder above, then each name with the place of its entry.
    let list = |data: u32, above: u32, entries: &[(&str, u32, u64, bool)]| {
        let mut out: Vec<u8> = Vec::new();
        let mut add = |name: &[u8], entry: u32, id: u64, flags: u8| {
            let mut d = vec![0u8; (38 + name.len()).div_ceil(4) * 4];
            l16(&mut d, 16, 1);
            d[18] = flags;
            d[19] = name.len() as u8;
            l32(&mut d, 20, SECTOR as u32);
            l32(&mut d, 24, entry);
            l32(&mut d, 32, id as u32);
            put(&mut d, 38, name);
            let place = data + (out.len() / SECTOR) as u32;
            let len = d.len();
            tag(&mut d, 257, place, len);
            out.extend(d);
        };
        add(&[], above, 0, 0x0a);
        for (name, entry, id, folder) in entries {
            add(&cs0(name, 255), *entry, *id, if *folder { 2 } else { 0 });
        }
        out
    };
    let root = list(3, 2, &[("AUDIO_TS", 7, 17, true), ("VIDEO_TS", 4, 16, true)]);
    let video: Vec<(&str, u32, u64, bool)> = files.iter().enumerate().map(|(n, f)| (f.name.as_str(), 9 + n as u32, 18 + n as u64, false)).collect();
    let video = list(5, 2, &video);
    let audio = list(8, 2, &[]);
    for (place, links, id, data, content) in [(2, 3, 0, 3, &root), (4, 1, 16, 5, &video), (7, 1, 17, 8, &audio)] {
        set(&mut b, part(place), &file_entry(place, true, links, id, data, content.len() as u64));
        set(&mut b, part(data), content);
    }
    for (n, f) in files.iter().enumerate() {
        let place = 9 + n as u32;
        set(&mut b, part(place), &file_entry(place, false, 1, 18 + u64::from(n as u32), first + f.at - PARTITION, f.size));
    }
    let mut tail = vec![0u8; (size - end) as usize * SECTOR];
    let last = tail.len() - SECTOR;
    put(&mut tail, last, &anchor(size - 1));
    (b, tail)
}

/// The bytes of a file in an image made here (for checks): its sectors follow the ISO 9660 list.
#[cfg_attr(not(test), allow(dead_code))]
pub fn read_back(image: &Path, name: &str, limit: usize) -> Option<Vec<u8>> {
    let mut f = File::open(image).ok()?;
    let mut dir = [0u8; SECTOR];
    f.seek(SeekFrom::Start(25 * SECTOR as u64)).ok()?;
    f.read_exact(&mut dir).ok()?;
    let mut at = 0;
    while dir[at] > 0 {
        let len = usize::from(dir[at + 32]);
        if dir[at + 33..at + 33 + len] == *format!("{name};1").as_bytes() {
            let sector = u32::from_le_bytes(dir[at + 2..at + 6].try_into().ok()?);
            let size = u32::from_le_bytes(dir[at + 10..at + 14].try_into().ok()?) as usize;
            let mut out = vec![0u8; size.min(limit)];
            f.seek(SeekFrom::Start(u64::from(sector) * SECTOR as u64)).ok()?;
            f.read_exact(&mut out).ok()?;
            return Some(out);
        }
        at += usize::from(dir[at]);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_bcd() {
        assert_eq!(bcd_time(90_000 * 3725 + 3600 * 12, true), [0x01, 0x02, 0x05, 0x52]);
        assert_eq!(bcd_time(3003 * 31, false), [0, 0, 1, 0xc1]);
    }

    #[test]
    fn check_sums_follow_the_standard() {
        assert_eq!(crc16(b"123456789"), 0x31c3);
        assert_eq!(crc16(&[0x70, 0x6a, 0x77]), 0x3299);
    }

    /// Two short videos become a disc image; needs FFmpeg on the PATH (skipped otherwise).
    #[test]
    fn a_disc_image_is_made() {
        let dir = tempfile::tempdir().unwrap();
        let mut vobs = Vec::new();
        for (n, source) in ["testsrc2=s=720x576:r=25:d=6", "mandelbrot=s=720x576:r=25:end_scale=0.1"].iter().enumerate() {
            let out = dir.path().join(format!("{n}.vob"));
            let done = std::process::Command::new("ffmpeg")
                .args(["-v", "error", "-y", "-f", "lavfi", "-i", source, "-f", "lavfi", "-i", "sine=440:d=6", "-t", "6", "-aspect", "16:9", "-c:v", "mpeg2video", "-b:v", "4M", "-maxrate", "8M", "-bufsize", "1835k", "-g", "15", "-bf", "2", "-flags", "+cgop", "-sc_threshold", "1000000000", "-pix_fmt", "yuv420p", "-c:a", "ac3", "-ar", "48000", "-ac", "2", "-b:a", "192k", "-f", "dvd", "-muxrate", "10080000", "-packetsize", "2048"])
                .arg(&out)
                .status();
            if !done.is_ok_and(|s| s.success()) {
                eprintln!("skipped: no FFmpeg");
                return;
            }
            vobs.push(out);
        }
        let image = std::env::var_os("MYVIDEOEDITOR_DVD_OUT").map_or_else(|| dir.path().join("dvd.iso"), PathBuf::from);
        let options = Options { pal: true, wide: true, chapter_minutes: 0, repeat: false };
        make_image(&vobs, "가족 영상", &options, &image, |_| {}).unwrap();
        let vts = read_back(&image, "VTS_01_0.IFO", 1 << 20).unwrap();
        assert_eq!(&vts[..12], b"DVDVIDEO-VTS");
        assert_eq!(vts, read_back(&image, "VTS_01_0.BUP", 1 << 20).unwrap());
        assert_eq!(&read_back(&image, "VIDEO_TS.IFO", 4096).unwrap()[..12], b"DVDVIDEO-VMG");
        // 12 seconds in two chapters, and the first navigation pack names its own place and length.
        let chain = 8 + 8 + u32::from_be_bytes(vts[0xcc..0xd0].try_into().unwrap()) as usize * SECTOR;
        assert_eq!(&vts[chain + 2..chain + 8], &[2, 2, 0, 0, 0x12, 0x40]);
        let vob = read_back(&image, "VTS_01_1.VOB", 1 << 22).unwrap();
        assert!(is_nav(&vob[..SECTOR]));
        let end = u32::from_be_bytes(vob[0x40f..0x413].try_into().unwrap()) as usize + 1;
        assert!(is_nav(&vob[end * SECTOR..(end + 1) * SECTOR]), "the next unit follows the first");
        assert_eq!(image.metadata().unwrap().len() % (16 * SECTOR as u64), 0);
    }
}
