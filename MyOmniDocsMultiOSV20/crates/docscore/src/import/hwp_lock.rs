//! The text of a .hwp document made for distribution, as the format's published description has it:
//! each /ViewText/Section stream begins with a record of 256 bytes that holds its own key, and the rest
//! is AES-128 (block by block). Such a document is opened read-only.

use aes::cipher::{generic_array::GenericArray, BlockDecrypt, KeyInit};

/// The record before the text (HWPTAG_BEGIN + 12).
const DATA: u32 = 0x10 + 12;

/// The section's stream, still packed as the others are. None where it is not one.
pub fn open(stream: &[u8]) -> Option<Vec<u8>> {
    let head = u32::from_le_bytes(stream.get(..4)?.try_into().ok()?);
    if head & 0x3FF != DATA || (head >> 20) as usize != 256 {
        return None;
    }
    let mut data = stream.get(4..260)?.to_vec();
    // Masked by runs of one byte, both from a generator of numbers the first four bytes start.
    let mut seed = u32::from_le_bytes(data[..4].try_into().ok()?);
    let mut next = || {
        seed = seed.wrapping_mul(214_013).wrapping_add(2_531_011);
        (seed >> 16) & 0x7FFF
    };
    let (mut left, mut mask) = (0, 0);
    for (at, byte) in data.iter_mut().enumerate() {
        if left == 0 {
            mask = next() as u8;
            left = (next() & 0xF) + 1;
        }
        if at >= 4 {
            *byte ^= mask;
        }
        left -= 1;
    }
    let from = 4 + usize::from(data[0] & 0xF);
    let cipher = aes::Aes128::new(GenericArray::from_slice(data.get(from..from + 16)?));
    let mut out = stream[260..].to_vec();
    for block in out.chunks_exact_mut(16) {
        cipher.decrypt_block(GenericArray::from_mut_slice(block));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes::cipher::BlockEncrypt;

    #[test]
    fn a_locked_section_opens() {
        // Seed 0: what is unmasked of zeros is the mask itself, and the key stands in it.
        let mut stream = (DATA | 256 << 20).to_le_bytes().to_vec();
        stream.extend([0u8; 256]);
        let text = *b"sixteen letters!";
        let mut masks = Vec::new();
        let mut seed = 0u32;
        let mut next = || {
            seed = seed.wrapping_mul(214_013).wrapping_add(2_531_011);
            (seed >> 16) & 0x7FFF
        };
        while masks.len() < 256 {
            let mask = next() as u8;
            let n = (next() & 0xF) + 1;
            masks.extend((0..n).map(|_| mask));
        }
        let key = &masks[4..20];
        let mut block = text;
        aes::Aes128::new(GenericArray::from_slice(key)).encrypt_block(GenericArray::from_mut_slice(&mut block));
        stream.extend(block);
        assert_eq!(open(&stream).unwrap(), text);
        assert!(open(b"plain text of a section").is_none());
    }
}
