//! Writes SquashFS 4.0 images: what an AppImage carries behind its program.
//!
//! Data goes out as it is read; the tables follow, and the superblock is filled in last. Blocks are
//! compressed a batch at a time, on as many threads as the caller allows.

use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom, Write};

use crate::codecs::read_fill;
use crate::error::{Error, Result};
use crate::model::{Ctx, InputItem};

const BLOCK_LOG: u16 = 17;
const BLOCK: usize = 1 << BLOCK_LOG;
const META: usize = 8192;
const NO_FRAGMENT: u32 = u32::MAX;
const UNCOMPRESSED: u32 = 1 << 24;
const NAME_MAX: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Gzip,
    Zstd,
}

impl Method {
    fn id(self) -> u16 {
        match self {
            Method::Gzip => 1,
            Method::Zstd => 6,
        }
    }

    /// `None` when the data does not get smaller: it is then stored.
    fn pack(self, data: &[u8], level: u32) -> Result<Option<Vec<u8>>> {
        if level == 0 || data.is_empty() {
            return Ok(None);
        }
        let out = match self {
            Method::Gzip => {
                let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(level.min(9)));
                e.write_all(data)?;
                e.finish()?
            }
            Method::Zstd => zstd_block(data, level)?,
        };
        Ok((out.len() < data.len()).then_some(out))
    }
}

/// The size is known up front, which keeps the window within the block: Linux refuses a bigger one.
#[cfg(not(target_arch = "wasm32"))]
fn zstd_block(data: &[u8], level: u32) -> Result<Vec<u8>> {
    zstd::bulk::compress(data, crate::codecs::zstd_native_level(level)).map_err(Error::from)
}

#[cfg(target_arch = "wasm32")]
fn zstd_block(data: &[u8], level: u32) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    crate::codecs::zstd_compress(data, &mut out, level)?;
    Ok(out)
}

// ── The tree going in ─────────────────────────────────────────────────────────────────────────

pub enum Source {
    /// A file on the disk, read through the caller's opener.
    Item(InputItem),
    Bytes(Vec<u8>),
}

pub enum Body {
    Dir(BTreeMap<String, Node>),
    File(Source),
    Link(String),
}

pub struct Node {
    pub body: Body,
    pub mode: u16,
    pub mtime: u32,
}

impl Node {
    pub fn dir(mtime: u32) -> Node {
        Node { body: Body::Dir(BTreeMap::new()), mode: 0o755, mtime }
    }

    /// Puts a node at a `/`-separated path, making the folders above it.
    pub fn insert(&mut self, path: &str, node: Node) -> Result<()> {
        let mtime = self.mtime;
        let Body::Dir(children) = &mut self.body else {
            return Err(Error::Invalid(format!("{path}: lies inside a file")));
        };
        match path.split_once('/') {
            Some((first, rest)) => {
                check_name(first)?;
                children.entry(first.to_string()).or_insert_with(|| Node::dir(mtime)).insert(rest, node)
            }
            None => {
                check_name(path)?;
                if let (Some(old), Body::Dir(_)) = (children.get_mut(path), &node.body) {
                    // The folder was made already, for something inside it.
                    if matches!(old.body, Body::Dir(_)) {
                        old.mode = node.mode;
                        old.mtime = node.mtime;
                        return Ok(());
                    }
                }
                children.insert(path.to_string(), node);
                Ok(())
            }
        }
    }
}

fn check_name(name: &str) -> Result<()> {
    if name.is_empty() || name == "." || name == ".." || name.len() > NAME_MAX {
        return Err(Error::Invalid(format!("{name}: not a name this format can hold")));
    }
    Ok(())
}

// ── Tables ────────────────────────────────────────────────────────────────────────────────────

/// Metadata in blocks of 8 KiB, each with its length in front.
struct MetaWriter {
    method: Method,
    level: u32,
    out: Vec<u8>,
    buf: Vec<u8>,
}

impl MetaWriter {
    fn new(method: Method, level: u32) -> Self {
        MetaWriter { method, level, out: Vec::new(), buf: Vec::new() }
    }

    /// Where the next byte goes: its block's place in the table, and the offset inside the block.
    fn position(&self) -> (u64, u16) {
        (self.out.len() as u64, self.buf.len() as u16)
    }

    fn write(&mut self, mut data: &[u8]) -> Result<()> {
        while !data.is_empty() {
            let n = data.len().min(META - self.buf.len());
            self.buf.extend_from_slice(&data[..n]);
            data = &data[n..];
            if self.buf.len() == META {
                self.flush()?;
            }
        }
        Ok(())
    }

