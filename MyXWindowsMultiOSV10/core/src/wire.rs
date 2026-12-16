//! Reading requests and building replies, in the byte order of each client.

/// A protocol error: its code and the value reported with it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct XErr(pub u8, pub u32);
pub type XResult<T = ()> = Result<T, XErr>;

pub const BAD_REQUEST: u8 = 1;
pub const BAD_VALUE: u8 = 2;
pub const BAD_WINDOW: u8 = 3;
pub const BAD_PIXMAP: u8 = 4;
pub const BAD_ATOM: u8 = 5;
pub const BAD_CURSOR: u8 = 6;
pub const BAD_FONT: u8 = 7;
pub const BAD_MATCH: u8 = 8;
pub const BAD_DRAWABLE: u8 = 9;
pub const BAD_ACCESS: u8 = 10;
pub const BAD_ALLOC: u8 = 11;
pub const BAD_COLORMAP: u8 = 12;
pub const BAD_GC: u8 = 13;
pub const BAD_IDCHOICE: u8 = 14;
pub const BAD_NAME: u8 = 15;
pub const BAD_LENGTH: u8 = 16;
pub const BAD_IMPLEMENTATION: u8 = 17;

pub struct Rd<'a> {
    pub b: &'a [u8],
    pub p: usize,
    pub msb: bool,
}

impl<'a> Rd<'a> {
    pub fn new(b: &'a [u8], msb: bool) -> Self {
        Rd { b, p: 0, msb }
    }
    pub fn left(&self) -> usize {
        self.b.len() - self.p
    }
    pub fn bytes(&mut self, n: usize) -> XResult<&'a [u8]> {
        if self.left() < n {
            return Err(XErr(BAD_LENGTH, 0));
        }
        let s = &self.b[self.p..self.p + n];
        self.p += n;
        Ok(s)
    }
    pub fn skip(&mut self, n: usize) -> XResult {
        self.bytes(n).map(|_| ())
    }
    pub fn u8(&mut self) -> XResult<u8> {
        Ok(self.bytes(1)?[0])
    }
    pub fn u16(&mut self) -> XResult<u16> {
        let b = self.bytes(2)?;
        let a = [b[0], b[1]];
        Ok(if self.msb { u16::from_be_bytes(a) } else { u16::from_le_bytes(a) })
    }
    pub fn u32(&mut self) -> XResult<u32> {
        let b = self.bytes(4)?;
        let a = [b[0], b[1], b[2], b[3]];
        Ok(if self.msb { u32::from_be_bytes(a) } else { u32::from_le_bytes(a) })
    }
    pub fn i16(&mut self) -> XResult<i32> {
        Ok(self.u16()? as i16 as i32)
    }
    /// An unsigned 16-bit size, as a signed number to calculate with.
    pub fn d16(&mut self) -> XResult<i32> {
        Ok(self.u16()? as i32)
    }
}

/// A reply being built. `finish` pads it and fills in its length.
pub struct Reply {
    pub b: Vec<u8>,
    msb: bool,
}

impl Reply {
    pub fn new(msb: bool, data: u8) -> Self {
        Reply { b: vec![1, data, 0, 0, 0, 0, 0, 0], msb }
    }
    /// A plain byte-order-aware buffer, without a reply header.
    pub fn raw(msb: bool) -> Self {
        Reply { b: Vec::new(), msb }
    }
    pub fn u8(&mut self, v: u8) -> &mut Self {
        self.b.push(v);
        self
    }
    pub fn u16(&mut self, v: u16) -> &mut Self {
        self.b.extend(if self.msb { v.to_be_bytes() } else { v.to_le_bytes() });
        self
    }
    pub fn u32(&mut self, v: u32) -> &mut Self {
        self.b.extend(if self.msb { v.to_be_bytes() } else { v.to_le_bytes() });
        self
    }
    pub fn i16(&mut self, v: i32) -> &mut Self {
        self.u16(v.clamp(-32768, 32767) as i16 as u16)
    }
    pub fn d16(&mut self, v: i32) -> &mut Self {
        self.u16(v.clamp(0, 65535) as u16)
    }
    pub fn bytes(&mut self, v: &[u8]) -> &mut Self {
        self.b.extend_from_slice(v);
        self
    }
    pub fn zero(&mut self, n: usize) -> &mut Self {
        self.b.resize(self.b.len() + n, 0);
        self
    }
    pub fn pad4(&mut self) -> &mut Self {
        while self.b.len() % 4 != 0 {
            self.b.push(0);
        }
        self
    }
    pub fn finish(mut self, seq: u16) -> Vec<u8> {
        self.pad4();
        if self.b.len() < 32 {
            self.b.resize(32, 0);
        }
        let len = ((self.b.len() - 32) / 4) as u32;
        let (s, l) = if self.msb { (seq.to_be_bytes(), len.to_be_bytes()) } else { (seq.to_le_bytes(), len.to_le_bytes()) };
        self.b[2..4].copy_from_slice(&s);
        self.b[4..8].copy_from_slice(&l);
        self.b
    }
}

/// Swaps the units (2 or 4 bytes) of property and message data between the byte orders.
pub fn swap_units(data: &mut [u8], format: u8) {
    match format {
        16 => data.chunks_exact_mut(2).for_each(|c| c.swap(0, 1)),
        32 => data.chunks_exact_mut(4).for_each(|c| c.reverse()),
        _ => {}
    }
}

pub fn pad(n: usize) -> usize {
    (4 - n % 4) % 4
}
