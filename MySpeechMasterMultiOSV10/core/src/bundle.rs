//! The page ⇄ core bundle (Architecture.md §2):
//! `"MSPB" | u32 version (1) | u32 jsonLen | json | u32 count |
//!  count × (u32 idLen | id | u32 mimeLen | mime | u32 dataLen | data)`, little endian.

pub const MAGIC: &[u8; 4] = b"MSPB";
pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MediaEntry {
    pub id: String,
    pub mime: String,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Bundle {
    pub json: String,
    pub media: Vec<MediaEntry>,
}

impl Bundle {
    pub fn media(&self, id: &str) -> Option<&MediaEntry> {
        self.media.iter().find(|m| m.id == id)
    }
}

fn put(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(bytes);
}

pub fn encode(b: &Bundle) -> Vec<u8> {
    let size = 16 + b.json.len() + b.media.iter().map(|m| 12 + m.id.len() + m.mime.len() + m.data.len()).sum::<usize>();
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&VERSION.to_le_bytes());
    put(&mut out, b.json.as_bytes());
    out.extend_from_slice(&(b.media.len() as u32).to_le_bytes());
    for m in &b.media {
        put(&mut out, m.id.as_bytes());
        put(&mut out, m.mime.as_bytes());
        put(&mut out, &m.data);
    }
    out
}

struct Cursor<'a> {
    d: &'a [u8],
    p: usize,
}

impl<'a> Cursor<'a> {
    fn u32(&mut self) -> Result<u32, String> {
        let s = self.d.get(self.p..self.p + 4).ok_or("bundle is truncated")?;
        self.p += 4;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn bytes(&mut self) -> Result<&'a [u8], String> {
        let n = self.u32()? as usize;
        let end = self.p.checked_add(n).ok_or("bundle is truncated")?;
        let s = self.d.get(self.p..end).ok_or("bundle is truncated")?;
        self.p = end;
        Ok(s)
    }
    fn string(&mut self, what: &str) -> Result<String, String> {
        String::from_utf8(self.bytes()?.to_vec()).map_err(|_| format!("bundle {what} is not UTF-8"))
    }
}

pub fn decode(d: &[u8]) -> Result<Bundle, String> {
    if d.len() < 8 || &d[0..4] != MAGIC {
        return Err("not a MySpeechMaster bundle (bad magic)".into());
    }
    let mut c = Cursor { d, p: 4 };
    let v = c.u32()?;
    if v != VERSION {
        return Err(format!("unsupported bundle version {v}"));
    }
    let json = c.string("json")?;
    let count = c.u32()? as usize;
    let mut media = Vec::with_capacity(count.min(4096));
    for _ in 0..count {
        let id = c.string("media id")?;
        let mime = c.string("media mime")?;
        let data = c.bytes()?.to_vec();
        media.push(MediaEntry { id, mime, data });
    }
    Ok(Bundle { json, media })
}
