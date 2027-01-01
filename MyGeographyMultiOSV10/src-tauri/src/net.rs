//! Asks the map services, with the name of the program as they wish, and keeps what they gave:
//! the same tile is not asked for twice, and places seen before open without the internet.
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

/// Services ask for a week at least; maps change slowly.
const FRESH: Duration = Duration::from_secs(30 * 86_400);
const MOST: u64 = 48 << 20;

pub struct Net {
    agent: ureq::Agent,
    folder: Option<PathBuf>,
    limit: AtomicU64,
    /// Written since the folder was last looked through.
    since: AtomicU64,
}

#[derive(Serialize)]
pub struct Info {
    folder: Option<PathBuf>,
    files: u64,
    bytes: u64,
}

fn walk(d: &Path, out: &mut Vec<(SystemTime, u64, PathBuf)>) {
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        let Ok(m) = e.metadata() else { continue };
        if m.is_dir() {
            walk(&e.path(), out);
        } else {
            out.push((m.modified().unwrap_or(SystemTime::UNIX_EPOCH), m.len(), e.path()));
        }
    }
}

impl Net {
    pub fn new(folder: Option<PathBuf>) -> Net {
        let tls = ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
        let agent = ureq::Agent::config_builder()
            .tls_config(tls)
            .user_agent(concat!("MyGeography/", env!("CARGO_PKG_VERSION")))
            .max_idle_connections_per_host(8)
            .timeout_connect(Some(Duration::from_secs(12)))
            .timeout_global(Some(Duration::from_secs(60)))
            .build()
            .into();
        Net { agent, folder, limit: AtomicU64::new(1 << 30), since: AtomicU64::new(u64::MAX / 2) }
    }
    pub fn limit(&self, bytes: u64) {
        self.limit.store(bytes, Ordering::Relaxed);
    }

    fn file(&self, url: &str) -> Option<PathBuf> {
        // Two numbers from two different beginnings: no two addresses meet by chance.
        let h = |s: u8| { let mut h = DefaultHasher::new(); (s, url).hash(&mut h); h.finish() };
        let (a, b) = (h(1), h(2));
        self.folder.as_ref().map(|f| f.join(format!("{:02x}", a & 255)).join(format!("{a:016x}{b:016x}")))
    }

