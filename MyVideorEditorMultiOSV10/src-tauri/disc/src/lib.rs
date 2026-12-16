//! Disc images without a disc: the same code makes them in the desktop app and, as WebAssembly, in the
//! browser. It reads through `Source` and writes through `Write`, so neither needs files.
pub mod bd;
pub mod data;
pub mod dvd;
pub mod menu;
pub mod udf;
#[cfg(target_arch = "wasm32")]
mod wasm;

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;

pub const SECTOR: usize = 2048;

/// What can go wrong; the app says it in the user's language.
#[derive(Debug)]
pub enum Error {
    /// The n-th stream (from 0) is not a DVD program stream.
    Unfit(usize),
    Empty,
    /// More than fits on one DVD.
    TooLong,
    Io(io::Error),
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unfit(n) => write!(f, "unfit:{n}"),
            Self::Empty => f.write_str("empty"),
            Self::TooLong => f.write_str("too-long"),
            Self::Io(error) => write!(f, "{error}"),
        }
    }
}

/// Bytes that can be read from any place.
pub trait Source {
    fn size(&self) -> u64;
    /// Fills `buffer` from `at`; there are that many bytes.
    fn read_at(&mut self, at: u64, buffer: &mut [u8]) -> io::Result<()>;
}

pub struct FileSource(File, u64);

impl FileSource {
    pub fn open(path: &Path) -> io::Result<Self> {
        let file = File::open(path)?;
        let size = file.metadata()?.len();
        Ok(Self(file, size))
    }
}

impl Source for FileSource {
    fn size(&self) -> u64 {
        self.1
    }
    fn read_at(&mut self, at: u64, buffer: &mut [u8]) -> io::Result<()> {
        self.0.seek(SeekFrom::Start(at))?;
        self.0.read_exact(buffer)
    }
}

impl Source for Vec<u8> {
    fn size(&self) -> u64 {
        self.len() as u64
    }
    fn read_at(&mut self, at: u64, buffer: &mut [u8]) -> io::Result<()> {
        let at = at as usize;
        buffer.copy_from_slice(self.get(at..at + buffer.len()).ok_or(io::ErrorKind::UnexpectedEof)?);
        Ok(())
    }
}

/// Goes through a source from its start, a large piece at a time.
pub(crate) struct Reader<'a> {
    source: &'a mut dyn Source,
    at: u64,
    piece: Vec<u8>,
    used: usize,
}

const PIECE: u64 = 1 << 20;

impl<'a> Reader<'a> {
    pub fn new(source: &'a mut dyn Source) -> Self {
        Self { source, at: 0, piece: Vec::new(), used: 0 }
    }

    /// The next sector; none at the end (a piece of one at the end is left out).
    pub fn sector(&mut self) -> io::Result<Option<[u8; SECTOR]>> {
        if self.used + SECTOR > self.piece.len() {
            let left = self.source.size() - self.at;
            let take = left.min(PIECE) / SECTOR as u64 * SECTOR as u64;
            if take == 0 {
                return Ok(None);
            }
            self.piece.resize(take as usize, 0);
            self.source.read_at(self.at, &mut self.piece)?;
            self.at += take;
            self.used = 0;
        }
        let mut sector = [0; SECTOR];
        sector.copy_from_slice(&self.piece[self.used..self.used + SECTOR]);
        self.used += SECTOR;
        Ok(Some(sector))
    }
}

/// Copies a whole source, filled up to a full sector.
pub(crate) fn copy(source: &mut dyn Source, out: &mut dyn Write, mut report: impl FnMut(u64)) -> io::Result<()> {
    let size = source.size();
    let mut at = 0;
    let mut piece = Vec::new();
    while at < size {
        piece.resize((size - at).min(PIECE) as usize, 0);
        source.read_at(at, &mut piece)?;
        out.write_all(&piece)?;
        at += piece.len() as u64;
        report(piece.len() as u64);
    }
    let over = (size % SECTOR as u64) as usize;
    if over > 0 {
        out.write_all(&vec![0; SECTOR - over])?;
    }
    Ok(())
}

pub(crate) fn copy_zeros(out: &mut dyn Write, count: u64) -> io::Result<()> {
    out.write_all(&vec![0; count as usize])
}

/// Seconds since 1970 as year, month, day, hour, minute, second (UTC).
pub(crate) fn date(secs: i64) -> (u16, u8, u8, u8, u8, u8) {
    let (days, rest) = (secs.div_euclid(86_400) + 719_468, secs.rem_euclid(86_400));
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    ((yoe + era * 400 + i64::from(month <= 2)) as u16, month as u8, (doy - (153 * mp + 2) / 5 + 1) as u8, (rest / 3600) as u8, (rest / 60 % 60) as u8, (rest % 60) as u8)
}

/// Now, where there is a clock (not in WebAssembly, which is told the time).
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

pub(crate) fn put(b: &mut [u8], at: usize, bytes: &[u8]) {
    b[at..at + bytes.len()].copy_from_slice(bytes);
}
pub(crate) fn p16(b: &mut [u8], at: usize, v: u16) {
    put(b, at, &v.to_be_bytes());
}
pub(crate) fn p32(b: &mut [u8], at: usize, v: u32) {
    put(b, at, &v.to_be_bytes());
}
pub(crate) fn l16(b: &mut [u8], at: usize, v: u16) {
    put(b, at, &v.to_le_bytes());
}
pub(crate) fn l32(b: &mut [u8], at: usize, v: u32) {
    put(b, at, &v.to_le_bytes());
}
/// ISO 9660 keeps its numbers in both byte orders.
pub(crate) fn both32(b: &mut [u8], at: usize, v: u32) {
    l32(b, at, v);
    p32(b, at + 4, v);
}
pub(crate) fn both16(b: &mut [u8], at: usize, v: u16) {
    l16(b, at, v);
    p16(b, at + 2, v);
}
