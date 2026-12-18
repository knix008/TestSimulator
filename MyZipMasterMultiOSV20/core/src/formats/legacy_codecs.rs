//! Decoders of older formats, written here because no pure-Rust crate has them: Unix `compress`
//! (LZW, `.Z`), the LHA family (`-lh5-`, `-lh6-`, `-lh7-`), and ARJ (methods 1 to 4).
//!
//! Every table index comes from the data, so each is checked: a crafted file gets an error, never
//! a panic or a runaway loop.

use std::io::{self, Read, Write};

fn corrupt(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_string())
}

// ── LZW (.Z) ──────────────────────────────────────────────────────────────────────────────────

/// Unix `compress` output as a reader. Follows the reference decoder, quirks included: codes come
/// in groups of eight, and a change of code width or a reset skips the rest of the group.
pub struct LzwReader<R: Read> {
    src: R,
    block_mode: bool,
    max_bits: u32,
    bits: u32,
    mask: u32,
    end: u32,
    prev: u32,
    last: u8,
    started: bool,
    finished: bool,
    buf: u32,
    left: u32,
    /// Bytes taken from the source since the current code width began.
    taken: u64,
    prefix: Vec<u16>,
    suffix: Vec<u8>,
    stack: Vec<u8>,
    /// Decoded bytes not handed out yet, last first.
    pending: Vec<u8>,
}

impl<R: Read> LzwReader<R> {
    pub fn new(mut src: R) -> io::Result<Self> {
        let mut head = [0u8; 3];
        src.read_exact(&mut head)?;
        if head[0] != 0x1F || head[1] != 0x9D {
            return Err(corrupt("not a .Z file"));
        }
        if head[2] & 0x60 != 0 {
            return Err(corrupt(".Z: unknown flags"));
        }
        let mut max_bits = (head[2] & 0x1F) as u32;
        if !(9..=16).contains(&max_bits) {
            return Err(corrupt(".Z: bad code width"));
        }
        // The reference program treats 9 as 10.
        if max_bits == 9 {
            max_bits = 10;
        }
        let block_mode = head[2] & 0x80 != 0;
        Ok(LzwReader {
            src,
            block_mode,
            max_bits,
            bits: 9,
            mask: 0x1FF,
            end: if block_mode { 256 } else { 255 },
            prev: 0,
            last: 0,
            started: false,
            finished: false,
            buf: 0,
            left: 0,
            taken: 0,
            prefix: vec![0; 1 << 16],
            suffix: vec![0; 1 << 16],
            stack: Vec::with_capacity(1 << 16),
            pending: Vec::new(),
        })
    }

