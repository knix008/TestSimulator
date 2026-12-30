//! Reads the storage a document lies in. Broken chains end where they break instead of failing the whole file.
pub struct Store(pub Vec<(String, Vec<u8>)>);

pub fn open(d: &[u8]) -> Result<Store, String> {
    let bad = || String::from("broken file");
    let u32_at = |b: &[u8], i: usize| b.get(i..i + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    if !d.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return Err("not an HWP document".into());
    }
    let shift = |i: usize| d.get(i).map(|b| 1usize << (*b).min(16)).ok_or_else(bad);
    let (big, small) = (shift(30)?, shift(32)?);
    let sector = |n: u32| -> &[u8] {
        let a = (n as usize + 1).saturating_mul(big).min(d.len());
        &d[a..(a + big).min(d.len())]
    };
    // The table of sectors, found through its own list.
    let mut list: Vec<u32> = (0..109).filter_map(|i| u32_at(d, 76 + i * 4)).collect();
    let mut next = u32_at(d, 68).ok_or_else(bad)?;
    for _ in 0..d.len() / big {
        if next >= 0xFFFF_FFF0 {
            break;
        }
        let s = sector(next);
        list.extend((0..big / 4 - 1).filter_map(|i| u32_at(s, i * 4)));
        next = u32_at(s, big - 4).unwrap_or(u32::MAX);
    }
    let words = |b: &[u8]| b.chunks_exact(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect::<Vec<u32>>();
    let fat: Vec<u32> = list.iter().filter(|s| **s < 0xFFFF_FFF0).flat_map(|s| words(sector(*s))).collect();
    let chain = |table: &[u32], start: u32, part: &dyn Fn(u32) -> Vec<u8>| {
        let (mut v, mut n, mut left) = (vec![], start, table.len() + 1);
        while n < 0xFFFF_FFF0 && left > 0 {
            v.extend(part(n));
            n = table.get(n as usize).copied().unwrap_or(u32::MAX);
            left -= 1;
        }
        v
    };
    let whole = |n: u32| chain(&fat, n, &|n| sector(n).to_vec());
    let dir = whole(u32_at(d, 48).ok_or_else(bad)?);
    let mini_fat = words(&whole(u32_at(d, 60).ok_or_else(bad)?));
    let limit = u32_at(d, 56).unwrap_or(4096) as usize;
    let entry = |i: usize| dir.get(i * 128..i * 128 + 128);
    let root = entry(0).ok_or_else(bad)?;
    let mini = whole(u32_at(root, 116).unwrap_or(u32::MAX));
    let mut out = vec![];
    let mut seen = std::collections::HashSet::new();
    let mut todo = vec![(u32_at(root, 76).unwrap_or(u32::MAX), String::new())];
    while let Some((i, path)) = todo.pop() {
        let Some(e) = entry(i as usize).filter(|_| i < 0xFFFF_FFF0 && seen.insert(i)) else { continue };
        let len = (u16::from_le_bytes([e[64], e[65]]) as usize).clamp(2, 64) - 2;
        let name = String::from_utf16_lossy(&e[..len].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>());
        let full = format!("{path}/{name}");
        todo.push((u32_at(e, 68).unwrap(), path.clone()));
        todo.push((u32_at(e, 72).unwrap(), path));
        if e[66] == 1 {
            todo.push((u32_at(e, 76).unwrap(), full));
        } else if e[66] == 2 {
            let (start, size) = (u32_at(e, 116).unwrap(), u32_at(e, 120).unwrap() as usize);
            let mut v = if size < limit {
                chain(&mini_fat, start, &|n| { let a = (n as usize * small).min(mini.len()); mini[a..(a + small).min(mini.len())].to_vec() })
            } else {
                whole(start)
            };
            v.truncate(size);
            out.push((full, v));
        }
    }
    out.sort();
    Ok(Store(out))
}
impl Store {
    pub fn get(&self, path: &str) -> Option<&[u8]> {
        self.0.iter().find(|e| e.0.eq_ignore_ascii_case(path)).map(|e| &e.1[..])
    }
}
