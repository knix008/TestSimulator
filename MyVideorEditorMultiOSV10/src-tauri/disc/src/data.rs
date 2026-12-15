//! A data disc as an image: ISO 9660 with the Joliet names every system reads (long, in any language).
//! Files over 4 GB are written in several extents, as level 3 of the standard allows.
use crate::{both16, both32, copy, date, l32, p32, put, Error, Source, SECTOR};
use std::collections::{BTreeMap, HashSet};
use std::io::Write;

/// A file on the disc: its place with folders ("photos/2026/one.jpg") and its bytes.
pub struct DataFile {
    pub path: String,
    pub source: Box<dyn Source>,
}

/// The most one extent takes: whole sectors below 4 GB.
const EXTENT: u64 = 0xffff_f800;

#[derive(Default)]
struct Folder {
    folders: BTreeMap<String, Folder>,
    /// Name → number in the list.
    files: BTreeMap<String, usize>,
}

/// One folder, in the order of the path table (by depth, then parent, then name).
struct Place {
    plain: Vec<u8>,
    long: Vec<u8>,
    parent: usize,
    /// (plain name, long name, number of the file or of the folder, is it a folder)
    entries: Vec<(Vec<u8>, Vec<u8>, usize, bool)>,
}

/// A name for old systems: capital letters, digits and underscores, different from its neighbours.
fn plain_name(name: &str, folder: bool, taken: &mut HashSet<String>) -> Vec<u8> {
    let clean = |text: &str, room: usize| text.to_uppercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).take(room).collect::<String>();
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) if !folder && !stem.is_empty() => (clean(stem, 20), clean(extension, 6)),
        _ => (clean(name, 20), String::new()),
    };
    let mut n = 0;
    loop {
        let stem = if n == 0 { stem.clone() } else { format!("{stem}_{n}") };
        let full = if folder { stem } else { format!("{stem}.{extension};1") };
        if taken.insert(full.clone()) {
            return full.into_bytes();
        }
        n += 1;
    }
}

/// The Joliet name: 16 bits a character, at most 64 of them.
fn long_name(name: &str, folder: bool) -> Vec<u8> {
    let allowed: String = name.chars().map(|c| if "*/:;?\\".contains(c) || c.is_control() { '_' } else { c }).collect();
    let mut units: Vec<u16> = allowed.encode_utf16().collect();
    if units.len() > 64 {
        // The ending of the name is kept.
        let ending = allowed.rfind('.').map_or(Vec::new(), |at| allowed[at..].encode_utf16().collect::<Vec<u16>>());
        let ending = if ending.len() > 12 { Vec::new() } else { ending };
        units.truncate(64 - ending.len());
        units.extend(ending);
    }
    if !folder {
        units.extend(";1".encode_utf16());
    }
    units.iter().flat_map(|u| u.to_be_bytes()).collect()
}

fn lay_out(root: &Folder) -> Vec<Place> {
    let mut places = vec![Place { plain: vec![0], long: vec![0], parent: 0, entries: Vec::new() }];
    let mut folders = vec![root];
    let mut at = 0;
    while at < places.len() {
        let folder = folders[at];
        let mut taken = HashSet::new();
        for (name, inner) in &folder.folders {
            let (plain, long) = (plain_name(name, true, &mut taken), long_name(name, true));
            let number = places.len();
            places[at].entries.push((plain.clone(), long.clone(), number, true));
            places.push(Place { plain, long, parent: at, entries: Vec::new() });
            folders.push(inner);
        }
        for (name, number) in &folder.files {
            let entry = (plain_name(name, false, &mut taken), long_name(name, false), *number, false);
            places[at].entries.push(entry);
        }
        at += 1;
    }
    places
}

/// One record of a folder's list.
fn record(name: &[u8], at: u32, size: u32, flags: u8, stamp: [u8; 7]) -> Vec<u8> {
    let len = 33 + name.len() + usize::from(name.len() % 2 == 0);
    let mut r = vec![0u8; len];
    r[0] = len as u8;
    both32(&mut r, 2, at);
    both32(&mut r, 10, size);
    put(&mut r, 18, &stamp);
    r[25] = flags;
    both16(&mut r, 28, 1);
    r[32] = name.len() as u8;
    put(&mut r, 33, name);
    r
}

/// Records one after another; none goes over the end of a sector.
fn pack(records: &[Vec<u8>]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    for r in records {
        let left = SECTOR - out.len() % SECTOR;
        if left < r.len() {
            out.resize(out.len() + left, 0);
        }
        out.extend(r);
    }
    out.resize(out.len().div_ceil(SECTOR).max(1) * SECTOR, 0);
    out
}