    fn byte(&mut self) -> io::Result<Option<u8>> {
        let mut b = [0u8; 1];
        loop {
            match self.src.read(&mut b) {
                Ok(0) => return Ok(None),
                Ok(_) => {
                    self.taken += 1;
                    return Ok(Some(b[0]));
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
    }

    /// The next code, or `None` at the end of the data.
    fn code(&mut self) -> io::Result<Option<u32>> {
        while self.left < self.bits {
            match self.byte()? {
                Some(b) => {
                    self.buf |= (b as u32) << self.left;
                    self.left += 8;
                }
                None => return Ok(None),
            }
        }
        let code = self.buf & self.mask;
        self.buf >>= self.bits;
        self.left -= self.bits;
        Ok(Some(code))
    }

    /// Skips to the end of the current group of eight codes.
    fn skip_group(&mut self) -> io::Result<bool> {
        let rem = self.taken % self.bits as u64;
        if rem != 0 {
            for _ in 0..(self.bits as u64 - rem) {
                if self.byte()?.is_none() {
                    return Ok(false);
                }
            }
        }
        self.buf = 0;
        self.left = 0;
        self.taken = 0;
        Ok(true)
    }

    /// Decodes one more code into `pending`.
    fn step(&mut self) -> io::Result<()> {
        if !self.started {
            self.started = true;
            self.taken = 0;
            match self.code()? {
                None => self.finished = true,
                Some(c) if c > 255 => return Err(corrupt(".Z: bad first code")),
                Some(c) => {
                    self.prev = c;
                    self.last = c as u8;
                    self.pending.push(c as u8);
                }
            }
            return Ok(());
        }
        loop {
            if self.end >= self.mask && self.bits < self.max_bits {
                if !self.skip_group()? {
                    self.finished = true;
                    return Ok(());
                }
                self.bits += 1;
                self.mask = (self.mask << 1) | 1;
            }
            let Some(mut code) = self.code()? else {
                self.finished = true;
                return Ok(());
            };
            if code == 256 && self.block_mode {
                if !self.skip_group()? {
                    self.finished = true;
                    return Ok(());
                }
                self.bits = 9;
                self.mask = 0x1FF;
                self.end = 255;
                continue;
            }
            let temp = code;
            self.stack.clear();
            if code > self.end {
                // The code being defined right now: the previous string plus its own first byte.
                if code != self.end + 1 || self.prev > self.end {
                    return Err(corrupt(".Z: bad code"));
                }
                self.stack.push(self.last);
                code = self.prev;
            }
            while code >= 256 {
                if self.stack.len() >= 1 << 16 {
                    return Err(corrupt(".Z: loop in the table"));
                }
                self.stack.push(self.suffix[code as usize]);
                code = self.prefix[code as usize] as u32;
            }
            self.stack.push(code as u8);
            self.last = code as u8;
            if self.end < self.mask {
                self.end += 1;
                self.prefix[self.end as usize] = self.prev as u16;
                self.suffix[self.end as usize] = self.last;
            }
            self.prev = temp;
            // `stack` is backwards, and so is `pending`.
            self.pending.extend_from_slice(&self.stack);
            return Ok(());
        }
    }
}

impl<R: Read> Read for LzwReader<R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let mut n = 0;
        while n < out.len() {
            if let Some(b) = self.pending.pop() {
                out[n] = b;
                n += 1;
                continue;
            }
            if self.finished || n > 0 && out.len() - n < 64 {
                break;
            }
            self.step()?;
        }
        Ok(n)
    }
}

// ── Bits for LHA and ARJ ──────────────────────────────────────────────────────────────────────

/// A 16-bit window on the stream, most significant bit first, as in LHA's sources. Past the end
/// it reads zeros: the sizes in the headers end the decoding.
struct Bits<'a> {
    src: &'a mut dyn Read,
    bitbuf: u32,
    sub: u32,
    count: u32,
}

impl<'a> Bits<'a> {
    fn new(src: &'a mut dyn Read) -> io::Result<Self> {
        let mut b = Bits { src, bitbuf: 0, sub: 0, count: 0 };
        b.fill(16)?;
        Ok(b)
    }

