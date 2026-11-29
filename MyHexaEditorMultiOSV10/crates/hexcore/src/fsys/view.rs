//! Virtual volumes: the source as it was at some earlier time, with some of its blocks replaced — by the copies a
//! volume shadow copy store keeps (vss.rs) or by the copies of an ext journal transaction (jbd2.rs). The file system
//! readers run on it unchanged (it is a `Bytes`); offsets stay those of the source.
use crate::doc::Bytes;
use std::collections::BTreeMap;

/// Where the bytes of one replaced block come from.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Piece {
    /// The block's bytes at this absolute offset of the source.
    At(u64),
    /// Bytes held in memory (a journal copy whose first word was escaped).
    Data(Vec<u8>),
    /// 512-byte sectors whose bit is set come from `at + 512 * i`, the others from `below` (a VSS overlay).
    Sectors { bitmap: u32, at: u64, below: Box<Piece> },
}

/// The source with blocks of `block` bytes replaced; keys are the absolute offsets of the blocks.
pub(crate) struct Overlay<'a> {
    pub src: &'a dyn Bytes,
    pub block: u64,
    pub map: BTreeMap<u64, Piece>,
    /// Absolute ranges [start, end), sorted, that read as zeros (VSS: blocks free when the snapshot was taken).
    pub zeros: Vec<(u64, u64)>,
}

impl Overlay<'_> {
    /// Bytes of the source at `at`, zeros past its end.
    fn read_src(&self, at: u64, out: &mut [u8]) -> Result<(), String> {
        out.fill(0);
        let len = self.src.len();
        if at >= len {
            return Ok(());
        }
        let n = ((len - at) as usize).min(out.len());
        self.src.read(at, &mut out[..n])
    }

    fn piece(&self, p: &Piece, out: &mut [u8], depth: u32) -> Result<(), String> {
        match p {
            Piece::At(at) => self.read_src(*at, out),
            Piece::Data(d) => {
                let n = d.len().min(out.len());
                out[..n].copy_from_slice(&d[..n]);
                out[n..].fill(0);
                Ok(())
            }
            Piece::Sectors { bitmap, at, below } => {
                if depth > 64 {
                    return Err("snapshot: overlays nested too deep".into());
                }
                self.piece(below, out, depth + 1)?;
                for i in 0..32usize {
                    let s = i * 512;
                    if bitmap >> i & 1 == 1 && s + 512 <= out.len() {
                        self.read_src(at.saturating_add(s as u64), &mut out[s..s + 512])?;
                    }
                }
                Ok(())
            }
        }
    }
}

impl Bytes for Overlay<'_> {
    fn len(&self) -> u64 {
        self.src.len()
    }
    fn read(&self, offset: u64, buf: &mut [u8]) -> Result<(), String> {
        self.src.read(offset, buf)?;
        if buf.is_empty() {
            return Ok(());
        }
        let end = offset.saturating_add(buf.len() as u64);
        // The zero ranges never overlap the replaced blocks.
        let first = self.zeros.partition_point(|z| z.1 <= offset);
        for &(s, e) in self.zeros[first..].iter().take_while(|z| z.0 < end) {
            let (s, e) = (s.max(offset), e.min(end));
            if e > s {
                buf[(s - offset) as usize..(e - offset) as usize].fill(0);
            }
        }
        let from = offset.saturating_sub(self.block - 1);
        let mut tmp = vec![0u8; self.block as usize];
        for (&start, p) in self.map.range(from..end) {
            let bend = start.saturating_add(self.block);
            if bend <= offset {
                continue;
            }
            self.piece(p, &mut tmp, 0)?;
            let (s, e) = (start.max(offset), bend.min(end));
            buf[(s - offset) as usize..(e - offset) as usize].copy_from_slice(&tmp[(s - start) as usize..(e - start) as usize]);
        }
        Ok(())
    }
}
