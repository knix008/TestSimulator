//! Media for the page on Linux: WebKitGTK hands the address of a video or a sound to GStreamer, which
//! knows no scheme but the common ones, so `asset:` addresses do not play there. This serves the same
//! files over HTTP to this computer only (127.0.0.1), under a random token, and only those that the
//! asset scope allows (files the user chose).
use crate::share;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Starts the server; returns the beginning of every address: the path follows, percent-encoded.
pub fn start(allowed: impl Fn(&Path) -> bool + Send + Sync + 'static) -> std::io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let root = format!("/{}/", share::random_token());
    let base = format!("http://{}{root}", listener.local_addr()?);
    let allowed = Arc::new(allowed);
    std::thread::Builder::new().name("media".into()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let (root, allowed) = (root.clone(), allowed.clone());
            // A connection that ends early is the player seeking elsewhere.
            let _ = std::thread::Builder::new().name("media-file".into()).spawn(move || {
                share::serve(stream, true, &|target| {
                    let path = PathBuf::from(crate::net::unescape(target.strip_prefix(&root)?));
                    allowed(&path).then_some(path)
                });
            });
        }
    })?;
    Ok(base)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn only_allowed_files_are_served_with_ranges_and_to_the_page() {
        let dir = std::env::temp_dir().join(format!("mve-media-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (file, other) = (dir.join("여행 1.mp4"), dir.join("secret.txt"));
        std::fs::write(&file, b"0123456789").unwrap();
        std::fs::write(&other, b"no").unwrap();
        let one = file.clone();
        let base = start(move |p| p == one).unwrap();
        let rest = base.strip_prefix("http://").unwrap();
        let (host, root) = rest.split_once('/').unwrap();
        let ask = |target: String, more: &str| {
            let mut stream = std::net::TcpStream::connect(host).unwrap();
            write!(stream, "GET {target} HTTP/1.1\r\nHost: x\r\n{more}\r\n").unwrap();
            let mut text = String::new();
            stream.read_to_string(&mut text).unwrap();
            text
        };
        let at = |p: &Path| format!("/{root}{}", share::encode_segment(&p.to_string_lossy()));
        let part = ask(at(&file), "Range: bytes=2-4\r\n");
        assert!(part.starts_with("HTTP/1.1 206") && part.ends_with("\r\n\r\n234"), "{part}");
        assert!(part.contains("Access-Control-Allow-Origin: *") && part.contains("Content-Type: video/mp4"), "{part}");
        assert!(ask(at(&other), "").starts_with("HTTP/1.1 404"));
        assert!(ask(format!("/wrong/{}", share::encode_segment(&file.to_string_lossy())), "").starts_with("HTTP/1.1 404"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
