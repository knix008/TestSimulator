//! Long operations (opening and saving big files, searching them): how far each is, and whether
//! the user stopped it. The page gets a number for one (begin), a progress window asks for its
//! state by that number, and it is forgotten when the operation is over (end).
use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};

/// What a stopped operation answers.
pub const CANCELLED: &str = "cancelled";
/// Files are read and written in parts of this size, so that a stop is noticed soon.
const PART: usize = 4 * 1024 * 1024;
/// So much is handed to the system before it has to be on the disk (the progress would run ahead of it).
const SYNC_AFTER: usize = 128 * 1024 * 1024;

#[derive(Default)]
pub struct Job {
    cancelled: AtomicBool,
    permille: AtomicU32,
}

impl Job {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }
    pub fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Relaxed) { Err(CANCELLED.into()) } else { Ok(()) }
    }
    pub fn permille(&self) -> u32 {
        self.permille.load(Ordering::Relaxed)
    }
    pub fn at(&self, done: u64, total: u64) {
        self.step(0, 1000, done, total);
    }
    /// A step of the operation that goes from one permille to another.
    pub fn step(&self, from: u32, to: u32, done: u64, total: u64) {
        let part = done as f64 / total.max(1) as f64;
        self.permille.store(from + (part.min(1.0) * f64::from(to - from)) as u32, Ordering::Relaxed);
    }
    pub fn start(&self) {
        self.cancelled.store(false, Ordering::Relaxed);
        self.permille.store(0, Ordering::Relaxed);
    }

    /// Reads to the end. each(part) may end it early with false: the answer is none then.
    pub fn read(&self, source: &mut impl Read, size: u64, to: u32, mut each: impl FnMut(&[u8]) -> bool) -> Result<Option<Vec<u8>>, String> {
        let mut out = Vec::with_capacity(size as usize);
        loop {
            self.check()?;
            let before = out.len();
            let read = source.by_ref().take(PART as u64).read_to_end(&mut out).map_err(|e| e.to_string())?;
            if read == 0 {
                return Ok(Some(out));
            }
            if !each(&out[before..]) {
                return Ok(None);
            }
            self.step(0, to, out.len() as u64, size);
        }
    }

    pub fn write(&self, out: &mut impl Write, bytes: &[u8], from: u32, to: u32) -> Result<(), String> {
        for (i, part) in bytes.chunks(PART).enumerate() {
            self.check()?;
            self.step(from, to, (i * PART) as u64, bytes.len() as u64);
            out.write_all(part).map_err(|e| e.to_string())?;
        }
        self.check()
    }
}

/// A file whose data goes to the disk while it is written, not all at the end.
pub struct Steady<'a> {
    file: &'a std::fs::File,
    waiting: usize,
}

impl<'a> Steady<'a> {
    pub fn new(file: &'a std::fs::File) -> Self {
        Steady { file, waiting: 0 }
    }
}

impl Write for Steady<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let written = self.file.write(bytes)?;
        self.waiting += written;
        if self.waiting >= SYNC_AFTER {
            self.waiting = 0;
            self.file.sync_data()?;
        }
        Ok(written)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}

static RUNNING: LazyLock<Mutex<HashMap<u32, Arc<Job>>>> = LazyLock::new(Mutex::default);
static NEXT: AtomicU32 = AtomicU32::new(1);

fn running() -> MutexGuard<'static, HashMap<u32, Arc<Job>>> {
    RUNNING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub fn begin(job: Arc<Job>) -> u32 {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    running().insert(id, job);
    id
}

pub fn get(id: u32) -> Option<Arc<Job>> {
    running().get(&id).cloned()
}

/// The job of a number; one nobody watches when there is none.
pub fn of(id: Option<u32>) -> Arc<Job> {
    id.and_then(get).unwrap_or_default()
}

pub fn end(id: u32) {
    running().remove(&id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_job_is_known_until_it_ends_and_can_be_stopped() {
        let id = begin(Arc::default());
        let bytes = vec![7u8; PART * 2 + 5];
        let job = of(Some(id));
        let mut seen = Vec::new();
        let read = job.read(&mut &bytes[..], bytes.len() as u64, 400, |_| { seen.push(job.permille()); true }).unwrap().unwrap();
        assert!(read == bytes && seen.len() == 3 && seen.is_sorted() && get(id).unwrap().permille() == 400);
        assert!(job.read(&mut &bytes[..], 1, 400, |_| false).unwrap().is_none());
        let mut out = Vec::new();
        job.write(&mut out, &bytes, 300, 950).unwrap();
        assert!(out == bytes && (300..950).contains(&job.permille()));
        get(id).unwrap().cancel();
        assert_eq!(job.write(&mut out, &bytes, 0, 1000).unwrap_err(), CANCELLED);
        assert_eq!(job.read(&mut &bytes[..], 1, 1000, |_| true).unwrap_err(), CANCELLED);
        end(id);
        assert!(get(id).is_none());
    }
}
