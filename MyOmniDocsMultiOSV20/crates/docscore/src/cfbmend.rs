//! Compound files (the container of .hwp, .doc, .xls and .ppt) whose tables are not quite right: sectors
//! that two chains point to, chains without an end, tables cut short. The programs that wrote them read
//! them all the same, so each stream is followed as far as it goes and put into a new, sound container.

use std::io::{Cursor, Write};

const MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
/// Sector numbers from here on are marks (free, end of chain, the tables' own sectors).
const MARKS: u32 = 0xFFFF_FFFA;
const NONE: u32 = 0xFFFF_FFFF;

struct Entry {
    name: String,
    /// 1 a storage, 2 a stream, 5 the root.
    kind: u8,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: usize,
}

fn u16_at(b: &[u8], at: usize) -> u16 {
    b.get(at..at + 2).map_or(0, |v| u16::from_le_bytes([v[0], v[1]]))
}
fn u32_at(b: &[u8], at: usize) -> u32 {
    b.get(at..at + 4).map_or(NONE, |v| u32::from_le_bytes([v[0], v[1], v[2], v[3]]))
}

/// The sectors of a chain, up to its end or to where it goes round in a circle.
fn chain(start: u32, table: &[u32]) -> Vec<u32> {
    let mut out = Vec::new();
    let mut seen = vec![false; table.len()];
    let mut at = start;
    while at < MARKS && (at as usize) < table.len() && !seen[at as usize] {
        seen[at as usize] = true;
        out.push(at);
        at = table[at as usize];
    }
    out
}

/// A compound file that can be read, made from one that cannot. None: it is sound, or it is none at all.
pub fn mended(bytes: &[u8]) -> Option<Vec<u8>> {
    if !bytes.starts_with(&MAGIC) || bytes.len() < 1024 || cfb::CompoundFile::open(Cursor::new(bytes)).is_ok() {
        return None;
    }
    let size = match u16_at(bytes, 30) {
        9 => 512usize,
        12 => 4096,
        _ => return None,
    };
    let sector = |n: u32| -> &[u8] {
        let from = (n as usize).saturating_add(1).saturating_mul(size).min(bytes.len());
        &bytes[from..(from + size).min(bytes.len())]
    };
    let count = (bytes.len() / size) as u32;
    // Where the table of sectors stands: the first 109 in the header, the others in sectors of their own.
    let mut tables: Vec<u32> = (0..109).map(|i| u32_at(bytes, 76 + i * 4)).collect();
    let mut more = u32_at(bytes, 68);
    for _ in 0..count {
        if more >= count {
            break;
        }
        let s = sector(more);
        tables.extend((0..size / 4 - 1).map(|i| u32_at(s, i * 4)));
        more = u32_at(s, size - 4);
    }
    let words = |list: &[u32]| -> Vec<u32> { list.iter().flat_map(|n| { let s = sector(*n); (0..size / 4).map(move |i| u32_at(s, i * 4)) }).collect() };
    tables.retain(|n| *n < count);
    let table = words(&tables);
    let read = |start: u32| -> Vec<u8> { chain(start, &table).into_iter().flat_map(|n| sector(n).iter().copied()).collect() };

    let folder = read(u32_at(bytes, 48));
    let entries: Vec<Entry> = folder
        .chunks_exact(128)
        .map(|e| {
            let long = usize::from(u16_at(e, 64)).saturating_sub(2).min(62) / 2;
            let name: Vec<u16> = (0..long).map(|i| u16_at(e, i * 2)).collect();
            Entry { name: String::from_utf16_lossy(&name), kind: e[66], left: u32_at(e, 68), right: u32_at(e, 72), child: u32_at(e, 76), start: u32_at(e, 116), size: u32_at(e, 120) as usize }
        })
        .collect();
    let root = entries.first().filter(|e| e.kind == 5)?;
    let small = read(root.start);
    let small_table = words(&chain(u32_at(bytes, 60), &table));
    let limit = u32_at(bytes, 56) as usize;

    let mut out = cfb::CompoundFile::create(Cursor::new(Vec::new())).ok()?;
    let mut seen = vec![false; entries.len()];
    let mut streams = 0;
    // (The names of a storage are a tree: all of it, in any order.)
    let mut todo = vec![(root.child, String::new())];
    while let Some((at, folder)) = todo.pop() {
        let Some(e) = entries.get(at as usize) else { continue };
        if std::mem::replace(&mut seen[at as usize], true) || !matches!(e.kind, 1 | 2) {
            continue;
        }
        todo.push((e.left, folder.clone()));
        todo.push((e.right, folder.clone()));
        let path = format!("{folder}/{}", e.name);
        if e.kind == 1 {
            if out.create_storage(&path).is_ok() {
                todo.push((e.child, path));
            }
            continue;
        }
        let mut data = if e.size < limit {
            chain(e.start, &small_table).into_iter().flat_map(|n| small.get(n as usize * 64..).map_or(&[][..], |s| &s[..s.len().min(64)]).iter().copied()).collect()
        } else {
            read(e.start)
        };
        data.truncate(e.size);
        if out.create_stream(&path).and_then(|mut s| s.write_all(&data)).is_ok() {
            streams += 1;
        }
    }
    out.flush().ok()?;
    (streams > 0).then(|| out.into_inner().into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn a_container_whose_table_is_damaged_is_read_all_the_same() {
        let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
        file.create_storage("/Body").unwrap();
        let long: Vec<u8> = (0..9000u32).map(|i| (i % 251) as u8).collect();
        file.create_stream("/Body/Section0").unwrap().write_all(&long).unwrap();
        file.create_stream("/Small").unwrap().write_all(b"a few letters").unwrap();
        file.flush().unwrap();
        let sound = file.into_inner().into_inner();
        assert!(mended(&sound).is_none(), "a sound one is left alone");
        // A second chain that points to the first sector of another.
        let size = 1usize << u16_at(&sound, 30);
        let table = (u32_at(&sound, 76) as usize + 1) * size;
        let mut bad = sound.clone();
        let free = (0..size / 4).rev().find(|i| u32_at(&bad, table + i * 4) == NONE).unwrap();
        bad.resize(bad.len().max((free + 2) * size), 0);
        for at in [free, free - 1] {
            bad[table + at * 4..table + at * 4 + 4].copy_from_slice(&1u32.to_le_bytes());
        }
        assert!(cfb::CompoundFile::open(Cursor::new(&bad)).is_err());
        let mut back = cfb::CompoundFile::open(Cursor::new(mended(&bad).expect("mended"))).unwrap();
        for (path, want) in [("/Body/Section0", long.as_slice()), ("/Small", b"a few letters")] {
            let mut got = Vec::new();
            back.open_stream(path).unwrap().read_to_end(&mut got).unwrap();
            assert_eq!(got, want, "{path}");
        }
        assert!(mended(b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1").is_none());
    }
}