    fn flush(&mut self) -> Result<()> {
        if self.buf.is_empty() {
            return Ok(());
        }
        match self.method.pack(&self.buf, self.level)? {
            Some(p) => {
                self.out.extend_from_slice(&(p.len() as u16).to_le_bytes());
                self.out.extend_from_slice(&p);
            }
            None => {
                self.out.extend_from_slice(&(self.buf.len() as u16 | 0x8000).to_le_bytes());
                self.out.extend_from_slice(&self.buf);
            }
        }
        self.buf.clear();
        Ok(())
    }

    fn finish(mut self) -> Result<Vec<u8>> {
        self.flush()?;
        Ok(self.out)
    }
}

/// A looked-up table: its blocks, then the index of where each block is. Returns the index's place.
fn write_indexed<W: Write + Seek>(out: &mut W, base: u64, data: &[u8], method: Method, level: u32) -> Result<u64> {
    let mut index = Vec::new();
    for chunk in data.chunks(META) {
        index.extend_from_slice(&(out.stream_position()? - base).to_le_bytes());
        let mut m = MetaWriter::new(method, level);
        m.write(chunk)?;
        out.write_all(&m.finish()?)?;
    }
    let at = out.stream_position()? - base;
    out.write_all(&index)?;
    Ok(at)
}

// ── Writing ───────────────────────────────────────────────────────────────────────────────────

pub type Opener<'a> = &'a dyn Fn(&InputItem) -> Result<Box<dyn Read>>;

struct ImageWriter<'a, W> {
    ctx: &'a Ctx,
    out: &'a mut W,
    /// Where the image starts in the output.
    base: u64,
    open: Opener<'a>,
    method: Method,
    level: u32,
    inodes: MetaWriter,
    dirs: MetaWriter,
    fragment: Vec<u8>,
    fragments: Vec<(u64, u32)>,
    count: u32,
}

/// How a folder refers to something in it.
struct Placed {
    block: u64,
    offset: u16,
    number: u32,
    /// The basic inode type, which folders use whichever form the inode took.
    kind: u16,
}

