//! Small helpers: hex text, time, the settings folder, zlib streams that live across messages.

use flate2::{Decompress, FlushDecompress, Status};
use std::io;
use std::path::PathBuf;

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

/// A fingerprint as people read it: "ab:cd:ef:…".
pub fn fingerprint(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(":")
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn now_secs() -> u32 {
    (now_ms() / 1000) as u32
}

/// Where the address book, the known servers and the preferences live.
/// MYVNCCLIENT_CONFIG_DIR moves it (the tests and the document pictures use their own folder).
pub fn config_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("MYVNCCLIENT_CONFIG_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("MyVNCClient")
}

/// Writes through a temporary file, so a crash never leaves half a file.
pub fn write_atomic(path: &std::path::Path, data: &[u8]) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path)
}

/// Inflates `input` on a zlib stream that carries on from the last message (Zlib, ZRLE, Tight).
/// `expected` is the size of the result when it is known (it is then exact); None reads it all.
pub fn inflate(stream: &mut Decompress, input: &[u8], expected: Option<usize>) -> io::Result<Vec<u8>> {
    let mut out: Vec<u8> = Vec::with_capacity(expected.unwrap_or(input.len() * 4 + 64));
    let mut used = 0usize;
    loop {
        if let Some(n) = expected {
            if out.len() >= n {
                break;
            }
        }
        if out.len() == out.capacity() {
            out.reserve(out.capacity().max(4096));
        }
        let before_in = stream.total_in();
        let before_out = stream.total_out();
        let status = stream.decompress_vec(&input[used..], &mut out, FlushDecompress::Sync).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
        used += (stream.total_in() - before_in) as usize;
        let produced = stream.total_out() - before_out;
        if matches!(status, Status::StreamEnd) {
            break;
        }
        if used >= input.len() && produced == 0 && out.len() < out.capacity() {
            break;
        }
        if produced == 0 && stream.total_in() == before_in && out.len() < out.capacity() {
            break;
        }
    }
    if let Some(n) = expected {
        if out.len() < n {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "compressed data ended early"));
        }
        out.truncate(n);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compress, Compression, FlushCompress};

    #[test]
    fn inflate_across_messages() {
        let mut c = Compress::new(Compression::default(), true);
        let mut d = Decompress::new(true);
        for round in 0..5u8 {
            let data: Vec<u8> = (0..20000u32).map(|i| (i as u8).wrapping_mul(round + 1)).collect();
            let mut z = Vec::with_capacity(data.len() + 1024);
            c.compress_vec(&data, &mut z, FlushCompress::Sync).unwrap();
            assert_eq!(inflate(&mut d, &z, Some(data.len())).unwrap(), data);
        }
        let mut z = Vec::with_capacity(1024);
        c.compress_vec(b"hello", &mut z, FlushCompress::Sync).unwrap();
        assert_eq!(inflate(&mut d, &z, None).unwrap(), b"hello");
    }

    #[test]
    fn hex_round_trip() {
        assert_eq!(unhex(&hex(&[0, 1, 254, 255])).unwrap(), vec![0, 1, 254, 255]);
        assert_eq!(fingerprint(&[0xab, 0x01]), "ab:01");
    }
}