    fn next_byte(&mut self) -> io::Result<u32> {
        let mut one = [0u8; 1];
        loop {
            match self.src.read(&mut one) {
                Ok(0) => return Ok(0),
                Ok(_) => return Ok(one[0] as u32),
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
    }

    fn fill(&mut self, mut n: u32) -> io::Result<()> {
        self.bitbuf = (self.bitbuf << n) & 0xFFFF;
        while n > self.count {
            n -= self.count;
            self.bitbuf |= (self.sub << n) & 0xFFFF;
            self.sub = self.next_byte()?;
            self.count = 8;
        }
        self.count -= n;
        self.bitbuf |= self.sub >> self.count;
        self.bitbuf &= 0xFFFF;
        Ok(())
    }

    fn get(&mut self, n: u32) -> io::Result<u32> {
        if n == 0 {
            return Ok(0);
        }
        let x = self.bitbuf >> (16 - n);
        self.fill(n)?;
        Ok(x)
    }

    fn bit(&mut self) -> io::Result<u32> {
        self.get(1)
    }
}

// ── LHA's static Huffman (also ARJ methods 1 to 3) ────────────────────────────────────────────

const NC: usize = 510;
const NT: usize = 19;
const TBIT: u32 = 5;
const CBIT: u32 = 9;
const MAX_NP: usize = 17;
/// Room for either table that shares `pt_len`.
const NPT: usize = if NT > MAX_NP { NT } else { MAX_NP };

struct Huff {
    c_len: [u8; NC],
    pt_len: [u8; NPT],
    c_table: Vec<u16>,
    pt_table: Vec<u16>,
    left: Vec<u16>,
    right: Vec<u16>,
    np: usize,
    pbit: u32,
    blocksize: u32,
}

#[derive(Clone, Copy)]
enum Slot {
    Table(usize),
    Left(usize),
    Right(usize),
}

impl Huff {
    fn new(np: usize, pbit: u32) -> Self {
        Huff {
            c_len: [0; NC],
            pt_len: [0; NPT],
            c_table: vec![0; 4096],
            pt_table: vec![0; 256],
            left: vec![0; 2 * NC],
            right: vec![0; 2 * NC],
            np,
            pbit,
            blocksize: 0,
        }
    }

    /// Canonical codes to a lookup table plus a tree for codes longer than `bits`.
    fn make_table(nchar: usize, lens: &[u8], bits: u32, table: &mut [u16], left: &mut [u16], right: &mut [u16]) -> io::Result<()> {
        let mut count = [0u32; 17];
        for &l in &lens[..nchar] {
            if l > 16 {
                return Err(corrupt("bad code length"));
            }
            count[l as usize] += 1;
        }
        let mut start = [0u32; 18];
        for i in 1..=16 {
            start[i + 1] = start[i] + (count[i] << (16 - i));
        }
        if start[17] & 0xFFFF != 0 || start[17] > 1 << 16 {
            return Err(corrupt("bad Huffman table"));
        }
        let jut = 16 - bits;
        let mut weight = [0u32; 17];
        for i in 1..=bits as usize {
            start[i] >>= jut;
            weight[i] = 1 << (bits as usize - i);
        }
        for (i, w) in weight.iter_mut().enumerate().skip(bits as usize + 1) {
            *w = 1 << (16 - i);
        }
        let size = 1usize << bits;
        let mut i = (start[bits as usize + 1] >> jut) as usize;
        if i != (1 << 16) >> jut {
            while i < size {
                table[i] = 0;
                i += 1;
            }
        }
        let mut avail = nchar;
        let mask = 1u32 << (15 - bits);
        for ch in 0..nchar {
            let len = lens[ch] as usize;
            if len == 0 {
                continue;
            }
            let next = start[len] + weight[len];
            if len <= bits as usize {
                if next as usize > size {
                    return Err(corrupt("bad Huffman table"));
                }
                for t in &mut table[start[len] as usize..next as usize] {
                    *t = ch as u16;
                }
            } else {
                let mut k = start[len];
                let at = (k >> jut) as usize;
                if at >= size {
                    return Err(corrupt("bad Huffman table"));
                }
                let mut p = Slot::Table(at);
                let mut n = len - bits as usize;
                while n != 0 {
                    let here = match p {
                        Slot::Table(x) => &mut table[x],
                        Slot::Left(x) => &mut left[x],
                        Slot::Right(x) => &mut right[x],
                    };
                    if *here == 0 {
                        if avail >= left.len() {
                            return Err(corrupt("bad Huffman table"));
                        }
                        left[avail] = 0;
                        right[avail] = 0;
                        *match p {
                            Slot::Table(x) => &mut table[x],
                            Slot::Left(x) => &mut left[x],
                            Slot::Right(x) => &mut right[x],
                        } = avail as u16;
                        avail += 1;
                    }
                    let node = match p {
                        Slot::Table(x) => table[x],
                        Slot::Left(x) => left[x],
                        Slot::Right(x) => right[x],
                    } as usize;
                    p = if k & mask != 0 { Slot::Right(node) } else { Slot::Left(node) };
                    k <<= 1;
                    n -= 1;
                }
                *match p {
                    Slot::Table(x) => &mut table[x],
                    Slot::Left(x) => &mut left[x],
                    Slot::Right(x) => &mut right[x],
                } = ch as u16;
            }
            start[len] = next;
        }
        Ok(())
    }

    fn read_pt_len(&mut self, b: &mut Bits, nn: usize, nbit: u32, special: Option<usize>) -> io::Result<()> {
        let n = b.get(nbit)? as usize;
        if n == 0 {
            let c = b.get(nbit)? as u16;
            if c as usize >= nn {
                return Err(corrupt("bad table"));
            }
            self.pt_len[..nn].fill(0);
            self.pt_table.fill(c);
            return Ok(());
        }
        if n > nn {
            return Err(corrupt("bad table size"));
        }
        let mut i = 0;
        while i < n {
            let mut c = b.bitbuf >> 13;
            if c == 7 {
                let mut mask = 1u32 << 12;
                while b.bitbuf & mask != 0 {
                    mask >>= 1;
                    c += 1;
                    if c > 16 {
                        return Err(corrupt("bad code length"));
                    }
                }
            }
            b.fill(if c < 7 { 3 } else { c - 3 })?;
            self.pt_len[i] = c as u8;
            i += 1;
            if Some(i) == special {
                let mut zeros = b.get(2)?;
                while zeros > 0 && i < nn {
                    self.pt_len[i] = 0;
                    i += 1;
                    zeros -= 1;
                }
            }
        }
        while i < nn {
            self.pt_len[i] = 0;
            i += 1;
        }
        Self::make_table(nn, &self.pt_len, 8, &mut self.pt_table, &mut self.left, &mut self.right)
    }

    fn read_c_len(&mut self, b: &mut Bits) -> io::Result<()> {
        let n = b.get(CBIT)? as usize;
        if n == 0 {
            let c = b.get(CBIT)? as u16;
            if c as usize >= NC {
                return Err(corrupt("bad table"));
            }
            self.c_len.fill(0);
            self.c_table.fill(c);
            return Ok(());
        }
        if n > NC {
            return Err(corrupt("bad table size"));
        }
        let mut i = 0;
        while i < n {
            let mut c = self.pt_table[(b.bitbuf >> 8) as usize] as usize;
            if c >= NT {
                let mut mask = 1u32 << 7;
                let mut guard = 0;
                while c >= NT {
                    c = if b.bitbuf & mask != 0 { self.right[c] } else { self.left[c] } as usize;
                    mask >>= 1;
                    guard += 1;
                    if guard > 16 || c >= self.left.len() {
                        return Err(corrupt("bad code"));
                    }
                }
            }
            b.fill(self.pt_len[c] as u32)?;
            if c <= 2 {
                let zeros = match c {
                    0 => 1,
                    1 => b.get(4)? as usize + 3,
                    _ => b.get(CBIT)? as usize + 20,
                };
                for _ in 0..zeros {
                    if i >= NC {
                        return Err(corrupt("bad table"));
                    }
                    self.c_len[i] = 0;
                    i += 1;
                }
            } else {
                self.c_len[i] = (c - 2) as u8;
                i += 1;
            }
        }
        self.c_len[i..].fill(0);
        Self::make_table(NC, &self.c_len, 12, &mut self.c_table, &mut self.left, &mut self.right)
    }

    fn decode_c(&mut self, b: &mut Bits) -> io::Result<usize> {
        if self.blocksize == 0 {
            self.blocksize = b.get(16)?;
            if self.blocksize == 0 {
                return Err(corrupt("empty block"));
            }
            self.read_pt_len(b, NT, TBIT, Some(3))?;
            self.read_c_len(b)?;
            let (np, pbit) = (self.np, self.pbit);
            self.read_pt_len(b, np, pbit, None)?;
        }
        self.blocksize -= 1;
        let mut j = self.c_table[(b.bitbuf >> 4) as usize] as usize;
        if j >= NC {
            let mut mask = 1u32 << 3;
            let mut guard = 0;
            while j >= NC {
                j = if b.bitbuf & mask != 0 { self.right[j] } else { self.left[j] } as usize;
                mask >>= 1;
                guard += 1;
                if guard > 16 || j >= self.left.len() {
                    return Err(corrupt("bad code"));
                }
            }
        }
        b.fill(self.c_len[j] as u32)?;
        Ok(j)
    }

    fn decode_p(&mut self, b: &mut Bits) -> io::Result<u32> {
        let mut j = self.pt_table[(b.bitbuf >> 8) as usize] as usize;
        if j >= self.np {
            let mut mask = 1u32 << 7;
            let mut guard = 0;
            while j >= self.np {
                j = if b.bitbuf & mask != 0 { self.right[j] } else { self.left[j] } as usize;
                mask >>= 1;
                guard += 1;
                if guard > 16 || j >= self.left.len() {
                    return Err(corrupt("bad code"));
                }
            }
        }
        b.fill(self.pt_len[j] as u32)?;
        if j == 0 {
            return Ok(0);
        }
        Ok((1u32 << (j - 1)) + b.get(j as u32 - 1)?)
    }
}

/// A window of what was written, for copies, flushed to `out` as it fills.
struct Window<'a> {
    out: &'a mut dyn Write,
    buf: Vec<u8>,
    pos: usize,
    written: u64,
}

impl<'a> Window<'a> {
    fn new(out: &'a mut dyn Write, size: usize) -> Self {
        Window { out, buf: vec![0; size], pos: 0, written: 0 }
    }