    pub fn get(&self, url: &str, keep: bool) -> Result<Vec<u8>, String> {
        self.part(url, None, keep)
    }
    /// The same for a part of a large file: its first byte and how many.
    pub fn part(&self, url: &str, part: Option<(u64, u64)>, keep: bool) -> Result<Vec<u8>, String> {
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("the address starts with http:// or https://".into());
        }
        let file = if keep { self.file(&part.map_or_else(|| url.to_string(), |(a, n)| format!("{url}#{a}+{n}"))) } else { None };
        let had = file.as_ref().and_then(|f| Some((std::fs::metadata(f).ok()?.modified().ok()?, f)));
        if let Some((t, f)) = &had {
            if t.elapsed().unwrap_or_default() < FRESH {
                if let Ok(b) = std::fs::read(f) {
                    return Ok(b);
                }
            }
        }
        let new = self.ask(url, part);
        // No connection: an old tile is better than none.
        if let (Err(e), Some((_, f))) = (&new, &had) {
            if !e.starts_with("HTTP 4") {
                if let Ok(b) = std::fs::read(f) {
                    return Ok(b);
                }
            }
        }
        let b = new?;
        if let Some(f) = file {
            self.keep(&f, &b);
        }
        Ok(b)
    }

    fn ask(&self, url: &str, part: Option<(u64, u64)>) -> Result<Vec<u8>, String> {
        let mut q = self.agent.get(url);
        if let Some((a, n)) = part {
            if n == 0 || n > MOST {
                return Err("such a part is not fetched".into());
            }
            q = q.header("Range", format!("bytes={a}-{}", a.saturating_add(n - 1)));
        }
        let mut r = q.call().map_err(|e| match e {
            ureq::Error::StatusCode(c) => format!("HTTP {c}"),
            e => format!("cannot be reached: {e}"),
        })?;
        // A service that knows no parts would send the whole file.
        if part.is_some() && r.status().as_u16() != 206 {
            return Err("the service sends no parts of files".into());
        }
        r.body_mut().with_config().limit(MOST).read_to_vec().map_err(|e| format!("cannot be reached: {e}"))
    }

    fn keep(&self, f: &Path, b: &[u8]) {
        let _ = f.parent().map(std::fs::create_dir_all);
        // Several threads may fetch the same tile: each writes beside and then renames.
        static N: AtomicU64 = AtomicU64::new(0);
        let part = f.with_extension(format!("{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        if std::fs::write(&part, b).and_then(|()| std::fs::rename(&part, f)).is_err() {
            let _ = std::fs::remove_file(&part);
        }
        // Look through the folder only now and then.
        let limit = self.limit.load(Ordering::Relaxed);
        if self.since.fetch_add(b.len() as u64, Ordering::Relaxed) > limit / 10 {
            self.since.store(0, Ordering::Relaxed);
            self.trim(limit);
        }
    }

    /// Takes away the oldest until a tenth of the room is free again.
    fn trim(&self, limit: u64) {
        let mut all = vec![];
        if let Some(f) = &self.folder {
            walk(f, &mut all);
        }
        let mut sum: u64 = all.iter().map(|a| a.1).sum();
        if sum <= limit {
            return;
        }
        all.sort();
        for (_, n, p) in all {
            if sum <= limit / 10 * 9 {
                break;
            }
            if std::fs::remove_file(p).is_ok() {
                sum -= n;
            }
        }
    }
    pub fn info(&self) -> Info {
        let mut all = vec![];
        if let Some(f) = &self.folder {
            walk(f, &mut all);
        }
        Info { folder: self.folder.clone(), files: all.len() as u64, bytes: all.iter().map(|a| a.1).sum() }
    }
    pub fn clear(&self) -> Result<(), String> {
        match &self.folder {
            Some(f) if f.exists() => std::fs::remove_dir_all(f).map_err(|e| e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::sync::Arc;

    #[test]
    fn a_tile_is_asked_for_once() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let asked = Arc::new(AtomicU64::new(0));
        let n = asked.clone();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut b = [0; 2048];
                let k = s.read(&mut b).unwrap_or(0);
                let t = String::from_utf8_lossy(&b[..k]).to_ascii_lowercase();
                assert!(t.contains("user-agent: mygeography/"));
                n.fetch_add(1, Ordering::SeqCst);
                let _ = if t.contains("range: bytes=5-7") { s.write_all(b"HTTP/1.1 206 Part\r\nContent-Length: 3\r\nConnection: close\r\n\r\nile") } else if t.starts_with("get /none") { s.write_all(b"HTTP/1.1 404 No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n") } else { s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\ntile") };
            }
        });
        let d = tempfile::tempdir().unwrap();
        let net = Net::new(Some(d.path().join("tiles")));
        let url = format!("http://127.0.0.1:{port}/a");
        for _ in 0..3 {
            assert_eq!(net.get(&url, true).unwrap(), b"tile");
        }
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        net.get(&url, false).unwrap();
        assert_eq!(asked.load(Ordering::SeqCst), 2);
        assert_eq!(net.get(&format!("http://127.0.0.1:{port}/none"), true).unwrap_err(), "HTTP 404");
        assert!(net.get("file:///c:/x", true).is_err());
        let i = net.info();
        assert!(i.files == 1 && i.bytes == 4);
        // Parts of a file are kept each for itself; a service that sends all of it is refused.
        for _ in 0..2 {
            assert_eq!(net.part(&url, Some((5, 3)), true).unwrap(), b"ile");
        }
        assert_eq!((asked.load(Ordering::SeqCst), net.info().files), (4, 2));
        assert!(net.part(&url, Some((0, 2)), true).is_err() && net.part(&url, Some((0, 0)), true).is_err());
        net.clear().unwrap();
        assert_eq!(net.info().files, 0);
    }
    #[test]
    fn the_oldest_go_first() {
        let d = tempfile::tempdir().unwrap();
        let net = Net::new(Some(d.path().into()));
        for k in 0..10 {
            std::fs::write(d.path().join(format!("{k}")), vec![0; 100]).unwrap();
            std::thread::sleep(Duration::from_millis(12));
        }
        net.trim(500);
        assert!(d.path().join("9").exists() && !d.path().join("0").exists());
        assert!(net.info().bytes <= 450);
    }
}
