//! The run-length compression macro sources and the project's `dir` stream are kept in:
//! a signature byte, then chunks of up to 4096 bytes made of flag bytes, literals and copy tokens.

use std::collections::HashMap;

const CHUNK: usize = 4096;

/// How a copy token splits its 16 bits at a position of the decompressed chunk: the bits of the
/// offset and the mask of the length.
fn token_shape(at: usize) -> (u32, u16) {
    let mut bits = 4;
    while (1usize << bits) < at {
        bits += 1;
    }
    (bits, 0xFFFFu16 >> bits)
}

/// Decompresses a container. Damaged data gives what could be read, or an error when nothing could.
pub fn decompress(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.first() != Some(&1) {
        return Err("macro project: not a compressed container".into());
    }
    let mut out: Vec<u8> = Vec::with_capacity(data.len() * 3);
    let mut pos = 1;
    while pos + 2 <= data.len() {
        let header = u16::from_le_bytes([data[pos], data[pos + 1]]);
        if (header >> 12) & 7 != 3 {
            return if out.is_empty() { Err("macro project: bad chunk".into()) } else { Ok(out) };
        }
        let size = (header & 0x0FFF) as usize + 3;
        let end = (pos + size).min(data.len());
        pos += 2;
        if header & 0x8000 == 0 {
            let stop = (pos + CHUNK).min(data.len());
            out.extend_from_slice(&data[pos..stop]);
            pos = stop;
            continue;
        }
        let start = out.len();
        while pos < end {
            let flags = data[pos];
            pos += 1;
            for bit in 0..8 {
                if pos >= end {
                    break;
                }
                if flags >> bit & 1 == 0 {
                    out.push(data[pos]);
                    pos += 1;
                    continue;
                }
                if pos + 2 > end {
                    return Err("macro project: cut copy token".into());
                }
                let token = u16::from_le_bytes([data[pos], data[pos + 1]]);
                pos += 2;
                let (bits, length_mask) = token_shape(out.len() - start);
                let length = (token & length_mask) as usize + 3;
                let offset = ((token & !length_mask) >> (16 - bits)) as usize + 1;
                if offset > out.len() - start {
                    return Err("macro project: bad copy token".into());
                }
                let from = out.len() - offset;
                for k in 0..length {
                    out.push(out[from + k]);
                }
            }
        }
    }
    Ok(out)
}

/// Compresses into a container every reader accepts.
pub fn compress(data: &[u8]) -> Vec<u8> {
    let mut out = vec![1u8];
    for chunk in data.chunks(CHUNK) {
        let body = compress_chunk(chunk);
        if body.len() <= CHUNK {
            out.extend_from_slice(&(0xB000u16 | (body.len() - 1) as u16).to_le_bytes());
            out.extend_from_slice(&body);
        } else {
            // A raw chunk is always 4096 bytes, padded with zeros.
            out.extend_from_slice(&(0x3000u16 | (CHUNK as u16 - 1)).to_le_bytes());
            out.extend_from_slice(chunk);
            out.resize(out.len() + CHUNK - chunk.len(), 0);
        }
    }
    out
}

fn compress_chunk(chunk: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(chunk.len());
    // Positions of every three-byte start, newest last.
    let mut seen: HashMap<[u8; 3], Vec<usize>> = HashMap::new();
    let mut at = 0;
    while at < chunk.len() {
        let flag_at = out.len();
        out.push(0);
        for bit in 0..8 {
            if at >= chunk.len() {
                break;
            }
            let (mut length, mut offset) = (0usize, 0usize);
            if at + 3 <= chunk.len() {
                let (bits, mask) = token_shape(at);
                let limit = (mask as usize + 3).min(chunk.len() - at);
                for &from in seen.get(&[chunk[at], chunk[at + 1], chunk[at + 2]]).into_iter().flatten().rev().take(64) {
                    if at - from > 1 << bits {
                        break;
                    }
                    let n = (0..limit).take_while(|&n| chunk[from + n] == chunk[at + n]).count();
                    if n > length {
                        (length, offset) = (n, at - from);
                        if n == limit {
                            break;
                        }
                    }
                }
                if length >= 3 {
                    out[flag_at] |= 1 << bit;
                    out.extend_from_slice(&((((offset - 1) as u16) << (16 - bits)) | (length - 3) as u16).to_le_bytes());
                }
            }
            let step = if length >= 3 {
                length
            } else {
                out.push(chunk[at]);
                1
            };
            for k in at..at + step {
                if k + 3 <= chunk.len() {
                    seen.entry([chunk[k], chunk[k + 1], chunk[k + 2]]).or_default().push(k);
                }
            }
            at += step;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn documented_examples() {
        // Examples of the format's documentation: no repeats, and as many as can be.
        let plain = b"abcdefghijklmnopqrstuv.";
        let packed = [1u8, 0x19, 0xB0, 0x00, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x00, 0x69, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x6F, 0x70, 0x00, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x2E];
        assert_eq!(decompress(&packed).unwrap(), plain);
        assert_eq!(compress(plain), packed);
        assert_eq!(decompress(&[1, 0x03, 0xB0, 0x02, 0x61, 0x45, 0x00]).unwrap(), vec![b'a'; 73]);
        assert_eq!(compress(&[b'a'; 73]), [1, 0x03, 0xB0, 0x02, 0x61, 0x45, 0x00]);
        let plain = b"#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa";
        assert_eq!(decompress(&compress(plain)).unwrap(), plain);
    }

    #[test]
    fn round_trips() {
        let mut seed = 7u32;
        let mut noise = Vec::new();
        for _ in 0..10_000 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            noise.push((seed >> 24) as u8);
        }
        assert_eq!(&decompress(&compress(&noise)).unwrap()[..noise.len()], &noise[..]);
        let code = "Sub Test()\r\n    Dim i As Long\r\n    For i = 1 To 10\r\n        Debug.Print i\r\n    Next i\r\nEnd Sub\r\n".repeat(200);
        let packed = compress(code.as_bytes());
        assert!(packed.len() < code.len() / 4);
        assert_eq!(decompress(&packed).unwrap(), code.as_bytes());
        assert_eq!(decompress(&compress(b"")).unwrap(), b"");
        assert!(decompress(b"").is_err() && decompress(&[1, 0, 0]).is_err());
    }
}