impl<W: Write + Seek> ImageWriter<'_, W> {
    fn here(&mut self) -> Result<u64> {
        Ok(self.out.stream_position()? - self.base)
    }

    /// Compresses blocks, in parallel when there are threads, and writes them in order.
    fn write_blocks(&mut self, blocks: &[Vec<u8>]) -> Result<Vec<u32>> {
        let (method, level) = (self.method, self.level);
        let threads = (self.ctx.threads.max(1) as usize).min(blocks.len().max(1));
        let packed: Vec<Result<Option<Vec<u8>>>> = if threads < 2 {
            blocks.iter().map(|b| method.pack(b, level)).collect()
        } else {
            std::thread::scope(|s| {
                let share = blocks.len().div_ceil(threads);
                let running: Vec<_> = blocks
                    .chunks(share)
                    .map(|part| s.spawn(move || part.iter().map(|b| method.pack(b, level)).collect::<Vec<_>>()))
                    .collect();
                running.into_iter().flat_map(|h| h.join().expect("a compressing thread ends")).collect()
            })
        };
        let mut words = Vec::with_capacity(blocks.len());
        for (raw, p) in blocks.iter().zip(packed) {
            match p? {
                Some(p) => {
                    self.out.write_all(&p)?;
                    words.push(p.len() as u32);
                }
                None => {
                    self.out.write_all(raw)?;
                    words.push(raw.len() as u32 | UNCOMPRESSED);
                }
            }
        }
        Ok(words)
    }

    fn flush_fragment(&mut self) -> Result<()> {
        if self.fragment.is_empty() {
            return Ok(());
        }
        let start = self.here()?;
        let block = std::mem::take(&mut self.fragment);
        let word = self.write_blocks(&[block])?[0];
        self.fragments.push((start, word));
        Ok(())
    }

    fn file(&mut self, name: &str, source: &Source, head: &[u8], number: u32) -> Result<()> {
        let (mut reader, size): (Box<dyn Read + '_>, u64) = match source {
            Source::Item(item) => ((self.open)(item)?, item.size),
            Source::Bytes(b) => (Box::new(b.as_slice()), b.len() as u64),
        };
        let start = self.here()?;
        let batch = self.ctx.threads.max(1) as usize * 4;
        let mut words = Vec::new();
        let mut left = size;
        let mut tail = Vec::new();
        while left > 0 {
            self.ctx.check()?;
            let mut blocks = Vec::new();
            while left > 0 && blocks.len() < batch {
                let want = left.min(BLOCK as u64) as usize;
                let mut block = vec![0u8; want];
                if read_fill(&mut reader, &mut block)? != want {
                    return Err(Error::Io(format!("{name}: file changed while it was being read")));
                }
                left -= want as u64;
                if want < BLOCK {
                    tail = block;
                } else {
                    blocks.push(block);
                }
            }
            words.extend(self.write_blocks(&blocks)?);
        }
        let (mut fragment, mut offset) = (NO_FRAGMENT, 0u32);
        if !tail.is_empty() {
            if self.fragment.len() + tail.len() > BLOCK {
                self.flush_fragment()?;
            }
            fragment = self.fragments.len() as u32;
            offset = self.fragment.len() as u32;
            self.fragment.extend_from_slice(&tail);
        }
        let big = start > u32::MAX as u64 || size > u32::MAX as u64;
        let mut b = ((if big { 9u16 } else { 2 }).to_le_bytes()).to_vec();
        b.extend_from_slice(head);
        b.extend_from_slice(&number.to_le_bytes());
        if big {
            b.extend_from_slice(&start.to_le_bytes());
            b.extend_from_slice(&size.to_le_bytes());
            b.extend_from_slice(&0u64.to_le_bytes()); // sparse bytes
            b.extend_from_slice(&1u32.to_le_bytes()); // links
            b.extend_from_slice(&fragment.to_le_bytes());
            b.extend_from_slice(&offset.to_le_bytes());
            b.extend_from_slice(&u32::MAX.to_le_bytes()); // no extended attributes
        } else {
            b.extend_from_slice(&(start as u32).to_le_bytes());
            b.extend_from_slice(&fragment.to_le_bytes());
            b.extend_from_slice(&offset.to_le_bytes());
            b.extend_from_slice(&(size as u32).to_le_bytes());
        }
        for w in words {
            b.extend_from_slice(&w.to_le_bytes());
        }
        self.inodes.write(&b)
    }

    /// Writes a node and what is under it: the children first, since a folder points at them.
    fn node(&mut self, path: &str, node: &Node, parent: u32) -> Result<Placed> {
        self.ctx.check()?;
        self.count += 1;
        let number = self.count;
        // Mode, owner, group and time; the number follows.
        let mut head = node.mode.to_le_bytes().to_vec();
        head.extend_from_slice(&[0; 4]);
        head.extend_from_slice(&node.mtime.to_le_bytes());
        match &node.body {
            Body::File(source) => {
                let (block, offset) = self.inodes.position();
                self.file(path, source, &head, number)?;
                Ok(Placed { block, offset, number, kind: 2 })
            }
            Body::Link(target) => {
                let (block, offset) = self.inodes.position();
                let mut b = 3u16.to_le_bytes().to_vec();
                b.extend_from_slice(&head);
                b.extend_from_slice(&number.to_le_bytes());
                b.extend_from_slice(&1u32.to_le_bytes());
                b.extend_from_slice(&(target.len() as u32).to_le_bytes());
                b.extend_from_slice(target.as_bytes());
                self.inodes.write(&b)?;
                Ok(Placed { block, offset, number, kind: 3 })
            }
            Body::Dir(children) => {
                let mut placed = Vec::with_capacity(children.len());
                for (name, child) in children {
                    placed.push((name, self.node(&format!("{path}/{name}"), child, number)?));
                }
                let folders = placed.iter().filter(|(_, p)| p.kind == 1).count() as u32;
                let (list_block, list_offset) = self.dirs.position();
                let listing = listing(&placed);
                self.dirs.write(&listing)?;
                let size = listing.len() as u32 + 3;
                let (block, offset) = self.inodes.position();
                let big = size > u16::MAX as u32;
                let mut b = ((if big { 8u16 } else { 1 }).to_le_bytes()).to_vec();
                b.extend_from_slice(&head);
                b.extend_from_slice(&number.to_le_bytes());
                let links = 2 + folders;
                if big {
                    b.extend_from_slice(&links.to_le_bytes());
                    b.extend_from_slice(&size.to_le_bytes());
                    b.extend_from_slice(&(list_block as u32).to_le_bytes());
                    b.extend_from_slice(&parent.to_le_bytes());
                    b.extend_from_slice(&0u16.to_le_bytes()); // no index
                    b.extend_from_slice(&list_offset.to_le_bytes());
                    b.extend_from_slice(&u32::MAX.to_le_bytes());
                } else {
                    b.extend_from_slice(&(list_block as u32).to_le_bytes());
                    b.extend_from_slice(&links.to_le_bytes());
                    b.extend_from_slice(&(size as u16).to_le_bytes());
                    b.extend_from_slice(&list_offset.to_le_bytes());
                    b.extend_from_slice(&parent.to_le_bytes());
                }
                self.inodes.write(&b)?;
                Ok(Placed { block, offset, number, kind: 1 })
            }
        }
    }
}