    fn put(&mut self, b: u8) -> io::Result<()> {
        self.buf[self.pos] = b;
        self.pos += 1;
        self.written += 1;
        if self.pos == self.buf.len() {
            self.out.write_all(&self.buf)?;
            self.pos = 0;
        }
        Ok(())
    }

    fn copy(&mut self, dist: usize, len: usize, limit: u64) -> io::Result<()> {
        if dist > self.buf.len() || dist as u64 > self.written {
            return Err(corrupt("copy from before the start"));
        }
        let size = self.buf.len();
        let mut from = (self.pos + size - dist) % size;
        for _ in 0..len {
            if self.written >= limit {
                break;
            }
            let b = self.buf[from];
            from = (from + 1) % size;
            self.put(b)?;
        }
        Ok(())
    }

    fn finish(self) -> io::Result<()> {
        self.out.write_all(&self.buf[..self.pos])
    }
}

/// LHA `-lh4-` to `-lh7-` (`dicbit` 12 to 16) and ARJ methods 1 to 3 (`dicbit` 16 with `arj`).
pub fn decode_lh(src: &mut dyn Read, out: &mut dyn Write, size: u64, dicbit: u32, arj: bool) -> io::Result<()> {
    let (np, pbit) = if arj {
        (17, 5)
    } else {
        match dicbit {
            12 | 13 => (14, 4),
            15 => (16, 5),
            _ => (17, 5),
        }
    };
    let mut b = Bits::new(src)?;
    let mut h = Huff::new(np, pbit);
    let mut w = Window::new(out, 1 << 16);
    while w.written < size {
        let c = h.decode_c(&mut b)?;
        if c < 256 {
            w.put(c as u8)?;
        } else {
            let len = c - 256 + 3;
            let dist = h.decode_p(&mut b)? as usize + 1;
            w.copy(dist, len, size)?;
        }
    }
    w.finish()
}

/// ARJ method 4: lengths and distances in a simple variable-width code.
pub fn decode_arj4(src: &mut dyn Read, out: &mut dyn Write, size: u64) -> io::Result<()> {
    let mut b = Bits::new(src)?;
    let mut w = Window::new(out, 1 << 16);
    let code = |b: &mut Bits, first: u32, last: u32| -> io::Result<u32> {
        let mut plus = 0u32;
        let mut power = 1u32 << first;
        let mut width = first;
        while width < last {
            if b.bit()? == 0 {
                break;
            }
            plus += power;
            power <<= 1;
            width += 1;
        }
        Ok(plus + b.get(width)?)
    };
    while w.written < size {
        let c = code(&mut b, 0, 7)?;
        if c == 0 {
            w.put(b.get(8)? as u8)?;
        } else {
            let len = (c - 1 + 3) as usize;
            let dist = code(&mut b, 9, 13)? as usize + 1;
            w.copy(dist, len, size)?;
        }
    }
    w.finish()
}

// ── Checksums ─────────────────────────────────────────────────────────────────────────────────

/// CRC-16/ARC, which LHA stores.
pub fn crc16(mut crc: u16, data: &[u8]) -> u16 {
    for &b in data {
        crc ^= b as u16;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xA001 } else { crc >> 1 };
        }
    }
    crc
}
