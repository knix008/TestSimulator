//! One file with all tiles of the world (PMTiles 3): where in it a tile lies. The file is never
//! fetched whole, only its beginning, one part of its table, and the tiles themselves.
use crate::R;
use std::io::Read;

/// So much of the beginning holds the head and the first table.
pub const HEAD: usize = 16384;

pub struct Head {
    /// Where the further tables and the tiles begin.
    pub leaves: u64,
    pub tiles: u64,
    pub max: u8,
    /// The first table, unpacked.
    pub table: Vec<u8>,
}
#[derive(Debug, PartialEq)]
pub enum Place {
    Tile(u64, u64),
    /// A further table, which has to be asked.
    Table(u64, u64),
    None,
}

/// Unpacks gzip; what is not packed stays as it is.
pub fn unzip(b: &[u8]) -> R<Vec<u8>> {
    if !b.starts_with(&[0x1f, 0x8b]) {
        return Ok(b.to_vec());
    }
    let mut out = vec![];
    // No tile is as large as this; a broken one shall not fill the memory.
    flate2::read::GzDecoder::new(b).take(256 << 20).read_to_end(&mut out).map_err(|e| format!("the packed data is broken: {e}"))?;
    Ok(out)
}

pub fn head(b: &[u8]) -> R<Head> {
    if b.len() < 127 || !b.starts_with(b"PMTiles\x03") {
        return Err("this is not an archive of tiles".into());
    }
    let n = |i: usize| u64::from_le_bytes(b[8 + i * 8..16 + i * 8].try_into().unwrap());
    let (at, long) = (n(0) as usize, n(1) as usize);
    let table = at.checked_add(long).and_then(|end| b.get(at..end)).ok_or("the table of the archive is cut off")?;
    Ok(Head { leaves: n(4), tiles: n(6), max: b[101], table: unzip(table)? })
}

/// The number of a tile: all coarser levels first, then along Hilbert's curve.
pub fn number(z: u32, x: u64, y: u64) -> u64 {
    let (mut x, mut y, mut d) = (x, y, 0);
    let n = 1u64 << z;
    let mut s = n / 2;
    while s > 0 {
        let (rx, ry) = (u64::from(x & s > 0), u64::from(y & s > 0));
        d += s * s * ((3 * rx) ^ ry);
        if ry == 0 {
            if rx == 1 {
                (x, y) = (n - 1 - x, n - 1 - y);
            }
            (x, y) = (y, x);
        }
        s /= 2;
    }
    ((1u64 << (2 * z)) - 1) / 3 + d
}

/// Looks a tile up in an unpacked table. The places count from the head's `leaves` or `tiles`.
pub fn find(table: &[u8], tile: u64) -> R<Place> {
    let mut b = table;
    let mut int = || -> R<u64> {
        let mut v = 0;
        for i in 0..10 {
            let (c, rest) = b.split_first().ok_or("the table of the archive is cut off")?;
            b = rest;
            v |= u64::from(c & 127) << (7 * i).min(63);
            if c & 128 == 0 {
                return Ok(v);
            }
        }
        Err("the table of the archive is broken".into())
    };
    let n = int()? as usize;
    if n > table.len() {
        return Err("the table of the archive is broken".into());
    }
    let mut ids = Vec::with_capacity(n);
    let mut id = 0u64;
    for _ in 0..n {
        id = id.wrapping_add(int()?);
        ids.push(id);
    }
    let runs = (0..n).map(|_| int()).collect::<R<Vec<u64>>>()?;
    let longs = (0..n).map(|_| int()).collect::<R<Vec<u64>>>()?;
    let Some(k) = ids.partition_point(|i| *i <= tile).checked_sub(1) else { return Ok(Place::None) };
    let mut at = 0u64;
    for i in 0..=k {
        let v = int()?;
        at = if v == 0 && i > 0 { at.wrapping_add(longs[i - 1]) } else { v.wrapping_sub(1) };
    }
    Ok(match runs[k] {
        0 => Place::Table(at, longs[k]),
        r if tile - ids[k] < r => Place::Tile(at, longs[k]),
        _ => Place::None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiles_are_numbered_along_the_curve() {
        // The examples of the format's description.
        assert_eq!([number(0, 0, 0), number(1, 0, 0), number(1, 0, 1), number(1, 1, 1), number(1, 1, 0), number(2, 0, 0)], [0, 1, 2, 3, 4, 5]);
        assert_eq!(number(12, 3423, 1763), 19_078_479);
        let mut all: Vec<u64> = (0..64).map(|i| number(3, i % 8, i / 8)).collect();
        all.sort_unstable();
        assert_eq!(all, (21..85).collect::<Vec<u64>>());
    }
    #[test]
    fn a_table_is_read() {
        // Tiles 5, 6 and 7 (one picture), 20; further tables from 50 on.
        let t = [4, 5, 1, 14, 30, 1, 2, 1, 0, 10, 20, 30, 40, 1, 0, 0, 8];
        assert_eq!(find(&t, 4).unwrap(), Place::None);
        assert_eq!(find(&t, 5).unwrap(), Place::Tile(0, 10));
        assert_eq!(find(&t, 7).unwrap(), Place::Tile(10, 20));
        assert_eq!(find(&t, 8).unwrap(), Place::None);
        assert_eq!(find(&t, 20).unwrap(), Place::Tile(30, 30));
        assert_eq!(find(&t, 999).unwrap(), Place::Table(7, 40));
        for n in 0..t.len() {
            assert!(find(&t[..n], 999).is_err());
        }
        assert!(head(&[0; 200]).is_err() && head(b"PMTiles\x03").is_err());
    }
}