/// A folder's entries, in runs that share an inode block and lie near each other in number.
fn listing(placed: &[(&String, Placed)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < placed.len() {
        let first = &placed[i].1;
        let mut n = 1;
        while n < 256 && i + n < placed.len() {
            let next = &placed[i + n].1;
            if next.block != first.block || i16::try_from(next.number as i64 - first.number as i64).is_err() {
                break;
            }
            n += 1;
        }
        out.extend_from_slice(&(n as u32 - 1).to_le_bytes());
        out.extend_from_slice(&(first.block as u32).to_le_bytes());
        out.extend_from_slice(&first.number.to_le_bytes());
        for (name, p) in &placed[i..i + n] {
            out.extend_from_slice(&p.offset.to_le_bytes());
            out.extend_from_slice(&((p.number as i64 - first.number as i64) as i16).to_le_bytes());
            out.extend_from_slice(&p.kind.to_le_bytes());
            out.extend_from_slice(&(name.len() as u16 - 1).to_le_bytes());
            out.extend_from_slice(name.as_bytes());
        }
        i += n;
    }
    out
}

fn count(node: &Node) -> u32 {
    match &node.body {
        Body::Dir(c) => 1 + c.values().map(count).sum::<u32>(),
        _ => 1,
    }
}

/// Writes the image at the output's current position, leaving the output at its end.
pub fn write_image<W: Write + Seek>(ctx: &Ctx, out: &mut W, root: &Node, method: Method, level: u32, open: Opener) -> Result<()> {
    let base = out.stream_position()?;
    out.write_all(&[0u8; 96])?;
    let total = count(root);
    let mut w = ImageWriter {
        ctx,
        out: &mut *out,
        base,
        open,
        method,
        level,
        inodes: MetaWriter::new(method, level),
        dirs: MetaWriter::new(method, level),
        fragment: Vec::new(),
        fragments: Vec::new(),
        count: 0,
    };
    let placed = w.node("", root, total + 1)?;
    w.flush_fragment()?;
    let ImageWriter { inodes, dirs, fragments, .. } = w;

    let inode_table = out.stream_position()? - base;
    out.write_all(&inodes.finish()?)?;
    let dir_table = out.stream_position()? - base;
    out.write_all(&dirs.finish()?)?;
    let fragment_table = if fragments.is_empty() {
        u64::MAX
    } else {
        let mut t = Vec::with_capacity(fragments.len() * 16);
        for (start, word) in &fragments {
            t.extend_from_slice(&start.to_le_bytes());
            t.extend_from_slice(&word.to_le_bytes());
            t.extend_from_slice(&[0; 4]);
        }
        write_indexed(out, base, &t, method, level)?
    };
    // One owner: root. The table ends the image, which Linux checks.
    let id_table = write_indexed(out, base, &0u32.to_le_bytes(), method, level)?;
    let used = out.stream_position()? - base;
    let pad = used.next_multiple_of(4096) - used;
    out.write_all(&vec![0u8; pad as usize])?;
    let end = out.stream_position()?;

    let mut sb = Vec::with_capacity(96);
    sb.extend_from_slice(super::squashfs::MAGIC);
    sb.extend_from_slice(&total.to_le_bytes());
    sb.extend_from_slice(&root.mtime.to_le_bytes());
    sb.extend_from_slice(&(BLOCK as u32).to_le_bytes());
    sb.extend_from_slice(&(fragments.len() as u32).to_le_bytes());
    sb.extend_from_slice(&method.id().to_le_bytes());
    sb.extend_from_slice(&BLOCK_LOG.to_le_bytes());
    sb.extend_from_slice(&0x0200u16.to_le_bytes()); // no extended attributes
    sb.extend_from_slice(&1u16.to_le_bytes()); // owners
    sb.extend_from_slice(&4u16.to_le_bytes());
    sb.extend_from_slice(&0u16.to_le_bytes());
    sb.extend_from_slice(&(placed.block << 16 | placed.offset as u64).to_le_bytes());
    for at in [used, id_table, u64::MAX, inode_table, dir_table, fragment_table, u64::MAX] {
        sb.extend_from_slice(&at.to_le_bytes());
    }
    out.seek(SeekFrom::Start(base))?;
    out.write_all(&sb)?;
    out.seek(SeekFrom::Start(end))?;
    Ok(())
}