/// Writes the image. `clock` is the date of the files in seconds since 1970.
pub fn make_image(files: &mut [DataFile], label: &str, out: &mut dyn Write, clock: i64, mut progress: impl FnMut(f64)) -> Result<(), Error> {
    if files.is_empty() {
        return Err(Error::Empty);
    }
    let mut root = Folder::default();
    for (n, file) in files.iter().enumerate() {
        let mut parts: Vec<&str> = file.path.split(['/', '\\']).filter(|p| !p.is_empty() && *p != "." && *p != "..").collect();
        let name = parts.pop().unwrap_or("file").to_string();
        let mut folder = &mut root;
        for part in parts {
            folder = folder.folders.entry(part.to_string()).or_default();
        }
        // Two files of one name from different places: the second gets a number.
        let mut free = name.clone();
        let mut copy = 2;
        while folder.files.contains_key(&free) || folder.folders.contains_key(&free) {
            free = match name.rsplit_once('.') {
                Some((stem, ending)) if !stem.is_empty() => format!("{stem} ({copy}).{ending}"),
                _ => format!("{name} ({copy})"),
            };
            copy += 1;
        }
        folder.files.insert(free, n);
    }
    let places = lay_out(&root);
    let (y, m, d, h, min, s) = date(clock);
    let stamp = [(y - 1900) as u8, m, d, h, min, s, 0];
    let sizes: Vec<u64> = files.iter().map(|f| f.source.size()).collect();

    // How large the lists and path tables are does not depend on where things lie.
    let list = |long: bool, n: usize, at: &[u32], data: &[u32], folder_sizes: &[u32]| {
        let own = |k: usize, name: u8, size: u32| record(&[name], at.get(k).copied().unwrap_or(0), size, 2, stamp);
        let size = |k: usize, sizes: &[u32]| sizes.get(k).copied().unwrap_or(0);
        let place = &places[n];
        let mut records = vec![own(n, 0, size(n, folder_sizes)), own(place.parent, 1, size(place.parent, folder_sizes))];
        let mut entries: Vec<_> = place.entries.iter().collect();
        entries.sort_by(|a, b| if long { a.1.cmp(&b.1) } else { a.0.cmp(&b.0) });
        for (plain, full, number, folder) in entries {
            let name = if long { full } else { plain };
            if *folder {
                records.push(record(name, at.get(*number).copied().unwrap_or(0), size(*number, folder_sizes), 2, stamp));
                continue;
            }
            let (mut left, mut from) = (sizes[*number], data.get(*number).copied().unwrap_or(0));
            loop {
                let part = left.min(EXTENT);
                left -= part;
                records.push(record(name, from, part as u32, if left > 0 { 0x80 } else { 0 }, stamp));
                from += part.div_ceil(SECTOR as u64) as u32;
                if left == 0 {
                    break;
                }
            }
        }
        pack(&records)
    };
    let table = |long: bool, big: bool, at: &[u32]| {
        let mut t = Vec::new();
        for (n, place) in places.iter().enumerate() {
            let name = if long { &place.long } else { &place.plain };
            let (from, parent) = (at.get(n).copied().unwrap_or(0), place.parent as u16 + 1);
            t.extend_from_slice(&[name.len() as u8, 0]);
            t.extend_from_slice(&if big { from.to_be_bytes() } else { from.to_le_bytes() });
            t.extend_from_slice(&if big { parent.to_be_bytes() } else { parent.to_le_bytes() });
            t.extend_from_slice(name);
            if name.len() % 2 == 1 {
                t.push(0);
            }
        }
        t
    };
    let sectors = |bytes: usize| bytes.div_ceil(SECTOR) as u32;

    // 16 plain descriptor, 17 Joliet descriptor, 18 end, then tables, lists and files.
    let mut next = 19;
    let mut tables = [0u32; 4];
    for (n, slot) in tables.iter_mut().enumerate() {
        *slot = next;
        next += sectors(table(n >= 2, false, &[]).len());
    }
    let mut starts = [Vec::new(), Vec::new()];
    let mut lengths = [Vec::new(), Vec::new()];
    for long in [false, true] {
        for n in 0..places.len() {
            let size = list(long, n, &[], &[], &[]).len();
            starts[usize::from(long)].push(next);
            lengths[usize::from(long)].push(size as u32);
            next += sectors(size);
        }
    }
    let mut data = Vec::new();
    for size in &sizes {
        // An empty file has no place of its own.
        data.push(if *size == 0 { 0 } else { next });
        next += size.div_ceil(SECTOR as u64) as u32;
    }
    let total = next;

    let descriptor = |long: bool| {
        let k = usize::from(long);
        let mut v = [0u8; SECTOR];
        v[0] = if long { 2 } else { 1 };
        put(&mut v, 1, b"CD001\x01");
        let text = |v: &mut [u8], at: usize, size: usize, words: &str| {
            if long {
                for (n, pair) in v[at..at + size / 2 * 2].chunks_mut(2).enumerate() {
                    pair.copy_from_slice(&words.encode_utf16().nth(n).unwrap_or(0x20).to_be_bytes());
                }
            } else {
                v[at..at + size].fill(b' ');
                let plain: String = words.to_uppercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).take(size).collect();
                put(v, at, plain.as_bytes());
            }
        };
        text(&mut v, 8, 32, "");
        text(&mut v, 40, 32, label);
        both32(&mut v, 80, total);
        if long {
            put(&mut v, 88, b"%/E");
        }
        both16(&mut v, 120, 1);
        both16(&mut v, 124, 1);
        both16(&mut v, 128, SECTOR as u16);
        both32(&mut v, 132, table(long, false, &[]).len() as u32);
        l32(&mut v, 140, tables[k * 2]);
        p32(&mut v, 148, tables[k * 2 + 1]);
        put(&mut v, 156, &record(&[0], starts[k][0], lengths[k][0], 2, stamp));
        text(&mut v, 190, 623, "");
        text(&mut v, 574, 128, "MYVIDEOEDITOR");
        let day = format!("{y:04}{m:02}{d:02}{h:02}{min:02}{s:02}00\0");
        for at in [813, 830, 864] {
            put(&mut v, at, day.as_bytes());
        }
        v[847..863].fill(b'0');
        v[881] = 1;
        v
    };
    let mut head = vec![0u8; 16 * SECTOR];
    head.extend(descriptor(false));
    head.extend(descriptor(true));
    let mut end = [0u8; SECTOR];
    put(&mut end, 0, b"\xffCD001\x01");
    head.extend(end);
    for n in 0..4 {
        head.extend(table(n >= 2, n % 2 == 1, &starts[n / 2]));
        head.resize(head.len().div_ceil(SECTOR) * SECTOR, 0);
    }
    for long in [false, true] {
        let k = usize::from(long);
        for n in 0..places.len() {
            head.extend(list(long, n, &starts[k], &data, &lengths[k]));
        }
    }
    out.write_all(&head)?;
    let all = sizes.iter().sum::<u64>().max(1) as f64;
    let mut done = 0;
    for file in files {
        copy(&mut *file.source, out, |part| {
            done += part;
            progress(done as f64 / all);
        })?;
    }
    out.flush()?;
    progress(1.0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str, bytes: &[u8]) -> DataFile {
        DataFile { path: path.into(), source: Box::new(bytes.to_vec()) }
    }

    #[test]
    fn names_fit_old_and_new_systems() {
        let mut taken = HashSet::new();
        assert_eq!(plain_name("여행 사진.jpeg", false, &mut taken), b"_____.JPEG;1");
        assert_eq!(plain_name("가족 사진.jpeg", false, &mut taken), b"______1.JPEG;1");
        assert_eq!(plain_name(".profile", false, &mut taken), b"_PROFILE.;1");
        let long = long_name(&format!("{}.txt", "a".repeat(90)), false);
        assert_eq!(long.len(), (64 + 2) * 2);
        assert!(long.ends_with(&[0, b't', 0, b';', 0, b'1']));
    }

    /// Reads the image back through the Joliet lists.
    #[test]
    fn a_data_image_holds_its_files() {
        let big = vec![7u8; 5000];
        let mut files = vec![file("readme.txt", b"hello"), file("사진/여름/바다.jpg", &big), file("사진/빈 파일.txt", b""), file("readme.txt", b"second")];
        for n in 0..60 {
            files.push(file(&format!("many/file number {n:03} with a long name.bin"), &[n; 10]));
        }
        let mut image = Vec::new();
        make_image(&mut files, "내 자료", &mut image, 1_766_000_000, |_| {}).unwrap();
        if let Some(out) = std::env::var_os("MYVIDEOEDITOR_DATA_OUT") {
            std::fs::write(out, &image).unwrap();
        }
        let number = |at: usize| u32::from_le_bytes(image[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!(number(16 * SECTOR + 80) * SECTOR, image.len());
        let mut found = Vec::new();
        let mut folders = vec![(String::new(), number(17 * SECTOR + 156 + 2), number(17 * SECTOR + 156 + 10))];
        while let Some((path, sector, size)) = folders.pop() {
            let mut at = sector * SECTOR;
            let end = at + size;
            while at < end {
                if image[at] == 0 {
                    at = (at / SECTOR + 1) * SECTOR;
                    continue;
                }
                let len = usize::from(image[at + 32]);
                if len > 1 {
                    let units: Vec<u16> = image[at + 33..at + 33 + len].chunks(2).map(|p| u16::from_be_bytes([p[0], p[1]])).collect();
                    let name = format!("{path}{}", String::from_utf16(&units).unwrap().trim_end_matches(";1"));
                    if image[at + 25] & 2 != 0 {
                        folders.push((format!("{name}/"), number(at + 2), number(at + 10)));
                    } else {
                        let from = number(at + 2) * SECTOR;
                        found.push((name, image[from..from + number(at + 10)].to_vec()));
                    }
                }
                at += usize::from(image[at]);
            }
        }
        assert_eq!(found.len(), 64);
        let get = |name: &str| found.iter().find(|f| f.0 == name).map(|f| f.1.clone());
        assert_eq!(get("readme.txt").unwrap(), b"hello");
        assert_eq!(get("readme (2).txt").unwrap(), b"second");
        assert_eq!(get("사진/여름/바다.jpg").unwrap(), big);
        assert_eq!(get("사진/빈 파일.txt").unwrap(), b"");
        assert_eq!(get("many/file number 059 with a long name.bin").unwrap(), [59; 10]);
    }
}
