//! Request bodies: text, base64, a file streamed from disk, multipart/form-data (files streamed too).

use super::util::{base_name, err, mime_for, random_bytes, unb64, NetResult};
use bytes::Bytes;
use serde::Deserialize;
use std::path::PathBuf;
use tokio::io::AsyncReadExt;

#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ReqBody {
    Text {
        #[serde(default)]
        text: String,
    },
    Base64 {
        #[serde(default)]
        data: String,
    },
    File {
        path: String,
    },
    Multipart {
        #[serde(default)]
        boundary: Option<String>,
        #[serde(default)]
        parts: Vec<Part>,
    },
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Part {
    pub name: String,
    pub value: Option<String>,
    pub file: Option<String>,
    pub data: Option<String>,
    pub filename: Option<String>,
    pub content_type: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Segment {
    Bytes(Bytes),
    File(PathBuf, u64),
}

#[derive(Debug, Clone, Default)]
pub struct Body {
    pub segments: Vec<Segment>,
    pub len: u64,
    /// multipart: the Content-Type header with the boundary (written unless the page gave one).
    pub content_type: Option<String>,
}

fn file_len(path: &str) -> NetResult<u64> {
    let meta = std::fs::metadata(path).map_err(|e| err("EIO", format!("cannot read file {path}: {e}")))?;
    if !meta.is_file() {
        return Err(err("EIO", format!("not a file: {path}")));
    }
    Ok(meta.len())
}

/// Form field names and file names in Content-Disposition, escaped like browsers do.
fn quote(s: &str) -> String {
    s.replace('"', "%22").replace('\r', "%0D").replace('\n', "%0A")
}

impl Body {
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    fn push(&mut self, s: Segment) {
        self.len += match &s {
            Segment::Bytes(b) => b.len() as u64,
            Segment::File(_, n) => *n,
        };
        self.segments.push(s);
    }

    pub fn build(body: Option<ReqBody>) -> NetResult<Body> {
        let mut out = Body::default();
        match body {
            None => {}
            Some(ReqBody::Text { text }) => out.push(Segment::Bytes(Bytes::from(text.into_bytes()))),
            Some(ReqBody::Base64 { data }) => out.push(Segment::Bytes(Bytes::from(unb64(&data)?))),
            Some(ReqBody::File { path }) => {
                let n = file_len(&path)?;
                out.push(Segment::File(PathBuf::from(path), n));
            }
            Some(ReqBody::Multipart { boundary, parts }) => {
                let boundary = boundary.filter(|b| !b.is_empty()).unwrap_or_else(|| {
                    let r: String = random_bytes(12).iter().map(|b| format!("{b:02x}")).collect();
                    format!("----MyPostMasterFormBoundary{r}")
                });
                for p in parts {
                    let mut head = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"", quote(&p.name));
                    if let Some(path) = p.file.as_deref().filter(|f| !f.is_empty()) {
                        let n = file_len(path)?;
                        let fname = p.filename.clone().filter(|f| !f.is_empty()).unwrap_or_else(|| base_name(path));
                        let ct = p.content_type.clone().filter(|c| !c.is_empty()).unwrap_or_else(|| mime_for(&fname).to_string());
                        head.push_str(&format!("; filename=\"{}\"\r\nContent-Type: {ct}\r\n\r\n", quote(&fname)));
                        out.push(Segment::Bytes(Bytes::from(head.into_bytes())));
                        out.push(Segment::File(PathBuf::from(path), n));
                    } else if let Some(data) = p.data.as_deref() {
                        let bytes = unb64(data)?;
                        if let Some(f) = p.filename.as_deref().filter(|f| !f.is_empty()) {
                            head.push_str(&format!("; filename=\"{}\"", quote(f)));
                        }
                        let ct = p.content_type.clone().filter(|c| !c.is_empty()).or_else(|| p.filename.as_deref().map(|f| mime_for(f).to_string()));
                        if let Some(ct) = ct {
                            head.push_str(&format!("\r\nContent-Type: {ct}"));
                        }
                        head.push_str("\r\n\r\n");
                        out.push(Segment::Bytes(Bytes::from(head.into_bytes())));
                        out.push(Segment::Bytes(Bytes::from(bytes)));
                    } else {
                        if let Some(ct) = p.content_type.as_deref().filter(|c| !c.is_empty()) {
                            head.push_str(&format!("\r\nContent-Type: {ct}"));
                        }
                        head.push_str("\r\n\r\n");
                        head.push_str(p.value.as_deref().unwrap_or(""));
                        out.push(Segment::Bytes(Bytes::from(head.into_bytes())));
                    }
                    out.push(Segment::Bytes(Bytes::from_static(b"\r\n")));
                }
                out.push(Segment::Bytes(Bytes::from(format!("--{boundary}--\r\n").into_bytes())));
                out.content_type = Some(format!("multipart/form-data; boundary={boundary}"));
            }
        }
        Ok(out)
    }

    pub fn reader(&self) -> BodyReader {
        BodyReader { segments: self.segments.clone(), index: 0, file: None, left: 0 }
    }

    /// The whole body in memory (small bodies only: capture, tests).
    pub async fn collect(&self) -> NetResult<Vec<u8>> {
        let mut r = self.reader();
        let mut out = Vec::with_capacity(self.len as usize);
        while let Some(c) = r.next_chunk().await? {
            out.extend_from_slice(&c);
        }
        Ok(out)
    }
}

/// Hands the body out in chunks (files read 64 KB at a time).
pub struct BodyReader {
    segments: Vec<Segment>,
    index: usize,
    file: Option<(tokio::fs::File, PathBuf)>,
    left: u64,
}

impl BodyReader {
    pub async fn next_chunk(&mut self) -> NetResult<Option<Bytes>> {
        loop {
            if let Some((f, path)) = self.file.as_mut() {
                if self.left == 0 {
                    self.file = None;
                    continue;
                }
                let mut buf = vec![0u8; (64 * 1024).min(self.left as usize)];
                let n = f.read(&mut buf).await.map_err(|e| err("EIO", format!("reading {}: {e}", path.display())))?;
                if n == 0 {
                    return Err(err("EIO", format!("{} became shorter while it was being sent", path.display())));
                }
                buf.truncate(n);
                self.left -= n as u64;
                return Ok(Some(Bytes::from(buf)));
            }
            let Some(seg) = self.segments.get(self.index).cloned() else { return Ok(None) };
            self.index += 1;
            match seg {
                Segment::Bytes(b) if b.is_empty() => continue,
                Segment::Bytes(b) => return Ok(Some(b)),
                Segment::File(path, n) => {
                    let f = tokio::fs::File::open(&path).await.map_err(|e| err("EIO", format!("cannot read file {}: {e}", path.display())))?;
                    self.file = Some((f, path));
                    self.left = n;
                }
            }
        }
    }
}
