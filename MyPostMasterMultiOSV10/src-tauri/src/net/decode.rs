//! Response bodies: Content-Encoding decoding as the bytes arrive (gzip, deflate, br; zstd at the end), the size
//! limit, and the progress / stream events.

use super::util::{b64, ms_since};
use super::Sink;
use serde_json::json;
use std::io::Write;
use std::time::Instant;

pub enum Decoder {
    Gzip(flate2::write::GzDecoder<Vec<u8>>),
    Zlib(flate2::write::ZlibDecoder<Vec<u8>>),
    Raw(flate2::write::DeflateDecoder<Vec<u8>>),
    /// "deflate" before the first byte: zlib-wrapped (the standard) or raw (some servers).
    DeflateUnknown,
    Brotli(Box<brotli::DecompressorWriter<Vec<u8>>>),
    /// Collected and decoded at the end.
    Zstd(Vec<u8>),
}

impl Decoder {
    fn feed(&mut self, data: &[u8]) -> std::io::Result<Vec<u8>> {
        if let Decoder::DeflateUnknown = self {
            if data.is_empty() {
                return Ok(Vec::new());
            }
            let zlib = data[0] & 0x0f == 8 && data.len() >= 2 && ((u16::from(data[0]) << 8) | u16::from(data[1])) % 31 == 0;
            *self = if zlib { Decoder::Zlib(flate2::write::ZlibDecoder::new(Vec::new())) } else { Decoder::Raw(flate2::write::DeflateDecoder::new(Vec::new())) };
        }
        match self {
            Decoder::Gzip(d) => {
                d.write_all(data)?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Zlib(d) => {
                d.write_all(data)?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Raw(d) => {
                d.write_all(data)?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Brotli(d) => {
                d.write_all(data)?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Zstd(buf) => {
                buf.extend_from_slice(data);
                Ok(Vec::new())
            }
            Decoder::DeflateUnknown => Ok(Vec::new()),
        }
    }

    fn finish(&mut self) -> std::io::Result<Vec<u8>> {
        match self {
            Decoder::Gzip(d) => {
                d.try_finish()?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Zlib(d) => {
                d.try_finish()?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Raw(d) => {
                d.try_finish()?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Brotli(d) => {
                d.flush()?;
                d.close()?;
                Ok(std::mem::take(d.get_mut()))
            }
            Decoder::Zstd(buf) => {
                use std::io::Read;
                let data = std::mem::take(buf);
                let mut dec = ruzstd::decoding::StreamingDecoder::new(&data[..]).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()))?;
                let mut out = Vec::new();
                dec.read_to_end(&mut out)?;
                Ok(out)
            }
            Decoder::DeflateUnknown => Ok(Vec::new()),
        }
    }
}

/// Decoders for a Content-Encoding header, applied last-first. None = an encoding we cannot undo (kept as is).
pub fn decoders_for(content_encoding: Option<&str>) -> Option<Vec<Decoder>> {
    let mut out = Vec::new();
    let Some(ce) = content_encoding else { return Some(out) };
    for token in ce.split(',').map(|t| t.trim().to_ascii_lowercase()).rev() {
        match token.as_str() {
            "" | "identity" => {}
            "gzip" | "x-gzip" => out.push(Decoder::Gzip(flate2::write::GzDecoder::new(Vec::new()))),
            "deflate" => out.push(Decoder::DeflateUnknown),
            "br" => out.push(Decoder::Brotli(Box::new(brotli::DecompressorWriter::new(Vec::new(), 16 * 1024)))),
            "zstd" => out.push(Decoder::Zstd(Vec::new())),
            _ => return None,
        }
    }
    Some(out)
}

/// Collects one response body.
pub struct Collector {
    pub id: String,
    sink: Option<Sink>,
    stream: bool,
    decoders: Vec<Decoder>,
    /// The raw bytes while decoding (shown as is if decoding fails).
    raw: Vec<u8>,
    pub body: Vec<u8>,
    pub encoded: u64,
    pub max: u64,
    pub truncated: bool,
    pub decode_error: Option<String>,
    total: Option<u64>,
    last_progress: Option<Instant>,
}

impl Collector {
    pub fn new(id: &str, sink: Option<Sink>, stream: bool, decompress: bool, content_encoding: Option<&str>, max: u64, total: Option<u64>) -> Collector {
        let decoders = if decompress { decoders_for(content_encoding).unwrap_or_default() } else { Vec::new() };
        Collector {
            id: id.to_string(),
            sink,
            stream,
            decoders,
            raw: Vec::new(),
            body: Vec::new(),
            encoded: 0,
            max,
            truncated: false,
            decode_error: None,
            total,
            last_progress: None,
        }
    }

    fn decode(&mut self, data: &[u8], last: bool) -> Vec<u8> {
        if self.decoders.is_empty() || self.decode_error.is_some() {
            return data.to_vec();
        }
        let mut cur = data.to_vec();
        for d in self.decoders.iter_mut() {
            let mut out = match d.feed(&cur) {
                Ok(o) => o,
                Err(e) => {
                    self.decode_error = Some(e.to_string());
                    return Vec::new();
                }
            };
            if last {
                match d.finish() {
                    Ok(more) => out.extend_from_slice(&more),
                    Err(e) => {
                        self.decode_error = Some(e.to_string());
                        return Vec::new();
                    }
                }
            }
            cur = out;
        }
        cur
    }

    fn append(&mut self, decoded: Vec<u8>) -> bool {
        if decoded.is_empty() {
            return true;
        }
        let room = self.max.saturating_sub(self.body.len() as u64) as usize;
        let take = decoded.len().min(room);
        if take > 0 {
            if self.stream {
                if let Some(s) = &self.sink {
                    s("http-chunk", json!({ "id": self.id, "data": b64(&decoded[..take]), "received": self.body.len() + take }));
                }
            }
            self.body.extend_from_slice(&decoded[..take]);
        }
        if take < decoded.len() {
            self.truncated = true;
            return false;
        }
        true
    }

    /// Takes raw (wire, de-chunked) bytes. false = stop reading (size limit reached).
    pub fn push(&mut self, data: &[u8]) -> bool {
        self.encoded += data.len() as u64;
        if !self.decoders.is_empty() && self.decode_error.is_none() && (self.raw.len() as u64) < self.max {
            self.raw.extend_from_slice(data);
        }
        let decoded = self.decode(data, false);
        let ok = self.append(decoded);
        self.progress(false);
        ok
    }

    pub fn finish(&mut self) {
        if !self.truncated {
            let decoded = self.decode(&[], true);
            self.append(decoded);
        }
        if self.decode_error.is_some() {
            // Show what came (undecoded) rather than nothing.
            let raw = std::mem::take(&mut self.raw);
            self.body = raw;
            self.body.truncate(self.max as usize);
        }
        self.raw = Vec::new();
        self.progress(true);
    }

    pub fn progress(&mut self, force: bool) {
        let Some(s) = &self.sink else { return };
        let due = self.last_progress.map(|t| ms_since(t) >= 100.0).unwrap_or(true);
        if force || due {
            self.last_progress = Some(Instant::now());
            s("http-progress", json!({ "id": self.id, "phase": "download", "received": self.encoded, "total": self.total }));
        }
    }
}
